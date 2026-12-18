// Satellite image analysis worker (classic computer vision, no libraries):
//  1) classify each pixel into land-cover layers (sand / slip face / sabkha / road / track / vegetation / structure)
//  2) detect tree and palm crowns (local peaks of the greenness index)
//  3) detect structures (connected components + main direction by PCA)
//  4) linear shape-from-shading (Pentland) to recover fine terrain detail over the sand
// Coordinates: pixel (px, py) <-> local (x = (px/W - 0.5)*size, z = (py/H - 0.5)*size)

const CLASSES = ['sand', 'slipface', 'sabkha', 'road', 'track', 'vegetation', 'structure'];
const SAND = 0, SLIP = 1, SABKHA = 2, ROAD = 3, TRACK = 4, VEG = 5, STRUCT = 6;

self.onmessage = (e) => {
  try {
    const out = analyze(e.data);
    self.postMessage(out, [out.cls.buffer, out.sfs.buffer, out.sandW.buffer, out.crowns.buffer]);
  } catch (err) {
    self.postMessage({ error: err.message || String(err) });
  }
};

function analyze({ rgba, W, H, size, roadMask, buildingMask, hGrid, G, sun, sfsStrength = 1 }) {
  const t0 = performance.now();
  const mpp = size / W;
  const N = W * H;
  const lum = new Float32Array(N), exg = new Float32Array(N), sat = new Float32Array(N);
  for (let i = 0, p = 0; i < N; i++, p += 4) {
    const r = rgba[p] / 255, g = rgba[p + 1] / 255, b = rgba[p + 2] / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    lum[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    sat[i] = mx > 0 ? (mx - mn) / mx : 0;
    exg[i] = (2 * g - r - b) / (r + g + b + 1e-4);
  }

  // ---- Terrain slope from the DEM (to pick out steep dune slip faces) ----
  const gStep = size / (G - 1);
  const slopeAt = (px, py) => {
    const gx = Math.min(G - 2, Math.max(1, Math.round((px / W) * (G - 1))));
    const gz = Math.min(G - 2, Math.max(1, Math.round((py / H) * (G - 1))));
    const dx = (hGrid[gz * G + gx + 1] - hGrid[gz * G + gx - 1]) / (2 * gStep);
    const dz = (hGrid[(gz + 1) * G + gx] - hGrid[(gz - 1) * G + gx]) / (2 * gStep);
    return { s: Math.hypot(dx, dz), dx, dz };
  };

  // ---- 1) First spectral classification ----
  const cls = new Uint8Array(N);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (roadMask[i] === 1) { cls[i] = ROAD; continue; }
    if (roadMask[i] === 2) { cls[i] = TRACK; continue; }
    if (buildingMask[i]) { cls[i] = STRUCT; continue; }
    const L = lum[i], E = exg[i], S = sat[i];
    // Real vegetation is dark (crown + its shadow); light grey-green hard ground is not counted as vegetation
    if ((E > 0.045 && L < 0.42) || (E > 0.0 && L < 0.26) || (L < 0.17 && S < 0.45)) cls[i] = VEG;
    else if (S < 0.13 && L > 0.5) cls[i] = STRUCT;                                          // White/grey surfaces (may be sabkha)
    else cls[i] = SAND;
  }
  majority(cls, W, H, [VEG, STRUCT]);

  // ---- 2) Connected components of light surfaces: small compact structure or wide sabkha ----
  const structures = [];
  const seen = new Uint8Array(N);
  const stack = new Int32Array(N);
  for (let s = 0; s < N; s++) {
    if (cls[s] !== STRUCT || seen[s] || buildingMask[s]) continue;
    let sp = 0, n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
    let minX = W, maxX = 0, minY = H, maxY = 0;
    const pixels = [];
    stack[sp++] = s; seen[s] = 1;
    while (sp) {
      const i = stack[--sp];
      const x = i % W, y = (i / W) | 0;
      pixels.push(i); n++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (x > 0) push(i - 1); if (x < W - 1) push(i + 1); if (y > 0) push(i - W); if (y < H - 1) push(i + W);
    }
    function push(j) { if (!seen[j] && cls[j] === STRUCT && !buildingMask[j]) { seen[j] = 1; stack[sp++] = j; } }
    const area = n * mpp * mpp;
    const cx = sx / n, cy = sy / n;
    const cxx = sxx / n - cx * cx, cyy = syy / n - cy * cy, cxy = sxy / n - cx * cy;
    const ang = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
    const tr = cxx + cyy, det = cxx * cyy - cxy * cxy;
    const l1 = tr / 2 + Math.sqrt(Math.max(0, tr * tr / 4 - det)), l2 = tr / 2 - Math.sqrt(Math.max(0, tr * tr / 4 - det));
    const len = Math.sqrt(12 * Math.max(l1, 0.25)) * mpp, wid = Math.sqrt(12 * Math.max(l2, 0.25)) * mpp;
    const fill = area / Math.max(1, len * wid);
    let relabel;
    if (area > 2500 || len > 90) relabel = SABKHA;                                   // Wide salt flat / hard ground
    else if (area >= 30 && fill > 0.55 && len / Math.max(wid, 0.5) < 6) {             // Compact structure
      structures.push({ cx, cy, len, wid, ang, area });
      relabel = STRUCT;
    } else relabel = SAND;
    if (relabel !== STRUCT) for (const i of pixels) cls[i] = relabel;
  }

  // ---- Slip faces (slope > 18 deg) inside the sand ----
  const slipTan = Math.tan((18 * Math.PI) / 180);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const i = y * W + x;
    if (cls[i] === SAND && slopeAt(x, y).s > slipTan) cls[i] = SLIP;
  }

  // ---- 3) Tree crowns: local peaks of the greenness index, without duplicates ----
  const vi = new Float32Array(N);
  for (let i = 0; i < N; i++) vi[i] = cls[i] === VEG ? Math.max(0, exg[i]) + Math.max(0, 0.35 - lum[i]) : 0;
  const vis = boxBlur(vi, W, H, Math.max(1, Math.round(1 / mpp)));
  const vegMask = new Float32Array(N);
  for (let i = 0; i < N; i++) vegMask[i] = cls[i] === VEG ? 1 : 0;
  const density = boxBlur(vegMask, W, H, Math.max(2, Math.round(10 / mpp)));
  const R = Math.max(2, Math.round(2.2 / mpp));
  const minGap = 4.2 / mpp;
  const cell = Math.ceil(minGap);
  const grid = new Map();
  const crowns = [];
  for (let y = R; y < H - R; y++) for (let x = R; x < W - R; x++) {
    const i = y * W + x;
    const v = vis[i];
    if (v < 0.06 || cls[i] !== VEG) continue;
    let isMax = true;
    for (let dy = -R; dy <= R && isMax; dy++) for (let dx = -R; dx <= R; dx++) {
      if ((dx || dy) && vis[i + dy * W + dx] > v) { isMax = false; break; }
    }
    if (!isMax) continue;
    const gx = Math.floor(x / cell), gy = Math.floor(y / cell);
    let ok = true;
    for (let a = -1; a <= 1 && ok; a++) for (let b = -1; b <= 1; b++) {
      const l = grid.get((gx + a) + ',' + (gy + b));
      if (l && l.some(([ox, oy]) => Math.hypot(ox - x, oy - y) < minGap)) { ok = false; break; }
    }
    if (!ok) continue;
    const k = gx + ',' + gy;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push([x, y]);
    // Palm if inside a dense grove, otherwise a lone wild tree
    crowns.push(x, y, Math.min(1, v * 3), density[i] > 0.3 ? 1 : 0);
    if (crowns.length / 4 >= 12000) break;
  }

  // ---- 4) Linear shape-from-shading on the G x G terrain grid ----
  const t1 = performance.now();
  const { sfs, sandW } = shapeFromShading({ lum, cls, W, H, G, size, sun, strength: sfsStrength });

  // ---- Statistics ----
  const counts = new Array(CLASSES.length).fill(0);
  for (let i = 0; i < N; i++) counts[cls[i]]++;
  // Dominant slip-face direction (downslope direction)
  let ax = 0, az = 0;
  for (let y = 0; y < H; y += 8) for (let x = 0; x < W; x += 8) {
    if (cls[y * W + x] !== SLIP) continue;
    const { dx, dz } = slopeAt(x, y); ax -= dx; az -= dz;
  }
  const slipAzimuth = ax || az ? ((Math.atan2(ax, -az) * 180) / Math.PI + 360) % 360 : null;

  return {
    cls, sfs, sandW, crowns: Float32Array.from(crowns), structures,
    stats: { fractions: counts.map((c) => c / N), slipAzimuth, crowns: crowns.length / 4, structures: structures.length, mpp },
    timing: { classify: Math.round(t1 - t0), sfs: Math.round(performance.now() - t1) },
  };
}

