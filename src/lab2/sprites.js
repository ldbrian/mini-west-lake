/**
 * V0.2 素材库（全部程序化，可导出为独立 SVG）
 * ------------------------------------------------------------------
 * 统一规范（引用 config.STYLE）：
 *   · 视角：斜俯视，观察者在正南
 *   · 光照：左上前方受光 → 顶面/左上亮，右下暗
 *   · 投影：烘在素材内部，统一朝右下，透明度一致
 *   · 造型：全部圆角 / 椭圆 / 二次曲线，无尖角
 *   · 比例：树 26–40m，特色地标 62m，普通建筑 34m
 *
 * 树木变体不用"随机缩放 + 随机旋转"，而是由 shape / tone / trunk / layers
 * 参数决定冠形、层次、树干粗细与色调——同一树群共享一套参数，
 * 所以看起来属于同一个自然环境。
 */
import { PALETTE, STYLE } from './config.js';

const S = PALETTE.shadow;
const SO = STYLE.light.shadowOpacity;

/** 确定性伪随机 */
export function rng(seed) {
  let x = (seed >>> 0) || 1;
  return () => {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    return ((x >>> 0) % 100000) / 100000;
  };
}

const LEAF = [
  { top: PALETTE.leafA, hi: PALETTE.leafHi, lo: PALETTE.leafLo },
  { top: PALETTE.leafB, hi: '#B4DE8C', lo: '#55883C' },
  { top: PALETTE.leafC, hi: '#9CCB76', lo: '#446F31' },
];

/* ------------------------------------------------------------------ */
/* 植被                                                                */
/* ------------------------------------------------------------------ */

/**
 * 普通乔木：圆润多瓣树冠。
 * shape 0 圆冠 / 1 高冠 / 2 宽冠；layers 冠层数；trunk 树干粗细
 */
export function broadleaf(seed = 1, opt = {}) {
  const r = rng(seed * 7 + 11);
  const shape = opt.shape ?? Math.floor(r() * 3);
  const tone = opt.tone ?? Math.floor(r() * 3);
  const trunkW = opt.trunk ?? 7 + r() * 3.5;
  const layers = opt.layers ?? 2 + Math.floor(r() * 2);
  const c = LEAF[tone % 3];
  const [rx, ry] = [[30, 28], [25, 33], [35, 24]][shape];
  const cx = 55; const cy = 128 - trunkW - ry - 26;
  const lobes = [];
  const n = 4 + Math.floor(r() * 2);
  for (let i = 0; i < n; i += 1) {
    const a = (i / n) * Math.PI * 2 + r() * 0.6;
    const k = 0.52 + r() * 0.12;
    lobes.push([cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k, rx * (0.46 + r() * 0.1)]);
  }
  const lobeSvg = (fill, op, dx = 0, dy = 0) => lobes
    .map(([x, y, rr]) => `<circle cx="${(x + dx).toFixed(1)}" cy="${(y + dy).toFixed(1)}" r="${rr.toFixed(1)}" fill="${fill}" opacity="${op}"/>`)
    .join('');
  return {
    w: 110, h: 140, ax: 55, ay: 128,
    body: `
      <ellipse cx="${cx + 9}" cy="129" rx="${(rx * 1.05).toFixed(1)}" ry="7.5" fill="${S}" opacity="${SO}"/>
      <rect x="${(cx - trunkW / 2).toFixed(1)}" y="${(cy + ry * 0.5).toFixed(1)}" width="${trunkW.toFixed(1)}"
        height="${(128 - cy - ry * 0.5).toFixed(1)}" rx="${(trunkW / 2).toFixed(1)}" fill="${PALETTE.wood}"/>
      <rect x="${(cx - trunkW / 2 + 1.5).toFixed(1)}" y="${(cy + ry * 0.5).toFixed(1)}" width="${(trunkW * 0.3).toFixed(1)}"
        height="${(128 - cy - ry * 0.5 - 3).toFixed(1)}" rx="1.5" fill="#A9805E" opacity=".6"/>
      <ellipse cx="${cx + 3}" cy="${cy + 4}" rx="${rx}" ry="${ry}" fill="${c.lo}"/>
      ${lobeSvg(c.lo, '.75', 3, 4)}
      <ellipse cx="${cx}" cy="${cy}" rx="${rx * 0.94}" ry="${ry * 0.94}" fill="${c.top}"/>
      ${lobeSvg(c.top, '1')}
      ${layers > 2 ? `<ellipse cx="${cx - 4}" cy="${cy - 5}" rx="${(rx * 0.62).toFixed(1)}" ry="${(ry * 0.6).toFixed(1)}" fill="${c.top}"/>` : ''}
      <ellipse cx="${cx - rx * 0.3}" cy="${cy - ry * 0.32}" rx="${(rx * 0.46).toFixed(1)}" ry="${(ry * 0.42).toFixed(1)}" fill="${c.hi}" opacity=".85"/>
      <circle cx="${cx - rx * 0.42}" cy="${cy - ry * 0.44}" r="${(rx * 0.17).toFixed(1)}" fill="#D6F0B4" opacity=".55"/>
      <circle cx="${cx + rx * 0.5}" cy="${cy + ry * 0.42}" r="${(rx * 0.3).toFixed(1)}" fill="${c.lo}" opacity=".55"/>
    `,
  };
}

