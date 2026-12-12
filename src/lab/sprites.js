/**
 * 程序化卡通素材库
 * ------------------------------------------------------------------
 * 每种素材返回 { body, w, h, ax, ay }：body 是 SVG 片段，ax/ay 是锚点
 * （素材坐标系里"落地"的那一点）。所有素材都把投影烘在内部并统一朝右下，
 * 明暗面统一左上受光——这是"像一座世界"而不是"一堆贴纸"的关键。
 *
 * viewBox 统一留出投影空间；ax/ay 取树/建筑底部中心。
 */
import { PALETTE } from './config.js';

const S = PALETTE.shadow;

/** 确定性伪随机，保证每次加载树位/造型一致 */
export function rng(seed) {
  let x = (seed >>> 0) || 1;
  return () => {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    return ((x >>> 0) % 100000) / 100000;
  };
}

/** 普通乔木：四层圆润树冠 + 左上高光 + 右下暗面 */
export function broadleaf(seed = 1) {
  const r = rng(seed * 7 + 11);
  const hue = r();
  const top = hue > 0.78 ? '#7FB85A' : hue > 0.32 ? '#6FA84F' : '#79B155';
  const hi = hue > 0.78 ? '#A6D47E' : '#8CC266';
  const lo = '#4E7F36';
  return {
    w: 100, h: 132, ax: 50, ay: 120,
    body: `
      <ellipse cx="59" cy="121" rx="31" ry="7.5" fill="${S}" opacity=".30"/>
      <rect x="45" y="72" width="10" height="47" rx="4" fill="#8A6347"/>
      <rect x="46.5" y="74" width="3" height="42" rx="1.5" fill="#A57C5C" opacity=".62"/>
      <circle cx="52" cy="62" r="29" fill="${lo}"/>
      <circle cx="45" cy="54" r="26" fill="${top}"/>
      <circle cx="38" cy="46" r="15.5" fill="${hi}" opacity=".88"/>
      <circle cx="69" cy="68" r="13" fill="${lo}" opacity=".72"/>
      <circle cx="29" cy="60" r="12" fill="${top}"/>
      <circle cx="71" cy="52" r="11.5" fill="${top}"/>
      <circle cx="55" cy="35" r="9" fill="${hi}" opacity=".55"/>
    `,
  };
}

/** 柳树：垂枝 + 柔软椭圆冠 */
export function willow(seed = 2) {
  const r = rng(seed * 13 + 5);
  const top = r() > 0.5 ? '#7FB85E' : '#88C268';
  const strands = [26, 36, 48, 60, 72].map((x, i) => {
    const sway = 4 + r() * 6;
    return `<path d="M${x} 52 Q${x - sway} 82 ${x - sway * 0.4} ${100 + i % 3 * 4}"
      stroke="#5C9145" stroke-width="2.4" fill="none" stroke-linecap="round"/>`;
  }).join('');
  return {
    w: 100, h: 132, ax: 50, ay: 122,
    body: `
      <ellipse cx="58" cy="122" rx="27" ry="6.5" fill="${S}" opacity=".30"/>
      <path d="M50 122 Q46 88 50 44" stroke="#8A6347" stroke-width="8" fill="none" stroke-linecap="round"/>
      <ellipse cx="50" cy="42" rx="30" ry="17" fill="#5C9145"/>
      <ellipse cx="44" cy="35" rx="24" ry="12" fill="${top}"/>
      <ellipse cx="38" cy="31" rx="12" ry="5" fill="#B0D98A" opacity=".6"/>
      ${strands}
    `,
  };
}

/** 松树：三层圆润塔形，深绿，层次阴影 */
export function pine(seed = 3) {
  const r = rng(seed * 17 + 9);
  const dark = r() > 0.5 ? '#3E7448' : '#427A55';
  const light = '#5C9C6B';
  return {
    w: 100, h: 138, ax: 50, ay: 128,
    body: `
      <ellipse cx="57" cy="128" rx="24" ry="6" fill="${S}" opacity=".3"/>
      <rect x="46" y="92" width="8" height="36" rx="3" fill="#7A5A42"/>
      <path d="M50 20 Q78 56 78 64 Q50 58 22 64 Q22 56 50 20Z" fill="${dark}"/>
      <path d="M50 20 Q70 54 70 60 Q50 55 34 60 Q34 53 50 20Z" fill="${light}" opacity=".7"/>
      <path d="M50 48 Q84 84 84 94 Q50 86 16 94 Q16 84 50 48Z" fill="${dark}"/>
      <path d="M50 48 Q74 82 74 89 Q50 82 30 89 Q30 80 50 48Z" fill="${light}" opacity=".62"/>
      <path d="M50 76 Q90 112 90 122 Q50 113 10 122 Q10 112 50 76Z" fill="${dark}"/>
      <path d="M50 76 Q76 110 76 117 Q50 110 28 117 Q28 108 50 76Z" fill="${light}" opacity=".55"/>
    `,
  };
}

