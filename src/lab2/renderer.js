/**
 * V0.2 渲染器
 * ------------------------------------------------------------------
 * 图层（由下到上）：
 *   water   陆地底 → 林相 → 湖岸土坎 → 湖面渐变 → 浅水带 → 波纹 → 岛体水影
 *   ground  地形几何（岸壁 / 滩涂 / 梯田 / 色块 / 铺装 / 步道 / 桥 / 内湖）
 *   canopy  树群冠幅（远景时代表整片林地）
 *   actors  立体物（按世界 y 排序，形成前后遮挡）
 *   gloss   水面高光
 *   labels  地名
 *   skeleton 真实地理骨架（对照用）
 *
 * 地形抬升在远景会按屏幕像素保底（reliefK），保证缩小时地形不被压平。
 * K 变化时只重建地形 path 字符串，不重建高度场。
 */
import { PALETTE, RELIEF, STYLE } from './config.js';
import { buildScene, spriteTransform } from './scene.js';
import * as proc from './sprites.js';
import { r1 } from './terrain.js';

const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}) => {
  const n = document.createElementNS(NS, tag);
  Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v));
  return n;
};

const FILLS = {
  wall: PALETTE.grassDeep,
  t1: '#BCD77E', t2: '#B0CE72', t3: '#A5C668', t4: '#9CBF61', t5: '#95B95C', t6: '#8EB357',
  patch0: PALETTE.grassLight, patch1: PALETTE.grassMid, patch2: PALETTE.grassDark,
  paving: PALETTE.paving, soil: PALETTE.soil, dock: PALETTE.wood,
};

const STROKES = {
  path: PALETTE.pathTop, pathEdge: PALETTE.pathEdge,
  bridge: '#D6B98F', bridgeEdge: '#9A7A57',
  causewayTop: PALETTE.causewayTop, causewaySide: PALETTE.causewaySide,
  shadow: PALETTE.shadow,
  dock: '#C4A47C', dockEdge: PALETTE.woodDark,
};

const BANK_COLORS = {
  sand: ['#D6C79B', '#DFD1A7', '#E4D7AE', '#E9DDB6', '#EEE3C0'],
  soil: ['#96774F', '#A5855C', '#B49066', '#BF9B70', '#C9A67B'],
  rock: ['#7B7668', '#8B8577', '#9C9686', '#ACA696', '#BBB5A5'],
};

/** 独立素材库（B/C 模式用），与程序化同源导出 */
const EXTERNAL = {
  broadleaf: 'assets/lab2/broadleaf.svg',
  willow: 'assets/lab2/willow.svg',
  pine: 'assets/lab2/pine.svg',
  shrub: 'assets/lab2/shrub.svg',
  flowers: 'assets/lab2/flowers.svg',
  reed: 'assets/lab2/reed.svg',
  rock: 'assets/lab2/rock.svg',
  boat: 'assets/lab2/boat.svg',
  steps: 'assets/lab2/steps.svg',
  huxinPavilion: 'assets/lab2/huxinPavilion.svg',
  pavilion: 'assets/lab2/pavilion.svg',
  tower: 'assets/lab2/tower.svg',
  ordinaryHouse: 'assets/lab2/ordinaryHouse.svg',
  stoneLantern: 'assets/lab2/stoneLantern.svg',
};

const hash = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) || 1;
};

const RELIEF_PX = 26; // 远景时整岛起伏至少这么高（屏幕像素）

export class MiniRenderer2 {
  constructor(svg, camera, { mode = 'C', showSkeleton = false, sceneOptions = {} } = {}) {
    this.svg = svg;
    this.camera = camera;
    this.mode = mode;
    this.showSkeleton = showSkeleton;
    this.scene = buildScene(sceneOptions);
    this.defs = this._buildDefs();
    svg.appendChild(this.defs);

    this.layers = {};
    ['water', 'ground', 'canopy', 'actors', 'gloss', 'labels', 'skeleton'].forEach((name) => {
      const g = el('g', { class: `ml2-layer ml2-${name}`, 'data-layer': name });
      this.layers[name] = g;
      svg.appendChild(g);
    });

    this._K = 1;
    this.geomNodes = [];
    this.clipNodes = [];
    this._buildWater();
    this._buildGround();
    this._buildCanopy();
    this._buildActors();
    this._buildGloss();
    this._buildSkeleton();
    svg.appendChild(this.layers.skeleton);
    this.stats = { actors: 0, visible: 0, mode };
    this.render();
  }