/** 柳树：柔软椭圆冠 + 垂枝（strands 垂枝数量，len 垂枝长度） */
export function willow(seed = 2, opt = {}) {
  const r = rng(seed * 13 + 5);
  const tone = opt.tone ?? Math.floor(r() * 2);
  const strands = opt.strands ?? 5 + Math.floor(r() * 3);
  const len = opt.len ?? 46 + r() * 16;
  const lean = opt.lean ?? (r() - 0.5) * 10;
  const top = tone ? '#86C267' : PALETTE.willow;
  const cx = 55; const cy = 52;
  let out = '';
  for (let i = 0; i < strands; i += 1) {
    const x = cx - 28 + (56 / (strands - 1)) * i;
    const sway = 4 + r() * 7;
    const l = len * (0.72 + r() * 0.4);
    out += `<path d="M${x.toFixed(1)} ${cy + 6} Q${(x - sway).toFixed(1)} ${(cy + l * 0.55).toFixed(1)} ${(x - sway * 0.35).toFixed(1)} ${(cy + l).toFixed(1)}"
      stroke="${PALETTE.willowDeep}" stroke-width="2.6" fill="none" stroke-linecap="round" opacity=".92"/>`;
    out += `<path d="M${(x + 2).toFixed(1)} ${cy + 10} Q${(x - sway + 3).toFixed(1)} ${(cy + l * 0.5).toFixed(1)} ${(x - sway * 0.3 + 2).toFixed(1)} ${(cy + l * 0.82).toFixed(1)}"
      stroke="${top}" stroke-width="1.8" fill="none" stroke-linecap="round" opacity=".75"/>`;
  }
  return {
    w: 110, h: 140, ax: 55, ay: 130,
    body: `
      <ellipse cx="${cx + 8}" cy="131" rx="30" ry="7" fill="${S}" opacity="${SO}"/>
      <path d="M${cx} 130 Q${cx - 6 + lean * 0.3} 96 ${cx + lean * 0.4} 54" stroke="${PALETTE.wood}" stroke-width="8.5"
        fill="none" stroke-linecap="round"/>
      <path d="M${cx - 2} 128 Q${cx - 7 + lean * 0.3} 96 ${cx + lean * 0.4 - 2} 58" stroke="#A9805E" stroke-width="2.6"
        fill="none" stroke-linecap="round" opacity=".6"/>
      <ellipse cx="${cx + 2}" cy="${cy + 4}" rx="33" ry="19" fill="${PALETTE.willowDeep}"/>
      <ellipse cx="${cx - 2}" cy="${cy - 2}" rx="30" ry="16" fill="${top}"/>
      <ellipse cx="${cx - 9}" cy="${cy - 7}" rx="15" ry="6.5" fill="#B6DE8E" opacity=".7"/>
      ${out}
    `,
  };
}

