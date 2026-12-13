/**
 * 微缩西湖 · 新资产包 V1（wave3-g：第三批地标 + 第二波地标 + v4 桥台引坡）加载器
 * ------------------------------------------------------------------
 * 只做「素材注册 / 取源」这一层，不碰地形 / 水面 / 场景生成。
 *
 * 规则（来自 assets.json 与 Brief）：
 *   - 所有资产是正对屏幕下方的竖立立牌，不旋转；
 *   - SVG 不含接地投影，投影由渲染器按锚点另画；
 *   - 颜色层用 class 标记（trunk / leaf-* / flower / stone-* / rock-* …）。
 *     加载时把 fill / stroke 的 #xxxxxx 改成 var(--类名, #xxxxxx)，
 *     塞进 <symbol>，实例用 <use>，在 <use> 上写 CSS 变量做每实例微调。
 *
 * 注册方式：FAMILY_FILES / SINGLE_FILES 给出文件，尺寸、锚点、scale_ref
 * 从 pack 的 assets.json 读取（读不到才用 FALLBACK_META）。以后加新批次
 * 只要补文件清单与 entry 名即可。
 *
 * 这里刻意不把 SVG 转成 <img>：<img> 是独立文档，CSS 变量与外部样式
 * 都进不去，换色就失效了。
 */
import { rng } from './sprites.js';

const NS = 'http://www.w3.org/2000/svg';

/** 最新包（wave3-g：含之前全部资产 + 华严经塔/岳王庙门楼/红鱼池） */
const BASE = 'assets/xihu-v1/assets/';

/** V0.1 里普通乔木的世界基准高度（米）。见 README / 报告里的换算。 */
export const TREE_UNIT_M = 38;

/** 可参与换色的 class。与 gen/*.py 里的 C 字典一致。 */
const TINT_CLASSES = [
  'trunk', 'trunk-shade',
  'leaf-dark', 'leaf-mid', 'leaf-light', 'leaf-hi', 'leaf-green',
  'flower', 'flower-hi',
  'rock-dark', 'rock-mid', 'rock-light', 'rock-hi', 'moss',
  'stone-dark', 'stone-mid', 'stone-light', 'stone-hi', 'rail', 'rail-shade',
  'hole', 'hole-rim', 'water-ring', 'water-shade',
  // baidi-c：桥面 / 桥体 / 碑亭
  'deck', 'deck-shade',
  'base-dark', 'base-mid', 'base-light', 'stele', 'stele-shade', 'text',
  'pillar', 'pillar-shade', 'beam',
  'roof-dark', 'roof-mid', 'roof-light', 'roof-hi',
  // wave2-f：雷峰塔 / 保俶塔 / 御书楼 / 观景平台
  'col', 'col-shade', 'gold', 'gold-hi', 'wall', 'wall-l', 'wall-m', 'wall-r', 'win',
  'brick-l', 'brick-m', 'brick-r', 'iron', 'iron-hi', 'ledge', 'ledge-shade',
  'lattice', 'lattice-shade', 'plaque', 'post',
  // wave3-g：华严经塔（白石分层）/ 岳王庙门楼（红墙、门、石狮）/ 红鱼池（池壁、水面）
  'st-l', 'st-m', 'st-r', 'relief', 'eave', 'eave-shade',
  'plat-light', 'plat-mid', 'plat-dark',
  'door', 'wall-red', 'wall-red-shade', 'wall-cap', 'lion', 'plaque-text', 'beam-hi',
  'rim', 'wall-shade', 'deck-side', 'water', 'water-hi',
];

