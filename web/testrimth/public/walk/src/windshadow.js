// Wind shadow: moving air streaks near the ground that slow down and shorten in the lee of palm-frond windbreaks, shrubs and trees.
// Illustration only, not the engine's sand-transport physics. It uses the textbook shelter profile of a porous windbreak: the wind
// speed drops most a few heights (H) behind the barrier and recovers by about 12 H downwind. Maximum reductions used here:
// palm-frond fence 60% (about half its area open), shrubs 35%, trees 30%. Heights follow the plan year (young plants shelter less).
//
// Coverage: the shelter grid spans the bounding box of the sheltering items of the selected zone (fences and plant rows), with a
// cell size chosen so the grid stays under about 1.5 million cells. Most streaks start upwind of a real fence, shrub or tree
// anywhere in the zone and run through its wake; the rest run in the open air of the zone for contrast. Streaks get longer as the
// camera rises, so the effect stays readable from the drone.
import * as THREE from 'three';

const MAX_CELLS = 1.5e6;
const N = 9000;          // streaks over the whole zone
const OPEN_SHARE = 0.2;  // streaks spawned anywhere in the zone, not behind a barrier
const SHELTER = { palm_fence: 0.6, arta: 0.35, flower: 0.2, shrub: 0.25, ghaf: 0.3, samr: 0.3, palm: 0.2 };
// strength of the shelter (0..1 of the maximum reduction) at distance x behind the barrier, in barrier heights:
// about 70% just behind it, full from 4 H, fading to nothing at 12 H
const strength = (x) => (x < 4 ? 0.7 + 0.3 * (x / 4) : Math.max(0, 1 - (x - 4) / 8));

export function createWindShadow(scene, { heightAt, windFrom }) {
  const wx = -windFrom[0], wz = -windFrom[1];   // direction the air moves to
  const pos = new Float32Array(N * 6), colr = new Float32Array(N * 6);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(colr, 3));
  const mat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false, fog: false });   // exact colours: white-blue open air, amber calm air
  const lines = new THREE.LineSegments(g, mat);
  lines.frustumCulled = false; lines.visible = false; lines.renderOrder = 3;
  scene.add(lines);
  const S = Array.from({ length: N }, () => ({ x0: 0, z0: 0, t: 0, D: 1, h: 1, ph: Math.random() * 6.28, live: false }));
  let grid = null, gx = 0, gz = 0, nx = 0, nz = 0, cell = 3, items = [], heightOf = null, gridYear = -1, box = null, half = 0;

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

  // a new streak: behind a random barrier of the zone (most), or anywhere in the zone (open air)
  function spawn(s, year, fresh) {
    if (!box) { s.live = false; return; }
    const it = items.length && Math.random() > OPEN_SHARE ? items[(Math.random() * items.length) | 0] : null, H = it ? Math.max(0.5, heightOf(it, year)) : 1.5;
    if (it) {
      const l = (Math.random() - 0.5) * 2 * (widthOf(it, H) / 2 + 2);
      s.x0 = it.x - wx * 5 * H - wz * l; s.z0 = it.z - wz * 5 * H + wx * l; s.D = 19 * H + 10;
      s.h = 0.15 + Math.pow(Math.random(), 1.4) * Math.min(3, 1.3 * H);   // at barrier height and below
    } else {
      s.x0 = box[0] + Math.random() * (box[1] - box[0]); s.z0 = box[2] + Math.random() * (box[3] - box[2]); s.D = 60;
      s.h = 0.2 + Math.pow(Math.random(), 1.6) * 2.0;
    }
    s.t = fresh ? Math.random() * s.D : 0; s.live = true;
  }

  return {
    get visible() { return lines.visible; },
    setVisible(v) { lines.visible = v; },
    // items: the scene items ({type, x, z, scale}); heightOf(item, year): current height in metres
    setSite(list, siteHalf, hOf) {
      items = list.filter((i) => SHELTER[i.type]); half = siteHalf; heightOf = hOf; grid = null; gridYear = -1;
      // the zone: plan items (fences and planted belts) when there are any, otherwise every sheltering item of the scene
      const plan = items.filter((i) => i.source === 'rmth'), ref = plan.length ? plan : items;
      box = null; for (const i of ref) { if (!box) box = [i.x, i.x, i.z, i.z]; else { if (i.x < box[0]) box[0] = i.x; if (i.x > box[1]) box[1] = i.x; if (i.z < box[2]) box[2] = i.z; if (i.z > box[3]) box[3] = i.z; } }
      // detected palms and shrubs inside the zone shelter too
      if (plan.length && box) items = plan.concat(items.filter((i) => i.source !== 'rmth' && i.x >= box[0] && i.x <= box[1] && i.z >= box[2] && i.z <= box[3]));
      for (const s of S) s.live = false;
    },
    clear() { grid = null; items = []; box = null; },
    shelterAt: at,
    get zone() { return box && { x: [box[0], box[1]], z: [box[2], box[3]], cell, cells: nx * nz, barriers: items.length }; },
    // viewDist: camera distance to the point it looks at (longer streaks from higher up)
    update(dt, year, viewDist) {
      if (!lines.visible || !heightOf) return;
      if (!grid || Math.abs(year - gridYear) >= 0.5) build(year);
      const U = 9, lenMul = Math.min(8, Math.max(1, (viewDist || 100) / 70));   // open-wind streak speed in m/s (shown speed)
      for (let i = 0; i < N; i++) {
        const s = S[i]; if (!s.live) spawn(s, year, true); if (!s.live) continue;
        let x = s.x0 + wx * s.t, z = s.z0 + wz * s.t;
        const f = s.h < 3 ? at(x, z) : 1;   // above about twice the barrier height the air is not slowed
        s.t += U * (0.15 + 0.85 * f) * dt;
        if (s.t > s.D) { spawn(s, year, false); x = s.x0; z = s.z0; } else { x = s.x0 + wx * s.t; z = s.z0 + wz * s.t; }
        const y = heightAt(x, z) + s.h + 0.12 * Math.sin(s.t * 0.7 + s.ph), len = (0.4 + 2.6 * f * f) * lenMul;
        const o = i * 6; pos[o] = x; pos[o + 1] = y; pos[o + 2] = z; pos[o + 3] = x - wx * len; pos[o + 4] = y; pos[o + 5] = z - wz * len;
        // open wind: pale blue-white; sheltered calm air: warm amber
        const q = Math.min(1, (1 - f) * 2.2), cr = 0.82 + 0.18 * q, cg = 0.92 - 0.42 * q, cb = 1.0 - 0.9 * q;
        colr[o] = colr[o + 3] = cr; colr[o + 1] = colr[o + 4] = cg; colr[o + 2] = colr[o + 5] = cb;
      }
      g.attributes.position.needsUpdate = true; g.attributes.color.needsUpdate = true;
    },
  };
}
