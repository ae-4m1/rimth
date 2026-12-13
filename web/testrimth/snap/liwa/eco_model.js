'use strict';
// Isolated environmental model for the research, innovation and development cells, fully separate from the production Liwa simulation (env.js)
// v2 physics (2026-12-05): 60-month trajectory with multiplicative water-loss reduction (floor 35%), field-capacity cap,
// first-summer seedling bottleneck, decaying amendments vs root maturation, salinity accumulation with logistic mortality,
// and pH/biochar-modulated bioavailable Ni/Cr with a strict Ca:Mg >= 0.35 floor.
// Isolated environmental model shared by the research / innovation / evolution cells. It is NOT used by the
// production Liwa twin. Mechanism effects and synergy rules below are literature-informed priors (not fitted
// field data); quantitative effects extracted from papers modulate them after a 50% lab→field transfer discount.
// Cell 3 (evolution_cell.js) may only change the generated block in state/eco_evolve.js between @EVOLVE markers.
const fs = require('fs'), path = require('path');
const STATE = process.env.CELLS_STATE || path.join(__dirname, 'state');
const EVOLVE_FILE = path.join(STATE, 'eco_evolve.js');

// -- Reusable scientific mechanisms (extracted from abstracts) --
// eff: water (reduced irrigation need) . nutr (nutrient sufficiency) . dune (reduced sand movement) . surv (direct survival gain) . saltTol (higher salt tolerance)
const MECH = {
  silicate_weathering: { domain: 'geology', dar: 'جيولوجيا', ar: 'تجوية مسحوق الصخور السيليكاتية', agent: 'mineral', target: 'نقص المغذيات وضعف بنية التربة', re: /rock (?:dust|powder|flour)|basalt(?:ic)? (?:dust|powder|fines|amendment)|olivine|peridotite|gabbro|enhanced (?:rock )?weathering|remineraliz/i, eff: { nutr: 0.25, water: 0.03 }, mineral: true },
  biocrust: { domain: 'microbiology', dar: 'أحياء دقيقة', ar: 'قشرة حيوية من البكتيريا الزرقاء', agent: 'biological', target: 'تثبيت الرمال المتحركة', re: /cyanobacteri|biocrust|biological soil crust/i, eff: { dune: 0.35, water: 0.04, nutr: 0.06 } },
  pgpr: { domain: 'microbiology', dar: 'أحياء دقيقة', ar: 'بكتيريا محفّزة لنمو النبات', agent: 'biological', target: 'إجهاد الجفاف والملوحة', re: /plant[- ]growth[- ]promoting|\bPGPR\b|Bacillus|Azospirillum|Pseudomonas/i, eff: { surv: 0.05, saltTol: 0.15 } },
  amf: { domain: 'microbiology', dar: 'أحياء دقيقة', ar: 'فطريات جذرية (مايكورايزا)', agent: 'biological', target: 'امتصاص الماء والفوسفور', re: /mycorrhiz|\bAMF\b|Glomus|Rhizophagus/i, eff: { water: 0.07, nutr: 0.1, surv: 0.03 } },
  biochar: { domain: 'organic', dar: 'مخلفات عضوية', ar: 'فحم حيوي', agent: 'organic', target: 'ضعف احتفاظ الرمل بالماء', re: /biochar/i, eff: { water: 0.12, nutr: 0.05 }, sorbsMetal: true },
  compost: { domain: 'organic', dar: 'مخلفات عضوية', ar: 'سماد عضوي (كمبوست)', agent: 'organic', target: 'فقر التربة بالمادة العضوية', re: /\bcompost|manure|organic amendment/i, eff: { water: 0.05, nutr: 0.15 }, saltAdd: 0.08 },
  hydrogel: { domain: 'materials', dar: 'مواد', ar: 'هيدروجل ماص للماء', agent: 'material', target: 'ضعف احتفاظ الرمل بالماء', re: /hydrogel|superabsorbent/i, eff: { water: 0.15 }, saltSensitive: true },
  mulch: { domain: 'organic', dar: 'مخلفات عضوية', ar: 'غطاء سطحي (ملش)', agent: 'organic', target: 'التبخر من سطح التربة', re: /\bmulch/i, eff: { water: 0.08, dune: 0.08 } },
  dew: { domain: 'atmospheric', dar: 'غلاف جوي', ar: 'حصاد الندى والرطوبة الليلية', agent: 'atmospheric', target: 'شح مياه الري', re: /\bdew\b|fog (?:water|harvest|collect)|non[- ]rainfall water|atmospheric water/i, eff: { water: 0.06 }, humid: true },
  straw_checker: { domain: 'physical', dar: 'هندسة فيزيائية', ar: 'مربعات القش ومصدّات الرمال', agent: 'physical', target: 'زحف الكثبان', re: /straw (?:checkerboard|grid|barrier)|sand (?:barrier|fence)|windbreak/i, eff: { dune: 0.45 } },
  sdi: { domain: 'hydrology', dar: 'هيدرولوجيا', ar: 'ري تحت سطحي', agent: 'physical', target: 'فاقد التبخر في الري', re: /subsurface drip|subsurface irrigation/i, eff: { water: 0.18 }, sabkhaBad: true },
  water_harvest: { domain: 'hydrology', dar: 'هيدرولوجيا', ar: 'حصاد مياه السيول (سدود صغيرة)', agent: 'physical', target: 'ضياع مياه الأمطار والسيول', re: /check[- ]dams?|spate irrigation|water harvesting|micro-?catchment/i, eff: { water: 0.1 }, runoffOnly: true },
  nurse_plant: { domain: 'ecology', dar: 'بيئة نباتية', ar: 'نباتات حاضنة تحمي الشتلات', agent: 'biological', target: 'نفوق الشتلات في سنتها الأولى', re: /nurse plant|facilitation|nurse shrub/i, eff: { surv: 0.07 } },
};
// Reference synergy/conflict rules (with their reason)
const SYNERGY = [
  { a: 'biochar', b: ['pgpr', 'amf', 'biocrust'], k: 'micro', mul: 1.3, ar: 'الفحم الحيوي حامل مسامي يرفع بقاء اللقاح الميكروبي' },
  { a: 'silicate_weathering', b: ['pgpr', 'biocrust', 'amf'], k: 'nutr', mul: 1.35, ar: 'الكائنات الدقيقة تسرّع تجوية الصخر وتحرير المغنيسيوم والبوتاسيوم' },
  { a: 'biochar', b: ['silicate_weathering'], k: 'ni', mul: 0.6, ar: 'الفحم الحيوي يدمص النيكل فيخفض ما يتاح منه للنبات' },
  { a: 'dew', b: ['mulch', 'biochar'], k: 'water', mul: 1.2, ar: 'الغطاء والفحم يحتفظان بماء الندى بدل تبخره صباحًا' },
  { a: 'biocrust', b: ['straw_checker'], k: 'dune', mul: 1.25, ar: 'المربعات تحمي القشرة الحيوية حتى تتكوّن' },
  { a: 'compost', b: ['silicate_weathering'], k: 'nutr', mul: 1.15, ar: 'الأحماض العضوية تسرّع ذوبان المعادن' },
];
// -- Evolved block (generated in state/eco_evolve.js and modified only by the development cell) --
function loadEvolved() {
  try { delete require.cache[require.resolve(EVOLVE_FILE)]; const m = require(EVOLVE_FILE); return m && m.EVOLVED ? m.EVOLVED : { v: 0, packages: {} }; } catch { return { v: 0, packages: {} }; }
}

