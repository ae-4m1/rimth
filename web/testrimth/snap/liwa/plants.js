'use strict';
/**
 * Plant intelligence: a multi-agent layer beside the manager brain (liwa_desert_v1)
 * Each of the six species has a small fast neural policy (9 senses -> 5 hidden cells -> 3 decisions + direct links, 83 weights)
 * evaluated every day for every plant batch (the smallest unit in the twin: plants on one site share their micro-environment in a 100 m cell)
 * according to its local environment: root-zone moisture, salinity, sand burial/erosion, heat, and neighbour signals through the root network.
 * Decisions:
 * (a) opening stomata: faster growth (photosynthesis) versus water loss through transpiration; closing raises leaf temperature
 * (b) growth allocation: deepen roots toward groundwater <-> widen the canopy
 * (c) a fungal (mycorrhizal) stress signal: a chemical alert to neighbouring sites; costs the plant a little growth and reaches the manager aggregated
 * Co-evolution: each species evolves its policy (a 1+1 evolution strategy) for its own survival and growth, under the current champion manager;
 * and the manager evolves on evolving plants, learning to read their alarms and respond with irrigation or frond fences.
 */
const NI = 9, NH = 5, NO = 3;
const INPUTS = ['رطوبة منطقة الجذور', 'الملوحة الفعّالة ÷ تحمّل النوع', 'الدفن بالرمل', 'تعرية الجذور', 'حرارة الهواء والرمل',
  'إشارات الجيران عبر شبكة الجذور', 'الإجهاد المائي (أمس)', 'وصول الجذور للماء الجوفي', 'مرحلة التأسيس'];
const OUTPUTS = ['فتح الثغور (stomata_opening)', 'توزيع النمو: جذور ↔ مظلة (growth_allocation)', 'إشارة إجهاد فطرية (mycorrhizal_stress_signal)'];
// Weight layout: W1[NH][NI+1] then W2[NO][NH+1] then Ws[NO][NI] (direct links from senses to decisions)
const N1 = NH * (NI + 1), N2 = NO * (NH + 1), NW = N1 + N2 + NO * NI;
const sig = z => 1 / (1 + Math.exp(-z));

function rng32(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function gauss(r) { let u = 0, v = 0; while (!u) u = r(); while (!v) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

// Generation 0: small random weights plus a simple initial instinct (close stomata when thirsty, alarm when thirsty or salty); evolution adjusts it
function initPolicy(key, seed) {
  const r = rng32(seed), w = new Array(NW);
  for (let i = 0; i < NW; i++) w[i] = gauss(r) * (i < N1 + N2 ? 0.25 : 0.1);
  const S0 = N1 + N2, ws = (o, i, v) => { w[S0 + o * NI + i] = v; }, b2 = (o, v) => { w[N1 + o * (NH + 1) + NH] = v; };
  b2(0, 1.6); ws(0, 0, 0.8); ws(0, 6, -2.2);          // Stomata: open by default, close when thirsty
  b2(1, 0); ws(1, 7, -1.0); ws(1, 0, -0.4);           // Allocation: roots until groundwater is reached
  b2(2, -2.4); ws(2, 6, 2.6); ws(2, 1, 1.6);          // Signal: thirst or salinity
  return { key, v: 0, w: w.map(x => +x.toFixed(4)), fit: null, tested: 0, adopted: 0, born: new Date().toISOString() };
}
// Fast evaluation (called for every batch every day)
function act(w, x, out) {
  const h = act.h || (act.h = new Float64Array(NH));
  for (let j = 0; j < NH; j++) { let s = w[j * (NI + 1) + NI]; for (let i = 0; i < NI; i++) s += w[j * (NI + 1) + i] * x[i]; h[j] = Math.tanh(s); }
  for (let o = 0; o < NO; o++) {
    let s = w[N1 + o * (NH + 1) + NH];
    for (let j = 0; j < NH; j++) s += w[N1 + o * (NH + 1) + j] * h[j];
    for (let i = 0; i < NI; i++) s += w[N1 + N2 + o * NI + i] * x[i];
    out[o] = sig(s);
  }
  out[0] = 0.15 + 0.85 * out[0];      // Stomata never close fully
  return out;
}
function mutate(P, r, sigma = 0.18) {
  const w = P.w.slice(), k = Math.max(3, Math.floor(NW * (0.15 + 0.25 * r())));
  for (let n = 0; n < k; n++) { const i = Math.floor(r() * NW); w[i] = +(w[i] + gauss(r) * sigma).toFixed(4); }
  if (r() < 0.1) { const i = Math.floor(r() * NW); w[i] = +(gauss(r) * 0.5).toFixed(4); }
  return w;
}
// Readable behaviour summary: the policy's response to typical cases (for display and diagnosis)
const PROBES = {
  'رطب ومريح': [0.8, 0.2, 0, 0, 0, 0, 0.05, 0.3, 1],
  'عطش شديد': [0.08, 0.3, 0, 0, 0.4, 0, 0.7, 0.1, 1],
  'ملوحة عالية': [0.5, 1.4, 0, 0, 0.1, 0, 0.2, 0.3, 1],
  'دفن بالرمل': [0.4, 0.3, 0.8, 0, 0.1, 0, 0.2, 0.2, 0.6],
  'موجة حر > 48°م': [0.35, 0.3, 0, 0, 0.9, 0, 0.35, 0.2, 1],
  'جيران يُنذرون': [0.5, 0.3, 0, 0, 0.2, 0.8, 0.15, 0.2, 1],
  'شتلة صغيرة': [0.4, 0.3, 0.1, 0.1, 0.3, 0, 0.3, 0, 0.1],
};
function profile(w) {
  const o = [0, 0, 0];
  return Object.fromEntries(Object.entries(PROBES).map(([k, x]) => { act(w, x, o); return [k, o.map(v => +v.toFixed(2))]; }));
}
module.exports = { NI, NH, NO, NW, INPUTS, OUTPUTS, initPolicy, act, mutate, profile, rng32 };
