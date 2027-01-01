import type { Vec } from './math';

export interface StressNode { x: number; y: number; z: number; mass: number; anchored: boolean; alive: boolean; /** Share of the part still in place, 0 to 1. */ whole: number; ref: any; bonds: number[]; u: number }
export interface StressBond {
  a: number; b: number; alive: boolean;
  /** Stiffness: stiffer bonds attract more of the load. */
  k: number;
  /** Set for bonds that carry weight down across a level (a wall on the wall below). Undefined for ties sideways. */
  level?: number;
  cap: number; load: number; press: number;
  /** Share of its capacity in use after the last relax: 1 breaks. Worth showing as cracks from about a half. */
  strain: number;
}
export interface StressResult { broken: StressBond[]; islands: StressNode[][]; /** Worst load as a share of capacity: above about 0.8 is worth a groan. */ worst: number }

export interface Plan { bonds: Float64Array; levels: Float64Array; flow: Float64Array }
/**
 * How weight finds its way to the ground through a structure.
 *
 * Parts are nodes, the joints between them are bonds. Two checks run on it, the ones an engineer would do by hand:
 * load paths (weight flows to the supports through whatever is still connected, so neighbours of a missing wall carry more), and
 * bending of each storey (weight that no longer sits above the middle of what holds it up presses hardest on the near edge).
 * Bonds past their capacity break, their load moves on, and the chain goes on until the structure stands or comes down.
 * Whatever ends up with no path to an anchor is returned as islands, ready to become falling bodies.
 */
export class StressGraph {
  readonly nodes: StressNode[] = []; readonly bonds: StressBond[] = [];
  private levels = new Map<number, { bonds: number[]; y: number; cap: number }>();
  constructor(readonly gravity = 9.81) {}

  node(p: Vec, mass: number, ref: any = null, anchored = false) { this.nodes.push({ x: p.x, y: p.y, z: p.z, mass, anchored, alive: true, whole: 1, ref, bonds: [], u: 0 }); return this.nodes.length - 1; }
  bond(a: number, b: number, k: number, level?: number) {
    const i = this.bonds.length; this.bonds.push({ a, b, k, level, alive: true, cap: Infinity, load: 0, press: 0, strain: 0 }); this.nodes[a].bonds.push(i); this.nodes[b].bonds.push(i);
    if (level !== undefined) { let l = this.levels.get(level); if (!l) this.levels.set(level, (l = { bonds: [], y: (this.nodes[a].y + this.nodes[b].y) / 2, cap: Infinity })); l.bonds.push(i); }
    return i;
  }
  /** Sizes every bond for the undamaged structure times a safety margin, the way real buildings are designed. `bending` is how far the pressure on one edge of a storey may rise: about 1.65 survives a lost bay or two, not a lost side. */
  design(margin = 2.4, tie = 3, bending = 1.65) { for (const _ of this.designing(1e9, margin, tie, bending)); }
  /** The same, `slice` rounds at a time: a tower takes hundreds of them, which is more than one frame has to spare. */
  *designing(slice: number, margin = 2.4, tie = 3, bending = 1.65): Generator<void> {
    yield* this.solving(400, 1e-6, slice); this.bend(); let top = 0; for (const b of this.bonds) top = Math.max(top, b.load);
    const mean = new Map<string, { n: number; s: number }>(); // equal members on a storey are built equal, whatever they happen to carry
    for (const b of this.bonds) { const key = `${b.level ?? 't'}|${b.k.toFixed(2)}`, m = mean.get(key) ?? { n: 0, s: 0 }; m.n++; m.s += b.load; mean.set(key, m); }
    for (const b of this.bonds) { const m = mean.get(`${b.level ?? 't'}|${b.k.toFixed(2)}`)!; b.cap = Math.max(b.load, m.s / m.n, top * 0.004) * (b.level === undefined ? tie : margin); if (b.level === undefined) b.cap = Math.max(b.cap, 1.6 * this.gravity * Math.min(this.nodes[b.a].mass, this.nodes[b.b].mass)); } // a tie can at least carry the part it holds
    for (const l of this.levels.values()) { let p = 0; for (const i of l.bonds) p = Math.max(p, this.bonds[i].press); l.cap = p * bending; }
  }
  /** The finished design, and the way the weight flows through it. A graph with the same parts in the same order can put it on and is done. */
  get plan(): Plan { return { bonds: Float64Array.from(this.bonds, (b) => b.cap), levels: Float64Array.from(this.levels.values(), (l) => l.cap), flow: Float64Array.from(this.nodes, (n) => n.u) }; }
  adopt(p: Plan): boolean {
    if (p.bonds.length !== this.bonds.length || p.flow.length !== this.nodes.length || p.levels.length !== this.levels.size) return false; this.bonds.forEach((b, i) => (b.cap = p.bonds[i])); this.nodes.forEach((n, i) => (n.u = p.flow[i])); let i = 0; for (const l of this.levels.values()) l.cap = p.levels[i++]; return true;
  }
  /** Tells the graph how much of a part is left. */
  set(i: number, whole: number) { const n = this.nodes[i]; n.whole = whole; if (whole <= 0.02 && n.alive) this.remove(i); }
  remove(i: number) { const n = this.nodes[i]; n.alive = false; for (const b of n.bonds) this.bonds[b].alive = false; }
  private firm(b: StressBond) { return b.alive ? b.k * Math.min(this.nodes[b.a].whole, this.nodes[b.b].whole) : 0; }