const clamp = (x, a, b) => Math.max(a, Math.min(b, x)), r1 = x => Math.round(x * 10) / 10;
const NI_SAFE = 75, RATE_T_HA = 10, SOIL_T_HA = 2600; // Total nickel limit mg/kg, application rate t/ha, 20 cm soil mass
const CAMG_FLOOR = 0.35, NI_BIO_MAX = 8, CR_BIO_MAX = 1.5; // Hard limits: Ca:Mg, bioavailable nickel and chromium (DTPA extract) mg/kg

// -- Soil physics per terrain (approximate reference values) --
// fc: root-zone field capacity mm . loss0: base irrigation loss (evaporation + deep percolation) . ecw: irrigation water salinity dS/m
// cap: capillary rise of salts from shallow saline groundwater . ph . cr: total chromium mg/kg
const SOIL = {
  sand:   { ar: 'رمل',             fc: 55,  loss0: 0.45, ecw: 2.5,   cap: 0,   ph: 8.4, cr: 15 },
  gravel: { ar: 'حصى',             fc: 75,  loss0: 0.40, ecw: 2.5,   cap: 0,   ph: 8.2, cr: 60 },
  sabkha: { ar: 'سبخة طميية',      fc: 110, loss0: 0.40, ecw: 4,   cap: 1,   ph: 8.6, cr: 15 },
  gabbro: { ar: 'طين غابرو صخري',  fc: 120, loss0: 0.35, ecw: 1.2, cap: 0,   ph: 7.8, cr: 350 },
  wadi:   { ar: 'حصى وادٍ',         fc: 80,  loss0: 0.40, ecw: 1.2, cap: 0,   ph: 7.9, cr: 250 },
};
function soilOf(t) {
  const id = t.id || '';
  if (/sabkha/.test(id)) return SOIL.sabkha; if (/kf_gabbro|peridot/.test(id)) return SOIL.gabbro; if (/kf_wadi/.test(id)) return SOIL.wadi;
  if (/inter|gravel/.test(id) || t.rock > 0.5) return t.region === 'خورفكان' ? SOIL.gabbro : SOIL.gravel; return SOIL.sand;
}
const ROCK_CR = { kf_gabbro_fines: 300, kf_peridotite_fines: 2500 };
// Shade and protection for the seedling in its first summer (nurse plant, windbreaks, cover, deep moisture)
const BUFFER = { nurse_plant: 0.6, sdi: 0.35, hydrogel: 0.25, straw_checker: 0.15, mulch: 0.15, biochar: 0.1 };
const PH_SHIFT = { biochar: 0.3, silicate_weathering: 0.2, compost: -0.2 };
const DECAY = { hydrogel: 'gel', mulch: 'mulch' }; // Hydrogel loses ~15%/year and organic mulch ~25%/year

