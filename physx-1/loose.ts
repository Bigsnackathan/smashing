import { cross, dot, len, norm, set, v3, type Quat, type Vec } from './math';
import type { World } from './world';

/** One piece of debris too many for the solver. Position and rotation are ready to draw; `ref` is whatever the game wants to keep with it. */
export interface LoosePiece<T> {
  p: Vec; q: Quat; v: Vec; w: Vec;
  /** The flat side of the piece in its own space, and half its thickness: it comes to rest lying on this. */
  flat: Vec; half: number; size: number; volume: number;
  age: number; ref: T;
  /** What it lies on once it has settled: the owner of the collider. */
  on: any;
  due: number; at: Vec; n: Vec; owner: any; hits: number; rest: number; to: Quat; from: Quat; start: Vec;
}

const mulInto = (o: Quat, a: Quat, b: Quat) => { const x = a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y, y = a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x, z = a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w, w = a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z; o.x = x; o.y = y; o.z = z; o.w = w; return o; };
const unit = (q: Quat) => { const l = Math.hypot(q.x, q.y, q.z, q.w) || 1; q.x /= l; q.y /= l; q.z /= l; q.w /= l; return q; };
const turn = (q: Quat, a: Vec): Vec => { const tx = 2 * (q.y * a.z - q.z * a.y), ty = 2 * (q.z * a.x - q.x * a.z), tz = 2 * (q.x * a.y - q.y * a.x); return v3(a.x + q.w * tx + q.y * tz - q.z * ty, a.y + q.w * ty + q.z * tx - q.x * tz, a.z + q.w * tz + q.x * ty - q.y * tx); };
/** Shortest turn that takes one direction onto another. */
const between = (a: Vec, b: Vec): Quat => { const c = cross(v3(), a, b), d = dot(a, b); return d < -0.999 ? { x: 1, y: 0, z: 0, w: 0 } : unit({ x: c.x, y: c.y, z: c.z, w: 1 + d }); };

/**
 * Debris by the thousand. A solver can afford a hundred or two loose bodies; a falling building makes thousands of pieces.
 * The rest fly, spin, bounce off the real world, land on their flat side and heap up, but do not push on each other.
 * Each one looks ahead along its path with a ray only every few steps, so a piece costs a few additions per step.
 */
export class LooseField<T> {
  readonly pieces: LoosePiece<T>[] = [];
  /** Steps between two looks ahead. */
  look = 6; bounce = 0.28; slide = 0.62;
  /** Called when a piece has come to rest. The game freezes it into the scenery; it is gone from the field after this. */
  onRest: (p: LoosePiece<T>) => void = () => {};
  /** Called when a piece has fallen out of the world. */
  onLost: (p: LoosePiece<T>) => void = () => {};
  private heap = new Map<string, number>(); private tick = 0;
  constructor(private world: World, private mask: number, private floor = -6) {}

  add(p: Vec, v: Vec, w: Vec, flat: Vec, half: number, area: number, ref: T): LoosePiece<T> {
    const o: LoosePiece<T> = { p: v3(p.x, p.y, p.z), q: { x: 0, y: 0, z: 0, w: 1 }, v: v3(v.x, v.y, v.z), w: v3(w.x, w.y, w.z), flat: v3(flat.x, flat.y, flat.z), half, size: Math.sqrt(area), volume: area * half * 2, age: 0, ref, on: null, due: Infinity, at: v3(), n: v3(0, 1, 0), owner: null, hits: 0, rest: -1, to: { x: 0, y: 0, z: 0, w: 1 }, from: { x: 0, y: 0, z: 0, w: 1 }, start: v3() };
    this.pieces.push(o); return o;
  }
  /** Lays a piece down at once on whatever is below it. False if there is nothing below. */
  drop(o: LoosePiece<T>): boolean {
    const h = this.world.ray(o.p, v3(0, -1, 0), 90, this.mask); if (!h) return false;
    set(o.at, o.p.x, o.p.y - h.t, o.p.z); o.owner = h.owner; set(o.n, h.n.x, Math.max(0.3, h.n.y), h.n.z); this.lie(o); set(o.p, o.at.x, o.at.y, o.at.z); Object.assign(o.q, o.to); o.on = o.owner; return true;
  }
  /** Picks the resting pose: flat side down, not quite level, on top of what already lies here. */
  private lie(o: LoosePiece<T>) {
    const key = `${Math.floor(o.at.x / 1.1)},${Math.floor(o.at.z / 1.1)},${Math.round(o.at.y / 3)}`, h = this.heap.get(key) ?? 0, tilt = 0.12 + Math.min(0.5, h * 0.4), n = norm(v3(o.n.x + (Math.random() - 0.5) * tilt * 2, o.n.y, o.n.z + (Math.random() - 0.5) * tilt * 2));
    const f = turn(o.q, o.flat), s = dot(f, n) < 0 ? -1 : 1; unit(mulInto(o.to, between(v3(f.x * s, f.y * s, f.z * s), n), o.q));
    o.at.y += o.half * 0.8 + h; this.heap.delete(key); this.heap.set(key, Math.min(2.6, h + (o.volume / 1.21) * 1.25)); if (this.heap.size > 16000) this.heap.delete(this.heap.keys().next().value!); // forgets the heaps nothing has landed on for longest
  }

