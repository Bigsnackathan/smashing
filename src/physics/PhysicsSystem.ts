import RAPIER from '@dimforge/rapier3d-simd-compat';
import { Quaternion, Vector3 } from 'three';

export { RAPIER };
export type Body = RAPIER.RigidBody;
export type Collider = RAPIER.Collider;

export const G = { STATIC: 1, PROP: 2, DEBRIS: 4, PLAYER: 8, HAND: 16, NPC: 32, RAGDOLL: 64, BLOCK: 128, HELD: 256 } as const;
export const groups = (member: number, filter: number) => ((member << 16) | filter) >>> 0;
export const GROUPS = {
  static: groups(G.STATIC, 0xffff),
  prop: groups(G.PROP, G.STATIC | G.PROP | G.DEBRIS | G.PLAYER | G.HAND | G.NPC | G.RAGDOLL | G.BLOCK),
  held: groups(G.HELD, G.STATIC | G.PROP | G.NPC | G.RAGDOLL | G.DEBRIS),
  debris: groups(G.DEBRIS, G.STATIC | G.PROP | G.DEBRIS | G.PLAYER | G.HAND | G.HELD),
  player: groups(G.PLAYER, G.STATIC | G.PROP | G.DEBRIS | G.BLOCK),
  hand: groups(G.HAND, G.PROP | G.DEBRIS | G.RAGDOLL),
  npc: groups(G.NPC, G.STATIC | G.PROP | G.HELD | G.BLOCK),
  ragdoll: groups(G.RAGDOLL, G.STATIC | G.PROP | G.HAND | G.HELD | G.RAGDOLL),
  block: groups(G.BLOCK, G.STATIC | G.BLOCK | G.PROP | G.NPC | G.PLAYER),
};
/** Query filters: which kinds of collider a query sees. */
export const query = (mask: number) => groups(0xffff, mask);

/** Whoever owns a collider. Systems resolve hits through this table instead of through scene lookups. */
export interface Owner { type: 'ground' | 'structure' | 'prop' | 'npc' | 'shard' | 'block' | 'player' | 'hand' | 'ragdoll' | 'landmark' | 'chunk'; ref: any; part?: any }

export interface Contact { a: Owner; b: Owner; ca: Collider; cb: Collider }

export class PhysicsSystem {
  world!: RAPIER.World;
  readonly owners = new Map<number, Owner>();
  /** Velocity of each contact-reporting body just before the last step, used to measure impact energy. */
  readonly preVel = new Map<number, Vector3>();
  readonly contacts: Contact[] = [];
  private events!: RAPIER.EventQueue;
  stepMs = 0;

  async init() {
    await RAPIER.init();
    this.world = new RAPIER.World({ x: 0, y: -14, z: 0 });
    this.world.numSolverIterations = 3;
    this.events = new RAPIER.EventQueue(true);
  }

  own(c: Collider, o: Owner) { this.owners.set(c.handle, o); return c; }
  removeCollider(c: Collider | null | undefined) {
    if (!c) return;
    this.owners.delete(c.handle);
    this.world.removeCollider(c, true);
  }
  removeBody(b: Body) {
    for (let i = 0; i < b.numColliders(); i++) this.owners.delete(b.collider(i).handle);
    this.preVel.delete(b.handle);
    this.world.removeRigidBody(b);
  }
  staticBox(x: number, y: number, z: number, hx: number, hy: number, hz: number, owner: Owner, rot?: Quaternion): Collider {
    const d = RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z).setCollisionGroups(GROUPS.static).setFriction(0.9);
    if (rot) d.setRotation(rot);
    return this.own(this.world.createCollider(d), owner);
  }

  step(dt: number) {
    if (dt <= 0) return;
    const t0 = performance.now();
    this.world.timestep = Math.min(dt, 1 / 30);
    this.preVel.forEach((v, h) => {
      const b = this.world.getRigidBody(h);
      if (b) { const l = b.linvel(); v.set(l.x, l.y, l.z); } else this.preVel.delete(h);
    });
    this.world.step(this.events);
    this.contacts.length = 0;
    this.events.drainCollisionEvents((h1, h2, started) => {
      if (!started) return;
      const a = this.owners.get(h1), b = this.owners.get(h2);
      if (!a || !b) return;
      const ca = this.world.getCollider(h1), cb = this.world.getCollider(h2);
      if (ca && cb) this.contacts.push({ a, b, ca, cb });
    });
    this.stepMs = performance.now() - t0;
  }
  /** Makes a body report contacts and remembers its incoming velocity. */
  track(b: Body) {
    if (!this.preVel.has(b.handle)) this.preVel.set(b.handle, new Vector3());
    for (let i = 0; i < b.numColliders(); i++) b.collider(i).setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
  }

  private ball = new Map<number, RAPIER.Ball>();
  private static ID = { x: 0, y: 0, z: 0, w: 1 };
  overlapSphere(p: Vector3, r: number, mask: number, cb: (o: Owner, c: Collider) => void) {
    const k = Math.round(r * 20) / 20 || 0.05;
    let s = this.ball.get(k);
    if (!s) this.ball.set(k, (s = new RAPIER.Ball(k)));
    const found: Collider[] = [];
    this.world.intersectionsWithShape(p, PhysicsSystem.ID, s, (c) => { found.push(c); return true; }, undefined, query(mask));
    for (const c of found) { const o = this.owners.get(c.handle); if (o) cb(o, c); }
  }
  ray(p: Vector3, d: Vector3, max: number, mask: number, exclude?: Body) {
    const h = this.world.castRayAndGetNormal(new RAPIER.Ray(p, d), max, true, undefined, query(mask), undefined, exclude);
    if (!h) return null;
    return { t: h.timeOfImpact, n: h.normal, owner: this.owners.get(h.collider.handle), collider: h.collider };
  }
  sweep(p: Vector3, d: Vector3, r: number, max: number, mask: number) {
    const h = this.world.castShape(p, PhysicsSystem.ID, d, new RAPIER.Ball(r), 0, max, true, undefined, query(mask));
    if (!h) return null;
    return { t: h.time_of_impact, n: h.normal1, p: h.witness1, owner: this.owners.get(h.collider.handle), collider: h.collider };
  }
}
