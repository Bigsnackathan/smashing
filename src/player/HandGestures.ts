/** Bare hands as controls. Everything here is plain numbers from joint positions, so it can be tested without a headset. */
export type P3 = { x: number; y: number; z: number };
const dist = (a: P3, b: P3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
/** 0 open, 1 closed: how near three fingertips are to the wrist, measured against the length of that hand's palm. */
export function curl(wrist: P3, knuckles: P3[], tips: P3[]) {
  let c = 0; for (let i = 0; i < tips.length; i++) c += (1.75 - dist(wrist, tips[i]) / Math.max(0.03, dist(wrist, knuckles[i]))) / 0.7; return Math.max(0, Math.min(1, c / tips.length));
}
/**
 * A closed fist is what you punch with, so it cannot simply mean "grab". Closing the hand reaches for something for a
 * moment. If nothing is caught the fist is just a fist until it opens again.
 */
export class Grasp {
  private shut = false; private t = 0;
  update(c: number, speed: number, holding: boolean, dt: number) {
    const now = this.shut ? c > 0.5 : c > 0.75; if (now && !this.shut) this.t = speed < 1.6 ? 0.3 : 0; this.shut = now; if (!now) { this.t = 0; return 0; } this.t = Math.max(0, this.t - dt); return this.t > 0 || holding ? 1 : 0;
  }
  reset() { this.shut = true; this.t = 0; }
}
/** Pinch in the air and drag, like a stick that is wherever your fingers are. */
export class PinchStick {
  private o: P3 | null = null; private on = false; private age = 0; x = 0; y = 0;
  /** The same pinch as a trigger: only once it has clearly not become a walk, or was just a tap. */
  pull = false;
  get dragging() { return this.on; }
  update(pinched: boolean, p: P3, dt: number, headYaw: number) {
    if (!pinched) { const tap = !!this.o && !this.on && this.age < 0.14; this.reset(); this.pull = tap; return; } this.age += dt; this.o ??= { x: p.x, y: p.y, z: p.z }; const dx = p.x - this.o.x, dz = p.z - this.o.z, l = Math.hypot(dx, dz); if (l > 0.035) this.on = true;
    const k = this.on && l > 0.02 ? Math.min(1, (l - 0.02) / 0.09) / l : 0, c = Math.cos(headYaw), s = Math.sin(headYaw); this.pull = !this.on && this.age >= 0.14; this.x = (dx * c - dz * s) * k; this.y = -(dx * s + dz * c) * k;
  }
  reset() { this.o = null; this.on = this.pull = false; this.age = this.x = this.y = 0; }
}