  /* ------------------------------ defs ------------------------------ */

  _buildDefs() {
    const defs = el('defs');
    defs.innerHTML = `
      <linearGradient id="ml2-land" x1="0" y1="0" x2="0.2" y2="1">
        <stop offset="0%" stop-color="#DDE7C0"/>
        <stop offset="55%" stop-color="#D0DDA9"/>
        <stop offset="100%" stop-color="#C1D295"/>
      </linearGradient>
      <linearGradient id="ml2-water" x1="0" y1="0" x2="0.35" y2="1">
        <stop offset="0%" stop-color="${PALETTE.waterShallow}"/>
        <stop offset="38%" stop-color="${PALETTE.waterMid}"/>
        <stop offset="100%" stop-color="${PALETTE.waterDeep}"/>
      </linearGradient>
      <linearGradient id="ml2-pond" x1="0" y1="0" x2="0.3" y2="1">
        <stop offset="0%" stop-color="#9AD0CC"/>
        <stop offset="100%" stop-color="#6FB3BE"/>
      </linearGradient>
      <radialGradient id="ml2-grass" cx="38%" cy="30%" r="85%">
        <stop offset="0%" stop-color="${PALETTE.grassLight}"/>
        <stop offset="70%" stop-color="${PALETTE.grassTop}"/>
        <stop offset="100%" stop-color="${PALETTE.grassMid}"/>
      </radialGradient>
      <linearGradient id="ml2-sand" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#EFE4C2"/>
        <stop offset="100%" stop-color="${PALETTE.sand}"/>
      </linearGradient>
      <filter id="ml2-blur" x="-30%" y="-30%" width="160%" height="160%">
        <feGaussianBlur stdDeviation="8"/>
      </filter>
      <filter id="ml2-soft" x="-40%" y="-40%" width="180%" height="180%">
        <feGaussianBlur stdDeviation="3"/>
      </filter>
      <pattern id="ml2-ripple" width="170" height="110" patternUnits="userSpaceOnUse">
        <path d="M20 28 q11 -8 22 0 M86 66 q13 -9 26 0 M140 22 q9 -7 18 0 M52 92 q10 -7 20 0"
          fill="none" stroke="${PALETTE.ripple}" stroke-width="2.2" opacity=".38" stroke-linecap="round"/>
      </pattern>
    `;
    return defs;
  }

  /* ------------------------------ 水面与陆地 ------------------------------ */

  _buildWater() {
    const { water } = this.layers;
    const s = this.scene;
    const d = (pts) => pts.map((p, i) => `${i ? 'L' : 'M'} ${r1(p[0])} ${r1(p[1])}`).join(' ') + ' Z';

    water.appendChild(el('rect', { x: -100000, y: -100000, width: 200000, height: 200000, fill: 'url(#ml2-land)' }));
    s.landCover.forEach((patch, i) => {
      water.appendChild(el('path', { d: d(patch.pts), fill: PALETTE.grassDark, opacity: 0.62, 'data-cover': i }));
    });
    // 湖岸土坎：让湖面看起来是"下沉"的
    water.appendChild(el('path', { d: d(s.waterPts), fill: 'none', stroke: PALETTE.soil, 'stroke-width': 16, 'stroke-linejoin': 'round' }));
    water.appendChild(el('path', { d: d(s.waterPts), fill: 'none', stroke: PALETTE.sand, 'stroke-width': 7, 'stroke-linejoin': 'round' }));
    water.appendChild(el('path', { d: d(s.waterPts), fill: 'url(#ml2-water)' }));

    // 浅水带：沿每座岛的真实水线向外一圈
    s.islands.forEach((isl) => {
      water.appendChild(el('path', { d: d(isl.ring), fill: 'none', stroke: PALETTE.waterShallow,
        'stroke-width': 46, 'stroke-linejoin': 'round', opacity: 0.45 }));
      water.appendChild(el('path', { d: d(isl.ring), fill: 'none', stroke: PALETTE.waterFoam,
        'stroke-width': 14, 'stroke-linejoin': 'round', opacity: 0.4 }));
    });

    // 波纹只在水里
    const clip = el('clipPath', { id: 'ml2-water-clip' });
    clip.appendChild(el('path', { d: d(s.waterPts) }));
    this.defs.appendChild(clip);
    water.appendChild(el('rect', { x: -100000, y: -100000, width: 200000, height: 200000,
      fill: 'url(#ml2-ripple)', 'clip-path': 'url(#ml2-water-clip)' }));

    // 岛体在水面上的投影
    s.islands.forEach((isl) => {
      water.appendChild(el('path', {
        d: d(isl.ring), fill: PALETTE.waterShadow, opacity: 0.26, filter: 'url(#ml2-blur)',
        transform: `translate(${RELIEF.shadowDx} ${RELIEF.shadowDy})`,
      }));
    });
  }

