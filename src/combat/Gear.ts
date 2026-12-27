import { BoxGeometry, BufferGeometry, Color, CylinderGeometry, Float32BufferAttribute, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, Vector3, type Material, type Scene } from 'three';
import { UP } from '../core/util';
import { PART } from './HumanoidRenderer';
import type { Npc, NpcKind } from './Npc';

export type GearKind = 'gun' | 'tube' | 'shield';
/** What each kind of enemy holds. The jet pack is strapped on and stays on. */
const HOLDS: Partial<Record<NpcKind, GearKind>> = { gunner: 'gun', officer: 'gun', swat: 'gun', trooper: 'tube', shield: 'shield' };
export const holds = (k: NpcKind) => HOLDS[k] ?? null;
/** A policeman's side arm is the short version of the same weapon. */
const LONG: Partial<Record<NpcKind, number>> = { officer: 0.62 };
/** Where the palm closes, along the forearm; how far the muzzle is ahead of it; how thick each thing lies on the ground. */
const PALM = 0.29, BARREL = 0.44, TUBE = 0.62, THICK: Record<GearKind, number> = { gun: 0.04, tube: 0.08, shield: 0.03 }, LIE = 9, FADE = 1.2;
interface Loose { kind: GearKind; who: Npc; p: Vector3; v: Vector3; q: Quaternion; w: Vector3; scale: number; long: number; t: number; down: boolean }

const X = new Vector3(), Y = new Vector3(), Z = new Vector3(), at = new Vector3(), size = new Vector3(), q = new Quaternion(), dq = new Quaternion(), flat = new Quaternion(), m = new Matrix4();

/** Boxes joined into one geometry, each with its own shade: width, height, length, x, y, z, tilt, colour. The muzzle looks along -Z. */
function boxes(list: [number, number, number, number, number, number, number, number][]) {
  const pos: number[] = [], nor: number[] = [], col: number[] = [];
  for (const [w, h, d, x, y, z, tilt, c] of list) {
    const b = new BoxGeometry(w, h, d).rotateX(tilt).translate(x, y, z).toNonIndexed(); pos.push(...b.attributes.position.array); nor.push(...b.attributes.normal.array); const k = new Color(c); for (let i = 0; i < 36; i++) col.push(k.r, k.g, k.b); b.dispose();
  }
  const g = new BufferGeometry(); g.setAttribute('position', new Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new Float32BufferAttribute(nor, 3)); g.setAttribute('color', new Float32BufferAttribute(col, 3)); return g;
}
const gun = () => boxes([
  [0.05, 0.075, 0.3, 0, 0.055, -0.04, 0, 0x34383d], [0.03, 0.032, 0.24, 0, 0.066, -0.3, 0, 0x1c1e21], [0.044, 0.05, 0.13, 0, 0.056, -0.24, 0, 0x4a4238], // body, barrel, fore-end
  [0.034, 0.12, 0.05, 0, -0.025, 0.02, 0.28, 0x24272b], [0.03, 0.15, 0.052, 0, -0.045, -0.115, -0.2, 0x1c1e21], [0.036, 0.075, 0.17, 0, 0.04, 0.18, 0, 0x4a4238], [0.016, 0.03, 0.07, 0, 0.108, -0.05, 0, 0x1c1e21], // grip, magazine, stock, sight
]);