/** 松树：层叠圆润塔形（layers 2–3 层，slim 瘦高系数） */
export function pine(seed = 3, opt = {}) {
  const r = rng(seed * 17 + 9);
  const layers = opt.layers ?? (r() > 0.45 ? 3 : 2);
  const slim = opt.slim ?? 0.88 + r() * 0.22;
  const dark = opt.tone ? '#3B6E46' : PALETTE.pine;
  const w = 110; const h = 146; const cx = 55;
  let out = '';
  const top = 18;
  const bottom = 118;
  const stepH = (bottom - top) / layers;
  for (let i = 0; i < layers; i += 1) {
    const y0 = top + i * stepH * 0.82;
    const y1 = top + (i + 1) * stepH + 8;
    const half = (26 + i * 13) * slim;
    out += `<path d="M${cx} ${y0.toFixed(1)} Q${(cx + half).toFixed(1)} ${(y1 - 10).toFixed(1)} ${(cx + half).toFixed(1)} ${y1.toFixed(1)}
      Q${cx} ${(y1 - 8).toFixed(1)} ${(cx - half).toFixed(1)} ${y1.toFixed(1)} Q${(cx - half).toFixed(1)} ${(y1 - 10).toFixed(1)} ${cx} ${y0.toFixed(1)}Z" fill="${dark}"/>`;
    out += `<path d="M${cx} ${y0.toFixed(1)} Q${(cx + half * 0.74).toFixed(1)} ${(y1 - 12).toFixed(1)} ${(cx + half * 0.74).toFixed(1)} ${(y1 - 3).toFixed(1)}
      Q${cx} ${(y1 - 11).toFixed(1)} ${(cx - half * 0.5).toFixed(1)} ${(y1 - 3).toFixed(1)} Q${(cx - half * 0.5).toFixed(1)} ${(y1 - 12).toFixed(1)} ${cx} ${y0.toFixed(1)}Z"
      fill="${PALETTE.pineLight}" opacity=".62"/>`;
  }
  return {
    w, h, ax: cx, ay: 136,
    body: `
      <ellipse cx="${cx + 7}" cy="137" rx="26" ry="6.5" fill="${S}" opacity="${SO}"/>
      <rect x="${cx - 4.5}" y="100" width="9" height="37" rx="3.5" fill="${PALETTE.woodDark}"/>
      <rect x="${cx - 3}" y="102" width="2.6" height="33" rx="1.3" fill="#9A7658" opacity=".6"/>
      ${out}
    `,
  };
}

/** 灌木：低矮圆团簇（bloom 是否带花点） */
export function shrub(seed = 4, opt = {}) {
  const r = rng(seed * 23 + 3);
  const tone = opt.tone ?? Math.floor(r() * 2);
  const bloom = opt.bloom ?? r() > 0.72;
  const a = tone ? '#8FC064' : PALETTE.shrub;
  const dots = bloom
    ? [[26, 26], [40, 20], [52, 28], [33, 34]].map(([x, y]) =>
      `<circle cx="${x}" cy="${y}" r="2.6" fill="${PALETTE.flowerA}"/>`).join('')
    : '';
  return {
    w: 84, h: 64, ax: 42, ay: 58,
    body: `
      <ellipse cx="47" cy="58" rx="25" ry="5.5" fill="${S}" opacity="${SO * 0.8}"/>
      <circle cx="32" cy="43" r="15" fill="#679245"/>
      <circle cx="54" cy="41" r="17" fill="${a}"/>
      <circle cx="43" cy="32" r="14.5" fill="${a}"/>
      <circle cx="36" cy="28" r="7.5" fill="#B7DC8E" opacity=".68"/>
      <circle cx="61" cy="47" r="9" fill="#58833B" opacity=".55"/>
      ${dots}
    `,
  };
}

/** 花草：小型低矮点缀（远景 LOD 隐藏） */
export function flowers(seed = 5, opt = {}) {
  const r = rng(seed * 29 + 7);
  const kind = opt.kind ?? Math.floor(r() * 3);
  const color = [PALETTE.flowerA, PALETTE.flowerB, PALETTE.flowerC][kind % 3];
  let out = '';
  const n = 5 + Math.floor(r() * 3);
  for (let i = 0; i < n; i += 1) {
    const x = 10 + r() * 28;
    const y = 14 + r() * 12;
    out += `<path d="M${x.toFixed(1)} ${(y + 9).toFixed(1)} Q${(x - 1.5).toFixed(1)} ${(y + 4).toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}"
      stroke="#6E9C48" stroke-width="1.5" fill="none" stroke-linecap="round"/>`;
    out += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(2.4 + r() * 1.2).toFixed(1)}" fill="${color}"/>`;
  }
  return {
    w: 48, h: 36, ax: 24, ay: 30,
    body: `
      <ellipse cx="26" cy="31" rx="15" ry="3.4" fill="${S}" opacity="${SO * 0.6}"/>
      <ellipse cx="24" cy="29" rx="16" ry="5" fill="#7FAE52" opacity=".9"/>
      ${out}
    `,
  };
}

