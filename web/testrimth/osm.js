'use strict';
// [sandbox testrimth] Infrastructure layer: roads and buildings from the OpenStreetMap extract stored in the Liwa snapshot (ODbL, Overpass 2026-12-04).
// No network access: a read-only local file. Road width is not tagged in OSM here (0 width tags), so it is estimated from the lane count or the road class.
const fs = require('fs'), path = require('path');
const SRC = path.join(__dirname, 'snap/liwa/data/raw/osm.json');
const J = JSON.parse(fs.readFileSync(SRC, 'utf8'));
const M_LAT = 111320, LANE_M = 3.65, SHOULDER_M = 1.5;
const BLD_BUFFER_M = 10, ROAD_CLEAR_M = 6, JUNC_SIGHT_M = 30, BEND_SIGHT_M = 20, BEND_DEG = 35, BLD_H_M = 4, BLD_SHADOW_H = 10;
const DRIVE = { motorway: 11, trunk: 11, primary: 10, secondary: 8, tertiary: 7.3, unclassified: 6, residential: 6, service: 4, track: 4,
  motorway_link: 5, trunk_link: 5, primary_link: 5, secondary_link: 5, tertiary_link: 5, living_street: 5 };
const CLS_AR = { motorway: 'طريق سريع', trunk: 'طريق رئيسي سريع', primary: 'طريق رئيسي', secondary: 'طريق ثانوي', tertiary: 'طريق فرعي', unclassified: 'شارع محلي', residential: 'شارع سكني', service: 'طريق خدمة', track: 'درب ترابي', living_street: 'شارع سكني' };
const kxOf = la => M_LAT * Math.cos(la * Math.PI / 180);
const TILE = 0.002, tk = (la, lo) => Math.floor(la / TILE) + ':' + Math.floor(lo / TILE);

const roads = [], buildings = [], farms = [], nodeUse = new Map(), nodeLL = new Map();
for (const e of J.elements) {
  if (!e.tags || !e.geometry || e.geometry.length < 2) continue;
  const h = e.tags.highway, base = h && (DRIVE[h] || null);
  if (base) {
    const lanes = +e.tags.lanes || 0, oneway = e.tags.oneway === 'yes';
    const width = lanes ? lanes * LANE_M + 2 * SHOULDER_M : base;
    roads.push({ id: e.id, cls: h, cls_ar: CLS_AR[h.replace('_link', '')] || 'طريق', name_ar: e.tags['name:ar'] || e.tags.name || '', name_en: e.tags['name:en'] || '', ref: e.tags.ref || '',
      lanes, oneway, width_m: +width.toFixed(1), width_basis: lanes ? `${lanes} مسار × ${LANE_M} م + كتفان ${SHOULDER_M} م` : `عرض نموذجي لفئة ${h} (لا وسم عرض في OSM)`,
      pts: e.geometry.map(g => [g.lat, g.lon]) });
    (e.nodes || []).forEach((n, i) => { nodeUse.set(n, (nodeUse.get(n) || 0) + (i === 0 || i === e.nodes.length - 1 ? 1 : 2)); nodeLL.set(n, [e.geometry[i].lat, e.geometry[i].lon]); });
  } else if (e.tags.building) {
    const ring = e.geometry.map(g => [g.lat, g.lon]); if (ring.length < 3) continue;
    let a0 = 90, a1 = -90, o0 = 180, o1 = -180; for (const [la, lo] of ring) { a0 = Math.min(a0, la); a1 = Math.max(a1, la); o0 = Math.min(o0, lo); o1 = Math.max(o1, lo); }
    buildings.push({ id: e.id, name: e.tags['name:ar'] || e.tags.name || '', ring, bbox: [a0, o0, a1, o1], levels: +e.tags['building:levels'] || 0 });
  } else if (/^(farmland|farmyard|orchard)$/.test(e.tags.landuse || '') && e.geometry) {   // Existing farms: no new planting inside them
    const ring = e.geometry.map(g => [g.lat, g.lon]); if (ring.length < 3) continue;
    let a0 = 90, a1 = -90, o0 = 180, o1 = -180; for (const [la, lo] of ring) { a0 = Math.min(a0, la); a1 = Math.max(a1, la); o0 = Math.min(o0, lo); o1 = Math.max(o1, lo); }
    farms.push({ id: e.id, kind: e.tags.landuse, ring, bbox: [a0, o0, a1, o1] });
  }
}
// Junctions (nodes shared by more than one road) and sharp bends (> 35 deg) on non-service roads: driver sightline zones with no planting
const junctions = [...nodeUse].filter(([, u]) => u >= 3).map(([n]) => nodeLL.get(n));
const bends = [];
for (const r of roads) { if (r.cls === 'service' || r.cls === 'track') continue; const P = r.pts, k = kxOf(P[0][0]), X = P.map(p => [p[1] * k, p[0] * M_LAT]), cum = [0];
  for (let i = 1; i < X.length; i++) cum.push(cum[i - 1] + Math.hypot(X[i][0] - X[i - 1][0], X[i][1] - X[i - 1][1]));
  const at = d => { let i = 1; while (i < X.length - 1 && cum[i] < d) i++; const t = (d - cum[i - 1]) / Math.max(1e-6, cum[i] - cum[i - 1]); return [X[i - 1][0] + (X[i][0] - X[i - 1][0]) * t, X[i - 1][1] + (X[i][1] - X[i - 1][1]) * t]; };
  let last = -1e9; for (let i = 1; i < X.length - 1; i++) { if (cum[i] < 30 || cum[cum.length - 1] - cum[i] < 30 || cum[i] - last < 40) continue; const A = at(cum[i] - 30), B = at(cum[i] + 30);
    const ax = X[i][0] - A[0], ay = X[i][1] - A[1], bx = B[0] - X[i][0], by = B[1] - X[i][1], ang = Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by) || 1)))) * 180 / Math.PI;
    if (ang > BEND_DEG) { bends.push(P[i]); last = cum[i]; } } }
