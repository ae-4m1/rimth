// Realistic procedural models of plants and street lamps (instead of Blender files).
// Crowns: overlapping transparent leaf cards (alpha cards) + dark volume blobs inside them, with "spherical" normals for soft lighting.
// Trunks: tapered tubes along winding curves. Every part carries color + uv so it can be merged by material and drawn with InstancedMesh.
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from './noise.js';
import { leafAtlas, barkMap, palmFrondMap, palmTrunkMap } from './materials.js';

let M = null;
function mats() {
  if (M) return M;
  const leaf = leafAtlas();
  M = {
    foliage: new THREE.MeshStandardMaterial({ map: leaf, vertexColors: true, alphaTest: 0.38, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 0.9, metalness: 0 }),
    volume: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 }),
    bark: new THREE.MeshStandardMaterial({ map: barkMap(), vertexColors: true, roughness: 1, metalness: 0 }),
    frond: new THREE.MeshStandardMaterial({ map: palmFrondMap(), vertexColors: true, alphaTest: 0.4, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 0.85, metalness: 0 }),
    ptrunk: new THREE.MeshStandardMaterial({ map: palmTrunkMap(), vertexColors: true, roughness: 1, metalness: 0 }),
    stone: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, flatShading: true }),
    metal: new THREE.MeshStandardMaterial({ color: 0xb4b8bc, roughness: 0.38, metalness: 0.85 }),
    led: new THREE.MeshStandardMaterial({ color: 0xf4f1e8, emissive: 0xfff0d0, emissiveIntensity: 0.35, roughness: 0.3, metalness: 0.1 }),
  };
  return M;
}

// ---------- Geometry tools ----------
function setColor(g, c) {
  const n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  return g;
}
const col = (hex, k = 1) => new THREE.Color(hex).multiplyScalar(k);
const jitter = (c, rnd, amt = 0.12, warm = 0.06) => {
  const k = 1 + (rnd() - 0.5) * amt, w = (rnd() - 0.5) * warm;
  return new THREE.Color(c.r * k * (1 + w), c.g * k, c.b * k * (1 - w * 1.5));
};

// Tapered tube along a curve (trunk / branch)
function taperTube(points, r0, r1, segs = 8, radial = 6, color = col(0xffffff)) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  const len = curve.getLength();
  const fr = curve.computeFrenetFrames(segs, false);
  const pos = [], nor = [], uv = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, P = curve.getPointAt(t), r = r0 + (r1 - r0) * t;
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const N = fr.normals[i].clone().multiplyScalar(Math.cos(a)).add(fr.binormals[i].clone().multiplyScalar(Math.sin(a)));
      pos.push(P.x + N.x * r, P.y + N.y * r, P.z + N.z * r);
      nor.push(N.x, N.y, N.z);
      uv.push(j / radial, (t * len) / 1.5);
    }
  }
  for (let i = 0; i < segs; i++) for (let j = 0; j < radial; j++) {
    const a = i * (radial + 1) + j, b = a + radial + 1;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return setColor(g, color);
}

// Points of a winding curve from a to b
function crooked(a, b, rnd, n = 4, wob = 0.25) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, w = i === 0 || i === n ? 0 : wob;
    pts.push([a[0] + (b[0] - a[0]) * t + (rnd() - 0.5) * w, a[1] + (b[1] - a[1]) * t + (rnd() - 0.5) * w * 0.5, a[2] + (b[2] - a[2]) * t + (rnd() - 0.5) * w]);
  }
  return pts;
}

// Leaf card: rectangle with an atlas region, normals pointing out from the crown centre (soft lighting)
const UV_LEAF = [0, 0, 0.5, 1], UV_TWIG = [0.5, 0, 1, 1];
function card(w, h, region, pos, euler, color, center, normalBlend = 0.8, pivotBottom = false) {
  const g = new THREE.PlaneGeometry(w, h);
  if (pivotBottom) g.translate(0, h / 2, 0);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, region[0] + uv.getX(i) * (region[2] - region[0]), region[1] + uv.getY(i) * (region[3] - region[1]));
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...pos), new THREE.Quaternion().setFromEuler(euler), new THREE.Vector3(1, 1, 1)));
  if (center) {
    const p = g.attributes.position, n = g.attributes.normal, v = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < p.count; i++) {
      v.set(p.getX(i) - center[0], (p.getY(i) - center[1]) * 1.3, p.getZ(i) - center[2]).normalize().multiplyScalar(normalBlend)
        .add(new THREE.Vector3(n.getX(i), n.getY(i), n.getZ(i)).multiplyScalar(1 - normalBlend)).addScaledVector(up, 0.25).normalize();
      n.setXYZ(i, v.x, v.y, v.z);
    }
  }
  return setColor(g, color);
}

