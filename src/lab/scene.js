/**
 * 实验区场景数据
 * ------------------------------------------------------------------
 * 直接复用正式版的底图提取几何（geo-extracted.json），不新建一套坐标。
 * 只做两件事：
 *   1. 按三潭印月/湖心亭/阮公墩的真实岛环做 2.5D 挤出所需的层次几何
 *   2. 用确定性采样在岛面、堤身、岸边生成树位与建筑位
 *
 * 关键约束：所有位置来自真实经纬度投影或真实岛环；卡通化只发生在"视觉
 * 表现层"（抬升、明暗、造型），不改变任何地理坐标与相对距离。
 */
import { GEO_EXTRACTED as GEO } from '../data/geo-extracted.js';
import { WATER_OSM } from '../data/geo-water-osm.js';
import { CAUSEWAY_SHAPES } from '../data/causeway-shapes.js';
import { SKELETON } from '../data/skeleton.js';
import { lonlat, smoothPoints } from '../geo.js';
import { ANCHORS, RELIEF, BAIDI, SUDI, ROADS, EXTRA_BRIDGES, LANDMARK_SLOTS, LANDMARKS, PINGHU, HUAGANG, LIULANG } from './config.js';
import { rng, TREE_SPRITES, BUILDING_SPRITES } from './sprites.js';

/**
 * 水面与岛屿几何：改用 OSM 真值（tools/build-geo-osm.mjs 生成）。
 * 旧版由底图水色掩膜提取，西侧把曲院风荷/郭庄的绿地误判为水、环内还有
 * 一块 0.27 km² 的伪造「岛」；OSM 外环与底图水边重合 1–3 m，岛屿是真内环。
 */
const WATER = WATER_OSM;

/**
 * 可视化校准的覆盖层（世界坐标）。
 * 由 calib.html 写入 src/data/lab-overrides.json，lab.html 启动时读入。
 * 只影响实验页：正式地图的骨架/提取数据一行不动。
 *   roads        { [id]: { points: [[x, y], …] } }  直接给定控制点，拒绝贴岸派生
 *   placeholders { [id]: { x, y } }                地标锚点微调
 *   pois         自定义点位（灰框 + 标签）
 */
let overrides = { version: 1, roads: {}, placeholders: {}, pois: [] };

export function setSceneOverrides(next) {
  const safe = next && typeof next === 'object' ? next : {};
  overrides = {
    version: 1,
    roads: safe.roads && typeof safe.roads === 'object' ? safe.roads : {},
    placeholders: safe.placeholders && typeof safe.placeholders === 'object' ? safe.placeholders : {},
    pois: Array.isArray(safe.pois) ? safe.pois : [],
  };
  cached = null;
}

export function getSceneOverrides() {
  return overrides;
}

/** 改了覆盖表 / 需要按新几何重建时调用 */
export function invalidateScene() {
  cached = null;
}


/** 多边形有向面积（世界坐标） */
function signedArea(ring) {
  let a = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

/** 点是否在环内 */
function inRing(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > pt[1]) !== (yj > pt[1]) &&
        pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** 环的质心（用于裙边法向判定） */
function centroid(ring) {
  let cx = 0; let cy = 0;
  ring.forEach(([x, y]) => { cx += x; cy += y; });
  return [cx / ring.length, cy / ring.length];
}

const r1 = (v) => Math.round(v * 10) / 10;
const pathOf = (pts, close = true) => {
  const d = pts.map((p, i) => `${i ? 'L' : 'M'} ${r1(p[0])} ${r1(p[1])}`).join(' ');
  return close ? `${d} Z` : d;
};

/** 闭合环上距给定点最近的点 */
function nearestOnRing(pt, ring) {
  let best = null;
  let bestD = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [x1, y1] = ring[j];
    const [x2, y2] = ring[i];
    const vx = x2 - x1; const vy = y2 - y1;
    const len2 = vx * vx + vy * vy || 1;
    const t = Math.max(0, Math.min(1, ((pt[0] - x1) * vx + (pt[1] - y1) * vy) / len2));
    const q = [x1 + t * vx, y1 + t * vy];
    const d = Math.hypot(pt[0] - q[0], pt[1] - q[1]);
    if (d < bestD) { bestD = d; best = q; }
  }
  return { point: best, distance: bestD };
}

/** 点到闭合环的最短距离 */
function distToRing(pt, ring) {
  return nearestOnRing(pt, ring).distance;
}

/** 点到折线的最短距离（道路净空用） */
function distToPolyline(pt, pts) {
  if (!pts || pts.length < 2) return Infinity;
  let best = Infinity;
  for (let i = 1; i < pts.length; i += 1) {
    best = Math.min(best, distToRing(pt, [pts[i - 1], pts[i]]));
  }
  return best;
}

/** 从 SVG d（只有 M/L）取折线点 */
function pathPoints(d) {
  const nums = d.match(/-?\d+(?:\.\d+)?/g) || [];
  const pts = [];
  for (let i = 0; i + 1 < nums.length; i += 2) pts.push([Number(nums[i]), Number(nums[i + 1])]);
  return pts;
}

/** 把道路各点移到离最近岸线 offset 米处（朝岸点方向进退） */
function snapToShore(pts, ring, offset) {
  return pts.map(([x, y]) => {
    const near = nearestOnRing([x, y], ring);
    const dx = near.point[0] - x;
    const dy = near.point[1] - y;
    const d = Math.hypot(dx, dy);
    if (d < 1e-6) return [x, y];
    const k = (d - offset) / d;
    return [x + dx * k, y + dy * k];
  });
}

/**
 * 平滑后仍落水的点推回陆地（提取岸线有内凹噪声）。
 * 旧实现沿「离心」方向每次推 6 m 迭代最多 40 次：宽水面上相邻点被推向不同方向，
 * 会画出「几」字折返。现在改为「一步推到最近岸点外侧」，距离与方向都由岸线决定，
 * 相邻点不会各推各的。
 */
function nudgeOutOfWater(pts, ring, center) {
  return pts.map((p) => {
    if (!inRing(p, ring)) return p;
    const near = nearestOnRing(p, ring);
    let dx = p[0] - near.point[0];
    let dy = p[1] - near.point[1];
    let l = Math.hypot(dx, dy);
    if (l < 0.5) {
      dx = p[0] - center[0];
      dy = p[1] - center[1];
      l = Math.hypot(dx, dy) || 1;
    }
    // p 在水里 → (p - near) 指向水内，取反得到岸外方向
    return [near.point[0] - (dx / l) * 6, near.point[1] - (dy / l) * 6];
  });
}

/** 路中线离水边至少留出半个路宽，避免路面压进水里（同样一步到位，不迭代外推） */
function clearShoreEdge(pts, ring, center, minEdge) {
  return pts.map((p) => {
    const near = nearestOnRing(p, ring);
    const inside = inRing(p, ring);
    if (!inside && near.distance >= minEdge) return p;
    let dx = p[0] - near.point[0];
    let dy = p[1] - near.point[1];
    let l = Math.hypot(dx, dy);
    if (l < 0.5) {
      dx = p[0] - center[0];
      dy = p[1] - center[1];
      l = Math.hypot(dx, dy) || 1;
    }
    if (inside) {
      // 在水里：沿「岸 → 点」的反方向退到岸内 minEdge
      return [near.point[0] + (dx / l) * minEdge, near.point[1] + (dy / l) * minEdge];
    }
    // 在岸外但太贴边：沿「岸 → 点」方向推到 minEdge
    const need = minEdge - near.distance;
    return [p[0] + (dx / l) * need, p[1] + (dy / l) * need];
  });
}

/** 等距重采样：弯道更顺，标签定位也稳定 */
/**
 * 等弧长重采样。
 * 旧实现按固定步长推进、再用「末点补一个」收尾，会留下 1 m 级的重复点；
 * 相邻点几乎重合时切向方向会来回翻 90°，画到路面上就是钩子/锯齿。
 * 这里改成等分成 n 段（末点精确落在终点），并先剔除重合点。
 */
function resamplePolyline(pts, step) {
  if (!pts || pts.length < 2) return pts ? pts.map((p) => [p[0], p[1]]) : [];
  const src = [pts[0]];
  for (let i = 1; i < pts.length; i += 1) {
    const a = src[src.length - 1];
    if (Math.hypot(pts[i][0] - a[0], pts[i][1] - a[1]) > 0.4) src.push(pts[i]);
  }
  if (src.length < 2) return src;
  const cum = measurePolyline(src);
  const total = cum[cum.length - 1];
  if (!(total > 0)) return src;
  const n = Math.max(1, Math.round(total / step));
  const out = [];
  for (let i = 0; i <= n; i += 1) out.push(pointAtArc(src, cum, (total * i) / n).p);
  return out;
}

/**
 * 「把一条手给的控制点做成最终可见路面」：平滑 → 重采样 → 推离水面 → 路缘净空。
 * 导出给 calib.html 用，保证拖动时的预览线 == 重建后的最终线（所见即所得）。
 */
export function refineRoad(points, minEdge = 16) {
  const ring = WATER.waters[0].world;
  const c = centroid(ring);
  let pts = smoothPoints(points.map((p) => [p[0], p[1]]), false, 0.5, 8);
  pts = resamplePolyline(pts, 16);
  pts = nudgeOutOfWater(pts, ring, c);
  pts = clearShoreEdge(pts, ring, c, minEdge);
  // 重采样会重新落点，必须再收一次边，否则会有几个点把路面压进水里
  pts = resamplePolyline(pts, 16);
  pts = nudgeOutOfWater(pts, ring, c);
  pts = clearShoreEdge(pts, ring, c, minEdge);
  return pts;
}

export function getWaterRing() {
  return WATER.waters[0].world;
}

/**
 * 把派生出来的线形接到路网另一端（如北山街西端 → 杨公堤北口）。
 * 用末两点带出切向，让新段平滑过渡，而不是硬折一个角。
 */
function appendTail(pts, tail) {
  if (!tail || !tail.length || pts.length < 3) return pts;
  const head = pts.slice(0, -2);
  const chain = [pts[pts.length - 2], pts[pts.length - 1], ...tail.map((p) => [p[0], p[1]])];
  return head.concat(smoothPoints(chain, false, 0.5, 8));
}

