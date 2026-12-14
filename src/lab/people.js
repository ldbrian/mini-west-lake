/**
 * 人物 / 小动物：资产加载 + 步道上的散步、骑行与湖面飞鸟
 * ------------------------------------------------------------------
 * 素材 16 px/m，渲染缩放 = 世界 px/m ÷ 16；每素材 2 帧，按 people.json
 * 的 fps 循环；8 向贴图取最近一张、不旋转（22.5° 边界）。锚点逐图读，
 * 脚底中心贴地；`<g id="wake">` 是地面阴影，常显。
 *
 * 运动范围（Brief）：
 *   - 散步游客 12 人 ≈ 4 km/h，苏堤 / 白堤中心线来回走；
 *   - 骑行 4 人 ≈ 12 km/h，同样只在两条堤上；
 *   - 白鹭 3 只 ≈ 25 km/h，湖面上空绕圈，锚点鸟身、无地面阴影，
 *     屏幕 y 上移 6 m × 0.8 × s（≈ 世界 4.8 m）。
 * 目前没有独立步道层，按要求只用苏堤、白堤中心线，人不上车道、不进湖。
 */
import { PEOPLE, MOTION } from './config.js';

const BASE = 'assets/xihu-v1/assets/people/';
const KMH = 1 / 3.6;
const TAU = Math.PI * 2;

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
  while (x > Math.PI) x -= TAU;
  while (x < -Math.PI) x += TAU;
  return x;
};
const headingOf = (dx, dy) => ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;

// ------------------------------------------------------------------
// 资产加载
// ------------------------------------------------------------------

/** people.json：11 种人物/场景 × 8 向 × 2 帧（定点场景只有 1 向） */
export async function loadPeople() {
  const res = await fetch(`${BASE}people.json`, { cache: 'no-store' });
  if (!res.ok) throw new Error('people.json 加载失败');
  const manifest = await res.json();
  const types = {};
  manifest.forEach((entry) => {
    const pxPerM = Number(entry.draw_px_per_m) || 16;
    const headings = {};
    Object.entries(entry.headings).forEach(([deg, frames]) => {
      const d = Number(deg);
      headings[d] = frames.map((h) => ({
        file: h.file,
        base: BASE,
        vb: [Number(h.viewBox[0]), Number(h.viewBox[1])],
        ax: Number(h.anchor[0]),
        ay: Number(h.anchor[1]),
      }));
    });
    types[entry.name] = {
      name: entry.name,
      cn: entry.cn,
      pxPerM,
      unit: 1 / pxPerM,
      fps: Number(entry.fps) || 1,
      moving: !!entry.moving,
      headings,
      headingList: Object.keys(headings).map(Number).sort((a, b) => a - b),
    };
  });
  return { types, manifest };
}

// ------------------------------------------------------------------
// 折线路径（苏堤 / 白堤中心线）
// ------------------------------------------------------------------

function makePath(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i += 1) {
    cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  const len = cum[cum.length - 1];
  return {
    pts,
    cum,
    len,
    at(s) {
      const t = clamp(s, 0, len);
      let lo = 0;
      let hi = cum.length - 2;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (cum[mid] <= t) lo = mid; else hi = mid - 1;
      }
      const a = pts[lo];
      const b = pts[lo + 1] || pts[lo];
      const seg = Math.max(1e-6, cum[lo + 1] - cum[lo]);
      const u = (t - cum[lo]) / seg;
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const d = Math.hypot(dx, dy) || 1;
      return {
        x: a[0] + dx * u,
        y: a[1] + dy * u,
        dx: dx / d,
        dy: dy / d,
        // 左法线（行进方向左侧）
        nx: -dy / d,
        ny: dx / d,
      };
    },
  };
}

const trimPts = (pts, margin) => {
  if (!pts || pts.length < 2) return null;
  const p = makePath(pts);
  const lo = margin;
  const hi = p.len - margin;
  if (hi - lo < 40) return null;
  const res = [];
  for (let s = lo; s < hi; s += 8) {
    const q = p.at(s);
    res.push([q.x, q.y]);
  }
  const q = p.at(hi);
  res.push([q.x, q.y]);
  return res.length >= 2 ? makePath(res) : null;
};

/** 最近的一张图：先按 45° 取整，再在可用航向里取环向最近 */
function artFor(type, headingDeg, frame) {
  const deg = ((Math.round(headingDeg / 45) * 45) % 360 + 360) % 360;
  let best = type.headingList[0];
  let bestD = 999;
  type.headingList.forEach((d) => {
    const diff = Math.abs(((deg - d + 540) % 360) - 180);
    if (diff < bestD) { bestD = diff; best = d; }
  });
  const frames = type.headings[best];
  return frames[frame % frames.length] || frames[0];
}

