// Draws the real roads as ribbons over the terrain, plus the drifting-sand layer on top of them.
import * as THREE from 'three';
import { WIND_FROM } from './belt.js';
import { hash2 } from './noise.js';
import { roadIndex } from './osm.js';
import { asphaltSet, gravelSet, concreteMap, fringeAlpha, ASPHALT_PERIOD, ASPHALT_U } from './materials.js';

const V_PERIOD = ASPHALT_PERIOD; // m: length of one asphalt texture cycle (3.5 m dashes every 10 m)

function trackTexture() {
  const W = 64, H = 256;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    const u = x / W;
    const rut = Math.exp(-((u - 0.3) ** 2) / 0.003) + Math.exp(-((u - 0.7) ** 2) / 0.003);
    const n = 0.85 + Math.random() * 0.15 - rut * 0.12;
    img.data[i] = 205 * n; img.data[i + 1] = 160 * n; img.data[i + 2] = 112 * n; img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.ClampToEdgeWrapping; t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Local frame at each point: tangent t and right-hand normal n
function frames(pts) {
  const n = pts.length, out = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let tx = b[0] - a[0], tz = b[1] - a[1];
    const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    out[i] = { tx, tz, nx: tz, nz: -tx }; // n = right of the direction of travel
  }
  return out;
}