// Spatial index on 0.002 deg tiles
const IDX = new Map(), put = (k, v) => { let L = IDX.get(k); if (!L) IDX.set(k, L = { s: [], b: [], j: [], n: [] }); L[v[0]].push(v[1]); };
roads.forEach((r, ri) => { for (let i = 0; i < r.pts.length - 1; i++) { const [a, b] = [r.pts[i], r.pts[i + 1]], seen = new Set();
  const n = Math.max(1, Math.ceil(Math.hypot((b[0] - a[0]) * M_LAT, (b[1] - a[1]) * kxOf(a[0])) / 50));
  for (let q = 0; q <= n; q++) { const k = tk(a[0] + (b[0] - a[0]) * q / n, a[1] + (b[1] - a[1]) * q / n); if (!seen.has(k)) { seen.add(k); put(k, ['s', [ri, i]]); } } } });
buildings.forEach((b, bi) => { for (let a = Math.floor(b.bbox[0] / TILE); a <= Math.floor(b.bbox[2] / TILE); a++) for (let o = Math.floor(b.bbox[1] / TILE); o <= Math.floor(b.bbox[3] / TILE); o++) put(a + ':' + o, ['b', bi]); });
junctions.forEach(p => put(tk(...p), ['j', p])); bends.forEach(p => put(tk(...p), ['n', p]));
function near(la, lo) { const A = Math.floor(la / TILE), O = Math.floor(lo / TILE), out = { s: [], b: [], j: [], n: [] };
  for (let a = A - 1; a <= A + 1; a++) for (let o = O - 1; o <= O + 1; o++) { const L = IDX.get(a + ':' + o); if (L) { out.s.push(...L.s); out.b.push(...L.b); out.j.push(...L.j); out.n.push(...L.n); } }
  out.b = [...new Set(out.b)]; return out; }   // Search radius >= 200 m

