import { Quaternion, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V, clamp, smooth } from '../core/util';
import { G, GROUPS, type Body, type Collider } from '../physics/PhysicsSystem';
import type { Prop } from '../city/PropSystem';
import type { Debris } from '../destruction/DestructionSystem';
import type { Npc } from '../combat/Npc';

interface Held {
  kind: 'prop' | 'shard' | 'npc'; ref: any; body: Body; mass: number; age: number;
  /** Where its centre sits and how it is turned, seen from the hand; and the point of it that lies in the palm, seen from the object. */
  local: Vector3; rot: Quaternion; grip: Vector3;
  /** Where the hand wanted it in the last frame, and for how long it has been hopelessly far from there. */
  want: Vector3 | null; far: number;
}
/** How much of his arm's speed a thing takes along, 1 for a pebble: the arm also has to get the thing itself moving, and a stronger one minds its weight less. */
export const heft = (mass: number, lift: number) => 1 / Math.sqrt(1 + mass / (1080 * (lift / 2600) ** 0.38));
/** Something just let go. It passes through the hand and body that threw it until it is clear of them. */
interface Freed { h: Held; t: number }
const fresh = (kind: Held['kind'], ref: any, body: Body, mass: number): Held => ({ kind, ref, body, mass, age: 0, local: V(), rot: new Quaternion(), grip: V(), want: null, far: 0 });
const quat = (q: { x: number; y: number; z: number; w: number }) => new Quaternion(q.x, q.y, q.z, q.w);

/**
 * Super strength. A held object is still a simulated body: it is pulled to the hand by velocity, so heavy
 * things lag and swing, collide with the world, and fly off with real momentum when released.
 */
export class ObjectInteractionSystem {
  private hold: (Held | null)[] = [null, null];
  private gripWas = [false, false];
  private climb: ({ anchor: Vector3; n: Vector3; ref: any } | null)[] = [null, null];
  readonly climbDelta = V(); private freed: Freed[] = []; private was: Vector3 | null = null;
  constructor(private g: Game) {}
  held(i: number): Held | null { return this.hold[i] ?? this.g.hammer?.load(i) ?? null; }
  isHeld(c: Collider) { const b = c.parent()?.handle; return b !== undefined && this.hold.some((h) => h && h.body.handle === b); }
  forget(ref: any) { this.hold.forEach((h, i) => { if (h?.ref === ref) this.hold[i] = null; }); }
  /** True while the thing itself still exists: it may have burst, burnt out or been cleared away in the hand. */
  private alive(h: Held) { return h.kind === 'prop' ? !h.ref.gone && h.ref.body === h.body : h.kind === 'shard' ? this.g.destruct.debris.includes(h.ref) : !!h.ref.ragdoll?.bodies.includes(h.body); }
  private regroup(h: Held, to: number) { for (const b of h.kind === 'npc' ? (h.ref as Npc).ragdoll!.bodies : [h.body]) for (let k = 0; k < b.numColliders(); k++) b.collider(k).setCollisionGroups(to); }
  /** The player was moved in one jump: what he holds jumps with him instead of chasing him across the map. */
  shift(by: Vector3) {
    this.releaseClimb(); this.was?.add(by); let last: any = null;
    for (const h of this.hold) {
      if (!h) continue; h.want = null; h.far = 0; if (h.ref === last || !this.alive(h)) continue; last = h.ref;
      for (const b of h.kind === 'npc' ? (h.ref as Npc).ragdoll!.bodies : [h.body]) { const t = b.translation(); b.setTranslation({ x: t.x + by.x, y: t.y + by.y, z: t.z + by.z }, true); }
      if (h.kind === 'prop') { h.ref.pos.add(by); this.g.props.relocate(h.ref); }
    }
  }
  releaseClimb() { this.climb = [null, null]; this.g.player.climbing = false; }

  private reach() { if (this.g.powers.type === 'purple' && !this.g.vr.active) return 0.01; return (this.g.vr.active ? 0.34 : 1.25) * this.g.scaling.scale; }

