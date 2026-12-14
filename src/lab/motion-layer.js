/**
 * 运动层：船 / 车 / 人 / 鸟统一画在一张 canvas 上
 * ------------------------------------------------------------------
 * 为什么不用 SVG：每帧给船车改 transform，浏览器要为整棵 2.3 万节点重算样式
 * （见 docs/LAYER_CACHE.md），而这次要把人物也加进来，节点只会更多。
 * canvas 每帧只做几十次 drawImage，代价与地图规模无关。
 *
 * 关键做法：
 *   1. 每张素材（文件 × 航向 × 帧）第一次用到时，把 SVG 栅格化成位图缓存；
 *      之后缩放只 drawImage。缓存按「屏显倍率档 1×/2×/3×」各存一份，
 *      跨档（放大到当前位图开始发虚）才重建。
 *   2. 只画视口内的物体；视口外由 fleet 按 1 Hz 推进位置，回到画面时淡入。
 *   3. 每类物体有 LOD 门槛（MOTION.lod），出现/消失 300 ms 淡入淡出。
 *   4. 遮挡只在树附近处理：canvas 整体压在静态层上方，若物体锚点落在
 *      某棵乔木的树冠后面，用 even-odd 裁剪把树冠椭圆挖掉。
 *   5. 相机不动时用脏矩形擦上一帧画过的范围，不整屏 clearRect。
 *
 * 坐标：canvas 覆盖整个视口，绘制矩阵由 svg.getScreenCTM() 逐帧传入，
 * 因此图层缓存期间的 CSS 平移/缩放动画也被精确镜像，不需要两套相机状态。
 */
import { BOATS, CARS, MOTION, PEOPLE } from './config.js';

const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const dynBoost = (conf, scale) => Math.min(
  conf.boostMax,
  Math.max(conf.sizeBoost, conf.minPx / (conf.refLen * Math.max(0.02, scale))),
);
const isDarkWake = (n) => (n.getAttribute('fill') || '').toLowerCase() === '#1f5c66';

/**
 * 船尾迹拆两半：
 *   body —— 船体 + 深色吃水阴影（停船也保留）
 *   foam —— 浅色水纹（跟航速淡出，canvas 里用 globalAlpha 叠）
 * 车/人只有整图。
 */
function svgVariant(text, mode) {
  if (mode === 'full') return text;
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = doc.documentElement;
  const wake = root.querySelector('#wake');
  if (!wake) return mode === 'body' ? text : null;
  const kids = [...wake.children];
  if (mode === 'body') {
    kids.forEach((n) => { if (!isDarkWake(n)) n.remove(); });
  } else {
    // 只留浅色水纹：其余节点（含船体）全部删掉
    kids.forEach((n) => { if (isDarkWake(n)) n.remove(); });
    [...root.children].forEach((n) => { if (n !== wake) n.remove(); });
  }
  return new XMLSerializer().serializeToString(doc);
}

