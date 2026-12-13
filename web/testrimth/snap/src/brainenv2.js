'use strict';
const { applyIrr, applyPlant } = require('./evolved_strategies');
/**
 * Full-cell training environment (version 2): the cell manages the project end to end:
 * where, what and when to plant, how to irrigate (surface/deep), when to leach salts, and when to harvest rainwater, within a budget.
 * Weather: the real Rimth coastal pilot historical record (ERA5) only up to 2020, with fixed 5-year windows for all trials (a fair comparison between generations),
 * plus random incidents (pipe failures, pests, heat shocks, salinity variation, coastal shock).
 * * Inputs (senses): mode (planting/care), terrain, wadis and groundwater, shade, surrounding canopy density, cost versus budget,
 * season, forecast weather, salinity, irrigation access, distance to the sea, traits of the candidate species, and tree state (for care).
 * Outputs (6 decisions): planting decision, species fit, surface irrigation, deep irrigation, salt leaching, rainwater harvesting.
 */
const { SPECIES, urbanAllowed } = require('./species');
const { BASE_MODS } = require('./projects');
const { siteOf, treeDay } = require('./physics');
const { accessOf, TANKER_MUL, TANKER_MAX_L, TANKER_YEARS } = require('./access');
const { fxOf, LEVERS, LEVER_MAX, irrEff } = require('./brainenv');

const CLS = { sea: 0, road: 1, urban: 2, soil: 3, rock: 4, wadi: 5, beach: 6, green: 7, industrial: 8 };
const MAT_ANOM = [-9, 16, 12, 13, 15, 10, 8, 4, 14];
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const RAINFED = new Set(['ghaf', 'samr']);
const LAST_YEAR = 2020;

const SENSORS2 = [
  'وضع القرار (زراعة=1 / رعاية=0)', 'الارتفاع', 'الانحدار', 'قرب مجرى الوادي (جريان)', 'قرب الماء الجوفي', 'ظل الجبال والمباني', 'كثافة المظلات المحيطة',
  'الكلفة مقابل الميزانية', 'الموسم (جيب)', 'الموسم (جيب تمام)', 'حرارة الأسبوع', 'التبخر-نتح', 'توقع المطر', 'ملوحة التربة', 'سهولة الوصول للري', 'القرب من البحر',
  'نوع: تحمّل الجفاف', 'نوع: تحمّل الملوحة', 'نوع: استهلاك الماء', 'نوع: حجم المظلة', 'نوع: تحمّل الصخر', 'نوع: تحمّل الحرارة',
  'رطوبة الطبقة السطحية', 'رطوبة الطبقة العميقة', 'الإجهاد المائي', 'صحة الشجرة', 'عمر الشجرة', 'وصول الجذور للماء الجوفي', 'حجم المظلة', 'إشارة عطش/طلب ري', 'وضع التوفير (غاف)', 'مياه أمطار متجمعة',
];
const ACTIONS2 = ['قرار الزراعة', 'ملاءمة النوع', 'الري السطحي', 'الري العميق', 'غسيل الأملاح', 'حصاد مياه الأمطار', 'تطبيق المحسّن/المحفز الحيوي'];
// Assumed tree lifetime for amortising the planting cost (years): the full seedling cost is not charged to the first 5 years
const LIFE_YEARS = { ghaf: 60, samr: 40, sidr: 50, arak: 30, shoa: 30, nakhl: 60 }, LIFE_DEFAULT = 30;
const lifeOf = S => (S && (S.lifeYears || LIFE_YEARS[S.key])) || LIFE_DEFAULT;
const MAX_L = 250;
const needOf = (S, canopy, et0) => et0 * S.kc * (4 + 0.6 * canopy);

