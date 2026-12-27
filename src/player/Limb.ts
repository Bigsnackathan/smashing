import { Matrix4, Quaternion, Vector3 } from 'three';
import { clamp, wrapAngle } from '../core/util';

// Scratch values handed out in turn, so posing a body makes no garbage
const vs = Array.from({ length: 256 }, () => new Vector3()), qs = Array.from({ length: 256 }, () => new Quaternion()), M = new Matrix4(); let vi = 0, qi = 0;
export const v3 = (x = 0, y = 0, z = 0) => vs[(vi = (vi + 1) & 255)].set(x, y, z), vc = (a: Vector3) => vs[(vi = (vi + 1) & 255)].copy(a), q4 = () => qs[(qi = (qi + 1) & 255)].identity(), qc = (a: Quaternion) => qs[(qi = (qi + 1) & 255)].copy(a);
export const about = (x: number, y: number, z: number, a: number) => q4().setFromAxisAngle(v3(x, y, z), a), axis = (n: Vector3, a: number) => q4().setFromAxisAngle(n, a), Rx = (a: number) => about(1, 0, 0, a), Ry = (a: number) => about(0, 1, 0, a), Rz = (a: number) => about(0, 0, 1, a);
/** An orientation from a main direction and a rough second one. */
export function frame(x: Vector3, y: Vector3) { const X = vc(x).normalize(), Z = vc(X).cross(y).normalize(), Y = vc(Z).cross(X); return q4().setFromRotationMatrix(M.makeBasis(X, Y, Z)); }
/** The part of a turn that spins about an axis, scaled. */
export function spin(q: Quaternion, n: Vector3, k: number) { const d = q.x * n.x + q.y * n.y + q.z * n.z; let a = 2 * Math.atan2(d, q.w); a = wrapAngle(a) * k; return axis(n, a); }
export const toward = (a: Quaternion, b: Quaternion, k: number) => qc(a).slerp(b, k);
/** Bends a two-bone limb to reach a point. Returns the middle joint, and in hinge the axis it folded about. */
export function reach(a: Vector3, t: Vector3, l1: number, l2: number, pole: Vector3, hinge: Vector3) {
  const d = vc(t).sub(a), len = clamp(d.length(), Math.abs(l1 - l2) + 1e-3, l1 + l2 - 1e-4); d.normalize(); const c = (l1 * l1 + len * len - l2 * l2) / (2 * l1 * len), s = Math.sqrt(Math.max(0, 1 - c * c)), p = vc(pole).addScaledVector(d, -pole.dot(d)); if (p.lengthSq() < 1e-6) p.set(0, 0, 1); p.normalize(); hinge.copy(p).cross(d).normalize(); return vc(a).addScaledVector(d, l1 * c).addScaledVector(p, l1 * s);
}
