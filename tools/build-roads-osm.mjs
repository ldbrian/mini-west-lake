/**
 * 从 OSM 道路数据生成环湖三路的世界坐标折线（可读格式）。
 * 输出 src/data/roads-osm.js
 *
 * 北山街 / 南山路：OSM 主链 1:1 使用（不再手工给点）。
 * 杨公堤：双向双幅，按 y 每 15 m 分箱取 x 中位数得到轴线。
 */
import fs from 'node:fs';

const ORIGIN = { lon: 120.145, lat: 30.246 };
const M_LAT = 110574;
const M_LON = 111320 * Math.cos((ORIGIN.lat * Math.PI) / 180);
const toW = (p) => [
  +((p.lon - ORIGIN.lon) * M_LON).toFixed(0),
  +(-(p.lat - ORIGIN.lat) * M_LAT).toFixed(0),
];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const plen = (w) => w.reduce((n, p, i) => (i ? n + dist(p, w[i - 1]) : n), 0);

const j = JSON.parse(fs.readFileSync('src/data/osm/xihu-roads-2026-12-12.json', 'utf8'));
const byName = new Map();
j.elements.forEach((e) => {
  const n = e.tags?.name;
  if (!n || !e.geometry) return;
  if (!byName.has(n)) byName.set(n, []);
  byName.get(n).push(e.geometry.map(toW));
});
// 湖滨路（步行街）：另一次查询，用来闭合「断桥—湖滨」这一段
const hubinFile = 'src/data/osm/xihu-hubin-2026-12-12.json';
if (fs.existsSync(hubinFile)) {
  const h = JSON.parse(fs.readFileSync(hubinFile, 'utf8'));
  const segs = h.elements.filter((e) => e.tags?.name === '湖滨路' && e.geometry).map((e) => e.geometry.map(toW));
  if (segs.length) byName.set('湖滨路', segs);
}

function chains(segs, eps = 3) {
  const left = segs.map((s) => s.slice());
  const out = [];
  while (left.length) {
    let ring = left.shift();
    let grew = true;
    while (grew) {
      grew = false;
      let bk = -1; let bd = eps; let bm = 0;
      for (let k = 0; k < left.length; k += 1) {
        const s = left[k];
        const t = ring[ring.length - 1]; const h = ring[0];
        const cand = [[dist(t, s[0]), 1], [dist(t, s[s.length - 1]), 2], [dist(h, s[s.length - 1]), 3], [dist(h, s[0]), 4]];
        for (const [d, m] of cand) if (d < bd) { bd = d; bk = k; bm = m; }
      }
      if (bk >= 0) {
        const s = left.splice(bk, 1)[0];
        if (bm === 1) ring = ring.concat(s.slice(1));
        else if (bm === 2) ring = ring.concat(s.slice(0, -1).reverse());
        else if (bm === 3) ring = s.slice(0, -1).concat(ring);
        else ring = s.slice(1).reverse().concat(ring);
        grew = true;
      }
    }
    const clean = [];
    ring.forEach((p) => { const l = clean[clean.length - 1]; if (!l || dist(p, l) > 0.4) clean.push(p); });
    out.push(clean);
  }
  return out.sort((a, b) => plen(b) - plen(a));
}

/** 按弧长把折线重采样成 n 点 */
function resampleArc(pts, n) {
  const cum = [0];
  for (let i = 1; i < pts.length; i += 1) cum.push(cum[i - 1] + dist(pts[i], pts[i - 1]));
  const total = cum[cum.length - 1] || 1;
  const out = [];
  for (let k = 0; k < n; k += 1) {
    const target = (total * k) / (n - 1);
    let i = 1;
    while (i < cum.length - 1 && cum[i] < target) i += 1;
    const t = (target - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1);
    out.push([
      pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t,
      pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t,
    ]);
  }
  return out;
}

/** 两条同向折线取中点线（双幅路 → 中心线） */
function midPair(a, b, n = 90) {
  const ra = resampleArc(a, n);
  const rb = resampleArc(b, n);
  // 方向对齐：哪一头更近就从哪一头读
  const same = dist(rb[0], ra[0]) + dist(rb[n - 1], ra[n - 1]);
  const rev = dist(rb[n - 1], ra[0]) + dist(rb[0], ra[n - 1]);
  const r2 = rev < same ? rb.slice().reverse() : rb;
  return ra.map((p, i) => [(p[0] + r2[i][0]) / 2, (p[1] + r2[i][1]) / 2]);
}

/**
 * 杨公堤中心线。
 * name=杨公堤 的 27 段拼出来是「北段闭环（双向绕一圈）+ 南段两条反向链」，
 * 直接用分箱中位数会被西侧辅道拉偏 250 m（y≈420–660），跟随过滤又会丢南段。
 * 这里按几何取中点：闭环的对折两半、南段的双向两链。
 */
