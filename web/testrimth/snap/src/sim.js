'use strict';
/**
 * Simulation engine: the Rimth coastal pilot digital twin
 * - synthetic daily climate built on the real ERA5 record (2014-2025) + random heat waves + a warming trend
 * - water balance for every seedling batch (irrigation, rain, wadi runoff, groundwater after establishment)
 * - thirst/heat/salinity/rock/flood stress -> health -> mortality
 * - canopy growth and its effect on surface and air temperature, with the sea breeze carrying the cooling inland
 * - a virtual project manager: two neural networks (SiteNet for site/species/treatment choice, CareNet for irrigation)
 */
const { MLP } = require('./nn');
const { SPECIES, BASE_N, proto, urbanAllowed } = require('./species');
const { sense, decode, irrEff, fxOf, needOf, SP_MAX, SP_MAX_RAINFED } = require('./brainenv');
const V2 = require('./brainenv2');
const { applyIrr, applyPlant } = require('./evolved_strategies');
const NOFX = fxOf([], []);
const RAINFED = new Set(['ghaf', 'samr']);
const { BASE_MODS } = require('./projects');
const { siteOf, treeDay } = require('./physics');
const { accessOf, TANKER_MUL, TANKER_MAX_L, TANKER_YEARS } = require('./access');

const NSP = BASE_N; // The network input shape is fixed; new species are represented by the nearest original species
const CLS = { sea: 0, road: 1, urban: 2, soil: 3, rock: 4, wadi: 5, beach: 6, green: 7, industrial: 8 };
const CLS_AR = ['بحر', 'جانب طريق/رصيف', 'حي سكني', 'تربة حصوية مكشوفة', 'منحدر جبلي صخري', 'وادٍ', 'شاطئ/خط ساحلي', 'مسطح أخضر قائم', 'صناعي/ميناء'];
const MAT_ANOM = [-9, 16, 12, 13, 15, 10, 8, 4, 14];     // Surface-to-air temperature difference at full radiation
const CAPACITY = [0, 6, 8, 15, 8, 12, 10, 6, 4];         // Maximum trees per 50 m x 50 m cell
const GW = [0, 0.30, 0.35, 0.45, 0.15, 0.85, 0.50, 0.50, 0.25]; // Groundwater availability for deep roots
const WT = [0, 15, 15, 12, 25, 6, 3, 10, 15];                    // Approximate depth of groundwater/deep moisture (m)
// The role of each 'mindset' on the map: a planting value multiplier by land type
// sea road neighbourhood soil rock wadi beach green industrial
const ROLE = {
  ghaf: [0, 0.75, 1.0, 1.25, 1.2, 1.1, 1.0, 1.0, 1.0],   // First line of defence: open areas and exposed mountains
  samr: [0, 0.8, 0.8, 1.1, 1.45, 1.3, 0.8, 0.9, 0.9],   // Mountain guardian: slopes and wadi entrances
  palm: [0, 3.5, 2.0, 0.9, 0.5, 0.9, 2.2, 1.2, 1.3],    // Sun lover: rows beside urban corridors and the coast
};
const SIG = { alert: 1, saving: 2, request: 3, noneed: 4, anchor: 5 };
const PLACES = [
  [25.3290877, 56.3471951, 'المصلى'], [25.362075, 56.346575, 'المضيفي'], [25.3398202, 56.3446738, 'اليرموك'],
  [25.3460193, 56.346119, 'الحطين'], [25.3390669, 56.351937, 'البردي'], [25.3313453, 56.3413111, 'القادسية'],
  [25.3500863, 56.3521015, 'الرفاعة'], [25.3526748, 56.346817, 'الحياوة'], [25.3458877, 56.3649487, 'الخالدية'],
  [25.3491721, 56.3478105, 'Rimth centre'], [25.3450376, 56.322249, 'الرفيصة'], [25.3195, 56.3585, 'الميناء'],
  [25.3753, 56.3570, 'رأس اللؤلؤية'], [25.3550, 56.3600, 'الكورنيش'], [25.3240, 56.3350, 'جبال جنوب المدينة'],
  [25.3976, 56.3401, 'الحراي'], [25.3958, 56.3556, 'اللؤلؤية'], [25.4054, 56.3562, 'الزبارة'], [25.4120, 56.3400, 'شمال الحراي'],
  [25.3489, 56.3112, 'سد الرفيصة'], [25.3480, 56.3000, 'وادي الرفيصة'], [25.3900, 56.3150, 'وادي الوريعة (الحدود)'], [25.3700, 56.3200, 'جبال الحراي'],
];

function mulberry32(seed) {
  let a = seed >>> 0;
  const f = () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  f.state = () => a; f.set = s => { a = s; };
  return f;
}

const clamp = (x, a, b) => x < a ? a : x > b ? b : x;

class World {
  constructor(grid, weather, opts = {}) {
    this.g = grid;
    this.N = grid.rows * grid.cols;
    this.W = weather; // {time[], tmax[], tmin[], rh[], rain[], wind[], wdir[], rs[], et0[]}
    this.opts = Object.assign({
      seed: 1, startYear: 2027, years: 10,
      annualBudget: 1500000, waterCap: 450,  // AED/year, m3/day (treated sewage effluent, TSE)
      waterPrice: 3.0, maintPerTree: 12, policy: 'nn', epsilon: 0.08, learn: true, plantEvery: 14,
    }, opts);
    this.rng = mulberry32(this.opts.seed);
    this.day = 0;
    this.batches = [];
    this.nextId = 1;
    this.budget = this.opts.annualBudget / 12;
    this.spent = { saplings: 0, treatment: 0, water: 0, maint: 0, infra: 0 };
    this.waterUsedTotal = 0;
    this.planted = 0; this.died = 0; this.deathsByCause = { thirst: 0, heat: 0, salt: 0, rock: 0, flood: 0, age: 0 };
    this.events = [];
    this.history = [];
    this.siteBuf = []; this.careBuf = [];
    this.lossHist = [];
    this.slotsUsed = new Uint16Array(this.N);
    this.failMemory = new Float32Array(this.N); // Site failure memory (for display only)
    this.precompute();
    this.buildYearMap();
    if (!opts.nets) this.initNets(); else { this.siteNet = opts.nets.siteNet; this.careNet = opts.nets.careNet; }
    this.lastPlan = [];
  }

  // ---------- static per-cell physics ----------
  precompute() {
    const g = this.g, N = this.N;
    this.breezeCool = new Float32Array(N);
    this.plantable = [];
    this.prio = new Float32Array(N);
    this.cellFeat = new Array(N);
    for (let i = 0; i < N; i++) {
      const k = g.cls[i];
      this.breezeCool[i] = 2.5 * Math.exp(-g.distCoast[i] / 1500) * g.breeze[i];
      // Thermal priority: impervious surfaces + pedestrian density + breeze corridors
      const corridor = g.breeze[i] * Math.exp(-g.distCoast[i] / 2500);
      this.prio[i] = (0.25 + g.imperv[i]) * (0.25 + g.ped[i]) * (1 + 0.6 * corridor) * (k === CLS.road || k === CLS.urban ? 1.4 : 1);
      // Real afforestation mask (if present): sidewalks/medians/parks/neighbourhoods/wadis inside the Rimth pilot boundary only
      const okMask = g.mask ? g.mask[i] === 1 : (k !== CLS.sea && g.slope[i] < 35);
      if (okMask && CAPACITY[k] > 0) this.plantable.push(i);
      this.cellFeat[i] = this.encodeCell(i);
    }
    this.urbanCells = [];
    for (let i = 0; i < N; i++) if (g.cls[i] === CLS.road || g.cls[i] === CLS.urban) this.urbanCells.push(i);
    this.canopy = new Float32Array(N);
    this.cf = new Float32Array(N);
    this.Ta = new Float32Array(N); this.LST = new Float32Array(N);
    this.Ta0 = new Float32Array(N); this.LST0 = new Float32Array(N);
    this.coolField = new Float32Array(N);
  }

  encodeCell(i) {
    const g = this.g, f = new Array(9).fill(0);
    f[g.cls[i]] = 1;
    return f.concat([
      g.elev[i] / 100, g.slope[i] / 30, (g.acc[i] - 1) / 3, Math.log10(1 + g.distCoast[i]) / 3.5,
      g.salin[i] / 15, g.rock[i], g.imperv[i], g.breeze[i], Math.min(1, g.distRoad[i] / 400),
    ]);
  }

  // ---------- weather ----------
  buildYearMap() {
    const W = this.W; this.histYears = {};
    W.time.forEach((t, j) => { const y = +t.slice(0, 4); (this.histYears[y] = this.histYears[y] || []).push(j); });
    const ys = Object.keys(this.histYears).map(Number).filter(y => this.histYears[y].length >= 365);
    this.yearSeq = [];
    for (let k = 0; k < this.opts.years + 2; k++) this.yearSeq.push(ys[Math.floor(this.rng() * ys.length)]);
    this.heat = { left: 0, amp: 0 };
  }

