import { BufferAttribute, BufferGeometry, Mesh, Sphere, Vector3, type Material } from 'three';
import type { Game } from '../core/Game';
import { V, clamp } from '../core/util';
import { GROUPS, RAPIER, type Collider } from '../physics/PhysicsSystem';
import type { RGB } from '../render/GeoWriter';
import type { Range } from '../render/ShardMesh';
import { L } from '../render/TextureLab';
import { CELL, CELLS, TILE, plateAt, putTile, slope, soil, surface, tileHeights } from './Atlas';
import { NCELLS, type NodeData } from './Baker';
export * from './Atlas';

const N = CELLS, W = N + 1;
/** One drawn ground patch. Only the finest level can be dug open. */
export interface Node { key: string; level: number; a: number; b: number; mesh: Mesh | null; seen: number; asked: boolean }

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

  show(node: Node, d: NodeData) {
    if (d.tiles) d.tiles.forEach((h, i) => putTile(node.a * 2 + (i & 1), node.b * 2 + (i >> 1), h));
    const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(d.pos, 3)); g.setAttribute('normal', new BufferAttribute(d.nor, 4, true)); g.setAttribute('aTint', new BufferAttribute(d.tint, 4, true)); g.setAttribute('aSplat', new BufferAttribute(d.splat, 4, true)); g.setAttribute('aMix', new BufferAttribute(d.mix, 4, true)); g.setIndex(new BufferAttribute(d.index, 1));
    const s = 240 << node.level; g.boundingSphere = new Sphere(new Vector3((node.a + 0.5) * s, (d.lo + d.hi) / 2, (node.b + 0.5) * s), Math.hypot(s * 0.708, (d.hi - d.lo) / 2 + 6));
    const m = (node.mesh = new Mesh(g, this.mat)); m.receiveShadow = true; m.castShadow = node.level === 0; m.matrixAutoUpdate = false; m.visible = false; this.g!.render.scene.add(m);
    if (!node.level) { this.fine.set(`${node.a},${node.b}`, m); for (let i = 0; i < 4; i++) { const a = node.a * 2 + (i & 1), b = node.b * 2 + (i >> 1), c = this.cuts.get(`${a},${b}`); if (c) for (const k of c.keys()) this.hide(a, b, k); } }
  }
  drop(node: Node) { if (!node.mesh) return; this.g!.render.scene.remove(node.mesh); node.mesh.geometry.dispose(); node.mesh = null; if (!node.level) this.fine.delete(`${node.a},${node.b}`); }
  private hide(a: number, b: number, cell: number) {
    const m = this.fine.get(`${a >> 1},${b >> 1}`); if (!m) return; const i = (cell % N) + (a & 1) * N, j = Math.floor(cell / N) + (b & 1) * N, k = (j * NCELLS + i) * 6, x = m.geometry.index!; (x.array as Uint32Array).fill(0, k, k + 6); x.addUpdateRange(k, 6); x.needsUpdate = true;
  }

  /** Collision for the tiles within r of the player; at most n new ones per call. Returns true when nothing is missing. */
  solid(p: Vector3, r: number, n: number): boolean {
    for (const [k, c] of this.cols) { const [a, b] = k.split(',').map(Number); if (gap(p.x, a) > r * 1.6 || gap(p.z, b) > r * 1.6) { this.g!.phys.removeCollider(c); this.cols.delete(k); } }
    const list: [number, number, number][] = []; for (let a = Math.floor((p.x - r) / TILE); a <= Math.floor((p.x + r) / TILE); a++) for (let b = Math.floor((p.z - r) / TILE); b <= Math.floor((p.z + r) / TILE); b++) if (!this.cols.has(`${a},${b}`) && !this.empty(a, b)) list.push([Math.hypot(gap(p.x, a), gap(p.z, b)), a, b]);
    list.sort((x, y) => x[0] - y[0]); for (const [, a, b] of list.slice(0, n)) this.collide(a, b); return list.length <= n;
  }
  private none = new Map<string, boolean>();
  /** Tiles of open sea or wholly under a city need no ground of their own. */
  private empty(a: number, b: number) {
    const k = `${a},${b}`; let e = this.none.get(k); if (e === undefined) { const x = a * TILE, z = b * TILE, c = plateAt(x + 0.1, z + 0.1); e = (!!c && plateAt(x + TILE - 0.1, z + TILE - 0.1) === c && plateAt(x + TILE - 0.1, z + 0.1) === c && plateAt(x + 0.1, z + TILE - 0.1) === c) || !tileHeights(a, b).some((h) => h > -8.9); this.none.set(k, e); } return e;
  }
  private collide(a: number, b: number) {
    const g = this.g!, key = `${a},${b}`, H = tileHeights(a, b), cut = this.cuts.get(key), x0 = a * TILE, z0 = b * TILE, P: number[] = [], I: number[] = [], old = this.cols.get(key); if (old) g.phys.removeCollider(old);
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) P.push(x0 + i * CELL, H[j * W + i], z0 + j * CELL);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const v = j * W + i; if (H[v] === 0 && H[v + W + 1] === 0 && plateAt(x0 + (i + 0.5) * CELL, z0 + (j + 0.5) * CELL)) continue; if (!cut?.has(j * N + i)) { I.push(v, v + W, v + 1, v + 1, v + W, v + W + 1); continue; }
      const o = P.length / 3, m = 8; for (let y = 0; y <= m; y++) for (let x = 0; x <= m; x++) { const px = x0 + (i + x / m) * CELL, pz = z0 + (j + y / m) * CELL; P.push(px, g.ground.heightAt(px, pz), pz); }
      for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) { const k = o + y * (m + 1) + x; I.push(k, k + m + 1, k + 1, k + 1, k + m + 1, k + m + 2); }
    }
    if (I.length) this.cols.set(key, g.phys.own(g.phys.world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(P), new Uint32Array(I)).setCollisionGroups(GROUPS.static).setFriction(0.95)), { type: 'ground', ref: null }));
  }
  /** Opens every cell a crater touches and redraws it finely. */
  crater(p: Vector3, R: number) {
    const g = this.g!; g.world.dig(p.x, p.z, R);
    for (let a = Math.floor((p.x - R) / TILE); a <= Math.floor((p.x + R) / TILE); a++) for (let b = Math.floor((p.z - R) / TILE); b <= Math.floor((p.z + R) / TILE); b++) {
      const key = `${a},${b}`, x0 = a * TILE, z0 = b * TILE; let cut = this.cuts.get(key); if (!cut) this.cuts.set(key, (cut = new Map()));
      const f = (v: number) => clamp(Math.floor(v / CELL), 0, N - 1), i0 = f(p.x - R - x0), i1 = f(p.x + R - x0), j0 = f(p.z - R - z0), j1 = f(p.z + R - z0);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { if (plateAt(x0 + (i + 0.5) * CELL, z0 + (j + 0.5) * CELL)) continue; const k = j * N + i, old = cut.get(k); if (old) g.shards.free(old); else this.hide(a, b, k); cut.set(k, this.patch(x0 + i * CELL, z0 + j * CELL)); }
      if (this.cols.has(key)) this.collide(a, b);
    }
  }
  private tint(x: number, z: number): RGB { return soil(x, z, surface(x, z), 1).tint; }
  private patch(x0: number, z0: number): Range | null {
    const g = this.g!, m = g.perf.tier ? 9 : 6, d = CELL / m, n = V(); g.destruct.makeRoom(m * m * 6);
    const r = g.shards.begin(m * m * 6); if (!r) return null; const lay = this.layerAt(x0 + CELL / 2, z0 + CELL / 2), H = (i: number, j: number) => g.ground.heightAt(x0 + i * d, z0 + j * d);
    const put = (i: number, j: number) => { const x = x0 + i * d, z = z0 + j * d, h = H(i, j), dep = clamp((this.base(x, z) - h) * 1.3, 0, 0.45), c = this.tint(x, z); g.shards.vert(x, h, z, n.x, n.y, n.z, x / 6, -z / 6, lay, [c[0] * (1 - dep), c[1] * (1 - dep), c[2] * (1 - dep)], 0, 0); };
    for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) { const a = H(i, j), b = H(i + 1, j), c = H(i, j + 1), e = H(i + 1, j + 1); n.set(a - b, d, a - c).normalize(); put(i, j); put(i, j + 1); put(i + 1, j); n.set(c - e, d, b - e).normalize(); put(i + 1, j); put(i, j + 1); put(i + 1, j + 1); }
    return r;
  }
}
const gap = (v: number, a: number) => Math.max(0, a * TILE - v, v - (a + 1) * TILE);
