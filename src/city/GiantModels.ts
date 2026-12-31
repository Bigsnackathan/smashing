import { type BufferGeometry, CylinderGeometry, Vector3 } from 'three';
import { ConvexGeometry } from 'three/examples/jsm/geometries/ConvexGeometry.js';
import { Rng } from '../core/util';
import type { B, Fin } from './PropModels';

/** Lengths the giant is put together from, joint to joint, in metres. */
export const GIANT = { thigh: 3.8, shin: 3.9, arm: 4, fore: 4.6, hip: 1.55, shoulder: 3.35, up: 6.1, neck: 6.9 };
const ROCK: Fin = [0, 0.95, 0, 0], IRON: Fin = [0, 0.5, 0.7, 0], HOT: Fin = [0, 0.4, 0, 2], EMBER: Fin = [0, 0.4, 0, 6];
const DARK = [0x5c5653, 0x4a4648, 0x6a625c, 0x756a60], HEAT = 0xd8430c, WHITE_HOT = 0xffa03c;

type Put = (n: string, b: B, half: [number, number, number], cy: number, mass: number) => void;
/**
 * A giant that got up out of the ground: split basalt over something molten, with pieces of the street still stuck in it.
 * Every limb hangs down its own -Y from the joint, so it can be aimed like a bone; its front is -Z.
 */