  dateOf(day) { const d = new Date(Date.UTC(this.opts.startYear, 0, 1)); d.setUTCDate(d.getUTCDate() + day); return d; }

  weatherOf(day) {
    const d = this.dateOf(day), y = d.getUTCFullYear() - this.opts.startYear;
    const doy = Math.floor((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5);
    const W = this.W, m = d.getUTCMonth();
    // Replay real history: the same day of the same real year (no synthetic heat waves and no warming trend)
    const ry = d.getUTCFullYear() <= V2.LAST_YEAR ? d.getUTCFullYear() : 1980 + ((d.getUTCFullYear() - 1980) % (V2.LAST_YEAR - 1980 + 1)); // After 2020 the record replays from 1980
    if (this.opts.replay && this.histYears[ry]) {
      const arr = this.histYears[ry], j = arr[Math.min(doy, arr.length - 1)];
      return { date: d.toISOString().slice(0, 10), month: m, doy, tmax: W.tmax[j], tmin: W.tmin[j], rh: clamp(W.rh[j], 5, 100), rain: W.rain[j] || 0,
        wind: W.wind[j], wdir: W.wdir[j], rs: W.rs[j], et0: Math.max(0.5, W.et0[j] || 5), heatwave: false, src: ry, real: true };
    }
    const hy = this.yearSeq[y % this.yearSeq.length];
    const arr = this.histYears[hy]; const j = arr[Math.min(doy, arr.length - 1)];
    // Heat waves: between May and September
    if (this.heat.left <= 0 && m >= 4 && m <= 8 && this.rng() < 0.025) {
      this.heat.left = 3 + Math.floor(this.rng() * 5); this.heat.amp = 2.5 + this.rng() * 2.5;
    }
    let anom = (this.rng() - 0.5) * 1.2 + 0.03 * y; let hw = false;
    if (this.heat.left > 0) { anom += this.heat.amp; this.heat.left--; hw = true; }
    const tmax = W.tmax[j] + anom;
    return {
      date: d.toISOString().slice(0, 10), month: m, doy,
      tmax, tmin: W.tmin[j] + anom * 0.6, rh: clamp(W.rh[j] - (hw ? 8 : 0), 5, 100), rain: W.rain[j] || 0,
      wind: W.wind[j], wdir: W.wdir[j], rs: W.rs[j], et0: Math.max(0.5, (W.et0[j] || 5) * (1 + 0.03 * anom)), heatwave: hw, src: hy,
    };
  }

  // ---------- microclimate ----------
  blur(src, dst, passes = 2) {
    const R = this.g.rows, C = this.g.cols; let a = src, b = new Float32Array(this.N);
    for (let p = 0; p < passes; p++) {
      for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
        let s = 0, n = 0;
        for (let dr = -1; dr <= 1; dr++) { const rr = r + dr; if (rr < 0 || rr >= R) continue;
          for (let dc = -1; dc <= 1; dc++) { const cc = c + dc; if (cc < 0 || cc >= C) continue; s += a[rr * C + cc]; n++; } }
        b[r * C + c] = s / n;
      }
      const t = a === src ? new Float32Array(this.N) : a; a = b; b = t;
    }
    dst.set(a);
  }

  updateMicroclimate(w) {
    const g = this.g, N = this.N, R = g.rows, C = g.cols;
    this.canopy.fill(0);
    this.palmCan = this.palmCan || new Float32Array(N); this.samrCan = this.samrCan || new Float32Array(N);
    this.palmCan.fill(0); this.samrCan.fill(0);
    for (const b of this.batches) {
      this.canopy[b.cell] += b.n * b.canopy;
      const m = SPECIES[b.sp].mind;
      if (m === 'palm') this.palmCan[b.cell] += b.n * b.canopy; else if (m === 'samr') this.samrCan[b.cell] += b.n * b.canopy;
    }
    for (let i = 0; i < N; i++) this.cf[i] = Math.min(0.85, this.canopy[i] / 2500) + (g.cls[i] === CLS.green ? 0.2 : 0);
    // Tree cooling is carried by the sea breeze (east to west) when the wind blows from the sea
    const local = new Float32Array(N); this.blur(this.cf, local, 2);
    const seaWind = w.wdir >= 20 && w.wdir <= 160;
    const adv = new Float32Array(N);
    if (seaWind) {
      for (let r = 0; r < R; r++) { let carry = 0;
        for (let c = C - 1; c >= 0; c--) { const i = r * C + c; carry = carry * 0.82 + local[i] * 0.18 * g.breeze[i]; adv[i] = Math.max(local[i], carry * 2.2); } }
    } else adv.set(local);
    this.coolField = adv;
    const rsF = clamp(w.rs / 28, 0.2, 1.1), windF = seaWind ? 1 : 0.4;
    let sumL = 0, sumL0 = 0, sumT = 0, sumT0 = 0;
    for (let i = 0; i < N; i++) {
      const k = g.cls[i];
      const base = w.tmax - 0.0065 * g.elev[i] - this.breezeCool[i] * windF;
      const green0 = k === CLS.green ? 0.2 : 0;
      const lst0 = w.tmax + rsF * MAT_ANOM[k] * (1 - 0.85 * green0) - 2 * green0;
      let lst = w.tmax + rsF * MAT_ANOM[k] * (1 - 0.85 * this.cf[i]) - 2.5 * this.cf[i];
      // Date palms: constant vertical shade over asphalt, with double effect when cells connect in rows along the road
      if (this.palmCan[i] > 0 && (k === CLS.road || k === CLS.urban)) {
        const r = Math.floor(i / C), c = i % C; let row = 0;
        for (const [dr, dc] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) { const rr = r + dr, cc = c + dc; if (rr >= 0 && rr < R && cc >= 0 && cc < C && this.palmCan[rr * C + cc] > 0) row++; }
        lst -= rsF * MAT_ANOM[k] * 0.35 * Math.min(1, this.palmCan[i] / 400) * (1 + 0.15 * Math.min(2, row));
      }
      // Samr: shades dark rock and lowers its surface temperature
      if (this.samrCan[i] > 0 && k === CLS.rock) lst -= rsF * MAT_ANOM[k] * 0.3 * Math.min(1, this.samrCan[i] / 300);
      this.LST0[i] = lst0; this.LST[i] = lst;
      this.Ta0[i] = base + 0.10 * rsF * MAT_ANOM[k] * (1 - green0) - 2.0 * green0;
      this.Ta[i] = base + 0.10 * rsF * MAT_ANOM[k] * (1 - this.cf[i]) - 3.2 * adv[i];
    }
    for (const i of this.urbanCells) { sumL += this.LST[i]; sumL0 += this.LST0[i]; sumT += this.Ta[i]; sumT0 += this.Ta0[i]; }
    const n = this.urbanCells.length;
    this.microTmax = w.tmax;
    this.micro = { lst: sumL / n, lst0: sumL0 / n, ta: sumT / n, ta0: sumT0 / n };
  }

  // ---------- nets ----------
  initNets() {
    const rng = this.rng;
    this.siteNet = new MLP([this.siteInput(0, 0, 0, 0).length, 48, 32, 2], ['sigmoid', 'linear'], rng);
    this.careNet = new MLP([this.careInput(null, null, 0, true).length, 40, 24, 2], ['linear', 'sigmoid'], rng);
  }

  siteInput(cell, sp, treat, month) {
    const f = this.cellFeat[cell] || new Array(18).fill(0);
    const s = new Array(NSP).fill(0); s[proto(sp)] = 1;
    return f.concat(s, [treat, Math.sin(2 * Math.PI * month / 12), Math.cos(2 * Math.PI * month / 12)]);
  }

  // b: batch, fc: forecast summary, irr: L/tree/day
  careInput(b, fc, irr, dummy) {
    if (dummy) return new Array(NSP + 14).fill(0);
    const s = new Array(NSP).fill(0); s[proto(b.sp)] = 1;
    const g = this.g;
    return s.concat([
      Math.min(1, b.age / 730), b.health, b.moist / b.awc, g.salin[b.cell] / 15, g.rock[b.cell], b.treated,
      g.cls[b.cell] === CLS.wadi ? 1 : 0, (fc.tmax - 35) / 10, fc.rh / 100, fc.et0 / 10, Math.min(1, fc.rain / 20),
      (this.Ta[b.cell] - fc.tmax) / 3, Math.min(1, b.canopy / SPECIES[b.sp].maxCanopy), irr / 60,
    ]);
  }

