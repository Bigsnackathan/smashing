import type { Vector3 } from 'three';
import { clamp } from '../core/util';
import { makeImpulse, type Room } from './Synth';

/** One part of a sound: which recording, how loud, how fast, and how many seconds after the first moment. */
export interface Layer { n: string; v: number; r?: number; at?: number }
export interface Shot {
  /** Where it happens. Nothing means inside the player's own body or head. */
  p: Vector3 | null;
  /** How far away it still sounds close, in metres. A falling building is not a point. */
  near?: number;
  /** 0 is a pebble, 1 the biggest thing in the game. Decides what gives way when too much is going on. */
  weight?: number;
  /** Everything after the first layer keeps out of the reverb when 0, and drowns in it at 1. */
  wet?: number;
}
interface Voice { end: number; level: number; out: GainNode; src: AudioBufferSourceNode[]; nodes: AudioNode[] }
type Bus = 'bed' | 'fx' | 'big' | 'music';
/** The order of size, set by measuring offline renders: the city is a floor, a blow stands 10 dB above it, and only the largest things may touch the ceiling. */
const TRIM: Record<Bus, number> = { bed: 0.62, fx: 0.29, big: 0.46, music: 0.62 };

/** Loudness left at a distance, the same curve the panner uses. */
export const falloff = (d: number, near: number) => near / (near + 0.9 * Math.max(0, d - near));
/** Seconds until a sound arrives. Far away the flash is seen first; close up nothing may lag behind the hand. */
export const travel = (d: number) => (d < 12 ? 0 : clamp((d - 12) / 343, 0, 1.8));
/** What air leaves of the treble. */
export const air = (d: number) => clamp(19000 * Math.exp(-d / 120), 420, 19000);
/** Peaks fold over smoothly below full scale, so nothing the game does can clip. x runs to twice full scale. */
export const ceiling = (x: number) => { const a = Math.abs(x), k = 0.62; return a <= k ? x : Math.sign(x) * (k + (0.95 - k) * Math.tanh((a - k) / (0.95 - k))); };

/**
 * Four buses into one ear. Quiet things step back when something big happens, which makes it bigger without making it
 * louder. A blow is one voice however many recordings it is made of, so it costs one filter and one panner.
 */
export class Mixer {
  private readonly bus = {} as Record<Bus, GainNode>; readonly ui: GainNode; readonly loops: GainNode; private readonly ear: BiquadFilterNode; private readonly awake: GainNode;
  private readonly send: GainNode; private room: { c: ConvolverNode; g: GainNode; kind: Room } | null = null; private readonly live: Voice[] = [];
  private dipEnd = 0; private dipTo = 1; private lastBeat = -1; private readonly recent = new Map<string, number>();
  readonly maxVoices: number; readonly maxSources: number; dropped = 0; private load = 0; private loadT = 0; stolen = 0;
  constructor(readonly c: BaseAudioContext, private rich: boolean) {
    this.maxVoices = rich ? 30 : 18; this.maxSources = rich ? 80 : 44;
    const g = (v = 1) => { const n = c.createGain(); n.gain.value = v; return n; };
    this.ear = c.createBiquadFilter(); this.ear.type = 'lowpass'; this.ear.frequency.value = 20000; this.ear.Q.value = 0.5; this.awake = g(); this.ui = g();
    for (const k of ['bed', 'fx', 'big', 'music'] as const) { const trim = g(TRIM[k]); (this.bus[k] = g()).connect(trim).connect(this.ear); }
    this.loops = this.bus.bed; this.send = g(0.26); this.send.channelCount = 1; this.send.channelCountMode = 'explicit';
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -15; comp.knee.value = 14; comp.ratio.value = 2.6; comp.attack.value = 0.006; comp.release.value = 0.28;
    const half = g(0.5), top = c.createWaveShaper(), N = 4097, w = new Float32Array(N); for (let i = 0; i < N; i++) w[i] = ceiling(((i / (N - 1)) * 2 - 1) * 2); top.curve = w;
    this.ear.connect(this.awake).connect(comp); this.ui.connect(comp); comp.connect(half).connect(top).connect(c.destination); this.space('street');
  }
  get voices() { return this.live.length; }
  get sources() { let n = 0; for (const v of this.live) n += v.src.length; return n; }
  /** Where the music goes in. */
  get music() { return this.bus.music; }

  /** Swaps the room around the listener with a short crossfade. */
  space(kind: Room) {
    if (this.room?.kind === kind) return; const { c } = this, t = c.currentTime, old = this.room, conv = c.createConvolver(), g = c.createGain(); conv.normalize = false; conv.buffer = makeImpulse(c, kind, this.rich ? 1 : 0.7);
    g.gain.setValueAtTime(old ? 0 : 1, t); g.gain.linearRampToValueAtTime(1, t + 0.4); this.send.connect(conv).connect(g).connect(this.ear); this.room = { c: conv, g, kind };
    if (old) { old.g.gain.cancelScheduledValues(t); old.g.gain.setValueAtTime(1, t); old.g.gain.linearRampToValueAtTime(0, t + 0.4); const drop = () => { try { this.send.disconnect(old.c); } catch { /* already gone */ } old.c.disconnect(); old.g.disconnect(); }; this.later.push({ t: t + 0.5, f: drop }); }
  }
  private later: { t: number; f: () => void }[] = [];

  /** Lets go of finished voices. Works on the audio clock, so a missed event can never leak a voice. */
  sweep() {
    const t = this.c.currentTime; for (let i = this.live.length - 1; i >= 0; i--) if (this.live[i].end < t) this.free(i);
    for (let i = this.later.length - 1; i >= 0; i--) if (this.later[i].t < t) { this.later[i].f(); this.later.splice(i, 1); }
  }
  private free(i: number) { const v = this.live[i]; for (const n of v.nodes) n.disconnect(); this.live[i] = this.live[this.live.length - 1]; this.live.pop(); }

