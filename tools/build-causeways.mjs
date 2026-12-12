/**
 * 生成堤身形体（苏堤 / 白堤）
 * ------------------------------------------------------------------
 * 问题：堤原来只是 routes 层一条 6 px 的棕色线，而底图里的堤是 40 m 宽的
 * 「绿边 + 中间步道」带子。树的坐标是从底图提取的（离堤轴 10–15 m），
 * 于是树落在了我们的水面里，看着像浮在湖上。
 *
 * 做法：把堤轴每 5 m 取一站，沿法线向两侧射线，量到「进水面」为止——
 * 那正是堤的半宽（水环在堤处本来就有缝，缝宽就是堤宽）。
 * 再按这个宽度生成两侧的绿带多边形 + 中间步道线，写进 causeway-shapes.js。
 *
 * 底图只当尺子：输出的全是世界坐标的矢量轮廓，产品图里没有栅格像素。
 *
 * 用法（需 serve.js 在 4173、调试 Chrome 在 9223）：
 *   node tools/build-causeways.mjs
 */

import fs from 'node:fs';

const OUT = 'src/data/causeway-shapes.js';
const GEO = JSON.parse(fs.readFileSync('src/data/geo-extracted.json', 'utf8'));

const ORIGIN = { lon: 120.145, lat: 30.246 };
const M_LAT = 110574;
const M_LON = 111320 * Math.cos((ORIGIN.lat * Math.PI) / 180);
const lonlat = (lon, lat) => [(lon - ORIGIN.lon) * M_LON, -(lat - ORIGIN.lat) * M_LAT];

// 与 skeleton.js 的 anchorEnds 一致：把堤端投到堤轴上（文保碑坐标）
const HER = {
  huagang: { lon: 120.1373917, lat: 30.2343861 },
  duanqiao: { lon: 120.1473667, lat: 30.2615306 },
  pinghu: { lon: 120.1414694, lat: 30.2546778 },
};

const END_TARGETS = {
  sudi: [null, lonlat(HER.huagang.lon, HER.huagang.lat)],
  baidi: [lonlat(HER.duanqiao.lon, HER.duanqiao.lat), lonlat(HER.pinghu.lon, HER.pinghu.lat)],
};

function anchorEnds(pts, head, tail) {
  if (pts.length < 2) return pts;
  const A = pts[0];
  const B = pts[pts.length - 1];
  const L = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1;
  const ux = (B[0] - A[0]) / L;
  const uy = (B[1] - A[1]) / L;
  const project = (t) => {
    const s = (t[0] - A[0]) * ux + (t[1] - A[1]) * uy;
    return [A[0] + ux * s, A[1] + uy * s];
  };
  const out = pts.slice();
  if (head) out.unshift(project(head));
  if (tail) out.push(project(tail));
  return out;
}

const waters = [...GEO.waters].sort((a, b) => b.areaKm2 - a.areaKm2);
const MAIN = waters[0].world;
const ISLANDS = GEO.islands.map((i) => i.world);