/** 芦苇：岸边高草（浅水边 / 岸线过渡） */
export function reed(seed = 6) {
  const r = rng(seed * 31 + 3);
  let out = '';
  for (let i = 0; i < 6; i += 1) {
    const x = 12 + i * 6 + r() * 3;
    const h = 34 + r() * 16;
    const sway = (r() - 0.5) * 8;
    out += `<path d="M${x.toFixed(1)} 58 Q${(x + sway * 0.4).toFixed(1)} ${(58 - h * 0.6).toFixed(1)} ${(x + sway).toFixed(1)} ${(58 - h).toFixed(1)}"
      stroke="#7FA556" stroke-width="2" fill="none" stroke-linecap="round"/>`;
    if (i % 2 === 0) {
      out += `<ellipse cx="${(x + sway).toFixed(1)}" cy="${(58 - h).toFixed(1)}" rx="1.8" ry="4.6" fill="#B79A62"/>`;
    }
  }
  return {
    w: 56, h: 66, ax: 28, ay: 60,
    body: `
      <ellipse cx="30" cy="60" rx="17" ry="3.6" fill="${S}" opacity="${SO * 0.6}"/>
      ${out}
    `,
  };
}

/** 岩石：圆润石块，左上亮面 + 右下暗面 */
export function rock(seed = 7, opt = {}) {
  const r = rng(seed * 37 + 5);
  const big = opt.big ? 1.25 : 1;
  const w = 70 * big; const h = 50 * big;
  const k = big;
  return {
    w, h, ax: w / 2, ay: h - 8 * k,
    body: `
      <ellipse cx="${(w / 2 + 5 * k).toFixed(1)}" cy="${(h - 7 * k).toFixed(1)}" rx="${(22 * k).toFixed(1)}" ry="${(5 * k).toFixed(1)}" fill="${S}" opacity="${SO}"/>
      <path d="M${(12 * k).toFixed(1)} ${(h - 9 * k).toFixed(1)} Q${(10 * k).toFixed(1)} ${(20 * k).toFixed(1)} ${(28 * k).toFixed(1)} ${(14 * k).toFixed(1)}
        Q${(44 * k).toFixed(1)} ${(9 * k).toFixed(1)} ${(52 * k).toFixed(1)} ${(22 * k).toFixed(1)} Q${(57 * k).toFixed(1)} ${(38 * k).toFixed(1)} ${(50 * k).toFixed(1)} ${(h - 9 * k).toFixed(1)}Z"
        fill="${PALETTE.rockDark}"/>
      <path d="M${(14 * k).toFixed(1)} ${(h - 11 * k).toFixed(1)} Q${(13 * k).toFixed(1)} ${(22 * k).toFixed(1)} ${(29 * k).toFixed(1)} ${(16 * k).toFixed(1)}
        Q${(41 * k).toFixed(1)} ${(12 * k).toFixed(1)} ${(46 * k).toFixed(1)} ${(24 * k).toFixed(1)} Q${(40 * k).toFixed(1)} ${(38 * k).toFixed(1)} ${(14 * k).toFixed(1)} ${(h - 11 * k).toFixed(1)}Z"
        fill="${PALETTE.rock}"/>
      <path d="M${(18 * k).toFixed(1)} ${(26 * k).toFixed(1)} Q${(24 * k).toFixed(1)} ${(17 * k).toFixed(1)} ${(34 * k).toFixed(1)} ${(18 * k).toFixed(1)}
        Q${(30 * k).toFixed(1)} ${(26 * k).toFixed(1)} ${(18 * k).toFixed(1)} ${(26 * k).toFixed(1)}Z" fill="${PALETTE.rockLight}"/>
      ${r() > 0.5 ? `<circle cx="${(40 * k).toFixed(1)}" cy="${(34 * k).toFixed(1)}" r="${(3 * k).toFixed(1)}" fill="${PALETTE.rockDark}" opacity=".5"/>` : ''}
    `,
  };
}

/* ------------------------------------------------------------------ */
/* 建筑                                                                */
/* ------------------------------------------------------------------ */

/** 中式屋顶：凹曲屋面 + 翘角。返回 path d */
function roofD(x0, x1, yTip, yBottom, yTop) {
  const mid = (x0 + x1) / 2;
  return `M${x0} ${yTip}
    Q${(x0 + mid) / 2} ${yBottom + 5} ${mid} ${yBottom}
    Q${(x1 + mid) / 2} ${yBottom + 5} ${x1} ${yTip}
    Q${(x1 * 0.62 + mid * 0.38).toFixed(1)} ${yTop + 16} ${mid} ${yTop}
    Q${(x0 * 0.62 + mid * 0.38).toFixed(1)} ${yTop + 16} ${x0} ${yTip}Z`;
}

