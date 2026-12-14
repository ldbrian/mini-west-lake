# 西湖地图 · 底层框架原型

代表作项目第一阶段的可运行地基。目标不是画完整西湖，而是验证一套**可扩展的矢量地图架构**：统一坐标系、四层语义缩放、图层、元素注册表、状态切换与渲染性能。

**当前版本 V0.5.0**：四档缩放改成**四个可停留的语义层级**，倍率不变但中间倍率只在动画 / 手势中短暂经过，松手按对数吸附到档位。相机把 `level` 与连续 `scale` 拆开（`src/core/camera.js`），滚轮 / 双击逐级、双指捏合跟手、一次手势最多跨一档；三档地标素材按 `t = log(scale/from)/log(to/from)` 在 40%–70% 区间交叉淡化，共用同一世界锚点，到达档位无硬切。四档配置、淡化窗口与新增地标接入方式见 [缩放与素材过渡说明](docs/ZOOM_TRANSITION.md)。录屏见 `docs/zoom-walkthrough.mp4`。

**V0.4.1**：三个标志性素材换成 `xihu-landmarks-v0.5-tiers`（透明 PNG，S/M/L 三档）。断桥、雷峰塔、曲院风荷不再只有一张固定图：02 层用 S（简笔）、03 层用 M（标准），点击聚焦用 L（完整）做信息卡头图。@2x 作绘制源按逻辑尺寸显示，锚点按各档重新标定；旧的 v0.1 WebP 已无引用。渲染管线只加了 `tiers` 档位选择，素材替换仍只改清单与文件。

**V0.4.0**：大片绿色不再只是色块。在湖岸/堤树之外，新增第三类树位：**山体林相 + 草坪/公园面按面积稀疏撒点**（`src/data/tree-placement.js`，625 棵），用 evenodd 避开铺装广场洞，并与既有树保持 45 m 间距。全图 942 棵树，逐点复核仍 **0 落水**；中景能看到零星小树，近景不成花纹。见 [底图接入报告第 8 节](docs/BASEMAP_INTEGRATION.md)。

**V0.3.9**：树不再落水。旧的手写树位 81 棵里有 38 棵压在湖面上；现在按底图水域环与堤身绿带生成 317 棵树位（`src/data/tree-placement.js`）：湖岸每 120 m 一棵、沿局部外法向退到陆地，苏堤/白堤每 75 m 一组退到绿带，逐点做 point-in-polygon 复核，**0 棵落水**。L2 只露 1/4 避免锯齿，L3/L4 全量出现。

**V0.3.8**：把地图上的树收成**一种**。删除 v0.3.5 以来的「树冠圆点」整层（一万五千棵三条 path），也把断桥—白堤 4 棵带抠图残留的 WebP 柳树换成 SVG `willow.svg`；现在只剩 `registry.js` 采样布点的 SVG 小树实例。树冠加左上高光、收淡投影，四季与夜间统一走 `--tree-crown*` 变量。

**V0.3.7**：把「路看不见」修掉了。根因不在坐标，在对比度：单层 `#b6b8ac` 的细灰线放在米白地面与浅绿草坪上只差一档明度，全景下就是一层灰雾。改成**双层线**（暖灰路肩 + 近白路面）、**把地面压深半档**让白路面浮起来、**线宽按缩放分四档**；道路数据扩到 12 条并做 Catmull-Rom 平滑，推岸改到**平滑之后**执行（旧顺序会把曲线重新甩回水里），并对全部水面环生效。自检 4 200+ 采样点 0 入水。见 [底图接入报告第 10 节](docs/BASEMAP_INTEGRATION.md)。

**V0.3.6**：把「树站在哪」这件收尾了。堤从一条 6 px 棕线升级成有宽度的**堤身**（两侧绿带 + 中间步道），宽度不是拍的——沿堤轴每 5 m 向两侧打射线，量到「进水面」为止，那个距离就是堤宽，所以堤身与湖岸严丝合缝；同时从底图提了一层**草坪/公园绿地**多边形（43 块、32 km²），树终于是长在草地上，而不是浮在水里或米色纸面上。见 [底图接入报告第 9 节](docs/BASEMAP_INTEGRATION.md)。

**V0.3.5**：树改成**按底图提取的真实树位逐棵重绘**（15 041 棵），不再用平铺纹样——「一排排沿堤的树」是真的排布，眼睛认不出重复周期。树冠 3.0–5.2 m，三条 path 承载全部树（DOM 只多 3 个节点），绿/水色同步向底图靠。见 [底图接入报告第 8 节](docs/BASEMAP_INTEGRATION.md)。

**V0.3.4**：林相改成「一棵棵小树」的树点纹样 + 更饱和的绿（后被 V0.3.5 取代——纹样重复感无法消除）。

**V0.3.3**：接入真实栅格底图（`assets/basemap`），但**没有**把它当产品底图铺上去——而是当作几何真源，重提取了湖岸、岛屿、苏堤白堤与山体林相，替掉了 v0.1 的手工平滑骨架。水域/岛屿/堤岸精度由「数十至数百米」收敛到 **±10–15 m**。底图本身以「底图参考」图层留在应用里（默认关闭、带 ODbL 署名、可一键校准）。

