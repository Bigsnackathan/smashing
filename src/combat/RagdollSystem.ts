import { Vector3 } from 'three';
import { Ragdoll as Doll, humanoid } from 'physx-1';
import type { Game } from '../core/Game';
import { clamp } from '../core/util';
import { G, GROUPS } from '../physics/PhysicsSystem';
import { PIVOT } from './HumanoidRenderer';
import { KINDS, type Npc } from './Npc';

const BODY = humanoid(PIVOT), DOWN = { x: 0, y: -1, z: 0 };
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
    for (const r of [...this.list]) {
      const P = r.npc.pose; r.write(P); const p = P.p[0]; if (!(p.y > -6) || !Number.isFinite(p.x + p.z)) { r.npc.gone = true; this.stop(r.npc); continue; }
      const low = this.g.ground.cut(p.x, p.z); let gap = low - p.y > 0.3 ? low - p.y : 0; if (p.y > -4 && p.y - low < 1.3 * r.scale) for (const q of P.p) { const d = this.g.ground.cut(q.x, q.z) - q.y; if (d > 0.4) gap = Math.max(gap, d); }
      if (gap && p.y > -4) for (const b of r.bodies) { const t = b.translation(), v = b.linvel(); b.setTranslation({ x: t.x, y: t.y + gap + 0.2, z: t.z }, true); b.setLinvel({ x: v.x * 0.5, y: Math.max(0, v.y), z: v.z * 0.5 }, true); } // slipped through the thin skin of a hill
    }
  }
}
