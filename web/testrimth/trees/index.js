// Existing trees as points (lat, lon, crown radius) read from the base-map satellite image (Esri World Imagery, zoom 18, about 0.55 m per pixel).
// Server side: ensure(zone) analyses the tiles on two worker threads and caches each 2 x 2 tile block on disk, so a place is analysed once.
// Engine side: index(zone, tx, ty) reads the cached blocks and answers shelter, occupancy and proximity questions per tree.
'use strict';
const fs = require('fs'), path = require('path'), WT = require('worker_threads');
const Z = 18, N = 2 ** Z, B = 2, VERSION = 1, M = 111320, DIR = path.join(__dirname, '..', 'data', 'trees'), MAX_BLOCKS = 560, UP_M = 150;
const lonX = lo => (lo + 180) / 360 * N, latY = la => (1 - Math.asinh(Math.tan(la * Math.PI / 180)) / Math.PI) / 2 * N, xLon = x => x / N * 360 - 180, yLat = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / N))) * 180 / Math.PI;
const fileOf = (bx, by) => path.join(DIR, `${Z}_${bx}_${by}.json`), readBlock = (bx, by) => { try { const c = JSON.parse(fs.readFileSync(fileOf(bx, by), 'utf8')); return c.v === VERSION ? c : null; } catch { return null; } };
function inRing(x, y, V) { let c = false; for (let i = 0, j = V.length - 1; i < V.length; j = i++) if ((V[i][1] > y) !== (V[j][1] > y) && x < (V[j][0] - V[i][0]) * (y - V[i][1]) / (V[j][1] - V[i][1]) + V[i][0]) c = !c; return c; }
function ringOf(z) { if (z.shape === 'polygon') return z.polygon; const R = z.half_m || z.radius_m, [la, lo] = z.center, kx = M * Math.cos(la * Math.PI / 180); if (z.shape === 'circle') return Array.from({ length: 24 }, (_, i) => [la + R * Math.sin(i * Math.PI / 12) / M, lo + R * Math.cos(i * Math.PI / 12) / kx]); const h = R * 1.01; return [[la + h / M, lo - h / kx], [la + h / M, lo + h / kx], [la - h / M, lo + h / kx], [la - h / M, lo - h / kx]]; }
// Tile blocks that cover the zone and the strip just upwind of it (trees there shelter the zone too)
function blocksOf(z, tx = 0.41, ty = -0.91) { const R = ringOf(z), kx = M * Math.cos(R[0][0] * Math.PI / 180), out = new Map();
  for (const s of [0, UP_M]) { const V = R.map(p => [lonX(p[1] - tx * s / kx), latY(p[0] - ty * s / M)]), xs = V.map(v => v[0]), ys = V.map(v => v[1]);
    for (let x = Math.floor(Math.min(...xs)); x <= Math.max(...xs); x++) for (let y = Math.floor(Math.min(...ys)); y <= Math.max(...ys); y++) { const bx = Math.floor(x / B), by = Math.floor(y / B), k = bx + '_' + by; if (out.has(k)) continue;
      let h = V.some(v => Math.floor(v[0]) === x && Math.floor(v[1]) === y); for (let a = 0; a <= 4 && !h; a++) for (let b = 0; b <= 4 && !h; b++) h = inRing(x + a / 4, y + b / 4, V); if (h) out.set(k, [bx, by]); } }
  return [...out.values()]; }
