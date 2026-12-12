/**
 * 实验页入口：相机 + 渲染器 + 交互 + 模式/视角切换 + 性能采样。
 * 暴露 window.__lab 供无头浏览器截图与验收脚本驱动。
 */
import { VIEWS, MODES } from './config.js';
import { MiniCamera } from './camera.js';
import { MiniRenderer } from './renderer.js';
import { setSceneOverrides } from './scene.js';
import { loadXihuAssets, TREE_UNIT_M } from './assets-v1.js';

const svg = document.getElementById('labMap');
const app = document.getElementById('app');
const params = new URLSearchParams(location.search);

function size() {
  const r = app.getBoundingClientRect();
  return { w: r.width || innerWidth, h: r.height || innerHeight };
}
const s0 = size();
const camera = new MiniCamera({ width: s0.w, height: s0.h });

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

const renderer = new MiniRenderer(svg, camera, {
  mode: (MODES.find((m) => m.id === params.get('mode')) || MODES[2]).id,
  showSkeleton: ['1', 'true'].includes(params.get('skeleton')),
  manifest,
});
camera.onChange = () => renderer.render();

// ---- 新资产包 V1：异步加载，D 模式在就绪前自动退回程序化素材 ----
const assetsReady = loadXihuAssets(manifest)
  .then((assets) => {
    renderer.setXihuAssets(assets);
    updateStats();
    return assets;
  })
  .catch((err) => {
    console.warn('[xihu-assets-v1] 加载失败，D 模式暂不可用：', err);
    updateStats();
    return null;
  });

// ---- URL 预设：?view=1&mode=C 便于截图与分享 ----
const viewParam = Number(params.get('view'));
if (Number.isInteger(viewParam) && viewParam >= 0 && viewParam < VIEWS.length) {
  camera.goToView(viewParam, true);
}

// ---- 视角按钮 ----
const viewList = document.getElementById('viewList');
VIEWS.forEach((v, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'lab-view-btn' + (i === camera.view ? ' active' : '');
  b.innerHTML = `<span>${i + 1} · ${v.name}</span><small>${v.hint}</small>`;
  b.addEventListener('click', () => {
    camera.goToView(i);
    viewList.querySelectorAll('.lab-view-btn').forEach((n, j) => n.classList.toggle('active', j === i));
  });
  viewList.appendChild(b);
});

// ---- 素材策略按钮 ----
const modeList = document.getElementById('modeList');
const modeNote = document.getElementById('modeNote');
MODES.forEach((m) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'lab-mode-btn' + (m.id === renderer.mode ? ' active' : '');
  b.innerHTML = `${m.id}<small>${m.name}</small>`;
  b.addEventListener('click', () => {
    renderer.setMode(m.id);
    modeNote.textContent = m.desc;
    modeList.querySelectorAll('.lab-mode-btn').forEach((n) => n.classList.toggle('active', n === b));
    updateStats();
  });
  modeList.appendChild(b);
});
modeNote.textContent = MODES.find((m) => m.id === renderer.mode).desc;

// ---- 骨架开关 ----
const skeletonToggle = document.getElementById('skeletonToggle');
skeletonToggle.checked = renderer.showSkeleton;
skeletonToggle.addEventListener('change', () => renderer.setSkeleton(skeletonToggle.checked));

// ---- 交互 ----
let drag = null;
let pinch = null;
/** 自由缩放后不再高亮任何取景预设；按钮/数字键跳转时再恢复 */
function clearViewActive() {
  viewList.querySelectorAll('.lab-view-btn').forEach((n) => n.classList.remove('active'));
}
svg.addEventListener('wheel', (e) => {
  e.preventDefault();
  const rect = svg.getBoundingClientRect();
  const f = Math.exp(-e.deltaY * 0.0016);
  camera.zoomAt(e.clientX - rect.left, e.clientY - rect.top, f);
  clearViewActive();
  clearTimeout(svg._wheelTimer);
  svg._wheelTimer = setTimeout(() => camera.snap(), 130);
}, { passive: false });

