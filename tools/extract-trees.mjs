/**
 * 从底图提取「一棵棵树」的世界坐标（v0.3.8 起已停用，留档）
 * ------------------------------------------------------------------
 * 产物 trees-extracted.js 曾供 v0.3.5–v0.3.7 的「树冠圆点」层使用；该层与
 * SVG 小树实例同屏时像噪点，现已移除，产品树位改由 registry.js 采样。
 *
 * 底图（OSM 栅格）在林带、行道、公园里画了逐棵树符号：中等饱和度的绿，
 * 比它周围的浅绿草地深、比水面的蓝绿又偏黄。这里按这个色差做掩膜，
 * 连通域求心，得到每棵树的位置与树冠半径（世界米），供矢量层重绘。
 *
 * 底图只当尺子（与 extract-geometry 同一原则）：提取完，产品图里不出现任何栅格像素。
 *
 * 用法（需 serve.js 在 4173、调试 Chrome 在 9223）：
 *   node tools/extract-trees.mjs [--src=8192] [--minArea=24] [--maxArea=600] [--debug=1]
 */

import fs from 'node:fs';

const ARGS = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const s = a.replace(/^--/, '');
    const i = s.indexOf('=');
    return i < 0 ? [s, true] : [s.slice(0, i), s.slice(i + 1)];
  }),
);
const SITE = ARGS.site || 'http://127.0.0.1:4173';
const DEBUG = ARGS.debug ? 'http://127.0.0.1:9223' : 'http://127.0.0.1:9223';
const SRC = ARGS.src || '8192';
const MIN_AREA = Number(ARGS.minArea || 24);
const MAX_AREA = Number(ARGS.maxArea || 600);

const VIEW = { x: -5318, y: -4120, w: 8084, h: 8720 };
const IMG = { 2048: [2048, 2209], 4096: [4096, 4418], 8192: [8192, 8836] };
const [IW, IH] = IMG[SRC];
const WPP_X = VIEW.w / IW;
const WPP_Y = VIEW.h / IH;
const ORIGIN = { lon: 120.145, lat: 30.246 };
const M_PER_DEG_LAT = 110574;
const M_PER_DEG_LON = 111320 * Math.cos((ORIGIN.lat * Math.PI) / 180);

const PAGE_EXPR = `(async () => {
  const IW = ${IW}, IH = ${IH}, MIN_AREA = ${MIN_AREA}, MAX_AREA = ${MAX_AREA};
  const img = new Image();
  img.src = '/assets/basemap/westlake-base-${SRC}.webp';
  await img.decode();
  const cv = new OffscreenCanvas(IW, IH);
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, IW, IH);
  const data = ctx.getImageData(0, 0, IW, IH).data;

  // 树冠判据：① 绿占优、不偏蓝；② **比周围 9 px 均值更暗**
  // 单靠色相会把整片林相/草地也框进来（实测命中 41%），加「局部暗于邻域」才收得住。
  const blurCv = new OffscreenCanvas(IW, IH);
  const blurCtx = blurCv.getContext('2d', { willReadFrequently: true });
  blurCtx.filter = 'blur(9px)';
  blurCtx.drawImage(cv, 0, 0);
  const blur = blurCtx.getImageData(0, 0, IW, IH).data;

  let mask = new Uint8Array(IW * IH);
  let hits = 0;
  for (let i = 0, n = IW * IH; i < n; i += 1) {
    const j = i * 4;
    const r = data[j];
    const g = data[j + 1];
    const b = data[j + 2];
    if (data[j + 3] < 200) continue;
    if (g < 110 || g - r < 16 || g - b < 26) continue;    // 偏绿、不偏蓝
    const lum = r * 0.3 + g * 0.6 + b * 0.1;
    const blum = blur[j] * 0.3 + blur[j + 1] * 0.6 + blur[j + 2] * 0.1;
    if (lum > blum - 7) continue;                          // 必须暗于邻域
    mask[i] = 1; hits += 1;
  }

  // 腐蚀一次：行道树是「一棵挨一棵」排的，不腐蚀会连成一条长条，量出来的半径虚大
  const ero = new Uint8Array(IW * IH);
  for (let y = 1; y < IH - 1; y += 1) {
    for (let x = 1; x < IW - 1; x += 1) {
      const i = y * IW + x;
      if (!mask[i]) continue;
      if (mask[i - 1] && mask[i + 1] && mask[i - IW] && mask[i + IW]) ero[i] = 1;
    }
  }
  mask = ero;

  // 连通域（4 邻域，显式栈）。
  // 小连通域 = 单独一棵树，取质心；大连通域 = 一整排行道树连成的条带，
  // 直接丢掉会把「堤上两排树」全删光，所以改成沿条带按 6 px 步长重新采样。
  const seen = new Uint8Array(IW * IH);
  const stack = new Int32Array(1 << 19);
  const pixels = new Int32Array(1 << 19);
  const trees = [];
  const areas = [];
  let rejected = 0;
  let rowSamples = 0;
  const jitter = (n) => {
    // 确定性抖动，避免重采样排成完全等距的网格
    let h = Math.imul(n ^ 0x9e3779b9, 2654435761) >>> 0;
    return ((h % 1000) / 1000 - 0.5) * 3.4;
  };
  for (let start = 0; start < IW * IH; start += 1) {
    if (!mask[start] || seen[start]) continue;
    let sp = 0, area = 0, sx = 0, sy = 0, np = 0;
    stack[sp++] = start;
    seen[start] = 1;
    while (sp > 0) {
      const p = stack[--sp];
      const x = p % IW;
      const y = (p - x) / IW;
      area += 1; sx += x; sy += y;
      if (np < pixels.length) pixels[np++] = p;
      if (x > 0 && mask[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack[sp++] = p - 1; }
      if (x < IW - 1 && mask[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack[sp++] = p + 1; }
      if (y > 0 && mask[p - IW] && !seen[p - IW]) { seen[p - IW] = 1; stack[sp++] = p - IW; }
      if (y < IH - 1 && mask[p + IW] && !seen[p + IW]) { seen[p + IW] = 1; stack[sp++] = p + IW; }
    }
    const cx = sx / area, cy = sy / area;
    // 跳掉图像边缘的残块（常是裁切边）
    if (cx < 3 || cy < 3 || cx > IW - 3 || cy > IH - 3) { rejected += 1; continue; }
    if (area < MIN_AREA) { rejected += 1; continue; }

    if (area <= MAX_AREA) {
      trees.push([cx, cy, Math.sqrt(area / Math.PI) + 1]);
      areas.push(area);
      continue;
    }
    // 大连通域：按 6 px 网格重采样，落在掩膜内的点才算一棵
    for (let k = 0; k < np; k += 1) {
      const p = pixels[k];
      const x = p % IW;
      const y = (p - x) / IW;
      if (x % 6 !== 0 || y % 6 !== 0) continue;
      const jx = Math.round(x + jitter(p));
      const jy = Math.round(y + jitter(p + 7717));
      if (jx < 2 || jy < 2 || jx > IW - 2 || jy > IH - 2) continue;
      if (!mask[jy * IW + jx]) continue;
      trees.push([jx, jy, 3.6]);
      rowSamples += 1;
    }
    rejected += 1;
  }

  areas.sort((a, b) => a - b);
  return {
    hits, found: trees.length, rejected, rowSamples,
    areaMedian: areas.length ? areas[areas.length >> 1] : 0,
    areaP90: areas.length ? areas[Math.floor(areas.length * 0.9)] : 0,
    trees,
  };
})()`;