// Organic volume blob (fills the crown from inside and stops too much see-through)
function blob(r, pos, scale, color, rnd) {
  let g = new THREE.IcosahedronGeometry(r, 0);
  g.deleteAttribute('uv'); g.deleteAttribute('normal');
  g = mergeVertices(g);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const k = 0.78 + rnd() * 0.4;
    p.setXYZ(i, p.getX(i) * k * scale[0], p.getY(i) * k * scale[1], p.getZ(i) * k * scale[2]);
  }
  g.translate(...pos);
  g.computeVertexNormals();
  g = g.toNonIndexed();
  return setColor(g, color);
}

// Leaf cluster around centre c
function clump(L, c, r, n, rnd, base, center, { flat = 0, region = UV_LEAF } = {}) {
  const m = mats();
  for (let k = 0; k < n; k++) {
    const a = rnd() * Math.PI * 2, d = Math.pow(rnd(), 0.7) * r * 0.55;
    const pos = [c[0] + Math.cos(a) * d, c[1] + (rnd() - 0.5) * r * (0.6 - flat * 0.45), c[2] + Math.sin(a) * d];
    const e = flat
      ? new THREE.Euler(-Math.PI / 2 + (rnd() - 0.5) * 0.9, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.6, 'YXZ')
      : new THREE.Euler((rnd() - 0.5) * Math.PI, rnd() * Math.PI * 2, (rnd() - 0.5) * Math.PI, 'YXZ');
    const s = r * (1.0 + rnd() * 0.5);
    L.push({ geometry: card(s, s, region, pos, e, jitter(base, rnd, 0.22, 0.12), center), material: m.foliage });
  }
  // Small inner blob in the colour of shaded leaves (fills gaps without showing as a polygon)
  L.push({ geometry: blob(r * 0.36, c, [1, flat ? 0.5 : 0.8, 1], base.clone().multiplyScalar(0.5), rnd), material: m.volume });
}

function finish(L) {
  // Grouping by material (the actual merge is in models.js)
  return L;
}

// ---------- Ghaf (Prosopis cineraria) ~7 m: twisted trunk, branching limbs, wide drooping grey-olive crown ----------
export function ghaf(seed = 11) {
  const rnd = mulberry32(seed), m = mats(), L = [];
  const barkC = col(0x8f7a66);
  const leafC = col(0x9d9f7e);              // Dusty grey-olive
  const center = [0, 4.9, 0];
  const top = [0.15, 2.4, 0.05];
  L.push({ geometry: taperTube([[0, -0.2, 0], [0.12, 0.8, 0.06], [-0.06, 1.6, 0.12], top], 0.36, 0.22, 8, 7, barkC), material: m.bark });
  const limbs = 5;
  for (let i = 0; i < limbs; i++) {
    const yaw = (i / limbs) * Math.PI * 2 + rnd() * 0.7;
    const R = 2.0 + rnd() * 0.9, Y = 4.2 + rnd() * 1.1;
    const end = [Math.cos(yaw) * R, Y, Math.sin(yaw) * R];
    const pts = crooked(top, end, rnd, 4, 0.45);
    L.push({ geometry: taperTube(pts, 0.19, 0.07, 7, 5, barkC), material: m.bark });
    // Secondary branch going outwards and down (the droop)
    const mid = pts[2];
    const yaw2 = yaw + (rnd() - 0.5) * 0.9, R2 = R + 0.9 + rnd() * 0.7;
    const end2 = [Math.cos(yaw2) * R2, Y - 0.5 - rnd() * 0.8, Math.sin(yaw2) * R2];
    L.push({ geometry: taperTube(crooked(mid, end2, rnd, 3, 0.3), 0.08, 0.03, 5, 4, barkC), material: m.bark });
    clump(L, end, 1.55 + rnd() * 0.3, 16, rnd, leafC, center);
    clump(L, end2, 1.25 + rnd() * 0.25, 12, rnd, leafC, center);
  }
  clump(L, [0, 6.1, 0], 1.8, 18, rnd, leafC, center);
  clump(L, [0.6, 5.5, -0.8], 1.5, 12, rnd, leafC, center);
  return finish(L);
}

