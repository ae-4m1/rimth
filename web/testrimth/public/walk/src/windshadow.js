// Wind shadow: moving air streaks near the ground that slow down and shorten in the lee of palm-frond windbreaks, shrubs and trees.
// Illustration only, not the engine's sand-transport physics. It uses the textbook shelter profile of a porous windbreak: the wind
// speed drops most a few heights (H) behind the barrier and recovers by about 12 H downwind. Maximum reductions used here:
// palm-frond fence 60% (about half its area open), shrubs 35%, trees 30%. Heights follow the plan year (young plants shelter less).
import * as THREE from 'three';

const CELL = 3;          // metres per shelter-grid cell (a 4 x 4 km site is about 1.8 million cells)
const N = 2200;          // streaks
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
  const hOf = () => 0.2 + Math.pow(Math.random(), 1.6) * 2.0;   // most streaks low, at fence and shrub height
  const S = Array.from({ length: N }, () => ({ a: (Math.random() - 0.5) * 2, b: (Math.random() - 0.5) * 2, h: hOf(), ph: Math.random() * 6.28 }));
  let grid = null, half = 0, n = 0, items = [], heightOf = null, gridYear = -1;

  // speed factor (0..1) at a point: 1 = open wind, lower = sheltered
  const at = (x, z) => { if (!grid) return 1; const i = Math.floor((x + half) / CELL), j = Math.floor((z + half) / CELL); return i < 0 || j < 0 || i >= n || j >= n ? 1 : grid[j * n + i]; };

  function build(year) {
    grid = new Float32Array(n * n).fill(1); gridYear = year;
    for (const it of items) {
      const r = SHELTER[it.type]; if (!r) continue;
      const H = heightOf(it, year); if (!(H > 0.15)) continue;
      // barrier width across the wind: a 4 m fence panel (times its length scale), a crown for plants
      const w = it.type === 'palm_fence' ? 4 * (it.scale || 1) : it.type === 'ghaf' || it.type === 'samr' ? 0.9 * H : 1.6 * H;
      const L = 12 * H, hw = w / 2;
      for (let d = CELL / 2; d <= L; d += CELL) {
        const f = 1 - r * strength(d / H), spread = hw + d * 0.08;   // the sheltered zone widens slightly downwind
        for (let l = -spread; l <= spread; l += CELL) {
          const x = it.x + wx * d - wz * l, z = it.z + wz * d + wx * l;
          const i = Math.floor((x + half) / CELL), j = Math.floor((z + half) / CELL); if (i < 0 || j < 0 || i >= n || j >= n) continue;
          const k = j * n + i; if (f < grid[k]) grid[k] = f;
        }
      }
    }
  }

  return {
    get visible() { return lines.visible; },
    setVisible(v) { lines.visible = v; },
    // items: the scene items ({type, x, z, scale}); heightOf(item, year): current height in metres
    setSite(list, siteHalf, hOf) { items = list.filter((i) => SHELTER[i.type]); half = siteHalf; n = Math.ceil((2 * half) / CELL); heightOf = hOf; grid = null; gridYear = -1; },
    clear() { grid = null; items = []; },
    shelterAt: at,
    update(dt, cx, cz, year, radius) {
      if (!lines.visible || !heightOf) return;
      if (!grid || Math.abs(year - gridYear) >= 0.5) build(year);
      const R = radius, U = 9;   // open-wind streak speed in m/s (shown speed)
      for (let i = 0; i < N; i++) {
        const s = S[i]; let x = cx + (wx * s.a - wz * s.b) * R, z = cz + (wz * s.a + wx * s.b) * R;
        const f = s.h < 3 ? at(x, z) : 1;   // above about twice the barrier height the air is not slowed
        s.a += (U * (0.15 + 0.85 * f) * dt) / R;
        if (s.a > 1) { s.a = -1; s.b = (Math.random() - 0.5) * 2; s.h = hOf(); }
        x = cx + (wx * s.a - wz * s.b) * R; z = cz + (wz * s.a + wx * s.b) * R;
        const y = heightAt(x, z) + s.h + 0.12 * Math.sin(s.a * 40 + s.ph), len = 0.4 + 2.6 * f * f;
        const o = i * 6; pos[o] = x; pos[o + 1] = y; pos[o + 2] = z; pos[o + 3] = x - wx * len; pos[o + 4] = y; pos[o + 5] = z - wz * len;
        // open wind: pale blue-white; sheltered calm air: warm amber
        const q = Math.min(1, (1 - f) * 2.2), cr = 0.82 + 0.18 * q, cg = 0.92 - 0.42 * q, cb = 1.0 - 0.9 * q;
        colr[o] = colr[o + 3] = cr; colr[o + 1] = colr[o + 4] = cg; colr[o + 2] = colr[o + 5] = cb;
      }
      g.attributes.position.needsUpdate = true; g.attributes.color.needsUpdate = true;
    },
  };
}