/** 屋面亮层（受光面，偏左上） */
function roofLitD(x0, x1, yTip, yBottom, yTop) {
  const mid = (x0 + x1) / 2;
  const ix0 = x0 + (mid - x0) * 0.16; const ix1 = x1 - (x1 - mid) * 0.3;
  return `M${ix0.toFixed(1)} ${(yTip + 2).toFixed(1)}
    Q${((ix0 + mid) / 2).toFixed(1)} ${(yBottom + 1).toFixed(1)} ${mid.toFixed(1)} ${(yBottom - 3).toFixed(1)}
    Q${((ix1 + mid) / 2).toFixed(1)} ${(yBottom + 1).toFixed(1)} ${ix1.toFixed(1)} ${(yTip + 3).toFixed(1)}
    Q${(ix1 * 0.6 + mid * 0.4).toFixed(1)} ${(yTop + 14).toFixed(1)} ${mid.toFixed(1)} ${(yTop + 3).toFixed(1)}
    Q${(ix0 * 0.6 + mid * 0.4).toFixed(1)} ${(yTop + 14).toFixed(1)} ${ix0.toFixed(1)} ${(yTip + 2).toFixed(1)}Z`;
}

/**
 * 特色地标：湖心亭（重檐攒尖 + 翘角 + 台基 + 栏杆 + 宝顶 + 匾额）
 * 这是本轮重点打磨的视觉识别中心，视觉权重明显高于普通树木与普通建筑。
 */
