import { BufferAttribute, BufferGeometry, Sphere, Vector3, type Camera, type Mesh } from 'three';
import { inView } from './Sight';
import { ROUND, around, horizon } from './Horizon';

export type RGB = [number, number, number];
/** How far away small parts are drawn, in metres. The shader has let them sink into the wall by then. */
export const FINE = 66;
/** Marks a quad that gives light in its own colour: signs, lamps, warning lights. */
export const LIT = 128;
export interface QuadArrays { quads: number; /** Quads that are drawn at any distance; the rest are small parts for close by. */ coarse: number; parts: Float32Array; pos: Float32Array; nor: Int8Array; uv: Float32Array; tint: Uint8Array; data: Uint8Array; ball: number[] }

/** Growable quad soup in the city vertex format. Quads can later be hidden one by one when they are destroyed. */
export class QuadMesh {
  /** Written straight in the format the chip reads, in arrays that double when full: a city sector has thirty thousand quads. */
  pos = new Float32Array(0); private nor = new Int8Array(0); private uv = new Float32Array(0); private tint = new Uint8Array(0); private data = new Uint8Array(0);
  private more(n: number) {
    const cap = Math.max(n, this.data.length / 8, 64), w = <T extends Float32Array | Int8Array | Uint8Array>(a: T, k: number) => { const b = new (a.constructor as new (n: number) => T)(cap * k); b.set(a as never); return b; };
    this.pos = w(this.pos, 12); this.nor = w(this.nor, 16); this.uv = w(this.uv, 8); this.tint = w(this.tint, 16); this.data = w(this.data, 16);
  }
  private vert(i: number, x: number, y: number, z: number, n: Vector3, u: number, v: number, c: RGB, b: number, a: number, layer: number, rnd: number, sink: number) {
    const p = i * 3, q = i * 4; this.pos[p] = x; this.pos[p + 1] = y; this.pos[p + 2] = z; this.nor[q] = Math.round(n.x * 127); this.nor[q + 1] = Math.round(n.y * 127); this.nor[q + 2] = Math.round(n.z * 127); this.uv[i * 2] = u; this.uv[i * 2 + 1] = v;
    this.tint[q] = Math.min(255, c[0] * b * 127); this.tint[q + 1] = Math.min(255, c[1] * b * 127); this.tint[q + 2] = Math.min(255, c[2] * b * 127); this.tint[q + 3] = a; this.data[q] = layer; this.data[q + 1] = rnd * 255; this.data[q + 2] = sink;
  }
  quads = 0; coarse = 0;
  /** Stamped on every new quad: which way and how far it stands out from its wall, so that it can sink in with distance. */
  sink = 0; private small: QuadMesh | null = null;
  /** Small parts that are only drawn close by and from the side they face. Their quads go behind all others. */
  get fine() { return (this.small ??= new QuadMesh()); }
  /** Eight numbers for each group of small parts: first quad, count, centre, facing x and z (none: seen from all round), reach. */
  parts: number[] | Float32Array = [];
  /** Closes a group that began at quad q0 and returns its number. */
  part(q0: number, x: number, y: number, z: number, nx: number, nz: number, reach = FINE) { const l = this.parts as number[]; l.push(q0, this.quads - q0, x, y, z, nx, nz, reach); return l.length / 8 - 1; }
  /** Takes groups of small parts away for good. */
  drop(from: number, n = 1) { for (let i = from; i < from + n; i++) this.parts[i * 8 + 1] = 0; this.stale = true; }
  private ball: number[] = []; private stale = true; private room = 0; private shown = 0; private x = 1e9; private y = 0; private z = 0;
  /** Small parts are left out of shadows and reflections. So is, each time, everything that lies outside the picture. */
  attach(m: Mesh, mirrored: () => boolean) {
    const g = this.geo, set = (from: number, quads: number) => g.setDrawRange(from, quads * 6), b = this.ball, in_ = (cam: Camera) => inView(cam, b[4] - 1, 2 * b[1] - b[8] - 1, b[5] - 1, b[6] + 1, b[8] + 1, b[7] + 1);
    m.onBeforeRender = (_r, _s, cam) => { const e = cam.matrixWorld.elements; const m = mirrored(); if (!in_(cam) || ((!m || cam.name === ROUND) && !(m ? around : horizon).box(b[4], b[5], b[6], b[7], b[8]))) g.setDrawRange(1e9, 0); else if (this.faced >= 0 && Math.hypot(e[12] - this.x, e[13] - this.y, e[14] - this.z) < this.slack) set(this.base, this.faced + (m ? 0 : this.shown)); else if (m) set(0, this.coarse); else set(0, this.coarse + this.shown); };
    m.onBeforeShadow = (_r, _o, _c, cam) => { if (!in_(cam)) g.setDrawRange(1e9, 0); else if (this.sunny >= 0) set(this.base + (this.coarse + this.room) * 6, this.sunny); else set(0, this.coarse); }; return m;
  }
  /** Where the sun is, for all of them. */
  static sun = new Vector3(0, 1, 0);
  /** Walls of a house nobody has broken into: 1 for each quad whose back can never be seen. */
  private closed: Uint8Array | null = null;
  /** Behind all quads and the small parts lies a second list, with only the walls that face the eye, and a third with those that face the sun. They hold while the eye is less than `slack` from where they were made. */
  private faced = -1; private sunny = -1; private slack = 0; private lit = new Vector3(); private spots = [new Int32Array(0), new Int32Array(0)];
  private get base() { return (this.coarse + (this.whole ? this.room : 0)) * 6; }
  /** Says whether a run of walls belongs to a house that is closed all round. Broken ones are drawn from both sides: one looks into them. */
  seal(q: number, n: number, on: boolean) { if (on) this.closed ??= new Uint8Array(this.coarse); if (!this.closed || n <= 0) return; this.closed.fill(on ? 1 : 0, q, q + n); this.stale = true; if (!on) this.faced = this.sunny = -1; }
  /** Picks the small parts and the walls for an eye at this place. True if that took work. */
  lod(x: number, y: number, z: number) {
    const b = this.ball, away = Math.hypot(Math.max(0, b[4] - x, x - b[6]), Math.max(0, y - b[8]), Math.max(0, b[5] - z, z - b[7])), near = away <= 125 && this.room > 0; if (!near) { this.shown = 0; if (away > 165 && this.whole) this.load(false); if (!this.closed) { this.x = 1e9; return false; } }
    if (near && !this.whole) this.load(true); const sun = QuadMesh.sun, turned = this.sunny >= 0 && this.lit.dot(sun) < 0.9996, step = away <= 125 ? 2.5 : away * 0.2;
    if (!this.stale && !turned && Math.hypot(x - this.x, y - this.y, z - this.z) < step) return false; this.stale = false; this.x = x; this.y = y; this.z = z; const P = this.parts, I = this.index; let i = this.coarse * 6, n = 0;
    if (near) for (let k = 0; k < P.length; k += 8) { const c = P[k + 1]; if (!c) continue; const dx = x - P[k + 2], dy = y - P[k + 3], dz = z - P[k + 4]; if (dx * dx + dy * dy + dz * dz > P[k + 7] * P[k + 7] || dx * P[k + 5] + dz * P[k + 6] < -3 || n + c > this.room) continue; n += c; for (let v = (this.coarse + P[k]) * 4, e = v + c * 4; v < e; v += 4) { I[i++] = v; I[i++] = v + 1; I[i++] = v + 2; I[i++] = v; I[i++] = v + 2; I[i++] = v + 3; } }
    this.shown = n; const a = this.geo.index!; if (n) { a.addUpdateRange(this.coarse * 6, n * 6); a.needsUpdate = true; } if (!this.closed) return true;
    this.slack = away <= 125 ? 4 : away * 0.25; const at = this.base, [A, S] = this.spots; i = this.turn(at, A, x, y, z, 1, -this.slack - 1); this.faced = (i - at) / 6; I.copyWithin(i, this.coarse * 6, (this.coarse + n) * 6); a.addUpdateRange(at, (this.faced + n) * 6); a.needsUpdate = true;
    // Shadows reach fifty metres. What a closed house throws is thrown by the walls in the light, and the road lies under everything
    if (this.whole && away < 60) { this.lit.copy(sun); const o = at + (this.coarse + this.room) * 6, e = this.turn(o, S, sun.x, sun.y, sun.z, 0, -0.03); this.sunny = (e - o) / 6; a.addUpdateRange(o, e - o); } else this.sunny = -1; return true;
  }
  /** Lists the walls that face a point, or a direction if k is 0. What lies flat always counts: the small boxes on a house have no floor, and from the street one sees the back of their lid. */
  private turn(i: number, spots: Int32Array, x: number, y: number, z: number, k: number, least: number) {
    const { pos: P, nor: N } = this.all, C = this.closed!, I = this.index; for (let q = 0, n = this.coarse; q < n; q++) {
      const s = q * 6, o = q * 12, m = q * 16; spots[q] = -1; if (I[s] === I[s + 1]) continue; if (C[q] && Math.abs(N[m + 1]) < 12) { if ((N[m] * (x - P[o] * k) + N[m + 1] * (y - P[o + 1] * k) + N[m + 2] * (z - P[o + 2] * k)) / 127 < least) continue; } else if (!k && N[m + 1] > 120 && P[o + 1] < 0.03 && P[o + 1] > -0.5) continue;
      spots[q] = i; for (let j = 0; j < 6; j++) I[i++] = I[s + j];
    } return i;
  }
  geo!: BufferGeometry;
  private index!: Uint32Array;

