/**
 * 地形层导出器
 * ------------------------------------------------------------------
 * 用途：把地图渲染成「只有地形」的独立 SVG + PNG，并输出坐标范围。
 * 保留：湖岸 / 岛屿 / 苏堤白堤 / 山体 / 主干道 / 纸张底。
 * 去掉：文字、地标、POI、实例（树/设施）、步行与游船路线、天气、焦点、UI。
 *
 * 用法（需先启动 serve.js，并有一个开着应用的调试用无头 Chrome）：
 *   node tools/export-terrain.mjs
 *   node tools/export-terrain.mjs --meters-per-pixel=5 --out=westlake-terrain-5m
 *
 * 产出：
 *   exports/<out>.svg          独立矢量（样式已内联，脱离页面可直接打开）
 *   exports/<out>.meta.json    坐标范围 + viewBox + 投影参数
 *   exports/<out>@2x.png       2 倍像素位图（需手动栅格化，见文件末尾注释）
 */
import fs from 'node:fs';
import path from 'node:path';

// ---------------- 配置 ----------------
const ARGS = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v === undefined ? true : v];
  }),
);
const SITE = ARGS.site || 'http://127.0.0.1:4173';
const DEBUG = ARGS.debug || 'http://127.0.0.1:9223';
const OUT_NAME = ARGS.out || 'westlake-terrain';
const FRAME_HALO = 0.30;         // 取景主体（水域+堤）外扩比例，用来带进近处山体
const LONG_EDGE_PX = 2400;       // 长边目标像素，据此取整「1px = N 米」
const STROKE_REF = 1440;         // 线宽基准视口宽度
const STROKE_BOOST = 1.2;        // 导出时线宽额外加成，保证放大后不虚
const FORCED_MPP = ARGS['meters-per-pixel'] ? Number(ARGS['meters-per-pixel']) : null;

// 与 src/config.js / src/geo.js 保持一致
const ORIGIN = { lon: 120.145, lat: 30.246 };
const M_PER_DEG_LAT = 110574;
const M_PER_DEG_LON = 111320 * Math.cos((ORIGIN.lat * Math.PI) / 180);
const fromWorld = (x, y) => ({
  lon: +(ORIGIN.lon + x / M_PER_DEG_LON).toFixed(6),
  lat: +(ORIGIN.lat - y / M_PER_DEG_LAT).toFixed(6),
});

// ---------------- 页面侧脚本 ----------------
/** 量各图层真实包围盒（用 getBBox，不用路径数字，曲线外凸才算得准）
 *  取景主体 = 水域 + 苏堤白堤；道路只当内容，不参与取景 —— 延安路往北多铺了 2 km，
 *  一旦纳入包围盒就会把镜头整个上抬，湖被挤到画幅右下角。 */
const BBOX_EXPR = `(() => {
  const svg = document.getElementById('map');
  const out = {};
  const acc = (k) => out[k] || (out[k] = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
  svg.querySelectorAll('[data-layer]').forEach((g) => {
    const id = g.getAttribute('data-layer');
    g.querySelectorAll('path, circle, ellipse, rect').forEach((s) => {
      const cls = s.getAttribute('class') || '';
      let b;
      try { b = s.getBBox(); } catch (e) { return; }
      if (!b.width && !b.height) return;
      const add = (k) => {
        const a = acc(k);
        a.minX = Math.min(a.minX, b.x); a.minY = Math.min(a.minY, b.y);
        a.maxX = Math.max(a.maxX, b.x + b.width); a.maxY = Math.max(a.maxY, b.y + b.height);
      };
      add(id);
      if (cls.indexOf('route-causeway') >= 0) add('causeway');
    });
  });
  // 取景主体：水域 + 堤
  const core = acc('core');
  ['lake', 'causeway'].forEach((k) => {
    const a = out[k];
    if (!a) return;
    core.minX = Math.min(core.minX, a.minX); core.minY = Math.min(core.minY, a.minY);
    core.maxX = Math.max(core.maxX, a.maxX); core.maxY = Math.max(core.maxY, a.maxY);
  });
  Object.keys(out).forEach((k) => {
    const a = out[k];
    if (!isFinite(a.minX)) { delete out[k]; return; }
    a.w = a.maxX - a.minX; a.h = a.maxY - a.minY;
  });
  return out;
})()`;

