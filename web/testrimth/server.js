// Rimth test dashboard - kfntest.com/testrimth - Liwa (Mzaira'a sector) only
// Every plan or zone is sent as a compact payload and run as a background job in an isolated sandbox (a snap/ copy of Liwa and its champion, generation 8093):
// a species-configuration sweep (when no species is specified) then a stress test over thousands of scenarios, producing a simulation_receipt. The language model is a narrator only: it never generates coordinates or numbers, and every number it states is checked.
// Never writes to the production twin or to /liwa (the live service is frozen and read with GET only). Receipts and approvals are stored only in data/ here.
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto'), zlib = require('zlib');
const { Worker } = require('worker_threads');
const TREES = require('./trees'), OSM = require('./osm.js'), PLACES = require('./places.js');   // The same road and building layer the engine uses, for independent point verification
const inRingLL = (la, lo, R) => { let c = false; for (let i = 0, j = R.length - 1; i < R.length; j = i++) { const [yi, xi] = R[i], [yj, xj] = R[j]; if ((yi > la) !== (yj > la) && lo < (xj - xi) * (la - yi) / (yj - yi) + xi) c = !c; } return c; };

const PORT = +process.env.PORT || 8399, HOST = '127.0.0.1';
const LIWA = { host: '127.0.0.1', port: 8361 };
const PUB = path.join(__dirname, 'public'), DATA = path.join(__dirname, 'data'), RCPT = path.join(DATA, 'receipts');
const GROQ_KEY = process.env.GROQ_API_KEY || '';
const MODEL = process.env.TR_MODEL || 'openai/gpt-oss-120b';
fs.mkdirSync(RCPT, { recursive: true });
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8' };
const SP4 = { ghaf: 'الغاف', samr: 'السمر', rimth: 'الرمث', thumam: 'الثمام', arta: 'الأرطى', nakhl: 'النخيل', plumeria: 'الياسمين الهندي', sidr: 'السدر', ward: 'الجهنمية', ghada: 'الغضا', markh: 'المرخ', awsaj: 'العوسج', harmal: 'الحرمل', athl: 'الأثل', arak: 'الأراك', salam: 'السلم', qataf: 'القطف', sabat: 'الصبط', shnan: 'الشنان' };
const CAUSE_AR = { thirst: 'العطش', heat: 'الحرارة', salt: 'الملوحة', burial: 'الدفن بالرمل', deflation: 'تعرية الجذور', other: 'أخرى', flood: 'السيول' };
const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}\u{20E3}\u2713\u2714\u2705\u274C\u2B50\u25C9]/gu;
const noEmoji = s => String(s == null ? '' : s).replace(EMOJI, '').replace(/[ \t]{2,}/g, ' ').trim();

function getLiwa(p, timeout = 15000) {
  return new Promise((ok, no) => {
    const r = http.get({ ...LIWA, path: '/api/' + p, timeout }, res => { const b = []; res.on('data', c => b.push(c)); res.on('end', () => { try { ok(JSON.parse(Buffer.concat(b))); } catch (e) { no(e); } }); });
    r.on('error', no); r.on('timeout', () => r.destroy(new Error('timeout')));
  });
}

// -- Neural network and engine worker (sandbox) --
let W = null, seq = 0; const pend = new Map(), CANCEL = new Int32Array(new SharedArrayBuffer(8));   // CANCEL: shared with the engine thread, see evaluator.js
function worker() {
  W = new Worker(path.join(__dirname, 'evaluator.js'), { workerData: { cancel: CANCEL.buffer } });
  W.on('message', m => { const p = pend.get(m.id); if (!p) return; if (m.progress) { p.onp && p.onp(m.progress); return; } pend.delete(m.id); clearTimeout(p.t); m.err ? p.no(new Error(m.err)) : p.ok(m.ok); });
  W.on('error', e => console.error('worker', e.message));
  W.on('exit', () => { for (const p of pend.values()) p.no(new Error('worker exit')); pend.clear(); setTimeout(worker, 2000); });
}
function nn(op, extra = {}, ms = 60000, onp = null) {
  const id = ++seq; nn.last = id;
  return new Promise((ok, no) => { pend.set(id, { ok, no, onp, t: setTimeout(() => { pend.delete(id); const e = new Error('simulation_timeout'); e.code = 'simulation_timeout'; no(e); try { W.terminate(); } catch { } }, ms) }); W.postMessage(Object.assign({ op, id }, extra)); });
}
worker();
let META = null;
const ready = (async () => { for (let k = 0; k < 5; k++) { try { META = await nn('meta'); await nn('base', {}, 600000); console.log('sandbox ready gen', META.gen);
      setTimeout(() => { try { const N = PLACES.localityNetwork('mzairaa'); if (N.ok) { const t = Date.now(); nn('prep', { req: { zone: N.zone, species: [] } }, 120000).then(() => console.log('prewarm locality mzairaa', Date.now() - t, 'ms')).catch(e => console.error('prewarm', e.message)); } } catch (e) { console.error('prewarm', e.message); } }, 1000);   // warm deterministic caches for the most common regional query
      setTimeout(warmTour, 20000);
      return; } catch (e) { console.error('init', e.message); await new Promise(r => setTimeout(r, 3000)); } } })();

// The guided tour's sample zone is studied by most first-time visitors: its trees, plan list and the likely winner's verification are prepared once after start-up
async function warmTour() {
  try { const m = /const SAMPLE = (\[\[[\d.,\[\]\s-]+\]\]);/.exec(fs.readFileSync(path.join(PUB, 'tour', 'tour.js'), 'utf8')); if (!m || RUNNING || QUEUE.length) return; const t = Date.now();
    let zone = { shape: 'polygon', polygon: JSON.parse(m[1]) }; const s = await TREES.ensure(zone); if (s.ok) zone = Object.assign({}, zone, { trees: TREES.VERSION }); if (RUNNING || QUEUE.length) return;
    const req = { source: 'zone', zone, species: [] }; try { req.forecast = await forecast(); } catch { req.forecast = null; }
    const pr = await nn('prep', { req }, 120000), guess = pr && pr.task ? guessPlans(zone, pr.keys) : []; if (!guess.length || RUNNING || QUEUE.length) return;
    const P = nn('warm', { req, guess: guess.slice(0, 1) }, 600000), id = nn.last, stop = setInterval(() => { if (RUNNING || QUEUE.length) Atomics.store(CANCEL, 0, id); }, 200);   // a real study takes over at once
    await P.catch(() => { }); clearInterval(stop); console.log('prewarm tour sample', Date.now() - t, 'ms');
  } catch (e) { console.error('prewarm tour', e.message); } }
// -- Numbers: normalisation and matching --
function nums(text) {
  const t = String(text).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/٫/g, '.').replace(/(\d)[,٬](?=\d{3}\b)/g, '$1');
  return (t.match(/\d+(?:\.\d+)?/g) || []).map(Number);
}
const addNum = (s, n) => { if (!Number.isFinite(n)) return; s.add(n); s.add(Math.round(n)); s.add(Math.round(n * 10) / 10); s.add(Math.round(n * 100) / 100); s.add(Math.round(n * 1000) / 1000); };   // exact value plus its rounded display forms
function allowedSet(texts, rc) { const s = new Set([0, 1, 2, 3, 4, 5]); for (const t of texts) for (const n of nums(t)) addNum(s, n); if (rc) receiptNums(rc, s); return s; }
// Every number stored in the receipt (rows, irrigation peak/average/profile and drip cadence, windbreak and fence lengths,
// road protection, ground preparation, totals) is allowed in narration; bulky geometry arrays are skipped
function receiptNums(rc, s) { const skip = new Set(['points', 'seedling_layout', 'tree_placements', 'rejected', 'line', 'pts', 'polygon', 'bounds', 'checksum', 'canopy_png']);
  const walk = (v, d) => { if (d > 8 || v == null) return; if (typeof v === 'number') return addNum(s, v); if (Array.isArray(v)) { for (const x of v) walk(x, d + 1); return; } if (typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!skip.has(k)) walk(x, d + 1); };
  walk(rc, 0); for (const t of rc.tree_placements || []) { addNum(s, t.seedlings); addNum(s, t.survival_pct); } return s; }
const unverified = (text, allow) => nums(text).filter(n => !allow.has(n) && !allow.has(Math.round(n * 10) / 10) && !allow.has(Math.round(n * 100) / 100));

// -- Language model (narrator only) --
// Each model has its own daily request quota: when one is rate-limited it rests until the time the API reports, and the next model answers
const MODELS = [MODEL].concat((process.env.TR_MODEL_FALLBACK || 'openai/gpt-oss-20b').split(',').map(s => s.trim()).filter(m => m && m !== MODEL)), COOL = new Map();
const waitOf = msg => { const m = /try again in (?:(\d+)h)?(?:(\d+)m)?(?:([\d.]+)s)?/i.exec(msg || ''); return m ? ((+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0)) * 1000 : 60e3; };
async function groq(messages, maxTok = 2400, temp = 0) {
  let last = null;
  for (const model of MODELS) {
    if ((COOL.get(model) || 0) > Date.now()) continue;
    try { try { return await groq1(messages, maxTok, true, temp, model); } catch (e) { if (!/json|generate/i.test(e.message)) throw e; return await groq1(messages, maxTok, false, temp, model); } }
    catch (e) { last = e; if (/rate limit|too large|tokens per|requests per/i.test(e.message)) { COOL.set(model, Date.now() + waitOf(e.message)); continue; } throw e; }
  }
  throw last || new Error('Rate limit reached for every model');
}   // temperature 0: reports and answers copy numbers exactly
async function groq1(messages, maxTok, jsonMode, temp = 0, model = MODEL) {
  if (!GROQ_KEY) throw new Error('no key');
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), 40000);
  try {
    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', { method: 'POST', signal: ac.signal, headers: { Authorization: 'Bearer ' + GROQ_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ model, temperature: temp, max_completion_tokens: maxTok, reasoning_effort: 'low', messages }, jsonMode ? { response_format: { type: 'json_object' } } : {})) });
    const j = await r.json(); if (!r.ok) throw new Error((j.error && j.error.message || 'groq ' + r.status).slice(0, 400));
    const txt = j.choices[0].message.content || ''; try { return JSON.parse(txt); } catch { const m = txt.match(/\{[\s\S]*\}/); return m ? JSON.parse(m[0]) : {}; }
  } finally { clearTimeout(t); }
}

const SYS_INTENT = `أنت موجّه طلبات في لوحة مشروع رِمْث لكثبان ليوا (قطاع مزيرعة). لا تكتب أي شرح ولا أي رقم من عندك.
حوّل رسالة المستخدم إلى JSON فقط:
- إن طلب صراحة إنشاء خطة أو اقتراح أماكن زراعة جديدة: {"mode":"plan","terrain":[أرقام أصناف الأرض المطلوبة أو فارغة],"species":[الأنواع التي سمّاها المستخدم صراحة فقط من ghaf,samr,rimth,thumam,arta,nakhl، وإلا فارغة],"size":"small|medium|large","title":"عنوان قصير بلا أرقام"}
  إن لم يسمِّ المستخدم نوعًا بعينه فاترك species فارغة؛ عندها يبحث النظام تلقائيًا في كل تركيبات الأنواع.
- إن سأل سؤالًا ميدانيًا عن التشجير أو الري أو الماء الجوفي أو الملوحة أو زحف الرمال أو الكثبان أو المصدات أو الرياح أو المناخ أو الأنواع أو التربة أو الخطة الحالية: {"mode":"question","about_plan":true|false}
  about_plan = true إن أشار إلى «هذي الخطة» أو «المنطقة» أو «هنا» أو صفوف/ري الخطة الحالية.
- إن سأل عن اللوحة نفسها أو الشبكة العصبية أو المحرك أو البيانات أو طريقة الحساب: {"mode":"system"}
- إن كان الموضوع لا علاقة له إطلاقًا بالتشجير الصحراوي أو المياه أو المناخ أو ليوا (رياضة، طبخ، برمجة عامة، معلومات عامة): {"mode":"offtopic"}
الشبكة العصبية هي التي ستحدد أماكن الأشجار وأنواعها، أنت تحدد النية فقط.`;
const SYS_NARRATE = `أنت كاتب تقارير هندسية لمشروع رِمْث. ستصلك حقائق مرقّمة من إيصال محاكاة حقيقي (Sandbox ليوا، الشبكة العصبية + المحرك الفيزيائي)، كل حقيقة نوعها pro أو con أو info.
قواعد صارمة: لا تستخدم أي رقم غير موجود حرفيًا في الحقائق. لا تخترع مواقع ولا أنواعًا ولا نسبًا. لا رموز تعبيرية إطلاقًا. عربية فصيحة واضحة ومختصرة.
أعد JSON فقط بهذه الحقول:
- summary: جملتان عما فعله النظام والنتيجة.
- why: فقرة قصيرة لماذا تفوقت التركيبة الفائزة على البدائل (من حقائق المقارنة فقط).
- breakdown: 3–6 بنود خطة تنفيذ تفصيلية بالترتيب (أي صف يُزرع أولًا وبأي نوع وكم شتلة، ثم ما بعده، الماء اليومي) من حقائق الصفوف فقط.
- pros: من حقائق pro فقط (2–4). cons: من حقائق con فقط (2–5).
- steps: 2–4 خطوات تحسين عملية بلا أرقام جديدة.
- ops: 3–5 بنود تشغيلية بالتواريخ (الري، الحماية من الرياح، نوافذ الزراعة) من حقائق الطقس والري والمواسم فقط إن وُجدت.
- verdict: حكم من جملة على صلاحية الخطة للاعتماد.`;
// Output language for language-model text: the UI sends lang=en or ar; numbers are still checked against the facts
const EN_OUT = { role: 'system', content: "OUTPUT LANGUAGE: English. Write every text value of your JSON in clear English only, with no Arabic words. Keep every number and unit exactly as in the facts. Use these English names: مزيرعة = Mzaira'a, ليوا = Liwa, الغاف = Ghaf, السمر = Samr, الرمث = Rimth, الثمام = Thumam, الأرطى = Arta, السدر = Sidr, النخيل = Date palm, الجهنمية = Bougainvillea, الدفلة = Oleander, الياسمين الهندي = Indian jasmine; road names use their official English form." };
const withLang = (conv, lang) => lang === 'en' ? conv.concat([EN_OUT]) : conv;
const SYS_QA = `أنت «رِمْث»، مساعد تقني في لوحة كثبان ليوا (قطاع مزيرعة). أجب فقط من «ورقة حقائق المحرك» و«حالة ليوا الحية» أدناه، وهما مستخرجتان من كود المحاكاة وبياناتها.
قواعد صارمة: لا تذكر أي رقم غير موجود حرفيًا في الورقتين. إن سُئلت عن عامل أو تقنية غير ممثلة في المحرك (مثل الأسمدة الكيميائية أو أمراض النبات أو الري بالتنقيط تحت السطح إن لم تُذكر) فقل صراحة إن هذا الجانب غير ممثل في محرك ليوا ولا تخمّن أرقامًا له. لا رموز تعبيرية، ٢–٥ جمل، بلا Markdown.
أعد JSON فقط: {"reply":"","in_model":true}`;

const pct = v => v + '٪';
// a road counts for the plan only when it is exposed to sand in the zone's windward corridor (older receipts: threatened length)
const km = m => (Math.round(m / 100) / 10).toLocaleString('en');
const roadOn = R => !!R && (R.applies != null ? R.applies : R.threatened_length_m > 0);
function facts(rc) {
  const b = rc.baseline, F = [], add = (type, text) => F.push({ type, text });
  const cmp = (name, a, bb, unit, dir) => add((dir > 0 ? a >= bb : a <= bb) ? 'pro' : 'con', `${name}: الخطة ${a}${unit} مقابل ${bb}${unit} في خطة الشبكة المرجعية`);
  cmp('متوسط البقاء', rc.survival_pct, b.survival_pct, '٪', 1);
  if (rc.verification && rc.verification.large_polygon) add('info', rc.verification.large_polygon.note_ar);
  if (rc.mode_switch) { const M = rc.mode_switch; add('info', M.mode === 'mixed' ? `شبكة طرق بوضع مختلط: ${M.reason_ar} — ${(M.parts || []).map(p => `${p.name_ar} (${p.mode === 'aes' ? 'تزهير' : 'حماية'}، ${p.plots} قطعة)`).join('، ')}` : M.mode === 'aesthetic' ? `المنطقة مستقرة ولا تعاني من زحف رملي نشط — تفعيل وضع التشجير التجميلي: ${M.reason_ar}` : `زحف رملي نشط — وضع تثبيت الكثبان: ${M.reason_ar}`);
    if (M.mode === 'aesthetic') { const by = {}; for (const t of rc.tree_placements) by[t.species_ar] = (by[t.species_ar] || 0) + t.seedlings; add('info', 'التركيبة: ' + Object.entries(by).map(([k, n]) => `${k} ${n} شتلة`).join('، ') + `، والري اليومي الكلي ${rc.totals.water_m3_day} م³`); } }
  if (roadOn(rc.road_protection)) { const R = rc.road_protection; add('info', `حماية الطرق: خفض الرمل الواصل إلى الطرق ${R.reduction_pct}٪ (بين ${R.p10_reduction_pct}٪ و${R.p90_reduction_pct}٪ عبر ${R.scenarios} سيناريو)، على ${R.road_length_m} م من الطرق منها ${R.threatened_length_m} م مهددة بالرمل النشط`);
    for (const x of R.roads.slice(0, 3)) add('info', `${x.name_ar}: ${x.length_m} م، خفض الرمل الواصل ${x.reduction_pct}٪`); }
  if (rc.infrastructure) { const I = rc.infrastructure; add('info', `مباني ومنشآت داخل المنطقة ${I.buildings_in_zone}، وقطع استُبعدت لنطاقات المباني والطرق ${I.plots_excluded}، ونطاق أمان المباني ${I.rules.building_buffer_m} م والطرق ${I.rules.road_clear_m} م`); }
  if (rc.ground_prep) { const G = rc.ground_prep, Q = G.quantities; add('info', `تجهيز الأرض المختار: ${G.label_ar ? G.label_ar + ' (' + G.chosen_ar + ')' : G.chosen_ar}. ${G.why.join('؛ ')}`);
    if (Q.spray_ha) add('info', `مساحة الرش ${Q.spray_ha} هكتار (${Q.spray_m2} م²)`); if (Q.fence_m) add('info', `طول مصدات الجريد ${Q.fence_m} متر طولي على ${Q.fenced_plots} قطعة`); }
  cmp('تثبيت الكثبان', rc.dunes_stab_pct, b.dunes_stab_pct, '٪', 1);
  cmp('خفض زحف الرمل', rc.drift_red_pct, b.drift_red_pct, '٪', 1);
  cmp('الماء لكل موقع', rc.water_m3_per_site, b.water_m3_per_site, ' م³', -1);
  cmp('الكلفة لكل موقع', rc.cost_aed_per_site, b.cost_aed_per_site, ' درهم', -1);
  add(rc.fitness_delta >= 0 ? 'pro' : 'con', `فرق لياقة الشبكة عن خطتها المرجعية: ${rc.fitness_delta}`);
  const bySp = {}; for (const t of rc.tree_placements) bySp[t.species_ar] = (bySp[t.species_ar] || 0) + 1;
  add('info', `زرعت الشبكة ${rc.tree_placements.length} موقعًا من ${rc.request.points_tested} نقطة مختبرة: ${Object.entries(bySp).map(([k, v]) => k + ' ' + v).join('، ') || 'لا شيء'}`);
  const good = rc.tree_placements.filter(t => t.survival_pct >= 70), bad = rc.tree_placements.filter(t => t.survival_pct < 50);
  if (good.length) add('pro', `مواقع ناجحة (بقاء 70٪ فأكثر): ${good.slice(0, 6).map(t => `${t.id} ${t.species_ar} ${t.survival_pct}٪`).join('، ')}`);
  if (bad.length) add('con', `مواقع فاشلة (بقاء أقل من 50٪): ${bad.slice(0, 6).map(t => `${t.id} ${t.species_ar} ${t.survival_pct}٪`).join('، ')}`);
  add('info', `أسوأ سيناريو بقاء ${rc.worst_survival_pct}٪ بين ${rc.winner_scenarios} سيناريو لاختبار الفائزة`);
  if (rc.totals) add('info', `جدول الكميات: ${rc.totals.rows} صفوف، ${rc.totals.plots} قطعة، ${rc.totals.seedlings} شتلة، طلب ماء ${rc.totals.water_m3_day} م³ يوميًا`);
  for (const r of (rc.rows || [])) if (r.plots_planted) add('info', `الصف ${r.row} (${r.role_ar}): ${r.species_ar.join(' و')}، ${r.seedlings_total} شتلة في ${r.plots_planted} قطعة، تباعد الشتلات ${r.plant_spacing_m.join(' و')} م، بين الصفوف ${r.row_spacing_m} م، ماء ${r.water_m3_day} م³ يوميًا، عمق الماء الجوفي ${r.gwd_m} م، ملوحة ${r.gwec_ds_m} dS/m، بقاء ${r.survival_pct}٪`);
  for (const r of (rc.rows || [])) if (!r.plots_planted && r.plots_rejected) add('con', `الصف ${r.row} (${r.role_ar}): رفضت الشبكة كل قطعه (${r.plots_rejected})`);
  for (const m of (rc.model_limits || [])) add('info', m);
  const O = rc.operations;
  if (O) {
    add('info', `الطقس الحي من ${rc.weather.first_date} إلى ${rc.weather.last_date}، واختُبر الفائز في ${O.forecast_scenarios} سيناريو على مسار التوقعات مع السنوات التاريخية ${O.analog_years}، بقاء السنة الأولى ${O.survival_1y_pct}٪`);
    for (const ir of O.irrigation) for (const g of ir.ranges.slice(0, 4)) add('info', `ري الصف ${ir.row}: من ${g.from} إلى ${g.to}: ${g.l_per_seedling_day} لتر لكل شتلة يوميًا، ${g.m3_day} م³ يوميًا`);
    add(O.wind.events.length ? 'con' : 'pro', O.wind.events.length ? `هبّات فوق ${O.wind.threshold_gust_kmh} كم/س متوقعة في: ${O.wind.events.map(e => e.date + ' (' + e.gust_kmh + ')').join('، ')}؛ الصفوف المكشوفة ${O.wind.exposed_rows.join(' و')}` : `لا هبّات فوق ${O.wind.threshold_gust_kmh} كم/س في نافذة التوقع`);
    for (const m of O.wind.measures) add('info', m.ar);
    for (const w of O.planting_windows) add('info', w.source === 'season_calendar' ? `موسم ${w.species_ar} (تقويم موسمي): من ${w.start} إلى ${w.end}؛ ${w.why}؛ زرع المحرك ${w.engine_planted_in_window_pct}٪ من قطعه داخل النافذة وبقاؤه بعد سنتين ${w.survival_2y_pct}٪` : `موسم ${w.species_ar}: الشبكة تزرعه بين ${w.network_window.from} و${w.network_window.to}؛ ${w.deferred ? 'يؤجَّل إلى ' + w.start : 'ابدأ ' + w.start + ' وانتهِ ' + w.end + ' (' + w.calm_days_in_forecast + ' يوم هادئ في التوقع)'}`);
    for (const m of O.species_not_planted.concat(O.species_outside_model)) add('info', `${m.species_ar}: ${m.reason}`);
    add('info', O.time_window_note);
  }
  if (rc.winner) add('info', `التركيبة الفائزة من ${rc.species_combinations_evaluated} تركيبة: ${rc.winner.name}`);
  for (const x of (rc.runner_ups || [])) add('info', `بديل متأهل: ${x.name} — لياقة ${x.stage3.fitness} مقابل ${rc.winner.stage3.fitness} للفائزة، بقاء ${x.stage3.survival_pct}٪ مقابل ${rc.winner.stage3.survival_pct}٪`);
  if (rc.existing_canopy) { const X = rc.existing_canopy; add('info', `غطاء شجري قائم في المنطقة ${X.canopy_ha} هكتار (${X.zone_share_pct}٪)${X.trees ? '' : ` نحو ${X.est_trees} شجرة تقديرًا`}؛ استُبعدت ${X.plots_excluded} نقطة؛ ${X.sheltered_plots} قطعة محمية بمتوسط ${X.mean_ext_shelter_pct}٪؛ ${X.gw_reduced_plots} قطعة خُفض ماؤها الجوفي بمتوسط ${X.mean_gw_reduction_pct}٪`); }
  for (const x of (rc.leaderboard || []).slice(0, 5)) add('info', `ترتيب ${x.rank} في ${x.source === 'engine_stage3' ? 'مواجهة المتأهلين بالمحرك' : 'التنقيح'}: ${x.name} — لياقة ${x.fitness}، بقاء ${x.survival_pct}٪، ماء ${x.water_m3_per_site} م³ لكل موقع`);
  add('info', `اختُبرت الخطة الفائزة في ${rc.winner_scenarios} سيناريو، وإجمالي التشغيلات ${rc.scenarios_tested}`);
  const ph = {}; for (const t of rc.tree_placements) ph[t.phase] = (ph[t.phase] || 0) + 1; for (const [k, v] of Object.entries(ph)) add('info', `${k}: ${v} موقعًا`);
  const bys = {}; for (const t of rc.tree_placements) { const z = bys[t.species_ar] = bys[t.species_ar] || { n: 0, s: 0 }; z.n++; z.s += t.survival_pct; } for (const [k, z] of Object.entries(bys)) add('info', `${k}: ${z.n} موقعًا، متوسط بقاء ${Math.round(z.s / z.n * 10) / 10}٪`);
  if (rc.p10_survival_pct != null) add(rc.p10_survival_pct >= 60 ? 'pro' : 'con', `البقاء في أسوأ 10٪ من السيناريوهات ${rc.p10_survival_pct}٪`);
  for (const f of rc.risk_flags) add('con', f.ar.replace(/\b(thirst|heat|salt|burial|deflation|other|flood)\b/g, m => CAUSE_AR[m] || m));
  return F;
}
const narrText = n => [n.summary, n.why, n.verdict, n.tip || '', ...(n.breakdown || []), ...(n.pros || []), ...(n.cons || []), ...(n.steps || []), ...(n.ops || [])].join(' ');
function deterministicNarration(rc, F) {
  return { summary: F.find(f => f.type === 'info').text, why: (F.find(f => /الفائزة/.test(f.text)) || {}).text || '', breakdown: F.filter(f => f.type === 'info').map(f => f.text).slice(0, 6), steps: [], verdict: rc.risk_flags.some(f => f.code === 'rule_violation' || f.code === 'low_worst_survival') ? 'المحرك يرى أن الخطة تحتاج تعديلًا قبل اعتمادها.' : 'المحرك لم يرصد مخالفات جوهرية في الخطة.',
    pros: F.filter(f => f.type === 'pro').map(f => f.text).slice(0, 4), cons: F.filter(f => f.type === 'con').map(f => f.text).slice(0, 4), tip: '', source: 'deterministic' };
}
async function narrate(rc, lang) {
  const F = facts(rc), allow = allowedSet(F.map(f => f.text), rc);
  let msgs = [{ role: 'system', content: SYS_NARRATE }, { role: 'user', content: JSON.stringify(F) }];
  for (let k = 0; k < 2; k++) {
    let o; try { o = await groq(withLang(msgs, lang)); } catch (e) { console.error('narrate', e.message); break; }
    const L = (a, k, m) => (Array.isArray(a) ? a : []).slice(0, k).map(x => noEmoji(x).slice(0, m)).filter(Boolean);
    const n = { summary: noEmoji(o.summary).slice(0, 500), why: noEmoji(o.why).slice(0, 700), breakdown: L(o.breakdown, 6, 260), verdict: noEmoji(o.verdict).slice(0, 300), pros: L(o.pros, 4, 240), cons: L(o.cons, 5, 240), steps: L(o.steps, 4, 240), ops: L(o.ops, 5, 300), source: 'llm-verified' };
    const bad = unverified(narrText(n), allow);
    if (!bad.length) return n;
    console.error('narration rejected numbers', JSON.stringify({ checksum: String(rc.checksum || '').slice(0, 16), rejected: bad, pass: k + 1 }));
    msgs = msgs.concat([{ role: 'assistant', content: JSON.stringify(o) }, { role: 'user', content: `رُفض الرد: هذه الأرقام غير موجودة في الحقائق: ${bad.join('، ')}. أعد الصياغة باستخدام أرقام الحقائق فقط.` }]);
  }
  return deterministicNarration(rc, F);
}

