/**
 * 渲染器
 * ------------------------------------------------------------------
 * 职责：
 *   1. 按 LAYERS 配置创建图层（z-order / 可见性 / 透明度由配置驱动）
 *   2. 构建静态矢量骨架（地形 / 水域 / 道路 / 路线 / POI / 天气）
 *   3. 按相机权重做图层交叉淡入淡出
 *   4. 元素实例化 + 视口裁剪（虚拟化），素材走 AssetRegistry
 *   5. 地标与 POI 固定屏幕尺寸；地标支持外部素材与焦点精细版
 *   6. 单一地标焦点：焦点层置顶、其余弱化
 *   7. 压力测试实例注入
 *
 * 兼容约束：setStressInstances / window.__westlake 接口保持不变。
 */
import { LAYERS, LEVEL_MASKS, LEVELS, isVisibleAtLevel, TRANSITION } from '../config.js';
import { SKELETON } from '../data/skeleton.js';
import { DEFINITIONS, LANDMARKS, INSTANCES } from '../data/registry.js';
import { POIS, POI_KINDS } from '../data/pois.js';
import { resolveLonLat } from '../data/calibration.js';
import { lonlat } from '../geo.js';
import { layoutLabels } from './label-layout.js';
import { scaleFactor } from './assets.js';
import { BasemapLayer } from './basemap.js';
import { CAUSEWAY_SHAPES } from '../data/causeway-shapes.js';
import { GREEN_EXTRACTED } from '../data/green-extracted.js';

const NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(NS, tag);
  Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, value));
  return node;
}

function path(style, d, extra = {}) {
  return svgEl('path', { d, class: style, ...extra });
}