  /** Corner o, edges u*w and v*h with u x v = n. bottom darkens the lower edge to fake contact occlusion. */
  quad(o: Vector3, u: Vector3, v: Vector3, n: Vector3, w: number, h: number, uv: [number, number, number, number], layer: number, c: RGB, rnd = 0, bottom = 1, glass: number | boolean = true): number {
    if (this.quads * 16 >= this.data.length) this.more(this.quads + 1); const a = glass === true ? 255 : +glass, i = this.quads * 4;
    for (let k = 0; k < 4; k++) { const x = k === 1 || k === 2 ? w : 0, y = k > 1 ? h : 0; this.vert(i + k, o.x + u.x * x + v.x * y, o.y + u.y * x + v.y * y, o.z + u.z * x + v.z * y, n, uv[k === 1 || k === 2 ? 2 : 0], uv[k > 1 ? 3 : 1], c, k < 2 ? bottom : 1, a, layer, rnd, this.sink); }
    return this.quads++;
  }

  /** Axis-aligned box without its bottom face; returns [first quad, count]. */
  box(x: number, y: number, z: number, sx: number, sy: number, sz: number, layer: number, c: RGB, uvScale = 0.25): [number, number] {
    const s = this.quads, hx = sx / 2, hz = sz / 2;
    const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1), nX = new Vector3(-1, 0, 0), nZ = new Vector3(0, 0, -1);
    const U = (a: number, b: number): [number, number, number, number] => [0, 0, a * uvScale, b * uvScale];
    this.quad(new Vector3(x - hx, y, z + hz), X, Y, Z, sx, sy, U(sx, sy), layer, c, 0, 0.75);
    this.quad(new Vector3(x + hx, y, z + hz), nZ, Y, X, sz, sy, U(sz, sy), layer, c, 0, 0.75);
    this.quad(new Vector3(x + hx, y, z - hz), nX, Y, nZ, sx, sy, U(sx, sy), layer, c, 0, 0.75);
    this.quad(new Vector3(x - hx, y, z - hz), Z, Y, nX, sz, sy, U(sz, sy), layer, c, 0, 0.75);
    this.quad(new Vector3(x - hx, y + sy, z + hz), X, nZ, Y, sx, sz, U(sx, sz), layer, c);
    return [s, 5];
  }

  /** Free-form quad with its own corner normals (counter-clockwise). */
  free(P: Vector3[], N: Vector3[], uv: number[], layer: number, c: RGB, rnd = 0): number {
    if (this.quads * 16 >= this.data.length) this.more(this.quads + 1); const o = this.quads * 4;
    for (let i = 0; i < 4; i++) this.vert(o + i, P[i].x, P[i].y, P[i].z, N[i], uv[i * 2], uv[i * 2 + 1], c, 1, 0, layer, rnd, 0);
    return this.quads++;
  }
  /** The finished vertex data, ready to be sent from a worker. */
  arrays(): QuadArrays {
    const coarse = this.quads, f = this.small, n = coarse + (f?.quads ?? 0), join = <T extends Float32Array | Int8Array | Uint8Array>(a: T, b: T | undefined, k: number) => { const r = new (a.constructor as new (n: number) => T)(n * k); r.set(a.subarray(0, coarse * k) as never); if (b) r.set(b.subarray(0, (n - coarse) * k) as never, coarse * k); return r; };
    const pos = join(this.pos, f?.pos, 12), nor = join(this.nor, f?.nor, 16), uv = join(this.uv, f?.uv, 8), tint = join(this.tint, f?.tint, 16), data = join(this.data, f?.data, 16); if (f) { this.parts = f.parts; this.small = null; } this.quads = n;
    let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9; for (let i = 0; i < pos.length; i += 3) { const x = pos[i], y = pos[i + 1], z = pos[i + 2]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z; }
    this.pos = this.uv = new Float32Array(0); this.nor = new Int8Array(0); this.tint = this.data = new Uint8Array(0);
    return { quads: n, coarse, parts: Float32Array.from(this.parts), pos, nor, uv, tint, data, ball: n ? [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2, x0, z0, x1, z1, y1] : [0, 0, 0, 0] };
  }
  static from(a: QuadArrays) { const m = new QuadMesh(); m.quads = a.quads; m.fill(a); return m; }
  build(): BufferGeometry { return this.fill(this.arrays()); }
  private fill(a: QuadArrays) {
    this.coarse = a.coarse; this.ball = a.ball; this.parts = a.parts; this.room = Math.min(a.quads - a.coarse, 12000);
    const g = (this.geo = new BufferGeometry()); this.all = a;
    this.index = new Uint32Array((a.coarse * 3 + this.room * 2) * 6); this.spots = [0, 1].map(() => new Int32Array(a.coarse).fill(-1)); for (let q = 0; q < a.coarse; q++) this.restore(q);
    this.load(false); g.boundingSphere = new Sphere(new Vector3(a.ball[0], a.ball[1], a.ball[2]), a.ball[3]);
    return g;
  }
  private all!: QuadArrays; private whole = false;
  /** Only districts close by have their small parts in the headset's memory. The arrays here stay complete, so nothing that was broken is forgotten. */
  private load(whole: boolean) {
    this.whole = whole; const g = this.geo, a = this.all, n = whole ? a.quads : a.coarse; g.dispose();
    g.setAttribute('position', new BufferAttribute(a.pos.subarray(0, n * 12), 3)); g.setAttribute('normal', new BufferAttribute(a.nor.subarray(0, n * 16), 4, true)); g.setAttribute('aUv', new BufferAttribute(a.uv.subarray(0, n * 8), 2)); g.setAttribute('aTint', new BufferAttribute(a.tint.subarray(0, n * 16), 4, true)); g.setAttribute('aData', new BufferAttribute(a.data.subarray(0, n * 16), 4));
    g.setIndex(new BufferAttribute(this.index.subarray(0, whole ? this.index.length : a.coarse * 12), 1)); g.setDrawRange(0, a.coarse * 6); this.faced = this.sunny = -1; this.stale = true;
  }
  private restore(q: number) { const i = q * 6, v = q * 4, x = this.index; x[i] = x[i + 3] = v; x[i + 1] = v + 1; x[i + 2] = x[i + 4] = v + 2; x[i + 5] = v + 3; }
  /** Shows or hides a run of quads. */
  toggle(q: number, n: number, on: boolean) {
    if (on) for (let i = q; i < q + n; i++) this.restore(i); else this.index.fill(0, q * 6, (q + n) * 6); const a = this.geo.index!; a.addUpdateRange(q * 6, n * 6); a.needsUpdate = true;
    if (on) { this.faced = this.sunny = -1; this.stale = true; } else for (let i = q; i < q + n; i++) this.forget(i);
  }
  /** Takes a quad out of the lists that were made from the first. */
  private forget(q: number) { const a = this.geo.index!; if (this.faced >= 0) this.out(a, this.spots[0][q]); if (this.sunny >= 0) this.out(a, this.spots[1][q]); }
  private out(a: BufferAttribute, i: number) { if (i < 0 || i === undefined) return; this.index.fill(0, i, i + 6); a.addUpdateRange(i, 6); }

  /** Marks a quad as cracked, sooted or dark. See WOUND in CityMaterial. */
  wound(q: number, w: number) {
    if (q < 0 || !this.geo) return; const a = this.geo.attributes.aData as BufferAttribute, d = a.array as Uint8Array;
    for (let i = q * 16 + 3; i < q * 16 + 16; i += 4) d[i] = w << 3; a.addUpdateRange(q * 16, 16); a.needsUpdate = true;
  }
  /** Moves the four corners of a quad: a wall that buckles. off gives how far the lower and the upper edge leave the given place. */
  bend(q: number, o: Vector3, u: Vector3, v: Vector3, n: Vector3, w: number, h: number, low: number, high: number) {
    if (q < 0 || !this.geo) return; const a = this.geo.attributes.position as BufferAttribute;
    for (let i = 0; i < 4; i++) { const x = i === 1 || i === 2 ? w : 0, y = i > 1 ? h : 0, d = i > 1 ? high : low; a.setXYZ(q * 4 + i, o.x + u.x * x + v.x * y + n.x * d, o.y + u.y * x + v.y * y + n.y * d, o.z + u.z * x + v.z * y + n.z * d); }
    a.addUpdateRange(q * 12, 12); a.needsUpdate = true;
  }
  /** Where a quad lies and what is painted on it, for ground that will be dug up. */
  corners(q: number) { const a = this.all, t = a.tint; return { p: a.pos.subarray(q * 12, q * 12 + 12), uv: a.uv.subarray(q * 8, q * 8 + 8), layer: a.data[q * 16], c: [t[q * 16] / 127, t[q * 16 + 1] / 127, t[q * 16 + 2] / 127] as RGB }; }
  hide(q: number) {
    if (q < 0 || !this.geo) return;
    const i = q * 6;
    if (this.index[i] === this.index[i + 1]) return;
    this.index.fill(0, i, i + 6);
    const a = this.geo.index!;
    a.addUpdateRange(i, 6);
    a.needsUpdate = true; this.forget(q);
  }
}
