# 素材接入说明与命名规范

日期：2026-12-10
适用：V0.2 渲染框架。正式视觉素材由 Brian 提供，本轮只放技术验证用占位素材。

---

## 一、三步接入一个新素材

以接入一棵"樱花树"为例。

### 第 1 步：放素材文件

```
assets/svg/tree-sakura.svg
```

SVG 建议用 `viewBox="0 0 100 100"` 的设计坐标；颜色尽量用 CSS 变量（`var(--foliage)` 等），这样季节/昼夜自动换色。如果要固定色，直接用十六进制亦可。

### 第 2 步：在 manifest.json 注册

```json
{
  "assetId": "tree-sakura",
  "name": "樱花树",
  "assetType": "environment",
  "source": "assets/svg/tree-sakura.svg",
  "width": 100,
  "height": 100,
  "anchorX": 50,
  "anchorY": 88,
  "renderOrder": 11,
  "visibleZoomLevels": [2, 3],
  "scaleMode": "bounded",
  "worldMeters": 8,
  "minPx": 10,
  "maxPx": 46,
  "stateVariants": {}
}
```

### 第 3 步：在实例里引用（或在定义里设为默认）

```js
// 方式 A：某个实例单独用
inst('tree', [120.1480, 30.2610], { assetId: 'tree-sakura', px: 30 });

// 方式 B：把某类元素整体换成新素材（改 DEFINITIONS）
tree: { ... , assetId: 'tree-sakura' }
```

完成。不用改渲染器、不用改坐标、不用改状态逻辑。

---

## 二、manifest 字段说明

| 字段 | 必填 | 说明 |
|---|---|---|
| `assetId` | ✅ | 素材唯一 ID，实例通过它引用 |
| `name` | | 中文名，供面板/文档 |
| `assetType` | | `terrain`/`environment`/`building`/`landmark`/`infrastructure`/`marker` |
| `source` | ✅ | 素材路径（相对项目根） |
| `width`/`height` | | 设计尺寸（像素），用于锚点与缩放换算 |
| `anchorX`/`anchorY` | | 锚点在设计坐标里的位置（左下角地面锚点通常 `50,88`） |
| `renderOrder` | | 绘制优先级数字（同一图层内的顺序参考） |
| `visibleZoomLevels` | | 可见的语义层索引数组：`[0,1,2,3]`=杭州/西湖/路线/细节；不填=不限制 |
| `scaleMode` | | `fixed`/`geographic`/`bounded`（见下） |
| `defaultPx` | | `fixed` 模式下的固定屏幕尺寸 |
| `worldMeters` | | `geographic`/`bounded` 模式对应的世界尺寸（米） |
| `minPx`/`maxPx` | | `bounded` 模式的屏幕尺寸上下限 |
| `stateVariants` | | 状态变体映射（见第四节） |
| `focus` | | 地标专用：`{ "source": "...", "px": 150 }` 焦点态精细素材 |

### scaleMode 三种模式

- **fixed**：固定屏幕尺寸，缩放地图时素材在屏幕上大小不变（图标、标记、标签）
- **geographic**：随地图比例尺缩放，素材代表固定世界尺寸（建筑、桥梁、绿地）
- **bounded**：随地图缩放但有上下限，避免过小看不见/过大糊掉（树木、家具）

---

## 三、目录结构

```
assets/
├── manifest.json                 素材清单（唯一注册入口）
├── svg/                          通用矢量素材（树、水波、标记等）
├── tiles/                        底图瓦片/地理基础素材（预留）
├── buildings/
│   └── placeholders/             普通建筑 / 历史建筑（正式素材放这里）
└── landmarks/
    └── placeholders/             特色地标（正式素材放这里）
```

**命名规范**：`<类别>-<主体>-<变体>.<扩展名>`，全小写、连字符分隔。

- 类别前缀：`tree-` / `building-` / `landmark-` / `bridge-` / `marker-` / `shore-`
- 变体后缀：`-autumn` / `-night` / `-detail`（焦点精细版）
- 示例：`tree-willow.svg`、`landmark-pagoda-detail.svg`、`building-historic.svg`

**目录约定**：

- 通用可复用素材 → `assets/svg/`
- 建筑类 → `assets/buildings/`
- 特色地标 → `assets/landmarks/`
- 替换正式素材时，保持 `assetId` 不变，只改 `source` 路径，实例引用自动生效。

---

## 四、状态变体（季节/天气/昼夜）

`stateVariants` 的键支持三种写法：

```json
"stateVariants": {
  "season:autumn": "assets/svg/tree-autumn.svg",       // 单维度：秋季
  "season:winter|time:night": "assets/svg/xx.svg",      // 组合：冬夜
  "rainy": "assets/svg/tree-rain.svg"                   // 裸值：任意维度的 rainy
}
```

匹配优先级：**多维组合 > 单维度 > 裸值 > default/source**。缺失某状态的素材自动回退默认版本，不会报错。

支持的维度值：

- 季节 `season`：spring / summer / autumn / winter
- 天气 `weather`：clear / rainy / snowy / foggy
- 昼夜 `time`：day / dusk / night

注意：用了 CSS 变量的 SVG 素材**不需要**为季节/昼夜单独出图（换色自动完成）；只有"形态真的不同"才需要变体文件（如秋天的黄叶、冬天的落叶）。

---

## 五、容错与调试

- **素材缺失**：`assetId` 不存在 → 该实例不渲染外部素材，回退内联定义（若有）；完全无定义则显示虚线占位框 + 素材名
- **加载失败**：HTTP 错误 → 记录到 `AssetRegistry.errors`，变体失败回退默认 source，仍失败显示占位框
- **查看错误**：打开右侧「素材状态」面板；或控制台执行 `__westlake.assets.errors`
- **查看加载摘要**：`__westlake.assets.summary()` → `{ total, loaded, errors, ready }`

---

## 六、本轮占位素材清单（技术验证用）

| assetId | 文件 | 验证点 |
|---|---|---|
| `tree-deciduous` | `tree.svg` + `tree-autumn.svg` + `tree-winter.svg` | 乔木 + 季节变体 |
| `tree-willow` | `willow.svg` | 垂柳 + bounded 缩放 |
| `building-common` | `building.svg` | 普通建筑 + geographic 缩放 |
| `landmark-pagoda` | `landmark-pagoda.svg` + `-detail.svg` | 特色地标 + 焦点精细版 |
| `bridge-stone` | `bridge.svg` | 石拱桥 + 锚点对齐 |
| `marker-poi` | `marker.svg` | 交互标记 + fixed 缩放 |

这些都是简单矢量占位，**不是正式美术**。正式素材到位后按第一节的三步替换即可。
