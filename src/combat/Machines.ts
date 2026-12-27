import { Matrix4, Quaternion, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { UP, V, clamp, damp, smooth, wrapAngle } from '../core/util';
import { G } from '../physics/PhysicsSystem';
import type { Prop } from '../city/PropSystem';
import type { Unit } from './Military';

const mat = new Matrix4();
/** Turns a limb whose model hangs along -Y so that it runs from a to b, with its front near `front`. */
function along(a: Vector3, b: Vector3, front: Vector3, out: Quaternion) {
  const y = a.clone().sub(b).normalize(), z = front.clone().negate(), x = y.clone().cross(z).normalize(); z.crossVectors(x, y); return out.setFromRotationMatrix(mat.makeBasis(x, y, z));
}
/** Puts a driven part's model origin at a point. */
const put = (p: Prop, at: Vector3, q: Quaternion) => { p.quat.copy(q); p.pos.set(0, p.type.cy, 0).applyQuaternion(q).add(at); };

/** Small, quick and fragile. They circle in a loose swarm, light you up with a thin beam, then fire a short burst. */
export function flyDrone(u: Unit, dt: number, g: Game, mid: Vector3) {
  const b = u.body, p = g.player, n = u.side * (0.5 + (u.seed % 5) * 0.13), a = Math.atan2(b.pos.z - p.pos.z, b.pos.x - p.pos.x) + (u.leaving ? 0 : n), blind = u.cool < -1.5, R = u.leaving ? 300 : blind ? 5 : 9 + (u.seed % 4) * 2.4 + Math.sin(u.t * 0.8 + u.seed) * 2;
  const floor = g.ground.heightAt(b.pos.x, b.pos.z), T = V(p.pos.x + Math.cos(a) * R, Math.max(floor + 2.5, mid.y + 2 + (u.seed % 3) * 1.3 + Math.sin(u.t * 1.7 + u.seed) * 1.1 + (blind ? 4 : 0)), p.pos.z + Math.sin(a) * R), acc = T.sub(b.pos).multiplyScalar(2.2).clampLength(0, 26).sub(u.vel).clampLength(0, 38);
  for (const o of g.military.units) if (o !== u && o.kind === 'drone' && !o.dead) { const d = b.pos.clone().sub(o.body.pos), l = d.length(); if (l < 2.2 && l > 0.01) acc.addScaledVector(d, 22 / l); }
  // A raised fist coming their way makes them jink
  for (const w of g.combat.swings) if (u.dodge <= 0 && w.live && w.speed > 4 && b.pos.distanceTo(w.to) < 7) { u.dodge = 1.6; u.vel.add(V(-Math.sin(a), 0.5, Math.cos(a)).multiplyScalar(9 * u.side)); }
  u.dodge -= dt; const sp = u.vel.length(); if (sp > 2) { const h = g.phys.ray(b.pos, u.vel.clone().divideScalar(sp), 5, G.STATIC); if (h) { acc.y += 30; acc.x += h.n.x * 20; acc.z += h.n.z * 20; } }
  u.vel.addScaledVector(acc, dt); b.pos.addScaledVector(u.vel, dt); const to = mid.clone().sub(b.pos), bear = Math.atan2(-to.x, -to.z); u.yaw += wrapAngle(bear - u.yaw) * damp(5, dt);
  const loc = u.vel.clone().applyAxisAngle(UP, -u.yaw); b.quat.slerp(new Quaternion().setFromAxisAngle(UP, u.yaw).multiply(new Quaternion().setFromAxisAngle(V(1, 0, 0), clamp(loc.z * 0.05, -0.6, 0.6))).multiply(new Quaternion().setFromAxisAngle(V(0, 0, 1), clamp(-loc.x * 0.05, -0.6, 0.6))), damp(9, dt));
  if (u.leaving || p.downed > 0 || u.cool > 0) return; const m = b.pos.clone().add(V(0, -0.12, 0)), L = to.length(), d = to.clone().divideScalar(L);
  if (L > 40 || g.phys.ray(m, d, Math.max(0.1, L - g.scaling.radius - 0.4), G.STATIC)) { u.burst = 0; return; }
  u.burst += dt; if (u.burst < 0.75) { g.combat.line(m, m.clone().addScaledVector(d, L * clamp(u.burst / 0.6, 0, 1))); return; }
  if ((u.gun -= dt) <= 0) { u.gun = 0.1; g.combat.tracer(m, d.add(V((Math.random() - 0.5) * 0.07, (Math.random() - 0.5) * 0.07, (Math.random() - 0.5) * 0.07)).normalize(), 2); }
  if (u.burst > 1.25) { u.burst = 0; u.cool = 2.6 + Math.random() * 2.4; u.side = Math.random() < 0.3 ? -u.side : u.side; }
}

interface Foot { p: Vector3; from: Vector3; to: Vector3; t: number }
const HIP = 4.05, THIGH = 2.2, SHIN = 2.3;
/**
 * A seven metre walking tank. It places each foot, crushes what it steps on, and is built from separate parts that can be hit one by one:
 * tear an arm off and it loses that weapon, break a leg and the whole thing comes down.
 */
export class Walker {
  /** thigh L, thigh R, shin L, shin R, gun arm, hammer arm */
  readonly parts: Prop[]; private feet: Foot[] = []; private hip: Vector3; private vel = V(); private act: '' | 'slam' | 'gun' | 'rockets' = ''; private at = 0; private mark = V(); private fired = 0; stagger = 0; private total = 0; private low = HIP;
  constructor(private g: Game, readonly u: Unit) {
    const { x, y, z } = u.body.pos; this.parts = ['mechthigh', 'mechthigh', 'mechshin', 'mechshin', 'mechgun', 'mechfist'].map((n) => { const p = g.props.spawn(n, x, y, z); p.driven = true; p.armor = 430000; return p; });
    const gy = g.ground.heightAt(x, z); this.hip = V(x, gy + HIP, z); for (const s of [-1, 1]) { const f = V(x + s, g.ground.heightAt(x + s, z), z); this.feet.push({ p: f, from: f.clone(), to: f.clone(), t: 1 }); } this.total = this.armor;
  }
  private get armor() { return [this.u.body, ...this.parts].reduce((a, p) => a + (p.driven ? Math.max(0, p.armor) : 0), 0); }
  get whole() { return this.parts.slice(0, 4).every((p) => p.driven && !p.gone); }
  private lost = [false, false];

  update(dt: number, mid: Vector3) {
    const { g, u } = this, { player: p, scaling: s, haptics } = g, now = this.armor; if (dt <= 0) { this.pose(mid); return; }
    // Big hits rock it back and break off whatever it was doing
    this.stagger = Math.max(0, this.stagger - dt); if (this.total - now > 140000 && this.stagger <= 0) { this.stagger = 1.1; this.act = ''; u.cool = Math.max(u.cool, 0.8); g.bus.emit('power', { kind: 'servo', p: this.hip.clone(), k: 1 }); this.total = now; } this.total += (now - this.total) * damp(0.8, dt);
    [4, 5].forEach((k, i) => { if (!this.lost[i] && !this.parts[k].driven) { this.lost[i] = true; this.stagger = 1.6; this.act = ''; g.bus.emit('toast', { text: i ? 'HAMMER TORN OFF' : 'GUN TORN OFF' }); g.fx.explosion(this.parts[k].pos, 2); } });
    const to = p.pos.clone().sub(this.hip).setY(0), d = to.length(), bear = Math.atan2(-to.x, -to.z), calm = p.downed > 0 || !!u.leaving; to.divideScalar(d || 1);
    u.yaw += clamp(wrapAngle((u.leaving ? bear + Math.PI : bear) - u.yaw), -1.1 * dt, 1.1 * dt) * (this.act === 'slam' && this.at > 0.8 ? 0 : 1); u.aim += clamp(wrapAngle(bear - u.aim), -1.8 * dt, 1.8 * dt);
    const f = V(-Math.sin(u.yaw), 0, -Math.cos(u.yaw)), r = V(-f.z, 0, f.x), go = this.stagger > 0 ? -1.2 : this.act === 'slam' ? 0.6 : u.leaving ? 5 : d > 30 ? 5.2 : d > 7 ? 3 : d < 4 ? -2 : 0, block = g.phys.ray(this.hip, f, 3.6, G.STATIC);
    if (block && go > 0 && block.owner?.type === 'structure') g.destruct.strike(this.hip.clone().addScaledVector(f, block.t), f, 700000, false, 2.4); // it walks through what is in the way
    this.vel.lerp(f.clone().multiplyScalar(block && go > 0 ? go * 0.3 : go), damp(2.4, dt)); this.hip.x += this.vel.x * dt; this.hip.z += this.vel.z * dt; u.vel.copy(this.vel);
    // Feet: one at a time, and only when the body has moved on
    const home = (i: number) => V(this.hip.x, 0, this.hip.z).addScaledVector(r, i ? 1.05 : -1.05).addScaledVector(this.vel, 0.34), busy = this.feet.some((q) => q.t < 1);
    this.feet.forEach((q, i) => {
      if (q.t < 1) {
        q.t = Math.min(1, q.t + dt / 0.46); q.p.lerpVectors(q.from, q.to, smooth(0, 1, q.t)); q.p.y += Math.sin(q.t * Math.PI) * 1.1;
        if (q.t >= 1) { q.p.copy(q.to); const l = q.p.distanceTo(p.pos); g.bus.emit('impact', { p: q.p.clone(), energy: 90000, material: 'asphalt', byPlayer: false }); g.bus.emit('power', { kind: 'servo', p: q.p.clone(), k: 1 }); g.fx.dust(q.p, 3, 1.5, V(0, 0.4, 0), 'asphalt'); if (l < 45) { haptics.pulse('both', 0.5 * (1 - l / 45), 70); p.shake = Math.max(p.shake, 0.6 * (1 - l / 45)); } for (const o of g.props.near(q.p, 1.9)) if (!o.name.startsWith('mech')) g.props.crush(o, 9); if (Math.random() < 0.5) g.ground.crater(q.p.clone(), 1.1, 0.1); }
      } else if (!busy) { const h = home(i), o = this.feet[1 - i], e = h.clone().sub(q.p).setY(0).length(); if (e > 1.0 && e >= home(1 - i).sub(o.p).setY(0).length()) { q.from.copy(q.p); q.to.copy(h); q.to.y = g.ground.heightAt(h.x, h.z); q.t = 0; } }
    });
    const base = (this.feet[0].p.y + this.feet[1].p.y) / 2; this.low += ((this.stagger > 0 ? HIP - 0.7 : this.act === 'slam' && this.at > 1 ? HIP - 0.8 : HIP) - this.low) * damp(5, dt); this.hip.y += (Math.min(base, Math.min(this.feet[0].p.y, this.feet[1].p.y) + 1.6) + this.low - this.hip.y) * damp(7, dt);
    // Weapons
    this.at += dt; const armed = !calm && this.stagger <= 0;
    if (!this.act && armed && u.cool <= 0 && d < 90) { const near = d < 10 + s.radius && !this.lost[1]; this.act = near ? 'slam' : !this.lost[0] && (u.side = -u.side) > 0 ? 'gun' : 'rockets'; this.at = 0; this.fired = 0; if (this.act === 'slam') g.bus.emit('enemyShout', { p: this.hip.clone(), pitch: 0.4 }); }
    if (!armed) this.act = '';
    if (this.act === 'slam') {
      if (this.at < 0.8) this.mark.copy(p.pos).addScaledVector(p.vel, 0.12).setY(g.ground.heightAt(p.pos.x, p.pos.z)); const m = this.mark.clone().sub(this.hip).setY(0); if (m.length() > 7) this.mark.copy(this.hip).addScaledVector(m.normalize(), 7).setY(g.ground.heightAt(this.mark.x, this.mark.z));
      for (let k = 0; k < 2; k++) { const a = Math.random() * 6.283; g.glow.mote(this.mark.clone().add(V(Math.cos(a) * 4, 0.25, Math.sin(a) * 4)), V(0, 0.4, 0), 0.3, 0.05, 0.25, 0xffb07a, 0xff2a0a, 0, 0); } // the ring on the ground is where not to stand
      if (this.at > 1.12 && !this.fired) { this.fired = 1; const q = this.mark; g.shock(q, 5.5, 5, 'land', false); g.ground.crater(q, 3, 0.7); g.fx.dust(q, 12, 3, V(0, 0.6, 0), 'asphalt'); g.fx.ring(q, 9, 0.4); for (let k = 0; k < 4; k++) g.ground.fissure(q, V(Math.cos(k * 1.57 + u.yaw), 0, Math.sin(k * 1.57 + u.yaw)), 7, 0.6); g.destruct.strike(q.clone().setY(q.y + 1), V(0, -1, 0), 900000, false, 2.4); 
if (p.pos.distanceTo(q) < 5) g.combat.shove(p.pos.clone().sub(q).setY(0).normalize().multiplyScalar(11 / (1 + s.power)).setY(6)); 
}
      if (this.at > 2.1) { this.act = ''; u.cool = 1.6; }
    } else if (this.act === 'gun') {
      const m = this.tip(4, 2.9), dir = mid.clone().sub(m).normalize(); if (this.at < 0.9) g.combat.line(m, m.clone().addScaledVector(dir, 60 * this.at)); else if (this.at < 2.6) { if ((u.gun -= dt) <= 0) { u.gun = 0.075; g.combat.tracer(m, dir.add(V((Math.random() - 0.5) * 0.06, (Math.random() - 0.5) * 0.05, (Math.random() - 0.5) * 0.06)).normalize(), 2.6); g.glow.mote(m, V(), 0.7, 0.2, 0.05, 0xfff0b8, 0xff8a2a, 0, 0); } } else { this.act = ''; u.cool = 1.4 + Math.random(); }
    } else if (this.act === 'rockets') {
      if (this.at > 0.6 + this.fired * 0.17 && this.fired < 5) { const m = this.hip.clone().addScaledVector(r, this.fired % 2 ? 1.1 : -1.1).add(V(0, 3.2, 0)); g.military.fire(m, V(f.x * 14 + (Math.random() - 0.5) * 14, 22, f.z * 14 + (Math.random() - 0.5) * 14), 3.4, 14, true); this.fired++; } if (this.at > 2.2) { this.act = ''; u.cool = 2.4 + Math.random() * 1.5; }
    }
    const hurt = 1 - clamp(u.body.armor / 1300000, 0, 1); if (Math.random() < dt * 9 * hurt) g.fx.dust(this.hip.clone().add(V((Math.random() - 0.5) * 2, 1.6, (Math.random() - 0.5) * 2)), 1, 1.1, V(0, 2, 0), 'metal', 0x26221f, 0.6);
    this.pose(mid, dt);
  }
  private tip(k: number, l: number) { const p = this.parts[k]; return V(0, -p.type.cy - l, 0).applyQuaternion(p.quat).add(p.pos); }
  private pose(mid: Vector3, dt = 0) {
    const { u } = this, sway = this.vel.length() > 0.5 ? (this.feet[0].t < 1 ? 1 : -1) * 0.035 : 0, back = this.stagger > 0 ? 0.24 * Math.sin(Math.min(1, this.stagger) * Math.PI) : 0, slam = this.act === 'slam' ? (this.at < 1 ? 0.12 : -0.3 * smooth(2.1, 1.3, this.at)) : 0;
    const Y = new Quaternion().setFromAxisAngle(UP, u.yaw), hull = Y.clone().multiply(new Quaternion().setFromAxisAngle(V(1, 0, 0), back + slam)).multiply(new Quaternion().setFromAxisAngle(V(0, 0, 1), sway)); put(u.body, this.hip, hull);
    const f = V(0, 0, -1).applyQuaternion(Y), at = (x: number, y: number, z: number) => V(x, y, z).applyQuaternion(hull).add(this.hip), q = new Quaternion();
    for (let i = 0; i < 2; i++) { // two bones, knees bending backwards
      const H = at(i ? 0.95 : -0.95, -0.1, 0), F = this.feet[i].p.clone().add(V(0, 0.12, 0)), v = F.clone().sub(H), l = Math.min(v.length(), THIGH + SHIN - 0.02); v.normalize(); const x = (THIGH * THIGH - SHIN * SHIN + l * l) / (2 * l), h = Math.sqrt(Math.max(0, THIGH * THIGH - x * x)), out = f.clone().negate(); out.addScaledVector(v, -out.dot(v)).normalize(); const K = H.clone().addScaledVector(v, x).addScaledVector(out, h);
      if (this.parts[i].driven) put(this.parts[i], H, along(H, K, f, q)); if (this.parts[2 + i].driven) put(this.parts[2 + i], K, along(K, H.clone().addScaledVector(v, l), f, q));
    }
    if (this.parts[4].driven) { const S = at(-1.95, 1.75, 0), T = this.act === 'gun' ? mid : S.clone().addScaledVector(f, 5).add(V(0, -3.2, 0)); this.gunAt ??= T.clone(); this.gunAt.lerp(T, damp(9, dt)); put(this.parts[4], S, along(S, this.gunAt, UP, q)); }
    if (this.parts[5].driven) { const S = at(1.95, 1.75, 0), t = this.at, up = S.clone().add(V(0, 5, 0)).addScaledVector(f, -1.6), T = this.act === 'slam' ? (t < 0.95 ? up : t < 1.7 ? this.mark : S.clone().addScaledVector(f, 3).add(V(0, -4, 0))) : S.clone().addScaledVector(f, 2.4).add(V(0, -4.5, 0)); this.fistAt ??= T.clone(); this.fistAt.lerp(T, damp(this.act === 'slam' && t > 0.95 && t < 1.7 ? 36 : 7.5, dt)); put(this.parts[5], S, along(S, this.fistAt, this.fistAt.y > S.y ? f : UP, q)); }
  }
  private gunAt?: Vector3; private fistAt?: Vector3;
}
