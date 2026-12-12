/**
 * 应用入口
 * ------------------------------------------------------------------
 * 组装：状态层 → 素材注册 → 相机 → 渲染器 → UI → 性能工具。
 * 暴露 window.__westlake 便于浏览器控制台与自动化测试直接驱动。
 */
import { Camera } from './core/camera.js';
import { StateLayer } from './core/state.js';
import { AssetRegistry } from './core/assets.js';
import { Renderer } from './core/renderer.js';
import { PerfHarness } from './perf.js';
import { mountUI } from './ui/controls.js';
import { mountAnnotate } from './ui/annotate.js';
import { loadOverrides } from './data/calibration.js';
import { LEVELS, LEVEL_SCALES } from './config.js';

const svg = document.getElementById('map');
const app = document.getElementById('app');

// 画风：默认「树点 + 鲜绿」，?art=flat 退回纯平涂对照。
// 必须在 Renderer 构建前写入，否则首帧会用到未定义的 --tree-crown。
const params = new URLSearchParams(window.location.search);
document.documentElement.dataset.art = params.get('art') || 'trees';

function viewportSize() {
  const rect = app.getBoundingClientRect();
  return { width: rect.width || window.innerWidth, height: window.innerHeight };
}

const size = viewportSize();

// 状态变量挂在 documentElement 上，CSS 变量可被 SVG 与页面 UI 同时继承
const state = new StateLayer(document.documentElement);
const camera = new Camera({ width: size.width, height: size.height });

// 素材注册表：清单加载完成后统一预加载，避免首帧空白
const assets = new AssetRegistry({
  onChange: () => {
    if (renderer) renderer.assetsChanged();
  },
});

const renderer = new Renderer(svg, camera, state, assets);
const perf = new PerfHarness(camera, renderer);

// URL 参数可预设视图，便于分享与自动化截图：
// ?level=3&season=autumn&weather=rainy&time=night
const levelParam = Number(params.get('level'));
if (Number.isInteger(levelParam) && levelParam >= 0 && levelParam < LEVELS.length) {
  const preset = LEVELS[levelParam].preset;
  camera.level = levelParam;                 // 档位与连续倍率同步落到配置值
  camera.scale = LEVEL_SCALES[levelParam];
  camera.center = { x: preset.center[0], y: preset.center[1] };
}
['season', 'weather', 'time'].forEach((key) => {
  const value = params.get(key);
  if (value) state.set(key, value);
});

// 标注模式实例（mountUI 期间会触发 camera.onChange，所以先声明占位）
let annotate = null;

camera.onChange = () => {
  renderer.render();
  if (annotate) annotate.sync();
};

// 桌面端默认展开性能面板，窄屏保持收起
if (window.innerWidth >= 900) {
  document.getElementById('perfPanel').open = true;
}

window.addEventListener('resize', () => {
  const next = viewportSize();
  camera.resize(next.width, next.height);
});

// 状态切换 → 预取新状态下被选中的素材变体（缺省/回退由 AssetRegistry 处理）
const originalStateOnChange = state.onChange;
state.onChange = (next) => {
  originalStateOnChange(next);
  assets.syncState(next);
};

mountUI({ camera, state, renderer, perf, assets });

// 标注模式：拖动 / 方向键 / 输经纬度改坐标 → 写回 src/data/calibration.json
annotate = mountAnnotate({
  svg, camera, renderer,
  onRender: () => camera.onChange(),
});

// ?annotate=1 直接进标注模式（便于把链接发给别人一起核点）
if (['1', 'true', 'on'].includes(params.get('annotate'))) {
  requestAnimationFrame(() => annotate.setActive(true));
}

// 读回上次标注的坐标；有覆盖就重绘一次
loadOverrides().then((loaded) => {
  if (loaded) renderer.render();
});

// 素材清单与占位素材就绪后预加载一次，触发最终重绘
assets.load().then(() => {
  // 只预取初始档与相邻档；焦点卡要用的 L 档在点击时单独取
  const tiers = camera.level === 0 ? ['S']
    : camera.level === 1 ? ['S', 'M']
      : camera.level === 2 ? ['M', 'L'] : ['L'];
  assets.preload([
    'tree-deciduous', 'tree-willow', 'building-common', 'landmark-pagoda', 'bridge-stone', 'marker-poi',
    'v01-duanqiao', 'v01-leifeng', 'v01-quyuan',
    'v01-icon-dropoff', 'v01-icon-bus', 'v01-icon-metro', 'v01-icon-walk',
  ], state.snapshot(), tiers);
  renderer.assetsChanged();
});

window.__westlake = { camera, state, renderer, perf, assets, annotate };
