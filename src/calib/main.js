/**
 * 可视化坐标校准
 * ------------------------------------------------------------------
 * 目的：道路/地标/自定义点位的世界坐标，用「拖」而不是改代码来定。
 *
 * 数据流：
 *   state.roads / state.marks  ← 启动时用「无覆盖」场景的几何做基线
 *        ↓ 只把改过的对象写进覆盖表
 *   setSceneOverrides(payload) → buildScene()
 *        ↓ 保存
 *   POST /api/lab-overrides → src/data/lab-overrides.json
 *        ↓ lab.html 启动时读同一个文件
 *   实验页 / 正式地图链接原样生效
 *
 * 只改实验页：正式地图的 skeleton / geo-extracted 一行不动。
 */
import { MiniCamera } from '../lab/camera.js';
import { MiniRenderer } from '../lab/renderer.js';
import { buildScene, setSceneOverrides, refineRoad } from '../lab/scene.js';
import { ROADS, VIEWS } from '../lab/config.js';
import { polyline, fromWorld } from '../geo.js';

const NS = 'http://www.w3.org/2000/svg';
const app = document.getElementById('app');
const svg = document.getElementById('calibMap');
const els = {
  list: document.getElementById('list'),
  detail: document.getElementById('detail'),
  saveState: document.getElementById('saveState'),
  hint: document.getElementById('hint'),
  tabs: document.getElementById('tabs'),
  underlay: document.getElementById('underlayToggle'),
  grid: document.getElementById('gridToggle'),
  frame: document.getElementById('frameToggle'),
  btnSave: document.getElementById('btnSave'),
  btnUndo: document.getElementById('btnUndo'),
  btnReset: document.getElementById('btnReset'),
  btnExport: document.getElementById('btnExport'),
};

const r1 = (v) => Math.round(v * 10) / 10;
const clone = (v) => JSON.parse(JSON.stringify(v));
const el = (tag, attrs = {}) => {
  const node = document.createElementNS(NS, tag);
  Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, String(v)));
  return node;
};

function size() {
  const r = app.getBoundingClientRect();
  return { w: r.width || innerWidth, h: r.height || innerHeight };
}
const s0 = size();
const camera = new MiniCamera({ width: s0.w, height: s0.h });

let renderer = null;
let assets = null;
let manifest = null;
const state = {
  roads: {},     // id -> { points: [[x,y]…], dirty }
  marks: {},     // id -> { id, name, x, y, w, h, kind, custom, dirty }
  sel: null,     // { type: 'road' | 'mark', id }
  selPoint: -1,
  tab: 'road',
  adding: false,
  history: [],
  dirty: false,
};
let baseline = { roads: {}, marks: {} };

// ---------------------------------------------------------------- 几何小工具

function cumLengths(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i += 1) {
    cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  return cum;
}

function polyLength(pts) {
  const cum = cumLengths(pts);
  return cum[cum.length - 1] || 0;
}

/** 在折线上按等弧长取 n 个控制点（自定义加点时用） */
function sampleControl(pts, n) {
  if (pts.length <= n) return pts.map((p) => [p[0], p[1]]);
  const cum = cumLengths(pts);
  const total = cum[cum.length - 1] || 1;
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const target = (total * i) / (n - 1);
    let j = 1;
    while (j < cum.length - 1 && cum[j] < target) j += 1;
    const seg = cum[j] - cum[j - 1] || 1;
    const t = (target - cum[j - 1]) / seg;
    out.push([
      pts[j - 1][0] + (pts[j][0] - pts[j - 1][0]) * t,
      pts[j - 1][1] + (pts[j][1] - pts[j - 1][1]) * t,
    ]);
  }
  return out;
}

/** 预览线与落盘后的最终线走同一套 refine，避免「拖时一个样、保存后又变」 */
function pathOfControl(points, minEdge = 14) {
  const pts = refineRoad(points, minEdge);
  return polyline(pts.map((p) => [r1(p[0]), r1(p[1])]));
}

function roadMinEdge(spec) {
  return Math.max(12, spec.width / 2 + 2);
}

/**
 * Ramer–Douglas–Peucker：把渲染好的密集线形压成少量控制点，
 * 误差控制在 eps 米内。这样「没拖过的路段」形状几乎不变，
 * 只有被人拖过的那一两个点会真正影响线形。
 */
function simplifyPoints(points, eps) {
  if (points.length < 3) return points.map((p) => [p[0], p[1]]);
  const keep = new Set([0, points.length - 1]);
  const stack = [[0, points.length - 1]];
  const distSeg = (p, a, b) => {
    const vx = b[0] - a[0]; const vy = b[1] - a[1];
    const wx = p[0] - a[0]; const wy = p[1] - a[1];
    const l2 = vx * vx + vy * vy || 1;
    const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / l2));
    return Math.hypot(p[0] - (a[0] + vx * t), p[1] - (a[1] + vy * t));
  };
  while (stack.length) {
    const [a, b] = stack.pop();
    let worst = 0; let wi = -1;
    for (let i = a + 1; i < b; i += 1) {
      const d = distSeg(points[i], points[a], points[b]);
      if (d > worst) { worst = d; wi = i; }
    }
    if (worst > eps && wi > 0) {
      keep.add(wi);
      stack.push([a, wi], [wi, b]);
    }
  }
  return [...keep].sort((m, n) => m - n).map((i) => [points[i][0], points[i][1]]);
}

