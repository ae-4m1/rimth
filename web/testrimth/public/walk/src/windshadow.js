// Wind shadow: soft air-and-sand streaks near the ground that brake, waver and dissolve in the lee of palm-frond windbreaks,
// shrubs and trees. Illustration only, not the engine's sand-transport physics. It uses the textbook shelter profile of a porous
// windbreak: the wind speed drops most a few heights (H) behind the barrier and recovers by about 12 H downwind. Maximum
// reductions used here: palm-frond fence 60% (about half its area open), shrubs 35%, trees 30%. Heights follow the plan year
// (young plants shelter less).
//
// Coverage: the shelter grid spans the bounding box of the sheltering items of the selected zone (fences and plant rows), with a
// cell size chosen so the grid stays under about 1.5 million cells. Most streaks start upwind of a real fence, shrub or tree
// anywhere in the zone and run into its wake; the rest run in the open air of the zone and keep the open flow continuous.
//
// Each streak is a camera-facing tapered ribbon (soft edges, a faint bright core near the head, a tail that fades out), all of
// them in one mesh and one draw call. Physics per streak: in open air it eases to the full wind speed; once it reaches a
// barrier or its lee it brakes at once, its path starts to waver as it loses energy, it shortens and dissolves within about
// half a second behind a fence (about a second behind a shrub), and a new streak starts elsewhere. The colour turns from pale
// sand-white to warm amber as the air is sheltered.
import * as THREE from 'three';

const MAX_CELLS = 1.5e6;
const N = 12000;         // streaks over the whole zone
const OPEN_SHARE = 0.3;  // streaks spawned anywhere in the zone, not behind a barrier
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
  const wx = -windFrom[0], wz = -windFrom[1];   // direction the air moves to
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
  let active = N, grid = null, gx = 0, gz = 0, nx = 0, nz = 0, cell = 3, items = [], heightOf = null, gridYear = -1, box = null, half = 0;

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

  // a new streak: upwind of a random barrier of the zone (most), or anywhere in the zone (open air)
  function spawn(s, year, fresh) {
    if (!box) { LIVE[s] = 0; return; }
    const it = items.length && Math.random() > OPEN_SHARE ? items[(Math.random() * items.length) | 0] : null, H = it ? Math.max(0.5, heightOf(it, year)) : 1.5;
    if (it) {
      const l = (Math.random() - 0.5) * 2 * (widthOf(it, H) / 2 + 2), d = 4 * H + 6 + Math.random() * 10;   // starts in open air, a few metres upwind of the barrier
      X[s] = it.x - wx * d - wz * l; Z[s] = it.z - wz * d + wx * l; DMAX[s] = d + 14 * H;
      Hh[s] = 0.15 + Math.pow(Math.random(), 1.4) * Math.min(3, 1.3 * H);   // at barrier height and below
    } else {
      X[s] = box[0] + Math.random() * (box[1] - box[0]); Z[s] = box[2] + Math.random() * (box[3] - box[2]); DMAX[s] = 40 + Math.random() * 40;
      Hh[s] = 0.2 + Math.pow(Math.random(), 1.6) * 2.0;
    }
    if (fresh) { const t = Math.random() * DMAX[s] * 0.5; X[s] += wx * t; Z[s] += wz * t; }   // first fill: spread along the paths
    V[s] = U * (0.8 + 0.2 * Math.random()); E[s] = 1; AGE[s] = fresh ? Math.random() * 0.4 : 0; TR[s] = 0; Q[s] = 0; PH[s] = Math.random() * 6.283; LIVE[s] = 1;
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
      // density: about 30 streaks per barrier (a small plan does not turn into a white mass), at least 1500, at most N
      active = Math.max(1500, Math.min(N, items.length * 30)); LIVE.fill(0);
    },
    clear() { grid = null; items = []; box = null; },
    shelterAt: at,
    get zone() { return box && { x: [box[0], box[1]], z: [box[2], box[3]], cell, cells: nx * nz, barriers: items.length }; },
    // streak state for checks: speed, energy, warmth and shelter factor of the live streaks
    sample(n = 400) { const out = []; for (let s = 0; s < N && out.length < n; s++) if (LIVE[s]) out.push({ v: +V[s].toFixed(2), e: +E[s].toFixed(2), q: +Q[s].toFixed(2), f: +at(X[s], Z[s]).toFixed(2) }); return out; },
    // viewDist: camera distance to the point it looks at (longer streaks from higher up); cam: camera position (ribbons face it)
    update(dt, year, viewDist, cam) {
      if (!mesh.visible || !heightOf) return;
      if (!grid || Math.abs(year - gridYear) >= 0.5) build(year);
      const lenMul = Math.min(8, Math.max(1, (viewDist || 100) / 70)), cx = cam ? cam.x : 0, cy = cam ? cam.y : 1e4, cz = cam ? cam.z : 0;
      for (let s = active; s < N; s++) if (LIVE[s] || alp[s * 4]) { LIVE[s] = 0; hide(s); }
      for (let s = 0; s < active; s++) {
        if (!LIVE[s]) spawn(s, year, true);
        if (!LIVE[s]) { hide(s); continue; }
        const f = Hh[s] < 3 ? at(X[s], Z[s]) : 1, lee = 1 - f;   // above about twice the barrier height the air is not slowed
        AGE[s] += dt;
        if (lee > 0.03) {
          // blocked: brake at once towards the sheltered speed, lose energy (faster behind a dense fence), turn warm
          V[s] += (U * (0.08 + 0.6 * f * f) - V[s]) * Math.min(1, dt * 6);
          E[s] -= dt * 4.6 * lee;
          Q[s] = Math.max(Q[s], Math.min(1, lee * 2.6));
        } else {
          V[s] += (U - V[s]) * Math.min(1, dt * 1.5);
          if (Q[s] > 0) E[s] -= dt * 1.2;   // left a weak lee: finish dissolving
        }
        // path: steady in open air, wavering more as the streak loses its energy
        const wob = 0.04 * Math.sin(AGE[s] * 2.1 + PH[s]) + (1 - E[s]) * 0.75 * Math.sin(AGE[s] * 9 + PH[s] * 3) * Math.sin(AGE[s] * 3.7 + PH[s]);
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
