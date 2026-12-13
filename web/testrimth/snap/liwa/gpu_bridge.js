'use strict';
// Hybrid compute bridge (GPU): the server keeps all storage; the Windows PC is a stateless accelerator running in memory only.
// Hybrid GPU compute bridge. The Ubuntu server owns ALL storage (queue, results, logs, backups). A Windows PC running
// pc_gpu_worker.py leases a compact numeric job (GET /api/gpu-queue/next), runs a Monte-Carlo robustness ensemble of
// the approved innovation packages on CUDA entirely in RAM, and posts JSON back (POST /api/gpu-queue/result).
// The server validates every result (shape, ranges, CPU spot-check of random rows) before persisting it.
// If no valid GPU result arrives within 15 minutes of a job being opened, the server computes it on CPU (fallback).
// CLI: `node gpu_bridge.js` = fallback check (run by research_app every 5 min, niced) · `--status` · `--selftest`.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const ECO = require('./eco_model');

const S = ECO.STATE, ARCH = process.env.ARCHIVE || path.join(__dirname, '..', 'archive');
const QF = path.join(S, 'gpu_queue.json'), RF = path.join(S, 'gpu_results.json'), LF = path.join(S, 'gpu_log.json');
const NET = process.env.RESEARCH_NET_OUT || '/var/www/test/dashbord/data/research_network.json';
const FALLBACK_MIN = +process.env.GPU_FALLBACK_MIN || 15, MAX_PAYLOAD = 500 * 1024, KEEP_BACKUPS = 10;
// Model v2: 60-month track; multi-year drought (Markov chain), summer heat waves > 47 C, occasional irrigation outages, and fluctuating intervention effectiveness
const MODEL = { v: 2, drought: { pStart: 0.25, pStay: 0.6, lo: 0.1, hi: 0.5 }, rainSd: 0.5, rainClip: [0.3, 2.5], hwP: 0.3, outP: 0.03,
  gwdSd: 3, ecSd: 0.2, drift: [0.7, 1.3], effSd: 0.35, effIdx: [0, 1, 2, 3, 4, 5, 6, 8], effCap: [0.9, 0.9, 0.9, 1, 0.9, 0.5, 1, 1, 0.95], winEps: 0.5, safe: 75, phys: ECO.PHYS };
const GPU_SAMPLES = 32768, CPU_SAMPLES = 512, CHECK_SAMPLES = 1024, CHECK_ROWS = 3;

const R = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const W = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); const t = f + '.' + process.pid + '.tmp'; fs.writeFileSync(t, JSON.stringify(o)); fs.renameSync(t, f); };
const clamp = (x, a, b) => Math.max(a, Math.min(b, x)), r2 = x => Math.round(x * 100) / 100, r3 = x => Math.round(x * 1000) / 1000;

// -- Job build: one numeric row per (approved package x deployment terrain) --
// Job rows: S/T/M/B vectors from eco_model.simulate (same traj order as in eco_model and pc_gpu_worker.py)
function buildRows() {
  const A = R(path.join(S, 'approved_innovations.json'), null), TR = R(path.join(S, 'terrains.json'), { terrains: [] });
  const REG = (R(path.join(S, 'uae_resources.json'), { resources: [] }).resources) || [];
  if (!A || !(A.approved || []).length) return null;
  const plants = REG.filter(r => r.plant).map(r => Object.assign({ id: r.id, ar: r.ar }, r.plant));
  const terrains = TR.terrains.concat(TR.terrains.some(t => t.id === 'gravel_plain') ? [] : [{ id: 'gravel_plain', ar: 'سهل حصوي', region: 'الداخل', gwd: 35, ec: 4, drift: 0.15, rock: 0.55, caMg: 1.6, ni: 25, rain: 90 }]);
  const TER = Object.fromEntries(terrains.map(t => [t.id, t])), ctx0 = { plants, resources: REG, quant: A.quant || {} }, rows = [];
  const rd = a => a.map(x => Math.round(x * 1e4) / 1e4);
  for (const a of A.approved) for (const d of a.deploy || []) {
    const t = TER[d.t]; if (!t) continue;
    const sim = ECO.simulate(t, a.mechs, Object.assign({}, ctx0, { rock: a.rock || null })), P = sim.params; if (!P) continue;
    rows.push({ k: a.id + '|' + t.id, s: rd(P.S), t: rd(P.T), m: rd(P.M), b: rd(P.B), chemOk: sim.safe, why: sim.why.slice(0, 3), plant: sim.plantAr,
      det: { base: sim.base, surv: sim.surv, y1: sim.y1, y1Base: sim.y1Base, ec: sim.ec } });
  }
  return rows.length ? { src: A.at, rows } : null;
}
const publicJob = (J, test) => ({ job: J.id, test: !!test, model: J.model, samples: J.samples, rows: J.rows.map(({ k, s, t, m, b }) => ({ k, s, t, m, b })) });

