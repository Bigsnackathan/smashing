import { Vector3 } from 'three';
import { Rng } from '../core/util';
import { QuadMesh } from '../render/GeoWriter';
import { Terrain } from '../world/Terrain';
import { extendWorld, type Pad } from '../world/WorldMap';
import type { Piece } from '../world/Landmarks';
import { HALF, PITCH, PLATE, ROAD, roadAt } from '../world/Atlas';
import { makeBuilder, type District, type Out } from './Blocks';
export { HALF, PITCH, ROAD, roadAt };
export { MIRROR_Z, type District, type GroundQuad, type PropSpawn } from './Blocks';

export const N = 12;            // blocks per side of the first city
export const LANE = 2.4;         // driving line, measured from the road axis

export interface CityLayout extends Out { chunks: QuadMesh[]; districts: District[][]; highwayZ: number; terrain: Terrain; landmarks: Piece[]; pads: Pad[]; rooftops: Vector3[]; /** Ground outside the street grid that can be dug up: chunk, quad, and quads that go with it. */ beds: [number, number, number[]?][] }
const CHUNK = 2; // blocks per chunk side

export function districtOf(i: number, j: number): District {
  const special: Record<string, District> = {
    '6,7': 'park', '7,7': 'park', '3,5': 'parking', '8,4': 'parking', '9,8': 'parking', '4,7': 'construction', '7,3': 'construction', '5,6': 'plaza',
  };
  const k = special[`${i},${j}`];
  if (k) return k;
  const d = Math.max(Math.abs(i - 5.5), Math.abs(j - 5));
  if (d <= 1.6) return 'downtown';
  if (i >= 8 && j <= 4) return 'industrial';
  if (d <= 3.1) return 'midtown';
  return 'residential';
}

/** The first city, built whole before play starts. Everything else is streamed. */
export function generateCity(seed = 2026): CityLayout {
  const rng = new Rng(seed);
  const cn = Math.ceil((N + 1) / CHUNK);
  const chunks = Array.from({ length: cn * cn }, () => new QuadMesh());
  const outer = new Map<string, number>();
  const chunkAt = (x: number, z: number) => {
    if (Math.abs(x) > PLATE || Math.abs(z) > PLATE) { // regions outside the grid get their own chunks
      const k = `${Math.floor(x / 150)},${Math.floor(z / 150)}`; let i = outer.get(k); if (i === undefined) { i = chunks.push(new QuadMesh()) - 1; outer.set(k, i); } return i;
    }
    const a = Math.min(cn - 1, Math.max(0, Math.floor((x + HALF + PITCH / 2) / (PITCH * CHUNK))));
    const b = Math.min(cn - 1, Math.max(0, Math.floor((z + HALF + PITCH / 2) / (PITCH * CHUNK))));
    return b * cn + a;
  };
  const out: CityLayout = { chunks, structures: [], ground: [], props: [], districts: [], rooftops: [], highwayZ: roadAt(9), terrain: new Terrain(), landmarks: [], pads: [], beds: [] };
  const b = makeBuilder({ out, rng, chunkAt, chunks });
  for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) b.road(i, j, j < N, i < N, i > 0 && j > 0 && i < N && j < N);
  for (let i = 0; i < N; i++) { out.districts.push([]); for (let j = 0; j < N; j++) { const d = districtOf(i, j); out.districts[i].push(d); b.block(i, j, d); } }
  for (let k = 0; k < N * 3; k++) b.span(-HALF + (k + 0.5) * (PITCH / 3), out.highwayZ);
  extendWorld({ out, add: b.addStructure, prop: b.prop, chunkAt });
  return out;
}
