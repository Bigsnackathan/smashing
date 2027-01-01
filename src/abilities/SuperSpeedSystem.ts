import { Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V, clamp } from '../core/util';
import { G } from '../physics/PhysicsSystem';
import type { Structure } from '../destruction/Structure';

/** Sprinting that turns the body into a projectile: wind, wake, and walls that do not stop you. */
export class SuperSpeedSystem {
  on = false; private wake = 0; private trail = 0; private hitCool = 0;
  constructor(private g: Game) {}
  get speed() { return Math.hypot(this.g.player.vel.x, this.g.player.vel.z); }
  targetSpeed(mag: number) {
    const s = this.g.scaling;
    return mag * (this.on ? s.run : s.walk);
  }
  update(dt: number) {
    const { input, scaling, bus, player } = this.g;
    if (input.sprint && !this.g.powers.ownsSprint) { this.on = !this.on; if (scaling.power > 0.5) bus.emit('speed', { on: this.on }); this.g.haptics.pulse(0, 0.4, 60); }
    if (this.on && input.move.x === 0 && input.move.y === 0 && this.speed < 1.5 && player.grounded) this.on = false;
    const v = this.speed;
    if (v < 13 || scaling.power < 0.5) return;
    this.trail -= dt; this.wake -= dt;
    if (this.trail < 0 && player.grounded) { this.trail = 0.07; this.g.fx.dust(player.pos.clone(), 1, 1 + scaling.power * 0.5, V(-player.vel.x / v, 0.25, -player.vel.z / v), 'dirt'); }
    if (this.wake < 0) { // slipstream drags loose things and knocks people over
      this.wake = 0.12;
      const p = player.pos.clone().addScaledVector(player.vel, 0.05).setY(player.pos.y + 1);
      this.g.props.push(p, 4 + scaling.power, player.vel, v * 0.16);
      this.g.combat.wake(p, 2.6 + scaling.power * 0.6, player.vel);
      if (v > 26) this.g.destruct.shatterGlass(p, 6.5, 2);
    }
  }
  /** Runs before collision: fast, heavy bodies break the wall instead of stopping at it. */
  smashThrough(dt: number) {
    this.hitCool -= dt;
    const { player: p, scaling: s, phys } = this.g, v = p.vel.length();
    if (s.power < 0.6 || v < 12 || this.hitCool > 0) return;
    const d = p.vel.clone().divideScalar(v), c = p.pos.clone().setY(p.pos.y + s.height * 0.55), r = s.radius * 1.1;
    const h = phys.sweep(c, d, r, v * dt + 0.8, G.STATIC | G.PROP);
    if (!h || !h.owner) return;
    if (this.g.powers.kit?.climbs && h.owner.type !== 'prop') return;
    if (h.owner.type === 'structure') {
      if (Math.abs(h.n.y) > 0.7 && !(d.y > 0.5)) return; // floors and roofs are the landing system's job
      const st = h.owner.ref as Structure, e = 0.5 * s.mass * v * v * (1 + s.power * 2);
      const at = c.clone().addScaledVector(d, h.t + r);
      const n = this.g.destruct.damage(st, at, d, Math.min(5.5, Math.max(s.height * 0.62, this.g.destruct.radiusFor(e, st.spec.material))), true);
      this.g.bus.emit('impact', { p: at, energy: e, material: st.spec.material, byPlayer: true });
      this.g.haptics.pulse('both', 1, 140); p.shake = Math.min(1.4, p.shake + 0.8);
      if (n) p.vel.multiplyScalar(clamp(1 - 0.24 / s.power, 0.6, 0.94));
      this.hitCool = 0.06;
    } else if (h.owner.type === 'landmark' && Math.abs(h.n.y) < 0.7) {
      const at = c.clone().addScaledVector(d, h.t + r); this.g.landmarks.strike(at, d, s.mass * v * v * (2 + s.power * 3), true, 1); this.g.bus.emit('impact', { p: at, energy: s.mass * v * v, material: h.owner.ref.mat, byPlayer: true }); this.hitCool = 0.12;
    } else if (h.owner.type === 'prop') {
      this.g.props.hit(h.owner.ref, c.clone().addScaledVector(d, h.t), d, 0.5 * s.mass * v * v * 0.8, true);
      this.g.haptics.pulse('both', 0.8, 90); p.vel.multiplyScalar(0.93); this.hitCool = 0.05;
    }
  }
}
void Vector3;
