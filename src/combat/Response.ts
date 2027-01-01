import type { Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V, clamp } from '../core/util';
import { BASES } from './Military';
import type { Prop } from '../city/PropSystem';
import type { Npc, NpcKind } from './Npc';
import type { Unit } from './Military';
import { RESPONSE } from './EnemyAI';

export const LEVELS = ['', 'LOCAL POLICE', 'SWAT TEAM', 'BLACKLINE UNIT', 'THE ARMY', 'FULL ASSAULT'];
/** Fights that only come when asked for: past the levels in the same list. */
export const EXTRA = ['DRONE SWARM', 'THE WALKER', 'BEDROCK', 'YOUR RIVAL'];
const SUBS = ['', 'A patrol is on its way', 'They brought armour', 'Private soldiers, and something big', 'A tank, a helicopter and drones', 'A seven metre machine', 'They come from every side', 'Break a leg and it falls', 'Something as big as a building is getting up', 'Someone has the same powers you have'];
/** Trouble it takes to reach each level, before the setting scales it. */
export const TROUBLE = [0, 12, 34, 70, 120, 185];
export const PACE = { peaceful: { need: Infinity, rest: Infinity }, relaxed: { need: 2.2, rest: 240 }, normal: { need: 1, rest: 120 }, intense: { need: 0.45, rest: 40 } } as const;

/** Which level this much trouble earns. Never more than one step above the last answer. */
export function levelFor(trouble: number, need: number, last: number) { let l = 0; while (l < 5 && trouble >= TROUBLE[l + 1] * need) l++; return Math.min(l, last + 1); }

/**
 * Who comes, and when. Damage adds trouble, quiet takes it away. Each answer is one encounter with a beginning and an end:
 * beat them, lose them or wait them out, and a long rest follows. The next one is at most one step bigger.
 */
export class Response {
  trouble = 0; level = 0; last = 0; rest = 20; private quiet = 0; private t = 0; private away = 0; private due = 0;
  private men: Npc[] = []; private units: Unit[] = []; private cars: Prop[] = [];
  /** Set when the player damages the desert base: only then do its crews wake up. */
  baseAlert = 0;
  /** Where a siren wails while they are on their way. */
  siren: Vector3 | null = null;
  constructor(private g: Game) {
    const { bus } = g;
    bus.on('destroyed', (e) => { if (e.byPlayer) this.add(Math.min(4, e.tonnes * 0.012)); });
    bus.on('collapse', (e) => { if (e.byPlayer) this.add(8, e.p); });
    // Drivers have accidents of their own: a crash is only held against him if he has just been breaking things
    const did = () => { this.guilty = 9; }; bus.on('impact', (e) => { if (e.byPlayer) did(); }); bus.on('destroyed', (e) => { if (e.byPlayer) did(); }); bus.on('carTossed', did); bus.on('shock', (e) => { if (e.kind !== 'land' || e.p.distanceTo(g.player.pos) < 2) did(); }); bus.on('power', (e) => { if (e.kind !== 'servo' && !e.kind.startsWith('giant')) did(); });
    bus.on('explosion', (e) => { if (this.guilty > 0) this.add(1.2, e.p); }); bus.on('vehicleHit', (e) => { if (e.energy > 20000 && this.guilty > 0) this.add(0.5, e.p); });
    bus.on('ko', (e) => { if (e.kind !== 'thug' && e.kind !== 'runner') this.add(e.kind === 'tank' || e.kind === 'heli' ? 7 : 2); });
    g.settings.on((k) => { if (k === 'response' && this.peaceful) { this.end(); this.woken = 0; this.trouble = 0; this.last = 0; } });
  }
  get pace() { return PACE[this.g.settings.v.response]; }
  get peaceful() { return this.g.settings.v.response === 'peaceful'; }
  get active() { return this.level > 0; }
  /** How far the next level is, 0..1, for the display. */
  get meter() { return this.peaceful ? 0 : clamp(this.trouble / (TROUBLE[Math.min(5, this.last + 1)] * this.pace.need), 0, 1); }
  /** An encounter the player asked for. It comes whatever the settings say. */
  summon(l: number) { this.end(); this.level = l; this.t = 0; this.away = 0; this.due = 4; this.asked = true; if (l !== 9) this.g.bus.emit('siren', { p: this.spot(85) }); this.g.bus.emit('toast', { text: [...LEVELS, ...EXTRA][l], sub: SUBS[l] }); }
  get title() { const t = [...LEVELS, ...EXTRA][this.level]; return this.level === 9 && this.g.rival.n ? `${t} ${this.g.rival.left}%` : t; }
  calm() { this.end(); this.woken = 0; this.trouble = 0; this.last = 0; this.rest = Math.max(this.rest, 60); }
  private asked = false;
  add(n: number, at?: Vector3) { if (this.g.coop?.deaf) return; if (this.g.coop?.follows && !this.active) { this.g.coop.trouble(n, at); return; } if (this.peaceful) return; this.trouble = Math.min(TROUBLE[5] * this.pace.need * 1.1, this.trouble + n); this.quiet = 0; const at0 = at ?? this.g.player.pos; if (BASES.some((b) => Math.hypot(at0.x - b.x, at0.z - b.z) < b.r)) this.baseAlert = 90; }

