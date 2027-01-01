import { Quaternion, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { UP, V, clamp, damp, wrapAngle } from '../core/util';
import { G } from '../physics/PhysicsSystem';
import type { Prop } from '../city/PropSystem';
import { BASE } from '../world/Terrain';
import { SITES } from '../world/Atlas';
import { Walker, flyDrone } from './Machines';
import { Giant } from './Giant';

export interface Unit { kind: 'tank' | 'heli' | 'drone' | 'walker' | 'giant'; body: Prop; top: Prop | null; walker?: Walker | Giant; seed: number; dodge: number; yaw: number; aim: number; v: number; cool: number; burst: number; t: number; side: number; home: boolean; alt: number; vel: Vector3; dead: boolean; gun: number; leaving?: boolean;
  /** Line of sight: seconds without it, the last answer, and when to ask again. */
  blind: number; open?: boolean; look?: number }
interface Shell { p: Vector3; v: Vector3; r: number; dmg: number; age: number; mine: boolean; rocket: boolean }

/** Tanks and helicopters: they guard the desert base, and the response system calls them in at its highest levels. */
const HALDEN = SITES.find((s) => s.kind === 'airbase')!;
/** Places with crews of their own, and where their tanks stand. */
export const BASES = [{ x: BASE.x, z: BASE.z, r: 230, tanks: [[-70, 30], [-40, -60], [10, 86]] }, { x: HALDEN.x, z: HALDEN.z, r: 290, tanks: [[-60, 40], [20, 60], [90, 30]] }];
export class Military {
  readonly units: Unit[] = []; readonly shells: Shell[] = []; private base = 0; downed = 0;
  constructor(private g: Game) {}

  spawn(kind: Unit['kind'], x: number, z: number, home = false): Unit {
    if (kind === 'drone' || kind === 'walker' || kind === 'giant') {
      const y = this.g.ground.heightAt(x, z), drone = kind === 'drone', body = this.g.props.spawn(drone ? 'drone' : kind === 'giant' ? 'giantcore' : 'mechhull', x, drone ? y + 14 : kind === 'giant' ? y - 14 : y + 4, z); body.driven = true; body.armor = drone ? 900 : kind === 'giant' ? 2200000 : 1300000; if (drone) body.explosive = true;
      const u: Unit = { kind, body, top: null, seed: Unique++, dodge: 0, yaw: 0, aim: 0, v: 0, cool: 2 + Math.random() * 2, burst: 0, t: Math.random() * 9, side: Math.random() < 0.5 ? 1 : -1, home, alt: 0, vel: V(), dead: false, gun: 0, blind: 0 }; if (!drone) u.walker = kind === 'giant' ? new Giant(this.g, u) : new Walker(this.g, u); this.units.push(u); return u;
    }
    const { props, ground } = this.g, y = ground.heightAt(x, z), heli = kind === 'heli', alt = heli ? y + 26 : y;
    const body = props.spawn(heli ? 'helicopter' : 'battletank', x, alt, z), top = props.spawn(heli ? 'rotor' : 'turret', x, alt + 1.6, z); body.driven = top.driven = true; body.armor = heli ? 60000 : 420000;
    const u: Unit = { kind, body, top, seed: Unique++, dodge: 0, yaw: 0, aim: 0, v: 0, cool: 2.5 + Math.random() * 2, burst: 0, t: Math.random() * 9, side: Math.random() < 0.5 ? 1 : -1, home, alt, vel: V(), dead: false, gun: 0, blind: 0 };
    this.units.push(u); return u;
  }
  /** Whether the gunner can see the hero. Without that he holds his fire and looks for a better place. */
  private clear(u: Unit, mid: Vector3, dt: number) {
    u.look = (u.look ?? 0) - dt; if (u.look <= 0) { u.look = 0.25 + Math.random() * 0.1; const m = this.muzzle(u), v = mid.clone().sub(m), l = v.length(), h = this.g.phys.ray(m, v.divideScalar(l), Math.max(0.1, l - this.g.scaling.radius - 0.5), G.STATIC); u.open = !h; }
    u.blind = u.open ? 0 : u.blind + dt; return !!u.open;
  }
  get alive() { return this.units.filter((u) => !u.dead).length; }

  private remove(u: Unit) { const { props } = this.g; for (const p of [u.body, u.top, ...(u.walker?.parts ?? [])]) if (p && !p.gone && (p.driven || p === u.body)) props.remove(p); }
  /** The hull no longer obeys its driver: it was wrecked, lifted or thrown. */
  private lose(u: Unit) {
    u.dead = true; this.downed++; const { props } = this.g, b = u.body;
    if (u.kind === 'drone') { if (!b.gone) { const k = props.loosen(b); k.setLinvel({ x: u.vel.x * 0.6, y: 1, z: u.vel.z * 0.6 }, true); k.setAngvel({ x: 7, y: 14 * u.side, z: 5 }, true); } this.g.glow.burst(b.pos, 10, 6, 0.25, 0.35, 0xffe6a0, 0xff6a1a); this.g.combat.kos++; this.g.bus.emit('ko', { kind: 'drone' }); this.g.transform.addRage(0.03); return; }
    if (u.kind === 'giant') { this.crumble(u); return; }
    if (u.walker) {
      for (const q of u.walker.parts) if (q.driven && !q.gone) { const k = props.loosen(q), d = q.pos.clone().sub(b.pos).normalize(); k.setLinvel({ x: u.vel.x + d.x * 2, y: 1, z: u.vel.z + d.z * 2 }, true); }
      if (!b.gone) { const f = V(-Math.sin(u.yaw), 0, -Math.cos(u.yaw)), k = props.loosen(b); k.setLinvel({ x: f.x * 2, y: 0, z: f.z * 2 }, true); k.setAngvel({ x: -f.z * 0.9, y: 0.2, z: f.x * 0.9 }, true); this.g.fx.explosion(b.pos.clone(), 6); this.g.bus.emit('explosion', { p: b.pos.clone(), r: 6 }); this.g.powers.fire.light(b.pos, UP, 2, null, b); }
      this.g.combat.awe(b.pos, 60, 0.9); this.g.combat.kos++; this.g.bus.emit('ko', { kind: 'walker' }); this.g.transform.addRage(0.4); this.g.bus.emit('toast', { text: 'WALKER DESTROYED', sub: 'It took everything they had' }); for (const n of this.g.combat.npcs) if (n.hostile && !n.down && n.pos.distanceTo(b.pos) < 60) n.go('flee'); return;
    }
    if (u.top && !u.top.gone) { const t = props.loosen(u.top); if (u.kind === 'tank') t.setLinvel({ x: u.vel.x + (Math.random() - 0.5) * 5, y: 8, z: u.vel.z + (Math.random() - 0.5) * 5 }, true); else { t.setLinvel({ x: u.vel.x, y: 5, z: u.vel.z }, true); t.setAngvel({ x: 1, y: 24, z: 2 }, true); } }
    if (u.kind === 'heli' && !b.gone) { b.explosive = true; if (!b.held) { const k = props.loosen(b); k.setLinvel({ x: u.vel.x, y: Math.min(u.vel.y, 0), z: u.vel.z }, true); k.setAngvel({ x: 0.6, y: 5 * u.side, z: 0.8 }, true); if (!b.burning) b.burning = 3.4; } }
    this.g.combat.kos++; this.g.bus.emit('ko', { kind: u.kind }); this.g.transform.addRage(0.12); this.g.bus.emit('toast', { text: u.kind === 'tank' ? 'TANK WRECKED' : 'HELICOPTER DOWN' });
  }
  /** The heart of it goes, and everything it held together comes down. */
  private crumble(u: Unit) {
    const { g } = this, { props } = g, c = u.body.pos.clone(); for (const q of [u.body, ...u.walker!.parts]) if (q.driven && !q.gone) { const k = props.loosen(q), d = q.pos.clone().sub(c), l = d.length() || 1; k.setLinvel({ x: u.vel.x * 0.4 + (d.x / l) * 6, y: 3 + Math.random() * 5, z: u.vel.z * 0.4 + (d.z / l) * 6 }, true); k.setAngvel({ x: Math.random() * 3 - 1.5, y: Math.random() * 2 - 1, z: Math.random() * 3 - 1.5 }, true); }
    g.fx.explosion(c, 11); g.bus.emit('explosion', { p: c.clone(), r: 11 }); g.glow.burst(c, 70, 20, 0.16, 1.6, 0xffd9a0, 0xff4a12); g.fx.dust(c, 26, 5, V(0, 1.4, 0), 'concrete'); g.fx.chips(c, V(0, 12, 0), 40, 0.4, 'concrete', 3); g.fx.ring(c.clone().setY(g.ground.heightAt(c.x, c.z)), 30, 0.9); g.destruct.shatterGlass(c, 34, 40); g.bus.emit('power', { kind: 'giantDie', p: c, k: 1 });
    g.combat.awe(c, 90, 1); g.combat.kos++; g.bus.emit('ko', { kind: 'giant' }); g.transform.addRage(0.6); g.haptics.pulse('both', 1, 400); g.bus.emit('toast', { text: 'BEDROCK BROKEN', sub: 'It goes back to being the ground' }); for (const n of g.combat.npcs) if (n.hostile && !n.down && n.pos.distanceTo(c) < 80) n.go('flee');
  }
  private muzzle(u: Unit) { const f = V(-Math.sin(u.aim), 0, -Math.cos(u.aim)); return u.kind === 'tank' ? u.top!.pos.clone().addScaledVector(f, 6.4).add(V(0, 0.05, 0)) : u.body.pos.clone().addScaledVector(f, 2.6).add(V(Math.cos(u.aim) * 2 * u.side, -0.4, -Math.sin(u.aim) * 2 * u.side)); }
  fire(from: Vector3, v: Vector3, r: number, dmg: number, rocket: boolean) { this.shells.push({ p: from.clone(), v: v.clone(), r, dmg, age: 0, mine: false, rocket }); this.g.bus.emit(rocket ? 'rocket' : 'shell', { p: from.clone() }); this.g.fx.dust(from, 3, rocket ? 0.7 : 1.3, v.clone().normalize().multiplyScalar(rocket ? -1 : 2), 'metal', 0xffc27a, 0.8); }
  private burst(s: Shell, dir: Vector3) {
    const { g } = this, p = s.p, d = g.player.pos.clone().setY(g.player.pos.y + g.scaling.height * 0.5).distanceTo(p);
    g.fx.explosion(p, s.r); g.bus.emit('explosion', { p: p.clone(), r: s.r }); g.destruct.strike(p, dir, s.r * 40000, s.mine, s.r * (s.rocket ? 0.4 : 0.85)); if (p.y - g.ground.heightAt(p.x, p.z) < 2) g.ground.crater(p, s.r * 0.45, 0.35);
    g.props.blast(p, s.r * 1.3, s.r * 1.6, true); g.combat.blast(p, s.r * 1.2, s.r * 1.7);
    g.coop.splash(p, s.r, s.dmg, s.mine); if (d < s.r + g.scaling.height * 0.4 && !s.mine) { const k = g.player.pos.clone().sub(p).setY(0).normalize(); g.player.hurt(s.dmg, k); 
g.combat.shove(k.multiplyScalar(7 / (1 + g.scaling.power))); 
}
  }
  /** A shock front turns shells around and shakes anything that flies. */
  clap(inside: (p: Vector3) => number, d: Vector3, push: number, seen: Set<unknown>) { for (const s of this.shells) if (!seen.has(s) && inside(s.p) >= 0) { seen.add(s); s.mine = true; s.age = 0; s.v.reflect(d).lerp(d.clone().multiplyScalar(s.v.length()), 0.8).setLength(60 + push * 2); } }

  update(dt: number) { const u = this.units.find((q) => !q.dead); this.g.coop.asPrey(u ? u.body.pos : this.g.player.pos, () => this.drive(dt)); }
  private drive(dt: number) {
    const { g } = this, p = g.player, s = g.scaling, mid = p.pos.clone().setY(p.pos.y + s.height * 0.6);
    this.director(dt);
    for (let i = this.units.length - 1; i >= 0; i--) {
      const u = this.units[i], b = u.body; if (u.dead) { if (b.gone || b.pos.distanceTo(p.pos) > 260) { this.units.splice(i, 1); } continue; }
      if (b.gone || !b.driven || (u.walker && !u.walker.whole)) { this.lose(u); continue; }
      u.t += dt; u.cool -= dt; const to = mid.clone().sub(b.pos), flat = Math.hypot(to.x, to.z), bear = Math.atan2(-to.x, -to.z);
      if (u.leaving) u.gun = 0, u.burst += dt; if (flat > (u.home ? 420 : u.leaving ? 170 : 300) || (u.leaving && u.burst > 14 && flat > 40 && (to.dot(p.gaze) > 0 || !g.combat.sees(b.pos)))) { this.remove(u); this.units.splice(i, 1); continue; }
      if (u.kind === 'drone' || u.walker) { if (u.walker) u.walker.update(dt, mid); else flyDrone(u, dt, g, mid); for (const q of [b, ...(u.walker?.parts ?? [])]) if (q.driven) { if (q.body) { q.body.setNextKinematicTranslation(q.pos); q.body.setNextKinematicRotation(q.quat); } g.props.relocate(q); } continue; }
      const top = u.top!;
      const seen = flat < 130 && p.downed <= 0 && !u.leaving && this.clear(u, mid, dt);
      if (u.kind === 'tank') {
        const want = u.leaving ? -1 : flat > 46 || (u.blind > 2.5 && flat > 14) ? 1 : flat < 20 ? -0.8 : 0; let turn = wrapAngle(bear + (want === 0 ? u.side * 1.2 : 0) - u.yaw), f = V(-Math.sin(u.yaw), 0, -Math.cos(u.yaw));
        const o = b.pos.clone().setY(b.pos.y + 0.7), fw = f.clone().multiplyScalar(want < 0 ? -1 : 1), wall = g.phys.ray(o, fw, 7.5, G.STATIC); if (wall && wall.owner?.type !== 'ground') { turn = u.side * 1.4; }
        u.yaw += clamp(turn, -1, 1) * dt * 0.75; const go = wall && wall.owner?.type !== 'ground' && wall.t < 4.6 ? -1.5 * Math.sign(want || 1) : (want || 0.25) * 8.5 * Math.max(0.15, Math.cos(want ? turn : 0)); u.v += (go - u.v) * damp(1.6, dt);
        f = V(-Math.sin(u.yaw), 0, -Math.cos(u.yaw)); const x = b.pos.x + f.x * u.v * dt, z = b.pos.z + f.z * u.v * dt, gy = g.ground.heightAt(x, z); u.vel.copy(f).multiplyScalar(u.v);
        if (gy > -1) { const a = V(x, gy, z).addScaledVector(f, 2.6), c = V(x, gy, z).addScaledVector(f, -2.6), r = V(-f.z, 0, f.x), l = V(x, 0, z).addScaledVector(r, -1.6), q = V(x, 0, z).addScaledVector(r, 1.6); const F = V(f.x * 5.2, g.ground.heightAt(a.x, a.z) - g.ground.heightAt(c.x, c.z), f.z * 5.2).normalize(), R = V(r.x * 3.2, g.ground.heightAt(q.x, q.z) - g.ground.heightAt(l.x, l.z), r.z * 3.2).normalize(), N = R.clone().cross(F).normalize(); const tilt = new Quaternion().setFromUnitVectors(UP, N).multiply(new Quaternion().setFromAxisAngle(UP, u.yaw)); b.quat.slerp(tilt, damp(7, dt)); b.pos.set(x, b.pos.y + (gy + b.type.cy - b.pos.y) * damp(12, dt), z); }
        u.aim += clamp(wrapAngle(bear - u.aim), -1.1 * dt, 1.1 * dt); top.quat.setFromAxisAngle(UP, u.aim); top.pos.copy(b.pos).add(V(0, 0.76 + top.type.cy, 0).applyQuaternion(b.quat)).addScaledVector(V(-Math.sin(u.aim), 0, -Math.cos(u.aim)), -0.35 * clamp(u.gun * 3, 0, 1)); u.gun = Math.max(0, u.gun - dt);
        if (seen && u.cool < 0 && Math.abs(wrapAngle(bear - u.aim)) < 0.05) { u.cool = 4 + Math.random() * 2.5; u.gun = 0.4; const m = this.muzzle(u), T = mid.clone().addScaledVector(p.vel, clamp(flat / 75, 0, 1) * 0.8), d = T.sub(m), t = d.length() / 75; this.fire(m, d.divideScalar(t).add(V(0, 4.5 * t, 0)), 5, 30, false); }
      } else {
        // Circle, bank, dive in for a run, climb away
        const R = u.leaving ? 400 : 34 + Math.sin(u.t * 0.5) * 12, a = Math.atan2(b.pos.z - p.pos.z, b.pos.x - p.pos.x) + (u.leaving ? 0 : u.side * 0.5), floor = g.ground.heightAt(b.pos.x, b.pos.z), T = V(p.pos.x + Math.cos(a) * R, Math.max(floor + 14, p.pos.y + 15 + Math.sin(u.t * 0.7) * 6), p.pos.z + Math.sin(a) * R), acc = T.sub(b.pos).clampLength(0, 22).sub(u.vel).clampLength(0, 15);
        const f0 = u.vel.clone().setY(0), l = f0.length(); if (l > 3) { const h = g.phys.ray(b.pos, f0.divideScalar(l), 24, G.STATIC); if (h) acc.y += 26 * (1 - h.t / 24); }
        u.vel.addScaledVector(acc, dt); b.pos.addScaledVector(u.vel, dt); u.yaw += wrapAngle(bear - u.yaw) * damp(2, dt); u.aim = u.yaw;
        const loc = u.vel.clone().applyAxisAngle(UP, -u.yaw), q = new Quaternion().setFromAxisAngle(UP, u.yaw).multiply(new Quaternion().setFromAxisAngle(V(1, 0, 0), clamp(loc.z * 0.022, -0.35, 0.3))).multiply(new Quaternion().setFromAxisAngle(V(0, 0, 1), clamp(-loc.x * 0.028, -0.5, 0.5))); b.quat.slerp(q, damp(4, dt));
        top.pos.copy(b.pos).add(V(0, 2.05, -0.3).applyQuaternion(b.quat)); top.quat.copy(b.quat).multiply(new Quaternion().setFromAxisAngle(UP, (u.t * 31) % 6.283));
        if (seen && u.cool < 0) { u.burst += dt; const m = this.muzzle(u), d = mid.clone().sub(m), L = d.length(); d.divideScalar(L);
          if (u.burst < 1.3) { u.gun -= dt; if (u.gun <= 0) { u.gun = 0.11; g.combat.tracer(m, d.clone().add(V((Math.random() - 0.5) * 0.05, (Math.random() - 0.5) * 0.05, (Math.random() - 0.5) * 0.05)).normalize(), 2.4); } }
          else { this.fire(m, d.multiplyScalar(46), 4, 22, true); u.side *= -1; this.fire(this.muzzle(u), mid.clone().sub(m).normalize().multiplyScalar(44), 4, 22, true); u.cool = 4 + Math.random() * 3; u.burst = 0; } }
      }
      for (const q of [b, top]) { if (q.body) { q.body.setNextKinematicTranslation(q.pos); q.body.setNextKinematicRotation(q.quat); } g.props.relocate(q); }
    }
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const m = this.shells[i]; m.age += dt; if (!m.rocket) m.v.y -= 9 * dt; else if (!m.mine && m.age < 1.2) m.v.lerp(mid.clone().sub(m.p).setLength(m.v.length()), damp(1.1, dt));
      const l = m.v.length(), step = l * dt, d = m.v.clone().divideScalar(l), h = m.age > 0.05 ? g.phys.ray(m.p, d, step + 0.3, G.STATIC | G.PROP | G.NPC) : null; g.combat.line(m.p, m.p.clone().addScaledVector(d, -Math.min(5, l * 0.05)));
      const near = m.mine ? this.units.find((u) => !u.dead && u.body.pos.distanceTo(m.p) < 4.5) : undefined, rel = mid.clone().sub(m.p), me = !m.mine && Math.hypot(rel.x, rel.z) < s.radius + 0.5 && Math.abs(rel.y) < s.height * 0.6;
      if (h || me || near || m.age > 5) { this.shells.splice(i, 1); if (h) m.p.addScaledVector(d, h.t); if (near) g.props.hit(near.body, m.p, d, 500000, true); this.burst(m, d); continue; }
      m.p.addScaledVector(m.v, dt); if (Math.random() < dt * (m.rocket ? 40 : 14)) g.fx.dust(m.p, 1, 0.35, V(), 'concrete', 0xd8d4cc, 0.5);
    }
  }
  private director(dt: number) {
    const { g } = this, p = g.player.pos; if (g.coop.follows) return; const at = BASES.find((b) => Math.hypot(p.x - b.x, p.z - b.z) < b.r); this.base -= dt; if (g.response.peaceful || g.response.baseAlert <= 0) return;
    if (!at || this.base > 0 || this.alive > 0) return; const lim = g.perf.tier ? 6 : 4; this.base = 75;
    for (const [x, z] of at.tanks) if (this.alive < lim - 1) this.spawn('tank', at.x + x, at.z + z, true); this.spawn('heli', at.x + 60, at.z - 40, true); if (g.perf.tier) this.spawn('heli', at.x + 70, at.z + 60, true); g.bus.emit('toast', { text: 'THE BASE IS AWAKE', sub: 'Clap shells back at them' });
  }
}
let Unique = 1;
