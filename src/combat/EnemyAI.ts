import type { Game } from '../core/Game';
import { V, clamp, damp, wrapAngle } from '../core/util';
import { G } from '../physics/PhysicsSystem';
import { PART } from './HumanoidRenderer';
import { KINDS, type Npc } from './Npc';

/**
 * Behaviour per role. Thugs circle and swing, runners keep moving and throw bricks, brutes charge,
 * gunners hold range behind a visible aim. All of them reconsider when the player is a giant.
 */
export class EnemyAI {
  constructor(private g: Game) {}

  update(n: Npc, dt: number) {
    const { player: p, scaling: s } = this.g, K = KINDS[n.kind];
    n.t += dt; n.cool -= dt; n.think -= dt;
    const to = p.pos.clone().sub(n.pos); const dy = to.y; to.y = 0; const d = to.length(), dir = d > 0.01 ? to.clone().divideScalar(d) : V(0, 0, 1);
    if (n.think <= 0) { n.think = 0.25 + Math.random() * 0.2; this.sense(n, d, dir); }
    const gun = n.kind === 'gunner' || n.kind === 'officer' || n.kind === 'swat' || n.kind === 'trooper'; if (n.leaving && !['flee', 'stagger'].includes(n.state)) n.go('flee');
    if (n.shocked > 0) { this.move(n, V(), 0, n.yaw, dt); return; }
    if (n.state === 'leap') { this.leap(n, dt); return; }
    if (n.burn > 0) { const a = n.id + Math.sin(this.g.time * 2.3 + n.id) * 2; this.move(n, V(Math.cos(a), 0, Math.sin(a)), K.speed * 1.2, Math.atan2(-Math.cos(a), -Math.sin(a)), dt); return; } // on fire, nobody keeps aiming
    // They see a big swing coming, some of the time
    n.jink -= dt; if (n.jink <= 0 && (n.state === 'chase' || n.state === 'aim') && ['thug', 'runner', 'swat', 'leaper'].includes(n.kind) && d < 5 + s.scale * 2) for (const h of p.hands) if (h.relVel.length() > 3.4 * s.rigScale && h.relVel.x * -dir.x + h.relVel.z * -dir.z > h.relVel.length() * 0.6) { n.jink = 3 + Math.random() * 3; if (Math.random() < (n.kind === 'leaper' ? 0.6 : 0.3)) { n.side = Math.random() < 0.5 ? 1 : -1; n.go('dodge'); } break; }
    const reach = 0.95 * n.scale + s.radius, giant = s.power > 1.5;
    let want = V(), speed = K.speed, face = Math.atan2(-dir.x, -dir.z);
    switch (n.state) {
      case 'idle': case 'walk': {
        if (n.t > 3 + (n.id % 4)) { n.t = 0; n.target.copy(n.home).add(V((Math.random() - 0.5) * 8, 0, (Math.random() - 0.5) * 8)); n.state = n.state === 'idle' ? 'walk' : 'idle'; }
        if (n.state === 'walk') { want = n.target.clone().sub(n.pos).setY(0); if (want.length() < 0.5) n.state = 'idle'; speed = 1.2; }
        face = n.vel.lengthSq() > 0.05 ? Math.atan2(-n.vel.x, -n.vel.z) : n.yaw; break;
      }
      case 'alert': if (n.t > 0.45) n.go('chase'); break;
      case 'chase': {
        if (p.downed > 0 || d > 70) { n.aware = 0; n.go('idle'); n.home.copy(n.pos); break; }
        if (giant && n.kind !== 'brute' && n.kind !== 'shield' && n.hp < K.hp * 0.45) { n.go('flee'); break; }
        if (n.kind === 'leaper' && n.cool <= 0 && d > 8 && d < 38 && n.seen && Math.abs(dy) < 3 && this.g.combat.may(n)) { n.go('leap'); n.target.copy(p.pos).addScaledVector(p.vel, 0.4).addScaledVector(dir, -1.2); break; }
        const turn = gun || this.g.combat.may(n);
        // Between shots, gunmen get something solid between you and them
        if (gun && n.kind !== 'trooper' && n.cool > 0.7 && !n.cover && n.think > 0.4) { let best = 13; for (const q of this.g.props.near(n.pos, 13)) if (!q.held && !q.burning && q.type.half[1] > 0.45 && Math.max(q.type.half[0], q.type.half[2]) > 0.55 && q.type.mass > 300 && !q.driven) { const l = q.pos.distanceTo(n.pos), a = q.pos.clone().sub(p.pos).setY(0).normalize(); if (l < best && q.pos.distanceTo(p.pos) > 7) { best = l; n.cover = q.pos.clone().addScaledVector(a, Math.max(q.type.half[0], q.type.half[2]) * 0.6 + 0.8); } } }
        if (n.cover && (n.cool <= 0.1 || d < 6)) n.cover = null; if (n.cover) { want = n.cover.clone().sub(n.pos).setY(0); if (want.length() < 0.6) want.set(0, 0, 0); else speed *= 1.25; break; }
        // Keep more distance from a giant, circle while waiting for an opening
        const range = n.kind === 'trooper' ? 30 : n.kind === 'officer' ? 17 : gun ? 13 : n.kind === 'runner' ? 8 : giant && n.kind === 'thug' ? (n.cool > 0 || !turn ? 6 : 0) : n.cool > 0 || !turn ? 3.4 + (n.id % 3) * 0.7 : 0;
        const tang = V(-dir.z * n.side, 0, dir.x * n.side);
        if (d > range + 1.2) want.copy(dir).addScaledVector(tang, 0.25); else if (d < range - 1) want.copy(dir).negate().addScaledVector(tang, 0.6); else { want.copy(tang); speed *= 0.45; }
        if (Math.random() < dt * 0.35) n.side *= -1;
        if (turn && n.cool <= 0 && Math.abs(dy) < 2.4 + s.height * 0.5) {
          if (gun && d < (n.kind === 'trooper' ? 65 : 32) && n.seen) { n.burst = 0; n.go('aim'); }
          else if (n.kind === 'runner' && d < 15 && d > 3 && n.seen) n.go('throw');
          else if (n.kind === 'brute' && d > 6 && d < 18 && n.seen) { n.target.copy(p.pos).addScaledVector(dir, 5); n.go('charge'); this.g.bus.emit('enemyShout', { p: n.pos.clone(), pitch: 0.6 }); }
          else if (d < reach + 0.25) { n.side = Math.random() < 0.5 ? 1 : -1; n.go('attack'); this.g.combat.busy++; }
        } else if (n.cool <= 0 && dy > 3 && !gun && d < 25 && n.seen) n.go('throw'); // you cannot just stand on a roof
        break;
      }
      case 'dodge': { want.set(-dir.z * n.side, 0, dir.x * n.side).addScaledVector(dir, -0.3); speed = 8; if (n.t > 0.36) { n.cool = Math.min(n.cool, 0.4); n.go('chase'); } break; }
      case 'attack': {
        want.copy(dir); speed = n.t < 0.2 ? 0.8 : n.kind === 'brute' ? 5 : 2.6; // step into the swing
        if (n.t > 0.25 && n.t < 0.5 && !n.hitDone) { // the fist has to arrive
          const i = n.side > 0 ? PART.foreR : PART.foreL, f = V(n.side * 0.32, 0, 0).multiplyScalar(n.scale).applyQuaternion(n.pose.q[i]).add(n.pose.p[i]);
          // anywhere along the arm: a big man's fist ends up behind someone standing right in front of him
          const c = n.pose.p[1], ax = f.x - c.x, az = f.z - c.z, u = clamp(((p.pos.x - c.x) * ax + (p.pos.z - c.z) * az) / (ax * ax + az * az || 1), 0, 1);
          if (Math.hypot(c.x + ax * u - p.pos.x, c.z + az * u - p.pos.z) < s.radius + 0.24 * n.scale && f.y > p.pos.y && f.y < p.pos.y + s.height + 0.3 * n.scale) {
            n.hitDone = true; p.hurt(K.damage, dir.clone()); const kb = (n.kind === 'brute' ? 9 : 2.4) / (1 + s.power * 1.6); p.knock(dir.clone().multiplyScalar(kb)); if (n.kind === 'brute' && s.power < 1) p.vel.y += 3;
          }
        }
        if (n.t > 0.6) { n.cool = 0.7 + Math.random() * 1.1; n.go('chase'); } break;
      }
      case 'throw': if (n.t > 0.4 && !n.hitDone) { n.hitDone = true; this.throwBrick(n); } if (n.t > 0.75) { n.cool = 1.8 + Math.random() * 1.6; n.go('chase'); } break;
      case 'aim': {
        this.g.combat.aimLine(n, clamp(n.t / 0.85, 0, 1));
        const hold = n.kind === 'trooper' ? 1.5 : n.kind === 'officer' ? 1.1 : 0.85; if (n.t > hold + n.burst * 0.1) { this.g.combat.shoot(n); if (++n.burst >= (n.kind === 'swat' ? 4 : 1)) { n.cool = (n.kind === 'trooper' ? 4 : n.kind === 'officer' ? 2.2 : 1.5) + Math.random() * 1.3; n.go('chase'); } } break;
      }
      case 'charge': {
        const c = n.target.clone().sub(n.pos).setY(0); want.copy(c.normalize()); speed = 10.5; face = Math.atan2(-want.x, -want.z);
        if (d < reach + 0.35 && !n.hitDone) { n.hitDone = true; p.hurt(K.damage, want.clone()); p.knock(want.clone().multiplyScalar(13 / (1 + s.power))); if (s.power < 1.4) p.vel.y += 4; n.cool = 2; }
        if (n.pos.distanceTo(n.target) < 1.2 || n.t > 2.2) { n.cool = 1.6; n.go('chase'); } break;
      }
      case 'flee': { want.copy(dir).negate(); speed = K.speed * 1.15; face = Math.atan2(dir.x, dir.z); if (n.leaving) { if (d > 75) n.gone = true; break; } if (d > 45) { n.go('idle'); n.home.copy(n.pos); n.aware = 0; } break; }
      case 'stagger': if (n.t > 0.5) n.go(n.aware > 0 ? 'chase' : 'alert'); break;
    }
    this.move(n, want, speed, face, dt);
  }

