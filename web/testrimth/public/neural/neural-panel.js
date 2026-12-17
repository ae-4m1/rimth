// "How did the network decide?": a small glass panel opened from the Gen badge. It explains the plan on screen with that plan's own numbers.
// Solid lines are values the network reads or writes itself. Dashed lines are design rules whose effect is tested in runs the network drives.
(() => {
  // Topology of the frozen champion (read-only facts; the weights never reach the browser)
  const NET = { gen: 8093, inputs: 40, hidden: 29, links: 127, outputs: 6 };
  const CSS = `
#nnBack{position:fixed;inset:0;z-index:900;background:rgba(20,12,2,.28);opacity:0;pointer-events:none;transition:opacity .2s}
#nnBack.on{opacity:1;pointer-events:auto}
#nnPanel{position:fixed;z-index:901;top:calc(var(--hdr) + var(--gap)*2);left:50%;width:min(580px,calc(100vw - var(--gap)*2));max-height:calc(100dvh - var(--hdr) - var(--gap)*3);overflow:auto;padding:16px 18px;border-radius:24px;color:var(--ink);font-size:13px;background:var(--og-sheen),rgba(44,33,18,.93);border:1px solid var(--rim-hi);-webkit-backdrop-filter:var(--og-blur);backdrop-filter:var(--og-blur);box-shadow:var(--og-shadow);transform:translate(-50%,-8px);opacity:0;visibility:hidden;transition:opacity .2s,transform .2s,visibility .2s}
body.light #nnPanel{background:var(--og-sheen),rgba(250,242,228,.96)}
#nnPanel.on{opacity:1;visibility:visible;transform:translate(-50%,0)}
#nnPanel .nh{display:flex;align-items:center;justify-content:space-between;gap:10px}
#nnPanel h2{margin:0;font-size:16px;font-weight:700;color:var(--gold)}
#nnPanel .nx{width:32px;height:32px;flex:none;border-radius:50%;border:1px solid var(--rim);background:transparent;color:var(--mute);cursor:pointer;display:grid;place-items:center}
#nnPanel .nx svg{width:14px;height:14px}
#nnPanel .ng{display:grid;grid-template-columns:minmax(0,1fr) var(--nw) minmax(0,1fr);margin-top:12px}
#nnPanel .ncap{font-size:11.5px;color:var(--mute);text-align:center;padding-bottom:8px}
#nnPanel .ncol{display:grid;grid-template-rows:repeat(4,52px);gap:8px}
#nnPanel .nn{display:flex;flex-direction:column;justify-content:center;gap:2px;min-width:0;padding:4px 10px;border-radius:14px;border:1px solid var(--rim);background:rgba(255,236,200,.06);color:var(--ink);font:inherit;text-align:start;cursor:pointer;transition:border-color .15s,background .15s}
#nnPanel .nn small{font-size:11px;color:var(--mute)}
#nnPanel .nn b{font-size:13.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#nnPanel .nn.rule{border-style:dashed}
#nnPanel .nn.on{border-color:var(--gold);background:rgba(229,193,123,.16)}
#nnPanel svg.nw{display:block;width:100%;height:232px}
html[dir=rtl] #nnPanel svg.nw{transform:scaleX(-1)}
#nnPanel .nw path{fill:none;stroke:var(--gold);stroke-opacity:.24;stroke-width:1;transition:stroke-opacity .15s}
#nnPanel .nw path.rule{stroke-dasharray:3 4}
#nnPanel .nw path.on{stroke:var(--turq);stroke-opacity:.95;stroke-width:1.5}
#nnPanel .nw circle{fill:var(--gold);fill-opacity:.85}
#nnPanel .nd{margin:12px 0 0;padding:10px 12px;border-radius:14px;background:rgba(79,209,197,.08);border:1px solid rgba(79,209,197,.28);line-height:1.6;min-height:64px}
#nnPanel .nf{margin:10px 0 0;font-size:11.5px;line-height:1.65;color:var(--mute)}
#hud button.dev{cursor:pointer;-webkit-appearance:none;appearance:none}
#hud button.dev:hover,#hud button.dev[aria-expanded=true]{border-color:var(--rim-hi);color:var(--ink)}
#hud .dev svg,#mNet svg{width:15px;height:15px;color:var(--gold);flex:none}
#mNet{display:none}
@media (min-width:821px) and (max-width:1180px) and (min-height:501px){#hud .dev .gt{display:none}}
@media (max-width:820px),(max-width:960px) and (max-height:500px) and (orientation:landscape){
  #brand #mNet{display:grid;order:2;width:44px;height:44px}
  #nnPanel{padding:14px 12px;border-radius:20px}
  #nnPanel .nn{padding:4px 8px}#nnPanel .nn b{font-size:12.5px}
}
@media (prefers-reduced-motion:reduce){#nnPanel,#nnBack{transition:none}}`;
  document.head.appendChild(Object.assign(document.createElement('style'), { textContent: CSS }));

  const en = window.RLANG !== 'ar', T = (a, e) => en ? e : a;
  const h = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const n = (v, d = 0) => `<bdi dir="ltr" class="n">${Number(v).toLocaleString('en', { maximumFractionDigits: d })}</bdi>`;
  const mean = (M, k) => { const v = M.map(m => m[k]).filter(Number.isFinite); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const NAME = k => en ? (SPEN[k] || k) : ((SP[k] || {}).ar || k);

  // Everything below is read from the plan on screen; nothing is recomputed or estimated here
  function facts(p) {
    const D = p.decision || {}, M = p.markers || [], GP = D.ground_prep || {}, q = GP.quantities || {}, WB = GP.windbreak, A = (p.study && p.study.audit) || {}, w = (p.weather && p.weather.daily && p.weather.daily[0]) || {};
    const fenced = GP.chosen === 'fence' || GP.chosen === 'hybrid', count = {};
    for (const m of M) count[m.sp] = (count[m.sp] || 0) + (m.seedlings || 0);
    return { wind: w.wind_kmh, tmax: w.tmax, salt: mean(M, 'gwec'), drift: mean(M, 'drift'), species: Object.keys(count).sort((a, b) => count[b] - count[a]),
      seedlings: (p.totals || {}).seedlings, water: (p.totals || {}).water_m3_day, plots: M.length,
      fence: WB ? WB.fence_m + (fenced ? Math.max(0, (q.fence_m || 0) - WB.fence_m) : 0) : q.fence_m || 0,   // same total as the recommendation card
      ruleAll: !!WB && M.length > 0 && WB.plots === M.length, ruleSome: !!WB, runs: A.winner_scenarios, gen: A.gen || NET.gen, road: D.road_protection };
  }
  function nodes(f) {
    const has = v => v != null && Number.isFinite(v), val = (v, d, u) => !has(v) ? '—' : /^[\x20-\x7e°³]+$/.test(u) ? `<bdi dir="ltr">${n(v, d)} ${u}</bdi>` : `${n(v, d)} ${u}`;   // Latin units keep their order inside Arabic text
    return {
      in: [
        { k: T('سرعة الريح', 'Wind speed'), v: val(f && f.wind, 0, T('كم/س', 'km/h')), t: T('تصل الريح إلى الشبكة على هيئة طاقة تحريك الرمل لكل يوم. الرقم المعروض من توقعات الطقس الحية للخطة، وتشمل المحاكاة أيضًا سنوات طقس تاريخية.', 'Wind reaches the network as each day\'s sand-moving energy. The value shown is from the plan\'s live forecast; the runs also cover historical weather years.') },
        { k: T('ملوحة المياه الجوفية', 'Groundwater salinity'), v: val(f && f.salt, 1, 'dS/m'), t: T('متوسط قطع الخطة. تقارنه الشبكة بتحمّل كل نوع للملوحة.', 'Average over the plan\'s plots. The network reads it next to each species\' salt tolerance.') },
        { k: T('زحف الرمل', 'Sand drift'), v: has(f && f.drift) ? n(f.drift, 2) : '—', t: T('مؤشر الانجراف في قطع الخطة (متوسط)، من 0 ساكن إلى 1 نشط جدًا.', 'Average drift index of the plan\'s plots, from 0 (still) to 1 (very active).') },
        { k: T('الحرارة العظمى', 'Max temperature'), v: val(f && f.tmax, 0, '°C'), t: T('تقرأها الشبكة يوميًا لتحديد الري وملاءمة النوع. الرقم المعروض من توقعات الخطة.', 'Read daily by the network for irrigation and species suitability. The value shown is from the plan\'s forecast.') }],
      out: [
        { k: T('نوع الشتلة', 'Species'), v: f && f.species.length ? h(f.species.map(NAME).join(T('، ', ', '))) : '—', rule: !!(f && f.ruleAll),
          t: f && f.ruleAll ? T('هذه القطع أحزمة مصدات، وقاعدة التصميم تخصص لها نوعًا رائدًا لتثبيت الرمل. الشبكة هي التي قررت زراعته وريّه في المحاكاة.', 'These plots are windbreak belts, where a design rule assigns a sand-binding pioneer. The network decided whether to plant it and how to water it in the runs.')
            : T('تعطي الشبكة كل نوع متاح في القطعة درجة ملاءمة وتختار الأعلى.', 'The network scores each species available to a plot and picks the highest.') + (f && f.ruleSome ? T(' صف المصدات وحده يُخصَّص له نوع رائد بقاعدة تصميم.', ' Only the windbreak row gets its pioneer from a design rule.') : '') },
        { k: T('عدد الشتلات', 'Seedlings'), v: has(f && f.seedlings) ? n(f.seedlings) : '—', t: T('قرار الزراعة في كل قطعة مخرج مباشر للشبكة، ثم يتبع العدد مساحة القطعة والتباعد.', 'Whether to plant each plot is a direct network output; the count then follows plot size and spacing.') + (f && f.plots ? T(` القطع المزروعة: ${n(f.plots)}.`, ` Plots planted: ${n(f.plots)}.`) : '') },
        { k: T('طول المصدات', 'Fence length'), v: val(f && f.fence, 0, T('م', 'm')), rule: true, t: T('تحدده قواعد الحماية ومقارنة خيارات تجهيز الأرض، لا مخرج مباشر من الشبكة. كل خيار يُختبر بمحاكاة تقود الشبكة زراعتها وريّها.', 'Set by the protection rules and the ground-preparation comparison, not directly by the network. Each option is tested in runs where the network does the planting and watering.') },
        { k: T('استهلاك المياه', 'Water use'), v: val(f && f.water, 1, T('م³/يوم', 'm³/day')), t: T('تقرر الشبكة جرعات الري السطحي والعميق لكل قطعة، والرقم متوسط 5 سنوات.', 'The network sets surface and deep irrigation doses for each plot; the figure is the 5-year average.') }] };
  }
  function wires(W, N) {   // rows are 52 px with an 8 px gap, so row i is centred at 26 + 60 i
    const H = 232, y = i => 26 + 60 * i, hid = [28, 63, 98, 134, 169, 204], mx = W / 2, c = (x1, y1, x2, y2) => `M${x1} ${y1}C${(x1 + x2) / 2} ${y1} ${(x1 + x2) / 2} ${y2} ${x2} ${y2}`;
    let s = ''; N.in.forEach((o, i) => hid.forEach(v => { s += `<path data-n="in${i}" d="${c(0, y(i), mx, v)}"/>`; }));
    N.out.forEach((o, i) => hid.forEach(v => { s += `<path data-n="out${i}"${o.rule ? ' class="rule"' : ''} d="${c(mx, v, W, y(i))}"/>`; }));
    return `<svg class="nw" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${s}${hid.map(v => `<circle cx="${mx}" cy="${v}" r="4.5"/>`).join('')}</svg>`;
  }
  const back = Object.assign(document.createElement('div'), { id: 'nnBack' }), box = Object.assign(document.createElement('div'), { id: 'nnPanel' });
  box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-labelledby', 'nnT'); document.body.append(back, box);
  const openers = [document.getElementById('hDev'), document.getElementById('mNet')].filter(Boolean), title = T('كيف قرّرت الشبكة؟', 'How did the network decide?'); let from = null;

  function render() {
    const p = typeof plan !== 'undefined' && plan && plan.decision ? plan : null, f = p ? facts(p) : null, N = nodes(f), W = innerWidth < 821 ? 70 : 150, R = f && f.road;
    const col = side => `<div class="ncol">${N[side].map((o, i) => `<button type="button" class="nn${o.rule ? ' rule' : ''}" data-n="${side}${i}"><small>${o.k}</small><b>${o.v}</b></button>`).join('')}</div>`;
    const len = m => m < 1000 ? `${n(Math.round(m))} ${T('م', 'm')}` : `${n(m / 1000, 1)} ${T('كم', 'km')}`, road = !R || !R.exposed_length_m ? '' : `${T('تغطية الطريق', 'Road coverage')}: ${len(R.covered_length_m || 0)} ${T('من', 'of')} ${len(R.exposed_length_m)} ${T('معرّضة. هذه نتيجة محسوبة من الخطة، وليست مدخلًا للشبكة.', 'exposed. This is a result calculated from the plan, not a network input.')}<br>`;
    const intro = !p ? T('ارسم منطقة على الخريطة لتظهر هنا أرقام خطتها.', 'Draw a zone on the map to see its plan\'s numbers here.')
      : f.plots && f.runs ? T(`قادت الشبكة زراعة هذه الخطة وريّها يومًا بيوم في ${n(f.runs)} سيناريو تحقق. اختر أي عنصر لمعرفة دوره.`, `The network ran this plan's planting and watering day by day in ${n(f.runs)} verification scenarios. Select any item to see its role.`)
      : T('اختر أي عنصر لمعرفة دوره.', 'Select any item to see its role.');
    box.style.setProperty('--nw', W + 'px');
    box.innerHTML = `<div class="nh"><h2 id="nnT">${title}</h2><button type="button" class="nx" aria-label="${T('إغلاق', 'Close')}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19"/></svg></button></div>
      <div class="ng"><div class="ncap">${T('المدخلات', 'Inputs')}</div><div class="ncap"><bdi dir="ltr">Gen ${h(f ? f.gen : NET.gen)}</bdi></div><div class="ncap">${T('القرار', 'Decision')}</div>${col('in')}${wires(W, N)}${col('out')}</div>
      <p class="nd" aria-live="polite">${intro}</p>
      <p class="nf">${road}${T(`رسم مبسّط: الشبكة الفعلية ${NET.inputs} مدخلًا و${NET.hidden} عقدة مخفية و${NET.links} وصلة و${NET.outputs} مخارج. الخط المتقطع: قاعدة تصميم تُختبر في محاكاة تقودها الشبكة.`, `Simplified drawing: the actual network has ${NET.inputs} inputs, ${NET.hidden} hidden nodes, ${NET.links} connections and ${NET.outputs} outputs. Dashed: a design rule tested in runs the network drives.`)}</p>`;
    const pick = id => { box.querySelectorAll('[data-n]').forEach(e => e.classList.toggle('on', e.dataset.n === id)); const m = /^(in|out)(\d)$/.exec(id); box.querySelector('.nd').innerHTML = N[m[1]][+m[2]].t; };
    box.querySelectorAll('.nn').forEach(b => { for (const ev of ['click', 'focus']) b.addEventListener(ev, () => pick(b.dataset.n)); b.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') pick(b.dataset.n); }); });
    box.querySelector('.nx').addEventListener('click', () => toggle(false));
  }
  function toggle(on, btn) {
    if (on) { render(); from = btn || null; } box.classList.toggle('on', on); back.classList.toggle('on', on); openers.forEach(b => b.setAttribute('aria-expanded', on));
    if (on) box.querySelector('.nx').focus({ preventScroll: true }); else if (from) { from.focus({ preventScroll: true }); from = null; }
  }
  openers.forEach(b => { b.setAttribute('aria-label', `Gen ${NET.gen}: ${title}`); b.setAttribute('aria-haspopup', 'dialog'); b.setAttribute('aria-expanded', 'false'); b.title = title; b.addEventListener('click', () => toggle(!box.classList.contains('on'), b)); });
  back.addEventListener('click', () => toggle(false));
  addEventListener('keydown', e => {   // capture phase: Escape closes only this panel, and Tab stays inside it
    if (!box.classList.contains('on')) return;
    if (e.key === 'Escape') { e.stopImmediatePropagation(); toggle(false); return; }
    if (e.key !== 'Tab') return;
    const B = [...box.querySelectorAll('button')], i = B.indexOf(document.activeElement);
    if (e.shiftKey && i <= 0) { e.preventDefault(); B[B.length - 1].focus(); } else if (!e.shiftKey && (i < 0 || i === B.length - 1)) { e.preventDefault(); B[0].focus(); }
  }, true);
  addEventListener('resize', () => { if (box.classList.contains('on')) render(); });
})();
