import { Vector3 } from 'three';
import { clamp, lerp, smooth, wrapAngle } from '../core/util';

/**
 * Footsteps that stay where they are put. A planted foot keeps its place in the world until it lifts,
 * then travels to where the body will be when it lands, so nobody slides whatever the speed or direction.
 */
export class Gait {
  /** Where each foot is on the ground, how high it is lifted, and how far through its step it is (-1 while planted). */
  readonly foot = [new Vector3(), new Vector3()]; readonly up = [0, 0]; readonly step = [-1, -1]; readonly yaw = [0, 0];
  /** 0..1 through a full pair of steps; run goes from 0 walking to 1 with both feet off the ground between steps. */
  phase = Math.random(); run = 0; pace = 0; duty = 0.62;
  private from = [new Vector3(), new Vector3()]; private turn = [0, 0]; private alone = [false, false]; private going = false; private fresh = true; private late = 0;

  /** x, z: the middle of the hips. vx, vz: ground speed. size: body scale. wide: half the distance between the feet. */
  update(dt: number, x: number, z: number, yaw: number, vx: number, vz: number, size: number, wide: number) {
    const v = Math.hypot(vx, vz), q = v / size; this.late = Math.max(v, this.late - this.late * Math.min(1, dt * 3)); // braking takes quick short steps, or the feet stay behind
    const lat = Math.abs(vx * Math.cos(yaw) - vz * Math.sin(yaw)), T = Math.min((0.9 * size) / Math.max(lat, 0.01), clamp((v + 0.5) / (this.late + 0.5), 0.4, 1) * (q < 2.5 ? lerp(1.18, 0.84, clamp(q / 2.5, 0, 1)) : lerp(0.84, 0.6, clamp((q - 2.5) / 6, 0, 1))) * Math.sqrt(size) * (1 - 0.5 * smooth(0.5, 0.95, lat / (v + 0.1)))), rx = Math.cos(yaw), rz = -Math.sin(yaw); // sideways goes in short quick steps, not in splits
    this.pace = q; this.run += (smooth(1.9, 3.6, q) - this.run) * Math.min(1, dt * 8); this.duty = Math.min(0.62, 0.74 / Math.max(0.01, (v * T) / size)); const moving = q > 0.22, aside = moving ? lat * T * this.duty * 0.5 : 0, w = Math.max(wide * lerp(1, 0.55, this.run) * (moving ? 0.85 : 1), Math.min(aside, 0.3 * size) + (aside > 0.05 * size ? 0.05 * size : 0)); // going sideways the feet open and close, and never cross
    if (this.fresh || Math.hypot(this.foot[0].x - x, this.foot[0].z - z) > 2.2 * size + v * T) { this.fresh = false; for (let i = 0; i < 2; i++) { const s = i ? 1 : -1; this.foot[i].set(x + rx * s * wide, 0, z + rz * s * wide); this.step[i] = -1; this.up[i] = 0; this.yaw[i] = yaw; } }
    if (moving && !this.going) { // the foot that trails furthest goes first
      const b = (i: number) => (this.foot[i].x - x) * vx + (this.foot[i].z - z) * vz, f = b(0) < b(1) ? 0 : 1; this.phase = (this.duty + (f ? 0.5 : 0) + 0.98) % 1; this.alone[0] = this.alone[1] = false;
    }
    this.going = moving; if (moving) this.phase = (this.phase + dt / T) % 1;
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1, hx = x + rx * s * w, hz = z + rz * s * w, p = this.foot[i]; let k = this.step[i];
      if (moving) {
        const f = (this.phase + i * 0.5) % 1, on = f < this.duty; if (on) { k = -1; } else { if (k < 0) { this.from[i].copy(p); this.turn[i] = this.yaw[i]; } k = Math.max(k, (f - this.duty) / (1 - this.duty)); } // a step never runs backwards, however hard he brakes
        if (!on) { const rest = (1 - k) * (1 - this.duty) * T, a = rest + this.duty * T * 0.5, e = smooth(0, 1, k); const dx = lerp(this.from[i].x, hx + vx * a, e) - p.x, dz = lerp(this.from[i].z, hz + vz * a, e) - p.z, l = Math.hypot(dx, dz), m = Math.min(1, (dt * (Math.max(v, this.late * 0.5) * 3.2 + 5 * size)) / (l || 1)); p.x += dx * m; p.z += dz * m; }
        this.alone[i] = false;
      } else {
        if (k >= 0 && !this.alone[i]) { this.alone[i] = true; this.from[i].copy(p); this.turn[i] = this.yaw[i]; k = Math.min(k, 0.35); } // finish the step he was in
        const off = Math.hypot(p.x - hx, p.z - hz), dy = Math.abs(wrapAngle(yaw - this.yaw[i])); if (k < 0 && (this.step[1 - i] < 0 || (off > 0.4 * size && this.step[1 - i] > (off > 0.6 * size ? 0.25 : 0.55))) && (off > 0.07 * size || dy > 0.55)) { k = 0; this.alone[i] = true; this.from[i].copy(p); this.turn[i] = this.yaw[i]; }
        if (k >= 0) { k += (dt * (1 + 2.5 * Math.min(1, Math.hypot(this.from[i].x - hx, this.from[i].z - hz) / size))) / (0.36 * Math.sqrt(size)); const e = smooth(0, 1, k); p.x = lerp(this.from[i].x, hx, e); p.z = lerp(this.from[i].z, hz, e); if (k >= 1) { k = -1; this.alone[i] = false; } }
      }
      if (k >= 0) this.yaw[i] = this.turn[i] + wrapAngle(yaw - this.turn[i]) * smooth(0, 0.9, k); else if (moving && Math.abs(wrapAngle(yaw - this.yaw[i])) > 0.9) this.yaw[i] += wrapAngle(yaw - this.yaw[i]) * Math.min(1, dt * 5);
      this.step[i] = k; this.up[i] = k < 0 ? 0 : Math.sin(Math.PI * Math.pow(k, 0.85)) * size * (this.alone[i] ? 0.05 : lerp(0.075, 0.3, this.run));
    }
  }
  /** Forgets where the feet were, for a landing, a teleport or getting back up. */
  reset() { this.fresh = true; }
  /** How the hips rise and sink with each step, in body units: highest over the leg when walking, highest between steps when running. */
  bob() { const c = Math.cos((this.phase - this.duty / 2) * Math.PI * 4), a = Math.min(1, this.pace / 1.2); return a * lerp(c * 0.016 - 0.008, -c * 0.036 - 0.03, this.run); }
  /** -1..1: which leg is in front, for hips and shoulders that turn against each other. */
  swing() { return Math.sin((this.phase - this.duty / 2 + 0.5) * Math.PI * 2) * Math.min(1, this.pace / 1.1); }
}
