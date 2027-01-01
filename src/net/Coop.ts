import { AdditiveBlending, CylinderGeometry, Mesh, MeshBasicMaterial, Quaternion, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V } from '../core/util';
import { Folk } from './Folk';
import { Friend, portray } from './Friend';
import { Link, PROTOCOL } from './Link';
import { Ruins, type Ruin } from './Ruins';
import { Things } from './Things';

/** What can be seen of a power or a blow, and is shown again on the other side exactly as it was asked for here. */
const SHOWN = { glow: ['bolt', 'burst', 'mote', 'flame'], fx: ['dust', 'roll', 'haze', 'chips', 'leaves', 'glass', 'ring', 'explosion', 'splash'], ice: ['add'], fire: ['light'] } as const;
const LOUD = new Set(['impact', 'glass', 'snap', 'explosion', 'shock', 'vehicleHit', 'debrisHit', 'footstep', 'jump', 'land', 'punchHit', 'enemyHit', 'enemyShout', 'enemyShot', 'scream', 'splash', 'clap', 'shell', 'rocket', 'blow', 'power', 'suit', 'splat', 'hydrant', 'siren', 'finisher']);
const r2 = (v: number) => Math.round(v * 100) / 100, r4 = (v: number) => Math.round(v * 10000) / 10000;
const pack = (v: any): unknown => typeof v === 'number' ? r2(v) || (v ? r4(v) : 0) : v instanceof Vector3 ? { v: [r2(v.x), r2(v.y), r2(v.z)] } : v instanceof Quaternion ? { q: [r4(v.x), r4(v.y), r4(v.z), r4(v.w)] } : v && typeof v === 'object' ? ('isColor' in v ? v.getHex() : null) : v ?? null;
const unpack = (v: any) => v && typeof v === 'object' ? (v.v ? V(v.v[0], v.v[1], v.v[2]) : v.q ? new Quaternion(v.q[0], v.q[1], v.q[2], v.q[3]) : undefined) : v === null ? undefined : v;

/**
 * Two players in one city. Each side goes on running its own game; what it moves, breaks and does is told to the other.
 * Everything has one owner at a time: the side that last touched it. Buildings need none, because damage only ever grows.
 */
export class Coop {
  readonly link = new Link(); readonly friend: Friend; readonly ruins: Ruins; readonly things: Things; readonly folk: Folk;
  /** True while news from the other side is being carried out, so that it is not told back. */ deaf = false;
  /** True while what happens is this side's own doing, and worth showing to the other. */ tee = false;
  /** True while the police and the army speak to both players. */ shout = false;
  met = false; private apart = false; private t = 0; private skyT = 0; private sheet: unknown[][] = []; private sounds: unknown[][] = []; private deep = false; private wired = false; private todo: (() => void)[] = []; private beam: Mesh; onState: () => void = () => {}; private was = 'off'; private sweep = 0; private hitT = 0; private ache = { a: 0, d: V() };

  constructor(private g: Game) {
    const say = (m: object) => this.link.say(m), pour = (b: ArrayBuffer) => this.link.pour(b); this.friend = new Friend(g, (a, d) => { this.ache.a += a; this.ache.d.copy(d); }, (v) => { if (this.on) say({ t: 'knock', v: v.toArray().map(r2) }); }); this.ruins = new Ruins(g, say); this.things = new Things(g, say, pour); this.folk = new Folk(g, say, pour);
    g.city.structures.forEach((s, i) => { (s as unknown as { home?: [string, number] }).home ??= ['c0', i]; });
    this.beam = new Mesh(new CylinderGeometry(0.5, 0.5, 260, 8, 1, true), new MeshBasicMaterial({ transparent: true, opacity: 0.3, blending: AdditiveBlending, depthWrite: false, fog: false })); this.beam.visible = false; this.beam.frustumCulled = false; g.render.scene.add(this.beam);
    this.link.onState = () => this.changed(); this.link.onWord = (m) => { try { this.hear(m); } finally { this.deaf = false; } }; this.link.onStream = (d) => { if (!this.met) return; const k = d.getUint8(0); this.deaf = true; try { if (k === 1) this.friend.hear(d); else if (k === 2) this.things.stream(d); else if (k === 3) this.folk.stream(d); else if (k === 4) this.replay(d); } finally { this.deaf = false; } };
  }
  /** Both are in the same world right now. */
  get on() { return this.met && this.link.state === 'on' && this.friend.ready; }
  /** The guest is close enough to the host that one police force looks after both. */
  get follows() { return this.on && !this.link.host && this.near(280); }
  near(r: number) { return this.on && this.friend.pos.distanceToSquared(this.g.player.pos) < r * r; }
  quietly<T>(f: () => T): T { const was = this.deaf; this.deaf = true; try { return f(); } finally { this.deaf = was; } }

