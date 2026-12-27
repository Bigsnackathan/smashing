import type { Game } from '../core/Game';
import { V, clamp, lerp, smooth } from '../core/util';
import { G } from '../physics/PhysicsSystem';

/** Hold to charge, release to launch where you look; the landing gives the energy back to the street. */
export class SuperJumpSystem {
  charge = 0; gravity = 14; private wasDown = false; private tick = 0;
  lastLanding = 0;
  constructor(private g: Game) {}
  update(raw: number) {
    const { input, player: p, scaling: s, haptics } = this.g;
    this.gravity = lerp(11, 17, clamp(s.power, 0, 1));
    const canJump = (p.grounded || p.climbing || p.airTime < 0.12) && p.downed <= 0;
    if (input.jump && canJump) {
      if (s.power < 0.5) { if (!this.wasDown) this.launch(0.2); }
      else {
        this.charge = Math.min(1, this.charge + raw / 0.95); this.tick -= raw;
        if (this.tick < 0) { this.tick = 0.09; haptics.pulse('both', 0.12 + this.charge * 0.6, 50); }
      }
    }
    if (!input.jump && this.wasDown && this.charge > 0) { if (canJump) this.launch(this.charge); this.charge = 0; }
    this.wasDown = input.jump;
  }
  private launch(c: number) {
    const { player: p, scaling: s, input } = this.g;
    if (s.power < 0.5) { p.vel.y = s.jumpSpeed; this.g.bus.emit('jump', { p: p.pos.clone(), power: 0 }); }
    else {
      const v = s.jumpSpeed * lerp(0.42, 1, c), g = p.gaze.clone();
      const pitch = clamp(g.y, -0.2, 0.95), flat = V(g.x, 0, g.z); if (flat.lengthSq() < 1e-4) flat.set(0, 0, -1); flat.normalize();
      const stick = Math.hypot(input.move.x, input.move.y);
      // Looking up means height, looking level or pushing the stick means distance.
      const fwd = clamp(Math.max(stick, smooth(0.95, 0.15, pitch) * 0.75), 0, 1) * 0.72;
      p.vel.x = p.vel.x * 0.4 + flat.x * v * fwd; p.vel.z = p.vel.z * 0.4 + flat.z * v * fwd;
      p.vel.y = v * lerp(1, 0.78, fwd);
      this.g.bus.emit('jump', { p: p.pos.clone(), power: c * s.power });
      this.g.haptics.pulse('both', 0.9, 160);
      if (p.pos.y - this.g.ground.heightAt(p.pos.x, p.pos.z) < 1) this.g.ground.crater(p.pos, 0.8 + c * s.power, 0.12 + c * 0.12 * s.power);
      this.g.fx.dust(p.pos.clone(), 4, 1.5 + c * 2, V(0, 0.4, 0), 'asphalt');
      this.g.shock(p.pos, 3 + c * 3 * s.power, c * 3 * s.power, 'land', true);
    }
    p.grounded = false; p.climbing = false; p.pos.y += 0.06; this.g.interact.releaseClimb();
  }
  landed(speed: number) {
    const { player: p, scaling: s, destruct, bus } = this.g;
    this.lastLanding = speed;
    bus.emit('land', { p: p.pos.clone(), speed, stage: s.power });
    if (s.power < 0.5) { if (speed > 14) p.hurt((speed - 14) * 6, V(0, 1, 0)); return; }
    if (speed < 9) return;
    const k = (speed / 30) * (0.6 + s.power * 0.5), below = p.pos.clone().setY(p.pos.y - 0.1);
    const h = this.g.phys.ray(p.pos.clone().setY(p.pos.y + 0.5), V(0, -1, 0), 1.6, G.STATIC);
    if (h?.owner?.type === 'structure') destruct.damage(h.owner.ref, below, V(0, -1, 0), clamp(1.3 + k * 2.1, 1.2, 5.5), true);
    else if (h?.owner?.type === 'landmark') this.g.landmarks.strike(below, V(0, -1, 0), 30000 * speed * s.power, true, 1.5);
    else if (p.pos.y - this.g.ground.heightAt(p.pos.x, p.pos.z) < 1.2) this.g.ground.crater(p.pos, 1.3 + k * 2.6, 0.25 + k * 0.55);
    this.g.fx.dust(below, 6, 2 + k * 3, V(0, 0.3, 0), 'asphalt');
    this.g.shock(p.pos, 5 + k * 8, 2 + k * 6, 'land', true);
    this.g.haptics.pulse('both', clamp(0.4 + k, 0, 1), 220); p.shake = Math.min(2, p.shake + k * 1.6);
  }
}
