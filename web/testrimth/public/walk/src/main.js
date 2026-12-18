// Pipeline that rebuilds the environment from satellite images into a walkable 3D scene, Liwa (Three.js)
// Stages: fetch (DEM + imagery + OSM) -> image analysis (classification + detection + SfS) -> terrain -> roads -> models -> walk
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { createGeo, formatLatLon } from './geo.js';
import { fetchDEM, fetchImagery, ATTRIBUTION, IMAGERY } from './tiles.js';
import { fetchOverpass, normalizeFeatures, waysToLocal, resample, roadIndex, MAIN_ROADS } from './osm.js';
import { generateBelt, WIND_FROM } from './belt.js';
import { buildTerrain, duneHeight, sampleGrid } from './terrain.js';
import { buildRoads, moundSpots, roadLamps, makeClearance, connectRoads } from './roads.js';
import { buildRoadField } from './roadfield.js';
import { buildStructures, fenceItems, rectCorners } from './structures.js';
import { CLASS_INFO, C, DEFAULT_SUN, rasterizeMasks, imagePixels, runAnalysis, buildOverlay, classSampler } from './analysis.js';
import { createLoader, loadModel, MODEL_TYPES, MODEL_LABELS, REAL_HEIGHT } from './models.js';
import { WalkControls } from './controls.js';
import { openPicker } from './picker.js';
import { makeSandMap, makeRippleNormal, makeDriftAlpha } from './textures.js';
import { hash2, mulberry32 } from './noise.js';
import { setLampGlow } from './vegetation.js';
import { createWindShadow } from './windshadow.js?v=lang2';
import { EN as LANG_EN, tr } from './lang.js?v=lang2';

// ---------- Growth and sand-drift settings (Rimth plan) ----------
const GROWTH = {
  // share of the year-5 height (MATURE_HEIGHT) reached at years 1..5: young seedlings in year 1, full size in year 5
  ghaf: [0.07, 0.22, 0.45, 0.72, 1.0],
  samr: [0.09, 0.27, 0.5, 0.76, 1.0],
  arta: [0.2, 0.45, 0.7, 0.88, 1.0],
  flower: [0.6, 0.9, 1.0, 1.0, 1.0],   // flowering patches fill in within the first two years
};
const MATURE_HEIGHT = { ghaf: REAL_HEIGHT.ghaf, samr: REAL_HEIGHT.samr, arta: REAL_HEIGHT.arta, flower: REAL_HEIGHT.flower };   // metres at year 5, the same values the models are fitted to
const TREE_TYPES = new Set(Object.keys(GROWTH));
const SAND_COVER = { start: 0.85, end: 0 }; // Year 5: fully clean asphalt
const FOG = { walk: 0.0021, orbit: 0.00035 };

const growthAt = (type, year) => {
  const a = GROWTH[type];
  if (!a) return 1;
  const t = Math.min(4, Math.max(0, year - 1)), i = Math.min(3, Math.floor(t));
  return a[i] + (a[i + 1] - a[i]) * (t - i);
};
const sandCoverAt = (year) => {
  const p = Math.min(1, Math.max(0, (year - 1) / 4));
  return SAND_COVER.end + (SAND_COVER.start - SAND_COVER.end) * Math.pow(1 - p, 1.5);
};

const $ = (id) => document.getElementById(id);
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
const isTouch = matchMedia('(pointer: coarse)').matches;

// ---------- Renderer and scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, isTouch ? 1.5 : 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.outputColorSpace = THREE.SRGBColorSpace;
$('app').appendChild(renderer.domElement);
const MAX_TEX = Math.min(renderer.capabilities.maxTextureSize, isTouch ? 2048 : 4096);

const scene = new THREE.Scene();

// ---------- Lighting time: sunny day / golden sunset / night ----------
// sky = sun position for the sky, light = direction of the main light (the sun, or the moon at night)
const TIMES = {
  day: {
    label: tr('نهار', 'Day'), sky: [56, 150], light: [56, 150], color: 0xfff1de, intensity: 3.3,
    turbidity: 4, rayleigh: 1.0, mie: 0.004, mieG: 0.8, haze: 0xd6c6a8, gain: 0.5, hazeMix: 0.7,
    exposure: 0.95, env: 0.65, hemi: [0xe8ebf0, 0xb89a72, 0.6], lamps: 0, fog: 1,
  },
  sunset: {
    label: tr('غروب', 'Sunset'), sky: [9, 248], light: [12, 248], color: 0xffb06a, intensity: 2.9,
    turbidity: 8.5, rayleigh: 1.9, mie: 0.007, mieG: 0.9, haze: 0xd9a676, gain: 0.46, hazeMix: 0.85,
    exposure: 1.05, env: 0.45, hemi: [0xeacdb0, 0xa0704a, 0.45], lamps: 0.5, fog: 1,
  },
  night: {
    label: tr('ليل', 'Night'), sky: [-12, 250], light: [42, 115], color: 0x9fb6e4, intensity: 0.32,
    turbidity: 2, rayleigh: 0.6, mie: 0.003, mieG: 0.8, haze: 0x121a2b, gain: 0.22, hazeMix: 0.8,
    exposure: 1.1, env: 0.1, hemi: [0x56668c, 0x1c1812, 0.22], lamps: 1, fog: 1.15,
  },
};
const TIME_ORDER = ['day', 'sunset', 'night'];
let timeMode = TIMES[localStorage.getItem('liwa-time')] ? localStorage.getItem('liwa-time') : 'sunset';
const HAZE = new THREE.Color(TIMES[timeMode].haze);
scene.background = HAZE.clone();
scene.fog = new THREE.FogExp2(HAZE.clone(), FOG.walk);
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 9000);

const sphereDir = (el, az) => new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - el), THREE.MathUtils.degToRad(az));
const sunDir = sphereDir(...TIMES[timeMode].light);
const sky = new Sky();
sky.scale.setScalar(7000);
// The physical sky is very bright at exposure ~1: it is dimmed (uGain) and its lower part blended into the fog colour (uHaze) so the horizon melts into it
sky.material.uniforms.uHaze = { value: new THREE.Color() };
sky.material.uniforms.uGain = { value: 0.45 };
sky.material.uniforms.uHazeMix = { value: 0.85 };
sky.material.fragmentShader = 'uniform vec3 uHaze;\nuniform float uGain;\nuniform float uHazeMix;\n' + sky.material.fragmentShader.replace(
  'gl_FragColor = vec4( retColor, 1.0 );',
  `float hz = 1.0 - smoothstep( -0.02, 0.22, direction.y );
   retColor = mix( retColor * uGain, uHaze * 1.05, hz * uHazeMix );
   gl_FragColor = vec4( retColor, 1.0 );`);
sky.material.needsUpdate = true;
scene.add(sky);

// Stars (shown at night only)
const stars = (() => {
  const N = 1800, pos = new Float32Array(N * 3), rnd = mulberry32(5);
  for (let i = 0; i < N; i++) {
    const v = new THREE.Vector3().setFromSphericalCoords(3000, Math.acos(0.04 + rnd() * 0.96), rnd() * Math.PI * 2);
    pos.set([v.x, v.y, v.z], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const p = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xdfe6ff, size: 1.6, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.85, depthWrite: false }));
  p.frustumCulled = false;
  p.visible = false;
  scene.add(p);
  return p;
})();

const sun = new THREE.DirectionalLight(0xffc98f, 3.1);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.5;
scene.add(sun, sun.target);
const hemi = new THREE.HemisphereLight(0xeadfcc, 0xb88a5a, 0.5);
scene.add(hemi);

// Real point lights for the nearest street lamps (fixed count to avoid recompiling shaders)
const LAMP_LIGHTS = Array.from({ length: 6 }, () => {
  const l = new THREE.PointLight(0xffd9a8, 0, 30, 2);
  scene.add(l);
  return l;
});

// Image-based lighting (IBL) from the sky itself: natural reflections on glass and metal and soft ambient light
const envScene = new THREE.Scene();
{
  const envSky = new Sky();
  envSky.scale.setScalar(50);
  envSky.material = sky.material;
  envScene.add(envSky);
}
const pmrem = new THREE.PMREMGenerator(renderer);
let envRT = null;

