// Rimth field execution plan export: one CSV file, written in the UI language, downloaded when a plan is approved.
// Every number comes from the verified study response (the same receipt-backed data the chat card shows); nothing is
// recomputed here except averages over the plot markers and the seedling coordinates from the layout offsets.
// Arabic files start with a UTF-8 byte-order mark so Excel opens them without garbled text; English files get it too,
// because units such as m2 and m3 use non-ASCII characters.
(function () {
  const L = {
    en: {
      s1: 'Executive summary', s2: '5-year irrigation and maintenance schedule', s3: 'Seedling planting and GPS coordinates manifest',
      kv: ['Key', 'Value'],
      irrH: ['Year', 'Row', 'Species', 'Daily volume (L/seedling/day)', 'Row total (m3/day)', 'Watering interval / pulse schedule', 'Rain-skip rule (>10 mm)'],
      manH: ['Seedling_ID', 'Row_ID', 'Species', 'Ecological_Role', 'Latitude', 'Longitude', 'Spacing_m', 'Daily_Water_L', 'Planting_Notes'],
      k: {
        title: 'Study title', zone: 'Sector / zone', receipt: 'Receipt ID', approved: 'Approved at', verdict: 'Recommendation', area: 'Total area (m²)',
        gwd: 'Groundwater depth (m)', ec: 'Salinity (dS/m)', suit: 'Suitability (%)', surv: 'Expected 5-year survival (%)', p10: 'Survival, worst 10% of scenarios (%)',
        sand: 'Sand drift reduction in the zone (%)', road: 'Reduction of sand reaching roads, 5-year cumulative (%)', fence: 'Palm-frond porous fence length (m)',
        soil: 'Soil policy', prep: 'Ground preparation', seedl: 'Seedlings (engine total)', drawn: 'Seedling positions listed in the manifest', plots: 'Planted plots',
        rows: 'Planting rows', water: 'Average daily water, 5 years (m3/day)', first: 'First planting date', win: 'Planting windows', wx: 'Weather window alerts',
        peak: 'Establishment irrigation peak', gen: 'Champion generation', device: 'Verification device', checksum: 'GPU verification checksum (SHA-256)'
      },
      sector: "Liwa - Mzaira'a sector", soil: 'Native species planted in site sand without mixing', none: '—',
      pit: n => ` Flowering shrubs in sand (${n} plots): pits of 60% site sand + 25% loam + 15% compost.`,
      gust: (d, g) => `${d}: gust ${g} km/h`, gustHead: n => `Strong gusts expected inside the planting window (threshold ${n} km/h): `, hold: 'planting paused on those days', noGust: 'No strong gusts expected in the planting window',
      yr: n => `Year ${n}`, every: (a, b) => a === b ? `every ${a} days` : `every ${a}–${b} days`, pulse: (a, b) => a === b ? `pulse ${a} L per seedling` : `pulse ${a}–${b} L per seedling`,
      noIrr: 'No regular irrigation: relies on rain and deep moisture, with an emergency pulse in long droughts',
      skip: 'Skip the pulse after 10 mm of rain or more', skipNo: 'Not applied in this phase', skipNA: 'Not applicable (no regular irrigation)',
      plotNote: (g, e, d) => `${g}; plot ${e.toLocaleString('en')} seedlings in the engine, ${d} positions drawn`, window: (a, b) => `plant ${a} to ${b}`,
      sep: '; ', peakV: (l, a, b, m) => `${l} L/seedling/day from ${a} to ${b} (${m} m3/day)`,
      file: 'EN'
    },
    ar: {
      s1: 'الملخص التنفيذي', s2: 'جدول الري والصيانة لخمس سنوات', s3: 'سجل زراعة الشتلات وإحداثيات GPS',
      kv: ['البند', 'القيمة'],
      irrH: ['السنة', 'الصف', 'النوع', 'الحجم اليومي (لتر/شتلة/يوم)', 'إجمالي الصف (م³/يوم)', 'فترة الري / جدول النبضات', 'قاعدة إلغاء الري بعد المطر (أكثر من 10 مم)'],
      manH: ['معرف_الشتلة', 'معرف_الصف', 'النوع', 'الدور_البيئي', 'خط_العرض', 'خط_الطول', 'التباعد_م', 'الماء_اليومي_لتر', 'ملاحظات_الزراعة'],
      k: {
        title: 'عنوان الدراسة', zone: 'القطاع / المنطقة', receipt: 'معرف الإيصال', approved: 'تاريخ الاعتماد', verdict: 'التوصية', area: 'المساحة الكلية (م²)',
        gwd: 'عمق الماء الجوفي (م)', ec: 'الملوحة (dS/m)', suit: 'الملاءمة (٪)', surv: 'البقاء المتوقع بعد 5 سنوات (٪)', p10: 'البقاء في أسوأ 10٪ من السيناريوهات (٪)',
        sand: 'خفض زحف الرمل في المنطقة (٪)', road: 'خفض الرمل الواصل إلى الطرق، تراكمي 5 سنوات (٪)', fence: 'طول مصدات السعف المسامية (م)',
        soil: 'سياسة التربة', prep: 'تجهيز الأرض', seedl: 'عدد الشتلات (إجمالي المحرك)', drawn: 'مواقع الشتلات المدرجة في السجل', plots: 'القطع المزروعة',
        rows: 'صفوف الزراعة', water: 'متوسط الماء اليومي لخمس سنوات (م³/يوم)', first: 'تاريخ أول زراعة', win: 'نوافذ الزراعة', wx: 'تنبيهات نافذة الطقس',
        peak: 'ذروة ري التأسيس', gen: 'جيل البطل', device: 'جهاز التحقق', checksum: 'بصمة التحقق (SHA-256)'
      },
      sector: 'قطاع ليوا - مزيرعة', soil: 'زراعة الأنواع المحلية في رمال الموقع دون خلط', none: '—',
      pit: n => ` الشجيرات المزهرة في الرمل (${n} قطعة): حفر من 60٪ رمل الموقع + 25٪ تربة طميية + 15٪ سماد عضوي.`,
      gust: (d, g) => `${d}: هبّة ${g} كم/س`, gustHead: n => `هبّات قوية متوقعة داخل نافذة الزراعة (العتبة ${n} كم/س): `, hold: 'تُوقف الزراعة في هذه الأيام', noGust: 'لا هبّات قوية متوقعة داخل نافذة الزراعة',
      yr: n => `السنة ${n}`, every: (a, b) => a === b ? (a === 7 ? 'أسبوعيًا' : a === 14 ? 'كل أسبوعين' : a === 2 ? 'كل يومين' : `كل ${a} أيام`) : `كل ${a}–${b} أيام`, pulse: (a, b) => a === b ? `نبضة ${a} لتر للشتلة` : `نبضة ${a}–${b} لتر للشتلة`,
      noIrr: 'بلا ري منتظم: يعتمد على المطر والرطوبة العميقة، مع نبضة طارئة في الجفاف الطويل',
      skip: 'تُلغى النبضة بعد مطر 10 مم أو أكثر', skipNo: 'لا تنطبق في هذه المرحلة', skipNA: 'لا تنطبق (بلا ري منتظم)',
      plotNote: (g, e, d) => `${g}؛ القطعة ${e.toLocaleString('en')} شتلة في المحرك، ${d} موقعًا مرسومًا`, window: (a, b) => `الزراعة من ${a} إلى ${b}`,
      sep: '؛ ', peakV: (l, a, b, m) => `${l} لتر/شتلة/يوم من ${a} إلى ${b} (${m} م³/يوم)`,
      file: 'AR'
    }
  };
  const AR = /[؀-ۿ]/;
  const cell = v => { const s = v == null ? '' : String(v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const row = a => a.map(cell).join(',');
  const n = (v, d) => v == null || !Number.isFinite(+v) ? '' : d == null ? +v : +(+v).toFixed(d);

  window.rimthExportPlan = function (p, opt) {
    opt = opt || {};
    const lang = opt.lang === 'ar' || (opt.lang == null && window.RLANG === 'ar') ? 'ar' : 'en', T = L[lang];
    const t = s => s == null ? '' : lang === 'en' && window.rimthTr ? window.rimthTr(String(s)) : String(s);   // Arabic source text to English in English files
    const D = p.decision || {}, ex = D.exec || {}, GP = D.ground_prep || {}, RP = D.road_protection || {}, O = p.operations || {}, A = (p.study && p.study.audit) || {};
    const mk = p.markers || [], avg = f => mk.length ? mk.reduce((x, m) => x + f(m), 0) / mk.length : null, tested = mk.length + (p.rejected || []).length;
    const suit = tested ? Math.round(100 * mk.filter(m => m.surv >= 70).length / tested) : null;
    const chosen = (GP.options || []).find(o => o.prep === GP.chosen) || {};
    const fence = GP.windbreak && GP.windbreak.fence_m != null ? GP.windbreak.fence_m : GP.quantities ? GP.quantities.fence_m : null;
    const soil = D.mode && D.mode.soil, pits = soil && soil.pit_mix && soil.pit_mix.plots > 0 ? soil.pit_mix.plots : 0;
    const W = O.wind || {}, ev = W.events || [];
    const wx = ev.length ? T.gustHead(n(W.threshold_gust_kmh, 1)) + ev.map(e => T.gust(e.date, n(e.gust_kmh, 1))).join(T.sep) + ' — ' + T.hold : T.noGust;
    const wins = (O.planting_windows || []).filter(w => !w.deferred).map(w => `${t(w.species_ar)}: ${T.window(w.start, w.end)}`).join(T.sep);
    const LY = p.layout, U = LY && /^cm/.test(LY.unit || '') ? 100 : 10, drawn = LY && LY.plots ? LY.plots.reduce((a, q) => a + (q.d ? q.d.length / 2 : 0), 0) : mk.length;
    const pk = ((O.irrigation || [])[0] || {}).peak;
    const sum = [
      [T.k.title, opt.title ? t(opt.title) : t(p.title)], [T.k.zone, T.sector + (p.place && p.place.name_ar ? ' · ' + t(p.place.name_ar) : '')],
      [T.k.receipt, p.receipt_id], [T.k.approved, new Date().toISOString().slice(0, 19).replace('T', ' ') + ' UTC'], [T.k.verdict, t(D.verdict_ar)],
      [T.k.area, n(ex.area_m2)], [T.k.gwd, mk.length ? Math.round(avg(m => m.gwd)) : ''], [T.k.ec, mk.length ? n(avg(m => m.gwec), 1) : ''], [T.k.suit, suit],
      [T.k.surv, n(ex.survival_pct)], [T.k.p10, n(ex.p10_survival_pct)], [T.k.sand, n(chosen.drift_red_pct)], [T.k.road, n(RP.reduction_pct)],
      [T.k.fence, n(fence)], [T.k.soil, T.soil + (pits ? T.pit(pits) : '')], [T.k.prep, GP.windbreak ? `${t(GP.label_ar)} — ${t(GP.windbreak.ar)}` : t(GP.chosen_ar)],   // the windbreak is the road-protection fence; plots themselves use the chosen preparation
      [T.k.seedl, n(p.totals && p.totals.seedlings)], [T.k.drawn, drawn], [T.k.plots, n(p.totals && p.totals.plots)], [T.k.rows, n(p.totals && p.totals.rows)],
      [T.k.water, n(p.totals && p.totals.water_m3_day)], [T.k.first, ((O.irrigation || [])[0] || {}).first_planting || ''], [T.k.peak, pk ? T.peakV(n(pk.l_per_seedling_day), pk.from, pk.to, n(pk.m3_day)) : ''], [T.k.win, wins], [T.k.wx, wx],
      [T.k.gen, A.gen], [T.k.device, A.device], [T.k.checksum, A.checksum]
    ];
    const rows = p.rows || [], rowSp = r => (r.species_ar || []).map(t).join(lang === 'ar' ? ' و' : ' + ');
    const irr = [];
    for (const ir of O.irrigation || []) {
      const r = rows.find(x => x.row === ir.row) || {};
      for (const y of ir.profile || []) {
        const c = y.cadence || {}, iv = c.interval_days, pl = c.pulse_l;
        const sched = iv ? T.every(iv[0], iv[1]) + (pl ? T.sep + T.pulse(pl[0], pl[1]) : '') : T.noIrr;
        irr.push([T.yr(y.year), ir.row, rowSp(r), n(y.l_per_seedling_day), n(y.m3_day), sched, !iv ? T.skipNA : iv[0] >= 14 ? T.skip : T.skipNo]);
      }
    }
    const man = [], byId = new Map(mk.map(m => [m.id, m])), y1 = new Map((O.irrigation || []).map(ir => [ir.row, ((ir.profile || []).find(y => y.year === 1) || {}).l_per_seedling_day]));
    const win = new Map((O.planting_windows || []).map(w => [w.species, w]));
    const note = (m, q, d) => { const w = win.get(m.sp); return T.plotNote(t(q ? q.geometry_ar : m.terrain), m.seedlings, d) + (w && !w.deferred ? T.sep + T.window(w.start, w.end) : ''); };
    if (LY && LY.plots && LY.plots.length) for (const q of LY.plots) {
      const m = byId.get(q.id); if (!m || !q.d) continue; const kx = 111320 * Math.cos(m.lat * Math.PI / 180), k = q.d.length / 2, nt = note(m, q, k);
      for (let i = 0; i < k; i++) man.push([`${q.id}-${String(i + 1).padStart(3, '0')}`, m.row, t(m.ar), t(rows.find(r => r.row === m.row) ? rows.find(r => r.row === m.row).role_ar : m.role), (m.lat + q.d[2 * i + 1] / U / 111320).toFixed(7), (m.lon + q.d[2 * i] / U / kx).toFixed(7), n(q.pitch_m != null ? q.pitch_m : m.spacing), n(y1.get(m.row)), nt]);
    } else for (const m of mk) man.push([m.id, m.row, t(m.ar), t((rows.find(r => r.row === m.row) || {}).role_ar || m.role), m.lat.toFixed(7), m.lon.toFixed(7), n(m.spacing), n(y1.get(m.row)), note(m, null, 1)]);
    const lines = [row([T.s1]), row(T.kv)].concat(sum.map(row), [''], [row([T.s2]), row(T.irrH)], irr.map(row), [''], [row([T.s3]), row(T.manH)], man.map(row));
    let csv = lines.join('\r\n') + '\r\n';
    if (lang === 'en' && AR.test(csv) && window.rimthTr) csv = csv.replace(/[^,\r\n"]*[؀-ۿ][^,\r\n"]*/g, s => window.rimthTr(s));   // strict English: no Arabic letter may remain
    const d = new Date(), pad = x => String(x).padStart(2, '0'), ts = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    const name = `Rimth_Execution_Plan_${T.file}_${ts}.csv`, blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }), a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; a.style.display = 'none'; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
    return { name, rows: man.length, bytes: blob.size };
  };
})();
