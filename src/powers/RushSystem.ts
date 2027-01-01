import type { Vector3 } from 'three';
import type { Game } from '../core/Game';
import type { Npc } from '../combat/Npc';
import type { Prop } from '../city/PropSystem';
import { UP, V, clamp, damp } from '../core/util';
import { G } from '../physics/PhysicsSystem';
import type { Kit } from './Kit';

/** Blows handed out faster than their victim can feel them. They all arrive together. */
interface Debt { n: Npc | null; q: Prop | null; at: Vector3; dir: Vector3; hits: number; quiet: number }
const HOT = 0xffd0ec, GLOW = 0xff3f9f;

/** So fast that the city stands still: the world slows down while he does not, walls and water are roads, and every blow is twenty. */
export class RushSystem implements Kit {
  readonly ownsSprint = true; readonly soft = true;
  /** The world is slowed right now, and how long it stays all but frozen. */
  on = false; frozen = 0; private empty = false; wall: Vector3 | null = null; private wallT = 0; private jumpWas = false; private dashed = false; private debts: Debt[] = []; private beat = [0, 0]; private quick: { n: Npc; t: number; d: Vector3; left: number }[] = [];
  private trail = V(); private trailT = 0; private spin = 0; private head = 0; private mid = V(); readonly winds: { p: Vector3; t: number }[] = []; private windRest = 0;
  constructor(private g: Game) {}
  become(on: boolean) { this.stop(); this.frozen = 0; this.g.slowmo.force = 1; this.wall = null; this.debts.length = this.quick.length = this.winds.length = 0; if (!on) this.g.speed.on = false; else this.trail.copy(this.g.player.pos); }
  /** Parked and crawling cars are no obstacle: he is past them before they notice. */
  get through() { return this.on || this.frozen > 0; }
  /** A wall is a road, so it is not run down. */
  get climbs() { return this.g.speed.on; }
  private start() { const { g } = this; if (g.powers.energy < 0.12) return; this.on = true; this.empty = false; g.speed.on = true; g.bus.emit('power', { kind: 'rushOn', p: g.player.pos.clone(), k: 1 }); g.fx.ring(g.player.pos, 6, 0.35); g.glow.burst(g.player.pos.clone().setY(g.player.pos.y + 1), 18, 12, 0.14, 0.4, HOT, GLOW); g.haptics.pulse('both', 0.9, 160); }
  private stop() { if (!this.on) return; this.on = false; this.g.bus.emit('power', { kind: 'rushOff', p: this.g.player.pos.clone(), k: 1 }); this.g.haptics.pulse('both', 0.5, 110); }