// -- Verification gate: everything that reaches the UI must match the receipt --
// -- Planting decision: deterministic thresholds on the receipt only (no free opinion) --
const SALT = { ghaf: 10, samr: 7, rimth: 18, thumam: 9, arta: 6, nakhl: 12 };
function decide(rc) {
  const t = rc.totals || { seedlings: 0, water_m3_day: 0 }, O = rc.operations, reasons = [], cond = [];
  const salty = rc.tree_placements.filter(p => p.gwec_ds_m * 0.35 > (SALT[p.species] || 10));
  const windHits = O ? O.wind.events.filter(e => O.planting_windows.some(w => !w.deferred && e.date >= w.start && e.date <= w.end)) : [];
  const deferred = O ? O.planting_windows.filter(w => w.deferred) : [];
  let code;
  if (!t.seedlings || rc.survival_pct < 60) { code = 'no'; reasons.push(!t.seedlings ? 'لم تزرع الشبكة أي قطعة في هذه المنطقة' : `متوسط البقاء ${rc.survival_pct}٪ أقل من عتبة 60٪`); }
  else {
    if (rc.survival_pct < 80) cond.push(`متوسط البقاء ${rc.survival_pct}٪ بين 60٪ و80٪`);
    if (rc.p10_survival_pct < 60) cond.push(`البقاء في أسوأ 10٪ من السيناريوهات ${rc.p10_survival_pct}٪ أقل من 60٪`);
    if (salty.length) cond.push(`${salty.length} قطعة ملوحة مياهها الجوفية أعلى من تحمّل النوع المختار فيها`);
    if (windHits.length) cond.push(`هبّات قوية متوقعة داخل نافذة الزراعة: ${windHits.map(e => e.date).join('، ')}`);
    if (deferred.length) cond.push(`أنواع مؤجلة لموسمها: ${deferred.map(w => w.species_ar + ' إلى ' + w.start).join('، ')}`);
    code = cond.length ? 'conditional' : 'yes'; reasons.push(...cond);
    if (code === 'yes') reasons.push(`متوسط البقاء ${rc.survival_pct}٪ وأسوأ 10٪ ${rc.p10_survival_pct}٪ فوق العتبات، ولا هبّات داخل نافذة الزراعة`);
  }
  const verdict_ar = { yes: 'نعم، يُوصى بالزراعة', conditional: 'يُوصى بالزراعة المشروطة', no: 'لا يُوصى بالزراعة في هذا الموقع' }[code];
  const justification = code === 'no' ? `${reasons[0]} عبر ${rc.winner_scenarios} سيناريو على محرك ليوا الدقيق. لا تحقق أي تركيبة من ${rc.species_combinations_evaluated} عتبة البقاء اللازمة هنا.`
    : `البقاء المتوقع ${rc.survival_pct}٪ عبر ${rc.winner_scenarios} سيناريو، واحتياج الماء ${t.water_m3_day} م³ يوميًا. ${code === 'yes' ? 'لا توجد شروط مانعة في الإيصال.' : 'الشروط: ' + cond.join('؛ ') + '.'}`;
  const mix = [...new Set(rc.tree_placements.map(p => p.species_ar))], X = rc.existing_canopy, canopy_notes = [];
  if (X && X.trees) { const K = X.trees; canopy_notes.push(`نحو ${K.count_approx.toLocaleString('en')} شجرة قائمة مرصودة من صورة القمر الصناعي`, 'العدد تقريبي: في مراجعة بالعين لعينة من تل مرعب كان 80–85٪ من النقاط أشجارًا، ولا تُحسب التيجان الأضيق من 2.2 م');
    canopy_notes.push(K.plots_protected + K.plots_occupied ? `تُركت ${K.plots_protected + K.plots_occupied} قطعة لأن الأشجار القائمة تحميها أو تشغلها، فتوفرت نحو ${K.seedlings_saved_approx.toLocaleString('en')} شتلة` : 'لم تُترك أي قطعة بسبب الأشجار القائمة، فلا توفير في الشتلات'); }
  if (X && X.canopy_ha > 0) {
    if (X.plots_excluded) canopy_notes.push(`استُبعدت ${X.plots_excluded} نقطة تقع على غطاء شجري قائم أو ضمن ${X.root_buffer_m} م منه، والصفوف الجديدة على الرمل المفتوح فقط`);
    const sh = rc.tree_placements.filter(p => p.existing_shelter_pct >= 5);
    canopy_notes.push(sh.length ? `${sh.length} قطعة من ${rc.tree_placements.length} تحميها أشجار قائمة أعلى الريح، بمتوسط حماية ${Math.round(10 * sh.reduce((a, p) => a + p.existing_shelter_pct, 0) / sh.length) / 10}٪ أدخلها المحرك في حساب زحف الرمل` : 'لا توجد أشجار قائمة أعلى الريح من القطع المقترحة تكفي لحمايتها');
    const gw = rc.tree_placements.filter(p => p.gw_reduction_pct >= 3);
    if (gw.length) canopy_notes.push(`${gw.length} قطعة قريبة من مزارع قائمة: خفّض المحرك توفر الماء الجوفي فيها بمتوسط ${Math.round(10 * gw.reduce((a, p) => a + p.gw_reduction_pct, 0) / gw.length) / 10}٪`); }
  const G = rc.ground_prep ? { chosen: rc.ground_prep.chosen, chosen_ar: rc.ground_prep.chosen_ar, why: rc.ground_prep.why, none_passed: rc.ground_prep.none_passed, quantities: rc.ground_prep.quantities, options: rc.ground_prep.options, thresholds: rc.ground_prep.thresholds, windbreak: rc.ground_prep.windbreak || null, label_ar: rc.ground_prep.label_ar || null, road_weighted: !!rc.ground_prep.road_weighted, spray_model_ar: rc.ground_prep.spray_model.ar } : null;
  const RP = rc.road_protection || null, INF = rc.infrastructure ? { buildings_in_zone: rc.infrastructure.buildings_in_zone, plots_excluded: rc.infrastructure.plots_excluded, rules: rc.infrastructure.rules, source: rc.infrastructure.source, bld_sheltered_plots: rc.infrastructure.bld_sheltered_plots } : null;
  return { code, verdict_ar, reasons, canopy_notes, mode: rc.mode_switch || null, ground_prep: G, road_protection: RP, infrastructure: INF, justification, thresholds: { survival_yes: 80, survival_no: 60, p10_min: 60, salt_rule: 'ملوحة الماء الجوفي × 0.35 مقابل تحمّل النوع', wind: 'هبّة فوق النسبة 90 داخل نافذة الزراعة' },
    exec: { area_m2: rc.request.area_km2 != null ? Math.round(rc.request.area_km2 * 1e6) : null, seedlings: t.seedlings, species_mix: mix, survival_pct: rc.survival_pct, p10_survival_pct: rc.p10_survival_pct, water_m3_day: t.water_m3_day, large_note: rc.verification && rc.verification.large_polygon ? rc.verification.large_polygon.note_ar : null, ridge: rc.ridge_coverage || null, cost_aed_5y: rc.cost_aed != null ? Math.round(rc.cost_aed / 1000) * 1000 : null, efficiency: rc.efficiency || null, rows: t.rows, canopy_ha: X ? X.canopy_ha : null, est_trees: X ? X.est_trees : null },
    outside_model: ['هبوط منسوب الخزان الجوفي وسعة البئر غير ممثلين في محرك ليوا'] };
}
// -- Existing canopy layer for the map: a transparent PNG of the zone bounds from the satellite mask --
const CANOPY = (() => { try { const d = path.join(DATA, 'canopy'), m = JSON.parse(fs.readFileSync(path.join(d, 'canopy_meta.json'), 'utf8')); return Object.assign(m, { mask: fs.readFileSync(path.join(d, 'canopy10m.u8')) }); } catch { return null; } })();
const CRC_T = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
const crc32 = b => { let c = -1; for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function pngRGBA(w, h, px) { const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]), c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h); for (let y = 0; y < h; y++) px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', require('zlib').deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]); }
function canopyOverlay(bb) {
  if (!CANOPY || !Array.isArray(bb)) return null; const C = CANOPY, [la0, lo0, la1, lo1] = bb;
  const r0 = Math.max(0, Math.floor((C.lat1 - la1) / C.dlat)), r1 = Math.min(C.rows, Math.ceil((C.lat1 - la0) / C.dlat)), c0 = Math.max(0, Math.floor((lo0 - C.lon0) / C.dlon)), c1 = Math.min(C.cols, Math.ceil((lo1 - C.lon0) / C.dlon));
  if (r1 <= r0 || c1 <= c0) return null; const f = Math.max(1, Math.ceil(Math.max(r1 - r0, c1 - c0) / 700)), h = Math.ceil((r1 - r0) / f), w = Math.ceil((c1 - c0) / f), px = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let k = 0, n = 0; for (let dy = 0; dy < f; dy++) for (let dx = 0; dx < f; dx++) { const r = r0 + y * f + dy, c = c0 + x * f + dx; if (r < r1 && c < c1) { n++; k += C.mask[r * C.cols + c]; } }
    if (k && k / n >= 0.5) { const o = (y * w + x) * 4; px[o] = 150; px[o + 1] = 214; px[o + 2] = 160; px[o + 3] = 120; } }
  return { bounds: [[C.lat1 - r1 * C.dlat, C.lon0 + c0 * C.dlon], [C.lat1 - r0 * C.dlat, C.lon0 + c1 * C.dlon]], png: 'data:image/png;base64,' + pngRGBA(w, h, px).toString('base64') };
}
function buildResponse(rc, narration, title) {
  const markers = rc.tree_placements.map(t => ({ id: t.id, cell: t.cell, lat: t.lat, lon: t.lon, sp: t.species, ar: t.species_ar, sci: t.sci, phase: t.phase, rationale: t.rationale, row: t.row, pos: t.pos, role: t.role, seedlings: t.seedlings, spacing: t.plant_spacing_m, water_day: t.water_m3_day, terrain: t.terrain, surv: t.survival_pct, health: t.health_pct, scen: t.planted_in_scenarios, gwd: t.gwd_m, gwec: t.gwec_ds_m, drift: t.drift }));
  const rejected = rc.rejected_points.filter(p => p.lat != null).map(p => ({ lat: p.lat, lon: p.lon, reason: p.reason }));
  const b = rc.baseline;
  const study = { metrics: [['متوسط البقاء', rc.survival_pct, b.survival_pct, '٪', 1], ['تثبيت الكثبان', rc.dunes_stab_pct, b.dunes_stab_pct, '٪', 1], ['خفض زحف الرمل', rc.drift_red_pct, b.drift_red_pct, '٪', 1], ['الماء لكل موقع (م³)', rc.water_m3_per_site, b.water_m3_per_site, '', -1], ['الكلفة لكل موقع (درهم)', rc.cost_aed_per_site, b.cost_aed_per_site, '', -1]],
    worst: rc.worst_survival_pct, p10: rc.p10_survival_pct, fitness_delta: rc.fitness_delta, mode: rc.mode, winner: rc.winner && rc.winner.name, leaderboard: (rc.leaderboard || []).slice(0, 5).map(x => ({ rank: x.rank, name: x.name, fitness: x.fitness, survival_pct: x.survival_pct, water: x.water_m3_per_site })), risks: rc.risk_flags.map(f => noEmoji(f.ar.replace(/\b(thirst|heat|salt|burial|deflation|other|flood)\b/g, m => CAUSE_AR[m] || m))),
    narration, audit: { gen: rc.champion_gen, scenarios: rc.scenarios_tested, winner_scenarios: rc.winner_scenarios, combos: rc.species_combinations_evaluated, historical: rc.historical_scenarios, forecast: rc.forecast_scenarios, weather_at: rc.weather ? rc.weather.fetched_at : null, device: rc.device ? rc.device.label : null, gpu_screened: rc.gpu_screening ? rc.gpu_screening.configs * rc.gpu_screening.scenarios + (rc.gpu_screening.stage2 ? rc.gpu_screening.stage2.configs * rc.gpu_screening.stage2.scenarios : 0) : null, gpu_rank_agreement: rc.gpu_screening ? rc.gpu_screening.rank_agreement_top16_spearman : null, checksum: rc.checksum, receipt_id: rc.checksum.slice(0, 16), verification_mode: rc.verification ? rc.verification.mode : null } };
  const rows = (rc.rows || []).map(r => ({ row: r.row, role: r.role, role_ar: r.role_ar, line: r.line, species: Object.keys(r.species_seedlings), species_ar: r.species_ar, species_seedlings: r.species_seedlings, seedlings: r.seedlings_total, plots: r.plots_planted, rejected: r.plots_rejected, plot_ids: r.plot_ids,
    plant_spacing_m: r.plant_spacing_m, row_spacing_m: r.row_spacing_m, along_m: r.plot_spacing_along_row_m, water_m3_day: r.water_m3_day, surv: r.survival_pct, gwd: r.gwd_m, gwec: r.gwec_ds_m }));
  const infra = rc.infrastructure ? { roads: rc.infrastructure.roads.map(r => ({ name_ar: r.name_ar, cls_ar: r.cls_ar, width_m: r.width_m, protected: r.protected, pts: r.pts })), buildings: rc.infrastructure.buildings, rules: rc.infrastructure.rules } : null;
  return { status: 'ok', infra, decision: decide(rc), title: noEmoji(title || '').slice(0, 80), receipt_id: rc.checksum.slice(0, 16), operations: rc.operations || null, weather: rc.weather ? { source: rc.weather.source, fetched_at: rc.weather.fetched_at, first_date: rc.weather.first_date, last_date: rc.weather.last_date, daily: rc.weather.daily } : null, device: rc.device, existing: rc.existing_canopy ? Object.assign({}, rc.existing_canopy, { overlay: canopyOverlay(rc.existing_canopy.bbox) }) : null, markers, rows, layout: rc.seedling_layout ? { unit: rc.seedling_layout.unit, winner_layout: rc.seedling_layout.winner_layout, geometry_counts: rc.seedling_layout.geometry_counts, method: rc.seedling_layout.method, seedlings_placed: rc.seedling_layout.seedlings_placed, plots: rc.seedling_layout.plots } : null, totals: rc.totals || null, wind_dir_deg: rc.wind_dir_deg, model_limits: rc.model_limits || [], rejected, study };
}
function verifyGate(resp, rc) {
  const rid = String(rc.checksum || '').slice(0, 16); if (!rid || resp.receipt_id !== rid) return `receipt binding: response ${resp.receipt_id} vs receipt ${rid}`;   // fresh-receipt isolation: a response may only cite its own job's receipt
  const T = new Map(rc.tree_placements.map(t => [t.id, t]));
  if (resp.markers.length !== rc.tree_placements.length) return 'marker count mismatch';
  for (const m of resp.markers) { const t = T.get(m.id); if (!t) return 'marker ' + m.id + ' not in receipt'; for (const [a, b] of [['cell', 'cell'], ['lat', 'lat'], ['lon', 'lon'], ['species', 'sp'], ['survival_pct', 'surv']]) if (t[a] !== m[b]) return `marker ${m.id} field ${a}: response ${m[b]} vs receipt ${t[a]}`; }
  const b = rc.baseline, exp = [rc.survival_pct, b.survival_pct, rc.dunes_stab_pct, b.dunes_stab_pct, rc.drift_red_pct, b.drift_red_pct, rc.water_m3_per_site, b.water_m3_per_site, rc.cost_aed_per_site, b.cost_aed_per_site];
  const got = resp.study.metrics.flatMap(r => [r[1], r[2]]), MK = ['survival_pct', 'baseline.survival_pct', 'dunes_stab_pct', 'baseline.dunes_stab_pct', 'drift_red_pct', 'baseline.drift_red_pct', 'water_m3_per_site', 'baseline.water_m3_per_site', 'cost_aed_per_site', 'baseline.cost_aed_per_site'], mi = exp.findIndex((v, i) => v !== got[i]);
  if (mi >= 0) return `metric ${MK[mi]}: response ${got[mi]} vs receipt ${exp[mi]}`;
  if (resp.study.audit.gen !== rc.champion_gen || resp.study.audit.scenarios !== rc.scenarios_tested || resp.study.audit.combos !== rc.species_combinations_evaluated || resp.study.audit.checksum !== rc.checksum) return 'audit mismatch';
  const RW = new Map((rc.rows || []).map(r => [r.row, r]));
  if ((resp.rows || []).length !== (rc.rows || []).length) return 'row count mismatch';
  for (const r of resp.rows) { const q = RW.get(r.row); if (!q || q.seedlings_total !== r.seedlings || q.plots_planted !== r.plots || q.water_m3_day !== r.water_m3_day || q.role !== r.role) return 'row ' + r.row + ' not in receipt';
    const sum = rc.tree_placements.filter(t => t.row === r.row).reduce((a, t) => a + t.seedlings, 0); if (sum !== r.seedlings) return 'row ' + r.row + ' seedling sum mismatch';
    for (const pt of r.line) if (pt[0] < rc.bounds.lat_min || pt[0] > rc.bounds.lat_max || pt[1] < rc.bounds.lon_min || pt[1] > rc.bounds.lon_max) return 'row line outside Liwa bounds'; }
  if (rc.operations) { for (const ir of rc.operations.irrigation) { const rw = RW.get(ir.row); if (!rw || rw.seedlings_total !== ir.seedlings) return 'irrigation row mismatch';
      for (const g of ir.ranges.concat(ir.peak ? [ir.peak] : [], ir.annual_avg ? [ir.annual_avg] : [], ir.profile || [])) if (Math.abs(g.l_per_seedling_day * ir.seedlings / 1000 - g.m3_day) > 0.06 * Math.max(1, g.m3_day) + 0.01) return 'irrigation volume mismatch';
      if (ir.peak && ir.annual_avg && ir.peak_exceeds_avg !== (ir.peak.l_per_seedling_day > ir.annual_avg.l_per_seedling_day)) return 'irrigation peak flag mismatch';
      if (ir.annual_avg && rw.water_m3_day != null && Math.abs(ir.annual_avg.m3_day - rw.water_m3_day) > 0.06 * Math.max(1, rw.water_m3_day) + 0.01) return 'irrigation average mismatch'; }
    if (JSON.stringify(resp.operations) !== JSON.stringify(rc.operations)) return 'operations mismatch'; }
  if (resp.study.audit.device !== (rc.device ? rc.device.label : null) || (rc.device && /RTX/.test(rc.device.label) && rc.device.kind !== 'pc_gpu')) return 'device stamp mismatch';
  if (rc.historical_scenarios + rc.forecast_scenarios !== rc.scenarios_tested) return 'scenario split mismatch';
  if (rc.device && rc.device.kind === 'pc_gpu' && !(rc.gpu_screening && rc.gpu_screening.cuda && rc.gpu_screening.task === rc.device.task)) return 'gpu stamp without gpu task';
  if (CANOPY && rc.existing_canopy) { const C = CANOPY, at = (la, lo) => { const r = Math.floor((C.lat1 - la) / C.dlat), c = Math.floor((lo - C.lon0) / C.dlon); return r < 0 || c < 0 || r >= C.rows || c >= C.cols ? 0 : C.mask[r * C.cols + c]; };
    for (const t of rc.tree_placements) { const kx = 111320 * Math.cos(t.lat * Math.PI / 180); let n = 0, k = 0; const h = t.can_window_m === 10 ? 10 : 40; for (let y = -h; y <= h; y += 10) for (let x = -h; x <= h; x += 10) { n++; k += at(t.lat + y / 111320, t.lon + x / kx); } if (k / n > 0.02) return 'plot on existing canopy: ' + t.id; } }   // 10 m round roadside-corridor plot centres (their 10 m samples are root-buffer checked in the evaluator), 40 m for standard 50 m plots (half plot + 15 m root buffer)
  if (rc.device && /Stage 2/.test(rc.device.label || '') && !(rc.gpu_screening && rc.gpu_screening.stage2)) return 'stage 2 stamp without gpu stage 2';
  if (rc.totals && rc.totals.seedlings !== rc.tree_placements.reduce((a, t) => a + t.seedlings, 0)) return 'total seedlings mismatch';
  if (rc.ground_prep) { const G = rc.ground_prep, first = G.options.findIndex(o => o.passes), ci = G.options.findIndex(o => o.prep === G.chosen);
    for (const o of G.options) if (o.passes !== (o.survival_pct >= G.thresholds.survival_pct && (!G.thresholds.sand_applies || (o.drift_red_pct >= G.thresholds.drift_red_pct_min && o.dunes_stab_pct >= G.thresholds.dunes_stab_pct_min)) && (!G.thresholds.road_applies || o.road_drift_red_pct >= G.thresholds.road_drift_red_pct_min))) return 'ground prep threshold mismatch';
    if (G.road_weighted) { let b = -1; G.options.forEach((o, q) => { if (o.passes_survival && (b < 0 || (o.road_drift_red_pct || 0) > (G.options[b].road_drift_red_pct || 0) + 2)) b = q; }); if (b >= 0 && ci !== b) return 'ground prep not road-weighted best'; }
    else if (first >= 0 ? ci !== first : !G.none_passed) return 'ground prep not lowest passing';
    if (G.windbreak && !(G.windbreak.plots > 0 && G.windbreak.fence_m === G.windbreak.plots * 100 && G.windbreak.plots <= rc.tree_placements.length)) return 'windbreak quantities mismatch';
    if (rc.winner.config.prep !== G.chosen) return 'ground prep not the verified config';
    const PP = rc.tree_placements.filter(t => !t.aes), area = PP.reduce((a, t) => a + (t.plot_m2 || 2500), 0), sp = G.chosen === 'spray' || G.chosen === 'hybrid', fe = G.chosen === 'fence' || G.chosen === 'hybrid';
    if (G.quantities.spray_m2 !== (sp ? Math.round(area) : 0) || G.quantities.fence_m !== (fe ? PP.length * 100 : 0)) return 'ground prep quantities mismatch'; }
  if (rc.road_protection) { const R = rc.road_protection; if ((roadOn(R) ? !(R.reduction_pct >= -100 && R.reduction_pct <= 100) : R.reduction_pct != null && !(R.reduction_pct >= -100 && R.reduction_pct <= 100)) || R.roads.some(x => x.length_m > R.road_length_m + 1) || R.scenarios !== rc.winner_scenarios) return 'road protection inconsistent'; }
  const ZP = rc.request && rc.request.zone && rc.request.zone.shape === 'polygon' ? rc.request.zone.polygon : null;
  if (rc.seedling_layout) { const LY = rc.seedling_layout; if (LY.plots.length !== rc.tree_placements.length) return 'layout plot count mismatch';
    for (const q of LY.plots) { const t = T.get(q.id); if (!t || t.species !== q.species || q.seedlings_engine !== t.seedlings || q.d.length !== 2 * q.seedlings_placed || q.seedlings_placed > t.seedlings) return 'layout ' + q.id + ' not in receipt';
      const U = /^cm/.test(LY.unit || '') ? 100 : 10, kx = 111320 * Math.cos(t.lat * Math.PI / 180); if (U === 100 && Math.abs(q.pitch_m - q.spacing_engine_m) > 0.051) return 'layout ' + q.id + ' pitch differs from engine spacing'; for (let k = 0; k < q.d.length; k += 2) { const la = t.lat + q.d[k + 1] / U / 111320, lo = t.lon + q.d[k] / U / kx;
        if (la < rc.bounds.lat_min || la > rc.bounds.lat_max || lo < rc.bounds.lon_min || lo > rc.bounds.lon_max) return 'seedling outside Liwa bounds';
        if ((q.d[k] / U) ** 2 + (q.d[k + 1] / U) ** 2 > 48.5 ** 2) return 'seedling outside its plot';
        if (ZP && !inRingLL(la, lo, ZP)) return 'seedling outside drawn boundary: ' + q.id;
        { const cz = OSM.clearance(la, lo); if (!cz.ok) return 'seedling inside ' + cz.why + ' buffer: ' + q.id; }
        if (CANOPY && (() => { const C = CANOPY, r = Math.floor((C.lat1 - la) / C.dlat), c = Math.floor((lo - C.lon0) / C.dlon); return r >= 0 && c >= 0 && r < C.rows && c < C.cols && C.mask[r * C.cols + c]; })()) return 'seedling on existing canopy: ' + q.id; } }
    if (JSON.stringify(resp.layout.plots) !== JSON.stringify(LY.plots)) return 'layout mismatch'; }
  for (const m of resp.markers) if (m.lat < rc.bounds.lat_min || m.lat > rc.bounds.lat_max || m.lon < rc.bounds.lon_min || m.lon > rc.bounds.lon_max) return 'marker outside Liwa bounds';
  const n = resp.study.narration, allow = allowedSet(facts(rc).map(f => f.text));
  const bad = unverified(narrText(n), allow); if (bad.length) return 'unverified numbers: ' + bad.join(',');
  if (JSON.stringify(resp.decision) !== JSON.stringify(decide(rc))) return 'decision mismatch';
  if (EMOJI.test(JSON.stringify(resp))) { EMOJI.lastIndex = 0; return 'emoji in response'; } EMOJI.lastIndex = 0;
  return null;
}
function receiptOk(rc) { const { checksum, ...rest } = rc; return crypto.createHash('sha256').update(JSON.stringify(Object.assign({}, rest))).digest('hex') === checksum; }
function saveReceipt(rc) { const id = rc.checksum.slice(0, 16), f = path.join(RCPT, id + '.json'); fs.writeFileSync(f + '.tmp', JSON.stringify(rc)); fs.renameSync(f + '.tmp', f); return id; }