  /** Whoever is closer to a place draws the fire there. */
  private closer(at: Vector3) { const { friend: f, g } = this; return this.on && f.player.downed <= 0 && (g.player.downed > 0 || at.distanceToSquared(f.pos) < at.distanceToSquared(g.player.pos)); }
  /** Runs a mind with the nearer of the two heroes before its eyes. */
  asPrey(at: Vector3, f: () => void) { if (!this.closer(at)) { f(); return; } const { g } = this, p = g.player, s = g.scaling; g.player = this.friend.player; g.scaling = this.friend.scaling; try { f(); } finally { g.player = p; g.scaling = s; } }

  /** A shell went off near the friend. */
  splash(p: Vector3, r: number, dmg: number, mine: boolean) { const f = this.friend, h = f.scaling.height; if (!this.on || mine || this.g.player === f.player || f.pos.clone().setY(f.pos.y + h * 0.5).distanceTo(p) > r + h * 0.4) return; const k = f.pos.clone().sub(p).setY(0).normalize(); f.player.hurt(dmg, k); f.player.knock(k.multiplyScalar(7 / (1 + f.scaling.power))); }

  private changed() {
    const s = this.link.state; if (s === 'on') { this.wire(); this.link.say({ t: 'hello', v: PROTOCOL, n: this.g.city.structures.length }); } else if (this.was === 'on') { if (this.met) this.g.bus.emit('toast', { text: s === 'lost' ? 'CONNECTION LOST' : 'YOUR FRIEND HAS LEFT', sub: s === 'lost' ? 'Trying to get it back' : 'The city stays as it is' }); this.met = false; this.beam.visible = false; this.friend.hide(); this.things.clear(); this.folk.clear(); this.ruins.clear(); this.todo.length = 0; this.sheet.length = this.sounds.length = 0; }
    this.was = s; this.onState();
  }
  /** From the first time two players meet, what is shown here can be copied. A game played alone never pays for it. */
  private wire() {
    if (this.wired) return; this.wired = true; const { g } = this, of: Record<string, any> = { glow: g.glow, fx: g.fx, ice: g.powers.ices, fire: g.powers.fire };
    for (const [k, names] of Object.entries(SHOWN)) names.forEach((n, i) => { const o = of[k], f = o[n]; o[n] = (...a: any[]) => { if (!this.tee || this.deep || this.deaf || !this.on) return f.apply(o, a); this.note(k, i, a); this.deep = true; try { return f.apply(o, a); } finally { this.deep = false; } }; });
    g.bus.tap = (k, e) => { if (this.shout && k === 'toast' && this.link.host && this.near(320)) this.link.say({ t: 'toast', e }); if (!this.tee || this.deaf || !this.on || !LOUD.has(k) || this.sounds.length > 24 || !(e.p instanceof Vector3) || e.p.distanceTo(this.friend.pos) > 260) return; const o: Record<string, unknown> = {}; for (const x in e) o[x] = pack(e[x]); this.sounds.push([k, o]); };
  }
  private note(k: string, i: number, a: any[]) { const p = a.find((x) => x instanceof Vector3) as Vector3 | undefined; if (!p || p.distanceTo(this.friend.pos) > 160 || this.sheet.length > (k === 'glow' && (i === 2 || i === 3) || k === 'fx' && i === 0 ? 26 : 60)) return; this.sheet.push([k, i, ...a.map(pack)]); }
  private replay(d: DataView) {
    const m = JSON.parse(new TextDecoder().decode(new Uint8Array(d.buffer, d.byteOffset + 4, d.byteLength - 4))) as { s: any[][]; e: any[][] }, { g } = this, of: Record<string, any> = { glow: g.glow, fx: g.fx, ice: g.powers.ices, fire: g.powers.fire };
    for (const [k, i, ...a] of m.s) { const n = (SHOWN as Record<string, readonly string[]>)[k]?.[i]; if (n) of[k][n](...a.map(unpack)); }
    for (const [k, o] of m.e) { const e: Record<string, any> = {}; for (const x in o) e[x] = unpack(o[x]); if (!e.p || !LOUD.has(k)) continue; g.bus.ear.emit(k as never, e as never); if (k === 'shock' && e.power > 1.5) g.combat.alarm(e.p, e.r * 5); else if (k === 'explosion') g.combat.alarm(e.p, 80); else if (k === 'impact' && e.byPlayer && e.energy > 5000) g.combat.alarm(e.p, 32); }
  }

