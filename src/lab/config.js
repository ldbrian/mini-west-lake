import { ROADS_OSM } from '../data/roads-osm.js';
import { lonlat } from '../geo.js';

/**
 * A+C 混合视觉实验 · 配置
 * ------------------------------------------------------------------
 * 这是独立实验，不改动正式地图的 config.js。
 * 坐标约定与正式版完全一致：世界坐标（米），x 向东、y 向南，
 * scale = 屏幕像素 / 世界米，由 geo.js 的投影得到。
 *
 * 实验区：小瀛洲（三潭印月）+ 湖心亭 + 阮公墩 + 苏堤南段。
 * 这里同时具备：完整湖面、三座真实岛、湖岸、堤岸步道、植被、地标建筑。
 */

// 与正式版 GEO_ORIGIN 保持一致，确保经纬度锚点可直接复用
export const ORIGIN = Object.freeze({ lon: 120.145, lat: 30.246 });

/** 三档可停留的"微缩世界"视角。scale 仍是屏幕像素/世界米。 */
export const VIEWS = Object.freeze([
  {
    id: 'overview', name: '微缩全景', scale: 0.34, center: [-420, 430],
    hint: '三岛 · 苏堤 · 湖岸陆地',
  },
  {
    id: 'island', name: '小瀛洲', scale: 1.7, center: [-435, 538],
    hint: '三潭印月 · 岛面起伏 · 树群',
  },
  {
    // detail 取景南移 54 m：三潭石塔移到离岸更远的湖面后，仍要在塔基上方留出水面与渐隐的余量。
    id: 'detail', name: '亭台细节', scale: 3.2, center: [-432, 644],
    hint: '攒尖亭 · 石塔 · 体积与遮挡',
  },
  {
    // 白堤测试段：北山街岸（东）—断桥—白堤—锦带桥—白堤—孤山（西）。
    // OSM 实际堤线约 929 m；0.85 px/m 把两端岸/岛和碑亭一起收进画面。
    id: 'baidi', name: '白堤', scale: 0.85, center: [-25, -1320],
    hint: '北山街 · 断桥 · 锦带桥 · 一柳一桃 · 孤山',
  },
  {
    // 断桥近景：桥面两端 + 北山街岸碑亭；桥轴 37°、堤轴约 34°，不旋转。
    // 这是相机的最大缩放档（ZOOM_STOPS 由 VIEWS 派生，最大 = 5）：
    // 视口 288 × 225 m，断桥、碑亭、北山街岸、断桥东端的旅行团与拍照游客
    // 全在同一画内。曾是 16 / 8 两档，但两档下整屏只剩几十米宽的路面，
    // 读不出「这是哪」，近观到 5 就够。
    id: 'duanqiao', name: '断桥', scale: 5, center: [230, -1710],
    hint: '断桥 37° · 桥拱 · 碑亭 · 游人',
  },
  {
    // 锦带桥近景：桥台外端与两侧堤头收窄；桥轴 36°，不旋转
    id: 'jindai', name: '锦带桥', scale: 5, center: [-118, -1210],
    hint: '锦带桥 36° · 桥台引坡 · 堤头收窄',
  },
  {
    // 全湖铺填：完整湖面 + 六分区植被 + 七处地标预留框。
    // 0.20 / [-325,-290] 覆盖北端保俶塔(y=-1916)到南端雷峰塔(y=1339)，七框全在画面内。
    id: 'full', name: '全湖', scale: 0.20, center: [-325, -290],
    hint: '全湖陆地 · 统一挤出 · 七处预留位',
  },
  {
    // 苏堤近景：压堤桥—望山桥一带，能同时看到一柳一桃与桥头收窄
    id: 'sudi', name: '苏堤', scale: 1.4, center: [-1040, 260],
    hint: '苏堤六桥 · 一柳一桃 · OSM 断口',
  },
]);

/**
 * 2.5D 挤出参数（世界米）。放大时厚度同比增大，符合微缩世界的 3D 直觉。
 * 光源固定左上：顶面最亮，左侧壁亮、右侧壁暗，投影统一朝右下。
 */
export const RELIEF = Object.freeze({
  islandLift: 26,      // 旧字段：岛屿台地保留，陆地裙边已统一走 landLift
  causewayLift: 8,     // 旧字段：仅历史对照保留
  // 全湖统一陆地挤出：6 m × 0.8(K)=4.8 世界米，按世界单位随缩放走。
  // 堤、岛、湖岸（含北山街岸）与白堤桥台共用这一个值，不再各用各的。
  landLift: 4.8,
  baidiLift: 4.8,       // 兼容白堤既有引用；数值恒等于 landLift
  hillLift: 20,        // 岛面小丘附加抬升
  treeLift: 0,         // 树的锚点贴地（高度写在素材里）
  shadowDx: 10,        // 投影朝右下
  shadowDy: 14,
  lightAngle: -0.62,   // 仅文档记录，实际明暗烘在素材里
});

