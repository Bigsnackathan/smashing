import { Color, type Vector3 } from 'three';
import type { Game } from '../core/Game';
import type { PowerType } from '../core/Settings';
import type { Prop } from '../city/PropSystem';
import { UP, V, clamp } from '../core/util';
import { G } from '../physics/PhysicsSystem';
import { POWERS } from '../powers/Powers';
import { RESPONSE } from './EnemyAI';
import { PART } from './HumanoidRenderer';
import { KINDS, type Npc } from './Npc';

interface Shot { p: Vector3; v: Vector3; t: number; home: number; dmg: number; size: number; back: boolean }
type Plan = 'go' | 'travel' | 'dash' | 'cast' | 'quake' | 'exit';
/** How each of them sounds when it throws, hits and brings the house down. */
const SAY: Record<PowerType, [string, string, string]> = { green: ['giantThrow', 'hammerHit', 'hammerThrow'], red: ['fireball', 'fwoosh', 'fwoosh'], blue: ['bolt', 'bolt', 'thunder'], purple: ['arcane', 'arcaneHit', 'well'], steel: ['pulse', 'pulseHit', 'salvo'], amber: ['lineShot', 'lineSlam', 'lineSlam'], pink: ['rushDart', 'rushHit', 'rushThaw'], bone: ['sizeMore', 'sizeLess', 'sizeQuake'], ice: ['iceShot', 'iceBreak', 'iceBurst'] };
const POISE = 24, FLIERS: PowerType[] = ['blue', 'steel'];

/**
 * Somebody who can do what you can. Comes from far off over the roofs and through the walls, fights with fists and with your own power,
 * flies when you are not beaten to it, gets up again, and follows wherever you go.
 */
export class Rival {
  n: Npc | null = null; type: PowerType = 'green'; plan: Plan = 'go'; readonly shots: Shot[] = [];
  private t = 0; private rest = 3; private hop = 0; private poise = POISE; private step = 0; private chain = 0; private was = ''; private load: Prop | null = null; private wall = 0; private heldT = 0; private full = 1; private off = V(); private volley = 0; private arc = 22; private away = false;
  constructor(private g: Game) {
    g.bus.on('clap', () => { const { eye, gaze } = g.player; for (const s of this.shots) { const v = s.p.clone().sub(eye), l = v.length(); if (!s.back && l < 24 && v.dot(gaze) > l * 0.4 && this.n) { s.back = true; s.home = 9; s.t = 3; s.v.copy(this.n.pose.p[1]).sub(s.p).setLength(48); } } });
  }
  get health() { return this.n ? clamp(this.n.hp / this.full, 0, 1) : 0; }
  private get hot() { return POWERS[this.type].hot; } private get glow() { return POWERS[this.type].glow; }

  arrive(at: Vector3): Npc {
    const { g } = this, n = g.combat.spawn('rival', at.x, at.z, RESPONSE); this.n = n; this.type = g.powers.type; const P = POWERS[this.type]; n.aware = 1; n.hp *= { easy: 0.75, normal: 1, hard: 1.35 }[g.settings.v.difficulty as string] ?? 1; this.full = n.hp; if (this.type === 'bone') n.scale *= 1.5;
    n.look.outfit = 'casual'; n.look.build = [1.34, 1.06, 1.36, 1.24]; const tone = new Color(P.skin[0]), k = 0.8 / Math.max(tone.r, tone.g, tone.b, 0.05); n.look.tone = tone.setRGB((tone.r * k) / 0.62, (tone.g * k) / 0.42, (tone.b * k) / 0.34); n.look.shirt = new Color(P.glow).multiplyScalar(0.16).addScalar(0.02); n.look.pants = new Color(0x24252b); n.look.hair = new Color(0xffffff).multiplyScalar(1.4);
    this.plan = 'go'; this.rest = 2.5; this.hop = 0; this.poise = POISE; this.step = this.chain = this.heldT = 0; this.load = null; n.go('chase'); this.travel(n); return n;
  }

