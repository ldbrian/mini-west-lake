/**
 * 主干道「吸附」：把示意折线吸到底图的真实路面上
 * ------------------------------------------------------------------
 * ⚠️ 已废弃，产物不接入应用（`src/data/roads-snapped.js` 已删）。
 *    命中率太低（南山路 35/547），结论见 docs/BASEMAP_INTEGRATION.md 第 10 节。
 *    留档只为记录曾经的尝试。
 *
 * 走过的两条弯路，记下来免得再试：
 *
 * 1) 骨架化（Zhang–Suen）取中心线：底图的路是 3–5 格宽的带子，细化在偶数宽上会留下
 *    **相距 1 格的平行双骨架**，于是每条路变成两根细线（间距 4 m），完全不像路；
 *    串行去双线又会级联删除，把整条路删光（骨架 38771 → 3090）。
 * 2) marching squares 取「面」：路网是连通的，串环在棋盘格歧义点会把街区洞环串进
 *    外环，洞消失 → evenodd 把整个街区填成白色路面。按面积/覆盖率过滤都治不好
 *    （街区和一段长路的面积、bbox 覆盖率是同一量级）。
 *
 * 所以换成本工具的做法：**保留手写主干道的走向（宏观位置本来就是对的），
 * 但把每个采样点吸附到最近的白色路面像素上**。结果路径沿真实道路走，
 * 又天然是一条一条独立的中心线，不存在拓扑问题。
 *
 * 用法（需 serve.js 在 4173、调试 Chrome 在 9223）：
 *   node tools/snap-roads.mjs [--src=4096] [--radius=36] [--step=6]
 */

import fs from 'node:fs';

const ARGS = Object.fromEntries(process.argv.slice(2).map((a) => {
  const s = a.replace(/^--/, '');
  const i = s.indexOf('=');
  return i < 0 ? [s, true] : [s.slice(0, i), s.slice(i + 1)];
}));
const SRC = ARGS.src || '4096';
const RADIUS = Number(ARGS.radius || 36);      // 吸附搜索半径（米）
const STEP = Number(ARGS.step || 6);           // 重采样步长（米）
const DEBUG = 'http://127.0.0.1:9223';
const VIEW = { x: -5318, y: -4120, w: 8084, h: 8720 };
const IMG = { 2048: [2048, 2209], 4096: [4096, 4418], 8192: [8192, 8836] };
const [IW, IH] = IMG[SRC];
const GW = IW >> 1;
const GH = IH >> 1;
const CELL = VIEW.w / GW;

// ---------------- 引导线：主干道走向（经纬度，来自骨架里的 roadSpecs）----------------
const GC = { lon: 120.145, lat: 30.246 };
const M_LON = 96166.08;
const M_LAT = 110574;
const W = ([lon, lat]) => [
  Math.round((lon - GC.lon) * M_LON * 10) / 10,
  Math.round(-(lat - GC.lat) * M_LAT * 10) / 10,
];

const GUIDES = [
  { id: 'beishan', name: '北山街', lonlat: [
    [120.1478, 30.2622], [120.1438, 30.2610], [120.1398, 30.2586],
    [120.1358, 30.2572], [120.1322, 30.2552],
  ] },
  { id: 'nanshan', name: '南山路', lonlat: [
    [120.1625, 30.2475], [120.1612, 30.2420], [120.1588, 30.2372],
    [120.1530, 30.2325], [120.1490, 30.2288], [120.1412, 30.2298],
  ] },
  { id: 'hubin', name: '湖滨路', lonlat: [
    [120.1620, 30.2570], [120.1630, 30.2510], [120.1620, 30.2450],
    [120.1590, 30.2380],
  ] },
  { id: 'yanan', name: '延安路', lonlat: [
    [120.1680, 30.2800], [120.1670, 30.2630], [120.1660, 30.2440],
    [120.1650, 30.2280],
  ] },
  { id: 'yangongdi', name: '杨公堤', lonlat: [
    [120.1298, 30.2555], [120.1258, 30.2510], [120.1230, 30.2460],
    [120.1232, 30.2405], [120.1258, 30.2355], [120.1290, 30.2315],
  ] },
  // 补两条景区主干道，否则西湖西侧只有杨公堤一条
  { id: 'lingyin', name: '灵隐路', lonlat: [
    [120.1322, 30.2552], [120.1268, 30.2546], [120.1210, 30.2532],
    [120.1158, 30.2508], [120.1112, 30.2472],
  ] },
  { id: 'shuguang', name: '曙光路', lonlat: [
    [120.1290, 30.2315], [120.1326, 30.2348], [120.1368, 30.2386],
    [120.1412, 30.2428], [120.1452, 30.2472],
  ] },
];

