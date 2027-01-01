import { Vector3 } from 'three';
import { RAPIER, World, groups, query, type Body, type Collider, type Impact } from 'physx-1';

export { RAPIER, groups, query };
export type { Body, Collider };

export const G = { STATIC: 1, PROP: 2, DEBRIS: 4, PLAYER: 8, HAND: 16, NPC: 32, RAGDOLL: 64, BLOCK: 128, HELD: 256 } as const;
export const GROUPS = {
  static: groups(G.STATIC, 0xffff),
  prop: groups(G.PROP, G.STATIC | G.PROP | G.HELD | G.DEBRIS | G.PLAYER | G.HAND | G.NPC | G.RAGDOLL | G.BLOCK),
  held: groups(G.HELD, G.STATIC | G.PROP | G.NPC | G.RAGDOLL | G.DEBRIS),
  debris: groups(G.DEBRIS, G.STATIC | G.PROP | G.DEBRIS | G.PLAYER | G.HAND | G.HELD | G.RAGDOLL),
  player: groups(G.PLAYER, G.STATIC | G.PROP | G.DEBRIS | G.BLOCK | G.RAGDOLL),
  hand: groups(G.HAND, G.PROP | G.DEBRIS | G.RAGDOLL),
  npc: groups(G.NPC, G.STATIC | G.PROP | G.HELD | G.BLOCK | G.RAGDOLL),
  ragdoll: groups(G.RAGDOLL, G.STATIC | G.PROP | G.HAND | G.HELD | G.RAGDOLL | G.DEBRIS | G.PLAYER | G.NPC),
  block: groups(G.BLOCK, G.STATIC | G.BLOCK | G.PROP | G.NPC | G.PLAYER),
};

/** Whoever owns a collider. Systems resolve hits through this table instead of through scene lookups. */
export interface Owner { type: 'ground' | 'structure' | 'prop' | 'npc' | 'shard' | 'block' | 'player' | 'hand' | 'ragdoll' | 'landmark' | 'chunk' | 'ice'; ref: any; part?: any }
export type Contact = Impact<Owner>;

/** SMASHING's use of the Physx-1 world: its collision groups, its static boxes, and velocities as three.js vectors. */
export class PhysicsSystem extends World<Owner> {
  declare readonly preVel: Map<number, Vector3>;
  init() { return this.start(-14, 3); }
  protected newVec() { return new Vector3(); }
  staticBox(x: number, y: number, z: number, hx: number, hy: number, hz: number, owner: Owner, rot?: { x: number; y: number; z: number; w: number }): Collider {
    const d = RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z).setCollisionGroups(GROUPS.static).setFriction(0.9); if (rot) d.setRotation(rot);
    return this.own(this.world.createCollider(d), owner);
  }
}
