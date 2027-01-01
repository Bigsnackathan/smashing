import { Vector3 } from 'three';
import { Rng, V, hash2 } from '../core/util';
import { QuadMesh, type RGB } from '../render/GeoWriter';
import { L } from '../render/TextureLab';
import { Structure, type StructureSpec } from '../destruction/Structure';
import { PITCH, ROAD, roadAt, type City } from '../world/Atlas';

export type District = 'downtown' | 'midtown' | 'residential' | 'industrial' | 'park' | 'construction' | 'parking' | 'plaza'
  | 'apartments' | 'mall' | 'port' | 'tankfarm' | 'casino' | 'lodges' | 'school' | 'strip';
export interface PropSpawn { type: string; x: number; y: number; z: number; ry: number; tint?: number }
export interface GroundQuad { x0: number; z0: number; x1: number; z1: number; chunk: number; q: number; layer: number; c: RGB; uv: [number, number, number, number]; rot: boolean; /** Heights of the corners x0 z0, x1 z0, x0 z1, x1 z1, for ground that lies on top of a street or on a slope; quads that go with it; how far a kerb stands out of the street. */ y?: number[]; also?: number[]; kerb?: number }


/** Where a builder puts what it makes. */
export interface Out { structures: Structure[]; ground: GroundQuad[]; props: PropSpawn[]; rooftops: Vector3[] }
export interface BuilderOptions {
  out: Out; rng: Rng; chunkAt: (x: number, z: number) => number;
  /** Null gives only the list of buildings, without any geometry. */
  chunks: QuadMesh[] | null;
  /** Seeds for each building's own details, so that leaving geometry out does not change the plan of a block. */
  seed?: number; tree?: string; idBase?: number;
}
/** Distance of the plaza mirror plane north of the plaza centre. */
export const MIRROR_Z = 13.5;
const W: RGB = [1, 1, 1];
export type Builder = ReturnType<typeof makeBuilder>;

