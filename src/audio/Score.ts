import type { Game } from '../core/Game';
import type { PowerType } from '../core/Settings';
import { clamp, damp } from '../core/util';
import type { Mixer } from './Mixer';

export type Mood = 'calm' | 'tension' | 'fight' | 'aftermath';
/** Each hero plays in their own key. */
const ROOT: Record<PowerType, number> = { green: 36.71, red: 32.7, blue: 41.2, purple: 46.25, steel: 43.65, amber: 49, pink: 51.91, bone: 34.65, ice: 38.89 };
const st = (n: number) => 2 ** (n / 12);
const BASS = [0, 0, 3, 0, 0, 7, 5, 3], CHORDS = [[0, 7, 12, 15], [-4, 3, 8, 12], [-2, 5, 10, 14], [0, 7, 10, 15]];
/** The hero's theme, as [semitones, beats held]. Horns shout it in a fight; afterwards one quiet voice remembers it. */
const THEME: [number, number][] = [[0, 6], [7, 2], [8, 4], [7, 4], [3, 6], [5, 2], [2, 8], [0, 6], [7, 2], [12, 6], [10, 2], [8, 4], [7, 4], [7, 8]];
const TEMPO: Record<Mood, number> = { calm: 76, tension: 92, fight: 116, aftermath: 66 };
/** Seconds of quiet reflection after a fight, and how long a fight must be still before it counts as over. */
export const AFTER = 26, STILL = 4;

/**
 * Which kind of music fits. threat: somebody is after you, 0 to 1. burst: how much just broke, 0 to 1, fading by itself.
 * still: seconds since either was high. since: seconds spent in the present mood.
 */
export function nextMood(now: Mood, threat: number, burst: number, still: number, since: number): Mood {
  if (burst > 0.62 || (threat > 0.45 && burst > 0.12)) return 'fight';
  if (now === 'fight') return still < STILL ? 'fight' : threat > 0.2 ? 'tension' : 'aftermath';
  if (threat > 0.2 || burst > 0.26) return 'tension';
  if (now === 'tension') return since < 3 ? 'tension' : still < STILL ? 'tension' : 'aftermath';
  return now === 'aftermath' && since < AFTER ? 'aftermath' : 'calm';
}

/**
 * Music written by what you do. Four moods share one key and one theme, and only change on the beat: a drum fill leads up
 * into a fight, one last hit closes it, and the calm has rests in it so the city can be heard. Played live, nothing to download.
 */