function nearestSegment(points, p) {
  let best = { i: 0, d: Infinity, at: p };
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i]; const b = points[i + 1];
    const vx = b[0] - a[0]; const vy = b[1] - a[1];
    const wx = p[0] - a[0]; const wy = p[1] - a[1];
    const l2 = vx * vx + vy * vy || 1;
    const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / l2));
    const q = [a[0] + vx * t, a[1] + vy * t];
    const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (d < best.d) best = { i, d, at: q };
  }
  return best;
}

function toWorld(e) {
  const r = svg.getBoundingClientRect();
  return camera.screenToWorld(e.clientX - r.left, e.clientY - r.top);
}

// ---------------------------------------------------------------- 覆盖表 <-> state

function payloadFromState({ onlyDirty = true } = {}) {
  const roads = {};
  const placeholders = {};
  const pois = [];
  Object.entries(state.roads).forEach(([id, st]) => {
    if (onlyDirty && !st.dirty) return;
    roads[id] = { points: st.points.map((p) => [r1(p[0]), r1(p[1])]) };
  });
  Object.values(state.marks).forEach((m) => {
    if (onlyDirty && !m.dirty) return;
    if (m.custom) {
      pois.push({ id: m.id, name: m.name, kind: m.kind || 'poi', x: r1(m.x), y: r1(m.y), w: m.w, h: m.h });
    } else {
      placeholders[m.id] = { x: r1(m.x), y: r1(m.y) };
    }
  });
  return { version: 1, roads, placeholders, pois };
}

function applyToScene() {
  setSceneOverrides(payloadFromState());
}

function seedFromScene(scene) {
  state.roads = {};
  state.marks = {};
  scene.roads.forEach((rd) => {
    // 用 RDP 而不是等距取样：没拖过的路段形状原样保留，拖一个点只影响附近。
    // 提取岸线有少量抖动，压完再合并过近的点，免得手柄挤成一坨。
    let eps = 7;
    let pts = simplifyPoints(rd.pts, eps);
    while (pts.length > 40 && eps < 60) { eps *= 1.5; pts = simplifyPoints(rd.pts, eps); }
    const merged = [];
    pts.forEach((p) => {
      const last = merged[merged.length - 1];
      if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= 26) merged.push(p);
    });
    const end = pts[pts.length - 1];
    const lastM = merged[merged.length - 1];
    if (lastM && Math.hypot(end[0] - lastM[0], end[1] - lastM[1]) > 1) merged.push(end);
    state.roads[rd.id] = { points: merged, dirty: false };
  });
  scene.placeholders.forEach((p) => {
    state.marks[p.id] = {
      id: p.id, name: p.name, x: p.x, y: p.y, w: p.w, h: p.h,
      kind: p.kind || 'poi', custom: !!p.custom, dirty: false,
    };
  });
}

function applyLoaded(ov) {
  if (!ov) return;
  if (ov.roads && typeof ov.roads === 'object') {
    Object.entries(ov.roads).forEach(([id, v]) => {
      if (!state.roads[id] || !Array.isArray(v.points) || v.points.length < 2) return;
      state.roads[id] = { points: v.points.map((p) => [p[0], p[1]]), dirty: true };
    });
  }
  if (ov.placeholders && typeof ov.placeholders === 'object') {
    Object.entries(ov.placeholders).forEach(([id, v]) => {
      const m = state.marks[id];
      if (!m || !Number.isFinite(v.x) || !Number.isFinite(v.y)) return;
      m.x = v.x; m.y = v.y; m.dirty = true;
    });
  }
  if (Array.isArray(ov.pois)) {
    ov.pois.forEach((p) => {
      state.marks[p.id] = {
        id: p.id, name: p.name || '未命名点位', x: p.x, y: p.y,
        w: p.w || 60, h: p.h || 48, kind: p.kind || 'poi', custom: true, dirty: true,
      };
    });
  }
}

// ---------------------------------------------------------------- 覆盖层

function ensureChrome() {
  if (!document.getElementById('calibUnderlay')) {
    const img = el('image', {
      id: 'calibUnderlay', class: 'ce-underlay',
      x: -5318, y: -4120, width: 8084, height: 8720,
      preserveAspectRatio: 'none', opacity: 0.5,
      href: 'assets/basemap/westlake-base-4096.webp',
    });
    img.style.display = 'none';
    svg.appendChild(img);
  }
  if (!document.getElementById('calibGrid')) {
    const g = el('g', { id: 'calibGrid', class: 'ce-grid' });
    g.style.display = 'none';
    svg.appendChild(g);
  }
  if (!document.getElementById('calibLayer')) svg.appendChild(el('g', { id: 'calibLayer' }));
  // 顺序：底图 → 网格 → 编辑层，保证手柄永远在最上面。
  // 每次相机变化都会进来，已经排好就不再动 DOM（避免每帧重排）。
  const last = svg.lastElementChild;
  if (!last || last.id !== 'calibLayer') {
    ['calibUnderlay', 'calibGrid', 'calibLayer'].forEach((id) => {
      const n = document.getElementById(id);
      if (n) svg.appendChild(n);
    });
  }
}