  // ------------------------------------------------------------------ what he does next
  /** Runs instead of the ordinary thinking. False hands this frame back to it, for a punch or a stagger. */
  think(n: Npc, dt: number, d: number, dir: Vector3, dy: number): boolean {
    const { g } = this, { player: p, scaling: s } = g; n.r.awe = 0; n.dazed = 0; n.shocked = Math.min(n.shocked, 0.45); if (n.shocked > 0) { this.put(n); return false; } this.t += dt; this.rest -= dt; this.hop -= dt; this.aura(n, dt);
    if (n.leaving && this.plan !== 'exit') { this.plan = 'exit'; this.t = 0; n.go('leap'); this.put(n); }
    if (this.plan === 'exit') { if (this.t > 0.35) { n.vy = Math.min(60, n.vy + 120 * dt); n.pos.y += n.vy * dt; this.trail(n, dt); if (this.t > 2.4) n.gone = true; } else n.vy = 0; return true; }
    if (this.plan === 'travel') { this.fly(n, dt); return true; } if (this.plan === 'dash') { this.dash(n, dt); return true; } if (this.plan === 'cast') { this.cast(n, dt, d, dir); return true; } if (this.plan === 'quake') { this.quake(n, dt); return true; }
    if (n.state === 'attack' || n.state === 'stagger' || n.state === 'dodge') { this.was = n.state; return false; } if (this.was === 'attack' && n.state === 'chase') { this.was = ''; n.cool = ++this.chain % (this.type === 'pink' ? 5 : 3) ? 0.05 : 0.7 + Math.random() * 0.5; if (n.cool > 0.5 && Math.random() < 0.8) { this.rest = Math.min(this.rest, 0.3); this.travel(n, true); return true; } }
    if (n.state !== 'chase') n.go('chase'); const reach = 0.95 * n.scale + s.radius, near = Math.abs(dy) < 2.2 + s.height * 0.5, low = this.health, pinkish = this.type === 'pink';
    if (p.downed > 0) { g.ai.move(n, V(), 0, Math.atan2(-dir.x, -dir.z), dt); return true; }
    if (n.cool <= 0) {
      if (d < 22 && near && ((low < 0.67 && this.step < 1) || (low < 0.34 && this.step < 2))) { this.step++; this.begin('quake', n, 'leap'); g.bus.emit('enemyShout', { p: n.pos.clone(), pitch: 0.55 }); return true; }
      if (d < reach + 0.35 && near) { n.side = Math.random() < 0.5 ? 1 : -1; n.go('attack'); n.burst = 0; n.aim.set(0, 0, 0); g.combat.busy++; g.bus.emit('windup', { p: n.pose.p[PART.chest].clone(), kind: 'brute', wait: 0.55 }); return true; }
      if (this.rest <= 0 && n.seen && d > 6.5 && d < 60) { if (pinkish) { this.begin('dash', n, 'dodge'); this.off.copy(dir); return true; } this.volley = 0; this.begin('cast', n, this.type === 'blue' || this.type === 'steel' ? 'aim' : 'throw'); return true; }
    }
    if (this.hop <= 0 && (d > 17 || !near || !n.seen)) { this.travel(n); return true; }
    const tang = V(-dir.z * n.side, 0, dir.x * n.side), want = n.cool > 0.3 && d < 6 ? tang : d > reach - 0.1 ? dir.clone().addScaledVector(tang, 0.15) : V(); if (Math.random() < dt * 0.5) n.side *= -1; g.ai.move(n, want, d > 7 ? KINDS.rival.speed * (pinkish ? 1.9 : 1) : 6.5, Math.atan2(-dir.x, -dir.z), dt); if (d > 7) this.trail(n, dt * 0.5); return true;
  }
  private begin(plan: Plan, n: Npc, pose: Npc['state']) { this.plan = plan; this.t = 0; n.go(pose); n.vel.multiplyScalar(0.3); }
  private done(n: Npc, cool: number) { this.plan = 'go'; n.go('chase'); n.cool = cool; this.was = ''; }
  /** Whatever he was up to is over, because somebody hit him. */
  private put(n: Npc) { if (this.load) { this.load.held = false; this.load = null; } if (this.plan !== 'exit') this.plan = 'go'; n.cool = Math.max(n.cool, 0.3); }
  /** Does this blow take him off his feet? Otherwise it only shakes him. */
  gives(n: Npc, eff: number, dir: Vector3): boolean {
    const air = this.plan === 'travel' && n.t > 0.35; this.poise -= eff; if (this.poise <= 0 || (air && eff > 5) || eff > 20) { this.poise = POISE; this.put(n); return true; }
    n.flinch.addScaledVector(dir, eff * 0.5); if (eff > 3.5 && !air && this.plan !== 'quake' && n.state !== 'stagger') { this.put(n); n.side = Math.random() < 0.5 ? 1 : -1; n.go('stagger'); n.t = 0.14; } return false;
  }

