import { ROUND } from './Horizon';
import {
  BufferAttribute, BufferGeometry, DataTexture, DynamicDrawUsage, FloatType, Mesh, NearestFilter, Quaternion, RGBAFormat, Sphere, Vector3,
} from 'three';
import { L, type Surfaces } from './TextureLab';
import { bodyDepthMaterial, cityMaterial } from './CityMaterial';
import type { RGB } from './GeoWriter';

export interface Range { start: number; count: number }

/** First-fit allocator over a fixed vertex range with coalescing frees. */
export class RangeAllocator {
  private free: Range[];
  used = 0;
  constructor(readonly capacity: number) { this.free = [{ start: 0, count: capacity }]; }
  alloc(count: number): number {
    for (let i = 0; i < this.free.length; i++) {
      const f = this.free[i];
      if (f.count < count) continue;
      const s = f.start;
      f.start += count; f.count -= count;
      if (!f.count) this.free.splice(i, 1);
      this.used += count;
      return s;
    }
    return -1;
  }
  release(start: number, count: number) {
    if (count <= 0) return;
    this.used -= count;
    let i = 0;
    while (i < this.free.length && this.free[i].start < start) i++;
    this.free.splice(i, 0, { start, count });
    const nx = this.free[i + 1];
    if (nx && start + count === nx.start) { this.free[i].count += nx.count; this.free.splice(i + 1, 1); }
    const pv = this.free[i - 1];
    if (pv && pv.start + pv.count === start) { pv.count += this.free[i].count; this.free.splice(i, 1); }
  }
  /** Whether one unbroken stretch of this length is free. */
  fits(count: number) { return this.free.some((f) => f.count >= count); }
  /** One past the highest used element. */
  get high() {
    const l = this.free[this.free.length - 1];
    return l && l.start + l.count === this.capacity ? l.start : this.capacity;
  }
}

export const MAX_BODIES = 2048;

interface Lot { r: Range; /** Middle and size of a piece that lies still. */ x: number; y: number; z: number; rad: number; /** Slot of the body it moves with. */ body: number }
/** What the lists are made for: eye, gaze, half the width of the view, and the sun's view: its matrix and half its width. */
interface Sight { x: number; y: number; z: number; gx: number; gy: number; gz: number; half: number; sun: number[]; reach: number; turn: number; move: number }
/** Triangles looked at in one frame. */
const STEP = 14000;
/** One list, and the one that will take its place. */
class Order {
  n = 0; /** Where new pieces begin. */ tail = 0; at: Sight | null = null; private bufs: BufferAttribute[]; private cur = 0; private m = 0; private job: Iterator<Lot> | null = null; private want: Sight | null = null; private sent = 0; /** Pieces written since the next list was begun. */ private during = new Set<{ r: Range }>();
  constructor(size: number, private look: (l: Lot, s: Sight, I: Uint32Array, n: number) => number, private dead: Uint8Array, private lots: Map<number, Lot>, /** What does not fit is left out, and what is new waits for the next list. */ private loose = false) { this.bufs = [0, 1].map(() => { const a = new BufferAttribute(new Uint32Array(size), 1); a.setUsage(DynamicDrawUsage); return a; }); }
  get index() { return this.bufs[this.cur]; }
  private whole(r: Range, I: Uint32Array, n: number) { for (let i = r.start, e = i + r.count; i < e; i += 3) if (!this.dead[i / 3]) { I[n++] = i; I[n++] = i + 1; I[n++] = i + 2; } return n; }
  private send(a: BufferAttribute, from: number, to: number) { if (to > from) { a.addUpdateRange(from, to - from); a.needsUpdate = true; } }
  add(l: { r: Range }) { if (this.loose) return; if (this.job) this.during.add(l); if (this.n + l.r.count > this.index.array.length) { if (!this.job && this.at) this.begin(this.at); this.during.add(l); this.work(1e9); return; } const from = this.n; this.n = this.whole(l.r, this.index.array as Uint32Array, from); this.send(this.index, from, this.n); }
  get busy() { return !!this.job; }
  begin(s: Sight) { this.want = s; this.job = this.lots.values(); this.m = this.sent = 0; this.during.clear(); this.bufs[this.cur ^ 1].clearUpdateRanges(); }
  /** Goes on with the next list, and changes over when it is done. */
  work(room: number) {
    if (!this.job) return; const a = this.bufs[this.cur ^ 1], I = a.array as Uint32Array, s = this.want!; let done = false;
    while (room > 0) { const q = this.job.next(); if (q.done) { done = true; break; } const l = q.value, m = this.m; if (this.during.has(l) || m + l.r.count > I.length) continue; this.m = this.look(l, s, I, m); room -= this.m === m ? 12 : l.r.count / 3; }
    if (done) { this.tail = this.m; for (const l of this.during) if (this.m + l.r.count <= I.length) this.m = this.whole(l.r, I, this.m); this.during.clear(); this.n = this.m; this.at = s; this.job = null; this.cur ^= 1; }
    this.send(a, this.sent, this.m); this.sent = this.m;
  }
}

