import { BufferAttribute, BufferGeometry, Sphere, Vector3, type Mesh } from 'three';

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
    this.tint[q] = Math.min(255, c[0] * b * 127); this.tint[q + 1] = Math.min(255, c[1] * b * 127); this.tint[q + 2] = Math.min(255, c[2] * b * 127); this.tint[q + 3] = a; this.data[q] = layer; this.data[q + 1] = rnd * 255; this.data[q + 2] = sink; this.data[q + 3] = this.first ? 1 : 0;
  }
  private first = false;
  /** The next quad begins a new small part, one that comes off on its own. Kept in the low bits of the wound, which the picture does not look at. */
  cut() { this.first = true; }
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
  /** Small parts are left out of shadows and reflections. */
  attach(m: Mesh, mirrored: () => boolean) { const g = this.geo, set = (on: boolean) => g.setDrawRange(0, (this.coarse + (on ? this.shown : 0)) * 6); set(false); if (!this.room) return m; m.onBeforeRender = () => set(!mirrored()); m.onBeforeShadow = () => set(false); return m; }
  /** Picks the small parts for an eye at this place. True if that took work. */
  lod(x: number, y: number, z: number) {
    if (!this.room) return false; const b = this.ball, away = Math.hypot(Math.max(0, b[4] - x, x - b[6]), Math.max(0, y - b[8]), Math.max(0, b[5] - z, z - b[7])); if (away > 125) { this.shown = 0; this.x = 1e9; if (away > 165 && this.whole) this.load(false); return false; }
    if (!this.whole) this.load(true);
    if (!this.stale && Math.hypot(x - this.x, y - this.y, z - this.z) < 2.5) return false; this.stale = false; this.x = x; this.y = y; this.z = z; const P = this.parts, I = this.index; let i = this.coarse * 6, n = 0;
    for (let k = 0; k < P.length; k += 8) { const c = P[k + 1]; if (!c) continue; const dx = x - P[k + 2], dy = y - P[k + 3], dz = z - P[k + 4]; if (dx * dx + dy * dy + dz * dz > P[k + 7] * P[k + 7] || dx * P[k + 5] + dz * P[k + 6] < -3 || n + c > this.room) continue; n += c; for (let v = (this.coarse + P[k]) * 4, e = v + c * 4; v < e; v += 4) { I[i++] = v; I[i++] = v + 1; I[i++] = v + 2; I[i++] = v; I[i++] = v + 2; I[i++] = v + 3; } }
    this.shown = n; if (n) { const a = this.geo.index!; a.addUpdateRange(this.coarse * 6, n * 6); a.needsUpdate = true; } return true;
  }
  geo!: BufferGeometry;
  private index!: Uint32Array;

  /** Corner o, edges u*w and v*h with u x v = n. bottom darkens the lower edge to fake contact occlusion. */
  quad(o: Vector3, u: Vector3, v: Vector3, n: Vector3, w: number, h: number, uv: [number, number, number, number], layer: number, c: RGB, rnd = 0, bottom = 1, glass: number | boolean = true): number {
    if (this.quads * 16 >= this.data.length) this.more(this.quads + 1); const a = glass === true ? 255 : +glass, i = this.quads * 4;
    for (let k = 0; k < 4; k++) { const x = k === 1 || k === 2 ? w : 0, y = k > 1 ? h : 0; this.vert(i + k, o.x + u.x * x + v.x * y, o.y + u.y * x + v.y * y, o.z + u.z * x + v.z * y, n, uv[k === 1 || k === 2 ? 2 : 0], uv[k > 1 ? 3 : 1], c, k < 2 ? bottom : 1, a, layer, rnd, this.sink); } this.first = false;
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
    this.index = new Uint32Array((a.coarse + this.room) * 6); for (let q = 0; q < a.coarse; q++) this.restore(q);
    this.load(false); g.boundingSphere = new Sphere(new Vector3(a.ball[0], a.ball[1], a.ball[2]), a.ball[3]);
    return g;
  }
  private all!: QuadArrays; private whole = false;
  /** Only districts close by have their small parts in the headset's memory. The arrays here stay complete, so nothing that was broken is forgotten. */
  private load(whole: boolean) {
    this.whole = whole; const g = this.geo, a = this.all, n = whole ? a.quads : a.coarse; g.dispose();
    g.setAttribute('position', new BufferAttribute(a.pos.subarray(0, n * 12), 3)); g.setAttribute('normal', new BufferAttribute(a.nor.subarray(0, n * 16), 4, true)); g.setAttribute('aUv', new BufferAttribute(a.uv.subarray(0, n * 8), 2)); g.setAttribute('aTint', new BufferAttribute(a.tint.subarray(0, n * 16), 4, true)); g.setAttribute('aData', new BufferAttribute(a.data.subarray(0, n * 16), 4));
    g.setIndex(new BufferAttribute(this.index.subarray(0, (a.coarse + (whole ? this.room : 0)) * 6), 1));
  }
  private restore(q: number) { const i = q * 6, v = q * 4, x = this.index; x[i] = x[i + 3] = v; x[i + 1] = v + 1; x[i + 2] = x[i + 4] = v + 2; x[i + 5] = v + 3; }
  /** Shows or hides a run of quads. */
  toggle(q: number, n: number, on: boolean) {
    if (on) for (let i = q; i < q + n; i++) this.restore(i); else this.index.fill(0, q * 6, (q + n) * 6);
    const a = this.geo.index!; a.addUpdateRange(q * 6, n * 6); a.needsUpdate = true;
  }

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
  /** First quad and number of a group of small parts, and whether a quad begins a part. */
  run(group: number): [number, number] { return [this.coarse + this.parts[group * 8], this.parts[group * 8 + 1]]; }
  starts(q: number) { return (this.all.data[q * 16 + 3] & 7) === 1; }
  /** Hands over the six corners of a quad's two triangles: place, normal, picture, layer, colour, chance number, light. */
  each(q: number, f: (x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, layer: number, c: RGB, rnd: number, glass: number) => void) {
    const a = this.all, t = a.tint; for (const k of [0, 1, 2, 0, 2, 3]) { const i = q * 4 + k, p = i * 3, n = i * 4; f(a.pos[p], a.pos[p + 1], a.pos[p + 2], a.nor[n] / 127, a.nor[n + 1] / 127, a.nor[n + 2] / 127, a.uv[i * 2], a.uv[i * 2 + 1], a.data[n], [t[n] / 127, t[n + 1] / 127, t[n + 2] / 127], a.data[n + 1] / 255, t[n + 3] === LIT ? LIT / 255 + 1e-4 : 0); }
  }
  /** Draws quads to nothing, whether they are small parts or not. */
  erase(q: number, n: number) { const a = this.all; a.pos.fill(0, q * 12, (q + n) * 12); if (!this.whole && q >= this.coarse) return; const at = this.geo.attributes.position as BufferAttribute; at.addUpdateRange(q * 12, n * 12); at.needsUpdate = true; }
  hide(q: number) {
    if (q < 0 || !this.geo) return;
    const i = q * 6;
    if (this.index[i] === this.index[i + 1]) return;
    this.index.fill(0, i, i + 6);
    const a = this.geo.index!;
    a.addUpdateRange(i, 6);
    a.needsUpdate = true;
  }
}