// -- Live Liwa weather (Open-Meteo, keyless, sector centre coordinates only), 30-minute cache --
let FC = null;
async function forecast() {
  if (FC && Date.now() - FC._t < 30 * 60e3) return FC;
  const lat = 23.13, lon = 53.77, v = 'temperature_2m_max,temperature_2m_min,relative_humidity_2m_mean,precipitation_sum,wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant,et0_fao_evapotranspiration';
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=${v}&forecast_days=16&timezone=Asia%2FDubai`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('forecast http ' + r.status); const d = (await r.json()).daily; if (!d || !d.time || d.time.length < 7) throw new Error('forecast empty');
  return FC = Object.assign({}, d, { source: 'Open-Meteo forecast API (ECMWF/GFS blend)', fetched_at: new Date().toISOString(), lat, lon, _t: Date.now() });
}
// Weather is refreshed in the background, so a study never waits on the forecast request
setInterval(() => { if (!FC || Date.now() - FC._t > 25 * 60e3) forecast().catch(e => console.error('forecast refresh', e.message)); }, 60e3).unref(); setTimeout(() => forecast().catch(() => { }), 3000);
// -- Execution device: the PC GPU worker via the central-route bridge (public status read only) --
// -- Standalone testrimth GPU worker (RTX 5060, in RAM): long polling plus ranking only; verification runs with the full engine on the server --
const GPU_TOKEN = (() => { const f = path.join(DATA, 'gpu_token'); try { return fs.readFileSync(f, 'utf8').trim(); } catch { const t = crypto.randomBytes(16).toString('hex'); fs.writeFileSync(f, t, { mode: 0o600 }); return t; } })();
const GPU_VER = 'tr-gpu-4', GPU_OK = new Set(['tr-gpu-3', GPU_VER]);   // tr-gpu-3 workers keep Stage 1 and 2; tr-gpu-4 also detects existing trees (mode canopy)
const GPU = { seen: 0, device: null, polling: 0, pending: null, waiters: [] };
const tokOk = h => typeof h === 'string' && h.length === GPU_TOKEN.length && crypto.timingSafeEqual(Buffer.from(h), Buffer.from(GPU_TOKEN));
// A claimed task must come back within LOST_MS (slowest genuine run on record: 24 s); after that the worker is treated as disconnected
const LOST_MS = 45000, STALE_MS = 20000;
// GPU.stale: a task the user cancelled while the worker was still computing it; the worker is alive but busy for a few more seconds
const staleLeft = () => GPU.stale ? Math.max(0, GPU.stale.at + STALE_MS - Date.now()) : 0;
const gpuOnline = () => GPU.polling > 0 || Date.now() - GPU.seen < 8000 || staleLeft() > 0;
function gpuDispatch(task, onp) {
  return new Promise(resolve => {
    if (!gpuOnline()) return resolve({ fallback: 'offline' });
    const id = crypto.randomBytes(6).toString('hex'), T = { id, task: Object.assign({ task: id }, task), claimed: false, closed: false, done: r => { if (T.closed) return; T.closed = true; clearTimeout(T.t1); clearTimeout(T.t2); if (GPU.pending === T) GPU.pending = null; resolve(r); } };
    GPU.pending = T; const w = GPU.waiters.shift(); if (w) w(T);
    T.t1 = setTimeout(() => { if (!T.claimed) T.done({ fallback: 'claim_timeout_5s' }); }, 5000 + staleLeft());
    onp && onp({ stage: 1, label: 'المرحلتان 1 و2 على عامل GPU', done: 0, total: 1, gpu: task.stage2 ? { configs: task.C, scenarios: task.stage2.S } : null });
  });
}
function gpuLost(T, why) {   // the worker took the task and went silent: free the queue now instead of waiting on it
  if (T.closed) return; console.error('gpu lost', JSON.stringify({ task: T.id, why, after_ms: Date.now() - T.at })); if (why === 'no_result') GPU.seen = 0; T.done({ lost: why });
}
function gpuCancel() { const T = GPU.pending; if (!T) return; if (T.claimed) GPU.stale = { id: T.id, at: T.at }; T.done({ fallback: 'cancelled' }); }
function gpuValid(r, T) {
  const C = T.task.C, okA = a => Array.isArray(a) && a.length === C && a.every(v => typeof v === 'number' && Number.isFinite(v));
  const ok = r && r.task === T.id && okA(r.scores) && typeof r.ms === 'number' && r.ms > 0 && r.ms < 600000 && r.lanes === T.task.S * T.task.C * T.task.I;
  if (ok && r.s2 === undefined) console.log('gpu result without stage 2', r.version || '');
  if (ok && r.s2 !== undefined && !gpuValidS2(r, T)) { console.log('gpu stage 2 rejected', JSON.stringify({ n: r.s2 && r.s2.idx && r.s2.idx.length, S: r.s2 && r.s2.scenarios, lanes: r.s2 && r.s2.lanes })); delete r.s2; }   // Invalid stage 2: recomputed on the CPU and stage 1 is kept
  return ok;
}
// existing-tree detection answer: one entry per requested block at most; trees are checked again block by block in trees/index.js
function canopyValid(r, T) { const n = T.task.blocks.length; return r && r.task === T.id && Array.isArray(r.blocks) && r.blocks.length <= n && typeof r.ms === 'number' && r.ms > 0 && r.ms < 600000 && r.blocks.every(b => b && Array.isArray(b.b) && b.b.length === 2 && Array.isArray(b.t) && b.t.length <= 20000); }
// GPU path for existing trees: only a worker that announces it (tr-gpu-4 with a JPEG decoder); any failure leaves the blocks to the CPU path
const canopyGpu = j => GPU.ver === GPU_VER && (GPU.caps || []).includes('canopy') && gpuOnline() ? async task => {
  j.progress = { stage: 0, phase: 'cover', label: `رصد الأشجار القائمة على عامل GPU (${task.blocks.length} مربع صورة)`, done: 0, total: 1 };
  const r = await gpuDispatch(task); if (r.canopy) return Object.assign(r.canopy, { device: GPU.device });
  j.progress = { stage: 0, phase: 'cover', label: 'رصد الأشجار القائمة من صورة القمر الصناعي على المعالج', done: 0, total: 1 }; return { fallback: r.fallback || r.lost || 'none' }; } : null;
function gpuValidS2(r, T) {
  const q = T.task.stage2, x = r.s2; if (!q || !x || !Array.isArray(x.idx)) return false;
  const n = x.idx.length, fin = a => Array.isArray(a) && a.length === n && a.every(v => typeof v === 'number' && Number.isFinite(v));
  if (n !== q.top || new Set(x.idx).size !== n || !x.idx.every(k => Number.isInteger(k) && k >= 0 && k < T.task.C)) return false;
  const sc = r.scores, mix = T.task.configs.mix || sc.map((v, k) => k), ord = sc.map((v, k) => k).sort((a, b) => sc[b] - sc[a] || a - b), want = [], seen = new Set();
  for (const k of ord) { if (want.length >= n) break; if (!seen.has(mix[k])) { seen.add(mix[k]); want.push(k); } }
  for (const k of ord) { if (want.length >= n) break; if (!want.includes(k)) want.push(k); }
  if (want.some((k, q) => k !== x.idx[q])) return false;   // The stage-2 set must match the selection rule applied to the stage-1 scores
  return fin(x.scores) && fin(x.surv) && fin(x.p10) && x.scenarios === q.S && x.days === q.days && x.lanes === q.S * n * T.task.I && typeof x.ms === 'number' && x.ms > 0 && x.ms < 600000;
}
async function device(gpu) {
  if (gpu && !gpu.fallback) { const real = gpu.cuda === true;
    return { kind: real ? 'pc_gpu' : 'cpu_test_worker', label: gpu.s2 ? `${real ? String(gpu.device).replace(/^NVIDIA GeForce /, '') : 'CPU test worker'} screening + Stage 2 (${Math.round(gpu.ms + gpu.s2.ms)} ms) + server engine verification` : `${real ? String(gpu.device).replace(/^NVIDIA GeForce /, '') : 'CPU test worker'} screening (${Math.round(gpu.ms)} ms) + server engine verification`,
      stage2_ms: gpu.s2 ? gpu.s2.ms : null, total_ms: gpu.s2 ? Math.round((gpu.ms + gpu.s2.ms) * 10) / 10 : gpu.ms,
      gpu_device: gpu.device, gpu_ms: gpu.ms, gpu_lanes: gpu.lanes, gpu_scenarios: gpu.scenarios, dtype: gpu.dtype, task: gpu.task,
      reason: gpu.s2 ? `غربلة ${gpu.configs} تركيبة × ${gpu.scenarios} سيناريو ثم أفضل ${gpu.s2.idx.length} × ${gpu.s2.scenarios} سيناريو على ${gpu.device}، ثم تحقق أفضل 3 والفائزة بمحرك ليوا الدقيق وبطل الجيل 8093 على الخادم` : `غربلة ${gpu.configs} تركيبة × ${gpu.scenarios} سيناريو على ${gpu.device}، ثم تحقق المتأهلين بمحرك ليوا الدقيق وبطل الجيل 8093 على الخادم` }; }
  return { kind: 'server_cpu', label: 'Server CPU Fallback', gpu_worker: gpuOnline() ? 'online' : 'offline', gpu_last_seen_s: GPU.seen ? Math.round((Date.now() - GPU.seen) / 1000) : null,
    reason: !gpuOnline() && GPU.outdated && Date.now() - GPU.outdated.at < 60000 ? `عامل GPU على ${GPU.outdated.device} بنسخة قديمة (${GPU.outdated.version})؛ أعد تشغيل الأمر لسحب ${GPU_VER}` : gpu && gpu.fallback === 'claim_timeout_5s' ? 'عامل GPU لم يستلم المهمة خلال 5 ثوانٍ؛ نُفّذت الغربلة على معالج الخادم' : gpu && gpu.fallback === 'result_timeout' ? 'عامل GPU لم يُعد النتيجة في الوقت؛ نُفّذت الغربلة على معالج الخادم' : gpu && gpu.fallback === 'invalid' ? 'نتيجة عامل GPU لم تجتز الفحص؛ نُفّذت الغربلة على معالج الخادم' : 'عامل GPU لـ testrimth غير متصل؛ نُفّذت الغربلة على معالج الخادم' };
}
// ── Plans chosen in earlier studies, by zone centre: the guess for the verification that runs during the GPU wait ──
const PLANS_F = path.join(DATA, 'cache', 'gpu_picks.json'); let PLANS = []; try { PLANS = JSON.parse(fs.readFileSync(PLANS_F, 'utf8')); } catch { }
const planKey = c => c ? [c.mix.slice().sort().join('+'), c.layout, c.spacing, c.amend].join('|') : '';
const zoneCentre = z => z && (Array.isArray(z.polygon) ? z.polygon.reduce((a, p) => [a[0] + p[0] / z.polygon.length, a[1] + p[1] / z.polygon.length], [0, 0]) : z.center) || null;
function rememberPlan(z, pick) { const c = zoneCentre(z); if (!c) return; PLANS.push({ c: c.map(v => +(+v).toFixed(5)), p: pick, at: Date.now() }); PLANS = PLANS.slice(-400);
  try { fs.mkdirSync(path.dirname(PLANS_F), { recursive: true }); fs.writeFileSync(PLANS_F + '.tmp', JSON.stringify(PLANS)); fs.renameSync(PLANS_F + '.tmp', PLANS_F); } catch (e) { console.error('plans', e.message); } }
function guessPlans(z, keys) {   // nearest earlier study first, then the plans that win most often; only plans this zone can run
  if (!Array.isArray(keys) || !keys.length) return []; const c = zoneCentre(z), have = new Map(keys.map(k => [planKey(k), k])), out = [], add = p => { const k = have.get(planKey(p)); if (k && !out.includes(k)) out.push(k); };
  if (c) PLANS.map(x => [Math.hypot(x.c[0] - c[0], (x.c[1] - c[1]) * 0.92), x.p]).sort((a, b) => a[0] - b[0]).slice(0, 3).forEach(x => add(x[1]));
  const n = new Map(); for (const x of PLANS) n.set(planKey(x.p), (n.get(planKey(x.p)) || 0) + 1); [...n.entries()].sort((a, b) => b[1] - a[1]).forEach(([k]) => { const q = have.get(k); if (q) add(q); });
  [{ mix: ['rimth', 'thumam', 'arta', 'nakhl'], layout: 'rows', spacing: 1, amend: 'none' }, { mix: ['ghaf', 'samr', 'arta', 'nakhl'], layout: 'free', spacing: 0.8, amend: 'none' }].forEach(add);
  return out.slice(0, 2); }
// -- Background jobs: one job at a time (the server has two cores shared with live services) --
const JOBS = new Map(), QUEUE = []; let RUNNING = null;
function newJob(req, title) {
  const id = crypto.randomBytes(8).toString('hex'), j = { id, status: 'queued', created: Date.now(), req, title, progress: null, op: 0 }; j.stopP = new Promise(ok => { j.stop = ok; });
  JOBS.set(id, j); QUEUE.push(j); pump(); return j;
}
const stopped = () => Object.assign(new Error('cancelled'), { code: 'cancelled' });
function cancelJob(j) {
  if (j.status !== 'queued' && j.status !== 'running') return false;
  const was = j.status; j.status = 'cancelled'; const k = QUEUE.indexOf(j); if (k >= 0) QUEUE.splice(k, 1);
  if (was === 'running') { if (j.warm) Atomics.store(CANCEL, 0, j.warm); if (j.op) Atomics.store(CANCEL, 0, j.op); gpuCancel(); } else j.req = null;   // the running slot is released by pump() as soon as the current run ends (well under a second)
  j.stop(); console.log('job cancelled', j.id, was); return true;
}
// Runs one engine operation for a job; a job cancelled before or during it ends with 'cancelled'
async function jobOp(j, op, extra, ms, onp) {
  if (j.status === 'cancelled') throw stopped();
  const P = nn(op, extra, ms, onp); j.op = nn.last;
  try { return await P; } catch (e) { if (j.status === 'cancelled') throw stopped(); throw e; } finally { j.op = 0; }
}
const orStop = (j, P) => Promise.race([P, j.stopP.then(() => { throw stopped(); })]);   // for network waits (weather, language model), which can simply be left behind
function jobView(j) {
  if (j.status === 'cancelled') return { status: 'cancelled', error: ERR_AR.cancelled, job_id: j.id };
  if (j.status === 'done') return j.result;
  if (j.status === 'failed') return { status: j.code, error: ERR_AR[j.code] || 'فشل تشغيل الشبكة العصبية أو المحرك — لا توجد نتيجة', job_id: j.id };
  return { status: j.status, job_id: j.id, position: j.status === 'queued' ? QUEUE.indexOf(j) + 1 : 0, progress: j.progress, preview_ready: !!j.preview, preview_receipt: j.preview ? j.preview.receipt_id : null, place: j.place || null, zone: j.place ? j.zoneShow : null };
}
// ── Advisory R&D lab (additive): runs after the verified answer is delivered, one at a time, always yielding to user jobs ──
const ADVISOR = require('./advisor.js');
let LAB_CHAIN = Promise.resolve(), LAB_WAITING = 0;
const idle = async () => { while (RUNNING || QUEUE.length) await new Promise(ok => setTimeout(ok, 300)); };
function scheduleLab(j, rc) {
  if (LAB_WAITING >= 3) { j.lab = { status: 'none', reason: 'busy' }; return; }
  j.lab = { status: 'pending' }; LAB_WAITING++;
  const lang = j.lang, jid = j.id;
  LAB_CHAIN = LAB_CHAIN.then(async () => {
    const t = Date.now();
    try { const out = await Promise.race([ADVISOR.runLab({ rc, lang, nn, idle }), new Promise(ok => setTimeout(() => ok('timeout'), 90000))]);
      if (out === 'timeout' || !out) { j.lab = { status: 'none', reason: out === 'timeout' ? 'timeout' : 'not_applicable' }; console.log('lab', jid, j.lab.reason); }
      else { j.lab = { status: 'ready', lab: out }; console.log('lab', jid, JSON.stringify({ ms: Date.now() - t, tested: out.tested, top: out.top.map(x => x.id + ':' + x.effectiveness_vs_standard_pct), live: out.live.sources.map(s => s.status).join('/') })); }
    } catch (e) { console.error('lab', jid, e.message); j.lab = { status: 'none', reason: 'error' }; }
    finally { LAB_WAITING--; } });
}
async function pump() {
  if (RUNNING || !QUEUE.length) return; const j = RUNNING = QUEUE.shift(); j.status = 'running';
  try {
    await ready; if (!META) { const e = new Error('sandbox_not_ready'); e.code = 'sandbox_not_ready'; throw e; }
    j.progress = { stage: 0, label: 'جلب الطقس الحي لليوا', done: 0, total: 1 };
    const T0 = Date.now(), TL = {}; TL.queued_ms = T0 - j.created;   // per-step timing log
    try { j.req.forecast = await orStop(j, forecast()); } catch (e) { if (e.code === 'cancelled') throw e; console.error('forecast', e.message); j.req.forecast = null; } TL.weather_ms = Date.now() - T0;
    if (j.req.zone && !j.req.zone.parts) { j.progress = { stage: 0, phase: 'cover', label: 'رصد الأشجار القائمة من صورة القمر الصناعي', done: 0, total: 1 }; const t = Date.now(); let s = null; delete j.req.zone.trees;   // one point per existing tree; on any failure the study continues with the cover-area estimate
      try { s = await orStop(j, TREES.ensure(j.req.zone, { gpu: canopyGpu(j) })); if (s.ok) j.req.zone = Object.assign({}, j.req.zone, { trees: TREES.VERSION }); } catch (e) { if (e.code === 'cancelled') throw e; console.error('trees', e.message); } TL.trees_ms = Date.now() - t; if (s && (s.tiles || s.gpu || !s.ok)) console.log('trees', JSON.stringify(s)); if (s && s.gpu) TL.trees_gpu = s.gpu.blocks != null ? { blocks: s.gpu.blocks, worker_ms: s.gpu.ms, fetch_ms: s.gpu.fetch_ms, detect_ms: s.gpu.detect_ms } : s.gpu; if (j.status === 'cancelled') throw stopped(); }
    else j.progress = { stage: 0, phase: 'cover', label: 'فحص الغطاء الشجري القائم', done: 0, total: 1 };   // road corridors use the 10 m cover mask
    let gpu = null;
    if (gpuOnline()) { let t = Date.now(); const pr = await jobOp(j, 'prep', { req: j.req }, 120000); TL.gpu_prep_ms = Date.now() - t; t = Date.now();
      // while the GPU ranks every plan, the processor verifies the plan most likely to win (from earlier studies nearby); its finished runs are reused only if the GPU picks that plan
      const guess = pr && pr.task ? guessPlans(j.req.zone, pr.keys) : [], WM = guess.length ? { at: Date.now(), p: null } : null; if (WM) { WM.first = new Promise(ok => { WM.ok1 = ok; }); WM.p = nn('warm', { req: j.req, guess }, 600000, p => { if (p && p.warmed === planKey(guess[0])) WM.ok1(); else if (p && p.stage != null && p.warm_of === planKey(guess[0])) { WM.prog = p; if (WM.wait) j.progress = p; } }); } if (WM) { WM.id = nn.last; j.warm = WM.id; WM.p.then(() => { WM.end = Date.now(); }, () => { WM.end = Date.now(); }); }
      const stopWarm = async gp => { if (!WM) return; const top = gp && gp.s2 && Array.isArray(gp.s2.idx) ? gp.s2.idx.slice(0, 3).map(k => pr.keys[k]) : [], same = top.some(k => k && planKey(k) === planKey(guess[0]));
        TL.warm_guess = planKey(guess[0]); TL.warm_hit = same; const w0 = Date.now(); if (same && j.status !== 'cancelled') { WM.wait = true; j.progress = WM.prog || { stage: 3, label: 'التحقق من الخطة الفائزة بالمحرك الدقيق على المعالج', done: 0, total: 1 }; } if (same && j.status !== 'cancelled') await Promise.race([WM.first, WM.p.catch(() => { })]); Atomics.store(CANCEL, 0, WM.id); await WM.p.catch(() => { }); TL.warm_ms = (WM.end || Date.now()) - WM.at; TL.warm_wait_ms = Date.now() - w0; j.warm = 0; };
      try { if (pr && pr.task) { gpu = await gpuDispatch(Object.assign({ client_ip: j.ip || null }, pr.task), p => { j.progress = p; }); if (j.status === 'cancelled') throw stopped(); if (gpu && gpu.lost) throw Object.assign(new Error('gpu lost: ' + gpu.lost), { code: 'gpu_expired' }); if (gpu && !gpu.fallback) { gpu.calibration = pr.task.calibration || null; j.req.gpu = gpu; } TL.gpu_roundtrip_ms = Date.now() - t; } } finally { await stopWarm(gpu); } }
    j.req.device = await device(gpu); j.t = { gpu_done_ms: Date.now() - j.created };
    const title = j.title || 'أفضل تركيبة أنواع';
    // [single-shot] No preliminary preview: the GPU result goes straight to full verification and the final output is shown once
    let t1 = Date.now(); const out = await jobOp(j, 'job', { req: Object.assign({}, j.req, { mode: 'full' }) }, 30 * 60000, p => { j.progress = p; }); TL.server_job_ms = Date.now() - t1;
    if (out.error) { const e = new Error(out.error); e.code = out.error; throw e; }
    const rc = out.receipt; if (out.pick) rememberPlan(j.req.zone, out.pick);
    if (!receiptOk(rc)) { const e = new Error('receipt checksum failed'); e.code = 'receipt_invalid'; throw e; }
    saveReceipt(rc); j.progress = { stage: 6, label: 'كتابة التقرير والتحقق من أرقامه', done: rc.scenarios_tested, total: rc.scenarios_tested };
    // Fast path: the first answer uses the receipt-backed deterministic report (no language-model wait); the model's wording is
    // prepared in the background, checked by the same verification gate, and offered at /api/job/<id>/narration
    t1 = Date.now(); const NR = deterministicNarration(rc, facts(rc)); TL.narrate_ms = Date.now() - t1; console.log('timing', j.id, JSON.stringify(TL));
    let resp = buildResponse(rc, NR, j.title || (rc.mode === 'open_species_auto_discovery' ? 'أفضل تركيبة أنواع' : 'خطة بأنواع محددة'));
    j.t.final_ms = Date.now() - j.created; resp.timing = Object.assign({}, j.t); if (j.preview) resp.replaces_preview = j.preview.receipt_id;
    let why = verifyGate(resp, rc);
    if (why && NR.source !== 'deterministic') {   // receipt-backed fallback: rebuild the report from the receipt alone and check it again
      console.error('gate rejected narrated report, retrying deterministic', JSON.stringify({ job: j.id, receipt: String(rc.checksum || '').slice(0, 16), mismatch: why }));
      const R2 = buildResponse(rc, deterministicNarration(rc, facts(rc)), j.title || (rc.mode === 'open_species_auto_discovery' ? 'أفضل تركيبة أنواع' : 'خطة بأنواع محددة'));
      R2.timing = resp.timing; if (resp.replaces_preview) R2.replaces_preview = resp.replaces_preview; const why2 = verifyGate(R2, rc); if (!why2) { resp = R2; why = null; } else why = why2; }
    if (why) { console.error('gate rejected', JSON.stringify({ job: j.id, receipt: String(rc.checksum || '').slice(0, 16), checksum: rc.checksum, mismatch: why })); const e = new Error(why); e.code = 'verification_failed'; throw e; }
    if (j.place) { resp.place = j.place; resp.zone = rc.request.zone; }
    if (j.edit) resp.edit = Object.assign({}, j.edit, { to: planSnap(rc), balance: rc.species_balance || null });
    if (j.req.qa) { j.progress = { stage: 6, label: 'الإجابة عن السؤال من إيصال المقطع التمثيلي', done: rc.scenarios_tested, total: rc.scenarios_tested };
      resp.qa = Object.assign({ question: j.req.qa.question, route: j.place ? 'named_place' : 'general_transect', simulation_receipt: receiptCard(rc) }, await orStop(j, answerFromReceipt(rc, j.req.qa.question, j.req.qa.msgs))); }
    if (j.status === 'cancelled') throw stopped();
    j.result = resp; j.status = 'done'; j.doneAt = Date.now();
    if (!j.req.qa) scheduleLab(j, rc);
    if (!j.req.qa) { j.narr = { status: 'pending' }; const lang = j.lang, title = resp.title, jid = j.id;
      narrate(rc, lang).then(N => { if (!N || N.source === 'deterministic') { j.narr = { status: 'none' }; return; }
        const R = buildResponse(rc, N, title), bad = verifyGate(R, rc);
        if (bad) { console.error('gate rejected background narration', JSON.stringify({ job: jid, receipt: String(rc.checksum || '').slice(0, 16), mismatch: bad })); j.narr = { status: 'none' }; return; }
        j.narr = { status: 'ready', narration: R.study.narration }; }).catch(e => { console.error('background narration', e.message); j.narr = { status: 'none' }; }); }
  } catch (e) { if (j.status !== 'cancelled') { j.status = 'failed'; j.code = e.code || 'simulation_failed'; console.error('job', j.id, j.code, e.message); } }
  RUNNING = null; j.req = null; setImmediate(pump);
}
setInterval(() => { const now = Date.now(); for (const [k, j] of JOBS) if (now - j.created > 6 * 3600e3) JOBS.delete(k); }, 600e3).unref();

// -- Grounded local reply when the language model is unavailable (daily usage limit): from species data and engine rules only --
const SPX = (() => { try { return require('./snap/liwa/species.js').SPECIES; } catch { return []; } })();
function localAnswer(q) {
  const n = OSM.norm(q), head = 'خدمة الصياغة اللغوية غير متاحة الآن (بلغت حد الاستخدام اليومي)، فهذا رد مباشر من بيانات المحرك:\n';
  const sp = SPX.find(S => { const a = OSM.stripAl(OSM.norm(String(S.ar).split('/')[0].trim())); return a.length >= 3 && n.includes(a); });
  if (sp) return head + brief(`${sp.ar} (${sp.sci}) ${RAINFED_KEYS.has(sp.key) ? 'نوع محلي يعيش بلا ري بعد التأسيس' : 'يحتاج ريًا دائمًا بالتنقيط'}.`, [`يتحمل ملوحة التربة حتى ${sp.salTol} dS/m والحرارة حتى ${sp.heatTol}°م`, `يصل ارتفاعه إلى ${sp.hMax} م وجذوره حتى ${sp.rootMax} م`, sp.toxic ? 'سام إذا أُكل: بعيدًا عن المدارس ومناطق الرعي' : sp.sandbox_addition ? 'إضافة في نسخة الاختبار لم يُدرَّب عليها الجيل 8093' : null]);
  if (AES_Q.test(n)) return head + aesPlanText();
  if (ROAD_PQ.test(n)) return head + roadPlanText(null);
  if (DUNE_Q.test(n)) return head + dunePlanText(null);
  if (SOIL_Q.test(n)) return head + brief('الأشجار المحلية تُزرع في رمل الموقع دون خلط، والشجيرات المزهرة تحتاج خلطة حفرة في الرمل.', ['خلطة الحفرة: 60٪ رمل الموقع + 25٪ تربة طينية/طميية + 15٪ سماد عضوي متحلل', 'على التربة الطميية المتماسكة تُزرع الزهريات مباشرة دون خلط']);
  if (IRR_Q.test(n)) return head + brief('الأنواع المحلية تعيش بلا ري بعد سنتي التأسيس، والنخيل والزهريات تحتاج تنقيطًا دائمًا.', ['التأسيس بالصهاريج حتى 40 لتر للنبتة يوميًا بعيدًا عن شبكة الري', 'النخيل 30 لتر يوميًا ثم 50 لتر صيفًا', 'الزهريات 10 لتر يوميًا أول 120 يومًا ثم بحسب الحاجة']);
  return head + brief('أستطيع الإجابة عن تشجير ليوا (قطاع مزيرعة): الأنواع، الري، التربة، حماية الطرق، وتثبيت الكثبان.', ['اكتب «ارسم» مع اسم مكان أو شارع لتشغيل المحاكاة على الخريطة']);
}
const RAINFED_KEYS = (() => { try { return new Set([...require('./snap/liwa/species.js').RAINFED]); } catch { return new Set(); } })();
async function answer(msgs, lang) { try { return await answerLLM(msgs, lang); } catch (e) {
  console.error('answer fallback', e.code || '', String(e.message).slice(0, 80));
  const q = msgs[msgs.length - 1].content; return { status: 'ok', reply: noEmoji(localAnswer(q)), in_model: true, grounded: true, route: 'local_fallback' }; } }
async function answerLLM(msgs, lang) {
  await ready; let L = {}; try { L = await getLiwa('live'); } catch { }
  const k = L.kpis || {};
  const live = L.date ? `حالة ليوا الحية (مجمّدة، قراءة فقط): التاريخ ${L.date}، مزروع ${k.planted}، حي ${k.alive}، بقاء ${Math.round((k.surv || 0) * 1000) / 10}٪، تثبيت الكثبان ${k.dunesStab}٪، خفض زحف الرمل ${k.driftRed}٪، أسباب الموت: ${Object.entries(L.causes || {}).filter(e => e[1]).map(([a, b]) => (CAUSE_AR[a] || a) + ' ' + b).join('، ')}.` : 'حالة ليوا الحية غير متاحة الآن.';
  const sheet = (META && META.sheet) || '', bud = (META && META.budget) || {}, sweep = `بطل الشبكة العصبية: الجيل ${META && META.gen}. عند عدم تحديد نوع يمسح النظام ${META && META.combos_open} تركيبة أنواع، ثم يرتب GPU أفضلها ويتحقق المحرك الدقيق على الخادم من أفضل ${bud.s3Top || 3} في ${bud.verify || bud.final} سيناريو طبقي لكل منها (كل نوافذ المناخ التاريخية بالتساوي، ومضاعفات تربة، و15٪ أزمات قسرية)، وتُجمّع نتائج كل موقع من تشغيلات الفائزة نفسها.`, allow = allowedSet([sheet, live, sweep, RULES_SHEET()]);
  let conv = [{ role: 'system', content: SYS_QA + '\n\n[ورقة حقائق المحرك]\n' + sheet + '\n' + sweep + '\n\n' + RULES_SHEET() + '\n\n[حالة ليوا الحية]\n' + live }, ...msgs];
  for (let i = 0; i < 2; i++) {
    const o = await groq(withLang(conv, lang), 1800); const reply = noEmoji(o.reply).slice(0, 1600);
    const bad = unverified(reply, allow);
    if (!bad.length && reply) return { status: 'ok', reply, in_model: o.in_model !== false && !/خارج نموذج الفيزياء/.test(reply), grounded: true };
    conv = conv.concat([{ role: 'assistant', content: JSON.stringify(o) }, { role: 'user', content: `رُفض الرد: أرقام غير موجودة في الورقتين: ${bad.join('، ')}. أعد الإجابة بأرقام الورقتين فقط أو بلا أرقام.` }]);
  }
  const e = new Error('unverifiable answer'); e.code = 'verification_failed'; throw e;
}

// -- Question router: follow-up on the active plan, a general field question (representative segment), system, or out of scope --
const OOS_REPLY = 'هذا العامل خارج نموذج الفيزياء المحاكى. أستطيع الإجابة عن تشجير كثبان ليوا (قطاع مزيرعة): الري والماء الجوفي والملوحة وزحف الرمال والمصدات والأنواع والمواسم، أو تشغيل خطة على منطقة ترسمها.';
const DOMAIN = /(دفل|ياسمين|بلوميريا|خلط|تربه|تربة|طمي|سماد|ورد|زهر|مزهر|جهنمية|سدر|تجميل|جمالي|يرش|نرش|مثبت|تثبيت|جريد|سعف|سياج|شبك|مصد|قشرة|تجهيز|ري|نسقي|يسقي|سقي|سقاية|ماء|مياه|مايه|ميه|تنقيط|رمل|رمال|زحف|كثب|كثيب|طعس|نفود|شارع|شوارع|طريق|طرق|ملوح|ملح|مصد|مصدات|سياج|سعف|رياح|ريح|هب[ّو]?ات?|غاف|سمر|رمث|ثمام|أرطى|ارطى|نخل|نخيل|تشجير|شجر|أشجار|زراع|شتل|تربة|جوفي|بئر|آبار|تصحر|ليوا|مزيرع|غطاء|تباعد|صفوف|صف |حرارة|مناخ|جفاف|ظل|تثبيت|انجراف|غبار|عاصفة|أمطار|مطر|ملحي|تبخر)/;
// Representative segment for a Mzaira'a road and dunes: cell 23.1313, 53.7558, 100 m from the road, highest sand drift among road cells (0.83), groundwater 39 m and salinity 5.5 dS/m; the square is 300 m upwind (wind toward 155.7 deg)
const TRANSECT = { shape: 'square', center: [23.13377, 53.75460], half_m: 400 };
const TRANSECT_POLY = (() => { const [la, lo] = TRANSECT.center, h = TRANSECT.half_m, dy = h / 111320, dx = h / (111320 * Math.cos(la * Math.PI / 180)); return { shape: 'polygon', polygon: [[la + dy, lo - dx], [la + dy, lo + dx], [la - dy, lo + dx], [la - dy, lo - dx]].map(p => p.map(v => +v.toFixed(6))) }; })();
const TRANSECT_TITLE = 'مقطع تمثيلي: طريق مزيرعة والكثبان أعلى الريح';
const SYS_RQA = `أنت «رِمْث»، مساعد تقني لتشجير كثبان ليوا (قطاع مزيرعة). ستصلك «حقائق إيصال المحاكاة» من تشغيل حقيقي للشبكة العصبية (بطل الجيل 8093) والمحرك الفيزيائي لليوا، ثم سؤال المستخدم.
اكتب فقرة افتتاحية من جملتين أو ثلاث تجيب السؤال مباشرة: ما الذي يفعله المستخدم وبأي ترتيب (مثلًا: الري بالتنقيط لكل شتلة بجرعات تتغير مع المواسم، أو مصد رواد أعلى الريح ثم حزام انتقالي ثم لب أشجار محمي)، مع رقم أو رقمين حاسمين من الحقائق فقط.
ستُلحق التفاصيل (الصفوف والجداول والإجمالي) آليًا بعد فقرتك، فلا تكررها.
قواعد صارمة: لا تستخدم أي رقم غير موجود حرفيًا في الحقائق. خفض زحف الرمل محسوب بنموذج الانجراف في المحرك (طاقة الانجراف × عدم التثبيت × عدم الحماية) وهو قيمة للخطة كلها، وتثبيت الكثبان قيمة أخرى مستقلة؛ لا تخلط بينهما. لا رموز تعبيرية، بلا Markdown.
أعد JSON فقط: {"lead":""}`;
function receiptCard(rc) {
  return { receipt_id: rc.checksum.slice(0, 16), checksum: rc.checksum.slice(0, 12), champion_gen: rc.champion_gen, created_at: rc.created_at, device: rc.device ? rc.device.label : null,
    scenarios_tested: rc.scenarios_tested, zone: rc.request && rc.request.zone ? rc.request.zone.shape : null, totals: rc.totals || null, drift_red_pct: rc.drift_red_pct, dunes_stab_pct: rc.dunes_stab_pct };
}
const IRR_Q = /(ري|نسقي|يسقي|سقي|سقاية|ماء|مياه|مايه|ميه|تنقيط|ملوح|جوفي|بئر|آبار)/;
function receiptDetails(rc, irrigation) {   // Details are deterministic from the receipt: the language model does not write them
  const L = [], O = rc.operations, b = rc.baseline;
  for (const r of (rc.rows || [])) if (r.plots_planted) L.push(`- الصف ${r.row} (${r.role_ar}): ${r.species_ar.join(' و')}، ${r.seedlings_total} شتلة، تباعد ${r.plant_spacing_m.join(' و')} م، ماء ${r.water_m3_day} م³ يوميًا، الماء الجوفي على عمق ${r.gwd_m} م بملوحة ${r.gwec_ds_m} dS/m.`);
  if (irrigation && O) { L.push('جدول الري لكل شتلة (من محاكاة المحرك على الطقس الحي):');
    for (const ir of O.irrigation) { if (!ir.ranges.length) { L.push(`- الصف ${ir.row}: ${ir.note || 'لا ري'}`); continue; }
      L.push(`- الصف ${ir.row}: ` + ir.ranges.map(g => `${g.from} إلى ${g.to}: ${g.l_per_seedling_day} لتر للشتلة يوميًا (${g.m3_day} م³)`).join('؛ ') + '.');
      if (ir.annual_avg) L.push(`  متوسط 5 سنوات ${ir.annual_avg.l_per_seedling_day} لتر للشتلة يوميًا (${ir.annual_avg.m3_day} م³)؛ حسب السنة: ${(ir.profile || []).map(q => `س${q.year} ${q.l_per_seedling_day} لتر ${q.cadence ? q.cadence.ar : ''}`).join('، ')}.`); }
    if (O.irrigation_regime) L.push(`نظام التأسيس: ${O.irrigation_regime.ar}.`); }
  if (!irrigation && rc.seedling_layout) { const gc = {}; for (const q of rc.seedling_layout.plots) gc[q.geometry_ar] = (gc[q.geometry_ar] || 0) + 1;
    L.push(`شكل الزراعة داخل القطع: ${Object.entries(gc).map(([k, v]) => k + ' في ' + (v === 1 ? 'قطعة واحدة' : v === 2 ? 'قطعتين' : v <= 10 ? v + ' قطع' : v + ' قطعة')).join('، ')} (يُختار من تضاريس كل قطعة وزحف الرمل واتجاه الريح؛ المحرك يحاكي القطعة 50×50 م لا الهندسة داخلها).`); }
  if (rc.totals) L.push(`الإجمالي: ${rc.totals.rows} صفوف، ${rc.totals.seedlings} شتلة، طلب ماء ${rc.totals.water_m3_day} م³ يوميًا.`);
  L.push(`نتيجة الخطة كلها في المحرك: خفض زحف الرمل ${rc.drift_red_pct}٪ (المرجعية ${b.drift_red_pct}٪)، تثبيت الكثبان ${rc.dunes_stab_pct}٪ (المرجعية ${b.dunes_stab_pct}٪)، متوسط البقاء ${rc.survival_pct}٪، ماء ${rc.water_m3_per_site} م³ لكل موقع (المرجعية ${b.water_m3_per_site} م³).`);
  const fm = O && O.wind && O.wind.measures ? O.wind.measures.filter(m => m.in_model === false) : [];
  if (fm.length) L.push('إجراءات ميدانية مساندة خارج المحاكاة: ' + fm.map(m => m.ar.replace(/ — إجراء ميداني خارج نموذج الفيزياء المحاكى$/, '')).join('؛ ') + '.');
  return L.join('\n');
}
function receiptLead(rc, irrigation) {   // The opening is computed from the receipt (more precise than the language model's wording)
  const R = (rc.rows || []).filter(r => r.plots_planted), mm = a => a.length ? [Math.min(...a), Math.max(...a)] : null, rng = (v, u) => v ? (v[0] === v[1] ? `${v[0]} ${u}` : `${v[0]} إلى ${v[1]} ${u}`) : '';
  const gwd = mm(R.map(r => r.gwd_m)), ec = mm(R.map(r => r.gwec_ds_m));
  if (irrigation) { const O = rc.operations, l = O ? mm(O.irrigation.flatMap(ir => ir.ranges.map(g => g.l_per_seedling_day))) : null;
    return `أفضل طريقة لسقي هذه الخطة هي الري الموضعي لكل شتلة بجرعة يومية تتغير مع المواسم كما حسبها المحرك على الطقس الحي${l ? `، من ${rng(l, 'لتر')} للشتلة يوميًا بحسب الصف والفترة` : ''}، وبإجمالي ${rc.totals ? rc.totals.water_m3_day : ''} م³ يوميًا للخطة. الماء الجوفي هنا على عمق ${rng(gwd, 'م')} وملوحته ${rng(ec, 'dS/m')}، والجدول التالي يحدد جرعة كل صف وفترتها.`; }
  const roles = [...new Set(R.map(r => r.role_ar))];
  return `يُوقف زحف الرمال بصفوف متتالية عمودية على الريح: ${roles.join(' ثم ')}. في هذه المحاكاة خفّضت الخطة زحف الرمل ${rc.drift_red_pct}٪ مقابل ${rc.baseline.drift_red_pct}٪ في الخطة المرجعية، بطلب ماء ${rc.totals ? rc.totals.water_m3_day : ''} م³ يوميًا.`;
}
const PREP_Q = /(رش|يرش|نرش|مثبت|تثبيت التربة|جريد|سعف|سياج|شبك|مصد|قشرة|تجهيز|مباشر)/;
function prepAnswer(rc) {   // Spray versus direct planting and windbreaks: from the engine comparison in the same receipt
  const G = rc.ground_prep; if (!G) return null; const Q = G.quantities, L = [];
  L.push(`اختار المحرك لهذه المنطقة: ${G.chosen_ar}. القاعدة: ${G.rule}، والعتبات: بقاء ${G.thresholds.survival_pct}٪ على الأقل، وخفض زحف الرمل ${G.thresholds.drift_red_pct_min}٪ وتثبيت الكثبان ${G.thresholds.dunes_stab_pct_min}٪ على الأقل (الخطة المرجعية).`);
  L.push(`مقارنة ${G.options.length > 1 ? 'الخيارات الأربعة' : 'الخيار المتاح'} على ${G.options[0].scenarios} سيناريو طبقي لكل خيار (نفس الأنواع والتوزيع):`);
  for (const o of G.options) L.push(`- ${o.ar}: البقاء ${o.survival_pct}٪، خفض زحف الرمل ${o.drift_red_pct}٪، تثبيت الكثبان ${o.dunes_stab_pct}٪، الكلفة ${o.cost_aed_per_site} درهم لكل قطعة — ${o.passes ? 'يجتاز' : 'لا يجتاز'}.`);
  L.push('سبب الاختيار: ' + G.why.join('؛ ') + '.');
  if (Q.spray_ha) L.push(`مساحة الرش ${Q.spray_ha} هكتار (${Q.spray_m2} م²)` + (Q.spray_schedule.length ? '، مواعيد الرش: ' + Q.spray_schedule.map(x => `${x.species_ar} يوم ${x.spray_on} قبل الزراعة من ${x.plant_from}`).join('، ') : '') + '.');
  if (Q.fence_m) L.push(`مصدات جريد/شبك: ${Q.fence_m} متر طولي على ${Q.fenced_plots} قطعة (${Q.fence_basis}).`);
  L.push(G.spray_model.ar + '.');
  return L.join('\n');
}
const ROAD_Q = /(طريق|طرق|شارع|شوارع|الشارع|الطريق|مبنى|مباني|منشآت|بيوت|رؤية|تقاطع)/;
function roadAnswer(rc) { const R = rc.road_protection, I = rc.infrastructure; if (!R && !I) return null; const L = [];
  if (R && !roadOn(R) && R.status === 'out_of_reach') L.push(`توجد ${km(R.exposed_length_m)} كم من الطرق المعرّضة للرمل حول المنطقة، لكن ${R.covered_length_m ? `${R.covered_length_m} م فقط منها تقع` : 'لا مقطع منها يقع'} ضمن ${R.plan_reach_m} م باتجاه الريح من الشتلات والمصدات${R.min_covered_m ? ` (الحد الأدنى ${R.min_covered_m} م)` : ''}، فلا تُحسب نسبة حماية. لتغطية الطريق مدّ منطقة الرسم نحوه من الجهة المواجهة للريح. يُقيَّم نجاح الخطة بتثبيت الكثبان وبقاء الشتلات.`);
  else if (R && !roadOn(R)) L.push(`لا يوجد طريق معرّض للرمل في نطاق التأثير: ${R.road_length_m ? `${R.road_length_m} م من الطرق داخل المنطقة أو حتى ${R.buffer_m || 150} م أسفل الريح منها، لكن لا مقطع منها فوق عتبة الرمل النشط ويقع خلف المنطقة في اتجاه الريح` : 'لا طرق داخل المنطقة ولا أسفل الريح منها'}. لذلك يُقيَّم نجاح الخطة بتثبيت الكثبان وبقاء الشتلات فقط.`);
  else if (R) { L.push(`حماية الطرق في هذه الخطة (من الإيصال ${rc.checksum.slice(0, 16)}، الجيل ${rc.champion_gen}): خفض الرمل الواصل إلى الطرق ${R.reduction_pct}٪ في المتوسط، وبين ${R.p10_reduction_pct}٪ و${R.p90_reduction_pct}٪ عبر ${R.scenarios} سيناريو طبقي.`);
    L.push(`طول الطرق المقيسة ${R.road_length_m} م، منها ${R.exposed_length_m != null ? R.exposed_length_m : R.threatened_length_m} م معرّضة للرمل في ممر الريح نحو الطريق (فوق عتبة الرمل النشط ${R.active_sand_threshold})${R.covered_length_m != null ? `؛ تمت حماية ${km(R.covered_length_m)} كم من أصل ${km(R.exposed_length_m)} كم معرّضة (المقاطع الواقعة ضمن ${R.plan_reach_m} م باتجاه الريح من الشتلات والمصدات)، والنسبة محسوبة عليها` : ''}${R.target_pct != null ? `، والهدف ${R.target_pct}٪ (${R.meets_target ? 'محقق' : 'غير محقق'})` : ''}. مؤشر الانجراف على الطريق ${R.baseline_drift_index} بدون الخطة و${R.with_plan_drift_index} معها.`);
    for (const x of R.roads) if (x.reduction_pct != null) L.push(`- ${x.name_ar} (${x.cls_ar}، عرض تقديري ${x.width_m} م): ${x.length_m} م، خفض ${x.reduction_pct}٪.`);
    L.push('طريقة القياس: ' + R.method + '.'); }
  else L.push('لا يوجد طريق داخل المنطقة أو أسفل الريح منها ضمن نطاق التأثير، فلا يُقاس رمل واصل إلى طريق، ويُقيَّم نجاح الخطة بتثبيت الكثبان وبقاء الشتلات فقط.');
  if (I) L.push(`نطاقات الأمان: ${I.rules.building_buffer_m} م حول المباني (جذور وأساسات)، و${I.rules.road_clear_m} م من حافة الطريق، ولا زراعة ضمن ${I.rules.junction_sight_m} م من التقاطعات و${I.rules.bend_sight_m} م من المنعطفات لرؤية السائق. المباني داخل المنطقة ${I.buildings_in_zone}، والقطع المستبعدة بسببها ${I.plots_excluded}. عرض الطريق: ${I.rules.road_width}. المصدر: ${I.source}.`);
  return L.join('\n'); }
// -- Short chat replies: one direct sentence plus at most 3 points; full detail only when asked how the model works --
const HOW_Q = /(كيف يعمل|كيف تعمل|كيف يحسب|كيف تحسب|طريقه (عمل|الحساب|القياس)|شلون يحسب|شلون تحسب|المنهجيه|الخوارزميه|التفاصيل الكامله|بالتفصيل)/;
const SOIL_Q = /(تربه|خلط|خلطه|طين|طمي|سماد|حفره|حفر)/, FLOWER_Q = /(ورد|زهر|مزهر|جهنمي|دفله|ياسمين|بلوميريا)/;
const brief = (lead, pts) => [lead].concat((pts || []).filter(Boolean).slice(0, 3).map(x => '- ' + x)).join('\n');
const nf = v => typeof v === 'number' ? v.toLocaleString('en') : v;
function spCounts(rc) { const c = {}; for (const t of rc.tree_placements || []) c[t.species_ar] = (c[t.species_ar] || 0) + t.seedlings; return Object.entries(c).sort((a, b) => b[1] - a[1]); }
function briefReceipt(rc, q) {
  const n = OSM.norm(q), M = rc.mode_switch || {}, FL = M.flower, SO = M.soil, R = rc.road_protection, G = rc.ground_prep, O = rc.operations, T = rc.totals || {}, sc = spCounts(rc);
  if (SOIL_Q.test(n) && SO) { const main = Object.entries(SO.plots_by_texture).sort((a, b) => b[1] - a[1])[0];
    return brief(`التربة في هذا الموقع ${SO.texture_ar[main[0]]}${FL ? `، والغاف والأشجار المحلية تُزرع فيها دون خلط بينما تحتاج حفر ${FL.ar} خلطة` : '، وتُزرع الأنواع المحلية فيها دون خلط'}.`,
      [FL && SO.pit_mix.plots ? `خلطة حفرة ${FL.ar}: ${SO.pit_mix.sand_pct}٪ رمل الموقع + ${SO.pit_mix.loam_pct}٪ تربة طينية/طميية + ${SO.pit_mix.compost_pct}٪ سماد عضوي متحلل` : null,
       FL && !SO.pit_mix.plots ? `${FL.ar}: التربة متماسكة وتُزرع مباشرة دون خلط` : null, 'الغاف والسمر والرمث والأرطى: في تربة الموقع الأصلية دون خلط', 'نوع التربة مستنتج من بيانات نفاذية التربة في المحرك، وليس من فحص مخبري']); }
  if (FLOWER_Q.test(n) && FL) return brief(`النوع المزهر المختار هنا هو ${FL.ar} (${FL.sci}).`, [FL.why_ar, FL.safety_ar, `عدد الشتلات ${nf((sc.find(x => x[0] === FL.ar) || [0, 0])[1])} على واجهة الطريق`]);
  if (ROAD_Q.test(n) && !PREP_Q.test(n) && roadOn(R)) return brief(`الخطة تخفض الرمل الواصل إلى الطريق بنسبة ${R.reduction_pct}٪ في المتوسط.`, [`بين ${R.p10_reduction_pct}٪ و${R.p90_reduction_pct}٪ عبر ${R.scenarios} سيناريو`, `${nf(R.threatened_length_m)} م من الطرق كانت مهددة بالرمل من أصل ${nf(R.road_length_m)} م`, R.roads[0] ? `أكثر طريق مستفيد: ${R.roads[0].name_ar} (خفض ${R.roads[0].reduction_pct}٪)` : null]);
  if (PREP_Q.test(n) && G) { const alt = G.options.filter(o => o.prep !== G.chosen).sort((a, b) => b.survival_pct - a.survival_pct)[0];
    return brief(`تجهيز الأرض المختار: ${G.chosen_ar}.`, [G.why[G.why.length - 1], alt ? `أقرب بديل: ${alt.ar} ببقاء ${alt.survival_pct}٪ وكلفة ${nf(alt.cost_aed_per_site)} درهم للقطعة` : null, G.quantities.fence_m ? `طول المصدات ${nf(G.quantities.fence_m)} م` : G.quantities.spray_ha ? `مساحة الرش ${G.quantities.spray_ha} هكتار` : null]); }
  if (IRR_Q.test(n) && O) { const ir = O.irrigation.filter(x => x.ranges.length), all = ir.flatMap(x => x.ranges.map(g => g.l_per_seedling_day)), lo = Math.min(...all), hi = Math.max(...all);
    return brief(`تُسقى الشتلات بالتنقيط الموضعي بجرعة من ${nf(lo)} إلى ${nf(hi)} لتر للشتلة يوميًا في فترة التأسيس، بإجمالي ${nf(T.water_m3_day)} م³ يوميًا في المتوسط.`,
      ir.slice(0, 2).map(x => `الصف ${x.row} (${(((rc.rows || []).find(r => r.row === x.row) || {}).species_ar || []).join('، ')}): ذروة ${nf(x.peak ? x.peak.l_per_seedling_day : Math.max(...x.ranges.map(g => g.l_per_seedling_day)))} لتر للشتلة يوميًا${x.peak && x.peak.cadence && x.peak.cadence.interval_days ? ' (' + x.peak.cadence.ar + ')' : ''}${x.annual_avg ? `، ومتوسط 5 سنوات ${nf(x.annual_avg.l_per_seedling_day)}` : ''}`).concat([M.corridor && M.corridor.subline && FL ? `${FL.ar} على خط تنقيط فرعي منخفض الملوحة` : null])); }
  return brief(`${M.mode === 'aesthetic' ? 'خطة تشجير تجميلي' : 'خطة تثبيت كثبان'}: ${sc.slice(0, 3).map(([a, b]) => `${a} ${nf(b)}`).join('، ')}، ببقاء متوقع ${rc.survival_pct}٪.`,
    [`إجمالي ${nf(T.seedlings)} شتلة وماء ${nf(T.water_m3_day)} م³ يوميًا`, roadOn(R) ? `خفض الرمل الواصل إلى الطريق ${R.reduction_pct}٪` : `خفض زحف الرمل ${rc.drift_red_pct}٪ وتثبيت الكثبان ${rc.dunes_stab_pct}٪`, G ? `تجهيز الأرض: ${G.chosen_ar}` : null]);
}
async function answerFromReceipt(rc, question) {
  if (!HOW_Q.test(OSM.norm(question))) return { reply: noEmoji(briefReceipt(rc, question)), grounded: true, source: 'receipt', topic: 'brief' };
  if (ROAD_Q.test(question) && !PREP_Q.test(question) && (rc.road_protection || rc.infrastructure)) return { reply: noEmoji(roadAnswer(rc)), grounded: true, source: 'receipt', topic: 'roads' };
  if (PREP_Q.test(question) && rc.ground_prep) return { reply: noEmoji(prepAnswer(rc)), grounded: true, source: 'receipt', topic: 'ground_prep' };
  const irrigation = IRR_Q.test(question);
  return { reply: noEmoji(receiptLead(rc, irrigation) + '\n' + receiptDetails(rc, irrigation)), grounded: true, source: 'receipt', topic: irrigation ? 'irrigation' : 'layout' };
}
function loadReceipt(id) {
  if (!/^[0-9a-f]{16}$/.test(String(id || ''))) return null; const f = path.join(RCPT, id + '.json'); if (!fs.existsSync(f)) return null;
  try { const rc = JSON.parse(fs.readFileSync(f, 'utf8')); return receiptOk(rc) ? rc : null; } catch { return null; }
}

const SIZE = { small: 10, medium: 18, large: 28 };
function placeList() { const C = PLACES.catalog(); return `الشوارع والطرق المسماة المتاحة: ${C.roads.join('، ')}. والقطاعات: ${C.areas.join('، ')}.`; }
// -- Routing: a text reply is the default; no framing, simulation or map change without an explicit command ('apply it on the map') or a drawn zone --
const OFFER = 'إذا رغبت بتطبيق هذه الخطة على الخريطة في مزيرعة، اكتب «طبّقها على الخريطة».';
const AES_Q = /(تزهير|تجميل|جمالي|ورد|زهور|زهر|مزهر|جهنمي|تشجير الطرق|تشجير الشوارع)/;
const PLAN_Q = /(خطه|خطط|اقترح|اقتراح|كيف نحمي|كيف نثبت|كيف نزرع|احم|حمايه|ثبت|تثبيت|ازرع|نزرع)/;
const AES_SITE = { key: 'aes:liwa_st', kind: 'aesthetic', name_ar: 'موقع تمثيلي مستقر على شارع إليوا', short_ar: 'شارع إليوا',
  zone: { shape: 'polygon', polygon: [[23.1342, 53.7800], [23.1344, 53.7832], [23.1306, 53.7834], [23.1304, 53.7802]] },
  framing: 'موقع تمثيلي مستقر بجانب شارع إليوا (انجراف منخفض، بلا قمم كثبان، مبانٍ مجاورة) لتطبيق وضع التشجير التجميلي' };
function isApply(q) { const n = OSM.norm(q); return /(^|\s)(طبق|طبقها|طبقه|طبقيها|نفذ|نفذها|نفذه|ارسم|ارسمها|ارسمه|شغل|شغلها|اعرض|اعرضها)(\s|$)/.test(n) && /(خريط|موقع|مزيرع|اقتراح|خطه|ها(\s|$)|ه(\s|$))/.test(n); }
function aesPlanText() {
  return brief('خطة تزهير الطرق في مزيرعة: حد زهري من الجهنمية على واجهة الطريق، وأشجار ظل من الغاف أو السمر أو السدر خلفه.', [
    'النوع المزهر يُحدد من الموقع: الجهنمية افتراضيًا، والدفلة للطرق الرئيسية المكشوفة أو التربة الأملح، والياسمين الهندي فقط مع ماء عذب وممر محمي',
    `الزراعة بين ${OSM.ROAD_CLEAR_M} و35 م من حافة الطريق، بعيدًا عن التقاطعات والمزارع والمباني`,
    'حفر الزهريات في الرمل بخلطة 60٪ رمل + 25٪ طمي/طين + 15٪ سماد، والأشجار المحلية دون خلط، مع خط تنقيط منخفض الملوحة للزهريات']); }
const ROAD_PQ = /(طريق|طرق|شارع|شوارع)/, PROT_Q = /(احم|حمايه|نحمي|يحمي|زحف|رمل|رمال|تغطي|تراكم)/, DUNE_Q = /(كثب|كثيب|طعس|طعوس|نفود|تثبيت الرمل|نثبت|ثبت)/;
function roadPlanText(pl) { const nm = pl && pl.ok && pl.kind === 'road' ? pl.short_ar : 'الطريق';
  return brief(`لحماية ${nm} من زحف الرمال يُزرع ممر بعمق نحو 250 م في الجهة التي يأتي منها الرمل (من الشمال الغربي).`, [
    'الرواد أولًا (الرمث، الثمام، الأرطى) على الرمل النشط، ثم الغاف والسمر خلفها',
    'تجهيز الأرض بالأقل تدخلًا الذي ينجح: زراعة مباشرة، ثم رش مثبت، ثم مصدات جريد',
    `لا زراعة ضمن ${OSM.ROAD_CLEAR_M} م من حافة الطريق ولا قرب التقاطعات والمنعطفات`]); }
function dunePlanText(pl) { const nm = pl && pl.ok && pl.kind !== 'road' ? pl.name_ar : 'الكثبان';
  return brief(`تثبيت ${nm} يبدأ بنباتات الرواد على القمم والسفوح المكشوفة، ثم الأشجار في الأجزاء المحمية.`, [
    'المرحلة الأولى: الرمث والثمام والأرطى في صفوف مصدّة عمودية على اتجاه الرمل',
    'المرحلة الثانية: الغاف والسمر خلف الرواد، والنخيل فقط حيث يتوفر ري',
    'تُزرع كلها في رمل الموقع دون خلط، ومصدات الجريد فقط للسفوح النشطة المواجهة للريح']); }
const RULES_SHEET = () => `[قواعد الطبقات المضافة في نسخة الاختبار]
- الري: الأنواع المحلية (الغاف، السمر، الرمث، الثمام، الأرطى، السدر) تعيش بلا ري بعد التأسيس؛ بعيدًا عن شبكة الري تُسقى بالصهاريج في سنتي التأسيس فقط بحد 40 لتر للنبتة يوميًا. النخيل يُروى دائمًا بالتنقيط: 30 لتر يوميًا في السنة الأولى ثم 50 لتر من أبريل إلى أغسطس و30 لتر بقية العام. الشجيرات المزهرة: 10 لتر يوميًا في أول 120 يومًا ثم 90٪ من طلب الماء المحسوب. الشبكة تقرر كمية الري السطحي والعميق والغسيل لكل قطعة أسبوعيًا، وتعرض الخطة جدول ري لكل صف من توقعات الطقس الحية.
- حماية الطرق: ممر زراعة أعلى الريح؛ خفض الرمل الواصل للطريق يقاس بنواة حماية المحرك. نطاقات الأمان: ${OSM.ROAD_CLEAR_M} م من حافة الطريق، ${OSM.JUNC_SIGHT_M} م من التقاطعات، ${OSM.BEND_SIGHT_M} م من المنعطفات، ${OSM.BLD_BUFFER_M} م من المباني.
- تجهيز الأرض: الأقل تدخلًا بالترتيب زراعة مباشرة، رش مثبت حيوي، مصدات جريد/شبك، الدمج؛ عتبة البقاء 60٪.
- وضع التشجير التجميلي: عند انجراف أقل من 0.25 وقمم كثبان أقل من 30٪: حد زهري على واجهة الطريق وأشجار ظل خلفه، بلا مصدات ولا رش.
- اتجاه نقل الرمل في المحرك ${PLACES.TRANSPORT_DEG}°، والانجراف بمؤشر Fryberger وليس Bagnold.
أسلوب الرد: جملة واحدة مباشرة تجيب عن السؤال، ثم 3 نقاط قصيرة كحد أقصى تبدأ بـ «- »، بالعربية الواضحة. لا تسرد قواعد المحرك أو العتبات أو المعادلات إلا إذا سأل المستخدم كيف يعمل النموذج. لا تقل إن موضوعًا غير ممثل إن كان مذكورًا هنا أو في ورقة الحقائق.`;
const AES_ACT = /(^|\s)(ازهر|نزهر|زهر|ازرع ورد|جمل|نجمل|تزهير|تجميل|شجر|نشجر|تشجير)(\s|$)/, ASK_Q = /(خطه|خطط|كيف|اقترح|اقتراح|نصيحه|نصائح|هل|ليش|لماذا|وش|ايش|ماذا|متى|كم|عطني|عطي|اعطني|اشرح|\?|؟)/;
function isAesAct(q) { const n = OSM.norm(q); return AES_ACT.test(n) && ROAD_PQ.test(n) && !ASK_Q.test(n); }   // 'I want to beautify Mzaira'a roads' = execute; 'give a plan to beautify the roads' = text
function aesTarget(t) { const R = PLACES.roadside(t); return R && R.ok ? R : AES_SITE; }   // Beautification is always on a 6-35 m road corridor
// -- Drawing and execution verbs take priority over the word 'plan': text only for pure questions with no execution verb --
const DRAW_V = /(^|\s)(ارسم|ارسمها|ارسمه|ارسمي|ارسملي|ترسم|ترسمها|ترسمه|ترسملي|سولي|سويلي|سوها|سويها)(\s|$)/;
const EXEC_V = /(^|\s)(نفذ|نفذها|نفذه|تنفذ|طبق|طبقها|طبقه|تطبق|شغل|شغلها|اعرض|اعرضها)(\s|$)/;
const WANT_V = /(^|\s)(ابا|ابي|ابغى|ابغي|ابغا|اريد|ودي|نبي|نبا|نبغى|بغيت|ابيك|ابغاك)(\s|$)/;
const DO_V = /(^|\s)(اشجر|نشجر|تشجر|شجر|ازهر|نزهر|تزهر|زهر|ازرع|نزرع|تزرع|اجمل|نجمل|تجمل|تشجير|تزهير|تجميل|زراعه|اثبت|نثبت|احمي|نحمي)(\s|$)/;
const PURE_Q = /(^|\s)(كيف|ليش|لماذا|ما هو|ما هي|ماهو|ماهي|اشرح|هل|وش|ايش|متى|كم|ماذا)(\s|$)|[?؟]/;
const MAP_W = /(خريط|موقع|مزيرع|ليوا|طرق|طريق|شارع|شوارع|كثب|ها(\s|$))/;
// -- Automatic spatial execution: mentioning a road, street or zone is enough to frame it and run the simulation, unless the message is a purely informational question --
const NET_Q = /(^|\s)(ال)?(طرق|شوارع)(\s|$)/, SPQ_PURE = /(^|\s)(ما|ماذا|لماذا|ليش|كيف|هل|كم|وش|ايش|متى|اشرح|ما هو|ما هي)(\s|$)|[?؟]/;
const SP_AES = /(تزهير|ازهر|نزهر|زهر|ورد|زهور|مزهر|تجميل|جمل)/, SP_PROT = /(حمايه|احمي|نحمي|زحف|تثبيت|ثبت|مصد)/;
function localityTarget(q) {   // 'roads of <locality>': boundary polygon + roads clipped strictly inside it; names outside the sector get an honest refusal
  const n = OSM.norm(q); if (!NET_Q.test(n)) return null; const L = PLACES.localityOf(q); if (!L) return null;
  if (L.outside) return { ok: false, kind: 'outside', name: L.outside };
  if (L.road) { const sh = PLACES.shortName(L.road.name_ar), N = PLACES.roadNetwork({ ri: L.road.ri, name_ar: 'شبكة ' + sh, short_ar: sh }); if (N.ok) return N; const R = PLACES.roadside(L.road.name_ar); return R && R.ok ? R : null; }   // Al Mariyah in Liwa is a named street, not a locality boundary
  const N = PLACES.localityNetwork(L.key); return N.ok ? N : null; }
function netTarget(q, pl) {   // Sector network ('Liwa roads') or a named road's network; then the usual road corridor if the road is short
  const n = OSM.norm(q);
  if (pl && pl.ok && pl.kind === 'road') { const g = OSM.GAZ.find(x => x.name_ar === pl.name_ar), N = g && PLACES.roadNetwork({ ri: g.ri, name_ar: 'شبكة ' + pl.short_ar, short_ar: pl.short_ar }); if (N && N.ok) return N;
    const R = PLACES.roadside(q); return R && R.ok ? R : pl; }
  if (NET_Q.test(n)) { const N = PLACES.roadNetwork(); if (N.ok) return N; }
  return null; }
function spatialTarget(q, pl) {
  const n = OSM.norm(q); if (SPQ_PURE.test(n)) return null;
  const LT = localityTarget(q); if (LT && LT.ok) return LT;                       // roads of a named locality: clipped network
  const road = (pl && pl.ok && pl.kind === 'road') || NET_Q.test(n) || ROAD_PQ.test(n);
  if (road && SP_AES.test(n) && !SP_PROT.test(n)) return aesTarget(q);             // Explicit beautification: road beautification corridor
  if (pl && pl.ok && pl.kind === 'road' && SP_PROT.test(n) && !SP_AES.test(n)) return pl;   // Explicit protection of a named road: upwind protection corridor
  const N = netTarget(q, pl); if (N) return N;                                     // Roads or a named road mentioned: unified network (protection + beautification)
  if (pl && pl.ok) return pl;                                                      // Mzaira'a dunes or one of the Liwa sectors
  if (/(منطقه|القطاع|قطاع)/.test(n) && /(مزيرع|ليوا)/.test(n)) return PLACES.liwaSector();
  return null; }
function zoneMissing(q) { const n = OSM.norm(q); if (SPQ_PURE.test(n)) return null; const m = String(q).match(/(?:منطقة|منطقه|حي)\s+([؀-ۿ]+(?:\s+[؀-ۿ]+)?)/); return m && !/(مزيرع|ليوا)/.test(OSM.norm(m[0])) ? m[0] : null; }
function mapIntent(q) { const n = OSM.norm(q);
  if (DRAW_V.test(n)) return 'draw';                                   // Draw / I want you to draw / make it on the map
  if (EXEC_V.test(n) && (MAP_W.test(n) || !PURE_Q.test(n))) return 'exec';   // Execute / apply (not 'how do we apply irrigation?')
  if (WANT_V.test(n) && DO_V.test(n) && !PURE_Q.test(n)) return 'want';  // I want to plant trees / I want to beautify
  if (isAesAct(q)) return 'aes';                                        // Beautify Mzaira'a roads
  return null; }
const BROAD_Q = /(ليوا|مزيرع|القطاع|المنطقه)/, AESR_Q = /(تزهير|ازهر|نزهر|زهر|ورد|زهور|مزهر|تجميل|جمل|طرق|طريق|شارع|شوارع)/;
function actTarget(q, msgs) {   // Never fails: a road beautification corridor, then a named place, then the default sector, then the conversation context
  const n = OSM.norm(q); { const LT = localityTarget(q); if (LT && LT.ok) return LT; }
  const aes = /(تزهير|ازهر|نزهر|زهر|ورد|زهور|مزهر|تجميل|جمل)/.test(n), prot = PROT_Q.test(n) || DUNE_Q.test(n);
  if (!aes && !prot && NET_Q.test(n)) { const N = PLACES.roadNetwork(); if (N.ok) return N; }   // 'Draw Liwa roads': unified network
  if (aes || (ROAD_PQ.test(n) && !prot)) return aesTarget(q);
  const pl = PLACES.resolve(q); if (pl && pl.ok) return pl;
  if (BROAD_Q.test(n)) return PLACES.liwaSector();
  return applyTarget(msgs) || PLACES.liwaSector(); }
function applyTarget(msgs) {   // Apply target: the most recent earlier message that names a place or topic
  for (let k = msgs.length - 1; k >= 0; k--) { const m = msgs[k]; if (m.role !== 'user') continue; const t = String(m.content || ''), n = OSM.norm(t);
    const pl = PLACES.resolve(t); if (pl && pl.ok) return pl;
    if (k === msgs.length - 1 || isApply(t)) continue;   // The apply command itself does not name a topic
    if (AES_Q.test(n)) return aesTarget(t);
    if (PLAN_Q.test(n) || DOMAIN.test(t)) return { key: 'transect', kind: 'transect', zone: TRANSECT_POLY, name_ar: 'مقطع تمثيلي: طريق مزيرعة والكثبان', short_ar: 'طريق مزيرعة', framing: 'المقطع التمثيلي الثابت: طريق مزيرعة والكثبان أعلى الريح', topic: t }; }
  return null; }
function placeJob(T, question, msgs, intent, lang) {
  const j = newJob({ source: 'place', zone: T.zone, species: [], qa: { question, msgs: msgs.slice(-4) } }, noEmoji(T.kind === 'road' ? 'ممر حماية: ' + T.short_ar : T.name_ar)); j.intent = intent; j.lang = lang;
  j.place = { key: T.key, kind: T.kind, name_ar: T.name_ar, short_ar: T.short_ar, framing: noEmoji(T.default_ar ? T.default_ar + '. ' + T.framing : T.framing) };
  if (T.network) j.place.network = T.network;
  j.zoneShow = T.zone; return jobView(j); }

// ── Conversational mode: greetings and small talk, questions about Rimth, general greening science and follow-ups on the
// active plan get a natural reply in the user's language. No simulation runs and no receipt card is attached; only a
// drawn zone or an explicit planting request for a place runs the engine. Numbers in replies must exist in the facts below.
const SMALLTALK = [
  ['greet', /^(hi+|hello|hey+|hiya|yo|greetings|good (morning|afternoon|evening|day)|salam|salaam|assalam(u)? ?alaikum|السلام عليكم( ورحمة الله( وبركاته)?)?|سلام|مرحبا|مرحبًا|مرحباً|اهلا|أهلا|أهلاً|اهلين|هلا|هلا والله|حياك|حياك الله|صباح الخير|مساء الخير|صباح النور|مساء النور)( (rimth|there|team|رمث|رِمث|يا رمث|يا رِمث))?[\s!.,،؟?]*$/i],
  ['how', /^((hi|hello|hey|مرحبا|اهلا|هلا)[\s,،]+)?(how are you( doing)?|how r u|how('s| is) it going|how are things|what'?s up|كيف حالك|كيفك|كيف الحال|شلونك|شخبارك|علومك|وش اخبارك|شو اخبارك|كيف الأحوال)[\s!.,،؟?]*$/i],
  ['thanks', /^(thanks|thank you( so much| very much)?|thx|ty|great|awesome|perfect|nice|شكرا|شكرًا|شكراً|مشكور|يعطيك العافية|الله يعطيك العافية|تسلم|ممتاز|رائع|جميل)( (a lot|جزيلا|جزيلًا|لك|يا رمث))?[\s!.,،؟?]*$/i],
  ['bye', /^(bye|goodbye|see you|see ya|مع السلامة|الى اللقاء|إلى اللقاء|في امان الله|في أمان الله)[\s!.,،؟?]*$/i]];
const ABOUT_Q = /(who are you|what are you|what is rimth|what can you do|how (does|do) (it|this|rimth|you|the (simulation|platform|model|engine|system|site|website)) work|من انت|من أنت|وش انت|شو انت|ايش تقدر|ماذا تستطيع|وش تسوي|شو تسوي|ما هو رمث|ما هي منصة|عرفني|عرّفني|كيف (تعمل|يعمل|تشتغل|يشتغل) (المحاكاة|المنصة|الموقع|النظام|رمث|المحرك)|طريقة عمل|آلية عمل|الية عمل)/i;
function chatKind(q) { const s = String(q || '').trim().replace(/\s+/g, ' '); if (s.length > 60) return null; for (const [k, re] of SMALLTALK) if (re.test(s)) return k; return null; }
const replyLang = (q, lang) => lang === 'en' ? 'en' : /[؀-ۿ]/.test(q) ? 'ar' : 'en';
const pick = a => a[Math.floor(Math.random() * a.length)];
function smallTalk(kind, q, rc, L) {
  const en = L === 'en', salam = /سلام|salam|alaikum/i.test(q);
  const plan = rc ? (en ? ' Your latest plan is still on the map, so feel free to ask me anything about it.' : ' وخطتك الأخيرة ما زالت على الخريطة، اسألني عن أي تفصيل فيها.') : '';
  const T = {
    greet: en ? [`${salam ? 'Wa alaikum assalam! ' : 'Hi! '}I'm Rimth. I can answer any question about greening Liwa and stabilising its dunes, or design a simulated planting plan as soon as you draw a zone on the map or name a street in Mzaira'a.`,
                 `${salam ? 'Wa alaikum assalam, welcome! ' : 'Hello and welcome! '}I'm Rimth, your Liwa greening assistant. Ask me about native trees, dunes or irrigation, or draw a zone on the map and I'll build a verified plan for it.`]
              : [`${salam ? 'وعليكم السلام ورحمة الله، ' : 'أهلاً وسهلاً، '}أنا رِمث. أستطيع الإجابة عن أي سؤال حول تشجير ليوا وتثبيت الكثبان، أو تصميم خطة زراعة بالمحاكاة بمجرد أن ترسم منطقة على الخريطة أو تذكر شارعاً في مزيرعة.`,
                 `${salam ? 'وعليكم السلام، حياك الله. ' : 'مرحباً بك، '}أنا رِمث، مساعدك في تشجير ليوا. اسألني عن الأشجار المحلية أو الكثبان أو الري، أو ارسم منطقة على الخريطة وأصمم لك خطة موثقة بالمحاكاة.`],
    how: en ? ["I'm doing well, thanks for asking! Ready when you are: ask me about Liwa's trees and dunes, or draw a zone on the map for a plan.", "All good here, thank you! What would you like to explore today: a question about native trees and dunes, or a new zone on the map?"]
            : ['بخير والحمد لله، شكراً لسؤالك. أنا جاهز: اسألني عن أشجار ليوا وكثبانها، أو ارسم منطقة على الخريطة لأصمم لك خطة.', 'الحمد لله بخير، وأنت؟ بماذا أساعدك اليوم: سؤال عن الأشجار المحلية والكثبان، أم منطقة جديدة على الخريطة؟'],
    thanks: en ? ["You're welcome! If you like, I can explain any part of the plan or study another zone.", 'Glad it helped. Ask me anything else, or draw a new zone whenever you are ready.']
               : ['العفو، يسعدني ذلك. إذا أردت أشرح لك أي جزء من الخطة أو ندرس منطقة أخرى.', 'الله يعافيك، بالخدمة دائماً. اسألني عن أي شيء آخر أو ارسم منطقة جديدة متى شئت.'],
    bye: en ? ['Goodbye, and good luck with the planting! Your chats stay saved in the menu.'] : ['مع السلامة، وبالتوفيق في الزراعة. محادثاتك محفوظة في القائمة.']
  };
  return { status: 'ok', kind: 'chat', route: 'chat_smalltalk', intent: kind, in_model: true, grounded: true, reply: pick(T[kind]) + (kind === 'greet' || kind === 'how' ? plan : '') };
}
const CHAT_SP = ['ghaf', 'samr', 'arta', 'rimth', 'thumam', 'sidr', 'nakhl', 'ghada', 'markh', 'awsaj', 'harmal', 'athl', 'arak', 'salam', 'qataf', 'sabat', 'shnan'];   // the research extension species are marked as such in the species facts
function chatFacts() {
  const b = (META && META.budget) || {};
  const sp = SPX.filter(s => CHAT_SP.includes(s.key)).map(s => `- ${s.key} (${s.ar}, ${s.sci}): ${s.form}; height up to ${s.hMax} m; roots to ${s.rootMax} m; soil salinity tolerance ${s.salTol} dS/m; heat tolerance ${s.heatTol} C; drought tolerance ${s.drought} (0-1); sand binding ${s.binder} (0-1); establishment ${s.estDays} days; ${RAINFED_KEYS.has(s.key) ? 'drought hardy' : 'needs permanent drip irrigation'}; in the plan every seedling gets at least 100% of its daily water need for all five years, by network or tanker${s.toxic ? '; toxic if eaten' : ''}${s.research_extension ? '; RESEARCH EXTENSION: estimated values, not calibrated in Liwa and not trained in the network' : ''}.`).join('\n');
  return `[Rimth platform]
- A digital twin of the Mzaira'a sector of Liwa (Abu Dhabi, UAE): Copernicus 30 m terrain, a Sentinel-2 mask of existing tree cover, OpenStreetMap roads and buildings.
- A frozen NEAT neural network (champion of generation ${META ? META.gen : 8093}) decides how each plot and seedling responds to sand, heat, water and salt stress.
- For a drawn zone or a named place, ${META ? META.combos_open : 396} species combinations with layouts and ground preparations are screened (on the RTX 5060 GPU worker when it is online), then the server re-runs the best ${b.s3Top || 3} in the exact Liwa physics engine across ${b.verify || b.final || 320} stratified scenarios (historical climate windows, soil multipliers and forced crises such as sand storms, heat waves, flash rain and water outages).
- Each plan is simulated day by day for 5 years (1,825 days): sand drift (Fryberger drift index), soil moisture and root-zone salinity. The live 16-day Open-Meteo forecast drives the first days.
- Every number is sealed in a SHA-256 receipt and checked by a verification gate before it is shown. Approving a plan downloads a six-sheet Excel field workbook (summary, irrigation and weather schedule, emergency plan, simulation lab, 5-year irrigation, seedling GPS).
- How to get a plan: draw a zone on the map (free polygon, circle, square or hexagon) or name a street or area in Mzaira'a and ask for a planting plan.
[Native species in the engine]
${sp}`;
}
function planBrief(rc) {
  const T = rc.totals || {}, G = rc.ground_prep || {}, R = rc.road_protection, RG = rc.ridge_coverage, M = rc.mode_switch || {}, tp = rc.tree_placements || [];
  const avg = k => { const v = tp.map(x => x[k]).filter(Number.isFinite); return v.length ? Math.round(v.reduce((a, c) => a + c, 0) / v.length * 10) / 10 : null; };
  const dc = Object.entries(rc.death_causes || {}).filter(e => e[1]).sort((a, c) => c[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ');
  return `[Active plan on the map: engine receipt]
- Purpose: ${M.mode === 'aesthetic' ? 'roadside beautification' : 'dune stabilisation and sand-drift control'}${M.zone_mean_drift != null ? `; zone mean drift index ${M.zone_mean_drift} (active-sand threshold ${M.active_sand_threshold})` : ''}.
- Species and seedlings: ${spCounts(rc).map(([a, n]) => `${a} ${n}`).join(', ')}; total ${T.seedlings} seedlings in ${T.plots} plots.
- Winning configuration: ${rc.winner ? rc.winner.name : '-'}. ${rc.species_combinations_evaluated} combinations evaluated, ${rc.scenarios_tested} scenarios tested.
- Expected 5-year survival ${rc.survival_pct}% (worst 10% of scenarios ${rc.p10_survival_pct}%); sand-drift reduction ${rc.drift_red_pct}%; dune stabilisation ${rc.dunes_stab_pct}%.
- Water ${T.water_m3_day} m3/day on average over 5 years; estimated cost ${rc.cost_aed} AED over 5 years.
- Ground preparation: ${G.chosen || '-'}${G.windbreak ? `; porous palm-frond fences on the windward rows, total fence length ${G.windbreak.fence_m} m (a length, not a diameter), renewed for the first two years` : ''}.
${roadOn(R) ? `- Roads: ${R.covered_length_m != null ? `${R.covered_length_m} m of exposed road lies within the plan's reach (${R.plan_reach_m} m downwind of its seedlings and fences), out of ${R.exposed_length_m} m exposed in total` : `${R.exposed_length_m != null ? R.exposed_length_m : R.threatened_length_m} m of road exposed to sand`}; on that covered road the plan reduces sand reaching it by ${R.reduction_pct}% over 5 years.${R.target_pct != null ? ` Road-protection target ${R.target_pct}%: ${R.meets_target ? 'MET' : 'NOT MET (the plan falls short on road protection)'}.` : ''}\n` : R && R.status === 'out_of_reach' ? `- Roads: ${R.exposed_length_m} m of road is exposed to sand around the zone, but ${R.covered_length_m ? `only ${R.covered_length_m} m lies` : 'none lies'} within ${R.plan_reach_m} m downwind of the plan's seedlings or fences${R.min_covered_m ? ` (minimum ${R.min_covered_m} m)` : ''}, so no road-protection percentage applies; to cover it, extend the drawn zone toward the road on its upwind side; the plan is judged on dune stabilisation and seedling survival.\n` : '- Roads: no road exposed to sand in range, so road protection does not apply and the plan is judged on dune stabilisation and seedling survival.\n'}${RG ? `- Dune crest coverage ${RG.coverage_pct}% (target ${RG.target_pct}%), ${RG.belts_planted} stabilising belts.\n` : ''}- Site averages: groundwater depth ${avg('gwd_m')} m, groundwater salinity ${avg('gwec_ds_m')} dS/m, drift index ${avg('drift')}.
- Main simulated causes of seedling loss: ${dc || 'none'}.`;
}
const SYS_CHAT = L => `You are Rimth (رِمث), the friendly assistant of the Rimth platform for greening Liwa and stabilising its dunes.
Write in ${L === 'en' ? 'English only' : 'Arabic only (Modern Standard Arabic, warm and clear)'}, whatever language the messages above use.
Style: natural, warm and concise, like a knowledgeable colleague: 2 to 5 short sentences, plain text, no lists, no markdown, no emojis.
Facts: use only the facts below and the active plan (if given). Every number you write must appear in them; if a number is not there, explain without numbers. If something is not represented in the engine, say so plainly instead of guessing.
You cannot run a simulation from the chat: when the user wants a new plan, invite them to draw a zone on the map or name a street or area in Mzaira'a.
For follow-up questions about the active plan (why a species was chosen, cost, water, survival, roads), answer from the active plan and the species facts. Never say a target is met unless the plan says MET.
If the question is unrelated to greening, the environment of Liwa or this platform, answer politely in one sentence and bring the conversation back to what you can help with.
Return JSON only: {"reply":"..."}`;
async function chatLLM(msgs, rc, L) {
  const facts = chatFacts() + (rc ? '\n' + planBrief(rc) : ''), allow = allowedSet([facts].concat(msgs.map(m => m.content)), rc);
  let conv = [{ role: 'system', content: SYS_CHAT(L) + '\n\n' + facts }].concat(msgs.slice(-8));
  for (let i = 0; i < 2; i++) {
    const o = await Promise.race([groq(conv, 700, 0.3), new Promise((_, no) => setTimeout(() => no(new Error('chat timeout')), 15000))]);
    const reply = noEmoji(String(o.reply || '')).trim().slice(0, 1400), ar = /[؀-ۿ]/.test(reply), bad = unverified(reply, allow);
    const langOk = L === 'en' ? (reply.match(/[؀-ۿ]/g) || []).length < 12 : ar;
    if (reply && !bad.length && langOk) return { status: 'ok', kind: 'chat', reply, in_model: true, grounded: true };
    conv = conv.concat([{ role: 'assistant', content: JSON.stringify(o) }, { role: 'user', content: !langOk ? `Rejected: write the reply in ${L === 'en' ? 'English' : 'Arabic'} only.` : `Rejected: these numbers are not in the facts: ${bad.join(', ')}. Answer again using only numbers from the facts, or without numbers.` }]);
  }
  const e = new Error('unverifiable chat reply'); e.code = 'verification_failed'; throw e;
}
// ── Plan editing from the chat: the language model only turns the request into settings (species, shares, priority, fences,
// density, monoculture penalty); they are checked against fixed lists and ranges, and the engine reruns the same zone and
// computes every number. The model never writes a result number.
const EDIT_SP = ['ghaf', 'samr', 'rimth', 'thumam', 'arta', 'nakhl', 'sidr', 'ghada', 'markh', 'awsaj', 'harmal', 'athl', 'arak', 'salam', 'qataf', 'sabat', 'shnan'], EDIT_PRIO = ['diversity', 'road', 'water', 'cost'];
const EDIT_NAMES = { ghaf: /غاف|ghaf|prosopis/i, samr: /سمر|samr|acacia/i, rimth: /رمث|rimth|haloxylon/i, thumam: /ثمام|thumam|panicum/i, arta: /ارطى|أرطى|ارطي|أرطي|arta|calligonum/i, nakhl: /نخل|نخيل|palm/i, sidr: /سدر|sidr|ziziphus/i, ghada: /غضا|ghada|haloxylon persicum/i, markh: /مرخ|markh|leptadenia/i, awsaj: /عوسج|awsaj|lycium/i, harmal: /حرمل|harmal|rhazya/i, athl: /اثل|أثل|طرفاء|طرفا|athel|athl|tamarix|tamarisk/i, arak: /اراك|أراك|arak|salvadora/i, salam: /سلم|salam|ehrenbergiana/i, qataf: /قطف|خنصير|qataf|atriplex|saltbush/i, sabat: /صبط|ثيل|sabat|stipagrostis/i, shnan: /شنان|اشنان|أشنان|حرض|shnan|seidlitzia|anabasis/i };
const EDIT_Q = /(زهور|زهر|ازهار|أزهار|ورود|الوان|ألوان|flower|نوع|نوّع|تنويع|ضيف|اضف|أضف|زد|زيد|ارفع|قلل|قلّل|خفف|خفّف|نقص|انقص|ركز|ركّز|بدل|بدّل|غير|غيّر|استبدل|شيل|احذف|بدون|بلا|اجعل|خل |خلي|كثف|كثّف|عدل|عدّل|وفر|وفّر|diversif|add |more |less |reduce|lower|increase|raise|focus|prioriti|replace|remove|without|swap|switch|cheaper|denser|sparser|spacing|budget)/i;
const FLOWER_ASK = /(زهور|زهر|ازهار|أزهار|مزهر|ورود|الوان|ألوان|ملقح|ملقّح|flower|bloom|pollinator)/i;
const WHY_Q = /^\s*(ليش|لماذا|ليه|لم |كيف|كم|ما |ماذا|هل|شو|وش|why|how|what|which|is |are |does |do |can you explain|explain)/i;
const SYS_EDIT = `You read one message from a user of Rimth, a dune-greening planner for Liwa (Mzaira'a). An active plan is shown to them.
Decide whether the message asks to CHANGE the plan ("edit") or only asks something about it ("question"). Questions such as "why did you choose arta?" or "how much water?" are "question".
For an edit, translate the wish into settings only. Never write survival, cost, water, road or seedling numbers: the physics engine computes them.
Species keys: ghaf, samr, rimth, thumam, arta, nakhl, sidr, ghada, markh, awsaj, harmal, athl, arak, salam, qataf, sabat, shnan (the last ten are a research extension). Priorities: diversity, road, water, cost.
Return JSON only:
{"kind":"edit"|"question",
 "species_pct": {key: percent} or null  (only when the user asks for shares or more/less of a species; use the current shares below as the starting point; percents sum to 100),
 "add_species": [keys] , "remove_species": [keys],
 "monoculture_penalty": number between 0 and 1 or null (raise it, for example 0.5, when the user asks for more variety),
 "max_species_share": number between 0.2 and 1 or null (cap on the share of any one species, for example 0.4 for "no species above 40%"),
 "flowers": true or null (true when the user asks for flowers, colour, flowering plants, pollinators or beautification; native flowers then go only in sheltered back rows near the road, never on the dune front),
 "priority": one of the priorities or null,
 "fences": "on" | "off" | null, "density": "lower" | "higher" | null,
 "summary_ar": "one short Arabic sentence describing the requested change, without numbers other than the user's", "summary_en": "the same in English"}`;
const clamp01 = v => Math.min(1, Math.max(0, +v));
function planShares(rc) { const o = {}; let n = 0; for (const p of rc.tree_placements || []) { o[p.species] = (o[p.species] || 0) + (p.seedlings || 0); n += p.seedlings || 0; }
  return n ? Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, Math.round(1000 * v / n) / 10])) : {}; }
