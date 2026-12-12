/**
 * 世界骨架矢量数据
 * ------------------------------------------------------------------
 * v0.3 起，水域与堤岸几何不再手工平滑，而是从真实底图提取：
 *   tools/extract-geometry.mjs → src/data/geo-extracted.js
 * 提取源为 assets/basemap（OSM 栅格），仅作「几何真源」，不作为产品底图。
 *
 * 这样做的原因：v0.1 的 22 点手工岸线在叠加真实底图后可见 50–500 m 偏差
 * （三潭印月岛整体东移约 500 m），两层永远对不上。底图到位的意义不是
 * 多一张图，而是给了骨架一个可校准的参照系。
 *
 * 精度分级（v0.3）：
 *   水域 / 岛 / 苏堤白堤 —— 提取级（±10 m，源自底图像素）
 *   山体 / 主干道         —— 示意级（数十至数百米，尚未提取，见文档「下一步」）
 *   杭州疆域 / 街区肌理    —— 示意级（公里）
 */
import { geoPath, lonlat, polyline, smoothPoints } from '../geo.js';
import { ANCHORS } from './anchors.js';
import { GEO_EXTRACTED as GEO } from './geo-extracted.js';

const poi = ANCHORS.poi;
const her = ANCHORS.heritage;

/** 杭州疆域层：市域示意轮廓 + 钱塘江真实走向 + 区位点 */
const regionFrame = {
  outline: geoPath([
    [119.98, 30.28], [120.03, 30.36], [120.11, 30.42], [120.22, 30.45],
    [120.32, 30.46], [120.40, 30.41], [120.45, 30.34], [120.43, 30.24],
    [120.36, 30.17], [120.27, 30.12], [120.17, 30.06], [120.08, 30.09],
    [120.02, 30.18],
  ], true, 0.7),
  river: geoPath([
    [120.08, 30.155], [120.115, 30.175], [120.135, 30.193],
    [120.170, 30.215], [120.205, 30.238], [120.240, 30.258],
    [120.285, 30.290], [120.330, 30.318], [120.380, 30.345],
    [120.425, 30.365],
  ], false, 0.85),
  places: [
    { name: '西湖', at: lonlat(poi.westLakeCenter.lon, poi.westLakeCenter.lat), primary: true },
    { name: '武林', at: lonlat(poi.wulin.lon, poi.wulin.lat) },
    { name: '钱江新城', at: lonlat(120.211, 30.243) },
    { name: '滨江', at: lonlat(poi.binjiang.lon, poi.binjiang.lat) },
    { name: '拱墅', at: lonlat(120.145, 30.310) },
    { name: '临平', at: lonlat(poi.linping.lon, poi.linping.lat) },
    { name: '杭州东站', at: lonlat(poi.eastRailway.lon, poi.eastRailway.lat) },
  ],
};

/** 规则街区网格（装饰肌理，不表达真实地块） */
function gridBlocks(lon0, lat0, cols, rows, stepLon, stepLat) {
  const blocks = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const lo = lon0 + c * stepLon + 0.0004;
      const la = lat0 - r * stepLat - 0.0004;
      const w = stepLon - 0.0008;
      const h = stepLat - 0.0008;
      blocks.push(geoPath([[lo, la], [lo + w, la], [lo + w, la - h], [lo, la - h]], true, 0));
    }
  }
  return blocks;
}

const cityFrame = {
  blocks: gridBlocks(120.170, 30.280, 8, 8, 0.0042, 0.0052),
  roads: [
    geoPath([[120.168, 30.282], [120.167, 30.263], [120.165, 30.243], [120.166, 30.225]]),
    geoPath([[120.160, 30.281], [120.190, 30.279]]),
    geoPath([[120.160, 30.258], [120.195, 30.256]]),
    geoPath([[120.160, 30.238], [120.195, 30.236]]),
  ],
};

// ============ 水域与岛屿：来自底图提取 ============

/** 湖泊半径：只收景区范围内的水面，钱塘江与城北河道归 regionFrame */
const LAKE_RADIUS_M = 2400;

const sortedWaters = [...GEO.waters].sort((a, b) => b.areaKm2 - a.areaKm2);
const MAIN = sortedWaters[0]; // 外西湖（含堤内水面）

/**
 * 用于「路不入水」判定的全部水面环（主湖 + 下面保留的水塘）。
 * 岛屿是陆地，不参与推岸；远端江河水系归 regionFrame，也不在此。
 */