  // ---------- planting ----------
  speciesValue(cell, sp) {
    const S = SPECIES[sp];
    const sat = 1 - Math.min(1, this.canopy[cell] / 2000);
    if (S.banned || !urbanAllowed(S, this.g.cls[cell])) return 0; // Outside the urban whitelist (thorny/not approved for neighbourhoods)
    const role = S.mind ? ROLE[S.mind][this.g.cls[cell]] : S.role ? S.role[this.g.cls[cell]] : 1; // For approved species: their role comes from their trial results
    const erosion = S.mind === 'samr' && this.g.slope[cell] > 10 ? 0.25 : 0; // Value of protecting soil from erosion
    return (this.prio[cell] + erosion) * S.maxCanopy * S.coolEff * sat * role;
  }
  // Accessibility and irrigation extension per cell (recomputed when service tracks extend the network)
  acc(i) {
    const r = (this.mods && this.mods.reach) || 0;
    if (!this._acc || this._accR !== r) { this._acc = new Array(this.N); this._accR = r; }
    return this._acc[i] || (this._acc[i] = accessOf(this.g, i, r));
  }

  siteC(i) { if (!this._site) this._site = new Array(this.N); return this._site[i] || (this._site[i] = siteOf(this.g, i, this.mods || {})); }

  // Cell capacity: reduced by the building roof share (no planting on buildings)
  capOf(i) { return Math.floor(CAPACITY[this.g.cls[i]] * (1 - (this.g.bldFrac ? this.g.bldFrac[i] : 0))); }

  plantCost(cell, sp, treat, meth) {
    const g = this.g, S = SPECIES[sp];
    const all = this.methods || [], flags = meth || all.map(() => 1), mt = all.filter((m, i) => flags[i]), mfx = fxOf(all, flags);
    let c = S.cost * (1 - ((this.mods && this.mods.saplingDisc) || 0)) * (1 - mfx.cost) + 25 + mt.reduce((a, m) => a + m.cost, 0) + this.acc(cell).pipe + this.acc(cell).tanker; // Seedling + planting + drip line extension (more expensive in rock and on slopes) or tankers for rough sites
    if (treat) c += 40 + 120 * g.rock[cell] + (g.salin[cell] > 6 ? 60 : 0);  // Terraces / fertile soil / replacing saline soil
    if (g.cls[cell] === CLS.road) c += 35; // Sidewalk excavation and protection
    return c;
  }

  planCycle(w) {
    if (this.opts.brainOnly) return this.brain && this.brainV2 ? this.brainPlan(w) : []; // Only the cell decides planting (no planting before it takes over)
    const rng = this.rng, pol = this.opts.policy;
    const budget = this.budget * 0.9;
    const running = 60 * (this.waterNeedEstimate() * this.opts.waterPrice + this.aliveTrees() * this.opts.maintPerTree / 365);
    if (budget - running < 2000) return [];
    const reserveWater = this.waterNeedEstimate();
    if (reserveWater > this.opts.waterCap * 0.92) return []; // No expansion before irrigation water is available
    if (pol === 'nn') return this.planZones(w, budget - running);
    const cand = [];
    const NC = 400;
    for (let t = 0; t < NC; t++) {
      const cell = this.plantable[Math.floor(rng() * this.plantable.length)];
      const free = this.capOf(cell) - this.slotsUsed[cell];
      if (free <= 0) continue;
      if (pol === 'random') {
        cand.push({ cell, sp: this.acc(cell).irrigable ? Math.floor(rng() * NSP) : (rng() < 0.5 ? 0 : 1), treat: rng() < 0.5 ? 1 : 0, score: rng(), p: null, free });
      } else if (pol === 'heuristic') {
        // Common practice: date palms and shade trees along roads and neighbourhoods, with no soil test and no treatment
        const k = this.g.cls[cell];
        if (k !== CLS.road && k !== CLS.urban && k !== CLS.green && k !== CLS.beach) continue;
        cand.push({ cell, sp: rng() < 0.6 ? 5 : (rng() < 0.5 ? 2 : 0), treat: 0, score: this.prio[cell] + rng() * 0.2, p: null, free });
      } else {
        let best = null; const all = [];
        const explore = rng() < this.opts.epsilon;
        for (let sp = 0; sp < SPECIES.length; sp++) for (let tr = 0; tr <= 1; tr++) {
          if (!this.acc(cell).irrigable && !(RAINFED.has(SPECIES[sp].key) || SPECIES[sp].rainfedOk)) continue;
          if (SPECIES[sp].banned || !urbanAllowed(SPECIES[sp], this.g.cls[cell])) continue; // Urban whitelist + banned species
          const [p, gr] = this.siteNet.predict(this.siteInput(cell, sp, tr, w.month));
          const value = this.speciesValue(cell, sp) * (0.5 + 0.5 * clamp(gr, 0, 1.5));
          const cost = this.plantCost(cell, sp, tr) + SPECIES[sp].kc * 90; // + estimated water cost for two years
          const score = Math.pow(p, 2) * value / cost;
          const o = { cell, sp, treat: tr, score: explore ? rng() : score, p, free };
          all.push(o);
          if (!best || o.score > best.score) best = o;
        }
        all.sort((a, b) => b.score - a.score);
        if (best) { best.alts = all; cand.push(best); }
      }
    }
    cand.sort((a, b) => b.score - a.score);
    const plan = []; let left = budget - running; const usedCells = new Set();
    const spN = new Array(SPECIES.length).fill(0); let tot = 0;
    for (let c of cand) {
      if (usedCells.has(c.cell)) continue;
      // Biodiversity: no single species exceeds 40% of a cycle (pest resistance and habitat diversity)
      if (c.alts && tot > 30) { const ok = c.alts.find(o => spN[o.sp] < 0.4 * (tot + o.free)); if (!ok) continue; c = ok; }
      if (pol === 'nn' && c.p !== null && c.p < 0.35 && rng() > this.opts.epsilon) continue; // Do not plant where failure is expected
      const unit = this.plantCost(c.cell, c.sp, c.treat);
      const n = Math.min(c.free, Math.floor(left / unit));
      if (n < 1) continue;
      left -= n * unit; usedCells.add(c.cell);
      plan.push(Object.assign({}, c, { n, unit, alts: undefined })); spN[c.sp] += n; tot += n;
      if (plan.length >= 60) break;
    }
    for (const p of plan) this.plant(p, w);
    return plan;
  }

  // The project manager splits the cycle budget across three zones where the mindsets complement each other:
  // the city (street shade) / open areas and wadis / mountains; inside each zone the network chooses the site, species and treatment
  planZones(w, avail) {
    const rng = this.rng, g = this.g;
    if (!this.zones) {
      // 0 road corridors (palm rows) . 1 neighbourhoods and coast . 2 open areas and wadis (Ghaf) . 3 mountains (Samr)
      this.zones = [[], [], [], []];
      for (const i of this.plantable) { const k = g.cls[i]; this.zones[k === CLS.road ? 0 : k === CLS.rock ? 3 : (k === CLS.soil || k === CLS.wadi) ? 2 : 1].push(i); }
    }
    const SHARE = [0.25, 0.25, 0.25, 0.25], NC = [250, 250, 200, 220];
    const PALM = SPECIES.findIndex(x => x.mind === 'palm');
    const plan = []; const usedCells = new Set(); const spN = new Array(SPECIES.length).fill(0); let tot = 0;
    let carry = 0;
    for (let z = 0; z < 4; z++) {
      const list = this.zones[z]; if (!list.length) continue;
      const cand = [];
      for (let t = 0; t < NC[z]; t++) {
        const cell = list[Math.floor(rng() * list.length)];
        const free = this.capOf(cell) - this.slotsUsed[cell];
        if (free <= 0 || usedCells.has(cell)) continue;
        const explore = rng() < this.opts.epsilon; const all = [];
        for (let sp = 0; sp < SPECIES.length; sp++) for (let tr = 0; tr <= 1; tr++) {
          if (z === 0 && sp !== PALM) continue; // Corridors: palm rows whose positions the manager decides
          if (!this.acc(cell).irrigable && !(RAINFED.has(SPECIES[sp].key) || SPECIES[sp].rainfedOk)) continue;
          if (SPECIES[sp].banned || !urbanAllowed(SPECIES[sp], this.g.cls[cell])) continue; // Urban whitelist + banned species // Outside the irrigation network: Ghaf and Samr only (they live on rain after weaning)
          const [p, gr] = this.siteNet.predict(this.siteInput(cell, sp, tr, w.month));
          const value = this.speciesValue(cell, sp) * (0.5 + 0.5 * clamp(gr, 0, 1.5));
          const cost = this.plantCost(cell, sp, tr) + SPECIES[sp].kc * 90;  // + estimated water cost for two years
          all.push({ cell, sp, treat: tr, score: explore ? rng() : Math.pow(p, 2) * value / cost, p, free, zone: z });
        }
        all.sort((a, b) => b.score - a.score);
        cand.push(all);
      }
      cand.sort((a, b) => b[0].score - a[0].score);
      let left = avail * SHARE[z] + carry;
      for (const alts of cand) {
        let c = alts[0];
        if (usedCells.has(c.cell)) continue;
        if (tot > 30 && z !== 0) { c = alts.find(o => spN[o.sp] < 0.4 * (tot + o.free)); if (!c) continue; }
        if (c.p < 0.35 && rng() > this.opts.epsilon) continue;
        const unit = this.plantCost(c.cell, c.sp, c.treat);
        const n = Math.min(c.free, Math.floor(left / unit));
        if (n < 1) continue;
        left -= n * unit; usedCells.add(c.cell);
        plan.push(Object.assign({}, c, { n, unit })); spN[c.sp] += n; tot += n;
        if (plan.length >= 70) break;
      }
      carry = Math.max(0, left) * 0.5; // Part of the unspent amount carries over to the next zone
    }
    plan.sort((a, b) => b.score - a.score);
    for (const p of plan) this.plant(p, w);
    return plan;
  }

