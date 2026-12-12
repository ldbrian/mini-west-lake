/**
 * 断桥样板 · 纸上湖山（第二版）
 * ------------------------------------------------------------------
 * 程序化生成一小块高完成度矢量场景，验证艺术方向。
 * 组件定义放在 <defs>，场景里多次 <use> 实例化 —— 与正式框架的
 * 元素注册表思路一致。四季昼夜天气只改 body 上的 data-* 属性。
 */

let seed = 12010;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
const n = (v) => Number(v.toFixed(1));
const quad = (a, b, c, t) => (1 - t) ** 2 * a + 2 * (1 - t) * t * b + t ** 2 * c;

const defs = [];
const scene = [];

/* ---------------- 可复用组件定义 ---------------- */

// 垂柳：弯曲主干 + 蓬松不规则树冠 + 柔软下垂枝条（带叶片）
const willowBranches = [];
for (let i = 0; i < 19; i += 1) {
  const bx = -36 + i * 4.1;
  const len = 46 + rand() * 34;
  const sway = (i - 9) * 2.1 + (rand() - 0.5) * 7;
  const ex = bx + sway * 1.35;
  const ey = -82 + len;
  willowBranches.push(`<path d="M${n(bx)} -82 Q${n(bx + sway * 0.65)} -44 ${n(ex)} ${n(ey)}"/>`);
  for (let k = 1; k <= 3; k += 1) {
    const t = k / 4;
    const lx = quad(bx, bx + sway * 0.65, ex, t);
    const ly = quad(-82, -44, ey, t);
    const rot = n(sway * 1.4 + (rand() - 0.5) * 30);
    willowBranches.push(
      `<ellipse cx="${n(lx)}" cy="${n(ly)}" rx="1.9" ry="5.2" fill="var(--leaf-light)" stroke="none" opacity=".82" transform="rotate(${rot} ${n(lx)} ${n(ly)})"/>`,
    );
  }
}
const willowCrown = [];
for (let i = 0; i < 11; i += 1) {
  const cx = -32 + i * 6.4 + (rand() - 0.5) * 6;
  const cy = -90 + (rand() - 0.5) * 13;
  const rx = 11 + rand() * 9;
  const ry = 7 + rand() * 5;
  const fill = i % 3 === 0 ? 'var(--leaf-light)' : i % 3 === 1 ? 'var(--leaf)' : 'var(--leaf-dark)';
  willowCrown.push(`<ellipse cx="${n(cx)}" cy="${n(cy)}" rx="${n(rx)}" ry="${n(ry)}" fill="${fill}" opacity=".92"/>`);
}
defs.push(`
<g id="willow">
  <ellipse cx="0" cy="2" rx="22" ry="4" fill="var(--shadow)" opacity=".2"/>
  <path d="M-3 0 Q-9 -26 -3 -50 Q2 -70 -5 -88" fill="none" stroke="var(--bark)" stroke-width="4.8" stroke-linecap="round"/>
  <path d="M-3 -44 Q-17 -58 -30 -63 M-2 -56 Q15 -68 28 -71" fill="none" stroke="var(--bark)" stroke-width="2.6" stroke-linecap="round"/>
  ${willowCrown.join('')}
  <g fill="none" stroke="var(--willow)" stroke-width="1.15" stroke-linecap="round" opacity=".92">
    ${willowBranches.filter((s) => s.startsWith('<path')).join('')}
  </g>
  ${willowBranches.filter((s) => s.startsWith('<ellipse')).join('')}
</g>`);

// 前景框景柳枝：从画面上方垂下，制造纵深
const frond = [];
for (let i = 0; i < 7; i += 1) {
  const sx = 8 + i * 24;
  const len = 150 + rand() * 180;
  const sway = (i - 3) * 17 + (rand() - 0.5) * 24;
  frond.push(`<path d="M${n(sx)} 0 Q${n(sx + sway * 0.4)} ${n(len * 0.45)} ${n(sx + sway)} ${n(len)}"/>`);
  for (let k = 1; k <= 8; k += 1) {
    const t = k / 9;
    const lx = quad(sx, sx + sway * 0.4, sx + sway, t);
    const ly = quad(0, len * 0.45, len, t);
    frond.push(`<ellipse cx="${n(lx)}" cy="${n(ly)}" rx="3.2" ry="9" fill="var(--leaf)" stroke="none" opacity=".82" transform="rotate(${n(sway * 0.6)} ${n(lx)} ${n(ly)})"/>`);
  }
}
defs.push(`
<g id="frond" opacity=".85">
  <g fill="none" stroke="var(--willow)" stroke-width="2" stroke-linecap="round">${frond.filter((s) => s.startsWith('<path')).join('')}</g>
  ${frond.filter((s) => s.startsWith('<ellipse')).join('')}
</g>`);