  // ------------------------------------------------------------------ running
  drive(dt: number, raw: number, wish: Vector3): boolean {
    const { g } = this, { input, player: p, scaling: s } = g, tap = input.jump && !this.jumpWas; this.jumpWas = input.jump;
    if (input.sprint) { input.sprint = false; if (this.on || (g.speed.on && g.powers.energy < 0.12)) { this.stop(); g.speed.on = false; } else this.start(); }
    if (p.grounded) this.dashed = false; const w = wish.length(), run = g.speed.targetSpeed(w), f = w > 0.1 ? wish.clone().divideScalar(w) : V(p.gaze.x, 0, p.gaze.z).normalize();
    if (tap) { if (this.wall) { p.vel.copy(this.wall).multiplyScalar(16).setY(13); this.wall = null; this.wallT = 0.35; this.hop(); } else if (p.grounded || p.airTime < 0.12) { p.vel.y = 17; p.grounded = false; p.pos.y += 0.06; this.hop(); } else if (!this.dashed && g.powers.pay(0.06)) { this.dashed = true; p.vel.copy(f).multiplyScalar(52).setY(5); this.hop(); g.fx.ring(p.eye, 4, 0.22); } }
    // Up, along and down walls for as long as he keeps running
    this.wallT -= raw; if (!g.speed.on || w < 0.15 || this.wallT > 0 || dt <= 0) { this.wall = this.round = null; return false; }
    const c = p.pos.clone().setY(p.pos.y + s.height * 0.35), r = s.radius + 0.75, look = (d: Vector3, far: number, from = c) => { const h = g.phys.ray(from, d, far, G.STATIC), o = h?.owner?.type; return h && (o === 'structure' || o === 'landmark') && Math.abs(h.n.y) < 0.35 ? h : null; };
    let h: ReturnType<typeof look> = null; if (this.wall) { const inw = this.wall.clone().negate(), far = r + (this.round ? 5 : 1.6); for (const y of [0, 1, 2.2, 3.6]) if ((h = look(inw, far, y ? c.clone().setY(c.y + y * s.scale) : c))) break; } // windows and doorways are gaps in the road, not its end
    if (!h) h = look(f, r + Math.min(1.5, Math.hypot(p.vel.x, p.vel.z) * 0.03));
    if (!h) { if (this.wall) { const top = this.wall; this.wall = this.round = null; this.wallT = 0.15; if (p.vel.y > 4 && f.dot(top) < -0.2) { p.vel.copy(f).multiplyScalar(Math.min(run, 11)).setY(4); g.bus.emit('power', { kind: 'rushStep', p: p.pos.clone(), k: 1 }); return true; } } return false; } // over the edge and onto the roof
    const n = V(h.n.x, 0, h.n.z).normalize(), into = -f.dot(n); if (!this.wall) { if (into < 0.25 || Math.hypot(p.vel.x, p.vel.z) < 5) return false; g.haptics.pulse('both', 0.5, 60); } if (into < -0.45) { this.wall = null; this.wallT = 0.2; return false; }
    this.wall = n; const along = f.clone().addScaledVector(n, into), down = p.gaze.y < -0.55 ? -1 : 1, v = along.multiplyScalar(run).addScaledVector(n, -2.5); v.y = Math.max(0, into) * run * 0.9 * down; p.vel.lerp(v, damp(11, dt)); if (p.pos.y < g.ground.heightAt(p.pos.x, p.pos.z) + 0.2 && down < 0) { this.wall = null; return false; }
    // Awnings and ledges: find the way around what is overhead, go up there, and only then lean back in
    if (!this.round && v.y > 5 && this.up > 5 && (p.pos.y - this.lastY) / dt < this.up * 0.25) { const m = p.pos.clone().setY(p.pos.y + s.height * 0.55); for (let k = 0.35; k < 4.5; k += 0.45) { const q = m.clone().addScaledVector(n, k); if (g.phys.sweep(q, UP, s.radius, 2.6, G.STATIC)) continue; this.round = { x: q.x + n.x * 0.15, z: q.z + n.z * 0.15, y: p.pos.y + s.height + 0.9, t: 1.2 }; break; } }
    if (this.lastY > p.pos.y - 0.02 && v.y > 5) this.snag += dt; else this.snag = Math.max(0, this.snag - dt * 2); if (this.snag > 0.45) { this.snag = 0; this.round = null; const q = p.pos.clone().setY(p.pos.y + s.height * 0.55), o = g.phys.sweep(q, UP, s.radius * 0.95, 1.6, G.STATIC), at = q.clone().setY(q.y + (o?.t ?? 0.6) + s.radius); if (o?.owner?.type === 'structure') g.destruct.damage(o.owner.ref, at, UP, 1.5, true); else g.destruct.strike(at, UP, 400000, true, 1); } // no way around: then through
    const R = this.round; if (R) { const x = R.x - p.pos.x, z = R.z - p.pos.z, off = x * n.x + z * n.z; R.t -= dt; p.vel.x = n.x * clamp(off * 22, -4, 15); p.vel.z = n.z * clamp(off * 22, -4, 15); if (off > 0.25) p.vel.y = 1; if (p.pos.y > R.y || R.t < 0) this.round = null; }
    this.lastY = p.pos.y; this.up = R ? 0 : p.vel.y;
    p.grounded = false; this.wallStep -= dt * p.vel.length(); if (this.wallStep < 0) { this.wallStep = 3.2; g.bus.emit('power', { kind: 'rushStep', p: p.pos.clone(), k: 0.6 }); g.fx.chips(c.clone().addScaledVector(n, -h.t), n.clone().multiplyScalar(3), 3, 0.05, 'concrete'); g.haptics.pulse(Math.random() < 0.5 ? 0 : 1, 0.25, 25); } return true;
  }
  private wallStep = 0; private round: { x: number; z: number; y: number; t: number } | null = null; private up = 0; private snag = 0; private lastY = 0;
  private hop() { const { g } = this; g.bus.emit('jump', { p: g.player.pos.clone(), power: 0.25 }); g.haptics.pulse('both', 0.55, 80); }

