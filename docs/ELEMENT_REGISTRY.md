# 元素注册表示例

## 三层结构

```
DEFINITIONS    可复用定义：一份 SVG，多处实例化
LANDMARKS      标志性地标：独立组件，不复用
INSTANCES      实例：引用定义 + 位置 + 图层 + 可见层级 + 状态变体
POIS           业务数据：与地图元素完全分离（见 pois.js）
```

## 1. 可复用定义（DEFINITIONS）

当前 8 种：

| id | 名称 | 类型 | 设计尺寸 | 默认屏幕尺寸 | 变体 |
| --- | --- | --- | --- | --- | --- |
| `tree` | 树木 | nature | 100 | 20px | `default` / `pine` |
| `dock` | 码头 | facility | 100 | 38px | `default` |
| `entrance` | 入口 | facility | 100 | 30px | `default` |
| `pickup` | 上车点 | facility | 100 | 26px | `default` |
| `boat` | 游船 | vehicle | 100 | 30px | `sailing` / `docked` |
| `bench` | 长椅 | furniture | 100 | 18px | `default` |
| `lamp` | 灯柱 | furniture | 100 | 16px | `default` |
| `sign` | 指示牌 | furniture | 100 | 18px | `default` |

定义示例：

```js
tree: {
  id: 'tree',
  name: '树木',
  type: 'nature',
  reusable: true,
  designSize: 100,       // 本地坐标尺寸
  defaultPx: 20,         // 默认屏幕尺寸
  variants: {
    default: `<g class="sym-tree">
      <rect x="-4" y="-4" width="8" height="34" fill="var(--trunk)"/>
      <circle cx="0" cy="-12" r="25" fill="var(--foliage)"/>
      <circle cx="-15" cy="-2" r="16" fill="var(--foliage-2)"/>
    </g>`,
    pine: `<g class="sym-tree">…</g>`,
  },
}
```

所有颜色使用 CSS 变量（如 `var(--foliage)`），季节/昼夜切换时同一份图形自动换色。

## 2. 标志性地标（LANDMARKS）

当前 5 个独立组件：

| id | 名称 | 坐标（经纬度） | 屏幕尺寸 |
| --- | --- | --- | --- |
| `brokenBridge` | 断桥 | 120.1490, 30.2555 | 72px |
| `leiFengPagoda` | 雷峰塔 | 120.1485, 30.2310 | 76px |
| `threePools` | 三潭印月 | 120.1420, 30.2380 | 66px |
| `huXinTing` | 湖心亭 | 120.1450, 30.2450 | 56px |
| `yueMiao` | 岳王庙 | 120.1385, 30.2530 | 60px |

地标与可复用元素的区别：地标**不实例化多次**，每个都有自己的 SVG 组件和固定坐标，适合做精细刻画。

## 3. 实例（INSTANCES）

当前 118 个实例（56 湖岸树 + 12 堤上树 + 28 设施 + 22 断桥细节）。

实例字段：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `uid` | string | 实例唯一标识 |
| `defId` | string | 引用的定义 id |
| `at` | `[lon, lat]` | 经纬度（渲染时投影为世界坐标） |
| `variant` | string | 状态变体，对应 `def.variants` 的键 |
| `px` | number | 目标屏幕尺寸（像素） |
| `layer` | string | 所属图层 |
| `minScale` / `maxScale` | number | 可见缩放区间，语义缩放的核心过滤条件 |
| `rotation` | number | 旋转角度 |
| `meta` | object \| null | 预留扩展字段 |

实例示例：

```js
// 可复用元素的实例
inst('boat', [120.1510, 30.2470], {
  uid: 'boat-1',
  variant: 'sailing',
  px: 34,
  rotation: -12,
  minScale: 0.16,
});

// 只在现场细节层出现
inst('lamp', [120.1492, 30.2558], {
  uid: 'detail-duanqiao-3',
  minScale: 1.2,     // scale < 1.2 时完全不进入 DOM
  px: 18,
});

// 压力测试注入的实例直接用世界坐标，绕过经纬度转换
{
  uid: 'perf-stress-123',
  defId: 'tree',
  variant: 'default',
  world: [123.4, -567.8],
  px: 14,
  minScale: 0,
  maxScale: Infinity,
}
```

## 4. POI 与地图元素分离

`pois.js` 描述现实业务信息，不参与图形绘制：

```js
{
  id: 'dock-hubin',
  name: '湖滨码头',
  kind: 'dock',                       // place | entrance | meeting | pickup | dock | route
  lonlat: [120.1605, 30.2485],
  note: '游船线起点之一',
  meta: {
    source: '示意数据（需船务方核验）',
    verifiedAt: '2026-12-10',
    confidence: 'low',
  },
}
```

同一个"湖滨码头"在 `registry.js` 里有一个 `dock` 实例负责画出来，在 `pois.js` 里有一条记录负责说明它的业务属性和可信度。两边通过 id 对应，但不互相依赖。

## 5. 新增一个元素的步骤

1. 在 `DEFINITIONS` 写一份 SVG 定义（本地坐标 0–100，颜色用 CSS 变量）；
2. 在 `INSTANCES` 用 `inst()` 添加实例，指定经纬度、缩放区间和屏幕尺寸；
3. 如果它是业务实体，同时在 `pois.js` 加一条带 `meta` 的记录；
4. 刷新页面即可，不需要改渲染器。