  /* ------------------------------ 地形几何 ------------------------------ */

  _emitD(subs, K) {
    return subs.map((sb) => {
      const { pts, lifts, close } = sb;
      const body = pts.map((p, i) => {
        const l = Array.isArray(lifts) ? lifts[i] : lifts;
        return `${i ? 'L' : 'M'} ${r1(p[0])} ${r1(p[1] - l * K)}`;
      }).join(' ');
      return close ? `${body} Z` : body;
    }).join(' ');
  }

  _buildGround() {
    const g = this.layers.ground;
    const all = [];
    this.scene.islands.forEach((isl) => isl.geom.forEach((e) => all.push(e)));
    this.scene.causeway.geom.forEach((e) => all.push(e));
    this.scene.dockGeom.forEach((e) => all.push(e));
    this.scene.mainland.geom.forEach((e) => all.push(e));
    all.sort((a, b) => a.z - b.z);

    // 岛体顶面裁剪（色块不越界）
    this.scene.islands.forEach((isl) => {
      const base = isl.geom.find((e) => e.id === `${isl.id}-base`);
      if (!base) return;
      const cp = el('clipPath', { id: `ml2-${isl.id}-clip` });
      const node = el('path', { 'clip-rule': 'evenodd' });
      cp.appendChild(node);
      this.defs.appendChild(cp);
      this.clipNodes.push({ node, subs: base.subs });
    });

    all.forEach((e) => {
      const nodes = [];
      if (e.kind === 'bank') {
        const node = el('path', { class: e.cls, fill: BANK_COLORS[e.mat][e.bucket] });
        nodes.push({ node, subs: e.data.quads.map((q) => ({ pts: q.pts, lifts: q.lifts, close: true })) });
      } else if (e.stroke) {
        const edgeKey = e.stroke === 'path' ? 'pathEdge' : e.stroke === 'bridge' ? 'bridgeEdge' : e.stroke === 'dock' ? 'dockEdge' : null;
        if (edgeKey) {
          nodes.push({
            node: el('path', { class: `${e.cls}-edge`, fill: 'none', stroke: STROKES[edgeKey],
              'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
            subs: e.subs, width: e.width + 2.6, edge: true,
          });
        }
        nodes.push({
          node: el('path', { class: e.cls, fill: 'none', stroke: STROKES[e.stroke] || e.stroke,
            'stroke-linecap': 'round', 'stroke-linejoin': 'round',
            opacity: e.stroke === 'shadow' ? 0.22 : 1 }),
          subs: e.subs, width: e.width,
        });
      } else {
        const attrs = { class: e.cls };
        const fill = FILLS[e.fill] || e.fill;
        attrs.fill = fill;
        if (e.evenodd) attrs['fill-rule'] = 'evenodd';
        if (e.opacity) attrs.opacity = e.opacity;
        if (e.clipKey) attrs['clip-path'] = `url(#ml2-${e.clipKey})`;
        nodes.push({ node: el('path', attrs), subs: e.subs });
      }
      nodes.forEach((n) => {
        g.appendChild(n.node);
        this.geomNodes.push({ ...n, id: e.id });
      });
    });
  }

  _buildCanopy() {
    const g = this.layers.canopy;
    this.canopyNodes = [];
    const byIsland = {};
    [...this.scene.islands.flatMap((i) => i.canopy), ...this.scene.causeway.canopy].forEach((c) => {
      byIsland[c.island] = byIsland[c.island] || [];
      byIsland[c.island].push(c);
    });
    Object.entries(byIsland).forEach(([key, list]) => {
      const dark = el('path', { class: 'ml2-canopy-dark', fill: PALETTE.leafLo, opacity: 0.55 });
      const main = el('path', { class: 'ml2-canopy', fill: PALETTE.leafC, opacity: 0.78 });
      g.appendChild(dark); g.appendChild(main);
      this.canopyNodes.push({ dark, main, list });
    });
  }

  _emitCanopy(K) {
    const circle = (c, dx, dy, r) => {
      const x = c.x + dx; const y = c.y + dy - c.lift * K;
      return `M${r1(x - r)} ${r1(y)} a${r1(r)} ${r1(r)} 0 1 0 ${r1(r * 2)} 0 a${r1(r)} ${r1(r)} 0 1 0 ${r1(-r * 2)} 0`;
    };
    this.canopyNodes.forEach(({ dark, main, list }) => {
      dark.setAttribute('d', list.map((c) => circle(c, 2.5, 3.5, c.r)).join(' '));
      main.setAttribute('d', list.map((c) => circle(c, 0, 0, c.r * 0.92)).join(' '));
    });
  }

  /* ------------------------------ 立体物 ------------------------------ */

  _buildActors() {
    const actors = [];
    const add = (item) => {
      const fn = proc[item.kind] || proc[item.sprite];
      const isBuilding = !item.kind || ['huxinPavilion', 'pavilion', 'tower', 'ordinaryHouse', 'stoneLantern'].includes(item.sprite);
      const spriteDef = item.spriteDef || (isBuilding ? fn?.() : fn?.(hash(item.uid), item.opt || {}));
      item.spriteDef = spriteDef;
      if (!spriteDef) return;
      const node = el('g', { class: `ml2-actor ml2-${item.cls}`, 'data-uid': item.uid });
      node.innerHTML = this._contentFor(item, spriteDef);
      item.node = node;
      actors.push(item);
    };
    this.scene.islands.forEach((isl) => isl.actors.forEach(add));
    this.scene.causeway.actors.forEach(add);
    this.scene.mainland.actors.forEach(add);
    this.scene.waterActors.forEach(add);
    this.actors = actors;
    this.actorOrder = '';
  }

  _contentFor(item, sp) {
    if (!sp) return '';
    const isBuilding = ['huxinPavilion', 'pavilion', 'tower', 'ordinaryHouse', 'stoneLantern'].includes(item.sprite);
    const useExternal = this.mode === 'B' || (this.mode === 'C' && isBuilding);
    const key = item.sprite || item.kind;
    // 注意：锚点偏移只在 spriteTransform 里做一次，这里不能再平移
    if (useExternal && EXTERNAL[key]) {
      return `<image href="${EXTERNAL[key]}" x="0" y="0" width="${sp.w}" height="${sp.h}" preserveAspectRatio="xMidYMid meet"/>`;
    }
    return `<g>${sp.body}</g>`;
  }

  setMode(mode) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.stats.mode = mode;
    this.actors.forEach((item) => { item.node.innerHTML = this._contentFor(item, item.spriteDef); });
    this.render();
  }

  setSkeleton(on) {
    this.showSkeleton = on;
    this.layers.skeleton.style.display = on ? '' : 'none';
  }

  /* ------------------------------ 高光 / 骨架 / 标签 ------------------------------ */

  _buildGloss() {
    const g = this.layers.gloss;
    const s = this.scene;
    // 少量水面光斑：柔和、不抢戏
    const spots = [[-250, 180, 120, 26], [-620, 420, 150, 30], [-80, 620, 110, 24], [-700, -60, 140, 28]];
    spots.forEach(([x, y, rx, ry]) => {
      g.appendChild(el('ellipse', { cx: x, cy: y, rx, ry, fill: PALETTE.waterFoam, opacity: 0.16, filter: 'url(#ml2-soft)' }));
    });
    void s;
  }

  _buildSkeleton() {
    const g = this.layers.skeleton;
    const s = this.scene;
    const d = (pts, close = true) => pts.map((p, i) => `${i ? 'L' : 'M'} ${r1(p[0])} ${r1(p[1])}`).join(' ') + (close ? ' Z' : '');
    const guide = (pathD, color) => {
      g.appendChild(el('path', { d: pathD, fill: 'none', stroke: '#ffffff', 'stroke-width': 5, opacity: 0.85 }));
      g.appendChild(el('path', { d: pathD, fill: 'none', stroke: color, 'stroke-width': 2.2, 'stroke-dasharray': '7 5' }));
    };
    guide(d(s.waterPts), '#0e5f7a');
    s.islands.forEach((isl) => guide(d(isl.world), '#c62f2f'));
    guide(d(s.causeway.axis, false), '#8a5a12');
    g.style.display = this.showSkeleton ? '' : 'none';
  }

  _syncLabels() {
    const g = this.layers.labels;
    if (!g.dataset.ready) {
      const s = this.scene;
      const items = [
        { name: '小瀛洲 · 三潭印月', at: [s.islands[0].centroid[0], s.islands[0].centroid[1] - 175] },
        { name: '湖心亭', at: [s.islands[1].centroid[0], s.islands[1].centroid[1] - 120] },
        { name: '阮公墩', at: [s.islands[2].centroid[0], s.islands[2].centroid[1] - 78] },
        { name: '苏堤', at: [-1060, 250] },
      ];
      items.forEach((it) => {
        const t = el('text', { class: 'ml2-label', 'text-anchor': 'middle', x: it.at[0], y: it.at[1] });
        t.textContent = it.name;
        g.appendChild(t);
      });
      g.dataset.ready = '1';
    }
    const px = 1 / this.camera.scale;
    g.querySelectorAll('.ml2-label').forEach((t) => {
      t.setAttribute('style', `font-size:${(13 * px).toFixed(2)}px`);
      t.setAttribute('stroke-width', `${(3.2 * px).toFixed(2)}px`);
    });
  }

  /* ------------------------------ 每帧 ------------------------------ */

  reliefK(scale) {
    const relief = RELIEF.shoreLift + RELIEF.levels[RELIEF.levels.length - 1];
    const k = RELIEF_PX / (relief * scale);
    return Math.max(1, Math.min(RELIEF.maxReliefK, k));
  }

  render() {
    const cam = this.camera;
    const v = cam.viewBox;
    this.svg.setAttribute('viewBox',
      `${v.minX.toFixed(1)} ${v.minY.toFixed(1)} ${v.width.toFixed(1)} ${v.height.toFixed(1)}`);
    const px = 1 / cam.scale;
    this.svg.style.setProperty('--ml2-px', px);

    // 地形抬升系数（远景保底）
    const K = this.reliefK(cam.scale);
    if (Math.abs(K - this._K) > 0.04) {
      this._K = K;
      this.geomNodes.forEach((n) => {
        n.node.setAttribute('d', this._emitD(n.subs, K));
      });
      this.clipNodes.forEach((c) => c.node.setAttribute('d', this._emitD(c.subs, K)));
      this._emitCanopy(K);
    }
    // 线宽：世界米，但有屏幕像素下限（远景步道不消失）
    const minW = 2.4 * px;
    this.geomNodes.forEach((n) => {
      if (!n.width) return;
      const w = n.edge ? Math.max(n.width + 2.6, minW + 2.2 * px) : Math.max(n.width, minW);
      n.node.setAttribute('stroke-width', w.toFixed(2));
    });

    // LOD
    const showDetail = cam.scale >= STYLE.lod.detail;
    const canopyOnly = cam.scale < STYLE.lod.canopyOnly;
    this.layers.canopy.style.opacity = canopyOnly ? '1' : (cam.scale < 1 ? '0.6' : '0.26');

    const margin = 300 / cam.scale;
    const visible = [];
    this.actors.forEach((item) => {
      let show = true;
      if (item.cls === 'detail' && !showDetail) show = false;
      if (item.grove !== undefined && canopyOnly && (item.size || 1) < 1.05) show = false;
      if (!show || item.x < v.minX - margin || item.x > v.maxX + margin ||
          item.y < v.minY - margin || item.y > v.maxY + margin) {
        item.node.style.display = 'none';
        return;
      }
      item.node.style.display = '';
      item.node.setAttribute('transform', spriteTransform(item, cam.scale, K));
      visible.push(item);
    });
    visible.sort((a, b) => a.y - b.y);
    const order = visible.map((it) => it.uid).join(',');
    if (order !== this.actorOrder) {
      const g = this.layers.actors;
      visible.forEach((it) => g.appendChild(it.node));
      this.actorOrder = order;
    }

    this._syncLabels();
    this.stats.actors = visible.length;
    this.stats.reliefK = K;
  }

  countNodes() {
    return this.svg.querySelectorAll('*').length;
  }
}