  // ------------------------------------------------------------------ hitting
  cast(i: number, on: boolean, was: boolean, held: number, _dt: number, raw: number) {
    const { g } = this; if (!on) { if (was && this.last[i] < 0.2 && g.input.hands[i].tracked) this.dart(i); this.last[i] = 0; return; } this.last[i] = held; if (held < 0.2) return;
    this.beat[i] -= raw; if (this.beat[i] > 0) return; this.beat[i] = 0.055; if (!g.powers.pay(0.006)) return; const a = g.powers.aimOf(i, 60), { player: p, scaling: s } = g, S = s.scale, reach = 3.4 * S, side = V(-a.dir.z, 0, a.dir.x).normalize(), at = a.from.clone().addScaledVector(a.dir, reach * 0.75);
    g.haptics.pulse(i, 0.55 + Math.random() * 0.2, 22); for (let k = 0; k < 2; k++) { const o = side.clone().multiplyScalar((Math.random() - 0.5) * 0.9 * S).add(V(0, (Math.random() - 0.5) * 0.8 * S, 0)); g.glow.bolt(a.from.clone().addScaledVector(o, 0.4), a.from.clone().addScaledVector(a.dir, reach * (0.5 + Math.random() * 0.4)).add(o), 0.03, GLOW, 0.09, 0); } g.bus.emit('power', { kind: 'rushHit', p: at.clone(), k: 0.3 + Math.random() * 0.2 });
    let any = false; for (const n of g.combat.npcs) { const q = n.pose.p[1], v = q.clone().sub(a.from), l = v.length(); if (n.hostile && n.state !== 'ko' && l < reach + 0.5 && v.dot(a.dir) > l * 0.72) { any = true; this.owe(n, null, q, a.dir, 1); n.r.take('body', a.dir.clone().applyAxisAngle(UP, (Math.random() - 0.5) * 1.6), 0.3, 0, n.kind === 'brute' ? 0.5 : 1); n.shocked = Math.max(n.shocked, 0.15); g.glow.burst(q, 2, 5, 0.06, 0.15, HOT, GLOW); } }
    for (const q of g.props.near(a.from, reach + 3)) { const v = q.pos.clone().sub(a.from), l = v.length(), R = Math.max(...q.type.half); if (!q.held && l - R < reach && v.dot(a.dir) > l * 0.6) { any = true; this.owe(null, q, q.pos, a.dir, 1); } } if (any) return;
    const o = a.hit?.owner; if (o && a.hit!.t < reach && (o.type === 'structure' || o.type === 'landmark')) g.destruct.strike(a.to.clone().addScaledVector(side, (Math.random() - 0.5) * 1.6), a.dir, 70000, true, 0.5); void p;
  }
  private last = [0, 0];
  private owe(n: Npc | null, q: Prop | null, at: Vector3, dir: Vector3, hits: number) { const d = this.debts.find((x) => (n ? x.n === n : x.q === q)); if (d) { d.hits += hits; d.quiet = 0; d.dir.lerp(dir, 0.3).normalize(); d.at.copy(at); } else this.debts.push({ n, q, at: at.clone(), dir: dir.clone(), hits, quiet: 0 }); }
  /** Across the street and back into the fight in no time: whoever he points at is hit before the trigger is all the way up. */
  private dart(i: number) {
    const { g } = this, { player: p, scaling: s } = g, a = g.powers.aimOf(i, 55), m = (a.mark ?? a.hit?.owner?.ref) as any, T: Vector3 | null = m?.pose ? m.pose.p[1] : m?.pos && m.type ? m.pos : null; if (!T || m.gone || (m.pose && !m.hostile)) return; const size = m.pose ? 0.9 : Math.max(...m.type.half) + 0.6, d = T.clone().sub(p.pos).setY(0), l = d.length(); if (l < 0.1) return; d.divideScalar(l);
    const go = l - size - s.radius; if (go > 1.2) { if (!g.powers.pay(0.07)) return; const c = p.pos.clone().setY(p.pos.y + s.height * 0.5), h = g.phys.sweep(c, d, s.radius, go, G.STATIC), far = Math.max(0, h ? h.t - 0.3 : go), to = p.pos.clone().addScaledVector(d, far); to.y = Math.max(g.ground.heightAt(to.x, to.z) + 0.05, Math.abs(T.y - p.pos.y) > 3 ? Math.min(p.pos.y, T.y - 1) : p.pos.y); for (let k = 0; k < 4; k++) g.glow.bolt(p.pos.clone().setY(p.pos.y + 0.3 + k * 0.4 * s.scale), to.clone().setY(to.y + 0.3 + k * 0.4 * s.scale), 0.06, GLOW, 0.3, 0.02); const v = d.clone().multiplyScalar(8); p.teleport(to.x, to.y, to.z); p.vel.copy(v); this.trail.copy(p.pos); if (far < go - 1.5) return; }
    g.bus.emit('power', { kind: 'rushDart', p: T.clone(), k: 1 }); g.haptics.blow(i, 1.2, 'flesh'); if (this.frozen > 0) { this.owe(m.pose ? m : null, m.pose ? null : m, T, d, 8); return; } if (m.pose) g.combat.struck(m, d.clone().setY(0.35).normalize(), 15, T.clone(), true, { zone: 'body', k: 1.3, side: 0, hold: 0.07 }); else g.props.hit(m, T.clone(), d, 110000, true);
  }
  /** Time catches up, and so do the blows. */
  private settle(raw: number, all = false) {
    const { g } = this; for (let i = this.debts.length - 1; i >= 0; i--) {
      const d = this.debts[i]; d.quiet += raw; if (!all && (this.frozen > 0 || (d.quiet < 0.16 && d.hits < 26))) continue; this.debts.splice(i, 1); const k = Math.min(d.hits, 30);
      if (d.n) { if (d.n.gone) continue; const at = d.n.pose.p[1].clone(); g.combat.struck(d.n, d.dir.clone().setY(0.3).normalize(), 5 + k * 1.1, at, true, { zone: 'body', k: 0.8 + k * 0.05, side: 0, hold: 0.05 }); g.glow.burst(at, 6 + Math.min(12, k), 6 + k * 0.4, 0.08, 0.3, HOT, GLOW); if (k > 9) g.fx.ring(at, 2 + k * 0.12, 0.25); g.bus.emit('power', { kind: 'rushHit', p: at, k: clamp(k / 16, 0.4, 1) }); }
      else if (d.q && !d.q.gone) { g.props.hit(d.q, d.q.pos.clone(), d.dir.clone().setY(0.18).normalize(), 9000 * k, true); if (k > 9) g.fx.ring(d.q.pos, 4, 0.25); }
    }
  }