  /** Plays the layers as one event. Returns the seconds until it is heard, or -1 when it was not worth a voice. */
  play(layers: readonly Layer[], s: Shot, eye: Vector3, bank: (n: string) => AudioBuffer | undefined, rate: number): number {
    this.sweep(); const { c } = this, w = s.weight ?? 0.3, near = s.near ?? 5, d = s.p ? s.p.distanceTo(eye) : 0, fall = falloff(d, near); let loud = 0; for (const l of layers) loud = Math.max(loud, l.v);
    const level = loud * fall * (0.35 + w); if (loud * fall < 0.012) return -1;
    let src = this.sources; while (this.live.length >= this.maxVoices || src + layers.length > this.maxSources) {
      let k = -1, low = level; for (let i = 0; i < this.live.length; i++) { const v = this.live[i], left = v.level * clamp((v.end - c.currentTime) * 1.5, 0.15, 1); if (left < low) { low = left; k = i; } }
      if (k < 0) { this.dropped++; return -1; }
      const v = this.live[k], t = c.currentTime; src -= v.src.length; this.stolen++; v.out.gain.cancelScheduledValues(t); v.out.gain.setTargetAtTime(0, t, 0.012); for (const q of v.src) try { q.stop(t + 0.06); } catch { /* never started */ }
      this.later.push({ t: t + 0.08, f: () => { for (const n of v.nodes) n.disconnect(); } }); this.live[k] = this.live[this.live.length - 1]; this.live.pop();
    }
    // The more has just been heard, the less each new thing adds: a long fight stays below a single great blow
    const now = c.currentTime; this.load = this.load * Math.exp((this.loadT - now) / 1.6) + (loud * fall) ** 2; this.loadT = now; const share = 1 / Math.sqrt(1 + Math.max(0, this.load - 1.2) * (w > 0.85 ? 0.1 : 0.35));
    const lag = travel(d), t0 = c.currentTime + lag, out = c.createGain(), nodes: AudioNode[] = [out], from: AudioBufferSourceNode[] = []; let end = t0;
    for (const l of layers) {
      const b = bank(l.n); if (!b || l.v < 0.01) continue; const q = c.createBufferSource(), a = c.createGain(), r = Math.max(0.05, (l.r ?? 1) * (0.95 + Math.random() * 0.1) * rate), at = t0 + (l.at ?? 0) / rate; q.buffer = b; q.playbackRate.value = r; a.gain.value = l.v * share; q.connect(a).connect(out); q.start(at); from.push(q); nodes.push(q, a); end = Math.max(end, at + b.duration / r);
    }
    if (!from.length) return -1;
    let tail: AudioNode = out;
    if (s.p) {
      if (d > 10 + near) { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 0.4; f.frequency.value = air(d - near); tail.connect(f); tail = f; nodes.push(f); }
      const p = c.createPanner(); p.panningModel = this.rich && d < 25 ? 'HRTF' : 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = near; p.rolloffFactor = 0.9; p.positionX.value = s.p.x; p.positionY.value = s.p.y; p.positionZ.value = s.p.z; tail.connect(p); tail = p; nodes.push(p);
    }
    tail.connect(this.bus[w >= 0.7 ? 'big' : 'fx']); const e = c.createGain(); e.gain.value = clamp((s.wet ?? 0.16) + d * 0.004, 0, 0.75); tail.connect(e).connect(this.send); nodes.push(e);
    this.live.push({ end: end + 0.05, level, out, src: from, nodes }); return lag;
  }
  /** A pitch or sample never comes twice in a row: picks one of n that is not the last one used under this name. */
  turn(name: string, n: number) { if (n < 2) return 0; const last = this.recent.get(name) ?? -1; let i = Math.floor(Math.random() * (last < 0 ? n : n - 1)); if (last >= 0 && i >= last) i++; this.recent.set(name, i); return i; }

  /**
   * Everything small steps back by `depth` (0 to 1), waits, then returns. A start in the future leaves a hush before the hit.
   * A smaller dip never cuts a bigger one short.
   */
  dip(depth: number, start: number, hold: number, back: number) {
    const t = this.c.currentTime, to = 1 - clamp(depth, 0, 0.95), a = Math.max(t, start); if (t < this.dipEnd && to > this.dipTo + 0.02) return;
    this.dipTo = to; this.dipEnd = a + hold;
    for (const [k, share] of [['bed', 1], ['fx', 0.75], ['music', 0.85]] as const) { const q = this.bus[k].gain, v = 1 - (1 - to) * share; q.cancelScheduledValues(a); q.setTargetAtTime(v, a, 0.018); q.setTargetAtTime(1, a + hold, back / 3); }
  }
  /** How open the ears are: 20 kHz normally, much less in slow motion or right after a thunder clap. */
  muffle(hz: number) { const f = this.ear.frequency; if (Math.abs(f.value - hz) > hz * 0.01) f.setTargetAtTime(hz, this.c.currentTime, 0.02); }
  /** Called while the game runs. When the calls stop, for a pause or a headset taken off, the world falls silent by itself. */
  beat() { const t = this.c.currentTime; if (t - this.lastBeat < 0.1 && this.lastBeat >= 0) return; this.lastBeat = t; const g = this.awake.gain; g.cancelScheduledValues(t); g.setTargetAtTime(1, t, 0.04); g.setTargetAtTime(0, t + 0.45, 0.12); }
}