/** 色相微调分组：叶子/花可以偏，石头和水只做很轻的明度变化 */
const TINT_GROUP = new Map([
  ['trunk', 'trunk'], ['trunk-shade', 'trunk'],
  ['leaf-dark', 'leaf'], ['leaf-mid', 'leaf'], ['leaf-light', 'leaf'],
  ['leaf-hi', 'leaf'], ['leaf-green', 'leaf'], ['moss', 'leaf'],
  ['flower', 'flower'], ['flower-hi', 'flower'],
  ['rock-dark', 'stone'], ['rock-mid', 'stone'], ['rock-light', 'stone'],
  ['rock-hi', 'stone'], ['stone-dark', 'stone'], ['stone-mid', 'stone'],
  ['stone-light', 'stone'], ['stone-hi', 'stone'], ['rail', 'stone'],
  ['rail-shade', 'stone'], ['hole', 'stone'], ['hole-rim', 'stone'],
  ['water-ring', 'water'], ['water-shade', 'water'],
  // baidi-c：桥面/桥体按石做轻微明度，碑亭柱与梁按木做 1/4 幅度，碑文不动
  ['deck', 'stone'], ['deck-shade', 'stone'],
  ['base-dark', 'stone'], ['base-mid', 'stone'], ['base-light', 'stone'],
  ['stele', 'stone'], ['stele-shade', 'stone'],
  ['roof-dark', 'stone'], ['roof-mid', 'stone'], ['roof-light', 'stone'], ['roof-hi', 'stone'],
  ['pillar', 'trunk'], ['pillar-shade', 'trunk'], ['beam', 'trunk'],
  // wave2-f：塔身砖石只动明度；金饰、匾额、窗棂跟石头同组（幅度小，不会变彩）
  ['col', 'stone'], ['col-shade', 'stone'], ['gold', 'stone'], ['gold-hi', 'stone'],
  ['wall', 'stone'], ['wall-l', 'stone'], ['wall-m', 'stone'], ['wall-r', 'stone'],
  ['win', 'stone'], ['brick-l', 'stone'], ['brick-m', 'stone'], ['brick-r', 'stone'],
  ['iron', 'stone'], ['iron-hi', 'stone'], ['ledge', 'stone'], ['ledge-shade', 'stone'],
  ['lattice', 'stone'], ['lattice-shade', 'stone'], ['plaque', 'stone'], ['post', 'stone'],
  // wave3-g：石材分层 / 檐 / 平台三级明暗都只动明度；红墙留红色相，只轻微明度
  ['st-l', 'stone'], ['st-m', 'stone'], ['st-r', 'stone'], ['relief', 'stone'],
  ['eave', 'stone'], ['eave-shade', 'stone'],
  ['plat-light', 'stone'], ['plat-mid', 'stone'], ['plat-dark', 'stone'],
  ['wall-red', 'stone'], ['wall-red-shade', 'stone'], ['wall-cap', 'stone'],
  ['lion', 'stone'], ['plaque-text', 'stone'], ['beam-hi', 'trunk'],
  ['door', 'trunk'], ['rim', 'stone'], ['wall-shade', 'stone'], ['deck-side', 'stone'],
  ['water', 'water'], ['water-hi', 'water'],
]);

const FAMILY_FILES = {
  oak: ['tree_oak_01.svg', 'tree_oak_02.svg', 'tree_oak_03.svg'],
  willow: ['tree_willow_01.svg', 'tree_willow_02.svg', 'tree_willow_03.svg'],
  pine: ['tree_pine_01.svg', 'tree_pine_02.svg', 'tree_pine_03.svg'],
  shrub: ['shrub_01.svg', 'shrub_02.svg', 'shrub_flower_01.svg'],
  rock: ['rock_01.svg', 'rock_02.svg', 'rock_03.svg'],
  peach: ['tree_peach_01.svg', 'tree_peach_02.svg', 'tree_peach_03.svg'],
};

