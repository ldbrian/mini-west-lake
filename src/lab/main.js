/**
 * 页面入口：相机 + 渲染器 + 交互 + 缩放尺/地标目录 + 性能采样。
 * 暴露 window.__lab 供无头浏览器截图与验收脚本驱动。
 *
 * 界面只保留两件「产品」控件：左侧缩放尺、左侧地标目录。
 * 素材策略（A/B/C/D）、骨架对照、统计面板都收进 ?dev=1 的调试面板，
 * 截图默认不出现——这一版是要拿去给读者看的。
 */
import { VIEWS, MODES, SCALE_TICKS, PLACES, BOATS, CARS, MOTION, fitFullScale } from './config.js';
import { MiniCamera } from './camera.js';
import { MiniRenderer } from './renderer.js';
import { setSceneOverrides } from './scene.js';
import { loadXihuAssets, TREE_UNIT_M } from './assets-v1.js';
import { loadBoats, createBoatFleet } from './boats.js';
import { loadCars, createCarFleet } from './cars.js';
import { loadPeople, createPeopleFleet } from './people.js';
import { PEOPLE_POSITIONS } from './people-positions.js';
import { MotionLayer } from './motion-layer.js';

const svg = document.getElementById('labMap');
const app = document.getElementById('app');
const params = new URLSearchParams(location.search);

/*
 * 运动层：船 / 车 / 人 / 鸟全部画在这张 canvas 上。
 * 它覆盖整个视口、压在 SVG 上面（HUD 的 z-index 更高）、不接收指针事件。
 * 绘制矩阵每帧从 svg.getScreenCTM() 取，所以图层缓存的平移/缩放动画、
 * 滚轮预览都被精确镜像，不需要再维护第二套相机状态。
 */
const motionCanvas = document.createElement('canvas');
motionCanvas.id = 'labMotion';
app.appendChild(motionCanvas);
const motion = new MotionLayer(motionCanvas);

/*
 * 与 lab.css 里 #labMap 的四边冗余一致。这 500 px 不只是「防露底」，
 * 更是图层缓存的容量：viewBox 冻结时，画布上已经光栅化的内容覆盖
 * 视口外 500 px，这段范围内的平移只动 CSS transform，不再重绘 SVG。
 */
const OVERSCAN = 500;
// 累计位移达到冗余的 68% 就回写相机、重锚定一次，留出余量避免露底
const REANCHOR_AT = OVERSCAN * 0.68;
function size() {
  const r = app.getBoundingClientRect();
  return { w: (r.width || innerWidth) + OVERSCAN * 2,
    h: (r.height || innerHeight) + OVERSCAN * 2 };
}
const s0 = size();
// 全湖档按屏幕（不是含 500 px overscan 的画布）宽高算，窄屏也要一次看全整湖
const camera = new MiniCamera({
  width: s0.w, height: s0.h,
  fullScale: fitFullScale(innerWidth, innerHeight),
});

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

// ---- 运动层接线 ----
renderer.attachMotion(motion);
renderer.screenCTM = () => svg.getScreenCTM();
function sizeMotion() {
  const r = app.getBoundingClientRect();
  motion.resize(r.width || innerWidth, r.height || innerHeight, window.devicePixelRatio || 1);
}
sizeMotion();

