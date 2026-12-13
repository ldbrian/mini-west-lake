/**
 * 页面入口：相机 + 渲染器 + 交互 + 缩放尺/地标目录 + 性能采样。
 * 暴露 window.__lab 供无头浏览器截图与验收脚本驱动。
 *
 * 界面只保留两件「产品」控件：左侧缩放尺、左侧地标目录。
 * 素材策略（A/B/C/D）、骨架对照、统计面板都收进 ?dev=1 的调试面板，
 * 截图默认不出现——这一版是要拿去给读者看的。
 */
import { VIEWS, MODES, SCALE_TICKS, PLACES, BOATS, CARS } from './config.js';
import { MiniCamera } from './camera.js';
import { MiniRenderer } from './renderer.js';
import { setSceneOverrides } from './scene.js';
import { loadXihuAssets, TREE_UNIT_M } from './assets-v1.js';
import { loadBoats, createBoatFleet } from './boats.js';
import { loadCars, createCarFleet } from './cars.js';

const svg = document.getElementById('labMap');
const app = document.getElementById('app');
const params = new URLSearchParams(location.search);

function size() {
  const r = app.getBoundingClientRect();
  return { w: r.width || innerWidth, h: r.height || innerHeight };
}
const s0 = size();
const camera = new MiniCamera({ width: s0.w, height: s0.h });

/** 打开页面默认停在「全湖」，整片湖和所有地标名一次看全 */
const FULL_VIEW = Math.max(0, VIEWS.findIndex((v) => v.id === 'full'));
const viewParam = params.has('view') ? Number(params.get('view')) : NaN;
const startView = Number.isInteger(viewParam) && viewParam >= 0 && viewParam < VIEWS.length
  ? viewParam : FULL_VIEW;
camera.goToView(startView, true);

// 桥的 ends / 桥台宽 / 桥面高一律以新包 assets.json 为准：
// 先读清单再建场景，才能让堤断口宽度与 v4 桥台严格对上。
const manifest = await fetch('assets/xihu-v1/assets/assets.json', { cache: 'no-store' })
  .then((r) => (r.ok ? r.json() : null))
  .catch(() => null);