function gauss() { let u = 0; while (!u) u = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random()); }
const U = ([a, b]) => a + (b - a) * Math.random(), bern = p => Math.random() < p ? 1 : 0;
// One random five-year climate scenario
function scenario(M) {
  const n = M.phys.months, rain = [], hw = new Array(n), out = new Array(n); let dr = 0;
  for (let y = 0; y < Math.ceil(n / 12); y++) { dr = bern(dr ? M.drought.pStay : M.drought.pStart); rain.push(dr ? U([M.drought.lo, M.drought.hi]) : clamp(Math.exp(gauss() * M.rainSd - M.rainSd * M.rainSd / 2), M.rainClip[0], M.rainClip[1])); }
  for (let m = 0; m < n; m++) { hw[m] = bern(M.hwP); out[m] = bern(M.outP); }
  return { rain, hw, out };
}
// Monte Carlo samples for one row (base and intervention share the same climate and soil)
function mcRow(row, N, M = MODEL) {
  const g = new Float64Array(N); let win = 0, safe = 0, sumS = 0, sumY1 = 0;
  for (let k = 0; k < N; k++) {
    const sc = scenario(M), t = row.t.slice(), m = row.m.slice();
    t[0] = Math.max(0, t[0] + gauss() * M.gwdSd); t[2] *= Math.exp(gauss() * M.ecSd); t[3] = clamp(t[3] * U(M.drift), 0, 1);
    for (const j of M.effIdx) m[j] = Math.min(M.effCap[j], m[j] * Math.exp(gauss() * M.effSd));
    const b = ECO.traj(row.s, t, row.b, sc, M.phys), x = ECO.traj(row.s, t, m, sc, M.phys);
    g[k] = 100 * (x.s60 - b.s60); if (g[k] > M.winEps) win++; if (100 * x.s60 >= M.safe) safe++; sumS += 100 * x.s60; sumY1 += 100 * x.s12;
  }
  const sorted = Array.from(g).sort((a, b) => a - b), q = p => sorted[Math.min(N - 1, Math.floor(p * (N - 1)))];
  return { k: row.k, meanGain: r2(g.reduce((a, b) => a + b, 0) / N), p10: r2(q(0.1)), p90: r2(q(0.9)), pWin: r3(win / N), pSafe: r3(safe / N), meanSurv: r2(sumS / N), meanY1: r2(sumY1 / N) };
}

// -- Queue --
function newJob(b) {
  const J = { id: crypto.randomBytes(6).toString('hex'), at: new Date().toISOString(), src: b.src, model: MODEL, samples: GPU_SAMPLES, rows: b.rows, leases: 0, lastLease: null, done: null };
  if (Buffer.byteLength(JSON.stringify(publicJob(J))) > MAX_PAYLOAD) throw new Error('payload over 500 KB');
  W(QF, J); return J;
}
// Opens a new job whenever the approved innovation list changes
function ensureJob() {
  const J = R(QF, null), A = R(path.join(S, 'approved_innovations.json'), null);
  if (J && (!A || J.src === A.at)) return J;
  const b = buildRows(); if (!b) return J;
  return newJob(b);
}
function lease(test) {
  const J = ensureJob(); if (!J) return null;
  if (test) return publicJob(J, true);
  if (J.done) return null;
  J.leases++; J.lastLease = new Date().toISOString(); W(QF, J);
  return publicJob(J);
}

