/**
 * 湖面船只：资产加载 + 航行模拟
 * ------------------------------------------------------------------
 * 这个模块只做两件事：
 *   1. 从 assets/xihu-v1/assets/boats/boats.json 读 3 类船 × 8 个航向，
 *      每张 SVG 只建一个 <symbol>；渲染器用 <use> 复用。
 *   2. 在水域多边形内做确定性航行：大船固定环线，中船码头间随机，
 *      小船随机游荡；网格寻路 + 局部避碰 + 8 向贴图切换。
 *
 * 重要规则（来自 Brief）：
 *   - 素材 8 px/m，缩放 = 当前世界 px/m ÷ 8；本模块用「世界米」，
 *     所以 1 art px = 1/8 m。锚点从 boats.json 每张图单独读。
 *   - 不旋转图片；航向最多 30°/s，转过 22.5° 才换最近的一张。
 *   - 尾迹 (#wake) 内深色吃水阴影一直保留，浅色水纹用 --wake 跟速度淡出。
 *   - 大船 30 m / 中船 15 m / 小船 8 m 离岸、岛、地标；v1 不穿桥。
 */
import { GEO_EXTRACTED as GEO } from '../data/geo-extracted.js';
import { buildSymbol } from './assets-v1.js';

const NS = 'http://www.w3.org/2000/svg';
const BASE = 'assets/xihu-v1/assets/boats/';
const CELL = 8;             // 导航网格 8 m
const KMH = 1 / 3.6;

/** 外湖码头停靠点：离岸/岛留出大船 30 m 的余量，船停在岸边水面上 */
export const BOAT_DOCKS = [
  { id: 'hubin', name: '湖滨', p: [927, -258] },
  { id: 'santan', name: '三潭印月', p: [-449, 830] },
  { id: 'huxin', name: '湖心亭', p: [-497, -210] },
  { id: 'ruangong', name: '阮公墩', p: [-777, -234] },
];

const DWELL = {
  large: 20,
  medium: [10, 30],
  small: [5, 15],
};

const CRUISE_KMH = { large: 8, medium: 5, small: 3 };

/** mulberry32：确定性随机，保证每次加载船位/航线一致 */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const wrapPi = (a) => {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
};

// ------------------------------------------------------------------
// 资产加载
// ------------------------------------------------------------------

/** 把 #wake 里的浅色水纹收进 #wake-foam，深色吃水阴影留在原层 */
function decorateWake(symbol) {
  const wake = symbol.querySelector('#wake');
  if (!wake) return;
  const foam = document.createElementNS(NS, 'g');
  foam.setAttribute('id', 'wake-foam');
  foam.setAttribute('style', 'opacity:var(--wake,1)');
  [...wake.children].forEach((node) => {
    // 船底吃水阴影：深青色，停船时也保留
    if ((node.getAttribute('fill') || '').toLowerCase() === '#1f5c66') return;
    foam.appendChild(node);
  });
  wake.appendChild(foam);
}

/**
 * 读 boats.json + 24 张 SVG，每张 SVG 只建一个 <symbol>。
 * 返回 { types, symbols, manifest }：
 *   types[key].headings[deg] = { id, vb:[w,h], ax, ay, deg }
 *   types[key].unit = 1 / draw_px_per_m
 */
export async function loadBoats() {
  const res = await fetch(`${BASE}boats.json`, { cache: 'no-store' });
  if (!res.ok) throw new Error('boats.json 加载失败');
  const manifest = await res.json();

  const types = {};
  const symbols = [];
  await Promise.all(manifest.map(async (entry) => {
    const key = entry.name.replace(/^boat_/, '').replace(/_01$/, '');
    const pxPerM = Number(entry.draw_px_per_m) || 8;
    const headings = {};
    await Promise.all(Object.entries(entry.headings).map(async ([deg, h]) => {
      const svgRes = await fetch(BASE + h.file, { cache: 'no-store' });
      if (!svgRes.ok) throw new Error(`${h.file} 加载失败`);
      const { symbol, id } = buildSymbol(h.file, await svgRes.text());
      decorateWake(symbol);
      symbols.push(symbol);
      const d = Number(deg);
      headings[d] = {
        deg: d,
        id,
        base: BASE,
        file: h.file,
        vb: [Number(h.viewBox[0]), Number(h.viewBox[1])],
        ax: Number(h.anchor[0]), ay: Number(h.anchor[1]),
      };
    }));
    types[key] = {
      key,
      name: entry.name,
      cn: entry.cn,
      sizeM: entry.size_m.map(Number),
      pxPerM,
      unit: 1 / pxPerM,
      speedHint: entry.speed_hint,
      headings,
      headingList: Object.keys(headings).map(Number).sort((a, b) => a - b),
    };
  }));

  return { types, symbols, manifest };
}