  // ===== Cell-driven planting plan (version 2): where, what and when =====
  brainPlan(w) {
    const g = this.g, budget = this.budget;
    const running = 60 * (this.waterNeedEstimate() * this.opts.waterPrice + this.aliveTrees() * this.opts.maintPerTree / 365);
    if (budget - running < 2000) return [];
    const fc = this.fc || { tmax: w.tmax, et0: w.et0, rain: 0 }, pond = (this.rainHist || []).reduce((a, b) => a + b, 0), layout = this.inputLayout || [];
    const methods = this.methods || [], noMeth = methods.map(() => 0), cShock = V2.coastShockOf(this.today || w, false, false);
    // A sample of empty plantable cells (not all 26 thousand cells are checked every cycle)
    const free = this.plantable.filter(c => this.slotsUsed[c] === 0 && this.capOf(c) > 0);
    const cand = []; const K = Math.min(1500, free.length);
    for (let k = 0; k < K; k++) {
      const c = free[Math.floor(this.rng() * free.length)], site = this.siteC(c), acc = this.acc(c);
      const treat = g.rock[c] > 0.45 || g.salin[c] > 8 ? 1 : 0;
      let best = null;
      for (let sp = 0; sp < SPECIES.length; sp++) {
        const S = SPECIES[sp]; if (S.banned || !this.speciesValue(c, sp)) continue;
        if (!acc.irrigable && !(RAINFED.has(S.key) || S.rainfedOk)) continue;
        const spacing = V2.spacingFor(S, acc.irrigable), n = Math.max(1, Math.min(this.capOf(c), Math.floor(2500 / (spacing * spacing))));
        const unit = this.plantCost(c, sp, treat, noMeth), cost = unit * n;   // Species cost without amendments (decided later per site)
        const x = V2.senseV2({ mode: 1, site, S, fc, month: w.month, cf: this.cf[c], costRatio: cost / Math.max(1, budget), access: acc.sense, pond, crisis: this.crisis, coastShock: V2.coastShockOf(this.today || w, false, false), treated: treat }, layout);
        const o = this.brain.activate(x);
        if (!best || o[1] > best.fit) best = { cell: c, sp, fit: o[1], go: o[0], n, unit, cost, treat, spacing };
      }
      if (best && best.go > 0.5) {
        best.site = site; best.acc = acc; best.prio = best.go * best.fit;
        const SP = this.strategy && this.strategy.plant;
        if (SP) { // Evolved spatial strategy: cell priority (<= 0 = skip) and planting density (windbreak)
          const S = SPECIES[best.sp], e0 = SP.errors, out = SP.eval(V2.plantState({ site, S, go: best.go, fit: best.fit, costRatio: best.cost / Math.max(1, budget), month: w.month, cf: this.cf[c], access: acc.sense, rock: g.rock[c] }));
          if (SP.errors > e0) { if (this.onStrategyFault) this.onStrategyFault('plant', SP.lastError); }
          else {
            const ap = applyPlant(best.prio, out);
            if (ap.skip) continue;
            best.prio = ap.prio;
            best.spacing = Math.max(6, Math.min(acc.irrigable ? 16 : 22, best.spacing * ap.spMul));
            best.n = Math.max(1, Math.min(this.capOf(c), Math.floor(2500 / (best.spacing * best.spacing)))); best.cost = best.unit * best.n;
          }
        }
        cand.push(best);
      }
    }
    cand.sort((a, b) => b.prio - a.prio);
    // Spread the month's planting over its cycles: the full monthly instalment is not spent in the first cycle (this cycle's share = cycle days / days left until the next instalment)
    const dt = new Date((w.date || '1980-01-01') + 'T00:00:00Z'), dim = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
    const daysLeft = dim - dt.getUTCDate() + 1, frac = Math.min(1, this.opts.plantEvery / Math.max(1, daysLeft));
    const plan = [], used = new Set(); let left = (budget - running) * frac;
    this.planBudget = { avail: Math.round(budget - running), frac: +frac.toFixed(2), cap: Math.round(left) };
    for (const c of cand) {
      if (used.has(c.cell) || c.cost > left) continue;
      // Amendment/biostimulant decision for each method at this site (output 7)
      const meth = methods.map((m, mi) => {
        const S = SPECIES[c.sp], xm = V2.senseV2({ mode: 1, site: c.site, S, fc, month: w.month, cf: this.cf[c.cell], costRatio: (c.cost + c.n * m.cost) / Math.max(1, budget), access: c.acc.sense, pond, crisis: this.crisis, coastShock: cShock, treated: c.treat, methCand: mi }, layout);
        const o = this.brain.activate(xm), v = o[6 + mi]; return v == null || v > 0.5 ? 1 : 0;   // A decision output for each method
      });
      const unit = this.plantCost(c.cell, c.sp, c.treat, meth), cost = unit * c.n;
      if (cost > left) continue;
      used.add(c.cell); left -= cost; plan.push({ cell: c.cell, sp: c.sp, n: c.n, treat: c.treat, unit, p: c.go, spacing: c.spacing, meth });
    }
    for (const p of plan) this.plant(p, w);
    return plan;
  }

  plant(p, w) {
    const g = this.g, S = SPECIES[p.sp];
    let spacing = p.spacing || null;
    if (!p.spacing && this.brain && this.opts.policy === 'nn' && !this.brainV2) { // The brain decides the spacing at planting
      const t0 = { age: 0, health: 0.85, moist: 0, awc: 0, canopy: 0.6, lastWs: 0, reach: 0, sig: 0, mode: 'normal' };
      const spMax = this.acc(p.cell).irrigable ? SP_MAX : SP_MAX_RAINFED;
      spacing = Math.max(6, Math.min(spMax, decode(this.brain.activate(sense(Object.assign(t0, { access: this.acc(p.cell).sense, meth: (this.methods || []).map(() => 1) }), S, this.fc || { tmax: w.tmax, et0: w.et0, rain: 0 }, g.salin[p.cell], this.inputLayout || (this.methods || []).length)), 40, spMax).spacing));
      const cap = Math.max(1, Math.floor(2500 / (spacing * spacing)));
      if (p.n > cap) p.n = cap;
    }
    const rock = g.rock[p.cell] * (p.treat ? 0.2 : 1) * (1 - S.rockTol * 0.5);
    const b = {
      id: this.nextId++, cell: p.cell, sp: p.sp, n0: p.n, n: p.n, age: 0, health: 0.85, treated: p.treat,
      canopy: 0.6, awc: 0, moist: 0, irr: 20, planted: this.day, pPred: p.p, dmg: { thirst: 0, heat: 0, salt: 0, rock: 0, flood: 0 },
      feat: this.siteInput(p.cell, p.sp, p.treat, w.month), weekState: null, labeled: false, rockEff: rock,
      root: 0.4, mode: 'normal', sig: 0, lastWs: 0, boost: 0, spacing, meth: p.meth || (this.methods || []).map(() => 1),
    };
    b.awc = this.awcOf(b); b.moist = b.awc * 0.8;
    b.methCost = (this.methods || []).reduce((a, m, i) => a + (b.meth[i] ? m.cost : 0), 0) * p.n; this.spent.methods = (this.spent.methods || 0) + b.methCost;
    this.batches.push(b);
    this.slotsUsed[p.cell] += p.n;
    this.planted += p.n;
    const cost = p.n * p.unit;
    this.budget -= cost;
    this.spent.saplings += p.n * (S.cost * (1 - ((this.mods && this.mods.saplingDisc) || 0)) + 25);
    this.spent.treatment += p.treat ? p.n * (40 + 120 * g.rock[p.cell] + (g.salin[p.cell] > 6 ? 60 : 0)) : 0;
    this.spent.infra += cost - p.n * (S.cost * (1 - ((this.mods && this.mods.saplingDisc) || 0)) + 25) - (p.treat ? p.n * (40 + 120 * g.rock[p.cell] + (g.salin[p.cell] > 6 ? 60 : 0)) : 0);
  }

