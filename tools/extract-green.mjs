/**
 * 从底图提取「绿地」多边形（草坪 / 公园绿地 / 湖滨绿带）
 * ------------------------------------------------------------------
 * 林相（canopy）已经把几片山体、大块林地覆盖了，但公园草坪、湖滨绿带、
 * 堤两侧的草皮在底图上是另一种更亮的绿，没有被任何多边形覆盖——
 * 于是从底图提取出来的树会「站在米色纸面上」。
 *
 * 做法：按颜色取出「所有植被面积」（草坪 + 树冠都算），在 2048 网格上
 * 跑 marching squares 得到闭合轮廓，Chaikin 平滑 + Douglas–Peucker 抽稀，
 * 输出世界坐标的多边形。洞（铺装广场、建筑院子）保留，填充用 evenodd。
 *
 * 底图只当尺子：输出里没有栅格像素。
 *
 * 用法（需 serve.js 在 4173、调试 Chrome 在 9223）：
 *   node tools/extract-green.mjs [--src=4096] [--minArea=600]
 */

import fs from 'node:fs';

const ARGS = Object.fromEntries(process.argv.slice(2).map((a) => {
  const s = a.replace(/^--/, '');
  const i = s.indexOf('=');
  return i < 0 ? [s, true] : [s.slice(0, i), s.slice(i + 1)];
}));
const SRC = ARGS.src || '4096';
const MIN_AREA = Number(ARGS.minArea || 600);
const DEBUG = 'http://127.0.0.1:9223';
const VIEW = { x: -5318, y: -4120, w: 8084, h: 8720 };
const IMG = { 2048: [2048, 2209], 4096: [4096, 4418], 8192: [8192, 8836] };
const [IW, IH] = IMG[SRC];
const GW = IW >> 1;              // 掩膜网格：源图 2×2 取一格
const GH = IH >> 1;
const CELL = VIEW.w / GW;        // ≈ 3.95 m

