/**
 * 从底图提取「道路面」
 * ------------------------------------------------------------------
 * ⚠️ 已废弃，产物不接入应用（`src/data/roads-extracted.js` 已删）。
 *    拓扑路线最终走不通，结论与死因见 docs/BASEMAP_INTEGRATION.md 第 10 节。
 *    留档只为下次别重复踩同一个坑。
 *
 * 原先的 5 条路是手写经纬度折线（`src/data/skeleton.js` 的 roadSpecs），形状是示意：
 * 放大看是生硬折角，位置也对不上底图。
 *
 * 底图上道路是**近白、低饱和**的带子（纸底偏暖、绿地偏绿、水面偏蓝，三者都不命中），
 * 按颜色就能干净地取出整张路网（实测命中 1.5%，不误伤纸底）。
 *
 * 为什么是「面」而不是「中心线」：地图上的路本来就是一条宽带。
 * 试过骨架化（Zhang–Suen）：在偶数宽的带上会残留**相距 1 格的平行双骨架**，
 * 于是每条路变成两根细线（间距 4 m），看起来完全不像路；串行去重又会级联删除，
 * 把整条路删光。所以回到「面」——先膨胀 1 格把 1–2 格宽的细线撑成正常的面，
 * 再 marching squares 取轮廓，用 evenodd 填充（路网围出的街区是洞，不会被涂白）。
 *
 * 底图只当尺子：输出里没有栅格像素。
 *
 * 用法（需 serve.js 在 4173、调试 Chrome 在 9223）：
 *   node tools/extract-roads.mjs [--src=4096] [--minArea=40]
 */

import fs from 'node:fs';

