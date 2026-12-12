/**
 * 树位生成（v0.4.0）
 * ------------------------------------------------------------------
 * 旧版树位是手写的 shoreLine + 抖动，81 棵里有 38 棵落水。现在按底图
 * 提取的真实几何采样，共三类：
 *   1. 湖岸：沿主湖环每 ~120 m 取点，沿局部外法向退到陆地；
 *   2. 堤身：沿苏堤 / 白堤步道每 ~75 m 取点，左右各退到绿带内；
 *   3. 林地：山体林相（canopy）与草坪/公园面（green-extracted）按面积
 *      稀疏撒点，让大片绿地不再是纯色块。
 * 所有点都做 point-in-polygon 复核；落水就沿最近岸点法向推出，再复核。
 * 堤身绿带视为陆地（它本来就是水里的陆地带），不会被误推到岸上。
 *
 * 输出经纬度，交给 registry.js 包成 inst()，渲染器无需改动。
 */
import { GEO_EXTRACTED } from './geo-extracted.js';
import { GREEN_EXTRACTED } from './green-extracted.js';
import { CAUSEWAY_SHAPES } from './causeway-shapes.js';
import { fromWorld } from '../geo.js';

function insideRing(pt, ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

function ringNumbers(d) {
  const nums = (d.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
  const pts = [];
  for (let i = 0; i + 1 < nums.length; i += 2) pts.push([nums[i], nums[i + 1]]);
  if (pts.length > 1) {
    const a = pts[0], b = pts[pts.length - 1];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.1) pts.push([a[0], a[1]]);
  }
  return pts;
}

/** 一条 path 可能含外环 + 洞（草坪面的铺装广场），按 M 拆成多个环 */
function pathRings(d) {
  return (d.split(/M/i).filter((s) => s.trim()) || []).map((s) => ringNumbers(`M${s}`));
}

/** evenodd：在奇数个环内才算面内（外环里、洞外） */
function insideEvenOdd(pt, rings) {
  return rings.reduce((n, r) => n + (insideRing(pt, r) ? 1 : 0), 0) % 2 === 1;
}

function bbox(rings) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  rings.forEach((r) => r.forEach(([x, y]) => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }));
  return [minX, minY, maxX, maxY];
}

function ringLength(pts, closed) {
  let total = 0;
  for (let i = 1; i < pts.length; i += 1) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  if (closed && pts.length > 2) total += Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]);
  return total;
}

/** 按弧长 d 取点，返回位置与前进步方向 */
function atDistance(pts, closed, d) {
  const segs = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < segs; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    if (d <= len) {
      const t = d / len;
      return {
        point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
        tangent: [(b[0] - a[0]) / len, (b[1] - a[1]) / len],
      };
    }
    d -= len;
  }
  const a = pts[pts.length - 2] || pts[0];
  const b = pts[pts.length - 1];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return { point: [b[0], b[1]], tangent: [(b[0] - a[0]) / len, (b[1] - a[1]) / len] };
}

function nearestOnRing(pt, ring) {
  let best = null;
  let bestD = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const ax = ring[j][0], ay = ring[j][1];
    const bx = ring[i][0], by = ring[i][1];
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy || 1;
    let t = ((pt[0] - ax) * dx + (pt[1] - ay) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const q = [ax + dx * t, ay + dy * t];
    const dist = Math.hypot(pt[0] - q[0], pt[1] - q[1]);
    if (dist < bestD) { bestD = dist; best = q; }
  }
  return { point: best, distance: bestD };
}

/** 水体环：全部景区内的水面；岛屿是陆地，不参与 */
const waterRings = GEO_EXTRACTED.waters
  .filter((w) => Math.hypot(w.center[0], w.center[1]) < 2400)
  .sort((a, b) => b.areaKm2 - a.areaKm2)
  .map((w) => w.world);

/** 堤身绿带：水里的陆地带，树落在这里不算落水 */
const causewayRings = CAUSEWAY_SHAPES.map((c) => ({ id: c.id, ring: ringNumbers(c.path) }));

const isLand = (pt) => !waterRings.some((r) => insideRing(pt, r))
  || causewayRings.some((c) => insideRing(pt, c.ring));

/** 落水的点沿最近岸点的局部法向推出去；最多 5 轮 */
function settle(pt, clearance = 12) {
  let out = [pt[0], pt[1]];
  for (let pass = 0; pass < 5 && !isLand(out); pass += 1) {
    let nearest = null;
    let bestD = Infinity;
    waterRings.forEach((ring) => {
      const hit = nearestOnRing(out, ring);
      if (hit.distance < bestD) { bestD = hit.distance; nearest = hit.point; }
    });
    if (!nearest) break;
    const dx = nearest[0] - out[0], dy = nearest[1] - out[1];
    const len = Math.hypot(dx, dy);
    out = len < 0.5 ? [nearest[0], nearest[1]] : [nearest[0] + (dx / len) * clearance, nearest[1] + (dy / len) * clearance];
  }
  return isLand(out) ? out : null;
}