/** 灌木：低矮圆团簇，无树干 */
export function shrub(seed = 4) {
  const r = rng(seed * 23 + 3);
  const a = r() > 0.5 ? '#8FBE62' : '#83B358';
  return {
    w: 80, h: 62, ax: 40, ay: 56,
    body: `
      <ellipse cx="45" cy="56" rx="24" ry="5.5" fill="${S}" opacity=".18"/>
      <circle cx="30" cy="42" r="15" fill="#689445"/>
      <circle cx="52" cy="40" r="17" fill="${a}"/>
      <circle cx="41" cy="31" r="14" fill="${a}"/>
      <circle cx="34" cy="28" r="7" fill="#B2D98A" opacity=".62"/>
      <circle cx="60" cy="46" r="9" fill="#5A873C" opacity=".6"/>
    `,
  };
}

/** 中式攒尖亭：台基 + 四柱 + 青瓦攒尖顶 + 宝顶。用于湖心亭/三潭印月。 */
export function pavilion() {
  return {
    w: 148, h: 168, ax: 74, ay: 154,
    body: `
      <ellipse cx="82" cy="156" rx="52" ry="11" fill="${S}" opacity=".22"/>
      <path d="M22 148 L126 148 L116 132 L32 132 Z" fill="#D9CBA8"/>
      <path d="M22 148 L126 148 L126 154 L22 154 Z" fill="#B9A87F"/>
      <path d="M34 132 L34 70 M60 132 L60 70 M88 132 L88 70 M114 132 L114 70"
        stroke="#B14A36" stroke-width="6" stroke-linecap="round"/>
      <rect x="34" y="92" width="80" height="5" fill="#C0563F" opacity=".8"/>
      <path d="M60 128 L88 128 L88 134 L60 134 Z" fill="#C0563F"/>
      <path d="M8 74 Q74 40 140 74 Q126 70 116 66 Q74 54 32 66 Q22 70 8 74Z" fill="#39635C"/>
      <path d="M20 72 Q74 42 128 72 Q74 60 20 72Z" fill="#4A7C74"/>
      <path d="M36 64 Q74 34 112 64 Q74 52 36 64Z" fill="#558A80"/>
      <path d="M50 34 L74 12 L98 34 Q74 26 50 34Z" fill="#4A7C74"/>
      <circle cx="74" cy="10" r="5.5" fill="#D8B25A"/>
      <path d="M40 74 Q74 58 108 74" fill="none" stroke="#2F534D" stroke-width="2" opacity=".45"/>
    `,
  };
}

/** 特色建筑：重檐楼阁（有高度），用于三潭印月制高点 */
export function pavilionTower() {
  return {
    w: 150, h: 210, ax: 75, ay: 198,
    body: `
      <ellipse cx="84" cy="200" rx="42" ry="9" fill="${S}" opacity=".22"/>
      <rect x="28" y="182" width="94" height="14" rx="3" fill="#DCCFB0"/>
      <rect x="38" y="120" width="74" height="62" fill="#EBD9B4"/>
      <rect x="38" y="120" width="10" height="62" fill="#D8C29A"/>
      <rect x="40" y="132" width="12" height="44" fill="#C0563F"/>
      <rect x="98" y="132" width="12" height="44" fill="#A8452F"/>
      <rect x="66" y="140" width="14" height="34" rx="6" fill="#9A6C4A"/>
      <path d="M20 122 Q70 96 120 122 Q116 116 108 112 Q70 100 32 112 Q24 116 20 122Z" fill="#39635C"/>
      <path d="M30 108 Q70 88 110 108 Q70 98 30 108Z" fill="#4A7C74"/>
      <rect x="46" y="66" width="54" height="46" fill="#E8D6AF"/>
      <rect x="46" y="66" width="8" height="46" fill="#D2BE93"/>
      <rect x="68" y="76" width="11" height="32" rx="5" fill="#B14A36"/>
      <path d="M26 68 Q75 46 124 68 Q118 62 110 58 Q75 46 40 58 Q32 62 26 68Z" fill="#39635C"/>
      <path d="M36 56 Q75 38 114 56 Q75 46 36 56Z" fill="#4A7C74"/>
      <path d="M75 12 L82 30 L75 44 L68 30Z" fill="#D8B25A"/>
      <rect x="73.5" y="30" width="3" height="20" fill="#C79A3E"/>
    `,
  };
}

/** 三潭石塔：香炉式小塔，立在浅水中，用于湖面点睛 */
export function stoneLantern() {
  return {
    w: 70, h: 104, ax: 35, ay: 98,
    body: `
      <ellipse cx="40" cy="99" rx="18" ry="4.5" fill="${S}" opacity=".3"/>
      <path d="M24 92 L46 92 L43 84 L27 84 Z" fill="#A9A18C"/>
      <rect x="30" y="58" width="10" height="26" fill="#C6BEA8"/>
      <circle cx="35" cy="52" r="10" fill="#D3CBB4"/>
      <circle cx="35" cy="52" r="4.5" fill="#8E8A79"/>
      <path d="M22 44 Q35 34 48 44 Q35 40 22 44Z" fill="#B9B09A"/>
      <path d="M31 30 L35 22 L39 30Z" fill="#C6BEA8"/>
    `,
  };
}

export const TREE_SPRITES = { broadleaf, willow, pine };
export const BUILDING_SPRITES = { pavilion, pavilionTower, stoneLantern };