const ARGS = Object.fromEntries(process.argv.slice(2).map((a) => {
  const s = a.replace(/^--/, '');
  const i = s.indexOf('=');
  return i < 0 ? [s, true] : [s.slice(0, i), s.slice(i + 1)];
}));
const SRC = ARGS.src || '4096';
const MIN_AREA = Number(ARGS.minArea || 6);     // 世界 m²，只丢碎渣
const DEBUG = 'http://127.0.0.1:9223';
const VIEW = { x: -5318, y: -4120, w: 8084, h: 8720 };
const IMG = { 2048: [2048, 2209], 4096: [4096, 4418], 8192: [8192, 8836] };
const [IW, IH] = IMG[SRC];
const GW = IW >> 1;              // 掩膜网格：源图 2×2 取一格（4096 → 3.95 m/格）
const GH = IH >> 1;
const CELL = VIEW.w / GW;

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

      // 道路判据：近白 + 低饱和。纸底 b 明显低于 r（偏暖），绿地 g 远高于 b，
      // 水面 b 高于 g——只有道路落在「三通道都高且彼此接近」这个窄区间。
      // 2×2 里 2 格命中就算，避免抗锯齿把细路切断。
      let cell = new Uint8Array(GW * GH);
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

      // 去小块：孤立白点（标注白边、建筑高光）不是路
      const raw = new Uint8Array(GW * GH);
      const seen = new Uint8Array(GW * GH);
      const stack = new Int32Array(1 << 22);
      for (let s = 0; s < GW * GH; s += 1) {
        if (!cell[s] || seen[s]) continue;
        let sp = 0; const mem = [];
        stack[sp++] = s; seen[s] = 1;
        while (sp > 0) {
          const p = stack[--sp];
          const x = p % GW, y = (p - x) / GW;
          mem.push(p);
          if (x > 0 && cell[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack[sp++] = p - 1; }
          if (x < GW - 1 && cell[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack[sp++] = p + 1; }
          if (y > 0 && cell[p - GW] && !seen[p - GW]) { seen[p - GW] = 1; stack[sp++] = p - GW; }
          if (y < GH - 1 && cell[p + GW] && !seen[p + GW]) { seen[p + GW] = 1; stack[sp++] = p + GW; }
        }
        if (mem.length >= 8) mem.forEach((p) => { raw[p] = 1; });
      }

      // 膨胀 1 格：1–2 格宽的路撑到 3–4 格，才能当"面"来描轮廓。
      // 代价是每侧胖 4 m（路宽 +8 m），换来路口与拐角不再是锯齿。
      const fat = new Uint8Array(GW * GH);
      for (let y = 1; y < GH - 1; y += 1) {
        for (let x = 1; x < GW - 1; x += 1) {
          const i = y * GW + x;
          if (raw[i] || raw[i - 1] || raw[i + 1] || raw[i - GW] || raw[i + GW]) fat[i] = 1;
        }
      }

      // ---- marching squares（有向版）----
      // 无向串环在「棋盘格」歧义点（case 5/10 的马鞍点）会随机配对，
      // 结果是街区洞环被串进外环里，洞消失 → evenodd 把整个街区填成白色路面。
      // 所以段必须有方向，串环按「终点 → 起点」走，配对才是唯一的。
      // 点编号：0=B(下) 1=R(右) 2=T(上) 3=L(左)；表来自 d3-contour。
      const TABLE = {
        1: [[3, 2]], 2: [[2, 1]], 3: [[3, 1]], 4: [[1, 0]],
        5: [[3, 0], [1, 2]], 6: [[2, 0]], 7: [[3, 0]], 8: [[0, 3]],
        9: [[0, 2]], 10: [[2, 3], [0, 1]], 11: [[0, 1]], 12: [[1, 3]],
        13: [[1, 2]], 14: [[2, 3]],
      };
      const at = (x, y) => (x < 0 || y < 0 || x >= GW || y >= GH ? 0 : fat[y * GW + x]);
      const P = (p) => p[0] + ',' + p[1];
      const segs = [];
      for (let y = 0; y < GH - 1; y += 1) {
        for (let x = 0; x < GW - 1; x += 1) {
          const idx = at(x, y) | (at(x + 1, y) << 1) | (at(x + 1, y + 1) << 2) | (at(x, y + 1) << 3);
          if (idx === 0 || idx === 15) continue;
          const corners = [[x + 0.5, y + 1], [x + 1, y + 0.5], [x + 0.5, y], [x, y + 0.5]];
          for (const [from, to] of TABLE[idx]) {
            segs.push({ a: corners[from], b: corners[to], ka: P(corners[from]), kb: P(corners[to]) });
          }
        }
      }

      // 有向串环：从每个未走过的段出发，沿「终点找起点」一路接下去
      const byStart = new Map();
      segs.forEach((s, i) => {
        if (!byStart.has(s.ka)) byStart.set(s.ka, []);
        byStart.get(s.ka).push(i);
      });
      const used = new Uint8Array(segs.length);
      const rings = [];
      for (let i = 0; i < segs.length; i += 1) {
        if (used[i]) continue;
        const ring = [segs[i].a];
        let cur = i;
        let guard = 0;
        while (guard++ < 400000) {
          used[cur] = 1;
          ring.push(segs[cur].b);
          const cand = (byStart.get(segs[cur].kb) || []).find((j) => !used[j]);
          if (cand === undefined) break;
          cur = cand;
        }
        if (ring.length > 3) rings.push(ring);
      }

      // 闭合环不能直接 DP：首尾几乎重合，基准线退化成 0 长度，会把整个环抽成 2 个点。
      // 先找离起点最远的点当对折点，拆成两条开链分别抽稀再拼回。
      const dpRing = (pts, eps) => {
        if (pts.length < 6) return pts;
        let far = 1, fd = -1;
        for (let i = 1; i < pts.length; i += 1) {
          const dd = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]);
          if (dd > fd) { fd = dd; far = i; }
        }
        const a = dp(pts.slice(0, far + 1), eps);
        const b = dp(pts.slice(far), eps);
        return a.concat(b.slice(1));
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
            const dd = Math.abs((pts[i][0] - a[0]) * vy - (pts[i][1] - a[1]) * vx) / L;
            if (dd > bestD) { bestD = dd; best = i; }
          }
          if (bestD > eps) { keep[best] = 1; stack.push([s, best], [best, e]); }
        }
        return pts.filter((_, i) => keep[i]);
      };
      // 面积用**原始环**算（DP 之后算会把细长环算成 0，这一步坑过一次）
      const areaOf = (pts) => {
        let s = 0;
        for (let i = 0; i < pts.length; i += 1) {
          const p = pts[i], q = pts[(i + 1) % pts.length];
          s += p[0] * q[1] - q[0] * p[1];
        }
        return Math.abs(s / 2);
      };

      const out = [];
      // 紧凑度 4πA/P²：细长的路面环（宽 w、长 L）≈ πw/L，量级 0.01–0.05；
      // 而把整个街区圈进去的「外框」接近 0.7（矩形是 0.785）。这一刀比面积、
      // bbox 覆盖率都可靠——那两种判据对细长形状完全分不开（都踩过）。
      const perimOf = (ring) => {
        let p = 0;
        for (let i = 0; i < ring.length; i += 1) {
          const a = ring[i], b = ring[(i + 1) % ring.length];
          p += Math.hypot(b[0] - a[0], b[1] - a[1]);
        }
        return p;
      };
      const compactOf = (ring) => {
        const p = perimOf(ring);
        if (p < 1) return 1;
        return (4 * Math.PI * areaOf(ring)) / (p * p);
      };

      for (const ring of rings) {
        const a = areaOf(ring);
        if (a < 3) continue;                 // 1–2 格的碎渣
        out.push({ a, compact: compactOf(ring), width: (2 * a) / perimOf(ring), pts: dpRing(ring, 0.8) });
      }
      return { cells: fat.reduce((n, v) => n + v, 0), segs: segs.length, rings: rings.length, out };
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
console.log('页面分析', Date.now() - t0, 'ms | 格', res.cells, '| 段', res.segs, '| 环', res.rings, '| 保留', res.out.length, '| 紧凑/宽', JSON.stringify(res.out.slice(0, 6).map((o) => [Math.round(o.a), +o.compact.toFixed(2), +o.width.toFixed(1)])));

