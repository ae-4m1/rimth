// Structures: OSM buildings + structures detected in the image, with grainy plaster walls, reflective glass windows, roof parapets, corrugated metal sheds and walls.
import * as THREE from 'three';
import { hash2 } from './noise.js';
import { wallSet, shedSet, roofMap, PLASTER_UV } from './materials.js';

// ---------- Simple (non-indexed) geometry builder with position / normal / uv / color attributes ----------
class Builder {
  constructor() { this.p = []; this.n = []; this.uv = []; this.c = []; }
  tri(a, b, c, ua, ub, uc, col) {
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let nx = ab[1] * ac[2] - ab[2] * ac[1], ny = ab[2] * ac[0] - ab[0] * ac[2], nz = ab[0] * ac[1] - ab[1] * ac[0];
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    for (const [v, u] of [[a, ua], [b, ub], [c, uc]]) {
      this.p.push(v[0], v[1], v[2]); this.n.push(nx, ny, nz); this.uv.push(u[0], u[1]); this.c.push(col.r, col.g, col.b);
    }
  }
  // Quad p0..p3 (counter-clockwise seen from the face side); want: required normal direction to fix the order
  quad(p0, p1, p2, p3, u0, u1, u2, u3, col, want) {
    if (want) {
      const ab = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], ac = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
      const n = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
      if (n[0] * want[0] + n[1] * want[1] + n[2] * want[2] < 0) { [p1, p3] = [p3, p1]; [u1, u3] = [u3, u1]; }
    }
    this.tri(p0, p1, p2, u0, u1, u2, col); this.tri(p0, p2, p3, u0, u2, u3, col);
  }
  geometry(g, col, uvFn) { // Merge ready-made BufferGeometry
    const ng = g.index ? g.toNonIndexed() : g;
    const P = ng.attributes.position, N = ng.attributes.normal, UV = ng.attributes.uv;
    for (let i = 0; i < P.count; i++) {
      this.p.push(P.getX(i), P.getY(i), P.getZ(i)); this.n.push(N.getX(i), N.getY(i), N.getZ(i));
      const u = uvFn(P.getX(i), P.getY(i), P.getZ(i), i, UV); this.uv.push(u[0], u[1]); this.c.push(col.r, col.g, col.b);
    }
  }
  build() {
    if (!this.p.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.computeBoundingSphere();
    return g;
  }
}

// Common Emirati plaster colours (multiplied with the wall texture)
const PALETTE = [0xf1e6d2, 0xe9d7b8, 0xdcc49e, 0xf4efe6, 0xe6d0b0, 0xd9bd97, 0xefe2cc].map((h) => new THREE.Color(h));
const SHED = [0xd8d6d0, 0xc9c2b4, 0xb9b8b2, 0xd2c6ae].map((h) => new THREE.Color(h));

const signedArea = (pts) => { let a = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };

// Offset a polygon inwards by d (limited miter joins)
function inset(pts, d) {
  const n = pts.length, out = [];
  for (let i = 0; i < n; i++) {
    const p = pts[(i - 1 + n) % n], c = pts[i], q = pts[(i + 1) % n];
    const e1 = norm2([c[0] - p[0], c[1] - p[1]]), e2 = norm2([q[0] - c[0], q[1] - c[1]]);
    // Outward normal (-dz, dx) for a polygon with negative area
    const n1 = [-e1[1], e1[0]], n2 = [-e2[1], e2[0]];
    let b = norm2([n1[0] + n2[0], n1[1] + n2[1]]);
    const cos = b[0] * n1[0] + b[1] * n1[1];
    const k = Math.min(3, 1 / Math.max(0.33, cos));
    out.push([c[0] - b[0] * d * k, c[1] - b[1] * d * k]);
  }
  return out;
}
const norm2 = (v) => { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; };

function cleanPoly(pts) {
  let p = pts.slice();
  if (p.length > 3 && Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]) < 0.05) p.pop();
  p = p.filter((v, i) => { const q = p[(i + 1) % p.length]; return Math.hypot(v[0] - q[0], v[1] - q[1]) > 0.05; });
  if (p.length < 3) return null;
  if (signedArea(p) > 0) p.reverse(); // Normalise the winding: negative area => outward normal (-dz, dx)
  return p;
}

