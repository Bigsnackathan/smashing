import { Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V, clamp, damp, lerp, smooth, type Mat } from '../core/util';
import { SEA, forest, plateAt, surface } from '../world/Atlas';
import { loadRecordings } from './Recordings';
import { Score } from './Score';
import { makeImpulse, makeSounds } from './Synth';

const HIT: Record<Mat, string> = { concrete: 'concrete', brick: 'concrete', wood: 'wood', metal: 'metal', glass: 'glass', asphalt: 'concrete', flesh: 'thud', dirt: 'thud' };
interface Loop { src: AudioBufferSourceNode; gain: GainNode; pan?: PannerNode }

/**
 * Positional audio with a simple propagation model: distance loss, air absorption, street reverb and
 * a delay for the speed of sound, so far-off collapses are seen before they are heard.
 */
export class AudioSystem {
  ctx: AudioContext | null = null; private snd: Record<string, AudioBuffer[]> = {}; private real = new Set<string>(); private deaf = 0;
  /** How many real recordings have replaced synthesised sounds. */
  recorded = 0; private master!: GainNode; private lp!: BiquadFilterNode; private verb!: GainNode;
  private voices = 0; private last: Record<string, number> = {}; private rate = 1; private loops: Record<string, Loop> = {};
  readonly played: Record<string, number> = {};
  /** The live soundtrack. */
  readonly score: Score;
  constructor(private g: Game) { this.score = new Score(g, (n) => this.snd[n]?.[0]); this.wire(); }

