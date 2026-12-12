/**
 * 相机 / 视图变换
 * ------------------------------------------------------------------
 * 四档语义层级是可停留的唯一状态；scale 只是动画/手势中的连续倍率。
 * 静止时 scale 严格等于 LEVEL_SCALES[level]，手势松手后按对数吸附。
 * 过渡进度单独给素材交叉淡化用：t = log(scale/scaleFrom)/log(scaleTo/scaleFrom)。
 *
 * 兼容：viewBox / worldToScreen / screenToWorld / levelIndex / levelWeights /
 *       animateTo / zoomAt / panBy / onChange 全部保留原有签名。
 */
import { CAMERA_LIMITS, LEVEL_SCALES, LEVELS, TRANSITION } from '../config.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeInOutCubic = (t) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

/** 系统「减少动态效果」：只缩短时长，不改变目标状态 */
function motionDuration(ms) {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? Math.min(ms, TRANSITION.reducedDuration)
      : ms;
  } catch {
    return ms;
  }
}

export class Camera {
  constructor({ width = 1200, height = 800, onChange = () => {} } = {}) {
    this.width = width;
    this.height = height;
    this.center = { x: 0, y: 0 };
    this.level = 0;                       // 权威档位：静止时唯一有效状态
    this.scale = LEVEL_SCALES[0];         // 连续倍率：动画/手势中可落在档位之间
    this.transition = { active: false, from: 0, to: 0, t: 1 };
    this.gesture = null;                  // { fromLevel, startScale, startCenter }
    this.temporary = false;               // 程序临时构图（校准/压力测试），用户操作后解除
    this.onChange = onChange;
    this._animation = null;
    this._resolve = null;
  }

  resize(width, height) {
    this.width = width;
    this.height = height;
    // 尺寸变化只重算构图与边界，档位和世界坐标中心原样保留
    this._applyBounds();
    this.onChange(this);
  }

  get viewBox() {
    const w = this.width / this.scale;
    const h = this.height / this.scale;
    return {
      minX: this.center.x - w / 2,
      minY: this.center.y - h / 2,
      width: w,
      height: h,
      maxX: this.center.x + w / 2,
      maxY: this.center.y + h / 2,
    };
  }

  worldToScreen(x, y) {
    const v = this.viewBox;
    return { x: (x - v.minX) * this.scale, y: (y - v.minY) * this.scale };
  }

  screenToWorld(sx, sy) {
    const v = this.viewBox;
    return { x: v.minX + sx / this.scale, y: v.minY + sy / this.scale };
  }

  /** 目标档位：过渡中看 to，静止看 level */
  get targetLevel() {
    return this.transition.active ? this.transition.to : this.level;
  }

  /** 兼容旧接口：过渡过半才算切到新层，避免标签提前堆上来 */
  get levelIndex() {
    if (!this.transition.active) return this.level;
    return this.transition.t >= 0.5 ? this.transition.to : this.transition.from;
  }

  /** 素材交叉淡化用的进度，按对数倍率算，与动画时间曲线解耦 */
  transitionT() {
    const { active, from, to } = this.transition;
    if (!active || from === to) return 1;
    const a = LEVEL_SCALES[from];
    const b = LEVEL_SCALES[to];
    return clamp(Math.log(this.scale / a) / Math.log(b / a), 0, 1);
  }

  /** 过渡涉及的两个档位；静止时只有一档 */
  activeLevels() {
    const { active, from, to } = this.transition;
    return active && from !== to ? [from, to] : [this.level];
  }

