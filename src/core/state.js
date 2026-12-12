/**
 * 状态层：季节 / 天气 / 昼夜
 * ------------------------------------------------------------------
 * 只切换根节点上的 data-* 属性与对应 CSS 变量，不复制任何地图数据。
 * 元素 SVG 全部引用变量（如 var(--foliage)），因此同一份图形自动换装。
 */
import { DEFAULT_STATE, STATES } from '../config.js';

export class StateLayer {
  constructor(root, onChange = () => {}) {
    this.root = root;
    this.state = { ...DEFAULT_STATE };
    this.onChange = onChange;
    this.apply();
  }

  set(key, value) {
    if (!STATES[key] || !STATES[key].includes(value)) return false;
    if (this.state[key] === value) return false;
    this.state[key] = value;
    this.apply();
    this.onChange(this.state);
    return true;
  }

  /** 点击同一维度时循环到下一项 */
  cycle(key) {
    const values = STATES[key];
    if (!values) return false;
    const next = values[(values.indexOf(this.state[key]) + 1) % values.length];
    return this.set(key, next);
  }

  apply() {
    const { season, weather, time } = this.state;
    this.root.dataset.season = season;
    this.root.dataset.weather = weather;
    this.root.dataset.time = time;
  }

  snapshot() {
    return { ...this.state };
  }
}