// -- Monthly track constants (60 months), sent unchanged to the GPU worker so the equation stays identical --
const PHYS = {
  v: 2, months: 60,
  dem: [30, 38, 55, 70, 90, 100, 105, 100, 85, 65, 45, 32],          // Monthly plant demand mm (January..December)
  rainFrac: [0.2, 0.2, 0.2, 0.08, 0.02, 0, 0, 0.01, 0, 0.02, 0.07, 0.2],
  summer: [0, 0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 0],                     // June-September
  irr: [0.9, 0.8, 0.7, 0.65, 0.6],                                     // Establishment irrigation declines yearly (net fraction of demand)
  heatDem: 0.35, droughtDem: 0.5, gwMax: 0.7, gwReach: 8, rootYears: 4,
  lossFloor: 0.35, gelDecay: 0.85, mulchDecay: 0.75, percShare: 0.6, leachKeep: 0.85, capSalt: 1.2,
  hBg: 0.0015, hW: 0.12, hWTol: 0.6, hW1: 1.4, hSeed: 0.07, hSeedHeat: 0.6, hSalt: 0.15, hSaltW: 0.05,
  hBur: 0.025, hBur2: 1.5, hRock: 0.004, hCm: 0.01, hNi: 0.02, hCr: 0.02, hNut: 0.003, survMul: 2.5, survMax: 0.6,
  niTolFrac: 0.03, crBioMax: CR_BIO_MAX, det: { hw: 0.3, outage: 0.03 },
};
// Row vectors (same order as in pc_gpu_worker.py):
// S = [root, drought, salt, burial, rock, caMg, ni] · T = [gwd, rain, ec0, drift, rock, fc, loss0, ecw, cap]
// M = [Rperm, Rgel, Rmulch, nutr, dune, survD, saltTol, saltAdd, buffer, caMg, niBio, crBio]
const Svec = p => [p.root, p.drought, p.salt, p.burial, p.rock, p.caMg, p.ni];
const Tvec = (t, so) => [t.gwd, t.rain, t.ec, t.drift, t.rock, so.fc, so.loss0, so.ecw, so.cap];
const niFrac = ph => 0.01 + 0.25 / (1 + Math.pow(10, ph - 6.3)), crFrac = ph => 0.001 + 0.05 / (1 + Math.pow(10, ph - 5.5));