  step(dt: number, gravity: number) {
    const P = this.pieces; this.tick++;
    for (let i = P.length - 1; i >= 0; i--) {
      const o = P[i]; o.age += dt;
      if (o.rest >= 0) { // toppling onto its flat side
        o.rest += dt / 0.16; const k = Math.min(1, o.rest), a = o.from, b = o.to, s = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w < 0 ? -1 : 1;
        o.q.x = a.x + (b.x * s - a.x) * k; o.q.y = a.y + (b.y * s - a.y) * k; o.q.z = a.z + (b.z * s - a.z) * k; o.q.w = a.w + (b.w * s - a.w) * k; unit(o.q);
        set(o.p, o.start.x + (o.at.x - o.start.x) * k, o.start.y + (o.at.y - o.start.y) * k, o.start.z + (o.at.z - o.start.z) * k);
        if (k >= 1) { o.on = o.owner; P[i] = P[P.length - 1]; P.pop(); this.onRest(o); } continue;
      }
      o.v.y -= gravity * dt; o.p.x += o.v.x * dt; o.p.y += o.v.y * dt; o.p.z += o.v.z * dt;
      const hx = (o.w.x * dt) / 2, hy = (o.w.y * dt) / 2, hz = (o.w.z * dt) / 2; mulInto(o.q, { x: hx, y: hy, z: hz, w: 1 }, o.q); unit(o.q);
      if (o.p.y < this.floor) { P[i] = P[P.length - 1]; P.pop(); this.onLost(o); continue; }
      o.due -= dt;
      if (o.due === Infinity && (this.tick + i) % this.look === 0) {
        const s = len(o.v); if (s > 0.01) { const h = this.world.ray(o.p, v3(o.v.x / s, o.v.y / s, o.v.z / s), s * dt * (this.look + 2) + o.half + 0.05, this.mask); if (h && h.t > 0.02) { o.due = Math.max(0, h.t - o.half) / s; set(o.at, o.p.x + (o.v.x / s) * h.t, o.p.y + (o.v.y / s) * h.t, o.p.z + (o.v.z / s) * h.t); set(o.n, h.n.x, h.n.y, h.n.z); o.owner = h.owner; } else if (h && o.age > 0.5) { o.due = 0; set(o.at, o.p.x, o.p.y, o.p.z); set(o.n, 0, 1, 0); o.owner = h.owner; o.hits = 9; } }
      }
      if (o.due > 0) continue;
      const vn = dot(o.v, o.n); o.due = Infinity; o.hits++;
      if (o.n.y > 0.45 && (o.hits > 2 || -vn < 2.6 || o.age > 9)) { set(o.start, o.p.x, o.p.y, o.p.z); Object.assign(o.from, o.q); this.lie(o); o.rest = 0; continue; }
      if (vn < 0) { const b = this.bounce, k = this.slide; set(o.v, (o.v.x - o.n.x * vn) * k - o.n.x * vn * b, (o.v.y - o.n.y * vn) * k - o.n.y * vn * b, (o.v.z - o.n.z * vn) * k - o.n.z * vn * b); set(o.w, o.v.z / Math.max(0.3, o.size) + o.w.x * 0.3, o.w.y * 0.5, -o.v.x / Math.max(0.3, o.size) + o.w.z * 0.3); set(o.p, o.at.x + o.n.x * o.half, o.at.y + o.n.y * o.half, o.at.z + o.n.z * o.half); }
    }
  }
}
