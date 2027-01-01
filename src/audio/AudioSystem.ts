import { Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V, clamp, lerp, smooth, type Mat } from '../core/util';
import { SEA, alpineAt, forest, plateAt, soil } from '../world/Atlas';
import { Ambience, Loops } from './Ambience';
import { GAP, blast, blow, clap, collapse, force, hitBody, landing } from './Impacts';
import { Mixer, type Layer, type Shot } from './Mixer';
import { RECORDINGS, STAND_IN, loadRecordings } from './Recordings';
import { Score } from './Score';
import { makeSounds } from './Synth';

const TREES = /tree|pine|redwood|oak|palm/i;
/** Single sounds for things the powers do: which, how loud, how fast, how heavy, and from how near it still sounds close. */
const POWER: Record<string, [string, number, number, number, number]> = {
  fireball: ['fireball', 0.8, 1, 0.5, 4], fwoosh: ['fwoosh', 0.9, 1, 0.6, 6], bolt: ['bolt', 0.7, 1, 0.5, 6], float: ['field', 0.4, 1.3, 0.3, 4], arcane: ['arcane', 0.4, 1, 0.4, 3], arcaneHit: ['arcaneHit', 0.5, 1, 0.5, 5],
  field: ['field', 0.8, 0.9, 0.5, 6], block: ['field', 0.7, 1.6, 0.6, 3], grip: ['field', 0.5, 0.7, 0.4, 5], blink: ['blink', 0.5, 1, 0.5, 4], well: ['field', 1.1, 0.5, 0.7, 10], alarm: ['alarm', 0.32, 1, 0.15, 6], servo: ['servo', 0.6, 1, 0.4, 9], parry: ['metal', 0.9, 1.5, 0.7, 3], jetpack: ['fwoosh', 0.5, 1.5, 0.4, 5],
};
export interface Heard { key: string; p: Vector3 | null; t: number; weight: number; layers: number; lag: number }

/**
 * Turns what happens into what is heard. The propagation model is simple but honest: distance loss that knows how big the
 * source is, air that eats treble, the walls around you, and the speed of sound, so far-off collapses are seen first.
 * What a blow is made of lives in Impacts, voices and ducking in Mixer, places and weather in Ambience, music in Score.
 */
export class AudioSystem {
  ctx: BaseAudioContext | null = null; private snd: Record<string, AudioBuffer[]> = {}; private real = new Set<string>(); private deaf = 0;
  /** How many real recordings have replaced synthesised sounds, and how many there are. */
  recorded = 0; readonly total = RECORDINGS.length; mix: Mixer | null = null; loops: Loops | null = null; private tape = 1;
  readonly played: Record<string, number> = {}; private last: Record<string, number> = {}; private lastV: Record<string, number> = {};
  /** The last sounds that were really played, newest last. */
  readonly heard: Heard[] = [];
  /** The live soundtrack. */
  readonly score: Score; readonly place: Ambience;
  constructor(private g: Game) { this.score = new Score(g, (n) => this.bank(n)); this.place = new Ambience(g, (n, p, v, r = 1, gap = 0.1) => this.shot(n, [{ n, v, r }], { p, near: 9, weight: n === 'panic' ? 0.45 : 0.12, wet: 0.35 }, gap)); this.wire(); }
  get voices() { return this.mix?.voices ?? 0; }

  /** Browsers only allow sound after a click, so this runs from the start button. */
  start() {
    if (this.ctx) { (this.ctx as AudioContext).resume?.(); return; }
    const C = (window as any).AudioContext; if (!C) return;
    const c: AudioContext = (this.ctx = new C({ latencyHint: 'interactive' }));
    for (const [k, b] of Object.entries(makeSounds(c))) this.snd[k] = [b];
    const mix = (this.mix = new Mixer(c, this.g.perf.tier > 0)), loops = (this.loops = new Loops(c, mix.loops, (n) => this.bank(n))); this.score.connect(c, mix);
    loadRecordings(c, (n, b) => { if (this.ctx !== c) return; this.recorded++; if (this.real.has(n)) this.snd[n].push(b); else { this.real.add(n); this.snd[n] = [b]; loops.fresh(n); } });
  }
  /** Forgets the sound device, so the next start builds everything again. */
  reset() { this.ctx = null; this.mix = null; this.loops = null; this.snd = {}; this.real.clear(); this.recorded = 0; this.last = {}; this.heard.length = 0; this.beatT = this.breathT = 0; }
  /** Any take but the one heard last. */
  private bank(n: string): AudioBuffer | undefined { const l = this.snd[n] ?? this.snd[STAND_IN[n]]; return l?.[this.mix ? this.mix.turn(n, l.length) : 0]; }

  /** One event, however many recordings it takes. The same key stays quiet for `gap` seconds unless the new one is clearly louder. */
  private shot(key: string, layers: Layer[], s: Shot, gap = 0.04): number {
    this.played[key] = (this.played[key] ?? 0) + 1; const { ctx: c, mix } = this; if (!c || !mix || !layers.length) return -1;
    let v = 0; for (const l of layers) v = Math.max(v, l.v); v *= 0.4 + (s.weight ?? 0.3); const t = c.currentTime; if (t - (this.last[key] ?? -9) < gap && v < this.lastV[key] * 1.35) return -1;
    const lag = mix.play(layers, s, this.g.player.eye, (n) => this.bank(n), this.tape); if (lag < 0) return -1; this.last[key] = t; this.lastV[key] = v;
    this.heard.push({ key, p: s.p?.clone() ?? null, t, weight: s.weight ?? 0.3, layers: layers.length, lag }); if (this.heard.length > 48) this.heard.shift(); return lag;
  }
  /** A single plain sound. The interface uses it without a place; it then skips the world and its weather altogether. */
  play(name: string, p: Vector3 | null, vol: number, rate = 1, gap = 0.04) { return this.shot(name, [{ n: name, v: vol, r: rate }], { p, weight: clamp(vol * 0.5, 0.1, 0.6), wet: name === 'chime' ? 0 : 0.16 }, gap); }
  /**
   * The largest hits get room: everything else steps back until the sound arrives and a moment longer.
   * Far away that leaves a hush between seeing and hearing. w is the size of the event as heard from here, 0 to 1.
   */
  private clear(w: number, lag: number) { const { mix, ctx } = this; if (!mix || !ctx || lag < 0 || w < 0.3) return; mix.dip(0.35 + w * 0.5, ctx.currentTime, lag + 0.12 + w * 0.5, 0.5 + w * 1.6); }
  private close(p: Vector3, near: number) { const d = p.distanceTo(this.g.player.eye); return Math.sqrt(near / (near + 0.6 * Math.max(0, d - near))); }

