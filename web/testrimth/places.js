'use strict';
// [sandbox testrimth] Liwa place gazetteer (Mzaira'a sector): named streets and roads from the stored OSM extract plus Mzaira'a sectors.
// Turns a place name in the chat into a study zone: an upwind protection corridor along the road, or a representative dune square inside the sector.
const fs = require('fs'), path = require('path'), OSM = require('./osm.js');
const grid = JSON.parse(fs.readFileSync(path.join(__dirname, 'snap/liwa/data/grid.json'), 'utf8'));
const M_LAT = 111320, LAT_MIN = grid.lat1 - grid.rows * grid.dlat, LON_MAX = grid.lon0 + grid.cols * grid.dlon;
const T0 = (grid.wind && grid.wind.T) || { x: 0.41, y: -0.91 }, TN = Math.hypot(T0.x, T0.y), TX = T0.x / TN, TY = T0.y / TN;   // Sand-transport direction in the engine
const TRANSPORT_DEG = Math.round((Math.atan2(TX, TY) * 180 / Math.PI + 360) % 360), FROM_DEG = (TRANSPORT_DEG + 180) % 360;
const cellAt = (la, lo) => { const r = Math.floor((grid.lat1 - la) / grid.dlat), c = Math.floor((lo - grid.lon0) / grid.dlon); return r < 0 || c < 0 || r >= grid.rows || c >= grid.cols ? -1 : r * grid.cols + c; };
const llOf = c => [grid.lat1 - (Math.floor(c / grid.cols) + .5) * grid.dlat, grid.lon0 + (c % grid.cols + .5) * grid.dlon];
const inSector = (la, lo) => la >= LAT_MIN && la <= grid.lat1 && lo >= grid.lon0 && lo <= LON_MAX;
const norm = OSM.norm, stripAl = OSM.stripAl;
const DUNE = new Set([1, 2, 3]);   // Lower slope, upper slope, dune crest

// Representative dune square: a 7 x 7 cell window (700 m) with the highest sand activity (dune share x mean drift) inside given bounds
function duneBlock(r0, r1, c0, c1, near) {
  let best = null;
  for (let r = Math.max(0, r0); r <= Math.min(grid.rows - 7, r1 - 7); r++) for (let c = Math.max(0, c0); c <= Math.min(grid.cols - 7, c1 - 7); c++) {
    let dn = 0, dr = 0, bad = 0;
    for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) { const i = (r + y) * grid.cols + c + x; if (!grid.mask[i] || grid.cls[i] >= 4) { bad++; continue; } if (DUNE.has(grid.cls[i])) dn++; dr += grid.drift[i]; }
    if (bad > 10) continue; let sc = (dn / 49) * (dr / 49);
    if (near) { const [la, lo] = llOf((r + 3) * grid.cols + c + 3), d = Math.hypot((la - near[0]) * M_LAT, (lo - near[1]) * M_LAT * .92); sc *= Math.exp(-d / 6000); }
    if (!best || sc > best.sc) best = { sc, r, c, dune: dn, drift: dr / 49 };
  }
  if (!best) return null;
  const la1 = grid.lat1 - best.r * grid.dlat, la0 = la1 - 7 * grid.dlat, lo0 = grid.lon0 + best.c * grid.dlon, lo1 = lo0 + 7 * grid.dlon;
  return { polygon: [[la1, lo0], [la1, lo1], [la0, lo1], [la0, lo0]].map(p => p.map(v => +v.toFixed(6))), dune_cells: best.dune, mean_drift: +best.drift.toFixed(3) };
}
const R2 = grid.rows / 2, C2 = grid.cols / 2, TOWN = (() => { const g = OSM.GAZ.find(x => /مزِ?يرعة/.test(x.name_ar)); return g ? g.center : [23.1368, 53.7968]; })();
const AREAS = [
  { key: 'dunes_mz', name_ar: 'كثبان مزيرعة', kind: 'dunes', pats: ['كثبان مزيرعه', 'كثيب مزيرعه', 'طعوس مزيرعه', 'رمال مزيرعه', 'نفود مزيرعه', 'mzairaa dunes', 'mzeerah dunes'], box: [0, grid.rows, 0, grid.cols], near: TOWN },
  { key: 'q_nw', name_ar: 'القطاع الشمالي الغربي', kind: 'sector', pats: ['شمالي غربي', 'شمال غرب', 'north west', 'northwest'], box: [0, R2, 0, C2] },
  { key: 'q_ne', name_ar: 'القطاع الشمالي الشرقي', kind: 'sector', pats: ['شمالي شرقي', 'شمال شرق', 'north east', 'northeast'], box: [0, R2, C2, grid.cols] },
  { key: 'q_sw', name_ar: 'القطاع الجنوبي الغربي', kind: 'sector', pats: ['جنوبي غربي', 'جنوب غرب', 'south west', 'southwest'], box: [R2, grid.rows, 0, C2] },
  { key: 'q_se', name_ar: 'القطاع الجنوبي الشرقي', kind: 'sector', pats: ['جنوبي شرقي', 'جنوب شرق', 'south east', 'southeast'], box: [R2, grid.rows, C2, grid.cols] },
  { key: 'q_w', name_ar: 'القطاع الغربي', kind: 'sector', pats: ['قطاع غربي', 'جزء غربي', 'منطقه غربيه', 'western sector'], box: [0, grid.rows, 0, C2] },
  { key: 'q_e', name_ar: 'القطاع الشرقي', kind: 'sector', pats: ['قطاع شرقي', 'جزء شرقي', 'منطقه شرقيه', 'eastern sector'], box: [0, grid.rows, C2, grid.cols] },
  { key: 'q_n', name_ar: 'القطاع الشمالي', kind: 'sector', pats: ['قطاع شمالي', 'جزء شمالي', 'منطقه شماليه', 'northern sector'], box: [0, R2, 0, grid.cols] },
  { key: 'q_s', name_ar: 'القطاع الجنوبي', kind: 'sector', pats: ['قطاع جنوبي', 'جزء جنوبي', 'منطقه جنوبيه', 'southern sector'], box: [R2, grid.rows, 0, grid.cols] },
  { key: 'mz', name_ar: 'مزيرعة', kind: 'town', pats: ['مزيرعه', 'مزيرع', 'مزيرعا', 'mzairaa', 'mzaira', 'mzeerah', 'mezairaa', 'mezaira'], box: [0, grid.rows, 0, grid.cols], near: TOWN },
];
// Known places outside the simulated sector
const OUTSIDE = ['دبي', 'ابوظبي', 'ابو ظبي', 'العين', 'الشارقه', 'عجمان', 'راس الخيمه', 'الفجيره', 'ام القيوين', 'كلباء', 'مدينه زايد', 'غياثي', 'الرويس', 'السلع', 'حميم', 'عراده', 'مقب', 'طريف', 'قصر السراب',
  'المرفا', 'الظفره', 'الرياض', 'مسقط', 'الدوحه', 'dubai', 'abu dhabi', 'al ain', 'sharjah', 'ajman', 'fujairah', 'madinat zayed', 'ghayathi', 'ruwais', 'hameem', 'qasr al sarab'];

