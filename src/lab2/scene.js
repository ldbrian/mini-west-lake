/**
 * V0.2 场景装配
 * ------------------------------------------------------------------
 * 输入：geo-extracted.json 的真实岛环 / 堤岸 / 水面（与正式版同源）
 * 输出：
 *   geom    地形几何（岸壁、滩涂、梯田、色块、步道、铺装、桥），带逐点抬升
 *   actors  立体物（树/灌木/花草/岩石/建筑/船），带抬升与 LOD 类别
 *   canopy  树群冠幅（远景时代表整片林地，而不是一堆小圆点）
 *
 * 地理约束：岛环、堤线、水面、锚点全部来自真实数据；
 * 高度场只改变"视觉抬升"，不改变任何平面坐标。
 */
import { GEO_EXTRACTED as GEO } from '../data/geo-extracted.js';
import { lonlat } from '../geo.js';
import { ANCHORS, RELIEF, STYLE, ILLUSTRATIVE } from './config.js';
import { rng } from './sprites.js';
import {
  r1, pathOf, inRing, distToRing, distToPolyline, centroid, offsetRing, ringNormals,
  buildField, buildTerraces, buildBank, smoothRing, walkLine, blob,
} from './terrain.js';

/* ------------------------------ 工具 ------------------------------ */

const sub = (pts, lifts = 0, close = true) => ({ pts, lifts, close });

function matchIsland(lon, lat) {
  const target = lonlat(lon, lat);
  let best = null; let bestD = Infinity;
  GEO.islands.forEach((isl) => {
    const d = Math.hypot(isl.center[0] - target[0], isl.center[1] - target[1]);
    if (d < bestD) { bestD = d; best = isl; }
  });
  return { island: best, target };
}

const gauss = (r) => (r() + r() + r() - 1.5) / 1.5;

/* ------------------------------ 岛屿规格 ------------------------------ */

const SPECS = [
  {
    id: 'xiaoyingzhou', name: '小瀛洲', anchor: ANCHORS.xiaoyingzhou,
    hills: [
      { dx: -84, dy: -92, amp: 16, sigma: 46 },
      { dx: 90, dy: 86, amp: 21, sigma: 52 },
      { dx: 74, dy: -102, amp: 10, sigma: 34 },
    ],
    pond: { dx: 0, dy: 4, rx: 56, ry: 46, seed: 11 },
    buildings: [
      { id: 'pavilion-xyz', sprite: 'pavilion', dx: -20, dy: -84, worldH: 48, pad: 26, keepOut: 30 },
      { id: 'tower-xyz', sprite: 'tower', dx: 48, dy: 78, worldH: 64, pad: 28, keepOut: 32 },
      { id: 'house-xyz', sprite: 'ordinaryHouse', dx: -74, dy: 60, worldH: 36, pad: 22, keepOut: 26 },
    ],
    groves: 6, groveR: [26, 40],
    groveTypes: [['pine', 'broadleaf'], ['broadleaf'], ['broadleaf', 'willow'], ['pine'], ['broadleaf'], ['broadleaf']],
    crossRoad: true, ringPath: 22,
  },
  {
    id: 'huxinting', name: '湖心亭', anchor: ANCHORS.huxinting,
    hills: [{ dx: -14, dy: 16, amp: 7, sigma: 22 }],
    pond: null,
    buildings: [
      { id: 'huxin-pavilion', sprite: 'huxinPavilion', dx: 0, dy: 2, worldH: 78, pad: 28, keepOut: 26, hero: true },
    ],
    groves: 0, autoGroves: 2,
    groveTypes: [['broadleaf'], ['pine', 'broadleaf']],
    crossRoad: false, ringPath: 0,
  },
  {
    id: 'ruangongdun', name: '阮公墩', anchor: ANCHORS.ruangongdun,
    hills: [{ dx: 12, dy: -12, amp: 12, sigma: 28 }],
    pond: null,
    buildings: [
      { id: 'house-rgd', sprite: 'ordinaryHouse', dx: -6, dy: 10, worldH: 36, pad: 20, keepOut: 22 },
    ],
    groves: 0, autoGroves: 2,
    groveTypes: [['pine'], ['broadleaf']],
    crossRoad: false, ringPath: 10,
  },
];

/* ------------------------------ 单岛构建 ------------------------------ */

