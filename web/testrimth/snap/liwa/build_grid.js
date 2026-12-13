'use strict';
/**
 * Build the Liwa grid (100 m) from real elevations + OSM + a groundwater lens model + official well data if present.
 * node liwa/build_grid.js -> liwa/data/grid.json
 * * Relative dune position rel = (elevation - local minimum) / (local relief) in a 2 km window:
 * 0-0.2 interdune (sabkha) | 0.2-0.45 lower slope | 0.45-0.75 upper slope | > 0.75 dune crest
 * Liwa lens model (default, replaceable by well data):
 * interdune: shallow, very saline water 5-20 m, 12-25 dS/m (shallower is saltier due to evaporation)
 * slopes: a fresher, deeper lens 25-55 m, 3-8 dS/m (freshest under the dune core)
 * crests: deep dry sand, water deeper than 70 m
 * Official wells (NWEC or other): CSV or GeoJSON files in liwa/data/wells/, blended by inverse-distance weighting up to 4 km.
 */
const fs = require('fs'), path = require('path');
const D = path.join(__dirname, 'data'), RAW = path.join(D, 'raw'), WELLS = path.join(D, 'wells');
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
// Fixed smooth noise (realistic variation inside each class, no randomness between runs)
const hash = (x, y) => { let h = (x * 374761393 + y * 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
function vnoise(x, y) { const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, s = t => t * t * (3 - 2 * t);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1); return a + (b - a) * s(xf) + (c - a) * s(yf) + (a - b - c + d) * s(xf) * s(yf); }

function parseWells() {
  const out = [];
  if (!fs.existsSync(WELLS)) return out;
  for (const f of fs.readdirSync(WELLS)) {
    const txt = fs.readFileSync(path.join(WELLS, f), 'utf8');
    try { out.push(...parseWellText(txt, f)); } catch (e) { console.error('wells: skip', f, e.message); }
  }
  return out;
}
// Accepts CSV (headers: lat, lon/lng, depth_m/water_level_m/swl_m, ec_dsm/ec_us_cm/ec/tds_mgl/tds) or GeoJSON points with the same properties
function parseWellText(txt, name = '') {
  const rows = [];
  const norm = p => {
    const g = k => { for (const key of Object.keys(p)) if (key.toLowerCase().replace(/[\s()/]/g, '_') === k) return p[key]; return undefined; };
    const num = v => v == null || v === '' ? null : +v;
    const lat = num(g('lat') ?? g('latitude') ?? g('y')), lon = num(g('lon') ?? g('lng') ?? g('longitude') ?? g('x'));
    const depth = num(g('depth_m') ?? g('water_level_m') ?? g('swl_m') ?? g('water_depth_m') ?? g('depth_to_water_m'));
    let ec = num(g('ec_dsm') ?? g('ec_ds_m') ?? g('ec'));
    const ecUs = num(g('ec_us_cm') ?? g('ec_uscm')), tds = num(g('tds_mgl') ?? g('tds_mg_l') ?? g('tds'));
    if (ec == null && ecUs != null) ec = ecUs / 1000;
    if (ec == null && tds != null) ec = tds / 640;           // Approximate TDS -> EC conversion
    if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    if (Math.abs(lat - 23.13) > 1 || Math.abs(lon - 53.77) > 1.2) return null;   // Outside the Al Dhafra / Liwa range
    return { lat, lon, depth: Number.isFinite(depth) && depth > 0 && depth < 300 ? depth : null, ec: Number.isFinite(ec) && ec > 0 && ec < 300 ? ec : null, src: name };
  };
  const t = txt.trim();
  if (t[0] === '{') {
    const j = JSON.parse(t);
    for (const f of j.features || []) if (f.geometry && f.geometry.type === 'Point') { const [lon, lat] = f.geometry.coordinates; const w = norm(Object.assign({ lat, lon }, f.properties || {})); if (w) rows.push(w); }
  } else {
    const lines = t.split(/\r?\n/).filter(Boolean), sep = lines[0].includes(';') && !lines[0].includes(',') ? ';' : ',';
    const head = lines[0].split(sep).map(s => s.trim().replace(/^"|"$/g, ''));
    for (const L of lines.slice(1)) { const c = L.split(sep).map(s => s.trim().replace(/^"|"$/g, '')); const w = norm(Object.fromEntries(head.map((h, i) => [h, c[i]]))); if (w) rows.push(w); }
  }
  return rows.filter(w => w.depth != null || w.ec != null);
}

function build() {
  const dem = JSON.parse(fs.readFileSync(path.join(RAW, 'dem.json'), 'utf8'));
  const { rows, cols, lat1, lon0, dlat, dlon, cell } = dem, N = rows * cols;
  // Fill gaps then a light 3 x 3 smoothing (SRTM noise)
  let e = dem.elev.map(v => v == null ? NaN : v);
  for (let pass = 0; pass < 5; pass++) for (let i = 0; i < N; i++) if (Number.isNaN(e[i])) { const r = i / cols | 0, c = i % cols; let s = 0, n = 0; for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) { const rr = r + dr, cc = c + dc; if (rr >= 0 && rr < rows && cc >= 0 && cc < cols && !Number.isNaN(e[rr * cols + cc])) { s += e[rr * cols + cc]; n++; } } if (n) e[i] = s / n; }
  e = e.map(v => Number.isNaN(v) ? 100 : v);
  const box = (a, R) => { const o = new Float64Array(N); for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { let s = 0, n = 0; for (let dr = -R; dr <= R; dr++) for (let dc = -R; dc <= R; dc++) { const rr = r + dr, cc = c + dc; if (rr >= 0 && rr < rows && cc >= 0 && cc < cols) { s += a[rr * cols + cc]; n++; } } o[r * cols + c] = s / n; } return o; };
  const elev = box(e, 1);
  // Relative dune position (circular window of radius 10 cells = 1 km)
  const R = 10, lo = new Float64Array(N), hi = new Float64Array(N), rel = new Float64Array(N);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    let a = Infinity, b = -Infinity;
    for (let dr = -R; dr <= R; dr++) for (let dc = -R; dc <= R; dc++) { if (dr * dr + dc * dc > R * R) continue; const rr = r + dr, cc = c + dc; if (rr < 0 || rr >= rows || cc < 0 || cc >= cols) continue; const v = elev[rr * cols + cc]; if (v < a) a = v; if (v > b) b = v; }
    const i = r * cols + c; lo[i] = a; hi[i] = b; rel[i] = b - a > 4 ? (elev[i] - a) / (b - a) : 0;
  }
  // Slope and gradient (m/m): gx east, gy north
  const gx = new Float64Array(N), gy = new Float64Array(N), slope = new Float64Array(N);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const i = r * cols + c, E = elev[r * cols + Math.min(cols - 1, c + 1)], W = elev[r * cols + Math.max(0, c - 1)], Nn = elev[Math.max(0, r - 1) * cols + c], S = elev[Math.min(rows - 1, r + 1) * cols + c];
    gx[i] = (E - W) / (2 * cell); gy[i] = (Nn - S) / (2 * cell); slope[i] = Math.atan(Math.hypot(gx[i], gy[i])) * 180 / Math.PI;
  }
  // Net sand-transport direction from the hourly wind record (if present), otherwise northwest -> southeast (the Shamal)
  let T = { x: Math.sin(135 * Math.PI / 180), y: Math.cos(135 * Math.PI / 180) }, rdd = 135, dpYear = null, rdpYear = null;
  try {
    const w = JSON.parse(fs.readFileSync(path.join(RAW, 'wind_dp.json'), 'utf8')).daily;
    const sx = w.rdpx.reduce((a, b) => a + b, 0), sy = w.rdpy.reduce((a, b) => a + b, 0), yrs = w.time.length / 365.25;
    const m = Math.hypot(sx, sy); T = { x: sx / m, y: sy / m }; rdd = (Math.atan2(sx, sy) * 180 / Math.PI + 360) % 360;
    dpYear = w.dp.reduce((a, b) => a + b, 0) / yrs; rdpYear = m / yrs;
  } catch { }
  // OSM: roads, farms and buildings
  const osm = (() => { try { return JSON.parse(fs.readFileSync(path.join(RAW, 'osm.json'), 'utf8')).elements; } catch { return []; } })();
  const toRC = (lat, lon) => [(lat1 - lat) / dlat, (lon - lon0) / dlon];
  const road = new Uint8Array(N), farm = new Uint8Array(N), bld = new Float64Array(N);
  const mark = (arr, rr, cc, v = 1) => { const r = Math.floor(rr), c = Math.floor(cc); if (r >= 0 && r < rows && c >= 0 && c < cols) arr[r * cols + c] = v; };
  const inPoly = (x, y, poly) => { let ins = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [yi, xi] = poly[i], [yj, xj] = poly[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) ins = !ins; } return ins; };
  for (const el of osm) {
    if (!el.geometry) continue; const t = el.tags || {}, g = el.geometry.map(p => toRC(p.lat, p.lon));
    if (t.highway && !/footway|path|track|steps/.test(t.highway)) for (let k = 1; k < g.length; k++) { const [r0, c0] = g[k - 1], [r1, c1] = g[k], n = Math.ceil(Math.hypot(r1 - r0, c1 - c0) * 2) + 1; for (let s = 0; s <= n; s++) mark(road, r0 + (r1 - r0) * s / n, c0 + (c1 - c0) * s / n); }
    else if (t.building) { let r = 0, c = 0; for (const [a, b] of g) { r += a; c += b; } const i = Math.floor(r / g.length) * cols + Math.floor(c / g.length); if (i >= 0 && i < N) bld[i] = Math.min(1, bld[i] + 0.12); }
    else if (t.landuse) { const rs = g.map(p => p[0]), cs = g.map(p => p[1]); for (let r = Math.max(0, Math.floor(Math.min(...rs))); r <= Math.min(rows - 1, Math.ceil(Math.max(...rs))); r++) for (let c = Math.max(0, Math.floor(Math.min(...cs))); c <= Math.min(cols - 1, Math.ceil(Math.max(...cs))); c++) if (inPoly(c + 0.5, r + 0.5, g)) { if (/residential|industrial/.test(t.landuse)) bld[r * cols + c] = Math.max(bld[r * cols + c], 0.5); else farm[r * cols + c] = 1; } }
  }
  // Distance to the nearest road (simple two-pass distance transform)
  const distRoad = new Float64Array(N).fill(1e9);
  for (let i = 0; i < N; i++) if (road[i]) distRoad[i] = 0;
  for (let it = 0; it < 2; it++) {
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const i = r * cols + c; if (r) distRoad[i] = Math.min(distRoad[i], distRoad[i - cols] + cell); if (c) distRoad[i] = Math.min(distRoad[i], distRoad[i - 1] + cell); if (r && c) distRoad[i] = Math.min(distRoad[i], distRoad[i - cols - 1] + cell * 1.414); if (r && c < cols - 1) distRoad[i] = Math.min(distRoad[i], distRoad[i - cols + 1] + cell * 1.414); }
    for (let r = rows - 1; r >= 0; r--) for (let c = cols - 1; c >= 0; c--) { const i = r * cols + c; if (r < rows - 1) distRoad[i] = Math.min(distRoad[i], distRoad[i + cols] + cell); if (c < cols - 1) distRoad[i] = Math.min(distRoad[i], distRoad[i + 1] + cell); if (r < rows - 1 && c < cols - 1) distRoad[i] = Math.min(distRoad[i], distRoad[i + cols + 1] + cell * 1.414); if (r < rows - 1 && c) distRoad[i] = Math.min(distRoad[i], distRoad[i + cols - 1] + cell * 1.414); }
  }
  // ===== Classes + lens model =====
  const CLS = { interdune: 0, lowFlank: 1, upFlank: 2, crest: 3, farm: 4, built: 5 };
  const cls = new Uint8Array(N), gwd = new Float64Array(N), gwec = new Float64Array(N), ec0 = new Float64Array(N), perc = new Float64Array(N), theta = new Float64Array(N), sabkha = new Uint8Array(N);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const i = r * cols + c, q = rel[i], n1 = vnoise(c / 9, r / 9), n2 = vnoise(c / 5 + 40, r / 5 + 40);
    let k = q < 0.2 ? CLS.interdune : q < 0.45 ? CLS.lowFlank : q < 0.75 ? CLS.upFlank : CLS.crest;
    if (farm[i]) k = CLS.farm; if (bld[i] >= 0.3) k = CLS.built;
    cls[i] = k;
    // Groundwater depth (m) bound to each class's range; graded inside it by relative position plus smooth variation
    if (q < 0.2) gwd[i] = clamp(5 + 15 * (q / 0.2) * (0.75 + 0.5 * n1), 5, 20);
    else if (q < 0.75) gwd[i] = clamp(25 + 30 * ((q - 0.2) / 0.55) * (0.8 + 0.4 * n1), 25, 55);
    else gwd[i] = clamp(70 + 40 * ((q - 0.75) / 0.25) + 10 * n1, 70, 125);
    // Groundwater salinity (dS/m): shallower sabkha is saltier (evaporation), and the lens under the slopes gets fresher toward the dune core
    if (q < 0.2) gwec[i] = clamp(25 - 13 * (q / 0.2) + 3 * (n2 - 0.5), 12, 25);
    else if (q < 0.75) gwec[i] = clamp(8 - 5 * ((q - 0.2) / 0.55) + 1.5 * (n2 - 0.5), 3, 8);
    else gwec[i] = clamp(3.5 + n2, 3, 5);
    // Sabkha: the lowest, shallowest floor (<= 12 m), a surface salt/gypsum crust with slow infiltration
    sabkha[i] = q < 0.2 && gwd[i] <= 12 ? 1 : 0;
    ec0[i] = sabkha[i] ? clamp(6 + 14 * (1 - (gwd[i] - 5) / 7) * (0.7 + 0.6 * n2), 6, 22) : q < 0.2 ? 2.5 + 2 * n2 : k === CLS.farm ? 3 + 2 * n2 : 0.6 + 0.8 * n2;
    // Infiltration: aeolian dune sand is very fast (Ks ~ 15-25 m/day) -> 0.85-1; sabkha crust 0.25-0.45
    perc[i] = sabkha[i] ? 0.25 + 0.2 * n1 : q < 0.2 ? 0.6 + 0.15 * n1 : k === CLS.farm ? 0.65 : 0.85 + 0.15 * n1;
    theta[i] = 0.05 + 0.13 * (1 - perc[i]);              // Volumetric field capacity (clean sand ~ 0.05-0.07)
  }
  // ===== Drift exposure: erosion on the windward face and crest, deposition (burial) on the lee face and interdune margins =====
  const ero = new Float64Array(N), dep0 = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const along = gx[i] * T.x + gy[i] * T.y;   // > 0: the surface rises along the transport direction = windward face
    ero[i] = clamp(0.55 * rel[i] + 0.45 * Math.max(0, along) / 0.12, 0, 1);
    dep0[i] = clamp(Math.max(0, -along) / 0.1, 0, 1);
  }
  // The deposition shadow extends ~300 m along the transport direction behind the lee face
  const depo = new Float64Array(N);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    let m = dep0[r * cols + c];
    for (let s = 1; s <= 3; s++) { const rr = Math.round(r + s * T.y), cc = Math.round(c - s * T.x); if (rr >= 0 && rr < rows && cc >= 0 && cc < cols) m = Math.max(m, dep0[rr * cols + cc] * (1 - 0.25 * s)); }
    depo[r * cols + c] = m;
  }
  const drift = Array.from({ length: N }, (_, i) => +clamp(Math.max(ero[i], depo[i]) * (cls[i] === CLS.farm ? 0.4 : cls[i] === CLS.built ? 0.2 : 1), 0, 1).toFixed(3));
  // ===== Official well data (overrides the model nearby) =====
  const wells = parseWells(); let wellsUsed = 0;
  if (wells.length) {
    const pts = wells.map(w => { const [rr, cc] = toRC(w.lat, w.lon); return Object.assign({ rr, cc }, w); });
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c; let wd = 0, sd = 0, we = 0, se = 0, dmin = 1e9;
      for (const p of pts) { const d = Math.max(50, Math.hypot(p.rr - r, p.cc - c) * cell); if (d > 4000) continue; dmin = Math.min(dmin, d); const w = 1 / (d * d);
        // Well depth is transferred by water level: water level = well elevation - its depth, then depth here = cell elevation - water level
        if (p.depth != null) { const pi = clamp(Math.round(p.rr), 0, rows - 1) * cols + clamp(Math.round(p.cc), 0, cols - 1); wd += w * (elev[i] - (elev[pi] - p.depth)); sd += w; }
        if (p.ec != null) { we += w * p.ec; se += w; } }
      if (dmin > 4000) continue;
      const b = Math.exp(-dmin / 2000);
      if (sd) gwd[i] = clamp((1 - b) * gwd[i] + b * wd / sd, 1, 200);
      if (se) gwec[i] = clamp((1 - b) * gwec[i] + b * we / se, 0.3, 200);
      wellsUsed++;
    }
  }
  const mask = Array.from({ length: N }, (_, i) => cls[i] !== CLS.built ? 1 : 0);   // Road cells (100 m) stay plantable on both sides of the road
  const r3 = a => Array.from(a, v => +v.toFixed(3)), r1 = a => Array.from(a, v => +v.toFixed(1));
  const grid = {
    region: 'liwa', name: 'ليوا — الظفرة', center: dem.center, rows, cols, lat1, lon0, dlat, dlon, cell, built: new Date().toISOString(),
    classes: ['بين الكثبان', 'سفح سفلي', 'سفح علوي', 'قمة كثيب', 'مزرعة', 'عمران'], CLS,
    elev: r1(elev), slope: r1(slope), rel: r3(rel), relief: r1(Array.from(hi, (v, i) => v - lo[i])), cls: Array.from(cls), sabkha: Array.from(sabkha),
    gwd: r1(gwd), gwec: r1(gwec), ec0: r1(ec0), perc: r3(perc), theta: r3(theta), ero: r3(ero), depo: r3(depo), drift,
    distRoad: Array.from(distRoad, v => Math.round(Math.min(v, 20000))), farm: Array.from(farm), bld: r3(bld), mask,
    wind: { rdd: +rdd.toFixed(1), dpYear: dpYear && +dpYear.toFixed(1), rdpYear: rdpYear && +rdpYear.toFixed(1), T },
    wells: { n: wells.length, cellsInfluenced: wellsUsed, files: fs.existsSync(WELLS) ? fs.readdirSync(WELLS) : [] },
    sources: { dem: dem.source, osm: 'OpenStreetMap (Overpass)', gw: wells.length ? 'نموذج عدسة ليوا ممزوجاً ببيانات ' + wells.length + ' بئراً' : 'نموذج عدسة ليوا (تقديري — لا بيانات آبار رسمية بعد)' },
  };
  fs.writeFileSync(path.join(D, 'grid.json.tmp'), JSON.stringify(grid)); fs.renameSync(path.join(D, 'grid.json.tmp'), path.join(D, 'grid.json'));
  const cnt = {}; for (const k of cls) cnt[grid.classes[k]] = (cnt[grid.classes[k]] || 0) + 1;
  return { rows, cols, elev: [Math.min(...elev).toFixed(0), Math.max(...elev).toFixed(0)], cnt, sabkha: sabkha.reduce((a, b) => a + b, 0), roads: road.reduce((a, b) => a + b, 0), wells: wells.length, wellsUsed, wind: grid.wind };
}
module.exports = { build, parseWellText };
if (require.main === module) console.log(JSON.stringify(build()));
