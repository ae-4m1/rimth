// Rimth field execution plan export: one Excel workbook (.xlsx), written in the UI language, downloaded when a plan is approved.
// Every number comes from the verified study response (the same receipt-backed data the chat card shows); nothing is
// recomputed here except averages over the plot markers and the seedling coordinates from the layout offsets.
// Three sheets (summary, 5-year irrigation, seedling GPS manifest) with styled headers, column widths, frozen header rows
// and a filter on the manifest; Arabic workbooks are right-to-left. XLSX stores text as UTF-8, so Arabic needs no BOM.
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
      title: 'Rimth - Field Execution Plan', sub: (r, d) => `Receipt ${r} · approved ${d} · Liwa - Mzaira'a sector`,
      sheets: ['Summary', 'Irrigation 5 years', 'Seedlings GPS'],
      g: { study: 'Study', site: 'Site conditions', res: 'Expected results (engine-verified)', build: 'Construction and planting', water: 'Water and schedule', ver: 'Verification' },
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
      title: 'رِمث - خطة التنفيذ الميداني', sub: (r, d) => `الإيصال ${r} · اعتُمد ${d} · قطاع ليوا - مزيرعة`,
      sheets: ['الملخص', 'الري 5 سنوات', 'إحداثيات الشتلات'],
      g: { study: 'الدراسة', site: 'ظروف الموقع', res: 'النتائج المتوقعة (موثقة بالمحرك)', build: 'التنفيذ والزراعة', water: 'الماء والجدول الزمني', ver: 'التحقق' },
      file: 'AR'
    }
  };
  const AR = /[\u0600-\u06FF]/;
  const n = (v, d) => v == null || !Number.isFinite(+v) ? '' : d == null ? +v : +(+v).toFixed(d);

  window.rimthExportPlan = async function (p, opt) {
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
    const f0 = v => v == null || v === '' ? '' : typeof v === 'number' ? v.toLocaleString('en', { maximumFractionDigits: 3 }) : v;   // summary values are shown as formatted text
    const gst = new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');   // Gulf Standard Time (UTC+4, no daylight saving)
    const approvedAt = lang === 'ar' ? `${gst} بتوقيت الإمارات` : `${gst} (UAE time)`;
    const sum = [
      [T.g.study], [T.k.title, opt.title ? t(opt.title) : t(p.title)], [T.k.zone, T.sector + (p.place && p.place.name_ar ? ' · ' + t(p.place.name_ar) : '')],
      [T.k.verdict, t(D.verdict_ar)], [T.k.receipt, p.receipt_id], [T.k.approved, approvedAt],
      [T.g.site], [T.k.area, f0(n(ex.area_m2))], [T.k.gwd, f0(mk.length ? Math.round(avg(m => m.gwd)) : '')], [T.k.ec, f0(mk.length ? n(avg(m => m.gwec), 1) : '')], [T.k.suit, f0(suit)], [T.k.soil, T.soil + (pits ? T.pit(pits) : '')],
      [T.g.res], [T.k.surv, f0(n(ex.survival_pct))], [T.k.p10, f0(n(ex.p10_survival_pct))], [T.k.sand, f0(n(chosen.drift_red_pct))], [T.k.road, f0(n(RP.reduction_pct))],
      [T.g.build], [T.k.prep, GP.windbreak ? `${t(GP.label_ar)} — ${t(GP.windbreak.ar)}` : t(GP.chosen_ar)], [T.k.fence, f0(n(fence))],   // the windbreak is the road-protection fence; plots themselves use the chosen preparation
      [T.k.seedl, f0(n(p.totals && p.totals.seedlings))], [T.k.drawn, f0(drawn)], [T.k.plots, f0(n(p.totals && p.totals.plots))], [T.k.rows, f0(n(p.totals && p.totals.rows))],
      [T.g.water], [T.k.water, f0(n(p.totals && p.totals.water_m3_day))], [T.k.peak, pk ? T.peakV(n(pk.l_per_seedling_day), pk.from, pk.to, n(pk.m3_day)) : ''], [T.k.first, ((O.irrigation || [])[0] || {}).first_planting || ''], [T.k.win, wins], [T.k.wx, wx],
      [T.g.ver], [T.k.gen, A.gen], [T.k.device, A.device], [T.k.checksum, A.checksum]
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
      for (let i = 0; i < k; i++) man.push([`${q.id}-${String(i + 1).padStart(3, '0')}`, m.row, t(m.ar), t(rows.find(r => r.row === m.row) ? rows.find(r => r.row === m.row).role_ar : m.role), +(m.lat + q.d[2 * i + 1] / U / 111320).toFixed(7), +(m.lon + q.d[2 * i] / U / kx).toFixed(7), n(q.pitch_m != null ? q.pitch_m : m.spacing), n(y1.get(m.row)), nt]);
    } else for (const m of mk) man.push([m.id, m.row, t(m.ar), t((rows.find(r => r.row === m.row) || {}).role_ar || m.role), +m.lat.toFixed(7), +m.lon.toFixed(7), n(m.spacing), n(y1.get(m.row)), note(m, null, 1)]);
    // ---- workbook: three sheets, styled headers, frozen header rows, right-to-left sheets for Arabic ----
    const tx = v => typeof v === 'string' && lang === 'en' && AR.test(v) && window.rimthTr ? window.rimthTr(v) : v;   // strict English: no Arabic letter may remain
    const S1 = [[{ v: T.title, s: 1 }, { v: '', s: 1 }], [{ v: T.sub(p.receipt_id, approvedAt), s: 9 }], [], [{ v: T.kv[0], s: 2 }, { v: T.kv[1], s: 2 }]]
      .concat(sum.map(r => r.length === 1 ? [{ v: r[0], s: 3 }, { v: '', s: 3 }] : [{ v: r[0], s: 4 }, { v: r[1], s: 5 }]));
    const S2 = [T.irrH.map(h => ({ v: h, s: 2 }))].concat(irr.map(r => r.map((v, j) => ({ v, s: j === 0 || j === 2 || j >= 5 ? 5 : 8 }))));
    const S3 = [T.manH.map(h => ({ v: h, s: 2 }))].concat(man.map(r => r.map((v, j) => ({ v, s: j === 4 || j === 5 ? 7 : j === 1 || j === 6 || j === 7 ? 8 : 11 }))));
    const bytes = await xlsx([
      { name: T.sheets[0], rows: S1, cols: [48, 92], merges: ['A1:B1', 'A2:B2'].concat(sum.map((r, k) => r.length === 1 ? `A${k + 5}:B${k + 5}` : null).filter(Boolean)), freeze: 4, heights: { 1: 30 } },
      { name: T.sheets[1], rows: S2, cols: [10, 7, 22, 18, 16, 54, 40], freeze: 1, heights: { 1: 34 } },
      { name: T.sheets[2], rows: S3, cols: [12, 8, 14, 28, 13, 13, 10, 13, 90], freeze: 1, filter: true, heights: { 1: 34 } }
    ], lang === 'ar', tx);
    const d = new Date(), pad = x => String(x).padStart(2, '0'), ts = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    const name = `Rimth_Execution_Plan_${T.file}_${ts}.xlsx`, blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; a.style.display = 'none'; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
    return { name, rows: man.length, bytes: blob.size };
  };

  // ---- minimal XLSX (Office Open XML) writer: inline strings, a fixed style table, ZIP with deflate when the browser supports it ----
  const X = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  const col = i => { let s = ''; for (i++; i; i = (i - 1) / 26 | 0) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };
  // style ids: 1 title, 2 table header, 3 section band, 4 key, 5 wrapped text, 7 coordinate, 8 number, 9 subtitle, 11 plain text (no wrap)
  const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="0.0000000"/></numFmts>
