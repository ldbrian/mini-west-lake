/**
 * 沿湖道路车辆：资产加载 + 路网行驶模拟
 * ------------------------------------------------------------------
 * 这个模块做三件事：
 *   1. 从 assets/xihu-v1/assets/cars/cars.json 读 9 种车 × 8 个航向，
 *      每张 SVG 只建一个 <symbol>；渲染器用 <use> 复用。
 *   2. 把程序生成的道路层（scene.roads：北山街 / 湖滨路 / 南山路 / 杨公堤）
 *      拼成有向路网：双向各一条车道，车道中心距路中线 1.8 m，靠右行驶。
 *   3. 车辆模拟：私家车/SUV/出租车随机选下一段路，公交固定环线停站 15 s，
 *      观光车沿湖停 20 s；同车道跟车、不超车。
 *
 * 重要口径：
 *   - 素材 8 px/m，渲染 scale(0.125)，锚点是车辆中心地面，逐图从 cars.json 读。
 *   - 不旋转图片，按行驶方向取 8 张里最近的一张（22.5° 边界）。
 *   - 速度用真实值，再乘与船共用的演示倍率（默认 ×10）。
 *   - 车只跑在这 4 条沿湖机动车道上；苏堤/白堤不在路网里。
 */
import { buildSymbol } from './assets-v1.js';

const BASE = 'assets/xihu-v1/assets/cars/';
const KMH = 1 / 3.6;

/** 车辆分组：数量、可选车型、真实航速 */
const FLEET_SPEC = [
  // 18 辆：私家车四色随机 8、SUV 3、出租 3、公交 2、观光车 2。
  // 全湖档（0.20 px/m）一辆私家车只有 0.9 px，原本 41 辆也只是噪点，
  // 减量后每个分档里同屏车辆数更接近真实路况，动态层也更轻。
  { group: 'sedan', count: 8, models: ['sedan_white', 'sedan_silver', 'sedan_red', 'sedan_blue'], kmh: 30 },
  { group: 'suv', count: 3, models: ['suv_black', 'suv_grey'], kmh: 30 },
  { group: 'taxi', count: 3, models: ['taxi'], kmh: 30 },
  { group: 'bus', count: 2, models: ['bus_city'], kmh: 25 },
  { group: 'cart', count: 2, models: ['cart_sightseeing'], kmh: 15 },
];

const CRUISE_KMH = Object.fromEntries(FLEET_SPEC.map((s) => [s.group, s.kmh]));
const LANE_OFFSET = 1.8;   // 车道中心距路中心线（米）
const FOLLOW_GAP = 6;      // 同车道前后车最小净距（米）
const TURN_RATE = Math.PI; // 航向角最大变化 180°/s（弯道平滑，不甩头）

/** mulberry32：确定性随机，保证每次加载车位/路线一致 */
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
const dist2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const wrapPi = (a) => {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
};

// ------------------------------------------------------------------
// 资产加载
// ------------------------------------------------------------------

/** 从 cars.json + 72 张 SVG 建 symbol；返回 types / symbols / manifest */
export async function loadCars() {
  const res = await fetch(`${BASE}cars.json`, { cache: 'no-store' });
  if (!res.ok) throw new Error('cars.json 加载失败');
  const manifest = await res.json();

  const types = {};
  const symbols = [];
  await Promise.all(manifest.map(async (entry) => {
    const key = entry.name.replace(/^car_/, '').replace(/^bus_/, 'bus_')
      .replace(/^cart_/, 'cart_').replace(/_01$/, '');
    const pxPerM = Number(entry.draw_px_per_m) || 8;
    const headings = {};
    await Promise.all(Object.entries(entry.headings).map(async ([deg, h]) => {
      const svgRes = await fetch(BASE + h.file, { cache: 'no-store' });
      if (!svgRes.ok) throw new Error(`${h.file} 加载失败`);
      const { symbol, id } = buildSymbol(h.file, await svgRes.text());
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
      headings,
      headingList: Object.keys(headings).map(Number).sort((a, b) => a - b),
    };
  }));

  return { types, symbols, manifest };
}

// ------------------------------------------------------------------
// 折线工具
// ------------------------------------------------------------------

function cumLengths(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i += 1) {
    cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  return cum;
}

export function pointAtArc(pts, cum, s) {
  const total = cum[cum.length - 1];
  const d = clamp(s, 0, total);
  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= d) lo = mid;
    else hi = mid;
  }
  const segLen = cum[hi] - cum[lo] || 1;
  const t = (d - cum[lo]) / segLen;
  const a = pts[lo];
  const b = pts[hi];
  return {
    p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
    dir: [b[0] - a[0], b[1] - a[1]],
    seg: lo,
    t,
  };
}