// ---------- Samr (Acacia tortilis) ~4.5 m: low winding branching and a flat umbrella crown ----------
export function samr(seed = 23) {
  const rnd = mulberry32(seed), m = mats(), L = [];
  const barkC = col(0x7a6656), leafC = col(0xa2a578);
  const center = [0, 3.9, 0];
  const fork = [0.05, 0.9, 0];
  L.push({ geometry: taperTube([[0, -0.15, 0], [0.08, 0.45, 0.04], fork], 0.2, 0.15, 4, 6, barkC), material: m.bark });
  for (let i = 0; i < 3; i++) {
    const yaw = i * 2.1 + rnd() * 0.5;
    const end = [Math.cos(yaw) * (1.5 + rnd() * 0.5), 3.5 + rnd() * 0.3, Math.sin(yaw) * (1.5 + rnd() * 0.5)];
    const pts = crooked(fork, end, rnd, 4, 0.5);
    L.push({ geometry: taperTube(pts, 0.13, 0.05, 7, 5, barkC), material: m.bark });
    for (let k = 0; k < 2; k++) {
      const y2 = yaw + (k ? 0.6 : -0.6) + (rnd() - 0.5) * 0.3;
      const e2 = [Math.cos(y2) * (2.5 + rnd() * 0.5), 3.85 + rnd() * 0.25, Math.sin(y2) * (2.5 + rnd() * 0.5)];
      L.push({ geometry: taperTube(crooked(pts[3], e2, rnd, 3, 0.25), 0.05, 0.02, 4, 4, barkC), material: m.bark });
    }
  }
  // Flat crown layer
  for (let k = 0; k < 13; k++) {
    const a = (k / 13) * Math.PI * 2 + rnd() * 0.4, d = k < 3 ? rnd() * 0.8 : 1.3 + rnd() * 1.4;
    clump(L, [Math.cos(a) * d, 3.95 + rnd() * 0.35, Math.sin(a) * d], 1.35 + rnd() * 0.3, 11, rnd, leafC, center, { flat: 1 });
  }
  return finish(L);
}

// ---------- Arta (Calligonum) ~1.6 m: thin jointed grey-green twigs, almost leafless ----------
export function arta(seed = 37) {
  const rnd = mulberry32(seed), m = mats(), L = [];
  const twigC = col(0xb3b98a), tipC = col(0xc79a7a);
  for (let k = 0; k < 26; k++) {
    const yaw = rnd() * Math.PI * 2, tilt = (rnd() - 0.5) * 0.9;
    const s = 1.0 + rnd() * 0.6;
    L.push({ geometry: card(s * 0.9, s, UV_TWIG, [(rnd() - 0.5) * 0.3, -0.05, (rnd() - 0.5) * 0.3], new THREE.Euler(tilt, yaw, 0, 'YXZ'), jitter(k % 6 ? twigC : tipC, rnd, 0.2, 0.1), [0, 0.6, 0], 0.6, true), material: m.foliage });
  }
  // outer ring of low twig bundles leaning outwards: Calligonum spreads wider than it is tall (crown about 1.6 times its height)
  for (let k = 0; k < 14; k++) {
    const yaw = (k / 14) * Math.PI * 2 + rnd() * 0.3, r = 0.55 + rnd() * 0.45, s = 0.8 + rnd() * 0.4;
    L.push({ geometry: card(s, s * 0.75, UV_TWIG, [Math.cos(yaw) * r, -0.05, -Math.sin(yaw) * r], new THREE.Euler((rnd() < 0.5 ? -1 : 1) * (0.55 + rnd() * 0.35), yaw + Math.PI / 2, 0, 'YXZ'), jitter(k % 5 ? twigC : tipC, rnd, 0.2, 0.1), [0, 0.45, 0], 0.6, true), material: m.foliage });
  }
  L.push({ geometry: blob(0.22, [0, 0.25, 0], [1.2, 0.8, 1.2], twigC.clone().multiplyScalar(0.55), rnd), material: m.volume });
  return finish(L);
}

