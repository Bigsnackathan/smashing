import type { Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V, clamp, damp, smooth } from '../core/util';
import { SEA, alpineAt, desertAt, forest, plateAt, surface, type CityKind } from '../world/Atlas';
import { G } from '../physics/PhysicsSystem';
import type { Mixer } from './Mixer';
import type { Room } from './Synth';

interface Loop { src: AudioBufferSourceNode | null; gain: GainNode; pan: PannerNode | null; v: number; idle: number }
/** Endless sounds. One that cannot be heard is stopped, not played silently, so ten of them cost no more than the two you hear. */
export class Loops {
  private all = new Map<string, Loop>();
  constructor(private c: BaseAudioContext, private to: AudioNode, private bank: (n: string) => AudioBuffer | undefined) {}
  /** How many are really running. */
  get running() { let n = 0; for (const l of this.all.values()) if (l.src) n++; return n; }
  level(id: string) { return this.all.get(id)?.v ?? 0; }
  /** A better recording has arrived: whoever plays this name starts again with it. */
  fresh(n: string) { for (const [id, l] of this.all) if (id.split('#')[0] === n && l.src) { l.src.stop(); l.src.disconnect(); l.src = null; } }
  /** id is a sound, with an optional #number when the same one plays in several places. */
  set(id: string, want: number, raw: number, rate = 1, at?: Vector3, near = 5, speed = 5) {
    let l = this.all.get(id); if (!l) {
      if (want < 0.004) return; const gain = this.c.createGain(); gain.gain.value = 0; let pan: PannerNode | null = null;
      if (at) { pan = this.c.createPanner(); pan.panningModel = 'equalpower'; pan.distanceModel = 'inverse'; pan.refDistance = near; pan.rolloffFactor = 1.1; gain.connect(pan).connect(this.to); } else gain.connect(this.to); this.all.set(id, (l = { src: null, gain, pan, v: 0, idle: 0 }));
    }
    const t = this.c.currentTime; l.v += (want - l.v) * damp(speed, raw); if (want < 0.004 && l.v < 0.004) { l.v = 0; if (l.src && (l.idle += raw) > 0.4) { l.src.stop(); l.src.disconnect(); l.src = null; } if (!l.src) return; } else l.idle = 0;
    if (!l.src && want >= 0.004) { const b = this.bank(id.split('#')[0]); if (!b) return; const s = (l.src = this.c.createBufferSource()); s.buffer = b; s.loop = true; s.playbackRate.value = rate; s.connect(l.gain); s.start(t, Math.random() * b.duration); }
    if (!l.src) return; if (Math.abs(l.gain.gain.value - l.v) > 0.002) l.gain.gain.setTargetAtTime(l.v, t, 0.015); if (Math.abs(l.src.playbackRate.value - rate) > 0.004) l.src.playbackRate.setTargetAtTime(rate, t, 0.03);
    if (l.pan && at) { l.pan.positionX.value = at.x; l.pan.positionY.value = at.y; l.pan.positionZ.value = at.z; }
  }
}

/** How each kind of place hums, how much its people are heard, and how often a horn or a dog speaks up. */
const TOWN: Record<CityKind, { hum: number; talk: number; horn: number; dog: number }> = { bay: { hum: 0.17, talk: 0.5, horn: 0.6, dog: 0.15 }, metro: { hum: 0.24, talk: 0.6, horn: 1, dog: 0.05 }, suburb: { hum: 0.05, talk: 0.25, horn: 0.1, dog: 1 }, desert: { hum: 0.07, talk: 0.3, horn: 0.2, dog: 0.4 }, industry: { hum: 0.15, talk: 0.2, horn: 0.3, dog: 0.1 }, alpine: { hum: 0.04, talk: 0.25, horn: 0.05, dog: 0.5 }, village: { hum: 0.02, talk: 0.25, horn: 0.05, dog: 0.8 } };

