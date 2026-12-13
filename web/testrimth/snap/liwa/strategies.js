'use strict';
/**
 * Self-evolving strategy layer, Liwa version (desert variables: dune, drift, burial, groundwater depth and salinity, infiltration)
 * The research/evolution system proposes mathematical formulas and mutates them; they are applied as a layer on top of the neural cell decisions:
 * (1) irrigation and leaching: a surface irrigation multiplier, a deep irrigation multiplier, and the leaching pulse decision
 * (2) spatial planting and windbreaks: site priority (<= 0 = skip) and a planting density multiplier (tighter spacing = dense canopy that blocks wind)
 * * Isolation (sandbox): no free JavaScript is ever executed:
 * - a formula is text in a tiny language (numbers, read-only state variables, + - * /, min/max/abs/sqrt/tanh/clamp01, if(a<b, x, y)) with no loops, strings or properties
 * - the parser builds an AST and rejects any token outside the whitelist; at most 40 nodes, depth 7, and constants within +-1000
 * - code is generated only from the validated tree into a function that receives a frozen copy of the state numbers and a frozen helper object; no access to anything else
 * - a formula cannot touch the budget or the reward: it sees the budget ratio as a read-only number, and its outputs are clipped to safe limits before use
 * - any exception or non-finite output (NaN/Infinity) counts as a runtime error and is replaced by the default; a candidate with one error is rejected
 * - a loop-free tree of <= 40 nodes always terminates; even so, verification time is measured and the candidate is rejected if it exceeds 3x the reference
 */

const MAX_NODES = 40, MAX_DEPTH = 7, MAX_CONST = 1000;