export class Score {
  /** 0 is a quiet walk, 1 is a war. */
  heat = 0; mood: Mood = 'calm'; private burst = 0; private still = 99; private since = 0; private step = 0; private bar = 0; private next = 0; private fill = 0;
  private c: BaseAudioContext | null = null; private out!: GainNode; private lp!: BiquadFilterNode; private horn!: BiquadFilterNode; private on = 1; private threat = 0; private look = 0; private line = 0; private lineT = 0;
  constructor(private g: Game, private buf: (n: string) => AudioBuffer | undefined) {
    const { bus } = g, add = (k: number) => { this.burst = Math.min(1, this.burst + k); };
    bus.on('collapse', (e) => add(clamp(0.2 + e.size * 0.006, 0, 0.6))); bus.on('explosion', () => add(0.16)); bus.on('enemyHit', () => add(0.07)); bus.on('impact', (e) => { if (e.byPlayer && e.energy > 40000) add(0.05); }); bus.on('clap', (e) => add(e.k * 0.3)); bus.on('transformPulse', () => add(0.15)); bus.on('playerHurt', () => add(0.1));
  }
  connect(c: BaseAudioContext, to: Mixer) {
    const lp = (hz: number) => { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = hz; return f; };
    this.c = c; this.out = c.createGain(); this.out.gain.value = 0; this.lp = lp(900); this.horn = lp(700); this.horn.Q.value = 0.9; this.lp.connect(this.out); this.horn.connect(this.out); this.out.connect(to.music); this.next = c.currentTime + 1;
  }
  update(raw: number) {
    const { g, c } = this; if (!c) return; this.burst = Math.max(0, this.burst - raw * (this.threat < 0.15 ? 0.1 : 0.045)); this.since += raw;
    if ((this.look -= raw) < 0) { this.look = 0.4; let n = 0; for (const e of g.combat.npcs) if (e.hostile && e.aware >= 1 && !e.ko && e.pos.distanceToSquared(g.player.pos) < 2500) n += e.kind === 'brute' ? 0.4 : 0.16; for (const u of g.military.units) if (!u.dead && u.body.pos.distanceToSquared(g.player.pos) < 22500) n += 0.4; const rs = g.response; this.threat = clamp(Math.max(n, rs.active ? 0.3 + rs.level * 0.1 : 0, g.challenges.active ? 0.5 : 0), 0, 1); }
    this.still = this.burst > 0.2 || (this.threat > 0.45 && this.burst > 0.08) ? 0 : this.still + raw;
    const rs = g.response, want = clamp(Math.max(this.burst, rs.active ? 0.5 + rs.level * 0.09 : 0, g.challenges.active ? 0.5 : 0, this.threat * 0.7), 0, 1); this.heat += (want - this.heat) * damp(want > this.heat ? 1.6 : 0.35, raw);
    this.on += ((g.settings.v.music === 'on' ? 1 : 0) - this.on) * damp(4, raw); const t = c.currentTime, vol = this.on * (g.player.downed > 0 ? 0.08 : 0.4); if (Math.abs(this.out.gain.value - vol) > 0.004) this.out.gain.setTargetAtTime(vol, t, 0.05);
    const open = (500 + (this.mood === 'fight' ? 5200 * this.heat : this.mood === 'tension' ? 1300 : 900)) * (g.slowmo.on ? 0.3 : 1); if (Math.abs(this.lp.frequency.value - open) > 40) this.lp.frequency.setTargetAtTime(open, t, 0.25);
    if (this.next < t - 0.5) this.next = t + 0.05;
    while (this.next < t + 0.12) { const beat = 15 / TEMPO[this.mood]; if (this.step % 8 === 0) this.turn(this.next, beat); if (this.on > 0.02) this.play(this.next, beat); this.next += beat; if (++this.step === 16) { this.step = 0; this.bar++; } }
  }
  /** Moods change on the half bar. Going up is led in by a fill, a fight ends on one last hit. */
  private turn(t: number, beat: number) {
    const m = nextMood(this.mood, this.threat, this.burst, this.still, this.since); if (m === this.mood) { this.fill = 0; return; }
    if (m === 'fight' && this.fill === 0) { this.fill = 1; for (let i = 0; i < 8; i++) this.hit('taiko', t + i * beat, 0.25 + i * 0.09, 1.35 - (i % 4) * 0.12); this.hit('riser', t, 0.35, 2.4 / Math.max(0.4, beat * 8)); return; }
    this.fill = 0; const was = this.mood; this.mood = m; this.since = 0; this.step = 0; this.bar = 0; this.line = 0; this.lineT = 0; const r = ROOT[this.g.powers.type];
    if (m === 'fight') { this.hit('taiko', t, 1, 0.7); this.hit('sub', t, 0.5); } else if (was === 'fight') { this.hit('taiko', t, 0.95, 0.62); for (const n of [0, 7, 12]) this.note(this.horn, r * 2 * st(n), t, beat * 14, 0.09, 'sawtooth', 0.03, n); } else if (m === 'tension') this.hit('taiko', t, 0.45, 0.6);
  }
  private hit(n: string, t: number, v: number, r = 1) { const b = this.buf(n), c = this.c!; if (!b || v <= 0 || this.on < 0.02) return; const s = c.createBufferSource(), a = c.createGain(); s.buffer = b; s.playbackRate.value = r; a.gain.value = v; s.connect(a).connect(this.out); s.start(t); }
  private note(to: AudioNode, f: number, t: number, d: number, v: number, type: OscillatorType, att = 0.01, det = 0) { const c = this.c!, o = c.createOscillator(), a = c.createGain(); o.type = type; o.frequency.value = f; o.detune.value = det; a.gain.setValueAtTime(0, t); a.gain.linearRampToValueAtTime(v, t + att); a.gain.setValueAtTime(v, t + Math.max(att, d * 0.6)); a.gain.linearRampToValueAtTime(0, t + d); o.connect(a).connect(to); o.start(t); o.stop(t + d + 0.02); }
  /** A struck string that rings out. */
  private pluck(f: number, t: number, v: number, ring: number) { const c = this.c!; for (const [k, w, l] of [[1, 1, 1], [2.003, 0.35, 0.6], [4.01, 0.12, 0.3]]) { const o = c.createOscillator(), a = c.createGain(); o.frequency.value = f * k; a.gain.setValueAtTime(0, t); a.gain.linearRampToValueAtTime(v * w, t + 0.006); a.gain.exponentialRampToValueAtTime(0.0004, t + ring * l); o.connect(a).connect(this.out); o.start(t); o.stop(t + ring * l + 0.02); } }
  /** The theme, one note at a time, at whatever pace the mood sets. */
  private theme(t: number, beat: number, slow: number, voice: (f: number, t: number, d: number) => void) { if (this.lineT-- > 0) return; const [n, d] = THEME[this.line++ % THEME.length]; this.lineT = d * slow - 1; voice(ROOT[this.g.powers.type] * st(n), t, beat * d * slow); }
  private play(t: number, beat: number) {
    const h = this.heat, r = ROOT[this.g.powers.type], { bar, step: s, mood } = this, ch = CHORDS[Math.floor(bar / 2) % 4], root = r * st(ch[0]), start = s === 0 && bar % 2 === 0;
    if (mood === 'calm') {
      if (bar % 16 >= 10) return; // and then it lets the city speak
      if (start) for (const n of ch) for (const d of [-6, 6]) this.note(this.lp, r * 4 * st(n), t, beat * 33, 0.024, 'triangle', beat * 9, d);
      if (bar % 4 > 0 && (s === 4 || (s === 10 && bar % 2) || (s === 14 && bar % 4 === 3))) this.pluck(r * 8 * st(ch[(s + bar * 3) % 4]), t, 0.05, 2.6); return;
    }
    if (mood === 'aftermath') { // one low note under a slow memory of the theme
      if (start) { this.note(this.lp, r * 2, t, beat * 34, 0.11, 'triangle', beat * 6); for (const n of [7, 15]) this.note(this.lp, r * 4 * st(n), t, beat * 34, 0.026, 'triangle', beat * 12, 5); }
      if (bar > 0) this.theme(t, beat, 2, (f, at, d) => { this.pluck(f * 8, at, 0.06, 3.2); this.note(this.lp, f * 4, at, d, 0.035, 'sine', 0.2); }); return;
    }
    if (mood === 'tension') { // a pulse like a held breath, and strings that will not resolve
      if (start) for (const d of [-9, 0, 8]) this.note(this.lp, root * 2, t, beat * 33, 0.07, 'sawtooth', beat * 4, d);
      if (s === 0 || s === 3) this.hit('taiko', t, s ? 0.22 : 0.36, 0.72); if (s % 4 === 2) this.hit('rim', t, 0.06 + h * 0.1, 1.2);
      if (bar % 4 > 1 && s % 2 === 0) this.note(this.lp, r * 8 * st(bar % 8 > 5 ? 8 : 7), t, beat * 1.4, 0.022 + h * 0.02, 'sawtooth', 0.02, 6); if (bar % 8 === 7 && s === 4) this.hit('riser', t, 0.18, 1.15); return;
    }
    // Fight: drums always, bass and brass as the heat climbs, and the theme once the hero is fully grown or truly angry
    this.hit('taiko', t, s === 0 ? 0.5 + h * 0.4 : s === 10 || s === 3 ? 0.3 + h * 0.3 : 0, 0.8 + (s ? 0.2 : 0)); if (s === 6 || s === 13 || s === 14) this.hit('taiko', t, 0.16 + h * 0.3, s === 14 ? 1.5 : 1.25); if (s % 4 === 2) this.hit('rim', t, 0.1 + h * 0.2, 1 + s * 0.03); else if (h > 0.6 && s % 2) this.hit('rim', t, h * 0.11, 1.3);
    if (s % 2 === 0) this.note(this.lp, root * 2 * st(BASS[(s / 2 + (bar % 2) * 3) % 8]) / (s % 8 === 0 ? 2 : 1), t, beat * 1.7, 0.1 + h * 0.07, 'sawtooth');
    if (h > 0.5 && (s === 0 || s === 3 || s === 6)) for (const n of ch) this.note(this.lp, r * 4 * st(n), t, beat * (s === 6 ? 7 : 1.6), 0.032 * h, 'sawtooth', 0.02, (n % 3) * 5);
    if (h > 0.55 && bar >= 4 && bar % 16 < 12) this.theme(t, beat, 1, (f, at, d) => { for (const [k, v, q] of [[4, 0.075, -7], [4, 0.075, 6], [2, 0.06, 0]]) this.note(this.horn, f * k, at, d * 0.94, v * h, 'sawtooth', 0.05, q); }); else { this.line = 0; this.lineT = 0; }
    if (bar % 4 === 3 && s > 9) this.hit('taiko', t, 0.3 + (s - 9) * 0.07, 1.4);
  }
}
