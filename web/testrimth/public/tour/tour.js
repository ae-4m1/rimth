// Rimth guided tour: a 'How it works?' button in the top control capsule (the logo also opens it), and an 8-step spotlight walkthrough
// of the interface and of how the system works (digital twin, live weather, neural network, verification, Excel export).
// Text is written in both English and Arabic here (it follows the UI language toggle) and is excluded from the
// automatic display translator. The last step runs a live sample plan: a fixed dune-belt polygon through the normal zone pipeline.
// Sample plan: the dune belt between Mahdar Wafd (west) and Merwan (north), southwest of Mzaira'a, bounded by the desert
// road loop; vertices copied from the successful 2026-12-13 free-polygon run (receipt 5e770072c80a7772, Arta windbreak row)
const SAMPLE = [[23.116049,53.758507],[23.119522,53.75267],[23.112418,53.749752],[23.109102,53.747177],[23.109102,53.742027],[23.109102,53.732414],[23.108155,53.726406],[23.101523,53.710785],[23.100734,53.706322],[23.101997,53.701515],[23.084153,53.70512],[23.089049,53.71542],[23.089838,53.719883],[23.08747,53.72263],[23.085259,53.724346],[23.083364,53.739452],[23.084311,53.743229],[23.090312,53.754902],[23.092207,53.761253],[23.09347,53.765888],[23.102155,53.768806],[23.110839,53.762798]];
(function () {
  const L = window.RLANG === 'ar' ? 'ar' : 'en', SEEN = 'rimth.tour.seen', AUTO = 'rimth.tour.auto';
  const T = {
    en: {
      info: 'How it works?', prompt: 'Welcome to Rimth. Take a one-minute guided tour of the dashboard?', start: 'Start tour', skip: 'Skip',
      next: 'Next', back: 'Back', done: 'Finish', step: (i, n) => `Step ${i} of ${n}`, run: 'Run the sample',
      noReceipt: 'Run the sample to see a live result, its receipt and the Approve button.',
      steps: [
        ["Liwa - Mzaira'a digital twin", "The map is a working model of the Mzaira'a sector of Liwa: Copernicus 30 m terrain, a Sentinel-2 mask of existing tree cover, and the OpenStreetMap road and building network. Every plan is simulated day by day for 5 years (1,825 days) of sand drift, soil moisture and root-zone salinity before it is shown."],
        ['Draw a zone, or ask in words', "Use the floating drawing tools at the bottom of the map (Free polygon, Circle, Square, Hexagon) to outline any desert zone inside the sector, or type a request such as \"Mzaira'a roads\" in the chat box."],
        ['Live weather feeds the model', 'This capsule shows the live Liwa forecast: temperature, wind speed and direction, and gusts. The 16-day forecast drives the first days of every simulation, followed by historical analogue years, and it sets the planting windows, storm days and the irrigation timing.'],
        ['The neural network at work', 'The strip follows each run: Check, Existing cover, Simulate, Verify, Result. A frozen NEAT neural network (champion of generation 8093) decides how each seedling and plot responds to sand, heat and water stress. The RTX 5060 GPU worker screens thousands of species and layout combinations across climate, soil and crisis scenarios, then the server re-runs the winner in the exact Liwa physics engine (Fryberger drift index). If the GPU is offline, the server CPU takes over.'],
        ['Your result at a glance', 'The panel shows the recommended plan and six key metrics: 5-year survival, road protection, crest coverage, cost, water and area. The tabs below hold the details: Planting, Irrigation, Soil and Receipt.'],
        ['Seedlings on the map', 'Each amber dot is a proposed seedling at its computed position and each green dot is an existing tree. Zoom in and a scale bar in metres lets you check the real spacing; the dashed turquoise line is the study zone, and coral dashed rings mark exposed rows that get palm-frond fences. The map key explains every layer.'],
        ['Verification gate and receipt', 'Every number comes from a stored simulation receipt sealed with a SHA-256 checksum. A verification gate checks each marker, metric and table row against that receipt before anything is shown, so the language model can only narrate verified numbers. Open the Receipt tab to inspect the record.'],
        ['Approve and download the Excel plan', 'Approve plan records the approval and downloads a six-sheet field workbook: Summary, Irrigation and weather schedule, Emergency plan, Simulation lab (alternative techniques tested in the background), 5-year irrigation and Seedlings GPS. X clears the plan so you can draw a new zone.']
      ]
    },
    ar: {
      info: 'كيف يعمل؟', prompt: 'مرحبًا بك في رِمث. هل تريد جولة تعريفية سريعة في اللوحة خلال دقيقة؟', start: 'ابدأ الجولة', skip: 'تخطي',
      next: 'التالي', back: 'السابق', done: 'إنهاء', step: (i, n) => `الخطوة ${i} من ${n}`, run: 'شغّل العينة',
      noReceipt: 'شغّل العينة لترى نتيجة حية وإيصالها وزر الاعتماد.',
      steps: [
        ['التوأم الرقمي لليوا - مزيرعة', 'الخريطة نموذج عامل لقطاع مزيرعة في ليوا: تضاريس Copernicus بدقة 30 م، وقناع Sentinel-2 للأشجار القائمة، وشبكة الطرق والمباني من OpenStreetMap. كل خطة تُحاكى يومًا بيوم لمدة 5 سنوات (1,825 يومًا) لزحف الرمال ورطوبة التربة وملوحة منطقة الجذور قبل عرضها.'],
        ['ارسم منطقة أو اسأل بالكلام', 'استخدم أدوات الرسم العائمة أسفل الخريطة (مضلع حر، دائرة، مربعة، سداسية) لتحديد أي منطقة صحراوية داخل القطاع، أو اكتب طلبًا مثل «طرق مزيرعة» في خانة المحادثة.'],
        ['الطقس الحي يغذي النموذج', 'تعرض هذه الكبسولة توقعات ليوا الحية: الحرارة وسرعة الرياح واتجاهها والهبّات. توقعات 16 يومًا تقود الأيام الأولى من كل محاكاة ثم تكمل سنوات مناخية تاريخية مماثلة، وهي التي تحدد نوافذ الزراعة وأيام العواصف وتوقيت الري.'],
        ['الشبكة العصبية أثناء العمل', 'يتابع هذا الشريط كل تشغيل: فحص، الغطاء القائم، محاكاة، تحقق، النتيجة. شبكة NEAT العصبية المجمّدة (بطل الجيل 8093) تقرر كيف تستجيب كل شتلة وكل قطعة لإجهاد الرمل والحرارة والماء. يغربل عامل RTX 5060 آلاف تركيبات الأنواع والتخطيط عبر سيناريوهات المناخ والتربة والأزمات، ثم يعيد الخادم تشغيل الفائزة في محرك فيزياء ليوا الدقيق (مؤشر انجراف Fryberger). وإذا كان GPU غير متصل يتولى معالج الخادم المهمة.'],
        ['نتيجتك في لمحة', 'تعرض اللوحة الخطة الموصى بها وستة مؤشرات رئيسية: البقاء 5 سنوات، وحماية الطريق، وتغطية القمم، والتكلفة، والمياه، والمساحة. وفي التبويبات أسفلها التفاصيل: الزراعة، الري، التربة، الإيصال.'],
        ['الشتلات على الخريطة', 'كل نقطة كهرمانية شتلة مقترحة في موقعها المحسوب، وكل نقطة خضراء شجرة قائمة، وعند التقريب يظهر مقياس بالأمتار للتأكد من التباعد الحقيقي؛ والخط التركوازي المتقطع هو منطقة الدراسة، والحلقات المرجانية المتقطعة تحدد الصفوف المكشوفة التي تحتاج مصدات سعف. ومفتاح الخريطة يشرح كل طبقة.'],
        ['بوابة التحقق والإيصال', 'كل رقم مأخوذ من إيصال محاكاة محفوظ ومختوم ببصمة SHA-256. تتحقق بوابة التحقق من كل علامة ومؤشر وصف جدول مقابل الإيصال قبل عرض أي شيء، فلا يسرد النموذج اللغوي إلا أرقامًا متحققًا منها. افتح تبويب «الإيصال» لمراجعة السجل.'],
        ['اعتمد الخطة ونزّل ملف Excel', 'زر «اعتماد الخطة» يسجل الاعتماد وينزّل ملف عمل ميداني من ست أوراق: الملخص، وجدول الري والطقس، وخطط الطوارئ، ومختبر المحاكاة (تقنيات بديلة تُختبر في الخلفية)، والري 5 سنوات، وإحداثيات الشتلات. وزر X يمسح الخطة لترسم منطقة جديدة.']
      ]
    }
  }[L];

  const css = document.createElement('style');
  css.textContent = `
.rt-info{margin-inline-start:6px;height:30px;padding:0 12px;border-radius:999px;border:1px solid rgba(255,255,255,.18);background:linear-gradient(180deg,rgba(255,255,255,.10),rgba(255,255,255,.03));color:#E8F5F0;font:600 12.5px/1 Inter,"IBM Plex Sans Arabic",sans-serif;cursor:pointer;transition:background .2s}
.rt-info:hover{background:rgba(255,255,255,.16)}
.rt-block{position:fixed;inset:0;z-index:9997;background:transparent}
.rt-hole{position:fixed;z-index:9998;border-radius:18px;border:2px solid rgba(229,193,123,.9);box-shadow:0 0 0 200vmax rgba(12,8,2,.64),0 0 24px rgba(229,193,123,.35);pointer-events:none;transition:all .28s ease}
.rt-card{position:fixed;z-index:9999;width:min(360px,calc(100vw - 24px));padding:16px 16px 12px;border-radius:18px;background:rgba(40,30,16,.96);border:1px solid rgba(235,200,130,.3);box-shadow:0 18px 50px rgba(0,0,0,.5);color:#E8F5F0;font:14px/1.55 Inter,"IBM Plex Sans Arabic",sans-serif;transition:top .28s ease,left .28s ease}
.rt-card h4{margin:2px 0 6px;font-size:16px;font-weight:700}
.rt-card p{margin:0 0 10px;color:rgba(232,245,240,.86)}
.rt-card small{display:block;color:rgba(232,245,240,.6);font-size:12px}
.rt-card .rt-note{color:#4FD1C5;font-size:12.5px;margin:-4px 0 10px}
.rt-row{display:flex;align-items:center;gap:8px;margin-top:6px}
.rt-row .sp{flex:1}
.rt-dots{display:flex;gap:5px}
.rt-dots i{width:6px;height:6px;border-radius:50%;background:rgba(255,255,255,.25)}
.rt-dots i.on{background:#E5C17B}
.rt-btn{height:32px;padding:0 13px;border-radius:999px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:#E8F5F0;font:600 13px/1 Inter,"IBM Plex Sans Arabic",sans-serif;cursor:pointer}
.rt-btn:hover{background:rgba(255,255,255,.14)}
.rt-btn.pri{background:linear-gradient(135deg,#F6DEA4,#E5C17B 55%,#C99A4A);color:#2B1E0E;border:0}
.rt-btn.lnk{border:0;background:none;color:rgba(232,245,240,.65);padding:0 6px}
.rt-prompt{position:fixed;z-index:9999;top:calc(var(--gap,16px) + var(--hdr,52px) + 10px);left:var(--gap,16px);width:min(330px,calc(100vw - 24px))}`;
  document.head.appendChild(css);

  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; e.setAttribute('data-noi18n', ''); return e; };
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const vis = e => { if (!e) return null; const r = e.getBoundingClientRect(); return r.width > 4 && r.height > 4 && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden' ? r : null; };
  const union = rs => { rs = rs.filter(Boolean); if (!rs.length) return null; const l = Math.min(...rs.map(r => r.left)), t = Math.min(...rs.map(r => r.top)), r = Math.max(...rs.map(r => r.right)), b = Math.max(...rs.map(r => r.bottom)); return { left: l, top: t, right: r, bottom: b, width: r - l, height: b - t }; };
  const $ = s => document.querySelector(s);

  // Step targets: each returns a rectangle to spotlight, or null to centre the card
  const TARGETS = [
    () => { const s = vis($('#side')), vw = innerWidth, vh = innerHeight; if (!s || vw < 820) return vis($('#map')); const onRight = s.left > vw / 2, left = onRight ? 12 : s.right + 12, right = onRight ? s.left - 12 : vw - 12; return { left, top: 12, right, bottom: vh - 12, width: right - left, height: vh - 24 }; },
    () => union([vis($('#zones')), vis($('#drawFab')), vis($('.inbar'))]),
    () => vis($('#hud')) || vis($('#brand')),
    () => vis($('#stages')) || vis($('#side')),
    () => vis($('#side')),
    () => vis($('#legend')) || vis($('#map')),
    () => { const inView = r => r && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth;   // prefer the plan-card badge, then any badge fully on screen
      const as = [...document.querySelectorAll('a[href^="api/receipt/"]')].filter(x => inView(vis(x))), a = as.find(x => x.closest('#plan')) || as[0];
      if (a) { const p = vis(a.parentElement); return inView(p) ? p : vis(a); } return vis($('.gl .seg [data-tab="rc"]')) || vis($('#side')); },
    () => vis($('#actbar')) || vis($('#side'))
  ];
  const hasReceipt = () => [...document.querySelectorAll('a[href^="api/receipt/"]')].some(x => vis(x));

  let ui = null, idx = 0;
  function close() { if (!ui) return; ui.block.remove(); ui.hole.remove(); ui.card.remove(); removeEventListener('resize', place); removeEventListener('keydown', key, true); ui = null; }
  function key(e) { if (!ui) return; if (e.key === 'Escape') { e.stopPropagation(); close(); } else if (e.key === 'ArrowRight') go(L === 'ar' ? idx - 1 : idx + 1); else if (e.key === 'ArrowLeft') go(L === 'ar' ? idx + 1 : idx - 1); }
  function place() {
    if (!ui) return; const r = TARGETS[idx](), c = ui.card, vw = innerWidth, vh = innerHeight, pad = 8;
    if (r) Object.assign(ui.hole.style, { display: 'block', left: (r.left - pad) + 'px', top: (r.top - pad) + 'px', width: (r.width + 2 * pad) + 'px', height: (r.height + 2 * pad) + 'px' });
    else ui.hole.style.display = 'none';
    const cw = c.offsetWidth, ch = c.offsetHeight, m = 14; let x, y;
    if (!r || (r.width > vw * 0.6 && r.height > vh * 0.6)) { x = r ? r.left + (r.width - cw) / 2 : (vw - cw) / 2; y = r ? r.top + (r.height - ch) / 2 : (vh - ch) / 2; }
    else if (vw - r.right - pad > cw + m * 2) { x = r.right + pad + m; y = r.top; }
    else if (r.left - pad > cw + m * 2) { x = r.left - pad - m - cw; y = r.top; }
    else if (vh - r.bottom - pad > ch + m * 2) { x = r.left; y = r.bottom + pad + m; }
    else { x = r.left; y = r.top - pad - m - ch; }
    c.style.left = Math.max(12, Math.min(vw - cw - 12, x)) + 'px'; c.style.top = Math.max(12, Math.min(vh - ch - 12, y)) + 'px';
  }
  function render() {
    const n = T.steps.length, [h, p] = T.steps[idx], last = idx === n - 1;
    ui.card.innerHTML = `<small>${esc(T.step(idx + 1, n))}</small><h4>${esc(h)}</h4><p>${esc(p)}</p>${last && !hasReceipt() ? `<div class="rt-note">${esc(T.noReceipt)}</div>` : ''}
      <div class="rt-row"><div class="rt-dots">${T.steps.map((_, i) => `<i class="${i === idx ? 'on' : ''}"></i>`).join('')}</div><span class="sp"></span>
      ${idx ? `<button class="rt-btn" data-a="back">${esc(T.back)}</button>` : ''}<button class="rt-btn pri" data-a="${last ? 'run' : 'next'}">${esc(last ? T.run : T.next)}</button></div>`;   // the last step ends with the sample run instead of Finish, and has no Skip
    place(); requestAnimationFrame(place);
  }
  function go(i) { if (!ui) return; if (i < 0 || i >= T.steps.length) return; idx = i; render(); }
  function start() {
    localStorage.setItem(SEEN, '1'); const pr = $('.rt-prompt'); if (pr) pr.remove();
    if (document.getElementById('drawer') && document.getElementById('drawer').classList.contains('open') && document.getElementById('scrim')) document.getElementById('scrim').click();
    close(); idx = 0;
    ui = { block: el('div', 'rt-block'), hole: el('div', 'rt-hole'), card: el('div', 'rt-card') };
    ui.block.onclick = close;   // no Skip button in the steps: clicking outside the card (or Esc) leaves the tour
    ui.card.dir = L === 'ar' ? 'rtl' : 'ltr'; ui.card.setAttribute('role', 'dialog'); ui.card.setAttribute('aria-modal', 'true');
    ui.card.onclick = e => { const b = e.target.closest('button'); if (!b) return; const a = b.dataset.a;
      if (a === 'next') go(idx + 1); else if (a === 'back') go(idx - 1); else if (a === 'skip' || a === 'done') close();
      else if (a === 'run') { close(); if (typeof window.rimthRunZone === 'function') window.rimthRunZone(SAMPLE); } };
    document.body.append(ui.block, ui.hole, ui.card); addEventListener('resize', place); addEventListener('keydown', key, true); render();
  }
  window.rimthTour = start;

  function mount() {
    const brand = document.getElementById('ctl') || document.getElementById('brand'); if (!brand || brand.querySelector('.rt-info')) return;
    const b = el('button', 'rt-info', esc(T.info)); b.type = 'button'; b.title = T.info; b.setAttribute('aria-label', T.info); b.onclick = start; brand.insertBefore(b, brand.firstChild);
    // The tour opens by itself on every visit (once per browser tab, so switching the language does not restart it);
    // clicking outside the card or pressing Esc closes it
    if (!sessionStorage.getItem(AUTO)) { const auto = () => setTimeout(() => { if (ui) return; sessionStorage.setItem(AUTO, '1'); localStorage.setItem(SEEN, '1'); start(); }, 900);   // waits for the opening orb screen
      const ov = document.getElementById('rIntro'); if (ov && !ov.hidden) addEventListener('rimth:introdone', auto, { once: true }); else auto(); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();
