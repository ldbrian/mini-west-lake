/**
 * 人工标注坐标的覆盖表（Calibration Overrides）
 * ------------------------------------------------------------------
 * 原始坐标在 `registry.js`（地标）与 `pois.js`（POI）里，是本轮之前
 * 用「腾讯 POI 代表点 + 内插占位」拼出来的，多个点位落在水里。
 *
 * 本模块不复写原始数据，只叠一层覆盖：渲染时先查这里，查不到才用原值。
 * 覆盖表由「标注模式」拖动产生，落盘到 src/data/calibration.json
 * （通过 serve.js 的 /api/calibration 接口，浏览器不能直接写文件）。
 *
 * 设计约束：
 *   - 原始数据保持不动，随时可以「全部还原」回到交付时的状态；
 *   - 覆盖表是稀疏的，只记改过的点，diff 可读；
 *   - 值一律 [lon, lat]，6 位小数（约 0.1 m），与 geo.js 的投影一致。
 */

const KINDS = ['landmark', 'poi'];
const ENDPOINT = '/api/calibration';

const overrides = { landmark: new Map(), poi: new Map() };
let disk = '{}'; // 上次落盘的内容，用于判断是否有未保存改动
let rev = 0;

const clone = (v) => (Array.isArray(v) ? [v[0], v[1]] : v);

function kindOf(kind) {
  return KINDS.indexOf(kind) >= 0 ? kind : null;
}

/** 读取覆盖值；没有则返回 null */
export function getOverride(kind, id) {
  const k = kindOf(kind);
  if (!k) return null;
  const hit = overrides[k].get(id);
  return hit ? clone(hit) : null;
}

/** 有覆盖用覆盖，否则用 fallback（原值） */
export function resolveLonLat(kind, id, fallback) {
  return getOverride(kind, id) || fallback;
}

/** 写入一个点（经纬度数组） */
export function setOverride(kind, id, lonlat) {
  const k = kindOf(kind);
  if (!k || !Array.isArray(lonlat) || lonlat.length !== 2) return false;
  if (!Number.isFinite(lonlat[0]) || !Number.isFinite(lonlat[1])) return false;
  overrides[k].set(id, [lonlat[0], lonlat[1]]);
  rev += 1;
  return true;
}

/** 撤销一个点 */
export function clearOverride(kind, id) {
  const k = kindOf(kind);
  if (!k) return false;
  const removed = overrides[k].delete(id);
  if (removed) rev += 1;
  return removed;
}

/** 全部还原（清空内存里的覆盖，不落盘；要落盘请接着调 save） */
export function clearAllOverrides() {
  const had = overrides.landmark.size + overrides.poi.size;
  overrides.landmark.clear();
  overrides.poi.clear();
  if (had) rev += 1;
  return had;
}

export function overrideCount() {
  return overrides.landmark.size + overrides.poi.size;
}

export function revision() {
  return rev;
}

/** 覆盖表快照（可直接 JSON 化 / 落盘） */
export function snapshot() {
  const out = {};
  KINDS.forEach((kind) => {
    const group = overrides[kind];
    if (!group.size) return;
    out[kind] = {};
    group.forEach((value, id) => { out[kind][id] = clone(value); });
  });
  return out;
}

/** 是否有未落盘的改动 */
export function isDirty() {
  return JSON.stringify(snapshot()) !== disk;
}

/** 从项目读取覆盖表（页面启动时调一次；失败不阻断渲染） */
export async function loadOverrides() {
  try {
    const response = await fetch(ENDPOINT, { cache: 'no-store' });
    if (!response.ok) return false;
    const raw = await response.json();
    overrides.landmark.clear();
    overrides.poi.clear();
    KINDS.forEach((kind) => {
      const group = raw?.[kind];
      if (!group || typeof group !== 'object') return;
      Object.keys(group).forEach((id) => {
        const v = group[id];
        if (Array.isArray(v) && v.length === 2 && v.every(Number.isFinite)) {
          overrides[kind].set(id, [v[0], v[1]]);
        }
      });
    });
    disk = JSON.stringify(snapshot());
    rev += 1;
    return true;
  } catch {
    return false;
  }
}

/** 写回项目文件 */
export async function saveOverrides() {
  const payload = snapshot();
  const body = JSON.stringify(payload);
  const response = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) {
    throw new Error(result.error || `HTTP ${response.status}`);
  }
  disk = JSON.stringify(payload);
  return result.count ?? overrideCount();
}