// ------------------------------------------------------------------
// 导航网格：岸线 / 岛 / 堤 / 桥 / 水面地标
// ------------------------------------------------------------------

/**
 * 扫描线填充多边形（even-odd）。mask=value 表示格子被填充。
 * 比逐格 point-in-polygon 快两个数量级，112k 格仍在几十毫秒内。
 */
function fillPolygon(mask, ring, nx, ny, minX, minY, cell, value) {
  let y0 = Infinity; let y1 = -Infinity;
  ring.forEach((p) => { if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; });
  const j0 = Math.max(0, Math.floor((y0 - minY) / cell));
  const j1 = Math.min(ny - 1, Math.ceil((y1 - minY) / cell));
  for (let j = j0; j <= j1; j += 1) {
    const y = minY + (j + 0.5) * cell;
    const xs = [];
    for (let i = 0; i < ring.length; i += 1) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      if ((a[1] > y) !== (b[1] > y)) {
        xs.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.max(0, Math.ceil((xs[k] - minX) / cell - 0.5));
      const i1 = Math.min(nx - 1, Math.floor((xs[k + 1] - minX) / cell - 0.5));
      for (let i = i0; i <= i1; i += 1) mask[j * nx + i] = value;
    }
  }
}

/** 圆盘 / 胶囊：桥洞、水上石塔、码头临时禁区 */
function fillDisc(mask, x, y, r, nx, ny, minX, minY, cell, value = 1) {
  const ri = Math.ceil(r / cell);
  const ci = Math.floor((x - minX) / cell);
  const cj = Math.floor((y - minY) / cell);
  for (let dj = -ri; dj <= ri; dj += 1) {
    for (let di = -ri; di <= ri; di += 1) {
      if ((di * di + dj * dj) * cell * cell > r * r) continue;
      const i = ci + di;
      const j = cj + dj;
      if (i >= 0 && i < nx && j >= 0 && j < ny) mask[j * nx + i] = value;
    }
  }
}

function fillCapsule(mask, a, b, r, nx, ny, minX, minY, cell, value = 1) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const n = Math.max(1, Math.ceil(len / (cell * 0.6)));
  for (let t = 0; t <= n; t += 1) {
    const x = a[0] + ((b[0] - a[0]) * t) / n;
    const y = a[1] + ((b[1] - a[1]) * t) / n;
    fillDisc(mask, x, y, r, nx, ny, minX, minY, cell, value);
  }
}

/** 3-4 chamfer 距离变换（单位：米），给每个水域格算到最近障碍的距离 */
function chamferDistance(solid, nx, ny, cell) {
  const N = nx * ny;
  const INF = 1e9;
  const dist = new Float32Array(N);
  for (let k = 0; k < N; k += 1) dist[k] = solid[k] ? 0 : INF;
  for (let j = 0; j < ny; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      const k = j * nx + i;
      if (!dist[k]) continue;
      let d = dist[k];
      if (i > 0) d = Math.min(d, dist[k - 1] + 1);
      if (j > 0) d = Math.min(d, dist[k - nx] + 1);
      if (i > 0 && j > 0) d = Math.min(d, dist[k - nx - 1] + Math.SQRT2);
      if (i < nx - 1 && j > 0) d = Math.min(d, dist[k - nx + 1] + Math.SQRT2);
      dist[k] = d;
    }
  }
  for (let j = ny - 1; j >= 0; j -= 1) {
    for (let i = nx - 1; i >= 0; i -= 1) {
      const k = j * nx + i;
      if (!dist[k]) continue;
      let d = dist[k];
      if (i < nx - 1) d = Math.min(d, dist[k + 1] + 1);
      if (j < ny - 1) d = Math.min(d, dist[k + nx] + 1);
      if (i < nx - 1 && j < ny - 1) d = Math.min(d, dist[k + nx + 1] + Math.SQRT2);
      if (i > 0 && j < ny - 1) d = Math.min(d, dist[k + nx - 1] + Math.SQRT2);
      dist[k] = d;
    }
  }
  for (let k = 0; k < N; k += 1) dist[k] *= cell;
  return dist;
}