function hideRendererPlaceholders() {
  const g = svg.querySelector('.ml-placeholders');
  if (g) g.style.display = 'none';
}

function setRoadD(id, d) {
  (renderer.roadNodes?.get(id) || []).forEach((node) => node.setAttribute('d', d));
}

function updateMarkNode(id) {
  const m = state.marks[id];
  const node = renderer.placeholderNodes?.find((n) => n.grp.getAttribute('data-id') === id);
  if (!m || !node) return;
  node.rect.setAttribute('x', r1(m.x - m.w / 2));
  node.rect.setAttribute('y', r1(m.y - m.h / 2));
  node.rect.setAttribute('width', m.w);
  node.rect.setAttribute('height', m.h);
  node.t.setAttribute('x', r1(m.x));
  node.t.setAttribute('y', r1(m.y - m.h / 2 - 8));
  node.t.textContent = m.name;
}

function drawGrid() {
  const g = document.getElementById('calibGrid');
  if (!g || els.grid.checked === false) return;
  g.replaceChildren();
  const k = 1 / camera.scale;
  const step = camera.scale > 1.1 ? 50 : camera.scale > 0.3 ? 100 : 200;
  const v = camera.viewBox;
  const x0 = Math.floor(v.minX / step) * step;
  const x1 = Math.ceil(v.maxX / step) * step;
  const y0 = Math.floor(v.minY / step) * step;
  const y1 = Math.ceil(v.maxY / step) * step;
  for (let x = x0; x <= x1; x += step) {
    const major = Math.abs(x % (step * 5)) < 1e-6;
    const l = el('line', { x1: x, y1: v.minY, x2: x, y2: v.maxY, class: major ? 'major' : '' });
    l.setAttribute('stroke-width', k);
    g.appendChild(l);
    if (major) {
      const t = el('text', { x: x + 4 * k, y: v.minY + 13 * k });
      t.setAttribute('font-size', 10 * k);
      t.textContent = String(Math.round(x));
      g.appendChild(t);
    }
  }
  for (let y = y0; y <= y1; y += step) {
    const major = Math.abs(y % (step * 5)) < 1e-6;
    const l = el('line', { x1: v.minX, y1: y, x2: v.maxX, y2: y, class: major ? 'major' : '' });
    l.setAttribute('stroke-width', k);
    g.appendChild(l);
    if (major) {
      const t = el('text', { x: v.minX + 4 * k, y: y - 4 * k });
      t.setAttribute('font-size', 10 * k);
      t.textContent = String(Math.round(y));
      g.appendChild(t);
    }
  }
}

function drawOverlay() {
  const layer = document.getElementById('calibLayer');
  if (!layer) return;
  layer.replaceChildren();
  const k = 1 / camera.scale;

  // 道路：先铺一条透明命中带（拖整条），选中的再画虚线与手柄
  ROADS.forEach((spec) => {
    const st = state.roads[spec.id];
    if (!st) return;
    const d = pathOfControl(st.points, roadMinEdge(spec));
    const hit = el('path', { d, class: 'ce-hit', 'data-calib': 'road', 'data-id': spec.id });
    hit.setAttribute('stroke-width', 28 * k);
    layer.appendChild(hit);

    if (state.sel?.type === 'road' && state.sel.id === spec.id) {
      const line = el('path', { d, class: 'ce-line' });
      line.setAttribute('stroke-width', 2.2 * k);
      layer.appendChild(line);
      st.points.forEach((p, i) => {
        const h = el('circle', {
          cx: p[0], cy: p[1], r: 6 * k, class: 'ce-handle' + (state.selPoint === i ? ' on' : ''),
          'data-calib': 'pt', 'data-id': spec.id, 'data-i': i,
        });
        h.setAttribute('stroke-width', 1.8 * k);
        layer.appendChild(h);
      });
      // 段中点小 +：放大到看得清时才画，否则手柄和 + 会挤成一团
      if (camera.scale >= 0.35) {
        for (let i = 0; i < st.points.length - 1; i += 1) {
          const a = st.points[i]; const b = st.points[i + 1];
          const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
          if (Math.hypot(b[0] - a[0], b[1] - a[1]) * camera.scale < 46) continue;
          const h = el('circle', {
            cx: mid[0], cy: mid[1], r: 4.6 * k, class: 'ce-insert',
            'data-calib': 'insert', 'data-id': spec.id, 'data-i': i,
          });
          h.setAttribute('stroke-width', 1.4 * k);
          layer.appendChild(h);
        }
      }
    }
  });

  // 地标 / 自定义点位（框和名字都由编辑层画，渲染器那套已隐藏）
  if (!els.frame.checked) return;
  Object.values(state.marks).forEach((m) => {
    const on = state.sel?.type === 'mark' && state.sel.id === m.id;
    const rect = el('rect', {
      x: m.x - m.w / 2, y: m.y - m.h / 2, width: m.w, height: m.h, rx: 2 * k,
      class: 'ce-mark' + (on ? ' on' : ''), 'data-calib': 'mark', 'data-id': m.id,
    });
    rect.setAttribute('stroke-width', 1.6 * k);
    layer.appendChild(rect);
    const label = el('text', { x: m.x, y: m.y - m.h / 2 - 6 * k, class: 'ce-label' });
    label.setAttribute('font-size', 11 * k);
    label.setAttribute('stroke', '#fffdf7');
    label.setAttribute('stroke-width', 3 * k);
    label.textContent = m.name;
    layer.appendChild(label);
    if (on) {
      const c = el('path', {
        d: `M ${m.x - 9 * k} ${m.y} H ${m.x + 9 * k} M ${m.x} ${m.y - 9 * k} V ${m.y + 9 * k}`,
        class: 'ce-cross',
      });
      c.setAttribute('stroke-width', 1.2 * k);
      layer.appendChild(c);
    }
  });
}