export function huxinPavilion() {
  const w = 236; const h = 276; const ax = 118; const ay = 246;
  const mid = ax;
  return {
    w, h, ax, ay,
    body: `
      <!-- 投影 -->
      <ellipse cx="${mid + 16}" cy="${ay + 4}" rx="92" ry="17" fill="${S}" opacity="${SO}"/>
      <!-- 台基：两级石台，上亮下暗 -->
      <path d="M${mid - 94} ${ay - 4} L${mid + 94} ${ay - 4} L${mid + 86} ${ay - 22} L${mid - 86} ${ay - 22}Z" fill="${PALETTE.stoneDark}"/>
      <path d="M${mid - 94} ${ay - 4} L${mid + 94} ${ay - 4} L${mid + 94} ${ay + 4} L${mid - 94} ${ay + 4}Z" fill="#9E9274"/>
      <path d="M${mid - 86} ${ay - 22} L${mid + 86} ${ay - 22} L${mid + 80} ${ay - 36} L${mid - 80} ${ay - 36}Z" fill="${PALETTE.stone}"/>
      <path d="M${mid - 86} ${ay - 22} L${mid + 86} ${ay - 22} L${mid + 86} ${ay - 17} L${mid - 86} ${ay - 17}Z" fill="${PALETTE.stoneDark}"/>
      <!-- 台阶 -->
      <path d="M${mid - 22} ${ay + 4} L${mid + 22} ${ay + 4} L${mid + 18} ${ay - 22} L${mid - 18} ${ay - 22}Z" fill="${PALETTE.paving}"/>
      <path d="M${mid - 22} ${ay + 4} L${mid + 22} ${ay + 4} L${mid + 22} ${ay + 8} L${mid - 22} ${ay + 8}Z" fill="${PALETTE.pavingDark}"/>
      <path d="M${mid - 20} ${ay - 4} L${mid + 20} ${ay - 4} M${mid - 19} ${ay - 12} L${mid + 19} ${ay - 12}"
        stroke="${PALETTE.pavingDark}" stroke-width="1.6" fill="none"/>
      <!-- 栏杆 -->
      <rect x="${mid - 78}" y="${ay - 48}" width="156" height="12" rx="3" fill="${PALETTE.columnDark}"/>
      <rect x="${mid - 78}" y="${ay - 50}" width="156" height="4" rx="2" fill="${PALETTE.column}"/>
      ${[-72, -50, -28, 28, 50, 72].map((dx) =>
    `<rect x="${mid + dx - 3}" y="${ay - 56}" width="6" height="20" rx="2.5" fill="${PALETTE.column}"/>`).join('')}
      <!-- 后柱（暗） -->
      <rect x="${mid - 52}" y="${ay - 118}" width="9" height="72" rx="4" fill="${PALETTE.columnDark}"/>
      <rect x="${mid + 43}" y="${ay - 118}" width="9" height="72" rx="4" fill="${PALETTE.columnDark}"/>
      <!-- 亭心墙与门窗 -->
      <rect x="${mid - 40}" y="${ay - 112}" width="80" height="66" rx="4" fill="${PALETTE.wallShade}"/>
      <rect x="${mid - 34}" y="${ay - 104}" width="68" height="58" rx="4" fill="${PALETTE.wall}"/>
      <rect x="${mid - 11}" y="${ay - 92}" width="22" height="46" rx="9" fill="${PALETTE.woodDark}"/>
      <rect x="${mid - 8}" y="${ay - 88}" width="16" height="40" rx="7" fill="#4E382A" opacity=".55"/>
      <!-- 前柱（亮） -->
      <rect x="${mid - 68}" y="${ay - 122}" width="11" height="76" rx="5" fill="${PALETTE.column}"/>
      <rect x="${mid - 66}" y="${ay - 120}" width="3.4" height="72" rx="1.7" fill="#D9735F" opacity=".65"/>
      <rect x="${mid + 57}" y="${ay - 122}" width="11" height="76" rx="5" fill="${PALETTE.column}"/>
      <rect x="${mid + 59}" y="${ay - 120}" width="3.4" height="72" rx="1.7" fill="#D9735F" opacity=".5"/>
      <!-- 额枋 -->
      <rect x="${mid - 74}" y="${ay - 130}" width="148" height="10" rx="3" fill="${PALETTE.columnDark}"/>
      <rect x="${mid - 74}" y="${ay - 132}" width="148" height="5" rx="2.5" fill="#3F7A6E"/>
      <!-- 下檐 -->
      <path d="${roofD(mid - 112, mid + 112, ay - 146, ay - 122, ay - 176)}" fill="${PALETTE.roofDark}"/>
      <path d="${roofLitD(mid - 112, mid + 112, ay - 146, ay - 122, ay - 176)}" fill="${PALETTE.roofMid}"/>
      <path d="M${mid - 104} ${ay - 140} Q${mid} ${ay - 118} ${mid + 104} ${ay - 140}"
        fill="none" stroke="${PALETTE.roofRidge}" stroke-width="2.4" opacity=".5"/>
      <!-- 上层墙身 -->
      <rect x="${mid - 40}" y="${ay - 200}" width="80" height="30" rx="4" fill="${PALETTE.wallShade}"/>
      <rect x="${mid - 35}" y="${ay - 196}" width="70" height="24" rx="4" fill="${PALETTE.wall}"/>
      <rect x="${mid - 24}" y="${ay - 190}" width="14" height="16" rx="4" fill="${PALETTE.woodDark}" opacity=".75"/>
      <rect x="${mid + 10}" y="${ay - 190}" width="14" height="16" rx="4" fill="${PALETTE.woodDark}" opacity=".75"/>
      <!-- 匾额 -->
      <rect x="${mid - 13}" y="${ay - 196}" width="26" height="12" rx="2.5" fill="#2F5E8C"/>
      <rect x="${mid - 10}" y="${ay - 193}" width="20" height="6" rx="1.5" fill="${PALETTE.gold}"/>
      <!-- 上檐 -->
      <path d="${roofD(mid - 84, mid + 84, ay - 206, ay - 188, ay - 232)}" fill="${PALETTE.roofDark}"/>
      <path d="${roofLitD(mid - 84, mid + 84, ay - 206, ay - 188, ay - 232)}" fill="${PALETTE.roofMid}"/>
      <path d="M${mid - 76} ${ay - 201} Q${mid} ${ay - 184} ${mid + 76} ${ay - 201}"
        fill="none" stroke="${PALETTE.roofRidge}" stroke-width="2" opacity=".5"/>
      <!-- 宝顶 -->
      <rect x="${mid - 4}" y="${ay - 246}" width="8" height="18" rx="3" fill="${PALETTE.goldDark}"/>
      <circle cx="${mid}" cy="${ay - 248}" r="9" fill="${PALETTE.gold}"/>
      <circle cx="${mid - 3}" cy="${ay - 251}" r="3.4" fill="#F3DC9C" opacity=".8"/>
      <path d="M${mid - 5} ${ay - 256} L${mid} ${ay - 268} L${mid + 5} ${ay - 256}Z" fill="${PALETTE.gold}"/>
    `,
  };
}