function sliceArc(pts, cum, s0, s1) {
  const out = [pointAtArc(pts, cum, s0).p];
  for (let i = 0; i < pts.length; i += 1) {
    if (cum[i] > s0 + 1e-6 && cum[i] < s1 - 1e-6) out.push(pts[i]);
  }
  out.push(pointAtArc(pts, cum, s1).p);
  return out;
}

/** 点到折线的最近点（返回距离、段号、段内参数、垂足） */
export function nearestOnPolyline(pts, p) {
  let best = { d: Infinity, seg: 0, t: 0, p: pts[0] };
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const L2 = dx * dx + dy * dy || 1;
    let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2;
    t = clamp(t, 0, 1);
    const q = [a[0] + dx * t, a[1] + dy * t];
    const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (d < best.d) best = { d, seg: i, t, p: q };
  }
  return best;
}

/** 折线整体向右平移（右 = 行进方向顺时针 90°；屏幕坐标 x 东、y 南） */
function offsetRight(pts, off) {
  const n = pts.length;
  return pts.map((p, i) => {
    let dx;
    let dy;
    if (i === 0) {
      dx = pts[1][0] - p[0];
      dy = pts[1][1] - p[1];
    } else if (i === n - 1) {
      dx = p[0] - pts[i - 1][0];
      dy = p[1] - pts[i - 1][1];
    } else {
      dx = pts[i + 1][0] - pts[i - 1][0];
      dy = pts[i + 1][1] - pts[i - 1][1];
    }
    const l = Math.hypot(dx, dy) || 1;
    return [p[0] - (dy / l) * off, p[1] + (dx / l) * off];
  });
}

// ------------------------------------------------------------------
// 路网：端点聚类 → 把 T 形接入点切成节点 → 双向车道
// ------------------------------------------------------------------

/**
 * 生成有向路网。
 *   roads: [{ id, name, pts: [[x,y], …], width }]
 * 返回 { nodes, lanes, segments, nodeById }
 *   lane = { id, roadId, roadName, dir, pts, cum, len, from, to }
 */
