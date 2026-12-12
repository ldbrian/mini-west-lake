/**
 * 全局配置
 * ------------------------------------------------------------------
 * 空间约定：所有几何数据统一使用「世界坐标（米）」，由 geo.js 从
 * 经纬度投影得到。原点取西湖中心附近，x 向东、y 向南（与屏幕一致）。
 *
 * scale 的单位是「屏幕像素 / 世界米」，是语义缩放判定的唯一依据。
 */

// 世界坐标原点（西湖中心附近）
export const GEO_ORIGIN = Object.freeze({ lon: 120.145, lat: 30.246 });

// 相机缩放上下限：覆盖从杭州疆域到码头细节的整个跨度
export const CAMERA_LIMITS = Object.freeze({ minScale: 0.005, maxScale: 14 });

/**
 * 四个语义缩放层级。
 * preset.scale 为该层的代表缩放值，preset.center 为离散跳转后的镜头落点。
 * 相邻层之间在对数缩放空间做交叉淡入淡出，保持方位感。
 */
/**
 * 四档倍率是唯一配置源——相机、素材、交互、HUD 都从这里读，
 * 不允许在组件里另写一份数字。静止时相机 scale 严格等于本数组的对应值。
 */
export const LEVEL_SCALES = Object.freeze([0.010, 0.100, 0.45, 2.4]);

/**
 * 每层除倍率外的呈现规则：
 *   safeArea  界面占用（屏幕像素），进入该层时焦点放进剩余区域中心
 *   bounds    世界坐标平移边界；允许少量越界回弹，但不让地图拖成空白
 *   poiKinds  该层参与标签竞争的功能点类型（未列出的不显示标签）
 */
export const LEVELS = [
  {
    id: 'region',
    name: '杭州疆域',
    subtitle: 'CITY REGION',
    scale: LEVEL_SCALES[0],
    preset: { scale: LEVEL_SCALES[0], center: [0, 0] },
    hint: '杭州城区骨架 · 钱塘江 · 西湖区位',
    safeArea: { top: 80, right: 24, bottom: 96, left: 24 },
    bounds: [-60000, -60000, 60000, 60000],
    poiKinds: ['place'],
  },
  {
    id: 'westlake',
    name: '西湖及周边',
    subtitle: 'LAKE & SURROUNDINGS',
    scale: LEVEL_SCALES[1],
    preset: { scale: LEVEL_SCALES[1], center: [0, 0] },
    hint: '湖岸线 · 山体 · 街区 · 核心地标',
    safeArea: { top: 80, right: 290, bottom: 96, left: 24 },
    bounds: [-14000, -14000, 14000, 14000],
    poiKinds: ['place', 'entrance'],
  },
  {
    id: 'route',
    name: '区域路线',
    subtitle: 'ROUTES',
    scale: LEVEL_SCALES[2],
    preset: { scale: LEVEL_SCALES[2], center: [0, -400] },
    hint: '苏堤白堤 · 游船线 · 码头 · 入口',
    safeArea: { top: 80, right: 290, bottom: 112, left: 24 },
    bounds: [-9000, -9000, 9000, 9000],
    poiKinds: ['place', 'entrance', 'meeting', 'pickup', 'dock'],
  },
  {
    id: 'detail',
    name: '现场细节',
    subtitle: 'ON-SITE DETAIL',
    scale: LEVEL_SCALES[3],
    preset: { scale: LEVEL_SCALES[3], center: [190, -1640] }, // 断桥一带（真实锚点）
    hint: '树木 · 上车点 · 灯柱 · 码头细节',
    safeArea: { top: 80, right: 290, bottom: 112, left: 230 },
    bounds: [-4500, -4500, 4500, 4500],
    poiKinds: ['entrance', 'meeting', 'pickup', 'dock'],
  },
];

/** 过渡参数集中配置：单档时长、素材淡化窗口、地标错峰上限 */
export const TRANSITION = Object.freeze({
  duration: 540,
  reducedDuration: 90,
  fadeStart: 0.40,
  fadeEnd: 0.70,
  staggerMs: 240,
  wheelIdleMs: 110,
  gestureEpsilon: 0.035,
});

/**
 * 图层表（Layer Registry）
 * ------------------------------------------------------------------
 * 图层的绘制顺序、语义层级掩码、可见性与透明度全部由配置驱动，
 * 渲染器按本表创建 <g>，不再在 renderer.js 里硬编码顺序。
 *
 * 兼容说明：旧版 10 个图层 id 原样保留（system=true），
 * 新增 7 个逻辑层承载 Brief 要求的 13 类内容（system=false）。
 * 旧 id 与新逻辑层有部分语义重叠（如 hills≈terrain、lake≈water+shoreline），
 * 这是刻意保留的：既有渲染逻辑一行不改，外部素材可接入新层。
 *
 * 字段：
 *   id       图层唯一 id（同时是 <g data-layer> 值）
 *   name     中文名（供图层面板 / 文档）
 *   mask     四个语义层的可见权重，索引与 LEVELS 对应
 *   visible  初始可见性，运行时可切换
 *   opacity  基础透明度，运行时可调整
 *   system   true=兼容旧层，false=本轮新增的外部素材层
 */