const shortName = n => { let s = String(n || '').replace(/[ً-ْ]/g, ''); s = s.replace(/\s+بن\s.*$/, '').replace(/\s+بنت\s.*$/, ''); const w = s.split(/\s+/); return w.slice(0, 3).join(' '); };
function hasKey(nq, key) { const i = nq.indexOf(key); if (i < 0) return false; const a = i === 0 || /[\s،,.؟?!]/.test(nq[i - 1]) || /^(ب|ل|و|ف)$/.test(nq[i - 1]) && (i === 1 || /\s/.test(nq[i - 2])); const e = i + key.length; return a && (e === nq.length || /[\s،,.؟?!]/.test(nq[e])); }

const KEYS = new Map(); function keysOf(g) { let K = KEYS.get(g); if (!K) { const sh = stripAl(norm(shortName(g.name_ar)).replace(/^(شارع|طريق|ممر)\s+/, '')); K = [...new Set(g.keys.concat(sh.length >= 5 && sh.includes(' ') ? [sh] : []))]; KEYS.set(g, K); } return K; }
function resolve(text) {
  const raw = String(text || ''), nq0 = norm(raw), nq = stripAl(nq0);
  const cands = [];
  for (const g of OSM.GAZ) for (const k of keysOf(g)) if (hasKey(nq, k) || hasKey(nq0, k)) cands.push({ g, k, len: k.length });
  cands.sort((a, b) => b.len - a.len);
  const roadHit = cands.length && /(شارع|طريق|ممر|سكه|street|road)/.test(nq0) ? cands[0] : (cands.length && cands[0].len >= 8 ? cands[0] : null);
  if (roadHit) return Object.assign({ ok: true, kind: 'road', key: 'road:' + roadHit.g.name_ar, name_ar: roadHit.g.name_ar, short_ar: shortName(roadHit.g.name_ar), name_en: roadHit.g.name_en }, corridor(roadHit.g));
  for (const A of AREAS) if (A.pats.some(p => hasKey(nq0, norm(p)) || hasKey(nq, stripAl(norm(p))))) {
    if (A.key === 'mz' && !/(كثب|كثيب|طعس|طعوس|رمل|رمال|نفود|تثبيت|نثبت|ثبت|احم|حمايه|نحمي|تشجير|زراع|خطه|ازرع|نزرع)/.test(nq0)) continue;   // Mentioning Mzaira'a alone in a general question does not open a new simulation
    const b = duneBlock(A.box[0], A.box[1], A.box[2], A.box[3], A.near); if (!b) continue;
    return { ok: true, kind: A.kind, key: A.key, name_ar: A.kind === 'town' ? 'كثبان مزيرعة' : A.name_ar, short_ar: A.kind === 'town' ? 'كثبان مزيرعة' : A.name_ar, zone: { shape: 'polygon', polygon: b.polygon },
      framing: `مربع كثبان تمثيلي 700 × 700 م داخل ${A.name_ar}: أعلى نشاط رملي في المحرك (${b.dune_cells} من 49 خلية كثيب، متوسط الانجراف ${b.mean_drift})` };
  }
  for (const o of OUTSIDE) if (hasKey(nq0, norm(o)) || hasKey(nq, stripAl(norm(o)))) return { ok: false, kind: 'outside', name: o };
  const m = raw.replace(/\s+(من|في|على|الى|إلى|عن)(\s|$).*/, '').match(/(?:شارع|طريق)\s+([؀-ۿ]+(?:\s+[؀-ۿ]+)?)/); if (m && /(احم|حمايه|ثبت|تثبيت|زحف|رمال|رمل|خطه|ازرع|نزرع)/.test(nq0)) return { ok: false, kind: 'not_found', name: m[0] };
  return null;
}
// Protection corridor: the most exposed 600 m of the road (highest drift in the cells upwind of it), extending 250 m upwind and 15 m downwind to include the road
function corridor(g) {
  let best = null;
  for (const ri of g.ri) { const P = OSM.roads[ri].pts.filter(p => inSector(p[0], p[1])); if (P.length < 2) continue;
    const S = []; for (let i = 0; i < P.length - 1; i++) { const kx = M_LAT * Math.cos(P[i][0] * Math.PI / 180), L = Math.hypot((P[i + 1][0] - P[i][0]) * M_LAT, (P[i + 1][1] - P[i][1]) * kx), n = Math.max(1, Math.round(L / 50));
      for (let q = 0; q < n; q++) S.push([P[i][0] + (P[i + 1][0] - P[i][0]) * q / n, P[i][1] + (P[i + 1][1] - P[i][1]) * q / n]); }
    S.push(P[P.length - 1]);
    const up = S.map(([la, lo]) => { const kx = M_LAT * Math.cos(la * Math.PI / 180); let d = 0, k = 0; for (const m of [80, 160, 240]) { const c = cellAt(la - TY * m / M_LAT, lo - TX * m / kx); if (c >= 0 && grid.mask[c] && grid.cls[c] < 4) { d += grid.drift[c]; k++; } } return k ? d / 3 : 0; });
    const W = Math.min(12, S.length - 1);
    for (let i = 0; i + W < S.length; i++) { let s = 0; for (let q = i; q <= i + W; q++) s += up[q]; if (!best || s > best.s) best = { s, pts: S.slice(i, i + W + 1), ri }; } }
  if (!best) return { ok: false, kind: 'outside_part', name: g.name_ar };
  const off = (p, m) => { const kx = M_LAT * Math.cos(p[0] * Math.PI / 180); return [p[0] + TY * m / M_LAT, p[1] + TX * m / kx]; };
  const poly = best.pts.map(p => off(p, 15)).concat(best.pts.slice().reverse().map(p => off(p, -250))).map(p => [Math.max(LAT_MIN, Math.min(grid.lat1, p[0])), Math.max(grid.lon0, Math.min(LON_MAX, p[1]))].map(v => +v.toFixed(6)));
  const len = Math.round((best.pts.length - 1) * 50);
  return { zone: { shape: 'polygon', polygon: poly }, framing: `ممر حماية على ${shortName(g.name_ar)}: أكثر ${len} م تعرضًا للرمل من الطريق داخل القطاع، بعمق 250 م أعلى الريح (الرمل ينتقل في المحرك نحو ${TRANSPORT_DEG}°، أي يأتي من ${FROM_DEG}°)` };
}