svg.addEventListener('dblclick', (e) => {
  e.preventDefault();
  const rect = svg.getBoundingClientRect();
  const dir = e.shiftKey ? -1 : 1;
  camera.stepZoom(dir, { sx: e.clientX - rect.left, sy: e.clientY - rect.top });
  clearViewActive();
});

svg.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch') {
    if (!pinch) pinch = new Map();
    pinch.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.size === 2) {
      const pts = [...pinch.values()];
      drag = { pinchDist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) };
      clearViewActive();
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
  if (/^[1-9]$/.test(e.key) && Number(e.key) <= VIEWS.length) {
    const i = Number(e.key) - 1;
    camera.goToView(i);
    viewList.querySelectorAll('.lab-view-btn').forEach((n, j) => n.classList.toggle('active', j === i));
  }
  if (['a', 'A', 'b', 'B', 'c', 'C'].includes(e.key)) {
    const m = MODES.find((x) => x.id === e.key.toUpperCase());
    if (m) { renderer.setMode(m.id); updateStats(); modeNote.textContent = m.desc;
      modeList.querySelectorAll('.lab-mode-btn').forEach((n) => n.classList.toggle('active', n.textContent.startsWith(m.id))); }
  }
  if (['d', 'D'].includes(e.key)) {
    renderer.setMode('D'); updateStats(); modeNote.textContent = MODES.find((x) => x.id === 'D').desc;
    modeList.querySelectorAll('.lab-mode-btn').forEach((n) => n.classList.toggle('active', n.textContent.startsWith('D')));
  }
  if (e.key === 's') { skeletonToggle.checked = !skeletonToggle.checked; renderer.setSkeleton(skeletonToggle.checked); }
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
  const s = renderer.scene.stats;
  const treePx = TREE_UNIT_M * camera.scale;
  const assetLine = renderer.assets
    ? `新资产 <b>${renderer.assets.symbols.length}</b> symbol · 乔木屏高 <b>${treePx.toFixed(1)}</b> px`
      + ` · 松 <b>${(treePx * 1.15).toFixed(1)}</b> px`
    : '新资产加载中…';
  statsEl.innerHTML =
    `视角 scale <b>${camera.scale.toFixed(3)}</b> px/m · FPS <b>${fps.toFixed(0)}</b><br>` +
    `模式 <b>${renderer.mode}</b> · 立体物可见 <b>${renderer.stats.actors}</b><br>` +
    `全湖树 <b>${s.treeCount}</b> · 灌木 <b>${s.shrubCount}</b> · 湖石 <b>${s.rockCount}</b><br>` +
    `岛 <b>${s.islandCount}</b> · 建筑/桥 <b>${s.buildingCount}</b> · 预留框 <b>${s.placeholderCount}</b><br>` +
    `道路 <b>${s.roadCount}</b> 条 · 总长 <b>${(s.roadLengthM / 1000).toFixed(1)}</b> km<br>` +
    `陆地挤出 <b>${s.landLiftM.toFixed(1)} m</b> · DOM 节点 <b>${renderer.stats.domNodes}</b><br>` +
    `${assetLine}<br>` +
    `岛面积 小瀛洲 <b>${(renderer.scene.islands[0].areaM2 / 10000).toFixed(1)}</b> 公顷`;
}
updateStats();
setInterval(updateStats, 600);

// ---- 验收接口 ----
window.__lab = {
  camera, renderer, assetsReady,
  goView: (i) => camera.goToView(i, true),
  setMode: (m) => { renderer.setMode(m); updateStats(); },
  setSkeleton: (on) => renderer.setSkeleton(on),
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
    landLiftM: renderer.scene.stats.landLiftM,
    roads: (renderer.scene.roads || []).map((r) => ({
      id: r.id, name: r.name, lengthM: +r.lengthM.toFixed(1),
      widthM: r.width, casingM: r.casing, points: r.pts.length, label: r.label,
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
