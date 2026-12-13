'use strict';
/**
 * NEAT: NeuroEvolution of Augmenting Topologies (Stanley & Miikkulainen 2002)
 * A standalone, dependency-free implementation:
 * - every network starts with no hidden cells: inputs (senses) connect directly to outputs (decisions)
 * - mutations add new connections and hidden cells 'from nothing' and adjust weights
 * - crossover keeps matching genes via historical innovation numbers
 * - speciation splits the population into families that compete internally, protecting new ideas
 */

const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const sigmoid = x => 1 / (1 + Math.exp(-4.9 * x));
const ACT = { sig: sigmoid, tanh: Math.tanh, relu: x => x > 0 ? x : 0.05 * x, gauss: x => Math.exp(-x * x * 2) };
const HID_ACTS = ['tanh', 'relu', 'gauss', 'sig'];

class Innov {
  constructor(o = {}) { this.next = o.next || 1; this.nextNode = o.nextNode || 0; this.conn = new Map(o.conn || []); this.split = new Map(o.split || []); }
  connId(a, b) { const k = a + '>' + b; if (!this.conn.has(k)) this.conn.set(k, this.next++); return this.conn.get(k); }
  splitNode(inn) { if (!this.split.has(inn)) this.split.set(inn, this.nextNode++); return this.split.get(inn); }
  toJSON() { return { next: this.next, nextNode: this.nextNode, conn: [...this.conn], split: [...this.split] }; }
}

class Genome {
  constructor(nodes, conns) { this.nodes = nodes; this.conns = conns; this.fitness = 0; this.adj = 0; this.species = -1; }
  clone() { return new Genome(this.nodes.map(n => ({ ...n })), this.conns.map(c => ({ ...c }))); }
  toJSON() { return { nodes: this.nodes, conns: this.conns, fitness: this.fitness, species: this.species, stats: this.stats }; }
  static fromJSON(o) { const g = new Genome(o.nodes, o.conns); g.fitness = o.fitness || 0; g.species = o.species ?? -1; g.stats = o.stats; return g; }

  // Topological order (feed-forward network with no cycles)
  compile() {
    const ids = this.nodes.map(n => n.id), byId = new Map(this.nodes.map(n => [n.id, n]));
    const en = this.conns.filter(c => c.en);
    const indeg = new Map(ids.map(i => [i, 0])), out = new Map(ids.map(i => [i, []]));
    for (const c of en) { indeg.set(c.to, indeg.get(c.to) + 1); out.get(c.from).push(c); }
    const q = ids.filter(i => indeg.get(i) === 0), order = [];
    while (q.length) { const i = q.shift(); order.push(i); for (const c of out.get(i)) { indeg.set(c.to, indeg.get(c.to) - 1); if (indeg.get(c.to) === 0) q.push(c.to); } }
    const idx = new Map(ids.map((i, k) => [i, k]));
    const incoming = ids.map(() => []);
    for (const c of en) incoming[idx.get(c.to)].push([idx.get(c.from), c.w]);
    this._net = {
      order: order.map(i => idx.get(i)).filter(k => byId.get(ids[k]).type !== 'in' && byId.get(ids[k]).type !== 'bias'),
      incoming, act: this.nodes.map(n => ACT[n.act || 'sig']),
      ins: this.nodes.map((n, k) => n.type === 'in' ? k : -1).filter(k => k >= 0),
      bias: this.nodes.findIndex(n => n.type === 'bias'),
      outs: this.nodes.map((n, k) => n.type === 'out' ? k : -1).filter(k => k >= 0),
      v: new Float64Array(this.nodes.length),
    };
    return this._net;
  }

  activate(x) {
    const n = this._net || this.compile(), v = n.v;
    v.fill(0);
    for (let k = 0; k < n.ins.length; k++) v[n.ins[k]] = x[k] || 0;
    if (n.bias >= 0) v[n.bias] = 1;
    for (const k of n.order) {
      let s = 0; const inc = n.incoming[k];
      for (let j = 0; j < inc.length; j++) s += v[inc[j][0]] * inc[j][1];
      v[k] = n.act[k](s);
    }
    return n.outs.map(k => v[k]);
  }

