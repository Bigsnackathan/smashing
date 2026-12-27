import RAPIER from '@dimforge/rapier3d-simd-compat';
import { cross, dot, len, set, v3, type Quat, type Vec } from './math';

export { RAPIER };
export type Body = RAPIER.RigidBody;
export type Collider = RAPIER.Collider;
/** Packs which groups a collider is in and which it touches. */
export const groups = (member: number, filter: number) => ((member << 16) | filter) >>> 0;
/** Query filter: which kinds of collider a query sees. */
export const query = (mask: number) => groups(0xffff, mask);

/** A collision that started this step, with what a game needs to react to it. */
export interface Impact<O> {
  a: O; b: O; ca: Collider; cb: Collider;
  /** Speed at which the two surfaces closed in on each other, sliding not included. Zero if neither body is tracked. */
  speed: number;
  /** Joules in that closing motion, from the masses that really take part (an off-centre hit carries less). */
  energy: number;
}
interface Track { b: Body; v: Vec; w: Vec; ccd: boolean; size: number }

/**
 * The world: rigid bodies, ownership, impacts and queries.
 * Rapier's compiled solver moves the bodies. Everything above that level is Physx-1.
 */
export class World<O = any> {
  world!: RAPIER.World;
  readonly owners = new Map<number, O>();
  /** Velocity of each tracked body just before the last step. */
  readonly preVel = new Map<number, Vec>();
  readonly contacts: Impact<O>[] = [];
  /** Fastest any tracked body may go. A guard against a bad contact throwing something out of the world. */
  maxSpeed = 160;
  stepMs = 0;
  private tracks = new Map<number, Track>(); private events!: RAPIER.EventQueue;

  async start(gravity = -9.81, iterations = 4) {
    await RAPIER.init();
    this.world = new RAPIER.World({ x: 0, y: gravity, z: 0 }); this.world.numSolverIterations = iterations;
    this.events = new RAPIER.EventQueue(true);
  }
  get gravity() { return -this.world.gravity.y; }

  own(c: Collider, o: O) { this.owners.set(c.handle, o); return c; }
  removeCollider(c: Collider | null | undefined) { if (!c) return; this.owners.delete(c.handle); this.world.removeCollider(c, true); }
  private gone = new Set<O>();
  /** False once handling an earlier impact of this step removed one of the two bodies. Ask before touching them. */
  live(c: Impact<O>) { return !this.gone.has(c.a) && !this.gone.has(c.b); }
  removeBody(b: Body) {
    for (let i = 0; i < b.numColliders(); i++) { const h = b.collider(i).handle, o = this.owners.get(h); if (o !== undefined) this.gone.add(o); this.owners.delete(h); }
    this.preVel.delete(b.handle); this.tracks.delete(b.handle); this.world.removeRigidBody(b);
  }
  /** Makes a body report impacts. size is its smallest half width: once it moves further than that in a step, it is swept so it cannot pass through walls. */
  track(b: Body, size = 0.15) {
    if (!this.tracks.has(b.handle)) { const v = this.newVec(); this.preVel.set(b.handle, v); this.tracks.set(b.handle, { b, v, w: v3(), ccd: b.isCcdEnabled(), size }); }
    for (let i = 0; i < b.numColliders(); i++) b.collider(i).setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
  }
  /** Overridable, so a game can store velocities in its own vector class. */
  protected newVec(): Vec { return v3(); }