<fonts count="6"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="16"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="12"/><color rgb="FF14463A"/><name val="Calibri"/></font><font><i/><sz val="10"/><color rgb="FF5F6B66"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FF22302B"/><name val="Calibri"/></font></fonts>
<fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF14463A"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F7A63"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDDF1E9"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF5F8F7"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFC9D6D1"/></left><right style="thin"><color rgb="FFC9D6D1"/></right><top style="thin"><color rgb="FFC9D6D1"/></top><bottom style="thin"><color rgb="FFC9D6D1"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="12">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" indent="1"/></xf>
<xf numFmtId="0" fontId="1" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="3" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="5" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top"/></xf>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
  function sheetXML(sh, rtl, tx) {
    const out = [], nc = Math.max(...sh.rows.map(r => r.length), 1);
    sh.rows.forEach((r, i) => {
      const cells = r.map((c, j) => { const ref = col(j) + (i + 1), v = tx(c.v);
        if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}" s="${c.s}"><v>${v}</v></c>`;
        if (v == null || v === '') return `<c r="${ref}" s="${c.s}"/>`;
        return `<c r="${ref}" s="${c.s}" t="inlineStr"><is><t xml:space="preserve">${X(v)}</t></is></c>`; }).join('');
      const h = sh.heights && sh.heights[i + 1]; out.push(`<row r="${i + 1}"${h ? ` ht="${h}" customHeight="1"` : ''}>${cells}</row>`); });
    const fz = sh.freeze ? `<pane ySplit="${sh.freeze}" topLeftCell="A${sh.freeze + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${sh.freeze + 1}" sqref="A${sh.freeze + 1}"/>` : '';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`
      + `<sheetViews><sheetView workbookViewId="0"${rtl ? ' rightToLeft="1"' : ''}>${fz}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>`
      + `<cols>${sh.cols.map((w, j) => `<col min="${j + 1}" max="${j + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
      + `<sheetData>${out.join('')}</sheetData>`
      + (sh.filter ? `<autoFilter ref="A1:${col(nc - 1)}${sh.rows.length}"/>` : '')
      + (sh.merges && sh.merges.length ? `<mergeCells count="${sh.merges.length}">${sh.merges.map(m => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '')
      + `<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
  }
  async function xlsx(sheets, rtl, tx) {
    const files = [
      ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
      ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
      ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${X(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${sheets.some(s => s.filter) ? `<definedNames>${sheets.map((s, i) => s.filter ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${X(s.name)}'!$A$1:$${col(Math.max(...s.rows.map(r => r.length)) - 1)}$${s.rows.length}</definedName>` : '').join('')}</definedNames>` : ''}</workbook>`],
      ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
      ['xl/styles.xml', STYLES]
    ].concat(sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXML(s, rtl, tx)]));
    return zip(files.map(([n, s]) => [n, new TextEncoder().encode(s)]));
  }
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  async function deflate(b) { if (typeof CompressionStream !== 'function') return null; try { return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()); } catch (e) { return null; } }
  async function zip(entries) {
    const parts = [], central = []; let off = 0;
    for (const [name, data] of entries) {
      const nm = new TextEncoder().encode(name), crc = crc32(data), z = await deflate(data), body = z && z.length < data.length ? z : data, method = body === data ? 0 : 8;
      const h = new DataView(new ArrayBuffer(30)); h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, method, true); h.setUint16(10, 0, true); h.setUint16(12, 0x21, true);
      h.setUint32(14, crc, true); h.setUint32(18, body.length, true); h.setUint32(22, data.length, true); h.setUint16(26, nm.length, true); h.setUint16(28, 0, true);
      parts.push(new Uint8Array(h.buffer), nm, body);
      const c = new DataView(new ArrayBuffer(46)); c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, method, true); c.setUint16(12, 0, true); c.setUint16(14, 0x21, true);
      c.setUint32(16, crc, true); c.setUint32(20, body.length, true); c.setUint32(24, data.length, true); c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
      central.push(new Uint8Array(c.buffer), nm); off += 30 + nm.length + body.length;
    }
    const cs = central.reduce((a, b) => a + b.length, 0), e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, entries.length, true); e.setUint16(10, entries.length, true); e.setUint32(12, cs, true); e.setUint32(16, off, true);
    return new Blob(parts.concat(central, [new Uint8Array(e.buffer)]));
  }
})();
