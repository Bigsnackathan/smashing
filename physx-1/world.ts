import RAPIER from '@dimforge/rapier3d-simd-compat';
import { cross, dot, len, set, v3, type Quat, type Vec } from './math';

export { RAPIER };
export type Body = RAPIER.RigidBody;
export type Collider = RAPIER.Collider;
/** Collider for a cloud of points, or null when they have no volume. Rapier itself only finds that out when the collider is made, and throws. */
export function hull(pts: Float32Array): RAPIER.ColliderDesc | null {
  let x = pts[0], y = pts[1], z = pts[2], X = x, Y = y, Z = z;
  for (let i = 0; i < pts.length; i += 3) { if (!Number.isFinite(pts[i] + pts[i + 1] + pts[i + 2])) return null; x = Math.min(x, pts[i]); X = Math.max(X, pts[i]); y = Math.min(y, pts[i + 1]); Y = Math.max(Y, pts[i + 1]); z = Math.min(z, pts[i + 2]); Z = Math.max(Z, pts[i + 2]); }
  const d = RAPIER.ColliderDesc.convexHull(pts); if (!d) return null;
  if (Math.min(X - x, Y - y, Z - z) < 0.02 || pts.length < 24) { const raw = d.shape.intoRaw(); if (!raw) return null; raw.free(); } // only suspicious ones are worth building twice
  return d;
}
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
    this.events = new RAPIER.EventQueue(true); this.quiet();
  }
  /**
   * After every step, and after every body taken out, Rapier 0.21 asks each body, collider and joint in the world whether a
   * soft body has made or torn it: thousands of calls into the solver a frame, for a feature this engine does not use.
   * Everything made or removed here goes through createX/removeX, and those keep the books on their own.
   */
  private quiet() {
    const w = this.world as unknown as { mapNewSoftBodies?(): void; colliders: { unmapRemovedColliders?(): void } }, idle = () => {};
    if (w.mapNewSoftBodies) w.mapNewSoftBodies = idle; if (w.colliders.unmapRemovedColliders) w.colliders.unmapRemovedColliders = idle;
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

  /** Still in the world. A lookup by handle alone finds whatever took a removed body's place in memory, and touching the old one then kills the engine. */
  exists(b: Body) { return this.world.getRigidBody(b.handle) === b; }
  private glides: { b: Body; p: Vec; q: Quat; to: Vec; tq: Quat }[] = [];
  /**
   * Call before step i of the n steps a long frame is cut into. Bodies moved by hand then cover their way evenly, instead of
   * racing through all of it in the first step and hitting things at a multiple of their speed.
   */
  glide(i: number, n: number) {
    const L = this.glides;
    if (i === 0) { L.length = 0; this.world.bodies.forEach((b) => { if (!b.isKinematic() || b.isSleeping()) return; const p = b.translation(), to = b.nextTranslation(), q = b.rotation(), tq = b.nextRotation(); if (Math.abs(p.x - to.x) + Math.abs(p.y - to.y) + Math.abs(p.z - to.z) + Math.abs(1 - Math.abs(q.x * tq.x + q.y * tq.y + q.z * tq.z + q.w * tq.w)) > 1e-4) L.push({ b, p, q, to, tq }); }); }
    const k = (i + 1) / n;
    for (const g of L) {
      if (!this.exists(g.b)) continue; const { p, q, to, tq } = g, s = q.x * tq.x + q.y * tq.y + q.z * tq.z + q.w * tq.w < 0 ? -1 : 1;
      const x = q.x + (tq.x * s - q.x) * k, y = q.y + (tq.y * s - q.y) * k, z = q.z + (tq.z * s - q.z) * k, w = q.w + (tq.w * s - q.w) * k, l = Math.hypot(x, y, z, w) || 1;
      g.b.setNextKinematicTranslation(v3(p.x + (to.x - p.x) * k, p.y + (to.y - p.y) * k, p.z + (to.z - p.z) * k)); g.b.setNextKinematicRotation({ x: x / l, y: y / l, z: z / l, w: w / l });
    }
    if (i === n - 1) L.length = 0;
  }

  /**
   * Bodies moved by hand, when the world runs slower than the hand that moves them: dt of the world passes while the body makes
   * a movement that took `took`. Divided by the slow step that would be many times its speed, and with a mass without limit
   * behind it. So it starts that much nearer to its goal: it arrives in the same place, with the speed it really has.
   */
  pace(b: Body, dt: number, took: number) {
    if (!(dt < took * 0.999) || dt <= 0) return; const p = b.translation(), t = b.nextTranslation(), k = 1 - dt / took; if (p.x === t.x && p.y === t.y && p.z === t.z) return;
    b.setTranslation(v3(p.x + (t.x - p.x) * k, p.y + (t.y - p.y) * k, p.z + (t.z - p.z) * k), true); b.setNextKinematicTranslation(t);
  }

  step(dt: number) {
    if (dt <= 0) { this.contacts.length = 0; return; } // a frozen frame has no collisions, and must not repeat the last ones
    const t0 = performance.now(); this.world.timestep = Math.min(dt, 1 / 30);
    for (const [h, t] of this.tracks) {
      if (!this.exists(t.b)) { this.tracks.delete(h); this.preVel.delete(h); continue; }
      if (t.b.isSleeping()) { set(t.v, 0, 0, 0); set(t.w, 0, 0, 0); continue; }
      t.b.linvel(t.v); t.b.angvel(t.w); let s = len(t.v);
      if (!(s < 1e6) || !(len(t.w) < 1e6)) { t.b.setLinvel(v3(), true); t.b.setAngvel(v3(), true); set(t.v, 0, 0, 0); set(t.w, 0, 0, 0); s = 0; }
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
    this.world.contactPair(c.ca, c.cb, (m, flipped) => {
      const k = m.numSolverContacts(), j = m.numContacts(); if (found || !(k || j)) return; set(p, 0, 0, 0); found = true;
      if (k) for (let i = 0; i < k; i++) { const q = m.solverContactPoint(i); if (q) set(p, p.x + q.x / k, p.y + q.y / k, p.z + q.z / k); } // the middle of the touching face, so a flat landing counts in full
      else { // the solver had nothing to push against, because the two slid past each other or already part, but where and how they touched is known all the same
        for (let i = 0; i < j; i++) { const q = m.localContactPoint1(i); if (q) set(p, p.x + q.x / j, p.y + q.y / j, p.z + q.z / j); }
        const f = flipped ? c.cb : c.ca, o = f.translation(), r = f.rotation(), x = 2 * (r.y * p.z - r.z * p.y), y = 2 * (r.z * p.x - r.x * p.z), z = 2 * (r.x * p.y - r.y * p.x); set(p, o.x + p.x + r.w * x + r.y * z - r.z * y, o.y + p.y + r.w * y + r.z * x - r.x * z, o.z + p.z + r.w * z + r.x * y - r.y * x);
      }
      m.normal(n); if (flipped) set(n, -n.x, -n.y, -n.z);
    });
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

  /**
   * True when nothing holds a sleeping body up. Taking a floor away wakes what lies on it only if the two have already been
   * in contact, so a body that was put to sleep where it was made would stay in the air for ever. Ask now and then, and wake it.
   */
  hangs(b: Body, reach: number) {
    if (!b.isSleeping() || this.ray(b.translation(), v3(0, -1, 0), reach, 0xffff, b)) return false; let held = false;
    for (let i = 0; i < b.numColliders() && !held; i++) { const c = b.collider(i); this.world.contactPairsWith(c, (o) => { if (!held) this.world.contactPair(c, o, (m) => { if (m.numContacts()) held = true; }); }); }
    return !held;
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
