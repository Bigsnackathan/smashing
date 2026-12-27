import type { VRController } from '../player/VRController';
import type { Mat } from '../core/util';

/** How a material answers a fist: length of the crack in ms, then the rumble after it: loudness, steps, how fast it dies, ms per step. */
const FEEL: Record<Mat, { crack: number; hum: number; steps: number; fade: number; ms: number }> = {
  flesh: { crack: 22, hum: 0.5, steps: 3, fade: 0.5, ms: 34 }, wood: { crack: 16, hum: 0.42, steps: 3, fade: 0.45, ms: 28 }, metal: { crack: 14, hum: 0.62, steps: 8, fade: 0.74, ms: 30 }, glass: { crack: 10, hum: 0.5, steps: 4, fade: 0.6, ms: 14 },
  concrete: { crack: 26, hum: 0.72, steps: 5, fade: 0.62, ms: 42 }, brick: { crack: 24, hum: 0.68, steps: 5, fade: 0.6, ms: 38 }, asphalt: { crack: 28, hum: 0.75, steps: 6, fade: 0.66, ms: 44 }, dirt: { crack: 20, hum: 0.5, steps: 4, fade: 0.55, ms: 40 },
};
interface Beat { at: number; s: number; ms: number }

/** Queues controller pulses. Stronger pulses win over weaker ones that are still playing. */
export class HapticsSystem {
  private until = [0, 0]; private level = [0, 0]; private tail: Beat[][] = [[], []]; private t = 0; /** The pulse playing now is part of a blow, so the next step of that blow may replace it. */ private own = [false, false];
  readonly log: { hand: number; strength: number; ms: number }[] = [];
  constructor(private vr: VRController) {}
  pulse(hand: number | 'both', strength: number, ms: number) {
    if (hand === 'both') { this.pulse(0, strength, ms); this.pulse(1, strength, ms); return; }
    const now = performance.now(), s = Math.min(1, strength);
    if (now < this.until[hand] && s < this.level[hand] * 0.8) return;
    this.until[hand] = now + ms; this.level[hand] = s; this.own[hand] = false;
    this.log.push({ hand, strength: s, ms });
    if (this.log.length > 64) this.log.shift();
    const act = (this.vr.sources[hand]?.gamepad as any)?.hapticActuators?.[0];
    act?.pulse?.(s, ms)?.catch?.(() => {});
  }
  /**
   * A fist landing: one sharp crack, a gap short enough to feel as an edge, then a rumble that dies away. Harder blows crack
   * louder and ring longer, and every material does it in its own way. k is the strength of the blow, 1 for a good punch.
   */
  blow(hand: number, k: number, mat: Mat) {
    const f = FEEL[mat], s = Math.min(1, 0.42 + k * 0.5), q = this.tail[hand]; q.length = 0; this.until[hand] = 0; this.pulse(hand, s, f.crack + k * 10); this.own[hand] = true;
    let at = this.t + (f.crack + k * 10 + 14) / 1000, a = s * f.hum; const n = Math.min(12, Math.round(f.steps * (0.5 + k * 0.7)));
    for (let i = 0; i < n && a > 0.04; i++) { q.push({ at, s: a, ms: f.ms }); at += f.ms / 1000 + (mat === 'glass' ? 0.018 : 0.002); a *= f.fade; }
  }
  /** Plays what is left of earlier blows. Real time, so slow motion does not stretch them. */
  update(raw: number) { this.t += raw; for (let i = 0; i < 2; i++) { const q = this.tail[i]; while (q.length && q[0].at <= this.t) { const b = q.shift()!; if (this.t - b.at > 0.05) continue; if (this.own[i]) this.until[i] = 0; this.pulse(i, b.s, b.ms); this.own[i] = this.until[i] > 0 && this.level[i] === b.s; } } }
}
