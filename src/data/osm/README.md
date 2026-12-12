# OSM 原始快照（内部几何基准）

数据来源：**OpenStreetMap**，© OpenStreetMap contributors，许可 **ODbL 1.0**。
抓取时间 `2026-12-12T10:08:37Z`，走 `https://maps.mail.ru/osm/tools/overpass/api/interpreter`
（Overpass 主站 `overpass-api.de` 对本机 IP 永久封禁）。

## 文件

| 文件 | 内容 | 大小 |
|---|---|---:|
| `xihu-water-2026-12-12.json` | `relation/2308774 西湖`（2 outer + 33 inner）+ 周边 `natural=water` | 822 KB |
| `xihu-roads-2026-12-12.json` | 北山街 / 南山路 / 杨公堤 / 苏堤 / 白堤 / 孤山路，共 80 个 way | 70 KB |
| `xihu-hubin-2026-12-12.json` | 湖滨步行街 + 环城西路，用于闭合环湖路网 | 72 KB |
| `maojiabu-fallback.json` | 茅家埠补丁（OSM 未标 `natural=water`，沿用旧像素提取 0.162 km²） | 小 |

快照入库是为了**构建离线可复现**：`tools/build-geo-osm.mjs` / `tools/build-roads-osm.mjs`
只读本地文件，不联网。要更新数据，重新抓一份换名即可，脚本按文件名里最晚日期取用。

## 用途与边界（重要）

- 这些数据只喂给 `lab.html` / `calib.html` 两个**本地实验页**，作为内部几何基准。
- 正式地图 `index.html` 没有使用这套数据，仍然是锚点约束 + 栅格提取。
- **对外发布前必须换成合规源**（腾讯地图 / 高德 / 百度 / 天地图）重采样。
  详见 `docs/FULL_LAKE_FILL_REPORT.md` §8.7。
- 与 `assets/basemap/`（OSM 衍生栅格，已 gitignore、不分发）的区别：这里是矢量数据文件，
  不是可直接铺成底图的图件；按 ODbL 保留署名即可分发，但仍受上面那条测绘约束限制。
