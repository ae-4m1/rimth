// Main-thread side of the satellite image analysis: prepares masks from OSM, runs the worker, and builds the display layer.

export const CLASS_INFO = [
  { id: 'sand', name: 'كثبان رملية مفتوحة', color: [232, 190, 120] },
  { id: 'slipface', name: 'أوجه انهيار الكثبان (ميل > 18°)', color: [201, 120, 52] },
  { id: 'sabkha', name: 'سبخة / أرض صلبة', color: [235, 235, 225] },
  { id: 'road', name: 'طرق معبّدة', color: [60, 60, 66] },
  { id: 'track', name: 'مسارات ترابية', color: [150, 110, 70] },
  { id: 'vegetation', name: 'غطاء نباتي / مزارع ونخيل', color: [62, 140, 58] },
  { id: 'structure', name: 'مبانٍ ومنشآت', color: [220, 60, 60] },
];
export const C = { SAND: 0, SLIP: 1, SABKHA: 2, ROAD: 3, TRACK: 4, VEG: 5, STRUCT: 6 };

// Default sun direction in Esri/Maxar imagery (morning capture ~10:30 local time): from the south-east
export const DEFAULT_SUN = { azimuth: 140, elevation: 55 };

let worker = null;
function getWorker() {
  if (!worker) worker = new Worker(new URL('./analysis.worker.js', import.meta.url), { type: 'module' });
  return worker;
}

/** Draws OSM roads and buildings as raster masks at the analysis resolution */
export function rasterizeMasks(W, H, size, roads, buildings) {
  const half = size / 2, k = W / size;
  const toPx = (x, z) => [(x + half) * k, (z + half) * k];
  const cv = new OffscreenCanvas(W, H);
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.lineCap = ctx.lineJoin = 'round';
  // Tracks first, then asphalt on top
  for (const pass of ['track', 'asphalt']) {
    ctx.strokeStyle = pass === 'asphalt' ? 'rgb(255,0,0)' : 'rgb(128,0,0)';
    for (const r of roads) {
      if (r.kind !== pass || r.pts.length < 2) continue;
      ctx.lineWidth = Math.max(1, (r.width + 1.5) * k);
      ctx.beginPath();
      r.pts.forEach(([x, z], i) => { const [px, py] = toPx(x, z); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
      ctx.stroke();
    }
  }
  ctx.fillStyle = 'rgb(0,255,0)';
  for (const b of buildings) {
    ctx.beginPath();
    b.pts.forEach(([x, z], i) => { const [px, py] = toPx(x, z); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
    ctx.closePath(); ctx.fill();
  }
  const d = ctx.getImageData(0, 0, W, H).data;
  const roadMask = new Uint8Array(W * H), buildingMask = new Uint8Array(W * H);
  for (let i = 0, p = 0; i < W * H; i++, p += 4) {
    roadMask[i] = d[p] > 190 ? 1 : d[p] > 70 ? 2 : 0;
    buildingMask[i] = d[p + 1] > 127 ? 1 : 0;
  }
  return { roadMask, buildingMask };
}

/** Downsamples the satellite image to the analysis resolution (~1 m/pixel) and returns its pixels */
export function imagePixels(canvas, W, H) {
  const cv = new OffscreenCanvas(W, H);
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(canvas, 0, 0, W, H);
  return ctx.getImageData(0, 0, W, H).data;
}

export function runAnalysis(payload) {
  const w = getWorker();
  return new Promise((resolve, reject) => {
    w.onmessage = (e) => (e.data.error ? reject(new Error(e.data.error)) : resolve(e.data));
    w.onerror = (e) => reject(new Error(e.message || 'فشل Worker التحليل'));
    w.postMessage(payload, [payload.rgba.buffer]);
  });
}

/** Analysis display layer: layer colours blended over the satellite image */
export function buildOverlay(cls, W, H, satCanvas, alpha = 0.6) {
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  if (satCanvas) ctx.drawImage(satCanvas, 0, 0, W, H);
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  for (let i = 0, p = 0; i < W * H; i++, p += 4) {
    const c = CLASS_INFO[cls[i]].color;
    const a = satCanvas ? alpha : 1;
    d[p] = d[p] * (1 - a) + c[0] * a;
    d[p + 1] = d[p + 1] * (1 - a) + c[1] * a;
    d[p + 2] = d[p + 2] * (1 - a) + c[2] * a;
    d[p + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}

/** Fast query: land class at local (x, z) */
export function classSampler(cls, W, H, size) {
  const half = size / 2, k = W / size;
  return (x, z) => {
    const px = Math.floor((x + half) * k), py = Math.floor((z + half) * k);
    if (px < 0 || py < 0 || px >= W || py >= H) return -1;
    return cls[py * W + px];
  };
}
