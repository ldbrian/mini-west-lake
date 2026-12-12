/**
 * 零依赖静态服务器（仅用于本地预览原型）
 * 运行：node serve.js  →  http://127.0.0.1:4173
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 4173);
const CALIB_FILE = path.join(ROOT, 'src', 'data', 'calibration.json');
// 实验页可视化校准的覆盖表（世界坐标，只给 lab/calib 用，不动正式地图数据）
const OVERRIDES_FILE = path.join(ROOT, 'src', 'data', 'lab-overrides.json');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

/**
 * 人工标注坐标的读写接口（只碰 src/data/calibration.json 这一个文件）
 *   GET  /api/calibration  → 当前覆盖表（不存在则 {}）
 *   POST /api/calibration  ← { landmark: {id:[lon,lat]}, poi: {...} }
 * 只在本地原型上跑，不做鉴权；写入前校验键名与数值范围，避免写坏数据。
 */
const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
function validLonLat(v) {
  return Array.isArray(v) && v.length === 2 && isNumber(v[0]) && isNumber(v[1])
    && v[0] > 119.9 && v[0] < 120.4 && v[1] > 30.1 && v[1] < 30.4;
}
function sanitize(raw) {
  const out = {};
  ['landmark', 'poi'].forEach((kind) => {
    const group = raw?.[kind];
    if (!group || typeof group !== 'object') return;
    const clean = {};
    Object.keys(group).forEach((id) => {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return;
      if (!validLonLat(group[id])) return;
      clean[id] = [
        Math.round(group[id][0] * 1e6) / 1e6,
        Math.round(group[id][1] * 1e6) / 1e6,
      ];
    });
    if (Object.keys(clean).length) out[kind] = clean;
  });
  return out;
}

function handleCalibration(req, res) {
  if (req.method === 'GET') {
    fs.readFile(CALIB_FILE, 'utf8', (error, data) => {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      if (error) { res.end('{}'); return; }
      res.end(data);
    });
    return;
  }
  if (req.method !== 'POST') {
    res.writeHead(405);
    res.end('Method not allowed');
    return;
  }
  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
    if (body.length > 1e6) req.destroy();
  });
  req.on('end', () => {
    let payload;
    try {
      payload = sanitize(JSON.parse(body));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'JSON 解析失败' }));
      return;
    }
    fs.writeFile(CALIB_FILE, `${JSON.stringify(payload, null, 2)}\n`, 'utf8', (error) => {
      res.writeHead(error ? 500 : 200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(error
        ? { ok: false, error: error.message }
        : { ok: true, count: Object.values(payload).reduce((n, g) => n + Object.keys(g).length, 0) }));
    });
  });
}

/**
 * 实验页可视化校准：覆盖表的读写。
 *   GET  /api/lab-overrides  → { version, updatedAt, roads, placeholders, pois }
 *   POST /api/lab-overrides  ← 同上（只接受世界米坐标，逐项校验后落盘）
 * 只写 src/data/lab-overrides.json 一个文件，不碰正式地图的骨架/提取数据。
 */
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const inRange = (v, lo, hi) => isNum(v) && v >= lo && v <= hi;
const r1 = (v) => Math.round(v * 10) / 10;

function cleanPoints(list, max) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((p) => Array.isArray(p) && p.length === 2 && inRange(p[0], -20000, 20000) && inRange(p[1], -20000, 20000))
    .slice(0, max)
    .map((p) => [r1(p[0]), r1(p[1])]);
}

function sanitizeOverrides(raw) {
  const out = { version: 1, updatedAt: new Date().toISOString(), roads: {}, placeholders: {}, pois: [] };
  if (!raw || typeof raw !== 'object') return out;

  if (raw.roads && typeof raw.roads === 'object') {
    Object.keys(raw.roads).slice(0, 40).forEach((id) => {
      if (!ID_RE.test(id)) return;
      const pts = cleanPoints(raw.roads[id]?.points, 400);
      if (pts.length >= 2) out.roads[id] = { points: pts };
    });
  }
  if (raw.placeholders && typeof raw.placeholders === 'object') {
    Object.keys(raw.placeholders).slice(0, 80).forEach((id) => {
      if (!ID_RE.test(id)) return;
      const p = raw.placeholders[id];
      if (inRange(p?.x, -20000, 20000) && inRange(p?.y, -20000, 20000)) {
        out.placeholders[id] = { x: r1(p.x), y: r1(p.y) };
      }
    });
  }
  if (Array.isArray(raw.pois)) {
    out.pois = raw.pois.slice(0, 200).filter((p) => p && ID_RE.test(String(p.id || ''))
      && inRange(p.x, -20000, 20000) && inRange(p.y, -20000, 20000))
      .map((p) => ({
        id: String(p.id),
        name: String(p.name || '未命名点位').slice(0, 24),
        kind: ['poi', 'heritage', 'island', 'note'].includes(p.kind) ? p.kind : 'poi',
        x: r1(p.x),
        y: r1(p.y),
        w: inRange(p.w, 8, 400) ? r1(p.w) : 60,
        h: inRange(p.h, 8, 400) ? r1(p.h) : 48,
      }));
  }
  return out;
}

function handleOverrides(req, res) {
  if (req.method === 'GET') {
    fs.readFile(OVERRIDES_FILE, 'utf8', (error, data) => {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      if (error) { res.end(JSON.stringify({ version: 1, roads: {}, placeholders: {}, pois: [] })); return; }
      res.end(data);
    });
    return;
  }
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }));
    return;
  }
  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
    if (body.length > 2e6) req.destroy();
  });
  req.on('end', () => {
    let payload;
    try {
      payload = sanitizeOverrides(JSON.parse(body));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'JSON 解析失败' }));
      return;
    }
    const text = `${JSON.stringify(payload, null, 2)}\n`;
    const tmp = `${OVERRIDES_FILE}.tmp`;
    fs.writeFile(tmp, text, 'utf8', (error) => {
      if (error) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: error.message }));
        return;
      }
      fs.rename(tmp, OVERRIDES_FILE, (err2) => {
        res.writeHead(err2 ? 500 : 200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(err2
          ? { ok: false, error: err2.message }
          : {
            ok: true,
            updatedAt: payload.updatedAt,
            roads: Object.keys(payload.roads).length,
            placeholders: Object.keys(payload.placeholders).length,
            pois: payload.pois.length,
          }));
      });
    });
  });
}

http.createServer((req, res) => {
  let pathname = decodeURIComponent(req.url.split('?')[0]);
  if (pathname === '/api/calibration') { handleCalibration(req, res); return; }
  if (pathname === '/api/lab-overrides') { handleOverrides(req, res); return; }
  if (pathname === '/') pathname = '/index.html';
  const filePath = path.resolve(ROOT, `.${pathname}`);

  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(filePath)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(data);
  });
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Westlake prototype: http://127.0.0.1:${PORT}`);
});
