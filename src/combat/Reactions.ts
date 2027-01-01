import { Quaternion, Vector3 } from 'three';
import { UP, clamp } from '../core/util';
import { shiftHips, type Npc } from './Npc';
import type { Zone } from './Strike';

/** Rotation of one part as a vector, on a spring, so a snapped head swings back a little too far before it settles. */
class Spring {
  readonly x = new Vector3(); readonly v = new Vector3();
  /** What a blow still has to add, and how long it takes. */
  private due = new Vector3(); private left = 0;
  constructor(private k: number, private c: number, private most: number) {}
  /** A blow bends the body within two or three frames: quick enough to feel like an impact, slow enough that the eye sees it move and not change places. */
  push(d: Vector3) { this.due.add(d).clampLength(0, this.most * 0.8); this.left = 0.036; }
  feed(dt: number) { if (this.left <= 0) return; const f = Math.min(1, dt / this.left); this.x.addScaledVector(this.due, f).clampLength(0, this.most); this.due.multiplyScalar(1 - f); this.left -= dt; }
  clear() { this.x.set(0, 0, 0); this.v.set(0, 0, 0); this.due.set(0, 0, 0); this.left = 0; }
  step(dt: number) { for (let t = dt; t > 1e-5; t -= 1 / 90) { const h = Math.min(t, 1 / 90); this.v.addScaledVector(this.x, -this.k * h).multiplyScalar(Math.exp(-this.c * h)); this.x.addScaledVector(this.v, h); } }
  get still() { return this.left <= 0 && this.x.lengthSq() < 1e-5 && this.v.lengthSq() < 1e-3; }
}
const HEAD = [2], TRUNK = [2, 1, 3, 4, 5, 6], ax = new Vector3(), off = new Vector3(), q = new Quaternion(), flat = new Vector3();

/** What a blow does to a body before gravity gets a say: laid over whatever the body was doing. */
export class Reaction {
  readonly head = new Spring(210, 9, 1.35); readonly trunk = new Spring(120, 9, 1.35); readonly hips = new Spring(150, 11, 0.45);
  /** Seconds of standing still with the fist buried in it, and what happens after. */
  hold = 0; launch: { vel: Vector3; at: Vector3; spin: number } | null = null;
  /** Seconds spent reeling, and whether the end of it is the floor. */
  reel = 0; drop: Vector3 | null = null; /** He only reels because too many are limp already. */ wait = false;
  /** Seconds of standing there, unable to believe it. */
  awe = 0; private busy = false;

  /** dir is the way the blow travels, k how hard it was (1 is a good punch). side: which way it turns the body about the vertical. */
  take(zone: Zone, dir: Vector3, k: number, side: number, own: number) {
    const f = clamp(k, 0.2, 1.8) * own; this.busy = true; flat.set(dir.x, 0, dir.z); const l = flat.length(); if (l > 1e-3) flat.divideScalar(l);
    ax.copy(UP).cross(flat); // turning about this tips the top of the body the way the blow goes
    if (zone === 'head') { this.kick(this.head, ax, (dir.y > 0.45 ? 1.15 : 0.85) * f * Math.max(l, dir.y > 0 ? 0.7 : 0.3), UP, side * 1.1 * f * l); this.kick(this.trunk, ax, 0.32 * f, UP, side * 0.4 * f); }
    else if (zone === 'body') { this.kick(this.trunk, ax, (dir.y > 0.45 ? 0.35 : -0.62) * f * l, UP, side * 0.85 * f * l); this.kick(this.head, ax, -0.5 * f * l, UP, 0); }
    else if (zone === 'hips') { this.kick(this.trunk, ax, -0.8 * f * l, UP, side * 0.6 * f); this.kick(this.head, ax, -0.3 * f, UP, 0); }
    else if (zone === 'arm') { this.kick(this.trunk, ax, 0.18 * f, UP, side * 1.0 * f); }
    else { this.kick(this.trunk, ax, -0.5 * f, UP, side * 0.35 * f); }
    off.copy(flat).multiplyScalar((zone === 'body' || zone === 'hips' ? 0.24 : 0.1) * f); off.y = dir.y > 0.45 ? 0.16 * f : zone === 'leg' ? -0.16 * f : dir.y < -0.5 ? -0.24 * f : -0.03 * f; this.hips.push(off); this.hips.v.addScaledVector(off, 3).clampLength(0, 1.35);
  }
  /** Three quarters of it come at once, the rest as speed: that is what makes a hit feel like it landed. */
  private kick(s: Spring, a: Vector3, m: number, b: Vector3, n: number) { s.push(new Vector3().addScaledVector(a, m * 0.75).addScaledVector(b, n * 0.75)); s.v.addScaledVector(a, m * 7).addScaledVector(b, n * 7).clampLength(0, 15); }
  clear() { this.hold = this.reel = 0; this.launch = this.drop = null; for (const s of [this.head, this.trunk, this.hips]) s.clear(); this.busy = false; }

  /** Bends the finished pose. While the hit holds, nothing decays and the body only shudders. */
  apply(n: Npc, dt: number) {
    if (!this.busy && this.reel <= 0 && this.awe <= 0) return; const s = n.scale;
    for (const p of [this.head, this.trunk, this.hips]) { if (this.hold <= 0) p.step(dt); p.feed(dt); }
    const P = n.pose, sway = this.reel > 0 ? Math.sin(n.t * 9 + n.id) * 0.16 : 0, j = this.hold > 0 ? 0.012 * s : 0;
    off.copy(this.hips.x).multiplyScalar(s); if (j) { off.x += (Math.random() - 0.5) * j; off.z += (Math.random() - 0.5) * j; } if (this.reel > 0) off.y -= 0.07 * s; if (off.lengthSq() > 1e-7) shiftHips(P, s, off);
    ax.copy(this.trunk.x); if (sway) { ax.x += Math.cos(n.yaw) * sway + 0.22 * Math.cos(n.yaw); ax.z -= Math.sin(n.yaw) * (sway + 0.22); ax.y += sway * 1.4; } if (this.awe > 0) ax.addScaledVector(off.set(Math.cos(n.yaw), 0, -Math.sin(n.yaw)), 0.2 * Math.min(1, this.awe * 3)); turn(P, TRUNK, 1, ax); turn(P, HEAD, 2, this.head.x);
    if (this.hold <= 0 && this.head.still && this.trunk.still && this.hips.still) this.busy = false;
  }
}
/** Turns some parts about the pivot of one of them. */
function turn(P: Npc['pose'], parts: number[], root: number, r: Vector3) {
  const a = r.length(); if (a < 1e-3) return; q.setFromAxisAngle(ax.copy(r).divideScalar(a), a); const c = off.copy(P.p[root]); for (const i of parts) { P.p[i].sub(c).applyQuaternion(q).add(c); P.q[i].premultiply(q); }
}
