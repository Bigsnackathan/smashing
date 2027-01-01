import { Quaternion, Vector3 } from 'three';
import { Ragdoll as Doll, humanoid } from 'physx-1';
import type { Collider } from '@dimforge/rapier3d-simd-compat';
import type { Game } from '../core/Game';
import { clamp } from '../core/util';
import { G, GROUPS } from '../physics/PhysicsSystem';
import { PIVOT } from './HumanoidRenderer';
import { KINDS, type Npc } from './Npc';

const BODY = humanoid(PIVOT), DOWN = { x: 0, y: -1, z: 0 }, UP = new Vector3(0, 1, 0), turned = new Quaternion();
/** How every bone was turning when the blow came, from the last two frames of the animation: a runner's legs run on into the fall. */
function turning(n: Npc) {
  return n.pose.q.map((q, i) => { turned.copy(n.was[i]).invert().premultiply(q); const s = turned.w < 0 ? -1 : 1, l = Math.hypot(turned.x, turned.y, turned.z); if (!n.wasDt || l < 1e-5) return { x: 0, y: 0, z: 0 }; const k = (s * Math.min(10, (2 * Math.atan2(l, Math.abs(turned.w))) / n.wasDt)) / l; return { x: turned.x * k, y: turned.y * k, z: turned.z * k }; });
}
/** A person handed over to physics. How the body behaves is Physx-1's job; this ties it to one character. */
export class Ragdoll extends Doll {
  /** Seconds before another knock counts, so sliding along a wall is one hit and not twenty. */
  numb = 0;
  /** How far below its place it is drawn, in metres: a body that had to be lifted out of the ground comes up, and is not suddenly there. */
  under = 0; /** Height of the hips a frame ago. */ was = Infinity;
  /** Seconds it has lain under something too heavy to push off. */
  stuck = 0;
  /** Its own piece of solid ground, far out where the streets have none. */
  plate: Collider | null = null;
  constructor(g: Game, readonly npc: Npc) {
    super(g.phys, BODY, npc.pose, { scale: npc.scale, groups: GROUPS.ragdoll, floor: G.STATIC, grab: G.PROP, velocity: npc.vel, turning: turning(npc), owner: (part) => ({ type: 'ragdoll', ref: npc, part }) });
  }
}

export class RagdollSystem {
  readonly list: Ragdoll[] = [];
  /** As many as this may be limp at once; only those who lie still make room for others. Up to half as many again may be in the air. */
  max = 7; private fresh = 0;
  constructor(private g: Game) {}
  private held(n: Npc) { return this.g.interact.held(0)?.ref === n || this.g.interact.held(1)?.ref === n; }
  /** Whether someone else can go limp right now. If not he has to keep his feet for a moment: nobody is taken out of a fall to make room. */
  room(n: Npc) { return !!n.ragdoll || n.spared || n.high || n.kind === 'rival' || (this.fresh < 4 && (this.list.length < this.max * 1.5 || !!this.calm())); }
  /** Whoever has lain still the longest. */
  private calm() { let best: Ragdoll | null = null; for (const r of this.list) if (r.rest > 0.4 && !r.rising && !r.pinned && !this.held(r.npc) && (!best || r.rest > best.rest)) best = r; return best; }