/**
 * 环湖三条主干道：北山街 / 南山路 / 杨公堤。
 * 线形从骨架控制点出发，贴真实湖岸（或按堤路整体西移），再平滑重采样；
 * 树位净空也改用这一套几何。宽度单位是世界米。
 */
function buildRoads(waterRing) {
  const src = new Map(SKELETON.roads.map((r) => [r.id, r]));
  const c = centroid(waterRing);
  return ROADS.map((spec) => {
    const sk = src.get(spec.id);
    // 湖滨路在骨架里没有条目，直接来自 OSM 折线
    if (!sk && !spec.points) return null;
    const ov = overrides.roads[spec.id]?.points;
    let pts = sk ? pathPoints(sk.path) : [];
    let calibrated = false;
    if (Array.isArray(ov) && ov.length >= 2) {
      // 校准过的线形：按人给的点走，但只保留「不压水」这一条硬约束，
      // 不再贴岸派生——否则人手拖出来的形状会被贴岸改掉。
      calibrated = true;
      pts = refineRoad(ov, Math.max(12, spec.width / 2 + 2));
    } else if (spec.points) {
      pts = smoothPoints(spec.points.map((p) => [p[0], p[1]]), false, 0.5, 8);
    } else if (spec.shift) {
      pts = pts.map(([x, y]) => [x + spec.shift[0], y + spec.shift[1]]);
    } else {
      pts = snapToShore(pts, waterRing, spec.offset);
      pts = smoothPoints(pts, false, 0.5, 4);
    }
    if (!calibrated) {
      if (spec.raw) {
        // raw：按给定折线原样走（孤山路连接段贴岸，修正会把它推离水边、与桥脱开）
        pts = resamplePolyline(pts, 16);
      } else if (spec.levee) {
        // 堤路（杨公堤）：OSM 中心线就在堤中间，两侧都是水。
        // 净空会把整条路推到一侧岸上，所以只做重采样，不做推离。
        pts = resamplePolyline(pts, 16);
      } else {
        // 岸线路径：OSM 已是真实中心线，净空只做「路面边缘不落水」的低限，
        // 不再像旧版那样一律推 16 m（那会把贴岸的路推离岸）
        const minEdge = spec.minEdge ?? Math.max(10, spec.width / 2 + 5);
        pts = nudgeOutOfWater(pts, waterRing, c);
        pts = resamplePolyline(pts, 16);
        pts = nudgeOutOfWater(pts, waterRing, c);
        pts = clearShoreEdge(pts, waterRing, c, minEdge);
        pts = appendTail(pts, spec.tail);
        pts = resamplePolyline(pts, 16);
        pts = nudgeOutOfWater(pts, waterRing, c);
        pts = clearShoreEdge(pts, waterRing, c, minEdge);
      }
    }
    const waterHits = pts.reduce((n, p) => n + (inRing(p, waterRing) ? 1 : 0), 0);
    const cum = measurePolyline(pts);
    const total = cum[cum.length - 1];
    const lp = pointAtArc(pts, cum, total * (spec.labelAt ?? 0.55));
    const ox = lp.p[0] - c[0];
    const oy = lp.p[1] - c[1];
    const ol = Math.hypot(ox, oy) || 1;
    let angle = (Math.atan2(lp.dir[1], lp.dir[0]) * 180) / Math.PI;
    if (angle > 90) angle -= 180;
    if (angle < -90) angle += 180;
    return {
      id: spec.id, name: spec.name, pts,
      path: pathOf(pts, false),
      width: spec.width, casing: spec.casing, levee: !!spec.levee,
      // noCars：这条路不进车辆路网（孤山路连接段是死胡同）；noLabel：不画道路名
      noCars: !!spec.noCars, noLabel: !!spec.noLabel,
      lengthM: total, calibrated, waterHits,
      label: {
        x: r1(lp.p[0] + (ox / ol) * 16),
        y: r1(lp.p[1] + (oy / ol) * 16),
        angle: Math.round(angle * 10) / 10,
      },
    };
  }).filter(Boolean);
}

/**
 * 生成 2.5D 立体的几何层：
 *   top    顶面（原地轮廓）
 *   skirts 朝观察者的裙边（南向边挤出 lift），带明/暗面
 *   shadow 顶面平移后的投影轮廓
 *   tiers  岛面台地（逐层内缩 + 抬升），制造"堆土成岛"的起伏
 */
function extrudeRing(world, lift, opts = {}) {
  const ring = opts.smooth === false
    ? world.map((p) => [p[0], p[1]])
    : smoothPoints(world, true, 0.55, 6);
  const c = centroid(ring);
  const ccw = signedArea(ring) > 0;
  const skirts = [];
  for (let i = 0; i < ring.length; i += 1) {
    const p1 = ring[i];
    const p2 = ring[(i + 1) % ring.length];
    const dx = p2[0] - p1[0];
    const dy = p2[1] - p1[1];
    // 外法线：CCW 取 (dy,-dx)，CW 取 (-dy,dx)
    const nx = ccw ? dy : -dy;
    const ny = ccw ? -dx : dx;
    // 只画朝向观察者（屏幕下方，y 正方向）的边
    if (ny <= 0) continue;
    // 明面偏西（法线 x<0 受左上光），暗面偏东
    const lit = nx < 0;
    skirts.push({
      lit,
      d: pathOf([p1, p2, [p2[0], p2[1] + lift], [p1[0], p1[1] + lift]]),
    });
  }
  const shadow = ring.map(([x, y]) => [x + RELIEF.shadowDx, y + RELIEF.shadowDy]);
  const tiers = [];
  if (opts.tiers) {
    let cur = ring;
    for (let t = 0; t < opts.tiers; t += 1) {
      const k = 0.74 - t * 0.19;
      cur = cur.map(([x, y]) => [c[0] + (x - c[0]) * k, c[1] + (y - c[1]) * k]);
      tiers.push({
        d: pathOf(cur),
        dy: -(t + 1) * (opts.tierStep || 9),
        tone: t,
      });
    }
  }
  return {
    ring, centroid: c,
    top: pathOf(ring),
    skirtLight: pathOfMulti(skirts.filter((s) => s.lit).map((s) => s.d)),
    skirtDark: pathOfMulti(skirts.filter((s) => !s.lit).map((s) => s.d)),
    shadow: pathOf(shadow),
    tiers,
  };
}

/** 把多个多边形 path 合并成一个 d（少节点） */
function pathOfMulti(list) {
  return list.join(' ');
}

/** 在环内做网格抖动采样，避开边界与指定禁区 */
function scatterInRing(ring, { step, seed, minEdge, exclude = [], kinds, weights }) {
  const r = rng(seed);
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  const minX = Math.min(...xs); const maxX = Math.max(...xs);
  const minY = Math.min(...ys); const maxY = Math.max(...ys);
  const out = [];
  const names = Array.isArray(kinds) ? kinds : Object.keys(kinds);
  for (let y = minY + step / 2; y < maxY; y += step) {
    for (let x = minX + step / 2; x < maxX; x += step) {
      const px = x + (r() - 0.5) * step * 0.8;
      const py = y + (r() - 0.5) * step * 0.8;
      if (!inRing([px, py], ring)) continue;
      // 距边缘太近不种（避免树冠悬空在岸壁外）
      let nearEdge = false;
      for (let i = 0; i < ring.length; i += 1) {
        const [x1, y1] = ring[i];
        const [x2, y2] = ring[(i + 1) % ring.length];
        const vx = x2 - x1; const vy = y2 - y1;
        const len2 = vx * vx + vy * vy || 1;
        const t = Math.max(0, Math.min(1, ((px - x1) * vx + (py - y1) * vy) / len2));
        if (Math.hypot(px - (x1 + t * vx), py - (y1 + t * vy)) < minEdge) { nearEdge = true; break; }
      }
      if (nearEdge) continue;
      if (exclude.some((e) => Math.hypot(px - e[0], py - e[1]) < e[2])) continue;
      // 朝向 / 大小 / 旋转自然差异
      const pick = r();
      const total = names.reduce((sum, n) => sum + (weights?.[n] ?? 1), 0);
      let acc = 0; let kind = names[names.length - 1];
      for (const n of names) { acc += (weights?.[n] ?? 1) / total; if (pick <= acc) { kind = n; break; } }
      out.push({
        x: r1(px), y: r1(py), kind,
        scale: 0.62 + r() * 0.42,
        rot: (r() - 0.5) * 14,
        tone: r(),
        seed: Math.floor(r() * 1e8),
      });
    }
  }
  return out;
}

/** 沿堤轴两侧生成树位（柳树为主） */
function scatterAlongLine(world, { step, offset, seed, kinds, weights }) {
  const r = rng(seed);
  const pts = smoothPoints(world, false, 0.5, 8);
  const out = [];
  let carry = 0;
  for (let i = 1; i < pts.length; i += 1) {
    const [x1, y1] = pts[i - 1];
    const [x2, y2] = pts[i];
    const dx = x2 - x1; const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len; const ny = dx / len;
    carry += len;
    while (carry >= step) {
      carry -= step;
      const side = r() > 0.5 ? 1 : -1;
      const off = offset * (0.85 + r() * 0.3) * side;
      const pick = r();
      const total = kinds.reduce((sum, n) => sum + (weights?.[n] ?? 1), 0);
      let acc = 0; let kind = kinds[kinds.length - 1];
      for (const n of kinds) { acc += (weights?.[n] ?? 1) / total; if (pick <= acc) { kind = n; break; } }
      out.push({
        x: r1(x2 + nx * off), y: r1(y2 + ny * off), kind,
        scale: 0.8 + r() * 0.4, rot: (r() - 0.5) * 10,
        tone: r(), seed: Math.floor(r() * 1e8),
      });
    }
  }
  return out;
}

/** 折线累计弧长 */
function measurePolyline(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i += 1) {
    cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  return cum;
}

/** 弧长 s 处的点与单位切向（沿折线前进方向） */
function pointAtArc(pts, cum, s) {
  const total = cum[cum.length - 1];
  const t = Math.max(0, Math.min(total, s));
  let i = 1;
  while (i < pts.length - 1 && cum[i] < t) i += 1;
  const seg = cum[i] - cum[i - 1] || 1;
  const f = (t - cum[i - 1]) / seg;
  const p = [
    pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f,
    pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f,
  ];
  const dx = pts[i][0] - pts[i - 1][0];
  const dy = pts[i][1] - pts[i - 1][1];
  const len = Math.hypot(dx, dy) || 1;
  return { p, dir: [dx / len, dy / len] };
}

