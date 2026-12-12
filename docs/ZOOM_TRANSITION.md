# 缩放与素材过渡说明（V0.5.0）

这一轮只改相机、缩放交互、素材过渡和呈现规则；四档倍率没有变，也没有新增素材或产品功能。

## 1. 配置都放在哪里

| 内容 | 位置 |
| --- | --- |
| 四档倍率、层级名称、preset 中心 | `src/config.js` → `LEVEL_SCALES` + `LEVELS[].scale / preset` |
| 每档 safeArea、平移边界、参与标签竞争的 POI 类型 | `src/config.js` → `LEVELS[].safeArea / bounds / poiKinds` |
| 过渡时长、淡化窗口、错峰上限、滚轮合并阈值 | `src/config.js` → `TRANSITION` |
| 图层显隐（哪些层在哪档出现） | `src/config.js` → `LAYERS[].mask` |
| 三档素材的尺寸 / 锚点 / 像素目标 / 包围范围 | `assets/manifest.json` → `tiers: { S, M, L }` |
| 地标世界锚点、类型、优先级、标签 id | `src/data/registry.js` → `LANDMARKS` |

**倍率只有一份**：`LEVEL_SCALES = [0.010, 0.100, 0.45, 2.4]`，`LEVELS[].preset.scale` 引用它。组件里不写倍率数字。

## 2. 相机状态模型

`src/core/camera.js` 把「档位」和「动画中的倍率」拆开：

- `level`：当前目标档位，静止时唯一有效状态；
- `scale`：动画 / 手势中的连续倍率；
- `transition`：`{ active, from, to, t }`；
- `gesture`：捏合起点（出发档、起始倍率、起始中心）；
- `temporary`：标注 / 压力测试的临时构图，用户一操作就解除。

静止时 `scale === LEVEL_SCALES[level]`（严格相等，不做近似）。动画用 `easeInOutCubic`，单档 540ms，中心与倍率同步插值、倍率走对数空间。系统开启「减少动态效果」时降到 90ms，目标状态不变。`duration=0` 同步落终态，供程序预设和测试使用。

**吸附**：松手时按 `log(scale/startScale)` 判方向，幅度小于 `gestureEpsilon=0.035` 回原档，否则只进相邻档——一次手势最多跨一档。动画中再次缩放时，以当前画面上占主导的档为新起点，不排队旧动画、不跳回起点。

## 3. 三档素材如何过渡

过渡进度按对数倍率算，不按动画时间：

```text
t = log(currentScale / scaleFrom) / log(scaleTo / scaleFrom)
```

淡化窗口 `0.40–0.70`（`TRANSITION.fadeStart / fadeEnd`），窗口内用 smoothstep 交叉淡化；窗口外旧档完全不透明或新档完全不透明，所以到达目标档时不再有可见切换。反向缩放用同一套函数，透明度随进度倒退。

`renderer._syncLandmarks()` 给每个地标三个槽：

- `data-slot="a"` 淡出档；
- `data-slot="b"` 淡入档；
- `data-slot="fallback"` 素材未就绪时的内联符号。

外层节点只做世界坐标 `translate`，缩放下沉到各档自己的 `scale(k)`，因此新旧档共用同一个锚点。淡出槽 `pointer-events: none`，不会误触。只有 A/B 两档参与渲染，第三档不常驻。目标档素材未解码完成时不淡化，继续用旧档 / 回退图形，不留空白。

从疆域层进入西湖层时没有旧素材，地标按优先级错峰淡入，总错峰 ≤ `TRANSITION.staggerMs`（240ms）。标签单独节点、固定屏幕字号，过渡中压到 0.55 透明度，不与素材同时跳变。

## 4. 不同元素的缩放规则

