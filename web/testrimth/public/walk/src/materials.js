// High-resolution procedural textures (canvas) for realism: PBR asphalt, gravel, kerb, bark, leaves, fronds, walls with windows, metal sheets.
// Each texture is created once and cached, because generating it pixel by pixel is relatively costly.
import * as THREE from 'three';
import { hash2, valueNoise, mulberry32 } from './noise.js';

const cache = new Map();
const once = (key, fn) => { if (!cache.has(key)) cache.set(key, fn()); return cache.get(key); };

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

function tex(c, { srgb = true, repeat = true, clampS = false, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = clampS ? THREE.ClampToEdgeWrapping : repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.anisotropy = aniso;
  return t;
}

// Height map (Float32) => tangent-space normal map
function normalFromHeight(hgt, W, H, strength = 2, wrapX = true) {
  const c = canvas(W, H), ctx = c.getContext('2d'), img = ctx.createImageData(W, H);
  const at = (x, y) => {
    x = wrapX ? (x + W) % W : Math.min(W - 1, Math.max(0, x));
    y = (y + H) % H;
    return hgt[y * W + x];
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
    const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
    const l = Math.hypot(dx, dy, 1);
    const i = (y * W + x) * 4;
    img.data[i] = (-dx / l * 0.5 + 0.5) * 255;
    img.data[i + 1] = (dy / l * 0.5 + 0.5) * 255; // The V axis is flipped in the canvas
    img.data[i + 2] = (1 / l * 0.5 + 0.5) * 255;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

// =====================================================================
// Asphalt: U across the whole cross-section (shoulder -> edge -> ... -> edge -> shoulder), V along ASPHALT_PERIOD metres.
// =====================================================================
export const ASPHALT_PERIOD = 10;
export const ASPHALT_U = { shoulder: 0.04 }; // Share of U for each shoulder
export function asphaltSet() {
  return once('asphalt', () => {
    const W = 512, H = 1024;
    const col = new Uint8ClampedArray(W * H * 4), rough = new Uint8ClampedArray(W * H * 4);
    const hgt = new Float32Array(W * H);
    const rnd = mulberry32(7);
    // Cracks: random winding paths (tileable vertically)
    const crack = new Uint8Array(W * H);
    for (let k = 0; k < 7; k++) {
      let x = 40 + rnd() * (W - 80), y = rnd() * H, a = rnd() * Math.PI * 2;
      const len = 80 + rnd() * 260;
      for (let s = 0; s < len; s++) {
        a += (rnd() - 0.5) * 0.6;
        x += Math.cos(a); y += Math.sin(a) * 1.4;
        if (x < 24 || x > W - 24) break;
        const yi = ((Math.round(y) % H) + H) % H, xi = Math.round(x);
        crack[yi * W + xi] = 2; if (rnd() < 0.5) crack[yi * W + xi + 1] = 1;
      }
    }
    const wheel = [0.2, 0.33, 0.67, 0.8]; // Wheel tracks for two lanes
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W, v = y / H, i = y * W + x, p = i * 4;
      const mott = valueNoise(x / 32, y / 32, 3, 32) * 0.6 + valueNoise(x / 8, y / 8, 4, 128) * 0.4; // Mottling (periodic vertically)
      const mottY = valueNoise(x / 64, y / 64, 5, 16);
      const r0 = hash2(x, y, 11);
      // Gravel aggregate in the asphalt mix
      let base = 96 + (mott - 0.5) * 16 + (mottY - 0.5) * 10;   // Asphalt faded by the sun
      let h = r0 * 0.6;
      if (r0 > 0.93) { base += 30 + hash2(x, y, 12) * 45; h += 0.8; }        // Light gravel
      else if (r0 < 0.04) { base -= 18; h -= 0.4; }                           // Dark voids
      let R = base * 1.02, G = base, B = base * 0.96, rg = 0.86;
      // Tyre marks: darker and smoother
      let wt = 0;
      for (const c of wheel) wt = Math.max(wt, Math.exp(-((u - c) ** 2) / 0.0011));
      wt *= 0.75 + 0.25 * valueNoise(x / 6, y / 32, 9, 32);
      R -= 16 * wt; G -= 16 * wt; B -= 15 * wt; rg -= 0.18 * wt; h -= 0.25 * wt;
      // Newer asphalt patches (darker)
      const patch = valueNoise(x / 64, y / 64, 21, 16);
      if (patch > 0.78) { R -= 12; G -= 12; B -= 11; rg -= 0.05; }
      // Cracks
      if (crack[i]) { const k = crack[i] === 2 ? 26 : 14; R -= k; G -= k; B -= k; h -= crack[i] * 1.2; }
      // Faded markings: yellow edge on the left, white on the right, dashed in the middle (3.5 m of every 10 m)
      let paint = 0, pr = 0, pg = 0, pb = 0;
      const line = (c, w) => Math.abs(u - c) < w;
      if (line(0.072, 0.009)) { paint = 1; pr = 222; pg = 178; pb = 70; }
      else if (line(0.928, 0.009) || (line(0.5, 0.008) && v < 0.35)) { paint = 1; pr = 226; pg = 222; pb = 210; }
      if (paint) {
        const fade = 0.5 + 0.35 * valueNoise(x / 4, y / 4, 31, 256) - (hash2(x, y, 33) > 0.82 ? 0.45 : 0) - wt * 0.2;
        const a = Math.max(0, Math.min(0.88, fade));
        R += (pr - R) * a; G += (pg - G) * a; B += (pb - B) * a; rg -= 0.2 * a; h += 0.35 * a;
      }
      // Shoulders: gravel and sand
      const edgeD = Math.min(u, 1 - u);
      if (edgeD < ASPHALT_U.shoulder) {
        const g = 150 + (hash2(x, y, 41) - 0.5) * 60;
        R = g; G = g * 0.86; B = g * 0.66; rg = 0.97; h = hash2(x, y, 42) * 1.2;
      }
      // Fine drifting sand along the asphalt edges (varying width)
      const sandW = ASPHALT_U.shoulder + 0.018 + 0.05 * valueNoise(x / 16, y / 32, 51, 32) ** 2;
      if (edgeD < sandW) {
        const t = Math.min(1, (sandW - edgeD) / 0.035) * (0.7 + 0.3 * hash2(x, y, 52));
        R += (212 - R) * t; G += (178 - G) * t; B += (132 - B) * t; rg += (1 - rg) * t; h = h * (1 - t) + 0.3 * t;
      }
      col[p] = R; col[p + 1] = G; col[p + 2] = B; col[p + 3] = 255;
      const rr = Math.max(0, Math.min(1, rg + (hash2(x, y, 61) - 0.5) * 0.08)) * 255;
      rough[p] = 255; rough[p + 1] = rr; rough[p + 2] = 0; rough[p + 3] = 255;
      hgt[i] = h;
    }
    const cc = canvas(W, H); cc.getContext('2d').putImageData(new ImageData(col, W, H), 0, 0);
    const rc = canvas(W, H); rc.getContext('2d').putImageData(new ImageData(rough, W, H), 0, 0);
    return {
      map: tex(cc, { clampS: true, aniso: 16 }),
      roughnessMap: tex(rc, { srgb: false, clampS: true }),
      normalMap: tex(normalFromHeight(hgt, W, H, 1.0, false), { srgb: false, clampS: true }),
    };
  });
}

// Desert gravel (for the median): tileable, applied in world coordinates every 2 m
export function gravelSet() {
  return once('gravel', () => {
    const N = 256;
    const c = canvas(N, N), ctx = c.getContext('2d');
    ctx.fillStyle = '#b89870'; ctx.fillRect(0, 0, N, N);
    const hgt = new Float32Array(N * N);
    const rnd = mulberry32(3);
    const draw = (x, y, r, fill, hh) => {
      for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) {
        ctx.fillStyle = fill; ctx.beginPath(); ctx.ellipse(x + ox, y + oy, r, r * (0.6 + rnd() * 0.3), rnd() * 3, 0, Math.PI * 2); ctx.fill();
      }
      const R = Math.ceil(r);
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
        const d = Math.hypot(dx, dy) / r; if (d > 1) continue;
        const xx = (Math.round(x) + dx + N) % N, yy = (Math.round(y) + dy + N) % N;
        hgt[yy * N + xx] = Math.max(hgt[yy * N + xx], hh * Math.sqrt(1 - d * d));
      }
    };
    for (let k = 0; k < 900; k++) {
      const t = rnd();
      const shade = t < 0.4 ? [190, 160, 120] : t < 0.7 ? [150, 128, 104] : t < 0.85 ? [120, 100, 84] : [205, 190, 170];
      const j = 0.85 + rnd() * 0.3;
      draw(rnd() * N, rnd() * N, 2 + rnd() * 5, `rgb(${shade[0] * j | 0},${shade[1] * j | 0},${shade[2] * j | 0})`, 1 + rnd());
    }
    return { map: tex(c), normalMap: tex(normalFromHeight(hgt, N, N, 1.4), { srgb: false }) };
  });
}

