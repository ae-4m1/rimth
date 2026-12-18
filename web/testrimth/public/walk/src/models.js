// Loads Blender models (glTF/GLB with Draco compression) + procedural fallback models that work at once.
// Every model is turned into "parts" [{geometry, material}] with baked transforms, to be drawn with InstancedMesh.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from './noise.js';
import * as VEG from './vegetation.js';

export const MODEL_TYPES = ['ghaf', 'samr', 'arta', 'flower', 'palm_fence', 'road_segment', 'palm', 'lamp_post', 'lamp_double', 'shrub', 'pebbles'];
export const MODEL_LABELS = {
  ghaf: 'شجرة الغاف',
  samr: 'شجرة السمر',
  arta: 'شجيرة الأرطى',
  flower: 'بقعة نباتات مزهرة محلية',
  palm_fence: 'مصدّ سعف النخيل',
  road_segment: 'مقطع الطريق',
  palm: 'نخلة (مكتشفة من الصورة)',
  lamp_post: 'عمود إنارة (ذراع واحد)',
  lamp_double: 'عمود إنارة للجزيرة الوسطى (ذراعان)',
  shrub: 'شجيرة جافة',
  pebbles: 'حصى متناثر',
};

export function createLoader(decoderPath = 'https://www.gstatic.com/draco/versioned/decoders/1.5.7/') {
  const draco = new DRACOLoader();
  draco.setDecoderPath(decoderPath);
  const loader = new GLTFLoader();
  loader.setDRACOLoader(draco);
  return loader;
}

// Tries to load models/<type>.glb; if missing, falls back to the procedural model.
// Real sizes in metres (1:1 with the 1.7 m eye height): height at year 5 for the plan species, panel height above the sand for the
// palm-frond windbreak. Every model, procedural or loaded from a .glb file, is fitted to these heights so the scene is to scale.
export const REAL_HEIGHT = { ghaf: 7.0, samr: 4.5, arta: 1.6, flower: 0.6, palm_fence: 1.45 };
const Y_ONLY = new Set(['palm_fence']);   // a windbreak panel keeps its 4 m plan width; only its height is fitted
function fitHeight(type, parts) {
  const H = REAL_HEIGHT[type]; if (!H || !parts.length) return parts;
  let top = -Infinity, bottom = Infinity;
  for (const p of parts) { p.geometry.computeBoundingBox(); top = Math.max(top, p.geometry.boundingBox.max.y); bottom = Math.min(bottom, p.geometry.boundingBox.min.y); }
  const h = top - Math.min(0, bottom); if (!(h > 0)) return parts;
  const k = H / h, m = Y_ONLY.has(type) ? new THREE.Matrix4().makeScale(1, k, 1) : new THREE.Matrix4().makeScale(k, k, k);
  return parts.map((p) => { const g = p.geometry.clone(); g.applyMatrix4(m); g.computeBoundingBox(); g.computeBoundingSphere(); return { geometry: g, material: p.material }; });
}
export function realHeightOf(type, parts) {   // measured height of fitted parts (used by the size check)
  let top = 0; for (const p of parts) { p.geometry.computeBoundingBox(); top = Math.max(top, p.geometry.boundingBox.max.y); } return top;
}

export async function loadModel(type, loader, base = 'models/') {
  const url = `${base}${type}.glb`;
  try {
    const head = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    const ct = head.headers.get('content-type') || '';
    if (head.ok && !ct.includes('text/html')) {
      const gltf = await loader.loadAsync(url);
      const parts = partsFromObject(gltf.scene);
      if (parts.length) return { parts: fitHeight(type, parts), source: 'blender', url };
      console.warn(`[models] ${url} لا يحتوي على Mesh — سيُستخدم البديل`);
    }
  } catch (err) {
    console.warn(`[models] تعذّر تحميل ${url}:`, err);
  }
  return { parts: fitHeight(type, FALLBACKS[type]()), source: 'fallback' };
}

// Bakes the transforms of every mesh in the model and groups the parts by material.
export function partsFromObject(root) {
  root.updateMatrixWorld(true);
  const list = [];
  root.traverse((o) => {
    if (!o.isMesh || o.isSkinnedMesh) return;
    const material = Array.isArray(o.material) ? o.material[0] : o.material;
    const geometry = o.geometry.clone();
    geometry.applyMatrix4(o.matrixWorld);
    list.push({ geometry, material });
  });
  return mergeByMaterial(list);
}

