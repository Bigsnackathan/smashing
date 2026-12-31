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
}
interface Hold { joint: RAPIER.ImpulseJoint; body: Body; t: number }
/** No body is ever thrown faster than this, in m/s. */
const FASTEST = 70;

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
  private floorY = 0; private balance = 0; private riseT = -1; private wound: Vec | null = null; private woundPart = 1; private pain = 0; private clock = Math.random() * 9; private yaw = 0;
  private steps: { at: Vec; from: Vec; to: Vec; t: number }[] = []; private stepWait = 0; private steady = 0; private holds: (Hold | null)[] = [null, null]; private grabbed = 0; private stepsTaken = 0;

  constructor(readonly world: World, readonly plan: BodyPlan, pose: PoseLike, readonly o: RagdollOptions) {
    const s = (this.scale = o.scale ?? 1), W = world.world, v = o.velocity ?? v3(), total = plan.parts.reduce((a, p) => a + p.mass, 0), k = (o.mass ?? total * s * s * s) / total;
    // Small bones hung between heavy ones make a solver jitter, so each bone turns a little more sluggishly than its bare capsule would
    const inertia = (i: number, m: number, l: number, r: number) => m * ((l * l) / 12 + (r * r) / 3) * (i === plan.pelvis ? 6 : i === plan.chest ? 3 : 2.2);
    this.n = plan.parts.length; let M = 0;
    plan.parts.forEach((d, i) => {
      const p = pose.p[i], q = pose.q[i], l = len(d.end) * s, r = d.r * s, m = d.mass * k, I = inertia(i, m, l, r); M += m;
      const b = W.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(p.x, p.y, p.z).setRotation(q).setLinvel(v.x, v.y, v.z).setLinearDamping(0.02).setAngularDamping(0.35).setAdditionalSolverIterations(o.solverIterations ?? 6));
      const c = (d.ball ? RAPIER.ColliderDesc.ball(r) : RAPIER.ColliderDesc.capsule(Math.max(0.01, l / 2 - r * 0.3), r)).setTranslation((d.end.x * s) / 2, (d.end.y * s) / 2, (d.end.z * s) / 2).setRotation(fromY(d.end)).setMassProperties(m, v3((d.end.x * s) / 2, (d.end.y * s) / 2, (d.end.z * s) / 2), v3(I, I, I), { x: 0, y: 0, z: 0, w: 1 }).setFriction(MATERIALS.flesh.friction).setRestitution(MATERIALS.flesh.restitution).setCollisionGroups(o.groups);
      world.own(W.createCollider(c, b), o.owner(i)); this.bodies.push(b); this.m.push(m); this.I.push(I); this.sub.push([i]);
      this.P.push(v3()); this.Q.push({ x: 0, y: 0, z: 0, w: 1 }); this.C.push(v3()); this.U.push(v3()); this.W.push(v3()); this.F.push(v3()); this.T.push(v3()); this.goal.push(v3(0, 1, 0)); this.bend.push(0); this.tone.push(0);
    });
    this.mass = M;
    for (const j of [...plan.joints].reverse()) this.sub[j.parent].push(...this.sub[j.child]);
    for (const j of plan.joints) {
      this.own[j.child] = j; const a = plan.parts[j.child].pivot, b = plan.parts[j.parent].pivot, at = v3((a.x - b.x) * s, (a.y - b.y) * s, (a.z - b.z) * s), z = v3();
      let d: RAPIER.JointData; if (j.kind === 'hinge') { d = RAPIER.JointData.revolute(at, z, v3(1, 0, 0)); d.limitsEnabled = true; d.limits = [j.min!, j.max!]; } else d = RAPIER.JointData.spherical(at, z);
      W.createImpulseJoint(d, this.bodies[j.parent], this.bodies[j.child], true).setContactsEnabled(false);
    }
    world.track(this.bodies[plan.pelvis], 0.09 * s); world.track(this.bodies[plan.chest], 0.1 * s); world.track(this.bodies[plan.head], 0.08 * s);
    this.read(); const f = rot(v3(), this.Q[plan.pelvis], v3(0, 0, -1)); this.yaw = Math.atan2(-f.x, -f.z);
    for (const [, c] of plan.legs) { const e = this.tip(c, v3()); this.steps.push({ at: v3(e.x, e.y, e.z), from: v3(), to: v3(), t: -1 }); }
    this.floorY = Math.min(...this.steps.map((f) => f.at.y)) - 0.06 * s;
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
    this.stun = Math.max(this.stun, stun * clamp(sp / 5, 0.4, 3)); this.pain = clamp(this.pain + sp / 14, 0, 1); this.rest = 0; this.riseT = -1; this.standing = false; this.steady = 0; this.grabbed = 0;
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
  /** Call right after the world has stepped: whatever the solver shot out of a squeeze never gets to fly. */
  settle() { if (!this.bodies.length || this.bodies[this.plan.pelvis].isSleeping()) return; this.read(); this.tame(); }
  private tip(i: number, o: Vec) { const e = this.plan.parts[i].end, s = this.scale; rot(o, this.Q[i], set(t2, e.x * s, e.y * s, e.z * s)); return add(o, this.P[i]); }

  update(dt: number) {
    if (dt <= 0 || !this.bodies.length) return;
    this.age += dt; this.clock += dt; this.stun = Math.max(0, this.stun - dt); this.pain = Math.max(0, this.pain - dt * 0.12);
    const sp = len(this.vel); if (this.bodies[this.plan.pelvis].isSleeping() && this.riseT < 0) { this.rest += dt; return; }
    this.read(); this.tame(); for (let i = 0; i < this.n; i++) { set(this.F[i], 0, 0, 0); set(this.T[i], 0, 0, 0); this.tone[i] = 0; }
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
      const wr = dot(wc, ax) - dot(wp, ax); add(E, ax, 0); this.apply(j, set(rel, ax.x * wr, ax.y * wr, ax.z * wr), E, K, tone, dt);
      const past = a > j.max! + 0.03 ? a - j.max! : a < j.min! ? a - j.min! : 0; if (past) this.apply(j, set(rel, ax.x * wr, ax.y * wr, ax.z * wr), set(L, ax.x * -past * 900, ax.y * -past * 900, ax.z * -past * 900), 900, -1, dt); return;
    }
    const rest = this.plan.parts[c].end, d = rot(dirA, q, rest); norm(d);
    if (tone > 0.01) { K = 30 + 150 * tone; rot(dirB, this.Q[p], this.goal[c]); add(E, turn(X, d, dirB), K); }
    set(rel, wc.x - wp.x, wc.y - wp.y, wc.z - wp.z);
    // End of the joint's range: swing cone, then twist about the bone
    rot(dirB, this.Q[p], j.centre!); const ang = Math.acos(clamp(dot(d, dirB), -1, 1)), over = ang - j.swing!; if (over > 0) { KL = 700; const e = turn(X, d, dirB), l = len(e) || 1; add(L, e, (KL * over) / l); }
    const tw = twist(this.Q[p], q, rest), to = Math.abs(tw) - j.twist!; if (to > 0) { KL = 700; add(L, d, -Math.sign(tw) * to * KL); } else if (tone > 0.01) add(E, d, -tw * 40);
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
  /** Copies the simulated pose out for drawing. */
  write(pose: PoseLike) { for (let i = 0; i < this.n; i++) { copy(pose.p[i], this.bodies[i].translation()); const q = this.bodies[i].rotation(), o = pose.q[i]; o.x = q.x; o.y = q.y; o.z = q.z; o.w = q.w; } }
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
function fromY(d: Vec): Quat { const l = len(d) || 1, y = d.y / l; if (y > 0.9999) return { x: 0, y: 0, z: 0, w: 1 }; if (y < -0.9999) return { x: 1, y: 0, z: 0, w: 0 }; const x = d.z / l, z = -d.x / l, w = 1 + y, n = Math.hypot(x, z, w); return { x: x / n, y: 0, z: z / n, w: w / n }; }
function segment(p: Vec, a: Vec, b: Vec) { const x = b.x - a.x, y = b.y - a.y, z = b.z - a.z, t = clamp(((p.x - a.x) * x + (p.y - a.y) * y + (p.z - a.z) * z) / (x * x + y * y + z * z || 1), 0, 1); return Math.hypot(p.x - a.x - x * t, p.y - a.y - y * t, p.z - a.z - z * t); }