/** 截取折线 [s0, s1] 段（用于桥下开口） */
function sliceArc(pts, cum, s0, s1) {
  const out = [pointAtArc(pts, cum, s0).p];
  for (let i = 0; i < pts.length; i += 1) {
    if (cum[i] > s0 && cum[i] < s1) out.push(pts[i]);
  }
  out.push(pointAtArc(pts, cum, s1).p);
  return out;
}

/** 从 SVG path 的 d 里取折线点（CAUSEWAY_SHAPES 只有 M/L） */
function parsePathPoints(d) {
  const nums = d.match(/-?\d+(\.\d+)?/g) || [];
  const pts = [];
  for (let i = 0; i + 1 < nums.length; i += 2) pts.push([Number(nums[i]), Number(nums[i + 1])]);
  return pts;
}

/**
 * 以中心线生成堤带（闭合多边形）。
 * halfWidth 可以是常量，也可以是逐点半宽数组——堤头收窄时用后者。
 * 每个顶点取前后点切向的法线，左右各偏对应半宽；两侧首尾相接。
 */
function ribbonRing(pts, halfWidth) {
  const left = [];
  const right = [];
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const hw = Array.isArray(halfWidth) ? halfWidth[i] : halfWidth;
    left.push([pts[i][0] + nx * hw, pts[i][1] + ny * hw]);
    right.push([pts[i][0] - nx * hw, pts[i][1] - ny * hw]);
  }
  return [...left, ...right.reverse()];
}

/** 平滑过渡：s 离桥头越近，半宽越接近桥台外半宽 */
const smoothT = (t) => {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
};

/**
 * 逐点半宽：离任一桥头 taperM 米内，从 halfWidth 平滑收到 endHalfWidth。
 * endHeads 是该段两端的 { s, endHalfWidth }。
 */
function taperedHalves(cum, halfWidth, endHeads) {
  return cum.map((s, i) => {
    let hw = halfWidth;
    endHeads.forEach((h) => {
      if (!h) return;
      const d = Math.abs(s - h.s);
      if (d < BAIDI.taperM) {
        hw = Math.min(hw, h.endHalfWidth +
          (halfWidth - h.endHalfWidth) * smoothT(d / BAIDI.taperM));
      } else if (i === 0 || i === cum.length - 1) {
        hw = Math.min(hw, h.endHalfWidth);
      }
    });
    return hw;
  });
}

/** 目标世界点最近的中心线弧长（1 m 采样，够用且确定性） */
function nearestArc(pts, cum, target) {
  let bestS = 0;
  let bestD = Infinity;
  const total = cum[cum.length - 1];
  for (let s = 0; s <= total; s += 1) {
    const p = pointAtArc(pts, cum, s).p;
    const d = Math.hypot(p[0] - target[0], p[1] - target[1]);
    if (d < bestD) { bestD = d; bestS = s; }
  }
  return bestS;
}

/**
 * 白堤上的「一柳一桃」：
 *   柳树靠两侧水边（离中线约 28 m），桃树在柳树内侧间插（约 13–18 m）。
 *   两岸各自一条节奏，间距 10–21 m 抖动，约 10% 留空；不排两条整齐队列。
 *   尺寸不在这里缩小：D 模式仍用全局 TREE_UNIT_M × scale_ref，C 模式用 38 m 基准。
 */
function scatterBaidiTrees(pts, cum, s0, s1, { step, halfWidth, roadWidth = 12, seed }) {
  const r = rng(seed);
  const out = [];
  const kinds = ['willow', 'peach'];
  [-1, 1].forEach((side) => {
    let s = s0 + 4 + r() * step;
    let n = Math.floor(r() * 2);
    while (s < s1) {
      if (r() < 0.1) { s += step * (0.8 + r() * 0.8); continue; } // 偶尔留空
      const { p, dir } = pointAtArc(pts, cum, s);
      const nx = -dir[1] * side;
      const ny = dir[0] * side;
      const kind = kinds[n % 2];
      const minOff = roadWidth / 2 + 4;
      const rawOff = kind === 'willow'
        ? halfWidth - 3.5 - r() * 3
        : halfWidth * 0.38 + r() * 5;
      const off = Math.max(minOff, Math.min(halfWidth - 3, rawOff));
      out.push({
        x: r1(p[0] + nx * off), y: r1(p[1] + ny * off), kind,
        // C 模式没有桃树程序化素材，用阔叶树兜底；D 模式按 kind 换 v1 桃树
        ...(kind === 'peach' ? { sprite: 'broadleaf' } : {}),
        // 堤顶面就在世界轮廓上，锚点不再上抬（否则会从水边跑到堤心）
        baseLift: 0, rot: 0,
        tone: r(), seed: Math.floor(r() * 1e8),
      });
      n += 1;
      s += step * (0.7 + r() * 0.8);
    }
  });
  return out;
}

/**
 * 环带挤出：外环 + 内环（湖岸）组成一圈陆地，四个侧面共用 4.8 m 厚度。
 * 内环以相反方向写入 path，渲染时用 evenodd 保证水面不被盖住。
 */
function extrudeBand(outer, inner, lift) {
  const c = centroid(outer);
  const sides = [];
  const collect = (ring, inward) => {
    const ccw = signedArea(ring) > 0;
    for (let i = 0; i < ring.length; i += 1) {
      const p1 = ring[i];
      const p2 = ring[(i + 1) % ring.length];
      const dx = p2[0] - p1[0]; const dy = p2[1] - p1[1];
      let nx = ccw ? dy : -dy;
      let ny = ccw ? -dx : dx;
      if (inward) { nx = -nx; ny = -ny; }
      if (ny <= 0) continue;
      sides.push({
        lit: nx < 0,
        d: pathOf([p1, p2, [p2[0], p2[1] + lift], [p1[0], p1[1] + lift]]),
      });
    }
  };
  // 台地外缘落在陆地内部，不需要裙边；只有水岸（inner）才有 4.8 m 落差。
  // 给外环也生成裙边会在深凹湾的跨湾弦上画出一条横穿草地的棕色土墙。
  collect(inner, true);
  const shifted = (pts) => pts.map(([x, y]) => [x + RELIEF.shadowDx, y + RELIEF.shadowDy]);
  return {
    ring: outer, inner, centroid: c, lift,
    top: `${pathOf(outer)} ${pathOf([...inner].reverse())}`,
    shadow: `${pathOf(shifted(outer))} ${pathOf([...inner].reverse().map(([x, y]) => [x + RELIEF.shadowDx, y + RELIEF.shadowDy]))}`,
    skirtLight: pathOfMulti(sides.filter((s) => s.lit).map((s) => s.d)),
    skirtDark: pathOfMulti(sides.filter((s) => !s.lit).map((s) => s.d)),
  };
}

/** 地标预留位：坐标仍取 OSM/权威锚点，落在水面或贴岸时外推 14 m 上岸 */
function buildPlaceholders() {
  const water = WATER.waters[0].world;
  const list = LANDMARK_SLOTS.map((slot) => {
    const raw = lonlat(...slot.lonlat);
    const near = nearestOnRing(raw, water);
    let x = raw[0]; let y = raw[1];
    let adjusted = false;
    const onWater = inRing(raw, water);
    // 只把「贴岸」的点推 14 m 上岸；文保碑/POI 离提取岸线太远时保留原坐标，
    // 避免把地标挪到几百米外（底图提取在北岸/local bay 有已知缺口）。
    if ((onWater || near.distance < 12) && near.distance <= 40) {
      const dx = near.point[0] - raw[0]; const dy = near.point[1] - raw[1];
      const len = Math.hypot(dx, dy) || 1;
      x = near.point[0] + (dx / len) * 14;
      y = near.point[1] + (dy / len) * 14;
      adjusted = true;
    }
    const ov = overrides.placeholders[slot.id];
    if (ov && Number.isFinite(ov.x) && Number.isFinite(ov.y)) {
      x = ov.x; y = ov.y;
    }
    return {
      ...slot, x: r1(x), y: r1(y),
      raw: [r1(raw[0]), r1(raw[1])], adjusted, onWater,
      shoreDistM: +near.distance.toFixed(1),
      radius: Math.max(slot.w, slot.h) / 2 + 14,
      exclude: [x, y, Math.max(slot.w, slot.h) / 2 + 14],
    };
  });
  // 自定义点位：与地标同一种灰框表达，方便先占位再出素材
  overrides.pois.forEach((p) => {
    const w = Number.isFinite(p.w) ? p.w : 60;
    const h = Number.isFinite(p.h) ? p.h : 48;
    list.push({
      id: p.id, name: p.name || '未命名点位', kind: p.kind || 'poi',
      lonlat: null, x: r1(p.x), y: r1(p.y), w, h,
      raw: [r1(p.x), r1(p.y)], adjusted: false,
      onWater: inRing([p.x, p.y], water),
      shoreDistM: +distToRing([p.x, p.y], water).toFixed(1),
      radius: Math.max(w, h) / 2 + 14,
      exclude: [p.x, p.y, Math.max(w, h) / 2 + 14],
      custom: true,
    });
  });
  return list;
}

/** 沿环采样：返回点与前进方向，y 正方向朝观察者 */
function sampleRing(ring, step) {
  const pts = [...ring, ring[0]];
  const cum = measurePolyline(pts);
  const total = cum[cum.length - 1];
  const out = [];
  for (let s = step / 2; s < total; s += step) out.push(pointAtArc(pts, cum, s));
  return out;
}