export function buildRoadGraph(roads, opts = {}) {
  const laneOffset = opts.laneOffset ?? LANE_OFFSET;
  const joinR = opts.joinR ?? 22;
  const projectR = opts.projectR ?? 26;
  const nodes = [];
  const mkNode = (p) => {
    const node = { id: `n${nodes.length}`, p: [p[0], p[1]], out: [] };
    nodes.push(node);
    return node;
  };

  // 1) 每条路的两个端点各自一个节点；端点之间相距 ≤ joinR 的用短连接线接上
  const endpoints = [];
  roads.forEach((road) => {
    road.aNode = mkNode(road.pts[0]);
    road.eNode = mkNode(road.pts[road.pts.length - 1]);
    endpoints.push({ road, node: road.aNode, p: road.pts[0] });
    endpoints.push({ road, node: road.eNode, p: road.pts[road.pts.length - 1] });
  });

  const links = [];
  const linkKeys = new Set();
  const addLink = (a, b, pts) => {
    const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
    if (linkKeys.has(key)) return;
    linkKeys.add(key);
    links.push({ a, b, pts: [pts[0], pts[pts.length - 1]] });
  };
  for (let i = 0; i < endpoints.length; i += 1) {
    for (let j = i + 1; j < endpoints.length; j += 1) {
      const e1 = endpoints[i];
      const e2 = endpoints[j];
      if (e1.road === e2.road) continue;
      const d = dist2(e1.p, e2.p);
      if (d <= joinR) addLink(e1.node, e2.node, [e1.p, e2.p]);
    }
  }

  // 2) 端点落在另一条路中间（T 形口）：切分目标路，再用连接线接过去
  const splits = new Map(roads.map((r) => [r, []]));
  endpoints.forEach((ep) => {
    // 已经有端点对端点的连接，就不再额外切一条 T 形口
    if (links.some((l) => l.a === ep.node || l.b === ep.node)) return;
    roads.forEach((other) => {
      if (other === ep.road) return;
      const near = nearestOnPolyline(other.pts, ep.p);
      if (near.d > projectR) return;
      let target;
      if (near.t <= 1e-3) target = other.aNode;
      else if (near.t >= 1 - 1e-3) target = other.eNode;
      else {
        target = mkNode(near.p);
        const cum = cumLengths(other.pts);
        const s = cum[near.seg] + (cum[near.seg + 1] - cum[near.seg]) * near.t;
        splits.get(other).push({ s, node: target });
      }
      if (target !== ep.node) addLink(ep.node, target, [ep.p, near.p]);
    });
  });

  // 3) 按切分点把每条路切成子段
  const segments = [];
  roads.forEach((road) => {
    const cum = cumLengths(road.pts);
    const total = cum[cum.length - 1];
    const brk = [
      { s: 0, node: road.aNode },
      { s: total, node: road.eNode },
      ...splits.get(road).filter((sp) => sp.s > 0.5 && sp.s < total - 0.5),
    ].sort((a, b) => a.s - b.s);
    // 同一位置只留一个节点
    const uniq = [];
    brk.forEach((b) => {
      if (!uniq.length || b.s - uniq[uniq.length - 1].s > 0.5) uniq.push(b);
    });
    if (uniq[uniq.length - 1].s < total - 0.5) uniq.push({ s: total, node: road.eNode });

    for (let i = 0; i < uniq.length - 1; i += 1) {
      const s0 = uniq[i].s;
      const s1 = uniq[i + 1].s;
      if (s1 - s0 < 1) continue;
      const pts = sliceArc(road.pts, cum, s0, s1);
      // 端点贴到节点位置，避免路口处出现几米横跳
      pts[0] = [uniq[i].node.p[0], uniq[i].node.p[1]];
      pts[pts.length - 1] = [uniq[i + 1].node.p[0], uniq[i + 1].node.p[1]];
      segments.push({
        roadId: road.id,
        roadName: road.name,
        width: road.width,
        aNode: uniq[i].node,
        bNode: uniq[i + 1].node,
        pts,
        s0,
        s1,
      });
    }
  });

  // 3b) 路口连接线也作为子段（双向），让车能平滑过路口而不是横跳
  links.forEach((lk, i) => {
    segments.push({
      roadId: `link-${i}`,
      roadName: '路口',
      width: 8,
      aNode: lk.a,
      bNode: lk.b,
      pts: lk.pts,
      s0: 0,
      s1: dist2(lk.pts[0], lk.pts[lk.pts.length - 1]),
      link: true,
    });
  });

  // 4) 每个子段两条车道（正向 / 反向），各自靠右偏 1.8 m
  const lanes = [];
  segments.forEach((seg, si) => {
    [1, -1].forEach((dir) => {
      const src = dir > 0 ? seg.pts : [...seg.pts].reverse();
      const pts = offsetRight(src, laneOffset);
      const lane = {
        id: `${seg.roadId}-${si}-${dir > 0 ? 'f' : 'r'}`,
        roadId: seg.roadId,
        roadName: seg.roadName,
        width: seg.width,
        link: !!seg.link,
        dir,
        pts,
        cum: cumLengths(pts),
        len: 0,
        from: dir > 0 ? seg.aNode : seg.bNode,
        to: dir > 0 ? seg.bNode : seg.aNode,
        segIndex: si,
      };
      lane.len = lane.cum[lane.cum.length - 1];
      if (lane.len < 0.5) return;
      lanes.push(lane);
      lane.from.out.push(lane);
    });
  });

  return { nodes, lanes, segments, nodeById: new Map(nodes.map((n) => [n.id, n])) };
}

