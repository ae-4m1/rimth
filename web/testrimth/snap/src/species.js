'use strict';
// Approved native plants. Values are approximate, based on literature on native plant cultivation in the UAE
// (Environment Agency - Abu Dhabi, Sharjah native plants guide) and calibrated inside the simulation; not field measurements.
const SPECIES = [
  { key: 'ghaf', ar: 'الغاف', sci: 'Prosopis cineraria', color: '#2e7d32',
    cost: 150, drought: 0.95, salTol: 9, heatTol: 51, rockTol: 0.55, floodTol: 0.55,
    maxCanopy: 80, growthYears: 12, kc: 0.45, coolEff: 1.00, estDays: 540, deepRoot: 1.0, rootRate: 3.0, rootMax: 30, mind: 'ghaf' },
  { key: 'samr', ar: 'السمر', sci: 'Vachellia tortilis', color: '#8d6e3f',
    cost: 110, drought: 0.95, salTol: 7, heatTol: 50.5, rockTol: 0.75, floodTol: 0.65,
    maxCanopy: 50, growthYears: 15, kc: 0.35, coolEff: 0.80, estDays: 540, deepRoot: 0.85, rootRate: 1.8, rootMax: 15, mind: 'samr' },
  { key: 'sidr', ar: 'السدر (البلدي المطعّم قليل الأشواك)', sci: 'Ziziphus spina-christi', color: '#558b2f',
    cost: 130, drought: 0.80, salTol: 7, heatTol: 49, rockTol: 0.50, floodTol: 0.75,
    maxCanopy: 60, growthYears: 10, kc: 0.55, coolEff: 1.00, estDays: 450, deepRoot: 0.70, rootRate: 1.4, rootMax: 12 },
  { key: 'arak', ar: 'الأراك', sci: 'Salvadora persica', color: '#00897b',
    cost: 70, drought: 0.85, salTol: 16, heatTol: 50, rockTol: 0.40, floodTol: 0.50,
    maxCanopy: 18, growthYears: 6, kc: 0.50, coolEff: 0.60, estDays: 365, deepRoot: 0.60, rootRate: 1.0, rootMax: 6 },
  { key: 'shoa', ar: 'الشوع (البان)', sci: 'Moringa peregrina', color: '#9e9d24',
    cost: 90, drought: 0.90, salTol: 5, heatTol: 49.5, rockTol: 0.90, floodTol: 0.40,
    maxCanopy: 14, growthYears: 8, kc: 0.35, coolEff: 0.60, estDays: 400, deepRoot: 0.60, rootRate: 1.2, rootMax: 8 },
  { key: 'nakhl', ar: 'النخيل', sci: 'Phoenix dactylifera', color: '#f9a825',
    cost: 260, drought: 0.55, salTol: 11, heatTol: 52, rockTol: 0.30, floodTol: 0.80,
    maxCanopy: 28, growthYears: 7, kc: 0.90, coolEff: 0.75, estDays: 365, deepRoot: 0.30, rootRate: 0.8, rootMax: 6, mind: 'palm' },
];
const BASE_N = SPECIES.length;
// Whitelist for the urban zone (roads, neighbourhoods, parks): safe, thornless and attractive
// Ghaf (smooth evergreen), Shu'/Ban (a thornless native mountain tree), grafted local Sidr, date palms (existing corridor rows)
const URBAN_CLS = new Set([1, 2, 7]);
const URBAN_OK = new Set(['ghaf', 'shoa', 'sidr', 'nakhl']);
const urbanAllowed = (S, cls) => !URBAN_CLS.has(cls) || URBAN_OK.has(S.key); // The six original species (they set the input shape of SiteNet/CareNet)