// ── worker side: download, decode and detect one block ──
async function analyse(blocks) {
  const { detectBlock } = require('./detect'), decode = require('./jpeg-decoder'), OSM = require('../osm.js'), W = B * 256, mem = new Map(), q = [], S = { tiles: 0, failed: 0, removed_road: 0, removed_building: 0 }; let run = 0;
  const agent = new (require('https').Agent)({ keepAlive: true, maxSockets: 24 }), tile = (x, y) => new Promise(ok => { const r = require('https').get(`https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${Z}/${y}/${x}`, { agent, timeout: 8000 }, s => { if (s.statusCode !== 200) { s.resume(); return ok(null); } const c = []; s.on('data', d => c.push(d)); s.on('end', () => ok(s.complete ? Buffer.concat(c) : null)); s.on('error', () => ok(null)); }); r.on('timeout', () => r.destroy()); r.on('error', () => ok(null)); });
  const pump = () => { while (run < 24 && q.length) { run++; q.shift()().finally(() => { run--; pump(); }); } };
  const get = (x, y) => { const k = x + '_' + y; if (!mem.has(k)) mem.set(k, new Promise(res => { q.push(async () => { for (let a = 0; a < 2; a++) { const b = await tile(x, y); if (b) { S.tiles++; return res(b); } } S.failed++; res(null); }); pump(); })); return mem.get(k); };
  for (const [bx, by] of blocks) for (let i = 0; i < B; i++) for (let j = 0; j < B; j++) get(bx * B + i, by * B + j);
  const px = Buffer.allocUnsafe(W * W * 4);
  for (const [bx, by] of blocks) { const mpp = 156543.03392 * Math.cos(yLat((by + 0.5) * B) * Math.PI / 180) / N; let miss = 0; px.fill(255);
    for (let i = 0; i < B; i++) for (let j = 0; j < B; j++) { const k = (bx * B + i) + '_' + (by * B + j), b = await get(bx * B + i, by * B + j); let d = null; mem.delete(k); if (b) try { d = decode(b, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 64 }).data; } catch { } if (!d) { miss++; continue; }
      for (let y = 0; y < 256; y++) px.set(d.subarray(y * 1024, y * 1024 + 1024), ((j * 256 + y) * W + i * 256) * 4); }
    const t = [];
    for (const c of detectBlock(px, W, W, mpp).trees) { const la = +yLat(by * B + (c.y + 0.5) / 256).toFixed(6), lo = +xLon(bx * B + (c.x + 0.5) / 256).toFixed(6);
      if (OSM.roadEdge(la, lo).d < (c.gb < 0.22 ? 4 : 1)) { S.removed_road++; continue; } if (OSM.bldDist(la, lo).d < 1) { S.removed_building++; continue; }   // carriageways and roofs from OpenStreetMap
      t.push([la, lo, +(c.r * mpp).toFixed(1), c.big ? 1 : 0]); }
    if (!miss) { const f = fileOf(bx, by), tmp = f + '.' + process.pid + '.' + WT.threadId; fs.writeFileSync(tmp, JSON.stringify({ v: VERSION, t })); fs.renameSync(tmp, f); } }
  agent.destroy(); return S;
}
if (!WT.isMainThread && WT.workerData && WT.workerData.treeBlocks) analyse(WT.workerData.treeBlocks).then(s => WT.parentPort.postMessage(s));
// ── server side ──
let PRE = null;   // the advance analysis now running (one at a time)
// Advance analysis while the user is still drawing: the blocks nearest the given area first, at most `limit` of them; a study never waits on it for long
async function prewarm(z, limit = 160) {
  if (PRE) return { busy: true }; const ws = [], c = ringOf(z).reduce((a, p, i, A) => [a[0] + p[0] / A.length, a[1] + p[1] / A.length], [0, 0]), cx = lonX(c[1]) / B, cy = latY(c[0]) / B;
  const near = blocksOf(z).filter(b => !readBlock(...b)).sort((a, b) => (a[0] - cx) ** 2 + (a[1] - cy) ** 2 - (b[0] - cx) ** 2 - (b[1] - cy) ** 2).slice(0, limit);
  if (!near.length) return { blocks: 0 };
  const run = PRE = { ws, keys: new Set(near.map(b => b.join('_'))), p: analyseBlocks(near, { onWorker: w => ws.push(w), timeout: 60000 }) };
  try { return Object.assign({ blocks: near.length }, await run.p); } finally { if (PRE === run) PRE = null; }
}
function stopPrewarm() { const r = PRE; if (!r) return; PRE = null; for (const w of r.ws) w.terminate(); }   // finished blocks are already on disk
async function analyseBlocks(todo, opt) {
  const S = { tiles: 0, failed: 0 }; fs.mkdirSync(DIR, { recursive: true }); const h = Math.ceil(todo.length / 2), parts = [todo.slice(0, h), todo.slice(h)].filter(p => p.length);
    const R = await Promise.all(parts.map(p => new Promise(res => { const w = new WT.Worker(__filename, { workerData: { treeBlocks: p }, resourceLimits: { maxOldGenerationSizeMb: 160 } }), kill = setTimeout(() => { w.terminate(); res({ timeout: true }); }, opt.timeout || 60000), end = v => { clearTimeout(kill); w.terminate(); res(v); }; if (opt.onWorker) opt.onWorker(w); w.on('message', end); w.on('error', e => end({ error: e.message })); w.on('exit', () => end({ error: 'stopped' })); })));
    for (const r of R) { S.tiles += r.tiles || 0; S.failed += r.failed || 0; if (r.error || r.timeout) S.error = r.error || 'timeout'; }
  return S; }
