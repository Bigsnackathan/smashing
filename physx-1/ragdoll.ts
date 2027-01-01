import { add, clamp, copy, cross, dist, dot, len, norm, rot, set, unrot, v3, type Quat, type Vec } from './math';
import { MATERIALS } from './materials';
import { RAPIER, World, type Body } from './world';

/** One bone: a capsule (or ball) from its pivot to `end`, in the rest pose where every bone has no rotation. */
export interface PartDef { pivot: Vec; end: Vec; r: number; mass: number; ball?: boolean }
/**
 * A joint between two bones. `ball` joints swing inside a cone around `centre` (a direction in the parent's space) and
 * twist a little; `hinge` joints bend about the parent's x axis between min and max radians.
 * strength is the largest muscle torque in newton metres for an adult; brace is what the other side of the joint weighs in.
 */
export interface JointDef { child: number; parent: number; kind: 'ball' | 'hinge'; centre?: Vec; swing?: number; twist?: number; min?: number; max?: number; strength: number; brace: number }
export interface BodyPlan { parts: PartDef[]; joints: JointDef[]; pelvis: number; chest: number; head: number; arms: [number, number][]; legs: [number, number][] }
export interface PoseLike { p: Vec[]; q: Quat[] }

const D = (x: number, y: number, z: number) => norm(v3(x, y, z));
/** An adult of about 1.75 m. Pass pivots to fit your own skeleton. Facing -z, arms out along x, left first. */
export function humanoid(pivots: readonly (readonly number[])[]): BodyPlan {
  const E: [number, number, number, number, number][] = [[0, 0.12, 0, 0.115, 13], [0, 0.27, 0, 0.13, 27], [0, 0.17, 0, 0.1, 5.5], [-0.26, 0, 0, 0.048, 2.6], [-0.33, 0, 0, 0.04, 2.1], [0.26, 0, 0, 0.048, 2.6], [0.33, 0, 0, 0.04, 2.1], [0, -0.4, 0, 0.078, 9], [0, -0.42, 0, 0.055, 4.6], [0, -0.4, 0, 0.078, 9], [0, -0.42, 0, 0.055, 4.6]];
  const parts = E.map(([x, y, z, r, mass], i) => ({ pivot: v3(...(pivots[i] as [number, number, number])), end: v3(x, y, z), r, mass, ball: i === 2 }));
  const arm = (s: number, a: number): JointDef[] => [
    { child: a, parent: 1, kind: 'ball', centre: D(s * 0.75, -0.3, -0.6), swing: 1.65, twist: 1.2, strength: 75, brace: 1.6 },
    { child: a + 1, parent: a, kind: 'ball', centre: D(s * 0.35, 0.05, -0.95), swing: 1.25, twist: 1.1, strength: 60, brace: 0.5 }];
  const leg = (s: number, a: number): JointDef[] => [
    { child: a, parent: 0, kind: 'ball', centre: D(s * 0.14, -0.85, -0.5), swing: 1.05, twist: 0.6, strength: 210, brace: 1.8 },
    { child: a + 1, parent: a, kind: 'hinge', min: -2.35, max: 0.02, strength: 160, brace: 0.8 }];
  return { parts, joints: [{ child: 1, parent: 0, kind: 'ball', centre: D(0, 1, -0.12), swing: 0.62, twist: 0.6, strength: 260, brace: 1.1 }, { child: 2, parent: 1, kind: 'ball', centre: D(0, 1, -0.12), swing: 0.75, twist: 1, strength: 45, brace: 1.6 }, ...arm(-1, 3), ...arm(1, 5), ...leg(-1, 7), ...leg(1, 9)], pelvis: 0, chest: 1, head: 2, arms: [[3, 4], [5, 6]], legs: [[7, 8], [9, 10]] };
}

export type Reflex = 'limp' | 'stumble' | 'flail' | 'brace' | 'curl' | 'hurt' | 'struggle' | 'rise' | 'steady';
export interface RagdollOptions {
  scale?: number; mass?: number; groups: number;
  /** Which groups count as floor, and which can be clutched while falling. */
  floor: number; grab?: number;
  owner: (part: number) => any; velocity?: Vec; solverIterations?: number;
  /** How each bone was turning when physics took over, in radians a second, so that a runner's legs run on into the fall. */
  turning?: Vec[];
}
interface Hold { joint: RAPIER.ImpulseJoint; body: Body; t: number }
/** No body is ever thrown faster than this, in m/s. */
const FASTEST = 70;
/** How stiffly the muscles ease a ball joint off its end stop. At 700 the limbs of whoever lay there trembled by 20 mm. */
const EASE = 70;

/**
 * A body that reacts instead of just falling. Every joint has muscles with a limited torque and an end stop, both pushing
 * equally on the two bones they connect. On top of that sits a set of reflexes: catch your balance with real steps, throw the
 * arms out toward the ground, windmill in the air, curl up, clutch what hurts, hang on to something, and get back up.
 */
export class Ragdoll {
  readonly bodies: Body[] = [];
  /** 1 fully awake, 0 unconscious. The game sets this from health. */
  will = 1;
  /** Seconds the muscles are knocked out for after a hit. */
  stun = 0;
  age = 0; rest = 0; reflex: Reflex = 'limp'; standing = false;
  /** World position something is holding this body from, to fight against. */
  heldAt: Vec | null = null;
  onFloor = false; readonly com = v3(); readonly vel = v3();
  readonly scale: number; readonly mass: number;
  private n: number; private P: Vec[] = []; private Q: Quat[] = []; private C: Vec[] = []; private U: Vec[] = []; private W: Vec[] = []; private F: Vec[] = []; private T: Vec[] = [];
  private m: number[] = []; private I: number[] = []; private sub: number[][] = []; private own: JointDef[] = [];
  private goal: Vec[] = []; private bend: number[] = []; private tone: number[] = [];
  /** Height of the floor under the hips, or far below them where there is none. */ floorY = 0; private balance = 0; private riseT = -1; private wound: Vec | null = null; private woundPart = 1; private pain = 0; private clock = Math.random() * 9; private yaw = 0;
  /** Where each bone hangs on its parent, in the parent's space. */ private at: Vec[] = []; private look: number[] = []; private slack: { on: boolean; t: number; again: number; open: number }[] = [];
  private steps: { at: Vec; from: Vec; to: Vec; t: number }[] = []; private stepWait = 0; private steady = 0; private holds: (Hold | null)[] = [null, null]; private grabbed = 0; private stepsTaken = 0;

