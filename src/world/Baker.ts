/**
 * Turns the Atlas into geometry, one piece at a time: ground patches, city sectors, wild sites, distant skylines, woods and roads.
 * Runs in a background worker while you play, and on the main thread when you arrive somewhere at once.
 */
import type { Vector3 } from 'three';
import { Rng, V, hash2 } from '../core/util';
import { L } from '../render/TextureLab';
import { QuadMesh, type QuadArrays, type RGB } from '../render/GeoWriter';
import type { Structure, StructureData } from '../destruction/Structure';
import { makeBuilder, planBlock, type GroundQuad, type Out, type PropSpawn } from '../city/Blocks';
import { SEA, CELL, CELLS, CITIES, LAND, PITCH, ROAD, ROADS, SITES, TILE, coast, desertAt, alpineAt, field, forest, plateAt, rawHeight, roadAt, roadNear, siteAt, soil, surface, tileHeights, type City } from './Atlas';
import { buildSite } from './Sites';

/** Ground patches: 40 by 40 cells, each level twice as coarse as the one before. */
export const NODE = 240, NCELLS = 40, LEVELS = 4;
export interface NodeData { pos: Float32Array; nor: Int8Array; tint: Uint8Array; splat: Uint8Array; mix: Uint8Array; index: Uint32Array; lo: number; hi: number; tiles: Float32Array[] | null }
const B = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

export function bakeNode(level: number, a: number, b: number): NodeData {
  const size = NODE << level, cell = CELL << level, n = NCELLS, w = n + 1, x0 = a * size, z0 = b * size, G = n + 3, H = new Float32Array(G * G);
  // The finest level stands on the very points of its four tiles, which are kept: they are worked out once, not twice
  const tiles = level ? null : [[0, 0], [1, 0], [0, 1], [1, 1]].map(([i, j]) => tileHeights(a * 2 + i, b * 2 + j).slice()), C1 = CELLS + 1;
  for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) { const p = i - 1, q = j - 1; if (tiles && p >= 0 && q >= 0 && p <= n && q <= n) { const u = p > CELLS ? 1 : 0, v = q > CELLS ? 1 : 0; H[j * G + i] = tiles[v * 2 + u][(q - v * CELLS) * C1 + p - u * CELLS]; } else H[j * G + i] = rawHeight(x0 + p * cell, z0 + q * cell); }
  const count = w * w + w * 4, pos = new Float32Array(count * 3), nor = new Int8Array(count * 4), tint = new Uint8Array(count * 4), splat = new Uint8Array(count * 4), mix = new Uint8Array(count * 4); let lo = 1e9, hi = -1e9;
  const inPlate = new Uint8Array(w * w);
  for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {
    const k = j * w + i, g = (j + 1) * G + i + 1, x = x0 + i * cell, z = z0 + j * cell; let y = H[g]; const nx = H[g - 1] - H[g + 1], nz = H[g - G] - H[g + G], l = Math.hypot(nx, cell * 2, nz), ny = (cell * 2) / l;
    if (plateAt(x, z)) { inPlate[k] = 1; if (level) y = -0.7; } lo = Math.min(lo, y); hi = Math.max(hi, y); pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z; nor[k * 4] = (nx / l) * 127; nor[k * 4 + 1] = ny * 127; nor[k * 4 + 2] = (nz / l) * 127;
    const f = forest(x, z, y), s = soil(x, z, y, ny, f); if (level) { const r = roadNear(x, z); s.tint[0] *= 1 - f * 0.42; s.tint[1] *= 1 - f * 0.28; s.tint[2] *= 1 - f * 0.5; if (r && r.d < cell * 0.5) for (let c = 0; c < 3; c++) s.tint[c] *= 0.8; }
    tint.set([B(s.tint[0] * 127), B(s.tint[1] * 127), B(s.tint[2] * 127), 255], k * 4); splat.set([B(s.sand * 255), B(s.rock * 255), B(s.grass * 255), B(s.soil * 255)], k * 4); mix.set([B(s.litter * 255), B(s.snow * 255), B(s.grey * 255), 0], k * 4);
  }
  // A hanging edge hides the seam between two levels of detail
  const edge: number[][] = [[], [], [], []]; for (let i = 0; i < w; i++) { edge[0].push(i); edge[1].push(n * w + i); edge[2].push(i * w); edge[3].push(i * w + n); }
  let v = w * w; const index = new Uint32Array(n * n * 6 + n * 24); let q = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const k = j * w + i; if (inPlate[k] + inPlate[k + 1] + inPlate[k + w] + inPlate[k + w + 1] < 4) index.set([k, k + w, k + 1, k + 1, k + w, k + w + 1], q); q += 6; }
  edge.forEach((e, side) => { for (let i = 0; i < w; i++) { const k = e[i], m = v + i; pos.set([pos[k * 3], pos[k * 3 + 1] - cell * 0.9, pos[k * 3 + 2]], m * 3); for (const A of [nor, tint, splat, mix]) A.set(A.subarray(k * 4, k * 4 + 4) as never, m * 4); if (i < n) { const o = e[i + 1]; if (!(inPlate[k] && inPlate[o])) /* under a city it would stand as a wall inside every crater */ index.set(side === 0 || side === 3 ? [k, o, m, o, m + 1, m] : [k, m, o, o, m, m + 1], q); q += 6; } } v += w; });
  // Ground under a city or well under the sea is never seen. Only the finest level keeps a place for every cell, because it can be dug open
  let m = 0; const Y = (i: number) => pos[index[i] * 3 + 1]; for (let i = 0; i < index.length; i += 3) { if (index[i] === index[i + 1] || (level && Math.max(Y(i), Y(i + 1), Y(i + 2)) < SEA - 2)) continue; if (level) { index[m] = index[i]; index[m + 1] = index[i + 1]; index[m + 2] = index[i + 2]; } m += 3; }
  return { pos, nor, tint, splat, mix, index: level || !m ? index.slice(0, m) : index, lo, hi, tiles };
}

