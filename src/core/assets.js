/**
 * 素材注册与加载器（Asset Registry）
 * ------------------------------------------------------------------
 * 职责：
 *   1. 从 assets/manifest.json 读取统一素材描述（assetId / 类型 / 尺寸 /
 *      锚点 / 绘制层级 / 可见层级 / 缩放模式 / 状态变体）
 *   2. 按 ID 加载，Promise 缓存去重，失败降级到默认版本或占位
 *   3. 解析 season / weather / time 状态 → 实际素材版本
 *   4. 提供固定屏幕 / 随地图 / 有界缩放三种 scaleMode 的计算
 *
 * 设计约束：
 *   - SVG 素材用「文本注入」而不是 <img>，这样图形里的 var(--foliage)
 *     等 CSS 变量能穿透主题，季节/昼夜换色继续生效。
 *   - PNG / WebP 用 <image> 元素，不参与 CSS 换色（本轮仅验证接入能力）。
 *   - 现有 registry.js 的内联 SVG 继续可用：素材清单里存在 assetId 时
 *     优先用外部素材，否则回退到内联 svg。替换素材只改 manifest，不改渲染器。
 *
 * 本轮 manifest 里放的都是「技术验证用占位素材」，不是正式美术。
 */

const STATE_KEYS = ['season', 'weather', 'time'];

/** 生成缺失/失败时的占位标记（虚线框 + 素材名），保证任何缺失都可见可查 */
export function placeholderMarkup(assetId, width = 100, height = 100) {
  const label = String(assetId || 'unknown').slice(0, 14);
  return `
    <rect x="2" y="2" width="${width - 4}" height="${height - 4}" rx="6"
      fill="none" stroke="var(--accent)" stroke-width="2" stroke-dasharray="6 4" opacity=".7"/>
    <path d="M${width / 2} ${height / 2 - 10} L${width / 2} ${height / 2 + 10}
      M${width / 2 - 10} ${height / 2} L${width / 2 + 10} ${height / 2}"
      stroke="var(--accent)" stroke-width="2" opacity=".7"/>
    <text x="${width / 2}" y="${height - 8}" text-anchor="middle"
      font-size="11" fill="var(--accent)" opacity=".85">${label}</text>
  `;
}

/**
 * 从完整 SVG 文件文本里提取 <svg> 内部内容，并把 viewBox 归一化到设计尺寸。
 * 返回 { body, vbWidth, vbHeight }；渲染器据此套一层 scale 变换。
 */
