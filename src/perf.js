/**
 * 性能压力测试
 * ------------------------------------------------------------------
 * 两种模式：
 *   viewport —— 元素分布在整个西湖范围，视口裁剪生效（真实使用场景）
 *   stress   —— 元素密集落在当前视口内，几乎全部可见（DOM 上限压力）
 *
 * 测试期间驱动相机做规律平移，逐帧采样 rAF 间隔，统计 FPS / P95 / 最差帧。
 */

const DEF_POOL = ['tree', 'tree', 'bench', 'lamp', 'sign', 'pickup'];

export class PerfHarness {
  constructor(camera, renderer) {
    this.camera = camera;
    this.renderer = renderer;
  }

  generate(count, mode = 'stress') {
    const view = this.camera.viewBox;
    const list = [];
    for (let i = 0; i < count; i += 1) {
      let world;
      if (mode === 'stress') {
        world = [
          view.minX + Math.random() * view.width,
          view.minY + Math.random() * view.height,
        ];
      } else {
        world = [
          (Math.random() - 0.5) * 5000,
          (Math.random() - 0.5) * 4000,
        ];
      }
      list.push({
        uid: `perf-${mode}-${i}`,
        defId: DEF_POOL[i % DEF_POOL.length],
        variant: 'default',
        world,
        px: 10 + Math.random() * 8,
        minScale: 0,
        maxScale: Infinity,
        layer: 'elements',
        rotation: 0,
      });
    }
    return list;
  }

  async run({ count = 1000, mode = 'stress', duration = 2500 } = {}) {
    const instances = this.generate(count, mode);
    this.renderer.setStressInstances(instances);
    // 预热：让 DOM 插入和样式计算稳定下来
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

    const frames = [];
    const start = performance.now();
    let last = start;
    const origin = { ...this.camera.center };
    const amplitude = 60 / this.camera.scale;

    return new Promise((resolve) => {
      const tick = (now) => {
        frames.push(now - last);
        last = now;
        const t = (now - start) / duration;
        this.camera.center.x = origin.x + Math.sin(t * Math.PI * 4) * amplitude;
        this.camera.center.y = origin.y + Math.cos(t * Math.PI * 2) * amplitude * 0.5;
        this.camera.onChange(this.camera);

        const elapsed = now - start;
        // 严重卡顿时 rAF 会被节流，至少采到 8 帧（上限 6 秒）才给出可信数值
        if (elapsed < duration || (frames.length < 8 && elapsed < 6000)) {
          requestAnimationFrame(tick);
        } else {
          this.camera.center = origin;
          this.camera.onChange(this.camera);
          resolve(this._summarize(frames, count, mode));
        }
      };
      requestAnimationFrame(tick);
    });
  }

  reset() {
    this.renderer.setStressInstances([]);
    this.camera.onChange(this.camera);
  }

  _summarize(frames, count, mode) {
    // 样本充足时丢弃前 5 帧预热；极端卡顿时保留全部样本
    const warm = frames.length > 10 ? frames.slice(5) : frames;
    if (!warm.length) return { count, mode, avgFps: 0, verdict: '无数据' };
    const sorted = [...warm].sort((a, b) => a - b);
    const avg = warm.reduce((a, b) => a + b, 0) / warm.length;
    const fps = 1000 / avg;
    return {
      count,
      mode,
      frames: warm.length,
      avgFps: Number(fps.toFixed(1)),
      p95FrameMs: Number((sorted[Math.floor(sorted.length * 0.95)] || 0).toFixed(1)),
      worstFrameMs: Number((sorted[sorted.length - 1] || 0).toFixed(1)),
      visibleElements: this.renderer.stats.visibleElements,
      domNodes: this.renderer.stats.domNodes,
      verdict: fps >= 45 ? '流畅' : fps >= 30 ? '可接受' : '卡顿',
    };
  }
}