  /** A jet pack jump: crouch, fly in an arc, come down fists first. */
  private leap(n: Npc, dt: number) {
    const { g } = this, fly = n.t - 0.35, G0 = 17; if (fly < 0) { n.vel.multiplyScalar(0.8); n.vy = 0; n.hitDone = false; return; }
    if (!n.hitDone) { n.hitDone = true; const d = n.target.clone().sub(n.pos), T = clamp(Math.hypot(d.x, d.z) / 15, 0.75, 1.7); n.vel.set(d.x / T, 0, d.z / T); n.vy = (G0 * T) / 2 + d.y / T; n.high = false; n.yaw = Math.atan2(-d.x, -d.z); g.bus.emit('power', { kind: 'jetpack', p: n.pos.clone(), k: 1 }); g.fx.dust(n.pos, 4, 1.2, V(0, 0.4, 0), 'dirt'); }
    n.vy -= G0 * dt; n.pos.x += n.vel.x * dt; n.pos.z += n.vel.z * dt; n.pos.y += n.vy * dt; if (n.vy > -3) for (const k of [-0.16, 0.16]) g.glow.mote(n.pose.p[1].clone().add(V(k, -0.2, 0)), V(0, -9, 0).addScaledVector(n.vel, 0.5), 0.16, 0.35, 0.22, 0xfff0b8, 0xff5a1a, 0, 1);
    const wall = g.phys.ray(n.pos.clone().setY(n.pos.y + 0.9), V(n.vel.x, 0, n.vel.z).normalize(), 0.7, G.STATIC); if (wall) { n.vel.x *= -0.2; n.vel.z *= -0.2; } const y = g.ground.heightAt(n.pos.x, n.pos.z);
    if (n.vy < 0 && n.pos.y <= y) { n.pos.y = y; n.vy = 0; n.vel.set(0, 0, 0); n.cool = 2 + Math.random() * 1.5; n.go('chase'); g.fx.ring(n.pos, 3.5, 0.3); g.fx.dust(n.pos, 5, 1.6, V(0, 0.3, 0), 'asphalt'); g.ground.crater(n.pos.clone(), 1.1, 0.14); g.bus.emit('impact', { p: n.pos.clone(), energy: 60000, material: 'asphalt', byPlayer: false }); const p = g.player, v = p.pos.clone().sub(n.pos), l = v.length(); if (l < 3 + g.scaling.radius) { p.hurt(KINDS.leaper.damage, v.setY(0).normalize()); p.knock(v.clone().multiplyScalar(7 / (1 + g.scaling.power * 1.4))); } }
  }
  private sense(n: Npc, d: number, dir: { x: number; z: number }) {
    const { player: p, phys, scaling: s } = this.g;
    const o = n.pos.clone().setY(n.pos.y + 1.6 * n.scale), t = p.pos.clone().setY(p.pos.y + s.height * 0.7), r = t.sub(o), l = r.length();
    n.seen = d < 55 && !phys.ray(o, r.divideScalar(l), Math.max(0.1, l - s.radius - 0.2), G.STATIC);
    const facing = -Math.sin(n.yaw) * dir.x - Math.cos(n.yaw) * dir.z;
    if ((n.state === 'idle' || n.state === 'walk') && p.downed <= 0 && ((n.seen && (facing > 0.2 || d < 7) && d < 30 + s.power * 10) || n.aware > 0)) {
      n.aware = 1; n.go('alert'); this.g.bus.emit('enemyShout', { p: n.pos.clone(), pitch: n.kind === 'brute' ? 0.65 : 1 }); this.g.combat.rouse(n);
    }
    // Whiskers: slide around obstacles
    const f = V(-Math.sin(n.yaw), 0, -Math.cos(n.yaw)), c = n.pos.clone().setY(n.pos.y + 0.8);
    if (phys.ray(c, f, 2.2, G.STATIC | G.PROP)) { const L = phys.ray(c, V(f.z, 0, -f.x).add(f).normalize(), 3, G.STATIC | G.PROP), R = phys.ray(c, V(-f.z, 0, f.x).add(f).normalize(), 3, G.STATIC | G.PROP); n.avoid = (L?.t ?? 9) > (R?.t ?? 9) ? 1 : -1; } else n.avoid = 0;
  }