/** 车辆在车道某处的世界坐标 / 行进方向 */
export function lanePose(lane, s) {
  const at = pointAtArc(lane.pts, lane.cum, s);
  return { x: at.p[0], y: at.p[1], dx: at.dir[0], dy: at.dir[1] };
}

/** 车道（或线段）方向转成「0=北、顺时针」的航向角 */
export function headingDeg(dx, dy) {
  return ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
}

function laneStartHeading(lane) {
  const p = lanePose(lane, 0);
  return Math.atan2(p.dy, p.dx);
}

function laneEndHeading(lane) {
  const p = lanePose(lane, lane.len);
  return Math.atan2(p.dy, p.dx);
}

/** 在路口选下一段：straight 优先直行，random 随机；禁止原地掉头 */
export function nextLaneAt(node, incoming, mode = 'straight', r = Math.random) {
  const back = (l) => l.roadId === incoming.roadId && l.dir === -incoming.dir;
  let cand = node.out.filter((l) => !back(l));
  if (!cand.length) cand = node.out.filter((l) => l !== incoming);
  if (!cand.length) return null;
  if (mode === 'random') return cand[Math.floor(r() * cand.length) % cand.length];
  const inH = laneEndHeading(incoming);
  let best = cand[0];
  let bestD = Infinity;
  cand.forEach((l) => {
    const d = Math.abs(wrapPi(laneStartHeading(l) - inH));
    if (d < bestD) { bestD = d; best = l; }
  });
  return best;
}

/**
 * 从一条车道出发，每次尽量直行，绕回自己 → 固定环线。
 * 用于公交 / 观光车。
 */
export function traceLoop(graph, startLane, maxSteps = 500) {
  const loop = [startLane];
  let cur = startLane;
  for (let i = 0; i < maxSteps; i += 1) {
    const next = nextLaneAt(cur.to, cur, 'straight');
    if (!next) return null;
    if (next === startLane) return loop;
    loop.push(next);
    cur = next;
  }
  return null;
}

/** 把世界点吸附到环线上，返回 { laneIndex, s }；用于公交站 / 景点站位 */
export function snapToLoop(loop, p) {
  let best = null;
  loop.forEach((lane, i) => {
    const near = nearestOnPolyline(lane.pts, p);
    if (!best || near.d < best.d) {
      const s = lane.cum[near.seg] + (lane.cum[near.seg + 1] - lane.cum[near.seg]) * near.t;
      best = { d: near.d, laneIndex: i, s };
    }
  });
  return best;
}

// ------------------------------------------------------------------
// 车辆模拟
// ------------------------------------------------------------------

/** 公交站：沿北岸 / 东岸 / 南岸的虚拟站点（没有站牌模型，位置取地标岸边） */
/**
 * 站点不写地标本身（平湖秋月在孤山南岸、离任何车道都 400 m 以上），
 * 而是写「路边的站位」——由车道吸附后落在最近的环线车道上，误差都是几十米。
 */
const BUS_STOPS = [
  { name: '断桥', p: [240, -1730] },      // 北山街 · 断桥东
  { name: '岳庙', p: [-1427, -887] },     // 北山街 · 岳庙正门
  { name: '曲院风荷', p: [-1033, -1004] }, // 北山街 · 杨公堤北口
  { name: '湖滨', p: [1030, -350] },      // 南山路 · 湖滨公园
  { name: '净寺', p: [330, 1560] },       // 南山路 · 雷峰塔北侧
  { name: '杨公堤南', p: [-1330, 1370] },  // 杨公堤 · 花港西侧
];