/** 普通亭：单檐攒尖（对照用，细节明显少于地标） */
export function pavilion() {
  const w = 150; const h = 168; const ax = 75; const ay = 152;
  const mid = ax;
  return {
    w, h, ax, ay,
    body: `
      <ellipse cx="${mid + 10}" cy="${ay + 3}" rx="54" ry="11" fill="${S}" opacity="${SO}"/>
      <path d="M${mid - 54} ${ay - 2} L${mid + 54} ${ay - 2} L${mid + 47} ${ay - 18} L${mid - 47} ${ay - 18}Z" fill="${PALETTE.stone}"/>
      <path d="M${mid - 54} ${ay - 2} L${mid + 54} ${ay - 2} L${mid + 54} ${ay + 4} L${mid - 54} ${ay + 4}Z" fill="${PALETTE.stoneDark}"/>
      <rect x="${mid - 40}" y="${ay - 80}" width="8" height="62" rx="4" fill="${PALETTE.columnDark}"/>
      <rect x="${mid + 32}" y="${ay - 80}" width="8" height="62" rx="4" fill="${PALETTE.columnDark}"/>
      <rect x="${mid - 50}" y="${ay - 84}" width="10" height="66" rx="5" fill="${PALETTE.column}"/>
      <rect x="${mid + 40}" y="${ay - 84}" width="10" height="66" rx="5" fill="${PALETTE.column}"/>
      <rect x="${mid - 52}" y="${ay - 92}" width="104" height="8" rx="3" fill="${PALETTE.columnDark}"/>
      <path d="${roofD(mid - 72, mid + 72, ay - 104, ay - 86, ay - 128)}" fill="${PALETTE.roofDark}"/>
      <path d="${roofLitD(mid - 72, mid + 72, ay - 104, ay - 86, ay - 128)}" fill="${PALETTE.roofMid}"/>
      <circle cx="${mid}" cy="${ay - 133}" r="6" fill="${PALETTE.gold}"/>
    `,
  };
}

/** 普通建筑（对照）：硬山顶小房，验证"特色地标 vs 普通建筑"的层级差异 */
export function ordinaryHouse() {
  const w = 132; const h = 108; const ax = 66; const ay = 96;
  const mid = ax;
  return {
    w, h, ax, ay,
    body: `
      <ellipse cx="${mid + 9}" cy="${ay + 2}" rx="48" ry="9" fill="${S}" opacity="${SO}"/>
      <rect x="${mid - 44}" y="${ay - 46}" width="88" height="46" rx="4" fill="${PALETTE.wall}"/>
      <rect x="${mid - 44}" y="${ay - 46}" width="12" height="46" rx="3" fill="${PALETTE.wallShade}"/>
      <rect x="${mid - 10}" y="${ay - 32}" width="20" height="32" rx="4" fill="${PALETTE.woodDark}"/>
      <rect x="${mid + 20}" y="${ay - 32}" width="14" height="14" rx="3" fill="#9FB7B5"/>
      <path d="M${mid - 56} ${ay - 44} Q${mid} ${ay - 74} ${mid + 56} ${ay - 44} Q${mid} ${ay - 54} ${mid - 56} ${ay - 44}Z" fill="${PALETTE.roofDark}"/>
      <path d="M${mid - 48} ${ay - 46} Q${mid - 4} ${ay - 70} ${mid + 30} ${ay - 50} Q${mid - 6} ${ay - 56} ${mid - 48} ${ay - 46}Z" fill="${PALETTE.roofMid}"/>
    `,
  };
}

/** 楼阁：两层小楼（小瀛洲制高点，特色但次于地标） */
export function tower() {
  const w = 152; const h = 214; const ax = 76; const ay = 200;
  const mid = ax;
  return {
    w, h, ax, ay,
    body: `
      <ellipse cx="${mid + 11}" cy="${ay + 3}" rx="50" ry="10" fill="${S}" opacity="${SO}"/>
      <path d="M${mid - 52} ${ay - 2} L${mid + 52} ${ay - 2} L${mid + 46} ${ay - 16} L${mid - 46} ${ay - 16}Z" fill="${PALETTE.stone}"/>
      <path d="M${mid - 52} ${ay - 2} L${mid + 52} ${ay - 2} L${mid + 52} ${ay + 4} L${mid - 52} ${ay + 4}Z" fill="${PALETTE.stoneDark}"/>
      <rect x="${mid - 38}" y="${ay - 82}" width="76" height="66" rx="4" fill="${PALETTE.wall}"/>
      <rect x="${mid - 38}" y="${ay - 82}" width="11" height="66" rx="3" fill="${PALETTE.wallShade}"/>
      <rect x="${mid - 30}" y="${ay - 70}" width="13" height="46" rx="4" fill="${PALETTE.column}"/>
      <rect x="${mid + 17}" y="${ay - 70}" width="13" height="46" rx="4" fill="${PALETTE.columnDark}"/>
      <rect x="${mid - 8}" y="${ay - 62}" width="16" height="44" rx="7" fill="${PALETTE.wood}"/>
      <path d="${roofD(mid - 62, mid + 62, ay - 96, ay - 78, ay - 110)}" fill="${PALETTE.roofDark}"/>
      <path d="${roofLitD(mid - 62, mid + 62, ay - 96, ay - 78, ay - 110)}" fill="${PALETTE.roofMid}"/>
      <rect x="${mid - 28}" y="${ay - 146}" width="56" height="40" rx="4" fill="${PALETTE.wall}"/>
      <rect x="${mid - 28}" y="${ay - 146}" width="9" height="40" rx="3" fill="${PALETTE.wallShade}"/>
      <rect x="${mid - 7}" y="${ay - 136}" width="14" height="26" rx="5" fill="${PALETTE.column}"/>
      <path d="${roofD(mid - 50, mid + 50, ay - 156, ay - 142, ay - 178)}" fill="${PALETTE.roofDark}"/>
      <path d="${roofLitD(mid - 50, mid + 50, ay - 156, ay - 142, ay - 178)}" fill="${PALETTE.roofMid}"/>
      <circle cx="${mid}" cy="${ay - 184}" r="6.5" fill="${PALETTE.gold}"/>
    `,
  };
}

