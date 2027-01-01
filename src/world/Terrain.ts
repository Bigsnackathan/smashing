import { BufferAttribute, BufferGeometry, Mesh, Sphere, Vector3, type Material } from 'three';
import type { Game } from '../core/Game';
import { V, clamp } from '../core/util';
import { GROUPS, RAPIER, type Collider } from '../physics/PhysicsSystem';
import { SUN } from '../render/Film';
import { GroundMesh, LAND } from '../render/GroundMesh';
import { L } from '../render/TextureLab';
import { SEA, CELL, CELLS, TILE, growTile, hasTile, plateAt, putTile, slope, soil, surface, tileHeights } from './Atlas';
import { NCELLS, type NodeData } from './Baker';
export * from './Atlas';

const N = CELLS, W = N + 1;
/** One drawn ground patch. Only the finest level can be dug open. */
export interface Node { key: string; level: number; a: number; b: number; mesh: Mesh | null; seen: number; asked: boolean }

/** Ground throws a shadow only where it turns its back on the sun. A flat tile never does, so it stays out of the shadow map. */
const steep = (nor: Int8Array) => { for (let i = 0; i < nor.length; i += 4) if (nor[i] * SUN.x + nor[i + 1] * SUN.y + nor[i + 2] * SUN.z < 13) return true; return false; };
/** The ground: heights for everyone, collision near the player, and craters cut into it cell by cell. */
export class Terrain {
  private cols = new Map<string, Collider>(); /** Cells that are dug open, by tile, and the slot each is drawn in: -1 while the tile itself still shows there. */
  private cuts = new Map<string, Map<number, number>>(); readonly fine = new Map<string, Mesh>();
  private g: Game | null = null; private mat!: Material;
  /** Every open cell, in the same paint as the ground around it. */
  land!: GroundMesh; private m = 6;
  attach(g: Game) { this.g = g; }
  use(m: Material) {
    this.mat = m; const hi = this.g!.perf.tier > 0, n = (this.m = hi ? 9 : 6), w = n + 1, I: number[] = []; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const k = j * w + i; I.push(k, k + w, k + 1, k + 1, k + w, k + w + 1); }
    this.land = new GroundMesh(m, LAND, w * w, hi ? 2600 : 1300, I); this.g!.render.scene.add(this.land.mesh);
  }
  /** Height of the drawn surface before any damage. */
  base(x: number, z: number): number { return surface(x, z); }
  normal(x: number, z: number, out = V()) { const n = slope(x, z); return out.set(n[0], n[1], n[2]); }
  layerAt(x: number, z: number) { const n = slope(x, z), s = soil(x, z, surface(x, z), n[1]); return s.rock > 0.5 ? L.REDROCK : s.sand > 0.5 ? L.SAND : s.litter > 0.5 ? L.LITTER : s.soil > 0.5 ? L.DIRT : L.GRASS; }

  /** Puts a tile of ground into the world. */
  show(node: Node, d: NodeData) {
    if (d.tiles) d.tiles.forEach((h, i) => putTile(node.a * 2 + (i & 1), node.b * 2 + (i >> 1), h));
    const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(d.pos, 3)); g.setAttribute('normal', new BufferAttribute(d.nor, 4, true)); g.setAttribute('aTint', new BufferAttribute(d.tint, 4, true)); g.setAttribute('aSplat', new BufferAttribute(d.splat, 4, true)); g.setAttribute('aMix', new BufferAttribute(d.mix, 4, true)); g.setIndex(new BufferAttribute(d.index, 1));
    const s = 240 << node.level; g.boundingSphere = new Sphere(new Vector3((node.a + 0.5) * s, (d.lo + d.hi) / 2, (node.b + 0.5) * s), Math.hypot(s * 0.708, (d.hi - d.lo) / 2 + 6));
    const order = node.level ? null : this.sort(d);
    const m = (node.mesh = new Mesh(g, this.mat)); m.receiveShadow = true; m.userData.top = d.hi; m.userData.order = order; if (order) g.setDrawRange(0, order.dry * 6); m.castShadow = node.level === 0 && steep(d.nor); m.matrixAutoUpdate = false; m.visible = false; this.g!.render.scene.add(m);
    if (node.level) return; this.fine.set(`${node.a},${node.b}`, m); const p = this.g!.player.pos, near = Math.hypot(Math.max(0, node.a * s - p.x, p.x - (node.a + 1) * s), Math.max(0, node.b * s - p.z, p.z - (node.b + 1) * s)) < 130; // its craters: before anyone sees it if that is close by
    for (let i = 0; i < 4; i++) { const a = node.a * 2 + (i & 1), b = node.b * 2 + (i >> 1), c = this.cuts.get(`${a},${b}`); if (c) for (const k of c.keys()) if (near) this.draw(a, b, k); else this.draws.set(`${a},${b},${k}`, [a, b, k]); } this.land.flush();
  }
  /** A tile that is put away gives its slots back. The holes are remembered and drawn again with it. */
  drop(node: Node) {
    if (!node.mesh) return; this.g!.render.scene.remove(node.mesh); node.mesh.geometry.dispose(); node.mesh = null; if (node.level) return; this.fine.delete(`${node.a},${node.b}`);
    for (let i = 0; i < 4; i++) { const c = this.cuts.get(`${node.a * 2 + (i & 1)},${node.b * 2 + (i >> 1)}`); if (c) for (const [k, s] of c) if (s >= 0) { this.land.give(s); c.set(k, -1); } } this.land.flush();
  }
  /** Squares of a fine tile that nobody can see go to the end of its list, where they are not drawn: first what lies under the sea, which is drawn only while the player is in the water, then what the tile does not have because a city stands there. A cell is dug open by its place in the tile, so `at` says where each one went. */
  private sort(d: NodeData) {
    const I = d.index, n = I.length / 6, at = new Uint16Array(n), kind = new Uint8Array(n), J = I.slice(), P = d.pos, count = [0, 0, 0];
    for (let q = 0; q < n; q++) { const o = q * 6, none = I[o] === I[o + 1] && I[o + 3] === I[o + 4]; let y = -99; for (let i = 0; i < 6; i++) y = Math.max(y, P[I[o + i] * 3 + 1]); count[(kind[q] = none ? 2 : y < SEA - 0.3 ? 1 : 0)]++; }
    const to = [0, count[0], count[0] + count[1]]; for (let q = 0; q < n; q++) { const e = (at[q] = to[kind[q]]++) * 6, o = q * 6; for (let i = 0; i < 6; i++) I[e + i] = J[o + i]; }
    return { at, dry: count[0], all: count[0] + count[1] };
  }
  /** Is there anything of this tile to draw? wet: the player is in the water and can see the bottom. */
  seen(m: Mesh, wet: boolean) { const o = m.userData.order as { dry: number; all: number } | null, g = m.geometry; if (!o) return g.index!.count > 0; const n = wet ? o.all : o.dry; g.setDrawRange(0, n * 6); return n > 0; }
  /** Takes one cell out of the drawn tile, or puts it back. */
  private hide(a: number, b: number, cell: number, on = false) {
    const m = this.fine.get(`${a >> 1},${b >> 1}`); if (!m) return; const i = (cell % N) + (a & 1) * N, j = Math.floor(cell / N) + (b & 1) * N, at = m.userData.order.at as Uint16Array, k = at[j * NCELLS + i] * 6, x = m.geometry.index!, I = x.array as Uint32Array, w = NCELLS + 1, v = j * w + i; if (on) I.set([v, v + w, v + 1, v + 1, v + w, v + w + 1], k); else I.fill(0, k, k + 6); x.addUpdateRange(k, 6); x.needsUpdate = true;
    // The edge that hangs down where two tiles meet would stand as a wall in the middle of the hole
    for (const [side, here, t] of [[0, j === 0, i], [1, j === NCELLS - 1, i], [2, i === 0, j], [3, i === NCELLS - 1, j]] as const) { if (!here) continue; const q = at[NCELLS * NCELLS + side * NCELLS + t] * 6, e = side < 2 ? 1 : w, a0 = side === 1 ? NCELLS * w : side === 3 ? NCELLS : 0, c = a0 + t * e, o = c + e, h = w * w + side * w + t; if (on) I.set(side === 0 || side === 3 ? [c, o, h, o, h + 1, h] : [c, h, o, o, h, h + 1], q); else I.fill(0, q, q + 6); x.addUpdateRange(q, 6); }
  }

  private laid = [NaN, 0, 0, 0];
  /** Collision for the tiles within r of the player; at most n new ones per call. Returns true when nothing is missing. */
  solid(p: Vector3, r: number, n: number): boolean {
    const o = this.laid, a0 = Math.floor((p.x - r) / TILE), a1 = Math.floor((p.x + r) / TILE), b0 = Math.floor((p.z - r) / TILE), b1 = Math.floor((p.z + r) / TILE); if (o[0] === a0 && o[1] === a1 && o[2] === b0 && o[3] === b1) return true; // the same tiles as last time, and they are all there
    for (const [k, c] of this.cols) { const [a, b] = k.split(',').map(Number); if (gap(p.x, a) > r * 1.6 || gap(p.z, b) > r * 1.6) { this.g!.phys.removeCollider(c); this.cols.delete(k); this.refill(k); } }
    const list: [number, number, number][] = []; let rows = 1, late = false; for (let a = a0; a <= a1; a++) for (let b = b0; b <= b1; b++) if (!this.cols.has(`${a},${b}`)) { if (n === 1 && Math.max(gap(p.x, a), gap(p.z, b)) > 12 && !hasTile(a, b)) { if (rows > 0) { rows = 0; growTile(a, b, 6); } late = true; } else if (!this.empty(a, b)) list.push([Math.hypot(gap(p.x, a), gap(p.z, b)), a, b]); }
    list.sort((x, y) => x[0] - y[0]); for (const [, a, b] of list.slice(0, n)) this.collide(a, b, n > 1); const done = !late && list.length <= n; o[0] = done ? a0 : NaN; o[1] = a1; o[2] = b0; o[3] = b1; return done;
  }
  private none = new Map<string, boolean>();
  /** Tiles of open sea or wholly under a city need no ground of their own. */
  private empty(a: number, b: number) {
    const k = `${a},${b}`; let e = this.none.get(k); if (e === undefined) { const x = a * TILE, z = b * TILE, c = plateAt(x + 0.1, z + 0.1); e = (!!c && plateAt(x + TILE - 0.1, z + TILE - 0.1) === c && plateAt(x + TILE - 0.1, z + 0.1) === c && plateAt(x + 0.1, z + TILE - 0.1) === c) || !tileHeights(a, b).some((h) => h > -8.9); this.none.set(k, e); } return e;
  }
  /** Collision of the cells that have been dug open, apart from the tile itself: a new hole then costs one cell and not the whole tile. */
  private pits = new Map<string, Map<number, Collider>>();
  private refill(key: string) { const l = this.pits.get(key); if (l) for (const c of l.values()) this.g!.phys.removeCollider(c); this.pits.delete(key); }
  private mesh(P: Float32Array, I: Uint32Array) { return this.g!.phys.own(this.g!.phys.world.createCollider(RAPIER.ColliderDesc.trimesh(P, I, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES).setCollisionGroups(GROUPS.static).setFriction(0.95)), { type: 'ground', ref: null }); }
  /** Collision of one tile without its open cells. now: those are made solid at once too, instead of a few a frame. */
  private collide(a: number, b: number, now: boolean) {
    const key = `${a},${b}`, H = tileHeights(a, b), cut = this.cuts.get(key), x0 = a * TILE, z0 = b * TILE, P = new Float32Array(W * W * 3), I: number[] = [], old = this.cols.get(key); if (old) { this.g!.phys.removeCollider(old); this.cols.delete(key); }
    for (let j = 0, k = 0; j <= N; j++) for (let i = 0; i <= N; i++) { P[k++] = x0 + i * CELL; P[k++] = H[j * W + i]; P[k++] = z0 + j * CELL; }
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const v = j * W + i; if (cut?.has(j * N + i) || H[v] === 0 && H[v + W + 1] === 0 && plateAt(x0 + (i + 0.5) * CELL, z0 + (j + 0.5) * CELL)) continue; I.push(v, v + W, v + 1, v + 1, v + W, v + W + 1); }
    if (I.length) this.cols.set(key, this.mesh(P, new Uint32Array(I)));
    if (cut) for (const k of cut.keys()) if (!this.pits.get(key)?.has(k)) { if (now) this.pit(a, b, k); else this.jobs.set(`${key},${k}`, [a, b, k]); }
  }
  private pit(a: number, b: number, k: number) {
    const key = `${a},${b}`, m = 8, x0 = a * TILE + (k % N) * CELL, z0 = b * TILE + Math.floor(k / N) * CELL, P = new Float32Array((m + 1) * (m + 1) * 3), I = new Uint32Array(m * m * 6); let q = 0, l = this.pits.get(key); if (!l) this.pits.set(key, (l = new Map()));
    for (let y = 0; y <= m; y++) for (let x = 0; x <= m; x++) { const px = x0 + (x / m) * CELL, pz = z0 + (y / m) * CELL; P[q++] = px; P[q++] = this.g!.ground.cut(px, pz); P[q++] = pz; }
    q = 0; for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) { const o = y * (m + 1) + x; I[q++] = o; I[q++] = o + m + 1; I[q++] = o + 1; I[q++] = o + 1; I[q++] = o + m + 1; I[q++] = o + m + 2; }
    const old = l.get(k); if (old) this.g!.phys.removeCollider(old); l.set(k, this.mesh(P, I));
  }
  /** Cells waiting to be dug and cells waiting to be drawn: tile and cell. */
  private jobs = new Map<string, [a: number, b: number, cell: number]>(); private draws = new Map<string, [a: number, b: number, cell: number]>(); private open = new Map<string, [number, number]>();
  /** Opens every cell a crater touches. */
  crater(x: number, z: number, R: number) {
    for (let a = Math.floor((x - R) / TILE); a <= Math.floor((x + R) / TILE); a++) for (let b = Math.floor((z - R) / TILE); b <= Math.floor((z + R) / TILE); b++) {
      const key = `${a},${b}`, x0 = a * TILE, z0 = b * TILE, f = (v: number) => clamp(Math.floor(v / CELL), 0, N - 1), i0 = f(x - R - x0), i1 = f(x + R - x0), j0 = f(z - R - z0), j1 = f(z + R - z0);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { if (plateAt(x0 + (i + 0.5) * CELL, z0 + (j + 0.5) * CELL)) continue; const k = j * N + i, id = `${key},${k}`; let cut = this.cuts.get(key); if (!cut) this.cuts.set(key, (cut = new Map())); if (!cut.has(k)) { cut.set(k, -1); this.open.set(key, [a, b]); } this.jobs.set(id, [a, b, k]); this.draws.set(id, [a, b, k]); }
    }
  }
  private beat = 0; private lit = new Vector3(); private dim: Mesh[] = [];
  /** Works off the digging. Drawing keeps up with any one crater, so that a hole never opens in pieces; making it solid is spread over frames. */
  update() {
    const g = this.g!; let n = g.perf.tier ? 60 : 24; for (const [id, [a, b, k]] of this.draws) { if (n-- <= 0) break; this.draws.delete(id); this.draw(a, b, k); }
    n = g.perf.tier ? 9 : 4; for (const [id, [a, b, k]] of this.jobs) { if (n-- <= 0) break; this.jobs.delete(id); const key = `${a},${b}`; if (this.cols.has(key) || this.pits.has(key)) { this.pit(a, b, k); const x = a * TILE + (k % N) * CELL, z = b * TILE + Math.floor(k / N) * CELL; g.ground.raise(x, z, x + CELL, z + CELL); } }
    for (const [key, [a, b]] of this.open) { this.open.delete(key); if (this.cols.has(key)) { this.collide(a, b, true); break; } }
    if (++this.beat % 30 === 0 && this.land.left) this.again(); this.land.around(g.player.pos, g.render.shade); this.land.flush();
    // The sun moves with the hour: a hillside that was lit may now have its back to it
    if (this.lit.distanceToSquared(SUN) > 1e-4) { this.lit.copy(SUN); this.dim = [...this.fine.values()]; } const m = this.dim.pop(); if (m) m.castShadow = steep(m.geometry.attributes.normal.array as Int8Array);
  }
  private far(a: number, b: number, k: number) { const p = this.g!.player.pos; return Math.hypot(a * TILE + ((k % N) + 0.5) * CELL - p.x, b * TILE + (Math.floor(k / N) + 0.5) * CELL - p.z); }
  /** Cells that found no room get another chance when there is some, the nearest first. */
  private again() { let best: [number, number, number] | null = null, d = 1e9; for (const [key, c] of this.cuts) { const [a, b] = key.split(',').map(Number); if (!this.fine.has(`${a >> 1},${b >> 1}`)) continue; for (const [k, s] of c) if (s < 0) { const e = this.far(a, b, k); if (e < d) { d = e; best = [a, b, k]; } } } if (best) this.draw(...best); }
  /** The furthest open cell closes again for the eye, if it is further away than this one. */
  private spare(a: number, b: number, k: number) {
    let best: [Map<number, number>, number, number, number, number] | null = null, d = this.far(a, b, k) + 12; for (const [key, c] of this.cuts) { const [x, z] = key.split(',').map(Number); if (gap(this.g!.player.pos.x, x) + gap(this.g!.player.pos.z, z) + TILE * 1.5 < d) continue; for (const [q, s] of c) if (s >= 0) { const e = this.far(x, z, q); if (e > d) { d = e; best = [c, q, s, x, z]; } } }
    if (!best) return -1; const [c, q, s, x, z] = best; this.hide(x, z, q, true); c.set(q, -1); this.land.give(s); return this.land.take();
  }
  /** Draws one open cell with its holes, in exactly the paint of the tile it lies in. Until it has a slot the tile goes on showing the ground as it was. */
  private draw(a: number, b: number, k: number) {
    const g = this.g!, tile = this.fine.get(`${a >> 1},${b >> 1}`), cut = this.cuts.get(`${a},${b}`); if (!tile || !cut) return; let slot = cut.get(k)!; const fresh = slot < 0; if (fresh && (slot = this.land.take()) < 0 && (slot = this.spare(a, b, k)) < 0) return;
    const M = this.land, m = this.m, w = m + 1, ci = k % N, cj = Math.floor(k / N), x0 = a * TILE + ci * CELL, z0 = b * TILE + cj * CELL, d = CELL / m, v0 = (cj + (b & 1) * N) * (NCELLS + 1) + ci + (a & 1) * N, V4 = [v0, v0 + 1, v0 + NCELLS + 1, v0 + NCELLS + 2], A = tile.geometry.attributes, src = [A.normal, A.aTint, A.aSplat, A.aMix].map((q) => q.array as Int8Array), Y = A.position.array as Float32Array;
    const D = this.D, e = m + 3, P = M.pos, [nor, tint, splat, mix] = M.at, at = slot * M.size, strips = g.ground.strips({ x0, z0, x1: x0 + CELL, z1: z0 + CELL }); let top = -99; for (let j = 0; j < e; j++) for (let i = 0; i < e; i++) D[j * e + i] = g.ground.dentAt(x0 + (i - 1) * d, z0 + (j - 1) * d);
    for (let j = 0; j <= m; j++) for (let i = 0; i <= m; i++) {
      const u = i / m, v = j / m, o = at + j * w + i, q = (j + 1) * e + i + 1, W4 = u + v <= 1 ? [1 - u - v, u, v, 0] : [0, 1 - v, 1 - u, u + v - 1], h = D[q], mixed = (s: ArrayLike<number>, n: number, c: number) => s[V4[0] * n + c] * W4[0] + s[V4[1] * n + c] * W4[1] + s[V4[2] * n + c] * W4[2] + s[V4[3] * n + c] * W4[3], x = x0 + i * d, z = z0 + j * d, y = mixed(Y, 3, 1) + h - g.ground.tuck(strips, x, z);
      P[o * 3] = x; P[o * 3 + 1] = y; P[o * 3 + 2] = z; if (y > top) top = y; const ny = Math.max(20, mixed(src[0], 4, 1)), nx = mixed(src[0], 4, 0) / ny + (D[q - 1] - D[q + 1]) / (2 * d), nz = mixed(src[0], 4, 2) / ny + (D[q - e] - D[q + e]) / (2 * d), l = 127 / Math.hypot(nx, 1, nz); nor[o * 4] = nx * l; nor[o * 4 + 1] = l; nor[o * 4 + 2] = nz * l;
      const dep = clamp(-h * 1.3, 0, 0.45), bare = clamp(-h * 1.6, 0, 0.75); for (let c = 0; c < 4; c++) { tint[o * 4 + c] = mixed(src[1], 4, c) * (c < 3 ? 1 - dep : 1); const s = mixed(src[2], 4, c); splat[o * 4 + c] = s; mix[o * 4 + c] = mixed(src[3], 4, c) * (c === 2 ? 1 : 1 - bare); }
      const turf = splat[o * 4 + 2] * bare; splat[o * 4 + 2] -= turf; splat[o * 4 + 3] = Math.min(255, splat[o * 4 + 3] + turf + mixed(src[3], 4, 0) * bare); // under the grass and the leaves there is soil
    }
    M.wrote(slot, top); if (fresh) { cut.set(k, slot); this.hide(a, b, k); }
  }
  private D = new Float64Array(144);
}
const gap = (v: number, a: number) => Math.max(0, a * TILE - v, v - (a + 1) * TILE);