  /** Breaks what is overloaded, worst first, at most `limit` bonds per call, so a failure spreads over several frames. */
  relax(limit = 6): StressResult {
    const islands = this.islands(); this.solve(60, 1e-3); this.bend(); const over: [number, StressBond][] = []; let worst = 0;
    for (const b of this.bonds) {
      if (!b.alive) continue; const w = Math.min(this.nodes[b.a].whole, this.nodes[b.b].whole), l = b.level === undefined ? Infinity : this.levels.get(b.level)!.cap, r = Math.max(b.load / (b.cap * w + 1e-6), b.press / l); b.strain = r; worst = Math.max(worst, r); if (r > 1) over.push([r, b]);
    }
    over.sort((p, q) => q[0] - p[0]); const broken = over.slice(0, limit).map((o) => o[1]); for (const b of broken) b.alive = false;
    if (broken.length) islands.push(...this.islands()); return { broken, islands, worst };
  }

  private room = { ends: new Int32Array(0), ks: new Float64Array(0), v: new Float64Array(0), free: new Uint8Array(0) };
  /** Conjugate gradients on the network, started from last time's answer, so it settles in a few rounds. A tower has a few thousand bonds and up to 400 rounds go over all of them, so the loops run on flat arrays. */
  private solve(rounds: number, tol: number) { for (const _ of this.solving(rounds, tol, rounds)); }
  private *solving(rounds: number, tol: number, slice: number): Generator<void> {
    const N = this.nodes, B = this.bonds, n = N.length, m = B.length, w = this.room;
    if (w.ks.length < m) { w.ks = new Float64Array(m); w.ends = new Int32Array(m * 2); } if (w.free.length < n) { w.v = new Float64Array(n * 6); w.free = new Uint8Array(n); }
    const { ends, ks, free } = w, L = w.free.length, r = w.v.subarray(0, n), p = w.v.subarray(L, L + n), q = w.v.subarray(L * 2, L * 2 + n), d = w.v.subarray(L * 3, L * 3 + n), z = w.v.subarray(L * 4, L * 4 + n), u = w.v.subarray(L * 5, L * 5 + n); w.v.fill(0);
    let live = 0; for (let i = 0; i < m; i++) { const b = B[i], k = this.firm(b); d[b.a] += k; d[b.b] += k; if (k) { ks[live] = k; ends[live * 2] = b.a; ends[live * 2 + 1] = b.b; live++; } }
    const mul = (x: Float64Array) => { q.fill(0); for (let i = 0; i < live; i++) { const a = ends[i * 2], b = ends[i * 2 + 1], f = ks[i] * (x[a] - x[b]); q[a] += f; q[b] -= f; } };
    for (let i = 0; i < n; i++) { const o = N[i]; if (o.anchored || !o.alive) o.u = 0; u[i] = o.u; free[i] = o.alive && !o.anchored && d[i] > 0 ? 1 : 0; }
    mul(u); let rz = 0, r0 = 0;
    for (let i = 0; i < n; i++) if (free[i]) { const f = N[i].mass * N[i].whole * this.gravity; r[i] = f - q[i]; z[i] = r[i] / d[i]; p[i] = z[i]; rz += r[i] * z[i]; r0 += (f * f) / d[i]; }
    for (let k = 0; k < rounds && rz > tol * tol * r0; k++) {
      if (k && k % slice === 0) yield;
      mul(p); let pq = 0; for (let i = 0; i < n; i++) if (free[i]) pq += p[i] * q[i]; if (!(pq > 0)) break; const a = rz / pq; let nz = 0;
      for (let i = 0; i < n; i++) if (free[i]) { u[i] += a * p[i]; r[i] -= a * q[i]; z[i] = r[i] / d[i]; nz += r[i] * z[i]; }
      const b = nz / rz; rz = nz; for (let i = 0; i < n; i++) p[i] = free[i] ? z[i] + b * p[i] : 0;
    }
    for (let i = 0; i < n; i++) if (free[i]) N[i].u = u[i];
    for (const b of B) { const k = this.firm(b); b.load = k ? Math.abs(k * (N[b.a].u - N[b.b].u)) : 0; b.press = 0; }
  }
  /** Beam theory for each storey: direct pressure plus bending from an off-centre load. */
  private bend() {
    const list = this.nodes.filter((n) => n.alive && !n.anchored).sort((a, b) => b.y - a.y), ls = [...this.levels.values()].sort((a, b) => b.y - a.y); let W = 0, X = 0, Z = 0, i = 0;
    for (const l of ls) {
      while (i < list.length && list[i].y > l.y) { const n = list[i++], w = n.mass * n.whole * this.gravity; W += w; X += w * n.x; Z += w * n.z; } if (!W) continue;
      let A = 0, cx = 0, cz = 0; const at = l.bonds.filter((b) => this.bonds[b].alive).map((b) => { const q = this.bonds[b], n = this.nodes[q.a].anchored ? this.nodes[q.b] : this.nodes[q.a], a = this.firm(q); A += a; cx += a * n.x; cz += a * n.z; return { q, n, a }; }); if (!A) continue; cx /= A; cz /= A;
      let xx = 0, zz = 0, xz = 0; for (const { n, a } of at) { const x = n.x - cx, z = n.z - cz; xx += a * x * x; zz += a * z * z; xz += a * x * z; } const soft = A * 0.5; xx += soft; zz += soft; const det = xx * zz - xz * xz || 1, mx = X - W * cx, mz = Z - W * cz, gx = (mx * zz - mz * xz) / det, gz = (mz * xx - mx * xz) / det;
      for (const { q, n } of at) q.press = Math.max(0, W / A + gx * (n.x - cx) + gz * (n.z - cz));
    }
  }
  /** Groups of parts with no way left to pass their weight to an anchor. They leave the graph. */
  islands(): StressNode[][] {
    const N = this.nodes, seen = new Uint8Array(N.length), out: StressNode[][] = [];
    const flood = (s: number[]) => { const got: number[] = []; for (const i of s) seen[i] = 1; while (s.length) { const i = s.pop()!; got.push(i); for (const k of N[i].bonds) { const b = this.bonds[k]; if (!b.alive) continue; const j = b.a === i ? b.b : b.a; if (!seen[j] && N[j].alive) { seen[j] = 1; if (!N[j].anchored) s.push(j); } } } return got; };
    const roots: number[] = []; N.forEach((n, i) => { if (n.anchored && n.alive) roots.push(i); }); flood(roots);
    N.forEach((n, i) => { if (n.alive && !seen[i] && !n.anchored) { const g = flood([i]); for (const k of g) N[k].alive = false; for (const k of g) for (const b of N[k].bonds) this.bonds[b].alive = false; out.push(g.map((k) => N[k])); } });
    return out;
  }
}
