'use strict';
/**
 * 'Brain' training environment: a compressed, fast version of the digital twin physics
 * Real trial plots taken from the Rimth coastal pilot grid (soil/rock/wadi/pavement/beach...) are planted and managed for two years
 * with real historical weather (ERA5 2014-2025) plus random heat waves.
 * * Actions available to the brain (every week for every plot):
 * 1) irrigation amount (0-60 L/tree/day) 2) irrigation timing (midday <-> night: evaporation loss 35% <-> 8%)
 * 3) fertilising (speeds growth but raises soil salinity and burns a thirsty tree)
 * 4) tree spacing at planting (6-22 m: higher density = faster shade but competition for water)
 * Reward: + shade (m2 canopy x cooling efficiency) - water (m3) - dead trees - fertiliser and seedling cost
 */
const { SPECIES } = require('./species');
const { BASE_MODS } = require('./projects');
const { siteOf, treeDay } = require('./physics');
const { accessOf, TANKER_MUL, TANKER_MAX_L, TANKER_YEARS } = require('./access');

const CLS = { sea: 0, road: 1, urban: 2, soil: 3, rock: 4, wadi: 5, beach: 6, green: 7, industrial: 8 };
const MAT_ANOM = [-9, 16, 12, 13, 15, 10, 8, 4, 14];
const GW = [0, 0.30, 0.35, 0.45, 0.15, 0.85, 0.50, 0.50, 0.25];
const WT = [0, 15, 15, 12, 25, 6, 3, 10, 15];
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;

// Method levers discovered online: each new method is translated into an effect on tree physics
const LEVERS = {
  evap: 'تقليل تبخر الماء من التربة', awc: 'زيادة قدرة التربة على حفظ الماء', root: 'تسريع نمو الجذور', heat: 'تقليل الإجهاد الحراري',
  salt: 'تخفيف ضرر الملوحة', growth: 'تسريع نمو المظلة', est: 'رفع بقاء الشتلات', water: 'ماء مجاني إضافي (لتر/يوم)', cost: 'خفض كلفة الزراعة',
};
const LEVER_MAX = { evap: 0.5, awc: 0.6, root: 0.5, heat: 0.5, salt: 0.5, growth: 0.4, est: 0.5, water: 3, cost: 0.5 };
// Combines the effects of the methods applied to a tree: methods=[{lever,mag}], flags=[0/1...]
function fxOf(methods, flags, all) {
  const f = { evap: 0, awc: 0, root: 0, heat: 0, salt: 0, growth: 0, est: 0, water: 0, cost: 0 };
  const add = m => { if (m.lever === 'water') f.water += m.mag; else f[m.lever] = 1 - (1 - f[m.lever]) * (1 - m.mag); };
  (methods || []).forEach((m, i) => { if (flags && flags[i]) add(m); });
  if (all) add(all);
  return f;
}
const SENSORS = [
  'رطوبة التربة', 'الإجهاد المائي', 'صحة الشجرة', 'حرارة الأسبوع', 'التبخر-نتح', 'توقع المطر', 'عمر الشجرة',
  'وصول الجذور للماء الجوفي', 'ملوحة التربة', 'تحمّل الجفاف (النوع)', 'استهلاك النوع للماء', 'إشارة عطش/طلب ري', 'وضع التوفير (غاف)', 'حجم المظلة',
];
const ACTIONS = ['كمية الري', 'الري ليلاً', 'التسميد', 'التباعد عند الزرع'];
const MAX_L = 250;

// Translate brain outputs into decisions
// Irrigation amount = a fraction of the tree's estimated water demand (0-150%): the brain learns deliberate deficit irrigation
const needOf = (S, canopy, et0) => et0 * S.kc * (4 + 0.6 * canopy);
// Spacing cap is constrained directly in the output: 16 m inside the irrigation network; 22 m only for rough sites outside the network (rain alone suffices for a widely spaced tree)
const SP_MAX = 16, SP_MAX_RAINFED = 22;
function decode(o, need = 40, maxSp = SP_MAX) {
  return { liters: Math.round(Math.min(MAX_L, o[0] * 1.5 * need)), frac: o[0] * 1.5, night: o[1], fert: o[2] > 0.5 ? 1 : 0, spacing: 6 + (maxSp - 6) * o[3] };
}
// Irrigation efficiency by timing: most midday irrigation evaporates before it reaches the roots
const irrEff = night => 0.65 + 0.27 * night;

