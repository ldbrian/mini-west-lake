/**
 * 真实地理锚点表（合规数据源）
 * ------------------------------------------------------------------
 * 本表只存「可核验的点」，不引入任何境外地图瓦片或矢量数据。
 *
 * 数据源分级：
 *   A — 国务院全国重点文物保护单位标志碑坐标（西湖十景御碑亭）
 *   B — 腾讯位置服务 POI 查询结果（景区/行政区中心）
 *   C — 公开百科/权威资料给出的中心点与尺度（用于约束几何）
 *   D — 基于 A/B/C 的内插点，仅用于连接曲线，不作为独立事实
 *
 * 注意：A 类是「御碑亭」坐标，不总等于景点本体坐标（例如雷峰夕照碑
 * 在塔北约 300 m）。B 类是 POI 代表点。两者混用时以 B 定本体、A 定方位。
 */

export const ANCHORS = Object.freeze({
  // A 类：全国重点文物保护单位「西湖十景」标志碑
  heritage: Object.freeze({
    sudi:        { name: '苏堤春晓', lat: 30.2461972, lon: 120.1332361 },
    threePools:  { name: '三潭印月', lat: 30.2401889, lon: 120.1399389 },
    nanping:     { name: '南屏晚钟', lat: 30.2317833, lon: 120.1444111 },
    shuangfeng:  { name: '双峰插云', lat: 30.2499250, lon: 120.1180972 },
    pinghu:      { name: '平湖秋月', lat: 30.2546778, lon: 120.1414694 },
    duanqiao:    { name: '断桥残雪', lat: 30.2615306, lon: 120.1473667 },
    quyuan:      { name: '曲院风荷', lat: 30.2533000, lon: 120.1306722 },
    liulang:     { name: '柳浪闻莺', lat: 30.2458083, lon: 120.1530806 },
    huagang:     { name: '花港观鱼', lat: 30.2343861, lon: 120.1373917 },
    leifeng:     { name: '雷峰夕照', lat: 30.2340639, lon: 120.1440278 },
  }),

  // B 类：腾讯位置服务 POI 代表点
  // 2026-12-10 修正三处：腾讯代表点会落在水面里（景区中心点取的是「水面几何中心」），
  // 已改为「底图提取的岛心 / 文保碑」——见 docs/POSITION_CALIBRATION.md 的核对表。
  poi: Object.freeze({
    westLakeCenter: { name: '西湖水域中心', lat: 30.24583,  lon: 120.14167 },
    brokenBridge:   { name: '断桥',         lat: 30.2615306, lon: 120.1473667 }, // A 类断桥残雪碑（北桥头），原 POI 落水 66 m
    baochuPagoda:   { name: '保俶塔',       lat: 30.260985, lon: 120.148104 },
    leiFengPagoda:  { name: '雷峰塔景区',   lat: 30.230963, lon: 120.148931 },
    threePoolsIsle: { name: '三潭印月岛',   lat: 30.24121,  lon: 120.14048  }, // 底图提取的小瀛洲岛心，原 POI 偏东 470 m
    quyuanPark:     { name: '曲院风荷景区', lat: 30.2533,   lon: 120.1306722 }, // A 类曲院风荷碑（陆上，离岸 8 m），原 POI 落西里湖 326 m
    huxinTingIsle:  { name: '湖心亭岛',     lat: 30.24833,  lon: 120.13972  }, // 维基/管委会 0.62 公顷，对得上底图 6k m² 小岛
    ruangongdunIsle: { name: '阮公墩岛',    lat: 30.24877,  lon: 120.13679  }, // 湖心亭以西约 290 m，底图 8k m² 小岛
    xihuDistrict:   { name: '西湖区',       lat: 30.259242, lon: 120.130396 },
    scenicArea:     { name: '西湖风景名胜区', lat: 30.221378, lon: 120.121431 },
    wulin:          { name: '武林广场',     lat: 30.274944, lon: 120.159694 },
    eastRailway:    { name: '杭州东站',     lat: 30.291089, lon: 120.213041 },
    binjiang:       { name: '滨江区',       lat: 30.208332, lon: 120.211981 },
    linping:        { name: '临平区',       lat: 30.419154, lon: 120.299222 },
  }),

  // C 类：公开权威尺度（用于校验几何，不单独定位）
  scale: Object.freeze({
    waterAreaKm2: 6.38,
    lengthKm: 3.2,
    widthKm: 2.8,
    shorelineKm: 15,
    causewaySudiM: 2797,
    causewayBaidiM: 987,
  }),
});

/** 锚点来源说明，供 HUD / 文档直接引用 */
export const ANCHOR_SOURCES = Object.freeze({
  A: '国务院第七批全国重点文物保护单位·西湖十景标志碑坐标',
  B: '腾讯位置服务 POI 检索（2026-12-10）',
  C: '西湖风景名胜区管委会 / 公开百科资料',
  D: '基于真实锚点的内插连接点',
});