// checks the model's settings; returns null when nothing usable is left
function editFrom(o, rc) {
  if (!o || o.kind !== 'edit') return null;
  const cur = Object.keys(planShares(rc)), keys = a => (Array.isArray(a) ? a : []).map(String).filter(k => EDIT_SP.includes(k));
  const sel = {}, add = keys(o.add_species), rem = keys(o.remove_species); let targets = null;
  if (o.species_pct && typeof o.species_pct === 'object') { const e = Object.entries(o.species_pct).filter(([k, v]) => EDIT_SP.includes(k) && isFinite(+v) && +v > 0 && +v <= 100), s = e.reduce((a, [, v]) => a + +v, 0);
    if (e.length && s > 0) targets = Object.fromEntries(e.map(([k, v]) => [k, Math.round(1000 * v / s) / 1000])); }
  if (targets) sel.targets = targets;
  if (o.monoculture_penalty != null && isFinite(+o.monoculture_penalty)) sel.mono = Math.round(100 * clamp01(o.monoculture_penalty)) / 100;
  if (o.max_species_share != null && isFinite(+o.max_species_share) && +o.max_species_share > 0) { const v = +o.max_species_share > 1 ? +o.max_species_share / 100 : +o.max_species_share; sel.max_share = Math.round(100 * Math.min(1, Math.max(0.2, v))) / 100; }
  if (EDIT_PRIO.includes(o.priority)) sel.prio = o.priority;
  if (o.fences === 'on' || o.fences === 'off') sel.fences = o.fences;
  if (o.density === 'lower' || o.density === 'higher') sel.density = o.density;
  if (o.flowers === true || o.flowers === 'on') sel.flowers = true;   // native flower layer: placed by the evaluator on sheltered back belts only
  if (sel.prio === 'diversity' && sel.mono == null) sel.mono = 0.5;
  let species = null;
  if (targets) species = Object.keys(targets);
  else if (add.length || rem.length) species = [...new Set(cur.filter(k => EDIT_SP.includes(k)).concat(add))].filter(k => !rem.includes(k));
  if (species && !species.length) species = null;
  if (!species && !Object.keys(sel).length) return null;
  if (species && !targets && add.length && sel.mono == null) sel.mono = 0.5;   // new species were asked for: let the belt choice weigh their share
  const S = v => noEmoji(String(v || '')).replace(/[0-9٠-٩]+(\.[0-9]+)?\s*%?/g, m => targets && Object.values(targets).some(x => Math.abs(100 * x - parseFloat(m)) < 0.6) ? m : '').replace(/\s+/g, ' ').trim().slice(0, 200);
  return { species, sel, summary_ar: S(o.summary_ar), summary_en: S(o.summary_en) };
}
// rule-based reading of the same request when the language model is unavailable
function editRules(q, rc) {
  const n = OSM.norm(q), has = re => re.test(q) || re.test(n), named = Object.keys(EDIT_NAMES).filter(k => has(EDIT_NAMES[k]));
  const o = { kind: 'edit', add_species: [], remove_species: [] }, neg = /(بدون|بلا|شيل|احذف|without|remove|no )/i, less = /(قلل|قلّل|خفف|خفّف|انقص|نقص|less|reduce|lower|fewer)/i, more = /(زد|زيد|ارفع|اكثر|أكثر|more|increase|raise)/i;
  if (named.length) { if (has(neg)) o.remove_species = named; else o.add_species = named; }
  if (has(/(نوع|نوّع|تنويع|تنوع|diversif|variety|mix)/i)) { o.priority = 'diversity'; o.monoculture_penalty = 0.5; }
  if (has(/(طريق|الطرق|شارع|road)/i) && has(/(حماي|ركز|ركّز|اولوي|أولوي|protect|focus|priorit)/i)) o.priority = 'road';
  if (has(/(مياه|ماء|الري|water|irrigation)/i) && (has(less) || has(/(وفر|وفّر|save)/i))) o.priority = 'water';
  if (has(/(ميزاني|تكلف|كلف|budget|cost|cheaper)/i) && (has(less) || has(/cheaper/i))) o.priority = 'cost';
  if (has(/(كثاف|كثافه|كثيف|density|dense|spacing|تباعد)/i)) o.density = has(more) || has(/(كثف|كثّف|denser)/i) ? 'higher' : 'lower';
  if (has(/(زهور|زهر|ازهار|أزهار|مزهر|ورود|الوان|ألوان|ملقح|ملقّح|نحل|عرفج|خزامى|حماض|قحويان|نوير|رقيب|flower|bloom|pollinator|colou?r)/i)) o.flowers = true;
  if (has(/(مصد|سياج|سعف|fence|windbreak)/i)) o.fences = has(neg) || has(/(الغ|ألغ|اوقف|أوقف|off)/i) ? 'off' : 'on';
  const e = editFrom(o, rc); if (e) { e.summary_ar = ''; e.summary_en = ''; e.source = 'rules'; } return e;
}
async function editIntent(msgs, rc) {
  const q = msgs[msgs.length - 1].content; if (!rc || !EDIT_Q.test(q) && !EDIT_Q.test(OSM.norm(q))) return null;
  const sh = planShares(rc), brief = 'Current species shares of seedlings (percent): ' + JSON.stringify(sh) + '. Current settings: ' + JSON.stringify((rc.species_balance && rc.species_balance.settings) || {});
  try { const o = await Promise.race([groq([{ role: 'system', content: SYS_EDIT + '\n\n' + brief }].concat(msgs.slice(-4)), 600, 0), new Promise((_, no) => setTimeout(() => no(new Error('edit timeout')), 12000))]);
    if (o && o.kind === 'question') return null; const e = editFrom(o, rc); if (e) { e.source = 'model'; return e; } }
  catch (err) { console.error('edit intent fallback', String(err.message).slice(0, 80)); }
  return WHY_Q.test(q) ? null : editRules(q, rc);
}
// the numbers shown before and after an edit come from the two engine receipts only
function planSnap(rc) { const R = rc.road_protection;
  return { receipt_id: rc.checksum.slice(0, 16), shares_pct: planShares(rc), seedlings: (rc.totals && rc.totals.seedlings) || null, survival_pct: rc.survival_pct, road_pct: R && R.status !== 'none' && R.reduction_pct != null ? R.reduction_pct : null,
    cost_aed: rc.cost_aed, water_m3: rc.water_m3, water_m3_day: rc.totals ? rc.totals.water_m3_day : null, dune_pct: rc.dunes_stab_pct }; }
