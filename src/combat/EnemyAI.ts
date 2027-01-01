import type { Game } from '../core/Game';
import { HALF, PITCH, roadAt } from '../city/CityGenerator';
import { cityAt } from '../world/Atlas';
import type { Vector3 } from 'three';
import { V, clamp, damp, wrapAngle } from '../core/util';
import { G } from '../physics/PhysicsSystem';
import { PART } from './HumanoidRenderer';
import { KINDS, type Npc, type NpcKind } from './Npc';

/**
 * Behaviour per role. Thugs circle and swing, runners keep moving and throw bricks, brutes charge,
 * gunners hold range behind a visible aim. All of them reconsider when the player is a giant.
 */
/** Everyone who came because of the response. They were sent for the hero, so they do not lose interest on the way. */
export const RESPONSE = 200;
/** Seconds an arm is drawn back before it comes. Long enough to see in a headset and step aside, raise a guard or hit first. */
export const WIND: Partial<Record<NpcKind, number>> = { thug: 0.52, runner: 0.46, brute: 0.85, shield: 0.58, leaper: 0.5, rival: 0.42 };
const wind = (k: NpcKind) => WIND[k] ?? 0.5;

export class EnemyAI {
  constructor(private g: Game) {}

  update(n: Npc, dt: number) {
    const { player: p, scaling: s } = this.g, K = KINDS[n.kind];
    n.t += n.state === 'attack' && n.t < 0.25 ? (dt * 0.25) / wind(n.kind) : dt; n.cool -= dt * (1 + this.g.combat.heat * 0.35); n.think -= dt; n.dazed = Math.max(0, n.dazed - dt);
    const to = p.pos.clone().sub(n.pos); const dy = to.y; to.y = 0; const d = to.length(), dir = d > 0.01 ? to.clone().divideScalar(d) : V(0, 0, 1);
    if (n.think <= 0) { n.think = 0.25 + Math.random() * 0.2; this.sense(n, d, dir); }
    const gun = n.kind === 'gunner' || n.kind === 'officer' || n.kind === 'swat' || n.kind === 'trooper'; if (n.leaving) { n.leaveT += dt; if (!['flee', 'stagger', 'leap'].includes(n.state)) n.go('flee'); }
    if (n.kind === 'rival' && this.g.rival.think(n, dt, d, dir, dy)) return;
    if (n.shocked > 0) { this.move(n, V(), 0, n.yaw, dt); return; }
    if (n.state === 'leap') { this.leap(n, dt); return; }
    if (n.r.awe > 0) { n.r.awe -= dt; this.move(n, dir.clone().negate(), n.r.awe > 0.25 ? 1.1 : 0.2, Math.atan2(-dir.x, -dir.z), dt); return; } // they cannot take their eyes off it
    if (n.burn > 0 && n.kind !== 'rival') { const a = n.id + Math.sin(this.g.time * 2.3 + n.id) * 2; this.move(n, V(Math.cos(a), 0, Math.sin(a)), K.speed * 1.2, Math.atan2(-Math.cos(a), -Math.sin(a)), dt); return; } // on fire, nobody keeps aiming
    // They see a big swing coming, some of the time
    n.jink -= dt; if (n.jink <= 0 && (n.state === 'chase' || n.state === 'aim') && ['thug', 'runner', 'swat', 'leaper'].includes(n.kind) && d < 5 + s.scale * 2) for (const w of this.g.combat.swings) if (w.live && w.speed > 3.4 && w.v.x * -dir.x + w.v.z * -dir.z > w.speed * 0.6) { n.jink = 3 + Math.random() * 3; if (Math.random() < (n.kind === 'leaper' ? 0.6 : 0.3)) { n.side = Math.random() < 0.5 ? 1 : -1; n.go('dodge'); } break; }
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
        if (p.downed > 0 || (d > 70 && n.squad !== RESPONSE)) { n.aware = 0; n.go('idle'); n.home.copy(n.pos); break; }
        if (giant && n.kind !== 'brute' && n.kind !== 'shield' && n.hp < K.hp * 0.45) { n.go('flee'); break; }
        if (n.kind === 'leaper' && n.cool <= 0 && d > 8 && d < 38 && n.seen && Math.abs(dy) < 3 && !n.dazed && this.g.combat.may(n)) { n.go('leap'); n.target.copy(p.pos).addScaledVector(p.vel, 0.4).addScaledVector(dir, -1.2); break; }
        const turn = (gun || this.g.combat.may(n)) && !n.dazed; if (n.dazed > 0) speed *= 0.4;
        const way = this.route(n, d, dt); if (way) { want.copy(way).sub(n.pos).setY(0).normalize(); face = Math.atan2(-want.x, -want.z); break; }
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
          else if (d < reach + 0.25 && this.open(n)) { n.side = n.kind === 'shield' || Math.random() < 0.5 ? 1 : -1; n.go('attack'); n.burst = 0; n.aim.set(0, 0, 0); this.g.combat.busy++; this.g.bus.emit('windup', { p: n.pose.p[PART.chest].clone(), kind: n.kind, wait: wind(n.kind) + 0.12 }); if (n.kind === 'brute') this.g.bus.emit('enemyShout', { p: n.pos.clone(), pitch: 0.7 }); }
        } else if (n.cool <= 0 && dy > 3 && !gun && d < 25 && n.seen) n.go('throw'); // you cannot just stand on a roof
        break;
      }
      case 'dodge': { want.set(-dir.z * n.side, 0, dir.x * n.side).addScaledVector(dir, -0.3); speed = 8; if (n.t > 0.36) { n.cool = Math.min(n.cool, 0.4); n.go('chase'); } break; }
      case 'attack': {
        // Drawn back they still follow you; once the arm comes it goes where it was aimed, so a step to the side is a real answer
        if (n.t < 0.22) { n.aim.copy(dir); n.rise = clamp((dy + s.height * 0.74 - 1.37 * n.scale) / Math.max(0.5, d), -0.7, 0.9); this.tell(n, dt); } else { if (n.aim.lengthSq() < 0.1) n.aim.copy(dir); face = Math.atan2(-n.aim.x, -n.aim.z); }
        want.copy(n.aim); speed = d < s.radius + 0.55 * n.scale ? 0 : n.t < 0.2 ? (d < reach - 0.15 ? 0 : 0.8) : n.kind === 'brute' || n.kind === 'rival' ? 5 : 2.6; // step into the swing
        if (n.t > 0.25 && n.t < 0.5 && !n.hitDone) { // the fist has to arrive
          const i = n.side > 0 ? PART.foreR : PART.foreL, f = V(n.side * 0.32, 0, 0).multiplyScalar(n.scale).applyQuaternion(n.pose.q[i]).add(n.pose.p[i]);
          // anywhere along the arm: a big man's fist ends up behind someone standing right in front of him
          const c = n.pose.p[1], ax = f.x - c.x, az = f.z - c.z, u = clamp(((p.pos.x - c.x) * ax + (p.pos.z - c.z) * az) / (ax * ax + az * az || 1), 0, 1);
          if (Math.hypot(c.x + ax * u - p.pos.x, c.z + az * u - p.pos.z) < s.radius + 0.17 * n.scale && f.y > p.pos.y && f.y < p.pos.y + s.height + 0.3 * n.scale) {
            n.hitDone = true; if (this.open(n)) { p.hurt(K.damage, n.aim.clone()); const kb = (n.kind === 'brute' || n.kind === 'rival' ? 9 : 2.4) / (1 + s.power * 1.6); 
this.g.combat.shove(n.aim.clone().multiplyScalar(kb).setY(n.kind === 'brute' && s.power < 1 ? 3 : 0)); }

          }
        }
        if (n.t > 0.6) { n.cool = 0.95 - wind(n.kind) + Math.random() * 1.1; n.go('chase'); } break; // the wait is taken out of the pause after it, so nobody hits less often
      }
      case 'throw': if (n.t > 0.4 && !n.hitDone) { n.hitDone = true; this.throwBrick(n); } if (n.t > 0.75) { n.cool = 1.8 + Math.random() * 1.6; n.go('chase'); } break;
      case 'aim': {
        this.g.combat.aimLine(n, clamp(n.t / 0.85, 0, 1));
        const hold = n.kind === 'trooper' ? 1.5 : n.kind === 'officer' ? 1.1 : 0.85; if (n.t > hold + n.burst * 0.1) { this.g.combat.shoot(n); if (++n.burst >= (n.kind === 'swat' ? 4 : 1)) { n.cool = (n.kind === 'trooper' ? 4 : n.kind === 'officer' ? 2.2 : 1.5) + Math.random() * 1.3; n.go('chase'); } } break;
      }
      case 'charge': {
        const c = n.target.clone().sub(n.pos).setY(0); want.copy(c.normalize()); speed = 10.5; face = Math.atan2(-want.x, -want.z);
        if (d < reach + 0.35 && !n.hitDone) { n.hitDone = true; if (this.open(n)) { p.hurt(K.damage, want.clone()); 
this.g.combat.shove(want.clone().multiplyScalar(13 / (1 + s.power)).setY(s.power < 1.4 ? 4 : 0)); } 
n.cool = 2; n.go('chase'); n.vel.multiplyScalar(-0.25); break; } // he stops at you: in a headset he would run straight through your eyes
        if (n.pos.distanceTo(n.target) < 1.2 || n.t > 2.2) { n.cool = 1.6; n.go('chase'); } break;
      }
      case 'flee': { want.copy(dir).negate(); speed = K.speed * 1.15; face = Math.atan2(dir.x, dir.z); if (n.leaving) { const way = this.route(n, d, dt, true); if (way) { want.copy(way).sub(n.pos).setY(0).normalize(); face = Math.atan2(-want.x, -want.z); } if (d > 75 || (n.leaveT > 9 && (d > 22 || n.leaveT > 25) && !this.g.combat.sees(n.pos)) || (n.leaveT > 40 && d > 30)) n.gone = true; break; } if (d > 45) { n.go('idle'); n.home.copy(n.pos); n.aware = 0; } break; }
      case 'stagger': speed = 0; if (n.t > 0.5) n.go(n.aware > 0 ? 'chase' : 'alert'); break;
    }
    this.move(n, want, speed, face, dt);
  }

  /** Nothing solid between his chest and yours. */
  private open(n: Npc) {
    const { player: p, scaling: s, phys } = this.g, c = n.pos.clone().setY(n.pos.y + 1.2 * n.scale), v = p.pos.clone().setY(p.pos.y + Math.min(s.height * 0.65, 1.7)).sub(c), l = v.length(); if (l < 0.05) return true;
    const h = phys.ray(c, v.divideScalar(l), l, G.STATIC); return !h || h.owner?.type === 'ground';
  }
  /** The fist that is about to come catches the light. */
  private tell(n: Npc, dt: number) {
    const i = n.side > 0 ? PART.foreR : PART.foreL, f = V(n.side * 0.32, 0, 0).multiplyScalar(n.scale).applyQuaternion(n.pose.q[i]).add(n.pose.p[i]), k = n.t / 0.25, big = n.kind === 'brute' ? 1.7 : 1;
    if (Math.random() < dt * 40) this.g.glow.mote(f, V(), (0.03 + 0.05 * k) * big, 0.01, 0.07, 0xffe2b0, 0xff3a12, 0, 0); if (k > 0.8 && !n.hitDone && n.burst !== -1) { n.burst = -1; this.g.glow.mote(f, V(), 0.07 * big, 0.03, 0.14, 0xffd8a8, 0xff3a10, 0, 0); }
  }
  /**
   * Out of sight of the hero, people take the streets: from crossing to crossing, each time the one that brings them closest and that
   * they can walk to in a straight line. Someone who gets nowhere tries another way, and in the end turns up at a corner nobody was watching.
   */
  private route(n: Npc, d: number, dt: number, off = false): Vector3 | null {
    n.markT += dt; if (n.markT > 1.3) { const far = n.mark.distanceTo(n.pos); n.markT = 0; n.mark.copy(n.pos); if (far < 0.5 && (off || (n.seen ? d > 20 && (n.kind === 'leaper' || n.kind === 'brute' || n.kind === 'thug' || n.kind === 'runner' || n.kind === 'shield') : d > 9))) { n.stuck++; n.side *= -1; n.path.length = 0; n.routeT = 0; if (n.stuck > 4) this.elsewhere(n, off); } else if (far > 2) n.stuck = 0; }
    if (!off && (n.seen ? !n.stuck || d < 9 : d < 3)) { n.path.length = 0; return null; }
    const X = n.path[0]; n.routeT -= dt; if (X && Math.hypot(X.x - n.pos.x, X.z - n.pos.z) > 2.4 && n.routeT > 0) return X; if (!X && n.routeT > 0) return null;
    if (!off && !n.seen && d < 28) { const at = this.search(n); if (at) { n.path.length = 0; n.path[0] = at; n.routeT = 2.5; return at; } if (d < 9) { n.path.length = 0; n.routeT = 0.6; return null; } }
    const i = Math.floor((n.pos.x + HALF) / PITCH), j = Math.floor((n.pos.z + HALF) / PITCH); n.routeT = 1.2; if (!cityAt(i, j) && !cityAt(i, j - 1) && !cityAt(i - 1, j)) { n.path.length = 0; return null; }
    const { phys, player: p } = this.g, o = n.pos.clone().setY(n.pos.y + 0.9), last = X?.clone(); n.path.length = 0; let best = 1e9;
    for (let a = -1; a <= 2; a++) for (let b = -1; b <= 2; b++) {
      const x = roadAt(i + a), z = roadAt(j + b), v = V(x - n.pos.x, 0, z - n.pos.z), l = v.length(); if (l < 3 || l > PITCH * 1.35 || (last && Math.hypot(last.x - x, last.z - z) < 1 && n.stuck)) continue;
      const left = Math.hypot(p.pos.x - x, p.pos.z - z), score = off ? l * 0.4 - left + (n.stuck ? Math.random() * 60 : 0) : l * 0.7 + left + (n.stuck ? Math.random() * 40 : 0); if (score >= best) continue; if (phys.ray(o, v.divideScalar(l), l - 0.5, G.STATIC)) continue; best = score; n.path[0] = V(x, n.pos.y, z);
    }
    n.routeT = n.path.length ? 9 : 1.2; return n.path[0] ?? null;
  }
  /**
   * Close by but not to be seen: behind a pier, a wreck, a corner. The crossings lead past him for ever, so people spread out around him
   * instead: each goes for a spot he can walk to in a straight line and from which the hero is in plain view, from his own side first.
   */
  private search(n: Npc): Vector3 | null {
    const { phys, player: p } = this.g, o = n.pos.clone().setY(n.pos.y + 0.9); if (Math.abs(p.pos.y - n.pos.y) > 3) return null;
    const L = this.spots().map((q, i) => ({ q, l: Math.hypot(q.x - o.x, q.z - o.z) + ((i * 7 + n.id * 5 + n.stuck) % 9) * 0.5 })).sort((a, b) => a.l - b.l); // not everybody for the same one
    for (const { q } of L) { const way = V(q.x - o.x, q.y + 0.9 - o.y, q.z - o.z), l = way.length(); if (l > 1.5 && !phys.ray(o, way.divideScalar(l), l, G.STATIC)) return q.clone(); }
    return null;
  }
  private view = { t: -1, at: V(), list: [] as Vector3[] };
  /** Where the hero can be seen from. He himself looks around for it, because the gap between a pier and a wall is easily missed from outside. The same for everybody, for half a second. */
  private spots() {
    const { phys, player: p, ground, time } = this.g, w = this.view; if (time - w.t < 0.5 && time >= w.t && w.at.distanceToSquared(p.pos) < 1) return w.list; w.t = time; w.at.copy(p.pos); w.list = []; const o = p.pos.clone().setY(p.pos.y + 0.9);
    for (let k = 0; k < 32; k++) { const a = (k / 32) * Math.PI * 2, d = V(Math.cos(a), 0, Math.sin(a)), h = phys.ray(o, d, 16, G.STATIC), free = h ? h.t - 0.6 : 16; for (const r of [4, 9, 15]) { if (r > free) break; const x = o.x + d.x * r, z = o.z + d.z * r, y = ground.heightAt(x, z); if (Math.abs(y - p.pos.y) < 2) w.list.push(V(x, y, z)); } }
    return w.list;
  }
  private elsewhere(n: Npc, off: boolean) {
    const { combat, player: p } = this.g; n.stuck = 0; if (combat.sees(n.pos)) return; if (off) { n.gone = true; return; }
    for (let k = 0; k < 8; k++) { const a = Math.random() * 6.283, r = 26 + Math.random() * 18, s = this.g.streetSpot(p.pos.x + Math.cos(a) * r, p.pos.z + Math.sin(a) * r); if (s.distanceTo(p.pos) < 18 || combat.sees(s)) continue; const q = combat.clear(s.x, s.z); n.pos.copy(q); n.mark.copy(q); n.vel.set(0, 0, 0); return; }
  }

  /** A jet pack jump: crouch, fly in an arc, come down fists first. */
  private leap(n: Npc, dt: number) {
    const { g } = this, fly = n.t - 0.35, G0 = 17; if (fly < 0) { n.vel.multiplyScalar(0.8); n.vy = 0; n.hitDone = false; return; }
    if (!n.hitDone) { n.hitDone = true; const d = n.target.clone().sub(n.pos), T = clamp(Math.hypot(d.x, d.z) / 15, 0.75, 1.7); n.vel.set(d.x / T, 0, d.z / T); n.vy = (G0 * T) / 2 + d.y / T; n.high = false; n.yaw = Math.atan2(-d.x, -d.z); g.bus.emit('power', { kind: 'jetpack', p: n.pos.clone(), k: 1 }); g.fx.dust(n.pos, 4, 1.2, V(0, 0.4, 0), 'dirt'); }
    n.vy -= G0 * dt; n.pos.x += n.vel.x * dt; n.pos.z += n.vel.z * dt; n.pos.y += n.vy * dt; if (n.vy > -3) for (const k of [-0.16, 0.16]) g.glow.mote(n.pose.p[1].clone().add(V(k, -0.2, 0)), V(0, -9, 0).addScaledVector(n.vel, 0.5), 0.16, 0.35, 0.22, 0xfff0b8, 0xff5a1a, 0, 1);
    const wall = g.phys.ray(n.pos.clone().setY(n.pos.y + 0.9), V(n.vel.x, 0, n.vel.z).normalize(), 0.7, G.STATIC); if (wall) { n.vel.x *= -0.2; n.vel.z *= -0.2; } const y = g.ground.heightAt(n.pos.x, n.pos.z);
    if (n.vy < 0 && n.pos.y <= y) { n.pos.y = y; n.vy = 0; n.vel.set(0, 0, 0); n.cool = 2 + Math.random() * 1.5; n.go('chase'); g.fx.ring(n.pos, 3.5, 0.3); g.fx.dust(n.pos, 5, 1.6, V(0, 0.3, 0), 'asphalt'); g.ground.crater(n.pos.clone(), 1.1, 0.14); g.bus.emit('impact', { p: n.pos.clone(), energy: 60000, material: 'asphalt', byPlayer: false }); const p = g.player, v = p.pos.clone().sub(n.pos), l = v.length(); if (l < 3 + g.scaling.radius && this.open(n)) { p.hurt(KINDS.leaper.damage, v.setY(0).normalize()); 
g.combat.shove(v.clone().multiplyScalar(7 / (1 + g.scaling.power * 1.4))); 
} }
  }
  private sense(n: Npc, d: number, dir: { x: number; z: number }) {
    const { player: p, phys, scaling: s } = this.g;
    const o = n.pos.clone().setY(n.pos.y + 1.6 * n.scale), t = p.pos.clone().setY(p.pos.y + s.height * 0.7), r = t.sub(o), l = r.length();
    n.seen = d < 55 && !phys.ray(o, r.divideScalar(l), Math.max(0.1, l - s.radius - 0.2), G.STATIC);
    const facing = -Math.sin(n.yaw) * dir.x - Math.cos(n.yaw) * dir.z;
    if ((n.state === 'idle' || n.state === 'walk') && p.downed <= 0 && ((n.seen && (this.g.scaling.scale > 0.4 || d < 3) && (facing > 0.2 || d < 7) && d < 30 + s.power * 10) || n.aware > 0)) {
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
    for (const o of this.g.combat.npcs) { if (o === n || o.down) continue; const dx = n.pos.x - o.pos.x, dz = n.pos.z - o.pos.z, q = dx * dx + dz * dz, m = 0.8 * n.scale; if (q < m * m && q > 1e-5) { const l = Math.sqrt(q); want.x += (dx / l) * 0.8; want.z += (dz / l) * 0.8; const deep = 0.28 * (n.scale + o.scale) - l; if (deep > 0 && n.state !== 'charge') { const g = Math.min(deep, 2.5 * dt); n.pos.x += (dx / l) * g; n.pos.z += (dz / l) * g; } } }
    const { player: p, scaling: S } = this.g, bx = n.pos.x - p.pos.x, bz = n.pos.z - p.pos.z, bl = Math.hypot(bx, bz), room = S.radius + 0.38 * n.scale, close = Math.abs(p.pos.y - n.pos.y) < Math.max(S.height, 1.8 * n.scale) && bl < room + 0.15;
    if (close && bl > 1e-3) { const into = want.x * bx + want.z * bz; if (into < 0) { want.x -= (bx * into) / (bl * bl); want.z -= (bz * into) / (bl * bl); } }
    const k = damp(7, dt); n.vel.x += (want.x * speed - n.vel.x) * k; n.vel.z += (want.z * speed - n.vel.z) * k;
    const st = Math.hypot(n.vel.x, n.vel.z);
    if (st > 0.2 && (!n.far || n.hostile)) { const c = n.pos.clone().setY(n.pos.y + 0.9), v = V(n.vel.x / st, 0, n.vel.z / st), h = this.g.phys.ray(c, v, 0.45 * n.scale + st * dt, G.STATIC | (n.state === 'charge' ? 0 : G.PROP), n.body ?? undefined); if (h) { if (n.state === 'charge') { this.g.destruct.strike(c.addScaledVector(v, h.t), v, 60000, false); this.g.combat.knock(n, v.clone().multiplyScalar(-3).setY(2)); } const into = n.vel.x * h.n.x + n.vel.z * h.n.z; if (into < 0) { n.vel.x -= h.n.x * into; n.vel.z -= h.n.z * into; } } }
    n.pos.x += n.vel.x * dt; n.pos.z += n.vel.z * dt;
    if (close) { // nobody walks into the hero's chest: seen from inside his head, that is a face with nothing behind it
      const x = n.pos.x - p.pos.x, z = n.pos.z - p.pos.z, l = Math.hypot(x, z), miss = room - l, ux = l > 1e-3 ? x / l : -Math.sin(p.yaw), uz = l > 1e-3 ? z / l : -Math.cos(p.yaw);
      if (miss > 0) { const go = Math.min(miss, 5 * dt); if (!this.g.phys.ray(n.pos.clone().setY(n.pos.y + 0.9), V(ux, 0, uz), 0.3 * n.scale + go, G.STATIC)) { n.pos.x += ux * go; n.pos.z += uz * go; } const into = n.vel.x * ux + n.vel.z * uz; if (into < 0) { n.vel.x -= ux * into; n.vel.z -= uz * into; } }
    }
    n.pos.y = this.g.ragdolls.footing(n, dt);
    n.yaw += wrapAngle(face - n.yaw) * damp(9, dt);
  }

  private throwBrick(n: Npc) {
    const { player: p, props, scaling: s } = this.g, o = n.pose.p[PART.foreR].clone().add(V(0, 0.3, 0)), b = props.spawn('brick', o.x, o.y, o.z), T = p.pos.clone().setY(p.pos.y + s.height * 0.6).addScaledVector(p.vel, 0.25), d = T.sub(o), t = clamp(d.length() / 17, 0.25, 1.6);
    const body = props.wake(b); body.wakeUp(); body.setLinvel({ x: d.x / t, y: d.y / t + 7 * t, z: d.z / t }, true); body.setAngvel({ x: 9, y: 4, z: 2 }, true);
    this.g.combat.missiles.push({ prop: b, age: 0, dmg: KINDS[n.kind].damage });
  }
}