// ---------------------------------------------------------------- 重建

let rebuildTimer = null;
function scheduleRebuild() {
  clearTimeout(rebuildTimer);
  rebuildTimer = setTimeout(rebuild, 80);
}

function rebuild() {
  applyToScene();
  svg.innerHTML = '';
  renderer = new MiniRenderer(svg, camera, { mode: 'D', manifest });
  if (assets) renderer.setXihuAssets(assets);
  ensureChrome();
  hideRendererPlaceholders();
  drawGrid();
  drawOverlay();
  renderPanel();
}

camera.onChange = () => {
  if (renderer) renderer.render();
  ensureChrome();
  drawGrid();
  drawOverlay();
};

// ---------------------------------------------------------------- 交互

let drag = null;

function snapshot() {
  return {
    roads: clone(state.roads),
    marks: clone(state.marks),
  };
}

function pushHistory(before) {
  state.history.push(before);
  if (state.history.length > 30) state.history.shift();
}

function commit({ rebuildScene = true } = {}) {
  state.dirty = true;
  setSavedState('dirty', '未保存');
  els.btnUndo.disabled = state.history.length === 0;
  if (rebuildScene) scheduleRebuild(); else { drawOverlay(); renderPanel(); }
}

function select(sel) {
  state.sel = sel;
  state.selPoint = -1;
  drawOverlay();
  renderPanel();
}

svg.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const p = toWorld(e);

  if (state.adding) {
    const before = snapshot();
    const n = Object.values(state.marks).filter((m) => m.custom).length + 1;
    const id = `custom-${Date.now().toString(36)}`;
    state.marks[id] = { id, name: `新点位 ${n}`, x: r1(p.x), y: r1(p.y),
      w: 60, h: 48, kind: 'poi', custom: true, dirty: true };
    state.adding = false;
    svg.classList.remove('adding');
    updateAddButton();
    pushHistory(before);
    select({ type: 'mark', id });
    commit();
    return;
  }

  const hit = e.target.closest?.('[data-calib]');
  if (hit) {
    const kind = hit.dataset.calib;
    const id = hit.dataset.id;
    if (kind === 'pt') {
      state.sel = { type: 'road', id };
      state.selPoint = Number(hit.dataset.i);
      const st = state.roads[id];
      drag = {
        kind: 'pt', id, i: state.selPoint, start: p, before: snapshot(), moved: 0,
        minEdge: roadMinEdge(ROADS.find((r) => r.id === id)),
        p0: [st.points[state.selPoint][0], st.points[state.selPoint][1]],
      };
      drawOverlay(); renderPanel();
    } else if (kind === 'insert') {
      const i = Number(hit.dataset.i);
      const st = state.roads[id];
      const mid = [(st.points[i][0] + st.points[i + 1][0]) / 2,
        (st.points[i][1] + st.points[i + 1][1]) / 2];
      const before = snapshot();
      st.points.splice(i + 1, 0, mid);
      st.dirty = true;
      pushHistory(before);
      state.sel = { type: 'road', id };
      state.selPoint = i + 1;
      commit();
    } else if (kind === 'road') {
      state.sel = { type: 'road', id };
      state.selPoint = -1;
      drag = { kind: 'road', id, start: p, before: snapshot(), moved: 0,
        minEdge: roadMinEdge(ROADS.find((r) => r.id === id)),
        origin: state.roads[id].points.map((q) => [q[0], q[1]]) };
      drawOverlay(); renderPanel();
    } else if (kind === 'mark') {
      const m = state.marks[id];
      state.sel = { type: 'mark', id };
      state.selPoint = -1;
      drag = { kind: 'mark', id, start: p, before: snapshot(), moved: 0,
        origin: { x: m.x, y: m.y } };
      drawOverlay(); renderPanel();
    }
    try { svg.setPointerCapture(e.pointerId); } catch { /* 模拟环境 */ }
    e.preventDefault();
    return;
  }

  // 空白：平移
  drag = { kind: 'pan', x: e.clientX, y: e.clientY };
  svg.classList.add('panning');
  try { svg.setPointerCapture(e.pointerId); } catch { /* 模拟环境 */ }
});