function applyTime(t) {
  timeMode = t;
  localStorage.setItem('liwa-time', t);
  const T = TIMES[t];
  const u = sky.material.uniforms;
  u.turbidity.value = T.turbidity; u.rayleigh.value = T.rayleigh;
  u.mieCoefficient.value = T.mie; u.mieDirectionalG.value = T.mieG;
  u.sunPosition.value.copy(sphereDir(...T.sky));
  u.uHaze.value.set(T.haze); u.uGain.value = T.gain; u.uHazeMix.value = T.hazeMix;
  sunDir.copy(sphereDir(...T.light));
  sun.color.set(T.color); sun.intensity = T.intensity;
  hemi.color.set(T.hemi[0]); hemi.groundColor.set(T.hemi[1]); hemi.intensity = T.hemi[2];
  scene.fog.color.set(T.haze); scene.background.set(T.haze);
  renderer.toneMappingExposure = T.exposure;
  stars.visible = t === 'night';
  // Regenerate the ambient lighting from the new sky
  const old = envRT;
  envRT = pmrem.fromScene(envScene, 0.02, 0.1, 100);
  scene.environment = envRT.texture;
  scene.environmentIntensity = T.env;
  old?.dispose();
  // Pole lamps: head glow + light pools on the ground + point lights
  setLampGlow(T.lamps);
  if (site?.lampPools) { site.lampPools.visible = T.lamps > 0; site.lampPools.material.opacity = 0.62 * T.lamps; }
  for (const l of LAMP_LIGHTS) l.intensity = 0;
  lampTimer = 1;
  scene.fog.density = (mode === 'orbit' ? FOG.orbit : FOG.walk) * T.fog;
  const b = document.getElementById('btn-time');
  if (b) b.textContent = T.label;
}
let lampTimer = 0;

function setShadowBox(r) {
  const c = sun.shadow.camera;
  c.left = -r; c.right = r; c.top = r; c.bottom = -r; c.near = 1; c.far = 1500;
  c.updateProjectionMatrix();
}
setShadowBox(70);

// ---------- State ----------
const models = {};
let sceneData = { items: [] };
let sites = [];
let site = null;
let heightAt = () => 0;
let walk, orbit;
let mode = 'orbit';   // the tour is always the free-flying drone (orbit + keyboard flight); ground walking was removed
let year = 1;
let playing = false;
let textureMode = 'satellite';   // fixed: satellite imagery (the sand and analysis textures are not offered)
let imagerySource = 'esri';
let loadToken = 0;
// Embedded in the Rimth dashboard (?from=rimth): the plan, its zone and the existing trees come from the open receipt, nothing is fetched from the engine
const EMBED = (() => { try { if (new URLSearchParams(location.search).get('from') !== 'rimth') return null; const d = JSON.parse(sessionStorage.getItem('rimth.walk') || 'null'); return d && Number.isFinite(d.lat) && Number.isFinite(d.lon) ? d : null; } catch { return null; } })();
if (EMBED) document.body.classList.add('embed');
const sandTexShared = makeSandMap();
const rippleShared = makeRippleNormal();
const driftAlpha = makeDriftAlpha();
const particles = makeParticles();
const windShadow = createWindShadow(scene, { heightAt: (x, z) => heightAt(x, z), windFrom: WIND_FROM });

// ---------- Public API (for linking with the Rimth platform or debugging) ----------
export function getTerrainHeight(x, z) { return heightAt(x, z); }
export function geoToWorld(lat, lon) {
  const { x, z } = site.geo.toLocal(lat, lon);
  return new THREE.Vector3(x, heightAt(x, z), z);
}
export function worldToGeo(x, z) { return site.geo.toLatLon(x, z); }
window.liwa = {
  getTerrainHeight, geoToWorld, worldToGeo,
  loadSite: (s, o) => loadSite(s, o),
  classAt: (lat, lon) => { const { x, z } = site.geo.toLocal(lat, lon); const c = site.classAt?.(x, z); return c >= 0 ? CLASS_INFO[c].id : null; },
  get site() { return site; },
  get windShadow() { return windShadow; },
  get view() { return { mode, cam: camera.position.toArray().map((v) => +v.toFixed(1)), target: orbit.target.toArray().map((v) => +v.toFixed(1)), walking: walk.enabled }; },
  teleport: (x, z) => { const d = camera.position.clone().sub(orbit.target); orbit.target.set(x, heightAt(x, z), z); camera.position.copy(orbit.target).add(d); orbit.update(); },   // moves the drone over a local point, same height and heading
};

init().catch((err) => { console.error(err); stage('error', LT.error + err.message); });

