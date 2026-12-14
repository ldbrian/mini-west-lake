/**
 * 实验相机：复用正式版 Camera 的坐标约定与手感（对数缩放、松手吸附、
 * 一次手势最多跨一档），但档位表换成实验区自己的 VIEWS。
 * 这样正式版 camera.js 一行不动，实验可独立调倍率与构图。
 */
import { VIEWS, SCALE_TICKS } from './config.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/**
 * 缩放档位只认 SCALE_TICKS（页面左侧那把尺）——尺上有几档，滚轮就吸几档，
 * 点得到的刻度滚轮一定停得住。VIEWS 是「取景预设」（名称 + 构图倍率 + 中心），
 * 它的 scale 是构图需要（白堤要 0.85 才收得进两端），不必等于尺上的档；
 * 滚轮/双指只改倍率、保留当前画面焦点，绝不把中心拉回某个预设（比如小瀛洲）。
 *
 * 唯一例外是最小档「全湖」：它按屏幕宽高自适应（手机窄屏要缩到 0.13 才装得下
 * 整湖，写死 0.20 看上去就像默认聚焦湖心三潭印月），且落回这一档要把中心
 * 挪回湖心。所以 ZOOM_STOPS[0] / minScale 是实例字段，不是模块常量。
 */
const BASE_STOPS = SCALE_TICKS.map((t) => t.scale).sort((a, b) => a - b);
const MAX_SCALE = BASE_STOPS[BASE_STOPS.length - 1];
const GESTURE_EPS = 0.04;

const HOME_VIEW = VIEWS.find((v) => v.id === 'full') || VIEWS[0];
const HOME_CENTER = HOME_VIEW.center;

export class MiniCamera {
  constructor({ width = 1280, height = 800, fullScale = BASE_STOPS[0], onChange = () => {} } = {}) {
    this.width = width;
    this.height = height;
    // 最小档随屏幕自适应；其余四档固定。宽屏时 fullScale = 0.20，与尺面一致。
    this.minScale = fullScale;
    this.zoomStops = [this.minScale, ...BASE_STOPS.slice(1)];
    this.view = 0;
    this.scale = VIEWS[0].scale;
    this.center = { x: VIEWS[0].center[0], y: VIEWS[0].center[1] };
    this.gesture = null;
    this.onChange = onChange;
    // 动画期间用 CSS transform 预览，避免每帧重绘整棵 SVG（由 main.js 接管）
    this.onAnimStart = () => {};
    this.onAnimEnd = () => {};
    this._anim = null;
  }

  resize(w, h) {
    this.width = w; this.height = h; this.onChange(this);
  }

  /** 屏幕宽高变了：重算最小档；若正停在全湖，也跟着新倍率重新装一次整湖 */
  setFullScale(scale) {
    const wasHome = this._isHome(this.scale);
    this.minScale = scale;
    this.zoomStops = [scale, ...BASE_STOPS.slice(1)];
    if (wasHome) {
      this.scale = scale;
      this.center = { x: HOME_CENTER[0], y: HOME_CENTER[1] };
    }
    this.onChange(this);
  }

  _isHome(s) { return Math.abs(s - this.minScale) < 1e-9; }

  _nearest(s) {
    return this.zoomStops.reduce((best, v) =>
      Math.abs(Math.log(s / v)) < Math.abs(Math.log(s / best)) ? v : best, this.minScale);
  }

  get viewBox() {
    const w = this.width / this.scale;
    const h = this.height / this.scale;
    return { minX: this.center.x - w / 2, minY: this.center.y - h / 2,
      width: w, height: h, maxX: this.center.x + w / 2, maxY: this.center.y + h / 2 };
  }

  screenToWorld(sx, sy) {
    const v = this.viewBox;
    return { x: v.minX + sx / this.scale, y: v.minY + sy / this.scale };
  }

  /** 跟手缩放：以屏幕焦点为锚；松手后只吸附倍率，中心不跳到任何取景预设 */
  zoomAt(sx, sy, factor) {
    if (!this.gesture) {
      this.gesture = { startScale: this.scale, focus: { sx, sy } };
    } else {
      this.gesture.focus = { sx, sy };
    }
    this._stop();
    const before = this.screenToWorld(sx, sy);
    this.scale = clamp(this.scale * factor, this.minScale, MAX_SCALE);
    const after = this.screenToWorld(sx, sy);
    this.center.x += before.x - after.x;
    this.center.y += before.y - after.y;
    this.onChange(this);
  }

  panBy(dx, dy, silent = false) {
    this._stop();
    // 缩放后又平移过，则吸附不再围绕旧的滚轮焦点，保持当前中心
    if (this.gesture) this.gesture.focus = null;
    this.center.x -= dx / this.scale;
    this.center.y -= dy / this.scale;
    // silent：图层缓存期间同步逻辑中心，但不触发重绘（viewBox 仍冻结）
    if (!silent) this.onChange(this);
  }