export const LAYERS = Object.freeze([
  { id: 'background',     name: '背景',       mask: [1, 1, 1, 1], visible: true, opacity: 1,    system: false },
  // 底图参考：真实栅格底图，只作几何校准参照，默认关闭。
  // 疆域层不铺（底图只覆盖 8×8.7 km，在 144 km 视野里是一小片）。
  { id: 'basemap',        name: '底图参考',   mask: [0, 1, 1, 0], visible: false, opacity: 0.9, system: false },
  { id: 'regionFrame',    name: '疆域骨架',   mask: [1, 0, 0, 0], visible: true, opacity: 1,    system: true },
  { id: 'cityFrame',      name: '城市肌理',   mask: [0, 1, 0, 0], visible: true, opacity: 1,    system: true },
  // hills 在 L4 也保留：现场细节层需要「绿地」做底，否则树点落在米色纸面上
  { id: 'hills',          name: '地形·山体',  mask: [0, 1, 1, 1], visible: true, opacity: 1,    system: true },
  { id: 'lake',           name: '水域',       mask: [0, 1, 1, 1], visible: true, opacity: 1,    system: true },
  { id: 'shoreline',      name: '湖岸线',     mask: [0, 1, 1, 1], visible: true, opacity: 1,    system: false },
  { id: 'greenery',       name: '植被',       mask: [0, 0, 1, 1], visible: true, opacity: 1,    system: false },
  { id: 'roads',          name: '道路',       mask: [0, 1, 1, 1], visible: true, opacity: 1,    system: true },
  { id: 'infrastructure', name: '桥梁·堤岸',  mask: [0, 0, 1, 1], visible: true, opacity: 1,    system: false },
  { id: 'buildings',      name: '普通建筑',   mask: [0, 0, 1, 1], visible: true, opacity: 1,    system: false },
  { id: 'landmarks',      name: '特色地标',   mask: [0, 1, 1, 0], visible: true, opacity: 1,    system: true },
  { id: 'routes',         name: '游览路线',   mask: [0, 0, 1, 1], visible: true, opacity: 1,    system: true },
  { id: 'elements',       name: '注册实例',   mask: [0, 0, 1, 1], visible: true, opacity: 1,    system: true },
  { id: 'poi',            name: '地点标记',   mask: [0, 0, 1, 1], visible: true, opacity: 1,    system: true },
  { id: 'labels',         name: '文字标签',   mask: [1, 1, 1, 1], visible: true, opacity: 1,    system: false },
  { id: 'weather',        name: '天气覆盖',   mask: [1, 1, 1, 1], visible: true, opacity: 1,    system: true },
  { id: 'interaction',    name: '交互焦点',   mask: [0, 1, 1, 1], visible: true, opacity: 1,    system: false },
]);

export const LAYER_IDS = LAYERS.map((layer) => layer.id);

/**
 * 统一 LOD 判定：素材 / 实例声明的 visibleZoomLevels 是否包含当前语义层。
 * ------------------------------------------------------------------
 * 语义层索引与 LEVELS 对应：0 杭州疆域 / 1 西湖及周边 / 2 路线 / 3 现场细节。
 * 规则：
 *   - 未声明（undefined / null）→ 不限制，始终可见（兼容旧实例）
 *   - 空数组 → 任何层都不可见
 *   - 数组含当前层索引 → 可见
 * 这是「素材自己决定显示层级」的入口，与连续缩放的 minScale/maxScale 正交：
 * 语义层负责「该不该出现」，缩放阈值负责「出现时多大」。
 */
export function isVisibleAtLevel(visibleZoomLevels, levelIndex) {
  if (visibleZoomLevels === undefined || visibleZoomLevels === null) return true;
  if (!Array.isArray(visibleZoomLevels)) return true;
  return visibleZoomLevels.includes(levelIndex);
}

/** 图层的 levelMask：兼容旧引用，由 LAYERS 配置派生，避免两处维护。 */
export const LEVEL_MASKS = Object.freeze(
  LAYERS.reduce((acc, layer) => { acc[layer.id] = layer.mask; return acc; }, {}),
);

export const STATES = Object.freeze({
  season: ['spring', 'summer', 'autumn', 'winter'],
  weather: ['clear', 'rainy', 'snowy', 'foggy'],
  time: ['day', 'dusk', 'night'],
});

export const STATE_LABELS = Object.freeze({
  spring: '春', summer: '夏', autumn: '秋', winter: '冬',
  clear: '晴', rainy: '雨', snowy: '雪', foggy: '雾',
  day: '昼', dusk: '暮', night: '夜',
});

/** 默认状态组合 */
export const DEFAULT_STATE = Object.freeze({
  season: 'spring',
  weather: 'clear',
  time: 'day',
});