/** 克隆 SVG、裁到地形层、内联计算样式、写入导出帧 */
const PAGE_EXPR = (frame) => `(() => {
  const FRAME = ${JSON.stringify(frame)};
  const KEEP = ['background', 'hills', 'lake', 'roads', 'routes'];
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.getElementById('map');
  if (!svg) throw new Error('map svg not found');

  const origAll = Array.from(svg.querySelectorAll('*'));
  const clone = svg.cloneNode(true);
  const cloneAll = Array.from(clone.querySelectorAll('*'));
  if (origAll.length !== cloneAll.length) throw new Error('clone mismatch');

  const live = (n) => clone.contains(n);
  const remove = (n) => { if (n && n.parentNode) n.parentNode.removeChild(n); };
  const tag = (n) => (n.tagName || '').toLowerCase();

  // 1. 丢掉非地形图层
  cloneAll.forEach((n) => {
    const id = n.getAttribute ? n.getAttribute('data-layer') : null;
    if (id && KEEP.indexOf(id) === -1) remove(n);
  });
  // 2. 路线层只留苏堤 / 白堤
  cloneAll.forEach((n) => {
    if (!n.classList) return;
    if (n.classList.contains('route-walk') || n.classList.contains('route-boat') || n.classList.contains('route-label')) remove(n);
  });
  // 3. 去文字、天气 defs、焦点圈
  cloneAll.forEach((n) => {
    const t = tag(n);
    if (t === 'text' || t === 'defs') remove(n);
    if (n.classList && (n.classList.contains('focus-ring') || n.classList.contains('focus-halo'))) remove(n);
  });

  // 4. 计算样式内联，脱离页面也能看
  const PROPS = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity',
    'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-miterlimit'];
  const clean = (v) => String(v || '').replace(/px$/, '').trim();
  origAll.forEach((src, i) => {
    const dst = cloneAll[i];
    if (!dst || !live(dst)) return;
    const t = tag(src);
    if (t === 'g' || t === 'svg') { ['style', 'class', 'pointer-events'].forEach((a) => dst.removeAttribute(a)); return; }
    const cs = getComputedStyle(src);
    PROPS.forEach((p) => {
      let v = clean(cs.getPropertyValue(p));
      if (!v) return;
      if ((p === 'fill' || p === 'stroke') && v === 'rgba(0, 0, 0, 0)') v = 'none';
      if (p === 'stroke-width') {
        const num = parseFloat(v);
        if (isFinite(num)) v = String(Math.round(num * FRAME.strokeScale * 100) / 100);
      }
      dst.setAttribute(p, v);
    });
    if (['path', 'circle', 'rect', 'line', 'ellipse'].indexOf(t) >= 0) dst.setAttribute('vector-effect', 'non-scaling-stroke');
    ['style', 'class', 'filter', 'pointer-events'].forEach((a) => dst.removeAttribute(a));
  });

  // 5. 根节点改成独立 SVG
  clone.setAttribute('xmlns', NS);
  clone.setAttribute('viewBox', FRAME.x + ' ' + FRAME.y + ' ' + FRAME.w + ' ' + FRAME.h);
  clone.setAttribute('width', String(FRAME.outW));
  clone.setAttribute('height', String(FRAME.outH));
  ['class', 'style', 'aria-label', 'role', 'tabindex'].forEach((a) => clone.removeAttribute(a));

  // 6. 纸张底色矩形贴齐画幅（原来是 200 km 的无限底，被 viewBox 裁掉，
  //    但独立打开时会在编辑软件里露出一张巨幅矩形）
  const bg = clone.querySelector('rect');
  if (bg) {
    bg.setAttribute('x', String(FRAME.x));
    bg.setAttribute('y', String(FRAME.y));
    bg.setAttribute('width', String(FRAME.w));
    bg.setAttribute('height', String(FRAME.h));
  }

  const counts = {};
  KEEP.forEach((id) => { counts[id] = 0; });
  clone.querySelectorAll('[data-layer]').forEach((g) => {
    counts[g.getAttribute('data-layer')] = g.querySelectorAll('path,circle,rect,line,ellipse').length;
  });
  return {
    svg: new XMLSerializer().serializeToString(clone),
    counts,
    keptLayers: Array.from(clone.querySelectorAll('[data-layer]')).map((g) => g.getAttribute('data-layer')),
  };
})()`;

// ---------------- CDP 连接 ----------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const targets = await (await fetch(`${DEBUG}/json/list`)).json();
const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl && t.url.includes('4173'));
if (!page) throw new Error('找不到应用页面。先跑 serve.js，并让调试用 Chrome 打开 ' + SITE);
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0;
const waiting = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } };
const send = (method, params = {}) => new Promise((res) => { const id = ++seq; waiting.set(id, res); ws.send(JSON.stringify({ id, method, params })); });

async function evaluate(expression) {
  const msg = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (msg.result?.exceptionDetails) throw new Error(msg.result.exceptionDetails.exception?.description || msg.result.exceptionDetails.text);
  return msg.result?.result?.value;
}

await send('Runtime.enable');
await send('Page.enable');
// 中性状态：白天、晴、春，避免天气与夜间主题混进底图
await send('Page.navigate', { url: `${SITE}/?level=2&season=spring&weather=clear&time=day` });
await sleep(3500);
await evaluate('window.__westlake && window.__westlake.renderer && window.__westlake.renderer.clearFocus && window.__westlake.renderer.clearFocus()');
await sleep(400);