  private tryGrab(i: number) {
    const { player: p, scaling: s, phys, haptics, bus } = this.g, h = p.hands[i], r = this.reach();
    const from = this.g.vr.active ? h.world.clone() : p.eye.clone().addScaledVector(p.gaze, 1.1 * s.scale);
    let best: Held | null = null, bd = Infinity, wall: { c: Collider; o: any } | null = null;
    phys.overlapSphere(from, r, G.PROP | G.DEBRIS | G.RAGDOLL | G.NPC | G.STATIC, (o, c) => {
      if (o.type === 'structure' || o.type === 'landmark') { if (!o.ref.gone) wall ??= { c, o }; return; } // not from a piece that is hanging loose itself
      const pr = c.projectPoint(from, true); const d = pr ? Math.hypot(pr.point.x - from.x, pr.point.y - from.y, pr.point.z - from.z) : r;
      const other = this.hold[1 - i];
      if (o.type === 'prop') {
        const q = o.ref as Prop; const mass = q.type.mass;
        if (mass > s.liftLimit || this.g.props.bolted(q) || (q.anchored && s.power < 0.5) || (d - (other?.ref === q ? 1 : 0)) >= bd) return;
        bd = d; best = fresh('prop', q, null as any, mass);
      } else if (o.type === 'shard') {
        const q = o.ref as Debris; if (q.mass > s.liftLimit || d >= bd) return;
        bd = d; best = fresh('shard', q, q.body, q.mass);
      } else if ((o.type === 'npc' || o.type === 'ragdoll') && s.power > 0.5) {
        const q = o.ref as Npc; if (d >= bd || q.kind === 'civilian') return;
        bd = d; best = fresh('npc', q, null as any, 85);
      }
    });
    if (best) {
      const b = best as Held;
      if (b.kind === 'prop') { b.body = this.g.props.loosen(b.ref); b.ref.held = true; b.ref.thrownByPlayer = true; b.ref.thrownAt = null; this.regroup(b, GROUPS.held); }
      else if (b.kind === 'npc') { b.body = this.g.combat.seize(b.ref); if (!b.body) return; }
      else { b.ref.held = true; this.regroup(b, GROUPS.held); }
      b.body.wakeUp(); this.freed = this.freed.filter((f) => f.h.ref !== b.ref); if (this.hold[1 - i]?.ref === b.ref) b.age = this.hold[1 - i]!.age;
      const t = b.body.translation(), q = b.body.rotation(), qi = h.quat.clone().invert();
      // Remember how the object sat relative to the hand, but bring the grip point to the palm.
      const pr = b.body.collider(0).projectPoint(from, true)!.point, c = V(t.x, t.y, t.z), gap = V(from.x - pr.x, from.y - pr.y, from.z - pr.z);
      b.local.copy(c).add(gap).sub(from).applyQuaternion(qi); b.rot.copy(qi).multiply(quat(q));
      b.grip.set(pr.x, pr.y, pr.z).sub(c).applyQuaternion(quat(q).invert());
      if (b.kind === 'npc') { b.local.set(0, 0, 0); b.grip.set(0, 0, 0); b.rot.identity(); }
      this.hold[i] = b;
      bus.emit('grab', { hand: i, mass: b.mass }); haptics.pulse(i, clamp(0.25 + b.mass / 3000, 0.25, 1), 70 + clamp(b.mass / 20, 0, 120));
      return;
    }
    if (wall && s.power > 0.5) { // hang on to the building
      const w = wall as { c: Collider; o: any }, pr = w.c.projectPoint(from, false)?.point, n = pr ? V(from.x - pr.x, 0, from.z - pr.z) : V(); if (w.c.containsPoint(from)) n.negate(); // a hand already in the wall is still on its outside
      if (n.lengthSq() < 1e-6) n.copy(p.gaze).setY(0).negate(); n.normalize();
      this.climb[i] = { anchor: h.world.clone(), n, ref: w.o }; haptics.pulse(i, 0.5, 40); bus.emit('grab', { hand: i, mass: 40 });
    }
  }

