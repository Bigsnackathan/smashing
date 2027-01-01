import type { Game } from '../core/Game';
import { damp, lerp } from '../core/util';

/** Slows the simulated world far more than the player, and never touches head or hand tracking. */
export class SlowMotionSystem {
  on = false; world = 1; player = 1;
  /** The world's pace without the short holds below. Sound follows this one, so a hold never bends the pitch of the hit it is for. */
  base = 1; private left = 0; private deep = 1; private hold = 1; private rest = 0;
  /** How slow a hero's own power makes the world. 1 when it does not. */
  force = 1;
  constructor(private g: Game) {}
  /** For the very largest events only: the world hangs for a moment, the player does not. At most one every nine seconds. */
  moment(depth: number, seconds: number) { if (this.rest > 0 || this.on) return; this.deep = depth; this.left = seconds; this.rest = 9; }
  update(raw: number) {
    if (this.g.input.slowmo && this.g.player.downed <= 0) { this.on = !this.on; this.g.bus.emit('slowmo', { on: this.on }); this.g.haptics.pulse('both', 0.5, 120); }
    const k = damp(7, raw);
    this.base = lerp(this.base, Math.min(this.on ? 0.16 : 1, this.force), this.force < 1 ? damp(12, raw) : k); this.player = lerp(this.player, this.on ? 0.42 : 1, k);
    if (!this.on && this.force === 1 && this.base > 0.995) this.base = this.player = 1;
    this.rest -= raw; this.left -= raw; this.hold = lerp(this.hold, this.left > 0 ? this.deep : 1, damp(this.left > 0 ? 26 : 5, raw)); if (this.left <= 0 && this.hold > 0.99) this.hold = 1; this.world = this.base * this.hold;
  }
}
