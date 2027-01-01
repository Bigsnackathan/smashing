import type { Game } from '../core/Game';
import { clamp } from '../core/util';
import { Reflect } from '../render/Reflect';
import { Pace } from './Pace';

/** What a chip that draws too slowly gives up: how often things are drawn again that hardly change from one frame to the next. Never how sharp the
 *  picture is, and never the film look. [shadows every so many frames, frames the lit air rests, reflections every so many turns] */
const DRAW: [number, number, number][] = [[2, 0, 1], [2, 1, 2], [3, 1, 3], [4, 3, 4]];
/** What a processor that thinks too long gives up, the unseen first: [time for building the far world, loose bodies and specks of dust] */
const THINK: [number, number][] = [[1, 1], [0.5, 1], [0.35, 0.75], [0.25, 0.5], [0.2, 0.25]];

/** Picks budgets for the device and keeps the frame rate while playing. tier 0 = Quest, 1 = desktop. */
export class PerformanceManager {
  readonly tier: number;
  readonly shardVerts: number; readonly fractureDetail: number; readonly people: number; readonly cars: number; readonly shadowSize: number;
  particleScale: number; quality = 1;
  /** Share of the display's sharpness the world is drawn with. It is chosen once and never changes while playing. ?sharp= tries another. */
  readonly sharp: number;
  /** Size of the headset's own picture. Panels and words go straight onto it, so it is never smaller than they need. */
  readonly frameScale: number;
  frameMs = 14; cpuMs = 0; private shadowTick = 0; private pace = new Pace();
  /** Share of the usual time for putting the far world together. */ stream = 1;
  constructor(private g: Game, forced?: string | null) {
    const quest = /Quest|OculusBrowser/i.test(navigator.userAgent) || (navigator as any).userAgentData?.platform === 'Android' || /Android|iPhone|iPad/i.test(navigator.userAgent);
    this.tier = forced === 'low' ? 0 : forced === 'high' ? 1 : quest ? 0 : 1;
    const lo = this.tier === 0, ask = Number(new URLSearchParams(location.search).get('sharp'));
    this.sharp = ask > 0 ? clamp(ask, 0.3, 1.5) : lo ? 0.8 : 1; this.frameScale = Math.max(lo ? 0.9 : 1, this.sharp);
    this.shardVerts = lo ? 400000 : 900000; this.fractureDetail = lo ? 0.75 : 1; this.people = lo ? 34 : 60; this.cars = lo ? 22 : 38;
    this.shadowSize = lo ? 1024 : 4096; this.particleScale = lo ? 0.6 : 1;
  }
  /** The full light pipeline and the light in the air are always on. */
  readonly rich = true; readonly volume = true;
  /** Steps of drawing work given up. */ step = 0; /** Keeps everything as it is, for tests. */ hold = false;
  /** Sets how much drawing work is given up. */
  look(n: number) { this.step = clamp(n, 0, DRAW.length - 1); const [, air, mirror] = DRAW[this.step], { render } = this.g; render.air.rest = air; render.reflect.every = mirror; }
  apply() {
    const { renderer, sun, pipeline } = this.g.render, size = () => { pipeline.scale = this.sharp / (this.g.vr.active ? this.frameScale : 1); };
    sun.shadow.mapSize.set(this.shadowSize, this.shadowSize); this.g.render.reach(this.tier ? 95 : 44);
    this.g.render.reflect = new Reflect(renderer, this.g.render.scene, !this.tier);
    renderer.xr.setFoveation(this.tier ? 0.3 : 0.8); size(); renderer.xr.addEventListener('sessionstart', size); renderer.xr.addEventListener('sessionend', size); this.look(0); this.think(0);
  }
  frame(raw: number, cpu: number) {
    this.frameMs += (raw * 1000 - this.frameMs) * 0.05; this.cpuMs += (cpu - this.cpuMs) * 0.05;
    // Shadows refresh at half rate in the headset
    this.g.render.renderer.shadowMap.needsUpdate = (this.tier === 1 && !this.step) || this.shadowTick++ % DRAW[this.step][0] === 0;
    if (this.hold || !this.pace.feed(raw, cpu, this.g.vr.active ? 14.6 : 18)) return;
    this.look(this.pace.gpu.step); this.think(this.pace.cpu.step);
  }
  private think(n: number) {
    const [far, q] = THINK[n]; this.stream = far; this.quality = q; this.particleScale = (this.tier ? 1 : 0.6) * (0.4 + 0.6 * q);
    this.g.destruct.maxDebris = Math.round((this.tier ? 185 : 84) * (0.45 + 0.55 * q));
  }
}