  private side = 1; private fleshT = -9;
  private wire() {
    const bus = this.g.bus.ear, P = this.play.bind(this), S = this.shot.bind(this), sc = this.g.scaling, hap = this.g.haptics;
    /** Optional extras other systems may send: strength 0 to 1 and a size in metres. */
    const extra = (e: object, k: string) => { const v = (e as Record<string, unknown>)[k]; return typeof v === 'number' && Number.isFinite(v) ? v : undefined; };
    bus.on('impact', (e) => {
      const s = extra(e, 'strength'), k = s === undefined ? force(e.energy) : Math.max(force(e.energy) * 0.8, clamp(s, 0, 1)); if (e.material === 'flesh' && this.now() - this.fleshT < 0.06) return; // the body already answered
      const near = 3 + k * 5, lag = S('impact', blow(k, e.material, e.byPlayer), { p: e.p, near, weight: 0.25 + k * (e.byPlayer ? 0.6 : 0.4), wet: 0.1 + k * 0.22 }, 0.05); if (k > 0.7 && e.byPlayer) this.clear((k - 0.4) * this.close(e.p, near), lag);
    });
    bus.on('debrisHit', (e) => { const k = force(e.energy), l: Layer[] = [{ n: { concrete: 'concrete', brick: 'concrete', asphalt: 'concrete', wood: 'wood', metal: 'metal', glass: 'glass', flesh: 'thud', dirt: 'thud' }[e.material as Mat] ?? 'thud', v: 0.1 + k * 0.5, r: lerp(1.6, 0.85, k) }]; if (k > 0.6) l.push({ n: 'slug', v: k * 0.4, r: 1.2 }); S('debris', l, { p: e.p, near: 2 + k * 5, weight: 0.05 + k * 0.3 }, 0.07); });
    bus.on('glass', (e) => S('glass', [{ n: 'glass', v: clamp(0.3 + e.size * 0.1, 0, 0.7), r: 1.1 - Math.min(0.35, e.size * 0.05) }], { p: e.p, near: 3 + Math.min(5, e.size), weight: 0.25, wet: 0.25 }, 0.05));
    bus.on('crack', (e) => S('crack', [{ n: 'crack', v: 0.5, r: 0.9 }], { p: e.p, near: 5, weight: 0.3 }, 0.1));
    // A building says so before it goes: creaking steel, then cracks that run
    bus.on('failing', (e) => { const k = clamp(e.size / 40, 0.15, 1); S('groan', [{ n: 'groan', v: 0.75, r: lerp(1.3, 0.62, k) }, { n: 'stress', v: 0.7, r: lerp(1.15, 0.75, k), at: 0.15 }], { p: e.p, near: 6 + e.size * 0.5, weight: 0.65, wet: 0.35 }, 0.6); hap.pulse('both', 0.3, 200); });
    bus.on('strain', (e) => { const k = clamp((e.k - 0.4) / 0.6, 0, 1), big = clamp(e.size / 40, 0, 1); S('strain', [{ n: 'stress', v: 0.25 + k * 0.45, r: lerp(1.25, 0.8, big) }, { n: 'crack', v: 0.15 + k * 0.45, r: lerp(1.25, 0.85, big), at: 0.12 }], { p: e.p, near: 4 + e.size * 0.35, weight: 0.3 + k * 0.25, wet: 0.3 }, 0.5); });
    // Storey after storey on the way down: each lower and closer to the ground than the last, the final one with all the weight above it
    bus.on('floorCrush', (e) => {
      const k = clamp(e.speed / 18, 0.1, 1), end = clamp(1 - e.left / 6, 0, 1), big = clamp(e.size / 40, 0.15, 1), near = 7 + e.size * 0.6, l: Layer[] = [{ n: 'concrete', v: 0.5 + k * 0.4, r: lerp(0.9, 0.62, big) }, { n: 'slug', v: 0.3 + k * 0.5, r: lerp(1.05, 0.75, end) }, { n: 'glass', v: 0.25, r: 0.9, at: 0.08 }]; if (end > 0.6) l.push({ n: 'boom', v: 0.5 + big * 0.5, r: 0.8 }, { n: 'sub', v: 0.6 * big }, { n: 'rubble', v: 0.6, r: 0.85, at: 0.2 });
      S('storey', l, { p: e.p, near, weight: 0.55 + end * 0.3, wet: 0.3 }, 0.09); const d = e.p.distanceTo(this.g.player.pos); if (d < 60) hap.pulse('both', clamp((1 - d / 60) * (0.25 + end * 0.5), 0, 0.8), 90);
    });
    bus.on('chipped', (e) => { const k = force(e.energy) * 0.7; S('chip', blow(k, e.material), { p: e.p, near: 2.5 + k * 5, weight: 0.2 + k * 0.3 }, 0.1); });
    bus.on('glassLand', (e) => S('tinkle', [{ n: 'glass', v: clamp(0.18 + e.size * 0.07, 0, 0.45), r: 1.45 - Math.min(0.4, e.size * 0.08) }], { p: e.p, near: 2.5, weight: 0.12, wet: 0.15 }, 0.12));
    bus.on('pave', (e) => { const k = force(e.energy); S('pave', [{ n: 'crack', v: 0.25 + k * 0.45, r: 1.05 - k * 0.3 }, { n: 'thud', v: 0.3 + k * 0.4, r: 0.8 }], { p: e.p, near: 3 + e.r, weight: 0.25 + k * 0.3 }, 0.1); });
    bus.on('snap', (e) => { const tree = TREES.test(e.name), k = force(e.energy); S('snap', tree ? [{ n: 'crack', v: 0.6 + k * 0.3, r: 0.85 }, { n: 'splinter', v: 0.7, r: 0.8, at: 0.05 }, { n: 'stress', v: 0.35, r: 0.8, at: 0.25 }] : [{ n: 'metal', v: 0.3 + k * 0.4, r: 1.15 }, { n: 'stress', v: 0.3, r: 1.5, at: 0.04 }], { p: e.p, near: tree ? 6 : 3, weight: tree ? 0.4 : 0.25, wet: 0.2 }, 0.08); });
    bus.on('collapse', (e) => {
      const near = 9 + e.size * 0.75, w = clamp(0.45 + e.size / 60, 0, 1), lag = S('collapse', collapse(e.size), { p: e.p, near, weight: 0.7 + w * 0.3, wet: 0.35 }, 0.3); this.clear(w * this.close(e.p, near), lag);
      const d = e.p.distanceTo(this.g.player.pos); if (d < 90) hap.pulse('both', clamp(1 - d / 90, 0.1, 0.9), 700); if (e.size > 30 && d < 130 && e.byPlayer) this.g.slowmo.moment(0.3, 0.6);
    });
    bus.on('blockHit', (e) => {
      const k = clamp(e.size / 22, 0.15, 1), near = 7 + e.size * 0.9, lag = S('block', [{ n: 'boom', v: 1, r: lerp(1.2, 0.75, k) }, { n: 'concrete', v: 1, r: 0.68 }, { n: 'slug', v: 0.5 + k * 0.4, r: 0.8 }, { n: 'sub', v: k * 0.7 }, { n: 'collapse', v: 0.5 + k * 0.4, r: 1.15, at: 0.06 }], { p: e.p, near, weight: 0.62 + k * 0.3, wet: 0.3 }, 0.14); this.clear(k * 0.8 * this.close(e.p, near), lag);
      const d = e.p.distanceTo(this.g.player.pos); if (d < 70) { hap.pulse('both', clamp(1.1 - d / 70, 0.1, 1), 180); this.g.player.shake = Math.min(2, this.g.player.shake + clamp(1.6 - d / 45, 0, 1.4)); }
    });
    bus.on('explosion', (e) => { const near = 8 + e.r * 2.6, w = clamp(0.35 + e.r / 14, 0, 1), lag = S('explosion', blast(e.r), { p: e.p, near, weight: 0.6 + w * 0.35, wet: 0.34 }, 0.06); this.clear(w * this.close(e.p, near), lag); hap.pulse('both', clamp(1.2 - e.p.distanceTo(this.g.player.pos) / 40, 0, 1), 300); });
    bus.on('vehicleHit', (e) => { const k = force(e.energy), l: Layer[] = [{ n: k > 0.62 ? 'crash' : 'metal', v: 0.25 + k * 0.75, r: lerp(1.3, 0.78, k) }]; if (k > 0.5) l.push({ n: 'slug', v: k * 0.8, r: 1.05 }, { n: 'rattle', v: k * 0.5, at: 0.2 }); if (k > 0.75) l.push({ n: 'boom', v: k * 0.7, r: 1.2 }, { n: 'metal', v: 0.7, r: 0.6 }); S('vehicle', l, { p: e.p, near: 3 + k * 5, weight: 0.25 + k * 0.5, wet: 0.2 }, 0.06); });
    bus.on('footstep', (e) => this.step(e.p, e.stage, e.speed));
    bus.on('jump', (e) => { if (e.power <= 0) { P('step', e.p, 0.3, 0.8); return; } const k = clamp(e.power / 2, 0, 1), lag = S('jump', [{ n: 'launch', v: 0.5 + k * 0.5, r: 1.2 - k * 0.3 }, { n: 'stomp', v: 0.6 + k * 0.4, r: 0.9 }, { n: 'crack', v: 0.3 + k * 0.6, r: 0.9 }, { n: 'slug', v: 0.4 + k * 0.5, r: 1.1 }, { n: 'rubble', v: k * 0.7, at: 0.12 }], { p: this.feet(e.p), near: 6, weight: 0.5 + k * 0.35, wet: 0.3 }); this.clear(k * 0.7, lag); });
    bus.on('land', (e) => {
      if (e.stage <= 0.5) { this.step(e.p, 0, 6, clamp(0.3 + e.speed * 0.03, 0, 0.8)); return; }
      const k = clamp((e.speed - 4) / 52, 0, 1) * clamp(0.55 + e.stage * 0.25, 0, 1), lag = S('land', landing(k, this.ground(e.p) === 'hard'), { p: this.feet(e.p), near: 6 + k * 6, weight: 0.4 + k * 0.6, wet: 0.2 + k * 0.2 }); this.clear(k, lag);
    });
    // Fists into the road. The clap and the landing have events of their own
    bus.on('shock', (e) => { if (e.kind !== 'slam') return; const k = clamp(e.power / 9, 0.2, 1), lag = S('slam', [...landing(0.35 + k * 0.6, this.ground(e.p) === 'hard'), { n: 'concrete', v: 0.8, r: 0.6, at: 0.03 }], { p: e.p, near: 6 + e.r * 0.3, weight: 0.6 + k * 0.4, wet: 0.34 }, 0.12); this.clear(0.4 + k * 0.5, lag); });
    bus.on('clap', (e) => {
      const lag = S('clap', clap(e.k), { p: e.p, near: 4 + e.k * 6, weight: 0.35 + e.k * 0.65, wet: 0.2 + e.k * 0.25 }), { mix, ctx } = this; if (lag < 0 || !mix || !ctx) return; if (e.k > 0.75) mix.dip(0.95, ctx.currentTime, GAP + 0.7, 2.6); else this.clear(e.k, lag);
      const L = clamp((e.k - 0.45) / 0.4, 0, 1); if (L > 0) this.deaf = L; if (e.k > 0.92) this.g.slowmo.moment(0.4, 0.35);
    });
    bus.on('splash', (e) => { const k = clamp(e.size / 14, 0, 1), l: Layer[] = [{ n: 'splash', v: 0.4 + k * 0.7, r: 1.3 - k * 0.6 }]; if (k > 0.35) l.push({ n: 'boom', v: k * 0.7, r: 0.9 }, { n: 'splash', v: k * 0.7, r: 0.6, at: 0.3 }); S('splash', l, { p: e.p, near: 4 + e.size, weight: 0.3 + k * 0.5 }, 0.12); });
    bus.on('shell', (e) => S('cannon', [{ n: 'cannon', v: 1.1 }, { n: 'slug', v: 0.8, r: 0.9 }], { p: e.p, near: 14, weight: 0.65, wet: 0.35 })); bus.on('rocket', (e) => S('rocket', [{ n: 'rocket', v: 0.8 }], { p: e.p, near: 9, weight: 0.5 }));
    bus.on('ko', () => { if (sc.power > 1.5 && Math.random() < 0.25) S('roar', [{ n: 'roar', v: 0.5, r: 0.9 }], { p: null, weight: 0.5 }, 6); });
    bus.on('grab', (e) => { const at = this.g.player.hands[e.hand].world; if (e.mass > 400) S('grab', [{ n: 'metal', v: 0.35, r: 0.7 }, { n: 'stress', v: clamp(e.mass / 8000, 0.15, 0.6), r: 1.4, at: 0.05 }], { p: at, near: 3, weight: 0.4 }); else P('step', at, 0.35, 0.8); });
    bus.on('throwObj', (e) => { const k = clamp(e.mass / 3000, 0, 1); S('throw', [{ n: 'swing', v: clamp(0.3 + e.speed * 0.02, 0, 0.9), r: 1.35 - k * 0.6 }], { p: e.p, near: 3 + k * 3, weight: 0.35 }); if (e.mass > 600) S('grunt', [{ n: 'grunt', v: 0.5, r: 0.78 }], { p: null, weight: 0.4 }, 0.8); });
    bus.on('punchHit', (e) => { if (sc.power < 0.5) S('fist', [{ n: 'smack', v: 0.4, r: 1.3 }], { p: e.p, near: 2, weight: 0.3 }, 0.08); });
    bus.on('transformStart', (e) => { S('heart', [{ n: 'heart', v: 0.9, r: 0.9 }], { p: null, weight: 0.6 }); if (e.to === 0) P('slow', null, 0.5, 0.8); else { S('riser', [{ n: 'riser', v: 0.35, r: 2.4 / e.duration }], { p: null, weight: 0.5, wet: 0.1 }); this.mix?.dip(0.5, this.now(), e.duration, 1.2); } });
    bus.on('transformPulse', (e) => {
      const q = this.g.transform.seq; S('heart', [{ n: 'heart', v: 0.9, r: 0.85 + e.index * 0.05 }], { p: null, weight: 0.6 }); if (!q?.to) return; const k = clamp(e.strength / 2, 0, 1), last = e.index === q.beats.length - 1;
      const l: Layer[] = [{ n: 'stomp', v: 0.4 + k * 0.4, r: 0.85 }, { n: 'stress', v: 0.25 + k * 0.3, r: 1.3 - k * 0.4 }, { n: 'crack', v: 0.2 + k * 0.5, r: 0.8 }]; if (last) l.push({ n: 'boom', v: 0.5 + k * 0.4, r: 0.9 }, { n: 'slug', v: 0.5 + k * 0.4, r: 0.8 }, { n: 'rubble', v: k * 0.7, at: 0.2 });
      S('surge', l, { p: this.feet(this.g.player.pos), near: 5, weight: 0.5 + k * 0.4, wet: 0.3 }); if (e.index === 1) S('grunt', [{ n: 'grunt', v: 0.7, r: 0.8 }], { p: null, weight: 0.6 });
      if (last) { S('roar', [{ n: 'roar', v: 0.95, r: e.strength > 1.5 ? 0.78 : 1.05, at: 0.05 }], { p: null, weight: 0.95, wet: 0.4 }); this.mix?.dip(0.75, this.now(), 1.3, 1.8); }
    });
    bus.on('tear', (e) => S('rip', [{ n: 'rip', v: 0.3 + e.strength * 0.35, r: 1.1 - e.strength * 0.15 }], { p: null, weight: 0.4, wet: 0 }));
    bus.on('slowmo', (e) => P('slow', null, 0.5, e.on ? 0.9 : 1.6)); bus.on('speed', (e) => { if (e.on) S('dash', [{ n: 'launch', v: 0.45, r: 1.4 }, { n: 'swing', v: 0.5, r: 0.9 }], { p: null, weight: 0.4 }); });
    bus.on('enemyHit', (e) => { const heavy = e.kind === 'brute', k = clamp(e.energy / 22, 0, 1); this.fleshT = this.now(); const lag = S('hit', hitBody(e.energy, e.ko, heavy), { p: e.p, near: 3 + k * 2, weight: 0.4 + k * 0.35 + (e.ko ? 0.1 : 0) }, 0.03); if (e.ko && k > 0.3) this.clear(0.35 + k * 0.25, lag); S('grunt', [{ n: 'grunt', v: 0.4, r: heavy ? 0.7 : 1.05, at: 0.05 }], { p: e.p, near: 3, weight: 0.3 }, 0.18); });
    bus.on('windup', (e) => { const big = e.kind === 'brute'; S('windup', [{ n: 'breath', v: 0.5, r: big ? 0.75 : 1.15 }, { n: 'swing', v: big ? 0.7 : 0.45, r: big ? 0.7 : 1.1, at: Math.max(0, e.wait - 0.1) }], { p: e.p, near: 3, weight: 0.35 }, 0.05); }); // he can be heard drawing back, also from behind
    bus.on('enemyShout', (e) => S('shout', [{ n: 'shout', v: 0.65, r: e.pitch }], { p: e.p, near: 5, weight: 0.35 }, 0.2)); bus.on('enemyShot', (e) => S('zap', [{ n: 'zap', v: 0.7 }, { n: 'crack', v: 0.3, r: 1.3 }], { p: e.p, near: 6, weight: 0.45, wet: 0.3 })); bus.on('scream', (e) => S('scream', [{ n: Math.random() < 0.55 ? 'scream' : 'gasp', v: 0.4, r: 0.85 + Math.random() * 0.4 }], { p: e.p, near: 4, weight: 0.25 }, 0.45));
    bus.on('playerHurt', (e) => { if (e.amount > 0.5) S('hurt', [{ n: 'smack', v: clamp(0.3 + e.amount * 0.03, 0, 0.9), r: 0.9 }, { n: 'grunt', v: 0.55, r: sc.power > 0.5 ? 0.85 : 1.2, at: 0.03 }], { p: null, weight: 0.55 }, 0.15); hap.pulse('both', clamp(0.25 + e.amount * 0.03, 0, 1), 110); });
    bus.on('blackout', () => { S('fall', [{ n: 'heart', v: 0.9, r: 0.7 }, { n: 'slow', v: 0.5, r: 0.6 }], { p: null, weight: 0.8 }); this.deaf = 1.2; this.mix?.dip(0.85, this.now(), 1.6, 2); });
    bus.on('siren', (e) => S('call', [{ n: 'siren', v: 0.3, r: 1 }], { p: e.p, near: 14, weight: 0.4, wet: 0.5 }, 8));
    bus.on('power', (e) => {
      if (e.kind === 'thunder') { // from the clouds it rolls, beside you it cracks
        const d = e.p.distanceTo(this.g.player.eye), far = d > 110, l: Layer[] = far ? [{ n: 'thunder', v: 0.9 }] : [{ n: 'crack', v: 1, r: 1.2 }, { n: 'bolt', v: 0.7 }, { n: 'thunder', v: 1, r: 1.1, at: 0.04 }, { n: 'slug', v: 0.8, r: 0.8 }, { n: 'sub', v: 0.6 }], near = far ? 130 : 22, lag = S('thunder', l, { p: e.p, near, weight: far ? 0.6 : 0.95, wet: 0.45 }, 0.1); if (!far) this.clear(0.7 * this.close(e.p, near), lag); return;
      }
      if (e.kind === 'takeoff') { this.clear(0.4, S('takeoff', [{ n: 'launch', v: 0.9, r: 1.05 }, { n: 'slug', v: 0.7, r: 1.1 }, { n: 'rubble', v: 0.4, at: 0.1 }], { p: this.feet(e.p), near: 6, weight: 0.65, wet: 0.3 })); return; }
      if (e.kind === 'boom') { this.clear(0.65, S('sonic', [{ n: 'crack', v: 0.8, r: 0.75 }, { n: 'boom', v: 1, r: 1 }, { n: 'boom', v: 0.8, r: 0.95, at: 0.11 }, { n: 'slug', v: 0.8, r: 0.9 }, { n: 'thunder', v: 0.45, r: 1.2, at: 0.15 }], { p: e.p, near: 12, weight: 0.9, wet: 0.45 })); return; } // breaking the sound barrier is always two bangs
      if (e.kind.startsWith('hammer')) { // iron first, then the electricity in it
        const w = e.kind.slice(6), k = e.k;
        if (w === 'Hit') { S('hammer', [{ n: 'metal', v: 0.55 + k * 0.4, r: 0.62 }, { n: 'metal', v: 0.35, r: 1.5 }, { n: 'bolt', v: 0.35 + k * 0.4, r: 0.9 }, { n: 'slug', v: 0.4 + k * 0.6, r: 0.8 }, { n: 'boom', v: k * 0.6, r: 1.05 }], { p: e.p, near: 5 + k * 9, weight: 0.45 + k * 0.4, wet: 0.35 }, 0.06); return; }
        const l: Layer[] = w === 'Lift' ? [{ n: 'metal', v: 0.6, r: 0.7 }, { n: 'riser', v: 0.4, r: 1.2 }, { n: 'zap', v: 0.5, r: 0.7 }] : w === 'Throw' ? [{ n: 'swing', v: 0.9, r: 0.65 }, { n: 'whoosh', v: 0.7, r: 0.9 }, { n: 'zap', v: 0.4, r: 0.8 }] : w === 'Call' ? [{ n: 'whoosh', v: 0.7, r: 0.6 }, { n: 'riser', v: 0.35, r: 1.4 }, { n: 'rattle', v: 0.3, r: 1.2 }] : w === 'Catch' ? [{ n: 'smack', v: 0.8, r: 0.7 }, { n: 'metal', v: 0.5, r: 0.9 }, { n: 'slug', v: 0.4, r: 1.2 }] : [{ n: 'metal', v: 0.5, r: 0.45 }, { n: 'thud', v: 0.6, r: 0.7 }, { n: 'stress', v: 0.25, r: 0.8 }];
        S('hammer' + w, l, { p: w === 'Lift' || w === 'Catch' ? null : e.p, near: 7, weight: 0.55, wet: 0.25 }, 0.1); return;
      }
      if (e.kind.startsWith('ice')) { // glass and cracking stone, high and dry
        const w = e.kind.slice(3), k = e.k, l: Layer[] = w === 'Shot' ? [{ n: 'whoosh', v: 0.5, r: 1.6 }, { n: 'crack', v: 0.35, r: 1.9 }] : w === 'Freeze' ? [{ n: 'crack', v: 0.3 + k * 0.3, r: 1.7 }, { n: 'stress', v: 0.35 * k, r: 1.8 }, { n: 'crack', v: 0.25, r: 2.2, at: 0.09 }] : w === 'Break' ? [{ n: 'glass', v: 0.5 + k * 0.4, r: 0.85 }, { n: 'crack', v: 0.5 * k, r: 1.3 }, { n: 'thud', v: 0.3 * k, r: 1.2 }] : w === 'Slide' ? [{ n: 'whoosh', v: 0.5, r: 1.1 }, { n: 'crack', v: 0.3, r: 1.6 }] : w === 'Slip' ? [{ n: 'whoosh', v: 0.3, r: 1.9 }] : [{ n: 'boom', v: 0.8, r: 1.1 }, { n: 'crack', v: 0.9, r: 0.8 }, { n: 'glass', v: 0.7, r: 0.6, at: 0.12 }, { n: 'riser', v: 0.4, r: 1.9 }, { n: 'sub', v: 0.7 }];
        S('ice' + w, l, { p: w === 'Burst' || w === 'Slide' ? null : e.p, near: 9, weight: w === 'Burst' ? 0.9 : w === 'Break' ? 0.5 : 0.3, wet: 0.35 }, w === 'Freeze' ? 0.07 : 0.04); return;
      }
      if (e.kind.startsWith('size')) { // the same sound played slower for bigger and faster for smaller
        const w = e.kind.slice(4), k = e.k, l: Layer[] = w === 'Up' ? [{ n: 'riser', v: 0.6, r: 0.75 }, { n: 'stress', v: 0.7, r: 0.6 }, { n: 'boom', v: 0.3 + k * 0.6, r: 0.8 - k * 0.2, at: 0.55 }, { n: 'sub', v: k, at: 0.5 }] : w === 'Down' ? [{ n: 'riser', v: 0.5, r: 1.6 }, { n: 'field', v: 0.5, r: 1.7 }] : w === 'Less' ? [{ n: 'field', v: 0.4, r: 1.9 }, { n: 'zap', v: 0.25, r: 1.7 }] : w === 'More' ? [{ n: 'field', v: 0.45, r: 0.7 }, { n: 'stress', v: 0.4, r: 0.8 }] : w === 'Step' ? [{ n: 'boom', v: 0.35 + k * 0.3, r: 0.7 }, { n: 'slug', v: 0.5 + k * 0.3, r: 0.6 }, { n: 'sub', v: 0.4 }] : [{ n: 'boom', v: 1, r: 0.75 }, { n: 'slug', v: 1, r: 0.6 }, { n: 'rubble', v: 0.9, r: 0.7, at: 0.08 }, { n: 'sub', v: 0.8 }];
        S('size' + w, l, { p: w === 'Less' || w === 'More' ? e.p : null, near: 9, weight: w === 'Quake' ? 0.95 : w === 'Up' ? 0.7 : 0.4, wet: 0.3 }, 0.1); return;
      }
      if (e.kind.startsWith('rush')) { // air torn open, and everything else turned down
        const w = e.kind.slice(4), k = e.k, l: Layer[] = w === 'On' ? [{ n: 'launch', v: 0.7, r: 1.3 }, { n: 'whoosh', v: 0.8, r: 0.8 }, { n: 'boom', v: 0.4, r: 1.3 }] : w === 'Off' ? [{ n: 'whoosh', v: 0.5, r: 0.6 }, { n: 'slow', v: 0.35, r: 1.5 }] : w === 'Hit' ? [{ n: 'thud', v: 0.3 + k * 0.5, r: 1.35 }, { n: 'smack', v: k * 0.5, r: 1.2 }] : w === 'Dart' ? [{ n: 'whoosh', v: 0.8, r: 1.6 }, { n: 'crack', v: 0.35 * k, r: 1.4 }, { n: 'smack', v: 0.6, r: 1, at: 0.04 }] : w === 'Step' ? [{ n: 'thud', v: 0.35 * k, r: 1.5 }] : w === 'Wind' ? [{ n: 'whoosh', v: 1, r: 0.45 }, { n: 'riser', v: 0.5, r: 0.8 }, { n: 'whoosh', v: 0.8, r: 0.55, at: 0.5 }] : w === 'Freeze' ? [{ n: 'slow', v: 0.8, r: 0.7 }, { n: 'boom', v: 0.6, r: 0.8 }, { n: 'riser', v: 0.5, r: 0.6 }] : [{ n: 'crack', v: 0.9, r: 0.8 }, { n: 'boom', v: 1, r: 1 }, { n: 'slug', v: 0.8, r: 0.9 }];
        S('rush' + w, l, { p: w === 'Hit' || w === 'Dart' || w === 'Wind' ? e.p : null, near: w === 'Wind' ? 20 : 7, weight: w === 'Thaw' || w === 'Freeze' ? 0.85 : w === 'Hit' || w === 'Step' ? 0.2 : 0.5, wet: 0.25 }, w === 'Hit' ? 0.045 : 0.07); return;
      }
      if (e.kind.startsWith('line')) { // a cable under load: a snap, a hum, and the whoosh of what comes along
        const w = e.kind.slice(4), k = e.k, l: Layer[] = w === 'Shot' ? [{ n: 'zap', v: 0.35 * k, r: 1.9 }, { n: 'whoosh', v: 0.45 * k, r: 1.7 }] : w === 'Hook' ? [{ n: 'smack', v: 0.5, r: 1.3 }, { n: 'metal', v: 0.3, r: 1.7 }] : w === 'Off' ? [{ n: 'whoosh', v: 0.35 + k * 0.4, r: 1.1 }, { n: 'zap', v: 0.2, r: 1.5 }] : w === 'Zip' ? [{ n: 'whoosh', v: 0.9, r: 1.25 }, { n: 'riser', v: 0.3, r: 1.8 }, { n: 'zap', v: 0.3, r: 1.3 }] : w === 'Yank' ? [{ n: 'stress', v: 0.4, r: 1.3 }, { n: 'swing', v: 0.6 + k * 0.3, r: 0.9 }, { n: 'smack', v: 0.5, r: 0.9 }] : w === 'Knot' ? [{ n: 'riser', v: 0.6, r: 1 }, { n: 'stress', v: 0.7, r: 0.8 }, { n: 'whoosh', v: 0.8, r: 0.7, at: 0.1 }] : [{ n: 'boom', v: 1, r: 0.9 }, { n: 'slug', v: 0.9, r: 0.7 }, { n: 'rubble', v: 0.8, r: 0.8, at: 0.06 }, { n: 'sub', v: 0.6 }];
        S('line' + w, l, { p: w === 'Off' || w === 'Zip' ? null : e.p, near: w === 'Slam' ? 20 : 8, weight: w === 'Slam' ? 0.9 : w === 'Knot' || w === 'Yank' ? 0.55 : 0.3, wet: 0.25 }, 0.05); return;
      }
      if (e.kind.startsWith('giant')) { // rock on rock, and a voice from under the street
        const w = e.kind.slice(5), k = e.k, at = { p: e.p, near: 22, wet: 0.45 };
        if (w === 'Step') { S('giantStep', [{ n: 'slug', v: 0.5 + k * 0.35, r: 0.62 }, { n: 'sub', v: 0.5 * k, r: 0.9 }, { n: 'rubble', v: 0.3, r: 0.8, at: 0.05 }], { ...at, weight: 0.5 }, 0.12); return; }
        if (w === 'Land') { this.clear(0.4 * this.close(e.p, 22), S('giantLand', [{ n: 'boom', v: 0.6 + k * 0.4, r: 0.7 }, { n: 'slug', v: 0.9, r: 0.6 }, { n: 'crack', v: 0.4, r: 0.6 }, { n: 'rubble', v: 0.7, r: 0.75, at: 0.08 }, { n: 'sub', v: 0.7 }], { ...at, weight: 0.9 }, 0.1)); return; }
        const l: Layer[] = w === 'Roar' ? [{ n: 'roar', v: 1, r: 0.46 }, { n: 'roar', v: 0.6, r: 0.62, at: 0.05 }, { n: 'rubble', v: 0.4, r: 0.6 }, { n: 'sub', v: 0.5 }] : w === 'Hurt' ? [{ n: 'roar', v: 0.7, r: 0.6 }, { n: 'rubble', v: 0.6, r: 0.8 }] : w === 'Rise' ? [{ n: 'rubble', v: 1, r: 0.5 }, { n: 'thunder', v: 0.9, r: 0.7 }, { n: 'rubble', v: 0.8, r: 0.65, at: 1.1 }, { n: 'sub', v: 0.7, at: 0.3 }] : w === 'Break' ? [{ n: 'crack', v: 0.9, r: 0.7 }, { n: 'boom', v: 0.6, r: 1 }, { n: 'rubble', v: 0.9, r: 0.8, at: 0.05 }] : w === 'Die' ? [{ n: 'roar', v: 0.9, r: 0.4 }, { n: 'boom', v: 1, r: 0.6, at: 0.2 }, { n: 'rubble', v: 1, r: 0.6, at: 0.3 }, { n: 'rubble', v: 0.8, r: 0.8, at: 1 }, { n: 'thunder', v: 0.7, r: 0.7, at: 0.3 }] : [{ n: 'swing', v: 1, r: 0.4 }, { n: 'whoosh', v: 0.8, r: 0.5 }];
        S('giant' + w, l, { ...at, near: 28, weight: w === 'Throw' || w === 'Leap' ? 0.5 : 0.95 }, 0.2); return;
      }
      if (e.kind === 'pulse') { S('pulse', [{ n: 'zap', v: 0.5, r: 1.35 }, { n: 'slug', v: 0.45, r: 1.5 }, { n: 'arcane', v: 0.25, r: 1.7 }], { p: e.p, near: 4, weight: 0.45, wet: 0.25 }, 0.05); return; }
      if (e.kind === 'pulseHit') { S('pulseHit', [{ n: 'crack', v: 0.55, r: 1.3 }, { n: 'arcaneHit', v: 0.4, r: 1.3 }, { n: 'thud', v: 0.5, r: 1.1 }], { p: e.p, near: 7, weight: 0.45, wet: 0.25 }, 0.04); return; }
      if (e.kind === 'salvo') { S('salvo', [0, 0.055, 0.11, 0.165, 0.22, 0.3].map((at, i) => ({ n: 'rocket', v: 0.5 - i * 0.04, r: 1.45 + (i % 3) * 0.14, at })), { p: e.p, near: 6, weight: 0.7, wet: 0.35 }); return; }
      if (e.kind === 'sonic') { S('sonicPulse', [{ n: 'field', v: 0.6, r: 1.4 }, { n: 'boom', v: 0.4 + e.k * 0.4, r: 1.4 }, { n: 'metal', v: 0.3, r: 0.6 }], { p: e.p, near: 7, weight: 0.55, wet: 0.35 }); return; }
      const q = POWER[e.kind]; if (q) S(e.kind, [{ n: q[0], v: q[1], r: q[2] }], { p: e.p, near: q[4], weight: q[3], wet: 0.2 });
    });
    // The armor: a call from the sky, plates that whistle in and click home, and the hum of it all coming to life
    bus.on('suit', (e) => {
      if (e.kind === 'call') { S('suitCall', [{ n: 'servo', v: 0.5, r: 0.8 }, { n: 'field', v: 0.5, r: 1.5 }], { p: null, weight: 0.5, wet: 0.2 }); S('suitSky', [{ n: 'boom', v: 0.8, r: 1.1 }, { n: 'crack', v: 0.5, r: 0.8 }, { n: 'riser', v: 0.4, r: 0.75, at: 0.2 }], { p: e.p, near: 30, weight: 0.7, wet: 0.5 }); this.mix?.dip(0.4, this.now(), 3.4, 1); }
      else if (e.kind === 'lock') { const k = e.k, up = 1 + 0.35 * Math.min(1, this.g.suit.t / 3.5); S('suitLock' + (this.lockN = (this.lockN + 1) % 3), [{ n: 'swing', v: 0.22, r: 1.7 }, { n: 'metal', v: 0.3 + k * 0.28, r: 1.75 * up - k * 0.3 }, { n: 'thud', v: 0.35 + k * 0.3, r: 1.5 }, { n: 'servo', v: 0.22, r: 1.5 * up, at: 0.05 }, ...(k > 0.9 ? [{ n: 'slug', v: 0.35, r: 1.4 }] : [])], { p: e.p, near: 3, weight: 0.45, wet: 0.08 }); }
      else if (e.kind === 'ready') { S('suitOn', [{ n: 'field', v: 0.8, r: 0.8 }, { n: 'boom', v: 0.7, r: 1.2 }, { n: 'slug', v: 0.6, r: 1 }, { n: 'arcane', v: 0.45, r: 0.6, at: 0.05 }, { n: 'metal', v: 0.45, r: 0.8 }], { p: null, weight: 0.8, wet: 0.3 }); }
      else S('suitOff', [{ n: 'servo', v: 0.6, r: 1.3 }, { n: 'metal', v: 0.4, r: 1.5 }, { n: 'launch', v: 0.5, r: 1.5, at: 0.25 }, { n: 'whoosh', v: 0.5, r: 1.2, at: 0.3 }], { p: null, weight: 0.5, wet: 0.2 });
    });
    bus.on('hydrant', (e) => P('whoosh', e.p, 0.7, 0.5)); bus.on('toast', () => this.chime());
  }
  private lockN = 0;
  private now() { return this.ctx?.currentTime ?? 0; }
  /** Messages belong to the page, not the city: no distance, no echo, no ducking. */
  private chime() { this.played.chime = (this.played.chime ?? 0) + 1; const { ctx: c, mix } = this, b = this.bank('chime'); if (!c || !mix || !b || this.now() - (this.last.chime ?? -9) < 0.5) return; this.last.chime = this.now(); const s = c.createBufferSource(), a = c.createGain(); s.buffer = b; a.gain.value = 0.22; s.connect(a).connect(mix.ui); s.start(); }