/** 统一调色板：丰富但不过艳，圆润玩具质感 */
export const PALETTE = Object.freeze({
  waterDeep: '#5FA6B4',
  waterMid: '#79BCC4',
  waterShallow: '#A7D9D6',
  ripple: '#D8F0EC',
  waterShadow: '#2E5F68',

  islandSideLight: '#C9A87C',
  islandSideDark: '#A4845C',
  islandEdge: '#8E704E',
  grassTop: '#A9C86B',
  grassLight: '#BED882',
  grassDark: '#8FB256',
  sand: '#E4D8AC',

  causewaySide: '#B79A6E',
  causewayTop: '#CBBB8E',
  pathTop: '#E8DEC0',
  roadCase: '#A2937B',
  roadFill: '#E3DCC9',

  shadow: '#24474E',
  ink: '#2A3B3E',
});

/** 素材策略：A 程序化 / B 独立素材 / C 混合（默认） / D 新资产包对照 */
export const MODES = Object.freeze([
  { id: 'A', name: '程序化', desc: '地形·植被·建筑全部由 SVG 代码生成' },
  { id: 'B', name: '独立素材', desc: '植被·建筑用独立 SVG 素材组合，地形仍程序化' },
  { id: 'C', name: '混合', desc: '地形程序化 + 建筑用独立素材 + 植被程序化' },
  { id: 'D', name: '新资产', desc: '乔木/柳树/松树/灌木/湖石/三潭石塔换 v1 SVG（可换色），小瀛洲加湖心亭做尺寸测试' },
]);

/** 真实锚点（经纬度），直接复用正式版标注数据 */
export const ANCHORS = Object.freeze({
  xiaoyingzhou: [120.140616, 30.241176],
  huxinting: [120.139747, 30.248506],
  ruangongdun: [120.136804, 30.248771],
  gushan: [120.13807, 30.254046],
  threePools: [120.14048, 30.24121],
  suCausewaySouth: [120.1365, 30.2290],
});

/**
 * 白堤/桥衔接参数。
 * 桥的 ends / end_width_px / deck_height_px 一律以 assets.json（v4）为准，
 * 这里只留 assets.json 缺失时的兜底，避免场景在素材加载失败时崩掉。
 */
export const BAIDI = Object.freeze({
  taperM: 15,            // 靠桥最后 15 m 堤宽收窄到桥台外端宽
  treeClearM: 14,        // 桥头再留一个树位（约一步）
  pxToM: 38 / 256,       // 1 源图像素 = 38/256 世界米（树 256 px = 38 m）
  bridgeEntries: Object.freeze({
    duanqiao: 'landmark_duanqiao_01',
    jindai: 'bridge_jindai_01',
  }),
  bridgeFallback: Object.freeze({
    duanqiao: { ends: [[48.7, 422], [337.6, 38.7]], endWidthPx: 102, deckHeightPx: 18 },
    jindai: { ends: [[42.4, 340.4], [265.7, 33]], endWidthPx: 85, deckHeightPx: 16 },
  }),
});

/**
 * 苏堤六桥。桥位来自 OSM 命名桥梁要素中心点（2026-12-12 查询），
 * 端点/桥台宽/桥面高来自新包 assets.json；与白堤一样只按两点距离缩放，不旋转。
 */
