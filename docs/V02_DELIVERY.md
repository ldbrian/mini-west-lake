# V0.2 交付报告

日期：2026-12-10
本轮目标：为后续正式视觉素材的批量接入做好技术准备。

---

## 一、修改文件清单

### 新增文件

| 文件 | 用途 |
|---|---|
| `src/core/assets.js` | AssetRegistry：素材加载/缓存/去重/变体/占位/降级 |
| `assets/manifest.json` | 素材清单（6 个占位素材） |
| `assets/svg/tree.svg` / `tree-autumn.svg` / `tree-winter.svg` | 乔木 + 季节变体占位 |
| `assets/svg/willow.svg` | 垂柳占位 |
| `assets/svg/building.svg` | 普通建筑占位 |
| `assets/svg/landmark-pagoda.svg` / `landmark-pagoda-detail.svg` | 地标 + 焦点精细版占位 |
| `assets/svg/bridge.svg` | 石拱桥占位 |
| `assets/svg/marker.svg` | 交互标记占位 |
| `docs/V02_ARCHITECTURE.md` | 架构变化说明 |
| `docs/ASSET_GUIDE.md` | 素材接入与命名规范 |
| `docs/V02_DELIVERY.md` | 本报告 |

### 修改文件

| 文件 | 改动 |
|---|---|
| `src/config.js` | 新增 `LAYERS`（17 层配置）、`isVisibleAtLevel()`；`LEVEL_MASKS` 改为从 LAYERS 派生 |
| `src/core/renderer.js` | 图层配置化、素材接入、LOD 判定、焦点机制、图层显隐/透明度 API、背景与焦点层 |
| `src/main.js` | 装配 AssetRegistry、预加载、状态→素材同步 |
| `src/ui/controls.js` | 地标点击焦点、Esc 退出、图层面板、素材错误面板 |
| `src/data/registry.js` | `inst()` 加 `assetId`；地标/树挂 assetId；新增 5 个素材接入测试实例 |
| `index.html` | 图层面板、素材状态面板、焦点提示框、右侧面板堆叠容器 |
| `styles.css` | 图层/素材/焦点面板样式、焦点光圈动画、移动端抽屉适配 |
| `README.md` | 本轮能力说明 |

### 未改动（刻意保留）

`anchors.js`、`skeleton.js`、`geo.js`、`camera.js`、`state.js`、`perf.js`、`sample.html/css/js` 及所有既有文档。

---

## 二、测试结果

### 2.1 结构验证（无头 Chrome 154）

- 素材清单：**6/6 加载成功，0 错误**
- 图层：**17 层**（10 旧 + 7 新），焦点环/背景层就位
- 控制台错误：**0**
- `window.__westlake` 接口保持不变：`camera/state/renderer/perf/assets`

### 2.2 素材接入测试（本轮任务六）

在断桥一带放了 5 个外部素材实例，逐项验证：

| 检查项 | 结果 |
|---|---|
| 坐标正确 | ✅ 5 个实例的 transform 落在断桥世界坐标附近 |
| 锚点正确 | ✅ 树根/建筑底部对齐地面，无悬浮 |
| 缩放合理 | ✅ fixed / geographic / bounded 三种模式各自生效 |
| 层级正确 | ✅ `visibleZoomLevels:[2,3]` 在杭州/西湖层不渲染 |
| 遮挡正确 | ✅ 素材落在对应图层（greenery/buildings/infrastructure/poi） |
| 焦点机制 | ✅ 见 2.3 |
| 状态切换 | ✅ 见 2.4 |

截图证据：`.tmp/v02-desk-spring.png`（春）、`v02-desk-autumn.png`（秋）、`v02-desk-focus.png`、`v02-detail.png`。

### 2.3 焦点完整流程

| 阶段 | focus | 提示框 | 相机缩放 | 周围图层 | 焦点光圈 |
|---|---|---|---|---|---|
| 点击前 | null | 隐藏 | 0.45 | 1.0 | 无 |
| 点击断桥 | brokenBridge | 显示"断桥" | 1.4（动画） | 0.103 | r=43.7 |
| Esc 退出 | null | 隐藏 | 恢复 | 1.0 | 无 |

