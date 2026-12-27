import { BufferAttribute, BufferGeometry, Sphere, Vector3 } from 'three';

export type RGB = [number, number, number];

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
  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(Int8Array.from(this.nor, (v) => Math.round(v * 127)), 3, true));
    g.setAttribute('aUv', new BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('aTint', new BufferAttribute(Uint8Array.from(this.tint, (v) => Math.min(255, v)), 4, true));
    g.setAttribute('aData', new BufferAttribute(Uint8Array.from(this.data), 4));
    this.index = new Uint32Array(this.quads * 6);
    for (let q = 0; q < this.quads; q++) this.index.set([q * 4, q * 4 + 1, q * 4 + 2, q * 4, q * 4 + 2, q * 4 + 3], q * 6);
    const ia = new BufferAttribute(this.index, 1);
    g.setIndex(ia);
    g.computeBoundingSphere();
    if (!g.boundingSphere) g.boundingSphere = new Sphere();
    this.pos = this.nor = this.uv = this.tint = this.data = [];
    return (this.geo = g);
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