**上一版 V0.2**：在 V0.1 地基上升级为「可承载外部高质量素材」的渲染框架——素材注册表（AssetRegistry）、17 层配置驱动图层、语义 LOD、单一地标焦点、季节/天气/昼夜素材变体。见 [V0.2 交付报告](docs/V02_DELIVERY.md)。

## 运行

零依赖，无需 `npm install`，需要 Node 18+：

```bash
node serve.js
# 浏览器打开 http://127.0.0.1:4173
```

`serve.js` 只做静态文件 + 两个本地写回接口（`/api/calibration`、`/api/lab-overrides`），
没有框架也没有打包器。

| 页面 | 说明 |
| --- | --- |
| `index.html` | 正式矢量地图（四档语义缩放、图层、地标） |
| `lab.html` | 微缩视觉实验页：全湖岸带、六分区植被、苏堤六桥、环湖四路（含湖滨路；视角 7 全湖 / 8 苏堤） |
| `lab2.html` | 实验页第二版（同一套相机与场景，用于 A/B 对照） |
| `calib.html` | 坐标校准页：拖道路控制点 / 地标框 / 自定义点位，保存写回 `src/data/lab-overrides.json` |

### 关于底图

`assets/basemap/` 下的栅格是 **OSM 衍生底图（© OpenStreetMap contributors, ODbL）**，
在本项目里只作「几何提取源 + 本地校准基准」，不作为产品底图。按《测绘法》与地图审核要求，
境外地图数据不能作为国内地图产品的底图对外发布，因此**底图不随本仓库分发**（见 `.gitignore`）。

缺少底图时项目照常运行：矢量地图、实验页、校准页都不依赖它，只有 index.html 里
「底图参考」图层会加载失败（该图层默认关闭）。要恢复校准对照，把自己的底图按
`docs/BASEMAP_INTEGRATION.md` 的投影约定放回 `assets/basemap/` 即可。

微缩实验页（`lab.html` / `calib.html`）的**水面、岛屿、环湖道路几何**已改用
`src/data/osm/` 下的 OSM 矢量快照（`relation/2308774 西湖` + 6 条环湖路 way）构建，
产物是 `geo-water-osm.js` / `roads-osm.js`。**同样只作内部几何基准**：正式地图
（`index.html`）没有切到这套数据，对外发布前必须换成腾讯地图 / 高德 / 天地图重采样
（约束见 `docs/FULL_LAKE_FILL_REPORT.md` §8.7）。为什么放弃「底图像素提取」见同文 §8.1。

## 操作

| 操作 | 效果 |
| --- | --- |
| 滚轮 | 以鼠标位置为锚点平滑缩放，连续穿过四个语义层 |
| 拖拽 | 平移地图 |
| 左侧层级按钮 / 数字键 `1`–`4` | 离散跳转到对应层，0.9 秒动画 |
| 右侧状态面板 | 切换季节、天气、昼夜（改主题变量 + 替换素材变体） |
| 点击地标 | 进入单一焦点：平滑靠近、周围弱化、显示精细素材；Esc 退出 |
| 图层面板 | 勾选/拖动滑块，独立控制每层显隐与透明度 |
| 素材状态面板 | 查看素材清单加载错误与降级提示 |
| 性能压测面板 | 选元素数量与分布模式，采样约 2.5 秒 |
| 方向键 | 平移地图 |
| 移动端底部 tab | 层级 / 状态 / 压测三个抽屉，点遮罩收起；选层级后自动收起 |

URL 参数可预设视图，便于分享与自动化截图：

```
http://127.0.0.1:4173/?level=3&season=autumn&weather=rainy&time=night
```

画风：默认给林相铺「一棵棵小树」纹样 + 更饱和的绿（屏幕尺寸恒定，见 `docs/BASEMAP_INTEGRATION.md` 第 8 节）；加 `&art=flat` 退回纸面平涂对照。

浏览器控制台可通过 `window.__westlake` 直接访问 `camera / state / renderer / perf / assets`。

## 目录结构