export interface SectorData { mesh: QuadArrays; structures: StructureData[]; ground: GroundQuad[]; props: PropSpawn[]; x: number; z: number; r: number }
/** City sectors are two blocks square. */
export const SPAN = 2;
const plan = (c: City, a: number, b: number, m: QuadMesh | null) => {
  const out: Out = { structures: [], ground: [], props: [], rooftops: [] }, i0 = c.i0 + a * SPAN, j0 = c.j0 + b * SPAN, seed = (c.id + 1) * 10007 + a * 331 + b * 17, rng = new Rng(seed);
  const B = makeBuilder({ out, rng, chunkAt: () => 0, chunks: m ? [m] : null, seed, tree: c.kind === 'desert' ? 'cactus' : c.kind === 'alpine' ? 'pine' : 'tree', idBase: seed % 9973 });
  for (let i = i0; i < i0 + SPAN; i++) for (let j = j0; j < j0 + SPAN; j++) B.block(i, j, planBlock(c, i, j));
  if (c.hw !== undefined && c.hw >= j0 && c.hw < j0 + SPAN) for (let k = 0; k < SPAN * 3; k++) B.span(roadAt(i0) + (k + 0.5) * (PITCH / 3), roadAt(c.hw));
  if (m) for (let i = i0; i <= i0 + SPAN; i++) for (let j = j0; j <= j0 + SPAN; j++) { if ((i === i0 + SPAN && i !== c.i1) || (j === j0 + SPAN && j !== c.j1)) continue; B.road(i, j, j < c.j1, i < c.i1, i > c.i0 && j > c.j0 && i < c.i1 && j < c.j1); }
  return out;
};
export function bakeSector(id: number, a: number, b: number): SectorData {
  const c = CITIES[id], m = new QuadMesh(), out = plan(c, a, b, m), s = SPAN * PITCH;
  return { mesh: m.arrays(), structures: out.structures.map((q) => q.data()), ground: out.ground, props: out.props, x: roadAt(c.i0 + a * SPAN) + s / 2, z: roadAt(c.j0 + b * SPAN) + s / 2, r: s / 2 };
}
export function bakeSite(id: number): SectorData {
  const s = SITES[id], m = new QuadMesh(), out: Out = { structures: [], ground: [], props: [], rooftops: [] };
  buildSite(s, makeBuilder({ out, rng: new Rng(400 + id), chunkAt: () => 0, chunks: [m], seed: 400 + id, idBase: 3000 + id * 40 }), m);
  return { mesh: m.arrays(), structures: out.structures.map((q) => q.data()), ground: out.ground, props: out.props, x: s.x, z: s.z, r: Math.max(s.hx, s.hz) };
}