// Building: walls with windows (UV: 3 m per unit horizontally, one storey per unit vertically) + parapet + roof + water tank / air conditioners
function addBuilding(W, R, pts, height, heightAt, seed, { parapet = 0.9, shed = false } = {}) {
  const poly = cleanPoly(pts);
  if (!poly) return;
  let gmin = Infinity, gmax = -Infinity;
  for (const [x, z] of poly) { const h = heightAt(x, z); gmin = Math.min(gmin, h); gmax = Math.max(gmax, h); }
  const base = gmin - 0.4, g0 = gmax + 0.05;           // Base sunk slightly below the lowest point
  const top = g0 + height;
  const floors = Math.max(1, Math.round(height / 3.3)), fh = height / floors;
  const pal = shed ? SHED : PALETTE;
  const col = pal[Math.floor(hash2(seed, 1, 9) * pal.length)].clone().multiplyScalar(0.94 + 0.08 * hash2(seed, 2, 9));
  const bay = shed ? 4 : 3 + hash2(seed, 3, 9) * 0.8;    // Unit width (varies between buildings to avoid repetition)
  const uOff = hash2(seed, 4, 9);
  const P = shed ? null : PLASTER_UV;
  // Outer walls
  let run = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const out = [-(b[1] - a[1]) / L, 0, (b[0] - a[0]) / L];
    const u0 = uOff + run / bay, u1 = uOff + (run + L) / bay;
    const vb = (base - g0) / fh;
    W.quad([a[0], base, a[1]], [b[0], base, b[1]], [b[0], top, b[1]], [a[0], top, a[1]],
      [u0, vb], [u1, vb], [u1, floors], [u0, floors], col, out);
    if (parapet > 0) {
      const pv = (t) => P ? [P.u0 + (P.u1 - P.u0) * t, P.v0] : [t, 0];
      const pv1 = (t) => P ? [P.u0 + (P.u1 - P.u0) * t, P.v1] : [t, 0.25];
      W.quad([a[0], top, a[1]], [b[0], top, b[1]], [b[0], top + parapet, b[1]], [a[0], top + parapet, a[1]],
        pv(0), pv(1), pv1(1), pv1(0), col, out);
    }
    run += L;
  }
  // Parapet: inner face + top cap
  if (parapet > 0) {
    const inn = inset(poly, 0.22);
    const capCol = col.clone().multiplyScalar(1.04);
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length], ia = inn[i], ib = inn[(i + 1) % poly.length];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const inward = [(b[1] - a[1]) / L, 0, -(b[0] - a[0]) / L];
      const pu = (t, v) => P ? [P.u0 + (P.u1 - P.u0) * t, P.v0 + (P.v1 - P.v0) * v] : [t, v * 0.25];
      W.quad([ia[0], top, ia[1]], [ib[0], top, ib[1]], [ib[0], top + parapet, ib[1]], [ia[0], top + parapet, ia[1]], pu(0, 0), pu(1, 0), pu(1, 1), pu(0, 1), col.clone().multiplyScalar(0.9), inward);
      W.quad([a[0], top + parapet, a[1]], [b[0], top + parapet, b[1]], [ib[0], top + parapet, ib[1]], [ia[0], top + parapet, ia[1]], pu(0, 0), pu(1, 0), pu(1, 0.2), pu(0, 0.2), capCol, [0, 1, 0]);
    }
  }
  // Roof (texture repeats every 6 m)
  const shape = new THREE.Shape(poly.map(([x, z]) => new THREE.Vector2(x, -z)));
  const rg = new THREE.ShapeGeometry(shape);
  rg.rotateX(-Math.PI / 2);
  rg.translate(0, top + 0.02, 0);
  R.geometry(rg, shed ? new THREE.Color(0xc8c6c0) : new THREE.Color(0xf2efe8).multiplyScalar(0.92 + 0.08 * hash2(seed, 5, 9)), (x, y, z) => [x / 6, z / 6]);
  rg.dispose();
  // Roof equipment for houses: water tank and air-conditioning units
  if (!shed) {
    const area = -signedArea(poly);
    let cx = 0, cz = 0; for (const [x, z] of poly) { cx += x; cz += z; } cx /= poly.length; cz /= poly.length;
    if (area > 50) {
      const tank = new THREE.CylinderGeometry(0.55, 0.55, 1.1, 10); tank.translate(cx + (hash2(seed, 6, 9) - 0.5) * 2, top + 0.6, cz + (hash2(seed, 7, 9) - 0.5) * 2);
      R.geometry(tank, new THREE.Color(0xf6f6f3), () => [0.1, 0.1]); tank.dispose();
      const nAc = 1 + Math.floor(hash2(seed, 8, 9) * Math.min(4, area / 60));
      for (let k = 0; k < nAc; k++) {
        const ac = new THREE.BoxGeometry(0.9, 0.7, 0.6);
        ac.rotateY(hash2(seed, 20 + k, 9) * 3);
        ac.translate(cx + (hash2(seed, 10 + k, 9) - 0.5) * Math.sqrt(area) * 0.5, top + 0.37, cz + (hash2(seed, 30 + k, 9) - 0.5) * Math.sqrt(area) * 0.5);
        R.geometry(ac, new THREE.Color(0xd8d8d4), () => [0.3, 0.3]); ac.dispose();
      }
    }
  }
}