export const SUDI = Object.freeze({
  halfWidthM: 19.3,      // CAUSEWAY_SHAPES.sudi.halfWidth（OSM 水域缝宽）
  roadWidthM: 12,
  taperM: 15,
  treeClearM: 14,
  pxToM: BAIDI.pxToM,
  bridges: Object.freeze([
    { key: 'kuahong', name: '跨虹桥', asset: 'bridge_sudi_kuahong_01', lonlat: [120.1312717, 30.2527813],
      fallback: { w: 103, h: 183, ax: 51.3, ay: 98.5, ends: [[32.6, 14.6], [69.9, 153.7]], endWidthPx: 51, deckHeightPx: 18 } },
    { key: 'dongpu', name: '东浦桥', asset: 'bridge_sudi_dongpu_01', lonlat: [120.1319182, 30.2506121],
      fallback: { w: 109, h: 204, ax: 54.1, ay: 109.2, ends: [[32.6, 14.6], [75.6, 174.9]], endWidthPx: 51, deckHeightPx: 18 } },
    { key: 'yadi', name: '压堤桥', asset: 'bridge_sudi_yadi_01', lonlat: [120.1333581, 30.2463764],
      fallback: { w: 101, h: 174, ax: 50.1, ay: 94.2, ends: [[32.6, 14.6], [67.6, 145.0]], endWidthPx: 51, deckHeightPx: 18 } },
    { key: 'wangshan', name: '望山桥', asset: 'bridge_sudi_wangshan_01', lonlat: [120.134805, 30.241398],
      fallback: { w: 112, h: 216, ax: 55.7, ay: 115.0, ends: [[32.6, 14.6], [78.7, 186.5]], endWidthPx: 51, deckHeightPx: 18 } },
    { key: 'suolan', name: '锁澜桥', asset: 'bridge_sudi_suolan_01', lonlat: [120.1363571, 30.2369192],
      fallback: { w: 132, h: 218, ax: 65.5, ay: 115.9, ends: [[31.6, 17.6], [99.4, 185.4]], endWidthPx: 51, deckHeightPx: 18 } },
    { key: 'yingbo', name: '映波桥', asset: 'bridge_sudi_yingbo_01', lonlat: [120.1386832, 30.2329551],
      fallback: { w: 118, h: 189, ax: 58.7, ay: 101.6, ends: [[31.8, 17.1], [85.6, 157.2]], endWidthPx: 51, deckHeightPx: 18 } },
  ]),
});

/**
 * 环湖三条主干道（北山街 / 南山路 / 杨公堤）。
 * 线形来源：`SKELETON.roads` 的控制点先按真实湖岸做贴岸/位移，
 * 再平滑、重采样。宽度为路面米数；casing 为路缘外扩后的总宽。
 *   - 北山街、南山路：贴真实岸线外侧，offset = 路中线离水边距离
 *   - 杨公堤：西岸堤路，用 6 个世界坐标控制点重新定线（骨架折线中段
 *     会甩到西侧 -2130 m，不能直接用于可见道路）
 * 这三条只用于实验页视觉，不改变正式地图数据。
 */
/**
 * 桥位：杨公堤跨水段 + 孤山西北连北山街（西泠桥）。
 *
 * 端点不是手填的，都是按几何推出来的（`.tmp/bridge-final-params.mjs`）：
 *   杨公堤三桥：沿杨公堤路面切向取一段，中心对到水渠中心，
 *               跨度 = 水渠宽 + 两岸各 6 m 桥台；两端都在陆地上。
 *   西泠桥：    OSM 孤山路 way 4326973 末端 ↔ way 28538249 起端的缺口
 *               （跨 47.4 m、方位 137.15°、轴上水面 41.5 m），南端落在孤山岛环内。
 *
 * 素材按各自方位角用 gen/bridge5.py 单独生成（v5），所以这里的方位必须与
 * 素材 bearing 一致——渲染器不旋转，只按「世界两端距离 / 素材 ends 距离」定标。
 * 杨公堤三桥 rise=0（桥面全平），车直接在路面坐标上开过桥面；
 * 西泠桥 rise=22 px 的驼峰是真实西泠桥的形制。
 */
export const EXTRA_BRIDGES = Object.freeze([
  { id: 'yanggong-1', name: '杨公堤桥（北）', kind: 'bridge',
    ends: [[-1704.8, 78.7], [-1697.4, 104.4]], assetKind: 'ygNorth', seed: 6101,
    dims: { w: 233, h: 266, ax: 116.1, ay: 147.8 } },
  { id: 'yanggong-2', name: '杨公堤桥（中）', kind: 'bridge',
    ends: [[-1653.2, 254], [-1646.3, 278.9]], assetKind: 'ygMid', seed: 6107,
    dims: { w: 230, h: 258, ax: 114.6, ay: 143.9 } },
  { id: 'yanggong-3', name: '杨公堤桥（南）', kind: 'bridge',
    ends: [[-1068.9, 1796.2], [-1057.5, 1814.4]], assetKind: 'ygSouth', seed: 6113,
    dims: { w: 241, h: 258, ax: 120.3, ay: 143.9 } },
  { id: 'xiling-qiao', name: '西泠桥', kind: 'bridge', overWater: true,
    ends: [[-1078.9, -907.3], [-1046.6, -872.6]], assetKind: 'xilingqiao', seed: 6121,
    dims: { w: 300, h: 350, ax: 149.7, ay: 197.3 } },
]);

