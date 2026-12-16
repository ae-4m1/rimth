'use strict';
// Self-evolving sandbox advisor (additive, advisory only).
// After a verified plan is delivered, this layer replays alternative planting techniques for the same zone in the
// sandbox engine (frozen NEAT champion + Liwa physics), under weather conditioned on live data for the zone's own
// coordinates. It never edits the receipt, the plan, the map or any stored data: its output is a separate advisory
// section attached to the chat answer.
const fs = require('fs'), path = require('path');

const CACHE_DIR = path.join(__dirname, 'data', 'live_cache');
try { fs.mkdirSync(CACHE_DIR, { recursive: true }); } catch (e) { }
const FETCH_MS = 4000;                       // hard timeout per external source
const TTL = { forecast2: 30 * 60e3, power2: 30 * 864e5, soil: 90 * 864e5 };
const MEM = new Map();

// ── Live environmental context (Open-Meteo forecast, NASA POWER climatology, ISRIC SoilGrids) ──
const keyOf = (src, lat, lon) => `${src}_${lat.toFixed(2)}_${lon.toFixed(2)}`;
function readDisk(k) { try { return JSON.parse(fs.readFileSync(path.join(CACHE_DIR, k + '.json'), 'utf8')); } catch (e) { return null; } }
function writeDisk(k, v) { try { const f = path.join(CACHE_DIR, k + '.json'); fs.writeFileSync(f + '.tmp', JSON.stringify(v)); fs.renameSync(f + '.tmp', f); } catch (e) { } }
async function cached(src, lat, lon, load) {
  const k = keyOf(src, lat, lon), now = Date.now(), m = MEM.get(k) || readDisk(k);
  if (m && now - m._t < TTL[src]) { MEM.set(k, m); return Object.assign({ cache: 'fresh' }, m); }
  try { const v = await load(); const o = Object.assign(v, { _t: now }); MEM.set(k, o); writeDisk(k, o); return Object.assign({ cache: 'live' }, o); }
  catch (e) { if (m) return Object.assign({ cache: 'stale', error: String(e.message || e).slice(0, 80) }, m); return { cache: 'unavailable', error: String(e.message || e).slice(0, 80) }; }
}
async function getJSON(url) { const r = await fetch(url, { signal: AbortSignal.timeout(FETCH_MS), headers: { 'User-Agent': 'rimth-sandbox/1.0' } }); if (!r.ok) throw new Error('http ' + r.status); return r.json(); }

const FC_VARS = 'temperature_2m_max,temperature_2m_min,relative_humidity_2m_mean,precipitation_sum,wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant,et0_fao_evapotranspiration,precipitation_probability_max';
const loadForecast = (lat, lon) => getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=${FC_VARS}&forecast_days=16&timezone=Asia%2FDubai`)
  .then(j => { const d = j.daily; if (!d || !d.time || d.time.length < 7) throw new Error('forecast empty'); return { daily: d, source: 'Open-Meteo forecast API' }; });
const loadPower = (lat, lon) => getJSON(`https://power.larc.nasa.gov/api/temporal/climatology/point?parameters=T2M,T2M_MAX,RH2M,WS10M,WD10M,PRECTOTCORR&community=AG&longitude=${lon}&latitude=${lat}&format=JSON`)
  .then(j => { const p = j.properties && j.properties.parameter; if (!p || !p.WS10M) throw new Error('power empty'); return { p, source: 'NASA POWER climatology (MERRA-2)' }; });
const loadSoil = (lat, lon) => getJSON(`https://rest.isric.org/soilgrids/v2.0/properties/query?lon=${lon}&lat=${lat}&property=sand&property=clay&property=soc&depth=0-5cm&value=mean`)
  .then(j => { const o = {}; for (const L of (j.properties && j.properties.layers) || []) { const v = L.depths && L.depths[0] && L.depths[0].values && L.depths[0].values.mean; if (v != null) o[L.name] = v / ((L.unit_measure && L.unit_measure.d_factor) || 1); }
    if (o.sand == null) throw new Error('soil empty'); return { soil: o, source: 'ISRIC SoilGrids 2.0 (0-5 cm)' }; });

