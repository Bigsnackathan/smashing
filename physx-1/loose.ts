import { cross, dot, norm, set, v3, type Quat, type Vec } from './math';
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
  /** Its turn to look ahead. It belongs to the piece: a place in the list changes whenever another piece leaves. */
  id: number; seen: boolean; /** Height of the real surface under what it lands on. */ base: number; /** Seconds it takes to fall flat. */ span: number; /** Has slid off enough moving things, and now only heeds what stays put. */ past: boolean;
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
  /** Called when a piece strikes something, with the speed it does so at. */
  onHit: (p: LoosePiece<T>, owner: any, speed: number) => void = () => {};
  /** Whether a piece may come to lie on this. Nothing may settle on what can drive away. */
  holds: (owner: any) => boolean = () => true;
  /** Whether a piece that starts out inside this has to come out on top. False for a wall it has just been knocked out of. */
  expels: (owner: any) => boolean = () => true;
  /** How high the pieces that have settled reach, cell by cell. */
  private tops = new Map<number, number>(); private tick = 0; private made = 0;
  constructor(private world: World, private mask: number, private floor = -6, /** Things that stop a piece without holding it. */ private movers = 0) {}

  add(p: Vec, v: Vec, w: Vec, flat: Vec, half: number, area: number, ref: T): LoosePiece<T> {
    const o: LoosePiece<T> = { p: v3(p.x, p.y, p.z), q: { x: 0, y: 0, z: 0, w: 1 }, v: v3(v.x, v.y, v.z), w: v3(w.x, w.y, w.z), flat: v3(flat.x, flat.y, flat.z), half, size: Math.sqrt(area), volume: area * half * 2, age: 0, ref, on: null, due: Infinity, at: v3(), n: v3(0, 1, 0), owner: null, hits: 0, rest: -1, to: { x: 0, y: 0, z: 0, w: 1 }, from: { x: 0, y: 0, z: 0, w: 1 }, start: v3(), id: this.made++, seen: false, base: 0, span: 0.16, past: false };
    this.pieces.push(o); return o;
  }
  /** Lays a piece down at once on whatever is below it. False if there is nothing below. */
  drop(o: LoosePiece<T>): boolean {
    const h = this.world.ray(o.p, DOWN, 90, this.mask); if (!h || h.t <= 0.02) return false; // nothing below, or it is inside something
    set(o.at, o.p.x, o.p.y - h.t, o.p.z); o.base = o.at.y; o.owner = h.owner; set(o.n, h.n.x, Math.max(0.3, h.n.y), h.n.z); this.lie(o, false); set(o.p, o.at.x, o.at.y, o.at.z); Object.assign(o.q, o.to); o.on = o.owner; return true;
  }
  /** What lay here is gone: later pieces fall to the surface again. */
  clear(p: Vec, size: number) { const r = Math.min(3, Math.round((size * 0.4) / CELL)), x = Math.floor(p.x / CELL), z = Math.floor(p.z / CELL), l = Math.round(p.y / 3); for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) for (let c = -1; c <= 0; c++) this.tops.delete(key(x + a, z + b, l + c)); }
  /** Top of what has settled on the surface at height y, or the surface itself. */
  private top(x: number, z: number, y: number) { const t = this.tops.get(key(Math.floor(x / CELL), Math.floor(z / CELL), Math.round(y / 3))); return t !== undefined && t > y && t < y + 3 ? t : y; }
  /** How far the middle of a piece is from a surface it touches: half its thickness when flat, much more on its edge. */
  private reach(o: LoosePiece<T>, n: Vec) { const c = Math.min(1, Math.abs(dot(turn(o.q, o.flat), n))); return o.half * c + o.size * 0.42 * Math.sqrt(1 - c * c); }
  /** Picks the resting pose: flat side down, not quite level, on top of the pieces that really lie under it. */
  private lie(o: LoosePiece<T>, skid: boolean) {
    if (skid) { const k = Math.min(1, 0.5 / (Math.hypot(o.v.x, o.v.z) * o.span * 0.4 + 1e-6)) * o.span * 0.4; o.at.x = o.p.x + o.v.x * k; o.at.z = o.p.z + o.v.z * k; } else { o.at.x = o.p.x; o.at.z = o.p.z; }
    const r = Math.min(3, Math.round((o.size * 0.35) / CELL)), x = Math.floor(o.at.x / CELL), z = Math.floor(o.at.z / CELL), l = Math.round(o.base / 3), mid = this.top(o.at.x, o.at.z, o.base); let high = mid;
    for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) { const t = this.tops.get(key(x + a, z + b, l)); if (t !== undefined && t > high && t < o.base + 3) high = t; }
    const under = Math.max(mid, high - 0.3), tilt = 0.06 + Math.min(0.35, (high - o.base) * 0.4), n = norm(v3(o.n.x + (Math.random() - 0.5) * tilt * 2, o.n.y, o.n.z + (Math.random() - 0.5) * tilt * 2));
    const f = turn(o.q, o.flat), s = dot(f, n) < 0 ? -1 : 1; unit(mulInto(o.to, between(v3(f.x * s, f.y * s, f.z * s), n), o.q));
    o.at.y = Math.max(o.base, Math.min(under, o.p.y + 0.25)) + o.half * 0.85; const top = o.at.y + o.half * 0.8;
    for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) { const k = key(x + a, z + b, l), t = this.tops.get(k); if (t !== undefined) this.tops.delete(k); this.tops.set(k, Math.max(top, t ?? -1e9)); }
    while (this.tops.size > 16000) this.tops.delete(this.tops.keys().next().value!); // forgets the places nothing has landed on for longest
  }
  /** Looks for what the piece will strike before its next turn, along the bent path it will really take. */
  private ahead(o: LoosePiece<T>, dt: number, gravity: number) {
    o.seen = true; const T = dt * (this.look + 2), gy = o.v.y - gravity * T * 0.5, s = Math.hypot(o.v.x, gy, o.v.z); if (s < 0.01) return; const d = v3(o.v.x / s, gy / s, o.v.z / s), mask = o.past ? this.mask : this.mask | this.movers;
    const h = this.world.ray(o.p, d, s * T + o.half + o.size * 0.45 + 0.05, mask); if (!h) return;
    if (h.t <= 0.02) { // it is inside something
      if (!this.holds(h.owner)) { o.past = true; return; } if (!this.expels(h.owner) && o.age < 0.5) return;
      const u = this.world.ray(v3(o.p.x, o.p.y + 2.6, o.p.z), DOWN, 2.6, this.mask), y = u && u.t > 0.02 ? o.p.y + 2.6 - u.t : o.p.y; o.p.y = Math.max(o.p.y, y); set(o.at, o.p.x, y, o.p.z); set(o.n, 0, 1, 0); o.base = y; o.due = 0; o.owner = h.owner; o.hits = 9; return;
    }
    set(o.at, o.p.x + d.x * h.t, o.p.y + d.y * h.t, o.p.z + d.z * h.t); set(o.n, h.n.x, h.n.y, h.n.z); o.owner = h.owner; o.base = o.at.y; let near = this.reach(o, o.n) / Math.max(0.35, -dot(d, o.n));
    if (o.n.y > FLAT && this.holds(h.owner)) { const t = this.top(o.at.x, o.at.z, o.at.y); near += (t - o.at.y) / Math.max(0.35, -d.y); o.at.y = t; } // pieces that lie there already are as solid as the street
    o.due = Math.max(0, h.t - near) / s;
  }

  step(dt: number, gravity: number) {
    const P = this.pieces; this.tick++;
    for (let i = P.length - 1; i >= 0; i--) {
      const o = P[i]; o.age += dt;
      if (o.rest >= 0) { // falling over onto its flat side, faster and faster, as gravity would have it
        o.rest += dt / o.span; const c = Math.min(1, o.rest), k = c * c, a = o.from, b = o.to, s = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w < 0 ? -1 : 1, e = c * (2 - c);
        o.q.x = a.x + (b.x * s - a.x) * k; o.q.y = a.y + (b.y * s - a.y) * k; o.q.z = a.z + (b.z * s - a.z) * k; o.q.w = a.w + (b.w * s - a.w) * k; unit(o.q);
        set(o.p, o.start.x + (o.at.x - o.start.x) * e, o.start.y + (o.at.y - o.start.y) * k, o.start.z + (o.at.z - o.start.z) * e);
        if (c >= 1) { o.on = o.owner; P[i] = P[P.length - 1]; P.pop(); this.onRest(o); } continue;
      }
      o.v.y -= gravity * dt; o.p.x += o.v.x * dt; o.p.y += o.v.y * dt; o.p.z += o.v.z * dt;
      const hx = (o.w.x * dt) / 2, hy = (o.w.y * dt) / 2, hz = (o.w.z * dt) / 2; mulInto(o.q, { x: hx, y: hy, z: hz, w: 1 }, o.q); unit(o.q);
      if (o.p.y < this.floor) { P[i] = P[P.length - 1]; P.pop(); this.onLost(o); continue; }
      o.due -= dt; if (o.due === Infinity && (!o.seen || (this.tick + o.id) % this.look === 0)) this.ahead(o, dt, gravity);
      if (o.due > 0) continue;
      const vn = dot(o.v, o.n), firm = this.holds(o.owner); o.due = Infinity; o.hits++; if (vn < -1) this.onHit(o, o.owner, -vn);
      const gap = this.reach(o, o.n) - ((o.p.x - o.at.x) * o.n.x + (o.p.y - o.at.y) * o.n.y + (o.p.z - o.at.z) * o.n.z); if (gap > 0) { const m = Math.min(0.6, gap); o.p.x += o.n.x * m; o.p.y += o.n.y * m; o.p.z += o.n.z * m; }
      if (firm && o.n.y > FLAT && (o.hits > 2 || -vn < 2.6 || o.age > 9)) {
        const f = turn(o.q, o.flat), lean = Math.acos(Math.min(1, Math.abs(dot(f, o.n)))); o.span = Math.max(0.1, Math.min(0.75, 0.95 * Math.sqrt((2 * lean * Math.max(0.25, o.size)) / gravity))); // a tile claps down, a slab takes its time
        set(o.start, o.p.x, o.p.y, o.p.z); Object.assign(o.from, o.q); this.lie(o, this.expels(o.owner)); o.rest = 0; continue;
      }
      if (vn < 0) { const b = this.bounce, k = this.slide; set(o.v, (o.v.x - o.n.x * vn) * k - o.n.x * vn * b, (o.v.y - o.n.y * vn) * k - o.n.y * vn * b, (o.v.z - o.n.z * vn) * k - o.n.z * vn * b); set(o.w, o.v.z / Math.max(0.3, o.size) + o.w.x * 0.3, o.w.y * 0.5, -o.v.x / Math.max(0.3, o.size) + o.w.z * 0.3); }
      if (!firm) { if (o.n.y > FLAT) { const a = (o.id * 2.4) % 6.283; o.v.x += Math.cos(a) * 1.5; o.v.z += Math.sin(a) * 1.5; } if (o.hits > 6) o.past = true; } // it slides off
    }
  }
}
const DOWN = v3(0, -1, 0), CELL = 0.6, FLAT = 0.45, key = (x: number, z: number, l: number) => ((x + 60000) * 120000 + (z + 60000)) * 64 + ((l + 32) & 63);
