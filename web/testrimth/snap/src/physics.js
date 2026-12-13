'use strict';
/**
 * Shared tree physics, used by both the live simulation and the brain training environment (one source of truth)
 * 1) Two-layer soil: surface 0-30 cm (hit by evaporation, seedlings depend on it) and deep 30-150 cm (keeps moisture for large trees)
 * 2) Dynamic salinisation: root-zone salinity rises with sparse irrigation (treated water EC ~ 1 dS/m) and sea spray,
 * and falls only with a leaching pulse that exceeds field capacity or heavy rain; it causes osmotic stress that reduces water uptake even in moist soil
 * 3) Graded groundwater: shallow (3-8 m) on the coastal plain and wadi mouths, deep (> 20 m) in the highlands; saline near the shore
 * 4) Rain runoff: slope water collects in wadi beds (flow accumulation weighted by the runoff coefficient), raising moisture and leaching salts
 * 5) Microclimate: mountain and building shade reduces radiation, asphalt adds reflected heat, and the sea breeze lowers the vapour pressure deficit
 * Values are estimated calibrations inside the model, not field measurements.
 */
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const THETA = 0.12;      // Volumetric field capacity of sandy-gravel soil
const ECW = 0.9;         // Treated irrigation water salinity dS/m
const CLS = { sea: 0, road: 1, urban: 2, soil: 3, rock: 4, wadi: 5, beach: 6, green: 7, industrial: 8 };
const MAT_ANOM = [-9, 16, 12, 13, 15, 10, 8, 4, 14];

// Per-cell site constants (computed once)
function siteOf(g, i, M = {}) {
  const k = g.cls[i], elev = g.elev[i], acc = g.acc[i], coast = g.distCoast[i];
  // Groundwater depth: from the computed grid field if present, otherwise estimated from elevation and flow
  const wt = g.wt ? g.wt[i] : clamp(3 + 0.3 * Math.max(0, elev) - 3 * Math.max(0, acc - 1.5), 2, 40);
  return {
    k, elev, slope: g.slope[i], rock: g.rock[i], acc, coast,
    ec0: g.salin[i],                                              // Base soil salinity
    wt, gwAvail: clamp(1.1 - wt / 25, 0.08, 0.9) + (k === CLS.wadi ? (M.gwWadi || 0) : 0),
    ecGw: 1.5 + 14 * Math.exp(-coast / 350),                        // Groundwater salinity (sea intrusion)
    spray: 0.6 * Math.exp(-coast / 250),                            // Sea spray (dS/m added to the target)
    radF: g.radF ? g.radF[i] : 1,                                   // Mountain and building shade
    bld: g.bldFrac ? g.bldFrac[i] : 0,                              // Building fraction (windbreak)
    breeze: g.breeze ? g.breeze[i] : 0,
    heatX: MAT_ANOM[k] / 16 + (g.imperv ? 0.5 * g.imperv[i] : 0),   // Reflected heat from asphalt and rock
    runon: g.runon ? g.runon[i] : 0,                                 // Collected rain runoff multiplier (mm per mm of rain)
  };
}

function caps(t, site) {
  const Az = Math.min(t.share || 1e9, 3 + 0.5 * t.canopy);       // Effective root zone m2
  const soil = (1 - 0.85 * t.rockEff) * (t.treated ? 1.25 : 1) * (1 + ((t.fx && t.fx.awc) || 0));
  return { Az, capS: Az * 0.3 * THETA * 1000 * soil, capD: Az * 1.2 * THETA * 1000 * soil };
}

