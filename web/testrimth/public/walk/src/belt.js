// Generates a dune-stabilisation belt automatically on both sides of the real roads (local coordinates).
// The prevailing wind in Liwa is from the north-west (north); windbreaks and the full belt go on the windward side.
import { MAIN_ROADS, resample, roadIndex } from './osm.js';
import { mulberry32 } from './noise.js';

export const WIND_FROM = (() => { const v = [-1, -1]; const l = Math.hypot(...v); return [v[0] / l, v[1] / l]; })(); // (-X west, -Z north)

// Belt rows: offset = distance from the road edge (m), side = windward | lee
const ROWS = [
  { type: 'palm_fence', offset: 7, step: 4, side: 'windward' },
  { type: 'palm_fence', offset: 13, step: 4, side: 'windward' },
  { type: 'arta', offset: 19, step: 4, side: 'windward' },
  { type: 'arta', offset: 24, step: 4.5, side: 'windward' },
  { type: 'samr', offset: 31, step: 8, side: 'windward' },
  { type: 'samr', offset: 38, step: 8, side: 'windward' },
  { type: 'ghaf', offset: 46, step: 9, side: 'windward' },
  { type: 'ghaf', offset: 54, step: 9, side: 'windward' },
  { type: 'ghaf', offset: 62, step: 10, side: 'windward' },
  { type: 'arta', offset: 9, step: 5, side: 'lee' },
  { type: 'samr', offset: 16, step: 10, side: 'lee' },
];
const MIN_GAP = { palm_fence: 1.5, arta: 2.5, samr: 4.5, ghaf: 5.5 };

// isFree(x, z, radius) optional: prevents planting on existing vegetation or structures (from the image analysis)
export function generateBelt(roads, { half, seed = 7, maxItems = 4500, beltLength = Infinity, isFree = null } = {}) {
  const rnd = mulberry32(seed);
  const jit = (a) => (rnd() * 2 - 1) * a;
  // Main roads first (tertiary and above) so nothing is planted inside neighbourhoods
  let main = roads.filter((r) => r.rank >= 3 && !r.highway.endsWith('_link'));
  if (!main.length) main = roads.filter((r) => MAIN_ROADS.has(r.highway));
  if (!main.length) main = roads.filter((r) => r.kind === 'asphalt');
  if (!main.length) main = roads;
  // Higher-rank and longer roads first, so the item cap goes to them
  main = main.slice().sort((a, b) => b.rank - a.rank || b.pts.length - a.pts.length);
  const idx = roadIndex(roads, 25);
  const occupied = new Map(); // 2 m grid to avoid overlap
  const key = (x, z) => Math.floor(x / 2) + ',' + Math.floor(z / 2);
  const free = (x, z, gap) => {
    const r = Math.ceil(gap / 2);
    const cx = Math.floor(x / 2), cz = Math.floor(z / 2);
    for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) {
      const l = occupied.get(cx + a + ',' + (cz + b));
      if (l) for (const [ox, oz, og] of l) if (Math.hypot(ox - x, oz - z) < Math.max(gap, og)) return false;
    }
    return true;
  };
  const items = [];
  const margin = half - 8;

  for (const road of main) {
    for (const row of ROWS) {
      const pts = resample(road.pts, row.step);
      let len = 0;
      for (let i = 0; i < pts.length && items.length < maxItems; i++) {
        if (i) len += row.step;
        if (len > beltLength) break;
        const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
        let tx = b[0] - a[0], tz = b[1] - a[1];
        const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
        // Perpendicular to the road; the windward side is chosen
        let nx = -tz, nz = tx;
        if (nx * WIND_FROM[0] + nz * WIND_FROM[1] < 0) { nx = -nx; nz = -nz; }
        if (row.side === 'lee') { nx = -nx; nz = -nz; }
        const isFence = row.type === 'palm_fence';
        const off = road.width / 2 + row.offset + (isFence ? 0 : jit(1.2));
        const along = isFence ? 0 : jit(row.step * 0.25);
        const x = pts[i][0] + nx * off + tx * along, z = pts[i][1] + nz * off + tz * along;
        if (Math.abs(x) > margin || Math.abs(z) > margin) continue;
        // Do not plant on or near another road
        if (idx.nearest(x, z).edge < (isFence ? 3 : 4)) continue;
        const gap = MIN_GAP[row.type];
        if (!free(x, z, gap)) continue;
        if (isFree && !isFree(x, z, isFence ? 1.5 : gap * 0.6)) continue;
        const k = key(x, z);
        if (!occupied.has(k)) occupied.set(k, []);
        occupied.get(k).push([x, z, gap]);
        const rot = isFence ? (Math.atan2(-tz, tx) * 180) / Math.PI : rnd() * 360;
        items.push({ type: row.type, x, z, rot: Math.round(rot), source: 'rmth' });
      }
    }
  }
  return items;
}
