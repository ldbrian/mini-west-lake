/**
 * V0.2 地形系统：高度场 + 等高线梯田
 * ------------------------------------------------------------------
 * V0.1 的地形是"整岛统一抬升 + 同心缩放台地"，所以岛面平坦、侧面像蛋糕切面。
 * V0.2 改成高度场 F(x,y)：
 *   F = 岸线过渡(d) × (基础抬升 + Σ 丘陵高斯)
 * d 是到岸线（外岸 + 内湖岸）的距离，岸线处 F→0 → 岸边自然变薄成滩涂；
 * 内陆随丘陵隆起 → 岛面有真实起伏。
 *
 * 渲染方式：marching squares 提取等高线 → 逐级梯田（每级有侧壁 + 顶面），
 * 侧壁只在朝南（朝向观察者）的一侧露出，形成"堆土成丘"的体积感。
 *
 * 立体物（树/建筑/步道）用同一个 F 采样抬升，保证"站在地形上"而不是浮在空中。
 */
import { smoothPoints } from '../geo.js';
import { RELIEF } from './config.js';

export const r1 = (v) => Math.round(v * 10) / 10;

export function pathOf(pts, close = true) {
  const d = pts.map((p, i) => `${i ? 'L' : 'M'} ${r1(p[0])} ${r1(p[1])}`).join(' ');
  return close ? `${d} Z` : d;
}

export function signedArea(ring) {
  let a = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

export function inRing(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > pt[1]) !== (yj > pt[1]) &&
        pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function centroid(ring) {
  let cx = 0; let cy = 0;
  ring.forEach(([x, y]) => { cx += x; cy += y; });
  return [cx / ring.length, cy / ring.length];
}

/** 点到环的最短距离 */
export function distToRing(pt, ring) {
  let best = Infinity;
  for (let i = 0; i < ring.length; i += 1) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    const vx = x2 - x1; const vy = y2 - y1;
    const len2 = vx * vx + vy * vy || 1;
    const t = Math.max(0, Math.min(1, ((pt[0] - x1) * vx + (pt[1] - y1) * vy) / len2));
    const d = Math.hypot(pt[0] - (x1 + t * vx), pt[1] - (y1 + t * vy));
    if (d < best) best = d;
  }
  return best;
}

/** 环上每个点的外法线（指向环外） */
export function ringNormals(ring) {
  const n = ring.length;
  const ccw = signedArea(ring) > 0;
  return ring.map((p1, i) => {
    const p0 = ring[(i - 1 + n) % n];
    const p2 = ring[(i + 1) % n];
    let tx = p2[0] - p0[0]; let ty = p2[1] - p0[1];
    const len = Math.hypot(tx, ty) || 1;
    tx /= len; ty /= len;
    // CCW 环的外法线是 (ty, -tx)
    const nx = ccw ? ty : -ty;
    const ny = ccw ? -tx : tx;
    return [nx, ny];
  });
}

/** 环向内（或向外）偏移，dist 可为数字或 (i, t) => 数字 */
export function offsetRing(ring, dist, { outward = false } = {}) {
  const n = ring.length;
  const normals = ringNormals(ring);
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const [nx, ny] = normals[i];
    const d = typeof dist === 'function' ? dist(i, i / n) : dist;
    const k = outward ? d : -d;
    out.push([ring[i][0] + nx * k, ring[i][1] + ny * k]);
  }
  return out;
}

const smoothstep = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * 建高度场。
 * @param ring   外岸环（已平滑）
 * @param holes  内湖环数组（岛中有湖）
 * @param hills  [{x, y, amp, sigma}] 丘陵高斯
 * @param pads   [{x, y, r, h}] 建筑/铺装处的平整台地
 */