/** Five plain faces that stand in for a building seen from far away. */
export function farBox(m: QuadMesh, s: Structure) {
  const p = s.spec, w = s.w, d = s.d, h = s.height, q = m.quads, X = V(1, 0, 0), nX = V(-1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1), nZ = V(0, 0, -1), x = p.x, z = p.z, top = p.roof === 'gable' ? L.SHINGLE : p.material === 'metal' ? L.METAL : L.ROOF, r = hash2(x, z);
  if (p.kind === 'highway') { m.quad(V(x - w / 2, p.fh, z + d / 2), X, nZ, Y, w, d, [0, 0, w / 8, 1], L.CONCRETE, [0.6, 0.6, 0.62]); for (const k of [1, -1]) m.quad(V(x - (k * w) / 2, p.fh - 1.4, z + (k * d) / 2), k > 0 ? X : nX, Y, k > 0 ? Z : nZ, w, 2.3, [0, 0, w / 8, 0.4], L.CONCRETE, [0.95, 0.95, 0.95]); while (m.quads < q + 5) m.quad(V(x, p.fh, z), X, Y, Z, 0, 0, [0, 0, 1, 1], L.CONCRETE, [1, 1, 1]); return q; }
  const y = p.y - 0.2, H = h + 0.2, face = (o: Vector3, u: Vector3, n: Vector3, len: number, bays: number, layer: number) => m.quad(o, u, Y, n, len, H, [0, 0, bays, p.ny], layer, p.tint, r, 0.85);
  face(V(x - w / 2, y, z + d / 2), X, Z, w, p.nx, p.body); face(V(x + w / 2, y, z + d / 2), nZ, X, d, p.nz, p.side); face(V(x + w / 2, y, z - d / 2), nX, nZ, w, p.nx, p.body); face(V(x - w / 2, y, z - d / 2), Z, nX, d, p.nz, p.side);
  m.quad(V(x - w / 2, y + H + s.gableH * 0.45, z + d / 2), X, nZ, Y, w, d, [0, 0, w / 5, d / 5], top, [1, 1, 1]); return q;
}
export interface FarData { mesh: QuadArrays; city: number; /** Sector key, first quad, quad count; the last five per building are its box. */ parts: [string, number, number][] }
const LOT: Partial<Record<string, [number, RGB]>> = { residential: [L.GRASS, [1, 1, 1]], park: [L.GRASS, [0.9, 1, 0.9]], lodges: [L.GRASS, [1, 1, 1]], school: [L.GRASS, [1, 1, 1]], apartments: [L.GRASS, [1, 1, 1]], construction: [L.DIRT, [1, 1, 1]] };
/** The skyline of one stretch of a city, 8 by 8 blocks. */
export function bakeFar(id: number, a: number, b: number): FarData {
  const c = CITIES[id], m = new QuadMesh(), parts: FarData['parts'] = [], X = V(1, 0, 0), nZ = V(0, 0, -1), Y = V(0, 1, 0), K = 4;
  for (let sa = a * K; sa < Math.min((a + 1) * K, (c.i1 - c.i0) / SPAN); sa++) for (let sb = b * K; sb < Math.min((b + 1) * K, (c.j1 - c.j0) / SPAN); sb++) {
    const q = m.quads, i0 = c.i0 + sa * SPAN, j0 = c.j0 + sb * SPAN, e = 7; const x = roadAt(i0) - (sa ? 0 : e), z = roadAt(j0) - (sb ? 0 : e), x1 = roadAt(i0 + SPAN) + (i0 + SPAN === c.i1 ? e : 0), z1 = roadAt(j0 + SPAN) + (j0 + SPAN === c.j1 ? e : 0);
    m.quad(V(x, -0.12, z1), X, nZ, Y, x1 - x, z1 - z, [0, 0, 16, 16], L.ASPHALT, [1, 1, 1]);
    for (let i = i0; i < i0 + SPAN; i++) for (let j = j0; j < j0 + SPAN; j++) { const l = LOT[planBlock(c, i, j)] ?? [L.CONCRETE, [0.9, 0.9, 0.9]]; m.quad(V(roadAt(i) + 7, 0.1, roadAt(j + 1) - 7), X, nZ, Y, 46, 46, [0, 0, 7, 7], l[0], l[1] as RGB); }
    for (const s of plan(c, sa, sb, null).structures) farBox(m, s); parts.push([`c${id}:${sa}:${sb}`, q, m.quads - q]);
  }
  return { mesh: m.arrays(), city: id, parts };
}
/** The verge between a city's last street and the country. */
export function bakeVerges(): QuadArrays {
  const m = new QuadMesh(), X = V(1, 0, 0), nZ = V(0, 0, -1), Y = V(0, 1, 0);
  for (const c of CITIES) { if (!c.id) continue; const x0 = roadAt(c.i0) - 7, x1 = roadAt(c.i1) + 7, z0 = roadAt(c.j0) - 7, z1 = roadAt(c.j1) + 7, e = 23, lay = c.kind === 'desert' ? L.SAND : L.GRASS;
    for (const [a, b, p, q] of [[x0 - e, z0 - e, x1 + e, z0], [x0 - e, z1, x1 + e, z1 + e], [x0 - e, z0, x0, z1], [x1, z0, x1 + e, z1]]) for (let x = a; x < p - 0.1; x += 120) for (let z = b; z < q - 0.1; z += 120) { const X1 = Math.min(p, x + 120), Z1 = Math.min(q, z + 120); m.quad(V(x, -0.01, Z1), X, nZ, Y, X1 - x, Z1 - z, [x / 6, -Z1 / 6, X1 / 6, -z / 6], lay, [0.95, 0.95, 0.9]); } }
  return m.arrays();
}