function buildIsland(spec, opts) {
  const { island } = matchIsland(...spec.anchor);
  const ring = smoothRing(island.world);
  const c = centroid(ring);
  const r = rng(spec.id.length * 977 + 13);

  // 内湖（示意）：真实三潭印月"岛中有湖"，提取数据只有外轮廓
  let pond = null;
  if (spec.pond && opts.pond) {
    let k = 1;
    for (let tries = 0; tries < 8; tries += 1) {
      pond = blob(c[0] + spec.pond.dx, c[1] + spec.pond.dy, spec.pond.rx * k, spec.pond.ry * k, spec.pond.seed);
      const ok = pond.every((p) => inRing(p, ring) && distToRing(p, ring) > 30);
      if (ok) break;
      k *= 0.86;
    }
  }

  const buildings = spec.buildings.map((b) => ({
    ...b,
    x: c[0] + b.dx, y: c[1] + b.dy,
    lift: 0,
    cls: b.hero ? 'hero' : 'building',
  }));

  const field = buildField(ring, {
    holes: pond ? [pond] : [],
    hills: spec.hills.map((h) => ({ x: c[0] + h.dx, y: c[1] + h.dy, amp: h.amp, sigma: h.sigma })),
    pads: buildings.map((b) => ({ x: b.x, y: b.y, r: b.pad })),
  });
  buildings.forEach((b) => { b.lift = field.liftAt(b.x, b.y); });

  const terraces = buildTerraces(field);

  // 岸线：顶面环向内收 2.5–8m，形成缓坡；收得少的地方是陡岸（出岩石）
  const bankW = ring.map((p, i) => {
    const a = (i / ring.length) * Math.PI * 2;
    const w = 5.2 + 2.4 * Math.sin(a * 3 + 1.1) + 1.4 * Math.sin(a * 7 + 0.4);
    return Math.max(2.2, Math.min(8.5, w));
  });
  const topRing = offsetRing(ring, (i) => bankW[i]);
  const matOf = (i) => (bankW[i] < 3.6 ? 'rock' : bankW[i] > 6.2 ? 'sand' : 'soil');
  const bank = buildBank(ring, topRing, () => RELIEF.shoreLift, matOf);

  const geom = [];
  const z = { bank: 10, base: 20, sand: 22, patch: 30, terrace: 40, pond: 35, path: 60, bridge: 70, paving: 55 };

  // 岸壁（斜坡，分材质与明暗）
  bank.forEach((b, i) => {
    geom.push({ id: `${spec.id}-bank-${i}`, z: z.bank, cls: `ml-bank ml-bank-${b.mat}`, bucket: b.bucket, mat: b.mat, island: spec.id, kind: 'bank', data: b });
  });

  // 岛体顶面（岸线层）：外环 + 内湖洞
  const baseSubs = [sub(topRing, RELIEF.shoreLift)];
  if (pond) baseSubs.push(sub(pond, RELIEF.shoreLift));
  geom.push({
    id: `${spec.id}-base`, z: z.base, cls: 'ml-base', fill: 'url(#ml2-grass)', island: spec.id,
    evenodd: true, subs: baseSubs, clipKey: `${spec.id}-clip`,
  });

  // 滩涂带：顶面环再向内 7m 的一圈沙色
  const sandRing = offsetRing(topRing, 7);
  geom.push({
    id: `${spec.id}-sand`, z: z.sand, cls: 'ml-sand', fill: 'url(#ml2-sand)', island: spec.id,
    subs: [sub(sandRing, RELIEF.shoreLift), ...(pond ? [sub(offsetRing(pond, -6, { outward: true }), RELIEF.shoreLift)] : [])],
    evenodd: true, opacity: 0.55,
  });

  // 内湖：水体 + 朝南的岸壁
  if (pond) {
    geom.push({
      id: `${spec.id}-pond-wall`, z: z.pond - 1, cls: 'ml-pond-wall', fill: 'soil', island: spec.id,
      subs: [sub(pond, RELIEF.shoreLift)],
    });
    geom.push({
      id: `${spec.id}-pond`, z: z.pond, cls: 'ml-pond', fill: 'url(#ml2-pond)', island: spec.id,
      subs: [sub(pond, 0)],
    });
  }

  // 梯田：每级 = 侧壁（下一级高度）+ 顶面
  terraces.forEach((t) => {
    const lower = t.index === 1 ? RELIEF.shoreLift : RELIEF.shoreLift + RELIEF.levels[t.index - 2];
    geom.push({
      id: `${spec.id}-tw-${t.index}`, z: z.terrace + t.index * 2 - 1, cls: 'ml-terrace-wall',
      fill: 'wall', island: spec.id, subs: t.loops.map((l) => sub(l, lower)),
    });
    geom.push({
      id: `${spec.id}-tt-${t.index}`, z: z.terrace + t.index * 2, cls: 'ml-terrace-top',
      fill: `t${t.index}`, island: spec.id, subs: t.loops.map((l) => sub(l, t.lift)),
    });
  });

  /* ---------- 步道 / 桥 ---------- */
  const paths = [];
  const addPath = (pts, width, kind) => {
    paths.push({ pts, w: width, kind });
  };

  // 环岛步道
  if (spec.ringPath) {
    const rp = offsetRing(ring, spec.ringPath);
    addPath(rp, 5.5, 'ring');
  }

  // 十字岛路：横穿全岛，跨内湖处为堤桥
  if (spec.crossRoad && opts.crossRoad) {
    const cx = c[0]; const cy = c[1];
    const march = (dx, dy) => {
      const out = [];
      for (let d = 0; d < 400; d += 6) {
        const p = [cx + dx * d, cy + dy * d];
        if (!inRing(p, ring)) break;
        out.push(p);
      }
      return out;
    };
    const west = march(-1, 0).reverse();
    const east = march(1, 0);
    const north = march(0, -1).reverse();
    const south = march(0, 1);
    addPath([...west, ...east], 6, 'cross');
    addPath([...north, ...south], 6, 'cross');
  }

  // 九曲桥：内湖东北象限的折线桥
  if (pond && opts.zigzag) {
    const zz = [[0, 0], [14, -7], [14, -21], [31, -26], [31, -40], [48, -45], [60, -45]]
      .map(([dx, dy]) => [c[0] + dx, c[1] + dy]);
    addPath(zz, 4.6, 'bridge');
  }

  // 步道几何：整条折线一个 path，逐点抬升（跨水处固定为桥面高度）
  const deckLift = RELIEF.shoreLift + 3;
  paths.forEach((p, pi) => {
    const pts = p.pts;
    const lifts = pts.map(([x, y]) => {
      const overWater = pond && inRing([x, y], pond);
      return overWater ? deckLift : field.smoothLiftAt(x, y);
    });
    const isBridge = p.kind === 'bridge';
    if (isBridge) {
      geom.push({
        id: `${spec.id}-bridge-shadow`, z: z.bridge - 1, cls: 'ml-bridge-shadow', island: spec.id,
        stroke: 'shadow', width: p.w, subs: [sub(pts.map(([x, y]) => [x + 3, y + 4]), 0, false)],
      });
    }
    geom.push({
      id: `${spec.id}-path-${pi}`, z: isBridge ? z.bridge : z.path,
      cls: isBridge ? 'ml-bridge' : 'ml-path', island: spec.id,
      stroke: isBridge ? 'bridge' : 'path', width: p.w,
      subs: [sub(pts, lifts, false)],
    });
  });

  /* ---------- 铺装 ---------- */
  buildings.forEach((b) => {
    const rx = b.hero ? 30 : b.pad * 0.82;
    const ry = b.hero ? 20 : b.pad * 0.56;
    geom.push({
      id: `${b.id}-paving`, z: z.paving, cls: 'ml-paving', fill: 'paving', island: spec.id,
      subs: [sub(blob(b.x, b.y + 2, rx, ry, b.x.length * 31 + 7, { n: 12, wob: 0.05 }), b.lift)],
    });
  });

  /* ---------- 地面色块 ---------- */
  const patches = [];
  const nPatch = spec.id === 'xiaoyingzhou' ? 9 : 4;
  for (let i = 0; i < nPatch; i += 1) {
    const p = [c[0] + (r() - 0.5) * 240, c[1] + (r() - 0.5) * 240];
    if (!inRing(p, ring)) continue;
    if (pond && inRing(p, pond)) continue;
    patches.push({
      pts: blob(p[0], p[1], 16 + r() * 24, 12 + r() * 18, Math.floor(r() * 1e6), { n: 11, wob: 0.2 }),
      tone: Math.floor(r() * 3),
      lift: field.liftAt(p[0], p[1]),
    });
  }
  patches.forEach((pt, i) => {
    geom.push({
      id: `${spec.id}-patch-${i}`, z: z.patch, cls: 'ml-patch', fill: `patch${pt.tone}`,
      island: spec.id, opacity: 0.5, clipKey: `${spec.id}-clip`,
      subs: [sub(pt.pts, pt.lift)],
    });
  });

  /* ---------- 植被群落 ---------- */
  const placed = [];
  const actors = [];
  const canopy = [];
  const groves = [];

  // 建筑本身也是立体物，参与按 y 排序的遮挡
  buildings.forEach((b) => {
    actors.push({
      uid: b.id, kind: null, sprite: b.sprite, x: r1(b.x), y: r1(b.y),
      lift: b.lift, worldH: b.worldH, size: 1, cls: b.hero ? 'hero' : 'building',
    });
  });

  const ok = (x, y, minD, { allowShore = false, low = false } = {}) => {
    if (!inRing([x, y], ring)) return false;
    if (pond && inRing([x, y], pond)) return false;
    if (!allowShore && distToRing([x, y], ring) < 6) return false;
    if (pond && distToRing([x, y], pond) < 5) return false;
    for (const p of paths) if (distToPolyline([x, y], p.pts) < p.w / 2 + 3.5) return false;
    for (const b of buildings) {
      if (Math.hypot(x - b.x, y - b.y) < b.keepOut) return false;
      // 地标正前方（南侧）留出视觉走廊，避免被树冠挡住
      if (!low && y > b.y - 6 && Math.abs(x - b.x) < b.keepOut * (b.hero ? 1.3 : 1.0)) return false;
    }
    for (const q of placed) if (Math.hypot(x - q.x, y - q.y) < minD + q.rad) return false;
    return true;
  };
  const push = (x, y, kind, size, opt, cls, extra = {}) => {
    placed.push({ x, y, rad: cls === 'detail' ? 2 : 3.5 });
    actors.push({
      uid: `${spec.id}-${kind}-${actors.length}`,
      kind, sprite: kind, x: r1(x), y: r1(y),
      lift: field.liftAt(x, y),
      worldH: (STYLE.scale[cls === 'detail' ? 'shrub' : 'tree'] || 30) * size,
      size, opt, cls, ...extra,
    });
  };

  // A. 树群：核 + 高斯散布，中心大、边缘小；同群共享冠形/色调参数
  const inR = distToRing(c, ring); // 岛的内切半径，用来按岛的大小放宽/收紧约束
  const seeds = [];
  if (spec.autoGroves) {
    // 小岛：扫描出离岸最远、又避开建筑的点作为树群核
    const cand = [];
    const xs = ring.map((p) => p[0]); const ys = ring.map((p) => p[1]);
    for (let gx = Math.min(...xs); gx <= Math.max(...xs); gx += 6) {
      for (let gy = Math.min(...ys); gy <= Math.max(...ys); gy += 6) {
        if (!inRing([gx, gy], ring)) continue;
        const d = distToRing([gx, gy], ring);
        if (d < 8) continue;
        if (buildings.some((b) => Math.hypot(gx - b.x, gy - b.y) < b.keepOut + 5)) continue;
        cand.push({ x: gx, y: gy, d });
      }
    }
    cand.sort((a, b) => b.d - a.d);
    const picked = [];
    cand.forEach((cd) => {
      if (picked.length >= spec.autoGroves) return;
      if (picked.some((p) => Math.hypot(p.x - cd.x, p.y - cd.y) < 26)) return;
      picked.push(cd);
    });
    picked.forEach((p, i) => {
      seeds.push({
        x: p.x, y: p.y, R: Math.max(8, Math.min(16, p.d * 0.7)),
        types: spec.groveTypes[i % spec.groveTypes.length],
      });
    });
  }
  for (let g = 0; g < spec.groves; g += 1) {
    let center = null;
    for (let tries = 0; tries < 90 && !center; tries += 1) {
      const p = [c[0] + (r() - 0.5) * 300, c[1] + (r() - 0.5) * 300];
      if (!inRing(p, ring)) continue;
      if (distToRing(p, ring) < Math.min(26, inR * 0.4)) continue;
      if (pond && distToRing(p, pond) < 22) continue;
      if (paths.some((pp) => distToPolyline(p, pp.pts) < 14)) continue;
      if (buildings.some((b) => Math.hypot(p[0] - b.x, p[1] - b.y) < b.keepOut + Math.min(12, inR * 0.2))) continue;
      if (groves.some((o) => Math.hypot(p[0] - o.x, p[1] - o.y) < o.R + Math.min(26, inR * 0.3))) continue;
      center = p;
    }
    if (!center) continue;
    const R = spec.groveR[0] + r() * (spec.groveR[1] - spec.groveR[0]);
    seeds.push({ x: center[0], y: center[1], R, types: spec.groveTypes[g % spec.groveTypes.length] });
  }

  seeds.forEach((seed, g) => {
    const R = seed.R;
    const types = seed.types;
    const variant = {
      shape: Math.floor(r() * 3), tone: Math.floor(r() * 3),
      layers: 2 + Math.floor(r() * 2), trunk: 7 + r() * 3,
      strands: 5 + Math.floor(r() * 3), len: 46 + r() * 14,
      slim: 0.9 + r() * 0.2,
    };
    const count = Math.max(4, Math.round((R * R) / 80));
    const members = [];
    const GOLDEN = 2.399963;
    for (let i = 0; i < count; i += 1) {
      // 葵花分布：覆盖均匀、中心略密；不合法时换角度重试（不向核内收，避免撞位）
      let placedOk = false;
      for (let attempt = 0; attempt < 4 && !placedOk; attempt += 1) {
        const a = i * GOLDEN + r() * 0.9 + attempt * 1.3;
        const d = R * Math.sqrt((i + 0.5) / count) * (0.8 + 0.32 * r());
        const x = seed.x + Math.cos(a) * d;
        const y = seed.y + Math.sin(a) * d * 0.86;
        if (!ok(x, y, 3.5)) continue;
        const kind = types[Math.floor(r() * types.length)];
        const size = 1.18 - 0.36 * Math.min(1, d / R);
        push(x, y, kind, size, variant, 'tree', { grove: g });
        members.push({ x, y, r: 9.5 * size });
        placedOk = true;
      }
    }
    if (members.length) {
      groves.push({ x: seed.x, y: seed.y, R, members });
      members.forEach((m) => canopy.push({ ...m, island: spec.id, lift: field.liftAt(m.x, m.y) }));
    }
  });

  // B. 湖岸带：柳树 + 灌木 + 芦苇，成簇出现而非等距
  const shorePts = walkLine(topRing, 9, 5, r);
  let burst = 0;
  shorePts.forEach((p, i) => {
    if (burst <= 0) {
      burst = Math.floor(r() * 4);
      if (r() > 0.55) { burst = 0; return; }
    }
    burst -= 1;
    const inset = 4 + r() * 9;
    const x = p.x - p.ty * inset * (r() > 0.5 ? 1 : 1);
    const y = p.y + p.tx * inset;
    const pick = r();
    if (pick < 0.42) {
      if (ok(x, y, 8, { allowShore: true })) {
        push(x, y, 'willow', 0.86 + r() * 0.3, { tone: Math.floor(r() * 2) }, 'tree', { shore: true });
      }
    } else if (pick < 0.78) {
      if (ok(x, y, 4, { allowShore: true, low: true })) {
        push(x, y, 'shrub', 0.85 + r() * 0.4, { tone: Math.floor(r() * 2), bloom: r() > 0.7 }, 'shrub');
      }
    } else {
      const rx = p.x + p.ty * 2.5; const ry = p.y - p.tx * 2.5;
      if (inRing([rx, ry], ring) === false || distToRing([rx, ry], ring) < 4) {
        actors.push({
          uid: `${spec.id}-reed-${i}`, kind: 'reed', sprite: 'reed', x: r1(rx), y: r1(ry),
          lift: 0, worldH: 13, size: 1, cls: 'detail',
        });
      }
    }
  });

  // C. 步道两侧：有组织的行道树，间距与树种都有变化
  paths.filter((p) => p.kind !== 'bridge').forEach((p) => {
    const side = walkLine(p.pts, 21, 9, r);
    side.forEach((q, i) => {
      if (r() < 0.28) return;
      const s = i % 2 === 0 ? 1 : -1;
      const off = p.w / 2 + 5 + r() * 4;
      const x = q.x - q.ty * off * s;
      const y = q.y + q.tx * off * s;
      if (!ok(x, y, 7)) return;
      if (r() < 0.62) push(x, y, 'broadleaf', 0.78 + r() * 0.22, { shape: 1, tone: 1, layers: 2 }, 'tree', { path: true });
      else push(x, y, 'shrub', 0.9 + r() * 0.3, { tone: 1, bloom: r() > 0.6 }, 'shrub');
    });
  });

  // D. 建筑周边：只在建筑后方（北侧）配树，不遮挡地标；位置放不下就逐级内收
  buildings.forEach((b) => {
    const offs = [[-0.82, -0.62], [0.86, -0.5], [0.1, -0.95]];
    offs.forEach(([ox, oy], i) => {
      for (const k of [1.15, 0.9, 0.68]) {
        const x = b.x + ox * b.keepOut * k;
        const y = b.y + oy * b.keepOut * k;
        if (!ok(x, y, 6)) continue;
        push(x, y, i === 2 ? 'pine' : 'broadleaf', 0.9 + r() * 0.2, { shape: i, tone: i % 3 }, 'tree', { frame: true });
        break;
      }
    });
  });

  // D2. 草地上的零星孤树：避免大片空白，但不形成林地
  if (spec.id === 'xiaoyingzhou') {
    for (let i = 0; i < 14; i += 1) {
      const p = [c[0] + (r() - 0.5) * 300, c[1] + (r() - 0.5) * 300];
      if (!ok(p[0], p[1], 11)) continue;
      if (groves.some((g) => Math.hypot(p[0] - g.x, p[1] - g.y) < g.R * 1.15)) continue;
      push(p[0], p[1], r() > 0.5 ? 'broadleaf' : 'pine', 0.95 + r() * 0.25,
        { shape: Math.floor(r() * 3), tone: Math.floor(r() * 3) }, 'tree', { lone: true });
    }
  }

  // E. 开阔草地：只撒花草，保留空白
  for (let i = 0; i < (spec.id === 'xiaoyingzhou' ? 26 : 8); i += 1) {
    const p = [c[0] + (r() - 0.5) * 280, c[1] + (r() - 0.5) * 280];
    if (!ok(p[0], p[1], 3)) continue;
    if (groves.some((g) => Math.hypot(p[0] - g.x, p[1] - g.y) < g.R * 0.9)) continue;
    actors.push({
      uid: `${spec.id}-flower-${i}`, kind: 'flowers', sprite: 'flowers', x: r1(p[0]), y: r1(p[1]),
      lift: field.liftAt(p[0], p[1]), worldH: 6.5, size: 1,
      opt: { kind: Math.floor(r() * 3) }, cls: 'detail',
    });
  }

  // F. 岩石：陡岸处 + 岸边零星
  ring.forEach((p, i) => {
    if (bankW[i] >= 3.6 || r() > 0.4) return;
    actors.push({
      uid: `${spec.id}-rock-${i}`, kind: 'rock', sprite: 'rock', x: r1(p[0]), y: r1(p[1]),
      lift: 0, worldH: r() > 0.6 ? 11 : 8, size: 1, opt: { big: r() > 0.6 }, cls: 'detail',
    });
  });

  return {
    id: spec.id, name: spec.name, ring, topRing, pond, field, terraces, bank, bankW,
    centroid: c, buildings, paths, groves, geom, actors, canopy,
    areaM2: island.areaM2, world: island.world,
  };
}