svg.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (drag.kind === 'pan') {
    camera.panBy(e.clientX - drag.x, e.clientY - drag.y);
    drag.x = e.clientX; drag.y = e.clientY;
    return;
  }
  const p = toWorld(e);
  const dx = p.x - drag.start.x;
  const dy = p.y - drag.start.y;
  drag.moved = Math.max(drag.moved, Math.hypot(dx, dy));

  if (drag.kind === 'pt') {
    const st = state.roads[drag.id];
    st.points[drag.i] = [drag.p0[0] + dx, drag.p0[1] + dy];
    st.dirty = true;
    setRoadD(drag.id, pathOfControl(st.points, drag.minEdge));
    drawOverlay();
  } else if (drag.kind === 'road') {
    const st = state.roads[drag.id];
    st.points = drag.origin.map((q) => [q[0] + dx, q[1] + dy]);
    st.dirty = true;
    setRoadD(drag.id, pathOfControl(st.points, drag.minEdge));
    drawOverlay();
  } else if (drag.kind === 'mark') {
    const m = state.marks[drag.id];
    m.x = r1(drag.origin.x + dx);
    m.y = r1(drag.origin.y + dy);
    m.dirty = true;
    updateMarkNode(drag.id);
    drawOverlay();
  }
});

function endDrag(e) {
  if (!drag) return;
  svg.classList.remove('panning');
  if (drag.kind === 'pan') { drag = null; return; }
  const moved = drag.moved > 2;
  window.__calib && (window.__calib.lastDrag = {
    kind: drag.kind, id: drag.id, i: drag.i, moved: Math.round(drag.moved),
    p0: drag.p0, origin: drag.origin && { x: drag.origin.x, y: drag.origin.y },
  });
  if (moved) {
    pushHistory(drag.before);
    commit();
  }
  drag = null;
  renderPanel();
  try { svg.releasePointerCapture(e.pointerId); } catch { /* noop */ }
}
svg.addEventListener('pointerup', endDrag);
svg.addEventListener('pointercancel', endDrag);

svg.addEventListener('dblclick', (e) => {
  e.preventDefault();
  const hit = e.target.closest?.('[data-calib]');
  if (hit?.dataset.calib === 'road') {
    const p = toWorld(e);
    const id = hit.dataset.id;
    const st = state.roads[id];
    const near = nearestSegment(st.points, [p.x, p.y]);
    const before = snapshot();
    st.points.splice(near.i + 1, 0, [r1(near.at[0]), r1(near.at[1])]);
    st.dirty = true;
    pushHistory(before);
    state.sel = { type: 'road', id };
    state.selPoint = near.i + 1;
    commit();
  }
});

svg.addEventListener('wheel', (e) => {
  e.preventDefault();
  const rect = svg.getBoundingClientRect();
  camera.zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * 0.0016));
  clearTimeout(svg._wheelTimer);
  svg._wheelTimer = setTimeout(() => camera.snap(), 130);
}, { passive: false });

window.addEventListener('keydown', (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
  if (typing) return;
  if (e.key === 'Escape') { state.adding = false; svg.classList.remove('adding'); updateAddButton(); select(null); return; }
  if (!state.sel) return;

  const step = e.shiftKey ? 10 : 1;
  const nudge = (dx, dy) => {
    const before = snapshot();
    if (state.sel.type === 'road') {
      const st = state.roads[state.sel.id];
      if (state.selPoint < 0) return false;
      st.points[state.selPoint][0] += dx;
      st.points[state.selPoint][1] += dy;
      st.dirty = true;
    } else {
      const m = state.marks[state.sel.id];
      m.x = r1(m.x + dx); m.y = r1(m.y + dy); m.dirty = true;
    }
    pushHistory(before);
    commit();
    return true;
  };
  if (e.key === 'ArrowLeft') { e.preventDefault(); nudge(-step, 0); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); nudge(step, 0); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); nudge(0, -step); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); nudge(0, step); }
  else if (e.key === 'Delete' || e.key === 'Backspace') {
    if (state.sel.type === 'road') {
      const st = state.roads[state.sel.id];
      if (state.selPoint < 0 || st.points.length <= 3) return;
      e.preventDefault();
      const before = snapshot();
      st.points.splice(state.selPoint, 1);
      st.dirty = true;
      pushHistory(before);
      state.selPoint = -1;
      commit();
    }
  }
});

// ---------------------------------------------------------------- 面板

function setSavedState(kind, text) {
  els.saveState.textContent = text;
  els.saveState.className = `calib-state${kind === 'dirty' ? ' dirty' : kind === 'saved' ? ' saved' : ''}`;
}

function markMeta(m) {
  if (m.custom) return `${Math.round(m.x)}, ${Math.round(m.y)}`;
  return `${Math.round(m.x)}, ${Math.round(m.y)}`;
}

function rowButton(kind, id, name, meta, extra = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'calib-row' + (state.sel?.type === kind && state.sel.id === id ? ' active' : '');
  b.innerHTML = `<span class="dot ${kind === 'mark' ? (id.startsWith('custom-') ? 'custom' : 'mark') : ''}"></span>`
    + `<span class="nm">${name}</span>${extra}<span class="meta">${meta}</span>`;
  b.addEventListener('click', () => {
    select({ type: kind, id });
    focusOn(kind, id);
  });
  return b;
}

