'use strict';
/**
 * Liwa training environment (liwa_desert_v1): an inland sand-dune desert with no sea:
 * - two-layer sandy soil with low field capacity (0.05-0.18) and fast infiltration where water escapes below the roots
 * - groundwater lens: very saline shallow sabkha between dunes, fresher deeper water under the slopes, dry sand on the crests
 * - daily sand drift from the real drift potential (hourly ERA5 winds): burial on lee faces and root exposure on windward faces and crests;
 * vegetation and palm-frond fences reduce drift inside the site (dune stabilization)
 * - severe summer heat (sand surface adds reflected heat), sandstorms, pump failures, and rare heavy rain
 * - diversity cap: no single species exceeds 25% of planted sites
 * - plant intelligence: a neural policy per species controls stomata, growth allocation and a stress signal (plants.js), and the manager senses their alarms
 * - methods discovered by research (the research brain) are applied to every new planting as physical levers
 * Values are estimated calibrations inside the model, not field measurements.
 */
const { SPECIES, RAINFED, SPECIES_CAP, capAllows, capLimit } = require('./species');
const PL = require('./plants');
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const CLS = { interdune: 0, lowFlank: 1, upFlank: 2, crest: 3, farm: 4, built: 5 };
// [testrimth] Water floor: every living seedling gets at least 100% of its daily need (needOf) every day, by network or by tanker,
// for the whole plan period. Savings must come from species, layout and spacing, never from under-watering. Only the stress tests
// (water outage crisis, pipe failures) may cut water below the need. TR_NEED_FLOOR=0 restores the old behaviour for comparison.
const NEED_FLOOR = process.env.TR_NEED_FLOOR !== '0';
const NO_HARD_CAPS = process.env.TR_HARD_CAPS !== '1';   // [sandbox testrimth] Moderate rationing instead of hard water and budget caps
const ECW = 1.2, ECW_SUB = 0.5, SUB_AED_MUL = 2, PIT_AWC = 1.5, PIT_AED = 6;   // Pit mix: 60% sand + 25% silt/clay + 15% compost ~ water capacity x 1.5, cost 6 AED/pit (assumption) // [sandbox testrimth] Sub-line: desalinated water 0.5 dS/m at twice the water price // Irrigation water salinity (desalinated/treated blend) dS/m
// [sandbox testrimth] Field establishment regime: a drip floor for the first 150 days (0.8-1.5 L/seedling/day by growth form and season), ramped linearly to zero by day 180; after year 2, a gradual taper by root depth (deepRoot) until the end of year 5. Declared field assumptions not learned by the champion; salinity leaching is unaffected
const WBK_DAYS = 730;   // [sandbox testrimth] maintenance period of porous sand fences (two years)
const EST_REGIME = process.env.TR_EST_REGIME !== '0', EST_FULL_D = 150, EST_END_D = 180, TAPER_FROM_D = 730, TAPER_END_D = 1825;
const estFloorL = (S, age, month) => { if (age >= EST_END_D) return 0; const summer = month >= 4 && month <= 8, base = S.form === 'tree' ? (summer ? 1.5 : 1.2) : (summer ? 1.1 : 0.8); return age < EST_FULL_D ? base : base * (EST_END_D - age) / (EST_END_D - EST_FULL_D); };
const taperK = (S, age) => { if (age <= TAPER_FROM_D) return 1; const kmin = 1 - 0.65 * (S.deepRoot || 0.5), f = Math.min(1, (age - TAPER_FROM_D) / (TAPER_END_D - TAPER_FROM_D)); return 1 - (1 - kmin) * f; };
const WATER_AED = 3, TANKER_MUL = 3, TANKER_YEARS = 2, TANKER_MAX_L = 40, MAX_L = 250;
// [sandbox testrimth] Biodegradable bio-binder soil spray: a sandbox addition with declared assumptions (not part of the original Liwa physics, and the champion was not trained on it)
const CRUST_STAB = 0.55, CRUST_LIFE_D = 75, CRUST_ABRADE = 0.05, SPRAY_AED_M2 = 1.0;
const FENCE_COST = 1200;      // Palm-frond fence (checkerboard enclosures) per 2500 m2 site
const LAST_YEAR = 2025;
// Discovered method levers (research brain): the safe maximum for each lever
const LEVERS = { evap: 'تقليل تبخر الماء من الرمل', awc: 'زيادة حفظ الرمل للماء', root: 'تسريع تعمّق الجذور', heat: 'تقليل الإجهاد الحراري', salt: 'تخفيف ضرر الملوحة',
  growth: 'تسريع نمو المظلة', est: 'رفع بقاء الشتلات', water: 'ماء مجاني إضافي (لتر/يوم)', cost: 'خفض كلفة الزراعة', burial: 'تقليل الدفن والتعرية بالرمل' };
const LEVER_MAX = { evap: 0.5, awc: 0.6, root: 0.5, heat: 0.5, salt: 0.5, growth: 0.4, est: 0.5, water: 3, cost: 0.5, burial: 0.5 };
function fxOf(methods) {
  const f = { evap: 0, awc: 0, root: 0, heat: 0, salt: 0, growth: 0, est: 0, water: 0, cost: 0, burial: 0, perPlant: 0 };
  for (const m of methods || []) { if (!(m.lever in f)) continue; if (m.lever === 'water') f.water += m.mag; else f[m.lever] = 1 - (1 - f[m.lever]) * (1 - m.mag); f.perPlant += m.cost || 0; }
  return f;
}
const FX0 = fxOf([]);
// ===== Two phases: dune stabilization first, then afforestation =====
// Local drift index DI = site drift x (1 - its own stabilization) x (1 - protection from stabilized upwind sites)
// The sand-moving wind in Liwa: net transport direction ~156 deg (from north-northwest toward south-southeast)
const STAB_T = 0.25;                       // Stabilization threshold: below it the dune counts as 'stabilized' and the shade and cooling reward for Ghaf and Samr is unlocked
const PIONEERS = new Set(['rimth', 'thumam', 'arta']), TREES = new Set(['ghaf', 'samr']);
const SHELTER_M = 2500, SHELTER_MAX = 0.7; // Protection range of a stabilized belt for what lies downwind of it
const TREE_LOCKED = 0.25;
// ===== Efficiency balance (reward v3): no high score just for low spending or late planting =====
const COST_FLOOR = 25000;   // Cost floor (m3 equivalent / 5 years): spending below it does not raise efficiency
const MIN_COV = 0.15, MIN_DUNES = 0.12;   // Minimum mean planted area and mean stabilized dunes across the window
const SAMPLE_D = 30;        // Measure stabilization and coverage every 30 days then average (not a last-day snapshot) // Counted shade/cooling from a tree whose dune is not stabilized
const NBR_M = 3000;
// ===== Injected physics plugins (plugins.js): state of the isolated equations =====
const PS = {};
function plugState(w, site, t) {
  PS.tmax = w.tmax; PS.rh = w.rh || 0; PS.rain = w.rain || 0; PS.et0 = w.et0 || 0; PS.dp = w.dp || 0;
  PS.drift = site.drift; PS.rel = site.rel; PS.gwd = site.gwd; PS.gwec = site.gwec; PS.perc = site.perc; PS.sabkha = site.sabkha ? 1 : 0;
  PS.ec = t ? (t.ecLast || site.ec0) : site.ec0; PS.age = t ? t.age / 365 : 0; PS.canopy = t ? t.canopy : 0; PS.health = t ? t.health : 1; PS.bur = t ? t.bur : 0;
  PS.ws = t ? t.lastWs : 0; PS.moist = t && t.capS ? Math.min(1, t.px[0]) : 0.5; PS.fence = t ? t.fence : 0; PS.month = w.month;
  return PS;
}
const plugIn = (pl, w, site, t) => { const st = plugState(w, site, t), out = new Array(pl.length); for (let k = 0; k < pl.length; k++) out[k] = Math.max(-1.5, Math.min(1.5, pl[k].sensor.fn(st))); return out; };   // Neighbour signalling range between sites (simplification of the root/fungal network)
const DEFAULT_PLANTS = Object.fromEntries(SPECIES.map((S, i) => [S.key, PL.initPolicy(S.key, 7001 + i).w]));

