/**
 * 元素注册表
 * ------------------------------------------------------------------
 * 分三层：
 *   1. DEFINITIONS  可复用元素「一份定义」（树、码头、入口、上车点…）
 *   2. LANDMARKS    标志性地标「独立组件」（断桥、雷峰塔、三潭映月…）
 *   3. INSTANCES    实例列表：引用定义 + 世界坐标 + 图层 + 可见层级 + 状态变体
 *
 * 所有 SVG 使用 designSize=100 的本地坐标（中心为 0,0），颜色走 CSS 变量，
 * 因此季节 / 昼夜只需切换主题变量，不复制任何一张地图。
 */

import { ANCHORS } from './anchors.js';
import { TREE_PLACEMENTS } from './tree-placement.js';

const sym = (body, cls = '') => `<g class="${cls}">${body}</g>`;
const poi = ANCHORS.poi;
const her = ANCHORS.heritage;

/** 可复用元素定义 */
export const DEFINITIONS = Object.freeze({
  tree: {
    id: 'tree', name: '树木', type: 'nature', reusable: true, designSize: 100, defaultPx: 20,
    // 素材外部化接入点：manifest 里的 tree-deciduous 支持季节变体。
    // assetId 是「可选增强」——manifest 缺失时渲染器自动回退到下方 variants。
    assetId: 'tree-deciduous',
    variants: {
      default: sym(`
        <ellipse cx="0" cy="30" rx="30" ry="8" fill="var(--shadow)" opacity=".45"/>
        <rect x="-4" y="-4" width="8" height="34" rx="3" fill="var(--trunk)"/>
        <circle cx="0" cy="-12" r="25" fill="var(--foliage)"/>
        <circle cx="-15" cy="-2" r="16" fill="var(--foliage-2)"/>
        <circle cx="15" cy="-4" r="15" fill="var(--foliage-2)"/>
      `, 'sym-tree'),
      pine: sym(`
        <ellipse cx="0" cy="30" rx="26" ry="7" fill="var(--shadow)" opacity=".45"/>
        <rect x="-4" y="0" width="8" height="30" fill="var(--trunk)"/>
        <path d="M0 -40 L22 6 L-22 6 Z M0 -20 L26 18 L-26 18 Z" fill="var(--foliage)"/>
      `, 'sym-tree'),
    },
  },
  dock: {
    id: 'dock', name: '码头', type: 'facility', reusable: true, designSize: 100, defaultPx: 38,
    variants: {
      default: sym(`
        <rect x="-38" y="6" width="76" height="12" rx="3" fill="var(--wood)"/>
        <rect x="-30" y="-6" width="10" height="14" fill="var(--wood-dark)"/>
        <rect x="-6" y="-6" width="10" height="14" fill="var(--wood-dark)"/>
        <rect x="18" y="-6" width="10" height="14" fill="var(--wood-dark)"/>
        <circle cx="32" cy="0" r="6" fill="none" stroke="var(--ink)" stroke-width="2"/>
      `, 'sym-dock'),
    },
  },
  entrance: {
    id: 'entrance', name: '入口', type: 'facility', reusable: true, designSize: 100, defaultPx: 30,
    variants: {
      default: sym(`
        <path d="M-26 26 L-26 -6 Q0 -30 26 -6 L26 26" fill="none" stroke="var(--stone)" stroke-width="6"/>
        <path d="M-34 26 L34 26" stroke="var(--ink)" stroke-width="3" stroke-linecap="round"/>
        <circle cx="0" cy="4" r="7" fill="var(--accent)"/>
      `, 'sym-entrance'),
    },
  },
  pickup: {
    id: 'pickup', name: '上车点', type: 'facility', reusable: true, designSize: 100, defaultPx: 26,
    variants: {
      default: sym(`
        <circle cx="0" cy="0" r="30" fill="var(--surface)" stroke="var(--accent)" stroke-width="5"/>
        <path d="M-12 -6 L-2 -16 L12 -6 L12 12 L-12 12 Z" fill="var(--accent)"/>
        <circle cx="-7" cy="13" r="4" fill="var(--ink)"/><circle cx="7" cy="13" r="4" fill="var(--ink)"/>
      `, 'sym-pickup'),
    },
  },
  boat: {
    id: 'boat', name: '游船', type: 'vehicle', reusable: true, designSize: 100, defaultPx: 30,
    variants: {
      sailing: sym(`
        <path d="M-34 4 Q0 26 34 4 L24 16 Q0 30 -24 16 Z" fill="var(--wood)"/>
        <path d="M0 2 L0 -30 L22 -4 Z" fill="var(--sail)"/>
        <path d="M-30 26 Q0 34 30 26" fill="none" stroke="var(--water-line)" stroke-width="3"/>
      `, 'sym-boat'),
      docked: sym(`
        <path d="M-34 4 Q0 26 34 4 L24 16 Q0 30 -24 16 Z" fill="var(--wood)"/>
        <rect x="-2" y="-18" width="4" height="20" fill="var(--wood-dark)"/>
      `, 'sym-boat'),
    },
  },
  bench: {
    id: 'bench', name: '长椅', type: 'furniture', reusable: true, designSize: 100, defaultPx: 18,
    variants: {
      default: sym(`
        <rect x="-28" y="-4" width="56" height="9" rx="2" fill="var(--wood)"/>
        <rect x="-28" y="-20" width="56" height="8" rx="2" fill="var(--wood-dark)"/>
        <path d="M-20 5 L-20 20 M20 5 L20 20" stroke="var(--ink)" stroke-width="4"/>
      `, 'sym-bench'),
    },
  },
  lamp: {
    id: 'lamp', name: '灯柱', type: 'furniture', reusable: true, designSize: 100, defaultPx: 16,
    variants: {
      default: sym(`
        <rect x="-3" y="-6" width="6" height="42" fill="var(--ink)"/>
        <path d="M-12 -8 L12 -8 L8 -26 L-8 -26 Z" fill="var(--lamp)"/>
        <circle cx="0" cy="-6" r="10" fill="var(--glow)" opacity=".7"/>
      `, 'sym-lamp'),
    },
  },
  sign: {
    id: 'sign', name: '指示牌', type: 'furniture', reusable: true, designSize: 100, defaultPx: 18,
    variants: {
      default: sym(`
        <rect x="-3" y="-4" width="6" height="38" fill="var(--ink)"/>
        <rect x="-24" y="-32" width="48" height="26" rx="4" fill="var(--accent)"/>
        <path d="M-14 -19 L14 -19" stroke="var(--surface)" stroke-width="4" stroke-linecap="round"/>
      `, 'sym-sign'),
    },
  },
});

