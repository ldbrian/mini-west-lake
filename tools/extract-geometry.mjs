/**
 * 底图几何提取器
 * ------------------------------------------------------------------
 * 用途：把栅格底图当作「几何真源」，提取真实湖岸、岛屿轮廓与堤岸中心线，
 * 投影回世界坐标，供 skeleton.js 重建使用。
 *
 * 为什么需要它：v0.1 骨架的湖岸/苏堤/岛屿是靠 22 个锚点手工平滑出来的，
 * 叠加真实底图后可见 50–500 m 偏差（小瀛洲整体东移约 500 m）。
 * 底图到位后，纸面骨架必须向真实几何收敛，否则两层永远打架。
 *
 * 轮廓算法：边界裂纹定向链接（crack following）。对每条「内/外」相邻的
 * 像素边生成一条有向裂纹，令内部恒在行进方向右侧；每个格点至多一条出边，
 * 沿出边行走必然闭合，避开状态机追踪常见的提前终止。
 *
 * 用法（需 serve.js + 调试端口 9223 的 Chrome）：
 *   node tools/extract-geometry.mjs
 *   node tools/extract-geometry.mjs --src=4096 --tolerance=3
 *
 * 产出：
 *   src/data/geo-extracted.json   湖岸多环 + 岛屿 + 堤岸中心线（世界坐标 + 经纬度）
 *   tools/out/extract-qc.svg      质检图：底图 + 提取结果叠加
 */
import fs from 'node:fs';
import path from 'node:path';

const ARGS = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v === undefined ? true : v];
  }),
);
const SITE = ARGS.site || 'http://127.0.0.1:4173';
const DEBUG = ARGS.debug || 'http://127.0.0.1:9223';
const SRC = ARGS.src || '4096';
const TOLERANCE = Number(ARGS.tolerance || 3);

// 与 basemap.json 一致
const VIEW = { x: -5318, y: -4120, w: 8084, h: 8720 };
const IMG = { 2048: [2048, 2209], 4096: [4096, 4418], 8192: [8192, 8836] };
const [IW, IH] = IMG[SRC];
const WPP_X = VIEW.w / IW;
const WPP_Y = VIEW.h / IH;
const ORIGIN = { lon: 120.145, lat: 30.246 };
const M_PER_DEG_LAT = 110574;
const M_PER_DEG_LON = 111320 * Math.cos((ORIGIN.lat * Math.PI) / 180);

/** 堤岸粗猜测线（世界坐标米），只作扫描起点，最终位置由水陆边界决定 */
const CAUSEWAY_GUESS = {
  sudi: [[-1210, -440], [-820, 1360]],
  baidi: [[190, -1730], [-350, -950]],
};

/** 林相采样点：灵隐一带的连片山林（世界坐标米） */
const CANOPY_SAMPLE = [-4327, -442];

