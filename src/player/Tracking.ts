import { Vector3 } from 'three';
import { clamp, damp } from '../core/util';

/** No arm moves faster than this in the real world. Anything above is a tracking jump, not a punch. */
export const FASTEST_ARM = 18;
/** How long a hand that dropped out of tracking keeps its place, and how long a found one stays still. */
const GRACE = 0.2, SETTLE = 0.08, BLIP = 0.06;

/**
 * One hand in tracking space. Its speed comes from here only, so turning, running, growing and teleporting can never
 * look like a swing, and a hand that comes back into view does not strike whatever lay between.
 */
export class HandTrack {
  readonly pos = new Vector3(); readonly vel = new Vector3(); tracked = false;
  /** The hand is somewhere else than its last movement led to: nothing may be swept on the way there. */
  jumped = false;
  private lost = 9; private settle = 0; private v = new Vector3();
  constructor(private top = FASTEST_ARM) {}
  update(pos: Vector3, live: boolean, fresh: boolean, dt: number, top = this.top) {
    this.jumped = false;
    if (!live) { this.lost += dt; this.vel.set(0, 0, 0); this.tracked = this.lost < GRACE; return; }
    const gone = this.lost; this.lost = 0; this.tracked = true;
    if (dt <= 0 && !fresh) return;
    this.v.copy(pos).sub(this.pos).divideScalar(Math.max(1e-3, dt + (gone < BLIP ? gone : 0))); this.pos.copy(pos);
    if (fresh || gone >= BLIP || this.v.lengthSq() > top * top) { this.vel.set(0, 0, 0); this.settle = SETTLE; this.jumped = true; return; }
    if (this.settle > 0) { this.settle -= dt; this.vel.set(0, 0, 0); return; }
    this.vel.lerp(this.v, damp(75, dt));
  }
}

/** Buttons that were already down when a device appeared must be let go before they count. */
export class Buttons {
  private was: boolean[] = []; private mute: boolean[] = []; private now: boolean[] = [];
  /** Forgets everything. The next reading decides what is still held from before. */
  private blank = true;
  reset() { this.blank = true; this.was.length = this.now.length = this.mute.length = 0; }
  read(b: readonly { pressed: boolean }[]) {
    for (let i = 0; i < b.length; i++) { const p = !!b[i]?.pressed; if (this.blank) this.mute[i] = p; else if (!p) this.mute[i] = false; this.was[i] = this.now[i] ?? false; this.now[i] = p && !this.mute[i]; }
    this.blank = false;
  }
  down(i: number) { return this.now[i] ?? false; }
  muted(i: number) { return this.mute[i] ?? false; }
  hit(i: number) { return this.down(i) && !this.was[i]; }
}

/**
 * The real head can lean away from the feet. The body follows only as far as it must and as far as walls let it, so
 * leaning over a ledge does not walk you off it, and a wall never pushes the view back until your face is at it.
 */
export class Lean {
  x = 0; z = 0;
  /** Takes this frame's real step and returns through out how much of it the feet should take. */
  ask(sx: number, sz: number, slack: number, moving: boolean, dt: number, out: { x: number; z: number }) {
    this.x += sx; this.z += sz; const l = Math.hypot(this.x, this.z); let f = l > slack ? 1 - slack / l : 0; if (moving) f = Math.max(f, damp(5, dt)); out.x = this.x * f; out.z = this.z * f;
  }
  /** What the feet were asked to take, and what a wall kept them from taking. */
  settle(fx: number, fz: number, missX: number, missZ: number, limit: number) {
    const f = Math.hypot(fx, fz), back = f > 1e-6 ? clamp((missX * fx + missZ * fz) / f, 0, f) / f : 0;
    this.x -= fx * (1 - back); this.z -= fz * (1 - back); const l = Math.hypot(this.x, this.z); if (l > limit) { this.x *= limit / l; this.z *= limit / l; }
    return back;
  }
  clear() { this.x = this.z = 0; }
}

/** Waits for a head that holds still, so the height is not measured while the headset is still being put on. */
export class HeightSettler {
  private t = 0; private low = 9; private high = 0; private age = 0;
  reset() { this.t = this.age = 0; this.low = 9; this.high = 0; }
  update(y: number, dt: number) {
    if (y < 0.4) return false; this.age += dt; this.t += dt; this.low = Math.min(this.low, y); this.high = Math.max(this.high, y);
    if (this.high - this.low > 0.05) { this.low = this.high = y; this.t = 0; }
    return this.t > 0.3 || this.age > 4;
  }
}