// ---------- Small dry shrub at tree bases ----------
export function shrub(seed = 41) {
  const rnd = mulberry32(seed), m = mats(), L = [];
  const dry = col(0xb59c78), grey = col(0x9f9a84);
  for (let k = 0; k < 11; k++) {
    const s = 0.5 + rnd() * 0.35;
    L.push({ geometry: card(s * 1.1, s, UV_TWIG, [(rnd() - 0.5) * 0.25, -0.03, (rnd() - 0.5) * 0.25], new THREE.Euler((rnd() - 0.5) * 1.0, rnd() * Math.PI * 2, 0, 'YXZ'), jitter(k % 3 ? dry : grey, rnd, 0.25, 0.1), [0, 0.3, 0], 0.5, true), material: m.foliage });
  }
  return finish(L);
}

// ---------- Native flowering patch (stand-in for the flower layer: hommaid, nuwair, qahwiyan, khuzama, raqib, arfaj) ----------
// a low leafy cushion with small blossoms in mixed colours (red, orange-yellow, pink, violet, white), about 0.6 m tall
export function flower(seed = 53) {
  const rnd = mulberry32(seed), m = mats(), L = [];
  const leaf = col(0x7d8f4e), dry = col(0x9c9a6a), BL = [0xe63946, 0xffd60a, 0xff70a6, 0x9d4edd, 0xffffff, 0xff9f1c].map(col);
  for (let k = 0; k < 14; k++) {
    const s = 0.45 + rnd() * 0.3;
    L.push({ geometry: card(s * 1.2, s, UV_TWIG, [(rnd() - 0.5) * 0.35, -0.03, (rnd() - 0.5) * 0.35], new THREE.Euler((rnd() - 0.5) * 1.1, rnd() * Math.PI * 2, 0, 'YXZ'), jitter(k % 4 ? leaf : dry, rnd, 0.2, 0.1), [0, 0.28, 0], 0.5, true), material: m.foliage });
  }
  L.push({ geometry: blob(0.28, [0, 0.16, 0], [1.4, 0.55, 1.4], leaf.clone().multiplyScalar(0.6), rnd), material: m.volume });
  for (let k = 0; k < 34; k++) {   // blossoms on the top and outer surface of the cushion
    const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * 0.42, y = 0.32 + (0.42 - r) * 0.5 + rnd() * 0.08;
    L.push({ geometry: blob(0.045 + rnd() * 0.03, [Math.cos(a) * r, y, Math.sin(a) * r], [1, 0.7, 1], BL[k % BL.length].clone(), rnd), material: m.volume });
  }
  return finish(L);
}

// ---------- Scattered gravel and small stones ----------
export function pebbles(seed = 43) {
  const rnd = mulberry32(seed), m = mats(), L = [];
  const tones = [0x9c8a74, 0x80705f, 0xb5a189, 0x6f655b, 0xa38763];
  for (let k = 0; k < 16; k++) {
    const r = 0.05 + rnd() ** 2 * 0.2, a = rnd() * Math.PI * 2, d = 0.25 + rnd() * 1.4;
    let g = new THREE.DodecahedronGeometry(r, 0);
    g.scale(1 + rnd() * 0.4, 0.45 + rnd() * 0.3, 1);
    g.rotateY(rnd() * 3);
    g.translate(Math.cos(a) * d, r * 0.15, Math.sin(a) * d);
    L.push({ geometry: setColor(g, jitter(col(tones[k % tones.length]), rnd, 0.2, 0.05)), material: m.stone });
  }
  return finish(L);
}