const PAGE_EXPR = `(() => {
  const IW = ${IW}, IH = ${IH}, GW = ${GW}, GH = ${GH};
  const cv = new OffscreenCanvas(IW, IH);
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  return fetch('/assets/basemap/westlake-base-${SRC}.webp')
    .then((r) => r.blob())
    .then((b) => createImageBitmap(b))
    .then((bmp) => {
      ctx.drawImage(bmp, 0, 0, IW, IH);
      const d = ctx.getImageData(0, 0, IW, IH).data;

      // 掩膜网格：2×2 里 3 格偏绿就算绿（抗锯齿边缘不漏）
      let cell = new Uint8Array(GW * GH);
      for (let gy = 0; gy < GH; gy += 1) {
        for (let gx = 0; gx < GW; gx += 1) {
          let hit = 0;
          for (let k = 0; k < 4; k += 1) {
            const px = gx * 2 + (k & 1), py = gy * 2 + (k >> 1);
            const j = (py * IW + px) * 4;
            const r = d[j], g = d[j + 1], b = d[j + 2];
            if (d[j + 3] > 200 && g - b >= 35 && g - r >= 12 && g >= 150) hit += 1;
          }
          if (hit >= 3) cell[gy * GW + gx] = 1;
        }
      }

      // 开运算（腐蚀 → 膨胀）：抹掉噪声与树枝高光留下的细缝
      const ero = new Uint8Array(GW * GH);
      for (let y = 1; y < GH - 1; y += 1) {
        for (let x = 1; x < GW - 1; x += 1) {
          const i = y * GW + x;
          if (cell[i] && cell[i - 1] && cell[i + 1] && cell[i - GW] && cell[i + GW]) ero[i] = 1;
        }
      }
      const dil = new Uint8Array(GW * GH);
      for (let y = 1; y < GH - 1; y += 1) {
        for (let x = 1; x < GW - 1; x += 1) {
          const i = y * GW + x;
          if (ero[i] || ero[i - 1] || ero[i + 1] || ero[i - GW] || ero[i + GW]) dil[i] = 1;
        }
      }
      cell = dil;

      // ---- marching squares：把格子边界连成闭合轮廓 ----
      const at = (x, y) => (x < 0 || y < 0 || x >= GW || y >= GH ? 0 : cell[y * GW + x]);
      const segs = [];
      for (let y = 0; y < GH - 1; y += 1) {
        for (let x = 0; x < GW - 1; x += 1) {
          const a = at(x, y), b = at(x + 1, y), c = at(x + 1, y + 1), dd = at(x, y + 1);
          const idx = a | (b << 1) | (c << 2) | (dd << 3);
          if (idx === 0 || idx === 15) continue;
          const T = [x + 0.5, y], R = [x + 1, y + 0.5], B = [x + 0.5, y + 1], L = [x, y + 0.5];
          const push = (p, q) => segs.push([p, q]);
          switch (idx) {
            case 1: case 14: push(L, T); break;
            case 2: case 13: push(T, R); break;
            case 3: case 12: push(L, R); break;
            case 4: case 11: push(R, B); break;
            case 6: case 9: push(T, B); break;
            case 7: case 8: push(L, B); break;
            case 5: push(L, T); push(R, B); break;
            case 10: push(T, R); push(B, L); break;
            default: break;
          }
        }
      }

      // 按端点串成环。marching squares 的段方向不统一，所以走**无向**图：
      // 到站就挑一条还没走过的相邻段，方向不对就反向走。
      const P = (p) => p[0] + ',' + p[1];
      const adj = new Map();
      segs.forEach((s, i) => {
        [s[0], s[1]].forEach((p) => {
          const k = P(p);
          if (!adj.has(k)) adj.set(k, []);
          adj.get(k).push(i);
        });
      });
      const used = new Uint8Array(segs.length);
      const rings = [];
      for (let i = 0; i < segs.length; i += 1) {
        if (used[i]) continue;
        const ring = [];
        let cur = i;
        let pt = segs[i][0];
        let guard = 0;
        while (guard++ < 400000) {
          used[cur] = 1;
          const [p, q] = segs[cur];
          const next = P(p) === P(pt) ? q : p;
          ring.push(pt);
          const cand = (adj.get(P(next)) || []).find((j) => !used[j]);
          if (cand === undefined) { ring.push(next); break; }
          pt = next;
          cur = cand;
        }
        if (ring.length > 3) rings.push(ring);
      }

      // Chaikin 平滑（两轮）后 DP 抽稀，把格子台阶磨成自然岸线
      const chaikin = (pts) => {
        const out = [];
        for (let i = 0; i < pts.length; i += 1) {
          const p = pts[i], q = pts[(i + 1) % pts.length];
          out.push([p[0] * 0.75 + q[0] * 0.25, p[1] * 0.75 + q[1] * 0.25]);
          out.push([p[0] * 0.25 + q[0] * 0.75, p[1] * 0.25 + q[1] * 0.75]);
        }
        return out;
      };
      const dp = (pts, eps) => {
        if (pts.length < 4) return pts;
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
            const d = Math.abs((pts[i][0] - a[0]) * vy - (pts[i][1] - a[1]) * vx) / L;
            if (d > bestD) { bestD = d; best = i; }
          }
          if (bestD > eps) { keep[best] = 1; stack.push([s, best], [best, e]); }
        }
        return pts.filter((_, i) => keep[i]);
      };

      const area = (pts) => {
        let s = 0;
        for (let i = 0; i < pts.length; i += 1) {
          const p = pts[i], q = pts[(i + 1) % pts.length];
          s += p[0] * q[1] - q[0] * p[1];
        }
        return s / 2;
      };

      const out = [];
      for (const ring of rings) {
        const a = area(ring);                    // 正=外环（顺时针），负=洞
        if (Math.abs(a) * ${CELL} * ${CELL} < ${MIN_AREA}) continue;
        let p = dp(chaikin(chaikin(chaikin(ring))), 1.3);
        if (p.length < 3) continue;
        out.push({ hole: a < 0, pts: p.map((q) => [q[0], q[1]]) });
      }
      return { cells: cell.reduce((n, v) => n + v, 0), segs: segs.length, rings: rings.length, out };
    });
})()`;