/** 全湖岸带与六分区植被。道路/桥台/地标框都作为净空约束。 */
function buildShore(placeholders, bridgeEnds, waterRing, roadLines = [], renderRing = null) {
  // 岸带内环必须和渲染水面用同一条平滑曲线：否则 evenodd 挖洞与水面路径
  // 差几米，裁剪后露出的底色就是岸边那条断续的色块台阶。
  const inner = renderRing || smoothPoints(waterRing, true, 0.35, 4);
  // 净空要覆盖**全部**水面。旧版只查主湖，西岸金沙港/茅家埠那 46 条小水面
  // 没参与检查，垂柳/乔木就长进了池塘中央（近景可见树干泡在水里）。
  const waterRings = WATER.waters.map((w) => w.world);
  const waterClear = (pt, minWater = 0) => waterRings.some((r) =>
    inRing(pt, r) || distToRing(pt, r) < minWater);
  const c = centroid(inner);
  /*
   * 台地外缘不能直接「质心径向外扩」：西岸金沙港/茅家埠是深凹湾，
   * 径向线在凹口两侧翻折，外环会整段穿回湖面——evenodd 顶面把水填成草地
   * （绿地压在水上、船像在草坪上开），水里还会多出一圈假裙边（土墙横在水渠上）。
   * 改成「按角度取岸线最大半径再外扩」：外环对质心是星形的，永远不会穿过内环。
   */
  const outer = (() => {
    const bins = 720;
    const d = 24;
    const maxR = new Array(bins).fill(0);
    inner.forEach((p) => {
      const dx = p[0] - c[0]; const dy = p[1] - c[1];
      const b = Math.floor(((Math.atan2(dy, dx) + Math.PI) / (Math.PI * 2)) * bins) % bins;
      maxR[b] = Math.max(maxR[b], Math.hypot(dx, dy));
    });
    // 空箱（这一束射线没落到岸点）先借左右邻居，再做 1-2-1 平滑去掉台阶
    for (let i = 0; i < bins; i += 1) {
      if (!maxR[i]) {
        let k = 1;
        while (k < bins && !maxR[(i + k) % bins] && !maxR[(i - k + bins) % bins]) k += 1;
        maxR[i] = maxR[(i + k) % bins] || maxR[(i - k + bins) % bins] || 0;
      }
    }
    const sm = maxR.map((v, i) =>
      Math.max(v, (maxR[(i + bins - 1) % bins] + v * 2 + maxR[(i + 1) % bins]) / 4));
    return sm.map((r, i) => {
      const a = ((i + 0.5) / bins) * Math.PI * 2 - Math.PI;
      return [c[0] + Math.cos(a) * (r + d), c[1] + Math.sin(a) * (r + d)];
    });
  })();
  const band = extrudeBand(outer, inner, RELIEF.landLift);
  const r = rng(20261212);
  const roads = roadLines;
  const excludes = placeholders.map((p) => p.exclude)
    .concat(bridgeEnds.map((p) => [p[0], p[1], 26]));
  const plaza = lonlat(120.1610, 30.2470);

  const landOK = (pt, { minWater = 8 } = {}) => {
    if (!pt || waterClear(pt, minWater)) return false;
    if (roads.some((rd) => distToPolyline(pt, rd) < 18)) return false;
    if (excludes.some((e) => Math.hypot(pt[0] - e[0], pt[1] - e[1]) < e[2])) return false;
    if (Math.hypot(pt[0] - plaza[0], pt[1] - plaza[1]) < 150) return false;
    return true;
  };
  const zoneOf = (p) => {
    if (p[1] < -820) return 'north';
    if (p[0] > 650) return 'east';
    if (p[1] > 900) return 'south';
    if (p[0] < -900) return 'west';
    return 'mixed';
  };
  const outwardOf = (p) => {
    const dx = p[0] - c[0]; const dy = p[1] - c[1];
    const len = Math.hypot(dx, dy) || 1;
    return [dx / len, dy / len];
  };
  const landward = (p, d, jitter = 0) => {
    const n = outwardOf(p);
    const off = d + jitter;
    return [p[0] + n[0] * off, p[1] + n[1] * off];
  };

  const trees = [];
  const occupied = [];
  const putTree = (pt, kind, extra = {}, minGap = 13) => {
    if (occupied.some((q) => Math.hypot(q[0] - pt[0], q[1] - pt[1]) < minGap)) return false;
    trees.push({
      x: r1(pt[0]), y: r1(pt[1]), kind,
      ...(kind === 'peach' ? { sprite: 'broadleaf' } : {}),
      baseLift: 0, rot: 0, tone: r(), seed: Math.floor(r() * 1e8), ...extra,
    });
    occupied.push(pt);
    return true;
  };

  // 水边柳：只在离水边 15 m 内；各分区密度不同，偶尔留空
  sampleRing(inner, 26).forEach(({ p }) => {
    const zone = zoneOf(p);
    const willowChance = zone === 'north' || zone === 'east' ? 0.78
      : zone === 'west' ? 0.68 : zone === 'south' ? 0.42 : 0.55;
    if (r() > willowChance) return;
    const pt = landward(p, 8 + r() * 6, (r() - 0.5) * 5);
    const edge = distToRing(pt, waterRing);
    if (edge > 15 || !landOK(pt)) return;
    putTree(pt, 'willow', { zone, edgeM: +edge.toFixed(1) });
  });

  /*
   * 柳浪闻莺（wave3-g）：东南岸约 1 km 沿湖带密植垂柳。
   * 与上面那条通用岸柳不同：只认「离水 ≤15 m」，两排（7 / 12.5 m）交错，
   * 株距放宽到 5 m（通用规则是 13 m），少量随机空档免得排成栅栏。
   * 南山路在这一段贴岸，路的净空从 18 m 放宽到 6 m——柳枝本来就压在路上。
   */
  const willowBand = [];
  sampleRing(inner, 9).forEach(({ p }) => {
    if (Math.hypot(p[0] - LIULANG.x, p[1] - LIULANG.y) > LIULANG.bandHalf) return;
    LIULANG.rows.forEach((off, row) => {
      // 交错空档 + 每株随机前后错位，避免两排排成栅栏
      if (r() < 0.18 + row * 0.12) return;
      const pt = landward(p, off + (r() - 0.5) * 4, (r() - 0.5) * 7);
      const edge = distToRing(pt, waterRing);
      if (edge > 15 || waterClear(pt, 3)) return;
      if (roads.some((rd) => distToPolyline(pt, rd) < 6)) return;
      if (excludes.some((e) => Math.hypot(pt[0] - e[0], pt[1] - e[1]) < Math.min(e[2], 14))) return;
      if (putTree(pt, 'willow', {
        zone: 'east', edgeM: +edge.toFixed(1), band: 'liulang', row,
      }, 5)) willowBand.push(pt);
    });
  });

  // 内陆乔木：北岸/夕照山松多，西岸杨公堤乔木+灌木最密，东岸留湖滨广场
  const inlandStep = { north: 88, east: 140, south: 58, west: 52, mixed: 96 };
  sampleRing(inner, 68).forEach(({ p }, i) => {
    const zone = zoneOf(p);
    if (i % Math.max(1, Math.round(inlandStep[zone] / 68)) !== 0) return;
    const depth = 55 + r() * (zone === 'east' ? 100 : 190);
    const pt = landward(p, depth, (r() - 0.5) * 28);
    if (!landOK(pt, { minWater: 18 })) return;
    let kind = 'broadleaf';
    if (zone === 'north') kind = r() < Math.min(0.75, 0.18 + depth / 520) ? 'pine' : 'broadleaf';
    else if (zone === 'south') kind = r() < 0.52 ? 'pine' : 'broadleaf';
    else if (zone === 'west') kind = r() < 0.16 ? 'pine' : 'broadleaf';
    else if (zone === 'mixed') kind = r() < 0.25 ? 'pine' : 'broadleaf';
    putTree(pt, kind, { zone, depthM: +depth.toFixed(1) });
  });

  // 山体林相：真实植被轮廓内补密乔木/松，越高（离岸越远）松越多
  GEO.canopy.filter((c) => {
    const [x, y] = c.center;
    return x > -2100 && x < 1500 && y > -2200 && y < 2200;
  }).forEach((patch, idx) => {
    const zone = zoneOf(patch.center);
    const step = zone === 'west' || zone === 'south' ? 56 : 74;
    const pines = zone === 'north' ? 2.2 : zone === 'south' ? 2.0 : 1.1;
    scatterInRing(patch.world, {
      step, seed: 8100 + idx * 29, minEdge: 10,
      kinds: ['broadleaf', 'pine'], weights: { broadleaf: 4, pine: pines },
    }).forEach((t) => {
      const pt = [t.x, t.y];
      if (!landOK(pt, { minWater: 18 })) return;
      const depth = distToRing(pt, waterRing);
      const kind = r() < Math.min(0.82, 0.12 + depth / 700) ? 'pine' : 'broadleaf';
      putTree(pt, kind, { zone, hill: true, seed: t.seed });
    });
  });

  // 岸线湖石：rock_01–03 由 D 模式按 seed 选变体
  const rocks = [];
  sampleRing(inner, 118).forEach(({ p }, i) => {
    if (r() < 0.22) return;
    const pt = landward(p, 5 + r() * 8, (r() - 0.5) * 6);
    if (!landOK(pt, { minWater: 3 })) return;
    rocks.push({ x: r1(pt[0]), y: r1(pt[1]), kind: 'rock', baseLift: 0,
      rot: 0, tone: r(), seed: Math.floor(r() * 1e8), shoreIndex: i });
  });

  // 树下灌木：随机挑一部分树，在 10–20 m 外补一丛，避开路/水/桥台/预留框
  const shrubs = [];
  trees.forEach((t, i) => {
    if (r() > 0.3) return;
    const ang = r() * Math.PI * 2;
    const d = 10 + r() * 10;
    const pt = [t.x + Math.cos(ang) * d, t.y + Math.sin(ang) * d];
    if (!landOK(pt, { minWater: 8 })) return;
    shrubs.push({ x: r1(pt[0]), y: r1(pt[1]), kind: 'shrub', baseLift: 0,
      rot: 0, tone: r(), seed: Math.floor(r() * 1e8), treeIndex: i });
  });

  return { ...band, trees, rocks, shrubs, willowBand: willowBand.length };
}

/** 找最接近某经纬度的提取岛 */
function matchIsland(lon, lat) {
  const target = lonlat(lon, lat);
  let best = null; let bestD = Infinity;
  WATER.islands.forEach((isl) => {
    const d = Math.hypot(isl.center[0] - target[0], isl.center[1] - target[1]);
    if (d < bestD) { bestD = d; best = isl; }
  });
  return { island: best, dist: bestD, target };
}

