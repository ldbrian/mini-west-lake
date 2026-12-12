/**
 * 点位自检（Position Check）
 * ------------------------------------------------------------------
 * 标注完跑一遍，确认没有点还落在开阔水面上。判据刻意保守：
 *   在水里 + 离岸 > 120 m + 不在白名单 → 标为「待核对」
 * 阈值取 120 m 是因为桥、堤、石塔这类点位本来就跨水，离岸几十米是正常的；
 * 只有在湖心深处才几乎不可能是对的。最终仍以底图上的实际地物为准。
 *
 * 坐标来源：原始数据（registry / pois）+ src/data/calibration.json 的覆盖表，
 * 与页面渲染用的是同一套解析顺序。
 *
 * 用法：node tools/check-positions.mjs
 * 退出码：有「待核对」点为 1，便于接进脚本链。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const { LANDMARKS } = await import(`file://${ROOT.replace(/\\/g, '/')}/src/data/registry.js`);
const { POIS } = await import(`file://${ROOT.replace(/\\/g, '/')}/src/data/pois.js`);
const { GEO_EXTRACTED: GEO } = await import(`file://${ROOT.replace(/\\/g, '/')}/src/data/geo-extracted.js`);

// 与 geo.js 一致的等距圆柱投影
const ORIGIN = { lon: 120.145, lat: 30.246 };
const M_LAT = 110574;
const M_LON = 111320 * Math.cos((ORIGIN.lat * Math.PI) / 180);
const toWorld = (lon, lat) => [(lon - ORIGIN.lon) * M_LON, -(lat - ORIGIN.lat) * M_LAT];

/** 这些点本来就该在水里，不参与「待核对」判定 */
const IN_WATER_OK = new Set([
  'threePools',      // 三潭印月的三座石塔立于水面
  'huXinTing',       // 湖心亭岛小于栅格分辨率，位置用位形表达
  'place-westlake',  // 「西湖」本身是水域中心点
]);
const WATER_TOLERANCE_M = 120;  // 桥/堤类点位离岸几十米属正常

function readOverrides() {
  const file = path.join(ROOT, 'src', 'data', 'calibration.json');
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) || {};
  } catch {
    return {};
  }
}

function insideRing(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function distToRing(pt, ring) {
  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [ax, ay] = ring[j];
    const [bx, by] = ring[i];
    const dx = bx - ax; const dy = by - ay;
    const len2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((pt[0] - ax) * dx + (pt[1] - ay) * dy) / len2));
    const d = Math.hypot(pt[0] - (ax + t * dx), pt[1] - (ay + t * dy));
    if (d < best) best = d;
  }
  return best;
}

const water = GEO.waters[0].world;   // 主湖
const islands = GEO.islands.map((i) => i.world);
const overrides = readOverrides();

const rows = [];
function check(kind, id, name, orig) {
  const patched = overrides?.[kind]?.[id];
  const cur = patched || orig;
  const pt = toWorld(cur[0], cur[1]);
  const inWater = insideRing(pt, water);
  const inIsland = islands.some((ring) => insideRing(pt, ring));
  rows.push({
    kind, id, name, cur,
    edited: Boolean(patched),
    deltaM: patched ? Math.hypot(...[0, 1].map((k) => toWorld(cur[0], cur[1])[k] - toWorld(orig[0], orig[1])[k])) : 0,
    inWater, inIsland,
    dShore: Math.round(distToRing(pt, water)),
    wet: inWater && !inIsland && !IN_WATER_OK.has(id)
      && distToRing(pt, water) > WATER_TOLERANCE_M,
  });
}

Object.values(LANDMARKS).forEach((lm) => check('landmark', lm.id, lm.name, lm.lonlat));
POIS.forEach((p) => check('poi', p.id, p.name, p.lonlat));

const pad = (text, width) => String(text).padEnd(width);
console.log('类型   名称                 经纬度                       已标  改幅(m)  在水  在岛  到岸线(m)');
console.log('-'.repeat(96));
rows.forEach((r) => {
  console.log(
    pad(r.kind === 'landmark' ? '地标' : 'POI', 6),
    pad(r.name, 20),
    pad(`${r.cur[0].toFixed(5)},${r.cur[1].toFixed(5)}`, 28),
    pad(r.edited ? '✓' : '', 5),
    pad(r.deltaM ? Math.round(r.deltaM) : '—', 8),
    pad(r.inWater ? '是' : '否', 5),
    pad(r.inIsland ? '是' : '否', 5),
    pad(r.dShore, 9),
    r.wet ? '⚠ 待核对' : '',
  );
});

const wet = rows.filter((r) => r.wet);
const edited = rows.filter((r) => r.edited);
console.log('-'.repeat(96));
console.log(`共 ${rows.length} 点 · 已标注 ${edited.length} 个 · 待核对 ${wet.length} 个`);
if (wet.length) {
  console.log(`待处理：${wet.map((r) => `${r.name}（离岸 ${r.dShore} m）`).join('、')}`);
} else {
  console.log('没有点落在开阔水面深处。');
}
process.exit(wet.length ? 1 : 0);