/** 主湖水面网格：陆地=1，水面=0，再挖进岛/堤/桥/水上地标 */
export function buildNavGrid(scene) {
  // 与渲染水面共用同一条平滑岸线，避免船贴着旧数据的岸擦到草地上。
  const water = scene.waterRingSmooth || GEO.waters[0].world;
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  water.forEach(([x, y]) => {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  });
  const pad = 100;
  minX -= pad; minY -= pad; maxX += pad; maxY += pad;
  const nx = Math.ceil((maxX - minX) / CELL);
  const ny = Math.ceil((maxY - minY) / CELL);
  const N = nx * ny;
  const solid = new Uint8Array(N);
  solid.fill(1);

  // 水面 = 0；陆地在外面
  fillPolygon(solid, water, nx, ny, minX, minY, CELL, 0);
  // 所有岛（含孤山与湖中小岛）
  (scene.islands || []).forEach((isl) => {
    fillPolygon(solid, isl.ring, nx, ny, minX, minY, CELL, 1);
  });
  // 堤身整条都算障碍：v1 不穿苏堤/白堤桥洞
  (scene.causeways || []).forEach((cw) => {
    const ring = cw.full?.ring || cw.ring;
    if (ring) fillPolygon(solid, ring, nx, ny, minX, minY, CELL, 1);
  });
  // 水上地标（三潭石塔），给 14 m 安全半径
  (scene.buildings || []).filter((b) => b.inWater).forEach((b) => {
    fillDisc(solid, b.x, b.y, 14, nx, ny, minX, minY, CELL, 1);
  });
  // 桥：沿桥面中线做 10 m 胶囊，防止从桥台外侧的窄缝钻过去
  (scene.causeways || []).forEach((cw) => {
    Object.values(cw.bridgeInfo || {}).forEach((b) => {
      if (b.worldEnds) fillCapsule(solid, b.worldEnds[0], b.worldEnds[1], 10, nx, ny, minX, minY, CELL, 1);
    });
  });
  // 杨公堤三桥同理：桥面是平的机动车道，桥 actor 压在车之下，
  // 船若从桥洞钻过去会被画到桥面上。overWater 的桥（西泠桥）桥下通航，不封。
  (scene.buildings || []).filter((b) => b.extraBridge && !b.overWater && b.bridgeEnds?.length === 2)
    .forEach((b) => {
      fillCapsule(solid, b.bridgeEnds[0], b.bridgeEnds[1], 10, nx, ny, minX, minY, CELL, 1);
    });

  const dist = chamferDistance(solid, nx, ny, CELL);
  return {
    nx, ny, N, minX, minY, maxX, maxY, cell: CELL, solid, dist,
    navByClear: new Map(),
    toCell(x, y) {
      const i = Math.floor((x - minX) / CELL);
      const j = Math.floor((y - minY) / CELL);
      if (i < 0 || j < 0 || i >= nx || j >= ny) return -1;
      return j * nx + i;
    },
    cellCenter(k) {
      const i = k % nx;
      const j = (k / nx) | 0;
      return [minX + (i + 0.5) * CELL, minY + (j + 0.5) * CELL];
    },
  };
}

/** 按吃水等级取/建导航掩膜与连通分量 */
export function ensureNav(grid, clearance) {
  const key = String(clearance);
  const cached = grid.navByClear.get(key);
  if (cached) return cached;
  const { nx, ny, N, dist } = grid;
  const nav = new Uint8Array(N);
  for (let k = 0; k < N; k += 1) nav[k] = dist[k] >= clearance - 0.001 ? 1 : 0;
  const comp = new Int32Array(N).fill(-1);
  const cellsByComp = [];
  for (let k = 0; k < N; k += 1) {
    if (!nav[k] || comp[k] >= 0) continue;
    const id = cellsByComp.length;
    const cells = [];
    const q = [k];
    comp[k] = id;
    for (let h = 0; h < q.length; h += 1) {
      const c = q[h];
      cells.push(c);
      const i = c % nx;
      const j = (c / nx) | 0;
      const around = [
        i > 0 ? c - 1 : -1,
        i < nx - 1 ? c + 1 : -1,
        j > 0 ? c - nx : -1,
        j < ny - 1 ? c + nx : -1,
      ];
      around.forEach((kk) => {
        if (kk >= 0 && nav[kk] && comp[kk] < 0) { comp[kk] = id; q.push(kk); }
      });
    }
    cellsByComp.push(cells);
  }
  const navObj = { clearance, nav, comp, cellsByComp };
  grid.navByClear.set(key, navObj);
  return navObj;
}

/** 最近的可航行格；comps 为 null 表示不限连通分量 */
export function nearestCell(grid, navObj, x, y, comps = null) {
  const ci = Math.floor((x - grid.minX) / grid.cell);
  const cj = Math.floor((y - grid.minY) / grid.cell);
  let best = -1;
  let bestD = Infinity;
  const R = 60;
  const j0 = Math.max(0, cj - R);
  const j1 = Math.min(grid.ny - 1, cj + R);
  const i0 = Math.max(0, ci - R);
  const i1 = Math.min(grid.nx - 1, ci + R);
  for (let j = j0; j <= j1; j += 1) {
    for (let i = i0; i <= i1; i += 1) {
      const k = j * grid.nx + i;
      if (!navObj.nav[k]) continue;
      if (comps && !comps.has(navObj.comp[k])) continue;
      const px = grid.minX + (i + 0.5) * grid.cell;
      const py = grid.minY + (j + 0.5) * grid.cell;
      const d = (px - x) * (px - x) + (py - y) * (py - y);
      if (d < bestD) { bestD = d; best = k; }
    }
  }
  return best;
}

