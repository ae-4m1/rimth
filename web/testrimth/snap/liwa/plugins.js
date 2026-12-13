'use strict';
/**
 * Sandboxed physics plugin layer, Liwa twin
 * * The research brain does not write free JavaScript. Every discovered 'code unit' is a JSON specification:
 * - a derived sense (equation) -> a new input node injected into the NEAT brain
 * - a new intervention (a daily physical effect with per-channel equations) -> a new output node bound to it
 * Every equation goes through: whitelist tokenizer -> AST -> validation (variables/functions/size/depth/constants) -> code generation from the validated tree only
 * -> two extra belts (character check + a check of every identifier in the generated code: s.<allowed variable> or P.<frozen function>).
 * The generated code sees no require, no process and no global variable: no access to the system, files or network.
 * Then static physical checks on a probe of realistic states: channel limits (approximate mass/energy conservation) and a realistic cost in AED.
 * At runtime: any non-finite output = 0, and every channel is clipped to its limits every day.
 */

// ===== Allowed variables (today's state, the site and the batch) =====
const VARS = {
  tmax: 'العظمى °م', rh: 'الرطوبة %', rain: 'المطر مم', et0: 'التبخر-نتح مم', dp: 'جهد انجراف الرمال اليومي',
  drift: 'خطر الانجراف 0..1', rel: 'الموضع على الكثيب 0..1', gwd: 'عمق الماء الجوفي م', gwec: 'ملوحة الماء الجوفي dS/m', perc: 'ترشيح الرمل 0..1',
  sabkha: 'سبخة 0/1', ec: 'ملوحة التربة الفعالة dS/m', age: 'العمر بالسنوات', canopy: 'المظلة م²', health: 'الصحة 0..1', bur: 'الدفن سم',
  ws: 'الإجهاد المائي 0..1', moist: 'رطوبة الجذور 0..1', fence: 'سياج 0..1', month: 'الشهر 0..11',
};
const FNS1 = ['abs', 'sqrt', 'tanh', 'clamp01'], FNS2 = ['min', 'max'];
const MAX_NODES = 32, MAX_DEPTH = 7, MAX_CONST = 500;

// ===== Effect channels: hard general physical limits (no add-on may exceed them whatever the studies claim) =====
const CHANNELS = {
  water:  { ar: 'ماء إضافي (لتر/نبتة/يوم)', lo: 0, hi: 1.2 },   // Radiative dew harvest <= ~0.6 L/m2/night x <= 2 m2 collector per plant
  awc:    { ar: 'سعة حفظ الماء (+نسبة)', lo: 0, hi: 0.6 },
  evap:   { ar: 'خفض التبخر من التربة', lo: 0, hi: 0.4 },
  salt:   { ar: 'خفض تراكم الملح', lo: 0, hi: 0.5 },
  heat:   { ar: 'خفض ضرر الحرارة', lo: 0, hi: 0.3 },
  burial: { ar: 'خفض تدفق الرمل/الدفن', lo: 0, hi: 0.7 },
  est:    { ar: 'خفض نفوق التأسيس', lo: 0, hi: 0.3 },
  growth: { ar: 'تسريع النمو', lo: 0, hi: 0.25 },
  root:   { ar: 'تسريع تعمّق الجذور', lo: 0, hi: 0.3 },
};