// State variables (read-only, all normalised roughly to 0..1 or +-1)
const VARS = {
  irr: {
    moistS: 'رطوبة الطبقة السطحية', moistD: 'رطوبة الطبقة العميقة', ws: 'الإجهاد المائي', health: 'صحة النبات', age: 'العمر (نسبة لفترة التأسيس)',
    ec: 'الملوحة ÷ تحمّل النوع', et0: 'التبخر-نتح ÷12', tmax: '(الحرارة−40)÷10', rain: 'توقع المطر ÷10مم', drift: 'انجراف الرمال المتوقع',
    burial: 'الدفن ÷ ارتفاع النبات', gwd: 'عمق الماء الجوفي ÷100م', gwec: 'ملوحة الماء الجوفي ÷25', perc: 'ترشيح الرمل',
    msin: 'الموسم (جيب)', mcos: 'الموسم (جيب تمام)', crisis: 'أزمة جارية', budget: 'نسبة الميزانية (قراءة فقط)',
    drought: 'تحمّل النوع للجفاف', surf: 'ري الخلية السطحي ÷ الاحتياج', deep: 'ري الخلية العميق ÷ الاحتياج', leach: 'قرار الخلية للغسيل (0/1)',
  },
  plant: {
    dune: 'الموضع على الكثيب (0 قاع – 1 قمة)', slope: 'الانحدار ÷30', gwd: 'عمق الماء الجوفي ÷100م', gwec: 'ملوحة الماء الجوفي ÷25', perc: 'ترشيح الرمل',
    drift: 'خطر انجراف الرمال', ec: 'ملوحة التربة ÷20', sabkha: 'سبخة (0/1)', access: 'سهولة الوصول للري', cf: 'كثافة الغطاء المحيط',
    go: 'قرار الخلية للزراعة', fit: 'ملاءمة النوع (الخلية)', cost: 'الكلفة ÷ الميزانية', msin: 'الموسم (جيب)', mcos: 'الموسم (جيب تمام)',
    drought: 'تحمّل النوع للجفاف', saltol: 'تحمّل النوع للملوحة ÷20', burtol: 'تحمّل النوع للدفن', binder: 'قدرة النوع على ربط الرمل',
  },
};
// Fields per type: field name -> [default formula (identity = 0), min, max]
// Version 2: every formula is a bounded 'residual adjustment' on top of the champion's decision, not a replacement:
// Irrigation: surface x (1+delta) and deep x (1+delta) within +-25%; leaching: (cell decision 0/1 + delta) > 0.5 within +-1
// Planting: priority = go x fit x (1+delta) within +-100% (below half = defer the site); spacing x (1+delta) within +-30%
const STRAT_V = 2;
const FIELDS = {
  irr: { surf: ['0', -0.25, 0.25], deep: ['0', -0.25, 0.25], leach: ['0', -1, 1] },
  plant: { prio: ['0', -1, 1], spacing: ['0', -0.3, 0.3] },
};
// Apply the residual adjustment to the champion's decision (one place used by training and the live simulation)
const applyIrr = (sL, dL, leach, out) => ({ sL: sL * (1 + out.surf), dL: dL * (1 + out.deep), leach: ((leach ? 1 : 0) + out.leach) > 0.5 });
const applyPlant = (prio0, out) => ({ prio: prio0 * (1 + out.prio), skip: 1 + out.prio < 0.5, spMul: 1 + out.spacing });   // Lowering priority below half = defer this site
// Bottleneck variables preferred when generating formulas (salinity, coastal shock, reserve ratio, evapotranspiration) plus those tied to the current bottleneck
const CORE_VARS = { irr: ['drift', 'tmax', 'budget', 'et0'], plant: ['drift', 'dune', 'gwec', 'cost'] };
const LEVER_VARS = {
  irr: { salt: ['ec', 'gwec', 'leach'], evap: ['et0', 'moistS', 'perc'], water: ['et0', 'moistS', 'moistD', 'perc'], awc: ['moistD', 'perc'], heat: ['tmax', 'et0'], cost: ['budget'], est: ['age', 'health', 'ws'], burial: ['drift', 'burial', 'health'], root: ['moistD', 'gwd', 'age'] },
  plant: { salt: ['gwec', 'sabkha', 'saltol', 'ec'], evap: ['perc', 'dune'], water: ['gwd', 'access', 'perc'], awc: ['perc'], heat: ['msin', 'mcos'], cost: ['cost'], est: ['drift', 'msin'], burial: ['drift', 'burtol', 'binder'], root: ['gwd', 'dune'] },
};
// bneck.axis (optional): the current focus axis from the rotation; its variables are strongly preferred and the preference for fixed core variables is relaxed
function varWeights(kind, bneck) {
  const w = {}; for (const v of Object.keys(VARS[kind])) w[v] = 1;
  const ax = bneck && bneck.axis && bneck.axis.vars ? bneck.axis.vars[kind] || [] : null;
  for (const v of CORE_VARS[kind]) w[v] += ax ? 1 : 4;
  const bw = (bneck && bneck.w) || {}; for (const [L, vs] of Object.entries(LEVER_VARS[kind])) for (const v of vs) w[v] += (ax ? 1.5 : 4) * (bw[L] || 0);
  if (ax) for (const v of ax) if (w[v] != null) w[v] += 8;
  return w;
}
const pickVar = (kind, rng, bneck) => { const w = varWeights(kind, bneck), ks = Object.keys(w); let r = rng() * ks.reduce((a, k) => a + w[k], 0); for (const k of ks) { r -= w[k]; if (r <= 0) return k; } return ks[ks.length - 1]; };
const FNS1 = ['abs', 'sqrt', 'tanh', 'clamp01'], FNS2 = ['min', 'max'];