```
.
├── index.html              页面骨架与 UI 面板
├── styles.css              主题变量 + 图层样式 + 响应式
├── lab.html                微缩视觉实验页（全湖铺填 / 六桥 / 环湖三路）
├── lab2.html               实验页第二版（A/B 对照）
├── calib.html              坐标校准页（拖点改位置，保存写回）
├── sample.html             高完成度视觉样板（纸上湖山方向）
├── sample.css / sample.js  样板样式与程序化矢量场景
├── serve.js                零依赖静态服务器
├── assets/                 外部素材（V0.2）
│   ├── manifest.json       素材清单（唯一注册入口）
│   ├── basemap/            真实栅格底图 v0.1（校准基准，非产品底图）
│   │   ├── basemap.json    投影原点 / viewBox / 分辨率清单
│   │   ├── westlake-base-*.webp   2048 / 4096 / 8192 三档
│   │   └── tiles/          32×35 张 256px 瓦片
│   ├── svg/                通用矢量素材 + 占位素材
│   ├── tiles/              地理基础素材（预留）
│   ├── buildings/          普通建筑素材
│   └── landmarks/          特色地标素材
├── src/
│   ├── config.js           世界坐标基准、四层语义缩放、LAYERS 图层表、LOD 判定
│   ├── geo.js              经纬度投影与平滑矢量路径
│   ├── main.js             入口组装（含 AssetRegistry 装配）
│   ├── perf.js             压力测试工具
│   ├── data/
│   │   ├── anchors.js      真实地理锚点唯一真源（文保碑 + 腾讯 POI）
│   │   ├── geo-extracted.js 底图提取的几何（自动生成，勿手改；v0.3 用，lab 已不引用）
│   │   ├── geo-water-osm.js OSM 真值水面 + 岛屿（自动生成，lab 用）
│   │   ├── roads-osm.js     OSM 真值环湖四路中心线（自动生成，lab 用）
│   │   ├── osm/             OSM 原始快照（构建离线，不联网）
│   │   ├── skeleton.js     骨架矢量（水域/岛/堤/林相取自提取结果）
│   │   ├── registry.js     元素定义、地标组件、实例列表（支持 assetId）
│   │   ├── calibration.js  人工标注的坐标覆盖表（渲染时优先于原值）
│   │   ├── calibration.json 标注结果（标注模式写回，稀疏只记改过的点）
│   │   └── pois.js         地点/入口/集合点/上车点/码头/路线（与地图元素分离）
│   ├── core/
│   │   ├── camera.js       viewBox 相机、锚点缩放、层级动画与权重
│   │   ├── state.js        季节/天气/昼夜状态层
│   │   ├── assets.js       AssetRegistry：加载/缓存/去重/变体/占位/降级
│   │   ├── basemap.js      底图图层：三级分辨率 + 瓦片视口裁剪
│   │   ├── label-layout.js 屏幕空间避让：符号去重 + 标签四位择优（纯函数）
│   │   └── renderer.js     图层权重、元素虚拟化、素材接入、焦点、固定屏幕尺寸
│   └── ui/
│       ├── controls.js     交互、HUD、压测面板、焦点、图层面板、校准视图
│       └── annotate.js     标注模式（拖动改坐标、偏移对比、写回项目）
├── tools/
│   ├── export-terrain.mjs    地形层导出器（SVG + 坐标范围 + 栅格化命令）
│   ├── check-positions.mjs   点位自检（落水/离岸距离，读标注覆盖表）
│   ├── extract-geometry.mjs  底图几何提取器（水/岛/堤/林相 → 世界坐标；2026-12-12 起退役）
│   ├── build-geo-osm.mjs     OSM 水面环 → geo-water-osm.js（拼环/投影/RDP 2.5 m/面积闸门）
│   ├── build-roads-osm.mjs   OSM 道路 way → roads-osm.js（拼链/重采样/双幅取中/闭环对折）
│   ├── extract-trees.mjs     底图树位提取器（v0.3.8 起停用留档，产物不接入应用）
│   ├── extract-green.mjs     底图绿地提取器（草坪/公园/湖滨绿带 → 多边形）
│   ├── build-causeways.mjs   堤身形体生成器（量水隙得堤宽 → 绿带 + 步道）
│   └── forest-stats.mjs      散树统计（旧随机方案，留作对照）
├── exports/                导出产物（地形底图，见 EXPORT_TERRAIN.md）
└── docs/
    ├── ARCHITECTURE.md     架构说明（V0.1）
    ├── ELEMENT_REGISTRY.md 元素注册表示例
    ├── PERF_REPORT.md      性能测试结果（V0.1）
    ├── GEO_DATA_SOURCE.md  坐标来源、精度与升级路径
    ├── NEXT_STAGE.md       下一阶段素材生产清单与风险
    ├── REVIEW_RESPONSE.md  截图评审逐条回应
    ├── V02_ARCHITECTURE.md V0.2 架构变化说明
    ├── ASSET_GUIDE.md      素材接入说明与命名规范
    ├── V02_DELIVERY.md     V0.2 交付报告（本轮总览）
    ├── EXPORT_TERRAIN.md   地形底图导出说明（坐标范围 / viewBox / 复导方式）
    ├── BASEMAP_INTEGRATION.md  底图接入与骨架校准报告（V0.3 总览）
    ├── POSITION_CALIBRATION.md 点位校准（标注模式用法、覆盖表机制、自检）
    ├── DECLUTTER.md        点位拥挤的处理（一处一点、优先级、屏幕空间避让）
    └── V01_ASSET_PACK_INTEGRATION.md  西湖素材包 v0.1 接入报告与质量评审
```

## 交付物索引