// 可视化校准的覆盖表（calib.html 写、这里读）；?overrides=0 可临时忽略
const overridesParam = params.get('overrides');
const overrides = overridesParam === '0' ? null
  : await fetch('src/data/lab-overrides.json', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
if (overrides) setSceneOverrides(overrides);

const DEFAULT_MODE = 'D';
const renderer = new MiniRenderer(svg, camera, {
  mode: (MODES.find((m) => m.id === params.get('mode')) || MODES.find((m) => m.id === DEFAULT_MODE)).id,
  showSkeleton: ['1', 'true'].includes(params.get('skeleton')),
  manifest,
});

// ------------------------------------------------------------------
// 缩放尺：0.20 → 5.00 px/m 对数均分七档，轨道上还有一个跟手的指针
// ------------------------------------------------------------------
const rulerEl = document.getElementById('zoomRuler');
const readoutEl = document.getElementById('zoomReadout');
const SCALE_LO = SCALE_TICKS[0].scale;
const SCALE_HI = SCALE_TICKS[SCALE_TICKS.length - 1].scale;
const LOG_LO = Math.log(SCALE_LO);
const LOG_HI = Math.log(SCALE_HI);

const trackEl = document.createElement('div');
trackEl.className = 'lab-ruler-track';
const fineEl = document.createElement('div');
fineEl.className = 'lab-ruler-fine';
rulerEl.append(trackEl, fineEl);

const tickNodes = SCALE_TICKS.map((t, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'lab-tick';
  b.style.left = `${(i / (SCALE_TICKS.length - 1)) * 100}%`;
  b.title = `缩放到「${t.name}」`;
  b.innerHTML = `<i></i><span>${t.name}</span>`;
  b.addEventListener('click', () => {
    camera.zoomTo(t.scale);
    clearPlaceActive();
  });
  rulerEl.appendChild(b);
  return b;
});

const needleEl = document.createElement('div');
needleEl.className = 'lab-ruler-needle';
rulerEl.appendChild(needleEl);

const scalePct = (s) => Math.min(1, Math.max(0, (Math.log(s) - LOG_LO) / (LOG_HI - LOG_LO)));

let lastReadout = '';
let lastTick = -2;
function syncZoomUi() {
  needleEl.style.left = `${(scalePct(camera.scale) * 100).toFixed(2)}%`;
  // 一屏多少米 = 视口宽度 / (px/m)，比「1:2000」这种缩尺比更好读
  const meters = camera.width / camera.scale;
  const txt = meters >= 950 ? `一屏 ${(meters / 1000).toFixed(2)} km` : `一屏 ${Math.round(meters)} m`;
  if (txt !== lastReadout) { readoutEl.textContent = txt; lastReadout = txt; }
  let best = 0;
  let bestD = Infinity;
  SCALE_TICKS.forEach((t, i) => {
    const d = Math.abs(Math.log(camera.scale / t.scale));
    if (d < bestD) { bestD = d; best = i; }
  });
  if (best !== lastTick) {
    tickNodes.forEach((n, i) => n.classList.toggle('active', i === best));
    lastTick = best;
  }
}

// ------------------------------------------------------------------
// 地标目录：点一条 → 飞到该地标，按各自的倍率停住
// ------------------------------------------------------------------
const placeListEl = document.getElementById('placeList');
const placeCountEl = document.getElementById('placeCount');
placeCountEl.textContent = `${PLACES.length} 处`;

const placeNodes = PLACES.map((p, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'lab-place';
  b.innerHTML = `<span class="lab-num">${String(i + 1).padStart(2, '0')}</span>`
    + `<span class="lab-pname">${p.name}</span>`
    + `<span class="lab-phint">${p.hint}</span>`;
  b.addEventListener('click', () => goPlace(p.id));
  placeListEl.appendChild(b);
  return b;
});

function clearPlaceActive() {
  placeNodes.forEach((n) => n.classList.remove('active'));
}

/** 取景中心 = 地标锚点 + aim（立牌地标要把塔顶抬进画面） */
function goPlace(id) {
  const idx = PLACES.findIndex((p) => p.id === id);
  if (idx < 0) return;
  const p = PLACES[idx];
  camera.flyTo([p.at[0], p.at[1] + (p.aim || 0)], p.scale);
  placeNodes.forEach((n, i) => n.classList.toggle('active', i === idx));
}

// 相机一动就同步指针。渲染合并到下一帧：拖拽时 pointermove 一帧可能来两次、
// 滚轮更是连发十几个事件，逐个 render 会把 1800 个节点的改属性做十几遍。
let renderPending = 0;
camera.onChange = () => {
  syncZoomUi();
  if (renderPending) return;
  renderPending = requestAnimationFrame(() => {
    renderPending = 0;
    renderer.render();
  });
};
syncZoomUi();

// ---- 新资产包 V1：异步加载，加载完成前 D 模式自动退回程序化素材 ----
const assetsReady = loadXihuAssets(manifest)
  .then((assets) => {
    renderer.setXihuAssets(assets);
    updateStats();
    return assets;
  })
  .catch((err) => {
    console.warn('[xihu-assets-v1] 加载失败：', err);
    updateStats();
    return null;
  });

// ---- 船只：24 张 8 向船图 + 14 艘船的确定性航行 ----
const boatsReady = loadBoats()
  .then((boatAssets) => {
    const fleet = createBoatFleet(boatAssets, renderer.scene, {
      speedMult: BOATS.speedMult,
    });
    renderer.setBoatFleet(fleet);
    updateStats();
    return fleet;
  })
  .catch((err) => {
    console.warn('[boats] 船包加载失败：', err);
    updateStats();
    return null;
  });

// ---- 车辆：72 张 8 向车图 + 41 辆车的路网行驶 ----
const carsReady = loadCars()
  .then((carAssets) => {
    const fleet = createCarFleet(carAssets, renderer.scene, {
      speedMult: CARS.speedMult,
    });
    renderer.setCarFleet(fleet);
    updateStats();
    return fleet;
  })
  .catch((err) => {
    console.warn('[cars] 车包加载失败：', err);
    updateStats();
    return null;
  });

// 船和车共用一条动画节拍；静态物只在相机变化时重排，动态物按缩放决定刷新率。
let lastBoatAt = performance.now();
function boatLoop(now) {
  const dt = Math.min(0.05, Math.max(0, (now - lastBoatAt) / 1000));
  lastBoatAt = now;
  renderer.tickDynamic(dt);
  requestAnimationFrame(boatLoop);
}
requestAnimationFrame(boatLoop);

// ---- 调试面板：?dev=1 打开，或按 h 临时开关 ----
const devParam = (params.get('dev') || params.get('hud') || '').toLowerCase();
document.body.classList.toggle('is-dev', ['1', 'true', 'yes'].includes(devParam));

const skeletonToggle = document.getElementById('skeletonToggle');
skeletonToggle.checked = renderer.showSkeleton;
skeletonToggle.addEventListener('change', () => renderer.setSkeleton(skeletonToggle.checked));

// ---- 交互 ----
let drag = null;
let pinch = null;
svg.addEventListener('wheel', (e) => {
  e.preventDefault();
  const rect = svg.getBoundingClientRect();
  const f = Math.exp(-e.deltaY * 0.0016);
  camera.zoomAt(e.clientX - rect.left, e.clientY - rect.top, f);
  clearPlaceActive();
  clearTimeout(svg._wheelTimer);
  svg._wheelTimer = setTimeout(() => camera.snap(), 130);
}, { passive: false });

svg.addEventListener('dblclick', (e) => {
  e.preventDefault();
  const rect = svg.getBoundingClientRect();
  const dir = e.shiftKey ? -1 : 1;
  camera.stepZoom(dir, { sx: e.clientX - rect.left, sy: e.clientY - rect.top });
  clearPlaceActive();
});

svg.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch') {
    if (!pinch) pinch = new Map();
    pinch.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.size === 2) {
      const pts = [...pinch.values()];
      drag = { pinchDist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) };
      clearPlaceActive();
      return;
    }
  }
  drag = { x: e.clientX, y: e.clientY, moved: 0 };
  try { svg.setPointerCapture(e.pointerId); } catch { /* 模拟环境可能不支持捕获 */ }
});
svg.addEventListener('pointermove', (e) => {
  if (pinch && pinch.has(e.pointerId)) pinch.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (!drag) return;
  if (drag.pinchDist && pinch && pinch.size === 2) {
    const pts = [...pinch.values()];
    const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    camera.zoomAt((pts[0].x + pts[1].x) / 2, (pts[0].y + pts[1].y) / 2, d / drag.pinchDist);
    drag.pinchDist = d;
    return;
  }
  const dx = e.clientX - drag.x;
  const dy = e.clientY - drag.y;
  drag.moved += Math.abs(dx) + Math.abs(dy);
  if (drag.moved > 3) clearPlaceActive();
  camera.panBy(dx, dy);
  drag.x = e.clientX; drag.y = e.clientY;
});
function endPointer(e) {
  if (pinch) { pinch.delete(e.pointerId); if (pinch.size < 2 && drag?.pinchDist) { drag = null; camera.snap(); } }
  if (drag && !drag.pinchDist) { drag = null; }
}
svg.addEventListener('pointerup', endPointer);
svg.addEventListener('pointercancel', endPointer);