// ===== Parser: text -> AST (strict whitelist) =====
function tokenize(src) {
  if (typeof src !== 'string' || src.length > 400) throw new Error('صيغة طويلة أو غير نصية');
  const out = []; let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    const m = /^(\d+(\.\d+)?|\.\d+)/.exec(src.slice(i));
    if (m) { out.push({ k: 'num', v: +m[0] }); i += m[0].length; continue; }
    const id = /^[a-zA-Z][a-zA-Z0-9]*/.exec(src.slice(i));
    if (id) { out.push({ k: 'id', v: id[0] }); i += id[0].length; continue; }
    if ('+-*/(),<>'.includes(c)) { out.push({ k: c }); i++; continue; }
    throw new Error('رمز غير مسموح: ' + c);
  }
  return out;
}
function parse(src, kind) {
  const vars = VARS[kind]; if (!vars) throw new Error('نوع غير معروف');
  const T = tokenize(src); let p = 0;
  const peek = () => T[p], eat = k => { if (!T[p] || T[p].k !== k) throw new Error('متوقع ' + k); return T[p++]; };
  function expr() { let a = term(); while (peek() && (peek().k === '+' || peek().k === '-')) { const o = T[p++].k; a = { t: 'op', o, a, b: term() }; } return a; }
  function term() { let a = factor(); while (peek() && (peek().k === '*' || peek().k === '/')) { const o = T[p++].k; a = { t: 'op', o, a, b: factor() }; } return a; }
  function factor() {
    const x = peek(); if (!x) throw new Error('نهاية غير متوقعة');
    if (x.k === 'num') { p++; return { t: 'num', v: x.v }; }
    if (x.k === '-') { p++; if (T[p] && T[p].k === 'num') return { t: 'num', v: -T[p++].v }; return { t: 'fn', f: 'neg', a: factor() }; }   // A negative number = one node (round trip with no depth change)
    if (x.k === '(') { p++; const e = expr(); eat(')'); return e; }
    if (x.k === 'id') {
      p++;
      if (x.v === 'if') { eat('('); const l = expr(); const c = peek(); if (!c || (c.k !== '<' && c.k !== '>')) throw new Error('if يحتاج مقارنة < أو >'); p++; const r = expr(); eat(','); const a = expr(); eat(','); const b = expr(); eat(')'); return { t: 'if', o: c.k, l, r, a, b }; }
      if (FNS2.includes(x.v)) { eat('('); const a = expr(); eat(','); const b = expr(); eat(')'); return { t: 'op', o: x.v, a, b }; }
      if (FNS1.includes(x.v)) { eat('('); const a = expr(); eat(')'); return { t: 'fn', f: x.v, a }; }
      if (Object.prototype.hasOwnProperty.call(vars, x.v)) return { t: 'var', n: x.v };
      throw new Error('متغير أو دالة غير مسموحة: ' + x.v);
    }
    throw new Error('رمز في غير موضعه');
  }
  const ast = expr(); if (p !== T.length) throw new Error('رموز زائدة');
  validate(ast, kind);
  return ast;
}
// Tree validation (called on every tree before code generation, including those produced by mutation)
function validate(ast, kind) {
  let n = 0;
  const walk = (x, d) => {
    if (!x || typeof x !== 'object') throw new Error('عقدة غير صالحة');
    if (++n > MAX_NODES) throw new Error('أكثر من ' + MAX_NODES + ' عقدة'); if (d > MAX_DEPTH) throw new Error('عمق أكبر من ' + MAX_DEPTH);
    switch (x.t) {
      case 'num': if (typeof x.v !== 'number' || !Number.isFinite(x.v) || Math.abs(x.v) > MAX_CONST) throw new Error('ثابت غير صالح'); return;
      case 'var': if (!Object.prototype.hasOwnProperty.call(VARS[kind], x.n)) throw new Error('متغير غير مسموح'); return;
      case 'op': if (!['+', '-', '*', '/', 'min', 'max'].includes(x.o)) throw new Error('عملية غير مسموحة'); walk(x.a, d + 1); walk(x.b, d + 1); return;
      case 'fn': if (!['neg'].concat(FNS1).includes(x.f)) throw new Error('دالة غير مسموحة'); walk(x.a, d + 1); return;
      case 'if': if (x.o !== '<' && x.o !== '>') throw new Error('مقارنة غير مسموحة'); walk(x.l, d + 1); walk(x.r, d + 1); walk(x.a, d + 1); walk(x.b, d + 1); return;
      default: throw new Error('نوع عقدة غير مسموح');
    }
  };
  walk(ast, 0);
  return n;
}
// Tree -> text (for display and storage; re-parsed on load so it always passes validation)
function show(x) {
  switch (x.t) {
    case 'num': return String(+x.v.toFixed(3));
    case 'var': return x.n;
    case 'op': return x.o === 'min' || x.o === 'max' ? `${x.o}(${show(x.a)}, ${show(x.b)})` : `(${show(x.a)} ${x.o} ${show(x.b)})`;
    case 'fn': return x.f === 'neg' ? `-(${show(x.a)})` : `${x.f}(${show(x.a)})`;
    case 'if': return `if(${show(x.l)} ${x.o} ${show(x.r)}, ${show(x.a)}, ${show(x.b)})`;
  }
}
// Code generation: from the validated tree only. The only identifiers in the generated code: s.<listed variable> and P.<helper function>
const P = Object.freeze({
  div: (a, b) => Math.abs(b) < 1e-6 ? a : a / b, min: Math.min, max: Math.max, abs: Math.abs, sqrt: a => Math.sqrt(Math.abs(a)), tanh: Math.tanh,
  clamp01: a => a < 0 ? 0 : a > 1 ? 1 : a, neg: a => -a,
});
function codegen(x) {
  switch (x.t) {
    case 'num': return '(' + Number(x.v) + ')';
    case 'var': return 's.' + x.n;
    case 'op': return x.o === '/' ? `P.div(${codegen(x.a)},${codegen(x.b)})` : x.o === 'min' || x.o === 'max' ? `P.${x.o}(${codegen(x.a)},${codegen(x.b)})` : `(${codegen(x.a)}${x.o}${codegen(x.b)})`;
    case 'fn': return `P.${x.f}(${codegen(x.a)})`;
    case 'if': return `((${codegen(x.l)})${x.o}(${codegen(x.r)})?(${codegen(x.a)}):(${codegen(x.b)}))`;
  }
}
function compileField(src, kind) {
  const ast = parse(src, kind);
  const code = codegen(ast);
  if (!/^[\sA-Za-z0-9_.,()+\-*/<>?:]*$/.test(code)) throw new Error('شيفرة غير متوقعة');  // Second safety belt: no strings, no square brackets and no =
  // eslint-disable-next-line no-new-func
  const fn = new Function('s', 'P', '"use strict"; return ' + code + ';');
  return { ast, src: show(ast), fn };
}