/** What grows and lies in one 120 m tile of open country. */
export function bakeTile(a: number, b: number): PropSpawn[] {
  const x0 = a * TILE, z0 = b * TILE, out: PropSpawn[] = []; if (Math.max(Math.abs(x0 + 60), Math.abs(z0 + 60)) > LAND) return out;
  const old = (x: number, z: number) => x > -766 && x < 1100 && z > -1400 && z < 390, n = 8, d = TILE / n, r = new Rng((a + 300) * 7349 + (b + 300) * 911);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const x = x0 + (i + r.next()) * d, z = z0 + (j + r.next()) * d, k = r.next(), t = r.next(), ry = r.range(0, 6.28); if (old(x, z) || plateAt(x, z) || siteAt(x, z, 8)) continue;
    const y = surface(x, z); if (y < -2) continue; const road = roadNear(x, z); if (road && road.d < 12) continue; const D = desertAt(x, z), A = alpineAt(x, z), put = (type: string, tint?: number, dy = 0) => out.push({ type, x, y: y + dy, z, ry, tint });
    if (D > 0.5) { if (k < 0.1) put(t < 0.35 ? 'cactus' : t < 0.85 ? 'shrub' : 'boulder', 0); continue; }
    const f = forest(x, z, y); if (k < f * 0.92) { put(A > 0.45 || y > 70 ? 'pine' : t < 0.62 ? 'tree' : 'pine', undefined, -0.15); if (t > 0.94) out.push({ type: t > 0.98 ? 'log' : 'fern', x: x + 3, y: surface(x + 3, z + 2), z: z + 2, ry }); continue; }
    if (y < 0.8) { if (k < 0.02) put('boulder', 1); continue; } const c = field(x, z); if (c) { if (k > 0.97 && c > 0.7) put('hay'); continue; }
    if (k > 0.985) put('boulder', 1); else if (k > 0.955 && A < 0.8) put('tree'); else if (k > 0.94) put('shrub', 0);
  }
  return out;
}
export interface TreeData { /** x, y, z, kind (0 round, 1 pine) per tree. */ at: Float32Array }
export const WOOD = 480;
export function bakeWood(a: number, b: number): TreeData { const l: number[] = [], k = WOOD / TILE; for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) for (const p of bakeTile(a * k + i, b * k + j)) if (p.type === 'tree' || p.type === 'pine') l.push(p.x, p.y, p.z, p.type === 'pine' ? 1 : 0); return { at: Float32Array.from(l) }; }

