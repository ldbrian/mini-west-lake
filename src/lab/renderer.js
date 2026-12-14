/**
 * 2.5D 微缩世界渲染器
 * ------------------------------------------------------------------
 * 分层 z-order（由下到上）：
 *   水面渐变 → 波纹 → 岛/堤投影 → 岛裙边(明/暗) → 岛顶面 → 台地
 *   → 堤岸顶面 → 立体物（树/建筑，按 y 排序遮挡）→ 水面高光 → 标签
 *
 * 立体物统一放进一个 <g class="actors">，每帧按世界 y 重排 DOM：
 * y 越大（越靠观察者）越后画 → 自然的前后遮挡。这是"像一座世界"的核心。
 *
 * 素材策略 A/B/C 只影响 actors 的取源方式；地形/水面/投影三种模式共用。
 */
import { PALETTE, RELIEF, MOTION } from './config.js';
import { buildScene, spriteTransform, inRing, r1 } from './scene.js';
import * as proc from './sprites.js';
import { TREE_UNIT_M, tintStyle } from './assets-v1.js';

const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}) => {
  const n = document.createElementNS(NS, tag);
  Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v));
  return n;
};

/** 独立素材库：与程序化同造型，但走 <image href> 外部文件（B 模式） */
const EXTERNAL = {
  broadleaf: 'assets/lab/broadleaf.svg',
  willow: 'assets/lab/willow.svg',
  pine: 'assets/lab/pine.svg',
  pavilion: 'assets/lab/pavilion.svg',
  pavilionTower: 'assets/lab/pavilionTower.svg',
  stoneLantern: 'assets/lab/stoneLantern.svg',
};

/** 程序化树 kind → v1 资产家族 */
const FAMILY_BY_KIND = {
  broadleaf: 'oak', willow: 'willow', pine: 'pine', shrub: 'shrub', rock: 'rock',
  peach: 'peach',
};

export class MiniRenderer {
  constructor(svg, camera, { mode = 'C', showSkeleton = false, manifest = null } = {}) {
    this.svg = svg;
    this.camera = camera;
    this.mode = mode;
    this.showSkeleton = showSkeleton;
    this.scene = buildScene(manifest);
    this.assets = null;
    this.defs = this._buildDefs();
    svg.appendChild(this.defs);

    this.layers = {};
    // shadows 夹在 ground 与 actors 之间：先画所有接地阴影，再画立体物
    ['water', 'waterDetail', 'ground', 'shadows', 'actors', 'gloss', 'labels', 'skeleton'].forEach((name) => {
      const g = el('g', { class: `ml-layer ml-${name}`, 'data-layer': name });
      this.layers[name] = g;
      svg.appendChild(g);
    });
    this._buildStatic();
    this._buildPlaceholders();
    this._buildActors();
    // 骨架对照必须压在最上层，否则会被卡通地形盖住、失去核对意义
    svg.appendChild(this.layers.skeleton);
    this.boatFleet = null;
    this.boatItems = [];
    this._boatBoost = 1;
    this.carFleet = null;
    this.carItems = [];
    this._carBoost = 1;
    this.peopleFleet = null;
    this.motion = null;
    this.staticVisible = [];
    this._camKey = '';
    // 图层缓存：冻结 viewBox 后相机的平移只靠 CSS transform 呈现，
    // SVG 画布保持上一次光栅化的内容，浏览器整层纹理直接复用。
    this.viewBoxFreeze = null;
    this._layoutScale = null;
    this._statsAt = 0;
    this.stats = {
      actors: 0, domNodes: 0, mode, boats: 0, boatsTotal: 0,
      cars: 0, carsTotal: 0, carsMoving: 0,
    };
    // 静态物按锚点 y 的先后次序与相机无关（不旋转、不换视角），只排一次；
    // 之后拖拽/缩放只改可见性和 transform，绝不再 re-append 整层。
    this._orderStatic();
    this.render();
  }

  _buildDefs() {
    const defs = el('defs');
    defs.innerHTML = `
      <linearGradient id="ml-land" gradientUnits="userSpaceOnUse"
        x1="-2900" y1="-2400" x2="1500" y2="2400">
        <stop offset="0%" stop-color="#DCE6BE"/>
        <stop offset="55%" stop-color="#CFDCA8"/>
        <stop offset="100%" stop-color="#BFD193"/>
      </linearGradient>
      <linearGradient id="ml-water" x1="0" y1="0" x2="0.35" y2="1">
        <stop offset="0%" stop-color="${PALETTE.waterShallow}"/>
        <stop offset="42%" stop-color="${PALETTE.waterMid}"/>
        <stop offset="100%" stop-color="${PALETTE.waterDeep}"/>
      </linearGradient>
      <radialGradient id="ml-island-top" cx="35%" cy="28%" r="85%">
        <stop offset="0%" stop-color="${PALETTE.grassLight}"/>
        <stop offset="65%" stop-color="${PALETTE.grassTop}"/>
        <stop offset="100%" stop-color="${PALETTE.grassDark}"/>
      </radialGradient>
      <linearGradient id="ml-tier" x1="0" y1="0" x2="0.2" y2="1">
        <stop offset="0%" stop-color="${PALETTE.grassLight}"/>
        <stop offset="100%" stop-color="${PALETTE.grassTop}"/>
      </linearGradient>
      <filter id="ml-blur" x="-30%" y="-30%" width="160%" height="160%">
        <feGaussianBlur stdDeviation="7"/>
      </filter>
      <filter id="ml-softshadow" x="-40%" y="-40%" width="180%" height="180%">
        <feGaussianBlur stdDeviation="4"/>
      </filter>
      <pattern id="ml-ripple" width="150" height="96" patternUnits="userSpaceOnUse">
        <path d="M18 24 q10 -7 20 0 M74 58 q12 -8 24 0 M126 20 q8 -6 16 0"
          fill="none" stroke="${PALETTE.ripple}" stroke-width="2.2" opacity=".42" stroke-linecap="round"/>
      </pattern>
    `;
    return defs;
  }

