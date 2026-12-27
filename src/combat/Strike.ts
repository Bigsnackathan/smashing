import { Vector3, type Quaternion } from 'three';
import { clamp, lerp } from '../core/util';
import type { Pose } from './HumanoidRenderer';

/** Real arm speeds, in metres per second: below START nobody means to hit, below END the swing is over. */
export const START = 1.6, END = 0.9;
/** No arm is faster than this. Anything above is the tracking jumping. */
const JUMP = 17;
const seg = new Vector3(), out = new Vector3(), way = new Vector3();

/**
 * One fist, followed in the player's own space. Walking, running, turning, growing and being teleported move a hand through the
 * world as well, but only the arm itself can throw a punch, so all of those are left out here.
 */
export class Swing {
  /** Where the arm is going, in world axes and real metres per second. */
  readonly v = new Vector3(); speed = 0;
  /** Fastest moment of the last few hundredths of a second: a fist slows down as it lands. */
  peak = 0;
  /** Metres covered since the arm got going. */
  path = 0;
  live = false;
  /** Goes up with every new swing. */
  id = 0;
  /** Everything this swing has already struck. Nobody is hit twice by one swing. */
  readonly hit = new Set<unknown>(); landed = false; /** It met something that does not give way. */ solid = false;
  /** Set for one frame when a swing ends. */
  ended = false; started = false;
  /** Path of the fist this frame, in the world, with the hero's own travel but without his turning. */
  readonly from = new Vector3(); readonly to = new Vector3();
  readonly heading = new Vector3(); private last = new Vector3(); private known = false;

  /** Forgets where the hand was. */
  reset() { this.known = false; this.v.set(0, 0, 0); this.speed = this.peak = this.path = 0; this.live = this.ended = false; }
  /**
   * local: the hand in tracking space. turn: tracking space to world axes. scale: body scale. world: the hand in the world.
   * moved: how far the body itself travelled this frame. chest: tracking-space point the arm swings from.
   */
  update(local: Vector3, tracked: boolean, turn: Quaternion, scale: number, world: Vector3, moved: Vector3, chest: Vector3, dt: number) {
    this.ended = this.started = false; this.to.copy(world);
    if (!tracked) { if (this.live) this.ended = true; this.known = false; this.live = false; this.speed = this.peak = this.path = 0; this.v.set(0, 0, 0); this.from.copy(world); return; }
    if (!this.known) { this.known = true; this.last.copy(local); this.from.copy(world); return; }
    if (dt <= 0) return;
    seg.copy(local).sub(this.last); this.last.copy(local); let now = seg.length() / dt;
    if (now > JUMP) { seg.set(0, 0, 0); now = 0; }
    seg.applyQuaternion(turn); this.from.copy(world).addScaledVector(seg, -scale).sub(moved);
    this.v.lerp(seg.divideScalar(dt), 1 - Math.exp(-dt / 0.006)); this.speed = this.v.length(); this.peak = Math.max(this.speed, this.peak * Math.exp(-dt * 9)); this.path = this.speed > 0.6 ? this.path + this.speed * dt : 0;
    // Drawing the arm back is not a blow, however fast it is
    out.set(local.x - chest.x, 0, local.z - chest.z).applyQuaternion(turn); const ol = out.length(), back = ol > 0.12 && this.speed > 0.01 && this.v.dot(out) / (ol * this.speed) < -0.6;
    if (!this.live) { if (this.speed > START && !back) { this.live = this.started = true; this.id++; this.hit.clear(); this.landed = this.solid = false; this.peak = this.speed; this.path = Math.min(this.path, 0.12); this.heading.copy(this.v).divideScalar(this.speed); } }
    else {
      way.copy(this.v).divideScalar(this.speed || 1);
      if (this.speed < END || back || way.dot(this.heading) < -0.25) { this.live = false; this.ended = true; } else this.heading.lerp(way, 1 - Math.exp(-dt / 0.05)).normalize();
    }
  }
  /** 0.3 to 1.65: how good a blow this is. A short flick is never worth as much as a swing with the arm behind it. */
  get force() { return clamp((this.peak / 6) * lerp(0.62, 1.06, clamp((this.path - 0.06) / 0.34, 0, 1)), 0.3, 1.65); }
}