/** Lays roads and fills city blocks. Used for the first city up front and for all others as the player comes near. */
export function makeBuilder({ out, rng, chunkAt, chunks, seed, tree = 'tree', idBase = 0 }: BuilderOptions) {
  const prop = (type: string, x: number, z: number, ry = 0, tint?: number, y = 0) => { if (type === 'tree') type = tree; out.props.push({ type, x, y, z, ry, tint }); };
  const X = V(1, 0, 0), Z = V(0, 0, 1), nZ = V(0, 0, -1), Y = V(0, 1, 0), r2 = ROAD / 2, seg = (PITCH - ROAD - 6) / 5;
  /** Flat ground tile. With rot, v runs along x instead of z (roads heading east-west). */
  const ground = (x0: number, z0: number, x1: number, z1: number, layer: number, scale: number, rot = false, c: RGB = W, unit = false) => {
    if (!chunks) return; const w = x1 - x0, d = z1 - z0, ch = chunkAt((x0 + x1) / 2, (z0 + z1) / 2);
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
    const n = out.structures.length, st = new Structure(idBase + n, s, chunkAt(s.x, s.z)), r = seed === undefined ? rng : new Rng(seed * 131 + n * 7919);
    if (chunks) { st.buildIntact(chunks[st.chunk], r); st.buildTrims(chunks[st.chunk], r); }
    out.structures.push(st);
    return st;
  };
  /** A crossing and the roads that leave it to the south and east. */
  function road(i: number, j: number, south: boolean, east: boolean, lights: boolean) {
    const x = roadAt(i), z = roadAt(j);
    for (const [a, b] of [[-r2, -r2], [0, -r2], [-r2, 0], [0, 0]]) ground(x + a, z + b, x + a + r2, z + b + r2, L.ASPHALT, 7);
    if (south) { // north-south
      ground(x - r2, z + r2, x + r2, z + r2 + 3, L.CROSSWALK, 1, false, W, true);
      for (let k = 0; k < 5; k++) ground(x - r2, z + r2 + 3 + k * seg, x + r2, z + r2 + 3 + (k + 1) * seg, L.ROAD, 1, false, W, true);
      ground(x - r2, z + PITCH - r2 - 3, x + r2, z + PITCH - r2, L.CROSSWALK, 1, false, W, true);
    }
    if (east) { // east-west
      ground(x + r2, z - r2, x + r2 + 3, z + r2, L.CROSSWALK, 1, true, W, true);
      for (let k = 0; k < 5; k++) ground(x + r2 + 3 + k * seg, z - r2, x + r2 + 3 + (k + 1) * seg, z + r2, L.ROAD, 1, true, W, true);
      ground(x + PITCH - r2 - 3, z - r2, x + PITCH - r2, z + r2, L.CROSSWALK, 1, true, W, true);
    }
    if (lights) { prop('trafficlight', x + r2 + 0.7, z + r2 + 0.7, Math.PI); prop('trafficlight', x - r2 - 0.7, z - r2 - 0.7, 0); }
  }
  const SW = 4, inner = PITCH - ROAD - SW * 2; // sidewalk, usable lot
  function block(i: number, j: number, d: District) {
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
      const lot = { downtown: L.SIDEWALK, midtown: L.ASPHALT, residential: L.GRASS, industrial: L.CONCRETE, park: L.GRASS, construction: L.DIRT, parking: L.PARKING, plaza: L.SIDEWALK, apartments: L.GRASS, mall: L.PARKING, port: L.CONCRETE, tankfarm: L.CONCRETE, casino: L.SIDEWALK, lodges: L.GRASS, school: L.GRASS, strip: L.PARKING }[d];
      const scale = d === 'parking' || d === 'mall' || d === 'strip' ? 7.6 : d === 'casino' || d === 'downtown' || d === 'plaza' ? 3 : 6;
      for (let a = 0; a < 5; a++) for (let b = 0; b < 5; b++) {
        const f = inner / 5, gx = x0 + SW + a * f, gz = z0 + SW + b * f;
        ground(gx, gz, gx + f, gz + f, lot, scale, false, W, lot === L.PARKING);
      }
      // Kerbs
      const kc: RGB = [0.95, 0.94, 0.9]; if (chunks) { const ch = chunks[chunkAt(cx, cz)];
      for (const [a, b, e, f] of [[x0, z0, x1, z0 + 0.2], [x0, z1 - 0.2, x1, z1], [x0, z0, x0 + 0.2, z1], [x1 - 0.2, z0, x1, z1]]) { // a kerb sinks into a crater with its street
        const [q] = ch.box((a + e) / 2, 0, (b + f) / 2, e - a, 0.13, f - b, L.CONCRETE, kc); out.ground.push({ x0: a, z0: b, x1: e, z1: f, chunk: chunkAt(cx, cz), q: q + 4, also: [q, q + 1, q + 2, q + 3], layer: L.CONCRETE, c: kc, uv: [a / 4, -f / 4, e / 4, -b / 4], rot: false, y: [0, 0, 0, 0], kerb: 0.13 }); } }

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
      if (!chunks) return; const m = chunks[chunkAt(cx, cz)], bz = cz - MIRROR_Z, dark: RGB = [0.22, 0.22, 0.24], fr: RGB = [0.62, 0.5, 0.3];
      m.box(cx - 2.75, 0, bz - 2.6, 0.3, 4.4, 5.2, L.CONCRETE, dark); m.box(cx + 2.75, 0, bz - 2.6, 0.3, 4.4, 5.2, L.CONCRETE, dark); m.box(cx, 0, bz - 5.2, 5.8, 4.4, 0.3, L.CONCRETE, dark); m.box(cx, 4.4, bz - 2.6, 5.8, 0.3, 5.5, L.CONCRETE, dark);
      m.quad(V(cx - 2.6, 4.39, bz - 5), X, Z, V(0, -1, 0), 5.2, 5, [0, 0, 1, 1], L.CONCRETE, dark);
      m.box(cx - 2.75, 0, bz + 0.1, 0.45, 4.7, 0.35, L.CONCRETE, fr); m.box(cx + 2.75, 0, bz + 0.1, 0.45, 4.7, 0.35, L.CONCRETE, fr); m.box(cx, 4.25, bz + 0.1, 5.9, 0.45, 0.35, L.CONCRETE, fr); m.box(cx, 0, bz + 0.1, 5.9, 0.12, 0.35, L.CONCRETE, fr);
      for (const [a, b] of [[-15, -15], [15, -15], [15, 15]]) prop('tree', cx + a, cz + b, a);
    } else extra(d, cx, cz, lot);
  }
  const pastel: RGB[] = [[1, 1, 1], [1.08, 0.96, 0.86], [0.92, 0.97, 1.04], [1.1, 0.9, 0.78], [0.88, 0.95, 0.9]];
  function extra(d: District, cx: number, cz: number, lot: { x0: number; z0: number; x1: number; z1: number }) {
    const car = (x: number, z: number, ry: number) => prop(rng.pick(['sedan', 'sedan', 'suv', 'pickup', 'van']), x, z, ry, rng.int(0, 11));
    const b = (o: Partial<StructureSpec> & Pick<StructureSpec, 'x' | 'z' | 'nx' | 'nz' | 'ny'>) => addStructure({ kind: 'building', y: 0, bw: 4, bd: 4, fh: 3.5, ground: L.SHOP_A, body: L.BRICK_WIN, side: L.BRICK_WIN, tint: [1, 1, 1], material: 'brick', roof: 'flat', core: false, name: 'block', ...o });
    if (d === 'apartments') { // two long slabs round a green court
      const st = rng.pick([[L.STUCCO_WIN, 'concrete'], [L.BRICK_TWIN, 'brick'], [L.STONE_WIN, 'concrete']] as const), tint = rng.pick(pastel);
      for (const k of [-1, 1]) { const s = b({ x: cx, z: cz + k * 12.5, nx: 8, nz: 3, ny: rng.int(6, 11), ground: st[0], body: st[0], side: st[0], material: st[1], tint, core: true, fh: 3.2 }); if (rng.chance(0.4)) out.rooftops.push(V(cx, s.height + 0.1, s.spec.z)); }
      for (let k = 0; k < 5; k++) prop('tree', cx - 14 + k * 7, cz + rng.range(-2, 2), rng.range(0, 6)); prop('bench', cx + 3, cz + 3, 0); prop('bench', cx - 5, cz - 3, Math.PI);
    } else if (d === 'mall' || d === 'strip') {
      const big = d === 'mall'; b({ x: cx, z: lot.z0 + (big ? 8.5 : 5.5), nx: 7, nz: big ? 3 : 2, ny: big ? 2 : 1, bw: 5, bd: 5, fh: 4.6, ground: rng.pick([L.SHOP_A, L.SHOP_B, L.SHOP_C]), body: L.STUCCO, side: L.STUCCO, material: 'concrete', tint: rng.pick(pastel) });
      for (let r = 0; r < (big ? 1 : 2); r++) for (let a = 0; a < 13; a++) if (rng.chance(0.55)) car(lot.x0 + (a + 0.7) * 2.7, lot.z1 - 4 - r * 7.6, r ? Math.PI : 0); for (let k = 0; k < 3; k++) prop('lamp', cx - 12 + k * 12, lot.z1 - 8, 0);
    } else if (d === 'port') {
      for (let a = 0; a < 4; a++) for (let c = 0; c < 4; c++) { const h = rng.int(0, 3); for (let y = 0; y < h; y++) prop('container', lot.x0 + 5 + a * 9.4 + rng.range(-0.1, 0.1), lot.z0 + 4 + c * 9, Math.PI / 2, rng.int(0, 11), y * 2.62); }
      if (rng.chance(0.35)) prop('crane', cx + 4.5, cz + 0.4, rng.range(0, 6)); prop('truck', cx + 14, cz + 13, 0, rng.int(0, 11));
    } else if (d === 'tankfarm') {
      for (let a = 0; a < 3; a++) for (let c = 0; c < 3; c++) if (rng.chance(0.8)) prop('tank', lot.x0 + 7 + a * 11, lot.z0 + 7 + c * 11, 0);
      b({ x: lot.x1 - 4.2, z: cz, nx: 1, nz: 4, ny: 2, bw: 6, bd: 5, fh: 4, ground: L.METAL, body: L.METAL_WIN, side: L.METAL_WIN, material: 'metal', name: 'warehouse' }); for (let k = 0; k < 4; k++) prop('pipe', cx - 8 + k * 4.4, lot.z1 - 3, 0);
    } else if (d === 'casino') {
      const g = rng.pick<RGB>([[1.2, 0.95, 0.55], [1.15, 0.6, 0.5], [0.7, 0.85, 1.15], [1, 1, 1]]); b({ x: cx, z: cz, nx: 8, nz: 7, ny: 2, fh: 5, ground: L.LOBBY, body: L.DECO, side: L.DECO, material: 'concrete', tint: g, core: true, name: 'tower' });
      const base = out.structures[out.structures.length - 1], s = b({ x: cx, z: cz, nx: rng.int(4, 6), nz: 3, ny: rng.int(12, 24), fh: 3.6, y: base.height, ground: L.DECO, body: rng.pick([L.CURTAIN, L.DECO, L.CURTAIN_DARK]), side: L.DECO, material: 'concrete', tint: g, core: true, name: 'tower' }); base.above = s; s.below = base; out.rooftops.push(V(cx, base.height + s.height + 0.1, cz));
    } else if (d === 'lodges') {
      for (const [a, c] of [[-10, -9], [10, -9], [-10, 10], [10, 10]]) { b({ x: cx + a, z: cz + c, nx: 3, nz: 2, ny: rng.int(1, 2), bd: 4.6, fh: 3.1, ground: L.SIDING_WIN, body: L.SIDING_WIN, side: L.SIDING_WIN, door: { side: c > 0 ? 0 : 2, layer: L.SIDING_DOOR }, material: 'wood', roof: 'gable', tint: rng.pick<RGB>([[0.62, 0.44, 0.3], [0.7, 0.5, 0.36], [0.5, 0.4, 0.34]]), name: 'house' }); prop('tree', cx + a * 0.1, cz + c * 0.6, 1); if (rng.chance(0.5)) prop('log', cx + a, cz + c * 0.25, 0.2); }
    } else if (d === 'school') {
      const s = b({ x: cx, z: cz - 9, nx: 8, nz: 3, ny: 3, ground: L.BRICK_TWIN, body: L.BRICK_TWIN, side: L.BRICK_TWIN, tint: [1.05, 0.95, 0.9] }); out.rooftops.push(V(cx, s.height + 0.1, cz - 9)); prop('bus', cx - 6, cz + 3, Math.PI / 2, 9); prop('bus', cx + 7, cz + 3, Math.PI / 2, 9);
      for (let k = 0; k < 8; k++) prop('fence', cx - 9 + k * 2.5, cz + 15, 0);
    }
  }
  /** Elevated highway: independent spans that can each be knocked down. */
  function span(x: number, z: number) {
    addStructure({ kind: 'highway', x, y: 0, z, nx: 1, nz: 1, ny: 1, bw: PITCH / 3, bd: ROAD + 1.6, fh: 8.6, ground: L.CONCRETE, body: L.CONCRETE, side: L.CONCRETE, tint: [1, 1, 1], material: 'concrete', roof: 'deck', core: false, skeleton: 1.4, name: 'highway' });
  }
  return { ground, addStructure, prop, road, block, span, rng };
}