  // ------------------------------------------------------------------ getting there
  /** Towards the hero, or clear of him to get room for something bigger. */
  private travel(n: Npc, off = false) {
    const { g } = this, p = g.player, to = p.pos.clone().addScaledVector(p.vel, 0.45), back = n.pos.clone().sub(to).setY(0); if (back.lengthSq() < 1) back.set(1, 0, 0); back.setLength(1.6 + g.scaling.radius); if (off) { const a = Math.atan2(back.z, back.x) + (Math.random() - 0.5) * 1.6; for (let k = 0; k < 7; k++) { const x = to.x + Math.cos(a + k * 0.9) * 14, z = to.z + Math.sin(a + k * 0.9) * 14; back.set(x - to.x, 0, z - to.z); if (!g.phys.ray(n.pos.clone().setY(n.pos.y + 3), V(x - n.pos.x, 0, z - n.pos.z).normalize(), 14, G.STATIC)) break; } } this.away = off; n.target.copy(to).add(back); n.hitDone = false; n.vy = 0; this.wall = 0; this.hop = 1.1; this.begin('travel', n, 'leap'); n.yaw = Math.atan2(back.x, back.z);
  }
  private fly(n: Npc, dt: number) {
    const { g } = this, p = g.player, T = this.type, up = n.t - 0.35; if (up < 0) { n.vel.multiplyScalar(0.8); if (Math.random() < dt * 40) this.gather(n, 0.5); return; }
    if (!n.hitDone) { // off the ground
      n.hitDone = true; if (this.away) n.target.y = g.ground.heightAt(n.target.x, n.target.z); const d = n.target.clone().sub(n.pos), flat = Math.hypot(d.x, d.z); g.fx.dust(n.pos, 6, 1.8, V(0, 0.5, 0), 'asphalt'); g.bus.emit('jump', { p: n.pos.clone(), power: 0.8 }); if (!n.high) g.ground.crater(n.pos.clone(), 1.4, 0.18);
      if (T === 'purple') { const q = g.combat.clear(n.target.x, n.target.z); this.flash(n.pose.p[1]); if (Math.abs(p.pos.y - q.y) < 2.5) n.pos.copy(q); else n.pos.copy(n.target).setY(p.pos.y + 0.3); n.high = n.pos.y > g.ground.heightAt(n.pos.x, n.pos.z) + 0.3; n.vel.set(0, 0, 0); this.flash(n.pos.clone().setY(n.pos.y + 1)); this.say(2, n.pos, 0.5); this.done(n, 0.4); return; }
      const time = clamp(flat / 30, 0.6, 2.3); n.vel.set(d.x / time, 0, d.z / time); n.vy = (this.arc * time) / 2 + d.y / time; n.high = false;
    }
    if (FLIERS.includes(T) && !this.away) { const to = p.pos.clone().setY(p.pos.y + 0.4).sub(n.pos), l = to.length(), v = to.setLength(clamp(l * 2, 16, 42)); if (up < 0.5) v.y = 18; n.vel.x += (v.x - n.vel.x) * Math.min(1, dt * 4); n.vel.z += (v.z - n.vel.z) * Math.min(1, dt * 4); n.vy += (v.y - n.vy) * Math.min(1, dt * 4); } else n.vy -= this.arc * dt;
    const v = V(n.vel.x, n.vy, n.vel.z), sp = v.length(), u = v.clone().divideScalar(sp || 1), c = n.pos.clone().setY(n.pos.y + 1); n.yaw = Math.atan2(-n.vel.x, -n.vel.z); this.trail(n, dt); this.wall -= dt;
    const h = g.phys.ray(c, u, 1.1 + sp * dt, G.STATIC), o = h?.owner?.type; if (h && (o === 'structure' || o === 'landmark') && this.wall <= 0 && !(u.y < -0.5 && h.n.y > 0.6)) { this.wall = 0.11; const at = c.clone().addScaledVector(u, h.t); g.destruct.strike(at, u, 1100000, false, 1.75); g.fx.dust(at, 5, 1.6, u.clone().multiplyScalar(2), 'concrete'); g.bus.emit('splat', { p: at, dir: u, strength: 1, speed: sp, material: 'concrete', through: true }); n.vel.multiplyScalar(0.9); }
    n.pos.addScaledVector(v, dt); const away = p.pos.clone().sub(n.pos), dist = Math.hypot(away.x, away.z); if (up > 0.25 && dist < 2 + g.scaling.radius && Math.abs(away.y) < 2.5 + g.scaling.height * 0.4 && !p.grounded) { this.slam(n, away, 1); n.vy = Math.min(n.vy, 0); if (FLIERS.includes(T)) { this.done(n, 0.9); n.high = true; } return; } // caught in the air
    const low = g.ground.heightAt(n.pos.x, n.pos.z), roof = n.vy < 0 ? g.phys.ray({ x: n.pos.x, y: n.pos.y + 1.2, z: n.pos.z }, { x: 0, y: -1, z: 0 }, 1.5 - n.vy * dt, G.STATIC) : null, floor = Math.max(low, roof ? n.pos.y + 1.2 - roof.t : low);
    if (up > 0.15 && n.vy < 0 && n.pos.y <= floor + 0.05) { n.pos.y = floor; n.high = floor > low + 0.3; this.land(n, Math.abs(n.vy)); } else if (up > 6) { n.high = true; this.done(n, 0.5); }
  }
  private land(n: Npc, hard: number) {
    const { g } = this, p = g.player, k = clamp(hard / 24, 0.4, 1.4); n.vel.set(0, 0, 0); n.vy = 0; g.fx.ring(n.pos, 3 + k * 3, 0.35); g.fx.dust(n.pos, 7, 2, V(0, 0.4, 0), 'asphalt'); if (!n.high) { g.ground.crater(n.pos.clone(), 1.6 + k, 0.2 + k * 0.2); g.props.blast(n.pos.clone(), 4 + k * 2, 4 * k, false); } g.bus.emit('impact', { p: n.pos.clone(), energy: 240000 * k, material: 'asphalt', byPlayer: false });
    const v = p.pos.clone().sub(n.pos); if (v.length() < 3.6 + g.scaling.radius) this.slam(n, v, 0.8); this.done(n, 0.35);
  }
  private slam(n: Npc, to: Vector3, k: number) { const { g } = this, v = to.clone().setY(0).normalize(); g.player.hurt(KINDS.rival.damage * k, v); g.combat.shove(v.clone().multiplyScalar((11 * k) / (1 + g.scaling.power)).setY(g.scaling.power < 1.4 ? 3 : 0)); this.flash(n.pose.p[PART.foreR]); this.say(1, n.pos, 0.8); }
  /** The fast one draws back, and then is where you were. */
  private dash(n: Npc, dt: number) {
    const { g } = this, p = g.player; if (this.t < 0.5) { n.t = 0.1; n.vel.multiplyScalar(0.7); this.gather(n, this.t * 2); if (this.t < 0.38) this.off.copy(p.pos).sub(n.pos).setY(0).normalize(); n.yaw = Math.atan2(-this.off.x, -this.off.z); return; } if (this.volley++ === 0 || this.t - dt < 0.5) { this.say(0, n.pos, 1); n.hitDone = false; n.go('charge'); }
    const go = 58 * dt, h = g.phys.ray(n.pos.clone().setY(n.pos.y + 1), this.off, go + 0.6, G.STATIC); if (h) { g.destruct.strike(n.pos.clone().setY(n.pos.y + 1).addScaledVector(this.off, h.t), this.off, 700000, false, 1.4); if (this.t > 0.6) this.t = 9; } const a = n.pos.clone(); n.pos.addScaledVector(this.off, go); n.vel.copy(this.off).multiplyScalar(20); n.pos.y = g.ragdolls.footing(n, dt); for (const y of [0.4, 1, 1.5]) g.glow.bolt(a.clone().setY(a.y + y), n.pos.clone().setY(n.pos.y + y), 0.05, this.glow, 0.3, 0.02);
    const v = p.pos.clone().sub(n.pos); if (!n.hitDone && Math.hypot(v.x, v.z) < 1.1 + g.scaling.radius && Math.abs(v.y) < 2.4) { n.hitDone = true; this.slam(n, this.off, 1); } if (this.t > 0.95) { this.volley = 0; this.rest = 2 + Math.random() * 2; n.vel.multiplyScalar(0.2); this.done(n, 0.3); }
  }

