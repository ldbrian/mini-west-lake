# V0.2 架构变化说明

日期：2026-12-10
目标：把 V0.1 技术样机升级为「可承载外部高质量素材」的渲染框架，不推倒重做、不改地理数据、不改视觉风格。

---

## 一、本轮改了什么（与 V0.1 对比）

| 能力 | V0.1 | V0.2 | 实现方式 |
|---|---|---|---|
| 素材来源 | SVG 字符串硬编码在 `registry.js` | 外部文件 + 清单驱动 | `AssetRegistry` + `assets/manifest.json` |
| 图层 | 10 层硬编码在 `renderer.js` | 17 层配置驱动 | `config.js` 的 `LAYERS` 表 |
| LOD | 仅靠 `minScale/maxScale` | 语义层 + 缩放阈值双通道 | `isVisibleAtLevel()` + 素材 `visibleZoomLevels` |
| 地标焦点 | 无 | 单一主焦点 + 弱化 + 精细素材 | `Renderer.setFocus()` + UI 编排 |
| 状态与素材 | 只有 CSS 变量换色 | 换色 + 素材文件替换 | `stateVariants` + `assets.syncState()` |
| 图层控制 | 无 UI | 独立显隐 + 透明度 | 图层面板 + `setLayerVisible/Opacity()` |
| 错误提示 | 无 | 缺失占位 + 加载失败提示 | `placeholderMarkup()` + 素材状态面板 |

**没有改动的**：地理坐标（`anchors.js`/`skeleton.js`）、相机与层级动画（`camera.js`）、状态变量机制（`state.js`）、压力测试接口（`setStressInstances`）、`window.__westlake` 导出、视觉风格与配色。

---

## 二、新增模块

### 1. `src/core/assets.js` — AssetRegistry

统一素材管理。核心能力：

- **清单驱动**：`assets/manifest.json` 描述每个素材的全部属性
- **按 ID 加载**：`get(assetId)` / `contentOf(assetId, state)`
- **去重**：`pending` Map 保证同一 source 只抓一次；`cache` Map 缓存解析结果
- **缺失占位**：`assetId` 不存在或加载失败时，渲染虚线占位框 + 素材名（可见、可排查）
- **失败降级**：变体加载失败 → 回退 `source` → 回退占位，地图不破图
- **预加载**：`preload(ids, state)` 批量预取，避免首帧空白
- **状态变体**：`pickVariantSource()` 按 `season/weather/time` 或组合键挑素材

SVG 素材用 **文本注入** 而非 `<img>`：图形里的 `var(--foliage)` 等 CSS 变量能穿透主题，所以季节/昼夜换色对外部素材同样生效。PNG/WebP 走 `<image>` 元素（不参与 CSS 换色，本轮仅验证接入能力）。

### 2. `src/config.js` — LAYERS 图层表 + LOD 判定

`LAYERS` 配置 17 个图层，每项含顺序、语义层级掩码、可见性、透明度、系统层标记。渲染器按此表创建 `<g>`，配置顺序即 z-order。

兼容策略：V0.1 的 10 个层 id 原样保留（`system: true`），新增 7 个逻辑层（`system: false`）承载 Brief 要求的 13 类内容。旧 id 与新层有部分语义重叠（如 `hills≈terrain`、`lake≈water+shoreline`）——这是刻意保留的：既有渲染代码一行不改，外部素材可接入新层（如 `greenery`/`buildings`/`infrastructure`）。

`isVisibleAtLevel(visibleZoomLevels, levelIndex)` 是"素材自己决定显示层级"的判定入口，与连续缩放阈值正交：语义层管"该不该出现"，缩放阈值管"出现时多大"。

### 3. 地标焦点机制（未单独建文件）

本轮焦点机制没有新建独立文件（`focus.js`），而是并入 `Renderer`（`setFocus`/`clearFocus`/`_syncFocus`）+ `controls.js`（点击编排、相机移动、Esc 退出）。理由：焦点本质是渲染状态 + 交互编排，单独建状态机类会增加一层间接但收益有限——符合"不为架构完整而过度设计"。

单一主焦点由 `Renderer.focus` 单值保证，不可能多个地标同时突出。

---

## 三、数据流

```
assets/manifest.json（素材描述）
        ↓  load()
AssetRegistry（加载/缓存/去重/变体解析）
        ↓  contentOf(assetId, state)  [同步]
Renderer._syncElements / _syncLandmarks（按锚点+scaleMode定位）
        ↓
SVG 图层（按 LAYERS 配置 → 交叉淡入 → 焦点弱化）

registry.js 实例（assetId / minScale / visibleZoomLevels）
        ↓
LOD 判定（isVisibleAtLevel + 缩放阈值 + 视口裁剪）

state.js（data-* 属性）→ CSS 变量换色 + assets.syncState() 换素材文件
```

三条线互不耦合：素材描述（`manifest.json`）、地理数据（`anchors.js`/`skeleton.js`）、显示规则（`config.js` 的 LAYERS/LOD + 实例的 `minScale`）。

---

## 四、为什么不换技术栈

Brief 说"如果现有 Canvas 渲染架构能满足要求，优先沿用"。本项目实际用的是 **SVG**（V0.1 既定），同样适用该原则：

- SVG 的 CSS 变量穿透能力是状态换色的基础，换 Canvas 会失去这个能力
- 视口裁剪 + 虚拟化已验证可支撑 1 万元素（仅 160 个进 DOM，60fps）
- 图层 `<g>` 的 opacity 交叉淡入天然支持语义缩放过渡
- 外部 SVG 素材可直接文本注入，零转换成本

因此沿用 SVG，未更换技术栈。

---

## 五、遗留与边界

1. **位图素材（PNG/WebP）本轮只做了接入登记**：`<image>` 元素已能渲染，但图片解码失败检测、srcset 多分辨率、懒加载未做（Brief 未要求，留待正式素材接入时补）。
2. **焦点精细素材**目前复用 manifest 的 `focus.source` 字段，尚未支持"多级 LOD 素材"（如远景/中景/近景三套）——当前只有 normal/focus 两档。
3. **状态变体优先级**：多维组合 > 单维度 > default，排序规则固定，不支持用户自定义优先级。
4. **图层面板**在窄屏归入"压测"抽屉，与图层/素材/压测三个 details 共用一个抽屉位。