/** 三潭石塔：香炉式小塔，立在浅水中 */
export function stoneLantern() {
  const w = 72; const h = 108; const ax = 36; const ay = 100;
  const mid = ax;
  return {
    w, h, ax, ay,
    body: `
      <ellipse cx="${mid + 5}" cy="${ay + 1}" rx="19" ry="4.6" fill="${S}" opacity="${SO}"/>
      <path d="M${mid - 12} ${ay - 6} L${mid + 12} ${ay - 6} L${mid + 9} ${ay - 15} L${mid - 9} ${ay - 15}Z" fill="#A39B86"/>
      <rect x="${mid - 5}" y="${ay - 42}" width="10" height="28" rx="3" fill="#C8C0AA"/>
      <rect x="${mid - 5}" y="${ay - 42}" width="3.2" height="28" rx="1.6" fill="#DCD5C0" opacity=".7"/>
      <circle cx="${mid}" cy="${ay - 49}" r="10.5" fill="#D5CDB6"/>
      <circle cx="${mid - 3}" cy="${ay - 52}" r="3.4" fill="#E6E0CC" opacity=".75"/>
      <circle cx="${mid}" cy="${ay - 49}" r="4.6" fill="#8B8776"/>
      <path d="M${mid - 14} ${ay - 57} Q${mid} ${ay - 68} ${mid + 14} ${ay - 57} Q${mid} ${ay - 61} ${mid - 14} ${ay - 57}Z" fill="#B7AE98"/>
      <path d="M${mid - 4} ${ay - 71} L${mid} ${ay - 80} L${mid + 4} ${ay - 71}Z" fill="#C8C0AA"/>
    `,
  };
}

/** 乌篷小船：比例参照，不抢视觉 */
export function boat() {
  const w = 96; const h = 46; const ax = 48; const ay = 32;
  return {
    w, h, ax, ay,
    body: `
      <ellipse cx="52" cy="35" rx="38" ry="6" fill="${S}" opacity="${SO * 0.8}"/>
      <path d="M8 26 Q14 38 48 38 Q82 38 88 26 Q70 30 48 30 Q26 30 8 26Z" fill="${PALETTE.woodDark}"/>
      <path d="M10 26 Q26 30 48 30 Q70 30 86 26 Q70 23 48 23 Q26 23 10 26Z" fill="${PALETTE.wood}"/>
      <path d="M30 24 Q32 8 48 8 Q64 8 66 24 Q48 27 30 24Z" fill="#5B6E68"/>
      <path d="M33 23 Q35 11 48 11 Q54 11 57 15 Q46 14 33 23Z" fill="#7A8E86" opacity=".8"/>
      <path d="M30 24 Q48 27 66 24" fill="none" stroke="#3F4F4A" stroke-width="1.6" opacity=".6"/>
    `,
  };
}

/** 岸边石阶：从岸顶下到水面的几级台阶 */
export function steps() {
  const w = 62; const h = 40; const ax = 31; const ay = 12;
  return {
    w, h, ax, ay,
    body: `
      <path d="M6 8 L56 8 L60 34 L2 34Z" fill="${PALETTE.pavingDark}"/>
      <path d="M8 8 L54 8 L55 14 L7 14Z" fill="${PALETTE.paving}"/>
      <path d="M7 17 L55 17 L56 22 L6 22Z" fill="${PALETTE.paving}"/>
      <path d="M6 25 L56 25 L57 30 L5 30Z" fill="${PALETTE.paving}"/>
      <path d="M6 8 L56 8" stroke="${PALETTE.stoneDark}" stroke-width="1.4" opacity=".6"/>
    `,
  };
}

export const TREE_SPRITES = { broadleaf, willow, pine };
export const BUILDING_SPRITES = { huxinPavilion, pavilion, tower, ordinaryHouse, stoneLantern };
export const PROP_SPRITES = { shrub, flowers, reed, rock, boat, steps };