  /** Opens a hand. A dropped thing was not thrown: it slipped away, or became too heavy. */
  private release(i: number, dropped = false) {
    const h = this.hold[i], { player: p, scaling: s, bus, haptics } = this.g;
    if (!h) return;
    this.hold[i] = null; const other = this.hold[1 - i];
    if (other?.ref === h.ref) { if (this.alive(h)) this.rebase(other!, 1 - i); return; } // the other hand still has it
    if (h.kind !== 'npc') h.ref.held = false;
    if (!this.alive(h)) return;
    if (h.kind === 'prop') h.ref.thrownAt = h.ref.pos.clone();
    const hv = p.hands[i].swing, sp = hv.length(), run = p.vel.clone(); if (p.grounded) run.y = Math.max(0, run.y); // what keeps the feet on the ground does not pull down a throw
    let v: Vector3;
    if (dropped) v = run;
    else if (this.g.vr.active) {
      // The swing of the arm, amplified by strength and limited by mass. Something put down gently stays where it is put.
      const k = Math.max(1, s.throwBoost * 1.5 * heft(h.mass, s.liftLimit)), S = s.rigScale;
      v = hv.clone().multiplyScalar(1 + (k - 1) * smooth(0.7 * S, 1.8 * S, sp)).add(run);
    } else v = p.gaze.clone().multiplyScalar([9.5, 36, 64][Math.round(s.power)] * heft(h.mass, s.liftLimit)).add(V(0, 2.5, 0)).add(run);
    h.body.setLinvel(v.clampLength(0, 75), true);
    if (h.kind === 'npc') this.g.combat.thrown(h.ref, v);
    this.regroup(h, GROUPS.held); this.freed.push({ h, t: 0 });
    if (v.length() > 4 && !dropped) { bus.emit('throwObj', { p: p.hands[i].world.clone(), mass: h.mass, speed: v.length() }); haptics.pulse(i, 0.7, 90); }
  }
  /** One hand lets go of a thing held by two: the other keeps it exactly as it is now. */
  private rebase(h: Held, i: number) {
    const hd = this.g.player.hands[i], t = h.body.translation(), q = quat(h.body.rotation()), qi = hd.quat.clone().invert(); h.want = null; if (h.kind === 'npc') return;
    h.local.set(t.x, t.y, t.z).sub(hd.world).applyQuaternion(qi); h.rot.copy(qi).multiply(q); h.grip.copy(hd.world).sub(V(t.x, t.y, t.z)).applyQuaternion(q.invert());
  }
  /** Gives a thrown thing its normal contacts back as soon as it has left the hands and the body. */
  private settle(raw: number) {
    for (let i = this.freed.length - 1; i >= 0; i--) {
      const f = this.freed[i], { h } = f, { player: p } = this.g; f.t += raw; if (!this.alive(h)) { this.freed.splice(i, 1); continue; }
      if (f.t < 0.08 || (f.t < 2 && this.touching(h.body, p))) continue;
      this.freed.splice(i, 1); this.regroup(h, h.kind === 'prop' ? GROUPS.prop : h.kind === 'shard' ? GROUPS.debris : GROUPS.ragdoll);
    }
  }
  private touching(b: Body, p: Game['player']) {
    if (p.near(b)) return true;
    for (const hd of p.hands) { const q = b.collider(0).projectPoint(hd.world, true); if (q && Math.hypot(q.point.x - hd.world.x, q.point.y - hd.world.y, q.point.z - hd.world.z) < hd.radius * 1.5) return true; }
    return false;
  }