// -- Road beautification corridor: a 6-35 m strip on both sides of the road, away from farms, buildings and junctions, on stable ground --
const CANOPY = (() => { try { const dir = path.join(__dirname, 'data', 'canopy'), m = JSON.parse(fs.readFileSync(path.join(dir, 'canopy_meta.json'), 'utf8')); return Object.assign(m, { mask: fs.readFileSync(path.join(dir, 'canopy10m.u8')) }); } catch { return null; } })();
const canAt = (la, lo) => { if (!CANOPY) return 0; const r = Math.floor((CANOPY.lat1 - la) / CANOPY.dlat), c = Math.floor((lo - CANOPY.lon0) / CANOPY.dlon); return r < 0 || c < 0 || r >= CANOPY.rows || c >= CANOPY.cols ? 0 : CANOPY.mask[r * CANOPY.cols + c]; };
const COR_INNER = 6, COR_FRONT = 15, COR_OUTER = 35, COR_STEP = 20, COR_W = 25;   // 25 steps x 20 m = 500 m
const BAD_CLS = new Set([4, 5]), STAB_T = 0.25, EC_FRONT_MAX = 6;
function roadside(text, force) {
  let anchor = null; const nq = norm(text || ''); let cand = force ? force.ri.slice() : null, named = force || null;
  if (!cand) { const pr = resolve(text); if (pr && pr.ok && pr.kind === 'road') { const g = OSM.GAZ.find(x => x.name_ar === pr.name_ar); if (g) { named = g; cand = g.ri.slice(); } } }
  if (!cand) for (const g of OSM.GAZ) { const K = keysOf(g).filter(k => (!/^مزيرع/.test(k) || /(شارع|طريق) مزيرع/.test(nq)) && (!/^(ا?ليوا|يوا|liwa)$/.test(k) || /(شارع|طريق) (ا|إ)?ليوا|eliwa|liwa st/.test(nq))); if (!K.some(k => hasKey(nq, k))) continue; named = g; cand = g.ri.slice(); break; }   // 'Mzaira'a roads' means the town's roads, not the street named Mzaira'a
  if (!cand) { const mh = OSM.GAZ.find(g => /المهابة/.test(g.name_ar)); if (mh) { const R = roadside(text, mh); if (R.ok && !R.relaxed) return Object.assign(R, { default_ar: 'لم يُحدد شارع: الممر الرئيسي على شارع المهابة في وسط مزيرعة' }); anchor = { c: mh.center, note: `لم يُحدد شارع: شارع المهابة نفسه على رمل نشط (انجراف ${R.ok ? R.drift : 'مرتفع'} فوق عتبة 0.25) فالأولوية فيه لتثبيت الكثبان، فاخترنا أقرب مقطع مستقر إليه في وسط مزيرعة` }; } }
  if (!cand) cand = OSM.roads.map((r, ri) => ri).filter(ri => { const r = OSM.roads[ri]; if (/service|track|path|footway/.test(r.cls)) return false; const m = r.pts[Math.floor(r.pts.length / 2)]; return inSector(m[0], m[1]) && Math.hypot((m[0] - TOWN[0]) * M_LAT, (m[1] - TOWN[1]) * M_LAT * 0.92) < 3000; });
  let best = null;
  for (const ri of cand) { const r = OSM.roads[ri], P = r.pts.filter(p => inSector(p[0], p[1])); if (P.length < 2) continue;
    const S = []; for (let i = 0; i < P.length - 1; i++) { const kx = M_LAT * Math.cos(P[i][0] * Math.PI / 180), L = Math.hypot((P[i + 1][0] - P[i][0]) * M_LAT, (P[i + 1][1] - P[i][1]) * kx), n = Math.max(1, Math.round(L / COR_STEP));
      for (let q = 0; q < n; q++) S.push([P[i][0] + (P[i + 1][0] - P[i][0]) * q / n, P[i][1] + (P[i + 1][1] - P[i][1]) * q / n]); }
    S.push(P[P.length - 1]); if (S.length <= COR_W) continue;
    const kx0 = M_LAT * Math.cos(S[0][0] * Math.PI / 180);
    const head = S.map((p, i) => { const a = S[Math.max(0, i - 1)], b = S[Math.min(S.length - 1, i + 1)]; return Math.atan2((b[1] - a[1]) * kx0, (b[0] - a[0]) * M_LAT); });
    const nrm = i => [Math.cos(head[i]), -Math.sin(head[i])];   // Perpendicular (east, north) to the road direction
    const at = (i, d) => { const [nx, ny] = nrm(i); return [S[i][0] + ny * d / M_LAT, S[i][1] + nx * d / kx0]; };
    const off = d => r.width_m / 2 + d;
    const ok = [], dr = [], du = [], ec = [];
    for (let i = 0; i < S.length; i++) { let o = 0, dd = 0, dk = 0, dn = 0, ee = 0, ek = 0;
      for (const sd of [1, -1]) for (const d of [10, 20, 30]) { const q = at(i, sd * off(d)), c = cellAt(q[0], q[1]);
        if (c < 0 || !grid.mask[c] || BAD_CLS.has(grid.cls[c])) continue; dd += grid.drift[c]; dk++; if (grid.cls[c] === 2 || grid.cls[c] === 3) dn++; if (d === 10) { ee += grid.ec0[c] * (grid.sabkha[c] ? 0.45 : 1); ek++; }
        if (OSM.clearance(q[0], q[1]).ok && !canAt(q[0], q[1])) o++; }
      ok.push(o / 6); dr.push(dk ? dd / dk : 1); du.push(dk ? dn / dk : 1); ec.push(ek ? ee / ek : 20); }
    for (let i = 0; i + COR_W < S.length; i += 2) { let so = 0, sdr = 0, sdu = 0, turn = 0, se = 0, emax = 0;
      for (let q = i; q <= i + COR_W; q++) { so += ok[q]; sdr += dr[q]; sdu += du[q]; se += ec[q]; emax = Math.max(emax, ec[q]); if (q > i) { let dh = Math.abs(head[q] - head[q - 1]); if (dh > Math.PI) dh = 2 * Math.PI - dh; turn += dh; } }
      const n = COR_W + 1, clear = so / n, drift = sdr / n, dune = sdu / n, ecm = se / n;
      const strict = !(drift >= STAB_T * 0.7 || dune >= 0.25 || turn > 0.7 || ecm > EC_FRONT_MAX);   // Rose front on non-saline soil (roses tolerate 7 dS/m)
      if (!strict && !named) continue; if (turn > 1.2) continue;
      const mid = S[i + (COR_W >> 1)], dA = anchor ? Math.hypot((mid[0] - anchor.c[0]) * M_LAT, (mid[1] - anchor.c[1]) * kx0) : 0;
      const sc = clear + (r.name_ar ? 0.03 : 0) - drift * 0.2 - ecm / 40 - emax / 120 + (strict ? 10 : 0) - dA / 4000;
      if (!best || sc > best.sc) best = { strict, sc, clear, drift, ecm, emax, ri, pts: S.slice(i, i + COR_W + 1), heads: head.slice(i, i + COR_W + 1), r, kx0 }; } }
  if (!best) return { ok: false, kind: 'outside_part', name: named ? named.name_ar : 'طرق مزيرعة' };
  const B = best, side = (sd, d) => B.pts.map((p, i) => { const nx = Math.cos(B.heads[i]), ny = -Math.sin(B.heads[i]), m = sd * (B.r.width_m / 2 + d); return [p[0] + ny * m / M_LAT, p[1] + nx * m / B.kx0]; });
  const poly = side(1, COR_OUTER).concat(side(-1, COR_OUTER).reverse()).map(p => [Math.max(LAT_MIN, Math.min(grid.lat1, p[0])), Math.max(grid.lon0, Math.min(LON_MAX, p[1]))].map(v => +v.toFixed(6)));
  const nm = B.r.name_ar ? shortName(B.r.name_ar) : (nearestName(B.pts[COR_W >> 1][0], B.pts[COR_W >> 1][1]) ? 'طريق قرب ' + nearestName(B.pts[COR_W >> 1][0], B.pts[COR_W >> 1][1]) : 'طريق في مزيرعة'), len = COR_W * COR_STEP;
  return { ok: true, kind: 'roadside', key: 'roadside:' + B.ri + ':' + Math.round(B.pts[0][0] * 1e4), name_ar: 'ممر تزهير ' + nm, short_ar: nm, road_ri: B.ri,
    zone: { shape: 'polygon', polygon: poly, corridor: { ri: B.ri, inner_m: COR_INNER, front_m: COR_FRONT, outer_m: COR_OUTER, subline: true, length_m: len } },
    framing: `ممر تزهير على جانبي ${nm} بطول ${len} م: شريط من ${COR_INNER} إلى ${COR_OUTER} م من حافة الطريق، الورد في أول ${COR_FRONT} م وأشجار الظل خلفه، مع استبعاد المزارع القائمة والغطاء الشجري والمباني (${OSM.BLD_BUFFER_M} م) والتقاطعات (${OSM.JUNC_SIGHT_M} م). ${B.strict ? 'اختير أنظف مقطع مستقر' : 'تنبيه: لا يوجد على هذا الشارع مقطع يحقق كل الشروط (انجراف منخفض، بلا كثبان نشطة، تربة واجهة غير مالحة)؛ اختير أقرب مقطع إليها'}: ${Math.round(B.clear * 100)}٪ من نقاط الشريط صالحة، متوسط الانجراف ${B.drift.toFixed(3)}، ملوحة تربة الواجهة ${B.ecm.toFixed(1)} dS/m`,
    default_ar: anchor ? anchor.note : undefined, relaxed: !B.strict, clear_pct: Math.round(B.clear * 100), drift: +B.drift.toFixed(3), front_soil_ec: +B.ecm.toFixed(1), front_soil_ec_max: +B.emax.toFixed(1) };
}

