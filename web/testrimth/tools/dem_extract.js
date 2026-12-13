'use strict';
// Extracts the Mzaira'a sector window from the Copernicus GLO-30 COG tile (float32, deflate, predictor 2/3) into a raw Float32 grid.
// Source: Copernicus DEM GLO-30 (c) DLR e.V. 2010-2014 and (c) Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the EU and ESA.
const fs = require('fs'), zlib = require('zlib'), path = require('path');
const SRC = path.join(__dirname, '..', 'data', 'dem', 'cop30_N23_E053.tif'), OUT = path.join(__dirname, '..', 'data', 'dem');
const B = fs.readFileSync(SRC); const le = B.toString('ascii', 0, 2) === 'II'; if (!le) throw new Error('big-endian tiff not handled');
const u16 = o => B.readUInt16LE(o), u32 = o => B.readUInt32LE(o), f64 = o => B.readDoubleLE(o);
if (u16(2) !== 42) throw new Error('not classic TIFF');
const ifd = u32(4), n = u16(ifd), T = {};
const SZ = { 1: 1, 2: 1, 3: 2, 4: 4, 11: 4, 12: 8, 16: 8 };
for (let i = 0; i < n; i++) { const e = ifd + 2 + i * 12, tag = u16(e), type = u16(e + 2), cnt = u32(e + 4), sz = SZ[type] * cnt, off = sz <= 4 ? e + 8 : u32(e + 8), v = [];
  for (let k = 0; k < cnt; k++) { const o = off + k * SZ[type]; v.push(type === 3 ? u16(o) : type === 4 ? u32(o) : type === 12 ? f64(o) : type === 2 ? B[o] : u32(o)); } T[tag] = v; }
const W = T[256][0], H = T[257][0], tw = T[322][0], th = T[323][0], comp = T[259][0], pred = (T[317] || [1])[0], bps = T[258][0], fmt = (T[339] || [1])[0];
const scale = T[33550], tie = T[33922], lon0 = tie[3], lat0 = tie[4], dlon = scale[0], dlat = scale[1];
if (comp !== 8 && comp !== 32946) throw new Error('compression ' + comp); if (bps !== 32 || fmt !== 3) throw new Error('expect float32');
const offs = T[324], cnts = T[325], tx = Math.ceil(W / tw);
// sector window (grid.json bounds + 300 m margin)
const g = require(path.join(__dirname, '..', 'snap', 'liwa', 'data', 'grid.json')), m = 0.003;
const la1 = g.lat1 + m, la0 = g.lat1 - g.rows * g.dlat - m, lo0 = g.lon0 - m, lo1 = g.lon0 + g.cols * g.dlon + m;
const r0 = Math.max(0, Math.floor((lat0 - la1) / dlat)), r1 = Math.min(H - 1, Math.ceil((lat0 - la0) / dlat)), c0 = Math.max(0, Math.floor((lo0 - lon0) / dlon)), c1 = Math.min(W - 1, Math.ceil((lo1 - lon0) / dlon));
const rows = r1 - r0 + 1, cols = c1 - c0 + 1, out = new Float32Array(rows * cols).fill(NaN);
for (let ty = Math.floor(r0 / th); ty <= Math.floor(r1 / th); ty++) for (let tx_ = Math.floor(c0 / tw); tx_ <= Math.floor(c1 / tw); tx_++) {
  const k = ty * tx + tx_, raw = zlib.inflateSync(B.subarray(offs[k], offs[k] + cnts[k])), px = tw * th, f = new Float32Array(px);
  if (pred === 3) { // floating-point predictor: per row, byte-wise differencing then byte-plane de-interleave (big-endian planes)
    const rb = tw * 4;
    for (let y = 0; y < th; y++) { const row = raw.subarray(y * rb, (y + 1) * rb); for (let i = 1; i < rb; i++) row[i] = (row[i] + row[i - 1]) & 255;
      const dv = new DataView(f.buffer, y * rb, rb); for (let x = 0; x < tw; x++) { dv.setUint8(x * 4 + 3, row[x]); dv.setUint8(x * 4 + 2, row[tw + x]); dv.setUint8(x * 4 + 1, row[2 * tw + x]); dv.setUint8(x * 4, row[3 * tw + x]); } }
  } else { const src = new Float32Array(raw.buffer, raw.byteOffset, px); f.set(src); if (pred === 2) throw new Error('integer predictor on float'); }
  for (let y = 0; y < th; y++) { const R = ty * th + y; if (R < r0 || R > r1) continue; for (let x = 0; x < tw; x++) { const C = tx_ * tw + x; if (C < c0 || C > c1) continue; out[(R - r0) * cols + (C - c0)] = f[y * tw + x]; } }
}
const meta = { source: 'Copernicus DEM GLO-30 (tile N23 E053), (c) DLR e.V. 2010-2014 and (c) Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA', rows, cols, lat1: lat0 - r0 * dlat, lon0: lon0 + c0 * dlon, dlat, dlon, pixel_m: Math.round(dlat * 111320), predictor: pred,
  min: out.reduce((a, v) => Number.isFinite(v) ? Math.min(a, v) : a, Infinity), max: out.reduce((a, v) => Number.isFinite(v) ? Math.max(a, v) : a, -Infinity), nan: out.reduce((a, v) => a + (Number.isFinite(v) ? 0 : 1), 0) };
fs.writeFileSync(path.join(OUT, 'cop30_sector.f32'), Buffer.from(out.buffer)); fs.writeFileSync(path.join(OUT, 'cop30_sector.json'), JSON.stringify(meta));
console.log(JSON.stringify(meta));
