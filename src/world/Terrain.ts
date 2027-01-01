import { BufferAttribute, BufferGeometry, Mesh, Sphere, Vector3, type Material } from 'three';
import type { Game } from '../core/Game';
import { V, clamp } from '../core/util';
import { GROUPS, RAPIER, type Collider } from '../physics/PhysicsSystem';
import { SUN } from '../render/Film';
import type { RGB } from '../render/GeoWriter';
import type { Range } from '../render/ShardMesh';
import { L } from '../render/TextureLab';
import { CELL, CELLS, TILE, growTile, hasTile, plateAt, putTile, slope, soil, surface, tileHeights } from './Atlas';
import { NCELLS, type NodeData } from './Baker';
export * from './Atlas';

const N = CELLS, W = N + 1;
/** One drawn ground patch. Only the finest level can be dug open. */
export interface Node { key: string; level: number; a: number; b: number; mesh: Mesh | null; seen: number; asked: boolean }

/** Ground throws a shadow only where it turns its back on the sun. A flat tile never does, so it stays out of the shadow map. */
const steep = (nor: Int8Array) => { for (let i = 0; i < nor.length; i += 4) if (nor[i] * SUN.x + nor[i + 1] * SUN.y + nor[i + 2] * SUN.z < 13) return true; return false; };
/** The ground: heights for everyone, collision near the player, and craters cut into it cell by cell. */
export class Terrain {
  private cols = new Map<string, Collider>(); private cuts = new Map<string, Map<number, Range | null>>(); readonly fine = new Map<string, Mesh>();
  private g: Game | null = null; private mat!: Material;
  attach(g: Game) { this.g = g; }
  use(m: Material) { this.mat = m; }
  /** Height of the drawn surface before any damage. */
  base(x: number, z: number): number { return surface(x, z); }
  normal(x: number, z: number, out = V()) { const n = slope(x, z); return out.set(n[0], n[1], n[2]); }
  layerAt(x: number, z: number) { const n = slope(x, z), s = soil(x, z, surface(x, z), n[1]); return s.rock > 0.5 ? L.REDROCK : s.sand > 0.5 ? L.SAND : s.litter > 0.5 ? L.LITTER : s.soil > 0.5 ? L.DIRT : L.GRASS; }