  move(n: Npc, want: ReturnType<typeof V>, speed: number, face: number, dt: number) {
    if (n.avoid && want.lengthSq() > 0.01) { const x = want.x, z = want.z; want.set(x * 0.25 + z * n.avoid, 0, z * 0.25 - x * n.avoid); }
    if (want.lengthSq() > 1) want.normalize();
    // Keep out of each other
    for (const o of this.g.combat.npcs) { if (o === n || o.down) continue; const dx = n.pos.x - o.pos.x, dz = n.pos.z - o.pos.z, q = dx * dx + dz * dz, m = 0.8 * n.scale; if (q < m * m && q > 1e-5) { const l = Math.sqrt(q); want.x += (dx / l) * 0.8; want.z += (dz / l) * 0.8; } }
    const k = damp(7, dt); n.vel.x += (want.x * speed - n.vel.x) * k; n.vel.z += (want.z * speed - n.vel.z) * k;
    const st = Math.hypot(n.vel.x, n.vel.z);
    if (st > 0.2 && !n.far) { const c = n.pos.clone().setY(n.pos.y + 0.9), v = V(n.vel.x / st, 0, n.vel.z / st), h = this.g.phys.ray(c, v, 0.45 * n.scale + st * dt, G.STATIC | (n.state === 'charge' ? 0 : G.PROP), n.body ?? undefined); if (h) { if (n.state === 'charge') { this.g.destruct.strike(c.addScaledVector(v, h.t), v, 60000, false); this.g.combat.knock(n, v.clone().multiplyScalar(-3).setY(2)); } const into = n.vel.x * h.n.x + n.vel.z * h.n.z; if (into < 0) { n.vel.x -= h.n.x * into; n.vel.z -= h.n.z * into; } } }
    n.pos.x += n.vel.x * dt; n.pos.z += n.vel.z * dt; n.pos.y = this.g.ragdolls.footing(n, dt);
    n.yaw += wrapAngle(face - n.yaw) * damp(9, dt);
  }

  private throwBrick(n: Npc) {
    const { player: p, props, scaling: s } = this.g, o = n.pose.p[PART.foreR].clone().add(V(0, 0.3, 0)), b = props.spawn('brick', o.x, o.y, o.z), T = p.pos.clone().setY(p.pos.y + s.height * 0.6).addScaledVector(p.vel, 0.25), d = T.sub(o), t = clamp(d.length() / 17, 0.25, 1.6);
    const body = props.wake(b); body.wakeUp(); body.setLinvel({ x: d.x / t, y: d.y / t + 7 * t, z: d.z / t }, true); body.setAngvel({ x: 9, y: 4, z: 2 }, true);
    this.g.combat.missiles.push({ prop: b, age: 0, dmg: KINDS[n.kind].damage });
  }
}