/**
 * Every fractured wall, loose shard, rubble chunk and falling building section in the city.
 * All of it is one geometry and one draw call; body slot 0 is the static world.
 *
 * Only what can be seen is drawn. The chip gets two lists of triangles, one for the view and one for the shadow. Each is made again when
 * the view has turned, or the player has moved, a little. That is spread over a few frames, in a second buffer, while the old list,
 * which is somewhat wider than the view, still serves. What is written in between goes to the end of both.
 */
export class ShardMesh {
  private lots = new Map<number, Lot>(); private fresh = new Set<Lot>(); private dead: Uint8Array; private view: Order; private cast: Order; private around: Order; private stale = 0; private since = 0;
  /** How many triangles the view and the shadow got last, for tests. */ get drawn() { return [this.view.n / 3, this.cast.n / 3]; }
  readonly mesh: Mesh;
  readonly alloc: RangeAllocator;
  private pos: Float32Array; private nor: Int8Array; private uv: Float32Array; private tint: Uint8Array; private data: Uint8Array;
  private attrs: BufferAttribute[];
  private bodyData = new Float32Array(MAX_BODIES * 8);
  private bodyTex: DataTexture;
  private freeSlots: number[] = [];
  private dirty: Range[] = [];
  private w = 0; private end = 0;

  constructor(cityTex: Surfaces, capacity: number) {
    this.alloc = new RangeAllocator(capacity);
    this.pos = new Float32Array(capacity * 3); this.nor = new Int8Array(capacity * 4); this.uv = new Float32Array(capacity * 2);
    this.tint = new Uint8Array(capacity * 4); this.data = new Uint8Array(capacity * 4);
    const g = new BufferGeometry();
    this.attrs = [new BufferAttribute(this.pos, 3), new BufferAttribute(this.nor, 4, true), new BufferAttribute(this.uv, 2), new BufferAttribute(this.tint, 4, true), new BufferAttribute(this.data, 4)];
    ['position', 'normal', 'aUv', 'aTint', 'aData'].forEach((n, i) => g.setAttribute(n, this.attrs[i]));
    this.dead = new Uint8Array(Math.ceil(capacity / 3)); const size = Math.ceil(capacity * 1.15); this.view = new Order(size, this.seen, this.dead, this.lots); this.cast = new Order(size, this.dark, this.dead, this.lots); this.around = new Order(Math.ceil(capacity * 0.15), this.round, this.dead, this.lots, true); g.setIndex(this.view.index);
    g.boundingSphere = new Sphere(new Vector3(), 1e5);
    g.setDrawRange(0, 0);
    this.bodyTex = new DataTexture(this.bodyData, MAX_BODIES * 2, 1, RGBAFormat, FloatType);
    this.bodyTex.minFilter = this.bodyTex.magFilter = NearestFilter;
    for (let i = 0; i < MAX_BODIES; i++) { this.bodyData[i * 8 + 7] = 1; if (i) this.freeSlots.push(i); }
    this.bodyTex.needsUpdate = true;
    this.mesh = new Mesh(g, cityMaterial(cityTex, this.bodyTex));
    this.mesh.customDepthMaterial = bodyDepthMaterial(this.bodyTex);
    this.mesh.frustumCulled = false; this.mesh.castShadow = this.mesh.receiveShadow = true;
    const use = (o: Order) => { g.index = o.index; g.setDrawRange(0, o.n); };
    // The picture that glass reflects looks round about, and is small: it gets a list of its own, of what is large enough to show up in it
    this.mesh.onBeforeRender = (_r, _s, cam) => { use(cam.name === ROUND ? this.around : this.view); }; this.mesh.onBeforeShadow = () => use(this.cast);
  }