  /** Knocks someone off their stride. A light blow leaves them fighting for balance, a heavy one takes them off their feet. */
  start(n: Npc, vel: Vector3, at?: Vector3): Ragdoll {
    if (n.ragdoll) { n.ragdoll.hit(vel, at); return n.ragdoll; }
    if (this.list.length >= this.max) { const c = this.calm(); if (c) { if (c.npc.state === 'ragdoll' && (c.npc.hp > 0 || !c.npc.hostile)) this.g.combat.beginGetup(c.npc); this.stop(c.npc); } } // the beaten stay exactly as they lie
    this.fresh++;
    const r = new Ragdoll(this.g, n); n.ragdoll = r; this.list.push(r);
    if (n.body) { this.g.phys.removeBody(n.body); n.body = null; }
    if (vel.length() < 5.5 && vel.y < 3 && n.hp > 0) r.catchBalance();
    r.hit(vel, at); return r;
  }
  stop(n: Npc) { const r = n.ragdoll; if (!r) return; if (r.plate) this.g.phys.removeCollider(r.plate); r.dispose(); n.ragdoll = null; this.list.splice(this.list.indexOf(r), 1); this.g.interact.forget(n); }
  /** Muscles and reflexes, once per physics step. */
  step(dt: number) {
    for (const r of this.list) {
      const n = r.npc; r.stuck = r.trapped ? r.stuck + dt : 0; const i = this.g.interact.held(0)?.ref === n ? 0 : this.g.interact.held(1)?.ref === n ? 1 : -1;
      r.heldAt = i < 0 ? null : this.g.player.hands[i].world; r.numb -= dt;
      r.will = n.state === 'ko' || (n.hostile && n.hp <= 0) ? 0 : clamp(0.55 + (0.45 * n.hp) / KINDS[n.kind].hp, 0.5, 1); r.update(dt); this.footed(r);
    }
  }
  /**
   * Streets and hills are only solid near the player. Whoever is thrown further than that would sink through them and be lifted out again,
   * over and over, and never lie still; so he brings a piece of ground along, laid at the height and the slope that is drawn there.
   */
  private footed(r: Ragdoll) {
    const P = this.g.player.pos, b = r.bodies[0].translation(); if (Math.hypot(b.x - P.x, b.z - P.z) < 120) { if (r.plate) { this.g.phys.removeCollider(r.plate); r.plate = null; } return; } // the streets themselves are solid here
    const p = b, v = r.vel, lead = 0.15, G0 = this.g.ground, low = G0.cut(p.x, p.z), o = r.plate?.translation(); if (!(p.y > -6) || p.y - low > 4 - Math.min(0, v.y) * lead) return;
    if (o ? Math.hypot(p.x - o.x, p.z - o.z) < 4 : r.floorY > low - 2) return;
    const x = p.x + v.x * lead, z = p.z + v.z * lead, y = G0.cut(x, z), d = 2, up = new Vector3(G0.cut(x - d, z) - G0.cut(x + d, z), 2 * d, G0.cut(x, z - d) - G0.cut(x, z + d)).normalize(), q = new Quaternion().setFromUnitVectors(UP, up), at = { x: x - up.x, y: y - up.y, z: z - up.z };
    if (r.plate) { r.plate.setTranslation(at); r.plate.setRotation(q); } else r.plate = this.g.phys.staticBox(at.x, at.y, at.z, 9, 1, 9, { type: 'ground', ref: null }, q);
  }
  /**
   * Height of the floor under someone on their feet. Whoever got up on a roof or a bridge stays there until he walks off
   * the edge, and then he falls.
   */
  footing(n: Npc, dt: number) {
    const low = this.g.ground.heightAt(n.pos.x, n.pos.z); if (!n.high) return low;
    const y = n.pos.y, h = this.g.phys.ray({ x: n.pos.x, y: y + 0.9, z: n.pos.z }, DOWN, 1.5, G.STATIC), top = h ? Math.max(low, y + 0.9 - h.t) : low;
    if (h && y - top < 0.5) { n.vy = 0; n.high = top > low + 0.3; return top; }
    n.vy -= this.g.phys.gravity * dt; const to = y + n.vy * dt; if (to > low) return to; const v = -n.vy; n.vy = 0; n.high = false; if (v > 6) { n.pos.y = low; this.g.combat.knock(n, n.vel.clone().setY(-1)); } return low;
  }
  /** What a body lies on: a roof counts, not just the street under it. */
  under(n: Npc, x: number, y: number, z: number) { const low = this.g.ground.heightAt(x, z), h = this.g.phys.ray({ x, y: y + 0.2, z }, DOWN, 2.2, G.STATIC), top = h ? y + 0.2 - h.t : low; n.vy = 0; n.high = top > low + 0.4; return n.high ? top : low; }
  /** Reads the simulated pose back for drawing. */
  update() {
    this.fresh = 0; const dt = this.g.real;
    for (const r of [...this.list]) {
      const P = r.npc.pose; r.write(P); const p = P.p[0]; if (!(p.y > -6) || !Number.isFinite(p.x + p.z)) { r.npc.gone = true; this.stop(r.npc); continue; }
      const low = this.g.ground.cut(p.x, p.z); let gap = low - p.y > 0.3 ? low - p.y : 0; if (p.y > -4 && p.y - low < 1.3 * r.scale) for (const q of P.p) { const d = this.g.ground.cut(q.x, q.z) - q.y; if (d > 0.4) gap = Math.max(gap, d); }
      if (gap && p.y > -4) for (const b of r.bodies) { const t = b.translation(), v = b.linvel(); b.setTranslation({ x: t.x, y: t.y + gap + 0.1, z: t.z }, true); b.setLinvel({ x: v.x * 0.5, y: Math.max(0, v.y), z: v.z * 0.5 }, true); } // slipped through the thin skin of a hill
      const rose = p.y - r.was; r.was = p.y; if (rose > 0.25 + Math.max(0, r.bodies[0].linvel().y) * dt * 2) r.under = Math.min(1.5, r.under + rose); // lifted, by this or by a heap that came down on him
      if (r.under > 0) { r.under = r.under < 0.01 ? 0 : r.under * Math.exp(-9 * dt); for (const q of P.p) q.y -= r.under; }
    }
  }
}
