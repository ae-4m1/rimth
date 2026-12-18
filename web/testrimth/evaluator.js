'use strict';
// Isolated Liwa back-end sandbox (Mzaira'a sector): a snap/ copy of the Liwa engine code, its data and its champion (generation 8093).
// Never reads or writes the production twin at runtime; the live /liwa service is frozen and never touched.
// snap/liwa/env.js contains sandbox hooks only (per-site density, forced fence); the original engine file is kept unchanged upstream.
// Every tree site is decided by the neural network inside the simulation, and every number comes from an actual run of the physics engine.
const path = require('path'), fs = require('fs'), crypto = require('crypto');
const TREES = require('./trees');   // existing trees as points from the satellite image
const OSM = require('./osm.js');   // [sandbox testrimth] Roads and buildings from the OSM extract stored in the snapshot
const SNAP = path.join(__dirname, 'snap');
const C = p => path.join(SNAP, 'liwa', p);
const E = require(C('env'));
const { Genome } = require(path.join(SNAP, 'src', 'neat'));
const { loadWeather, loadGrid, HOT_BIAS } = require(C('data'));
const X = require(C('strategies'));
const PG = require(C('plugins'));
const SPM = require(C('species'));
const { siteOf, accessOf, SPECIES, CLS } = E;

const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const FILES = ['data/brain.json', 'data/grid.json', 'data/raw/weather.json', 'data/raw/wind_dp.json', 'env.js', 'plants.js', 'species.js', 'data.js'];
const SNAP_HASH = sha(FILES.map(f => sha(fs.readFileSync(C(f)))).join('|'));
const grid = loadGrid(), W = loadWeather();
const B = JSON.parse(fs.readFileSync(C('data/brain.json'), 'utf8'));
const GENOME_HASH = sha(JSON.stringify(B.hof));
const SPI = Object.fromEntries(SPECIES.map((s, i) => [s.key, i]));
const ALL_SP = ['ghaf', 'samr', 'rimth', 'thumam', 'arta', 'nakhl'], AES_SHADE = ['ghaf', 'samr', 'sidr', 'nakhl'], COR_SHADE = ['ghaf', 'samr', 'sidr'], ORN = new Set(['ward', 'plumeria']);   // Stabilization mode: the six Liwa species only; aesthetic mode: flowering edge plus shade trees // Native species in the engine: Ghaf, Samr, Rimth, Thmam, Arta, date palm
const PIONEER = new Set(['rimth', 'thumam', 'arta', 'ghada', 'markh', 'sabat']), TREE = new Set(['ghaf', 'samr', 'nakhl', 'sidr', 'athl', 'arak', 'salam']);
// research extension species: screened in the automatic search alone, with arta and with ghaf (adding them to every 4-species subset
// would multiply the screening work about a hundredfold)
// same switch as the engine's water floor (snap/liwa/env.js): also sets the GPU task to dose 100% of the need every day
const NEED_FLOOR = process.env.TR_NEED_FLOOR !== '0';
const RESEARCH_SP = SPECIES.filter(s => s.research_extension && s.category !== 'flower').map(s => s.key);
// flowering plants (category 'flower'): never a dune-front species; only placed by the flower step on sheltered back belts
const FLOWER_SP = SPECIES.filter(s => s.category === 'flower').map(s => s.key), FLOWER = new Set(FLOWER_SP);
const plugins = (B.plugins || []).filter(p => p.status === 'trial' || p.status === 'adopted').map(p => { try { return PG.compileSpec(p); } catch { return PG.NOOP(p.id); } });
const plantsW = B.plants && B.plants.by ? Object.fromEntries(Object.entries(B.plants.by).map(([k, z]) => [k, z.w])) : {};
const SH = Object.freeze({ div: (a, b) => Math.abs(b) < 1e-6 ? a : a / b, min: Math.min, max: Math.max, abs: Math.abs, sqrt: a => Math.sqrt(Math.abs(a)), tanh: Math.tanh, clamp01: a => a < 0 ? 0 : a > 1 ? 1 : a, neg: a => -a });   // same helper functions as strategies.js
let STC = null;   // formulas are parsed once; each run gets its own error counters
function strat() {
  if (!STC) { STC = {}; try { for (const k of ['irr', 'plant']) if (B.strat && B.strat.champ && B.strat.champ[k]) STC[k] = fastStrat(X.compile(B.strat.champ[k]), B.strat.champ[k]); } catch { } }
  return Object.fromEntries(Object.entries(STC).map(([k, f]) => [k, f()]));
}
// Same formulas and limits as strategies.js, without copying and freezing the state on every call
function fastStrat(ref, spec) {
  const kind = spec.kind, F = X.FIELDS && X.FIELDS[kind], V = X.VARS && X.VARS[kind]; if (!F || !V || !X.compileField) return () => X.compile(spec);
  const names = Object.keys(V), parts = Object.entries(F).map(([k, [def, lo, hi]]) => [k, X.compileField((spec.f && spec.f[k]) || def, kind).fn, lo, hi]), s = {};
  return () => ({ kind, f: ref.f, errors: 0, calls: 0, lastError: null, eval(state) {
    for (let i = 0; i < names.length; i++) { const v = +state[names[i]]; s[names[i]] = Number.isFinite(v) ? v : 0; }
    const out = {}; for (const [k, fn, lo, hi] of parts) { this.calls++; let v; try { v = fn(s, SH); } catch (e) { v = NaN; this.lastError = String(e && e.message || e).slice(0, 80); }
      if (typeof v !== 'number' || !Number.isFinite(v)) { this.errors++; if (!this.lastError) this.lastError = 'non-finite result in ' + k; v = 0; } out[k] = v < lo ? lo : v > hi ? hi : v; }
    return out; } });
}
const r1 = v => Math.round(v * 10) / 10, r3 = v => Math.round(v * 1000) / 1000;
// Litres per seedling keep enough digits for their size; m3/day is always computed from the unrounded litres, so
// large rows (100,000+ seedlings) stay consistent with the row's daily water (rounding 0.164 to 0.2 inflated it 22%)
const lr = v => v >= 10 ? r1(v) : v >= 1 ? Math.round(v * 100) / 100 : r3(v);
function rng32(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// -- Random scenarios (climate + soil + crises), deterministic from their seed --
const CR_AR = { storm: 'عاصفة رملية', heat: 'موجة حر', outage: 'عطل ضخ', rain: 'سيل' }, CR_K = Object.keys(E.CRISES);
const Y0 = +W.time[0].slice(0, 4) + 1, Y1 = E.LAST_YEAR - 4;
function scenario(i) {
  const r = rng32(i * 7919 + 104729), window = Y0 + Math.floor(r() * (Y1 - Y0 + 1)), seed = Math.floor(r() * 1e9);
  const gwecMul = 0.8 + r() * 0.45, gwdMul = 0.85 + r() * 0.3, ecMul = 0.85 + r() * 0.35;
  const stress = r() < 0.15 ? { type: CR_K[Math.floor(r() * CR_K.length)], day: 60 + Math.floor(r() * 1400), mag: 1 + r() } : null;
  return { i, window, seed, gwecMul, gwdMul, ecMul, stress };
}

// -- Plan environment: sites come from the zone; species, density and amendments per site come from the configuration --
let PLAN = null;
let YEARS = null;   // day indices of each weather year, built once
const WXC = new Map();   // historical weather paths, shared by every environment of this thread
class PlanEnv extends E.LiwaEnv {
  sampleSites() {
    if (!PLAN) return super.sampleSites();
    return PLAN.map((p, idx) => { const site = siteOf(this.g, p.cell), acc = accessOf(site), treated = site.sabkha ? 1 : 0;
      return { idx, cell: p.cell, k: site.k, site, acc, treated, siteCost: acc.pipe + acc.tanker + (treated ? 3000 : 0) + (site.k === CLS.crest ? 600 : 0) }; });
  }
  weather(y, days) { const k = y + '|' + days; let w = WXC.get(k); if (!w) { if (WXC.size > 60) WXC.clear(); w = super.weather(y, days); w.forEach(Object.freeze); WXC.set(k, w); } return w; }
  // Advisory lab only: pulse irrigation delivers the same water as the daily drip, in one pulse every N days (N = this._pulse).
  // Unset (0) on every verified run, so the default path is unchanged.
  day(R) { this._d = R.d; return super.day(R); }
  stepTree(t, w, dry, rng, ex, res, ev) { if (this._pulse > 1) { const k = this._d % this._pulse === 0 ? this._pulse : 0; ex = Object.assign({}, ex, { sL: ex.sL * k, dL: ex.dL * k }); } return super.stepTree(t, w, dry, rng, ex, res, ev); }
  allowed(st) { const a = super.allowed(st); return st.allow ? a.filter(i => st.allow.includes(i)) : a.filter(i => !SPECIES[i].sandbox_addition); }   // No plan: the six Liwa species only (the original reference)
}
function mkEnv(cells, plots) { PLAN = cells ? cells.map(c => ({ cell: c })) : null; const env = YEARS ? Object.assign(new PlanEnv(grid, { time: [] }), { W, years: YEARS }) : new PlanEnv(grid, W); YEARS = env.years; PLAN = null; if (plots) env.sites.forEach((st, i) => { st.role = plots[i].role; st.lean = plots[i].lean || null; st.tier = plots[i].tier || null; st.aes = !!plots[i].aes; st.subline = !!plots[i].subline; st.pit = !!plots[i].pit; st.row = plots[i].row; st.pos = plots[i].pos; st.extShelter = plots[i].ext_shelter || 0; st.areaFrac = plots[i].area_frac || 1; st.crestFence = !!plots[i].crest_fence; st.seg = plots[i].seg_mode || (plots[i].protect ? 'protect' : null); if (plots[i].gw_factor != null && typeof st.site.gwAvail === 'number') { st.site = Object.assign({}, st.site); st.site.gwAvail *= plots[i].gw_factor; } }); env.plugins = plugins; env.plants = plantsW; env.methods = B.methods || []; return env; }
const baseEnv = mkEnv(null);
const SOIL_KEYS = ['gwec', 'gwec0', 'gwd', 'gwd0', 'ec0'];
for (const st of baseEnv.sites) st._soil = Object.fromEntries(SOIL_KEYS.filter(k => typeof st.site[k] === 'number').map(k => [k, st.site[k]]));

const ROLE_AR = { border: 'حد زهري على واجهة الطريق', shade: 'أشجار ظل وتراث خلف الحد الزهري', windbreak: 'مصد رواد أعلى الريح', transition: 'حزام انتقالي لتثبيت الرمل', core: 'لب محمي (أشجار)' };
function rolesFor(nRows) { return Array.from({ length: nRows }, (_, k) => nRows === 1 ? 'transition' : nRows === 2 ? (k === 0 ? 'windbreak' : 'core') : nRows === 3 ? ['windbreak', 'transition', 'core'][k] : (k < 2 ? 'windbreak' : k === 2 ? 'transition' : 'core')); }
function upwindSet(env) {   // Upwind: smallest projection on the sand-transport direction (35% of sites)
  const T = (grid.wind && grid.wind.T) || { x: 0.41, y: -0.91 };
  const pr = env.sites.map(st => { const r = Math.floor(st.cell / grid.cols), c = st.cell % grid.cols; return [st.idx, c * T.x + (-r) * T.y]; }).sort((a, b) => a[1] - b[1]);
  return new Set(pr.slice(0, Math.max(1, Math.round(pr.length * 0.35))).map(x => x[0]));
}
// [sandbox testrimth] Date palms are restricted: never planted on exposed dunes. Allowed only in beautification corridors, near roads/settlements (60 m) with local drift < 0.25,
// or in a protected interdune (post-protection drift < 0.15) at the edge of an oasis (a farm within ~300 m). Otherwise: native species (Arta, Rimth, Ghaf, Samr).
const PALM_ROAD_M = 60, PALM_ROAD_DRIFT = 0.25, PALM_OASIS_DRIFT = 0.15, PALM_OASIS_CELLS = 3;
function palmOk(st) {
  if (st._palm != null) return st._palm;
  if (process.env.TR_PALM_ANY === '1') return st._palm = true;   // Testing only
  const c = st.cell, dr = st.site.drift * (1 - (st.extShelter || 0)), R = Math.floor(c / grid.cols), Q = c % grid.cols; let farm = false, built = false;
  for (let i = -PALM_OASIS_CELLS; i <= PALM_OASIS_CELLS; i++) for (let j = -PALM_OASIS_CELLS; j <= PALM_OASIS_CELLS; j++) { const r = R + i, q = Q + j; if (r < 0 || q < 0 || r >= grid.rows || q >= grid.cols) continue; const k = r * grid.cols + q; if (grid.farm[k]) farm = true; if (grid.bld[k] && Math.abs(i) <= 1 && Math.abs(j) <= 1) built = true; }
  const road = grid.distRoad[c] <= PALM_ROAD_M || built;
  return st._palm = !!(st.aes || (road && dr < PALM_ROAD_DRIFT) || (st.k === 0 && farm && dr < PALM_OASIS_DRIFT));
}
const WBK_ON = process.env.TR_WINDBREAK !== '0', WBK_ROAD_M = 600;   // [sandbox testrimth] windbreaks on the windward row of road-protection corridors
function applyConfig(env, cfg) {
  const up = env._up || (env._up = upwindSet(env)), mix = cfg.mix, pio = mix.filter(k => PIONEER.has(k)), tre = mix.filter(k => TREE.has(k));
  for (const st of env.sites) {
    let set = mix; const role = st.role || (up.has(st.idx) ? 'windbreak' : 'core');
    if (st.aes) { const f = st.tier === 'front' ? mix.filter(k => ORN.has(k)) : mix.filter(k => !ORN.has(k) && (!cfg.mixed || COR_SHADE.includes(k))); set = f.length ? f : cfg.mixed ? (st.tier === 'front' ? [cfg.orn] : ['ghaf']) : mix; }   // Beautification: the road-facing front takes flowering shrubs, the back takes shade trees
    else if (cfg.layout === 'rows') set = role === 'windbreak' ? (pio.length ? pio : mix) : role === 'core' ? (tre.length ? tre : mix) : mix;
    if (cfg.mixed && !st.aes) { const f = set.filter(k => !ORN.has(k)); set = f.length ? f : ['arta']; }   // No flowering shrubs in protection segments
    st.wbk = WBK_ON && !st.aes && role === 'windbreak' && (st.seg === 'protect' || (st.seg == null && st.site.drift * (1 - (st.extShelter || 0)) >= 0.7 * E.STAB_T && grid.distRoad[st.cell] <= WBK_ROAD_M));   // windward outer row of a road-protection corridor
    if (st.wbk) { const pw = set.filter(k => PIONEER.has(k)); if (pw.length) set = pw.includes('arta') ? ['arta'] : pw; }   // windbreak row: pioneers from the winning mix, arta first when the mix has it
    if (!palmOk(st) && set.includes('nakhl')) { const f = set.filter(k => k !== 'nakhl'); set = f.length ? f : ['arta']; }
    st.allow = set.map(k => SPI[k]); st.spMul = cfg.spacing; const pr = cfg.prep || null; st.forceFence = cfg.amend === 'fence' || pr === 'fence' || pr === 'hybrid'; st.noFence = pr === 'direct' || pr === 'spray'; if (st.crestFence) { st.forceFence = true; st.noFence = false; } st.spray = pr === 'spray' || pr === 'hybrid'; st._up = up.has(st.idx); if (cfg.mixed && st.aes) { st.forceFence = false; st.noFence = true; st.spray = false; }   // Palm-frond fence is mandatory on sharp crests; flowering segments get no windbreaks and no spray
    if (st.lean) { st.spMul = st.lean.mul; st.wbk = !!st.lean.fence; if (st.wbk) { const pw = mix.filter(k => PIONEER.has(k)); st.allow = (pw.includes('arta') ? ['arta'] : pw.length ? pw : mix).map(k => SPI[k]); } else if (!st.crestFence) { st.noFence = true; st.forceFence = false; } if (st.lean.sp && SPI[st.lean.sp] != null) st.allow = [SPI[st.lean.sp]]; }   // lean belts: own spacing and fence
    if (st._base == null) st._base = { treated: st.treated, siteCost: st.siteCost };
    st.treated = cfg.amend === 'soil' ? 1 : st._base.treated; st.siteCost = st._base.siteCost + (cfg.amend === 'soil' && !st._base.treated ? 3000 : 0);
    if (!st._soil) st._soil = Object.fromEntries(SOIL_KEYS.filter(k => typeof st.site[k] === 'number').map(k => [k, st.site[k]]));
  }
  if (env.solo) env.solo.forEach(e => applyConfig(e, cfg));
}
let r_plots = null;
// Finished runs are kept per thread. A run depends only on its plots, the plan applied to them, the scenario and the number of days,
// so the same question is never simulated twice (screening, verification and repeat studies share them). The key holds all of those inputs.
const RUNS = new Map(); let RUNS_W = 0; const RUNS_MAX = 12000, MEMO = { hit: 0, miss: 0 };   // limit counted in plots
const memoOn = process.env.TR_RUN_MEMO !== '0';
const siteKey = env => env._ck || (env._ck = JSON.stringify(env.sites.map(st => [st.cell, st.aes, st.subline, st.pit, st.extShelter, st.areaFrac, st.site.gwAvail, st._soil])));
function runM(env, sc, days) {
  if (env.solo) return soloRun(env, sc, days); if (!memoOn || env._pulse) return pack(run(env, sc, days));
  const k = siteKey(env) + '|' + JSON.stringify(env.sites.map(st => [st.allow, st.spMul, st.wbk, st.forceFence, st.noFence, st.spray, st.treated, st.siteCost])) + '|' + JSON.stringify([sc.window, sc.seed, sc.gwecMul, sc.gwdMul, sc.ecMul, sc.stress, !!sc.trackWater, days]);
  let r = RUNS.get(k); if (r) { MEMO.hit++; RUNS.delete(k); RUNS.set(k, r); } else { MEMO.miss++; r = pack(run(env, sc, days)); RUNS.set(k, r); RUNS_W += env.sites.length; r._w = env.sites.length;
    for (const [q, v] of RUNS) { if (RUNS_W <= RUNS_MAX) break; RUNS.delete(q); RUNS_W -= v._w; } }
  return Object.assign({}, r, { _days: days });
}
// Cooperative cancel: the server writes the id of the operation to stop. It is checked only between runs, so no run is ever cut in half and results are unaffected
const CANCEL = (d => d && d.cancel ? new Int32Array(d.cancel) : null)(require('worker_threads').workerData);   // [0] id to cancel, [1] id now running
const stopIfCancelled = () => { if (CANCEL && Atomics.load(CANCEL, 1) && Atomics.load(CANCEL, 0) === Atomics.load(CANCEL, 1)) throw new Error('cancelled'); };
function run(env, sc, days) {
  stopIfCancelled(); if (env.solo) return soloRun(env, sc, days);
  for (const st of env.sites) { const s = st._soil; if ('gwec' in s) st.site.gwec = s.gwec * sc.gwecMul; if ('gwec0' in s) st.site.gwec0 = s.gwec0 * sc.gwecMul; if ('gwd' in s) st.site.gwd = s.gwd * sc.gwdMul; if ('gwd0' in s) st.site.gwd0 = s.gwd0 * sc.gwdMul; if ('ec0' in s) st.site.ec0 = s.ec0 * sc.ecMul; }
  const g = Genome.fromJSON(B.hof); g._net = null; const go = {};
  const pol = (x, ctx) => { const o = g.activate(x); if (ctx && ctx.mode === 1 && ctx.st) { const k = ctx.st.idx; if (!(k in go) || o[0] > go[k]) go[k] = o[0]; } return o; };
  const R = env.start(pol, { days, window: sc.window, seed: sc.seed, strategy: strat() });
  while (R.d < R.days) { if (sc.stress && R.d === sc.stress.day) R.force = { type: sc.stress.type, mag: sc.stress.mag }; env.day(R); if (R.d % 365 === 0) (R._stY = R._stY || []).push(R.plots.filter(t => t.n > 0).map(t => [t.st.idx, +E.stabOf(t).toFixed(3)])); if (sc.trackWater) { const yi = Math.min(4, Math.floor((R.d - 1) / 365)); for (const t of R.plots) if (t.n > 0) { const v = ((t.irr || 0) + (t.deep || 0)) * t.n / 1000; t._w = (t._w || 0) + v; (t._wy = t._wy || [0, 0, 0, 0, 0])[yi] += v; } } }
  r_plots = R.plots.map(t => ({ idx: t.st.idx, key: t.S.key, n0: t.n0, spacing: t.spacing, w: t._w || 0, wy: t._wy || null, day: t.plantedDay }));
  const r = env.finish(R); r._plots = r_plots; r._days = days; r._stY = R._stY || [];
  for (const st of env.sites) Object.assign(st.site, st._soil);
  r._go = go; return r;
}
const mean = (a, f) => a.reduce((s, x) => s + f(x), 0) / Math.max(1, a.length);
function summarize(rs, nS) {
  return { n: rs.length, fitness: r3(mean(rs, r => r.fitness)), survival_pct: r1(100 * mean(rs, r => r.surv)), worst_survival_pct: r1(100 * Math.min(...rs.map(r => r.surv))),
    p10_survival_pct: r1(100 * rs.map(r => r.surv).sort((a, b) => a - b)[Math.floor(rs.length * 0.1)]),
    water_m3: Math.round(mean(rs, r => r.water)), cost_aed: Math.round(mean(rs, r => r.costs)), water_m3_per_site: Math.round(mean(rs, r => r.water) / nS), cost_aed_per_site: Math.round(mean(rs, r => r.costs) / nS),
    dunes_stab_pct: r1(100 * mean(rs, r => r.dunesStab || 0)), drift_red_pct: r1(100 * mean(rs, r => r.driftRed || 0)), valid_pct: r1(100 * mean(rs, r => r.valid ? 1 : 0)),
    stressed: rs.filter(r => r._stress).length,
    perf: r3(mean(rs, r => perfRun(r, nS))), coverage_pct: r1(100 * mean(rs, r => (r.plantedSites || 0) / Math.max(1, nS))) };
}
// [sandbox testrimth] Moderate water and cost rationing: performance first (engine fitness without the water/cost efficiency term, times the planted-plot fraction),
// then among candidates within 3% of the best performance, prefer the lowest water and cost. No hard cap blocks or defers a plot.
const EFF_TOL = 0.03;
function perfRun(r, nS) { const share = (r.plantedSites || 0) / Math.max(1, nS); return (r.valid && r.wue > 0 ? r.fitness / r.wue : Math.min(0, r.fitness)) * (0.5 + 0.5 * share); }
function pickEff(list, mOf) {
  if (list.length < 2) return list.slice();
  const M = list.map(mOf), best = Math.max(...M.map(m => m.perf)), wm = Math.max(1, ...M.map(m => m.water || 0)), cm = Math.max(1, ...M.map(m => m.cost || 0));
  const K = list.map((x, i) => ({ x, band: best > 0 ? M[i].perf >= best * (1 - EFF_TOL) : M[i].perf === best, p: M[i].perf, e: (M[i].water || 0) / wm + (M[i].cost || 0) / cm }));
  K.sort((a, b) => (b.band - a.band) || (a.band ? a.e - b.e || b.p - a.p : b.p - a.p));
  return K.map(k => k.x);
}
const gpuPerf = (surv, cov, stb) => surv * (0.3 + 0.7 * Math.min(1, Math.max(0, 2 * cov))) * (0.4 + 1.6 * stb);

// -- Geometry: zone -> points -> cells, with strict clipping to the Liwa boundary --
const M_LAT = 111320, LAT_MIN = grid.lat1 - grid.rows * grid.dlat, LON_MAX = grid.lon0 + grid.cols * grid.dlon;
const clampLL = ([la, lo]) => [Math.min(grid.lat1, Math.max(LAT_MIN, la)), Math.min(LON_MAX, Math.max(grid.lon0, lo))];
const cellAt = (lat, lon) => { const r = Math.floor((grid.lat1 - lat) / grid.dlat), c = Math.floor((lon - grid.lon0) / grid.dlon); return r < 0 || c < 0 || r >= grid.rows || c >= grid.cols ? -1 : r * grid.cols + c; };
const llOf = i => { const r = Math.floor(i / grid.cols), c = i % grid.cols; return [+(grid.lat1 - (r + .5) * grid.dlat).toFixed(6), +(grid.lon0 + (c + .5) * grid.dlon).toFixed(6)]; };
function inPoly(x, y, P) { let ins = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, yi] = P[i], [xj, yj] = P[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) ins = !ins; } return ins; }
const BAD = new Set([CLS.farm, CLS.urban].filter(v => v != null));
const MAX_PTS = 30;
// [sandbox testrimth] Large polygons (> 100 ha): fast adaptive verification, 12 representative plots and fewer scenarios, while the final ranking still uses the full engine
const LARGE_M2 = 1e6, LARGE_PTS = 10, LARGE_BUDGET = { verify: 24, rank: 12, prepN: 8, forecast: 8 };
// Multi-corridor road networks with a GPU stage 2: finalists are ranked on the RTX worker only; the server verifies the single winner on 16 stratified scenarios
const ZONE_BUDGET = { verify: +(process.env.TR_ZONE_VERIFY || 24), prepN: +(process.env.TR_ZONE_PREP || 6), forecast: +(process.env.TR_ZONE_FORECAST || 8) };   // single-zone fast path: only the GPU stage-2 winner is verified on the server
const MULTI_BUDGET = { verify: +(process.env.TR_MULTI_VERIFY || 16), prepN: +(process.env.TR_MULTI_PREP || 4), forecast: +(process.env.TR_MULTI_FORECAST || 8), screen: +(process.env.TR_MULTI_SCREEN || 4) };   // screen: GPU finalists checked on the full engine before the single winner is verified
// -- Existing tree canopy from satellite (Sentinel-2 NDVI, median of 3 scenes, plus ESA WorldCover 2021, 10 m resolution) --
const CANOPY = (() => { try { const dir = path.join(__dirname, 'data', 'canopy'), m = JSON.parse(fs.readFileSync(path.join(dir, 'canopy_meta.json'), 'utf8'));
  return Object.assign(m, { mask: fs.readFileSync(path.join(dir, 'canopy10m.u8')), ndvi: fs.readFileSync(path.join(dir, 'ndvi10m.u8')) }); } catch { return null; } })();
const CAN_ROOT_BUFFER_M = 15, CAN_MAX_FRAC = 0.02, CAN_FETCH_M = 200, CAN_SHELTER_MAX = 0.6, CAN_GW_R = 150, CAN_GW_K = 0.5, CAN_TREE_M2 = 64;
// Trees of the zone being studied. Set by geoFor and zonePoints from the block cache, so the result depends on the zone only
let TR = null; const TRC = new Map(), TREE_PROTECT = 0.3, TREE_FULL = 0.25;
function useTrees(z) { if (!z || !z.trees || z.parts) { TR = null; return; } const { lean, ...q } = z, k = JSON.stringify(q); if (!TRC.has(k)) { if (TRC.size > 4) TRC.clear(); const T = (grid.wind && grid.wind.T) || { x: 0.41, y: -0.91 }, n = Math.hypot(T.x, T.y); TRC.set(k, TREES.index(z, T.x / n, T.y / n)); } TR = TRC.get(k); }
// Why a new plot is not needed or not possible beside existing trees: protected from the wind, or already occupied by crowns
function treeBlock(la, lo, drift) { if (!TR) return null; const s = TR.shelter(la, lo), o = TR.occupied(la, lo); if (s >= TREE_PROTECT || (s > 0.05 && drift >= E.STAB_T && drift * (1 - s) < E.STAB_T)) return { why: 'protected', s, o }; if (o.share >= TREE_FULL) return { why: 'occupied', s, o }; return null; }
const treeReason = x => x.why === 'protected' ? `محمي بأشجار قائمة أعلى الريح (خفض الرمل ${Math.round(100 * x.s)}٪) — لا حاجة لزراعة جديدة هنا` : `مشغول بأشجار قائمة (${x.o.n} شجرة داخل القطعة)`;
const canAt = (la, lo) => { if (!CANOPY) return 0; const r = Math.floor((CANOPY.lat1 - la) / CANOPY.dlat), c = Math.floor((lo - CANOPY.lon0) / CANOPY.dlon); return r < 0 || c < 0 || r >= CANOPY.rows || c >= CANOPY.cols ? 0 : CANOPY.mask[r * CANOPY.cols + c]; };
// Canopy fraction in a square around a point (half side h metres), 10 m step
function canFrac(la, lo, h) { const kx = M_LAT * Math.cos(la * Math.PI / 180); let n = 0, k = 0; for (let y = -h; y <= h; y += 10) for (let x = -h; x <= h; x += 10) { n++; k += canAt(la + y / M_LAT, lo + x / kx); } return n ? k / n : 0; }
function canDisk(la, lo, R) { const kx = M_LAT * Math.cos(la * Math.PI / 180); let n = 0, k = 0; for (let y = -R; y <= R; y += 10) for (let x = -R; x <= R; x += 10) if (x * x + y * y <= R * R) { n++; k += canAt(la + y / M_LAT, lo + x / kx); } return n ? k / n : 0; }
// Protection from existing upwind trees: samples 200 m against the sand-transport direction, weighted by decreasing distance
function canUpwind(la, lo, tx, ty) { const kx = M_LAT * Math.cos(la * Math.PI / 180); let sw = 0, sk = 0;
  for (let d = 30; d <= CAN_FETCH_M; d += 10) for (const l of [-20, 0, 20]) { const x = -tx * d - ty * l, y = -ty * d + tx * l, w = 1 - d / (CAN_FETCH_M + 20); sw += w; sk += w * canAt(la + y / M_LAT, lo + x / kx); }
  const f = sw ? sk / sw : 0, ts = TR ? TR.shelter(la, lo) : 0; return { frac: f, tree: ts, shelter: Math.max(ts, Math.min(CAN_SHELTER_MAX, CAN_SHELTER_MAX * f / 0.5)) }; }   // the stronger of the cover-area estimate and the per-tree wake