// Optional GPU path: run(task) sends the block list to the GPU worker, which downloads the same tiles, runs the same detector (a PyTorch
// port of detect.js) and returns crowns in block pixels. Here they get the same road and building filter and are cached like CPU blocks.
const mppOf = by => 156543.03392 * Math.cos(yLat((by + 0.5) * B) * Math.PI / 180) / N;
async function gpuBlocks(todo, run) {
  const { P } = require('./detect'), r = await run({ mode: 'canopy', B, Z, url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/18/{y}/{x}', P, blocks: todo.map(([bx, by]) => [bx, by, mppOf(by)]) });
  if (!r || !Array.isArray(r.blocks)) return { fallback: (r && r.fallback) || 'no_answer' };
  const OSM = require('../osm.js'), want = new Set(todo.map(b => b.join('_'))), done = new Set(), S = { blocks: 0, trees: 0, removed_road: 0, removed_building: 0, ms: r.ms, fetch_ms: r.fetch_ms, fetch_wait_ms: r.fetch_wait_ms, decode_ms: r.decode_ms, detect_ms: r.detect_ms, batch: r.batch, graph: r.graph, tiles_failed: r.tiles_failed, device: r.device };
  fs.mkdirSync(DIR, { recursive: true });
  for (const b of r.blocks) { const k = b && Array.isArray(b.b) ? b.b.join('_') : ''; if (!want.has(k) || done.has(k) || b.miss || !Array.isArray(b.t)) continue;
    const [bx, by] = b.b, mpp = mppOf(by), W = B * 256, t = [];
    if (!b.t.every(c => Array.isArray(c) && c.length === 5 && c.every(Number.isFinite) && c[0] >= 0 && c[0] < W && c[1] >= 0 && c[1] < W && c[2] > 0 && c[2] <= 20 / mpp)) continue;
    for (const [x, y, rr, big, gb] of b.t) { const la = +yLat(by * B + (y + 0.5) / 256).toFixed(6), lo = +xLon(bx * B + (x + 0.5) / 256).toFixed(6);
      if (OSM.roadEdge(la, lo).d < (gb < 0.22 ? 4 : 1)) { S.removed_road++; continue; } if (OSM.bldDist(la, lo).d < 1) { S.removed_building++; continue; }   // carriageways and roofs from OpenStreetMap, as in analyse()
      t.push([la, lo, +(rr * mpp).toFixed(1), big ? 1 : 0]); }
    const f = fileOf(bx, by), tmp = f + '.' + process.pid + '.gpu'; fs.writeFileSync(tmp, JSON.stringify({ v: VERSION, t })); fs.renameSync(tmp, f); done.add(k); S.blocks++; S.trees += t.length; }
  return { done, stats: S };
}
async function ensure(z, opt = {}) {
  if (PRE) { const miss = blocksOf(z).filter(b => !readBlock(...b)); if (miss.some(b => PRE.keys.has(b.join('_')))) await Promise.race([PRE.p.catch(() => { }), new Promise(r => setTimeout(r, 20000))]); else stopPrewarm(); }   // blocks the advance analysis is working on are not started twice; work elsewhere gives way
  const t0 = Date.now(), all = blocksOf(z), todo = all.filter(b => !readBlock(...b)), S = { blocks: all.length, cached: all.length - todo.length, tiles: 0, failed: 0 };
  if (todo.length > MAX_BLOCKS) return Object.assign(S, { ok: false, reason: 'zone_too_large', ms: Date.now() - t0 });
  if (todo.length && opt.gpu) { const g = await gpuBlocks(todo, opt.gpu).catch(e => ({ error: e.message })); S.gpu = g.stats || { fallback: g.error || g.fallback || 'none' };
    if (g.done) { const left = todo.filter(b => !g.done.has(b.join('_'))); todo.length = 0; todo.push(...left); } }   // blocks the GPU did not finish (failed tiles, invalid answer) go to the CPU path below
  if (todo.length) { todo.sort((a, b) => a[0] - b[0] || a[1] - b[1]); const r = await analyseBlocks(todo, opt); S.tiles = r.tiles; S.failed = r.failed; if (r.error) S.error = r.error; }
  S.ok = all.every(b => readBlock(...b)); S.ms = Date.now() - t0; return S;
}
// ── engine side ──
const WAKE_H = 12, WAKE_P = 0.5, CAP = 0.6, heightOf = r => Math.min(9, Math.max(2, 1.8 * r));   // declared assumptions: crown height about 1.8 x crown radius (2-9 m); wind-blown sand cut by up to 50% behind one crown, fading to zero 12 heights downwind
function index(z, tx, ty) {
  const T = []; for (const b of blocksOf(z)) { const c = readBlock(...b); if (!c) return null; T.push(...c.t); }
  T.sort((a, b) => b[2] - a[2] || a[0] - b[0] || a[1] - b[1]); const k0 = M * Math.cos(ringOf(z)[0][0] * Math.PI / 180), C = 60, G = new Map(), all = [];
  for (const t of T) { const X = t[1] * k0, Y = t[0] * M, gx = Math.floor(X / C), gy = Math.floor(Y / C); let dup = false;   // a crown cut by a block border is found twice: keep the larger half
    for (let i = gx - 1; i <= gx + 1 && !dup; i++) for (let j = gy - 1; j <= gy + 1 && !dup; j++) for (const q of G.get(i * 1e6 + j) || []) if ((q[0] - X) ** 2 + (q[1] - Y) ** 2 < Math.max(2.4, 0.75 * q[2]) ** 2) { dup = true; break; }
    if (dup) continue; const k = gx * 1e6 + gy; (G.get(k) || G.set(k, []).get(k)).push([X, Y, t[2]]); all.push(t); }
  const near = (X, Y, R) => { const o = []; for (let i = Math.floor((X - R) / C); i <= Math.floor((X + R) / C); i++) for (let j = Math.floor((Y - R) / C); j <= Math.floor((Y + R) / C); j++) { const g = G.get(i * 1e6 + j); if (g) for (const t of g) o.push(t); } return o; };
  return { all,
    shelter(la, lo, half = 25) { const X = lo * k0, Y = la * M, L = near(X, Y, WAKE_H * 9 + half).map(t => { const ex = X - t[0], ey = Y - t[1], d = ex * tx + ey * ty, h = heightOf(t[2]); return d > 0 && d < WAKE_H * h ? [-ex * ty + ey * tx, t[2] + 0.1 * d, 1 - WAKE_P * (1 - d / (WAKE_H * h))] : null; }).filter(Boolean); if (!L.length) return 0;
      let s = 0; for (let q = -5; q <= 5; q++) { const v = half * q / 5; let k = 1; for (const [l, w, f] of L) if (Math.abs(l + v) <= w) k *= f; s += 1 - k; } return Math.min(CAP, s / 11); },   // mean over the 50 m plot front
    occupied(la, lo, half = 25) { const X = lo * k0, Y = la * M; let a = 0, n = 0; for (const t of near(X, Y, half + 10)) if (Math.abs(t[0] - X) <= half && Math.abs(t[1] - Y) <= half) { a += Math.PI * (t[2] + 1.5) ** 2; n++; } return { share: Math.min(1, a / (4 * half * half)), n }; },
    hit(la, lo) { const X = lo * k0, Y = la * M; for (const t of near(X, Y, 10)) if ((t[0] - X) ** 2 + (t[1] - Y) ** 2 < (t[2] + 1.5) ** 2) return true; return false; } };
}
module.exports = { ensure, gpuBlocks, mppOf, prewarm, stopPrewarm, index, blocksOf, VERSION, RULES: { wake_heights: WAKE_H, wake_max: WAKE_P, cap: CAP, height_rule: 'crown height = 1.8 x crown radius, 2 to 9 m', min_crown_radius_m: 1.1 } };
