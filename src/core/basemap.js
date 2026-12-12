/**
 * 底图图层
 * ------------------------------------------------------------------
 * 把 assets/basemap 的栅格底图接进统一的 SVG 世界坐标系。
 *
 * 关键事实：底图与项目共用同一套投影原点与 viewBox（见 basemap.json），
 * 因此底图不需要任何配准计算，直接铺在 viewBox 矩形上即可对齐。
 * 这一点是本次接入能成立的全部前提，也是「底图当几何真源」的前提。
 *
 * 三级分辨率：
 *   0.00–0.06  2048px 单图   （疆域层，底图只是中间一小块）
 *   0.06–0.35  4096px 单图   （西湖及周边）
 *   0.35+      8192px 瓦片   （路线 / 现场，按视口裁剪，单屏约 20–40 片）
 *
 * 单图/瓦片共用同一套「图像像素 → 世界米」换算：世界 = viewBox 原点 + 像素 × 比例。
 * 该比例由 basemap.json 的 viewBox 与图像实际尺寸导出，不是猜的。
 */

const VIEW = Object.freeze({ x: -5318, y: -4120, w: 8084, h: 8720 });

const SOURCES = Object.freeze({
  2048: { src: 'assets/basemap/westlake-base-2048.webp', w: 2048, h: 2209 },
  4096: { src: 'assets/basemap/westlake-base-4096.webp', w: 4096, h: 4418 },
  8192: { src: 'assets/basemap/westlake-base-8192.webp', w: 8192, h: 8836 },
});

/** 瓦片网格：256px/片，32 列 × 35 行（末行只到 8836px） */
const TILE = Object.freeze({ size: 256, cols: 32, rows: 35 });

export const BASEMAP_META = Object.freeze({
  viewBox: [VIEW.x, VIEW.y, VIEW.w, VIEW.h],
  attribution: '© OpenStreetMap contributors (ODbL)',
  sources: Object.values(SOURCES).map((s) => s.src),
  extentLonLat: [
    [120.089700, 30.283260],
    [120.173763, 30.204399],
  ],
});

const NS = 'http://www.w3.org/2000/svg';

export class BasemapLayer {
  constructor(group) {
    this.group = group;
    this.nodes = new Map();
    this.mode = null;
    this.visible = false;
    this.failed = false;
    this.stats = { mode: 'idle', nodes: 0 };
    group.setAttribute('data-basemap', '');
  }

  /** 世界米 / 图像像素（按 8192 基准，其余分辨率等比） */
  static get worldPerPx() {
    return { x: VIEW.w / SOURCES[8192].w, y: VIEW.h / SOURCES[8192].h };
  }

  setVisible(visible) {
    this.visible = Boolean(visible);
    this.group.style.display = this.visible ? '' : 'none';
    return this.visible;
  }

  /** 单图模式：一张 image 铺满整个 viewBox */
  _ensureSingle(pxSize) {
    const key = `single-${pxSize}`;
    let node = this.nodes.get(key);
    if (node) return node;
    const s = SOURCES[pxSize];
    node = document.createElementNS(NS, 'image');
    node.setAttribute('href', s.src);
    node.setAttribute('x', VIEW.x);
    node.setAttribute('y', VIEW.y);
    node.setAttribute('width', VIEW.w);
    node.setAttribute('height', VIEW.h);
    node.setAttribute('preserveAspectRatio', 'none');
    node.setAttribute('image-rendering', 'auto');
    node.addEventListener('error', () => { this.failed = true; });
    this.group.appendChild(node);
    this.nodes.set(key, node);
    return node;
  }

  /** 瓦片模式：只创建与视口相交的片，移出视口即销毁 */
  _syncTiles(view) {
    const { x: wppx, y: wppy } = BasemapLayer.worldPerPx;
    const ts = TILE.size;
    const c0 = Math.max(0, Math.floor((view.minX - VIEW.x) / (ts * wppx)));
    const c1 = Math.min(TILE.cols - 1, Math.floor((view.maxX - VIEW.x) / (ts * wppx)));
    const r0 = Math.max(0, Math.floor((view.minY - VIEW.y) / (ts * wppy)));
    const r1 = Math.min(TILE.rows - 1, Math.floor((view.maxY - VIEW.y) / (ts * wppy)));

    const seen = new Set();
    for (let r = r0; r <= r1; r += 1) {
      for (let c = c0; c <= c1; c += 1) {
        const key = `t-${r}-${c}`;
        seen.add(key);
        if (this.nodes.has(key)) continue;
        const hPx = Math.min(ts, SOURCES[8192].h - r * ts);
        const node = document.createElementNS(NS, 'image');
        node.setAttribute('href', `assets/basemap/tiles/${r}_${c}.webp`);
        node.setAttribute('x', (VIEW.x + c * ts * wppx).toFixed(2));
        node.setAttribute('y', (VIEW.y + r * ts * wppy).toFixed(2));
        // 每片向右下多铺 1 图像像素：相邻片重叠半像素，消除亚像素接缝白线
        node.setAttribute('width', ((ts + 1) * wppx).toFixed(2));
        node.setAttribute('height', ((hPx + 1) * wppy).toFixed(2));
        node.setAttribute('preserveAspectRatio', 'none');
        this.group.appendChild(node);
        this.nodes.set(key, node);
      }
    }
    for (const [key, node] of this.nodes) {
      if (key.startsWith('t-') && !seen.has(key)) {
        node.remove();
        this.nodes.delete(key);
      }
    }
  }

  /** 每帧调用：按缩放选分辨率并铺图 */
  update(view, scale) {
    if (!this.visible || this.failed) {
      this.stats = { mode: 'off', nodes: this.nodes.size };
      return;
    }
    let mode = 'single-4096';
    if (scale < 0.06) mode = 'single-2048';
    else if (scale >= 0.35) mode = 'tiles';

    if (mode !== this.mode) {
      for (const [key, node] of this.nodes) {
        if (key !== mode) { node.remove(); this.nodes.delete(key); }
      }
      this.mode = mode;
    }

    if (mode === 'tiles') this._syncTiles(view);
    else this._ensureSingle(mode === 'single-2048' ? 2048 : 4096);

    this.stats = { mode, nodes: this.nodes.size };
  }
}