  private hear(m: any) {
    const { g } = this; this.deaf = true;
    if (m.t === 'hello') {
      if (m.v !== PROTOCOL) { this.link.close(); return; } this.met = true; this.apart = false; g.bus.emit('toast', { text: 'YOUR FRIEND IS HERE', sub: 'You share one city now' }); this.skyT = 0;
      this.deaf = false; this.ruins.all(); this.things.all(); { const P = g.player.pos, l = [...g.ground.craters].sort((a, b) => Math.hypot(a.x - P.x, a.z - P.z) - Math.hypot(b.x - P.x, b.z - P.z)); for (let i = 0; i < l.length; i += 250) this.link.say({ t: 'holes', l: l.slice(i, i + 250).map((c) => [r2(c.x), r2(c.z), r2(c.r), r2(c.d)]) }); } this.link.say({ t: 'fallen', l: g.landmarks.list.flatMap((p, i) => (p.gone && p.hp <= 0 ? [i] : [])) }); this.onState(); return;
    } if (!this.met) return;
    if (m.t === 'ruin') { if (m.old) this.todo.push(() => this.ruins.hear(m as Ruin)); else this.ruins.hear(m as Ruin); }
    else if (m.t === 'fall') this.ruins.fall(m.id, m.f, V(...(m.l as [number, number, number])));
    else if (m.t === 'hole') g.ground.crater(V(...(m.p as [number, number, number])), m.r, m.d, m.a);
    else if (m.t === 'holes') for (const [x, z, r, d] of m.l) this.todo.push(() => g.ground.share(x, z, r, d));
    else if (m.t === 'fallen') for (const i of m.l) this.todo.push(() => { const p = g.landmarks.list[i]; if (p && !p.gone) { p.hp = 0; g.landmarks.release(p, false, V(), true); } });
    else if (m.t === 'piece') { const p = g.landmarks.list[m.i]; if (p && !p.gone) { p.hp = 0; g.landmarks.release(p, false, V(...(m.d as [number, number, number]))); } }
    else if (m.t === 'hurt') { this.deaf = false; g.player.hurt(m.a, V(...(m.d as [number, number, number]))); }
    else if (m.t === 'knock') g.player.knock(V(...(m.v as [number, number, number])));
    else if (m.t === 'trouble') { if (this.link.host) { this.deaf = false; g.response.add(m.n, m.p ? V(...(m.p as [number, number, number])) : undefined); } }
    else if (m.t === 'toast') g.bus.emit('toast', m.e);
    else if (m.t === 'sky') { if (!this.link.host) g.render.sky.follow(m.s); }
    else if (/^(p[+\-?rs]|dent|char|phit)$/.test(m.t)) { if (m.t === 'phit') this.deaf = false; this.things.hear(m); }
    else if (/^(n[+\-?]|take|struck)$/.test(m.t)) { if (m.t === 'struck') this.deaf = false; this.folk.hear(m); }
  }

