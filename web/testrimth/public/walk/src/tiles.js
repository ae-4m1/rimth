// Fetches real elevation tiles (AWS Terrain Tiles, Terrarium PNG) and satellite images (Esri World Imagery).
import { lonToPx, latToPx, metersPerPixel, TILE } from './geo.js';

export const SOURCES = {
  terrarium: (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,
  esri: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
  // Sentinel-2 cloudless (EOX): cloud-free mosaic at 10 m resolution
  s2: (z, x, y) => `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2021_3857/default/g/${z}/${y}/${x}.jpg`,
};
export const IMAGERY = {
  esri: { name: 'Esri World Imagery', maxZ: 17 },
  s2: { name: 'Sentinel-2 cloudless 2021', maxZ: 15 },
};
export const ATTRIBUTION = {
  esri: 'صور: Esri, Maxar, Earthstar Geographics',
  s2: 'صور: Sentinel-2 cloudless – s2maps.eu by EOX (Copernicus Sentinel data 2021)',
  dem: 'الارتفاعات: Mapzen/AWS Terrain Tiles (SRTM وغيرها)',
  osm: 'الطرق: © OpenStreetMap contributors (ODbL)',
};

async function loadBitmap(url, signal) {
  const r = await fetch(url, { mode: 'cors', signal });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  const blob = await r.blob();
  // No colour conversion, so Terrarium values stay exact
  return createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
}

// Run tasks in parallel with a concurrency limit
async function pool(tasks, limit = 8) {
  const out = new Array(tasks.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, tasks.length) }, async () => {
    while (i < tasks.length) { const k = i++; out[k] = await tasks[k](); }
  });
  await Promise.all(workers);
  return out;
}

function tileRange(bbox, z) {
  const x0 = Math.floor(lonToPx(bbox.west, z) / TILE), x1 = Math.floor(lonToPx(bbox.east, z) / TILE);
  const y0 = Math.floor(latToPx(bbox.north, z) / TILE), y1 = Math.floor(latToPx(bbox.south, z) / TILE);
  return { x0, x1, y0, y1, count: (x1 - x0 + 1) * (y1 - y0 + 1) };
}

// Highest zoom level whose tile count does not exceed maxTiles
export function pickZoom(bbox, maxZ, maxTiles) {
  for (let z = maxZ; z > 1; z--) if (tileRange(bbox, z).count <= maxTiles) return z;
  return 1;
}

// Stitches the tiles into one canvas in Mercator pixel coordinates
async function mosaic(bbox, z, urlFn, onProgress) {
  const R = tileRange(bbox, z);
  const w = (R.x1 - R.x0 + 1) * TILE, h = (R.y1 - R.y0 + 1) * TILE;
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
  let done = 0, failed = 0;
  const tasks = [];
  for (let ty = R.y0; ty <= R.y1; ty++) for (let tx = R.x0; tx <= R.x1; tx++) {
    tasks.push(async () => {
      try {
        const bmp = await loadBitmap(urlFn(z, tx, ty));
        ctx.drawImage(bmp, (tx - R.x0) * TILE, (ty - R.y0) * TILE);
        bmp.close?.();
      } catch (e) { failed++; console.warn('[tiles]', e.message); }
      onProgress?.(++done, R.count);
    });
  }
  await pool(tasks, 8);
  return { canvas, ctx, z, px0: R.x0 * TILE, py0: R.y0 * TILE, w, h, failed, total: R.count };
}

// ---------- DEM ----------
// Returns sampler(lat, lon) -> height above sea level in metres (bilinear interpolation)
export async function fetchDEM(bbox, { maxZ = 14, maxTiles = 16, onProgress } = {}) {
  const z = pickZoom(bbox, maxZ, maxTiles);
  const m = await mosaic(bbox, z, SOURCES.terrarium, onProgress);
  if (m.failed === m.total) throw new Error('تعذّر تحميل بلاطات الارتفاعات');
  const data = m.ctx.getImageData(0, 0, m.w, m.h).data;
  const elev = new Float32Array(m.w * m.h);
  for (let i = 0, p = 0; i < elev.length; i++, p += 4) {
    elev[i] = data[p] * 256 + data[p + 1] + data[p + 2] / 256 - 32768;
  }
  const sample = (lat, lon) => {
    let fx = lonToPx(lon, z) - m.px0 - 0.5, fy = latToPx(lat, z) - m.py0 - 0.5;
    fx = Math.max(0, Math.min(m.w - 1.001, fx)); fy = Math.max(0, Math.min(m.h - 1.001, fy));
    const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
    const i = iy * m.w + ix;
    const a = elev[i], b = elev[i + 1], c = elev[i + m.w], d = elev[i + m.w + 1];
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
  };
  return { sample, zoom: z, resolution: metersPerPixel((bbox.north + bbox.south) / 2, z), failed: m.failed };
}

// ---------- Satellite images ----------
// Returns a canvas clipped to the area + a uv(lat, lon) function to drape the image exactly on the terrain
export async function fetchImagery(bbox, { source = 'esri', maxTiles = 100, maxSize = 4096, onProgress } = {}) {
  const z = pickZoom(bbox, IMAGERY[source].maxZ, maxTiles);
  const m = await mosaic(bbox, z, SOURCES[source], onProgress);
  if (m.failed === m.total) throw new Error('تعذّر تحميل صور الأقمار الصناعية');
  const cx0 = lonToPx(bbox.west, z) - m.px0, cx1 = lonToPx(bbox.east, z) - m.px0;
  const cy0 = latToPx(bbox.north, z) - m.py0, cy1 = latToPx(bbox.south, z) - m.py0;
  const sw = cx1 - cx0, sh = cy1 - cy0;
  const scale = Math.min(1, maxSize / Math.max(sw, sh));
  const out = document.createElement('canvas');
  out.width = Math.round(sw * scale); out.height = Math.round(sh * scale);
  const octx = out.getContext('2d');
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(m.canvas, cx0, cy0, sw, sh, 0, 0, out.width, out.height);
  const uv = (lat, lon) => [
    (lonToPx(lon, z) - m.px0 - cx0) / sw,
    1 - (latToPx(lat, z) - m.py0 - cy0) / sh,
  ];
  return { canvas: out, uv, zoom: z, source, resolution: metersPerPixel((bbox.north + bbox.south) / 2, z) / scale, failed: m.failed };
}