function focusOn(kind, id) {
  let target = null;
  if (kind === 'road') {
    const pts = state.roads[id].points;
    const c = pts.reduce((a, p) => [a[0] + p[0] / pts.length, a[1] + p[1] / pts.length], [0, 0]);
    target = { x: c[0], y: c[1] };
  } else {
    const m = state.marks[id];
    target = { x: m.x, y: m.y };
  }
  // 只挪中心，不改倍率；已经在画面里就不动
  const v = camera.viewBox;
  const inside = target.x > v.minX + v.width * 0.15 && target.x < v.maxX - v.width * 0.15
    && target.y > v.minY + v.height * 0.15 && target.y < v.maxY - v.height * 0.15;
  if (inside) return;
  camera.center = { x: target.x, y: target.y };
  camera.onChange(camera);
}

function renderPanel() {
  els.list.replaceChildren();
  if (state.tab === 'road') {
    ROADS.forEach((spec) => {
      const st = state.roads[spec.id];
      if (!st) return;
      const len = polyLength(st.points) / 1000;
      const hits = renderer?.scene.roads.find((r) => r.id === spec.id)?.waterHits ?? 0;
      const badge = hits > 0 ? `<span class="badge">落水 ${hits}</span>` : '';
      els.list.appendChild(rowButton('road', spec.id, spec.name,
        `${len.toFixed(2)} km · ${st.points.length} 点${st.dirty ? ' · 已改' : ''}`, badge));
    });
  } else {
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'calib-row';
    add.id = 'btnAdd';
    add.innerHTML = '<span class="dot custom"></span><span class="nm">＋ 新增点位</span>'
      + '<span class="meta">点地图落点</span>';
    add.addEventListener('click', () => {
      state.adding = true;
      svg.classList.add('adding');
      updateAddButton();
    });
    els.list.appendChild(add);
    Object.values(state.marks)
      .sort((a, b) => Number(a.custom) - Number(b.custom))
      .forEach((m) => {
        els.list.appendChild(rowButton('mark', m.id, m.name, markMeta(m), m.dirty ? '<span class="badge">已改</span>' : ''));
      });
  }
  els.tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.tab === state.tab));
  els.tabs.querySelector('[data-tab="road"] b').textContent = String(Object.keys(state.roads).length);
  els.tabs.querySelector('[data-tab="mark"] b').textContent = String(Object.values(state.marks).length);

  renderDetail();
  els.btnReset.disabled = !state.sel;
  els.btnUndo.disabled = state.history.length === 0;
  updateAddButton();
}

function updateAddButton() {
  const btn = document.getElementById('btnAdd');
  if (btn) btn.classList.toggle('active', state.adding);
}

function numberField(label, value, onChange, opts = {}) {
  const wrap = document.createElement('label');
  wrap.className = 'calib-field';
  const span = document.createElement('span');
  span.textContent = label;
  const input = document.createElement('input');
  input.type = 'number';
  input.step = opts.step || 1;
  input.value = String(Math.round(value * 10) / 10);
  input.addEventListener('change', () => {
    const v = Number(input.value);
    if (!Number.isFinite(v)) { input.value = String(value); return; }
    onChange(v);
  });
  wrap.appendChild(span); wrap.appendChild(input);
  return wrap;
}