// A 60-month track for a plant on a given terrain; sc = climate scenario (annual rain, heat waves, irrigation outages)
function traj(S, T, M, sc, P = PHYS) {
  const [root, drought, saltT, burial, srock, scaMg, sni] = S, [gwd, rainA, ec0, drift0, trock, fc, loss0, ecw, cap] = T;
  const [Rp, Rg, Rm, nutr, dune, survD, saltTol, saltAdd, buffer, caMg, niBio, crBio] = M;
  let theta = 0.5, ec = ec0 * (1 + saltAdd), surv = 1, s12 = 1, ecMax = ec;
  const thr = saltT * (1 + saltTol), drift = drift0 * (1 - dune), niTol = Math.max(sni * P.niTolFrac, 1e-6);
  const hChem = (caMg < scaMg ? P.hCm * clamp((scaMg - caMg) / scaMg * 2, 0, 1) : 0) + P.hNi * clamp(niBio / niTol - 1, 0, 2) + P.hCr * clamp(crBio / P.crBioMax - 1, 0, 2)
    + (trock > 0.5 ? P.hRock * (1 - srock) : 0) + P.hNut * clamp(0.5 - nutr, 0, 0.5) * 2;
  const protect = 1 - clamp(survD * P.survMul, 0, P.survMax);
  for (let m = 0; m < P.months; m++) {
    const y = Math.floor(m / 12), mo = m % 12, hw = P.summer[mo] ? sc.hw[m] : 0;
    const dem = P.dem[mo] * (1 - P.droughtDem * drought) * (1 + P.heatDem * hw);
    const rootD = root * Math.pow(Math.min(1, (m + 1) / (12 * P.rootYears)), 0.8);
    const gacc = gwd <= rootD ? P.gwMax : P.gwMax * clamp(1 - (gwd - rootD) / P.gwReach, 0, 1);
    const need = dem * (1 - gacc), irr = P.dem[mo] * (1 - P.droughtDem * drought) * P.irr[y] / (1 - loss0) * (1 - sc.out[m]);
    const inflow = irr + rainA * P.rainFrac[mo] * sc.rain[y];
    const lf = Math.max(P.lossFloor, (1 - Rp) * (1 - Rg * Math.pow(P.gelDecay, y)) * (1 - Rm * Math.pow(P.mulchDecay, y)));
    const loss = inflow * loss0 * lf; let store = theta * fc + inflow - loss;
    const up = Math.min(store, need), stress = need > 0 ? 1 - up / need : 0; store -= up;
    const perc = inflow * loss0 * P.percShare * (P.leachKeep + (1 - P.leachKeep) * lf) + Math.max(0, store - fc); 
    theta = Math.min(store, fc) / fc; // Percolation leaches salts (reducing losses only partly reduces leaching); retained water never exceeds field capacity
    ec = Math.max(0.3 * ec0, ec + (irr * ecw - perc * ec) / fc + cap * P.capSalt * lf * (P.summer[mo] ? 1 : 0.4)); if (ec > ecMax) ecMax = ec;
    const seed = m < 12 && P.summer[mo] ? P.hSeed * (1 + P.hSeedHeat * hw) * (1 - (1 - (1 - buffer) * (1 - 0.4 * clamp((theta - 0.3) / 0.7, 0, 1)))) : 0;
    const h = P.hBg + P.hW * stress * stress * (1 - P.hWTol * drought) * (m < 12 ? P.hW1 : 1) + seed
      + P.hSalt / (1 + Math.exp(-(ec - thr) / (P.hSaltW * thr))) + (drift > 0.3 ? P.hBur * (drift - 0.3) / 0.7 * (1 - burial) * (m < 24 ? P.hBur2 : 1) : 0) + hChem;
    surv *= 1 - clamp(h * protect, 0, 1); if (m === 11) s12 = surv;
  }
  return { s60: surv, s12, ecMax };
}
const DET_SC = (() => { const P = PHYS; return { rain: Array(5).fill(1), hw: Array(P.months).fill(P.det.hw), out: Array(P.months).fill(P.det.outage) }; })();