  /** The soles are under you, but a sound from exactly below has no side. Left and right take turns. */
  private feet(p: Vector3) { this.side = -this.side; const { yaw } = this.g.player, w = 0.22 * this.g.scaling.scale * this.side; return V(p.x + Math.cos(yaw) * w, p.y, p.z - Math.sin(yaw) * w); }
  private ground(p: Vector3): 'hard' | 'grass' | 'soft' {
    if (plateAt(p.x, p.z) || this.place.indoors) return 'hard'; const y = this.g.ground.heightAt(p.x, p.z); if (p.y > y + 1.2) return 'hard'; if (y < SEA + 2.5 || alpineAt(p.x, p.z) > 0.5) return 'soft';
    const s = soil(p.x, p.z, y, 0.95, forest(p.x, p.z, y)); return s.rock > 0.5 ? 'hard' : s.grass + s.litter > s.sand + s.soil + s.snow ? 'grass' : 'soft';
  }
  /** A child's shoes, or three hundred kilos of somebody coming down heel first. */
  private step(p: Vector3, stage: number, speed: number, vol = 0) {
    const on = this.ground(p), wet = on === 'hard' && !this.place.indoors ? this.g.render.sky.wet : 0;
    if (stage <= 0.6) { const l: Layer[] = [{ n: on === 'hard' ? 'step' : on === 'grass' ? 'stepG' : 'stepS', v: (vol || 0.16 + Math.min(0.2, speed * 0.03)) * 1.6, r: 1.02 }]; if (wet > 0.6) l.push({ n: 'splash', v: 0.05, r: 2.4 }); this.shot('step', l, { p: this.feet(p), near: 2.2, weight: 0.12, wet: 0.08 }, 0.05); return; }
    const k = clamp(stage / 2, 0, 1), run = clamp(speed / 16, 0, 1), l: Layer[] = [{ n: 'stomp', v: 0.24 + k * 0.24 + run * 0.2, r: 1.35 - k * 0.48 }, { n: on === 'hard' ? 'crack' : on === 'grass' ? 'stepG' : 'stepS', v: (on === 'hard' ? 0.1 : 0.3) + run * 0.12, r: 0.75 }];
    if (k > 0.7) l.push({ n: 'slug', v: 0.12 + run * 0.22, r: 0.95 }); if (wet > 0.6) l.push({ n: 'splash', v: 0.12, r: 1.7 }); this.shot('stomp', l, { p: this.feet(p), near: 4, weight: 0.3 + k * 0.15, wet: 0.16 }, 0.08); this.g.haptics.pulse('both', 0.05 + k * 0.17, 30);
    if (k > 0.7 && Math.random() < 0.4) for (const c of this.g.traffic.cars) if (!c.prop.gone && c.prop.pos.distanceToSquared(p) < 49) { this.shot('shudder', [{ n: 'rattle', v: 0.14, r: 1.1, at: 0.05 }], { p: c.prop.pos, near: 3, weight: 0.12 }, 0.7); break; } // parked cars feel him pass
  }