function renderDetail() {
  const sel = state.sel;
  els.detail.replaceChildren();
  if (!sel) {
    els.detail.innerHTML = '<p class="calib-empty">左侧选一条道路或一个点位；<br>道路上会显示可拖动的控制点。</p>';
    return;
  }

  if (sel.type === 'road') {
    const spec = ROADS.find((r) => r.id === sel.id);
    const st = state.roads[sel.id];
    const rd = renderer?.scene.roads.find((r) => r.id === sel.id);
    const h3 = document.createElement('h3');
    h3.innerHTML = `${spec.name}<small>${st.points.length} 控制点 · ${(polyLength(st.points) / 1000).toFixed(2)} km</small>`;
    els.detail.appendChild(h3);

    const kv = document.createElement('div');
    kv.className = 'calib-kv';
    const geo = fromWorld(state.selPoint >= 0 ? st.points[state.selPoint][0] : st.points[0][0],
      state.selPoint >= 0 ? st.points[state.selPoint][1] : st.points[0][1]);
    kv.innerHTML = `<span>路面宽</span><b>${spec.width} m</b>`
      + `<span>路缘宽</span><b>${spec.casing} m</b>`
      + `<span>落水点</span><b>${rd?.waterHits ?? 0} / ${rd?.pts.length ?? 0}</b>`
      + `<span>线形</span><b>${st.dirty ? '校准值' : '默认值'}</b>`
      + `<span>基准经纬</span><b>${geo.lon.toFixed(5)}, ${geo.lat.toFixed(5)}</b>`;
    els.detail.appendChild(kv);

    if (rd && rd.waterHits > 0) {
      const warn = document.createElement('p');
      warn.className = 'calib-warn';
      warn.textContent = `有 ${rd.waterHits} 个采样点落在水面内，路面会压水。把相关控制点往岸上拖，或删掉绕进水湾的点。`;
      els.detail.appendChild(warn);
    }

    const list = document.createElement('ul');
    list.className = 'calib-pts';
    st.points.forEach((p, i) => {
      const li = document.createElement('li');
      li.className = state.selPoint === i ? 'active' : '';
      const geoP = fromWorld(p[0], p[1]);
      li.innerHTML = `<i>${i}</i>${Math.round(p[0])}, ${Math.round(p[1])}<em>${geoP.lon.toFixed(5)}, ${geoP.lat.toFixed(5)}</em>`;
      li.addEventListener('click', () => {
        state.selPoint = i;
        drawOverlay(); renderDetail();
      });
      list.appendChild(li);
    });
    els.detail.appendChild(list);

    if (state.selPoint >= 0) {
      const p = st.points[state.selPoint];
      const setPt = (x, y) => {
        const before = snapshot();
        st.points[state.selPoint] = [x, y];
        st.dirty = true;
        pushHistory(before);
        commit();
      };
      const row = document.createElement('div');
      row.style.display = 'grid';
      row.style.gridTemplateColumns = '1fr 1fr';
      row.style.gap = '0 8px';
      row.appendChild(numberField('x', p[0], (v) => setPt(v, p[1])));
      row.appendChild(numberField('y', p[1], (v) => setPt(p[0], v)));
      els.detail.appendChild(row);
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'calib-mini';
      del.textContent = '删除这个控制点';
      del.style.cssText = 'width:100%;margin-top:6px;font:inherit;font-size:11px;padding:7px;border-radius:8px;border:1.5px solid #d8d2c0;background:#fffdf7;cursor:pointer;color:#8f3d22';
      del.disabled = st.points.length <= 3;
      del.addEventListener('click', () => {
        if (st.points.length <= 3) return;
        const before = snapshot();
        st.points.splice(state.selPoint, 1);
        st.dirty = true;
        pushHistory(before);
        state.selPoint = -1;
        commit();
      });
      els.detail.appendChild(del);
    }
    return;
  }

  // 地标 / 点位
  const m = state.marks[sel.id];
  const h3 = document.createElement('h3');
  h3.innerHTML = `${m.name}<small>${m.custom ? '自定义点位' : '地标预留位'}</small>`;
  els.detail.appendChild(h3);

  const nameField = document.createElement('label');
  nameField.className = 'calib-field';
  nameField.innerHTML = '<span>名称</span>';
  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.maxLength = 24;
  nameInput.value = m.name;
  nameInput.disabled = !m.custom;
  nameInput.addEventListener('change', () => {
    m.name = nameInput.value.trim() || m.name;
    m.dirty = true;
    commit({ rebuildScene: false });
    updateMarkNode(m.id);
    renderPanel();
  });
  nameField.appendChild(nameInput);
  els.detail.appendChild(nameField);

  const grid = document.createElement('div');
  grid.style.display = 'grid';
  grid.style.gridTemplateColumns = '1fr 1fr';
  grid.style.gap = '0 8px';
  const setPos = (x, y) => {
    const before = snapshot();
    m.x = r1(x); m.y = r1(y); m.dirty = true;
    pushHistory(before);
    commit();
  };
  grid.appendChild(numberField('x', m.x, (v) => setPos(v, m.y)));
  grid.appendChild(numberField('y', m.y, (v) => setPos(m.x, v)));
  if (m.custom) {
    grid.appendChild(numberField('宽', m.w, (v) => { m.w = Math.max(20, v); m.dirty = true; commit(); }));
    grid.appendChild(numberField('高', m.h, (v) => { m.h = Math.max(20, v); m.dirty = true; commit(); }));
  }
  els.detail.appendChild(grid);

  const geo = fromWorld(m.x, m.y);
  const kv = document.createElement('div');
  kv.className = 'calib-kv';
  kv.innerHTML = `<span>经纬</span><b>${geo.lon.toFixed(5)}, ${geo.lat.toFixed(5)}</b>`;
  els.detail.appendChild(kv);

  const rd = renderer?.scene.placeholders.find((p) => p.id === m.id);
  if (rd) {
    const note = document.createElement('p');
    note.className = rd.onWater ? 'calib-warn' : 'calib-ok';
    note.textContent = rd.onWater
      ? `该点落在水面内（离水边 ${rd.shoreDistM} m）。要么是底图岸线缺口，要么位置确实错，请对着底图核。`
      : `离水边 ${rd.shoreDistM} m；在岸边不压水。`;
    els.detail.appendChild(note);
  }

  if (m.custom) {
    const del = document.createElement('button');
    del.type = 'button';
    del.textContent = '删除这个点位';
    del.style.cssText = 'width:100%;margin-top:8px;font:inherit;font-size:11px;padding:7px;border-radius:8px;border:1.5px solid #d8d2c0;background:#fffdf7;cursor:pointer;color:#8f3d22';
    del.addEventListener('click', () => {
      const before = snapshot();
      delete state.marks[m.id];
      pushHistory(before);
      state.sel = null;
      commit();
    });
    els.detail.appendChild(del);
  }
}

// ---------------------------------------------------------------- 动作

els.tabs.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  state.tab = b.dataset.tab;
  renderPanel();
});