/* ------------------------------ 苏堤 ------------------------------ */

function buildCauseway() {
  const src = GEO.causeways.sudi;
  const south = src.world.filter(([x, y]) => y > -600 && y < 1150 && x < -600);
  const axis = south.length > 2 ? south : src.world;
  const r = rng(404);
  const pts = [];
  for (let i = 0; i < axis.length; i += 1) {
    pts.push([axis[i][0], axis[i][1]]);
  }
  // 简单平滑
  const smooth = [];
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[Math.max(0, i - 1)]; const p1 = pts[i]; const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let s = 0; s < 8; s += 1) {
      const t = s / 8; const u = 1 - t;
      smooth.push([
        u * u * u * p1[0] + 3 * u * u * t * (p1[0] + (p2[0] - p0[0]) / 6) + 3 * u * t * t * (p2[0] - (p3[0] - p1[0]) / 6) + t * t * t * p2[0],
        u * u * u * p1[1] + 3 * u * u * t * (p1[1] + (p2[1] - p0[1]) / 6) + 3 * u * t * t * (p2[1] - (p3[1] - p1[1]) / 6) + t * t * t * p2[1],
      ]);
    }
  }
  smooth.push(pts[pts.length - 1]);

  const actors = [];
  const canopy = [];
  const lift = RELIEF.shoreLift;
  // 堤上：柳树成簇 + 零星乔木，避免机械等距
  let burst = 0;
  walkLine(smooth, 17, 8, r).forEach((q, i) => {
    if (burst <= 0) {
      burst = 1 + Math.floor(r() * 3);
      if (r() > 0.7) { burst = 0; return; }
    }
    burst -= 1;
    const side = r() > 0.5 ? 1 : -1;
    const off = 12 + r() * 5;
    const x = q.x - q.ty * off * side;
    const y = q.y + q.tx * off * side;
    const kind = r() < 0.72 ? 'willow' : 'broadleaf';
    actors.push({
      uid: `sudi-${kind}-${i}`, kind, sprite: kind, x: r1(x), y: r1(y),
      lift, worldH: 30 * (0.85 + r() * 0.3), size: 1,
      opt: { tone: Math.floor(r() * 2), shape: Math.floor(r() * 3) }, cls: 'tree',
    });
    canopy.push({ x, y, r: 9, island: 'sudi', lift });
  });

  const geom = [{
    id: 'sudi-top', z: 20, cls: 'ml-causeway-top', stroke: 'causewayTop', width: 30,
    subs: [sub(smooth, lift, false)],
  }, {
    id: 'sudi-path', z: 60, cls: 'ml-path', stroke: 'path', width: 6.5,
    subs: [sub(smooth, lift + 0.5, false)],
  }];

  return { id: 'sudi', name: '苏堤', axis: smooth, lift, actors, canopy, geom, width: 30 };
}

