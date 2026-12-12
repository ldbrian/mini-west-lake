/**
 * UI 控件与交互绑定
 * ------------------------------------------------------------------
 * 层级跳转、状态切换、滚轮/拖拽/键盘、HUD、压力测试面板。
 */
import { LEVELS, LEVEL_SCALES, STATE_LABELS, STATES, TRANSITION } from '../config.js';
import { fromWorld, lonlat } from '../geo.js';
import { LANDMARKS } from '../data/registry.js';
import { resolveLonLat } from '../data/calibration.js';

export function mountUI({ camera, state, renderer, perf, assets }) {
  const svg = document.getElementById('map');
  const levelNav = document.getElementById('levelNav');

  // ---- 移动端底部抽屉 ----
  const dockButtons = [...document.querySelectorAll('.mobile-dock button')];
  const dockScrim = document.getElementById('dockScrim');
  const perfPanel = document.getElementById('perfPanel');

  function closeDock() {
    delete document.body.dataset.dock;
    dockButtons.forEach((button) => button.classList.remove('active'));
  }
  function openDock(name) {
    document.body.dataset.dock = name;
    dockButtons.forEach((button) => button.classList.toggle('active', button.dataset.dock === name));
    if (name === 'perf') perfPanel.open = true;
  }
  dockButtons.forEach((button) => {
    button.addEventListener('click', () => {
      if (document.body.dataset.dock === button.dataset.dock) closeDock();
      else openDock(button.dataset.dock);
    });
  });
  dockScrim.addEventListener('click', closeDock);

  // ---- 层级导航 ----
  LEVELS.forEach((level, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'level-btn';
    button.dataset.level = String(index);
    button.innerHTML = `
      <span class="level-index">0${index + 1}</span>
      <span class="level-copy"><strong>${level.name}</strong><small>${level.subtitle}</small></span>
    `;
    button.title = level.hint;
    button.addEventListener('click', () => {
      camera.goToLevel(index);
      if (document.body.dataset.dock) closeDock();
    });
    levelNav.appendChild(button);
  });

  // ---- 状态切换 ----
  document.querySelectorAll('.state-row').forEach((row) => {
    const key = row.dataset.key;
    row.querySelectorAll('button[data-value]').forEach((button) => {
      button.addEventListener('click', () => state.set(key, button.dataset.value));
    });
  });

  // ---- 地图交互 ----
  // 滚轮/触控板：连续事件合并成一次「逐级」切换，不出现一滚跨多档。
  let wheelDelta = 0;
  let wheelTimer = null;
  svg.addEventListener('wheel', (event) => {
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1;
    wheelDelta += event.deltaY * unit;
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => {
      const steps = Math.abs(wheelDelta) > 12 ? (wheelDelta < 0 ? 1 : -1) : 0;
      wheelDelta = 0;
      if (steps) camera.stepLevel(steps, TRANSITION.duration);
    }, TRANSITION.wheelIdleMs);
  }, { passive: false });

  // 双击进下一档（与按钮/滚轮同为逐级，一次不跨多档）
  svg.addEventListener('dblclick', (event) => {
    event.preventDefault();
    camera.stepLevel(1, TRANSITION.duration);
  });

  // 单指平移连续；双指捏合连续跟手，松手吸附到相邻档位。
  const pointers = new Map();
  let pinch = null;
  svg.addEventListener('pointerdown', (event) => {
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    svg.setPointerCapture(event.pointerId);
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y) };
    }
    svg.classList.add('dragging');
  });
  svg.addEventListener('pointermove', (event) => {
    if (!pointers.has(event.pointerId)) return;
    const prev = pointers.get(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size >= 2 && pinch) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const rect = svg.getBoundingClientRect();
      // 捏合中心对应的世界坐标保持在双指中心下方
      if (pinch.dist > 0) {
        camera.zoomAt((a.x + b.x) / 2 - rect.left, (a.y + b.y) / 2 - rect.top, dist / pinch.dist);
      }
      pinch.dist = dist;
    } else if (pointers.size === 1) {
      camera.panBy(event.clientX - prev.x, event.clientY - prev.y);
    }
  });
  const endPointer = (event) => {
    pointers.delete(event.pointerId);
    if (pointers.size < 2 && pinch) {
      pinch = null;
      camera.snap(TRANSITION.duration);
    }
    if (!pointers.size) svg.classList.remove('dragging');
  };
  svg.addEventListener('pointerup', endPointer);
  svg.addEventListener('pointercancel', endPointer);

  // ---- 地标焦点（单一主焦点）----
  let focusReturn = null;
  function exitFocus() {
    if (!renderer.focus) return;
    renderer.setFocus(null);
    const focusBox = document.getElementById('focusBox');
    if (focusBox) focusBox.hidden = true;
    if (focusReturn) {
      // 回到进入焦点前的档位与中心；选中态单独由 renderer.focus 管理
      const from = camera.targetLevel;
      camera.animateTo(
        { scale: LEVEL_SCALES[focusReturn.level], center: [focusReturn.x, focusReturn.y] },
        TRANSITION.duration,
        { level: focusReturn.level, fromLevel: from },
      );
      focusReturn = null;
    }
  }
  function enterFocus(landmarkId) {
    const lm = LANDMARKS[landmarkId];
    if (!lm) return;
    focusReturn = { level: camera.targetLevel, x: camera.center.x, y: camera.center.y };
    renderer.setFocus(landmarkId);
    const [x, y] = lonlat(...resolveLonLat('landmark', lm.id, lm.lonlat));
    // 细节层构图：把地标与相关信息放进 safe area 中心，避开右侧面板和底部卡片
    const at = camera.focusOn(x, y, 3);
    camera.animateTo(
      { scale: LEVEL_SCALES[3], center: [at.x, at.y] },
      TRANSITION.duration,
      { level: 3, fromLevel: focusReturn.level },
    );
    const focusBox = document.getElementById('focusBox');
    if (focusBox) {
      focusBox.hidden = false;
      const name = document.getElementById('focusName');
      const note = document.getElementById('focusNote');
      if (name) name.textContent = lm.name;
      if (note) note.textContent = '04 现场细节 · 周边已弱化 · Esc 退出';
      // 04 层规则：地标不铺在地图上，改用信息卡头图展示正式素材
      const image = document.getElementById('focusImage');
      if (image) {
        // 焦点卡用 L 档：提前触发加载，未解码时保留上一张或占位不闪空白
        if (lm.assetId && assets) assets.preload([lm.assetId], state.snapshot(), ['L']);
        const asset = lm.assetId && assets ? assets.get(lm.assetId) : null;
        const source = asset && (asset.focus?.source || asset.source);
        if (source) {
          image.src = source;
          image.hidden = false;
        } else {
          image.hidden = true;
        }
      }
    }
  }
  // 事件委托：点击地标图形或标签进入焦点
  svg.addEventListener('click', (event) => {
    const target = event.target.closest?.('[data-landmark]');
    if (!target) return;
    event.stopPropagation();
    enterFocus(target.getAttribute('data-landmark'));
  });
  const focusExit = document.getElementById('focusExit');
  if (focusExit) focusExit.addEventListener('click', exitFocus);

  window.addEventListener('keydown', (event) => {
    if (event.target instanceof HTMLInputElement) return;
    // 数字键只切档位，不清空选中态——选中对象跨档位保持
    if (/^[1-4]$/.test(event.key)) camera.goToLevel(Number(event.key) - 1);
    if (event.key === '+' || event.key === '=') camera.stepLevel(1);
    if (event.key === '-' || event.key === '_') camera.stepLevel(-1);
    if (event.key === '0') camera.home();
    if (event.key === 'Escape') exitFocus();
    if (event.key === 'ArrowLeft') camera.panBy(80, 0);
    if (event.key === 'ArrowRight') camera.panBy(-80, 0);
    if (event.key === 'ArrowUp') camera.panBy(0, 80);
    if (event.key === 'ArrowDown') camera.panBy(0, -80);
  });

  // 回到西湖全景入口：只切档位，不清除选中对象
  const homeButton = document.getElementById('homeButton');
  if (homeButton) homeButton.addEventListener('click', () => camera.home());

  // ---- HUD ----
  const hudLevel = document.getElementById('hudLevel');
  const hudHint = document.getElementById('hudHint');
  const hudScale = document.getElementById('hudScale');
  const hudCoord = document.getElementById('hudCoord');
  const hudSkeleton = document.getElementById('hudSkeleton');
  const hudElements = document.getElementById('hudElements');
  const hudVisible = document.getElementById('hudVisible');
  const hudNodes = document.getElementById('hudNodes');
  const hudFps = document.getElementById('hudFps');
  const debugOverlay = document.getElementById('debugOverlay');
  const scaleBarFill = document.getElementById('scaleBarFill');

  let lastHud = -Infinity; // 首帧必须更新，避免节流挡掉初始值
  const fpsSamples = [];
  let lastFrame = 0;

  function sampleFps(now) {
    if (lastFrame) {
      const dt = now - lastFrame;
      if (dt > 0 && dt < 500) {
        fpsSamples.push(dt);
        if (fpsSamples.length > 90) fpsSamples.shift();
      }
    }
    lastFrame = now;
    requestAnimationFrame(sampleFps);
  }
  requestAnimationFrame(sampleFps);

  function updateHud(now) {
    if (now - lastHud < 150) return;
    lastHud = now;

    const index = camera.levelIndex;
    const level = LEVELS[index];
    hudLevel.textContent = level.name;
    hudHint.textContent = level.hint;
    document.querySelectorAll('.level-btn').forEach((button) => {
      button.classList.toggle('active', Number(button.dataset.level) === index);
    });

    // 面向用户只显示层级序号，不暴露内部连续倍率
    hudScale.textContent = `${index + 1} / ${LEVELS.length}`;
    const geo = fromWorld(camera.center.x, camera.center.y);
    hudCoord.textContent = `${geo.lat.toFixed(4)}°N  ${geo.lon.toFixed(4)}°E`;
    hudSkeleton.textContent = String(renderer.stats.visibleSkeleton);
    hudVisible.textContent = String(renderer.stats.visibleElements);
    hudElements.textContent = String(renderer.stats.registeredElements);
    hudNodes.textContent = String(renderer.stats.domNodes);

    // 调试叠层仅在 ?debug=1 打开，正式界面不暴露连续倍率
    if (debugOverlay && !debugOverlay.hidden) {
      const tr = camera.transition;
      debugOverlay.textContent = [
        `level ${camera.level} / target ${camera.targetLevel}`,
        `scale ${camera.scale.toFixed(5)}   t ${camera.transitionT().toFixed(3)}`,
        `transition ${tr.active ? `${tr.from} -> ${tr.to}` : 'off'}${camera.temporary ? ' (temporary)' : ''}`,
        `center ${camera.center.x.toFixed(0)}, ${camera.center.y.toFixed(0)}`,
        `visible ${renderer.stats.visibleElements} / registered ${renderer.stats.registeredElements} / dom ${renderer.stats.domNodes}`,
        `fps ${hudFps.textContent}`,
      ].join('\n');
    }

    if (fpsSamples.length) {
      const avg = fpsSamples.reduce((a, b) => a + b, 0) / fpsSamples.length;
      hudFps.textContent = String(Math.round(1000 / avg));
      hudFps.classList.toggle('warn', 1000 / avg < 30);
    }

    // 比例尺：固定在屏幕上的 100px 代表多少米
    const meters = 100 / camera.scale;
    scaleBarFill.style.width = '100px';
    document.getElementById('scaleBarText').textContent =
      meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.round(meters)} m`;
  }

  const previousOnChange = camera.onChange;
  camera.onChange = (cam) => {
    previousOnChange(cam);
    updateHud(performance.now());
  };

  // ---- 状态按钮高亮 ----
  function syncStateButtons() {
    Object.entries(STATES).forEach(([key]) => {
      document.querySelectorAll(`.state-row[data-key="${key}"] button`).forEach((button) => {
        button.classList.toggle('active', button.dataset.value === state.state[key]);
        button.setAttribute('aria-pressed', String(button.dataset.value === state.state[key]));
      });
    });
  }
  const previousStateOnChange = state.onChange;
  state.onChange = (next) => {
    previousStateOnChange(next);
    syncStateButtons();
  };
  syncStateButtons();

  // ---- 压力测试面板 ----
  const countSelect = document.getElementById('perfCount');
  const modeSelect = document.getElementById('perfMode');
  const runButton = document.getElementById('perfRun');
  const resetButton = document.getElementById('perfReset');
  const resultBox = document.getElementById('perfResult');

  runButton.addEventListener('click', async () => {
    runButton.disabled = true;
    runButton.textContent = '测试中…';
    resultBox.innerHTML = '<p class="perf-running">正在采样，请稍候…</p>';
    try {
      const result = await perf.run({
        count: Number(countSelect.value),
        mode: modeSelect.value,
      });
      resultBox.innerHTML = `
        <div class="perf-result-head">
          <span class="perf-badge ${result.verdict === '卡顿' ? 'bad' : result.verdict === '可接受' ? 'mid' : 'good'}">${result.verdict}</span>
          <span>${result.count.toLocaleString()} 元素 · ${result.mode === 'stress' ? '密集压力' : '视口分布'}</span>
        </div>
        <div class="perf-grid">
          <div><small>平均帧率</small><b>${result.avgFps} <i>fps</i></b></div>
          <div><small>P95 帧时</small><b>${result.p95FrameMs} <i>ms</i></b></div>
          <div><small>最差帧</small><b>${result.worstFrameMs} <i>ms</i></b></div>
          <div><small>可见元素</small><b>${result.visibleElements}</b></div>
          <div><small>DOM 节点</small><b>${result.domNodes}</b></div>
          <div><small>采样帧数</small><b>${result.frames}</b></div>
        </div>
      `;
    } catch (error) {
      resultBox.innerHTML = `<p class="perf-error">测试失败：${error.message}</p>`;
    } finally {
      runButton.disabled = false;
      runButton.textContent = '运行压力测试';
    }
  });

  resetButton.addEventListener('click', () => {
    perf.reset();
    resultBox.innerHTML = '<p class="perf-idle">已恢复默认占位元素集。</p>';
  });

  // ---- 图层面板（独立显隐 / 透明度）----
  const layerList = document.getElementById('layerList');
  const calibButton = document.getElementById('calibToggle');
  if (layerList) {
    renderer.layerSnapshot().forEach((layer) => {
      const row = document.createElement('label');
      row.className = 'layer-row';
      row.innerHTML = `
        <input type="checkbox" data-layer-visible="${layer.id}" ${layer.visible ? 'checked' : ''} />
        <span class="layer-name">${layer.name}</span>
        <input type="range" min="0" max="1" step="0.05" value="${layer.opacity}"
          data-layer-opacity="${layer.id}" aria-label="${layer.name}透明度" />
      `;
      layerList.appendChild(row);
    });

    /** 校准按钮高亮跟随底图开关（署名条由 renderer 写 data-basemap 后 CSS 跟随） */
    const syncCredit = () => {
      if (!calibButton) return;
      const on = renderer.layerSnapshot().find((l) => l.id === 'basemap')?.visible;
      calibButton.classList.toggle('active', Boolean(on));
    };

    layerList.addEventListener('change', (event) => {
      const id = event.target.dataset.layerVisible;
      if (id) { renderer.setLayerVisible(id, event.target.checked); syncCredit(); }
    });
    layerList.addEventListener('input', (event) => {
      const id = event.target.dataset.layerOpacity;
      if (id) renderer.setLayerOpacity(id, Number(event.target.value));
    });

    // 校准视图：叠底图 + 把纸面水域压半透明，让真实岸线透出来对齐检查
    if (calibButton) {
      calibButton.addEventListener('click', () => {
        const on = !renderer.layerSnapshot().find((l) => l.id === 'basemap')?.visible;
        renderer.setLayerVisible('basemap', on);
        renderer.setLayerOpacity('basemap', 1);
        renderer.setLayerOpacity('lake', on ? 0.45 : 1);
        const box = layerList.querySelector('[data-layer-visible="basemap"]');
        if (box) box.checked = on;
        const range = layerList.querySelector('[data-layer-opacity="lake"]');
        if (range) range.value = on ? 0.45 : 1;
        syncCredit();
      });
      syncCredit();
    }
  }

  // ---- 素材加载错误提示（缺失占位 / 加载失败降级）----
  const assetErrors = document.getElementById('assetErrors');
  if (assetErrors && assets) {
    const refresh = () => {
      if (!assets.errors.length) {
        assetErrors.innerHTML = '<p class="asset-ok">素材清单加载正常，无错误。</p>';
        return;
      }
      assetErrors.innerHTML = assets.errors
        .map((e) => `<p class="asset-bad">${e}</p>`).join('');
    };
    // 首次延迟读取，等清单异步加载完
    setTimeout(refresh, 600);
    const originalAssetsOnChange = assets.onChange;
    assets.onChange = (...args) => {
      originalAssetsOnChange(...args);
      refresh();
    };
  }

  // 调试叠层只在 ?debug=1 打开
  if (new URLSearchParams(window.location.search).get('debug') === '1' && debugOverlay) {
    debugOverlay.hidden = false;
  }

  // 初始渲染与 HUD
  camera.onChange(camera);
  updateHud(performance.now());
}