els.underlay.addEventListener('change', () => {
  const n = document.getElementById('calibUnderlay');
  if (n) n.style.display = els.underlay.checked ? '' : 'none';
});
els.grid.addEventListener('change', () => {
  const g = document.getElementById('calibGrid');
  if (!g) return;
  g.style.display = els.grid.checked ? '' : 'none';
  if (els.grid.checked) drawGrid();
});
els.frame.addEventListener('change', () => {
  hideRendererPlaceholders();
  drawOverlay();
});

els.btnSave.addEventListener('click', async () => {
  const payload = payloadFromState();
  const count = Object.keys(payload.roads).length + Object.keys(payload.placeholders).length + payload.pois.length;
  if (!count) {
    setSavedState('dirty', '没有改动');
    els.hint.innerHTML = '当前没有改动过的对象；拖点/拖线之后再来保存。';
    return;
  }
  try {
    const res = await fetch('/api/lab-overrides', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const j = await res.json();
    if (!j.ok) throw new Error(j.error || '写入失败');
    state.dirty = false;
    const t = new Date();
    setSavedState('saved', `已保存 ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`);
    els.hint.innerHTML = `<strong>已写入</strong> src/data/lab-overrides.json（道路 ${j.roads} 条 · 地标 ${j.placeholders} 个 · 自定义 ${j.pois} 个）`;
  } catch (err) {
    setSavedState('dirty', '保存失败');
    els.hint.innerHTML = `<strong>保存失败</strong> ${String(err.message || err)}`
      + '　—— 确认是用 <code>node serve.js</code> 打开本页（file:// 下没有写接口）。';
  }
});

els.btnUndo.addEventListener('click', () => {
  const prev = state.history.pop();
  if (!prev) return;
  state.roads = prev.roads;
  state.marks = prev.marks;
  state.dirty = true;
  if (state.sel && state.sel.type === 'road' && !state.roads[state.sel.id]) state.sel = null;
  if (state.sel && state.sel.type === 'mark' && !state.marks[state.sel.id]) state.sel = null;
  setSavedState('dirty', '未保存');
  rebuild();
});

els.btnReset.addEventListener('click', () => {
  if (!state.sel) return;
  const before = snapshot();
  if (state.sel.type === 'road') {
    state.roads[state.sel.id] = clone(baseline.roads[state.sel.id]);
    state.selPoint = -1;
  } else {
    const id = state.sel.id;
    if (baseline.marks[id]) state.marks[id] = clone(baseline.marks[id]);
    else { delete state.marks[id]; state.sel = null; }
  }
  pushHistory(before);
  state.dirty = true;
  setSavedState('dirty', '未保存');
  rebuild();
});

els.btnExport.addEventListener('click', () => {
  const payload = payloadFromState();
  const text = `${JSON.stringify(payload, null, 2)}\n`;
  const blob = new Blob([text], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'lab-overrides.json';
  a.click();
  URL.revokeObjectURL(a.href);
});

window.addEventListener('resize', () => {
  const n = size();
  camera.resize(n.w, n.h);
});

// ---------------------------------------------------------------- 启动

manifest = await fetch('assets/xihu-v1/assets/assets.json', { cache: 'no-store' })
  .then((r) => (r.ok ? r.json() : null))
  .catch(() => null);

const loaded = await fetch('src/data/lab-overrides.json', { cache: 'no-store' })
  .then((r) => (r.ok ? r.json() : null))
  .catch(() => null);

// 先建一遍「无覆盖」场景，拿到默认几何做基线（重置时回到这里）
setSceneOverrides({});
seedFromScene(buildScene(manifest));
baseline = { roads: clone(state.roads), marks: clone(state.marks) };

// 再套上已有覆盖表
applyLoaded(loaded);
applyToScene();

renderer = new MiniRenderer(svg, camera, { mode: 'D', manifest });
ensureChrome();
const fullView = Math.max(0, VIEWS.findIndex((v) => v.id === 'full'));
camera.goToView(fullView, true);

drawGrid();
drawOverlay();
renderPanel();
setSavedState('dirty', loaded?.updatedAt ? '已加载文件' : '尚未保存');

// 资产异步补齐（不影响坐标校准，只是让树/建筑更像正式效果）
import('../lab/assets-v1.js').then(({ loadXihuAssets }) => loadXihuAssets(manifest))
  .then((a) => {
    assets = a;
    renderer.setXihuAssets(a);
    ensureChrome();
    drawGrid();
    drawOverlay();
  })
  .catch((err) => console.warn('[calib] 资产加载失败，退回程序化素材', err));

// 验收接口
window.__calib = {
  state, camera,
  get renderer() { return renderer; },
  get drag() { return drag; },
  select, rebuild,
  payload: () => payloadFromState(),
  move(id, dx, dy) {
    const m = state.marks[id];
    if (!m) return false;
    m.x = r1(m.x + dx); m.y = r1(m.y + dy); m.dirty = true;
    commit();
    return true;
  },
  dragPoint(roadId, i, x, y) {
    const st = state.roads[roadId];
    if (!st || !st.points[i]) return false;
    st.points[i] = [x, y];
    st.dirty = true;
    commit();
    return true;
  },
  hitTest() {
    return document.querySelectorAll('#calibLayer [data-calib]').length;
  },
};
