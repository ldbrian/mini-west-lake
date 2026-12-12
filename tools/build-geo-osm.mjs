/**
 * 从 OSM 真值生成水面与岛屿几何（世界坐标米）。
 *
 * 为什么换掉像素提取：
 *   原 waters[0] 由底图水色掩膜提取，在西侧把曲院风荷/郭庄一带的绿地误判为水，
 *   环内又出现 0.27 km² 的伪「岛」（追踪失败产物），环上还有 136 处 >60° 的锯齿。
 *   改用 OSM relation 2308774（西湖，30 outer + 33 inner）后，外环与底图水边重合 1–3 m，
 *   且岛屿是 OSM 真实内环，不需要再从像素里猜。
 *
 * 用法：node tools/build-geo-osm.mjs
 * 输入：src/data/osm/xihu-water-2026-12-12.json
 * 输出：src/data/geo-water-osm.js
 */
import fs from 'node:fs';

const ORIGIN = { lon: 120.145, lat: 30.246 };
const M_LAT = 110574;
const M_LON = 111320 * Math.cos((ORIGIN.lat * Math.PI) / 180);
const r1 = (v) => Math.round(v * 10) / 10;
const toWorld = ([lon, lat]) => [r1((lon - ORIGIN.lon) * M_LON), r1(-(lat - ORIGIN.lat) * M_LAT)];
const toLL = ([x, y]) => [r1((ORIGIN.lon + x / M_LON) * 1e6) / 1e6, r1((ORIGIN.lat - y / M_LAT) * 1e6) / 1e6];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** 面积（m²，鞋带公式取绝对值） */
function area(w) {
  let a = 0;
  for (let i = 0; i < w.length; i += 1) {
    const p = w[i]; const q = w[(i + 1) % w.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) / 2;
}

function centroid(w) {
  let a = 0; let cx = 0; let cy = 0;
  for (let i = 0; i < w.length; i += 1) {
    const p = w[i]; const q = w[(i + 1) % w.length];
    const cr = p[0] * q[1] - q[0] * p[1];
    a += cr; cx += (p[0] + q[0]) * cr; cy += (p[1] + q[1]) * cr;
  }
  a /= 2;
  return a === 0 ? w[0] : [r1(cx / (6 * a)), r1(cy / (6 * a))];
}

/** Douglas–Peucker */
function rdp(pts, eps) {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = 1; keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop();
    const [ax, ay] = pts[i]; const [bx, by] = pts[j];
    const dx = bx - ax; const dy = by - ay;
    const L = Math.hypot(dx, dy) || 1;
    let best = -1; let bestD = eps;
    for (let k = i + 1; k < j; k += 1) {
      const [px, py] = pts[k];
      const d = Math.abs(dy * px - dx * py + bx * ay - by * ax) / L;
      if (d > bestD) { bestD = d; best = k; }
    }
    if (best > 0) { keep[best] = 1; stack.push([i, best], [best, j]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/** 去掉「回到起点」的重复末点，保证环以首点隐含闭合 */
function openRing(w) {
  const out = [];
  w.forEach((p) => {
    const l = out[out.length - 1];
    if (!l || dist(p, l) > 0.3) out.push(p);
  });
  if (out.length > 2 && dist(out[0], out[out.length - 1]) < 1.5) out.pop();
  return out;
}

/** way 片段拼环 */
function stitch(ways, eps = 2e-7) {
  const segs = ways.map((w) => w.map((p) => [p.lon, p.lat]));
  const rings = [];
  const used = new Array(segs.length).fill(false);
  for (let i = 0; i < segs.length; i += 1) {
    if (used[i]) continue;
    used[i] = true;
    let ring = segs[i].slice();
    let grew = true;
    while (grew) {
      grew = false;
      for (let k = 0; k < segs.length; k += 1) {
        if (used[k]) continue;
        const s = segs[k];
        const near = (a, b) => Math.abs(a[0] - b[0]) < eps && Math.abs(a[1] - b[1]) < eps;
        const t = ring[ring.length - 1]; const h = ring[0];
        if (near(t, s[0])) { ring = ring.concat(s.slice(1)); used[k] = true; grew = true; }
        else if (near(t, s[s.length - 1])) { ring = ring.concat(s.slice(0, -1).reverse()); used[k] = true; grew = true; }
        else if (near(h, s[s.length - 1])) { ring = s.slice(0, -1).concat(ring); used[k] = true; grew = true; }
        else if (near(h, s[0])) { ring = s.slice(1).reverse().concat(ring); used[k] = true; grew = true; }
      }
    }
    rings.push(ring);
  }
  return rings;
}

const raw = JSON.parse(fs.readFileSync('src/data/osm/xihu-water-2026-12-12.json', 'utf8'));
const TOL = 2.5; // 米

const lakes = [];
for (const e of raw.elements) {
  const tags = e.tags || {};
  if (e.type === 'relation') {
    const outer = stitch((e.members || []).filter((m) => m.role === 'outer' && m.geometry).map((m) => m.geometry));
    const inner = stitch((e.members || []).filter((m) => m.role === 'inner' && m.geometry).map((m) => m.geometry));
    lakes.push({
      id: e.id, name: tags.name || '', outer: outer.map((r) => r.map(toWorld)), inner: inner.map((r) => r.map(toWorld)),
    });
  } else if (e.type === 'way' && e.geometry) {
    lakes.push({ id: e.id, name: tags.name || '', outer: [e.geometry.map((p) => toWorld([p.lon, p.lat]))], inner: [] });
  }
}

const west = lakes.find((l) => l.name === '西湖');
if (!west) throw new Error('没有找到西湖 relation');

// outer 按面积降序，主环取最大
const outers = west.outer.map((r) => ({ r: openRing(r), a: area(r) })).sort((x, y) => y.a - x.a);
const mainOuter = rdp(outers[0].r, TOL);
const subOuters = outers.slice(1).filter((o) => o.a > 2500).map((o) => ({ world: rdp(o.r, TOL), a: o.a }));

const islands = west.inner
  .map((r) => ({ r: openRing(r), a: area(r) }))
  .filter((i) => i.a > 300)
  .sort((a, b) => b.a - a.a)
  .map((i) => {
    const world = rdp(i.r, TOL);
    return { areaM2: Math.round(i.a), center: centroid(world), centerLonlat: toLL(centroid(world)), world, lonlat: world.map(toLL) };
  });

// 湖周其他水面：面积 0.005–2 km²，中心在实验区范围内
const KEEP = { x0: -2900, x1: 1500, y0: -2100, y1: 2300 };
const others = [];
lakes.forEach((l) => {
  if (l === west) return;
  l.outer.forEach((r) => {
    const a = area(r);
    if (a < 1200 || a > 2e6) return;
    const c = centroid(r);
    if (c[0] < KEEP.x0 || c[0] > KEEP.x1 || c[1] < KEEP.y0 || c[1] > KEEP.y1) return;
    others.push({ name: l.name, a, c, world: rdp(openRing(r), TOL) });
  });
});
others.sort((a, b) => b.a - a.a);

// 补丁：茅家埠水面在 OSM 里没有 natural=water 标注（是有独立 name 的景区水面），
// 而它在西侧是「堤」观感的关键。沿用 2026-12-10 底图提取的那一块。
const patchFile = 'src/data/osm/maojiabu-fallback.json';
if (fs.existsSync(patchFile)) {
  const pf = JSON.parse(fs.readFileSync(patchFile, 'utf8'));
  others.push({ name: '茅家埠', a: pf.areaKm2 * 1e6, c: pf.center, world: pf.world, patch: true });
  others.sort((a, b) => b.a - a.a);
}

const waters = [
  {
    areaKm2: +(area(mainOuter) / 1e6).toFixed(3),
    touchEdge: false,
    center: centroid(mainOuter),
    rawPts: outers[0].r.length,
    polyRatio: +(area(mainOuter) / outers[0].a).toFixed(3),
    world: mainOuter,
    lonlat: mainOuter.map(toLL),
    source: 'osm:relation/2308774 outer#1',
  },
  ...subOuters.map((o, k) => ({
    areaKm2: +(o.a / 1e6).toFixed(3),
    touchEdge: false,
    center: centroid(o.world),
    rawPts: o.world.length,
    polyRatio: 1,
    world: o.world,
    lonlat: o.world.map(toLL),
    source: `osm:relation/2308774 outer#${k + 2}`,
  })),
  ...others.map((o) => ({
    areaKm2: +(o.a / 1e6).toFixed(3),
    touchEdge: false,
    center: o.c,
    rawPts: o.world.length,
    polyRatio: 1,
    world: o.world,
    lonlat: o.world.map(toLL),
    name: o.name,
    source: 'osm:water',
  })),
];

const payload = {
  meta: {
    source: 'OpenStreetMap (Overpass, relation/2308774 + 周边 natural=water)',
    sourceFile: 'src/data/osm/xihu-water-2026-12-12.json',
    snapshot: raw.osm3s?.timestamp_osm_base || '',
    projection: { origin: ORIGIN, mPerDegLat: M_LAT, mPerDegLon: +M_LON.toFixed(3) },
    simplifyToleranceM: TOL,
    attribution: '© OpenStreetMap contributors (ODbL) — 几何真源，非产品底图',
    generatedAt: new Date().toISOString(),
  },
  waters,
  islands,
};

const js = `/* 由 tools/build-geo-osm.mjs 生成，请勿手改。
 * 源：OpenStreetMap relation/2308774（西湖）与周边 natural=water，
 *    快照 ${payload.meta.snapshot}，ODbL。
 * 与 assets/basemap 的栅格底图同源，实测外环与底图水边重合 1–3 m。
 */
export const WATER_OSM = ${JSON.stringify(payload)};
`;
fs.writeFileSync('src/data/geo-water-osm.js', js);

console.log('主环', mainOuter.length, '点', (area(mainOuter) / 1e6).toFixed(3), 'km²', 'raw', outers[0].r.length);
console.log('子 outer', subOuters.length, subOuters.map((o) => (o.a / 1e6).toFixed(3)).join(' '));
console.log('内环/岛', islands.length, '最大', islands.slice(0, 5).map((i) => (i.areaM2 / 1e6).toFixed(3)).join(' '));
console.log('其他水面', others.length, '合计', (others.reduce((n, o) => n + o.a, 0) / 1e6).toFixed(3), 'km²');
others.slice(0, 12).forEach((o) => console.log('   ', (o.a / 1e6).toFixed(3), 'km²', o.c.join(','), o.name || '-'));
console.log('文件', (fs.statSync('src/data/geo-water-osm.js').size / 1024).toFixed(0), 'KB');