  fxB(b) { if (!b.meth || !b.meth.length || !this.methods) return NOFX; if (!b._fx || b._fxn !== this.methods.length) { b._fx = fxOf(this.methods, b.meth); b._fxn = this.methods.length; } return b._fx; }

  awcOf(b) {
    const S = SPECIES[b.sp];
    const root = Math.min(1, b.age / S.estDays);
    const soil = 1 - 0.85 * b.rockEff;
    return (50 + 550 * root) * soil * (b.treated ? 1.25 : 1) * (1 + this.fxB(b).awc); // Litres available in the root zone
  }

  waterNeedEstimate() { // m3/day according to current irrigation decisions
    let s = 0; for (const b of this.batches) s += b.n * b.irr; return s / 1000;
  }

  // ---------- irrigation (CareNet) ----------
  forecast(day) {
    let t = 0, rh = 0, et = 0, rain = 0; const save = this.rng.state(), heat = Object.assign({}, this.heat);
    for (let k = 0; k < 7; k++) { const w = this.weatherOf(day + k); t += w.tmax; rh += w.rh; et += w.et0; rain += w.rain; }
    this.rng.set(save); this.heat = heat;
    return { tmax: t / 7 + (this.rng() - 0.5), rh: rh / 7, et0: et / 7, rain: rain * (0.6 + this.rng() * 0.8) };
  }

  irrigationCycle() {
    const fc = this.forecast(this.day);
    this.fc = fc;
    const LEVELS = [0, 5, 10, 15, 20, 30, 45, 60];
    const pol = this.opts.policy;
    const choice = [];
    for (const b of this.batches) {
      let lvl;
      if (pol === 'nn' && this.brain && this.brainV2) {
        // The full cell: surface irrigation + deep irrigation + salt leaching + rainwater harvesting
        const S = SPECIES[b.sp], site = this.siteC(b.cell), acc = this.acc(b.cell), need = V2.needOf(S, b.canopy, fc.et0);
        b.access = acc.sense;
        const pond = (this.rainHist || []).reduce((a, x) => a + x, 0);
        const x = V2.senseV2({ mode: 0, site, S, fc, month: this.today ? this.today.month : 0, cf: Math.min(0.85, this.cf[b.cell]), budgetRatio: this.budget / (this.opts.annualBudget / 4), t: b, access: acc.sense, pond, crisis: this.crisis, coastShock: this.today ? V2.coastShockOf(this.today, false, false) : 0, fx: this.fxB(b) }, this.inputLayout || []);
        const a = V2.decodeV2(this.brain.activate(x), need);
        let sL = a.surfL, dL = a.deepL;
        const SI = this.strategy && this.strategy.irr;
        if (SI) { // Evolved irrigation/leaching formula (clipped multipliers; the safety limits after it still apply)
          const e0 = SI.errors, out = SI.eval(V2.irrState({ site, S, t: b, fc, month: this.today ? this.today.month : 0, cf: Math.min(0.85, this.cf[b.cell]), budgetRatio: this.budget / (this.opts.annualBudget / 4), crisis: this.crisis, coastShock: this.today ? V2.coastShockOf(this.today, false, false) : 0, a, need }));
          if (SI.errors > e0) { if (this.onStrategyFault) this.onStrategyFault('irr', SI.lastError); }
          else { const ai = applyIrr(sL, dL, a.leach, out); sL = Math.min(250, ai.sL); dL = Math.min(250, ai.dL); a.leach = ai.leach; }
        }
        if (S.mind === 'palm' && acc.irrigable) sL = Math.max(sL, (b.age < 365 ? 30 : (this.today && this.today.month >= 4 && this.today.month <= 8 ? 45 : 30)) - dL);
        b.irrDeep = dL; b._tot0 = sL + dL; b.leachNow = a.leach; b.harvest = a.harvest; b.night = 1;
        choice.push([b, sL + dL]); continue;
      }
      if (pol === 'nn' && this.brain) {
        // The evolved brain decides by itself: amount, timing and fertilising
        const sal = b.ecLast != null ? b.ecLast : this.g.salin[b.cell] * (b.treated ? 0.45 : 1) + (b.fertSalt || 0);
        b.access = this.acc(b.cell).sense;
        const a = decode(this.brain.activate(sense(b, SPECIES[b.sp], fc, sal, this.inputLayout || (this.methods || []).length)), needOf(SPECIES[b.sp], b.canopy, fc.et0));
        lvl = a.liters; b.night = a.night; b.fert = a.fert;
        if (b.fert) b.fertSalt = (b.fertSalt || 0) + 0.35;
        if (SPECIES[b.sp].mind === 'palm') lvl = Math.max(lvl, b.age < 365 ? 30 : (fc && this.today && this.today.month >= 4 && this.today.month <= 8 ? 45 : 30));
        choice.push([b, lvl]); continue;
      }
      if (pol === 'heuristic') lvl = 40;
      else if (pol === 'random') lvl = LEVELS[1 + Math.floor(this.rng() * (LEVELS.length - 1))];
      else {
        const preds = LEVELS.map(L => { const o = this.careNet.predict(this.careInput(b, fc, L)); return [o[0] / 10, o[1]]; });
        // The smallest amount of water that keeps the tree healthy and water stress low enough for growth
        const wsTarget = b.age < SPECIES[b.sp].estDays ? 0.25 : 0.5;
        let k = LEVELS.findIndex((L, j) => preds[j][0] >= -0.004 && preds[j][1] <= wsTarget);
        if (k < 0) { let bv = -1e9; preds.forEach((p, j) => { const v = p[0] - 0.02 * p[1]; if (v > bv) { bv = v; k = j; } }); }
        if (this.opts.learn && this.rng() < 0.15) k = clamp(k + (this.rng() < 0.5 ? -1 : 1), 0, LEVELS.length - 1);
        lvl = LEVELS[k];
        b.irrPred = null;
      }
      if (pol !== 'heuristic') lvl = this.mindIrrigation(b, lvl); // The tree's own behaviour, not the manager's policy
      choice.push([b, lvl]);
    }
    if (pol === 'nn' && this.brain) {
      let L = 0, n = 0, nt = 0, f = 0;
      for (const [b, l] of choice) { L += l * b.n; n += b.n; nt += (b.night || 0) * b.n; f += (b.fert || 0) * b.n; }
      this.brainWeek = { day: this.day, gen: this.brainGen, lpd: n ? +(L / n).toFixed(1) : 0, night: n ? +(nt / n).toFixed(2) : 0, fert: n ? +(f / n).toFixed(3) : 0, trees: n };
      this.brainLog = this.brainLog || []; this.brainLog.push(this.brainWeek); if (this.brainLog.length > 600) this.brainLog.shift();
      if (n && this.day % 28 === 0 && this.brainV2) { let dp = 0, le = 0, hv = 0; for (const [b] of choice) { dp += (b.irrDeep || 0) * b.n; le += b.leachNow ? b.n : 0; hv += b.harvest ? b.n : 0; }
        this.event('brain', `الخلية (الجيل ${this.brainGen}) تدير الري: متوسط ${this.brainWeek.lpd} لتر/شجرة/يوم، منها ${L ? Math.round(dp / L * 100) : 0}% ري عميق؛ غسيل أملاح لـ${Math.round(le / n * 100)}% من الأشجار، وحصاد أمطار لـ${Math.round(hv / n * 100)}%`); }
      else if (n && this.day % 28 === 0) this.event('brain', `الدماغ المتطوّر (الجيل ${this.brainGen}) يدير الري: متوسط ${this.brainWeek.lpd} لتر/شجرة/يوم، ${Math.round(this.brainWeek.night * 100)}% من الري ليلاً${f ? `، تسميد ${Math.round(this.brainWeek.fert * 100)}% من الأشجار` : '، بلا تسميد'}`);
    }
    // Daily capacity limit for treated irrigation water
    let total = choice.reduce((s, [b, l]) => s + b.n * l, 0) / 1000;
    const cap = this.opts.waterCap * (this.capMul || 1); // A desalination plant failure temporarily reduces supply
    if (total > cap) {
      // Priority to young and most stressed seedlings
      choice.sort((x, y) => (y[0].age < 365) - (x[0].age < 365) || x[0].health - y[0].health);
      let left = cap * 1000;
      for (const c of choice) { const need = c[0].n * c[1]; if (need <= left) left -= need; else { c[1] = Math.max(0, Math.floor(left / c[0].n)); left -= c[0].n * c[1]; } }
    }
    // Outside the irrigation network: seedlings are watered by tanker in limited amounts, and established trees live on rain and groundwater
    for (const c of choice) { const a = this.acc(c[0].cell); if (!a.irrigable) c[1] = c[0].age < TANKER_YEARS * SPECIES[c[0].sp].estDays ? Math.min(c[1], TANKER_MAX_L) : 0; }
    for (const [b, l] of choice) {
      if (this.brainV2 && b._tot0 != null) { const k = b._tot0 > 0 ? l / b._tot0 : 0; b.irrDeep = (b.irrDeep || 0) * k; b.irr = Math.max(0, l - b.irrDeep); } // Surface + deep after the capacity limit
      else b.irr = l;
      b.weekState = this.careInput(b, fc, l); b.h0 = b.health; b.wsSum = 0; b.wsN = 0;
    }
  }