/** Weapons and shields, in the hands of whoever carries them or lying where they fell. One draw call for each sort that is in view. */
export class Gear {
  readonly meshes: Record<GearKind | 'pack', InstancedMesh>; readonly loose: Loose[] = [];
  constructor(scene: Scene, /** Height of whatever lies under a point: a roof counts. */ private floor: (p: Vector3) => number, private gravity: number) {
    const mk = (g: BufferGeometry, mat: Material, n: number) => { const i = new InstancedMesh(g, mat, n); i.frustumCulled = false; i.count = 0; i.visible = false; scene.add(i); return i; };
    this.meshes = {
      gun: mk(gun(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.15 }), 24),
      shield: mk(new BoxGeometry(0.62, 1.15, 0.035), new MeshStandardMaterial({ color: 0x9fb4c0, roughness: 0.18, metalness: 0.5, transparent: true, opacity: 0.72 }), 12),
      tube: mk(new CylinderGeometry(0.075, 0.075, 1.25, 10).rotateX(Math.PI / 2), new MeshStandardMaterial({ color: 0x3c4232, roughness: 0.6, metalness: 0.4 }), 12),
      pack: mk(new BoxGeometry(0.34, 0.44, 0.17), new MeshStandardMaterial({ color: 0x8a1a12, roughness: 0.45, metalness: 0.5 }), 10),
    };
  }
  /** Where something is held right now, written to at and q. Returns how long it is compared with the full model. */
  private grip(n: Npc, k: GearKind): number {
    const P = n.pose, s = n.scale;
    if (k === 'shield') { q.setFromAxisAngle(UP, n.yaw); at.set(0, 0, -0.42 * s).applyQuaternion(q).add(P.p[PART.chest]).setY(n.pos.y + 0.95 * s); return 1; }
    if (k === 'tube') { q.copy(P.q[PART.chest]); at.set(0.21, 0.4, -0.12).multiplyScalar(s).applyQuaternion(q).add(P.p[PART.chest]); q.setFromAxisAngle(UP, n.yaw); return 1; }
    const f = PART.foreR; X.set(1, 0, 0).applyQuaternion(P.q[f]); at.copy(X).multiplyScalar(PALM * s).add(P.p[f]); // barrel along the forearm, sights up
    Z.copy(X).negate(); Y.copy(UP).addScaledVector(Z, -UP.dot(Z)); if (Y.lengthSq() < 0.02) Y.set(-Math.sin(n.yaw), 0, -Math.cos(n.yaw)).addScaledVector(Z, -Y.dot(Z)); Y.normalize(); X.copy(Y).cross(Z); q.setFromRotationMatrix(m.makeBasis(X, Y, Z)); return LONG[n.kind] ?? 1;
  }
  /** Where a shot leaves the weapon, which is also where the aiming line starts. */
  muzzle(n: Npc, out = new Vector3()): Vector3 {
    const k = holds(n.kind); if (k !== 'gun' && k !== 'tube') return out.set(PALM * n.scale, 0, 0).applyQuaternion(n.pose.q[PART.foreR]).add(n.pose.p[PART.foreR]);
    const l = this.grip(n, k); return k === 'gun' ? out.set(0, 0.066, -BARREL * l).multiplyScalar(n.scale).applyQuaternion(q).add(at) : out.set(0, 0, -TUBE).multiplyScalar(n.scale).applyQuaternion(q).add(at);
  }
  /** Taken off his feet, he lets go of what he holds. */
  drop(n: Npc, vel: Vector3) {
    const kind = holds(n.kind); if (!kind || this.loose.some((o) => o.who === n)) return; const long = this.grip(n, kind); if (!Number.isFinite(at.x + at.y + at.z + q.w)) return; if (this.loose.length >= 10) this.loose.shift();
    const v = vel.clone().multiplyScalar(0.3).clampLength(0, 7); v.y = Math.max(1.2, Math.min(3.5, v.y)); this.loose.push({ kind, who: n, p: at.clone(), v, q: q.clone(), w: new Vector3((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 9), scale: n.scale, long, t: 0, down: false });
  }
  /** Back on his feet he has it in his hands again. */
  take(n: Npc) { const i = this.loose.findIndex((o) => o.who === n); if (i >= 0) this.loose.splice(i, 1); }
  has(n: Npc) { return !n.down && holds(n.kind) !== null; }

  update(dt: number, seen: readonly (readonly [number, Npc])[]) {
    const M = this.meshes, c = { gun: 0, tube: 0, shield: 0, pack: 0 }, put = (k: GearKind | 'pack', s: number, long: number) => { if (c[k] < M[k].instanceMatrix.count) M[k].setMatrixAt(c[k]++, m.compose(at, q, size.set(s, s, s * long))); };
    for (const [, n] of seen) {
      const k = holds(n.kind); if (k && !n.down) put(k, n.scale, this.grip(n, k));
      if (n.kind === 'leaper') { q.copy(n.pose.q[PART.chest]); at.set(0, 0.18, 0.2).multiplyScalar(n.scale).applyQuaternion(q).add(n.pose.p[PART.chest]); put('pack', n.scale, 1); }
    }
    for (let i = this.loose.length - 1; i >= 0; i--) { const o = this.loose[i]; this.fall(o, dt); if (o.t > LIE + FADE) { this.loose.splice(i, 1); continue; } at.copy(o.p); q.copy(o.q); put(o.kind, o.scale, o.long); }
    for (const k of ['gun', 'tube', 'shield', 'pack'] as const) { M[k].count = c[k]; M[k].visible = c[k] > 0; if (c[k]) M[k].instanceMatrix.needsUpdate = true; }
  }
  /** One bounce, then it lies flat, and in the end it sinks away. */
  private fall(o: Loose, dt: number) {
    o.t += dt; if (o.down) { if (o.t > LIE) o.p.y -= (dt * 0.2) / FADE; return; }
    o.v.y -= this.gravity * dt; o.p.addScaledVector(o.v, dt); const a = o.w.length(); if (a > 1e-3) o.q.premultiply(dq.setFromAxisAngle(X.copy(o.w).divideScalar(a), a * dt)).normalize();
    const y = this.floor(o.p) + THICK[o.kind] * o.scale; if (o.p.y > y) return; o.p.y = y;
    if (o.v.y < -2.2) { o.v.y *= -0.28; o.v.x *= 0.5; o.v.z *= 0.5; o.w.multiplyScalar(0.4); return; }
    o.v.set(0, 0, 0); o.w.set(0, 0, 0); // on its side: the shield on its face, a weapon on its flank
    X.set(0, 0, -1).applyQuaternion(o.q); const yaw = Math.atan2(-X.x, -X.z); flat.setFromAxisAngle(UP, yaw).multiply(dq.setFromAxisAngle(o.kind === 'shield' ? X.set(1, 0, 0) : X.set(0, 0, 1), Math.PI / 2)); const k = 1 - Math.exp(-16 * dt); o.q.slerp(flat, k); if (o.q.angleTo(flat) < 0.03) { o.q.copy(flat); o.down = true; }
  }
}
