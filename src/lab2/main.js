/**
 * V0.2 实验页入口：相机 + 渲染器 + 交互 + 视角/模式切换 + 统计。
 * 暴露 window.__lab2 供无头浏览器截图与验收脚本驱动。
 */
import { VIEWS, MODES } from './config.js';
import { MiniCamera } from './camera.js';
import { MiniRenderer2 } from './renderer.js';

const svg = document.getElementById('labMap');
const app = document.getElementById('app');
const params = new URLSearchParams(location.search);

function size() {
  const r = app.getBoundingClientRect();
  return { w: r.width || innerWidth, h: r.height || innerHeight };
}
const s0 = size();
const camera = new MiniCamera({ width: s0.w, height: s0.h });
const renderer = new MiniRenderer2(svg, camera, {
  mode: (MODES.find((m) => m.id === params.get('mode')) || MODES[2]).id,
  showSkeleton: ['1', 'true'].includes(params.get('skeleton')),
  sceneOptions: { pond: params.get('pond') !== '0' },
});
camera.onChange = () => renderer.render();

// ---- URL 预设：?view=1&mode=C&skeleton=1&pond=0 ----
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
  if (e.key >= '1' && e.key <= String(VIEWS.length)) {
    const i = Number(e.key) - 1;
    camera.goToView(i);
    viewList.querySelectorAll('.lab-view-btn').forEach((n, j) => n.classList.toggle('active', j === i));
  }
  if (['a', 'A', 'b', 'B', 'c', 'C'].includes(e.key)) {
    const m = MODES.find((x) => x.id === e.key.toUpperCase());
    if (m) {
      renderer.setMode(m.id); updateStats(); modeNote.textContent = m.desc;
      modeList.querySelectorAll('.lab-mode-btn').forEach((n) => n.classList.toggle('active', n.textContent.startsWith(m.id)));
    }
  }
  if (e.key === 's') { skeletonToggle.checked = !skeletonToggle.checked; renderer.setSkeleton(skeletonToggle.checked); }
});

window.addEventListener('resize', () => { const n = size(); camera.resize(n.w, n.h); });

// ---- 统计 ----
const statsEl = document.getElementById('labStats');
let nodeCount = 0;
function updateStats() {
  const s = renderer.scene.stats;
  nodeCount = renderer.countNodes();
  statsEl.innerHTML =
    `视角 scale <b>${camera.scale.toFixed(3)}</b> px/m · 地形系数 <b>${renderer.stats.reliefK?.toFixed(2) || '1.00'}</b><br>` +
    `模式 <b>${renderer.mode}</b> · 立体物可见 <b>${renderer.stats.actors}</b><br>` +
    `树 <b>${s.treeCount}</b> · 灌木 <b>${s.shrubCount}</b> · 细节 <b>${s.detailCount}</b> · 建筑 <b>${s.buildingCount}</b><br>` +
    `树群 <b>${s.groveCount}</b> · 梯田层 <b>${s.terraceCount}</b> · DOM <b>${nodeCount}</b>`;
}
updateStats();
setInterval(updateStats, 700);

// ---- 验收接口 ----
window.__lab2 = {
  camera, renderer,
  goView: (i) => camera.goToView(i, true),
  setMode: (m) => renderer.setMode(m),
  setSkeleton: (on) => renderer.setSkeleton(on),
  snapshot: () => ({
    view: camera.view, scale: camera.scale, center: { ...camera.center },
    mode: renderer.mode, stats: { ...renderer.stats }, nodes: renderer.countNodes(),
  }),
  scene: renderer.scene.stats,
};