// A full strategy = the fields of its type. compile -> a runtime object that counts its errors
function compile(strat) {
  if (!strat || !FIELDS[strat.kind]) throw new Error('استراتيجية غير صالحة');
  const kind = strat.kind, F = FIELDS[kind], parts = {};
  for (const [k, [def]] of Object.entries(F)) parts[k] = compileField((strat.f && strat.f[k]) || def, kind);
  const run = {
    kind, f: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v.src])), errors: 0, calls: 0, lastError: null,
    // The state is copied as numbers only, then frozen: no reference to any simulation object
    eval(state) {
      const s = Object.create(null);
      for (const k of Object.keys(VARS[kind])) { const v = +state[k]; s[k] = Number.isFinite(v) ? v : 0; }
      Object.freeze(s);
      const out = {};
      for (const [k, [def, lo, hi]] of Object.entries(F)) {
        this.calls++;
        let v;
        try { v = parts[k].fn(s, P); } catch (e) { v = NaN; this.lastError = String(e && e.message || e).slice(0, 80); }
        if (typeof v !== 'number' || !Number.isFinite(v)) { this.errors++; if (!this.lastError) this.lastError = 'ناتج غير منتهٍ في ' + k; v = 0; }   // Error -> zero adjustment (the champion's decision unchanged)
        out[k] = v < lo ? lo : v > hi ? hi : v;
      }
      return out;
    },
  };
  return run;
}
const describe = strat => Object.entries((strat && strat.f) || {}).map(([k, v]) => k + ' = ' + v).join(' ؛ ');

