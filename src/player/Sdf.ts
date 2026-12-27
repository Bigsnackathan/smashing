/** Signed distance grid with smooth unions, polygonised by surface nets. Bodies are sculpted from these at load time. */
export class SdfGrid {
  readonly nx: number; readonly ny: number; readonly nz: number; readonly f: Float32Array;
  constructor(readonly min: number[], readonly max: number[], readonly res: number, private far = 0.07) {
    this.nx = Math.ceil((max[0] - min[0]) / res) + 1; this.ny = Math.ceil((max[1] - min[1]) / res) + 1; this.nz = Math.ceil((max[2] - min[2]) / res) + 1;
    this.f = new Float32Array(this.nx * this.ny * this.nz).fill(far);
  }
  private splat(lo: number[], hi: number[], pad: number, d: (x: number, y: number, z: number) => number, k: number, op: 1 | -1) {
    const { min, res, nx, ny, f, far } = this, n = [nx, ny, this.nz], a = [0, 0, 0], b = [0, 0, 0];
    for (let i = 0; i < 3; i++) { a[i] = Math.max(0, Math.floor((lo[i] - pad - min[i]) / res)); b[i] = Math.min(n[i] - 1, Math.ceil((hi[i] + pad - min[i]) / res)); }
    for (let z = a[2]; z <= b[2]; z++) for (let y = a[1]; y <= b[1]; y++) for (let x = a[0]; x <= b[0]; x++) {
      const i = (z * ny + y) * nx + x, v = Math.min(far, d(min[0] + x * res, min[1] + y * res, min[2] + z * res));
      if (op > 0) { const h = Math.max(k - Math.abs(f[i] - v), 0) / k; f[i] = Math.min(f[i], v) - h * h * k * 0.25; }
      else { const h = Math.max(k - Math.abs(f[i] + v), 0) / k; f[i] = Math.max(f[i], -v) + h * h * k * 0.25; }
    }
  }
  ellipsoid(cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, k = 0.03, op: 1 | -1 = 1) {
    this.splat([cx - rx, cy - ry, cz - rz], [cx + rx, cy + ry, cz + rz], this.far, (x, y, z) => {
      const a = (x - cx) / rx, b = (y - cy) / ry, c = (z - cz) / rz, k0 = Math.sqrt(a * a + b * b + c * c), k1 = Math.sqrt((a / rx) ** 2 + (b / ry) ** 2 + (c / rz) ** 2);
      return k1 < 1e-6 ? -Math.min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
    }, k, op);
    return this;
  }
  cone(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r1: number, r2: number, k = 0.03) {
    const r = Math.max(r1, r2), dx = bx - ax, dy = by - ay, dz = bz - az, l2 = dx * dx + dy * dy + dz * dz;
    this.splat([Math.min(ax, bx) - r, Math.min(ay, by) - r, Math.min(az, bz) - r], [Math.max(ax, bx) + r, Math.max(ay, by) + r, Math.max(az, bz) + r], this.far, (x, y, z) => {
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / l2));
      return Math.hypot(x - ax - dx * t, y - ay - dy * t, z - az - dz * t) - (r1 + (r2 - r1) * t);
    }, k, 1);
    return this;
  }
  /** Mirrored helpers: the same primitive on both sides of the body. */
  ell2(cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, k = 0.03, op: 1 | -1 = 1) { return this.ellipsoid(cx, cy, cz, rx, ry, rz, k, op).ellipsoid(-cx, cy, cz, rx, ry, rz, k, op); }
  cone2(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r1: number, r2: number, k = 0.03) { return this.cone(ax, ay, az, bx, by, bz, r1, r2, k).cone(-ax, ay, az, -bx, by, bz, r1, r2, k); }

  sample(x: number, y: number, z: number) {
    const { min, res, nx, ny, nz, f } = this;
    const gx = Math.max(0, Math.min(nx - 1.001, (x - min[0]) / res)), gy = Math.max(0, Math.min(ny - 1.001, (y - min[1]) / res)), gz = Math.max(0, Math.min(nz - 1.001, (z - min[2]) / res));
    const i = gx | 0, j = gy | 0, k = gz | 0, u = gx - i, v = gy - j, w = gz - k, o = (k * ny + j) * nx + i, sy = nx, sz = nx * ny;
    const L = (a: number, b: number, t: number) => a + (b - a) * t;
    return L(L(L(f[o], f[o + 1], u), L(f[o + sy], f[o + sy + 1], u), v), L(L(f[o + sz], f[o + sz + 1], u), L(f[o + sz + sy], f[o + sz + sy + 1], u), v), w);
  }
  normal(x: number, y: number, z: number): [number, number, number] {
    const e = this.res * 0.9, a = this.sample(x + e, y, z) - this.sample(x - e, y, z), b = this.sample(x, y + e, z) - this.sample(x, y - e, z), c = this.sample(x, y, z + e) - this.sample(x, y, z - e), l = Math.hypot(a, b, c) || 1;
    return [a / l, b / l, c / l];
  }

  mesh(): { pos: number[]; nor: number[]; idx: number[] } {
    const { nx, ny, nz, f, min, res } = this, id = new Int32Array(f.length).fill(-1), pos: number[] = [], nor: number[] = [], idx: number[] = [];
    const sy = nx, sz = nx * ny, corner = [0, 1, sy, sy + 1, sz, sz + 1, sz + sy, sz + sy + 1];
    const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
    for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
      const o = (z * ny + y) * nx + x;
      let m = 0; for (let c = 0; c < 8; c++) if (f[o + corner[c]] < 0) m |= 1 << c;
      if (m === 0 || m === 255) continue;
      let px = 0, py = 0, pz = 0, n = 0;
      for (const [a, b] of edges) {
        const ia = (m >> a) & 1, ib = (m >> b) & 1; if (ia === ib) continue;
        const va = f[o + corner[a]], vb = f[o + corner[b]], t = va / (va - vb);
        px += (a & 1) + ((b & 1) - (a & 1)) * t; py += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t; pz += (a >> 2) + ((b >> 2) - (a >> 2)) * t; n++;
      }
      id[o] = pos.length / 3;
      const X = min[0] + (x + px / n) * res, Y = min[1] + (y + py / n) * res, Z = min[2] + (z + pz / n) * res;
      pos.push(X, Y, Z); nor.push(...this.normal(X, Y, Z));
    }
    const quad = (a: number, b: number, c: number, d: number, flip: boolean) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; flip ? idx.push(a, c, b, a, d, c) : idx.push(a, b, c, a, c, d); };
    for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
      const o = (z * ny + y) * nx + x, s = f[o] < 0;
      if (s !== f[o + 1] < 0) quad(id[o - sy - sz], id[o - sz], id[o], id[o - sy], !s);
      if (s !== f[o + sy] < 0) quad(id[o - 1 - sz], id[o - 1], id[o], id[o - sz], !s);
      if (s !== f[o + sz] < 0) quad(id[o - 1 - sy], id[o - sy], id[o], id[o - 1], !s);
    }
    return { pos, nor, idx };
  }
}
