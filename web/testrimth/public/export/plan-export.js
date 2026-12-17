// Rimth field execution plan export: one Excel workbook (.xlsx), written in the UI language, downloaded when a plan is approved.
// Every number comes from the verified study response (the same receipt-backed data the chat card shows); nothing is
// recomputed here except averages over the plot markers and the seedling coordinates from the layout offsets.
// Six print-ready sheets: summary, irrigation and weather schedule (16-day forecast then monthly), emergency response plan,
// evolutionary simulation lab recommendations (advisory), 5-year irrigation and the seedling GPS manifest. Emerald headers, desert-gold accents, auto-fitted columns, wrapped text, number formats (0.0%, #,##0),
// thin borders and zebra rows; Arabic workbooks are right-to-left. XLSX stores text as UTF-8, so Arabic needs no BOM.
(function () {
  const L = {
    en: {
      s1: 'Executive summary', s2: '5-year irrigation and maintenance schedule', s3: 'Seedling planting and GPS coordinates manifest',
      kv: ['Key', 'Value'],
      irrH: ['Year', 'Row', 'Species', 'Daily volume (L/seedling/day)', 'Row total (m3/day)', 'Watering interval / pulse schedule', 'Rain-skip rule (>10 mm)'],
      manH: ['Seedling_ID', 'Row_ID', 'Species', 'Ecological_Role', 'Latitude', 'Longitude', 'Spacing_m', 'Daily_Water_L', 'Planting_Notes'],
      k: {
        title: 'Study title', zone: 'Sector / zone', receipt: 'Receipt ID', approved: 'Approved at', verdict: 'Recommendation', area: 'Total area (m²)',
        gwd: 'Groundwater depth (m)', ec: 'Salinity (dS/m)', suit: 'Suitability', surv: 'Expected 5-year survival', p10: 'Survival, worst 10% of scenarios',
        sand: 'Sand drift reduction in the zone', road: 'Reduction of sand reaching the road covered by the plan, 5-year cumulative', roadT: 'Road protection target', roadS: 'Road protection status', noRoad: 'No roads in range (plan judged on dune stabilisation and seedling survival)', roadMet: 'Target met', roadBelow: 'Below target', exL: 'Exposed road length (m)', cvL: r => `Covered road length within ${r} m downwind of the plan (m)`, cvLine: 'Road coverage', cvTxt: (a, b) => `${a} km protected out of ${b} km exposed`, outReach: (b, r, c, m) => `No road within plan reach: ${b} km exposed, ${c ? `only ${c} m` : 'none'} within ${r} m downwind of the plan's seedlings or fences${m ? ` (minimum ${m} m)` : ''}. Extend the drawn zone toward the road on its upwind side. The plan is judged on dune stabilisation and seedling survival.`, fence: 'Palm-frond porous fence length (m)',
        soil: 'Soil policy', prep: 'Ground preparation', seedl: 'Seedlings (engine total)', drawn: 'Seedling positions listed in the manifest', plots: 'Planted plots', exTrees: 'Existing trees, approximate count (satellite image)', exNote: 'Note on the tree count', exNoteT: 'Approximate count from satellite imagery. In a by-eye check of a Tal Mireb sample, about 80 to 85% of the points were trees. Crowns narrower than about 2.2 m are not counted.', exSaved: 'Seedlings saved by existing trees, approximate',
        rows: 'Planting rows', water: 'Average daily water, 5 years (m3/day)', first: 'First planting date', win: 'Planting windows', wx: 'Weather window alerts',
        peak: 'Establishment irrigation peak', cost: 'Estimated 5-year cost (AED)', labBest: 'Best simulation-lab technique (advisory)', labEff: 'Its effectiveness versus the standard layout', gen: 'Champion generation', device: 'Verification device', checksum: 'GPU verification checksum (SHA-256)'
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
      sheets: ['Summary', 'Irrigation & weather', 'Emergency plan', 'Simulation lab', 'Irrigation 5 years', 'Seedlings GPS'], footer: 'Page &P of &N',
      lab: {
        title: 'Evolutionary Simulation Lab Recommendations', sub: (n, s, la, lo) => `Advisory only: ${n} planting techniques x ${s} five-year scenarios on the verified species mix, with weather conditioned on live data for ${la}, ${lo}. The verified plan and its receipt are not changed by this sheet.`,
        wxBand: 'Live weather and site data for the zone', techBand: 'Suggested techniques',
        head: ['Rank', 'Technique', 'Category', 'Effectiveness vs standard', '5-year survival', 'Sand stabilisation', 'Water, 5 years (m3)', 'Beats verified plan', 'Change versus the standard layout', 'Scientific and environmental explanation'],
        cat: { ref: 'Verified plan (reference)', top: 'Recommended', topM: 'Recommended (marginal gain)', worst: 'Least suitable' }, yes: 'Yes', no: 'No',
        none: 'The simulation lab results were not ready when the plan was approved, so this sheet has no techniques.',
        w: { coords: 'Coordinates (lat, lon)', wind: 'Mean daily maximum wind, next 16 days (km/h)', gust: 'Strongest gust, next 16 days (km/h)', dir: 'Dominant wind direction', tmax: 'Mean maximum temperature (C)', rh: 'Mean relative humidity', et0: 'Reference evapotranspiration (mm/day)', rain: 'Forecast rain, 16 days (mm)', cwind: 'Monthly climate normal wind (m/s)', cdir: 'Monthly climate normal wind direction', sand: 'Topsoil sand (SoilGrids estimate)', clay: 'Topsoil clay (SoilGrids estimate)', src: 'Data sources' },
        dirs: ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'], st: { live: 'live', fresh: 'live (cached)', stale: 'stored copy', unavailable: 'unavailable' }
      },
      g: { study: 'Study', site: 'Site conditions', res: 'Expected results (engine-verified)', build: 'Construction and planting', water: 'Water and schedule', lab: 'Simulation lab (advisory)', ver: 'Verification' },
      file: 'EN'
    },
    ar: {
      s1: 'الملخص التنفيذي', s2: 'جدول الري والصيانة لخمس سنوات', s3: 'سجل زراعة الشتلات وإحداثيات GPS',
      kv: ['البند', 'القيمة'],
      irrH: ['السنة', 'الصف', 'النوع', 'الحجم اليومي (لتر/شتلة/يوم)', 'إجمالي الصف (م³/يوم)', 'فترة الري / جدول النبضات', 'قاعدة إلغاء الري بعد المطر (أكثر من 10 مم)'],
      manH: ['معرف_الشتلة', 'معرف_الصف', 'النوع', 'الدور_البيئي', 'خط_العرض', 'خط_الطول', 'التباعد_م', 'الماء_اليومي_لتر', 'ملاحظات_الزراعة'],
      k: {
        title: 'عنوان الدراسة', zone: 'القطاع / المنطقة', receipt: 'معرف الإيصال', approved: 'تاريخ الاعتماد', verdict: 'التوصية', area: 'المساحة الكلية (م²)',
        gwd: 'عمق الماء الجوفي (م)', ec: 'الملوحة (dS/m)', suit: 'الملاءمة', surv: 'البقاء المتوقع بعد 5 سنوات', p10: 'البقاء في أسوأ 10٪ من السيناريوهات',
        sand: 'خفض زحف الرمل في المنطقة', road: 'خفض الرمل الواصل إلى الطريق المغطى بالخطة، تراكمي 5 سنوات', roadT: 'هدف حماية الطريق', roadS: 'حالة حماية الطريق', noRoad: 'لا توجد طرق في النطاق (يُقيَّم نجاح الخطة بتثبيت الكثبان وبقاء الشتلات)', roadMet: 'الهدف محقق', roadBelow: 'دون الهدف', exL: 'طول الطريق المعرّض (م)', cvL: r => `طول الطريق المغطى ضمن ${r} م باتجاه الريح من الخطة (م)`, cvLine: 'تغطية الطريق', cvTxt: (a, b) => `تمت حماية ${a} كم من أصل ${b} كم معرّضة`, outReach: (b, r, c, m) => `لا طرق ضمن نطاق الخطة: ${b} كم معرّضة، ${c ? `و${c} م فقط منها` : 'ولا مقطع منها'} ضمن ${r} م باتجاه الريح من الشتلات أو المصدات${m ? ` (الحد الأدنى ${m} م)` : ''}. وسّع منطقة الرسم نحو الطريق من الجهة المواجهة للريح. يُقيَّم نجاح الخطة بتثبيت الكثبان وبقاء الشتلات.`, fence: 'طول مصدات السعف المسامية (م)',
        soil: 'سياسة التربة', prep: 'تجهيز الأرض', seedl: 'عدد الشتلات (إجمالي المحرك)', drawn: 'مواقع الشتلات المدرجة في السجل', plots: 'القطع المزروعة', exTrees: 'الأشجار القائمة، نحو (صورة القمر الصناعي)', exNote: 'ملاحظة على عدد الأشجار', exNoteT: 'العدد تقريبي من صور الأقمار الصناعية. في مراجعة بالعين لعينة من تل مرعب كان نحو 80–85٪ من النقاط أشجارًا. لا تُحسب التيجان الأضيق من 2.2 م تقريبًا.', exSaved: 'شتلات وفّرتها الأشجار القائمة، نحو',
        rows: 'صفوف الزراعة', water: 'متوسط الماء اليومي لخمس سنوات (م³/يوم)', first: 'تاريخ أول زراعة', win: 'نوافذ الزراعة', wx: 'تنبيهات نافذة الطقس',
        peak: 'ذروة ري التأسيس', cost: 'الكلفة التقديرية لخمس سنوات (درهم)', labBest: 'أفضل تقنية في مختبر المحاكاة (استشاري)', labEff: 'فعاليتها مقارنة بالتوزيع القياسي', gen: 'جيل البطل', device: 'جهاز التحقق', checksum: 'بصمة التحقق (SHA-256)'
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
      sheets: ['الملخص', 'جدول الري والطقس', 'خطط الطوارئ', 'مختبر المحاكاة', 'الري 5 سنوات', 'إحداثيات الشتلات'], footer: 'صفحة &P من &N',
      lab: {
        title: 'توصيات مختبر المحاكاة التطوري', sub: (n, s, la, lo) => `استشاري فقط: ${n} تقنيات زراعة × ${s} سيناريوهات لخمس سنوات على تركيبة الأنواع الموثقة، بطقس مشروط ببيانات حية للإحداثيات ${la}، ${lo}. هذه الورقة لا تغير الخطة الموثقة ولا إيصالها.`,
        wxBand: 'بيانات الطقس والموقع الحية للمنطقة', techBand: 'التقنيات المقترحة',
        head: ['الترتيب', 'التقنية', 'الفئة', 'الفعالية مقارنة بالقياسي', 'البقاء بعد 5 سنوات', 'تثبيت الرمل', 'الماء خلال 5 سنوات (م³)', 'تتفوق على الخطة الموثقة', 'التغير مقارنة بالتوزيع القياسي', 'التفسير العلمي والبيئي'],
        cat: { ref: 'الخطة الموثقة (مرجع)', top: 'مُوصى بها', topM: 'مُوصى بها (مكسب ضئيل)', worst: 'الأقل ملاءمة' }, yes: 'نعم', no: 'لا',
        none: 'لم تكن نتائج مختبر المحاكاة جاهزة عند اعتماد الخطة، لذلك لا تحتوي هذه الورقة على تقنيات.',
        w: { coords: 'الإحداثيات (خط العرض، خط الطول)', wind: 'متوسط السرعة القصوى للرياح، 16 يومًا (كم/س)', gust: 'أقوى هبّة، 16 يومًا (كم/س)', dir: 'اتجاه الرياح السائد', tmax: 'متوسط الحرارة القصوى (°م)', rh: 'متوسط الرطوبة النسبية', et0: 'التبخر المرجعي (مم/يوم)', rain: 'المطر المتوقع، 16 يومًا (مم)', cwind: 'المعدل المناخي الشهري للرياح (م/ث)', cdir: 'الاتجاه المناخي الشهري للرياح', sand: 'رمل التربة السطحية (تقدير SoilGrids)', clay: 'طين التربة السطحية (تقدير SoilGrids)', src: 'مصادر البيانات' },
        dirs: ['الشمال', 'الشمال الشرقي', 'الشرق', 'الجنوب الشرقي', 'الجنوب', 'الجنوب الغربي', 'الغرب', 'الشمال الغربي'], st: { live: 'حي', fresh: 'حي (مخزن مؤقتًا)', stale: 'نسخة مخزنة', unavailable: 'غير متاح' }
      },
      g: { study: 'الدراسة', site: 'ظروف الموقع', res: 'النتائج المتوقعة (موثقة بالمحرك)', build: 'التنفيذ والزراعة', water: 'الماء والجدول الزمني', lab: 'مختبر المحاكاة (استشاري)', ver: 'التحقق' },
      file: 'AR'
    }
  };
  // ---- labels for the irrigation-and-weather schedule and the emergency plan ----
  const SALT = { ghaf: 10, samr: 7, rimth: 18, thumam: 9, arta: 6, nakhl: 12, sidr: 9, ward: 7, dafla: 9, plumeria: 4 };   // engine species salinity tolerance (dS/m)
  const SCH = {
    en: {
      title: 'Irrigation & Weather Schedule', sub: (src, d) => `Daily plan for the next 16 days from the live forecast (${src}), then a monthly plan to one year from climate normals. Approved ${d}. Water volumes are the engine-verified irrigation ranges; timing and postponement follow the field rules listed at the bottom.`,
      srcZone: 'Open-Meteo, zone coordinates', srcSector: 'Open-Meteo, sector centre',
      band1: 'Next 16 days: live forecast', band2: 'Rest of the year: monthly plan from climate normals (NASA POWER)',
      h1: ['Date', 'Day', 'Max temp (C)', 'Max wind (km/h)', 'Gust (km/h)', 'Humidity', 'ET0 (mm/day)', 'Rain (mm)', 'Rain chance', 'Irrigation', 'Recommended time', 'L per seedling (this pulse)', 'Total water (m3)'],
      h2: ['Month', '', 'Highest temp, climate (C)', 'Mean wind (km/h)', '', 'Humidity', '', 'Rain (mm/month)', '', 'Irrigation pattern', 'Recommended time', 'L per seedling per day', 'Total water (m3/day)'],
      sp: s => `${s} (m3)`, spM: s => `${s} (m3/day)`, notes: 'Operational notes',
      yes: 'Irrigate (pulse)', between: 'No irrigation (between pulses)', post: 'Postponed', skipRain: 'Skipped: rain', pre: 'Before planting', noReg: 'No regular irrigation',
      t40: 'Dawn 04:30-06:00', t32: 'Dawn 05:00-06:30', tCool: 'Morning 06:00-08:00', tSummer: 'Dawn 04:30-06:00 only',
      estab: 'Establishment irrigation (year 1)', maint: 'Maintenance irrigation', pulse: d => `pulse covers ${d} days of water`,
      postRain: (r, pr) => `rain expected (${r} mm${pr != null ? `, ${pr}% chance` : ''}): pulse moved to the next dry day`, postGust: g => `gust ${g} km/h: pulse moved after the storm; check fences`,
      skipRainNote: r => `${r} mm of rain replaces this pulse`, preNote: d => d ? `planting window starts ${d}` : 'not planted yet', noRegNote: 'relies on rain and deep moisture; emergency pulse only in long droughts',
      hot: 'high heat or evaporation: irrigate at dawn only', windy: 'windy afternoon: finish before the wind picks up',
      mNote: (ph, sk) => `${ph}${sk ? '; skip a pulse after 10 mm of rain' : ''}`, summer: 'hottest months: dawn only, check drippers weekly',
      rules: 'Field rules (declared, not learned by the engine): irrigate at dawn 04:30-06:00 when the maximum is 40 C or more, 05:00-06:30 from 32 C, otherwise 06:00-08:00; rain of 10 mm or more replaces a pulse; 5 mm or a 70% chance postpones it to the next dry day; gusts of 45 km/h or more postpone it until after the storm. A postponed pulse carries its missed days of water.',
      none: 'No live forecast was available when the plan was approved, so only the monthly plan is shown.',
      eTitle: 'Emergency & Disaster Response Plan', eSub: 'Field response matrix for the four crisis types the engine stress-tests in this zone (sand storm, heat wave, flash rain, water outage). Status uses the live 16-day forecast and the plan data.',
      eHead: ['Hazard', 'Early-warning indicator', 'Immediate preventive actions', 'Response during and after the event', 'Materials and equipment', 'Status for this zone (next 16 days)'],
      eNote: 'Thresholds and actions are field guidance for the operations team; the 30% rationing level matches the engine\'s water-outage crisis. Salt tolerance values are the engine species parameters.',
      hz: [
        ['Sand storm and strong wind', 'Forecast gusts above 45 km/h, or above the zone\'s 90th-percentile gust (P); dust warning from the National Centre of Meteorology',
          '- Inspect and re-tension palm-frond fences on the windward rows\n- Apply bio soil-stabiliser spray on exposed sand between plots\n- Reinforce stakes and ties of young seedlings\n- Pause planting and postpone irrigation pulses on storm days',
          '- During: keep crews off the dunes; no irrigation\n- Within 24 hours after: clear accumulated sand from the crowns of small seedlings\n- Repair or replace damaged fence panels\n- Record buried or lost seedlings for replanting',
          'Spare palm-frond panels and posts, binding wire, bio-stabiliser and sprayer, shovels and hand brushes, goggles and dust masks'],
        ['Heat wave and severe drought', 'Maximum temperature 45 C or more, or ET0 of 8 mm/day or more, for two or more days',
          '- Move all irrigation to night or dawn (04:30-06:00)\n- Raise the pulse dose by 25% for year-1 seedlings\n- Lay 5-8 cm of organic mulch around the root zone\n- Check drippers and pipes for leaks and clogging',
          '- During: inspect wilting every morning; give an extra dawn pulse to stressed plots\n- After: return to the normal dose over 3 days\n- Replace dead seedlings in the next planting window',
          'Organic mulch (palm fronds or wood chips), spare drippers and fittings, portable water tank, shade net for nursery stock'],
        ['Heavy rain, flash flood and ponding', 'Forecast rain of 20 mm/day or more, or 30 mm within 3 days; standing water around plots',
          '- Open shallow surface drainage channels away from the planting pits\n- Switch the automatic irrigation system off completely\n- Secure loose fence panels and stockpiled materials',
          '- During: keep the system off; avoid driving on wet sand\n- After: drain ponding within 24 hours to prevent root rot and soil suffocation\n- Resume irrigation only after the topsoil dries (normally 3-5 days)',
          'Shovels and trenching tools, portable pump, sandbags, system shut-off keys'],
        ['High salinity or water-supply outage', 'Groundwater or supply salinity rising above the tolerance of the planted species, pump or line failure, or supply cut',
          '- Switch to the preventive rationing schedule: 30% of the normal volume\n- Give priority to year-1 seedlings and the most salt-tolerant species in the plan\n- Bring tanker water for the windward rows if the outage lasts more than 3 days',
          '- During: dawn pulses only, no leaching\n- When fresh water returns: one leaching pulse to wash salts below the root zone, then the normal schedule\n- Test supply salinity before resuming',
          'Portable EC meter, water tanker contract, spare pump and fittings, rationing log sheet']
      ],
      stStorm: (d, P, M) => d.length ? `Warning: ${d.map(x => `${x.date} gust ${x.g} km/h`).join('; ')} (zone 90th-percentile gust ${P} km/h)` : `No gust of 45 km/h or more forecast (highest ${M} km/h)`,
      stHeat: (t, e) => t >= 45 || e >= 8 ? `Warning: maximum ${t} C, ET0 ${e} mm/day` : `No trigger: highest maximum ${t} C, highest ET0 ${e} mm/day`,
      stRain: (r, s3) => r >= 20 || s3 >= 30 ? `Warning: up to ${r} mm/day forecast` : `No trigger: highest daily rain ${r} mm, highest 3-day total ${s3} mm`,
      stSalt: (ec, list, top) => `Mean groundwater salinity ${ec} dS/m. Species tolerance in this plan: ${list}. Prioritise: ${top}.`,
      noFc: 'no live forecast available'
    },
    ar: {
      title: 'جدول الري والطقس', sub: (src, d) => `خطة يومية للأيام الـ16 القادمة من التوقعات الحية (${src})، ثم خطة شهرية حتى سنة من المعدلات المناخية. اعتُمدت ${d}. كميات المياه هي نطاقات الري الموثقة بالمحرك؛ التوقيت والتأجيل حسب القواعد الميدانية المذكورة في الأسفل.`,
      srcZone: 'Open-Meteo، إحداثيات المنطقة', srcSector: 'Open-Meteo، مركز القطاع',
      band1: 'الأيام الـ16 القادمة: توقعات حية', band2: 'بقية السنة: خطة شهرية من المعدلات المناخية (NASA POWER)',
      h1: ['التاريخ', 'اليوم', 'الحرارة العظمى (°م)', 'أقصى رياح (كم/س)', 'الهبّات (كم/س)', 'الرطوبة', 'التبخر ET0 (مم/يوم)', 'المطر (مم)', 'احتمال المطر', 'الري', 'التوقيت الموصى به', 'لتر لكل شتلة (هذه النبضة)', 'إجمالي الماء (م³)'],
      h2: ['الشهر', '', 'أعلى حرارة مناخيًا (°م)', 'متوسط الرياح (كم/س)', '', 'الرطوبة', '', 'المطر (مم/شهر)', '', 'نمط الري', 'التوقيت الموصى به', 'لتر لكل شتلة يوميًا', 'إجمالي الماء (م³/يوم)'],
      sp: s => `${s} (م³)`, spM: s => `${s} (م³/يوم)`, notes: 'ملاحظات تشغيلية',
      yes: 'ري (نبضة)', between: 'بلا ري (بين النبضات)', post: 'مؤجل', skipRain: 'أُلغي: مطر', pre: 'قبل الزراعة', noReg: 'بلا ري منتظم',
      t40: 'الفجر 04:30-06:00', t32: 'الفجر 05:00-06:30', tCool: 'الصباح 06:00-08:00', tSummer: 'الفجر 04:30-06:00 فقط',
      estab: 'ري تأسيسي (السنة الأولى)', maint: 'ري صيانة', pulse: d => `النبضة تغطي ماء ${d} أيام`,
      postRain: (r, pr) => `مطر متوقع (${r} مم${pr != null ? `، احتمال ${pr}٪` : ''}): تُنقل النبضة لأول يوم جاف`, postGust: g => `هبّات ${g} كم/س: تُنقل النبضة لما بعد العاصفة مع فحص المصدات`,
      skipRainNote: r => `مطر ${r} مم يغني عن هذه النبضة`, preNote: d => d ? `نافذة الزراعة تبدأ ${d}` : 'لم تُزرع بعد', noRegNote: 'يعتمد على المطر والرطوبة العميقة؛ نبضة طارئة فقط في الجفاف الطويل',
      hot: 'حرارة أو تبخر مرتفع: الري فجرًا فقط', windy: 'رياح بعد الظهر: أنهِ الري قبل اشتداد الريح',
      mNote: (ph, sk) => `${ph}${sk ? '؛ تُلغى النبضة بعد مطر 10 مم' : ''}`, summer: 'أشد الأشهر حرارة: الري فجرًا فقط وفحص النقّاطات أسبوعيًا',
      rules: 'قواعد ميدانية (معلنة، لم يتعلمها المحرك): الري فجرًا 04:30-06:00 عندما تبلغ العظمى 40°م أو أكثر، و05:00-06:30 من 32°م، وإلا 06:00-08:00؛ مطر 10 مم أو أكثر يغني عن النبضة؛ 5 مم أو احتمال 70٪ يؤجلها لأول يوم جاف؛ هبّات 45 كم/س أو أكثر تؤجلها لما بعد العاصفة. النبضة المؤجلة تحمل ماء الأيام الفائتة.',
      none: 'لم تتوفر توقعات حية عند اعتماد الخطة، لذلك تظهر الخطة الشهرية فقط.',
      eTitle: 'خطط الطوارئ', eSub: 'مصفوفة استجابة ميدانية لأنواع الأزمات الأربعة التي يختبرها المحرك في هذه المنطقة (عاصفة رملية، موجة حر، مطر مفاجئ، انقطاع المياه). الحالة مبنية على توقعات 16 يومًا الحية وبيانات الخطة.',
      eHead: ['الخطر', 'مؤشر الإنذار المبكر', 'الإجراءات الوقائية الفورية', 'الاستجابة أثناء الحدث وبعده', 'المواد والمعدات', 'الحالة في هذه المنطقة (16 يومًا)'],
      eNote: 'العتبات والإجراءات إرشادات ميدانية لفريق التشغيل؛ مستوى التقنين 30٪ يطابق أزمة انقطاع المياه في المحرك. قيم تحمل الملوحة هي معاملات الأنواع في المحرك.',
      hz: [
        ['العواصف الرملية والرياح الشديدة', 'هبّات متوقعة فوق 45 كم/س أو فوق هبّة النسبة المئوية 90 للمنطقة؛ تحذير الغبار من المركز الوطني للأرصاد',
          '- فحص مصدات سعف النخيل في الصفوف المواجهة للريح وإعادة شدها\n- رش مثبت التربة الحيوي على الرمل المكشوف بين القطع\n- تقوية دعامات وأربطة الشتلات الصغيرة\n- إيقاف الزراعة وتأجيل نبضات الري في أيام العاصفة',
          '- أثناء العاصفة: إبعاد الفرق عن الكثبان وعدم الري\n- خلال 24 ساعة بعدها: إزالة الرمل المتراكم عن قمم الشتلات الصغيرة\n- إصلاح ألواح المصدات التالفة أو استبدالها\n- تسجيل الشتلات المدفونة أو المفقودة لإعادة زراعتها',
          'ألواح سعف وأوتاد احتياطية، سلك ربط، مثبت حيوي ورشاش، مجارف وفرش يدوية، نظارات وكمامات غبار'],
        ['موجات الحر والجفاف الشديد', 'حرارة عظمى 45°م أو أكثر، أو تبخر ET0 بمقدار 8 مم/يوم أو أكثر، ليومين أو أكثر',
          '- نقل كل الري إلى الليل أو الفجر (04:30-06:00)\n- رفع جرعة النبضة 25٪ لشتلات السنة الأولى\n- فرش 5-8 سم من التغطية العضوية حول منطقة الجذور\n- فحص النقّاطات والأنابيب من التسرب والانسداد',
          '- أثناء الموجة: فحص الذبول كل صباح ونبضة فجر إضافية للقطع المجهدة\n- بعدها: العودة للجرعة العادية خلال 3 أيام\n- استبدال الشتلات الميتة في نافذة الزراعة التالية',
          'تغطية عضوية (سعف أو نشارة خشب)، نقّاطات وقطع احتياطية، خزان ماء متنقل، شبك تظليل للشتلات الاحتياطية'],
        ['الأمطار الغزيرة والسيول المفاجئة وتجمع المياه', 'مطر متوقع 20 مم/يوم أو أكثر، أو 30 مم خلال 3 أيام؛ تجمع مياه حول القطع',
          '- فتح قنوات تصريف سطحية ضحلة بعيدًا عن حفر الزراعة\n- إيقاف نظام الري الآلي بالكامل\n- تثبيت ألواح المصدات السائبة والمواد المخزنة',
          '- أثناء المطر: إبقاء النظام متوقفًا وتجنب القيادة على الرمل المبتل\n- بعده: تصريف المياه المتجمعة خلال 24 ساعة لمنع تعفن الجذور واختناق التربة\n- استئناف الري بعد جفاف السطح فقط (عادة 3-5 أيام)',
          'مجارف وأدوات حفر، مضخة متنقلة، أكياس رمل، مفاتيح إيقاف النظام'],
        ['ارتفاع الملوحة أو انقطاع إمدادات المياه', 'ارتفاع ملوحة الماء الجوفي أو الإمداد فوق تحمل الأنواع المزروعة، عطل المضخة أو الخط، أو انقطاع الإمداد',
          '- التحول إلى جدول التقنين الوقائي: 30٪ من الكمية العادية\n- الأولوية لشتلات السنة الأولى ولأكثر الأنواع تحملًا للملوحة في الخطة\n- جلب ماء بالصهاريج للصفوف المواجهة للريح إذا تجاوز الانقطاع 3 أيام',
          '- أثناء الانقطاع: نبضات فجر فقط وبلا غسيل\n- عند عودة الماء العذب: نبضة غسيل واحدة لدفع الأملاح تحت منطقة الجذور ثم الجدول العادي\n- قياس ملوحة الإمداد قبل الاستئناف',
          'جهاز قياس EC محمول، عقد صهاريج مياه، مضخة وقطع احتياطية، سجل التقنين']
      ],
      stStorm: (d, P, M) => d.length ? `تحذير: ${d.map(x => `${x.date} هبّة ${x.g} كم/س`).join('؛ ')} (هبّة النسبة المئوية 90 للمنطقة ${P} كم/س)` : `لا هبّات 45 كم/س أو أكثر متوقعة (الأعلى ${M} كم/س)`,
      stHeat: (t, e) => t >= 45 || e >= 8 ? `تحذير: عظمى ${t}°م وتبخر ${e} مم/يوم` : `لا إنذار: أعلى عظمى ${t}°م وأعلى تبخر ${e} مم/يوم`,
      stRain: (r, s3) => r >= 20 || s3 >= 30 ? `تحذير: حتى ${r} مم/يوم متوقعة` : `لا إنذار: أعلى مطر يومي ${r} مم وأعلى مجموع 3 أيام ${s3} مم`,
      stSalt: (ec, list, top) => `متوسط ملوحة الماء الجوفي ${ec} dS/m. تحمل الأنواع في هذه الخطة: ${list}. الأولوية: ${top}.`,
      noFc: 'لا توقعات حية متاحة'
    }
  };
  const AR = /[؀-ۿ]/;
  const n = (v, d) => v == null || v === '' || !Number.isFinite(+v) ? '' : d == null ? +v : +(+v).toFixed(d);
  const fr = v => v == null || v === '' || !Number.isFinite(+v) ? '' : +v / 100;   // percent value -> fraction for the 0.0% format

  window.rimthExportPlan = async function (p, opt) {
    opt = opt || {};
    const lang = opt.lang === 'ar' || (opt.lang == null && window.RLANG === 'ar') ? 'ar' : 'en', T = L[lang], rtl = lang === 'ar';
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
    const IR = (O.irrigation || []).filter(x => x.peak && x.peak.m3_day > 0), pm = IR.reduce((a, x) => a + x.peak.m3_day, 0), pn = IR.reduce((a, x) => a + (x.seedlings || 0), 0), pb = IR.slice().sort((a, b) => b.peak.m3_day - a.peak.m3_day)[0];   // plan peak: every row, dated by the largest one
    const pk = pb ? { from: pb.peak.from, to: pb.peak.to, m3_day: Math.round(pm * 100) / 100, l_per_seedling_day: pn ? Math.round(pm * 1e5 / pn) / 100 : pb.peak.l_per_seedling_day } : null, dr = ((p.study && p.study.metrics) || []).find(x => x[0] === 'خفض زحف الرمل'), LB = p.lab || null, best = LB && LB.top && LB.top[0];
    const gst = new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');   // Gulf Standard Time (UTC+4, no daylight saving)
    const approvedAt = lang === 'ar' ? `${gst} بتوقيت الإمارات` : `${gst} (UAE time)`;
    // summary rows: [key, value, format] with format txt | int | dec | pct | spct; one-element rows are section bands
    const sum = [
      [T.g.study], [T.k.title, opt.title ? t(opt.title) : t(p.title)], [T.k.zone, T.sector + (p.place && p.place.name_ar ? ' · ' + t(p.place.name_ar) : '')],
      [T.k.verdict, t(D.verdict_ar)], [T.k.receipt, p.receipt_id], [T.k.approved, approvedAt],
      [T.g.site], [T.k.area, n(ex.area_m2), 'int'], [T.k.gwd, mk.length ? Math.round(avg(m => m.gwd)) : '', 'int'], [T.k.ec, mk.length ? n(avg(m => m.gwec), 1) : '', 'dec'], [T.k.suit, fr(suit), 'pct'], [T.k.soil, T.soil + (pits ? T.pit(pits) : '')],
      [T.g.res], [T.k.surv, fr(ex.survival_pct), 'pct'], [T.k.p10, fr(ex.p10_survival_pct), 'pct'], [T.k.sand, fr(dr ? dr[1] : chosen.drift_red_pct), 'pct'], ...(RP.applies != null ? RP.applies : RP.threatened_length_m > 0) ? [[T.k.road, fr(RP.reduction_pct), 'pct']].concat(RP.target_pct != null ? [[T.k.roadT, fr(RP.target_pct), 'pct']] : [], RP.covered_length_m != null ? [[T.k.cvL(RP.plan_reach_m), n(RP.covered_length_m), 'int'], [T.k.exL, n(RP.exposed_length_m), 'int'], [T.k.cvLine, T.k.cvTxt(n(Math.round(RP.covered_length_m / 100) / 10, 1), n(Math.round(RP.exposed_length_m / 100) / 10, 1))]] : RP.exposed_length_m != null ? [[T.k.exL, n(RP.exposed_length_m), 'int']] : [], RP.target_pct != null ? [[T.k.roadS, RP.meets_target ? T.k.roadMet : T.k.roadBelow]] : []) : RP.status === 'out_of_reach' ? [[T.k.roadS, T.k.outReach(n(Math.round(RP.exposed_length_m / 100) / 10, 1), RP.plan_reach_m, RP.covered_length_m || 0, RP.min_covered_m)], [T.k.exL, n(RP.exposed_length_m), 'int']] : [[T.k.roadS, T.k.noRoad]],
      [T.g.build], [T.k.prep, GP.windbreak ? `${t(GP.label_ar)} — ${t(GP.windbreak.ar)}` : t(GP.chosen_ar)], [T.k.fence, n(fence), 'int'],   // the windbreak is the road-protection fence; plots themselves use the chosen preparation
      [T.k.seedl, n(p.totals && p.totals.seedlings), 'int'], [T.k.drawn, drawn, 'int'], [T.k.plots, n(p.totals && p.totals.plots), 'int'], [T.k.rows, n(p.totals && p.totals.rows), 'int'], ...(p.existing && p.existing.trees ? [[T.k.exTrees, n(p.existing.trees.count_approx), 'int'], [T.k.exSaved, n(p.existing.trees.seedlings_saved_approx), 'int'], [T.k.exNote, T.k.exNoteT]] : []), [T.k.cost, n(ex.cost_aed_5y), 'int'],
      [T.g.water], [T.k.water, n(p.totals && p.totals.water_m3_day), 'dec'], [T.k.peak, pk ? T.peakV(n(pk.l_per_seedling_day), pk.from, pk.to, n(pk.m3_day)) : ''], [T.k.first, ((O.irrigation || [])[0] || {}).first_planting || ''], [T.k.win, wins], [T.k.wx, wx]
    ].concat(best ? [[T.g.lab], [T.k.labBest, best.name], [T.k.labEff, fr(best.effectiveness_vs_standard_pct), 'spct']] : [],
      [[T.g.ver], [T.k.gen, A.gen != null ? String(A.gen) : ''], [T.k.device, A.device], [T.k.checksum, A.checksum]]);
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
    const roleOf = m => t((rows.find(r => r.row === m.row) || {}).role_ar || m.role);
    if (LY && LY.plots && LY.plots.length) for (const q of LY.plots) {
      const m = byId.get(q.id); if (!m || !q.d) continue; const kx = 111320 * Math.cos(m.lat * Math.PI / 180), k = q.d.length / 2, nt = note(m, q, k), ro = roleOf(m);
      for (let i = 0; i < k; i++) man.push([`${q.id}-${String(i + 1).padStart(3, '0')}`, m.row, t(m.ar), ro, +(m.lat + q.d[2 * i + 1] / U / 111320).toFixed(7), +(m.lon + q.d[2 * i] / U / kx).toFixed(7), n(q.pitch_m != null ? q.pitch_m : m.spacing), n(y1.get(m.row)), nt]);
    } else for (const m of mk) man.push([m.id, m.row, t(m.ar), roleOf(m), +m.lat.toFixed(7), +m.lon.toFixed(7), n(m.spacing), n(y1.get(m.row)), note(m, null, 1)]);

    // ---- workbook ----
    const tx = v => typeof v === 'string' && lang === 'en' && AR.test(v) && window.rimthTr ? window.rimthTr(v) : v;   // strict English: no Arabic letter may remain
    const ST = styles(rtl), C = (v, k, z, span) => { const o = Object.assign({}, PRE[k], z && PRE[k].zebra !== false ? { fill: 'zebra' } : {}); delete o.zebra; return { v, s: ST.id(o), span: span || 0, hd: k === 'hdr' }; };
    const FMT = { txt: 'txt', int: 'int', dec: 'dec', pct: 'pct', spct: 'spct' };
    // Summary
    const S1 = [[C(T.title, 'title'), C('', 'title')], [C('', 'accent'), C('', 'accent')], [C(T.sub(p.receipt_id, approvedAt), 'sub'), C('', 'sub')], [], [C(T.kv[0], 'hdr'), C(T.kv[1], 'hdr')]];
    const m1 = ['A1:B1', 'A2:B2', 'A3:B3']; let zi = 0;
    for (const r of sum) { if (r.length === 1) { m1.push(`A${S1.length + 1}:B${S1.length + 1}`); S1.push([C(r[0], 'band', 0, 2), C('', 'band')]); zi = 0; continue; }
      const f = FMT[r[2]] || 'txt', v = r[1] === '' || r[1] == null ? '—' : r[1];
      S1.push([C(r[0], 'key'), C(v, typeof v === 'number' ? f + 'S' : 'txt', zi++ % 2)]); }
    // Simulation lab
    const LT = T.lab, S2 = [], m2 = [], NC = 10, row10 = (c0, k) => { const r = [c0]; for (let j = 1; j < NC; j++) r.push(C('', k)); return r; };
    const full = (v, k, h) => { m2.push(`A${S2.length + 1}:${col(NC - 1)}${S2.length + 1}`); S2.push(row10(C(v, k, 0, NC), k)); };
    full(LT.title, 'title'); full('', 'accent');
    if (!LB) { full(LT.none, 'sub'); }
    else {
      const lv = LB.live || {}, dir = d => d == null ? '' : `${d}° (${LT.dirs[Math.round(((d % 360) + 360) % 360 / 45) % 8]})`;
      full(LT.sub(LB.tested, LB.scenarios_per_technique, lv.lat, lv.lon), 'sub'); S2.push([]);
      full(LT.wxBand, 'band');
      const kv = [[LT.w.coords, `${lv.lat}, ${lv.lon}`], [LT.w.wind, n(lv.wind_kmh_max), 'dec'], [LT.w.gust, n(lv.gust_kmh_max), 'dec'], [LT.w.dir, dir(lv.wind_dir_deg)], [LT.w.tmax, n(lv.tmax_c), 'dec'], [LT.w.rh, fr(lv.rh_pct), 'pct'],
        [LT.w.et0, n(lv.et0_mm), 'dec'], [LT.w.rain, n(lv.rain_mm), 'dec']].concat(lv.season ? [[LT.w.cwind, n(lv.season.ws_ms), 'dec'], [LT.w.cdir, dir(lv.season.wd_deg)]] : [],
        lv.soil ? [[LT.w.sand, fr(lv.soil.sand_pct), 'pct'], [LT.w.clay, fr(lv.soil.clay_pct), 'pct']] : [], [[LT.w.src, (lv.sources || []).map(s => `${s.name}: ${LT.st[s.status] || s.status}`).join(T.sep)]]);
      kv.forEach(([k, v, f], i) => { const r = S2.length + 1; m2.push(`A${r}:C${r}`, `D${r}:${col(NC - 1)}${r}`); const val = v === '' || v == null ? '—' : v;
        const row = [C(k, 'key', 0, 3), C('', 'key'), C('', 'key'), C(val, typeof val === 'number' ? (FMT[f] || 'txt') + 'S' : 'txt', i % 2, NC - 3)]; for (let j = 4; j < NC; j++) row.push(C('', 'txt', i % 2)); S2.push(row); });
      S2.push([]); full(LT.techBand, 'band'); S2.push(LT.head.map(h => C(h, 'hdr'))); const hdrRow = S2.length;
      const items = [];
      if (LB.verified_plan) items.push({ rank: '—', name: lang === 'ar' ? 'الخطة الموثقة الحالية' : 'Current verified plan', cat: LT.cat.ref, eff: LB.verified_plan.effectiveness_vs_standard_pct, surv: LB.verified_plan.survival_pct, stab: LB.verified_plan.stabilisation_pct, water: '', beats: '—', numbers: '', why: '' });
      (LB.top || []).forEach((x, i) => items.push({ rank: i + 1, name: x.name, cat: x.marginal ? LT.cat.topM : LT.cat.top, eff: x.effectiveness_vs_standard_pct, surv: x.survival_pct, stab: x.stabilisation_pct, water: x.water_m3, beats: x.beats_verified_plan ? LT.yes : LT.no, numbers: x.numbers, why: x.why }));
      if (LB.not_suitable) { const x = LB.not_suitable; items.push({ rank: '—', name: x.name, cat: LT.cat.worst, eff: x.effectiveness_vs_standard_pct, surv: x.survival_pct, stab: x.stabilisation_pct, water: x.water_m3, beats: LT.no, numbers: x.numbers, why: x.why, worst: true }); }
      items.forEach((x, i) => { const z = i % 2, e = fr(x.eff);
        S2.push([C(x.rank, typeof x.rank === 'number' ? 'intC' : 'ctr', z), C(x.name, 'txtB', z), C(x.cat, x.worst ? 'neg' : 'txt', z), C(e, e === '' ? 'ctr' : e > 0 ? 'spctPos' : e < 0 ? 'spctNeg' : 'spctC', z), C(fr(x.surv), 'pctC', z), C(fr(x.stab), 'pctC', z),
          C(x.water === '' ? '—' : x.water, x.water === '' ? 'ctr' : 'intC', z), C(x.beats, 'ctr', z), C(x.numbers, 'txt', z), C(x.why, 'txt', z)]); });
      S2.push([]); full(LB.fitness, 'sub');
      S2._hdr = hdrRow;
    }
    // Irrigation and GPS manifest, zebra striped
    const S3 = [T.irrH.map(h => C(h, 'hdr'))].concat(irr.map((r, i) => r.map((v, j) => C(v, j === 0 || j === 2 || j >= 5 ? 'txt' : j === 1 ? 'intC' : 'decC', i % 2))));
    const S4 = [T.manH.map(h => C(h, 'hdr'))].concat(man.map((r, i) => r.map((v, j) => C(v, j === 4 || j === 5 ? 'coord' : j === 1 ? 'intC' : j === 6 || j === 7 ? 'decC' : j === 8 ? 'txt' : 'txtN', i % 2))));
    // ---- Irrigation and weather schedule: next 16 days from the live forecast, then monthly to one year ----
    // Volumes: engine-verified irrigation ranges (litres per seedling per day by date and row). Timing and postponement: declared field rules.
    const K = SCH[lang], LV = (LB && LB.live) || {}, zoneWx = !!(LV.daily && LV.daily.length), WD = zoneWx ? LV.daily : (p.weather && p.weather.daily) || [];
    const spName = new Map(); for (const m of mk) if (m.sp && !spName.has(m.sp)) spName.set(m.sp, t(m.ar));
    const spRows = {}; for (const r of rows) for (const [k, v] of Object.entries(r.species_seedlings || {})) if (v > 0) (spRows[k] = spRows[k] || []).push([r.row, v]);
    const SPK = Object.keys(spRows), pw = new Map((O.planting_windows || []).map(w => [w.species, w])), IRR = new Map((O.irrigation || []).map(ir => [ir.row, ir]));
    const day0 = s => Date.parse(s + 'T00:00:00Z'), yearOf = (ir, iso) => ir && ir.first_planting ? Math.max(1, Math.floor((day0(iso) - day0(ir.first_planting)) / 864e5 / 365) + 1) : 1;
    const lpd = (row, iso) => { const ir = IRR.get(row); if (!ir) return 0; const rg = (ir.ranges || []).find(r => iso >= r.from && iso <= r.to); if (rg) return rg.l_per_seedling_day || 0;
      const pf = (ir.profile || []).find(q => q.year === yearOf(ir, iso)); return pf ? pf.l_per_seedling_day || 0 : 0; };
    const cad = (row, iso) => { const ir = IRR.get(row), pf = ir && (ir.profile || []).find(q => q.year === yearOf(ir, iso)); return pf && pf.cadence && pf.cadence.interval_days ? pf.cadence : null; };
    const started = (k, iso) => { const w = pw.get(k); return !w || (!w.deferred && iso >= w.start); };
    const spLday = (k, iso) => spRows[k].reduce((a, [r, q]) => a + q * lpd(r, iso), 0), spN = k => spRows[k].reduce((a, [, q]) => a + q, 0);
    const firstStart = SPK.map(k => pw.get(k)).filter(w => w && !w.deferred).map(w => w.start).sort()[0] || '';
    const today = gst.slice(0, 10), DAYS = WD.filter(w => w.date >= today).slice(0, 16);
    const NC5 = 14 + SPK.length, S5 = [], m5 = [], fill5 = (c0, k) => { const r = [c0]; for (let j = 1; j < NC5; j++) r.push(C('', k)); return r; };
    const full5 = (v, k) => { m5.push(`A${S5.length + 1}:${col(NC5 - 1)}${S5.length + 1}`); S5.push(fill5(C(v, k, 0, NC5), k)); };
    const dayName = iso => new Date(iso + 'T12:00:00Z').toLocaleDateString(lang === 'ar' ? 'ar-AE' : 'en-GB', { weekday: 'long', timeZone: 'UTC' });
    full5(K.title, 'title'); full5('', 'accent'); full5(K.sub(zoneWx ? K.srcZone : K.srcSector, approvedAt), 'sub'); S5.push([]);
    let h5 = 0;
    if (DAYS.length) {
      full5(K.band1, 'band'); S5.push(K.h1.concat(SPK.map(k => K.sp(spName.get(k) || k)), [K.notes]).map(h => C(h, 'hdr'))); h5 = S5.length;
      let last = null;
      DAYS.forEach((w, i) => {
        const z = i % 2, act = SPK.filter(k => started(k, w.date)), row0 = act.length ? spRows[act[0]][0][0] : null, cd = row0 != null ? cad(row0, w.date) : null;
        const rain = w.rain_mm || 0, prob = w.rain_prob_pct, gust = w.gust_kmh || 0, notes = []; let status, kd = 0;
        if (!act.length) { status = K.pre; notes.push(K.preNote(firstStart)); }
        else if (!cd) { status = K.noReg; notes.push(K.noRegNote); }
        else { const a = cd.interval_days[0]; if (last == null) last = day0(w.date) - a * 864e5; const since = Math.round((day0(w.date) - last) / 864e5);
          notes.push(yearOf(IRR.get(row0), w.date) === 1 ? K.estab : K.maint);
          if (since < a) status = K.between;
          else if (rain >= 10) { status = K.skipRain; notes.push(K.skipRainNote(n(rain, 1))); last = day0(w.date); }
          else if (rain >= 5 || (prob != null && prob >= 70)) { status = K.post; notes.push(K.postRain(n(rain, 1), prob)); }
          else if (gust >= 45) { status = K.post; notes.push(K.postGust(n(gust, 1))); }
          else { status = K.yes; kd = since; last = day0(w.date); notes.push(K.pulse(since)); } }
        if (kd && ((w.tmax || 0) >= 40 || (w.et0_mm || 0) >= 8)) notes.push(K.hot);
        if (kd && (w.wind_kmh || 0) >= 30) notes.push(K.windy);
        const litres = act.reduce((a, k) => a + spLday(k, w.date) * kd, 0), seed = act.reduce((a, k) => a + spN(k), 0);
        const timing = !kd ? '—' : (w.tmax || 0) >= 40 ? K.t40 : (w.tmax || 0) >= 32 ? K.t32 : K.tCool;
        S5.push([C(w.date, 'ctr', z), C(dayName(w.date), 'txtN', z), C(n(w.tmax, 1), 'decC', z), C(n(w.wind_kmh, 1), 'decC', z), C(n(gust, 1), gust >= 45 ? 'decNeg' : 'decC', z), C(fr(w.rh), 'pctC', z),
          C(n(w.et0_mm, 1), 'decC', z), C(n(rain, 1), 'decC', z), C(prob != null ? fr(prob) : '—', prob != null ? 'pctC' : 'ctr', z), C(status, kd ? 'txtB' : 'txt', z), C(timing, 'ctr', z),
          C(act.length ? +(seed ? litres / seed : 0).toFixed(2) : '—', act.length ? 'decC' : 'ctr', z), C(act.length ? +(litres / 1000).toFixed(2) : '—', act.length ? 'decC' : 'ctr', z)]
          .concat(SPK.map(k => C(act.includes(k) ? +(spLday(k, w.date) * kd / 1000).toFixed(2) : '—', act.includes(k) ? 'decC' : 'ctr', z)), [C(notes.join(T.sep), 'txt', z)]));
      });
    } else full5(K.none, 'sub');
    // monthly plan from the month after the forecast to one year after approval
    S5.push([]); full5(K.band2, 'band'); S5.push(K.h2.concat(SPK.map(k => K.spM(spName.get(k) || k)), [K.notes]).map(h => C(h, 'hdr'))); if (!h5) h5 = S5.length;
    const endD = new Date(day0(today) + 365 * 864e5), CL = LV.climate || [], MN = lang === 'ar' ? ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'] : ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const lastDay = DAYS.length ? DAYS[DAYS.length - 1].date : today; let md = new Date(Date.UTC(+lastDay.slice(0, 4), +lastDay.slice(5, 7), 1));
    for (let i = 0; md < endD && i < 13; i++, md = new Date(Date.UTC(md.getUTCFullYear(), md.getUTCMonth() + 1, 1))) {
      const z = i % 2, y = md.getUTCFullYear(), mo = md.getUTCMonth(), mid = `${y}-${String(mo + 1).padStart(2, '0')}-15`, dim = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate(), cl = CL[mo] || {};
      const act = SPK.filter(k => started(k, mid)), row0 = act.length ? spRows[act[0]][0][0] : null, cd = row0 != null ? cad(row0, mid) : null;
      const litres = act.reduce((a, k) => a + spLday(k, mid), 0), seed = act.reduce((a, k) => a + spN(k), 0), lps = seed ? litres / seed : 0;
      const pat = !act.length ? K.pre : cd ? T.every(cd.interval_days[0], cd.interval_days[1]) + (lps > 0 ? T.sep + T.pulse(+(lps * cd.interval_days[0]).toFixed(2), +(lps * cd.interval_days[1]).toFixed(2)) : '') : K.noReg;   // pulse size from the engine volume, so it matches the litres column
      const hot = cl.t2m_c != null && cl.t2m_c >= 30, timing = !act.length || (!cd && lps < 0.05) ? '—' : hot ? K.tSummer : cl.t2m_c != null && cl.t2m_c >= 24 ? K.t32 : K.tCool;
      const ph = !act.length ? K.preNote(firstStart) : yearOf(IRR.get(row0), mid) === 1 ? K.estab : cd ? K.maint : K.noRegNote;
      const notes = [K.mNote(ph, !!cd && cd.interval_days[0] >= 14)].concat(hot && act.length ? [K.summer] : []);
      S5.push([C(`${MN[mo]} ${y}`, 'txtB', z), C('', 'ctr', z), C(cl.tmax_c != null ? cl.tmax_c : '—', cl.tmax_c != null ? 'decC' : 'ctr', z), C(cl.ws_ms != null ? +(cl.ws_ms * 3.6).toFixed(1) : '—', cl.ws_ms != null ? 'decC' : 'ctr', z), C('', 'ctr', z),
        C(cl.rh_pct != null ? fr(cl.rh_pct) : '—', cl.rh_pct != null ? 'pctC' : 'ctr', z), C('', 'ctr', z), C(cl.rain_mm_day != null ? +(cl.rain_mm_day * dim).toFixed(1) : '—', cl.rain_mm_day != null ? 'decC' : 'ctr', z), C('', 'ctr', z),
        C(pat, 'txt', z), C(timing, 'ctr', z), C(act.length ? +lps.toFixed(3) : '—', act.length ? 'decC' : 'ctr', z), C(act.length ? +(litres / 1000).toFixed(2) : '—', act.length ? 'decC' : 'ctr', z)]
        .concat(SPK.map(k => C(act.includes(k) ? +(spLday(k, mid) / 1000).toFixed(2) : '—', act.includes(k) ? 'decC' : 'ctr', z)), [C(notes.join(T.sep), 'txt', z)]));
    }
    S5.push([]); full5(K.rules, 'sub');
    // ---- Emergency and disaster response plan ----
    const S6 = [], m6 = [], NC6 = 6, full6 = (v, k) => { m6.push(`A${S6.length + 1}:${col(NC6 - 1)}${S6.length + 1}`); const r = [C(v, k, 0, NC6)]; for (let j = 1; j < NC6; j++) r.push(C('', k)); S6.push(r); };
    full6(K.eTitle, 'title'); full6('', 'accent'); full6(K.eSub, 'sub'); S6.push([]); S6.push(K.eHead.map(h => C(h, 'hdr'))); const h6 = S6.length;
    const P90 = n(W.threshold_gust_kmh, 1), mx = f => DAYS.length ? Math.max(...DAYS.map(f)) : null, r1 = v => v == null ? '—' : Math.round(v * 10) / 10;
    const storms = DAYS.filter(w => (w.gust_kmh || 0) >= 45).map(w => ({ date: w.date, g: r1(w.gust_kmh) }));
    const s3 = DAYS.length ? Math.max(...DAYS.map((w, i) => DAYS.slice(i, i + 3).reduce((a, x) => a + (x.rain_mm || 0), 0))) : null;
    const ecMean = mk.length ? n(avg(m => m.gwec), 1) : '—', tol = SPK.slice().sort((a, b) => (SALT[b] || 0) - (SALT[a] || 0));
    const status = [
      DAYS.length ? K.stStorm(storms, P90 === '' ? '—' : P90, r1(mx(w => w.gust_kmh || 0))) : K.noFc,
      DAYS.length ? K.stHeat(r1(mx(w => w.tmax || 0)), r1(mx(w => w.et0_mm || 0))) : K.noFc,
      DAYS.length ? K.stRain(r1(mx(w => w.rain_mm || 0)), r1(s3)) : K.noFc,
      K.stSalt(ecMean, tol.map(k => `${spName.get(k) || k} ${SALT[k] != null ? SALT[k] : '?'} dS/m`).join(T.sep), tol.slice(0, 2).map(k => spName.get(k) || k).join(lang === 'ar' ? ' و' : ' and '))];
    K.hz.forEach((h, i) => { const z = i % 2, warn = /^(Warning|تحذير)/.test(status[i]); S6.push([C(h[0], 'txtB', z)].concat(h.slice(1).map(v => C(v, 'txt', z)), [C(status[i], warn ? 'neg' : 'txt', z)])); });
    S6.push([]); full6(K.eNote, 'sub');
    const sheets = [
      { name: T.sheets[0], rows: S1, merges: m1, freeze: 5, fit: { min: 14, max: [52, 80] }, print: 5, portrait: true, fixed: { 1: 32, 2: 5 } },
      { name: T.sheets[1], rows: S5, merges: m5, fit: { min: 8, max: [12, 12, 10, 10, 10, 10, 10, 9, 9, 20, 18, 13, 12].concat(SPK.map(() => 12), [58]), skipRows: h5 - 1 }, print: h5, fixed: { 1: 32, 2: 5 } },
      { name: T.sheets[2], rows: S6, merges: m6, fit: { min: 12, max: [22, 32, 50, 50, 34, 40], skipRows: h6 - 1 }, print: h6, fixed: { 1: 32, 2: 5 } },
      { name: T.sheets[3], rows: S2, merges: m2, fit: { min: 7, max: [8, 34, 20, 15, 13, 13, 15, 14, 42, 62], skipRows: S2._hdr ? S2._hdr - 1 : S2.length }, print: S2._hdr || 0, fixed: { 1: 32, 2: 5 } },
      { name: T.sheets[4], rows: S3, freeze: 1, fit: { min: 8, max: [10, 7, 26, 16, 14, 46, 36] }, print: 1 },
      { name: T.sheets[5], rows: S4, freeze: 1, filter: true, fit: { min: 8, max: [14, 8, 16, 30, 13, 13, 11, 14, 70] }, print: 1 }
    ];
    for (const s of sheets) layout(s, tx);
    const bytes = await xlsx(sheets, rtl, tx, ST, T.footer);
    const d = new Date(), pad = x => String(x).padStart(2, '0'), ts = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    const name = `Rimth_Execution_Plan_${T.file}_${ts}.xlsx`, blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; a.style.display = 'none'; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
    return { name, rows: man.length, bytes: blob.size, lab: !!LB };
  };

  // ---- cell presets: emerald header, desert-gold accent and section bands, thin borders, zebra rows ----
  const PRE = {
    title: { font: 'title', fill: 'emD', h: 'center', v: 'center', zebra: false }, accent: { fill: 'goldD', zebra: false },
    sub: { font: 'sub', h: 'center', v: 'center', wrap: 1, zebra: false }, hdr: { font: 'hdr', fill: 'em', h: 'center', v: 'center', wrap: 1, b: 1, zebra: false },
    band: { font: 'band', fill: 'gold', v: 'center', b: 1, zebra: false }, key: { font: 'key', fill: 'key', v: 'top', wrap: 1, b: 1, zebra: false },
    txt: { v: 'top', wrap: 1, b: 1 }, txtB: { font: 'key', v: 'top', wrap: 1, b: 1 }, txtN: { v: 'top', b: 1 }, ctr: { h: 'center', v: 'top', b: 1 }, neg: { font: 'neg', v: 'top', wrap: 1, b: 1 },
    intC: { fmt: 'int', h: 'center', v: 'top', b: 1 }, decNeg: { fmt: 'dec', font: 'neg', h: 'center', v: 'top', b: 1 }, decC: { fmt: 'dec', h: 'center', v: 'top', b: 1 }, pctC: { fmt: 'pct', h: 'center', v: 'top', b: 1 }, spctC: { fmt: 'spct', h: 'center', v: 'top', b: 1 },
    spctPos: { fmt: 'spct', font: 'pos', h: 'center', v: 'top', b: 1 }, spctNeg: { fmt: 'spct', font: 'neg', h: 'center', v: 'top', b: 1 }, coord: { fmt: 'coord', h: 'center', v: 'top', b: 1 },
    intS: { fmt: 'int', h: 'start', v: 'top', b: 1 }, decS: { fmt: 'dec', h: 'start', v: 'top', b: 1 }, pctS: { fmt: 'pct', h: 'start', v: 'top', b: 1 }, spctS: { fmt: 'spct', font: 'key', h: 'start', v: 'top', b: 1 }, txtS: { v: 'top', wrap: 1, b: 1 }
  };
  const FONT = { normal: '<font><sz val="11"/><color rgb="FF1E2A26"/><name val="Calibri"/></font>', hdr: '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>',
    title: '<font><b/><sz val="16"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>', band: '<font><b/><sz val="12"/><color rgb="FF0F3D33"/><name val="Calibri"/></font>',
    sub: '<font><i/><sz val="10"/><color rgb="FF5F6B66"/><name val="Calibri"/></font>', key: '<font><b/><sz val="11"/><color rgb="FF22302B"/><name val="Calibri"/></font>',
    pos: '<font><b/><sz val="11"/><color rgb="FF1B7F4B"/><name val="Calibri"/></font>', neg: '<font><b/><sz val="11"/><color rgb="FFB3261E"/><name val="Calibri"/></font>' };
  const FILL = { none: '<fill><patternFill patternType="none"/></fill>', gray125: '<fill><patternFill patternType="gray125"/></fill>', emD: 'FF0F5B4A', em: 'FF1F7A63', gold: 'FFF3E6BF', goldD: 'FFC9A227', key: 'FFF4F7F6', zebra: 'FFEEF6F2' };
  const NUMFMT = { int: [3, null], dec: [166, '#,##0.0##'], pct: [165, '0.0%'], spct: [167, '+0.0%;-0.0%;0.0%'], coord: [164, '0.0000000'] };
  function styles(rtl) {   // style registry: each distinct preset combination becomes one cellXfs entry
    const fonts = Object.keys(FONT), fills = Object.keys(FILL), xf = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'], seen = new Map();
    return {
      id(o) { const k = JSON.stringify(o); if (seen.has(k)) return seen.get(k);
        const fm = o.fmt ? NUMFMT[o.fmt][0] : 0, fo = fonts.indexOf(o.font || 'normal'), fi = o.fill ? fills.indexOf(o.fill) : 0, h = o.h === 'start' ? (rtl ? 'right' : 'left') : o.h;
        const al = `<alignment${h ? ` horizontal="${h}"` : ''}${o.v ? ` vertical="${o.v}"` : ''}${o.wrap ? ' wrapText="1"' : ''}${rtl ? ' readingOrder="2"' : ''}/>`;
        xf.push(`<xf numFmtId="${fm}" fontId="${fo}" fillId="${fi}" borderId="${o.b ? 1 : 0}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${al}</xf>`);
        seen.set(k, xf.length - 1); return xf.length - 1; },
      xml() { const nf = Object.values(NUMFMT).filter(x => x[1]);
        return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
          + `<numFmts count="${nf.length}">${nf.map(x => `<numFmt numFmtId="${x[0]}" formatCode="${X(x[1])}"/>`).join('')}</numFmts>`
          + `<fonts count="${fonts.length}">${fonts.map(k => FONT[k]).join('')}</fonts>`
          + `<fills count="${fills.length}">${fills.map(k => FILL[k].startsWith('<') ? FILL[k] : `<fill><patternFill patternType="solid"><fgColor rgb="${FILL[k]}"/><bgColor indexed="64"/></patternFill></fill>`).join('')}</fills>`
          + `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFC9D6D1"/></left><right style="thin"><color rgb="FFC9D6D1"/></right><top style="thin"><color rgb="FFC9D6D1"/></top><bottom style="thin"><color rgb="FFC9D6D1"/></bottom><diagonal/></border></borders>`
          + `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xf.length}">${xf.join('')}</cellXfs>`
          + `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`; }
    };
  }
  // ---- auto-fit: column widths from the longest value (capped per column, longer text wraps), row heights from wrapped line counts ----
  const shown = v => typeof v === 'number' ? (Math.abs(v) < 1 && v !== 0 ? (v * 100).toFixed(1) + '%' : v.toLocaleString('en', { maximumFractionDigits: 3 })) : String(v == null ? '' : v);
  function layout(sh, tx) {
    const F = sh.fit, nc = Math.max(...sh.rows.map(r => r.length), 1), w = new Array(nc).fill(F.min);
    sh.rows.forEach((r, i) => { if (F.skipRows != null && i < F.skipRows) return; r.forEach((c, j) => { if (c.span) return; const s = shown(tx(c.v));
      const len = c.hd ? Math.max(...s.split(/\s+/).map(x => x.length), Math.ceil(s.length / 2)) : Math.max(...s.split('\n').map(x => x.length)); w[j] = Math.max(w[j], len * 1.1 + 2); }); });
    sh.cols = w.map((x, j) => Math.round(Math.min(x, F.max[j] || 60) * 10) / 10);
    sh.heights = {};
    sh.rows.forEach((r, i) => { let lines = 1;
      r.forEach((c, j) => { if (c.v == null || c.v === '') return; const s = shown(tx(c.v)), cw = c.span ? sh.cols.slice(j, j + c.span).reduce((a, b) => a + b, 0) : sh.cols[j];
        const L = s.split('\n').reduce((a, x) => a + Math.max(1, Math.ceil(x.length * 1.08 / Math.max(4, cw - 1))), 0); lines = Math.max(lines, L); });
      if (r.some(c => c.hd)) lines = Math.max(lines, 2);
      if (lines > 1) sh.heights[i + 1] = Math.min(409, Math.round(lines * 15 + 3)); });
    for (const [k, h] of Object.entries(sh.fixed || {})) sh.heights[k] = h;
  }

  // ---- minimal XLSX (Office Open XML) writer: inline strings, generated style table, ZIP with deflate when the browser supports it ----
  const X = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  const col = i => { let s = ''; for (i++; i; i = (i - 1) / 26 | 0) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };
  function sheetXML(sh, rtl, tx, footer) {
    const out = [], nc = Math.max(...sh.rows.map(r => r.length), 1);
    sh.rows.forEach((r, i) => {
      const cells = r.map((c, j) => { const ref = col(j) + (i + 1), v = tx(c.v);
        if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}" s="${c.s}"><v>${v}</v></c>`;
        if (v == null || v === '') return `<c r="${ref}" s="${c.s}"/>`;
        return `<c r="${ref}" s="${c.s}" t="inlineStr"><is><t xml:space="preserve">${X(v)}</t></is></c>`; }).join('');
      const h = sh.heights && sh.heights[i + 1]; out.push(`<row r="${i + 1}"${h ? ` ht="${h}" customHeight="1"` : ''}>${cells}</row>`); });
    const fz = sh.freeze ? `<pane ySplit="${sh.freeze}" topLeftCell="A${sh.freeze + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${sh.freeze + 1}" sqref="A${sh.freeze + 1}"/>` : '';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`
      + `<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${col(nc - 1)}${Math.max(1, sh.rows.length)}"/>`
      + `<sheetViews><sheetView workbookViewId="0" showGridLines="0"${rtl ? ' rightToLeft="1"' : ''}>${fz}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>`
      + `<cols>${sh.cols.map((w, j) => `<col min="${j + 1}" max="${j + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
      + `<sheetData>${out.join('')}</sheetData>`
      + (sh.filter ? `<autoFilter ref="A1:${col(nc - 1)}${sh.rows.length}"/>` : '')
      + (sh.merges && sh.merges.length ? `<mergeCells count="${sh.merges.length}">${sh.merges.map(m => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '')
      + `<printOptions horizontalCentered="1"/><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.6" header="0.3" footer="0.3"/>`
      + `<pageSetup paperSize="9" orientation="${sh.portrait ? 'portrait' : 'landscape'}" fitToWidth="1" fitToHeight="0"/>`
      + `<headerFooter><oddFooter>${X('&C' + footer)}</oddFooter></headerFooter></worksheet>`;
  }
  async function xlsx(sheets, rtl, tx, ST, footer) {
    const ws = sheets.map(s => sheetXML(s, rtl, tx, footer)), dn = [];   // sheet XML first: it registers the styles it uses
    sheets.forEach((s, i) => { const q = `'${X(s.name).replace(/'/g, "''")}'`, nc = Math.max(...s.rows.map(r => r.length), 1);
      if (s.filter) dn.push(`<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${q}!$A$1:$${col(nc - 1)}$${s.rows.length}</definedName>`);
      if (s.print) dn.push(`<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${q}!$${s.print}:$${s.print}</definedName>`); });
    const files = [
      ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
      ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
      ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${X(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${dn.length ? `<definedNames>${dn.join('')}</definedNames>` : ''}</workbook>`],
      ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
      ['xl/styles.xml', ST.xml()]
    ].concat(ws.map((x, i) => [`xl/worksheets/sheet${i + 1}.xml`, x]));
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