  /**
   * 以屏幕焦点为锚点连续缩放（手势中调用，不吸附）。
   * 松手必须调用 snap()，否则 scale 会停在档位之间。
   */
  zoomAt(screenX, screenY, factor) {
    if (!this.gesture) {
      this.gesture = {
        fromLevel: this.level,
        startScale: this.scale,
        startCenter: { ...this.center },
      };
    }
    this._stopAnimation(false);
    const before = this.screenToWorld(screenX, screenY);
    this.scale = clamp(this.scale * factor, LEVEL_SCALES[0], LEVEL_SCALES[LEVEL_SCALES.length - 1]);
    const after = this.screenToWorld(screenX, screenY);
    this.center.x += before.x - after.x;
    this.center.y += before.y - after.y;
    this._applyBounds();

    // 一次手势最多跨一档：目标档只取出发档的相邻档
    const dir = Math.sign(Math.log(this.scale / this.gesture.startScale));
    const base = this.gesture.fromLevel;
    const to = dir === 0 ? base : clamp(base + dir, 0, LEVEL_SCALES.length - 1);
    this.transition = {
      active: to !== base,
      from: base,
      to,
      t: to === base ? 1 : clamp(
        Math.log(this.scale / LEVEL_SCALES[base]) /
        Math.log(LEVEL_SCALES[to] / LEVEL_SCALES[base]), 0, 1,
      ),
    };
    this.temporary = false;
    this.onChange(this);
  }

  /** 松手吸附：幅度很小回原档，否则按对数方向进相邻档 */
  snap(duration = TRANSITION.duration) {
    if (!this.gesture) return Promise.resolve();
    const { fromLevel, startScale } = this.gesture;
    const delta = Math.log(this.scale / startScale);
    const to = Math.abs(delta) < TRANSITION.gestureEpsilon
      ? fromLevel
      : clamp(fromLevel + Math.sign(delta), 0, LEVEL_SCALES.length - 1);
    this.gesture = null;
    return this.goToLevel(to, duration);
  }

  /** 平移连续，不做离散吸附 */
  panBy(dxScreen, dyScreen) {
    this.center.x -= dxScreen / this.scale;
    this.center.y -= dyScreen / this.scale;
    this._stopAnimation(false);
    this.temporary = false;
    this._applyBounds();
    this.onChange(this);
  }

  /** 跳到指定档位；从当前画面重新定向，不排队播放旧动画 */
  goToLevel(index, duration = TRANSITION.duration) {
    const level = clamp(Math.round(index), 0, LEVEL_SCALES.length - 1);
    // 中途重定向：以当前画面上占主导的档为新起点，不跳回动画起点
    const from = this.transition.active
      ? (this.transition.t >= 0.5 ? this.transition.to : this.transition.from)
      : this.level;
    const preset = LEVELS[level].preset;
    this.gesture = null;
    if (from === level && Math.abs(this.scale - LEVEL_SCALES[level]) < 1e-9) {
      this.level = level;
      this.transition = { active: false, from: level, to: level, t: 1 };
      this.center = { x: preset.center[0], y: preset.center[1] };
      this._applyBounds();
      this.onChange(this);
      return Promise.resolve();
    }
    return this.animateTo(
      { scale: LEVEL_SCALES[level], center: preset.center },
      duration,
      { level, fromLevel: from },
    );
  }

  /** 逐级切换：一次只走一档 */
  stepLevel(delta, duration = TRANSITION.duration) {
    const base = this.transition.active ? this.transition.to : this.level;
    return this.goToLevel(base + delta, duration);
  }

  /** 回到西湖全景（L1），供「回到全景」入口与 0 键调用 */
  home(duration = TRANSITION.duration) {
    return this.goToLevel(1, duration);
  }