// ------------------------------------------------------------------
// 缩放尺：0.20 → 5.00 px/m 对数均分五档，轨道上还有一个跟手的指针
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
  // 第一格（全湖）的倍率按屏幕自适应，例如手机上是 0.13 而不是 0.20
  const scale = i === 0 ? camera.minScale : t.scale;
  b.title = `${scale.toFixed(2)} px/m · ${t.name}${t.hint ? ` · ${t.hint}` : ''}`;
  b.innerHTML = `<i></i><span>${t.name}</span><em>${scale.toFixed(2)}</em>`;
  b.addEventListener('click', () => {
    // resize 后最小档会变，这里现取，不用闭包里初始化时的旧值
    camera.zoomTo(i === 0 ? camera.minScale : t.scale);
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
  // 一屏多少米 = 屏幕可见宽度 ÷ (px/m)。不能用 camera.width：它含 500 px
  // 的左右 overscan，读出来会比真实屏幕大 1000 px（宽屏曾显示 12.2 km，
  // 实际 1440 px 屏只看到 7.2 km）。
  const screenW = app.getBoundingClientRect().width || innerWidth;
  const meters = screenW / camera.scale;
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

/*
 * 图层缓存：冻结 viewBox 后，平移只累计成 CSS transform，浏览器直接复用
 * 已经光栅化的 SVG 纹理。只有位移接近画布冗余（OVERSCAN）或发生缩放、
 * 飞行动画时，才把累计位移一次性写回 viewBox、重锚定并重绘一次。
 */
let cachePan = { x: 0, y: 0 };
let cacheSettleTimer = 0;
function reanchor() {
  clearTimeout(cacheSettleTimer);
  renderer.viewBoxFreeze = null;
  cachePan = { x: 0, y: 0 };
  svg.style.transform = '';
  svg.style.willChange = '';
  renderer.layers.labels.style.visibility = '';
  // 同一步里清 transform + 写新 viewBox，浏览器不会在中间绘制，画面连续。
  renderer.render();
}
/*
 * 飞到地标 / 吸附倍率这类相机动画：起始画面先定格成合成层纹理，
 * 动画期间只按相机插值做 CSS translate+scale，落位后再真正 render 一次。
 * 全湖飞行动画 15.8 FPS → 51.7 FPS，且没有中间帧的重绘抖动。
 */
let animBase = null;
camera.onAnimStart = () => {
  if (animBase) return;
  // 动画前先把缓存的平移写回，避免 CSS transform 两套状态打架
  if (renderer.viewBoxFreeze) reanchor();
  const v = camera.viewBox;
  animBase = { scale: camera.scale, minX: v.minX, minY: v.minY };
  svg.style.willChange = 'transform';
  svg.style.transformOrigin = '0 0';
  renderer.layers.labels.style.visibility = 'hidden';
};
camera.onAnimEnd = () => {
  if (!animBase) return;
  animBase = null;
  svg.style.transform = '';
  svg.style.willChange = '';
  renderer.layers.labels.style.visibility = '';
  renderer.render();
};
camera.onChange = () => {
  syncZoomUi();
  if (animBase) {
    const v = camera.viewBox;
    const k = camera.scale / animBase.scale;
    const tx = camera.scale * (animBase.minX - v.minX);
    const ty = camera.scale * (animBase.minY - v.minY);
    svg.style.transform = `translate(${tx.toFixed(2)}px, ${ty.toFixed(2)}px) scale(${k.toFixed(6)})`;
    return;
  }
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

// ---- 车辆：72 张 8 向车图 + 18 辆车的路网行驶 ----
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

// ---- 人物 / 白鹭：90 张 16 px/m 贴图 + 步道行人、骑行、飞鸟、定点场景 ----
const peopleReady = loadPeople()
  .then((peopleAssets) => {
    const fleet = createPeopleFleet(peopleAssets, renderer.scene, PEOPLE_POSITIONS, {
      seed: 20261214,
    });
    renderer.setPeopleFleet(fleet);
    updateStats();
    return fleet;
  })
  .catch((err) => {
    console.warn('[people] 人物包加载失败：', err);
    updateStats();
    return null;
  });

// 船/车/人共用一条动画节拍；静态物只在相机变化时重排，动态物全部走 canvas。
let lastBoatAt = performance.now();
function boatLoop(now) {
  const dt = Math.min(0.05, Math.max(0, (now - lastBoatAt) / 1000));
  lastBoatAt = now;
  // 画不画由隐藏状态决定：图层缓存/拖拽/飞行时 canvas 也跟着 getScreenCTM 走，
  // 反而比 SVG 冻结更顺。标签页不可见时 rAF 本来就会停，这里再兜一层。
  renderer.tickDynamic(dt, !document.hidden);
  requestAnimationFrame(boatLoop);
}
requestAnimationFrame(boatLoop);

// 标签页不可见：暂停模拟，回来时重置节拍，避免一次补上几十秒位移
document.addEventListener('visibilitychange', () => {
  const hidden = document.hidden;
  renderer.boatFleet?.setPaused(hidden);
  renderer.carFleet?.setPaused(hidden);
  renderer.peopleFleet?.setPaused(hidden);
  if (!hidden) lastBoatAt = performance.now();
});

// ---- 调试面板：?dev=1 打开，或按 h 临时开关 ----
const devParam = (params.get('dev') || params.get('hud') || '').toLowerCase();
document.body.classList.toggle('is-dev', ['1', 'true', 'yes'].includes(devParam));

const skeletonToggle = document.getElementById('skeletonToggle');
skeletonToggle.checked = renderer.showSkeleton;
skeletonToggle.addEventListener('change', () => renderer.setSkeleton(skeletonToggle.checked));

// ---- 交互 ----
let drag = null;
let pinch = null;
/*
 * 滚轮连续 events 若每次都走 camera.zoomAt → render，一秒十几个事件就是十几次
 * 全图重绘。缩放手势期间同样只动合成层：按焦点做 CSS scale 预览，
 * 停手 140 ms 后一次性把累计倍率写回相机（相机自己的吸附照旧）。
 */
let wheelPreview = null;
const commitWheel = () => {
  clearTimeout(wheelPreview?.timer);
  if (!wheelPreview) return;
  const { fx, fy, factor } = wheelPreview;
  wheelPreview = null;
  svg.style.transform = '';
  svg.style.willChange = '';
  renderer.layers.labels.style.visibility = '';
  // 缩放前把缓存的平移落回 viewBox：否则冻结的画布配新倍率会错位
  if (renderer.viewBoxFreeze) reanchor();
  if (Math.abs(Math.log(factor)) > 1e-4) camera.zoomAt(fx, fy, factor);
  camera.snap();
};
svg.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (!wheelPreview) {
    // 缩放从当前真实取景开始：先把平移缓存落回 viewBox
    if (renderer.viewBoxFreeze) reanchor();
    const rect = svg.getBoundingClientRect();
    wheelPreview = { fx: e.clientX - rect.left, fy: e.clientY - rect.top,
      factor: 1, base: camera.scale, timer: 0 };
    svg.style.willChange = 'transform';
    svg.style.transformOrigin = '0 0';
    // 文字被 CSS scale 放大就会变成巨字（标签实际字号由相机倍率控制），
    // 手势预览期间先收起来，提交后 renderer 会按新倍率重排。
    renderer.layers.labels.style.visibility = 'hidden';
  }
  const lo = camera.minScale / wheelPreview.base;   // 全湖档按屏幕自适应，不用写死的 0.20
  const hi = SCALE_TICKS[SCALE_TICKS.length - 1].scale / wheelPreview.base;
  wheelPreview.factor = Math.max(lo, Math.min(hi,
    wheelPreview.factor * Math.exp(-e.deltaY * 0.0016)));
  const { fx, fy, factor } = wheelPreview;
  svg.style.transform = `translate(${fx}px, ${fy}px) scale(${factor}) translate(${-fx}px, ${-fy}px)`;
  clearPlaceActive();
  clearTimeout(wheelPreview.timer);
  wheelPreview.timer = setTimeout(commitWheel, 140);
}, { passive: false });

svg.addEventListener('dblclick', (e) => {
  e.preventDefault();
  commitWheel();
  const rect = svg.getBoundingClientRect();
  const dir = e.shiftKey ? -1 : 1;
  camera.stepZoom(dir, { sx: e.clientX - rect.left, sy: e.clientY - rect.top });
  clearPlaceActive();
});

svg.addEventListener('pointerdown', (e) => {
  commitWheel();
  // 新一轮手势接管：取消上一轮遗留的回写，避免拖到一半突然重绘
  clearTimeout(cacheSettleTimer);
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
  drag = { x: e.clientX, y: e.clientY, moved: 0, tx: 0, ty: 0 };
  // 拖动期间把整张 SVG 提成合成层：只移动纹理，不重绘 1700 个立体物。
  // 位移累积在 CSS transform 里，相机同步走 silent（见 endPointer / reanchor）。
  svg.style.willChange = 'transform';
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
  drag.tx += dx; drag.ty += dy;
  // 首次位移先冻结画布：viewBox 停在移动前那一帧，位移全部交给 CSS 纹理。
  // 若上一次手势留下了缓存，则沿用原锚点继续叠加。
  if (!renderer.viewBoxFreeze && drag.moved > 3) {
    renderer.viewBoxFreeze = { ...camera.viewBox };
  }
  cachePan.x += dx; cachePan.y += dy;
  // 相机逻辑中心始终跟着手势走（silent 不触发 render），命中测试/缩放焦点才准
  camera.panBy(dx, dy, true);
  // 位移逼近画布冗余边界就回写一次，防止露出画布外的空白
  if (renderer.viewBoxFreeze && (Math.abs(cachePan.x) > REANCHOR_AT || Math.abs(cachePan.y) > REANCHOR_AT)) {
    reanchor();
    // 重锚定后从新画布继续缓存，本次手势余下的位移仍保留在 transform
    cachePan = { x: 0, y: 0 };
    renderer.viewBoxFreeze = { ...camera.viewBox };
    svg.style.transform = 'translate3d(0px, 0px, 0)';
    svg.style.willChange = 'transform';
  } else {
    svg.style.transform = `translate3d(${cachePan.x}px, ${cachePan.y}px, 0)`;
  }
  drag.x = e.clientX; drag.y = e.clientY;
});
function endPointer(e) {
  if (pinch) { pinch.delete(e.pointerId); if (pinch.size < 2 && drag?.pinchDist) { drag = null; camera.snap(); } }
  if (drag && !drag.pinchDist) {
    const { moved } = drag;
    drag = null;
    if (!renderer.viewBoxFreeze) {
      // 没有净位移：恢复干净状态
      svg.style.transform = '';
      svg.style.willChange = '';
    } else {
      // 缓存生效：保留 transform 与冻结画布，浏览器继续复用纹理，不重绘。
      // 位移已经逐帧 silent 写进相机中心，这里不能再 panBy。
      svg.style.willChange = 'transform';
      if (moved <= 3) { cachePan = { x: 0, y: 0 }; svg.style.transform = ''; }
      // 停手一小会儿后回写一次：让船车动画恢复（冻结期它们也定格）。
      // 用定时器错开松手那一帧，用户感觉不到这次重绘。
      clearTimeout(cacheSettleTimer);
      cacheSettleTimer = setTimeout(() => { if (renderer.viewBoxFreeze) reanchor(); }, 420);
    }
  }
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

window.addEventListener('resize', () => {
  const n = size();
  camera.resize(n.w, n.h);
  camera.setFullScale(fitFullScale(innerWidth, innerHeight));
  sizeMotion();
  // 尺上第一格的数字跟着最小档变（宽屏 0.20、手机约 0.13）
  const homeEm = tickNodes[0]?.querySelector('em');
  if (homeEm) homeEm.textContent = camera.minScale.toFixed(2);
});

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
  const peopleFleet = renderer.peopleFleet;
  const peopleLine = peopleFleet
    ? `人 <b>${renderer.stats.people}</b> 个 · 移动 <b>${peopleFleet.actors.filter((a) => a.moving).length}</b>`
      + ` · 倍率 <b>×${peopleFleet.speedMult}</b>`
    : '人物加载中…';
  const mst = renderer.stats.motion;
  const motionLine = mst
    ? `canvas 绘制 <b>${mst.drawn}</b> · 位图 <b>${mst.bmp}</b> · 档 <b>${mst.band}×</b>`
    : '运动层…';
  statsEl.innerHTML =
    `scale <b>${camera.scale.toFixed(3)}</b> px/m · FPS <b>${fps.toFixed(0)}</b><br>` +
    `模式 <b>${renderer.mode}</b> · 立体物可见 <b>${renderer.stats.actors}</b><br>` +
    `${boatLine}<br>` +
    `${carLine}<br>` +
    `${peopleLine}<br>` +
    `${motionLine}<br>` +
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
  camera, renderer, assetsReady, boatsReady, carsReady, motion, places: PLACES, ticks: SCALE_TICKS,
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
  /** 人物验收：报告 / 调倍率 / 暂停 / 飞近某个（uid 或类型名）/ 运动层统计 */
  peopleReady,
  peopleReport: () => (renderer.peopleFleet ? renderer.peopleFleet.report() : null),
  setPeopleSpeed: (m) => {
    if (!renderer.peopleFleet) return null;
    renderer.peopleFleet.setSpeedMult(m);
    updateStats();
    return renderer.peopleFleet.speedMult;
  },
  setPeoplePaused: (p) => {
    if (!renderer.peopleFleet) return null;
    renderer.peopleFleet.setPaused(p);
    return renderer.peopleFleet.paused;
  },
  focusPerson: (uid, scale = 8) => {
    const a = renderer.peopleFleet?.actors.find((x) => x.uid === uid)
      || renderer.peopleFleet?.actors.find((x) => x.key === uid);
    if (!a) return null;
    camera.flyTo([a.x, a.y], scale);
    return {
      uid: a.uid, key: a.key, x: +a.x.toFixed(1), y: +a.y.toFixed(1),
      heading: +(((a.heading % 360) + 360) % 360).toFixed(1),
    };
  },
  motionReport: () => ({
    canvas: { w: motionCanvas.width, h: motionCanvas.height, dpr: motion.dpr },
    stats: { ...renderer.stats.motion },
    bitmap: motion.cache.size,
    loading: motion.loading.size,
    lod: renderer.stats.motion ? undefined : undefined,
    s: camera.scale,
    lodThresholds: { ...MOTION.lod },
    fadeMs: MOTION.fadeMs,
    margin: MOTION.viewMargin,
  }),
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