/** Bones that can be struck: from, to, offset of the far end, thickness, and how much the eye forgives a near miss there. */
export type Zone = 'head' | 'body' | 'hips' | 'arm' | 'leg';
const BONES: [number, number, number, Zone, number][] = [[2, 0.21, 0.125, 'head', 0], [1, 0.3, 0.175, 'body', 0], [0, 0.14, 0.155, 'hips', 0.01], [3, 0, 0.06, 'arm', 0.05], [4, 0, 0.055, 'arm', 0.06], [5, 0, 0.06, 'arm', 0.05], [6, 0, 0.055, 'arm', 0.06], [7, 0, 0.09, 'leg', 0.02], [8, 0, 0.065, 'leg', 0.03], [9, 0, 0.09, 'leg', 0.02], [10, 0, 0.065, 'leg', 0.03]];
const NEXT: Record<number, number> = { 3: 4, 5: 6, 7: 8, 9: 10 }, TAIL: Record<number, [number, number, number]> = { 4: [-0.33, 0, 0], 6: [0.33, 0, 0], 8: [0, -0.42, 0], 10: [0, -0.42, 0] };
/** Below this arm speed a hand that comes down on a knee is only being drawn back for an uppercut. */
export const LOW = 3;
/** How squarely a limb has to be met, as a cosine. */
const GRAZE = 0.4;
export interface Touch { t: number; part: number; zone: Zone; at: Vector3 }
const A = new Vector3(), B = new Vector3(), P = new Vector3(), ab = new Vector3(), near = new Vector3(), touch: Touch = { t: 0, part: 0, zone: 'body', at: new Vector3() };

/**
 * First place where a ball moving from `a` to `b` meets a body as it is posed right now, or null. The physics capsule stands bolt
 * upright and is one frame old; this follows the leaning head and the raised arm the player actually sees. The result is reused.
 * An arm or a leg the fist only brushes past is no contact: a hand dropped beside a knee, or an uppercut on its way up past it, goes on.
 * A rising fist never means the bent knee it starts under, so legs give way to it and it lands on the trunk or the chin.
 */
export function meet(pose: Pose, scale: number, a: Vector3, b: Vector3, r: number, legs = true): Touch | null {
  const c = pose.p[1], reach = 1.35 * scale + r + a.distanceTo(b); if ((a.x - c.x) ** 2 + (a.y - c.y) ** 2 + (a.z - c.z) ** 2 > reach * reach) return null;
  const far = a.distanceTo(b), n = clamp(Math.ceil(far / (r * 0.4 + 0.02)), 1, 16);
  for (let k = 0; k <= n; k++) {
    P.copy(a).lerp(b, k / n); let best = 0, hit = false;
    for (const [i, up, thick, zone, less] of BONES) {
      A.copy(pose.p[i]); if (up) B.set(0, up * scale, 0).applyQuaternion(pose.q[i]).add(A); else if (NEXT[i] !== undefined) B.copy(pose.p[NEXT[i]]); else B.set(...TAIL[i]).multiplyScalar(scale).applyQuaternion(pose.q[i]).add(A);
      if (i === 2) A.lerp(B, 0.35);
      ab.copy(B).sub(A); near.copy(A).addScaledVector(ab, clamp(((P.x - A.x) * ab.x + (P.y - A.y) * ab.y + (P.z - A.z) * ab.z) / (ab.lengthSq() || 1), 0, 1));
      const rad = thick * scale, d = P.distanceTo(near), deep = (rad + r - d) / (rad + r) - less; if (deep <= best) continue;
      if (zone === 'leg' && (!legs || b.y - a.y > far * 0.35)) continue;
      if (far > 1e-3 && d > 0.02 && (zone === 'arm' || zone === 'leg') && ((near.x - P.x) * (b.x - a.x) + (near.y - P.y) * (b.y - a.y) + (near.z - P.z) * (b.z - a.z)) / (d * far) < GRAZE) continue;
      best = deep; hit = true; touch.part = i; touch.zone = zone; touch.t = k / n; touch.at.copy(P).sub(near).setLength(Math.min(rad, d)).add(near);
    }
    if (hit) return touch;
  }
  return null;
}