function buildIslands(placeholders = []) {
  // 所有岛与堤/岸统一 4.8 m 挤出；tiers 只表示岛面起伏，不改裙边厚度。
  const specs = [
    { id: 'xiaoyingzhou', name: '小瀛洲', anchor: ANCHORS.xiaoyingzhou, tiers: 3,
      trees: { step: 27, seed: 101, minEdge: 16, kinds: ['broadleaf', 'willow', 'pine', 'shrub'],
        weights: { broadleaf: 4, willow: 2.5, pine: 1.5, shrub: 2 } } },
    { id: 'huxinting', name: '湖心亭', anchor: ANCHORS.huxinting, tiers: 2,
      trees: { step: 26, seed: 202, minEdge: 12, kinds: ['broadleaf', 'willow', 'shrub'],
        weights: { broadleaf: 2, willow: 2, shrub: 1 } } },
    { id: 'ruangongdun', name: '阮公墩', anchor: ANCHORS.ruangongdun, tiers: 2,
      trees: { step: 24, seed: 303, minEdge: 10, kinds: ['broadleaf', 'pine', 'willow'],
        weights: { broadleaf: 4, pine: 2, willow: 3 } } },
    // 孤山：乔木为主，松占三成；山顶密、岸边疏，靠水补柳。
    { id: 'gushan', name: '孤山', anchor: ANCHORS.gushan, tiers: 2,
      trees: { step: 30, seed: 505, minEdge: 12, kinds: ['broadleaf', 'pine', 'willow'],
        weights: { broadleaf: 5, pine: 2.2, willow: 1.6 } } },
  ];
  const picked = [];
  const main = specs.map((spec) => {
    const { island, target } = matchIsland(...spec.anchor);
    picked.push(island);
    const lift = RELIEF.landLift;
    const g = extrudeRing(island.world, lift, { smooth: false, tiers: spec.tiers, tierStep: 8 });
    const buildingAt = target;
    const excludes = [
      [buildingAt[0], buildingAt[1], spec.id === 'xiaoyingzhou' ? 34 : 26],
      ...placeholders.map((p) => p.exclude),
    ];
    const trees = scatterInRing(g.ring, { ...spec.trees, exclude: excludes })
      .map((t) => {
        const edge = distToRing([t.x, t.y], island.world);
        const r = rng(t.seed || 1);
        if (spec.id === 'gushan') {
          if (edge < 16 && r() > 0.45) return null;      // 岸边疏
          if (edge <= 15 && t.kind !== 'pine' && r() < 0.55) return { ...t, kind: 'willow' };
          if (r() < 0.3) return { ...t, kind: 'pine' };  // 松约三成
          return t.kind === 'willow' ? { ...t, kind: 'broadleaf' } : t;
        }
        if (spec.id === 'ruangongdun') {
          return { ...t, kind: edge <= 15 ? 'willow' : (t.kind === 'willow' ? 'broadleaf' : t.kind) };
        }
        // 小瀛洲/湖心亭保持原有姿态，但柳也必须靠水 15 m 内
        if (t.kind === 'willow' && edge > 15) return { ...t, kind: 'broadleaf' };
        return t;
      })
      .filter(Boolean);
    return { ...spec, lift, ...g, world: island.world, areaM2: island.areaM2, trees, buildingAt,
      center: g.centroid };
  });

  // 其余 OSM 内环：真实存在的小洲/半岛（西里湖、柳浪闻莺一带等）。
  // 不画出来的话，waterPath 会把它们填成水，岸线就少一块。
  const extras = WATER.islands
    .filter((isl) => !picked.includes(isl) && isl.areaM2 >= 1500)
    .map((isl, k) => {
      const g = extrudeRing(isl.world, RELIEF.landLift, { smooth: false });
      return {
        id: `isle-${k + 1}`, name: '', extra: true, lift: RELIEF.landLift, ...g,
        world: isl.world, areaM2: isl.areaM2, trees: [], buildingAt: null, center: g.centroid,
      };
    });
  return [...main, ...extras];
}

/**
 * 通用堤段几何：中心线 → 变宽 ribbon → 统一 4.8 m 挤出 → 步道。
 * heads 为断口两端的 { s, endHalfWidth }，靠桥 taperM 米内收到桥台宽。
 */
function ribbonCausewayShape(pts, { halfWidth, roadWidth, heads = [] }) {
  const cum = measurePolyline(pts);
  const halves = heads.length ? taperedHalves(cum, halfWidth, heads) : null;
  const ring = ribbonRing(pts, halves || halfWidth);
  const ex = extrudeRing(ring, RELIEF.landLift, { smooth: false });
  const roadHalves = halves ? cum.map((s, i) => {
    let hw = roadWidth / 2;
    heads.forEach((h) => {
      if (!h) return;
      const d = Math.abs(s - h.s);
      if (d < BAIDI.taperM) {
        const t = 1 - smoothT(d / BAIDI.taperM);
        hw = Math.max(hw, hw + (h.endHalfWidth - hw) * t);
      }
    });
    return Math.min(hw, halves[i] - 0.4);
  }) : null;
  return {
    ...ex,
    road: pathOf(pts, false),
    roadFill: roadHalves ? pathOf(ribbonRing(pts, roadHalves), true) : null,
    roadWidth,
  };
}

/**
 * 苏堤：北端接北山路、南端接南屏；六桥中心用 OSM 命名桥梁要素，
 * 断口按各自 ends 距（px→m）在真实堤轴上切出，定位规则与白堤相同：
 * ends 对路面中线、两点距离定标、不旋转。
 */
function buildSudi(manifest, roadLines = []) {
  const bridgeSpecs = SUDI.bridges;
  const centers = bridgeSpecs.map((b) => lonlat(...b.lonlat));
  const dirN = (() => {
    const dx = centers[1][0] - centers[0][0];
    const dy = centers[1][1] - centers[0][1];
    const l = Math.hypot(dx, dy) || 1;
    return [dx / l, dy / l];
  })();
  const dirS = (() => {
    const a = centers[centers.length - 2];
    const b = centers[centers.length - 1];
    const dx = b[0] - a[0]; const dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1;
    return [dx / l, dy / l];
  })();
  const north = [centers[0][0] - dirN[0] * 280, centers[0][1] - dirN[1] * 280];
  const south = [centers[centers.length - 1][0] + dirS[0] * 240,
    centers[centers.length - 1][1] + dirS[1] * 240];
  const axisPts = smoothPoints([north, ...centers, south], false, 0.35, 10);
  const cum = measurePolyline(axisPts);
  const total = cum[cum.length - 1];
  const pxToM = SUDI.pxToM;

  const bridges = bridgeSpecs.map((spec) => {
    const meta = bridgeMetaFor(manifest, spec.asset, spec.fallback);
    const at = nearestArc(axisPts, cum, lonlat(...spec.lonlat));
    const span = Math.hypot(meta.ends[1][0] - meta.ends[0][0],
      meta.ends[1][1] - meta.ends[0][1]) * pxToM;
    const s0 = Math.max(0, Math.min(total - span, at - span / 2));
    const s1 = s0 + span;
    // 苏堤六桥素材 ends[0] 是北端、ends[1] 是南端
    const worldEnds = [pointAtArc(axisPts, cum, s0).p, pointAtArc(axisPts, cum, s1).p];
    return {
      key: spec.key, name: spec.name, asset: spec.asset, at, s0, s1, span,
      ends: meta.ends, w: meta.w, h: meta.h, ax: meta.ax, ay: meta.ay,
      endWidthPx: meta.endWidthPx, deckHeightPx: meta.deckHeightPx,
      endWidthM: meta.endWidthPx * pxToM, deckHeightM: meta.deckHeightPx * pxToM,
      version: meta.version, worldEnds,
      endHalfWidth: meta.endWidthPx * pxToM / 2,
    };
  });
  const bridgeInfo = Object.fromEntries(bridges.map((b) => [b.key, b]));
  const gaps = bridges.map((b) => ({
    key: b.key, path: pathOf(sliceArc(axisPts, cum, b.s0, b.s1), false),
    s0: b.s0, s1: b.s1, span: b.span,
  }));

  // 桥跨之外种树：每端 15 m 收窄 + 14 m 一个树位，桥台净空 29 m
  const clear = SUDI.taperM + SUDI.treeClearM;
  const ranges = [];
  let cur = 0;
  gaps.slice().sort((a, b) => a.s0 - b.s0).forEach((g) => {
    if (g.s0 > cur + clear) ranges.push([cur + clear, g.s0 - clear]);
    cur = g.s1;
  });
  if (total - clear > cur) ranges.push([cur + clear, total - clear]);
  const roads = roadLines;
  const trees = ranges.flatMap(([a, b], i) => (b > a
    ? scatterBaidiTrees(axisPts, cum, a, b, {
      step: 16, halfWidth: SUDI.halfWidthM, roadWidth: SUDI.roadWidthM, seed: 1400 + i * 37,
    })
    : []))
    .filter((t) => !roads.some((rd) => distToPolyline([t.x, t.y], rd) < 18));

  const cuts = gaps.map((g) => [g.s0, g.s1]).sort((a, b) => a[0] - b[0]);
  const segRanges = [];
  cur = 0;
  cuts.forEach(([a, b]) => {
    if (a > cur + 0.01) segRanges.push([cur, a]);
    cur = Math.max(cur, b);
  });
  if (cur < total - 0.01) segRanges.push([cur, total]);
  const shapeOpts = { halfWidth: SUDI.halfWidthM, roadWidth: SUDI.roadWidthM };
  const full = ribbonCausewayShape(axisPts, shapeOpts);
  const segments = segRanges.map(([a, b]) => {
    const headA = bridges.find((q) => Math.abs(q.s1 - a) < 0.01);
    const headB = bridges.find((q) => Math.abs(q.s0 - b) < 0.01);
    const heads = [
      headA ? { s: 0, endHalfWidth: headA.endHalfWidth } : null,
      headB ? { s: b - a, endHalfWidth: headB.endHalfWidth } : null,
    ].filter(Boolean);
    return { ...ribbonCausewayShape(sliceArc(axisPts, cum, a, b), { ...shapeOpts, heads }), s0: a, s1: b };
  });

  return {
    id: 'sudi', name: '苏堤', axis: axisPts, axisPts, top: full.top, paths: [full.top],
    full, segments, endCaps: [], lift: RELIEF.landLift,
    halfWidth: SUDI.halfWidthM, roadWidth: SUDI.roadWidthM,
    trees, gaps, bridgeInfo, length: total,
    grounding: {
      north: { p: north, onLand: !inRing(north, WATER.waters[0].world) },
      south: { p: south, onLand: !inRing(south, WATER.waters[0].world) },
    },
  };
}