单一主焦点：`Renderer.focus` 单值存储，不可能多个地标同时突出。

### 2.4 状态→素材变体

| 检查 | 结果 |
|---|---|
| 春季 source | `assets/svg/tree.svg` |
| 秋季 source | `assets/svg/tree-autumn.svg` |
| 冬季 source | `assets/svg/tree-winter.svg` |
| 切换后 DOM cacheKey | 随之更新，素材替换生效 |
| 地理结构 | 切换前后坐标零变化 |
| 图层 API | `setLayerVisible`/`setLayerOpacity` 实测生效（1→0→0.4→1） |

---

## 三、性能测试对比（V0.1 → V0.2）

环境：无头 Chrome 154、1440×900、禁 GPU、同机同参数。

| 场景 | V0.1 | V0.2 | 说明 |
|---|---|---|---|
| 100 密集可见 | 60 fps | 60 fps | 持平 |
| 500 密集可见 | 60 fps | 60 fps | 持平 |
| 1000 密集可见 | 21.4 fps | 16.5 fps | 外部素材 SVG 结构略复杂，小幅下降（两者均在卡顿区） |
| 2000 密集可见 | 4.4 fps | 3.9 fps | 持平 |
| 1万视口分布 | 60 fps / 180 可见 | 60 fps / 161 可见 | 视口裁剪完好 |
| DOM 节点（1000） | 1218 | 1233 | +15，素材注册开销可忽略 |

**结论**：素材外部化几乎不增加运行时开销。**软上限维持 500 个同时可见元素**；总元素量通过视口裁剪与性能解耦（1 万总元素仍 60fps）。压测面板保留，接口不变。

原始数据：`.tmp/perf-results-v01.json` / `.tmp/perf-results-v02.json`。

---

## 四、验收标准对照

| Brief 验收项 | 状态 |
|---|---|
| 统一素材管理机制 | ✅ AssetRegistry + manifest |
| 清晰图层体系 | ✅ 17 层配置驱动，独立显隐/透明度 |
| 四级语义缩放 LOD | ✅ 语义层掩码 + 素材 visibleZoomLevels + 缩放阈值 |
| 单一地标焦点 | ✅ 点击/退出/弱化/精细素材 |
| 季节天气昼夜素材接口 | ✅ stateVariants + CSS 变量双通道 |
| 外部图片/SVG 接入 | ✅ SVG 文本注入 + PNG/WebP `<image>` |
| 缺失占位与失败处理 | ✅ 虚线占位框 + 错误面板 |
| 完整素材接入测试 | ✅ 5 类素材逐项验证 |
| 性能测试结果 | ✅ V0.1/V0.2 对比 |

---

## 五、遗留问题（诚实清单）

1. **PNG/WebP 只做了接入登记**：`<image>` 能渲染，但图片解码失败检测、多分辨率 srcset、懒加载未做。Brief 未要求，留待正式素材接入时补。
2. **焦点素材只有两档**：normal / focus，尚无远景/中景/近景多级 LOD。
3. **状态变体优先级固定**：多维组合 > 单维度 > default，不支持自定义。
4. **地图视觉风格未改**：本轮严格按"不重新设计视觉风格"执行，画面仍是 V0.1 基调。代表作视觉升级依赖正式素材到位。
5. **素材缺真实资源**：manifest 里全是占位素材，正式美术由 Brian 提供后按 `ASSET_GUIDE.md` 三步替换。

---

## 六、下一步（需 Brian 决策）

1. 提供正式素材后，按 `ASSET_GUIDE.md` 批量接入——建议先做 3–5 个基准组件定风格样板。
2. 确认是否要为地标补多级 LOD 素材（远景/近景）。
3. 移动端"压测"抽屉目前同时装图层/素材/压测三个面板，是否拆成独立 tab。