// -- Default Liwa sector: a 500 x 500 m square in central Mzaira'a near Al Mahaba Street, plantable land away from farms and buildings --
let SECTOR = null;
function liwaSector() {
  if (SECTOR) return SECTOR;
  const mh = OSM.GAZ.find(g => /المهابة/.test(g.name_ar)), c0 = mh ? mh.center : TOWN, r0 = Math.floor((grid.lat1 - c0[0]) / grid.dlat), q0 = Math.floor((c0[1] - grid.lon0) / grid.dlon);
  const good = c => { if (!grid.mask[c] || grid.cls[c] > 3) return 0; const [la, lo] = llOf(c); return OSM.clearance(la, lo).ok && !canAt(la, lo) ? 1 : 0; };
  let best = null;
  for (let r = Math.max(0, r0 - 20); r <= Math.min(grid.rows - 5, r0 + 16); r++) for (let q = Math.max(0, q0 - 20); q <= Math.min(grid.cols - 5, q0 + 16); q++) {
    let n = 0, dr = 0; for (let a = 0; a < 5; a++) for (let b = 0; b < 5; b++) { const c = (r + a) * grid.cols + q + b; n += good(c); dr += grid.drift[c]; }
    const sc = n - Math.hypot(r + 2 - r0, q + 2 - q0) * 0.25; if (!best || sc > best.sc) best = { sc, n, r, q, dr: dr / 25 }; }
  const la0 = grid.lat1 - best.r * grid.dlat, lo0 = grid.lon0 + best.q * grid.dlon, la1 = la0 - 5 * grid.dlat, lo1 = lo0 + 5 * grid.dlon, f = v => +v.toFixed(6);
  SECTOR = { ok: true, kind: 'sector', key: 'sector:liwa_mz', name_ar: 'قطاع ليوا — وسط مزيرعة', short_ar: 'وسط مزيرعة',
    zone: { shape: 'polygon', polygon: [[f(la0), f(lo0)], [f(la0), f(lo1)], [f(la1), f(lo1)], [f(la1), f(lo0)]] },
    framing: `القطاع الافتراضي لطلبات «ليوا» العامة: مربع 500 × 500 م في وسط مزيرعة قرب ${mh ? shortName(mh.name_ar) : 'البلدة'}، ${best.n} من 25 خلية أرض قابلة للزراعة بعيدًا عن المزارع والمباني والغطاء الشجري، متوسط الانجراف ${(best.dr).toFixed(3)}` };
  return SECTOR;
}
function catalog() {   // Names available for suggestions
  const rank = { trunk: 0, primary: 1, secondary: 2, tertiary: 3, unclassified: 4, residential: 5, service: 6 };
  const roads = OSM.GAZ.filter(g => g.name_ar && /[؀-ۿ]/.test(g.name_ar)).sort((a, b) => (rank[a.cls] ?? 9) - (rank[b.cls] ?? 9) || b.length_m - a.length_m).slice(0, 8).map(g => g.name_ar);
  return { roads, areas: ['كثبان مزيرعة', 'القطاع الشمالي الغربي', 'القطاع الشمالي الشرقي', 'القطاع الجنوبي الغربي', 'القطاع الجنوبي الشرقي'] };
}
function nearestName(la, lo) {   // Nearest named road to a zone centre (for the title)
  let best = null; for (const g of OSM.GAZ) { if (!/[؀-ۿ]/.test(g.name_ar)) continue; for (const ri of g.ri) for (const p of OSM.roads[ri].pts) { const d = Math.hypot((p[0] - la) * M_LAT, (p[1] - lo) * M_LAT * .92); if (!best || d < best.d) best = { d, name: g.name_ar }; } }
  return best && best.d < 1500 ? shortName(best.name) : null; }


