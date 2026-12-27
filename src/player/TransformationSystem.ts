import type { Game } from '../core/Game';
import { V, clamp, lerp, smooth } from '../core/util';
import { STAGE_SCALE } from './CharacterScalingSystem';

interface Beat { t: number; w: number }
export interface Sequence { from: number; to: number; dur: number; beats: Beat[] }

/** Growth happens in surges, like heartbeats. Each beat has a time and a share of the total growth. */
export const SEQUENCES: Record<string, Sequence> = {
  '0-1': { from: 0, to: 1, dur: 3.0, beats: [{ t: 0.35, w: 0.12 }, { t: 0.95, w: 0.2 }, { t: 1.5, w: 0.28 }, { t: 2.0, w: 0.4 }] },
  '1-2': { from: 1, to: 2, dur: 4.4, beats: [{ t: 0.4, w: 0.08 }, { t: 1.0, w: 0.12 }, { t: 1.55, w: 0.16 }, { t: 2.05, w: 0.18 }, { t: 2.5, w: 0.2 }, { t: 3.0, w: 0.26 }] },
  '2-0': { from: 2, to: 0, dur: 2.8, beats: [{ t: 0.3, w: 0.3 }, { t: 0.95, w: 0.35 }, { t: 1.6, w: 0.35 }] },
};
export function growth(seq: Sequence, t: number) {
  let g = 0;
  for (const b of seq.beats) { const k = smooth(b.t - 0.06, b.t + 0.34, t); g += b.w * (k + Math.sin(k * Math.PI) * 0.1); }
  return seq.to > seq.from ? g : Math.min(1, g);
}
export const HOLD_TIME = 0.55;

/**
 * Both triggers held: 0 -> 1, again: 1 -> 2, again: 2 -> 0. The triggers must be released in between.
 * One timeline drives body scale, muscle, clothing, sound, haptics and the reaction of the street.
 */
export class TransformationSystem {
  stage = 0;
  seq: Sequence | null = null; t = 0; private beat = 0; private tick = 0;
  hold = 0; private armed = true;
  /** Visual state of the outfit. The model itself is never altered: these only drive shader uniforms. */
  shirtTear = 0; pantsTear = 0; strain = 0; pose = 0;
  rage = 0;
  constructor(private g: Game) {}
  get busy() { return this.seq !== null; }
  addRage(a: number) { this.rage = clamp(this.rage + a, 0, 1); }
  /** Rage makes a transformed body hit harder. */
  get rageBoost() { return 1 + this.rage * 0.6; }

  update(raw: number) {
    const { input, haptics, scaling: sc, bus, player: p } = this.g;
    this.rage = Math.max(0, this.rage - raw * 0.012);
    if (!this.g.powers.green) { this.hold = 0; return; }
    if (!this.seq) {
      if (!input.bothTriggers) { this.armed = true; this.hold = Math.max(0, this.hold - raw * 3); }
      else if (this.armed && p.downed <= 0) {
        this.hold += raw; this.tick -= raw;
        if (this.tick < 0) { this.tick = 0.08; haptics.pulse('both', 0.15 + (this.hold / HOLD_TIME) * 0.45, 45); }
        if (this.hold >= HOLD_TIME) { this.armed = false; this.hold = 0; this.start((this.stage + 1) % 3); }
      }
      return;
    }
    const s = this.seq; this.t += raw;
    const k = growth(s, this.t), up = s.to > s.from;
    sc.scale = lerp(STAGE_SCALE[s.from], STAGE_SCALE[s.to], k);
    sc.power = lerp(s.from, s.to, clamp(k, 0, 1));
    if (this.beat < s.beats.length && this.t >= s.beats[this.beat].t) {
      const i = this.beat++, f = (i + 1) / s.beats.length, power = up ? f * s.to : 0.3;
      bus.emit('transformPulse', { strength: power, index: i });
      haptics.pulse('both', up ? 0.45 + 0.55 * f : 0.35, 90 + 130 * f);
      if (up) { this.react(f, s.to); bus.emit('tear', { strength: f * s.to * 0.5 }); }
    }
    const d = s.beats[Math.max(0, this.beat - 1)], since = this.t - (this.beat ? d.t : 0);
    this.strain = up ? clamp(1.1 - since * 1.6, 0, 1) * (this.beat ? 1 : 0) + 0.25 : 0;
    if (up) { // cloth gives way in jumps on every beat
      const c = this.beat / s.beats.length;
      this.shirtTear = Math.max(this.shirtTear, s.to === 1 ? c * 0.42 : 0.42 + c * 0.62);
      this.pantsTear = Math.max(this.pantsTear, s.to === 1 ? c * 0.3 : 0.3 + c * 0.4);
      // Curl in, then open up on the last surge
      const last = s.beats[s.beats.length - 1].t;
      this.pose = this.t < last ? smooth(0, 0.8, this.t) * 0.75 : lerp(0.75, -0.7, smooth(last, last + 0.3, this.t)) * (1 - smooth(s.dur - 0.5, s.dur, this.t));
    } else this.pose = 0.55 * smooth(0, 0.6, this.t) * (1 - smooth(s.dur - 0.7, s.dur, this.t));
    if (this.t >= s.dur) {
      this.stage = s.to; sc.power = s.to; sc.scale = STAGE_SCALE[s.to]; this.seq = null; this.strain = 0; this.pose = 0;
      if (s.to === 0) { this.shirtTear = 1.1; this.rage *= 0.3; }
      bus.emit('transformEnd', { stage: s.to });
    }
  }
  start(to: number) {
    const s = SEQUENCES[`${this.stage}-${to}`];
    if (!s) return;
    this.seq = s; this.t = 0; this.beat = 0;
    this.g.bus.emit('transformStart', { from: s.from, to, duration: s.dur });
  }
  /** Back to an unharmed outfit. */
  freshClothes() { if (this.stage === 0) { this.shirtTear = 0; this.pantsTear = 0; } }

  /** The surroundings feel every surge: cracks, dust, rattled cars, broken windows, people running. */
  private react(f: number, to: number) {
    const { player: p, fx, ground, destruct, props } = this.g, at = p.pos, k = f * to;
    if (at.y < 1.2 && (f > 0.55 || to === 2)) ground.crater(at, 0.9 + k * 1.15, 0.07 + k * 0.1);
    fx.dust(at.clone().setY(at.y + 0.1), 3 + k * 2, 1.2 + k * 1.1, V(0, 0.2, 0), 'asphalt');
    fx.chips(at.clone().setY(at.y + 0.2), V(0, 2.5 + k * 2.5, 0), 6 + k * 6, 0.07, 'asphalt', 1.2 + k);
    fx.ring(at, 3 + k * 5, 0.35 + k * 0.2);
    props.blast(at, 3 + k * 4, k * 1.8, false);
    this.g.shock(at, 4 + k * 7, k * 1.4, 'transform', true);
    if (f === 1) destruct.shatterGlass(at, 7 + to * 7, 10 + to * 14);
    p.shake = Math.min(2, p.shake + k * 0.7);
  }
}