// One day for a group of identical trees. ctx:
// dose (scheduled L/tree/day), eff (irrigation efficiency), harvestL (litres per mm of rain from the tree basin), rainMM, runonMul (x wadi check-dam multiplier)
// demand0 (demand before shade/breeze), saving, young, est, comp, fx, extraSalt (fertiliser/shock), seaWind (0..1), cf (canopy shade)
function treeDay(t, S, site, ctx) {
  const { capS, capD, Az } = caps(t, site);
  if (t.ms == null) { t.ms = capS * 0.8; t.md = capD * 0.6; t.ec = site.ec0 * (t.treated ? 0.45 : 1) + 0.6; t.inE = 0; t.lfE = 0; t.logDays = 0; }
  t.capS = capS; t.capD = capD;
  let ms = Math.min(t.ms, capS * 1.05), md = Math.min(t.md, capD * 1.05);
  // ===== Inputs =====
  const runonMM = Math.min(150, ctx.rainMM * site.runon * (ctx.runonMul || 1));        // Flood water infiltrating the wadi bed
  // Rainwater harvesting: directing water pooled after rain into tree basins (free)
  const rainL = ctx.rainMM * ctx.harvestL * (ctx.harvestMul || 1) + runonMM * Az + (ctx.pondL || 0);
  const irrL = ctx.dose * ctx.eff + ((ctx.fx && ctx.fx.water) || 0) + (ctx.leachL || 0) * 0.95;   // Surface irrigation + salt-leaching pulse
  ms += rainL + irrL;
  md += (ctx.deepL || 0) * 0.95;                                                                     // Deep irrigation reaches the 30-150 cm layer directly (no surface evaporation)
  let leach = 0;
  if (ms > capS) { md += ms - capS; ms = capS; }
  if (md > capD) { leach = md - capD; md = capD; }
  // Slow deep drainage when the deep layer is above 80% of its capacity
  const drain = Math.max(0, md - 0.8 * capD) * 0.15; md -= drain; leach += drain;
  // ===== Dynamic salinisation =====
  const inW = rainL + irrL;
  const irrAll = irrL + (ctx.deepL || 0) * 0.95;
  t.inE = t.inE * 0.93 + (inW + (ctx.deepL || 0) * 0.95) * 0.07; t.lfE = t.lfE * 0.93 + leach * 0.07; t.irE = (t.irE || 0) * 0.93 + irrAll * 0.07;
  const LF = t.lfE / Math.max(1, t.inE), irrShare = t.irE / Math.max(1, t.inE);
  const target = site.ec0 * (t.treated ? 0.45 : 1) + 0.4 + ECW * irrShare * clamp(0.5 / (LF + 0.06), 0.5, 6) + site.spray * (0.5 + (ctx.seaWind || 0)) * (1 - 0.4 * (ctx.wb || 0)); // A windbreak catches sea spray
  t.ec += (target - t.ec) * 0.03;
  if (leach > 0) t.ec -= (t.ec - 0.4) * Math.min(0.6, leach / (ms + md + leach)) * 0.8;   // A leaching pulse pushes salt below the roots
  t.ec = clamp(t.ec, 0.4, 45);
  // ===== Evaporation from the surface layer only =====
  const evap = Math.min(ms, ctx.et0 * site.radF * Az * 0.3 * (ms / capS) * (1 - ((ctx.fx && ctx.fx.evap) || 0)) * (1 - 0.6 * (ctx.cf || 0)));
  ms -= evap;
  // ===== Demand and transpiration =====
  const vpdF = 1 - 0.15 * site.breeze * (ctx.seaWind || 0);                                // The humid sea breeze lowers the vapour pressure deficit
  const demand = ctx.demand0 * site.radF * vpdF * (1 + 0.04 * Math.max(0, site.heatX) * (1 - (ctx.cf || 0)));
  const reach = clamp((t.root - 0.3 * site.wt) / (0.7 * site.wt), 0, 1); t.reach = reach;
  const gw = S.deepRoot * Math.max(reach, ctx.est * ctx.est * 0.4) * site.gwAvail * demand * (ctx.comp || 1);
  const ecEff = t.ec + (ctx.extraSalt || 0) + site.ecGw * 0.35 * reach * S.deepRoot;            // Saline groundwater near the shore
  const osm = clamp(1 - Math.max(0, ecEff - 0.5 * S.salTol) / (1.5 * S.salTol), 0.15, 1);       // Osmotic stress
  const rf = clamp((t.root - 0.3) / 1.2, 0, 1);                                                // Share of roots in the deep layer
  const need = Math.max(0, demand - gw);
  const fromS = Math.min(ms, need * (1 - 0.7 * rf) * Math.min(1, ms / (0.45 * capS)) * osm);
  const fromD = Math.min(md, Math.max(0, need - fromS) * rf * Math.min(1, md / (0.35 * capD)) * osm);
  ms -= fromS; md -= fromD;
  t.ms = ms; t.md = md;
  t.moist = ms; t.awc = capS;                       // Compatibility with the 'soil moisture' sense (surface layer)
  const ws = demand > 0 ? clamp(1 - (fromS + fromD + gw) / demand, 0, 1) : 0;
  // Root suffocation: both layers saturated for consecutive days (floods or over-irrigation)
  t.logDays = ms >= 0.97 * capS && md >= 0.97 * capD ? t.logDays + 1 : 0;
  const dLog = t.logDays > 3 ? 0.012 * (1 - S.floodTol) : 0;
  const dSalt = 0.006 * Math.max(0, ecEff - S.salTol) * (ctx.young ? 1.2 : 0.8) * (1 - ((ctx.fx && ctx.fx.salt) || 0));
  return { ws, gw, demand, evap, leach, runonMM, ecEff, osm, dLog, dSalt, uptake: fromS + fromD };
}

module.exports = { siteOf, treeDay, caps, ECW, THETA };