/** 标志性地标：独立组件，不复用普通元素定义 */
export const LANDMARKS = Object.freeze({
  brokenBridge: {
    id: 'brokenBridge', type: 'landmark', name: '断桥',
    lonlat: [poi.brokenBridge.lon, poi.brokenBridge.lat],
    labelId: 'brokenBridge-label', px: 72, designSize: 100,
    // 素材包 v0.1：02 层仍用下方内联小符号，03 层换正式立牌，04 层进焦点信息卡
    assetId: 'v01-duanqiao', focusPx: 150,
    svg: sym(`
      <path d="M-46 16 Q0 -30 46 16" fill="none" stroke="var(--stone)" stroke-width="8" stroke-linecap="round"/>
      <path d="M-48 18 L48 18" stroke="var(--ink)" stroke-width="3" stroke-linecap="round"/>
      <path d="M-30 4 L-30 18 M0 -10 L0 18 M30 4 L30 18" stroke="var(--ink)" stroke-width="3"/>
      <circle cx="0" cy="-34" r="5" fill="var(--accent)"/>
    `, 'landmark-svg'),
  },
  leiFengPagoda: {
    id: 'leiFengPagoda', type: 'landmark', name: '雷峰塔',
    lonlat: [poi.leiFengPagoda.lon, poi.leiFengPagoda.lat],
    labelId: 'leiFengPagoda-label', px: 76, designSize: 100,
    // 素材包 v0.1：替换 V0.2 的占位塔素材；缺素材时仍回退内联 svg
    assetId: 'v01-leifeng', focusPx: 170,
    svg: sym(`
      <path d="M-24 38 L-18 -14 L18 -14 L24 38 Z" fill="var(--wall)"/>
      <path d="M-30 -14 L30 -14 L22 -22 L-22 -22 Z" fill="var(--roof)"/>
      <path d="M-24 -30 L24 -30 L18 -38 L-18 -38 Z" fill="var(--roof)"/>
      <path d="M-14 -46 L14 -46 L9 -54 L-9 -54 Z" fill="var(--roof)"/>
      <path d="M0 -54 L0 -66" stroke="var(--ink)" stroke-width="3"/>
      <path d="M-8 12 L8 12 M-6 26 L6 26" stroke="var(--ink)" stroke-width="3"/>
    `, 'landmark-svg'),
  },
  quyuanFenghe: {
    id: 'quyuanFenghe', type: 'landmark', name: '曲院风荷',
    lonlat: [poi.quyuanPark.lon, poi.quyuanPark.lat],
    labelId: 'quyuanFenghe-label', px: 72, designSize: 100,
    assetId: 'v01-quyuan', focusPx: 150,
    svg: sym(`
      <ellipse cx="0" cy="22" rx="34" ry="10" fill="var(--water-line)" opacity=".6"/>
      <path d="M-22 16 Q-10 -8 4 14 M6 18 Q18 -4 30 16" fill="none" stroke="var(--stone)" stroke-width="4"/>
      <path d="M-8 -4 L16 -4 L10 -14 L-2 -14 Z" fill="var(--roof)"/>
    `, 'landmark-svg'),
  },
  threePools: {
    id: 'threePools', name: '三潭印月', lonlat: [poi.threePoolsIsle.lon, poi.threePoolsIsle.lat],
    px: 66, designSize: 100,
    svg: sym(`
      <path d="M-42 28 Q0 36 42 28" fill="none" stroke="var(--water-line)" stroke-width="4"/>
      <g fill="var(--stone)">
        <path d="M-30 20 L-26 -8 L-22 20 Z"/><circle cx="-26" cy="-12" r="6"/>
        <path d="M-6 24 L-2 -14 L2 24 Z"/><circle cx="-2" cy="-18" r="7"/>
        <path d="M20 20 L24 -8 L28 20 Z"/><circle cx="24" cy="-12" r="6"/>
      </g>
    `, 'landmark-svg'),
  },
  huXinTing: {
    id: 'huXinTing', name: '湖心亭', lonlat: [poi.huxinTingIsle.lon, poi.huxinTingIsle.lat],
    px: 56, designSize: 100,
    svg: sym(`
      <path d="M-30 20 L30 20 L24 6 L-24 6 Z" fill="var(--wall)"/>
      <path d="M-38 6 L38 6 L26 -6 L-26 -6 Z" fill="var(--roof)"/>
      <path d="M-16 -6 L16 -6 L10 -18 L-10 -18 Z" fill="var(--roof)"/>
      <path d="M0 -18 L0 -28" stroke="var(--ink)" stroke-width="3"/>
    `, 'landmark-svg'),
  },
  yueMiao: {
    id: 'yueMiao', name: '岳王庙', lonlat: [120.1370, 30.2540],
    px: 60, designSize: 100,
    svg: sym(`
      <path d="M-34 16 L34 16 L34 -8 L-34 -8 Z" fill="var(--wall)"/>
      <path d="M-42 -8 L42 -8 L30 -22 L-30 -22 Z" fill="var(--roof)"/>
      <path d="M0 -22 L0 -34" stroke="var(--ink)" stroke-width="3"/>
      <rect x="-6" y="0" width="12" height="16" fill="var(--accent)"/>
    `, 'landmark-svg'),
  },
});

