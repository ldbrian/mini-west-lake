/**
 * 地理投影与矢量路径工具
 * ------------------------------------------------------------------
 * 使用原点附近的等距圆柱近似：在西湖几公里的尺度上误差可忽略，
 * 在杭州疆域尺度上属于示意级（brief 明确不要求测绘级精度）。
 */
import { GEO_ORIGIN } from './config.js';

const RAD = Math.PI / 180;
const METERS_PER_DEG_LAT = 110574;
const METERS_PER_DEG_LON = 111320 * Math.cos(GEO_ORIGIN.lat * RAD);

/** 经纬度 → 世界坐标（米） */
export function toWorld(lon, lat) {
  return {
    x: (lon - GEO_ORIGIN.lon) * METERS_PER_DEG_LON,
    y: -(lat - GEO_ORIGIN.lat) * METERS_PER_DEG_LAT, // 北在上 → y 取负
  };
}

/** 经纬度 → [x, y] */
export function lonlat(lon, lat) {
  const p = toWorld(lon, lat);
  return [p.x, p.y];
}

/** 世界坐标 → 经纬度（用于 HUD 显示） */
export function fromWorld(x, y) {
  return {
    lon: GEO_ORIGIN.lon + x / METERS_PER_DEG_LON,
    lat: GEO_ORIGIN.lat - y / METERS_PER_DEG_LAT,
  };
}

const n = (v) => Math.round(v * 10) / 10;

/** 折线路径 */
export function polyline(points, closed = false) {
  if (!points.length) return '';
  const body = points.map((p, i) => `${i ? 'L' : 'M'} ${n(p[0])} ${n(p[1])}`).join(' ');
  return closed ? `${body} Z` : body;
}

/**
 * Catmull-Rom 转三次贝塞尔的平滑路径。
 * 湖岸线、山体、钱塘江都用它保持自然曲线；tension 可调平滑程度。
 */
export function smoothPath(points, closed = false, tension = 1) {
  if (!points.length) return '';
  if (points.length < 3) return polyline(points, closed);

  const count = points.length;
  const at = (i) => {
    if (closed) return points[((i % count) + count) % count];
    return points[Math.max(0, Math.min(count - 1, i))];
  };

  let d = `M ${n(points[0][0])} ${n(points[0][1])}`;
  const segments = closed ? count : count - 1;
  for (let i = 0; i < segments; i += 1) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    const c1x = p1[0] + ((p2[0] - p0[0]) / 6) * tension;
    const c1y = p1[1] + ((p2[1] - p0[1]) / 6) * tension;
    const c2x = p2[0] - ((p3[0] - p1[0]) / 6) * tension;
    const c2y = p2[1] - ((p3[1] - p1[1]) / 6) * tension;
    d += ` C ${n(c1x)} ${n(c1y)} ${n(c2x)} ${n(c2y)} ${n(p2[0])} ${n(p2[1])}`;
  }
  return closed ? `${d} Z` : d;
}

/**
 * Catmull-Rom 平滑后的「稠密采样点」（世界坐标）。
 * smoothPath 直接吐贝塞尔 `d`，没法逐点处理；需要「先平滑、再把点推离水域」
 * 这类几何修正时用它：曲线形状与 smoothPath(同 tension) 完全一致，
 * 只是把每段贝塞尔按 perSeg 采成点列。
 */
export function smoothPoints(points, closed = false, tension = 1, perSeg = 16) {
  if (!points || points.length < 3) return points ? points.map((p) => [...p]) : [];
  const count = points.length;
  const at = (i) => {
    if (closed) return points[((i % count) + count) % count];
    return points[Math.max(0, Math.min(count - 1, i))];
  };
  const out = [];
  const segments = closed ? count : count - 1;
  for (let i = 0; i < segments; i += 1) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    const c1x = p1[0] + ((p2[0] - p0[0]) / 6) * tension;
    const c1y = p1[1] + ((p2[1] - p0[1]) / 6) * tension;
    const c2x = p2[0] - ((p3[0] - p1[0]) / 6) * tension;
    const c2y = p2[1] - ((p3[1] - p1[1]) / 6) * tension;
    const last = closed ? perSeg : perSeg;
    for (let s = 0; s < last; s += 1) {
      const t = s / perSeg;
      const u = 1 - t;
      const a = u * u * u;
      const b = 3 * u * u * t;
      const c = 3 * u * t * t;
      const d = t * t * t;
      out.push([
        a * p1[0] + b * c1x + c * c2x + d * p2[0],
        a * p1[1] + b * c1y + c * c2y + d * p2[1],
      ]);
    }
  }
  if (!closed) out.push([points[count - 1][0], points[count - 1][1]]);
  return out;
}

/** 经纬度数组 → 平滑世界路径（常用捷径） */
export function geoPath(pairs, closed = false, tension = 1) {
  return smoothPath(pairs.map(([lon, lat]) => lonlat(lon, lat)), closed, tension);
}

/** 两点距离（米） */
export function distance(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}