// -- Locality boundaries: the OSM admin boundary (stored in data/localities.json) intersected with the settlement cluster,
//    so 'roads of <town>' keeps only roads inside the town and never spills into the surrounding desert or neighbouring localities --
const LOC = (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'localities.json'), 'utf8')); } catch (e) { return { localities: [], outside: [] }; } })();
const inRingLL = (la, lo, R) => { let c = false; for (let i = 0, j = R.length - 1; i < R.length; j = i++) { const [yi, xi] = R[i], [yj, xj] = R[j]; if ((yi > la) !== (yj > la) && lo < (xj - xi) * (la - yi) / (yj - yi) + xi) c = !c; } return c; };
const TOWNS = new Map();
function townOf(key) {
  if (TOWNS.has(key)) return TOWNS.get(key);
  const L = LOC.localities.find(x => x.key === key); if (!L) return null;
  const R = grid.rows, C = grid.cols, occ = new Uint8Array(R * C), mark = (la, lo) => { const c = cellAt(la, lo); if (c >= 0) occ[c] = 1; };
  for (const b of OSM.buildings) for (const q of b.ring) mark(q[0], q[1]);   // settlement = buildings + residential land use
  try { for (const e of JSON.parse(fs.readFileSync(OSM.SRC, 'utf8')).elements) if (e.tags && e.tags.landuse === 'residential' && e.geometry) for (const g of e.geometry) mark(g.lat, g.lon); } catch (e) { }
  const D = Math.max(1, Math.round((L.closing_m || 300) / grid.cell)), disk = r => { const o = []; for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) if (a * a + b * b <= r * r) o.push([a, b]); return o; };
  const morph = (src, K, any) => { const out = new Uint8Array(R * C); for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) { let v = any ? 0 : 1;
    for (const [a, b] of K) { const rr = r + a, cc = c + b, x = rr >= 0 && cc >= 0 && rr < R && cc < C ? src[rr * C + cc] : 0; if (any && x) { v = 1; break; } if (!any && !x) { v = 0; break; } } out[r * C + c] = v; } return out; };
  const closed = morph(morph(occ, disk(D), true), disk(D - 1), false);   // morphological closing: dilate then erode
  const core = cellAt(L.town_core[0], L.town_core[1]), comp = new Uint8Array(R * C), st = [];
  if (core >= 0 && closed[core]) { comp[core] = 1; st.push(core); }
  while (st.length) { const k = st.pop(), r = Math.floor(k / C), c = k % C; for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const rr = r + a, cc = c + b; if (rr < 0 || cc < 0 || rr >= R || cc >= C) continue; const n = rr * C + cc; if (closed[n] && !comp[n]) { comp[n] = 1; st.push(n); } } }
  const ext = new Uint8Array(R * C), q = [];   // fill holes: every cell not reachable from the grid border through the complement is inside
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) if ((r === 0 || c === 0 || r === R - 1 || c === C - 1) && !comp[r * C + c]) { ext[r * C + c] = 1; q.push(r * C + c); }
  while (q.length) { const k = q.pop(), r = Math.floor(k / C), c = k % C; for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const rr = r + a, cc = c + b; if (rr < 0 || cc < 0 || rr >= R || cc >= C) continue; const n = rr * C + cc; if (!comp[n] && !ext[n]) { ext[n] = 1; q.push(n); } } }
  const cells = new Uint8Array(R * C); let n = 0;
  for (let k = 0; k < R * C; k++) if (!ext[k]) { const [la, lo] = llOf(k); if (inRingLL(la, lo, L.admin_ring)) { cells[k] = 1; n++; } }
  const E = new Map(), key2 = (r, c) => r * (C + 1) + c, has = (r, c) => r >= 0 && c >= 0 && r < R && c < C && cells[r * C + c];   // trace the outer boundary along cell edges
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) if (cells[r * C + c]) {
    if (!has(r - 1, c)) E.set(key2(r, c), key2(r, c + 1)); if (!has(r, c + 1)) E.set(key2(r, c + 1), key2(r + 1, c + 1));
    if (!has(r + 1, c)) E.set(key2(r + 1, c + 1), key2(r + 1, c)); if (!has(r, c - 1)) E.set(key2(r + 1, c), key2(r, c)); }
  let best = []; const used = new Set();
  for (const s0 of E.keys()) { if (used.has(s0)) continue; const ring = []; let k = s0; while (k != null && !used.has(k)) { used.add(k); ring.push(k); k = E.get(k); } if (ring.length > best.length) best = ring; }
  const pt = k => [+(grid.lat1 - Math.floor(k / (C + 1)) * grid.dlat).toFixed(6), +(grid.lon0 + (k % (C + 1)) * grid.dlon).toFixed(6)];
  const P = best.map(pt), ring = P.filter((p, i) => { const a = P[(i - 1 + P.length) % P.length], b = P[(i + 1) % P.length]; return !((a[0] === p[0] && p[0] === b[0]) || (a[1] === p[1] && p[1] === b[1])); });
  const T = { key, name_ar: L.name_ar, cells, ring, area_km2: +(n * grid.cell * grid.cell / 1e6).toFixed(2), inside: (la, lo) => { const c = cellAt(la, lo); return c >= 0 && cells[c] === 1; }, source: LOC.source };
  TOWNS.set(key, T); return T;
}
function localityOf(q) {   // a named locality in the message ('roads of Mzaira'a'); outside names return { outside }
  const n = OSM.norm(q);
  for (const L of LOC.localities) if (L.pats.some(p => n.includes(OSM.norm(p)))) return { key: L.key, name_ar: L.name_ar };
  for (const o of LOC.outside || []) if (n.includes(OSM.norm(o.name_ar)) || n.includes(OSM.norm(o.name_ar.replace(/^جزيرة /, '')))) return { outside: o.name_ar, note: o.note };
  for (const A of LOC.aliases || []) if (n.includes(OSM.norm(A.name_ar))) { const g = OSM.GAZ.find(x => x.name_ar === A.road_ar); if (g) return { road: g, name_ar: A.road_ar, note: A.note }; }
  return null; }