  hiddenCount() { return this.nodes.filter(n => n.type === 'hid').length; }
  enabledCount() { return this.conns.filter(c => c.en).length; }
}

class NEAT {
  constructor(nIn, nOut, opts = {}, rng = Math.random) {
    this.nIn = nIn; this.nOut = nOut; this.rng = rng;
    this.o = Object.assign({
      pop: 80, c1: 1.0, c2: 1.0, c3: 0.5, thresh: 2.2, targetSpecies: 6, stagnation: 50, survival: 0.3,
      pWeight: 0.8, pReset: 0.1, wStep: 0.5, pConn: 0.10, pNode: 0.04, pToggle: 0.01, pAct: 0.02, pCross: 0.7, initConn: 0.35,
      nodeDeleteProb: 0.05, connDeleteProb: 0.1, maxHidden: 100, // Pruning: remove idle cells and connections, with a cap of 100 hidden cells
    }, opts);
    this.innov = new Innov({ nextNode: nIn + 1 + nOut });
    this.gen = 0; this.species = []; this.nextSpecies = 1; this.pop = [];
  }

  // A new sense (blue circle) is added to every brain with no connections; mutations decide whether to wire it
  addInput(extra = []) {
    const id = this.innov.nextNode++;
    const add = g => { if (g && !g.nodes.some(n => n.id === id)) { g.nodes.push({ id, type: 'in', born: this.gen, added: true }); g._net = null; } };
    this.pop.forEach(add); this.species.forEach(s => add(s.rep)); extra.forEach(add);
    this.nIn++;
    return id;
  }

  // A new decision is added to every brain without erasing what it learned: a connection from the bias with an initial weight (biasW) sets its default behaviour
  addOutput(extra = [], biasW = 0) {
    const id = this.innov.nextNode++;
    const add = g => {
      if (!g || g.nodes.some(n => n.id === id)) return;
      g.nodes.push({ id, type: 'out', act: 'sig', born: this.gen, added: true });
      const b = g.nodes.find(n => n.type === 'bias');
      if (b) g.conns.push({ inn: this.innov.connId(b.id, id), from: b.id, to: id, w: biasW, en: true });
      g._net = null;
    };
    this.pop.forEach(add); this.species.forEach(s => add(s.rep)); extra.forEach(add);
    this.nOut++;
    return id;
  }