export const ROADS = Object.freeze([
  {
    id: 'beishan', name: '北山街', width: 16, casing: 22, labelAt: 0.52,
    // OSM way[name=北山街] 主链，断桥 — 曲院风荷；西端与杨公堤北口相距 9 m
    points: ROADS_OSM['北山街'],
  },
  {
    id: 'nanshan', name: '南山路', width: 22, casing: 28, labelAt: 0.56,
    // OSM way[name=南山路] 主链，湖滨 — 东岸 — 南岸 — 杨公堤南口
    points: ROADS_OSM['南山路'],
  },
  {
    id: 'yangongdi', name: '杨公堤', width: 14, casing: 19, labelAt: 0.5, levee: true,
    // OSM way[name=杨公堤]：北段为双向闭环、南段为两条反向链，均按几何取中点线
    points: ROADS_OSM['杨公堤'],
  },
  {
    id: 'hubin', name: '湖滨路', width: 12, casing: 17, labelAt: 0.5,
    // OSM 湖滨步行街：贴水一侧，北接北山街东端、南接南山路一公园
    points: ROADS_OSM['湖滨路'],
  },
  {
    // 孤山路连接段：北山街 ↔ 西泠桥北端（OSM way 4326973 的 3 个点）。
    // 只为把西泠桥接回北山街，不是机动车道：noCars 让车不进这条死胡同，
    // noLabel 不出道路名，raw 跳过贴岸修正——这条线本来就贴着水边，
    // nudgeOutOfWater / clearShoreEdge 会把它推离岸、与桥脱开。
    id: 'gushan-link', name: '孤山路', width: 10, casing: 14, labelAt: 0.5,
    points: [[-1112.2, -943.2], [-1092.2, -921.9], [-1078.9, -907.3]],
    raw: true, noCars: true, noLabel: true,
  },
]);

/** 七处地标预留位：先留空不种树，灰框 + 名字，尺寸单位米。 */
export const LANDMARK_SLOTS = Object.freeze([
  // 2026-12-12 三处修正：旧值用的是「腾讯 POI 代表点 / 示意坐标」，与项目
  // docs/POSITION_CALIBRATION.md 警告一致——代表点会落进水面或偏移数百米。
  // 改用可核验的文物/百科坐标，均落在提取岸线外的陆地上。
  { id: 'leifeng', name: '雷峰塔', lonlat: [120.14500, 30.23389], w: 72, h: 72, source: '维基百科·雷峰夕照全国文保碑坐标（30°14′2″N 120°8′42″E）' },
  { id: 'baochu', name: '保俶塔', lonlat: [120.14361, 30.26333], w: 54, h: 54, source: 'Wikidata / AroundUs GPS（宝石山顶塔本体）' },
  { id: 'pinghu', name: '平湖秋月', lonlat: [120.1414694, 30.2546778], w: 52, h: 40, source: '国务院文保碑' },
  { id: 'xiling', name: '西泠印社', lonlat: [120.13500, 30.25310], w: 64, h: 48, source: 'OSM/Wikidata 点位' },
  { id: 'yuewang', name: '岳王庙', lonlat: [120.13016, 30.25414], w: 84, h: 64, source: 'Wikidata / AroundUs GPS（栖霞岭南麓 · 岳飞墓庙）' },
  { id: 'huagang', name: '花港观鱼', lonlat: [120.1373917, 30.2343861], w: 60, h: 48, source: '国务院文保碑' },
  { id: 'liulang', name: '柳浪闻莺', lonlat: [120.1530806, 30.2458083], w: 66, h: 52, source: '国务院文保碑' },
]);

/**
 * 第二波地标（wave2-f）。竖立立牌：正对屏幕、不旋转、按 scale_ref 定高。
 * 位置全部用世界米（x 东、y 南），雷峰塔/保俶塔直接取同 id 的占位框中心。
 *
 * scale 是 scale_ref 上的额外倍率（默认 1 = 完全按 assets.json 的建议值），
 * 觉得和树的比例不对就改这里，不用动素材包。
 */