  update(dt: number, raw: number) {
    const { player: p, scaling: s, input } = this.g;
    this.climbDelta.set(0, 0, 0); this.settle(raw);
    for (let i = 0; i < 2; i++) {
      const grip = !this.g.menu.open && input.hands[i].grip > (this.gripWas[i] ? 0.35 : 0.6) && p.downed <= 0;
      if (grip && !this.hold[i] && !this.climb[i] && !this.g.hammer?.inHand(i) && !this.g.hammer?.stuck(i)) { if (!this.gripWas[i] || (this.g.vr.active && p.hands[i].relVel.length() < 3)) this.tryGrab(i); }
      if (!grip) { if (this.hold[i]) this.release(i); if (this.climb[i]) { this.climb[i] = null; if (!this.climb[1 - i]) { p.climbing = false; p.vel.copy(p.hands[i].swing).multiplyScalar(-1.1).clampLength(0, 14); } } }
      this.gripWas[i] = grip;
    }
    // Climbing: the wall is fixed, so the body moves instead of the hand. Yanking hard tears a piece out.
    const act = this.climb.filter((c) => c).length;
    if (act && this.g.transform.stage > 0) {
      for (let i = 0; i < 2; i++) {
        const c = this.climb[i]; if (!c) continue;
        if (!this.solid(c)) { this.climb[i] = null; if (!this.climb[1 - i]) { p.climbing = false; if (!this.g.vr.active && input.move.y > 0) p.vel.set(-c.n.x * 4, 5 * s.scale, -c.n.z * 4); } continue; }
        const d = c.anchor.clone().sub(p.hands[i].world), out = -d.dot(c.n);
        if ((p.grounded && out > 0.3 * s.scale) || p.hands[i].relVel.dot(c.n) > 3.4 * s.scale) { this.rip(i, c); continue; }
        if (!p.grounded || d.y > 0.05) this.climbDelta.add(d.clampLength(0, 0.6).multiplyScalar(1 / act));
      }
      p.climbing = this.climb.some((c) => c) && (!p.grounded || this.climbDelta.y > 0.02);
      if (!this.g.vr.active && this.climb[0]) { this.climbDelta.set(0, input.move.y * 5 * s.scale * raw, 0); p.climbing = true; for (const c of this.climb) c?.anchor.add(this.climbDelta); }
    } else p.climbing = false;

    // Carry
    const move = p.pos.clone().sub(this.was ?? p.pos); this.was = (this.was ?? V()).copy(p.pos);
    const two = !!this.hold[0] && !!this.hold[1] && this.hold[0].ref === this.hold[1].ref;
    for (let i = 0; i < 2; i++) {
      const h = this.hold[i]; if (!h) continue;
      if (!this.alive(h)) { if (h.kind !== 'npc') h.ref.held = false; this.hold[i] = null; continue; }
      if (h.mass > s.liftLimit * 1.05 || (h.kind === 'npc' && s.power < 0.5)) { this.release(i, true); continue; } // he has shrunk, or become someone else
      if ((two && i === 1) || dt <= 0) continue;
      h.age += raw;
      const hd = p.hands[i], rot = hd.quat.clone().multiply(h.rot), target = h.local.clone().applyQuaternion(hd.quat).add(hd.world);
      if (two) this.between(h, this.hold[1]!, rot, target);
      if (!this.g.vr.active) { // hold in front of the view, clear of the body
        const size = h.kind === 'prop' ? Math.max(...(h.ref as Prop).type.half) : 0.6;
        target.copy(p.eye).addScaledVector(p.gaze, 0.9 * s.scale + size * 1.05).add(V(0, size > 1 ? 0.35 * s.scale : -0.1, 0));
      }
      const open = h.kind === 'npc' ? this.strain(h.ref) : 0, t = h.body.translation(), q = h.body.rotation(), heavy = clamp(h.mass / s.liftLimit, 0, 1), gap = target.clone().sub(V(t.x, t.y, t.z));
      // Behind a wall that will not break, or torn away: nobody holds on for ever
      h.far = gap.length() > 1.6 * s.scale + 0.4 ? h.far + raw : 0; if (h.far > 0.6) { this.release(i, true); if (two) this.release(1, true); continue; }
      const rate = Math.min(1 / Math.max(dt, 1e-3), (26 - heavy * 17) * (raw / Math.max(dt, 1e-4)) ** 0.5), ease = Math.min(1, h.age * 4 + 0.25);
      // It also gets the speed of the place it is wanted at, so light things sit in the hand and only heavy ones trail behind
      const go = h.want ? target.clone().sub(h.want).sub(move).multiplyScalar(1 - heavy).add(move).multiplyScalar(Math.max(0, 1 - rate * dt) / dt) : V(); h.want = (h.want ?? V()).copy(target);
      const pull = gap.multiplyScalar(rate * ease).add(go).clampLength(0, 60 + move.length() / dt);
      if (open > 0) { const was = h.body.linvel(); pull.lerp(V(was.x, was.y, was.z), open); } // caught on something: the pull gives way before his joints do
      h.body.setLinvel(pull, true);
      const dq = rot.multiply(quat(q).invert()); if (dq.w < 0) dq.set(-dq.x, -dq.y, -dq.z, -dq.w);
      const a = 2 * Math.acos(clamp(dq.w, -1, 1)), sn = Math.sqrt(1 - dq.w * dq.w), k = sn > 1e-3 ? (a / sn) * rate * 0.8 : 0;
      h.body.setAngvel(V(dq.x, dq.y, dq.z).multiplyScalar(k).clampLength(0, 22), true);
      if (h.mass > 400 && Math.random() < raw * 9) this.g.haptics.pulse(i, 0.08 + heavy * 0.25, 30);
    }
  }
  /** How much the joints of someone who is held are being pulled open, from 0 (not at all) to 1 (about to tear). */
  private strain(n: Npc) {
    const r = n.ragdoll; if (!r) return 0; let worst = 0;
    for (const j of r.plan.joints) { const a = r.bodies[j.parent], b = r.bodies[j.child]; if (!a || !b) continue; const t = a.translation(), c = b.translation(), P = r.plan.parts[j.parent].pivot, C = r.plan.parts[j.child].pivot; worst = Math.max(worst, V(C.x - P.x, C.y - P.y, C.z - P.z).multiplyScalar(r.scale).applyQuaternion(quat(a.rotation())).add(t as Vector3).distanceTo(c as Vector3) / r.scale); }
    return clamp((worst - 0.04) / 0.16, 0, 0.95);
  }
  /** Held in both hands, a thing lines up with the line between them, like a barbell or a steering wheel. */
  private between(a: Held, b: Held, rot: Quaternion, target: Vector3) {
    const [A, B] = this.g.player.hands; rot.slerp(B.quat.clone().multiply(b.rot), 0.5);
    const across = b.grip.clone().sub(a.grip).applyQuaternion(rot), span = B.world.clone().sub(A.world);
    if (across.length() > 0.15 && span.length() > 0.15) rot.premultiply(new Quaternion().setFromUnitVectors(across.normalize(), span.normalize()));
    target.copy(A.world).add(B.world).multiplyScalar(0.5).sub(a.grip.clone().add(b.grip).multiplyScalar(0.5).applyQuaternion(rot));
  }
  /** Is there still something to hang on to? */
  private solid(c: { anchor: Vector3; n: Vector3 }) { return !!this.g.phys.ray(c.anchor.clone().addScaledVector(c.n, 0.3), c.n.clone().negate(), 0.9 + this.reach(), G.STATIC); }
  private rip(i: number, c: { anchor: Vector3; n: Vector3; ref: any }) {
    this.climb[i] = null;
    if (c.ref.type === 'landmark') { this.g.destruct.strike(c.anchor, c.n, 90000 * this.g.scaling.power, true); this.g.haptics.pulse(i, 1, 140); return; }
    const before = new Set(this.g.destruct.debris);
    this.g.destruct.sudden(() => this.g.destruct.damage(c.ref.ref, c.anchor, c.n, 0.55 + this.g.scaling.power * 0.28, true));
    this.g.bus.emit('impact', { p: c.anchor, energy: 40000, material: c.ref.ref.spec.material, byPlayer: true });
    this.g.haptics.pulse(i, 1, 140);
    const piece = this.g.destruct.debris.filter((q) => !before.has(q)).sort((a, b) => b.area - a.area)[0];
    if (piece) { piece.held = true; piece.body.collider(0).setCollisionGroups(GROUPS.held); this.hold[i] = fresh('shard', piece, piece.body, piece.mass); }
  }
}
