import type { Game } from '../core/Game';
import type { PowerType } from '../core/Settings';
import { clamp, damp } from '../core/util';

/** Each hero plays in their own key. */
const ROOT: Record<PowerType, number> = { green: 36.71, red: 32.7, blue: 41.2, purple: 46.25 };
const st = (n: number) => 2 ** (n / 12);
const BASS = [0, 0, 3, 0, 0, 7, 5, 3], CHORDS = [[0, 7, 12, 15], [-4, 3, 8, 12], [-2, 5, 10, 14], [0, 7, 10, 15]];
/**
 * Music written by what you do: quiet chords while you explore, drums that join as things start to break,
 * and the whole band once somebody comes after you. Everything is played live by the browser, so there is nothing to download.
 */
export class Score {
  /** 0 is a quiet walk, 1 is a war. */
  heat = 0; private burst = 0; private step = 0; private next = 0; private out: GainNode | null = null; private lp!: BiquadFilterNode; private on = 1;
  constructor(private g: Game, private buf: (n: string) => AudioBuffer | undefined) {
    const { bus } = g, add = (k: number) => { this.burst = Math.min(1, this.burst + k); };
    bus.on('collapse', (e) => add(clamp(0.2 + e.size * 0.006, 0, 0.6))); bus.on('explosion', () => add(0.16)); bus.on('enemyHit', () => add(0.07)); bus.on('impact', (e) => { if (e.byPlayer && e.energy > 40000) add(0.035); }); bus.on('clap', (e) => add(e.k * 0.3)); bus.on('transformPulse', () => add(0.15));
  }
  connect(c: AudioContext, to: AudioNode) { this.out = c.createGain(); this.out.gain.value = 0; this.lp = c.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 900; this.lp.connect(this.out).connect(to); this.next = c.currentTime + 1; }
  update(c: AudioContext, raw: number) {
    const { g, out } = this; if (!out) return; this.burst = Math.max(0, this.burst - raw * 0.045);
    const rs = g.response, want = clamp(Math.max(this.burst, rs.active ? 0.5 + rs.level * 0.09 : 0, g.challenges.active ? 0.5 : 0), 0, 1); this.heat += (want - this.heat) * damp(want > this.heat ? 1.6 : 0.35, raw);
    this.on += ((g.settings.v.music === 'on' ? 1 : 0) - this.on) * damp(4, raw); out.gain.value = this.on * (g.player.downed > 0 ? 0.1 : 0.42); this.lp.frequency.value = (600 + 7500 * this.heat ** 1.5) * (g.slowmo.on ? 0.3 : 1);
    if (this.next < c.currentTime - 0.5) this.next = c.currentTime + 0.05; const beat = 60 / (96 + this.heat * 22) / 4;
    while (this.next < c.currentTime + 0.12) { if (this.on > 0.02) this.play(c, this.next, this.step, beat); this.next += beat; this.step = (this.step + 1) % 128; }
  }
  private hit(c: AudioContext, n: string, t: number, v: number, r = 1) { const b = this.buf(n); if (!b) return; const s = c.createBufferSource(), a = c.createGain(); s.buffer = b; s.playbackRate.value = r; a.gain.value = v; s.connect(a).connect(this.out!); s.start(t); }
  private note(c: AudioContext, f: number, t: number, d: number, v: number, type: OscillatorType, att = 0.01, det = 0) { const o = c.createOscillator(), a = c.createGain(); o.type = type; o.frequency.value = f; o.detune.value = det; a.gain.setValueAtTime(0, t); a.gain.linearRampToValueAtTime(v, t + att); a.gain.setValueAtTime(v, t + Math.max(att, d * 0.6)); a.gain.linearRampToValueAtTime(0, t + d); o.connect(a).connect(this.lp); o.start(t); o.stop(t + d + 0.02); }
  private play(c: AudioContext, t: number, i: number, beat: number) {
    const h = this.heat, r = ROOT[this.g.powers.type], bar = Math.floor(i / 16), s = i % 16, ch = CHORDS[Math.floor(bar / 2) % 4], root = r * st(ch[0]);
    if (i % 32 === 0 && h < 0.55) for (const n of ch) for (const d of [-6, 6]) this.note(c, r * 4 * st(n), t, beat * 33, 0.026 * (1 - h), 'triangle', beat * 9, d); // long soft chords
    if (h > 0.12) { if (s === 0) this.hit(c, 'taiko', t, 0.35 + h * 0.5, 0.8); if (s === 10 || (s === 3 && h > 0.3)) this.hit(c, 'taiko', t, 0.2 + h * 0.3, 1); }
    if (h > 0.32) { if (s % 2 === 0) this.note(c, root * 2 * st(BASS[(s / 2 + (bar % 2) * 3) % 8]) / (s % 8 === 0 ? 2 : 1), t, beat * 1.7, 0.1 + h * 0.08, 'sawtooth'); if (s === 6 || s === 13 || s === 14) this.hit(c, 'taiko', t, 0.16 + h * 0.3, s === 14 ? 1.5 : 1.25); if (s % 4 === 2) this.hit(c, 'rim', t, h * 0.22, 1 + (s % 8) * 0.03); }
    if (h > 0.62) { if (s % 2 === 1) this.hit(c, 'rim', t, h * 0.11, 1.3); if (s === 0 || s === 3 || s === 6) for (const n of ch) this.note(c, r * 4 * st(n), t, beat * (s === 6 ? 7 : 1.6), 0.035 * h, 'sawtooth', 0.02, (n % 3) * 5); if (bar % 4 === 3 && s > 9) this.hit(c, 'taiko', t, 0.3 + (s - 9) * 0.07, 1.4); }
  }
}