// 画舫：船身 + 舱室 + 翘檐 + 旗幡
defs.push(`
<g id="boat">
  <path d="M-62 -2 Q0 20 62 -2 L48 14 Q0 30 -48 14 Z" fill="var(--wood)"/>
  <path d="M-62 -2 Q0 20 62 -2" fill="none" stroke="var(--ink)" stroke-width="1.2" opacity=".7"/>
  <path d="M-36 -4 L36 -4 L29 -32 L-29 -32 Z" fill="var(--wall)"/>
  <path d="M-36 -4 L36 -4 L29 -32 L-29 -32 Z" fill="none" stroke="var(--wood)" stroke-width="1.6"/>
  <path d="M-43 -32 L43 -32 L31 -43 Q0 -48 -31 -43 Z" fill="var(--roof)"/>
  <path d="M-43 -32 Q-47 -37 -50 -38 M43 -32 Q47 -37 50 -38" fill="none" stroke="var(--roof)" stroke-width="2.4" stroke-linecap="round"/>
  <rect x="-24" y="-27" width="12" height="13" fill="var(--water-line)" opacity=".8"/>
  <rect x="-6" y="-27" width="12" height="13" fill="var(--water-line)" opacity=".8"/>
  <rect x="12" y="-27" width="12" height="13" fill="var(--water-line)" opacity=".8"/>
  <path d="M0 -43 L0 -76" stroke="var(--ink)" stroke-width="1.8"/>
  <path d="M0 -74 Q22 -64 17 -48 L0 -48 Z" fill="var(--gold)" opacity=".92"/>
  <path d="M-70 24 Q0 36 70 24" fill="none" stroke="var(--water-line)" stroke-width="1.8" opacity=".5"/>
</g>`);

// 湖石：带孔窍与皴纹
defs.push(`
<g id="rock">
  <ellipse cx="0" cy="2" rx="21" ry="4" fill="var(--shadow)" opacity=".2"/>
  <path d="M-19 0 Q-28 -17 -15 -29 Q-23 -42 -9 -52 Q1 -60 11 -47 Q23 -40 15 -27 Q25 -15 16 -2 Z" fill="var(--stone-dark)"/>
  <path d="M-11 -7 Q-5 -27 4 -44 M6 -9 Q12 -21 10 -35 M-15 -20 Q-8 -24 -3 -20" fill="none" stroke="var(--stone)" stroke-width="1.8" opacity=".6"/>
  <ellipse cx="2" cy="-30" rx="3.2" ry="5" fill="var(--water)" opacity=".4"/>
</g>
<g id="reed" stroke="var(--willow)" stroke-width="1.1" fill="none" stroke-linecap="round">
  <path d="M0 0 Q-5 -24 -11 -43 M4 0 Q7 -28 3 -49 M8 0 Q15 -22 21 -38 M-2 0 Q-12 -18 -18 -30"/>
  <g fill="var(--leaf-dark)" stroke="none" opacity=".78">
    <ellipse cx="-11" cy="-45" rx="2.6" ry="7.5" transform="rotate(-12 -11 -45)"/>
    <ellipse cx="3" cy="-51" rx="2.6" ry="8" transform="rotate(5 3 -51)"/>
    <ellipse cx="21" cy="-40" rx="2.4" ry="6" transform="rotate(16 21 -40)"/>
    <ellipse cx="-18" cy="-32" rx="2.2" ry="5.5" transform="rotate(-22 -18 -32)"/>
  </g>
</g>`);

document.getElementById('sceneDefs').insertAdjacentHTML('beforeend', defs.join(''));

/* ---------------- 场景构图 ---------------- */

// 纸底与晨光
scene.push(`<rect x="0" y="0" width="1200" height="800" fill="url(#skyGrad)"/>`);
scene.push(`<rect x="0" y="0" width="1200" height="800" fill="url(#glowGrad)"/>`);