// Effective soil salinity at the front (sabkha is treated with raised beds, x 0.45 as in the engine); roses tolerate 7 dS/m so they are never planted on soil above 5
const COR_FRONT_EC = 5, soilEc = c => grid.ec0[c] * (grid.sabkha[c] ? 0.45 : 1);
// -- Dune crests and windward slopes from the 30 m elevation model (Copernicus GLO-30), for large polygons --
const DEM30 = (() => { try { const d = path.join(__dirname, 'data', 'dem'), m = JSON.parse(fs.readFileSync(path.join(d, 'cop30_sector.json'), 'utf8')), b = fs.readFileSync(path.join(d, 'cop30_sector.f32'));
  return Object.assign(m, { z: new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)) }); } catch { return null; } })();
const RIDGE = { RC: 90, SLOPE_MIN: 2, TPI_CREST: 2.5, TPI_HALF: 5, STEEP: 8, MAX_BELTS: 300, MIN_FEAT: 20, TARGET_PCT: 80 };
const KIND_AR = { crest: 'عرف كثيب', windward: 'سفح مواجه للريح' };
function ridgeBelts(inside, toXY, bb, tx, ty) {
  const D = DEM30, Z = D.z, dx = D.dlon * M_LAT * Math.cos(23.13 * Math.PI / 180), dy = D.dlat * M_LAT, h = RIDGE.TPI_HALF;
  const r0 = Math.max(1, Math.floor((D.lat1 - bb[1]) / D.dlat) - h), r1_ = Math.min(D.rows - 2, Math.ceil((D.lat1 - bb[0]) / D.dlat) + h), c0 = Math.max(1, Math.floor((bb[2] - D.lon0) / D.dlon) - h), c1 = Math.min(D.cols - 2, Math.ceil((bb[3] - D.lon0) / D.dlon) + h);
  const Wd = c1 - c0 + 1, Hd = r1_ - r0 + 1, S = new Float64Array((Wd + 1) * (Hd + 1));
  for (let y = 0; y < Hd; y++) for (let x = 0; x < Wd; x++) S[(y + 1) * (Wd + 1) + x + 1] = Z[(r0 + y) * D.cols + c0 + x] + S[y * (Wd + 1) + x + 1] + S[(y + 1) * (Wd + 1) + x] - S[y * (Wd + 1) + x];
  const box = (y, x) => { const ya = Math.max(0, y - h), yb = Math.min(Hd - 1, y + h), xa = Math.max(0, x - h), xb = Math.min(Wd - 1, x + h); return (S[(yb + 1) * (Wd + 1) + xb + 1] - S[ya * (Wd + 1) + xb + 1] - S[(yb + 1) * (Wd + 1) + xa] + S[ya * (Wd + 1) + xa]) / ((yb - ya + 1) * (xb - xa + 1)); };
  const F = []; let inCells = 0;
  for (let y = 0; y < Hd; y++) for (let x = 0; x < Wd; x++) { const r = r0 + y, c = c0 + x, la = D.lat1 - (r + 0.5) * D.dlat, lo = D.lon0 + (c + 0.5) * D.dlon, [X, Y] = toXY(la, lo); if (!inside(X, Y)) continue; inCells++;
    const cell = cellAt(la, lo); if (cell < 0 || !grid.mask[cell] || BAD.has(grid.cls[cell]) || grid.drift[cell] < E.STAB_T || canAt(la, lo)) continue;
    const i = r * D.cols + c, gx = (Z[i + 1] - Z[i - 1]) / (2 * dx), gy = (Z[i - D.cols] - Z[i + D.cols]) / (2 * dy), sl = Math.atan(Math.hypot(gx, gy)) * 180 / Math.PI, tpi = Z[i] - box(y, x);
    const cr = tpi >= RIDGE.TPI_CREST, ww = !cr && sl >= RIDGE.SLOPE_MIN && gx * tx + gy * ty > 0; if (!cr && !ww) continue;
    F.push({ la, lo, X, Y, cell, kind: cr ? 'crest' : 'windward', sl, tpi, drift: grid.drift[cell] }); }
  if (F.length < RIDGE.MIN_FEAT) return null;
  const RC = RIDGE.RC, HB = new Map(), hk = (a, b) => a + ':' + b, belts = [];
  const near = (X, Y) => { const a = Math.floor(X / RC), b = Math.floor(Y / RC); for (let i = a - 1; i <= a + 1; i++) for (let j = b - 1; j <= b + 1; j++) for (const q of HB.get(hk(i, j)) || []) if ((q.X - X) ** 2 + (q.Y - Y) ** 2 <= RC * RC) return true; return false; };
  const order = F.map((f, i) => i).sort((a, b) => (F[b].kind === 'crest') - (F[a].kind === 'crest') || F[b].tpi - F[a].tpi || F[b].sl - F[a].sl);
  for (const i of order) { const f = F[i]; if (near(f.X, f.Y)) continue; const la6 = +f.la.toFixed(6), lo6 = +f.lo.toFixed(6); if (!OSM.clearance(la6, lo6).ok || canFrac(la6, lo6, 25 + CAN_ROOT_BUFFER_M) > CAN_MAX_FRAC) continue;   // Same existing-canopy safety band as the verification gate, checked at the rounded position stored in the receipt: rounding can move a 10 m sample into the next canopy cell
    const b = { id: belts.length, lat: +f.la.toFixed(6), lon: +f.lo.toFixed(6), X: f.X, Y: f.Y, cell: f.cell, kind: f.kind, slope_deg: r1(f.sl), tpi_m: r1(f.tpi), drift: r3(f.drift), steep: f.kind === 'crest' && f.sl >= RIDGE.STEEP };
    belts.push(b); const k = hk(Math.floor(f.X / RC), Math.floor(f.Y / RC)); (HB.get(k) || HB.set(k, []).get(k)).push(b); if (belts.length >= RIDGE.MAX_BELTS) break; }
  // gaps only: belts already protected or occupied by existing trees are left out and not replaced
  const treed = []; if (TR) { const keep = []; for (const b of belts) { const x = treeBlock(b.lat, b.lon, b.drift); if (x) { treed.push(Object.assign({ lat: b.lat, lon: b.lon, cell: b.cell }, x)); continue; } b.eff = r3(b.drift * (1 - canUpwind(b.lat, b.lon, tx, ty).shelter)); keep.push(b); } belts.length = 0; keep.forEach((b, i) => { b.id = i; belts.push(b); }); if (!belts.length) return null; }
  // Representation strata: landmark type x steep slope x drift band x terrain class; each stratum is represented by one or more plots simulated by the engine
  const band = d => d < 0.4 ? 0 : d < 0.6 ? 1 : 2, skey = b => b.kind + (b.steep ? '+steep' : '') + '|' + band(b.drift) + '|' + grid.cls[b.cell], G = new Map();
  for (const b of belts) { const k = skey(b); (G.get(k) || G.set(k, []).get(k)).push(b); }
  let groups = [...G.entries()].map(([k, m]) => ({ k, m })).sort((a, b) => b.m.length - a.m.length); const K = LARGE_PTS;
  if (groups.length > K) { const keep = groups.slice(0, K), rest = groups.slice(K);
    for (const g of rest) { const kind = g.k.split('|')[0], bd = +g.k.split('|')[1]; const tgt = keep.slice().sort((a, b) => ((a.k.split('|')[0] !== kind) - (b.k.split('|')[0] !== kind)) || (Math.abs(+a.k.split('|')[1] - bd) - Math.abs(+b.k.split('|')[1] - bd)))[0]; tgt.m.push(...g.m); }
    groups = keep; }
  const extra = Math.max(0, K - groups.length), tot = belts.length, reps = [];
  groups.forEach(g => { g.n = 1 + Math.floor(extra * g.m.length / tot); });
  for (const g of groups) { const md = g.m.map(b => b.drift).sort((a, b) => a - b)[Math.floor(g.m.length / 2)], srt = g.m.slice().sort((a, b) => Math.abs(a.drift - md) - Math.abs(b.drift - md) || b.slope_deg - a.slope_deg);
    const pick = [srt[0]]; for (let q = 1; q < g.n && q < g.m.length; q++) { let best = null, bd = -1; for (const b of g.m) { if (pick.includes(b)) continue; const d = Math.min(...pick.map(p => (p.X - b.X) ** 2 + (p.Y - b.Y) ** 2)); if (d > bd) { bd = d; best = b; } } if (best) pick.push(best); }
    g.reps = pick; reps.push(...pick); for (const b of g.m) { b.group = g.k; b.rep = pick.reduce((a, p) => (p.X - b.X) ** 2 + (p.Y - b.Y) ** 2 < (a.X - b.X) ** 2 + (a.Y - b.Y) ** 2 ? p : a, pick[0]).id; } }
  let cov = 0; for (const f of F) if (near(f.X, f.Y)) cov++;
  return { belts, reps, treed, F: F.map(f => [f.X, f.Y, f.kind === 'crest' ? 1 : 0]), stats: { dem_cells_inside: inCells, active_feature_cells: F.length, crest_cells: F.filter(f => f.kind === 'crest').length, windward_cells: F.filter(f => f.kind === 'windward').length,
    feature_area_ha: r1(F.length * dx * dy / 1e4), belts: belts.length, steep_crest_belts: belts.filter(b => b.steep).length, strata: groups.length, representatives: reps.length, potential_coverage_pct: r1(100 * cov / F.length), cover_radius_m: RC } };
}
const ZBC = new Map();   // per zone: row spacing, ridge belts and existing-cover counts (none of them depends on the spacing or fences chosen later)
function zoneBase(z0) { const k = JSON.stringify(Object.assign({}, z0, { lean: undefined })); let b = ZBC.get(k); if (!b) { if (ZBC.size >= 5) ZBC.delete(ZBC.keys().next().value); ZBC.set(k, b = {}); } return b; }
function zonePoints(z0) {
  useTrees(z0); if (Array.isArray(z0.parts) && z0.parts.length) return zonePointsMulti(z0);
  const z = Object.assign({}, z0); if (z.center) z.center = clampLL(z.center); if (z.polygon) z.polygon = z.polygon.map(clampLL);
  const lat0 = z.shape === 'polygon' ? z.polygon.reduce((a, p) => a + p[0], 0) / z.polygon.length : z.center[0];
  const lon0 = z.shape === 'polygon' ? z.polygon.reduce((a, p) => a + p[1], 0) / z.polygon.length : z.center[1];
  const kx = M_LAT * Math.cos(lat0 * Math.PI / 180), toXY = (la, lo) => [(lo - lon0) * kx, (la - lat0) * M_LAT], toLL = (x, y) => [lat0 + y / M_LAT, lon0 + x / kx];
  const ZB = zoneBase(z0);
  let inside, ext, area;
  if (z.shape === 'circle' || z.shape === 'hex') {
    const R = Math.max(150, Math.min(9000, +z.radius_m || 0)); ext = R;
    if (z.shape === 'circle') { inside = (x, y) => x * x + y * y <= R * R; area = Math.PI * R * R; }
    else { const H = []; for (let k = 0; k < 6; k++) H.push([R * Math.cos(k * Math.PI / 3), R * Math.sin(k * Math.PI / 3)]); inside = (x, y) => inPoly(x, y, H); area = 2.598 * R * R; }
  } else if (z.shape === 'square') { const h = Math.max(150, Math.min(9000, +z.half_m || 0)); ext = h; inside = (x, y) => Math.abs(x) <= h && Math.abs(y) <= h; area = 4 * h * h; }
  else if (z.shape === 'polygon') {
    const P = z.polygon.slice(0, 60).map(p => toXY(p[0], p[1])); if (P.length < 3) throw new Error('polygon needs 3+ points');
    inside = (x, y) => inPoly(x, y, P); ext = Math.max(...P.map(p => Math.max(Math.abs(p[0]), Math.abs(p[1])))); area = Math.abs(P.reduce((a, p, i) => { const q = P[(i + 1) % P.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
  } else throw new Error('bad shape');
  // Rows perpendicular to the sand-transport direction: u runs downwind (from upwind to downwind), v runs along the row
  const T = (grid.wind && grid.wind.T) || { x: 0.41, y: -0.91 }, tn = Math.hypot(T.x, T.y), tx = T.x / tn, ty = T.y / tn;
  const toUV = (x, y) => [x * tx + y * ty, -x * ty + y * tx], fromUV = (u, v) => [u * tx - v * ty, u * ty + v * tx];
  const stagger = z.shape !== 'square';
  const MAXP = area > LARGE_M2 && !z0.corridor ? LARGE_PTS : MAX_PTS;
  let sp = Math.max(+z.spacing_m || 0, CANOPY ? Math.sqrt(area / MAXP) * 0.5 : Math.sqrt(area / MAXP), 100), pts = [];
  if (z0.lean && ZB.sp) sp = ZB.sp; else for (let t = 0; t < 60; t++) { pts = [];
    for (let j = -Math.ceil(ext / sp) - 1; j <= Math.ceil(ext / sp) + 1; j++) for (let i = -Math.ceil(ext / sp) - 1; i <= Math.ceil(ext / sp) + 1; i++) {
      const u = j * sp, v = i * sp + (stagger && j % 2 ? sp / 2 : 0), [x, y] = fromUV(u, v); if (inside(x, y)) pts.push({ j, u, v, ll: toLL(x, y) }); }
    // Count only open-sand points (not farm/settlement in the grid and not existing canopy) so rows concentrate in open corridors
    const open = pts.filter(p => { const c = cellAt(p.ll[0], p.ll[1]); if (c < 0 || !grid.mask[c] || BAD.has(grid.cls[c])) return false; const [cl, cn] = llOf(c); return canFrac(cl, cn, 25 + CAN_ROOT_BUFFER_M) <= CAN_MAX_FRAC; });
    if (open.length <= MAXP || sp > 3000) break; sp *= 1.08; }
  // Small polygons (up to 10 ha): samples every 20 m and one plot per engine cell (100 m) covered by the polygon, centred on the part inside the polygon
  const COR = z0.corridor || null, fine = area <= 100000 || !!COR, EXC = { building: 0, road: 0, junction: 0, bend: 0, farm: 0, canopy: 0 };
  if (fine) { const step = COR ? 10 : 20, cells = new Map();
    for (let y = -ext; y <= ext + 1e-6; y += step) for (let x = -ext; x <= ext + 1e-6; x += step) { if (!inside(x, y)) continue; const ll = toLL(x, y), c = cellAt(ll[0], ll[1]); if (c < 0) continue; const cl0 = OSM.clearance(ll[0], ll[1]); if (!cl0.ok) { EXC[cl0.why]++; continue; }
      let key = c, tier = null; if (COR) { if (canFrac(ll[0], ll[1], 10) > 0) { EXC.canopy++; continue; }   // a corridor sample with existing canopy inside its root buffer is skipped (the rest of the street is still planted)
 const sd = OSM.sideOf(ll[0], ll[1], COR.ri); if (sd.d > COR.outer_m + 3) continue; tier = sd.d <= COR.front_m && soilEc(c) <= COR_FRONT_EC ? 'front' : 'back'; if (sd.d <= COR.front_m && tier === 'back') EXC.saline_front = (EXC.saline_front || 0) + 1; key = c + ':' + tier + ':' + sd.side; if (z0.protect) { tier = null; key = c; } }   // Beautification corridor: front/back on each side
      const g = cells.get(key) || { c, tier, n: 0, x: 0, y: 0 }; g.n++; g.x += x; g.y += y; cells.set(key, g); }
    if (!cells.size) { const ll = toLL(0, 0), c = cellAt(ll[0], ll[1]); if (c >= 0) cells.set(c, { c, n: 1, x: 0, y: 0 }); }
    let Gc = [...cells.values()]; const big = Gc.filter(g => g.n * step * step >= 750); Gc = big.length ? big : Gc.sort((a, b) => b.n - a.n).slice(0, 1);
    sp = 60; pts = Gc.map(g => { const x = g.x / g.n, y = g.y / g.n, [u, v] = toUV(x, y); return { j: Math.round(u / sp), u, v, ll: toLL(x, y), fine: true, area_m2: g.n * step * step, tier: g.tier }; }); }
  let BELTS = null;
  if (!fine && area > LARGE_M2 && DEM30) { const PL = z.shape === 'polygon' ? z.polygon : (() => { const q = []; for (let a = 0; a < 64; a++) { const [x, y] = [ext * Math.cos(a * Math.PI / 32), ext * Math.sin(a * Math.PI / 32)]; q.push(toLL(x, y)); } return q; })();
    const bb = [Math.min(...PL.map(p => p[0])), Math.max(...PL.map(p => p[0])), Math.min(...PL.map(p => p[1])), Math.max(...PL.map(p => p[1]))];
    if (ZB.belts === undefined) { ZB.sp = sp; ZB.belts = ridgeBelts(inside, toXY, bb, tx, ty); } BELTS = ZB.belts && structuredClone(ZB.belts);
    if (BELTS && z0.lean) { const by = new Map(BELTS.belts.map(b => [b.id, b])); BELTS.reps = z0.lean.map(l => by.get(l.id)); for (const l of z0.lean) for (const id of l.m) by.get(id).rep = l.id; }
    if (BELTS) pts = BELTS.reps.map(b => { const [u, v] = toUV(b.X, b.Y); return { j: Math.round(u / sp), u, v, ll: [b.lat, b.lon], beltId: b.id, crestFence: b.steep }; }); }
  const seen = new Set(), sites = [], rejected = [], rowsJ = [...new Set(pts.map(p => p.j))].sort((a, b) => a - b);
  for (const pt of pts) {
    const [la, lo] = pt.ll, c = cellAt(la, lo); if (c < 0) { rejected.push({ lat: +la.toFixed(6), lon: +lo.toFixed(6), reason: 'خارج حدود ليوا (قطاع مزيرعة) — قُصّت' }); continue; }
    const sk = pt.tier ? c + ':' + pt.tier + ':' + Math.round(pt.v) : c; if (seen.has(sk)) continue; seen.add(sk); const [cl, cn] = pt.fine ? pt.ll.map(q => +q.toFixed(6)) : llOf(c);
    if (!grid.mask[c]) { rejected.push({ cell: c, lat: cl, lon: cn, reason: 'خارج قناع المحاكاة' }); continue; }
    if (BAD.has(grid.cls[c])) { rejected.push({ cell: c, lat: cl, lon: cn, reason: 'أرض غير قابلة للزراعة في النموذج: ' + grid.classes[grid.cls[c]] }); continue; }
    const canH = COR ? 10 : 25 + CAN_ROOT_BUFFER_M, cf = canFrac(cl, cn, canH);   // canopy window: 10 m round a corridor plot centre (its samples already passed the root-buffer check), half plot + root buffer (40 m) for standard plots; the verification gate reads the same window from the receipt, so a plot near existing canopy is skipped instead of failing the whole plan
    if (cf > CAN_MAX_FRAC) { rejected.push({ cell: c, lat: cl, lon: cn, reason: `غطاء شجري قائم داخل القطعة أو ضمن ${CAN_ROOT_BUFFER_M} م منها (${Math.round(cf * 100)}٪ من المربع حسب القمر الصناعي)`, canopy: true }); continue; }
    let clr = 1; if (!pt.fine) { const kq = M_LAT * Math.cos(cl * Math.PI / 180), wc = { building: 0, road: 0, junction: 0, bend: 0, farm: 0 }; let ok = 0;
      for (let dy = -20; dy <= 20; dy += 10) for (let dx = -20; dx <= 20; dx += 10) { const q = OSM.clearance(cl + dy / M_LAT, cn + dx / kq); if (q.ok) ok++; else wc[q.why]++; }
      clr = ok / 25; if (clr < 0.3) { const w = Object.entries(wc).sort((a, b) => b[1] - a[1])[0][0]; rejected.push({ cell: c, lat: cl, lon: cn, reason: w === 'building' ? `مباني ومنشآت: أغلب القطعة داخل نطاق أمان الجذور ${OSM.BLD_BUFFER_M} م حول المباني` : w === 'farm' ? 'مزرعة قائمة (OpenStreetMap): لا زراعة جديدة داخل المزارع' : w === 'road' ? `شوارع وطرق: أغلب القطعة داخل نطاق الأمان المروري ${OSM.ROAD_CLEAR_M} م من حافة الطريق` : 'شوارع وطرق: منطقة رؤية السائق عند تقاطع أو منعطف', infra: w }); continue; } }
    const tb = COR || pt.beltId != null ? null : treeBlock(cl, cn, grid.drift[c]); if (tb) { rejected.push({ cell: c, lat: cl, lon: cn, reason: treeReason(tb), tree: tb.why }); continue; }
    if (TR && !COR) clr *= 1 - TR.occupied(cl, cn).share;   // ground under existing crowns is not planted
    const up = canUpwind(cl, cn, tx, ty), bu = OSM.bldUpwind(cl, cn, tx, ty), gw = canDisk(cl, cn, CAN_GW_R), ext = 1 - (1 - up.shelter) * (1 - bu.shelter);
    sites.push({ can_h: canH, belt_id: pt.beltId != null ? pt.beltId : null, crest_fence: !!pt.crestFence, tier0: pt.tier || null, subline: !!(COR && COR.subline), cell: c, j: pt.j, v: pt.v, ll: pt.fine ? [cl, cn] : null, area_m2: pt.fine ? Math.round(pt.area_m2 * clr) : Math.round(2500 * clr), area_frac: pt.fine ? Math.min(1, pt.area_m2 / 2500) * clr : clr, clear_frac: +clr.toFixed(2), bld_shelter: +bu.shelter.toFixed(3), ext_shelter: +ext.toFixed(3), upwind_canopy: +up.frac.toFixed(3), gw_canopy: +gw.toFixed(3), gw_factor: +(1 - CAN_GW_K * gw).toFixed(3) });
  }
  // Rows are numbered from upwind, counting only rows that still contain valid plots
  // Zone mode: the engine drift index (Fryberger) after existing protection, plus the share of active dunes (crest/upper slope), decides stabilization or beautification
  const zD0 = sites.length ? sites.reduce((a, x) => a + grid.drift[x.cell] * (1 - (x.ext_shelter || 0)), 0) / sites.length : 0, dSh = sites.length ? sites.filter(x => grid.cls[x.cell] === CLS.crest || grid.cls[x.cell] === CLS.upFlank).length / sites.length : 0;
  const AESZ = z0.force_mode === 'aes' ? sites.length > 0 : z0.force_mode === 'protect' ? false : sites.length > 0 && zD0 < E.STAB_T && dSh < 0.3;
  const MODE = { mode: AESZ ? 'aesthetic' : 'stabilization', mode_ar: AESZ ? 'وضع التشجير التجميلي والبيئي' : 'وضع تثبيت الكثبان ومكافحة التصحر', zone_mean_drift: r3(zD0), active_sand_threshold: E.STAB_T,
    active_dune_share_pct: r1(100 * dSh), dune_share_max_pct: 30, drift_formula: 'مؤشر انجراف Fryberger في شبكة المحرك (وليس تدفق Bagnold)',
    rule: 'تجميل إذا كان متوسط الانجراف بعد الحماية القائمة أقل من عتبة الرمل النشط وحصة قطع القمم والسفوح العلوية أقل من 30٪؛ وإلا تثبيت كثبان',
    reason_ar: AESZ ? `متوسط انجراف المنطقة ${r3(zD0)} أقل من عتبة الرمل النشط ${E.STAB_T}، وقطع القمم والسفوح العلوية ${r1(100 * dSh)}٪ فقط` : (zD0 >= E.STAB_T ? `متوسط انجراف المنطقة ${r3(zD0)} فوق عتبة الرمل النشط ${E.STAB_T}` : `قطع القمم والسفوح العلوية ${r1(100 * dSh)}٪ (30٪ فأكثر كثبان متحركة)`) };
  if (COR) MODE.corridor = { front_soil_ec_max: COR_FRONT_EC, inner_m: COR.inner_m, front_m: COR.front_m, outer_m: COR.outer_m, length_m: COR.length_m, excluded_samples: Object.assign({}, EXC), shade_set: COR_SHADE,
    subline: COR.subline ? { ec_dS_m: E.ECW_SUB, network_ec_dS_m: 1.2, cost_mult: E.SUB_AED_MUL, note_ar: `خط تنقيط فرعي مخصص للحد الزهري بمياه منخفضة الملوحة ${E.ECW_SUB} dS/m (افتراض: محلاة/معالجة) بدل مياه الشبكة 1.2 dS/m، بكلفة ${E.SUB_AED_MUL} × سعر الماء، وميزانية تشغيل منفصلة` } : null };
  if (AESZ) for (const x of sites) { const [la, lo] = x.ll || llOf(x.cell), re = OSM.roadEdge(la, lo); x.road_edge_m = Number.isFinite(re.d) ? Math.round(re.d) : null; x.tier = x.tier0 || (re.d <= 60 ? 'front' : 'back'); x.aes = true; }
  // Soil type from the engine permeability field (not a lab test): loose dune sand / interdune sand / cohesive silt (sabkha)
  const TEX = c => grid.perc[c] <= 0.45 ? 'silty' : grid.perc[c] < 0.8 ? 'interdune_sand' : 'dune_sand';
  for (const x of sites) { x.texture = TEX(x.cell); x.pit = !!(x.aes && x.tier === 'front' && x.texture !== 'silty'); }
  const texN = {}; for (const x of sites) texN[x.texture] = (texN[x.texture] || 0) + 1;
  MODE.soil = { source_ar: 'مستنتج من حقل نفاذية التربة وسعتها المائية في شبكة المحرك، وليس من فحص مخبري', plots_by_texture: texN,
    texture_ar: { dune_sand: 'رمل كثبان سائب (أكثر من 90٪ رمل)', interdune_sand: 'رمل بين الكثبان (أكثر من 90٪ رمل، أقل تفككًا)', silty: 'تربة طميية متماسكة (سبخة)' },
    native_rule_ar: 'الأشجار والشجيرات المحلية تُزرع في تربة الموقع الأصلية دون خلط',
    pit_mix: { sand_pct: 60, loam_pct: 25, compost_pct: 15, awc_mult: E.PIT_AWC, aed_per_pit: E.PIT_AED, plots: sites.filter(x => x.pit).length,
      rule_ar: 'حفر الشجيرات المزهرة في الرمل: 60٪ رمل الموقع + 25٪ تربة طينية/طميية لحفظ الرطوبة + 15٪ سماد عضوي متحلل؛ وعلى التربة الطميية المتماسكة تُزرع مباشرة دون خلط' } };
  if (AESZ) {   // Flowering species choice: front soil salinity, irrigation water salinity, corridor wind exposure, road class
    const fr = sites.filter(x => x.tier === 'front'), base = fr.length ? fr : sites, ecF = base.reduce((a, x) => a + soilEc(x.cell), 0) / Math.max(1, base.length);
    const shel = sites.reduce((a, x) => a + (x.ext_shelter || 0), 0) / Math.max(1, sites.length), wEc = COR && COR.subline ? E.ECW_SUB : 1.2;
    const rc = COR ? OSM.roads[COR.ri].cls : (() => { const c = {}; for (const x of base) { const [la, lo] = x.ll || llOf(x.cell), r = OSM.roadEdge(la, lo); if (r.ri >= 0 && r.d <= 60) c[OSM.roads[r.ri].cls] = 1; } return Object.keys(c).join(','); })();
    const hw = /trunk|primary/.test(rc || ''), sheltered = shel >= 0.25 || zD0 < 0.05;
    const key = (wEc <= 1.5 && sheltered && ecF <= 3 && !hw && zD0 < 0.15) ? 'plumeria' : 'ward', S = SPECIES[SPI[key]];   // oleander is banned (banned_species.js), so exposed or saline corridors take bougainvillea
    const why = key === 'plumeria' ? 'ماء الري عذب والممر محمي من الرياح والتربة غير مالحة، فيناسبه الياسمين الهندي' : 'تتحمل الحر الشديد والملوحة المتوسطة في تربة الواجهة، وتناسب ممرًا غير محمي بالكامل من الرياح';
    MODE.flower = { key, ar: S.ar, sci: S.sci, why_ar: why, front_soil_ec: r1(ecF), water_ec: wEc, shelter_mean: r3(shel), road_class: rc || null, highway: hw,
      rule_ar: 'الياسمين الهندي فقط مع ماء ري حتى 1.5 dS/m وممر محمي وتربة حتى 3 dS/m؛ وإلا الجهنمية. الدفلة مستبعدة نهائيًا لسميتها (قائمة الأنواع المحظورة)',
      safety_ar: null,
      traits_note_ar: 'افتراضات منشورة في نسخة الاختبار؛ لم يُدرَّب عليها بطل الجيل 8093' };
  }
  const usedJ = [...new Set(sites.map(x => x.j))].sort((a, b) => a - b), roles = rolesFor(usedJ.length);
  const aesRows = () => [['front', 'border'], ['back', 'shade']].map(([t, role]) => [sites.filter(x => x.tier === t), role]).filter(a => a[0].length).map(([m, role], k) => { m.sort((a, b) => a.v - b.v); m.forEach((x, q) => { x.row = k + 1; x.pos = q + 1; x.role = role; });
    const P = x => (x.ll || llOf(x.cell)).map(q => +q.toFixed(6)); return { row: k + 1, role, line: [P(m[0]), P(m[m.length - 1])] }; });
  const rows = AESZ ? aesRows() : usedJ.map((j, k) => { const m = sites.filter(x => x.j === j).sort((a, b) => a.v - b.v); m.forEach((x, q) => { x.row = k + 1; x.pos = q + 1; x.role = roles[k]; });
    const v0 = m[0].v - sp * .3, v1 = m[m.length - 1].v + sp * .3; return { row: k + 1, role: roles[k], line: [fromUV(j * sp, v0), fromUV(j * sp, v1)].map(([x, y]) => toLL(x, y).map(q => +q.toFixed(6)).map((q, i) => i ? Math.min(LON_MAX, Math.max(grid.lon0, q)) : Math.min(grid.lat1, Math.max(LAT_MIN, q)))) }; });
  if (BELTS && BELTS.treed) for (const b of BELTS.treed) rejected.push({ cell: b.cell, lat: b.lat, lon: b.lon, reason: treeReason(b), tree: b.why });
  const ordered = sites.filter(x => x.row).sort((a, b) => a.row - b.row || a.pos - b.pos);
  let existing = null;
  if (CANOPY) { let { px, cnt, cells } = ZB.can || { px: 0, cnt: 0, cells: new Map() }; const step = 10, E2 = Math.ceil(ext / step) * step;
    if (!ZB.can) for (let y = -E2; y <= E2; y += step) for (let x = -E2; x <= E2; x += step) { if (!inside(x, y)) continue; cnt++; const [la, lo] = toLL(x, y); if (canAt(la, lo)) { px++; const k = Math.round(la / 0.0009) + ':' + Math.round(lo / 0.00098); cells.set(k, (cells.get(k) || 0) + 1); } }
    ZB.can = { px, cnt, cells }; const m2 = px * step * step;
    existing = { source: 'Sentinel-2 L2A NDVI (median of 3 scenes) + ESA WorldCover 2021, 10 m', scenes: CANOPY.scenes.map(x => ({ id: x.id, date: x.datetime.slice(0, 10) })), rule: CANOPY.rule,
      canopy_m2: m2, canopy_ha: r1(m2 / 10000), zone_share_pct: cnt ? r1(100 * px / cnt) : 0, est_trees: Math.round(m2 / CAN_TREE_M2), est_trees_basis: `مساحة الغطاء ÷ ${CAN_TREE_M2} م² للشجرة (تباعد 8×8 م شائع في مزارع النخيل) — تقدير لا عدّ`,
      plots_excluded: rejected.filter(r => r.canopy).length, root_buffer_m: CAN_ROOT_BUFFER_M, sheltered_plots: ordered.filter(x => x.ext_shelter >= 0.05).length,
      mean_ext_shelter_pct: ordered.length ? r1(100 * ordered.reduce((a, x) => a + x.ext_shelter, 0) / ordered.length) : 0,
      bbox: (() => { const c = [[-ext, -ext], [ext, ext]].map(([x, y]) => toLL(x, y)); return [Math.max(LAT_MIN, c[0][0]), Math.max(grid.lon0, c[0][1]), Math.min(grid.lat1, c[1][0]), Math.min(LON_MAX, c[1][1])].map(v => +v.toFixed(6)); })(),
      gw_reduced_plots: ordered.filter(x => x.gw_factor < 0.97).length, mean_gw_reduction_pct: ordered.length ? r1(100 * ordered.reduce((a, x) => a + (1 - x.gw_factor), 0) / ordered.length) : 0 }; }
  if (existing && TR) { const T = TR.all.filter(t => inside(...toXY(t[0], t[1]))), rs = T.map(t => t[2]).sort((a, b) => a - b), tj = rejected.filter(r => r.tree);
    existing.trees = { count: T.length, separate: T.filter(t => !t[3]).length, merged: T.filter(t => t[3]).length, median_crown_radius_m: T.length ? rs[rs.length >> 1] : null, plots_protected: tj.filter(r => r.tree === 'protected').length, plots_occupied: tj.filter(r => r.tree === 'occupied').length, points: T.map(t => [+t[0].toFixed(5), +t[1].toFixed(5), t[2]]), source: 'Esri World Imagery, zoom 18 (about 0.55 m per pixel)', method: 'dark-green mask, distance transform, one point per crown; touching crowns split by crown-sized spacing', rules: TREES.RULES }; }
  if (z0.lean) { const by = new Map(z0.lean.map(l => [l.id, l])); for (const p of ordered) { const l = by.get(p.belt_id); if (l) p.lean = { mul: l.mul, fence: l.fence, sp: l.sp || null, count: l.m.length }; } }
  const OUT = { belts: BELTS, corridor: COR, sites: ordered.map(x => x.cell), plots: ordered, rows, rejected, spacing_m: Math.round(sp), row_spacing_m: Math.round(sp), along_spacing_m: Math.round(sp), lattice: fine ? 'fine-20m-sampling' : stagger ? 'staggered-rows' : 'aligned-rows', fine, mode: MODE, area_km2: r3(area / 1e6), existing, zone_clamped: (({ lean, trees, ...q }) => q)(z), wind_dir_deg: (grid.wind && grid.wind.rdd) || null };  Object.defineProperty(OUT, 'clip', { value: (la, lo) => inside(...toXY(la, lo)), enumerable: false });   // Strict clipping of points inside the drawn boundary
  { const M = ROAD_BUF_M + 50, bb = [[-ext - M, -ext - M], [ext + M, ext + M]].map(([x, y]) => toLL(x, y)), bbox = [bb[0][0], bb[0][1], bb[1][0], bb[1][1]];
    const inZ = (la, lo) => inside(...toXY(la, lo)), downZ = (la, lo) => { const [x, y] = toXY(la, lo); for (let d = 50; d <= ROAD_BUF_M; d += 50) if (inside(x - tx * d, y - ty * d)) return true; return false; };
    const upM = (la, lo) => { const [x, y] = toXY(la, lo); let m = 0; for (let d = 25; d <= ROAD_BUF_M; d += 25) if (inside(x - tx * d, y - ty * d)) m += 25; return m; };   // zone length in the road's upwind corridor
    OUT.road_samples = (ZB.rs = ZB.rs || OSM.roadSamples((la, lo) => inZ(la, lo) || downZ(la, lo), bbox).map(p => ({ la: p.la, lo: p.lo, ri: p.ri, len: p.len, in_zone: inZ(p.la, p.lo), up_m: upM(p.la, p.lo) }))).map(p => Object.assign({}, p));
    const box = OSM.inBox(bbox), rset = new Set(OUT.road_samples.map(p => p.ri)), inB = box.B.filter(bi => { const R = OSM.buildings[bi].ring, c = R.reduce((a, p) => [a[0] + p[0] / R.length, a[1] + p[1] / R.length], [0, 0]); return inZ(c[0], c[1]); });
    OUT.infra = { source: `OpenStreetMap (ODbL)، مستخرج محفوظ في لقطة ليوا بتاريخ ${OSM.TIMESTAMP.slice(0, 10)}؛ بلا اتصال بالشبكة`,
      rules: { building_buffer_m: OSM.BLD_BUFFER_M, road_clear_m: OSM.ROAD_CLEAR_M, junction_sight_m: OSM.JUNC_SIGHT_M, bend_sight_m: OSM.BEND_SIGHT_M, building_height_assumed_m: OSM.BLD_H_M, building_shadow_h: OSM.BLD_SHADOW_H,
        road_width: `من عدد المسارات (${OSM.LANE_M} م للمسار + كتفان ${OSM.SHOULDER_M} م) أو عرض نموذجي للفئة؛ لا يوجد وسم عرض في المستخرج` },
      roads: box.R.slice(0, 120).map(ri => { const r = OSM.roads[ri]; return { ri, name_ar: r.name_ar, name_en: r.name_en, cls: r.cls, cls_ar: r.cls_ar, width_m: r.width_m, width_basis: r.width_basis, protected: rset.has(ri),
        pts: r.pts.filter((p, i, A) => (p[0] >= bbox[0] && p[0] <= bbox[2] && p[1] >= bbox[1] && p[1] <= bbox[3]) || (A[i + 1] && A[i + 1][0] >= bbox[0] && A[i + 1][0] <= bbox[2] && A[i + 1][1] >= bbox[1] && A[i + 1][1] <= bbox[3]) || (A[i - 1] && A[i - 1][0] >= bbox[0] && A[i - 1][0] <= bbox[2] && A[i - 1][1] >= bbox[1] && A[i - 1][1] <= bbox[3])).map(p => p.map(q => +q.toFixed(6))) }; }),
      buildings: box.B.slice(0, 400).map(bi => OSM.buildings[bi].ring.map(p => p.map(q => +q.toFixed(6)))), buildings_in_zone: inB.length, buildings_near: box.B.length,
      fine_samples_excluded: fine ? EXC : null, plots_excluded: rejected.filter(r => r.infra).length,
      bld_sheltered_plots: ordered.filter(x => x.bld_shelter >= 0.05).length }; }   // Not copied between threads
  return OUT;

}

// -- Road network: several corridors (protection for exposed segments, beautification for sheltered segments) in one study and one plot set --
function zonePointsMulti(z0) {
  const parts = [], plots = [], rows = [], rejected = [], RS = new Map(), RD = new Map(), BL = new Map(), keyLL = x => (x.ll || llOf(x.cell)).map(q => q.toFixed(4)).join(',') + ':' + (x.tier || '');
  let area = 0, rowOff = 0, firstMode = null, aesMode = null, ex = null, bb = null; const seen = new Set(), texN = {}; let pits = 0, sheltBld = 0, exclFine = {};
  const inB = (la, lo) => { const R = z0.polygon; let c = false; for (let i = 0, j = R.length - 1; i < R.length; j = i++) { const [yi, xi] = R[i], [yj, xj] = R[j]; if ((yi > la) !== (yj > la) && lo < (xj - xi) * (la - yi) / (yj - yi) + xi) c = !c; } return c; };
  z0.parts.forEach((P, pi) => {
    let g; try { g = zonePoints({ shape: 'polygon', polygon: P.polygon, corridor: P.corridor, protect: P.mode === 'protect', force_mode: P.mode }); } catch (e) { return; }
    const keep = g.plots.filter(x => { const k = keyLL(x); if (seen.has(k)) return false; seen.add(k); const [la, lo] = x.ll || llOf(x.cell), cf = canFrac(la, lo, x.can_h || 25 + CAN_ROOT_BUFFER_M);
      if (z0.boundary && !inB(la, lo)) { rejected.push({ cell: x.cell, lat: +la.toFixed(6), lon: +lo.toFixed(6), reason: 'outside the locality boundary', boundary: true }); return false; }   // strict locality clipping
      if (cf > CAN_MAX_FRAC) { rejected.push({ cell: x.cell, lat: +la.toFixed(6), lon: +lo.toFixed(6), reason: `غطاء شجري قائم ضمن ${CAN_ROOT_BUFFER_M} م من القطعة (${Math.round(cf * 100)}٪ حسب القمر الصناعي)`, canopy: true }); return false; } return true; });   // Same rule as the verification gate: no plot near existing canopy
    const used = [...new Set(keep.map(x => x.row))].sort((a, b) => a - b), map = new Map(used.map((r, k) => [r, rowOff + k + 1]));
    for (const x of keep) { x.row = map.get(x.row); x.part = pi; x.seg_mode = P.mode; plots.push(x); }
    for (const r of g.rows) if (map.has(r.row)) rows.push(Object.assign({}, r, { row: map.get(r.row), part: pi, seg_mode: P.mode, seg_name_ar: P.name_ar }));
    rowOff += used.length; rejected.push(...g.rejected); area += g.area_km2 * 1e6;
    if (!firstMode) firstMode = g.mode; if (P.mode === 'aes' && !aesMode) aesMode = g.mode;
    for (const [k, v] of Object.entries((g.mode.soil && g.mode.soil.plots_by_texture) || {})) texN[k] = (texN[k] || 0) + v; pits += (g.mode.soil && g.mode.soil.pit_mix && g.mode.soil.pit_mix.plots) || 0;
    parts.push({ id: P.id, name_ar: P.name_ar, mode: P.mode, mode_ar: P.mode === 'aes' ? 'تزهير وتجميل (مقطع محمي)' : 'حماية من زحف الرمل (مقطع مكشوف)', length_m: P.length_m, upwind_drift: P.drift, zone_mean_drift: g.mode.zone_mean_drift,
      plots: keep.length, rows: used.length, flower: g.mode.flower ? g.mode.flower.ar : null, polygon: P.polygon });
    for (const p of g.road_samples || []) { const k = p.la.toFixed(5) + ',' + p.lo.toFixed(5); if (!RS.has(k)) RS.set(k, p); }
    if (g.infra) { for (const r of g.infra.roads) { const o = RD.get(r.ri); if (!o) RD.set(r.ri, r); else if (r.protected) o.protected = true; } for (const b of g.infra.buildings) BL.set(JSON.stringify(b[0]), b); sheltBld += g.infra.bld_sheltered_plots || 0;
      for (const [k, v] of Object.entries(g.infra.fine_samples_excluded || {})) exclFine[k] = (exclFine[k] || 0) + v; }
    if (g.existing) { const e = g.existing; if (!ex) ex = Object.assign({}, e, { canopy_m2: 0, plots_excluded: 0, sheltered_plots: 0, gw_reduced_plots: 0, _w: 0, _s: 0 });
      ex.canopy_m2 += e.canopy_m2; ex.plots_excluded += e.plots_excluded; ex.sheltered_plots += e.sheltered_plots; ex.gw_reduced_plots += e.gw_reduced_plots; ex._w += keep.length; ex._s += e.mean_ext_shelter_pct * keep.length;
      bb = bb ? [Math.min(bb[0], e.bbox[0]), Math.min(bb[1], e.bbox[1]), Math.max(bb[2], e.bbox[2]), Math.max(bb[3], e.bbox[3])] : e.bbox.slice(); }
  });
  if (ex) { ex.canopy_ha = r1(ex.canopy_m2 / 10000); ex.est_trees = Math.round(ex.canopy_m2 / CAN_TREE_M2); ex.mean_ext_shelter_pct = ex._w ? r1(ex._s / ex._w) : 0; ex.bbox = bb; ex.zone_share_pct = null; delete ex._w; delete ex._s; }
  plots.sort((a, b) => a.row - b.row || a.pos - b.pos);
  const nP = parts.filter(p => p.mode === 'protect' && p.plots), nA = parts.filter(p => p.mode === 'aes' && p.plots);
  const base = firstMode || {}, MODE = { mode: 'mixed', mode_ar: 'وضع مختلط لشبكة الطرق: حماية المقاطع المكشوفة وتزهير المقاطع المحمية', parts,
    drift_formula: base.drift_formula, active_sand_threshold: E.STAB_T,
    rule: `كل مقطع طريق يُصنَّف من انجراف المحرك (Fryberger) أعلى الريح منه وحصة الكثبان حوله: مكشوف (انجراف ${r3(E.STAB_T * 0.7)} فأكثر أو كثبان 25٪ فأكثر) يأخذ ممر حماية أعلى الريح، ومحمي يأخذ ممر تزهير على جانبي الطريق`,
    reason_ar: `${nP.length} ${nP.length === 1 ? 'مقطع مكشوف' : 'مقاطع مكشوفة'} للحماية و${nA.length} ${nA.length === 1 ? 'مقطع محمي' : 'مقاطع محمية'} للتزهير في دراسة واحدة`,
    flower: aesMode && aesMode.flower || null, corridor: aesMode && aesMode.corridor || null,
    soil: base.soil ? Object.assign({}, base.soil, { plots_by_texture: texN, pit_mix: Object.assign({}, base.soil.pit_mix, { plots: pits }) }) : null };
  const c = plots.length ? plots.reduce((a, x) => { const l = x.ll || llOf(x.cell); return [a[0] + l[0] / plots.length, a[1] + l[1] / plots.length]; }, [0, 0]) : z0.polygon[0];
  const roads = [...RD.values()].slice(0, 160), buildings = [...BL.values()].slice(0, 500);
  const OUT = { belts: null, corridor: { multi: true, parts: parts.length }, sites: plots.map(x => x.cell), plots, rows, rejected, spacing_m: 60, row_spacing_m: 60, along_spacing_m: 60, lattice: 'multi-corridor', fine: true, mode: MODE,
    area_km2: r3(area / 1e6), existing: ex, zone_clamped: { shape: 'polygon', polygon: z0.polygon, center: c }, wind_dir_deg: (grid.wind && grid.wind.rdd) || null, road_samples: [...RS.values()],
    infra: { source: `OpenStreetMap (ODbL)، مستخرج محفوظ في لقطة ليوا بتاريخ ${OSM.TIMESTAMP.slice(0, 10)}؛ بلا اتصال بالشبكة`,
      rules: { building_buffer_m: OSM.BLD_BUFFER_M, road_clear_m: OSM.ROAD_CLEAR_M, junction_sight_m: OSM.JUNC_SIGHT_M, bend_sight_m: OSM.BEND_SIGHT_M, building_height_assumed_m: OSM.BLD_H_M, building_shadow_h: OSM.BLD_SHADOW_H,
        road_width: `من عدد المسارات (${OSM.LANE_M} م للمسار + كتفان ${OSM.SHOULDER_M} م) أو عرض نموذجي للفئة؛ لا يوجد وسم عرض في المستخرج` },
      roads, buildings, buildings_in_zone: null, buildings_near: buildings.length, fine_samples_excluded: exclFine, plots_excluded: rejected.filter(r => r.infra).length, bld_sheltered_plots: sheltBld } };
  const inLL = (R, la, lo) => { let c = false; for (let i = 0, j = R.length - 1; i < R.length; j = i++) { const [yi, xi] = R[i], [yj, xj] = R[j]; if ((yi > la) !== (yj > la) && lo < (xj - xi) * (la - yi) / (yj - yi) + xi) c = !c; } return c; };
  Object.defineProperty(OUT, 'clip', { value: (la, lo) => z0.parts.some(P => inLL(P.polygon, la, lo)) && (!z0.boundary || inB(la, lo)), enumerable: false });   // Points inside the corridors only
  return OUT;
}
// Automatic zone for a chat request: a circle around the densest cluster of the requested land classes (deterministic)
function autoZone(terrain, n) {
  const want = new Set((terrain || []).filter(k => Number.isInteger(k) && !BAD.has(k))), ok = i => grid.mask[i] && !BAD.has(grid.cls[i]) && (!want.size || want.has(grid.cls[i]));
  let best = -1, bs = -1; const RR = 12;
  for (let r = RR; r < grid.rows - RR; r += 4) for (let c = RR; c < grid.cols - RR; c += 4) { let n2 = 0; for (let dr = -RR; dr <= RR; dr += 2) for (let dc = -RR; dc <= RR; dc += 2) if (ok((r + dr) * grid.cols + c + dc)) n2++; if (n2 > bs) { bs = n2; best = r * grid.cols + c; } }
  const radius = { 10: 1000, 18: 1400, 28: 1800 }[n] || 1400;
  return { shape: 'circle', center: llOf(best < 0 ? Math.floor(grid.rows / 2) * grid.cols + Math.floor(grid.cols / 2) : best), radius_m: radius };
}
function autoPoints(terrain, n) {
  const want = new Set((terrain || []).filter(k => Number.isInteger(k) && !BAD.has(k))), pool = [];
  for (let i = 0; i < grid.cls.length; i++) if (grid.mask[i] && !BAD.has(grid.cls[i]) && (!want.size || want.has(grid.cls[i]))) pool.push(i);
  if (!pool.length) return { sites: [], rejected: [], lattice: 'auto' };
  const rc = i => [Math.floor(i / grid.cols), i % grid.cols], out = [pool[Math.floor(pool.length / 2)]], dmin = new Float64Array(pool.length).fill(1e18);
  while (out.length < Math.min(n, pool.length)) { const [ra, ca] = rc(out[out.length - 1]); let bi = -1, bd = -1;
    for (let k = 0; k < pool.length; k++) { const [r, c] = rc(pool[k]), d = (r - ra) ** 2 + (c - ca) ** 2; if (d < dmin[k]) dmin[k] = d; if (dmin[k] > bd) { bd = dmin[k]; bi = k; } }
    if (bd <= 0) break; out.push(pool[bi]); }
  return { sites: out, rejected: [], lattice: 'auto', plots: null, rows: null };
}

// -- Configurations --
const SP_AR = Object.fromEntries(SPECIES.map(s => [s.key, s.ar]));
const LAYOUT_AR = { free: 'توزيع حر تقرره الشبكة لكل قطعة', rows: 'صفوف بأدوار: رواد أعلى الريح، حزام انتقالي، أشجار في اللب' };
const AMEND_AR = { none: 'بلا تحسين', fence: 'سياج سعف', soil: 'استبدال/تحسين التربة' };
const PREPS = ['direct', 'spray', 'fence', 'hybrid'];   // From least to most intervention
const PREP_AR = { direct: 'زراعة مباشرة بدون رش أو مصدات', spray: 'رش مثبت تربة حيوي', fence: 'مصدات جريد/شبك', hybrid: 'دمج الرش والمصدات' };
const cfgName = c => `${c.mix.map(k => SP_AR[k]).join(' + ')} · ${LAYOUT_AR[c.layout]} · ${c.lean ? 'تباعد ومصدات محددة لكل شريط' : 'كثافة ×' + c.spacing} · ${AMEND_AR[c.amend]}${c.prep ? ' · ' + PREP_AR[c.prep] : ''}`;
function subsets(arr, kmin) { const out = []; for (let m = 1; m < 1 << arr.length; m++) { const s = arr.filter((_, i) => m >> i & 1); if (s.length >= kmin) out.push(s); } return out; }
// Stage 2 set selection from the GPU ranking: the best configuration per species mix first, then the highest scores (guards against repeating one mix the simplified model gets wrong)
function poolTop(scores, mixIds, n) { const ord = scores.map((v, k) => k).sort((a, b) => scores[b] - scores[a] || a - b), out = [], seen = new Set();
  for (const k of ord) { if (out.length >= n) break; if (!seen.has(mixIds[k])) { seen.add(mixIds[k]); out.push(k); } }
  for (const k of ord) { if (out.length >= n) break; if (!out.includes(k)) out.push(k); }
  return out; }
const mixKey = c => c.mix.slice().sort().join('+');
function configs(locked, aes, shade = AES_SHADE, orn = 'ward', mixed = false) {
  if (mixed) {   // Mixed road network: stabilization configurations for exposed segments plus the flowering species for the front of sheltered segments (the back uses shade trees from the mix)
    const mixes = locked ? [locked] : subsets(ALL_SP, 4), out = [];
    for (const m of mixes) { const mix = m.includes(orn) ? m : m.concat(orn); for (const layout of ['free', 'rows']) for (const spacing of [0.8, 1, 1.3]) for (const amend of ['none', 'fence', 'soil']) out.push({ mix, layout, spacing, amend, mixed: true, orn }); }
    return out; }
  if (aes) { const mixes = locked ? [locked] : subsets(shade, 1).map(m => [orn].concat(m)), out = []; for (const mix of mixes) for (const spacing of [0.8, 1, 1.3]) out.push({ mix, layout: 'free', spacing, amend: 'none' }); return out; }
  const mixes = locked ? [locked] : subsets(ALL_SP, 4).concat(RESEARCH_SP.flatMap(r => [[r], [r, 'arta'], [r, 'ghaf']])), out = [];
  for (const mix of mixes) for (const layout of ['free', 'rows']) for (const spacing of [0.8, 1, 1.3]) for (const amend of ['none', 'fence', 'soil']) out.push({ mix, layout, spacing, amend });
  return out;
}

// -- Reference: the same network plan (36 sites) on the first 200 final scenarios --
const FINAL_BASE = 100000;
let BASE = null;
function baseline(n = 200) {
  if (BASE) return BASE;
  const key = sha([SNAP_HASH, n, FINAL_BASE, ...['liwa/strategies.js', 'liwa/plugins.js', 'src/neat.js'].map(f => sha(fs.readFileSync(path.join(SNAP, f)))), ...[run, scenario, mkEnv, summarize, perfRun, PlanEnv, strat, fastStrat].map(String)].join('|')).slice(0, 24), file = path.join(__dirname, 'data', 'cache', `baseline-${key}.json`);
  try { return BASE = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { }
  const rs = []; for (let k = 0; k < n; k++) { const sc = scenario(FINAL_BASE + k); const r = run(baseEnv, sc, 1825); r._stress = !!sc.stress; rs.push(r); }
  BASE = Object.assign({ sites: baseEnv.sites.length, scenarios: n }, summarize(rs, baseEnv.sites.length));
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file + '.tmp', JSON.stringify(BASE)); fs.renameSync(file + '.tmp', file); } catch (e) { console.error('baseline cache', e.message); }
  return BASE;
}

// -- Weather: historical record (1980-) plus a live 16-day forecast, merged into one weather track starting from today's real date --
const RAWW = JSON.parse(fs.readFileSync(C('data/raw/weather.json'), 'utf8')).daily, IDX = new Map(W.time.map((t, j) => [t, j]));
const HIST_YEARS = [...new Set(W.time.map(t => +t.slice(0, 4)))].filter(y => IDX.has(`${y}-12-31`) && y < E.LAST_YEAR);
function gustP90(month) { const a = []; RAWW.time.forEach((t, j) => { if (+t.slice(5, 7) - 1 === month && RAWW.wind_gusts_10m_max[j] != null) a.push(RAWW.wind_gusts_10m_max[j]); }); a.sort((x, y) => x - y); return a.length ? a[Math.floor(a.length * 0.9)] : 45; }
const hb = t => t + HOT_BIAS * Math.min(1, Math.max(0, (t - 40) / 7));
function forecastWeather(fc, analogYear, days) {
  const md = fc.time[0].slice(4), out = []; let j = IDX.get(analogYear + md); if (j == null) j = IDX.get(analogYear + '-03-01');
  for (let d = 0; d < days; d++, j++) { if (j >= W.time.length) j = IDX.get('1990-01-01');
    const h = { tmax: W.tmax[j], rh: W.rh[j], rain: W.rain[j] || 0, et0: Math.max(0.5, W.et0[j] || 6), dp: W.dp[j] || 0, month: +W.time[j].slice(5, 7) - 1, date: W.time[j] };
    if (d < fc.time.length) {   // Forecast days: live values, with drift taken from the analogue day scaled by the cube of the wind-speed ratio
      const hw = RAWW.wind_speed_10m_max[j] || 1, fw = fc.wind_speed_10m_max[d], k = fw != null ? Math.min(8, Math.pow(fw / Math.max(5, hw), 3)) : 1;
      Object.assign(h, { tmax: fc.temperature_2m_max[d] != null ? hb(fc.temperature_2m_max[d]) : h.tmax, rh: fc.relative_humidity_2m_mean[d] ?? h.rh, rain: fc.precipitation_sum[d] ?? h.rain, et0: Math.max(0.5, fc.et0_fao_evapotranspiration[d] ?? h.et0), dp: h.dp * k, month: +fc.time[d].slice(5, 7) - 1 });
    }
    h.date = addDays(fc.time[0], d); out.push(h); }
  return out;
}
const addDays = (iso, n) => { const t = new Date(iso + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
// -- Liwa seasonal calendar (an agronomic rule outside the engine; the engine checks that what is planted in it survives on the forecast track) --
// Ghaf and Samr from now on with gust days excluded, shrubs after the gust season until 15 January, and date palms in spring. Gust days are excluded from every window.
const SEASON = {
  ghaf: { from: '10-15', to: '03-15', after_gusts: false, why: 'موسم البرودة أنسب لغرس الأشجار المحلية؛ تبدأ الآن مع إيقاف أيام الهبّات' },
  samr: { from: '10-15', to: '03-15', after_gusts: false, why: 'موسم البرودة أنسب لغرس الأشجار المحلية؛ تبدأ الآن مع إيقاف أيام الهبّات' },
  arta: { from: '11-01', to: '01-15', after_gusts: true, why: 'الشتاء أنسب موسم لتأسيس الشجيرات الصحراوية في ليوا؛ تبدأ بعد انقضاء الهبّات المتوقعة' },
  rimth: { from: '11-01', to: '01-15', after_gusts: true, why: 'الشتاء أنسب موسم لتأسيس الشجيرات الصحراوية في ليوا؛ تبدأ بعد انقضاء الهبّات المتوقعة' },
  thumam: { from: '11-01', to: '01-15', after_gusts: true, why: 'نجيلية شتوية: تُزرع مع الشجيرات بعد انقضاء الهبّات' },
  nakhl: { from: '03-01', to: '04-15', after_gusts: false, why: 'فسائل النخيل تحتاج دفء تربة الربيع لتكوين جذورها؛ في برد الشتاء يتباطأ التجذير' } };
const dayIdx = (t0, iso) => Math.round((Date.parse(iso + 'T00:00:00Z') - Date.parse(t0 + 'T00:00:00Z')) / 86400000);
function seasonCal(fc, events, days) {
  const t0 = fc.time[0], y0 = +t0.slice(0, 4), lastGust = events.length ? dayIdx(t0, events[events.length - 1].date) : -1, cal = {}, starts = new Set(), info = {};
  for (const [sp, w] of Object.entries(SEASON)) { const rs = [];
    for (let y = y0 - 1; y <= y0 + 2; y++) { const cross = w.to < w.from; let a = dayIdx(t0, `${y}-${w.from}`), b = dayIdx(t0, `${cross ? y + 1 : y}-${w.to}`);
      if (b < 0 || a >= days) continue; a = Math.max(0, a); if (w.after_gusts && a <= lastGust && lastGust < b) a = lastGust + 1; if (a <= b) rs.push([a, Math.min(days - 1, b)]); }
    if (!rs.length) continue;
    const gd = new Set(events.map(e => dayIdx(t0, e.date))), cut = [];   // Exclude gust days from the windows
    for (const [a, b] of rs) { let s0 = null; for (let d = a; d <= b + 1; d++) { const ok = d <= b && !gd.has(d); if (ok && s0 == null) s0 = d; if (!ok && s0 != null) { cut.push([s0, d - 1]); s0 = null; } } }
    cal[sp] = cut; cut.forEach(r => starts.add(r[0]));
    info[sp] = { from: addDays(t0, rs[0][0]), to: addDays(t0, rs[0][1]), why: w.why, delayed_by_gusts: w.after_gusts && rs[0][0] === lastGust + 1 && lastGust >= 0 }; }
  return { cal, starts, info };
}
function forecastStage(env, cfg, fc, nScen, tick, CAL, ks) {
  if (env.solo) {   // lean belts: each representative follows the forecast alone, as in verification
    const F = env.solo.map((e, i) => forecastStage(e, cfg, fc, nScen, i ? () => {} : tick, CAL ? Object.assign({}, CAL, { siteSp: CAL.siteSp ? [CAL.siteSp[i]] : null }) : null, ks)), O = Object.assign({}, F[0], { L: F.map(x => x.L[0]), fence: F.map(x => x.fence[0]), plantDays: {}, spSurv: {} });
    O.surv = F[0].surv.map((_, q) => F.reduce((a, x) => a + (x.surv[q] || 0), 0) / F.length);
    for (const x of F) { for (const [s, d] of Object.entries(x.plantDays)) O.plantDays[s] = (O.plantDays[s] || []).concat(d); for (const [s, v] of Object.entries(x.spSurv)) { const o = O.spSurv[s] || (O.spSurv[s] = { n: 0, n0: 0 }); o.n += v.n; o.n0 += v.n0; } }
    return O; }
  const days = 730, nS = env.sites.length; applyConfig(env, cfg);
  const L = Array.from({ length: nS }, () => ({ l: new Float64Array(days), c: new Uint32Array(days) })), plantDays = {}, fence = new Uint32Array(nS); let n = 0;
  const surv = [], spSurv = {};
  for (const k of (ks || Array.from({ length: nScen }, (_, q) => q))) {
    stopIfCancelled(); const y = HIST_YEARS[k % HIST_YEARS.length], seed = 500000 + k, Wf = forecastWeather(fc, y, days);
    const g = Genome.fromJSON(B.hof); g._net = null;
    const R = env.start(x => g.activate(x), { days, window: y, seed, W: Wf, strategy: strat(), cal: CAL ? CAL.cal : null, calStarts: CAL ? CAL.starts : null, siteSp: CAL ? CAL.siteSp : null });
    while (R.d < R.days) { const d = R.d; env.day(R); for (const t of R.plots) if (t.n > 0 && t.plantedDay <= d) { const z = L[t.st.idx]; z.l[d] += (t.irr || 0) + (t.deep || 0); z.c[d]++; } }
    for (const t of R.plots) { (plantDays[t.S.key] = plantDays[t.S.key] || []).push(t.plantedDay); if (t.fence) fence[t.st.idx]++; const q = spSurv[t.S.key] = spSurv[t.S.key] || { n0: 0, n: 0 }; q.n0 += t.n0 || 0; q.n += Math.max(0, t.n || 0); }
    const r = env.finish(R); surv.push(r.surv); n++; tick(); }
  return { L, plantDays, fence, n, days, surv, spSurv };
}
// Field drip cadence per row: declared field guidance (the engine computes only the daily equivalent). Sandy soil holds little water, so small doses are combined into less frequent pulses as roots deepen
function cadenceOf(form, y, lpd) {
  if (!(lpd > 0.05)) return { interval_days: null, pulse_l: null, ar: 'بلا ري منتظم: يعتمد على المطر والرطوبة العميقة، مع نبضة طارئة في الجفاف الطويل', basis: 'field_guidance' };
  const iv = y === 0 ? (form === 'tree' ? [2, 2] : [2, 3]) : y === 1 ? [3, 4] : y === 2 ? [7, 7] : [14, 14];
  const ar = y === 0 ? (iv[0] === iv[1] ? 'كل يومين' : 'كل 2–3 أيام') + ' في التأسيس' : y === 1 ? 'كل 3–4 أيام' : y === 2 ? 'أسبوعيًا' : 'كل أسبوعين، وتُلغى النبضة بعد مطر 10 مم أو أكثر';
  return { interval_days: iv, pulse_l: iv.map(d => Math.round(lpd * d * 10) / 10), ar, basis: 'field_guidance' };
}
function segments(arr, from, tol) {   // Merge consecutive close days into date ranges
  const out = []; let a = 0;
  for (let d = 1; d <= arr.length; d++) { if (d === arr.length || arr[d] == null || arr[a] == null || Math.abs(arr[d] - arr[a]) > tol * Math.max(1, arr[a])) { const seg = arr.slice(a, d).filter(v => v != null); if (seg.length) out.push({ from: addDays(from, a), to: addDays(from, d - 1), days: d - a, v: seg.reduce((x, y) => x + y, 0) / seg.length }); a = d; } }
  return out;
}

// -- GPU screening job: compact payload (sites, species, configurations, scenarios, weather record); only the ranking comes back --
const STRESS_CODE = { storm: 1, heat: 2, outage: 3, rain: 4 };
const nOfS = (S, mul) => { const sp = Math.min(14, Math.max(1.6, Math.sqrt(S.maxCanopy) * 1.15)), s2 = Math.min(14, Math.max(1.4, sp * mul)); return { spacing: s2, n: Math.min(400, Math.max(2, Math.floor(2500 / (s2 * s2)))) }; };
function suit(S, st) { const s = st.site; return S.binder * s.drift * (st._up ? 1.4 : 1) + S.drought - Math.max(0, s.gwec * 0.35 - S.salTol) / S.salTol - Math.max(0, s.ec0 - S.salTol) / S.salTol - (S.key === 'nakhl' ? 0.6 : 0); }
function assignGPU(env, cfg) {
  applyConfig(env, cfg); const nS = env.sites.length, cap = Math.max(1, Math.ceil(0.25 * nS)), used = {}, sp = new Array(nS).fill(-1);
  const order = env.sites.map((st, i) => i).sort((a, b) => env.sites[b].site.drift - env.sites[a].site.drift);
  for (const i of order) { const st = env.sites[i], al = env.allowed(st).map(k => SPECIES[k]).sort((a, b) => suit(b, st) - suit(a, st));
    const pick = al.find(S => (used[S.key] || 0) < cap); if (pick) { sp[i] = SPI[pick.key]; used[pick.key] = (used[pick.key] || 0) + 1; } }
  const n = sp.map(k => k < 0 ? 0 : nOfS(SPECIES[k], cfg.spacing).n), cost = sp.map((k, i) => k < 0 ? 0 : n[i] * (SPECIES[k].cost + SPECIES[k].labor) + env.sites[i].siteCost);
  return { sp, n, cost };
}
let WB = null;
function weatherBase() { return WB || (WB = { tmax: W.tmax.map(v => Math.round(v * 10) / 10), et0: W.et0.map(v => Math.round((v || 6) * 100) / 100), rain: W.rain.map(v => Math.round(v * 10) / 10), dp: W.dp.map(v => Math.round((v || 0) * 100) / 100) }); }
const GPU_HIST = +(process.env.TR_GPU_HIST || 192), GPU_FC = +(process.env.TR_GPU_FC || 64), GPU_DAYS = 730, GPU_S2 = +(process.env.TR_GPU_S2 || 1000), GPU_S2_DAYS = 1825, GPU_S2_TOP = 16;
// Deterministic memo caches (same zone -> same points; probes use a fixed seed): repeat requests skip the CPU work
const GEOC = new Map(), PROBEC = new Map();
function geoFor(req) { useTrees(req.zone); const k = JSON.stringify(zreqOf(req)); if (!GEOC.has(k)) { if (GEOC.size > 6) GEOC.clear(); GEOC.set(k, zonePoints(req.zone || autoZone(req.terrain, req.n))); } return GEOC.get(k); }
function prepGPU(req) {
  const locked = Array.isArray(req.species) && req.species.length ? req.species.filter(k => SPI[k] != null) : null;
  const tP = Date.now(); const geo = geoFor(req); const tGeo = Date.now() - tP; if (!geo.sites.length) return { error: 'no_valid_points' };
  const env = mkEnv(geo.sites, geo.plots), cfgs = configs(locked, !!(geo.mode && geo.mode.mode === 'aesthetic'), geo.corridor ? COR_SHADE : AES_SHADE, (geo.mode && geo.mode.flower && geo.mode.flower.key) || 'ward', !!(geo.mode && geo.mode.mode === 'mixed')), A = cfgs.map(c => assignGPU(env, c));
  const fc = req.forecast && req.forecast.time && req.forecast.time.length ? req.forecast : null;
  const scen = { j0: [], gwec_mul: [], gwd_mul: [], stress_type: [], stress_day: [], stress_mag: [], forecast: [] };
  for (let k = 0; k < GPU_HIST; k++) { const sc = scenario(70000 + k); scen.j0.push(IDX.get(sc.window + '-01-01') || 0); scen.gwec_mul.push(sc.gwecMul); scen.gwd_mul.push(sc.gwdMul);
    scen.stress_type.push(sc.stress ? STRESS_CODE[sc.stress.type] : 0); scen.stress_day.push(sc.stress ? Math.min(sc.stress.day, GPU_DAYS - 6) : -99); scen.stress_mag.push(sc.stress ? sc.stress.mag : 0); scen.forecast.push(false); }
  let forecast = null;
  if (fc) { const md = fc.time[0].slice(4), dpAvg = new Array(fc.time.length).fill(0);
    for (let k = 0; k < GPU_FC; k++) { const y = HIST_YEARS[k % HIST_YEARS.length], j = IDX.get(y + md) || IDX.get(y + '-03-01'), r = rng32(90000 + k);
      scen.j0.push(j); scen.gwec_mul.push(0.8 + r() * 0.45); scen.gwd_mul.push(0.85 + r() * 0.3); scen.stress_type.push(0); scen.stress_day.push(-99); scen.stress_mag.push(0); scen.forecast.push(true); }
    const ys = HIST_YEARS.map(y => IDX.get(y + md)).filter(j => j != null);
    for (let d = 0; d < fc.time.length; d++) { let a = 0; for (const j of ys) { const hw = RAWW.wind_speed_10m_max[j + d] || 1, fw = fc.wind_speed_10m_max[d]; a += (W.dp[j + d] || 0) * (fw != null ? Math.min(8, Math.pow(fw / Math.max(5, hw), 3)) : 1); } dpAvg[d] = Math.round(a / ys.length * 100) / 100; }
    forecast = { tmax: fc.temperature_2m_max.map(v => Math.round(hb(v) * 10) / 10), et0: fc.et0_fao_evapotranspiration.map(v => Math.max(0.5, v || 0)), rain: fc.precipitation_sum.map(v => v || 0), dp: dpAvg };
  }
  const site = { gwd: [], gwec: [], theta: [], perc: [], ec0: [], drift: [], irrigable: [], gwAvail: [] };
  for (const st of env.sites) { const s = st.site; site.gwd.push(+s.gwd.toFixed(2)); site.gwec.push(+s.gwec.toFixed(2)); site.theta.push(+(s.theta || 0.1).toFixed(3)); site.perc.push(+(s.perc || 0).toFixed(3)); site.ec0.push(+(s.ec0 || 0).toFixed(2)); site.drift.push(+((s.drift || 0) * (1 - (st.extShelter || 0))).toFixed(3)); site.irrigable.push(NEED_FLOOR ? 1 : st.acc.irrigable ? 1 : 0); site.gwAvail.push(+s.gwAvail.toFixed(3)); }
  const keys = ['kc', 'salTol', 'heatTol', 'burialTol', 'binder', 'hMax', 'maxCanopy', 'growthYears', 'drought', 'deepRoot', 'rootRate', 'rootMax', 'estDays'], species = {};
  for (const k of keys) species[k] = SPECIES.map(S => S[k]); species.rainfed = SPECIES.map(S => !NEED_FLOOR && SPM.RAINFED.has(S.key) ? 1 : 0);   // with the water floor every seedling gets its full daily need (network or tanker), so the GPU doses the need every day: dose = demand = needOf
  // Calibration with the full engine on this zone's plots: one run (two years) per species mix x layout; engine survival weights the GPU ranking for each configuration
  // Multi-corridor networks: one calibration probe per species mix (shared by its layouts), to keep the request fast
  const MCZ = !!(geo.corridor && geo.corridor.multi), S2N = MCZ ? +(process.env.TR_MULTI_GPU_S2 || GPU_S2) : GPU_S2, repL = new Map(); if (MCZ) for (const c of cfgs) if (!repL.has(mixKey(c))) repL.set(mixKey(c), c.layout);
  const probe = {}, keyOf = c => mixKey(c) + '|' + (MCZ ? repL.get(mixKey(c)) : c.layout);
  { const seen = new Set(), keys = cfgs.filter(c => { const k = keyOf(c); if (seen.has(k)) return false; seen.add(k); return true; }).map(c => ({ mix: c.mix, layout: c.layout })); const pk = JSON.stringify(zreqOf(req)) + JSON.stringify(keys); const tQ = Date.now(); if (!PROBEC.has(pk)) { if (PROBEC.size > 6) PROBEC.clear(); PROBEC.set(pk, probePar(env, req, keys)); } Object.assign(probe, PROBEC.get(pk)); console.log('prep timing', JSON.stringify({ geo_ms: tGeo, probes: keys.length, probe_ms: Date.now() - tQ, sites: env.sites.length })); }
  const cfgCal = cfgs.map(c => Math.round(1000 * Math.min(1, (probe[keyOf(c)] / 0.9) ** 2)) / 1000);
  // Stage 2 on the worker: top 16 x 1000 full historical scenarios (5 years) with the same stage-2 seeds as the engine (20000+k)
  const s2 = { j0: [], gwec_mul: [], gwd_mul: [], stress_type: [], stress_day: [], stress_mag: [], forecast: [] };
  for (let k = 0; k < S2N; k++) { const sc = scenario(20000 + k); s2.j0.push(IDX.get(sc.window + '-01-01') || 0); s2.gwec_mul.push(sc.gwecMul); s2.gwd_mul.push(sc.gwdMul);
    s2.stress_type.push(sc.stress ? STRESS_CODE[sc.stress.type] : 0); s2.stress_day.push(sc.stress ? Math.min(sc.stress.day, GPU_S2_DAYS - 6) : -99); s2.stress_mag.push(sc.stress ? sc.stress.mag : 0); s2.forecast.push(false); }
  return { task: { C: cfgs.length, I: env.sites.length, S: scen.j0.length, days: GPU_DAYS, site, species, scen, weather: weatherBase(), forecast,
    stage2: { top: Math.min(GPU_S2_TOP, cfgs.length), S: S2N, days: GPU_S2_DAYS, scen: s2 }, calibration: { engine_survival_2y_by_mix_layout: probe, per_mix_only: MCZ, runs_each: 1, days: 730, weight: '(survival/0.9)^2, capped at 1' },
    configs: { cal: cfgCal, mix: (() => { const m = new Map(); return cfgs.map(c => { const k = mixKey(c); if (!m.has(k)) m.set(k, m.size); return m.get(k); }); })(), sp: A.map(a => a.sp), n: A.map(a => a.n), cost: A.map(a => a.cost), fence: cfgs.map(c => c.amend === 'fence' ? 1 : 0), treated: cfgs.map(c => c.amend === 'soil' ? 1 : 0) } }, combos: cfgs.length, keys: cfgs.map(c => ({ mix: c.mix, layout: c.layout, spacing: c.spacing, amend: c.amend })) };
}

// ── Lean belts: the fewest seedlings (then water and cost) that keep the dense plan's road protection and dune stability ──
// Every representative belt is simulated alone by the exact engine at several plant spacings, with and without a maintained fence.
// Monoculture penalty: when one species holds more than 70% of the plan's seedlings, the selection objective gains coef x (share - 0.70).
// At the default coefficient 0.15 a single-species plan costs at most 0.045 of an objective near 1, so survival, road protection and dune limits still dominate;
// a plan whose largest species is at or below 70% (for example three balanced species) is never penalised. Optional species targets add half the
// distance between the plan's shares and the requested ones. Priorities only re-weight seedlings, water and cost or tighten the road limit.
// MAX_SHARE: policy cap on the seedling share of any one species (default 50%, 40% when diversity is asked for); TR_MAX_SHARE=1 turns it off
const MAX_SHARE = process.env.TR_MAX_SHARE != null ? +process.env.TR_MAX_SHARE : 0.5;
const MONO = { T: 0.70, COEF: process.env.TR_MONO_COEF != null ? +process.env.TR_MONO_COEF : 0.15, TW: 0.5 };
function selOf(req) { const s = (req && req.sel) || {}, num = (v, lo, hi, d) => Number.isFinite(+v) && v !== null && v !== '' ? Math.min(hi, Math.max(lo, +v)) : d;
  const tg = s.targets && typeof s.targets === 'object' ? Object.fromEntries(Object.entries(s.targets).filter(([k, v]) => SPI[k] != null && +v > 0).map(([k, v]) => [k, Math.min(1, +v)])) : null, ts = tg ? Object.values(tg).reduce((a, v) => a + v, 0) : 0;
  return { coef: num(s.mono, 0, 1, MONO.COEF), targets: ts > 0 ? Object.fromEntries(Object.entries(tg).map(([k, v]) => [k, v / ts])) : null, prio: ['diversity', 'road', 'water', 'cost'].includes(s.prio) ? s.prio : null,
    fences: s.fences === 'on' || s.fences === 'off' ? s.fences : null, density: s.density === 'lower' || s.density === 'higher' ? s.density : null,
    maxShare: Math.min(num(s.max_share, 0.2, 1, MAX_SHARE), s.prio === 'diversity' && s.max_share == null ? 0.4 : 1),
    flowers: s.flowers === true || s.flowers === 'on', flowerShare: num(s.flower_share, 0.02, 0.3, 0.12) }; }
function sharesOf(bySp) { const tot = Object.values(bySp).reduce((a, v) => a + v, 0); return tot > 0 ? Object.fromEntries(Object.entries(bySp).map(([k, v]) => [k, v / tot])) : {}; }
function monoPen(shares, sel) { const v = Object.values(shares); if (!v.length) return 0; const top = Math.max(...v); let p = sel.coef * Math.max(0, top - MONO.T);
  if (sel.targets) { const ks = new Set(Object.keys(shares).concat(Object.keys(sel.targets))); let d = 0; for (const k of ks) d += Math.abs((shares[k] || 0) - (sel.targets[k] || 0)); p += MONO.TW * d / 2; }
  return p; }
function balanceOf(bySp, sel) { const sh = sharesOf(bySp), e = Object.entries(sh).sort((a, b) => b[1] - a[1]), top = e[0] || [null, 0];
  return { threshold_pct: MONO.T * 100, coefficient: sel.coef, max_species_share_pct: sel.maxShare < 1 ? Math.round(100 * sel.maxShare) : null, top_species: top[0], top_share_pct: Math.round(1000 * top[1]) / 10, shares_pct: Object.fromEntries(e.map(([k, v]) => [k, Math.round(1000 * v) / 10])), penalty: Math.round(1e4 * monoPen(sh, sel)) / 1e4, targets_pct: sel.targets ? Object.fromEntries(Object.entries(sel.targets).map(([k, v]) => [k, Math.round(1000 * v) / 10])) : null }; }
const LEAN = { ON: process.env.TR_LEAN !== '0', MULS: [1, 1.4, 1.5, 1.6, 1.7, 2, 2.5], SMALL_MULS: [1.4, 1.7, 2], ROAD_KEEP: 0.95, DUNE_KEEP: 0.9, Y5_KEEP: 0.9, SURV_DROP: 3, SCREEN: 3 };
function leanSite(env, cfg, mul, fence, only) { applyConfig(env, Object.assign({}, cfg, { spacing: mul })); const st = env.sites[0]; st.wbk = !!fence; if (fence) { const pw = cfg.mix.filter(k => PIONEER.has(k)); st.allow = (pw.includes('arta') ? ['arta'] : pw.length ? pw : cfg.mix).map(k => SPI[k]); } else if (!st.crestFence) { st.noFence = true; st.forceFence = false; } if (only) st.allow = [SPI[only]]; }
function leanRun(env, cfg, mul, fence, scs, only = null) {   // mean outcome of one belt option (only: the belt is planted with this species alone)
  const R = scs.map(sc => { leanSite(env, cfg, mul, fence, only); return runM(env, Object.assign({}, sc, { trackWater: true }), 1825); }), P = r => (r.plotsOut || [])[0], ok = R.filter(r => P(r)); if (ok.length * 2 < R.length) return null;
  const av = f => ok.reduce((a, r) => a + f(r), 0) / ok.length, ys = [1, 2, 3, 4, 5].map((_, y) => av(r => (((r._stY || [])[y] || [])[0] || [0, 0])[1]));
  return { mul, fence, only, sp: P(ok[0]).key, n0: Math.round(av(r => P(r).n0)), surv: av(r => P(r).n / P(r).n0), survs: ok.map(r => P(r).n / P(r).n0), st: ys, water: av(r => (r._plots[0] || {}).w || 0), cost: av(r => r.costs) };
}
function leanOptimise(geo, OPT0, keep, sel = selOf(null)) {
  const OPT = {}; for (const [k, os] of Object.entries(OPT0)) { let f = os; if (sel.fences) { const g = f.filter(o => !!o.fence === (sel.fences === 'on')); if (g.length) f = g; } if (sel.density) { const g = f.filter(o => sel.density === 'lower' ? o.mul >= 1.5 : o.mul <= 1.4); if (g.length) f = g; } OPT[k] = f; }   // a belt keeps at least one option   // OPT: representative belt id -> options. Returns the chosen option per belt
  const dw = b => b.eff != null ? b.eff : b.drift, B = geo.belts.belts.filter(b => (OPT[b.rep] || []).length), S = (geo.road_samples || []).filter((_, k) => k % 4 === 0), T = (grid.wind && grid.wind.T) || { x: 0.41, y: -0.91 }, tn = Math.hypot(T.x, T.y), tx = T.x / tn, ty = T.y / tn, SM = E.SHELTER_M || 2500, SX = E.SHELTER_MAX || 0.7, REACH = ROAD_PLAN_M + PLOT_R;
  const base = S.map(p => { const c = cellAt(p.la, p.lo); return (c >= 0 ? grid.drift[c] : 0) * (1 - (CANOPY ? canUpwind(p.la, p.lo, tx, ty).shelter : 0)) * (1 - OSM.bldUpwind(p.la, p.lo, tx, ty).shelter); });
  const K = [], W = B.map(() => []); let BT = 0;
  S.forEach((p, k) => { if (base[k] < E.STAB_T || (p.up_m != null && p.up_m < ROAD_CORR_MIN_M)) return; const kx = M_LAT * Math.cos(p.la * Math.PI / 180); let cv = false; const L = [];
    B.forEach((b, i) => { const e = (p.lo - b.lon) * kx, n = (p.la - b.lat) * M_LAT, d = Math.max(1, Math.hypot(e, n)), al = (e * tx + n * ty) / d; if (d <= REACH && (d < PLOT_R || al > 0.5)) cv = true; if (d <= SM && al > 0.5) L.push([i, 0.7 * al * Math.exp(-d / 1200)]); });
    if (!cv) return; const q = K.length; K.push(base[k] * p.len); BT += base[k] * p.len; for (const [i, w] of L) W[i].push([q, w]); });
  const ref = B.map(b => OPT[b.rep].find(o => o.mul === 1 && o.fence) || OPT[b.rep][0]), Dsum = B.reduce((a, b) => a + dw(b), 0), LN = new Float64Array(K.length * 5), WI = W.map(a => Int32Array.from(a, x => x[0])), FX = B.map((b, i) => new Map(OPT[b.rep].map(o => { const a = new Float64Array(W[i].length * 5); W[i].forEach(([, w], x) => { for (let y = 0; y < 5; y++) a[x * 5 + y] = 1 - w * o.st[y]; }); return [o, a]; })));   // sand share each belt lets through, per road sample and year
  const fill = C => { LN.fill(1); C.forEach((o, i) => { const a = FX[i].get(o); W[i].forEach(([q], x) => { for (let y = 0; y < 5; y++) LN[q * 5 + y] *= a[x * 5 + y]; }); }); };
  const road = () => { if (!BT) return 1; let s = 0; for (let q = 0; q < K.length; q++) for (let y = 0; y < 5; y++) s += K[q] * Math.min(SX, 1 - LN[q * 5 + y]); return s / (5 * BT); };
  const avg = o => o.st.reduce((a, v) => a + v, 0) / 5, tot = C => ({ seedlings: C.reduce((a, o) => a + o.n0, 0), water: C.reduce((a, o) => a + o.water, 0), cost: C.reduce((a, o) => a + o.cost, 0), dune: C.reduce((a, o, i) => a + avg(o) * dw(B[i]), 0) / Dsum, dune5: C.reduce((a, o, i) => a + o.st[4] * dw(B[i]), 0) / Dsum, fences: C.filter((o, i) => o.fence || B[i].steep).length });
  fill(ref); const R0 = tot(ref); R0.road = road(); const lim = { road: (sel.prio === 'road' ? Math.max(keep.ROAD_KEEP, 1) : keep.ROAD_KEEP) * R0.road, dune: keep.DUNE_KEEP * R0.dune, dune5: keep.Y5_KEEP * R0.dune5 };
  const wN = 1, wW = sel.prio === 'water' ? 2 : 1, wC = sel.prio === 'cost' ? 2 : 1, wS = wN + wW + wC;
  const J = o => (wN * o.n0 / R0.seedlings + wW * o.water / R0.water + wC * o.cost / R0.cost) / wS;   // equal weight (seedlings, water, cost) unless a priority doubles one
  const coefD = sel.prio === 'diversity' ? Math.max(sel.coef, 0.5) : sel.coef, SEL = Object.assign({}, sel, { coef: coefD }), spT = {}; let spN = 0;
  // monoculture penalty of the plan in spT; without species targets it is coef x max(0, top share - threshold), computed in one pass
  // (same sum order and the same division as sharesOf + monoPen, so the value is bit-identical; this runs for every option of every belt)
  const pen = () => { if (SEL.targets) return monoPen(sharesOf(spT), SEL); let tot = 0, top = -Infinity, n = 0; for (const k in spT) { const v = spT[k]; tot += v; if (v > top) top = v; n++; } return n && tot > 0 ? SEL.coef * Math.max(0, top / tot - MONO.T) : 0; }, setC = A => { for (const k in spT) delete spT[k]; spN = 0; A.forEach(o => { spT[o.sp] = (spT[o.sp] || 0) + o.n0; spN += o.n0; }); };
  let C = ref.slice(), best = { C: ref, T: R0, j: (setC(ref), 1 + pen()) }, lr = 1, ld = 1, l5 = 1;
  for (let it = 0; it < 60; it++) {   // Lagrangian: choose the best option belt by belt, then raise the price of whichever limit is broken
    fill(C); setC(C); for (let pass = 0; pass < 2; pass++) B.forEach((b, i) => { let bo = C[i], bj = Infinity; const old = C[i], fo = FX[i].get(old), w0 = WI[i], m = w0.length;
      spT[old.sp] -= old.n0; const pw = o => { spT[o.sp] = (spT[o.sp] || 0) + o.n0; const p = pen(); spT[o.sp] -= o.n0; return p; };   // the plan's penalty if this belt took option o
      for (const o of OPT[b.rep]) { if (FLOWER.has(o.sp)) continue; let s = 0; const fn = FX[i].get(o); for (let x = 0, z = 0; x < m; x++) { const q5 = w0[x] * 5, kq = K[w0[x]]; for (let y = 0; y < 5; y++, z++) { const v = 1 - LN[q5 + y] * fn[z] / fo[z]; s += kq * (v < SX ? v : SX); } }
        const v = J(o) + pw(o) - ld * avg(o) * dw(b) / Dsum - l5 * o.st[4] * dw(b) / Dsum - (BT ? lr * s / (5 * BT) : 0); if (v < bj - 1e-12) { bj = v; bo = o; } }
      spT[bo.sp] = (spT[bo.sp] || 0) + bo.n0;
      if (bo !== old) { const fn = FX[i].get(bo); for (let x = 0; x < m; x++) { const q = w0[x]; for (let y = 0; y < 5; y++) LN[q * 5 + y] *= fn[x * 5 + y] / fo[x * 5 + y]; } C[i] = bo; } });
    const t = tot(C); t.road = road(); setC(C); const bad = [t.road < lim.road - 1e-9, t.dune < lim.dune - 1e-9, t.dune5 < lim.dune5 - 1e-9], j = C.reduce((a, o) => a + J(o), 0) + pen();
    if (!bad.some(Boolean) && j < best.j) best = { C: C.slice(), T: t, j };
    lr *= bad[0] ? 1.3 : 0.93; ld *= bad[1] ? 1.3 : 0.93; l5 *= bad[2] ? 1.3 : 0.93; }
  const bySp = C0 => C0.reduce((a, o) => (a[o.sp] = (a[o.sp] || 0) + o.n0, a), {});
  // Species share cap (policy): while one species holds more than the cap, the belt where switching to another surviving species
  // loses the least dune stability (then the least seedlings, water and cost) is switched. The cap takes priority; the receipt says
  // whether the road and dune limits still hold afterwards.
  let cap = null;
  if (sel.maxShare < 1) { const C2 = best.C.slice(), share = () => { const s = bySp(C2), n = Object.values(s).reduce((a, v) => a + v, 0), top = Object.entries(s).sort((a, b) => b[1] - a[1])[0]; return { s, n, top }; };
    let moved = 0, x = share();
    while (x.top && x.top[1] / x.n > sel.maxShare + 1e-9) { let bi = -1, bo = null, bv = Infinity;
      B.forEach((b, i) => { const old = C2[i]; if (old.sp !== x.top[0]) return;
        for (const o of OPT[b.rep]) { if (o.sp === x.top[0] || FLOWER.has(o.sp)) continue; const ns = (x.s[o.sp] || 0) + o.n0, nn = x.n - old.n0 + o.n0; if (ns / nn > sel.maxShare + 1e-9) continue;   // the new species must stay under the cap too
          const v = (avg(old) - avg(o)) * dw(b) / Dsum * 100 + (J(o) - J(old)); if (v < bv) { bv = v; bi = i; bo = o; } } });
      if (bi < 0) break; C2[bi] = bo; moved++; x = share(); }
    fill(C2); const t2 = tot(C2); t2.road = road(); const ok = x.top ? x.top[1] / x.n <= sel.maxShare + 1e-9 : true;
    cap = { max_species_share_pct: Math.round(100 * sel.maxShare), met: ok, belts_switched: moved, top_species: x.top ? x.top[0] : null, top_share_pct: x.top ? Math.round(1000 * x.top[1] / x.n) / 10 : 0,
      limits_kept: t2.road >= lim.road - 1e-9 && t2.dune >= lim.dune - 1e-9 && t2.dune5 >= lim.dune5 - 1e-9, note: ok ? null : 'not enough surviving alternative species on these belts to reach the cap' };
    if (moved) best = { C: C2, T: t2, j: C2.reduce((a, o) => a + J(o), 0) + (setC(C2), pen()) }; }
  // Flower layer (asked for in the chat or the settings): sheltered belts that screened a flowering option switch to it, nearest
  // the road first, then least dune loss, rotating the flower species, until flowers reach the asked share of the seedlings.
  // A switch that breaks the road or dune limits is undone. Flowers never take a fenced crest belt or an exposed belt.
  let flw = null;
  if (sel.flowers) { const C3 = best.C.slice(), tot0 = () => C3.reduce((a, o) => a + o.n0, 0), used = {};
    const roadD = b => { let m = Infinity; const kx = M_LAT * Math.cos(b.lat * Math.PI / 180); for (const p of S) { const d = Math.hypot((p.lo - b.lon) * kx, (p.la - b.lat) * M_LAT); if (d < m) m = d; } return m; };
    const cand = B.map((b, i) => ({ i, b, fo: OPT[b.rep].filter(o => FLOWER.has(o.sp)) })).filter(c => c.fo.length).map(c => Object.assign(c, { rd: roadD(c.b) })).sort((p, q) => p.rd - q.rd);
    let fN = 0, sw = 0;
    for (const c of cand) { if (fN >= sel.flowerShare * tot0()) break; const old = C3[c.i];
      const o = c.fo.slice().sort((p, q) => (used[p.sp] || 0) - (used[q.sp] || 0) || q.surv - p.surv)[0]; C3[c.i] = o;
      fill(C3); const t3 = tot(C3); t3.road = road();
      if (t3.road < lim.road - 1e-9 || t3.dune < lim.dune - 1e-9 || t3.dune5 < lim.dune5 - 1e-9) { C3[c.i] = old; continue; }
      used[o.sp] = (used[o.sp] || 0) + 1; fN += o.n0; sw++; }
    fill(C3); const t3 = tot(C3), n3 = tot0(); t3.road = road();
    flw = { asked: true, share_target_pct: Math.round(100 * sel.flowerShare), share_pct: n3 ? Math.round(1000 * fN / n3) / 10 : 0, belts: sw, candidate_belts: cand.length, species: Object.keys(used),
      rule: 'sheltered back belts only (lowest 40% sand drift, no fenced crest), nearest the road first; road and dune limits kept', note: cand.length ? null : 'no sheltered belt here where a flowering plant survives as well as the dune species' };
    if (sw) best = { C: C3, T: t3, j: C3.reduce((a, o) => a + J(o), 0) + (setC(C3), pen()) }; }
  return { belts: B, chosen: best.C, ref: R0, lean: best.T, limits: lim, covered: K.length, balance: balanceOf(bySp(best.C), SEL), dense_balance: balanceOf(bySp(ref), SEL), species_cap: cap, flowers: flw };
}
// vary: besides the network's own choice, each belt is also tried with each other species of the winning mix at three spacings, so the
// selection can weigh species balance (monoculture penalty) against seedlings, water, cost, road protection and dune stability
const VARY_MULS = [1, 1.5, 2];
let LEAN_PG = null;   // progress callback of the running study while the lean screen runs on this thread
// forced-species belt runs (one species, own spacing and fence) do not depend on the winning mix, so they are kept per zone and belt:
// the run for the guessed plan, the run for the GPU winner and later studies of the same zone reuse them
const LRUN = new Map(), LRUN_MAX = 60000;
// native species tried on every belt when a share cap is set (ornamental and planted-palm species are left out)
const NATIVE_ALT = SPECIES.filter(s => !ORN.has(s.key) && s.key !== 'nakhl' && s.category !== 'flower' && SPM.RAINFED.has(s.key)).map(s => s.key);
function leanScreen(geo, cfg, ks, vary, wide, fl, zk = '') { let nb = 0;
  const ck = (i, k, m, f) => zk + '|' + JSON.stringify([geo.plots[i].belt_id, geo.sites[i].cell, geo.plots[i].ll || null, k, m, f, cfg.prep || null, cfg.amend || null, !!cfg.mixed, LEAN.SCREEN]);
  const runK = (i, e, m, f, k) => { const key = ck(i, k, m, f), cp = x => x && structuredClone(x); if (LRUN.has(key)) return cp(LRUN.get(key)); const r = leanRun(e, cfg, m, f, scs, k); if (LRUN.size >= LRUN_MAX) LRUN.delete(LRUN.keys().next().value); LRUN.set(key, cp(r)); return r; };
  const dOf = s => grid.drift[s.cell] || 0, dr = geo.sites.map(dOf).sort((a, b) => a - b), shelT = dr[Math.floor(0.4 * (dr.length - 1))] || 0;   // sheltered = drift in the lowest 40% of the zone's belts
  const scs = stratified(24).filter((_, i) => i % Math.round(24 / LEAN.SCREEN) === 0), O = {};
  for (const i of ks) { const e = mkEnv([geo.sites[i]], [geo.plots[i]]), fs = geo.plots[i].crest_fence ? [1] : [0, 1], o = LEAN.MULS.flatMap(m => fs.map(f => leanRun(e, cfg, m, f, scs))).filter(Boolean);
    if (vary) { const seen = new Set(o.map(x => x.sp)), alt = [...new Set((wide ? cfg.mix.concat(NATIVE_ALT) : cfg.mix).concat(fl && !geo.plots[i].crest_fence && dOf(geo.sites[i]) <= shelT ? FLOWER_SP : []))].filter(k => !seen.has(k) && !ORN.has(k) && (k !== 'nakhl' || palmOk(e.sites[0])));
      const s0 = Math.max(0, ...o.map(x => x.surv));   // a species option must survive about as well as the belt's best option (within LEAN.SURV_DROP points)
      const fit = r => r && r.sp === k0 && r.surv >= s0 - LEAN.SURV_DROP / 100; let k0 = null;
      for (const k of alt) { k0 = k; const first = runK(i, e, VARY_MULS[0], fs[0], k); if (!fit(first)) continue; o.push(first);   // one trial first: a species that does not survive here is not tried at other spacings
        for (const m of VARY_MULS) for (const f of fs) { if (m === VARY_MULS[0] && f === fs[0]) continue; const r = runK(i, e, m, f, k); if (fit(r)) o.push(r); } } }
    O[geo.plots[i].belt_id] = o; if (LEAN_PG) LEAN_PG(2 * ++nb, 2 * ks.length, 'screen'); }
  return O; }
const leanCfg = c => Object.assign({}, c, { spacing: 1, amend: 'none', lean: true }), LZC = new Map();   // LZC: chosen belts per zone and winner
function leanZone(req, geo, cfg) { const k = JSON.stringify([zreqOf(req), cfg, selOf(req)]); if (!LZC.has(k)) { if (LZC.size >= 6) LZC.delete(LZC.keys().next().value); LZC.set(k, leanZone1(req, geo, cfg)); } const L = LZC.get(k); return L && Object.assign({}, L, { req: Object.assign({}, req, { zone: L.req.zone }) }); }
function leanZone1(req, geo, cfg) {   // screens the options on both threads, optimises, and rebuilds the zone with one simulated representative per (stratum, option)
  const LT0 = Date.now();
  const zk = JSON.stringify(zreqOf(req)), all = geo.sites.map((s, i) => i), SV = selOf(req), vary = SV.coef > 0 || !!SV.targets || SV.prio === 'diversity' || SV.maxShare < 1 || SV.flowers, fl = SV.flowers, wide = SV.maxShare < 1 || SV.prio === 'diversity', [a, b] = callHelper({ op: 'lean', zreq: zreqOf(req), cfg, vary, wide, fl, ks: all.filter(i => i % 2) }, () => leanScreen(geo, cfg, all.filter(i => i % 2 === 0), vary, wide, fl, zk)), OPT = Object.assign({}, a, b || leanScreen(geo, cfg, all.filter(i => i % 2), vary, wide, fl, zk));
  const LT = { screen_ms: Date.now() - LT0 }; let lt = Date.now(); if (LEAN_PG) LEAN_PG(0, 1, 'optimise');
  if (!Object.values(OPT).some(o => o.length)) return null; const z = leanOptimise(geo, OPT, LEAN, selOf(req)), G = new Map(); LT.optimise_ms = Date.now() - lt; lt = Date.now();
  z.belts.forEach((x, i) => { const o = z.chosen[i], k = x.rep + '|' + o.mul + '|' + o.fence + '|' + (o.only || ''); (G.get(k) || G.set(k, { o, rep: x.rep, m: [] }).get(k)).m.push(x); });
  const groups = [...G.values()].map(g => { const md = g.m.map(x => x.drift).sort((p, q) => p - q)[g.m.length >> 1]; g.c = g.m.slice().sort((p, q) => (q.id === g.rep) - (p.id === g.rep) || Math.abs(p.drift - md) - Math.abs(q.drift - md)); g.k = 0; return g; });
  // a stand-in belt must itself be plantable and planted by the network in most verification scenarios; a group with none left is not planted
  let live = groups; const scs = stratified(24), tested = new Map(), k0 = l => l.o.mul + '|' + l.o.fence + '|' + (l.o.only || '');
  for (let t = 0; t < 8 && live.length; t++) {
    const zone = Object.assign({}, req.zone, { lean: live.map(g => ({ id: g.c[g.k].id, mul: g.o.mul, fence: g.o.fence, ...(g.o.only ? { sp: g.o.only } : {}), m: g.m.map(x => x.id) })) }), r2 = Object.assign({}, req, { zone }), g2 = geoFor(r2), at = new Map(g2.plots.map((p, i) => [p.belt_id, i]));
    // first round: the runs that answer this question are the same five-year runs the final verification needs, so they are made once (on both threads) and reused there;
    // a belt's first planting does not depend on what happens after day 400
    if (t === 0 && memoOn && cfg.amend !== 'soil' && g2.sites.length) { let nv = 0; const V = verifyPar(envFor(zreqOf(r2)), r2, [leanCfg(cfg)], scs, 1825, () => { if (LEAN_PG) LEAN_PG(Math.min(scs.length, 2 * ++nv), scs.length, 'standin'); }).runs[0];
      for (const g of live) { const i = at.get(g.c[g.k].id); if (i != null) tested.set(g.c[g.k].id + '|' + k0(g), V.filter(r => r._plots.some(p => p.idx === i && p.day < 400)).length * 2 > scs.length); } }
    const bad = live.filter(g => { const id = g.c[g.k].id, i = at.get(id); if (i == null) return true; const k = id + '|' + k0(g); if (!tested.has(k)) { const e = mkEnv([g2.sites[i]], [g2.plots[i]]); tested.set(k, scs.filter(sc => { leanSite(e, cfg, g.o.mul, g.o.fence, g.o.only); return run(e, sc, 400).plantedSites; }).length * 2 > scs.length); } return !tested.get(k); });
    if (!bad.length) { const on = new Set(live.flatMap(g => g.m)), off = z.belts.filter(x => !on.has(x)).length; LT.standin_ms = Date.now() - lt; LT.rounds = t + 1; console.log('lean timing', JSON.stringify(LT)); return { req: r2, geo: g2, z, dropped: off }; }
    bad.forEach(g => g.k++); live = live.filter(g => g.k < g.c.length); }
  return null;
}
function soloRun(env, sc, days) {   // belts are far apart, so each representative runs alone; totals are weighted by the number of belts it stands for
  const R = env.solo.map(e => runM(e, sc, days)), w = env.sites.map(st => st.lean.count), sum = f => R.reduce((a, r, i) => a + w[i] * f(r, i), 0), P = r => (r.plotsOut || [])[0], n0 = sum(r => P(r) ? P(r).n0 : 0), W = sum((r, i) => env.sites[i].site.drift), at = (a, i) => (a || []).map(x => Object.assign({}, x, { idx: i })), causes = {};
  R.forEach((r, i) => { for (const [c, v] of Object.entries(r.causes || {})) causes[c] = (causes[c] || 0) + w[i] * v; }); const m = f => R.reduce((a, r) => a + f(r), 0) / R.length;
  return { fitness: m(r => r.fitness), wue: m(r => r.wue), plantedSites: R.filter(r => r.plantedSites).length, surv: n0 ? sum(r => P(r) ? P(r).n : 0) / n0 : 0, water: sum(r => r.water), costs: sum(r => r.costs), dunesStab: sum((r, i) => env.sites[i].site.drift * (r.dunesStab || 0)) / W, driftRed: sum((r, i) => env.sites[i].site.drift * (r.driftRed || 0)) / W,
    valid: R.every(r => r.valid), plotsOut: R.flatMap((r, i) => at(r.plotsOut, i)), _plots: R.flatMap((r, i) => at(r._plots, i)), _go: Object.fromEntries(R.flatMap((r, i) => 0 in r._go ? [[i, r._go[0]]] : [])), _stY: [0, 1, 2, 3, 4].map(y => R.flatMap((r, i) => ((r._stY || [])[y] || []).map(([, s]) => [i, s]))), _days: days, causes,
    chaos: { floods: m(r => (r.chaos && r.chaos.floods) || 0), scour: m(r => (r.chaos && r.chaos.scour) || 0) }, bankrupt: Math.max(...R.map(r => r.bankrupt || 0)), violated: [...new Set(R.flatMap(r => r.violated || []))] };
}
const duneOf = (env, runs) => { let s = 0, s5 = 0, n = 0; const D = env.sites.reduce((a, st) => a + st.site.drift, 0) || 1; for (const r of runs) { const Y = (r._stY || []).map(sn => sn.reduce((a, [i, v]) => a + v * env.sites[i].site.drift, 0) / D); if (!Y.length) continue; n++; s += Y.reduce((a, v) => a + v, 0) / Y.length; s5 += Y[Y.length - 1]; } return n ? [s / n, s5 / n] : [0, 0]; };   // drift-weighted plot stability: five-year mean and year 5
// -- Job: configuration sweep by successive halving, then a stress test of the winner over thousands of scenarios --

// -- Parallel verification on the two server cores: a helper thread runs half of each batch with the same code and environment (runs are independent: genome and soil are rebuilt on every run) --
const WT = require('worker_threads');
const IS_HELPER = !WT.isMainThread && !!(WT.workerData && WT.workerData.helper);
let HELP = null;
function helper() {
  if (HELP !== null) return HELP;
  if (IS_HELPER || WT.isMainThread || process.env.TR_NO_HELPER) return HELP = false;
  try { const { port1, port2 } = new WT.MessageChannel(), flag = new Int32Array(new SharedArrayBuffer(4));
    const w = new WT.Worker(__filename, { workerData: { helper: true, port: port2, flag: flag.buffer, cancel: CANCEL && CANCEL.buffer }, transferList: [port2] });
    w.on('error', e => { console.error('helper', e.message); HELP = false; }); w.on('exit', () => { HELP = false; });
    return HELP = { w, port: port1, flag }; } catch (e) { return HELP = false; }
}
function callHelper(task, local) {   // Sends half the work to the helper, runs the local half, then waits (synchronously) for the helper's reply
  const H = helper(); if (!H) return [local(), null];
  Atomics.store(H.flag, 0, 0); H.port.postMessage(task); let mine, fail = null; try { mine = local(); } catch (e) { fail = e; }   // always collect the helper's reply, even after an error, so it cannot be mistaken for the next one
  const t0 = Date.now(); while (Atomics.load(H.flag, 0) === 0 && Date.now() - t0 < 15 * 60e3) Atomics.wait(H.flag, 0, 0, 500);
  const m = WT.receiveMessageOnPort(H.port); if (fail) throw fail; if (m && m.message && m.message.err === 'cancelled') throw new Error('cancelled'); if (!m || !m.message || m.message.err) { console.error('helper failed', m && m.message && m.message.err); return [mine, null]; }
  return [mine, m.message.ok];
}
// ── Advisory R&D lab: one technique x scenarios, five years, weather conditioned on the zone's live forecast ──
const LAB_DAYS = 1825;
function labRun(env, cfg, fc, k, pulse) {
  applyConfig(env, cfg); const sc = scenario(70000 + k), y = HIST_YEARS[(k * 7 + 3) % HIST_YEARS.length];
  for (const st of env.sites) { const s = st._soil; if ('gwec' in s) st.site.gwec = s.gwec * sc.gwecMul; if ('gwec0' in s) st.site.gwec0 = s.gwec0 * sc.gwecMul; if ('gwd' in s) st.site.gwd = s.gwd * sc.gwdMul; if ('gwd0' in s) st.site.gwd0 = s.gwd0 * sc.gwdMul; if ('ec0' in s) st.site.ec0 = s.ec0 * sc.ecMul; }
  const g = Genome.fromJSON(B.hof); g._net = null; env._pulse = pulse || 0;
  try {
    const opts = { days: LAB_DAYS, window: y, seed: sc.seed, strategy: strat() }; if (fc && fc.time) opts.W = forecastWeather(fc, y, LAB_DAYS);
    const R = env.start(x => g.activate(x), opts);
    while (R.d < R.days) { if (sc.stress && R.d === sc.stress.day) R.force = { type: sc.stress.type, mag: sc.stress.mag }; env.day(R); }
    const r = env.finish(R); let n0 = 0, n = 0; for (const t of r.plotsOut || []) { n0 += t.n0 || 0; n += Math.max(0, t.n || 0); }
    return { surv: r.surv || 0, stab: 0.5 * (r.driftRed || 0) + 0.5 * (r.dunesStab || 0), drift: r.driftRed || 0, dunes: r.dunesStab || 0, water: r.water || 0, alive: n, planted: n0, valid: !!r.valid, cost: r.costs || 0 };
  } finally { env._pulse = 0; for (const st of env.sites) Object.assign(st.site, st._soil); }
}
function labVariant(m) {
  const env = envFor(m.zreq), ks = m.ks || [0, 1, 2, 3], h = Math.ceil(ks.length / 2), mineK = ks.slice(0, h), otherK = ks.slice(h);
  const [mine, other] = callHelper({ op: 'lab', zreq: m.zreq, cfg: m.cfg, fc: m.fc, ks: otherK, pulse: m.pulse }, () => mineK.map(k => labRun(env, m.cfg, m.fc, k, m.pulse)));
  return mine.concat(other || otherK.map(k => labRun(env, m.cfg, m.fc, k, m.pulse)));
}
const pack = r => ({ fitness: r.fitness, wue: r.wue, plantedSites: r.plantedSites, surv: r.surv, water: r.water, costs: r.costs, dunesStab: r.dunesStab, driftRed: r.driftRed, valid: r.valid, _stress: !!r._stress,
  plotsOut: (r.plotsOut || []).map(t => ({ idx: t.idx, cell: t.cell, key: t.key, n0: t.n0, n: t.n, health: t.health, fence: t.fence, stab: t.stab })), _go: r._go, _plots: r._plots, _stY: r._stY, causes: r.causes,
  chaos: r.chaos ? { floods: r.chaos.floods || 0, scour: r.chaos.scour || 0 } : null, bankrupt: r.bankrupt || 0, violated: r.violated || [] });
// Stratified scenarios: all historical climate windows equally (including extreme years), soil multipliers by Latin square, and 15% forced crises rotating through their types
function stratified(n) {
  const nY = Y1 - Y0 + 1, r = rng32(7331 + n), perm = () => { const a = Array.from({ length: n }, (_, i) => i); for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const pa = perm(), pb = perm(), pc = perm(), q = (p, i) => (p[i] + r()) / n, nStress = Math.round(n * 0.15), sStep = n / Math.max(1, nStress); let cr = 0;
  return Array.from({ length: n }, (_, i) => { const stressed = nStress && Math.floor((i + 1) / sStep) > Math.floor(i / sStep);
    return { i: 'S' + i, window: Y0 + Math.floor((i * nY) / n) % nY, seed: 900000 + i * 7919, gwecMul: 0.8 + q(pa, i) * 0.45, gwdMul: 0.85 + q(pb, i) * 0.3, ecMul: 0.85 + q(pc, i) * 0.35,
      stress: stressed ? { type: CR_K[cr++ % CR_K.length], day: 60 + Math.floor(r() * 1400), mag: 1 + r() } : null }; });
}
const ENVC = new Map(), zoneEnv = geo => { const e = mkEnv(geo.sites, geo.plots); if (geo.plots && geo.plots.length && geo.plots[0].lean) e.solo = geo.sites.map((s, i) => mkEnv([s], [geo.plots[i]])); return e; };
function envFor(zreq) { const k = JSON.stringify(zreq); if (!ENVC.has(k)) { if (ENVC.size > 4) ENVC.clear(); ENVC.set(k, zoneEnv(geoFor(zreq))); } return ENVC.get(k); }
const zreqOf = req => ({ zone: req.zone || null, terrain: req.terrain || null, n: req.n || null });
function vruns(env, cfgs, scs, days, tick) { return cfgs.map(cfg => { applyConfig(env, cfg); return scs.map(sc => { const r = runM(env, Object.assign({}, sc, { trackWater: true }), days); r._stress = !!sc.stress; tick && tick(); return pack(r); }); }); }
function verifyPar(env, req, cfgs, scs, days, tick) {   // Returns each configuration's runs in scenario order
  // a stratified scenario always goes to the same thread, so each thread finds its own finished runs again
  const num = scs.map((s, i) => /^S\d+$/.test(String(s.i)) ? (+String(s.i).slice(1) >> 2) & 1 : i >= Math.ceil(scs.length / 2) ? 1 : 0), A = scs.filter((_, i) => !num[i]), Bh = scs.filter((_, i) => num[i]);
  const [mine, theirs] = callHelper({ op: 'vruns', zreq: zreqOf(req), cfgs, scs: Bh, days }, () => vruns(env, cfgs, A, days, tick));
  const rest = theirs || vruns(env, cfgs, Bh, days, tick), join = (a, b) => { let x = 0, y = 0; return num.map(v => v ? b[y++] : a[x++]); }; return { runs: cfgs.map((_, q) => join(mine[q], rest[q])), remote: theirs ? Bh.length * cfgs.length : 0 };
}
function fpart(env, cfg, fc, ks, CAL) { const F = forecastStage(env, cfg, fc, 0, () => { }, CAL, ks); return { L: F.L.map(z => ({ l: Array.from(z.l), c: Array.from(z.c) })), plantDays: F.plantDays, fence: Array.from(F.fence), n: F.n, days: F.days, surv: F.surv, spSurv: F.spSurv }; }
const FCC = new Map();
function forecastPar(env, req, cfg, fc, nScen, CAL, tick) {
  const key = sha(JSON.stringify([zreqOf(req), cfg, Object.entries(fc).filter(([k]) => k !== '_t' && k !== 'fetched_at'), nScen, CAL && Object.assign({}, CAL, { starts: [...CAL.starts] })]));
  if (!FCC.has(key)) { if (FCC.size >= 6) FCC.delete(FCC.keys().next().value); FCC.set(key, forecastPar1(env, req, cfg, fc, nScen, CAL, tick)); }
  else for (let k = 0; k < nScen - FCC.get(key).remote; k++) tick();   // the same tracks are counted as run on this thread
  return structuredClone(FCC.get(key));
}
function forecastPar1(env, req, cfg, fc, nScen, CAL, tick) {
  const ks = Array.from({ length: nScen }, (_, q) => q), A = ks.filter(k => k % 2 === 0), Bk = ks.filter(k => k % 2 === 1);
  const [F, R0] = callHelper({ op: 'fruns', zreq: zreqOf(req), cfg, fc, ks: Bk, CAL }, () => forecastStage(env, cfg, fc, 0, tick, CAL, A));
  const R = R0 || fpart(env, cfg, fc, Bk, CAL);
  R.L.forEach((z, i) => { for (let d = 0; d < F.days; d++) { F.L[i].l[d] += z.l[d]; F.L[i].c[d] += z.c[d]; } });
  for (const [k, a] of Object.entries(R.plantDays)) F.plantDays[k] = (F.plantDays[k] || []).concat(a);
  R.fence.forEach((v, i) => F.fence[i] += v); F.n += R.n; F.surv = F.surv.concat(R.surv);
  for (const [k, q] of Object.entries(R.spSurv)) { const z = F.spSurv[k] = F.spSurv[k] || { n0: 0, n: 0 }; z.n0 += q.n0; z.n += q.n; }
  return Object.assign(F, { remote: R0 ? Bk.length : 0 });
}
function probePar(env, req, keys) {   // Screening calibration (two-year survival per species mix x pattern) split across both cores
  const one = (e, ks) => { const o = {}; for (const c of ks) { applyConfig(e, { mix: c.mix, layout: c.layout, spacing: 1, amend: 'none' }); const r = run(e, scenario(60000), 730); let n0 = 0, n = 0; for (const t of r.plotsOut || []) { n0 += t.n0; n += t.n; } o[mixKey(c) + '|' + c.layout] = n0 ? Math.round(1000 * n / n0) / 1000 : 0; } return o; };
  const h = Math.ceil(keys.length / 2), [a, b] = callHelper({ op: 'probe', zreq: zreqOf(req), keys: keys.slice(h) }, () => one(env, keys.slice(0, h)));
  return Object.assign(a, b || one(env, keys.slice(h)));
}
const BUDGET = { s1: +(process.env.TR_S1 || 3), s1Days: 730, s2Top: 16, s2: +(process.env.TR_S2 || 30), s3Top: 3, s3: +(process.env.TR_S3 || 100), final: +(process.env.TR_VERIFY || 320), verify: +(process.env.TR_VERIFY || 320), preview: 6, previewForecast: 8, rank: +(process.env.TR_RANK || 128), prepN: +(process.env.TR_PREP || 64), survT: 60, forecast: +(process.env.TR_FORECAST || 90), lockedFinal: +(process.env.TR_FINAL_LOCKED || 2000) };
function devLabel(d, pv, ms) {   // Stamp with actual timings: GPU time (stages 1 and 2) plus server verification time
  if (!d) return { kind: 'server_cpu', label: 'Server CPU Fallback' };
  if (d.kind !== 'pc_gpu' && d.kind !== 'cpu_test_worker') return Object.assign({}, d, { server_ms: ms });
  const name = d.kind === 'pc_gpu' ? String(d.gpu_device || 'GPU').replace(/^NVIDIA GeForce /, '') : 'CPU test worker';
  return Object.assign({}, d, { server_ms: ms, label: `${name} (${Math.round(d.total_ms)} ms) + ${pv ? 'preliminary' : 'parallel'} server verification (${ms} ms)` });
}
// While the GPU ranks the plans the processor would sit idle. warm() runs the exact verification for the plan most likely to win;
// the finished runs stay in the caches above. The GPU still decides: for another winner these runs are simply not used.
const planOf = c => [c.mix.slice().sort().join('+'), c.layout, c.spacing, c.amend].join('|');
function warm(req, guess, progress) {
  const locked = Array.isArray(req.species) && req.species.length ? req.species.filter(k => SPI[k] != null) : null, geo = geoFor(req); if (!geo.sites.length || (geo.corridor && geo.corridor.multi)) return null;
  const AES = !!(geo.mode && geo.mode.mode === 'aesthetic'), cfgs = configs(locked, AES, geo.corridor ? COR_SHADE : AES_SHADE, (geo.mode && geo.mode.flower && geo.mode.flower.key) || 'ward', !!(geo.mode && geo.mode.mode === 'mixed'));
  for (const g of guess || []) { const k = cfgs.findIndex(c => mixKey(c) === mixKey(g) && c.layout === g.layout && c.spacing === g.spacing && c.amend === g.amend); if (k < 0) continue;
    const n = Math.min(GPU_S2_TOP, cfgs.length), idx = [k, ...cfgs.map((_, i) => i).filter(i => i !== k)].slice(0, n), one = idx.map((_, i) => i ? 0 : 1), scores = cfgs.map((_, i) => i === k ? 1 : 0);
    job(Object.assign({}, req, { mode: 'full', warm: true, device: null, gpu: { scores, s2: { idx, scores: one, surv: one, p10: one, scenarios: 0, days: 0 } } }), p => { if (p && p.stage != null) progress(Object.assign({}, p, { warm_of: planOf(cfgs[k]) })); }); progress({ warmed: planOf(cfgs[k]) }); }
  return { done: true };
}
function job(req, progress) {
  const t0 = Date.now();
  const locked = Array.isArray(req.species) && req.species.length ? req.species.filter(k => SPI[k] != null) : null;
  let geo = geoFor(req);   // memoised: the same zone was already built for the GPU payload
  if (!geo.sites.length) return { error: 'no_valid_points', geo };
  let env = zoneEnv(geo), nS = env.sites.length; const base = baseline();
  const AES = !!(geo.mode && geo.mode.mode === 'aesthetic'), cfgs = configs(locked, AES, geo.corridor ? COR_SHADE : AES_SHADE, (geo.mode && geo.mode.flower && geo.mode.flower.key) || 'ward', !!(geo.mode && geo.mode.mode === 'mixed')), PV = req.mode === 'preview', LG = !PV && !geo.corridor && (geo.area_km2 || 0) * 1e6 > LARGE_M2, FS = !PV && !!(req.gpu && req.gpu.s2 && Array.isArray(req.gpu.s2.idx) && req.gpu.s2.idx.length), MC = FS && !!(geo.corridor && geo.corridor.multi), VN = PV ? BUDGET.preview : MC ? MULTI_BUDGET.verify : FS ? ZONE_BUDGET.verify : LG ? LARGE_BUDGET.verify : BUDGET.verify, FCN = PV ? BUDGET.previewForecast : MC ? MULTI_BUDGET.forecast : FS ? ZONE_BUDGET.forecast : LG ? LARGE_BUDGET.forecast : BUDGET.forecast, SCS = stratified(VN), RN = PV || FS ? VN : LG ? LARGE_BUDGET.rank : BUDGET.rank, SCR = PV ? SCS : stratified(RN), TN = PV ? VN : MC ? MULTI_BUDGET.prepN : FS ? ZONE_BUDGET.prepN : LG ? LARGE_BUDGET.prepN : BUDGET.prepN, TSTEP = Math.max(1, Math.round(VN / TN)); let finalN = VN; const tV = Date.now(), PH = {}, ph = k => { PH[k] = Date.now() - tV; };
  const fc = req.forecast && req.forecast.time && req.forecast.time.length ? req.forecast : null;
  const G = req.gpu && Array.isArray(req.gpu.scores) && req.gpu.scores.length === cfgs.length ? req.gpu : null;
  const G2 = G && G.s2 && Array.isArray(G.s2.idx) && G.s2.idx.length >= Math.min(BUDGET.s3Top, cfgs.length) ? G.s2 : null;
  const plan = [G ? 0 : cfgs.length * BUDGET.s1, G2 ? 0 : Math.min(BUDGET.s2Top, cfgs.length) * BUDGET.s2, FS ? 0 : Math.min(BUDGET.s3Top, cfgs.length) * RN, PREPS.length * TN + (VN - TN), fc ? FCN : 0];
  const total = plan.reduce((a, b) => a + b, 0); let done = 0, lastP = 0;
  const tick = (stage, label) => { done++; const now = Date.now(); if (now - lastP > 700) { lastP = now; progress({ stage, label, done, total, elapsed_s: Math.round((now - t0) / 1000) }); } };
  const evalCfg = (cfg, from, n, days, stage, label) => { applyConfig(env, cfg); const rs = []; for (let k = 0; k < n; k++) { const sc = scenario(from + k); const r = run(env, sc, days); r._stress = !!sc.stress; rs.push(r); tick(stage, label); } return rs; };
  // Stage 1: all configurations x short scenarios (two years)
  let S1 = G ? cfgs.map((cfg, k) => ({ cfg, k, s1: { fitness: G.scores[k], gpu: true, water: G.water_m3_site ? G.water_m3_site[k] : 0 } })) : cfgs.map((cfg, k) => ({ cfg, k, s1: summarize(evalCfg(cfg, 1000, BUDGET.s1, BUDGET.s1Days, 1, `غربلة ${cfgs.length} تركيبة`), nS) }));
  S1.sort((a, b) => b.s1.fitness - a.s1.fitness);
  // Stage 2: the best x full scenarios (5 years)
  // With the worker: stage 2 (top 16 x 1000) was computed on the GPU and is used for ranking only; otherwise it is computed here with the full engine
  const byK = new Map(S1.map(x => [x.k, x]));
  let S2 = G2 ? G2.idx.map((k, q) => Object.assign(byK.get(k), { s2: { gpu: true, n: G2.scenarios, horizon_days: G2.days, fitness: G2.scores[q], survival_pct: r1(100 * G2.surv[q]), p10_survival_pct: G2.p10 ? r1(100 * G2.p10[q]) : null } }))
    : (G ? (() => { const mk = new Map(), ids = cfgs.map(c => { const k = mixKey(c); if (!mk.has(k)) mk.set(k, mk.size); return mk.get(k); }); return poolTop(G.scores, ids, Math.min(BUDGET.s2Top, cfgs.length)).map(k => byK.get(k)); })() : S1.slice(0, BUDGET.s2Top)).map(x => Object.assign(x, { s2: summarize(evalCfg(x.cfg, 20000, BUDGET.s2, 1825, 2, `تنقيح أفضل ${Math.min(BUDGET.s2Top, S1.length)}`), nS) }));
  S2 = pickEff(S2, x => x.s2.gpu ? { perf: x.s1.gpu && G.cover ? gpuPerf(x.s2.survival_pct / 100, G.cover[x.k], G.stab[x.k]) : x.s2.fitness, water: x.s1.water || 0, cost: 0 } : { perf: x.s2.perf, water: x.s2.water_m3, cost: x.s2.cost_aed });   // Moderate rationing instead of a water-weighted fitness ranking
  let rankAgree = null;
  if (G && !G2 && S2.length > 2) { const rk = a => { const o = a.map((v, i) => [v, i]).sort((x, y) => y[0] - x[0]), r = new Array(a.length); o.forEach((p, q) => r[p[1]] = q); return r; };
    const ga = rk(S2.map(x => x.s1.fitness)), ea = rk(S2.map(x => x.s2.fitness)), n = S2.length; rankAgree = r3(1 - 6 * ga.reduce((a, g, i) => a + (g - ea[i]) ** 2, 0) / (n * (n * n - 1))); }
  // Stage 3: finalists x more scenarios
  // Stage 3: top 3 x stratified scenarios with the full engine on the two server cores; the winner's own runs are aggregated per site (no separate fourth stage)
  // Multi-corridor fast path: the GPU stage-2 ranking (top 16 x 1000 scenarios over all corridors in one batch) picks the winner; no server-side finalist loop
  ph('setup'); let top3 = S2.slice(0, FS ? 1 : BUDGET.s3Top), VR = FS ? { runs: [[]], remote: 0 } : verifyPar(env, req, top3.map(x => x.cfg), SCR, 1825, () => tick(3, `${PV ? 'تحقق أولي' : 'تحقق متوازٍ'}: أفضل ${top3.length} × ${RN} سيناريو طبقي`));
  ph('verify'); done += VR.remote; if (!FS) top3.forEach((x, q) => { x._runs = VR.runs[q]; x.s3 = summarize(x._runs, nS); });
  let MCS = null;   // multi-corridor finalist screen: survival gate, then equal weight on verified survival and cumulative road protection when roads are threatened
  if (MC && MULTI_BUDGET.screen > 1 && S2.length > 1) {
    const seen = new Set(), cand = []; for (const x of S2) { const k = mixKey(x.cfg) + '|' + x.cfg.layout; if (seen.has(k)) continue; seen.add(k); cand.push(x); if (cand.length >= MULTI_BUDGET.screen) break; }
    const SCq = SCS.filter((_, i) => i % TSTEP === 0), VQ = verifyPar(env, req, cand.map(x => x.cfg), SCq, 1825, () => tick(3, `فحص أفضل ${cand.length} مرشحين من GPU × ${SCq.length} سيناريو`)); done += VQ.remote;
    const roadOn = !!(geo.road_samples && geo.road_samples.length && geo.mode && (geo.mode.parts || []).some(p => p.mode === 'protect'));
    const sc = cand.map((x, q) => { const m = summarize(VQ.runs[q], nS), rd = roadOn ? roadDrift(env, geo, VQ.runs[q]) : null; return { x, surv: m.survival_pct, perf: m.perf, road: rd && rd.applies ? rd.reduction_pct : null, thr: rd ? rd.exposed_length_m : 0 }; });
    const ok = sc.filter(s => s.surv >= BUDGET.survT), pool = ok.length ? ok : sc, useRoad = roadOn && sc.some(s => s.thr > 0), key = s => useRoad ? 0.5 * s.surv + 0.5 * (s.road || 0) : s.perf;
    const pick = pool.reduce((a, s) => key(s) > key(a) ? s : a, pool[0]);
    MCS = { scenarios: SCq.length, rule: useRoad ? 'survival gate, then 0.5 x survival + 0.5 x cumulative road protection' : 'survival gate, then engine performance', candidates: sc.map(s => ({ name: cfgName(s.x.cfg), gpu_rank: S2.indexOf(s.x) + 1, survival_pct: s.surv, road_reduction_pct: s.road, perf: s.perf, chosen: s === pick })) };
    top3 = [pick.x];
  }
  let S3 = top3;
  const gpuOrder3 = S3.map(x => x.k);
  if (!FS) S3 = pickEff(S3, x => ({ perf: x.s3.perf, water: x.s3.water_m3, cost: x.s3.cost_aed }));
  const topP = FS ? S3[0] : S3.reduce((a, x) => x.s3.perf > a.s3.perf ? x : a, S3[0]), EFF = { tolerance_pct: EFF_TOL * 100, hard_caps: false,
    rule_ar: 'ترشيد معتدل للمياه والكلفة: تُختار التركيبة الأعلى أداءً (البقاء والتغطية والتثبيت)، وإذا تقاربت تركيبات ضمن 3٪ من أفضل أداء تُفضَّل الأقل ماءً وكلفة. لا سقف للماء أو الميزانية يحجب قطعة أو يؤجل زراعتها.',
    efficient_pick: topP !== S3[0], vs_top: topP !== S3[0] ? { name: cfgName(topP.cfg), perf: topP.s3.perf, water_m3: topP.s3.water_m3, cost_aed: topP.s3.cost_aed } : null };
  const win = S3[0]; let LEANR = null; const pick = { mix: win.cfg.mix, layout: win.cfg.layout, spacing: win.cfg.spacing, amend: win.cfg.amend };   // the GPU's choice, before belt or spacing changes
  // Lean belts (large zones): spacing and fences chosen belt by belt; every later step, including verification, runs on that plan
  if (LEAN.ON && req.lean !== false && geo.belts && !AES && !PV) { LEAN_PG = (d, n, part) => { const now = Date.now(); if (now - lastP > 700 || d === n || d === 0) { lastP = now; const label = part === 'screen' ? `خطة الحد الأدنى: موازنة الأنواع والتباعد لكل شريط (${d} من ${n})` : part === 'optimise' ? 'خطة الحد الأدنى: اختيار أقل خطة تحقق حدود الطريق والكثبان وسقف الأنواع' : `خطة الحد الأدنى: تحقق خمس سنوات من الأشرطة الممثلة (${d} من ${n} سيناريو)`; progress({ stage: 3, phase: 'lean', label, done: d, total: n, elapsed_s: Math.round((now - t0) / 1000) }); } };
    let L; try { L = leanZone(req, geo, win.cfg); } finally { LEAN_PG = null; } ph('lean');
    if (L) { req = L.req; geo = L.geo; env = envFor(zreqOf(req)); nS = env.sites.length; win.cfg = leanCfg(win.cfg);
      const c = x => ({ seedlings: x.seedlings, water_m3: Math.round(x.water), cost_aed: Math.round(x.cost), road_pct: r1(100 * x.road), dune_stability_pct: r1(100 * x.dune), dune_stability_y5_pct: r1(100 * x.dune5), fenced_belts: x.fences }), H = {}; L.z.chosen.forEach(o => { const k = o.n0 + (o.fence ? '+fence' : ''); H[k] = (H[k] || 0) + 1; });
      LEANR = { scope: 'belts', rule: 'fewest seedlings, then water and cost, with at least ' + 100 * LEAN.ROAD_KEEP + '% of the dense plan road protection and ' + 100 * LEAN.DUNE_KEEP + '% of its dune stability', dense_reference: c(L.z.ref), optimised: c(L.z.lean), belts_by_seedlings: H, simulated_representatives: nS, belts_dropped: L.dropped, species_balance: L.z.balance, dense_species_balance: L.z.dense_balance , species_cap: L.z.species_cap || null, flowers: L.z.flowers || null}; } }
  // Ground preparation: the winner x 4 options (direct planting, bio-binder spray, frond/mesh windbreaks, combined) on the same stratified scenarios, then the least intervention that passes all three thresholds is chosen
  const SCT = SCS.filter((_, i) => i % TSTEP === 0), PRS = AES || LEANR ? ['direct'] : PREPS, PV4 = PRS.map(p => Object.assign({}, win.cfg, { prep: p }));
  const TRr = verifyPar(env, req, PV4, SCT, 1825, () => tick(4, `مقارنة تجهيز الأرض: 4 خيارات × ${SCT.length} سيناريو`)); done += TRr.remote; ph('prep');
  const zDrift = r3(env.sites.reduce((a, st) => a + st.site.drift * (1 - (st.extShelter || 0)), 0) / Math.max(1, nS)), sandApplies = zDrift >= E.STAB_T;   // Active sand in the zone? (mean drift after existing protection versus the engine threshold)
  const RDo = PRS.map((p, q) => roadDrift(env, geo, TRr.runs[q])), roadApplies = !!(RDo[0] && RDo[0].applies), roadBest = roadApplies ? Math.max(...RDo.map(x => x.reduction_pct)) : 0, roadMin = r1(0.9 * roadBest);
  const prepOpts = PRS.map((p, q) => { const m = summarize(TRr.runs[q], nS), okR = !roadApplies || RDo[q].reduction_pct >= roadMin, okS = m.survival_pct >= BUDGET.survT, okD = !sandApplies || m.drift_red_pct >= base.drift_red_pct, okT = !sandApplies || m.dunes_stab_pct >= base.dunes_stab_pct;
    return { prep: p, ar: PREP_AR[p], scenarios: SCT.length, survival_pct: m.survival_pct, drift_red_pct: m.drift_red_pct, dunes_stab_pct: m.dunes_stab_pct, cost_aed_per_site: m.cost_aed_per_site, water_m3_per_site: m.water_m3_per_site, fitness: m.fitness, perf: m.perf, road_drift_red_pct: RDo[q] ? RDo[q].reduction_pct : null, passes_survival: okS, passes_drift: okD, passes_dunes: okT, passes_road: okR, passes: okS && okD && okT && okR }; });
  let ci = prepOpts.findIndex(o => o.passes); const nonePass = ci < 0;
  const ROADW = roadApplies && !AES;   // road-protection weighting: among options that keep survival, take the highest cumulative road protection (less intervention wins ties within 2 points)
  const bestBy = (ok, f) => { let b = -1; prepOpts.forEach((o, q) => { if (ok(o) && (b < 0 || f(o) > f(prepOpts[b]) + 2)) b = q; }); return b; };
  const qW = ROADW ? bestBy(o => o.passes_survival, o => o.road_drift_red_pct || 0) : nonePass && sandApplies ? bestBy(o => o.passes_survival, o => o.drift_red_pct) : -1;
  if (qW >= 0) ci = qW; else if (ci < 0) ci = prepOpts.reduce((b, o, q) => o.perf > prepOpts[b].perf ? q : b, 0);
  if (LEAN.ON && req.lean !== false && !LEANR && !geo.belts && !geo.corridor && !AES && !PV && nS) {
    const mulsU = LEAN.SMALL_MULS.map(m => r3(win.cfg.spacing * m)), CU = mulsU.map(m => Object.assign({}, PV4[ci], { spacing: m })), VU = verifyPar(env, req, CU, SCT, 1825, () => tick(4, 'مقارنة تباعد أوسع للشتلات')); done += VU.remote;
    const M = runs => { const s = summarize(runs, nS), rd = roadApplies ? roadDrift(env, geo, runs) : null, [d, d5] = duneOf(env, runs); return { seedlings: Math.round(mean(runs, r => (r.plotsOut || []).reduce((a, p) => a + p.n0, 0))), water_m3: s.water_m3, cost_aed: s.cost_aed, survival_pct: s.survival_pct, road_pct: rd ? rd.reduction_pct : null, dune_stability_pct: r1(100 * d), dune_stability_y5_pct: r1(100 * d5) }; };
    const r0 = M(TRr.runs[ci]), c = VU.runs.map(M), ok = c.map(x => x.seedlings > 0 && x.survival_pct >= Math.max(BUDGET.survT, r0.survival_pct - LEAN.SURV_DROP) && (!roadApplies || x.road_pct >= LEAN.ROAD_KEEP * r0.road_pct) && x.dune_stability_pct >= LEAN.DUNE_KEEP * r0.dune_stability_pct && x.dune_stability_y5_pct >= LEAN.Y5_KEEP * r0.dune_stability_y5_pct), J = x => x.seedlings / Math.max(1, r0.seedlings) + x.water_m3 / Math.max(1, r0.water_m3) + x.cost_aed / Math.max(1, r0.cost_aed);
    let b = -1; c.forEach((x, q) => { if (ok[q] && J(x) < (b < 0 ? 3 : J(c[b]))) b = q; });
    LEANR = { scope: 'zone', dense_reference: r0, optimised: b < 0 ? r0 : c[b], spacing_factor: b < 0 ? win.cfg.spacing : mulsU[b], candidates: c.map((x, q) => Object.assign({ spacing_factor: mulsU[q], accepted: ok[q] }, x)) };
    if (b >= 0) { PV4[ci] = CU[b]; TRr.runs[ci] = VU.runs[b]; } ph('lean'); }
  const restSc = SCS.filter((_, i) => i % TSTEP !== 0), RRr = restSc.length ? verifyPar(env, req, [PV4[ci]], restSc, 1825, () => tick(4, `استكمال تحقق الخيار المختار: ${restSc.length} سيناريو`)) : { runs: [[]], remote: 0 };
  done += RRr.remote; win.cfg = PV4[ci]; win._runs = TRr.runs[ci].concat(RRr.runs[0]); if (FS) win.s3 = summarize(win._runs, nS); ph('final');
  // Per-site aggregation from the winner's own runs in the stratified verification
  applyConfig(env, win.cfg);
  const per = env.sites.map(() => ({ plantedIn: 0, n0: 0, n: 0, health: 0, hk: 0, sp: {}, fence: 0, go: -1, first: [], water: 0, wy: [0, 0, 0, 0, 0], wn: 0 })), fin = [];
  const causes = {}; let floods = 0, scour = 0, bankruptRuns = 0; const violatedC = {};
  for (const r of win._runs) { fin.push(r);
    const seen = new Set();
    for (const t of r.plotsOut) { const i = t.idx != null ? t.idx : env.sites.findIndex(s => s.cell === t.cell); if (i < 0) continue; const z = per[i];
      if (!seen.has(i)) { seen.add(i); z.plantedIn++; z.sp[t.key] = (z.sp[t.key] || 0) + 1; } z.n0 += t.n0; z.n += t.n; z.health += t.health; z.hk++; if (t.fence) z.fence++; }
    for (const [i, v] of Object.entries(r._go)) per[i].go = Math.max(per[i].go, v);
    const firstBy = {}; for (const q of r._plots) { if (!(q.idx in firstBy)) firstBy[q.idx] = q; per[q.idx].water += q.w; if (q.wy) for (let y = 0; y < 5; y++) per[q.idx].wy[y] += q.wy[y]; }
    for (const [i, q] of Object.entries(firstBy)) per[i].first.push(q); for (const z of per) z.wn++;
    for (const [c, v] of Object.entries(r.causes || {})) causes[c] = (causes[c] || 0) + v / finalN;
    floods += (r.chaos && r.chaos.floods) || 0; scour += (r.chaos && r.chaos.scour) || 0; if ((r.bankrupt || 0) > 30) bankruptRuns++;
    for (const v of r.violated || []) { const kk = v.replace(/\d+/g, 'N'); violatedC[kk] = (violatedC[kk] || 0) + 1; }
  }
  for (const k in causes) causes[k] = Math.round(causes[k]);
  // the water-floor audit rides with the loss counters; it is taken out of them here (seedling-days averaged over the final runs)
  const WF = { seedling_days: causes._wf_days || 0, stress_test_days: causes._wf_stress || 0, below_need_days: causes._wf_short || 0, floor_on: NEED_FLOOR, rule: 'every seedling gets at least 100% of its daily water need (needOf) every day by network or tanker; only the outage and pipe-failure stress tests may cut it' };
  for (const k of ['_wf_days', '_wf_stress', '_wf_short']) delete causes[k];
  const F = summarize(fin, nS);
  const tree_placements = [], rejected = geo.rejected.slice();
  env.sites.forEach((st, i) => { const z = per[i], P0 = geo.plots && geo.plots[i], [lat, lon] = P0 && P0.ll ? P0.ll : llOf(st.cell);
    if (z.plantedIn >= finalN / 2) {
      const sp = Object.entries(z.sp).sort((a, b) => b[1] - a[1])[0][0], surv = z.n0 ? r1(100 * z.n / z.n0) : 0;
      const phase = ORN.has(sp) ? 'حد زهري منخفض على واجهة الطريق' : (P0 && P0.aes) ? 'أشجار ظل وتراث خلف الحد الزهري' : PIONEER.has(sp) ? 'المرحلة 1 — رواد تثبيت الرمل' : sp === 'nakhl' ? 'المرحلة 2 — نخيل مروي' : 'المرحلة 2 — أشجار اللب بعد تثبيت الكثيب';
      const site = st.site;
      const fq = z.first.filter(q => q.key === sp), med = a => { const b = a.slice().sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };
      const seedlings = fq.length ? med(fq.map(q => q.n0)) : 0, plant_spacing_m = fq.length ? r1(med(fq.map(q => q.spacing))) : null, water_m3_day = r3(z.water / z.wn / 1825);
      tree_placements.push({ id: 'T' + (tree_placements.length + 1), idx: i, cell: st.cell, lat, lon, species: sp, species_ar: SP_AR[sp], sci: SPECIES[SPI[sp]].sci, phase,
        tier: P0 && P0.tier || null, aes: !!(P0 && P0.aes), road_edge_m: P0 && P0.road_edge_m != null ? P0.road_edge_m : null, row: st.row || null, pos: st.pos || null, role: st.role || (st._up ? 'windbreak' : 'core'), seedlings, plant_spacing_m, plot_m2: P0 && P0.area_m2 ? Math.min(2500, P0.area_m2) : 2500, can_window_m: P0 && P0.can_h || 25 + CAN_ROOT_BUFFER_M, water_m3_day, water_m3_day_by_year: z.wy.map(v => r3(v / z.wn / 365)),
        terrain: grid.classes[grid.cls[st.cell]], upwind: !!st._up, planted_in_scenarios: z.plantedIn, survival_pct: surv, health_pct: z.hk ? r1(100 * z.health / z.hk) : 0, fenced_in_scenarios: z.fence,
        existing_shelter_pct: r1(100 * (st.extShelter || 0)), gw_reduction_pct: geo.plots && geo.plots[i] && geo.plots[i].gw_factor != null ? r1(100 * (1 - geo.plots[i].gw_factor)) : 0,
        network_go: r3(z.go), gwd_m: Math.round(st._soil.gwd0 != null ? st._soil.gwd0 : st._soil.gwd), gwec_ds_m: r1(st._soil.gwec0 != null ? st._soil.gwec0 : st._soil.gwec), drift: r3(site.drift),
        rationale: `${grid.classes[grid.cls[st.cell]]}${st._up ? '، في الجهة المواجهة للريح' : '، في اللب المحمي'}، زحف الرمل ${r3(site.drift)}${st.extShelter >= 0.05 ? `، حماية من أشجار قائمة أعلى الريح ${r1(100 * st.extShelter)}٪` : ''}؛ اختارت الشبكة ${SP_AR[sp]} في ${z.sp[sp]} من ${finalN} سيناريو، والبقاء ${surv}٪` });
    } else rejected.push({ cell: st.cell, lat, lon, reason: z.go >= 0 && z.go <= .5 ? 'الشبكة العصبية قررت عدم الزراعة هنا' : env.solo ? 'زرعتها الشبكة في أقل من نصف السيناريوهات' : 'الشبكة أرادت الزراعة لكن سقف التنوع (25٪ للنوع) منعها في أغلب السيناريوهات', network_go: r3(z.go), planted_in_scenarios: z.plantedIn });
  });
  // -- Crest belts: every unsimulated strip takes the result of its stratum's representative plot; coverage is measured on the actual active-dune landmarks --
  let RIDGE_OUT = null;
  if (geo.belts) { const BL = geo.belts, byId = new Map(BL.belts.map(b => [b.id, b])), byBelt = new Map(), planted = [], repIds = new Set(BL.reps.map(r => r.id));
    for (const t of tree_placements) { const P0 = geo.plots && geo.plots[t.idx]; if (P0 && P0.belt_id != null) { const b = byId.get(P0.belt_id); byBelt.set(b.id, t); planted.push(b); t.belt = { kind: b.kind, kind_ar: KIND_AR[b.kind], slope_deg: b.slope_deg, steep: b.steep }; } }
    const nRep = tree_placements.length; let nRepl = 0;
    for (const b of BL.belts) { if (repIds.has(b.id)) continue;
      let P = byBelt.get(b.rep) || null;
      if (!P && !env.solo) { const a = BL.reps.find(r => r.group === b.group && byBelt.has(r.id)); P = a ? byBelt.get(a.id) : null; }
      if (!P && !env.solo) { const a = BL.reps.find(r => r.kind === b.kind && byBelt.has(r.id)); P = a ? byBelt.get(a.id) : null; }
      if (!P) { rejected.push({ cell: b.cell, lat: b.lat, lon: b.lon, reason: `شريط على ${KIND_AR[b.kind]}: القطعة الممثلة لطبقته لم تُزرع في أغلب السيناريوهات` }); continue; }
      tree_placements.push(Object.assign({}, P, { id: 'T' + (tree_placements.length + 1), cell: b.cell, lat: b.lat, lon: b.lon, drift: b.drift, terrain: grid.classes[grid.cls[b.cell]], replica_of: P.id,
        belt: { kind: b.kind, kind_ar: KIND_AR[b.kind], slope_deg: b.slope_deg, steep: b.steep },
        rationale: `شريط تثبيت على ${KIND_AR[b.kind]} (ميل ${b.slope_deg}°، زحف الرمل ${b.drift})؛ النوع والكثافة والبقاء منقولة من القطعة الممثلة ${P.id} التي حاكاها المحرك في الطبقة نفسها` }));
      planted.push(b); nRepl++; }
    const RC = RIDGE.RC, HB = new Map(), hk = (a, b) => a + ':' + b; for (const b of planted) { const k = hk(Math.floor(b.X / RC), Math.floor(b.Y / RC)); (HB.get(k) || HB.set(k, []).get(k)).push(b); }
    const nearP = (X, Y) => { const a = Math.floor(X / RC), c = Math.floor(Y / RC); for (let i = a - 1; i <= a + 1; i++) for (let j = c - 1; j <= c + 1; j++) for (const q of HB.get(hk(i, j)) || []) if ((q.X - X) ** 2 + (q.Y - Y) ** 2 <= RC * RC) return true; return false; };
    let cov = 0, nC = 0, covC = 0; for (const f of BL.F) { const ok = nearP(f[0], f[1]); if (ok) cov++; if (f[2]) { nC++; if (ok) covC++; } }
    const covPct = r1(100 * cov / BL.F.length), mul = env.solo ? 1 : (nRep + nRepl) / Math.max(1, nRep);   // lean belts: totals already count every belt
    RIDGE_OUT = Object.assign({}, BL.stats, { belts_planted: planted.length, simulated_plots: nRep, replicated_plots: nRepl, coverage_pct: covPct, crest_coverage_pct: nC ? r1(100 * covC / nC) : null, target_pct: RIDGE.TARGET_PCT, meets_target: covPct >= RIDGE.TARGET_PCT,
      stab_engine_pct: F.dunes_stab_pct, drift_red_engine_pct: F.drift_red_pct, dem: DEM30.source, dem_pixel_m: DEM30.pixel_m,
      method_ar: `كشف الأعراف (ارتفاع نسبي ≥ ${RIDGE.TPI_CREST} م عن محيط ~330 م) والسفوح المواجهة للريح (ميل ≥ ${RIDGE.SLOPE_MIN}° باتجاه قدوم الرمل) على كل خلية ~30 م داخل المضلع حيث الانجراف ≥ ${E.STAB_T}؛ أشرطة 50 م تُوزع على الأعراف أولًا حتى يقع كل معلم ضمن ${RC} م من شريط؛ المحرك يحاكي قطعة ممثلة لكل طبقة (نوع المعلم، الانحدار، الانجراف، التضاريس) وتُنقل نتيجتها لبقية أشرطة الطبقة؛ نسبة التثبيت والحد من الزحف المعروضة = نتيجة المحرك × نسبة تغطية الأعراف` });
    F.dunes_stab_pct = r1(F.dunes_stab_pct * covPct / 100); F.drift_red_pct = r1(F.drift_red_pct * covPct / 100);
    F.water_m3 = Math.round(F.water_m3 * mul); F.cost_aed = Math.round(F.cost_aed * mul);
    if (tree_placements.length > 30) { const cap = Math.max(6, Math.ceil(14000 / tree_placements.length)); for (const t of tree_placements) t.dots_cap = cap; }
  }
  const risk_flags = [];
  if (RIDGE_OUT && !RIDGE_OUT.meets_target) risk_flags.push({ code: 'ridge_coverage', ar: `تغطية أعراف الكثبان النشطة ${RIDGE_OUT.coverage_pct}٪ أقل من الحد المطلوب ${RIDGE_OUT.target_pct}٪`, value: RIDGE_OUT.coverage_pct });
  for (const [v, c] of Object.entries(violatedC)) if (c >= finalN * 0.05) risk_flags.push({ code: 'rule_violation', ar: `مخالفة «${v}» في ${c} من ${finalN} سيناريو`, value: c });
  if (F.p10_survival_pct < 60) risk_flags.push({ code: 'tail_survival', ar: `البقاء في أسوأ 10٪ من السيناريوهات ${F.p10_survival_pct}٪ أو أقل`, value: F.p10_survival_pct });
  risk_flags.push({ code: 'worst_case', ar: `أسوأ سيناريو منفرد: بقاء ${F.worst_survival_pct}٪`, value: F.worst_survival_pct });
  if (floods) risk_flags.push({ code: 'floods', ar: `إصابات سيول ${floods} مرة عبر ${finalN} سيناريو`, value: floods });
  if (scour) risk_flags.push({ code: 'scour', ar: `تعرية جريان ${scour} مرة عبر ${finalN} سيناريو`, value: scour });
  if (bankruptRuns && false) risk_flags.push({ code: 'budget', ar: `عجز ميزانية أكثر من 30 يومًا في ${bankruptRuns} سيناريو`, value: bankruptRuns });
  const rej = nS - tree_placements.filter(t => !t.replica_of).length; if (rej) risk_flags.push({ code: 'rejected_points', ar: `لم تُزرع ${rej} من ${nS} نقطة (قرار الشبكة)`, value: rej });
  const top = Object.entries(causes).sort((a, b) => b[1] - a[1])[0]; if (top && top[1]) risk_flags.push({ code: 'top_death_cause', cause: top[0], ar: `أكبر سبب موت: ${top[0]} (${top[1]} نبتة بالمتوسط لكل سيناريو)`, value: top[1] });
  const lb = (G2 && !FS ? S3 : S2).slice(0, 8).map((x, k) => { const e = FS ? (x.s3 || x.s2) : G2 ? x.s3 : x.s2; return { rank: k + 1, name: cfgName(x.cfg), config: x.cfg, source: FS ? (x.s3 ? 'engine_verified' : 'gpu_stage2') : G2 ? 'engine_stage3' : 'engine_stage2', fitness: e.fitness, survival_pct: e.survival_pct, water_m3_per_site: e.water_m3_per_site, cost_aed_per_site: e.cost_aed_per_site, dunes_stab_pct: e.dunes_stab_pct, s3_fitness: x.s3 ? x.s3.fitness : null }; });
  const scenarios_tested = done; // Updated after stage 5
  const rowsOut = (geo.rows || []).map(rw => { const ps = tree_placements.filter(t => t.row === rw.row), rj = rejected.filter(x => x.cell != null && (geo.plots || []).some(p => p.cell === x.cell && p.row === rw.row)).length;
    const bySp = {}; for (const t of ps) bySp[t.species] = (bySp[t.species] || 0) + t.seedlings;
    const sum = (a, f) => a.reduce((x, y) => x + f(y), 0), avg = (a, f) => a.length ? sum(a, f) / a.length : null;
    return { row: rw.row, role: rw.role, role_ar: ROLE_AR[rw.role], line: rw.line, plots_planted: ps.length, plots_rejected: rj, plot_ids: ps.map(t => t.id),
      species_seedlings: bySp, species_ar: Object.keys(bySp).map(k => SP_AR[k]), seedlings_total: sum(ps, t => t.seedlings),
      plant_spacing_m: [...new Set(ps.map(t => t.plant_spacing_m))].sort((a, b) => a - b), row_spacing_m: geo.row_spacing_m, plot_spacing_along_row_m: geo.along_spacing_m,
      water_m3_day: r3(sum(ps, t => t.water_m3_day)), water_m3_day_by_year: [0, 1, 2, 3, 4].map(y => r3(sum(ps, t => (t.water_m3_day_by_year || [])[y] || 0))), survival_pct: ps.length ? r1(avg(ps, t => t.survival_pct)) : null, gwd_m: ps.length ? Math.round(avg(ps, t => t.gwd_m)) : null, gwec_ds_m: ps.length ? r1(avg(ps, t => t.gwec_ds_m)) : null };
  });
  // Stage 5: the winner on the live forecast track plus every historical year as an analogue for the period after the forecast window
  let ops = null;
  if (fc) {
    const p90 = gustP90(+fc.time[0].slice(5, 7) - 1), events = fc.time.map((t, d) => ({ date: t, gust_kmh: fc.wind_gusts_10m_max[d], wind_kmh: fc.wind_speed_10m_max[d], dir_deg: fc.wind_direction_10m_dominant[d], tmax: fc.temperature_2m_max[d] })).filter(e => e.gust_kmh != null && e.gust_kmh >= p90);
    const planSp = env.sites.map((st, i) => (tree_placements.find(t => t.idx === i) || {}).species || null), inPlan = new Set(planSp.filter(Boolean));
    const CAL = seasonCal(fc, events, 730); for (const k of Object.keys(CAL.cal)) if (!inPlan.has(k)) { delete CAL.cal[k]; delete CAL.info[k]; } CAL.siteSp = planSp;
    const FS = forecastPar(env, req, win.cfg, fc, FCN, CAL, () => tick(5, `التوقعات الحية × ${FCN} مسارًا على سنوات تاريخية`)); done += FS.remote; ph('forecast'); if (req.warm) return { warm: true };
    const rowOf = i => env.sites[i].row, rowIds = (geo.rows || []).map(r => r.row);
    const rowForm = row => { const sp = tree_placements.filter(t => t.row === row).map(t => SPECIES[SPI[t.species]]); return sp.some(S => S && S.form === 'tree') ? 'tree' : 'shrub'; };
    const irrigation = rowIds.map(row => { const idx = env.sites.map((st, i) => i).filter(i => rowOf(i) === row), seedl = tree_placements.filter(t => t.row === row).reduce((a, t) => a + t.seedlings, 0);
      const blocks = []; for (let b0 = 0; b0 + 14 <= FS.days; b0 += 14) { let l = 0, c = 0; for (const i of idx) for (let d = b0; d < b0 + 14; d++) { l += FS.L[i].l[d]; c += FS.L[i].c[d]; }
        blocks.push(c >= FS.n * 14 * 0.5 ? l / c : null); }
      const first = blocks.findIndex(v => v != null), ranges = [];
      if (first >= 0) for (let k = first; k < Math.min(blocks.length, first + 26); k++) { const v = blocks[k]; if (v == null) continue; const last = ranges[ranges.length - 1];
        if (last && last._k === k - 1 && Math.abs(v - last._v) <= 0.25 * Math.max(1, last._v)) { last._sum += v; last._n++; last._v = last._sum / last._n; last._k = k; last.to = addDays(fc.time[0], k * 14 + 13); }
        else ranges.push({ from: addDays(fc.time[0], k * 14), to: addDays(fc.time[0], k * 14 + 13), _v: v, _sum: v, _n: 1, _k: k }); }
      let pk = null; for (let k = 0; k + 1 < blocks.length; k++) { const v = blocks[k]; if (v != null && (!pk || v > pk.v)) pk = { v, k }; }   // Establishment peak over the whole forecast track (two years)
      const RW = rowsOut.find(r => r.row === row) || {}, avgM3 = RW.water_m3_day || 0, byY = RW.water_m3_day_by_year || [], lps = m3 => seedl ? lr(m3 * 1000 / seedl) : 0;
      const peak = pk ? { from: addDays(fc.time[0], pk.k * 14), to: addDays(fc.time[0], pk.k * 14 + 13), l_per_seedling_day: lr(pk.v), m3_day: r3(pk.v * seedl / 1000), age_year: Math.min(5, 1 + Math.floor(Math.max(0, pk.k - first) * 14 / 365)), cadence: cadenceOf(rowForm(row), Math.min(4, Math.floor(Math.max(0, pk.k - first) * 14 / 365)), r1(pk.v)) } : null;
      const annual_avg = { l_per_seedling_day: lps(avgM3), m3_day: r3(avgM3), basis: 'drip_5y_verified' };
      const profile = byY.map((m3, y) => ({ year: y + 1, l_per_seedling_day: lps(m3), m3_day: r3(m3), cadence: cadenceOf(rowForm(row), y, lps(m3)) }));
      return { row, seedlings: seedl, peak, annual_avg, profile, peak_exceeds_avg: peak ? peak.l_per_seedling_day > annual_avg.l_per_seedling_day : null, note: first < 0 ? 'لم تزرع الشبكة هذا الصف على مسار التوقع خلال سنتين في أغلب السيناريوهات' : null, first_planting: first >= 0 ? addDays(fc.time[0], first * 14) : null, ranges: ranges.map(g => ({ from: g.from, to: g.to, l_per_seedling_day: lr(g._v), m3_day: r3(g._v * seedl / 1000) })) };
    }).filter(x => x.seedlings);
    const exposed = (geo.rows || []).filter(r => r.role === 'windbreak' || r.role === 'transition').map(r => r.row);
    const wbPlots = env.sites.map((st, i) => i).filter(i => exposed.includes(rowOf(i)) && tree_placements.some(t => t.idx === i));
    const fencePct = wbPlots.length ? r1(100 * wbPlots.reduce((a, i) => a + Math.min(1, FS.fence[i] / FS.n), 0) / wbPlots.length) : 0;
    const calm = fc.time.map((t, d) => ({ t, ok: (fc.wind_gusts_10m_max[d] ?? 99) < p90 && (fc.temperature_2m_max[d] ?? 50) < 38 }));
    const spS = sp => FS.spSurv[sp] && FS.spSurv[sp].n0 ? r1(100 * FS.spSurv[sp].n / FS.spSurv[sp].n0) : null;
    const windows = Object.entries(FS.plantDays).map(([sp, ds]) => { ds = ds.slice().sort((a, b) => a - b); const q = f => ds[Math.min(ds.length - 1, Math.floor(ds.length * f))];
      const ci = CAL.info[sp]; if (ci) { const r0 = [dayIdx(fc.time[0], ci.from), dayIdx(fc.time[0], ci.to)], inW = ds.filter(d => d >= r0[0] && d <= r0[1]).length;
        const holds = events.map(e => e.date).filter(t => t >= ci.from && t <= ci.to);
        return { species: sp, species_ar: SP_AR[sp], source: 'season_calendar', plantings: ds.length, start: ci.from, end: ci.to, deferred: false, why: ci.why, delayed_by_gusts: ci.delayed_by_gusts, hold_days: holds,
          engine_planted_in_window_pct: r1(100 * inW / ds.length), median: addDays(fc.time[0], q(0.5)), survival_2y_pct: spS(sp) }; }
      const first = ds.filter(d => d < 365), a = first.length >= ds.length * 0.5 ? q(0.1) : ds.find(d => d >= 182) ?? q(0.1), b = Math.max(a, first.length >= ds.length * 0.5 ? first[Math.min(first.length - 1, Math.floor(first.length * 0.9))] : q(0.9)), inFc = calm.filter((c, d) => c.ok && d >= a && d <= b);
      return { species: sp, species_ar: SP_AR[sp], plantings: ds.length, planted_now_share_pct: r1(100 * ds.filter(d => d < 15).length / ds.length), network_window: { from: addDays(fc.time[0], a), to: addDays(fc.time[0], b) }, median: addDays(fc.time[0], q(0.5)),
        start: inFc.length ? inFc[0].t : addDays(fc.time[0], a), end: inFc.length ? inFc[inFc.length - 1].t : addDays(fc.time[0], b), deferred: !inFc.length, calm_days_in_forecast: inFc.length, source: 'engine_network', hold_days: events.map(e => e.date).filter(t => t >= (inFc.length ? inFc[0].t : '') && t <= (inFc.length ? inFc[inFc.length - 1].t : '')), survival_2y_pct: spS(sp) }; }).sort((x, y) => y.plantings - x.plantings);
    const missing = ['ghaf', 'samr', 'rimth', 'arta'].filter(k => !FS.plantDays[k]).map(k => ({ species: k, species_ar: SP_AR[k], reason: 'لم تزرعه الشبكة في هذه المنطقة على مسار التوقعات' }));
    ops = { forecast_scenarios: FS.n, analog_years: `${HIST_YEARS[0]}–${HIST_YEARS[HIST_YEARS.length - 1]}`, horizon_days: FS.days, survival_1y_pct: r1(100 * mean(FS.surv, x => x)),
      irrigation, irrigation_regime: E.EST ? { enabled: E.EST.EST_REGIME, establishment_floor_l_per_seedling_day: { tree: [1.2, 1.5], shrub_grass: [0.8, 1.1] }, floor_full_days: E.EST.EST_FULL_D, floor_zero_by_day: E.EST.EST_END_D, taper_from_day: E.EST.TAPER_FROM_D, taper_to_day: E.EST.TAPER_END_D, taper_min_factor: 'max(0, 1 - 0.65 x species deepRoot)', leaching: 'unchanged (network decision by groundwater and soil salinity)', basis: 'declared field assumptions, not learned by the champion', ar: 'حد تأسيس 0.8–1.5 لتر/شتلة/يوم أول 150 يومًا ثم إلى الصفر بحلول اليوم 180، وتخفيض تدريجي بعد السنة الثانية حسب عمق الجذور؛ الغسيل الملحي كما تقرره الشبكة' } : null, wind: { threshold_gust_kmh: p90, threshold_basis: `النسبة المئوية 90 لهبّات شهر ${+fc.time[0].slice(5, 7)} في السجل التاريخي`, events, exposed_rows: exposed, windbreak_fenced_pct: fencePct,
        measures: [
          { code: 'fence', in_model: true, ar: `تعزيز مصدّات السعف في الصفوف ${exposed.join(' و')}: الشبكة سيّجت ${fencePct}٪ من قطعها في سيناريوهات التوقع` },
          { code: 'hold', in_model: true, ar: events.length ? `إيقاف الزراعة في أيام الهبّات: ${events.map(e => e.date).join('، ')}` : 'لا هبّات فوق العتبة في نافذة التوقع' },
          { code: 'staking', in_model: false, ar: 'تثبيت الشتلات بأوتاد في صفوف المصد — إجراء ميداني خارج نموذج الفيزياء المحاكى' },
          { code: 'crust', in_model: false, ar: 'رشّ ري خفيف قبل يوم الهبّة لتكوين قشرة رطبة على السطح — إجراء ميداني خارج نموذج الفيزياء المحاكى' } ] },
      planting_windows: windows, species_not_planted: missing,
      calendar_note: 'مواعيد الزراعة من تقويم موسمي لليوا تحقق منه المحرك على مسار التوقع؛ سقف التنوع 25٪ محسوب على قطع المنطقة كلها',
      species_outside_model: [{ species: 'ghada', species_ar: 'الغضا', sci: 'Haloxylon persicum', reason: 'غير موجود في أنواع محرك ليوا — خارج نموذج الفيزياء المحاكى' }],
      time_window_note: 'المحرك يحسب الري يوميًا ولا يمثّل ساعة الري؛ نافذة الري (قبل الشروق أو بعد الغروب) ممارسة ميدانية خارج النموذج' };
  }
  // Ground-preparation quantities from the plots actually planted, and spray dates from the computed planting windows
  const GP = (() => { const P = PRS[ci], spray = P === 'spray' || P === 'hybrid', fence = P === 'fence' || P === 'hybrid', ch = prepOpts[ci], base0 = prepOpts[0];
    const PP = tree_placements.filter(t => !t.aes), area = PP.reduce((a, t) => a + (t.plot_m2 || 2500), 0), fencedPlots = fence ? PP.length : 0, addD = (d, k) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + k); return x.toISOString().slice(0, 10); };
    const why = [];
    for (let q = 0; q < ci; q++) { const o = prepOpts[q], f = []; if (!o.passes_survival) f.push(`البقاء ${o.survival_pct}٪ أقل من عتبة ${BUDGET.survT}٪`); if (!o.passes_drift) f.push(`خفض زحف الرمل ${o.drift_red_pct}٪ أقل من الخطة المرجعية ${base.drift_red_pct}٪`); if (!o.passes_dunes) f.push(`تثبيت الكثبان ${o.dunes_stab_pct}٪ أقل من الخطة المرجعية ${base.dunes_stab_pct}٪`); if (!o.passes_road) f.push(`خفض الرمل الواصل إلى الطريق ${o.road_drift_red_pct}٪ أقل من ${roadMin}٪ (90٪ من أفضل خيار)`); why.push(`${o.ar}: ${f.join('، ')}`); }
    why.push(nonePass ? `لم يجتز أي خيار العتبات الثلاث؛ اختير ${ch.ar} ${ROADW && qW >= 0 ? `لأنه الأعلى خفضًا للرمل الواصل إلى الطريق (${ch.road_drift_red_pct}٪) مع تحقيق البقاء` : sandApplies && ch.passes_survival ? `لأنه الأعلى خفضًا لزحف الرمل (${ch.drift_red_pct}٪) مع تحقيق البقاء` : `لأنه الأعلى لياقة في المحرك (${ch.fitness})`}` : `${ch.ar}: البقاء ${ch.survival_pct}٪ وخفض زحف الرمل ${ch.drift_red_pct}٪ وتثبيت الكثبان ${ch.dunes_stab_pct}٪ — ${sandApplies ? 'يجتاز العتبات الثلاث' : `يجتاز عتبة البقاء، والمنطقة محمية (متوسط انجرافها ${zDrift} تحت عتبة الرمل النشط ${E.STAB_T})`}، وهو الأقل تدخلًا الذي يجتازها`);
    const wins = (ops && ops.planting_windows || []).filter(w => w.start);
    if (!tree_placements.length) { why.length = 0; why.push(`لم تزرع الشبكة (الجيل ${B.hofGen}) أي قطعة هنا في كل السيناريوهات، فلا يلزم تجهيز أرض`); }
    const wbP = tree_placements.filter(t => env.sites[t.idx] && env.sites[t.idx].wbk), WB = wbP.length ? { plots: wbP.length, fence_m: wbP.length * 100, maintained_days: 730, species: 'arta', seedlings: wbP.reduce((a, t) => a + t.seedlings, 0), ar: 'مصدّات رملية مسامية (سعف/شبك) على الصف المواجه للريح تُجدَّد حتى نهاية السنة الثانية، وصف كثيف من الأرطى خلفها', basis: 'declared field assumption: porous fence on windward outer row of road-protection corridors, renewed when below half strength until day 730' } : null;
    if (ROADW && qW >= 0) why.push(`حماية الطريق مرجّحة: من الخيارات التي تحقق البقاء اختير الأعلى خفضًا تراكميًا للرمل الواصل إلى الطريق (${ch.road_drift_red_pct}٪)`);
    return { chosen: P, windbreak: WB, road_weighted: ROADW && qW >= 0, label_ar: WB ? 'مصدّات رملية مسامية + زراعة محمية' : null, chosen_ar: tree_placements.length ? PREP_AR[P] : 'لا يلزم تجهيز أرض (لم تُزرع قطع)', not_applicable: !tree_placements.length, none_passed: nonePass, thresholds: { survival_pct: BUDGET.survT, sand_applies: sandApplies, zone_mean_drift: zDrift, active_sand_threshold: E.STAB_T, sand_rule: sandApplies ? `متوسط انجراف المنطقة ${zDrift} فوق عتبة الرمل النشط ${E.STAB_T}: تنطبق عتبتا الرمل` : `متوسط انجراف المنطقة ${zDrift} تحت عتبة الرمل النشط ${E.STAB_T}: موقع محمي، يكفي اجتياز عتبة البقاء`, drift_red_pct_min: base.drift_red_pct, dunes_stab_pct_min: base.dunes_stab_pct, road_applies: roadApplies, road_drift_red_pct_min: roadApplies ? roadMin : null, road_rule: roadApplies ? `طريق مهدد بالرمل (${RDo[0].threatened_length_m} م فوق عتبة الرمل النشط): يجب ألا يقل خفض الرمل الواصل إليه عن 90٪ من أفضل خيار (${roadBest}٪)` : null, drift_basis: 'خفض زحف الرمل وتثبيت الكثبان كلاهما لا يقل عن الخطة المرجعية للمحرك' },
      mode: AES ? 'aesthetic' : 'stabilization', rule: AES ? 'وضع التشجير التجميلي: المنطقة مستقرة ولا تعاني من زحف رملي نشط، فلا مصدات ولا رش مثبت؛ زراعة مباشرة بشرط عتبة البقاء' : 'يُختار الأقل تدخلًا بالترتيب: زراعة مباشرة، ثم رش مثبت حيوي، ثم مصدات جريد/شبك، ثم الدمج — أول خيار يجتاز العتبات (البقاء، خفض الزحف، تثبيت الكثبان، وحماية الطريق إن وُجد طريق مهدد)', options: prepOpts, why,
      quantities: { plots: tree_placements.length, spray_m2: spray ? Math.round(area) : 0, spray_ha: spray ? r3(area / 1e4) : 0, fence_m: fencedPlots * 100, fenced_plots: fencedPlots,
        fence_basis: 'لكل قطعة مسيّجة: مصد أمامي 50 م عمودي على الريح السائدة + جناحان جانبيان 25 م (100 م طولي)؛ أثر السياج في المحرك خفض الانجراف على القطعة 60٪ ويتآكل خلال نحو 4 سنوات',
        spray_basis: spray ? 'الرش على كامل مساحة القطع المزروعة' : null,
        spray_schedule: spray ? wins.map(w => ({ species: w.species, species_ar: w.species_ar, spray_on: addD(w.start, -2), plant_from: w.start, note: 'رش قبل الزراعة بيومين بعد ترطيب خفيف للسطح، وليس في أيام الهبّات' })) : [] },
      spray_model: { in_liwa_physics: false, sandbox_addition: true, crust_stability: E.CRUST_STAB, life_days: E.CRUST_LIFE_D, abrasion_per_flux_x_drift: E.CRUST_ABRADE, cost_aed_m2: E.SPRAY_AED_M2,
        ar: `الرش إضافة في نسخة sandbox بافتراضات معلنة (ليست من فيزياء ليوا الأصلية ولم يُدرَّب عليها البطل): قشرة تضيف ${E.CRUST_STAB} لثبات سطح القطعة، تتحلل خلال نحو ${E.CRUST_LIFE_D} يومًا وتُكشط أسرع تحت تدفق رمل نشط، بكلفة مفترضة ${E.SPRAY_AED_M2} درهم/م²` },
      fence_model: { in_liwa_physics: true, cost_aed_per_plot: E.FENCE_COST } }; })();
  const totals = { seedlings: tree_placements.reduce((a, t) => a + t.seedlings, 0), water_m3_day: r3(tree_placements.reduce((a, t) => a + t.water_m3_day, 0)), plots: tree_placements.length, rows: rowsOut.filter(r => r.plots_planted).length };
  // Seedlings saved by existing trees: each plot left out beside them would have received what the plan gives its five nearest considered plots (0 where the network declined). An estimate, shown rounded
  if (geo.existing && geo.existing.trees) { const X = geo.existing.trees, kx = M_LAT * Math.cos(grid.lat1 * Math.PI / 180), seen = tree_placements.map(p => [p.lat, p.lon, p.seedlings || 0]).concat(rejected.filter(r => !r.tree && !r.canopy && !r.infra && r.network_go != null).map(r => [r.lat, r.lon, 0]));
    let s = 0; for (const r of rejected.filter(r => r.tree)) { const near = seen.map(q => [((q[0] - r.lat) * M_LAT) ** 2 + ((q[1] - r.lon) * kx) ** 2, q[2]]).sort((a, b) => a[0] - b[0]).slice(0, 5); if (near.length) s += near.reduce((a, q) => a + q[1], 0) / near.length; }
    const round = n => n >= 1000 ? Math.round(n / 100) * 100 : n >= 100 ? Math.round(n / 10) * 10 : n;
    X.seedlings_saved = Math.round(s); X.saved_basis = 'plots left out beside existing trees, each at the mean of its five nearest considered plots'; X.count_approx = round(X.count); X.seedlings_saved_approx = round(X.seedlings_saved);
    X.accuracy_note = 'Approximate count from satellite imagery. In a by-eye check of 120 random points in the Tal Mireb area about 80 to 85% were trees; crowns narrower than about 2.2 m are not counted.'; }
  const receipt = {
    receipt_version: 2, engine: 'Liwa NEAT champion + Liwa physics (backend isolated sandbox snapshot)', region: 'liwa-mzairaa', created_at: new Date().toISOString(),
    champion_gen: B.hofGen, champion_name: B.name, genome_sha256: GENOME_HASH, snapshot_sha256: SNAP_HASH,
    bounds: { lat_min: +LAT_MIN.toFixed(6), lat_max: +grid.lat1.toFixed(6), lon_min: +grid.lon0.toFixed(6), lon_max: +LON_MAX.toFixed(6) },
    mode: locked ? 'locked_species' : 'open_species_auto_discovery',
    request: { source: req.source || 'zone', zone: geo.zone_clamped || null, terrain: req.terrain || null, species_locked: locked, lattice: geo.lattice, spacing_m: geo.spacing_m || null, area_km2: geo.area_km2 || null, points_tested: nS },
    species_combinations_evaluated: cfgs.length, scenarios_tested: done, winner_scenarios: finalN,
    gpu_screening: G ? { device: G.device, cuda: !!G.cuda, dtype: G.dtype, ms: G.ms, lanes: G.lanes, scenarios: G.scenarios, configs: G.configs, days: G.days, task: G.task, rank_agreement_top16_spearman: rankAgree,
      stage2: G2 ? { device: G.device, configs: G2.idx.length, scenarios: G2.scenarios, days: G2.days, ms: G2.ms, lanes: G2.lanes, top3_gpu_order: gpuOrder3.map(k => cfgName(cfgs[k])), top3_engine_order: S3.map(x => cfgName(x.cfg)), gpu_top1_is_engine_winner: gpuOrder3[0] === win.k } : null,
      calibration: G.calibration || null,
      total_ms: G2 ? Math.round((G.ms + G2.ms) * 10) / 10 : G.ms,
      note: G2 && MC ? 'المرحلتان 1 و2 على العامل للترتيب فقط (كل الممرات في دفعة واحدة)؛ الفائزة وحدها تحققت بالمحرك الدقيق على الخادم على ' + VN + ' سيناريو طبقي، وكل أرقام التقرير منه' : G2 && FS ? 'المرحلتان 1 و2 على العامل للترتيب فقط؛ الفائزة وحدها تحققت بالمحرك الدقيق على الخادم على ' + VN + ' سيناريو طبقي، وكل أرقام التقرير منه' : G2 ? 'المرحلتان 1 و2 على العامل للترتيب فقط؛ أفضل 3 والفائزة تحققت بالمحرك الدقيق على الخادم وكل أرقام التقرير منه' : 'ترتيب الغربلة فقط؛ كل الأرقام النهائية من المحرك الدقيق على الخادم' } : null,
    stages: [G ? { stage: 1, device: 'gpu', configs: cfgs.length, scenarios_each: G.scenarios, horizon_days: G.days } : { stage: 1, configs: cfgs.length, scenarios_each: BUDGET.s1, horizon_days: BUDGET.s1Days }, (G2 ? { stage: 2, device: 'gpu', configs: S2.length, scenarios_each: G2.scenarios, horizon_days: G2.days } : { stage: 2, configs: S2.length, scenarios_each: BUDGET.s2, horizon_days: 1825 }), { stage: 3, device: 'server_parallel', configs: FS ? 1 : S3.length, scenarios_each: RN, skipped_finalist_loop: FS, stratified: true, horizon_days: 1825, threads: HELP ? 2 : 1 }, { stage: 4, device: 'server_parallel', task: 'ground_prep', configs: PREPS.length, scenarios_each: SCT.length, horizon_days: 1825 }, { stage: 5, device: 'server_parallel', task: 'chosen_full_verification', configs: 1, scenarios_each: VN, horizon_days: 1825, reuses_stage4_runs: SCT.length }],
    scenario_model: { climate_windows: `${Y0}–${Y1 + 4}`, soil_multipliers: { gwec: [0.8, 1.25], gwd: [0.85, 1.15], ec0: [0.85, 1.2] }, forced_crisis_share: 0.15, crisis_types: CR_K, engine_chaos: 'random etMul/dpMul + random crises per seed' },
    species_balance: Object.assign(balanceOf(tree_placements.reduce((o, p) => (o[p.species] = (o[p.species] || 0) + (p.seedlings || 0), o), {}), selOf(req)), { applied_in: LEANR ? 'belt-by-belt lean choice' : 'not applied: no belt choice in this plan', settings: req.sel || null }),
    efficiency: EFF, lean_plan: LEANR, winner: { name: cfgName(win.cfg), config: win.cfg, stage3: win.s3 }, runner_ups: S3.slice(1).map(x => ({ name: cfgName(x.cfg), config: x.cfg, stage3: x.s3 })), leaderboard: lb,
    rows: rowsOut, totals, wind_dir_deg: geo.wind_dir_deg || null, model_limits: ['سعة البئر الهيدروليكية غير ممثلة صراحة في محرك ليوا: الطلب اليومي لكل صف معروض لمقارنته بسعة البئر الفعلية', 'كل قطعة في المحرك 50×50 م (2500 م²) وعدد الشتلات فيها يحدده المحرك من تباعد النوع'],
    existing_canopy: geo.existing ? Object.assign({}, geo.existing, { engine_integration: {
      exclude: `قطع تتقاطع مع الغطاء القائم أو ضمن ${CAN_ROOT_BUFFER_M} م منه تُستبعد قبل المحاكاة`,
      shelter: `حماية الأشجار القائمة أعلى الريح (حتى ${CAN_FETCH_M} م) تدخل حدّ الحماية في المحرك (shelterOf) بحد أقصى ${Math.round(CAN_SHELTER_MAX * 100)}٪، فتخفض زحف الرمل والدفن على القطعة؛ المحرك يستعمل معادلة Fryberger لا Bagnold`,
      water: `توفر الماء الجوفي في القطعة يُخفض بنسبة ${CAN_GW_K} × نسبة الغطاء القائم ضمن ${CAN_GW_R} م لاستهلاك الأشجار القائمة من الخزان` } }) : null,
    mode_switch: geo.mode || null, ground_prep: GP, infrastructure: geo.infra || null, road_protection: roadDrift(env, geo, win._runs, tree_placements.filter(t => t.replica_of && t.idx != null).map(t => [t.lat, t.lon, t.idx]), tree_placements.map(t => [t.lat, t.lon])), tree_placements, seedling_layout: seedlingLayout(tree_placements, win.cfg, geo), rejected_points: rejected,
    survival_pct: F.survival_pct, p10_survival_pct: F.p10_survival_pct, worst_survival_pct: F.worst_survival_pct, water_m3: F.water_m3, cost_aed: F.cost_aed, water_m3_per_site: F.water_m3_per_site, cost_aed_per_site: F.cost_aed_per_site,
    water_floor: WF, ridge_coverage: RIDGE_OUT, dunes_stab_pct: F.dunes_stab_pct, drift_red_pct: F.drift_red_pct, valid_pct: F.valid_pct, fitness: F.fitness, baseline: base, fitness_delta: r3(F.fitness - base.fitness), death_causes: causes, risk_flags,
    operations: ops, weather: fc ? { source: fc.source, fetched_at: fc.fetched_at, lat: fc.lat, lon: fc.lon, first_date: fc.time[0], last_date: fc.time[fc.time.length - 1], days: fc.time.length, daily: fc.time.map((t, d) => ({ date: t, tmax: fc.temperature_2m_max[d], tmin: fc.temperature_2m_min[d], rh: fc.relative_humidity_2m_mean[d], rain_mm: fc.precipitation_sum[d], wind_kmh: fc.wind_speed_10m_max[d], gust_kmh: fc.wind_gusts_10m_max[d], dir_deg: fc.wind_direction_10m_dominant[d], et0_mm: fc.et0_fao_evapotranspiration[d] })) } : null,
    historical_scenarios: done - (fc ? FCN : 0), forecast_scenarios: fc ? FCN : 0, verification: { mode: PV ? 'preview' : MC ? 'multi_corridor_fast' : FS ? 'single_zone_fast' : LG ? 'large_adaptive' : 'full', multi_corridor: MC ? { finalist_screen: MCS, finalists: 'gpu_stage2', winner_scenarios: VN, prep_scenarios_each: TN, forecast_tracks: FCN, note: 'Finalists ranked on the GPU worker in one batch over all corridors; the server verifies the single winner only' } : null, single_zone: FS && !MC ? { winner_scenarios: VN, prep_scenarios_each: TN, forecast_tracks: FCN, note: 'GPU stage 2 (1000 scenarios) picks the winner; the server verifies that single candidate only, keeping the event loop responsive' } : null, large_polygon: LG && !FS ? { threshold_ha: LARGE_M2 / 1e4, sites: nS, note_ar: `مضلع كبير: تحقق تكيفي سريع على ${nS} قطع ممثلة موزعة على المضلع، و${VN} سيناريو للخطة المختارة (بدل 320)، وترتيب المتأهلين بالمحرك الدقيق على ${RN} سيناريو` } : null, rank_scenarios_per_candidate: RN, ground_prep_scenarios_per_option: SCT.length, chosen_scenarios: VN, stratified: 'all climate windows evenly + Latin-hypercube soil multipliers + 15% forced crises', forecast_paths: fc ? FCN : 0, threads: HELP ? 2 : 1, server_ms: Date.now() - tV, phase_ms: Object.assign(PH, { total: Date.now() - tV }) }, device: devLabel(req.device, PV, Date.now() - tV),
    runtime_s: Math.round((Date.now() - t0) / 1000),
  };
  receipt.checksum = sha(JSON.stringify(receipt));
  return { receipt, pick };
}

// -- Placement of individual seedlings inside each 50 x 50 m plot --
// Seedling count, species and spacing per plot come from the network (generation 8093) and the engine. The engine does not simulate geometry inside a plot,
// so the layout shape is chosen deterministically from the engine's own layers: terrain class, sand creep, existing-tree protection, sand-transport direction and the winner's pattern (rows/free).
const GEO_AR = { rows: 'صفوف مصدّة متوازية', belt: 'شريط يتبع الطريق', border: 'حد زهري بمحاذاة الطريق', avenue: 'جادة ظل موازية للطريق', arc: 'أقواس ظل إيقاعية', crescent: 'هلال على سفح الكثيب', scatter: 'انتثار طبيعي في موضع محمي' };
const PLOT_R = Math.sqrt(2500 / Math.PI);   // A disc with the same area as the plot (2500 m2)
// Sand reaching roads: samples every 25 m on roads inside the zone or up to 150 m downwind of it.
// Baseline = engine cell drift index (Fryberger) x (1 - shelter from existing trees and buildings); with the plan = the same engine protection kernel (shelterOf: up to SHELTER_M, maximum SHELTER_MAX)
// applied to each plot's stability at the end of every simulated scenario. Averaged over all verified scenarios.
// Road exposure: a road sample is exposed when its baseline drift is above the active-sand threshold and at least
// ROAD_CORR_MIN_M of the zone lies in its upwind corridor (within ROAD_BUF_M), so the plan can actually shelter it.
// The headline reduction is measured on exposed samples only. The target scales with the exposed road: it is
// ROAD_TARGET_SHARE of the reduction this layout would give if every plot were fully stabilised (its geometric potential).
// Actionable corridor: the headline is measured only on exposed segments that lie within ROAD_PLAN_M downwind of a planted
// plot or fence (plot edge), so distant roads the plan never reaches do not dilute it. Replicated dune belts shelter the road
// with the stability of the representative plot the engine simulated for their stratum (extra = [[lat, lon, repIdx], ...]).
const ROAD_BUF_M = 400, ROAD_CORR_MIN_M = 50, ROAD_TARGET_SHARE = 0.5, ROAD_PLAN_M = 450, ROAD_MIN_COVER_M = 250;   // below 250 m of covered road no percentage is shown (a sliver is not a corridor);
// the 450 m reach is the range at which the engine's shelter kernel still acts
const RDB = new WeakMap();
function roadDrift(env, geo, runs, extra, planted) {
  const S = (geo && geo.road_samples) || []; if (!S.length || !runs || !runs.length) return null;
  const T = (grid.wind && grid.wind.T) || { x: 0.41, y: -0.91 }, tn = Math.hypot(T.x, T.y), tx = T.x / tn, ty = T.y / tn, SM = E.SHELTER_M || 2500, SX = E.SHELTER_MAX || 0.7;
  const PL0 = env.sites.map((st, i) => { const P0 = geo.plots && geo.plots[i]; return P0 && P0.ll ? P0.ll : llOf(st.cell); }), idx = new Map(env.sites.map((s, i) => [s.cell, i])), nS0 = PL0.length;
  const XR = (extra || []).filter(x => x[2] != null && x[2] >= 0 && x[2] < nS0), PL = PL0.concat(XR.map(x => [x[0], x[1]]));
  const grow = a => { if (!XR.length) return a; const b = new Float64Array(PL.length); b.set(a.subarray ? a.subarray(0, nS0) : a.slice(0, nS0)); XR.forEach((x, j) => { b[nS0 + j] = a[x[2]]; }); return b; };   // replicas take their representative's stability
  const PP = planted && planted.length ? planted : PL;   // planted positions (seedlings and fences) that define the plan's reach
  const base = RDB.get(geo) || S.map(p => { const c = cellAt(p.la, p.lo), d0 = c >= 0 ? grid.drift[c] : 0, can = CANOPY ? canUpwind(p.la, p.lo, tx, ty).shelter : 0, bu = OSM.bldUpwind(p.la, p.lo, tx, ty).shelter; return d0 * (1 - can) * (1 - bu); }); RDB.set(geo, base);
  const K = S.map(p => { const kx = M_LAT * Math.cos(p.la * Math.PI / 180), out = []; PL.forEach(([la, lo], i) => { const e = (p.lo - lo) * kx, n = (p.la - la) * M_LAT, d = Math.max(1, Math.hypot(e, n)), al = (e * tx + n * ty) / d; if (d <= SM && al > 0.5) out.push([i, 0.7 * al * Math.exp(-d / 1200)]); }); return out; });
  const EX = S.map((p, k) => base[k] >= E.STAB_T && (p.up_m == null || p.up_m >= ROAD_CORR_MIN_M));   // exposed: active sand and zone upwind
  const REACH = ROAD_PLAN_M + PLOT_R, CV = S.map((p, k) => EX[k] && PP.some(([la, lo]) => { const kx = M_LAT * Math.cos(p.la * Math.PI / 180), e = (p.lo - lo) * kx, n = (p.la - la) * M_LAT, d = Math.hypot(e, n); return d <= REACH && (d < PLOT_R || (e * tx + n * ty) / d > 0.5); }));   // covered: within the plan's downwind reach
  const nm = ri => OSM.roads[ri].name_ar || OSM.roads[ri].cls_ar, byR = new Map(); S.forEach((p, k) => { let o = byR.get(nm(p.ri)); if (!o) byR.set(nm(p.ri), o = { ri: p.ri, L: 0, b: 0, inc: 0, thr: 0, ex: 0, cv: 0, eb: 0, einc: 0, in_zone_m: 0 }); o.L += p.len; o.b += base[k] * p.len; if (base[k] >= E.STAB_T) o.thr += p.len; if (EX[k]) o.ex += p.len; if (CV[k]) { o.cv += p.len; o.eb += base[k] * p.len; } if (p.in_zone) o.in_zone_m += p.len; });
  const perRun = [], endRun = [];   // cumulative: plot stability at the end of each simulated year (sand reaching the road over 5 years); end state: year 5 only
  let EB = 0, EI = 0;   // exposed-road totals (all exposed length, for the explanatory line)
  const pass = (st0, acc) => { const st = grow(st0); let B = 0, I = 0, XB = 0, XI = 0; S.forEach((p, k) => { let keep = 1; for (const [i, w] of K[k]) keep *= 1 - w * st[i]; const inc = base[k] * (1 - Math.min(SX, 1 - keep)); B += base[k] * p.len; I += inc * p.len; if (CV[k]) { XB += base[k] * p.len; XI += inc * p.len; } if (EX[k]) { EB += base[k] * p.len; EI += inc * p.len; } if (acc) acc(p, inc, k); }); return [B, I, XB, XI]; };
  const perRunX = [], endRunX = []; let XBt = 0, XIt = 0;
  for (const r of runs) { const st = new Float64Array(PL.length); for (const t of r.plotsOut || []) { const i = t.idx != null ? t.idx : idx.get(t.cell); if (i != null && t.n > 0) st[i] = Math.max(st[i], t.stab || 0); }
    const [Be, Ie, XBe, XIe] = pass(st); endRun.push(Be > 0 ? 100 * (1 - Ie / Be) : 0); endRunX.push(XBe > 0 ? 100 * (1 - XIe / XBe) : 0);
    const snaps = r._stY && r._stY.length ? r._stY.map(sn => { const a = new Float64Array(PL.length); for (const [i, s] of sn) a[i] = Math.max(a[i], s); return a; }) : [st];
    let B = 0, I = 0, XB = 0, XI = 0; for (const a of snaps) { const [b, ii, xb, xi] = pass(a, (p, inc, k) => { const o = byR.get(nm(p.ri)), w = p.len / runs.length / snaps.length; o.inc += inc * w; if (CV[k]) o.einc += inc * w; }); B += b; I += ii; XB += xb; XI += xi; }
    perRun.push(B > 0 ? 100 * (1 - I / B) : 0); perRunX.push(XB > 0 ? 100 * (1 - XI / XB) : 0); XBt += XB; XIt += XI; }
  const L = [...byR.values()], Bt = L.reduce((a, o) => a + o.b, 0), It = L.reduce((a, o) => a + o.inc, 0), mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
  const exL = Math.round(L.reduce((a, o) => a + o.ex, 0)), cvL = Math.round(L.reduce((a, o) => a + o.cv, 0)), applies = cvL >= ROAD_MIN_COVER_M, srt = (applies ? perRunX : perRun).slice().sort((a, b) => a - b);
  const exRed = EB > 0 ? r1(100 * (1 - EI / EB)) : null;
  const pot = applies ? (() => { const [, , xb, xi] = pass(new Float64Array(nS0).fill(1)); return xb > 0 ? r1(100 * (1 - xi / xb)) : 0; })() : null;   // geometric potential of this layout on the exposed road
  const red = applies ? (XBt > 0 ? r1(100 * (1 - XIt / XBt)) : 0) : null, target = applies ? r1(ROAD_TARGET_SHARE * pot) : null;
  return { method: 'عيّنات كل 25 م على الطرق داخل المنطقة وأسفل الريح منها حتى 150 م؛ مؤشر انجراف المحرك (Fryberger، وليس Bagnold) قبل الخطة وبعدها بنواة حماية المحرك؛ الخفض تراكمي على 5 سنوات من ثبات كل قطعة في نهاية كل سنة محاكاة (منها المصدات في أول سنتين)، مع حالة نهاية السنة الخامسة وسقف حماية المحرك',
    scenarios: runs.length, samples: S.length, road_length_m: Math.round(L.reduce((a, o) => a + o.L, 0)), threatened_length_m: Math.round(L.reduce((a, o) => a + o.thr, 0)), active_sand_threshold: E.STAB_T,
    buffer_m: ROAD_BUF_M, corridor_min_m: ROAD_CORR_MIN_M, exposed_length_m: exL, plan_reach_m: ROAD_PLAN_M, min_covered_m: ROAD_MIN_COVER_M, covered_length_m: cvL, exposed_reduction_pct: exRed, replicated_shelters: XR.length, applies, status: applies ? 'covered' : exL > 0 ? 'out_of_reach' : 'not_exposed',
    coverage_rule: `The headline reduction is measured on exposed road segments within ${ROAD_PLAN_M} m downwind of a planted plot or fence (plot edge); the rest of the exposed road is reported as length only. Below ${ROAD_MIN_COVER_M} m of covered road no percentage is given.`,
    exposure_rule: `Roads inside the zone or up to ${ROAD_BUF_M} m downwind of it. A road segment is exposed when its baseline drift is at or above the active-sand threshold and at least ${ROAD_CORR_MIN_M} m of the zone lies in its upwind corridor (within ${ROAD_BUF_M} m). The reduction is measured on the exposed segments inside the plan's reach.`,
    potential_reduction_pct: pot, target_pct: target, target_rule: `${Math.round(ROAD_TARGET_SHARE * 100)}% of the reduction this layout would give on the covered road if every plot were fully stabilised`, meets_target: applies ? red >= target : null,
    all_roads_reduction_pct: Bt > 0 ? r1(100 * (1 - It / Bt)) : 0,
    baseline_drift_index: Bt ? r3(Bt / L.reduce((a, o) => a + o.L, 0)) : 0, with_plan_drift_index: Bt ? r3(It / L.reduce((a, o) => a + o.L, 0)) : 0,
    reduction_pct: red, basis: 'cumulative_5y', year5_reduction_pct: applies ? r1(mean(endRunX)) : null, shelter_cap_pct: Math.round(SX * 100), p10_reduction_pct: r1(srt[Math.floor(srt.length * .1)] || 0), p90_reduction_pct: r1(srt[Math.floor(srt.length * .9)] || 0),
    roads: L.sort((a, b) => b.cv - a.cv || b.ex - a.ex || b.b - a.b).slice(0, 8).map(o => { const R = OSM.roads[o.ri]; return { name_ar: R.name_ar || R.cls_ar, cls_ar: R.cls_ar, width_m: R.width_m, length_m: Math.round(o.L), in_zone_m: Math.round(o.in_zone_m), threatened_m: Math.round(o.thr), exposed_m: Math.round(o.ex), covered_m: Math.round(o.cv),
      baseline_drift_index: r3(o.b / o.L), with_plan_drift_index: r3(o.inc / o.L), reduction_pct: o.eb > 0 ? r1(100 * (1 - o.einc / o.eb)) : null }; }) };
}
function roadNear(t, maxD = 45) {   // Nearest road to the plot: the centreline, the direction to its nearest point, and whether it is downwind
  const r = OSM.roadEdge(t.lat, t.lon); if (r.ri < 0 || r.d > maxD) return null; const R = OSM.roads[r.ri], a = R.pts[r.i], b = R.pts[r.i + 1], kx = M_LAT * Math.cos(t.lat * Math.PI / 180);
  const ax = (a[1] - t.lon) * kx, ay = (a[0] - t.lat) * M_LAT, dx = (b[1] - a[1]) * kx, dy = (b[0] - a[0]) * M_LAT, L2 = dx * dx + dy * dy || 1, q = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2));
  const px = ax + q * dx, py = ay + q * dy, pl = Math.hypot(px, py) || 1, L = Math.sqrt(L2);
  const T = (grid.wind && grid.wind.T) || { x: 0.41, y: -0.91 }, tn = Math.hypot(T.x, T.y);
  return { d: r.d, name: R.name_ar || R.cls_ar, ex: dx / L, ey: dy / L, to: [px / pl, py / pl], downwind: (px * T.x + py * T.y) / tn > 0 }; }
function geometryOf(t, cls, winLayout) {
  if (t.aes) { const rn = roadNear(t, 160);   // Beautification mode: the shape comes from the plot stratum decided by the network (its species) and the road position
    if (ORN.has(t.species)) return rn ? { g: 'border', axis: [rn.ex, rn.ey], shift: [rn.to[0] * Math.min(30, Math.max(0, rn.d - 20)), rn.to[1] * Math.min(30, Math.max(0, rn.d - 20))], why: `حد زهري منخفض موازٍ لـ${rn.name} خارج نطاق ${OSM.ROAD_CLEAR_M} م من الحافة، مقصوص حتى 1.5 م فلا يحجب رؤية السائق` } : { g: 'scatter', why: 'شجيرات مزهرة بلا طريق مجاور' };
    if (rn) return { g: 'avenue', axis: [rn.ex, rn.ey], why: `جادة أشجار ظل موازية لـ${rn.name} خلف الحد الزهري` };
    return { g: 'arc', why: 'أقواس ظل إيقاعية في موقع مستقر بعيد عن الطرق' }; }
  const rn = roadNear(t), net = t.planted_in_scenarios ? t.fenced_in_scenarios / t.planted_in_scenarios : 0;
  if (rn && rn.downwind) return { g: 'belt', axis: [rn.ex, rn.ey], why: `${rn.name} أسفل الريح على بعد ${Math.round(rn.d)} م من حافته: شريط يتبع الطريق ويصد الرمل الواصل إليه` };
  if (net >= 0.5) return { g: 'rows', why: `الشبكة سيّجت القطعة في ${t.fenced_in_scenarios} من ${t.planted_in_scenarios} سيناريو: صفوف مصدّة خلف السياج` };
  if (cls === CLS.crest) return { g: 'rows', why: 'قمة كثيب مكشوفة للريح: صفوف مصدّة عمودية على نقل الرمل' };
  if (t.role === 'windbreak' && t.drift >= 0.55) return { g: 'rows', why: `مصد أعلى الريح وزحف الرمل ${t.drift}` };
  if (winLayout === 'rows' && t.role === 'windbreak') return { g: 'rows', why: 'نمط الصفوف هو الفائز في المحرك لقطع المصد' };
  if (t.existing_shelter_pct >= 5) return { g: 'scatter', why: `محمية بأشجار قائمة أعلى الريح ${t.existing_shelter_pct}٪` };
  if (t.role === 'core') return { g: 'scatter', why: 'لب محمي خلف صفوف المصد' };
  if (cls === CLS.upFlank) return { g: 'crescent', why: 'سفح علوي: هلال محدّب نحو الريح يلتف حول لسان الرمل' };
  if (cls === CLS.lowFlank) return t.drift >= 0.45 ? { g: 'crescent', why: `سفح سفلي بزحف رمل ${t.drift}: هلال حول لسان الرمل` } : { g: 'scatter', why: `سفح سفلي محمي نسبيًا (زحف الرمل ${t.drift})` };
  if (cls === CLS.interdune) return { g: 'scatter', why: 'منخفض بين الكثبان' };
  return { g: t.drift >= 0.45 ? 'crescent' : 'scatter', why: `زحف الرمل ${t.drift}` };
}
const SEED_R = 48;   // Maximum seedling distance from its plot centre (m): strips and crescents are longer than the square plot with the same seedling count
function candidates(g, s, tx, ty, rnd, n) {   // Candidate points in metres (east, north) around the plot centre, ordered by fill priority
  const out = [], vx = -ty, vy = tx, P = (u, v, o) => out.push({ x: u * tx + v * vx, y: u * ty + v * vy, o });
  if (g === 'rows') {   // Long windbreak strip perpendicular to the sand-transport direction: parallel lines with alternating offsets, filled from upwind
    const Lv = Math.min(90, Math.max(30, Math.sqrt(n) * s * 1.9)), perRow = Math.max(1, Math.floor(Lv / s) + 1), nr = Math.ceil(n / perRow) + 1;
    for (let i = 0; i < nr + 2; i++) { const u = (i - (nr - 1) / 2) * s, off = i % 2 ? s / 2 : 0; for (let q = 0; q < perRow + 1; q++) { const v = -Lv / 2 + off + q * s; if (Math.abs(v) <= Lv / 2 + .01) P(u, v, i * 1e4 + Math.abs(v)); } }
  } else if (g === 'crescent') {   // Crescent: arcs centred downwind, convex toward the wind with horns along the transport direction, thickness set by the seedling count
    const span = 1.45, Rc = 26, w = Math.min(30, Math.max(s * 1.2, n * s * s / (2 * span * Rc))), C = 10;
    let k = 0; for (let r = Rc + w / 2; r >= Rc - w / 2 - .01; r -= s, k++) { const da = s / r, m = Math.floor(2 * span / da);   // Arc step = the spacing exactly
      for (let q = 0; q <= m; q++) { const a = -span + q * da + (k % 2 ? da / 2 : 0); if (a > span) continue; P(C - r * Math.cos(a), r * Math.sin(a), k * 1e4 + Math.abs(a)); } }
  } else {   // Scatter: a square lattice with exactly the spacing pitch in both directions inside an organic edge, filled from the centre outward
    const R = Math.min(SEED_R - 4, Math.max(PLOT_R, Math.sqrt(n / Math.PI) * s * 1.05)), ph = rnd() * 2 * Math.PI, K = Math.ceil(R * 1.2 / s) + 1;
    for (let a = -K; a <= K; a++) for (let b = -K; b <= K; b++) { const u = a * s, v = b * s, rr = R * (1 + 0.18 * Math.sin(3 * Math.atan2(v, u) + ph)); if (u * u + v * v <= rr * rr) P(u, v, Math.hypot(u, v) + rnd() * 1e-3); }
  }
  return out.map(p => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100, o: p.o })).filter(p => p.x * p.x + p.y * p.y <= SEED_R * SEED_R).sort((a, b) => a.o - b.o);   // Rounded to the centimetre before the clip check, so the receipt matches what was checked
}
function seedClear(la, lo) {   // The seedling itself: inside the Liwa boundary, not on farm/settlement, no existing canopy at its point or within 5 m, and outside building, road and sightline buffers
  const c = cellAt(la, lo); if (c < 0 || !grid.mask[c] || BAD.has(grid.cls[c])) return false; if (!OSM.clearance(la, lo).ok) return false;
  const kx = M_LAT * Math.cos(la * Math.PI / 180); for (const [dx, dy] of [[0, 0], [5, 0], [-5, 0], [0, 5], [0, -5]]) if (canAt(la + dy / M_LAT, lo + dx / kx)) return false; return !(TR && TR.hit(la, lo));   // and not under or within 1.5 m of an existing crown
}
function seedlingLayout(tree_placements, winCfg, geo) {
  const CLIP = geo && geo.clip, FINE = !!(geo && geo.fine), HS = new Map(), hk = (x, y) => Math.floor(x / 6) + ':' + Math.floor(y / 6);
  const XY = (la, lo) => [lo * M_LAT * Math.cos(23.13 * Math.PI / 180), la * M_LAT];
  const crowded = (la, lo, s) => { const [x, y] = XY(la, lo), r = 0.99 * s, X = Math.floor(x / 6), Y = Math.floor(y / 6);   // Balanced spacing between neighbouring plots: no overlapping clusters
    for (let a = X - 1; a <= X + 1; a++) for (let b = Y - 1; b <= Y + 1; b++) for (const q of HS.get(a + ':' + b) || []) if ((q[0] - x) ** 2 + (q[1] - y) ** 2 < r * r) return true; return false; };
  const T = (grid.wind && grid.wind.T) || { x: 0.41, y: -0.91 }, tn = Math.hypot(T.x, T.y), tx = T.x / tn, ty = T.y / tn;
  const plots = tree_placements.map(t => {
    const cls = grid.cls[t.cell], G = geometryOf(t, cls, winCfg.layout), s0 = t.plant_spacing_m || 5, rnd = rng32(t.cell * 2654435761 >>> 0), kx = M_LAT * Math.cos(t.lat * Math.PI / 180);
    let s = s0, keep = [], blocked = 0; const want = t.dots_cap ? Math.min(t.seedlings, t.dots_cap) : t.seedlings;   // Many strips: a sample of points for display, the full count in the receipt
    const ax = G.axis ? [-G.axis[1], G.axis[0]] : [tx, ty], gg = G.g === 'belt' || G.g === 'border' || G.g === 'avenue' ? 'rows' : G.g === 'arc' ? 'crescent' : G.g, SH = G.shift || [0, 0];   // Strip: rows whose axis is parallel to the road
    for (let it = 0; it < 1; it++) { keep = []; blocked = 0;   // One step at the stated spacing: the spacing is never shrunk to squeeze in more points
      for (const p0 of candidates(gg, s, ax[0], ax[1], rnd, want)) { const p = { x: Math.round((p0.x + SH[0]) * 100) / 100, y: Math.round((p0.y + SH[1]) * 100) / 100 }; if (p.x * p.x + p.y * p.y > SEED_R * SEED_R) continue; if (keep.length >= want) break; const la = t.lat + p.y / M_LAT, lo = t.lon + p.x / kx; if (seedClear(la, lo) && (!CLIP || (CLIP(la, lo) && (!FINE || cellAt(la, lo) === t.cell))) && !crowded(la, lo, s)) keep.push(p); else blocked++; }
      if (keep.length >= want) break; }
    for (const p of keep) { const [x, y] = XY(t.lat + p.y / M_LAT, t.lon + p.x / kx), k = hk(x, y); (HS.get(k) || HS.set(k, []).get(k)).push([x, y]); }
    return { id: t.id, row: t.row, species: t.species, geometry: G.g, geometry_ar: GEO_AR[G.g], basis: G.why, spacing_engine_m: s0, pitch_m: r1(s), seedlings_engine: t.seedlings, seedlings_placed: keep.length, blocked_candidates: blocked,
      d: keep.flatMap(p => [Math.round(p.x * 100), Math.round(p.y * 100)]) };   // Offset in decimetres (east, north) from the plot centre
  });
  const by = {}; for (const p of plots) by[p.geometry] = (by[p.geometry] || 0) + 1;
  return { unit: 'cm offsets [east, north] from plot centre (tree_placements lat/lon); lat = lat0 + north_m / 111320, lon = lon0 + east_m / (111320 cos lat0)', pitch_rule: 'every plot uses its engine plant spacing exactly along and across rows; no shrink to fit', plot_m2: 2500, max_seedling_offset_m: SEED_R, wind_transport: { x: r3(tx), y: r3(ty) }, winner_layout: winCfg.layout, geometry_counts: by,
    method: 'عدد الشتلات ونوعها وتباعدها لكل قطعة من الشبكة والمحرك؛ شكل التوزيع داخل القطعة يُختار حتميًا من تصنيف التضاريس وزحف الرمل وحماية الأشجار القائمة واتجاه نقل الرمل ونمط الفائز. المحرك لا يحاكي الهندسة داخل القطعة (وحدته قطعة 50×50 م)',
    seedlings_placed: plots.reduce((a, p) => a + p.seedlings_placed, 0), plots };
}
function physicsSheet() {
  const sp = SPECIES.map(s => `${s.ar} (${s.sci}): تحمل الملوحة ${s.salTol} dS/m، تحمل الحرارة ${s.heatTol}°م، تحمل الدفن ${s.burialTol}، معامل المحصول kc ${s.kc}، تحمل الجفاف ${s.drought}، قوة ربط الرمل ${s.binder}، أقصى عمق جذور ${s.rootMax} م، أيام التأسيس ${s.estDays}، الكلفة ${s.cost} درهم + عمالة ${s.labor}، العمر ${s.lifeYears} سنة`).join('\n');
  const head = fs.readFileSync(C('env.js'), 'utf8').split('\n').slice(1, 14).join('\n').replace(/^\s*\/?\*\/?/gm, '').trim();
  return `الأنواع ومعاملاتها في المحرك:\n${sp}\n\nثوابت المحرك: عتبة تثبيت الكثيب ${E.STAB_T}، كلفة سياج السعف ${E.FENCE_COST} درهم، سعر الماء ${E.WATER_AED} درهم/م³، مضاعف كلفة الصهاريج ${E.TANKER_MUL}، الأنواع البعلية (بلا ري): ${[...SPM.RAINFED].map(k => SP_AR[k]).join('، ')}، سقف التنوع: لا يتجاوز نوع واحد 25٪ من المواقع، أنواع الأزمات: ${CR_K.map(k => CR_AR[k]).join('، ')}.\n\nوصف المحرك (من الكود):\n${head}\n\nأصناف الأرض: ${grid.classes.join('، ')}.`;
}

