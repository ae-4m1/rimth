// Wind shadow: soft air-and-sand streaks near the ground that brake, waver and dissolve in the lee of palm-frond windbreaks,
// shrubs and trees. Illustration only, not the engine's sand-transport physics. It uses the textbook shelter profile of a porous
// windbreak: the wind speed drops most a few heights (H) behind the barrier and recovers by about 12 H downwind. Maximum
// reductions used here: palm-frond fence 60% (about half its area open), shrubs 35%, trees 30%. Heights follow the plan year
// (young plants shelter less).
//
// Wind tunnel: every streak starts on the upwind edge of the selected zone and runs in the one prevailing wind direction until it
// leaves the zone downwind. The zone is cut into 4 m strips along the wind; in each strip that has a barrier within 25 m, the edge
// lies 30 m upwind of its first barrier and the exit 20 m beyond the wake of its last one, so the edge follows the outline of the
// plan and the streaks stay where the protection is. No streak is ever started in the middle of the zone or in a lee.
// The shelter grid spans the zone (the bounding box of its fences and plant rows plus a margin), with a cell size that keeps it
// under about 1.5 million cells. When a streak reaches a fence, shrub or tree or its lee, it brakes almost to a stop, its path
// breaks up, it turns amber and dissolves within a fraction of a second; it then starts again on the upwind edge. So the air
// behind fences and planted rows stays visibly empty: calm channels that no streak reaches.
//
// Each streak is a camera-facing tapered ribbon (soft edges, a faint bright core near the head, a tail that fades out), all of
// them in one mesh and one draw call. The colour turns from pale sand-white to warm amber as the air is blocked.
import * as THREE from 'three';

const MAX_CELLS = 1.5e6;
const N = 12000;         // streaks over the whole zone at most
const EDGE = 30, SIDE = 25, EXIT = 20, SL = 4;   // open air upwind of a strip's first barrier, beside the barriers and beyond the last wake; strip width (m)
const U = 9;             // open-wind streak speed in m/s (shown speed)
const SHELTER = { palm_fence: 0.6, arta: 0.35, flower: 0.2, shrub: 0.25, ghaf: 0.3, samr: 0.3, palm: 0.2 };
// strength of the shelter (0..1 of the maximum reduction) at distance x behind the barrier, in barrier heights:
// about 70% just behind it, full from 4 H, fading to nothing at 12 H
const strength = (x) => (x < 4 ? 0.7 + 0.3 * (x / 4) : Math.max(0, 1 - (x - 4) / 8));
// colours (display values): open air pale sand-white, sheltered air warm amber
const OPEN = [1.0, 0.96, 0.88], CALM = [1.0, 0.7, 0.28];