  /**
   * 中心与缩放同时插值，缩放走对数空间。
   * 传 level/fromLevel 表示这是一次档位切换（会驱动素材淡化）；
   * 不传则是程序临时构图（校准、压力测试），不新增可停留档位。
   */
  animateTo(target, duration = TRANSITION.duration, options = {}) {
    const level = options.level ?? this.level;
    const fromLevel = options.fromLevel ?? (this.transition.active
      ? (this.transition.t >= 0.5 ? this.transition.to : this.transition.from)
      : this.level);
    const toScale = clamp(target.scale, CAMERA_LIMITS.minScale, CAMERA_LIMITS.maxScale);
    const to = {
      x: target.center ? target.center[0] : this.center.x,
      y: target.center ? target.center[1] : this.center.y,
    };
    const from = { x: this.center.x, y: this.center.y, scale: this.scale };
    const snapped = options.level !== undefined &&
      Math.abs(toScale - LEVEL_SCALES[level]) < 1e-9;
    this._stopAnimation();
    this.gesture = null;
    this.temporary = !snapped;
    if (snapped) {
      this.transition = {
        active: fromLevel !== level, from: fromLevel, to: level, t: 0,
      };
    } else {
      this.transition = { active: false, from: level, to: level, t: 1 };
    }

    const ms = motionDuration(duration);
    // duration=0 用于程序预设与测试：同步落终态，不留一帧的中间倍率
    if (ms <= 0) {
      this.center = { x: to.x, y: to.y };
      this.scale = toScale;
      if (snapped) this.level = level;
      this.transition = { active: false, from: level, to: level, t: 1 };
      this._applyBounds();
      this.onChange(this);
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const started = performance.now();
      const tick = (now) => {
        const t = clamp((now - started) / Math.max(ms, 1), 0, 1);
        const e = easeInOutCubic(t);
        this.center.x = lerp(from.x, to.x, e);
        this.center.y = lerp(from.y, to.y, e);
        this.scale = Math.exp(lerp(Math.log(from.scale), Math.log(toScale), e));
        if (this.transition.active) this.transition.t = this.transitionT();
        this._applyBounds();
        this.onChange(this);
        if (t < 1) {
          this._animation = requestAnimationFrame(tick);
        } else {
          this._animation = null;
          this._resolve = null;
          this.level = level;
          this.scale = toScale;                     // 静止严格吸附
          this.center = { x: to.x, y: to.y };
          this.transition = { active: false, from: level, to: level, t: 1 };
          this._applyBounds();
          this.onChange(this);
          resolve();
        }
      };
      this._resolve = resolve;
      this._animation = requestAnimationFrame(tick);
    });
  }

  /**
   * 把世界点放进当前档的 safe area 中心。
   * 面板/底部卡片占用的像素直接从 LEVELS[level].safeArea 读。
   */
  focusOn(x, y, level = this.targetLevel) {
    const lv = LEVELS[clamp(level, 0, LEVELS.length - 1)];
    const a = lv.safeArea;
    const sx = a.left + (this.width - a.left - a.right) / 2;
    const sy = a.top + (this.height - a.top - a.bottom) / 2;
    return {
      x: x - (sx - this.width / 2) / LEVEL_SCALES[level],
      y: y - (sy - this.height / 2) / LEVEL_SCALES[level],
    };
  }

  /** 平移边界：每档独立，留 15% 越界余量做回弹手感 */
  _applyBounds() {
    const [minX, minY, maxX, maxY] = LEVELS[this.targetLevel].bounds;
    const halfW = this.width / this.scale / 2;
    const halfH = this.height / this.scale / 2;
    const padX = halfW * 0.15;
    const padY = halfH * 0.15;
    const loX = minX + halfW - padX;
    const hiX = maxX - halfW + padX;
    const loY = minY + halfH - padY;
    const hiY = maxY - halfH + padY;
    this.center.x = loX <= hiX ? clamp(this.center.x, loX, hiX) : (minX + maxX) / 2;
    this.center.y = loY <= hiY ? clamp(this.center.y, loY, hiY) : (minY + maxY) / 2;
  }

  _stopAnimation(resolve = true) {
    if (this._animation !== null) {
      cancelAnimationFrame(this._animation);
      this._animation = null;
      if (resolve && this._resolve) this._resolve();
      this._resolve = null;
    }
  }

  /** 四个语义层的权重，总和为 1：骨架连续缩放时靠它做图层淡入淡出 */
  levelWeights() {
    const s = Math.log(this.scale);
    const c = LEVEL_SCALES.map(Math.log);
    const weights = new Array(LEVEL_SCALES.length).fill(0);
    if (s <= c[0]) { weights[0] = 1; return weights; }
    if (s >= c[c.length - 1]) { weights[weights.length - 1] = 1; return weights; }
    for (let i = 0; i < c.length - 1; i += 1) {
      if (s >= c[i] && s <= c[i + 1]) {
        const t = (s - c[i]) / (c[i + 1] - c[i]);
        weights[i] = 1 - t;
        weights[i + 1] = t;
        return weights;
      }
    }
    return weights;
  }
}