const SENSORS = [
  'وضع القرار (زراعة=1 / رعاية=0)', 'الموضع على الكثيب (relative_dune_position)', 'الانحدار', 'عمق الماء الجوفي (groundwater_depth)', 'ملوحة الماء الجوفي (groundwater_salinity)',
  'ترشيح الرمل (sand_percolation)', 'خطر انجراف الرمال (sand_drift_risk)', 'كثافة الغطاء المحيط', 'الكلفة/الميزانية', 'الموسم (جيب)', 'الموسم (جيب تمام)',
  'حرارة الأسبوع', 'التبخر-نتح', 'توقع المطر', 'ملوحة التربة', 'سهولة الوصول للري',
  'نوع: تحمّل الجفاف', 'نوع: تحمّل الملوحة', 'نوع: استهلاك الماء', 'نوع: حجم المظلة', 'نوع: تحمّل الدفن', 'نوع: تحمّل الحرارة', 'نوع: تثبيت الرمل',
  'رطوبة الطبقة السطحية', 'رطوبة الطبقة العميقة', 'الإجهاد المائي', 'صحة النبات', 'العمر', 'وصول الجذور للماء الجوفي', 'حجم المظلة', 'الدفن بالرمل', 'إشارة عطش', 'سبخة',
  'أزمة: عاصفة رملية', 'أزمة: موجة حر', 'أزمة: عطل الضخ', 'أزمة: سيل نادر',
  // Co-evolution senses (added to the existing brain without erasing what it learned): plant alarms via the root network
  'إنذار النبات في الموقع (إشارة فطرية)', 'إنذارات المواقع المجاورة (شبكة الجذور)', 'متوسط إنذار المشروع',
];
const ACTIONS = ['قرار الزراعة', 'ملاءمة النوع', 'الري السطحي', 'الري العميق (تحت السطح)', 'غسيل الأملاح', 'سياج سعف (حظائر رملية)'];

const needOf = (S, canopy, et0) => et0 * S.kc * (1.5 + 0.6 * canopy);
const spacingFor = S => clamp(Math.sqrt(S.maxCanopy) * 1.15, 1.6, 14);
const nOf = (S, spMul = 1, af = 1) => { const s = clamp(spacingFor(S) * spMul, 1.4, 14); return { spacing: s, n: clamp(Math.floor(2500 * af / (s * s)), 2, 400) }; };   // [sandbox testrimth] af: fraction of the plot area inside a small polygon
const heightOf = t => Math.max(0.25, t.S.hMax * Math.sqrt(clamp(t.canopy / t.S.maxCanopy, 0.01, 1)));