  /** Browsers only allow sound after a click, so this runs from the start button. */
  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const C = (window as any).AudioContext; if (!C) return;
    const c: AudioContext = (this.ctx = new C({ latencyHint: 'interactive' }));
    for (const [k, b] of Object.entries(makeSounds(c))) this.snd[k] = [b];
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 6; comp.attack.value = 0.002; comp.release.value = 0.22;
    this.master = c.createGain(); this.master.gain.value = 0.85; this.lp = c.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 20000;
    const conv = c.createConvolver(); conv.buffer = makeImpulse(c); this.verb = c.createGain(); this.verb.gain.value = 0.5;
    this.verb.connect(conv).connect(this.lp); this.lp.connect(comp).connect(this.master).connect(c.destination);
    this.score.connect(c, comp);
    for (const [n, v] of [['rain', 0], ['crickets', 0], ['city', 0.16], ['wind', 0], ['rumble', 0]] as const) this.loops[n] = this.loop(n, v);
    loadRecordings(c, (n, b) => {
      this.recorded++; if (this.real.has(n)) this.snd[n].push(b); else { this.real.add(n); this.snd[n] = [b]; }
      const l = this.loops[n]; if (l) { l.src.stop(); this.loops[n] = this.loop(n, l.gain.gain.value, !!l.pan); }
      if (n === 'forest' || n === 'waves') this.loops[n] = this.loop(n, 0); if (n === 'rotor' || n === 'tank') this.loops[n] = this.loop(n, 0, true);
    });
    this.loops.siren = this.loop('siren', 0, true); for (const n of ['flame', 'arc', 'hum']) this.loops[n] = this.loop(n, 0); for (let i = 0; i < 3; i++) this.loops['engine' + i] = this.loop('engine', 0, true);
  }
  private loop(n: string, v: number, pos = false): Loop {
    const c = this.ctx!, src = c.createBufferSource(), gain = c.createGain(); src.buffer = this.snd[n][0]; src.loop = true; gain.gain.value = v; src.connect(gain);
    let pan: PannerNode | undefined; if (pos) { pan = c.createPanner(); pan.panningModel = 'equalpower'; pan.distanceModel = 'inverse'; pan.refDistance = 5; pan.rolloffFactor = 1.3; gain.connect(pan).connect(this.lp); } else gain.connect(this.lp);
    src.start(); return { src, gain, pan };
  }
  play(name: string, p: Vector3 | null, vol: number, rate = 1, gap = 0.04) {
    this.played[name] = (this.played[name] ?? 0) + 1;
    const c = this.ctx; const set = this.snd[name]; if (!c || !set) return;
    const t = performance.now() / 1000; if (t - (this.last[name] ?? 0) < gap || this.voices > (this.g.perf.tier ? 40 : 22)) return; this.last[name] = t;
    const d = p ? p.distanceTo(this.g.player.eye) : 0; if (vol / (1 + d * 0.06) < 0.02) return;
    const src = c.createBufferSource(), g = c.createGain(); src.buffer = set[Math.floor(Math.random() * set.length)]; src.playbackRate.value = rate * (0.93 + Math.random() * 0.14) * this.rate; g.gain.value = vol; src.connect(g);
    let end: AudioNode = g;
    if (p) {
      if (d > 14) { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = clamp(16000 * Math.exp(-d / 75), 300, 16000); end.connect(f); end = f; }
      const pan = c.createPanner(); pan.panningModel = d < 25 && this.g.perf.tier ? 'HRTF' : 'equalpower'; pan.distanceModel = 'inverse'; pan.refDistance = 7; pan.rolloffFactor = 0.85; pan.positionX.value = p.x; pan.positionY.value = p.y; pan.positionZ.value = p.z; end.connect(pan); end = pan;
    }
    end.connect(this.lp); const send = c.createGain(); send.gain.value = clamp(0.12 + d * 0.008, 0, 0.6); end.connect(send).connect(this.verb);
    this.voices++; src.onended = () => { this.voices--; end.disconnect(); send.disconnect(); }; src.start(c.currentTime + clamp(d / 343, 0, 1.2));
  }

  private wire() {
    const { bus } = this.g, P = this.play.bind(this), sc = this.g.scaling;
    const e2 = (e: number) => clamp(Math.log10(Math.max(10, e)) / 5.6, 0.12, 1);
    bus.on('impact', (e) => { const v = e2(e.energy); P(HIT[e.material], e.p, v, lerp(1.35, 0.72, v)); if (e.energy > 30000) { P('boom', e.p, v * 0.6, 1.25); if (e.byPlayer) P('sub', e.p, v * 0.9, 1.15 - v * 0.3, 0.09); } else P('thud', e.p, v * 0.8, 1.2); });
    bus.on('debrisHit', (e) => { const v = e2(e.energy); P(HIT[e.material], e.p, v * 0.62, lerp(1.7, 0.8, v), 0.07); });
    bus.on('glass', (e) => P('glass', e.p, clamp(0.3 + e.size * 0.12, 0, 0.8), 1.1 - e.size * 0.05, 0.05));
    bus.on('failing', (e) => { P('groan', e.p, 1, clamp(1.5 - e.size * 0.02, 0.6, 1.3), 0.3); this.g.haptics.pulse('both', 0.3, 200); });
    bus.on('collapse', (e) => { P('sub', e.p, 1.4, 0.75, 0.3); P('collapse', e.p, 1.3, clamp(1.35 - e.size * 0.012, 0.7, 1.4), 0.3); const d = e.p.distanceTo(this.g.player.pos); if (d < 90) this.g.haptics.pulse('both', clamp(1 - d / 90, 0.1, 0.9), 700); });
    bus.on('blockHit', (e) => { P('boom', e.p, 1.2, clamp(1.2 - e.size * 0.015, 0.6, 1.1), 0.12); P('concrete', e.p, 1, 0.65, 0.12); const d = e.p.distanceTo(this.g.player.pos); if (d < 70) { this.g.haptics.pulse('both', clamp(1.1 - d / 70, 0.1, 1), 180); this.g.player.shake = Math.min(2, this.g.player.shake + clamp(1.6 - d / 45, 0, 1.4)); } });
    bus.on('explosion', (e) => { P('explosion', e.p, 1.3, clamp(1.35 - e.r * 0.05, 0.75, 1.2)); this.g.haptics.pulse('both', clamp(1.2 - e.p.distanceTo(this.g.player.pos) / 40, 0, 1), 300); });
    bus.on('vehicleHit', (e) => { const v = e2(e.energy); P(e.energy > 20000 ? 'crash' : 'metal', e.p, v, lerp(1.25, 0.8, v), 0.06); });
    bus.on('footstep', (e) => { if (e.stage > 0.6) { const k = clamp(e.stage / 2, 0, 1); P('stomp', e.p, 0.22 + k * 0.5, 1.5 - k * 0.65); this.g.haptics.pulse('both', 0.05 + k * 0.17, 30); } else P('step', e.p, 0.16 + Math.min(0.2, e.speed * 0.03), 1.05); });
    bus.on('jump', (e) => (e.power > 0 ? P('launch', e.p, 0.6 + e.power * 0.3, 1.15 - e.power * 0.15) : P('step', e.p, 0.3, 0.8)));
    bus.on('land', (e) => { if (e.stage > 0.5) { P('boom', e.p, clamp(e.speed / 26, 0.25, 1.4), 1.25 - e.stage * 0.2); P('concrete', e.p, clamp(e.speed / 34, 0.1, 1.1), 0.9); } else P('step', e.p, 0.5, 0.7); });
    bus.on('clap', (e) => { // three weights of the same clap, crossfaded by how hard the hands met
      P('palm', e.p, 0.9, 1.1 - e.k * 0.45); if (e.k <= 0) return; const L = clamp((e.k - 0.45) / 0.4, 0, 1), M = clamp(1 - Math.abs(e.k - 0.5) / 0.4, 0, 1), S = clamp(1.2 - e.k * 1.6, 0, 1);
      if (S) P('clapS', e.p, S, 1); if (M) P('clapM', e.p, 1.1 * M, 1.05 - e.k * 0.1); if (L) { P('clapL', e.p, 1.7 * L, 1.12 - e.k * 0.2); this.deaf = L; } });
    bus.on('splash', (e) => P('splash', e.p, clamp(0.4 + e.size * 0.08, 0, 1.3), clamp(1.3 - e.size * 0.05, 0.6, 1.2), 0.12)); bus.on('shell', (e) => P('cannon', e.p, 1.3, 1)); bus.on('rocket', (e) => P('rocket', e.p, 1, 1)); bus.on('ko', () => { if (sc.power > 1.5 && Math.random() < 0.25) P('roar', null, 0.6, 0.9, 6); });
    bus.on('grab', (e) => P(e.mass > 400 ? 'metal' : 'step', this.g.player.hands[e.hand].world, 0.4, e.mass > 400 ? 0.7 : 0.8));
    bus.on('throwObj', (e) => { P('whoosh', e.p, clamp(0.3 + e.speed * 0.02, 0, 1), clamp(1.4 - e.mass / 3000, 0.5, 1.4)); if (e.mass > 600) P('grunt', null, 0.5, 0.75); });
    bus.on('punchHit', (e) => { if (sc.power < 0.5) P('thud', e.p, 0.5, 1.4); });
    bus.on('transformStart', (e) => { P('heart', null, 1, 0.9); if (e.to === 0) P('slow', null, 0.7, 0.8); });
    bus.on('transformPulse', (e) => { P('heart', null, 1, 0.85 + e.index * 0.05); if (this.g.transform.seq?.to) { P('stomp', null, 0.35 + e.strength * 0.35, 0.8); P('boom', null, e.strength * 0.4, 0.85); if (e.index === 1) P('grunt', null, 0.8, 0.8); if (e.index === this.g.transform.seq.beats.length - 1) P('roar', null, 1.1, e.strength > 1.5 ? 0.78 : 1.05); } });
    bus.on('tear', (e) => P('rip', null, 0.35 + e.strength * 0.4, 1.1 - e.strength * 0.15));
    bus.on('slowmo', (e) => P('slow', null, 0.7, e.on ? 0.9 : 1.6)); bus.on('speed', (e) => { if (e.on) P('launch', null, 0.5, 1.4); });
    bus.on('enemyHit', (e) => { P('thud', e.p, clamp(0.35 + e.energy * 0.04, 0, 1.1), 1.2 - Math.min(0.4, e.energy * 0.015)); P('grunt', e.p, 0.55, e.kind === 'brute' ? 0.7 : 1.05, 0.15); });
    bus.on('enemyShout', (e) => P('shout', e.p, 0.8, e.pitch, 0.2)); bus.on('enemyShot', (e) => P('zap', e.p, 0.7)); bus.on('scream', (e) => P('scream', e.p, 0.5, 0.85 + Math.random() * 0.4, 0.35));
    bus.on('playerHurt', (e) => { if (e.amount > 0.5) P('grunt', null, 0.7, 1.2); this.g.haptics.pulse('both', clamp(0.25 + e.amount * 0.03, 0, 1), 110); });
    bus.on('power', (e) => { const S: Record<string, [string, number, number]> = { fireball: ['fireball', 0.9, 1], fwoosh: ['fwoosh', 1.1, 1], bolt: ['bolt', 0.9, 1], thunder: ['thunder', 1.5, 1], takeoff: ['launch', 0.9, 1.1], boom: ['explosion', 1, 1.5], float: ['field', 0.5, 1.3], arcane: ['arcane', 0.45, 1], arcaneHit: ['arcaneHit', 0.6, 1], field: ['field', 1, 0.9], block: ['field', 0.8, 1.6], grip: ['field', 0.6, 0.7], blink: ['blink', 0.6, 1], well: ['field', 1.3, 0.5], alarm: ['alarm', 0.5, 1], servo: ['servo', 0.7, 1], parry: ['metal', 1, 1.5], jetpack: ['fwoosh', 0.5, 1.5] }, k = S[e.kind]; if (k) P(k[0], e.p, k[1], k[2]); }); bus.on('hydrant', (e) => P('whoosh', e.p, 0.9, 0.5)); bus.on('toast', () => P('chime', null, 0.35, 1, 0.5));
  }

  private near: [number, number] = [0, 0]; private listen = 0;
  /** How much forest and how much shore can be heard from here. */
  private ears(raw: number) {
    if ((this.listen -= raw) > 0) return this.near; this.listen = 0.5; const { x, y, z } = this.g.player.pos, up = clamp(1.2 - (y - surface(x, z)) / 90, 0, 1); let sea = 0; for (let k = 0; k < 6; k++) if (surface(x + Math.cos(k * 1.05) * 60, z + Math.sin(k * 1.05) * 60) < SEA) sea++;
    this.near = [plateAt(x, z) ? 0 : clamp(0.25 + forest(x, z, surface(x, z)), 0, 1) * up, Math.min(1, sea / 3) * up]; return this.near;
  }
  private f = V(); private u = V();
  update(raw: number) {
    const c = this.ctx; if (!c) return; this.score.update(c, raw);
    const { player: p, slowmo, traffic, structural } = this.g; this.rate = lerp(0.45, 1, slowmo.world); this.deaf = Math.max(0, this.deaf - raw * 0.7); this.lp.frequency.value = lerp(900, 20000, slowmo.world ** 1.5) * (1 - 0.93 * smooth(0, 0.8, this.deaf)); // your ears ring after a full clap
    const l = c.listener as any; this.f.copy(p.gaze); this.u.set(0, 1, 0).applyQuaternion(p.headQuat);
    if (l.positionX) { l.positionX.value = p.eye.x; l.positionY.value = p.eye.y; l.positionZ.value = p.eye.z; l.forwardX.value = this.f.x; l.forwardY.value = this.f.y; l.forwardZ.value = this.f.z; l.upX.value = this.u.x; l.upY.value = this.u.y; l.upZ.value = this.u.z; } else { l.setPosition?.(p.eye.x, p.eye.y, p.eye.z); l.setOrientation?.(this.f.x, this.f.y, this.f.z, 0, 1, 0); }
    const to = (n: string, v: number, r = 1) => { const q = this.loops[n]; if (!q) return; q.gain.gain.value += (v - q.gain.gain.value) * damp(6, raw); q.src.playbackRate.value = r * this.rate; };
    const v = p.vel.length(); to('wind', clamp((v - 6) / 38, 0, 1) * 0.85, 0.7 + v * 0.012); const inCity = plateAt(p.pos.x, p.pos.z) ? clamp(1.1 - (p.pos.y - 20) / 160, 0, 1) : 0, wood = this.ears(raw); to('city', this.real.has('city') ? 0.3 * inCity : 0.16); to('forest', wood[0] * 0.5); const W = this.g.render.sky; to('rain', clamp((W.wet - 0.55) * 2.2, 0, 1) * 0.5); to('crickets', clamp((W.night - 0.6) * 2.5, 0, 1) * (1 - W.wet) * (0.05 + wood[0] * 0.2)); to('waves', wood[1] * 0.4); to('rumble', clamp(structural.blocks.length * 0.4 + this.g.jump.charge * 0.35 + (this.g.transform.busy ? 0.5 : 0), 0, 0.9), 0.8 + this.g.jump.charge * 0.5);
    const at = (n: string, q: Vector3) => { const k = this.loops[n]?.pan; if (k) { k.positionX.value = q.x; k.positionY.value = q.y; k.positionZ.value = q.z; } };
    const near = [...traffic.cars].sort((a, b) => a.prop.pos.distanceToSquared(p.eye) - b.prop.pos.distanceToSquared(p.eye));
    for (let i = 0; i < 3; i++) { const q = near[i]; if (q) { at('engine' + i, q.prop.pos); to('engine' + i, 0.3, 0.8 + q.v * 0.06); } else to('engine' + i, 0); }
    for (const [k, n, v] of [['heli', 'rotor', 0.9], ['tank', 'tank', 0.7]] as const) { const u = this.g.military.units.filter((x) => !x.dead && (x.kind === k || (k === 'heli' && x.kind === 'drone') || (k === 'tank' && x.kind === 'walker'))).sort((a, b) => a.body.pos.distanceToSquared(p.eye) - b.body.pos.distanceToSquared(p.eye))[0]; if (u) { at(n, u.body.pos); to(n, v, k === 'tank' ? 0.85 + Math.abs(u.v) * 0.05 : u.kind === 'drone' ? 2.6 : 1); } else to(n, 0); }
    { const L = this.g.powers.loud; to('flame', L.flame * 0.7 + L.jet * 0.8, 1 - L.jet * 0.25); to('arc', L.arc * 0.45); to('hum', L.hum * 0.4); }
    const rp = this.g.response; const s = near.find((q) => q.service); if (s) { at('siren', s.prop.pos); to('siren', s.parked > 6 ? 0 : 0.5); } else if (rp.siren) { at('siren', rp.siren); to('siren', 0.45); } else to('siren', 0);
  }
}