const waterRings = [MAIN.world];

const rings = [{
  id: 'xihu',
  name: '西湖',
  kind: 'main',
  areaKm2: MAIN.areaKm2,
  path: polyline(MAIN.world, true),
}];

/**
 * 水塘筛选（数据质量闸门）
 * 底图按颜色提取水面时，会把道路/广场等浅色细长面误判成水，
 * 也会把同一片水面拆成多块、与主湖大面积重叠。三类剔除：
 *   1. 与主湖重叠超过 12% —— 主湖环已覆盖，重复画会叠出多重岸线；
 *   2. 只占自身包围盒 18% 以下的细长条（面积还不到 0.05 km²）—— 地形上不可能是湖塘；
 *   3. 距原点超过 LAKE_RADIUS_M —— 景区外的江河水系归 regionFrame。
 */
const droppedPonds = [];
sortedWaters.slice(1).forEach((w, i) => {
  const id = `pond-${i + 1}`;
  const dist = Math.hypot(w.center[0], w.center[1]);
  if (dist > LAKE_RADIUS_M) return;
  const overlap = overlapRatio(w.world, MAIN.world);
  const fill = bboxFill(w.world);
  if (overlap > 0.12 || (fill < 0.18 && w.areaKm2 < 0.05)) {
    droppedPonds.push({
      id, areaKm2: w.areaKm2, overlap: +overlap.toFixed(2),
      bboxFill: +fill.toFixed(2), roundness: +compactness(w.world).toFixed(2),
    });
    return;
  }
  rings.push({
    id,
    name: '',
    kind: 'pond',
    areaKm2: w.areaKm2,
    path: polyline(w.world, true),
  });
  waterRings.push(w.world); // 保留下来的水塘同样参与道路推岸
});

/**
 * 岛屿
 * 孤山 / 小瀛洲 直接取提取轮廓；湖心亭 / 阮公墩 小于栅格可分辨尺度，
 * 按真实锚点位形（数米级误差，仅在 L3/L4 可见）。
 */
const ISLAND_MATCHES = [
  { id: 'gushan', name: '孤山', expect: [120.13807, 30.254046], radius: 420 },
  { id: 'xiaoyingzhou', name: '小瀛洲', expect: [120.140616, 30.241176], radius: 300 },
  // 2026-12-10：湖心亭 / 阮公墩 原本是手画「位形」，整体偏到湖东（离位 490 m）。
  // 底图 8192 其实能分辨这两座小岛（6.0k / 8.0k m²），改为直接取提取结果：
  //   湖心亭 0.62 公顷（维基/管委会）↔ 6k m² 岛；阮公墩 0.66 公顷、在湖心亭西约 290 m ↔ 8k m² 岛。
  { id: 'huxinting', name: '湖心亭', expect: [120.13972, 30.24833], radius: 200 },
  { id: 'ruangongdun', name: '阮公墩', expect: [120.13679, 30.24877], radius: 200 },
];

const islands = [];
ISLAND_MATCHES.forEach((spec) => {
  let best = null;
  let bestD = Infinity;
  GEO.islands.forEach((isl) => {
    const d = Math.hypot(
      (isl.centerLonlat[0] - spec.expect[0]) * 96166,
      (isl.centerLonlat[1] - spec.expect[1]) * 110574,
    );
    if (d < bestD) { bestD = d; best = isl; }
  });
  if (!best || bestD > spec.radius) return;
  islands.push({
    id: spec.id,
    name: spec.name,
    areaM2: best.areaM2,
    path: polyline(best.world, true),
  });
});

/** 湖内本岛之外的散点水塘不再单列，避免与环湖水面重复绘制 */
const lake = { rings, islands };

/** 景区内岛屿的世界坐标环，用于排除「压在岛上的林相」 */
const islandWorldRings = GEO.islands
  .filter((isl) => Math.hypot(isl.center[0], isl.center[1]) < LAKE_RADIUS_M)
  .map((isl) => isl.world);

// ============ 堤岸：提取中心线 + 锚点定端 ============

/**
 * 堤岸端点约束
 * ------------------------------------------------------------------
 * 提取出的堤线只覆盖「两侧都是水」的那一段，两端接岸会被裁掉。
 * 这里不再靠猜延伸，而是把端点投到堤轴上的锚点：苏堤南口对花港观鱼碑、
 * 白堤两端对断桥残雪碑与平湖秋月碑——全是国务院文保标志碑坐标（A 类数据）。
 */