  // ------------------------------------------------------------------ the big ones
  /** The world all but stops for a few seconds. Whatever he does to it happens afterwards, all at once. */
  unleash() { const { g } = this; this.frozen = 3.6; this.on = true; g.speed.on = true; g.powers.energy = Math.max(g.powers.energy, 0.5); g.bus.emit('power', { kind: 'rushFreeze', p: g.player.pos.clone(), k: 1 }); g.fx.ring(g.player.pos, 40, 0.9); g.glow.burst(g.player.eye.clone().addScaledVector(g.player.gaze, 2), 40, 20, 0.2, 0.8, HOT, GLOW); }
  private thaw() {
    const { g } = this, n = this.debts.length, at = g.player.pos.clone().setY(g.player.pos.y + 1); for (const d of this.debts) { d.hits = Math.max(d.hits + 6, 14); g.glow.bolt(at, d.n ? d.n.pose.p[1] : d.at, 0.07, GLOW, 0.35, 0.03); } this.settle(0, true); g.bus.emit('power', { kind: 'rushThaw', p: at, k: 1 }); g.fx.ring(g.player.pos, 24, 0.5); g.combat.blast(at, n ? 9 : 16, 13); g.props.blast(at, n ? 7 : 12, 10, true); g.destruct.shatterGlass(at, 24, 16); for (const i of [0, 1]) g.haptics.blow(i, 1.8, 'glass');
  }
  clapped(at: Vector3, k: number, R: number) { const { g } = this, d = g.player.gaze.clone(); for (const n of g.combat.npcs) { const v = n.pose.p[1].clone().sub(at), l = v.length(); if (n.hostile && n.state !== 'ko' && l < R && v.dot(d) > l * 0.6) this.owe(n, null, n.pose.p[1], v.divideScalar(l), 5 + k * 12); } for (const q of g.props.near(at, R)) { const v = q.pos.clone().sub(at), l = v.length(); if (!q.held && v.dot(d) > l * 0.65) this.owe(null, q, q.pos, v.divideScalar(l), 2 + k * 6); } g.bus.emit('power', { kind: 'rushDart', p: at.clone(), k }); }
  stomped(at: Vector3, r: number, power: number) { if (power < 1.5) return; const { g } = this; for (let i = 0; i < 12; i++) { const a = i * 0.524, q = V(Math.cos(a), 0.05, Math.sin(a)).multiplyScalar(r * 0.7); g.glow.bolt(at.clone().setY(at.y + 0.2), at.clone().add(q), 0.05, GLOW, 0.25, 0.02); } for (const n of g.combat.npcs) if (n.hostile && n.state !== 'ko' && n.pos.distanceTo(at) < r) g.combat.knock(n, n.pos.clone().sub(at).setY(0).normalize().applyAxisAngle(UP, 1.2).multiplyScalar(7).setY(5)); }
  /** Every fifth blow is followed by eight more, from all sides, to everyone near. */
  landed(n: Npc, at: Vector3, dir: Vector3, k: number, big: boolean) { const { g } = this; if (!big) { this.quick.push({ n, t: 0.09, d: dir.clone(), left: 2 }); return; } void k; let c = 5; this.quick.push({ n, t: 0.05, d: dir.clone(), left: 8 }); for (const q of g.combat.npcs) if (q !== n && q.hostile && q.state !== 'ko' && q.pos.distanceTo(at) < 11 && c-- > 0) { this.quick.push({ n: q, t: 0.1 + c * 0.05, d: q.pos.clone().sub(at).setY(0).normalize(), left: 5 }); g.glow.bolt(at, q.pose.p[1], 0.07, GLOW, 0.3, 0.02); } g.bus.emit('power', { kind: 'rushDart', p: at.clone(), k: 1 }); }

