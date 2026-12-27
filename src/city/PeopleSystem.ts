import type { Game } from '../core/Game';
import { V } from '../core/util';
import type { Npc } from '../combat/Npc';
import { HALF, PITCH, ROAD, roadAt } from './CityGenerator';
import { cityAt } from '../world/Atlas';

/** A block of the endless lattice as one number, and back. */
const pack = (i: number, j: number) => (i + 500) * 1000 + j + 500, unpack = (n: number) => [Math.floor(n / 1000) - 500, (n % 1000) - 500];

/** Pedestrians stroll around their block, cross at corners, look up at giants and run from trouble. */
export class PeopleSystem {
  private t = 0;
  constructor(private g: Game) {}
  private corner(i: number, j: number, k: number) { const a = ROAD / 2 + 2, b = PITCH - ROAD / 2 - 2; return V(roadAt(i) + (k === 1 || k === 2 ? b : a), 0, roadAt(j) + (k > 1 ? b : a)); }
  update(dt: number) {
    this.t -= dt; if (this.t > 0) return; this.t = 0.2;
    const P = this.g.player.pos, all = this.g.combat.npcs.filter((n) => !n.hostile);
    for (const n of all) if (n.pos.distanceTo(P) > 105 && !n.ragdoll) n.gone = true;
    for (let k = 0; k < 3 && all.length + k < this.g.perf.people; k++) {
      const i = Math.floor((P.x + HALF) / PITCH) + Math.floor(Math.random() * 5) - 2, j = Math.floor((P.z + HALF) / PITCH) + Math.floor(Math.random() * 5) - 2;
      if (!cityAt(i, j)) continue;
      const c = Math.floor(Math.random() * 4), a = this.corner(i, j, c), b = this.corner(i, j, (c + 1) % 4), at = a.lerp(b, Math.random()), d = at.distanceTo(P);
      if (d < 14 || d > 95) continue;
      const n = this.g.combat.spawn('civilian', at.x, at.z); n.side = Math.random() < 0.5 ? 1 : 3; n.squad = pack(i, j); n.target.copy(this.corner(i, j, (c + (n.side === 1 ? 1 : 0)) % 4)); n.go('walk'); n.phase = Math.random() * 6;
    }
  }
  think(n: Npc, dt: number, d: number) {
    n.t += dt; n.think -= dt; n.fear -= dt; const P = this.g.player.pos;
    if (n.state === 'flee') {
      const away = n.pos.clone().sub(n.target).setY(0); if (away.lengthSq() < 0.1) away.set(Math.random() - 0.5, 0, Math.random() - 0.5); away.normalize();
      if (n.think < 0 && d < 45) { n.think = 0.4; const f = V(-Math.sin(n.yaw), 0, -Math.cos(n.yaw)), h = this.g.phys.ray(n.pos.clone().setY(1), f, 2.4, 1); n.avoid = h ? (Math.random() < 0.5 ? 1 : -1) : 0; }
      this.g.ai.move(n, away, 5.4, Math.atan2(-n.vel.x, -n.vel.z), dt);
      if (n.fear <= 0) { n.go('walk'); n.avoid = 0; const i = Math.floor((n.pos.x + HALF) / PITCH), j = Math.floor((n.pos.z + HALF) / PITCH); if (!cityAt(i, j)) { n.gone = d > 30; return; } n.squad = pack(i, j); let best = 0; for (let k = 1; k < 4; k++) if (this.corner(i, j, k).distanceTo(n.pos) < this.corner(i, j, best).distanceTo(n.pos)) best = k; n.target.copy(this.corner(i, j, best)); }
      return;
    }
    if (n.state !== 'walk' && n.state !== 'idle') { if (n.state === 'stagger' && n.t < 0.5) return; n.go('walk'); }
    // A huge or sprinting figure close by is a reason to leave
    const v = this.g.player.vel.length();
    if (d < 11 && (this.g.scaling.power > 1.6 || v > 14) && n.think < 0) { n.think = 1; if (Math.random() < 0.6) { n.go('flee'); n.fear = 3 + Math.random() * 3; n.target.copy(P); this.g.bus.emit('scream', { p: n.pos.clone() }); return; } }
    const to = n.target.clone().sub(n.pos).setY(0);
    if (n.state === 'idle') { const f = Math.atan2(-(P.x - n.pos.x), -(P.z - n.pos.z)); this.g.ai.move(n, V(), 0, d < 25 ? f : n.yaw, dt); if (n.t > 3) n.go('walk'); return; }
    if (to.length() < 0.8) {
      if (Math.random() < 0.25) n.go('idle');
      const [i, j] = unpack(n.squad); let k = 0; for (let q = 1; q < 4; q++) if (this.corner(i, j, q).distanceTo(n.pos) < this.corner(i, j, k).distanceTo(n.pos)) k = q;
      if (Math.random() < 0.3) { const di = k === 1 || k === 2 ? 1 : -1, ni = i + di; if (cityAt(ni, j)) { n.squad = pack(ni, j); n.target.copy(this.corner(ni, j, k === 1 ? 0 : k === 0 ? 1 : k === 2 ? 3 : 2)); return; } }
      n.target.copy(this.corner(i, j, (k + n.side) % 4)); return;
    }
    if (n.think < 0) { n.think = 0.5; n.avoid = 0; if (d < 30) { const f = to.clone().normalize(), h = this.g.phys.ray(n.pos.clone().setY(0.6), f, 1.6, 3, n.body ?? undefined); if (h) n.avoid = n.id % 2 ? 1 : -1; } }
    this.g.ai.move(n, to.normalize(), 1.25 + (n.id % 5) * 0.12, Math.atan2(-n.vel.x, -n.vel.z), dt);
  }
}