function anchorEnds(pts, headTarget, tailTarget) {
  if (pts.length < 2) return pts;
  const A = pts[0];
  const B = pts[pts.length - 1];
  const L = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1;
  const ux = (B[0] - A[0]) / L;
  const uy = (B[1] - A[1]) / L;
  const project = (target) => {
    const t = (target[0] - A[0]) * ux + (target[1] - A[1]) * uy;
    return [A[0] + ux * t, A[1] + uy * t];
  };
  const out = pts.slice();
  if (headTarget) out.unshift(project(headTarget));
  if (tailTarget) out.push(project(tailTarget));
  return out;
}

const causeways = Object.entries(GEO.causeways).map(([id, data]) => {
  const targets = {
    sudi: [null, lonlat(her.huagang.lon, her.huagang.lat)],
    baidi: [lonlat(her.duanqiao.lon, her.duanqiao.lat), lonlat(her.pinghu.lon, her.pinghu.lat)],
  }[id] || [null, null];
  const world = anchorEnds(data.world, targets[0], targets[1]);
  return {
    id,
    name: id === 'sudi' ? '苏堤' : '白堤',
    source: 'extracted',
    path: polyline(world.map((p) => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10])),
    // 标签落在堤中点，跟随真实走向，不再用写死的坐标
    labelAt: world[Math.floor(world.length / 2)],
  };
});

// ============ 山体：林相提取（形状真实，命名仍按传统山名） ============

/**
 * v0.3：山体不再是 5 个手绘椭圆，而是底图里的连片植被轮廓。
 * 好处是形状、尺度、相对位置都是真的；代价是 OSM 的「植被」不等于「山体」
 * （含公园、茶园、行道林带），所以这一层按「山体林相」理解，命名只标五处传统山名。
 */
const hills = GEO.canopy
  .filter((c) => !islandWorldRings.some((ring) => insideRing(c.center, ring)))
  .map((c, i) => ({
    id: `canopy-${i + 1}`,
    name: '',
    areaKm2: c.areaKm2,
    path: polyline(c.world, true),
    // 散树需要原始环做点内判定与网格遍历（path 字符串已丢失顶点语义）
    world: c.world,
  }));

/** 传统山名标注点（独立于形状，避免把标签压在林相边界上） */
const hillLabels = [
  { name: '宝石山', at: lonlat(120.1455, 30.2612) },
  { name: '灵隐群山', at: lonlat(120.1080, 30.2520) },
  { name: '五云山', at: lonlat(120.1120, 30.2190) },
  { name: '玉皇山', at: lonlat(120.1550, 30.2215) },
  { name: '吴山', at: lonlat(120.1635, 30.2325) },
];

// ============ 道路（示意级，待提取） ============

/**
 * 把落在水里的道路顶点推到岸外。
 * ------------------------------------------------------------------
 * 真实岸线比 v0.1 的手工岸线更大，旧的道路坐标是照小湖拟合的，
 * 换真岸线后北山街/南山路会穿进水里。这里按「最近岸点 + 40 m 外侧」
 * 兜底，保证路不进水；道路的真实走向仍是待提取项。
 */
/** 射线法判断点是否在闭合多边形内 */
function insideRing(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/** 环的有向面积（鞋带公式，正值表示顺时针） */
function ringArea(ring) {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    s += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return s / 2;
}

/** 环周长 */
function ringPerimeter(ring) {
  let p = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    p += Math.hypot(ring[i][0] - ring[j][0], ring[i][1] - ring[j][1]);
  }
  return p;
}

/**
 * 圆度 4πA/P²（1 = 圆，0 = 退化细条）
 * 底图上误检的「水域」多是道路、广场这类细长条，圆度极低，可据此剔除。
 */
function compactness(ring) {
  const p = ringPerimeter(ring);
  return p > 0 ? (4 * Math.PI * Math.abs(ringArea(ring))) / (p * p) : 0;
}

/** 面积占自身包围盒的比例：细长条远低于 0.2，正常湖塘多在 0.3 以上 */
function bboxFill(ring) {
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  ring.forEach(([x, y]) => {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  });
  const box = (maxX - minX) * (maxY - minY);
  return box > 0 ? Math.abs(ringArea(ring)) / box : 0;
}

