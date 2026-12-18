'use strict';
/**
 * Liwa (Al Dhafra) species pool: native plants for dune stabilization and the arid environment.
 * Values are estimates from general literature on native UAE plants (Environment Agency - Abu Dhabi, dune-stabilization guides),
 * calibrated inside the simulation; not field measurements.
 * salTol: salinity (dS/m) at which damage starts | heatTol: air temperature (C) at which seedling damage starts
 * burialTol: tolerance to sand burial (0-1: share of plant height it tolerates being buried) | binder: sand-binding capacity per m2 of canopy (0-1)
 * hMax: height at maturity (m) | labor: planting cost per plant (AED) excluding the seedling | cost: seedling price
 */
const SPECIES = [
  { key: 'ghaf', ar: 'الغاف', sci: 'Prosopis cineraria', color: '#2e7d32', form: 'tree',
    cost: 150, labor: 25, drought: 0.95, salTol: 10, heatTol: 51, burialTol: 0.35, binder: 0.55, hMax: 9,
    maxCanopy: 70, growthYears: 14, kc: 0.45, coolEff: 1.0, estDays: 600, deepRoot: 1.0, rootRate: 3.0, rootMax: 35, lifeYears: 80, mind: 'ghaf' },
  { key: 'samr', ar: 'السمر', sci: 'Vachellia tortilis', color: '#8d6e3f', form: 'tree',
    cost: 110, labor: 22, drought: 0.95, salTol: 7, heatTol: 50.5, burialTol: 0.3, binder: 0.45, hMax: 6,
    maxCanopy: 45, growthYears: 15, kc: 0.35, coolEff: 0.8, estDays: 540, deepRoot: 0.85, rootRate: 2.0, rootMax: 20, lifeYears: 50, mind: 'samr' },
  { key: 'rimth', ar: 'الرمث', sci: 'Haloxylon salicornicum', color: '#9ccc65', form: 'shrub',
    cost: 25, labor: 8, drought: 0.97, salTol: 18, heatTol: 52, burialTol: 0.6, binder: 0.8, hMax: 1.2,
    maxCanopy: 3, growthYears: 4, kc: 0.3, coolEff: 0.25, estDays: 300, deepRoot: 0.6, rootRate: 1.5, rootMax: 5, lifeYears: 25 },
  { key: 'thumam', ar: 'الثمام', sci: 'Panicum turgidum', color: '#d4c35a', form: 'grass',
    cost: 8, labor: 4, drought: 0.95, salTol: 9, heatTol: 52, burialTol: 0.9, binder: 1.0, hMax: 1.0,
    maxCanopy: 1.5, growthYears: 2, kc: 0.3, coolEff: 0.1, estDays: 150, deepRoot: 0.4, rootRate: 1.5, rootMax: 2.5, lifeYears: 12 },
  { key: 'arta', ar: 'الأرطى', sci: 'Calligonum comosum', color: '#c0794a', form: 'shrub',
    cost: 30, labor: 9, drought: 0.97, salTol: 6, heatTol: 52, burialTol: 0.95, binder: 0.9, hMax: 2.5,
    maxCanopy: 6, growthYears: 5, kc: 0.3, coolEff: 0.35, estDays: 330, deepRoot: 0.7, rootRate: 2.0, rootMax: 8, lifeYears: 30 },
  { key: 'nakhl', ar: 'النخيل', sci: 'Phoenix dactylifera', color: '#f9a825', form: 'palm',
    cost: 280, labor: 35, drought: 0.55, salTol: 12, heatTol: 53, burialTol: 0.25, binder: 0.2, hMax: 10,
    maxCanopy: 28, growthYears: 7, kc: 0.9, coolEff: 0.75, estDays: 365, deepRoot: 0.35, rootRate: 0.8, rootMax: 6, lifeYears: 60, mind: 'palm' },
  // [sandbox testrimth] Two species for aesthetic planting only: declared estimates from UAE road-planting guides, not from the Liwa calibration, and the champion was not trained on them
  { key: 'sidr', ar: 'السدر', sci: 'Ziziphus spina-christi', color: '#F1F5F9', form: 'tree', sandbox_addition: true,
    cost: 120, labor: 22, drought: 0.85, salTol: 9, heatTol: 50, burialTol: 0.3, binder: 0.4, hMax: 8,
    maxCanopy: 50, growthYears: 10, kc: 0.5, coolEff: 0.9, estDays: 450, deepRoot: 0.9, rootRate: 2.5, rootMax: 20, lifeYears: 80 },
  { key: 'ward', ar: 'الجهنمية', sci: 'Bougainvillea glabra', form_note: 'pruned hedge', color: '#F472B6', form: 'shrub', sandbox_addition: true,
    cost: 35, labor: 10, drought: 0.75, salTol: 7, heatTol: 52, burialTol: 0.2, binder: 0.3, hMax: 1.5,
    maxCanopy: 4, growthYears: 2, kc: 0.55, coolEff: 0.2, estDays: 120, deepRoot: 0.35, rootRate: 2.0, rootMax: 3, lifeYears: 20, mind: 'ornamental', drip_floor: 'max(10 L first 120 d / 4 L after, 0.9 x engine needOf) per plant per day' },
  // [sandbox testrimth] Flowering-edge alternatives: chosen by soil and water salinity and corridor wind exposure (published assumptions; generation 8093 was not trained on them)
  // [testrimth] oleander (dafla) was removed: it is on the banned list (banned_species.js) for its toxicity
  { key: 'plumeria', ar: 'الياسمين الهندي', sci: 'Plumeria rubra', color: '#F472B6', form: 'shrub', sandbox_addition: true,
    cost: 60, labor: 12, drought: 0.7, salTol: 4, heatTol: 48, burialTol: 0.15, binder: 0.2, hMax: 5,
    maxCanopy: 10, growthYears: 3, kc: 0.5, coolEff: 0.3, estDays: 150, deepRoot: 0.3, rootRate: 1.6, rootMax: 2.5, lifeYears: 30, mind: 'ornamental' },
  // [research extension, testrimth] Native UAE desert species added for research. Values are conservative estimates from general
  // literature on UAE native plants (Environment Agency Abu Dhabi plant guides, dune-stabilisation and rangeland studies): not field
  // measurements and not calibrated in Liwa. Generation 8093 was never trained on them; they use the default untrained care policy.
  { key: 'ghada', ar: 'الغضا', sci: 'Haloxylon persicum', color: '#A3B18A', form: 'shrub', research_extension: true,
    source_note: 'White saxaul, a sand-dune psammophyte; 2-5 m; very deep roots; strong sand binder. Assumed salt tolerance 12 dS/m.',
    cost: 35, labor: 10, drought: 0.97, salTol: 12, heatTol: 52, burialTol: 0.7, binder: 0.85, hMax: 4,
    maxCanopy: 12, growthYears: 6, kc: 0.3, coolEff: 0.5, estDays: 330, deepRoot: 0.9, rootRate: 2.0, rootMax: 10, lifeYears: 40 },
  { key: 'markh', ar: 'المرخ', sci: 'Leptadenia pyrotechnica', color: '#7FB069', form: 'shrub', research_extension: true,
    source_note: 'Leafless broom shrub of sand dunes; 1.5-3 m; grows through sand burial. Assumed salt tolerance 10 dS/m.',
    cost: 25, labor: 8, drought: 0.97, salTol: 10, heatTol: 52, burialTol: 0.8, binder: 0.8, hMax: 2.5,
    maxCanopy: 5, growthYears: 4, kc: 0.25, coolEff: 0.3, estDays: 300, deepRoot: 0.75, rootRate: 2.0, rootMax: 12, lifeYears: 30 },
  { key: 'awsaj', ar: 'العوسج', sci: 'Lycium shawii', color: '#B5838D', form: 'shrub', research_extension: true,
    source_note: 'Thorny shrub of gravel plains and inter-dune flats; 1-2.5 m; salt tolerant. Less suited to mobile dune crests.',
    cost: 25, labor: 8, drought: 0.93, salTol: 14, heatTol: 51, burialTol: 0.5, binder: 0.6, hMax: 2,
    maxCanopy: 4, growthYears: 4, kc: 0.35, coolEff: 0.3, estDays: 300, deepRoot: 0.6, rootRate: 1.5, rootMax: 6, lifeYears: 30 },
  { key: 'harmal', ar: 'الحرمل', sci: 'Rhazya stricta', color: '#6D9773', form: 'shrub', research_extension: true, toxic: true,
    source_note: 'Small evergreen shrub of disturbed sandy and gravel ground; 0.5-1 m; toxic, not grazed. Modest sand binding.',
    cost: 15, labor: 5, drought: 0.96, salTol: 8, heatTol: 52, burialTol: 0.5, binder: 0.5, hMax: 0.9,
    maxCanopy: 1.2, growthYears: 3, kc: 0.25, coolEff: 0.1, estDays: 240, deepRoot: 0.7, rootRate: 1.5, rootMax: 5, lifeYears: 15 },
  { key: 'athl', ar: 'الأثل', sci: 'Tamarix aphylla', color: '#14B8A6', form: 'tree', research_extension: true,
    source_note: 'Athel tamarisk, native to Arabia; 6-10 m windbreak tree; very high salt and wind tolerance; deep roots that draw on groundwater, so it uses more water than acacias (assumed kc 0.6). Invasive outside its native range.',
    cost: 60, labor: 18, drought: 0.85, salTol: 20, heatTol: 51, burialTol: 0.6, binder: 0.65, hMax: 8,
    maxCanopy: 40, growthYears: 8, kc: 0.6, coolEff: 0.8, estDays: 365, deepRoot: 0.95, rootRate: 2.5, rootMax: 30, lifeYears: 60 },
  { key: 'arak', ar: 'الأراك', sci: 'Salvadora persica', color: '#E879F9', form: 'tree', research_extension: true,
    source_note: 'Toothbrush tree; 3-6 m evergreen shrub-tree of saline sandy flats; traps sand into mounds. Assumed salt tolerance 16 dS/m.',
    cost: 60, labor: 15, drought: 0.9, salTol: 16, heatTol: 52, burialTol: 0.5, binder: 0.6, hMax: 4,
    maxCanopy: 20, growthYears: 7, kc: 0.4, coolEff: 0.6, estDays: 400, deepRoot: 0.8, rootRate: 1.8, rootMax: 15, lifeYears: 50 },
  { key: 'salam', ar: 'السلم', sci: 'Vachellia ehrenbergiana', color: '#6366F1', form: 'tree', research_extension: true,
    source_note: 'Salam acacia (Acacia ehrenbergiana), a smaller multi-stemmed relative of samr (samr is Vachellia tortilis); 2-4 m; extreme drought tolerance.',
    cost: 90, labor: 20, drought: 0.96, salTol: 8, heatTol: 51, burialTol: 0.3, binder: 0.45, hMax: 3.5,
    maxCanopy: 15, growthYears: 10, kc: 0.3, coolEff: 0.6, estDays: 500, deepRoot: 0.85, rootRate: 2.0, rootMax: 15, lifeYears: 40 },
  { key: 'qataf', ar: 'القطف', sci: 'Atriplex halimus', color: '#A8A29E', form: 'shrub', research_extension: true,
    source_note: 'Mediterranean saltbush widely used for rangeland rehabilitation in the Gulf (the UAE native relative is Atriplex leucoclada); 1-2.5 m; very high salt tolerance.',
    cost: 15, labor: 6, drought: 0.93, salTol: 25, heatTol: 50, burialTol: 0.4, binder: 0.55, hMax: 2,
    maxCanopy: 5, growthYears: 3, kc: 0.4, coolEff: 0.25, estDays: 240, deepRoot: 0.6, rootRate: 1.5, rootMax: 5, lifeYears: 15 },
  { key: 'sabat', ar: 'الصبط', sci: 'Stipagrostis plumosa', color: '#D97706', form: 'grass', research_extension: true,
    source_note: 'Perennial desert grass of sand sheets; 0.3-0.6 m; fast surface binding, short life. Assumed salt tolerance 8 dS/m.',
    cost: 5, labor: 3, drought: 0.97, salTol: 8, heatTol: 52, burialTol: 0.85, binder: 0.9, hMax: 0.6,
    maxCanopy: 0.6, growthYears: 1, kc: 0.25, coolEff: 0.05, estDays: 120, deepRoot: 0.35, rootRate: 1.5, rootMax: 1.5, lifeYears: 6 },
  { key: 'shnan', ar: 'الشنان', sci: 'Seidlitzia rosmarinus', color: '#BE123C', form: 'shrub', research_extension: true,
    source_note: 'Succulent halophyte shrub of sabkha edges and saline sands (Anabasis articulata is a similar alternative); 0.5-1 m. Assumed salt tolerance 30 dS/m.',
    cost: 12, labor: 5, drought: 0.95, salTol: 30, heatTol: 52, burialTol: 0.5, binder: 0.5, hMax: 0.8,
    maxCanopy: 1.5, growthYears: 3, kc: 0.3, coolEff: 0.05, estDays: 240, deepRoot: 0.5, rootRate: 1.2, rootMax: 3, lifeYears: 15 },
  // [research extension, testrimth] Native UAE flowering plants: a complementary biodiversity and pollinator layer, never a dune front.
  // category 'flower': the evaluator plants them only in sheltered back rows of a dune plan (when flowers are asked for) or in the
  // roadside border of the beautification mode; they never replace palm-frond fences or arta/ghada on the moving dune face.
  // Values are conservative estimates from general literature on UAE native flora: not field measurements, not calibrated in Liwa,
  // and generation 8093 was never trained on them. Annuals are modelled as self-seeding patches that persist across years.
  { key: 'hommaid', ar: 'الحماض', sci: 'Rumex vesicarius', color: '#e63946', form: 'herb', category: 'flower', research_extension: true,
    source_note: 'Bladder dock; annual herb with pink to red winged fruits; fast after rain, covers the surface. Modelled as a self-seeding patch.',
    cost: 6, labor: 4, drought: 0.75, salTol: 8, heatTol: 46, burialTol: 0.3, binder: 0.3, hMax: 0.5,
    maxCanopy: 0.5, growthYears: 1, kc: 0.35, coolEff: 0.05, estDays: 60, deepRoot: 0.2, rootRate: 1.5, rootMax: 0.6, lifeYears: 3 },
  { key: 'nuwair', ar: 'النوير', sci: 'Arnebia hispidissima', color: '#ff9f1c', form: 'herb', category: 'flower', research_extension: true,
    source_note: 'Native desert annual with yellow-orange flowers on sand. Modelled as a self-seeding patch.',
    cost: 6, labor: 4, drought: 0.85, salTol: 6, heatTol: 48, burialTol: 0.25, binder: 0.2, hMax: 0.3,
    maxCanopy: 0.3, growthYears: 1, kc: 0.3, coolEff: 0.03, estDays: 60, deepRoot: 0.2, rootRate: 1.5, rootMax: 0.5, lifeYears: 3 },
  { key: 'qahwiyan', ar: 'القحويان', sci: 'Asteriscus graveolens', color: '#ff70a6', form: 'herb', category: 'flower', research_extension: true,
    source_note: 'Small perennial yellow daisy (Anthemis deserti is the annual alternative); attracts bees. Assumed salt tolerance 8 dS/m.',
    cost: 8, labor: 5, drought: 0.85, salTol: 8, heatTol: 48, burialTol: 0.3, binder: 0.3, hMax: 0.4,
    maxCanopy: 0.6, growthYears: 1, kc: 0.3, coolEff: 0.05, estDays: 90, deepRoot: 0.3, rootRate: 1.5, rootMax: 0.8, lifeYears: 5 },
  { key: 'khuzama', ar: 'الخزامى الصحراوية', sci: 'Salvia aegyptiaca', color: '#9d4edd', form: 'herb', category: 'flower', research_extension: true,
    source_note: 'Aromatic perennial sage with violet flowers (Horwoodia dicksoniae is the annual alternative); visited by pollinators.',
    cost: 8, labor: 5, drought: 0.85, salTol: 6, heatTol: 48, burialTol: 0.3, binder: 0.3, hMax: 0.5,
    maxCanopy: 0.5, growthYears: 1, kc: 0.3, coolEff: 0.05, estDays: 90, deepRoot: 0.3, rootRate: 1.5, rootMax: 0.8, lifeYears: 5 },
  { key: 'raqib', ar: 'الرقيب', sci: 'Heliotropium kotschyi', color: '#ffffff', form: 'shrub', category: 'flower', research_extension: true,
    source_note: 'Small white-flowered perennial heliotrope; drought and salt tolerant, flowers through most of the year. Assumed 14 dS/m.',
    cost: 10, labor: 6, drought: 0.9, salTol: 14, heatTol: 50, burialTol: 0.4, binder: 0.4, hMax: 0.6,
    maxCanopy: 0.8, growthYears: 2, kc: 0.3, coolEff: 0.05, estDays: 120, deepRoot: 0.4, rootRate: 1.6, rootMax: 1.5, lifeYears: 8 },
  { key: 'arfaj', ar: 'العرفج', sci: 'Rhanterium epapposum', color: '#ffd60a', form: 'shrub', category: 'flower', research_extension: true,
    source_note: 'Yellow-flowered rangeland shrub of sandy plains; very drought hardy, key grazing plant of the region. Assumed 8 dS/m.',
    cost: 15, labor: 7, drought: 0.92, salTol: 8, heatTol: 50, burialTol: 0.5, binder: 0.5, hMax: 1.0,
    maxCanopy: 1.5, growthYears: 2, kc: 0.3, coolEff: 0.1, estDays: 150, deepRoot: 0.5, rootRate: 1.8, rootMax: 2, lifeYears: 15 },
];
// Species that live without irrigation after establishment (away from the irrigation network they are watered by tanker for the two establishment years only)
const RAINFED = new Set(['ghaf', 'samr', 'rimth', 'thumam', 'arta', 'sidr', 'ghada', 'markh', 'awsaj', 'harmal', 'athl', 'arak', 'salam', 'qataf', 'sabat', 'shnan', 'hommaid', 'nuwair', 'qahwiyan', 'khuzama', 'raqib', 'arfaj']);   // the flowers get the same 100% water floor (network or tanker)
// Diversity cap: no species exceeds 25% of planted sites (area); enforced during planting and checked at the end
const SPECIES_CAP = 0.25;
// Strict: after planting the new site no species exceeds ceil(25% x site count); the first 4 sites go to four different species, at most 9 sites per species out of 36
const capLimit = total => Math.max(1, Math.ceil(SPECIES_CAP * total - 1e-9));
const capAllows = (bySites, total, sp) => (bySites[sp] || 0) + 1 <= capLimit(total + 1);
// hard block: the table must not hold a banned or invasive species (banned_species.js); loading stops if it does
{ const { isBanned } = require('./banned_species'); const bad = SPECIES.filter(isBanned); if (bad.length) throw new Error('banned species in the species table: ' + bad.map(s => s.key).join(', ')); }
module.exports = { SPECIES, RAINFED, SPECIES_CAP, capAllows, capLimit };