  // Tree mindsets adjust the central irrigation decision with their signals
  mindIrrigation(b, lvl) {
    const S = SPECIES[b.sp], m = this.today ? this.today.month : 0;
    if (S.mind === 'palm') {             // A fixed, regular ration
      const ration = b.age < 365 ? 30 : (m >= 4 && m <= 8 ? 45 : 30);
      return Math.max(lvl, ration);
    }
    if (S.mind === 'samr' && b.age > 150) { // Extreme patience: irrigation is requested only at maximum stress
      return b.request ? Math.max(lvl, 15) : 0;
    }
    if (S.mind === 'ghaf' && b.noNeed) return 0; // Ghaf makes do with deep moisture
    return lvl;
  }

  signal(b, type, on) {
    const prev = b.sig === SIG[type];
    if (on && !prev) { b.sig = SIG[type]; this.sigNew[type] = (this.sigNew[type] || []); this.sigNew[type].push(b); }
    else if (!on && prev) b.sig = 0;
  }

  // ---------- daily step ----------
  // ===== Sudden unexpected events (not in the weather forecast) =====
  startCrisis(type) {
    const T = {
      outage: { ar: 'عطل مفاجئ في محطة التحلية — انخفاض إمداد مياه الري 70%', days: 3 },
      cyclone: { ar: 'إعصار مداري سريع الحركة يضرب الساحل — رياح عاتية وأمطار غزيرة', days: 2 },
      dust: { ar: 'عاصفة غبارية جافة (رياح شرقية ساخنة) — حرارة أعلى ورطوبة أقل وغبار على الأوراق', days: 3 },
      flood: { ar: 'فيضان وادٍ مفاجئ — أمطار جبلية غزيرة بلا إنذار', days: 2 },
      salt: { ar: 'موجة تملح بحري — مد عالٍ ورياح ساحلية ترفع ملوحة مربعات الكورنيش', days: 4 },
    };
    const keys = Object.keys(T); if (!T[type]) type = keys[Math.floor(this.rng() * keys.length)];
    const c = Object.assign({ type, day0: this.day, until: this.day + T[type].days }, T[type]);
    c.mag = 0.8 + this.rng() * 0.4;
    this.crisis = c;
    if (type === 'outage') this.capMul = 0.3;
    if (type === 'salt' || type === 'cyclone') for (const b of this.batches) { const d = this.g.distCoast[b.cell]; if (d < 1500) b.crisisSalt = (b.crisisSalt || 0) + (type === 'salt' ? 5 : 2.5) * c.mag * Math.exp(-d / 350) * (1 - 0.4 * V2.windbreak(this.cf[b.cell], this.siteC(b.cell))); }
    this.event('crisis', `حدث مفاجئ: ${c.ar} (${c.days} أيام). لم يظهر في توقعات الطقس — اختبار لرد فعل الدماغ الفوري`);
    this.irrigationCycle(); // The brain re-decides immediately with its current senses
    return c;
  }
  crisisWeather(w) {
    const c = this.crisis; if (!c) return w;
    if (this.day >= c.until) {
      this.event('crisis', `انتهى الحدث المفاجئ «${c.ar.split(' — ')[0]}» — عادت الظروف لطبيعتها`);
      this.crisis = null; this.capMul = 1; this.irrigationCycle(); return w;
    }
    const k = this.day - c.day0, m = c.mag;
    if (c.type === 'cyclone') return Object.assign({}, w, { rain: k === 0 ? 110 * m : 35 * m, wind: 120 * m, rh: 90, tmax: w.tmax - 4, et0: w.et0 * 0.4, rs: w.rs * 0.3, wdir: 90 });
    if (c.type === 'flood') return Object.assign({}, w, { rain: k === 0 ? 95 * m : 10, rh: 85, et0: w.et0 * 0.6 });
    if (c.type === 'dust') return Object.assign({}, w, { tmax: w.tmax + 5 * m, rh: Math.max(5, w.rh - 30), et0: w.et0 * 1.6 * m, wdir: 270, wind: 55 * m, rain: 0 });
    if (c.type === 'salt') return Object.assign({}, w, { wdir: 90, wind: 15 });
    return w;
  }