// Generic ribbon: cols = functions (i, P, f, dist) => {x, y, z, u, v} for each cross-section column, between points i0..i1
function strip(road, cols, i0 = 0, i1 = road.pts.length - 1) {
  const pts = road.pts, fr = road._fr || (road._fr = frames(pts));
  const C = cols.length, n = i1 - i0 + 1;
  if (n < 2) return null;
  const pos = new Float32Array(n * C * 3), uv = new Float32Array(n * C * 2);
  let dist = 0;
  for (let i = i0; i <= i1; i++) {
    if (i > i0) dist += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    for (let c = 0; c < C; c++) {
      const r = cols[c](i, pts[i], fr[i], dist);
      const k = (i - i0) * C + c;
      pos[k * 3] = r.x; pos[k * 3 + 1] = r.y; pos[k * 3 + 2] = r.z;
      uv[k * 2] = r.u; uv[k * 2 + 1] = r.v;
    }
  }
  const idx = [];
  for (let i = 0; i < n - 1; i++) for (let c = 0; c < C - 1; c++) {
    const a = i * C + c, b = a + 1, d = a + C, e = d + 1;
    idx.push(a, d, b, b, d, e);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const liftOf = (r) => 0.06 + r.rank * 0.012;

// Road ribbon: sloped shoulder -> edge -> edge -> sloped shoulder
function ribbon(road, { lift = liftOf(road), shoulder = 0.7, onlyCore = false, vScale = V_PERIOD } = {}) {
  const w = road.width / 2, ys = road.ys, su = ASPHALT_U.shoulder;
  const spec = onlyCore ? [[-w, 0, 0], [w, 0, 1]] : [[-w - shoulder, -0.14, 0], [-w, 0, su], [w, 0, 1 - su], [w + shoulder, -0.14, 1]];
  return strip(road, spec.map(([off, dy, u]) => (i, P, f, dist) => ({
    x: P[0] + f.nx * off, y: ys[i] + lift + dy, z: P[1] + f.nz * off, u, v: dist / vScale,
  })));
}

// Sandy fade beyond the shoulder: from shoulder level down to the real ground surface (no sharp edge)
function fringe(road, side, heightAt, gap) {
  const w = road.width / 2, ys = road.ys, lift = liftOf(road);
  const at = (o, dy, u, ground) => (i, P, f, dist) => {
    const x = P[0] + f.nx * side * o, z = P[1] + f.nz * side * o;
    const yr = ys[i] + lift + dy;
    const y = ground ? Math.max(heightAt(x, z), yr - 0.6) + 0.05 : yr;
    return { x, y, z, u, v: dist / 25 };
  };
  const o0 = w + 0.55;
  const cols = [at(o0, -0.1, 0, false), at(o0 + 1.4, 0, 0.45, true), at(o0 + 3.2, 0, 1, true)];
  // Avoid drawing it inside the central median
  if (!gap) return strip(road, cols);
  const geos = [];
  let s = -1;
  for (let i = 0; i <= road.pts.length; i++) {
    const ok = i < road.pts.length && !gap(i, side);
    if (ok && s < 0) s = i;
    if (!ok && s >= 0) { const g = strip(road, cols, s, i - 1); if (g) geos.push(g); s = -1; }
  }
  return geos;
}
function mergeGeos(geos) {
  // Simple merge of geometries with the same attributes (position, uv, normal + index)
  let vCount = 0, iCount = 0;
  for (const g of geos) { vCount += g.attributes.position.count; iCount += g.index.count; }
  const pos = new Float32Array(vCount * 3), nor = new Float32Array(vCount * 3), uv = new Float32Array(vCount * 2);
  const idx = new Uint32Array(iCount);
  let vo = 0, io = 0;
  for (const g of geos) {
    pos.set(g.attributes.position.array, vo * 3);
    nor.set(g.attributes.normal.array, vo * 3);
    uv.set(g.attributes.uv.array, vo * 2);
    const ia = g.index.array;
    for (let k = 0; k < ia.length; k++) idx[io + k] = ia[k] + vo;
    vo += g.attributes.position.count; io += ia.length;
    g.dispose();
  }
  const m = new THREE.BufferGeometry();
  m.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  m.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  m.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  m.setIndex(new THREE.BufferAttribute(idx, 1));
  m.computeBoundingSphere();
  return m;
}

// ---------- Road end joins (junction connectors) ----------
// OSM segments often stop a few metres before the road they meet. Each paved end is extended "forward"
// to the centre line of the nearest paved road within reach metres, and the end is classed 'joint' (connected) or 'free' (loose end).
// Called before the terrain is built (so ground levelling includes the extensions).
export function connectRoads(roads, { reach = 15, step = 3, half = Infinity } = {}) {
  const asphalt = roads.filter((r) => r.kind === 'asphalt' && r.pts.length > 1);
  const cell = 20, grid = new Map();
  const key = (x, z) => Math.floor(x / cell) + ',' + Math.floor(z / cell);
  asphalt.forEach((r, ri) => r.pts.forEach((p, i) => {
    const k = key(p[0], p[1]);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(ri, i);
  }));
  const nearestOther = (self, x, z, endI) => {
    let best = null, bd = Infinity;
    const cx = Math.floor(x / cell), cz = Math.floor(z / cell);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const l = grid.get(cx + a + ',' + (cz + b));
      if (!l) continue;
      for (let k = 0; k < l.length; k += 2) {
        const r = asphalt[l[k]], i = l[k + 1];
        if (r === self && Math.abs(i - endI) < 8) continue; // Points of the same road near its end
        const P = r.pts[i], d = Math.hypot(P[0] - x, P[1] - z);
        if (d < bd) { bd = d; best = { r, i, P, d }; }
      }
    }
    return best;
  };
  let joined = 0, extended = 0;
  const ext = []; // Extensions are applied after the search so they do not affect each other
  for (const r of asphalt) {
    r.ends = ['free', 'free'];
    for (const end of [0, 1]) {
      const n = r.pts.length, i = end ? n - 1 : 0, j = end ? n - 2 : 1;
      const E = r.pts[i], Q = r.pts[j];
      // End at the clipped area boundary: it continues outside the scene, so no joint and no soft end
      if (Math.max(Math.abs(E[0]), Math.abs(E[1])) > half - 25) { r.ends[end] = 'edge'; continue; }
      let dx = E[0] - Q[0], dz = E[1] - Q[1];
      const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l; // Exit direction from the end
      const o = nearestOther(r, E[0], E[1], i);
      if (!o || o.d > reach) continue;
      const touch = o.r.width / 2 + 0.7;
      if (o.d <= touch) { r.ends[end] = 'joint'; joined++; continue; }
      // Extend forward only (<= 55 deg): never cross a median towards the opposite carriageway
      const fx = (o.P[0] - E[0]) / o.d, fz = (o.P[1] - E[1]) / o.d;
      if (fx * dx + fz * dz < Math.cos(THREE.MathUtils.degToRad(55))) continue;
      const m = Math.max(1, Math.round(o.d / step)), add = [];
      for (let k = 1; k <= m; k++) add.push([E[0] + (o.P[0] - E[0]) * (k / m), E[1] + (o.P[1] - E[1]) * (k / m)]);
      ext.push({ r, end, add });
      r.ends[end] = 'joint'; extended++;
    }
  }
  for (const { r, end, add } of ext) {
    if (end) r.pts.push(...add); else r.pts.unshift(...add.reverse());
    r._fr = null;
  }
  return { joined, extended };
}

// Round asphalt disc at a meeting point (fills the triangular gaps between segments meeting at an angle)
function junctionDisc(road, end) {
  const n = road.pts.length, i = end ? n - 1 : 0;
  const [cx, cz] = road.pts[i], y = road.ys[i] + liftOf(road) - 0.004;
  const R = road.width / 2, seg = 20;
  const pos = [cx, y, cz], uv = [0.3, (cx + cz) / V_PERIOD], idx = [];
  for (let k = 0; k <= seg; k++) {
    const a = (k / seg) * Math.PI * 2, x = cx + Math.cos(a) * R, z = cz + Math.sin(a) * R;
    pos.push(x, y, z);
    // Sample the texture band between the edge line and the centre line (no markings), with world coordinates
    uv.push(0.3 + 0.12 * Math.cos(a), (cx + cz) / V_PERIOD + 0.05 * Math.sin(a));
    if (k) idx.push(0, k + 1, k);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return faceUp(g, idx);
}

// Free end: asphalt half-disc + smooth ramp down to the real ground surface (instead of a cut edge)
function endCap(road, end, heightAt) {
  const n = road.pts.length, i = end ? n - 1 : 0, j = end ? n - 2 : 1;
  const [cx, cz] = road.pts[i], Q = road.pts[j];
  let dx = cx - Q[0], dz = cz - Q[1];
  const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
  const nx = dz, nz = -dx; // right
  const w = road.width / 2, y = road.ys[i] + liftOf(road), su = ASPHALT_U.shoulder, seg = 14;
  // Three rings: asphalt edge (w) -> shoulder end (w+0.7) -> ground surface (w+4)
  const rings = [[w, 0, su], [w + 0.7, -0.14, 0], [w + 4, null, 0]];
  const pos = [cx, y, cz], uv = [0.5, 0], idx = [];
  const C = seg + 1;
  rings.forEach(([r, dy], ri) => {
    for (let k = 0; k <= seg; k++) {
      const a = -Math.PI / 2 + (k / seg) * Math.PI; // From the right, across the front, to the left
      const s1 = Math.sin(a), c1 = Math.cos(a);
      const x = cx + (dx * c1 - nx * s1) * r, z = cz + (dz * c1 - nz * s1) * r;
      const yy = dy === null ? Math.min(y - 0.14, heightAt(x, z) + 0.03) : y + dy;
      pos.push(x, yy, z);
      const uu = ri === 0 ? 0.5 - (0.5 - su) * s1 : 0.5 - 0.5 * s1; // Right of the road = high u, as on the ribbon
      uv.push(Math.min(1, Math.max(0, uu)), (r * c1) / V_PERIOD);
    }
  });
  for (let k = 0; k < seg; k++) idx.push(0, 1 + k, 2 + k);
  for (let ri = 0; ri < 2; ri++) for (let k = 0; k < seg; k++) {
    const a = 1 + ri * C + k, b = a + 1, d = a + C, e = d + 1;
    idx.push(a, d, b, b, d, e);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return faceUp(g, idx);
}

// Makes sure faces point up (flips the triangle order if needed)
function faceUp(g, idx) {
  g.computeVertexNormals();
  const nrm = g.attributes.normal;
  let up = 0; for (let k = 0; k < nrm.count; k++) up += nrm.getY(k);
  if (up < 0) { idx.reverse(); g.setIndex(idx); g.computeVertexNormals(); }
  return g;
}

// ---------- Medians: finding the two parallel, opposite carriageways of a dual road ----------
// Adds road.median[i] = { side, half, yMid, partner } or null to every road
export function findMedians(roads) {
  const cand = roads.filter((r) => r.kind === 'asphalt' && r.oneway && r.rank >= 3 && r.pts.length > 3);
  const cell = 25, grid = new Map();
  cand.forEach((r, ri) => { r._fr = r._fr || frames(r.pts); r.pts.forEach((p, i) => {
    const k = Math.floor(p[0] / cell) + ',' + Math.floor(p[1] / cell);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(ri, i);
  }); });
  for (const A of roads) A.median = null;
  cand.forEach((A, ai) => {
    const med = new Array(A.pts.length).fill(null);
    A.pts.forEach((P, i) => {
      const f = A._fr[i], cx = Math.floor(P[0] / cell), cz = Math.floor(P[1] / cell);
      let best = null;
      for (let gx = -2; gx <= 2; gx++) for (let gz = -2; gz <= 2; gz++) {
        const l = grid.get(cx + gx + ',' + (cz + gz));
        if (!l) continue;
        for (let k = 0; k < l.length; k += 2) {
          if (l[k] === ai) continue;
          const B = cand[l[k]], j = l[k + 1], Q = B.pts[j], g = B._fr[j];
          if (f.tx * g.tx + f.tz * g.tz > -0.75) continue;          // Must run the opposite way
          const dx = Q[0] - P[0], dz = Q[1] - P[1];
          const along = dx * f.tx + dz * f.tz, perp = dx * f.nx + dz * f.nz;
          if (Math.abs(along) > 4) continue;
          const gap = Math.abs(perp) - A.width / 2 - B.width / 2;
          if (gap < 0.5 || gap > 40) continue;
          if (!best || Math.abs(perp) < best.d) best = { d: Math.abs(perp), side: Math.sign(perp), half: gap / 2, yMid: (A.ys[i] + liftOf(A) + B.ys[j] + liftOf(B)) / 2, partner: l[k], self: ai };
        }
      }
      med[i] = best;
    });
    // Close short gaps and drop very short segments
    for (let i = 1; i < med.length - 1; i++) if (!med[i] && med[i - 1] && (med[i + 1] || (i + 2 < med.length && med[i + 2]))) med[i] = { ...med[i - 1] };
    let s = -1;
    for (let i = 0; i <= med.length; i++) {
      const ok = i < med.length && med[i] && (s < 0 || med[i].side === med[s].side);
      if (ok && s < 0) s = i;
      if (!ok && s >= 0) { if (i - s < 5) for (let k = s; k < i; k++) med[k] = null; s = med[i] ? i : -1; }
    }
    A.median = med;
  });
}

// Low concrete kerb + gravel fill between the carriageway edge and the centre line
function medianGeos(road) {
  const curb = [], gravel = [];
  if (!road.median) return { curb, gravel };
  const w = road.width / 2, ys = road.ys, lift = liftOf(road), med = road.median;
  const pt = (i, P, f, o, y) => ({ x: P[0] + f.nx * med[i].side * o, y, z: P[1] + f.nz * med[i].side * o });
  let s = -1;
  for (let i = 0; i <= med.length; i++) {
    const ok = i < med.length && med[i];
    if (ok && s < 0) s = i;
    if (!ok && s >= 0) {
      const i0 = s, i1 = i - 1; s = -1;
      const cw = (k) => Math.min(0.3, med[k].half);       // Kerb stone width
      curb.push(strip(road, [
        (k, P, f, d) => ({ ...pt(k, P, f, w - 0.02, ys[k] + lift - 0.04), u: d / 2, v: 0 }),
        (k, P, f, d) => ({ ...pt(k, P, f, w - 0.02, ys[k] + lift + 0.2), u: d / 2, v: 0.6 }),
        (k, P, f, d) => ({ ...pt(k, P, f, w + cw(k), ys[k] + lift + 0.2), u: d / 2, v: 1 }),
      ], i0, i1));
      if (med[i0].half > 0.35) {
        const gp = (o, yf) => (k, P, f) => { const q = pt(k, P, f, o(k), yf(k)); return { ...q, u: q.x / 1.2, v: q.z / 1.2 }; };
        gravel.push(strip(road, [
          gp((k) => w + cw(k), (k) => ys[k] + lift + 0.17),
          gp((k) => w + med[k].half + 0.05, (k) => med[k].yMid + 0.17),
        ], i0, i1));
      }
    }
  }
  return { curb: curb.filter(Boolean), gravel: gravel.filter(Boolean) };
}

export function buildRoads(roads, { driftAlpha, sandTex, heightAt }) {
  const group = new THREE.Group();
  group.name = 'roads';
  const asphalt = roads.filter((r) => r.kind === 'asphalt' && r.pts.length > 1);
  const tracks = roads.filter((r) => r.kind === 'track' && r.pts.length > 1);
  const disposables = [];
  findMedians(roads);
  const add = (geo, mat, { shadow = true } = {}) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    group.add(mesh);
    disposables.push(geo, mat);
    return mesh;
  };

  // --- PBR asphalt (gravel, cracks, tyre marks, faded markings, sand at the edges) ---
  if (asphalt.length) {
    const A = asphaltSet();
    const parts = asphalt.map((r) => ribbon(r));
    // Junction joins + soft ends for free ends
    for (const r of asphalt) for (const end of [0, 1]) {
      const kind = r.ends?.[end];
      if (kind === 'joint') parts.push(junctionDisc(r, end));
      else if (kind === 'free' && heightAt) parts.push(endCap(r, end, heightAt));
    }
    add(mergeGeos(parts), new THREE.MeshStandardMaterial({
      map: A.map, normalMap: A.normalMap, normalScale: new THREE.Vector2(0.9, 0.9), roughnessMap: A.roughnessMap, roughness: 1, metalness: 0,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    }));
  }
  if (tracks.length) {
    const t = trackTexture();
    add(mergeGeos(tracks.map((r) => ribbon(r))), new THREE.MeshStandardMaterial({ map: t, roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
    disposables.push(t);
  }

  // --- Sandy fade on both sides of paved roads ---
  if (asphalt.length && heightAt) {
    const fr = [];
    for (const r of asphalt) for (const side of [-1, 1]) {
      const g = fringe(r, side, heightAt, r.median ? (i, sd) => r.median[i] && r.median[i].side === sd : null);
      (Array.isArray(g) ? g : [g]).forEach((x) => x && fr.push(x));
    }
    if (fr.length) {
      const sand = sandTex.clone(); sand.repeat.set(1, 1); sand.needsUpdate = true;
      add(mergeGeos(fr), new THREE.MeshStandardMaterial({
        color: 0xe0c69c, map: sand, alphaMap: fringeAlpha(), transparent: true, depthWrite: false, roughness: 1, metalness: 0,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      }));
      disposables.push(sand);
    }
  }

  // --- Medians: low concrete kerb filled with gravel ---
  const curbs = [], gravels = [];
  for (const r of asphalt) { const m = medianGeos(r); curbs.push(...m.curb); gravels.push(...m.gravel); }
  if (curbs.length) add(mergeGeos(curbs), new THREE.MeshStandardMaterial({ map: concreteMap(), roughness: 0.85, metalness: 0 }));
  if (gravels.length) {
    const G = gravelSet();
    add(mergeGeos(gravels), new THREE.MeshStandardMaterial({ map: G.map, normalMap: G.normalMap, roughness: 0.95, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
  }

  // --- Drifting sand layer on the asphalt (recedes through alphaTest) ---
  let driftMesh = null;
  if (asphalt.length) {
    const geo = mergeGeos(asphalt.map((r) => ribbon(r, { lift: liftOf(r) + 0.04, onlyCore: true, vScale: 500 })));
    driftAlpha.texture.wrapT = THREE.RepeatWrapping;
    sandTex.repeat.set(2, 120);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xe3c9a2, map: sandTex, alphaMap: driftAlpha.texture, alphaTest: 0.5, roughness: 1,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    });
    driftMesh = new THREE.Mesh(geo, mat);
    driftMesh.receiveShadow = true;
    group.add(driftMesh);
    disposables.push(geo, mat, sandTex);
  }

  return {
    group, driftMesh,
    // Note: shared textures (materials.js) are not disposed because they are cached for reuse
    dispose() { disposables.forEach((d) => d.dispose()); },
  };
}

// ---------- Road clearance ----------
// Returns isClear(x, z): false if the point is closer than minAsphalt to any asphalt edge (or minTrack to a dirt track)
// or inside a median. Must be called after buildRoads (so road.median is computed).
export function makeClearance(roads, { minAsphalt = 3.5, minTrack = 1.5 } = {}) {
  const cell = 20, grid = new Map();
  roads.forEach((r, ri) => { r._fr = r._fr || frames(r.pts); r.pts.forEach((p, i) => {
    const k = Math.floor(p[0] / cell) + ',' + Math.floor(p[1] / cell);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(ri, i);
  }); });
  const reach = Math.ceil(30 / cell); // Enough for the widest median (40 m / 2) + half the road width
  return (x, z) => {
    const cx = Math.floor(x / cell), cz = Math.floor(z / cell);
    for (let a = -reach; a <= reach; a++) for (let b = -reach; b <= reach; b++) {
      const l = grid.get(cx + a + ',' + (cz + b));
      if (!l) continue;
      for (let k = 0; k < l.length; k += 2) {
        const r = roads[l[k]], i = l[k + 1], P = r.pts[i];
        const dx = x - P[0], dz = z - P[1], d = Math.hypot(dx, dz);
        const w = r.width / 2;
        if (d - w < (r.kind === 'track' ? minTrack : minAsphalt)) {
          // Exact check by perpendicular distance (points are 3 m apart, so the nearest point may be to the side)
          const f = r._fr[i], perp = Math.abs(dx * f.nx + dz * f.nz), along = Math.abs(dx * f.tx + dz * f.tz);
          if (along <= 2 && perp - w < (r.kind === 'track' ? minTrack : minAsphalt)) return false;
          if (d - w < (r.kind === 'track' ? minTrack : minAsphalt) * 0.8) return false;
        }
        const m = r.median && r.median[i];
        if (m) {
          const f = r._fr[i], side = dx * f.nx + dz * f.nz, along = Math.abs(dx * f.tx + dz * f.tz);
          // Inside the median: on the median side, between this carriageway edge and the opposite one
          if (along <= 2.5 && Math.sign(side) === m.side && Math.abs(side) > w - 0.5 && Math.abs(side) < w + m.half * 2 + 0.5) return false;
        }
      }
    }
    return true;
  };
}

// ---------- Street lamps along the main roads ----------
// On the median: a double-arm pole every 40 m. Two-way roads: a single-arm pole on the right side every 45 m.
export function roadLamps(roads, { max = 1600 } = {}) {
  const idx = roadIndex(roads, 25);
  const items = [];
  const deg = (r) => (r * 180) / Math.PI;
  const clear = (x, z) => idx.nearest(x, z).edge > 0.6;
  for (const r of roads) {
    if (r.kind !== 'asphalt' || r.rank < 3 || r.pts.length < 3) continue;
    const fr = r._fr || (r._fr = frames(r.pts)), w = r.width / 2;
    let since = 999;
    for (let i = 0; i < r.pts.length; i++) {
      since += i ? Math.hypot(r.pts[i][0] - r.pts[i - 1][0], r.pts[i][1] - r.pts[i - 1][1]) : 0;
      const m = r.median && r.median[i], f = fr[i], P = r.pts[i];
      if (m) {
        if (m.self > m.partner || m.half * 2 < 1.0 || since < 40) continue;   // Only one side of a dual road gets poles
        const o = w + m.half;
        items.push({ type: 'lamp_double', x: P[0] + f.nx * m.side * o, z: P[1] + f.nz * m.side * o, rot: deg(Math.atan2(-f.nz, f.nx)), source: 'road' });
        since = 0;
      } else if (!r.oneway && since >= 45) {
        const o = w + 1.7, x = P[0] + f.nx * o, z = P[1] + f.nz * o;
        if (!clear(x, z)) continue;
        items.push({ type: 'lamp_post', x, z, rot: deg(Math.atan2(f.nz, -f.nx)), source: 'road' });
        since = 0;
      }
      if (items.length >= max) return items;
    }
  }
  return items;
}

// Sand mound spots on road shoulders on the windward side
export function moundSpots(roads, heightAt, count = 320) {
  const asphalt = roads.filter((r) => r.kind === 'asphalt' && r.pts.length > 2);
  const total = asphalt.reduce((a, r) => a + r.pts.length, 0);
  const spots = [];
  if (!total) return spots;
  for (let i = 0; i < count; i++) {
    const rr = (k) => hash2(i, k, 7);
    let pick = Math.floor(rr(1) * total), road;
    for (road of asphalt) { if (pick < road.pts.length) break; pick -= road.pts.length; }
    const k = Math.max(1, Math.min(road.pts.length - 2, pick));
    const a = road.pts[k - 1], b = road.pts[k + 1];
    let tx = b[0] - a[0], tz = b[1] - a[1];
    const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    let nx = -tz, nz = tx;
    if (nx * WIND_FROM[0] + nz * WIND_FROM[1] < 0) { nx = -nx; nz = -nz; }
    const onRoad = rr(2) < 0.35;
    const off = road.width / 2 + (onRoad ? -1.8 - rr(3) * 1.5 : 0.8 + rr(3) * 4);
    const x = road.pts[k][0] + nx * off, z = road.pts[k][1] + nz * off;
    const y = onRoad ? road.ys[k] + 0.1 + road.rank * 0.012 : heightAt(x, z);
    spots.push({
      onRoad,
      pos: new THREE.Vector3(x, y, z),
      quat: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-tz, tx) + (rr(4) - 0.5) * 0.5),
      scale: new THREE.Vector3(1.8 + rr(5) * 2.5, (onRoad ? 0.16 : 0.35) + rr(6) * 0.35, 1.0 + rr(7) * 1.6),
    });
  }
  return spots;
}