  get load() { return this.alloc.used / this.alloc.capacity; }
  takeSlot() { return this.freeSlots.pop() ?? -1; }
  freeSlot(s: number) { if (s > 0) this.freeSlots.push(s); }
  setBody(s: number, p: { x: number; y: number; z: number }, q: { x: number; y: number; z: number; w: number }) {
    const d = this.bodyData, i = s * 8;
    d[i] = p.x; d[i + 1] = p.y; d[i + 2] = p.z; d[i + 4] = q.x; d[i + 5] = q.y; d[i + 6] = q.z; d[i + 7] = q.w;
    this.bodyTex.needsUpdate = true;
  }

  /** Opens a range for writing. Returns null when the pool is exhausted. */
  begin(count: number): Range | null {
    const s = this.alloc.alloc(count);
    if (s < 0) return null;
    this.w = s; this.end = s + count; this.cut = false;
    return this.lot(s, count);
  }
  private lot(start: number, count: number): Range { const r = { start, count }, l = { r, x: 0, y: 0, z: 0, rad: 0, body: 0 }; this.dead.fill(0, start / 3, (start + count) / 3); this.dirty.push({ start, count }); this.lots.set(start, l); this.fresh.add(l); return r; }
  /** Opens part of a range again, to write the same number of vertices anew. */
  reopen(start: number, count: number) { this.w = start; this.end = start + count; this.cut = false; if (start < 0) return; for (let i = start / 3, e = (start + count) / 3; i < e; i++) if (this.dead[i]) { this.dead.fill(0, start / 3, e); this.again.push({ start, count }); break; } this.dirty.push({ start, count }); }
  /** Opens part of a new range for a piece of which only the first so many vertices are wanted. */
  part(start: number, count: number) { this.w = start; this.end = start + count; this.cut = true; }
  private cut = false; private again: Range[] = [];
  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, layer: number, c: RGB, rnd: number, body: number, glass = 0) {
    const i = this.w++; if (i < 0) return; // a piece that is not in the store now
    if (i >= this.end) { if (this.cut) return; throw new Error('ShardMesh range overflow'); }
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.nor[i * 4] = nx * 127; this.nor[i * 4 + 1] = ny * 127; this.nor[i * 4 + 2] = nz * 127;
    this.uv[i * 2] = u; this.uv[i * 2 + 1] = v;
    this.tint[i * 4] = Math.min(255, c[0] * 127); this.tint[i * 4 + 1] = Math.min(255, c[1] * 127); this.tint[i * 4 + 2] = Math.min(255, c[2] * 127); this.tint[i * 4 + 3] = glass * 255;
    this.data[i * 4] = layer; this.data[i * 4 + 1] = rnd * 255; this.data[i * 4 + 2] = body & 255; this.data[i * 4 + 3] = body >> 8;
  }
  /** Two triangles, origin o with edges a and b, normal n. */
  quad(o: Vector3, a: Vector3, b: Vector3, n: Vector3, uv: [number, number, number, number], layer: number, c: RGB, rnd: number, body: number, glass = 0) {
    const P = (s: number, t: number) => this.vert(o.x + a.x * s + b.x * t, o.y + a.y * s + b.y * t, o.z + a.z * s + b.z * t, n.x, n.y, n.z, uv[0] + (uv[2] - uv[0]) * s, uv[1] + (uv[3] - uv[1]) * t, layer, c, rnd, body, glass);
    P(0, 0); P(1, 0); P(1, 1); P(0, 0); P(1, 1); P(0, 1);
  }

  /** Collapses triangles without giving the memory back (used for parts of a range). */
  blank(start: number, count: number) {
    if (start < 0) return; this.dead.fill(1, Math.ceil(start / 3), Math.floor((start + count) / 3)); this.stale += count;
    this.pos.fill(0, start * 3, (start + count) * 3);
    this.dirty.push({ start, count });
  }
  free(r: Range | null | undefined) {
    if (!r || !r.count) return;
    this.blank(r.start, r.count); const l = this.lots.get(r.start); if (l) { this.lots.delete(r.start); this.fresh.delete(l); }
    this.alloc.release(r.start, r.count);
    r.count = 0;
  }

  private tv = new Vector3();
  /** Copies vertices into another range as a rigid body part: position becomes local to origin. */
  copyLocal(src: number, count: number, origin: Vector3, body: number): Range | null {
    const s = this.alloc.alloc(count);
    if (s < 0) return null;
    this.pos.copyWithin(s * 3, src * 3, (src + count) * 3);
    this.nor.copyWithin(s * 4, src * 4, (src + count) * 4);
    this.uv.copyWithin(s * 2, src * 2, (src + count) * 2);
    this.tint.copyWithin(s * 4, src * 4, (src + count) * 4);
    this.data.copyWithin(s * 4, src * 4, (src + count) * 4);
    for (let i = s; i < s + count; i++) {
      this.pos[i * 3] -= origin.x; this.pos[i * 3 + 1] -= origin.y; this.pos[i * 3 + 2] -= origin.z;
      this.data[i * 4 + 2] = body & 255; this.data[i * 4 + 3] = (this.data[i * 4 + 3] & 248) | (body >> 8);
    }
    return this.lot(s, count);
  }
  /** Cracks and soot on pieces already written. */
  wound(r: Range, w: number) { for (let i = r.start; i < r.start + r.count; i++) this.data[i * 4 + 3] = (this.data[i * 4 + 3] & 7) | (w << 3); this.dirty.push({ start: r.start, count: r.count }); }
  /** Freezes a rigid body's vertices into the static world. */
  bake(r: Range, p: { x: number; y: number; z: number }, q: Quaternion) {
    const v = this.tv;
    for (let i = r.start; i < r.start + r.count; i++) {
      v.set(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]).applyQuaternion(q);
      this.pos[i * 3] = v.x + p.x; this.pos[i * 3 + 1] = v.y + p.y; this.pos[i * 3 + 2] = v.z + p.z;
      v.set(this.nor[i * 4], this.nor[i * 4 + 1], this.nor[i * 4 + 2]).applyQuaternion(q);
      this.nor[i * 4] = v.x; this.nor[i * 4 + 1] = v.y; this.nor[i * 4 + 2] = v.z;
      this.data[i * 4 + 2] = 0; this.data[i * 4 + 3] &= 248;
    }
    const l = this.lots.get(r.start); if (l) { l.body = 0; this.measure(l); }
    this.dirty.push({ start: r.start, count: r.count });
  }
  /** Turns a frozen piece back into one that moves, around the given point. */
  loosen(r: Range, slot: number, p: { x: number; y: number; z: number }) {
    for (let i = r.start; i < r.start + r.count; i++) { this.pos[i * 3] -= p.x; this.pos[i * 3 + 1] -= p.y; this.pos[i * 3 + 2] -= p.z; this.data[i * 4 + 2] = slot & 255; this.data[i * 4 + 3] = (this.data[i * 4 + 3] & 248) | (slot >> 8); }
    this.dirty.push({ start: r.start, count: r.count }); const l = this.lots.get(r.start); if (l) { l.body = slot; this.fresh.add(l); }
  }
  get slotsLeft() { return this.freeSlots.length; }

  /** Where a piece that lies still is, and how large. */
  private measure(l: Lot) {
    let a = 1e9, b = 1e9, c = 1e9, d = -1e9, e = -1e9, f = -1e9; const P = this.pos; for (let i = l.r.start, n = i + l.r.count; i < n; i++) { if (this.dead[(i / 3) | 0]) continue; const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2]; if (x < a) a = x; if (x > d) d = x; if (y < b) b = y; if (y > e) e = y; if (z < c) c = z; if (z > f) f = z; }
    if (a > d) a = b = c = d = e = f = 0; l.x = (a + d) / 2; l.y = (b + e) / 2; l.z = (c + f) / 2; l.rad = Math.max(0, Math.hypot(d - a, e - b, f - c) / 2);
  }
  /** Writes down the triangles of a piece that the eye can see. Pieces are closed, so their far side never shows; bare steel and the shafts inside a building are not. */
  private seen = (l: Lot, s: Sight, I: Uint32Array, n: number) => {
    const all = s.half + s.turn >= Math.PI || !!l.body, { pos: P, nor: N, dead: D, data: W } = this; // what moves is always drawn: who knows where it is next
    const dx = l.x - s.x, dy = l.y - s.y, dz = l.z - s.z, d = Math.hypot(dx, dy, dz), R = l.rad + s.move;
    // Seen directly, or upside down in a wet street. A speck less than a pixel across is not worth a place
    if (!all && d >= R + 2) { if (l.rad < 0.0008 * d) return n; const q = R / d, c = (Math.cos(s.half + s.turn) * Math.sqrt(1 - q * q) - Math.sin(s.half + s.turn) * q) * d, g = dx * s.gx + dz * s.gz; if (g + dy * s.gy < c && g - dy * s.gy < c) return n; }
    const far = s.move * 127 + d * 6;
    for (let i = l.r.start, end = i + l.r.count; i < end; i += 3) {
      if (D[i / 3]) continue; if (!all) { const k = i * 3, m = i * 4, y = N[m + 1], f = N[m] * (P[k] - s.x) + N[m + 2] * (P[k + 2] - s.z); if (f + y * (P[k + 1] - s.y) > far && f + y * (P[k + 1] + s.y) > far && W[m] !== L.METAL && W[m] !== L.PLASTER) continue; }
      I[n++] = i; I[n++] = i + 1; I[n++] = i + 2;
    }
    return n;
  };
  /** For reflections: large pieces, all round. A dot of that picture is most of a degree wide. */
  private round = (l: Lot, s: Sight, I: Uint32Array, n: number) => {
    if (l.body || l.rad < 0.02 * Math.hypot(l.x - s.x, l.y - s.y, l.z - s.z)) return n; const { pos: P, nor: N, dead: D } = this;
    for (let i = l.r.start, end = i + l.r.count; i < end; i += 3) { const k = i * 3, m = i * 4; if (D[i / 3] || N[m] * (P[k] - s.x) + N[m + 1] * (P[k + 1] - s.y) + N[m + 2] * (P[k + 2] - s.z) > 1500) continue; I[n++] = i; I[n++] = i + 1; I[n++] = i + 2; }
    return n;
  };
  /** The same for the sun: the side of a piece towards it throws the whole shadow. */
  private dark = (l: Lot, s: Sight, I: Uint32Array, n: number) => {
    const e = s.sun, { nor: N, dead: D, data: W } = this, all = !!l.body, R = l.rad + s.move + 1, lx = e[2], ly = e[6], lz = e[10]; if (!all && (Math.abs(e[0] * l.x + e[4] * l.y + e[8] * l.z + e[12]) > s.reach + R || Math.abs(e[1] * l.x + e[5] * l.y + e[9] * l.z + e[13]) > s.reach + R)) return n;
    if (!all && l.rad < 0.02 * (Math.hypot(l.x - s.x, l.y - s.y, l.z - s.z) - 4)) return n; // the shadow of a brick thirty metres off is smaller than a dot of the shadow picture is at a slant
    for (let i = l.r.start, end = i + l.r.count; i < end; i += 3) { const m = i * 4; if (D[i / 3] || (!all && N[m] * lx + N[m + 1] * ly + N[m + 2] * lz < -12 && W[m] !== L.METAL && W[m] !== L.PLASTER)) continue; I[n++] = i; I[n++] = i + 1; I[n++] = i + 2; }
    return n;
  };
  private last = [0, 0, 0, 0, 0, 1]; private pace = 0; private spin = 0;
  /** Called before every picture with where the eyes are, and with the sun's view. */
  face(eye: { x: number; y: number; z: number }, gaze: { x: number; y: number; z: number }, half: number, sun: number[], reach: number) {
    // How far the player may go and the head may turn before a list no longer covers them: little while they are calm, more in a flight. A new list is begun well before
    const q = this.last, step = Math.hypot(eye.x - q[0], eye.y - q[1], eye.z - q[2]), bend = Math.acos(Math.min(1, gaze.x * q[3] + gaze.y * q[4] + gaze.z * q[5])); this.pace = Math.max(Math.min(step, 1), this.pace * 0.97); this.spin = Math.max(Math.min(bend, 0.1), this.spin * 0.97); this.last = [eye.x, eye.y, eye.z, gaze.x, gaze.y, gaze.z];
    const { view, cast } = this, now: Sight = { x: eye.x, y: eye.y, z: eye.z, gx: gaze.x, gy: gaze.y, gz: gaze.z, half, sun: sun.slice(), reach, turn: Math.min(0.4, 0.1 + this.spin * 12), move: Math.min(9, 1.2 + this.pace * 20) };
    /** How much of its room the list has used up: 1 is all of it. */
    const gone = (s: Sight) => Math.max(Math.hypot(eye.x - s.x, eye.y - s.y, eye.z - s.z) / s.move, s.half + s.turn >= Math.PI ? 0 : (Math.acos(Math.min(1, gaze.x * s.gx + gaze.y * s.gy + gaze.z * s.gz)) + half - s.half) / s.turn);
    const lit = (s: Sight) => Math.max(Math.abs(sun[12] - s.sun[12]) / s.move, Math.abs(sun[13] - s.sun[13]) / s.move, (Math.abs(sun[0] - s.sun[0]) + Math.abs(sun[5] - s.sun[5])) * 40, reach > s.reach ? 2 : 0);
    const waste = ++this.since > 15 && (this.stale > 3000 || view.n - view.tail > 3000); if (waste) this.stale = this.since = 0;
    const went = (s: Sight) => Math.min(0.9, Math.hypot(eye.x - s.x, eye.y - s.y, eye.z - s.z) / 20);
    for (const [o, used] of [[view, gone], [cast, lit], [this.around, went]] as const) { const u = o.at ? used(o.at) : 2; if (!o.busy && (waste || u > 0.35)) o.begin(now); if (u > 0.95 && o.busy) { o.work(1e9); if (used(o.at!) > 0.95) { o.begin(now); o.work(1e9); } } else o.work(STEP); }
  }

  /** Merges this frame's writes into a few GPU uploads. */
  flush() {
    for (const l of this.fresh) { const k = l.r.start * 4; l.body = this.data[k + 2] | ((this.data[k + 3] & 7) << 8); if (!l.body) this.measure(l); this.view.add(l); this.cast.add(l); } // the vertices say what they move with
    for (const r of this.again) { this.view.add({ r }); this.cast.add({ r }); } this.fresh.clear(); this.again.length = 0;
    if (!this.dirty.length) return;
    this.dirty.sort((a, b) => a.start - b.start);
    const out: Range[] = [];
    for (const d of this.dirty) {
      const l = out[out.length - 1];
      if (l && d.start <= l.start + l.count + 2048) l.count = Math.max(l.count, d.start + d.count - l.start);
      else out.push({ start: d.start, count: d.count });
    }
    for (const a of this.attrs) {
      for (const r of out) a.addUpdateRange(r.start * a.itemSize, r.count * a.itemSize);
      a.needsUpdate = true;
    }
    this.dirty.length = 0;
  }
}