/** 湖岸环的「向外」：两个法向里选一个落在该环外的 */
function outwardNormal(pt, tangent, ring) {
  const n1 = [tangent[1], -tangent[0]];
  const n2 = [-tangent[1], tangent[0]];
  const probe = (n) => !insideRing([pt[0] + n[0] * 3, pt[1] + n[1] * 3], ring);
  if (probe(n1)) return n1;
  if (probe(n2)) return n2;
  // 环的凹处两个探针都可能仍在环内：取离环心更远的一侧
  const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length;
  const cy = ring.reduce((s, p) => s + p[1], 0) / ring.length;
  return Math.hypot(pt[0] + n1[0] * 3 - cx, pt[1] + n1[1] * 3 - cy)
    > Math.hypot(pt[0] + n2[0] * 3 - cx, pt[1] + n2[1] * 3 - cy) ? n1 : n2;
}

let seed = 90311;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};

const positions = [];
const mainRing = waterRings[0];

// 湖岸：主湖环每 120 m 一棵，沿岸法向退 12–20 m，沿切线抖动 ±12 m
if (mainRing) {
  const total = ringLength(mainRing, true);
  for (let d = 60; d < total; d += 120) {
    const { point, tangent } = atDistance(mainRing, true, d);
    const outward = outwardNormal(point, tangent, mainRing);
    const off = 12 + rand() * 8;
    const jitter = (rand() - 0.5) * 24;
    const q = settle([
      point[0] + outward[0] * off + tangent[0] * jitter,
      point[1] + outward[1] * off + tangent[1] * jitter,
    ]);
    if (q) positions.push({ kind: 'shore', at: q });
  }
}

// 堤身：苏堤 / 白堤步道每 75 m 一组，左右各退到绿带；只保留真正落在绿带内的点
CAUSEWAY_SHAPES.forEach((c) => {
  const ring = ringNumbers(c.path);
  const walk = ringNumbers(c.walk);
  const total = ringLength(walk, false);
  const off = Math.max(11, c.halfWidth * 0.6);
  for (let d = 40; d < total; d += 75) {
    const { point, tangent } = atDistance(walk, false, d);
    const normal = [tangent[1], -tangent[0]];
    [-1, 1].forEach((side) => {
      const jitter = (rand() - 0.5) * 3;
      const q = [
        point[0] + normal[0] * (off + jitter) * side,
        point[1] + normal[1] * (off + jitter) * side,
      ];
      if (insideRing(q, ring) && isLand(q)) positions.push({ kind: c.id, at: q });
    });
  }
});

// 林地：山体林相 + 草坪/公园面，按面积稀疏撒点。
// 目标不是还原底图的逐棵树，而是让大片绿色不再是纯色块——平均几百米一棵。
const islandRings = GEO_EXTRACTED.islands.map((isl) => isl.world);
const groveAreas = [];

GEO_EXTRACTED.canopy.forEach((c) => {
  // 骨架里同样剔掉了岛上的林相环，这里保持一致
  if (islandRings.some((ring) => insideRing(c.center, ring))) return;
  groveAreas.push({ rings: [c.world], areaM2: c.areaKm2 * 1e6 });
});
GREEN_EXTRACTED.patches.forEach(([areaM2, d]) => {
  const rings = pathRings(d);
  if (rings.length) groveAreas.push({ rings, areaM2 });
});

/** 与已布树保持距离，避免压在湖岸/堤树或彼此身上 */
function farEnough(pt, minDist = 45) {
  return positions.every((p) => Math.hypot(p.at[0] - pt[0], p.at[1] - pt[1]) >= minDist);
}

groveAreas.forEach(({ rings, areaM2 }) => {
  const target = Math.max(1, Math.min(250, Math.round(areaM2 / 60000)));
  const [minX, minY, maxX, maxY] = bbox(rings);
  let placed = 0;
  for (let attempt = 0; attempt < target * 40 && placed < target; attempt += 1) {
    const q = [minX + rand() * (maxX - minX), minY + rand() * (maxY - minY)];
    if (!insideEvenOdd(q, rings) || !isLand(q) || !farEnough(q)) continue;
    positions.push({ kind: 'grove', at: q });
    placed += 1;
  }
});

/** 供 registry.js 使用的树位（经纬度） */
export const TREE_PLACEMENTS = positions.map((p, i) => {
  const ll = fromWorld(p.at[0], p.at[1]);
  const willow = p.kind === 'baidi' || (p.kind === 'shore' && i % 11 === 0);
  return {
    uid: `tree-${p.kind}-${i}`,
    at: [+ll.lon.toFixed(6), +ll.lat.toFixed(6)],
    assetId: willow ? 'tree-willow' : 'tree-deciduous',
    px: p.kind === 'shore' ? 14 + rand() * 8 : 15 + rand() * 5,
    // L2 只露 1/4，避免整圈树带变成锯齿；L3/L4 全部出现
    minScale: i % 4 === 0 ? 0.16 : 0.5,
    kind: p.kind,
  };
});
