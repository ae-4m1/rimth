'use strict';
/**
 * Access difficulty and irrigation network extension
 * - rocky, steep areas far from roads are hard to trench for irrigation, and the cost per metre is higher in rock
 * - if the cell is beyond the irrigation network range or its slope is steep: no drip; the seedling is watered by tanker/by hand
 * (limited amount, water cost x5) during establishment only, then lives on rain and groundwater
 */
const BASE_REACH = 300, BASE_SLOPE = 25, TANKER_MUL = 5, TANKER_MAX_L = 25, TANKER_YEARS = 2; // Tankers for up to twice the establishment period (gradual weaning, as in UAE afforestation projects)
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const EASY = new Set([1, 2, 7, 8]); // Road, neighbourhood, green flat, industrial

function accessOf(g, i, reach = 0) {
  const k = g.cls[i], d = g.distRoad[i], sl = g.slope[i], rock = g.rock[i];
  const hard = EASY.has(k) ? 0.05 : clamp(d / 600, 0, 1) * 0.45 + clamp(sl / 35, 0, 1) * 0.35 + rock * 0.2;
  const irrigable = EASY.has(k) || (d <= BASE_REACH + reach && sl < BASE_SLOPE + (reach > 0 ? 5 : 0));
  // Drip line extension cost per tree: a metre in rock and on slopes is much more expensive
  const pipe = irrigable ? Math.min(450, d * (0.25 + 0.8 * rock + 0.015 * sl)) : 0;
  // Alternative for non-irrigated sites: transporting water and labour to a rough site
  const tanker = irrigable ? 0 : 60 + 150 * hard;
  return { hard, irrigable, pipe, tanker, sense: irrigable ? 1 - 0.5 * hard : 0, maintMul: 1 + 1.5 * hard };
}

module.exports = { accessOf, TANKER_MUL, TANKER_MAX_L, TANKER_YEARS, BASE_REACH };