/** What stands on a block of a streamed city. */
export function planBlock(c: City, i: number, j: number): District {
  const u = i - c.i0, v = j - c.j0, w = c.i1 - c.i0, h = c.j1 - c.j0, k = hash2(i * 3.7 + 1, j * 5.3 + c.id), edge = Math.min(u, v, w - 1 - u, h - 1 - v);
  const pick = (...l: [District, number][]): District => { let s = k * l.reduce((a, b) => a + b[1], 0); for (const [d, n] of l) if ((s -= n) < 0) return d; return l[0][0]; };
  if (c.kind === 'metro') {
    const a = Math.max(Math.abs(u - 12), Math.abs(v - 6) * 1.15), b = Math.max(Math.abs(u - 24) * 1.1, Math.abs(v - 12)), d = Math.min(a, b);
    if (u === 12 && v === 6) return 'park'; if (v <= 1 && u > 20) return 'port'; if (d < 2.6) return pick(['downtown', 12], ['park', 1]); if (d < 4.8) return pick(['midtown', 8], ['apartments', 3], ['downtown', 2], ['parking', 1], ['construction', 1]);
    if (u > 27) return pick(['industrial', 5], ['port', 2], ['tankfarm', 1]); return edge < 1 && k < 0.7 ? 'residential' : pick(['residential', 4], ['apartments', 4], ['midtown', 3], ['park', 1], ['school', 1], ['mall', 1]);
  }
  if (c.kind === 'suburb') return Math.abs(u - 10) < 2 && Math.abs(v - 9) < 2 ? pick(['mall', 2], ['strip', 2], ['midtown', 3], ['parking', 1]) : pick(['residential', 15], ['park', 1.5], ['school', 0.8], ['strip', 1], ['apartments', 0.8]);
  if (c.kind === 'desert') { const d = Math.abs(u - 7); return d < 1.5 && v > 1 && v < 12 ? pick(['casino', 6], ['downtown', 1], ['parking', 1]) : d < 3.5 ? pick(['midtown', 4], ['apartments', 2], ['strip', 2], ['parking', 1]) : pick(['residential', 5], ['strip', 2], ['industrial', 1], ['construction', 0.6]); }
  if (c.kind === 'industry') return edge < 1 && k < 0.4 ? 'residential' : pick(['industrial', 8], ['tankfarm', 2.4], ['port', 3], ['construction', 1], ['parking', 0.7]);
  if (c.kind === 'alpine') return Math.abs(u - 5) < 1.5 && Math.abs(v - 4) < 1.5 ? pick(['midtown', 2], ['strip', 1]) : pick(['lodges', 9], ['park', 1.4], ['strip', 0.6]);
  return pick(['residential', 5], ['strip', 1.4], ['park', 1], ['lodges', 1]);
}
