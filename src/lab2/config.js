/**
 * 微缩西湖视觉实验 V0.2 · 配置与美术规范
 * ------------------------------------------------------------------
 * V0.1（src/lab）保持原样作为对照，本目录是 V0.2 的独立实现。
 * 坐标约定与正式版完全一致：世界坐标（米），x 向东、y 向南，
 * scale = 屏幕像素 / 世界米。
 *
 * V0.2 相对 V0.1 的核心变化：
 *   1. 地形从"统一抬升 + 同心缩放台地"改为"高度场 + 等高线梯田"
 *   2. 立体物与地形共用同一个高度场（修掉 V0.1 顶面/立体物基准面不一致）
 *   3. 植被从均匀撒点改为群落组织（树群核 / 草地 / 建筑留白 / 湖岸带 / 步道两侧）
 *   4. 引入 STYLE 美术规范，所有素材引用同一套光照与色彩
 */

export const ORIGIN = Object.freeze({ lon: 120.145, lat: 30.246 });

/** 四档可停留视角。scale 仍是屏幕像素/世界米。 */
export const VIEWS = Object.freeze([
  {
    id: 'overview', name: '微缩全景', scale: 0.34, center: [-430, 300],
    hint: '三岛 · 苏堤 · 湖岸陆地',
  },
  {
    id: 'island', name: '小瀛洲', scale: 1.55, center: [-435, 528],
    hint: '地形起伏 · 树群 · 步道',
  },
  {
    id: 'landmark', name: '湖心亭', scale: 3.3, center: [-503, -282],
    hint: '特色地标 · 台基 · 翘角',
  },
  {
    id: 'detail', name: '岛面细节', scale: 3.6, center: [-452, 505],
    hint: '梯田 · 铺装 · 遮挡',
  },
]);

/**
 * 地形高度参数（世界米）。
 * V0.1 是"整岛统一 lift"，V0.2 改成高度场 F(x,y)：
 *   F = 岸线过渡(d) × (基础抬升 + Σ 丘陵高斯)
 * 岸线处 F→0（形成滩涂缓坡），越往内陆越高，丘陵处最高。
 */
export const RELIEF = Object.freeze({
  shoreLift: 5,        // 岸线（真实水线）之上的基础抬升：岛缘薄、不是蛋糕
  baseRise: 7,         // 内陆基础抬升
  beach: 26,           // 岸线过渡带宽度（米）：越大坡越缓
  terraceStep: 5,      // 相邻梯田高差
  levels: [4, 9, 14, 19, 24, 29], // 梯田等高线（米）
  hillAmp: [15, 22],   // 丘陵高斯幅度范围
  hillSigma: [38, 62], // 丘陵高斯半径范围
  shadowDx: 10,        // 投影统一朝右下（光从左上来）
  shadowDy: 14,
  minLiftPx: 7,        // 远景抬升的屏幕像素下限（防止缩小时地形压平）
  maxReliefK: 2.6,     // 远景地形夸张上限
});