// ---------------- CDP ----------------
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
console.log('页面分析', Date.now() - t0, 'ms | 绿格', res.cells, '| 段', res.segs, '| 轮廓', res.rings, '| 保留', res.out.length);

// ---------------- 世界坐标 ----------------
const f = (v) => Math.round(v * 10) / 10;
const toWorld = ([cx, cy]) => [f(VIEW.x + (cx / GW) * VIEW.w), f(VIEW.y + (cy / GH) * VIEW.h)];

const patches = [];
for (const { hole, pts } of res.out) {
  const world = pts.map(toWorld);
  let area = 0;
  for (let i = 0; i < world.length; i += 1) {
    const p = world[i], q = world[(i + 1) % world.length];
    area += p[0] * q[1] - q[0] * p[1];
  }
  area = Math.abs(area / 2);
  if (area < MIN_AREA) continue;
  patches.push({
    hole,
    areaM2: Math.round(area),
    path: `M${world.map((p, i) => `${i ? 'L' : ''}${p[0]} ${p[1]}`).join('')}Z`,
  });
}

// 外环 / 洞不靠绕向判断（marching squares 的绕向不统一），按**包含关系**定：
// 一个环的第一个点若落在另一个更大的环里，它就是那个环的洞。
const inRing = (pt, ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
const parseFirst = (d) => d.slice(1).split('L').map((s) => s.split(' ').map(Number));

const sorted = patches.slice().sort((a, b) => b.areaM2 - a.areaM2);
const grouped = [];
for (const p of sorted) {
  const ring = parseFirst(p.path);
  // 小洞（<2500 m²）多半是园路/树池留下的锯齿，去掉比留着干净
  if (p.areaM2 < 2500) continue;
  const host = grouped.find((g) => inRing(ring[0], g.ring) && g.areaM2 > p.areaM2);
  if (host) { host.holes.push(p.path); continue; }
  grouped.push({ areaM2: p.areaM2, ring, holes: [], path: p.path });
}
grouped.forEach((g) => { g.path = g.path + g.holes.join(''); });
grouped.sort((a, b) => b.areaM2 - a.areaM2);

const payload = {
  meta: {
    source: `assets/basemap/westlake-base-${SRC}.webp`,
    generatedAt: new Date().toISOString(),
    viewBox: [VIEW.x, VIEW.y, VIEW.w, VIEW.h],
    cellSizeM: +CELL.toFixed(2),
    count: grouped.length,
    totalKm2: +(grouped.reduce((a, b) => a + b.areaM2, 0) / 1e6).toFixed(2),
    note: '底图只作提取源；产品图用矢量多边形重绘，不含栅格像素',
  },
  patches: grouped.map((g) => [g.areaM2, g.path]),
};

const js = `/* 由 tools/extract-green.mjs 生成，请勿手改。
 * 源：assets/basemap/westlake-base-${SRC}.webp（© OpenStreetMap contributors, ODbL）
 * 绿地（草坪 / 公园 / 绿带）多边形，世界坐标；[面积 m², path]。 */
export const GREEN_EXTRACTED = ${JSON.stringify(payload)};
`;
fs.writeFileSync('src/data/green-extracted.js', js);
ws.close();
console.log('写出 src/data/green-extracted.js , 面', grouped.length,
  ', 绿地', payload.meta.totalKm2, 'km², 文件',
  (fs.statSync('src/data/green-extracted.js').size / 1024).toFixed(0), 'KB');
