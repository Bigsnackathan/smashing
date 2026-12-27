import type { VRController } from '../player/VRController';

/** Queues controller pulses. Stronger pulses win over weaker ones that are still playing. */
export class HapticsSystem {
  private until = [0, 0]; private level = [0, 0];
  readonly log: { hand: number; strength: number; ms: number }[] = [];
  constructor(private vr: VRController) {}
  pulse(hand: number | 'both', strength: number, ms: number) {
    if (hand === 'both') { this.pulse(0, strength, ms); this.pulse(1, strength, ms); return; }
    const now = performance.now(), s = Math.min(1, strength);
    if (now < this.until[hand] && s < this.level[hand] * 0.8) return;
    this.until[hand] = now + ms; this.level[hand] = s;
    this.log.push({ hand, strength: s, ms });
    if (this.log.length > 64) this.log.shift();
    const act = (this.vr.sources[hand]?.gamepad as any)?.hapticActuators?.[0];
    act?.pulse?.(s, ms)?.catch?.(() => {});
  }
}