// ---------------- CDP ----------------
const targets = await (await fetch(`${DEBUG}/json/list`)).json();
const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl && t.url.includes('4173'));
if (!page) throw new Error('找不到应用页面：先跑 serve.js 并让调试 Chrome 打开 ' + SITE);
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0;
const waiting = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
};
const send = (method, params = {}) => new Promise((res) => {
  const id = ++seq; waiting.set(id, res); ws.send(JSON.stringify({ id, method, params }));
});

await send('Runtime.enable');
const t0 = Date.now();
const msg = await send('Runtime.evaluate', { expression: PAGE_EXPR, returnByValue: true, awaitPromise: true, timeout: 240000 });
if (msg.result?.exceptionDetails) {
  throw new Error(msg.result.exceptionDetails.exception?.description || msg.result.exceptionDetails.text);
}
const res = msg.result.result.value;
console.log('页面分析耗时', Date.now() - t0, 'ms');
console.log('绿色命中像素', res.hits, '| 连通域通过', res.found, '| 面积不合格', res.rejected,
  '| 面积中位', res.areaMedian, 'P90', res.areaP90);

// ---------------- 世界坐标 ----------------
const toWorld = (px, py) => [
  +(VIEW.x + (px / IW) * VIEW.w).toFixed(1),
  +(VIEW.y + (py / IH) * VIEW.h).toFixed(1),
];
const rWorld = (rpx) => +((rpx * WPP_X + rpx * WPP_Y) / 2).toFixed(2);

const trees = res.trees.map(([px, py, rpx]) => {
  const [x, y] = toWorld(px, py);
  return [x, y, rWorld(rpx)];
});

// 越界与过小保护
const kept = trees.filter(([x, y, r]) => x > VIEW.x && x < VIEW.x + VIEW.w && y > VIEW.y && y < VIEW.y + VIEW.h && r >= 1.4);

const dictXs = [...new Set(kept.map((t) => t[0]))];
const dictYs = [...new Set(kept.map((t) => t[1]))];
const dictRs = [...new Set(kept.map((t) => t[2]))];
const idxX = new Map(dictXs.map((v, i) => [v, i]));
const idxY = new Map(dictYs.map((v, i) => [v, i]));
const idxR = new Map(dictRs.map((v, i) => [v, i]));

const out = {
  meta: {
    source: `assets/basemap/westlake-base-${SRC}.webp`,
    generatedAt: new Date().toISOString(),
    viewBox: [VIEW.x, VIEW.y, VIEW.w, VIEW.h],
    count: kept.length,
    note: '底图只作提取源；产品图用矢量符号重绘，不含任何栅格像素',
  },
  dict: { x: dictXs, y: dictYs, r: dictRs },
  trees: kept.map(([x, y, r]) => [idxX.get(x), idxY.get(y), idxR.get(r)]),
};

const js = `/* 由 tools/extract-trees.mjs 生成，请勿手改。
 * 源：assets/basemap/westlake-base-${SRC}.webp（© OpenStreetMap contributors, ODbL）
 * 只提取「树在哪、多大」，产品图用矢量符号重绘，不含栅格像素。 */
export const TREES_EXTRACTED = ${JSON.stringify(out)};
`;
fs.writeFileSync('src/data/trees-extracted.js', js);

ws.close();
console.log('写出 src/data/trees-extracted.js , 树', kept.length, '棵, 文件',
  (fs.statSync('src/data/trees-extracted.js').size / 1024).toFixed(0), 'KB');