function segDist(la, lo, a, b) { const k = kxOf(la), ax = (a[1] - lo) * k, ay = (a[0] - la) * M_LAT, bx = (b[1] - lo) * k, by = (b[0] - la) * M_LAT, dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
  const t = L2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0; return Math.hypot(ax + t * dx, ay + t * dy); }
function inRing(la, lo, R) { let c = false; for (let i = 0, j = R.length - 1; i < R.length; j = i++) { const [yi, xi] = R[i], [yj, xj] = R[j]; if ((yi > la) !== (yj > la) && lo < (xj - xi) * (la - yi) / (yj - yi) + xi) c = !c; } return c; }
// Nearest road edge (m): distance to the centreline minus the estimated half width
function roadEdge(la, lo, N = near(la, lo)) { let best = { d: Infinity, ri: -1, axis: 0 };
  for (const [ri, i] of N.s) { const r = roads[ri], d = segDist(la, lo, r.pts[i], r.pts[i + 1]) - r.width_m / 2; if (d < best.d) best = { d, ri, i }; } return best; }
function bldDist(la, lo, N = near(la, lo)) { let d = Infinity, bi = -1;
  for (const k of N.b) { const B = buildings[k]; if (inRing(la, lo, B.ring)) return { d: 0, bi: k }; for (let i = 0; i < B.ring.length; i++) { const q = segDist(la, lo, B.ring[i], B.ring[(i + 1) % B.ring.length]); if (q < d) { d = q; bi = k; } } }
  return { d, bi }; }
const ptD = (la, lo, p) => Math.hypot((p[0] - la) * M_LAT, (p[1] - lo) * kxOf(la));
// May a seedling be placed here? Returns the reason if not
function inFarm(la, lo) { for (const f of farms) if (la >= f.bbox[0] && la <= f.bbox[2] && lo >= f.bbox[1] && lo <= f.bbox[3] && inRing(la, lo, f.ring)) return f; return null; }
// Side and distance from the edge of a specific road (to split a beautification corridor into front and back on each side)
function sideOf(la, lo, ri) { const r = roads[ri]; let best = { d: Infinity, side: 0 }; const k = kxOf(la);
  for (let i = 0; i < r.pts.length - 1; i++) { const a = r.pts[i], b = r.pts[i + 1], d = segDist(la, lo, a, b) - r.width_m / 2; if (d < best.d) { const cr = ((b[1] - a[1]) * k) * ((la - a[0]) * M_LAT) - ((b[0] - a[0]) * M_LAT) * ((lo - a[1]) * k); best = { d, side: cr >= 0 ? 1 : -1 }; } } return best; }
function clearance(la, lo) { const N = near(la, lo);
  const b = bldDist(la, lo, N); if (b.d < BLD_BUFFER_M) return { ok: false, why: 'building' };
  if (inFarm(la, lo)) return { ok: false, why: 'farm' };
  const r = roadEdge(la, lo, N); if (r.d < ROAD_CLEAR_M) return { ok: false, why: 'road' };
  if (N.j.some(p => ptD(la, lo, p) < JUNC_SIGHT_M)) return { ok: false, why: 'junction' };
  if (N.n.some(p => ptD(la, lo, p) < BEND_SIGHT_M)) return { ok: false, why: 'bend' };
  return { ok: true, road_edge_m: r.d, bld_m: b.d }; }
// Wind shadow of upwind buildings: the same formula as tree canopy (fetch up to 10 x an assumed 4 m height)
function bldUpwind(la, lo, tx, ty) { const k = kxOf(la), F = BLD_H_M * BLD_SHADOW_H; let sw = 0, sk = 0;
  for (let d = 5; d <= F; d += 5) for (const l of [-20, 0, 20]) { const x = -tx * d - ty * l, y = -ty * d + tx * l, w = 1 - d / (F + 5), P = [la + y / M_LAT, lo + x / k], N = near(P[0], P[1]);
    sw += w; if (N.b.some(bi => inRing(P[0], P[1], buildings[bi].ring))) sk += w; }
  const f = sw ? sk / sw : 0; return { frac: f, shelter: Math.min(0.5, f) }; }
