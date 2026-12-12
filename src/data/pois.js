/**
 * POI 与业务数据
 * ------------------------------------------------------------------
 * 与地图元素（registry.js）完全分离：
 *   - registry 描述「地图上画什么」
 *   - pois 描述「现实里有什么、信息从哪来、可不可信」
 *
 * 每条记录都带 meta：source 来源 / verifiedAt 最后核验 / confidence 可信程度。
 * 本阶段全部为示意数据，可信度统一标记为 low，避免把占位内容误当事实。
 */

import { ANCHORS } from './anchors.js';

const poi = ANCHORS.poi;
const her = ANCHORS.heritage;

const meta = (source = '示意数据（待实地核验）', verifiedAt = '2026-12-10', confidence = 'low') => ({
  source, verifiedAt, confidence,
});

const anchorMeta = (source, confidence = 'medium') => meta(source, '2026-12-10', confidence);

/** 地点 / 入口 / 集合点 / 上车点 / 码头 */
export const POIS = Object.freeze([
  {
    id: 'place-westlake', name: '西湖', kind: 'place',
    lonlat: [poi.westLakeCenter.lon, poi.westLakeCenter.lat],
    note: '水域中心，腾讯位置服务 POI',
    meta: anchorMeta('腾讯位置服务 POI 检索（2026-12-10）'),
  },
  {
    id: 'place-gushan', name: '孤山', kind: 'place', lonlat: [120.1378, 30.2550],
    note: '白堤西端，由平湖秋月碑与曲院风荷 POI 内插',
    meta: anchorMeta('国务院文保标志碑 + 腾讯 POI 内插', 'low'),
  },
  {
    id: 'gate-hubin', name: '湖滨一公园入口', kind: 'entrance', lonlat: [120.1620, 30.2450],
    note: '地铁龙翔桥方向；湖滨岸线内插点', meta: meta(),
  },
  {
    id: 'gate-sudi-south', name: '苏堤南口', kind: 'entrance',
    lonlat: [her.huagang.lon, her.huagang.lat],
    note: '花港观鱼文保碑方位', meta: anchorMeta('国务院文保标志碑坐标'),
  },
  {
    id: 'meet-duanqiao', name: '断桥集合点', kind: 'meeting',
    // 集合点在岸上（北山街断桥口），不用「碑坐标加偏移」——那样会偏移到桥面水里
    lonlat: [120.147511, 30.261108],
    note: '示例集合点，需确认具体标志物', meta: meta(),
  },
  {
    id: 'meet-hubin', name: '湖滨集合点', kind: 'meeting', lonlat: [120.1618, 30.2470],
    note: '示例集合点', meta: meta(),
  },
  {
    id: 'pickup-hubin', name: '湖滨上车点', kind: 'pickup', lonlat: [120.1645, 30.2490],
    note: '网约车定位参考，实际以平台为准', meta: meta('示意数据（需平台核验）'),
  },
  {
    id: 'pickup-duanqiao', name: '断桥上车点', kind: 'pickup', lonlat: [120.1480, 30.2615],
    note: '示例上车点', meta: meta('示意数据（需平台核验）'),
  },
  {
    id: 'dock-hubin', name: '湖滨码头', kind: 'dock', lonlat: [120.1610, 30.2495],
    note: '游船线起点之一', meta: meta('示意数据（需船务方核验）'),
  },
  {
    id: 'dock-yuemiao', name: '岳庙码头', kind: 'dock', lonlat: [120.133801, 30.253979],
    note: '示例码头', meta: meta('示意数据（需船务方核验）'),
  },
  {
    id: 'dock-huagang', name: '花港码头', kind: 'dock', lonlat: [her.huagang.lon, her.huagang.lat],
    note: '示例码头', meta: meta('示意数据（需船务方核验）'),
  },
]);

/** 路线数据：几何与业务属性一并存储，和地图骨架路径分离 */
export const ROUTES = Object.freeze([
  {
    id: 'route-boat', name: '环湖游船线', kind: 'boat',
    stops: ['dock-hubin', 'dock-yuemiao', 'dock-huagang'],
    durationMin: null, // 班次 / 时长本阶段不接
    note: '只存线路拓扑，不接实时班次', meta: meta('示意数据（需船务方核验）'),
  },
  {
    id: 'route-sudi', name: '苏堤步行线', kind: 'walk',
    stops: ['gate-sudi-south', 'meet-duanqiao'],
    durationMin: null, note: '步行路线示意', meta: meta(),
  },
]);

/** 按类型分组，供 UI 图例使用
 *  priority 决定避让时的胜负：数字大者保留。断桥口这种地方同时有
 *  集合点 / 上车点 / 码头，缩远了必须有个先让位的次序。
 */
export const POI_KINDS = Object.freeze({
  place: { label: '地点', color: 'var(--poi-place)', priority: 30 },
  entrance: { label: '入口', color: 'var(--poi-entrance)', priority: 55 },
  meeting: { label: '集合点', color: 'var(--poi-meeting)', priority: 45 },
  pickup: { label: '上车点', color: 'var(--poi-pickup)', priority: 40 },
  dock: { label: '码头', color: 'var(--poi-dock)', priority: 65 },
});