// -- Verification guards (sandbox) --
const num = (x, a, b) => typeof x === 'number' && Number.isFinite(x) && x >= a && x <= b;
function validate(J, o) {
  if (!o || typeof o !== 'object') return 'جسم غير صالح';
  if (o.job !== J.id) return 'رقم مهمة غير مطابق';
  if (!o.model || o.model.v !== J.model.v) return 'إصدار نموذج غير مطابق';
  if (!num(o.samples, 1024, 1e7)) return 'عدد عينات غير صالح';
  if (!Array.isArray(o.rows) || o.rows.length !== J.rows.length) return 'عدد الصفوف غير مطابق';
  for (let i = 0; i < J.rows.length; i++) {
    const x = o.rows[i];
    if (!x || x.k !== J.rows[i].k) return 'ترتيب الصفوف غير مطابق عند ' + i;
    if (!num(x.meanGain, -100, 100) || !num(x.p10, -100, 100) || !num(x.p90, -100, 100) || x.p10 > x.p90 + 1e-6) return 'قيم مكسب غير صالحة عند ' + x.k;
    if (!num(x.pWin, 0, 1) || !num(x.pSafe, 0, 1) || !num(x.meanSurv, 0, 100) || !num(x.meanY1, 0, 100)) return 'احتمالات غير صالحة عند ' + x.k;
  }
  // Spot check: recompute rows on the CPU and compare
  const idx = [...new Set(Array.from({ length: Math.min(CHECK_ROWS, J.rows.length) }, () => Math.floor(Math.random() * J.rows.length)))];
  for (const i of idx) {
    const c = mcRow(J.rows[i], CHECK_SAMPLES, J.model), x = o.rows[i];
    if (Math.abs(c.meanGain - x.meanGain) > 2.5 || Math.abs(c.pWin - x.pWin) > 0.06 || Math.abs(c.pSafe - x.pSafe) > 0.06 || Math.abs(c.meanY1 - x.meanY1) > 2.5)
      return `الفحص العشوائي فشل عند ${x.k}: المركزي ${c.meanGain}/${c.pWin} مقابل ${x.meanGain}/${x.pWin}`;
  }
  return null;
}