  constructor(readonly world: World, readonly plan: BodyPlan, pose: PoseLike, readonly o: RagdollOptions) {
    const s = (this.scale = o.scale ?? 1), W = world.world, v = o.velocity ?? v3(), total = plan.parts.reduce((a, p) => a + p.mass, 0), k = (o.mass ?? total * s * s * s) / total;
    // Small bones hung between heavy ones make a solver jitter, so each bone turns a little more sluggishly than its bare capsule would
    const inertia = (i: number, m: number, l: number, r: number) => m * ((l * l) / 12 + (r * r) / 3) * (i === plan.pelvis ? 6 : i === plan.chest ? 3 : 2.2);
    this.n = plan.parts.length; let M = 0; const start = this.join(pose, v);
    plan.parts.forEach((d, i) => {
      const { p, q, v, w } = start[i], l = len(d.end) * s, r = d.r * s, m = d.mass * k, I = inertia(i, m, l, r); M += m;
      const b = W.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(p.x, p.y, p.z).setRotation(q).setLinvel(v.x, v.y, v.z).setAngvel(w).setLinearDamping(0.02).setAngularDamping(0.35).setAdditionalSolverIterations(o.solverIterations ?? 10));
      // The centre of mass counts from the middle of the capsule, which is already the middle of the bone
      const c = (d.ball ? RAPIER.ColliderDesc.ball(r) : RAPIER.ColliderDesc.capsule(Math.max(0.01, l / 2 - r * 0.3), r)).setTranslation((d.end.x * s) / 2, (d.end.y * s) / 2, (d.end.z * s) / 2).setRotation(fromY(d.end)).setMassProperties(m, v3(), v3(I, I, I), { x: 0, y: 0, z: 0, w: 1 }).setFriction(MATERIALS.flesh.friction).setRestitution(MATERIALS.flesh.restitution).setCollisionGroups(o.groups);
      this.shell.set(world.own(W.createCollider(c, b), o.owner(i)).handle, i); this.bodies.push(b); this.m.push(m); this.I.push(I); this.sub.push([i]);
      this.P.push(v3()); this.Q.push({ x: 0, y: 0, z: 0, w: 1 }); this.C.push(v3()); this.U.push(v3()); this.W.push(v3()); this.F.push(v3()); this.T.push(v3()); this.goal.push(v3(0, 1, 0)); this.bend.push(0); this.tone.push(0); this.look.push(0); this.slack.push({ on: false, t: 0, again: 0, open: 0 });
    });
    this.mass = M;
    for (const j of [...plan.joints].reverse()) this.sub[j.parent].push(...this.sub[j.child]);
    for (const j of plan.joints) {
      this.own[j.child] = j; const at = this.at[j.child], z = v3(), d = j.kind === 'hinge' ? RAPIER.JointData.revolute(at, z, v3(1, 0, 0)) : RAPIER.JointData.spherical(at, z);
      const J = W.createImpulseJoint(d, this.bodies[j.parent], this.bodies[j.child], true); J.setContactsEnabled(false); this.stops(j, J, start[j.parent].q, start[j.child].q);
    }
    // Trunk and head report what they hit. They are never swept on their own: a sweep stops one bone at the wall after the joints were solved and lets the rest fly on, which tears the body apart. See update().
    for (const i of [plan.pelvis, plan.chest, plan.head]) world.track(this.bodies[i], Infinity);
    this.read(); const f = rot(v3(), this.Q[plan.pelvis], v3(0, 0, -1)); this.yaw = Math.atan2(-f.x, -f.z);
    for (const [, c] of plan.legs) { const e = this.tip(c, v3()); this.steps.push({ at: v3(e.x, e.y, e.z), from: v3(), to: v3(), t: -1 }); }
    this.floorY = Math.min(...this.steps.map((f) => f.at.y)) - 0.06 * s;
  }
  /** The pose it is given, put together so that every bone starts exactly where its parent ends, and moves as one body. */
  private join(pose: PoseLike, v: Vec) {
    const { plan, o } = this, s = this.scale, out = plan.parts.map((_, i) => ({ p: v3(pose.p[i].x, pose.p[i].y, pose.p[i].z), q: { x: pose.q[i].x, y: pose.q[i].y, z: pose.q[i].z, w: pose.q[i].w } as Quat, v: v3(v.x, v.y, v.z), w: o.turning?.[i] ? v3(o.turning[i].x, o.turning[i].y, o.turning[i].z) : v3() })); let mx = 0, my = 0, mz = 0, M = 0;
    for (const j of plan.joints) { // parents come first in a plan
      const a = plan.parts[j.child].pivot, b = plan.parts[j.parent].pivot, c = out[j.child], p = out[j.parent]; this.at[j.child] = v3((a.x - b.x) * s, (a.y - b.y) * s, (a.z - b.z) * s);
      if (j.kind === 'hinge') { const h = clamp(hinge(p.q, c.q), j.min!, j.max!) / 2; c.q = mul(p.q, { x: Math.sin(h), y: 0, z: 0, w: Math.cos(h) }); }
      const r = rot(v3(), p.q, this.at[j.child]); set(c.p, p.p.x + r.x, p.p.y + r.y, p.p.z + r.z); const t = cross(v3(), p.w, r); set(c.v, p.v.x + t.x, p.v.y + t.y, p.v.z + t.z);
    }
    plan.parts.forEach((d, i) => { const m = d.mass; M += m; mx += (out[i].v.x - v.x) * m; my += (out[i].v.y - v.y) * m; mz += (out[i].v.z - v.z) * m; }); for (const b of out) { b.v.x -= mx / M; b.v.y -= my / M; b.v.z -= mz / M; } // swinging limbs give the whole no speed of its own
    return out;
  }
  /**
   * How far a joint goes at the very most, kept by the solver itself. The muscles only ease a ball joint off its end: a stiff spring
   * of their own there fights with the solver over every step, and whoever lies at the end of a joint trembles. A body that starts outside keeps the room it needs.
   */
  private stops(j: JointDef, J: RAPIER.ImpulseJoint, p: Quat, c: Quat) {
    if (j.kind === 'hinge') { (J as RAPIER.RevoluteImpulseJoint).setLimits(j.min! - 0.05, j.max! + 0.05); return; }
    const bone = norm(copy(v3(), this.plan.parts[j.child].end)), to = between(bone, j.centre!), B = between(v3(1, 0, 0), bone), A = mul(to, B); J.setFrameX1(A); J.setFrameX2(B); // both frames look along the bone when it lies in the middle of its cone
    const e = mul(conj(mul(p, A)), mul(c, B)), k = e.w < 0 ? -1 : 1, raw = (J as unknown as { rawSet: { jointSetLimits(h: number, axis: number, min: number, max: number): void } }).rawSet;
    const most = (axis: number, now: number, room: number) => { const m = Math.min(3.1, Math.max(room, Math.abs(2 * Math.asin(clamp(now * k, -1, 1))) + 0.05)); raw.jointSetLimits(J.handle, axis, -m, m); };
    most(RAPIER.JointAxis.AngX, e.x, j.twist! + 0.15); most(RAPIER.JointAxis.AngY, e.y, j.swing! + 0.04); most(RAPIER.JointAxis.AngZ, e.z, j.swing! + 0.04);
  }
  dispose() { this.release(0); this.release(1); for (const b of this.bodies) this.world.removeBody(b); this.bodies.length = 0; }

  /**
   * A blow. vel is the speed it gives the whole body; the bone that was struck takes the first and largest share, so heads snap
   * and legs get swept. Light blows leave the muscles working and the body tries to stay on its feet.
   */
  hit(vel: Vec, at?: Vec | null, stun = 0.12) {
    this.read(); const u = this.vel, all = Math.hypot(u.x + vel.x, u.y + vel.y, u.z + vel.z), top = Math.max(FASTEST, len(u)); if (!Number.isFinite(all)) return;
    if (all > top) { const k = top / all; vel = v3((u.x + vel.x) * k - u.x, (u.y + vel.y) * k - u.y, (u.z + vel.z) * k - u.z); } // blows that land together add up, but nobody is shot out of a cannon
    const sp = len(vel); let near = -1;
    if (at) { let best = 1e9; for (let i = 0; i < this.n; i++) { const e = this.tip(i, tmp), d = segment(at, this.P[i], e); if (d < best) { best = d; near = i; } } }
    const J = this.mass, part = near >= 0 ? Math.min(0.42, (Math.min(1.6, 9 / (sp + 0.1)) * this.m[near]) / J) : 0; // the struck bone leaves up to 9 m/s faster than the rest
    this.bodies.forEach((b, i) => { const k = this.m[i] * (1 - part); b.applyImpulse(v3(vel.x * k, vel.y * k, vel.z * k), true); });
    if (near >= 0) { const k = J * part, c = this.C[near], r = this.plan.parts[near].r * this.scale * 1.6, o = v3(at!.x - c.x, at!.y - c.y, at!.z - c.z), l = len(o) || 1, f = Math.min(1, r / l); this.bodies[near].applyImpulseAtPoint(v3(vel.x * k, vel.y * k, vel.z * k), v3(c.x + o.x * f, c.y + o.y * f, c.z + o.z * f), true); this.wound = unrot(v3(), this.Q[near], v3(o.x * f, o.y * f, o.z * f)); this.woundPart = near; }
    this.strain = 1; this.stun = Math.max(this.stun, stun * clamp(sp / 5, 0.4, 3)); this.pain = clamp(this.pain + sp / 14, 0, 1); this.rest = 0; this.riseT = -1; this.standing = false; this.steady = 0; this.grabbed = 0;
    if (sp > 7) this.balance = 0;
  }
  /** Tries to stay upright from here on. Falls when it can no longer get its feet under itself. */
  catchBalance() { for (const b of this.bodies) b.wakeUp(); this.balance = 1; this.steady = 0; this.stepsTaken = 0; this.standing = false; }
  /** Climbs back to its feet, pushing up from the ground. Poll `standing` for the end. */
  rise() { if (this.riseT < 0) { for (const b of this.bodies) b.wakeUp(); this.steps.forEach((f, i) => { this.tip(this.plan.legs[i][1], f.at); f.t = -1; }); this.riseT = 0; this.standing = false; this.steady = 0; this.stepsTaken = 0; const f = rot(v3(), this.Q[this.plan.chest], v3(0, 1, 0)), up = rot(v3(), this.Q[this.plan.chest], v3(0, 0, -1)); if (Math.hypot(f.x, f.z) > 0.3) { const s = up.y > 0 ? 1 : -1; this.yaw = Math.atan2(f.x * s, f.z * s); } } }
  get rising() { return this.riseT >= 0; }
  spin(w: number) { for (const i of [this.plan.pelvis, this.plan.chest]) { const b = this.bodies[i], a = b.angvel(); b.setAngvel(v3(a.x, a.y + w, a.z), true); } }
  /** Tilt of the trunk from upright, in radians. */
  tilt() { const u = rot(tmp, this.Q[this.plan.pelvis], UP); return Math.acos(clamp(u.y, -1, 1)); }

  private read() {
    set(this.com, 0, 0, 0); set(this.vel, 0, 0, 0);
    for (let i = 0; i < this.n; i++) { const b = this.bodies[i]; b.translation(this.P[i]); b.rotation(this.Q[i] as any); b.worldCom(this.C[i]); b.linvel(this.U[i]); b.angvel(this.W[i]); add(this.com, this.C[i], this.m[i] / this.mass || 0); add(this.vel, this.U[i], this.m[i] / this.mass || 0); }
  }
  /** A bone caught between two heavy things can be shot out at any speed. No limb leaves its body faster than a whip would. */
  private tame() {
    const all = len(this.vel); if (all > FASTEST) { const k = FASTEST / all; set(this.vel, this.vel.x * k, this.vel.y * k, this.vel.z * k); for (let i = 0; i < this.n; i++) { const u = this.U[i]; set(u, u.x * k, u.y * k, u.z * k); this.bodies[i].setLinvel(u, true); } }
    for (let i = 0; i < this.n; i++) {
      const u = this.U[i], v = this.vel, x = u.x - v.x, y = u.y - v.y, z = u.z - v.z, l = Math.hypot(x, y, z), w = len(this.W[i]);
      if (l > 32) { const k = 32 / l; set(u, v.x + x * k, v.y + y * k, v.z + z * k); this.bodies[i].setLinvel(u, true); }
      if (w > 50) { const k = 50 / w, a = this.W[i]; set(a, a.x * k, a.y * k, a.z * k); this.bodies[i].setAngvel(a, true); }
    }
  }
  /** Slack limbs touch nothing; the others touch what the hips touch, which a game may change when it picks the body up. */
  private shells() { const off = new Set<number>(), all = this.bodies[this.plan.pelvis].collider(0).collisionGroups(); this.slack.forEach((l, i) => { if (l.on) for (const k of this.sub[i]) off.add(k); }); this.bodies.forEach((b, i) => { const g = off.has(i) ? (all & 0xffff0000) >>> 0 : all; for (let k = 0; k < b.numColliders(); k++) b.collider(k).setCollisionGroups(g); }); }
  /**
   * A bone that hits the ground at speed is stopped there by the solver's own sweep, after the joints were solved, while the others finish
   * their step. So the body is put together again at once, around the same middle; left to the joints, that gap comes back as spin.
   * A limb caught behind something keeps opening its joint. After a few steps of that it goes slack: it touches nothing until it is back where
   * it belongs. If it is caught again at once it is left alone for longer, so it does not flicker.
   */
  private mend() {
    let worst = 0, change = false; const s = this.scale, dt = this.world.world.timestep;
    for (const j of this.plan.joints) {
      const l = this.slack[j.child], p = this.P[j.parent], e = rot(t2, this.Q[j.parent], this.at[j.child]), c = this.P[j.child], gap = Math.hypot(p.x + e.x - c.x, p.y + e.y - c.y, p.z + e.z - c.z) / s; worst = Math.max(worst, gap); l.t -= dt; l.open = gap > 0.03 ? l.open + 1 : Math.max(0, l.open - 0.25);
      if (!l.on && l.open > 3) { l.again = l.t > -1 ? clamp(l.again * 2, 0.15, 2) : 0.15; l.on = change = true; l.t = l.again; } else if (l.on && gap < 0.012 && l.t <= 0) { l.on = false; l.t = l.open = 0; change = true; }
    }
    if (worst > 0.004) this.strain = 1; if (change) this.shells(); if (worst < 0.02) return;
    const was = this.P.map((p) => copy(v3(), p)), d = v3(); for (const j of this.plan.joints) { const p = this.P[j.parent], e = rot(t2, this.Q[j.parent], this.at[j.child]); set(this.P[j.child], p.x + e.x, p.y + e.y, p.z + e.z); }
    was.forEach((a, i) => { const p = this.P[i], k = this.m[i] / this.mass; d.x += (a.x - p.x) * k; d.y += (a.y - p.y) * k; d.z += (a.z - p.z) * k; }); this.P.forEach((p, i) => { add(p, d); this.bodies[i].setTranslation(p, false); });
  }
  /** Bones with something far heavier on top of them. */
  private strain = 1; private rounds = -1; private loads: { i: number; c: RAPIER.Collider; on: RAPIER.Collider; b: Body; t: number; top: boolean }[] = []; private shell = new Map<number, number>(); private borne: boolean[] = []; private duck = 0; private roof = 0;
  /** Something heavy lies on this body, and it cannot get up. */
  get pinned() { return this.loads.some((l) => l.top); }
  /** It cannot get up: something heavy lies on it, or stands over it with no room to rise. Trying all the same, it would beat its head against the thing. */
  get trapped() { return this.roof > 0 || this.pinned; }
  /**
   * A car weighs a hundred times what a shin does. Between the two of them and the road no solver finds an answer in a few rounds: the
   * bone sinks into the car, or is shot out sideways. So once such a weight comes down on a body that lies there, every bone near the ground
   * passes it straight on: the heavy thing rests on it as it would on a stone, and the bone itself feels nothing of it.
   */
  private press() {
    const { world } = this, low = this.floorY + 0.45 * this.scale;
    for (const c of world.contacts) for (const [mine, on] of [[c.ca, c.cb], [c.cb, c.ca]]) {
      const i = this.shell.get(mine.handle); if (i === undefined || this.shell.has(on.handle)) continue; const b = on.isValid() ? on.parent() : null; if (!b || !b.isDynamic() || b.mass() <= this.mass * 3 || this.loads.some((l) => l.c === mine && l.on === on)) continue; this.loads.push({ i, c: mine, on, b, t: 0, top: false });
    }
    const dt = world.world.timestep, heavy = (b: Body | null) => !!b && b.isDynamic() && b.mass() > this.mass * 3; this.duck -= dt; this.roof -= dt;
    let over = false; if (this.o.grab && this.com.y < low) { const c = this.com; world.overlapSphere(set(tmp, c.x, c.y + this.scale, c.z), 1.6 * this.scale, this.o.grab, (_, x) => { const b = x.parent(); if (!heavy(b)) return; over = true; if (b!.linvel().y < -1.5) this.duck = 0.1; }); } // about to land on it: by the time they touch it is too late
    if (over) for (const i of [this.plan.pelvis, this.plan.chest, this.plan.head]) { const h = this.roof > 0.1 ? null : world.ray(this.C[i], v3(0, 1, 0), 1.2 * this.scale, this.o.grab!); if (h && heavy(h.collider.parent())) this.roof = 0.3; }
    if (this.roof > 0 && this.riseT >= 0) { this.riseT = -1; this.balance = 0; }
    if (!this.loads.length && this.duck <= 0 && !this.borne.includes(true)) return;
    this.loads = this.loads.filter((l) => {
      if (!world.exists(l.b) || !l.on.isValid()) return false; let touch = false, up = 0; world.world.contactPair(l.c, l.on, (m, flipped) => { if (!m.numContacts()) return; for (let k = 0; k < m.numContacts(); k++) if (m.contactDist(k) < 0.02) touch = true; up = m.normal(tmp).y * (flipped ? -1 : 1); });
      l.t = touch ? 0 : l.t + dt; if (touch) l.top = up > 0.35 && this.C[l.i].y < low; return l.t < 0.15;
    });
    if (this.pinned && this.riseT >= 0) { this.riseT = -1; this.balance = 0; } const held = this.pinned || this.duck > 0; this.C.map((c) => held && c.y < low).forEach((on, i) => { if (on !== !!this.borne[i]) { this.borne[i] = on; this.bodies[i].setDominanceGroup(on ? 1 : 0); } });
  }
  /** Call right after the world has stepped: whatever the solver shot out of a squeeze never gets to fly. */
  settle() { if (!this.bodies.length || (this.bodies[this.plan.pelvis].isSleeping() && !this.loads.length)) return; this.read(); this.tame(); this.mend(); this.press(); }
  private tip(i: number, o: Vec) { const e = this.plan.parts[i].end, s = this.scale; rot(o, this.Q[i], set(t2, e.x * s, e.y * s, e.z * s)); return add(o, this.P[i]); }

  update(dt: number) {
    if (dt <= 0 || !this.bodies.length) return;
    this.age += dt; this.clock += dt; this.stun = Math.max(0, this.stun - dt); this.pain = Math.max(0, this.pain - dt * 0.12);
    const sp = len(this.vel); if (this.bodies[this.plan.pelvis].isSleeping() && this.riseT < 0) { this.rest += dt; return; }
    this.read(); this.tame();
    // Each bone looks as far ahead as it moves in this step. What it is about to touch then takes part in the same solve as the joints, so a wall stops the whole body. The faster, the more rounds the solver gets to agree on it.
    let fast = 0; for (let i = 0; i < this.n; i++) { const v = len(this.U[i]), far = Math.min(1.25, Math.ceil((v * dt + 0.02) * 20) / 20); fast = Math.max(fast, v); if (far !== this.look[i]) { this.look[i] = far; this.bodies[i].setSoftCcdPrediction(far); } }
    // Rounds cost more than all the rest together. A body that just flies or lies holds with few; it gets the full number while something pulls at it: a blow, a hand, a weight, a joint that opened.
    this.strain = this.holds[0] || this.holds[1] || this.loads.length ? 1 : Math.max(0, this.strain - dt * 4); const most = this.o.solverIterations ?? 10, k = Math.round(Math.min(most, 3) + Math.max(0, most - 3) * this.strain + Math.min(14, fast * 0.3)); if (k !== this.rounds) { this.rounds = k; for (const b of this.bodies) b.setAdditionalSolverIterations(k); }
    for (let i = 0; i < this.n; i++) { set(this.F[i], 0, 0, 0); set(this.T[i], 0, 0, 0); this.tone[i] = 0; }
    const s = this.scale, pl = this.plan, hip = this.P[pl.pelvis], down = this.world.ray(hip, v3(0, -1, 0), 40, this.o.floor); if (down) this.floorY = hip.y - down.t; else if (this.age > 0.1) this.floorY = hip.y - 40; // queries only see new colliders after the first step
    const h = hip.y - this.floorY; this.onFloor = h < 1.05 * s || this.steps.some((_, i) => this.tip(pl.legs[i][1], tmp).y < this.floorY + 0.14 * s);
    this.rest = sp < 0.6 && !this.heldAt ? this.rest + dt : 0;
    const awake = this.stun > 0 ? 0.04 : this.will;
    this.think(dt, awake, h, sp);
    for (const j of pl.joints) this.muscle(j, dt, awake);
    if (this.balance > 0 && awake > 0.1) this.support(dt, h);
    for (let i = 0; i < this.n; i++) { const f = this.F[i], t = this.T[i]; if (f.x || f.y || f.z) this.bodies[i].applyImpulse(set(tmp, f.x * dt, f.y * dt, f.z * dt), false); if (t.x || t.y || t.z) this.bodies[i].applyTorqueImpulse(set(tmp, t.x * dt, t.y * dt, t.z * dt), false); }
    this.hang(dt, awake);
  }

  // ------------------------------------------------------------------ reflexes
  /** Aims a bone at a direction in the world, with this much of its strength. */
  private aim(part: number, d: Vec, tone: number) { unrot(this.goal[part], this.Q[this.own[part].parent], d); norm(this.goal[part]); this.tone[part] = tone; }
  private set(part: number, x: number, y: number, z: number, tone: number) { norm(set(this.goal[part], x, y, z)); this.tone[part] = tone; }
  private knee(i: number, a: number, tone: number) { const c = this.plan.legs[i][1]; this.bend[c] = a; this.tone[c] = tone; }
  /** Brings a hand to a point in the world. */
  private reach(i: number, to: Vec, tone: number) {
    const [a, f] = this.plan.arms[i], s = this.scale, l1 = Math.abs(this.plan.parts[a].end.x) * s, l2 = Math.abs(this.plan.parts[f].end.x) * s, S = this.P[a], d = v3(to.x - S.x, to.y - S.y, to.z - S.z), l = clamp(len(d), 0.12 * s, l1 + l2 - 0.02 * s); norm(d);
    const c = clamp((l1 * l1 + l * l - l2 * l2) / (2 * l1 * l), -1, 1), k = Math.sqrt(1 - c * c), pole = rot(v3(), this.Q[this.plan.chest], v3(i ? 0.8 : -0.8, -0.6, 0.35)); add(pole, d, -dot(pole, d)); norm(pole);
    const u = v3(d.x * c + pole.x * k, d.y * c + pole.y * k, d.z * c + pole.z * k), e = v3(S.x + u.x * l1, S.y + u.y * l1, S.z + u.z * l1);
    this.aim(a, u, tone); this.aim(f, norm(v3(to.x - e.x, to.y - e.y, to.z - e.z)), tone);
  }
  private think(dt: number, awake: number, h: number, sp: number) {
    const pl = this.plan, s = this.scale, chest = this.P[pl.chest], v = this.vel, t = this.clock, g = this.world.gravity;
    if (awake < 0.06) { this.reflex = 'limp'; if (this.stun <= 0) this.balance = 0; return; }
    if (this.riseT >= 0) { this.reflex = 'rise'; this.riseT += dt; this.balance = 1; this.standPose(0.9, 0.25); return; }
    if (this.heldAt) { // fight the grip with both hands and kick
      this.reflex = 'struggle'; this.balance = 0; this.set(pl.chest, 0, 1, -0.25, 0.5); this.aim(pl.head, UP, 0.5); for (let i = 0; i < 2; i++) { this.reach(i, this.heldAt, 0.8); const k = Math.sin(t * 7 + i * 3.1); this.set(pl.legs[i][0], i ? 0.15 : -0.15, -0.85, -0.45 - k * 0.5, 0.5); this.knee(i, -0.8 - k * 0.7, 0.5); } return;
    }
    if (this.balance > 0) { this.reflex = this.steady > 0.1 ? 'steady' : 'stumble'; this.standPose(0.85, clamp(this.error * 2.2, 0, 1)); return; }
    const fall = chest.y - this.floorY, tg = (v.y + Math.sqrt(Math.max(0, v.y * v.y + 2 * g * Math.max(0, fall - 0.25 * s)))) / g, loose = !this.onFloor || h > 0.75 * s;
    if (loose && tg > 0.42) { // off the ground with time to panic: windmill arms, cycle legs
      this.reflex = 'flail'; const w = t * (9 + this.pain * 4); this.set(pl.chest, Math.sin(w * 0.5) * 0.15, 1, -0.05, 0.4); this.aim(pl.head, norm(v3(v.x * 0.04, 1, v.z * 0.04)), 0.4);
      for (let i = 0; i < 2; i++) { const a = w + i * 2.6, x = i ? 1 : -1; this.set(pl.arms[i][0], x * 0.75, 0.25 + Math.sin(a) * 0.75, Math.cos(a) * 0.75 - 0.25, 0.6); this.set(pl.arms[i][1], x * 0.9, 0.15, -0.35 + 0.2 * Math.sin(a), 0.5); const l = w * 0.8 + i * Math.PI; this.set(pl.legs[i][0], x * 0.2, -0.85, -0.35 - Math.sin(l) * 0.5, 0.45); this.knee(i, -0.8 - Math.cos(l) * 0.6, 0.45); }
      return;
    }
    if ((v.y < -0.8 && fall > 0.22 * s) || (loose && sp > 1.5)) { // about to land: arms out toward the ground, chin away from it, knees soft
      this.reflex = 'brace'; const hs = Math.hypot(v.x, v.z), k = Math.min(tg, 0.4), front = rot(v3(), this.Q[pl.chest], v3(0, 0, -1)), side = rot(v3(), this.Q[pl.chest], v3(1, 0, 0)), back = front.y > 0.35;
      if (back) { this.set(pl.chest, 0, 1, -0.55, 0.9); this.set(pl.head, 0, 0.75, -0.65, 1); for (let i = 0; i < 2; i++) { const x = i ? 1 : -1; this.set(pl.arms[i][0], x * 0.75, -0.7, 0.25, 0.7); this.set(pl.arms[i][1], x, 0, -0.25, 0.7); this.set(pl.legs[i][0], x * 0.12, -0.7, -0.75, 0.5); this.knee(i, -1.1, 0.5); } return; }
      this.set(pl.chest, 0, 1, 0.05, 0.8); this.aim(pl.head, norm(v3(-v.x * 0.12, 1, -v.z * 0.12)), 0.9);
      for (let i = 0; i < 2; i++) { const x = (i ? 0.2 : -0.2) * s; this.reach(i, v3(chest.x + v.x * k + side.x * x + (hs > 0.5 ? (v.x / hs) * 0.32 * s : front.x * 0.3 * s), this.floorY + 0.06 * s, chest.z + v.z * k + side.z * x + (hs > 0.5 ? (v.z / hs) * 0.32 * s : front.z * 0.3 * s)), 1); this.set(pl.legs[i][0], i ? 0.12 : -0.12, -0.95, -0.3, 0.35); this.knee(i, -0.6, 0.35); }
      return;
    }
    if (sp > 1.6) { // tumbling along the ground: protect the head, tuck in
      this.reflex = 'curl'; this.set(pl.chest, 0, 1, -0.6, 0.7); this.set(pl.head, 0, 0.8, -0.6, 0.9); const hd = this.tip(pl.head, v3()); for (let i = 0; i < 2; i++) { this.reach(i, hd, 0.8); this.set(pl.legs[i][0], i ? 0.12 : -0.12, -0.45, -0.9, 0.5); this.knee(i, -1.7, 0.5); } return;
    }
    // Lying there: hold the place that hurts, breathe, shift about
    this.reflex = 'hurt'; const p = this.pain, w = Math.sin(t * 2.1), w2 = Math.sin(t * 1.3 + 1); this.set(pl.chest, 0, 1, -0.2 - p * 0.35 + w * 0.06, 0.3); this.set(pl.head, w2 * 0.15, 1, -0.25, 0.4);
    for (let i = 0; i < 2; i++) { const bent = 0.35 + p * 0.8 + (i ? w : w2) * 0.25 * p; this.set(pl.legs[i][0], i ? 0.12 : -0.12, -1, -bent, 0.22); this.knee(i, -bent * 1.6, 0.22); }
    if (this.wound && p > 0.15) { const q = rot(v3(), this.Q[this.woundPart], this.wound), a = add(q, this.C[this.woundPart]); for (let i = 0; i < 2; i++) if (!pl.arms[i].includes(this.woundPart)) { this.reach(i, a, 0.35 + p * 0.3); if (this.woundPart > 2) break; } }
  }
  private standPose(tone: number, wobble: number) {
    const pl = this.plan, t = this.clock, up = this.riseT < 0 ? 1 : clamp(this.riseT / 1.1, 0, 1);
    this.set(pl.chest, 0, 1, -0.12 - (1 - up) * 0.7, tone); this.aim(pl.head, UP, 0.7);
    for (let i = 0; i < 2; i++) {
      const x = i ? 1 : -1, c = Math.sin(t * 8 + i * 2.4) * 0.3 * wobble;
      if (this.riseT >= 0 && up < 0.55) { const S = this.P[pl.arms[i][0]]; this.reach(i, v3(S.x, this.floorY + 0.05, S.z), 0.9); } // push off the ground
      else { this.set(pl.arms[i][0], x * (0.28 + wobble * 0.85), -1 + wobble * 0.95 + c, -0.15 - wobble * 0.2 + c, 0.55); this.set(pl.arms[i][1], x, 0, -0.35 - wobble * 0.3, 0.5); }
      this.set(pl.legs[i][0], x * 0.06, -1, -0.12, 0.35); this.knee(i, -0.22, 0.25);
    }
  }

  // ------------------------------------------------------------------ muscles and end stops
  /**
   * Stable proportional-derivative control (Tan, Liu and Turk 2011): the pull is worked out for where the joint will be at the
   * end of the step, so stiff joints stay calm at 72 steps a second. The torque turns everything beyond the joint as one limb and
   * pushes back on the parent, so a body in the air cannot turn itself for free.
   */
  private muscle(j: JointDef, dt: number, awake: number) {
    const c = j.child, p = j.parent, q = this.Q[c], wc = this.W[c], wp = this.W[p], E = eM, X = v3(); set(E, 0, 0, 0); let K = 0, KL = 0; const L = eL; set(L, 0, 0, 0);
    const tone = this.tone[c] * awake;
    if (j.kind === 'hinge') {
      const ax = rot(X, this.Q[p], v3(1, 0, 0)), a = hinge(this.Q[p], q); if (tone > 0.01) { K = 30 + 130 * tone; add(E, ax, (this.bend[c] - a) * K); }
      const wr = dot(wc, ax) - dot(wp, ax); add(E, ax, 0); this.apply(j, set(rel, ax.x * wr, ax.y * wr, ax.z * wr), E, K, tone, dt); return;
    }
    const rest = this.plan.parts[c].end, d = rot(dirA, q, rest); norm(d);
    if (tone > 0.01) { K = 30 + 150 * tone; rot(dirB, this.Q[p], this.goal[c]); add(E, turn(X, d, dirB), K); }
    set(rel, wc.x - wp.x, wc.y - wp.y, wc.z - wp.z);
    // End of the joint's range: swing cone, then twist about the bone
    rot(dirB, this.Q[p], j.centre!); const ang = Math.acos(clamp(dot(d, dirB), -1, 1)), over = ang - j.swing!; if (over > 0) { KL = EASE; const e = turn(X, d, dirB), l = len(e) || 1; add(L, e, (KL * over) / l); }
    const tw = twist(this.Q[p], q, rest), to = Math.abs(tw) - j.twist!; if (to > 0) { KL = EASE; add(L, d, -Math.sign(tw) * to * KL); } else if (tone > 0.01) add(E, d, -tw * 40);
    this.apply(j, rel, E, K, tone, dt); if (KL) this.apply(j, rel, L, KL, -1, dt);
  }
  /** tone below zero marks an end stop: bone and ligament, not limited by muscle strength. */
  private apply(j: JointDef, w: Vec, E: Vec, K: number, tone: number, dt: number) {
    const stop = tone < 0, kd = stop ? 2 * Math.sqrt(K) * 0.7 : 1.6 + 2 * Math.sqrt(K) * Math.max(0.35, tone) * 0.9, k = 1 / (1 + kd * dt + K * dt * dt), a = set(acc, (E.x - (K * dt + kd) * w.x) * k, (E.y - (K * dt + kd) * w.y) * k, (E.z - (K * dt + kd) * w.z) * k);
    const A = this.P[j.child], sF = set(AF, 0, 0, 0), sT = set(AT, 0, 0, 0), r = AR, f = AV, x = AX, list = this.sub[j.child]; let Is = 0;
    for (const i of list) { set(r, this.C[i].x - A.x, this.C[i].y - A.y, this.C[i].z - A.z); Is += this.I[i] + this.m[i] * dot(r, r); }
    const s2 = this.scale * this.scale, Ib = j.brace * s2 * this.scale; let share = Ib / (Is + Ib); const tq = len(a) * Is * share, max = j.strength * s2 * this.scale * (stop ? 5 : Math.max(0.08, tone)) * (this.world.gravity / 9.81); if (tq > max) share *= max / tq;
    for (const i of list) { set(r, this.C[i].x - A.x, this.C[i].y - A.y, this.C[i].z - A.z); cross(f, a, r); const m = this.m[i] * share; set(f, f.x * m, f.y * m, f.z * m); add(this.F[i], f); add(this.T[i], a, this.I[i] * share); add(sF, f); add(sT, cross(x, r, f)); add(sT, a, this.I[i] * share); }
    const p = j.parent; add(this.F[p], sF, -1); set(r, A.x - this.C[p].x, A.y - this.C[p].y, A.z - this.C[p].z); add(sT, cross(x, r, sF)); add(this.T[p], sT, -1);
  }

  // ------------------------------------------------------------------ staying on your feet
  private error = 0;
  /**
   * Balance as an inverted pendulum. The capture point (where the body would come to rest if a foot were there) says where to step;
   * the feet push only as hard as friction and their size allow. Too far away, too slow or too tilted, and the fall begins.
   */
  private support(dt: number, h: number) {
    const s = this.scale, g = this.world.gravity, pl = this.plan, M = this.mass, full = pl.parts[pl.pelvis].pivot.y * s, rise = this.riseT >= 0 ? clamp(this.riseT / 1.25, 0, 1) : 1, { com, vel } = this;
    const ease = rise * rise * (3 - 2 * rise), want = this.riseT >= 0 ? full * (0.25 + 0.72 * ease) : full * (0.965 - clamp(this.error, 0, 0.5) * 0.25), T = Math.sqrt(full / g);
    const cx = com.x + vel.x * T, cz = com.z + vel.z * T; // The feet can press anywhere along the line between them: pick the spot that brakes best
    const dn = this.steps.filter((f) => f.t < 0), wx = cx + vel.x * T * 0.35, wz = cz + vel.z * T * 0.35; let fx = cx, fz = cz;
    if (dn.length) { const a = dn[0].at, b = (dn[1] ?? dn[0]).at, x = b.x - a.x, z = b.z - a.z, t = clamp(((wx - a.x) * x + (wz - a.z) * z) / (x * x + z * z || 1), 0, 1); fx = a.x + x * t; fz = a.z + z * t; }
    const ex = cx - fx, ez = cz - fz, e = Math.hypot(ex, ez) / s; this.error = e; const tilt = this.tilt();
    if (this.riseT < 0) { if (e > 0.95 || tilt > 1 || h < full * 0.55 || !this.onFloor || this.stepsTaken > 9) { this.balance = 0; return; } }
    else if (this.riseT > 3.2 || (rise > 0.6 && e > 1.4)) { this.riseT = -1; this.balance = 0; this.rest = 0; return; }
    const strength = this.riseT >= 0 ? 1 : clamp(this.will * 1.3, 0.4, 1);
    // Legs hold the weight up, feet push against the slide
    const lift = clamp(g + (want - h) * 90 - this.U[pl.pelvis].y * 17, 0, g * 2.1) * strength, foot = 0.13 * s, px = clamp((wx - fx) * 1.4, -foot, foot), pz = clamp((wz - fz) * 1.4, -foot, foot), k = g / full, mu = 0.75 * lift;
    let ax = (com.x - fx - px) * k, az = (com.z - fz - pz) * k; const al = Math.hypot(ax, az); if (this.riseT >= 0) { ax = -vel.x * 5 - ex * 14 * ease; az = -vel.z * 5 - ez * 14 * ease; } else if (al > mu) { ax *= mu / al; az *= mu / al; }
    // Where weight sits: trunk and pelvis carry it, the limbs hang from them
    for (const [i, w] of [[pl.pelvis, 0.5], [pl.chest, 0.5]] as const) { this.F[i].x += ax * M * w; this.F[i].y += lift * M * w; this.F[i].z += az * M * w; }
    this.upright(pl.pelvis, dt, strength * (0.25 + 0.75 * ease)); this.upright(pl.chest, dt, strength * (0.2 + 0.8 * ease));
    // Steps
    this.stepWait -= dt; const swing = this.steps.findIndex((f) => f.t >= 0), spread = Math.hypot(this.steps[0].at.x - this.steps[1].at.x, this.steps[0].at.z - this.steps[1].at.z) / s;
    if (swing < 0 && this.stepWait <= 0 && (e > 0.13 || (this.riseT >= 0 && ease > 0.15 && this.stepsTaken < 2) || spread > 0.75)) {
      const cs = Math.cos(this.yaw), sn = Math.sin(this.yaw); let i = Math.hypot(this.steps[0].at.x - cx, this.steps[0].at.z - cz) > Math.hypot(this.steps[1].at.x - cx, this.steps[1].at.z - cz) ? 0 : 1; if (e < 0.13 && this.stepsTaken < 2) i = this.stepsTaken % 2;
      const x = (i ? 0.1 : -0.1) * s, f = this.steps[i], gain = 1.12; f.from = v3(f.at.x, f.at.y, f.at.z); let tx = fx + ex * gain + vel.x * T * 0.3 + cs * x, tz = fz + ez * gain + vel.z * T * 0.3 - sn * x; const hx = this.P[pl.legs[i][0]], l = Math.hypot(tx - hx.x, tz - hx.z), far = 0.72 * s; if (l > far) { tx = hx.x + ((tx - hx.x) * far) / l; tz = hx.z + ((tz - hx.z) * far) / l; }
      f.to = v3(tx, this.floorY + 0.05 * s, tz); f.t = 0; this.stepsTaken++;
    }
    for (let i = 0; i < 2; i++) {
      const f = this.steps[i], b = pl.legs[i][1], e2 = this.tip(b, v3()), dur = 0.24, m = this.m[b];
      if (f.t >= 0) { f.t += dt; const q = Math.min(1, f.t / dur); set(f.at, f.from.x + (f.to.x - f.from.x) * q, f.to.y + Math.sin(q * Math.PI) * 0.16 * s, f.from.z + (f.to.z - f.from.z) * q); if (q >= 1) { f.t = -1; this.stepWait = 0.05; } }
      const R = v3(e2.x - this.C[b].x, e2.y - this.C[b].y, e2.z - this.C[b].z), ve = cross(v3(), this.W[b], R); add(ve, this.U[b]);
      const lim = 90 * (this.riseT >= 0 ? 0.3 + 0.7 * ease : 1), F = v3((f.at.x - e2.x) * 420 - ve.x * 26, (f.at.y - e2.y) * 420 - ve.y * 26, (f.at.z - e2.z) * 420 - ve.z * 26), l = len(F), c = l > lim ? lim / l : 1; set(F, F.x * m * c, F.y * m * c, F.z * m * c);
      add(this.F[b], F); add(this.T[b], cross(v3(), R, F)); add(this.F[pl.pelvis], F, -0.35);
    }
    const still = e < 0.11 && Math.hypot(vel.x, vel.z) < 0.35 && tilt < 0.3 && h > full * 0.86 && rise >= 1; this.steady = still ? this.steady + dt : 0; if (this.steady > 0.18) { this.standing = true; this.riseT = -1; }
  }
  /** Turns a trunk bone upright, facing the way it did, as stable PD. */
  private upright(i: number, dt: number, k: number) {
    const q = this.Q[i], up = rot(dirA, q, UP), e = turn(v3(), up, UP), f = rot(dirB, q, v3(0, 0, -1)), w = this.W[i], ya = Math.atan2(-f.x, -f.z); let dy = this.yaw - ya; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); if (up.y > 0.5) e.y += dy * 0.4;
    const K = 170 * k, kd = 2 * Math.sqrt(K), m = 1 / (1 + kd * dt + K * dt * dt), I = (i === this.plan.chest ? 1.7 : 0.9) * this.scale ** 5 * (this.mass / 80 / this.scale ** 3), max = 320 * this.scale ** 4, a = v3((e.x * K - (K * dt + kd) * w.x) * m * I, (e.y * K - (K * dt + kd) * w.y) * m * I, (e.z * K - (K * dt + kd) * w.z) * m * I), l = len(a); add(this.T[i], a, l > max ? max / l : 1);
  }

  // ------------------------------------------------------------------ hanging on
  /** A hand that passes something loose while falling grabs it, until the arm is out of strength. */
  private hang(dt: number, awake: number) {
    for (let i = 0; i < 2; i++) {
      const h = this.holds[i]; if (!h) continue; h.t -= dt; const b = h.body;
      if (!this.world.exists(b) || awake < 0.3 || h.t < 0 || dist(b.linvel(), this.U[this.plan.arms[i][1]]) > 9) this.release(i);
    }
    if (!this.o.grab || this.grabbed > 1 || awake < 0.5 || (this.reflex !== 'flail' && this.reflex !== 'brace') || this.heldAt) return;
    for (let i = 0; i < 2; i++) {
      if (this.holds[i]) continue; const f = this.plan.arms[i][1], hand = this.tip(f, v3()); let c: RAPIER.Collider | null = null;
      this.world.overlapSphere(hand, 0.15 * this.scale, this.o.grab, (_, x) => { c ??= x; }); const b = (c as RAPIER.Collider | null)?.parent(); if (!b || this.bodies.includes(b) || dist(b.linvel(), this.U[f]) > 8) continue;
      const t = b.translation(), q = b.rotation(), a = unrot(v3(), q, v3(hand.x - t.x, hand.y - t.y, hand.z - t.z)), e = this.plan.parts[f].end, s = this.scale;
      this.holds[i] = { joint: this.world.world.createImpulseJoint(RAPIER.JointData.spherical(a, v3(e.x * s, e.y * s, e.z * s)), b, this.bodies[f], true), body: b, t: 0.7 + Math.random() * 1.1 }; this.grabbed++;
    }
  }
  get hanging() { return !!(this.holds[0] || this.holds[1]); }
  private release(i: number) { const h = this.holds[i]; if (!h) return; this.holds[i] = null; if (this.world.world.getImpulseJoint(h.joint.handle) === h.joint) this.world.world.removeImpulseJoint(h.joint, true); }
  /** Copies the simulated pose out for drawing: where the hips are and how every bone is turned. Each bone hangs from its parent, so what is drawn is one body whatever the solver has left open. */
  write(pose: PoseLike) {
    for (let i = 0; i < this.n; i++) { const q = this.bodies[i].rotation(), o = pose.q[i]; o.x = q.x; o.y = q.y; o.z = q.z; o.w = q.w; }
    copy(pose.p[this.plan.pelvis], this.bodies[this.plan.pelvis].translation()); for (const j of this.plan.joints) { const a = pose.p[j.parent], r = rot(t2, pose.q[j.parent], this.at[j.child]), p = pose.p[j.child]; p.x = a.x + r.x; p.y = a.y + r.y; p.z = a.z + r.z; }
  }
}