/** 网格采样估「inner 落在 outer 内部」的面积占比，用于识别与主湖重复的水面 */
function overlapRatio(inner, outer, n = 32) {
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  inner.forEach(([x, y]) => {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  });
  const dx = (maxX - minX) / n;
  const dy = (maxY - minY) / n;
  if (!(dx > 0 && dy > 0)) return 0;
  let inside = 0; let shared = 0;
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n; j += 1) {
      const pt = [minX + (i + 0.5) * dx, minY + (j + 0.5) * dy];
      if (!insideRing(pt, inner)) continue;
      inside += 1;
      if (insideRing(pt, outer)) shared += 1;
    }
  }
  return inside ? shared / inside : 0;
}

function nearestOnRing(pt, ring) {
  let best = null;
  let bestD = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const ax = ring[j][0];
    const ay = ring[j][1];
    const bx = ring[i][0];
    const by = ring[i][1];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy || 1;
    let t = ((pt[0] - ax) * dx + (pt[1] - ay) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const q = [ax + dx * t, ay + dy * t];
    const d = Math.hypot(pt[0] - q[0], pt[1] - q[1]);
    if (d < bestD) { bestD = d; best = q; }
  }
  return { point: best, distance: bestD };
}

const LAKE_CENTER = [MAIN.center[0], MAIN.center[1]];

/**
 * 把落在水里的点沿「最近岸点 → 点」的反向（即出岸法向）推出去。
 * 旧版 clampToLand 从湖心方向外推，凹岸（里西湖、西里湖）会推到湖对岸去；
 * 改用局部法向，对任意形状的水面都成立。
 * 一次推完可能落进相邻的另一片水面，所以调用方会多跑几轮。
 */
function pushPointOffWater(pt, clearance) {
  for (let k = 0; k < waterRings.length; k += 1) {
    const ring = waterRings[k];
    if (!insideRing(pt, ring)) continue;
    const { point } = nearestOnRing(pt, ring);
    const dx = point[0] - pt[0];
    const dy = point[1] - pt[1];
    const L = Math.hypot(dx, dy);
    if (L < 0.5) return [point[0], point[1]]; // 本来就压岸线上
    return [point[0] + (dx / L) * clearance, point[1] + (dy / L) * clearance];
  }
  return pt;
}

function pushOffWater(pts, clearance) {
  let out = pts;
  for (let pass = 0; pass < 4; pass += 1) {
    let moved = false;
    out = out.map((pt) => {
      const q = pushPointOffWater(pt, clearance);
      if (q !== pt) moved = true;
      return q;
    });
    if (!moved) break;
  }
  return out;
}

/** 3 点加权平滑：推岸会在局部留下小折角，软化一次再推，避免锯齿 */
function soften(pts) {
  return pts.map((p, i) => {
    if (i === 0 || i === pts.length - 1) return p;
    const a = pts[i - 1];
    const b = pts[i + 1];
    return [(a[0] + 2 * p[0] + b[0]) / 4, (a[1] + 2 * p[1] + b[1]) / 4];
  });
}

const ROAD_CLEARANCE = 45;

/**
 * 道路路径 = 平滑 → 逐点推离水面 → 软化 → 再推。
 * 关键顺序：旧版是「先推岸、后 smoothPath」，而 Catmull-Rom 会把控制点之间的
 * 曲线甩回水里（湖东、湖西南的穿水就是这么来的）。必须先平滑成稠密点再推，
 * 且推完不能再平滑（软化后已补推一次收尾）。
 *
 * causeway=true（杨公堤）：它本身就在水面中间，是堤上公路。
 * 主湖环是一个把堤内水面也一起包住的大环，堤上陆地在该环的奇偶判定里仍算「水里」，
 * 所以推岸会把杨公堤甩到湖西岸去。这类路按「跨水堤」处理，不推岸。
 */
function roadPath(pts, { causeway = false } = {}) {
  let dense = smoothPoints(pts, false, 0.7, 10);
  if (!causeway) {
    for (let pass = 0; pass < 3; pass += 1) {
      dense = soften(pushOffWater(dense, ROAD_CLEARANCE));
    }
    dense = pushOffWater(dense, ROAD_CLEARANCE);
  }
  return polyline(dense.map((p) => [
    Math.round(p[0] * 10) / 10,
    Math.round(p[1] * 10) / 10,
  ]), false);
}