// ---------------- 世界坐标 ----------------
const f = (v) => Math.round(v * 10) / 10;
const toWorld = ([cx, cy]) => [f(VIEW.x + (cx / GW) * VIEW.w), f(VIEW.y + (cy / GH) * VIEW.h)];


const rings = [];
let totalM2 = 0;
let pts = 0;
for (const { a, compact, width, pts: ring } of res.out) {
  const areaM2 = a * CELL * CELL;
  if (areaM2 < MIN_AREA) continue;
  // 注意：这里**不能按单个环过滤**。evenodd 的语义是「穿越次数为奇则填充」，
  // 一个「洞环」一旦失去它的外环，自己就会被填成实心块（填白的真正原因）。
  // 外环与洞必须成套保留，拓扑正确性由有向串环保证。
  const world = ring.map(toWorld);
  if (world.length < 3) continue;
  totalM2 += areaM2;
  pts += world.length;
  rings.push(world);
}

const d = rings.map((r) => `M${r.map((p, i) => `${i ? 'L' : ''}${p[0]} ${p[1]}`).join('')}Z`).join('');

const payload = {
  meta: {
    source: `assets/basemap/westlake-base-${SRC}.webp`,
    generatedAt: new Date().toISOString(),
    viewBox: [VIEW.x, VIEW.y, VIEW.w, VIEW.h],
    cellSizeM: +CELL.toFixed(2),
    rings: rings.length,
    points: pts,
    areaKm2: +(totalM2 / 1e6).toFixed(2),
    note: '底图只作提取源；产品图用矢量路面重绘，不含栅格像素。fills 用 evenodd',
  },
  d,
};

const js = `/* 由 tools/extract-roads.mjs 生成，请勿手改。
 * 源：assets/basemap/westlake-base-${SRC}.webp（© OpenStreetMap contributors, ODbL）
 * 道路面（白色带子 + 膨胀 1 格）的世界坐标轮廓，一个 d 装全部环。
 * 渲染：fill-rule: evenodd 铺路面，同 path 的 stroke 当路肩。 */
export const ROADS_EXTRACTED = ${JSON.stringify(payload)};
`;
fs.writeFileSync('src/data/roads-extracted.js', js);
ws.close();
console.log('写出 src/data/roads-extracted.js , 环', rings.length, ', 点', pts,
  ', 路面', payload.meta.areaKm2, 'km², 文件',
  (fs.statSync('src/data/roads-extracted.js').size / 1024).toFixed(0), 'KB');