  /** 地形/水面/底图骨架：三种模式共用，只建一次 */
  _buildStatic() {
    const { water, ground, waterDetail, skeleton } = this.layers;
    const s = this.scene;

    // 陆地底：湖岸之外是草色大地，让画面成为"一块世界"而非漂浮的岛
    water.appendChild(el('rect', { class: 'ml-land-bg', x: -100000, y: -100000,
      width: 200000, height: 200000, fill: 'url(#ml-land)' }));
    // 林相肌理：真实提取的绿地轮廓，压在陆地之上、水面之下
    s.landCover.forEach((patch, i) => {
      water.appendChild(el('path', { d: patch.path, class: 'ml-land-cover',
        fill: PALETTE.grassDark, opacity: 0.72, 'data-cover': i }));
    });
    // 水体：真实湖岸线内的渐变水面 + 一圈浅水岸带
    water.appendChild(el('path', { d: s.waterPath, class: 'ml-lake-bed',
      fill: PALETTE.waterDeep, transform: `translate(${RELIEF.shadowDx * 0.5} ${RELIEF.shadowDy * 0.5})`,
      opacity: 0.35 }));
    water.appendChild(el('path', { d: s.waterPath, class: 'ml-lake',
      fill: 'url(#ml-water)', stroke: PALETTE.waterShallow, 'stroke-width': 10 }));
    // 小水面（茅家埠/乌龟潭/浴鹄湾…）：纯色，避免线性渐变在边缘取到近白色
    if (s.waterSmallPath) {
      water.appendChild(el('path', { d: s.waterSmallPath, class: 'ml-lake-small',
        fill: PALETTE.waterMid, stroke: PALETTE.waterShallow, 'stroke-width': 6 }));
    }
    // 波纹只在水里：用 clipPath 把 pattern 裁到真实水面
    const clip = el('clipPath', { id: 'ml-water-clip' });
    clip.appendChild(el('path', { d: s.waterPath }));
    this.defs.appendChild(clip);
    waterDetail.appendChild(el('rect', { x: -100000, y: -100000, width: 200000,
      height: 200000, fill: 'url(#ml-ripple)', 'clip-path': 'url(#ml-water-clip)' }));

    /*
     * 岸带只该出现在水面之外。
     * 旧版岸带外环按「质心径向外扩 260 m」生成：西岸金沙港/茅家埠是深凹湾，
     * 径向线在凹口两侧翻折，外环整段回到湖面里，evenodd 顶面就把水填成草地
     * （表现为绿地压在水上、船在草坪上开，小水面还被岸带盖掉一截）。
     * 现在外环已改星形化（scene.js），再加这道保险：把**全部水面**从岸带
     * 顶面与裙边裁掉，裁剪框是水面路径取反，几何再翻折也只会画到水外。
     */
    const landClip = el('clipPath', {
      id: 'ml-land-clip', clipPathUnits: 'userSpaceOnUse',
      x: -20000, y: -20000, width: 40000, height: 40000,
    });
    landClip.appendChild(el('path', {
      d: `M-20000 -20000H20000V20000H-20000Z ${s.waterPath}`, 'clip-rule': 'evenodd',
    }));
    this.defs.appendChild(landClip);

    // 全湖岸带：外环 + 真实湖岸内环，与堤/岛统一 4.8 m 挤出。
    // 顶面用 evenodd 挖掉湖面；只画朝观察者的裙边，厚度随世界单位缩放。
    if (s.shore) {
      const sh = s.shore;
      const dry = 'url(#ml-land-clip)';
      // 岸带阴影已删除：星形化外环在深凹湾会跨湾成弦，阴影在草地上
      // 留下一条无来源的淡弧；陆地渐变本身已提供足够的高差暗示。
      ground.appendChild(el('path', { d: sh.skirtDark, class: 'ml-skirt',
        fill: PALETTE.islandSideDark, 'clip-path': dry }));
      ground.appendChild(el('path', { d: sh.skirtLight, class: 'ml-skirt',
        fill: PALETTE.islandSideLight, 'clip-path': dry }));
      ground.appendChild(el('path', { d: sh.top, class: 'ml-shore-top', 'fill-rule': 'evenodd',
        fill: 'url(#ml-land)', stroke: 'none', 'clip-path': dry }));
      ground.appendChild(el('path', { d: s.waterPath, class: 'ml-bank-edge',
        fill: 'none', stroke: PALETTE.sand, 'stroke-width': 1.6 }));
    }
    // 北山街路面：桥台顶面续上岸；岸带顶面已由 s.shore 提供
    if (s.northBank?.road) {
      ground.appendChild(el('path', { d: s.northBank.road,
        class: 'ml-causeway-path', fill: PALETTE.pathTop, stroke: 'none' }));
    }

    // 环湖三条主干道：路缘 + 路面，宽度是世界米，随缩放保持真实比例。
    // 分两遍画：先把所有路的堤肩与路缘铺完，再统一压路面——
    // 否则后画那条路的 casing 会横切先画的路面，路口看起来像断了一截。
    const roadList = s.roads || [];
    this.roadNodes = this.roadNodes || new Map();
    const caseNodes = new Map();
    roadList.forEach((rd) => {
      // 记录每条路的路面/路缘节点，校准页拖动时只改 d，不必整场重建
      const nodes = [];
      const push = (node) => { ground.appendChild(node); nodes.push(node); };
      if (rd.levee) {
        // 窄堤肩：比路缘外扩 5 m 的浅色一圈，两侧没水时也不会看成一道土墙
        push(el('path', { d: rd.path, class: 'ml-road-levee-top',
          fill: 'none', stroke: PALETTE.causewayTop,
          'stroke-width': rd.casing + 5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
      }
      push(el('path', { d: rd.path, class: 'ml-road-case',
        fill: 'none', stroke: PALETTE.roadCase,
        'stroke-width': rd.casing, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
      caseNodes.set(rd.id, nodes);
    });
    roadList.forEach((rd) => {
      const node = el('path', { d: rd.path, class: 'ml-road',
        fill: 'none', stroke: PALETTE.roadFill,
        'stroke-width': rd.width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
      ground.appendChild(node);
      const nodes = caseNodes.get(rd.id) || [];
      nodes.push(node);
      this.roadNodes.set(rd.id, nodes);
    });

    // 岛屿：投影 → 裙边 → 顶面 → 台地
    s.islands.forEach((isl) => {
      ground.appendChild(el('path', { d: isl.shadow, class: 'ml-shadow',
        fill: PALETTE.shadow, opacity: 0.24, filter: 'url(#ml-blur)' }));
      ground.appendChild(el('path', { d: isl.skirtDark, class: 'ml-skirt',
        fill: PALETTE.islandSideDark }));
      ground.appendChild(el('path', { d: isl.skirtLight, class: 'ml-skirt',
        fill: PALETTE.islandSideLight }));
      ground.appendChild(el('path', { d: isl.top, class: 'ml-island-top',
        fill: 'url(#ml-island-top)', stroke: PALETTE.sand, 'stroke-width': 2 }));
      isl.tiers.forEach((t) => {
        ground.appendChild(el('path', { d: t.d, transform: `translate(0 ${t.dy})`,
          class: 'ml-tier', fill: 'url(#ml-tier)', opacity: 0.9 - t.tone * 0.16 }));
      });
    });

    // 堤岸：苏堤 / 白堤。
    // 苏堤沿用中心线描边；白堤用 OSM 实际轮廓 + 真实挤出（顶面 / 南向裙边 / 步道），
    // 不再画成一条有厚边的薄板。两套几何：完整堤身（C/A/B）与桥跨断开（D）。
    const cws = s.causeways || [s.causeway];
    const circle = (p, r, fill, extra = {}) => el('circle', {
      cx: p[0].toFixed(1), cy: p[1].toFixed(1), r,
      fill, ...extra,
    });
    const strokeCauseway = (paths, cap, caps = []) => {
      const g = el('g', { class: 'ml-causeway' });
      paths.forEach((d) => g.appendChild(el('path', {
        d, class: 'ml-causeway-shadow', fill: PALETTE.shadow, opacity: 0.18,
        filter: 'url(#ml-softshadow)', transform: `translate(${RELIEF.shadowDx} ${RELIEF.shadowDy})`,
        stroke: PALETTE.causewaySide, 'stroke-width': 46, 'stroke-linecap': cap })));
      caps.forEach(({ p }) => g.appendChild(circle(
        [p[0] + RELIEF.shadowDx, p[1] + RELIEF.shadowDy], 23, PALETTE.shadow,
        { opacity: 0.18, filter: 'url(#ml-softshadow)' })));
      paths.forEach((d) => g.appendChild(el('path', {
        d, class: 'ml-causeway-body', fill: 'none', stroke: PALETTE.causewaySide,
        'stroke-width': 42, 'stroke-linecap': cap, 'stroke-linejoin': 'round' })));
      caps.forEach(({ p }) => g.appendChild(circle(p, 21, PALETTE.causewaySide)));
      paths.forEach((d) => g.appendChild(el('path', {
        d, class: 'ml-causeway-top', fill: 'none', stroke: PALETTE.causewayTop,
        'stroke-width': 34, 'stroke-linecap': cap, 'stroke-linejoin': 'round' })));
      caps.forEach(({ p }) => g.appendChild(circle(p, 17, PALETTE.causewayTop)));
      paths.forEach((d) => g.appendChild(el('path', {
        d, class: 'ml-causeway-path', fill: 'none', stroke: PALETTE.pathTop,
        'stroke-width': 13, 'stroke-linecap': cap, 'stroke-linejoin': 'round' })));
      caps.forEach(({ p }) => g.appendChild(circle(p, 6.5, PALETTE.pathTop)));
      return g;
    };
    // 挤出堤身：先全部投影，再暗/亮侧壁，再顶面与步道，避免后段盖住前段
    const extrudedCauseway = (shapes, roadWidth = 12) => {
      const g = el('g', { class: 'ml-causeway ml-causeway-extruded' });
      shapes.forEach((sh) => g.appendChild(el('path', {
        d: sh.shadow, class: 'ml-causeway-shadow', fill: PALETTE.shadow,
        opacity: 0.18, filter: 'url(#ml-softshadow)' })));
      shapes.forEach((sh) => g.appendChild(el('path', {
        d: sh.skirtDark, class: 'ml-causeway-side-dark', fill: PALETTE.islandSideDark })));
      shapes.forEach((sh) => g.appendChild(el('path', {
        d: sh.skirtLight, class: 'ml-causeway-side-light', fill: PALETTE.islandSideLight })));
      shapes.forEach((sh) => {
        g.appendChild(el('path', {
          d: sh.top, class: 'ml-causeway-top', fill: 'url(#ml-island-top)',
          stroke: PALETTE.sand, 'stroke-width': 1.6, 'stroke-linejoin': 'round' }));
        if (sh.roadFill) g.appendChild(el('path', {
          d: sh.roadFill, class: 'ml-causeway-path', fill: PALETTE.pathTop, stroke: 'none' }));
        else if (sh.road) g.appendChild(el('path', {
          d: sh.road, class: 'ml-causeway-path', fill: 'none', stroke: PALETTE.pathTop,
          'stroke-width': roadWidth, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
      });
      return g;
    };

    // 白堤与苏堤都已改为统一挤出的 ribbon；旧 stroke 仅兜底没有 full 的堤
    const extrudedCws = cws.filter((c) => c.full);
    const baidi = cws.find((c) => c.id === 'baidi');
    const strokeCws = cws.filter((c) => !c.full);
    const strokePaths = strokeCws.flatMap((c) => c.paths || [c.top]);
    const strokeCaps = strokeCws.flatMap((c) => c.endCaps || []);

    const fullGroup = el('g', { class: 'ml-causeway-set ml-causeway-full' });
    fullGroup.appendChild(strokeCauseway(strokePaths, 'round', strokeCaps));
    extrudedCws.forEach((c) => fullGroup.appendChild(extrudedCauseway([c.full], c.roadWidth)));
    ground.appendChild(fullGroup);
    this.causewayFull = fullGroup;

    const cutGroup = el('g', { class: 'ml-causeway-set ml-causeway-cut' });
    cutGroup.appendChild(strokeCauseway(strokePaths, 'round', strokeCaps));
    extrudedCws.forEach((c) => {
      if (c.segments?.length) cutGroup.appendChild(extrudedCauseway(c.segments, c.roadWidth));
    });
    ground.appendChild(cutGroup);
    this.causewayCut = cutGroup;
    this.bankNodes = [];

    this.causewayFull.style.display = this.mode === 'D' ? 'none' : '';
    this.causewayCut.style.display = this.mode === 'D' ? '' : 'none';

    // 骨架对照：真实提取轮廓（默认隐藏，用于证明地理未改）
    // 半透明底色描边 + 亮色虚线，压在卡通地形之上也清晰可辨
    const guide = (d, color) => {
      skeleton.appendChild(el('path', { d, fill: 'none', stroke: '#ffffff',
        'stroke-width': 5, opacity: 0.85 }));
      skeleton.appendChild(el('path', { d, fill: 'none', stroke: color,
        'stroke-width': 2.2, 'stroke-dasharray': '7 5' }));
    };
    guide(s.waterPath, '#0e5f7a');
    s.islands.forEach((isl) => guide(isl.top, '#c62f2f'));
    strokePaths.forEach((d) => guide(d, '#8a5a12'));
    extrudedCws.forEach((c) => guide(c.full.top, '#8a5a12'));
    this.layers.skeleton.style.display = this.showSkeleton ? '' : 'none';
  }

  /** 立体物：每帧按锚点 y 排序，统一挂到 actors 层 */
  _buildActors() {
    const actors = [];
    const add = (item) => {
      const spriteDef = item.spriteDef || proc[item.kind]?.() || proc[item.sprite]?.();
      item.spriteDef = spriteDef;
      const node = el('g', { class: `ml-actor ml-actor-${item.kind || item.sprite}`,
        'data-uid': item.uid });
      const src = this._contentFor(item, spriteDef);
      node.innerHTML = src;
      item.node = node;
      actors.push(item);
    };

    this.scene.islands.forEach((isl) => {
      isl.trees.forEach((t, i) => add({
        ...t, uid: `${isl.id}-tree-${i}`, kind: t.kind,
        baseLift: isl.lift,
      }));
    });
    (this.scene.causeways || [this.scene.causeway]).forEach((cw) => {
      cw.trees.forEach((t, i) => add({
        ...t, uid: `${cw.id}-tree-${i}`, kind: t.kind,
        baseLift: t.baseLift ?? cw.lift,
      }));
    });
    // 全湖岸带植被：乔木/柳/松进 actors；灌木与湖石也按 y 参与遮挡
    this.scene.shore?.trees.forEach((t, i) => add({
      ...t, uid: `shore-tree-${i}`, kind: t.kind,
    }));
    this.scene.shore?.shrubs.forEach((t, i) => add({
      ...t, uid: `shore-shrub-${i}`, kind: 'shrub',
    }));
    this.scene.shore?.rocks.forEach((t, i) => add({
      ...t, uid: `shore-rock-${i}`, kind: 'rock',
      spriteDef: { w: 256, h: 256, ax: 128, ay: 252 },
    }));
    this.scene.buildings.forEach((b, i) => add({
      ...b, uid: b.id,
      // 三潭石塔在 D 模式换成 v1 单件资产；C 仍走原来的程序化/独立素材
      ...(b.sprite === 'stoneLantern' ? { assetKind: 'santan', seed: i + 1 } : {}),
    }));

    // 湖石：D 模式才显示，沿小瀛洲南岸内侧成组散放（仅测试，不入正式数据）
    this._addRocks(add);

    // 尺寸测试：在小瀛洲南侧岛面放一座湖心亭（真实位置仍在湖心亭岛）。
    // 只有 D 模式显示；C 模式该节点内容为空，不影响原对照。
    const testIsland = this.scene.islands.find((i) => i.id === 'xiaoyingzhou');
    if (testIsland) {
      const at = this._testLandmarkPoint(testIsland);
      this.testLandmark = {
        id: 'xihu-huxinting-size-test', kind: 'asset-landmark', uid: 'xihu-huxinting-size-test',
        x: at[0], y: at[1], baseLift: testIsland.lift + 9,
        assetLandmark: true, assetWorldH: TREE_UNIT_M * 1.6,
        spriteDef: { w: 2048, h: 1829, ax: 1024, ay: 1809 },
        assetDef: { w: 2048, h: 1829, ax: 1024, ay: 1809 },
      };
      add(this.testLandmark);
    }

    this.actors = actors;
    this.actorOrder = '';
  }

  /** 七处地标预留框：世界尺寸固定，文字/线宽按屏幕像素恒定 */
  _buildPlaceholders() {
    const g = el('g', { class: 'ml-placeholders' });
    this.placeholderNodes = [];
    (this.scene.placeholders || []).forEach((p) => {
      // 已经有实物素材的地标：只保留名字，不再画灰框（灰框只表示「先占位等素材」）
      const grp = el('g', { class: 'ml-placeholder', 'data-id': p.id });
      let rect = null;
      if (!p.filled) {
        rect = el('rect', {
          x: r1(p.x - p.w / 2), y: r1(p.y - p.h / 2),
          width: p.w, height: p.h, rx: 3,
        });
      }
      const t = el('text', {
        x: r1(p.labelX != null ? p.labelX : p.x),
        y: r1(p.labelY != null ? p.labelY : p.y - p.h / 2 - 8),
        'text-anchor': 'middle',
      });
      t.textContent = p.name;
      if (rect) grp.appendChild(rect);
      grp.appendChild(t);
      g.appendChild(grp);
      this.placeholderNodes.push({ grp, rect, t });
    });
    this.layers.labels.appendChild(g);
  }

  /** 小瀛洲南岸内侧的测试湖石（确定性，C 模式为空） */
  _addRocks(add) {
    const isl = this.scene.islands.find((i) => i.id === 'xiaoyingzhou');
    if (!isl) return;
    const r = proc.rng(9001);
    const ring = isl.ring;
    const [cx, cy] = isl.centroid;
    let n = 0;
    for (let attempt = 0; attempt < 160 && n < 6; attempt += 1) {
      const p = ring[Math.floor(r() * ring.length) % ring.length];
      if (p[1] < cy - 24) continue; // 偏南岸，保证在 detail 视角里能看到
      const dx = cx - p[0];
      const dy = cy - p[1];
      const len = Math.hypot(dx, dy) || 1;
      const inset = 7 + r() * 15;
      const x = p[0] + (dx / len) * inset;
      const y = p[1] + (dy / len) * inset;
      if (!inRing([x, y], ring)) continue;
      if (this.scene.buildings.some((b) => Math.hypot(b.x - x, b.y - y) < 26)) continue;
      n += 1;
      add({
        uid: `xiaoyingzhou-rock-${n}`, kind: 'rock', x, y,
        baseLift: isl.lift, seed: 7100 + n * 37,
        spriteDef: { w: 256, h: 256, ax: 128, ay: 252 },
      });
    }
  }

  /** 把湖心亭测试位放在岛心与南岸之间，避开已有亭/楼阁 */
  _testLandmarkPoint(isl) {
    const [cx, cy] = isl.centroid;
    const south = Math.max(...isl.ring.map((p) => p[1]));
    const candidates = [0.52, 0.42, 0.3, 0.15, 0];
    for (const f of candidates) {
      const y = cy + (south - cy) * f;
      if (inRing([cx, y], isl.ring)) return [cx, y];
    }
    return [cx, cy];
  }

  /** 灌木里的花变体按较低概率出现（约 1/5），避免粉色铺满全岛 */
  _pickVariant(list, family, r) {
    if (family !== 'shrub' || list.length < 2) {
      return list[Math.floor(r() * list.length) % list.length];
    }
    const weights = list.map((v) => (/_flower_/.test(v.file) ? 0.5 : 1));
    const total = weights.reduce((a, b) => a + b, 0);
    let x = r() * total;
    for (let i = 0; i < list.length; i += 1) {
      x -= weights[i];
      if (x <= 0) return list[i];
    }
    return list[list.length - 1];
  }

  /**
   * D 模式的自然资产计划（确定性）：
   *   乔木→oak，柳树→willow，松树→pine，灌木→shrub，湖石→rock。
   *   尺寸 = TREE_UNIT_M × scale_ref × (0.88–1.12)，色相微调固定在 seed 上。
   *   scale_ref 来自 assets.json（乔木 1.0 / 松 1.15 / 灌木 0.35 / 石 0.25）。
   */
  _dPlanFor(item) {
    if (item.dPlan !== undefined) return item.dPlan;
    if (!this.assets) return null;
    const family = FAMILY_BY_KIND[item.kind];
    if (!family) { item.dPlan = null; return null; }
    const list = this.assets.families[family];
    if (!list || !list.length) { item.dPlan = null; return null; }
    const seed = item.seed || 1;
    const r = proc.rng(seed * 7 + 13);
    const variant = this._pickVariant(list, family, r);
    const sizeF = family === 'rock' ? 0.9 + r() * 0.2 : 0.88 + r() * 0.24;
    const scaleRef = variant.scaleRef ?? this.assets.scaleRef[family] ?? 1;
    item.dPlan = {
      family,
      variant,
      worldH: TREE_UNIT_M * scaleRef * sizeF,
      tint: tintStyle(variant.palette, seed),
    };
    item.assetWorldH = item.dPlan.worldH;
    item.assetDef = { w: variant.w, h: variant.h, ax: variant.ax, ay: variant.ay };
    return item.dPlan;
  }

  /** 单件资产（三潭石塔 / 小桥）计划；尺寸不抖，按 scale_ref 精确落位 */
  _singlePlanFor(item) {
    if (item.singlePlan !== undefined) return item.singlePlan;
    if (!this.assets) return null;
    const key = item.assetKind;
    const def = key && this.assets.singles[key];
    if (!def) { item.singlePlan = null; return null; }
    const seed = item.seed || 1;
    item.singlePlan = {
      single: key,
      variant: def,
      worldH: TREE_UNIT_M * (def.scaleRef ?? 1) * (item.assetScale || 1),
      tint: tintStyle(def.palette, seed),
    };
    item.assetWorldH = item.singlePlan.worldH;
    item.assetDef = { w: def.w, h: def.h, ax: def.ax, ay: def.ay };
    return item.singlePlan;
  }

  /**
   * 桥的落位：不旋转、不用 scale_ref。
   * k = 世界两端距离 / 素材 ends 距离；平移让素材两端中点对到世界两端中点。
   * 桥面中线的两端因此正好落在堤面断口两侧（偏差来自桥轴与堤轴的角度差）。
   */
  _bridgePlanFor(item) {
    if (item.bridgePlan !== undefined) return item.bridgePlan;
    if (!this.assets) return null;
    const def = this.assets.singles[item.assetKind];
    if (!def || !def.ends || !item.bridgeEnds) { item.bridgePlan = null; return null; }
    const [w0, w1] = item.bridgeEnds;
    const [a0, a1] = def.ends;
    const worldSpan = Math.hypot(w1[0] - w0[0], w1[1] - w0[1]);
    const assetSpan = Math.hypot(a1[0] - a0[0], a1[1] - a0[1]) || 1;
    const k = worldSpan / assetSpan;
    const wm = [(w0[0] + w1[0]) / 2, (w0[1] + w1[1]) / 2];
    const am = [(a0[0] + a1[0]) / 2, (a0[1] + a1[1]) / 2];
    item.bridgeK = k;
    item.bridgeTx = wm[0] - am[0] * k;
    item.bridgeTy = wm[1] - am[1] * k;
    item.bridgePlan = {
      k, tx: item.bridgeTx, ty: item.bridgeTy, worldSpan, assetSpan,
      tint: tintStyle(def.palette, item.seed || 1),
    };
    return item.bridgePlan;
  }

  /**
   * 素材取源：
   *   A 内联程序化 / B 独立 SVG 文件 / C 建筑外部 + 植被程序化
   *   D 乔木/柳树 → <use> 引 <symbol>（可换色），湖心亭 → <image>
   */
  _contentFor(item, sp) {
    if (!sp) return '';
    // D 模式只展示 v1 新资产：小瀛洲上的旧版程序化建筑先隐藏，
    // 坐标保留在 scene.buildings 里，等新建筑素材按位替换。C 模式不受影响。
    if (this.mode === 'D' && item.legacy) return '';
    if (this.mode === 'D') {
      if (item.assetLandmark && this.assets) {
        item.assetActive = true;
        return `<image href="${this.assets.landmark.webp}" width="${sp.w}" height="${sp.h}"
          preserveAspectRatio="none"/>`;
      }
      if (item.bridge) {
        const bp = this._bridgePlanFor(item);
        if (bp) {
          item.assetActive = true;
          const def = this.assets.singles[item.assetKind];
          return `<use href="#${def.id}" width="${def.w}" height="${def.h}" style="${bp.tint}"/>`;
        }
      }
      if (item.flat && item.assetKind && this.assets) {
        // 贴地物件（红鱼池）：不用 scale_ref、也没有 ends，k 由 scene 按
        // 「size_m 长边 / 素材 rim 外框宽」算好；anchor 是池心地面。
        const def = this.assets.singles[item.assetKind];
        if (def) {
          item.assetActive = true;
          const k = item.flatK || 1;
          item.bridgeK = k;
          item.bridgeTx = item.x - def.ax * k;
          item.bridgeTy = item.y - def.ay * k;
          return `<use href="#${def.id}" width="${def.w}" height="${def.h}" style="${tintStyle(def.palette, item.seed || 1)}"/>`;
        }
      }
      if (item.assetKind) {
        const single = this._singlePlanFor(item);
        if (single) {
          item.assetActive = true;
          const def = item.assetDef;
          return `<use href="#${single.variant.id}" width="${def.w}" height="${def.h}" style="${single.tint}"/>`;
        }
      }
      const plan = this._dPlanFor(item);
      if (plan) {
        item.assetActive = true;
        const def = item.assetDef || sp;
        return `<use href="#${plan.variant.id}" width="${def.w}" height="${def.h}" style="${plan.tint}"/>`;
      }
    }
    // 断桥残雪碑亭是 v1 单件，只在 D 模式出现；C 的对照里不补程序化亭子
    if (item.assetKind === 'beiting') { item.assetActive = false; return ''; }
    item.assetActive = false;
    // 锚点只在 spriteTransform 里应用一次（V0.1 的 _contentFor 又套了一层
    // translate，导致所有立体物往左上飘；这里起统一修掉，C 模式也因此回到
    // 真实投影点，D 模式才能按 Brief 的锚点规则做对照）。
    const useExternal = this.mode === 'B' ||
      (this.mode === 'C' && item.sprite && !item.kind);
    const key = item.sprite || item.kind;
    if (useExternal && EXTERNAL[key]) {
      return `<image href="${EXTERNAL[key]}" width="${sp.w}" height="${sp.h}"
        preserveAspectRatio="xMidYMid meet"/>`;
    }
    return sp.body || '';
  }

  /**
   * 资产加载完成后接入：<symbol> 进 defs，重建 actors 内容，
   * 并给每棵 D 树建一个独立阴影节点（统一挂在 shadows 层）。
   */
  setXihuAssets(assets) {
    this.assets = assets;
    assets.symbols.forEach((symbol) => this.defs.appendChild(document.adoptNode(symbol)));
    this.actors.forEach((item) => { item.dPlan = undefined; item.singlePlan = undefined; item.bridgePlan = undefined; });
    this.layers.shadows.style.display = this.mode === 'D' ? '' : 'none';
    this._rebuildShadows();
    this._rebuildContent();
  }

  _rebuildShadows() {
    if (!this.assets) return;
    this.actors.forEach((item) => {
      if (item.shadowNode || item.noShadow) return;
      // 阴影宽 = 资产画布宽 × 0.6（与 V0.1 树影 ~62% 的比例一致）。
      // 树是 256×256 方画布，宽 ≈ 世界高；湖心亭是 2048×1829，宽 = 高 × 1.12。
      let assetW;
      if (item.assetLandmark) {
        const def = item.assetDef || item.spriteDef;
        assetW = item.assetWorldH * (def.w / def.h);
      } else if (item.assetKind) {
        const plan = this._singlePlanFor(item);
        if (!plan) return;
        assetW = plan.worldH * (plan.variant.w / plan.variant.h);
      } else {
        const plan = this._dPlanFor(item);
        if (!plan) return;
        assetW = plan.worldH * (plan.variant.w / plan.variant.h);
      }
      const node = el('g', { class: 'ml-actor-shadow', 'data-shadow-for': item.uid });
      node.appendChild(el('ellipse', {
        cx: (assetW * 0.06).toFixed(2),
        cy: (assetW * 0.022).toFixed(2),
        rx: (assetW * 0.30).toFixed(2),
        ry: (assetW * 0.30 * 0.24).toFixed(2),
        fill: '#2C4A33',
        opacity: '0.26',
      }));
      item.shadowNode = node;
      this.layers.shadows.appendChild(node);
    });
  }

  _rebuildContent() {
    this.actors.forEach((item) => {
      item.node.innerHTML = this._contentFor(item, item.spriteDef);
      item._tf = undefined;
    });
    // 内容变了要重算可见性与 transform（模式切换可能换掉整套 sprite 尺寸）
    this._layoutScale = null;
    this._camKey = '';
    this.render();
  }

  /** 切模式：只重建 actors 内容，地形不动 */
  setMode(mode) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.stats.mode = mode;
    const inD = mode === 'D';
    if (this.causewayFull) this.causewayFull.style.display = inD ? 'none' : '';
    if (this.causewayCut) this.causewayCut.style.display = inD ? '' : 'none';
    (this.bankNodes || []).forEach((g) => { g.style.display = inD ? '' : 'none'; });
    // D 资产自带独立落地阴影；C/B 的程序化 sprite 阴影是烘在 sprite 里的
    this.layers.shadows.style.display = inD ? '' : 'none';
    this._rebuildContent();
  }

  setSkeleton(on) {
    this.showSkeleton = on;
    this.layers.skeleton.style.display = on ? '' : 'none';
  }

  // ------------------------------------------------------------------
  // 动态物（船 / 车 / 人 / 鸟）全部交给 canvas 运动层
  // ------------------------------------------------------------------
  // DOM 里不再有船/车的 <use> 节点：每帧改 transform 会让浏览器重算整棵
  // SVG 的样式（见 docs/LAYER_CACHE.md），canvas 只重画几十个 drawImage。

  setBoatFleet(fleet) {
    this.boatFleet = fleet;
    this.boatItems = [];
    this.stats.boatsTotal = fleet.boats.length;
    this.stats.boats = fleet.boats.length;
    this._syncMotionFleets();
  }

  setCarFleet(fleet) {
    this.carFleet = fleet;
    this.carItems = [];
    this.stats.carsTotal = fleet.cars.length;
    this.stats.cars = fleet.cars.length;
    this._syncMotionFleets();
  }

  setPeopleFleet(fleet) {
    this.peopleFleet = fleet;
    this.stats.people = fleet ? fleet.actors.length : 0;
    this._syncMotionFleets();
  }

  attachMotion(motion) {
    this.motion = motion;
    motion.setOccluders((x, y) => this.occludersAt(x, y));
    this._syncMotionFleets();
  }

  _syncMotionFleets() {
    if (!this.motion) return;
    this.motion.attach({
      boats: this.boatFleet,
      cars: this.carFleet,
      people: this.peopleFleet,
    });
  }

  /** 一帧：推进所有运动物；doDraw 为 false 时只推进不重画（飞行动画帧） */
  tickDynamic(dt, doDraw = true) {
    const motion = this.motion;
    if (!motion) return null;
    const vb = this.viewBoxFreeze || this.camera.viewBox;
    const mx = vb.width * MOTION.viewMargin;
    const my = vb.height * MOTION.viewMargin;
    const view = {
      minX: vb.minX - mx, maxX: vb.maxX + mx,
      minY: vb.minY - my, maxY: vb.maxY + my,
    };
    motion.update(dt, view);
    if (doDraw) {
      // 世界→视口矩阵直接问 SVG：图层缓存期间它把 CSS 平移/缩放都算进去了，
      // canvas 因此和地图严丝合缝，不用第二套相机状态。
      const m = this.screenCTM ? this.screenCTM() : null;
      const screen = m && m.a
        ? { s: m.a, ox: m.e, oy: m.f, dt }
        : {
          s: Math.max(0.02, this.camera.scale),
          ox: -500 + (0 - vb.minX) * this.camera.scale,
          oy: -500 + (0 - vb.minY) * this.camera.scale,
          dt,
        };
      motion.draw(screen);
      const st = motion.stats;
      this.stats.motion = { ...st };
      this.stats.boats = st.boats;
      this.stats.cars = st.cars;
      this.stats.carsMoving = st.cars;
      this.stats.people = st.people;
      this.stats.motionDrawn = st.drawn;
    }
    return this.boatFleet || this.carFleet;
  }

  /** 兼容旧调用：只推进船 */
  tickBoats(dt) {
    return this.tickDynamic(dt);
  }

  /**
   * 遮挡网格：乔木（阔叶/柳/松/桃），格 64 m，只存树干。
   *
   * canvas 整体压在静态层上方，所以「树在物体前面」时只能挖洞。实测按
   * assetWorldH 拟合的树冠椭圆比实际绘制范围大不少：白堤上一名走在空路
   * 中间的行人会被整块擦掉。宁可保留「人从树冠前掠过」这个瑕疵，也不
   * 能把空地上的人裁没，因此这里只挖树干那条贴地窄带。
   * 树冠遮挡的观感差异记录在 docs/MOTION_LAYER.md「已知限制」。
   */
  _buildOccluderGrid() {
    const cell = 64;
    const grid = new Map();
    (this.staticVisible || []).forEach((it) => {
      if (!['broadleaf', 'willow', 'pine', 'peach'].includes(it.kind)) return;
      const H = Math.max(0, it.assetWorldH || it.worldH || 38);
      if (H < 8) return;
      const y = it._anchorY ?? it.y;
      const key = `${Math.floor(it.x / cell)},${Math.floor(y / cell)}`;
      let list = grid.get(key);
      if (!list) { list = []; grid.set(key, list); }
      list.push({ x: it.x, y, w: Math.max(0.7, H * 0.055), h: Math.max(4, H * 0.42) });
    });
    this._ocGrid = { cell, grid };
  }

  occludersAt(x, y, pad = 1.3) {
    const g = this._ocGrid;
    if (!g) return null;
    const cx = Math.floor(x / g.cell);
    const cy = Math.floor(y / g.cell);
    let out = null;
    for (let i = cx - 2; i <= cx + 2; i += 1) {
      for (let j = cy - 2; j <= cy + 2; j += 1) {
        const list = g.grid.get(`${i},${j}`);
        if (!list) continue;
        list.forEach((o) => {
          if (o.y <= y + 0.6) return;                  // 树在物体后面，不用挡
          if (o.y - y > 22) return;                    // 太远的树不当前景
          if (Math.abs(o.x - x) > o.w * 0.5 + pad) return;
          if (!out) out = [];
          out.push(o);
        });
      }
    }
    return out;
  }


  /** 相机变化才重排静态物；船每帧单独插队 */
  /** 静态物排一次：算锚点 y、排序、按序塞进 actors 层（此后不再动顺序） */
  _orderStatic() {
    const items = this.actors.slice();
    items.forEach((item) => {
      item._anchorY = item.y - (item.baseLift || 0) + (item.zBias || 0);
    });
    items.sort((a, b) => a._anchorY - b._anchorY);
    const frag = document.createDocumentFragment();
    items.forEach((it) => {
      it.node.parentNode?.removeChild(it.node);
      frag.appendChild(it.node);
    });
    this.layers.actors.appendChild(frag);
    this.staticVisible = items;
    this._staticOrdered = true;
    this._buildOccluderGrid();
  }

  /**
   * 相机变化时才走：可见性 + transform。
   * 只写真正变化的属性——D 模式立牌/树的 transform 与相机倍率无关，
   * 平移时一个属性都不该写；否则 1800 个 setAttribute 每帧 30 ms。
   */
  _layoutStatic() {
    const cam = this.camera;
    const v = cam.viewBox;
    const margin = 260 / cam.scale;
    const inAssetMode = this.mode === 'D';
    // 平移不改倍率：立牌的 transform 与倍率无关，程序化精灵只在倍率变时才变
    const sameScale = this._layoutScale === cam.scale;
    let count = 0;
    const items = this.staticVisible;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const offscreen = item.x < v.minX - margin || item.x > v.maxX + margin ||
        item.y < v.minY - margin || item.y > v.maxY + margin;
      // 只有 D 才出现的资产（湖石）在 C 模式里是空节点，别计入可见立体物
      const disp = (offscreen || !item.node.firstChild) ? 'none' : '';
      if (item._disp !== disp) {
        item._disp = disp;
        item.node.style.display = disp;
      }
      if (item.shadowNode) {
        const sd = (disp === 'none' || !inAssetMode) ? 'none' : '';
        if (item._shDisp !== sd) {
          item._shDisp = sd;
          item.shadowNode.style.display = sd;
        }
        if (sd === '') {
          const stf = `translate(${r1(item.x)} ${r1(item.y - (item.baseLift || 0))})`;
          if (stf !== item._shTf) {
            item._shTf = stf;
            item.shadowNode.setAttribute('transform', stf);
          }
        }
      }
      if (disp === 'none') continue;
      // 立牌/桥的 k 只由世界尺寸决定，和相机倍率无关 → 缩放动画时不重算；
      // 但第一次必须算（否则节点留在默认位置/比例，会出现巨型建筑）
      const scaleFree = !!(item.bridgeK || (item.assetActive && item.assetWorldH));
      if (item._tf === undefined || (!sameScale && !scaleFree)) {
        const tf = spriteTransform(item, cam.scale);
        if (tf !== item._tf) {
          item._tf = tf;
          item.node.setAttribute('transform', tf);
        }
      }
      count += 1;
    }
    this._layoutScale = cam.scale;
    this.stats.actors = count;
  }

  /** 每帧：viewBox + 固定屏幕线宽 + 立体物按 y 重排 + 标签定位 */
  render() {
    const cam = this.camera;
    const v = cam.viewBox;
    // 相机没动就跳过整层属性/标签写入：否则每帧重设 viewBox 与 --ml-px
    // 会让整棵 SVG（含 defs 里一万多个节点）重新做样式解析，帧率直接掉到个位数。
    const camKey = `${v.minX.toFixed(1)},${v.minY.toFixed(1)},`
      + `${v.width.toFixed(1)},${v.height.toFixed(1)}`;
    // 冻结期间不动 viewBox、不重排静态物：画布上已经是光栅化好的纹理，
    // 相机位移全靠外层 CSS transform。船车仍同步（节点少，重绘代价小）。
    const camChanged = !this.viewBoxFreeze && camKey !== this._camKey;
    if (camChanged) {
      this._camKey = camKey;
      this.svg.setAttribute('viewBox',
        `${v.minX.toFixed(1)} ${v.minY.toFixed(1)} ${v.width.toFixed(1)} ${v.height.toFixed(1)}`);
      this.svg.style.setProperty('--ml-px', 1 / cam.scale);
      // 堤岸/水面细节的线宽按屏幕像素恒定（远看不糊、近看不粗）
      this.layers.waterDetail.style.opacity = cam.scale < 0.5 ? '0.5' : '1';
      this._layoutStatic();
      this._syncLabels();
      this._syncPlaceholders();
    }

    const now = performance.now();
    // 调试面板才统计 DOM：2.4 万节点 querySelectorAll('*') 一次十几毫秒，
    // 出图/日常浏览时这个数没人看，白花。
    if (now - this._statsAt > 1200) {
      this._statsAt = now;
      if (document.body.classList.contains('is-dev')) {
        this.stats.domNodes = this.svg.querySelectorAll('*').length;
      }
    }
  }

  _syncPlaceholders() {
    if (!this.placeholderNodes?.length) return;
    const px = 1 / this.camera.scale;
    this.placeholderNodes.forEach(({ rect, t }) => {
      if (rect) rect.setAttribute('stroke-width', (2.4 * px).toFixed(2));
      t.setAttribute('style', `font-size:${(12 * px).toFixed(2)}px;stroke-width:${(3 * px).toFixed(2)}px`);
    });
  }

  _syncLabels() {
    let g = this.layers.labels;
    if (!g.dataset.ready) {
      const s = this.scene;
      const byId = (id) => s.islands.find((i) => i.id === id);
      const x = byId('xiaoyingzhou');
      const h = byId('huxinting');
      const r = byId('ruangongdun');
      const gs = byId('gushan');
      const items = [];
      if (x) items.push({ name: '小瀛洲 · 三潭印月', at: [x.centroid[0], x.centroid[1] - 46] });
      if (h) items.push({ name: '湖心亭', at: [h.centroid[0], h.centroid[1] - 30] });
      if (r) items.push({ name: '阮公墩', at: [r.centroid[0], r.centroid[1] - 26] });
      if (gs) items.push({ name: '孤山', at: [gs.centroid[0] + 100, gs.centroid[1] + 40] });
      items.push({ name: '苏堤', at: [-1050, 250] });
      // 断桥：名字贴桥中段、偏向湖面一侧，位置由桥两端算，不写死坐标
      const dq = (s.buildings || []).find((b) => b.id === 'duanqiao');
      if (dq?.bridgeEnds?.length === 2) {
        const [p0, p1] = dq.bridgeEnds;
        const dx = p1[0] - p0[0];
        const dy = p1[1] - p0[1];
        const len = Math.hypot(dx, dy) || 1;
        // 两条法线取 y 为正（朝南、朝外西湖）的那条，避开岸上的北山街路面
        let nx = -dy / len;
        let ny = dx / len;
        if (ny < 0) { nx = -nx; ny = -ny; }
        const off = 19;
        items.push({
          name: '断桥',
          at: [(p0[0] + p1[0]) / 2 + nx * off, (p0[1] + p1[1]) / 2 + ny * off],
        });
      }
      // 三条环湖道路的标签跟着道路中线走，并沿路向旋转
      (s.roads || []).filter((rd) => !rd.noLabel).forEach((rd) => items.push({
        name: rd.name, at: [rd.label.x, rd.label.y], angle: rd.label.angle,
      }));
      items.forEach((it) => {
        const attrs = { class: 'ml-label', 'text-anchor': 'middle',
          x: it.at[0], y: it.at[1] };
        if (it.angle) attrs.transform = `rotate(${it.angle} ${it.at[0]} ${it.at[1]})`;
        const t = el('text', attrs);
        t.textContent = it.name;
        g.appendChild(t);
      });
      g.dataset.ready = '1';
    }
    const px = 1 / this.camera.scale;
    g.querySelectorAll('.ml-label').forEach((t) => {
      t.setAttribute('style', `font-size:${(13 * px).toFixed(2)}px`);
      t.setAttribute('stroke-width', `${(3.2 * px).toFixed(2)}px`);
    });
  }
}