/** 确定性伪随机：保证每次加载元素分布一致，便于性能对比 */
let seed = 20261210;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};

/**
 * 实例构造器
 * @param {string} defId 定义 id
 * @param {[number,number]} lonlat 经纬度
 * @param {object} opts { uid, variant, px, layer, minScale, maxScale, rotation }
 */
const inst = (defId, at, opts = {}) => ({
  uid: opts.uid || `${defId}-${Math.round(rand() * 1e9)}`,
  defId,
  at, // 经纬度；渲染时投影为世界坐标
  variant: opts.variant || 'default',
  px: opts.px ?? DEFINITIONS[defId]?.defaultPx ?? 20,
  layer: opts.layer || 'elements',
  // 素材外部化：实例可显式指定 assetId，优先级高于 def.assetId。
  // 允许 defId 只作为「占位类型标签」而引用 manifest 中不存在的定义（如 building/bridge/marker）。
  assetId: opts.assetId || null,
  minScale: opts.minScale ?? 0.16,
  maxScale: opts.maxScale ?? Infinity,
  rotation: opts.rotation ?? 0,
  meta: opts.meta || null,
});

/** 元素实例：树位由真实水域 / 堤身绿带生成，其余仍是示意布点 */
const instances = [];

// 湖岸 + 苏堤 / 白堤绿带：见 tree-placement.js，逐点做过「不落水」复核。
// 旧版手写 shoreLine 有 38/81 棵落水，已整体替换。
TREE_PLACEMENTS.forEach((p) => {
  instances.push(inst('tree', p.at, {
    uid: p.uid,
    assetId: p.assetId,
    px: p.px,
    minScale: p.minScale,
    meta: { placement: p.kind },
  }));
});