export function buildField(ring, { holes = [], hills = [], pads = [], cell = 8 } = {}) {
  const pad = 30;
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  const minX = Math.min(...xs) - pad;
  const minY = Math.min(...ys) - pad;
  const maxX = Math.max(...xs) + pad;
  const maxY = Math.max(...ys) + pad;
  const nx = Math.ceil((maxX - minX) / cell) + 1;
  const ny = Math.ceil((maxY - minY) / cell) + 1;
  const F = new Float32Array(nx * ny);
  const RAW = new Float32Array(nx * ny);

  // 第一遍：不考虑台地的基础高度
  for (let j = 0; j < ny; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      const p = [minX + i * cell, minY + j * cell];
      const inside = inRing(p, ring) && !holes.some((h) => inRing(p, h));
      let d = distToRing(p, ring);
      for (const h of holes) d = Math.min(d, distToRing(p, h));
      if (!inside) d = -d;
      if (d <= 0) { RAW[j * nx + i] = 0; continue; }
      const shore = smoothstep(0, RELIEF.beach, d);
      let h = RELIEF.baseRise;
      for (const hill of hills) {
        const dx = p[0] - hill.x; const dy = p[1] - hill.y;
        h += hill.amp * Math.exp(-(dx * dx + dy * dy) / (2 * hill.sigma * hill.sigma));
      }
      RAW[j * nx + i] = shore * h;
    }
  }

  // 第二遍：建筑/铺装处压成平整台地（默认取台地中心的基础高度，避免挖坑或堆丘）
  const padH = pads.map((pd) => {
    if (typeof pd.h === 'number') return pd.h;
    const fx = Math.max(0, Math.min(nx - 1, Math.round((pd.x - minX) / cell)));
    const fy = Math.max(0, Math.min(ny - 1, Math.round((pd.y - minY) / cell)));
    return RAW[fy * nx + fx];
  });
  for (let j = 0; j < ny; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      let f = RAW[j * nx + i];
      const p = [minX + i * cell, minY + j * cell];
      pads.forEach((pd, k) => {
        const dd = Math.hypot(p[0] - pd.x, p[1] - pd.y);
        const m = 1 - smoothstep(pd.r * 0.6, pd.r, dd);
        if (m > 0) f = f * (1 - m) + padH[k] * m;
      });
      F[j * nx + i] = f;
    }
  }

  const field = {
    nx, ny, minX, minY, cell, F, ring, holes,
    /** 双线性采样高度（米，岸线处为 0） */
    sample(x, y) {
      const fx = (x - minX) / cell;
      const fy = (y - minY) / cell;
      if (fx < 0 || fy < 0 || fx > nx - 1 || fy > ny - 1) return 0;
      const i = Math.min(nx - 2, Math.floor(fx));
      const j = Math.min(ny - 2, Math.floor(fy));
      const u = fx - i; const v = fy - j;
      const a = F[j * nx + i]; const b = F[j * nx + i + 1];
      const c = F[(j + 1) * nx + i]; const d = F[(j + 1) * nx + i + 1];
      return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
    },
    /** 该点落在第几级梯田（0 = 岸线滩涂） */
    levelIndexAt(x, y) {
      const f = this.sample(x, y);
      let k = 0;
      for (let i = 0; i < RELIEF.levels.length; i += 1) if (f >= RELIEF.levels[i]) k = i + 1;
      return k;
    },
    /** 该点的抬升量（世界米）：与梯田顶面严格一致 */
    liftAt(x, y) {
      const k = this.levelIndexAt(x, y);
      return RELIEF.shoreLift + (k === 0 ? 0 : RELIEF.levels[k - 1]);
    },
    /** 该点的连续抬升（用于步道等需要平滑的元素） */
    smoothLiftAt(x, y) {
      return RELIEF.shoreLift + Math.max(0, this.sample(x, y));
    },
  };
  return field;
}

/**
 * marching squares：提取 F >= level 的区域边界（闭合环）。
 * 网格边界处 F=0 < level，所以所有等高线都是闭合的。
 */