  /**
   * 松手吸附：把倍率收到最近的缩放档，中心保持当前画面；
   * 只有收到最小档「全湖」时顺带回中——那一档的意思就是看整湖。
   */
  snap() {
    if (!this.gesture) return Promise.resolve();
    const { startScale, focus } = this.gesture;
    this.gesture = null;
    const delta = Math.log(this.scale / startScale);
    const toScale = Math.abs(delta) < GESTURE_EPS ? startScale : this._nearest(this.scale);
    if (this._isHome(toScale)) return this._animate(toScale, HOME_CENTER, -1);
    return this._animateZoom(toScale, focus);
  }

  /** 双击缩放：沿缩放档位走一档；缩到最小档时同样回中看整湖 */
  stepZoom(dir, focus = null) {
    this._stop();
    this.gesture = null;
    const current = this._nearest(this.scale);
    const i = clamp(this.zoomStops.indexOf(current) + Math.sign(dir), 0, this.zoomStops.length - 1);
    const to = this.zoomStops[i];
    if (this._isHome(to)) return this._animate(to, HOME_CENTER, -1);
    return this._animateZoom(to, focus);
  }

  /**
   * 只改倍率、不挪中心：缩放尺上的刻度按钮用这个。
   * 例外是最小档「全湖」——点了它就是要看整湖，所以顺手把中心挪回湖心。
   */
  zoomTo(scale) {
    this.gesture = null;
    this.view = -1;
    const to = clamp(scale, this.minScale, MAX_SCALE);
    if (this._isHome(to)) return this._animate(to, HOME_CENTER, -1);
    return this._animateZoom(to, null);
  }

  /**
   * 飞到任意世界点并停在该倍率：地标列表用这个。
   * center 是取景中心（不是锚点），调用方自己把「塔脚下」抬到画面中间。
   */
  flyTo(center, scale) {
    this.gesture = null;
    this.view = -1;
    const to = Array.isArray(center) ? center : [center.x, center.y];
    return this._animate(clamp(scale, this.minScale, MAX_SCALE), to, -1);
  }

  goToView(index, instant = false) {
    const i = clamp(Math.round(index), 0, VIEWS.length - 1);
    const v = VIEWS[i];
    // 全湖预设也走自适应倍率 + 湖心，不能写死 0.20（窄屏会装不下整湖）
    const isFull = v.id === 'full';
    const toScale = isFull ? this.minScale : v.scale;
    const toCenter = isFull ? HOME_CENTER : v.center;
    this.gesture = null;
    this._stop();
    if (instant) {
      this.view = i; this.scale = toScale;
      this.center = { x: toCenter[0], y: toCenter[1] };
      this.onChange(this);
      return Promise.resolve();
    }
    return this._animate(toScale, toCenter, i);
  }

  _animate(toScale, toCenter, toView) {
    const from = { x: this.center.x, y: this.center.y, s: this.scale };
    const dur = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 90 : 520;
    this.onAnimStart(this);
    return new Promise((resolve) => {
      const t0 = performance.now();
      const tick = (now) => {
        const t = clamp((now - t0) / dur, 0, 1);
        const e = ease(t);
        this.center.x = lerp(from.x, toCenter[0], e);
        this.center.y = lerp(from.y, toCenter[1], e);
        this.scale = Math.exp(lerp(Math.log(from.s), Math.log(toScale), e));
        this.onChange(this);
        if (t < 1) this._anim = requestAnimationFrame(tick);
        else {
          this._anim = null; this.view = toView; this.scale = toScale;
          this.center = { x: toCenter[0], y: toCenter[1] };
          this.onChange(this); this.onAnimEnd(this); resolve();
        }
      };
      this._anim = requestAnimationFrame(tick);
    });
  }

  /**
   * 只插值倍率；focus 是缩放时鼠标/双指所在的屏幕点，插值中保持该世界点不动。
   * 不触碰 this.view，也不移动取景预设中心。
   */
  _animateZoom(toScale, focus = null) {
    this._stop();
    const fromScale = this.scale;
    const world = focus
      ? this.screenToWorld(focus.sx, focus.sy)
      : { x: this.center.x, y: this.center.y };
    const centerFor = (s) => (focus
      ? { x: world.x + (this.width / 2 - focus.sx) / s,
          y: world.y + (this.height / 2 - focus.sy) / s }
      : { ...world });
    const dur = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 90 : 260;
    this.onAnimStart(this);
    return new Promise((resolve) => {
      const t0 = performance.now();
      const tick = (now) => {
        const t = clamp((now - t0) / dur, 0, 1);
        const e = ease(t);
        this.scale = Math.exp(lerp(Math.log(fromScale), Math.log(toScale), e));
        const c = centerFor(this.scale);
        this.center.x = c.x; this.center.y = c.y;
        this.onChange(this);
        if (t < 1) {
          this._anim = requestAnimationFrame(tick);
        } else {
          this._anim = null;
          this.scale = toScale;
          this.center = centerFor(toScale);
          this.onChange(this);
          this.onAnimEnd(this);
          resolve();
        }
      };
      this._anim = requestAnimationFrame(tick);
    });
  }

  _stop() {
    if (this._anim !== null) {
      cancelAnimationFrame(this._anim);
      this.onAnimEnd(this);
    }
    this._anim = null;
  }
}