// 设施：码头、上车点、游船、座椅、灯柱
// ---------------------------------------------------------------
// 「一处一点」原则：凡是 pois.js 里已有业务点的设施（码头 / 入口 /
// 上车点），只由 POI 层出一次符号，这里不再画第二遍实例——
// 否则断桥口会出现「地标 + POI 圆环 + 同位置设施图标」三层重叠。
// 保留 dock-changqiao 这类「没有业务点」的纯地理设施。
const facilities = [
  inst('dock', [120.1530, 30.2335], { uid: 'dock-changqiao', px: 40, variant: 'docked' }),
  inst('boat', [120.1530, 30.2470], { uid: 'boat-1', variant: 'sailing', px: 34, rotation: -12 }),
  inst('boat', [120.1460, 30.2430], { uid: 'boat-2', variant: 'sailing', px: 30, rotation: 24 }),
  inst('boat', [poi.threePoolsIsle.lon - 0.001, poi.threePoolsIsle.lat + 0.001], { uid: 'boat-3', variant: 'sailing', px: 32, rotation: 8 }),
];

for (let i = 0; i < 14; i += 1) {
  const at = [
    120.1470 + (rand() - 0.5) * 0.010,
    30.2570 - rand() * 0.014,
  ];
  facilities.push(inst(i % 2 ? 'bench' : 'lamp', at, { minScale: 1.2, px: 16 + rand() * 6 }));
}
facilities.push(inst('sign', [poi.brokenBridge.lon + 0.0005, poi.brokenBridge.lat - 0.001], { uid: 'sign-duanqiao', minScale: 1.2, px: 22 }));
facilities.push(inst('sign', [120.1610, 30.2445], { uid: 'sign-hubin', minScale: 1.2, px: 22 }));

// 断桥周边现场细节：验证最高层级下的元素密度与拼合方式
const detailCluster = [];
for (let i = 0; i < 22; i += 1) {
  const at = [
    poi.brokenBridge.lon + (rand() - 0.5) * 0.006,
    poi.brokenBridge.lat + (rand() - 0.5) * 0.004,
  ];
  // 树不再在这里随机撒：断桥周边由 tree-placement.js 的白堤绿带采样覆盖，
  // 这里只留设施细节，避免 L4 出现落水的随机树。
  const defId = ['bench', 'lamp', 'sign', 'bench', 'lamp', 'sign'][i % 6];
  detailCluster.push(inst(defId, at, {
    uid: `detail-duanqiao-${i}`,
    minScale: 1.2,
    px: 14 + rand() * 6,
  }));
}