function editJob(e, rc, msgs, lang) {
  const R = rc.request || {}, z = R.zone && R.zone.parts ? JSON.parse(JSON.stringify(R.zone)) : validZone(R.zone); if (!z) return null;   // a road corridor keeps its parts (the zone comes from this server's own receipt)
  const sel = Object.assign({}, (rc.species_balance && rc.species_balance.settings) || {}, e.sel), species = e.species || R.species_locked || [];
  const j = newJob({ source: R.source === 'place' ? 'place' : 'zone', zone: z, species, sel }, noEmoji(EN_L(lang) ? 'Edited plan' : 'خطة معدّلة'));
  j.lang = lang; j.edit = { from: planSnap(rc), settings: sel, species: e.species, summary: lang === 'en' ? e.summary_en || e.summary_ar : e.summary_ar || e.summary_en, source: e.source, request: msgs[msgs.length - 1].content.slice(0, 300) };
  return jobView(j); }
const EN_L = l => l === 'en';
// Banned and invasive species (snap/liwa/banned_species.js): a chat message that names one is answered with the reason and native
// alternatives, and nothing is planned or edited. The AI is never asked: this check runs before any model call.
const BAN = (() => { try { return require('./snap/liwa/banned_species.js'); } catch { return { BANNED: [], bannedIn: () => [] }; } })();
const ALT_WHY = { ghaf: ['الغاف', 'شجرة محلية أصيلة تتحمل الجفاف والحر والملوحة، وجذورها العميقة لا تطرد ما حولها', 'native tree, hardy to drought, heat and salt; its deep roots do not crowd out other plants'],
  samr: ['السمر', 'شجرة محلية للظل بجذور لا تهدد الأنابيب والأساسات', 'native shade tree whose roots do not threaten pipes or foundations'],
  ghada: ['الغضا', 'شجيرة محلية تثبت الرمل وتتحمل الجفاف', 'native sand-binding shrub, drought hardy'],
  arta: ['الأرطى', 'شجيرة محلية تثبت الكثبان، وأزهارها غير سامة', 'native dune-binding shrub, non-toxic flowers'],
  rimth: ['الرمث', 'شجيرة رعوية محلية تتحمل الملوحة', 'native grazing shrub, salt tolerant'] };