  // ------------------------------------------------------------------ your own power, pointed at you
  private hand(n: Npc) { const i = PART.foreR; return V(0.32 * n.scale, 0, 0).applyQuaternion(n.pose.q[i]).add(n.pose.p[i]); }
  private cast(n: Npc, dt: number, d: number, dir: Vector3) {
    const { g } = this, T = this.type, heavy = T === 'green' || T === 'bone' || T === 'amber', wind = heavy ? 1 : 0.7; n.vel.multiplyScalar(0.85); n.yaw = Math.atan2(-dir.x, -dir.z); if (!n.high) n.pos.y = g.ground.heightAt(n.pos.x, n.pos.z);
    if (this.t < wind) { n.t = Math.min(n.t, 0.27); const h = this.hand(n); if (heavy) this.lift(n, T, dt); else { this.gather(n, this.t / wind); g.glow.mote(h, V(), 0.06 + 0.22 * (this.t / wind), 0.05, 0.06, this.hot, this.glow, 0, 0); if (T === 'blue' && this.t > 0.15) g.combat.aimLine(n, this.t / wind); } return; }
    if (heavy) { if (this.load) this.hurl(n, this.load); this.load = null; if (n.t > 0.75) { this.rest = 2.6 + Math.random() * 2.4; this.done(n, 0.3); } return; }
    const many = { red: 3, blue: 1, purple: 5, steel: 4, ice: 3 }[T as string] ?? 1, gap = { red: 0.22, purple: 0.09, steel: 0.16, ice: 0.02 }[T as string] ?? 0.1; if (this.volley < many && this.t > wind + this.volley * gap) { this.fire(n, this.volley, many, d); this.volley++; n.t = T === 'steel' || T === 'blue' ? n.t : 0.3; } if (this.volley >= many && this.t > wind + many * gap + 0.35) { this.rest = 2.2 + Math.random() * 2.2; this.done(n, 0.25); }
  }
  private fire(n: Npc, i: number, many: number, d: number) {
    const { g } = this, p = g.player, T = this.type, from = this.hand(n), sp = { red: 30, blue: 85, purple: 20, steel: 46, ice: 42 }[T as string] ?? 32, to = p.pos.clone().setY(p.pos.y + g.scaling.height * 0.62).addScaledVector(p.vel, Math.min(1, d / sp) * 0.7), v = to.sub(from).normalize(), side = V(-v.z, 0, v.x), off = i - (many - 1) / 2; if (T === 'ice') v.addScaledVector(side, off * 0.11).normalize(); if (T === 'purple') v.addScaledVector(side, off * 0.5).add(V(0, 0.45 + (i % 2) * 0.25, 0)).normalize(); if (T === 'red' || T === 'steel') v.add(V((Math.random() - 0.5) * 0.05, (Math.random() - 0.3) * 0.04, (Math.random() - 0.5) * 0.05)).normalize();
    this.shots.push({ p: from, v: v.multiplyScalar(sp), t: 3.5, home: T === 'purple' ? 2.4 : 0, dmg: KINDS.rival.damage * ({ red: 0.7, blue: 1, purple: 0.4, steel: 0.45, ice: 0.7 }[T as string] ?? 0.8), size: T === 'red' ? 0.34 : 0.2, back: false }); g.glow.burst(from, 6, 5, 0.1, 0.2, this.hot, this.glow); this.say(0, from, 0.8);
  }
  /** Something heavy goes up over his head: whatever stands nearby, or a piece of the street. */
  private lift(n: Npc, T: PowerType, dt: number) {
    const { g } = this, over = n.pos.clone().setY(n.pos.y + 2.9 * n.scale); if (!this.load) { let best: Prop | null = null, bd = T === 'amber' ? 22 : 7; for (const q of g.props.near(n.pos, bd)) { const l = q.pos.distanceTo(n.pos); if (!q.held && !q.type.limb && q.armor <= 0 && !q.burning && q.type.mass > 250 && q.type.mass < 4200 && l < bd) { bd = l; best = q; } } if (!best) { best = g.props.spawn('boulder', over.x, n.pos.y + 0.4, over.z, Math.random() * 6); if (!n.high) g.ground.crater(n.pos.clone(), 1.8, 0.35); g.fx.dust(n.pos, 6, 1.5, V(0, 0.6, 0), 'asphalt'); } g.props.loosen(best); best.held = false; this.load = best; if (T === 'amber') this.say(0, n.pos, 1); }
    const q = this.load, b = q.body; if (q.gone || q.held || !b) { this.load = null; this.t = Math.min(this.t, 0.3); return; } const v = over.setY(over.y + q.type.half[1]).sub(q.pos); b.setLinvel(v.multiplyScalar(Math.min(9, 0.35 / dt)), true); b.setAngvel({ x: 0, y: 0.6, z: 0 }, true); if (T === 'amber') g.glow.bolt(this.hand(n), q.pos, 0.06, this.glow, dt * 1.95, 0.01); else if (T === 'bone' && (q.size ?? 1) < 1.9 && Math.max(...q.type.half) < 2.6 && this.t > 0.5) { g.props.resize(q, 2); this.flash(q.pos); }
  }
  private hurl(n: Npc, q: Prop) { const { g } = this, p = g.player, b = q.body; if (!b || q.gone) return; const to = p.pos.clone().setY(p.pos.y + g.scaling.height * 0.55), t = clamp(to.distanceTo(q.pos) / 36, 0.35, 1.9), d = to.addScaledVector(p.vel, t * 0.6).sub(q.pos); b.setLinvel({ x: d.x / t, y: d.y / t + (g.phys.gravity * t) / 2, z: d.z / t }, true); b.setAngvel({ x: 3, y: 2, z: 4 }, true); g.combat.missiles.push({ prop: q, age: 0, dmg: 22, r: Math.min(1.5, Math.max(...q.type.half) * 0.7) }); this.say(0, n.pos, 1); g.bus.emit('enemyShout', { p: n.pos.clone(), pitch: 0.7 }); }
  /** A breath, a glow you can read, and then the whole street jumps. Be off the ground when it does. */
  private quake(n: Npc, dt: number) {
    const { g } = this, p = g.player, R = 17, W = 1.15; if (this.t < W) { n.t = Math.min(n.t, 0.3); n.vel.multiplyScalar(0.7); this.gather(n, 1 + this.t); if (Math.floor(this.t / 0.3) !== Math.floor((this.t - dt) / 0.3)) g.fx.ring(n.pos, R * (this.t / W), 0.3); return; }
    const at = n.pos.clone(), v = p.pos.clone().sub(at), d = v.length(); g.shock(at, R, 7, 'slam', false); g.fx.dust(at, 12, 3, V(0, 0.8, 0), 'asphalt'); g.fx.roll(at, 2, 12, 16, 2, 'asphalt', 0.5); this.say(2, at, 1); g.props.blast(at, R * 0.7, 9, false); g.destruct.shatterGlass(at, R, 18); g.glow.burst(at.clone().setY(at.y + 1), g.perf.tier ? 50 : 28, 20, 0.3, 0.6, this.hot, this.glow); if (!n.high) { g.ground.crater(at.clone(), 3, 0.7); for (let i = 0; i < 5; i++) g.ground.fissure(at.clone(), V(Math.cos(i * 1.257), 0, Math.sin(i * 1.257)), R * 0.8, 0.8); }
    for (let i = 0; i < 6; i++) { const u = V(Math.cos(i * 1.047), 0.05, Math.sin(i * 1.047)), h = g.phys.ray(at.clone().setY(at.y + 1.5), u, R * 0.8, G.STATIC); if (h && h.owner?.type !== 'ground') g.destruct.strike(at.clone().setY(at.y + 1.5).addScaledVector(u, h.t), u, 900000, false, 1.8); } if (this.type === 'ice') g.powers.ices.winter(at, 15); if (this.type === 'red') for (let i = 0; i < 6; i++) g.powers.fire.light(at.clone().add(V(Math.cos(i) * 6, 0.2, Math.sin(i) * 6)), UP, 1.4); if (this.type === 'blue') for (let i = 0; i < 4; i++) g.glow.bolt(at.clone().add(V((Math.random() - 0.5) * 30, 70, (Math.random() - 0.5) * 30)), at.clone().add(V((Math.random() - 0.5) * 12, 0, (Math.random() - 0.5) * 12)), 0.4, this.glow, 0.35, 0.12);
    if (d < R && p.pos.y - at.y < 1.3 && p.grounded) { g.player.hurt(30 * (1 - (0.6 * d) / R), v.setY(0).normalize()); g.combat.shove(v.clone().multiplyScalar(9 / (1 + g.scaling.power)).setY(4)); } this.done(n, 1);
  }