const GUIDES_W = GUIDES.map((g) => ({ id: g.id, name: g.name, pts: g.lonlat.map(W) }));

const PAGE_EXPR = `(async () => {
  const IW = ${IW}, IH = ${IH}, GW = ${GW}, GH = ${GH};
  const CELL = ${CELL};
  const RADIUS = ${RADIUS}, STEP = ${STEP};
  const VIEW = ${JSON.stringify(VIEW)};
  const GUIDES = ${JSON.stringify(GUIDES_W)};

  const cv = new OffscreenCanvas(IW, IH);
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const bmp = await createImageBitmap(await (await fetch('/assets/basemap/westlake-base-${SRC}.webp')).blob());
  ctx.drawImage(bmp, 0, 0, IW, IH);
  const d = ctx.getImageData(0, 0, IW, IH).data;

  // 掩膜：近白 + 低饱和（与 extract-roads 同一判据）
  const cell = new Uint8Array(GW * GH);
  for (let gy = 0; gy < GH; gy += 1) {
    for (let gx = 0; gx < GW; gx += 1) {
      let hit = 0;
      for (let k = 0; k < 4; k += 1) {
        const px = gx * 2 + (k & 1), py = gy * 2 + (k >> 1);
        const j = (py * IW + px) * 4;
        const r = d[j], g = d[j + 1], b = d[j + 2];
        if (d[j + 3] > 200 && r >= 246 && g >= 246 && b >= 238 && r - b <= 14) hit += 1;
      }
      if (hit >= 2) cell[gy * GW + gx] = 1;
    }
  }

  // 白格索引：按 4 格大小分桶，吸附时只查邻近桶
  const BUCK = 4;
  const bw = Math.ceil(GW / BUCK), bh = Math.ceil(GH / BUCK);
  const buckets = Array.from({ length: bw * bh }, () => null);
  for (let gy = 0; gy < GH; gy += 1) {
    for (let gx = 0; gx < GW; gx += 1) {
      if (!cell[gy * GW + gx]) continue;
      const bi = Math.floor(gy / BUCK) * bw + Math.floor(gx / BUCK);
      (buckets[bi] || (buckets[bi] = [])).push(gx, gy);
    }
  }

  const toGrid = (x, y) => [(x - VIEW.x) / VIEW.w * GW, (y - VIEW.y) / VIEW.h * GH];
  const toWorld = (gx, gy) => [
    Math.round((VIEW.x + gx / GW * VIEW.w) * 10) / 10,
    Math.round((VIEW.y + gy / GH * VIEW.h) * 10) / 10,
  ];

  // 在半径内找最近的白色格子，返回世界坐标；找不到就保持原位
  const snap = (wx, wy) => {
    const [gx, gy] = toGrid(wx, wy);
    const rg = RADIUS / CELL;
    const bx0 = Math.max(0, Math.floor((gx - rg) / BUCK)), bx1 = Math.min(bw - 1, Math.floor((gx + rg) / BUCK));
    const by0 = Math.max(0, Math.floor((gy - rg) / BUCK)), by1 = Math.min(bh - 1, Math.floor((gy + rg) / BUCK));
    let best = -1, bd = rg * rg;
    for (let by = by0; by <= by1; by += 1) {
      for (let bx = bx0; bx <= bx1; bx += 1) {
        const list = buckets[by * bw + bx];
        if (!list) continue;
        for (let k = 0; k < list.length; k += 2) {
          const dx = list[k] - gx, dy = list[k + 1] - gy;
          const dd = dx * dx + dy * dy;
          if (dd < bd) { bd = dd; best = by * bw + bx; }
        }
      }
    }
    if (best < 0) return [wx, wy];
    // 用桶内最近点的坐标（重算一遍，取精确值）
    const list = buckets[best];
    let nb = -1, nbd = bd;
    for (let k = 0; k < list.length; k += 2) {
      const dx = list[k] - gx, dy = list[k + 1] - gy;
      const dd = dx * dx + dy * dy;
      if (dd <= nbd) { nbd = dd; nb = k; }
    }
    return toWorld(list[nb] + 0.5, list[nb + 1] + 0.5);
  };

  const out = [];
  for (const g of GUIDES) {
    // 重采样成 STEP 间距
    const raw = [];
    for (let i = 0; i < g.pts.length - 1; i += 1) {
      const a = g.pts[i], b = g.pts[i + 1];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.max(1, Math.round(L / STEP));
      for (let k = 0; k < n; k += 1) {
        raw.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
      }
    }
    raw.push(g.pts[g.pts.length - 1]);
    const snapped = raw.map(([x, y]) => snap(x, y));
    // 平滑两轮（窗口 7）：吸附点会在路的左右两侧抖，平滑把抖动压掉
    let pts = snapped;
    for (let pass = 0; pass < 2; pass += 1) {
      pts = pts.map((p, i) => {
        let sx = 0, sy = 0, n = 0;
        for (let k = -3; k <= 3; k += 1) {
          const q = pts[i + k];
          if (!q) continue;
          sx += q[0]; sy += q[1]; n += 1;
        }
        return [Math.round(sx / n * 10) / 10, Math.round(sy / n * 10) / 10];
      });
    }
    out.push({ id: g.id, name: g.name, pts, hit: snapped.filter((p, i) => p[0] !== raw[i][0] || p[1] !== raw[i][1]).length, n: raw.length });
  }
  return out;
})()`;