- **地理骨架**（水岸、道路、步道、区域）：连续缩放，不换素材；道路线宽按屏宽补偿（远景 3px → 近景 10px）。
- **地图物体**（地标、桥、建筑、游船）：随地图缩放，三档交叉淡化。
- **树木与装饰植被**：随地图缩放，密度按语义层淡入淡出。
- **功能图标**（集合点、上车点、入口、码头）：基本保持屏幕尺寸，只切显隐 / 透明度 / 选中态。
- **文字标签**：独立字号，单独淡入淡出，不随地图等比放大；按 `LEVELS[].poiKinds` 分级，碰撞时低优先级先隐藏。
- **路线**：几何随地图缩放，线宽做补偿。

## 5. 交互与构图

- 滚轮 / 触控板连续事件合并（`wheelIdleMs=110`）后走一次 `stepLevel()`；双击同样逐级；层级按钮可直接选层；一次不跨多档。
- 双指捏合连续跟手，捏合中心的世界坐标保持在双指中心下方；单指平移连续、不吸附。
- 每档有 `bounds`，平移允许 15% 边缘越界回弹；点击地标进细节层时用 `safeArea` 把目标放进剩余区域中心，右侧面板与底部卡片不遮焦点。
- 窗口尺寸 / 横竖屏变化只重算构图与边界，档位和世界中心保留。
- 键盘：`1–4` 切档、`+/-` 逐级、`0` 回西湖全景、方向键平移、Esc 退出焦点。顶栏有「西湖全景」入口。

## 6. 选中状态与统计

- 选中的地标跨档位保持；`interaction` 层在 L1–L3 都可见，缩回全景仍能看到位置。
- 淡出中的素材不响应点击，只有当前有效档可交互。
- HUD 分开显示「可见实例 / 注册实例 / DOM 节点」，不再混成一个数。用户侧只显示层级（如 `3 / 4`），不显示内部倍率。
- `?debug=1` 打开右下角调试叠层：当前档、目标档、连续倍率、过渡进度、中心、三类统计和帧率；正式界面隐藏。

## 7. 新增一个地标要改什么

1. `src/data/registry.js` 的 `LANDMARKS` 加一项：`id`、`type: 'landmark'`、`name`、`lonlat`、`labelId`、`px`、`designSize`、`priority`、`assetId`，以及素材缺失时的内联 `svg`。
2. `assets/manifest.json` 加同 `assetId` 的条目：`source` 指 M@2x，`tiers` 写 S/M/L 各自的 `source / width / height / anchorX / anchorY / defaultPx / bounds`，`focus.source` 指 L@2x，`visibleZoomLevels: [1, 2]`。
3. 图片放进 `assets/pack/landmarks-v05/`，命名沿用 `<id>_<S|M|L>@<1x|2x>.png`。
4. 渲染器、相机、交互层**不用改**。素材里不要烘焙文字，文字走标签节点。

## 8. 验收证据

- 连续录屏：`docs/zoom-walkthrough.mp4`（12.6 秒 / 24 fps / 302 帧，1440×900）。覆盖逐级进入与返回、滚轮合并、双击、捏合跟手、中途反向、松手吸附、回全景。
- 帧率与长任务：`docs/zoom-perf.json`。桌面 1440×900 平均 43.5 fps / P95 50 ms / 最差 66.7 ms；移动视口 390×844 @2x 平均 60 fps / P95 16.7 ms；两者长任务均为 0。
- 测试环境：Chrome 154 headless / Windows；移动端为无头视口模拟（存在 500px 布局下限），**不是真机数据**。
- 采样日志：`.tmp/walkthrough/meta.json`（每步标签、状态与错误数），全程 0 console 错误。

## 9. 已知取舍

- `goToLevel` 的层级按钮可直接跨层选档；滚轮 / 双击 / 捏合 / 逐级按钮才受「一次一档」约束。
- 三档地标素材共 9 张 @2x，体量很小，因此相邻档预取按初始档选择，焦点卡用到的 L 档在点击时单独取。
- `temporary` 构图（校准模式、压力测试）不新增可停留档位；用户手动缩放 / 平移后回到吸附规则。
- 本轮不做地图旋转、实时数据、完整路线推荐或新素材批量生产。