/**
 * 建人物场：苏堤 6 + 白堤 6 散步、两条堤各 2 名骑行者、3 只白鹭，
 * 以及 positions.statics 里的定点人物。
 *   positions: { statics: [{type, at:[x,y], heading}], flights: [{center, radius, phase}] }
 */
export function createPeopleFleet(peopleAssets, scene, positions = {}, opts = {}) {
  const r = rng(opts.seed || 20261214);
  const paths = {};
  ['sudi', 'baidi'].forEach((id) => {
    const cw = (scene.causeways || []).find((c) => c.id === id);
    const p = trimPts(cw?.axisPts, PEOPLE.pathMarginM);
    if (p) paths[id] = p;
  });
  const pathIds = Object.keys(paths);

  const actors = [];
  const addActor = (typeName, init) => {
    const type = peopleAssets.types[typeName];
    if (!type) return null;
    const a = {
      uid: `person-${typeName}-${actors.length}`,
      key: typeName,
      type,
      moving: !!init.moving,
      x: init.x || 0,
      y: init.y || 0,
      lift: init.lift || 0,
      heading: init.heading || 0,
      art: null,
      frame: 0,
      animTime: r() * 3,
      alpha: 0,
      path: init.path || null,
      s: init.s || 0,
      dir: init.dir || 1,
      speed: init.speed || 0,
      lane: init.lane || 0,
      _visAcc: 0,
    };
    actors.push(a);
    return a;
  };

  // 12 名散步游客：两堤各 6，按路径长度均匀铺开，一半往北一半往南
  const walkTypes = ['people_walker_a', 'people_walker_b'];
  const walkersPerPath = Math.max(1, Math.round(PEOPLE.walkers / Math.max(1, pathIds.length)));
  pathIds.forEach((pid, pi) => {
    const p = paths[pid];
    for (let i = 0; i < walkersPerPath; i += 1) {
      const s = clamp(
        PEOPLE.pathMarginM + ((i + 0.5) / walkersPerPath) * (p.len - PEOPLE.pathMarginM * 2),
        PEOPLE.pathMarginM, p.len - PEOPLE.pathMarginM,
      );
      const q = p.at(s);
      addActor(walkTypes[(pi + i) % walkTypes.length], {
        moving: true, path: p, s, dir: i % 2 ? -1 : 1,
        lane: (i % 2 ? 1 : -1) * (1.1 + (i % 3) * 0.35),
        speed: PEOPLE.walkKmh * KMH * PEOPLE.speedMult,
        x: q.x, y: q.y, heading: headingOf(q.dx, q.dy),
      });
    }
  });

  // 4 名骑行者：两堤各 2，沿堤来回（不下堤）
  pathIds.forEach((pid, pi) => {
    const p = paths[pid];
    for (let i = 0; i < 2; i += 1) {
      const s = clamp(
        PEOPLE.pathMarginM + ((i + 0.35 + pi * 0.3) / 2) * (p.len - PEOPLE.pathMarginM * 2),
        PEOPLE.pathMarginM, p.len - PEOPLE.pathMarginM,
      );
      const q = p.at(s);
      addActor('people_cyclist', {
        moving: true, path: p, s, dir: i % 2 ? -1 : 1,
        lane: (i % 2 ? 1 : -1) * 1.6,
        speed: PEOPLE.cycleKmh * KMH * PEOPLE.speedMult,
        x: q.x, y: q.y, heading: headingOf(q.dx, q.dy),
      });
    }
  });

  // 白鹭：湖面上空绕圈，速度 25 km/h；高度只体现在屏幕 y 偏移
  const flights = positions.flights || [];
  flights.slice(0, PEOPLE.egrets).forEach((f, i) => {
    const ang = (f.phase ?? (i / Math.max(1, flights.length))) * TAU;
    addActor('bird_egret_fly', {
      moving: true,
      flight: { cx: f.center[0], cy: f.center[1], radius: f.radius || 140, ang },
      lift: PEOPLE.egretLiftM,
      speed: PEOPLE.egretKmh * KMH * PEOPLE.speedMult,
      x: f.center[0] + Math.cos(ang) * (f.radius || 140),
      y: f.center[1] + Math.sin(ang) * (f.radius || 140),
    });
  });

  // 定点人物/场景：位置从独立配置读，heading 只有 180 时按最近图取
  (positions.statics || []).forEach((p) => {
    addActor(p.type, {
      x: p.at[0], y: p.at[1],
      heading: p.heading ?? 180,
      lift: p.type === 'bird_egret_stand' ? 0 : 0,
      animTime: (p.phase || 0) * 4,
    });
  });

  const fleet = {
    actors,
    paths,
    types: peopleAssets.types,
    speedMult: PEOPLE.speedMult,
    paused: false,
    time: 0,

    setSpeedMult(m) {
      this.speedMult = clamp(Number(m) || 1, 0.1, 60);
      actors.forEach((a) => {
        if (!a.moving) return;
        if (a.path) {
          const kmh = a.key === 'people_cyclist' ? PEOPLE.cycleKmh : PEOPLE.walkKmh;
          a.speed = kmh * KMH * this.speedMult;
        } else if (a.flight) {
          a.speed = PEOPLE.egretKmh * KMH * this.speedMult;
        }
      });
    },
    setPaused(p) { this.paused = !!p; },

    /** 一帧：视口内正常推进，视口外累计到 1 s 才推进一步 */
    update(dt, view) {
      if (this.paused) return;
      this.time += dt;
      const vis = view ? {
        minX: view.minX - (view.maxX - view.minX) * MOTION.viewMargin,
        maxX: view.maxX + (view.maxX - view.minX) * MOTION.viewMargin,
        minY: view.minY - (view.maxY - view.minY) * MOTION.viewMargin,
        maxY: view.maxY + (view.maxY - view.minY) * MOTION.viewMargin,
      } : null;
      actors.forEach((a) => {
        a.animTime += dt;
        if (!a.moving) return;
        const inside = !vis || (a.x >= vis.minX && a.x <= vis.maxX && a.y >= vis.minY && a.y <= vis.maxY);
        if (inside) {
          a._visAcc = 0;
          this._step(a, dt);
        } else {
          a._visAcc += dt;
          if (a._visAcc >= MOTION.offscreenStep) {
            const step = Math.min(4, a._visAcc);
            a._visAcc = 0;
            this._step(a, step);
          }
        }
      });
    },

    _step(a, dt) {
      if (a.flight) {
        const w = a.speed / Math.max(1, a.flight.radius);
        a.flight.ang = (a.flight.ang + w * dt) % TAU;
        const { cx, cy, radius, ang } = a.flight;
        a.x = cx + Math.cos(ang) * radius;
        a.y = cy + Math.sin(ang) * radius;
        // 逆时针绕圈：切线方向 = (-sin, cos)
        a.heading = headingOf(-Math.sin(ang), Math.cos(ang));
        a.lift = PEOPLE.egretLiftM + Math.sin(a.animTime * 0.9) * 0.5;
        return;
      }
      if (!a.path) return;
      const m = Math.min(PEOPLE.pathMarginM, a.path.len * 0.2);
      a.s += a.dir * a.speed * dt;
      if (a.s > a.path.len - m) { a.s = a.path.len - m; a.dir = -1; }
      else if (a.s < m) { a.s = m; a.dir = 1; }
      const q = a.path.at(a.s);
      a.x = q.x + q.nx * a.lane;
      a.y = q.y + q.ny * a.lane;
      a.heading = headingOf(q.dx * a.dir, q.dy * a.dir);
    },

    /** 给渲染层：当前帧的图 + 锚点（每帧只算一次，结果直接画） */
    syncArt() {
      actors.forEach((a) => {
        a.frame = Math.floor(a.animTime * a.type.fps) % Math.max(1,
          a.type.headings[a.type.headingList[0]].length);
        a.art = artFor(a.type, a.heading, a.frame);
      });
    },

    report() {
      const byType = {};
      actors.forEach((a) => { byType[a.key] = (byType[a.key] || 0) + 1; });
      return {
        count: actors.length,
        byType,
        moving: actors.filter((a) => a.moving).length,
        speedMult: this.speedMult,
        paused: this.paused,
        paths: Object.fromEntries(Object.entries(paths).map(([k, p]) => [k, +p.len.toFixed(1)])),
        actors: actors.map((a) => ({
          uid: a.uid, key: a.key,
          x: +a.x.toFixed(1), y: +a.y.toFixed(1),
          heading: +((a.heading % 360 + 360) % 360).toFixed(1),
          art: a.art ? a.art.file : null,
          lane: a.lane, moving: a.moving,
        })),
      };
    },
  };

  actors.forEach((a) => {
    if (a.flight) { a.heading = 0; a.art = artFor(a.type, 0, 0); }
    else a.art = artFor(a.type, a.heading, 0);
  });
  fleet.syncArt();
  return fleet;
}