function inRing(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const inWater = (p) => inRing(p, MAIN) && !ISLANDS.some((r) => inRing(p, r));

/** 折线重采样（等距） */
function densify(pts, step) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i], b = pts[i + 1];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.round(L / step));
    for (let k = 0; k < n; k += 1) out.push([a[0] + (b[0] - a[0]) * (k / n), a[1] + (b[1] - a[1]) * (k / n)]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** 站点法线（用前后各 3 个点求方向，抗折角抖动） */
function normalsAt(axis, k = 3) {
  return axis.map((p, i) => {
    const a = axis[Math.max(0, i - k)];
    const b = axis[Math.min(axis.length - 1, i + k)];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const L = Math.hypot(dx, dy) || 1;
    return [-dy / L, dx / L];
  });
}

/** 中值 + 均值平滑（去射线量出来的锯齿） */
function smooth(arr, win = 7) {
  const med = arr.map((_, i) => {
    const s = arr.slice(Math.max(0, i - win), Math.min(arr.length, i + win + 1)).sort((a, b) => a - b);
    return s[s.length >> 1];
  });
  return med.map((_, i) => {
    const s = med.slice(Math.max(0, i - win), Math.min(med.length, i + win + 1));
    return s.reduce((a, b) => a + b, 0) / s.length;
  });
}

const WALK_HALF = 7.0;     // 步道半宽（约 13 m 路面）
const MIN_HALF = 15;       // 绿带半宽下限（保证树在堤上）
const MAX_HALF = 26;       // 上限（避免堤过肥盖掉湖面）

const shapes = [];

for (const id of Object.keys(GEO.causeways)) {
  const raw = anchorEnds(GEO.causeways[id].world, ...(END_TARGETS[id] || [null, null]));
  const axis = densify(raw, 5);
  const normals = normalsAt(axis);

  const scan = (p, n, sgn) => {
    for (let d = 3; d <= 60; d += 1) {
      if (inWater([p[0] + n[0] * d * sgn, p[1] + n[1] * d * sgn])) return d;
    }
    return null;
  };

  const L = axis.map((p, i) => scan(p, normals[i], 1));
  const R = axis.map((p, i) => scan(p, normals[i], -1));
  // 只在「两侧都是水」的区间画堤身：再往外堤已经接岸，那一段由陆地面负责，
  // 否则堤身会拖一条尾巴插进公园（苏堤南端、白堤东端各出现过一次）
  const inSlot = L.map((v, i) => v != null && R[i] != null);
  let i0 = inSlot.indexOf(true);
  let i1 = inSlot.lastIndexOf(true);
  if (i0 < 0) { i0 = 0; i1 = axis.length - 1; }
  i0 = Math.max(0, i0 - 1);
  i1 = Math.min(axis.length - 1, i1 + 1);
  const span = axis.slice(i0, i1 + 1);
  const spanN = normals.slice(i0, i1 + 1);

  // 未测到（区间端点）用邻站值补，再夹到 [MIN_HALF, MAX_HALF]，最后平滑
  const fill = (arr) => {
    const out = arr.slice();
    let last = 16;
    for (let i = 0; i < out.length; i += 1) {
      if (out[i] == null) out[i] = last; else last = out[i];
    }
    for (let i = out.length - 1, next = 16; i >= 0; i -= 1) {
      if (out[i] == null) out[i] = next; else next = out[i];
    }
    return out.map((v) => Math.min(MAX_HALF, Math.max(MIN_HALF, v)));
  };
  const lw = smooth(fill(L.slice(i0, i1 + 1)));
  const rw = smooth(fill(R.slice(i0, i1 + 1)));

  // 端点圆形封头：从左侧点绕过「沿切线向外」的中点回到右侧点（半圆）
  const capPts = (p, n, dir, half) => {
    const out = [];
    const t = [n[1] * dir, -n[0] * dir];   // 切线（法线旋转 90°，dir 决定朝外）
    for (let k = 0; k <= 8; k += 1) {
      const ang = (Math.PI * k) / 8;
      const nx = n[0] * Math.cos(ang) + t[0] * Math.sin(ang);
      const ny = n[1] * Math.cos(ang) + t[1] * Math.sin(ang);
      out.push([p[0] + nx * half, p[1] + ny * half]);
    }
    return out;
  };

  const n0 = span.length - 1;
  const left = span.map((p, i) => [p[0] + spanN[i][0] * lw[i], p[1] + spanN[i][1] * lw[i]]);
  const right = span.map((p, i) => [p[0] - spanN[i][0] * rw[i], p[1] - spanN[i][1] * rw[i]]);

  const ring = [
    ...capPts(span[0], spanN[0], -1, lw[0]).reverse(),   // 起端封头：未点→左点
    ...left.slice(1),
    ...capPts(span[n0], spanN[n0], 1, lw[n0]),           // 末端封头：左点→未点
    ...right.slice(0, n0).reverse(),
  ];

  const f = (v) => Math.round(v * 10) / 10;
  const verge = `M${ring.map((p, i) => `${i ? 'L' : ''}${f(p[0])} ${f(p[1])}`).join('')}Z`;
  // 步道两端各收进约 2 站（10 m）：堤端接岸处步道是「并进园路」的，
  // 画到堤端封头之外会变成一根插进公园的奶油色短棍
  const walkPts = span.slice(2, Math.max(3, span.length - 2));
  const walk = `M${walkPts.map((p, i) => `${i ? 'L' : ''}${f(p[0])} ${f(p[1])}`).join('')}`;

  const medHalf = [...lw, ...rw].sort((a, b) => a - b)[lw.length + rw.length >> 1];
  shapes.push({
    id,
    name: id === 'sudi' ? '苏堤' : '白堤',
    path: verge,
    walk,
    walkWidth: WALK_HALF * 2,
    halfWidth: +((lw.reduce((a, b) => a + b, 0) / lw.length + rw.reduce((a, b) => a + b, 0) / rw.length) / 2).toFixed(1),
    stations: axis.length,
  });
  console.log(id, '站点', axis.length, '半宽 中位', medHalf.toFixed(1),
    'L', Math.min(...lw).toFixed(0) + '–' + Math.max(...lw).toFixed(0),
    'R', Math.min(...rw).toFixed(0) + '–' + Math.max(...rw).toFixed(0));
}

const js = `/* 由 tools/build-causeways.mjs 生成，请勿手改。
 * 堤身 = 底图水域缝隙量出来的真实宽度：两侧绿带 + 中间步道。
 * 源：assets/basemap（© OpenStreetMap contributors, ODbL），只取几何，不含栅格。 */
export const CAUSEWAY_SHAPES = ${JSON.stringify(shapes)};
`;
fs.writeFileSync(OUT, js);
console.log('写出', OUT, (fs.statSync(OUT).size / 1024).toFixed(1), 'KB');