const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const avg = a => { const v = a.filter(x => typeof x === 'number' && isFinite(x)); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
function circMean(deg) { let x = 0, y = 0, n = 0; for (const d of deg) if (typeof d === 'number') { x += Math.cos(d * Math.PI / 180); y += Math.sin(d * Math.PI / 180); n++; } return n ? (Math.atan2(y, x) * 180 / Math.PI + 360) % 360 : null; }

// All three sources in parallel; the call never takes longer than FETCH_MS plus local work, and always resolves.
async function liveContext(lat, lon) {
  const la = Math.round(lat * 100) / 100, lo = Math.round(lon * 100) / 100;
  const [F, P, S] = await Promise.all([cached('forecast2', la, lo, () => loadForecast(la, lo)), cached('power2', la, lo, () => loadPower(la, lo)), cached('soil', la, lo, () => loadSoil(la, lo))]);
  const ctx = { lat: la, lon: lo, sources: [] };
  if (F.daily) { const d = F.daily; ctx.fc = Object.assign({}, d);
    ctx.wind_kmh_max = r1(avg(d.wind_speed_10m_max)); ctx.gust_kmh_max = r1(Math.max(...d.wind_gusts_10m_max.filter(x => x != null))); ctx.wind_dir_deg = Math.round(circMean(d.wind_direction_10m_dominant));
    ctx.tmax_c = r1(avg(d.temperature_2m_max)); ctx.rh_pct = Math.round(avg(d.relative_humidity_2m_mean)); ctx.et0_mm = r1(avg(d.et0_fao_evapotranspiration)); ctx.rain_mm = r1(d.precipitation_sum.reduce((s, x) => s + (x || 0), 0));
    ctx.days = d.time.length; ctx.sources.push({ name: F.source, status: F.cache });
    const pr = d.precipitation_probability_max || [];
    ctx.daily = d.time.map((tm, i) => ({ date: tm, tmax: d.temperature_2m_max[i], tmin: d.temperature_2m_min[i], rh: d.relative_humidity_2m_mean[i], wind_kmh: d.wind_speed_10m_max[i], gust_kmh: d.wind_gusts_10m_max[i],
      dir_deg: d.wind_direction_10m_dominant[i], et0_mm: d.et0_fao_evapotranspiration[i], rain_mm: d.precipitation_sum[i], rain_prob_pct: pr[i] != null ? pr[i] : null })); }
  else ctx.sources.push({ name: 'Open-Meteo forecast API', status: 'unavailable' });
  if (P.p) { const m = MON[new Date(Date.now() + 4 * 3600e3).getUTCMonth()], p = P.p;
    ctx.season = { month: m, t2m_c: r1(p.T2M[m]), rh_pct: Math.round(p.RH2M[m]), ws_ms: r1(p.WS10M[m]), wd_deg: Math.round(p.WD10M[m]), ws_ms_annual: r1(p.WS10M.ANN), wd_deg_annual: Math.round(p.WD10M.ANN) };
    ctx.climate = MON.map((k, i) => ({ month: i + 1, t2m_c: r1(p.T2M[k]), tmax_c: p.T2M_MAX ? r1(p.T2M_MAX[k]) : null, rh_pct: Math.round(p.RH2M[k]), ws_ms: r1(p.WS10M[k]), wd_deg: Math.round(p.WD10M[k]), rain_mm_day: p.PRECTOTCORR ? r1(p.PRECTOTCORR[k]) : null }));
    ctx.sources.push({ name: P.source, status: P.cache }); }
  else ctx.sources.push({ name: 'NASA POWER climatology', status: 'unavailable' });
  if (S.soil) { ctx.soil = { sand_pct: Math.round(S.soil.sand), clay_pct: Math.round(S.soil.clay), soc_gkg: r1(S.soil.soc) }; ctx.sources.push({ name: S.source, status: S.cache }); }
  else ctx.sources.push({ name: 'ISRIC SoilGrids', status: 'unavailable' });
  return ctx;
}
const r1 = v => v == null || !isFinite(v) ? null : Math.round(v * 10) / 10;

function zoneCenter(zone) {
  if (!zone) return null;
  if (Array.isArray(zone.center)) return { lat: +zone.center[0], lon: +zone.center[1] };
  const P = zone.polygon || (zone.corridors && zone.corridors[0] && zone.corridors[0].line) || zone.line;
  if (Array.isArray(P) && P.length) return { lat: avg(P.map(p => +p[0])), lon: avg(P.map(p => +p[1])) };
  return null;
}

// ── Techniques tested for the zone (same species mix as the verified plan, so differences come from the technique) ──
function variants(base) {
  const B = Object.assign({}, base), sp = s => Math.round(s * 100) / 100, list = [
    { id: 'standard', cfg: Object.assign({}, B, { layout: 'rows', spacing: 1, amend: 'none', prep: 'direct' }) },
    { id: 'recommended', cfg: B },
    { id: 'denser', cfg: Object.assign({}, B, { spacing: sp((B.spacing || 1) * 0.8) }) },
    { id: 'sparser', cfg: Object.assign({}, B, { spacing: sp((B.spacing || 1) * 1.3) }) },
    { id: 'palm_fence', cfg: Object.assign({}, B, { prep: 'fence' }) },
    { id: 'fence_spray', cfg: Object.assign({}, B, { prep: 'hybrid' }) },
    { id: 'spray', cfg: Object.assign({}, B, { prep: 'spray' }) },
    { id: 'layout_alt', cfg: Object.assign({}, B, { layout: B.layout === 'rows' ? 'free' : 'rows' }) },
    { id: 'pulse3', cfg: B, pulse: 3 },
    { id: 'pulse7', cfg: B, pulse: 7 }];
  const seen = new Set(); return list.filter(v => { const k = JSON.stringify(v.cfg) + '|' + (v.pulse || 0); if (seen.has(k) && v.id !== 'recommended') return false; seen.add(k); return true; });
}

// Fitness, each criterion relative to the standard layout so no single unit dominates (standard = 1.00):
// 40% sand stabilisation + 40% five-year survival + 20% water efficiency (living seedlings per m3); each ratio capped at 2
function aggregate(runs) {
  const m = f => avg(runs.map(f)); const water = m(r => r.water), alive = m(r => r.alive);
  return { n: runs.length, surv: m(r => r.surv), stab: m(r => r.stab), drift: m(r => r.drift), dunes: m(r => r.dunes), water, alive, eff: water > 0 ? alive / water : null };
}
const ratio = (v, s) => v == null || s == null || s <= 0 ? 1 : Math.min(2, Math.max(0, v / s));
function score(a, std) { return 0.4 * ratio(a.stab, std.stab) + 0.4 * ratio(a.surv, std.surv) + 0.2 * ratio(a.eff, std.eff); }

// ── Explanations: built only from the simulated numbers and the live context (no free-text model, no invented figures) ──
const DIR_AR = ['الشمال', 'الشمال الشرقي', 'الشرق', 'الجنوب الشرقي', 'الجنوب', 'الجنوب الغربي', 'الغرب', 'الشمال الغربي'];
const DIR_EN = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
const dirOf = (deg, L) => deg == null ? null : (L === 'ar' ? DIR_AR : DIR_EN)[Math.round(((deg % 360) + 360) % 360 / 45) % 8];
const NAME = {
  standard: ['التوزيع القياسي (صفوف، تباعد قياسي، بلا مصدات)', 'Standard layout (rows, standard spacing, no windbreaks)'],
  recommended: ['الخطة الموثقة الحالية', 'Current verified plan'],
  denser: ['كثافة أعلى (تباعد ×0.8)', 'Higher density (spacing x0.8)'],
  sparser: ['كثافة أقل (تباعد ×1.3)', 'Lower density (spacing x1.3)'],
  palm_fence: ['مصدات سعف النخيل على كل القطع', 'Palm-frond windbreak fences on every plot'],
  fence_spray: ['مصدات سعف مع رش مثبت تربة حيوي', 'Palm-frond fences plus bio soil-stabiliser spray'],
  spray: ['رش مثبت تربة حيوي بدون مصدات', 'Bio soil-stabiliser spray without fences'],
  layout_alt: { rows: ['صفوف بأدوار (رواد أعلى الريح، أشجار في الوسط)', 'Role rows (pioneers upwind, trees in the core)'], free: ['توزيع حر تقرره الشبكة لكل قطعة', 'Free layout chosen per plot by the network'] },
  pulse3: ['ري نبضي كل 3 أيام (نفس الكمية الأسبوعية)', 'Pulse irrigation every 3 days (same weekly volume)'],
  pulse7: ['ري نبضي أسبوعي عميق (نفس الكمية الأسبوعية)', 'Weekly deep pulse irrigation (same weekly volume)'] };
const nameOf = (v, L) => { const i = L === 'ar' ? 0 : 1, n = NAME[v.id]; return v.id === 'layout_alt' ? n[v.cfg.layout][i] : n[i]; };
const pt = x => (x >= 0 ? '+' : '') + (Math.round(x * 1000) / 10).toFixed(1);
const pc = x => (x >= 0 ? '+' : '') + Math.round(x) + '%';

// One context line for the whole section (live data for these coordinates)
function contextLine(ctx, rc, L) {
  const ar = L === 'ar', wd = dirOf(ctx.wind_dir_deg, L), eng = rc.wind_dir_deg != null ? dirOf((rc.wind_dir_deg + 180) % 360, L) : null, parts = [];
  if (ctx.wind_kmh_max != null) parts.push(ar ? `رياح الأيام الـ${ctx.days} القادمة: متوسط السرعة القصوى ${ctx.wind_kmh_max} كم/س وهبّات حتى ${ctx.gust_kmh_max} كم/س${wd ? ` من جهة ${wd}` : ''}` : `next ${ctx.days} days: mean daily maximum wind ${ctx.wind_kmh_max} km/h, gusts up to ${ctx.gust_kmh_max} km/h${wd ? ` from the ${wd}` : ''}`);
  else parts.push(ar ? 'الرياح الحية غير متاحة الآن، فاستُخدم سجل الطقس المحلي في المحرك' : 'live wind unavailable, so the engine\'s local weather record was used');
  if (eng) parts.push(ar ? `الرمل في سجل المحرك يأتي غالبًا من جهة ${eng} (مؤشر الانجراف Fryberger)` : `in the engine's record sand mostly arrives from the ${eng} (Fryberger drift index)`);
  if (ctx.et0_mm != null) parts.push(ar ? `التبخر المرجعي ${ctx.et0_mm} مم/يوم والرطوبة ${ctx.rh_pct}٪ والحرارة القصوى ${ctx.tmax_c}°م` : `reference evapotranspiration ${ctx.et0_mm} mm/day, humidity ${ctx.rh_pct}%, max temperature ${ctx.tmax_c} C`);
  if (ctx.season) parts.push(ar ? `معدل ${ctx.season.month} المناخي: رياح ${ctx.season.ws_ms} م/ث من جهة ${dirOf(ctx.season.wd_deg, L)}` : `${ctx.season.month} climate normal: wind ${ctx.season.ws_ms} m/s from the ${dirOf(ctx.season.wd_deg, L)}`);
  if (ctx.soil) parts.push(ar ? `تقدير التربة السطحية ${ctx.soil.sand_pct}٪ رمل و${ctx.soil.clay_pct}٪ طين` : `estimated topsoil ${ctx.soil.sand_pct}% sand and ${ctx.soil.clay_pct}% clay`);
  return (ar ? 'البيانات الحية للمنطقة: ' : 'Live data for this zone: ') + parts.join(ar ? '؛ ' : '; ') + '.';
}

// Per-technique explanation: mechanism + what the simulation showed (good = higher fitness than the standard layout)
function explain(v, a, std, rel, L) {
  const good = rel > 1e-9;
  const ar = L === 'ar', dS = a.stab - std.stab, dV = a.surv - std.surv, dW = std.water > 0 ? 100 * (a.water / std.water - 1) : 0;
  const nums = ar ? `تثبيت الرمل ${pt(dS)} نقطة، البقاء ${pt(dV)} نقطة، الماء ${pc(dW)} مقارنة بالتوزيع القياسي.` : `Sand stabilisation ${pt(dS)} pts, survival ${pt(dV)} pts, water ${pc(dW)} versus the standard layout.`;
  const res = good ? (ar ? 'وهذا ما ظهر في المحاكاة لهذه المنطقة.' : 'This is what the simulation showed for this zone.') : rel < -0.05 ? (ar ? 'لكن المحاكاة لهذه المنطقة أظهرت أنه يخفض الأداء الكلي بوضوح.' : 'But the simulation for this zone shows it clearly lowers overall performance.') : (ar ? 'لكن المحاكاة لهذه المنطقة لم تُظهر مكسبًا كافيًا.' : 'But the simulation for this zone did not show enough gain.');
  const M = {
    palm_fence: ['المصدات تخفض سرعة الرياح عند سطح القطعة، فيقل الرمل المنقول ودفن الشتلات في اتجاه الهبوب السائد.', 'Fences slow the wind at the plot surface, so less sand moves and fewer seedlings are buried along the prevailing wind.'],
    fence_spray: ['المصدات تحجب الريح، والرش يثبت القشرة بين المصدات، فيعمل الاثنان معًا على مصدر الرمل ومساره.', 'Fences block the wind and the spray binds the crust between them, acting on both the sand source and its path.'],
    spray: ['الرش يثبت القشرة السطحية مؤقتًا دون أن يحجب الريح.', 'Spray binds the surface crust for a while without blocking the wind.'],
    denser: ['التباعد الأقرب يزيد الغطاء النباتي الذي يمسك الرمل، لكنه يرفع التنافس على الماء.', 'Closer spacing adds plant cover that holds sand, but increases competition for water.'],
    sparser: ['التباعد الأوسع يخفف التنافس على الماء، لكنه يترك سطحًا مكشوفًا أكثر للريح.', 'Wider spacing eases competition for water, but leaves more bare surface exposed to the wind.'],
    pulse3: ['نفس كمية الماء الأسبوعية على نبضات كل 3 أيام بدل التنقيط اليومي، فتبقى الطبقة السطحية رطبة بين النبضات.', 'The same weekly water in pulses every 3 days instead of daily drip, keeping the surface layer moist between pulses.'],
    pulse7: ['نفس كمية الماء الأسبوعية في نبضة واحدة كبيرة، فيصل الماء أعمق من طبقة التبخر.', 'The same weekly water in one large pulse, pushing it below the evaporation layer.'],
    layout_alt: v.cfg.layout === 'rows' ? ['الصفوف تضع الشجيرات الرائدة في مواجهة الريح وتحمي الأشجار خلفها.', 'Rows put pioneer shrubs against the wind and shelter the trees behind them.'] : ['التوزيع الحر يختار النوع حسب ظروف كل قطعة بدل أدوار ثابتة.', 'A free layout picks the species per plot instead of fixed roles.'] };
  return { nums, why: (M[v.id] ? M[v.id][ar ? 0 : 1] + ' ' : '') + res };
}

function report(res, ctx, rc, L, ms, partial) {
  const std = res.find(x => x.v.id === 'standard'), rec = res.find(x => x.v.id === 'recommended');
  if (!std) return null;
  for (const x of res) x.score = score(x.a, std.a);
  const s0 = std.score, cand = res.filter(x => x.v.id !== 'standard' && x.v.id !== 'recommended').sort((a, b) => b.score - a.score);
  const row = x => { const e = explain(x.v, x.a, std.a, x.score / s0 - 1, L); return { id: x.v.id, name: nameOf(x.v, L), effectiveness_vs_standard_pct: Math.round(1000 * (x.score / s0 - 1)) / 10,
    beats_verified_plan: rec ? x.score > rec.score + 1e-9 && Math.abs(x.score / rec.score - 1) >= 0.01 : null, marginal: Math.abs(x.score / s0 - 1) < 0.01, survival_pct: r1(100 * x.a.surv), stabilisation_pct: r1(100 * x.a.stab), water_m3: Math.round(x.a.water), numbers: e.nums, why: e.why }; };
  const top = cand.slice(0, 3).filter(x => x.score > s0 || cand.indexOf(x) < 2).map(row), worst = cand.length > 3 ? row(cand[cand.length - 1]) : null;
  return { version: 1, lang: L, advisory_only: true, partial: !!partial, runtime_ms: ms, scenarios_per_technique: std.a.n, horizon_years: 5, tested: res.length,
    fitness: L === 'ar' ? 'اللياقة = 40٪ تثبيت الرمل + 40٪ بقاء الشتلات 5 سنوات + 20٪ كفاءة الماء (شتلات حية لكل م³)، وكل معيار منسوب إلى التوزيع القياسي' : 'Fitness = 40% sand stabilisation + 40% five-year seedling survival + 20% water efficiency (living seedlings per m3), each relative to the standard layout',
    verified_plan: rec ? { effectiveness_vs_standard_pct: Math.round(1000 * (rec.score / s0 - 1)) / 10, survival_pct: r1(100 * rec.a.surv), stabilisation_pct: r1(100 * rec.a.stab) } : null,
    context: contextLine(ctx, rc, L), top, not_suitable: worst, live: { lat: ctx.lat, lon: ctx.lon, wind_kmh_max: ctx.wind_kmh_max ?? null, gust_kmh_max: ctx.gust_kmh_max ?? null, wind_dir_deg: ctx.wind_dir_deg ?? null, tmax_c: ctx.tmax_c ?? null, rh_pct: ctx.rh_pct ?? null, et0_mm: ctx.et0_mm ?? null, rain_mm: ctx.rain_mm ?? null, season: ctx.season || null, daily: ctx.daily || null, climate: ctx.climate || null, soil: ctx.soil || null, sources: ctx.sources },
    receipt_id: String(rc.checksum || '').slice(0, 16) };
}

// Runs the lab for one finished job. nn = engine call; idle() resolves when no user job is running or queued.
const LAB_BUDGET_MS = 25000, LAB_KS = [0, 1, 2, 3];
async function runLab({ rc, lang, nn, idle }) {
  const t0 = Date.now(), c = zoneCenter(rc.request && rc.request.zone), L = lang === 'ar' ? 'ar' : 'en';
  if (!c || !rc.winner || !rc.winner.config) return null;
  const ctx = await liveContext(c.lat, c.lon);
  const fc = ctx.fc ? Object.assign({}, ctx.fc) : null, zreq = { zone: rc.request.zone, terrain: null, n: null }, res = [];
  let partial = false;
  for (const v of variants(rc.winner.config)) {
    if (Date.now() - t0 > LAB_BUDGET_MS) { partial = true; break; }
    await idle();                                           // user jobs always go first
    const runs = await nn('lab', { zreq, cfg: v.cfg, fc, ks: LAB_KS, pulse: v.pulse || 0 }, 60000);
    res.push({ v, a: aggregate(runs) });
  }
  delete ctx.fc;
  return report(res, ctx, rc, L, Date.now() - t0, partial);
}

module.exports = { runLab, liveContext, zoneCenter, variants };