  step() {
    if (this.crisis && this.day > this.crisis.day0) this.irrigationCycle(); // During a crisis: a daily irrigation decision instead of weekly
    const w = this.crisisWeather(this.weatherOf(this.day));
    if (w.real && w.rain >= 25 && this.opts.logEvents) this.event('weather', `يوم تاريخي حقيقي في موقع Rimth: ${w.date} — هطل ${w.rain.toFixed(1)} مم (سجل ERA5). الأودية تجري والتربة تُغسل من الأملاح`);
    this.today = w;
    const firstOfMonth = w.date.endsWith('-01');
    if (firstOfMonth) {
      // 15% of the monthly allocation is saved in the infrastructure project fund; the rest goes to planting and operations
      const share = this.opts.fundShare == null ? 0.15 : this.opts.fundShare;
      this.budget += this.opts.annualBudget / 12 * (1 - share);
      this.fund = (this.fund || 0) + this.opts.annualBudget / 12 * share;
      const upkeep = (this.built || []).reduce((a, p) => a + (p.upkeep || 0), 0) / 12;
      if (upkeep) { this.budget -= upkeep; this.spent.projects = (this.spent.projects || 0) + upkeep; }
      let mt = 0; for (const b of this.batches) mt += b.n * this.acc(b.cell).maintMul; // Maintenance costs more on rough sites
      const maint = mt * this.opts.maintPerTree / 12;
      this.budget -= maint; this.spent.maint += maint;
    }
    if (this.day % 7 === 0) this.updateMicroclimate(w);
    else if (!this.micro) this.updateMicroclimate(w);
    if (this.day % 7 === 0) { this.finishWeek(); this.irrigationCycle(); }
    let plan = [];
    if (this.day % this.opts.plantEvery === 0) { plan = this.planCycle(w); this.lastPlan = plan; if (plan.length) this.logPlan(plan, w); }

    const g = this.g; let water = 0, tanker = 0;
    const deadBatches = [];
    this.sigNew = {};
    this.dryDays = w.rain > 2 ? 0 : (this.dryDays || 0) + 1;
    this.rainHist = (this.rainHist || [0, 0, 0]).slice(-2).concat([w.rain]); const pondMM = this.rainHist.reduce((a, x) => a + x, 0);
    this.soilSaved = this.soilSaved || 0;
    for (const b of this.batches) {
      const S = SPECIES[b.sp], c = b.cell, k = g.cls[c];
      b.age++;
      if (b.age % 30 === 0) b.awc = this.awcOf(b);
      const young = b.age < S.estDays;
      const est = Math.min(1, b.age / S.estDays);
      const mind = S.mind;
      if (b.root == null) { b.root = 0.4 + S.rootRate * b.age / 365 * 0.7; b.mode = 'normal'; b.sig = 0; b.lastWs = 0; b.boost = 0; }
      // Ghaf: self-saving mode when rain stops; reduces transpiration without dying
      if (mind === 'ghaf') {
        if (b.mode !== 'saving' && b.age > 90 && this.dryDays > 20 && b.lastWs > 0.25) b.mode = 'saving';
        else if (b.mode === 'saving' && (b.lastWs < 0.08 || w.rain > 5)) b.mode = 'normal';
      }
      b.dormant = S.mind !== 'ghaf' && S.drought >= 0.85 && !young && this.dryDays > 20 && (b.lastWs > 0.4 || (b.dormant && b.lastWs > 0.1));
      const saving = b.mode === 'saving' || b.dormant;
      const fx = this.fxB(b);
      // Actual heat the seedling experiences: cell air plus radiation from surrounding surfaces
      const tEff = w.tmax + (this.Ta[c] - this.microTmax) + 0.22 * (this.LST[c] - this.Ta[c]);
      // Water demand (L/tree/day)
      const shock = b.age < 60 ? 1.6 : 1;          // Transplant shock in the first two months
      // Raw transpiration demand (soil surface evaporation is computed separately)
      const wb = V2.windbreak(this.cf[c], this.siteC(c)), cr = this.crisis;
      const dustF = cr && cr.type === 'dust' ? 1 - 0.5 * wb * (1 - 1 / (1.6 * cr.mag)) : 1;   // A windbreak softens dust-storm desiccation
      const demand0 = dustF * w.et0 * S.kc * (1 + 0.6 * b.canopy) * shock * (saving ? 0.55 : 1) * (1 + 0.02 * Math.max(0, this.LST[c] - w.tmax));
      const M = this.mods || BASE_MODS;
      // Rain catchment basin around the tree (L/mm); wadi runoff comes from the flow physics
      const harvestL = 3 + (k === CLS.urban || k === CLS.road ? M.urbanH : 0) + (g.slope[c] > 8 ? 2 : 0) + (b.treated && g.rock[c] > 0.4 ? 4 : 0) + (k === CLS.rock ? 6 * S.rockTol : 0);
      const dose = b.irr + (b.boost > 0 ? 15 : 0);           // Extra pumping in response to a palm alert
      if (b.boost > 0) b.boost--;
      const deepL = b.irrDeep || 0, leachL = b.leachNow ? 0.35 * ((b.capS || 120) + (b.capD || 480)) : 0; b.leachNow = false;
      water += (dose + deepL + leachL) * b.n; if (!this.acc(c).irrigable) tanker += (dose + deepL + leachL) * b.n;
      // Root strategy: extend vertically in search of deep water (Ghaf speeds the search the thirstier it is)
      b.root = Math.min(S.rootMax, b.root + S.rootRate * (1 + fx.root) / 365 * b.health * (mind === 'ghaf' ? 1 + b.lastWs : 1 - 0.5 * b.lastWs));
      if (b.fertSalt) b.fertSalt = Math.max(0, b.fertSalt * (1 - 0.004 - 0.0004 * dose));
      b.share = b.spacing ? b.spacing * b.spacing : 2500 / Math.max(1, b.n0);
      const site = this.siteC(c), seaWind = w.wdir >= 20 && w.wdir <= 160 ? 1 : 0;
      const pondL = b.harvest && pondMM > 3 ? pondMM * 4 * Math.min(b.share || 100, 3 + 0.5 * b.canopy) / 7 : 0;
      const ph = treeDay(b, S, site, { deepL, leachL, pondL, dose, eff: Math.min(0.97, (b.night == null ? 0.9 : irrEff(b.night)) + M.eff), harvestL, rainMM: w.rain, runonMul: M.wadiH, et0: w.et0, demand0, saving, young, est,
        comp: 1, fx, extraSalt: (b.fertSalt || 0) + (b.crisisSalt || 0), seaWind, cf: Math.min(0.85, this.cf[c]), wb });
      const reach = b.reach, ws = ph.ws; b.ecLast = ph.ecEff; b.runon = ph.runonMM;
      if (!young && ws > 0.4) b.canopy = Math.max(0.6, b.canopy * (1 - 0.006 * ws * S.drought)); // Leaf drop under thirst
      b.wsSum = (b.wsSum || 0) + ws; b.wsN = (b.wsN || 0) + 1; b.lastWs = ws;
      // Mindset signals to the central system
      if (mind === 'palm') { const al = ws > 0.3; this.signal(b, 'alert', al); if (al) b.boost = 3; }
      else if (mind === 'samr') {
        b.request = b.age > 150 && (b.health < 0.6 || ws > 0.7); this.signal(b, 'request', b.request);
        if (!b.request && w.rain > 5 && g.slope[c] > 10) { // Anchoring between cracks prevents soil erosion
          const saved = w.rain * 0.004 * (g.slope[c] / 10) * b.n * Math.min(1, 0.3 + b.root / 5);
          this.soilSaved += saved; this.signal(b, 'anchor', true);
        } else if (b.sig === SIG.anchor) b.sig = 0;
      } else if (mind === 'ghaf') {
        b.noNeed = !young && reach > 0.8 && ws < 0.05;
        if (saving) this.signal(b, 'saving', true); else this.signal(b, 'noneed', b.noNeed && b.irr > 0 || (b.noNeed && b.sig === SIG.noneed));
        if (!saving && b.sig === SIG.saving) b.sig = 0;
      }
      // Damage
      const dThirst = 0.07 * ws * ws * (1.25 - S.drought) * (young ? 1.4 * (1 - fx.est) : 0.6) * (saving ? 0.4 : 1);
      const shade = Math.min(0.6, this.cf[c]);
      const dHeat = 0.02 * Math.max(0, tEff - S.heatTol + (b.age < 60 ? 3 : 0)) * (1 - shade) * (young ? 1 : 0.3) * (1 + ws) * (1 - fx.heat);
      const dSalt = ph.dSalt;
      const dRock = young ? 0.012 * Math.max(0, b.rockEff * (1 - S.rockTol) - 0.18) : 0;
      let flood = 0;
      if (w.rain > 30 && k === CLS.wadi && g.acc[c] > 2.8) flood = clamp((g.acc[c] - 2.6) / 2.5, 0, 1) * (1 - S.floodTol) * (young ? 0.6 : 0.15) * (w.rain / 60);
      const dBurn = b.fert && ws > 0.5 ? 0.01 * ws : 0;
      const dmg = dThirst + dHeat + dSalt + dRock + dBurn + ph.dLog;
      b.dmg.thirst += dThirst; b.dmg.heat += dHeat; b.dmg.salt += dSalt; b.dmg.rock += dRock; b.dmg.flood += flood * 3;
      b.health = clamp(b.health - dmg + (dmg < 0.002 && ws < 0.25 ? 0.012 * (1 - b.health) : 0), 0, 1);
      // Mortality
      // Cyclone winds: uprooting weak, unanchored seedlings near the coast
      if (b.crisisSalt) b.crisisSalt = Math.max(0, b.crisisSalt * (1 - 0.004 - 0.004 * dose / 10 - (w.rain > 10 ? 0.15 : 0)) - (ph.leach > 0 ? 0.1 : 0));
      const gust = this.crisis && this.crisis.type === 'cyclone' ? Math.exp(-g.distCoast[c] / 2500) * this.crisis.mag : 0;
      const uproot = gust * (young ? 0.12 : 0.02) * (1 - Math.min(0.8, b.root / 4)) * (1 - fx.est) * (1 - 0.6 * wb);
      let pDie = uproot + 0.00006 + (b.health < 0.5 ? 0.03 * (0.5 - b.health) : 0) + flood;
      if (b.health <= 0.03) pDie = 1;
      const expected = b.n * pDie;
      let deaths = Math.floor(expected); if (this.rng() < expected - deaths) deaths++;
      deaths = Math.min(b.n, deaths);
      if (deaths) {
        b.n -= deaths; this.died += deaths; this.slotsUsed[c] -= deaths;
        const cause = this.causeOf(b);
        this.deathsByCause[cause] += deaths;
        this.failMemory[c] += deaths;
      }
      // Growth (logistic canopy curve)
      const kGrow = 2 * Math.log(S.maxCanopy / 0.6) / (S.growthYears * 365) * (this.crisis && this.crisis.type === 'dust' ? 0.5 : 1); // Leaf dust slows photosynthesis
      b.canopy += kGrow * b.canopy * (1 - b.canopy / S.maxCanopy) * b.health * (1 - ws) * (saving ? 0.3 : 1) * (b.fert ? 1.35 : 1) * (1 + fx.growth);
      // Label SiteNet training data at one year of age or on total failure
      if (!b.labeled && (b.age === 365 || b.n === 0)) {
        b.labeled = true;
        const surv = b.n / b.n0, gr = b.canopy / (S.maxCanopy * 0.35);
        this.siteBuf.push({ x: b.feat, y: [surv, Math.min(1.5, gr)], m: [1, b.n > 0 ? 1 : 0] });
        if (this.siteBuf.length > 9000) this.siteBuf.splice(0, this.siteBuf.length - 9000);
        if (surv < 0.5 && this.opts.policy === 'nn') this.lessons.push(b);
      }
      if (b.n === 0) deadBatches.push(b);
    }
    if (deadBatches.length) this.batches = this.batches.filter(b => b.n > 0);
    this.logSignals();
    const m3 = water / 1000;
    this.waterUsedTotal += m3;
    const tm3 = tanker / 1000; this.tankerToday = tm3;
    const wc = m3 * this.opts.waterPrice + tm3 * this.opts.waterPrice * (TANKER_MUL - 1); // Tanker water x5
    this.budget -= wc; this.spent.water += wc;
    this.todayWater = m3;
    if (this.day % 7 === 6 && this.opts.learn) this.learn();
    this.record(w, m3);
    this.day++;
    return { w, plan };
  }