export function contourLoops(field, level) {
  const { nx, ny, minX, minY, cell, F } = field;
  const pts = new Map();
  const adj = new Map();
  const link = (a, b) => {
    if (!adj.has(a)) adj.set(a, []);
    if (!adj.has(b)) adj.set(b, []);
    adj.get(a).push(b);
    adj.get(b).push(a);
  };
  const hpt = (i, j) => {
    const k = `h${i}_${j}`;
    if (!pts.has(k)) {
      const v1 = F[j * nx + i]; const v2 = F[j * nx + i + 1];
      const t = v2 === v1 ? 0.5 : (level - v1) / (v2 - v1);
      pts.set(k, [minX + (i + Math.max(0, Math.min(1, t))) * cell, minY + j * cell]);
    }
    return k;
  };
  const vpt = (i, j) => {
    const k = `v${i}_${j}`;
    if (!pts.has(k)) {
      const v1 = F[j * nx + i]; const v2 = F[(j + 1) * nx + i];
      const t = v2 === v1 ? 0.5 : (level - v1) / (v2 - v1);
      pts.set(k, [minX + i * cell, minY + (j + Math.max(0, Math.min(1, t))) * cell]);
    }
    return k;
  };

  for (let j = 0; j < ny - 1; j += 1) {
    for (let i = 0; i < nx - 1; i += 1) {
      const a = F[j * nx + i];
      const b = F[j * nx + i + 1];
      const c = F[(j + 1) * nx + i + 1];
      const d = F[(j + 1) * nx + i];
      const idx = (a >= level ? 8 : 0) | (b >= level ? 4 : 0) | (c >= level ? 2 : 0) | (d >= level ? 1 : 0);
      if (idx === 0 || idx === 15) continue;
      const top = () => hpt(i, j);
      const bottom = () => hpt(i, j + 1);
      const left = () => vpt(i, j);
      const right = () => vpt(i + 1, j);
      switch (idx) {
        case 1: link(left(), bottom()); break;
        case 2: link(bottom(), right()); break;
        case 3: link(left(), right()); break;
        case 4: link(top(), right()); break;
        case 5: link(top(), left()); link(bottom(), right()); break;
        case 6: link(top(), bottom()); break;
        case 7: link(left(), top()); break;
        case 8: link(top(), left()); break;
        case 9: link(top(), bottom()); break;
        case 10: link(top(), right()); link(left(), bottom()); break;
        case 11: link(top(), right()); break;
        case 12: link(left(), right()); break;
        case 13: link(right(), bottom()); break;
        case 14: link(left(), bottom()); break;
        default: break;
      }
    }
  }

  const loops = [];
  const visited = new Set();
  for (const start of adj.keys()) {
    if (visited.has(start)) continue;
    const loop = [];
    let cur = start; let prev = null;
    let guard = 0;
    while (cur && !visited.has(cur) && guard < 20000) {
      visited.add(cur);
      loop.push(pts.get(cur));
      const nexts = adj.get(cur).filter((k) => k !== prev && !visited.has(k));
      prev = cur;
      cur = nexts[0];
      guard += 1;
    }
    if (loop.length > 3) loops.push(loop);
  }
  return loops;
}

/** 提取全部梯田层：[{ level, lift, d }]，d 为合并后的 path（evenodd 填充） */
export function buildTerraces(field) {
  return RELIEF.levels.map((level, k) => {
    const loops = contourLoops(field, level);
    return {
      index: k + 1,
      level,
      lift: RELIEF.shoreLift + level,
      loops,
      d: loops.map((l) => pathOf(l)).join(' '),
    };
  }).filter((t) => t.loops.length > 0);
}

/**
 * 岸壁：把"顶面环（抬升）"与"真实水线环"之间连成斜坡面。
 * 每个四边形按法线方向分到明暗桶里，再合并成少量 path（省节点）。
 * @param waterRing 真实水线（世界坐标，抬升 0）
 * @param topRing   顶面环（未抬升的世界坐标）
 * @param liftFn    (i) => 该点顶面抬升
 * @param matFn     (i) => 'sand' | 'soil' | 'rock'
 */
