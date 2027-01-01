import { Quaternion, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { Rng, V, clamp, hash2, type Mat } from '../core/util';
import { GROUPS, RAPIER, type Body, type Collider } from '../physics/PhysicsSystem';
import { hull } from 'physx-1';
import type { QuadMesh, RGB } from '../render/GeoWriter';
import { GroundMesh, STREET } from '../render/GroundMesh';
import { L } from '../render/TextureLab';
import type { GroundQuad } from '../city/CityGenerator';
import { SEA, plateAt } from '../world/Atlas';

interface Crater { x: number; z: number; r: number; d: number }
interface Area { x0: number; z0: number; x1: number; z1: number }
/** Ground that can be dug up. Streets are flat and belong to a city sector; strips on a slope, verges and tracks bring their own mesh, the heights of their four corners (x0 z0, x1 z0, x0 z1, x1 z1) and what is painted there, and quads that disappear with them. */
export interface Bed extends GroundQuad { mesh?: QuadMesh; tex?: number[] }
/** How a bed with holes is drawn: the blocks that are bent, each in a slot of its own, and what is left of the flat, packed into as few slots as it takes. */
interface Dug { bx: number; bz: number; coarse: boolean; blocks: Map<number, number>; flats: number[]; readonly count: number }
/** A heap of rubble you can climb: y is the ground it lies on, sunk how far it has still to rise. */
export interface Mound { x: number; y: number; z: number; r: number; h: number; c: Collider; sunk: number; pts: Float32Array }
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
  private ranges = new Map<Bed, Dug>();
  /** Streets by squares of 20 m, and apart from them what lies on top: strips and kerbs. Every blade of grass asks the first one. */
  private grid = new Map<number, Bed[]>(); private over = new Map<number, Bed[]>();
  private rng = new Rng(5);
  /** Every street that has been dug open. One slot is a block of three by three steps. */
  readonly streets: GroundMesh;
  constructor(private g: Game) { this.streets = new GroundMesh(g.cityView.mat, STREET, 54, g.perf.tier ? 9000 : 4000); g.render.scene.add(this.streets.mesh); }

  init() {
    const { city, chunks, cityView } = this.g; this.add(city.ground); this.add(city.beds.map(([c, q, also]) => this.bed(chunks[c], q, also))); this.pave(cityView.rim, cityView.rims);
  }
  /** Makes the quads of a mesh into ground that can be dug up. */
  pave(m: QuadMesh, n = m.quads) { const l: Bed[] = []; for (let q = 0; q < n; q++) l.push(this.bed(m, q)); this.add(l); }
  private bed(mesh: QuadMesh, q: number, also?: number[]): Bed {
    const k = mesh.corners(q), P = k.p, x0 = Math.min(P[0], P[3], P[6], P[9]), x1 = Math.max(P[0], P[3], P[6], P[9]), z0 = Math.min(P[2], P[5], P[8], P[11]), z1 = Math.max(P[2], P[5], P[8], P[11]), y = [0, 0, 0, 0], tex = new Array<number>(8).fill(0);
    for (let i = 0; i < 4; i++) { const o = +(P[i * 3] > (x0 + x1) / 2) + 2 * +(P[i * 3 + 2] > (z0 + z1) / 2); y[o] = P[i * 3 + 1]; tex[o * 2] = k.uv[i * 2]; tex[o * 2 + 1] = k.uv[i * 2 + 1]; }
    return { x0, x1, z0, z1, chunk: -1, q, layer: k.layer, c: k.c, uv: [0, 0, 0, 0], rot: false, mesh, y, tex, also };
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
  take(list: Bed[]) { const s = new Set(list); for (const q of list) { this.fold(q); this.coarse.delete(q); this.bent.delete(q); this.late.delete(q); this.cellsOf(q, (k) => { const G = q.y ? this.over : this.grid, l = G.get(k)?.filter((x) => !s.has(x)); if (l?.length) G.set(k, l); else G.delete(k); }); } }
  private cellsOf(q: Area, f: (k: number) => void) { for (let a = Math.floor(q.x0 / 20); a <= Math.floor((q.x1 - 1e-3) / 20); a++) for (let b = Math.floor(q.z0 / 20); b <= Math.floor((q.z1 - 1e-3) / 20); b++) f(cell(a, b)); }
  /** Streets that can be dug up. Old craters are cut into them again. */
  add(list: Bed[]) {
    for (const q of list) {
      this.cellsOf(q, (k) => { const G = q.y ? this.over : this.grid, l = G.get(k); if (l) l.push(q); else G.set(k, [q]); });
      if (this.dug(q.x0, q.z0, q.x1, q.z1)) { if (this.away(q) < 70) this.lay(q, null); else this.bent.set(q, null); }
    }
    this.streets.flush();
  }
  /** Height of the walkable ground, damage included. */
  heightAt(x: number, z: number) { const h = this.cut(x, z); return this.mounds.length ? Math.max(h, this.heapAt(x, z)) : h; }
  /** The ground itself with its holes, without the rubble lying on it. */
  cut(x: number, z: number) { const b = this.g.terrain.base(x, z); return b + (this.craters.length ? this.dentAt(x, z) : 0); }
  readonly mounds: Mound[] = []; private heaps = new Map<string, Mound[]>();
  private heapCells(m: Mound, f: (k: string) => void) { for (let a = Math.floor((m.x - m.r) / 16); a <= Math.floor((m.x + m.r) / 16); a++) for (let b = Math.floor((m.z - m.r) / 16); b <= Math.floor((m.z + m.r) / 16); b++) f(`${a},${b}`); }
  private heapAt(x: number, z: number) {
    const l = this.heaps.get(`${Math.floor(x / 16)},${Math.floor(z / 16)}`); if (!l) return -Infinity; let top = -Infinity;
    for (const m of l) { const d = Math.hypot(x - m.x, z - m.z) / (m.r * 0.966); if (d < 1) top = Math.max(top, m.y - m.sunk + (d < 0.45 ? m.h * 0.55 : m.h * 0.55 - ((d - 0.45) / 0.55) * (m.h * 0.55 + 0.1))); }
    return top;
  }
  private near = new Map<number, Crater[]>();
  /** Whether any crater reaches into this rectangle. */
  private dug(x0: number, z0: number, x1: number, z1: number) {
    if (this.craters.length) for (let a = Math.floor(x0 / 16); a <= Math.floor(x1 / 16); a++) for (let b = Math.floor(z0 / 16); b <= Math.floor(z1 / 16); b++) for (const c of this.near.get(cell(a, b)) ?? NONE) if (c.x + c.r * 1.35 > x0 && c.x - c.r * 1.35 < x1 && c.z + c.r * 1.35 > z0 && c.z - c.r * 1.35 < z1) return true;
    return false;
  }
  /** How far the ground has been pushed down here, or up at the rim of a hole. */
  dentAt(x: number, z: number) {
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
    const l = this.grid.get(cell(Math.floor(x / 20), Math.floor(z / 20)));
    const q = l?.find((g) => x >= g.x0 && x < g.x1 && z >= g.z0 && z < g.z1);
    return q?.layer ?? (plateAt(x, z) ? L.ASPHALT : this.g.terrain.layerAt(x, z));
  }
  /** Strips laid on top of the ground in this rectangle: roads, pavements, tracks. */
  strips(a: Area, but?: Bed) { const l = new Set<Bed>(); this.cellsOf(a, (k) => { for (const q of this.over.get(k) ?? []) if (!q.kerb && q !== but && q.x1 > a.x0 && q.x0 < a.x1 && q.z1 > a.z0 && q.z0 < a.z1) l.add(q); }); return [...l]; }
  /** What lies well under a strip is drawn a little lower, or it would come up through the holes in it. */
  tuck(l: Bed[], x: number, z: number, m = 0.8) { if (!l.length) return 0; const on = (a: number, b: number) => l.some((q) => a >= q.x0 && a <= q.x1 && b >= q.z0 && b <= q.z1); return on(x - m, z - m) && on(x + m, z - m) && on(x - m, z + m) && on(x + m, z + m) ? 0.3 : 0; }

  /** Whether a road or a pavement has been laid over the country here. */
  paved(x: number, z: number) { const l = this.bedAt(x, z)?.layer; return l !== undefined && l !== L.GRASS && l !== L.SAND; }
  private bedAt(x: number, z: number) { return this.over.get(cell(Math.floor(x / 20), Math.floor(z / 20)))?.find((g) => !g.kerb && x >= g.x0 && x < g.x1 && z >= g.z0 && z < g.z1); }
  /** An old crater close enough to be dug deeper instead of opening a new one beside it. */
  private at(p: Vector3, r: number) { const m = Math.max(8, r) * 0.55; let found: Crater | undefined; for (let a = Math.floor((p.x - m) / 16); a <= Math.floor((p.x + m) / 16); a++) for (let b = Math.floor((p.z - m) / 16); b <= Math.floor((p.z + m) / 16); b++) for (const c of this.near.get(cell(a, b)) ?? NONE) if (Math.hypot(c.x - p.x, c.z - p.z) < Math.max(c.r, r) * 0.55) found ??= c; return found; }
  /** Streets whose drawing, and tiles whose collision, no longer match their craters. A hard clap digs twenty holes into the same street: each is redrawn once, and only where it changed. */
  private bent = new Map<Bed, Area | null>(); private hollow = new Set<string>();
  /** Streets that found no room: they keep the drawing they had and are tried again. */
  private late = new Set<Bed>(); private beat = 0;
  /** Streets drawn with fewer triangles because they are far away and room is scarce. */
  private coarse = new Set<Bed>(); private round: IterableIterator<Bed> | null = null;
  private away(q: Area) { const p = this.g.player.pos; return Math.hypot(Math.max(0, q.x0 - p.x, p.x - q.x1), Math.max(0, q.z0 - p.z, p.z - q.z1)); }
  /** Draws a street, more coarsely if there is no room for it otherwise, and remembers it for later if even that fails. */
  private lay(q: Bed, a: Area | null) { this.late.delete(q); let n = this.remesh(q, a); if (n < 0 && !this.coarse.has(q)) { this.coarse.add(q); n = this.remesh(q, null); if (n < 0) this.coarse.delete(q); } if (n < 0) this.late.add(q); return n; }
  private redraw() {
    const hi = this.g.perf.tier > 0; let left = hi ? 9000 : 3600; // corners a frame can afford
    for (const [q, a] of this.bent) { this.bent.delete(q); const n = this.lay(q, a); left -= Math.max(60, n); if (left <= 0) break; }
    let n = hi ? 2 : 1; for (const k of this.hollow) { this.hollow.delete(k); const old = this.tiles.get(k); if (!old) continue; const [x, z] = k.split(',').map(Number); this.g.phys.removeCollider(old); this.tiles.set(k, this.tileMesh(x, z)); this.raise(x, z, x + TILE, z + TILE); if (--n <= 0) break; }
    if (this.late.size && ++this.beat % 6 === 0) { let near: Bed | null = null, d = Infinity; for (const q of this.late) { const e = this.away(q); if (e < d) { d = e; near = q; } } if (near) this.lay(near, null); }
    // After an hour of digging the holes would fill the whole store
    if (this.bent.size) return; const M = this.streets, load = M.used / M.slots, full = load > 0.5, far = (hi ? 110 : 70) * (load > 0.8 ? 0.45 : load > 0.7 ? 0.65 : 1);
    for (let i = 0; i < 6; i++) { const o = (this.round ??= this.ranges.keys()).next(); if (o.done) { this.round = null; return; } const q = o.value, d = this.away(q), was = this.coarse.has(q); if (was ? d < far * 0.7 && load < 0.85 : full && d > far) { if (was) this.coarse.delete(q); else this.coarse.add(q); this.bent.set(q, null); return; } }
  }
  crater(p: Vector3, r: number, depth: number, apart = false) {
    r = clamp(r, 0.8, 7); depth = clamp(depth, 0.1, 1.3);
    if (this.g.terrain.base(p.x, p.z) < SEA) return;
    const near = apart ? undefined : this.at(p, r); this.g.coop?.hole(p, r, depth, !near);
    if (near) { near.d = Math.min(1.5, near.d + depth * 0.35); near.r = Math.min(8, Math.max(near.r, r) * 1.06); } else this.craters.push({ x: p.x, z: p.z, r, d: depth });
    const c = near ?? this.craters[this.craters.length - 1], on = this.bedAt(p.x, p.z); this.mark(c); if (this.still && Math.hypot(p.x - this.g.player.pos.x, p.z - this.g.player.pos.z) > 160) return;
    // Broken slabs thrust up around the rim
    const n = Math.round(8 + r * 3.2), layer = on?.layer ?? this.layerAt(p.x, p.z);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.283 + this.rng.range(-0.2, 0.2), d = r * this.rng.range(0.82, 1.12), x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d;
      const tilt = new Quaternion().setFromAxisAngle(V(Math.sin(a), 0, -Math.cos(a)), this.rng.range(-0.55, -0.1)).multiply(new Quaternion().setFromAxisAngle(V(0, 1, 0), this.rng.range(0, 6)));
      this.rock(V(x, this.cut(x, z) + 0.02, z), tilt, Math.min(0.62, 0.12 + r * this.rng.range(0.07, 0.17)), 0.07 + r * 0.012, layer === L.GRASS || layer === L.DIRT || layer === L.LITTER ? L.DIRT : layer === L.SAND || layer === L.REDROCK ? L.REDROCK : L.ASPHALT, [1, 1, 1]);
    }
  }
  private still = false;
  /** A hole that was already there when a friend joined. Where both have one, the larger one counts. */
  share(x: number, z: number, r: number, d: number) {
    const c = this.craters.find((q) => Math.hypot(q.x - x, q.z - z) < 0.6); if (c) { if (r > c.r + 0.05 || d > c.d + 0.05) { c.r = Math.max(c.r, r); c.d = Math.max(c.d, d); this.mark(c); } return; }
    this.still = true; const n = this.craters.length; this.crater(V(x, this.heightAt(x, z), z), r, d, true); this.still = false; const o = this.craters[n]; if (o && (r > o.r || d > o.d)) { o.r = r; o.d = d; this.mark(o); } // one that had grown is larger than any new one
  }
  /** Everything a crater reaches has to be drawn and made solid again. An old hole that grows does so around its own middle. */
  private mark(c: Crater) {
    const R = c.r * 1.4, A: Area = { x0: c.x - R, z0: c.z - R, x1: c.x + R, z1: c.z + R }; for (let a = Math.floor(A.x0 / 16); a <= Math.floor(A.x1 / 16); a++) for (let b = Math.floor(A.z0 / 16); b <= Math.floor(A.z1 / 16); b++) { const k = cell(a, b), l = this.near.get(k); if (!l) this.near.set(k, [c]); else if (!l.includes(c)) l.push(c); }
    if (!plateAt(c.x, c.z) || !plateAt(A.x0, A.z0) || !plateAt(A.x1, A.z0) || !plateAt(A.x0, A.z1) || !plateAt(A.x1, A.z1)) this.g.terrain.crater(c.x, c.z, R);
    this.cellsOf(A, (k) => { for (const G of [this.grid, this.over]) for (const q of G.get(k) ?? []) if (q.x1 > A.x0 && q.x0 < A.x1 && q.z1 > A.z0 && q.z0 < A.z1) { const o = this.bent.get(q); if (o) { o.x0 = Math.min(o.x0, A.x0); o.z0 = Math.min(o.z0, A.z0); o.x1 = Math.max(o.x1, A.x1); o.z1 = Math.max(o.z1, A.z1); } else if (o === undefined) this.bent.set(q, { ...A }); } });
    for (let a = Math.floor(A.x0 / TILE); a <= Math.floor(A.x1 / TILE); a++) for (let b = Math.floor(A.z0 / TILE); b <= Math.floor(A.z1 / TILE); b++) { const k = `${a * TILE},${b * TILE}`; if (this.tiles.has(k)) this.hollow.add(k); }
  }
  /** Gives the slots of a street back. on: its flat picture returns. */
  private fold(q: Bed, on = false) { const d = this.ranges.get(q); if (!d) return; for (const s of d.blocks.values()) this.streets.give(s); for (const s of d.flats) this.streets.give(s); this.ranges.delete(q); if (on) { const m = q.mesh ?? this.g.chunks[q.chunk]; m.toggle(q.q, 1, true); for (const i of q.also ?? []) m.toggle(i, 1, true); } }
  /** Makes room for a street near the player: first the furthest ones lose detail, then they are drawn whole again until he comes back. */
  private spare(q: Bed, need: number) {
    const M = this.streets, d = this.away(q) + 12, l = [...this.ranges.keys()].filter((o) => o !== q && this.away(o) > d).sort((a, b) => this.away(b) - this.away(a));
    for (const o of l) { if (M.left >= need) return true; if (!this.coarse.has(o) && this.away(o) > 30) { this.coarse.add(o); this.remesh(o, null, false); } }
    for (const o of l) { if (M.left >= need) return true; this.fold(o, true); this.late.add(o); } return M.left >= need;
  }
  /** Draws a street with its holes, all of it or only the part inside a. Returns how many corners that took, or -1 if there was no room; then everything stays as it was. */
  private remesh(q: Bed, area: Area | null, push = true): number {
    const M = this.streets, far = this.coarse.has(q), old = this.ranges.get(q), fresh = !old || old.coarse !== far, w = q.x1 - q.x0, d = q.z1 - q.z0, size = far ? 4.2 : 2.1;
    const bx = fresh ? Math.max(1, Math.round(w / size)) : old.bx, bz = fresh ? Math.max(1, Math.round(d / size)) : old.bz, nx = bx * 3, nz = bz * 3, dx = w / nx, dz = d / nz, all = fresh || !area, at = (v: number, n: number) => clamp(Math.floor(v * n), 0, n - 1);
    const i0 = all ? 0 : at((area!.x0 - q.x0) / w, bx), i1 = all ? bx - 1 : at((area!.x1 - q.x0) / w, bx), j0 = all ? 0 : at((area!.z0 - q.z0) / d, bz), j1 = all ? bz - 1 : at((area!.z1 - q.z0) / d, bz), W = (i1 - i0 + 1) * 3 + 1, T = (j1 - j0 + 1) * 3 + 1;
    if (this.H.length < W * T) this.H = new Float64Array(W * T); const H = this.H; for (let j = 0; j < T; j++) for (let i = 0; i < W; i++) H[j * W + i] = this.dentAt(q.x0 + (i0 * 3 + i) * dx, q.z0 + (j0 * 3 + j) * dz);
    // Only blocks that are bent get small triangles; the rest stays as few and as large as it can be
    const had = fresh ? null : old.blocks, todo: number[] = []; let more = 0;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const k = j * bx + i; let on = !!had?.has(k); const was = on; for (let b = 0; b < 4 && !on; b++) for (let a = 0; a < 4; a++) if (H[((j - j0) * 3 + b) * W + (i - i0) * 3 + a] !== 0) { on = true; break; } if (on) { todo.push(k); if (!was) more++; } }
    if (!old && !todo.length) return 0; const bent = new Set(todo), flat: number[][] = [];
    if (fresh || more) { let above: number[][] = []; for (let j = 0; j < bz; j++) { const row: number[][] = []; for (let i = 0; i < bx; i++) { const on = (x: number) => bent.has(j * bx + x) || !!had?.has(j * bx + x); if (on(i)) continue; const a = i; while (i + 1 < bx && !on(i + 1)) i++; const up = above.find((o) => o[0] === a && o[2] === i + 1); if (up) { up[3] = j + 1; row.push(up); } else { const o = [a, j, i + 1, j + 1]; flat.push(o); row.push(o); } } above = row; } }
    const fit = q.kerb ? 3 : 9, plain = fresh || more ? Math.ceil(flat.length / fit) : old.flats.length, own = old ? old.flats.length + (fresh ? old.blocks.size : 0) : 0, need = more + plain - own;
    if (need > M.left) return push && this.spare(q, need) ? this.remesh(q, area, false) : -1;
    // From here on nothing can fail
    if (!old) { const m = q.mesh ?? this.g.chunks[q.chunk]; m.hide(q.q); for (const i of q.also ?? []) m.hide(i); } else if (fresh) this.fold(q);
    const s: Dug = fresh ? { bx, bz, coarse: far, blocks: new Map(), flats: [], get count() { return (this.blocks.size + this.flats.length) * 54; } } : old; if (fresh) this.ranges.set(q, s); while (s.flats.length > plain) M.give(s.flats.pop()!); // what is counted as free has to be free before the blocks ask for it
    const kerb = q.kerb, [nor, tint, uv, data] = M.at, P = M.pos, t = q.tex, u4 = q.uv, y = q.y, c = q.c, over = q.kerb ? [] : y ? this.strips(q, q).filter((o) => o.y![0] > y[0] + 0.01 || o.y![3] > y[3] + 0.01) : this.strips(q); let v = 0, top = -99;
    const put = (fx: number, fz: number, h: number, low: number, n: Vector3) => {
      const a = (1 - fx) * (1 - fz), b = fx * (1 - fz), e = (1 - fx) * fz, g = fx * fz, Y = h - low + (y && !kerb ? y[0] * a + y[1] * b + y[2] * e + y[3] * g + Math.min(0.05, Math.abs(h) * 0.4) : 0), dirt = 1 - clamp(-h * 1.6, 0, 0.55); if (Y > top) top = Y;
      P[v * 3] = q.x0 + w * fx; P[v * 3 + 1] = Y; P[v * 3 + 2] = q.z0 + d * fz; nor[v * 4] = n.x * 127; nor[v * 4 + 1] = n.y * 127; nor[v * 4 + 2] = n.z * 127;
      if (t) { uv[v * 2] = t[0] * a + t[2] * b + t[4] * e + t[6] * g; uv[v * 2 + 1] = t[1] * a + t[3] * b + t[5] * e + t[7] * g; } else { uv[v * 2] = u4[0] + (u4[2] - u4[0]) * (q.rot ? fz : fx); uv[v * 2 + 1] = u4[1] + (u4[3] - u4[1]) * (q.rot ? fx : 1 - fz); }
      for (let k = 0; k < 3; k++) tint[v * 4 + k] = Math.min(255, c[k] * dirt * 127); tint[v * 4 + 3] = 0; data[v * 4] = q.layer; data[v * 4 + 1] = data[v * 4 + 2] = data[v * 4 + 3] = 0; v++;
    };
    const alongX = w > d, up = V(0, 1, 0), side = [alongX ? V(0, 0, -1) : V(-1, 0, 0), up, alongX ? V(0, 0, 1) : V(1, 0, 0)];
    /** A kerb is three narrow strips: up one side, across and down the other. u0 and u1 lie along it, h is the ground at both ends. */
    const rib = (u0: number, u1: number, h0: number, h1: number) => { for (let r = 0; r < 3; r++) { const a = r < 2 ? 0 : 1, b = r ? 1 : 0, H0 = r ? kerb! : 0, H1 = r < 2 ? kerb! : 0, p = (u: number, x: number, h: number) => (alongX ? put(u, x, h, 0, side[r]) : put(x, u, h, 0, side[r])); p(u0, a, h0 + H0); p(u0, b, h0 + H1); p(u1, a, h1 + H0); p(u1, a, h1 + H0); p(u0, b, h0 + H1); p(u1, b, h1 + H1); } };
    const n = this.n, lean = V(y ? (y[0] - y[1]) / w : 0, 1, y ? (y[0] - y[2]) / d : 0).normalize(), L16 = this.L16; let done = 0;
    for (const k of todo) {
      const i = k % bx, j = (k - i) / bx; let slot = s.blocks.get(k); if (slot === undefined) s.blocks.set(k, (slot = M.take())); v = slot * 54; top = -99; done += 54; if (kerb) { for (let a = 0; a < 3; a++) { const u = alongX ? i * 3 + a : j * 3 + a, t = alongX ? nx : nz, h = (e: number) => (alongX ? H[(i - i0) * 3 + a + e] : H[((j - j0) * 3 + a + e) * W]); rib(u / t, (u + 1) / t, h(0), h(1)); } M.blank(slot, 54); M.wrote(slot, top); continue; } const o = (j - j0) * 3 * W + (i - i0) * 3;
      for (let b = 0; b < 4; b++) for (let a = 0; a < 4; a++) L16[b * 4 + a] = this.tuck(over, q.x0 + (i * 3 + a) * dx, q.z0 + (j * 3 + b) * dz);
      for (let b = 0; b < 3; b++) for (let a = 0; a < 3; a++) {
        const p = o + b * W + a, A = H[p], B = H[p + 1], C = H[p + W], D = H[p + W + 1], X = (i * 3 + a) / nx, X1 = (i * 3 + a + 1) / nx, Z = (j * 3 + b) / nz, Z1 = (j * 3 + b + 1) / nz, l = b * 4 + a;
        n.set((A - B) / dx + lean.x / lean.y, 1, (A - C) / dz + lean.z / lean.y).normalize(); put(X, Z, A, L16[l], n); put(X, Z1, C, L16[l + 4], n); put(X1, Z, B, L16[l + 1], n);
        n.set((C - D) / dx + lean.x / lean.y, 1, (B - D) / dz + lean.z / lean.y).normalize(); put(X1, Z, B, L16[l + 1], n); put(X, Z1, C, L16[l + 4], n); put(X1, Z1, D, L16[l + 5], n);
      }
      M.wrote(slot, top);
    }
    if (fresh || more) {
      while (s.flats.length < plain) s.flats.push(M.take());
      for (let f = 0; f < plain; f++) { const slot = s.flats[f]; v = slot * 54; top = -99; for (let i = f * fit; i < Math.min(flat.length, f * fit + fit); i++) { const [a, b, e, g] = flat[i]; if (kerb) { if (alongX) rib(a / bx, e / bx, 0, 0); else rib(b / bz, g / bz, 0, 0); continue; } const X = a / bx, Z = b / bz, X1 = e / bx, Z1 = g / bz; put(X, Z, 0, 0, lean); put(X, Z1, 0, 0, lean); put(X1, Z, 0, 0, lean); put(X1, Z, 0, 0, lean); put(X, Z1, 0, 0, lean); put(X1, Z1, 0, 0, lean); } done += 54; if (v < (slot + 1) * 54) M.blank(slot, v - slot * 54); M.wrote(slot, top); }
    }
    return done;
  }
  /** Dug ground is a sheet with nothing under it, where flat ground is a slab four metres thick: a heavy floor plate that lands hard, or is pressed by the heap on top, can get its middle through the sheet, and from there it falls out of the world. Loose pieces are looked at every third frame and put back on top while they are still just under it. */
  private turn = 0;
  catch() {
    const A = this.g.destruct.debris; this.turn = (this.turn + 1) % 3;
    for (let i = this.turn; i < A.length; i += 3) { const d = A[i], b = d.body; if (d.held || b.isSleeping()) continue; const t = b.translation(); if (t.y > 12) continue; const e = this.cut(t.x, t.z) - t.y; if (e < 0.2 || e > 2) continue; const v = b.linvel(); b.setTranslation({ x: t.x, y: t.y + e + 0.06, z: t.z }, true); if (v.y < 0) b.setLinvel({ x: v.x * 0.7, y: 0, z: v.z * 0.7 }, true); }
  }
  /** The ground here has just changed shape. What lies where the rim of a hole came up is taken along: left below the new surface it would fall out of the world. */
  raise(x0: number, z0: number, x1: number, z1: number) {
    const { phys } = this.g, c = { x: (x0 + x1) / 2, z: (z0 + z1) / 2 }, y = this.cut(c.x, c.z), up: [Body, number][] = [];
    phys.world.intersectionsWithShape({ x: c.x, y, z: c.z }, { x: 0, y: 0, z: 0, w: 1 }, new RAPIER.Cuboid((x1 - x0) / 2, 4, (z1 - z0) / 2), (q) => { const b = q.parent(); if (b?.isDynamic()) { const t = b.translation(), e = this.cut(t.x, t.z) + 0.06 - t.y; if (e > 0 && e < 1) up.push([b, e]); } return true; }, undefined, undefined, undefined, undefined, (q) => !!q.parent()?.isDynamic());
    for (const [b, e] of up) { const t = b.translation(), v = b.linvel(); if (t.y >= this.cut(t.x, t.z)) continue; b.setTranslation({ x: t.x, y: t.y + e, z: t.z }, true); if (v.y < 0) b.setLinvel({ x: v.x, y: 0, z: v.z }, true); }
  }
  private H = new Float64Array(0); private L16 = new Float64Array(16); private n = V();
  /** Lets the browser compile the digging before the first fist lands. */
  warm() { for (let i = 0; i < 4; i++) this.g.phys.removeCollider(this.tileMesh(0, 0)); }
  private tileMesh(x: number, z: number): Collider {
    const n = 30, vs = new Float32Array((n + 1) * (n + 1) * 3), ix = new Uint32Array(n * n * 6);
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const k = (j * (n + 1) + i) * 3, px = x + (i * TILE) / n, pz = z + (j * TILE) / n; vs[k] = px; vs[k + 1] = this.cut(px, pz); vs[k + 2] = pz; }
    let k = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i, c = a + n + 1; ix[k++] = a; ix[k++] = c; ix[k++] = a + 1; ix[k++] = a + 1; ix[k++] = c; ix[k++] = c + 1; }
    return this.g.phys.own(this.g.phys.world.createCollider(RAPIER.ColliderDesc.trimesh(vs, ix, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES).setCollisionGroups(GROUPS.static).setFriction(0.9)), { type: 'ground', ref: null });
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
  update(dt: number) { this.crack(); this.redraw(); this.streets.around(this.g.player.pos, this.g.render.shade); this.streets.flush(); this.g.terrain.update(); this.rise(dt); this.catch(); }
  private crack() {
    if (!this.g.perf.tier && (this.skip = !this.skip)) return;
    const c = this.later.shift(); if (c) { this.crater(c.p, c.r, c.d); this.g.fx.dust(c.p, 1, 0.8, V(0, 1.4, 0), 'asphalt'); }
  }
  /** The heap being piled up. Its collision goes when most of its rubble has been cleared away. */
  private heap?: Heap;
  /** Lasting heap left by a collapsed section, with matching collision. Nothing is piled up where the player stands: a heap that would reach him becomes two smaller ones to either side. */
  mound(c: Vector3, r: number, h: number, mat: Mat, tint: RGB, only?: number) {
    const p = this.g.player.pos, free = 2 + Math.max(0, this.g.scaling.scale - 1), x = c.x - p.x, z = c.z - p.z, d = Math.hypot(x, z); if (d >= r + free || Math.abs(p.y - c.y) > h + 4) { this.heapUp(c, r, h, mat, tint, only); return; }
    const a = d > 0.05 ? Math.atan2(z, x) : this.rng.range(0, 6.283); for (const s of [1, -1]) { const R = (r + s * d - free) / 2; if (R > 1.4) this.heapUp(V(p.x + Math.cos(a) * s * (R + free), c.y, p.z + Math.sin(a) * s * (R + free)), R, (h * R) / r, mat, tint, only); }
  }
  private heapUp(c: Vector3, r: number, h: number, mat: Mat, tint: RGB, only?: number) {
    const pile: Heap = (this.heap = { n: 0, of: 0, mound: null }); c = V(c.x, this.cut(c.x, c.z), c.z); const n = Math.round(clamp(r * 2.6, 10, this.g.perf.tier > 0 ? 44 : 28)); // later sections heap onto the same spot, not onto each other's tops
    for (let i = 0; i < n; i++) {
      const d = Math.sqrt(this.rng.next()), a = this.rng.range(0, 6.283), y = h * (1 - d) * this.rng.range(0.5, 1.05);
      const q = new Quaternion().setFromAxisAngle(V(this.rng.range(-1, 1), 0.2, this.rng.range(-1, 1)).normalize(), this.rng.range(-0.8, 0.8));
      const wood = mat === 'wood';
      this.rock(V(c.x + Math.cos(a) * d * r, c.y + y, c.z + Math.sin(a) * d * r), q, this.rng.range(0.9, 2.6) * clamp(r / 9, 0.6, 1.3), this.rng.range(0.15, 0.7), only !== undefined ? only : wood ? L.WOOD : this.rng.chance(0.4) ? L.CONCRETE : L.RUBBLE, wood ? [1, 1, 1] : [tint[0] * 0.95, tint[1] * 0.95, tint[2] * 0.95]);
    }
    this.heap = undefined; pile.of = pile.n; if (!pile.n) return; const seg = 12, pts: number[] = [];
    for (let i = 0; i < seg; i++) { const a = (i / seg) * 6.283; pts.push(c.x + Math.cos(a) * r, c.y - 0.1, c.z + Math.sin(a) * r); pts.push(c.x + Math.cos(a) * r * 0.45, c.y + h * 0.55, c.z + Math.sin(a) * r * 0.45); }
    const P = new Float32Array(pts), heap = hull(P); if (!heap) return; const { phys } = this.g, sunk = h * 0.55;
    // It grows out of the street instead of being there at once: whoever lies in the way is carried up with it and never finds himself inside
    const b = phys.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicVelocityBased().setTranslation(0, -sunk, 0));
    const m: Mound = { x: c.x, y: c.y, z: c.z, r, h, sunk, pts: P, c: phys.own(phys.world.createCollider(heap.setCollisionGroups(GROUPS.static).setFriction(0.9), b), { type: 'ground', ref: 'mound' }) };
    pile.mound = m; this.mounds.push(m); this.rising.push(m); this.heapCells(m, (k) => { const l = this.heaps.get(k); if (l) l.push(m); else this.heaps.set(k, [m]); });
    this.unbury(m);
    if (this.mounds.length > 40) { // the furthest one stops being solid
      const p = this.g.player.pos; let far = 0, best = -1; this.mounds.forEach((q, i) => { const d = (q.x - p.x) ** 2 + (q.z - p.z) ** 2; if (d > best) { best = d; far = i; } });
      this.flatten(this.mounds[far]);
    }
  }
  /** Whoever stands where a heap comes down is thrown off his feet. */
  private unbury(m: Mound) {
    for (const n of this.g.combat.npcs) { if (n.ragdoll || n.down) continue; const x = n.pos.x - m.x, z = n.pos.z - m.z, l = Math.hypot(x, z); if (l > m.r || Math.abs(n.pos.y - m.y) > m.h) continue; const out = l > 0.1 ? 3 / l : 0; this.g.combat.knock(n, V(x * out, 2.5, z * out)); }
  }
  readonly rising: Mound[] = [];
  /** Heaps come up at walking pace and slow down at the end, so that nothing on top of them hops. */
  private rise(dt: number) {
    const { phys } = this.g; if (dt > 1e-5) for (let i = this.rising.length - 1; i >= 0; i--) {
      const m = this.rising[i], b = m.c.parent()!; m.sunk = Math.max(0, -b.translation().y); if (m.sunk > 0.015) { b.setLinvel({ x: 0, y: Math.min(3, 0.2 + m.sunk * 5, m.sunk / dt), z: 0 }, true); continue; }
      this.rising.splice(i, 1); m.sunk = 0; const d = hull(m.pts); if (!d) continue; phys.removeBody(b); m.c = phys.own(phys.world.createCollider(d.setCollisionGroups(GROUPS.static).setFriction(0.9)), { type: 'ground', ref: 'mound' });
    }
  }
  /** A heap stops being solid, for the feet and for the physics alike. */
  flatten(o: Mound) {
    const i = this.mounds.indexOf(o); if (i < 0) return; this.mounds.splice(i, 1); const k = this.rising.indexOf(o), b = o.c.parent(); if (k >= 0) this.rising.splice(k, 1); if (b) this.g.phys.removeBody(b); else this.g.phys.removeCollider(o.c);
    this.heapCells(o, (k) => { const l = this.heaps.get(k)!.filter((q) => q !== o); if (l.length) this.heaps.set(k, l); else this.heaps.delete(k); });
  }
}
