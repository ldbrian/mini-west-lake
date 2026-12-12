/**
 * 标注模式（Annotate Mode）
 * ------------------------------------------------------------------
 * 用来把「地标 / POI 的真实位置」人工校准一遍。
 *
 * 为什么需要它：原始坐标是「腾讯 POI 代表点 + 内插占位」拼的，
 * 自检发现 8 个点落在水面里（断桥离岸 66 m、曲院风荷 326 m、
 * 湖心亭 490 m…）。这类误差改常量既不可靠也不可复现，只能看着底图点。
 *
 * 做什么：
 *   - 打开一层恒屏幕尺寸的标记，把每个可标注点画在它的当前位置上
 *   - 按住标记拖动 → 实时写进覆盖表（渲染层立刻跟着动）
 *   - 右侧面板列出全部点与偏移量，点一下飞到该点；可单点还原 / 全部还原
 *   - 保存 → 经 serve.js 写回 src/data/calibration.json，刷新后仍生效
 *
 * 不做：不吸附岸线、不做批量导入、不猜「应该在哪」。位置由人给。
 */
import { LANDMARKS } from '../data/registry.js';
import { POIS } from '../data/pois.js';
import { lonlat, fromWorld } from '../geo.js';
import {
  resolveLonLat, getOverride, setOverride, clearOverride,
  clearAllOverrides, overrideCount, saveOverrides, isDirty,
} from '../data/calibration.js';

const NS = 'http://www.w3.org/2000/svg';
const HIT_PX = 15;       // 命中半径（屏幕像素）
const RING_PX = 7;       // 标记半径
const CROSS_PX = 11;     // 十字臂长

const el = (tag, attrs = {}) => {
  const node = document.createElementNS(NS, tag);
  Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
  return node;
};

/** 可标注点：地标 7 + POI 12，原始经纬度各存一份用于算偏移与还原 */
function collectPoints() {
  const points = [];
  Object.values(LANDMARKS).forEach((lm) => {
    points.push({ kind: 'landmark', id: lm.id, name: lm.name, orig: lm.lonlat, tag: '地标' });
  });
  POIS.forEach((poi) => {
    points.push({ kind: 'poi', id: poi.id, name: poi.name, orig: poi.lonlat, tag: 'POI' });
  });
  return points;
}