function mergeByMaterial(list) {
  const groups = new Map();
  for (const { geometry, material } of list) {
    if (!groups.has(material)) groups.set(material, []);
    groups.get(material).push(geometry);
  }
  const parts = [];
  for (const [material, geos] of groups) {
    // Unify shared attributes so the geometries can be merged
    const names = Object.keys(geos[0].attributes).filter((a) => geos.every((g) => g.attributes[a]));
    const norm = geos.map((g) => {
      const ng = g.index ? g.toNonIndexed() : g;
      for (const a of Object.keys(ng.attributes)) if (!names.includes(a)) ng.deleteAttribute(a);
      ng.morphAttributes = {};
      return ng;
    });
    const merged = norm.length === 1 ? norm[0] : mergeGeometries(norm, false);
    if (!merged) continue;
    if (!merged.attributes.normal) merged.computeVertexNormals();
    merged.computeBoundingSphere();
    parts.push({ geometry: merged, material });
  }
  return parts;
}

// ---------- Fallback models (low poly): sizes in metres, origin at the base, +Y up ----------
const std = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.95, metalness: 0, flatShading: true, ...extra });

function place(geo, { pos = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1] } = {}) {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(...pos),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot, 'YXZ')),
    new THREE.Vector3(...scale),
  );
  return geo.applyMatrix4(m);
}

// Branch starting at a point and extending a given length with tilt and yaw
function branch(r0, r1, len, from, tilt, yaw, seg = 5) {
  const g = new THREE.CylinderGeometry(r1, r0, len, seg);
  g.translate(0, len / 2, 0);
  g.applyMatrix4(new THREE.Matrix4().makeRotationZ(tilt));
  g.applyMatrix4(new THREE.Matrix4().makeRotationY(yaw));
  g.translate(...from);
  return g;
}

function ghaf() {
  const rnd = mulberry32(11);
  const bark = std(0x5a4332), leaf = std(0x6c7c43), leafDark = std(0x56663a);
  const L = [];
  L.push({ geometry: place(new THREE.CylinderGeometry(0.22, 0.4, 3.0, 7), { pos: [0, 1.5, 0], rot: [0, 0, 0.05] }), material: bark });
  for (let i = 0; i < 4; i++) {
    const yaw = i * Math.PI / 2 + rnd() * 0.6;
    L.push({ geometry: branch(0.16, 0.08, 2.4, [0, 2.6, 0], 0.75 + rnd() * 0.2, yaw), material: bark });
  }
  // Wide drooping crown
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + rnd() * 0.4;
    const r = 1.4 + rnd() * 1.2;
    const s = 1.3 + rnd() * 0.8;
    L.push({
      geometry: place(new THREE.IcosahedronGeometry(s, 0), { pos: [Math.cos(a) * r, 4.3 + rnd() * 1.3, Math.sin(a) * r], scale: [1, 0.7, 1] }),
      material: i % 3 ? leaf : leafDark,
    });
  }
  L.push({ geometry: place(new THREE.IcosahedronGeometry(1.9, 0), { pos: [0, 6.0, 0], scale: [1.1, 0.6, 1.1] }), material: leaf });
  for (let i = 0; i < 6; i++) {
    const a = rnd() * Math.PI * 2, r = 2.4 + rnd() * 0.8;
    L.push({ geometry: place(new THREE.IcosahedronGeometry(0.8, 0), { pos: [Math.cos(a) * r, 3.6 + rnd() * 0.5, Math.sin(a) * r], scale: [0.7, 1.3, 0.7] }), material: leafDark });
  }
  return mergeByMaterial(L);
}