/** 观光车站：环湖六个景点，站位同上 */
const SIGHT_STOPS = BUS_STOPS.map((s) => ({ ...s }));

const BUS_DWELL = 15;
const CART_DWELL = 20;

function modelKeyOf(name) {
  return name
    .replace(/^car_/, '')
    .replace(/^bus_/, 'bus_')
    .replace(/^cart_/, 'cart_')
    .replace(/_01$/, '');
}

/**
 * 创建车辆编队。
 *   carAssets: loadCars() 的结果
 *   scene:     buildScene() 的结果（只读 roads）
 *   opts:      { speedMult, seed, roadIds }
 */
export function createCarFleet(carAssets, scene, opts = {}) {
  const seed = opts.seed || 20261214;
  const r = rng(seed);
  const speedMult = opts.speedMult ?? 10;
  // noCars：孤山路连接段这种死胡同不进行车道（车开进去就出不来）
  const roads = (scene.roads || []).filter((rd) => !rd.noCars
    && (!opts.roadIds || opts.roadIds.includes(rd.id)));
  if (!roads.length) throw new Error('没有可通车道路');
  const graph = buildRoadGraph(roads, { laneOffset: LANE_OFFSET });
  const lanes = graph.lanes;

  // 固定环线：取北山街上一段靠东的车道作为起点，尽量直行绕湖一周
  const startLane = lanes.find((l) => l.roadId === 'beishan' && l.dir > 0)
    || lanes.find((l) => l.dir > 0) || lanes[0];
  const loop = traceLoop(graph, startLane) || lanes;

  const typeFor = (model) => carAssets.types[modelKeyOf(model)] || carAssets.types[model];
  const modelInfo = (model) => {
    const type = typeFor(model);
    const group = type.name.startsWith('car_sedan') ? 'sedan'
      : type.name.startsWith('car_suv') ? 'suv'
        : type.name.startsWith('car_taxi') ? 'taxi'
          : type.name.startsWith('bus_') ? 'bus' : 'cart';
    return { type, group };
  };

  const cars = [];
  const laneUse = new Map(); // lane.id -> [{ s, len }]
  const laneList = (lane) => {
    if (!laneUse.has(lane.id)) laneUse.set(lane.id, []);
    return laneUse.get(lane.id);
  };
  const roomAt = (lane, s, len) => laneList(lane).every((o) =>
    Math.abs(o.s - s) > (o.len + len) / 2 + 10);
  const claim = (lane, s, len) => { laneList(lane).push({ s, len }); };

  const pickSpawn = (lane, len) => {
    for (let i = 0; i < 30; i += 1) {
      const s = lane.len * (0.05 + r() * 0.9);
      if (roomAt(lane, s, len)) return s;
    }
    return lane.len * 0.5;
  };

  const mkCar = (model, group, idx, lane, s) => {
    const { type } = modelInfo(model);
    const len = type.sizeM[0];
    const car = {
      uid: `car-${group}-${idx}`,
      key: group,
      model,
      type,
      len,
      beam: type.sizeM[1],
      lane,
      s,
      routeIdx: 0,
      route: null,
      cruise: (CRUISE_KMH[group] || 30) * KMH * speedMult,
      speedMult,
      speed: 0,
      heading: 0,
      artDeg: 0,
      art: type.headings[0],
      phase: 'move',
      dwellUntil: 0,
      cycle: 0,
      lastStop: -1,
      x: 0,
      y: 0,
      stops: [],
    };
    const pose = lanePose(lane, s);
    car.x = pose.x;
    car.y = pose.y;
    car.heading = Math.atan2(pose.dy, pose.dx);
    const deg = Math.round(headingDeg(pose.dx, pose.dy) / 45) * 45 % 360;
    car.artDeg = deg;
    car.art = type.headings[deg] || type.headings[0];
    cars.push(car);
    claim(lane, s, len);
    return car;
  };

  // 固定环线的公交站 / 景点站位
  const stopSet = (list) => list.map((sp) => {
    const snap = snapToLoop(loop, sp.p);
    return { ...sp, laneIndex: snap ? snap.laneIndex : 0, s: snap ? snap.s : 0, d: snap ? snap.d : 0 };
  }).filter((sp) => sp.d < 800).sort((a, b) => a.laneIndex - b.laneIndex || a.s - b.s);

  const busStops = stopSet(BUS_STOPS);
  const sightStops = stopSet(SIGHT_STOPS);

  // 先放公交：3 辆均匀分布在环线上，固定线路
  FLEET_SPEC.filter((s) => s.group === 'bus').forEach((spec) => {
    for (let i = 0; i < spec.count; i += 1) {
      const model = spec.models[0];
      const type = typeFor(model);
      const len = type.sizeM[0];
      const laneIdx = Math.floor((loop.length * i) / spec.count);
      const lane = loop[laneIdx];
      const s = lane.len * 0.25;
      const car = mkCar(model, 'bus', i, lane, s);
      car.route = loop;
      car.routeIdx = laneIdx;
      car.stops = busStops;
      car.phase = 'move';
    }
  });

  // 观光车：4 辆沿环线，停主要景点 20 s
  FLEET_SPEC.filter((s) => s.group === 'cart').forEach((spec) => {
    for (let i = 0; i < spec.count; i += 1) {
      const model = spec.models[0];
      const type = typeFor(model);
      const len = type.sizeM[0];
      const laneIdx = Math.floor((loop.length * (i + 0.5)) / spec.count) % loop.length;
      const lane = loop[laneIdx];
      let spot = null;
      for (let attempt = 0; attempt < 30 && !spot; attempt += 1) {
        const s = lane.len * (0.1 + r() * 0.8);
        if (roomAt(lane, s, len)) spot = s;
      }
      const car = mkCar(model, 'cart', i, lane, spot ?? lane.len * 0.5);
      car.route = loop;
      car.routeIdx = laneIdx;
      car.stops = sightStops;
    }
  });

  // 私家车 / SUV / 出租车：随机车道 + 随机位置
  const randomLanes = lanes.filter((l) => !l.link && l.len > 30);
  FLEET_SPEC.filter((s) => !['bus', 'cart'].includes(s.group)).forEach((spec) => {
    for (let i = 0; i < spec.count; i += 1) {
      const model = spec.models[Math.floor(r() * spec.models.length) % spec.models.length];
      const type = typeFor(model);
      const len = type.sizeM[0];
      let placed = null;
      for (let attempt = 0; attempt < 40 && !placed; attempt += 1) {
        const lane = randomLanes[Math.floor(r() * randomLanes.length) % randomLanes.length];
        const s = pickSpawn(lane, len);
        if (roomAt(lane, s, len)) placed = { lane, s };
      }
      const spot = placed || { lane: randomLanes[0], s: randomLanes[0].len * 0.5 };
      const car = mkCar(model, spec.group, i, spot.lane, spot.s);
      car.speed = car.cruise * 0.7;
    }
  });

  // 跟车：每帧按车道分组，找前车
  const byLane = () => {
    const map = new Map();
    cars.forEach((c) => {
      if (!map.has(c.lane.id)) map.set(c.lane.id, []);
      map.get(c.lane.id).push(c);
    });
    map.forEach((list) => list.sort((a, b) => a.s - b.s));
    return map;
  };

  const fleet = {
    graph,
    lanes,
    loop,
    cars,
    busStops,
    sightStops,
    symbols: carAssets.symbols || [],
    types: carAssets.types,
    speedMult,
    paused: false,
    time: 0,
    rng: r,
    laneOffset: LANE_OFFSET,
    setSpeedMult(m) {
      this.speedMult = clamp(Number(m) || 1, 0.1, 60);
      cars.forEach((c) => {
        c.speedMult = this.speedMult;
        c.cruise = (CRUISE_KMH[c.key] || 30) * KMH * this.speedMult;
      });
    },
    setPaused(p) { this.paused = !!p; },

    /**
     * 车辆不做视口裁剪：跟车和路口入口净空必须看到整条车道上的车，
     * 拆开会出现穿模。18 辆车的模拟只有几百次比较，代价远小于一次重绘；
     * 省下来的是绘制——canvas 运动层只画视口内的车。
     */
    update(dt) {
      if (this.paused) return;
      this.time += dt;
      const groups = byLane();

      cars.forEach((car) => {
        // 1) 停站：到点停车，时间到再走
        if (car.phase === 'dwell') {
          car.speed = 0;
          if (this.time >= car.dwellUntil) {
            car.phase = 'move';
            car.stopName = null;
          }
          return;
        }

        // 2) 跟车：同一车道上，前车太近就减速，绝不超车。
        //    制动距离随速度平方增长：×10 演示时车速 69 m/s，只看「1.8 倍车距」
        //    会直接追尾（实测净距 -8.4 m）。所以触发距离里加上 brake。
        const list = groups.get(car.lane.id) || [];
        const idx = list.indexOf(car);
        const lead = idx >= 0 ? list[idx + 1] : null;
        const accel = 5 * car.speedMult;
        let target = car.cruise;
        let need = 0;
        if (lead) {
          const gap = lead.s - car.s;
          need = (car.len + lead.len) / 2 + FOLLOW_GAP;
          const brake = (car.speed * car.speed) / (2 * accel) * 1.25;
          if (gap < need * 1.8 + brake) {
            const ratio = clamp((gap - need * 0.6) / (need * 1.2 + brake), 0, 1);
            target = Math.min(target, car.cruise * ratio);
            if (gap < need + brake) target = 0;
          }
        }

        if (car.speed < target) car.speed = Math.min(target, car.speed + accel * dt);
        else car.speed = Math.max(target, car.speed - accel * 2 * dt);

        // 3) 沿车道前进，走完换下一段
        let move = car.speed * dt;
        let guard = 0;
        while (move > 0 && guard < 8) {
          guard += 1;
          const remain = car.lane.len - car.s;
          if (move < remain) {
            car.s += move;
            move = 0;
          } else {
            move -= remain;
            car.s = car.lane.len;
            const next = this._nextLane(car);
            if (!next) {
              this._respawn(car);
              move = 0;
              break;
            }
            // 路口汇入净空：目标车道入口 follow 距离内还有车就停在车道末端等，
            // 否则两车会在路口叠成一团（初测最近 -11.8 m）。
            if (!this._entryClear(car, next)) {
              car.s = car.lane.len;
              car.speed = 0;
              move = 0;
              break;
            }
            car.lane = next;
            car.s = 0;
            if (car.route) {
              car.routeIdx = (car.routeIdx + 1) % car.route.length;
              if (car.routeIdx === 0) car.cycle += 1;
            } else car.routeIdx = 0;
            car.lastStop = -1;
          }
        }
        // 硬约束：同一车道（没在循环里换道）就绝不越过前车车尾。
        // 上一帧的取整/大 dt 可能留下一点重叠，这里顺手把它压回合法间距。
        if (lead && car.lane === lead.lane && car.s > lead.s - need) {
          car.s = Math.max(0, lead.s - need);
          car.speed = Math.min(car.speed, lead.speed);
        }

        if (car.route && car.speed > 0) this._maybeStop(car);

        // 4) 位置 / 航向 / 贴图
        const pose = lanePose(car.lane, car.s);
        car.x = pose.x;
        car.y = pose.y;
        const targetH = Math.atan2(pose.dy, pose.dx);
        const dh = wrapPi(targetH - car.heading);
        const maxTurn = TURN_RATE * dt;
        car.heading += clamp(dh, -maxTurn, maxTurn);
        const deg = Math.round(headingDeg(Math.cos(car.heading), Math.sin(car.heading)) / 45) * 45 % 360;
        if (deg !== car.artDeg) {
          car.artDeg = deg;
          car.art = car.type.headings[deg] || car.type.headings[0];
        }
      });
    },

    _nextLane(car) {
      if (car.route) return car.route[(car.routeIdx + 1) % car.route.length];
      const next = nextLaneAt(car.lane.to, car.lane, 'random', this.rng);
      return next;
    },

    /** 入口净空：目标车道从入口起 need 米内不能有车，避免汇入时重叠 */
    _entryClear(car, next) {
      const need = car.len + FOLLOW_GAP + 2;
      return cars.every((o) => o === car || o.lane !== next || o.s >= need);
    },

    _maybeStop(car) {
      const stops = car.stops || [];
      for (let i = 0; i < stops.length; i += 1) {
        const st = stops[i];
        if (st.laneIndex !== car.routeIdx) continue;
        if (car.s < st.s || car.s > st.s + 8) continue;
        const key = car.cycle * 100 + i;
        if (car.lastStop === key) continue;
        car.lastStop = key;
        car.phase = 'dwell';
        car.speed = 0;
        car.dwellUntil = this.time + (car.key === 'bus' ? BUS_DWELL : CART_DWELL);
        car.dwellStart = this.time;
        car.stopName = st.name;
        return;
      }
    },

    /**
     * 掉头/断头路重投：不能直接丢在随机位置——实测会正好砸在停站公交身上
     * （净距 -8.4 m）。这里按「同车道前后 len/2 + 跟车间距」检查空位。
     */
    _respawn(car) {
      const roadsOnly = this.lanes.filter((l) => !l.link && l.len > 30);
      const room = (lane, s) => cars.every((o) => o === car || o.lane !== lane
        || Math.abs(o.s - s) >= (o.len + car.len) / 2 + FOLLOW_GAP + 2);
      const place = (lane, s) => {
        car.lane = lane;
        car.s = s;
        car.route = null;
        car.routeIdx = 0;
        car.heading = laneStartHeading(lane);
        car.speed = car.cruise * 0.6;
      };
      for (let attempt = 0; attempt < 60; attempt += 1) {
        const lane = roadsOnly[Math.floor(this.rng() * roadsOnly.length) % roadsOnly.length];
        const s = lane.len * (0.05 + this.rng() * 0.9);
        if (!room(lane, s)) continue;
        place(lane, s);
        return;
      }
      // 兜底：从车道入口往里找第一个能放下的位置，车道全满就贴在入口
      for (const lane of roadsOnly) {
        for (let s = lane.len * 0.05; s < lane.len * 0.95; s += (car.len + FOLLOW_GAP) * 1.5) {
          if (room(lane, s)) { place(lane, s); return; }
        }
      }
      place(roadsOnly[0], roadsOnly[0].len * 0.05);
    },

    report() {
      return {
        total: cars.length,
        byGroup: FLEET_SPEC.reduce((m, s) => {
          m[s.group] = cars.filter((c) => c.key === s.group).length;
          return m;
        }, {}),
        speedMult: this.speedMult,
        lanes: this.lanes.length,
        nodes: this.graph.nodes.length,
        loopLanes: this.loop.length,
        roadLengthM: roads.reduce((n, rd) => n + rd.lengthM, 0),
        busStops: this.busStops.map((s) => s.name),
        sightStops: this.sightStops.map((s) => s.name),
        cars: cars.map((c) => ({
          uid: c.uid,
          key: c.key,
          model: c.model,
          x: +c.x.toFixed(2),
          y: +c.y.toFixed(2),
          lane: c.lane.roadName,
          dir: c.lane.dir,
          s: +c.s.toFixed(1),
          headingDeg: +headingDeg(Math.cos(c.heading), Math.sin(c.heading)).toFixed(1),
          artDeg: c.artDeg,
          speedKmh: +(c.speed / KMH).toFixed(1),
          realSpeedKmh: +(c.speed / KMH / Math.max(0.001, this.speedMult)).toFixed(1),
          phase: c.phase,
          stopName: c.stopName || null,
        })),
      };
    },
  };

  return fleet;
}