const SINGLE_FILES = {
  bridge: 'bridge_arch_small_01.svg',
  santan: 'landmark_santan_tower_01.svg',
  duanqiao: 'landmark_duanqiao_01.svg',
  jindai: 'bridge_jindai_01.svg',
  beiting: 'landmark_duanqiao_beiting_01.svg',
  kuahong: 'bridge_sudi_kuahong_01.svg',
  dongpu: 'bridge_sudi_dongpu_01.svg',
  yadi: 'bridge_sudi_yadi_01.svg',
  wangshan: 'bridge_sudi_wangshan_01.svg',
  suolan: 'bridge_sudi_suolan_01.svg',
  yingbo: 'bridge_sudi_yingbo_01.svg',
  // wave2-f：第二波地标（雷峰塔 / 保俶塔 / 平湖秋月御书楼 + 观景平台）
  leifeng: 'landmark_leifeng_01.svg',
  baochu: 'landmark_baochu_01.svg',
  yushulou: 'landmark_pinghu_yushulou_01.svg',
  platform: 'landmark_pinghu_platform_01.svg',
  // wave3-g：第三批地标（华严经塔 / 岳王庙门楼 / 花港观鱼红鱼池）
  xiling: 'landmark_xiling_huayan_01.svg',
  yuemiao: 'landmark_yuemiao_gate_01.svg',
  fishpond: 'landmark_huagang_fishpond_01.svg',
  // v5 桥：按真实方位角生成（轴向与所在道路切向一致），见 gen/bridge5.py
  ygNorth: 'bridge_yanggong_north_01.svg',
  ygMid: 'bridge_yanggong_mid_01.svg',
  ygSouth: 'bridge_yanggong_south_01.svg',
  xilingqiao: 'bridge_xiling_01.svg',
};

/** assets.json 里的条目名（注册表按它取 scale_ref / anchor / size / ends） */
const ENTRY_NAMES = {
  oak: 'tree_oak_01..03',
  willow: 'tree_willow_01..03',
  pine: 'tree_pine_01..03',
  shrub: 'shrub_01..02, shrub_flower_01',
  rock: 'rock_01..03',
  peach: 'tree_peach_01..03',
  bridge: 'bridge_arch_small_01',
  santan: 'landmark_santan_tower_01',
  huxinting: 'landmark_huxinting_01',
  duanqiao: 'landmark_duanqiao_01',
  jindai: 'bridge_jindai_01',
  beiting: 'landmark_duanqiao_beiting_01',
  kuahong: 'bridge_sudi_kuahong_01',
  dongpu: 'bridge_sudi_dongpu_01',
  yadi: 'bridge_sudi_yadi_01',
  wangshan: 'bridge_sudi_wangshan_01',
  suolan: 'bridge_sudi_suolan_01',
  yingbo: 'bridge_sudi_yingbo_01',
  leifeng: 'landmark_leifeng_01',
  baochu: 'landmark_baochu_01',
  yushulou: 'landmark_pinghu_yushulou_01',
  platform: 'landmark_pinghu_platform_01',
  xiling: 'landmark_xiling_huayan_01',
  yuemiao: 'landmark_yuemiao_gate_01',
  fishpond: 'landmark_huagang_fishpond_01',
  ygNorth: 'bridge_yanggong_north_01',
  ygMid: 'bridge_yanggong_mid_01',
  ygSouth: 'bridge_yanggong_south_01',
  xilingqiao: 'bridge_xiling_01',
};

