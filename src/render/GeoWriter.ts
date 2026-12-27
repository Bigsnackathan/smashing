import { BufferAttribute, BufferGeometry, Sphere, Vector3 } from 'three';

export type RGB = [number, number, number];
export interface QuadArrays { quads: number; pos: Float32Array; nor: Int8Array; uv: Float32Array; tint: Uint8Array; data: Uint8Array; ball: number[] }

/** Growable quad soup in the city vertex format. Quads can later be hidden one by one when they are destroyed. */
export class QuadMesh {
  pos: number[] = []; nor: number[] = []; uv: number[] = []; tint: number[] = []; data: number[] = [];
  quads = 0;
  geo!: BufferGeometry;
  private index!: Uint32Array;

  /** Corner o, edges u*w and v*h with u x v = n. bottom darkens the lower edge to fake contact occlusion. */
  quad(o: Vector3, u: Vector3, v: Vector3, n: Vector3, w: number, h: number, uv: [number, number, number, number], layer: number, c: RGB, rnd = 0, bottom = 1, glass = true): number {
    const P = [[0, 0], [w, 0], [w, h], [0, h]];
    const T = [[uv[0], uv[1]], [uv[2], uv[1]], [uv[2], uv[3]], [uv[0], uv[3]]];
    for (let i = 0; i < 4; i++) {
      this.pos.push(o.x + u.x * P[i][0] + v.x * P[i][1], o.y + u.y * P[i][0] + v.y * P[i][1], o.z + u.z * P[i][0] + v.z * P[i][1]);
      this.nor.push(n.x, n.y, n.z);
      this.uv.push(T[i][0], T[i][1]);
      const b = i < 2 ? bottom : 1;
      this.tint.push(c[0] * b * 127, c[1] * b * 127, c[2] * b * 127, glass ? 255 : 0);
      this.data.push(layer, rnd * 255, 0, 0);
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
    let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9; const P = this.pos; for (let i = 0; i < P.length; i += 3) { x0 = Math.min(x0, P[i]); x1 = Math.max(x1, P[i]); y0 = Math.min(y0, P[i + 1]); y1 = Math.max(y1, P[i + 1]); z0 = Math.min(z0, P[i + 2]); z1 = Math.max(z1, P[i + 2]); }
    const r = { quads: this.quads, pos: new Float32Array(P), nor: new Int8Array(this.quads * 16), uv: new Float32Array(this.uv), tint: Uint8Array.from(this.tint, (v) => Math.min(255, v)), data: Uint8Array.from(this.data), ball: P.length ? [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2] : [0, 0, 0, 0] };
    for (let i = 0, k = 0; i < this.nor.length; i += 3, k += 4) { r.nor[k] = Math.round(this.nor[i] * 127); r.nor[k + 1] = Math.round(this.nor[i + 1] * 127); r.nor[k + 2] = Math.round(this.nor[i + 2] * 127); }
    this.pos = this.nor = this.uv = this.tint = this.data = []; return r;
  }
  static from(a: QuadArrays) { const m = new QuadMesh(); m.quads = a.quads; m.fill(a); return m; }
  build(): BufferGeometry { return this.fill(this.arrays()); }
  private fill(a: QuadArrays) {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(a.pos, 3)); g.setAttribute('normal', new BufferAttribute(a.nor, 4, true)); g.setAttribute('aUv', new BufferAttribute(a.uv, 2)); g.setAttribute('aTint', new BufferAttribute(a.tint, 4, true)); g.setAttribute('aData', new BufferAttribute(a.data, 4));
    this.index = new Uint32Array(a.quads * 6); for (let q = 0; q < a.quads; q++) this.restore(q);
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
