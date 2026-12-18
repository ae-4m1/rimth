// Fetches the real roads from OpenStreetMap through the Overpass API and turns them into local metric lines.
// Pure module (no Three.js) so it runs in the browser and in Node (tools/fetch-osm.mjs).

export const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

// Width (m) and kind for each OSM road class
export const ROAD_STYLES = {
  motorway: { width: 11, kind: 'asphalt', rank: 6 },
  trunk: { width: 10.5, kind: 'asphalt', rank: 6 },
  primary: { width: 9, kind: 'asphalt', rank: 5 },
  secondary: { width: 8, kind: 'asphalt', rank: 4 },
  tertiary: { width: 7, kind: 'asphalt', rank: 3 },
  motorway_link: { width: 6, kind: 'asphalt', rank: 2 },
  trunk_link: { width: 6, kind: 'asphalt', rank: 2 },
  primary_link: { width: 6, kind: 'asphalt', rank: 2 },
  secondary_link: { width: 6, kind: 'asphalt', rank: 2 },
  tertiary_link: { width: 5.5, kind: 'asphalt', rank: 2 },
  unclassified: { width: 6, kind: 'asphalt', rank: 2 },
  residential: { width: 6, kind: 'asphalt', rank: 1 },
  living_street: { width: 5, kind: 'asphalt', rank: 1 },
  service: { width: 4.5, kind: 'asphalt', rank: 0 },
  track: { width: 3.5, kind: 'track', rank: 0 },
};
export const MAIN_ROADS = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential']);

export function overpassQuery(b) {
  const types = Object.keys(ROAD_STYLES).join('|');
  const bb = `(${b.south},${b.west},${b.north},${b.east})`;
  // Roads + buildings + fences and walls + street lamps
  return `[out:json][timeout:50];(way["highway"~"^(${types})$"]${bb};way["building"]${bb};way["barrier"~"^(fence|wall|hedge|retaining_wall)$"]${bb};node["highway"="street_lamp"]${bb};);out tags geom;`;
}

// Tries the servers in order until one succeeds
// Staggered requests: the first server starts; if it does not answer within staggerMs the next starts in parallel, and so on.
// The first valid answer cancels the rest; the overall limit is timeoutMs so the build is not held up.
export function fetchOverpass(bbox, { endpoints = OVERPASS_ENDPOINTS, timeoutMs = 16000, staggerMs = 4000, onTry } = {}) {
  const body = 'data=' + encodeURIComponent(overpassQuery(bbox));
  const ctrls = [];
  let failed = 0, started = 0, done = false;
  return new Promise((resolve, reject) => {
    const finish = (fn, v) => {
      if (done) return;
      done = true;
      clearTimeout(total); clearTimeout(next);
      ctrls.forEach((c) => c.abort());
      fn(v);
    };
    const total = setTimeout(() => finish(reject, new Error('انتهت مهلة Overpass')), timeoutMs);
    let next;
    const launch = () => {
      if (done || started >= endpoints.length) return;
      const ep = endpoints[started++];
      onTry?.(ep);
      const ctrl = new AbortController();
      ctrls.push(ctrl);
      fetch(ep, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: ctrl.signal })
        .then(async (r) => {
          if (!r.ok) throw new Error(`${r.status} من ${new URL(ep).host}`);
          finish(resolve, parseOverpass(await r.json()));
        })
        .catch((e) => {
          if (done) return;
          console.warn('[overpass]', ep, e.message);
          if (++failed >= endpoints.length) finish(reject, e);
          else { clearTimeout(next); launch(); }   // Fast failure -> try the next one at once
        });
      next = setTimeout(launch, staggerMs);
    };
    launch();
  });
}

// Compact storage format:
// { ways: [{ id, highway, name, oneway, geometry: [[lat, lon], ...] }],
//   buildings: [{ id, levels?, height?, geometry }], barriers: [{ id, kind, geometry }], lamps: [[lat, lon]] }
const r7 = (v) => Math.round(v * 1e7) / 1e7;
const geom = (e) => e.geometry.map((g) => [r7(g.lat), r7(g.lon)]);
export function parseOverpass(json) {
  const els = json.elements || [];
  return {
    ways: parseRoads(els),
    buildings: els.filter((e) => e.type === 'way' && e.geometry && e.tags?.building && e.geometry.length >= 4).map((e) => ({
      id: e.id,
      levels: e.tags['building:levels'] ? Number(e.tags['building:levels']) : undefined,
      height: e.tags.height ? parseFloat(e.tags.height) : undefined,
      geometry: geom(e),
    })),
    barriers: els.filter((e) => e.type === 'way' && e.geometry && e.tags?.barrier).map((e) => ({ id: e.id, kind: e.tags.barrier, geometry: geom(e) })),
    lamps: els.filter((e) => e.type === 'node' && e.tags?.highway === 'street_lamp').map((e) => [r7(e.lat), r7(e.lon)]),
  };
}