/* ------------------------------ 湖岸陆地 ------------------------------ */

/** 沿真实湖岸线外侧的植被带 + 缓坡色块，让湖外也是"世界"而不是平面底色 */
function buildMainland(waterPts) {
  const r = rng(909);
  const actors = [];
  const geom = [];
  const normals = ringNormals(waterPts);
  const bbox = { minX: -1900, maxX: 1200, minY: -700, maxY: 2100 };
  const inBox = (p) => p[0] > bbox.minX && p[0] < bbox.maxX && p[1] > bbox.minY && p[1] < bbox.maxY;

  // 缓坡色块：大块柔和明暗，避免整片平涂（只用浅色，避免像污渍）
  for (let i = 0; i < 16; i += 1) {
    const p = [bbox.minX + r() * (bbox.maxX - bbox.minX), bbox.minY + r() * (bbox.maxY - bbox.minY)];
    if (inRing(p, waterPts)) continue;
    const rx = 150 + r() * 190; const ry = 110 + r() * 130;
    geom.push({
      id: `land-hill-${i}`, z: 4, cls: 'ml-land-hill', fill: r() > 0.4 ? 'patch0' : 'patch1',
      opacity: 0.2, subs: [sub(blob(p[0], p[1], rx, ry, Math.floor(r() * 1e6), { n: 12, wob: 0.22 }), 0)],
    });
  }

  // 岸带植被：按弧长步进，每处成簇（2–4 棵），而不是沿湖等距撒点
  let acc = 0;
  const STEP = 84;
  for (let i = 1; i < waterPts.length; i += 1) {
    const prev = waterPts[i - 1];
    const p = waterPts[i];
    acc += Math.hypot(p[0] - prev[0], p[1] - prev[1]);
    if (acc < STEP) continue;
    acc = 0;
    if (!inBox(p)) continue;
    if (r() > 0.62) continue;
    const [nx, ny] = normals[i];
    const base = 16 + r() * 40;
    const n = 2 + Math.floor(r() * 2);
    const kind = r() < 0.5 ? 'broadleaf' : (r() < 0.6 ? 'willow' : 'pine');
    for (let k = 0; k < n; k += 1) {
      const off = base + (r() - 0.5) * 22;
      const side = (r() - 0.5) * 26;
      const x = p[0] + nx * off - ny * side;
      const y = p[1] + ny * off + nx * side;
      if (inRing([x, y], waterPts) || !inBox([x, y])) continue;
      actors.push({
        uid: `land-${kind}-${i}-${k}`, kind, sprite: kind, x: r1(x), y: r1(y),
        lift: 0, worldH: 30 * (0.82 + r() * 0.4), size: 1,
        opt: { shape: Math.floor(r() * 3), tone: Math.floor(r() * 3), layers: 2 + Math.floor(r() * 2) },
        cls: 'tree',
      });
    }
  }
  return { actors, geom };
}