  update(dt: number) {
    this.guilty -= dt;
    const { g } = this; if (g.coop.follows && !this.active) return; if (dt <= 0 || (this.peaceful && !(this.asked && this.active))) return;
    this.quiet += dt; this.baseAlert = Math.max(0, this.baseAlert - dt); if (this.quiet > 15 && !this.active) this.trouble = Math.max(0, this.trouble - dt * 0.22 * this.pace.need);
    if (!this.active) {
      if (this.woken > 0 && (this.woken -= dt) <= 0) { this.summon(8); return; }
      if (!g.challenges.active && g.player.downed <= 0 && (this.hunt -= dt) <= 0) { this.summon(9); return; } // and now and then, somebody comes looking for him
      this.rest -= dt; if (this.trouble < TROUBLE[Math.max(0, this.last - 1)] * this.pace.need) this.last = Math.max(0, this.last - 1);
      const l = levelFor(this.trouble, this.pace.need, this.last);
      if (l > 0 && this.rest <= 0 && !g.challenges.active && g.player.downed <= 0) { this.level = l; this.t = 0; this.away = 0; this.due = 7; g.bus.emit('siren', { p: this.spot(85) }); g.bus.emit('toast', { text: LEVELS[l], sub: SUBS[l] }); }
      return;
    }
    this.t += dt;
    if (this.level < 4 && this.t < 26) { this.siren ??= this.spot(120); this.siren.lerp(this.g.player.pos, dt * 0.05); } else this.siren = null;
    if (this.due > 0) { if ((this.due -= dt) <= 0) this.send(this.level); return; }
    const p = g.player.pos, up = this.men.filter((n) => !n.gone && !n.ko), run = this.units.filter((u) => !u.dead && !u.body.gone), near = [...up.map((n) => n.pos), ...run.map((u) => u.body.pos)].some((q) => q.distanceTo(p) < 140);
    this.away = near ? 0 : this.away + dt;
    if (this.level === 9 && g.player.downed > 0) { g.bus.emit('toast', { text: 'YOUR RIVAL WINS', sub: 'This time' }); this.finish(false); return; }
    if (!up.length && !run.length) { g.bus.emit('toast', this.level === 9 ? { text: 'YOU BEAT YOUR RIVAL', sub: 'It will not be the last time' } : { text: 'YOU BEAT THEM', sub: 'They need time to regroup' }); this.finish(true); }
    else if (this.away > 9) { g.bus.emit('toast', { text: 'YOU LOST THEM', sub: 'The search is called off' }); this.finish(false); }
    else if (this.t > (this.level > 7 ? 420 : 150)) { g.bus.emit('toast', { text: 'THEY ARE PULLING BACK' }); this.finish(false); }
  }
  /** Seconds until the rival comes without being asked. */
  private hunt = 540;
  private finish(won: boolean) { if (this.level === 9) { this.hunt = (this.pace.rest < 100 ? 420 : this.pace.rest < 200 ? 780 : 1300) * (0.8 + Math.random() * 0.4); this.rest = Math.max(this.rest, 40); } const five = this.level === 5; if (this.level > 5) { this.end(); return; } this.last = won ? this.level : Math.max(0, this.level - 1); this.rest = this.pace.rest * (0.8 + Math.random() * 0.5); if (!Number.isFinite(this.rest)) this.rest = 60; this.trouble *= won ? 0.8 : 0.55; this.end(); if (won && five) this.g.bus.emit('toast', { text: 'THE GROUND IS SHAKING' }), this.woken = 14; }
  /** For this many seconds more, what goes wrong around him counts as his doing. */
  private guilty = 0;
  /** Seconds until the giant answers a beaten army. */
  private woken = 0;
  /** Everyone who came leaves again. */
  private end() { for (const n of this.men) if (!n.ko) { n.leaving = true; n.aware = 0; } for (const u of this.units) u.leaving = true; this.men = []; this.units = []; this.level = 0; this.due = 0; this.siren = null; this.asked = false; }

