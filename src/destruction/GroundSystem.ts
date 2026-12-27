import { Quaternion, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { Rng, V, clamp, hash2, type Mat } from '../core/util';
import { GROUPS, RAPIER, type Collider } from '../physics/PhysicsSystem';
import type { RGB } from '../render/GeoWriter';
import type { Range } from '../render/ShardMesh';
import { L } from '../render/TextureLab';
import { HALF, type GroundQuad } from '../city/CityGenerator';

interface Crater { x: number; z: number; r: number; d: number }
const TILE = 30;

/** Streets that deform: craters displace the road mesh and its collision, and throw up broken slabs. */
export class GroundSystem {
  readonly craters: Crater[] = [];
  private tiles = new Map<string, Collider>();
  private ranges = new Map<GroundQuad, Range>();
  private grid = new Map<string, GroundQuad[]>();
  private rng = new Rng(5);
  private slabs: (Range | null)[] = [];
  constructor(private g: Game) {}

  init() {
    const m = HALF + 30;
    for (let x = -m; x < m; x += TILE) for (let z = -m; z < m; z += TILE) this.tiles.set(`${x},${z}`, this.g.phys.staticBox(x + TILE / 2, -2, z + TILE / 2, TILE / 2, 2, TILE / 2, { type: 'ground', ref: null }));
    for (const q of this.g.city.ground) {
      for (let a = Math.floor(q.x0 / 20); a <= Math.floor((q.x1 - 1e-3) / 20); a++) for (let b = Math.floor(q.z0 / 20); b <= Math.floor((q.z1 - 1e-3) / 20); b++) {
        const k = `${a},${b}`, l = this.grid.get(k); if (l) l.push(q); else this.grid.set(k, [q]);
      }
    }
  }
  heightAt(x: number, z: number) {
    let h = 0;
    for (const c of this.craters) {
      const d = Math.hypot(x - c.x, z - c.z) / c.r;
      if (d >= 1.35) continue;
      const j = 0.82 + 0.36 * hash2(Math.round(x * 1.4), Math.round(z * 1.4));
      h = d < 1 ? Math.min(h, -c.d * (1 - d * d) * j) : h < -0.01 ? h : Math.max(h, c.d * 0.24 * j * (1 - Math.abs(d - 1.1) / 0.25));
    }
    return h;
  }
  layerAt(x: number, z: number) {
    const l = this.grid.get(`${Math.floor(x / 20)},${Math.floor(z / 20)}`);
    const q = l?.find((g) => x >= g.x0 && x < g.x1 && z >= g.z0 && z < g.z1);
    return q?.layer ?? L.ASPHALT;
  }

  crater(p: Vector3, r: number, depth: number) {
    r = clamp(r, 0.8, 7); depth = clamp(depth, 0.1, 1.3);
    if (Math.abs(p.x) > HALF + 5 || Math.abs(p.z) > HALF + 5) return;
    const near = this.craters.find((c) => Math.hypot(c.x - p.x, c.z - p.z) < Math.max(c.r, r) * 0.55);
    if (near) { near.d = Math.min(1.5, near.d + depth * 0.35); near.r = Math.min(8, Math.max(near.r, r) * 1.06); } else this.craters.push({ x: p.x, z: p.z, r, d: depth });
    const R = (near?.r ?? r) * 1.4, seen = new Set<GroundQuad>();
    for (let a = Math.floor((p.x - R) / 20); a <= Math.floor((p.x + R) / 20); a++) for (let b = Math.floor((p.z - R) / 20); b <= Math.floor((p.z + R) / 20); b++)
      for (const q of this.grid.get(`${a},${b}`) ?? []) if (!seen.has(q) && q.x1 > p.x - R && q.x0 < p.x + R && q.z1 > p.z - R && q.z0 < p.z + R) { seen.add(q); this.remesh(q); }
    for (const [k, col] of this.tiles) {
      const [x, z] = k.split(',').map(Number);
      if (x + TILE < p.x - R || x > p.x + R || z + TILE < p.z - R || z > p.z + R) continue;
      this.g.phys.removeCollider(col); this.tiles.set(k, this.tileMesh(x, z));
    }
    // Broken slabs thrust up around the rim
    const n = Math.round(8 + r * 3.2), layer = this.layerAt(p.x, p.z);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.283 + this.rng.range(-0.2, 0.2), d = r * this.rng.range(0.82, 1.12), x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d;
      const tilt = new Quaternion().setFromAxisAngle(V(Math.sin(a), 0, -Math.cos(a)), this.rng.range(-0.55, -0.1)).multiply(new Quaternion().setFromAxisAngle(V(0, 1, 0), this.rng.range(0, 6)));
      this.rock(V(x, this.heightAt(x, z) + 0.02, z), tilt, Math.min(0.62, 0.12 + r * this.rng.range(0.07, 0.17)), 0.07 + r * 0.012, layer === L.GRASS || layer === L.DIRT ? L.DIRT : L.ASPHALT, [1, 1, 1]);
    }
  }
  private remesh(q: GroundQuad) {
    const g = this.g, old = this.ranges.get(q);
    if (old) g.shards.free(old); else g.chunks[q.chunk].hide(q.q);
    const nx = Math.max(2, Math.round((q.x1 - q.x0) / 0.7)), nz = Math.max(2, Math.round((q.z1 - q.z0) / 0.7));
    g.destruct.makeRoom(nx * nz * 6);
    const r = g.shards.begin(nx * nz * 6);
    if (!r) return;
    this.ranges.set(q, r);
    const W = nx + 1, H: number[] = [];
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) H.push(this.heightAt(q.x0 + ((q.x1 - q.x0) * i) / nx, q.z0 + ((q.z1 - q.z0) * j) / nz));
    const put = (i: number, j: number, n: Vector3) => {
      const fx = i / nx, fz = j / nz, h = H[j * W + i], dirt = clamp(-h * 1.6, 0, 0.55);
      const c: RGB = [q.c[0] * (1 - dirt), q.c[1] * (1 - dirt), q.c[2] * (1 - dirt)];
      const u = q.rot ? q.uv[0] + (q.uv[2] - q.uv[0]) * fz : q.uv[0] + (q.uv[2] - q.uv[0]) * fx, v = q.rot ? q.uv[1] + (q.uv[3] - q.uv[1]) * fx : q.uv[1] + (q.uv[3] - q.uv[1]) * (1 - fz);
      g.shards.vert(q.x0 + (q.x1 - q.x0) * fx, h, q.z0 + (q.z1 - q.z0) * fz, n.x, n.y, n.z, u, v, q.layer, c, 0, 0);
    };
    const dx = (q.x1 - q.x0) / nx, dz = (q.z1 - q.z0) / nz, n = V();
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const a = H[j * W + i], b = H[j * W + i + 1], c = H[(j + 1) * W + i], d = H[(j + 1) * W + i + 1];
      n.set(a - b, dx, (a - c) * (dx / dz)).normalize(); put(i, j, n); put(i, j + 1, n); put(i + 1, j, n);
      n.set(c - d, dx, (b - d) * (dx / dz)).normalize(); put(i + 1, j, n); put(i, j + 1, n); put(i + 1, j + 1, n);
    }
  }
  private tileMesh(x: number, z: number): Collider {
    const n = 30, vs = new Float32Array((n + 1) * (n + 1) * 3), ix = new Uint32Array(n * n * 6);
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const k = (j * (n + 1) + i) * 3, px = x + (i * TILE) / n, pz = z + (j * TILE) / n; vs[k] = px; vs[k + 1] = this.heightAt(px, pz); vs[k + 2] = pz; }
    let k = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1; ix.set([a, c, b, b, c, d], k); k += 6; }
    return this.g.phys.own(this.g.phys.world.createCollider(RAPIER.ColliderDesc.trimesh(vs, ix).setCollisionGroups(GROUPS.static).setFriction(0.9)), { type: 'ground', ref: null });
  }

  /** One static, irregular slab of rubble. */
  rock(p: Vector3, q: Quaternion, size: number, thick: number, layer: number, tint: RGB) {
    const n = this.rng.int(5, 7), sm = this.g.shards, count = ((n - 2) + n * 2) * 3;
    this.g.destruct.makeRoom(count);
    const r = sm.begin(count);
    if (!r) return;
    const pts: Vector3[] = [], top: Vector3[] = [];
    for (let i = 0; i < n; i++) { const a = (i / n) * 6.283, s = size * this.rng.range(0.65, 1.2); pts.push(V(Math.cos(a) * s, -thick, Math.sin(a) * s).applyQuaternion(q).add(p)); top.push(V(Math.cos(a) * s * 0.88, thick, Math.sin(a) * s * 0.88).applyQuaternion(q).add(p)); }
    const N = V(0, 1, 0).applyQuaternion(q);
    for (let i = 1; i < n - 1; i++) for (const k of [0, i + 1, i]) sm.vert(top[k].x, top[k].y, top[k].z, N.x, N.y, N.z, top[k].x / 4, top[k].z / 4, layer, tint, 0, 0);
    const e = V(), f = V();
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n; e.copy(pts[j]).sub(pts[i]); f.copy(top[i]).sub(pts[i]); const m = f.clone().cross(e).normalize();
      const S = (a: Vector3, u: number, v: number) => sm.vert(a.x, a.y, a.z, m.x, m.y, m.z, u, v, L.RUBBLE, [1, 0.98, 0.95], 0, 0);
      S(pts[i], 0, 0); S(top[i], 0, 0.2); S(top[j], 0.4, 0.2); S(pts[i], 0, 0); S(top[j], 0.4, 0.2); S(pts[j], 0.4, 0);
    }
    this.slabs.push(r); this.g.destruct.addRubble(r);
  }

  /** Lasting heap left by a collapsed section, with matching collision. */
  mound(c: Vector3, r: number, h: number, mat: Mat, tint: RGB) {
    const n = Math.round(clamp(r * 2.6, 10, this.g.perf.tier > 0 ? 44 : 28));
    for (let i = 0; i < n; i++) {
      const d = Math.sqrt(this.rng.next()), a = this.rng.range(0, 6.283), y = h * (1 - d) * this.rng.range(0.5, 1.05);
      const q = new Quaternion().setFromAxisAngle(V(this.rng.range(-1, 1), 0.2, this.rng.range(-1, 1)).normalize(), this.rng.range(-0.8, 0.8));
      const wood = mat === 'wood';
      this.rock(V(c.x + Math.cos(a) * d * r, y, c.z + Math.sin(a) * d * r), q, this.rng.range(0.9, 2.6) * clamp(r / 9, 0.6, 1.3), this.rng.range(0.15, 0.7), wood ? L.WOOD : this.rng.chance(0.4) ? L.CONCRETE : L.RUBBLE, wood ? [1, 1, 1] : [tint[0] * 0.95, tint[1] * 0.95, tint[2] * 0.95]);
    }
    const seg = 12, pts: number[] = [];
    for (let i = 0; i < seg; i++) { const a = (i / seg) * 6.283; pts.push(c.x + Math.cos(a) * r, -0.1, c.z + Math.sin(a) * r); pts.push(c.x + Math.cos(a) * r * 0.45, h * 0.55, c.z + Math.sin(a) * r * 0.45); }
    const hull = RAPIER.ColliderDesc.convexHull(new Float32Array(pts));
    if (hull) this.g.phys.own(this.g.phys.world.createCollider(hull.setCollisionGroups(GROUPS.static)), { type: 'ground', ref: 'mound' });
  }
}