/* ------------------------------ 汇总 ------------------------------ */

let cached = null;

export function buildScene(opts = {}) {
  const options = {
    pond: opts.pond !== false && ILLUSTRATIVE.innerPond,
    crossRoad: opts.crossRoad !== false && ILLUSTRATIVE.crossRoad,
    zigzag: opts.zigzag !== false && ILLUSTRATIVE.zigzagBridge,
  };
  if (cached && cached.key === JSON.stringify(options)) return cached.value;

  const islands = SPECS.map((s) => buildIsland(s, options));
  const causeway = buildCauseway();

  // 水面上的立体物：三潭石塔 + 船（比例参照）
  const x = islands.find((i) => i.id === 'xiaoyingzhou');
  const h = islands.find((i) => i.id === 'huxinting');
  const waterActors = [];
  [-96, -52, -8].forEach((dx, i) => {
    waterActors.push({
      uid: `lantern-${i}`, kind: 'stoneLantern', sprite: 'stoneLantern',
      x: x.centroid[0] + dx, y: x.centroid[1] + 168 + (i === 1 ? 10 : 0),
      lift: 0, worldH: 17, size: 1, cls: 'prop',
    });
  });
  [
    { dx: 30, dy: 196, rot: -8 }, { dx: -150, dy: 120, rot: 12 },
    { x: h.centroid[0] + 70, y: h.centroid[1] + 46, rot: 6 },
    { x: -700, y: 260, rot: -14 },
  ].forEach((b, i) => {
    waterActors.push({
      uid: `boat-${i}`, kind: 'boat', sprite: 'boat',
      x: b.x ?? x.centroid[0] + b.dx, y: b.y ?? x.centroid[1] + b.dy,
      lift: 0, worldH: 15, size: 1, rot: b.rot || 0, cls: 'boat',
    });
  });

  // 岸边石阶 + 码头（南岸，朝三潭石塔）
  const southIdx = x.ring.reduce((bi, p, i) => (p[1] > x.ring[bi][1] ? i : bi), 0);
  const sp = x.ring[southIdx];
  const dock = [
    [sp[0] - 7, sp[1] - 3], [sp[0] + 7, sp[1] - 3], [sp[0] + 7, sp[1] + 17], [sp[0] - 7, sp[1] + 17],
  ];
  waterActors.push({
    uid: 'steps-xyz', kind: 'steps', sprite: 'steps', x: r1(sp[0]), y: r1(sp[1] - 2),
    lift: RELIEF.shoreLift, worldH: 9, size: 1, cls: 'detail',
  });
  const hSouth = h.ring.reduce((bi, p, i) => (p[1] > h.ring[bi][1] ? i : bi), 0);
  waterActors.push({
    uid: 'steps-hx', kind: 'steps', sprite: 'steps', x: r1(h.ring[hSouth][0]), y: r1(h.ring[hSouth][1] - 2),
    lift: RELIEF.shoreLift, worldH: 9, size: 1, cls: 'detail',
  });

  const dockGeom = [{
    id: 'dock-xyz', z: 18, cls: 'ml-dock', stroke: 'dock', width: 11, island: 'xiaoyingzhou',
    subs: [sub([[sp[0], sp[1] - 5], [sp[0], sp[1] + 18]], 2.5, false)],
  }];

  const landCover = GEO.canopy
    .filter((c) => {
      const [cx, cy] = c.center;
      return cx > -1800 && cx < 1100 && cy > -600 && cy < 2000;
    })
    .map((c) => ({ pts: smoothRing(c.world, 0.35, 4), areaKm2: c.areaKm2 }));

  const water = GEO.waters[0];
  const waterPts = smoothRing(water.world, 0.4, 5);
  const mainland = buildMainland(waterPts);
  const value = {
    options,
    islands, causeway,
    waterPts,
    mainland,
    landCover,
    waterActors,
    dockGeom,
    stats: {
      islandCount: islands.length,
      treeCount: islands.reduce((n, i) => n + i.actors.filter((a) => a.cls === 'tree').length, 0)
        + causeway.actors.length + mainland.actors.length,
      shrubCount: islands.reduce((n, i) => n + i.actors.filter((a) => a.cls === 'shrub').length, 0),
      detailCount: islands.reduce((n, i) => n + i.actors.filter((a) => a.cls === 'detail').length, 0)
        + waterActors.filter((a) => a.cls === 'detail').length,
      buildingCount: islands.reduce((n, i) => n + i.buildings.length, 0) + waterActors.filter((a) => a.cls === 'prop').length,
      groveCount: islands.reduce((n, i) => n + i.groves.length, 0),
      terraceCount: islands.reduce((n, i) => n + i.terraces.length, 0),
    },
  };
  cached = { key: JSON.stringify(options), value };
  return value;
}

/** 立体物定位变换（有界缩放 + 抬升） */
export function spriteTransform(item, cameraScale, reliefK = 1) {
  const sp = item.spriteDef;
  const cls = item.cls || 'tree';
  const minPx = STYLE.minPx[cls] ?? STYLE.minPx.tree;
  const maxPx = STYLE.maxPx[cls === 'hero' ? 'hero' : 'tree'] ?? 340;
  const screenH = (item.worldH || 30) * cameraScale;
  const targetPx = Math.max(minPx, Math.min(maxPx, screenH));
  const k = targetPx / sp.h / cameraScale;
  const dy = -((item.lift || 0) * reliefK);
  const rot = item.rot ? ` rotate(${item.rot})` : '';
  return `translate(${r1(item.x)} ${r1(item.y + dy)}) scale(${k.toFixed(5)})${rot} translate(${-sp.ax} ${-sp.ay})`;
}

export { pathOf, r1 };