/** A*：8 邻域，禁止切角；返回格索引数组或 null */
export function aStar(grid, navObj, start, goal) {
  if (start < 0 || goal < 0 || start === goal) return start === goal ? [start] : null;
  const { nx, ny, N } = grid;
  const g = new Float32Array(N).fill(Infinity);
  const parent = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);

  const h = (k) => {
    const ix = k % nx; const iy = (k / nx) | 0;
    const gx = goal % nx; const gy = (goal / nx) | 0;
    const dx = Math.abs(ix - gx); const dy = Math.abs(iy - gy);
    return (dx + dy) + (Math.SQRT2 - 2) * Math.min(dx, dy);
  };

  const hi = [];
  const hf = [];
  const push = (k, f) => {
    let n = hi.length;
    hi.push(k); hf.push(f);
    while (n > 0) {
      const p = (n - 1) >> 1;
      if (hf[p] <= f) break;
      hi[n] = hi[p]; hf[n] = hf[p];
      n = p;
    }
    hi[n] = k; hf[n] = f;
  };
  const pop = () => {
    const top = hi[0];
    const lastK = hi.pop();
    const lastF = hf.pop();
    if (hi.length) {
      let n = 0;
      while (true) {
        let c = n * 2 + 1;
        if (c >= hi.length) break;
        if (c + 1 < hi.length && hf[c + 1] < hf[c]) c += 1;
        if (hf[c] >= lastF) break;
        hi[n] = hi[c]; hf[n] = hf[c];
        n = c;
      }
      hi[n] = lastK; hf[n] = lastF;
    }
    return top;
  };

  g[start] = 0;
  push(start, h(start));
  let pops = 0;
  while (hi.length && pops < 150000) {
    const cur = pop();
    if (closed[cur]) continue;
    closed[cur] = 1;
    pops += 1;
    if (cur === goal) {
      const path = [];
      let c = goal;
      while (c >= 0) { path.push(c); c = parent[c]; }
      return path.reverse();
    }
    const i = cur % nx;
    const j = (cur / nx) | 0;
    for (let dj = -1; dj <= 1; dj += 1) {
      for (let di = -1; di <= 1; di += 1) {
        if (!di && !dj) continue;
        const ii = i + di;
        const jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
        const k = jj * nx + ii;
        if (!navObj.nav[k] || closed[k]) continue;
        // 禁止斜穿两个障碍的夹角
        if (di && dj) {
          if (!navObj.nav[j * nx + ii] || !navObj.nav[jj * nx + i]) continue;
        }
        const step = di && dj ? Math.SQRT2 : 1;
        const nd = g[cur] + step;
        if (nd < g[k]) {
          g[k] = nd;
          parent[k] = cur;
          push(k, nd + h(k));
        }
      }
    }
  }
  return null;
}

/** 直线是否满足该吃水等级的净空 */
function lineClear(grid, navObj, a, b, clearance) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const n = Math.max(1, Math.ceil(len / (grid.cell * 0.5)));
  for (let t = 0; t <= n; t += 1) {
    const x = a[0] + ((b[0] - a[0]) * t) / n;
    const y = a[1] + ((b[1] - a[1]) * t) / n;
    const k = grid.toCell(x, y);
    if (k < 0 || !navObj.nav[k] || grid.dist[k] < clearance * 0.92) return false;
  }
  return true;
}

/** 把 A* 的锯齿路径拉成少量长直线 */
function smoothPath(grid, navObj, cells, clearance) {
  if (!cells || !cells.length) return [];
  const pts = cells.map((k) => grid.cellCenter(k));
  if (pts.length <= 2) return pts;
  const out = [pts[0]];
  let i = 0;
  while (i < pts.length - 1) {
    let j = i + 1;
    while (j + 1 < pts.length && lineClear(grid, navObj, pts[i], pts[j + 1], clearance)) j += 1;
    out.push(pts[j]);
    i = j;
  }
  return out;
}

// ------------------------------------------------------------------
// 船队
// ------------------------------------------------------------------

/**
 * 生成 14 艘船：大 1 / 中 3 / 小 10。
 * 纯模拟，不碰 DOM；渲染器负责把 item.art 贴到 <use>。
 */