export function extractSvgBody(text) {
  const match = /<svg\b([^>]*)>([\s\S]*?)<\/svg>/i.exec(text || '');
  if (!match) return { body: text || '', vbWidth: 0, vbHeight: 0 };
  const attrs = match[1];
  const vb = /viewBox\s*=\s*["']([^"']+)["']/i.exec(attrs);
  let vbWidth = 0;
  let vbHeight = 0;
  if (vb) {
    const parts = vb[1].trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4) { vbWidth = parts[2]; vbHeight = parts[3]; }
  }
  if (!vbWidth) {
    vbWidth = Number(/width\s*=\s*["']([\d.]+)/i.exec(attrs)?.[1] || 0);
    vbHeight = Number(/height\s*=\s*["']([\d.]+)/i.exec(attrs)?.[1] || 0);
  }
  return { body: match[2], vbWidth, vbHeight };
}

/** 判断是否为位图路径 */
const isRaster = (source) => /\.(png|webp|jpe?g|gif)(\?|$)/i.test(source || '');

/**
 * 解析状态变体键：支持「维度:值」「维度1:值1|维度2:值2」「裸值」三种写法。
 * 返回该变体在给定状态下是否命中。
 */
function variantMatches(key, state) {
  if (!key || key === 'default') return false;
  const segments = key.split('|');
  return segments.every((segment) => {
    if (segment.includes(':')) {
      const [dimension, value] = segment.split(':');
      return state[dimension] === value;
    }
    return STATE_KEYS.some((dimension) => state[dimension] === segment);
  });
}

/**
 * 按状态挑选最匹配的变体源：
 *   精确多维组合 > 单维度 > 裸值 > default。
 * 同优先级下按 manifest 书写顺序取第一个。
 */
/**
 * 按分层档位（tiers，如 S/M/L）取绘制源与尺寸覆盖。
 * 分层素材的每一档不只是缩放：细节、锚点、目标像素都可能不同，所以要整档覆盖 asset。
 * 未声明该档时返回 null，调用方继续用主 source。
 */
function resolveTier(asset, tier) {
  const spec = tier && asset?.tiers?.[tier];
  if (!spec) return null;
  return { source: spec.source || asset.source, asset: { ...asset, ...spec } };
}

export function pickVariantSource(asset, state) {  const variants = asset?.stateVariants || {};
  const keys = Object.keys(variants);
  let best = null;
  let bestScore = -1;
  for (const key of keys) {
    if (!variantMatches(key, state)) continue;
    const segmentCount = key.split('|').length;
    const explicit = key.includes(':') ? 2 : 0; // 带维度名优先级高于裸值
    const score = segmentCount * 10 + explicit;
    if (score > bestScore) { bestScore = score; best = variants[key]; }
  }
  return best || variants.default || asset?.source || null;
}

/**
 * 计算素材在给定环境下的缩放因子。
 * @returns {number} k —— 作用在素材设计坐标上的 scale
 */
export function scaleFactor(asset, { scale, px, minPx = 10, maxPx = 240, worldMeters = 0, levelIndex = null } = {}) {
  // 设计基准：默认按 width；素材包按「目标高度」标注时改用 height。
  // 例：duanqiao 设计尺寸 931×741，包里写 03 层显示高度 56px → design=741。
  const design = asset.designDimension === 'height'
    ? (asset.height || asset.width || 100)
    : (asset.width || 100);
  const mode = asset.scaleMode || 'fixed';
  if (mode === 'geographic') {
    // 世界尺寸固定：素材随地图比例尺一起放大缩小
    const meters = worldMeters || asset.worldMeters || design;
    return meters / design;
  }
  if (mode === 'bounded') {
    // 随地图缩放，但屏幕尺寸被夹在 minPx..maxPx 之间
    const meters = worldMeters || asset.worldMeters || design;
    const wantedPx = meters * scale;
    const clampedPx = Math.max(minPx, Math.min(maxPx, wantedPx));
    return clampedPx / scale / design;
  }
  // fixed：固定屏幕尺寸。素材可按语义层声明不同像素高度（如 v0.1 包柳树 03=20/04=28）。
  // 实例显式传 px 时优先，保证实例级覆盖仍然有效。
  let targetPx = px || asset.defaultPx || 24;
  if (px === undefined && asset.zoomPx && levelIndex !== null && asset.zoomPx[levelIndex] != null) {
    targetPx = asset.zoomPx[levelIndex];
  }
  return targetPx / scale / design;
}

export class AssetRegistry {
  constructor({ manifestUrl = 'assets/manifest.json', onChange = () => {} } = {}) {
    this.manifestUrl = manifestUrl;
    this.onChange = onChange;
    this.byId = new Map();
    /** @type {Map<string, Promise>} 加载去重：同一 source 只抓一次 */
    this.pending = new Map();
    /** @type {Map<string, {body:string, raster:boolean, vbWidth:number, vbHeight:number}>} */
    this.cache = new Map();
    /** 加载/解析错误，供 UI 错误提示面板读取 */
    this.errors = [];
    this.ready = false;
  }

  /** 拉取清单并注册素材描述 */
  async load() {
    let manifest;
    try {
      const response = await fetch(this.manifestUrl, { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      manifest = await response.json();
    } catch (error) {
      this._error('manifest', this.manifestUrl, error);
      this.ready = true;
      return this;
    }

    const defaults = manifest.defaults || {};
    (manifest.assets || []).forEach((raw) => {
      const asset = { ...defaults, ...raw };
      if (!asset.assetId) {
        this._error('manifest', '(unnamed)', new Error('缺少 assetId'));
        return;
      }
      this.byId.set(asset.assetId, Object.freeze(asset));
    });
    this.ready = true;
    return this;
  }

  get(assetId) {
    return this.byId.get(assetId) || null;
  }

  /** 按 source 路径同步读取缓存内容（用于焦点精细版等额外变体） */
  getRaw(source, assetId = '') {
    if (!source) return null;
    if (this.cache.has(source)) return this.cache.get(source);
    this._loadSource(source)
      .then(() => this.onChange())
      .catch((error) => this._error(assetId || source, source, error));
    return null;
  }

  /** 素材数量与加载情况摘要，供 HUD / 文档引用 */
  summary() {
    let loaded = 0;
    this.byId.forEach((asset) => {
      const source = asset.source;
      if (source && this.cache.has(source)) loaded += 1;
    });
    return {
      total: this.byId.size,
      loaded,
      errors: this.errors.length,
      ready: this.ready,
    };
  }

  /**
   * 加载单个 source（去重）。SVG 文本注入、位图仅登记 URL。
   * 失败时记录错误并抛给调用方，由 resolve() 统一降级。
   */
  async _loadSource(source) {
    if (this.cache.has(source)) return this.cache.get(source);
    if (this.pending.has(source)) return this.pending.get(source);

    const task = (async () => {
      if (isRaster(source)) {
        // 位图：浏览器自行解码，这里只登记，真正加载由 <image> 触发
        const result = { body: '', raster: true, vbWidth: 0, vbHeight: 0 };
        this.cache.set(source, result);
        return result;
      }
      const response = await fetch(source, { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      const { body, vbWidth, vbHeight } = extractSvgBody(text);
      const result = { body, raster: false, vbWidth, vbHeight };
      this.cache.set(source, result);
      return result;
    })();

    this.pending.set(source, task);
    try {
      return await task;
    } finally {
      this.pending.delete(source);
    }
  }

  /**
   * 解析素材在当前状态下的可用内容。
   * @returns {Promise<{body:string, raster:boolean, source:string, asset:object}|null>}
   *          null 表示该 assetId 不存在（调用方应使用内联素材或自定义占位）
   */
  async resolve(assetId, state, tier = null) {
    const asset = this.byId.get(assetId);
    if (!asset) return null;
    const chosen = resolveTier(asset, tier);
    const effective = chosen ? chosen.asset : asset;
    const primary = pickVariantSource(effective, state) || effective.source;
    for (const source of [primary, chosen?.source, asset.source].filter(Boolean)) {
      try {
        const loaded = await this._loadSource(source);
        return { ...loaded, source, asset: effective };
      } catch (error) {
        this._error(assetId, source, error);
      }
    }
    // 全部失败 → 占位标记，地图不破图
    return {
      body: placeholderMarkup(assetId, effective.width, effective.height),
      raster: false,
      source: 'placeholder',
      asset: effective,
      failed: true,
    };
  }

  /**
   * 同步读取已缓存素材（渲染循环每帧调用）。
   * 未缓存时后台加载并触发一次重绘，本帧返回 null；配合 preload() 使用可避免首帧空白。
   */
  contentOf(assetId, state, tier = null) {
    const asset = this.byId.get(assetId);
    if (!asset) return null;
    const chosen = resolveTier(asset, tier);
    const effective = chosen ? chosen.asset : asset;
    const source = pickVariantSource(effective, state) || effective.source;
    if (!source) return null;
    if (this.cache.has(source)) {
      const cached = this.cache.get(source);
      return { ...cached, source, asset: effective };
    }
    // 后台加载；_loadSource 内部去重，重复调用不会重复抓取
    this._loadSource(source)
      .then(() => this.onChange())
      .catch((error) => this._error(assetId, source, error));
    return null;
  }

  /** 预加载一批素材；tiers 传档位名数组可只预取指定档，省略则取全部 */
  async preload(ids = [], state = {}, tiers = null) {
    const jobs = [];
    ids.forEach((id) => {
      const asset = this.byId.get(id);
      if (!asset) return;
      // 只预取当前档与相邻档，不做「未来素材全量加载」
      const tierSources = tiers
        ? tiers.map((key) => asset.tiers?.[key]?.source).filter(Boolean)
        : Object.values(asset.tiers || {}).map((tier) => tier.source);
      const sources = [
        asset.source,
        ...Object.values(asset.stateVariants || {}),
        ...tierSources,
      ];
      [...new Set(sources.filter(Boolean))].forEach((source) => {
        jobs.push(this._loadSource(source).catch((error) => this._error(id, source, error)));
      });
    });
    await Promise.all(jobs);
    if (jobs.length) this.onChange();
  }

  /** 状态变化后，预取新状态下被选中的变体（若尚未缓存），完成后通知重绘 */
  async syncState(state) {
    const jobs = [];
    this.byId.forEach((asset) => {
      const source = pickVariantSource(asset, state);
      if (source && !this.cache.has(source)) {
        jobs.push(this._loadSource(source).catch((error) => this._error(asset.assetId, source, error)));
      }
    });
    if (jobs.length) {
      await Promise.all(jobs);
      this.onChange();
    }
  }

  _error(assetId, source, error) {
    const message = `${assetId} @ ${source}: ${error?.message || error}`;
    // 去重：同一错误不重复堆积
    if (this.errors.includes(message)) return;
    this.errors.push(message);
    console.warn('[AssetRegistry]', message);
    this.onChange();
  }
}
