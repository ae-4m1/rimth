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
  { key: 'dafla', ar: 'الدفلة', sci: 'Nerium oleander', color: '#F472B6', form: 'shrub', sandbox_addition: true,
    cost: 30, labor: 10, drought: 0.85, salTol: 9, heatTol: 53, burialTol: 0.3, binder: 0.35, hMax: 3,
    maxCanopy: 6, growthYears: 2, kc: 0.5, coolEff: 0.25, estDays: 120, deepRoot: 0.4, rootRate: 2.2, rootMax: 3.5, lifeYears: 25, mind: 'ornamental', toxic: true },
  { key: 'plumeria', ar: 'الياسمين الهندي', sci: 'Plumeria rubra', color: '#F472B6', form: 'shrub', sandbox_addition: true,
    cost: 60, labor: 12, drought: 0.7, salTol: 4, heatTol: 48, burialTol: 0.15, binder: 0.2, hMax: 5,
    maxCanopy: 10, growthYears: 3, kc: 0.5, coolEff: 0.3, estDays: 150, deepRoot: 0.3, rootRate: 1.6, rootMax: 2.5, lifeYears: 30, mind: 'ornamental' },
];
// Species that live without irrigation after establishment (away from the irrigation network they are watered by tanker for the two establishment years only)
const RAINFED = new Set(['ghaf', 'samr', 'rimth', 'thumam', 'arta', 'sidr']);
// Diversity cap: no species exceeds 25% of planted sites (area); enforced during planting and checked at the end
const SPECIES_CAP = 0.25;
// Strict: after planting the new site no species exceeds ceil(25% x site count); the first 4 sites go to four different species, at most 9 sites per species out of 36
const capLimit = total => Math.max(1, Math.ceil(SPECIES_CAP * total - 1e-9));
const capAllows = (bySites, total, sp) => (bySites[sp] || 0) + 1 <= capLimit(total + 1);
module.exports = { SPECIES, RAINFED, SPECIES_CAP, capAllows, capLimit };
