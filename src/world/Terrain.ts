import { BufferAttribute, BufferGeometry, Mesh, Vector3, type Material } from 'three';
import type { Game } from '../core/Game';
import { V, clamp, smooth } from '../core/util';
import { GROUPS, RAPIER, type Collider } from '../physics/PhysicsSystem';
import type { RGB } from '../render/GeoWriter';
import type { Range } from '../render/ShardMesh';
import { L } from '../render/TextureLab';

/** Half size of the flat city plate. Everything outside it is terrain or water. */
export const PLATE = 390;
export const SEA = -4.5;
const T = 130, N = 20, CELL = T / N, W = N + 1;
export const BOUNDS = { x0: -760, x1: 1142, z0: -1406, z1: 388 };
/** Hill streets run west from these city roads. */
export const HILL_STREETS = [-120, 0, 120];
export const BASE = { x: 800, z: 60, hx: 135, hz: 130, y: 2 };
export const HEAD_Y = 24;
/** Islands in the bay, a leap apart: x, z, radius, height. */
export const ISLES = [[-440, -650, 128, 15], [330, -640, 108, 20], [735, -720, 140, 12], [-650, -830, 74, 34], [1010, -930, 104, 26]] as const;

const h2 = (x: number, y: number) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
const noise = (x: number, y: number) => { const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, u = a * a * (3 - 2 * a), v = b * b * (3 - 2 * b); return (h2(i, j) * (1 - u) + h2(i + 1, j) * u) * (1 - v) + (h2(i, j + 1) * (1 - u) + h2(i + 1, j + 1) * u) * v; };
const fbm = (x: number, y: number) => noise(x, y) * 0.55 + noise(x * 2.1 + 9, y * 2.1) * 0.3 + noise(x * 4.3, y * 4.3 + 5) * 0.15;
const MESAS = [[560, -300, 62, 46], [815, -325, 92, 72], [1030, -270, 74, 58], [1120, 70, 78, 84], [1040, 320, 88, 62], [770, 335, 76, 48], [545, 295, 48, 36], [648, -215, 17, 52], [935, -205, 15, 60], [668, 250, 14, 40]];

/** Height of the untouched world. West: stepped hill streets. East: red rock desert. North: the wooded headland across the bay. */
export function rawHeight(x: number, z: number): number {
  if (Math.abs(x) <= PLATE && Math.abs(z) <= PLATE) return 0;
  for (const [ix, iz, r, H] of ISLES) { const e = Math.hypot(x - ix, z - iz); if (e < r * 1.3) { const d = e + (fbm(x / 34 + ix, z / 34) - 0.5) * r * 0.5; return -9 + (H + 9 + (fbm(x / 30, z / 30) - 0.4) * 14 * smooth(26, 60, e)) * smooth(r, r * 0.66, d); } }
  if (z < -930) {
    const shore = smooth(-962, -996, z + (fbm(x / 40, 3) - 0.5) * 22 * smooth(12, 60, Math.abs(x))), side = smooth(470, 405, Math.abs(x));
    const flat = Math.min(smooth(14, 60, Math.hypot(x, (z + 1010) * 0.55)), smooth(30, 62, Math.hypot(x - 70, z + 1200)), smooth(5, 18, Math.abs(x - trailX(z))));
    let h = HEAD_Y + (fbm(x / 95, z / 95) * 44 - 12) * flat; h = Math.max(h, 78 * smooth(-1370, -1402, z));
    return -9 + (h + 9) * shore * side * smooth(-1429, -1416, z);
  }
  if (x < -PLATE + 1 && Math.abs(z) < 380) {
    const d = -PLATE - x, k = Math.floor(d / 78), f = d - k * 78; // flat crossing, then a steep block
    const up = (Math.min(k, 3) + (k < 3 ? clamp((f - 19.5) / 58.5, 0, 1) : 0)) * 14;
    const side = smooth(330, 225, Math.abs(z)), end = smooth(368, 338, d);
    return -9 + (up + 9) * side * end;
  }
  if (x > PLATE - 1) {
    const e = smooth(PLATE, 450, x), road = smooth(9, 26, Math.abs(z)) , bx = Math.max(0, Math.abs(x - BASE.x) - BASE.hx), bz = Math.max(0, Math.abs(z - BASE.z) - BASE.hz), base = smooth(0, 34, Math.hypot(bx, bz));
    let h = 2 * smooth(400, 640, x) + e * road * base * (fbm(x / 58, z / 58) * 9 - 2.6);
    for (const [mx, mz, r, H] of MESAS) { const d = Math.hypot(x - mx, z - mz) + (fbm(x / 21 + mx, z / 21) - 0.5) * r * 0.55; if (d < r * 1.5) h = Math.max(h, h + (H * smooth(r, r * 0.76, d) + H * 0.2 * smooth(r * 1.5, r * 0.9, d)) * (0.9 + 0.16 * fbm(x / 13, z / 13)) * base * Math.max(road, 0)); }
    const wall = Math.max(smooth(1100, 1140, x), smooth(338, 364, z), smooth(-372, -400, z)); if (wall > 0) h = Math.max(h, 66 * wall * (0.7 + 0.5 * fbm(x / 40, z / 40)));
    return -9 + (h * e + 9) * smooth(-429, -412, z) * smooth(PLATE, 376, z) * smooth(1169, 1154, x);
  }
  return -9;
}
/** Forest track from the bridge to the cabin. */
export const trailX = (z: number) => 70 * smooth(-1030, -1185, z) + Math.sin((z + 1010) * 0.03) * 14 * smooth(-1010, -1060, z) * smooth(-1190, -1150, z);

