import type { Game } from '../core/Game';
import { damp, lerp } from '../core/util';

/** Slows the simulated world far more than the player, and never touches head or hand tracking. */
export class SlowMotionSystem {
  on = false; world = 1; player = 1;
  constructor(private g: Game) {}
  update(raw: number) {
    if (this.g.input.slowmo && this.g.player.downed <= 0) { this.on = !this.on; this.g.bus.emit('slowmo', { on: this.on }); this.g.haptics.pulse('both', 0.5, 120); }
    const k = damp(7, raw);
    this.world = lerp(this.world, this.on ? 0.16 : 1, k); this.player = lerp(this.player, this.on ? 0.42 : 1, k);
    if (!this.on && this.world > 0.995) this.world = this.player = 1;
  }
}
