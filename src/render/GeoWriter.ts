import { BufferAttribute, BufferGeometry, Sphere, Vector3, type Mesh } from 'three';

export type RGB = [number, number, number];
/** How far away small parts are drawn, in metres. The shader has let them sink into the wall by then. */
export const FINE = 66;
/** Marks a quad that gives light in its own colour: signs, lamps, warning lights. */
export const LIT = 128;
export interface QuadArrays { quads: number; /** Quads that are drawn at any distance; the rest are small parts for close by. */ coarse: number; parts: Float32Array; pos: Float32Array; nor: Int8Array; uv: Float32Array; tint: Uint8Array; data: Uint8Array; ball: number[] }

/** Growable quad soup in the city vertex format. Quads can later be hidden one by one when they are destroyed. */
export class QuadMesh {
  pos: number[] = []; nor: number[] = []; uv: number[] = []; tint: number[] = []; data: number[] = [];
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
    if (!this.room) return false; const b = this.ball, near = Math.hypot(Math.max(0, b[4] - x, x - b[6]), Math.max(0, y - b[8]), Math.max(0, b[5] - z, z - b[7])) < 125; if (!near) { this.shown = 0; this.x = 1e9; return false; }
    if (!this.stale && Math.hypot(x - this.x, y - this.y, z - this.z) < 2.5) return false; this.stale = false; this.x = x; this.y = y; this.z = z; const P = this.parts, I = this.index; let i = this.coarse * 6, n = 0;
    for (let k = 0; k < P.length; k += 8) { const c = P[k + 1]; if (!c) continue; const dx = x - P[k + 2], dy = y - P[k + 3], dz = z - P[k + 4]; if (dx * dx + dy * dy + dz * dz > P[k + 7] * P[k + 7] || dx * P[k + 5] + dz * P[k + 6] < -3 || n + c > this.room) continue; n += c; for (let v = (this.coarse + P[k]) * 4, e = v + c * 4; v < e; v += 4) { I[i++] = v; I[i++] = v + 1; I[i++] = v + 2; I[i++] = v; I[i++] = v + 2; I[i++] = v + 3; } }
    this.shown = n; if (n) { const a = this.geo.index!; a.addUpdateRange(this.coarse * 6, n * 6); a.needsUpdate = true; } return true;
  }
  geo!: BufferGeometry;
  private index!: Uint32Array;

  /** Corner o, edges u*w and v*h with u x v = n. bottom darkens the lower edge to fake contact occlusion. */
  quad(o: Vector3, u: Vector3, v: Vector3, n: Vector3, w: number, h: number, uv: [number, number, number, number], layer: number, c: RGB, rnd = 0, bottom = 1, glass: number | boolean = true): number {
    const P = [[0, 0], [w, 0], [w, h], [0, h]];
    const T = [[uv[0], uv[1]], [uv[2], uv[1]], [uv[2], uv[3]], [uv[0], uv[3]]];
    for (let i = 0; i < 4; i++) {
      this.pos.push(o.x + u.x * P[i][0] + v.x * P[i][1], o.y + u.y * P[i][0] + v.y * P[i][1], o.z + u.z * P[i][0] + v.z * P[i][1]);
      this.nor.push(n.x, n.y, n.z);
      this.uv.push(T[i][0], T[i][1]);
      const b = i < 2 ? bottom : 1;
      this.tint.push(c[0] * b * 127, c[1] * b * 127, c[2] * b * 127, glass === true ? 255 : +glass);
      this.data.push(layer, rnd * 255, this.sink, 0);
    }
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
    for (let i = 0; i < 4; i++) { this.pos.push(P[i].x, P[i].y, P[i].z); this.nor.push(N[i].x, N[i].y, N[i].z); this.uv.push(uv[i * 2], uv[i * 2 + 1]); this.tint.push(c[0] * 127, c[1] * 127, c[2] * 127, 0); this.data.push(layer, rnd * 255, 0, 0); }
    return this.quads++;
  }
  /** The finished vertex data, ready to be sent from a worker. */
  arrays(): QuadArrays {
    const coarse = this.quads, f = this.small; if (f) { for (const k of ['pos', 'nor', 'uv', 'tint', 'data'] as const) { const a = this[k], b = f[k]; for (let i = 0; i < b.length; i++) a.push(b[i]); } this.quads += f.quads; this.parts = f.parts; this.small = null; }
    let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9; const P = this.pos; for (let i = 0; i < P.length; i += 3) { x0 = Math.min(x0, P[i]); x1 = Math.max(x1, P[i]); y0 = Math.min(y0, P[i + 1]); y1 = Math.max(y1, P[i + 1]); z0 = Math.min(z0, P[i + 2]); z1 = Math.max(z1, P[i + 2]); }
    const r = { quads: this.quads, coarse, parts: Float32Array.from(this.parts), pos: new Float32Array(P), nor: new Int8Array(this.quads * 16), uv: new Float32Array(this.uv), tint: Uint8Array.from(this.tint, (v) => Math.min(255, v)), data: Uint8Array.from(this.data), ball: P.length ? [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2, x0, z0, x1, z1, y1] : [0, 0, 0, 0] };
    for (let i = 0, k = 0; i < this.nor.length; i += 3, k += 4) { r.nor[k] = Math.round(this.nor[i] * 127); r.nor[k + 1] = Math.round(this.nor[i + 1] * 127); r.nor[k + 2] = Math.round(this.nor[i + 2] * 127); }
    this.pos = this.nor = this.uv = this.tint = this.data = []; return r;
  }
  static from(a: QuadArrays) { const m = new QuadMesh(); m.quads = a.quads; m.fill(a); return m; }
  build(): BufferGeometry { return this.fill(this.arrays()); }
  private fill(a: QuadArrays) {
    this.coarse = a.coarse; this.ball = a.ball; this.parts = a.parts; this.room = Math.min(a.quads - a.coarse, 12000);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(a.pos, 3)); g.setAttribute('normal', new BufferAttribute(a.nor, 4, true)); g.setAttribute('aUv', new BufferAttribute(a.uv, 2)); g.setAttribute('aTint', new BufferAttribute(a.tint, 4, true)); g.setAttribute('aData', new BufferAttribute(a.data, 4));
    this.index = new Uint32Array((a.coarse + this.room) * 6); for (let q = 0; q < a.coarse; q++) this.restore(q);
    g.setIndex(new BufferAttribute(this.index, 1)); g.boundingSphere = new Sphere(new Vector3(a.ball[0], a.ball[1], a.ball[2]), a.ball[3]);
    return (this.geo = g);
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