// Kerb concrete: light grey with mottling and a joint every metre
export function concreteMap() {
  return once('concrete', () => {
    const W = 256, H = 64;
    const c = canvas(W, H), ctx = c.getContext('2d'), img = ctx.createImageData(W, H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4;
      let g = 196 + (valueNoise(x / 16, y / 16, 2, 16) - 0.5) * 30 + (hash2(x, y, 3) - 0.5) * 18;
      if (x % 128 < 2) g -= 50;                       // A joint every metre (U = length / 2 m)
      if (y < 4) g -= 25 * (1 - y / 4);               // Dirt near the ground
      img.data[p] = g; img.data[p + 1] = g * 0.97; img.data[p + 2] = g * 0.92; img.data[p + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return tex(c);
  });
}

// Opacity ramp for the sandy fade beyond the road edge (U: 0 at the shoulder => 1 far away)
export function fringeAlpha() {
  return once('fringe', () => {
    const W = 64, H = 256;
    const c = canvas(W, H), ctx = c.getContext('2d'), img = ctx.createImageData(W, H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const u = x / (W - 1), p = (y * W + x) * 4;
      const n = valueNoise(x / 8, y / 16, 5, 16) * 0.6 + hash2(x, y, 6) * 0.4;
      const a = Math.max(0, Math.min(1, (1 - u) * 1.25 - 0.15 + (n - 0.5) * 0.5));
      img.data[p] = img.data[p + 1] = img.data[p + 2] = a * 255; img.data[p + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    const t = tex(c, { srgb: false });
    t.wrapS = THREE.ClampToEdgeWrapping;
    return t;
  });
}

// =====================================================================
// Plants
// =====================================================================
// Bark with lengthwise cracks (U around the trunk, V along 1.5 m)
export function barkMap() {
  return once('bark', () => {
    const W = 128, H = 256;
    const c = canvas(W, H), ctx = c.getContext('2d'), img = ctx.createImageData(W, H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4;
      const fiss = valueNoise(x / 5 + valueNoise(x / 9, y / 30, 2, 0) * 2, y / 40, 3, 0);
      let g = 150 + (fiss - 0.5) * 110 + (hash2(x, y, 4) - 0.5) * 30;
      if (fiss < 0.3) g -= 55;
      img.data[p] = g; img.data[p + 1] = g * 0.92; img.data[p + 2] = g * 0.84; img.data[p + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return tex(c);
  });
}

// Leaf atlas: left half = cluster of fine feathery leaves (ghaf / samr), right half = bundle of thin twigs (arta / dry shrubs).
// Colours are near white with an olive tint so each card is tinted by its vertex colour.
export function leafAtlas() {
  return once('leaf', () => {
    const W = 512, H = 256;
    const c = canvas(W, H), ctx = c.getContext('2d');
    ctx.clearRect(0, 0, W, H);
    const rnd = mulberry32(17);
    // (a) Leaf cluster
    const cx = 128, cy = 128;
    for (let k = 0; k < 22; k++) { // Thin twigs inside the cluster
      const a = rnd() * Math.PI * 2, l = 40 + rnd() * 70;
      ctx.strokeStyle = `rgba(${90 + rnd() * 30 | 0},${78 + rnd() * 20 | 0},${60},0.9)`; ctx.lineWidth = 1 + rnd();
      ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * 10, cy + Math.sin(a) * 10); ctx.lineTo(cx + Math.cos(a) * l, cy + Math.sin(a) * l); ctx.stroke();
    }
    for (let k = 0; k < 5200; k++) {
      const a = rnd() * Math.PI * 2, rr = Math.pow(rnd(), 0.75) * 116 * (0.75 + 0.25 * valueNoise(Math.cos(a) * 3 + 5, Math.sin(a) * 3 + 5, 7, 0));
      const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr * 0.92;
      const l = 160 + rnd() * 70, t = rnd();
      ctx.fillStyle = `rgb(${l * (0.86 + t * 0.12) | 0},${l | 0},${l * (0.72 + t * 0.12) | 0})`;
      ctx.beginPath(); ctx.ellipse(x, y, 2.6 + rnd() * 2.6, 1.2 + rnd() * 1.0, rnd() * Math.PI, 0, Math.PI * 2); ctx.fill();
    }
    // (b) Twig bundle (roots at the bottom)
    for (let k = 0; k < 70; k++) {
      let x = 384 + (rnd() - 0.5) * 30, y = 252, a = -Math.PI / 2 + (rnd() - 0.5) * 1.5;
      const segs = 6 + rnd() * 8 | 0;
      const l = 200 + rnd() * 50;
      ctx.strokeStyle = `rgb(${l * 0.95 | 0},${l | 0},${l * 0.8 | 0})`;
      for (let s = 0; s < segs; s++) {
        const len = 12 + rnd() * 14;
        const nx = x + Math.cos(a) * len, ny = y + Math.sin(a) * len;
        ctx.lineWidth = Math.max(0.8, 2.6 - s * 0.25);
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(nx, ny); ctx.stroke();
        if (rnd() < 0.35) { // Short side branch
          const b = a + (rnd() < 0.5 ? -1 : 1) * (0.5 + rnd() * 0.5);
          ctx.lineWidth = 0.9; ctx.beginPath(); ctx.moveTo(nx, ny); ctx.lineTo(nx + Math.cos(b) * 14, ny + Math.sin(b) * 14); ctx.stroke();
        }
        x = nx; y = ny; a += (rnd() - 0.5) * 0.5;
        if (x < 262 || x > 506 || y < 4) break;
      }
    }
    const t = tex(c, { repeat: false });
    t.premultiplyAlpha = false;
    return t;
  });
}

// Palm frond: U across the frond (0.5 = midrib), V from the base (0) to the tip (1)
export function palmFrondMap() {
  return once('frond', () => {
    const W = 128, H = 512;
    const c = canvas(W, H), ctx = c.getContext('2d');
    ctx.clearRect(0, 0, W, H);
    const rnd = mulberry32(29);
    // V=0 at the bottom of the canvas (flipY)
    for (let k = 0; k < 120; k++) {
      const v = 0.12 + (k / 120) * 0.86;
      const y = H - v * H;
      const len = (W / 2 - 4) * Math.sin(Math.PI * Math.min(1, v * 1.05)) ** 0.6 * (0.85 + rnd() * 0.15);
      for (const side of [-1, 1]) {
        const l = 150 + rnd() * 60;
        ctx.strokeStyle = `rgb(${l * 0.82 | 0},${l | 0},${l * 0.62 | 0})`;
        ctx.lineWidth = 2.2 + rnd();
        ctx.beginPath(); ctx.moveTo(W / 2, y); ctx.lineTo(W / 2 + side * len, y - len * 0.55); ctx.stroke();
      }
    }
    ctx.strokeStyle = 'rgb(190,180,120)'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(W / 2, H); ctx.lineTo(W / 2, 4); ctx.stroke();
    return tex(c, { repeat: false });
  });
}

// Palm trunk: crossing pattern of old frond bases
export function palmTrunkMap() {
  return once('ptrunk', () => {
    const W = 128, H = 256;
    const c = canvas(W, H), ctx = c.getContext('2d'), img = ctx.createImageData(W, H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4;
      const a = ((x / 16 + y / 22) % 1), b = ((x / 16 - y / 22) % 1 + 1) % 1;
      const ridge = Math.min(Math.abs(a - 0.5), Math.abs(b - 0.5));
      let g = 120 + ridge * 160 + (hash2(x, y, 3) - 0.5) * 30;
      if (ridge < 0.07) g -= 40;
      img.data[p] = g; img.data[p + 1] = g * 0.86; img.data[p + 2] = g * 0.7; img.data[p + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return tex(c);
  });
}

// =====================================================================
// Buildings
// =====================================================================
// Wall unit (3 m wide x one storey): grainy plaster + dark reflective glass window. ORM: G = roughness, B = metalness.
export function wallSet() {
  return once('wall', () => {
    const N = 256;
    const cc = canvas(N, N), oc = canvas(N, N);
    const col = cc.getContext('2d').createImageData(N, N), orm = oc.getContext('2d').createImageData(N, N);
    const hgt = new Float32Array(N * N);
    // Canvas: y=0 at the top (V=1). The window spans V 0.32-0.8 and U 0.28-0.72
    const win = { u0: 0.28, u1: 0.72, v0: 0.32, v1: 0.8 }, fr = 0.018;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const u = (x + 0.5) / N, v = 1 - (y + 0.5) / N, p = (y * N + x) * 4;
      const grain = (hash2(x, y, 5) - 0.5) * 22 + (valueNoise(x / 16, y / 16, 6, 16) - 0.5) * 18;
      let R = 236 + grain, G = 228 + grain, B = 212 + grain, rough = 0.9, metal = 0, h = hash2(x, y, 7) * 0.5;
      if (v < 0.04) { R -= 30; G -= 30; B -= 30; h += 0.6; }                        // Slab / storey edge
      if (v > 0.035 && v < 0.06) h += 1;
      // Dirt below the windows
      const inWinX = u > win.u0 && u < win.u1;
      if (inWinX && v < win.v0 && v > win.v0 - 0.18) { const t = (v - (win.v0 - 0.18)) / 0.18; R -= 18 * t; G -= 20 * t; B -= 22 * t; }
      if (inWinX && v > win.v0 - 0.035 && v < win.v0) { R = G = B = 220; h += 1.5; }  // Window sill
      if (u > win.u0 - fr && u < win.u1 + fr && v > win.v0 - fr && v < win.v1 + fr) {
        const inGlass = inWinX && v > win.v0 && v < win.v1 && Math.abs(u - 0.5) > 0.006;
        if (inGlass) {
          const gy = (v - win.v0) / (win.v1 - win.v0);
          const refl = Math.max(0, 1 - Math.abs((u - win.u0) / (win.u1 - win.u0) + gy * 0.8 - 1) * 3.5) * 0.5;
          R = 28 + gy * 24 + refl * 70; G = 36 + gy * 28 + refl * 72; B = 44 + gy * 34 + refl * 70;
          rough = 0.06; metal = 0.55; h = -1.2;
        } else { R = 168; G = 166; B = 160; rough = 0.35; metal = 0.85; h = 0.2; } // Aluminium frame
      }
      col.data[p] = R; col.data[p + 1] = G; col.data[p + 2] = B; col.data[p + 3] = 255;
      orm.data[p] = 255; orm.data[p + 1] = rough * 255; orm.data[p + 2] = metal * 255; orm.data[p + 3] = 255;
      hgt[(y) * N + x] = h;
    }
    cc.getContext('2d').putImageData(col, 0, 0);
    oc.getContext('2d').putImageData(orm, 0, 0);
    const orm_t = tex(oc, { srgb: false });
    return { map: tex(cc), roughnessMap: orm_t, metalnessMap: orm_t, normalMap: tex(normalFromHeight(hgt, N, N, 1.2), { srgb: false }) };
  });
}

// "Plaster only" area of the wall atlas (for barriers, walls and parapets)
export const PLASTER_UV = { u0: 0.04, u1: 0.22, v0: 0.08, v1: 0.28 };

// Corrugated metal sheets (farm sheds)
export function shedSet() {
  return once('shed', () => {
    const N = 256;
    const cc = canvas(N, N), col = cc.getContext('2d').createImageData(N, N);
    const hgt = new Float32Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const p = (y * N + x) * 4;
      const rib = Math.sin((x / N) * Math.PI * 2 * 16);
      const rust = Math.max(0, valueNoise(x / 16, y / 16, 4, 16) - 0.62) * 2.2 * (1 - y / N * 0.3);
      let g = 205 + rib * 14 + (hash2(x, y, 2) - 0.5) * 10;
      col.data[p] = g - rust * 40 + rust * 20; col.data[p + 1] = g - rust * 70; col.data[p + 2] = g * 0.97 - rust * 100; col.data[p + 3] = 255;
      hgt[y * N + x] = rib;
    }
    cc.getContext('2d').putImageData(col, 0, 0);
    return { map: tex(cc), normalMap: tex(normalFromHeight(hgt, N, N, 1.6), { srgb: false }) };
  });
}

// Concrete roof (water stains and light cracks), repeated every 6 m
export function roofMap() {
  return once('roof', () => {
    const N = 256;
    const c = canvas(N, N), ctx = c.getContext('2d'), img = ctx.createImageData(N, N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const p = (y * N + x) * 4;
      const stain = valueNoise(x / 32, y / 32, 8, 8) * 0.6 + valueNoise(x / 8, y / 8, 9, 32) * 0.4;
      const g = 214 + (stain - 0.5) * 50 + (hash2(x, y, 3) - 0.5) * 16;
      img.data[p] = g; img.data[p + 1] = g * 0.98; img.data[p + 2] = g * 0.94; img.data[p + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return tex(c);
  });
}