const TOWN_CLS = /^(trunk|primary|secondary|tertiary|residential|unclassified)$/;
function localityNetwork(key, opts = {}) {
  const T = townOf(key); if (!T || !T.ring.length) return { ok: false, kind: 'outside_part', name: key };
  const N = roadNetwork(Object.assign({ cls: TOWN_CLS, inside: T.inside, boundary: T.ring, key: 'town-' + key, name_ar: 'شبكة طرق ' + T.name_ar, short_ar: 'طرق ' + T.name_ar, scope_ar: 'داخل حدود ' + T.name_ar }, opts));
  if (N.ok) N.locality = { key, name_ar: T.name_ar, area_km2: T.area_km2, ring: T.ring, source: T.source, method: 'OSM admin boundary intersected with the settlement cluster (buildings + residential land use, 300 m closing)' };
  return N; }

// -- Sector road network: split the main roads into 400 m segments, classify each segment (exposed to sand / sheltered / blocked by farms and buildings), and pick representative segments for one unified study --
const NET_CLS = /^(trunk|primary|secondary)$/, NET_STEP = 20, NET_W = 20, NET_PROT_UP = +(process.env.TR_PROT_UP || 120), NET_PROT_DOWN = 20, NET_SPREAD_M = 700;
function roadNetwork(opts = {}) {
  const ris = opts.ri ? opts.ri.slice() : OSM.roads.map((r, ri) => ri).filter(ri => (opts.cls || NET_CLS).test(OSM.roads[ri].cls));
  const runsOf = pts => { if (!opts.inside) { const P = pts.filter(p => inSector(p[0], p[1])); return P.length >= 2 ? [P] : []; }   // strict clipping: split each road into runs inside the boundary
    const D = []; for (let i = 0; i < pts.length - 1; i++) { const kx = M_LAT * Math.cos(pts[i][0] * Math.PI / 180), n = Math.max(1, Math.round(Math.hypot((pts[i + 1][0] - pts[i][0]) * M_LAT, (pts[i + 1][1] - pts[i][1]) * kx) / NET_STEP)); for (let q = 0; q < n; q++) D.push([pts[i][0] + (pts[i + 1][0] - pts[i][0]) * q / n, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * q / n]); }
    D.push(pts[pts.length - 1]); const out = []; let cur = []; for (const p of D) { if (opts.inside(p[0], p[1])) cur.push(p); else { if (cur.length >= 2) out.push(cur); cur = []; } } if (cur.length >= 2) out.push(cur); return out; };
  const segs = [];
  for (const ri of ris) { const r = OSM.roads[ri]; for (const P of runsOf(r.pts)) {
    const S = []; for (let i = 0; i < P.length - 1; i++) { const kx = M_LAT * Math.cos(P[i][0] * Math.PI / 180), L = Math.hypot((P[i + 1][0] - P[i][0]) * M_LAT, (P[i + 1][1] - P[i][1]) * kx), n = Math.max(1, Math.round(L / NET_STEP));
      for (let q = 0; q < n; q++) S.push([P[i][0] + (P[i + 1][0] - P[i][0]) * q / n, P[i][1] + (P[i + 1][1] - P[i][1]) * q / n]); }
    S.push(P[P.length - 1]); if (S.length < 6) continue;
    const kx0 = M_LAT * Math.cos(S[0][0] * Math.PI / 180), head = S.map((p, i) => { const a = S[Math.max(0, i - 1)], b = S[Math.min(S.length - 1, i + 1)]; return Math.atan2((b[1] - a[1]) * kx0, (b[0] - a[0]) * M_LAT); });
    const at = (i, d) => { const nx = Math.cos(head[i]), ny = -Math.sin(head[i]); return [S[i][0] + ny * d / M_LAT, S[i][1] + nx * d / kx0]; }, off = d => r.width_m / 2 + d;
    const ok = [], dr = [], du = [], ec = [], up = [];
    for (let i = 0; i < S.length; i++) { let o = 0, dd = 0, dk = 0, dn = 0, ee = 0, ek = 0;
      for (const sd of [1, -1]) for (const d of [10, 20, 30]) { const q = at(i, sd * off(d)), c = cellAt(q[0], q[1]);
        if (c < 0 || !grid.mask[c] || BAD_CLS.has(grid.cls[c])) continue; dd += grid.drift[c]; dk++; if (grid.cls[c] === 2 || grid.cls[c] === 3) dn++; if (d === 10) { ee += grid.ec0[c] * (grid.sabkha[c] ? 0.45 : 1); ek++; }
        if (OSM.clearance(q[0], q[1]).ok && !canAt(q[0], q[1])) o++; }
      const [la, lo] = S[i], kx = M_LAT * Math.cos(la * Math.PI / 180); let u = 0, uk = 0; for (const m of [80, 160, 240]) { const c = cellAt(la - TY * m / M_LAT, lo - TX * m / kx); if (c >= 0 && grid.mask[c] && grid.cls[c] < 4) { u += grid.drift[c]; uk++; } }
      ok.push(o / 6); dr.push(dk ? dd / dk : 1); du.push(dk ? dn / dk : 1); ec.push(ek ? ee / ek : 20); up.push(uk ? u / 3 : 0); }
    for (let i = 0; i + 2 < S.length; i += NET_W) { const j = Math.min(S.length - 1, i + NET_W), n = j - i + 1; let so = 0, sdr = 0, sdu = 0, se = 0, su = 0, turn = 0;
      for (let q = i; q <= j; q++) { so += ok[q]; sdr += dr[q]; sdu += du[q]; se += ec[q]; su += up[q]; if (q > i) { let dh = Math.abs(head[q] - head[q - 1]); if (dh > Math.PI) dh = 2 * Math.PI - dh; turn += dh; } }
      const clear = so / n, upd = su / n, dune = sdu / n, ecm = se / n, len = (n - 1) * NET_STEP;
      const cls = clear < 0.35 ? 'blocked' : (upd >= STAB_T * 0.7 || dune >= 0.25) ? 'exposed' : 'sheltered';
      segs.push({ ri, i, j, len, cls, clear, upd, dune, ecm, turn, mid: S[(i + j) >> 1], pts: S.slice(i, j + 1), heads: head.slice(i, j + 1), kx0, r }); } } }
  if (!segs.length) return { ok: false, kind: 'outside_part', name: opts.name_ar || 'طرق مزيرعة' };
  const far = (a, L) => L.every(b => Math.hypot((a.mid[0] - b.mid[0]) * M_LAT, (a.mid[1] - b.mid[1]) * a.kx0) >= NET_SPREAD_M);
  const rn = x => x.r.name_ar || 'ri' + x.ri, pick = (L, n, taken = []) => { const out = [], ok = x => x.len >= 200 && x.turn <= 1.2 && far(x, out) && far(x, taken);
    for (const x of L) { if (out.length >= n) break; if (ok(x) && !out.concat(taken).some(y => rn(y) === rn(x))) out.push(x); }   // Diversity: a different road for each segment first
    for (const x of L) { if (out.length >= n) break; if (!out.includes(x) && ok(x)) out.push(x); } return out; };
  const nE = opts.nExposed != null ? opts.nExposed : 2, nS = opts.nSheltered != null ? opts.nSheltered : 2;
  const E = pick(segs.filter(x => x.cls === 'exposed').sort((a, b) => b.upd * b.clear - a.upd * a.clear), nE);
  const Sh = pick(segs.filter(x => x.cls === 'sheltered').sort((a, b) => (b.clear - b.upd * 0.2 - b.ecm / 40) - (a.clear - a.upd * 0.2 - a.ecm / 40)), nS, E);
  if (!E.length && !Sh.length) return { ok: false, kind: 'outside_part', name: opts.name_ar || 'طرق مزيرعة' };
  const clampP = p => [Math.max(LAT_MIN, Math.min(grid.lat1, p[0])), Math.max(grid.lon0, Math.min(LON_MAX, p[1]))].map(v => +v.toFixed(6));
  const band = (B, a, b) => { const side = (sd, d) => B.pts.map((p, i) => { const nx = Math.cos(B.heads[i]), ny = -Math.sin(B.heads[i]), m = sd * (B.r.width_m / 2 + d); return [p[0] + ny * m / M_LAT, p[1] + nx * m / B.kx0]; }); return side(1, a).concat(side(-1, b).reverse()).map(clampP); };
  const nameOf = B => B.r.name_ar ? shortName(B.r.name_ar) : (nearestName(B.mid[0], B.mid[1]) ? 'طريق قرب ' + nearestName(B.mid[0], B.mid[1]) : 'طريق في مزيرعة');
  const parts = [];
  for (const B of E) { const k = (B.i + B.j) >> 1, nx = Math.cos(B.heads[k - B.i]), ny = -Math.sin(B.heads[k - B.i]), upSide = (nx * -TX + ny * -TY) >= 0 ? 1 : -1;   // The upwind side of the road
    const poly = upSide === 1 ? band(B, NET_PROT_UP, NET_PROT_DOWN) : band(B, NET_PROT_DOWN, NET_PROT_UP);
    parts.push({ id: 'P' + (parts.length + 1), name_ar: 'حماية ' + nameOf(B), road_ar: nameOf(B), mode: 'protect', length_m: B.len, drift: +B.upd.toFixed(3), polygon: poly,
      corridor: { ri: B.ri, inner_m: 6, front_m: 15, outer_m: NET_PROT_UP, length_m: B.len, subline: false } }); }
  for (const B of Sh) parts.push({ id: 'P' + (parts.length + 1), name_ar: 'تزهير ' + nameOf(B), road_ar: nameOf(B), mode: 'aes', length_m: B.len, drift: +B.upd.toFixed(3), polygon: band(B, COR_OUTER, COR_OUTER),
      corridor: { ri: B.ri, inner_m: COR_INNER, front_m: COR_FRONT, outer_m: COR_OUTER, length_m: B.len, subline: true } });
  const all = parts.flatMap(p => p.polygon), bb = [Math.min(...all.map(p => p[0])), Math.min(...all.map(p => p[1])), Math.max(...all.map(p => p[0])), Math.max(...all.map(p => p[1]))];
  const km = c => +(segs.filter(x => !c || x.cls === c).reduce((a, x) => a + x.len, 0) / 1000).toFixed(1);
  const thin = P => P.filter((p, k) => k % 4 === 0 || k === P.length - 1).map(p => p.map(v => +v.toFixed(5)));
  const name_ar = opts.name_ar || 'شبكة طرق ليوا — مزيرعة', short_ar = opts.short_ar || 'طرق مزيرعة';
  return { ok: true, kind: 'network', key: 'network:' + (opts.key || (opts.ri ? opts.ri.join('-') : 'main')), name_ar, short_ar,
    zone: Object.assign({ shape: 'polygon', polygon: opts.boundary ? opts.boundary.slice() : [[bb[2], bb[1]], [bb[2], bb[3]], [bb[0], bb[3]], [bb[0], bb[1]]].map(clampP), parts }, opts.boundary ? { boundary: true } : {}),
    network: { classes: opts.ri ? 'named' : opts.cls ? 'trunk/primary/secondary/tertiary/residential/unclassified' : 'trunk/primary/secondary', boundary: opts.boundary ? opts.boundary.map(p => p.map(v => +v.toFixed(5))) : null, segment_m: NET_W * NET_STEP, total_km: km(), exposed_km: km('exposed'), sheltered_km: km('sheltered'), blocked_km: km('blocked'), segments_total: segs.length,
      selected: parts.map(p => ({ id: p.id, name_ar: p.name_ar, mode: p.mode, length_m: p.length_m })),
      segments: segs.map(x => ({ cls: x.cls, pts: thin(x.pts), sel: E.includes(x) || Sh.includes(x) })) },
    framing: `${name_ar}: ${km()} كم من الطرق ${opts.ri ? '' : opts.cls ? '' : 'الرئيسية والثانوية '}${opts.scope_ar || 'داخل القطاع'}، مقسمة إلى ${segs.length} مقطعًا من ${NET_W * NET_STEP} م؛ مكشوف للرمل ${km('exposed')} كم، ومحمي ${km('sheltered')} كم، ومحجوب بالمزارع والمباني ${km('blocked')} كم. تُدرس في تشغيل واحد ${E.length} ${E.length === 1 ? 'مقطع مكشوف' : 'مقاطع مكشوفة'} (ممر حماية ${NET_PROT_UP} م أعلى الريح) و${Sh.length} ${Sh.length === 1 ? 'مقطع محمي' : 'مقاطع محمية'} (ممر تزهير ${COR_INNER}–${COR_OUTER} م على الجانبين)، وهي الأشد تعرضًا والأنظف، مع استبعاد المزارع والمباني ونطاق ${OSM.JUNC_SIGHT_M} م حول التقاطعات` };
}
module.exports = { localityNetwork, localityOf, townOf, roadNetwork, liwaSector, roadside, resolve, catalog, shortName, nearestName, TRANSPORT_DEG, FROM_DEG, inSector };