1. **可运行框架原型** — 本目录，`serve.js` 启动
2. **架构说明** — [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
3. **元素注册表示例** — [docs/ELEMENT_REGISTRY.md](docs/ELEMENT_REGISTRY.md)
4. **性能测试结果** — [docs/PERF_REPORT.md](docs/PERF_REPORT.md)
5. **下一阶段清单** — [docs/NEXT_STAGE.md](docs/NEXT_STAGE.md)
6. **视觉样板** — `http://127.0.0.1:4173/sample.html`（确认风格后再批量生产）
7. **坐标来源与精度** — [docs/GEO_DATA_SOURCE.md](docs/GEO_DATA_SOURCE.md)
8. **评审回应** — [docs/REVIEW_RESPONSE.md](docs/REVIEW_RESPONSE.md)
9. **V0.2 交付报告** — [docs/V02_DELIVERY.md](docs/V02_DELIVERY.md)（修改清单、测试结果、性能对比、遗留问题）
10. **V0.2 架构变化** — [docs/V02_ARCHITECTURE.md](docs/V02_ARCHITECTURE.md)
11. **素材接入指南** — [docs/ASSET_GUIDE.md](docs/ASSET_GUIDE.md)（正式素材到位后按此接入）
12. **素材包 v0.1 接入报告** — [docs/V01_ASSET_PACK_INTEGRATION.md](docs/V01_ASSET_PACK_INTEGRATION.md)（首波正式素材已接入，含质量评审与坐标修正）
13. **地形底图导出** — [docs/EXPORT_TERRAIN.md](docs/EXPORT_TERRAIN.md)，产物在 `exports/`（viewBox `-3594 -2979 5910 6105`，1 px = 3 m，1970×2035；左上 120.107627/30.272941，右下 120.169083/30.217729）
14. **底图接入与骨架校准** — [docs/BASEMAP_INTEGRATION.md](docs/BASEMAP_INTEGRATION.md)（底图为何不当产品底图、几何提取管线、十景碑残差表、遗留项）
15. **点位校准工具** — [docs/POSITION_CALIBRATION.md](docs/POSITION_CALIBRATION.md)。顶栏「⊕ 校准点位」或快捷键 **A** 进入（`?annotate=1` 直链）；拖动 / 方向键 / 直接输经纬度三种改法，保存写回 `src/data/calibration.json`；`node tools/check-positions.mjs` 复检（当前 **17 点全部通过**）。
16. **点位避让（去拥挤）** — [docs/DECLUTTER.md](docs/DECLUTTER.md)。断桥口从 6 个图元压到 3 个；符号按优先级让位、标签四位择优、放大自动复现；`renderer.declutterEnabled` 可开关做前后对照。
17. **树形统一 + 林地稀疏树** — 见 [docs/BASEMAP_INTEGRATION.md 第 8 节](docs/BASEMAP_INTEGRATION.md)。`src/data/tree-placement.js` 生成 942 棵树位：湖岸/堤身按几何采样（317 棵），山体林相与草坪/公园面按面积稀疏撒点（625 棵，evenodd 避开洞），全部逐点复核不落水；素材为 `assets/svg/tree.svg` / `willow.svg`，四季/夜间走 `--tree-crown*`。原「树冠圆点」整层与底图提取产物只留档、不接入应用。
18. **堤身与草坪面（树不再浮在水上/纸上）** — 见 [docs/BASEMAP_INTEGRATION.md 第 9 节](docs/BASEMAP_INTEGRATION.md)。`tools/build-causeways.mjs` 沿堤轴每 5 m 向两侧打射线、量到进水面为止，把「水隙宽度」当成堤宽 → `src/data/causeway-shapes.js`（绿带多边形 + 中间步道）；`tools/extract-green.mjs` 把草坪/公园/湖滨绿带提成多边形 → `src/data/green-extracted.js`（43 块，32 km²，含铺装广场的洞）。
19. **道路可见性重做（双层线 + 平滑后推岸）** — 见 [docs/BASEMAP_INTEGRATION.md 第 10 节](docs/BASEMAP_INTEGRATION.md)。`src/data/skeleton.js` 的 `roadSpecs` 扩到 12 条，`roadPath()` = Catmull-Rom 平滑 → 逐点推离水面（局部法向 45 m）→ 软化 → 补推；`styles.css` 的 `.road-case` / `.road-fill` 双层线 + `--road-w` 按缩放分档；杨公堤按 `causeway: true` 跳过推岸。`tools/extract-roads.mjs` / `snap-roads.mjs` 是三条提取路线的留档，产物已删、不接入应用。
20. **地标素材替换（v0.5 分层包）** — `assets/pack/landmarks-v05/` 18 张透明 PNG（3 地标 × S/M/L × @1x/@2x）；`assets/manifest.json` 的 `tiers` 描述尺寸/锚点/像素，`src/core/assets.js` 的 `contentOf(assetId, state, tier)` 按档取源，`renderer._syncLandmarks()` 按语义层选 S/M、聚焦选 L；焦点卡头图自动走 L 档。旧 WebP 留档但已无引用。
21. **离散缩放与素材交叉淡化** — 见 [docs/ZOOM_TRANSITION.md](docs/ZOOM_TRANSITION.md)。`src/config.js` 集中四档倍率 / 边界 / safeArea / 淡化窗口；`camera.js` 分离 `level` 与连续 `scale`，松手对数吸附、一次最多跨一档、动画中断从当前画面重定向；`renderer._syncLandmarks()` 用 A/B 双槽按 40%–70% 窗口交叉淡化；交互合并滚轮、双击逐级、双指跟手，选中跨档保持。录屏 `docs/zoom-walkthrough.mp4`、帧率 `docs/zoom-perf.json`。
22. **整图几何重建（实验页水面 / 岛屿 / 道路改用 OSM 矢量真值）** — 见 [docs/FULL_LAKE_FILL_REPORT.md 第 8 节](docs/FULL_LAKE_FILL_REPORT.md)。像素提取全图 IoU 仅 0.8942、含 0.27 km² 伪岛、主环东界凸出真实岸线 450 m，已退役；改由 `relation/2308774 西湖` 构建主湖 832 点 / 6.512 km²、24 岛、环湖四路 12.38 km；杨公堤用「闭环对折取中点」得到两条车道之间的真中线。合规边界见同文 §8.7。
23. **第二波地标（wave2-f）** — 见 [docs/WAVE2_LANDMARKS.md](docs/WAVE2_LANDMARKS.md)。雷峰塔 152 m、保俶塔 114 m、平湖秋月御书楼 27.4 m 三座立牌 + 24×12 m 观景平台（ends 定标，侧壁 4.63 m = 陆地挤出）+ 复用断桥碑亭的御碑亭。御书楼从建议 1.6 收到 0.72 的原因、平台在 OSM 里的实测尺寸、四个灰框的世界坐标都在文中。
24. **第三波地标（wave3-g）** — 见 [docs/WAVE3_LANDMARKS.md](docs/WAVE3_LANDMARKS.md)。西泠印社华严经塔 76 m、岳王庙门楼 57×85 m 两座立牌，花港观鱼红鱼池（43×29 m 贴地下沉，新增 `flat` 定标通路：`k = size_m / 素材 rim 外框`），两处复用断桥碑亭的御碑亭，柳浪闻莺 187 株沿湖垂柳带（±500 m、离水 ≤15 m 两排）。七处占位框至此全部有实物。**红鱼池真面积约 1 万 m²（品字形三池），是当前假设尺寸的 8 倍**，OSM 无命名轮廓，推荐落位与重出参数见文中第 2 节。
25. **产品外壳（改名 + 缩放尺 + 地标目录）** — 见 [docs/PRODUCT_SHELL.md](docs/PRODUCT_SHELL.md)。`lab.html` 更名为《西湖没有正门 / 一个可以慢慢逛的微缩西湖》；素材策略 A/B/C/D 从界面撤下（默认 D），与骨架、统计、校准入口一起收进 `?dev=1`（或按 **h**）的调试面板，截图不再出现测试字样。视角拆两件：**缩放尺**（0.20→5.00 对数五档，每格标 px/m，读数「一屏多少米」）+ **地标目录**（10 条环湖顺序，点一条飞到该地标，`aim` 把塔尖抬进画面）。
26. **沿湖道路车辆（vehicles-j）** — 见 [docs/VEHICLES.md](docs/VEHICLES.md)。41 辆（私家车 20 / SUV 8 / 出租 6 / 公交 3 / 观光车 4）跑在**已有的** `scene.roads` 上（北山街 / 南山路 / 杨公堤 / 湖滨路 12.38 km，本次没新增道路层）；靠右 1.8 m 车道、22 条有向车道、公交与观光车走 9 段 11.8 km 闭环；8 向贴图不旋转、与树/船同一 y 队列、同(车型,航向)只注册一次 symbol；全湖档整层隐藏。验收：41 辆 0 落水、最小净距 7.2 m、全湖 52 / 近景 60 FPS。
27. **车船放大 + 渲染热路径提速** — 见 [docs/PERF_PASS.md](docs/PERF_PASS.md) 与 [docs/VEHICLES.md](docs/VEHICLES.md) §1.5。动态物加「投影放大」：`boost = clamp(minPx/(refLen×scale), sizeBoost, boostMax)`，车 2.4×（远档补到 4.2×）、船 1.8×（远档 3.2×），同队共用倍率所以相对大小不变。渲染改为**静态层只排一次**、transform 缓存、倍率无关项跳过、相机事件合并 rAF、DOM 计数只在调试面板：`render()` 单次 33–40 ms → **0.5–1.2 ms**，同步拖拽 8 FPS → 25 FPS，空闲 52/46/36/60/60/60 FPS（0.20→5.0 六档）。
28. **岳王庙西侧水陆重叠修复** — 见 [docs/WATER_LAND_FIX.md](docs/WATER_LAND_FIX.md)。岸带外环原按质心径向外扩 260 m，在西岸深凹湾整段翻回湖面，evenodd 顶面把水填成草地、侧裙留下横切水渠的土墙；叠加岸带盖住小水面，看起来像「船在陆地上开」。外环改星形化（720 角度箱取最大半径，台地宽 24 m），新增 `ml-land-clip`（全部 47 个水面路径取反）裁岸带顶面/裙边/阴影，顶面与陆地同色。外环–内环交叉 64 → 48（残余均为局部小折角且被裁剪兜底）；四方位六档截图水陆连续、船均在水上，帧率持平（空闲 52 / 拖拽 32 FPS）。
29. **全局地形一致性审计** — 见 [docs/TERRAIN_AUDIT.md](docs/TERRAIN_AUDIT.md) 与 `docs/lab-shots-terrain/`。查出并修掉四类实质错误：① 植被净空只查主湖，19 个树/石/灌木长进西岸小水面（岸树 954→854，落水归零）；② 星形外环的跨湾弦给草地留下一道 4.8 m 棕色土墙（裙边只保留水岸内环）；③ 岸带内环与水面 path 用两套平滑参数，裁剪后露出色块台阶（共用一次 `smoothWaters`）；④ 船导航用旧提取岸线，与渲染 OSM 岸线最大差 466 m，小船擦岸（导航改读 `scene.waterRingSmooth`）。全湖＋四方位近景七张复核；船位 112 样本落水 0，`render()` 0.1–3 ms、拖拽 33.7 FPS、0 异常。
30. **拖拽 / 缩放性能第二轮** — 见 [docs/PERF_GESTURE.md](docs/PERF_GESTURE.md) 与 `docs/lab-shots-perf/`。重新定位发现瓶颈不是 JS（2 ms/帧）而是 SVG 光栅化：18 个植被素材的 850 个同色图元合并成 104 条 path（保留 CSS 变量换色）；拖拽、滚轮、相机动画期间整张 SVG 提成合成层，只做 CSS transform，松手/落位再写回真实相机状态；四边加 120 px 冗余画布防露底。全湖拖拽 **7.1 → 60.3 FPS**、滚轮 **20.8 → 60.4 FPS**、地标飞行 **15.8 → 51.7 FPS**、空闲 60.2 FPS；还原样 11 张截图 + 四模式/地标跳转冒烟 0 异常。
31. **图层缓存：拖拽不再每次重绘** — 见 [docs/LAYER_CACHE.md](docs/LAYER_CACHE.md) 与 `docs/lab-shots-cache/`。用户提出「加载一次、后面用缓存」；实测位图烘焙要 350–950 ms 比一次重绘的 144 ms 更慢，遂改为缓存浏览器已光栅化的 SVG 图层：画布冗余 120 → 500 px 作缓存容量，冻结 viewBox 后平移只累计 CSS transform（相机 silent 同步），逼近 340 px 边界或缩放/飞行时才回写。决定性实验：纯 CSS 变换 40 帧 **0 个长任务**，每帧改 viewBox 则 51–66 ms。连续 5 次拖拽的 render 次数 **5+ → 2**，松手帧不重绘（停手 420 ms 后合并回写，船车定格期随之恢复）；拖拽/滚轮 60 FPS，回写前后画面差异 0.02%（仅船车位移），7 张截图 + 四模式/地标跳转 0 异常。
32. **船车降速与节拍调优** — 见 [docs/SPEED_TUNING.md](docs/SPEED_TUNING.md)。反馈「像赛车」属实：×10 时私家车 300 km/h、大船 80 km/h、近景一秒跑 7 个车身。倍率降到 **×3**（车 90、大船 24 km/h），并按「跳步不超过旧值」放宽动态同步节拍（0.5/0.24/0.09 → 0.6/0.32/0.14 s）。帧率不变，但每帧跳步 6.8 px → 2.8 px，中景重绘 11 → **7 Hz**、湖岸 4.2 → **3.1 Hz**——这是速度调整带来的真实性能收益。停站时间按真实秒保持不变；落水 0/112、四模式 0 异常、拖拽 60.3 / 滚轮 59.4 / 飞行 51.7 FPS。
33. **杨公堤桥与西泠桥补建** — 见 [docs/BRIDGES_EXTRA.md](docs/BRIDGES_EXTRA.md) 与 `docs/lab-shots-bridges/`。杨公堤 6 段 OSM `bridge=yes` 路原来只是连续路面压过水渠，看不出桥；孤山西北到北山街则真的断开。新增 `EXTRA_BRIDGES`（3 座杨公堤桥 + 西泠桥），走苏堤桥同构的 bridge actor 管线（`bridgeEnds` 定标、不旋转），用通用小桥素材自带桥台与拱下水影把路面读成断开——不改 `rd.path`，车辆车道与校准页链路零侵入。桥位按 OSM way 与水面求交校准；D 模式 actors 1737 → 1741，四模式 0 异常，性能持平（拖拽 59 FPS、render 0.1–2.5 ms）。
34. **四座桥改朝向（v5 素材）** — 见 [docs/BRIDGES_EXTRA.md](docs/BRIDGES_EXTRA.md)。用户截图指出「位置对了，但方向不对」：上一轮 4 座桥都用了**弃用**的侧立面素材 `bridge_arch_small_01`（ends 水平、清单写明「视角不对」），而 `_bridgePlanFor` 不旋转，桥被横压在水面上；端点本身也错（3 个端点落水、西泠桥南端不在孤山环内）。新增 `assets/xihu-v1/gen/bridge5.py`（bridge3d 的拱高可调版）按各自**真实方位角**重生成 4 张专属素材：杨公堤三桥 `Wd=166 px = 24.6 m` 盖住路缘 + 堤肩、`rise=0` 桥面全平让车直接开在桥面上；西泠桥 `hd=40 px`（投影后 4.8 m = 陆地裙边）+ `rise=22` 驼峰。端点全部由几何推导（路面切向 + 水渠中心 + 两岸各 6 m 桥台；西泠桥取 OSM 孤山路 way 4326973 ↔ 28538249 的缺口），四座桥两端均不在水里。补 `ROADS.gushan-link`（孤山路连接段，`raw` / `noCars` / `noLabel`）把西泠桥接回北山街；桥 actor 加 `zBias` 排序锚点——杨公堤三桥压在车之下、西泠桥压在船之上，并给 `buildNavGrid` 补上「桥面通车的桥不钻桥洞」的胶囊。四模式 0 异常、全湖 58 FPS。
35. **船 / 车 / 人 / 鸟搬到一张 canvas + 人物素材 + 车辆减量** — 见 [docs/MOTION_LAYER.md](docs/MOTION_LAYER.md) 与 `docs/lab-shots-motion/`。会动的四类整体移出 SVG DOM，画在 `#labMotion` 上（矩阵每帧取 `svg.getScreenCTM()`，所以图层缓存/手势合成层/飞行动画自动跟手），静态层节点零变化：全湖 DOM **23165 → 9138**。每种素材的每个航向 × 每一帧 × 每个 band 只在首次用到时栅格化一次、之后全 `drawImage`（band 1/2/3 按目标设备像素封顶 3×）。分档门槛集中在 `MOTION.lod`（大画舫 0.18 / 中船·小船·公交·观光车 1.5 / 私家车·SUV·出租 2.5 / 人物·白鹭 6），切换 300 ms 淡入淡出，隐藏期间只推进路线不换帧；视口外扩 10% 外的物体按 **1 Hz** 推进，`document.hidden` 时三队一起暂停。遮挡只裁**树干**窄带（树冠椭圆拟合会把空地上的人擦掉，主动不做）。车辆 41 → **18**（私家车 8 四色 / SUV 3 / 出租 3 / 公交 2 / 观光车 2），船保持 1/3/10。新增 people-k 素材包：行人 12、骑行 4、飞鹭 3、浅水鹭 4、垂钓 3、定点场景 9 组，全部 16 px/m，定点坐标单列 `people-positions.js`。街景档 8 → **16**（= 人物素材原生 1:1，1.7 m 的人 27 px），否则人物在最大档只有 14 px、退化成一个色点。实测（headless --disable-gpu, 1440×900, 各 10 s）：全湖 57.7 → **60 FPS**、task 2.54 → **0.92 ms**/帧、样式重算 0.56 → **0**、布局 0.07 → **0**、最慢帧 50 → 16.8 ms；断桥 1.97 → **0.31 ms**；街景 16 档 60 FPS。四模式 0 异常。
36. **缩放上限收到近观 5，人物放大 2.4×** — 反馈两轮收敛：「街景太大了，到近观就可以」→「8 档改为 5 档，而且在这一档要显示路上的行人」。最大档 16 → 8 → **5**：16 倍整屏只剩 90 × 56 m、只剩路面和一个人，8 倍 180 × 140 m 仍显空，5 倍 288 × 225 m 才是近观——断桥、碑亭、北山街岸、东端旅行团与拍照游客全在同一画内。缩放尺 `SCALE_TICKS` 由 8 格收到 **5 格**（0.20 全湖 / 0.45 环湖 / 1.00 一隅 / 2.24 细节 / 5.00 近观，对数四等分每档 2.24×，每格名字下补标 px/m），指针在最大档正好停在末端「近观」；`SCALE_TICKS` 同时成为唯一档位源——`camera.js` 的 `ZOOM_STOPS` 改为由它派生（此前取自 `VIEWS`，滚轮会吸到 0.34 / 0.85 / 1.4 / 1.7 / 3.2 这些构图倍数上，与尺面刻度对不上）。档位重排后两条 LOD 门槛跟着下调：中船/小船 1.50 → **1.00**（否则「一隅」整档湖面没船）、私家车 2.50 → **2.20**（否则「细节」2.24 卡在门槛下方，整档没有私家车）。人的尺寸不靠倍率撑，改由常量补：`PEOPLE.sizeBoost = 2.4`，5 px/m 下 1.7 m 的人 **8.5 → 20 px**（与 8 倍档 ×1.5 同一观感，刻意不像车船那样按缩放动态补，否则走近走远会看出比例跳变）。人物/白鹭 LOD 门槛 6 → **3.0**：不能取 5（相机停在 4.98 边界值会整层闪掉），也不能取 3.2 / 4.2 这类现成视角档（在那几档微动会忽隐忽现）；取 3.0 后断桥 5、花港 4.5、保俶塔 4.2、平湖秋月 4、岳王庙 3.2 都有人，苏堤 1.4 / 柳浪 1.7 没人（3.6 px 是噪点）。实测全湖 / 断桥 / 近观 5 均 **60 FPS**，task 0.93–1.10 ms/帧，样式重算与布局仍为 0。
37. **缩回「全湖」自动回中** — 反馈：「从局部放大回到全湖的时候最好是让湖居中显示，而不是我需要拖动一下才能看到整个湖」。根因是缩放档「只改倍率、不挪中心」（为了看全湖某个角时不被拉回预设）。现在最小档「全湖」是唯一例外：点刻度「全湖」、滚轮缩到底松手、双击连缩到底，三条路都会把中心顺带插值回 `VIEWS.full.center`（−325, −290），一次把整湖放进画面；手势进行中仍保持焦点跟手，松手吸附到最小档才平滑回中。中间档（0.45 / 1.00 / 2.24）行为不变——点哪档看哪块，不跳预设。单测：`zoomTo(0.20)` / `snap` → 均落 (−325.0, −290.0)、`zoomTo(2.24)` 仍停在断桥焦点。
38. **全湖档按屏幕自适应，刷新即整湖入画** — 反馈：「页面刷新后初始化应该也是以全湖且湖心为中心的这种方式展现，而不是默认以聚焦到三潭映月」。代码原本就默认 `VIEWS.full`，但 0.20 px/m 是按 1440 px 宽屏定的：390 px 手机屏下只能看到 1950 m，整湖被裁掉，画面正中恰好是湖心亭/三潭印月，看着就像默认聚焦三潭。新增 `LAKE_FIT`（湖约 2800 × 3400 m）+ `fitFullScale(screenW, screenH)`，最小档按屏幕宽高取 `min(0.20, 宽×0.92/2800, 高×0.90/3400)`：宽屏仍 0.20、手机 0.13，尺面第一格数字跟着变；camera 的 `minScale` / `zoomStops` 改为实例字段，`setFullScale()` 在 resize 时同步（正停在全湖就连倍率一起改）。顺手修读数：「一屏多少米」原用 `camera.width`（含左右各 500 px overscan），宽屏读 12.2 km 而实际只有 7.2 km，改用 `app` 可见宽度。实测桌面一屏 7.12 km / 手机 3.04 km，全湖截图保俶塔、断桥、苏堤、三潭、雷峰塔同框。

> 西湖核心区骨架已由真实锚点（国务院文保碑坐标 + 腾讯位置服务 POI）约束，杭州疆域层与街区网格仍为示意。POI 的 `confidence` 已分级，入口/码头/上车点仍为 `low`，使用前请查看每条记录的 `meta`。详见 [坐标来源与精度说明](docs/GEO_DATA_SOURCE.md)。
>
> **V0.3 起**：水域、岛屿、苏堤白堤、山体林相不再手工平滑，改为从 `assets/basemap` 栅格提取（`tools/extract-geometry.mjs`），精度 ±10–15 m。底图只作校准基准，**不进入交付物**（OSM 样式与「纸上湖山」不符，且境外地图数据不能作国内产品底图）。
>
> **2026-12-12 起（仅实验页）**：`lab.html` / `calib.html` 的水面/岛屿/环湖道路不再用上面的栅格提取，改由 OSM 矢量快照构建（`tools/build-geo-osm.mjs`、`tools/build-roads-osm.mjs`）。原因：栅格提取在北岸真实缺口与西侧碎水网处会串线，全图 IoU 0.8942、含 0.27 km² 伪岛、主环东界凸出真实岸线 450 m——杨公堤画歪只是最显眼的一处。正式地图 `index.html` 未受影响，仍是栅格提取 + 锚点约束。
>
> **V0.3.1**：地形已经准了，反衬出地标/POI 的旧坐标是飘的（曲院风荷离岸 326 m、湖心亭 490 m）。新增「标注模式」：拖一下就能改，改完写回 `src/data/calibration.json`，不改原始数据、可整体回滚。
>
> **V0.3.2**：① 校准入口从折叠的图层面板搬到**顶栏常驻**（快捷键 A、`?annotate=1` 直链），放大精调时底图不再被层级 mask 关掉；② 加了**方向键微调（0.5/2/10 m）与经纬度直输**，选中即放大到 1 px ≈ 0.42 m；③ 用文保碑 / 底图岛心 / 公开面积三路证据，修掉曲院风荷、三潭印月、湖心亭、阮公墩、断桥、岳庙码头 6 处硬错，`check-positions` 从 5 个待核对降到 **0**。
>
> **V0.3.3**：修「断桥口挤成一团」。根因是同一处被画了两遍（POI 环 + 同名设施实例），三行标签又都朝上写。定下**一处一点**规则（业务点只归 POI 层，elements 只放场景细节），并新增屏幕空间避让：符号按优先级让位、标签在上下左右四个位置择优、放不下就只留点不写字。断桥口 6 个图元 → 3 个，标签零重叠；缩远了干净、放大自动长回来。见 [DECLUTTER.md](docs/DECLUTTER.md)。
>
> **V0.3.4**：底图里「一棵棵小树 + 鲜绿」的做法查清并搬了过来。那不是逐棵真树，是 OSM 的点阵纹样；我们用 SVG `<pattern>` 双套平铺单元在**自己的林相轮廓**上重绘，并按 `1/scale` 反算让树点**屏幕尺寸恒定**（等价于底图观感）。绿色 `--hill` 提饱和，四季/夜间各一套树冠色。渲染 0.40 ms，四级 0 报错。默认开启，`?art=flat` 退回纯平涂。
>
> **V0.3.5**：放弃纹样，改成「提位置、重画树」。`tools/extract-trees.mjs` 用「偏绿 + 比 9 px 模糊均值更暗」两条判据在底图里找树冠（只靠色相会命中 41% 的整片绿地），腐蚀后连通域取心；**连成一排的行道树会并成大区域，按 6 px 步长带抖动重采样**，这样堤上两排树不会整条丢掉。产出 15 041 棵 → `src/data/trees-extracted.js`。渲染只有 3 条 path，DOM 247–277，0.20 ms。顺带给 `hills` 补了 L4 权重，否则「现场细节」这一层树会落在米色纸面上。已知不足：树压在堤身上（我们堤比底图步道宽）、`曲院风荷` 草坪无独立多边形。
>
> **V0.3.6**：接着收掉 V0.3.5 的两条遗留。① **堤身**：`tools/build-causeways.mjs` 在堤轴上每 5 m 取站、沿法线向两侧射线，量到「进水面」为止——那个距离就是堤的真实半宽（水环在堤处本来就有缝），于是绿带宽度是实测的，堤身与湖岸齐缝；端点用半圆封头，只在「两侧都是水」的区间画，不会拖一条尾巴插进公园。步道宽度按底图 13–14 m。② **草坪面**：`tools/extract-green.mjs` 按「植被绿」整片提多边形（含树冠，色差一致），marching squares 连轮廓 + Chaikin 平滑 + DP 抽稀；洞用 evenodd 保留（铺装广场、建筑院子仍是纸色）。树于是长在草地上。实测 0.20 ms、DOM 294–324、四级 0 报错。