/** 山脊生成器：远山概括、近山带皴法 */
function ridge(baseY, amp, phase, xEnd, freq = 0.009, slope = 0) {
  const pts = [];
  for (let x = -40; x <= xEnd; x += 8) {
    const y = baseY + ((x + 40) / (xEnd + 40)) * slope
      - (Math.sin(x * freq + phase) * 0.5 + 0.5) * amp
      - Math.sin(x * freq * 2.4 + phase) * amp * 0.16
      - Math.sin(x * freq * 5.1 + phase * 1.7) * amp * 0.05;
    pts.push([x, n(y)]);
  }
  const line = `M -40 ${pts[0][1]} ${pts.map((p) => `L ${p[0]} ${p[1]}`).join(' ')}`;
  return {
    fill: `${line} L ${xEnd} 540 L -40 540 Z`,
    line,
    at: (x) => {
      const i = Math.min(pts.length - 1, Math.max(0, Math.round((x + 40) / 8)));
      return pts[i][1];
    },
  };
}

// 山脊延伸到画面外并向右缓降，避免右侧出现被切断的垂直边
const far = ridge(310, 78, 0.4, 1240, 0.0065, 60);
const mid = ridge(262, 82, 1.9, 1240, 0.0095, 100);
const near = ridge(222, 58, 2.7, 1240, 0.0135, 148);

// 远山：淡墨没骨，层层后退
scene.push(`<path d="${far.fill}" fill="var(--hill-far)" opacity=".55"/>`);
scene.push(`<path d="${far.line}" fill="none" stroke="var(--hill-far)" stroke-width="1.4" opacity=".7"/>`);
scene.push(`<path d="${mid.fill}" fill="var(--hill-near)" opacity=".74"/>`);
scene.push(`<path d="${mid.line}" fill="none" stroke="var(--hill-line)" stroke-width="1.2" opacity=".55"/>`);
scene.push(`<path d="${near.fill}" fill="var(--hill-near)"/>`);
scene.push(`<path d="${near.line}" fill="none" stroke="var(--hill-line)" stroke-width="1.6" opacity=".8"/>`);

// 皴法：沿山坡的短笔触，取代大色块
const texture = [];
for (let i = 0; i < 190; i += 1) {
  const x = -20 + rand() * 900;
  if (x > 880) continue;
  const y = near.at(x);
  const h = 14 + rand() * 46;
  const lean = (rand() - 0.5) * 13;
  texture.push(`<path d="M${n(x)} ${n(y + h)} Q${n(x + lean)} ${n(y + h * 0.5)} ${n(x + lean * 1.4)} ${n(y + 5)}" fill="none" stroke="var(--hill-line)" stroke-width="${(0.5 + rand() * 0.7).toFixed(1)}" opacity="${(0.08 + rand() * 0.18).toFixed(2)}"/>`);
}
scene.push(texture.join(''));

// 山脊等高线：暗示体积而非平涂
[0.28, 0.55, 0.82].forEach((k, i) => {
  const line = ridge(222 + k * 38, 58 * (1 - k * 0.4), 2.7 + i * 0.18, 880, 0.0135, 140);
  scene.push(`<path d="${line.line}" fill="none" stroke="var(--hill-line)" stroke-width=".9" opacity=".2"/>`);
});

// 山顶树簇：密集小笔点，取代单个松树图标
const treeDots = [];
for (let i = 0; i < 170; i += 1) {
  const x = 8 + rand() * 860;
  if (x > 860) continue;
  const y = near.at(x) + 2 + rand() * 16;
  const h = 7 + rand() * 9;
  treeDots.push(`<path d="M${n(x)} ${n(y)} l${n(-h * 0.5)} ${n(h * 0.75)} l${n(h * 0.25)} 0 l${n(-h * 0.55)} ${n(h * 0.6)} l${n(h * 1.6)} 0 l${n(-h * 0.55)} ${n(-h * 0.6)} l${n(h * 0.25)} 0 Z" fill="var(--leaf-dark)" opacity="${(0.45 + rand() * 0.35).toFixed(2)}"/>`);
}
scene.push(treeDots.join(''));

// 山脚雾气：让山与湖之间有留白
scene.push(`<rect x="0" y="300" width="1240" height="160" fill="url(#mistGrad)" opacity=".78"/>`);