export function createBoatFleet(boatAssets, scene, opts = {}) {
  const seed = opts.seed || 20261213;
  const r = rng(seed);
  const grid = buildNavGrid(scene);
  const nav8 = ensureNav(grid, 8);
  const nav15 = ensureNav(grid, 15);
  const nav30 = ensureNav(grid, 30);

  // 外湖种子：湖心偏东的开放水面
  const outerSeed = grid.toCell(300, 300);
  const outerComp8 = nav8.comp[nearestCell(grid, nav8, 300, 300)];
  const westComp8 = nav8.comp[nearestCell(grid, nav8, -1500, 300)];
  const outerComp15 = nav15.comp[nearestCell(grid, nav15, 300, 300)];
  const outerComp30 = nav30.comp[nearestCell(grid, nav30, 300, 300)];

  const dockCell = (p, navObj, comp) =>
    nearestCell(grid, navObj, p[0], p[1], comp == null ? null : new Set([comp]));

  const largeDocks = BOAT_DOCKS.slice(0, 3).map((d) => {
    const k = dockCell(d.p, nav30, outerComp30);
    return k >= 0 ? grid.cellCenter(k) : d.p;
  });
  // 中船只用三潭印月 / 湖心亭 / 阮公墩：湖滨留给大船，避免开场就叠在一起
  const mediumDocks = BOAT_DOCKS.slice(1).map((d) => {
    const k = dockCell(d.p, nav15, outerComp15);
    return k >= 0 ? grid.cellCenter(k) : d.p;
  });

  /**
   * 泊位槽：0 = 码头中心（大船），1–3 = 外圈 34 m 的三向泊位（中船）。
   * 同一码头按槽位占位，避免大小船停在同一处叠在一起。
   */
  const BERTH_SLOTS = [
    { r: 0, a: 0 },
    { r: 34, a: 0.35 },
    { r: 34, a: 0.35 + (Math.PI * 2) / 3 },
    { r: 34, a: 0.35 + (Math.PI * 4) / 3 },
  ];
  const dockUse = new Map(); // BOAT_DOCKS 下标 → Set(槽位)
  const slotTaken = (di, s) => !!dockUse.get(di)?.has(s);
  const claimSlot = (di, s) => {
    if (!dockUse.has(di)) dockUse.set(di, new Set());
    dockUse.get(di).add(s);
  };
  const releaseSlot = (di, s) => { dockUse.get(di)?.delete(s); };
  const freeSlot = (di, from) => {
    for (let s = from; s < BERTH_SLOTS.length; s += 1) if (!slotTaken(di, s)) return s;
    return -1;
  };
  const berthAt = (p, navObj, comp, slot) => {
    const { r, a } = BERTH_SLOTS[slot] || BERTH_SLOTS[0];
    if (!r) return [p[0], p[1]];
    const stepA = (Math.PI * 2) / 12;
    for (let t = 0; t < 12; t += 1) {
      const ang = a + t * stepA;
      const x = p[0] + Math.cos(ang) * r;
      const y = p[1] + Math.sin(ang) * r;
      const k = grid.toCell(x, y);
      if (k >= 0 && navObj.nav[k] && navObj.comp[k] === comp) return [x, y];
    }
    return [p[0], p[1]];
  };

  const boats = [];
  const used = [];
  const farEnough = (p, minD) => used.every((q) =>
    Math.hypot(q[0] - p[0], q[1] - p[1]) >= minD);

  const mk = (key, idx, x, y) => {
    const type = boatAssets.types[key];
    const len = type.sizeM[0];
    const cruise = (CRUISE_KMH[key] || 3) * KMH;
    const clearance = key === 'large' ? 30 : key === 'medium' ? 15 : 8;
    const allowedComps = key === 'small'
      ? new Set([outerComp8, westComp8])
      : new Set([key === 'large' ? outerComp30 : outerComp15]);
    const b = {
      uid: `boat-${key}-${idx}`,
      key,
      type,
      len,
      beam: type.sizeM[1],
      clearance,
      allowedComps,
      cruise,
      speedMult: opts.speedMult ?? 10,
      spotIndex: idx,
      x, y,
      heading: 0,
      artDeg: 0,
      art: type.headings[0],
      phase: 'dock',
      until: 0,
      lastDock: -1,
      nextDock: -1,
      route: [],
      routeIdx: 0,
      routeTarget: null,
      speed: 0,
      wake: 0,
      stuck: 0,
      engine: 0,
    };
    b.cruise *= b.speedMult;
    b.heading = Math.atan2(1, 0.2); // 初始朝东偏南，出发时再改
    b.artDeg = Math.round(((b.heading * 180 / Math.PI) % 360 + 360) % 360 / 45) * 45 % 360;
    b.art = type.headings[b.artDeg] || type.headings[0];
    boats.push(b);
    used.push([x, y]);
    return b;
  };

  // 大船：湖滨出发，环线 湖滨 → 三潭 → 湖心亭 → 湖滨
  const large = mk('large', 0, largeDocks[0][0], largeDocks[0][1]);
  large.lastDock = 0;
  large.slot = 0;
  claimSlot(0, 0);
  large.nextDock = 1;
  large.until = 3;
  large.heading = Math.atan2(largeDocks[1][0] - large.x, -(largeDocks[1][1] - large.y));

  // 中船：三个不同码头出发，停 2–5 秒后各自随机下一站
  const mediumStarts = [0, 1, 2];
  mediumStarts.forEach((dockIdx, i) => {
    const slot = freeSlot(dockIdx + 1, 1); // mediumDocks 从 BOAT_DOCKS[1] 开始
    const p = berthAt(mediumDocks[dockIdx], nav15, outerComp15, slot);
    claimSlot(dockIdx + 1, slot);
    const b = mk('medium', i, p[0], p[1]);
    b.spotIndex = i + 1;
    b.lastDock = dockIdx;
    b.slot = slot;
    b.until = 2 + i * 1.5;
    const nextIdx = (dockIdx + 1 + i) % mediumDocks.length;
    const next = berthAt(mediumDocks[nextIdx], nav15, outerComp15, slot);
    b.heading = Math.atan2(next[0] - b.x, -(next[1] - b.y));
  });

  // 小船：6 艘外湖 + 4 艘西里湖；随机可航行格，彼此错开
  const pickCell = (comp, minD) => {
    const cells = nav8.cellsByComp[comp] || [];
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const k = cells[Math.floor(r() * cells.length)];
      const p = grid.cellCenter(k);
      if (farEnough(p, minD)) return p;
    }
    return grid.cellCenter(cells[0]);
  };
  for (let i = 0; i < 10; i += 1) {
    const comp = i < 6 ? outerComp8 : westComp8;
    const p = pickCell(comp, 42);
    const b = mk('small', i, p[0], p[1]);
    b.until = 0.5 + r() * 4;
    b.heading = r() * Math.PI * 2;
    b.artDeg = Math.round(((b.heading * 180 / Math.PI) % 360 + 360) % 360 / 45) * 45 % 360;
    b.art = b.type.headings[b.artDeg] || b.type.headings[0];
  }

  const fleet = {
    grid, nav8, nav15, nav30,
    boats,
    symbols: boatAssets.symbols || [],
    types: boatAssets.types,
    docks: BOAT_DOCKS,
    largeDocks,
    mediumDocks,
    outerComp8,
    westComp8,
    outerComp15,
    outerComp30,
    speedMult: opts.speedMult ?? 10,
    paused: false,
    time: 0,
    rng: r,
    setSpeedMult(m) {
      this.speedMult = clamp(Number(m) || 1, 0.1, 60);
      this.boats.forEach((b) => {
        b.speedMult = this.speedMult;
        b.cruise = (CRUISE_KMH[b.key] || 3) * KMH * this.speedMult;
      });
    },
    setPaused(p) { this.paused = !!p; },
    /**
     * view 有值时，视口（外扩 10%）外的船只按 1 Hz 推进位置：
     * 回到画面时位置是对的，但不需要每帧算 8 向贴图与尾迹。
     * _avoid 仍然全局跑一遍——避让要靠两船的相对位置，拆开会出现穿模。
     */
    update(dt, view) {
      if (this.paused) return;
      this.time += dt;
      this._avoid(dt);
      this.boats.forEach((b) => {
        const inside = !view || (b.x >= view.minX && b.x <= view.maxX
          && b.y >= view.minY && b.y <= view.maxY);
        if (inside) {
          b._offAcc = 0;
          this._step(b, dt);
          return;
        }
        b._offAcc = (b._offAcc || 0) + dt;
        if (b._offAcc >= 1) {
          const step = Math.min(4, b._offAcc);
          b._offAcc = 0;
          this._step(b, step);
        }
      });
    },
    _avoid() {
      const bs = this.boats;
      bs.forEach((b) => { b._ax = 0; b._ay = 0; b._slow = 1; });
      for (let i = 0; i < bs.length; i += 1) {
        for (let j = i + 1; j < bs.length; j += 1) {
          const a = bs[i];
          const c = bs[j];
          const dx = c.x - a.x;
          const dy = c.y - a.y;
          const d = Math.hypot(dx, dy) || 0.001;
          const sep = (a.len + c.len) / 2 + Math.max(8, Math.min(a.len, c.len));
          if (d >= sep * 1.6) continue;
          const w = (sep * 1.6 - d) / (sep * 1.6);
          const ux = dx / d;
          const uy = dy / d;
          a._ax -= ux * w * sep * 1.5;
          a._ay -= uy * w * sep * 1.5;
          c._ax += ux * w * sep * 1.5;
          c._ay += uy * w * sep * 1.5;
          if (d < sep * 1.25) {
            const slow = 0.25 + 0.75 * (d / (sep * 1.25));
            a._slow = Math.min(a._slow, slow);
            c._slow = Math.min(c._slow, slow);
          }
          // 真挤到一起时直接沿连线推开，保证至少一个船长
          if (d < sep) {
            const push = (sep - d) * 0.55;
            this._nudge(a, -ux * push, -uy * push);
            this._nudge(c, ux * push, uy * push);
          }
        }
      }
    },
    _nudge(b, dx, dy) {
      const nx = b.x + dx;
      const ny = b.y + dy;
      if (this._canSail(b, nx, ny)) { b.x = nx; b.y = ny; }
    },
    _canSail(b, x, y) {
      const navObj = ensureNav(grid, b.clearance);
      const k = grid.toCell(x, y);
      return k >= 0 && navObj.nav[k] === 1 && b.allowedComps.has(navObj.comp[k]);
    },
    _step(b, dt) {
      if (b.phase !== 'move') {
        b.speed = Math.max(0, b.speed - b.cruise * 2.2 * dt);
        if (this.time >= b.until) this._depart(b);
      } else {
        this._steer(b, dt);
      }
      // 尾迹：全速 1，停船 1 秒内淡出；吃水阴影在符号里单独保留
      const target = b.phase === 'move' ? Math.min(1, b.speed / Math.max(0.001, b.cruise)) : 0;
      if (target <= b.wake) b.wake = Math.max(target, b.wake - dt);
      else b.wake = Math.min(target, b.wake + dt / 0.35);
    },
    _steer(b, dt) {
      // 到路点就切下一个；走完就停靠/漂
      while (b.routeIdx < b.route.length) {
        const wp = b.route[b.routeIdx];
        const d = Math.hypot(wp[0] - b.x, wp[1] - b.y);
        if (d < Math.max(9, b.len * 0.45)) { b.routeIdx += 1; continue; }
        break;
      }
      if (b.routeIdx >= b.route.length) { this._arrive(b); return; }
      const wp = b.route[b.routeIdx];
      let dx = wp[0] - b.x;
      let dy = wp[1] - b.y;
      const dist = Math.hypot(dx, dy) || 0.001;
      dx += b._ax || 0;
      dy += b._ay || 0;

      const desired = Math.atan2(dx, -dy);
      const diff = wrapPi(desired - b.heading);
      const maxTurn = 30 * Math.PI / 180 * dt;
      b.heading = wrapPi(b.heading + clamp(diff, -maxTurn, maxTurn));

      let target = b.cruise * (Math.abs(diff) > 1.6 ? 0.18 : Math.abs(diff) > 0.9 ? 0.5 : 1);
      target *= b._slow || 1;
      if (dist < 34) target *= Math.max(0.16, dist / 34);
      const accel = b.cruise * 2.4;
      b.speed += clamp(target - b.speed, -accel * dt, accel * dt);
      if (b.speed < 0.02 * b.cruise) b.speed = 0;

      const step = b.speed * dt;
      const nx = b.x + Math.sin(b.heading) * step;
      const ny = b.y - Math.cos(b.heading) * step;
      if (this._canSail(b, nx, ny)) {
        b.x = nx; b.y = ny;
        b.stuck = 0;
      } else {
        // 贴边滑一下（先试只走 x 或只走 y），再不行就停船重规划
        if (this._canSail(b, nx, b.y)) { b.x = nx; }
        else if (this._canSail(b, b.x, ny)) { b.y = ny; }
        else {
          b.speed = 0;
          b.stuck += dt;
          if (b.stuck > 0.8) this._replan(b);
        }
      }

      // 低速卡住太久也重规划，避免在码头/岛角原地打转
      if (b.speed < 0.08 * b.cruise) b.stuck += dt;
      else b.stuck = Math.max(0, b.stuck - dt * 0.5);
      if (b.stuck > 4) this._replan(b);

      // 8 向贴图：转过的角度不足 22.5° 时不换图
      const deg = ((Math.round(((b.heading * 180 / Math.PI) % 360 + 360) % 360 / 45) * 45) % 360);
      if (deg !== b.artDeg) {
        b.artDeg = deg;
        b.art = b.type.headings[deg] || b.art;
      }
    },
    _arrive(b) {
      b.speed = 0;
      b.phase = 'dock';
      if (b.key === 'small') {
        if (this.rng() < 0.35) {
          b.phase = 'drift';
          b.until = this.time + DWELL.small[0] + this.rng() * (DWELL.small[1] - DWELL.small[0]);
        } else {
          b.until = this.time + 0.6 + this.rng() * 1.2;
        }
      } else if (b.key === 'large') {
        b.until = this.time + DWELL.large;
      } else {
        b.until = this.time + DWELL.medium[0] + this.rng() * (DWELL.medium[1] - DWELL.medium[0]);
      }
    },
    _replan(b) {
      b.stuck = 0;
      if (b.routeTarget) {
        const route = this._plan(b, b.routeTarget);
        if (route) { b.route = route; b.routeIdx = 1; b.phase = 'move'; return; }
      }
      b.phase = 'dock';
      b.until = this.time + 1.2;
    },
    _depart(b) {
      if (b.key === 'small') {
        const comps = [this.outerComp8, this.westComp8];
        const comp = comps[Math.floor(this.rng() * comps.length)];
        const cells = this.nav8.cellsByComp[comp] || [];
        let target = null;
        for (let t = 0; t < 30; t += 1) {
          const p = grid.cellCenter(cells[Math.floor(this.rng() * cells.length)]);
          if (Math.hypot(p[0] - b.x, p[1] - b.y) > 90) { target = p; break; }
        }
        if (!target) { b.phase = 'dock'; b.until = this.time + 1.2; return; }
        const route = this._plan(b, target);
        if (!route) { b.phase = 'dock'; b.until = this.time + 1.2; return; }
        b.route = route;
        b.routeIdx = 1;
        b.routeTarget = target;
        b.phase = 'move';
        return;
      }
      // 大船固定环线；中船随机选一个有空泊位的码头
      const docks = b.key === 'large' ? this.largeDocks : this.mediumDocks;
      const dockBase = b.key === 'large' ? 0 : 1; // largeDocks/mediumDocks 在 BOAT_DOCKS 里的起点
      let next = -1;
      let slot = 0;
      if (b.key === 'large') {
        next = (b.lastDock + 1) % this.largeDocks.length;
        slot = freeSlot(dockBase + next, 0);
      } else {
        // 先随机一轮，优先选没被别人占泊位的码头
        const order = this.mediumDocks.map((_, i) => i)
          .filter((i) => i !== b.lastDock)
          .sort(() => this.rng() - 0.5);
        for (const i of order) {
          const s = freeSlot(dockBase + i, 1);
          if (s > 0) { next = i; slot = s; break; }
        }
        if (next < 0) {
          do { next = Math.floor(this.rng() * this.mediumDocks.length); }
          while (next === b.lastDock && this.mediumDocks.length > 1);
          slot = Math.max(1, freeSlot(dockBase + next, 1));
        }
      }
      if (slot < 0) { b.until = this.time + 1.5; return; }
      const navObj = b.key === 'large' ? this.nav30 : this.nav15;
      const comp = b.key === 'large' ? this.outerComp30 : this.outerComp15;
      const target = b.key === 'large'
        ? [docks[next][0], docks[next][1]]
        : berthAt(docks[next], navObj, comp, slot);
      const route = this._plan(b, target);
      if (!route) { b.until = this.time + 1.5; return; }
      releaseSlot(dockBase + b.lastDock, b.slot);
      claimSlot(dockBase + next, slot);
      b.route = route;
      b.routeIdx = 1;
      b.routeTarget = target;
      b.slot = slot;
      b.lastDock = next;
      b.nextDock = (next + 1) % docks.length;
      b.phase = 'move';
    },
    _plan(b, target) {
      const navObj = ensureNav(grid, b.clearance);
      const s = nearestCell(grid, navObj, b.x, b.y, b.allowedComps);
      const g = nearestCell(grid, navObj, target[0], target[1], b.allowedComps);
      if (s < 0 || g < 0) return null;
      if (navObj.comp[s] !== navObj.comp[g]) return null;
      const cells = aStar(grid, navObj, s, g);
      if (!cells) return null;
      const pts = smoothPath(grid, navObj, cells, b.clearance);
      if (!pts.length) return null;
      const route = [[b.x, b.y], ...pts];
      // 终点用真实目标点，保证船停在码头边而不是网格中心
      route[route.length - 1] = [target[0], target[1]];
      return route;
    },
    report() {
      const byType = { large: 0, medium: 0, small: 0 };
      this.boats.forEach((b) => { byType[b.key] += 1; });
      return {
        count: this.boats.length,
        byType,
        speedMult: this.speedMult,
        paused: this.paused,
        time: +this.time.toFixed(2),
        grid: { cell: grid.cell, nx: grid.nx, ny: grid.ny, minX: +grid.minX.toFixed(0), minY: +grid.minY.toFixed(0) },
        components: {
          large: this.outerComp30, medium: this.outerComp15,
          smallOuter: this.outerComp8, smallWest: this.westComp8,
          sizes8: this.nav8.cellsByComp.map((c) => c.length),
          sizes15: this.nav15.cellsByComp.map((c) => c.length),
          sizes30: this.nav30.cellsByComp.map((c) => c.length),
        },
        docks: this.docks.map((d) => ({ id: d.id, name: d.name, p: d.p })),
        boats: this.boats.map((b) => ({
          uid: b.uid, type: b.key, x: +b.x.toFixed(1), y: +b.y.toFixed(1),
          heading: +(b.heading * 180 / Math.PI).toFixed(1),
          artDeg: b.artDeg, phase: b.phase,
          speedKmh: +(b.speed / KMH).toFixed(2),
          realSpeedKmh: +(b.speed / KMH / Math.max(0.001, this.speedMult)).toFixed(2),
          wake: +b.wake.toFixed(2),
          routeLen: b.route.length, routeIdx: b.routeIdx,
          clearance: b.clearance, len: b.len,
        })),
      };
    },
  };

  return fleet;
}