async function init() {
  const loader = createLoader();
  const [, sitesJson, data] = await Promise.all([
    Promise.all(MODEL_TYPES.map(async (t) => { models[t] = await loadModel(t, loader); })),
    fetch('data/sites.json').then((r) => r.json()).catch(() => ({ sites: [] })),
    fetch('data/scene.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : { items: [] })).catch(() => ({ items: [] })),
  ]);
  sites = sitesJson.sites || [];
  sceneData = EMBED ? { site: null, items: EMBED.items || [] } : data;
  renderModelStatus();

  walk = new WalkControls(camera, renderer.domElement, (x, z) => heightAt(x, z), { joyBase: $('joy'), joyKnob: $('joy-knob') });

  walk.enabled = false;   // ground walking is off: the drone (orbit) is the only camera

  document.body.dataset.mode = 'orbit';
  orbit = new OrbitControls(camera, renderer.domElement);
  orbit.enabled = false;
  orbit.enableDamping = true;
  orbit.maxPolarAngle = 1.45;
  orbit.minDistance = 8;

  setupUI();
  renderer.setAnimationLoop(tick);

  const q = new URLSearchParams(location.search);
  let start;
  if (EMBED) start = { id: null, name: EMBED.name || 'خطة رمث', lat: EMBED.lat, lon: EMBED.lon, size: EMBED.size || 2000 };
  else if (q.get('lat') && q.get('lon')) start = { id: null, name: 'موقع مخصص', lat: +q.get('lat'), lon: +q.get('lon'), size: +(q.get('size') || 2000) };
  else start = sites.find((s) => s.id === q.get('site')) || sites.find((s) => s.id === sceneData.site?.id) || sites.find((s) => s.id === sitesJson.default) || sites[0];
  await loadSite(start);
  $('intro').classList.remove('hidden');
}

// ---------- Pipeline stage panel ----------
// loading screen texts in the page language (src/lang.js)
const LOAD_EN = LANG_EN;
// data credits line in the page language
const ATTRIB_EN = { esri: 'Imagery: Esri, Maxar, Earthstar Geographics', s2: 'Imagery: Sentinel-2 cloudless, s2maps.eu by EOX (Copernicus Sentinel data 2021)', dem: 'Elevation: Mapzen/AWS Terrain Tiles (SRTM and others)', osm: 'Roads: \u00a9 OpenStreetMap contributors (ODbL)' };
const attribution = (k) => (LOAD_EN ? ATTRIB_EN[k] : ATTRIBUTION[k]);
const LT = LOAD_EN ? {
  dem: 'Elevation', img: 'Imagery', osm: 'OSM', osmDone: 'ready', sec: 's', error: 'Error: ', classify: 'Classifying pixels…', noImg: 'No imagery, analysis skipped',
  vert: (k) => `${k}k vertices`, segs: (n) => `${n} road segments`,
} : {
  dem: 'الارتفاعات', img: 'الصور', osm: 'OSM', osmDone: '✓', sec: 'ث', error: 'خطأ: ', classify: 'تصنيف البكسلات…', noImg: 'لا توجد صورة — تخطّي التحليل',
  vert: (k) => `${k} ألف رأس`, segs: (n) => `${n} مقطع`,
};
const STAGES = LOAD_EN ? [
  ['ingest', 'Fetching elevation, satellite imagery and OSM features'],
  ['analyze', 'Analysing the image: land classes, trees, buildings and shape from shading'],
  ['terrain', 'Rebuilding high-density terrain'],
  ['roads', 'Drawing roads and levelling the ground under them'],
  ['assets', 'Placing models: existing features + the Rimth plan'],
] : [
  ['ingest', 'جلب الارتفاعات وصور القمر الصناعي ومعالم OSM'],
  ['analyze', 'تحليل الصورة: تصنيف الطبقات واكتشاف الأشجار والمنشآت وSfS'],
  ['terrain', 'إعادة بناء التضاريس عالية الكثافة'],
  ['roads', 'رسم الطرق وتمهيد الأرض تحتها'],
  ['assets', 'وضع المجسمات: الموجودة + خطة «رمث»'],
];
let stageT0 = 0;
const stageLog = {};
function resetStages() {
  $('stages').innerHTML = STAGES.map(([id, label]) => `<li data-st="${id}"><i></i><span>${label}</span><em></em></li>`).join('');
  Object.keys(stageLog).forEach((k) => delete stageLog[k]);
}
function stage(id, detail = '') {
  if (id === 'error') { $('loader-msg').textContent = detail; return; }
  const now = performance.now();
  // Close the previous stage
  const prev = document.querySelector('#stages li.run');
  if (prev) { prev.classList.replace('run', 'done'); prev.querySelector('em').textContent = `${((now - stageT0) / 1000).toFixed(1)} ${LT.sec}`; stageLog[prev.dataset.st] = now - stageT0; }
  stageT0 = now;
  const li = document.querySelector(`#stages li[data-st="${id}"]`);
  if (li) li.classList.add('run');
  $('loader-msg').textContent = detail;
}

// ---------- OSM features: stored file -> browser storage -> Overpass directly ----------
async function getFeatures(s, bbox) {
  if (EMBED && EMBED.osm) return { f: normalizeFeatures(EMBED.osm), source: 'مستخرج OSM نفسه المستخدم في رمث' };   // same roads and buildings as the 2D plan, no Overpass request
  if (s.id) {
    try {
      const r = await fetch(`data/osm/${s.id}.json`, { cache: 'no-store' });
      if (r.ok && !(r.headers.get('content-type') || '').includes('text/html')) {
        return { f: normalizeFeatures(await r.json()), source: `data/osm/${s.id}.json` };
      }
    } catch { /* next step */ }
  }
  const key = 'liwa-osm2:' + [bbox.south, bbox.west, bbox.north, bbox.east].map((v) => v.toFixed(4)).join(',');
  try { const c = localStorage.getItem(key); if (c) return { f: normalizeFeatures(JSON.parse(c)), source: 'ذاكرة المتصفح' }; } catch { /* */ }
  const f = await fetchOverpass(bbox, { onTry: (ep) => { $('loader-msg').textContent = `OpenStreetMap: ${new URL(ep).host}…`; } });
  try { localStorage.setItem(key, JSON.stringify(f)); } catch { /* storage full */ }
  return { f, source: 'Overpass API (مباشر)' };
}

const polyToLocal = (geo, geometry) => geometry.map(([lat, lon]) => { const p = geo.toLocal(lat, lon); return [p.x, p.z]; });
const inside = (pts, half) => pts.some(([x, z]) => Math.abs(x) < half && Math.abs(z) < half);

// ---------- Building a site (the full pipeline) ----------
async function loadSite(s, opts = {}) {
  const token = ++loadToken;
  const exaggeration = opts.exaggeration ?? 1;
  const sfsStrength = opts.sfs ?? 1;
  const source = opts.imagery ?? imagerySource;
  $('loader').classList.remove('hidden');
  resetStages();
  playing = false; updatePlay();
  const tStart = performance.now();
  const size = Math.min(4000, Math.max(500, s.size || 2000));
  const half = size / 2;
  const geo = createGeo(s.lat, s.lon);
  const bbox = geo.bbox(size);

  // --- 1) Fetch ---
  const prog = { dem: '…', img: '…', osm: '…' };
  const showProg = () => { $('loader-msg').textContent = `${LT.dem} ${prog.dem} · ${LT.img} ${prog.img} · ${LT.osm} ${prog.osm}`; };
  stage('ingest');
  showProg();
  const [dem, img, osm] = await Promise.all([
    fetchDEM(bbox, { onProgress: (d, t) => { prog.dem = `${d}/${t}`; showProg(); } }).catch((e) => { console.warn(e); return null; }),
    fetchImagery(bbox, { source, maxSize: MAX_TEX, onProgress: (d, t) => { prog.img = `${d}/${t}`; showProg(); } }).catch((e) => { console.warn(e); return null; }),
    getFeatures(s, geo.bbox(size + 400)).then((r) => { prog.osm = LT.osmDone; showProg(); return r; })
      .catch((e) => { console.warn(e); return { f: normalizeFeatures([]), source: 'غير متاح', error: e.message }; }),
  ]);
  if (token !== loadToken) return;

  let roads = waysToLocal(osm.f.ways, geo, half, 3);
  let syntheticRoad = false;
  if (!roads.length && !(EMBED && EMBED.osm)) {   // embedded: a zone with no road stays without one (no invented road)
    syntheticRoad = true;
    roads = [{ highway: 'tertiary', name: 'طريق افتراضي', width: 7, kind: 'asphalt', rank: 3, pts: resample([[0, -half + 5], [0, half - 5]], 3) }];
  }
  // Join nearby segment ends (<= 15 m) before levelling the ground, then the distance field and enclosed islands
  const junctions = syntheticRoad ? { joined: 0, extended: 0 } : connectRoads(roads, { reach: 15, half });
  const field = buildRoadField(roads, size, { islandArea: 1500, narrow: 6 });
  // Clearance for buildings and fences: 5 m from the asphalt edge (= 4.3 m from the 0.7 m shoulder edge); pushed up to 8 m away or dropped
  const BUILD_CLEAR = 5 - 0.7;
  const clearance = { moved: 0, removed: 0, fences: 0 };
  const osmBuildings = [];
  for (const b of osm.f.buildings) {
    const pts = polyToLocal(geo, b.geometry);
    if (!inside(pts, half)) continue;
    const c = field.clearPolygon(pts, BUILD_CLEAR);
    if (!c) { clearance.removed++; continue; }
    if (c.moved) clearance.moved++;
    osmBuildings.push({ ...b, pts: c.pts });
  }
  const barriers = [];
  for (const b of osm.f.barriers) {
    const pts = polyToLocal(geo, b.geometry);
    if (!inside(pts, half - 2)) continue;
    // A fence is a line: it is split at the stretches close to the road instead of being dropped whole
    let run = [];
    const flush = () => { if (run.length > 1) barriers.push({ ...b, pts: run }); run = []; };
    for (let k = 0; k < pts.length; k++) {
      if (field.dist(pts[k][0], pts[k][1]) < BUILD_CLEAR) { clearance.fences++; flush(); } else run.push(pts[k]);
    }
    flush();
  }
  const lamps = osm.f.lamps.map(([lat, lon]) => geo.toLocal(lat, lon)).filter((p) => Math.abs(p.x) < half && Math.abs(p.z) < half);

  const segments = isTouch ? Math.min(320, Math.round(size / 6)) : Math.min(560, Math.round(size / 3.9));
  const rawHeight = dem ? (x, z) => { const g = geo.toLatLon(x, z); return dem.sample(g.lat, g.lon); } : duneHeight;
  const rawGrid = sampleGrid(size, segments, rawHeight);

  // --- 2) Image analysis ---
  stage('analyze', img ? LT.classify : LT.noImg);
  await nextFrame();
  let analysis = null, W = 0;
  if (img) {
    W = Math.max(256, Math.min(isTouch ? 1400 : 2048, Math.round(size / Math.max(1, img.resolution))));
    const rgba = imagePixels(img.canvas, W, W);
    const { roadMask, buildingMask } = rasterizeMasks(W, W, size, roads.filter(() => !syntheticRoad), osmBuildings);
    try {
      analysis = await runAnalysis({
        rgba, W, H: W, size, roadMask, buildingMask, hGrid: rawGrid, G: segments + 1,
        sun: DEFAULT_SUN, sfsStrength: source === 'esri' ? sfsStrength : 0,
      });
    } catch (e) { console.warn('[analysis]', e); }
  }
  if (token !== loadToken) return;
  const classAt = analysis ? classSampler(analysis.cls, W, W, size) : null;

  // --- 3) Terrain ---
  stage('terrain', LT.vert((segments + 1) ** 2 / 1000 | 0));
  await nextFrame();
  clearSite();
  let satTexture = null, overlayTexture = null;
  if (img) {
    satTexture = new THREE.CanvasTexture(img.canvas);
    satTexture.colorSpace = THREE.SRGBColorSpace;
    satTexture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  }
  if (analysis) {
    overlayTexture = new THREE.CanvasTexture(buildOverlay(analysis.cls, W, W, img.canvas));
    overlayTexture.colorSpace = THREE.SRGBColorSpace;
  }
  const terrain = buildTerrain({
    size, segments, rawGrid, roads, exaggeration,
    detail: analysis?.sfs, sandW: analysis?.sandW, classAt, islands: field,
    uvFn: img ? (x, z) => { const g = geo.toLatLon(x, z); return img.uv(g.lat, g.lon); } : null,
    sandMap: sandTexShared, rippleNormal: rippleShared, satTexture, overlayTexture,
  });
  heightAt = terrain.heightAt;
  scene.add(terrain.mesh);

  // --- 4) Roads ---
  stage('roads', LT.segs(roads.length));
  await nextFrame();
  const roadObj = buildRoads(roads, { driftAlpha, sandTex: makeSandMap(256), heightAt });
  scene.add(roadObj.group);
  const ridx = roadIndex(roads, 25);
  // Clearance: no tree or shrub closer than 3.5 m to the asphalt edge, and none inside a median
  const clearOfLanes = makeClearance(roads, { minAsphalt: 3.5, minTrack: 1.5 });
  // + islands and triangles enclosed by roads, and strips narrower than 6 m
  const isClearOfRoad = (x, z) => clearOfLanes(x, z) && !field.islandAt(x, z);
  const VEG_TYPES = new Set([...TREE_TYPES, 'palm', 'shrub']);
  let rejected = 0;

  // --- 5) Models ---
  stage('assets');
  await nextFrame();
  const px2local = (p) => (p / W) * size - half;
  const items = [];
  // (a) Trees and palms found in the image
  let nPalm = 0, nWild = 0;
  if (EMBED && Array.isArray(EMBED.existing)) {
    const cr = analysis ? analysis.crowns : [], cell = new Map(), key = (x, z) => Math.floor(x / 4) + ',' + Math.floor(z / 4);
    for (let k = 0; k < cr.length; k += 4) if (cr[k + 3]) { const x = px2local(cr[k] + 0.5), z = px2local(cr[k + 1] + 0.5); cell.set(key(x, z), 1); }
    const palmNear = (x, z) => { for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (cell.has(key(x + a * 4, z + b * 4))) return true; return false; };
    EMBED.existing.forEach(([la, lo, r], k) => {
      const { x, z } = geo.toLocal(la, lo);
      if (Math.abs(x) > half - 2 || Math.abs(z) > half - 2) return;
      if (!isClearOfRoad(x, z)) { rejected++; return; }
      if (palmNear(x, z)) { items.push({ type: 'palm', x, z, rot: Math.round(hash2(k, 1, 5) * 360), scale: 0.8 + 0.35 * hash2(k, 2, 5), source: 'detected' }); nPalm++; }
      else { items.push({ type: 'ghaf', x, z, rot: Math.round(hash2(k, 3, 5) * 360), scale: Math.min(1.3, Math.max(0.45, (r || 3) / 4)), source: 'detected' }); nWild++; }
    });
  } else if (analysis) {
    const cr = analysis.crowns;
    for (let k = 0; k < cr.length; k += 4) {
      const x = px2local(cr[k] + 0.5), z = px2local(cr[k + 1] + 0.5);
      if (Math.abs(x) > half - 2 || Math.abs(z) > half - 2) continue;
      if (!isClearOfRoad(x, z)) { rejected++; continue; }
      if (cr[k + 3]) { items.push({ type: 'palm', x, z, rot: Math.round(hash2(k, 1, 5) * 360), scale: 0.8 + 0.35 * hash2(k, 2, 5), source: 'detected' }); nPalm++; }
      else { items.push({ type: 'ghaf', x, z, rot: Math.round(hash2(k, 3, 5) * 360), scale: 0.55 + 0.45 * cr[k + 2], source: 'detected' }); nWild++; }
    }
  }
  // (b) Fences and street lamps from OSM
  const fences = fenceItems(barriers.filter((b) => b.kind === 'fence' || b.kind === 'hedge'))
    .filter((f) => { if (field.dist(f.x, f.z) >= BUILD_CLEAR) return true; clearance.fences++; return false; });
  items.push(...fences);
  for (const p of lamps) {
    const n = ridx.nearest(p.x, p.z);
    let rot = 0;
    if (n.road) { const a = n.road.pts[Math.max(0, n.i - 1)], b = n.road.pts[Math.min(n.road.pts.length - 1, n.i + 1)]; rot = (Math.atan2(-(b[1] - a[1]), b[0] - a[0]) * 180) / Math.PI + (((p.x - n.road.pts[n.i][0]) * -(b[1] - a[1]) + (p.z - n.road.pts[n.i][1]) * (b[0] - a[0])) > 0 ? -90 : 90); }
    items.push({ type: 'lamp_post', x: p.x, z: p.z, rot, source: 'osm' });
  }
  // Modern street lamps on the main roads (medians + sides), avoiding duplicates of OSM lamps
  const genLamps = syntheticRoad ? [] : roadLamps(roads).filter((l) => !lamps.some((p) => Math.hypot(p.x - l.x, p.z - l.z) < 20));
  items.push(...genLamps);
  // (c) Structures: OSM + those detected in the image (that do not overlap OSM)
  const detected = (analysis?.structures || []).map((st) => ({
    x: px2local(st.cx + 0.5), z: px2local(st.cy + 0.5), len: st.len, wid: st.wid, ang: st.ang, area: st.area,
  })).filter((st) => {
    // Rectangle of a detected structure: pushed away from the road or dropped
    const c = field.clearPolygon(rectCorners(st.x, st.z, st.len, st.wid, st.ang), BUILD_CLEAR);
    if (!c) { clearance.removed++; return false; }
    if (c.moved) {
      clearance.moved++;
      st.x = c.pts.reduce((s, p) => s + p[0], 0) / 4; st.z = c.pts.reduce((s, p) => s + p[1], 0) / 4;
    }
    return true;
  });
  const structures = buildStructures({ osmBuildings, detected, walls: barriers.filter((b) => b.kind === 'wall' || b.kind === 'retaining_wall'), heightAt });
  if (structures) scene.add(structures);

  // (d) Rimth plan: from scene.json inside the area, or an automatic belt on open sand only
  const isFree = classAt ? (x, z, r) => {
    for (const [dx, dz] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) {
      const c = classAt(x + dx, z + dz);
      if (c !== C.SAND && c !== C.SLIP && c !== C.SABKHA) return false;
    }
    return true;
  } : null;
  const fromFile = [];
  const sameSite = sceneData.site && s.id && sceneData.site.id === s.id;
  for (const it of sceneData.items || []) {
    let x, z;
    if (Number.isFinite(it.lat) && Number.isFinite(it.lon)) ({ x, z } = geo.toLocal(it.lat, it.lon));
    else if (sameSite && Number.isFinite(it.x) && Number.isFinite(it.z)) ({ x, z } = it);
    else continue;
    if (Math.abs(x) < half - 2 && Math.abs(z) < half - 2) fromFile.push({ ...it, x, z, source: 'rmth' });
  }
  const auto = !fromFile.some((i) => TREE_TYPES.has(i.type) || i.type === 'palm_fence');
  const isFreeAndClear = (x, z, r) => isClearOfRoad(x, z) && (!isFree || isFree(x, z, r));
  let plan = auto ? generateBelt(roads, { half, isFree: isFreeAndClear }) : fromFile;
  // Final filter (includes scene.json items): trees and shrubs only; windbreaks are allowed near the road
  plan = plan.filter((it) => {
    if (it.type === 'palm_fence') { if (field.dist(it.x, it.z) >= BUILD_CLEAR) return true; clearance.fences++; return false; }
    if (!VEG_TYPES.has(it.type) || isClearOfRoad(it.x, it.z)) return true;
    rejected++; return false;
  });
  items.push(...plan);

  // (e) Ground detail: dry shrubs and scattered pebbles at tree bases (breaks up repetition)
  const ground = [];
  items.forEach((it, k) => {
    if (!TREE_TYPES.has(it.type) && it.type !== 'palm') return;
    const h = (n) => hash2(k, n, 77);
    if (h(1) < 0.55 && ground.length < 9000) ground.push({ type: 'pebbles', x: it.x + (h(2) - 0.5), z: it.z + (h(3) - 0.5), rot: h(4) * 360, scale: 0.8 + h(5) * 0.6, source: 'detail' });
    if (it.type !== 'arta' && h(6) < 0.4 && ground.length < 9000) {
      const a = h(7) * Math.PI * 2, d = 1.6 + h(8) * 2.2;
      const sx = it.x + Math.cos(a) * d, sz = it.z + Math.sin(a) * d;
      if (isClearOfRoad(sx, sz)) ground.push({ type: 'shrub', x: sx, z: sz, rot: h(9) * 360, scale: 0.7 + h(10) * 0.8, source: 'detail' });
    }
  });
  items.push(...ground);

  const groups = buildGroups(items);
  const { heads: lampHeads, pools: lampPools } = buildLampLights(items);
  const moundBase = moundSpots(roads, heightAt, 320);
  const mounds = new THREE.InstancedMesh(
    new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0xdfc199, map: makeSandMap(128), roughness: 1 }),
    Math.max(1, moundBase.length),
  );
  mounds.count = moundBase.length;
  mounds.castShadow = mounds.receiveShadow = true;
  mounds.frustumCulled = false;
  scene.add(mounds);
  stage('done');

  site = {
    def: s, geo, size, terrain, roads, roadObj, groups, mounds, moundBase, structures, items, plan, auto, lampHeads, lampPools,
    dem, img, osm, syntheticRoad, analysis, classAt, segments,
    counts: { rejected, clearance, junctions, islands: field.stats, palm: nPalm, wild: nWild, structOsm: osmBuildings.length, structDet: detected.length, fences: fences.length, lamps: lamps.length + genLamps.length, lampsOsm: lamps.length },
    totalMs: performance.now() - tStart,
  };

  walk.bounds = half - 15;
  // wind shadow: current height of each sheltering item (plan plants grow with the year; fences and detected plants are full size)
  const H0 = { palm_fence: 1.45, palm: 6, shrub: 0.8 };
  windShadow.setSite(items, half, (it, yr) => (REAL_HEIGHT[it.type] || H0[it.type] || 0) * (it.type === 'palm_fence' ? 1 : it.scale || 1) * (it.source === 'rmth' && TREE_TYPES.has(it.type) ? growthAt(it.type, yr) : 1));
  roadViewMode = null; $('btn-road').textContent = tr('زاوية الطريق', 'Road angle');
  orbit.maxDistance = size * 1.1;
  if (!(EMBED && placeNearPlan(plan))) placeOnRoad(roads);
  if (mode === 'orbit') setMode('orbit');
  terrain.setTexture(textureMode);
  applyTime(timeMode);
  renderSiteInfo();
  setYear(year);
  $('loader').classList.add('hidden');
}