// 保俶塔：立于宝石山顶，带翘檐、窗洞、相轮
const pagodaX = 306;
const pagodaBase = near.at(pagodaX) - 2;
const tower = [];
tower.push(`<path d="M${pagodaX - 22} ${n(pagodaBase)} L${pagodaX + 22} ${n(pagodaBase)} L${pagodaX + 16} ${n(pagodaBase - 9)} L${pagodaX - 16} ${n(pagodaBase - 9)} Z" fill="var(--stone-dark)"/>`);
for (let i = 0; i < 7; i += 1) {
  const y = pagodaBase - 13 - i * 14.5;
  const w = 18 - i * 1.6;
  const left = n(pagodaX - w / 2);
  const right = n(pagodaX + w / 2);
  tower.push(`<rect x="${left}" y="${n(y - 11)}" width="${n(w)}" height="12" fill="var(--wall)"/>`);
  tower.push(`<path d="M${left} ${n(y - 11)} L${right} ${n(y - 11)} L${n(pagodaX + w / 2 + 7)} ${n(y - 17)} Q${n(pagodaX + w / 2 + 3)} ${n(y - 14)} ${n(pagodaX + w / 2)} ${n(y - 16)} L${n(pagodaX - w / 2)} ${n(y - 16)} Q${n(pagodaX - w / 2 - 3)} ${n(y - 14)} ${n(pagodaX - w / 2 - 7)} ${n(y - 17)} Z" fill="var(--roof)"/>`);
  tower.push(`<rect x="${n(pagodaX - 2)}" y="${n(y - 8)}" width="4" height="6" rx="1" fill="var(--ink-soft)" opacity=".6"/>`);
}
const spireY = pagodaBase - 114;
tower.push(`<path d="M${pagodaX} ${n(spireY + 8)} L${pagodaX} ${n(spireY - 26)}" stroke="var(--ink)" stroke-width="1.8"/>`);
[0, 6, 12, 18].forEach((d) => {
  tower.push(`<circle cx="${pagodaX}" cy="${n(spireY - d)}" r="${(3.4 - d * 0.09).toFixed(1)}" fill="none" stroke="var(--gold)" stroke-width="1.3"/>`);
});
tower.push(`<circle cx="${pagodaX}" cy="${n(spireY - 27)}" r="3" fill="var(--gold)"/>`);
scene.push(tower.join(''));

// 湖面：岸线用曲线，避免山脚被切成直线
const shoreline = 'M0 452 Q140 436 300 444 T620 440 T940 447 T1200 442';
scene.push(`<path d="${shoreline} L1200 800 L0 800 Z" fill="url(#waterGrad)"/>`);
scene.push(`<path d="${shoreline}" fill="none" stroke="var(--water-line)" stroke-width="1.4" opacity=".5"/>`);
scene.push(`<path d="M0 470 Q300 458 600 466 T1200 462 L1200 800 L0 800 Z" fill="var(--water)" opacity=".16"/>`);

// 塔影与山影：淡墨倒影，让水面不空
scene.push(`<g mask="url(#reflectionMask)"><g transform="translate(0 890) scale(1 -0.42)" opacity=".2" filter="url(#softBlur)">
  <path d="${near.fill}" fill="var(--hill-near)"/>
</g></g>`);
scene.push(`<g mask="url(#reflectionMask)"><g transform="translate(0 892) scale(1 -0.42)" opacity=".22" filter="url(#softBlur)">${tower.join('')}</g></g>`);

// 水波纹：近疏远密，长短交替，形成透视
for (let i = 0; i < 120; i += 1) {
  const x = rand() * 1260 - 30;
  const depth = rand();
  const y = 458 + depth * 330;
  const len = (9 + rand() * 20) * (0.6 + depth * 0.9);
  const opacity = (0.09 + rand() * 0.22).toFixed(2);
  scene.push(`<path d="M${n(x)} ${n(y)} q${n(len / 2)} -${(1.5 + depth * 2).toFixed(1)} ${n(len)} 0" fill="none" stroke="var(--water-line)" stroke-width="${(0.7 + depth * 0.6).toFixed(1)}" opacity="${opacity}"/>`);
}

// 白堤：石板路向画面右侧延伸，带路缘与石板缝
scene.push(`<path d="M690 450 Q920 426 1200 408" fill="none" stroke="var(--stone-dark)" stroke-width="36" stroke-linecap="round" opacity=".4"/>`);
scene.push(`<path d="M690 448 Q920 424 1200 406" fill="none" stroke="var(--road)" stroke-width="31" stroke-linecap="round"/>`);
scene.push(`<path d="M690 436 Q920 412 1200 394" fill="none" stroke="var(--stone)" stroke-width="1.2" opacity=".8"/>`);
scene.push(`<path d="M690 460 Q920 436 1200 418" fill="none" stroke="var(--stone-dark)" stroke-width="1.2" opacity=".6"/>`);
scene.push(`<path d="M690 448 Q920 424 1200 406" fill="none" stroke="var(--stone-dark)" stroke-width=".9" stroke-dasharray="2 12" opacity=".55"/>`);

