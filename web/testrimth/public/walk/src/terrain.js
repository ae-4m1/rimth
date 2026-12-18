// Terrain rebuild: real DEM + shape-from-shading detail over the sand + levelling of road corridors
// and three surface looks: satellite imagery (blended with PBR sand textures) / procedural sand / analysis layers.
import * as THREE from 'three';
import { fbm, smoothstep } from './noise.js';

// Procedural fallback (when the DEM cannot be loaded): rolling dunes
export function duneHeight(x, z) {
  const warp = fbm(x * 0.0021, z * 0.0021, 3, 5) * 140;
  const u = (x + warp) * 0.0085, v = (z * 0.42 + warp * 0.35) * 0.0085;
  const ridge = Math.pow(1 - Math.abs(fbm(u, v, 4, 1) * 2 - 1), 2.6);
  return 34 * ridge + 9 * fbm(x * 0.003, z * 0.003, 3, 2) + 1.1 * fbm(x * 0.045, z * 0.045, 2, 3);
}

// Samples the height source on a (segments+1)^2 grid in row order (z then x)
export function sampleGrid(size, segments, rawHeight) {
  const row = segments + 1, step = size / segments, half = size / 2;
  const g = new Float32Array(row * row);
  for (let iz = 0; iz < row; iz++) for (let ix = 0; ix < row; ix++) g[iz * row + ix] = rawHeight(-half + ix * step, -half + iz * step);
  return g;
}

function smoothProfile(ys, radius, passes = 2) {
  let a = Float32Array.from(ys);
  for (let p = 0; p < passes; p++) {
    const b = new Float32Array(a.length);
    for (let i = 0; i < a.length; i++) {
      let s = 0, n = 0;
      for (let k = Math.max(0, i - radius); k <= Math.min(a.length - 1, i + radius); k++) { s += a[k]; n++; }
      b[i] = s / n;
    }
    a = b;
  }
  return a;
}

// Injects the sand mask into a Standard material: normal ripples + colour grain show on the sand only
// island (optional): { tex, size, sand } => image colours inside islands enclosed by roads are replaced with light golden sand
function sandMasked(mat, grain, island = null) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uGrain = { value: grain };
    shader.vertexShader = 'attribute float sandMask;\nvarying float vSandMask;\nvarying vec2 vWXZ;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vSandMask = sandMask;\n  vWXZ = position.xz;');
    let frag = 'uniform sampler2D uGrain;\nvarying float vSandMask;\nvarying vec2 vWXZ;\n' + shader.fragmentShader;
    if (island && mat.map) {
      shader.uniforms.uIsland = { value: island.tex };
      shader.uniforms.uIslandSize = { value: island.size };
      shader.uniforms.uSandTex = { value: island.sand };
      frag = 'uniform sampler2D uIsland;\nuniform float uIslandSize;\nuniform sampler2D uSandTex;\n' + frag;
      frag = frag.replace('#include <map_fragment>', `#include <map_fragment>
  {
    float isl = texture2D(uIsland, vWXZ / uIslandSize + 0.5).r;
    isl = smoothstep(0.15, 0.85, isl);
    vec3 sandC = texture2D(uSandTex, vWXZ / 4.0).rgb * vec3(1.06, 0.98, 0.86);
    diffuseColor.rgb = mix(diffuseColor.rgb, sandC, isl * 0.92);
  }`);
    }
    frag = frag.replace('#include <normal_fragment_maps>',
      THREE.ShaderChunk.normal_fragment_maps.replace('mapN.xy *= normalScale;', 'mapN.xy *= normalScale * vSandMask;'));
    if (mat.map && grain) {
      frag = frag.replace('#include <map_fragment>', `#include <map_fragment>
  float g = texture2D(uGrain, vMapUv * 420.0).r;
  diffuseColor.rgb *= 1.0 + (g - 0.9) * 1.4 * vSandMask;`);
    }
    shader.fragmentShader = frag;
  };
  mat.customProgramCacheKey = () => 'sandMasked' + (mat.map && grain ? 1 : 0) + (island ? 'i' : '');
  return mat;
}

