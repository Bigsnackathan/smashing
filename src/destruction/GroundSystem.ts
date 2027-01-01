import { Quaternion, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { Rng, V, clamp, hash2, type Mat } from '../core/util';
import { GROUPS, RAPIER, type Collider } from '../physics/PhysicsSystem';
import { hull } from 'physx-1';
import type { RGB } from '../render/GeoWriter';
import type { Range } from '../render/ShardMesh';
import { L } from '../render/TextureLab';
import type { GroundQuad } from '../city/CityGenerator';
import { SEA, plateAt } from '../world/Atlas';

interface Crater { x: number; z: number; r: number; d: number }
/** A heap of rubble you can climb: y is the ground it lies on. */
export interface Mound { x: number; y: number; z: number; r: number; h: number; c: Collider }
/** One pile of rubble while it is being cleared: pieces left, pieces at the start, and the solid hill they make up. */
export interface Heap { n: number; of: number; mound: Mound | null }
/** Even noise between 0 and 1. It has no steps, so the drawn hole, its collision and the feet standing in it all agree. */
const bumps = (x: number, z: number) => { const a = Math.floor(x), b = Math.floor(z), u = x - a, v = z - b, p = hash2(a, b), q = hash2(a, b + 1); return (p + (hash2(a + 1, b) - p) * u) * (1 - v) + (q + (hash2(a + 1, b + 1) - q) * u) * v; };
const TILE = 30, NONE: Crater[] = [];
/** One number for a square of the 16 metre grid. */
const cell = (a: number, b: number) => (a + 4096) * 8192 + b + 4096;

/** Streets that deform: craters displace the road mesh and its collision, and throw up broken slabs. */
export class GroundSystem {
  readonly craters: Crater[] = [];
  private tiles = new Map<string, Collider>();
  private ranges = new Map<GroundQuad, Range>();
  private grid = new Map<string, GroundQuad[]>();
  private rng = new Rng(5);
  constructor(private g: Game) {}

  init() {
    this.add(this.g.city.ground);
  }
  private laid = { X: 0, Z: 0, m: -1 };
  /** Flat street collision within r of the player, n tiles at a time. */
  solid(p: { x: number; z: number }, r: number, n: number) {
    const X = Math.floor(p.x / TILE), Z = Math.floor(p.z / TILE), m = Math.ceil(r / TILE), o = this.laid; if (o.X === X && o.Z === Z && o.m === m) return; o.m = -1; // all there, and nobody has moved on
    for (const [k, c] of this.tiles) { const i = k.indexOf(','), x = +k.slice(0, i) + 15, z = +k.slice(i + 1) + 15; if (Math.abs(x - p.x) > r * 1.6 || Math.abs(z - p.z) > r * 1.6) { this.g.phys.removeCollider(c); this.tiles.delete(k); } }
    for (let d = 0; d <= m; d++) for (let a = -d; a <= d; a++) for (let b = -d; b <= d; b++) {
      if (Math.max(Math.abs(a), Math.abs(b)) !== d) continue; const x = (X + a) * TILE, z = (Z + b) * TILE, k = `${x},${z}`; if (this.tiles.has(k) || !plateAt(x + 15, z + 15)) continue;
      this.tiles.set(k, this.dug(x, z, x + TILE, z + TILE) ? this.tileMesh(x, z) : this.g.phys.staticBox(x + TILE / 2, -2, z + TILE / 2, TILE / 2, 2, TILE / 2, { type: 'ground', ref: null })); if (--n <= 0) return;
    }
    o.X = X; o.Z = Z; o.m = m;
  }
  /** Forgets the streets of a sector that has been put away. */
  take(list: GroundQuad[]) { const s = new Set(list); for (const q of list) { const r = this.ranges.get(q); if (r) { this.g.shards.free(r); this.ranges.delete(q); } this.coarse.delete(q); this.bent.delete(q); this.cellsOf(q, (k) => { const l = this.grid.get(k)?.filter((x) => !s.has(x)); if (l?.length) this.grid.set(k, l); else this.grid.delete(k); }); } }
  private cellsOf(q: GroundQuad, f: (k: string) => void) { for (let a = Math.floor(q.x0 / 20); a <= Math.floor((q.x1 - 1e-3) / 20); a++) for (let b = Math.floor(q.z0 / 20); b <= Math.floor((q.z1 - 1e-3) / 20); b++) f(`${a},${b}`); }
  /** Streets that can be dug up. Old craters are cut into them again. */
  add(list: GroundQuad[]) {
    for (const q of list) {
      for (let a = Math.floor(q.x0 / 20); a <= Math.floor((q.x1 - 1e-3) / 20); a++) for (let b = Math.floor(q.z0 / 20); b <= Math.floor((q.z1 - 1e-3) / 20); b++) {
        const k = `${a},${b}`, l = this.grid.get(k); if (l) l.push(q); else this.grid.set(k, [q]);
      }
      if (this.dug(q.x0, q.z0, q.x1, q.z1)) { if (this.away(q) < 70) this.remesh(q); else this.bent.add(q); }
    }
  }
  /** Height of the walkable ground, damage included. */
  heightAt(x: number, z: number) { const h = this.cut(x, z); return this.mounds.length ? Math.max(h, this.heapAt(x, z)) : h; }
  /** The ground itself with its holes, without the rubble lying on it. */
  cut(x: number, z: number) { const b = this.g.terrain.base(x, z); return b + (this.craters.length ? this.dentAt(x, z) : 0); }
  readonly mounds: Mound[] = []; private heaps = new Map<string, Mound[]>();
  private heapCells(m: Mound, f: (k: string) => void) { for (let a = Math.floor((m.x - m.r) / 16); a <= Math.floor((m.x + m.r) / 16); a++) for (let b = Math.floor((m.z - m.r) / 16); b <= Math.floor((m.z + m.r) / 16); b++) f(`${a},${b}`); }
  private heapAt(x: number, z: number) {
    const l = this.heaps.get(`${Math.floor(x / 16)},${Math.floor(z / 16)}`); if (!l) return -Infinity; let top = -Infinity;
    for (const m of l) { const d = Math.hypot(x - m.x, z - m.z) / (m.r * 0.966); if (d < 1) top = Math.max(top, m.y + (d < 0.45 ? m.h * 0.55 : m.h * 0.55 - ((d - 0.45) / 0.55) * (m.h * 0.55 + 0.1))); }
    return top;
  }
  private near = new Map<number, Crater[]>();
  /** Whether any crater reaches into this rectangle. */
  private dug(x0: number, z0: number, x1: number, z1: number) {
    if (this.craters.length) for (let a = Math.floor(x0 / 16); a <= Math.floor(x1 / 16); a++) for (let b = Math.floor(z0 / 16); b <= Math.floor(z1 / 16); b++) for (const c of this.near.get(cell(a, b)) ?? NONE) if (c.x + c.r * 1.35 > x0 && c.x - c.r * 1.35 < x1 && c.z + c.r * 1.35 > z0 && c.z - c.r * 1.35 < z1) return true;
    return false;
  }
  private dentAt(x: number, z: number) {
    let h = 0; const list = this.near.get(cell(Math.floor(x / 16), Math.floor(z / 16))); if (!list) return 0;
    for (const c of list) {
      const d = Math.hypot(x - c.x, z - c.z) / c.r;
      if (d >= 1.35) continue;
      const j = 0.82 + 0.36 * bumps(x * 0.9, z * 0.9);
      h = d < 1 ? Math.min(h, -c.d * (1 - d * d) * j) : h < -0.01 ? h : Math.max(h, c.d * 0.24 * j * (1 - Math.abs(d - 1.1) / 0.25));
    }
    return h;
  }
  layerAt(x: number, z: number) {
    const l = this.grid.get(`${Math.floor(x / 20)},${Math.floor(z / 20)}`);
    const q = l?.find((g) => x >= g.x0 && x < g.x1 && z >= g.z0 && z < g.z1);
    return q?.layer ?? (plateAt(x, z) ? L.ASPHALT : this.g.terrain.layerAt(x, z));
  }

  /** An old crater close enough to be dug deeper instead of opening a new one beside it. */
  private at(p: Vector3, r: number) { const m = Math.max(8, r) * 0.55; let found: Crater | undefined; for (let a = Math.floor((p.x - m) / 16); a <= Math.floor((p.x + m) / 16); a++) for (let b = Math.floor((p.z - m) / 16); b <= Math.floor((p.z + m) / 16); b++) for (const c of this.near.get(cell(a, b)) ?? NONE) if (Math.hypot(c.x - p.x, c.z - p.z) < Math.max(c.r, r) * 0.55) found ??= c; return found; }
  /** Streets whose drawing, and tiles whose collision, no longer match their craters. A hard clap digs twenty holes into the same street: each is redrawn once. */
  private bent = new Set<GroundQuad>(); private hollow = new Set<string>();
  /** Streets drawn with fewer triangles because they are far away and room is scarce. */
  private coarse = new Set<GroundQuad>(); private round: IterableIterator<GroundQuad> | null = null;
  private away(q: GroundQuad) { const p = this.g.player.pos; return Math.hypot(Math.max(0, q.x0 - p.x, p.x - q.x1), Math.max(0, q.z0 - p.z, p.z - q.z1)); }
  private redraw() {
    const hi = this.g.perf.tier > 0; let left = hi ? 9000 : 3600; // corners a frame can afford
    for (const q of this.bent) { this.bent.delete(q); left -= this.remesh(q); if (left <= 0) break; }
    let n = hi ? 2 : 1; for (const k of this.hollow) { this.hollow.delete(k); const old = this.tiles.get(k); if (!old) continue; const [x, z] = k.split(',').map(Number); this.g.phys.removeCollider(old); this.tiles.set(k, this.tileMesh(x, z)); if (--n <= 0) break; }
    // After an hour of digging the holes would fill the whole vertex pool and push every other piece of rubble out of the world
    if (this.bent.size) return; const load = this.g.shards.load, full = load > 0.5, far = (hi ? 110 : 70) * (load > 0.8 ? 0.45 : load > 0.7 ? 0.65 : 1);
    for (let i = 0; i < 6; i++) { const o = (this.round ??= this.ranges.keys()).next(); if (o.done) { this.round = null; return; } const q = o.value, d = this.away(q), was = this.coarse.has(q); if (was ? d < far * 0.7 : full && d > far) { if (was) this.coarse.delete(q); else this.coarse.add(q); this.bent.add(q); return; } }
  }
  crater(p: Vector3, r: number, depth: number, apart = false) {
    r = clamp(r, 0.8, 7); depth = clamp(depth, 0.1, 1.3);
    const wild = !plateAt(p.x, p.z) || !plateAt(p.x + r * 1.4, p.z + r * 1.4) || !plateAt(p.x - r * 1.4, p.z - r * 1.4); if (this.g.terrain.base(p.x, p.z) < SEA) return;
    const near = apart ? undefined : this.at(p, r); this.g.coop?.hole(p, r, depth, !near);
    if (near) { near.d = Math.min(1.5, near.d + depth * 0.35); near.r = Math.min(8, Math.max(near.r, r) * 1.06); } else this.craters.push({ x: p.x, z: p.z, r, d: depth });
    { const c = near ?? this.craters[this.craters.length - 1], m = c.r * 1.4; for (let a = Math.floor((c.x - m) / 16); a <= Math.floor((c.x + m) / 16); a++) for (let b = Math.floor((c.z - m) / 16); b <= Math.floor((c.z + m) / 16); b++) { const k = cell(a, b), l = this.near.get(k); if (!l) this.near.set(k, [c]); else if (!l.includes(c)) l.push(c); } }
    if (wild) this.g.terrain.crater(p, (near?.r ?? r) * 1.4);
    const R = (near?.r ?? r) * 1.4;
    for (let a = Math.floor((p.x - R) / 20); a <= Math.floor((p.x + R) / 20); a++) for (let b = Math.floor((p.z - R) / 20); b <= Math.floor((p.z + R) / 20); b++)
      for (const q of this.grid.get(`${a},${b}`) ?? []) if (q.x1 > p.x - R && q.x0 < p.x + R && q.z1 > p.z - R && q.z0 < p.z + R) this.bent.add(q);
    for (let a = Math.floor((p.x - R) / TILE); a <= Math.floor((p.x + R) / TILE); a++) for (let b = Math.floor((p.z - R) / TILE); b <= Math.floor((p.z + R) / TILE); b++) { const k = `${a * TILE},${b * TILE}`; if (this.tiles.has(k)) this.hollow.add(k); }
    // Broken slabs thrust up around the rim
    const n = Math.round(8 + r * 3.2), layer = this.layerAt(p.x, p.z);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.283 + this.rng.range(-0.2, 0.2), d = r * this.rng.range(0.82, 1.12), x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d;
      const tilt = new Quaternion().setFromAxisAngle(V(Math.sin(a), 0, -Math.cos(a)), this.rng.range(-0.55, -0.1)).multiply(new Quaternion().setFromAxisAngle(V(0, 1, 0), this.rng.range(0, 6)));
      this.rock(V(x, this.cut(x, z) + 0.02, z), tilt, Math.min(0.62, 0.12 + r * this.rng.range(0.07, 0.17)), 0.07 + r * 0.012, layer === L.GRASS || layer === L.DIRT || layer === L.LITTER ? L.DIRT : layer === L.SAND || layer === L.REDROCK ? L.REDROCK : L.ASPHALT, [1, 1, 1]);
    }
  }
  /** Draws a street with its holes. Returns how many corners that took. */
  private remesh(q: GroundQuad) {
    const g = this.g, old = this.ranges.get(q);
    if (old) g.shards.free(old); else g.chunks[q.chunk].hide(q.q);
    const step = this.coarse.has(q) ? 1.5 : 0.7, B = step > 1 ? 3 : 6, nx = Math.max(2, Math.round((q.x1 - q.x0) / step)), nz = Math.max(2, Math.round((q.z1 - q.z0) / step)), W = nx + 1, size = W * (nz + 1);
    if (this.H.length < size) this.H = new Float64Array(size); const H = this.H;
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) H[j * W + i] = this.dentAt(q.x0 + ((q.x1 - q.x0) * i) / nx, q.z0 + ((q.z1 - q.z0) * j) / nz);
    // Only blocks that are bent get small triangles; the flat rest of the road stays two triangles per block
    const blocks: [number, number, number, number, boolean][] = []; let count = 0;
    for (let j = 0; j < nz; j += B) for (let i = 0; i < nx; i += B) { const i1 = Math.min(nx, i + B), j1 = Math.min(nz, j + B); let bent = false; for (let b = j; b <= j1 && !bent; b++) for (let a = i; a <= i1; a++) if (H[b * W + a] !== 0) { bent = true; break; } blocks.push([i, j, i1, j1, bent]); count += bent ? (i1 - i) * (j1 - j) * 6 : 6; }
    g.destruct.makeRoom(count);
    const r = g.shards.begin(count);
    if (!r) { this.ranges.delete(q); g.chunks[q.chunk].toggle(q.q, 1, true); return count; } // no room at all: better a flat road than none
    this.ranges.set(q, r); const c: RGB = [0, 0, 0];
    const put = (i: number, j: number, n: Vector3) => {
      const fx = i / nx, fz = j / nz, h = H[j * W + i], dirt = clamp(-h * 1.6, 0, 0.55);
      for (let k = 0; k < 3; k++) c[k] = q.c[k] * (1 - dirt);
      const u = q.rot ? q.uv[0] + (q.uv[2] - q.uv[0]) * fz : q.uv[0] + (q.uv[2] - q.uv[0]) * fx, v = q.rot ? q.uv[1] + (q.uv[3] - q.uv[1]) * fx : q.uv[1] + (q.uv[3] - q.uv[1]) * (1 - fz);
      g.shards.vert(q.x0 + (q.x1 - q.x0) * fx, h, q.z0 + (q.z1 - q.z0) * fz, n.x, n.y, n.z, u, v, q.layer, c, 0, 0);
    };
    const dx = (q.x1 - q.x0) / nx, dz = (q.z1 - q.z0) / nz, n = V(), up = V(0, 1, 0);
    for (const [i0, j0, i1, j1, bent] of blocks) {
      if (!bent) { for (const [i, j] of [[i0, j0], [i0, j1], [i1, j0], [i1, j0], [i0, j1], [i1, j1]]) put(i, j, up); continue; }
      for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
        const a = H[j * W + i], b = H[j * W + i + 1], c = H[(j + 1) * W + i], d = H[(j + 1) * W + i + 1];
        n.set(a - b, dx, (a - c) * (dx / dz)).normalize(); put(i, j, n); put(i, j + 1, n); put(i + 1, j, n);
        n.set(c - d, dx, (b - d) * (dx / dz)).normalize(); put(i + 1, j, n); put(i, j + 1, n); put(i + 1, j + 1, n);
      }
    }
    return count;
  }
  private H = new Float64Array(0);
  /** Lets the browser compile the digging before the first fist lands. */
  warm() { for (let i = 0; i < 4; i++) this.g.phys.removeCollider(this.tileMesh(0, 0)); }
  private tileMesh(x: number, z: number): Collider {
    const n = 30, vs = new Float32Array((n + 1) * (n + 1) * 3), ix = new Uint32Array(n * n * 6);
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const k = (j * (n + 1) + i) * 3, px = x + (i * TILE) / n, pz = z + (j * TILE) / n; vs[k] = px; vs[k + 1] = this.cut(px, pz); vs[k + 2] = pz; }
    let k = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i, c = a + n + 1; ix[k++] = a; ix[k++] = c; ix[k++] = a + 1; ix[k++] = a + 1; ix[k++] = c; ix[k++] = c + 1; }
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
    this.g.destruct.addRubble(r, p.x, p.z, this.heap);
  }

  /** A jagged crack that tears away from p: a chain of shallow, narrow trenches. */
  fissure(p: Vector3, dir: Vector3, len: number, w: number) {
    const d = dir.clone().setY(0).normalize(), q = p.clone(), n = Math.min(this.g.perf.tier ? 9 : 5, Math.ceil(len / (w * 2.1)));
    for (let i = 0; i < n; i++) { d.applyAxisAngle(V(0, 1, 0), (Math.random() - 0.5) * 0.9); q.addScaledVector(d, (len / n)); if (Math.abs(this.heightAt(q.x, q.z) - p.y) > 6) break; q.y = this.heightAt(q.x, q.z); this.later.push({ p: q.clone(), r: w * (1.15 - (i / n) * 0.6), d: 0.16 + w * 0.16 * (1 - i / n) }); }
    if (this.later.length > 60) this.later.splice(0, this.later.length - 60);
  }
  private later: { p: Vector3; r: number; d: number }[] = []; private skip = false;
  /** Cracks run outwards over several frames: it looks right and it spreads the cost. */
  update() { this.crack(); this.redraw(); this.g.terrain.update(); }
  private crack() {
    if (!this.g.perf.tier && (this.skip = !this.skip)) return;
    const c = this.later.shift(); if (c) { this.crater(c.p, c.r, c.d); this.g.fx.dust(c.p, 1, 0.8, V(0, 1.4, 0), 'asphalt'); }
  }
  /** The heap being piled up. Its collision goes when most of its rubble has been cleared away. */
  private heap?: Heap;
  /** Lasting heap left by a collapsed section, with matching collision. */
  mound(c: Vector3, r: number, h: number, mat: Mat, tint: RGB, only?: number) {
    const pile: Heap = (this.heap = { n: 0, of: 0, mound: null }); c = V(c.x, this.cut(c.x, c.z), c.z); const n = Math.round(clamp(r * 2.6, 10, this.g.perf.tier > 0 ? 44 : 28)); // later sections heap onto the same spot, not onto each other's tops
    for (let i = 0; i < n; i++) {
      const d = Math.sqrt(this.rng.next()), a = this.rng.range(0, 6.283), y = h * (1 - d) * this.rng.range(0.5, 1.05);
      const q = new Quaternion().setFromAxisAngle(V(this.rng.range(-1, 1), 0.2, this.rng.range(-1, 1)).normalize(), this.rng.range(-0.8, 0.8));
      const wood = mat === 'wood';
      this.rock(V(c.x + Math.cos(a) * d * r, c.y + y, c.z + Math.sin(a) * d * r), q, this.rng.range(0.9, 2.6) * clamp(r / 9, 0.6, 1.3), this.rng.range(0.15, 0.7), only !== undefined ? only : wood ? L.WOOD : this.rng.chance(0.4) ? L.CONCRETE : L.RUBBLE, wood ? [1, 1, 1] : [tint[0] * 0.95, tint[1] * 0.95, tint[2] * 0.95]);
    }
    this.heap = undefined; pile.of = pile.n; if (!pile.n) return; const seg = 12, pts: number[] = [];
    for (let i = 0; i < seg; i++) { const a = (i / seg) * 6.283; pts.push(c.x + Math.cos(a) * r, c.y - 0.1, c.z + Math.sin(a) * r); pts.push(c.x + Math.cos(a) * r * 0.45, c.y + h * 0.55, c.z + Math.sin(a) * r * 0.45); }
    const heap = hull(new Float32Array(pts));
    if (!heap) return;
    const m: Mound = { x: c.x, y: c.y, z: c.z, r, h, c: this.g.phys.own(this.g.phys.world.createCollider(heap.setCollisionGroups(GROUPS.static).setFriction(0.9)), { type: 'ground', ref: 'mound' }) };
    pile.mound = m; this.mounds.push(m); this.heapCells(m, (k) => { const l = this.heaps.get(k); if (l) l.push(m); else this.heaps.set(k, [m]); });
    this.unbury(m);
    if (this.mounds.length > 40) { // the furthest one stops being solid
      const p = this.g.player.pos; let far = 0, best = -1; this.mounds.forEach((q, i) => { const d = (q.x - p.x) ** 2 + (q.z - p.z) ** 2; if (d > best) { best = d; far = i; } });
      this.flatten(this.mounds[far]);
    }
  }
  /** Whoever is where a heap comes down is thrown clear by it, not left inside. */
  private unbury(m: Mound) {
    for (const n of this.g.combat.npcs) {
      const R = n.ragdoll?.bodies, q = R ? R[0].translation() : n.pos, x = q.x - m.x, z = q.z - m.z, l = Math.hypot(x, z); if (l > m.r + 1) continue;
      let up = this.heapAt(q.x, q.z) - q.y; for (const b of R ?? []) { const t = b.translation(); up = Math.max(up, this.heapAt(t.x, t.z) + 0.15 - t.y); } if (!(up > 0.1)) continue;
      const out = l > 0.1 ? 3 / l : 0, v = V(x * out, R ? 1.5 : Math.min(8, Math.sqrt(20 * up) + 1.5), z * out); if (!R) { if (n.down) continue; n.pos.y += up; this.g.combat.knock(n, v); continue; }
      // A limp body has no way out between a heap and the road, and pushing it through would tear it apart: it comes to lie on top
      for (const b of R) { const t = b.translation(); b.setTranslation({ x: t.x, y: t.y + up, z: t.z }, true); b.setLinvel(v, true); b.setAngvel({ x: 0, y: 0, z: 0 }, true); }
    }
  }
  /** A heap stops being solid, for the feet and for the physics alike. */
  flatten(o: Mound) {
    const i = this.mounds.indexOf(o); if (i < 0) return; this.mounds.splice(i, 1); this.g.phys.removeCollider(o.c);
    this.heapCells(o, (k) => { const l = this.heaps.get(k)!.filter((q) => q !== o); if (l.length) this.heaps.set(k, l); else this.heaps.delete(k); });
  }
}