  step(dt: number) {
    if (dt <= 0) return;
    const t0 = performance.now(); this.world.timestep = Math.min(dt, 1 / 30);
    for (const [h, t] of this.tracks) {
      if (!this.world.getRigidBody(h)) { this.tracks.delete(h); this.preVel.delete(h); continue; }
      if (t.b.isSleeping()) { set(t.v, 0, 0, 0); set(t.w, 0, 0, 0); continue; }
      t.b.linvel(t.v); t.b.angvel(t.w); let s = len(t.v);
      if (!(s < 1e6)) { t.b.setLinvel(v3(), true); t.b.setAngvel(v3(), true); set(t.v, 0, 0, 0); s = 0; }
      if (s > this.maxSpeed) { const k = this.maxSpeed / s; set(t.v, t.v.x * k, t.v.y * k, t.v.z * k); t.b.setLinvel(t.v, true); }
      const fast = s * dt > t.size; if (fast !== t.ccd) { t.b.enableCcd(fast); t.ccd = fast; }
    }
    this.world.step(this.events);
    this.contacts.length = 0; this.gone.clear();
    this.events.drainCollisionEvents((h1, h2, started) => {
      if (!started) return; const a = this.owners.get(h1), b = this.owners.get(h2); if (!a || !b) return;
      const ca = this.world.getCollider(h1), cb = this.world.getCollider(h2); if (!ca || !cb) return;
      const c: Impact<O> = { a, b, ca, cb, speed: 0, energy: 0 }; this.measure(c); this.contacts.push(c);
    });
    this.stepMs = performance.now() - t0;
  }
  private n = v3(); private p = v3(); private r = v3(); private x = v3(); private va = v3(); private vb = v3();
  /** Closing speed and energy at the contact point, from the velocities before the solver removed them. */
  private measure(c: Impact<O>) {
    const ba = c.ca.parent(), bb = c.cb.parent(), ta = ba && this.tracks.get(ba.handle), tb = bb && this.tracks.get(bb.handle); if (!ta && !tb) return;
    let found = false; const { n, p } = this;
    this.world.contactPair(c.ca, c.cb, (m, flipped) => { const k = m.numSolverContacts(); if (found || !k) return; set(p, 0, 0, 0); for (let i = 0; i < k; i++) { const q = m.solverContactPoint(i); if (q) set(p, p.x + q.x / k, p.y + q.y / k, p.z + q.z / k); } m.normal(n); if (flipped) set(n, -n.x, -n.y, -n.z); found = true; }); // the middle of the touching face, so a flat landing counts in full
    if (!found) { // the bodies already parted again: use the line between them
      const a = c.ca.translation(), b = c.cb.translation(); if (ta && tb) set(n, b.x - a.x, b.y - a.y, b.z - a.z); else { const v = (ta ?? tb)!.v; set(n, v.x, v.y, v.z); if (!ta) set(n, -n.x, -n.y, -n.z); }
      const l = len(n) || 1; set(n, n.x / l, n.y / l, n.z / l); const q = (ta ?? tb)!.b.translation(); set(p, q.x, q.y, q.z);
    }
    const inv = this.at(ba, ta, this.va) + this.at(bb, tb, this.vb);
    const s = Math.max(0, dot(this.va, n) - dot(this.vb, n)); c.speed = s; c.energy = inv > 0 ? (0.5 * s * s) / inv : 0;
  }
  /** Velocity of a body's surface at the contact point; returns how easily the body gives way there. */
  private at(b: Body | null, t: Track | null | undefined, v: Vec) {
    set(v, 0, 0, 0); if (!b || !b.isDynamic()) { if (b && b.isKinematic()) { const l = b.linvel(); set(v, l.x, l.y, l.z); } return 0; }
    if (!t) b.linvel(v); else { const o = b.worldCom(); set(this.r, this.p.x - o.x, this.p.y - o.y, this.p.z - o.z); cross(this.x, t.w, this.r); set(v, t.v.x + this.x.x, t.v.y + this.x.y, t.v.z + this.x.z); }
    const m = b.mass(); if (!m) return 0; if (!t) return 1 / m;
    const I = b.principalInertia(), i = (I.x + I.y + I.z) / 3; cross(this.x, this.r, this.n); return 1 / m + (i > 0 ? dot(this.x, this.x) / i : 0);
  }

  private balls = new Map<number, RAPIER.Ball>(); private static ID: Quat = { x: 0, y: 0, z: 0, w: 1 };
  overlapSphere(p: Vec, r: number, mask: number, cb: (o: O, c: Collider) => void) {
    const k = Math.round(r * 20) / 20 || 0.05; let s = this.balls.get(k); if (!s) this.balls.set(k, (s = new RAPIER.Ball(k)));
    const found: Collider[] = []; this.world.intersectionsWithShape(p, World.ID, s, (c) => { found.push(c); return true; }, undefined, query(mask));
    for (const c of found) { const o = this.owners.get(c.handle); if (o) cb(o, c); }
  }
  ray(p: Vec, d: Vec, max: number, mask: number, exclude?: Body) {
    const h = this.world.castRayAndGetNormal(new RAPIER.Ray(p, d), max, true, undefined, query(mask), undefined, exclude);
    return h ? { t: h.timeOfImpact, n: h.normal, owner: this.owners.get(h.collider.handle), collider: h.collider } : null;
  }
  sweep(p: Vec, d: Vec, r: number, max: number, mask: number) {
    const h = this.world.castShape(p, World.ID, d, new RAPIER.Ball(r), 0, max, true, undefined, query(mask));
    return h ? { t: h.time_of_impact, n: h.normal1, p: h.witness1, owner: this.owners.get(h.collider.handle), collider: h.collider } : null;
  }
}