// ===== Cross-disciplinary mechanism library (templates) =====
// mag is extracted from numbers in the studies, then discounted by a transfer factor (lab/other field -> Liwa field) and clipped to [magLo, magHi]
const TEMPLATES = {
  dew: {
    domain: 'atmospheric', ar: 'مكثّفات ندى إشعاعية', en: 'radiative dew condensers',
    ax: ['dew harvesting', 'dew condensation', 'radiative cooling water'], queries: ['radiative dew condenser yield arid', 'passive dew harvesting desert', 'dew water collection radiative cooling', 'atmospheric water harvesting dew yield'],
    keys: /dew|condens|atmospheric water|fog/i, unit: 'lpm2', magLo: 0.05, magHi: 0.6, transfer: 0.6,
    sensors: [
      { ar: 'جهد الندى (رطوبة عالية ونهار أبرد)', expr: 'clamp01((rh - 45) / 40) * clamp01((44 - tmax) / 22)' },
      { ar: 'جهد الندى × العطش', expr: 'clamp01((rh - 50) / 35) * clamp01((42 - tmax) / 20) * (0.5 + ws)' },
    ],
    effects: { water: 'MAG * 1.5 * clamp01((rh - 45) / 40) * clamp01((44 - tmax) / 22)' },   // 1.5 m2 collector per plant
    bounds: { water: 0.9 }, cost: [60, 180], upkeep: [4, 15], life: 8,
  },
  hydrogel: {
    domain: 'materials', ar: 'هيدروجيل فائق الامتصاص في حفرة الزراعة', en: 'superabsorbent hydrogel',
    ax: ['hydrogel soil', 'superabsorbent water'], queries: ['superabsorbent polymer sandy soil water retention', 'hydrogel amendment sand water holding capacity', 'superabsorbent hydrogel desert seedling survival'],
    keys: /hydrogel|superabsorb|polymer/i, unit: 'pct', magLo: 0.05, magHi: 0.5, transfer: 0.5,
    sensors: [
      { ar: 'فجوة حفظ الماء (رمل سريع الترشيح × تبخر)', expr: 'perc * clamp01(et0 / 10)' },
      { ar: 'رطوبة الجذور المنخفضة × الترشيح', expr: 'clamp01(1 - moist) * perc' },
    ],
    // Degrades over ~3 years, and salinity weakens its swelling
    effects: { awc: 'MAG * max(0, 1 - age / 3) * (1 - min(0.6, ec / 30))', evap: 'MAG * 0.2 * max(0, 1 - age / 3)' },
    bounds: { awc: 0.5, evap: 0.1 }, cost: [4, 12], upkeep: [0, 2], life: 3,
  },
  biochar: {
    domain: 'materials', ar: 'فحم حيوي (Biochar) مخلوط بالرمل', en: 'biochar amendment',
    ax: ['biochar soil', 'biochar water'], queries: ['biochar sandy soil water retention salinity', 'biochar amendment saline sandy soil', 'biochar arid soil plant growth'],
    keys: /biochar|char\b|pyrolys/i, unit: 'pct', magLo: 0.03, magHi: 0.35, transfer: 0.5,
    sensors: [
      { ar: 'مؤشر إجهاد الملوحة', expr: 'clamp01(ec / 20)' },
      { ar: 'ملوحة × ترشيح', expr: 'clamp01(ec / 20) * (0.5 + 0.5 * perc)' },
    ],
    effects: { awc: 'MAG * 0.8', salt: 'MAG * 0.6 * clamp01(ec / 10)', growth: 'MAG * 0.2' },
    bounds: { awc: 0.3, salt: 0.25, growth: 0.08 }, cost: [6, 18], upkeep: [0, 1], life: 20,
  },
  biocrust: {
    domain: 'soil_microbiology', ar: 'تلقيح قشرة حيوية (بكتيريا زرقاء) لتثبيت الرمل', en: 'biological soil crust inoculation',
    ax: ['biocrust', 'cyanobacteria soil', 'soil crust erosion'], queries: ['cyanobacteria inoculation sand stabilization', 'biological soil crust sand fixation wind erosion', 'biocrust inoculation dune stabilization'],
    keys: /crust|cyanobacter|microb|inocul/i, unit: 'pct', magLo: 0.05, magHi: 0.6, transfer: 0.4,
    sensors: [
      { ar: 'صلاحية القشرة الحيوية (رطوبة ورياح أهدأ)', expr: 'clamp01(rh / 60) * clamp01(1 - dp / 40)' },
      { ar: 'انجراف × صلاحية القشرة', expr: 'drift * clamp01(rh / 60) * clamp01(1 - bur / 40)' },
    ],
    // Heavy burial kills the crust
    effects: { burial: 'MAG * clamp01(1 - bur / 30)', est: 'MAG * 0.2 * clamp01(1 - bur / 30)' },
    bounds: { burial: 0.5, est: 0.1 }, cost: [3, 10], upkeep: [0, 2], life: 6,
  },
  aero: {
    domain: 'aerodynamics', ar: 'مصدّات مسامية مُحسّنة ديناميكياً هوائياً (مسامية ~40%)', en: 'optimised-porosity windbreak',
    ax: ['sand fence', 'windbreak porosity', 'aeolian sand transport'], queries: ['porous fence optimal porosity sand flux reduction', 'windbreak porosity aeolian sand transport', 'sand fence aerodynamics wind tunnel shelter'],
    keys: /porosit|windbreak|fence|shelter|wind tunnel/i, unit: 'pct', magLo: 0.1, magHi: 0.7, transfer: 0.5,
    sensors: [
      { ar: 'تعرّض للقص الريحي (انجراف × رياح × ارتفاع الموضع)', expr: 'drift * clamp01(dp / 30) * (0.5 + 0.5 * rel)' },
      { ar: 'دفن متراكم × انجراف', expr: 'clamp01(bur / 40) * (0.3 + drift)' },
    ],
    effects: { burial: 'MAG * clamp01(drift * 2)', heat: 'MAG * 0.05' },
    bounds: { burial: 0.6, heat: 0.03 }, cost: [8, 25], upkeep: [1, 4], life: 5,
  },
};

