import { clamp, lerp } from '../core/util';
import type { PowerType } from '../core/Settings';
import { POWERS } from '../powers/Powers';

export const BASE_HEIGHT = 1.7;
const FT = 0.3048;
/** Body height per stage: ordinary, about two feet taller, about four feet taller. */
export const STAGE_HEIGHT = [BASE_HEIGHT, BASE_HEIGHT + 2 * FT, BASE_HEIGHT + 4 * FT];
export const STAGE_SCALE = STAGE_HEIGHT.map((h) => h / BASE_HEIGHT);
const EYE = 1.585;

/**
 * Converts growth into everything that depends on body size: view scale, reach, capsule, mass and strength.
 * Tracking space itself is scaled, so eye height, arm reach and stereo separation all grow together.
 */
export class CharacterScalingSystem {
  /** Continuous body scale, animated by the transformation. */
  scale = 1;
  /** Which of the five heroes this is. Only the strong one uses the size stages. */
  form: PowerType = 'green';
  /** Continuous stage 0..2, used to blend strength and muscle. */
  power = 0;
  /** Adapts the real player to the character: a small scale for standing players, a lift for seated ones. */
  calib = 1; lift = 0;

  calibrate(eyeHeight: number) {
    if (eyeHeight < 0.4) return;
    if (eyeHeight < 1.3) { this.calib = 1; this.lift = EYE - eyeHeight; }
    else { this.calib = clamp(EYE / eyeHeight, 0.84, 1.2); this.lift = 0; }
  }
  get rigScale() { return this.scale * this.calib; }
  get height() { return BASE_HEIGHT * this.scale; }
  get radius() { return lerp(0.26, 0.42, clamp((this.scale - 1) / 0.72, 0, 1)); }
  get mass() { return 62 * this.scale ** 3 * (1 + this.power * 0.55); }
  private by(a: number, b: number, c: number) { return this.power < 1 ? lerp(a, b, this.power) : lerp(b, c, this.power - 1); }
  /** The one in the armor is an ordinary kid until it is on. */
  private own(kid: number, full: number) { return this.form === 'steel' && this.power < 1 ? kid : full; }
  /** Heaviest thing that can be carried, in kg. */
  get liftLimit() { return this.form === 'green' ? this.by(30, 2600, 24000) : this.own(30, POWERS[this.form].lift); }
  /** Joules delivered by a 6 m/s fist. */
  get punchEnergy() { return this.form === 'green' ? this.by(160, 160000, 1100000) : this.own(160, 160000 * POWERS[this.form].punch); }
  get throwBoost() { return this.by(1, 1.9, 2.9); }
  get walk() { return this.form === 'green' ? this.by(2.3, 5, 6.5) : this.own(2.3, POWERS[this.form].walk); }
  get run() { return this.form === 'green' ? this.by(4.6, 24, 38) : this.own(4.6, POWERS[this.form].run); }
  /** Launch speed of a fully charged leap: at stage 2 it clears the bay. */
  get jumpSpeed() { return this.by(4.6, 62, 128); }
}