// Sense vector, used in the same form inside the environment and in the live simulation
// layout: order of the extra senses as they were added to the brain ('m0','m1'... for method flags, 'access' for accessibility); or a number = the method count
function sense(t, S, fc, sal, layout = 0) {
  const base = [
    t.awc ? t.moist / t.awc : 0, t.lastWs || 0, t.health, (fc.tmax - 35) / 10, fc.et0 / 10, Math.min(1, fc.rain / 20),
    Math.min(1, t.age / S.estDays), t.reach || 0, sal / 15, S.drought, S.kc,
    t.sig === 1 || t.sig === 3 ? 1 : 0, t.mode === 'saving' ? 1 : 0, Math.min(1, t.canopy / S.maxCanopy),
  ];
  if (typeof layout === 'number') { for (let i = 0; i < layout; i++) base.push(t.meth && t.meth[i] ? 1 : 0); return base; }
  for (const key of layout) base.push(key === 'access' ? (t.access == null ? 1 : t.access) : key === 'deep' ? (t.capD ? t.md / t.capD : 0.6) : (t.meth && t.meth[+key.slice(1)] ? 1 : 0)); // New senses
  return base;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

class BrainEnv {
  constructor(grid, weather) {
    this.g = grid; this.W = weather;
    this.years = {};
    weather.time.forEach((t, j) => { const y = +t.slice(0, 4); (this.years[y] = this.years[y] || []).push(j); });
    this.yearList = Object.keys(this.years).map(Number).filter(y => this.years[y].length >= 365);
    this.plots = this.samplePlots();
  }

  // Representative plots: each species on the land types where the project actually plants it
  samplePlots() {
    const g = this.g, rng = mulberry32(4242), N = g.rows * g.cols;
    const plan = [
      ['ghaf', [CLS.soil, CLS.wadi, CLS.rock, CLS.urban]], ['samr', [CLS.rock, CLS.wadi, CLS.soil]],
      ['nakhl', [CLS.road, CLS.urban, CLS.beach]], ['sidr', [CLS.urban, CLS.wadi]], ['arak', [CLS.beach, CLS.soil]], ['shoa', [CLS.rock, CLS.soil]],
    ];
    const byCls = {};
    // Trial plots from the zones actually allowed for afforestation (GIS mask) if present
    for (let i = 0; i < N; i++) if (g.mask ? g.mask[i] === 1 : g.slope[i] < 35) (byCls[g.cls[i]] = byCls[g.cls[i]] || []).push(i);
    const plots = [];
    for (const [key, classes] of plan) {
      const sp = SPECIES.findIndex(s => s.key === key);
      for (const k of classes) {
        const list = byCls[k] || []; if (!list.length) continue;
        // Outside the irrigation network only Ghaf and Samr are planted (as the planner does in the live simulation)
        const ok = key === 'ghaf' || key === 'samr' ? list : list.filter(i => accessOf(g, i, 0).irrigable);
        for (let r = 0; r < 2; r++) if (ok.length) plots.push({ sp, cell: ok[Math.floor(rng() * ok.length)] });
      }
    }
    return plots.map(p => {
      const c = p.cell, k = g.cls[c];
      return {
        site: siteOf(g, c), sp: p.sp, cell: c, k, coast: g.distCoast[c], sal: g.salin[c], rock: g.rock[c], acc: g.acc[c], slope: g.slope[c], elev: g.elev[c],
        wt: Math.max(2, WT[k] - 1.5 * Math.max(0, g.acc[c] - 1.5)), treated: g.rock[c] > 0.45 || g.salin[c] > 8 ? 1 : 0,
      };
    });
  }

  // Episode weather: random historical years + heat waves + a warming trend
  weatherSeq(seed, days) {
    const rng = mulberry32(seed), W = this.W, out = [];
    const start = Math.floor(rng() * 365);
    let heat = 0, amp = 0, y = 0, ys = this.yearList[Math.floor(rng() * this.yearList.length)];
    for (let d = 0; d < days; d++) {
      const doy = (start + d) % 365;
      if (d > 0 && doy === 0) { y++; ys = this.yearList[Math.floor(rng() * this.yearList.length)]; }
      const j = this.years[ys][doy], m = Math.floor(doy / 30.5);
      if (heat <= 0 && m >= 4 && m <= 8 && rng() < 0.025) { heat = 3 + Math.floor(rng() * 5); amp = 2.5 + rng() * 2.5; }
      let an = (rng() - 0.5) * 1.2 + 0.03 * y; if (heat > 0) { an += amp; heat--; }
      out.push({ tmax: W.tmax[j] + an, rh: W.rh[j], rain: W.rain[j] || 0, rs: W.rs[j], et0: Math.max(0.5, (W.et0[j] || 5) * (1 + 0.03 * an)), month: m });
    }
    return { days: out, rng };
  }

  // policy(input, plot, t, week) -> {liters, night, fert, spacing}
  run(policy, seed, opts = {}) {
    const days = opts.days || 1825; // 5 years: cheating by cutting water works for a month, then the trees die in the second summer
    this.mods = Object.assign({}, BASE_MODS, opts.mods || this.defaultMods || {});
    const methods = this.methods || [], nM = this.layout || methods.length, fxAll = opts.fxAll || null;
    const reach = this.mods.reach || 0;
    for (const p of this.plots) p.acc2 = accessOf(this.g, p.cell, reach);
    const { days: W, rng } = this.weatherSeq(seed, days);
    const res = { lSp: SPECIES.map(() => [0, 0, 0, 0]), shade: 0, water: 0, dead: 0, planted: 0, fertN: 0, nightW: 0, irrW: 0, spacing: 0, liters: 0, lN: 0, plots: [] };
    const trees = this.plots.map(p => {
      const S = opts.spOverride || SPECIES[p.sp]; // Trial a new species in place of the current one on all new plots
      const fc0 = this.fc(W, 0, rng);
      const t0 = { access: p.acc2.sense, age: 0, health: 0.85, moist: 0, awc: 0, canopy: 0.6, root: 0.4, lastWs: 0, reach: 0, mode: 'normal', sig: 0, fertSalt: 0 };
      const a = policy(sense(t0, S, fc0, p.sal, nM), p, t0, -1);
      const sp = clamp(a.spacing, 6, p.acc2.irrigable ? SP_MAX : SP_MAX_RAINFED);
      const n = clamp(Math.floor(2500 / (sp * sp)), 3, 60);
      // Discovered methods are applied to half of the new plots (a controlled trial where the brain sees the difference)
      t0.meth = methods.map((m, i) => ((p.cell * 7 + i * 13) % 2));
      t0.fx = fxOf(methods, t0.meth, fxAll); t0.tcost = methods.reduce((a, m, i) => a + (t0.meth[i] ? m.cost : 0), 0) + (fxAll ? opts.fxCost || 0 : 0);
      const t = Object.assign(t0, { p, S, n, n0: n, spacing: sp, irr: 20, night: 0.5, fert: 0, boost: 0, alive: n, deadFrac: 0, rockEff: p.rock * (p.treated ? 0.2 : 1) * (1 - S.rockTol * 0.5) });
      t.awc = this.awcOf(t); t.moist = t.awc * 0.8;
      res.planted += n; res.spacing += sp;
      return t;
    });
    // Existing trees from earlier years (1-10 years): the brain learns when to reduce or stop irrigation once roots reach deep water
    for (const p of this.plots) {
      const S = SPECIES[p.sp], A = 365 * (1 + Math.floor(rng() * 10));
      const r = 0.7 * 2 * Math.log(S.maxCanopy / 0.6) / (S.growthYears * 365);
      const can = S.maxCanopy / (1 + (S.maxCanopy / 0.6 - 1) * Math.exp(-r * A));
      const n = 17;
      const t = { access: p.acc2.sense, p, S, n, n0: n, existing: true, spacing: 12, age: A, health: 0.9, moist: 0, awc: 0, canopy: can, can0: can, root: Math.min(S.rootMax, 0.4 + S.rootRate * A / 365 * 0.7),
        lastWs: 0, reach: 0, mode: 'normal', sig: 0, fertSalt: 0, irr: 20, night: 0.5, fert: 0, boost: 0, meth: methods.map(() => 0), fx: fxOf([], [], fxAll), tcost: 0, rockEff: p.rock * (p.treated ? 0.2 : 1) * (1 - S.rockTol * 0.5) };
      t.awc = this.awcOf(t); t.moist = t.awc * 0.6;
      trees.push(t); res.existingN = (res.existingN || 0) + n;
    }
    let dry = 0;
    // Domain randomisation (real-world chaos): salinity variation, pipe failures, heat shocks, pests, unexpected evaporation
    const chaos = opts.chaos !== false;
    res.chaos = { pipe: 0, heat: 0, pest: 0 };
    const etMul = chaos ? 0.9 + rng() * 0.2 : 1;
    for (const t of trees) { t.salMul = chaos ? 0.7 + rng() * 0.7 : 1; t.fail = 0; }
    let shock = 0;
    // ===== Shock scenario (stress test) =====
    // coastalShock: heat wave + dry wind + rising coastal salinity, starting in the first summer 4 months after planting
    const sc = opts.scenario || null;
    if (sc) {
      sc.start = W.findIndex((x, d) => d >= 120 && x.month >= 5 && x.month <= 7);
      if (sc.start < 0) sc.start = 150;
      // The shock is written into the weather series itself so the brain sees it in the weekly forecast
      for (let d = sc.start; d < Math.min(W.length, sc.start + sc.days); d++) W[d] = Object.assign({}, W[d], { tmax: W[d].tmax + sc.dT, rh: Math.max(5, W[d].rh - sc.dRH), et0: W[d].et0 * sc.etMul });
      res.sc = { postCoastL: 0, postCoastN: 0, preCoastL: 0, preCoastN: 0, start: sc.start, days: sc.days, preL: 0, preN: 0, shockL: 0, shockN: 0, deadShock: 0, deadAfter: 0, minHealth: 1, coastN0: 0, coastN: 0, inlandN0: 0, inlandN: 0, waterShock: 0 };
    }
    for (let d = 0; d < days; d++) {
      let w = W[d];
      const inShock = sc && d >= sc.start && d < sc.start + sc.days;
      // Sea spray and saltwater intrusion: salt accumulated in the coastal root zone, washed out by heavy irrigation and rain
      if (sc && d === sc.start) for (const t of trees) if (t.p.coast < 1000) t.shockSalt = (t.shockSalt || 0) + t.p.sal * (sc.salMul - 1) + 2;
      if (chaos) {
        if (shock <= 0 && w.month >= 4 && w.month <= 8 && rng() < 0.01) { shock = 1 + Math.floor(rng() * 3); res.chaos.heat++; }
        if (shock > 0 || etMul !== 1) { w = Object.assign({}, w, { tmax: w.tmax + (shock > 0 ? 5 : 0), et0: w.et0 * etMul * (shock > 0 ? 1.15 : 1) }); if (shock > 0) shock--; }
        for (const t of trees) {
          if (t.n <= 0) continue;
          if (t.fail <= 0 && rng() < 0.002) { t.fail = 3 + Math.floor(rng() * 8); res.chaos.pipe++; }
          if (rng() < 0.0005) { t.health = Math.max(0.05, t.health - 0.15 - rng() * 0.15); res.chaos.pest++; }
        }
      }
      dry = w.rain > 2 ? 0 : dry + 1;
      if (d % 7 === 0) {
        const fc = this.fc(W, d, rng);
        for (const t of trees) {
          if (t.n <= 0) continue;
          const a = policy(sense(t, t.S, fc, t.ecLast != null ? t.ecLast : t.p.sal + t.fertSalt + (t.shockSalt || 0), nM), t.p, t, d / 7, needOf(t.S, t.canopy, fc.et0));
          let L = clamp(a.liters, 0, MAX_L);
          if (!t.p.acc2.irrigable) L = t.age < TANKER_YEARS * t.S.estDays ? Math.min(L, TANKER_MAX_L) : 0; // Outside the irrigation network: tankers for seedlings only
          if (t.S.mind === 'palm' && t.p.acc2.irrigable) L = Math.max(L, t.age < 365 ? 30 : (w.month >= 4 && w.month <= 8 ? 45 : 30)); // Fixed date-palm share
          t.irr = L; t.night = clamp(a.night, 0, 1); t.fert = a.fert ? 1 : 0;
          if (t.fert) { t.fertSalt += 0.35; res.fertN += t.n; }
          res.liters += L * t.n; res.lN += t.n;
          if (sc) {
            if (d >= sc.start - 28 && d < sc.start) { res.sc.preL += L * t.n; res.sc.preN += t.n; if (t.p.coast < 1000) { res.sc.preCoastL += L * t.n; res.sc.preCoastN += t.n; } }
            else if (d >= sc.start && d < sc.start + sc.days) { res.sc.shockL += L * t.n; res.sc.shockN += t.n; }
            else if (d >= sc.start + sc.days && d < sc.start + sc.days + 14 && t.p.coast < 1000) { res.sc.postCoastL += L * t.n; res.sc.postCoastN += t.n; }
          }
          const ls = res.lSp[t.p.sp] || [0, 0, 0, 0], yi = t.age < t.S.estDays ? 0 : 2; ls[yi] += L * t.n; ls[yi + 1] += t.n;
        }
      }
      const n0d = sc ? trees.reduce((a, t) => a + t.n, 0) : 0, w0 = res.water;
      for (const t of trees) if (t.n > 0) this.stepTree(t, w, dry, rng, res, this.mods);
      if (sc) {
        const lost = n0d - trees.reduce((a, t) => a + t.n, 0);
        if (inShock) { res.sc.deadShock += lost; res.sc.waterShock += res.water - w0; for (const t of trees) if (t.n > 0) res.sc.minHealth = Math.min(res.sc.minHealth, t.health); }
        else if (d >= sc.start + sc.days && d < sc.start + sc.days + 60) res.sc.deadAfter += lost;
      }
    }
    for (const t of trees) {
      res.shade += t.n * (t.canopy - (t.existing ? t.can0 : 0)) * t.S.coolEff;   // For the list: added shade only
      res.dead += t.n0 - t.n;
      res.plots.push({ sp: t.p.sp, k: t.p.k, n0: t.n0, n: t.n, canopy: t.canopy, spacing: t.spacing, existing: !!t.existing, water: (t.wat || 0) / 1000, irrigable: t.p.acc2.irrigable, coolEff: t.S.coolEff, health: t.health, cost: t.S.cost });
    }
    res.spacing /= this.plots.length;
    if (sc) { for (const t of trees) { if (t.p.coast < 1000) { res.sc.coastN0 += t.n0; res.sc.coastN += t.n; } else { res.sc.inlandN0 += t.n0; res.sc.inlandN += t.n; } }
      res.sc.preCoastLpd = res.sc.preCoastN ? res.sc.preCoastL / res.sc.preCoastN : 0; res.sc.postCoastLpd = res.sc.postCoastN ? res.sc.postCoastL / res.sc.postCoastN : 0;
      res.sc.preLpd = res.sc.preN ? res.sc.preL / res.sc.preN : 0; res.sc.shockLpd = res.sc.shockN ? res.sc.shockL / res.sc.shockN : 0; }
    res.water /= 1000; res.tankerW = (res.tankerW || 0) / 1000; // m3
    res.surv = 1 - res.dead / (res.planted + res.existingN);
    res.lpd = res.lN ? res.liters / res.lN : 0;          // Mean L/tree/day
    res.spLiters = res.lSp.map(a => [a[1] ? +(a[0] / a[1]).toFixed(1) : null, a[3] ? +(a[2] / a[3]).toFixed(1) : null]); // [seedling, established]
    res.nightShare = res.irrW ? res.nightW / res.irrW : 0;
    res.fertRate = res.lN ? res.fertN / res.lN : 0;
    // Reward and penalty (in 'equivalent m2 of shade' per plot)
    const P = trees.length;
    let vit = 0, crowd = 0;
    for (const t of trees) {
      vit += t.n * t.health;                                          // Healthy living trees = future value
      if (!t.existing) crowd += t.n * Math.max(0, 1 - t.spacing * t.spacing / t.S.maxCanopy); // Crowns that will overlap at maturity -> forced thinning later
    }
    res.crowd = crowd;
    let plantedCost = 0; for (const t of trees) if (!t.existing) plantedCost += t.n0 * ((1 - t.fx.cost) + (t.tcost + t.p.acc2.pipe + t.p.acc2.tanker) / 87); // Reward unit ~ 87 AED
    res.alive = res.planted + res.existingN - res.dead;
    // ===== Constrained composite reward (multiplied, not summed) =====
    // Water efficiency = (added shade + value of healthy living trees) / (water + all costs converted to equivalent m3 at 3 AED)
    const green = res.shade + 2 * vit;
    const costEq = res.water + res.tankerW * (TANKER_MUL - 1) + (plantedCost * 87 + res.fertN * 2 + crowd * 220) / 3;
    res.wue = costEq > 0 ? green / costEq : 0;
    let hs = 0, hn = 0, badPlots = 0, newPlots = 0;
    for (const t of trees) { hs += t.n * t.health; hn += t.n; if (!t.existing) { newPlots++; if (t.n / t.n0 < 0.5) badPlots++; } }
    res.meanHealth = hn ? hs / hn : 0;
    // Red thresholds: any violation voids the result and removes the brain from reproduction
    res.violated = [];
    if (res.meanHealth < 0.7) res.violated.push('صحة الأشجار أقل من 70%');
    if (badPlots > 0.1 * newPlots) res.violated.push('أكثر من 10% من القطع فقدت نصف أشجارها');
    if (trees.some(t => !t.existing && t.p.acc2.irrigable && t.spacing > SP_MAX + 1e-6)) res.violated.push('تباعد > 16م في موقع مروي');
    // ===== Urban appearance =====
    // Visual blight violation: survival below 60% leaves dry, dead patches that disfigure the city
    if (res.surv < 0.6) res.violated.push('تشوّه بصري: بقاء الأشجار أقل من 60%');
    // Aesthetic reward: applied methods with a clean look (coordinated mulch, flowering ground cover) plus regular tree spacing
    let aw = 0, an = 0;
    for (const t of trees) (methods || []).forEach((m, i) => { if (t.meth && t.meth[i]) { aw += (m.aesthetic || 5) * t.n; an += t.n; } });
    res.aesthetic = an ? aw / an : 5;
    const sps = trees.filter(t => !t.existing && t.p.acc2.irrigable).map(t => t.spacing), mu = sps.reduce((a, b) => a + b, 0) / Math.max(1, sps.length);
    const cv = sps.length ? Math.sqrt(sps.reduce((a, b) => a + (b - mu) ** 2, 0) / sps.length) / Math.max(1, mu) : 0;
    res.spacingCV = cv;
    res.aestheticMul = (1 + 0.03 * (res.aesthetic - 5)) * (1 + 0.05 * Math.max(0, 1 - cv / 0.3));
    res.valid = !res.violated.length;
    // A violator is excluded from reproduction; its negative value only measures its distance from the limit (so the population learns to approach the allowed range at first)
    res.fitness = res.valid ? 100 * res.surv * res.wue * res.aestheticMul
      : -(10 * (1 - res.surv) + 10 * Math.max(0, 0.7 - res.meanHealth) + 10 * badPlots / Math.max(1, newPlots) + Math.max(0, res.spacing - 16) + (res.surv < 0.6 ? 10 : 0)); // Large deduction for visual blight
    res.waterPerShade = res.shade > 0 ? res.water / res.shade : 0;
    return res;
  }

  fc(W, d, rng) {
    let t = 0, et = 0, rain = 0, n = 0;
    for (let k = d; k < Math.min(W.length, d + 7); k++) { t += W[k].tmax; et += W[k].et0; rain += W[k].rain; n++; }
    return { tmax: t / n + (rng() - 0.5), et0: et / n, rain: rain * (0.6 + rng() * 0.8) };
  }

  awcOf(t) {
    const root = Math.min(1, t.age / t.S.estDays), soil = 1 - 0.85 * t.rockEff;
    return (50 + 550 * root) * soil * (t.p.treated ? 1.25 : 1) * (1 + (t.fx ? t.fx.awc : 0));
  }

  stepTree(t, w, dry, rng, res, M) {
    const S = t.S, p = t.p, k = p.k;
    t.age++;
    if (t.age % 30 === 0) t.awc = this.awcOf(t);
    const young = t.age < S.estDays, est = Math.min(1, t.age / S.estDays);
    if (S.mind === 'ghaf') {
      if (t.mode !== 'saving' && t.age > 90 && dry > 20 && t.lastWs > 0.25) t.mode = 'saving';
      else if (t.mode === 'saving' && (t.lastWs < 0.08 || w.rain > 5)) t.mode = 'normal';
    }
    // Drought dormancy: established native species (tolerance >= 85%) enter summer dormancy after long thirst (shed leaves and need less)
    t.dormant = S.mind !== 'ghaf' && S.drought >= 0.85 && !young && dry > 20 && (t.lastWs > 0.4 || (t.dormant && t.lastWs > 0.1));
    const saving = t.mode === 'saving' || t.dormant;
    const rsF = clamp(w.rs / 28, 0.2, 1.1);
    const cf = Math.min(0.85, t.n * t.canopy / 2500);
    const tEff = w.tmax - 0.0065 * p.elev + 0.3 * rsF * MAT_ANOM[k] * (1 - 0.85 * cf) - 2.5 * cf;
    // Root competition when close: each tree's area = spacing squared
    const share = t.spacing * t.spacing, need = 25 + 75 * est;
    const comp = clamp(share / need, 0.35, 1);
    const shock = t.age < 60 ? 1.6 : 1;
    // Raw transpiration demand (soil evaporation is computed separately in the surface layer)
    const demand0 = w.et0 * S.kc * (1 + 0.6 * t.canopy) * shock * (saving ? 0.55 : 1) * (1 + 0.02 * Math.max(0, 0.9 * rsF * MAT_ANOM[k] * (1 - cf)));
    // Rain catchment basin around the tree (litres per mm): wide spacing = more runoff, and rock cracks collect it for rock species
    const harvestL = (3 + (k === CLS.urban || k === CLS.road ? M.urbanH : 0) + (p.slope > 8 ? 2 : 0) + (p.treated && p.rock > 0.4 ? 4 : 0) + (k === CLS.rock ? 6 * S.rockTol : 0)) * clamp(share / 36, 0.35, 3);
    const dose = t.fail > 0 ? (t.fail--, 0) : t.irr + (t.boost > 0 ? 15 : 0); // Pipe failure = no water
    if (t.boost > 0) t.boost--;
    t.wat = (t.wat || 0) + dose * t.n; res.water += dose * t.n; res.irrW += dose * t.n; if (!p.acc2.irrigable) res.tankerW = (res.tankerW || 0) + dose * t.n; res.nightW += dose * t.n * t.night;
    t.root = Math.min(S.rootMax, t.root + S.rootRate * (1 + t.fx.root) / 365 * t.health * (S.mind === 'ghaf' ? 1 + t.lastWs : 1 - 0.5 * t.lastWs));
    t.share = share; t.treated = p.treated;
    // Extra salinity: fertiliser (washed out by heavy irrigation) and coastal-shock salt
    t.fertSalt = Math.max(0, t.fertSalt * (1 - 0.004 - 0.0004 * dose));
    if (t.shockSalt) t.shockSalt = Math.max(0, t.shockSalt * (1 - 0.003 - 0.004 * dose / 10 - (w.rain > 10 ? 0.15 : 0)));
    const ph = treeDay(t, S, p.site, { dose, eff: Math.min(0.97, irrEff(t.night) + M.eff), harvestL, rainMM: w.rain, runonMul: M.wadiH, et0: w.et0, demand0, saving, young, est, comp,
      fx: t.fx, extraSalt: t.fertSalt + (t.shockSalt || 0) + p.site.ec0 * ((t.salMul || 1) - 1), seaWind: 0.5, cf });
    const ws = ph.ws; t.lastWs = ws; t.ecLast = ph.ecEff;
    // Leaf drop under thirst: an established tree shrinks its canopy so its demand falls (a natural adaptation in the mountains)
    if (!young && ws > 0.4) t.canopy = Math.max(0.6, t.canopy * (1 - 0.006 * ws * S.drought));
    // Rule signals (inputs to the brain)
    if (S.mind === 'palm') { const al = ws > 0.3; t.sig = al ? 1 : 0; if (al) t.boost = 3; }
    else if (S.mind === 'samr') t.sig = t.age > 150 && (t.health < 0.6 || ws > 0.7) ? 3 : 0;
    else if (S.mind === 'ghaf') t.sig = saving ? 2 : 0;
    const dThirst = 0.07 * ws * ws * (1.25 - S.drought) * (young ? 1.4 * (1 - t.fx.est) : 0.6) * (saving ? 0.4 : 1);
    const dHeat = 0.02 * Math.max(0, tEff - S.heatTol + (t.age < 60 ? 3 : 0)) * (1 - Math.min(0.6, cf)) * (young ? 1 : 0.3) * (1 + ws) * (1 - t.fx.heat);
    const dSalt = ph.dSalt;
    const dRock = young ? 0.012 * Math.max(0, t.rockEff * (1 - S.rockTol) - 0.18) : 0;
    const dBurn = t.fert && ws > 0.5 ? 0.01 * ws : 0;   // Fertilising a thirsty tree burns its roots
    let flood = 0;
    if (w.rain > 30 && k === CLS.wadi && p.acc > 2.8) flood = clamp((p.acc - 2.6) / 2.5, 0, 1) * (1 - S.floodTol) * (young ? 0.6 : 0.15) * (w.rain / 60);
    const dmg = dThirst + dHeat + dSalt + dRock + dBurn + ph.dLog;
    t.health = clamp(t.health - dmg + (dmg < 0.002 && ws < 0.25 ? 0.012 * (1 - t.health) : 0), 0, 1);
    let pDie = 0.00006 + (t.health < 0.5 ? 0.03 * (0.5 - t.health) : 0) + flood;
    if (t.health <= 0.03) pDie = 1;
    const ex = t.n * pDie; let deaths = Math.floor(ex); if (rng() < ex - deaths) deaths++;
    t.n -= Math.min(t.n, deaths);
    const cap = Math.min(S.maxCanopy, 0.9 * share);
    const kGrow = 2 * Math.log(S.maxCanopy / 0.6) / (S.growthYears * 365);
    t.canopy += kGrow * t.canopy * (1 - t.canopy / cap) * t.health * (1 - ws) * (saving ? 0.3 : 1) * (t.fert ? 1.35 : 1) * (1 + t.fx.growth);
    t.canopy = Math.max(0.3, t.canopy);
  }
}

// Reference policies for comparison
const BASELINES = {
  // A fixed irrigation timer as people usually do: 30 L daily in the morning, no fertiliser, 8 m spacing
  timer: (x, p) => ({ liters: SPECIES[p.sp].mind === 'palm' ? 100 : 30, night: 0.5, fert: 0, spacing: 8 }),
  // Manual irrigation rules: a fraction of demand plus the rule set
  rules: (x, p, t, w, need = 40) => {
    const S = SPECIES[p.sp];
    let L = (t.age < S.estDays ? 1.3 : 1.0) * need;
    if (S.mind === 'samr' && t.age > 150) L = t.sig === 3 ? 0.8 * need : 0;
    if (S.mind === 'ghaf' && t.age >= S.estDays && t.reach > 0.8 && t.lastWs < 0.05) L = 0;
    return { liters: Math.round(L), night: 0.9, fert: 0, spacing: 9 };
  },
};

module.exports = { SP_MAX, SP_MAX_RAINFED, needOf, LEVERS, LEVER_MAX, fxOf, BrainEnv, SENSORS, ACTIONS, sense, decode, irrEff, BASELINES, MAX_L };
