import type { Game } from '../core/Game';
import { AdditiveBlending, CylinderGeometry, DoubleSide, Mesh, MeshBasicMaterial, RingGeometry, type Vector3 } from 'three';
import { V, clamp, lerp } from '../core/util';
import { G } from '../physics/PhysicsSystem';

/** Hold to charge, release to launch where you look; the landing gives the energy back to the street. */
export class SuperJumpSystem {
  charge = 0; gravity = 14; private wasDown = false; private tick = 0;
  lastLanding = 0;
  constructor(private g: Game) {}
  private queued = 0; private queuedFor = 0; private from: Vector3 | null = null; private peak = 0;
  /** Longest leap of this session in metres. */
  best = 0;
  update(raw: number) {
    if (!this.g.powers.green && !(this.g.suit.kid && this.g.scaling.power < 0.5)) { this.gravity = 16; this.charge = 0; this.from = null; if (this.mark) this.mark.visible = false; return; }
    const { input, player: p, scaling: s, haptics } = this.g;
    this.gravity = lerp(11, 20, clamp(s.power, 0, 1)); this.queuedFor -= raw; if (this.from) this.peak = Math.max(this.peak, p.pos.y);
    if (input.cancel) { this.charge = this.queued = 0; this.wasDown = false; } // the controller went to sleep, nobody let go
    const canJump = (p.grounded || p.climbing || p.airTime < 0.12) && p.downed <= 0;
    if (input.jump && p.downed <= 0) {
      if (s.power < 0.5) { if (!this.wasDown && canJump) this.launch(0.2); }
      else { // winds up in the air too, so one leap can follow straight on another
        this.charge = Math.min(1, this.charge + raw / 0.9); this.tick -= raw;
        if (this.tick < 0) { this.tick = 0.09; haptics.pulse('both', 0.12 + this.charge * 0.6, 50); }
      }
    }
    if (!input.jump && this.wasDown && this.charge > 0) { if (canJump) this.launch(this.charge); else { this.queued = this.charge; this.queuedFor = 0.7; } this.charge = 0; }
    if (this.queued && canJump) { if (this.queuedFor > 0) this.launch(this.queued); this.queued = 0; }
    this.wasDown = input.jump; this.aim();
  }
  /** Look level for distance, up for height. The leap always leaves the ground at a useful angle. */
  private velocity(c: number) {
    const { player: p, scaling: s } = this.g, v = s.jumpSpeed * lerp(0.2, 1, c), g = p.gaze, flat = V(g.x, 0, g.z), up = clamp(Math.asin(clamp(g.y, -1, 1)) * 0.95 + 0.7, 0.3, 1.52);
    if (flat.lengthSq() < 1e-4) flat.set(-Math.sin(p.yaw), 0, -Math.cos(p.yaw)); return flat.normalize().multiplyScalar(Math.cos(up) * v).setY(Math.sin(up) * v);
  }
  private mark: Mesh | null = null;
  /** While a leap winds up, a ring shows where it would come down. */
  private aim() {
    const { g } = this; if (!this.mark) { this.mark = new Mesh(new RingGeometry(0.82, 1, 40).rotateX(-Math.PI / 2), new MeshBasicMaterial({ color: 0xffa04a, transparent: true, opacity: 0.85, blending: AdditiveBlending, depthWrite: false, depthTest: false, side: DoubleSide, fog: false })); this.mark.renderOrder = 8; this.mark.frustumCulled = false; const beam = new Mesh(new CylinderGeometry(0.05, 0.12, 9, 8, 1, true).translate(0, 4.5, 0), this.mark.material); beam.renderOrder = 8; beam.frustumCulled = false; this.mark.add(beam); g.render.scene.add(this.mark); }
    this.mark.visible = this.charge > 0.08; if (!this.mark.visible) return;
    const v = this.velocity(this.charge), q = g.player.pos.clone(), n = V(); let y = 0;
    for (let i = 0; i < 160; i++) {
      n.copy(q).addScaledVector(v, 0.12); v.y -= this.gravity * 0.12; const ground = Math.max(-4.4, g.ground.heightAt(n.x, n.z)), d = n.clone().sub(q), l = d.length(), h = i > 1 ? g.phys.ray(q, d.divideScalar(l), l, G.STATIC) : null;
      if (h) { q.addScaledVector(d, h.t); y = q.y; break; } q.copy(n); y = ground; if (q.y <= ground) break;
    }
    this.mark.position.set(q.x, y + 0.3, q.z); this.mark.scale.setScalar(2 + g.player.pos.distanceTo(q) * 0.022);
  }
  private launch(c: number) {
    const { player: p, scaling: s } = this.g;
    if (s.power < 0.5) { p.vel.y = s.jumpSpeed; this.g.bus.emit('jump', { p: p.pos.clone(), power: 0 }); }
    else {
      p.vel.copy(this.velocity(c)); this.from = p.pos.clone(); this.peak = p.pos.y;
      this.g.bus.emit('jump', { p: p.pos.clone(), power: c * s.power });
      this.g.haptics.pulse('both', 1, 220); p.shake = Math.min(1.6, p.shake + c * 0.7 * s.power);
      if (p.pos.y - this.g.ground.heightAt(p.pos.x, p.pos.z) < 1) this.g.ground.crater(p.pos, 1 + c * 1.9 * s.power, 0.15 + c * 0.32 * s.power);
      this.g.fx.dust(p.pos.clone(), 5, 2 + c * 3, V(0, 0.4, 0), 'asphalt');
      this.g.shock(p.pos, 4 + c * 6 * s.power, 1 + c * 4 * s.power, 'land', true);
    }
    p.grounded = false; p.climbing = false; p.pos.y += 0.06; this.g.interact.releaseClimb();
  }
  /** Returns the fall speed that is left after going through what was hit. */
  landed(speed: number): number {
    if (this.g.powers.kit?.soft) speed *= 0.25;
    const { player: p, scaling: s, destruct, bus } = this.g;
    this.lastLanding = speed;
    if (this.from) { const far = Math.hypot(p.pos.x - this.from.x, p.pos.z - this.from.z), high = this.peak - this.from.y; if (far > 90 || high > 90) { const record = far > this.best + 1; this.best = Math.max(this.best, far); bus.emit('toast', { text: `${record ? 'LONGEST LEAP' : 'LEAP'} ${Math.round(far)} m, ${Math.round(high)} m HIGH` }); } this.from = null; }
    bus.emit('land', { p: p.pos.clone(), speed, stage: s.power });
    if (s.power < 0.5) { if (speed > 14) p.hurt((speed - 14) * 6, V(0, 1, 0)); return 0; }
    if (speed < 9) return 0;
    const k = Math.min(3.3, (speed / 30) * (0.6 + s.power * 0.5)), below = p.pos.clone().setY(p.pos.y - 0.1); let left = 0;
    const h = this.g.phys.ray(p.pos.clone().setY(p.pos.y + 0.5), V(0, -1, 0), 1.6, G.STATIC);
    if (h?.owner?.type === 'structure') { destruct.damage(h.owner.ref, below, V(0, -1, 0), clamp(1.6 + k * 2.1, 1.4, 6), true); if (speed > 22) left = speed * 0.66; } // straight through the roof, floor after floor
    else if (h?.owner?.type === 'landmark') this.g.landmarks.strike(below, V(0, -1, 0), 30000 * speed * s.power, true, 1.5);
    else if (p.pos.y - this.g.ground.heightAt(p.pos.x, p.pos.z) < 1.2) {
      this.g.ground.crater(p.pos, 1.3 + k * 2.4, 0.25 + k * 0.6);
      if (k > 1.6) { const a = Math.random() * 6.28; for (let i = 0; i < 4; i++) this.g.ground.fissure(p.pos.clone(), V(Math.cos(a + i * 1.57), 0, Math.sin(a + i * 1.57)), 5 + k * 4, 0.5 + k * 0.25); }
    }
    // Buildings beside the crater take the blow too
    if (k > 1.4) { let n = 3; for (const st of destruct.near(p.pos, 3 + k * 2.5)) { if (st === h?.owner?.ref || n-- <= 0) continue; const e = st.spec, at = V(clamp(p.pos.x, e.x - st.w / 2, e.x + st.w / 2), p.pos.y + 1.6, clamp(p.pos.z, e.z - st.d / 2, e.z + st.d / 2)), d = at.clone().sub(p.pos).setY(0).normalize(); destruct.damage(st, at, d, 1.2 + k * 1.1, true); } this.g.hitStop = Math.max(this.g.hitStop, 0.07); }
    this.g.fx.dust(below, 8, 2 + k * 3, V(0, 0.3, 0), 'asphalt');
    this.g.shock(p.pos, 5 + k * 8, 2 + k * 6, 'land', true);
    this.g.haptics.pulse('both', clamp(0.4 + k, 0, 1), 260); p.shake = Math.min(2, p.shake + k * 1.6);
    return left;
  }
}
