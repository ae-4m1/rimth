// Procedural textures drawn on a canvas: sand grains, wind ripples (normal map), and the sand-drift mask on the road.
import * as THREE from 'three';
import { fbm, mulberry32 } from './noise.js';

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

// Sand grain texture (light, almost neutral; the actual sand colour comes from the terrain vertex colours)
export function makeSandMap(size = 512) {
  const c = canvas(size, size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const rnd = mulberry32(3);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const blotch = fbm(u * 8, v * 8, 3, 9, 8);
      const grain = rnd() - 0.5;
      const sparkle = rnd() > 0.997 ? 0.12 : 0;
      const val = 0.84 + 0.12 * blotch + 0.1 * grain + sparkle;
      const i = (y * size + x) * 4;
      img.data[i] = Math.min(255, val * 255);
      img.data[i + 1] = Math.min(255, val * 0.965 * 255);
      img.data[i + 2] = Math.min(255, val * 0.92 * 255);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

// Normal map for wind-made sand ripples (tileable)
export function makeRippleNormal(size = 256) {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const warp = fbm(u * 4, v * 4, 3, 21, 4);
      const phase = 2 * Math.PI * (7 * u + 0.9 * warp + 0.15 * Math.sin(2 * Math.PI * 2 * v));
      // Asymmetric ripple (sharp crest and gentle side), as in real sand ripples
      const s = 0.5 + 0.5 * Math.sin(phase);
      h[y * size + x] = Math.pow(s, 1.6) + 0.15 * fbm(u * 16, v * 16, 2, 5, 16);
    }
  }
  const c = canvas(size, size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const at = (x, y) => h[((y + size) % size) * size + ((x + size) % size)];
  const k = 2.2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * k;
      const dy = (at(x, y + 1) - at(x, y - 1)) * k;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      img.data[i] = ((-dx / len) * 0.5 + 0.5) * 255;
      img.data[i + 1] = ((dy / len) * 0.5 + 0.5) * 255;
      img.data[i + 2] = ((1 / len) * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = 8;
  return tex;
}

// Sand drift mask over the road: U across the road (0 = west / windward side), V along it.
// Also returns threshold(coverage), which turns the wanted coverage share into an alphaTest value.
export function makeDriftAlpha(w = 128, h = 2048) {
  const c = canvas(w, h);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h);
  const vals = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = x / (w - 1), v = y / h;
      const n = fbm(u * 5, v * 260, 4, 33);
      const tongues = fbm(u * 1.5, v * 60, 3, 44); // Sand tongues stretching across the road
      const windward = 1 - u; // Sand is denser on the west side
      // Nearness to the outer edge: sand recedes from the middle first and stays against the edges until the last years
      const edge = Math.pow(1 - Math.min(u, 1 - u) * 2, 1.6);
      let a = 0.3 * n + 0.18 * tongues + 0.2 * windward * windward + 0.6 * edge;
      a = Math.min(1, Math.max(0, a));
      vals[y * w + x] = a;
      const i = (y * w + x) * 4;
      const b = a * 255;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = b;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;

  const sorted = Array.from(vals).sort((a, b) => a - b);
  const threshold = (coverage) => {
    const q = Math.min(sorted.length - 1, Math.max(0, Math.floor((1 - coverage) * sorted.length)));
    return Math.max(0.002, sorted[q]);
  };
  return { texture: tex, threshold };
}
