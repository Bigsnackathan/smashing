import { Vector3 } from 'three';
import { Ragdoll as Doll, humanoid } from 'physx-1';
import type { Game } from '../core/Game';
import { clamp } from '../core/util';
import { G, GROUPS } from '../physics/PhysicsSystem';
import { PIVOT } from './HumanoidRenderer';
import { KINDS, type Npc } from './Npc';

const BODY = humanoid(PIVOT);
/** A person handed over to physics. How the body behaves is Physx-1's job; this ties it to one character. */
export class Ragdoll extends Doll {
  /** Seconds before another knock counts, so sliding along a wall is one hit and not twenty. */
  numb = 0;
  constructor(g: Game, readonly npc: Npc) {
    super(g.phys, BODY, npc.pose, { scale: npc.scale, groups: GROUPS.ragdoll, floor: G.STATIC, grab: G.PROP, velocity: npc.vel, solverIterations: g.perf.tier ? 6 : 4, owner: (part) => ({ type: 'ragdoll', ref: npc, part }) });
  }
}

export class RagdollSystem {
  readonly list: Ragdoll[] = [];
  max = 7;
  constructor(private g: Game) {}

  /** Knocks someone off their stride. A light blow leaves them fighting for balance, a heavy one takes them off their feet. */
  start(n: Npc, vel: Vector3, at?: Vector3): Ragdoll {
    if (n.ragdoll) { n.ragdoll.hit(vel, at); return n.ragdoll; }
    if (this.list.length >= this.max) { // retire the calmest one
      const c = this.list.filter((r) => this.g.interact.held(0)?.ref !== r.npc && this.g.interact.held(1)?.ref !== r.npc).sort((a, b) => b.rest - a.rest || b.age - a.age)[0];
      if (c) { if (c.npc.state === 'ragdoll' && c.npc.hp > 0) this.g.combat.beginGetup(c.npc); this.stop(c.npc); }
    }
    const r = new Ragdoll(this.g, n); n.ragdoll = r; this.list.push(r);
    if (n.body) { this.g.phys.removeBody(n.body); n.body = null; }
    if (vel.length() < 5.5 && vel.y < 3 && n.hp > 0) r.catchBalance();
    r.hit(vel, at); return r;
  }
  stop(n: Npc) { const r = n.ragdoll; if (!r) return; r.dispose(); n.ragdoll = null; this.list.splice(this.list.indexOf(r), 1); this.g.interact.forget(n); }
  /** Muscles and reflexes, once per physics step. */
  step(dt: number) {
    for (const r of this.list) {
      const n = r.npc, i = this.g.interact.held(0)?.ref === n ? 0 : this.g.interact.held(1)?.ref === n ? 1 : -1;
      r.heldAt = i < 0 ? null : this.g.player.hands[i].world; r.numb -= dt;
      r.will = n.state === 'ko' || (n.hostile && n.hp <= 0) ? 0 : clamp(0.55 + (0.45 * n.hp) / KINDS[n.kind].hp, 0.5, 1); r.update(dt);
    }
  }
  /** Reads the simulated pose back for drawing. */
  update() {
    for (const r of [...this.list]) { const P = r.npc.pose; r.write(P); if (P.p[0].y < -6 || !Number.isFinite(P.p[0].x)) { r.npc.gone = true; this.stop(r.npc); } }
  }
}