/**
 * 素材接入测试集（本轮任务六）
 * ------------------------------------------------------------------
 * 5 类占位素材各放一个实例，验证坐标/锚点/缩放/层级/遮挡/状态：
 *   树（含季节变体）、普通建筑、特色地标、石拱桥、交互标记。
 * 集中在断桥—北山街一带，切到现场细节层即可查看；assetId 走 AssetRegistry，
 * 与上面的内联 SVG 实例共存，方便对比「外部素材 vs 内联回退」。
 */
const assetTest = [
  inst('tree', [poi.brokenBridge.lon + 0.0009, poi.brokenBridge.lat + 0.0002], {
    uid: 'asset-test-tree', assetId: 'tree-deciduous', px: 30, minScale: 0.4,
    layer: 'greenery', meta: { purpose: '环境素材·季节变体接入测试' },
  }),
  inst('building', [poi.brokenBridge.lon + 0.0022, poi.brokenBridge.lat + 0.0006], {
    uid: 'asset-test-building', assetId: 'building-common', px: 46, minScale: 0.6,
    layer: 'buildings', meta: { purpose: '建筑素材·geographic 缩放测试' },
  }),
  inst('bridge', [poi.brokenBridge.lon - 0.0002, poi.brokenBridge.lat], {
    uid: 'asset-test-bridge', assetId: 'bridge-stone', px: 60, minScale: 0.8,
    layer: 'infrastructure', variant: 'default',
    meta: { purpose: '桥梁素材·锚点测试' },
  }),
  inst('marker', [poi.brokenBridge.lon + 0.0012, poi.brokenBridge.lat + 0.0009], {
    uid: 'asset-test-marker', assetId: 'marker-poi', px: 28, minScale: 0.4,
    layer: 'poi', meta: { purpose: '交互标记·fixed 缩放测试' },
  }),
];

/**
 * 西湖素材包 v0.1 接入实例
 * ------------------------------------------------------------------
 * 位置说明：柳树按「仅断桥—白堤一段」的包内规则，沿真实白堤走向放置；
 * 图标为素材接入验证点，位置示意（包内未给图标坐标），meta 中已标注。
 * 地标本体在 LANDMARKS 里挂 assetId；这里只放环境素材与交互标记。
 */
const v01Sample = [
  // 柳树已并入 tree-placement.js 的白堤绿带采样（v0.3.9），这里只留接入验证图标。
  // 图标：包内未给坐标，放在湖滨/断桥一带做接入验证，位置示意
  inst('marker', [120.1631, 30.2520], { uid: 'v01-icon-metro', assetId: 'v01-icon-metro', px: 24, minScale: 0.16, layer: 'poi', meta: { pack: 'v0.1', note: '地铁站·位置示意' } }),
  inst('marker', [120.1638, 30.2526], { uid: 'v01-icon-bus', assetId: 'v01-icon-bus', px: 24, minScale: 0.16, layer: 'poi', meta: { pack: 'v0.1', note: '公交站·位置示意' } }),
  inst('marker', [120.1495, 30.2620], { uid: 'v01-icon-walk', assetId: 'v01-icon-walk', px: 24, minScale: 0.16, layer: 'poi', rotation: -35, meta: { pack: 'v0.1', note: '步行方向·位置示意' } }),
];

export const INSTANCES = Object.freeze(instances.concat(facilities, detailCluster, assetTest, v01Sample));

/** 对外暴露的注册表摘要（供文档 / HUD 使用） */
export function registrySummary() {
  return {
    definitions: Object.keys(DEFINITIONS).length,
    landmarks: Object.keys(LANDMARKS).length,
    instances: INSTANCES.length,
  };
}
