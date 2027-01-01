import type { Vector3 } from 'three';
import { clamp, damp, lerp } from '../core/util';

/** Closes a gap: fast while it is wide, then at a steady pace, so it ends instead of creeping. Exact for any frame time. */
export const close = (gap: number, k: number, b: number, dt: number) => (gap <= 0 ? 0 : Math.max(0, (gap + b / k) * Math.exp(-k * dt) - b / k));

export interface Weight { go: number; stop: number; steer: number; push: number; brake: number }
/** How a body answers the stick. Bigger and faster means more of everything to get moving, turn and stop. */
export function weight(power: number, running: boolean): Weight {
  const p = clamp(power, 0, 2);
  return running && p > 0.5 ? { go: lerp(2.1, 1.7, p - 1), stop: 1.7, steer: lerp(4.6, 3.6, p - 1), push: 8, brake: lerp(20, 24, p - 1) }
    : { go: lerp(11, 6.5, p / 2), stop: lerp(13, 8, p / 2), steer: lerp(12, 8, p / 2), push: 3, brake: lerp(5, 7, p / 2) };
}

/**
 * Ground movement with mass. The wish itself is eased for a moment, so a step starts from the hips and not from a switch,
 * then speed and direction are closed separately: a runner carves through a bend, and digs in to stop.
 */
export class Walk {
  private x = 0; private z = 0;
  step(v: Vector3, tx: number, tz: number, w: Weight, dt: number) {
    const n = Math.max(1, Math.ceil(dt * 145)), h = dt / n; // the same path at 72, 90 and 120 frames
    for (let i = 0; i < n; i++) {
      const f = damp(22, h); this.x += (tx - this.x) * f; this.z += (tz - this.z) * f;
      if (tx === 0 && tz === 0 && Math.hypot(this.x, this.z) < 0.01) this.x = this.z = 0;
      const gx = this.x - v.x, gz = this.z - v.z, s = Math.hypot(v.x, v.z), want = Math.hypot(this.x, this.z);
      if (s < 0.3) { const g = Math.hypot(gx, gz); if (g > 1e-6) { const k = 1 - close(g, w.go, w.push, h) / g; v.x += gx * k; v.z += gz * k; } continue; }
      const dx = v.x / s, dz = v.z / s, along = gx * dx + gz * dz, ox = gx - dx * along, oz = gz - dz * along, side = Math.hypot(ox, oz), slow = along < 0;
      const a = Math.abs(along) - close(Math.abs(along), slow ? Math.min(w.stop, 320 / s) : w.go, slow ? w.brake : w.push, h), b = side > 1e-6 ? 1 - close(side, w.steer, w.push, h) / side : 0;
      v.x += dx * a * Math.sign(along) + ox * b; v.z += dz * a * Math.sign(along) + oz * b;
      if (want < 0.02 && Math.hypot(v.x, v.z) < 0.02) { v.x = v.z = 0; }
    }
  }
  /** Something else moved the body: carry on from the speed it has now. */
  follow(v: Vector3) { this.x = v.x; this.z = v.z; }
}

/** Steps and kerbs lift the feet at once. The view takes them like a knee does, and ends exactly where the feet are. */
export class Knees {
  off = 0; private rate = 0;
  update(dy: number, planted: boolean, limit: number, dt: number) {
    if (dt <= 0) return this.off;
    if (!planted) { this.rate = 0; return (this.off *= Math.exp(-14 * dt)); }
    this.rate += (dy / dt - this.rate) * damp(14, dt); this.off = clamp(this.off + this.rate * dt - dy, -limit, limit); this.off *= Math.exp(-3 * dt); return this.off;
  }
  clear() { this.off = this.rate = 0; }
}

/** Ground that comes up under someone, such as a heap landing at his feet, lifts the feet at once. The view follows at the pace of someone climbing, and never with a jolt. */
export class Rise {
  /** How far the view is still below where it belongs. */
  off = 0; private v = 0;
  update(up: number, limit: number, scale: number, dt: number) {
    this.off = clamp(this.off + Math.max(0, up), 0, limit); if (!this.off) return (this.v = 0);
    this.v += (Math.min(1.1 * scale, this.off * 3 + 0.04) - this.v) * damp(7, dt); this.off = Math.max(0, this.off - this.v * dt); return -this.off;
  }
  clear() { this.off = this.v = 0; }
}

/** Something huge pushes him aside. The body goes at once, the view follows: it gathers speed, moves at the pace of a step and eases out. */
export class Shove {
  x = 0; z = 0; private v = 0;
  update(px: number, pz: number, limit: number, scale: number, dt: number) {
    this.x -= px; this.z -= pz; const l = Math.hypot(this.x, this.z); if (l < 1e-3) { this.clear(); return; }
    this.v += (Math.min(1.2 * scale, l * 2.5 + 0.04) - this.v) * damp(5, dt); const k = Math.max(0, Math.min(limit, l - this.v * dt)) / l; this.x *= k; this.z *= k;
  }
  clear() { this.x = this.z = this.v = 0; }
}