function mulberry32(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function siteOf(g, i) {
  return { k: g.cls[i], rel: g.rel[i], slope: g.slope[i], elev: g.elev[i], gwd: g.gwd[i], gwec: g.gwec[i], ec0: g.ec0[i], perc: g.perc[i], theta: g.theta[i],
    ero: g.ero[i], depo: g.depo[i], drift: g.drift[i], sabkha: g.sabkha[i], distRoad: g.distRoad[i], farm: g.farm[i],
    gwAvail: clamp(1.1 - g.gwd[i] / 40, 0.04, 0.9) };
}
function accessOf(s) {
  const irrigable = s.farm === 1 || s.distRoad <= 1500;
  return { irrigable, pipe: irrigable ? Math.round(1200 + s.distRoad * 2 + s.slope * 120) : 0, tanker: irrigable ? 0 : 900,
    sense: irrigable ? 0.3 + 0.7 * clamp(1 - s.distRoad / 1500, 0, 1) : 0 };
}

// ===== One-day physics for a batch of identical plants =====
function caps(t, s) {
  const Az = Math.min(t.share, 1.5 + 0.5 * t.canopy), th = s.theta * (t.treated ? 1.4 : 1) * (1 + (t.fx ? t.fx.awc : 0)) * (t.st && t.st.pit ? PIT_AWC : 1);   // [sandbox testrimth] Flower-bed pit mix
  return { Az, capS: Az * 0.3 * th * 1000, capD: Az * 1.2 * th * 1000 };
}
function treeDay(t, S, s, c) {
  const { capS, capD, Az } = caps(t, s);
  if (t.ms == null) { t.ms = capS * 0.6; t.md = capD * 0.4; t.ec = s.ec0 * (t.treated ? 0.45 : 1) + 0.4; t.inE = 0; t.lfE = 0; t.irE = 0; t.logDays = 0; }
  t.capS = capS; t.capD = capD;
  let ms = Math.min(t.ms, capS * 1.05), md = Math.min(t.md, capD * 1.05);
  const rainL = c.rainMM * Az * (t.treated ? 0.8 : 1);
  const irrL = c.dose * c.eff + (c.leachL || 0) * 0.95 + (t.fx ? t.fx.water : 0);
  ms += rainL + irrL; md += (c.deepL || 0) * 0.95;
  let leach = 0;
  if (ms > capS) { md += ms - capS; ms = capS; }
  if (md > capD) { leach = md - capD; md = capD; }
  const drain = Math.max(0, md - 0.75 * capD) * (0.1 + 0.5 * s.perc); md -= drain; leach += drain;      // Sand drains quickly
  // Deep moisture store in dune sand (1.5-4.5 m): the sand keeps part of the water that percolates below the shallow roots (~3% by volume)
  // and deep roots (Arta, Rimth, Ghaf) reach it; this is how native plants survive after irrigation ends
  const capV = Az * 3 * 0.03 * 1000;
  t.vad = Math.min(capV, ((t.vad || 0) + leach * 0.6) * 0.999);
  const inW = rainL + irrL + (c.deepL || 0) * 0.95;
  t.inE = t.inE * 0.93 + inW * 0.07; t.lfE = t.lfE * 0.93 + leach * 0.07; t.irE = t.irE * 0.93 + (irrL + (c.deepL || 0) * 0.95) * 0.07;
  const LF = t.lfE / Math.max(1, t.inE), irrShare = t.irE / Math.max(1, t.inE);
  // Capillary rise of salts in sabkha (shallow saline water + evaporation)
  const capRise = s.sabkha && !t.treated ? 2.5 * clamp(1 - (s.gwd - 5) / 10, 0, 1) : 0;
  const target = s.ec0 * (t.treated ? 0.45 : 1) + 0.3 + (t.ecw != null ? t.ecw : ECW) * irrShare * clamp(0.5 / (LF + 0.06), 0.5, 6) + capRise;
  t.ec += (target - t.ec) * 0.03;
  if (leach > 0) t.ec -= (t.ec - 0.3) * Math.min(0.6, leach / (ms + md + leach)) * 0.8;
  t.ec = clamp(t.ec, 0.3, 45);
  const evap = Math.min(ms, c.et0 * Az * 0.3 * (ms / capS) * (1 - 0.35 * s.perc) * (1 - 0.6 * (c.cf || 0)) * (1 - (t.fx ? t.fx.evap : 0)));   // Dry sand forms an insulating mulch
  ms -= evap;
  const demand = c.demand0;
  const reach = clamp((t.root - 0.3 * s.gwd) / (0.7 * s.gwd), 0, 1); t.reach = reach;
  const gw = S.deepRoot * reach * s.gwAvail * demand * (c.comp || 1);
  const ecEff = t.ec + (c.extraSalt || 0) + s.gwec * 0.35 * reach * S.deepRoot;
  const osm = clamp(1 - Math.max(0, ecEff - 0.5 * S.salTol) / (1.5 * S.salTol), 0.15, 1);
  const rf = clamp((t.root - 0.3) / 1.2, 0, 1), need = Math.max(0, demand - gw);
  const fromS = Math.min(ms, need * (1 - 0.7 * rf) * Math.min(1, ms / (0.45 * capS)) * osm);
  const fromD = Math.min(md, Math.max(0, need - fromS) * rf * Math.min(1, md / (0.35 * capD)) * osm);
  const vf = clamp((t.root - 1.5) / 3, 0, 1);
  const fromV = Math.min(t.vad, Math.max(0, need - fromS - fromD) * vf * Math.min(1, t.vad / (0.3 * capV)) * osm);
  ms -= fromS; md -= fromD; t.vad -= fromV; t.ms = ms; t.md = md;
  const ws = demand > 0 ? clamp(1 - (fromS + fromD + fromV + gw) / demand, 0, 1) : 0;
  t.logDays = ms >= 0.97 * capS && md >= 0.97 * capD ? t.logDays + 1 : 0;
  const dLog = t.logDays > 3 ? 0.01 : 0;
  const dSalt = 0.006 * Math.max(0, ecEff - S.salTol) * (c.young ? 1.2 : 0.8) * (1 - (t.fx ? t.fx.salt : 0));
  return { ws, gw, ecEff, dLog, dSalt, leach };
}

// ===== Senses (same order in training and display) =====
function sense(o) {
  const s = o.site, S = o.S, t = o.t, fc = o.fc, ang = 2 * Math.PI * (o.month || 0) / 12, cr = o.crisis;
  return [
    o.mode ? 1 : 0, s.rel, s.slope / 30, clamp(s.gwd / 100, 0, 1), clamp(s.gwec / 25, 0, 1.2), s.perc, s.drift * (0.4 + 0.6 * clamp(fc.dp / 30, 0, 1.5)) * (1 - (o.stab || 0)),
    Math.min(1, o.cf || 0), o.mode ? Math.min(2, o.costRatio || 0) / 2 : Math.min(2, o.budgetRatio || 0) / 2, Math.sin(ang), Math.cos(ang),
    (fc.tmax - 40) / 10, fc.et0 / 12, Math.min(1, fc.rain / 10), (t && t.ecLast != null ? t.ecLast : s.ec0) / 20, o.access == null ? 1 : o.access,
    S.drought, S.salTol / 20, S.kc, Math.min(1.5, S.maxCanopy / 70), S.burialTol, (S.heatTol - 48) / 5, S.binder,
    t && t.capS ? t.ms / t.capS : 0, t && t.capD ? t.md / t.capD : 0, t ? t.lastWs || 0 : 0, t ? t.health : 0, t ? Math.min(1, t.age / S.estDays) : 0, t ? t.reach || 0 : 0,
    t ? Math.min(1, t.canopy / S.maxCanopy) : 0, t ? Math.min(1.5, (t.bur || 0) / 100 / heightOf(t)) : 0, t && t.sig ? 1 : 0, s.sabkha ? 1 : 0,
    cr && cr.type === 'storm' ? 1 : 0, cr && cr.type === 'heat' ? 1 : 0, cr && cr.type === 'outage' ? 1 : 0, cr && cr.type === 'rain' ? 1 : 0,
    t ? t.sigE || 0 : 0, o.pnbr || 0, o.preg || 0,
  ];
}
// Read-only states for the strategy layer
function plantState(o) {
  const s = o.site, ang = 2 * Math.PI * (o.month || 0) / 12;
  return { dune: s.rel, slope: s.slope / 30, gwd: clamp(s.gwd / 100, 0, 1), gwec: clamp(s.gwec / 25, 0, 1.2), perc: s.perc, drift: s.drift, ec: s.ec0 / 20, sabkha: s.sabkha ? 1 : 0,
    access: o.access, cf: 0, go: o.go, fit: o.fit, cost: Math.min(2, o.costRatio || 0), msin: Math.sin(ang), mcos: Math.cos(ang),
    drought: o.S.drought, saltol: o.S.salTol / 20, burtol: o.S.burialTol, binder: o.S.binder };
}
function irrState(o) {
  const s = o.site, S = o.S, t = o.t, fc = o.fc, ang = 2 * Math.PI * (o.month || 0) / 12, need = Math.max(0.5, o.need);
  return { moistS: t.capS ? t.ms / t.capS : 0, moistD: t.capD ? t.md / t.capD : 0, ws: t.lastWs || 0, health: t.health, age: Math.min(1, t.age / S.estDays),
    ec: (t.ecLast != null ? t.ecLast : s.ec0) / Math.max(1, S.salTol), et0: fc.et0 / 12, tmax: (fc.tmax - 40) / 10, rain: Math.min(1, fc.rain / 10),
    drift: s.drift * clamp(fc.dp / 30, 0, 1.5), burial: Math.min(1.5, (t.bur || 0) / 100 / heightOf(t)), gwd: clamp(s.gwd / 100, 0, 1), gwec: clamp(s.gwec / 25, 0, 1.2), perc: s.perc,
    msin: Math.sin(ang), mcos: Math.cos(ang), crisis: o.crisis ? 1 : 0, budget: Math.min(2, o.budgetRatio || 0) / 2, drought: S.drought,
    surf: o.a.surfL / need, deep: o.a.deepL / need, leach: o.a.leach ? 1 : 0 };
}
const decode = (o, need) => ({ plant: o[0], fit: o[1], surfL: Math.min(MAX_L, o[2] * 1.5 * need), deepL: Math.min(MAX_L, o[3] * 1.5 * need), leach: o[4] > 0.5, fence: o[5] > 0.5 });
const CRISES = { storm: 2, heat: 4, outage: 3, rain: 1 };
function crisisWeather(w, c, k) {
  const m = c.mag;
  if (c.type === 'storm') return Object.assign({}, w, { dp: w.dp + 60 * m, et0: w.et0 * 1.5, rh: Math.max(5, w.rh - 15) });
  if (c.type === 'heat') return Object.assign({}, w, { tmax: w.tmax + 4 * m, et0: w.et0 * 1.25, rh: Math.max(4, w.rh - 10) });
  if (c.type === 'rain') return Object.assign({}, w, { rain: 45 * m, rh: 80, et0: w.et0 * 0.5, tmax: w.tmax - 5 });
  return w;
}

class LiwaEnv {
  constructor(grid, weather) {
    this.g = grid; this.W = weather; this.years = {};
    weather.time.forEach((t, j) => { const y = +t.slice(0, 4); if (y <= LAST_YEAR) (this.years[y] = this.years[y] || []).push(j); });
    this.sites = this.sampleSites();
    // Neighbours of each site (for fungal signals): sites within 3 km, weighted by decreasing distance
    const g = grid, rc = i => [Math.floor(i / g.cols), i % g.cols];
    this.nbrs = this.sites.map(a => { const [ra, ca] = rc(a.cell); return this.sites.filter(b => b !== a).map(b => { const [rb, cb] = rc(b.cell), d = Math.hypot(ra - rb, ca - cb) * g.cell; return [b.idx, d]; })
      .filter(([, d]) => d <= NBR_M).sort((x, y) => x[1] - y[1]).slice(0, 5).map(([j, d]) => [j, 1 / (1 + d / 1000)]); });
    // Upwind: site j protects i if the direction from j to i is close to the sand-transport direction (~156 deg)
    const T = (g.wind && g.wind.T) || { x: 0.41, y: -0.91 };
    this.windRdd = (g.wind && g.wind.rdd) || 156;
    this.upwind = this.sites.map(a => { const [ra, ca] = rc(a.cell); const out = [];
      for (const b of this.sites) { if (b === a) continue; const [rb, cb] = rc(b.cell), e = (ca - cb) * g.cell, n = -(ra - rb) * g.cell, d = Math.hypot(e, n);
        const al = (e * T.x + n * T.y) / Math.max(1, d); if (d <= SHELTER_M && al > 0.5) out.push([b.idx, 0.7 * al * Math.exp(-d / 1200)]); }
      return out; });
  }
  // Protection of site i from stabilized upwind sites (0..0.7)
  shelterOf(R, i) { let keep = 1 - (this.sites[i].extShelter || 0); for (const [j, k] of this.upwind[i]) { const b = R.batches[j]; if (b && b.n > 0) keep *= 1 - k * stabOf(b); } return Math.min(SHELTER_MAX, 1 - keep); }   // [sandbox testrimth] extShelter: existing upwind trees from satellite
  // Current drift state for all sites: local index, reduction ratio, and share of stabilized dunes
  driftState(R) {
    const DI = [], sh = []; let d0 = 0, d1 = 0, ex = 0, exOk = 0;
    for (const st of this.sites) { const i = st.idx, b = R.batches[i], own = b && b.n > 0 ? stabOf(b) : 0, s = this.shelterOf(R, i), di = st.site.drift * (1 - own) * (1 - s);
      DI.push(di); sh.push(s); d0 += st.site.drift; d1 += di; if (st.site.drift >= STAB_T) { ex += st.site.drift; if (di < STAB_T) exOk += st.site.drift; } }
    return { DI, shelter: sh, driftRed: d0 ? 1 - d1 / d0 : 0, dunesStab: ex ? exOk / ex : 1 };
  }
  // 36 real sites spread over dune positions (interdune/sabkha, slopes, crests, farm margins)
  sampleSites() {
    const g = this.g, rng = mulberry32(2312), N = g.rows * g.cols, by = {};
    for (let i = 0; i < N; i++) if (g.mask[i]) { const key = g.cls[i] === CLS.interdune ? (g.sabkha[i] ? 'sabkha' : 'interdune') : g.cls[i]; (by[key] = by[key] || []).push(i); }
    const quota = [['interdune', 5], ['sabkha', 4], [CLS.lowFlank, 8], [CLS.upFlank, 8], [CLS.crest, 6], [CLS.farm, 5]], out = [];
    for (const [k, n] of quota) { let L = by[k] || []; if (!L.length && k === CLS.farm) L = (by[CLS.lowFlank] || []).filter(i => g.distRoad[i] < 300); for (let r = 0; r < n && L.length; r++) out.push(L[Math.floor(rng() * L.length)]); }
    return out.map((c, idx) => {
      const site = siteOf(g, c), acc = accessOf(site), treated = site.sabkha ? 1 : 0;      // Sabkha needs raised beds and replaced soil
      return { idx, cell: c, k: site.k, site, acc, treated, siteCost: acc.pipe + acc.tanker + (treated ? 3000 : 0) + (site.k === CLS.crest ? 600 : 0) };
    });
  }
  allowed(st) { const out = []; SPECIES.forEach((S, i) => { if (!st.acc.irrigable && !RAINFED.has(S.key)) return; out.push(i); }); return out; }
  weather(startYear, days) {
    const W = this.W, out = []; let y = startYear;
    while (out.length < days) {
      const arr = this.years[y] || this.years[1980];
      for (let k = 0; k < arr.length && out.length < days; k++) { const j = arr[k]; out.push({ tmax: W.tmax[j], rh: W.rh[j], rain: W.rain[j] || 0, et0: Math.max(0.5, W.et0[j] || 6), dp: W.dp[j] || 0, month: +W.time[j].slice(5, 7) - 1, date: W.time[j] }); }
      y = y >= LAST_YEAR ? 1980 : y + 1;
    }
    return out;
  }
  fc(W, d, rng) {
    let t = 0, et = 0, rain = 0, dp = 0, n = 0;
    for (let k = d; k < Math.min(W.length, d + 7); k++) { t += W[k].tmax; et += W[k].et0; rain += W[k].rain; dp += W[k].dp; n++; }
    return { tmax: t / n + (rng() - 0.5), et0: et / n, rain: rain * (0.6 + rng() * 0.8), dp: dp * (0.7 + rng() * 0.6) };
  }

  run(policy, opts = {}) { const R = this.start(policy, opts); while (R.d < R.days) this.day(R); return this.finish(R); }

  // ===== Start a simulation (5-year training or the daily live simulation) =====
  start(policy, opts = {}) {
    const days = opts.days || 1825, window = opts.window || 1996, nS = this.sites.length;
    const res = { water: 0, tankerW: 0, leachN: 0, deepW: 0, surfW: 0, planted: 0, plantedSites: 0, dead: 0, shade: 0, stab: 0, fences: 0, refences: 0, plantMonths: new Array(12).fill(0),
      spBy: {}, spSites: {}, bankrupt: 0, costs: 0, liters: 0, lN: 0, capBlocked: 0, causes: { thirst: 0, heat: 0, salt: 0, burial: 0, deflation: 0, other: 0 }, chaos: { pipe: 0, crisis: 0 },
      stratErrors: 0, plugCost: 0, plugInst: {}, plugDays: 0, smpN: 0, smpDR: 0, smpDS: 0, smpCov: 0, premature: 0, phase1Sites: 0, alerts: 0, responded: 0, sigSum: 0, sigN: 0, stomSum: 0, allocSum: 0 };
    const rng = mulberry32(opts.seed || window * 31 + 7), chaos = opts.chaos !== false;
    const R = { policy, opts, days, window, rng, chaos, strat: opts.strategy || {}, W: opts.W || this.weather(window, days), nS, annual: nS * 2500, res,
      budget: nS * 2500 / 4, batches: new Array(nS).fill(null), plots: [], bySites: {}, totalSites: 0, cr: null, dry: 0, d: 0,
      etMul: chaos ? 0.92 + rng() * 0.16 : 1, dpMul: chaos ? 0.8 + rng() * 0.4 : 1,
      plants: Object.assign({}, DEFAULT_PLANTS, this.plants || {}, opts.plants || {}), fx: fxOf(opts.methods || this.methods), sigma: new Float64Array(nS), sigPrev: new Float64Array(nS), shelter: new Float64Array(nS),
      ev: opts.onEvent || null, force: null, fc: null };
    return R;
  }
  nbrSig(R, i) { let s = 0, w = 0; for (const [j, k] of this.nbrs[i]) { s += R.sigPrev[j] * k; w += k; } return w ? s / w : 0; }

  // ===== One day =====
  day(R) {
    const d = R.d, res = R.res, rng = R.rng, nS = R.nS, strat = R.strat, policy = R.policy, batches = R.batches;
    let w = R.W[d];
    if (w.date.endsWith('-01')) {
      R.budget += R.annual / 12;
      if (this.plugins) for (const t of R.batches) if (t && t.plug && t.n > 0) for (let k = 0; k < this.plugins.length; k++) if (t.plug[k]) {
        const rt = this.plugins[k], up = rt.upkeep / 12 * t.n; R.budget -= up; res.costs += up; res.plugCost = (res.plugCost || 0) + up;
        if (d - t.plugDay[k] > rt.life * 365) t.plug[k] = 0;   // Expired: may be rebuilt by a new decision
      }
    }
    if (R.etMul !== 1 || R.dpMul !== 1) w = Object.assign({}, w, { et0: w.et0 * R.etMul, dp: w.dp * R.dpMul });
    let crEnded = false;
    if (R.cr && d >= R.cr.until) { if (R.ev) R.ev('crisisEnd', R.cr); R.cr = null; crEnded = true; }
    if (!R.cr && R.force) { const f = R.force; R.force = null; R.cr = { type: f.type, day0: d, until: d + CRISES[f.type], mag: f.mag || 1, forced: true }; res.chaos.crisis++; if (R.ev) R.ev('crisis', R.cr); }
    if (R.chaos && !R.cr && d > 30 && rng() < 1 / 450) {
      const ks = Object.keys(CRISES), type = ks[Math.floor(rng() * ks.length)];
      R.cr = { type, day0: d, until: d + CRISES[type], mag: 0.8 + rng() * 0.4 }; res.chaos.crisis++; if (R.ev) R.ev('crisis', R.cr);
    }
    const cr = R.cr;
    if (cr) w = crisisWeather(w, cr, d - cr.day0);
    R.today = w;
    R.dry = w.rain > 2 ? 0 : R.dry + 1;
    R.sigPrev.set(R.sigma);
    for (let i = 0; i < nS; i++) R.shelter[i] = this.shelterOf(R, i);
    let preg = 0, pn = 0; for (let i = 0; i < nS; i++) if (batches[i]) { preg += R.sigPrev[i]; pn++; } preg = pn ? preg / pn : 0; R.preg = preg;
    const careDay = d % 7 === 0 || !!cr || crEnded;
    const fc = careDay || d % 14 === 0 || (R.opts.calStarts && R.opts.calStarts.has(d)) ? this.fc(R.W, d, rng) : null; if (fc) R.fc = fc;
    const budgetQ = R.annual / 4;
    const fb = () => NO_HARD_CAPS ? Math.max(R.budget, budgetQ) : R.budget;   // [sandbox testrimth] The senses see a funded budget: planting and irrigation are never blocked by the budget ledger
    // ===== Planting every two weeks on empty sites (with the 25% diversity cap) =====
    const CAL = R.opts.cal || null;   // [sandbox testrimth] Seasonal calendar: {species: [[from,to]...]} in track days
    if (d % 14 === 0 || (CAL && R.opts.calStarts && R.opts.calStarts.has(d))) {
      for (let i = 0; i < nS; i++) {
        if (batches[i]) continue;
        const st = this.sites[i], SS = R.opts.siteSp; let al = this.allowed(st);
        if (SS) { if (!SS[i]) continue; al = al.filter(sp => SPECIES[sp].key === SS[i]); }   // [sandbox testrimth] Plan execution: plot species from the final plan
        if (!al.length) continue;
        let best = null; const pnbr = this.nbrSig(R, i);
        const calOf = sp => CAL && CAL[SPECIES[sp].key], calFree = CAL ? al.filter(sp => calOf(sp) && calOf(sp).some(([a, b]) => d >= a && d <= b)) : [];
        for (const sp of (calFree.length ? calFree : al)) {
          if (calOf(sp) && !calFree.includes(sp)) continue;   // A species with a calendar, outside its window
          if (d % 14 !== 0 && !calFree.includes(sp)) continue;
          if (!st.aes && (CAL ? (R.bySites[sp] || 0) + 1 > capLimit(nS) : !capAllows(R.bySites, R.totalSites, sp))) { res.capBlocked++; continue; }   // [sandbox testrimth] The flowering edge in aesthetic mode is outside the diversity cap // [sandbox testrimth] With the calendar: the cap is 25% of all zone plots
          const S = SPECIES[sp], { n } = nOf(S, st.spMul || 1, st.areaFrac || 1), cost = st.siteCost + n * ((S.cost + S.labor) * (1 - R.fx.cost) + R.fx.perPlant);
          const x = sense({ mode: 1, site: st.site, S, fc, month: w.month, cf: 0, costRatio: cost / Math.max(1, fb()), access: st.acc.sense, crisis: cr, pnbr, preg, stab: R.shelter[i] });
          const xx = this.plugins && this.plugins.length ? x.concat(plugIn(this.plugins, w, st.site, null)) : x;
          const o = policy(xx, { mode: 1, S, st, month: w.month, budget: fb(), cost });
          if (!best || o[1] > best.fit) best = { sp, S, fit: o[1], go: o[0], fence: !!st.wbk || (!st.noFence && (o[5] > 0.5 || !!st.forceFence)), cost, n, o, cal: calFree.includes(sp) };
        }
        if (!best || (best.go <= 0.5 && !best.cal && !st.aes)) continue;   // [sandbox testrimth] Aesthetic mode: planting is a design decision; the network chooses species, irrigation and timing
        let spMul = st.spMul || 1;   // [sandbox testrimth] Planting density per site
        if (strat.plant) {
          const e0 = strat.plant.errors, out = strat.plant.eval(plantState({ site: st.site, S: best.S, go: best.go, fit: best.fit, costRatio: best.cost / Math.max(1, fb()), month: w.month, access: st.acc.sense }));
          res.stratErrors += strat.plant.errors - e0;
          if (1 + out.prio < 0.5 && !best.cal && !st.aes) continue;
          spMul = (st.spMul || 1) * (1 + out.spacing);
          const n2 = nOf(best.S, spMul, st.areaFrac || 1).n; best.cost = st.siteCost + n2 * ((best.S.cost + best.S.labor) * (1 - R.fx.cost) + R.fx.perPlant); best.n = n2;
        }
        const cost = best.cost + (best.fence ? FENCE_COST : 0) + (st.spray ? SPRAY_AED_M2 * 2500 : 0) + (st.pit && best.S.mind === 'ornamental' ? (best.n || 0) * PIT_AED : 0);   // [sandbox testrimth] Spray cost over the plot area
        const capF0 = best.cal || st.aes;   // [sandbox testrimth] Beautification is capital-funded, like the planting calendar
        if (!NO_HARD_CAPS && R.budget < cost && !capF0) continue;   // [sandbox testrimth] No hard budget cap: the full cost is counted and planting is never deferred // [sandbox testrimth] Calendar seedlings are pre-funded (capital), not from the operating budget
        const t = this.mkBatch(R, st, best.sp, spMul, best.fence); t.plantedDay = d; t.plantCost = cost; batches[i] = t; R.plots.push(t); if (st.spray) { t.crust = 1; res.sprayed = (res.sprayed || 0) + 1; }
        if (st.aes && st.subline && t.S.mind === 'ornamental') { t.subLine = true; t.ecw = ECW_SUB; }   // [sandbox testrimth] A dedicated low-salinity drip sub-line for flowering shrubs
        // Phase 2 locked: Ghaf/Samr on a dune whose local drift is above the threshold (after the planting fence and upwind protection) = early planting, penalised
        t.di0 = st.site.drift * (1 - (best.fence ? 0.6 : 0)) * (1 - R.shelter[i]);
        if (TREES.has(t.S.key) && t.di0 >= STAB_T) { t.premature = true; res.premature++; }
        if (this.plugins) for (let k = 0; k < this.plugins.length; k++) if ((best.o[ACTIONS.length + k] || 0) > 0.5) this.plugInstall(R, t, k);
        if (PIONEERS.has(t.S.key) || best.fence) res.phase1Sites++;
        if (capF0) { res.calCapital = (res.calCapital || 0) + cost; res.calPlots = (res.calPlots || 0) + 1; } else R.budget -= cost; res.costs += cost; res.planted += t.n; res.plantedSites++; res.plantMonths[w.month] += t.n; if (best.fence) res.fences++;
        R.bySites[best.sp] = (R.bySites[best.sp] || 0) + 1; R.totalSites++;
        res.spBy[t.S.key] = (res.spBy[t.S.key] || 0) + t.n; res.spSites[t.S.key] = (res.spSites[t.S.key] || 0) + 1;
        if (R.ev) R.ev('plant', { t, cost });
      }
    }
    // ===== Care (the manager reads plant alarms) =====
    if (careDay) {
      for (let i = 0; i < nS; i++) {
        const t = batches[i]; if (!t || t.n <= 0) continue;
        const need = needOf(t.S, t.canopy, fc.et0), cf = Math.min(0.9, t.n * t.canopy / 2500);
        const x = sense({ mode: 0, site: t.st.site, S: t.S, fc, month: w.month, cf, budgetRatio: fb() / budgetQ, t, access: t.st.acc.sense, crisis: cr, stab: 1 - (1 - stabOf(t)) * (1 - R.shelter[i]), pnbr: this.nbrSig(R, i), preg });
        const xx = this.plugins && this.plugins.length ? x.concat(plugIn(this.plugins, w, t.st.site, t)) : x;
        const o0 = policy(xx, { mode: 0, S: t.S, st: t.st, t, need, month: w.month, budget: fb() }), a = decode(o0, need);
        if (this.plugins) for (let k = 0; k < this.plugins.length; k++) if ((o0[ACTIONS.length + k] || 0) > 0.5 && !(t.plug && t.plug[k])) this.plugInstall(R, t, k);
        let sL = a.surfL, dL = a.deepL;
        if (strat.irr) {
          const e0 = strat.irr.errors, out = strat.irr.eval(irrState({ site: t.st.site, S: t.S, t, fc, month: w.month, budgetRatio: fb() / budgetQ, crisis: cr, a, need }));
          res.stratErrors += strat.irr.errors - e0;
          sL = Math.min(MAX_L, sL * (1 + out.surf)); dL = Math.min(MAX_L, dL * (1 + out.deep)); a.leach = ((a.leach ? 1 : 0) + out.leach) > 0.5;
        }
        if (t.S.mind === 'palm' && t.st.acc.irrigable) sL = Math.max(sL, (t.age < 365 ? 30 : (w.month >= 4 && w.month <= 8 ? 50 : 30)) - dL);
        if (t.S.mind === 'ornamental' && t.st.acc.irrigable) { const fl = Math.max(t.age < 120 ? 10 : 4, 0.9 * need); if (sL + dL < fl) { const add = fl - sL - dL; sL += add / 2; dL += add / 2; } }   // [sandbox testrimth] Default aesthetic drip for flowering shrubs: 90% of the water demand computed by the engine (needOf), minimum 10 L during establishment and 4 L after
        if (EST_REGIME && t.S.mind !== 'palm' && t.S.mind !== 'ornamental') { const fl = estFloorL(t.S, t.age, w.month); if (fl > sL + dL) sL += fl - sL - dL; else if (t.age > TAPER_FROM_D) { const k = taperK(t.S, t.age); sL *= k; dL *= k; } }   // [sandbox testrimth] establishment floor, then root-depth taper
        if (!t.st.acc.irrigable) { const cap = t.age < TANKER_YEARS * 365 ? TANKER_MAX_L : 0, tot = sL + dL; if (tot > cap) { const k = cap / Math.max(1e-9, tot); sL *= k; dL *= k; } }
        if (NEED_FLOOR && sL + dL < need) sL += need - sL - dL;   // water floor (tanker sites included, all plan years)
        if (t.st.wbk && t.age < WBK_DAYS && t.fence < 0.5) { t.fence = 1; R.budget -= FENCE_COST; res.costs += FENCE_COST; res.refences++; res.wbkRenew = (res.wbkRenew || 0) + 1; }   // [sandbox testrimth] porous sand fence on the windward row of road-protection corridors: renewed until the end of year 2, then left to decay
        // Frond fence during care (renew or add), a possible response to a burial alarm
        let fenced = false;
        if (a.fence && !t.st.noFence && t.fence < 0.25 && t.st.site.drift > 0.05 && (NO_HARD_CAPS || R.budget > 2 * FENCE_COST)) { t.fence = 1; R.budget -= FENCE_COST; res.costs += FENCE_COST; res.refences++; fenced = true; if (R.ev) R.ev('fence', { t }); }
        // Did the manager respond to the plant alarm? (irrigation +20% or more, leaching, or a fence within 14 days of the alarm)
        if (t.alertDay != null && d - t.alertDay <= 14 && !t.alertDone && ((sL + dL) > 1.2 * (t.irr + t.deep) + 0.5 || a.leach || fenced)) { t.alertDone = true; res.responded++; if (R.ev) R.ev('respond', { t, before: t.irr + t.deep, after: sL + dL, leach: a.leach, fenced }); }
        t.irr = sL; t.deep = dL; t.leachNow = a.leach; if (a.leach) res.leachN++;
        res.liters += (sL + dL) * t.n; res.lN += t.n;
      }
    }
    // ===== Today =====
    let dayCost = 0, dayW = 0; const bankrupt = !NO_HARD_CAPS && R.budget <= 0; if (bankrupt) res.bankrupt++;   // [sandbox testrimth] Irrigation never stops because of the budget
    for (let i = 0; i < nS; i++) {
      const t = batches[i]; if (!t || t.n <= 0) { R.sigma[i] = 0; continue; }
      if (R.chaos && t.fail <= 0 && rng() < 0.002) { t.fail = 3 + Math.floor(rng() * 8); res.chaos.pipe++; }
      const off = t.fail > 0 ? (t.fail--, true) : (bankrupt && !t.subLine);   // [sandbox testrimth] The sub-line has a separate operating budget
      const capF = cr && cr.type === 'outage' && t.st.acc.irrigable ? 0.3 : 1;
      const nd = needOf(t.S, t.canopy, w.et0);
      if (NEED_FLOOR && !off && capF === 1 && t.irr + t.deep < nd) t.irr += nd - t.irr - t.deep;   // daily water floor against today's demand
      const sL = off ? 0 : t.irr * capF, dL = off ? 0 : t.deep * capF, leachL = !off && t.leachNow ? 0.35 * ((t.capS || 30) + (t.capD || 120)) * capF : 0; t.leachNow = false;
      const vol = (sL + dL + leachL) * t.n / 1000;
      // water-floor audit, in seedling-days: all days, days in a stress test (outage or pipe failure), and days watered below the need
      const C = res.causes; C._wf_days = (C._wf_days || 0) + t.n; if (off || capF < 1) C._wf_stress = (C._wf_stress || 0) + t.n; else if (sL + dL < nd * (1 - 1e-9)) C._wf_short = (C._wf_short || 0) + t.n;
      res.water += vol; dayW += vol; res.surfW += sL * t.n / 1000; res.deepW += dL * t.n / 1000; if (!t.st.acc.irrigable) res.tankerW += vol;
      if (t.subLine) { res.subLineW = (res.subLineW || 0) + vol; res.subLineCost = (res.subLineCost || 0) + vol * WATER_AED * SUB_AED_MUL; } else dayCost += vol * WATER_AED * (t.st.acc.irrigable ? 1 : TANKER_MUL);
      this.stepTree(t, w, R.dry, rng, { cr, sL, dL, leachL, nbr: this.nbrSig(R, i), shelter: R.shelter[i], pl: this.plugins }, res, R.ev);
      R.sigma[i] = t.n > 0 ? t.sigma : 0;
      // New alarm: the site signal exceeded 0.6
      if (t.sigE > 0.6 && !t.alerting) { t.alerting = true; t.alertDay = d; t.alertDone = false; res.alerts++; if (R.ev) R.ev('alert', { t }); }
      else if (t.alerting && t.sigE < 0.4) t.alerting = false;
      if (t.n <= 0) { if (R.ev) R.ev('lost', { t }); batches[i] = null; R.sigma[i] = 0; }
    }
    R.budget -= dayCost; res.costs += dayCost; R.dayW = dayW; R.dayCost = dayCost;
    if (d % SAMPLE_D === SAMPLE_D - 1) this.sample(R);
    R.d++;
  }
  // Periodic sample: drift reduction, stabilized dunes and coverage (maturity-weighted: a seedling under one year counts partially)
  sample(R) {
    const DS = this.driftState(R), res = R.res; let area = 0;
    for (const t of R.batches) if (t && t.n > 0) area += Math.min(2500, t.n * t.share) * Math.min(1, t.age / 365);
    res.smpN++; res.smpDR += DS.driftRed; res.smpDS += DS.dunesStab; res.smpCov += area / (R.nS * 2500);
  }
  plugInstall(R, t, k) {
    const rt = this.plugins[k]; if (!rt || rt.noop) return false;
    const cost = rt.cost * t.n; if (R.budget < cost + 500) return false;
    R.budget -= cost; R.res.costs += cost; R.res.plugCost = (R.res.plugCost || 0) + cost; R.res.plugInst = R.res.plugInst || {};
    t.plug = t.plug || new Array(this.plugins.length).fill(0); t.plugDay = t.plugDay || new Array(this.plugins.length).fill(0);
    t.plug[k] = 1; t.plugDay[k] = R.d; R.res.plugInst[rt.id] = (R.res.plugInst[rt.id] || 0) + 1;
    if (R.ev) R.ev('plugin', { t, rt, cost });
    return true;
  }
  // Daily effect of the composite add-ons: the base (discovered methods) plus the sum of channels clipped to their physical limits
  plugFx(t, w, pl, res) {
    const base = t.fxBase || t.fx, o = t.fxP || (t.fxP = {}); Object.assign(o, base); let any = false;
    const st = plugState(w, t.st.site, t);
    for (let k = 0; k < pl.length; k++) if (t.plug[k]) { any = true;
      for (const e of pl[k].effects) { let v = e.fn(st); v = v < e.lo ? e.lo : v > e.hi ? e.hi : v; o[e.ch] = (o[e.ch] || 0) + v; } }
    t.fx = any ? o : base; if (any) res.plugDays = (res.plugDays || 0) + 1;
  }
  mkBatch(R, st, sp, spMul, fence) {
    const S = SPECIES[sp], { spacing, n } = nOf(S, spMul, st.areaFrac || 1);
    return { st, S, sp, n, n0: n, spacing, share: spacing * spacing, age: 0, health: 0.85, canopy: Math.min(0.5, S.maxCanopy * 0.08), root: 0.35, lastWs: 0, reach: 0, mode: 'normal', sig: 0,
      irr: 0, deep: 0, leachNow: false, fail: 0, treated: st.treated, bur: 0, def: 0, fence: fence ? 1 : 0, plantedDay: 0, plantCost: 0,
      pw: R.plants[S.key] || DEFAULT_PLANTS[S.key], fx: R.fx, fxBase: R.fx, sigma: 0, sigE: 0, stom: 1, alloc: 0.5, px: new Float64Array(PL.NI), po: [0, 0, 0], id: st.idx * 100000 + R.d };
  }

  // ===== Results and reward =====
  finish(R) {
    const res = R.res, plots = R.plots, nS = R.nS, days = R.days;
    let hs = 0, hn = 0, badSites = 0, stabA = 0, expo = 0;
    for (const t of plots) {
      const alive = Math.max(0, t.n);
      res.dead += t.n0 - alive;
      res.shade += alive * t.canopy * t.S.coolEff;
      hs += alive * t.health; hn += alive;
      if (t.n / t.n0 < 0.5) badSites++;
      // Stabilization: the site's drift reduction ratio x its drift exposure (stabilizing is worth more where sand moves)
      stabA += stabOf(t) * t.st.site.drift * 2500;
    }
    for (const st of this.sites) expo += st.site.drift * 2500;
    res.stabOwn = expo ? stabA / expo : 0;
    const DS = this.driftState(R);
    // End of window (for display) versus the time average over 5 years (for the reward)
    res.driftRedEnd = DS.driftRed; res.dunesStabEnd = DS.dunesStab;
    const n = Math.max(1, res.smpN);
    res.driftRed = res.smpN ? res.smpDR / n : DS.driftRed; res.dunesStab = res.smpN ? res.smpDS / n : DS.dunesStab; res.covAvg = res.smpN ? res.smpCov / n : 0;
    res.stab = res.driftRed;
    res.siteDI = DS.DI.map(x => +x.toFixed(3));
    // Phase 1 (priority): reduce the local drift index plus the share of moving dunes that were stabilized
    res.phase1 = 0.5 * res.driftRed + 0.5 * res.dunesStab;
    // Phase 2: Ghaf and Samr shade/cooling counts fully only if their dune is stabilized (DI < threshold), otherwise a quarter
    let shadeU = 0, treeShade = 0, treeShadeU = 0, unlockedTrees = 0, treeSites = 0;
    for (const t of plots) { if (t.n <= 0) continue; const sh = Math.max(0, t.n) * t.canopy * t.S.coolEff;
      if (TREES.has(t.S.key)) { treeSites++; const ok = DS.DI[t.st.idx] < STAB_T; if (ok) unlockedTrees++; treeShade += sh; const u = ok ? sh : TREE_LOCKED * sh; treeShadeU += u; shadeU += u; } else shadeU += sh; }
    res.shadeU = shadeU; res.treeShade = treeShade; res.treeShadeU = treeShadeU; res.treeUnlocked = treeSites ? unlockedTrees / treeSites : null;
    const treePlanted = plots.filter(t => TREES.has(t.S.key)).length;
    res.prematureFrac = treePlanted ? res.premature / treePlanted : 0;
    res.alive = hn; res.surv = res.planted ? hn / res.planted : 0; res.meanHealth = hn ? hs / hn : 0;
    res.lpd = res.lN ? res.liters / res.lN : 0;
    res.deepShare = res.water > 0 ? res.deepW / res.water : 0;
    res.coolMonths = res.planted ? [9, 10, 11, 0, 1, 2].reduce((a, m) => a + res.plantMonths[m], 0) / res.planted : 0;
    let amort = 0; for (const t of plots) amort += t.plantCost * Math.min(1, (days - t.plantedDay) / 365 / (t.S.lifeYears || 30));
    res.plantCostAmort = amort;
    const costEq = res.water + res.tankerW * (TANKER_MUL - 1) + amort / WATER_AED + (res.plugCost || 0) / WATER_AED;
    const green = 5000 * res.phase1 + res.shadeU + 2 * (hs / 10);    // Dune stabilization (core) + phase-unlocked shade + vitality
    res.costEq = costEq; res.green = green;
    // Cost floor: saving below the floor is not rewarded
    res.costEff = Math.max(costEq, COST_FLOOR);
    res.wue = green / res.costEff;
    // Activity gate: minimum mean planted area (maturity-weighted) and mean stabilized dunes across the window
    res.actGate = clamp(res.covAvg / MIN_COV, 0, 1) * clamp(res.dunesStab / MIN_DUNES, 0, 1);
    const bySite = new Map(); for (const t of plots) if (t.n > 0) bySite.set(t.st.idx, Math.min(2500, (bySite.get(t.st.idx) || 0) + t.n * t.share));
    let area = 0; for (const v of bySite.values()) area += v;
    res.coverage = area / (nS * 2500);
    // Diversity: the highest share of one species among planted sites
    const shares = Object.values(res.spSites); res.maxShare = res.plantedSites ? Math.max(...shares) / res.plantedSites : 0; res.nSpecies = shares.length;
    // Fitness of each species (for evolving its policy): its survival x growth x health on its sites
    res.spFit = {};
    for (const t of plots) { const z = res.spFit[t.S.key] = res.spFit[t.S.key] || { sum: 0, sites: 0 }; z.sites++; z.sum += Math.max(0, t.n) / t.n0 * (0.5 + 0.5 * Math.min(1, t.canopy / (0.6 * t.S.maxCanopy))) * t.health; }
    for (const z of Object.values(res.spFit)) z.fit = z.sum / z.sites;
    res.sigMean = res.sigN ? res.sigSum / res.sigN : 0; res.stomMean = res.sigN ? res.stomSum / res.sigN : 0; res.allocMean = res.sigN ? res.allocSum / res.sigN : 0;
    res.respRate = res.alerts ? res.responded / res.alerts : null;
    res.violated = [];
    if (!res.plantedSites) res.violated.push('لم تزرع أي موقع');
    if (res.meanHealth < 0.7) res.violated.push('صحة النباتات أقل من 70%');
    if (res.plantedSites && badSites > Math.max(1, 0.1 * res.plantedSites)) res.violated.push('أكثر من 10% من المواقع فقدت نصف نباتاتها');
    if (res.surv < 0.6) res.violated.push('بقاء أقل من 60%');
    if (res.bankrupt > 30) res.violated.push('إفلاس ' + res.bankrupt + ' يوماً');
    if (res.plantedSites && Math.max(...shares) > capLimit(res.plantedSites)) res.violated.push('نوع واحد تجاوز سقف 25%');   // Never happens if the guard works
    if (res.plantedSites && res.nSpecies < 4) res.violated.push('أقل من 4 أنواع: سقف 25% للنوع يتطلب 4 أنواع على الأقل');
    res.valid = !res.violated.length;
    res.fitness = res.valid ? 100 * res.surv * res.wue * (0.3 + 0.7 * clamp(2 * res.covAvg, 0, 1)) * (0.4 + 1.6 * res.phase1) * (1 - 0.6 * res.prematureFrac) * res.actGate
      : -(10 * (1 - res.surv) + 10 * Math.max(0, 0.7 - res.meanHealth) + 10 * badSites / Math.max(1, res.plantedSites) + (res.surv < 0.6 ? 10 : 0) + res.bankrupt / 30 + (res.plantedSites ? 0 : 20));
    res.plotsOut = plots.map(t => ({ idx: t.st.idx, k: t.st.k, cell: t.st.cell, key: t.S.key, n0: t.n0, n: Math.max(0, t.n), canopy: +t.canopy.toFixed(2), health: +t.health.toFixed(2), bur: Math.round(t.bur), fence: t.fence > 0, stab: +stabOf(t).toFixed(3) }));   // [sandbox testrimth] stab: plot stability at the end of the run, to measure sand reaching roads
    return res;
  }

  stepTree(t, w, dry, rng, ex, res, ev) {
    if (t.plug && ex.pl) this.plugFx(t, w, ex.pl, res);
    const S = t.S, s = t.st.site, fx = t.fx || FX0;
    t.age++;
    const young = t.age < S.estDays, est = Math.min(1, t.age / S.estDays), cr = ex.cr;
    const cf = Math.min(0.9, t.n * t.canopy / 2500);
    // Effective heat: the sand surface adds reflected radiation, and the canopy cools
    const tEff = w.tmax + 2.5 * (1 - cf) - 2.5 * cf;
    const stab = stabOf(t), flux = w.dp * (1 - stab) * (1 - fx.burial) * (1 - (ex.shelter || 0));
    const h = heightOf(t);
    // ===== The plant's own decision (neural species policy) from its micro-environment =====
    const rf0 = clamp((t.root - 0.3) / 1.2, 0, 1), x = t.px;
    x[0] = t.capS ? (t.ms / t.capS) * (1 - rf0) + (t.md / t.capD) * rf0 : 0.6;
    x[1] = Math.min(2, (t.ecLast != null ? t.ecLast : s.ec0) / S.salTol);
    x[2] = Math.min(1.5, t.bur / 100 / h); x[3] = Math.min(1.5, t.def / 30); x[4] = (tEff - 45) / 8;
    x[5] = ex.nbr || 0; x[6] = t.lastWs; x[7] = t.reach || 0; x[8] = est;
    const o = PL.act(t.pw, x, t.po), g = o[0], alloc = o[1], sigma = o[2];
    t.stom = g; t.alloc = alloc; t.sigma = sigma; t.sigE = t.sigE * 0.7 + sigma * 0.3;
    if (res) { res.sigSum += sigma; res.stomSum += g; res.allocSum += alloc; res.sigN++; }
    const harden = 1 - g;                                     // Closing stomata = hardening/dormancy against drought
    t.mode = g < 0.5 ? 'saving' : 'normal'; t.dormant = g < 0.35 && S.drought >= 0.9;
    t.sig = sigma > 0.5 ? 1 : 0;
    const comp = clamp(t.share / (2 + 20 * est), 0.35, 1);
    const demand0 = w.et0 * S.kc * (0.5 + 0.6 * t.canopy) * (t.age < 60 ? 1.6 : 1) * (0.25 + 0.75 * g) * (cr && cr.type === 'storm' ? 1.3 : 1);
    const carbon = (0.4 + 0.6 * g) * (1 - 0.08 * sigma);       // Carbon available for growth (the signal costs a little)
    t.root = Math.min(S.rootMax, t.root + S.rootRate / 365 * t.health * (1 + fx.root) * (0.4 + 1.2 * alloc) * carbon * (0.6 + 0.6 * s.perc));   // Roots deepen faster in loose sand
    // ===== Sand drift: burial (deposition) and root exposure (erosion) =====
    t.bur += 0.12 * flux * s.depo;                  // cm/day
    t.def += 0.06 * flux * s.ero;
    const grow = 0.004 * t.health * (1 - t.lastWs) * carbon;
    t.bur = Math.max(0, t.bur * (1 - grow * (0.5 + S.burialTol)));   // The plant grows through the sand (binder species faster)
    t.def = Math.max(0, t.def * (1 - 0.003 - grow));
    if (t.crust > 0) t.crust = Math.max(0, t.crust - 1 / CRUST_LIFE_D - CRUST_ABRADE * flux * (s.drift || 0));   // [sandbox testrimth] The crust degrades over ~75 days and is buried/scoured faster under active sand flux
    if (t.fence > 0) t.fence = Math.max(0, t.fence - 1 / 1460);    // The frond fence wears out over ~4 years
    const burFrac = t.bur / 100 / h, yk = young ? 1 - fx.est : 1;
    const dBur = 0.03 * Math.max(0, burFrac - S.burialTol) * (young ? 1.3 : 0.6) * yk;
    const dDef = (young ? 0.02 : 0.005) * Math.max(0, t.def / 100 - 0.08) * (1 - 0.5 * S.burialTol) * yk;
    const ph = treeDay(t, S, s, { dose: ex.sL, deepL: ex.dL, leachL: ex.leachL, eff: 0.9, rainMM: w.rain, et0: w.et0, demand0, young, est, comp, cf });
    const ws = ph.ws; t.lastWs = ws; t.ecLast = ph.ecEff;
    if (!young && ws > 0.4) t.canopy = Math.max(0.1, t.canopy * (1 - 0.006 * ws * S.drought));
    const dThirst = 0.07 * ws * ws * (1.25 - S.drought) * (young ? 1.4 : 0.6) * (1 - 0.7 * harden * S.drought) * yk;
    const dHeat = 0.02 * Math.max(0, tEff - S.heatTol + (t.age < 60 ? 3 : 0)) * (1 - Math.min(0.6, cf)) * (young ? 1 : 0.3) * (1 + ws) * (1 + 0.8 * harden) * (1 - fx.heat) * yk;
    const dmg = dThirst + dHeat + ph.dSalt + dBur + dDef + ph.dLog;
    t.health = clamp(t.health - dmg + (dmg < 0.002 && ws < 0.25 ? 0.012 * (1 - t.health) : 0), 0, 1);
    let pDie = 0.00006 + (t.health < 0.5 ? 0.03 * (0.5 - t.health) : 0);
    if (t.health <= 0.03) pDie = 1;
    const e2 = t.n * pDie; let deaths = Math.floor(e2); if (rng() < e2 - deaths) deaths++;
    deaths = Math.min(t.n, deaths);
    if (deaths && res) { // Mortality split across causes by damage share
      const parts = { thirst: dThirst, heat: dHeat, salt: ph.dSalt, burial: dBur, deflation: dDef }, tot = dmg || 1;
      if (dmg > 0) for (const [k, v] of Object.entries(parts)) res.causes[k] += deaths * v / tot; else res.causes.other += deaths;
      if (ev) ev('deaths', { t, deaths, parts });
    }
    t.n -= deaths;
    const cap = Math.min(S.maxCanopy, 0.9 * t.share), kGrow = 2 * Math.log(S.maxCanopy / 0.1) / (S.growthYears * 365) * (cr && cr.type === 'storm' ? 0.5 : 1) * (1 + fx.growth);
    t.canopy += kGrow * t.canopy * (1 - t.canopy / cap) * t.health * (1 - ws) * g * carbon / (0.4 + 0.6 * g) * (1.4 - 0.8 * alloc) * (1 - Math.min(0.7, Math.max(0, burFrac - S.burialTol)));
    t.canopy = Math.max(0.05, t.canopy);
    t.lastTEff = tEff; t.lastFlux = flux; t.lastEc = ph.ecEff;
  }
}
// Drift reduction inside the site: vegetation cover x the species' sand-binding capacity + the frond fence
function stabOf(t) { const cover = Math.min(1, Math.max(0, t.n) * t.canopy / 2500); return clamp(1.6 * cover * (0.4 + 0.6 * t.S.binder) + 0.6 * (t.fence || 0) + CRUST_STAB * (t.crust || 0), 0, 0.92); }   // [sandbox testrimth] crust: bio-binder soil crust (sandbox addition, not part of the original Liwa physics)

const HEUR_FIT = (S, st) => (S.salTol >= st.site.ec0 * 1.2 ? 0.25 : 0) + S.burialTol * st.site.drift * 0.3 + S.drought * 0.3 + (st.site.gwd < 25 && S.salTol < st.site.gwec ? -0.2 : 0) + (S.cost < 100 ? 0.1 : 0);
const BASELINES = {
  timer: (x, c) => c.mode ? [1, HEUR_FIT(c.S, c.st), 0, 0, 0, 0] : [0, 0, Math.min(1, 20 / (1.5 * Math.max(1, c.need))), 0, 0, 0],
  rules: (x, c) => {
    if (c.mode) return [[9, 10, 11, 0, 1].includes(c.month) && c.cost < c.budget * 0.5 ? 1 : 0, HEUR_FIT(c.S, c.st), 0, 0, 0, c.st.site.drift > 0.5 ? 1 : 0];
    const t = c.t, S = c.S; let f = t.age < S.estDays ? 1.3 : 0.9;
    if (S.mind === 'samr' && t.age > 150) f = t.sig ? 0.8 : 0;
    if (S.mind === 'ghaf' && t.age >= S.estDays && t.reach > 0.8 && t.lastWs < 0.05) f = 0;
    return [0, 0, f / 1.5, 0, 0, 0];
  },
};
module.exports = { CRUST_STAB, CRUST_LIFE_D, CRUST_ABRADE, SPRAY_AED_M2, LiwaEnv, BASELINES, SENSORS, ACTIONS, sense, decode, plantState, irrState, stabOf, needOf, nOf, heightOf, SPECIES, CLS, LAST_YEAR, ECW, FENCE_COST, LEVERS, LEVER_MAX, fxOf, DEFAULT_PLANTS, CRISES, WATER_AED, TANKER_MUL, STAB_T, PIONEERS, TREES, COST_FLOOR, MIN_COV, MIN_DUNES };
module.exports.EST = { EST_REGIME, EST_FULL_D, EST_END_D, TAPER_FROM_D, TAPER_END_D, estFloorL, taperK }; module.exports.PIT_AWC = PIT_AWC; module.exports.PIT_AED = PIT_AED; module.exports.ECW_SUB = ECW_SUB; module.exports.SUB_AED_MUL = SUB_AED_MUL; module.exports.SHELTER_M = SHELTER_M; module.exports.SHELTER_MAX = SHELTER_MAX; module.exports.siteOf = siteOf; module.exports.accessOf = accessOf; // Added in the testrimth copy only