// 3 x 3 majority filter to clean noise in these layers
function majority(cls, W, H, targets) {
  const src = cls.slice();
  const cnt = new Uint8Array(8);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x;
    const c = src[i];
    if (c === ROAD || c === TRACK) continue;
    cnt.fill(0);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) cnt[src[i + dy * W + dx]]++;
    let best = c;
    for (const t of targets) if (cnt[t] >= 6) best = t;
    if (targets.includes(c) && cnt[c] <= 2) best = cnt[SAND] >= cnt[VEG] ? SAND : VEG;
    cls[i] = best;
  }
}

// Separable box blur (O(N))
function boxBlur(src, W, H, r) {
  const tmp = new Float32Array(W * H), out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    let acc = 0; const row = y * W;
    for (let x = -r; x <= r; x++) acc += src[row + Math.min(W - 1, Math.max(0, x))];
    for (let x = 0; x < W; x++) {
      tmp[row + x] = acc / (2 * r + 1);
      acc += src[row + Math.min(W - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < W; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(H - 1, Math.max(0, y)) * W + x];
    for (let y = 0; y < H; y++) {
      out[y * W + x] = acc / (2 * r + 1);
      acc += tmp[Math.min(H - 1, y + r + 1) * W + x] - tmp[Math.max(0, y - r) * W + x];
    }
  }
  return out;
}

/**
 * Linear SfS: for a Lambertian surface with sun elevation el:  I ~ I0*(1 - cot(el)*dh/ds), where s is the horizontal sun direction
 * => dh/ds ~ -(I/I0 - 1)*tan(el). The gradient is turned into a (p, q) field and the Poisson equation lap(h) = dp/dx + dq/dz
 * is solved by SOR; only the high frequencies are kept (the DEM supplies the low ones) and they are limited to the sand.
 */
function shapeFromShading({ lum, cls, W, H, G, size, sun, strength }) {
  const step = size / (G - 1);
  // Downsample the brightness to the grid and compute a sand weight for each vertex
  const L = new Float32Array(G * G), sandW = new Float32Array(G * G);
  const fx = W / (G - 1), fy = H / (G - 1);
  const rad = Math.max(0, Math.floor(Math.min(fx, fy) / 2));
  for (let gz = 0; gz < G; gz++) for (let gx = 0; gx < G; gx++) {
    const cx = Math.min(W - 1, Math.round(gx * fx)), cy = Math.min(H - 1, Math.round(gz * fy));
    let s = 0, n = 0, sand = 0, tot = 0;
    for (let y = Math.max(0, cy - rad); y <= Math.min(H - 1, cy + rad); y++) for (let x = Math.max(0, cx - rad); x <= Math.min(W - 1, cx + rad); x++) {
      const i = y * W + x; tot++;
      if (cls[i] === SAND || cls[i] === SLIP) { s += lum[i]; n++; sand++; }
    }
    L[gz * G + gx] = n ? s / n : NaN;
    sandW[gz * G + gx] = tot ? sand / tot : 0;
  }
  // Fill non-sand gaps with a local mean so they do not create false edges
  const filled = fillNaN(L, G);
  const I0 = boxBlur(filled, G, G, Math.max(2, Math.round(40 / step)));
  const az = (sun.azimuth * Math.PI) / 180, el = (sun.elevation * Math.PI) / 180;
  const dx = Math.sin(az), dz = -Math.cos(az); // Towards the sun (X east, Z south)
  const tanEl = Math.tan(el);
  const p = new Float32Array(G * G), q = new Float32Array(G * G);
  for (let i = 0; i < G * G; i++) {
    const ds = -(filled[i] / Math.max(0.05, I0[i]) - 1) * tanEl * sandW[i];
    const c = Math.max(-0.6, Math.min(0.6, ds));
    p[i] = c * dx; q[i] = c * dz;
  }
  // Divergence div = dp/dx + dq/dz
  const div = new Float32Array(G * G);
  for (let z = 1; z < G - 1; z++) for (let x = 1; x < G - 1; x++) {
    const i = z * G + x;
    div[i] = (p[i + 1] - p[i - 1]) / (2 * step) + (q[i + G] - q[i - G]) / (2 * step);
  }
  // SOR for the Poisson equation
  const h = new Float32Array(G * G);
  const w = 1.9, s2 = step * step;
  for (let it = 0; it < 260; it++) {
    for (let z = 1; z < G - 1; z++) for (let x = 1; x < G - 1; x++) {
      const i = z * G + x;
      const gs = (h[i - 1] + h[i + 1] + h[i - G] + h[i + G] - s2 * div[i]) / 4;
      h[i] += w * (gs - h[i]);
    }
  }
  // High-pass (remove features above ~60 m) + limit to the sand + cap the amplitude
  const low = boxBlur(h, G, G, Math.max(2, Math.round(30 / step)));
  const sfs = new Float32Array(G * G);
  for (let i = 0; i < G * G; i++) {
    const d = (h[i] - low[i]) * strength * Math.min(1, sandW[i] * 1.4);
    sfs[i] = Math.max(-3, Math.min(3, d));
  }
  return { sfs, sandW };
}

function fillNaN(a, G) {
  const out = Float32Array.from(a);
  let mean = 0, n = 0;
  for (const v of a) if (!Number.isNaN(v)) { mean += v; n++; }
  mean = n ? mean / n : 0.5;
  for (let i = 0; i < out.length; i++) if (Number.isNaN(out[i])) out[i] = mean;
  return out;
}