const UP = v3(0, 1, 0), tmp = v3(), t2 = v3(), eM = v3(), eL = v3(), rel = v3(), acc = v3(), dirA = v3(), dirB = v3();
const AF = v3(), AT = v3(), AR = v3(), AV = v3(), AX = v3();
/** Rotation vector that turns unit a onto unit b. */
function turn(o: Vec, a: Vec, b: Vec) { cross(o, a, b); const s = len(o), c = dot(a, b); if (s < 1e-5) { if (c > 0) return set(o, 0, 0, 0); cross(o, a, Math.abs(a.x) < 0.8 ? v3(1, 0, 0) : v3(0, 0, 1)); norm(o); return set(o, o.x * Math.PI, o.y * Math.PI, o.z * Math.PI); } const k = Math.atan2(s, c) / s; return set(o, o.x * k, o.y * k, o.z * k); }
/** Angle of child about the parent's x axis. */
function hinge(p: Quat, c: Quat) { const x = p.w * c.x - p.x * c.w - p.y * c.z + p.z * c.y, w = p.w * c.w + p.x * c.x + p.y * c.y + p.z * c.z; let a = 2 * Math.atan2(x, w); if (a > Math.PI) a -= 2 * Math.PI; if (a < -Math.PI) a += 2 * Math.PI; return a; }
/** Rotation of child about its own bone, relative to the parent. */
function twist(p: Quat, c: Quat, axis: Vec) {
  const x = p.w * c.x - p.x * c.w - p.y * c.z + p.z * c.y, y = p.w * c.y + p.x * c.z - p.y * c.w - p.z * c.x, z = p.w * c.z - p.x * c.y + p.y * c.x - p.z * c.w, w = p.w * c.w + p.x * c.x + p.y * c.y + p.z * c.z, l = len(axis) || 1, d = (x * axis.x + y * axis.y + z * axis.z) / l;
  let a = 2 * Math.atan2(d, w); if (a > Math.PI) a -= 2 * Math.PI; if (a < -Math.PI) a += 2 * Math.PI; return a;
}
const conj = (a: Quat): Quat => ({ x: -a.x, y: -a.y, z: -a.z, w: a.w });
const mul = (a: Quat, b: Quat): Quat => ({ x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y, y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x, z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w, w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z });
/** The shortest turn from one unit direction to another. */
function between(a: Vec, b: Vec): Quat { const t = turn(v3(), a, b), l = len(t), k = l < 1e-9 ? 0 : Math.sin(l / 2) / l; return { x: t.x * k, y: t.y * k, z: t.z * k, w: Math.cos(l / 2) }; }
function fromY(d: Vec): Quat { const l = len(d) || 1, y = d.y / l; if (y > 0.9999) return { x: 0, y: 0, z: 0, w: 1 }; if (y < -0.9999) return { x: 1, y: 0, z: 0, w: 0 }; const x = d.z / l, z = -d.x / l, w = 1 + y, n = Math.hypot(x, z, w); return { x: x / n, y: 0, z: z / n, w: w / n }; }
function segment(p: Vec, a: Vec, b: Vec) { const x = b.x - a.x, y = b.y - a.y, z = b.z - a.z, t = clamp(((p.x - a.x) * x + (p.y - a.y) * y + (p.z - a.z) * z) / (x * x + y * y + z * z || 1), 0, 1); return Math.hypot(p.x - a.x - x * t, p.y - a.y - y * t, p.z - a.z - z * t); }