  /** Something tore a hole in the ground here. */
  hole(p: Vector3, r: number, d: number, a: boolean) { if (this.met && this.tee && !this.deaf) this.link.say({ t: 'hole', p: p.toArray().map(r2), r: r2(r), d: r2(d), a }); }
  piece(i: number, d: Vector3) { if (this.met && !this.deaf) this.link.say({ t: 'piece', i, d: d.toArray().map(r2) }); }
  fell(id: string, f: number, lean: Vector3) { if (this.met && !this.deaf && id) this.link.say({ t: 'fall', id, f, l: lean.toArray().map(r2) }); }
  trouble(n: number, at?: Vector3) { this.link.say({ t: 'trouble', n: r2(n), p: at?.toArray().map(r2) }); }

  /** Once a frame, before the physics step moves what the other side is carrying. */
  before(raw: number) { if (!this.on) return; this.deaf = true; this.friend.update(raw); this.things.update(raw); this.deaf = false; }
  /** Once a frame, when everything here has moved. */
  after(raw: number) {
    if (this.link.state !== 'on' || !this.met) return; for (let k = this.todo.length > 200 ? 4 : 2; k > 0 && this.todo.length; k--) this.quietly(this.todo.shift()!);
    this.send(raw); if (!this.on) return; const { g } = this, f = this.friend; // both wake up in the same spot
    if (!this.apart && !g.paused) { this.apart = true; if (!this.link.host && f.pos.distanceTo(g.player.pos) < 2) { const q = g.combat.clear(g.player.pos.x + 3.5, g.player.pos.z + 1); g.player.teleport(q.x, q.y + 0.1, q.z); } }
    this.folk.update(raw); this.ruins.update(raw);
    const act = g.destruct.active; for (let k = Math.min(3, act.length); k > 0; k--) { const s = act[(this.sweep = (this.sweep + 1) % act.length)]; if (!s.spec.skeleton) this.ruins.touched.add(s); } this.ruins.flush();
    if (this.link.host && (this.skyT -= raw) <= 0) { this.skyT = 15; this.link.say({ t: 'sky', s: g.render.sky.state }); }
    const far = f.pos.distanceTo(g.player.pos); this.beam.visible = far > 55; if (this.beam.visible) { this.beam.position.copy(f.pos).setY(f.pos.y + 132); const w = Math.max(0.6, far / 260); this.beam.scale.set(w, 1, w); (this.beam.material as MeshBasicMaterial).color.setHex(f.color); }
  }
  /** While this game is paused the friend still sees the hero, standing there. */
  idle(raw: number) { if (this.link.state === 'on' && this.met) this.send(raw); }
  private send(raw: number) {
    if ((this.hitT -= raw) <= 0 && this.ache.a > 0) { this.hitT = 0.1; this.link.say({ t: 'hurt', a: r2(this.ache.a), d: this.ache.d.toArray().map(r2) }); this.ache.a = 0; }
    if ((this.t -= raw) > 0) return; this.t = 1 / 20; this.link.pour(portray(this.g)); if (!this.sheet.length && !this.sounds.length) return;
    const b = new TextEncoder().encode(JSON.stringify({ s: this.sheet, e: this.sounds })), o = new Uint8Array(4 + b.length); o[0] = 4; o.set(b, 4); this.link.pour(o.buffer); this.sheet.length = this.sounds.length = 0;
  }
}