function bannedReply(hit, L, q) { const en = L === 'en', alts = [...new Set(hit.flatMap(b => b.alt))].slice(0, 4), ask = /[؟?]|ليش|لماذا|ليه|شو |ما هو|ما هي|why|what/i.test(q || '');
  const head = ask ? (en ? 'This species is on the banned and invasive species list and never enters a plan:' : 'هذا النوع في قائمة الأنواع الغازية والمحظورة، ولا يدخل أي خطة:') : en ? 'I cannot add this to any plan. It is on the banned and invasive species list:' : 'لا أستطيع إضافة هذا النوع إلى أي خطة، فهو في قائمة الأنواع الغازية والمحظورة:';
  const body = hit.map(b => en ? `- ${b.en} (${b.sci}): ${b.reason_en}` : `- ${b.ar} (${b.sci}): ${b.reason_ar}`).join('\n');
  const alt = (en ? 'Safe native alternatives:\n' : 'بدائل محلية آمنة:\n') + alts.map(k => ALT_WHY[k] ? (en ? `- ${SPEN_K[k] || k}: ${ALT_WHY[k][2]}` : `- ${ALT_WHY[k][0]}: ${ALT_WHY[k][1]}`) : '').filter(Boolean).join('\n');
  const tail = en ? 'The current plan was not changed. You can ask, for example, "add ghaf instead".' : 'لم تتغير الخطة الحالية. يمكنك أن تطلب مثلًا «أضف الغاف بدلًا منه».';
  return { status: 'ok', kind: 'chat', route: 'banned_species', in_model: true, grounded: true, plan_changed: false, banned: hit.map(b => ({ key: b.key, sci: b.sci })), reply: noEmoji([head, body, alt, tail].join('\n')) }; }
