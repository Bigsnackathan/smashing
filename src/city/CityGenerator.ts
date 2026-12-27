import { Vector3 } from 'three';
import { Rng, V, hash2 } from '../core/util';
import { QuadMesh, type RGB } from '../render/GeoWriter';
import { L } from '../render/TextureLab';
import { Structure, type StructureSpec } from '../destruction/Structure';
import { PLATE, Terrain } from '../world/Terrain';
import { extendWorld, type Pad } from '../world/WorldMap';
import type { Piece } from '../world/Landmarks';

export const N = 12;            // blocks per side
export const PITCH = 60;        // block spacing
export const ROAD = 14;         // carriageway width
export const HALF = (N * PITCH) / 2;
export const roadAt = (i: number) => -HALF + i * PITCH;
export const LANE = 2.4;         // driving line, measured from the road axis

export type District = 'downtown' | 'midtown' | 'residential' | 'industrial' | 'park' | 'construction' | 'parking' | 'plaza';
export interface PropSpawn { type: string; x: number; y: number; z: number; ry: number; tint?: number }
export interface GroundQuad { x0: number; z0: number; x1: number; z1: number; chunk: number; q: number; layer: number; c: RGB; uv: [number, number, number, number]; rot: boolean }

export interface CityLayout {
  chunks: QuadMesh[];
  structures: Structure[];
  ground: GroundQuad[];
  props: PropSpawn[];
  districts: District[][];
  rooftops: Vector3[];
  highwayZ: number;
  terrain: Terrain; landmarks: Piece[]; pads: Pad[];
}