/** 清单读不到时的兜底，数值与 baidi-d (v4 桥) assets.json 一致 */
const FALLBACK_META = {
  oak: { w: 256, h: 256, ax: 128, ay: 252, scaleRef: 1.0 },
  willow: { w: 256, h: 256, ax: 128, ay: 252, scaleRef: 1.0 },
  pine: { w: 256, h: 256, ax: 128, ay: 252, scaleRef: 1.15 },
  shrub: { w: 256, h: 256, ax: 128, ay: 252, scaleRef: 0.35 },
  rock: { w: 256, h: 256, ax: 128, ay: 252, scaleRef: 0.25 },
  peach: { w: 256, h: 256, ax: 128, ay: 252, scaleRef: 1.0 },
  bridge: { w: 512, h: 256, ax: 256, ay: 236, scaleRef: 1.0 },
  santan: { w: 256, h: 256, ax: 128, ay: 248, scaleRef: 1.4 },
  huxinting: { w: 2048, h: 1829, ax: 1024, ay: 1809, scaleRef: 1.6 },
  duanqiao: { w: 387, h: 476, ax: 193.2, ay: 244.8, scaleRef: null,
    ends: [[48.7, 422], [337.6, 38.7]], bearing: 37,
    endWidthPx: 102, deckHeightPx: 18, version: 'v4' },
  jindai: { w: 309, h: 387, ax: 154.1, ay: 199.5, scaleRef: null,
    ends: [[42.4, 340.4], [265.7, 33]], bearing: 36,
    endWidthPx: 85, deckHeightPx: 16, version: 'v4' },
  beiting: { w: 256, h: 256, ax: 128, ay: 248, scaleRef: 1.1 },
  // 苏堤六桥 v4：ends 为桥台外端中线；manifest 读到时会被覆盖
  kuahong: { w: 103, h: 183, ax: 51.3, ay: 98.5, scaleRef: null,
    ends: [[32.6, 14.6], [69.9, 153.7]], endWidthPx: 51, deckHeightPx: 18, version: 'v4' },
  dongpu: { w: 109, h: 204, ax: 54.1, ay: 109.2, scaleRef: null,
    ends: [[32.6, 14.6], [75.6, 174.9]], endWidthPx: 51, deckHeightPx: 18, version: 'v4' },
  yadi: { w: 101, h: 174, ax: 50.1, ay: 94.2, scaleRef: null,
    ends: [[32.6, 14.6], [67.6, 145.0]], endWidthPx: 51, deckHeightPx: 18, version: 'v4' },
  wangshan: { w: 112, h: 216, ax: 55.7, ay: 115.0, scaleRef: null,
    ends: [[32.6, 14.6], [78.7, 186.5]], endWidthPx: 51, deckHeightPx: 18, version: 'v4' },
  suolan: { w: 132, h: 218, ax: 65.5, ay: 115.9, scaleRef: null,
    ends: [[31.6, 17.6], [99.4, 185.4]], endWidthPx: 51, deckHeightPx: 18, version: 'v4' },
  yingbo: { w: 118, h: 189, ax: 58.7, ay: 101.6, scaleRef: null,
    ends: [[31.8, 17.1], [85.6, 157.2]], endWidthPx: 51, deckHeightPx: 18, version: 'v4' },
  // wave2-f：三座竖立立牌 + 一片贴水平台
  leifeng: { w: 256, h: 512, ax: 128, ay: 504, scaleRef: 4.0 },
  baochu: { w: 256, h: 512, ax: 128, ay: 504, scaleRef: 3.0 },
  yushulou: { w: 320, h: 320, ax: 160, ay: 312, scaleRef: 1.6 },
  // 平台不读 scale_ref：ends（北边两角）对到世界的平台北沿，两点距离定标
  platform: { w: 91, h: 73, ax: 45.3, ay: 29.2, scaleRef: null,
    ends: [[8, 14.8], [82.6, 14.8]], bearing: 90, deckHeightPx: 18 },
  // wave3-g：两座竖立立牌 + 一片贴地下沉水池
  xiling: { w: 192, h: 512, ax: 96, ay: 504, scaleRef: 2.0 },
  yuemiao: { w: 384, h: 256, ax: 192, ay: 248, scaleRef: 1.5 },
  // 红鱼池不读 scale_ref：按 size_m 的 43 m 长边对素材 rim 外框（134.4 px）定标
  fishpond: { w: 147, h: 113, ax: 73.2, ay: 53.0, scaleRef: null,
    bearing: 0, sizeM: [43, 29], artW: 134.4, artH: 92.3 },
  // v5 桥：按真实方位角生成（见 gen/bridge5.py），ends 取在桥面高度 z=hd 上。
  // 杨公堤三桥 rise=0（桥面全平，车直接开在桥面上）；西泠桥 rise=22 驼峰、
  // hd=40 px（=6 m，K=0.8 投影后 4.8 m，正好等于陆地裙边 landLift）。
  ygNorth: { w: 233, h: 266, ax: 116.1, ay: 147.8, scaleRef: null,
    ends: [[91.3, 43.7], [141.0, 216.7]], bearing: 163.95,
    endWidthPx: 166, deckHeightPx: 22, version: 'v5' },
  ygMid: { w: 230, h: 258, ax: 114.6, ay: 143.9, scaleRef: null,
    ends: [[91.5, 43.0], [137.7, 209.7]], bearing: 164.5,
    endWidthPx: 166, deckHeightPx: 22, version: 'v5' },
  ygSouth: { w: 241, h: 258, ax: 120.3, ay: 143.9, scaleRef: null,
    ends: [[81.8, 64.9], [158.8, 187.7]], bearing: 147.93,
    endWidthPx: 166, deckHeightPx: 22, version: 'v5' },
  xilingqiao: { w: 300, h: 350, ax: 149.7, ay: 197.3, scaleRef: null,
    ends: [[41.2, 48.3], [258.1, 282.2]], bearing: 137.15,
    endWidthPx: 81, deckHeightPx: 40, version: 'v5' },
};

