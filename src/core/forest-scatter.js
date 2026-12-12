/**
 * 林地散树
 * ------------------------------------------------------------------
 * 为什么不用 <pattern>：纹样是同一块单元无限重复，眼睛很快就能认出「花纹」，
 * 而不是「树」。这里的做法是把世界坐标切成固定格子，每一格里按格子编号
 * 做种子的伪随机，撒 1–3 棵位置、大小、深浅都不同的树。
 *
 * 三个硬约束：
 *   1. **确定性**。同一格永远得到同一组树（种子只跟格子编号和 polygon 有关），
 *      所以缩放、平移、重渲染都不会让树跳位置。
 *   2. **格子在世界上，不随屏幕变**。树因此和山体、道路、湖岸共享同一套坐标，
 *      放大时树自然变大变疏，缩小时变小变密——这是地图该有的行为。
 *      屏幕固定的做法在低缩放下会把树压成 1 px 噪点，这是上一版的教训。
 *   3. **只落在林相轮廓内**。格子中心可能压在轮廓外的空白上，用射线法逐点判定，
 *      轮廓外的那几棵直接丢掉（不重采样，保持可复现）。
 *
 * 纯函数，不碰 DOM，可用 node 直接跑数（见 tools/forest-stats.mjs）。
 */

/** 32 位整数哈希：把 (格 x, 格 y, 种子) 混成一个无符号 32 位数 */
function hash32(x, y, seed) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return (h ^ (h >>> 16)) >>> 0;
}

/** mulberry32：小而够用的伪随机，同一种子必然同一序列 */
function mulberry32(a) {
  let t = a >>> 0;
  return function next() {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/** 射线法：点是否在闭合多边形内（与 skeleton.js 同一判据） */
function insidePolygon(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function bbox(ring) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  ring.forEach(([x, y]) => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  });
  return { minX, minY, maxX, maxY };
}

/**
 * @param {Array<{id?:string, world:number[][]}>} polygons 林相多边形（世界坐标环）
 * @param options.cell  格子边长（米）。100 m → 每格 1–3 棵，约 5000 m²/棵
 * @param options.min/max 每格棵数区间
 * @param options.rMin/rMax 树冠半径（米）
 * @param options.radial 深色树（tone b）占比
 * @returns {{trees: Array<{x:number,y:number,r:number,tone:string,cell:string}>, cells:number}}
 */
export function scatterForest(polygons, options = {}) {
  const {
    cell = 100, min = 1, max = 3, rMin = 2.2, rMax = 3.6, radial = 0.28, seed = 11,
  } = options;
  const trees = [];
  let cells = 0;

  polygons.forEach((poly, index) => {
    const ring = poly.world;
    if (!ring || ring.length < 4) return;
    const box = bbox(ring);
    const c0 = Math.floor(box.minX / cell);
    const c1 = Math.floor(box.maxX / cell);
    const r0 = Math.floor(box.minY / cell);
    const r1 = Math.floor(box.maxY / cell);

    for (let cx = c0; cx <= c1; cx += 1) {
      for (let cy = r0; cy <= r1; cy += 1) {
        cells += 1;
        const rnd = mulberry32(hash32(cx, cy, seed + index * 7919));
        const count = min + Math.floor(rnd() * (max - min + 1));
        for (let k = 0; k < count; k += 1) {
          // 每棵固定抽 4 个数：位置 x、位置 y、半径、色号
          const x = (cx + rnd()) * cell;
          const y = (cy + rnd()) * cell;
          const r = rMin + rnd() * (rMax - rMin);
          const tone = rnd() < radial ? 'b' : 'a';
          if (!insidePolygon(x, y, ring)) continue;
          trees.push({ x, y, r, tone, cell: `${cx},${cy}` });
        }
      }
    }
  });

  return { trees, cells };
}
