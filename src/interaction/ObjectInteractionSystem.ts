import { Quaternion, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V, clamp } from '../core/util';
import { G, GROUPS, type Body, type Collider } from '../physics/PhysicsSystem';
import type { Prop } from '../city/PropSystem';
import type { Debris } from '../destruction/DestructionSystem';
import type { Npc } from '../combat/Npc';

interface Held { kind: 'prop' | 'shard' | 'npc'; ref: any; body: Body; mass: number; local: Vector3; rot: Quaternion; age: number }

/**
 * Super strength. A held object is still a simulated body: it is pulled to the hand by velocity, so heavy
 * things lag and swing, collide with the world, and fly off with real momentum when released.
 */
export class ObjectInteractionSystem {
  private hold: (Held | null)[] = [null, null];
  private gripWas = [false, false];
  private climb: ({ anchor: Vector3; n: Vector3; ref: any } | null)[] = [null, null];
  readonly climbDelta = V();
  constructor(private g: Game) {}
  held(i: number) { return this.hold[i]; }
  isHeld(c: Collider) { const b = c.parent()?.handle; return b !== undefined && this.hold.some((h) => h && h.body.handle === b); }
  forget(ref: any) { this.hold.forEach((h, i) => { if (h?.ref === ref) this.hold[i] = null; }); }
  releaseClimb() { this.climb = [null, null]; this.g.player.climbing = false; }

  private reach() { if (this.g.powers.type === 'purple' && !this.g.vr.active) return 0.01; return (this.g.vr.active ? 0.34 : 1.25) * this.g.scaling.scale; }

  private tryGrab(i: number) {
    const { player: p, scaling: s, phys, haptics, bus } = this.g, h = p.hands[i], r = this.reach();
    const from = this.g.vr.active ? h.world.clone() : p.eye.clone().addScaledVector(p.gaze, 1.1 * s.scale);
    let best: Held | null = null, bd = Infinity, wall: { c: Collider; o: any } | null = null;
    phys.overlapSphere(from, r, G.PROP | G.DEBRIS | G.RAGDOLL | G.NPC | G.STATIC, (o, c) => {
      if (o.type === 'structure' || o.type === 'landmark') { wall ??= { c, o }; return; }
      const pr = c.projectPoint(from, true); const d = pr ? Math.hypot(pr.point.x - from.x, pr.point.y - from.y, pr.point.z - from.z) : r;
      const other = this.hold[1 - i];
      if (o.type === 'prop') {
        const q = o.ref as Prop; const mass = q.type.mass;
        if (mass > s.liftLimit || this.g.props.bolted(q) || (q.anchored && s.power < 0.5) || (d - (other?.ref === q ? 1 : 0)) >= bd) return;
        bd = d; best = { kind: 'prop', ref: q, body: null as any, mass, local: V(), rot: new Quaternion(), age: 0 };
      } else if (o.type === 'shard') {
        const q = o.ref as Debris; if (q.mass > s.liftLimit || d >= bd) return;
        bd = d; best = { kind: 'shard', ref: q, body: q.body, mass: q.mass, local: V(), rot: new Quaternion(), age: 0 };
      } else if ((o.type === 'npc' || o.type === 'ragdoll') && s.power > 0.5) {
        const q = o.ref as Npc; if (d >= bd || q.kind === 'civilian') return;
        bd = d; best = { kind: 'npc', ref: q, body: null as any, mass: 85, local: V(), rot: new Quaternion(), age: 0 };
      }
    });
    if (best) {
      const b = best as Held;
      if (b.kind === 'prop') { b.body = this.g.props.loosen(b.ref); b.ref.held = true; b.ref.thrownByPlayer = true; b.ref.thrownAt = null; for (let k = 0; k < b.body.numColliders(); k++) b.body.collider(k).setCollisionGroups(GROUPS.held); }
      else if (b.kind === 'npc') { b.body = this.g.combat.seize(b.ref); if (!b.body) return; }
      else { b.ref.held = true; b.body.collider(0).setCollisionGroups(GROUPS.held); }
      b.body.wakeUp();
      const t = b.body.translation(), q = b.body.rotation(), qi = h.quat.clone().invert();
      // Remember how the object sat relative to the hand, but bring the grip point to the palm.
      const pr = b.body.collider(0).projectPoint(from, true)!.point, c = V(t.x, t.y, t.z), gap = V(from.x - pr.x, from.y - pr.y, from.z - pr.z);
      b.local.copy(c).add(gap).sub(from).applyQuaternion(qi); b.rot.copy(qi).multiply(new Quaternion(q.x, q.y, q.z, q.w));
      if (b.kind === 'npc') { b.local.set(0, 0, 0); b.rot.identity(); }
      this.hold[i] = b;
      bus.emit('grab', { hand: i, mass: b.mass }); haptics.pulse(i, clamp(0.25 + b.mass / 3000, 0.25, 1), 70 + clamp(b.mass / 20, 0, 120));
      return;
    }
    if (wall && s.power > 0.5) { // hang on to the building
      const w = wall as { c: Collider; o: any }, pr = w.c.projectPoint(from, false)?.point, n = pr ? V(from.x - pr.x, 0, from.z - pr.z) : V();
      if (n.lengthSq() < 1e-6) n.copy(p.gaze).setY(0).negate(); n.normalize();
      this.climb[i] = { anchor: h.world.clone(), n, ref: w.o }; haptics.pulse(i, 0.5, 40); bus.emit('grab', { hand: i, mass: 40 });
    }
  }

