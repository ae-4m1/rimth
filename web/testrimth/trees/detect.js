// Per-tree detection on a block of RGB pixels (web-mercator imagery, mpp metres per pixel).
// Steps: local sand brightness -> dark-green mask -> distance transform -> one point per crown; crops, lawns and reeds are excluded and measured separately.
'use strict';
const P = { DARK: 0.66, GREEN: 0.03, GB_MASK: 0.05, GB_CORE: 0.13, MIN_R_M: 1.1, MAX_R_M: 6, BIG_M2: 300, BIG_R_M: 3.5, BIG_GREEN: 0.3, CORE_DROP: 0.62, ROOF_L: 198, ROOF_M: 4 };
function detectBlock(rgb, W, H, mpp) {
  const n = W * H, L = new Uint8Array(n), M = new Uint8Array(n), Q = 64, qw = Math.ceil(W / Q), qh = Math.ceil(H / Q), bg = new Float32Array(qw * qh);
  for (let i = 0, k = 0; i < n; i++, k += 4) L[i] = (rgb[k] + rgb[k + 1] + rgb[k + 2]) / 3;
  const all = new Uint32Array(256); for (let i = 0; i < n; i += 7) if (rgb[i * 4] >= rgb[i * 4 + 1] - 4) all[L[i]]++; const pct = (h, p) => { let t = 0, s = 0; for (const v of h) t += v; if (!t) return 150; for (let v = 0; v < 256; v++) { s += h[v]; if (s >= t * p) return v; } return 255; };
  const med = pct(all, 0.5);   // brightness of open ground in the whole block
  for (let y = 0; y < qh; y++) for (let x = 0; x < qw; x++) { const h = new Uint32Array(256); for (let j = Math.max(0, y * Q - Q / 2); j < Math.min(H, (y + 1) * Q + Q / 2); j += 3) for (let i = Math.max(0, x * Q - Q / 2); i < Math.min(W, (x + 1) * Q + Q / 2); i += 3) h[L[j * W + i]]++; bg[y * qw + x] = Math.min(200, Math.max(pct(h, 0.7), 0.8 * med)); }
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) { const k = i * 4, b = bg[(y >> 6) * qw + (x >> 6)], l = L[i]; if (l < P.DARK * b && rgb[k + 1] - rgb[k] > P.GREEN * l && rgb[k + 1] - rgb[k + 2] > P.GB_MASK * l) M[i] = 1; }
  const DT = new Float32Array(n), S2 = Math.SQRT2;   // two-pass chamfer distance to the mask edge, in pixels
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) DT[i] = !M[i] ? 0 : x && y && x < W - 1 ? Math.min(DT[i - 1] + 1, DT[i - W] + 1, DT[i - W - 1] + S2, DT[i - W + 1] + S2) : 1e3;
  for (let y = H - 1, i = n - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--, i--) if (M[i] && x < W - 1 && y < H - 1 && x) DT[i] = Math.min(DT[i], DT[i + 1] + 1, DT[i + W] + 1, DT[i + W + 1] + S2, DT[i + W - 1] + S2);
  const lab = new Int32Array(n), st = new Int32Array(n), area = [0], sl = [0], sg = [0], box = [0];   // connected components
  for (let s = 0; s < n; s++) { if (!M[s] || lab[s]) continue; const id = area.length; let t = 1, a = 0, l = 0, g = 0, x0 = W, x1 = 0, y0 = H, y1 = 0; st[0] = s; lab[s] = id;
    while (t) { const i = st[--t], x = i % W, y = (i / W) | 0; a++; l += L[i]; g += rgb[i * 4 + 1] - rgb[i * 4]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x && M[i - 1] && !lab[i - 1]) lab[st[t++] = i - 1] = id; if (x < W - 1 && M[i + 1] && !lab[i + 1]) lab[st[t++] = i + 1] = id; if (y && M[i - W] && !lab[i - W]) lab[st[t++] = i - W] = id; if (y < H - 1 && M[i + W] && !lab[i + W]) lab[st[t++] = i + W] = id; }
    area.push(a); sl.push(l / a); sg.push(g / Math.max(1, l)); box.push((x1 - x0 + 1) * (y1 - y0 + 1)); }
  const I = new Float64Array((W + 1) * (H + 1)), Ig = new Float64Array((W + 1) * (H + 1)), Ib = new Float64Array((W + 1) * (H + 1));   // integral images: mean brightness and greenness of a crown core
  for (let y = 0; y < H; y++) { let a = 0, g = 0, e = 0; for (let x = 0; x < W; x++) { const i = y * W + x; a += L[i]; e += rgb[i * 4 + 1] - rgb[i * 4 + 2]; Ib[(y + 1) * (W + 1) + x + 1] = Ib[y * (W + 1) + x + 1] + e; g += rgb[i * 4 + 1] - rgb[i * 4]; I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + a; Ig[(y + 1) * (W + 1) + x + 1] = Ig[y * (W + 1) + x + 1] + g; } }
  const I2 = new Float64Array((W + 1) * (H + 1)), RF = new Uint32Array((W + 1) * (H + 1));   // squared brightness (texture) and bright neutral pixels (roofs, plastic covers)
  for (let y = 0; y < H; y++) { let a = 0, f = 0; for (let x = 0; x < W; x++) { const i = y * W + x, k = i * 4; a += L[i] * L[i]; f += L[i] > P.ROOF_L && rgb[k] - rgb[k + 2] < 36 ? 1 : 0; I2[(y + 1) * (W + 1) + x + 1] = I2[y * (W + 1) + x + 1] + a; RF[(y + 1) * (W + 1) + x + 1] = RF[y * (W + 1) + x + 1] + f; } }
  const box2 = (A, x, y, r) => { const a = Math.max(0, x - r), b = Math.min(W, x + r + 1), c = Math.max(0, y - r), d = Math.min(H, y + r + 1); return (A[d * (W + 1) + b] - A[c * (W + 1) + b] - A[d * (W + 1) + a] + A[c * (W + 1) + a]) / ((b - a) * (d - c)); };
  const minR = P.MIN_R_M / mpp, maxR = P.MAX_R_M / mpp, bigR = P.BIG_R_M / mpp, bigPx = P.BIG_M2 / (mpp * mpp), minA = Math.PI * minR * minR, C = [], done = new Uint8Array(area.length);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x, d = DT[i]; if (d < 1.4) continue; const id = lab[i], A = area[id]; if (A < minA) continue; const gb = box2(Ib, x, y, 1) / Math.max(1, box2(I, x, y, 1)); if (gb < P.GB_CORE) continue;   // asphalt is dark but not greener than it is blue
    const cl = box2(I, x, y, 22); if (cl < 100 && box2(Ig, x, y, 22) < 0.28 * cl) continue;   // dark grey surroundings: reed bed or wet dark soil, not trees on sand or a green grove
    const peak = !(d < DT[i - 1] || d < DT[i + 1] || d < DT[i - W] || d < DT[i + W] || d < DT[i - W - 1] || d < DT[i - W + 1] || d < DT[i + W - 1] || d < DT[i + W + 1]);
    // a separate crown stands out from its surroundings on a ring just outside it (dune and cloud shadows do not) and is not the shadow at the foot of a bright roof
    const solo = peak && (() => { const rr = Math.round(d + 3), l = box2(I, x, y, 1), a = (2 * rr + 1) ** 2, q = 2 * Math.round(d) + 1; return (box2(I, x, y, rr) * a - box2(I, x, y, Math.round(d)) * q * q) / (a - q * q) > 1.22 * l && box2(RF, x, y, Math.round(P.ROOF_M / mpp + d)) <= 0.05; })();
    if (A > bigPx) {   // merged crowns: crown-sized spacing inside dark tree mass only; reeds (grey), crops and lawns (lighter, even) are left out
      if (solo && d < 0.9 * bigR) { const l = box2(I, x, y, 1), g = box2(Ig, x, y, 1) / Math.max(1, l); if (l < 66 && g > 0.25) { C.push({ x, y, r: Math.max(d, minR), s: 2 * bigR + d, big: false, id, gb }); continue; } }   // separate crowns whose edges touch, such as palm rows
      if (d < minR || (x + y) & 1) continue; const l = box2(I, x, y, 3), g = box2(Ig, x, y, 3) / Math.max(1, l); if (g < P.BIG_GREEN || l > 64) continue; if (l > 45) { const m = box2(I, x, y, 6), sd = Math.sqrt(Math.max(0, box2(I2, x, y, 6) - m * m)); if (sd < 0.12 * m) continue; }
      C.push({ x, y, r: Math.min(d, bigR), s: Math.min(d, bigR) + box2(I, x, y, 1) / 300, big: true, id, gb }); continue; }
    if (!solo) continue;
    const l = box2(I, x, y, 1), g = box2(Ig, x, y, 1) / Math.max(1, l), b = bg[(y >> 6) * qw + (x >> 6)]; if (l > P.CORE_DROP * b || g < 0.12) continue;
    if (A < 0.28 * box[id] && d < minR) continue;   // walls and fence lines are long and thin
    const eq = Math.sqrt(A / Math.PI); if (d < minR && (done[id] || A > 6 * minA)) continue; done[id] = 1;
    C.push({ x, y, r: Math.min(d < minR ? Math.min(eq, 1.5 * minR) : Math.max(d, Math.min(eq, 1.4 * d)), maxR), s: d + (120 - l) / 400, big: false, id, gb }); }
  C.sort((a, b) => b.s - a.s); const cell = Math.max(4, maxR), H2 = new Map(), out = [];   // crowns keep a minimum separation that grows with their size
  for (const c of C) { const gx = (c.x / cell) | 0, gy = (c.y / cell) | 0; let ok = true; for (let a = -2; a <= 2 && ok; a++) for (let b = -2; b <= 2 && ok; b++) for (const q of H2.get((gx + a) * 4096 + gy + b) || []) { const m = Math.max(2.6 / mpp, (c.big ? 0.95 : 0.8) * (q.r + c.r)); if ((q.x - c.x) ** 2 + (q.y - c.y) ** 2 < m * m) { ok = false; break; } }
    if (!ok) continue; const k = gx * 4096 + gy; (H2.get(k) || H2.set(k, []).get(k)).push(c); out.push(c); }
  const has = new Uint8Array(area.length); for (const c of out) has[c.id] = 1;
  return { trees: out, M, lab, area, has, mask: M, DT };
}
module.exports = { detectBlock, P };
