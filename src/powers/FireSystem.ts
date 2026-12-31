import type { Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V } from '../core/util';
import { G } from '../physics/PhysicsSystem';
import type { Prop } from '../city/PropSystem';
import type { Structure } from '../destruction/Structure';

interface Fire { p: Vector3; n: Vector3; r: number; t: number; bite: number; s: Structure | null; prop: Prop | null; gen: number }
/** Fires that last. They climb walls, eat what holds a building up, catch cars and trees, and burn out. */
export class FireSystem {
  readonly fires: Fire[] = []; readonly max: number;
  constructor(private g: Game) { this.max = g.perf.tier ? 30 : 16; }
  light(p: Vector3, n: { x: number; y: number; z: number }, r: number, s: Structure | null = null, prop: Prop | null = null, gen = 0) {
    if (this.fires.some((f) => (prop ? f.prop === prop : f.p.distanceTo(p) < r * 0.9))) return; if (this.fires.length >= this.max) this.fires.shift();
    this.fires.push({ p: p.clone(), n: V(n.x, n.y, n.z), r, t: s ? 13 : prop ? 8 : 6, bite: 1 + Math.random(), s, prop, gen });
  }
  ignite(q: Prop) { if (q.gone || q.type.mat === 'concrete' || q.hp > 1e8 && q.type.vehicle) return; if (q.type.vehicle || q.explosive) { if (!q.burning) { this.g.props.loosen(q); q.burning = 1.8 + Math.random() * 1.6; } } else if (q.type.mat === 'wood') this.light(q.pos, V(0, 1, 0), Math.min(2.2, 0.6 + q.type.half[1] * 0.4), null, q); }
  /** Heat at a point: whatever is close enough starts to burn. */
  heat(p: Vector3, r: number, dmg: number) {
    const { g } = this; for (const q of g.props.near(p, r)) if (Math.abs(q.pos.y - p.y) < r + q.type.half[1]) this.ignite(q);
    for (const n of g.combat.npcs) if (n.pose.p[1].distanceTo(p) < r + 0.5) this.burn(n, dmg);
  }
  burn(n: any, secs: number) { if (n.state === 'ko') return; if (!n.hostile) { this.g.combat.alarm(n.pos, 6); return; } if (n.burn <= 0) this.g.bus.emit('scream', { p: n.pos.clone() }); n.burn = Math.max(n.burn, secs); n.aware = 1; }
  update(dt: number) {
    const { g } = this, eye = g.player.eye, few = g.perf.tier ? 1 : 0.55;
    for (let i = this.fires.length - 1; i >= 0; i--) {
      const f = this.fires[i]; f.t -= dt; if (f.prop) { if (f.prop.gone) f.t = 0; else { f.p.copy(f.prop.pos); f.p.y += f.prop.type.half[1] * (Math.random() - 0.2); } } if (f.s && f.p.y > f.s.spec.y + f.s.top * f.s.spec.fh + 1) f.t = 0;
      if (f.t <= 0) { if (f.prop && !f.prop.gone) { if (f.prop.type.mat === 'wood') { f.prop.color.multiplyScalar(0.12); g.props.repaint(f.prop); if (!f.prop.anchored || f.prop.type.mass < 100) g.props.remove(f.prop); } } this.fires.splice(i, 1); continue; }
      const d = f.p.distanceTo(eye); if (d < 260) { if (Math.random() < dt * 26 * few * (d < 90 ? 1 : 0.4)) g.glow.flame(f.p.clone().add(V((Math.random() - 0.5) * f.r, (Math.random() - 0.3) * f.r, (Math.random() - 0.5) * f.r)).addScaledVector(f.n, 0.3), 0.6 + f.r * 0.55); if (Math.random() < dt * 2.2 * few) g.fx.dust(f.p.clone().addScaledVector(f.n, 0.6).setY(f.p.y + f.r), 1, f.r * 0.9, V(0, 1.5, 0), 'asphalt', 0x26221f, 0.55); }
      if ((f.bite -= dt) > 0) continue; f.bite = 1.3 + Math.random() * 0.9; this.heat(f.p, f.r + 0.6, 1.5);
      if (f.s) { g.destruct.scorch(f.s, f.p, f.r + 3.2); const w = f.s.spec.material === 'wood' ? 1.8 : 1; const had = g.destruct.tonnes; g.destruct.damage(f.s, f.p.clone(), f.n.clone().multiplyScalar(0.25), 0.62 + 0.3 * w + Math.random() * 0.25, true);
        
        // A fire that burned out the wall around it has to find the edge of the hole, or it goes on eating air
        for (let k = g.destruct.tonnes > had ? (Math.random() < 0.75 * w ? 1 : 0) : 5; k > 0 && f.gen < 5; k--) { const side = V(-f.n.z, 0, f.n.x), o = f.p.clone().addScaledVector(side, (Math.random() - 0.5) * 6).add(V(0, 1 + Math.random() * 3.4, 0)).addScaledVector(f.n, 1.5), h = g.phys.ray(o, f.n.clone().negate(), 4, G.STATIC); if (h?.owner?.type === 'structure') { this.light(o.addScaledVector(f.n, -h.t), f.n, f.r, h.owner.ref, null, f.gen + 1); break; } } }
      else if (!f.prop) f.r *= 0.92;
    }
  }
}