// ===== Parser, validation and code generation =====
function tokenize(src) {
  if (typeof src !== 'string' || src.length > 300) throw new Error('صيغة طويلة أو غير نصية');
  const out = []; let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    const m = /^(\d+(\.\d+)?|\.\d+)/.exec(src.slice(i)); if (m) { out.push({ k: 'num', v: +m[0] }); i += m[0].length; continue; }
    const id = /^[a-zA-Z][a-zA-Z0-9]*/.exec(src.slice(i)); if (id) { out.push({ k: 'id', v: id[0] }); i += id[0].length; continue; }
    if ('+-*/(),<>'.includes(c)) { out.push({ k: c }); i++; continue; }
    throw new Error('رمز غير مسموح: ' + c);
  }
  return out;
}
function parse(src) {
  const T = tokenize(src); let p = 0;
  const peek = () => T[p], eat = k => { if (!T[p] || T[p].k !== k) throw new Error('متوقع ' + k); return T[p++]; };
  function expr() { let a = term(); while (peek() && (peek().k === '+' || peek().k === '-')) { const o = T[p++].k; a = { t: 'op', o, a, b: term() }; } return a; }
  function term() { let a = factor(); while (peek() && (peek().k === '*' || peek().k === '/')) { const o = T[p++].k; a = { t: 'op', o, a, b: factor() }; } return a; }
  function factor() {
    const x = peek(); if (!x) throw new Error('نهاية غير متوقعة');
    if (x.k === 'num') { p++; return { t: 'num', v: x.v }; }
    if (x.k === '-') { p++; if (T[p] && T[p].k === 'num') return { t: 'num', v: -T[p++].v }; return { t: 'fn', f: 'neg', a: factor() }; }
    if (x.k === '(') { p++; const e = expr(); eat(')'); return e; }
    if (x.k === 'id') {
      p++;
      if (FNS2.includes(x.v)) { eat('('); const a = expr(); eat(','); const b = expr(); eat(')'); return { t: 'op', o: x.v, a, b }; }
      if (FNS1.includes(x.v)) { eat('('); const a = expr(); eat(')'); return { t: 'fn', f: x.v, a }; }
      if (Object.prototype.hasOwnProperty.call(VARS, x.v)) return { t: 'var', n: x.v };
      throw new Error('متغير أو دالة غير مسموحة: ' + x.v);
    }
    throw new Error('رمز في غير موضعه');
  }
  const ast = expr(); if (p !== T.length) throw new Error('رموز زائدة');
  return { ast, nodes: validate(ast) };
}
function validate(ast) {
  let n = 0;
  const walk = (x, d) => {
    if (!x || typeof x !== 'object') throw new Error('عقدة غير صالحة');
    if (++n > MAX_NODES) throw new Error('أكثر من ' + MAX_NODES + ' عقدة'); if (d > MAX_DEPTH) throw new Error('عمق أكبر من ' + MAX_DEPTH);
    switch (x.t) {
      case 'num': if (typeof x.v !== 'number' || !Number.isFinite(x.v) || Math.abs(x.v) > MAX_CONST) throw new Error('ثابت غير صالح'); return;
      case 'var': if (!Object.prototype.hasOwnProperty.call(VARS, x.n)) throw new Error('متغير غير مسموح'); return;
      case 'op': if (!['+', '-', '*', '/', 'min', 'max'].includes(x.o)) throw new Error('عملية غير مسموحة'); walk(x.a, d + 1); walk(x.b, d + 1); return;
      case 'fn': if (!['neg'].concat(FNS1).includes(x.f)) throw new Error('دالة غير مسموحة'); walk(x.a, d + 1); return;
      default: throw new Error('نوع عقدة غير مسموح');
    }
  };
  walk(ast, 0); return n;
}
function show(x) {
  switch (x.t) {
    case 'num': return String(+x.v.toFixed(4));
    case 'var': return x.n;
    case 'op': return x.o === 'min' || x.o === 'max' ? `${x.o}(${show(x.a)}, ${show(x.b)})` : `(${show(x.a)} ${x.o} ${show(x.b)})`;
    case 'fn': return x.f === 'neg' ? `-(${show(x.a)})` : `${x.f}(${show(x.a)})`;
  }
}
const P = Object.freeze({ div: (a, b) => Math.abs(b) < 1e-6 ? a : a / b, min: Math.min, max: Math.max, abs: Math.abs, sqrt: a => Math.sqrt(Math.abs(a)), tanh: Math.tanh, clamp01: a => a < 0 ? 0 : a > 1 ? 1 : a, neg: a => -a });
function codegen(x) {
  switch (x.t) {
    case 'num': return '(' + Number(x.v) + ')';
    case 'var': return 's.' + x.n;
    case 'op': return x.o === '/' ? `P.div(${codegen(x.a)},${codegen(x.b)})` : x.o === 'min' || x.o === 'max' ? `P.${x.o}(${codegen(x.a)},${codegen(x.b)})` : `(${codegen(x.a)}${x.o}${codegen(x.b)})`;
    case 'fn': return `P.${x.f}(${codegen(x.a)})`;
  }
}
const ALLOWED_IDS = new Set(['s', 'P', 'e'].concat(Object.keys(VARS), Object.keys(P)));
function compileExpr(src) {
  const { ast, nodes } = parse(src), code = codegen(ast);
  if (!/^[\sA-Za-z0-9_.,()+\-*/e]*$/.test(code)) throw new Error('شيفرة غير متوقعة');                       // Belt 2: characters only from a narrow list
  for (const id of code.match(/[A-Za-z_][A-Za-z0-9_]*/g) || []) if (!ALLOWED_IDS.has(id)) throw new Error('معرّف غير مسموح في الشيفرة: ' + id);   // Belt 3
  // eslint-disable-next-line no-new-func
  const f = new Function('s', 'P', '"use strict"; return ' + code + ';');
  const fn = s => { let v; try { v = f(s, P); } catch { v = 0; } return Number.isFinite(v) ? v : 0; };
  return { src: show(ast), nodes, fn };
}

