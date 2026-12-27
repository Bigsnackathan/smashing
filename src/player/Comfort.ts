import { clamp, damp, lerp, smooth } from '../core/util';

export type ComfortLevel = 'off' | 'light' | 'strong';
/**
 * How the edge of the view softens. Distances are shares of the way from the middle of the view to the edge of the lens,
 * so the same numbers fit every headset: 1 is the edge itself, 1.41 the far corner.
 * The restrictors that people did not notice (Fernandes and Feiner 2016) and the ones they preferred afterwards
 * (Wu and Suma Rosenberg 2021, 2022) stay wide, change slowly, leave the ground visible and open up on the side you turn to.
 */
export interface ComfortStyle { open: number; feather: number; max: number; grid: number }
export const COMFORT: Record<ComfortLevel, ComfortStyle> = {
  off: { open: 1.5, feather: 0.6, max: 0, grid: 0 },
  light: { open: 0.66, feather: 0.68, max: 0.58, grid: 0 },
  strong: { open: 0.54, feather: 0.5, max: 0.82, grid: 0.35 },
};

export interface Motion {
  /** Velocity the game gives the body, in world metres per second. The player's own steps and head never belong in here. */
  vx: number; vy: number; vz: number;
  /** Smooth artificial turning, in radians per second. Snap turns count as none: nothing flows past. */
  turn: number;
  /** World metres per real metre, so a giant's stroll is judged as a stroll. */
  scale: number;
  /** Distances in world metres from the eye to the floor below and to the nearest thing beside the path. */
  height: number; side: number;
  /** 0..1: a leap about to go off or the ground about to arrive, so the edges are already moving when it does. */
  soon: number;
  /** 0..1: trading blows. */
  fight: number;
  /** The body was put somewhere else since the last frame (blink, travel, waking up). */
  warped: boolean;
}

/** Decides how much the edges soften. Pure numbers in and out, so whole journeys can be tested without a headset. */
export class ComfortModel {
  /** 0..1, already eased. */
  k = 0;
  /** -1..1: which way the opening leans, towards the inside of a turn. */
  lean = 0;
  /** What the motion of this moment asks for, before easing. */
  load = 0;
  private a = 0; private vx = 0; private vy = 0; private vz = 0; private ax = 0; private ay = 0; private az = 0; private near = 6; private first = true; private blink = 0;

  update(m: Motion, dt: number) {
    if (dt <= 0) return;
    if (this.first || m.warped) { if (m.warped && !this.first) this.blink = 0.3; this.first = false; } // a jump in place is not an acceleration
    else {
      const f = damp(11, dt), s = Math.max(0.2, m.scale); // felt in body lengths: tracking space grows with the hero
      this.ax += ((m.vx - this.vx) / dt / s - this.ax) * f; this.ay += ((m.vy - this.vy) / dt / s - this.ay) * f; this.az += ((m.vz - this.vz) / dt / s - this.az) * f;
    }
    this.vx = m.vx; this.vy = m.vy; this.vz = m.vz;
    this.blink = Math.max(0, this.blink - dt);
    this.near += (Math.min(m.height, m.side * 1.4) - this.near) * damp(5, dt);
    const s = Math.max(0.2, m.scale), hs = Math.hypot(m.vx, m.vz), felt = Math.hypot(hs, m.vy) / s, room = Math.max(0.6 * s, this.near);
    // How fast the closest surface slides past the eye, in radians per second. High flight has next to none.
    const flow = smooth(3.2, 13, hs / room) * 0.6, low = 1 - 0.75 * smooth(12, 70, m.height / s);
    const push = smooth(9, 48, Math.hypot(this.ax, this.ay * 1.35, this.az)) * 0.75 * smooth(2.6, 7, felt) * (0.45 + 0.55 * low);
    const lift = smooth(5, 26, Math.abs(m.vy) / s) * 0.45 * low, spin = smooth(0.5, 2.4, Math.abs(m.turn)) * 0.6;
    let l = 1 - (1 - flow) * (1 - push) * (1 - lift) * (1 - spin) * (1 - clamp(m.soon, 0, 1) * 0.5) * (1 - (this.blink > 0 ? 0.5 : 0));
    l *= 1 - 0.8 * clamp(m.fight, 0, 1) * (1 - smooth(2.5, 7, felt)); // see the fist coming while you stand your ground
    this.load = l;
    // Two stages in a row: no corner in the curve at either end. Quick to come, slow to go.
    this.a += (l - this.a) * damp(l > this.a ? 6 : 1.7, dt); this.k += (this.a - this.k) * damp(12, dt); if (this.k < 0.004 && l < 0.004) this.k = 0;
    this.lean += (-clamp(m.turn / 2.2, -1, 1) - this.lean) * damp(5, dt);
  }
  reset() { this.k = this.a = this.lean = this.load = this.ax = this.ay = this.az = this.blink = 0; this.near = 6; this.first = true; }
}

export interface Opening { open: number; feather: number; alpha: number }
/** The picture for an eased strength. At nothing the edge lies outside the lens, so it slides in instead of switching on. */
export function opening(k: number, s: ComfortStyle, out: Opening = { open: 0, feather: 0, alpha: 0 }): Opening {
  const e = 1 - (1 - k) ** 2; out.open = lerp(1.15, s.open, e); out.feather = s.feather; out.alpha = s.max * e; return out;
}
/** Darkness at a distance from the middle, the same sum the shader does. */
export const shade = (r: number, o: Opening) => o.alpha * smooth(o.open, o.open + o.feather, r);
/** Where the softening becomes visible at all, as an angle from the middle for a lens that ends at the given angle. */
export function clearAngle(o: Opening, half: number, seen = 0.1) { for (let r = 0; r < 1.42; r += 0.005) if (shade(r, o) > seen) return Math.atan(r * Math.tan(half)); return Math.PI / 2; }

/** A value that rises and falls at its own two speeds without ever jumping, for the flashes that used to pop. */
export class Glide {
  v = 0; private a = 0;
  constructor(private up: number, private down: number) {}
  to(x: number, dt: number) { this.a += (x - this.a) * damp(x > this.a ? this.up : this.down, dt); this.v += (this.a - this.v) * damp(this.up * 2, dt); if (this.v < 0.003 && x <= 0) this.v = 0; return this.v; }
}