function centerlineYangongdi(segs) {
  const cs = chains(segs);
  const byLen = cs.map((c) => ({ c, len: plen(c) })).sort((a, b) => b.len - a.len);
  const loop = byLen[0].c;
  // 闭环：找离起点最远的点对折，两半取中点
  let m = 0; let best = 0;
  loop.forEach((p, i) => { const d = dist(p, loop[0]); if (d > best) { best = d; m = i; } });
  const half1 = loop.slice(0, m + 1);
  const half2 = loop.slice(m).reverse();
  const north = midPair(half1, half2, 80);

  // 南段：两条长度接近、端点相反的链
  const rest = byLen.slice(1).map((o) => o.c).filter((c) => plen(c) > 400);
  let south = null;
  if (rest.length >= 2) {
    south = midPair(rest[0], rest[1], 70);
  } else if (rest.length === 1) {
    south = rest[0];
  }

  let pts = north;
  if (south) {
    // 对齐方向：南段应接在北段末端
    const tail = north[north.length - 1];
    const d0 = dist(south[0], tail);
    const d1 = dist(south[south.length - 1], tail);
    const s2 = d1 < d0 ? south.slice().reverse() : south;
    // 接缝若有大跳，先在中间补过渡点
    const gap = dist(north[north.length - 1], s2[0]);
    if (gap > 40) {
      const a = north[north.length - 1]; const b = s2[0];
      const k = Math.ceil(gap / 20);
      for (let i = 1; i < k; i += 1) {
        pts.push([a[0] + ((b[0] - a[0]) * i) / k, a[1] + ((b[1] - a[1]) * i) / k]);
      }
    }
    pts = pts.concat(s2);
  }
  return pts;
}

/** 等距抽稀，并剔除取整后的重复点 */
function thin(pts, step = 15) {
  const out = [pts[0]];
  let acc = 0;
  for (let i = 1; i < pts.length; i += 1) {
    acc += dist(pts[i], pts[i - 1]);
    if (acc >= step || i === pts.length - 1) { out.push(pts[i]); acc = 0; }
  }
  return out.filter((p, i) => i === 0 || dist(p, out[i - 1]) >= 1);
}

const result = {};
byName.forEach((segs, name) => {
  const cs = chains(segs);
  let pts;
  if (name === '杨公堤') pts = centerlineYangongdi(segs);
  else if (name === '湖滨路') pts = cs[0];
  else pts = cs[0];
  result[name] = { pts: thin(pts), raw: cs[0].length, lengthM: Math.round(plen(pts)) };
});

// 只需三条环湖主轴
const keep = ['北山街', '南山路', '杨公堤', '湖滨路'];
const out = {};
keep.forEach((k) => {
  if (!result[k]) throw new Error('缺少道路 ' + k);
  out[k] = result[k];
  console.log(k.padEnd(4), 'pts', String(result[k].pts.length).padStart(3), 'len', result[k].lengthM, 'm');
});

// 湖滨路北端接北山街东端（306 m，沿北山街东段/环城西路，全在陆地上）。
// 南端与南山路 (1066,-248) 只差 12 m，无需处理。
if (out['湖滨路'] && out['北山街']) {
  const bl = out['北山街'].pts[out['北山街'].pts.length - 1];
  const hb = out['湖滨路'].pts;
  const d = dist(bl, hb[0]);
  if (d > 30) {
    const k = Math.ceil(d / 20);
    const head = [];
    for (let i = 1; i < k; i += 1) {
      head.push([
        Math.round(bl[0] + ((hb[0][0] - bl[0]) * i) / k),
        Math.round(bl[1] + ((hb[0][1] - bl[1]) * i) / k),
      ]);
    }
    out['湖滨路'].pts = [...head, ...hb];
    out['湖滨路'].lengthM = Math.round(plen(out['湖滨路'].pts));
    console.log('湖滨路北端桥接', Math.round(d), 'm，补', head.length, '点');
  }
}

const fmt = (pts) => {
  const rows = [];
  for (let i = 0; i < pts.length; i += 4) {
    rows.push('    ' + pts.slice(i, i + 4).map((p) => `[${p[0]}, ${p[1]}]`).join(', ') + ',');
  }
  return rows.join('\n');
};

const js = `/* 由 tools/build-roads-osm.mjs 生成，请勿手改。
 * 源：OpenStreetMap（way[name=北山街/南山路/杨公堤/湖滨路]），快照 2026-12-12，ODbL。
 * 中心线规则：双幅路（双向双车道）取两条车行道中点；杨公堤闭环在最远点切成两半，
 * 两半逐点取中点（midPair），再补过渡点、统一方向；湖滨路北端与北山街东端差 306 m，插值桥接。
 * 端点实测：北山街西端↔杨公堤北端 9 m，南山路北端↔湖滨路南端 12 m。
 */
export const ROADS_OSM = {
${keep.map((k) => `  ${k}: [\n${fmt(out[k].pts)}\n  ],`).join('\n')}
};
`;
fs.writeFileSync('src/data/roads-osm.js', js);
console.log('written', (fs.statSync('src/data/roads-osm.js').size / 1024).toFixed(1), 'KB');