// ---------------- 取帧 ----------------
const boxes = await evaluate(BBOX_EXPR);
const bbox = boxes && boxes.core;
if (!bbox || !isFinite(bbox.minX)) throw new Error('包围盒测量失败');

const halo = Math.max(bbox.w, bbox.h) * FRAME_HALO;
const span = { w: bbox.w + halo * 2, h: bbox.h + halo * 2 };
const mpp = FORCED_MPP || Math.max(1, Math.round(Math.max(span.w, span.h) / LONG_EDGE_PX));
const outW = Math.round(span.w / mpp);
const outH = Math.round(span.h / mpp);
const cx = (bbox.minX + bbox.maxX) / 2;
const cy = (bbox.minY + bbox.maxY) / 2;
const frame = {
  x: Math.round(cx - (outW * mpp) / 2),
  y: Math.round(cy - (outH * mpp) / 2),
  w: outW * mpp,
  h: outH * mpp,
  outW,
  outH,
  strokeScale: +((outW / STROKE_REF) * STROKE_BOOST).toFixed(3),
};
// 画幅四边（世界坐标），用来判断哪些图层被裁
frame.right = frame.x + frame.w;
frame.bottom = frame.y + frame.h;
const clipped = Object.keys(boxes)
  .filter((k) => k !== 'core' && boxes[k])
  .filter((k) => boxes[k].minX < frame.x - 1 || boxes[k].minY < frame.y - 1
    || boxes[k].maxX > frame.right + 1 || boxes[k].maxY > frame.bottom + 1);

// ---------------- 导出 ----------------
const result = await evaluate(PAGE_EXPR(frame));
if (!result?.svg) throw new Error('导出失败：没有拿到 SVG');

const outDir = path.resolve('E:/Westlake/exports');
fs.mkdirSync(outDir, { recursive: true });
const svgPath = path.join(outDir, `${OUT_NAME}.svg`);
const metaPath = path.join(outDir, `${OUT_NAME}.meta.json`);
fs.writeFileSync(svgPath, result.svg, 'utf8');

const tl = fromWorld(frame.x, frame.y);
const br = fromWorld(frame.x + frame.w, frame.y + frame.h);
const meta = {
  title: '西湖地形底图（仅地形层）',
  exportedAt: new Date().toISOString(),
  viewBox: `${frame.x} ${frame.y} ${frame.w} ${frame.h}`,
  viewBoxParts: { minX: frame.x, minY: frame.y, width: frame.w, height: frame.h },
  pixelSize: { width: frame.outW, height: frame.outH, note: '2x PNG 为两倍像素' },
  metersPerPixel: mpp,
  bounds: {
    topLeft: tl,
    bottomRight: br,
    center: fromWorld(frame.x + frame.w / 2, frame.y + frame.h / 2),
  },
  frameSourceBBox: bbox,
  frameHalo: FRAME_HALO,
  layerBBoxes: boxes,
  clippedLayers: clipped,
  keptLayers: result.keptLayers,
  shapeCounts: result.counts,
  projection: {
    origin: ORIGIN,
    metersPerDegLat: M_PER_DEG_LAT,
    metersPerDegLon: +M_PER_DEG_LON.toFixed(2),
    note: '等距圆柱近似；世界坐标 x 向东、y 向南（北在上）；世界原点即经纬原点',
  },
  removed: ['杭州疆域骨架', '城市肌理', '全部文字标签', '地标立牌', 'POI 点位',
    '注册实例（树/设施）', '步行路线', '游船路线', '天气覆盖层', '交互焦点', 'UI 面板'],
};
fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8');

console.log('--- 地形导出完成 ---');
console.log('viewBox  :', meta.viewBox);
console.log('px       :', frame.outW, 'x', frame.outH, '| 1px =', mpp, 'm | strokeScale', frame.strokeScale);
console.log('左上经纬 :', tl.lon, tl.lat);
console.log('右下经纬 :', br.lon, br.lat);
console.log('图层     :', result.keptLayers.join(', '), '|', JSON.stringify(result.counts));
console.log('取景主体 :', 'lake+causeway', Math.round(bbox.w) + 'x' + Math.round(bbox.h), 'm');
console.log('被画幅裁切:', clipped.length ? clipped.join(', ') : '无');
console.log('文件     :', svgPath, `(${(result.svg.length / 1024).toFixed(1)} KB)`);
console.log('           ', metaPath);
console.log('');
console.log('栅格化（可选）：');
console.log(`  chrome --headless=new --force-device-scale-factor=2 --window-size=${frame.outW},${frame.outH} \\`);
console.log(`    --screenshot=exports/${OUT_NAME}@2x.png file:///E:/Westlake/exports/${OUT_NAME}.svg`);

try { ws.close(); } catch { /* ignore */ }
process.exit(0);