export const LANDMARKS = Object.freeze([
  // labelTop：名字抬到塔身以上。素材画布高度（38 × scale_ref）里有透明留白，
  // 塔/楼实际只占画布的一部分，所以这里是「塔尖到锚点」的实测米数，
  // 不是画布高度——按画布高写会把名字顶到半空里。
  { id: 'leifeng-tower', name: '雷峰塔', assetKind: 'leifeng', at: 'leifeng', scale: 1, seed: 71, labelTop: 152 },
  { id: 'baochu-tower', name: '保俶塔', assetKind: 'baochu', at: 'baochu', scale: 1, seed: 73, labelTop: 96 },
  /*
   * 御书楼：assets.json 建议 scale_ref 1.6（= 38 × 1.6 = 60.8 m 宽高）。
   * 但观景平台是「贴水物」，它的侧壁高度由素材自带比例决定：
   * ends 定标后平台侧壁 = 4.63 m，正好等于陆地挤出 4.8 m——这是硬约束，
   * 平台长边因此被锁死在 24 m。60.8 m 的楼坐在 24 m 的台上，两边各悬出
   * 18 m，物理上不成立（比例对照见 docs/WAVE2_LANDMARKS.md）。
   * 下面的 scale 是「在 scale_ref 之上再乘的倍率」：1.6 × 0.45 = 0.72，
   * 即楼 ≈ 27.4 m 宽高；素材台基只占画布 81%，实际台基 ≈ 22.2 m，
   * 正好落在 24 m 的平台内（檐口可挑出，台基不能悬空）。
   */
  { id: 'pinghu-yushulou', name: '平湖秋月御书楼', assetKind: 'yushulou', at: 'pinghu-building', scale: 0.45, seed: 79 },
  { id: 'pinghu-beiting', name: '平湖秋月御碑亭', assetKind: 'beiting', at: 'pinghu-beiting', scale: 0.28, seed: 83 },
  /*
   * wave3-g
   * 华严经塔：白石八角十一层密檐，实物通高 13.9 m。assets.json 建议 2.0
   *   （= 76 m），接入后是树（38 m）的两倍高，在孤山顶上会盖过雷峰塔的
   *   体量关系（雷峰塔 4.0 = 152 m，实高 72 m，压缩比 2.1×；华严经塔若
   *   按 2.0 是 5.5×）。先按建议值上，看近景比例再定。
   * 岳王庙门楼：面阔五间重檐歇山，1.5 → 57 m 高、85 m 宽，宽度正好对上
   *   84×64 的占位框；实物门楼高约 12 m，是按「地标夸张」处理的。
   */
  { id: 'xiling-huayan', name: '西泠印社', assetKind: 'xiling', at: 'xiling', scale: 1, seed: 91, labelTop: 58 },
  { id: 'yuemiao-gate', name: '岳王庙', assetKind: 'yuemiao', at: 'yuewang', scale: 1, seed: 97, labelTop: 46 },
  // 花港观鱼、柳浪闻莺的御碑亭都复用断桥碑亭素材（assetKind 相同，只是位置不同）
  { id: 'huagang-beiting', name: '花港观鱼御碑亭', assetKind: 'beiting', at: 'huagang-beiting', scale: 0.3, seed: 101 },
  { id: 'liulang-beiting', name: '柳浪闻莺御碑亭', assetKind: 'beiting', at: 'liulang-beiting', scale: 0.3, seed: 103 },
]);

/**
 * 平湖秋月观景平台（贴水物，按方位角投影，不旋转）。
 *
 * 定标规则与桥一致：ends（素材 px 里的北边两角）对到世界的平台北沿两角，
 * 两点距离算缩放，所以 width 就是平台真实长边。depth 只用于摆放/自检，
 * 素材顶面本身是 24:12 的长宽比（74.6 × 37.3 px），改 width 会整体等比缩放。
 *
 * 位置依据（OSM 实测，见 docs/WAVE2_LANDMARKS.md）：
 *   孤山东南岸在 x≈-333 处的水线 y≈-950；岸外有一段东西向、南伸入湖的
 *   实地平台（x -345..-326，北沿 -936..-926，南端到 -907），就是平湖秋月的
 *   观景台（OSM 把它当陆地画，没有单独的 pier/平台多边形）。
 *   平台的北沿取 y=-922：压在这段实地靠南的一半，南沿 -910 正好到实地尖端、
 *   再往南就是湖面，前壁（素材自带 4.63 m）落在水里。
 */
export const PINGHU = Object.freeze({
  x: -333,          // 平台北沿中点（= 御书楼台基底面中心）
  y: -922,
  width: 24,        // 东西向长边；ends 两点距离就是它
  depth: 12,        // 南北向进深（素材自带，仅记录/自检）
  beiting: [-320, -963],  // 御碑亭：楼东侧岸边（岸线往东北斜，沿东 13 m、贴岸 2 m）
});