  // ------------------------------------------------------------------ looks and sound
  private say(i: number, p: Vector3, k: number) { this.g.bus.emit('power', { kind: SAY[this.type][i], p: p.clone(), k }); }
  private flash(p: Vector3) { this.g.glow.burst(p, 16, 8, 0.14, 0.35, this.hot, this.glow); }
  private gather(n: Npc, k: number) { const h = this.plan === 'quake' ? n.pose.p[1] : this.hand(n), o = V(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(0.8 + k); if (Math.random() < 0.7) this.g.glow.mote(h.clone().add(o), o.multiplyScalar(-3.2), 0.09, 0.02, 0.3, this.hot, this.glow, 0, 0); }
  private trail(n: Npc, dt: number) { const c = n.pose.p[0]; if (Math.random() < dt * 45) { if (this.type === 'red') this.g.glow.flame(c.clone(), 0.5); else this.g.glow.mote(c.clone().add(V((Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.5)), V(), 0.16, 0.02, 0.5, this.hot, this.glow); } }
  private aura(n: Npc, dt: number) {
    const { glow } = this.g, q = n.pose.q[PART.head], e = n.pose.p[PART.head]; for (const x of [-0.033, 0.033]) glow.mote(V(x, 0.125, -0.118).multiplyScalar(n.scale).applyQuaternion(q).add(e), V(), 0.021 * n.scale, 0.021 * n.scale, dt * 1.95, this.hot, this.glow, 0, 0);
    if (Math.random() < dt * 16) { const h = n.pose.p[Math.random() < 0.5 ? PART.foreL : PART.foreR]; if (this.type === 'red') glow.flame(h.clone(), 0.22); else if (this.type === 'blue') glow.bolt(h, h.clone().add(V(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5)), 0.012, this.glow, 0.12, 0.3); else glow.mote(h.clone(), V(0, 0.3, 0), 0.03, 0.006, 0.5, this.hot, this.glow); }
  }

  // ------------------------------------------------------------------ every frame
  update(dt: number) {
    const { g } = this, n = this.n; this.fly2(dt); if (!n) return; if (n.gone) { this.n = null; if (this.load) { this.load.held = false; this.load = null; } return; } if (n.ragdoll || n.state === 'getup') { n.blend = Math.min(n.blend, 0.5); if (this.plan !== 'exit') this.plan = 'go'; this.was = ''; if (n.ragdoll && n.state !== 'ko' && n.t > 0.9 && n.ragdoll.onFloor) n.ragdoll.rest = Math.max(n.ragdoll.rest, 0.56); if (n.state !== 'ko') this.aura(n, dt); }
    n.ice = Math.min(n.ice, 1.6); n.burn = Math.min(n.burn, 2); const held = [0, 1].some((i) => g.interact.held(i)?.ref === n); this.heldT = held ? this.heldT + dt : 0;
    if (this.heldT > 2.2 && n.state !== 'ko') { this.heldT = 0; g.interact.forget(n); g.powers.lines.become(false); const v = n.pos.clone().sub(g.player.pos).setY(0).normalize(); this.flash(n.pose.p[1]); g.fx.ring(n.pose.p[1], 5, 0.3); this.say(2, n.pos, 0.6); g.combat.knock(n, v.multiplyScalar(9).setY(7)); g.haptics.pulse('both', 1, 150); } // nobody holds him for long
    if (!n.ko && !n.ragdoll && !n.leaving && n.pos.distanceTo(g.player.pos) > 130 && this.plan !== 'travel') { const q = g.response.spot(70); n.pos.copy(q); n.high = false; this.travel(n); } if (n.state !== 'ragdoll') this.poise = Math.min(POISE, this.poise + dt * 3);
  }
  private fly2(dt: number) {
    const { g } = this, p = g.player; for (let i = this.shots.length - 1; i >= 0; i--) {
      const s = this.shots[i], n = this.n; s.t -= dt; if (s.home > 0) { s.home -= dt; const aim = s.back ? n?.pose.p[1] : p.pos.clone().setY(p.pos.y + g.scaling.height * 0.6); if (aim) { const sp = s.v.length() + (s.back ? 0 : 7 * dt), w = aim.clone().sub(s.p).normalize(); s.v.normalize().lerp(w, Math.min(1, dt * (s.back ? 12 : 2.6))).setLength(sp); } }
      const sp = s.v.length(), d = s.v.clone().divideScalar(sp || 1), len = sp * dt, h = g.phys.ray(s.p, d, len, G.STATIC | G.PROP), at = s.p.clone().addScaledVector(d, h ? h.t : len), chest = p.pos.clone().setY(clamp(at.y, p.pos.y, p.pos.y + g.scaling.height)), rel = chest.clone().sub(s.p), along = clamp(rel.dot(d), 0, h ? h.t : len), miss = rel.addScaledVector(d, -along).length(); let end = !!h || s.t <= 0;
      if (!s.back && miss < g.scaling.radius + s.size) { end = true; p.hurt(s.dmg, d); if (this.type === 'ice') p.vel.multiplyScalar(0.4); } else if (s.back && n && n.pose.p[1].distanceTo(at) < 1.3 * n.scale) { end = true; g.combat.struck(n, d.clone().setY(0.3).normalize(), 34, at, true); }
      s.p.copy(at); const tail = at.clone().addScaledVector(d, -Math.min(2.4, sp * 0.035)); g.glow.bolt(tail, at, s.size * 0.5, this.glow, dt * 1.95, this.type === 'blue' ? 0.12 : 0); g.glow.mote(at, V(), s.size * 1.6, s.size, dt * 1.95, this.hot, this.glow, 0, 0); if (this.type === 'red') g.glow.flame(at.clone(), s.size * 1.5); else if (Math.random() < dt * 40) g.glow.mote(at.clone(), V(), s.size * 0.6, 0.02, 0.4, this.hot, this.glow);
      if (!end) continue; this.shots.splice(i, 1); if (s.t <= 0 && !h) continue; g.glow.burst(at, 12, 9, s.size * 0.8, 0.35, this.hot, this.glow); g.fx.ring(at, 2, 0.2); this.say(1, at, 0.7); const o = h?.owner; if (!o) continue; if (o.type === 'prop') g.props.hit(o.ref, at, d, 60000, s.back); else if (o.type === 'ground') { g.ground.crater(at, 1.1, 0.16); if (this.type === 'ice') g.powers.ices.sheet(at, 2); } else if (o.type === 'structure' || o.type === 'landmark') g.destruct.strike(at, d, 300000, s.back, 0.9); if (this.type === 'red' && h) g.powers.fire.light(at, h.n, 0.9, o.type === 'structure' ? o.ref : null);
    }
  }
  /** For the line on the display: how much of him is left, in tenths. */
  get left() { return Math.ceil(this.health * 10) * 10; }
}
