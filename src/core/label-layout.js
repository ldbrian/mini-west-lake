/**
 * 屏幕空间避让（Label layout）
 * ------------------------------------------------------------------
 * 地图上「挤」的根因不是字号，而是同一块屏幕上塞了好几个点。
 * 这里做两件事，顺序不能反：
 *
 *   1. 符号去重：按优先级从高到低摆点，与已摆点近到「环挨环」就整点退让。
 *      —— 断桥入口 / 集合点 / 上车点彼此只差 50 m，缩到路线层就是 5 px。
 *   2. 标签避让：沿「上 / 下 / 右 / 左」四个候选位依次试，四个都撞就藏标签。
 *      点还在，只是不写字；放大后自然复现。
 *
 * 纯函数 + 宽度缓存：不碰 DOM 结构，只回一张表，渲染器负责应用。
 * 判据全在屏幕像素里，与缩放无关——这样任何层级的行为都一致。
 */

/** 文本宽度缓存：同一串文字在同一字号下只量一次 */
const widthCache = new Map();
let measureCtx = null;

function measureText(text, size, family, weight = 400) {
  const key = `${weight}|${size}|${family}|${text}`;
  const hit = widthCache.get(key);
  if (hit != null) return hit;

  let width;
  if (typeof document !== 'undefined' && document.createElement) {
    if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
    measureCtx.font = `${weight} ${size}px ${family}`;
    width = measureCtx.measureText(text).width;
  } else {
    // 无 DOM 环境（Node 侧自检）：CJK 按 1 字宽、西文按 0.55 字宽估算
    width = [...text].reduce((sum, ch) => sum + (ch.charCodeAt(0) > 255 ? size : size * 0.55), 0);
  }
  widthCache.set(key, width);
  return width;
}

const inflate = (rect, by) => ({
  x: rect.x - by, y: rect.y - by, w: rect.w + by * 2, h: rect.h + by * 2,
});

const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/**
 * @param {Array} items 每个点：{ id, x, y, r, text, size, priority, gap, family, alwaysLabel }
 * @param {Object} opts { width, height, cull }
 * @returns {{ symbols: Map, labels: Map, hiddenSymbols: string[], hiddenLabels: string[] }}
 */
export function layoutLabels(items, opts = {}) {
  const width = opts.width || 1440;
  const height = opts.height || 900;
  const cull = opts.cull ?? 90;          // 视口外这么多像素就不再参与竞争
  const family = opts.family || 'system-ui, sans-serif';

  const sorted = [...items].sort((a, b) => (
    (b.priority - a.priority) || (a.y - b.y) || (a.id < b.id ? -1 : 1)
  ));

  const symbols = new Map();
  const labels = new Map();
  const kept = [];
  const hiddenSymbols = [];

  // ---- 1. 符号层 ----
  sorted.forEach((item) => {
    if (item.x < -cull || item.x > width + cull || item.y < -cull || item.y > height + cull) {
      symbols.set(item.id, false);
      hiddenSymbols.push(item.id);
      return;
    }
    const blocked = kept.some((other) => (
      Math.hypot(other.x - item.x, other.y - item.y)
      < (other.r + item.r) * 0.55 + 6
    ));
    if (blocked) {
      symbols.set(item.id, false);
      hiddenSymbols.push(item.id);
      return;
    }
    symbols.set(item.id, true);
    kept.push(item);
  });

  // ---- 2. 标签层 ----
  const placed = [];
  const hiddenLabels = [];

  kept.forEach((item) => {
    const w = measureText(item.text, item.size, item.family || family, item.weight || 400);
    const h = Math.round(item.size + 3);
    const gap = item.gap ?? 7;
    const r = item.r;

    const candidates = [
      { // 上
        rect: { x: item.x - w / 2 - 1, y: item.y - r - gap - h, w: w + 2, h },
        tx: item.x, ty: item.y - r - gap - 3, anchor: 'middle',
      },
      { // 下
        rect: { x: item.x - w / 2 - 1, y: item.y + r + gap, w: w + 2, h },
        tx: item.x, ty: item.y + r + gap + h - 3, anchor: 'middle',
      },
      { // 右
        rect: { x: item.x + r + gap, y: item.y - h / 2, w: w + 2, h },
        tx: item.x + r + gap + 1, ty: item.y + h / 2 - 3, anchor: 'start',
      },
      { // 左
        rect: { x: item.x - r - gap - w - 1, y: item.y - h / 2, w: w + 2, h },
        tx: item.x - r - gap - 1, ty: item.y + h / 2 - 3, anchor: 'end',
      },
    ];

    const symbolBoxes = kept
      .filter((other) => other.id !== item.id)
      .map((other) => ({ x: other.x - other.r, y: other.y - other.r, w: other.r * 2, h: other.r * 2 }));

    const pick = candidates.find((candidate) => (
      !placed.some((box) => overlaps(inflate(candidate.rect, 2), box))
      && !symbolBoxes.some((box) => overlaps(inflate(candidate.rect, 1), box))
    ));

    if (!pick && !item.alwaysLabel) {
      labels.set(item.id, { hidden: true });
      hiddenLabels.push(item.id);
      return;
    }

    const chosen = pick || candidates[0];
    labels.set(item.id, {
      hidden: false,
      x: chosen.tx,
      y: chosen.ty,
      anchor: chosen.anchor,
    });
    placed.push(inflate(chosen.rect, 2));
  });

  return { symbols, labels, hiddenSymbols, hiddenLabels };
}

/** 供自检/调试：清掉宽度缓存（改了字体或字号后调用） */
export function resetMeasureCache() {
  widthCache.clear();
}