// 白堤垂柳行（近大远小）
[
  [756, 436, 1.04], [842, 429, 0.95], [926, 422, 0.86],
  [1004, 416, 0.77], [1074, 411, 0.68], [1138, 407, 0.6],
].forEach(([x, y, s]) => {
  scene.push(`<use href="#willow" transform="translate(${x} ${y}) scale(${s})"/>`);
});

// 断桥：石拱券分块 + 望柱栏板 + 桥面石板
const bridge = [];
const outerTop = (t) => quad(414, 306, 414, t);
const innerTop = (t) => quad(440, 372, 440, t);
// 拱体
bridge.push(`<path d="M356 426 Q540 320 724 426 L724 452 Q540 348 356 452 Z" fill="var(--stone)"/>`);
bridge.push(`<path d="M424 452 Q540 372 656 452 Z" fill="var(--water)"/>`);
// 拱券石缝：从外弧到内弧的放射线
for (let i = 0; i <= 16; i += 1) {
  const t = i / 16;
  const ox = quad(356, 540, 724, t);
  const oy = quad(426, 320, 426, t);
  const ix = quad(424, 540, 656, t);
  const iy = quad(452, 372, 452, t);
  bridge.push(`<path d="M${n(ox)} ${n(oy)} L${n(ix)} ${n(iy)}" stroke="var(--stone-dark)" stroke-width="1.1" opacity=".55"/>`);
}
// 拱背轮廓与内弧
bridge.push(`<path d="M356 424 Q540 316 724 424" fill="none" stroke="var(--stone-dark)" stroke-width="3.6" stroke-linecap="round"/>`);
bridge.push(`<path d="M424 452 Q540 372 656 452" fill="none" stroke="var(--stone-dark)" stroke-width="1.6" opacity=".7"/>`);
// 望柱与栏板
for (let i = 0; i <= 11; i += 1) {
  const t = i / 11;
  const x = quad(370, 540, 710, t);
  const y = quad(390, 288, 390, t);
  bridge.push(`<path d="M${n(x)} ${n(y)} L${n(x)} ${n(y + 26)}" stroke="var(--stone-dark)" stroke-width="3" stroke-linecap="round"/>`);
  bridge.push(`<circle cx="${n(x)}" cy="${n(y - 2)}" r="2.6" fill="var(--stone)"/>`);
  if (i < 11) {
    const t2 = (i + 1) / 11;
    const x2 = quad(370, 540, 710, t2);
    const y2 = quad(390, 288, 390, t2);
    bridge.push(`<path d="M${n(x + 3)} ${n(y + 8)} Q${n((x + x2) / 2)} ${n((y + y2) / 2 + 5)} ${n(x2 - 3)} ${n(y2 + 8)}" fill="none" stroke="var(--stone-dark)" stroke-width="1.5" opacity=".8"/>`);
  }
}
// 桥面石板横缝
for (let i = 1; i < 13; i += 1) {
  const t = i / 13;
  const x = quad(358, 540, 722, t);
  const y = outerTop(t);
  bridge.push(`<path d="M${n(x)} ${n(y)} L${n(x + 1)} ${n(y + 18)}" stroke="var(--stone-dark)" stroke-width=".9" opacity=".4"/>`);
}
// 桥影
bridge.push(`<path d="M424 458 Q540 528 656 458" fill="none" stroke="var(--water-line)" stroke-width="2" opacity=".28"/>`);
bridge.push(`<path d="M370 470 Q540 552 710 470" fill="none" stroke="var(--water-line)" stroke-width="1" opacity=".2"/>`);
scene.push(bridge.join(''));

// 桥上行人：一柄油纸伞与一个挑担者
const tX = (t) => quad(360, 540, 720, t);
const tY = (t) => quad(414, 306, 414, t) - 5;
[
  [0.34, 0.96], [0.63, 0.82],
].forEach(([t, s]) => {
  const x = tX(t);
  const y = tY(t);
  scene.push(`<g transform="translate(${n(x)} ${n(y)}) scale(${s})" opacity=".85">
    <circle cx="0" cy="-14" r="3.2" fill="var(--ink)"/>
    <path d="M-4 -10 L4 -10 L6 1 L-6 1 Z" fill="var(--ink)"/>
    <path d="M-12 -17 Q0 -30 12 -17" fill="var(--accent)"/>
    <path d="M0 -17 L0 -25" stroke="var(--ink)" stroke-width=".9"/>
  </g>`);
});