// Unified sense vector (same order in training and the live simulation). o: { mode, site, S, fc, month, cf, costRatio, budgetRatio, t, pond, irrigable, access }
function senseV2(o, layout = []) {
  const s = o.site, S = o.S, t = o.t, fc = o.fc, ang = 2 * Math.PI * (o.month || 0) / 12;
  const x = [
    o.mode ? 1 : 0, Math.min(1, Math.max(0, s.elev) / 300), s.slope / 35, Math.min(1, s.runon / 15), clamp(1 - s.wt / 45, 0, 1), 1 - s.radF, Math.min(1, o.cf || 0),
    o.mode ? Math.min(2, o.costRatio || 0) / 2 : Math.min(2, o.budgetRatio || 0) / 2, Math.sin(ang), Math.cos(ang), (fc.tmax - 35) / 10, fc.et0 / 10, Math.min(1, fc.rain / 20),
    (t && t.ecLast != null ? t.ecLast : s.ec0) / 15, o.access == null ? 1 : o.access, Math.exp(-s.coast / 1000),
    S.drought, S.salTol / 20, S.kc, Math.min(1.5, S.maxCanopy / 100), S.rockTol, (S.heatTol - 47) / 5,
    t && t.capS ? t.ms / t.capS : 0, t && t.capD ? t.md / t.capD : 0, t ? t.lastWs || 0 : 0, t ? t.health : 0, t ? Math.min(1, t.age / S.estDays) : 0, t ? t.reach || 0 : 0,
    t ? Math.min(1, t.canopy / S.maxCanopy) : 0, t && (t.sig === 1 || t.sig === 3) ? 1 : 0, t && t.mode === 'saving' ? 1 : 0, Math.min(1, (o.pond || 0) / 30),
  ];
  // Method sense: when planting = whether this method is the current candidate; when caring = whether it was applied to this tree
  for (const key of layout) if (key[0] === 'm') x.push(o.mode ? (o.methCand === +key.slice(1) ? 1 : 0) : (t && t.meth && t.meth[+key.slice(1)] ? 1 : 0)); else x.push(extraSense(key, o));
  return x;
}
// Extra senses (added to the brain without erasing what it learned): 5 sudden crises + a coastal-shock indicator + 4 agronomic soil senses
const EXTRA_SENSES = [
  ['c_outage', 'أزمة: عطل محطة التحلية'], ['c_cyclone', 'أزمة: إعصار مداري'], ['c_dust', 'أزمة: عاصفة غبارية'], ['c_flood', 'أزمة: فيضان وادٍ'], ['c_salt', 'أزمة: موجة تملح بحري'],
  ['c_coast', 'مؤشر الصدمة الساحلية'], ['a_infil', 'تربة: معدل الترشيح وحفظ الماء'], ['a_root', 'تطابق عمق الجذور مع الماء'], ['a_wind', 'مصدّ الرياح وحماية الجوار'], ['a_bio', 'محفز حيوي / محسّن تربة فعّال'],
];
// Read-only state for the evolved strategy layer (same transform in training and the live simulation)
function plantState(o) { // o: { site, S, st?, go, fit, costRatio, month, cf, access, rock, ec0 }
  const s = o.site, ang = 2 * Math.PI * (o.month || 0) / 12;
  return { elev: Math.min(1, Math.max(0, s.elev) / 300), slope: s.slope / 35, runon: Math.min(1, s.runon / 15), wt: clamp(1 - s.wt / 45, 0, 1), shade: 1 - s.radF, coast: Math.exp(-s.coast / 1000),
    bld: s.bld || 0, cf: Math.min(1, (o.cf || 0) / 0.85), wind: 1 - windbreak(o.cf || 0, s), ec: (o.ec0 != null ? o.ec0 : s.ec0) / 15, access: o.access == null ? 1 : o.access, rock: o.rock != null ? o.rock : s.rock,
    go: o.go, fit: o.fit, cost: Math.min(2, o.costRatio || 0), msin: Math.sin(ang), mcos: Math.cos(ang), drought: o.S.drought, saltol: o.S.salTol / 20 };
}
function irrState(o) { // o: { site, S, t, fc, month, cf, budgetRatio, crisis, coastShock, a, need }
  const s = o.site, S = o.S, t = o.t, fc = o.fc, ang = 2 * Math.PI * (o.month || 0) / 12, need = Math.max(1, o.need);
  return { moistS: t.capS ? t.ms / t.capS : 0, moistD: t.capD ? t.md / t.capD : 0, ws: t.lastWs || 0, health: t.health, age: Math.min(1, t.age / S.estDays),
    ec: (t.ecLast != null ? t.ecLast : s.ec0) / Math.max(1, S.salTol), et0: fc.et0 / 10, tmax: (fc.tmax - 35) / 10, rain: Math.min(1, fc.rain / 20), coast: Math.exp(-s.coast / 1000),
    msin: Math.sin(ang), mcos: Math.cos(ang), crisis: o.crisis ? 1 : 0, shock: o.coastShock || 0, wb: windbreak(o.cf || 0, s), budget: Math.min(2, o.budgetRatio || 0) / 2,
    drought: S.drought, surf: o.a.surfL / need, deep: o.a.deepL / need, leach: o.a.leach ? 1 : 0 };
}
const FX_KEYS = ['water', 'evap', 'salt', 'awc', 'root', 'est', 'heat', 'growth'];
const windbreak = (cf, site) => clamp(0.6 * Math.min(1, (cf || 0) / 0.85) + 0.4 * (site.bld || 0), 0, 1);
function extraSense(key, o) {
  const s = o.site, S = o.S, t = o.t, cr = o.crisis, treated = t ? t.treated : o.treated;
  switch (key) {
    case 'c_outage': case 'c_cyclone': case 'c_dust': case 'c_flood': case 'c_salt': return cr && cr.type === key.slice(2) ? 1 : 0;
    case 'c_coast': return s.coast < 1000 ? (o.coastShock || 0) : 0;
    case 'a_infil': { // Soil water-holding capacity relative to clean sandy soil (rock lowers it, treatment and amendments raise it)
      const rockEff = t && t.rockEff != null ? t.rockEff : s.rock * (treated ? 0.2 : 1) * (1 - S.rockTol * 0.5);
      return clamp((1 - 0.85 * rockEff) * (treated ? 1.25 : 1) * (1 + (((t && t.fx) || o.fx || {}).awc || 0)) / 1.3, 0, 1); }
    case 'a_root': return clamp((t ? t.root : S.rootMax) / Math.max(1, s.wt), 0, 1);       // Roots (current/species maximum) versus groundwater depth
    case 'a_wind': return windbreak(o.cf, s);
    case 'a_bio': { const fx = (t && t.fx) || o.fx; let v = treated ? 0.3 : 0; if (fx) for (const k of FX_KEYS) v += Math.max(0, fx[k] || 0); return clamp(v, 0, 1); }
  }
  return 0;
}
// Sudden crises (same definition as in the live simulation); they do not appear in the weather forecast
const CRISES = { outage: 3, cyclone: 2, dust: 3, flood: 2, salt: 4 };
function crisisWeather(w, c, k) {
  const m = c.mag;
  if (c.type === 'cyclone') return Object.assign({}, w, { rain: k === 0 ? 110 * m : 35 * m, rh: 90, tmax: w.tmax - 4, et0: w.et0 * 0.4, rs: w.rs * 0.3 });
  if (c.type === 'flood') return Object.assign({}, w, { rain: k === 0 ? 95 * m : 10, rh: 85, et0: w.et0 * 0.6 });
  if (c.type === 'dust') return Object.assign({}, w, { tmax: w.tmax + 5 * m, rh: Math.max(5, w.rh - 30), et0: w.et0 * 1.6 * m, rain: 0 });
  return w;
}
// Coastal-shock indicator: an ongoing dry heat wave (temperature >= 42 and humidity < 35% in the ERA5 record, about 0.5% of days) or the shock scenario; 0.5 for two weeks after it (leaching time)
const coastShockOf = (w, inSc, afterSc) => inSc || (w.tmax >= 42 && w.rh < 35) ? 1 : afterSc ? 0.5 : 0;
// Output translation: irrigation as a fraction of tree demand (0-150%)
function decodeV2(o, need = 40) {
  return { apply: o[6] == null ? true : o[6] > 0.5, plant: o[0], fit: o[1], surfL: Math.min(MAX_L, o[2] * 1.5 * need), deepL: Math.min(MAX_L, o[3] * 1.5 * need), leach: o[4] > 0.5, harvest: o[5] > 0.5 };
}
// Planting spacing follows the species' canopy size at maturity (crowns never overlap), capped at 16 m inside the irrigation network and 22 m outside it
const spacingFor = (S, irrigable) => clamp(Math.sqrt(S.maxCanopy) * 1.15, 6, irrigable ? 16 : 22);