  /** A street behind the player (or before him, when front is positive), or far enough off that nobody appears out of thin air. */
  spot(r: number, front = -30) {
    const { g } = this, p = g.player.pos; let best = g.streetSpot(p.x, p.z), score = -1e9;
    for (let i = 0; i < 10; i++) { const a = Math.random() * 6.283, q = g.streetSpot(p.x + Math.cos(a) * r, p.z + Math.sin(a) * r), d = q.distanceTo(p), v = q.clone().sub(p).normalize(), s = v.dot(g.player.gaze) * front - Math.abs(d - r) - (q.y < -2 ? 500 : 0); if (s > score) { score = s; best = q; } }
    return best;
  }
  private squad(kinds: NpcKind[], at: Vector3) { kinds.forEach((k, i) => { const c = this.g.combat, q = c.clear(at.x + ((i % 3) - 1) * 1.7, at.z + 2.6 + Math.floor(i / 3) * 1.6), n = c.spawn(k, q.x, q.z, RESPONSE); n.aware = 1; this.men.push(n); }); }
  private car(name: string, at: Vector3) { while (this.cars.length > 5) { const o = this.cars.shift()!; if (!o.gone && !o.held && o.pos.distanceTo(this.g.player.pos) > 60) this.g.props.remove(o); } this.cars.push(this.g.props.spawn(name, at.x, at.y, at.z - 1.5, Math.PI / 2 + (Math.random() - 0.5) * 0.8)); }
  private send(l: number) {
    const { g } = this, k = g.settings.numbers, lo = !g.perf.tier, many = (kind: NpcKind, n: number) => Array<NpcKind>(Math.max(1, Math.round(n * k * (lo ? 0.8 : 1)))).fill(kind), a = this.spot(70);
    if (l === 1) { this.car('police', a); this.squad(many('officer', 2), a); }
    if (l === 2) { this.car('police', a); this.car('van', a.clone().add(V(6, 0, 0))); this.squad([...many('swat', 3), ...many('shield', 1)], a); }
    if (l === 3) { this.car('jeep', a); this.squad([...many('gunner', 2), ...many('brute', 1), ...many('leaper', 1), ...many('trooper', 1)], a); }
    if (l === 6 || l === 4) this.swarm(l === 6 ? Math.round(9 * k * (lo ? 0.7 : 1)) : lo ? 2 : 3);
    if (l === 7 || l === 5) { const q = this.spot(l === 7 ? 45 : 80); this.units.push(g.military.spawn('walker', q.x, q.z)); if (l === 7) return; }
    if (l === 8) { const q = this.spot(42, 60); this.units.push(g.military.spawn('giant', q.x, q.z)); return; }
    if (l === 9) { const q = this.spot(75); this.men.push(g.rival.arrive(q)); return; }
    if (l === 4 || l === 5) { const b = this.spot(80), f = g.player.pos, w = a.clone().sub(f).setLength(130); this.squad([...many('gunner', l - 2), ...many('leaper', l - 3), ...many('trooper', l - 3)], a); if (b.y > -1 && l === 4) this.units.push(g.military.spawn('tank', b.x, b.z)); this.units.push(g.military.spawn('heli', f.x + w.x, f.z + w.z)); if (l === 5 && !lo) { this.units.push(g.military.spawn('tank', b.x, b.z)); this.swarm(3); } }
  }
  private swarm(n: number) { const f = this.g.player.pos, a = Math.random() * 6.28; for (let i = 0; i < Math.max(2, n); i++) this.units.push(this.g.military.spawn('drone', f.x + Math.cos(a + i * 0.3) * (55 + i * 3), f.z + Math.sin(a + i * 0.3) * (55 + i * 3))); }
}