/**
 * 花港观鱼 · 红鱼池（wave3-g）
 *
 * 素材是「贴地下沉」的平面物件：rim（池岸）→ wall / wall-shade（北侧池壁）
 * → water（水面下移 12 px），下沉感是素材里画好的，这里只负责定标与落位。
 *
 * 定标：素材没有 ends，用 size_m 的长边对素材 rim 外框（实测 134.4 × 92.3 px，
 * viewBox 147×113 里有 6 px 透明边）→ k = 43 / 134.4 = 0.320 m/px。
 * 池的进深因此是 92.3 × 0.32 ≈ 29.5 m（素材标的 29 m，差 0.5 m 可忽略）。
 *
 * 位置：占位框中心 (120.1373917, 30.2343861 → -731.7, 1284.2)。这里离小南湖
 * 水边 32 m，四周再外扩 25×18 m 采样仍有 ≥12 m 净空，43×29 的池子放得下。
 * OSM 在花港一带只有 6 个无名小水面，最近的 29×25 m（501 m²）在 (-743, 1272)，
 * 不是红鱼池的实测轮廓（见 docs/WAVE3_LANDMARKS.md）。
 */
export const HUAGANG = Object.freeze({
  x: -731.7,
  y: 1284.2,
  pondWidth: 43,
  pondDepth: 29,
  artW: 134.4,      // 素材 rim 外框宽（px），只用于定标
  artH: 92.3,
  // 御碑亭：池西岸，离池心 34 m、离湖 45 m
  beiting: [-758, 1300],
});

/**
 * 柳浪闻莺（wave3-g，不出新资产）
 *
 * 东南岸约 1 km 沿湖带：以占位框中心为起点，沿真实岸线 ±500 m 内密植垂柳，
 * 只在离水 ≤15 m 的岸带里（两排：7 m / 12.5 m），比全湖通用的岸柳间距更密。
 * 大草坪北侧放御碑亭（复用断桥碑亭）。
 */
export const LIULANG = Object.freeze({
  x: 777.1,
  y: 21.2,
  bandHalf: 500,     // 沿湖带半长（米）
  rows: [7, 12.5],   // 离水边的两排距
  beiting: [812, 6],
  labelAt: [826, 30], // 名字落在草坪上（默认位置会埋进垂柳冠里）
});

/**
 * 缩放刻度（页面左侧那把尺）——全场唯一的缩放档位表。
 * ------------------------------------------------------------------
 * 五档，对数均分 0.20 px/m（全湖）→ 5.00 px/m（近观），每档差 2.24 倍，
 * 所以 5 个刻度在尺上等距、指针位置却是真实倍率的对数刻度。
 *
 * 这份表同时是滚轮/双击的吸附档（camera.js 的 ZOOM_STOPS 由它派生），
 * 尺上的刻度与吸附档因此永远一一对应，不会出现「点得到、滚不到」。
 * 曾到 8 档（末档 8.00「街景」，整屏只剩 90 m 宽的路面），已按反馈收到 5 档。
 */
export const SCALE_TICKS = Object.freeze([
  { scale: 0.20, name: '全湖', hint: '整湖 · 三岛 · 苏堤 · 环湖陆地' },
  { scale: 0.45, name: '环湖', hint: '环湖路径 · 堤线与岸线' },
  { scale: 1.00, name: '一隅', hint: '一岛一堤 · 湖面与岬角' },
  { scale: 2.24, name: '细节', hint: '桥 · 亭 · 树群与岸线起伏' },
  { scale: 5.00, name: '近观', hint: '桥面 · 碑亭 · 路上的人' },
]);

/**
 * 「全湖」档要一次装进屏幕的世界范围（米）——含岸外一点余量。
 * 0.20 px/m 按 1440 px 宽屏定的；手机 390 px 宽时 0.20 只能看到 1950 m，
 * 整湖会被裁掉，看上去就成了「默认聚焦湖心三潭印月」。
 * 所以最小档按屏幕宽高自适应缩小，中心始终是 VIEWS.full.center（湖心）。
 */
export const LAKE_FIT = Object.freeze({
  width: 2800,
  height: 3400,
  marginW: 0.92,
  marginH: 0.90,
  maxScale: 0.20,
  minScale: 0.08,
});

/** 传入屏幕的 CSS 像素宽高（不是含 500 px overscan 的画布宽） */
export function fitFullScale(screenW, screenH) {
  const w = Math.max(320, Number(screenW) || 1440);
  const h = Math.max(320, Number(screenH) || 900);
  const s = Math.min(
    LAKE_FIT.maxScale,
    (w * LAKE_FIT.marginW) / LAKE_FIT.width,
    (h * LAKE_FIT.marginH) / LAKE_FIT.height,
  );
  return Math.max(LAKE_FIT.minScale, s);
}

