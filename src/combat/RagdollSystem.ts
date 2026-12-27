import { Quaternion, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V } from '../core/util';
import { GROUPS, RAPIER, type Body } from '../physics/PhysicsSystem';
import { PART, PIVOT } from './HumanoidRenderer';
import type { Npc } from './Npc';

export interface Ragdoll { npc: Npc; bodies: Body[]; age: number; rest: number }
/** Per part: far end relative to the pivot, radius, mass. */
const SEG: [Vector3, number, number][] = [
  [V(0, 0.12, 0), 0.11, 14], [V(0, 0.27, 0), 0.13, 26], [V(0, 0.2, 0), 0.09, 5], [V(-0.24, 0, 0), 0.045, 3], [V(-0.32, 0, 0), 0.04, 2.4], [V(0.24, 0, 0), 0.045, 3], [V(0.32, 0, 0), 0.04, 2.4],
  [V(0, -0.38, 0), 0.075, 9], [V(0, -0.42, 0), 0.055, 5], [V(0, -0.38, 0), 0.075, 9], [V(0, -0.42, 0), 0.055, 5],
];
const JOINTS: [number, number][] = [[1, 0], [2, 1], [PART.armL, 1], [PART.foreL, PART.armL], [PART.armR, 1], [PART.foreR, PART.armR], [PART.legL, 0], [PART.shinL, PART.legL], [PART.legR, 0], [PART.shinR, PART.legR]];

/** Eleven jointed bodies take over from animation at the exact pose and speed the person had. */
export class RagdollSystem {
  readonly list: Ragdoll[] = [];
  max = 7;
  constructor(private g: Game) {}

  start(n: Npc, vel: Vector3, at?: Vector3): Ragdoll {
    if (n.ragdoll) { this.kick(n.ragdoll, vel, at); return n.ragdoll; }
    if (this.list.length >= this.max) { // retire the calmest one
      const c = this.list.filter((r) => !this.g.interact.held(0) || this.g.interact.held(0)!.ref !== r.npc).sort((a, b) => b.rest - a.rest || b.age - a.age)[0];
      if (c) { if (c.npc.state === 'ragdoll' && c.npc.hp > 0) this.g.combat.beginGetup(c.npc); this.stop(c.npc); }
    }
    const { world } = this.g.phys, s = n.scale, bodies: Body[] = [], q = new Quaternion();
    for (let i = 0; i < SEG.length; i++) {
      const [e, r, m] = SEG[i], p = n.pose.p[i], b = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(p.x, p.y, p.z).setRotation(n.pose.q[i]).setLinvel(n.vel.x, n.vel.y, n.vel.z).setLinearDamping(0.1).setAngularDamping(2.2).setCcdEnabled(i === 1));
      const l = e.length() * s, d = (i === 2 ? RAPIER.ColliderDesc.ball(r * s) : RAPIER.ColliderDesc.capsule(Math.max(0.01, l / 2 - r * s * 0.3), r * s)).setTranslation((e.x * s) / 2, (e.y * s) / 2, (e.z * s) / 2)
        .setRotation(q.setFromUnitVectors(V(0, 1, 0), e.clone().normalize())).setMass(m * s * s).setFriction(0.8).setRestitution(0.05).setCollisionGroups(GROUPS.ragdoll);
      this.g.phys.own(world.createCollider(d, b), { type: 'ragdoll', ref: n, part: i }); bodies.push(b);
    }
    for (const [c, p] of JOINTS) {
      const a = V(PIVOT[c][0] - PIVOT[p][0], PIVOT[c][1] - PIVOT[p][1], PIVOT[c][2] - PIVOT[p][2]).multiplyScalar(s), o = { x: 0, y: 0, z: 0 };
      let j: RAPIER.JointData;
      if (c === PART.shinL || c === PART.shinR) { j = RAPIER.JointData.revolute(a, o, { x: 1, y: 0, z: 0 }); j.limitsEnabled = true; j.limits = [-2.3, 0.05]; }
      else j = RAPIER.JointData.spherical(a, o);
      const jt = world.createImpulseJoint(j, bodies[p], bodies[c], true); jt.setContactsEnabled(false);
    }
    this.g.phys.track(bodies[1]);
    const r: Ragdoll = { npc: n, bodies, age: 0, rest: 0 };
    n.ragdoll = r; this.list.push(r);
    if (n.body) { this.g.phys.removeBody(n.body); n.body = null; }
    this.kick(r, vel, at);
    return r;
  }
  kick(r: Ragdoll, vel: Vector3, at?: Vector3) {
    r.age = Math.min(r.age, 0.5); r.rest = 0;
    r.bodies.forEach((b, i) => {
      const near = at ? Math.max(0, 1 - V().copy(b.translation() as any).distanceTo(at) / (1.1 * r.npc.scale)) : 0, k = (i < 3 ? 1 : 0.8) + near * 0.5, m = b.mass();
      b.applyImpulse({ x: vel.x * m * k, y: vel.y * m * k, z: vel.z * m * k }, true);
    });
  }
  stop(n: Npc) {
    const r = n.ragdoll; if (!r) return;
    for (const b of r.bodies) this.g.phys.removeBody(b);
    n.ragdoll = null; this.list.splice(this.list.indexOf(r), 1); this.g.interact.forget(n);
  }
  update(dt: number) {
    for (const r of [...this.list]) {
      r.age += dt; const P = r.npc.pose;
      r.bodies.forEach((b, i) => { const t = b.translation(), q = b.rotation(); P.p[i].set(t.x, t.y, t.z); P.q[i].set(q.x, q.y, q.z, q.w); });
      const v = r.bodies[0].linvel(); r.rest = Math.hypot(v.x, v.y, v.z) < 0.7 ? r.rest + dt : 0;
      if (P.p[0].y < -6 || !Number.isFinite(P.p[0].x)) { r.npc.gone = true; this.stop(r.npc); }
    }
  }
}
