import { Vector3 } from 'three';
import type { Game } from '../core/Game';
import { clamp, damp } from '../core/util';
import { G } from '../physics/PhysicsSystem';
import { SEA, alpineAt, cityAt, desertAt, forest, lineAt, plateAt, siteAt, surface } from '../world/Atlas';
import { gradeFor } from './Grade';

/** Watches where the player is and what has just happened, and asks the pipeline for the look that belongs to it. */
export class Director {
  private place = 'bay'; private now: number[] = []; private tick = 0; private roof = 0; private inside = 0; private hit = 0; private charge = 0; private up = new Vector3(0, 1, 0);
  constructor(private g: Game) {
    const { bus } = g, near = (p: Vector3, r: number) => clamp(1 - p.distanceTo(g.player.pos) / r, 0, 1), kick = (k: number) => (this.hit = Math.min(1, Math.max(this.hit, k)));
    bus.on('transformPulse', (e) => kick(0.45 + e.strength * 0.4)); bus.on('shock', (e) => { if (e.kind !== 'land' || e.power > 3) kick(clamp(e.power * 0.11, 0, 0.8) * near(e.p, 90)); }); bus.on('explosion', (e) => kick(clamp(e.r * 0.05, 0, 0.7) * near(e.p, 80)));
    bus.on('power', (e) => { if (e.kind === 'thunder' || e.kind === 'well') kick(0.6 * near(e.p, 120)); }); bus.on('collapse', (e) => kick(clamp(e.size * 0.006, 0, 0.35) * near(e.p, 120)));
  }
  private where(p: Vector3) {
    const c = cityAt(Math.floor(lineAt(p.x)), Math.floor(lineAt(p.z))); if (c) return c.kind; const s = siteAt(p.x, p.z, 20); if (s && (s.kind === 'refinery' || s.kind === 'depot' || s.kind === 'station')) return 'industry';
    const h = surface(p.x, p.z); if (alpineAt(p.x, p.z) > 0.5) return 'alpine'; if (desertAt(p.x, p.z) > 0.5) return 'desert'; if (h < SEA + 9) return 'coast'; return forest(p.x, p.z, h) > 0.4 ? 'forest' : 'open';
  }
  /** Which level surface around here is worth a true mirror: a polished floor, wet streets, or the sea. */
  private level(e: Vector3) {
    const plate = plateAt(e.x, e.z); if (plate && this.roof && e.y < 5) return 0.02; if (plate && this.g.render.sky.wet > 0.15 && e.y < 80) return 0; if (e.y > 160) return null;
    for (let i = 0; i < 12; i++) { const r = i < 6 ? 60 : 170, a = i * 1.047; if (surface(e.x + Math.cos(a) * r, e.z + Math.sin(a) * r) < SEA) return SEA; } return null;
  }
  /** How strongly the moment lights up the view, 0 to 1. */
  get surge() { return this.hit; }
  update(raw: number) {
    const { g } = this, { render: R } = g, p = g.player; if (this.tick++ % 20 === 0) { this.place = this.where(p.pos); this.roof = g.phys.ray(p.eye, this.up, 9, G.STATIC) ? 1 : 0; R.reflect.level = this.level(p.eye); }
    this.inside += (this.roof - this.inside) * damp(1.6, raw); this.hit = Math.max(0, this.hit - raw * (0.5 + this.hit * 1.3)); this.charge += ((g.transform.busy ? 1 : 0) - this.charge) * damp(3, raw);
    const want = gradeFor(R.sky.name, this.place), room = gradeFor(R.sky.name, 'inside'), k = damp(0.7, raw); for (let i = 0; i < want.length; i++) want[i] += (room[i] - want[i]) * this.inside * (1 - R.sky.night * 0.6);
    if (!this.now.length) this.now = want.slice(); for (let i = 0; i < want.length; i++) this.now[i] += (want[i] - this.now[i]) * k;
    const q = this.now.slice(); q[0] += this.hit * 0.12 - this.charge * 0.18; q[3] += this.charge * 0.1; q[4] += this.hit * 0.1; R.table.set(q, g.perf.tier ? 8 : 3); R.pipeline.surge = Math.max(this.hit, this.charge * 0.7);
  }
}