  /** Puts a tile of ground into the world. */
  show(node: Node, d: NodeData) {
    if (d.tiles) d.tiles.forEach((h, i) => putTile(node.a * 2 + (i & 1), node.b * 2 + (i >> 1), h));
    const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(d.pos, 3)); g.setAttribute('normal', new BufferAttribute(d.nor, 4, true)); g.setAttribute('aTint', new BufferAttribute(d.tint, 4, true)); g.setAttribute('aSplat', new BufferAttribute(d.splat, 4, true)); g.setAttribute('aMix', new BufferAttribute(d.mix, 4, true)); g.setIndex(new BufferAttribute(d.index, 1));
    const s = 240 << node.level; g.boundingSphere = new Sphere(new Vector3((node.a + 0.5) * s, (d.lo + d.hi) / 2, (node.b + 0.5) * s), Math.hypot(s * 0.708, (d.hi - d.lo) / 2 + 6));
    const m = (node.mesh = new Mesh(g, this.mat)); m.receiveShadow = true; m.userData.top = d.hi; m.castShadow = node.level === 0 && steep(d.nor); m.matrixAutoUpdate = false; m.visible = false; this.g!.render.scene.add(m);
    if (!node.level) { this.fine.set(`${node.a},${node.b}`, m); for (let i = 0; i < 4; i++) { const a = node.a * 2 + (i & 1), b = node.b * 2 + (i >> 1), c = this.cuts.get(`${a},${b}`); if (c) for (const k of c.keys()) this.hide(a, b, k); } }
  }
  drop(node: Node) { if (!node.mesh) return; this.g!.render.scene.remove(node.mesh); node.mesh.geometry.dispose(); node.mesh = null; if (!node.level) this.fine.delete(`${node.a},${node.b}`); }
  private hide(a: number, b: number, cell: number) {
    const m = this.fine.get(`${a >> 1},${b >> 1}`); if (!m) return; const i = (cell % N) + (a & 1) * N, j = Math.floor(cell / N) + (b & 1) * N, k = (j * NCELLS + i) * 6, x = m.geometry.index!; (x.array as Uint32Array).fill(0, k, k + 6); x.addUpdateRange(k, 6); x.needsUpdate = true;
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
  private mesh(P: Float32Array, I: Uint32Array) { return this.g!.phys.own(this.g!.phys.world.createCollider(RAPIER.ColliderDesc.trimesh(P, I).setCollisionGroups(GROUPS.static).setFriction(0.95)), { type: 'ground', ref: null }); }
  /** Collision of one tile without its open cells. now: those are made solid at once too, instead of a few a frame. */
  private collide(a: number, b: number, now: boolean) {
    const key = `${a},${b}`, H = tileHeights(a, b), cut = this.cuts.get(key), x0 = a * TILE, z0 = b * TILE, P = new Float32Array(W * W * 3), I: number[] = [], old = this.cols.get(key); if (old) { this.g!.phys.removeCollider(old); this.cols.delete(key); }
    for (let j = 0, k = 0; j <= N; j++) for (let i = 0; i <= N; i++) { P[k++] = x0 + i * CELL; P[k++] = H[j * W + i]; P[k++] = z0 + j * CELL; }
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const v = j * W + i; if (cut?.has(j * N + i) || H[v] === 0 && H[v + W + 1] === 0 && plateAt(x0 + (i + 0.5) * CELL, z0 + (j + 0.5) * CELL)) continue; I.push(v, v + W, v + 1, v + 1, v + W, v + W + 1); }
    if (I.length) this.cols.set(key, this.mesh(P, new Uint32Array(I)));
    if (cut) for (const k of cut.keys()) if (!this.pits.get(key)?.has(k)) { if (now) this.pit(a, b, k); else this.jobs.set(`${key},${k}`, [a, b, k, false]); }
  }
  private pit(a: number, b: number, k: number) {
    const key = `${a},${b}`, m = 8, x0 = a * TILE + (k % N) * CELL, z0 = b * TILE + Math.floor(k / N) * CELL, P = new Float32Array((m + 1) * (m + 1) * 3), I = new Uint32Array(m * m * 6); let q = 0, l = this.pits.get(key); if (!l) this.pits.set(key, (l = new Map()));
    for (let y = 0; y <= m; y++) for (let x = 0; x <= m; x++) { const px = x0 + (x / m) * CELL, pz = z0 + (y / m) * CELL; P[q++] = px; P[q++] = this.g!.ground.cut(px, pz); P[q++] = pz; }
    q = 0; for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) { const o = y * (m + 1) + x; I[q++] = o; I[q++] = o + m + 1; I[q++] = o + 1; I[q++] = o + 1; I[q++] = o + m + 1; I[q++] = o + m + 2; }
    const old = l.get(k); if (old) this.g!.phys.removeCollider(old); l.set(k, this.mesh(P, I));
  }
  /** Cells waiting to be dug: tile, cell, and whether it must be drawn again too. */
  private jobs = new Map<string, [a: number, b: number, cell: number, draw: boolean]>(); private open = new Map<string, [number, number]>();
  /** Opens every cell a crater touches and redraws it finely. A few a frame: shells rain down faster than that. */
  crater(p: Vector3, R: number) {
    this.g!.world.dig(p.x, p.z, R);
    for (let a = Math.floor((p.x - R) / TILE); a <= Math.floor((p.x + R) / TILE); a++) for (let b = Math.floor((p.z - R) / TILE); b <= Math.floor((p.z + R) / TILE); b++) {
      const x0 = a * TILE, z0 = b * TILE, f = (v: number) => clamp(Math.floor(v / CELL), 0, N - 1), i0 = f(p.x - R - x0), i1 = f(p.x + R - x0), j0 = f(p.z - R - z0), j1 = f(p.z + R - z0);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (!plateAt(x0 + (i + 0.5) * CELL, z0 + (j + 0.5) * CELL)) this.jobs.set(`${a},${b},${j * N + i}`, [a, b, j * N + i, true]);
    }
  }
  /** Works off the digging. */
  update() {
    const g = this.g!; let n = g.perf.tier ? 9 : 4;
    for (const [id, [a, b, k, draw]] of this.jobs) {
      if (n-- <= 0) break; this.jobs.delete(id); const key = `${a},${b}`;
      if (draw) { let cut = this.cuts.get(key); if (!cut) this.cuts.set(key, (cut = new Map())); const old = cut.get(k); if (old) g.shards.free(old); if (!cut.has(k)) { this.hide(a, b, k); this.open.set(key, [a, b]); } cut.set(k, this.patch(a * TILE + (k % N) * CELL, b * TILE + Math.floor(k / N) * CELL)); }
      if (this.cols.has(key) || this.pits.has(key)) this.pit(a, b, k);
    }
    for (const [key, [a, b]] of this.open) { this.open.delete(key); if (this.cols.has(key)) { this.collide(a, b, true); break; } }
  }
  private tint(x: number, z: number): RGB { return soil(x, z, surface(x, z), 1).tint; }
  private patch(x0: number, z0: number): Range | null {
    const g = this.g!, m = g.perf.tier ? 9 : 6, w = m + 1, d = CELL / m, n = V(); g.destruct.makeRoom(m * m * 6);
    const r = g.shards.begin(m * m * 6); if (!r) return null; const lay = this.layerAt(x0 + CELL / 2, z0 + CELL / 2), H: number[] = [], C: RGB[] = [];
    for (let j = 0; j <= m; j++) for (let i = 0; i <= m; i++) { const x = x0 + i * d, z = z0 + j * d, h = g.ground.cut(x, z), dep = 1 - clamp((this.base(x, z) - h) * 1.3, 0, 0.45), c = this.tint(x, z); H.push(h); C.push([c[0] * dep, c[1] * dep, c[2] * dep]); }
    const put = (i: number, j: number) => { const x = x0 + i * d, z = z0 + j * d, k = j * w + i; g.shards.vert(x, H[k], z, n.x, n.y, n.z, x / 6, -z / 6, lay, C[k], 0, 0); };
    for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) { const k = j * w + i, a = H[k], b = H[k + 1], c = H[k + w], e = H[k + w + 1]; n.set(a - b, d, a - c).normalize(); put(i, j); put(i, j + 1); put(i + 1, j); n.set(c - e, d, b - e).normalize(); put(i + 1, j); put(i, j + 1); put(i + 1, j + 1); }
    return r;
  }
}
const gap = (v: number, a: number) => Math.max(0, a * TILE - v, v - (a + 1) * TILE);