// Soil M vector with no intervention (natural chemistry only)
function baseM(t, so) { return [0, 0, 0, 0, 0, 0, 0, 0, 0, t.caMg, t.ni * niFrac(so.ph), so.cr * crFrac(so.ph)]; }
// Plant survival in year five % (average climate scenario), kept for compatibility with older callers
function plantSurv(s, t) { const so = soilOf(t); return clamp(100 * traj(Svec(s), Tvec(t, so), baseM(t, so), DET_SC).s60, 0, 100); }

// Run an intervention package (mechanisms + local resources) on one terrain
function simulate(t, mechs, ctx) {
  const { plants, resources, quant = {} } = ctx, set = new Set(mechs), why = [], used = [], so = soilOf(t);
  const best = plants.map(p => [p, plantSurv(p, t)]).sort((a, b) => b[1] - a[1])[0], plant = best[0], base = best[1];
  const S = Svec(plant), T = Tvec(t, so), B = baseM(t, so);
  if (!mechs.length) return { plant: plant.id, plantAr: plant.ar, base: r1(base), surv: r1(base), gain: 0, safe: true, why, caMg: t.caMg, ni: t.ni, ec: t.ec, water: 0, dune: 0, params: { S, T, M: B, B } };
  const mul = { micro: 1, nutr: 1, ni: 1, water: 1, dune: 1 };
  for (const Sy of SYNERGY) if (set.has(Sy.a) && Sy.b.some(b => set.has(b))) { mul[Sy.k] *= Sy.mul; used.push(Sy.ar); }
  const comb = (k, f = x => x) => 1 - mechs.reduce((a, m) => a * (1 - f(m, (MECH[m].eff[k] || 0))), 1);
  const micro = m => MECH[m].agent === 'biological' ? mul.micro : 1;
  const qf = m => quant[m] != null ? clamp(quant[m], 0.5, 1.6) : 1;
  // Loss reduction per mechanism; combined multiplicatively (no free water), separating what weakens over time
  const red = { perm: [], gel: [], mulch: [] };
  for (const m of mechs) {
    let x = (MECH[m].eff.water || 0) * micro(m) * qf(m) * mul.water;
    if (MECH[m].saltSensitive) x *= clamp(1 - t.ec / 40, 0, 1); if (MECH[m].humid) x *= t.region === 'خورفكان' ? 1.6 : 0.8;
    if (MECH[m].runoffOnly && !/wadi|inter/.test(t.id)) x *= 0.2; if (MECH[m].sabkhaBad && t.id === 'liwa_sabkha') x *= 0.3;
    if (x > 0) red[DECAY[m] || 'perm'].push(clamp(x * 2, 0, 0.6)); // Loss-reduction effectiveness = twice the reference irrigation-saving ratio, capped at 60% per mechanism
  }
  const R = a => 1 - a.reduce((p, x) => p * (1 - x), 1);
  const mod = {
    nutr: comb('nutr', (m, v) => v * micro(m) * qf(m)) * mul.nutr,
    dune: clamp(comb('dune', (m, v) => v * micro(m) * qf(m)) * mul.dune, 0, 0.9),
    surv: comb('surv', (m, v) => v * micro(m)), saltTol: comb('saltTol', (m, v) => v * micro(m)),
    saltAdd: mechs.reduce((a, m) => a + (MECH[m].saltAdd || 0), 0) + (set.has('sdi') && t.id === 'liwa_sabkha' ? 0.25 : 0),
    buffer: 1 - mechs.reduce((p, m) => p * (1 - (BUFFER[m] || 0)), 1),
  };
  // Chemistry: rock weathering changes Ca:Mg, nickel and total chromium; pH and biochar set the bioavailable fraction
  let caMg = t.caMg, ni = t.ni, cr = so.cr, rock = null;
  if (set.has('silicate_weathering')) {
    rock = (ctx.rock && resources.find(r => r.id === ctx.rock)) || resources.find(r => r.id === 'kf_gabbro_fines');
    const add = RATE_T_HA / SOIL_T_HA, ca0 = 1000, mg0 = ca0 / Math.max(0.05, t.caMg);
    caMg = (ca0 + rock.chem.ca * add) / (mg0 + rock.chem.mg * add);
    ni = t.ni + rock.chem.ni * add * mul.ni; cr = so.cr + (ROCK_CR[rock.id] || 100) * add;
    if (ni > NI_SAFE && rock.chem.ni * add > 0) why.push(t.ni > NI_SAFE ? `نيكل التربة أصلًا ${t.ni} mg/kg فوق الحد ${NI_SAFE} — لا يُضاف ${rock.ar}` : `النيكل يصبح ${r1(ni)} mg/kg فوق الحد ${NI_SAFE}`);
    if (caMg < t.caMg - 0.02 && caMg < 1) why.push(`نسبة Ca:Mg تنخفض إلى ${r1(caMg * 100) / 100} (<1)`);
  }
  const ph = so.ph + mechs.reduce((a, m) => a + (PH_SHIFT[m] || 0), 0), chel = set.has('biochar') ? 0.45 : 0;
  const niBio = ni * niFrac(ph) * (1 - chel), crBio = cr * crFrac(ph) * (1 - chel * 0.5);
  if (caMg < CAMG_FLOOR) why.push(`نسبة Ca:Mg ${r1(caMg * 100) / 100} تحت الحد الأدنى ${CAMG_FLOOR}`);
  if (niBio > NI_BIO_MAX) why.push(`النيكل المتاح حيويًا ${r1(niBio)} mg/kg فوق ${NI_BIO_MAX}`);
  if (crBio > CR_BIO_MAX) why.push(`الكروم المتاح حيويًا ${r1(crBio)} mg/kg فوق ${CR_BIO_MAX}`);
  if (mod.saltAdd > 0.1) why.push(`ترفع ملوحة التربة ${Math.round(mod.saltAdd * 100)}%`);
  const M = [R(red.perm), R(red.gel), R(red.mulch), mod.nutr, mod.dune, mod.surv, mod.saltTol, mod.saltAdd, mod.buffer, caMg, niBio, crBio];
  const tr = traj(S, T, M, DET_SC), b = traj(S, T, B, DET_SC), surv = 100 * tr.s60;
  if (surv < base - 0.5) why.push('تخفض بقاء النبات');
  const lf0 = Math.max(PHYS.lossFloor, (1 - M[0]) * (1 - M[1]) * (1 - M[2]));
  return { plant: plant.id, plantAr: plant.ar, base: r1(base), surv: r1(surv), gain: r1(surv - base), safe: why.length === 0, why, synergy: used,
    caMg: r1(caMg * 100) / 100, ni: r1(ni), niBio: r1(niBio * 10) / 10, crBio: r1(crBio * 100) / 100, ph: r1(ph), ec: r1(tr.ecMax), ecBase: r1(b.ecMax),
    y1: r1(100 * tr.s12), y1Base: r1(100 * b.s12), water: Math.round((1 - lf0) * 100), dune: Math.round(mod.dune * 100), soil: so.ar, params: { S, T, M, B } };
}
// An evolved package registered in the evolved block
function simulatePackage(id, t, ctx, EV = loadEvolved()) {
  const P = EV.packages && EV.packages[id]; if (!P) return null;
  return simulate(t, P.mechs, Object.assign({}, ctx, { rock: P.rock || null }));
}
module.exports = { MECH, SYNERGY, NI_SAFE, CAMG_FLOOR, NI_BIO_MAX, CR_BIO_MAX, SOIL, PHYS, DET_SC, STATE, EVOLVE_FILE, loadEvolved, soilOf, traj, plantSurv, simulate, simulatePackage };