/**
 * 地标目录（页面左侧地标列表）。
 * ------------------------------------------------------------------
 * 顺序是一条环湖的走法：北岸断桥起步 → 孤山 → 栖霞岭 → 宝石山 →
 * 苏堤南下 → 花港 → 雷峰塔 → 柳浪 → 回到湖心的三潭印月。
 *
 * at   世界坐标（米，x 东 / y 南），与场景里实物落位一致
 * aim  取景中心相对锚点再往北抬多少米——立牌地标的锚点在塔/楼脚下，
 *      不抬的话画面一半是地面，塔顶尖会被裁掉
 * scale 点进去停在哪一档（px/m）
 */
export const PLACES = Object.freeze([
  { id: 'duanqiao', name: '断桥', hint: '北岸 · 白堤东端', at: [223, -1696], scale: 5.0, aim: 0 },
  { id: 'pinghu', name: '平湖秋月', hint: '孤山南麓', at: [PINGHU.x, PINGHU.y + 8], scale: 4.0, aim: -14 },
  { id: 'xiling', name: '西泠印社', hint: '孤山西端', at: lonlat(120.135, 30.2531), scale: 4.2, aim: -30 },
  { id: 'yuewang', name: '岳王庙', hint: '栖霞岭南麓', at: lonlat(120.13016, 30.25414), scale: 3.2, aim: -28 },
  { id: 'baochu', name: '保俶塔', hint: '宝石山顶', at: lonlat(120.14361, 30.26333), scale: 4.2, aim: -50 },
  { id: 'sudi', name: '苏堤', hint: '西岸 · 六桥', at: [-1040, 260], scale: 1.4, aim: 0 },
  { id: 'huagang', name: '花港观鱼', hint: '小南湖南岸', at: [HUAGANG.x, HUAGANG.y], scale: 4.5, aim: -6 },
  { id: 'leifeng', name: '雷峰塔', hint: '夕照山顶', at: lonlat(120.145, 30.23389), scale: 3.2, aim: -76 },
  { id: 'liulang', name: '柳浪闻莺', hint: '东南岸', at: [LIULANG.x, LIULANG.y], scale: 1.7, aim: 0 },
  { id: 'santan', name: '三潭印月', hint: '湖心 · 小瀛洲', at: [-435, 538], scale: 1.7, aim: 0 },
]);

/**
 * 船只参数
 * ------------------------------------------------------------------
 * speedMult 是整场倍率：船速本身用真实值（大 8 / 中 5 / 小 3 km/h）。
 * 早期演示用 ×10，大船跑到 80 km/h、车 300 km/h，近景像赛车；改 ×3 后
 * 大船 24 km/h、车 90 km/h，仍看得出在走，但每帧位移只有原来的 1/3，
 * 停靠占比也更自然。验收时可用 __lab.setBoatSpeed 调整。
 * hideSmallBelowScale：全湖/概览视角（< 0.5 px/m）隐藏 10 艘小船，只留大/中船。
 */
export const BOATS = Object.freeze({
  speedMult: 3,
  hideSmallBelowScale: 0.5,
  // 微缩地物的一致性：树有 20 px 的屏幕下限，船/车原先按真实米数走，
  // 全湖时 12 m 的中船只 2.4 px，看着像水面噪点。给一个「投影放大」：
  // 12 m 参照体在屏幕上不足 12 px 就按比例放大（所有船同倍率，相对大小不变），
  // 最多 3 倍；近景 1.5 倍，比真实略夸张，和 38 m 的树同一套微缩语言。
  sizeBoost: 1.8,
  refLen: 12,
  minPx: 13,
  boostMax: 3.2,
});

/**
 * 车辆参数
 * ------------------------------------------------------------------
 * speedMult 默认与船共用演示倍率（BOATS.speedMult）：车按真实车速
 * 30 / 25 / 15 km/h 模拟，再乘倍率播放——×3 时私家车 90 km/h、公交 75、
 * 观光车 45，慢逛的节奏。验收时 __lab.setCarSpeed 可单独调。
 * hideBelowScale：全湖（0.20 px/m）时一辆 4.7 m 私家车只有 0.9 px、
 * 一辆公交也只有 2.4 px，纯粹是噪点，整层隐藏；湖岸档（0.34 起）才显示。
 * 放大规则同船：以 5 m 参照体算屏幕下限 8 px，最多 4 倍；近景 1.6 倍。
 */
export const CARS = Object.freeze({
  speedMult: BOATS.speedMult,
  hideBelowScale: 0.28,
  sizeBoost: 2.4,
  refLen: 5,
  minPx: 8.5,
  boostMax: 4.2,
});