if (require('worker_threads').isMainThread) {
  process.env.TR_S1 = process.env.TR_S1 || '1';
  console.time('baseline'); const b = baseline(20); console.timeEnd('baseline'); console.log(JSON.stringify(b));
  BUDGET.s1 = 1; BUDGET.s2Top = 4; BUDGET.s2 = 3; BUDGET.s3Top = 2; BUDGET.s3 = 4; BUDGET.final = 20; BUDGET.lockedFinal = 20;
  BUDGET.forecast = 12; const FCJ = process.env.FC_FILE ? JSON.parse(fs.readFileSync(process.env.FC_FILE, 'utf8')) : null;
  console.time('job'); const o = job({ zone: { shape: 'hex', center: [23.14, 53.76], radius_m: 1500 }, forecast: FCJ }, p => process.stdout.write(`\r${p.stage} ${p.done}/${p.total}   `)); console.timeEnd('job');
  const r = o.receipt; console.log('\n', r.mode, 'combos', r.species_combinations_evaluated, 'scen', r.scenarios_tested, 'winner', r.winner.name, 'trees', r.tree_placements.length, 'surv', r.survival_pct, r.checksum.slice(0, 12));
  console.log(JSON.stringify(r.rows.map(x => [x.row, x.role, x.species_ar, x.seedlings_total, x.plant_spacing_m, x.water_m3_day])), JSON.stringify(r.totals));
  console.log(JSON.stringify(r.operations && { irr: r.operations.irrigation.slice(0, 2), wind: r.operations.wind, pw: r.operations.planting_windows }).slice(0, 2500));
} else if (IS_HELPER) {
  const port = WT.workerData.port, flag = new Int32Array(WT.workerData.flag);
  port.on('message', m => { let out;
    try { const env = envFor(m.zreq);
      if (m.op === 'vruns') out = { ok: vruns(env, m.cfgs, m.scs, m.days) };
      else if (m.op === 'fruns') out = { ok: fpart(env, m.cfg, m.fc, m.ks, m.CAL) };
      else if (m.op === 'lean') out = { ok: leanScreen(geoFor({ zone: m.zreq.zone }), m.cfg, m.ks, !!m.vary, !!m.wide, !!m.fl, JSON.stringify(m.zreq)) };
      else if (m.op === 'lab') out = { ok: m.ks.map(k => labRun(env, m.cfg, m.fc, k, m.pulse)) };
      else if (m.op === 'probe') { const o = {}; for (const c of m.keys) { applyConfig(env, { mix: c.mix, layout: c.layout, spacing: 1, amend: 'none' }); const r = run(env, scenario(60000), 730); let n0 = 0, n = 0; for (const t of r.plotsOut || []) { n0 += t.n0; n += t.n; } o[mixKey(c) + '|' + c.layout] = n0 ? Math.round(1000 * n / n0) / 1000 : 0; } out = { ok: o }; }
      else out = { err: 'bad op' };
    } catch (e) { if (!e || e.message !== 'cancelled') ENVC.clear(); out = { err: String(e && e.message || e).slice(0, 300) }; }
    port.postMessage(out); Atomics.store(flag, 0, 1); Atomics.notify(flag, 0); });
} else {
  const { parentPort } = require('worker_threads'); let SHEET = null; helper();
  parentPort.on('message', m => {
    if (CANCEL) Atomics.store(CANCEL, 1, m.id);
    try {
      let ok;
      if (m.op === 'meta') ok = { meta: { rows: grid.rows, cols: grid.cols, lat1: grid.lat1, lon0: grid.lon0, dlat: grid.dlat, dlon: grid.dlon, region: 'ليوا — قطاع مزيرعة', classes: grid.classes }, gen: B.hofGen, snapshot_sha256: SNAP_HASH, sheet: SHEET || (SHEET = physicsSheet()), budget: BUDGET, combos_open: configs(null).length, species: SP_AR };
      else if (m.op === 'base') ok = baseline();
      else if (m.op === 'layout') ok = seedlingLayout(m.tp, m.cfg || { layout: 'free' });
      else if (m.op === 'prep') ok = prepGPU(m.req);
      else if (m.op === 'lab') ok = labVariant(m);
      else if (m.op === 'warm') ok = warm(m.req, m.guess, p => parentPort.postMessage({ id: m.id, progress: p }));
      else if (m.op === 'job') ok = job(m.req, p => parentPort.postMessage({ id: m.id, progress: p }));
      parentPort.postMessage({ id: m.id, ok });
    } catch (e) { if (!e || e.message !== 'cancelled') ENVC.clear();   // a stop is only honoured between runs, so environments stay clean
      if (!e || e.message !== 'cancelled') console.error('job error', e && e.stack ? String(e.stack).split('\n').slice(0, 4).join(' | ') : e); parentPort.postMessage({ id: m.id, err: String(e && e.message || e).slice(0, 300) }); }
    if (CANCEL) Atomics.store(CANCEL, 1, 0);
  });
}