// Classification: 'robust' = raises survival consistently (>= 80% of scenarios, worst 10% positive) and keeps survival >= 75% in >= 70% of scenarios;
// 'moderate' = raises survival consistently and reaches 75% in 30-69%; 'supplementary' = under 30% or does not raise survival consistently.
const VERDICT = { robust: 'متين', moderate: 'متوسط', supp: 'مكمّل / حسّاس لتقلب المناخ' };
// v2: pSafe = probability of survival >= 75% in year five; any failure of chemical/physical limits prevents 'robust'
function verdictKey(pWin, p10, pSafe, chemOk = true) { const helps = pWin >= 0.8 && p10 > 0; return chemOk && helps && pSafe >= 0.7 ? 'robust' : chemOk && helps && pSafe >= 0.3 ? 'moderate' : 'supp'; }
const verdict = (pWin, p10, pSafe, chemOk) => VERDICT[verdictKey(pWin, p10, pSafe, chemOk)];
function summarize(J, rows) {
  const by = {};
  for (const x of rows) { const [id, t] = x.k.split('|'); (by[id] = by[id] || []).push(Object.assign({ t }, x)); }
  return Object.entries(by).map(([id, xs]) => {
    const pWin = Math.min(...xs.map(x => x.pWin)), p10 = Math.min(...xs.map(x => x.p10)), pSafe = Math.min(...xs.map(x => x.pSafe)), chemOk = xs.every(x => x.chemOk !== false);
    return { id, terrains: xs.length, pWin, p10, pSafe, chemOk, meanY1: xs.every(x => x.meanY1 != null) ? Math.min(...xs.map(x => x.meanY1)) : null,
      meanGain: r2(xs.reduce((a, x) => a + x.meanGain, 0) / xs.length), vkey: verdictKey(pWin, p10, pSafe, chemOk), verdict: verdict(pWin, p10, pSafe, chemOk) };
  }).sort((a, b) => b.pSafe - a.pSafe || b.p10 - a.p10);
}
function backupResults() {
  if (!fs.existsSync(RF)) return;
  const dir = path.join(ARCH, 'gpu-results'); fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(RF, path.join(dir, 'gpu_results.' + new Date().toISOString().replace(/[:.]/g, '-') + '.json'));
  const old = fs.readdirSync(dir).filter(f => /^gpu_results\./.test(f)).sort(); for (const f of old.slice(0, Math.max(0, old.length - KEEP_BACKUPS))) fs.unlinkSync(path.join(dir, f));
}
// Arabic names for the package and terrain (shown in the #net card)
function arNames() {
  const REG = (R(path.join(S, 'uae_resources.json'), { resources: [] }).resources) || [], TR = R(path.join(S, 'terrains.json'), { terrains: [] }).terrains || [];
  const ter = Object.fromEntries(TR.map(t => [t.id, t.ar])); ter.gravel_plain = ter.gravel_plain || 'سهل حصوي داخلي';
  const pkg = id => { const [m, rock] = id.split('@'), rr = rock && REG.find(r => r.id === rock);
    return m.split('+').map(k => (ECO.MECH[k] ? ECO.MECH[k].ar : k)).join(' + ') + (rr ? ` (${rr.ar})` : ''); };
  return { pkg, ter: t => ter[t] || t };
}
function netSummary() {
  const Rz = R(RF, null), J = R(QF, null), L = R(LF, []), N = arNames();
  // Classification is recomputed from the stored numbers so the current rule applies to the latest batch
  const packages = Rz ? summarize(null, Rz.rows).map(p => Object.assign(p, { ar: N.pkg(p.id) })) : [];
  const order = Object.fromEntries(packages.map((p, i) => [p.id, i]));
  const table = Rz ? Rz.rows.map(x => { const [id, t] = x.k.split('|'); const vk = verdictKey(x.pWin, x.p10, x.pSafe, x.chemOk !== false);
    return { id, ar: N.pkg(id), t, tAr: N.ter(t), pSafe: x.pSafe, p10: x.p10, pWin: x.pWin, meanGain: x.meanGain, meanSurv: x.meanSurv, meanY1: x.meanY1 == null ? null : x.meanY1, chemOk: x.chemOk !== false, why: x.why || [], plant: x.plant || null, det: x.det || null, vkey: vk, verdict: VERDICT[vk] }; })
    .sort((a, b) => order[a.id] - order[b.id] || b.pSafe - a.pSafe) : [];
  return { modelV: Rz && Rz.model ? Rz.model.v : null, at: Rz && Rz.at, source: Rz && Rz.source, device: Rz && Rz.device, ms: Rz && Rz.ms, samples: Rz && Rz.samples, rows: Rz ? Rz.rows.length : 0, fallbackMin: FALLBACK_MIN,
    rule: { robust: 'يجتاز كل الحدود الكيميائية والفيزيائية، ويرفع البقاء في ≥80% من السيناريوهات وأسوأ 10% منها موجبة، ويُبقي بقاء السنة الخامسة ≥75% في ≥70% منها', moderate: 'آمن ويرفع البقاء بثبات، ويبلغ 75% في السنة الخامسة في 30–69% من السيناريوهات', supp: 'يبلغ 75% في السنة الخامسة في أقل من 30% من السيناريوهات، أو لا يرفع البقاء بثبات، أو يخالف حدًا كيميائيًا' },
    counts: { robust: packages.filter(p => p.vkey === 'robust').length, moderate: packages.filter(p => p.vkey === 'moderate').length, supp: packages.filter(p => p.vkey === 'supp').length },
    packages, table, queue: J ? { job: J.id, openedAt: J.at, done: !!J.done, leases: J.leases, lastLease: J.lastLease } : null, log: L.slice(-12).reverse() };
}
function patchNet() { try { const n = R(NET, null); if (!n) return; n.gpu = netSummary(); W(NET, n); } catch (e) { console.error('[gpu-bridge] net patch', e.message); } }
function log(e) { const L = R(LF, []); L.push(Object.assign({ at: new Date().toISOString() }, e)); W(LF, L.slice(-200)); }

function persist(J, o, source) {
  backupResults();
  const res = { at: new Date().toISOString(), job: J.id, src: J.src, source, device: String(o.device || source).slice(0, 80), ms: Math.round(+o.ms || 0), samples: o.samples, model: J.model,
    rows: o.rows.map((x, i) => ({ k: x.k, meanGain: x.meanGain, p10: x.p10, p90: x.p90, pWin: x.pWin, pSafe: x.pSafe, meanSurv: x.meanSurv, meanY1: x.meanY1,
      chemOk: J.rows[i].chemOk, why: J.rows[i].why, plant: J.rows[i].plant, det: J.rows[i].det })) };
  res.packages = summarize(J, res.rows);
  W(RF, res); J.done = { at: res.at, source }; W(QF, J);
  log({ job: J.id, source, device: res.device, rows: res.rows.length, samples: res.samples, ms: res.ms, ok: true });
  patchNet(); return res;
}
// Receives the PC result and verifies it
function accept(o) {
  const J = R(QF, null);
  if (!J) return { ok: false, error: 'لا توجد مهمة' };
  const bad = validate(J, o);
  if (o && o.test) return bad ? { ok: false, test: true, error: bad } : { ok: true, test: true, validated: true, rows: J.rows.length };
  if (J.done) return { ok: false, error: 'المهمة أُنجزت مسبقًا (' + J.done.source + ')' };
  if (bad) { log({ job: J.id, source: 'gpu', ok: false, error: bad }); return { ok: false, error: bad }; }
  const r = persist(J, o, 'gpu'); return { ok: true, packages: r.packages.length };
}
// CPU fallback after 15 minutes with no result
function fallback(force) {
  const J = ensureJob(); if (!J || J.done) return { skipped: J ? 'done' : 'no-job' };
  const age = (Date.now() - Date.parse(J.at)) / 60e3;
  if (!force && age < FALLBACK_MIN) return { waiting: Math.round(age) };
  const t0 = Date.now(), rows = J.rows.map(r => mcRow(r, CPU_SAMPLES, J.model));
  const fresh = R(QF, null); if (!fresh || fresh.id !== J.id || fresh.done) return { skipped: 'raced' }; // The PC result arrived during computation
  const r = persist(J, { rows, samples: CPU_SAMPLES, ms: Date.now() - t0, device: 'cpu-fallback' }, 'cpu');
  return { cpu: true, rows: r.rows.length, ms: r.ms };
}