  // ------------------------------------------------------------------ frame
  update(dt: number, raw: number) {
    const { g } = this, { player: p, glow, scaling: s, powers } = g, v = p.vel.length(), moving = v > 9;
    if (this.frozen > 0) { this.frozen -= raw; if (this.frozen <= 0) { this.thaw(); this.stop(); } } else if (this.on) { powers.energy -= raw * (moving ? 0.235 : 0.17); if (powers.energy <= 0.01) { powers.energy = 0; this.empty = true; this.stop(); } } if (p.downed > 0) this.stop(); void this.empty;
    g.slowmo.force = this.frozen > 0 ? 0.05 : this.on ? 0.13 : 1; if (this.on) powers.loud.hum = Math.max(powers.loud.hum, 0.25); this.settle(raw);
    for (let i = this.quick.length - 1; i >= 0; i--) { const q = this.quick[i]; if ((q.t -= raw) > 0) continue; q.t = 0.06; if (q.n.gone || q.left-- <= 0) { this.quick.splice(i, 1); continue; } const d = q.d.clone().applyAxisAngle(UP, (Math.random() - 0.5) * 2), at = q.n.pose.p[1]; glow.burst(at, 3, 6, 0.06, 0.18, HOT, GLOW); glow.bolt(at.clone().addScaledVector(d, -1), at, 0.03, GLOW, 0.1, 0); if (q.left <= 0) g.combat.struck(q.n, q.d.clone().setY(0.35).normalize(), 12, at.clone(), true); else { q.n.hp -= 1.5; q.n.r.take('body', d, 0.3, 0, 1); } }
    // The light he leaves behind
    this.trailT -= raw; const far = this.trail.distanceTo(p.pos); if (far > 12) this.trail.copy(p.pos); else if (moving && this.trailT <= 0) { this.trailT = 0.05; const S = s.scale, b = V(-p.vel.z, 0, p.vel.x).normalize().multiplyScalar(0.16 * S); [0.35, 0.95].forEach((y, k) => { const o = b.clone().multiplyScalar(k ? 1 : -1).setY(y * S); glow.bolt(this.trail.clone().add(o), p.pos.clone().add(o), 0.05, GLOW, 0.34, 0.04); }); this.trail.copy(p.pos); } else if (!moving) this.trail.copy(p.pos);
    if (Math.random() < raw * (this.on ? 30 : 7)) { const h = p.hands[Math.random() < 0.5 ? 0 : 1].world; glow.bolt(h, h.clone().add(V((Math.random() - 0.5) * 0.3, (Math.random() - 0.5) * 0.3, (Math.random() - 0.5) * 0.3)), 0.005, GLOW, 0.08, 0.3); }
    // Round and round in a small circle: the air starts turning with him
    this.windRest -= raw; if (v > 16 && !this.wall) { const a = Math.atan2(p.vel.x, p.vel.z); let d = a - this.head; d = Math.atan2(Math.sin(d), Math.cos(d)); this.head = a; if (Math.abs(d) < 1 && raw > 0) { const turn = d / raw, R = v / Math.max(0.1, Math.abs(turn)); if (R < 16) { this.spin += d; this.mid.lerp(p.pos.clone().add(V(Math.cos(a), 0, -Math.sin(a)).multiplyScalar(Math.sign(d) * R)), damp(3, raw)); } else { this.spin *= Math.exp(-3 * raw); this.mid.copy(p.pos); } } if (Math.abs(this.spin) > 11 && this.windRest <= 0) { this.windRest = 4; this.spin = 0; this.winds.push({ p: this.mid.clone().setY(g.ground.heightAt(this.mid.x, this.mid.z)), t: 6 }); g.bus.emit('power', { kind: 'rushWind', p: this.mid.clone(), k: 1 }); g.haptics.pulse('both', 1, 250); } } else { this.spin = 0; this.mid.copy(p.pos); }
    this.blow(dt, raw);
  }
  private blow(dt: number, raw: number) {
    const { g } = this; for (let i = this.winds.length - 1; i >= 0; i--) {
      const w = this.winds[i]; w.t -= dt; const R = 15, k = clamp(w.t, 0, 1); for (let m = 0; m < (g.perf.tier ? 5 : 3); m++) { const y = Math.random() * 24, a = Math.random() * 6.28, r = 1.5 + y * 0.28; if (Math.random() < raw * 60) g.glow.mote(w.p.clone().add(V(Math.cos(a) * r, y, Math.sin(a) * r)), V(-Math.sin(a), 0.25, Math.cos(a)).multiplyScalar(17), 0.16, 0.05, 0.5, HOT, GLOW, 1, 0.4, 0.7); if (Math.random() < raw * 16) g.fx.dust(w.p.clone().add(V(Math.cos(a) * r, y * 0.6, Math.sin(a) * r)), 1, 1.6, V(-Math.sin(a) * 6, 3, Math.cos(a) * 6), 'asphalt'); }
      const at = (y: number, a: number) => { const r = 1.3 + y * 0.3 + Math.sin(y * 0.5 + w.t * 3) * 0.5; return w.p.clone().add(V(Math.cos(a) * r, y, Math.sin(a) * r)); }; for (let m = 0; m < 3; m++) { const base = m * 2.09 - w.t * 9, top = 24 * Math.min(1, (6 - w.t) * 1.2); for (let j = 0; j < 7; j++) g.glow.bolt(at((j / 7) * top, base + j * 0.95), at(((j + 1) / 7) * top, base + (j + 1) * 0.95), 0.09 + j * 0.02, GLOW, raw * (1.1 + k * 0.7), 0); }
      const lift = (b: any, m: number) => { const t = b.translation(), x = t.x - w.p.x, z = t.z - w.p.z, l = Math.hypot(x, z), y = t.y - w.p.y; if (l > R || y > 30) return; const q = Math.max(1, l), v = b.linvel(), W = V((-z / q) * 17 - (x / q) * (l > 2 + y * 0.28 ? 7 : -3), y < 20 ? 13 : 0, (x / q) * 17 - (z / q) * (l > 2 + y * 0.28 ? 7 : -3)), c = damp(4.5 * k, dt); b.setLinvel({ x: v.x + (W.x - v.x) * c, y: v.y + (W.y - v.y) * c, z: v.z + (W.z - v.z) * c }, true); void m; };
      if (dt > 0) { for (const q of g.props.near(w.p, R)) { if (q.held || q.type.mass > 9000 || q.type.limb || g.props.bolted(q) || (q.anchored && q.type.anchor > 20000)) continue; lift(q.body && !q.anchored && !q.driven ? q.body : g.props.loosen(q), q.type.mass); } for (const d of g.destruct.debris) lift(d.body, d.mass); for (const n of g.combat.npcs) { if (n.kind === 'civilian' || n.state === 'ko' && !n.ragdoll) continue; const l = Math.hypot(n.pos.x - w.p.x, n.pos.z - w.p.z); if (l < R * 0.8 && !n.ragdoll) g.combat.knock(n, V(0, 6, 0)); if (n.ragdoll) for (const b of n.ragdoll.bodies) lift(b, 1); } }
      if (w.t <= 0) this.winds.splice(i, 1);
    }
  }
}