export interface RoadData { mesh: QuadArrays; at: Float32Array }
/** One country road, laid on the ground cell by cell so it never sinks in. */
export function bakeRoad(id: number): RoadData {
  const m = new QuadMesh(), at: number[] = [], pts = ROADS[id];
  for (let k = 0; k < pts.length - 1; k++) {
    const [ax, az] = pts[k], [bx, bz] = pts[k + 1], alongX = ax !== bx, a = alongX ? ax : az, e = alongX ? bx : bz, s = Math.sign(e - a), end = k < pts.length - 2, stop = e + (end ? s * (ROAD / 2) : 0); let u = a + (k ? s * (ROAD / 2) : 0);
    while ((stop - u) * s > 0.01) {
      let v = (s > 0 ? Math.floor(u / CELL + 1.001) : Math.ceil(u / CELL - 1.001)) * CELL; if ((stop - v) * s < 0) v = stop; const corner = end && (v - (e - s * (ROAD / 2))) * s > 0.5, y = (q: number) => surface(alongX ? q : ax, alongX ? az : q) + 0.11, C = (q: number, o: number) => (alongX ? V(q, y(q), az + (o * ROAD) / 2) : V(ax + (o * ROAD) / 2, y(q), q));
      let P = [C(u, 1), C(v, 1), C(v, -1), C(u, -1)], T = [0, u / 8, 0, v / 8, 1, v / 8, 1, u / 8]; const n = P[1].clone().sub(P[0]).cross(P[2].clone().sub(P[0])).normalize(); if (n.y < 0) { P = P.reverse(); T = [T[6], T[7], T[4], T[5], T[2], T[3], T[0], T[1]]; n.negate(); }
      if (corner) T = P.flatMap((p) => [p.x / 7, p.z / 7]); m.free(P, [n, n, n, n], T, corner ? L.ASPHALT : L.ROAD, [1, 1, 1]); at.push((P[0].x + P[2].x) / 2, (P[0].z + P[2].z) / 2); u = v;
    }
  }
  return { mesh: m.arrays(), at: Float32Array.from(at) };
}

export const JOBS = { node: bakeNode, sector: bakeSector, site: bakeSite, far: bakeFar, verges: bakeVerges, tile: bakeTile, wood: bakeWood, road: bakeRoad, /** Heights alone, where a place is needed before its picture. */ rise: (a: number, b: number) => tileHeights(a, b).slice() };
export type Job = keyof typeof JOBS;
void coast;