export function giantParts(make: () => B, put: Put) {
  const R = new Rng(1207);
  /** One split stone: the hull of points strewn over a blunt block. */
  const stone = (x: number, y: number, z: number, n = 26): BufferGeometry => {
    const P: Vector3[] = []; for (let i = 0; i < n; i++) { const a = R.range(0, 6.2832), b = Math.acos(R.range(-1, 1)), q = (v: number) => Math.sign(v) * Math.abs(v) ** 0.45, k = R.range(0.84, 1); P.push(new Vector3(q(Math.sin(b) * Math.cos(a)) * x * k, q(Math.cos(b)) * y * k, q(Math.sin(b) * Math.sin(a)) * z * k)); }
    return new ConvexGeometry(P);
  };
  const rock = (b: B, x: number, y: number, z: number, sx: number, sy: number, sz: number, rx = 0, ry = 0, rz = 0, n = 26) => b.add(stone(sx, sy, sz, n), DARK[R.int(0, DARK.length - 1)], ROCK, x, y, z, rx, ry, rz);
  const heat = (b: B, x: number, y: number, z: number, sx: number, sy: number, sz: number, hot = false) => b.add(stone(sx, sy, sz, 14), hot ? WHITE_HOT : HEAT, hot ? EMBER : HOT, x, y, z);
  const bar = (b: B, x: number, y: number, z: number, l: number, rx: number, rz: number, r = 0.05) => b.add(new CylinderGeometry(r, r, l, 6), 0x5b4a3e, IRON, x, y, z, rx, 0, rz);

  const c = make(); heat(c, 0, 3.4, -0.1, 1.75, 2.6, 1.2); heat(c, 0, 4.5, -1.15, 0.85, 0.9, 0.55, true);
  rock(c, 0, 0.35, 0, 1.75, 0.8, 1.25); for (const k of [-1, 1]) { rock(c, k * 1.35, 0.1, 0.05, 0.9, 0.95, 1.1, 0, 0, k * 0.25); rock(c, k * 0.72, 1.75, -0.75, 0.66, 0.72, 0.6, 0.1, 0, k * 0.1); rock(c, k * 0.76, 2.95, -0.95, 0.7, 0.55, 0.6, 0.12, k * 0.2, 0); rock(c, k * 1.75, 2.3, 0.1, 0.6, 1.15, 1.0, 0, 0, -k * 0.16); rock(c, k * 2.15, 4.0, 0.15, 0.85, 1.15, 1.25, 0, 0, -k * 0.24); rock(c, k * 1.75, 4.75, -1.05, 0.95, 0.95, 0.75, -0.1, k * 0.35, k * 0.12); rock(c, k * 2.45, 6.1, 0.25, 1.35, 0.85, 1.35, 0, 0, -k * 0.3); rock(c, k * 1.1, 6.35, 0.75, 1.1, 0.8, 1.1, 0.35, 0, -k * 0.12); }
  rock(c, 0, 5.55, -0.75, 1.0, 0.55, 0.9, 0.3); rock(c, 0, 5.4, 1.35, 1.7, 1.2, 0.75, 0.25); rock(c, 0, 3.5, 1.25, 1.35, 1.0, 0.65, -0.05); rock(c, 0, 1.9, 1.05, 1.15, 0.85, 0.6, -0.1);
  // What it took with it on the way up: a slab of road with its lane marking, a lamp post and reinforcing bars
  c.box(0x2b2c2e, [0, 0.9, 0, 0], -1.7, 6.95, 1.2, 2.6, 0.32, 2.2, 0.5, 0.2, 0.32).box(0xd9b43a, [0, 0.9, 0, 0], -1.74, 7.13, 1.22, 0.16, 0.04, 2.1, 0.5, 0.2, 0.32).cyl(0x4a4f52, IRON, 1.7, 7.9, 1.4, 0.09, 0.13, 4.6, 8, 0.45, -0.35).box(0x3a3d40, IRON, 2.75, 9.9, 2.4, 0.9, 0.16, 0.36, 0.3, 0, -0.5);
  for (let i = 0; i < 7; i++) bar(c, R.range(-2.6, 2.6), R.range(2.6, 6.4), R.range(1.2, 1.9), R.range(1.2, 2.2), R.range(0.6, 1.5), R.range(-0.7, 0.7));
  put('giantcore', c, [2.3, 3.1, 1.5], 3.2, 95000);

  const h = make(); heat(h, 0, 0.75, -0.55, 0.72, 0.6, 0.62); rock(h, 0, 1.45, 0.1, 1.0, 0.5, 1.05, -0.12); rock(h, 0, 1.12, -0.85, 0.98, 0.26, 0.34, 0.25); rock(h, 0, 0.7, 0.65, 0.95, 0.8, 0.6); for (const k of [-1, 1]) { rock(h, k * 0.92, 0.75, -0.1, 0.36, 0.72, 0.72, 0, 0, k * 0.1); rock(h, k * 0.78, 1.95, 0.35, 0.3, 0.6, 0.34, 0.3, 0, -k * 0.5, 16); h.add(stone(0.24, 0.1, 0.12, 12), WHITE_HOT, EMBER, k * 0.42, 0.84, -1.06, 0, 0, k * 0.25); rock(h, k * 0.42, 0.42, -1.02, 0.24, 0.3, 0.22, 0, 0, k * 0.2, 14); }
  rock(h, 0, 0.62, -1.12, 0.17, 0.26, 0.18, 0, 0, 0, 12); rock(h, 0, -0.12, -0.72, 0.8, 0.3, 0.5, -0.2); for (let i = 0; i < 5; i++) rock(h, -0.5 + i * 0.25, 0.12, -1.1, 0.1, 0.17, 0.09, 0, 0, 0, 9); put('gianthead', h, [1.0, 1.05, 1.0], 0.85, 9000);

  const a = make(); heat(a, 0, -1.9, 0, 0.55, 2.0, 0.55); rock(a, 0, -0.15, 0, 1.0, 0.85, 1.0); rock(a, 0, -1.55, -0.42, 0.82, 0.95, 0.5, 0.06); rock(a, 0.1, -1.7, 0.48, 0.78, 1.0, 0.46, -0.05); rock(a, 0.55, -2.5, 0, 0.42, 0.75, 0.7); rock(a, -0.55, -2.35, 0.05, 0.42, 0.85, 0.68); rock(a, 0, -3.6, 0, 0.72, 0.55, 0.72); bar(a, 0.6, -1.0, 0.6, 1.7, 0.5, 0.3); put('giantlimb', a, [0.8, 1.95, 0.8], -1.95, 14000);

  const f = make(); heat(f, 0, -1.6, 0, 0.6, 1.5, 0.6); rock(f, 0, -0.1, 0.1, 0.72, 0.6, 0.72); rock(f, 0, -1.35, 0.5, 0.95, 1.05, 0.5); rock(f, 0, -1.55, -0.52, 0.9, 0.95, 0.46); rock(f, 0.72, -1.7, 0, 0.42, 1.0, 0.75); rock(f, -0.72, -1.6, 0, 0.42, 0.95, 0.75); rock(f, 0, -3.35, 0.12, 1.15, 0.82, 0.85);
  for (let i = 0; i < 4; i++) { const x = -0.84 + i * 0.56; rock(f, x, -3.95, -0.12, 0.3, 0.52, 0.42, 0.1, 0, 0, 16); rock(f, x, -4.3, -0.55, 0.28, 0.3, 0.46, 0.2, 0, 0, 16); rock(f, x, -3.95, -0.92, 0.26, 0.4, 0.26, 0, 0, 0, 14); } rock(f, 1.18, -3.45, -0.6, 0.34, 0.55, 0.42, -0.5, 0, 0.35, 16); heat(f, 0, -3.8, -0.4, 0.9, 0.35, 0.5);
  put('giantfist', f, [1.05, 2.2, 0.95], -2.3, 19000);

  const s = make(); heat(s, 0, -1.6, 0, 0.55, 1.5, 0.55); rock(s, 0, -0.05, -0.28, 0.72, 0.66, 0.66); rock(s, 0, -1.6, -0.45, 0.8, 1.15, 0.45, -0.05); rock(s, 0, -1.45, 0.52, 0.76, 1.0, 0.5, 0.08); rock(s, 0.55, -1.9, 0, 0.42, 1.1, 0.7); rock(s, -0.55, -1.8, 0, 0.42, 1.05, 0.7); rock(s, 0, -3.35, -0.35, 1.05, 0.5, 1.4); for (let i = 0; i < 3; i++) rock(s, -0.68 + i * 0.68, -3.52, -1.7, 0.36, 0.34, 0.5, 0, 0, 0, 14); put('giantshin', s, [0.95, 1.95, 0.95], -1.95, 15000);

  const p = make(); rock(p, 0, 0, 0, 1.15, 0.85, 0.36, 0, 0, 0, 34); rock(p, 0.55, -0.45, 0.1, 0.6, 0.5, 0.3, 0, 0, 0.4); rock(p, -0.6, 0.4, 0.1, 0.55, 0.45, 0.28, 0, 0, 0.3); bar(p, 0.9, 0.5, 0.05, 1.1, 0, 1.2); bar(p, -0.9, -0.4, 0.05, 1.0, 0, 1.8); put('giantslab', p, [1.15, 0.85, 0.38], 0, 3600);
}