/**
 * 白堤：直接采用 OSM 实际堤线（不是 18 点直线条），东端接北山街岸、西端接孤山。
 *
 *   - 中心线 = CAUSEWAY_SHAPES.baidi.walk（186 点，约 929 m）
 *   - 东端沿桥轴再向东北伸 25 m，埋进北山街岸；西端伸到孤山岛内 8 m
 *   - 堤顶宽夸张到 64 m（OSM 实测约 37 m），能放下两棵树 + 12 m 步道
 *   - 断面挤出 4.8 m（6 m × 0.8），北山街岸/孤山同厚，跟随缩放
 *   - 桥跨长 = assets.json v4 的桥台外端 ends 距离 × (38/256)，断口是真实切口
 *   - 桥头 15 m 堤宽收窄到桥台外端宽，路面续到桥台顶面；桥头再留一个树位
 *   - 断桥在东端 s=0，锦带桥取真实坐标 (120.143636, 30.257019) 的最近弧长
 */
const BAIDI_HALF_W = 32;   // 堤顶半宽 → 总宽 64 m
const BAIDI_ROAD_W = 12;   // 中间步道宽

/** 桥的 v4 元数据一律读 assets.json（缺失才用调用方兜底） */
function bridgeMetaFor(manifest, assetName, fb) {
  const entry = (manifest?.assets || []).find((a) => a.name === assetName);
  if (!entry || !Array.isArray(entry.ends) || entry.ends.length !== 2) return fb;
  const size = String(entry.size || '').match(/(\d+)\s*x\s*(\d+)/i);
  const anchor = Array.isArray(entry.anchor) ? entry.anchor : null;
  return {
    w: size ? Number(size[1]) : fb.w,
    h: size ? Number(size[2]) : fb.h,
    ax: anchor ? Number(anchor[0]) : fb.ax,
    ay: anchor ? Number(anchor[1]) : fb.ay,
    ends: entry.ends.map((p) => [Number(p[0]), Number(p[1])]),
    endWidthPx: Number(entry.end_width_px ?? fb.endWidthPx),
    deckHeightPx: Number(entry.deck_height_px ?? fb.deckHeightPx),
    version: entry.version || fb.version || 'v4',
  };
}

function bridgeMeta(manifest, key) {
  return bridgeMetaFor(manifest, BAIDI.bridgeEntries[key], BAIDI.bridgeFallback[key]);
}

function buildBaidi(manifest, roadLines = []) {
  const shape = CAUSEWAY_SHAPES.find((c) => c.id === 'baidi');
  const walk = parsePathPoints(shape.walk);

  // 东端：沿起点切向的反方向（东北）伸进北山街岸
  const d0 = [walk[1][0] - walk[0][0], walk[1][1] - walk[0][1]];
  const l0 = Math.hypot(d0[0], d0[1]) || 1;
  const east = [walk[0][0] - (d0[0] / l0) * 25, walk[0][1] - (d0[1] / l0) * 25];

  // 西端：朝孤山岛最近点再伸 8 m，保证堤头埋进岛岸
  const westEnd = walk[walk.length - 1];
  const gushan = matchIsland(...ANCHORS.gushan).island;
  let westExt = westEnd;
  if (gushan) {
    let gq = null;
    let gd = Infinity;
    gushan.world.forEach((q) => {
      const d = Math.hypot(westEnd[0] - q[0], westEnd[1] - q[1]);
      if (d < gd) { gd = d; gq = q; }
    });
    if (gq) {
      const dx = gq[0] - westEnd[0];
      const dy = gq[1] - westEnd[1];
      const dl = Math.hypot(dx, dy) || 1;
      westExt = [westEnd[0] + (dx / dl) * (gd + 28), westEnd[1] + (dy / dl) * (gd + 28)];
    }
  }

  const axisPts = [east, ...walk, westExt];
  const cum = measurePolyline(axisPts);
  const total = cum[cum.length - 1];
  const pxToM = BAIDI.pxToM; // 与树同比例：256 px = 38 世界米

  const jindaiAt = nearestArc(axisPts, cum, lonlat(120.143636, 30.257019));
  const BRIDGES = ['duanqiao', 'jindai'].map((key, i) => {
    const meta = bridgeMeta(manifest, key);
    return {
      key,
      name: key === 'duanqiao' ? '断桥' : '锦带桥',
      at: i === 0 ? 0 : jindaiAt,
      ...meta,
      endWidthM: meta.endWidthPx * pxToM,
      deckHeightM: meta.deckHeightPx * pxToM,
    };
  });

  const bridgeInfo = {};
  const gaps = [];
  BRIDGES.forEach((b) => {
    const span = Math.hypot(b.ends[1][0] - b.ends[0][0], b.ends[1][1] - b.ends[0][1]) * pxToM;
    const s0 = Math.max(0, Math.min(total - span, b.at - span / 2));
    const s1 = s0 + span;
    // 素材 ends[0] 是西南端、ends[1] 是东北端
    const sw = pointAtArc(axisPts, cum, s1);
    const ne = pointAtArc(axisPts, cum, s0);
    gaps.push({ key: b.key, path: pathOf(sliceArc(axisPts, cum, s0, s1), false), s0, s1, span });
    bridgeInfo[b.key] = {
      key: b.key, name: b.name, span, s0, s1, total,
      assetEnds: b.ends.map((p) => [p[0], p[1]]),
      endWidthPx: b.endWidthPx, deckHeightPx: b.deckHeightPx,
      endWidthM: b.endWidthM, deckHeightM: b.deckHeightM,
      endHalfWidth: b.endWidthM / 2, version: b.version,
      worldEnds: [sw.p, ne.p],
      start: ne, // s0 端的切向（朝 s 增大方向），断桥的岸端
      // 断口两侧堤头的中心与两个边角：收窄后半宽 = 桥台外端半宽
      heads: [s1, s0].map((s) => {
        const q = pointAtArc(axisPts, cum, s);
        const nx = -q.dir[1];
        const ny = q.dir[0];
        const hw = b.endWidthM / 2;
        return {
          s, center: q.p, halfWidth: hw,
          a: [q.p[0] + nx * hw, q.p[1] + ny * hw],
          b: [q.p[0] - nx * hw, q.p[1] - ny * hw],
        };
      }),
    };
  });

  // 树只种在桥跨之外：收窄段 15 m + 一个树位 14 m，避免压在桥台上
  const clear = BAIDI.taperM + BAIDI.treeClearM;
  const ranges = [
    [bridgeInfo.duanqiao.s1 + clear, bridgeInfo.jindai.s0 - clear],
    [bridgeInfo.jindai.s1 + clear, total - 4],
  ];
  const trees = ranges.flatMap(([a, b], i) => scatterBaidiTrees(axisPts, cum, a, b, {
    step: 14, halfWidth: BAIDI_HALF_W, roadWidth: BAIDI_ROAD_W, seed: 707 + i * 31,
  })).filter((t) => !roadLines.some((rd) => distToPolyline([t.x, t.y], rd) < 18));

  // 断口把堤身切成独立几段（不是盖水面）：D 模式用切段，C 模式用完整堤身
  const cuts = gaps.map((g) => [g.s0, g.s1]).sort((a, b) => a[0] - b[0]);
  const segRanges = [];
  let cur = 0;
  cuts.forEach(([a, b]) => {
    if (a > cur + 0.01) segRanges.push([cur, a]);
    cur = Math.max(cur, b);
  });
  if (cur < total - 0.01) segRanges.push([cur, total]);

  const makeShape = (pts, heads = []) => {
    const localCum = measurePolyline(pts);
    const halves = heads.length
      ? taperedHalves(localCum, BAIDI_HALF_W, heads)
      : null;
    const ring = ribbonRing(pts, halves || BAIDI_HALF_W);
    const ex = extrudeRing(ring, RELIEF.baidiLift, { smooth: false });
    // 路面也跟着收窄，堤头顶面直接续到桥台顶面（桥台外端宽 = end_width_px）
    const roadHalves = halves
      ? localCum.map((s, i) => {
        let hw = BAIDI_ROAD_W / 2;
        heads.forEach((h) => {
          if (!h) return;
          const d = Math.abs(s - h.s);
          if (d < BAIDI.taperM) {
            const t = 1 - smoothT(d / BAIDI.taperM);
            hw = Math.max(hw, hw + (h.endHalfWidth - hw) * t);
          }
        });
        return Math.min(hw, halves[i] - 0.4);
      })
      : null;
    return {
      ...ex,
      road: pathOf(pts, false),
      roadFill: roadHalves ? pathOf(ribbonRing(pts, roadHalves), true) : null,
      roadWidth: BAIDI_ROAD_W,
    };
  };
  const full = makeShape(axisPts);
  const segments = segRanges.map(([a, b]) => {
    const headA = Object.values(bridgeInfo).find((q) => Math.abs(q.s1 - a) < 0.01);
    const headB = Object.values(bridgeInfo).find((q) => Math.abs(q.s0 - b) < 0.01);
    const heads = [
      headA ? { s: 0, endHalfWidth: headA.endHalfWidth } : null,
      headB ? { s: b - a, endHalfWidth: headB.endHalfWidth } : null,
    ].filter(Boolean);
    return { ...makeShape(sliceArc(axisPts, cum, a, b), heads), s0: a, s1: b };
  });

  const grounding = {
    east: { p: east, onLand: !inRing(east, WATER.waters[0].world) },
    west: { p: westExt, inGushan: gushan ? inRing(westExt, gushan.world) : false },
  };

  return {
    id: 'baidi', name: '白堤', axis: axisPts, axisPts, top: full.top, paths: [full.top],
    full, segments, endCaps: [],
    lift: RELIEF.baidiLift, halfWidth: BAIDI_HALF_W, roadWidth: BAIDI_ROAD_W,
    trees, gaps, bridgeInfo, length: total, grounding,
  };
}