const clamp01 = (v) => Math.max(0, Math.min(1, v));
/** 素材交叉淡化用的平滑窗：窗口内 0→1，两端保持Flat，不会突变 */
function smoothstep(a, b, x) {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

/** 取权重最大的语义层索引；素材级 LOD 与层级专属素材都依赖它 */
function dominantLevel(weights) {
  let index = 0;
  let max = 0;
  weights.forEach((w, i) => { if (w > max) { max = w; index = i; } });
  return index;
}

/**
 * 素材内容 → 可用的 DOM 片段（SVG 文本注入 / 位图 image / 占位）
 * anchorX/anchorY 是素材自身坐标系里的锚点，内部做反向平移使锚点落在原点，
 * 外层只需 translate(pos) scale(k) 即可对齐地理坐标。
 */
function contentToNode(content, anchorX = 0, anchorY = 0) {
  const holder = svgEl('g');
  if (!content) return holder;
  if (content.raster) {
    const asset = content.asset || {};
    holder.appendChild(svgEl('image', {
      href: content.source,
      x: -anchorX, y: -anchorY,
      width: asset.width || 100, height: asset.height || 100,
      preserveAspectRatio: 'xMidYMid meet',
    }));
  } else {
    const inner = svgEl('g', { transform: `translate(${(-anchorX).toFixed(2)} ${(-anchorY).toFixed(2)})` });
    inner.innerHTML = content.body || '';
    holder.appendChild(inner);
  }
  return holder;
}

/** 把 manifest 里基于 width/height 的锚点换算到素材实际 viewBox 坐标 */
function resolveAnchor(content, asset) {
  if (!asset) return [0, 0];
  const ax = asset.anchorX ?? (asset.width || 100) / 2;
  const ay = asset.anchorY ?? (asset.height || 100) / 2;
  const sx = content.vbWidth && asset.width ? content.vbWidth / asset.width : 1;
  const sy = content.vbHeight && asset.height ? content.vbHeight / asset.height : 1;
  return [ax * sx, ay * sy];
}

export class Renderer {
  constructor(svg, camera, state, assets = null) {
    this.svg = svg;
    this.camera = camera;
    this.state = state;
    this.assets = assets;
    this.layers = {};
    this.layerConfig = new Map();
    this.elementNodes = new Map();
    this.landmarkNodes = new Map();
    this.poiNodes = new Map();
    this.extraInstances = [];
    /** 焦点状态：单一主焦点 */
    this.focus = null;
    this.focusSecondaryOpacity = 0.32;
    this.declutterEnabled = true;   // 屏幕空间避让总开关（压测/对照时关掉）
    this.stats = { visibleElements: 0, visibleSkeleton: 0, domNodes: 0 };

    this._buildLayers();
    this.render();
  }

  /** 按 LAYERS 配置创建图层，配置顺序即 z-order */
  _buildLayers() {
    // 背景层：纸张底色，随主题变化
    const bg = svgEl('rect', { class: 'map-background', x: '-100000', y: '-100000', width: '200000', height: '200000' });
    this.svg.appendChild(bg);

    LAYERS.forEach((config) => {
      const group = svgEl('g', { class: `layer layer-${config.id}`, 'data-layer': config.id });
      this.layers[config.id] = group;
      this.layerConfig.set(config.id, { ...config });
      this.svg.appendChild(group);
    });
    // 背景 rect 归入 background 图层组之后仍独立，避免缩放时露出边界
    this.backgroundRect = bg;

    this._buildBasemap();
    this._buildRegionFrame();
    this._buildCityFrame();
    this._buildHills();
    this._buildLake();
    // 植被层顺序即绘制顺序：草坪 → 堤身绿带 → 树（树已改为实例层，见 registry.js）
    this._buildLawn();
    this._buildCauseways();
    this._buildRoads();
    this._buildRoutes();
    this._buildLandmarks();
    this._buildPois();
    this._buildWeather();
    this._buildInteraction();

    // 静态节点数只统计一次；运行时 DOM 总量 = 静态数 + 当前可见元素数
    this.staticNodeCount = this.svg.querySelectorAll('*').length;
    this.layerNodeCounts = {};
    Object.entries(this.layers).forEach(([id, group]) => {
      this.layerNodeCounts[id] = group.querySelectorAll('*').length;
    });
  }

  /* 散树不再由渲染器画圆点
   * ----------------------------------------------------------------
   * v0.3.5–v0.3.7 用「三条 path 画一万多棵树冠圆点」重绘林相，结果地图上
   * 同时存在两种树：圆点（散树层）与 SVG 小树（实例层），同屏一比，圆点像噪点。
   *
   * 现在只留 SVG 小树一种：位置由 tree-placement.js 按水域环 / 堤身绿带 /
   * 林地绿面生成（942 棵，逐点复核不落水），用 assets/svg/tree.svg、willow.svg 绘制；
   * 底图提取的 trees-extracted.js 不再接入应用。视口裁剪 + LOD 保证同屏可控。
   */

  /** 底图层：真实栅格底图，只作几何校准参照（默认关闭） */
  _buildBasemap() {
    this.basemap = new BasemapLayer(this.layers.basemap);
    this.basemap.setVisible(this.layerConfig.get('basemap').visible);
  }

  _buildRegionFrame() {
    const g = this.layers.regionFrame;
    g.appendChild(path('region-outline', SKELETON.regionFrame.outline));
    g.appendChild(path('region-river', SKELETON.regionFrame.river));
    this.regionLabels = [];
    SKELETON.regionFrame.places.forEach((place) => {
      const [x, y] = place.at;
      const dot = svgEl('circle', {
        cx: x, cy: y, r: place.primary ? 7 : 4.5,
        class: place.primary ? 'region-dot primary' : 'region-dot',
      });
      const label = svgEl('text', { x, y: y - 16, class: 'region-label', 'text-anchor': 'middle' });
      label.textContent = place.name;
      g.append(dot, label);
      this.regionLabels.push({ dot, label, at: [x, y], primary: place.primary });
    });
  }

  _buildCityFrame() {
    const g = this.layers.cityFrame;
    SKELETON.cityFrame.blocks.forEach((d) => g.appendChild(path('city-block', d)));
    // 城市道路不再用这 4 条示意线：真实路网已由底图提取（见 _buildRoads），
    // 两套并存会出现「示意直线 + 真实路网」互不重合的乱线。
  }

  _buildHills() {
    const g = this.layers.hills;
    // 形状：底图提取的连片林相（体积大、数量少，无需虚拟化）
    SKELETON.hills.forEach((hill) => {
      g.appendChild(path('hill', hill.path, { 'data-hill': hill.id }));
    });
    // 命名：传统山名单独一层标注，不绑在某个具体林相多边形上
    this.hillLabels = (SKELETON.hillLabels || []).map((item) => {
      const label = svgEl('text', { class: 'hill-label', 'text-anchor': 'middle' });
      label.textContent = item.name;
      g.appendChild(label);
      return { label, at: item.at };
    });
  }

  /**
   * 草坪 / 绿地
   * ----------------------------------------------------------------
   * 与林相分工：林相（SKELETON.hills）只覆盖连片林地与山体，公园草坪、
   * 湖滨绿带、堤两侧草皮都不在里面。这一层从底图按「植被绿」整片提取
   * （含树冠，所以色差一致不显脏），洞保留为 evenodd——铺装广场与建筑
   * 院子因此仍是纸色，而不是被填成绿地。
   */
  _buildLawn() {
    if (!GREEN_EXTRACTED.patches.length) return;
    const g = svgEl('g', { class: 'lawn' });
    GREEN_EXTRACTED.patches.forEach(([areaM2, d]) => {
      g.appendChild(path('lawn-patch', d, { 'data-area': areaM2 }));
    });
    this.lawnGroup = g;
    // 挂在植被层（湖之上）：岛屿是湖层里的面，草坪必须盖在岛上，
    // 否则岛上的公园还是米色纸面；湖岸线的描边在植被层之下，不会被盖掉
    this.layers.greenery.appendChild(g);
  }

  _buildLake() {
    const g = this.layers.lake;
    const { rings, islands } = SKELETON.lake;
    // 主湖先铺底，水塘后铺，避免小水面被主湖盖住描边
    rings.forEach((ring, i) => {
      g.appendChild(path(i === 0 ? 'lake-water' : 'lake-water pond', ring.path, { 'data-water': ring.id }));
      g.appendChild(path('lake-shore', ring.path, { 'data-shore': ring.id }));
    });
    islands.forEach((island) => {
      g.appendChild(path('lake-island', island.path, { 'data-island': island.id }));
    });
  }

  /**
   * 道路
   * ----------------------------------------------------------------
   * 两层画法：外层暖灰勾出路肩，内层近白铺路面。只画一层细线不行——
   * `#b6b8ac` 放在米白地面和浅绿草坪上，对比度低到看不见（v0.3.6 之前就是这样）。
   *
   * 几何来自底图提取（`tools/extract-roads.mjs`）：原先 5 条手绘经纬度折线放大看
   * 是生硬折角、位置也对不上底图。现在整张路网都是一个 d，DOM 只有两个节点。
   * 两层分组的必要性：先把所有路肩画完再统一画路面，否则相邻道路的路肩会压住路面。
   * 线宽按屏幕像素恒定（vector-effect），缩到 L2 也是同样清晰度。
   */
  _buildRoads() {
    const g = this.layers.roads;
    // 双层线：外层暖灰勾路肩，内层近白铺路面。单层细线在米白地面与浅绿草坪上
    // 对比度太低（`#b6b8ac` 2.4px 时基本看不见，用户反复反馈「道路一直看不到」）。
    // 两层分组：先把所有路肩铺完再铺路面，否则相邻道路的路肩会压住路面。
    this.roadCasing = SKELETON.roads.map((road) => path('road-case', road.path, { 'data-road': road.id }));
    this.roadFill = SKELETON.roads.map((road) => path('road-fill', road.path, { 'data-road-fill': road.id }));
    g.append(...this.roadCasing, ...this.roadFill);
  }

  _buildRoutes() {
    const g = this.layers.routes;
    g.appendChild(path('route-walk', SKELETON.routes.walk));
    g.appendChild(path('route-boat', SKELETON.routes.boat));
    this.routeLabels = [];
    // 堤身本体已改由 greenery 层的 causeway-verge/walk 绘制（见 _buildCauseways），
    // 这里只留标名
    SKELETON.routes.causeways.forEach((route) => {
      const label = svgEl('text', { class: 'route-label', 'text-anchor': 'middle' });
      label.textContent = route.name;
      g.appendChild(label);
      this.routeLabels.push({ label, at: route.labelAt });
    });
  }

  /**
   * 堤身
   * ----------------------------------------------------------------
   * 底图里苏堤白堤是 40 m 宽的带子：两侧绿边 + 中间步道，两排树长在绿边上。
   * 之前我们只画一条 6 px 棕线，从底图提取的树（离轴 10–15 m）就落在了水里。
   *
   * 形体现在由 tools/build-causeways.mjs 生成：沿堤轴每 5 m 向两侧打射线，
   * 量到「进水面」为止，那个距离就是堤的半宽（水环在堤处本来就有缝）。
   * 于是绿带宽度是实测的、堤身与湖岸严丝合缝，不需要手调。
   */
  _buildCauseways() {
    const g = this.layers.greenery;
    this.causewayGroup = svgEl('g', { class: 'causeway-bodies' });
    CAUSEWAY_SHAPES.forEach((shape) => {
      this.causewayGroup.appendChild(path('causeway-verge', shape.path, { 'data-causeway': shape.id }));
      this.causewayGroup.appendChild(path('causeway-walk', shape.walk, {
        'data-causeway-walk': shape.id,
        style: `stroke-width:${shape.walkWidth}`,
      }));
    });
    g.appendChild(this.causewayGroup);
  }

  _buildLandmarks() {
    const g = this.layers.landmarks;
    Object.values(LANDMARKS).forEach((lm) => {
      const node = svgEl('g', { class: 'landmark', 'data-landmark': lm.id });
      // 内联符号放进专用 fallback 槽：有外部素材时整槽隐藏，避免两套图形叠在一起
      const fallback = svgEl('g', { 'data-slot': 'fallback' });
      fallback.innerHTML = lm.svg;
      node.appendChild(fallback);
      g.appendChild(node);
      this.landmarkNodes.set(lm.id, node);

      const label = svgEl('text', {
        class: 'landmark-label', 'text-anchor': 'middle',
        'data-label-id': `${lm.id}-label`,
      });
      label.textContent = lm.name;
      g.appendChild(label);
      this.landmarkNodes.set(`${lm.id}-label`, label);
    });
  }

  _buildPois() {
    const g = this.layers.poi;
    POIS.forEach((poi) => {
      const node = svgEl('g', { class: `poi poi-${poi.kind}`, 'data-poi': poi.id });
      const color = POI_KINDS[poi.kind]?.color || 'var(--ink)';
      node.style.setProperty('--poi-color', color);
      node.innerHTML = `
        <circle cx="0" cy="0" r="34" fill="var(--surface)" stroke="var(--poi-color)" stroke-width="7"/>
        <circle cx="0" cy="0" r="12" fill="var(--poi-color)"/>
      `;
      g.appendChild(node);
      const label = svgEl('text', { class: 'poi-label', 'text-anchor': 'middle' });
      label.textContent = poi.name;
      g.appendChild(label);
      this.poiNodes.set(poi.id, { node, label, base: poi.lonlat, kind: poi.kind });
    });
  }

  _buildWeather() {
    const defs = svgEl('defs');
    defs.innerHTML = `
      <pattern id="wx-rain" width="34" height="34" patternUnits="userSpaceOnUse">
        <path d="M6 0 L-1 14 M23 6 L16 20" stroke="var(--rain)" stroke-width="1.2" opacity=".42"/>
      </pattern>
      <pattern id="wx-snow" width="44" height="44" patternUnits="userSpaceOnUse">
        <circle cx="9" cy="10" r="1.8" fill="var(--snow)" opacity=".8"/>
        <circle cx="31" cy="29" r="1.3" fill="var(--snow)" opacity=".65"/>
      </pattern>
      <linearGradient id="wx-fog" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="var(--fog)" stop-opacity=".55"/>
        <stop offset="100%" stop-color="var(--fog)" stop-opacity=".15"/>
      </linearGradient>
    `;
    this.svg.appendChild(defs);
    // 图案周期需要随相机缩放反向补偿，否则天气颗粒会被放大
    this.weatherPatterns = [
      defs.querySelector('#wx-rain'),
      defs.querySelector('#wx-snow'),
    ];

    const g = this.layers.weather;
    this.weatherRects = {
      rainy: svgEl('rect', { class: 'weather-rain', fill: 'url(#wx-rain)' }),
      snowy: svgEl('rect', { class: 'weather-snow', fill: 'url(#wx-snow)' }),
      foggy: svgEl('rect', { class: 'weather-fog', fill: 'url(#wx-fog)' }),
    };
    Object.values(this.weatherRects).forEach((rect) => g.appendChild(rect));
  }

  /** 交互焦点层：选中光圈 + 标签，永远置顶 */
  _buildInteraction() {
    const g = this.layers.interaction;
    this.focusRing = svgEl('circle', { class: 'focus-ring', cx: 0, cy: 0, r: 1, fill: 'none' });
    g.appendChild(this.focusRing);
  }

  // ==================== 公开 API ====================

  /** 注入压力测试实例；传空数组恢复默认元素集 */
  setStressInstances(list = []) {
    this.extraInstances = list;
    this.render();
  }

  /** 切换图层可见性（运行时） */
  setLayerVisible(id, visible) {
    const config = this.layerConfig.get(id);
    if (!config) return false;
    config.visible = Boolean(visible);
    if (id === 'basemap') this.basemap.setVisible(config.visible);
    this.render();
    return true;
  }

  /** 调整图层基础透明度（运行时，0..1） */
  setLayerOpacity(id, opacity) {
    const config = this.layerConfig.get(id);
    if (!config) return false;
    config.opacity = Math.max(0, Math.min(1, opacity));
    this.render();
    return true;
  }

  /** 覆盖图层的「层级可见权重」（运行时）。标注模式用它让底图在所有层级都可见。 */
  setLayerMask(id, mask) {
    const config = this.layerConfig.get(id);
    if (!config || !Array.isArray(mask) || mask.length !== config.mask.length) return false;
    config.mask = mask.slice();
    this.render();
    return true;
  }

  layerSnapshot() {
    return [...this.layerConfig.values()].map(({ id, name, visible, opacity, system, mask }) => ({
      id, name, visible, opacity, system, mask: mask ? mask.slice() : null,
    }));
  }

  /** 设置唯一焦点；null 表示退出焦点 */
  setFocus(landmarkId) {
    const id = this.layerConfig.has('interaction') && LANDMARKS[landmarkId] ? landmarkId : null;
    if (this.focus === id) return false;
    this.focus = id;
    this.render();
    return true;
  }

  clearFocus() {
    return this.setFocus(null);
  }

  /** 素材加载完成后由外部触发的重绘入口 */
  assetsChanged() {
    this.render();
  }

  /** 每帧调用：图层权重 + 元素虚拟化 + 固定屏幕尺寸 + 焦点 */
  render() {
    const camera = this.camera;
    const scale = camera.scale;
    const view = camera.viewBox;
    const weights = camera.levelWeights();

    this.svg.setAttribute(
      'viewBox',
      `${view.minX.toFixed(2)} ${view.minY.toFixed(2)} ${view.width.toFixed(2)} ${view.height.toFixed(2)}`,
    );
    this.svg.style.setProperty('--px', 1 / scale);

    // 图层交叉淡入淡出，同时统计当前可见的骨架要素
    let skeletonCount = 0;
    this.layerConfig.forEach((config, id) => {
      const group = this.layers[id];
      let opacity = 0;
      for (let i = 0; i < weights.length; i += 1) opacity += weights[i] * config.mask[i];
      opacity *= config.opacity;
      if (!config.visible) opacity = 0;
      // 焦点态：非交互层适度弱化，突出当前地标
      if (this.focus && id !== 'interaction' && id !== 'landmarks') {
        opacity *= this.focusSecondaryOpacity;
      }
      group.style.opacity = opacity.toFixed(3);
      group.style.pointerEvents = opacity > 0.1 ? 'auto' : 'none';
      // 覆盖层与元素层不算骨架；elements 单独按实例统计
      if (opacity > 0.05 && id !== 'elements' && id !== 'weather' && id !== 'interaction' && id !== 'basemap') {
        skeletonCount += this.layerNodeCounts[id] || 0;
      }
    });

    const levelIndex = dominantLevel(weights);
    this.basemap.update(view, scale);
    // 堤身绿带与草坪同理：远看只是一条几像素的带子，不如让湖岸线独自说话
    if (this.causewayGroup) {
      this.causewayGroup.style.display = scale >= 0.18 ? '' : 'none';
    }
    // 道路：线宽按屏幕像素恒定（矢量地图惯例），但随尺度换档——
    // 远景 3.2px 够读出「路网」，近景若还是 3.2px 就成了 1.5 m 宽的细线。
    if (this.roadFill) {
      const rw = scale < 0.18 ? 3.0 : scale < 0.6 ? 4.4 : scale < 1.6 ? 7.2 : 10.0;
      this.svg.style.setProperty('--road-w', `${rw}px`);
    }
    // 底图可见性写回根节点，署名条由 CSS 跟随（ODbL 署名义务）
    const bmConfig = this.layerConfig.get('basemap');
    document.documentElement.dataset.basemap = bmConfig.visible ? 'on' : 'off';
    this._syncElements(view, scale, weights, levelIndex);
    const landmarkItems = this._syncLandmarks(scale, levelIndex);
    const poiItems = this._syncPois(scale, levelIndex);
    this._syncLabels(scale);
    this._declutter(view, scale, landmarkItems.concat(poiItems));
    this._syncWeather(view, scale);
    this._syncFocus(scale);

    this.stats.visibleSkeleton = skeletonCount;
    this.stats.visibleElements = this.elementNodes.size;
    this.stats.registeredElements = this._allInstances().length +
      Object.keys(LANDMARKS).length + this.poiNodes.size;
    this.stats.domNodes = this.staticNodeCount + this.elementNodes.size;
  }

  _allInstances() {
    return this.extraInstances.length
      ? this.extraInstances
      : INSTANCES;
  }

  _syncElements(view, scale, weights, levelIndex = 0) {
    const margin = 120 / scale; // 视野外留 120px 缓冲，平移时不闪
    const list = this._allInstances();
    const wanted = new Set();
    const state = this.state.snapshot();

    for (let i = 0; i < list.length; i += 1) {
      const item = list[i];
      if (scale < item.minScale || scale > item.maxScale) continue;
      const pos = item.world || (Array.isArray(item.at) ? lonlat(item.at[0], item.at[1]) : null);
      if (!pos) continue;
      if (pos[0] < view.minX - margin || pos[0] > view.maxX + margin ||
          pos[1] < view.minY - margin || pos[1] > view.maxY + margin) continue;

      const uid = item.uid;
      wanted.add(uid);
      let node = this.elementNodes.get(uid);
      if (!node) {
        node = svgEl('g', { class: 'element', 'data-uid': uid });
        this.elementNodes.set(uid, node);
        // 实例可声明目标图层，默认仍落在 elements（兼容旧行为）
        const targetLayer = this.layers[item.layer] || this.layers.elements;
        targetLayer.appendChild(node);
      }

      const def = DEFINITIONS[item.defId];
      const assetId = item.assetId || def?.assetId;
      const asset = assetId && this.assets ? this.assets.get(assetId) : null;

      // 语义层 LOD：素材 / 实例声明的 visibleZoomLevels 不含当前层则跳过。
      // 实例声明优先于素材声明；两者都不存在则沿用缩放阈值（兼容旧实例）。
      const declaredLevels = item.visibleZoomLevels ?? asset?.visibleZoomLevels;
      if (!isVisibleAtLevel(declaredLevels, levelIndex)) continue;

      const content = assetId && this.assets ? this.assets.contentOf(assetId, state) : null;

      if (content) {
        // 外部素材：按 manifest 的锚点与 scaleMode 定位
        const asset = content.asset;
        const [ax, ay] = resolveAnchor(content, asset);
        const cacheKey = `${assetId}|${content.source}`;
        if (node.dataset.cacheKey !== cacheKey) {
          node.innerHTML = '';
          node.appendChild(contentToNode(content, ax, ay));
          node.dataset.cacheKey = cacheKey;
        }
        const k = scaleFactor(asset, {
          scale, px: item.px, minPx: asset.minPx, maxPx: asset.maxPx, levelIndex,
        });
        const rotate = item.rotation ? ` rotate(${item.rotation})` : '';
        node.setAttribute(
          'transform',
          `translate(${pos[0].toFixed(1)} ${pos[1].toFixed(1)}) scale(${k.toFixed(5)})${rotate}`,
        );
      } else if (def) {
        // 回退：内联 SVG 定义（现有注册表行为不变）
        if (node.dataset.cacheKey) { node.innerHTML = ''; delete node.dataset.cacheKey; }
        if (node.dataset.variant !== item.variant) {
          node.innerHTML = def.variants[item.variant] || def.variants.default;
          node.dataset.variant = item.variant;
        }
        const k = item.px / scale / def.designSize;
        const rotate = item.rotation ? ` rotate(${item.rotation})` : '';
        node.setAttribute(
          'transform',
          `translate(${pos[0].toFixed(1)} ${pos[1].toFixed(1)}) scale(${k.toFixed(5)})${rotate}`,
        );
      }
    }

    // 移除离开视口或不再可见的实例
    for (const [uid, node] of this.elementNodes) {
      if (!wanted.has(uid)) {
        node.remove();
        this.elementNodes.delete(uid);
      }
    }
  }

  /** 地标节点下的档位槽：A=淡出档、B=淡入档、F=素材未就绪时的内联回退 */
  _landmarkSlot(node, name) {
    let slot = [...node.children].find((child) => child.getAttribute('data-slot') === name);
    if (!slot) {
      slot = svgEl('g', { 'data-slot': name });
      node.appendChild(slot);
    }
    return slot;
  }

  _syncLandmarks(scale, levelIndex = 0) {
    const state = this.state.snapshot();
    const camera = this.camera;
    const ordered = [];
    const items = [];
    const landmarks = Object.values(LANDMARKS);

    // 档位与过渡：A→B 共用同一个世界锚点，只换素材与屏幕尺寸。
    const levels = camera.activeLevels();
    const fromLevel = levels[0];
    const toLevel = levels.length > 1 ? levels[1] : null;
    const fading = toLevel !== null && fromLevel !== toLevel;
    const rawT = camera.transitionT();
    const fade = fading ? smoothstep(TRANSITION.fadeStart, TRANSITION.fadeEnd, rawT) : 0;
    const tierOf = (lv) => (lv === 1 ? 'S' : lv === 2 ? 'M' : lv === 3 ? 'L' : null);
    let tierA = tierOf(fromLevel);
    let tierB = fading ? tierOf(toLevel) : null;

    // 目标档素材没解码好：保留旧档，不出现空白闪烁（contentOf 会触发后台加载+重绘）
    if (tierB && this.assets) {
      const ready = landmarks.every((lm) =>
        !lm.assetId || Boolean(this.assets.contentOf(lm.assetId, state, tierB)));
      if (!ready) tierB = null;
    }
    const opacityA = tierB ? 1 - fade : 1;
    const opacityB = tierB ? fade : 0;

    landmarks.forEach((lm, i) => {
      const [x, y] = lonlat(...resolveLonLat('landmark', lm.id, lm.lonlat));
      ordered.push({ id: lm.id, y });
      const isFocused = this.focus === lm.id;
      const node = this.landmarkNodes.get(lm.id);
      // 节点只负责世界锚点；缩放下沉到各档位槽，保证新旧档锚点完全重合
      node.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
      node.classList.toggle('focused', isFocused);

      const slotA = this._landmarkSlot(node, 'a');
      const slotB = this._landmarkSlot(node, 'b');
      const slotF = this._landmarkSlot(node, 'fallback');

      /** 同步一个档位槽，返回该档的屏幕占位像素（供标签/避让用） */
      const syncSlot = (slot, tier, opacity) => {
        if (!tier || opacity <= 0.002) {
          if (slot.style.display !== 'none') slot.style.display = 'none';
          return null;
        }
        slot.style.display = '';
        if (!lm.assetId || !this.assets) return null;
        let content = this.assets.contentOf(lm.assetId, state, tier);
        let used = content;
        if (content && isFocused && content.asset.focus?.source) {
          const focusSource = content.asset.focus.source;
          const resolved = this.assets.getRaw(focusSource, lm.assetId);
          if (resolved) used = { ...resolved, source: focusSource, asset: content.asset };
        }
        if (!content) {
          // 尚未解码：保留上一帧该槽内容，但先透明，等加载完成再淡入
          slot.style.opacity = '0';
          slot.style.pointerEvents = 'none';
          return null;
        }
        const cacheKey = `${tier}|${used.source}`;
        if (slot.dataset.cacheKey !== cacheKey) {
          slot.innerHTML = '';
          const [ax, ay] = resolveAnchor(used, used.asset);
          slot.appendChild(contentToNode(used, ax, ay));
          slot.dataset.cacheKey = cacheKey;
        }
        const k = scaleFactor(used.asset, {
          scale,
          px: isFocused ? (lm.focusPx || used.asset.focus?.px) : undefined,
          levelIndex,
        });
        slot.setAttribute('transform', `scale(${k.toFixed(5)})`);
        slot.style.opacity = opacity.toFixed(3);
        // 淡出档不响应点击，只有当前有效档位可交互
        slot.style.pointerEvents = opacity >= 0.5 ? '' : 'none';
        const designAxis = used.asset.designDimension === 'height'
          ? used.asset.height : used.asset.width;
        return k * scale * (designAxis || 100);
      };

      // 疆域层→西湖层：素材从无到有时按优先级轻微错峰（总计 ≤ staggerMs）
      let localB = opacityB;
      if (tierB && tierA === null) {
        const delay = (i / Math.max(1, landmarks.length - 1)) *
          (TRANSITION.staggerMs / TRANSITION.duration);
        localB = clamp01((opacityB - delay) / (1 - delay));
      }
      const pxA = syncSlot(slotA, tierA, tierA ? opacityA : 0);
      const pxB = syncSlot(slotB, tierB, localB);
      const hasContent = pxA !== null || pxB !== null;

      // 素材缺失时回退到内联符号，不留空白
      if (!hasContent) {
        slotF.style.display = '';
        slotF.style.opacity = '1';
        if (slotF.dataset.key !== lm.id) {
          slotF.innerHTML = lm.svg;
          slotF.dataset.key = lm.id;
        }
        slotF.setAttribute('transform',
          `scale(${(lm.px / scale / lm.designSize).toFixed(5)})`);
      } else {
        slotF.style.display = 'none';
      }

      // 标签晚于素材：过渡中压低一档，不在同一个瞬间冒出两套文字
      const dominantPx = pxB !== null && localB >= 0.5 ? pxB : (pxA ?? pxB ?? lm.px);
      const label = this.landmarkNodes.get(`${lm.id}-label`);
      label.setAttribute('x', x.toFixed(1));
      label.setAttribute('y', (y - dominantPx / scale / 2 - 10 / scale).toFixed(1));
      label.setAttribute('style',
        `font-size:${((isFocused ? 14 : 11) / scale).toFixed(3)}px;opacity:${fading ? 0.55 : 1}`);
      label.classList.toggle('focused', isFocused);

      items.push({
        id: `landmark:${lm.id}`,
        node,
        label,
        x: (x - this.camera.viewBox.minX) * scale,
        y: (y - this.camera.viewBox.minY) * scale,
        r: dominantPx / 2,
        text: lm.name,
        size: isFocused ? 14 : 11,
        weight: 600,
        gap: 8,
        priority: (isFocused ? 1000 : 0) + (lm.priority ?? 100),
      });
    });

    // 立牌遮挡：屏幕 y 越大（越靠下）越在上层
    const ids = ordered.sort((a, b) => a.y - b.y).map((p) => p.id);
    const order = ids.join(',');
    if (order !== this._landmarkOrder) {
      const g = this.layers.landmarks;
      ids.forEach((id) => g.appendChild(this.landmarkNodes.get(id)));
      ids.forEach((id) => g.appendChild(this.landmarkNodes.get(`${id}-label`)));
      this._landmarkOrder = order;
    }
    return items;
  }

  _syncLabels(scale) {
    // 所有标签走「固定屏幕尺寸」：世界尺寸 = 屏幕像素 / scale
    this.regionLabels.forEach(({ dot, label, at, primary }) => {
      dot.setAttribute('r', ((primary ? 7 : 4.5) / scale).toFixed(2));
      label.setAttribute('y', (at[1] - 18 / scale).toFixed(1));
      label.setAttribute('style', `font-size:${(12 / scale).toFixed(3)}px`);
    });
    this.hillLabels.forEach(({ label, at }) => {
      label.setAttribute('x', at[0].toFixed(1));
      label.setAttribute('y', at[1].toFixed(1));
      label.setAttribute('style', `font-size:${(12 / scale).toFixed(3)}px`);
    });
    this.routeLabels.forEach(({ label, at }) => {
      if (!at) return;
      label.setAttribute('x', at[0].toFixed(1));
      label.setAttribute('y', at[1].toFixed(1));
      label.setAttribute('style', `font-size:${(12 / scale).toFixed(3)}px`);
    });
  }

  /** POI 定位 + 组装避让条目（符号屏幕半径由 30px 设计尺寸推出，与缩放无关） */
  _syncPois(scale, levelIndex = 0) {
    const view = this.camera.viewBox;
    const items = [];
    const kinds = LEVELS[levelIndex].poiKinds;
    this.poiNodes.forEach(({ node, label, base, kind }, id) => {
      // 层级标签规则：该层不需要的类型直接退出竞争，不堆到全景层
      if (!kinds.includes(kind)) {
        node.classList.add('dc-hidden');
        label.classList.add('dc-hidden');
        return;
      }
      const at = lonlat(...resolveLonLat('poi', id, base));
      const k = 30 / scale / 100;
      node.setAttribute('transform', `translate(${at[0].toFixed(1)} ${at[1].toFixed(1)}) scale(${k.toFixed(5)})`);
      label.setAttribute('x', at[0].toFixed(1));
      label.setAttribute('y', (at[1] - 30 / scale - 8 / scale).toFixed(1));
      label.setAttribute('style', `font-size:${(11 / scale).toFixed(3)}px`);
      items.push({
        id: `poi:${id}`,
        node,
        label,
        x: (at[0] - view.minX) * scale,
        y: (at[1] - view.minY) * scale,
        r: 10.2,               // 圆环外径 r=34 × 30/100
        text: label.textContent,
        size: 11,
        gap: 6,
        priority: POI_KINDS[kind]?.priority ?? 30,
      });
    });
    return items;
  }

  /** 把避让结果落到 DOM：符号隐显 + 标签换位/隐藏，都带淡入淡出 */
  _declutter(view, scale, items) {
    if (this.declutterEnabled === false) {
      items.forEach((item) => {
        item.node.classList.remove('dc-hidden');
        item.label.classList.remove('dc-hidden');
      });
      return;
    }
    // 图层本身不可见的点不参与竞争，否则「看不见的地标」会把看得见的 POI 挤没
    const layerOn = (id) => Number(this.layers[id]?.style.opacity || 0) > 0.05;
    const active = items.filter((item) => (
      item.id.startsWith('landmark:') ? layerOn('landmarks') : layerOn('poi')
    ));
    const activeSet = new Set(active);

    const result = layoutLabels(active, {
      width: view.width * this.camera.scale,
      height: view.height * this.camera.scale,
      cull: 90,
      family: this._labelFont || (this._labelFont = getComputedStyle(this.svg).fontFamily || 'system-ui, sans-serif'),
    });
    this._lastDeclutter = result;   // 供探针/自检读取，不参与渲染

    items.forEach((item) => {
      if (!activeSet.has(item)) return;
      const symbolOn = result.symbols.get(item.id);
      const labelInfo = result.labels.get(item.id) || { hidden: true };

      // 符号：display 会影响布局重算，这里只用透明度 + 关闭命中
      item.node.classList.toggle('dc-hidden', !symbolOn);
      item.node.style.pointerEvents = symbolOn ? '' : 'none';

      const labelOn = symbolOn && !labelInfo.hidden;
      item.label.classList.toggle('dc-hidden', !labelOn);
      if (labelOn) {
        // 避让算的是屏幕像素，标签写的是世界坐标 → 回算一次
        item.label.setAttribute('x', (view.minX + labelInfo.x / scale).toFixed(1));
        item.label.setAttribute('y', (view.minY + labelInfo.y / scale).toFixed(1));
        item.label.setAttribute('text-anchor', labelInfo.anchor);
      }
    });
  }

  _syncWeather(view, scale) {
    Object.values(this.weatherRects).forEach((rect) => {
      rect.setAttribute('x', view.minX);
      rect.setAttribute('y', view.minY);
      rect.setAttribute('width', view.width);
      rect.setAttribute('height', view.height);
    });
    const transform = `scale(${(1 / scale).toFixed(5)})`;
    this.weatherPatterns.forEach((pattern) => {
      if (pattern) pattern.setAttribute('patternTransform', transform);
    });
  }

  _syncFocus(scale) {
    if (!this.focus || !LANDMARKS[this.focus]) {
      this.focusRing.setAttribute('r', '0');
      return;
    }
    const lm = LANDMARKS[this.focus];
    const [x, y] = lonlat(...resolveLonLat('landmark', lm.id, lm.lonlat));
    const radius = (lm.focusPx || lm.px) / scale * 0.85;
    this.focusRing.setAttribute('cx', x.toFixed(1));
    this.focusRing.setAttribute('cy', y.toFixed(1));
    this.focusRing.setAttribute('r', radius.toFixed(1));
    this.focusRing.setAttribute('stroke-width', (2.5 / scale).toFixed(3));
  }
}