export function mountAnnotate({ svg, camera, renderer, onRender }) {
  const points = collectPoints();
  const layer = el('g', { class: 'layer layer-annotate', 'data-layer': 'annotate' });
  layer.style.display = 'none';
  svg.appendChild(layer);

  const panel = document.getElementById('annotatePanel');
  const listNode = document.getElementById('annotateList');
  const statsNode = document.getElementById('annotateStats');
  const statusNode = document.getElementById('annotateStatus');
  const toggleBtn = document.getElementById('annotateToggle');
  const launcher = document.getElementById('annotateLauncher');
  const saveBtn = document.getElementById('annotateSave');
  const resetBtn = document.getElementById('annotateReset');
  const tune = document.getElementById('annotateTune');
  const targetNode = document.getElementById('annotateTarget');
  const stepBox = document.getElementById('annotateStep');
  const padNode = document.getElementById('annotatePad');
  const lonInput = document.getElementById('annotateLon');
  const latInput = document.getElementById('annotateLat');
  const applyBtn = document.getElementById('annotateApply');

  let active = false;
  let selected = null;
  let drag = null;
  let swallowClick = false;
  let frame = 0;
  let stepM = 2;          // 微调步长（米），可在面板里切换

  const round6 = (v) => Math.round(v * 1e6) / 1e6;

  // ---------- 坐标换算：以 svg 实际显示框为准，不假设 1 用户单位 = 1 px ----------
  function viewport() {
    const rect = svg.getBoundingClientRect();
    const vb = camera.viewBox;
    const s = Math.min(rect.width / vb.width, rect.height / vb.height) || 1;
    return {
      rect,
      vb,
      s,
      ox: (rect.width - vb.width * s) / 2,
      oy: (rect.height - vb.height * s) / 2,
    };
  }

  function toWorld(clientX, clientY) {
    const { rect, vb, s, ox, oy } = viewport();
    return {
      x: vb.minX + (clientX - rect.left - ox) / s,
      y: vb.minY + (clientY - rect.top - oy) / s,
    };
  }

  // ---------- 标记 ----------
  points.forEach((point) => {
    const node = el('g', { class: 'an-point', 'data-an': `${point.kind}:${point.id}` });
    const hit = el('circle', { class: 'an-hit', r: HIT_PX, fill: 'transparent' });
    const ringHalo = el('circle', { class: 'an-ring-halo', r: RING_PX });
    const ring = el('circle', { class: 'an-ring', r: RING_PX });
    const crossHalo = el('path', {
      class: 'an-cross-halo',
      d: `M ${-CROSS_PX} 0 H ${CROSS_PX} M 0 ${-CROSS_PX} V ${CROSS_PX}`,
    });
    const cross = el('path', { class: 'an-cross', d: `M ${-CROSS_PX} 0 H ${CROSS_PX} M 0 ${-CROSS_PX} V ${CROSS_PX}` });
    const label = el('text', { class: 'an-name', y: -16, 'text-anchor': 'middle' });
    label.textContent = point.name;
    node.append(hit, ringHalo, ring, crossHalo, cross, label);

    const leader = el('line', { class: 'an-leader' });   // 原位置 → 现位置（改过的点）
    const stem = el('line', { class: 'an-stem' });       // 真位置 → 散开后的标记（重合点）
    const dot = el('circle', { class: 'an-dot', r: 2.6 }); // 真位置上的小点
    layer.append(leader, stem, dot, node);

    point.node = node;
    point.leader = leader;
    point.stem = stem;
    point.dot = dot;
    point.label = label;
  });

  // ---------- 每帧同步位置与偏移 ----------
  function sync() {
    const scale = camera.scale;
    const k = 1 / scale;
    const vb = camera.viewBox;
    const SPREAD_PX = 20;   // 重合点沿纵向散开的步长
    const CLUSTER_PX = 17;  // 屏幕上靠得比这更近就算重合

    // 第一遍：算出真实位置与「偏移后要画在哪」
    const placed = [];
    points.forEach((point) => {
      const cur = resolveLonLat(point.kind, point.id, point.orig);
      const [x, y] = lonlat(cur[0], cur[1]);
      const [ox, oy] = lonlat(point.orig[0], point.orig[1]);
      point.x = x;
      point.y = y;
      point.ox = ox;
      point.oy = oy;
      point.cur = cur;
      point.delta = Math.hypot(x - ox, y - oy);
      point.changed = Boolean(getOverride(point.kind, point.id));

      // 正在拖或刚选中的点直接落在真位置，其余重合点向上散开，保证每个都能点到
      const sx = (x - vb.minX) * scale;
      const sy = (y - vb.minY) * scale;
      let off = [0, 0];
      if (point !== selected && !(drag && drag.point === point)) {
        for (let step = 1; step <= 5; step += 1) {
          const candidate = [0, -SPREAD_PX * step];
          const clash = placed.some((p) => Math.hypot(
            p.sx + p.off[0] - (sx + candidate[0]),
            p.sy + p.off[1] - (sy + candidate[1]),
          ) < CLUSTER_PX);
          if (!clash) { off = candidate; break; }
        }
      }
      point.sx = sx;
      point.sy = sy;
      point.off = off;
      placed.push({ sx, sy, off });
    });

    // 第二遍：写 DOM
    let previousLabel = null;
    points.forEach((point) => {
      const drawX = point.x + point.off[0] * k;
      const drawY = point.y + point.off[1] * k;
      point.node.setAttribute('transform', `translate(${drawX.toFixed(2)} ${drawY.toFixed(2)}) scale(${k.toFixed(5)})`);
      point.node.classList.toggle('changed', point.changed);
      point.node.classList.toggle('selected', selected === point);

      // 散开时补一条短茎 + 真位置的小点，免得认不出它原本在哪
      const spread = point.off[0] !== 0 || point.off[1] !== 0;
      if (spread) {
        point.stem.setAttribute('x1', point.x.toFixed(2));
        point.stem.setAttribute('y1', point.y.toFixed(2));
        point.stem.setAttribute('x2', drawX.toFixed(2));
        point.stem.setAttribute('y2', drawY.toFixed(2));
        point.stem.classList.add('show');
        point.dot.setAttribute('cx', point.x.toFixed(2));
        point.dot.setAttribute('cy', point.y.toFixed(2));
        point.dot.setAttribute('r', (2.6 * k).toFixed(3));
        point.dot.classList.add('show');
      } else {
        point.stem.classList.remove('show');
        point.dot.classList.remove('show');
      }

      // 标签避让：默认在标记上方；若上一个标记就在正上方，翻到下方
      const drawSx = point.sx + point.off[0];
      const drawSy = point.sy + point.off[1];
      point.dot.classList.toggle('changed', point.changed);
      const crowded = previousLabel
        && Math.abs(previousLabel.sx - drawSx) < 34
        && Math.abs(previousLabel.sy - drawSy) < 24;
      point.label.setAttribute('y', crowded ? 20 : -16);
      previousLabel = { sx: drawSx, sy: drawSy };

      if (point.delta > 2) {
        point.leader.setAttribute('x1', point.ox.toFixed(2));
        point.leader.setAttribute('y1', point.oy.toFixed(2));
        point.leader.setAttribute('x2', point.x.toFixed(2));
        point.leader.setAttribute('y2', point.y.toFixed(2));
        point.leader.classList.add('show');
      } else {
        point.leader.classList.remove('show');
      }
    });
    if (active) { renderList(); syncTune(); }
  }

  function scheduleSync() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (onRender) onRender(); else sync();
    });
  }

  // ---------- 右侧列表 ----------
  function renderList() {
    if (!panel || panel.hidden) return;
    const changed = points.filter((p) => p.changed);
    const maxDelta = points.reduce((m, p) => Math.max(m, p.delta || 0), 0);
    if (statsNode) {
      statsNode.innerHTML = `已改 <b>${changed.length}</b> / ${points.length}`
        + ` · 最大偏移 <b>${Math.round(maxDelta)}</b> m`;
    }
    if (!listNode) return;
    listNode.innerHTML = '';
    points.forEach((point) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = `an-row${point.changed ? ' changed' : ''}${selected === point ? ' selected' : ''}`;
      const delta = point.delta > 1 ? `${Math.round(point.delta)} m` : '—';
      row.innerHTML = `<span class="an-tag">${point.tag}</span>`
        + `<span class="an-row-name">${point.name}</span>`
        + `<span class="an-row-delta">${delta}</span>`;
      row.addEventListener('click', (event) => {
        if (event.target.closest('.an-row-reset')) return;
        select(point, true);
      });
      if (point.changed) {
        const undo = document.createElement('span');
        undo.className = 'an-row-reset';
        undo.textContent = '还原';
        undo.title = '丢弃这个点的标注，回到原坐标';
        undo.addEventListener('click', (event) => {
          event.stopPropagation();
          clearOverride(point.kind, point.id);
          scheduleSync();
          flash(`已还原「${point.name}」`);
        });
        row.appendChild(undo);
      }
      listNode.appendChild(row);
    });
  }

  function flash(text, isError = false) {
    if (!statusNode) return;
    statusNode.textContent = text;
    statusNode.classList.toggle('error', isError);
    statusNode.classList.remove('ok');
    requestAnimationFrame(() => statusNode.classList.add('ok'));
  }

  function select(point, fly = false) {
    selected = point;
    if (fly && point.x != null) {
      camera.animateTo({
        scale: Math.max(camera.scale, 2.4),
        center: [point.x, point.y],
      }, 480);
    }
    sync();
  }

  // ---------- 微调：方向键 / 步进按钮 / 直接输经纬度 ----------
  /** 按米平移当前点。世界坐标 y 轴向南为正，所以「向北」是 -dy。 */
  function nudge(dxM, dyM) {
    if (!active || !selected) return;
    const [x, y] = lonlat(selected.cur[0], selected.cur[1]);
    const { lon, lat } = fromWorld(x + dxM, y + dyM);
    setOverride(selected.kind, selected.id, [round6(lon), round6(lat)]);
    scheduleSync();
  }

  const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };

  function syncTune() {
    if (!tune) return;
    const on = Boolean(active && selected);
    tune.hidden = !on;
    if (!on) return;
    if (targetNode) {
      const d = selected.delta > 1 ? `已移 ${Math.round(selected.delta)} m` : '原位';
      targetNode.textContent = `${selected.name} · ${d}`;
    }
    // 正在输入时不要覆盖用户敲的内容
    if (lonInput && document.activeElement !== lonInput) lonInput.value = selected.cur[0].toFixed(6);
    if (latInput && document.activeElement !== latInput) latInput.value = selected.cur[1].toFixed(6);
  }

  if (stepBox) {
    stepBox.addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-step]');
      if (!btn) return;
      stepM = Number(btn.dataset.step) || 2;
      stepBox.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
    });
  }

  if (padNode) {
    padNode.addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-dir]');
      if (!btn) return;
      const [dx, dy] = DIRS[btn.dataset.dir] || [0, 0];
      nudge(dx * stepM, dy * stepM);
    });
  }

  if (applyBtn) {
    applyBtn.addEventListener('click', () => {
      if (!selected) return;
      const lon = Number(lonInput.value);
      const lat = Number(latInput.value);
      if (!Number.isFinite(lon) || !Number.isFinite(lat)
        || lon < 119.9 || lon > 120.4 || lat < 30.1 || lat > 30.4) {
        flash('经纬度超出西湖范围，检查一下数值', true);
        return;
      }
      setOverride(selected.kind, selected.id, [round6(lon), round6(lat)]);
      scheduleSync();
      flash(`「${selected.name}」→ ${round6(lon).toFixed(6)}, ${round6(lat).toFixed(6)}`);
    });
  }

  // 方向键微调（Shift ×5，Alt ÷5）；A 键开关标注模式
  window.addEventListener('keydown', (event) => {
    const tag = (event.target?.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea';
    if (typing) return;
    if (event.key === 'a' || event.key === 'A') {
      setActive(!active);
      event.preventDefault();
      return;
    }
    if (!active || !selected) return;
    const dir = { ArrowUp: DIRS.up, ArrowDown: DIRS.down, ArrowLeft: DIRS.left, ArrowRight: DIRS.right }[event.key];
    if (!dir) return;
    const factor = event.shiftKey ? 5 : (event.altKey ? 0.2 : 1);
    nudge(dir[0] * stepM * factor, dir[1] * stepM * factor);
    event.preventDefault();
  });

  /** 入场构图：把 18 个点全部纳入视野（首次进入时用一次） */
  let fitted = false;
  function fitAll() {
    if (fitted) return;
    fitted = true;
    const xs = points.map((p) => p.x).filter(Number.isFinite);
    const ys = points.map((p) => p.y).filter(Number.isFinite);
    if (!xs.length) return;
    const minX = Math.min(...xs); const maxX = Math.max(...xs);
    const minY = Math.min(...ys); const maxY = Math.max(...ys);
    const pad = 1.5; // 四周留白，免得标签贴边
    const scale = Math.min(
      camera.width / Math.max(1, (maxX - minX) * pad),
      camera.height / Math.max(1, (maxY - minY) * pad),
    );
    camera.animateTo({
      scale: Math.min(scale, 1.2),
      center: [(minX + maxX) / 2, (minY + maxY) / 2],
    }, 700);
  }

  // ---------- 拖拽：捕获阶段拦截，避免同时平移地图 ----------
  function nearest(clientX, clientY) {
    const { rect, vb, s, ox, oy } = viewport();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    let best = null;
    let bestD = HIT_PX;
    points.forEach((point) => {
      if (point.x == null) return;
      const px = (point.x - vb.minX) * s + ox;
      const py = (point.y - vb.minY) * s + oy;
      const d = Math.hypot(px - sx, py - sy);
      if (d < bestD) { bestD = d; best = point; }
    });
    return best;
  }

  /** 命中判定：先看是不是直接点在标记（含名字）上，其次按距离取最近的点 */
  function hitTest(event) {
    const node = event.target?.closest?.('.an-point');
    if (node) {
      const key = node.getAttribute('data-an');
      const hit = points.find((p) => `${p.kind}:${p.id}` === key);
      if (hit) return hit;
    }
    return nearest(event.clientX, event.clientY);
  }

  svg.addEventListener('pointerdown', (event) => {
    if (!active) return;
    const hit = hitTest(event);
    if (!hit) return;
    event.stopImmediatePropagation();
    event.preventDefault();
    selected = hit;
    drag = { point: hit, moved: false };
    svg.setPointerCapture?.(event.pointerId);
    sync();
  }, { capture: true });

  window.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const world = toWorld(event.clientX, event.clientY);
    const { lon, lat } = fromWorld(world.x, world.y);
    setOverride(drag.point.kind, drag.point.id, [
      Math.round(lon * 1e6) / 1e6,
      Math.round(lat * 1e6) / 1e6,
    ]);
    drag.moved = true;
    drag.point.node.classList.add('dragging');
    scheduleSync();
  });

  window.addEventListener('pointerup', () => {
    if (!drag) return;
    drag.point.node.classList.remove('dragging');
    if (drag.moved) {
      swallowClick = true;
      setTimeout(() => { swallowClick = false; }, 0);
      flash(`「${drag.point.name}」→ ${drag.point.cur[0].toFixed(6)}, ${drag.point.cur[1].toFixed(6)}`);
    }
    drag = null;
    sync();
  });

  // 拖动结束后不要顺带触发「进入焦点」
  svg.addEventListener('click', (event) => {
    if (!active) return;
    if (swallowClick || hitTest(event)) {
      event.stopImmediatePropagation();
      event.preventDefault();
    }
  }, { capture: true });

  // 标注期间把「自己的图」压成幽灵，让底图的真实地理主导画面；退出时逐项还原。
  // 只压不关：湖岸线和桥梁留一点，方便判断自己在湖的哪一侧。
  const GHOST = {
    regionFrame: 0.28,
    cityFrame: 0.14,
    hills: 0.14,
    lake: 0.16,
    shoreline: 0.5,
    greenery: 0.1,
    roads: 0.16,
    infrastructure: 0.32,
    buildings: 0.12,
    routes: 0.26,
    elements: 0.12,
    poi: 0,
    labels: 0,
    weather: 0,
  };
  let restoredOpacity = null;
  let restoredBasemap = null;

  function dimMap() {
    if (!renderer || restoredOpacity) return;
    restoredOpacity = {};
    Object.keys(GHOST).forEach((id) => {
      const config = renderer.layerSnapshot().find((layer) => layer.id === id);
      if (!config) return;
      restoredOpacity[id] = config.opacity;
      renderer.setLayerOpacity(id, GHOST[id]);
    });
    const basemap = renderer.layerSnapshot().find((layer) => layer.id === 'basemap');
    restoredBasemap = basemap
      ? { visible: basemap.visible, opacity: basemap.opacity, mask: basemap.mask }
      : null;
  }

  function undimMap() {
    if (!renderer || !restoredOpacity) return;
    Object.keys(restoredOpacity).forEach((id) => {
      if (restoredOpacity[id] != null) renderer.setLayerOpacity(id, restoredOpacity[id]);
    });
    restoredOpacity = null;
    if (restoredBasemap) {
      renderer.setLayerVisible('basemap', restoredBasemap.visible);
      renderer.setLayerOpacity('basemap', restoredBasemap.opacity);
      if (restoredBasemap.mask) renderer.setLayerMask('basemap', restoredBasemap.mask);
      restoredBasemap = null;
    }
  }

  // ---------- 开关 ----------
  function setActive(next) {
    active = Boolean(next);
    layer.style.display = active ? '' : 'none';
    if (panel) panel.hidden = !active;
    if (toggleBtn) {
      toggleBtn.classList.toggle('active', active);
      toggleBtn.textContent = active ? '退出标注模式' : '标注位置（拖动改坐标）';
    }
    if (launcher) {
      launcher.classList.toggle('active', active);
      launcher.querySelector('.al-label').textContent = active ? '退出标注' : '校准点位';
    }
    svg.classList.toggle('annotating', active);
    // 标注时隐藏常规面板与重复的文字标签，画面只留标记 + 底图
    document.documentElement.dataset.annotate = active ? 'on' : 'off';
    if (!active) { undimMap(); syncTune(); return; }
    // 标注要靠底图看真实地理：先记下当前状态（dimMap 里记底图），再开底图
    dimMap();
    if (renderer) {
      renderer.setLayerVisible('basemap', true);
      renderer.setLayerOpacity('basemap', 1);
      // 底图配置的 mask 只在 L2/L3 可见；放大到 L4 精调时正好会消失，这里强制全层级可见
      const bm = renderer.layerSnapshot().find((layer) => layer.id === 'basemap');
      if (bm && bm.mask) renderer.setLayerMask('basemap', bm.mask.map(() => 1));
    }
    sync();
    fitAll();
    flash('按住图上的标记拖动即可改位置 · 点列表项可跳转');
  }

  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => setActive(!active));
  }
  if (launcher) {
    launcher.addEventListener('click', () => setActive(!active));
  }
  if (panel) {
    // 面板自己也有一个关闭按钮，和图层里的开关同步
    const close = panel.querySelector('.an-close');
    if (close) close.addEventListener('click', () => setActive(false));
  }
  if (saveBtn) {
    saveBtn.addEventListener('click', async () => {
      saveBtn.disabled = true;
      try {
        const count = await saveOverrides();
        flash(`已写入 src/data/calibration.json（${count} 个点）`);
      } catch (error) {
        flash(`保存失败：${error.message}`, true);
      } finally {
        saveBtn.disabled = false;
      }
    });
  }
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      const count = clearAllOverrides();
      if (!count) { flash('没有需要还原的点'); return; }
      scheduleSync();
      flash(`已还原 ${count} 个点（还没保存）`);
    });
  }

  return {
    setActive,
    sync,
    isActive: () => active,
    count: overrideCount,
    dirty: isDirty,
  };
}