// ---------------- 页面侧：像素分析 ----------------
const PAGE_EXPR = `(async () => {
  const SRC = '${SRC}', IW = ${IW}, IH = ${IH};
  const VIEW = ${JSON.stringify(VIEW)}, TOL = ${TOLERANCE}, WPP = ${WPP_X};
  const MIN_AREA_PX = Math.round(12000 / (${WPP_X} * ${WPP_Y}));

  const img = new Image();
  img.src = '/assets/basemap/westlake-base-' + SRC + '.webp';
  await img.decode();
  const cv = new OffscreenCanvas(IW, IH);
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, IW, IH);
  const data = ctx.getImageData(0, 0, IW, IH).data;
  const px = (x, y) => (y * IW + x) * 4;

  const hx = Math.round((0 - VIEW.x) / VIEW.w * IW);
  const hy = Math.round((0 - VIEW.y) / VIEW.h * IH);
  const si = px(hx, hy);
  const WATER = [data[si], data[si + 1], data[si + 2]];

  const nearWater = (i) =>
    Math.abs(data[i] - WATER[0]) < 34 &&
    Math.abs(data[i + 1] - WATER[1]) < 34 &&
    Math.abs(data[i + 2] - WATER[2]) < 34;

  // 1) 水掩膜 + 3x3 众数滤波
  let mask = new Uint8Array(IW * IH);
  for (let i = 0, n = IW * IH; i < n; i += 1) mask[i] = nearWater(i * 4) ? 1 : 0;
  const filt = new Uint8Array(IW * IH);
  for (let y = 1; y < IH - 1; y += 1) {
    const row = y * IW;
    for (let x = 1; x < IW - 1; x += 1) {
      const i = row + x;
      const s = mask[i - IW - 1] + mask[i - IW] + mask[i - IW + 1] +
                mask[i - 1] + mask[i] + mask[i + 1] +
                mask[i + IW - 1] + mask[i + IW] + mask[i + IW + 1];
      filt[i] = s >= 5 ? 1 : 0;
    }
  }
  mask = filt;

  // 2) 泛洪标记（4 邻域，显式栈）
  function flood(values, startX, startY, mark, id) {
    const st = new Int32Array(IW * IH);
    let sp = 0, area = 0, sx = 0, sy = 0, touch = false;
    let mnx = IW, mny = IH, mxx = 0, mxy = 0;
    const s0 = startY * IW + startX;
    st[sp++] = s0; mark[s0] = id;
    while (sp) {
      const j = st[--sp];
      const jx = j % IW, jy = (j - jx) / IW;
      area += 1; sx += jx; sy += jy;
      if (jx < mnx) mnx = jx; if (jx > mxx) mxx = jx;
      if (jy < mny) mny = jy; if (jy > mxy) mxy = jy;
      if (jx === 0 || jy === 0 || jx === IW - 1 || jy === IH - 1) touch = true;
      const nb = [j - 1, j + 1, j - IW, j + IW];
      for (let t = 0; t < 4; t += 1) {
        const n = nb[t];
        if (n < 0 || n >= IW * IH) continue;
        if (!values[n] || mark[n] !== -1) continue;
        const nx = n % IW;
        if (Math.abs(nx - jx) > 1) continue;
        mark[n] = id; st[sp++] = n;
      }
    }
    return { area, cx: sx / area, cy: sy / area, minX: mnx, minY: mny, maxX: mxx, maxY: mxy, touch };
  }

  const label = new Int32Array(IW * IH).fill(-1);
  const comps = [];
  for (let y = 0; y < IH; y += 1) {
    for (let x = 0; x < IW; x += 1) {
      const i = y * IW + x;
      if (!mask[i] || label[i] !== -1) continue;
      const cid = comps.length;
      const c = flood(mask, x, y, label, cid);
      comps.push({ id: cid, ...c });
    }
  }
  comps.sort((a, b) => b.area - a.area);

  // 3) 边界裂纹定向链接 → 闭合环
  //    棋盘角（两个对角像素相接）会让同一格点有两条出边，此时按「最小顺时针转角」
  //    选路——直行优先、其次右转，等价于不让两个对角像素连通，环不会被截断。
  const K = (X, Y) => X + Y * (IW + 1);
  const cwAngle = (ax, ay, bx, by) => {
    let d = (Math.atan2(by, bx) - Math.atan2(ay, ax)) * 180 / Math.PI;
    while (d < 0) d += 360;
    while (d >= 360) d -= 360;
    return d;
  };
  function outline(inside, bbox, id) {
    const on = (x, y) => x >= bbox.minX && x <= bbox.maxX && y >= bbox.minY && y <= bbox.maxY
      && inside(x, y, id);
    const next = new Map();
    const add = (ax, ay, bx, by) => {
      const k = K(ax, ay);
      const arr = next.get(k);
      if (arr) arr.push(K(bx, by));
      else next.set(k, [K(bx, by)]);
    };
    for (let y = bbox.minY; y <= bbox.maxY; y += 1) {
      for (let x = bbox.minX; x <= bbox.maxX; x += 1) {
        if (!on(x, y)) continue;
        if (!on(x, y - 1)) add(x, y, x + 1, y);
        if (!on(x + 1, y)) add(x + 1, y, x + 1, y + 1);
        if (!on(x, y + 1)) add(x + 1, y + 1, x, y + 1);
        if (!on(x - 1, y)) add(x, y + 1, x, y);
      }
    }
    const corners = new Map();
    for (const [k, outs] of next) {
      corners.set(k, outs.map((o) => [o % (IW + 1), Math.floor(o / (IW + 1))]));
    }
    let best = [];
    const seen = new Set();
    for (const start of next.keys()) {
      if (seen.has(start)) continue;
      const ring = [];
      let cx = start, px = -1, py = -1;
      for (let guard = 0; guard < 200000; guard += 1) {
        const X = cx % (IW + 1), Y = Math.floor(cx / (IW + 1));
        ring.push([X, Y]);
        seen.add(cx);
        const outs = corners.get(cx);
        if (!outs || !outs.length) break;
        let pick = outs[0];
        if (outs.length > 1 && px >= 0) {
          let bestA = 1e9;
          for (const o of outs) {
            const a = cwAngle(X - px, Y - py, o[0] - X, o[1] - Y);
            if (a < bestA) { bestA = a; pick = o; }
          }
        }
        px = X; py = Y;
        cx = K(pick[0], pick[1]);
        if (cx === start) break;
      }
      if (ring.length > best.length) best = ring;
    }
    return best;
  }

  function rdp(pts, eps) {
    if (pts.length < 4) return pts;
    const keep = new Uint8Array(pts.length);
    keep[0] = 1; keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
      const seg = stack.pop();
      const a = seg[0], b = seg[1];
      const ax = pts[a][0], ay = pts[a][1], bx = pts[b][0], by = pts[b][1];
      const dx = bx - ax, dy = by - ay;
      const len = Math.hypot(dx, dy) || 1;
      let bestD = -1, bi = -1;
      for (let i = a + 1; i < b; i += 1) {
        const d = Math.abs(dy * (pts[i][0] - ax) - dx * (pts[i][1] - ay)) / len;
        if (d > bestD) { bestD = d; bi = i; }
      }
      if (bestD > eps && bi > 0) { keep[bi] = 1; stack.push([a, bi], [bi, b]); }
    }
    const out = [];
    for (let i = 0; i < pts.length; i += 1) if (keep[i]) out.push(pts[i]);
    return out;
  }
  function simplifyRing(ring, eps) {
    if (ring.length < 8) return ring;
    let far = 0, fd = -1;
    for (let i = 1; i < ring.length; i += 1) {
      const d = Math.hypot(ring[i][0] - ring[0][0], ring[i][1] - ring[0][1]);
      if (d > fd) { fd = d; far = i; }
    }
    const a = rdp(ring.slice(0, far + 1), eps);
    const b = rdp(ring.slice(far).concat([ring[0]]), eps);
    return a.concat(b.slice(1, -1));
  }
  function ringArea(ring) {
    let s = 0;
    for (let i = 0, n = ring.length; i < n; i += 1) {
      const a = ring[i], b = ring[(i + 1) % n];
      s += a[0] * b[1] - b[0] * a[1];
    }
    return Math.abs(s) / 2;
  }

  const toWorld = (x, y) => [
    +(VIEW.x + x * ${WPP_X}).toFixed(1),
    +(VIEW.y + y * ${WPP_Y}).toFixed(1),
  ];
  const isWater = (x, y, id) => mask[y * IW + x] === 1 && label[y * IW + x] === id;

  const dbg = [];
  const waters = [];
  for (const c of comps) {
    if (c.area < MIN_AREA_PX) continue;
    const raw = outline(isWater, c, c.id);
    const ratio = ringArea(raw) / c.area;
    dbg.push({ area: c.area, raw: raw.length, ratio: +ratio.toFixed(4) });
    if (ratio < 0.9 || ratio > 1.12) continue;
    const ring = simplifyRing(raw, TOL);
    waters.push({
      areaKm2: +(c.area * ${WPP_X} * ${WPP_Y} / 1e6).toFixed(3),
      touchEdge: c.touch,
      center: toWorld(c.cx, c.cy),
      rawPts: raw.length,
      polyRatio: +ratio.toFixed(3),
      world: ring.map((p) => toWorld(p[0], p[1])),
    });
  }

  // 4) 岛屿：被水包围的非水连通域
  const islands = [];
  const big = comps.find((c) => !c.touch) || comps[0];
  if (big) {
    const land = new Uint8Array(IW * IH);
    const landLabel = new Int32Array(IW * IH).fill(-1);
    for (let y = big.minY; y <= big.maxY; y += 1) {
      for (let x = big.minX; x <= big.maxX; x += 1) {
        const i = y * IW + x;
        land[i] = mask[i] ? 0 : 1;
      }
    }
    const isLand = (x, y, id) => land[y * IW + x] === 1 && landLabel[y * IW + x] === id;
    let idc = 0;
    for (let y = big.minY; y <= big.maxY; y += 1) {
      for (let x = big.minX; x <= big.maxX; x += 1) {
        const i = y * IW + x;
        if (!land[i] || landLabel[i] !== -1) continue;
        const c = flood(land, x, y, landLabel, idc);
        idc += 1;
        const areaM2 = c.area * ${WPP_X} * ${WPP_Y};
        if (c.touch || areaM2 < 600 || areaM2 > 600000) continue;
        const raw = outline(isLand, c, idc - 1);
        const ratio = ringArea(raw) / c.area;
        if (ratio < 0.85 || ratio > 1.2) continue;
        const ring = simplifyRing(raw, TOL);
        islands.push({
          areaM2: Math.round(areaM2),
          center: toWorld(c.cx, c.cy),
          world: ring.map((p) => toWorld(p[0], p[1])),
        });
      }
    }
  }

  // 5) 林相：按绿色采样提取连续植被块，替代手工山体色块
  const gx0 = Math.round((${CANOPY_SAMPLE[0]} - VIEW.x) / ${WPP_X});
  const gy0 = Math.round((${CANOPY_SAMPLE[1]} - VIEW.y) / ${WPP_Y});
  const gi = px(gx0, gy0);
  const GREEN = [data[gi], data[gi + 1], data[gi + 2]];
  let cmask = new Uint8Array(IW * IH);
  for (let i = 0, n = IW * IH; i < n; i += 1) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    const d = Math.abs(r - GREEN[0]) + Math.abs(g - GREEN[1]) + Math.abs(b - GREEN[2]);
    cmask[i] = d < 96 && g >= r && g > b ? 1 : 0;
  }
  const cfilt = new Uint8Array(IW * IH);
  for (let y = 1; y < IH - 1; y += 1) {
    const row = y * IW;
    for (let x = 1; x < IW - 1; x += 1) {
      const i = row + x;
      const s = cmask[i - IW - 1] + cmask[i - IW] + cmask[i - IW + 1] +
                cmask[i - 1] + cmask[i] + cmask[i + 1] +
                cmask[i + IW - 1] + cmask[i + IW] + cmask[i + IW + 1];
      cfilt[i] = s >= 5 ? 1 : 0;
    }
  }
  cmask = cfilt;

  const clabel = new Int32Array(IW * IH).fill(-1);
  const ccomps = [];
  for (let y = 0; y < IH; y += 1) {
    for (let x = 0; x < IW; x += 1) {
      const i = y * IW + x;
      if (!cmask[i] || clabel[i] !== -1) continue;
      const cid = ccomps.length;
      const c = flood(cmask, x, y, clabel, cid);
      ccomps.push({ id: cid, ...c });
    }
  }
  ccomps.sort((a, b) => b.area - a.area);
  const isGreen = (x, y, id) => cmask[y * IW + x] === 1 && clabel[y * IW + x] === id;
  const canopy = [];
  const MIN_CANOPY = Math.round(45000 / (${WPP_X} * ${WPP_Y}));
  for (const c of ccomps.slice(0, 40)) {
    if (c.area < MIN_CANOPY || c.touch) continue;
    const raw = outline(isGreen, c, c.id);
    const ratio = ringArea(raw) / c.area;
    if (ratio < 0.72 || ratio > 1.35) continue;
    const ring = simplifyRing(raw, TOL * 1.5);
    canopy.push({
      areaKm2: +(c.area * ${WPP_X} * ${WPP_Y} / 1e6).toFixed(3),
      center: toWorld(c.cx, c.cy),
      world: ring.map((p) => toWorld(p[0], p[1])),
    });
    if (canopy.length >= 26) break;
  }

  // 6) 堤岸中心线：垂直扫描取「水—陆—水」窄陆带中心
  function snapAndPrune(guess, halfWidthM, stepM) {
    const raw = [];
    for (let s = 0; s < guess.length - 1; s += 1) {
      const ax = guess[s][0], ay = guess[s][1];
      const bx = guess[s + 1][0], by = guess[s + 1][1];
      const len = Math.hypot(bx - ax, by - ay);
      const n = Math.max(1, Math.round(len / stepM));
      const ux = (bx - ax) / (len || 1), uy = (by - ay) / (len || 1);
      for (let k = 0; k < n; k += 1) {
        const t = k / n;
        const gx = ax + (bx - ax) * t, gy = ay + (by - ay) * t;
        const at = (off) => {
          const X = Math.round((gx + uy * off - VIEW.x) / ${WPP_X});
          const Y = Math.round((gy - ux * off - VIEW.y) / ${WPP_Y});
          if (X < 0 || Y < 0 || X >= IW || Y >= IH) return 1;
          return mask[Y * IW + X];
        };
        const maxOff = Math.round(halfWidthM); // 单位：米
        let best = null;
        for (let o = -maxOff; o <= maxOff; o += 1) {
          if (at(o) !== 0 || at(o - 1) !== 1) continue;
          let e = o;
          while (e <= maxOff && at(e) === 0) e += 1;
          if (e > maxOff || at(e) !== 1) continue;
          const w = e - o; // 堤宽（米）
          if (w < 4 || w > 400) continue;
          const mid = (o + e - 1) / 2;
          if (best === null || Math.abs(mid) < Math.abs(best)) best = mid;
        }
        raw.push(best === null ? null
          : [+(gx + uy * best).toFixed(1), +(gy - ux * best).toFixed(1)]);
      }
    }
    const runs = [];
    let cur = [];
    for (const p of raw) {
      if (p) cur.push(p);
      else { if (cur.length) runs.push(cur); cur = []; }
    }
    if (cur.length) runs.push(cur);
    runs.sort((a, b) => b.length - a.length);
    return runs[0] || [];
  }
  const causeways = {};
  const GUESS = ${JSON.stringify(CAUSEWAY_GUESS)};
  for (const k of Object.keys(GUESS)) causeways[k] = snapAndPrune(GUESS[k], 350, 25);

  return { water: WATER, green: GREEN, waters, islands, canopy, causeways, dbg };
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
const msg = await send('Runtime.evaluate', { expression: PAGE_EXPR, returnByValue: true, awaitPromise: true, timeout: 180000 });
if (msg.result?.exceptionDetails) {
  throw new Error(msg.result.exceptionDetails.exception?.description || msg.result.exceptionDetails.text);
}
const res = msg.result.result.value;
if (!res) throw new Error('提取失败：页面返回空');
console.log('页面分析耗时', Date.now() - t0, 'ms');

// ---------------- 写文件 ----------------
const toLL = (x, y) => [
  +(ORIGIN.lon + x / M_PER_DEG_LON).toFixed(6),
  +(ORIGIN.lat - y / M_PER_DEG_LAT).toFixed(6),
];

const payload = {
  meta: {
    source: `assets/basemap/westlake-base-${SRC}.webp`,
    sourcePx: [IW, IH],
    viewBox: [VIEW.x, VIEW.y, VIEW.w, VIEW.h],
    metersPerSourcePx: [+WPP_X.toFixed(4), +WPP_Y.toFixed(4)],
    waterRgb: res.water,
    simplifyTolerancePx: TOLERANCE,
    generatedAt: new Date().toISOString(),
    attribution: '© OpenStreetMap contributors (ODbL) — 仅作几何提取源，不作为地图产品底图',
  },
  waters: res.waters.map((w) => ({
    areaKm2: w.areaKm2, touchEdge: w.touchEdge, center: w.center,
    rawPts: w.rawPts, polyRatio: w.polyRatio,
    world: w.world, lonlat: w.world.map(([x, y]) => toLL(x, y)),
  })),
  islands: res.islands.map((i) => ({
    areaM2: i.areaM2, center: i.center, centerLonlat: toLL(i.center[0], i.center[1]),
    world: i.world, lonlat: i.world.map(([x, y]) => toLL(x, y)),
  })),
  canopy: res.canopy.map((c) => ({ areaKm2: c.areaKm2, center: c.center, world: c.world, lonlat: c.world.map(([x, y]) => toLL(x, y)) })),
  causeways: Object.fromEntries(Object.entries(res.causeways).map(([k, v]) => [k, {
    world: v, lonlat: v.map(([x, y]) => toLL(x, y)),
  }])),
};

fs.mkdirSync(path.resolve('E:/Westlake/src/data'), { recursive: true });
fs.writeFileSync(path.resolve('E:/Westlake/src/data/geo-extracted.json'), JSON.stringify(payload, null, 1));
// 同时产出 ES 模块：应用侧直接 import，避免运行时 fetch 与 JSON module 兼容问题
fs.writeFileSync(
  path.resolve('E:/Westlake/src/data/geo-extracted.js'),
  '/* 由 tools/extract-geometry.mjs 生成，请勿手改。源：assets/basemap/westlake-base-'
  + SRC + '.webp（© OpenStreetMap contributors, ODbL） */\n'
  + `export const GEO_EXTRACTED = ${JSON.stringify(payload)};\n`,
  'utf8',
);

// ---------------- 质检图 ----------------
const ringPath = (pts) => `M ${pts.map((p) => p.join(' ')).join(' L ')} Z`;
const linePath = (pts) => `M ${pts.map((p) => p.join(' ')).join(' L ')}`;
let qc = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${VIEW.x} ${VIEW.y} ${VIEW.w} ${VIEW.h}" width="1000" preserveAspectRatio="xMidYMid meet" style="background:#0b0d10">
<image href="westlake-base-4096.webp" x="${VIEW.x}" y="${VIEW.y}" width="${VIEW.w}" height="${VIEW.h}" preserveAspectRatio="none" opacity=".5"/>`;
payload.waters.forEach((w) => {
  qc += `<path d="${ringPath(w.world)}" fill="rgba(0,229,255,.10)" stroke="#00e5ff" stroke-width="6" vector-effect="non-scaling-stroke"/>`;
});
payload.islands.forEach((i) => {
  qc += `<path d="${ringPath(i.world)}" fill="rgba(255,212,0,.35)" stroke="#ffb300" stroke-width="5" vector-effect="non-scaling-stroke"/>`;
});
Object.entries(payload.causeways).forEach(([, c]) => {
  if (c.world.length > 1) qc += `<path d="${linePath(c.world)}" fill="none" stroke="#ff2d55" stroke-width="4" vector-effect="non-scaling-stroke"/>`;
});
qc += '</svg>';

const qcDir = path.resolve('E:/Westlake/tools/out');
fs.mkdirSync(qcDir, { recursive: true });
fs.writeFileSync(path.join(qcDir, 'extract-qc.svg'), qc, 'utf8');
fs.copyFileSync(path.resolve('E:/Westlake/assets/basemap/westlake-base-4096.webp'), path.join(qcDir, 'westlake-base-4096.webp'));

console.log('水色 RGB', res.water);
console.log('追踪统计', JSON.stringify(res.dbg));
console.log(`水体 ${payload.waters.length} 处`);
payload.waters.forEach((w) => console.log(`  面积 ${w.areaKm2} km² · 原始 ${w.rawPts} 点 · 面积吻合 ${w.polyRatio} · 简化后 ${w.world.length} 顶点 · ${w.touchEdge ? '触及画幅边' : '内部'}`));
console.log(`岛屿 ${payload.islands.length} 个 · 面积 ${payload.islands.map((i) => i.areaM2).join('/')}`);
console.log(`岛屿中心 ${payload.islands.map((i) => i.centerLonlat.join(',')).join(' | ')}`);
console.log('堤岸采样点', Object.entries(payload.causeways).map(([k, v]) => k + ':' + v.world.length).join(' '));
ws.close();
