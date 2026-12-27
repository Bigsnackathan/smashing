import { Quaternion, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V, clamp } from '../core/util';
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

/** Middle of each joint's range, in the parent's space. */
const LIMIT: Record<number, [number, number, number]> = { 1: [0, 1, 0], 2: [0, 1, -0.15], [PART.armL]: [-0.6, -0.5, -0.6], [PART.armR]: [0.6, -0.5, -0.6], [PART.foreL]: [-0.75, 0.1, -0.65], [PART.foreR]: [0.75, 0.1, -0.65], [PART.legL]: [-0.12, -0.9, -0.45], [PART.legR]: [0.12, -0.9, -0.45] };
/** Part, widest angle from the middle, its own axis, the braced direction in the parent's space, strength. */
const TONE: [number, number, number, number, number, number, number, number, number][] = [
  [1, 0.55, 0, 1, 0, 0, 0.95, -0.3, 0.7], [2, 0.6, 0, 1, 0, 0, 0.8, -0.6, 0.8], [PART.armL, 1.5, -1, 0, 0, -0.35, -0.2, -0.9, 0.9], [PART.armR, 1.5, 1, 0, 0, 0.35, -0.2, -0.9, 0.9],
  [PART.foreL, 1.25, -1, 0, 0, 0.1, 0.75, -0.6, 0.7], [PART.foreR, 1.25, 1, 0, 0, -0.1, 0.75, -0.6, 0.7], [PART.legL, 1.05, 0, -1, 0, -0.1, -0.35, -0.9, 0.55], [PART.legR, 1.05, 0, -1, 0, 0.1, -0.6, -0.75, 0.55],
];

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
  spin(r: Ragdoll, w: number) { for (const i of [0, 1]) { const b = r.bodies[i], a = b.angvel(); b.setAngvel({ x: a.x, y: a.y + clamp(w, -14, 14), z: a.z }, true); } }
  private q = new Quaternion(); private a = V(); private b = V(); private c = V();
  /**
   * Bodies that behave like bodies: every joint has an end stop that pushes back, and a conscious person tenses up,
   * covers the head and tucks the knees while flying. The tension fades, so they go limp after a real beating.
   */
  private muscles(r: Ragdoll, dt: number) {
    const n = r.npc, air = r.rest === 0 && r.age < 2.2, will = n.state === 'ko' || (n.hostile && n.hp <= 0) ? 0 : air ? Math.max(0.12, 1 - r.age * 0.55) : 0.1;
    for (const [c, max, rx, ry, rz, tx, ty, tz, k] of TONE) {
      const parent = JOINTS.find((j) => j[0] === c)![1], pb = r.bodies[parent], cb = r.bodies[c], pr = pb.rotation(), cr = cb.rotation();
      const cur = this.a.set(rx, ry, rz).applyQuaternion(this.q.set(cr.x, cr.y, cr.z, cr.w)), rest = this.b, goal = this.c; this.q.set(pr.x, pr.y, pr.z, pr.w); rest.set(LIMIT[c][0], LIMIT[c][1], LIMIT[c][2]).applyQuaternion(this.q); goal.set(tx, ty, tz).applyQuaternion(this.q);
      const w = cb.angvel(), over = cur.angleTo(rest) - max; let x = 0, y = 0, z = 0;
      const pull = (to: Vector3, g: number) => { const ax = cur.clone().cross(to), l = ax.length(); if (l > 1e-4) { ax.multiplyScalar((g * cur.angleTo(to)) / l); x += ax.x; y += ax.y; z += ax.z; } };
      if (over > 0) { pull(rest, 90 * Math.min(1, over)); const pw = pb.angvel(), f = Math.min(1, 9 * dt); x += (pw.x - w.x) * f / dt; y += (pw.y - w.y) * f / dt; z += (pw.z - w.z) * f / dt; }
      if (will > 0.05) pull(goal, 46 * k * will);
      if (x || y || z) { const lim = 40 / Math.max(1, Math.hypot(x, y, z) * dt); const m = dt * Math.min(1, lim); cb.setAngvel({ x: w.x + x * m, y: w.y + y * m, z: w.z + z * m }, false); }
    }
  }
  stop(n: Npc) {
    const r = n.ragdoll; if (!r) return;
    for (const b of r.bodies) this.g.phys.removeBody(b);
    n.ragdoll = null; this.list.splice(this.list.indexOf(r), 1); this.g.interact.forget(n);
  }
  update(dt: number) {
    for (const r of [...this.list]) {
      r.age += dt; const P = r.npc.pose; if (dt > 0) this.muscles(r, dt);
      r.bodies.forEach((b, i) => { const t = b.translation(), q = b.rotation(); P.p[i].set(t.x, t.y, t.z); P.q[i].set(q.x, q.y, q.z, q.w); });
      const v = r.bodies[0].linvel(); r.rest = Math.hypot(v.x, v.y, v.z) < 0.7 ? r.rest + dt : 0;
      if (P.p[0].y < -6 || !Number.isFinite(P.p[0].x)) { r.npc.gone = true; this.stop(r.npc); }
    }
  }
}