// ===== Evolution: bottleneck-guided seeds + mutation + crossover =====
const SEEDS = {
  irr: {
    salt: [{ leach: 'if(ec > 0.8, 0.7, 0)' }, { leach: '0.6*(ec - 0.7) + 0.3*gwec' }, { surf: 'if(ec > 0.9, 0.15, 0)', leach: 'if(ec > 0.9, 0.8, 0)' }],
    evap: [{ surf: '-0.15', deep: '0.2' }, { surf: '0.2*(et0 - 0.6)' }, { deep: '0.15*perc' }],
    water: [{ surf: 'if(moistS > 0.6, -0.2, 0)', deep: 'if(moistD > 0.6, -0.2, 0)' }, { surf: '-0.2*perc', deep: '0.2*perc' }],
    awc: [{ deep: 'if(moistD < 0.4, 0.2, 0)' }],
    heat: [{ surf: '0.2*max(0, tmax)' }, { surf: 'if(tmax > 0.8, 0.2, 0)', deep: 'if(tmax > 0.8, 0.15, 0)' }],
    cost: [{ surf: 'if(budget < 0.15, -0.2, 0)', deep: 'if(budget < 0.15, -0.2, 0)' }, { surf: '0.3*(budget - 0.3)' }],
    est: [{ surf: 'if(age < 0.3, 0.15, 0)' }, { surf: 'if(health < 0.6, 0.2, 0)', deep: 'if(health < 0.6, 0.15, 0)' }],
    burial: [{ surf: 'if(burial > 0.5, 0.2, 0)' }, { deep: 'if(drift > 0.5, 0.15, 0)', surf: 'if(health < 0.6, 0.1, 0)' }],
    root: [{ deep: '0.2', surf: '-0.1' }, { deep: 'if(age < 0.5, 0.2*gwd, 0)' }],
  },
  plant: {
    salt: [{ prio: '-0.8*sabkha*(1 - saltol)' }, { prio: '0.6*(saltol - gwec)' }, { prio: 'if(gwec > saltol, -0.6, 0)' }],
    heat: [{ prio: 'if(msin > 0.5, -0.6, 0)' }],
    est: [{ prio: 'if(drift > 0.6, -0.5, 0)' }, { spacing: '-0.2*drift' }],
    burial: [{ prio: 'burtol - drift' }, { spacing: 'if(drift > 0.5, -0.25, 0)' }, { prio: '0.6*binder*drift' }],
    cost: [{ prio: '-cost' }, { spacing: '0.15' }],
    evap: [{ prio: '0.5 - dune' }], water: [{ prio: 'access - 0.5' }, { prio: '0.5 - gwd' }], awc: [{ prio: '0.4 - perc' }], root: [{ prio: '0.6 - dune' }],
  },
};
const smallNum = rng => ({ t: 'num', v: +((rng() * 2 - 1) * 0.5).toFixed(2) });
function randTree(kind, rng, d = 0, bneck) {
  if (d >= 3 || rng() < 0.35) return rng() < 0.6 ? { t: 'var', n: pickVar(kind, rng, bneck) } : smallNum(rng);
  const r = rng();
  if (r < 0.55) return { t: 'op', o: ['+', '-', '*', '/', 'min', 'max'][Math.floor(rng() * 6)], a: randTree(kind, rng, d + 1, bneck), b: randTree(kind, rng, d + 1, bneck) };
  if (r < 0.75) return { t: 'fn', f: FNS1[Math.floor(rng() * FNS1.length)], a: randTree(kind, rng, d + 1, bneck) };
  return { t: 'if', o: rng() < 0.5 ? '<' : '>', l: { t: 'var', n: pickVar(kind, rng, bneck) }, r: { t: 'num', v: +rng().toFixed(2) }, a: randTree(kind, rng, d + 1, bneck), b: randTree(kind, rng, d + 1, bneck) };
}
const nodesOf = x => { const out = []; const w = (y, par, key) => { out.push({ y, par, key }); if (y.t === 'op') { w(y.a, y, 'a'); w(y.b, y, 'b'); } else if (y.t === 'fn') w(y.a, y, 'a'); else if (y.t === 'if') { w(y.l, y, 'l'); w(y.r, y, 'r'); w(y.a, y, 'a'); w(y.b, y, 'b'); } }; w(x, null, null); return out; };
const clone = x => JSON.parse(JSON.stringify(x));
function mutateField(src, kind, rng, bneck) {
  let ast = clone(parse(src, kind));
  const ns = nodesOf(ast), pick = ns[Math.floor(rng() * ns.length)], r = rng();
  if (pick.y.t === 'num' && r < 0.6) pick.y.v = +(pick.y.v * (0.6 + rng() * 0.8) + (rng() - 0.5) * 0.1).toFixed(3);   // Constant tweak (small step)
  else if (pick.y.t === 'var' && r < 0.4) pick.y.n = pickVar(kind, rng, bneck);                                          // Bottleneck variable
  else if (r < 0.7) ast = { t: 'op', o: '+', a: ast, b: { t: 'op', o: '*', a: smallNum(rng), b: { t: 'var', n: pickVar(kind, rng, bneck) } } };   // Small residual term: +c x variable
  else if (r < 0.9) { const sub = randTree(kind, rng, 2, bneck); if (pick.par) pick.par[pick.key] = sub; else ast = sub; }  // Replace a branch
  else ast = { t: 'op', o: '*', a: ast, b: { t: 'num', v: +(0.8 + rng() * 0.4).toFixed(2) } };                            // Scaling
  try { validate(ast, kind); return show(ast); } catch { return src; }
}
function mutate(strat, rng, bneck) {
  const F = Object.keys(FIELDS[strat.kind]), k = F[Math.floor(rng() * F.length)], f = Object.assign({}, strat.f);
  f[k] = mutateField(f[k] || FIELDS[strat.kind][k][0], strat.kind, rng, bneck);
  return { kind: strat.kind, f, origin: 'mutation' };
}
function crossover(a, b, rng) {
  const f = {}; for (const k of Object.keys(FIELDS[a.kind])) f[k] = (rng() < 0.5 ? a.f[k] : b.f[k]) || FIELDS[a.kind][k][0];
  return { kind: a.kind, f, origin: 'crossover' };
}
// Seeds specific to the rotation axes (added to the lever seeds)
const AXIS_SEEDS = {
  irr: {
    sandDrift: [{ surf: 'if(burial > 0.4, 0.2, 0)', deep: 'if(drift > 0.6, 0.1, 0)' }, { surf: 'if(crisis > 0.5, 0.2, 0)' }, { deep: 'if(health < 0.6, 0.2*drift, 0)' }],
    summerHeat: [{ surf: '0.15*max(0, tmax)', deep: '0.1*mcos' }, { surf: 'if(tmax > 0.7, 0.2, -0.05)' }, { deep: 'if(msin < -0.3, 0.2, 0)' }],
    salineGW: [{ leach: 'if(ec > 0.7, 0.8, 0)' }, { leach: '0.5*gwec + 0.4*(ec - 0.8)', surf: '0.05' }, { leach: 'if(ec > perc, 0.6, 0)' }],
    waterEff: [{ surf: '-0.2*perc', deep: '0.15*perc' }, { surf: 'if(moistS > 0.5, -0.2, 0.1*(et0 - 0.5))' }, { surf: 'if(budget < 0.25, -0.15, 0)', deep: 'if(moistD < 0.35, 0.15, -0.05)' }],
  },
  plant: {
    sandDrift: [{ prio: '0.7*(burtol - drift) + 0.2', spacing: 'if(drift > 0.5, -0.2, 0)' }, { prio: 'binder*drift - 0.2*cost' }, { spacing: '-0.3*drift*binder' }],
    summerHeat: [{ prio: 'if(msin > 0.3, -0.7, 0.1)' }, { prio: '0.3*mcos' }],
    salineGW: [{ prio: 'saltol - gwec' }, { prio: 'if(sabkha > 0.5, saltol - 0.6, 0)' }, { prio: 'if(gwec > saltol, -0.8, 0.2*fit)' }],
    waterEff: [{ prio: 'access + 0.3*(1 - perc) - 0.6' }, { prio: '0.5 - gwd' }, { spacing: '0.2*perc' }],
  },
};
function seedFor(kind, bneck, rng) {
  const axk = bneck && bneck.axisKey, as = axk && AXIS_SEEDS[kind][axk];
  if (as && rng() < 0.6) { // A seed from the current focus axis
    const s = as[Math.floor(rng() * as.length)], f = {}; for (const [k, [def]] of Object.entries(FIELDS[kind])) f[k] = s[k] || def;
    return { kind, f, origin: 'seed:' + axk, lever: axk };
  }
  const w = Object.assign({}, (bneck && bneck.w) || {}), levers = Object.keys(SEEDS[kind]);
  if (bneck && bneck.axis) for (const L of bneck.axis.levers) w[L] = (w[L] || 0) + 1; // The axis levers come first
  const wts = levers.map(L => 0.05 + (w[L] || 0) ** 2); let r = rng() * wts.reduce((a, b) => a + b, 0), i = 0; while (r > wts[i] && i < wts.length - 1) { r -= wts[i]; i++; }
  const opts = SEEDS[kind][levers[i]], s = opts[Math.floor(rng() * opts.length)];
  const f = {}; for (const [k, [def]] of Object.entries(FIELDS[kind])) f[k] = s[k] || def;
  return { kind, f, origin: 'seed:' + levers[i], lever: levers[i] };
}
// ===== Behavioural fingerprint (for the blocklist) =====
// A strategy is evaluated on a fixed set of simulation states (real captured + synthetic), and its outputs are normalised to 0..100
// Two formulas with different text but near-identical behaviour (such as age x 1.06 and age x 1.07) have close fingerprints -> counted as duplicates
function synthStates(kind, n = 16) {
  let a = 0x5151 + (kind === 'irr' ? 1 : 2); const r = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const out = [];
  for (let i = 0; i < n; i++) { const s = {}; for (const v of Object.keys(VARS[kind])) s[v] = ['msin', 'mcos', 'tmax'].includes(v) ? r() * 2 - 1 : ['leach', 'go', 'sabkha'].includes(v) ? (r() < 0.5 ? 0 : 1) : r(); out.push(s); }
  return out;
}
function fingerprint(strat, states) {
  const run = compile(strat), F = FIELDS[strat.kind], fp = [];
  // The 'effective' fingerprint: leaching is a yes/no decision ((cell decision + delta) > 0.5) and planting priority is a skip gate (1+delta < 0.5), so differences below the threshold change nothing
  for (const st of states) {
    const o = run.eval(st);
    for (const [k, [, lo, hi]] of Object.entries(F)) {
      // Actual effect = champion decision x adjustment: where the champion does not irrigate (or plant) the adjustment changes nothing
      if (strat.kind === 'irr' && k === 'leach') fp.push(((st.leach ? 1 : 0) + o.leach) > 0.5 ? 100 : 0);
      else if (strat.kind === 'irr') fp.push(Math.round(Math.min(2, Math.max(0, st[k] || 0)) * o[k] * 200));
      else if (k === 'prio') fp.push(st.go > 0.5 ? (1 + o.prio < 0.5 ? 0 : 100) : 0);
      else fp.push(st.go > 0.5 ? Math.round((o[k] - lo) / (hi - lo) * 100) : 0);
    }
  }
  return fp;
}
// Close (thresholds calibrated on the log of tried formulas: planting catches 97% of twins with no error, irrigation 83%, and the largest outcome gap between 'close' pairs ~ 3 points):
// Mean effect difference <= T.mean, and the share of states where the effect differs by more than 10% <= T.big
const FP_T = { irr: { mean: 1, big: 0.02 }, plant: { mean: 2, big: 0.03 } };
function fpSimilar(a, b, kind = 'irr') {
  if (!a || !b || a.length !== b.length) return false;
  const T = FP_T[kind] || FP_T.irr; let sum = 0, big = 0;
  for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); sum += d; if (d > 10) big++; }
  return sum / a.length <= T.mean && big / a.length <= T.big;
}
// Submit a candidate from external text (a research proposal): it goes through the same parser and validation
function fromText(kind, fields) {
  const f = {}; for (const [k, [def]] of Object.entries(FIELDS[kind])) f[k] = fields && fields[k] ? show(parse(String(fields[k]), kind)) : def;
  return { kind, f, origin: 'proposal' };
}

const FP_V = 4;
module.exports = { FP_T, FP_V, synthStates, fingerprint, fpSimilar, AXIS_SEEDS, STRAT_V, applyIrr, applyPlant, varWeights, CORE_VARS, VARS, FIELDS, parse, validate, show, compile, compileField, describe, mutate, crossover, seedFor, fromText, MAX_NODES, MAX_DEPTH };