// Embedded: start a short walk away from the planted area, facing it (the plant nearest the planting's centre)
function placeNearPlan(plan) {
  const P = plan.filter((i) => TREE_TYPES.has(i.type) || i.type === 'palm'); if (!P.length) return false;
  const cx = P.reduce((a, i) => a + i.x, 0) / P.length, cz = P.reduce((a, i) => a + i.z, 0) / P.length;
  const p = P.reduce((b, i) => (Math.hypot(i.x - cx, i.z - cz) < Math.hypot(b.x - cx, b.z - cz) ? i : b));
  let dx = -p.x, dz = -p.z; const l = Math.hypot(dx, dz); if (l < 1) { dx = 0; dz = 1; } else { dx /= l; dz /= l; }
  const x = p.x + dx * 18, z = p.z + dz * 18; walk.placeAt(x, z, Math.atan2(-(p.x - x), -(p.z - z))); return true;
}
// Road view: the camera goes to the protected road nearest the planted area, at a driver's eye height (1.2 m, in the lane) or a
// pedestrian's (1.7 m, on the shoulder), looking across the road towards the stabilised dunes. Each press switches driver / pedestrian.
let roadViewMode = null;
function roadView() {
  if (!site) return;
  const roads = site.roads || [], P = site.plan.filter((i) => TREE_TYPES.has(i.type) || i.type === 'palm_fence'); if (!P.length) return;
  const tiers = [roads.filter((r) => r.rank >= 3 && !r.highway.endsWith('_link')), roads.filter((r) => MAIN_ROADS.has(r.highway)), roads];
  // the road point closest to any planted belt (sampled), then the belt items within 120 m of it give the view target
  const SP = P.filter((_, k) => k % Math.max(1, Math.floor(P.length / 1500)) === 0);
  let best = null;
  for (const list of tiers) { for (const r of list) for (let i = 0; i < r.pts.length; i += 2) { const p = r.pts[i]; for (const q of SP) { const d = Math.hypot(p[0] - q.x, p[1] - q.z); if (!best || d < best.d) best = { d, r, i }; } } if (best) break; }
  if (!best) return;
  const near = P.filter((q) => Math.hypot(q.x - best.r.pts[best.i][0], q.z - best.r.pts[best.i][1]) < best.d + 120);
  const cx = near.reduce((a, i) => a + i.x, 0) / near.length, cz = near.reduce((a, i) => a + i.z, 0) / near.length;
  roadViewMode = roadViewMode === 'low' ? 'high' : 'low';
  const { r, i } = best, a = r.pts[Math.max(0, i - 1)], b = r.pts[Math.min(r.pts.length - 1, i + 1)];
  const tx = b[0] - a[0], tz = b[1] - a[1]; let nx = -tz, nz = tx; const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
  if (nx * (cx - r.pts[i][0]) + nz * (cz - r.pts[i][1]) < 0) { nx = -nx; nz = -nz; }   // the side facing the plan
  // the drone hovers over the road edge facing the plan: low (12 m) or high (40 m) shot, the target on the planted belts
  const alt = roadViewMode === 'low' ? 12 : 40, back = roadViewMode === 'low' ? 10 : 45, x = r.pts[i][0] - nx * back, z = r.pts[i][1] - nz * back;
  orbit.target.set(cx, heightAt(cx, cz), cz);
  camera.position.set(x, heightAt(x, z) + alt, z);
  orbit.update();
  $('btn-road').textContent = roadViewMode === 'low' ? tr('زاوية الطريق: درون 12 م', 'Road angle: drone 12 m') : tr('زاوية الطريق: درون 40 م', 'Road angle: drone 40 m');
}
function placeOnRoad(roads) {
  const tiers = [roads.filter((r) => r.rank >= 3 && !r.highway.endsWith('_link')), roads.filter((r) => MAIN_ROADS.has(r.highway)), roads];
  const list = tiers.find((t) => t.length) || [];
  let best = null;
  for (const r of list) r.pts.forEach((p, i) => { const d = Math.hypot(p[0], p[1]); if (!best || d < best.d) best = { d, r, i }; });
  if (!best) { walk.placeAt(0, 0, 0); return; }
  const { r, i } = best;
  const a = r.pts[Math.max(0, i - 1)], b = r.pts[Math.min(r.pts.length - 1, i + 1)];
  const tx = b[0] - a[0], tz = b[1] - a[1];
  let nx = -tz, nz = tx; const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
  if (nx * WIND_FROM[0] + nz * WIND_FROM[1] < 0) { nx = -nx; nz = -nz; }
  walk.placeAt(r.pts[i][0] + nx * (r.width / 2 + 1.5), r.pts[i][1] + nz * (r.width / 2 + 1.5), Math.atan2(-tx, -tz) + 0.3);
}