export class MotionLayer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: true });
    this.fleets = { boats: null, cars: null, people: null };
    this.cache = new Map();       // url|mode|band → 离屏 canvas（null = 不存在）
    this.loading = new Set();
    this.dpr = 1;
    this.cssW = 0;
    this.cssH = 0;
    this._rects = [];
    this._viewKey = '';
    this._occluders = null;
    this.stats = {
      drawn: 0, boats: 0, cars: 0, people: 0, bmp: this.cache.size, band: 1,
    };
  }

  attach(fleets) { Object.assign(this.fleets, fleets); }

  /** 树冠遮挡查询：(x, y) → [{x, y, h}]，由 renderer 提供 */
  setOccluders(fn) { this._occluders = fn; }

  resize(cssW, cssH, dpr = 1) {
    const d = clamp(dpr, 1, MOTION.dprCap);
    this.cssW = cssW;
    this.cssH = cssH;
    this.dpr = d;
    const w = Math.max(1, Math.round(cssW * d));
    const h = Math.max(1, Math.round(cssH * d));
    if (this.canvas.width === w && this.canvas.height === h) return;
    this.canvas.width = w;
    this.canvas.height = h;
    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;
    this._rects = [];
    this._viewKey = '';
  }

  // ---- 素材栅格化 -------------------------------------------------

  _raster(url, mode, band, vb) {
    const key = `${url}|${mode}|${band}`;
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;
    if (this.loading.has(key)) return null;
    this.loading.add(key);
    (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`${res.status}`);
        const svg = svgVariant(await res.text(), mode);
        if (!svg) { this.cache.set(key, null); return; }
        const img = new Image();
        img.decoding = 'async';
        img.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
        await img.decode();
        const w = Math.max(1, Math.round((vb?.[0] || img.naturalWidth || 64) * band));
        const h = Math.max(1, Math.round((vb?.[1] || img.naturalHeight || 64) * band));
        const cv = document.createElement('canvas');
        cv.width = w;
        cv.height = h;
        cv.getContext('2d').drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(img.src);
        this.cache.set(key, cv);
        if (this.cache.size > 900) {
          // 长时间来回跨档会堆位图；先淘汰最早的一批，最多留下 3 档常用图
          let n = 0;
          for (const k of this.cache.keys()) {
            this.cache.delete(k);
            if ((n += 1) > 300) break;
          }
        }
      } catch (err) {
        console.warn('[motion] 素材栅格化失败：', url, err);
        this.cache.set(key, null);
      } finally {
        this.loading.delete(key);
      }
    })();
    return null;
  }

  // ---- 每帧 -------------------------------------------------------

  update(dt, view) {
    const { boats, cars, people } = this.fleets;
    if (boats && !boats.paused) boats.update(dt, view);
    if (cars && !cars.paused) cars.update(dt, view);
    if (people && !people.paused) { people.update(dt, view); people.syncArt(); }
  }

  /**
   * @param {object} screen { s, ox, oy, dpr }：世界 (0,0) 落在视口 CSS 坐标
   *   (ox, oy)，每米 s 个 CSS 像素——直接来自 svg.getScreenCTM()。
   */
  draw(screen) {
    const cv = this.canvas;
    const ctx = this.ctx;
    if (!cv.width || !cv.height || !this.cssW) return;
    const dpr = screen.dpr || this.dpr;
    const s = Math.max(1e-4, screen.s);
    const a = s * dpr;                 // 设备像素 / 世界米
    const e = (screen.ox || 0) * dpr;
    const f = (screen.oy || 0) * dpr;

    const key = `${a.toFixed(4)}|${e.toFixed(2)}|${f.toFixed(2)}|${cv.width}`;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (key !== this._viewKey) {
      this._viewKey = key;
      ctx.clearRect(0, 0, cv.width, cv.height);
      this._rects = [];
    } else {
      this._rects.forEach((r) => ctx.clearRect(r.x, r.y, r.w, r.h));
      this._rects = [];
    }
    ctx.setTransform(a, 0, 0, a, e, f);

    // 视口对应的世界矩形（外扩 10% 才算出画）
    const w0 = (0 - e) / a; const w1 = (cv.width - e) / a;
    const h0 = (0 - f) / a; const h1 = (cv.height - f) / a;
    const mx = (w1 - w0) * MOTION.viewMargin;
    const my = (h1 - h0) * MOTION.viewMargin;

    const { boats, cars, people } = this.fleets;
    const boostBoat = dynBoost(BOATS, s);
    const boostCar = dynBoost(CARS, s);
    const items = [];
    const fade = clamp(((screen.dt || 0.016) * 1000) / MOTION.fadeMs, 0, 1);

    const push = (o, kind) => {
      const art = o.art;
      if (!art) return;
      const type = o.type;
      if (!type) return;
      const pxPerM = type.pxPerM || 8;
      // 人物/鸟按 PEOPLE.sizeBoost 常量放大（跟车船的动态 boost 不同：
      // 人不能随缩放忽大忽小，否则走近走远会看出比例跳变）。
      const boost = kind === 'boat' ? boostBoat
        : kind === 'car' ? boostCar
          : PEOPLE.sizeBoost;
      const lod = kind === 'person' ? MOTION.lod.people : (MOTION.lod[o.key] ?? 0);
      const inBox = o.x >= w0 - mx && o.x <= w1 + mx && o.y >= h0 - my && o.y <= h1 + my;
      const target = inBox && s >= lod ? 1 : 0;
      o._alpha = o._alpha == null ? target
        : o._alpha + clamp(target - o._alpha, -fade, fade);
      if (o._alpha < 0.02) return;
      const wpm = boost / pxPerM;      // 世界米 / 素材像素
      const dw = art.vb[0] * wpm;
      const dh = art.vb[1] * wpm;
      items.push({
        o, kind, art, dw, dh, wpm, boost, pxPerM,
        x: o.x - art.ax * wpm,
        y: o.y - art.ay * wpm - (o.lift || 0),
        yKey: o.y,
        alpha: o._alpha,
      });
    };

    if (boats) boats.boats.forEach((b) => push(b, 'boat'));
    if (cars) cars.cars.forEach((c) => push(c, 'car'));
    if (people) people.actors.forEach((p) => push(p, 'person'));

    items.sort((p, q) => p.yKey - q.yKey);

    let drawn = 0;
    let bandUsed = 1;
    const occ = this._occluders;
    items.forEach((it) => {
      // 视口外的框直接跳过（视口内已外扩 10%，淡入淡出不会被截断）
      const inView = it.x + it.dw >= w0 - mx && it.x <= w1 + mx
        && it.y + it.dh >= h0 - my && it.y <= h1 + my;
      if (!inView) return;
      const kpx = a * it.boost / it.pxPerM;   // 设备像素 / 素材像素
      const band = kpx <= 1.06 ? 1 : kpx <= 2.15 ? 2 : MOTION.bandMax;
      bandUsed = Math.max(bandUsed, band);
      const url = (it.art.base || '') + it.art.file;
      const mode = it.kind === 'boat' ? 'body' : 'full';
      const bmp = this._raster(url, mode, band, it.art.vb);
      if (!bmp) return;

      // 树干遮挡：人/车刚好走到树干后面时，把那条贴地窄带挖掉。
      // 树冠不做裁剪（椭圆拟合不准，会把空地上的行人擦掉），见 _buildOccluderGrid。
      const clip = occ && it.kind !== 'boat'
        ? occ(it.o.x, it.o.y, Math.max(1.3, it.dw * 0.5))
        : null;
      ctx.save();
      ctx.globalAlpha = it.alpha;
      if (clip) {
        ctx.beginPath();
        ctx.rect(it.x, it.y, it.dw, it.dh);
        clip.forEach((o) => {
          ctx.rect(o.x - o.w / 2, o.y - o.h, o.w, o.h);
        });
        ctx.clip('evenodd');
      }
      ctx.drawImage(bmp, it.x, it.y, it.dw, it.dh);
      if (it.kind === 'boat') {
        const wake = clamp(it.o.wake || 0, 0, 1);
        if (wake > 0.02) {
          const wb = this._raster(url, 'wake', band, it.art.vb);
          if (wb) {
            ctx.globalAlpha = it.alpha * wake;
            ctx.drawImage(wb, it.x, it.y, it.dw, it.dh);
          }
        }
      }
      ctx.restore();
      drawn += 1;

      const dx = e + a * it.x;
      const dy = f + a * it.y;
      this._rects.push({
        x: dx - 2, y: dy - 2,
        w: it.dw * a + 4, h: it.dh * a + 4,
      });
    });

    this.stats = {
      drawn,
      boats: boats ? boats.boats.filter((b) => b._alpha > 0.02).length : 0,
      cars: cars ? cars.cars.filter((c) => c._alpha > 0.02).length : 0,
      people: people ? people.actors.filter((p) => p._alpha > 0.02).length : 0,
      bmp: this.cache.size,
      band: bandUsed,
    };
  }
}