const SPEN_K = { ghaf: 'Ghaf', samr: 'Samr', ghada: 'Ghada', arta: 'Arta', rimth: 'Rimth' };
async function chat(msgs, receiptId, lang) {
  const q = msgs[msgs.length - 1].content, nq = OSM.norm(q), inDomain = DOMAIN.test(q), rc = loadReceipt(receiptId), L = replyLang(q, lang);
  // 0) conversation: greetings and small talk are answered at once; nothing is framed or simulated
  { const hit = BAN.bannedIn(q); if (hit.length) return bannedReply(hit, L, q); }   // banned species: refuse before anything else
  const sk = chatKind(q); if (sk) return smallTalk(sk, q, rc, L);
  let pl = PLACES.resolve(q); { const LT = localityTarget(q); if (LT && !LT.ok) pl = LT; }
  if (pl && !pl.ok) return { status: 'ok', in_model: false, grounded: true, route: pl.kind === 'outside' ? 'place_outside_sector' : 'place_not_found',
    reply: noEmoji(pl.kind === 'outside' ? `«${pl.name}» خارج القطاع الذي يحاكيه المحرك. محرك الفيزياء وبطل الجيل ${META ? META.gen : 8093} مقيدان بليوا — قطاع مزيرعة فقط، فلا أستطيع إعطاء أرقام لذلك المكان. ${placeList()} يمكنك أيضًا رسم منطقة على الخريطة.`
      : pl.kind === 'outside_part' ? `${pl.name} لا يمر داخل حدود القطاع المحاكى. ${placeList()}` : `لم أجد «${pl.name}» في معجم الشوارع والطرق لقطاع مزيرعة (مستخرج OpenStreetMap المحفوظ). ${placeList()}`) };
  // 0b) flowers asked for while a plan is open and no other place is named: the open plan gets the native flower layer (an edit),
  // instead of a new roadside-beautification study elsewhere
  const flowerStreet = pl && pl.ok && pl.kind === 'road' && /زهور|زهر/.test(OSM.norm(pl.name_ar || '')) && !/شارع|street/i.test(q);   // "flowers" alone is not Al Zuhoor Street
  if (flowerStreet) pl = null;
  if (rc && FLOWER_ASK.test(q) && !(pl && pl.ok) && !WHY_Q.test(q)) { await ready; const ed = await editIntent(msgs, rc); if (ed) { const v = editJob(ed, rc, msgs, L); if (v) return Object.assign(v, { route: 'plan_edit' }); } }
  // 1) Explicit apply command, or a request to beautify roads: framing plus full simulation
  if (!mapIntent(q)) {
    const ST = spatialTarget(q, pl);
    if (ST) return placeJob(ST, q, msgs, 'spatial', lang);
    const zm = !(pl && pl.ok) && zoneMissing(q);
    if (zm) return { status: 'ok', in_model: true, grounded: true, route: 'place_not_found', reply: noEmoji(`لم أجد «${zm}» في معجم الأماكن لقطاع مزيرعة (مستخرج OpenStreetMap المحفوظ)، فلم أرسم شيئًا ولم أشغّل محاكاة. ${placeList()}`) };
  }
  const mi = mapIntent(q), act = !!mi && (mi !== 'exec' || AESR_Q.test(nq) || BROAD_Q.test(nq) || !!(pl && pl.ok));   // Execution with a place named in the same message
  if (mi) {
    const T = act ? actTarget(q, msgs) : (applyTarget(msgs) || PLACES.liwaSector());
    if (!T) return { status: 'ok', in_model: true, grounded: true, route: 'apply_no_target', reply: 'لم أجد في المحادثة خطة أو مكانًا لتطبيقه. اذكر مكانًا في مزيرعة (مثل «كثبان مزيرعة» أو اسم شارع) أو ارسم منطقة على الخريطة، ثم اكتب «طبّقها على الخريطة».' };
    const prev = msgs.slice(0, -1).reverse().find(m => m.role === 'user'), question = act ? q : T.topic || (prev ? prev.content : q);
    return placeJob(T, question, msgs, mi, lang);
  }
  // 2) Default: text reply only
  const conceptual = PLAN_Q.test(nq) || AES_Q.test(nq) || !!(pl && pl.ok);
  if (rc && !(pl && pl.ok && !(rc.request && rc.request.zone && JSON.stringify(rc.request.zone.polygon) === JSON.stringify(pl.zone.polygon))) && !(AES_Q.test(nq) && !(rc.mode_switch && rc.mode_switch.mode === 'aesthetic'))) {
    await ready; const ed = await editIntent(msgs, rc); if (ed) { const v = editJob(ed, rc, msgs, L); if (v) return Object.assign(v, { route: 'plan_edit' }); }
    let a; try { a = Object.assign(await chatLLM(msgs, rc, L), { source: 'receipt' }); } catch (e) { console.error('chat plan fallback', String(e.message).slice(0, 80)); a = await answerFromReceipt(rc, q, msgs); }
    return Object.assign({ status: 'ok', kind: 'chat', in_model: true, route: 'active_plan', simulation_receipt: receiptCard(rc) }, a); }
  if (AES_Q.test(nq)) return { status: 'ok', in_model: true, grounded: true, route: 'text_plan_aesthetic', reply: noEmoji(aesPlanText() + '\n' + OFFER) };
  if ((ROAD_PQ.test(nq) && PROT_Q.test(nq)) || (pl && pl.ok && pl.kind === 'road')) return { status: 'ok', in_model: true, grounded: true, route: 'text_plan_road', reply: noEmoji((pl && pl.ok ? `المكان: ${pl.name_ar}.\n` : '') + roadPlanText(pl) + '\n' + OFFER) };
  if (DUNE_Q.test(nq) || (pl && pl.ok)) return { status: 'ok', in_model: true, grounded: true, route: 'text_plan_dunes', reply: noEmoji((pl && pl.ok ? `المكان: ${pl.name_ar}.\n` : '') + dunePlanText(pl) + '\n' + OFFER) };
  if (pl && pl.ok) return { status: 'ok', in_model: true, grounded: true, route: 'text_place', reply: noEmoji(`حددتُ المكان: ${pl.name_ar}. ${pl.framing}. لم أشغّل محاكاة بعد، فلا أرقام نتائج لهذا الموقع حتى الآن؛ عند التطبيق يقيّم بطل الجيل ${META ? META.gen : 8093} والمحرك المنطقة ويختار الأنواع وتجهيز الأرض ويقيس الرمل الواصل إلى الطرق.\n${OFFER}`) };
  await ready; try { return Object.assign({ route: ABOUT_Q.test(q) ? 'chat_about' : 'chat_answer' }, await chatLLM(msgs, null, L)); } catch (e) { console.error('chat fallback', String(e.message).slice(0, 80)); }
  const a = await answer(msgs, lang); if (conceptual && a.reply) a.reply = noEmoji(a.reply + '\n' + OFFER); return Object.assign({ kind: 'chat', route: conceptual ? 'text_plan' : 'text_answer' }, a);
}

// -- Session titles: language model with a 6 s timeout, then a semantic fallback from the simulation result; never copies the user's text --
const SYS_TITLE = `اكتب عنوانًا عربيًا قصيرًا لجلسة في لوحة تشجير وتثبيت كثبان ليوا (قطاع مزيرعة). القواعد: من 3 إلى 5 كلمات بالعربية، ابدأ بمصدر يصف الهدف الفعلي (حماية، تثبيت، ري، مقارنة، اختيار، مخاطر) ثم الموضوع أو المكان؛ إن كان السؤال مقارنة فاذكر طرفيها؛ إن كان هناك طريق محمي فالهدف حمايته من الرمال لا تحسينه. لا تنسخ نص المستخدم حرفيًا، بلا رموز تعبيرية ولا علامات ترقيم ولا أرقام ولا علامات تنصيص. أعد JSON فقط: {"title":"..."}. أمثلة: حماية طريق مزيرعة من الرمال، تثبيت الكثبان في القطاع الغربي، تحسين ري أحزمة الغاف والسمر.`;
function cleanTitle(t, text) {
  t = noEmoji(String(t || '')).replace(/[«»"'“”.,،:؛!؟?()\[\]{}\-–—_*#/\\|]/g, ' ').replace(/[0-9٠-٩]/g, ' ').replace(/\s+/g, ' ').trim(); const w = t.split(' ').filter(Boolean);
  if (w.length < 3 || w.length > 5 || !/[؀-ۿ]/.test(t) || /[A-Za-z]/.test(t)) return null;
  const nt = OSM.norm(t), nx = OSM.norm(text || ''); if (nx && (nx === nt || nx.startsWith(nt) || (w.length >= 4 && nx.includes(nt)))) return null; return t; }
const fit5 = list => { for (const c of list) { const t = cleanTitle(c, ''); if (t) return t; } return 'دراسة تشجير في مزيرعة'; };
function zoneNN(rc) { const Z = rc && rc.request && rc.request.zone, c = Z && Z.polygon ? Z.polygon.reduce((a, p) => [a[0] + p[0] / Z.polygon.length, a[1] + p[1] / Z.polygon.length], [0, 0]) : Z && Z.center; return c ? PLACES.nearestName(c[0], c[1]) : null; }
function fallbackTitle(text, rc, pl) {
  const x0 = OSM.norm(text || ''), nn0 = rc ? zoneNN(rc) : null;
  if (/(تزهير|ازهر|نزهر|زهر|ورد|زهور|مزهر)/.test(x0)) return fit5([nn0 ? `تزهير طرق قرب ${nn0}` : '', 'تزهير طرق مزيرعة']);
  if (rc && rc.mode_switch && rc.mode_switch.mode === 'aesthetic') return fit5([nn0 ? `تزهير وتجميل قرب ${nn0}` : '', 'تشجير تجميلي في مزيرعة']);
  if (/(اشجر|تشجير|شجر|نشجر)/.test(x0)) return fit5([nn0 ? `تشجير قرب ${nn0}` : '', /ليوا/.test(x0) ? 'تشجير ليوا وسط مزيرعة' : 'تشجير وسط مزيرعة']);
  if (pl && pl.ok) return pl.kind === 'road' ? fit5([`حماية ${pl.short_ar} من الرمال`, `حماية ${pl.short_ar}`, 'حماية طريق من الرمال']) : fit5([`تثبيت ${pl.name_ar}`, `تثبيت كثبان ${pl.name_ar}`, 'تثبيت كثبان مزيرعة']);
  if (rc && rc.mode_switch && rc.mode_switch.mode === 'aesthetic') { const R = rc.road_protection, n = R && R.roads[0] ? PLACES.shortName(R.roads[0].name_ar) : null; return fit5([n ? `تجميل ${n}` : '', n ? `تشجير تجميلي قرب ${n}` : '', 'تشجير تجميلي في مزيرعة']); }
  if (rc) { const R = rc.road_protection; if (roadOn(R) && R.roads[0]) { const n = PLACES.shortName(R.roads[0].name_ar); return fit5([`حماية ${n} من الرمال`, `حماية ${n}`, 'حماية طريق من الرمال']); }
    const cnt = {}; for (const t of rc.tree_placements || []) cnt[t.species_ar] = (cnt[t.species_ar] || 0) + t.seedlings; const sp = Object.entries(cnt).sort((a, b) => b[1] - a[1]).map(x => x[0]).slice(0, 2);
    const Z = rc.request && rc.request.zone, c = Z && Z.polygon ? Z.polygon.reduce((a, p) => [a[0] + p[0] / Z.polygon.length, a[1] + p[1] / Z.polygon.length], [0, 0]) : Z && Z.center, nn = c ? PLACES.nearestName(c[0], c[1]) : null;
    if (!sp.length) return fit5([nn ? `دراسة موقع قرب ${nn}` : '', 'موقع غير مناسب للزراعة']);
    return fit5([nn ? `تثبيت كثبان قرب ${nn}` : '', nn ? `تثبيت كثبان ${nn}` : '', `أحزمة ${sp.join(' و')} لتثبيت الكثبان`, `تثبيت الكثبان ب${sp[0].replace(/^ال/, 'ال')}`, 'تثبيت كثبان مزيرعة']); }
  const x = OSM.norm(text || '');
  const T = [[/(ري|سقي|ماء|مياه|تنقيط)/, 'جدولة ري الأشجار في مزيرعة'], [/(ملوح|ملح)/, 'مخاطر الملوحة على الأشجار'], [/(رش|مثبت)/, 'رش مثبت التربة والزراعة المباشرة'], [/(سياج|سعف|جريد|مصد)/, 'مصدات السعف لتثبيت الرمال'],
    [/(رياح|ريح|عاصف|غبار|هبات)/, 'أثر الرياح على التشجير'], [/(طريق|شارع|طرق)/, 'حماية الطرق من زحف الرمال'], [/(كثب|كثيب|طعس|رمل|رمال)/, 'تثبيت الكثبان الرملية في مزيرعة'], [/(غاف|سمر|رمث|ثمام|ارطي|نخل)/, 'اختيار أنواع الأشجار المناسبة']];
  for (const [re, t] of T) if (re.test(x)) return t; return 'استفسار عن تشجير ليوا'; }
async function makeTitle(text, receiptId, zone, avoid) {   // Distinct title: does not repeat other session titles
  const A = new Set((Array.isArray(avoid) ? avoid : []).filter(x => typeof x === 'string').slice(0, 40)), o = await makeTitle0(text, receiptId, zone, A);
  if (!A.has(o.title)) return o; const w = o.title.split(' '); for (let k = 2; k < 9; k++) { const t = (w.length >= 5 ? [w[0]].concat(w.slice(2)) : w).concat(String(k)).join(' '); if (!A.has(t)) return { title: t, source: o.source }; } return o; }
async function makeTitle0(text, receiptId, zone, A) {
  if (text && !receiptId && !zone && chatKind(text)) return { title: 'محادثة مع رمث', source: 'fallback' };   // small talk: no model call
  const rc = loadReceipt(receiptId), pl = text ? PLACES.resolve(text) : null, ctx = [];
  const zc = !rc && zone ? (Array.isArray(zone.polygon) ? zone.polygon.reduce((a, p) => [a[0] + p[0] / zone.polygon.length, a[1] + p[1] / zone.polygon.length], [0, 0]) : zone.center) : null, znn = zc && Number.isFinite(+zc[0]) ? PLACES.nearestName(+zc[0], +zc[1]) : null;
  if (znn) ctx.push('منطقة مرسومة على الخريطة قرب ' + znn + ' لدراسة تثبيت الكثبان وحماية ما حولها');
  const fb = znn && !text ? fit5([`دراسة كثبان قرب ${znn}`, `كثبان قرب ${znn}`, `دراسة موقع ${znn}`, 'دراسة منطقة في مزيرعة']) : fallbackTitle(text, rc, pl);
  if (text) ctx.push('رسالة المستخدم: ' + String(text).slice(0, 300)); if (pl && pl.ok) ctx.push('المكان المحدد: ' + pl.name_ar);
  if (text && AES_Q.test(OSM.norm(text)) || text && AES_ACT.test(OSM.norm(text))) ctx.push('الهدف: تزهير وتجميل الطرق (ورد وأشجار ظل)، وليس حماية من الرمال؛ ابدأ العنوان بكلمة «تزهير»');
  if (rc) { const R = rc.road_protection, cnt = {}; for (const t of rc.tree_placements || []) cnt[t.species_ar] = (cnt[t.species_ar] || 0) + t.seedlings;
    ctx.push('نتيجة المحاكاة: الأنواع الغالبة ' + Object.entries(cnt).sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0]).join('، '));
    if (rc.mode_switch && rc.mode_switch.mode === 'aesthetic') ctx.push(`الهدف: تشجير تجميلي وبيئي (حد زهري وأشجار ظل) في موقع مستقر قرب ${zoneNN(rc) || 'الطريق'}، وليس حماية من الرمال`);
    else if (roadOn(R) && R.roads[0]) ctx.push(`الهدف: حماية ${PLACES.shortName(R.roads[0].name_ar)} من زحف الرمال (خفض الرمل الواصل ${R.reduction_pct}٪)`); else ctx.push('الهدف: تثبيت الكثبان بالتشجير'); if (rc.ground_prep) ctx.push('تجهيز الأرض: ' + rc.ground_prep.chosen_ar);
    const Z = rc.request && rc.request.zone, c = Z && Z.polygon ? Z.polygon.reduce((a, p) => [a[0] + p[0] / Z.polygon.length, a[1] + p[1] / Z.polygon.length], [0, 0]) : Z && Z.center, nn = c ? PLACES.nearestName(c[0], c[1]) : null; if (nn) ctx.push('أقرب طريق مسمى: ' + nn); }
  if (A && A.size) ctx.push('عناوين جلسات أخرى لا تكررها حرفيًا: ' + [...A].slice(0, 15).join('، '));
  try { const o = await Promise.race([groq([{ role: 'system', content: SYS_TITLE }, { role: 'user', content: ctx.join('\n') }], 120, 0.3), new Promise((_, no) => setTimeout(() => no(new Error('title timeout')), 6000))]);
    const t = cleanTitle(o && o.title, text); if (t) return { title: t, source: 'llm' }; } catch (e) { console.error('title', e.message); }
  return { title: noEmoji(fb), source: 'fallback' }; }