function clearSite() {
  if (!site) return;
  windShadow.clear();
  scene.remove(site.terrain.mesh); site.terrain.dispose();
  scene.remove(site.roadObj.group); site.roadObj.dispose();
  for (const g of site.groups) for (const m of g.meshes) { scene.remove(m); m.dispose(); }
  if (site.structures) { scene.remove(site.structures); site.structures.userData.dispose(); }
  if (site.lampPools) { scene.remove(site.lampPools); site.lampPools.geometry.dispose(); site.lampPools.material.dispose(); site.lampPools.dispose(); }
  scene.remove(site.mounds); site.mounds.geometry.dispose(); site.mounds.material.map.dispose(); site.mounds.material.dispose(); site.mounds.dispose();
  site = null;
}

// ---------- Instanced drawing (InstancedMesh) ----------
// Groups: model type x (growing plan / fixed existing)
// Pole lamp heads (for the point lights) + warm light pools on the ground under each head (additive, no lighting cost)
let poolTex = null;
function buildLampLights(items) {
  const heads = [];
  for (const it of items) {
    if (it.type !== 'lamp_post' && it.type !== 'lamp_double') continue;
    const th = THREE.MathUtils.degToRad(it.rot || 0), base = heightAt(it.x, it.z);
    for (const s of it.type === 'lamp_double' ? [1, -1] : [1]) {
      const hx = it.x + Math.cos(th) * 2.1 * s, hz = it.z - Math.sin(th) * 2.1 * s;
      heads.push(new THREE.Vector3(hx, base + 10.2, hz));
    }
  }
  if (!heads.length) return { heads, pools: null };
  if (!poolTex) {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    poolTex = new THREE.CanvasTexture(c);
  }
  const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    map: poolTex, color: 0xffcf8f, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6,
  });
  const pools = new THREE.InstancedMesh(geo, mat, heads.length);
  const m4 = new THREE.Matrix4();
  heads.forEach((h, i) => {
    m4.makeScale(17, 1, 17).setPosition(h.x, heightAt(h.x, h.z) + 0.14, h.z);
    pools.setMatrixAt(i, m4);
  });
  pools.visible = false;
  pools.renderOrder = 2;
  scene.add(pools);
  return { heads, pools };
}