// Road samples inside a zone (or within a margin of it) every 25 m
function roadSamples(insideLL, bbox, step = 25) { const out = [], [a0, o0, a1, o1] = bbox;
  roads.forEach((r, ri) => { for (let i = 0; i < r.pts.length - 1; i++) { const [a, b] = [r.pts[i], r.pts[i + 1]];
    if (Math.max(a[0], b[0]) < a0 || Math.min(a[0], b[0]) > a1 || Math.max(a[1], b[1]) < o0 || Math.min(a[1], b[1]) > o1) continue;
    const L = Math.hypot((b[0] - a[0]) * M_LAT, (b[1] - a[1]) * kxOf(a[0])), n = Math.max(1, Math.round(L / step));
    for (let q = 0; q < n; q++) { const la = a[0] + (b[0] - a[0]) * (q + .5) / n, lo = a[1] + (b[1] - a[1]) * (q + .5) / n; if (insideLL(la, lo)) out.push({ la, lo, ri, len: L / n }); } } });
  return out; }
function inBox(bbox) { const [a0, o0, a1, o1] = bbox, R = [], B = [];
  roads.forEach((r, ri) => { if (r.pts.some(p => p[0] >= a0 && p[0] <= a1 && p[1] >= o0 && p[1] <= o1)) R.push(ri); });
  buildings.forEach((b, bi) => { if (b.bbox[2] >= a0 && b.bbox[0] <= a1 && b.bbox[3] >= o0 && b.bbox[1] <= o1) B.push(bi); });
  return { R, B }; }

// -- Place gazetteer: named streets and roads plus Mzaira'a sectors --
const norm = s => String(s || '').toLowerCase().replace(/[ً-ْٰـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
  .replace(/['’‘`ʼ-]/g, '').replace(/\s+/g, ' ').trim();
const stripAl = s => s.split(' ').map(w => w.length > 3 && w.startsWith('ال') ? w.slice(2) : w).join(' ');
const GZ = new Map();
for (const r of roads) { const key = r.name_ar || r.name_en; if (!key || /^ممر \d+$/.test(r.name_ar)) continue; let g = GZ.get(key);
  if (!g) GZ.set(key, g = { kind: 'road', name_ar: r.name_ar || r.name_en, name_en: r.name_en, ref: r.ref, cls: r.cls, cls_ar: r.cls_ar, ri: [] }); g.ri.push(roads.indexOf(r)); }
const GAZ = [...GZ.values()].map(g => { const P = g.ri.flatMap(ri => roads[ri].pts), la = P.reduce((a, p) => a + p[0], 0) / P.length, lo = P.reduce((a, p) => a + p[1], 0) / P.length;
  const core = n => stripAl(norm(n).replace(/^(شارع|طريق|ممر|سكه)\s+/, '').replace(/\s+(street|road|st|rd)$/, ''));
  return Object.assign(g, { center: [la, lo], length_m: Math.round(g.ri.reduce((a, ri) => { const p = roads[ri].pts; let L = 0; for (let i = 1; i < p.length; i++) L += Math.hypot((p[i][0] - p[i - 1][0]) * M_LAT, (p[i][1] - p[i - 1][1]) * kxOf(la)); return a + L; }, 0)),
    keys: [...new Set([core(g.name_ar), core(g.name_en)].filter(k => k && k.length >= 3))] }); });
module.exports = { farms, inFarm, sideOf, SRC, roads, buildings, junctions, bends, clearance, roadEdge, bldDist, bldUpwind, roadSamples, inBox, near, segDist, inRing, norm, stripAl, GAZ, CLS_AR,
  BLD_BUFFER_M, ROAD_CLEAR_M, JUNC_SIGHT_M, BEND_SIGHT_M, BLD_H_M, BLD_SHADOW_H, LANE_M, SHOULDER_M, TIMESTAMP: (J.osm3s && J.osm3s.timestamp_osm_base) || '' };