function mulberry32(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

class BrainEnv2 {
  constructor(grid, weather) {
    this.g = grid; this.W = weather;
    this.years = {};
    weather.time.forEach((t, j) => { const y = +t.slice(0, 4); if (y <= LAST_YEAR) (this.years[y] = this.years[y] || []).push(j); });
    this.sites = this.sampleSites();
  }
  // Real candidate sites from the actual afforestation zones (the mask), spread over land types; some contain existing trees
  sampleSites() {
    const g = this.g, rng = mulberry32(777), N = g.rows * g.cols, by = {};
    for (let i = 0; i < N; i++) if (g.mask ? g.mask[i] === 1 : g.slope[i] < 35) (by[g.cls[i]] = by[g.cls[i]] || []).push(i);
    const quota = [[CLS.road, 6], [CLS.urban, 6], [CLS.soil, 6], [CLS.rock, 6], [CLS.wadi, 5], [CLS.beach, 3], [CLS.green, 2]], out = [];
    for (const [k, n] of quota) { const L = by[k] || []; for (let r = 0; r < n && L.length; r++) out.push(L[Math.floor(rng() * L.length)]); }
    return out.map((c, idx) => {
      const site = siteOf(g, c), acc = accessOf(g, c, 0);
      const treated = g.rock[c] > 0.45 || g.salin[c] > 8 ? 1 : 0;
      const cost0 = 25 + acc.pipe + acc.tanker + (treated ? 40 + 120 * g.rock[c] + (g.salin[c] > 6 ? 60 : 0) : 0) + (g.cls[c] === CLS.road ? 35 : 0);
      return { idx, cell: c, k: g.cls[c], site, acc, treated, rock: g.rock[c], cost0, existing: idx % 3 === 0 }; // A third of the sites contain existing trees (to learn care of large trees)
    });
  }
  allowedSpecies(st) {
    const out = [];
    SPECIES.forEach((S, i) => { if (S.banned || !urbanAllowed(S, st.k)) return; if (!st.acc.irrigable && !(RAINFED.has(S.key) || S.rainfedOk)) return; out.push(i); });
    return out;
  }
  weather(startYear, days) {
    const W = this.W, out = []; let y = startYear, d0 = 0;
    while (out.length < days) {
      const arr = this.years[y] || this.years[1980];
      for (let k = 0; k < arr.length && out.length < days; k++) { const j = arr[k]; out.push({ tmax: W.tmax[j], rh: W.rh[j], rain: W.rain[j] || 0, rs: W.rs[j], et0: Math.max(0.5, W.et0[j] || 5), month: +W.time[j].slice(5, 7) - 1, date: W.time[j] }); }
      y = y >= LAST_YEAR ? 1980 : y + 1; d0++;
    }
    return out;
  }
  fc(W, d, rng) {
    let t = 0, et = 0, rain = 0, n = 0;
    for (let k = d; k < Math.min(W.length, d + 7); k++) { t += W[k].tmax; et += W[k].et0; rain += W[k].rain; n++; }
    return { tmax: t / n + (rng() - 0.5), et0: et / n, rain: rain * (0.6 + rng() * 0.8) };
  }

  // policy(x, ctx) -> an array of 6 outputs (0..1). opts: window (start year), seed (for incidents), scenario, fxAll, fxCost, spOverride, chaos
  run(policy, opts = {}) {
    const days = opts.days || 1825, window = opts.window || 1995, rng = mulberry32(opts.seed || window * 31 + 7);
    const W = this.weather(window, days), M = Object.assign({}, BASE_MODS, opts.mods || this.defaultMods || {});
    // muteMethod: cancel the effect of one method (keeping its decisions and cost) to measure its marginal contribution
    const methods = (this.methods || []).map((m, i) => i === opts.muteMethod ? Object.assign({}, m, { mag: 0 }) : m), layout = this.layout || [], fxAll = opts.fxAll || null;
    const nS = this.sites.length, annual = nS * 2500, res = { water: 0, tankerW: 0, leachN: 0, harvestN: 0, deepW: 0, surfW: 0, planted: 0, plantedSites: 0, dead: 0, existingN: 0, shade: 0, plantMonths: new Array(12).fill(0), spBy: {}, bankrupt: 0, costs: 0, plots: [], liters: 0, lN: 0, nightShare: 1, fertRate: 0 };
    let budget = annual / 4;
    // Incidents (real-world chaos)
    const chaos = opts.chaos !== false; res.chaos = { pipe: 0, heat: 0, pest: 0 };
    const salMul = this.sites.map(() => chaos ? 0.7 + rng() * 0.7 : 1);
    const sc = opts.scenario || null;
    if (sc) {
      sc.start = W.findIndex((x, d) => d >= 120 && x.month >= 5 && x.month <= 7); if (sc.start < 0) sc.start = 150;
      for (let d = sc.start; d < Math.min(W.length, sc.start + sc.days); d++) W[d] = Object.assign({}, W[d], { tmax: W[d].tmax + sc.dT, rh: Math.max(5, W[d].rh - sc.dRH), et0: W[d].et0 * sc.etMul });
      res.sc = { start: sc.start, days: sc.days, preL: 0, preN: 0, shockL: 0, shockN: 0, postCoastL: 0, postCoastN: 0, preCoastL: 0, preCoastN: 0, deadShock: 0, deadAfter: 0, minHealth: 1, coastN0: 0, coastN: 0, inlandN0: 0, inlandN: 0, waterShock: 0 };
    }
    const batches = new Array(nS).fill(null);
    const strat = opts.strategy || {}; res.stratErrors = 0;   // Evolved strategy layer (optional)
    const mkBatch = (st, sp, age, methFlags, spMul) => {
      const S = opts.spOverride && !age ? opts.spOverride : SPECIES[sp];
      const spacing = clamp(spacingFor(S, st.acc.irrigable) * (spMul || 1), 6, st.acc.irrigable ? 16 : 22), n = clamp(Math.floor(2500 / (spacing * spacing)), 2, 60);
      const meth = methods.map((m, i) => age ? 0 : methFlags ? methFlags[i] : 1);
      const t = { st, S, sp, n, n0: n, spacing, share: spacing * spacing, age: age || 0, health: age ? 0.9 : 0.85, canopy: 0.6, root: 0.4, lastWs: 0, reach: 0, mode: 'normal', sig: 0, boost: 0,
        irr: 0, deep: 0, leachNow: false, harvest: false, fail: 0, treated: st.treated, rockEff: st.rock * (st.treated ? 0.2 : 1) * (1 - S.rockTol * 0.5), existing: !!age, meth,
        fx: fxOf(methods, meth, age ? null : fxAll), access: st.acc.sense, plantedDay: 0 };
      if (age) { const r = 0.7 * 2 * Math.log(S.maxCanopy / 0.6) / (S.growthYears * 365); t.canopy = t.can0 = S.maxCanopy / (1 + (S.maxCanopy / 0.6 - 1) * Math.exp(-r * age)); t.root = Math.min(S.rootMax, 0.4 + S.rootRate * age / 365 * 0.7); }
      return t;
    };
    // Existing trees on a third of the sites
    const existingList = [];
    this.sites.forEach((st, i) => { if (!st.existing) return; const al = this.allowedSpecies(st); if (!al.length) return; const t = mkBatch(st, al[Math.floor(rng() * al.length)], 365 * (1 + Math.floor(rng() * 9))); batches[i] = t; existingList.push(t); res.existingN += t.n; });
    let dry = 0, shock = 0, cr = null, crEnded = false; res.chaos.crisis = 0;
    const etMul = chaos ? 0.9 + rng() * 0.2 : 1, rainHist = [0, 0, 0];
    for (let d = 0; d < days; d++) {
      let w = W[d];
      if (w.date && w.date.endsWith('-01')) budget += annual / 12;
      if (chaos) {
        if (shock <= 0 && w.month >= 4 && w.month <= 8 && rng() < 0.01) { shock = 1 + Math.floor(rng() * 3); res.chaos.heat++; }
        if (shock > 0 || etMul !== 1) { w = Object.assign({}, w, { tmax: w.tmax + (shock > 0 ? 5 : 0), et0: w.et0 * etMul * (shock > 0 ? 1.15 : 1) }); if (shock > 0) shock--; }
      }
      // Sudden crisis (~once every 500 days): desalination failure, cyclone, dust, flood, salinisation
      crEnded = false;
      if (cr && d >= cr.until) { cr = null; crEnded = true; }
      if (chaos && !cr && d > 30 && rng() < 1 / 500) {
        const ks = Object.keys(CRISES), type = ks[Math.floor(rng() * ks.length)];
        cr = { type, day0: d, until: d + CRISES[type], mag: 0.8 + rng() * 0.4 }; res.chaos.crisis++;
        if (type === 'salt' || type === 'cyclone') for (const t of batches) if (t && t.st.site.coast < 1500)
          t.shockSalt = (t.shockSalt || 0) + (type === 'salt' ? 5 : 2.5) * cr.mag * Math.exp(-t.st.site.coast / 350) * (1 - 0.4 * windbreak(Math.min(0.85, t.n * t.canopy / 2500), t.st.site));
      }
      if (cr) w = crisisWeather(w, cr, d - cr.day0);
      const inSc = !!(sc && d >= sc.start && d < sc.start + sc.days), afterSc = !!(sc && d >= sc.start + sc.days && d < sc.start + sc.days + 14);
      const cShock = coastShockOf(w, inSc, afterSc);
      rainHist.shift(); rainHist.push(w.rain); const pond = rainHist.reduce((a, b) => a + b, 0);
      dry = w.rain > 2 ? 0 : dry + 1;
      if (sc && d === sc.start) for (const t of batches) if (t && t.st.site.coast < 1000) t.shockSalt = (t.shockSalt || 0) + t.st.site.ec0 * (sc.salMul - 1) + 2;
      const careDay = d % 7 === 0 || !!cr || crEnded; // During a crisis: a daily care decision
      const fc = careDay || d % 14 === 0 ? this.fc(W, d, rng) : null;
      // ===== Planting decision every two weeks for empty sites =====
      if (d % 14 === 0) {
        const plantOne = (i, st, best) => {
          // Amendment decision per site and per method (output 7)
          let flags = null;
          if (best && best.go > 0.5 && methods.length) {
            flags = methods.map((m, mi) => {
              const xm = senseV2({ mode: 1, site: st.site, S: best.S, fc, month: w.month, cf: 0, costRatio: (best.cost + best.n * m.cost) / Math.max(1, budget), access: st.acc.sense, pond, crisis: cr, coastShock: cShock, treated: st.treated, methCand: mi }, layout);
              const om = policy(xm, { mode: 1, S: best.S, st, month: w.month, budget, cost: best.cost, method: m });
              const v = om[6 + mi]; return v == null || v > 0.5 ? 1 : 0;   // Each method has its own decision output
            });
            best.cost += best.n * methods.reduce((a, m, mi) => a + (flags[mi] ? m.cost : 0), 0);
            res.methApplied = (res.methApplied || 0) + flags.reduce((a, b) => a + b, 0); res.methOffered = (res.methOffered || 0) + methods.length;
          }
          if (best && best.go > 0.5 && budget >= best.cost) {
            const t = mkBatch(st, best.sp < 0 ? 0 : best.sp, 0, flags, best.spMul); t.plantedDay = d; t.plantCost = best.cost; batches[i] = t;
            if (flags) { res.methTrees = res.methTrees || methods.map(() => 0); flags.forEach((f, mi) => { if (f) res.methTrees[mi] += t.n; }); }
            budget -= best.cost; res.costs += best.cost; res.plantCosts = (res.plantCosts || 0) + best.cost; res.planted += t.n; res.plantedSites++; res.plantMonths[w.month] += t.n;
            const key = st.k + ':' + t.S.key; res.spBy[key] = (res.spBy[key] || 0) + t.n;
            res.plots.push(t);
          }
        };
        for (let i = 0; i < nS; i++) {
          if (batches[i]) continue;
          const st = this.sites[i], O = opts.spOverride;
          const al = O ? (!O.banned && urbanAllowed(O, st.k) && (st.acc.irrigable || RAINFED.has(O.key) || O.rainfedOk) ? [-1] : []) : this.allowedSpecies(st); if (!al.length) continue;
          let best = null;
          for (const sp of al) {
            const S = sp < 0 ? opts.spOverride : SPECIES[sp], spc = spacingFor(S, st.acc.irrigable), n = clamp(Math.floor(2500 / (spc * spc)), 2, 60);
            const cost = n * (S.cost * (1 - ((fxAll && fxAll.lever === 'cost') ? fxAll.mag : 0)) + st.cost0);
            const x = senseV2({ mode: 1, site: st.site, S, fc, month: w.month, cf: 0, costRatio: cost / Math.max(1, budget), access: st.acc.sense, pond, crisis: cr, coastShock: cShock, treated: st.treated, fx: fxAll ? { [fxAll.lever]: fxAll.mag } : null }, layout);
            const o = policy(x, { mode: 1, S, st, month: w.month, budget, cost });
            if (!best || o[1] > best.fit) best = { sp, S, fit: o[1], go: o[0], cost, n };
          }
          if (!best || best.go <= 0.5) continue;
          best.prio = best.go * best.fit;
          if (strat.plant) { // Spatial strategy: site priority (<= 0 = skip) and planting density (windbreak)
            const e0 = strat.plant.errors, out = strat.plant.eval(plantState({ site: st.site, S: best.S, go: best.go, fit: best.fit, costRatio: best.cost / Math.max(1, budget), month: w.month, cf: 0, access: st.acc.sense, rock: st.rock }));
            res.stratErrors += strat.plant.errors - e0;
            const ap = applyPlant(best.prio, out);   // A bounded residual adjustment on top of the cell decision
            if (ap.skip) continue;
            best.prio = ap.prio; best.spMul = ap.spMul;
            const spc = clamp(spacingFor(best.S, st.acc.irrigable) * ap.spMul, 6, st.acc.irrigable ? 16 : 22), n2 = clamp(Math.floor(2500 / (spc * spc)), 2, 60);
            best.cost = best.cost / best.n * n2; best.n = n2;
          }
          plantOne(i, st, best);   // Sequential in site order (in training the priority is only a gate: <= 0 = skip; in the live simulation it also ranks the candidates)
        }
      }
      // ===== Weekly care decision =====
      if (careDay) {
        for (const t of batches) {
          if (!t || t.n <= 0) continue;
          const need = needOf(t.S, t.canopy, fc.et0);
          const x = senseV2({ mode: 0, site: t.st.site, S: t.S, fc, month: w.month, cf: Math.min(0.85, t.n * t.canopy / 2500), budgetRatio: budget / (annual / 4), t, access: t.access, pond, crisis: cr, coastShock: cShock }, layout);
          const a = decodeV2(policy(x, { mode: 0, S: t.S, st: t.st, t, need, month: w.month, budget }), need);
          let sL = a.surfL, dL = a.deepL;
          if (strat.irr) { // Evolved irrigation/leaching formula: clipped multipliers on top of the cell decision (the safety limits below still apply)
            const e0 = strat.irr.errors, out = strat.irr.eval(irrState({ site: t.st.site, S: t.S, t, fc, month: w.month, cf: Math.min(0.85, t.n * t.canopy / 2500), budgetRatio: budget / (annual / 4), crisis: cr, coastShock: cShock, a, need }));
            res.stratErrors += strat.irr.errors - e0;
            const ai = applyIrr(sL, dL, a.leach, out); sL = Math.min(MAX_L, ai.sL); dL = Math.min(MAX_L, ai.dL); a.leach = ai.leach;   // A bounded residual adjustment on top of the cell decision
          }
          if (t.S.mind === 'palm' && t.st.acc.irrigable) sL = Math.max(sL, (t.age < 365 ? 30 : (w.month >= 4 && w.month <= 8 ? 45 : 30)) - dL); // Fixed date-palm share
          if (!t.st.acc.irrigable) { const cap = t.age < TANKER_YEARS * t.S.estDays ? TANKER_MAX_L : 0, tot = sL + dL; if (tot > cap) { const k = cap / Math.max(1e-9, tot); sL *= k; dL *= k; } }
          t.irr = sL; t.deep = dL; t.leachNow = a.leach; t.harvest = a.harvest;
          if (a.leach) res.leachN++; if (a.harvest) res.harvestN++;
          res.liters += (sL + dL) * t.n; res.lN += t.n;
          if (sc) { const L = (sL + dL) * t.n;
            if (d >= sc.start - 28 && d < sc.start) { res.sc.preL += L; res.sc.preN += t.n; if (t.st.site.coast < 1000) { res.sc.preCoastL += L; res.sc.preCoastN += t.n; } }
            else if (d >= sc.start && d < sc.start + sc.days) { res.sc.shockL += L; res.sc.shockN += t.n; }
            else if (d >= sc.start + sc.days && d < sc.start + sc.days + 14 && t.st.site.coast < 1000) { res.sc.postCoastL += L; res.sc.postCoastN += t.n; } }
        }
      }
      // ===== Today: physics of every batch + the budget =====
      let dayCost = 0; const bankrupt = budget <= 0;
      if (bankrupt) res.bankrupt++;
      const n0d = sc ? batches.reduce((a, t) => a + (t ? t.n : 0), 0) : 0, w0 = res.water;
      for (let i = 0; i < nS; i++) {
        const t = batches[i]; if (!t || t.n <= 0) continue;
        if (chaos && t.fail <= 0 && rng() < 0.002) { t.fail = 3 + Math.floor(rng() * 8); res.chaos.pipe++; }
        if (chaos && rng() < 0.0005) { t.health = Math.max(0.05, t.health - 0.15 - rng() * 0.15); res.chaos.pest++; }
        const off = t.fail > 0 ? (t.fail--, true) : bankrupt;   // Pipe failure or exhausted budget = no water
        const cap = cr && cr.type === 'outage' && t.st.acc.irrigable ? 0.3 : 1;   // Desalination failure: only 30% of supply
        const sL = off ? 0 : (t.irr + (t.boost > 0 ? 15 : 0)) * cap, dL = off ? 0 : t.deep * cap;
        const leachL = !off && t.leachNow ? 0.35 * ((t.capS || 120) + (t.capD || 480)) * cap : 0; t.leachNow = false;
        const vol = (sL + dL + leachL) * t.n / 1000;
        res.water += vol; res.surfW += sL * t.n / 1000; res.deepW += dL * t.n / 1000;
        if (!t.st.acc.irrigable) res.tankerW += vol;
        const labor = t.harvest && pond > 3 ? 0.3 * t.n / 7 : 0; res.labor = (res.labor || 0) + labor;
        dayCost += vol * 3 * (t.st.acc.irrigable ? 1 : TANKER_MUL) + labor;
        this.stepTree(t, w, dry, rng, M, salMul[i], { cr, sL, dL, leachL, pondL: t.harvest && pond > 3 ? pond * 4 * Math.min(t.share, 3 + 0.5 * t.canopy) / 7 : 0 });
        if (t.n <= 0) { if (!t.existing) batches[i] = null; else batches[i] = null; }  // The site becomes empty so the cell reconsiders planting it
      }
      budget -= dayCost; res.costs += dayCost;
      if (sc) { const lost = n0d - batches.reduce((a, t) => a + (t ? t.n : 0), 0); if (d >= sc.start && d < sc.start + sc.days) { res.sc.deadShock += lost; res.sc.waterShock += (res.water - w0) * 1000; } else if (d >= sc.start + sc.days && d < sc.start + sc.days + 60) res.sc.deadAfter += lost; }
    }
    // ===== Results and reward =====
    let vit = 0, hs = 0, hn = 0, badSites = 0, aw = 0, an = 0, cN0 = 0, cN = 0, iN0 = 0, iN = 0;
    const all = res.plots.concat(existingList);
    const seen = new Set();
    for (const t of all) { if (seen.has(t)) continue; seen.add(t);
      res.dead += t.n0 - Math.max(0, t.n);
      res.shade += Math.max(0, t.n) * (t.canopy - (t.existing ? t.can0 : 0)) * t.S.coolEff;
      vit += Math.max(0, t.n) * t.health; hs += Math.max(0, t.n) * t.health; hn += Math.max(0, t.n);
      if (!t.existing && t.n / t.n0 < 0.5) badSites++;
      methods.forEach((m, i) => { if (t.meth[i]) { aw += (m.aesthetic || 5) * t.n; an += t.n; } });
      if (t.st.site.coast < 1000) { cN0 += t.n0; cN += Math.max(0, t.n); } else { iN0 += t.n0; iN += Math.max(0, t.n); }
      if (sc) { if (t.st.site.coast < 1000) { res.sc.coastN0 += t.n0; res.sc.coastN += Math.max(0, t.n); } else { res.sc.inlandN0 += t.n0; res.sc.inlandN += Math.max(0, t.n); } }
    }
    res.coastSurv = cN0 ? cN / cN0 : 0; res.inlandSurv = iN0 ? iN / iN0 : 0;
    res.alive = hn; const total = res.planted + res.existingN;
    res.surv = total ? hn / total : 0;
    res.meanHealth = hn ? hs / hn : 0;
    res.lpd = res.lN ? res.liters / res.lN : 0;
    res.autumnWinter = res.planted ? [9, 10, 11, 0, 1].reduce((a, m) => a + res.plantMonths[m], 0) / res.planted : 0;
    res.deepShare = res.water > 0 ? res.deepW / res.water : 0;
    res.aesthetic = an ? aw / an : 5;
    // Amortise the planting cost over the tree's lifetime: the episode is charged only the share for the years the tree exists in it
    let amort = 0; for (const t of res.plots) amort += (t.plantCost || 0) * Math.min(1, (days - (t.plantedDay || 0)) / 365 / lifeOf(t.S));
    res.plantCostAmort = amort;
    const costEq = res.water + res.tankerW * (TANKER_MUL - 1) + (amort + (res.labor || 0)) / 3; // All costs in equivalent m3 (3 AED/m3)
    const green = res.shade + 2 * vit;
    res.wue = costEq > 0 ? green / costEq : 0;
    res.waterPerShade = res.shade > 0 ? res.water / res.shade : 0;
    // Coverage with no cap at 60%: grows continuously with the living planted area (each tree's area = spacing squared) over all sites
    const bySite = new Map(); for (const t of res.plots) bySite.set(t.st.idx, (bySite.get(t.st.idx) || 0) + Math.max(0, t.n) * t.share);
    let area = 0; for (const v of bySite.values()) area += Math.min(2500, v);
    const cov = area / (nS * 2500);
    res.coverage = cov; res.plantedArea = area; res.methRate = res.methOffered ? res.methApplied / res.methOffered : null;
    res.violated = [];
    if (!res.plantedSites) res.violated.push('لم تزرع أي موقع');
    if (res.meanHealth < 0.7) res.violated.push('صحة الأشجار أقل من 70%');
    if (res.plantedSites && badSites > Math.max(1, 0.1 * res.plantedSites)) res.violated.push('أكثر من 10% من المواقع المزروعة فقدت نصف أشجارها');
    if (res.surv < 0.6) res.violated.push('تشوّه بصري: بقاء الأشجار أقل من 60%');
    if (res.bankrupt > 30) res.violated.push('إفلاس: الميزانية لم تكفِ لري الأشجار ' + res.bankrupt + ' يوماً');
    res.valid = !res.violated.length;
    const aesMul = 1 + 0.03 * (res.aesthetic - 5);
    // Coastal weight: balance coastal and inland survival, double-weighted in coastal-shock generations
    const parity = cN0 && iN0 ? clamp(res.coastSurv / Math.max(0.05, res.inlandSurv), 0, 1.05) : 1;
    let coastMul = sc ? parity * parity : parity;
    if (sc) { // Reward for raising irrigation during the wave (~+40%) and a coastal salt-leaching pulse after it
      const pre = res.sc.preN ? res.sc.preL / res.sc.preN : 0, during = res.sc.shockN ? res.sc.shockL / res.sc.shockN : 0;
      const preC = res.sc.preCoastN ? res.sc.preCoastL / res.sc.preCoastN : 0, postC = res.sc.postCoastN ? res.sc.postCoastL / res.sc.postCoastN : 0;
      coastMul *= (1 + 0.1 * clamp((during / Math.max(1, pre) - 1) / 0.4, 0, 1)) * (1 + 0.05 * clamp((postC / Math.max(1, preC) - 1) / 0.5, 0, 1));
    }
    res.coastMul = coastMul;
    res.fitness = res.valid ? 100 * res.surv * res.wue * aesMul * coastMul * (0.3 + 0.7 * cov)
      : -(10 * (1 - res.surv) + 10 * Math.max(0, 0.7 - res.meanHealth) + 10 * badSites / Math.max(1, res.plantedSites) + (res.surv < 0.6 ? 10 : 0) + res.bankrupt / 30 + (res.plantedSites ? 0 : 20));
    res.plotsOut = res.plots.map(t => ({ k: t.st.k, sp: t.sp, key: t.S.key, n0: t.n0, n: Math.max(0, t.n), canopy: t.canopy, water: 0, irrigable: t.st.acc.irrigable, coolEff: t.S.coolEff, health: t.health, cost: t.S.cost, existing: false }));
    if (sc) { res.sc.preLpd = res.sc.preN ? res.sc.preL / res.sc.preN : 0; res.sc.shockLpd = res.sc.shockN ? res.sc.shockL / res.sc.shockN : 0; res.sc.preCoastLpd = res.sc.preCoastN ? res.sc.preCoastL / res.sc.preCoastN : 0; res.sc.postCoastLpd = res.sc.postCoastN ? res.sc.postCoastL / res.sc.postCoastN : 0; }
    delete res.plots;
    return res;
  }

  stepTree(t, w, dry, rng, M, salMul, ex) {
    const S = t.S, st = t.st, k = st.k;
    t.age++;
    const young = t.age < S.estDays, est = Math.min(1, t.age / S.estDays);
    if (S.mind === 'ghaf') { if (t.mode !== 'saving' && t.age > 90 && dry > 20 && t.lastWs > 0.25) t.mode = 'saving'; else if (t.mode === 'saving' && (t.lastWs < 0.08 || w.rain > 5)) t.mode = 'normal'; }
    t.dormant = S.mind !== 'ghaf' && S.drought >= 0.85 && !young && dry > 20 && (t.lastWs > 0.4 || (t.dormant && t.lastWs > 0.1));
    const saving = t.mode === 'saving' || t.dormant;
    const rsF = clamp(w.rs / 28, 0.2, 1.1), cf = Math.min(0.85, t.n * t.canopy / 2500), wb = windbreak(cf, st.site), cr = ex.cr;
    const tEff = w.tmax - 0.0065 * st.site.elev + 0.3 * rsF * MAT_ANOM[k] * (1 - 0.85 * cf) - 2.5 * cf;
    const need = 25 + 75 * est, comp = clamp(t.share / need, 0.35, 1);
    const shock = t.age < 60 ? 1.6 : 1;
    const dustF = cr && cr.type === 'dust' ? 1 - 0.5 * wb * (1 - 1 / (1.6 * cr.mag)) : 1;   // A windbreak softens dust-storm desiccation
    const demand0 = dustF * w.et0 * S.kc * (1 + 0.6 * t.canopy) * shock * (saving ? 0.55 : 1) * (1 + 0.02 * Math.max(0, 0.9 * rsF * MAT_ANOM[k] * (1 - cf)));
    const harvestL = (3 + (k === CLS.urban || k === CLS.road ? M.urbanH : 0) + (st.site.slope > 8 ? 2 : 0) + (st.treated && st.rock > 0.4 ? 4 : 0) + (k === CLS.rock ? 6 * S.rockTol : 0)) * clamp(t.share / 36, 0.35, 3);
    if (t.boost > 0) t.boost--;
    t.root = Math.min(S.rootMax, t.root + S.rootRate * (1 + t.fx.root) / 365 * t.health * (S.mind === 'ghaf' ? 1 + t.lastWs : 1 - 0.5 * t.lastWs));
    if (t.shockSalt) t.shockSalt = Math.max(0, t.shockSalt * (1 - 0.003 - 0.004 * (ex.sL + ex.dL + ex.leachL) / 10 - (w.rain > 10 ? 0.15 : 0)));
    const ph = treeDay(t, S, st.site, { dose: ex.sL, deepL: ex.dL, leachL: ex.leachL, pondL: ex.pondL, eff: Math.min(0.97, irrEff(1) + M.eff), harvestL, rainMM: w.rain, runonMul: M.wadiH, et0: w.et0, demand0, saving, young, est, comp,
      fx: t.fx, extraSalt: (t.shockSalt || 0) + st.site.ec0 * (salMul - 1), seaWind: 0.5, cf, wb });
    const ws = ph.ws; t.lastWs = ws; t.ecLast = ph.ecEff;
    if (!young && ws > 0.4) t.canopy = Math.max(0.6, t.canopy * (1 - 0.006 * ws * S.drought));
    if (S.mind === 'palm') { const al = ws > 0.3; t.sig = al ? 1 : 0; if (al) t.boost = 3; }
    else if (S.mind === 'samr') t.sig = t.age > 150 && (t.health < 0.6 || ws > 0.7) ? 3 : 0;
    else if (S.mind === 'ghaf') t.sig = saving ? 2 : 0;
    const dThirst = 0.07 * ws * ws * (1.25 - S.drought) * (young ? 1.4 * (1 - t.fx.est) : 0.6) * (saving ? 0.4 : 1);
    const dHeat = 0.02 * Math.max(0, tEff - S.heatTol + (t.age < 60 ? 3 : 0)) * (1 - Math.min(0.6, cf)) * (young ? 1 : 0.3) * (1 + ws) * (1 - t.fx.heat);
    const dRock = young ? 0.012 * Math.max(0, t.rockEff * (1 - S.rockTol) - 0.18) : 0;
    let flood = 0;
    if (w.rain > 30 && k === CLS.wadi && st.site.acc > 2.8) flood = clamp((st.site.acc - 2.6) / 2.5, 0, 1) * (1 - S.floodTol) * (young ? 0.6 : 0.15) * (w.rain / 60);
    const dmg = dThirst + dHeat + ph.dSalt + dRock + ph.dLog;
    t.health = clamp(t.health - dmg + (dmg < 0.002 && ws < 0.25 ? 0.012 * (1 - t.health) : 0), 0, 1);
    const gust = cr && cr.type === 'cyclone' ? Math.exp(-st.site.coast / 2500) * cr.mag : 0;   // Uprooting weak seedlings near the coast
    const uproot = gust * (young ? 0.12 : 0.02) * (1 - Math.min(0.8, t.root / 4)) * (1 - ((t.fx && t.fx.est) || 0)) * (1 - 0.6 * wb);
    let pDie = uproot + 0.00006 + (t.health < 0.5 ? 0.03 * (0.5 - t.health) : 0) + flood;
    if (t.health <= 0.03) pDie = 1;
    const ex2 = t.n * pDie; let deaths = Math.floor(ex2); if (rng() < ex2 - deaths) deaths++;
    t.n -= Math.min(t.n, deaths);
    const cap = Math.min(S.maxCanopy, 0.9 * t.share), kGrow = 2 * Math.log(S.maxCanopy / 0.6) / (S.growthYears * 365) * (cr && cr.type === 'dust' ? 0.5 : 1);
    t.canopy += kGrow * t.canopy * (1 - t.canopy / cap) * t.health * (1 - ws) * (saving ? 0.3 : 1) * (1 + t.fx.growth);
    t.canopy = Math.max(0.3, t.canopy);
  }
}

// Reference policies (same interface as the cell)
const HEUR_FIT = (S, st) => (S.salTol >= st.site.ec0 * 1.2 ? 0.3 : 0) + (S.rockTol >= st.rock ? 0.2 : 0) + S.drought * 0.3 + Math.min(0.2, S.maxCanopy / 300) + (S.cost < 120 ? 0.1 : 0);
const BASELINES2 = {
  // Fixed timer: plants every site immediately with a default species and irrigates 30 L at the surface daily
  timer: (x, c) => c.mode ? [1, HEUR_FIT(c.S, c.st)] : [0, 0, Math.min(1, 30 / (1.5 * Math.max(1, c.need))), 0, 0, 0],
  // Manual rules: plant in October-February with the best-suited species, irrigate by demand with the rule set
  rules: (x, c) => {
    if (c.mode) return [[9, 10, 11, 0, 1].includes(c.month) && c.cost < c.budget * 0.5 ? 1 : 0, HEUR_FIT(c.S, c.st)];
    const t = c.t, S = c.S; let f = t.age < S.estDays ? 1.3 : 1.0;
    if (S.mind === 'samr' && t.age > 150) f = t.sig === 3 ? 0.8 : 0;
    if (S.mind === 'ghaf' && t.age >= S.estDays && t.reach > 0.8 && t.lastWs < 0.05) f = 0;
    return [0, 0, f / 1.5, 0, 0, 0];
  },
};

module.exports = { plantState, irrState, lifeOf, EXTRA_SENSES, windbreak, coastShockOf, BrainEnv2, BASELINES2, SENSORS2, ACTIONS2, senseV2, decodeV2, spacingFor, needOf, LAST_YEAR, LEVERS, LEVER_MAX };