  private swung = [0, 0]; private beatT = 0; private breathT = 0; private out = false; private braced = false;
  /** What the hero's own body does: fists through air, a heart that follows rage and wounds, breath after effort. */
  private body(raw: number) {
    const { player: p, scaling: s, transform: t } = this.g, big = s.power > 0.6;
    for (let i = 0; i < 2; i++) { this.swung[i] -= raw; const h = p.hands[i], v = h.relVel.length() / s.rigScale; if (v > (big ? 3 : 4) && this.swung[i] <= 0) { this.swung[i] = 0.38; const k = clamp((v - 3) / 5, 0, 1); this.shot('swing', [{ n: 'swing', v: (big ? 0.3 : 0.1) + k * (big ? 0.45 : 0.12), r: big ? 1.05 - s.power * 0.15 : 1.7 }], { p: h.world, near: 2.5, weight: 0.3, wet: 0.08 }, 0.12); } }
    const hurt = p.health < 40 && p.downed <= 0 ? 1 - p.health / 40 : 0, rage = big ? t.rage : 0, alarm = Math.max(hurt, smooth(0.3, 1, rage));
    if (alarm > 0.02 && !t.busy) { if ((this.beatT -= raw) <= 0) { this.beatT = lerp(1.05, 0.48, alarm); this.shot('pulse', [{ n: 'heart', v: 0.2 + alarm * 0.4, r: 0.95 + alarm * 0.3 }, { n: 'thud', v: 0.05 + alarm * 0.1, r: 1.5 }], { p: null, weight: 0.4, wet: 0 }); } } else this.beatT = 0;
    const work = big ? clamp(Math.max(rage, this.g.jump.charge, p.vel.length() / 34, 0.2), 0, 1) : 0; if (work > 0 && !t.busy) { if ((this.breathT -= raw) <= 0) { this.out = !this.out; this.breathT = lerp(2.6, 0.95, work); this.shot('breath', [{ n: 'breath', v: 0.07 + work * 0.2, r: (this.out ? 0.8 : 1) * (1.12 - s.power * 0.12) }], { p: null, weight: 0.3, wet: 0.04 }); } }
    // Coming down from high up, the wind drops away just before the ground arrives
    const v = -p.vel.y; if (big && !p.grounded && v > 26) { const gap = p.pos.y - this.g.ground.heightAt(p.pos.x, p.pos.z), eta = gap / v; if (eta < 0.32 && gap > 0 && !this.braced) { this.braced = true; this.mix?.dip(0.92, this.now(), eta + 0.05, 0.9); } } else if (p.grounded) this.braced = false;
  }
  private f = V(); private u = V();
  update(raw: number) {
    const { ctx: c, mix, loops } = this; if (!c || !mix || !loops) return; mix.sweep(); mix.beat(); this.score.update(raw); const { player: p, slowmo } = this.g;
    this.tape = lerp(0.45, 1, slowmo.base); this.deaf = Math.max(0, this.deaf - raw * 0.7); mix.muffle(Math.max(260, lerp(900, 20000, slowmo.base ** 1.5) * (1 - 0.94 * smooth(0, 0.8, this.deaf) * smooth(1.05, 0.75, this.deaf)))); // the clap itself is heard whole, then the ears ring
    const l = c.listener as any; this.f.copy(p.gaze); this.u.set(0, 1, 0).applyQuaternion(p.headQuat);
    if (l.positionX) { l.positionX.value = p.eye.x; l.positionY.value = p.eye.y; l.positionZ.value = p.eye.z; l.forwardX.value = this.f.x; l.forwardY.value = this.f.y; l.forwardZ.value = this.f.z; l.upX.value = this.u.x; l.upY.value = this.u.y; l.upZ.value = this.u.z; } else { l.setPosition?.(p.eye.x, p.eye.y, p.eye.z); l.setOrientation?.(this.f.x, this.f.y, this.f.z, this.u.x, this.u.y, this.u.z); }
    this.place.update(raw, loops, mix, this.tape); this.body(raw);
  }
}