// ---------- Date palm ~7.5 m: trunk with frond-base pattern + crown of arched feathery fronds ----------
export function palm(seed = 61) {
  const rnd = mulberry32(seed), m = mats(), L = [];
  const H = 7.2, lean = 0.25;
  const trunkPts = [[0, -0.2, 0], [lean * 0.2, 2.4, 0], [lean * 0.6, 4.8, 0.05], [lean, H, 0.1]];
  L.push({ geometry: taperTube(trunkPts, 0.27, 0.21, 6, 7, col(0xcab9a0)), material: m.ptrunk });
  const top = [lean, H, 0.1];
  const green = col(0xa9c27a), dry = col(0xc9b27a);
  const n = 21;
  for (let i = 0; i < n; i++) {
    const tier = i % 3; // 0 upper, 1 horizontal, 2 drooping
    const yaw = (i / n) * Math.PI * 2 + rnd() * 0.25;
    const droop = [0.35, 0.8, 1.25][tier] + rnd() * 0.15;
    const len = 3.4 + rnd() * 1.0 - tier * 0.1;
    const segs = 4, pos = [], uv = [], idx = [];
    for (let k = 0; k <= segs; k++) {
      const t = k / segs, ang = droop + t * t * 1.1;
      const x = Math.sin(ang) * len * t, y = Math.cos(ang) * len * t * 0.6;
      const w = 0.62 * Math.sin(Math.PI * Math.min(1, t * 1.08 + 0.08)) + 0.04;
      const fold = 0.12 * w; // V cross-section
      pos.push(x, y - fold, -w, x, y + 0.02, 0, x, y - fold, w);
      uv.push(0, t, 0.5, t, 1, t);
    }
    for (let k = 0; k < segs; k++) {
      const a = k * 3;
      idx.push(a, a + 3, a + 1, a + 1, a + 3, a + 4, a + 1, a + 4, a + 2, a + 2, a + 4, a + 5);
    }
    let g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    g = g.toNonIndexed();
    g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...top), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)), new THREE.Vector3(1, 1, 1)));
    L.push({ geometry: setColor(g, jitter(tier === 2 && rnd() < 0.6 ? dry : green, rnd, 0.18, 0.1)), material: m.frond });
  }
  // Dry fronds hanging against the trunk (the skirt)
  for (let k = 0; k < 6; k++) {
    const yaw = rnd() * Math.PI * 2;
    L.push({ geometry: card(0.7, 1.6, [0, 0, 1, 1], [top[0] + Math.cos(yaw) * 0.3, H - 1.0, top[2] + Math.sin(yaw) * 0.3], new THREE.Euler(Math.PI + 0.15, yaw, 0, 'YXZ'), jitter(col(0x9c8460), rnd), null), material: m.frond });
  }
  L.push({ geometry: blob(0.42, [top[0], H + 0.05, top[2]], [1, 0.9, 1], col(0x6f6a3a), rnd), material: m.volume });
  return finish(L);
}

// ---------- Modern road lamp: 10 m octagonal tapered pole + curved arm + flat LED head ----------
function lampParts(arms) {
  const m = mats(), L = [];
  const g0 = new THREE.CylinderGeometry(0.28, 0.32, 0.35, 8); g0.translate(0, 0.175, 0);
  L.push({ geometry: g0, material: m.metal });
  const pole = new THREE.CylinderGeometry(0.075, 0.14, 10, 8); pole.translate(0, 5.2, 0);
  L.push({ geometry: pole, material: m.metal });
  for (const s of arms) {
    const pts = [[0, 9.6, 0], [s * 0.35, 10.15, 0], [s * 1.0, 10.35, 0], [s * 1.75, 10.32, 0]];
    const tube = taperTube(pts, 0.055, 0.04, 8, 6);
    tube.deleteAttribute('color'); tube.deleteAttribute('uv');
    L.push({ geometry: tube.toNonIndexed(), material: m.metal });
    const head = new THREE.BoxGeometry(0.85, 0.09, 0.34); head.translate(s * 2.1, 10.3, 0);
    L.push({ geometry: head, material: m.metal });
    const lens = new THREE.BoxGeometry(0.7, 0.02, 0.26); lens.translate(s * 2.12, 10.245, 0);
    L.push({ geometry: lens, material: m.led });
  }
  for (const x of L) { x.geometry.deleteAttribute('uv'); if (x.geometry.index) x.geometry = x.geometry.toNonIndexed(); }
  return L;
}
// LED head glow (0 = off by day, 1 = night)
export function setLampGlow(k) {
  const m = mats().led;
  m.emissive.set(k > 0 ? 0xffe2b0 : 0xfff0d0);
  m.emissiveIntensity = k > 0 ? 1.5 + 5 * k : 0.15;
}
export const lampPost = () => lampParts([1]);
export const lampDouble = () => lampParts([1, -1]);