const VS = `attribute vec3 aCol; attribute float aA; attribute vec2 aUv; varying vec3 vCol; varying float vA; varying vec2 vUv;
void main() { vCol = aCol; vA = aA; vUv = aUv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
// aUv.x: 0 at the tail, 1 at the head; aUv.y: -1..1 across the ribbon
const FS = `varying vec3 vCol; varying float vA; varying vec2 vUv;
void main() {
  float across = 1.0 - abs(vUv.y), soft = across * across * (3.0 - 2.0 * across);
  float a = vUv.x, body = smoothstep(0.0, 0.8, a) * (1.0 - smoothstep(0.9, 1.0, a));
  float core = exp(-pow((a - 0.8) * 4.5, 2.0)) * across * across * across;
  float alpha = min(1.0, vA * (0.35 + 0.65 * soft) * body * (0.75 + 0.45 * core));
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(min(vCol + core * 0.35, vec3(1.0)), alpha);
}`;

export function createWindShadow(scene, { heightAt, windFrom }) {
  const wl = Math.hypot(windFrom[0], windFrom[1]) || 1, wx = -windFrom[0] / wl, wz = -windFrom[1] / wl;   // unit direction the air moves to
  const pos = new Float32Array(N * 12), col = new Float32Array(N * 12), alp = new Float32Array(N * 4), uv = new Float32Array(N * 8), idx = new Uint32Array(N * 6);
  for (let i = 0; i < N; i++) {
    uv.set([0, -1, 0, 1, 1, -1, 1, 1], i * 8);   // tail left, tail right, head left, head right
    const v = i * 4; idx.set([v, v + 2, v + 1, v + 1, v + 2, v + 3], i * 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('aCol', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('aA', new THREE.BufferAttribute(alp, 1).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('aUv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  const mat = new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false });
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false; mesh.visible = false; mesh.renderOrder = 3;
  scene.add(mesh);

  // streak state (typed arrays): position, height, speed, energy (1 fresh .. 0 dissolved), age, travelled distance, allowed distance,
  // warmth (0 open .. 1 sheltered colour), wobble phase
  const X = new Float32Array(N), Z = new Float32Array(N), Hh = new Float32Array(N), V = new Float32Array(N), E = new Float32Array(N),
    AGE = new Float32Array(N), TR = new Float32Array(N), DMAX = new Float32Array(N), Q = new Float32Array(N), PH = new Float32Array(N), LIVE = new Uint8Array(N);
  // density: about one streak per 20 m2 of the air the streaks really cross (from the edge to the first lee of each strip), so
  // streaks that stop early at a belt do not pile up into a white mass upwind of it; 600 to N
  function density() {
    let area = 0; const st = Math.max(2, cell);
    for (const k of LANES) { const c = C0 + (k + 0.5) * SL; let p = S0[k]; for (; p < S1[k]; p += st) { const [x, z] = toXZ(p, c); if (at(x, z) < 0.97) break; } area += (p - S0[k]) * SL; }
    active = LANES.length ? Math.max(600, Math.min(N, Math.round(area / 20))) : 0;
  }
  let fill = true, C0 = 0, C1 = 0, S0 = null, S1 = null, LANES = [], active = N, grid = null, gx = 0, gz = 0, nx = 0, nz = 0, cell = 3, items = [], heightOf = null, gridYear = -1, box = null, half = 0;

  // speed factor (0..1) at a point: 1 = open wind, lower = sheltered
  const at = (x, z) => { if (!grid) return 1; const i = Math.floor((x - gx) / cell), j = Math.floor((z - gz) / cell); return i < 0 || j < 0 || i >= nx || j >= nz ? 1 : grid[j * nx + i]; };
  const widthOf = (it, H) => (it.type === 'palm_fence' ? 4 * (it.scale || 1) : it.type === 'ghaf' || it.type === 'samr' ? 0.9 * H : 1.6 * H);

  function build(year) {
    gridYear = year; if (!box) { grid = null; return; }
    const m = 40, x0 = Math.max(-half, box[0] - m), x1 = Math.min(half, box[1] + m), z0 = Math.max(-half, box[2] - m), z1 = Math.min(half, box[3] + m);
    cell = Math.max(2, Math.sqrt(((x1 - x0) * (z1 - z0)) / MAX_CELLS)); gx = x0; gz = z0; nx = Math.max(1, Math.ceil((x1 - x0) / cell)); nz = Math.max(1, Math.ceil((z1 - z0) / cell));
    grid = new Float32Array(nx * nz).fill(1);
    for (const it of items) {
      const r = SHELTER[it.type], H = heightOf(it, year); if (!(H > 0.15)) continue;
      const L = 12 * H, hw = widthOf(it, H) / 2;
      for (let d = cell / 2; d <= L; d += cell) {
        const f = 1 - r * strength(d / H), spread = hw + d * 0.08;   // the sheltered zone widens slightly downwind
        for (let l = -spread; l <= spread; l += cell) {
          const x = it.x + wx * d - wz * l, z = it.z + wz * d + wx * l;
          const i = Math.floor((x - gx) / cell), j = Math.floor((z - gz) / cell); if (i < 0 || j < 0 || i >= nx || j >= nz) continue;
          const k = j * nx + i; if (f < grid[k]) grid[k] = f;
        }
      }
    }
  }

  // along-wind (a) and cross-wind (c) coordinates: a grows downwind
  const toXZ = (a, c) => [wx * a - wz * c, wz * a + wx * c];
  // would a streak coming straight from the upwind edge have reached (a, c) without meeting a barrier or a lee?
  function clearPath(a, c, a0) { const st = Math.max(2, cell); for (let p = a; p > a0; p -= st) { const [x, z] = toXZ(p, c); if (at(x, z) < 0.97) return false; } return true; }
  // a new streak, always on the upwind edge; on the first fill it may be placed further along, but only where the air from the edge
  // really arrives (outside every lee), so the calm channels are empty from the first frame
  function spawn(s, year, fresh) {
    if (!box) { LIVE[s] = 0; return; }
    if (!LANES.length) { LIVE[s] = 0; return; }
    const k = LANES[(Math.random() * LANES.length) | 0], c = C0 + (k + Math.random()) * SL, e0 = S0[k], e1 = S1[k];
    let a = e0 + Math.random() * 3;
    if (fresh) for (let n = 0; n < 4; n++) { const p = e0 + Math.random() * (e1 - e0); if (clearPath(p, c, e0)) { a = p; break; } }
    [X[s], Z[s]] = toXZ(a, c); DMAX[s] = e1 - a; Hh[s] = 0.15 + Math.pow(Math.random(), 1.5) * 1.6;   // low air, at barrier height and below
    V[s] = U * (0.85 + 0.15 * Math.random()); E[s] = 1; AGE[s] = fresh ? 0.35 + Math.random() * 0.3 : 0; TR[s] = 0; Q[s] = 0; PH[s] = Math.random() * 6.283; LIVE[s] = 1;
  }
  const hide = (s) => { alp[s * 4] = alp[s * 4 + 1] = alp[s * 4 + 2] = alp[s * 4 + 3] = 0; };

  return {
    get visible() { return mesh.visible; },
    setVisible(v) { mesh.visible = v; },
    // items: the scene items ({type, x, z, scale}); heightOf(item, year): current height in metres
    setSite(list, siteHalf, hOf) {
      items = list.filter((i) => SHELTER[i.type]); half = siteHalf; heightOf = hOf; grid = null; gridYear = -1;
      // the zone: plan items (fences and planted belts) when there are any, otherwise every sheltering item of the scene
      const plan = items.filter((i) => i.source === 'rmth'), ref = plan.length ? plan : items;
      box = null; for (const i of ref) { if (!box) box = [i.x, i.x, i.z, i.z]; else { if (i.x < box[0]) box[0] = i.x; if (i.x > box[1]) box[1] = i.x; if (i.z < box[2]) box[2] = i.z; if (i.z > box[3]) box[3] = i.z; } }
      // detected palms and shrubs inside the zone shelter too
      if (plan.length && box) items = plan.concat(items.filter((i) => i.source !== 'rmth' && i.x >= box[0] && i.x <= box[1] && i.z >= box[2] && i.z <= box[3]));
      // strips along the wind: edge and exit of each strip from the barriers within SIDE metres of it (heights of year 5)
      LANES = []; S0 = S1 = null; let area = 0;
      if (box && items.length) {
        const ac = items.map((it) => { const H = Math.max(0.3, heightOf(it, 5)); return [it.x * wx + it.z * wz, -it.x * wz + it.z * wx, widthOf(it, H) / 2, H]; });
        C0 = Math.min(...ac.map((p) => p[1] - p[2])) - SIDE; C1 = Math.max(...ac.map((p) => p[1] + p[2])) + SIDE;
        const n = Math.max(1, Math.ceil((C1 - C0) / SL)); S0 = new Float32Array(n).fill(Infinity); S1 = new Float32Array(n).fill(-Infinity);
        for (const [a, c, hw, H] of ac) {
          const k0 = Math.max(0, Math.floor((c - hw - SIDE - C0) / SL)), k1 = Math.min(n - 1, Math.floor((c + hw + SIDE - C0) / SL));
          for (let k = k0; k <= k1; k++) { if (a - EDGE < S0[k]) S0[k] = a - EDGE; if (a + 13 * H + EXIT > S1[k]) S1[k] = a + 13 * H + EXIT; }
        }
        for (let k = 0; k < n; k++) if (S1[k] > S0[k]) LANES.push(k);
      }
      active = 0; LIVE.fill(0);   // set by density() once the shelter grid of the year is built
    },
    clear() { grid = null; items = []; box = null; active = 0; LANES = []; },
    shelterAt: at,
    get zone() { return box && { x: [box[0], box[1]], z: [box[2], box[3]], cell, cells: nx * nz, barriers: items.length, streaks: active, strips: LANES.length, wind_to: [wx, wz] }; },
    // live streaks (x, z) for checks
    points() { const o = []; for (let s = 0; s < active; s++) if (LIVE[s] && E[s] > 0.5) o.push([X[s], Z[s]]); return o; },
    // streak state for checks: speed, energy, warmth and shelter factor of the live streaks
    sample(n = 400) { const out = []; for (let s = 0; s < N && out.length < n; s++) if (LIVE[s]) out.push({ v: +V[s].toFixed(2), e: +E[s].toFixed(2), q: +Q[s].toFixed(2), f: +at(X[s], Z[s]).toFixed(2) }); return out; },
    // viewDist: camera distance to the point it looks at (longer streaks from higher up); cam: camera position (ribbons face it)
    update(dt, year, viewDist, cam) {
      if (!mesh.visible || !heightOf) return;
      if (!grid || Math.abs(year - gridYear) >= 0.5) { build(year); density(); fill = true; }
      const lenMul = Math.min(8, Math.max(1, (viewDist || 100) / 70)), cx = cam ? cam.x : 0, cy = cam ? cam.y : 1e4, cz = cam ? cam.z : 0;
      for (let s = active; s < N; s++) if (LIVE[s] || alp[s * 4]) { LIVE[s] = 0; hide(s); }
      if (fill) { fill = false; for (let s = 0; s < active; s++) spawn(s, year, true); }
      for (let s = 0; s < active; s++) {
        if (!LIVE[s]) spawn(s, year, false);
        if (!LIVE[s]) { hide(s); continue; }
        const f = at(X[s], Z[s]), lee = 1 - f;
        AGE[s] += dt;
        if (lee > 0.03 || Q[s] > 0) {
          // blocked: brakes almost to a stop, turns amber and dissolves within a fraction of a second (faster at a dense fence);
          // once hit it never recovers, it is started again on the upwind edge
          V[s] += (U * 0.04 - V[s]) * Math.min(1, dt * 10);
          E[s] -= dt * (2.5 + 9 * Math.max(lee, 0.1));
          Q[s] = Math.max(Q[s], 0.6, Math.min(1, lee * 2.6));
        } else V[s] += (U - V[s]) * Math.min(1, dt * 1.5);
        // path: steady in open air, wavering more as the streak loses its energy
        const wob = 0.03 * Math.sin(AGE[s] * 2.1 + PH[s]) + (1 - E[s]) * 1.1 * Math.sin(AGE[s] * 9 + PH[s] * 3) * Math.sin(AGE[s] * 3.7 + PH[s]);
        const c = Math.cos(wob), sn = Math.sin(wob), dx = wx * c - wz * sn, dz = wz * c + wx * sn, step = V[s] * dt;
        X[s] += dx * step; Z[s] += dz * step; TR[s] += step;
        if (E[s] <= 0.03 || TR[s] > DMAX[s]) { spawn(s, year, false); hide(s); continue; }
        // shape: length follows the speed and the energy; width keeps about 2-3 px on screen at any distance
        const o = s * 12, hx = X[s], hz = Z[s], hy = heightAt(hx, hz) + Hh[s] + 0.1 * Math.sin(AGE[s] * 1.7 + PH[s]);
        const len = (0.8 + 3.4 * (V[s] / U)) * Math.sqrt(E[s]) * lenMul, tx = hx - dx * len, tz = hz - dz * len, ty = hy;
        const vx = cx - hx, vy = cy - hy, vz = cz - hz, dc = Math.hypot(vx, vy, vz) || 1;
        // side vector = direction x (to camera), so the ribbon faces the camera
        let sx = -dz * vy, sy = dz * vx - dx * vz, sz = dx * vy; const sl = Math.hypot(sx, sy, sz) || 1; sx /= sl; sy /= sl; sz /= sl;
        const w = 0.1 + 0.0022 * dc, wt = w * 0.3;
        pos[o] = tx - sx * wt; pos[o + 1] = ty - sy * wt; pos[o + 2] = tz - sz * wt;
        pos[o + 3] = tx + sx * wt; pos[o + 4] = ty + sy * wt; pos[o + 5] = tz + sz * wt;
        pos[o + 6] = hx - sx * w; pos[o + 7] = hy - sy * w; pos[o + 8] = hz - sz * w;
        pos[o + 9] = hx + sx * w; pos[o + 10] = hy + sy * w; pos[o + 11] = hz + sz * w;
        // colour and opacity: fade in when born, fade out as the energy goes or the path ends
        const q = Q[s], r = OPEN[0] + (CALM[0] - OPEN[0]) * q, gg = OPEN[1] + (CALM[1] - OPEN[1]) * q, b = OPEN[2] + (CALM[2] - OPEN[2]) * q;
        const a = Math.min(1, AGE[s] / 0.35) * Math.min(1, E[s] * 1.4) * Math.min(1, (DMAX[s] - TR[s]) / 6) * (0.62 + 0.33 * q);
        for (let k = 0; k < 4; k++) { col[o + k * 3] = r; col[o + k * 3 + 1] = gg; col[o + k * 3 + 2] = b; alp[s * 4 + k] = a; }
      }
      g.attributes.position.needsUpdate = true; g.attributes.aCol.needsUpdate = true; g.attributes.aA.needsUpdate = true;
    },
  };
}