// ===== Candidate species the brain trials in the digital twin (estimates from general literature, not measurements) =====
// invasive: species that are invasive or banned from planting in the Gulf states; trialled in the simulation for knowledge but never approved
const CANDIDATES = [
  { key: 'salam', ar: 'السَّلَم', sci: 'Vachellia flava (Acacia ehrenbergiana)', origin: 'محلي', color: '#a1887f', cost: 90, drought: 0.95, salTol: 8, heatTol: 50.5, rockTol: 0.7, floodTol: 0.6, maxCanopy: 25, growthYears: 12, kc: 0.3, coolEff: 0.7, estDays: 500, deepRoot: 0.8, rootRate: 1.6, rootMax: 12 },
  { key: 'qurm', ar: 'القرم (المانجروف)', sci: 'Avicennia marina', origin: 'محلي ساحلي', color: '#26a69a', cost: 45, drought: 0.3, salTol: 40, heatTol: 50, rockTol: 0.1, floodTol: 1.0, maxCanopy: 30, growthYears: 10, kc: 0.8, coolEff: 0.9, estDays: 400, deepRoot: 0.9, rootRate: 0.8, rootMax: 3 },
  { key: 'athl', ar: 'الأثل', sci: 'Tamarix aphylla', origin: 'محلي', color: '#78909c', cost: 60, drought: 0.85, salTol: 20, heatTol: 50, rockTol: 0.5, floodTol: 0.8, maxCanopy: 40, growthYears: 6, kc: 0.6, coolEff: 0.8, estDays: 365, deepRoot: 0.9, rootRate: 2.0, rootMax: 15 },
  { key: 'teen', ar: 'التين البري', sci: 'Ficus salicifolia', origin: 'محلي (أودية الجبال)', color: '#689f38', cost: 120, drought: 0.8, salTol: 5, heatTol: 49, rockTol: 0.8, floodTol: 0.7, maxCanopy: 35, growthYears: 10, kc: 0.5, coolEff: 1.0, estDays: 450, deepRoot: 0.8, rootRate: 1.5, rootMax: 12 },
  { key: 'neem', ar: 'النيم', sci: 'Azadirachta indica', origin: 'مستورد متأقلم', color: '#43a047', cost: 90, drought: 0.8, salTol: 6, heatTol: 50, rockTol: 0.4, floodTol: 0.5, maxCanopy: 70, growthYears: 8, kc: 0.55, coolEff: 1.1, estDays: 400, deepRoot: 0.7, rootRate: 1.4, rootMax: 10 },
  { key: 'albizia', ar: 'الشريش (الألبيزيا)', sci: 'Albizia lebbeck', origin: 'مستورد', color: '#7cb342', cost: 100, drought: 0.75, salTol: 5, heatTol: 48, rockTol: 0.4, floodTol: 0.5, maxCanopy: 60, growthYears: 7, kc: 0.6, coolEff: 1.0, estDays: 400, deepRoot: 0.6, rootRate: 1.3, rootMax: 8 },
  { key: 'poinciana', ar: 'البونسيانا', sci: 'Delonix regia', origin: 'مستورد للزينة', color: '#e53935', cost: 180, drought: 0.5, salTol: 4, heatTol: 47, rockTol: 0.3, floodTol: 0.5, maxCanopy: 90, growthYears: 8, kc: 0.8, coolEff: 1.2, estDays: 450, deepRoot: 0.4, rootRate: 1.0, rootMax: 6 },
  { key: 'moringa_o', ar: 'المورينجا', sci: 'Moringa oleifera', origin: 'مستورد', color: '#c0ca33', cost: 40, drought: 0.8, salTol: 4, heatTol: 48, rockTol: 0.5, floodTol: 0.3, maxCanopy: 20, growthYears: 3, kc: 0.5, coolEff: 0.6, estDays: 300, deepRoot: 0.5, rootRate: 1.5, rootMax: 6 },
  { key: 'banyan', ar: 'التين البنغالي', sci: 'Ficus benghalensis', origin: 'مستورد', color: '#2e7d5b', cost: 200, drought: 0.4, salTol: 5, heatTol: 48, rockTol: 0.3, floodTol: 0.6, maxCanopy: 150, growthYears: 12, kc: 1.0, coolEff: 1.3, estDays: 500, deepRoot: 0.5, rootRate: 1.2, rootMax: 8 },
  { key: 'mesquite', ar: 'المسكيت الأمريكي', sci: 'Prosopis juliflora', origin: 'غازٍ', invasive: true, color: '#8d6e63', cost: 30, drought: 0.95, salTol: 15, heatTol: 51, rockTol: 0.6, floodTol: 0.7, maxCanopy: 60, growthYears: 4, kc: 0.4, coolEff: 0.9, estDays: 300, deepRoot: 1.0, rootRate: 3.5, rootMax: 35 },
  { key: 'conocarpus', ar: 'الدمس (الكونوكاربس)', sci: 'Conocarpus lancifolius', origin: 'ممنوع في عدة دول خليجية (جذوره تتلف البنية التحتية)', invasive: true, color: '#558b2f', cost: 35, drought: 0.85, salTol: 15, heatTol: 50, rockTol: 0.5, floodTol: 0.7, maxCanopy: 45, growthYears: 4, kc: 0.7, coolEff: 0.9, estDays: 300, deepRoot: 0.9, rootRate: 2.5, rootMax: 15 },
];
const BLOCK = /prosopis juliflora|mesquite|conocarpus|damas|oleander|nerium|parkinsonia|leucaena|calotropis|euphorbia/i; // Invasive or toxic (oleander, Euphorbia with irritant sap) or damaging to infrastructure

// Nearest original species (for the fixed-shape network inputs)
function protoIdx(S) {
  let best = 0, bd = 1e9;
  for (let i = 0; i < BASE_N; i++) { const B = SPECIES[i]; const d = Math.abs(B.drought - S.drought) * 3 + Math.abs(B.salTol - S.salTol) / 10 + Math.abs(B.kc - S.kc) * 2 + Math.abs(B.rockTol - S.rockTol) + Math.abs(B.maxCanopy - S.maxCanopy) / 60; if (d < bd) { bd = d; best = i; } }
  return best;
}
const proto = sp => sp < BASE_N ? sp : (SPECIES[sp] && SPECIES[sp].proto != null ? SPECIES[sp].proto : 0);
function addSpecies(S) {
  if (SPECIES.some(x => x.key === S.key)) return SPECIES.findIndex(x => x.key === S.key);
  const o = Object.assign({}, S, { proto: protoIdx(S), adopted: true });
  // Toxic/invasive/damaging species approved before the reject list: they stay in the record (existing trees) but replanting them is blocked
  if (BLOCK.test((S.sci || '') + ' ' + (S.key || '')) || S.invasive) o.banned = true;
  SPECIES.push(o); SP_INDEX[o.key] = SPECIES.length - 1;
  return SPECIES.length - 1;
}
const SP_INDEX = Object.fromEntries(SPECIES.map((s, i) => [s.key, i]));
// Previously approved species are loaded in every thread in the same order
const FILE = require('path').join(__dirname, '..', 'data', 'species.json');
try { const j = JSON.parse(require('fs').readFileSync(FILE, 'utf8')); for (const S of j.adopted || []) addSpecies(S); } catch { }
module.exports = { URBAN_CLS, URBAN_OK, urbanAllowed, SPECIES, SP_INDEX, BASE_N, CANDIDATES, BLOCK, addSpecies, proto, protoIdx, FILE };
