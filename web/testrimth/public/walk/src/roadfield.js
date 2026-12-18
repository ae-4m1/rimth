// Raster road field: asphalt mask + distance map (distance transform) + detection of islands and triangles enclosed by roads.
// Used for: clearance of buildings and windbreaks (with the push direction), keeping trees off islands, and tinting islands golden sand.
const SHOULDER = 0.7;

/**
 * @param roads  local roads (pts, width, kind, rank)
 * @param size   side of the area (m)
 * @returns { dist(x,z), away(x,z) -> [dx,dz], islandAt(x,z), islandWeight(x,z), stats }
 *   dist = distance (m) to the nearest asphalt shoulder edge (0 on the road)
 */
export function buildRoadField(roads, size, { islandArea = 1500, narrow = 6 } = {}) {
  const cell = size <= 2200 ? 1 : 2;
  const N = Math.ceil(size / cell), half = size / 2;
  const road = new Uint8Array(N * N);           // 0 = no road, otherwise rank+1
  const idx = (x, z) => {
    const i = Math.floor((x + half) / cell), j = Math.floor((z + half) / cell);
    return i < 0 || j < 0 || i >= N || j >= N ? -1 : j * N + i;
  };
  // --- Draw the paved roads (with both shoulders) ---
  for (const r of roads) {
    if (r.kind !== 'asphalt' || r.pts.length < 2) continue;
    const rad = r.width / 2 + SHOULDER, rc = Math.ceil(rad / cell), v = Math.min(255, r.rank + 1);
    for (let k = 0; k < r.pts.length - 1; k++) {
      const [ax, az] = r.pts[k], [bx, bz] = r.pts[k + 1];
      const L = Math.hypot(bx - ax, bz - az), steps = Math.max(1, Math.ceil(L / (cell * 0.5)));
      for (let s = 0; s <= steps; s++) {
        const x = ax + (bx - ax) * (s / steps), z = az + (bz - az) * (s / steps);
        const ci = Math.floor((x + half) / cell), cj = Math.floor((z + half) / cell);
        for (let dj = -rc; dj <= rc; dj++) for (let di = -rc; di <= rc; di++) {
          const i = ci + di, j = cj + dj;
          if (i < 0 || j < 0 || i >= N || j >= N) continue;
          const px = -half + (i + 0.5) * cell, pz = -half + (j + 0.5) * cell;
          if (Math.hypot(px - x, pz - z) <= rad) { const q = j * N + i; if (road[q] < v) road[q] = v; }
        }
      }
    }
  }
  // --- Distance map (approximate 3-4 chamfer, in metres) ---
  const D = new Float32Array(N * N);
  for (let q = 0; q < N * N; q++) D[q] = road[q] ? 0 : 1e9;
  const a = cell, b = cell * Math.SQRT2;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const q = j * N + i; let d = D[q];
    if (i > 0) d = Math.min(d, D[q - 1] + a);
    if (j > 0) { d = Math.min(d, D[q - N] + a); if (i > 0) d = Math.min(d, D[q - N - 1] + b); if (i < N - 1) d = Math.min(d, D[q - N + 1] + b); }
    D[q] = d;
  }
  for (let j = N - 1; j >= 0; j--) for (let i = N - 1; i >= 0; i--) {
    const q = j * N + i; let d = D[q];
    if (i < N - 1) d = Math.min(d, D[q + 1] + a);
    if (j < N - 1) { d = Math.min(d, D[q + N] + a); if (i < N - 1) d = Math.min(d, D[q + N + 1] + b); if (i > 0) d = Math.min(d, D[q + N - 1] + b); }
    D[q] = d;
  }
  // --- Connected components of non-road ground: area, maximum thickness, touching the border or a main road ---
  const comp = new Int32Array(N * N).fill(-1);
  const info = [];
  const stack = new Int32Array(N * N);
  for (let s0 = 0; s0 < N * N; s0++) {
    if (road[s0] || comp[s0] >= 0) continue;
    const id = info.length;
    let sp = 0, area = 0, maxD = 0, border = false, main = false;
    stack[sp++] = s0; comp[s0] = id;
    while (sp) {
      const q = stack[--sp], i = q % N, j = (q / N) | 0;
      area++; if (D[q] > maxD) maxD = D[q];
      if (i === 0 || j === 0 || i === N - 1 || j === N - 1) border = true;
      const nb = [i > 0 ? q - 1 : -1, i < N - 1 ? q + 1 : -1, j > 0 ? q - N : -1, j < N - 1 ? q + N : -1];
      for (const p of nb) {
        if (p < 0) continue;
        if (road[p]) { if (road[p] >= 3) main = true; continue; }   // rank >= 2 (links and main roads)
        if (comp[p] < 0) { comp[p] = id; stack[sp++] = p; }
      }
    }
    const m2 = area * cell * cell;
    // Island: enclosed and small next to a main road, or a narrow strip (thinner than narrow) between two roads
    const island = (!border && main && m2 < islandArea) || (maxD < narrow / 2 && m2 < 40000);
    info.push({ area: m2, maxD, border, main, island });
  }
  const isl = new Uint8Array(N * N);
  let islandCells = 0;
  for (let q = 0; q < N * N; q++) if (comp[q] >= 0 && info[comp[q]].island) { isl[q] = 1; islandCells++; }

  const dist = (x, z) => { const q = idx(x, z); return q < 0 ? 1e9 : D[q]; };
  return {
    cell,
    dist,
    // Direction away from the nearest road (gradient of the distance map)
    away(x, z) {
      const e = cell * 1.5;
      let gx = dist(x + e, z) - dist(x - e, z), gz = dist(x, z + e) - dist(x, z - e);
      const l = Math.hypot(gx, gz);
      return l > 1e-6 ? [gx / l, gz / l] : [0, 0];
    },
    islandAt(x, z) { const q = idx(x, z); return q >= 0 && isl[q] === 1; },
    // Smooth weight (mean of 3 x 3 cells) for tinting the terrain
    islandWeight(x, z) {
      let s = 0, n = 0;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) { const q = idx(x + dx * cell * 1.5, z + dz * cell * 1.5); if (q >= 0) { s += isl[q]; n++; } }
      return n ? s / n : 0;
    },
    // Polygon clearance (building / fence): returns the points unchanged, pushed away from the road, or null if not possible
    clearPolygon(pts, minDist, maxShift = 8) {
      const probe = (P) => {
        let worst = Infinity, wx = 0, wz = 0;
        for (let k = 0; k < P.length; k++) {
          const [ax, az] = P[k], [bx, bz] = P[(k + 1) % P.length];
          const L = Math.hypot(bx - ax, bz - az), m = Math.max(1, Math.ceil(L / cell));
          for (let t = 0; t <= m; t++) {
            const x = ax + (bx - ax) * (t / m), z = az + (bz - az) * (t / m), d = dist(x, z);
            if (d < worst) { worst = d; wx = x; wz = z; }
          }
        }
        // Does the polygon cover a road inside it? (its centre is on the road)
        let cx = 0, cz = 0; for (const p of P) { cx += p[0]; cz += p[1]; } cx /= P.length; cz /= P.length;
        if (dist(cx, cz) < worst) { worst = dist(cx, cz); wx = cx; wz = cz; }
        return { worst, wx, wz };
      };
      let P = pts.map((p) => [p[0], p[1]]), moved = 0;
      for (let it = 0; it < 6; it++) {
        const r = probe(P);
        if (r.worst >= minDist) return { pts: P, moved };
        if (r.worst <= 0) return null; // Directly on the asphalt => drop
        const [ux, uz] = this.away(r.wx, r.wz);
        if (!ux && !uz) return null;
        const s = minDist - r.worst + 0.6;
        moved += s;
        if (moved > maxShift) return null;
        P = P.map(([x, z]) => [x + ux * s, z + uz * s]);
      }
      return null;
    },
    // Island mask as raw data (for a DataTexture in the terrain)
    islandMask: { data: isl, N, size: N * cell },
    stats: { islands: info.filter((c) => c.island).length, islandArea: Math.round(islandCells * cell * cell) },
  };
}
