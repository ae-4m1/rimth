// Rimth dashboard language layer (English default, Arabic optional).
// English mode translates rendered text on the client: exact strings, message templates with
// recursively translated captures, then dictionary fragments. Free text that remains (LLM replies,
// titles) is translated on the server by /api/tr with a number-preserving check, and cached locally.
// Receipts, the engine and the verification gate are unchanged; only the display language changes.
(function () {
  const KEY = 'rimth.lang', LANG = localStorage.getItem(KEY) === 'ar' ? 'ar' : 'en';
  window.RLANG = LANG;
  window.setLang = l => { localStorage.setItem(KEY, l === 'en' ? 'en' : 'ar'); location.reload(); };
  const addToggle = () => {
    const mk = () => { const b = document.createElement('button'); b.className = 'ib langb'; b.type = 'button'; b.setAttribute('data-noi18n', '');
      b.textContent = LANG === 'en' ? 'AR' : 'EN'; b.title = LANG === 'en' ? 'Arabic' : 'English'; b.setAttribute('aria-label', b.title);   // English mode shows no Arabic letters, including this toggle
      b.onclick = () => window.setLang(LANG === 'en' ? 'ar' : 'en'); return b; };
    const nb = document.getElementById('newBtn'); if (nb && nb.parentNode) nb.parentNode.insertBefore(mk(), nb);
    const th = document.getElementById('theme'); if (th && th.parentNode) th.parentNode.insertBefore(mk(), th);
  };
  const st = document.createElement('style');
  st.textContent = '.langb{font:600 13px/1 system-ui,sans-serif;letter-spacing:.02em}.bar .langb{margin-inline-end:10px}';   // fixed gap between the language button and +
  document.head.appendChild(st);
  if (LANG !== 'en') { document.addEventListener('DOMContentLoaded', addToggle); return; }

  const de = document.documentElement; de.lang = 'en'; de.dir = 'ltr';
  st.textContent += 'html[dir=ltr] #legend,html[dir=ltr] .leaflet-tooltip.gt,html[dir=ltr] .gp .leaflet-popup-content,html[dir=ltr] .rpill{direction:ltr}';
  let D = { exact: {}, patterns: [] };
  try { const x = new XMLHttpRequest(); x.open('GET', 'i18n/en.json?v=25', false); x.send(); if (x.status === 200) D = JSON.parse(x.responseText); } catch (e) { }
  const AR = /[\u0600-\u06FF]/, ARW = '\u0621-\u063A\u0640-\u0652\u066E-\u06D3',   // fragment word boundaries: letters and diacritics only
    norm = s => String(s).replace(/[\u064B-\u0652\u0670\u0640]/g, '').replace(/\s+/g, ' ').trim();   // diacritics and tatweel are ignored when matching
  const EX = new Map(Object.entries(D.exact).map(([k, v]) => [norm(k), v]));
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const P = D.patterns.map(([ar, en]) => {
    const parts = norm(ar).split(/\{(\d+)\}/); let re = '^', lit = '', key = '';
    for (let i = 0; i < parts.length; i++) { if (i % 2) re += '([\\s\\S]*?)'; else { re += esc(parts[i]); lit += parts[i]; for (const w of parts[i].split(/[\s،؛:()«»—\-]+/)) if (w.length > key.length && AR.test(w)) key = w; } }
    return { re: new RegExp(re + '$'), en, lit: lit.length, key };
  }).sort((a, b) => b.lit - a.lit);
  const PUNCT = s => s.replace(/(\d)\s+و(?=\d)/g, '$1, ').replace(/(^|\s)و(?=\d)/g, '$1and ').replace(/،/g, ',').replace(/؛/g, ';').replace(/؟/g, '?').replace(/٪/g, '%').replace(/«/g, '"').replace(/»/g, '"');
  let FR = null, FP = null;   // fragment dictionaries, built on first use (longest first, word-bounded)
  const NUMC = '([-+]?\\d[\\d.,–\\-]*(?:\\s?[%٪°])?)';
  const frag = s => {
    if (!FR) {
      const E = [...EX.entries()].filter(([k]) => k.length >= 2 && AR.test(k));
      for (const [k, v] of E) if (k.length <= 24 && !k.startsWith('و') && !EX.has('و' + k)) E.push(['و' + k, 'and ' + v]);
      FR = E.sort((a, b) => b[0].length - a[0].length).map(([k, v]) => [k, new RegExp('(^|[^' + ARW + '])' + esc(k) + '(?=$|[^' + ARW + '])', 'g'), v]);
      FP = D.patterns.filter(([ar]) => { const lit = ar.replace(/\{\d+\}/g, ''); return arN(lit) >= 3; }).map(([ar, en]) => {
        const parts = norm(ar).split(/\{(\d+)\}/); let re = '', key = ''; for (let i = 0; i < parts.length; i++) { if (i % 2) re += NUMC; else { re += esc(parts[i]); for (const w of parts[i].split(/\s+/)) if (w.length > key.length && AR.test(w)) key = w; } }
        const idx = parts.filter((_, i) => i % 2).map(Number);
        return { re: new RegExp('(^|[^' + ARW + '])' + re + '(?=$|[^' + ARW + '])', 'g'), en, idx, key, len: re.length };
      }).sort((a, b) => b.len - a.len);
    }
    let o = s;
    for (const p of FP) if (o.includes(p.key)) o = o.replace(p.re, (...m) => { const caps = {}; p.idx.forEach((d, j) => caps[d] = m[j + 2]); return m[1] + p.en.replace(/\{(\d+)\}/g, (_, d) => caps[d] != null ? caps[d] : ''); });
    for (const [k, re, v] of FR) if (o.includes(k)) o = o.replace(re, (m, a) => a + v);
    return PUNCT(o);
  };
  const cache = new Map();
  const arN = s => (s.match(/[\u0600-\u06FF]/g) || []).length;
  let budget = 0;
  function tr(s, depth) {
    depth = depth || 0; if (!AR.test(s)) return s;
    if (!depth && /\n/.test(s.trim())) { const ls = s.split('\n'); const o = ls.map(x => AR.test(x) ? x.match(/^\s*/)[0] + tr(x) : x).join('\n'); if (ls.some(x => RESID.has(norm(x)))) RESID.add(norm(s)); return o; }   // multi-line replies: translate each line, keep the breaks
    if (!depth) budget = 400;
    const n = norm(s); if (!depth && cache0.has(n)) return cache0.get(n); if (depth && cache.has(n)) return cache.get(n);
    let out = EX.get(n);
    if (out == null) {   // candidates: whole-string fragments, then each matching template; keep the one with the least Arabic left
      let best = Infinity, tries = 0;
      if (depth < 6) for (const p of P) {
        if (p.key && n.indexOf(p.key) < 0) continue; const m = p.re.exec(n); if (!m) continue;
        if (--budget < 0 || ++tries > 6) break;
        const caps = m.slice(1).map(c => tr(c, depth + 1)), o = p.en.replace(/\{(\d+)\}/g, (_, d) => caps[d] != null ? caps[d] : ''), a = arN(o);
        if (a < best) { out = o; best = a; if (!a) break; }
      }
      if (best) { const f = frag(n), a = arN(f); if (a < best) out = f; }
    }
    out = PUNCT(out); cache.set(n, out);
    if (!depth) { if (AR.test(out)) { RESID.add(n); out = translit(out); } cache0.set(n, out); }   // strict English: no Arabic letter is ever displayed; the server translation replaces this later
    return out;
  }
  const cache0 = new Map(), RESID = new Set();
  window.rimthI18nResidual = () => [...RESID];   // audit hook: source strings that needed the transliteration fallback
  window.rimthTr = s => typeof s === 'string' && AR.test(s) ? tr(s) : s;   // used by the field-plan export to write English files
  // Last-resort Latin transliteration for names the dictionary does not know (for example a street that has no English OSM name)
  const TL = { 'ا': 'a', 'أ': 'a', 'إ': 'i', 'آ': 'aa', 'ب': 'b', 'ت': 't', 'ث': 'th', 'ج': 'j', 'ح': 'h', 'خ': 'kh', 'د': 'd', 'ذ': 'dh', 'ر': 'r', 'ز': 'z', 'س': 's', 'ش': 'sh', 'ص': 's', 'ض': 'd', 'ط': 't', 'ظ': 'z', 'ع': "'", 'غ': 'gh', 'ف': 'f', 'ق': 'q', 'ك': 'k', 'ل': 'l', 'م': 'm', 'ن': 'n', 'ه': 'h', 'ة': 'a', 'ى': 'a', 'ء': "'", 'ئ': "'", 'ؤ': "'", '٪': '%', '،': ',', '؛': ';', '؟': '?' };
  const tlWord = w => { w = w.replace(/[\u064B-\u0652\u0670\u0640]/g, ''); let pre = ''; if (/^ال/.test(w) && w.length > 3) { pre = 'Al '; w = w.slice(2); }
    let o = ''; for (let i = 0; i < w.length; i++) { const c = w[i]; if (c === 'و') o += i ? 'u' : 'w'; else if (c === 'ي') o += i ? 'i' : 'y'; else if (/[\u0660-\u0669]/.test(c)) o += c.charCodeAt(0) - 0x660; else o += TL[c] != null ? TL[c] : ''; }
    o = o.replace(/^'+/, ''); return pre + (o ? o[0].toUpperCase() + o.slice(1) : ''); };
  const translit = s => s.replace(/[\u0600-\u06FF]+/g, tlWord);
  window.trEN = tr;

  // server translation for free text that the dictionary cannot cover
  const TK = 'rimth.tr.en.v1'; let TC = {}; try { TC = JSON.parse(localStorage.getItem(TK) || '{}'); } catch (e) { }
  const pend = new Map(); let qt = null, busy = false;
  const queue = (apply, orig) => { const k = norm(orig); if (TC[k]) return apply(TC[k]); if (!pend.has(k)) pend.set(k, []); pend.get(k).push(apply); clearTimeout(qt); qt = setTimeout(flush, 200); };
  async function flush() {
    if (busy || !pend.size) return; busy = true; const keys = [...pend.keys()].slice(0, 8);
    try { const r = await fetch('api/tr', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ texts: keys, to: 'en' }) }); const j = r.ok ? await r.json() : null;
      keys.forEach((k, i) => { const t = j && j.t && j.t[i]; const fns = pend.get(k) || []; pend.delete(k); if (t) { TC[k] = t; fns.forEach(f => f(t)); } });
      const ks = Object.keys(TC); if (ks.length > 600) for (const k of ks.slice(0, ks.length - 600)) delete TC[k];
      try { localStorage.setItem(TK, JSON.stringify(TC)); } catch (e) { }
    } catch (e) { keys.forEach(k => pend.delete(k)); }
    busy = false; if (pend.size) qt = setTimeout(flush, 400);
  }

  // questions typed in English go to the engine in Arabic (its place and intent parser is Arabic); the chat shows what was typed
  const SMALL_EN = /^(hi+|hello|hey+|hiya|yo|greetings|good (morning|afternoon|evening|day)|salam|salaam|how are you( doing)?|how r u|what'?s up|thanks|thank you( so much| very much)?|thx|ty|great|awesome|perfect|nice|bye|goodbye|see you)( (rimth|there|team))?[\s!.,?]*$/i;   // small talk goes to the server as typed
  window.toEngine = async text => { if (AR.test(text) || !/[A-Za-z]/.test(text) || SMALL_EN.test(text.trim())) return text;
    try { const r = await fetch('api/tr', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ texts: [text], to: 'ar' }) }); const j = r.ok ? await r.json() : null; return j && j.t && j.t[0] || text; } catch (e) { return text; } };
  const SKIP = el => !el || !!el.closest('.u,script,style,textarea,input,[data-noi18n],.leaflet-tile-pane');
  const DONE = new WeakSet();
  const isRun = n => n.nodeType === 3 || (n.nodeType === 1 && n.tagName === 'BDI');
  function doRun(nodes) {   // merge a run of text nodes and <bdi> numbers, translate as one string
    const src = nodes.map(n => n.textContent).join(''); if (!AR.test(src)) return;
    const lead = src.match(/^\s*/)[0], tail = src.match(/\s*$/)[0], t = tr(src), first = nodes[0];
    const par = first.parentNode; if (par.tagName === 'BUTTON' && !par.dataset.ar && [...par.childNodes].every(c => nodes.includes(c) || c.nodeType === 1 && c.tagName !== 'BDI')) par.dataset.ar = src.trim();
    const tn = document.createTextNode(lead + t + tail); DONE.add(tn); first.parentNode.insertBefore(tn, first); nodes.forEach(n => n.remove());
    if (RESID.has(norm(src)) && src.trim().length > 1) queue(v => { if (tn.isConnected) { tn.nodeValue = lead + v + tail; obs.takeRecords(); } }, src);
  }
  const SKIPA = el => !el || !!el.closest('.u,[data-noi18n]');
  function doAttrs(el) { if (SKIPA(el)) return; for (const a of ['aria-label', 'title', 'placeholder', 'alt']) { const v = el.getAttribute(a); if (v && AR.test(v)) { const w = tr(v); if (w !== v) el.setAttribute(a, w); } } }
  function doEl(el) {
    doAttrs(el); if (SKIP(el)) return;
    let run = []; const kids = [...el.childNodes];
    for (const k of kids) { if (isRun(k)) { run.push(k); continue; } if (run.length && !(run.length === 1 && DONE.has(run[0]))) doRun(run); run = []; }
    if (run.length && !(run.length === 1 && DONE.has(run[0]))) doRun(run);
  }
  function walk(root) {
    if (root.nodeType === 3) { if (root.parentElement) doEl(root.parentElement); return; }
    if (root.nodeType !== 1 || SKIPA(root)) return;
    doEl(root); root.querySelectorAll('*').forEach(e => doEl(e));
  }
  let busyObs = false, obs = null;
  obs = new MutationObserver(ms => { if (busyObs) return; busyObs = true;
    try { for (const m of ms) { if (m.type === 'characterData') { DONE.delete(m.target); if (m.target.parentElement && AR.test(m.target.nodeValue)) doEl(m.target.parentElement); }
      else if (m.type === 'attributes') { const v = m.target.getAttribute(m.attributeName); if (v && AR.test(v) && !SKIPA(m.target)) { const w = tr(v); if (w !== v) m.target.setAttribute(m.attributeName, w); } }
      else m.addedNodes.forEach(n => { if (n.isConnected && !DONE.has(n)) walk(n); }); } } finally { obs.takeRecords(); busyObs = false; } });   // drop records caused by our own edits
  obs.observe(de, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['aria-label', 'title', 'placeholder', 'alt'] });
  document.addEventListener('DOMContentLoaded', () => { addToggle(); walk(document.body); document.title = tr(document.title); });
})();