// A probe of realistic Liwa states (summer/winter, crest/sabkha, seedling/mature) for the static checks
function probeStates() {
  const out = [];
  for (const tmax of [22, 34, 44, 50]) for (const rh of [12, 35, 70, 95]) for (const age of [0, 1, 4]) for (const bur of [0, 25]) for (const ec of [2, 15])
    out.push({ tmax, rh, rain: 0, et0: tmax > 40 ? 10 : 5, dp: tmax > 40 ? 25 : 8, drift: 0.6, rel: 0.6, gwd: 30, gwec: 10, perc: 0.8, sabkha: 0, ec, age, canopy: 2, health: 0.8, bur, ws: 0.4, moist: 0.4, fence: 0, month: 6 });
  return out;
}

// ===== Assemble a full unit: all checks plus a runtime object =====
function compileSpec(spec) {
  const checks = [], ok = t => checks.push('OK: ' + t);
  if (!spec || typeof spec !== 'object') throw new Error('مواصفة غير صالحة');
  const T = TEMPLATES[spec.template]; if (!T) throw new Error('آلية غير معروفة في المكتبة: ' + spec.template);
  if (!(spec.mag >= T.magLo && spec.mag <= T.magHi)) throw new Error(`شدة الأثر ${spec.mag} خارج النطاق الواقعي [${T.magLo}, ${T.magHi}]`);
  ok(`الشدة ${spec.mag} ضمن النطاق الواقعي للآلية [${T.magLo}–${T.magHi}]`);
  if (!(spec.cost >= T.cost[0] && spec.cost <= T.cost[1] * 1.5)) throw new Error(`كلفة التركيب ${spec.cost} د/نبتة غير واقعية (الحد الأدنى ${T.cost[0]})`);
  if (!(spec.upkeep >= T.upkeep[0] && spec.upkeep <= T.upkeep[1] * 2)) throw new Error('كلفة الصيانة غير واقعية');
  ok(`كلفة واقعية: تركيب ${spec.cost} د/نبتة (≥ ${T.cost[0]}) + صيانة ${spec.upkeep} د/نبتة/سنة`);
  const sensor = compileExpr(spec.sensor.expr); ok(`الحاسة: شجرة AST من ${sensor.nodes} عقدة، متغيرات وقائمة دوال مسموحة فقط`);
  const effects = [];
  for (const [ch, src] of Object.entries(spec.effects || {})) {
    if (!CHANNELS[ch]) throw new Error('قناة أثر غير مسموحة: ' + ch);
    const c = compileExpr(src), hi = Math.min(CHANNELS[ch].hi, (T.bounds && T.bounds[ch]) || CHANNELS[ch].hi);
    effects.push({ ch, src: c.src, fn: c.fn, lo: CHANNELS[ch].lo, hi, nodes: c.nodes });
  }
  if (!effects.length) throw new Error('لا أثر فيزيائي');
  ok(`${effects.length} قناة أثر، كل معادلة موثّقة الشجرة ومترجمة منها فقط (لا وصول للنظام)`);
  // Conservation limits on the probe: the raw value must not exceed the channel limit by more than 10% (otherwise the equation claims more than physics allows)
  const ps = probeStates();
  for (const e of effects) {
    let mx = -Infinity, mn = Infinity; for (const s of ps) { const v = e.fn(s); if (v > mx) mx = v; if (v < mn) mn = v; }
    if (mn < -1e-9) throw new Error(`القناة ${e.ch} تعطي قيمة سالبة (${mn.toFixed(3)}) — مخالفة للحفظ`);
    if (mx > e.hi * 1.1) throw new Error(`القناة ${e.ch} تتجاوز الحد الفيزيائي: ${mx.toFixed(3)} > ${e.hi}`);
    e.max = +mx.toFixed(3);
    ok(`${CHANNELS[e.ch].ar}: أقصى قيمة على ${ps.length} حالة مسبار = ${e.max} ≤ ${e.hi}`);
  }
  let smx = 0; for (const s of ps) smx = Math.max(smx, Math.abs(sensor.fn(s))); if (smx > 5) throw new Error('الحاسة خارج المدى');
  return { id: spec.id, spec, checks, sensor, effects, cost: spec.cost, upkeep: spec.upkeep, life: T.life };
}
// Empty unit (keeps the node order if an approved unit later fails to load)
const NOOP = id => ({ id, noop: true, checks: [], sensor: { fn: () => 0, src: '0' }, effects: [], cost: 0, upkeep: 0, life: 1 });

function fingerprint(spec) { return `${spec.template}|${Math.round(spec.mag * 20) / 20}|${spec.sensor.expr.replace(/\s+/g, '')}`; }

module.exports = { VARS, CHANNELS, TEMPLATES, compileExpr, compileSpec, fingerprint, NOOP, probeStates };
