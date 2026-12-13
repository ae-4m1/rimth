'use strict';
/**
 * Pre-training of the two neural networks inside the digital twin, then a fair evaluation against two reference policies.
 * 1) random exploration (unbiased data) 2) intensive training 3) episodes run by the network policy with self-learning
 * 4) evaluation on climate unused in training (a different seed): random / common practice / neural network
 */
const fs = require('fs');
const path = require('path');
const { World } = require('./sim');
const { MLP } = require('./nn');
const { loadGrid, loadWeather, DATA } = require('./load');

const grid = loadGrid(), weather = loadWeather();
const YEARS = +(process.env.PT_YEARS || 2);
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);

let nets = null, siteBuf = [], careBuf = [];
const curve = [];   // Learning curve across episodes
const fitLog = [];

function runEpisode(policy, seed, years, learn, epsilon) {
  const w = new World(grid, weather, { seed, policy, learn, epsilon, years, nets: nets || undefined });
  if (!nets) nets = { siteNet: w.siteNet, careNet: w.careNet };
  w.siteBuf = siteBuf; w.careBuf = careBuf;
  const days = years * 365;
  for (let d = 0; d < days; d++) w.step();
  siteBuf = w.siteBuf; careBuf = w.careBuf;
  const h = w.history[w.history.length - 1];
  return { policy, seed, years, planted: w.planted, alive: h.alive, surv: h.surv, canopyHa: h.canopyHa, dTa: h.dTa, dLST: h.dLST,
    urbanCanopyPct: h.urbanCanopyPct, water: Math.round(w.waterUsedTotal), spent: h.spent, deaths: w.deathsByCause,
    costPerTree: h.alive ? Math.round(h.spent / h.alive) : null, world: w };
}

function fitAll(epochs) {
  const ls = nets.siteNet.fit(siteBuf.map(o => o.x), siteBuf.map(o => o.y), { epochs, batch: 64, lr: 1.5e-3, M: siteBuf.map(o => o.m) });
  const lc = nets.careNet.fit(careBuf.map(o => o.x), careBuf.map(o => o.y), { epochs: Math.max(2, Math.round(epochs / 3)), batch: 128, lr: 1e-3 });
  fitLog.push({ site: +ls.toFixed(4), care: +lc.toFixed(4), nSite: siteBuf.length, nCare: careBuf.length });
  log('fit', fitLog[fitLog.length - 1]);
}

// SiteNet accuracy on a held-out sample: coefficient of determination for survival rate and mean absolute error
function evalSite(buf) {
  let se = 0, sv = 0, ae = 0; const ys = buf.map(o => o.y[0]); const mu = ys.reduce((a, b) => a + b, 0) / ys.length;
  for (const o of buf) { const p = nets.siteNet.predict(o.x)[0]; se += (p - o.y[0]) ** 2; sv += (o.y[0] - mu) ** 2; ae += Math.abs(p - o.y[0]); }
  return { r2: +(1 - se / sv).toFixed(3), mae: +(ae / buf.length).toFixed(3), n: buf.length };
}

// 1) Exploration
for (const s of [11, 12, 13]) {
  const r = runEpisode('random', s, YEARS, false, 1);
  log('explore', s, 'planted', r.planted, 'surv', r.surv, 'site', siteBuf.length, 'care', careBuf.length);
  curve.push({ ep: curve.length + 1, phase: 'استكشاف عشوائي', surv: r.surv, canopyHa: r.canopyHa, dTa: r.dTa, costPerTree: r.costPerTree });
}
// Held-out validation sample
const holdout = siteBuf.filter((_, i) => i % 5 === 0); siteBuf = siteBuf.filter((_, i) => i % 5 !== 0);
fitAll(40);
const valAfterExplore = evalSite(holdout);
log('holdout', valAfterExplore);
// 3) Self-learning episodes
for (const s of [21, 22, 23, 24]) {
  const r = runEpisode('nn', s, YEARS, true, 0.12);
  log('nn-ep', s, 'planted', r.planted, 'surv', r.surv, 'canopy', r.canopyHa, 'dTa', r.dTa);
  curve.push({ ep: curve.length + 1, phase: 'تعلّم ذاتي', surv: r.surv, canopyHa: r.canopyHa, dTa: r.dTa, costPerTree: r.costPerTree });
  fitAll(10);
}
const valFinal = evalSite(holdout);
log('holdout final', valFinal);

// 4) Evaluation on a new climate seed
const EVAL_SEED = 777, EVAL_YEARS = YEARS + 1;
const saveSite = siteBuf, saveCare = careBuf;
const evals = [];
for (const pol of ['random', 'heuristic', 'nn']) {
  siteBuf = []; careBuf = [];
  const snap = JSON.stringify({ s: nets.siteNet.toJSON(), c: nets.careNet.toJSON() });
  const r = runEpisode(pol, EVAL_SEED, EVAL_YEARS, false, 0.0);
  nets.siteNet = MLP.fromJSON(JSON.parse(snap).s); nets.careNet = MLP.fromJSON(JSON.parse(snap).c);
  delete r.world; evals.push(r);
  log('eval', pol, JSON.stringify(r));
}
siteBuf = saveSite; careBuf = saveCare;

fs.writeFileSync(path.join(DATA, 'models.json'), JSON.stringify({
  siteNet: nets.siteNet.toJSON(), careNet: nets.careNet.toJSON(), siteBuf: siteBuf.slice(-6000), careBuf: careBuf.slice(-8000),
}));
fs.writeFileSync(path.join(DATA, 'pretrain.json'), JSON.stringify({
  finishedAt: new Date().toISOString(), seconds: Math.round((Date.now() - t0) / 1000), yearsPerEpisode: YEARS,
  episodes: curve, fits: fitLog, holdout: { afterExplore: valAfterExplore, final: valFinal },
  eval: { seed: EVAL_SEED, years: EVAL_YEARS, results: evals },
  params: { site: nets.siteNet.paramCount(), care: nets.careNet.paramCount(), siteArch: nets.siteNet.sizes, careArch: nets.careNet.sizes },
}, null, 1));
log('saved models');