// 画舫与倒影
scene.push(`<g transform="translate(300 658) scale(1.3)">
  <use href="#boat" transform="translate(0 34) scale(1 -0.4)" opacity=".2" filter="url(#softBlur)"/>
  <use href="#boat"/>
</g>`);

// 岸边湖石与芦苇
scene.push(`<use href="#rock" transform="translate(744 482) scale(.94)"/>`);
scene.push(`<use href="#rock" transform="translate(1086 462) scale(.62)"/>`);
scene.push(`<use href="#reed" transform="translate(772 488) scale(1.1)"/>`);
scene.push(`<use href="#reed" transform="translate(1110 468) scale(.82)"/>`);
scene.push(`<use href="#reed" transform="translate(800 492) scale(.7)"/>`);

// 前景框景：左上角垂柳枝，制造纵深
scene.push(`<g transform="translate(40 -10) scale(1.15)"><use href="#frond"/></g>`);
scene.push(`<g transform="translate(1160 -30) scale(.9)"><use href="#frond"/></g>`);

// 标注：中文衬线 + 英文小字 + 细引线
function label(cx, cy, cn, en, tx, ty) {
  return `<g>
    <text x="${cx}" y="${cy}" class="label-cn" text-anchor="middle">${cn}</text>
    <text x="${cx}" y="${cy + 15}" class="label-en" text-anchor="middle">${en}</text>
    <path d="M${cx} ${cy + 24} L${tx} ${ty}" fill="none" stroke="var(--ink-soft)" stroke-width="1" opacity=".6"/>
    <circle cx="${tx}" cy="${ty}" r="2.6" fill="var(--accent)"/>
  </g>`;
}
scene.push(label(170, 92, '宝石山', 'BAOSHI HILL', 210, near.at(210)));
scene.push(label(398, 40, '保俶塔', 'BAOCHU PAGODA', pagodaX, spireY - 4));
scene.push(label(430, 246, '断桥', 'BROKEN BRIDGE', 470, 330));
scene.push(label(992, 330, '白堤', 'BAI CAUSEWAY', 992, 416));
scene.push(label(300, 738, '游船', 'BOAT', 300, 674));

// 天气覆盖层
const rain = [];
for (let i = 0; i < 80; i += 1) {
  const x = rand() * 1280 - 40;
  const y = rand() * 860 - 30;
  rain.push(`<path d="M${n(x)} ${n(y)} l-9 22" stroke="var(--water-line)" stroke-width="1" opacity=".36"/>`);
}
scene.push(`<g class="weather-rain">${rain.join('')}</g>`);
const snow = [];
for (let i = 0; i < 100; i += 1) {
  const x = rand() * 1220;
  const y = rand() * 790;
  snow.push(`<circle cx="${n(x)}" cy="${n(y)}" r="${(0.8 + rand() * 1.5).toFixed(1)}" fill="var(--paper)" opacity=".8"/>`);
}
scene.push(`<g class="weather-snow">${snow.join('')}</g>`);

// 纸纹：最后一层，让矢量有纸张质感
scene.push(`<rect x="0" y="0" width="1200" height="800" filter="url(#paperGrain)" opacity=".12" pointer-events="none"/>`);

document.getElementById('sceneLayers').innerHTML = scene.join('');

/* ---------------- 状态切换 ---------------- */
document.querySelectorAll('.control-group').forEach((group) => {
  group.querySelectorAll('button').forEach((button) => {
    button.addEventListener('click', () => {
      const key = group.id.replace('ctrl-', '');
      document.body.dataset[key] = button.dataset.value;
      group.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === button));
    });
  });
});

// URL 参数预设状态，便于分享与截图对比
const params = new URLSearchParams(window.location.search);
['season', 'time', 'weather'].forEach((key) => {
  const value = params.get(key);
  if (!value) return;
  document.body.dataset[key] = value;
  const group = document.getElementById(`ctrl-${key}`);
  group?.querySelectorAll('button').forEach((button) => {
    button.classList.toggle('active', button.dataset.value === value);
  });
});