// -- Bridge token authentication (separate from the operating token) with a lockout after 20 attempts --
const fails = new Map();
function tokenOk(tok, ip) {
  const f = fails.get(ip) || { n: 0, until: 0 }; if (f.until > Date.now()) return false;
  const want = process.env.GPU_BRIDGE_TOKEN || '';
  const h = x => crypto.createHash('sha256').update(String(x || '')).digest();
  const ok = want.length >= 24 && crypto.timingSafeEqual(h(tok), h(want));
  if (!ok) { f.n++; if (f.n >= 20) { f.until = Date.now() + 3600e3; f.n = 0; } fails.set(ip, f); } else fails.delete(ip);
  return ok;
}
// HTTP handler called from server.js
async function handle(p, req, res, ip, { json, send, readBody }) {
  if (p === '/api/gpu-queue/worker.py' && req.method === 'GET')
    return send(res, 200, fs.readFileSync(path.join(__dirname, 'pc_gpu_worker.py')), 'text/x-python; charset=utf-8');
  if (p === '/api/gpu-queue/status' && req.method === 'GET') { const n = netSummary(); delete n.log; return json(req, res, n); }
  if (!tokenOk(req.headers['x-bridge-token'], ip)) return json(req, res, { ok: false, error: 'unauthorized' }, 403);
  if (p === '/api/gpu-queue/next' && req.method === 'GET') {
    const u = new URL(req.url, 'http://x'), j = lease(u.searchParams.get('test') === '1');
    if (!j) { res.writeHead(204, { 'Cache-Control': 'no-store' }); return res.end(); }
    return json(req, res, j);
  }
  if (p === '/api/gpu-queue/result' && req.method === 'POST') {
    let o; try { o = JSON.parse(await readBody(req, 2 << 20)); } catch { return json(req, res, { ok: false, error: 'bad json' }, 400); }
    const r = accept(o); return json(req, res, r, r.ok ? 200 : 422);
  }
  return json(req, res, { ok: false, error: 'not found' }, 404);
}

module.exports = { handle, lease, accept, fallback, mcRow, buildRows, netSummary, patchNet, verdictKey, MODEL };

if (require.main === module) {
  const a = process.argv[2];
  if (a === '--status') console.log(JSON.stringify(netSummary(), null, 1));
  else if (a === '--patch-net') { patchNet(); console.log('research_network.json gpu section refreshed'); }
  else if (a === '--selftest') {
    // Without fluctuation the numeric equation must match eco_model.simulate exactly
    const b = buildRows(); if (!b) { console.log('no approved rows'); process.exit(1); }
    let worst = 0; for (const r of b.rows) { const base = 100 * ECO.traj(r.s, r.t, r.b, ECO.DET_SC).s60, x = 100 * ECO.traj(r.s, r.t, r.m, ECO.DET_SC).s60; worst = Math.max(worst, Math.abs(base - r.det.base), Math.abs(x - r.det.surv)); }
    const bytes = Buffer.byteLength(JSON.stringify(publicJob({ id: 'x', model: MODEL, samples: GPU_SAMPLES, rows: b.rows })));
    console.log(JSON.stringify({ rows: b.rows.length, maxDeviation: r3(worst), payloadKB: Math.round(bytes / 1024) }));
    process.exit(worst <= 0.1 ? 0 : 1);
  } else console.log('gpu-bridge', JSON.stringify(fallback(a === '--force')));
}