  private release(i: number) {
    const h = this.hold[i], { player: p, scaling: s, bus, haptics } = this.g;
    if (!h) return;
    this.hold[i] = null;
    if (this.hold[1 - i]?.ref === h.ref) return; // the other hand still has it
    if (h.kind === 'prop') { h.ref.held = false; if (h.ref.gone || !h.ref.body) return; h.ref.thrownAt = h.ref.pos.clone(); for (let k = 0; k < h.body.numColliders(); k++) h.body.collider(k).setCollisionGroups(GROUPS.prop); }
    else if (h.kind === 'shard') { h.ref.held = false; if (!this.g.destruct.debris.includes(h.ref)) return; h.body.collider(0).setCollisionGroups(GROUPS.debris); }
    const hv = p.hands[i].relVel, sp = hv.length();
    let v: Vector3;
    if (this.g.vr.active) {
      // The swing of the arm, amplified by strength and limited by mass
      const k = s.throwBoost * clamp(1.25 - h.mass / (s.liftLimit * 1.4), 0.45, 1.2);
      v = hv.clone().multiplyScalar(sp > 1.2 ? k : 1).add(p.vel);
    } else v = p.gaze.clone().multiplyScalar([9, 26, 40][Math.round(s.power)] * clamp(1.2 - h.mass / (s.liftLimit * 1.3), 0.4, 1)).add(V(0, 2.5, 0)).add(p.vel);
    h.body.setLinvel(v.clampLength(0, 75), true);
    if (h.kind === 'npc') this.g.combat.thrown(h.ref, v);
    if (v.length() > 4) { bus.emit('throwObj', { p: p.hands[i].world.clone(), mass: h.mass, speed: v.length() }); haptics.pulse(i, 0.7, 90); }
  }