function samr() {
  const rnd = mulberry32(23);
  const bark = std(0x4e3b2c), leaf = std(0x7f8c44);
  const L = [];
  L.push({ geometry: place(new THREE.CylinderGeometry(0.14, 0.24, 1.5, 6), { pos: [0, 0.75, 0] }), material: bark });
  for (let i = 0; i < 3; i++) {
    L.push({ geometry: branch(0.12, 0.06, 2.6, [0, 1.4, 0], 0.55 + rnd() * 0.15, i * 2.1 + rnd() * 0.4), material: bark });
  }
  // The flat umbrella crown typical of samr
  L.push({ geometry: place(new THREE.CylinderGeometry(3.0, 2.3, 0.6, 9), { pos: [0, 3.85, 0] }), material: leaf });
  for (let i = 0; i < 3; i++) {
    const a = i * 2.1 + 0.5;
    L.push({ geometry: place(new THREE.IcosahedronGeometry(1.4, 0), { pos: [Math.cos(a) * 1.5, 3.6, Math.sin(a) * 1.5], scale: [1.5, 0.35, 1.5] }), material: leaf });
  }
  return mergeByMaterial(L);
}

function arta() {
  const rnd = mulberry32(37);
  const stem = std(0x7a6047), leaf = std(0x9ba266), tip = std(0xb79a7a);
  const L = [];
  for (let i = 0; i < 10; i++) {
    const yaw = rnd() * Math.PI * 2, tilt = 0.25 + rnd() * 0.5, len = 1.0 + rnd() * 0.5;
    L.push({ geometry: branch(0.05, 0.02, len, [0, 0, 0], tilt, yaw, 4), material: stem });
    const tx = Math.sin(tilt) * len, ty = Math.cos(tilt) * len;
    L.push({
      geometry: place(new THREE.IcosahedronGeometry(0.32 + rnd() * 0.2, 0), { pos: [Math.cos(yaw) * tx * -1, ty, Math.sin(yaw) * tx], scale: [0.9, 1.5, 0.9] }),
      material: i % 4 ? leaf : tip,
    });
  }
  L.push({ geometry: place(new THREE.IcosahedronGeometry(0.6, 0), { pos: [0, 0.55, 0], scale: [1.2, 0.9, 1.2] }), material: leaf });
  return mergeByMaterial(L);
}

function palmFence() {
  const rnd = mulberry32(51);
  const post = std(0x6b4a2b), frondA = std(0xb38f57), frondB = std(0x9c7a46);
  const L = [];
  for (const x of [-2, 0]) L.push({ geometry: place(new THREE.CylinderGeometry(0.06, 0.08, 1.45, 6), { pos: [x, 0.725, 0] }), material: post });
  for (const y of [0.3, 1.1]) L.push({ geometry: place(new THREE.BoxGeometry(4, 0.06, 0.06), { pos: [0, y, 0] }), material: post });
  const n = 34;
  for (let i = 0; i < n; i++) {
    const h = 1.32 + (rnd() - 0.5) * 0.16;
    const x = -2 + ((i + 0.5) * 4) / n + (rnd() - 0.5) * 0.04;
    L.push({
      geometry: place(new THREE.BoxGeometry(0.1, h, 0.025), { pos: [x, h / 2 + 0.02, i % 2 ? 0.05 : -0.05], rot: [(rnd() - 0.5) * 0.08, 0, (rnd() - 0.5) * 0.1] }),
      material: i % 3 ? frondA : frondB,
    });
  }
  return mergeByMaterial(L);
}

function roadSegment() {
  const asphalt = new THREE.MeshStandardMaterial({ color: 0x3b3936, roughness: 0.92, metalness: 0 });
  const shoulder = new THREE.MeshStandardMaterial({ color: 0x8c7a62, roughness: 1, metalness: 0 });
  const paint = new THREE.MeshStandardMaterial({ color: 0xf2efe6, roughness: 0.7, metalness: 0 });
  const yellow = new THREE.MeshStandardMaterial({ color: 0xe7b53a, roughness: 0.7, metalness: 0 });
  const L = [];
  L.push({ geometry: place(new THREE.BoxGeometry(8, 0.12, 10.02), { pos: [0, 0.06, 0] }), material: asphalt });
  for (const x of [-4.6, 4.6]) L.push({ geometry: place(new THREE.BoxGeometry(1.2, 0.08, 10.02), { pos: [x, 0.04, 0] }), material: shoulder });
  L.push({ geometry: place(new THREE.BoxGeometry(0.15, 0.01, 3), { pos: [0, 0.125, 0] }), material: paint });
  L.push({ geometry: place(new THREE.BoxGeometry(0.15, 0.01, 10.02), { pos: [3.75, 0.125, 0] }), material: paint });
  L.push({ geometry: place(new THREE.BoxGeometry(0.15, 0.01, 10.02), { pos: [-3.75, 0.125, 0] }), material: yellow });
  return mergeByMaterial(L);
}