interface Tile { x: number; z: number; h: Float32Array; mesh: Mesh | null; col: Collider | null; /** Where this tile's triangles start in its block's index. */ at: number; cut: Map<number, Range | null> }

/** Streams nothing, allocates little: 130 m tiles drawn in blocks of four, cut open cell by cell where you hit them. */
export class Terrain {
  private tiles = new Map<string, Tile>();
  private g: Game | null = null;
  attach(g: Game) { this.g = g; }
  constructor() {
    for (let a = -6; a < 9; a++) for (let b = -11; b < 4; b++) {
      const x = a * T, z = b * T; if (Math.abs(x + T / 2) < PLATE && Math.abs(z + T / 2) < PLATE) continue;
      const h = new Float32Array(W * W); let top = -9; for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) top = Math.max(top, (h[j * W + i] = rawHeight(x + i * CELL, z + j * CELL)));
      if (top > -8.9) this.tiles.set(`${a},${b}`, { x, z, h, mesh: null, col: null, at: 0, cut: new Map() });
    }
  }
  /** Height of the drawn surface before any damage. */
  base(x: number, z: number): number {
    if (Math.abs(x) <= PLATE && Math.abs(z) <= PLATE) return 0;
    const t = this.tiles.get(`${Math.floor(x / T)},${Math.floor(z / T)}`); if (!t) return -9;
    const fx = clamp((x - t.x) / CELL, 0, N - 1e-4), fz = clamp((z - t.z) / CELL, 0, N - 1e-4), i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, k = j * W + i, H = t.h;
    return u + v <= 1 ? H[k] + (H[k + 1] - H[k]) * u + (H[k + W] - H[k]) * v : H[k + W + 1] + (H[k + W] - H[k + W + 1]) * (1 - u) + (H[k + 1] - H[k + W + 1]) * (1 - v);
  }
  normal(x: number, z: number, out = V()) { const e = 3; return out.set(rawHeight(x - e, z) - rawHeight(x + e, z), e * 2, rawHeight(x, z - e) - rawHeight(x, z + e)).normalize(); }
  layerAt(x: number, z: number) { const n = this.normal(x, z); return x > PLATE && z > -PLATE ? (n.y < 0.8 ? L.REDROCK : L.SAND) : z < -PLATE ? (n.y < 0.72 ? L.DIRT : L.LITTER) : n.y < 0.9 ? L.DIRT : L.GRASS; }

  build(mat: Material) {
    const n = V(), { scene } = this.g!.render, blocks = new Map<string, Tile[]>();
    for (const t of this.tiles.values()) { const k = `${Math.floor(t.x / T / 2)},${Math.floor(t.z / T / 2)}`; if (!blocks.has(k)) blocks.set(k, []); blocks.get(k)!.push(t); }
    for (const block of blocks.values()) {
      const M = W * W * block.length, pos = new Float32Array(M * 3), nor = new Float32Array(M * 3), tint = new Float32Array(M * 3), sp = new Float32Array(M * 4), idx = new Uint32Array(N * N * 6 * block.length); let q = 0;
      block.forEach((t, b) => { t.at = q; const o = b * W * W;
      for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
        const k = o + j * W + i, x = t.x + i * CELL, z = t.z + j * CELL; this.normal(x, z, n); pos.set([x, t.h[k - o], z], k * 3); nor.set([n.x, n.y, n.z], k * 3);
        const c = this.tint(x, z); tint.set(c, k * 3);
        const steep = smooth(0.9, 0.72, n.y), patch = smooth(0.52, 0.7, fbm(x / 26 + 40, z / 26)); // sand, rock, grass, dirt or litter
        sp.set(z < -430 && Math.abs(x) > 180 && (z > -930 || x > 480) ? [0, 0, 1 - steep, steep] : x > PLATE - 1 ? [1 - steep, steep, 0, 0] : z < -PLATE ? [0, 0, (1 - steep) * patch, 1 - (1 - steep) * patch] : [0, 0, 1 - steep, steep], k * 4);
      }
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = o + j * W + i; idx.set([a, a + W, a + 1, a + 1, a + W, a + W + 1], q); q += 6; }
      });
      const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(pos, 3)); g.setAttribute('normal', new BufferAttribute(nor, 3)); g.setAttribute('aTint', new BufferAttribute(tint, 3)); g.setAttribute('aSplat', new BufferAttribute(sp, 4)); g.setIndex(new BufferAttribute(idx, 1)); g.computeBoundingSphere();
      const mesh = new Mesh(g, mat); mesh.receiveShadow = mesh.castShadow = true; mesh.matrixAutoUpdate = false; scene.add(mesh); for (const t of block) { t.mesh = mesh; this.collide(t); }
    }
  }
  private tint(x: number, z: number): RGB { const v = 0.8 + 0.4 * fbm(x / 33, z / 33); return x > PLATE && z > -430 ? [1.02 * v, 0.96 * v, 0.9 * v] : z < -PLATE ? [0.82 * v, 0.9 * v, 0.74 * v] : [v, v, v * 0.95]; }
  private collide(t: Tile) {
    const g = this.g!, P: number[] = [], I: number[] = []; if (t.col) g.phys.removeCollider(t.col);
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) P.push(t.x + i * CELL, t.h[j * W + i], t.z + j * CELL);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const a = j * W + i; if (!t.cut.has(j * N + i)) { I.push(a, a + W, a + 1, a + 1, a + W, a + W + 1); continue; }
      const o = P.length / 3, m = 8; for (let y = 0; y <= m; y++) for (let x = 0; x <= m; x++) { const px = t.x + (i + x / m) * CELL, pz = t.z + (j + y / m) * CELL; P.push(px, g.ground.heightAt(px, pz), pz); }
      for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) { const k = o + y * (m + 1) + x; I.push(k, k + m + 1, k + 1, k + 1, k + m + 1, k + m + 2); }
    }
    t.col = g.phys.own(g.phys.world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(P), new Uint32Array(I)).setCollisionGroups(GROUPS.static).setFriction(0.95)), { type: 'ground', ref: null });
  }
  /** Opens every cell a crater touches and redraws it finely. */
  crater(p: Vector3, R: number) {
    const g = this.g!;
    for (const t of this.tiles.values()) {
      if (p.x + R < t.x || p.x - R > t.x + T || p.z + R < t.z || p.z - R > t.z + T) continue;
      const i0 = clamp(Math.floor((p.x - R - t.x) / CELL), 0, N - 1), i1 = clamp(Math.floor((p.x + R - t.x) / CELL), 0, N - 1), j0 = clamp(Math.floor((p.z - R - t.z) / CELL), 0, N - 1), j1 = clamp(Math.floor((p.z + R - t.z) / CELL), 0, N - 1);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const key = j * N + i, old = t.cut.get(key); if (old) g.shards.free(old); else { const a = t.mesh!.geometry.index!, k = t.at + key * 6; (a.array as Uint32Array).fill(0, k, k + 6); a.addUpdateRange(k, 6); a.needsUpdate = true; }
        t.cut.set(key, this.patch(t.x + i * CELL, t.z + j * CELL));
      }
      this.collide(t);
    }
  }
  private patch(x0: number, z0: number): Range | null {
    const g = this.g!, m = g.perf.tier ? 9 : 6, d = CELL / m, n = V(); g.destruct.makeRoom(m * m * 6);
    const r = g.shards.begin(m * m * 6); if (!r) return null; const lay = this.layerAt(x0 + CELL / 2, z0 + CELL / 2), H = (i: number, j: number) => g.ground.heightAt(x0 + i * d, z0 + j * d);
    const put = (i: number, j: number) => { const x = x0 + i * d, z = z0 + j * d, h = H(i, j), dep = clamp((this.base(x, z) - h) * 1.3, 0, 0.45), c = this.tint(x, z); g.shards.vert(x, h, z, n.x, n.y, n.z, x / 6, -z / 6, lay, [c[0] * (1 - dep), c[1] * (1 - dep), c[2] * (1 - dep)], 0, 0); };
    for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) { const a = H(i, j), b = H(i + 1, j), c = H(i, j + 1), e = H(i + 1, j + 1); n.set(a - b, d, a - c).normalize(); put(i, j); put(i, j + 1); put(i + 1, j); n.set(c - e, d, b - e).normalize(); put(i + 1, j); put(i, j + 1); put(i + 1, j + 1); }
    return r;
  }
}