window.addEventListener('keydown', (e) => {
  if (e.key === 'h' || e.key === 'H') {
    document.body.classList.toggle('is-dev');
    const on = document.body.classList.contains('is-dev');
    skeletonToggle.checked = renderer.showSkeleton;
    if (on) updateStats();
  }
  if (e.key === 's' && document.body.classList.contains('is-dev')) {
    skeletonToggle.checked = !skeletonToggle.checked;
    renderer.setSkeleton(skeletonToggle.checked);
  }
  // 内部对照用：A/B/C/D 只在调试面板打开时生效
  if (document.body.classList.contains('is-dev') && ['a', 'A', 'b', 'B', 'c', 'C', 'd', 'D'].includes(e.key)) {
    const m = MODES.find((x) => x.id === e.key.toUpperCase());
    if (m) { renderer.setMode(m.id); updateStats(); }
  }
});

window.addEventListener('resize', () => { const n = size(); camera.resize(n.w, n.h); });

// ---- 统计 ----
const statsEl = document.getElementById('labStats');
let fps = 0;
let frameCount = 0;
let fpsFrom = performance.now();
function sampleFps(now) {
  frameCount += 1;
  if (now - fpsFrom >= 1000) {
    fps = (frameCount * 1000) / (now - fpsFrom);
    frameCount = 0;
    fpsFrom = now;
  }
  requestAnimationFrame(sampleFps);
}
requestAnimationFrame(sampleFps);