const clamp01 = (v) => Math.max(0, Math.min(1, v));

function hexToHsl(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return [h, s, l];
}

function hslToHex(h, s, l) {
  const hh = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((hh / 60) % 2 - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hh < 60) [r, g, b] = [c, x, 0];
  else if (hh < 120) [r, g, b] = [x, c, 0];
  else if (hh < 180) [r, g, b] = [0, c, x];
  else if (hh < 240) [r, g, b] = [0, x, c];
  else if (hh < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const to = (v) => Math.round((v + m) * 255).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

/** 从 assets.json 读某条注册项的尺寸 / 锚点 / scale_ref */
function metaFromManifest(manifest, key) {
  const base = { ...(FALLBACK_META[key] || { w: 256, h: 256, ax: 128, ay: 252, scaleRef: 1 }) };
  const entry = (manifest.assets || []).find((a) => a.name === ENTRY_NAMES[key]);
  if (!entry) return base;
  const size = String(entry.size || '').match(/(\d+)\s*x\s*(\d+)/i);
  if (size) { base.w = Number(size[1]); base.h = Number(size[2]); }
  if (Array.isArray(entry.anchor)) {
    base.ax = Number(entry.anchor[0]);
    base.ay = Number(entry.anchor[1]);
  }
  if (typeof entry.scale_ref === 'number') base.scaleRef = entry.scale_ref;
  // 桥：桥面中线两端点（素材 px 坐标），用于两点距离定标与两端对齐
  if (Array.isArray(entry.ends) && entry.ends.length === 2) {
    base.ends = entry.ends.map((p) => [Number(p[0]), Number(p[1])]);
  }
  if (typeof entry.bearing === 'number') base.bearing = entry.bearing;
  // 清单里写的地面尺寸（米），目前只有平湖秋月平台用；仅作记录，不参与定标
  if (Array.isArray(entry.size_m)) base.sizeM = entry.size_m.map(Number);
  // v4 桥台：外端宽 / 桥面高（源图像素）与版本号，只有清单里写了才带上
  if (typeof entry.end_width_px === 'number') base.endWidthPx = entry.end_width_px;
  if (typeof entry.deck_height_px === 'number') base.deckHeightPx = entry.deck_height_px;
  if (entry.version) base.version = entry.version;
  base.entry = entry.name;
  return base;
}

/**
 * 把一个 SVG 文本变成 <symbol>：fill / stroke → var(--class, fallback)，
 * 保留原始 class / opacity / transform，只替换颜色入口。
 *
 * opts.merge：植被/湖石这类「一用上千次」的素材，在加载时把同色的
 * ellipse/path/circle 合成一条 path。树原本 40–80 个节点，合并后只剩
 * 4–6 个（按颜色分组），而 `<use>` 的阴影树会共享这棵精简后的模板：
 * 全湖拖拽 4.8 FPS → 27.5 FPS。CSS 变量换色仍然有效，因为颜色入口
 * 是在合并之前就写进每个节点的 fill 的。
 */
const MERGE_ATTRS = ['class', 'fill', 'stroke', 'stroke-width', 'stroke-linecap',
  'stroke-linejoin', 'fill-rule', 'opacity', 'fill-opacity', 'stroke-opacity'];
const MERGE_TAGS = new Set(['path', 'ellipse', 'circle', 'rect', 'polygon', 'polyline']);

function shapeToPath(node) {
  const tag = node.tagName.toLowerCase();
  if (tag === 'path') return node.getAttribute('d') || '';
  const num = (a, d = 0) => { const v = Number(node.getAttribute(a)); return Number.isFinite(v) ? v : d; };
  if (tag === 'ellipse' || tag === 'circle') {
    const cx = num('cx'); const cy = num('cy');
    const rx = tag === 'circle' ? num('r') : num('rx');
    const ry = tag === 'circle' ? rx : num('ry', rx);
    if (rx <= 0 || ry <= 0) return '';
    return `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;
  }
  if (tag === 'rect') {
    const x = num('x'); const y = num('y'); const w = num('width'); const h = num('height');
    if (w <= 0 || h <= 0) return '';
    return `M${x} ${y}h${w}v${h}h${-w}Z`;
  }
  if (tag === 'polygon' || tag === 'polyline') {
    const pts = (node.getAttribute('points') || '').trim().split(/[\s,]+/)
      .map(Number).filter(Number.isFinite);
    if (pts.length < 4) return '';
    const d = `M${pts[0]} ${pts[1]}`;
    let out = d;
    for (let i = 2; i + 1 < pts.length; i += 2) out += `L${pts[i]} ${pts[i + 1]}`;
    return tag === 'polygon' ? `${out}Z` : out;
  }
  return '';
}

function mergeSameStyle(symbol) {
  const groups = [];
  const bySig = new Map();
  for (const node of [...symbol.children]) {
    if (!MERGE_TAGS.has(node.tagName.toLowerCase())) continue;
    if (node.hasAttribute('transform') || node.hasAttribute('clip-path') ||
        node.hasAttribute('mask') || node.hasAttribute('filter')) continue;
    const d = shapeToPath(node);
    if (!d) continue;
    const sig = MERGE_ATTRS.map((a) => `${a}=${node.getAttribute(a) || ''}`).join('|');
    if (!bySig.has(sig)) {
      const g = { first: node, nodes: [], parts: [] };
      bySig.set(sig, g);
      groups.push(g);
    }
    const g = bySig.get(sig);
    g.nodes.push(node);
    g.parts.push(d);
  }
  let merged = 0;
  for (const g of groups) {
    if (g.nodes.length < 2) continue;
    const path = document.createElementNS(NS, 'path');
    MERGE_ATTRS.forEach((a) => {
      if (g.first.hasAttribute(a)) path.setAttribute(a, g.first.getAttribute(a));
    });
    path.setAttribute('d', g.parts.join(' '));
    symbol.insertBefore(path, g.first);
    g.nodes.forEach((n) => n.remove());
    merged += 1;
  }
  return merged;
}

export function buildSymbol(file, text, opts = {}) {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.nodeName.toLowerCase() !== 'svg') {
    throw new Error(`资产解析失败：${file}`);
  }
  const id = `xl-${file.replace(/\.svg$/i, '').replace(/_/g, '-')}`;
  const palette = {};
  root.querySelectorAll('[fill], [stroke]').forEach((node) => {
    const cls = TINT_CLASSES.find((c) => node.classList?.contains(c));
    if (!cls) return;
    ['fill', 'stroke'].forEach((attr) => {
      const value = node.getAttribute(attr);
      if (!value || !/^#[0-9a-f]{6}$/i.test(value)) return;
      if (!palette[cls]) palette[cls] = value;
      node.setAttribute(attr, `var(--${cls}, ${value})`);
    });
  });

  const symbol = document.createElementNS(NS, 'symbol');
  symbol.setAttribute('id', id);
  symbol.setAttribute('viewBox', root.getAttribute('viewBox') || '0 0 256 256');
  symbol.setAttribute('overflow', 'visible');
  while (root.firstChild) symbol.appendChild(document.adoptNode(root.firstChild));
  if (opts.merge) mergeSameStyle(symbol);
  return { symbol, palette, id };
}

/**
 * 每实例色相微调：
 *   叶 / 苔 ±10° 色相、±6% 饱和、±5% 明度；
 *   花 ±10° / ±4.8% / ±4%；
 *   树干只做 1/4 幅度；石头 / 屋顶 / 水只动明度，避免灰石变彩石。
 */
export function tintStyle(palette, seed) {
  const r = rng((seed || 1) * 2654435761 + 17);
  const hueShift = (r() * 2 - 1) * 10;
  const satShift = (r() * 2 - 1) * 0.06;
  const lightShift = (r() * 2 - 1) * 0.05;
  const factor = {
    leaf: [1, 1, 1],
    flower: [1, 0.8, 0.8],
    trunk: [0.25, 0.3, 0.5],
    stone: [0.08, 0.4, 0.35],
    water: [0, 0, 0.2],
  };
  return Object.entries(palette).map(([cls, hex]) => {
    const [fh, fs, fl] = factor[TINT_GROUP.get(cls)] || [0.25, 0.3, 0.5];
    const [h, s, l] = hexToHsl(hex);
    return `--${cls}:${hslToHex(h + hueShift * fh,
      clamp01(s + satShift * fs), clamp01(l + lightShift * fl))};`;
  }).join('');
}

/** 是否有可用的花变体（灌木里的 shrub_flower_01） */
const isFlower = (variant) => /_flower_/.test(variant.file);

/**
 * 加载清单 + 全部 SVG。返回：
 *   symbols  : <symbol> 节点（渲染器插进 <defs>）
 *   families : { oak, willow, pine, shrub, rock }，每项带 id / 锚点 / 调色板 / scaleRef
 *   singles  : { bridge, santan }，单件资产
 *   landmark : 湖心亭 webp 来源与锚点
 *   scaleRef : { 家族/单件 → scale_ref }
 */
export async function loadXihuAssets(manifest = null) {
  if (!manifest) {
    const manifestRes = await fetch(`${BASE}assets.json`, { cache: 'no-store' });
    if (!manifestRes.ok) throw new Error('assets.json 加载失败');
    manifest = await manifestRes.json();
  }

  const symbols = [];
  const families = Object.fromEntries(Object.keys(FAMILY_FILES).map((k) => [k, []]));
  const singles = {};
  const scaleRef = {};
  const metaCache = {};
  const meta = (key) => (metaCache[key] ||= metaFromManifest(manifest, key));

  const fetchSvg = async (file) => {
    const res = await fetch(BASE + file, { cache: 'no-store' });
    if (!res.ok) throw new Error(`${file} 加载失败`);
    return res.text();
  };

  await Promise.all([
    ...Object.entries(FAMILY_FILES).map(async ([family, files]) => {
      const m = meta(family);
      scaleRef[family] = m.scaleRef;
      await Promise.all(files.map(async (file) => {
        // 植被/湖石每帧要用上千个 <use>，加载时做同色路径合并（见 buildSymbol）
        const { symbol, palette, id } = buildSymbol(file, await fetchSvg(file), { merge: true });
        symbols.push(symbol);
        families[family].push({ id, file, palette, family, ...m });
      }));
    }),
    ...Object.entries(SINGLE_FILES).map(async ([key, file]) => {
      const m = meta(key);
      scaleRef[key] = m.scaleRef;
      const { symbol, palette, id } = buildSymbol(file, await fetchSvg(file));
      symbols.push(symbol);
      singles[key] = { id, file, palette, single: key, ...m };
    }),
  ]);

  Object.values(families).forEach((list) => list.sort((a, b) => a.file.localeCompare(b.file)));

  const hx = meta('huxinting');
  scaleRef.huxinting = hx.scaleRef;
  const landmark = {
    webp: `${BASE}landmark_huxinting_01.webp`,
    png: `${BASE}landmark_huxinting_01.png`,
    w: hx.w, h: hx.h, ax: hx.ax, ay: hx.ay, scaleRef: hx.scaleRef,
  };

  // variants 是旧名字的别名，外部代码仍可直接用
  return { manifest, symbols, families, variants: families, singles, scaleRef, landmark, treeUnitM: TREE_UNIT_M };
}

export { isFlower };