const CHUNK = 500;          // m
const FAR_WALK = 1350;      // m: anything beyond melts into the horizon fog while walking, so it is not drawn
function buildGroups(items) {
  const buckets = new Map();
  for (const it of items) {
    if (!models[it.type]) { console.warn(`نوع غير معروف: ${it.type}`); continue; }
    const grows = it.source === 'rmth' && TREE_TYPES.has(it.type);
    // Spatial split (CHUNK m squares) so view and shadow culling work per square
    const key = it.type + (grows ? ':plan' : ':fixed') + ':' + Math.floor(it.x / CHUNK) + ',' + Math.floor(it.z / CHUNK);
    if (!buckets.has(key)) buckets.set(key, { type: it.type, grows, list: [] });
    buckets.get(key).list.push(it);
  }
  return [...buckets.values()].map((b) => buildInstances(b.type, b.grows, models[b.type].parts, b.list));
}

// Deterministic random variation per instance: size (small for the plan species, see SIZE_VAR), rotation, slight tilt and colour tone, so trees do not look cloned
const VARIED = { ghaf: 0.07, samr: 0.06, arta: 0.12, flower: 0.1, palm: 0.05, shrub: 0.15 };
// size spread per instance (plus or minus): small for the plan species so heights stay true to the real sizes
const SIZE_VAR = { ghaf: 0.08, samr: 0.08, arta: 0.1, flower: 0.25, palm: 0.25, shrub: 0.3 };
const NO_SHADOW = new Set(['pebbles', 'road_segment']);
function buildInstances(type, grows, parts, list) {
  const meshes = parts.map(({ geometry, material }) => {
    const m = new THREE.InstancedMesh(geometry, material, list.length);
    m.castShadow = !NO_SHADOW.has(type);
    m.receiveShadow = true;
    m.frustumCulled = false;
    m.name = type;
    scene.add(m);
    return m;
  });
  const UP = new THREE.Vector3(0, 1, 0), axis = new THREE.Vector3(), tq = new THREE.Quaternion(), c = new THREE.Color();
  const tilt = VARIED[type];
  const base = list.map((it, i) => {
    const h = (n) => hash2(Math.round(it.x * 10), Math.round(it.z * 10), n + type.length * 31);
    const quat = new THREE.Quaternion().setFromAxisAngle(UP, THREE.MathUtils.degToRad(it.rot ?? h(1) * 360));
    let s = it.scale ?? 1;
    if (tilt != null) {
      s *= 1 + (2 * h(2) - 1) * (SIZE_VAR[type] ?? 0.3);
      const a = h(3) * Math.PI * 2;
      axis.set(Math.cos(a), 0, Math.sin(a));
      quat.premultiply(tq.setFromAxisAngle(axis, (h(4) - 0.5) * 2 * tilt));
      // Colour variation: lighter / darker, sometimes leaning to dusty yellow
      const k = 0.86 + 0.26 * h(5), warm = (h(6) - 0.4) * 0.12;
      c.setRGB(k * (1 + warm), k, k * (1 - warm * 1.6));
      for (const m of meshes) m.setColorAt(i, c);
    }
    return {
      pos: new THREE.Vector3(it.x, heightAt(it.x, it.z) - (tilt != null ? 0.06 : 0), it.z),
      quat, s,
      // a windbreak panel stretches only along its length: its height above the sand stays real
      sv: type === 'palm_fence' ? new THREE.Vector3(s, 1, 1) : new THREE.Vector3(s, s, s),
    };
  });
  if (tilt != null) for (const m of meshes) if (m.instanceColor) m.instanceColor.needsUpdate = true;
  // Bounding sphere of the square (for camera and shadow culling)
  const center = new THREE.Vector3();
  for (const b of base) center.add(b.pos);
  center.divideScalar(Math.max(1, base.length));
  let rad = 0, maxS = 0;
  for (const b of base) { rad = Math.max(rad, b.pos.distanceTo(center)); maxS = Math.max(maxS, b.s); }
  for (const m of meshes) {
    if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
    m.boundingSphere = new THREE.Sphere(center, rad + (m.geometry.boundingSphere.center.length() + m.geometry.boundingSphere.radius) * Math.max(1, maxS) + 1);
    m.frustumCulled = true;
  }
  const g = { type, grows, meshes, base, count: list.length, center, radius: rad };
  applyGrowth(g, year);
  return g;
}

const _m = new THREE.Matrix4(), _s = new THREE.Vector3(), _ms = new THREE.Vector3();
function applyGrowth(g, yr) {
  const k = g.grows ? growthAt(g.type, yr) : 1;
  for (let i = 0; i < g.base.length; i++) {
    const b = g.base[i];
    _m.compose(b.pos, b.quat, _s.copy(b.sv).multiplyScalar(k));
    for (const m of g.meshes) m.setMatrixAt(i, _m);
  }
  for (const m of g.meshes) m.instanceMatrix.needsUpdate = true;
}

// ---------- Sand drift ----------
function makeParticles() {
  const P = 1400;
  const pos = new Float32Array(P * 3);
  const data = Array.from({ length: P }, () => ({ a: (Math.random() - 0.5) * 120, b: (Math.random() - 0.5) * 120, h: Math.random() * 1.4, v: 0.6 + Math.random() }));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const p = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xe9c08a, size: 0.07, transparent: true, opacity: 0.6, depthWrite: false }));
  p.frustumCulled = false;
  p.userData.data = data;
  scene.add(p);
  return p;
}

function updateParticles(dt, cx, cz) {
  if (!particles.visible) return;
  const arr = particles.geometry.attributes.position.array;
  const wx = -WIND_FROM[0], wz = -WIND_FROM[1];
  particles.userData.data.forEach((p, i) => {
    p.a += p.v * 6 * dt;
    if (p.a > 60) { p.a = -60; p.b = (Math.random() - 0.5) * 120; }
    const x = cx + wx * p.a - wz * p.b, z = cz + wz * p.a + wx * p.b;
    arr[i * 3] = x; arr[i * 3 + 1] = heightAt(x, z) + 0.05 + p.h * (0.6 + 0.4 * Math.sin(p.a * 0.7 + i)); arr[i * 3 + 2] = z;
  });
  particles.geometry.attributes.position.needsUpdate = true;
}

function applySand(yr) {
  const cover = sandCoverAt(yr);
  const f = Math.max(0.02, (cover - SAND_COVER.end) / (SAND_COVER.start - SAND_COVER.end));
  if (site?.roadObj.driftMesh) {
    site.roadObj.driftMesh.material.alphaTest = driftAlpha.threshold(cover);
    site.roadObj.driftMesh.visible = cover > 0.004;
  }
  if (site) {
    site.moundBase.forEach((b, i) => {
      // Mounds on the asphalt disappear completely by year 5; mounds on the outer shoulder stay small
      const k = b.onRoad ? Math.max(0, (cover - SAND_COVER.end) / (SAND_COVER.start - SAND_COVER.end)) : f;
      _ms.copy(b.scale).multiply(_s.set(0.25 + 0.75 * k, k, 0.25 + 0.75 * k));
      if (k <= 0.001) _ms.setScalar(0);
      _m.compose(b.pos, b.quat, _ms);
      site.mounds.setMatrixAt(i, _m);
    });
    site.mounds.instanceMatrix.needsUpdate = true;
  }
  particles.material.opacity = 0.75 * f;
  particles.visible = f > 0.05;
  return cover;
}