const targets = await (await fetch(`${DEBUG}/json/list`)).json();
const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl && t.url.includes('4173'));
if (!page) throw new Error('找不到应用页面：先跑 serve.js 并让调试 Chrome 打开 4173');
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
if (msg.result?.exceptionDetails) throw new Error(msg.result.exceptionDetails.exception?.description || msg.result.exceptionDetails.text);
const res = msg.result.result.value;
console.log('吸附', Date.now() - t0, 'ms |',
  res.map((r) => `${r.id}:${r.hit}/${r.n}点`).join(' '));

// ---------------- 抽稀 ----------------
const dp = (pts, eps) => {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    const a = pts[s], b = pts[e];
    const vx = b[0] - a[0], vy = b[1] - a[1];
    const L = Math.hypot(vx, vy) || 1;
    let best = -1, bestD = 0;
    for (let i = s + 1; i < e; i += 1) {
      const dd = Math.abs((pts[i][0] - a[0]) * vy - (pts[i][1] - a[1]) * vx) / L;
      if (dd > bestD) { bestD = dd; best = i; }
    }
    if (bestD > eps) { keep[best] = 1; stack.push([s, best], [best, e]); }
  }
  return pts.filter((_, i) => keep[i]);
};

let lenM = 0;
const roads = res.map((r) => {
  for (let i = 1; i < r.pts.length; i += 1) {
    lenM += Math.hypot(r.pts[i][0] - r.pts[i - 1][0], r.pts[i][1] - r.pts[i - 1][1]);
  }
  return { id: r.id, name: r.name, pts: dp(r.pts, 2.5) };
});

const d = roads.map((r) => `M${r.pts.map((p, i) => `${i ? 'L' : ''}${p[0]} ${p[1]}`).join('')}`).join('');

const payload = {
  meta: {
    source: `assets/basemap/westlake-base-${SRC}.webp`,
    generatedAt: new Date().toISOString(),
    stepM: STEP,
    radiusM: RADIUS,
    roads: roads.length,
    points: roads.reduce((n, r) => n + r.pts.length, 0),
    lengthKm: +(lenM / 1000).toFixed(1),
    note: '走向来自手写主干道，逐点吸附到底图路面；输出没有栅格像素',
  },
  d,
  roads: roads.map((r) => [r.id, r.name]),
};

const js = `/* 由 tools/snap-roads.mjs 生成，请勿手改。
 * 源：assets/basemap/westlake-base-${SRC}.webp（© OpenStreetMap contributors, ODbL）
 * 主干道中心线（世界坐标）：走向取自手写主干道，逐点吸附到底图路面。 */
export const ROADS_SNAPPED = ${JSON.stringify(payload)};
`;
fs.writeFileSync('src/data/roads-snapped.js', js);
ws.close();
console.log('写出 src/data/roads-snapped.js , 道路', roads.length,
  ', 点', payload.meta.points, ', 总长', payload.meta.lengthKm, 'km, 文件',
  (fs.statSync('src/data/roads-snapped.js').size / 1024).toFixed(0), 'KB');