/**
 * @param rawGrid   source heights on the grid (from sampleGrid)
 * @param detail    SfS detail in metres on the same grid (optional)
 * @param sandW     sand weight per vertex 0..1 (optional; default 1)
 * @param classAt   (x,z) -> land class (for colouring the "sand" view)
 * @param roads     local road lines; ys (road surface height) is added to them
 * @param uvFn      (x,z) -> [u,v] for draping the satellite image
 */
export function buildTerrain({ size, segments, rawGrid, detail, sandW, classAt, islands = null, roads = [], uvFn, sandMap, rippleNormal, satTexture, overlayTexture, exaggeration = 1 }) {
  const row = segments + 1, step = size / segments, half = size / 2;
  const n = row * row;
  const h = new Float32Array(n);
  let minH = Infinity;
  for (let i = 0; i < n; i++) if (rawGrid[i] < minH) minH = rawGrid[i];
  for (let i = 0; i < n; i++) h[i] = (rawGrid[i] - minH) * exaggeration + (detail ? detail[i] : 0);

  const sample = (arr, x, z) => {
    let fx = (x + half) / step, fz = (z + half) / step;
    fx = Math.min(segments - 1e-4, Math.max(0, fx)); fz = Math.min(segments - 1e-4, Math.max(0, fz));
    const ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz;
    const i = iz * row + ix;
    return (arr[i] * (1 - tx) + arr[i + 1] * tx) * (1 - tz) + (arr[i + row] * (1 - tx) + arr[i + row + 1] * tx) * tz;
  };

  // --- Road height profile (moving average +/-15 m), then levelling of the ground under and around it to avoid overlap ---
  const weight = new Float32Array(n), target = new Float32Array(n);
  for (const road of roads) road.ys = smoothProfile(road.pts.map(([x, z]) => sample(h, x, z)), 5, 2);
  for (const road of roads) {
    // The flat core covers the asphalt + both shoulders (0.7 m) + a 1.5 m margin, and the ground under it sits 0.23 m below the road surface
    // (the original 0.08 + 0.15 extra) so the sand does not poke through the asphalt between grid vertices
    const core = road.width / 2 + 2.2, reach = road.width / 2 + 12;
    road.pts.forEach(([x, z], k) => {
      const y = road.ys[k] - 0.23;
      const x0 = Math.max(0, Math.floor((x - reach + half) / step)), x1 = Math.min(segments, Math.ceil((x + reach + half) / step));
      const z0 = Math.max(0, Math.floor((z - reach + half) / step)), z1 = Math.min(segments, Math.ceil((z + reach + half) / step));
      for (let iz = z0; iz <= z1; iz++) for (let ix = x0; ix <= x1; ix++) {
        const d = Math.hypot(-half + ix * step - x, -half + iz * step - z);
        const w = d <= core ? 1 : 1 - smoothstep(core, reach, d);
        const i = iz * row + ix;
        if (w > weight[i]) { weight[i] = w; target[i] = y; }
      }
    });
  }
  let maxH = 0;
  for (let i = 0; i < n; i++) {
    if (weight[i] > 0) h[i] = h[i] + (target[i] - h[i]) * weight[i];
    if (h[i] > maxH) maxH = h[i];
  }

  // --- Geometry ---
  const geo = new THREE.PlaneGeometry(size, size, segments, segments);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position, uv = geo.attributes.uv;
  const colors = new Float32Array(n * 3), mask = new Float32Array(n);
  const trough = new THREE.Color(0xc8884f), crest = new THREE.Color(0xf0c48c), tmp = new THREE.Color();
  const tint = { 2: new THREE.Color(0xe8e2d2), 5: new THREE.Color(0x5d6b3a), 6: new THREE.Color(0xb9ada0) };
  const span = Math.max(15, maxH);
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const ix = Math.round((x + half) / step), iz = Math.round((z + half) / step);
    const gi = iz * row + ix;
    pos.setY(i, h[gi]);
    if (uvFn) { const [u, v] = uvFn(x, z); uv.setXY(i, u, v); }
    mask[i] = (sandW ? sandW[gi] : 1) * (1 - weight[gi]);
    if (islands && islands.islandAt(x, z)) mask[i] = Math.max(mask[i], 0.8); // Sand ripples and grain inside the islands
    tmp.copy(trough).lerp(crest, Math.pow(h[gi] / span, 0.8));
    const c = classAt ? classAt(x, z) : 0;
    if (tint[c]) tmp.lerp(tint[c], 0.75);
    const shade = 0.92 + 0.16 * fbm(x * 0.02, z * 0.02, 2, 8);
    colors[i * 3] = tmp.r * shade; colors[i * 3 + 1] = tmp.g * shade; colors[i * 3 + 2] = tmp.b * shade;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('sandMask', new THREE.BufferAttribute(mask, 1));
  geo.computeVertexNormals();

  sandMap.repeat.set(size / 4, size / 4);
  rippleNormal.repeat.set(size / 7, size / 7);
  const grain = new THREE.CanvasTexture(sandMap.image);
  grain.wrapS = grain.wrapT = THREE.RepeatWrapping;
  grain.colorSpace = THREE.NoColorSpace;

  const mats = {
    sand: sandMasked(new THREE.MeshStandardMaterial({
      vertexColors: true, map: sandMap, normalMap: rippleNormal, normalScale: new THREE.Vector2(0.55, 0.55), roughness: 0.96, metalness: 0,
    }), null),
  };
  // Mask of islands enclosed by roads => even golden sand instead of the dark image colours
  let islandTex = null;
  if (islands?.islandMask && islands.stats.islandArea > 0) {
    const M = islands.islandMask;
    const bytes = new Uint8Array(M.N * M.N);
    for (let q = 0; q < bytes.length; q++) bytes[q] = M.data[q] ? 255 : 0;
    islandTex = new THREE.DataTexture(bytes, M.N, M.N, THREE.RedFormat, THREE.UnsignedByteType);
    islandTex.magFilter = islandTex.minFilter = THREE.LinearFilter;
    islandTex.unpackAlignment = 1;
    islandTex.needsUpdate = true;
  }
  if (satTexture) {
    mats.satellite = sandMasked(new THREE.MeshStandardMaterial({
      map: satTexture, normalMap: rippleNormal, normalScale: new THREE.Vector2(0.45, 0.45), roughness: 0.97, metalness: 0,
    }), grain, islandTex ? { tex: islandTex, size: islands.islandMask.size, sand: sandMap } : null);
  }
  if (overlayTexture) mats.analysis = new THREE.MeshStandardMaterial({ map: overlayTexture, roughness: 1, metalness: 0 });

  // Satellite images already have baked light and shadow; the blue ambient light on them is reduced so their colours do not turn cold
  for (const m of Object.values(mats)) m.envMapIntensity = m === mats.sand ? 0.6 : 0.25;
  const mesh = new THREE.Mesh(geo, mats.satellite || mats.sand);
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  const skirt = buildSkirt(geo, row, -4);
  mesh.add(skirt);

  return {
    mesh, size, minElevation: minH, maxHeight: maxH, exaggeration,
    heightAt: (x, z) => sample(h, x, z),
    modes: Object.keys(mats),
    setTexture(mode) { mesh.material = mats[mode] || mats.satellite || mats.sand; },
    dispose() {
      geo.dispose(); skirt.geometry.dispose(); skirt.material.dispose(); grain.dispose(); islandTex?.dispose();
      for (const m of Object.values(mats)) { if (m.map && m.map !== sandMap) m.map.dispose(); m.dispose(); }
    },
  };
}

function buildSkirt(geo, row, bottom) {
  const p = geo.attributes.position;
  const edges = [];
  const ring = [];
  for (let i = 0; i < row; i++) ring.push(i);
  for (let i = 1; i < row; i++) ring.push(i * row + row - 1);
  for (let i = row - 2; i >= 0; i--) ring.push((row - 1) * row + i);
  for (let i = row - 2; i >= 0; i--) ring.push(i * row);
  for (let k = 0; k < ring.length - 1; k++) {
    const a = ring[k], b = ring[k + 1];
    const ax = p.getX(a), ay = p.getY(a), az = p.getZ(a), bx = p.getX(b), by = p.getY(b), bz = p.getZ(b);
    edges.push(ax, ay, az, bx, by, bz, ax, bottom, az, bx, by, bz, bx, bottom, bz, ax, bottom, az);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(edges, 3));
  g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x9a6a3e, roughness: 1, side: THREE.DoubleSide }));
}