// ---------- Timeline ----------
function setYear(y) {
  year = Math.min(5, Math.max(1, y));
  if (site) for (const g of site.groups) if (g.grows) applyGrowth(g, year);
  const cover = applySand(year);
  $('year-slider').value = year;
  $('year-label').textContent = `${tr('السنة', 'Year')} ${Math.floor(year + 1e-6)}`;
  $('year-frac').textContent = Math.abs(year - Math.round(year)) < 0.02 ? '' : `(${year.toFixed(1)})`;
  if ($('stat-sand')) $('stat-sand').textContent = `${Math.round(cover * 100)}٪`;   // side panel removed; kept for embedders that add it
  if ($('stat-sand-bar')) $('stat-sand-bar').style.width = `${cover * 100}%`;
  for (const t of Object.keys(MATURE_HEIGHT)) if ($(`h-${t}`)) $(`h-${t}`).textContent = `${(MATURE_HEIGHT[t] * growthAt(t, year)).toFixed(1)} م`;
}

// ---------- Camera ----------
// The camera is always a free-flying drone: orbit (drag), zoom (wheel / pinch), pan (right drag) and keyboard flight
// (W A S D or arrows move over the ground, Q / E lower and raise, Shift faster). setMode keeps its name for the callers.
function setMode() {
  mode = 'orbit';
  walk.enabled = false;
  walk.unlock();
  // first view: the whole planted zone in frame (centre and size of the plan), otherwise the start point on the road
  const P = site ? site.plan : [];
  let cx = walk.pos.x, cz = walk.pos.z, far = Math.min(900, Math.max(220, (site ? site.size : 2000) * 0.22));
  if (P.length) { let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity; for (const i of P) { if (i.x < x0) x0 = i.x; if (i.x > x1) x1 = i.x; if (i.z < z0) z0 = i.z; if (i.z > z1) z1 = i.z; }
    cx = (x0 + x1) / 2; cz = (z0 + z1) / 2; far = Math.min(1800, Math.max(160, 0.62 * Math.hypot(x1 - x0, z1 - z0))); }
  const target = new THREE.Vector3(cx, heightAt(cx, cz), cz);
  const back = new THREE.Vector3(Math.sin(walk.yaw), 0, Math.cos(walk.yaw)).multiplyScalar(far);
  camera.position.copy(target).add(back).add(new THREE.Vector3(0, far * 0.75, 0));
  orbit.target.copy(target);
  orbit.enabled = true;
  orbit.update();
  setShadowBox(180);
  scene.fog.density = FOG.orbit * TIMES[timeMode].fog;
  document.body.dataset.mode = 'orbit';
}
const flyKeys = new Set();
function droneFly(dt) {
  if (!flyKeys.size) return;
  const k = (c) => flyKeys.has(c), f = (k('KeyW') || k('ArrowUp') ? 1 : 0) - (k('KeyS') || k('ArrowDown') ? 1 : 0), r = (k('KeyD') || k('ArrowRight') ? 1 : 0) - (k('KeyA') || k('ArrowLeft') ? 1 : 0), u = (k('KeyE') ? 1 : 0) - (k('KeyQ') ? 1 : 0);
  const fw = orbit.target.clone().sub(camera.position); fw.y = 0; if (fw.lengthSq() < 1e-6) fw.set(0, 0, -1); fw.normalize();
  const rt = new THREE.Vector3(-fw.z, 0, fw.x), dist = camera.position.distanceTo(orbit.target), v = Math.min(400, Math.max(25, dist * 0.9)) * (k('ShiftLeft') || k('ShiftRight') ? 2.5 : 1) * dt;
  const mv = fw.multiplyScalar(f * v).add(rt.multiplyScalar(r * v)), lim = site ? site.size / 2 - 20 : 1e9;
  const nx = Math.max(-lim, Math.min(lim, orbit.target.x + mv.x)), nz = Math.max(-lim, Math.min(lim, orbit.target.z + mv.z));
  mv.set(nx - orbit.target.x, 0, nz - orbit.target.z); orbit.target.add(mv); camera.position.add(mv);
  orbit.target.y = heightAt(orbit.target.x, orbit.target.z);
  if (u) camera.position.y += u * v * 0.8;
}

// ---------- Interface ----------
function renderModelStatus() {
  const ul = $('model-status'); if (!ul) return;
  ul.innerHTML = '';
  for (const t of MODEL_TYPES) {
    const ok = models[t].source === 'blender';
    const li = document.createElement('li');
    li.innerHTML = `<span>${MODEL_LABELS[t]}</span><code>${t}.glb</code><b class="${ok ? 'ok' : 'fb'}">${ok ? 'Blender ✓' : 'بديل مؤقت'}</b>`;
    ul.appendChild(li);
  }
}

function renderSiteInfo() {
  const s = site;
  const planN = (t) => s.plan.filter((i) => i.type === t).length;
  if ($('c-ghaf')) $('c-ghaf').textContent = planN('ghaf');
  if ($('c-samr')) $('c-samr').textContent = planN('samr');
  if ($('c-arta')) $('c-arta').textContent = planN('arta');
  if ($('c-flower')) { $('c-flower').textContent = planN('flower'); $('c-flower').closest('.stat').hidden = !planN('flower'); }
  if ($('c-fence')) $('c-fence').textContent = `${planN('palm_fence') * 4} م`;
  if ($('d-palm')) $('d-palm').textContent = s.counts.palm;
  if ($('d-wild')) $('d-wild').textContent = s.counts.wild;
  if ($('d-struct')) $('d-struct').textContent = `${s.counts.structOsm + s.counts.structDet}`;
  if ($('d-struct-src')) $('d-struct-src').textContent = `(OSM ${s.counts.structOsm} · صورة ${s.counts.structDet})`;
  if ($('d-lamps')) $('d-lamps').textContent = s.counts.lamps;
  if ($('site-title')) $('site-title').textContent = s.def.name || 'موقع مخصص';
  if ($('site-coords')) $('site-coords').textContent = `${formatLatLon(s.def.lat, s.def.lon)} · ${(s.size / 1000).toFixed(1)}×${(s.size / 1000).toFixed(1)} كم`;

  // Analysis layers
  const a = s.analysis;
  if ($('legend')) $('legend').innerHTML = a
    ? CLASS_INFO.map((c, i) => `<li><i style="background:rgb(${c.color})"></i><span>${c.name}</span><b>${(a.stats.fractions[i] * 100).toFixed(1)}٪</b></li>`).join('') +
      (a.stats.slipAzimuth != null ? `<li class="note">اتجاه أوجه الانهيار الغالب: ${Math.round(a.stats.slipAzimuth)}° (${compass(a.stats.slipAzimuth)})</li>` : '')
    : '<li class="note">تنبيه: لا توجد صورة قمر صناعي — لم يُجرَ التحليل</li>';

  const roadKm = s.roads.reduce((acc, r) => acc + (r.pts.length - 1) * 3, 0) / 1000;
  const rows = [
    ['الارتفاعات', s.dem ? `DEM حقيقي · z${s.dem.zoom} (~${Math.round(s.dem.resolution)} م/بكسل) · ${Math.round(s.terrain.minElevation)}–${Math.round(s.terrain.minElevation + s.terrain.maxHeight / s.terrain.exaggeration)} م` : 'تنبيه: تعذّر — تضاريس إجرائية', !!s.dem],
    ['الصور', s.img ? `${IMAGERY[s.img.source].name} · z${s.img.zoom} (~${s.img.resolution.toFixed(1)} م/بكسل)` : 'تنبيه: تعذّر — خامة رمال فقط', !!s.img],
    ['الشبكة', `${s.segments}×${s.segments} (${(s.size / s.segments).toFixed(1)} م) ${a && s.img.source === 'esri' && 1 ? '+ تفاصيل SfS' : ''}`, true],
    ['OSM', s.syntheticRoad ? `تنبيه: ${s.osm.error ? 'Overpass غير متاح' : 'لا طرق في النطاق'} — طريق افتراضي` : `${s.roads.length} مقطع طريق (${roadKm.toFixed(1)} كم) · ${s.osm.f.buildings.length} مبنى · ${s.osm.f.barriers.length} سياج · ${s.osm.f.lamps.length} إنارة${s.osm.f.legacy ? ' (طرق فقط)' : ''} — ${s.osm.source}`, !s.syntheticRoad],
    ['مسافة الأمان', `${s.counts.rejected} شجرة/شجيرة استُبعدت (أقرب من 3.5 م للإسفلت، أو داخل جزيرة وسطى، أو في ${s.counts.islands.islands} جزيرة/مثلث محصور بين الطرق)`, true],
    ['المباني والسياجات', `${s.counts.clearance.moved} مبنى أُزيح و${s.counts.clearance.removed} حُذف (أقرب من 5 م لطريق معبّد)، ${s.counts.clearance.fences} لوح سياج أُزيل`, true],
    ['التقاطعات', `${s.counts.junctions.extended} نهاية مُدّت حتى الطريق المجاور (≤ 15 م)، ${s.counts.junctions.joined} نقطة التقاء مُلئت`, true],
    ['خطة «رمث»', EMBED ? `الخطة المفتوحة في رمث${EMBED.receipt ? ' · الإيصال ' + EMBED.receipt : ''} (${s.plan.length} عنصر)${EMBED.note ? ' · ' + EMBED.note : ''}` : s.auto ? `حزام تلقائي على الرمال المفتوحة (${s.plan.length} عنصر)` : `data/scene.json (${s.plan.length} عنصر)`, true],
    ['زمن البناء', `${(s.totalMs / 1000).toFixed(1)} ث — ` + STAGES.map(([id]) => stageLog[id] != null ? `${(stageLog[id] / 1000).toFixed(1)}` : '–').join(' / '), true],
  ];
  if ($('sources')) $('sources').innerHTML = rows.map(([k, v, ok]) => `<li class="${ok ? '' : 'warn'}"><b>${k}</b><span>${v}</span></li>`).join('');
  $('attrib').textContent = [s.img && attribution(s.img.source), s.dem && attribution('dem'), !s.syntheticRoad && attribution('osm')].filter(Boolean).join(' · ');
}