/**
 * 北山街岸：取真实湖岸线（断桥东堍一带）向北外扩成岸带，
 * 与白堤、孤山用同一挤出厚度。顶面留在真实岸线坐标，裙边朝南。
 */
function buildNorthBank(baidi) {
  // 取断桥以东那段北岸（旧版用固定下标 slice(493,509)，换几何后会取到别处）
  const shoreRing = WATER.waters[0].world;
  let anchor = null; let best = Infinity;
  shoreRing.forEach((p) => {
    const d = Math.hypot(p[0] - 300, p[1] + 1500);
    if (d < best) { best = d; anchor = p; }
  });
  const i0 = shoreRing.indexOf(anchor);
  const seg = [];
  for (let k = 0; k < 18; k += 1) seg.push(shoreRing[(i0 + k) % shoreRing.length]);
  const shore = smoothPoints(seg, false, 0.5, 4);
  if (shore.length < 3) return null;
  const outer = shore.map(([x, y]) => [x, y - 260]);
  const ring = [...shore, ...outer.reverse()];
  const ex = extrudeRing(ring, RELIEF.landLift, { smooth: false });
  // 北山街路面：从断桥东北桥台顶面沿桥轴向岸内延伸，续上桥台顶面
  let road = null;
  const dq = baidi?.bridgeInfo?.duanqiao;
  if (dq) {
    const p = dq.worldEnds[1];
    const dir = [-dq.start.dir[0], -dq.start.dir[1]];
    const q1 = [p[0] + dir[0] * 46, p[1] + dir[1] * 46];
    const q2 = [p[0] + dir[0] * 130, p[1] + dir[1] * 130];
    road = pathOf(ribbonRing([p, q1, q2], dq.endHalfWidth), true);
  }
  return { id: 'beishan', name: '北山街岸', road, shorePath: pathOf(shore, false), ...ex };
}

function buildCauseways(manifest, roadLines = []) {
  const sudi = buildSudi(manifest, roadLines);
  const baidi = buildBaidi(manifest, roadLines);
  return { sudi, baidi, list: [sudi, baidi] };
}

/** 白堤上的新建筑：两座桥 + 断桥残雪碑亭（坐标来自桥端与真实几何） */
function buildBaidiBuildings(baidi) {
  const list = [];
  ['duanqiao', 'jindai'].forEach((key) => {
    const b = baidi.bridgeInfo[key];
    const mid = [(b.worldEnds[0][0] + b.worldEnds[1][0]) / 2,
      (b.worldEnds[0][1] + b.worldEnds[1][1]) / 2];
    const isDq = key === 'duanqiao';
    list.push({
      id: key, name: b.name, sprite: 'bridge', bridge: true, assetKind: key,
      x: r1(mid[0]), y: r1(mid[1]), baseLift: 0, noShadow: true, seed: isDq ? 31 : 37,
      bridgeEnds: b.worldEnds.map((p) => [r1(p[0]), r1(p[1])]),
      spriteDef: isDq ? { w: 300, h: 383, ax: 149.8, ay: 205 }
        : { w: 240, h: 314, ax: 119.9, ay: 169.6 },
    });
  });
  // 断桥残雪碑亭：断桥东北端的北山街岸上（不再补小岛）。
  // 从桥的东北端沿桥轴再向东北退 30 m，落在真实陆地里。
  const dq = baidi.bridgeInfo.duanqiao;
  const neDir = [-dq.start.dir[0], -dq.start.dir[1]];
  const at = [
    dq.worldEnds[1][0] + neDir[0] * 30,
    dq.worldEnds[1][1] + neDir[1] * 30,
  ];
  list.push({
    id: 'duanqiao-beiting', name: '断桥残雪碑亭', sprite: 'pavilion', assetKind: 'beiting',
    x: r1(at[0]), y: r1(at[1]), baseLift: 0, scale: 0.5, seed: 41,
  });
  return list;
}

/** 苏堤六桥：位置直接取桥 info 的世界两端中点；D 模式换 v4 素材 */
function buildSudiBuildings(sudi) {
  if (!sudi?.bridgeInfo) return [];
  return Object.values(sudi.bridgeInfo).map((b, i) => {
    const mid = [(b.worldEnds[0][0] + b.worldEnds[1][0]) / 2,
      (b.worldEnds[0][1] + b.worldEnds[1][1]) / 2];
    return {
      id: `sudi-${b.key}`, name: b.name, sprite: 'bridge', bridge: true,
      assetKind: b.key, x: r1(mid[0]), y: r1(mid[1]),
      baseLift: 0, noShadow: true, seed: 5100 + i * 13,
      bridgeEnds: b.worldEnds.map((p) => [r1(p[0]), r1(p[1])]),
      spriteDef: { w: b.w, h: b.h, ax: b.ax, ay: b.ay },
    };
  });
}

/**
 * 杨公堤跨水桥 + 西泠桥：和苏堤六桥同一套 bridge actor（两端定标、不旋转）。
 * 杨公堤是连续机动车道，不能像苏堤那样切断路（会破坏车辆车道），
 * 所以桥只作 actor 叠在路面上，视觉上读成"路在水渠处变桥"。
 *
 * 排序锚点（zBias）按桥上/桥下谁该在上层分两种：
 *   - 杨公堤三桥 rise=0，桥面全平压在路面上，车直接在路面坐标上开过去，
 *     所以桥必须画在车之下 → 锚点压到桥的北端再往北 10 m。
 *   - 西泠桥是驼峰拱桥，桥下 41 m 宽的水道照常通航，
 *     船从桥洞里钻出来时要被桥身盖住 → 锚点抬到桥的南端再往南 10 m。
 * 素材尺寸用 EXTRA_BRIDGES 里的 dims（与 assets.json 一致），D 模式实际
 * 取源仍走 renderer._bridgePlanFor 的两端定标。
 */
function buildExtraBridges() {
  return EXTRA_BRIDGES.map((b) => {
    const mid = [(b.ends[0][0] + b.ends[1][0]) / 2, (b.ends[0][1] + b.ends[1][1]) / 2];
    const minY = Math.min(b.ends[0][1], b.ends[1][1]);
    const maxY = Math.max(b.ends[0][1], b.ends[1][1]);
    // overWater：桥下通航（船在桥之下）；否则桥面通车（车在桥之上）
    const overWater = !!b.overWater;
    const anchorY = overWater ? maxY + 10 : minY - 10;
    return {
      id: b.id, name: b.name, sprite: 'bridge', bridge: true, extraBridge: true,
      assetKind: b.assetKind, x: r1(mid[0]), y: r1(mid[1]),
      baseLift: 0, noShadow: true, seed: b.seed,
      overWater,
      zBias: r1(anchorY - mid[1]),
      bridgeEnds: b.ends.map((p) => [r1(p[0]), r1(p[1])]),
      spriteDef: { ...b.dims },
    };
  });
}

function buildBuildings(islands) {
  const list = [];
  const x = islands.find((i) => i.id === 'xiaoyingzhou');
  const h = islands.find((i) => i.id === 'huxinting');
  // 小瀛洲：攒尖亭 + 一座有高度的楼阁（分别压在岛北与岛南台地）
  // 这两座都是旧版程序化建筑，D 模式隐藏，等 v1 新建筑按坐标补位；C 模式照常显示。
  if (x) {
    list.push({ id: 'pavilion-ping', name: '三潭印月亭', sprite: 'pavilion',
      x: x.centroid[0] - 24, y: x.centroid[1] - 30, baseLift: x.lift + 9, scale: 1.0, legacy: true });
    list.push({ id: 'tower-pt', name: '小瀛洲楼阁', sprite: 'pavilionTower',
      x: x.centroid[0] + 40, y: x.centroid[1] + 12, baseLift: x.lift + 16, scale: 0.92, legacy: true });
    // 三潭石塔：立在岛南开放水面（真实三潭印月标志），三座呈不等边三角。
    // 岛南缘向东逐渐南伸，所以塔位取"西塔偏北、南塔最外、东塔略回北"的错落关系。
    // 三座离岛体裙边（lift = 26）约 38~62 世界米，是真正的湖面而不是贴岸浅水；
    // detail 相机中心相应南移到 y 644，塔基仍留在画面底部渐隐之上。
    const lantern = BUILDING_SPRITES.stoneLantern();
    const LANTERN_SPOTS = [
      [-74, 183], // 西塔
      [-26, 211], // 南塔（最靠外）
      [14, 209],  // 东塔
    ];
    LANTERN_SPOTS.forEach(([dx, dy], i) => {
      list.push({ id: `lantern-${i}`, name: '三潭石塔', sprite: 'stoneLantern',
        x: x.centroid[0] + dx, y: x.centroid[1] + dy,
        baseLift: 0, worldH: 17, scale: 1 + (i === 1 ? 0.05 : 0), inWater: true,
        w: lantern.w, h: lantern.h });
    });
  }
  if (h) {
    // 湖心亭岛的旧建筑不属于小瀛洲，D 保留；等换 v1 湖心亭素材时再处理
    list.push({ id: 'pavilion-huxin', name: '湖心亭', sprite: 'pavilion',
      x: h.centroid[0], y: h.centroid[1], baseLift: h.lift + 9, scale: 0.96 });
  }
  return list;
}

/** 实验区附近的林相（真实提取），作为湖岸陆地的植被肌理 */
function buildLandCover() {
  const boxes = GEO.canopy
    .filter((c) => {
      const [x, y] = c.center;
      return x > -1800 && x < 1100 && y > -600 && y < 2000;
    })
    .map((c) => ({ path: pathOf(smoothPoints(c.world, true, 0.35, 4)), areaKm2: c.areaKm2 }));
  return boxes;
}

let cached = null;

/**
 * 第二波地标（wave2-f）：三座竖立立牌 + 一片贴水平台。
 *
 *   - 立牌（雷峰塔 / 保俶塔 / 御书楼）：正对屏幕、不旋转，高度 = 38 × scale_ref，
 *     x/y 就是台基底面中心（素材 anchor 在底边），和树用同一套落位规则。
 *   - 平台：贴水物，按「ends 两点距离」定标（和桥同一套），北沿两角对到世界两角；
 *     平台先画、楼后画（zBias 让它排在楼之前），否则平台北沿会横切楼的台基。
 */