function updateStats() {
  if (!document.body.classList.contains('is-dev')) return;
  const s = renderer.scene.stats;
  const treePx = TREE_UNIT_M * camera.scale;
  const assetLine = renderer.assets
    ? `素材 <b>${renderer.assets.symbols.length}</b> symbol · 乔木屏高 <b>${treePx.toFixed(1)}</b> px`
      + ` · 松 <b>${(treePx * 1.15).toFixed(1)}</b> px`
    : '素材加载中…';
  const fleet = renderer.boatFleet;
  const boatLine = fleet
    ? `船 <b>${renderer.stats.boats}/${renderer.stats.boatsTotal}</b> 艘`
      + ` · 大 ${fleet.boats.filter((b) => b.key === 'large').length}`
      + ` / 中 ${fleet.boats.filter((b) => b.key === 'medium').length}`
      + ` / 小 ${fleet.boats.filter((b) => b.key === 'small').length}`
      + ` · 倍率 <b>×${fleet.speedMult}</b>`
    : '船加载中…';
  const carFleet = renderer.carFleet;
  const carLine = carFleet
    ? `车 <b>${renderer.stats.cars}/${renderer.stats.carsTotal}</b> 辆 · 在跑 <b>${renderer.stats.carsMoving}</b>`
      + ` · 车道 <b>${carFleet.lanes.length}</b> 条`
      + ` · 环线 <b>${carFleet.loop.length}</b> 段`
    : '车加载中…';
  statsEl.innerHTML =
    `scale <b>${camera.scale.toFixed(3)}</b> px/m · FPS <b>${fps.toFixed(0)}</b><br>` +
    `模式 <b>${renderer.mode}</b> · 立体物可见 <b>${renderer.stats.actors}</b><br>` +
    `${boatLine}<br>` +
    `${carLine}<br>` +
    `全湖树 <b>${s.treeCount}</b> · 灌木 <b>${s.shrubCount}</b> · 湖石 <b>${s.rockCount}</b><br>` +
    `岛 <b>${s.islandCount}</b> · 建筑/桥 <b>${s.buildingCount}</b> · 占位框 <b>${s.placeholderCount}</b><br>` +
    `道路 <b>${s.roadCount}</b> 条 · 总长 <b>${(s.roadLengthM / 1000).toFixed(1)}</b> km<br>` +
    `陆地挤出 <b>${s.landLiftM.toFixed(1)} m</b> · DOM 节点 <b>${renderer.stats.domNodes}</b><br>` +
    `${assetLine}`;
}
updateStats();
setInterval(updateStats, 600);