/** Distance of the plaza mirror plane north of the plaza centre. */
export const MIRROR_Z = 13.5;
const W: RGB = [1, 1, 1];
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
  const out: CityLayout = { chunks, structures: [], ground: [], props: [], districts: [], rooftops: [], highwayZ: roadAt(9), terrain: new Terrain(), landmarks: [], pads: [] };
  const prop = (type: string, x: number, z: number, ry = 0, tint?: number, y = 0) => out.props.push({ type, x, y, z, ry, tint });

  const X = V(1, 0, 0), Z = V(0, 0, 1), nZ = V(0, 0, -1), Y = V(0, 1, 0);
  /** Flat ground tile. With rot, v runs along x instead of z (roads heading east-west). */
  const ground = (x0: number, z0: number, x1: number, z1: number, layer: number, scale: number, rot = false, c: RGB = W, unit = false) => {
    const w = x1 - x0, d = z1 - z0, ch = chunkAt((x0 + x1) / 2, (z0 + z1) / 2);
    const j = 0.94 + hash2(x0, z0) * 0.12, cc: RGB = [c[0] * j, c[1] * j, c[2] * j];
    let uv: [number, number, number, number];
    let q: number;
    if (!rot) {
      uv = unit ? [0, 0, 1, 1] : [x0 / scale, -z1 / scale, x1 / scale, -z0 / scale];
      q = chunks[ch].quad(V(x0, 0, z1), X, nZ, Y, w, d, uv, layer, cc, 0);
    } else {
      uv = unit ? [0, 0, 1, 1] : [z0 / scale, x0 / scale, z1 / scale, x1 / scale];
      q = chunks[ch].quad(V(x0, 0, z0), Z, X, Y, d, w, uv, layer, cc, 0);
    }
    out.ground.push({ x0, z0, x1, z1, chunk: ch, q, layer, c: cc, uv, rot });
  };
  const addStructure = (s: StructureSpec) => {
    const st = new Structure(out.structures.length, s, chunkAt(s.x, s.z));
    st.buildIntact(chunks[st.chunk], rng); st.buildTrims(chunks[st.chunk], rng);
    out.structures.push(st);
    return st;
  };

  // ---- Roads -------------------------------------------------------------------------------
  const r2 = ROAD / 2, seg = (PITCH - ROAD - 6) / 5;
  for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
    const x = roadAt(i), z = roadAt(j);
    for (const [a, b] of [[-r2, -r2], [0, -r2], [-r2, 0], [0, 0]]) ground(x + a, z + b, x + a + r2, z + b + r2, L.ASPHALT, 7);
    if (j < N) { // north-south
      ground(x - r2, z + r2, x + r2, z + r2 + 3, L.CROSSWALK, 1, false, W, true);
      for (let k = 0; k < 5; k++) ground(x - r2, z + r2 + 3 + k * seg, x + r2, z + r2 + 3 + (k + 1) * seg, L.ROAD, 1, false, W, true);
      ground(x - r2, z + PITCH - r2 - 3, x + r2, z + PITCH - r2, L.CROSSWALK, 1, false, W, true);
    }
    if (i < N) { // east-west
      ground(x + r2, z - r2, x + r2 + 3, z + r2, L.CROSSWALK, 1, true, W, true);
      for (let k = 0; k < 5; k++) ground(x + r2 + 3 + k * seg, z - r2, x + r2 + 3 + (k + 1) * seg, z + r2, L.ROAD, 1, true, W, true);
      ground(x + PITCH - r2 - 3, z - r2, x + PITCH - r2, z + r2, L.CROSSWALK, 1, true, W, true);
    }
    // Traffic lights on two corners of each inner crossing.
    if (i > 0 && j > 0 && i < N && j < N) {
      prop('trafficlight', x + r2 + 0.7, z + r2 + 0.7, Math.PI); prop('trafficlight', x - r2 - 0.7, z - r2 - 0.7, 0);
    }
  }

  // ---- Blocks ------------------------------------------------------------------------------
  const SW = 4, inner = PITCH - ROAD - SW * 2; // sidewalk, usable lot
  for (let i = 0; i < N; i++) {
    out.districts.push([]);
    for (let j = 0; j < N; j++) {
      const d = districtOf(i, j);
      out.districts[i].push(d);
      const x0 = roadAt(i) + r2, z0 = roadAt(j) + r2, x1 = x0 + PITCH - ROAD, z1 = z0 + PITCH - ROAD;
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      const e = (x1 - x0) / 6;
      for (let k = 0; k < 6; k++) {
        ground(x0 + k * e, z0, x0 + (k + 1) * e, z0 + SW, L.SIDEWALK, 4); ground(x0 + k * e, z1 - SW, x0 + (k + 1) * e, z1, L.SIDEWALK, 4);
      }
      for (let k = 0; k < 5; k++) {
        const f = inner / 5;
        ground(x0, z0 + SW + k * f, x0 + SW, z0 + SW + (k + 1) * f, L.SIDEWALK, 4); ground(x1 - SW, z0 + SW + k * f, x1, z0 + SW + (k + 1) * f, L.SIDEWALK, 4);
      }
      const lot = { downtown: L.SIDEWALK, midtown: L.ASPHALT, residential: L.GRASS, industrial: L.CONCRETE, park: L.GRASS, construction: L.DIRT, parking: L.PARKING, plaza: L.SIDEWALK }[d];
      const scale = d === 'parking' ? 7.6 : d === 'downtown' || d === 'plaza' ? 3 : 6;
      for (let a = 0; a < 5; a++) for (let b = 0; b < 5; b++) {
        const f = inner / 5, gx = x0 + SW + a * f, gz = z0 + SW + b * f;
        ground(gx, gz, gx + f, gz + f, lot, scale, false, W, d === 'parking');
      }
      // Kerbs
      const ch = chunks[chunkAt(cx, cz)], kc: RGB = [0.95, 0.94, 0.9];
      ch.box(cx, 0, z0 + 0.1, x1 - x0, 0.13, 0.2, L.CONCRETE, kc); ch.box(cx, 0, z1 - 0.1, x1 - x0, 0.13, 0.2, L.CONCRETE, kc);
      ch.box(x0 + 0.1, 0, cz, 0.2, 0.13, z1 - z0, L.CONCRETE, kc); ch.box(x1 - 0.1, 0, cz, 0.2, 0.13, z1 - z0, L.CONCRETE, kc);

      // Street furniture shared by every block
      for (let k = 0; k < 3; k++) {
        const t = x0 + 8 + k * 15;
        prop('lamp', t, z0 + 0.8, 0); prop('lamp', x1 - (t - x0), z1 - 0.8, Math.PI);
        if (d !== 'industrial' && rng.chance(0.75)) prop('tree', t + 7, z0 + 1.3, rng.range(0, 6)); 
        if (d !== 'industrial' && rng.chance(0.75)) prop('tree', x0 + 1.3, z0 + 12 + k * 13, rng.range(0, 6));
      }
      prop('hydrant', x1 - 5, z0 + 0.8, 0); prop('bin', x0 + 6, z1 - 1.2, 0);
      if (rng.chance(0.6)) prop('bench', cx + 6, z0 + 3.2, 0);
      if (d === 'midtown' || d === 'downtown') { prop('mailbox', cx - 5, z1 - 1, Math.PI); prop('sign', x1 - 2, z1 - 0.9, 0); if (rng.chance(0.5)) prop('bench', cx - 9, z1 - 3.2, Math.PI); }
      // Parked cars
      for (let k = 0; k < 2; k++) if (rng.chance(d === 'downtown' ? 0.45 : 0.6)) prop(rng.pick(['sedan', 'sedan', 'suv', 'van', 'pickup']), x0 + 10 + k * 24 + rng.range(-3, 3), z0 - 1.25, Math.PI / 2, rng.int(0, 11));

      const sidewalkIn = { x0: x0 + SW, z0: z0 + SW, x1: x1 - SW, z1: z1 - SW };
      fillBlock(d, cx, cz, sidewalkIn, i, j);
    }
  }

  function tower(x: number, z: number, nx: number, nz: number, ny: number, style: number, bw = 4) {
    const styles = [
      { body: L.CURTAIN, ground: L.LOBBY, tint: [0.95, 1, 1.05] as RGB, material: 'glass' as const },
      { body: L.CURTAIN_DARK, ground: L.LOBBY, tint: [1, 1, 1] as RGB, material: 'glass' as const },
      { body: L.OFFICE, ground: L.LOBBY, tint: [1, 0.98, 0.94] as RGB, material: 'concrete' as const },
      { body: L.STONE_WIN, ground: L.SHOP_C, tint: [1, 1, 1] as RGB, material: 'concrete' as const },
    ];
    const s = styles[style % 4];
    const b = addStructure({ kind: 'building', x, y: 0, z, nx, nz, ny, bw, bd: bw, fh: 3.7, ground: s.ground, body: s.body, side: s.body, tint: s.tint, material: s.material, roof: 'flat', core: true, name: 'tower' });
    if (ny > 14 && nx > 4 && nz > 4) {
      const top = addStructure({ kind: 'building', x, y: b.height, z, nx: nx - 2, nz: nz - 2, ny: Math.max(3, Math.round(ny * 0.35)), bw, bd: bw, fh: 3.7, ground: s.body, body: s.body, side: s.body, tint: s.tint, material: s.material, roof: 'flat', core: true, name: 'tower' });
      b.above = top; top.below = b;
      out.rooftops.push(V(x, b.height + top.height + 0.1, z));
    } else out.rooftops.push(V(x, b.height + 0.1, z));
  }

  /** A stack of shrinking structures; each stands on the one below and falls with it. */
  function stack(list: Omit<StructureSpec, 'x' | 'y' | 'z' | 'kind'>[], x: number, z: number) {
    let y = 0, below: Structure | null = null;
    for (const q of list) { const s: Structure = addStructure({ ...q, kind: 'building', x, y, z }); if (below) { below.above = s; s.below = below; } below = s; y += s.height; }
    out.rooftops.push(V(x, y + 0.1, z));
  }
  function spire(x: number, z: number) {
    const o = { bw: 3.6, bd: 3.6, fh: 3.7, ground: L.STONE_WIN, body: L.STONE_WIN, side: L.STONE_WIN, tint: [1.12, 1.14, 1.16] as RGB, material: 'concrete' as const, roof: 'flat' as const, core: true, name: 'tower' };
    stack([10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => ({ ...o, nx: n, nz: n, ny: n === 10 ? 5 : n > 2 ? 4 : 3, ground: n === 10 ? L.LOBBY : o.body, core: n > 2 })), x, z);
  }
  function deco(x: number, z: number) {
    const o = { bw: 4, bd: 4, fh: 3.7, ground: L.DECO, body: L.DECO, side: L.DECO, tint: [1.08, 0.98, 0.84] as RGB, material: 'concrete' as const, roof: 'flat' as const, core: true, name: 'tower' };
    stack([[9, 8], [7, 14], [5, 8], [3, 6]].map(([n, ny], i) => ({ ...o, nx: n, nz: n, ny, ground: i ? L.DECO : L.LOBBY })), x, z);
  }

  function fillBlock(d: District, cx: number, cz: number, lot: { x0: number; z0: number; x1: number; z1: number }, i: number, j: number) {
    if (d === 'downtown') {
      const k = rng.next();
      if (i === 6 && j === 4) spire(cx, cz); else if (i === 4 && j === 5) deco(cx, cz);
      else if (k < 0.34) tower(cx, cz, 8, 8, rng.int(20, 30), rng.int(0, 3));
      else if (k < 0.7) { tower(cx - 10, cz, 4, 8, rng.int(12, 24), rng.int(0, 3)); tower(cx + 10, cz, 4, 7, rng.int(9, 20), rng.int(0, 3)); }
      else for (const [a, b] of [[-10, -10], [10, -10], [-10, 10], [10, 10]]) tower(cx + a, cz + b, 4, 4, rng.int(7, 18), rng.int(0, 3));
      prop('planter', lot.x0 + 0.5, cz, 0); prop('planter', lot.x1 - 0.5, cz, 0);
    } else if (d === 'midtown') {
      for (const [a, b] of [[-10, -10.5], [10, -10.5], [-10, 10.5], [10, 10.5]]) {
        const st = rng.int(0, 3);
        const body = [L.BRICK_WIN, L.BRICK_TWIN, L.STONE_WIN, L.STUCCO_WIN][st];
        const s = addStructure({
          kind: 'building', x: cx + a, y: 0, z: cz + b, nx: 4, nz: 4, ny: rng.int(3, 7), bw: 4, bd: 4, fh: 3.5, ground: rng.pick([L.SHOP_A, L.SHOP_B, L.SHOP_C]), body, side: body,
          tint: rng.pick<RGB>([[1, 1, 1], [1.1, 0.98, 0.9], [0.9, 0.95, 1], [1.05, 1.02, 0.95]]), material: st < 2 ? 'brick' : 'concrete', roof: 'flat', core: false, name: 'block',
        });
        if (rng.chance(0.4)) out.rooftops.push(V(s.spec.x, s.height + 0.1, s.spec.z));
      }
      prop('dumpster', cx, cz + 4, 0.2); prop('dumpster', cx + 0.4, cz - 6, 1.6); prop('crate', cx - 1, cz, 0.3); prop('crate', cx + 1, cz + 0.6, 0.9); prop('barrel', cx, cz - 2.5, 0);
    } else if (d === 'residential') {
      const tints: RGB[] = [[1, 1, 1], [0.8, 0.92, 1], [1.05, 0.95, 0.78], [0.86, 1, 0.86], [1.05, 0.84, 0.78], [0.78, 0.8, 0.84]];
      for (const sz of [-1, 1]) for (const k of [-1, 0, 1]) {
        const x = cx + k * 12.8, z = cz + sz * 10.5;
        addStructure({
          kind: 'building', x, y: 0, z, nx: 2, nz: 2, ny: rng.chance(0.7) ? 2 : 1, bw: rng.pick([4, 4.4]), bd: 4.2, fh: 3, ground: L.SIDING_WIN, body: L.SIDING_WIN, side: L.SIDING_WIN, door: { side: sz > 0 ? 0 : 2, layer: L.SIDING_DOOR },
          tint: rng.pick(tints), material: 'wood', roof: 'gable', core: false, name: 'house',
        });
        if (rng.chance(0.6)) prop('tree', x + 5.8, z - sz * 6.5, rng.range(0, 6));
        for (let f = 0; f < 4; f++) prop('fence', x - 5 + f * 2.5, cz + sz * 1.6, 0);
        if (rng.chance(0.4)) prop('bbq', x + rng.range(-3, 3), z - sz * 6, rng.range(0, 6));
        if (rng.chance(0.5)) prop('mailbox', x + 2.6, z + sz * 7.2, sz > 0 ? 0 : Math.PI);
      }
    } else if (d === 'industrial') {
      const two = rng.chance(0.5);
      for (const s of two ? [-1, 1] : [-1]) addStructure({
        kind: 'building', x: cx, y: 0, z: cz + s * 10, nx: 7, nz: 3, ny: 2, bw: 5, bd: 5, fh: 4.4, ground: L.METAL, body: L.METAL_WIN, side: L.METAL_WIN, door: { side: s > 0 ? 0 : 2, layer: L.ROLLDOOR, every: 2 },
        tint: rng.pick<RGB>([[1, 1, 1], [0.75, 0.9, 1], [1.1, 0.85, 0.7]]), material: 'metal', roof: 'flat', core: false, name: 'warehouse',
      });
      if (!two) {
        for (let k = 0; k < 4; k++) { prop('container', cx - 13 + k * 8, cz + 12, Math.PI / 2, k); if (rng.chance(0.6)) prop('container', cx - 13 + k * 8, cz + 12, Math.PI / 2, k + 3, 2.62); }
        prop('tank', cx + 12, cz + 4, 0); prop('truck', cx - 4, cz + 4, Math.PI / 2, 3);
      }
      for (let k = 0; k < 6; k++) prop('barrel', cx - 12 + k * 1.1 + rng.range(-0.2, 0.2), cz + rng.range(-0.5, 0.9), 0, 1);
      for (let k = 0; k < 4; k++) prop('crate', cx + 8 + (k % 2) * 1.15, cz + (k > 1 ? 1.2 : 0), rng.range(-0.2, 0.2));
    } else if (d === 'park') {
      for (let k = 0; k < 22; k++) { const x = rng.range(lot.x0 + 2, lot.x1 - 2), z = rng.range(lot.z0 + 2, lot.z1 - 2); if (Math.abs(x - cx) > 5 && Math.abs(z - cz) > 3) prop('tree', x, z, rng.range(0, 6)); }
      for (let k = 0; k < 5; k++) { prop('bench', cx - 12 + k * 6, cz - 2.4, 0); prop('rock', rng.range(lot.x0 + 3, lot.x1 - 3), rng.range(lot.z0 + 3, lot.z1 - 3), rng.range(0, 6)); }
      prop('statue', cx, cz + 1.5, 0); prop('bin', cx + 4, cz - 2.4, 0);
    } else if (d === 'construction') {
      addStructure({
        kind: 'building', x: cx - 6, y: 0, z: cz, nx: 4, nz: 5, ny: 6, bw: 5, bd: 5, fh: 3.8, ground: L.CONCRETE, body: L.CONCRETE, side: L.CONCRETE, tint: [1, 1, 1], material: 'concrete', roof: 'flat', core: false, skeleton: 0.8, name: 'site',
      });
      prop('crane', cx + 12, cz - 8, 0.6);
      for (let k = 0; k < 5; k++) { prop('pipe', cx + 9, cz + 2 + k * 1.0, 0); prop('barrier', lot.x0 + 4 + k * 7, lot.z0 + 0.6, 0); prop('cone', lot.x0 + 7 + k * 7, lot.z0 - 0.6, 0); }
      for (let k = 0; k < 5; k++) prop('girder', cx + 12, cz + 9 + k * 0.7, 0);
      for (let k = 0; k < 6; k++) prop('crate', cx + 14 - (k % 3) * 1.15, cz + 14 + (k > 2 ? 1.2 : 0), 0.05 * k);
      prop('truck', cx + 15, cz - 14, 0, 5); prop('barrel', cx + 8, cz + 14, 0, 1); prop('barrel', cx + 7, cz + 14.4, 0, 1);
    } else if (d === 'parking') {
      const f = inner / 5;
      for (let a = 0; a < 15; a++) for (const b of [0, 2, 4]) if (rng.chance(0.62)) prop(rng.pick(['sedan', 'sedan', 'suv', 'pickup', 'van']), lot.x0 + (a + 0.5) * (f / 3), lot.z0 + (b + 0.5) * f, rng.chance(0.5) ? 0 : Math.PI, rng.int(0, 11));
      prop('bus', cx, lot.z0 + 1.5 * f, Math.PI / 2, 2);
    } else if (d === 'plaza') {
      prop('statue', cx, cz, 0);
      for (let k = 0; k < 8; k++) if (k !== 6) { const a = (k / 8) * Math.PI * 2; prop(k % 2 ? 'bench' : 'planter', cx + Math.cos(a) * 9, cz + Math.sin(a) * 9, -a + Math.PI / 2); }
      for (let k = 0; k < 6; k++) prop('cafetable', cx - 13 + (k % 3) * 2.6, cz + 11 + (k > 2 ? 2.6 : 0), k);
      // The mirror pavilion: a dark booth with an opening on its south face
      const m = chunks[chunkAt(cx, cz)], bz = cz - MIRROR_Z, dark: RGB = [0.22, 0.22, 0.24], fr: RGB = [0.62, 0.5, 0.3];
      m.box(cx - 2.75, 0, bz - 2.6, 0.3, 4.4, 5.2, L.CONCRETE, dark); m.box(cx + 2.75, 0, bz - 2.6, 0.3, 4.4, 5.2, L.CONCRETE, dark); m.box(cx, 0, bz - 5.2, 5.8, 4.4, 0.3, L.CONCRETE, dark); m.box(cx, 4.4, bz - 2.6, 5.8, 0.3, 5.5, L.CONCRETE, dark);
      m.quad(V(cx - 2.6, 4.39, bz - 5), X, Z, V(0, -1, 0), 5.2, 5, [0, 0, 1, 1], L.CONCRETE, dark);
      m.box(cx - 2.75, 0, bz + 0.1, 0.45, 4.7, 0.35, L.CONCRETE, fr); m.box(cx + 2.75, 0, bz + 0.1, 0.45, 4.7, 0.35, L.CONCRETE, fr); m.box(cx, 4.25, bz + 0.1, 5.9, 0.45, 0.35, L.CONCRETE, fr); m.box(cx, 0, bz + 0.1, 5.9, 0.12, 0.35, L.CONCRETE, fr);
      for (const [a, b] of [[-15, -15], [15, -15], [15, 15]]) prop('tree', cx + a, cz + b, a);
    }
  }

  // ---- Elevated highway: independent spans that can each be knocked down ---------------------
  for (let k = 0; k < N * 3; k++) {
    const len = PITCH / 3;
    addStructure({
      kind: 'highway', x: -HALF + (k + 0.5) * len, y: 0, z: out.highwayZ, nx: 1, nz: 1, ny: 1, bw: len, bd: ROAD + 1.6, fh: 8.6, ground: L.CONCRETE, body: L.CONCRETE, side: L.CONCRETE,
      tint: [1, 1, 1], material: 'concrete', roof: 'deck', core: false, skeleton: 1.4, name: 'highway',
    });
  }
  extendWorld({ out, add: addStructure, prop, chunkAt });
  return out;
}