  logSignals() {
    if (!this.opts.logEvents) return;
    const T = {
      alert: (n, pl) => `${n} نخلة في ${pl} أطلقت تنبيه عطش ← النظام رفع الضخ +15 لتر/يوم لمدة 3 أيام`,
      saving: (n, pl) => `${n} شجرة غاف في ${pl} دخلت وضع التوفير الذاتي بعد ${this.dryDays} يوماً بلا مطر — نتح أقل ونمو أبطأ دون نفوق`,
      noneed: (n, pl) => `${n} شجرة غاف في ${pl} أبلغت: «لا أحتاج ماء — أكتفي بالرطوبة العميقة» ← أُوقف ريّها`,
      request: (n, pl) => `${n} شجرة سمر في ${pl} طلبت الري لأول مرة عند حدّ الإجهاد الأقصى ← مُنحت 15 لتر/يوم`,
      anchor: (n, pl) => `${n} شجرة سمر في ${pl} ثبّتت التربة بين الشقوق أثناء المطر ومنعت انجرافها`,
    };
    this.sigFeed = this.sigFeed || [];
    for (const [type, list] of Object.entries(this.sigNew)) {
      if (!list.length) continue;
      const byPlace = {};
      for (const b of list) { const pl = this.placeOf(b.cell); (byPlace[pl] = byPlace[pl] || { n: 0, cell: b.cell }).n += b.n; }
      for (const [pl, o] of Object.entries(byPlace)) {
        this.sigFeed.push({ day: this.day, date: this.today.date, type, text: T[type](o.n, pl), cell: o.cell });
      }
    }
    if (this.sigFeed.length > 300) this.sigFeed.splice(0, this.sigFeed.length - 300);
  }

  mindStats() {
    const o = { palmAlert: 0, ghafSaving: 0, ghafNoNeed: 0, samrRequest: 0, samrAnchor: 0, palm: 0, ghaf: 0, samr: 0, rootGhaf: 0 };
    let rg = 0;
    for (const b of this.batches) {
      const m = SPECIES[b.sp].mind; if (!m) continue;
      o[m] += b.n;
      if (b.sig === SIG.alert) o.palmAlert += b.n;
      if (b.sig === SIG.saving) o.ghafSaving += b.n;
      if (b.sig === SIG.noneed) o.ghafNoNeed += b.n;
      if (b.sig === SIG.request) o.samrRequest += b.n;
      if (b.sig === SIG.anchor) o.samrAnchor += b.n;
      if (m === 'ghaf') { o.rootGhaf += b.root * b.n; rg += b.n; }
    }
    o.rootGhaf = rg ? +(o.rootGhaf / rg).toFixed(2) : 0;
    o.soilSaved = +(this.soilSaved || 0).toFixed(1);
    return o;
  }

  get lessons() { if (!this._lessons) this._lessons = []; return this._lessons; }

  causeOf(b) {
    const d = b.dmg; let best = 'thirst', v = -1;
    for (const k of ['thirst', 'heat', 'salt', 'rock', 'flood']) if (d[k] > v) { v = d[k]; best = k; }
    return v < 0.01 ? 'age' : best;
  }

  finishWeek() {
    for (const b of this.batches) {
      if (b.weekState) {
        this.careBuf.push({ x: b.weekState, y: [(b.health - b.h0) * 10, b.wsN ? b.wsSum / b.wsN : 0] });
        b.weekState = null;
      }
    }
    if (this.careBuf.length > 15000) this.careBuf.splice(0, this.careBuf.length - 15000);
  }

  learn() {
    const rng = this.rng;
    const sample = (buf, n) => { const o = []; for (let i = 0; i < n && buf.length; i++) o.push(buf[Math.floor(rng() * buf.length)]); return o; };
    let ls = null, lc = null;
    if (this.siteBuf.length >= 40) {
      ls = 0;
      for (let k = 0; k < 6; k++) { const s = sample(this.siteBuf, 64); ls += this.siteNet.trainBatch(s.map(o => o.x), s.map(o => o.y), 1.5e-3, s.map(o => o.m)) / 6; }
    }
    if (this.careBuf.length >= 100) {
      lc = 0;
      for (let k = 0; k < 6; k++) { const s = sample(this.careBuf, 128); lc += this.careNet.trainBatch(s.map(o => o.x), s.map(o => o.y), 1e-3) / 6; }
    }
    this.lossHist.push({ day: this.day, site: ls, care: lc });
    if (this.lossHist.length > 2000) this.lossHist.shift();
    // Lessons from failures: comparing the prediction before and after learning
    while (this.lessons.length) {
      const b = this.lessons.shift();
      const after = this.siteNet.predict(b.feat)[0];
      this.event('lesson', `${SPECIES[b.sp].ar} في ${this.placeOf(b.cell)} (${CLS_AR[this.g.cls[b.cell]]}): بقي ${b.n}/${b.n0} بعد ${b.age} يوماً — السبب الرئيسي: ${CAUSE_AR[this.causeOf(b)]}. توقّع الشبكة عند الزرع ${pct(b.pPred)} ← بعد التعلّم ${pct(after)}`, b.cell);
    }
  }

  aliveTrees() { let s = 0; for (const b of this.batches) s += b.n; return s; }

  placeOf(cell) {
    const g = this.g, r = Math.floor(cell / g.cols), c = cell % g.cols;
    const lat = g.lat1 - (r + 0.5) * g.dlat, lon = g.lon0 + (c + 0.5) * g.dlon;
    let best = null, bd = 1e9;
    for (const [la, lo, n] of PLACES) { const d = (la - lat) ** 2 + ((lo - lon) * 0.9) ** 2; if (d < bd) { bd = d; best = n; } }
    return best;
  }

  event(type, text, cell) {
    if (!this.opts.logEvents) return;
    this.events.push({ day: this.day, date: this.today ? this.today.date : '', type, text, cell });
    if (this.events.length > 400) this.events.shift();
  }

  logPlan(plan, w) {
    if (!this.opts.logEvents) return;
    const n = plan.reduce((s, p) => s + p.n, 0);
    const bySp = {}; plan.forEach(p => { bySp[SPECIES[p.sp].ar] = (bySp[SPECIES[p.sp].ar] || 0) + p.n; });
    const tr = plan.filter(p => p.treat).reduce((s, p) => s + p.n, 0);
    const top = plan[0];
    this.event('plant', `قرار زراعة: ${n} شتلة (${Object.entries(bySp).map(([k, v]) => k + ' ' + v).join('، ')})${tr ? ` — منها ${tr} بعد معالجة تحتية للتربة` : ''}. أعلى أولوية: ${SPECIES[top.sp].ar} في ${this.placeOf(top.cell)} (${CLS_AR[this.g.cls[top.cell]]}) بتوقّع بقاء ${pct(top.p)}`, top.cell);
  }

  record(w, m3) {
    const alive = this.aliveTrees();
    let canopy = 0; for (const b of this.batches) canopy += b.n * b.canopy;
    let est = 0, young = 0, hsum = 0;
    for (const b of this.batches) { if (b.age >= SPECIES[b.sp].estDays) est += b.n; else young += b.n; hsum += b.health * b.n; }
    const m = this.micro;
    const urbanArea = this.urbanCells.length * 2500;
    let urbanCanopy = 0; for (const i of this.urbanCells) urbanCanopy += Math.min(2500 * 0.85, this.canopy[i]);
    const h = {
      d: this.day, date: w.date, tmax: +w.tmax.toFixed(1), rh: Math.round(w.rh), rain: +w.rain.toFixed(1), hw: w.heatwave ? 1 : 0,
      alive, planted: this.planted, died: this.died, est, young, health: alive ? +(hsum / alive).toFixed(3) : 0,
      canopyHa: +(canopy / 1e4).toFixed(3), urbanCanopyPct: +(100 * urbanCanopy / urbanArea).toFixed(3),
      dLST: m ? +(m.lst0 - m.lst).toFixed(3) : 0, dTa: m ? +(m.ta0 - m.ta).toFixed(3) : 0, lst: m ? +m.lst.toFixed(2) : 0,
      water: +m3.toFixed(1), budget: Math.round(this.budget), spent: Math.round(Object.values(this.spent).reduce((a, b) => a + b, 0)),
      surv: this.planted ? +(alive / this.planted).toFixed(4) : 0,
    };
    const ms = this.mindStats();
    h.palmAlert = ms.palmAlert; h.ghafSaving = ms.ghafSaving; h.ghafNoNeed = ms.ghafNoNeed; h.samrReq = ms.samrRequest; h.soil = ms.soilSaved; h.root = ms.rootGhaf;
    this.history.push(h);
    return h;
  }
}

const CAUSE_AR = { thirst: 'العطش', heat: 'الإجهاد الحراري', salt: 'ملوحة التربة', rock: 'صلابة التربة الصخرية', flood: 'جرف السيول', age: 'أسباب طبيعية' };
const pct = p => p == null ? '—' : Math.round(p * 100) + '%';

module.exports = { World, CLS, CLS_AR, CAPACITY, CAUSE_AR, SPECIES, SIG, mulberry32 };