function buildLandmarks(placeholders) {
  const slot = (id) => placeholders.find((p) => p.id === id);
  const resolve = (at) => {
    if (Array.isArray(at)) return at;
    if (at === 'pinghu-building') return [PINGHU.x, PINGHU.y];
    if (at === 'pinghu-beiting') return PINGHU.beiting;
    if (at === 'huagang-beiting') return HUAGANG.beiting;
    if (at === 'liulang-beiting') return LIULANG.beiting;
    const p = slot(at);
    return p ? [p.x, p.y] : null;
  };
  // 素材尺寸兜底（与 assets.json 一致）：渲染器建 actor 时要有 spriteDef，
  // D 模式实际尺寸仍按 scale_ref 重算，这里只提供画布与锚点。
  const DIMS = {
    leifeng: { w: 256, h: 512, ax: 128, ay: 504 },
    baochu: { w: 256, h: 512, ax: 128, ay: 504 },
    yushulou: { w: 320, h: 320, ax: 160, ay: 312 },
    beiting: { w: 256, h: 256, ax: 128, ay: 248 },
    platform: { w: 91, h: 73, ax: 45.3, ay: 29.2 },
    xiling: { w: 192, h: 512, ax: 96, ay: 504 },
    yuemiao: { w: 384, h: 256, ax: 192, ay: 248 },
    fishpond: { w: 147, h: 113, ax: 73.2, ay: 53.0 },
  };

  const list = [];
  LANDMARKS.forEach((spec) => {
    const at = resolve(spec.at);
    if (!at) return;
    list.push({
      id: spec.id, name: spec.name,
      sprite: spec.assetKind === 'beiting' ? 'pavilion' : 'landmark',
      spriteDef: DIMS[spec.assetKind],
      assetKind: spec.assetKind, assetScale: spec.scale ?? 1,
      x: r1(at[0]), y: r1(at[1]), baseLift: 0, seed: spec.seed || 1,
    });
    // 已经有实物地标的占位框不再画灰框（灰框只留给还没出素材的地标）
    const ph = Array.isArray(spec.at) ? null : slot(spec.at);
    if (ph) ph.filled = true;
    // 立牌地标的名字要抬到塔/楼顶以上，否则会压在建筑立面上
    if (ph && spec.labelTop) ph.labelY = r1(at[1] - spec.labelTop - 8);
    if (spec.at === 'pinghu-building') {
      const pinghu = slot('pinghu');
      // 平湖秋月的文保碑点在孤山内侧，离观景台 60 m；标签跟着楼走，别飘在树林上
      if (pinghu) { pinghu.filled = true; pinghu.labelY = r1(PINGHU.y - 34); }
    }
  });

  // 观景平台：北沿两角（东西向 24 m），南北进深 12 m 由素材自带
  const half = PINGHU.width / 2;
  list.push({
    id: 'pinghu-platform', name: '平湖秋月观景平台',
    sprite: 'platform', spriteDef: DIMS.platform,
    bridge: true, platform: true, assetKind: 'platform',
    x: r1(PINGHU.x), y: r1(PINGHU.y + PINGHU.depth / 2),
    baseLift: 0, noShadow: true, seed: 89,
    // 平台压在楼前，必须排在楼之前画
    zBias: -PINGHU.depth - 8,
    bridgeEnds: [
      [r1(PINGHU.x - half), r1(PINGHU.y)],
      [r1(PINGHU.x + half), r1(PINGHU.y)],
    ],
  });

  /*
   * wave3-g · 花港观鱼红鱼池：贴地下沉水面，按 size_m 定标（43 m 长边对素材
   * rim 外框 134.4 px）。没有 ends，所以不走桥那套两点定标，改用 flat 标记 +
   * 这里算好的 flatK；anchor（池心地面）落在 (x, y)。
   * zBias 让它早于本地的树/亭画，避免盖住站在池南岸的树。
   */
  const pondK = HUAGANG.pondWidth / HUAGANG.artW;
  list.push({
    id: 'huagang-pond', name: '花港观鱼红鱼池',
    sprite: 'fishpond', spriteDef: DIMS.fishpond,
    flat: true, assetKind: 'fishpond', flatK: pondK,
    x: r1(HUAGANG.x), y: r1(HUAGANG.y), baseLift: 0, noShadow: true, seed: 107,
    zBias: -160,
  });

  // 这两个占位框现在有实物（红鱼池 / 柳浪垂柳带），撤框留名
  ['huagang', 'liulang'].forEach((id) => {
    const ph = slot(id);
    if (ph) ph.filled = true;
  });
  // 柳浪闻莺的名字要落在草坪上，不然会埋进垂柳冠里
  const ll = slot('liulang');
  if (ll && LIULANG.labelAt) { ll.labelX = r1(LIULANG.labelAt[0]); ll.labelY = r1(LIULANG.labelAt[1]); }
  return list;
}

export function buildScene(manifest = null) {
  if (cached) return cached;
  const placeholders = buildPlaceholders();
  const water = WATER.waters[0]; // 外西湖主水面
  const roads = buildRoads(water.world);
  const roadLines = roads.map((r) => r.pts);
  const islands = buildIslands(placeholders);
  const causeways = buildCauseways(manifest, roadLines);
  const causeway = causeways.sudi;
  const northBank = buildNorthBank(causeways.baidi);
  const bridgeEnds = Object.values(causeways.baidi.bridgeInfo)
    .concat(Object.values(causeways.sudi.bridgeInfo))
    .flatMap((b) => b.worldEnds);
  // 渲染水面曲线只算一次：岸带内环与 path 必须共用，见 buildShore 注释。
  const smoothWaters = WATER.waters.map((w) =>
    smoothPoints(w.world, true, 0.4, w === water ? 3 : 2));
  const shore = buildShore(placeholders, bridgeEnds, water.world, roadLines, smoothWaters[0]);
  // 堤上树也遵守地标预留位净空（岛/岸已在各自生成器里排除）
  causeways.list.forEach((cw) => {
    cw.trees = cw.trees.filter((t) => placeholders.every((p) =>
      Math.hypot(p.x - t.x, p.y - t.y) >= p.exclude[2]));
  });
  const buildings = buildBuildings(islands)
    .concat(buildBaidiBuildings(causeways.baidi))
    .concat(buildSudiBuildings(causeways.sudi))
    .concat(buildExtraBridges())
    .concat(buildLandmarks(placeholders));
  cached = {
    islands, causeway, causeways: causeways.list, northBank, shore, placeholders, buildings, roads,
    // 水面 = 主湖 + 所有小水面（茅家埠/乌龟潭/浴鹄湾/金沙港…）。
    // 旧版只画 waters[0]，其余水面数据存在但从未渲染，西侧因此看起来是干的。
    waterPath: smoothWaters.map((w) => pathOf(w)).join(' '),
    // 船导航网格必须用同一条曲线：旧版用 GEO_EXTRACTED 的旧湖岸，
    // 与渲染的 OSM 湖岸差几十米，小船会擦着渲染岸线开到草地上。
    waterRingSmooth: smoothWaters[0],
    // 小水面单独一条：ml-water 是按整条 path 的 bbox 做线性渐变，
    // 小水面落在边缘会取到最浅色，看起来发白。这里用纯色补一层。
    waterSmallPath: WATER.waters.slice(1)
      .map((w) => pathOf(smoothPoints(w.world, true, 0.4, 2)))
      .join(' '),
    landCover: buildLandCover(),
    stats: {
      islandCount: islands.length,
      roadCount: roads.length,
      roadLengthM: roads.reduce((n, r) => n + r.lengthM, 0),
      roadWaterHits: roads.reduce((n, r) => n + r.waterHits, 0),
      calibratedRoadCount: roads.filter((r) => r.calibrated).length,
      customPoiCount: placeholders.filter((p) => p.custom).length,
      treeCount: islands.reduce((n, i) => n + i.trees.filter((t) => t.kind !== 'shrub').length, 0) +
        causeways.list.reduce((n, c) => n + c.trees.length, 0) + shore.trees.length,
      shrubCount: islands.reduce((n, i) => n + i.trees.filter((t) => t.kind === 'shrub').length, 0) +
        shore.shrubs.length,
      rockCount: shore.rocks.length,
      placeholderCount: placeholders.length,
      landLiftM: RELIEF.landLift,
      buildingCount: buildings.length,
      willowBandCount: shore.willowBand,
    },
  };
  return cached;
}

/**
 * 素材定位变换（bounded 缩放）：
 *   世界基准尺寸让近景保持真实比例；屏幕上下限让远景也看得见、近景不糊。
 *   k = clamp(世界尺寸, 屏幕最小, 屏幕最大) / 素材设计高度 / 相机倍率
 */
export function spriteTransform(item, cameraScale, minPx = 20, maxPx = 320) {
  const sp = item.spriteDef;
  // 桥：不旋转、不用 scale_ref；由两端点算 k，平移到两端中点（见 renderer._bridgePlanFor）
  if (item.bridgeK) {
    return `translate(${r1(item.bridgeTx)} ${r1(item.bridgeTy)}) scale(${item.bridgeK.toFixed(6)})`;
  }
  // D 模式资产：尺寸由 Brief 的公式给定（scale_ref × TREE_UNIT_M × px/m），
  // 不再走 V0.1 的 bounded 屏幕上下限；资产是竖立立牌，不做旋转。
  if (item.assetActive && item.assetWorldH) {
    const def = item.assetDef || sp;
    const k = item.assetWorldH / def.h;
    const dy = -(item.baseLift || 0);
    return `translate(${r1(item.x)} ${r1(item.y + dy)}) scale(${k.toFixed(6)}) ` +
      `translate(${-def.ax} ${-def.ay})`;
  }
  // 设计尺寸 → 期望世界高度（微缩世界适度夸张：树约 38m，建筑约 46m）
  const worldH = (item.worldH || (item.kind ? 38 : 46)) * (item.scale || 1);
  const screenH = worldH * cameraScale;
  const targetPx = Math.max(minPx, Math.min(maxPx, screenH));
  const k = targetPx / sp.h / cameraScale;
  const dy = -(item.baseLift || 0);
  return `translate(${r1(item.x)} ${r1(item.y + dy)}) scale(${k.toFixed(5)}) ` +
    `rotate(${item.rot || 0}) translate(${-sp.ax} ${-sp.ay})`;
}

export { inRing, pathOf, r1 };