// ---- 验收接口 ----
window.__lab = {
  camera, renderer, assetsReady, boatsReady, carsReady, places: PLACES, ticks: SCALE_TICKS,
  goView: (i) => camera.goToView(i, true),
  goPlace,
  zoomTo: (s) => camera.zoomTo(s),
  setMode: (m) => { renderer.setMode(m); updateStats(); },
  setSkeleton: (on) => renderer.setSkeleton(on),
  setDev: (on) => { document.body.classList.toggle('is-dev', !!on); updateStats(); },
  /** 船只验收：报告 / 调倍率 / 暂停 / 飞近某艘船（uid 或 large/medium/small） */
  boatReport: () => (renderer.boatFleet ? renderer.boatFleet.report() : null),
  setBoatSpeed: (m) => {
    if (!renderer.boatFleet) return null;
    renderer.boatFleet.setSpeedMult(m);
    // 一个倍率管水和陆：调船速时车跟着同倍率走
    renderer.carFleet?.setSpeedMult(renderer.boatFleet.speedMult);
    updateStats();
    return renderer.boatFleet.speedMult;
  },
  setBoatsPaused: (p) => {
    if (!renderer.boatFleet) return null;
    renderer.boatFleet.setPaused(p);
    return renderer.boatFleet.paused;
  },
  focusBoat: (uid, scale = 2.4) => {
    const b = renderer.boatFleet?.boats.find((x) => x.uid === uid)
      || renderer.boatFleet?.boats.find((x) => x.key === uid);
    if (!b) return null;
    camera.flyTo([b.x, b.y], scale);
    return { uid: b.uid, x: b.x, y: b.y, heading: b.heading, type: b.key };
  },
  /** 车辆验收：报告 / 单独调倍率 / 暂停 / 飞近某辆车（uid、group 或 model） */
  carReport: () => (renderer.carFleet ? renderer.carFleet.report() : null),
  setCarSpeed: (m) => {
    if (!renderer.carFleet) return null;
    renderer.carFleet.setSpeedMult(m);
    updateStats();
    return renderer.carFleet.speedMult;
  },
  setCarsPaused: (p) => {
    if (!renderer.carFleet) return null;
    renderer.carFleet.setPaused(p);
    return renderer.carFleet.paused;
  },
  focusCar: (uid, scale = 4.0) => {
    const c = renderer.carFleet?.cars.find((x) => x.uid === uid)
      || renderer.carFleet?.cars.find((x) => x.model === uid)
      || renderer.carFleet?.cars.find((x) => x.key === uid);
    if (!c) return null;
    camera.flyTo([c.x, c.y], scale);
    return { uid: c.uid, model: c.model, x: +c.x.toFixed(1), y: +c.y.toFixed(1), lane: c.lane.roadName };
  },
  snapshot: () => ({
    view: camera.view, scale: camera.scale, center: { ...camera.center },
    mode: renderer.mode, stats: { ...renderer.stats },
  }),
  scenes: renderer.scene.stats,
  /** 全湖铺填验收数据：树/DOM/FPS/厚度/地标框世界坐标与尺寸 */
  fullReport: () => ({
    totalTrees: renderer.scene.stats.treeCount,
    shrubs: renderer.scene.stats.shrubCount,
    rocks: renderer.scene.stats.rockCount,
    domNodes: renderer.stats.domNodes,
    visibleActors: renderer.stats.actors,
    fps: +fps.toFixed(1),
    boats: renderer.boatFleet ? renderer.boatFleet.report() : null,
    cars: renderer.carFleet ? renderer.carFleet.report() : null,
    landLiftM: renderer.scene.stats.landLiftM,
    roads: (renderer.scene.roads || []).map((r) => ({
      id: r.id, name: r.name, lengthM: +r.lengthM.toFixed(1),
      width: r.width, casing: r.casing, points: r.pts.length, label: r.label,
    })),
    placeholders: (renderer.scene.placeholders || []).map((p) => ({
      id: p.id, name: p.name,
      x: p.x, y: p.y, w: p.w, h: p.h,
      lonlat: p.lonlat, raw: p.raw, adjusted: p.adjusted, onWater: p.onWater,
      shoreDistM: p.shoreDistM, source: p.source,
    })),
    bridges: {
      baidi: Object.fromEntries(Object.entries(renderer.scene.causeways
        .find((c) => c.id === 'baidi')?.bridgeInfo || {}).map(([k, b]) => [k, {
        worldEnds: b.worldEnds, span: b.span, endWidthM: b.endWidthM,
      }])),
      sudi: Object.fromEntries(Object.entries(renderer.scene.causeways
        .find((c) => c.id === 'sudi')?.bridgeInfo || {}).map(([k, b]) => [k, {
        worldEnds: b.worldEnds, span: b.span, endWidthM: b.endWidthM, at: b.at,
      }])),
    },
  }),
  /** 验收数据：TREE_UNIT_M、各档 px/m、各类资产名义屏高、DOM 与装载情况 */
  assetReport: () => {
    const scaleRef = renderer.assets?.scaleRef || {};
    const pxFor = (key, scale, f = 1) =>
      +(TREE_UNIT_M * (scaleRef[key] ?? 1) * f * scale).toFixed(2);
    const views = VIEWS.map((v) => ({
      id: v.id, scale: v.scale,
      treePxBase: +(TREE_UNIT_M * v.scale).toFixed(2),
      treePxMin: +(TREE_UNIT_M * 0.88 * v.scale).toFixed(2),
      treePxMax: +(TREE_UNIT_M * 1.12 * v.scale).toFixed(2),
      pinePx: pxFor('pine', v.scale),
      shrubPx: pxFor('shrub', v.scale),
      rockPx: pxFor('rock', v.scale),
      santanPx: pxFor('santan', v.scale),
      bridgePx: pxFor('bridge', v.scale),
      landmarkPx: pxFor('huxinting', v.scale),
    }));
    // dPlan / singlePlan 是懒缓存，C 模式会保留上一次 D 的结果；按当前模式过滤
    const inD = renderer.mode === 'D';
    const dNatural = inD ? renderer.actors.filter((i) => i.dPlan) : [];
    const byFamily = {};
    dNatural.forEach((i) => {
      byFamily[i.dPlan.family] = (byFamily[i.dPlan.family] || 0) + 1;
    });
    const singles = inD ? [...new Set(renderer.actors
      .filter((i) => i.singlePlan)
      .map((i) => i.singlePlan.single))] : [];
    const dActive = renderer.actors.filter((i) => i.assetActive && !i.assetLandmark);
    return {
      treeUnitM: TREE_UNIT_M,
      mode: renderer.mode,
      views,
      scaleRef,
      variants: renderer.assets
        ? Object.fromEntries(Object.entries(renderer.assets.families).map(([k, list]) => [k, list.length]))
        : null,
      singles,
      dNaturalCount: dNatural.length,
      dByFamily: byFamily,
      dActive: dActive.length,
      stats: { ...renderer.stats },
      testLandmark: renderer.testLandmark
        ? { x: renderer.testLandmark.x, y: renderer.testLandmark.y,
          worldH: renderer.testLandmark.assetWorldH }
        : null,
    };
  },
};