  gauss() { let u = 0, v = 0; while (!u) u = this.rng(); while (!v) v = this.rng(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

  baseNodes() {
    const nodes = [];
    for (let i = 0; i < this.nIn; i++) nodes.push({ id: i, type: 'in' });
    nodes.push({ id: this.nIn, type: 'bias' });
    for (let o = 0; o < this.nOut; o++) nodes.push({ id: this.nIn + 1 + o, type: 'out', act: 'sig' });
    return nodes;
  }

  // Start: no hidden cells and a few random connections from senses to decisions (the middle is completely empty)
  seed() {
    this.pop = [];
    for (let p = 0; p < this.o.pop; p++) {
      const nodes = this.baseNodes(), conns = [];
      for (let o = 0; o < this.nOut; o++) {
        const to = this.nIn + 1 + o;
        conns.push({ inn: this.innov.connId(this.nIn, to), from: this.nIn, to, w: this.gauss() * 0.5, en: true });
        for (let i = 0; i < this.nIn; i++) if (this.rng() < this.o.initConn)
          conns.push({ inn: this.innov.connId(i, to), from: i, to, w: this.gauss(), en: true });
      }
      this.pop.push(new Genome(nodes, conns));
    }
  }

  // A new brain with the same sense and decision nodes (from a template) plus 2-4 random pre-seeded hidden cells
  freshGenome(tpl, nHidden) {
    const nodes = tpl.nodes.filter(n => n.type !== 'hid').map(n => ({ ...n }));
    const ins = nodes.filter(n => n.type === 'in' || n.type === 'bias'), outs = nodes.filter(n => n.type === 'out');
    const g = new Genome(nodes, []), r = this.rng;
    const link = (a, b, w) => { if (g.conns.some(c => c.from === a && c.to === b) || this.createsCycle(g, a, b)) return; g.conns.push({ inn: this.innov.connId(a, b), from: a, to: b, w: w == null ? this.gauss() : w, en: true }); };
    for (const o of outs) { const bias = ins.find(n => n.type === 'bias'); if (bias) link(bias.id, o.id, this.gauss() * 0.5); for (const i of ins) if (r() < this.o.initConn) link(i.id, o.id); }
    for (let k = 0; k < nHidden; k++) {
      const en = g.conns.filter(c => c.en); if (!en.length) break;
      const c = en[Math.floor(r() * en.length)]; let id = this.innov.splitNode(c.inn); if (g.nodes.some(n => n.id === id)) id = this.innov.nextNode++;
      c.en = false; g.nodes.push({ id, type: 'hid', act: HID_ACTS[Math.floor(r() * HID_ACTS.length)], born: this.gen, seeded: true });
      link(c.from, id, 1); link(id, c.to, c.w);
      for (let q = 0; q < 2; q++) link(ins[Math.floor(r() * ins.length)].id, id);   // Extra senses collected in the new cell
      link(id, outs[Math.floor(r() * outs.length)].id);
    }
    g.fresh = true;
    return g;
  }
  // Diversity shock: replace part of the population (except the elite at the front) with new brains that have hidden cells
  diversityShock(frac = 0.5, keepFront = 6) {
    const tpl = this.pop[0], n = Math.floor(this.pop.length * frac);
    for (let k = 0; k < n; k++) { const i = this.pop.length - 1 - k; if (i < keepFront) break; this.pop[i] = this.freshGenome(tpl, 2 + Math.floor(this.rng() * 3)); }
    return n;
  }

  createsCycle(g, from, to) {
    if (from === to) return true;
    const out = new Map(); for (const c of g.conns) { if (!out.has(c.from)) out.set(c.from, []); out.get(c.from).push(c.to); }
    const st = [to], seen = new Set();
    while (st.length) { const n = st.pop(); if (n === from) return true; if (seen.has(n)) continue; seen.add(n); for (const m of out.get(n) || []) st.push(m); }
    return false;
  }

  // Young hidden cells (born within the grace period); optional: graceGens = 0 disables all protection (the old behaviour)
  youngHidden(g) { const G = this.o.graceGens || 0; return G ? new Set(g.nodes.filter(n => n.type === 'hid' && n.born != null && this.gen - n.born < G).map(n => n.id)) : null; }

  mutate(g) {
    const o = this.o, r = this.rng;
    // boost: an adaptive multiplier for structural mutations set by the caller during stagnation; focus: injected nodes under trial, explored aggressively
    const boost = Math.min(o.maxBoost || 2.5, this.boost || 1), F = this.focus && this.gen < this.focus.until ? this.focus : null, young = this.youngHidden(g);
    const doW = r() < o.pWeight;
    for (const c of g.conns) {
      const hot = (young && young.size && (young.has(c.from) || young.has(c.to))) || (F && (F.ids.has(c.from) || F.ids.has(c.to)));
      if (hot) c.w = clamp(c.w + this.gauss() * o.wStep * (o.youngTune || 1.5), -8, 8);   // Stronger tuning and no random reset of young connections
      else if (doW) { if (r() < o.pReset) c.w = this.gauss(); else c.w = clamp(c.w + this.gauss() * o.wStep, -8, 8); }
    }
    if (F && r() < F.p) { // Exploratory connection for the injected node: from the new sense to a decision/cell, or to the new decision from a sense/cell
      const toNew = F.out != null && r() < 0.5;
      for (let t = 0; t < 12; t++) {
        let a, b;
        if (toNew) { a = g.nodes[Math.floor(r() * g.nodes.length)]; b = g.nodes.find(n => n.id === F.out); if (!a || a.type === 'out') continue; }
        else { a = g.nodes.find(n => n.id === F.in); b = g.nodes[Math.floor(r() * g.nodes.length)]; if (!b || b.type === 'in' || b.type === 'bias') continue; }
        if (!a || !b || a.id === b.id) continue;
        const ex = g.conns.find(c => c.from === a.id && c.to === b.id);
        if (ex) { if (Math.abs(ex.w) < 0.05) ex.w = this.gauss() * (F.w || 0.8); ex.en = true; break; }   // Initial push for a near-zero connection
        if (this.createsCycle(g, a.id, b.id)) continue;
        g.conns.push({ inn: this.innov.connId(a.id, b.id), from: a.id, to: b.id, w: this.gauss() * (F.w || 0.8), en: true }); break;
      }
    }
    if (r() < Math.min(0.5, o.pConn * boost)) { // New connection
      const byId = new Map(g.nodes.map(n => [n.id, n]));
      for (let t = 0; t < 20; t++) {
        const a = g.nodes[Math.floor(r() * g.nodes.length)], b = g.nodes[Math.floor(r() * g.nodes.length)];
        if (b.type === 'in' || b.type === 'bias' || a.type === 'out') continue;
        if (g.conns.some(c => c.from === a.id && c.to === b.id)) continue;
        if (this.createsCycle(g, a.id, b.id)) continue;
        g.conns.push({ inn: this.innov.connId(a.id, b.id), from: a.id, to: b.id, w: this.gauss(), en: true }); void byId; break;
      }
    }
    if (r() < Math.min(0.3, o.pNode * boost) && g.nodes.filter(n => n.type === 'hid').length < o.maxHidden) { // A new hidden cell appears from nothing in the middle of an existing connection
      const en = g.conns.filter(c => c.en);
      if (en.length) {
        const c = en[Math.floor(r() * en.length)];
        let id = this.innov.splitNode(c.inn);
        if (g.nodes.some(n => n.id === id)) id = this.innov.nextNode++; // The same split already happened in this genome
        c.en = false;
        g.nodes.push({ id, type: 'hid', act: HID_ACTS[Math.floor(r() * HID_ACTS.length)], born: this.gen });
        g.conns.push({ inn: this.innov.connId(c.from, id), from: c.from, to: id, w: 1, en: true });
        g.conns.push({ inn: this.innov.connId(id, c.to), from: id, to: c.to, w: c.w, en: true });
      }
    }
    // Remove an idle connection: disabled ones first, otherwise the weakest (smallest weight)
    if (r() < o.connDeleteProb && g.conns.length > 1) {
      const dead = g.conns.filter(c => !c.en), pool = dead.length ? dead : [...g.conns].sort((a, b) => Math.abs(a.w) - Math.abs(b.w)).slice(0, Math.max(1, Math.ceil(g.conns.length * 0.2)));
      const c = pool[Math.floor(r() * pool.length)];
      g.conns = g.conns.filter(x => x !== c);
    }
    // Remove an idle hidden cell: the least influential (sum of its enabled connection weights) with all its connections
    if (r() < o.nodeDeleteProb / boost) {   // During stagnation pruning slows so structure can accumulate
      const hid = g.nodes.filter(n => n.type === 'hid' && !(young && young.has(n.id)));   // Young cells are protected from removal
      if (hid.length) {
        const load = n => g.conns.reduce((a, c) => a + (c.en && (c.from === n.id || c.to === n.id) ? Math.abs(c.w) : 0), 0);
        const weak = hid.sort((a, b) => load(a) - load(b)).slice(0, Math.max(1, Math.ceil(hid.length * 0.3)));
        const n = weak[Math.floor(r() * weak.length)];
        g.nodes = g.nodes.filter(x => x !== n); g.conns = g.conns.filter(c => c.from !== n.id && c.to !== n.id);
      }
    }
    if (r() < o.pToggle && g.conns.length) { const c = g.conns[Math.floor(r() * g.conns.length)]; c.en = !c.en; }
    if (r() < o.pAct) { const h = g.nodes.filter(n => n.type === 'hid'); if (h.length) h[Math.floor(r() * h.length)].act = HID_ACTS[Math.floor(r() * HID_ACTS.length)]; }
    g._net = null;
    return g;
  }

  crossover(a, b) { // a is the better one
    const mb = new Map(b.conns.map(c => [c.inn, c]));
    const conns = a.conns.map(c => {
      const d = mb.get(c.inn); const pick = d && this.rng() < 0.5 ? d : c;
      const n = { ...pick, from: c.from, to: c.to };
      if (d && (!c.en || !d.en)) n.en = this.rng() > 0.75;
      return n;
    });
    const nodes = a.nodes.map(n => ({ ...n }));
    const child = new Genome(nodes, conns);
    // Ensure crossover does not create a cycle
    for (const c of child.conns) if (c.en) { c.en = false; if (this.createsCycle(child, c.from, c.to)) continue; c.en = true; }
    return child;
  }

  distance(a, b) {
    const ma = new Map(a.conns.map(c => [c.inn, c])), mb = new Map(b.conns.map(c => [c.inn, c]));
    const maxA = Math.max(0, ...ma.keys()), maxB = Math.max(0, ...mb.keys()), lim = Math.min(maxA, maxB);
    let E = 0, D = 0, W = 0, M = 0;
    for (const [k, c] of ma) { const d = mb.get(k); if (d) { M++; W += Math.abs(c.w - d.w); } else if (k > lim) E++; else D++; }
    for (const k of mb.keys()) if (!ma.has(k)) { if (k > lim) E++; else D++; }
    const N = Math.max(1, Math.max(ma.size, mb.size) < 20 ? 1 : Math.max(ma.size, mb.size));
    return this.o.c1 * E / N + this.o.c2 * D / N + this.o.c3 * (M ? W / M : 0);
  }

  speciate() {
    for (const s of this.species) { s.members = []; }
    for (const g of this.pop) {
      let home = null;
      // New brains (diversity shock) are isolated in their own families so the strong old families do not absorb them
      for (const s of this.species) if (!!g.fresh === !!s.fresh && this.distance(g, s.rep) < this.o.thresh) { home = s; break; }
      if (!home) { home = { id: this.nextSpecies++, rep: g, members: [], best: -Infinity, stale: 0, born: this.gen, fresh: !!g.fresh }; this.species.push(home); }
      home.members.push(g); g.species = home.id;
    }
    this.species = this.species.filter(s => s.members.length);
    // Adjust the compatibility threshold to keep a target number of families
    if (this.species.length < this.o.targetSpecies) this.o.thresh = Math.max(0.6, this.o.thresh * 0.95);
    else if (this.species.length > this.o.targetSpecies) this.o.thresh = Math.min(2.5, this.o.thresh * 1.05);
  }

  // After every genome is evaluated (g.fitness), produce the next generation
  evolve() {
    this.speciate();
    for (const s of this.species) {
      s.members.sort((x, y) => y.fitness - x.fitness);
      const top = s.members[0].fitness;
      if (top > s.best + 1e-6) { s.best = top; s.stale = 0; } else s.stale++;
      for (const g of s.members) g.adj = g.fitness / s.members.length;
      s.adjSum = s.members.reduce((a, g) => a + g.adj, 0);
    }
    // Drop stagnant families (always keeping the best two)
    const ranked = [...this.species].sort((a, b) => b.best - a.best);
    const keep = new Set(ranked.slice(0, 2).map(s => s.id));
    const before = this.species.reduce((a, s) => a + s.members.length, 0);
    // Grace period: a family whose best member carries a young hidden cell is not dropped for stagnation
    for (const s of this.species) { const y = this.youngHidden(s.members[0]); s.grace = !!(y && y.size); }
    this.species = this.species.filter(s => s.stale < this.o.stagnation || keep.has(s.id) || s.grace);
    this.recycled = before - this.species.reduce((a, s) => a + s.members.length, 0); // Members of stagnant families
    const minF = Math.min(...this.species.flatMap(s => s.members.map(g => g.adj)));
    const shift = minF < 0 ? -minF + 1e-3 : 0;
    for (const s of this.species) { s.share = s.members.reduce((a, g) => a + g.adj + shift, 0); if (this.gen - s.born < 20) s.share *= 2; } // Protect young families for 20 generations
    const total = this.species.reduce((a, s) => a + s.share, 0) || 1;
    const next = [];
    const champ = ranked[0].members[0];
    next.push(champ.clone()); // Elite: the best brain passes on unchanged
    const interPool = this.species.map(s => s.members[0]).filter(g => g && g.fitness > 0);
    for (const s of this.species) {
      let n = Math.round(this.o.pop * s.share / total);
      if (s.members.length >= 5 && n > 0) { next.push(s.members[0].clone()); n--; }
      // Red-threshold violators (negative fitness) do not reproduce while the family has a compliant brain
      const legal = s.members.filter(g => g.fitness > 0), src = legal.length ? legal : s.members;
      const pool = src.slice(0, Math.max(1, Math.ceil(src.length * this.o.survival)));
      // Grace seats: the best brains with young cells stay in the breeding pool even if they are not yet in the elite
      if (this.o.graceSlots) { let k2 = 0; for (const g of src) { if (k2 >= this.o.graceSlots) break; if (pool.includes(g)) continue; const y = this.youngHidden(g); if (y && y.size) { pool.push(g); k2++; } } }
      if (this.o.graceSlots && n > 1) { const yb = src.find(g => { const y = this.youngHidden(g); return y && y.size; }); if (yb) { next.push(this.mutate(yb.clone())); n--; } }
      for (let k = 0; k < n && next.length < this.o.pop; k++) {
        const a = pool[Math.floor(this.rng() * pool.length)];
        let child;
        // Inter-family mating at a small rate (5%) so different lineages mix (such as the merged archived brain)
        const inter = interPool.length > 1 && this.rng() < (this.o.pInter == null ? 0.05 : this.o.pInter);
        if ((pool.length > 1 || inter) && this.rng() < this.o.pCross) {
          const b = inter ? interPool[Math.floor(this.rng() * interPool.length)] : pool[Math.floor(this.rng() * pool.length)];
          child = a.fitness >= b.fitness ? this.crossover(a, b) : this.crossover(b, a);
        } else child = a.clone();
        next.push(this.mutate(child));
      }
      s.rep = s.members[Math.floor(this.rng() * s.members.length)];
    }
    while (next.length < this.o.pop) next.push(this.mutate(champ.clone()));
    this.pop = next.slice(0, this.o.pop);
    // Stagnant families (50 generations with no improvement) are recycled with new brains holding 2-4 hidden cells instead of disappearing
    if (this.recycled > 0) for (let k = 0; k < this.recycled; k++) { const i = this.pop.length - 1 - k; if (i < 6) break; this.pop[i] = this.freshGenome(this.pop[0], 2 + Math.floor(this.rng() * 3)); }
    this.gen++;
  }

  toJSON() {
    return {
      nIn: this.nIn, nOut: this.nOut, o: this.o, gen: this.gen, innov: this.innov.toJSON(), nextSpecies: this.nextSpecies,
      pop: this.pop.map(g => g.toJSON()),
      species: this.species.map(s => ({ id: s.id, best: s.best, stale: s.stale, born: s.born, rep: s.rep.toJSON() })),
    };
  }
  static fromJSON(j, rng) {
    const n = new NEAT(j.nIn, j.nOut, j.o, rng);
    n.gen = j.gen; n.innov = new Innov(j.innov); n.nextSpecies = j.nextSpecies;
    n.pop = j.pop.map(Genome.fromJSON);
    n.species = j.species.map(s => ({ id: s.id, best: s.best, stale: s.stale, born: s.born, rep: Genome.fromJSON(s.rep), members: [] }));
    return n;
  }
}

module.exports = { NEAT, Genome };