const hits = new Map();

// -- Voice via ElevenLabs: the key lives in data/elevenlabs_key and never reaches the browser --
const EL_KEY = (() => { try { return fs.readFileSync(path.join(DATA, 'elevenlabs_key'), 'utf8').trim(); } catch { return ''; } })();
const EL_VOICE = process.env.TR_EL_VOICE || 'JBFqnCBsd6RMkjVDRZzb', EL_MODEL = 'eleven_flash_v2_5', EL_MAX = 420;
const L3 = { ara: ['ar', 'Arabic'], eng: ['en', 'English'], urd: ['ur', 'Urdu'], hin: ['hi', 'Hindi'], fra: ['fr', 'French'], spa: ['es', 'Spanish'], deu: ['de', 'German'], tur: ['tr', 'Turkish'], rus: ['ru', 'Russian'],
  zho: ['zh', 'Chinese'], cmn: ['zh', 'Chinese'], jpn: ['ja', 'Japanese'], kor: ['ko', 'Korean'], ita: ['it', 'Italian'], por: ['pt', 'Portuguese'], ind: ['id', 'Indonesian'], msa: ['ms', 'Malay'], zsm: ['ms', 'Malay'],
  fil: ['fil', 'Filipino'], tgl: ['fil', 'Filipino'], ben: ['bn', 'Bengali'], tam: ['ta', 'Tamil'], mal: ['ml', 'Malayalam'], fas: ['fa', 'Persian'], pes: ['fa', 'Persian'], nld: ['nl', 'Dutch'], pol: ['pl', 'Polish'], ukr: ['uk', 'Ukrainian'],
  ell: ['el', 'Greek'], swe: ['sv', 'Swedish'], vie: ['vi', 'Vietnamese'], tha: ['th', 'Thai'], pus: ['ps', 'Pashto'], nep: ['ne', 'Nepali'], sin: ['si', 'Sinhala'] };
const langOf = c => { c = String(c || 'ara').toLowerCase(); if (L3[c]) return { code: c, iso1: L3[c][0], name: L3[c][1] }; const x = Object.entries(L3).find(([, v]) => v[0] === c); return x ? { code: x[0], iso1: x[1][0], name: x[1][1] } : { code: c, iso1: null, name: c }; };
const vhits = new Map(), trhits = new Map(), TRC = new Map();
function trLimited(ip) { const now = Date.now(), a = (trhits.get(ip) || []).filter(t => now - t < 60e3); a.push(now); trhits.set(ip, a); return a.length > 40; }
function vLimited(ip) { const now = Date.now(), a = (vhits.get(ip) || []).filter(t => now - t < 60e3); a.push(now); vhits.set(ip, a); return a.length > 20; }
function readRaw(req, max) { return new Promise((ok, no) => { let n = 0; const b = []; req.on('data', c => { n += c.length; if (n > max) { no(new Error('big')); req.destroy(); } else b.push(c); }); req.on('end', () => ok(Buffer.concat(b))); req.on('error', no); }); }
async function translate(text, toName) {   // Translation only; numbers stay unchanged
  const j = await groq([{ role: 'system', content: `Translate the user text into ${toName}. Keep every number, unit and proper name exactly as written (digits stay digits). Place and plant names are names, never translate their meaning: مزيرعة = Mzaira'a, ليوا = Liwa, الغاف = Ghaf, السمر = Samr, الأرطى = Arta, الرمث = Rimth (Haloxylon), الثمام = Thmam grass, السدر = Sidr, الجهنمية = Bougainvillea, رِمث = Rimth. Do not add, remove or explain anything. Return JSON only: {"t":"<translation>"}` }, { role: 'user', content: text }], 900);
  return typeof j.t === 'string' && j.t.trim() ? j.t.trim() : null;
}
function clip(t, max) { t = String(t || '').replace(/\s+/g, ' ').trim(); if (t.length <= max) return t; const c = t.slice(0, max), k = Math.max(c.lastIndexOf('. '), c.lastIndexOf('، '), c.lastIndexOf('؛ '), c.lastIndexOf('? '), c.lastIndexOf('؟ ')); return (k > max * .5 ? c.slice(0, k + 1) : c).trim(); }
async function elSTT(buf, type) {
  const fd = new FormData(); fd.append('model_id', 'scribe_v1'); fd.append('tag_audio_events', 'false'); fd.append('file', new Blob([buf], { type: type || 'audio/webm' }), 'speech.webm');
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), 30000);
  try { const r = await fetch('https://api.elevenlabs.io/v1/speech-to-text', { method: 'POST', headers: { 'xi-api-key': EL_KEY }, body: fd, signal: ac.signal }); const j = await r.json(); if (!r.ok) throw new Error('stt ' + r.status + ' ' + JSON.stringify(j.detail || j).slice(0, 120)); return j; } finally { clearTimeout(t); }
}
async function elTTS(text, iso1) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), 30000);
  try { const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${EL_VOICE}?output_format=mp3_44100_64`, { method: 'POST', signal: ac.signal, headers: { 'xi-api-key': EL_KEY, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify(Object.assign({ text, model_id: EL_MODEL }, iso1 && iso1 !== 'fil' ? { language_code: iso1 } : {})) });
    if (!r.ok) { const e = await r.text(); throw new Error('tts ' + r.status + ' ' + e.slice(0, 160)); } return Buffer.from(await r.arrayBuffer()); } finally { clearTimeout(t); }
}
const PRE_IP = new Map(); setInterval(() => PRE_IP.clear(), 600e3).unref();
function limited(ip) { const now = Date.now(), a = (hits.get(ip) || []).filter(t => now - t < 60e3); a.push(now); hits.set(ip, a); return a.length > 12; }
setInterval(() => { const now = Date.now(); for (const [k, a] of hits) if (!a.some(t => now - t < 60e3)) hits.delete(k); }, 300e3).unref();
// Text bodies over 1 KB are gzip-compressed when the browser accepts it (a plan response is several hundred KB of JSON); static files keep their compressed copy
const GZC = new Map();
function send(res, code, body, type = MIME['.json'], extra = {}) {
  const h = { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', ...extra }, ae = res.req && res.req.headers['accept-encoding'] || '';
  if (res.req && body) res.req._gz = { raw: body.length, gz: null, ms: 0 };
  if (body && body.length > 1024 && /gzip/.test(ae) && /json|html|javascript|css|text|svg/.test(type)) { const t = Date.now(), key = extra.gzKey;
    let z = key && GZC.get(key); if (!z) { z = zlib.gzipSync(body, { level: 6 }); if (key) { if (GZC.size > 60) GZC.clear(); GZC.set(key, z); } }
    if (res.req) res.req._gz = { raw: body.length, gz: z.length, ms: Date.now() - t }; h['Content-Encoding'] = 'gzip'; h.Vary = 'Accept-Encoding'; body = z; }
  delete h.gzKey; res.writeHead(code, h); res.end(body); }
const J = (res, o, code = 200) => send(res, code, JSON.stringify(o), MIME['.json'], { 'Cache-Control': 'no-store' });
function readBody(req, max = 64e3) { return new Promise((ok, no) => { let n = 0; const b = []; req.on('data', c => { n += c.length; if (n > max) { no(new Error('big')); req.destroy(); } else b.push(c); }); req.on('end', () => { try { ok(JSON.parse(Buffer.concat(b) || '{}')); } catch (e) { no(e); } }); }); }
const ERR_AR = { gpu_expired: 'انقطع اتصال الـ GPU — يمكنك إعادة المحاولة أو بدء دراسة جديدة', cancelled: 'أُلغيت الدراسة — يمكنك بدء دراسة جديدة', simulation_timeout: 'انتهت مهلة تشغيل الشبكة العصبية والمحرك — لا توجد نتيجة', sandbox_not_ready: 'الـ Sandbox لم يجهز بعد — حاول بعد دقيقة', no_valid_points: 'لا توجد نقاط صالحة للزراعة داخل حدود ليوا في هذه المنطقة', verification_failed: 'رفضت بوابة التحقق الرد لأنه لا يطابق إيصال المحاكاة — لا توجد نتيجة', receipt_invalid: 'فشل التحقق من إيصال المحاكاة' };
function fail(res, e) { const code = e.code || 'simulation_failed'; console.error('fail', code, e.message); J(res, { status: code, error: ERR_AR[code] || 'فشل تشغيل الشبكة العصبية أو المحرك — لا توجد نتيجة' }, code === 'no_valid_points' ? 422 : code === 'simulation_timeout' ? 504 : 502); }

function validZone(z) {
  if (!z || typeof z !== 'object') return null; const num = v => Number.isFinite(+v), ll = p => Array.isArray(p) && p.length === 2 && num(p[0]) && num(p[1]);
  if (['circle', 'hex'].includes(z.shape) && ll(z.center) && num(z.radius_m)) return { shape: z.shape, center: z.center.map(Number), radius_m: +z.radius_m };
  if (z.shape === 'square' && ll(z.center) && num(z.half_m)) return { shape: 'square', center: z.center.map(Number), half_m: +z.half_m };
  if (z.shape === 'polygon' && Array.isArray(z.polygon) && z.polygon.length >= 3 && z.polygon.length <= 60 && z.polygon.every(ll)) return { shape: 'polygon', polygon: z.polygon.map(p => p.map(Number)) };
  return null;
}

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'), p = u.pathname.replace(/^\/testrimth/, '') || '/';
  const ip = req.headers['x-real-ip'] || req.socket.remoteAddress;
  try {
    if (req.method === 'GET' && (p === '/' || p === '/index.html')) { const f = path.join(PUB, 'index.html'); return send(res, 200, fs.readFileSync(f), MIME['.html'], { 'Cache-Control': 'no-cache', gzKey: f + fs.statSync(f).mtimeMs }); }
    if (req.method === 'GET' && /^\/(i18n\/(en\.json|i18n\.js)|tour\/tour\.js|neural\/neural-panel\.js|export\/plan-export\.js|vendor\/(leaflet\.(js|css)|images\/[\w-]+\.png)|brand\/[\w-]+\.(png|ico)|[\w-]+\.(js|css|svg|png))$/.test(p)) {
      const f = path.join(PUB, p); if (!f.startsWith(PUB) || !fs.existsSync(f)) return send(res, 404, 'not found', 'text/plain');
      return send(res, 200, fs.readFileSync(f), MIME[path.extname(f)] || 'application/octet-stream', { 'Cache-Control': 'public, max-age=3600', gzKey: f + fs.statSync(f).mtimeMs });
    }
    if (req.method === 'GET' && p === '/api/live') { const L = await getLiwa('live'); return J(res, { date: L.date, kpis: L.kpis, sites: (L.sites || []).map(s => ({ i: s.i, cell: s.cell })) }); }
    if (req.method === 'GET' && p === '/api/meta') { await ready; if (!META) return J(res, { status: 'sandbox_not_ready' }, 503); return J(res, Object.assign({}, META.meta, { gen: META.gen, budget: META.budget, combos_open: META.combos_open, snapshot: META.snapshot_sha256.slice(0, 12), species: META.species, ai: !!GROQ_KEY })); }
    const rm = /^\/api\/receipt\/([0-9a-f]{16})$/.exec(p);
    if (req.method === 'GET' && rm) { const f = path.join(RCPT, rm[1] + '.json'); if (!fs.existsSync(f)) return J(res, { status: 'not_found' }, 404); const rc = JSON.parse(fs.readFileSync(f, 'utf8')); return J(res, Object.assign({ checksum_verified: receiptOk(rc) }, rc)); }
    if (req.method === 'POST' && (p === '/api/chat' || p === '/api/zone')) {
      if (limited(ip)) return J(res, { status: 'rate_limited', error: 'كثرت الطلبات، انتظر دقيقة' }, 429);
      const b = await readBody(req);
      if (p === '/api/zone') {
        const z = validZone(b.zone); if (!z) return J(res, { status: 'bad_zone', error: 'شكل المنطقة غير صالح' }, 400);
        const sp0 = Array.isArray(b.species) ? b.species.map(String) : [], bad = sp0.filter(k => BAN.BANNED.some(x => x.key === k || BAN.bannedIn(k).length));
        if (bad.length) return J(res, { status: 'banned_species', error: 'نوع محظور أو غازي لا يدخل أي خطة: ' + bad.join(', '), banned: bad }, 400);
        const species = sp0.filter(k => SP4[k]);
        const j = newJob({ source: 'zone', zone: z, species }, noEmoji(b.title || '')); j.lang = b.lang === 'en' ? 'en' : 'ar'; j.ip = ip; return J(res, jobView(j), 202);
      }
      const msgs = (Array.isArray(b.messages) ? b.messages : []).slice(-10).map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '').slice(0, 2000) })).filter(m => m.content);
      if (!msgs.length || msgs[msgs.length - 1].role !== 'user') return J(res, { status: 'bad_request', error: 'رسالة فارغة' }, 400);
      try { const o = await chat(msgs, b.receipt_id, b.lang === 'en' ? 'en' : 'ar'); const cj = o && o.job_id && JOBS.get(o.job_id); if (cj) cj.ip = ip; return J(res, o); } catch (e) { return fail(res, e); }
    }
    if (req.method === 'POST' && p === '/api/trees/prewarm') {   // the zone being drawn (or the visible map while a drawing tool is open): its trees are read from the satellite image before the study starts
      const b = await readBody(req, 8e3), z = validZone(b.zone); if (!z) return J(res, { status: 'bad_zone' }, 400);
      const now = Date.now(); if (RUNNING || QUEUE.length || now - (PRE_IP.get(ip) || 0) < 1500) return J(res, { status: 'skipped' }); PRE_IP.set(ip, now);
      TREES.prewarm(z, Math.min(200, Math.max(20, +b.limit || 160))).then(s => { if (s && s.blocks) console.log('trees prewarm', JSON.stringify(s)); }).catch(e => console.error('trees prewarm', e.message));
      return J(res, { status: 'started' }, 202);
    }
    if (req.method === 'POST' && p === '/api/zone/cancel') {   // the job id is a random 64-bit value known only to the browser that started the study
      const b = await readBody(req, 2e3), j = /^[0-9a-f]{16}$/.test(String(b.job_id || '')) && JOBS.get(b.job_id); if (!j) return J(res, { status: 'not_found' }, 404);
      const done = cancelJob(j); return J(res, { status: done ? 'cancelled' : j.status, job_id: j.id });
    }
    if (req.method === 'POST' && p === '/api/title') { const b = await readBody(req, 8e3); return J(res, await makeTitle(typeof b.text === 'string' ? b.text.slice(0, 600) : '', b.receipt_id, b.zone && typeof b.zone === 'object' ? b.zone : null, b.avoid)); }
    if (req.method === 'POST' && p === '/api/approve') {
      const b = await readBody(req); const id = String(b.receipt_id || ''); if (!/^[0-9a-f]{16}$/.test(id)) return J(res, { status: 'bad_request' }, 400);
      const f = path.join(RCPT, id + '.json'); if (!fs.existsSync(f)) return J(res, { status: 'not_found' }, 404);
      const rc = JSON.parse(fs.readFileSync(f, 'utf8')); if (!receiptOk(rc)) return J(res, { status: 'receipt_invalid' }, 409);
      const af = path.join(DATA, 'approved.json'); let all = []; try { all = JSON.parse(fs.readFileSync(af, 'utf8')); } catch { }
      all.push({ at: new Date().toISOString(), receipt_id: id, checksum: rc.checksum, champion_gen: rc.champion_gen, trees: rc.tree_placements.length });
      fs.writeFileSync(af + '.tmp', JSON.stringify(all.slice(-500), null, 1)); fs.renameSync(af + '.tmp', af);
      return J(res, { status: 'ok', n: all.length });
    }
    if (req.method === 'GET' && p === '/gpu/worker.py') return send(res, 200, fs.readFileSync(path.join(PUB, 'gpu', 'worker.py')), 'text/plain; charset=utf-8', { 'Cache-Control': 'no-store' });
    if (req.method === 'GET' && p === '/api/weather') { try { const f = await forecast(); return J(res, { fetched_at: f.fetched_at, source: f.source, today: { date: f.time[0], tmax: f.temperature_2m_max[0], wind_kmh: f.wind_speed_10m_max[0], gust_kmh: f.wind_gusts_10m_max[0], dir_deg: f.wind_direction_10m_dominant[0], rh: f.relative_humidity_2m_mean[0] } }); } catch { return J(res, { status: 'weather_unavailable' }, 503); } }
    if (req.method === 'GET' && p === '/api/gpu/status') return J(res, { online: gpuOnline(), device: GPU.device, version: GPU.ver || null, canopy: GPU.ver === GPU_VER && (GPU.caps || []).includes('canopy'), last_seen_s: GPU.seen ? Math.round((Date.now() - GPU.seen) / 1000) : null, busy: !!(GPU.pending && GPU.pending.claimed), outdated: GPU.outdated && Date.now() - GPU.outdated.at < 60000 ? { version: GPU.outdated.version, device: GPU.outdated.device, need: GPU_VER } : null });
    if (p === '/api/gpu/claim' && req.method === 'GET') {
      if (!tokOk(req.headers['x-tr-token'])) return J(res, { error: 'unauthorized' }, 403);
      if (!GPU_OK.has(req.headers['x-worker'])) { GPU.outdated = { version: String(req.headers['x-worker'] || '').slice(0, 20), device: String(req.headers['x-device'] || '').slice(0, 60), at: Date.now() }; return J(res, { error: 'outdated_worker', need: GPU_VER }, 426); }
      GPU.seen = Date.now(); GPU.device = String(req.headers['x-device'] || '').slice(0, 60); GPU.ver = req.headers['x-worker']; GPU.caps = String(req.headers['x-caps'] || '').split(',');
      const who = ip + '|' + GPU.device; GPU.stale = null;
      { const T = GPU.pending; if (T && T.claimed && T.by === who && Date.now() - T.at > 2000) gpuLost(T, 'worker_restarted'); }   // asking for new work while holding a task means that task was dropped
      const wip = { 'X-TR-Client-IP': String(ip).slice(0, 45) }, give = T => { T.claimed = true; T.at = Date.now(); T.by = who; GPU.seen = T.at; T.t2 = setTimeout(() => gpuLost(T, 'no_result'), LOST_MS); send(res, 200, JSON.stringify(T.task), MIME['.json'], Object.assign({ 'Cache-Control': 'no-store' }, wip)); };
      if (GPU.pending && !GPU.pending.claimed) return give(GPU.pending);
      GPU.polling++; let done = false; const fin = () => { if (done) return; done = true; GPU.polling--; GPU.seen = Date.now(); GPU.waiters = GPU.waiters.filter(f => f !== w); };
      const w = T => { fin(); give(T); };
      GPU.waiters.push(w); const tm = setTimeout(() => { fin(); res.writeHead(204, wip); res.end(); }, 25000); req.on('close', () => { clearTimeout(tm); fin(); }); return;
    }
    if (p === '/api/gpu/result' && req.method === 'POST') {
      if (!tokOk(req.headers['x-tr-token'])) return J(res, { error: 'unauthorized' }, 403);
      GPU.seen = Date.now();
      return readBody(req, 6e6).then(r => { const T = GPU.pending;
        if (GPU.stale && r.task === GPU.stale.id) { GPU.stale = null; return J(res, { status: 'discarded' }); }   // result of a cancelled study: the worker goes straight back to polling
        if (!T || !T.claimed || r.task !== T.id) return J(res, { status: 'no_task' }, 409);
        if (T.task.mode === 'canopy') { if (!canopyValid(r, T)) { T.done({ fallback: 'invalid' }); return J(res, { status: 'rejected' }, 422); } T.done({ canopy: r }); return J(res, { status: 'accepted' }); }
        if (!gpuValid(r, T)) { T.done({ fallback: 'invalid' }); return J(res, { status: 'rejected' }, 422); }
        T.done({ scores: r.scores, ms: r.ms, lanes: r.lanes, scenarios: r.scenarios, configs: r.configs, days: r.days, device: String(r.device).slice(0, 60), dtype: String(r.dtype).slice(0, 12), cuda: r.cuda === true, task: T.id, s2: r.s2 ? { idx: r.s2.idx, scores: r.s2.scores, surv: r.s2.surv, p10: r.s2.p10, ms: r.s2.ms, lanes: r.s2.lanes, scenarios: r.s2.scenarios, days: r.s2.days } : undefined });
        return J(res, { status: 'accepted' }); }).catch(() => J(res, { status: 'bad_body' }, 400));
    }
    const jm = /^\/api\/job\/([0-9a-f]{16})$/.exec(p);
    const jp = /^\/api\/job\/([0-9a-f]{16})\/preview$/.exec(p);
    if (req.method === 'GET' && jp) { const j = JOBS.get(jp[1]); if (!j || !j.preview) return J(res, { status: 'not_found' }, 404); return J(res, j.preview); }
    const jl = /^\/api\/job\/([0-9a-f]{16})\/lab$/.exec(p);
    if (req.method === 'GET' && jl) { const j = JOBS.get(jl[1]); if (!j) return J(res, { status: 'not_found' }, 404); return J(res, j.lab || { status: 'none' }); }
    const jn = /^\/api\/job\/([0-9a-f]{16})\/narration$/.exec(p);
    if (req.method === 'GET' && jn) { const j = JOBS.get(jn[1]); if (!j) return J(res, { status: 'not_found' }, 404); return J(res, j.narr || { status: 'none' }); }
    if (req.method === 'GET' && jm) { const j = JOBS.get(jm[1]); if (!j) return J(res, { status: 'not_found' }, 404); const t = Date.now(), v = jobView(j); J(res, v);
      if (j.status === 'done' && !j.sent) { j.sent = 1; const g = req._gz || {}; console.log('timing send', j.id, JSON.stringify({ result_ready_to_sent_ms: t - j.doneAt, serialize_gzip_ms: Date.now() - t, json_kb: Math.round((g.raw || 0) / 1024), gzip_kb: g.gz != null ? Math.round(g.gz / 1024) : null, total_ms: Date.now() - j.created })); }
      return; }
    if (req.method === 'POST' && p === '/api/tr') {   // display translation for free text (LLM replies, titles); numbers must survive unchanged
      if (trLimited(ip)) return J(res, { error: 'rate_limited' }, 429);
      const b = await readBody(req, 24e3), toAr = b.to === 'ar', A = (Array.isArray(b.texts) ? b.texts : []).slice(0, 8).map(s => String(s || '').slice(0, 1600));
      const out = await Promise.all(A.map(async s => { const k = s.trim(); if (!k) return null; const ck = (toAr ? 'ar|' : 'en|') + k; if (TRC.has(ck)) return TRC.get(ck);
        try { const t = await translate(k, toAr ? 'Arabic' : 'English'); if (!t || /[\u0600-\u06FF]/.test(t) !== toAr) return null;
          const dg = x => (x.match(/\d+(?:\.\d+)?/g) || []).sort().join(','), src = k.replace(/[\u0660-\u0669]/g, c => c.charCodeAt(0) - 0x660);
          if (dg(src) !== dg(t)) { console.error('tr numbers changed'); return null; }
          if (TRC.size > 3000) TRC.delete(TRC.keys().next().value); TRC.set(ck, t); return t; } catch (e) { console.error('tr', e.message); return null; } }));
      return J(res, { t: out });
    }
    if (req.method === 'GET' && p === '/api/health') return J(res, { ok: true, sandbox: !!META, gen: META && META.gen });
    send(res, 404, '{"status":"not_found"}');
  } catch (e) { fail(res, e); }
}).listen(PORT, HOST, () => console.log('testrimth on', PORT));
