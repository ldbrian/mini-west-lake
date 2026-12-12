/** 林地散树统计：确认棵数、格子数、路径长度，以及重复性（同种子必同结果） */
import { scatterForest } from '../src/core/forest-scatter.js';
import { SKELETON } from '../src/data/skeleton.js';

for (const cell of [80, 100, 120]) {
  const t0 = performance.now();
  const { trees, cells } = scatterForest(SKELETON.hills, { cell, min: 1, max: 3 });
  const ms = (performance.now() - t0).toFixed(1);
  let len = 0;
  trees.forEach(({ x, y, r }) => { len += `M${(x - r).toFixed(1)} ${y.toFixed(1)}a`.length + 40; });
  const again = scatterForest(SKELETON.hills, { cell, min: 1, max: 3 }).trees;
  const same = again.length === trees.length && again.every((t, i) => t.x === trees[i].x && t.y === trees[i].y);
  console.log(`cell=${cell}m  trees=${trees.length}  cells=${cells}  ~d=${(len / 1024).toFixed(0)}KB  ${ms}ms  deterministic=${same}`);
}