// Date palm: slightly curved ringed trunk + crown of arched fronds (height ~8 m)
function palm() {
  const rnd = mulberry32(61);
  const trunk = std(0x7a5f43), ring = std(0x6a5039), frond = std(0x5f7a35, { side: THREE.DoubleSide }), frondDry = std(0x8f8a48, { side: THREE.DoubleSide });
  const L = [];
  const H = 7.2;
  for (let i = 0; i < 9; i++) {
    const y0 = (i / 9) * H, h = H / 9, r = 0.24 - i * 0.008;
    L.push({ geometry: place(new THREE.CylinderGeometry(r * 0.92, r, h * 1.02, 7), { pos: [Math.sin(i * 0.25) * 0.08, y0 + h / 2, 0] }), material: i % 2 ? ring : trunk });
  }
  const top = [Math.sin(9 * 0.25) * 0.08, H, 0];
  const n = 18;
  for (let i = 0; i < n; i++) {
    const yaw = (i / n) * Math.PI * 2 + rnd() * 0.2;
    const droop = i % 3 === 0 ? 0.25 : i % 3 === 1 ? 0.65 : 1.05; // Layers: upper, horizontal, drooping
    const len = 3.6 + rnd() * 0.8;
    // Frond = tapered arched sheet of 4 segments
    const pts = [];
    for (let k = 0; k <= 4; k++) {
      const t = k / 4;
      const ang = droop + t * 0.9;
      pts.push([Math.sin(ang) * len * t, Math.cos(ang) * len * t * 0.55]);
    }
    const pos = [];
    for (let k = 0; k < 4; k++) {
      const w0 = 0.55 * (1 - k / 4), w1 = 0.55 * (1 - (k + 1) / 4);
      const [a0, b0] = pts[k], [a1, b1] = pts[k + 1];
      pos.push(a0, b0, -w0, a1, b1, -w1, a0, b0, w0, a1, b1, -w1, a1, b1, w1, a0, b0, w0);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Array((pos.length / 3) * 2).fill(0), 2));
    g.computeVertexNormals();
    L.push({ geometry: place(g, { pos: top, rot: [0, yaw, 0] }), material: droop > 1 ? frondDry : frond });
  }
  L.push({ geometry: place(new THREE.IcosahedronGeometry(0.45, 0), { pos: [top[0], H - 0.1, 0], scale: [1, 0.8, 1] }), material: frondDry });
  return mergeByMaterial(L);
}

// Road street lamp: 9 m pole + arm + lit head
function lampPost() {
  const metal = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.5, metalness: 0.7 });
  const light = new THREE.MeshStandardMaterial({ color: 0xfff1d0, emissive: 0xffe3a0, emissiveIntensity: 0.6, roughness: 0.4 });
  const L = [];
  L.push({ geometry: place(new THREE.CylinderGeometry(0.3, 0.35, 0.5, 8), { pos: [0, 0.25, 0] }), material: metal });
  L.push({ geometry: place(new THREE.CylinderGeometry(0.07, 0.12, 9, 8), { pos: [0, 4.5, 0] }), material: metal });
  L.push({ geometry: place(new THREE.CylinderGeometry(0.05, 0.05, 1.8, 6), { pos: [0.85, 8.9, 0], rot: [0, 0, Math.PI / 2 - 0.15] }), material: metal });
  L.push({ geometry: place(new THREE.BoxGeometry(0.7, 0.12, 0.28), { pos: [1.7, 8.95, 0] }), material: light });
  return mergeByMaterial(L);
}

// The new realistic models (vegetation.js); the old low-poly ones stay for reference (...LowPoly)
const real = (fn) => () => mergeByMaterial(fn());
export const LOW_POLY = { ghaf, samr, arta, palm, lamp_post: lampPost };
export const FALLBACKS = {
  ghaf: real(VEG.ghaf), samr: real(VEG.samr), arta: real(VEG.arta), palm: real(VEG.palm),
  lamp_post: real(VEG.lampPost), lamp_double: real(VEG.lampDouble), shrub: real(VEG.shrub), pebbles: real(VEG.pebbles), flower: real(VEG.flower),
  palm_fence: palmFence, road_segment: roadSegment,
};