export function buildBank(waterRing, topRing, liftFn, matFn, buckets = 5) {
  const n = waterRing.length;
  const normals = ringNormals(waterRing);
  const out = {};
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    const w1 = waterRing[i]; const w2 = waterRing[j];
    const t1 = topRing[i]; const t2 = topRing[j];
    const lift1 = liftFn(i); const lift2 = liftFn(j);
    // 只画朝向观察者（南，y 正向）的坡面；朝北的会被顶面盖住
    const ny = (normals[i][1] + normals[j][1]) / 2;
    if (ny <= -0.15) continue;
    // 光从左上来：法线朝左（nx<0）受光
    const nx = (normals[i][0] + normals[j][0]) / 2;
    const lit = Math.max(0, Math.min(1, 0.5 - nx * 0.55 + ny * 0.12));
    const b = Math.min(buckets - 1, Math.floor(lit * buckets));
    const mat = matFn(i);
    const key = `${mat}-${b}`;
    if (!out[key]) out[key] = { mat, bucket: b, quads: [] };
    out[key].quads.push({
      pts: [[w1[0], w1[1]], [w2[0], w2[1]], [t2[0], t2[1]], [t1[0], t1[1]]],
      lifts: [0, 0, lift2, lift1],
    });
  }
  return Object.values(out);
}

/** 平滑环（V0.1 同参数，保证地理轮廓一致） */
export function smoothRing(world, tension = 0.55, perSeg = 6) {
  return smoothPoints(world, true, tension, perSeg);
}

/** 点到折线的最短距离 */
export function distToPolyline(pt, pts) {
  let best = Infinity;
  for (let i = 1; i < pts.length; i += 1) {
    const [x1, y1] = pts[i - 1];
    const [x2, y2] = pts[i];
    const vx = x2 - x1; const vy = y2 - y1;
    const len2 = vx * vx + vy * vy || 1;
    const t = Math.max(0, Math.min(1, ((pt[0] - x1) * vx + (pt[1] - y1) * vy) / len2));
    const d = Math.hypot(pt[0] - (x1 + t * vx), pt[1] - (y1 + t * vy));
    if (d < best) best = d;
  }
  return best;
}

/** 沿折线按弧长取点（返回 [{x, y, tx, ty, s}]） */
export function walkLine(pts, step, jitter = 0, rand = Math.random) {
  const out = [];
  let carry = 0;
  let s = 0;
  for (let i = 1; i < pts.length; i += 1) {
    const [x1, y1] = pts[i - 1];
    const [x2, y2] = pts[i];
    const dx = x2 - x1; const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    carry += len;
    while (carry >= step) {
      carry -= step;
      const t = 1 - carry / len;
      out.push({
        x: x1 + dx * t, y: y1 + dy * t,
        tx: dx / len, ty: dy / len, s: s + len * t,
      });
      if (jitter) carry += (rand() - 0.5) * jitter;
    }
    s += len;
  }
  return out;
}

/** 有机团块（地面色块 / 树群冠幅 / 内湖）：极坐标 + 谐波扰动 */
export function blob(cx, cy, rx, ry, seed, { n = 14, wob = 0.16, rot = 0 } = {}) {
  const r = rng(seed);
  const p1 = r() * Math.PI * 2;
  const p2 = r() * Math.PI * 2;
  const pts = [];
  for (let i = 0; i < n; i += 1) {
    const a = (i / n) * Math.PI * 2;
    const k = 1 + wob * Math.sin(3 * a + p1) + wob * 0.6 * Math.sin(5 * a + p2);
    const x = Math.cos(a) * rx * k;
    const y = Math.sin(a) * ry * k;
    pts.push([
      cx + x * Math.cos(rot) - y * Math.sin(rot),
      cy + x * Math.sin(rot) + y * Math.cos(rot),
    ]);
  }
  return smoothPoints(pts, true, 0.6, 4);
}

function rng(seed) {
  let x = (seed >>> 0) || 1;
  return () => {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    return ((x >>> 0) % 100000) / 100000;
  };
}