const compass = (deg) => ['الشمال', 'الشمال الشرقي', 'الشرق', 'الجنوب الشرقي', 'الجنوب', 'الجنوب الغربي', 'الغرب', 'الشمال الغربي'][Math.round(deg / 45) % 8];

function setupUI() {
  const slider = $('year-slider');
  slider.addEventListener('input', () => { playing = false; updatePlay(); setYear(parseFloat(slider.value)); });
  $('btn-play').addEventListener('click', () => { playing = !playing; if (playing && year >= 5) setYear(1); updatePlay(); });
  document.querySelectorAll('[data-year]').forEach((b) => b.addEventListener('click', () => { playing = false; updatePlay(); setYear(+b.dataset.year); }));
  $('btn-road').addEventListener('click', () => roadView());
  $('btn-wind').addEventListener('click', () => { const on = !windShadow.visible; windShadow.setVisible(on); $('btn-wind').classList.toggle('on', on); $('btn-wind').setAttribute('aria-pressed', on); $('wind-key').hidden = !on; });
  $('btn-time').addEventListener('click', () => applyTime(TIME_ORDER[(TIME_ORDER.indexOf(timeMode) + 1) % TIME_ORDER.length]));
  $('btn-time').textContent = TIMES[timeMode].label;
  $('btn-help').addEventListener('click', () => { walk.unlock(); $('intro').classList.remove('hidden'); });
  $('btn-start').addEventListener('click', (e) => {
    e.stopPropagation();
    $('intro').classList.add('hidden');
  });
  window.addEventListener('keydown', (e) => {
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName) || !$('picker').classList.contains('hidden')) return;
    if (/^(Key[WASDQE]|Arrow(Up|Down|Left|Right)|Shift(Left|Right))$/.test(e.code)) { flyKeys.add(e.code); if (e.code.startsWith('Arrow')) e.preventDefault(); }
    if (e.code === 'KeyP') $('btn-play').click();
    if (e.code === 'KeyL') $('btn-time').click();
    if (e.code.startsWith('Digit')) { const d = +e.code.slice(5); if (d >= 1 && d <= 5) { playing = false; updatePlay(); setYear(d); } }
  });
  window.addEventListener('keyup', (e) => flyKeys.delete(e.code));
  window.addEventListener('blur', () => flyKeys.clear());
  document.addEventListener('pointerlockchange', () => document.body.classList.toggle('locked', walk.isLocked));
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });
}

function goTo({ lat, lon, size }) {
  history.replaceState(null, '', `?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}&size=${size}`);
  loadSite({ id: null, name: 'موقع مخصص', lat, lon, size });
}

function updatePlay() { $('btn-play').textContent = playing ? '❚❚' : '▶'; }

// Export the scene items in the geographic scene.json format (lat/lon): plan + detected
function exportScene() {
  if (!site) return;
  const r7 = (v) => Math.round(v * 1e7) / 1e7;
  const items = site.items.map((it) => {
    const g = site.geo.toLatLon(it.x, it.z);
    const o = { type: it.type, lat: r7(g.lat), lon: r7(g.lon) };
    if (it.rot) o.rot = Math.round(it.rot);
    if (it.scale) o.scale = Math.round(it.scale * 100) / 100;
    if (it.source) o.source = it.source;
    return o;
  });
  const s = site.def;
  const json = `{\n  "meta": ${JSON.stringify({ name: s.name, exported: new Date().toISOString(), crs: 'WGS84 (lat, lon بالدرجات)', sources: 'rmth = خطة التشجير، detected = مكتشف من الصورة، osm = OpenStreetMap' })},\n  "site": ${JSON.stringify({ id: s.id, lat: s.lat, lon: s.lon, size: site.size })},\n  "items": [\n${items.map((i) => '    ' + JSON.stringify(i)).join(',\n')}\n  ]\n}\n`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  a.download = 'scene.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- Loop ----------
const clock = new THREE.Clock();
let fpsAcc = 0, fpsFrames = 0, geoAcc = 0;
function tick() {
  const dt = Math.min(0.1, clock.getDelta());
  if (!site) { renderer.render(scene, camera); return; }
  if (playing) {
    const y = year + dt * 0.45;
    if (y >= 5) { playing = false; updatePlay(); }
    setYear(y);
  }
  let focus;
  {
    droneFly(dt);
    orbit.update();
    const minY = heightAt(camera.position.x, camera.position.z) + 3;
    if (camera.position.y < minY) camera.position.y = minY;
    focus = orbit.target;
  }
  sun.target.position.set(focus.x, focus.y, focus.z);
  sun.position.copy(sun.target.position).addScaledVector(sunDir, 600);
  sky.position.copy(camera.position);
  stars.position.copy(camera.position);
  // The 6 lamps nearest the camera carry real point lights (sunset / night)
  lampTimer -= dt;
  if (lampTimer <= 0 && site.lampHeads?.length) {
    lampTimer = 0.3;
    const k = TIMES[timeMode].lamps;
    if (k > 0) {
      const near = site.lampHeads.map((h) => [h.distanceToSquared(camera.position), h]).sort((a, b) => a[0] - b[0]).slice(0, LAMP_LIGHTS.length);
      LAMP_LIGHTS.forEach((l, i) => {
        if (near[i]) { l.position.copy(near[i][1]).y -= 0.4; l.intensity = 260 * k; } else l.intensity = 0;
      });
    }
  }
  updateParticles(dt, focus.x, focus.z);
  windShadow.update(dt, year, camera.position.distanceTo(orbit.target), camera.position);
  renderer.render(scene, camera);

  fpsAcc += dt; fpsFrames++; geoAcc += dt;
  if (geoAcc > 0.25) {
    geoAcc = 0;
    // Hide distant model squares behind the fog while walking
    for (const g of site.groups) {
      const vis = mode === 'orbit' || camera.position.distanceTo(g.center) - g.radius < FAR_WALK;
      for (const m of g.meshes) m.visible = vis;
    }
    const g = site.geo.toLatLon(focus.x, focus.z);
    const asl = site.terrain.minElevation + heightAt(focus.x, focus.z) / site.terrain.exaggeration;
    const c = site.classAt?.(focus.x, focus.z);
    if ($('geo-pos')) $('geo-pos').textContent = formatLatLon(g.lat, g.lon);
    if ($('geo-elev')) $('geo-elev').textContent = (site.dem ? `${Math.round(asl)} م ف.س.ب` : '') + (c >= 0 ? ` · ${CLASS_INFO[c].name}` : '');
  }
  if (fpsAcc > 0.5) {
    if ($('fps')) $('fps').textContent = `${Math.round(fpsFrames / fpsAcc)} FPS · ${renderer.info.render.calls} draw calls · ${(renderer.info.render.triangles / 1e6).toFixed(2)}M مثلث`;
    fpsAcc = 0; fpsFrames = 0;
  }
}