export function rectCorners(cx, cz, len, wid, ang) {
  const ux = Math.cos(ang), uz = Math.sin(ang), vx = -uz, vz = ux;
  const a = len / 2, b = wid / 2;
  return [[cx + ux * a + vx * b, cz + uz * a + vz * b], [cx - ux * a + vx * b, cz - uz * a + vz * b],
    [cx - ux * a - vx * b, cz - uz * a - vz * b], [cx + ux * a - vx * b, cz + uz * a - vz * b]];
}

/**
 * @param osmBuildings [{pts:[[x,z]], levels?, height?}]
 * @param detected     [{x, z, len, wid, ang, area}] structures detected in the image (local metres)
 * @param walls        [{pts:[[x,z]]}] OSM walls
 * @returns THREE.Group (plastered houses with windows, metal sheds, roofs) or null
 */
export function buildStructures({ osmBuildings = [], detected = [], walls = [], heightAt }) {
  const houses = new Builder(), sheds = new Builder(), roofs = new Builder();
  osmBuildings.forEach((b, i) => {
    const h = b.height || (b.levels ? b.levels * 3.3 : 3.6 + hash2(i, 0, 3) * 3);
    addBuilding(houses, roofs, b.pts, h, heightAt, i);
  });
  detected.forEach((s, i) => {
    const shed = s.area > 400;
    const h = shed ? 5.5 + hash2(i, 1, 4) : s.area > 120 ? 3.6 + hash2(i, 1, 4) * 3 : 3.2;
    addBuilding(shed ? sheds : houses, roofs, rectCorners(s.x, s.z, s.len, s.wid, s.ang), h, heightAt, 1000 + i, shed ? { parapet: 0, shed: true } : {});
  });
  // Boundary walls: plaster + top cap
  const wallCol = new THREE.Color(0xe2cfac);
  for (const w of walls) {
    for (let i = 0; i < w.pts.length - 1; i++) {
      const [ax, az] = w.pts[i], [bx, bz] = w.pts[i + 1];
      const L = Math.hypot(bx - ax, bz - az);
      if (L < 0.3) continue;
      const box = new THREE.BoxGeometry(L + 0.3, 2.4, 0.3);
      box.translate(0, 1.0, 0);
      box.rotateY(Math.atan2(-(bz - az), bx - ax));
      box.translate((ax + bx) / 2, Math.min(heightAt(ax, az), heightAt(bx, bz)), (az + bz) / 2);
      const P = PLASTER_UV;
      houses.geometry(box, wallCol, (x, y, z, k, uvs) => [P.u0 + (P.u1 - P.u0) * uvs.getX(k), P.v0 + (P.v1 - P.v0) * uvs.getY(k)]);
      box.dispose();
    }
  }
  const group = new THREE.Group();
  group.name = 'structures';
  const W = wallSet(), S = shedSet();
  const add = (b, mat) => {
    const g = b.build(); if (!g) return;
    const m = new THREE.Mesh(g, mat);
    m.castShadow = m.receiveShadow = true;
    group.add(m);
  };
  add(houses, new THREE.MeshStandardMaterial({ map: W.map, normalMap: W.normalMap, roughnessMap: W.roughnessMap, metalnessMap: W.metalnessMap, roughness: 1, metalness: 1, vertexColors: true }));
  add(sheds, new THREE.MeshStandardMaterial({ map: S.map, normalMap: S.normalMap, roughness: 0.55, metalness: 0.6, vertexColors: true }));
  add(roofs, new THREE.MeshStandardMaterial({ map: roofMap(), roughness: 0.92, metalness: 0, vertexColors: true }));
  if (!group.children.length) return null;
  group.userData.dispose = () => group.children.forEach((m) => { m.geometry.dispose(); m.material.dispose(); });
  return group;
}

// Turns fence lines into panel items every 4 m (drawn with the palm_fence model)
export function fenceItems(lines, step = 4) {
  const items = [];
  for (const l of lines) {
    for (let i = 0; i < l.pts.length - 1; i++) {
      const [ax, az] = l.pts[i], [bx, bz] = l.pts[i + 1];
      const L = Math.hypot(bx - ax, bz - az);
      const n = Math.max(1, Math.round(L / step));
      const rot = (Math.atan2(-(bz - az), bx - ax) * 180) / Math.PI;
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n;
        items.push({ type: 'palm_fence', x: ax + (bx - ax) * t, z: az + (bz - az) * t, rot, scale: Math.min(1.25, L / n / 4), source: 'osm' });
      }
    }
  }
  return items;
}
