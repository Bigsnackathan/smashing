import type { Game } from '../core/Game';
import { clamp } from '../core/util';
import { Reflect } from '../render/Reflect';

/** Picks budgets for the device and trades effects for frame rate while playing. tier 0 = Quest, 1 = desktop. */
export class PerformanceManager {
  readonly tier: number;
  readonly shardVerts: number; readonly fractureDetail: number; readonly people: number; readonly cars: number; readonly shadowSize: number;
  particleScale: number; quality = 1;
  frameMs = 14; cpuMs = 0; private slow = 0; private fast = 0; private shadowTick = 0;
  constructor(private g: Game, forced?: string | null) {
    const quest = /Quest|OculusBrowser/i.test(navigator.userAgent) || (navigator as any).userAgentData?.platform === 'Android' || /Android|iPhone|iPad/i.test(navigator.userAgent);
    this.tier = forced === 'low' ? 0 : forced === 'high' ? 1 : quest ? 0 : 1;
    const lo = this.tier === 0;
    this.shardVerts = lo ? 400000 : 900000; this.fractureDetail = lo ? 0.75 : 1; this.people = lo ? 34 : 60; this.cars = lo ? 22 : 38;
    this.shadowSize = lo ? 1024 : 4096; this.particleScale = lo ? 0.6 : 1;
  }
  /** Whether there is time for the full light pipeline. */
  rich = true; /** And for light in the air. */ volume = true;
  apply() {
    const { renderer, sun } = this.g.render;
    sun.shadow.mapSize.set(this.shadowSize, this.shadowSize); this.g.render.reach(this.tier ? 95 : 44);
    this.g.render.reflect = new Reflect(renderer, this.g.render.scene, !this.tier);
    this.g.destruct.maxDebris = this.tier ? 185 : 84;
    renderer.xr.setFoveation(this.tier ? 0.3 : 0.8);
  }
  frame(raw: number, cpu: number) {
    this.frameMs += (raw * 1000 - this.frameMs) * 0.05; this.cpuMs += (cpu - this.cpuMs) * 0.05;
    const r = this.g.render.renderer;
    // Shadows refresh at half rate in the headset
    r.shadowMap.needsUpdate = this.tier === 1 || this.shadowTick++ % (this.quality > 0.6 ? 2 : 4) === 0;
    const target = this.g.vr.active ? 14.6 : 18;
    if (this.frameMs > target * 1.12) { this.slow += raw; this.fast = 0; } else if (this.frameMs < target) { this.fast += raw; this.slow = 0; }
    if (this.slow > 1.5) { this.slow = 0; this.set(this.quality - 0.2); }
    if (this.fast > 8) { this.fast = 0; this.set(this.quality + 0.1); }
  }
  private set(q: number) {
    q = clamp(q, 0.2, 1);
    if (q === this.quality) return;
    this.quality = q;
    this.particleScale = (this.tier ? 1 : 0.6) * q;
    this.g.destruct.maxDebris = Math.round((this.tier ? 185 : 84) * (0.45 + 0.55 * q));
    this.g.render.renderer.xr.setFoveation(this.tier ? 0.3 : clamp(1.6 - q, 0.7, 1));
  }
}