const roadSpecs = [
  { id: 'beishan', name: '北山街', lonlat: [
    [120.1478, 30.2622], [120.1438, 30.2610], [120.1398, 30.2586],
    [120.1358, 30.2572], [120.1322, 30.2552],
  ] },
  { id: 'nanshan', name: '南山路', lonlat: [
    [120.1625, 30.2475], [120.1612, 30.2420], [120.1588, 30.2372],
    [120.1530, 30.2325], [120.1490, 30.2288], [120.1412, 30.2298],
  ] },
  { id: 'hubin', name: '湖滨路', lonlat: [
    [120.1620, 30.2570], [120.1630, 30.2510], [120.1620, 30.2450],
    [120.1590, 30.2380],
  ] },
  { id: 'yanan', name: '延安路', lonlat: [
    [120.1680, 30.2800], [120.1670, 30.2630], [120.1660, 30.2440],
    [120.1650, 30.2280],
  ] },
  { id: 'yangongdi', name: '杨公堤', causeway: true, lonlat: [
    [120.1298, 30.2555], [120.1258, 30.2510], [120.1230, 30.2460],
    [120.1232, 30.2405], [120.1258, 30.2355], [120.1290, 30.2315],
  ] },
  // 景区西侧：只有杨公堤一条时，西岸在图上是一片空白
  { id: 'lingyin', name: '灵隐路', lonlat: [
    [120.1322, 30.2552], [120.1268, 30.2546], [120.1210, 30.2532],
    [120.1158, 30.2508], [120.1112, 30.2472],
  ] },
  { id: 'shuguang', name: '曙光路', lonlat: [
    [120.1300, 30.2562], [120.1248, 30.2586], [120.1186, 30.2606],
    [120.1112, 30.2624], [120.1040, 30.2638],
  ] },
  { id: 'longjing', name: '龙井路', lonlat: [
    [120.1152, 30.2452], [120.1128, 30.2402], [120.1120, 30.2340],
    [120.1136, 30.2282],
  ] },
  { id: 'hupao', name: '虎跑路', lonlat: [
    [120.1290, 30.2290], [120.1332, 30.2242], [120.1388, 30.2192],
    [120.1448, 30.2148],
  ] },
  // 城市侧横向干道：只靠纵向三条时，东岸的城市看起来没有肌理
  { id: 'fengqi', name: '凤起路', lonlat: [
    [120.1638, 30.2602], [120.1720, 30.2598], [120.1820, 30.2594],
  ] },
  { id: 'qingchun', name: '庆春路', lonlat: [
    [120.1642, 30.2532], [120.1722, 30.2528], [120.1824, 30.2524],
  ] },
  { id: 'jiefang', name: '解放路', lonlat: [
    [120.1662, 30.2470], [120.1740, 30.2466], [120.1828, 30.2462],
  ] },
];

const roads = roadSpecs.map((road) => {
  const pts = road.lonlat.map(([lon, lat]) => lonlat(lon, lat));
  // 手写经纬度只有 4–6 个点，直接连是生硬折角；roadPath 内部做 Catmull-Rom
  // 平滑后再逐点推离水面，保证路既不生硬也不穿湖。
  return { id: road.id, name: road.name, path: roadPath(pts, { causeway: !!road.causeway }) };
});

// ============ 路线层 ============
// 环湖步道直接复用提取岸线，天然贴合岸；游船线与旧版一致（示意）
const routes = {
  causeways,
  boat: geoPath([
    [120.1610, 30.2495], [120.1530, 30.2470], [120.1460, 30.2430],
    [poi.threePoolsIsle.lon, poi.threePoolsIsle.lat],
    [120.1445, 30.2452], [120.1400, 30.2520],
    [120.1474, 30.2615], [120.1570, 30.2570], [120.1610, 30.2495],
  ], false, 0.6),
  walk: polyline(MAIN.world, true),
};

export const SKELETON = Object.freeze({
  regionFrame,
  cityFrame,
  lake,
  hills,
  hillLabels,
  roads,
  routes,
});

/** 几何来源元信息，供 HUD / 文档引用 */
export const GEOMETRY_SOURCE = Object.freeze({
  waters: 'assets/basemap 栅格提取（tools/extract-geometry.mjs）',
  causeways: '同一提取源；两端按主湖环延伸至岸',
  accuracyWatersM: 10,
  accuracyCausewaysM: 15,
  accuracyHillsM: 300,
  accuracyRoadsM: 200,
  droppedPonds,
});
