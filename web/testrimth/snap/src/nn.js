'use strict';
// A hand-written multilayer perceptron (MLP): backpropagation + the Adam optimiser, with no libraries.

function randn(rng) {
  let u = 0, v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

class MLP {
  // sizes: [in, h1, h2, ..., out]; outAct: array per output ('sigmoid' | 'linear')
  constructor(sizes, outAct, rng = Math.random) {
    this.sizes = sizes;
    this.outAct = outAct;
    this.W = []; this.b = [];
    for (let l = 0; l < sizes.length - 1; l++) {
      const nin = sizes[l], nout = sizes[l + 1];
      const s = Math.sqrt(2 / nin);
      const w = new Float64Array(nin * nout);
      for (let i = 0; i < w.length; i++) w[i] = randn(rng) * s;
      this.W.push(w); this.b.push(new Float64Array(nout));
    }
    this.initAdam();
    this.steps = 0;
  }

  initAdam() {
    this.mW = this.W.map(w => new Float64Array(w.length));
    this.vW = this.W.map(w => new Float64Array(w.length));
    this.mb = this.b.map(b => new Float64Array(b.length));
    this.vb = this.b.map(b => new Float64Array(b.length));
    this.t = 0;
  }

  forward(x, keep) {
    const acts = [Float64Array.from(x)];
    const L = this.W.length;
    for (let l = 0; l < L; l++) {
      const nin = this.sizes[l], nout = this.sizes[l + 1];
      const a = acts[l], w = this.W[l], bb = this.b[l];
      const z = new Float64Array(nout);
      for (let j = 0; j < nout; j++) {
        let s = bb[j];
        const off = j * nin;
        for (let i = 0; i < nin; i++) s += w[off + i] * a[i];
        z[j] = s;
      }
      if (l < L - 1) {
        for (let j = 0; j < nout; j++) z[j] = z[j] > 0 ? z[j] : 0.01 * z[j]; // LeakyReLU
      } else {
        for (let j = 0; j < nout; j++) if (this.outAct[j] === 'sigmoid') z[j] = 1 / (1 + Math.exp(-z[j]));
      }
      acts.push(z);
    }
    return keep ? acts : acts[L];
  }

  predict(x) { return this.forward(x, false); }

  // Mini-batch training. loss: BCE for sigmoid outputs and MSE for linear outputs. Optional per-output mask.
  trainBatch(X, Y, lr = 1e-3, M = null, l2 = 1e-5) {
    const L = this.W.length;
    const gW = this.W.map(w => new Float64Array(w.length));
    const gb = this.b.map(b => new Float64Array(b.length));
    let loss = 0;
    for (let n = 0; n < X.length; n++) {
      const acts = this.forward(X[n], true);
      const out = acts[L];
      let delta = new Float64Array(out.length);
      for (let j = 0; j < out.length; j++) {
        const m = M ? M[n][j] : 1;
        if (!m) continue;
        const y = Y[n][j], p = out[j];
        if (this.outAct[j] === 'sigmoid') {
          const pc = Math.min(1 - 1e-7, Math.max(1e-7, p));
          loss += -(y * Math.log(pc) + (1 - y) * Math.log(1 - pc));
          delta[j] = (p - y);           // dBCE/dz with sigmoid
        } else {
          loss += 0.5 * (p - y) * (p - y);
          delta[j] = (p - y);
        }
      }
      for (let l = L - 1; l >= 0; l--) {
        const nin = this.sizes[l], nout = this.sizes[l + 1];
        const a = acts[l], w = this.W[l];
        const gw = gW[l], g = gb[l];
        const prev = new Float64Array(nin);
        for (let j = 0; j < nout; j++) {
          const d = delta[j];
          if (d === 0) continue;
          g[j] += d;
          const off = j * nin;
          for (let i = 0; i < nin; i++) { gw[off + i] += d * a[i]; prev[i] += d * w[off + i]; }
        }
        if (l > 0) for (let i = 0; i < nin; i++) prev[i] *= a[i] > 0 ? 1 : 0.01;
        delta = prev;
      }
    }
    // Adam
    this.t++;
    const b1 = 0.9, b2 = 0.999, eps = 1e-8, B = X.length;
    const c1 = 1 - Math.pow(b1, this.t), c2 = 1 - Math.pow(b2, this.t);
    for (let l = 0; l < L; l++) {
      const upd = (P, G, Mo, V, reg) => {
        for (let i = 0; i < P.length; i++) {
          const gr = G[i] / B + (reg ? l2 * P[i] : 0);
          Mo[i] = b1 * Mo[i] + (1 - b1) * gr;
          V[i] = b2 * V[i] + (1 - b2) * gr * gr;
          P[i] -= lr * (Mo[i] / c1) / (Math.sqrt(V[i] / c2) + eps);
        }
      };
      upd(this.W[l], gW[l], this.mW[l], this.vW[l], true);
      upd(this.b[l], gb[l], this.mb[l], this.vb[l], false);
    }
    this.steps++;
    return loss / X.length;
  }

  // Train several epochs on a dataset with random shuffling
  fit(X, Y, { epochs = 5, batch = 64, lr = 1e-3, M = null, rng = Math.random } = {}) {
    const n = X.length; let last = 0;
    const order = Array.from({ length: n }, (_, i) => i);
    for (let e = 0; e < epochs; e++) {
      for (let i = n - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
      let tot = 0, cnt = 0;
      for (let s = 0; s < n; s += batch) {
        const ids = order.slice(s, s + batch);
        tot += this.trainBatch(ids.map(i => X[i]), ids.map(i => Y[i]), lr, M ? ids.map(i => M[i]) : null) * ids.length;
        cnt += ids.length;
      }
      last = tot / Math.max(1, cnt);
    }
    return last;
  }

  toJSON() {
    return { sizes: this.sizes, outAct: this.outAct, W: this.W.map(w => Array.from(w)), b: this.b.map(b => Array.from(b)), steps: this.steps };
  }
  static fromJSON(o) {
    const m = new MLP(o.sizes, o.outAct);
    m.W = o.W.map(w => Float64Array.from(w)); m.b = o.b.map(b => Float64Array.from(b));
    m.steps = o.steps || 0; m.initAdam();
    return m;
  }
  paramCount() { return this.W.reduce((s, w) => s + w.length, 0) + this.b.reduce((s, b) => s + b.length, 0); }
}

module.exports = { MLP };