// Accepts the old format (array of roads only) and the new one
export function normalizeFeatures(data) {
  if (Array.isArray(data)) return { ways: data, buildings: [], barriers: [], lamps: [], legacy: true };
  return { ways: data.ways || [], buildings: data.buildings || [], barriers: data.barriers || [], lamps: data.lamps || [], legacy: !data.buildings };
}

function parseRoads(els) {
  return els
    .filter((e) => e.type === 'way' && e.geometry && e.tags && ROAD_STYLES[e.tags.highway])
    .map((e) => ({
      id: e.id,
      highway: e.tags.highway,
      name: e.tags['name:ar'] || e.tags.name || e.tags['name:en'] || '',
      oneway: e.tags.oneway === 'yes',
      lanes: e.tags.lanes ? Number(e.tags.lanes) : undefined,
      geometry: e.geometry.map((g) => [Math.round(g.lat * 1e7) / 1e7, Math.round(g.lon * 1e7) / 1e7]),
    }));
}

// Resample at fixed spacing
export function resample(pts, step) {
  if (pts.length < 2) return pts.slice();
  const out = [pts[0]];
  let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, az] = pts[i - 1], [bx, bz] = pts[i];
    const L = Math.hypot(bx - ax, bz - az);
    let d = step - carry;
    while (d <= L) { const t = d / L; out.push([ax + (bx - ax) * t, az + (bz - az) * t]); d += step; }
    carry = L - (d - step);
  }
  const last = pts[pts.length - 1], tail = out[out.length - 1];
  if (Math.hypot(last[0] - tail[0], last[1] - tail[1]) > step * 0.3) out.push(last);
  return out;
}

// Turns roads into local lines clipped to the square (half = half the side length) and resampled
export function waysToLocal(ways, geo, half, step = 3) {
  const out = [];
  for (const w of ways) {
    const st = ROAD_STYLES[w.highway];
    if (!st) continue;
    let width = st.width;
    if (w.lanes && st.kind === 'asphalt') width = Math.max(width, w.lanes * 3.5 + 1);
    if (w.oneway && (w.highway === 'motorway' || w.highway === 'trunk' || w.highway === 'primary')) width = Math.min(width, 8);
    // Clip the line at the area boundary
    let cur = [];
    const flush = () => { if (cur.length >= 2) out.push({ ...w, ...st, width, pts: resample(cur, step) }); cur = []; };
    for (const [lat, lon] of w.geometry) {
      const { x, z } = geo.toLocal(lat, lon);
      if (Math.abs(x) <= half && Math.abs(z) <= half) cur.push([x, z]);
      else flush();
    }
    flush();
  }
  return out;
}

// Grid index of road points: nearest(x, z) -> { d, road, i }
export function roadIndex(roads, cell = 20) {
  const map = new Map();
  roads.forEach((r, ri) => r.pts.forEach((p, i) => {
    const k = Math.floor(p[0] / cell) + ',' + Math.floor(p[1] / cell);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(ri, i);
  }));
  return {
    // Nearest road point within about one cell radius; returns the distance to the road edge (edge)
    nearest(x, z) {
      const cx = Math.floor(x / cell), cz = Math.floor(z / cell);
      let best = { d: Infinity, edge: Infinity, road: null, i: -1 };
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        const l = map.get(cx + a + ',' + (cz + b));
        if (!l) continue;
        for (let k = 0; k < l.length; k += 2) {
          const r = roads[l[k]], p = r.pts[l[k + 1]];
          const d = Math.hypot(p[0] - x, p[1] - z);
          const edge = d - r.width / 2;
          if (edge < best.edge) best = { d, edge, road: r, i: l[k + 1] };
        }
      }
      return best;
    },
  };
}