/** What the place itself sounds like, by where, when and in what weather, and how it goes quiet after something terrible. */
export class Ambience {
  private look = 0; private wood = 0; private sea = 0; private dry = 0; private peak = 0; private town: (typeof TOWN)[CityKind] | null = null; private roof = false; private folk = 0; private folkAt = V(); private wait = 4; private hush = 0; private cues: { t: number; f: () => void }[] = [];
  private up = V(0, 1, 0);
  /** Which kind of walls the listener stands between. */
  room: Room = 'street'; indoors = false;
  constructor(private g: Game, private say: (n: string, p: Vector3 | null, v: number, r?: number, gap?: number) => void) {
    g.bus.on('collapse', (e) => this.reel(e.p, clamp(e.size / 40, 0.3, 1))); g.bus.on('explosion', (e) => this.reel(e.p, clamp(e.r / 12, 0.2, 0.8))); g.bus.on('clap', (e) => { if (e.k > 0.6) this.reel(e.p, e.k * 0.7); });
    g.bus.on('shock', (e) => { if (e.power > 5 && e.kind !== 'clap') this.reel(e.p, clamp(e.power / 16, 0.2, 0.7)); });
  }
  /** Runs f a little later, unless too much is waiting already. */
  after(t: number, f: () => void) { if (this.cues.length < 10) this.cues.push({ t, f }); }
  /** Traffic stops, people scream, dogs and gulls answer. k is how bad it was. */
  private reel(p: Vector3, k: number) {
    const first = this.hush < 0.25; this.hush = Math.max(this.hush, k); if (!first) return; const P = this.g.player.pos, d = p.distanceTo(P); if (d > 260) return;
    if (this.folk > 1.5) { const at = this.folkAt.clone(); this.after(0.45 + Math.random() * 0.4, () => this.say('panic', at, clamp(0.2 + this.folk * 0.05, 0, 0.6) * (0.5 + k * 0.5), 1, 9)); }
    const around = (r: number, y: number) => { const a = Math.random() * 6.283; return V(P.x + Math.cos(a) * r, P.y + y, P.z + Math.sin(a) * r); };
    if (!this.town) { if (this.wood > 0.3) for (let i = 0; i < 3; i++) this.after(0.3 + i * 0.35, () => this.say('crow', around(26, 14), 0.35, 1.1, 0.2)); return; }
    if (this.sea > 0.2) for (let i = 0; i < 3; i++) this.after(0.5 + i * 0.4, () => this.say('gull', around(30, 18), 0.22, 1.05, 0.2));
    if (Math.random() < this.town.dog + 0.3) for (let i = 0; i < 2; i++) this.after(1.3 + i * 1.1, () => this.say('dog', around(40, 1), 0.5, 0.95, 0.3)); if (this.town.horn > 0.2) for (let i = 0; i < 2; i++) this.after(0.9 + i * 0.8, () => { const c = this.g.traffic.cars.find((q) => !q.prop.gone && q.prop.pos.distanceToSquared(P) < 6400 && Math.random() < 0.4); if (c) this.say(i ? 'horn' : 'skid', c.prop.pos.clone(), 0.5, 1, 0.3); });
  }
  private sense() {
    const { player: p, combat, phys } = this.g, { x, y, z } = p.pos, h = surface(x, z), high = clamp(1.2 - (y - h) / 90, 0, 1), c = plateAt(x, z); let s = 0; for (let k = 0; k < 6; k++) if (surface(x + Math.cos(k * 1.05) * 60, z + Math.sin(k * 1.05) * 60) < SEA) s++;
    this.town = c ? TOWN[c.kind] : null; this.wood = c ? 0 : clamp(forest(x, z, h) * 1.1, 0, 1) * high; this.sea = Math.min(1, s / 3) * high; this.dry = desertAt(x, z); this.peak = alpineAt(x, z) * (c ? 0.4 : 1);
    this.roof = !!phys.ray(p.eye, this.up, 9, G.STATIC); this.indoors = this.roof && !!c; this.room = this.indoors ? 'inside' : c && (c.kind === 'metro' || c.kind === 'bay' || c.kind === 'industry') && y - h < 60 ? 'street' : (this.peak > 0.35 || (this.dry > 0.5 && h > 20)) && !c ? 'canyon' : 'open';
    this.folk = 0; this.folkAt.set(0, 0, 0); for (const n of combat.npcs) if (!n.hostile && !n.ko && n.pos.distanceToSquared(p.pos) < 1600) { this.folk++; this.folkAt.add(n.pos); } if (this.folk) this.folkAt.divideScalar(this.folk).y += 1.5;
  }
  /** A single voice of the place, every few seconds. */
  private speak(night: number, wet: number) {
    const P = this.g.player.pos, a = Math.random() * 6.283, r = 25 + Math.random() * 45, at = V(P.x + Math.cos(a) * r, P.y + 3, P.z + Math.sin(a) * r), t = this.town, R = Math.random(); this.wait = 5 + Math.random() * 9; if (this.hush > 0.4) return;
    if (this.sea > 0.2 && night < 0.6 && R < 0.55) { this.say('gull', at.setY(P.y + 16), 0.16); if (R < 0.25) this.after(0.9, () => this.say('gull', at, 0.12, 1.1)); return; }
    if (t) { if (R < t.horn * 0.45 * (1 - night * 0.5)) this.say('horn', at, 0.2); else if (R > 1 - t.dog * 0.35) this.say('dog', at, 0.24); return; }
    if (night > 0.6) { if (this.wood > 0.25 && R < 0.5) this.say('owl', at.setY(P.y + 9), 0.3); else if ((this.peak > 0.3 || this.dry > 0.5) && R > 0.72) this.say('wolf', at, 0.16, 1, 30); } else if (wet < 0.6 && R < 0.35 && (this.wood > 0.2 || this.peak > 0.2)) this.say('crow', at.setY(P.y + 12), 0.2);
  }
  update(raw: number, loops: Loops, mix: Mixer, tape: number) {
    if ((this.look -= raw) < 0) { this.look = 0.5; this.sense(); mix.space(this.room); }
    for (let i = this.cues.length - 1; i >= 0; i--) if ((this.cues[i].t -= raw) <= 0) this.cues.splice(i, 1)[0].f();
    const { player: p, render, structural, transform, jump, traffic, response, military, powers } = this.g, W = render.sky, wet = W.wet, night = W.night, day = 1 - night, t = this.town, muffled = this.indoors ? 0.45 : 1;
    this.hush = Math.max(0, this.hush - raw * 0.07); const calm = 1 - 0.85 * smooth(0.05, 0.6, this.hush), sky = clamp(1.1 - (p.pos.y - 20) / 160, 0, 1); if ((this.wait -= raw) < 0) this.speak(night, wet);
    loops.set('city', (t ? t.hum * sky * (0.55 + 0.45 * day) * calm : 0) * muffled, raw, tape, undefined, 0, 2); loops.set('murmur', t && this.folk > 2 ? clamp(this.folk / 14, 0, 1) * t.talk * 0.22 * calm * (1 - wet * 0.7) : 0, raw, tape, this.folkAt, 9, 2);
    loops.set('forest', this.wood * 0.3 * (0.25 + 0.75 * day) * (1 - wet * 0.6) * calm, raw, tape, undefined, 0, 2); loops.set('waves', this.sea * 0.24 * (1 + wet * 0.5), raw, tape, undefined, 0, 2); loops.set('desert', Math.max(this.dry * 0.2, this.peak * 0.26, clamp((p.pos.y - 60) / 200, 0, 1) * 0.2) * (1 + wet) * muffled, raw, (this.peak > this.dry ? 1.15 : 0.85) * tape, undefined, 0, 2);
    loops.set('rain', smooth(0.55, 1, wet) * 0.34 * muffled, raw, tape, undefined, 0, 2); loops.set('crickets', smooth(0.6, 0.95, night) * (1 - wet) * (t ? 0.02 + t.dog * 0.03 : 0.07 + this.wood * 0.1) * calm * (1 - this.peak * 0.7), raw, tape, undefined, 0, 2);
    // Speed is heard, not shown: a low push from walking pace up, then a tearing hiss for flight and long falls
    const v = p.vel.length(); loops.set('wind', smooth(9, 60, v) * 0.55, raw, (0.65 + v * 0.007) * tape); loops.set('rush', smooth(26, 120, v) * 0.75, raw, (0.75 + v * 0.0045) * tape);
    loops.set('rumble', clamp(Math.min(3, structural.blocks.length) * 0.22 + jump.charge * 0.3 + (transform.busy ? 0.4 : 0), 0, 0.75), raw, (0.8 + jump.charge * 0.7) * tape);
    // Things with an engine. The nearest three cars; picked without sorting or copying the list
    this.near.fill(null); let service: (typeof traffic.cars)[number] | null = null, sd = 1e9; for (const c of traffic.cars) { const d = c.prop.pos.distanceToSquared(p.eye); if (c.service && c.parked <= 6 && d < sd) { sd = d; service = c; } if (d > 3600 || c.prop.gone || !c.prop.driven) continue; for (let i = 0; i < 3; i++) { const q = this.near[i]; if (!q || d < q.prop.pos.distanceToSquared(p.eye)) { for (let j = 2; j > i; j--) this.near[j] = this.near[j - 1]; this.near[i] = c; break; } } }
    for (let i = 0; i < 3; i++) { const q = this.near[i]; loops.set(ENG[i], q ? 0.2 : 0, raw, (0.8 + (q?.v ?? 0) * 0.06) * tape, q?.prop.pos ?? p.pos, 5); }
    let heli: Vector3 | null = null, hr = 1, hd = 1e9, tank: Vector3 | null = null, tr = 1, td = 1e9; for (const u of military.units) { if (u.dead) continue; const d = u.body.pos.distanceToSquared(p.eye); if (u.kind === 'heli' || u.kind === 'drone') { if (d < hd) { hd = d; heli = u.body.pos; hr = u.kind === 'drone' ? 2.4 : 1; } } else if (d < td) { td = d; tank = u.body.pos; tr = 0.8 + Math.abs(u.v) * 0.05; } }
    loops.set('rotor', heli ? (hr > 1 ? 0.35 : 0.85) : 0, raw, hr * tape, heli ?? p.pos, hr > 1 ? 4 : 14); loops.set('tank', tank ? 0.6 : 0, raw, tr * tape, tank ?? p.pos, 9);
    const L = powers.loud; loops.set('flame', L.flame * 0.6 + L.jet * 0.6, raw, (1 - L.jet * 0.25) * tape, undefined, 0, 12); loops.set('arc', L.arc * 0.32, raw, tape, undefined, 0, 14); loops.set('hum', L.hum * 0.3, raw, tape, undefined, 0, 9);
    const sr: Vector3 | null = service ? (service as { prop: { pos: Vector3 } }).prop.pos : response.siren; loops.set('siren', sr ? 0.4 : 0, raw, tape, sr ?? p.pos, 11, 2);
  }
  private near: (Game['traffic']['cars'][number] | null)[] = [null, null, null];
}
const ENG = ['engine#0', 'engine#1', 'engine#2'];