  update(dt: number, raw: number) {
    const { player: p, scaling: s, input } = this.g;
    this.climbDelta.set(0, 0, 0);
    for (let i = 0; i < 2; i++) {
      const grip = !this.g.menu.open && input.hands[i].grip > (this.gripWas[i] ? 0.35 : 0.6) && p.downed <= 0;
      if (grip && !this.hold[i] && !this.climb[i]) { if (!this.gripWas[i] || (this.g.vr.active && p.hands[i].relVel.length() < 3)) this.tryGrab(i); }
      if (!grip) { if (this.hold[i]) this.release(i); if (this.climb[i]) { this.climb[i] = null; if (!this.climb[1 - i]) { p.climbing = false; p.vel.copy(p.hands[i].vel).multiplyScalar(-1.1).clampLength(0, 14); } } }
      this.gripWas[i] = grip;
    }
    // Climbing: the wall is fixed, so the body moves instead of the hand. Yanking hard tears a piece out.
    const act = this.climb.filter((c) => c).length;
    if (act && this.g.transform.stage > 0) {
      for (let i = 0; i < 2; i++) {
        const c = this.climb[i]; if (!c) continue;
        const d = c.anchor.clone().sub(p.hands[i].world), out = -d.dot(c.n);
        if ((p.grounded && out > 0.3 * s.scale) || p.hands[i].relVel.dot(c.n) > 3.4 * s.scale) { this.rip(i, c); continue; }
        if (!p.grounded || d.y > 0.05) this.climbDelta.add(d.clampLength(0, 0.6).multiplyScalar(1 / act));
      }
      p.climbing = this.climb.some((c) => c) && (!p.grounded || this.climbDelta.y > 0.02);
      if (!this.g.vr.active && this.climb[0]) { this.climbDelta.set(0, input.move.y * 5 * s.scale * raw, 0); p.climbing = true; for (const c of this.climb) c?.anchor.add(this.climbDelta); }
    } else p.climbing = false;

    // Carry
    const two = this.hold[0] && this.hold[1] && this.hold[0].ref === this.hold[1].ref;
    for (let i = 0; i < 2; i++) {
      const h = this.hold[i]; if (!h || (two && i === 1) || dt <= 0) continue;
      if (h.kind === 'prop' && (h.ref.gone || h.ref.body !== h.body)) { this.hold[i] = null; continue; }
      if (h.kind === 'shard' && !this.g.destruct.debris.includes(h.ref)) { this.hold[i] = null; continue; }
      h.age += raw;
      const hd = p.hands[i], target = h.local.clone().applyQuaternion(hd.quat).add(hd.world), rot = hd.quat.clone().multiply(h.rot);
      if (two) { const o = this.hold[1]!, h2 = p.hands[1]; target.add(o.local.clone().applyQuaternion(h2.quat).add(h2.world)).multiplyScalar(0.5); rot.slerp(h2.quat.clone().multiply(o.rot), 0.5); }
      if (!this.g.vr.active) { // hold in front of the view, clear of the body
        const size = h.kind === 'prop' ? Math.max(...(h.ref as Prop).type.half) : 0.6;
        target.copy(p.eye).addScaledVector(p.gaze, 0.9 * s.scale + size * 1.05).add(V(0, size > 1 ? 0.35 * s.scale : -0.1, 0));
      }
      const t = h.body.translation(), q = h.body.rotation(), heavy = clamp(h.mass / s.liftLimit, 0, 1);
      const rate = Math.min(1 / Math.max(dt, 1e-3), (26 - heavy * 17) * (raw / Math.max(dt, 1e-4)) ** 0.5);
      const v = target.sub(V(t.x, t.y, t.z)).multiplyScalar(rate * Math.min(1, h.age * 4 + 0.25)).add(p.vel).clampLength(0, 60 + p.vel.length());
      h.body.setLinvel(v, true);
      const dq = rot.multiply(new Quaternion(q.x, q.y, q.z, q.w).invert()); if (dq.w < 0) dq.set(-dq.x, -dq.y, -dq.z, -dq.w);
      const a = 2 * Math.acos(clamp(dq.w, -1, 1)), sn = Math.sqrt(1 - dq.w * dq.w), k = sn > 1e-3 ? (a / sn) * rate * 0.8 : 0;
      h.body.setAngvel(V(dq.x, dq.y, dq.z).multiplyScalar(k).clampLength(0, 22), true);
      if (h.mass > 400 && Math.random() < raw * 9) this.g.haptics.pulse(i, 0.08 + heavy * 0.25, 30);
    }
  }
  private rip(i: number, c: { anchor: Vector3; n: Vector3; ref: any }) {
    this.climb[i] = null;
    if (c.ref.type === 'landmark') { this.g.destruct.strike(c.anchor, c.n, 90000 * this.g.scaling.power, true); this.g.haptics.pulse(i, 1, 140); return; }
    const before = new Set(this.g.destruct.debris);
    this.g.destruct.damage(c.ref.ref, c.anchor, c.n, 0.55 + this.g.scaling.power * 0.28, true);
    this.g.bus.emit('impact', { p: c.anchor, energy: 40000, material: c.ref.ref.spec.material, byPlayer: true });
    this.g.haptics.pulse(i, 1, 140);
    const fresh = this.g.destruct.debris.filter((q) => !before.has(q)).sort((a, b) => b.area - a.area)[0];
    if (fresh) { fresh.held = true; fresh.body.collider(0).setCollisionGroups(GROUPS.held); this.hold[i] = { kind: 'shard', ref: fresh, body: fresh.body, mass: fresh.mass, local: V(), rot: new Quaternion(), age: 0 }; }
  }
}