/**
 * 运动层（船 / 车 / 人 / 鸟，统一画在一张 canvas 上）
 * ------------------------------------------------------------------
 * lod：按当前 s（CSS px/m）决定每一类运动物是否出现。门槛集中在这里，
 * 改档不用翻渲染器；出现/消失都走 300 ms 淡入淡出，避免整层跳变。
 *   s ≥ 0.18  大画舫（Brief 写 0.40；实测默认视角 s=0.34、全湖取景 s=0.20，
 *             按 0.40 或 0.30 全湖都是一条船都没有，画面空掉。调到 0.18，
 *             让「全湖 0.20」这一档也能留住大画舫）
 *   s ≥ 1.50  中船 / 小船 / 公交 / 观光车
 *   s ≥ 2.50  私家车 / SUV / 出租车
 *   s ≥ 6.00  人物 / 白鹭 / 定点场景
 * viewMargin：视口外扩 10% 仍算「在画面里」，这圈内正常更新动画；
 * 之外的物体只按 1 Hz 推进路线位置（不换帧、不栅格化），回到视口时再淡入。
 */
export const MOTION = Object.freeze({
  lod: Object.freeze({
    // 大画舫 0.18：Brief 给的是 0.4，实测默认视角 s=0.34、全湖取景 s=0.20，
    // 0.4 / 0.3 都会让全湖一条船都没有。
    large: 0.18,
    // 中船/小船 1.0：Brief 写 1.5，那是按旧 8 档尺定的；收到 5 档后第 3 档
    // 是 1.00「一隅」，卡在 1.5 以上会让这一档整片湖面空着一条船都没有。
    // 压到 1.0，一隅档就有中船小船；「环湖」0.45 仍只有大画舫，远看只认大船。
    medium: 1.0, small: 1.0,
    bus: 1.5, cart: 1.5,
    // 私家车/SUV/出租 2.2：Brief 写的是 2.5，但那套数字是按旧的 8 档尺定的；
    // 收到 5 档后第 4 档是 2.24，卡在 2.5 以下会让「细节」整档没有私家车，
    // 只剩公交和观光车。压到 2.2，2.24 档照常有车，2.0 以下仍不出。
    sedan: 2.2, suv: 2.2, taxi: 2.2,
    // 人物/白鹭 3.0：「细节」2.24 档不出人（1.7 m 只有 3.8 px，是噪点），
    // 到「近观」5 出人；取 3.0 而不是 5 是为了留余量——用 5 会卡在边界上，
    // 滚轮/手势停在 4.98 就整层闪掉；也不能落到 3.2 这类现成档位上，
    // 否则那几档来回微动时人会忽隐忽现。取 3.0：断桥 5、花港 4.5、
    // 保俶塔/西泠 4.2、平湖秋月 4、岳王庙 3.2 都有人（岳庙门前正好有旅行团）。
    people: 3, egret: 3,
  }),
  fadeMs: 300,
  viewMargin: 0.10,
  offscreenStep: 1,     // 视口外每次推进 1 s
  dprCap: 2,
  bandMax: 3,           // 位图缓存最高 3× 素材原始像素
});

/**
 * 人物 / 小动物参数
 * ------------------------------------------------------------------
 * 素材 16 px/m，缩放 = 世界 px/m ÷ 16 × sizeBoost；每人每素材 2 帧，按
 * people.json 的 fps 循环；8 向贴图取最近一张、不旋转。锚点逐图读，脚底中心贴地。
 * sizeBoost：素材按真人 1.7 m 画，最大档 5 px/m 下只有 8.5 px 高——
 * 一个色点。乘 2.4（与车 CARS.sizeBoost 同值）补到 20 px：这正是上一版
 * 8 px/m × 1.5 的同一观感，缩小档位后人的大小不变、只是视野更宽。
 * 再大就会比桥栏高、腿比步道砖还长。要调改这一个数，不影响车船。
 * speedMult 与船车共用演示倍率：4 km/h 走路在 0.34 px/m 只有 0.4 px/s，
 * 不乘倍率几乎看不出在动。
 */
export const PEOPLE = Object.freeze({
  speedMult: BOATS.speedMult,
  sizeBoost: 2.4,
  walkers: 12,
  cyclists: 4,
  egrets: 3,
  walkKmh: 4,
  cycleKmh: 12,
  egretKmh: 25,
  egretLiftM: 4.8,     // 屏幕 y 上移 6 m × 0.8 × s ≈ 世界 4.8 m
  pathMarginM: 34,     // 步道两端留出的折返余量
});
