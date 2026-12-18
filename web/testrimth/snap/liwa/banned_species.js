'use strict';
// [testrimth] Banned and invasive species guardrail. None of these may enter the species table, a simulation, a plan or a chat edit.
// species.js refuses to load if any of them is present; the server refuses chat requests and zone requests that name them.
// Reasons summarise widely published concerns about each plant in the UAE and the Gulf; they are guidance, not a legal citation.
const BANNED = [
  { key: 'ghwaif', ar: 'الغويف', sci: 'Prosopis juliflora', en: 'Mesquite',
    names: /غويف|مسكيت|ميسكيت|الغاف البحري|غاف بحري|prosopis juliflora|juliflora|mesquite/i,   // not "prosopis" alone: native ghaf is Prosopis cineraria
    reason_ar: 'نوع دخيل غازي: ينتشر بسرعة ويطرد النباتات المحلية، وتفرز أوراقه وجذوره مواد تثبط نمو ما حوله ومنها الغاف المحلي، وجذوره العميقة تستنزف المياه الجوفية، وحبوب لقاحه من مسببات الحساسية التنفسية.',
    reason_en: 'Invasive alien species: it spreads fast and displaces native plants, its leaves and roots release compounds that suppress nearby growth including native ghaf, its deep roots draw down groundwater, and its pollen is a known respiratory allergen.',
    alt: ['ghaf', 'samr'] },
  { key: 'damas', ar: 'الداماس', sci: 'Conocarpus spp.', en: 'Conocarpus (damas)',
    names: /داماس|دماس|كونوكارب|conocarpus|\bdamas\b/i,
    reason_ar: 'جذوره عدوانية وممتدة أفقيًا لمسافات طويلة، فتخترق شبكات الصرف الصحي وأنابيب المياه وتتلف أساسات المباني والطرق، ولذلك تقيّد جهات بلدية في المنطقة زراعته.',
    reason_en: 'Its aggressive, far-spreading roots break into sewers and water pipes and damage building and road foundations, which is why municipalities in the region restrict planting it.',
    alt: ['samr', 'ghaf', 'ghada'] },
  { key: 'dafla', ar: 'الدفلة', sci: 'Nerium oleander', en: 'Oleander',
    names: /دفل[ةهى]|الدفل|oleander|nerium/i,
    reason_ar: 'شديدة السمية للإنسان والحيوان بكل أجزائها (الأوراق والأزهار والعصارة)، ويكفي القليل منها لتسميم طفل أو جمل، فهي مستبعدة من الأماكن العامة والحدائق وجوانب الطرق في هذا النظام.',
    reason_en: 'Every part (leaves, flowers, sap) is highly toxic to people and animals, and a small amount can poison a child or a camel, so it is excluded from public spaces, parks and roadsides in this system.',
    alt: ['arta', 'ghada', 'samr'] },
  { key: 'parthenium', ar: 'البارثينيوم (عشبة الكونغرس)', sci: 'Parthenium hysterophorus', en: 'Parthenium (congress grass)',
    names: /بارث?ينيوم|بارثنيوم|بارتنيوم|عشب[ةه] الكونغرس|حشيش[ةه] الكونغرس|كونغرس|parthenium|congress grass|famine weed/i,
    reason_ar: 'عشبة غازية من أخطر الأعشاب عالميًا: تنتشر بسرعة وتنافس المحاصيل والنباتات البرية المحلية وتطردها، وتسبب حساسية جلدية وتنفسية للإنسان والماشية.',
    reason_en: 'One of the world\'s worst invasive weeds: it spreads fast, outcompetes crops and native wild plants, and causes skin and respiratory allergies in people and livestock.',
    alt: ['arta', 'ghada', 'rimth'] }
];
// matched by full scientific name; a genus-wide ban (written 'Genus spp.') applies only to Conocarpus. Never by genus alone for Prosopis:
// the native ghaf (Prosopis cineraria) shares the genus with the invasive mesquite (Prosopis juliflora)
const BANNED_KEYS = new Set(BANNED.map(b => b.key)), sciOf = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim(),
  BANNED_SCI = new Set(BANNED.filter(b => !/ spp\.$/.test(b.sci)).map(b => sciOf(b.sci))), BANNED_GENUS = new Set(BANNED.filter(b => / spp\.$/.test(b.sci)).map(b => sciOf(b.sci).split(' ')[0]));
// banned entries named in a text (Arabic, English or Emirati wording)
const bannedIn = text => BANNED.filter(b => b.names.test(String(text || '')));
// true when a species-table entry is banned, by key or by genus
const isBanned = S => !!S && (BANNED_KEYS.has(S.key) || BANNED_SCI.has(sciOf(S.sci).split(' ').slice(0, 2).join(' ')) || BANNED_GENUS.has(sciOf(S.sci).split(' ')[0]));
module.exports = { BANNED, BANNED_KEYS, bannedIn, isBanned };