/** 统一调色板：柔和、圆润、略带手工玩具质感 */
export const PALETTE = Object.freeze({
  // 水
  waterDeep: '#5BA3B2',
  waterMid: '#74B8C1',
  waterShallow: '#A6D8D4',
  waterFoam: '#D9F0EC',
  ripple: '#DFF3EF',
  waterShadow: '#2E5F68',
  // 地形
  sand: '#E6D9AE',
  sandWet: '#CDBE92',
  soil: '#B89468',
  soilDark: '#96754E',
  rock: '#A9A392',
  rockLight: '#C4BEAE',
  rockDark: '#857F70',
  grassTop: '#A8C76A',
  grassLight: '#BFD983',
  grassMid: '#98BC5C',
  grassDark: '#7FA64B',
  grassDeep: '#6B9140',
  // 铺装 / 步道
  paving: '#E2D6B8',
  pavingDark: '#C9BC9A',
  pathTop: '#EADFC2',
  pathEdge: '#C7B88F',
  causewayTop: '#C9BA8B',
  causewaySide: '#AE9166',
  // 建筑
  roofDark: '#35605A',
  roofMid: '#44786F',
  roofLight: '#568C82',
  roofRidge: '#2B4F4A',
  column: '#B8493A',
  columnDark: '#8E3729',
  wall: '#EFE0BC',
  wallShade: '#D9C59C',
  stone: '#D8CDAE',
  stoneDark: '#B5A988',
  gold: '#DDB65C',
  goldDark: '#B98F3C',
  wood: '#8C6648',
  woodDark: '#6B4B34',
  // 植被
  leafA: '#6FA850',
  leafB: '#7FB85A',
  leafC: '#5E9748',
  leafHi: '#A8D67E',
  leafLo: '#4A7A35',
  willow: '#7DB65C',
  willowDeep: '#5C9145',
  pine: '#3F7549',
  pineLight: '#5B9A6A',
  shrub: '#86B65A',
  flowerA: '#F0D36B',
  flowerB: '#EFA6A0',
  flowerC: '#F4F0E4',
  // 通用
  shadow: '#23454C',
  ink: '#2A3B3E',
});

/**
 * 统一美术规范（STYLE）：所有素材、地面、投影都引用这里，
 * 保证视角 / 光照 / 阴影 / 色彩 / 轮廓 / 比例 / 圆润度一致。
 */
export const STYLE = Object.freeze({
  // 视角：固定斜俯视，观察者在正南，y 越大越靠前；立体物按 y 排序遮挡
  projection: 'oblique-south',
  // 光照：左上前方受光 → 顶面最亮、左侧壁次之、右侧壁最暗；投影统一朝右下
  light: { from: 'top-left', shadowDir: [1, 1.4], shadowOpacity: 0.26 },
  // 轮廓线：不用硬描边，靠明暗面 + 圆角；仅建筑檐口用极细深色线
  outline: { width: 0, color: 'none', eave: 'rgba(30,58,54,.35)' },
  // 圆润度：所有形体用圆角 / 椭圆 / 二次曲线，禁止尖角
  radius: { min: 3, tree: 0.5, building: 4 },
  // 比例（世界米）：树 26–40、建筑 30–58、桥面宽 5–7、步道宽 5–6
  scale: { tree: 30, treeMin: 22, shrub: 12, building: 48, hero: 78, boat: 15 },
  // 屏幕像素下限：缩小时仍可辨识（远景不变成小圆点）
  minPx: { tree: 15, shrub: 9, building: 24, hero: 40, detail: 7, boat: 14 },
  maxPx: { tree: 340, building: 460, hero: 620 },
  // 细节密度按 scale 分档（LOD）
  lod: { detail: 0.75, grove: 0.5, canopyOnly: 0.36 },
});

/** 素材生产策略：A 全程序化 / B 全独立素材 / C 混合（默认） */
export const MODES = Object.freeze([
  { id: 'A', name: '程序化', desc: '地形·植被·建筑全部由代码生成' },
  { id: 'B', name: '独立素材', desc: '植被·建筑用独立 SVG 素材，地形仍程序化' },
  { id: 'C', name: '混合', desc: '地形程序化 + 特色建筑独立素材 + 植被程序化' },
]);

/** 真实锚点（经纬度），复用正式版标注数据 */
export const ANCHORS = Object.freeze({
  xiaoyingzhou: [120.140616, 30.241176],
  huxinting: [120.139747, 30.248506],
  ruangongdun: [120.136804, 30.248771],
  threePools: [120.14048, 30.24121],
  suCausewaySouth: [120.1365, 30.2290],
});

/** 实验区内的示意性补充（数据缺口，需后续用真实数据替换） */
export const ILLUSTRATIVE = Object.freeze({
  // 小瀛洲"岛中有湖"：提取数据只有外轮廓（26 点），无内湖。
  // 按真实三潭印月格局（十字岛路把内湖分成四块 + 九曲桥）程序化示意。
  innerPond: true,
  crossRoad: true,
  zigzagBridge: true,
});
