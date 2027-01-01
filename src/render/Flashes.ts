import { Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V, clamp, damp } from '../core/util';
import { plateAt } from '../world/Atlas';
import { uFilm, uFlash } from './Film';

interface Flash { p: Vector3; r: number; g: number; b: number; reach: number; t: number; life: number; on: boolean; rank: number }
export interface LampSpot { x: number; y: number; z: number; d: number }

/** How bright the nearest lamps shine, so that one taking over from another is never seen: the last one fades to nothing first. */
export function lampShare(sorted: readonly { d: number }[], i: number, slots: number) { const edge = sorted[slots]?.d ?? 60; return clamp((edge - sorted[i].d) / Math.max(4, edge * 0.35), 0, 1); }

/**
 * Light that events throw on the world around them. Two slots belong to the nearest street lamps after dark, two to the
 * strongest blast, bolt or flame right now. The surfaces do the rest in their own shader.
 */
export class Flashes {
  private pool: Flash[] = Array.from({ length: 12 }, () => ({ p: V(), r: 0, g: 0, b: 0, reach: 0, t: 0, life: 1, on: false, rank: 0 })); private flick = 0; private dust = 0; private town = 0; private q = V();
  constructor(private g: Game) {
    const bus = g.bus.ear, F = this.flash.bind(this);
    bus.on('explosion', (e) => F(e.p, 8 + e.r * 3.2, 1, 0.5, 0.18, 7, 0.75)); bus.on('shell', (e) => F(e.p, 12, 1, 0.7, 0.35, 5, 0.14)); bus.on('rocket', (e) => F(e.p, 9, 1, 0.6, 0.25, 3, 0.3)); bus.on('enemyShot', (e) => F(e.p, 6, 0.7, 0.85, 1, 2, 0.12));
    bus.on('power', (e) => { const c = COLOR[e.kind]; if (c && !(e.kind === 'thunder' && e.p.distanceToSquared(g.player.pos) > 12100)) F(e.p, c[0], c[1], c[2], c[3], c[4], c[5]); });
    // The change lights the whole street in his own colour, one beat after the other
    bus.on('suit', (e) => { const c = HERO.steel, k = e.kind === 'ready' ? 5 : e.kind === 'lock' ? 0.9 * e.k : 2; F(e.p, e.kind === 'ready' ? 26 : e.kind === 'lock' ? 5 : 30, c[0], c[1], c[2], k, e.kind === 'ready' ? 0.9 : 0.18); }); bus.on('transformPulse', (e) => { const c = HERO[g.powers.type]; F(this.q.copy(g.player.eye).addScaledVector(g.player.gaze, 1.2), 14 + e.strength * 13, c[0], c[1], c[2], 1.6 + e.strength * 2.6, 0.55 + e.strength * 0.25); }); bus.on('clap', (e) => { if (e.k > 0.1) F(e.p, 10 + e.k * 24, 0.85, 0.95, 1, 1 + e.k * 5, 0.22 + e.k * 0.2); });
    // What has fallen stays in the air for a while
    bus.on('collapse', (e) => this.foul(0.12 + e.size * 0.011, e.p)); bus.on('blockHit', (e) => this.foul(0.05 + e.size * 0.007, e.p)); bus.on('explosion', (e) => this.foul(e.r * 0.008, e.p)); bus.on('land', (e) => { if (e.stage > 0.5 && e.speed > 30) this.foul(0.06, e.p); });
  }
  /** Dust in the air around the player, 0 to 1. */
  get air() { return this.dust; }
  private foul(k: number, p: Vector3) { const d = p.distanceTo(this.g.player.pos); this.dust = Math.min(0.85, this.dust + 1.6 * k * clamp(1.3 - d / 120, 0, 1)); }
  flash(p: Vector3, reach: number, r: number, g: number, b: number, power: number, life: number) {
    let f = this.pool[0]; for (const q of this.pool) { if (!q.on) { f = q; break; } if (q.t / q.life > f.t / f.life) f = q; }
    f.p.copy(p); f.r = r * power; f.g = g * power; f.b = b * power; f.reach = reach; f.t = 0; f.life = life; f.on = true;
  }
  private put(i: number, p: { x: number; y: number; z: number }, reach: number, r: number, g: number, b: number) { uFlash.set([p.x, p.y, p.z, reach, r, g, b, 0], i * 8); }
  update(raw: number, lamps: readonly LampSpot[], night: number) {
    const { g } = this, P = g.player.eye, L = g.powers.loud; this.flick += raw; this.dust = Math.max(0, this.dust - raw * (0.012 + this.dust * 0.02)); uFilm[1] = this.dust; this.town += ((plateAt(P.x, P.z) ? night : 0) - this.town) * damp(0.8, raw); uFilm[2] = this.town;
    for (let i = 0; i < 2; i++) { const l = lamps[i], k = l && night > 0.02 ? night * lampShare(lamps, i, 2) : 0; if (k > 0.01) this.put(i, l, 26, 1.7 * k, 1.06 * k, 0.5 * k); else uFlash[i * 8 + 3] = 0; }
    let a: Flash | null = null, b: Flash | null = null; for (const f of this.pool) { if (!f.on) continue; if ((f.t += raw) >= f.life) { f.on = false; continue; } const k = 1 - f.t / f.life; f.rank = (Math.max(f.r, f.g, f.b) * k * k * f.reach) / (6 + f.p.distanceTo(P)); if (!a || f.rank > a.rank) { b = a; a = f; } else if (!b || f.rank > b.rank) b = f; }
    const lit = (i: number, f: Flash | null) => { if (!f) { uFlash[i * 8 + 3] = 0; return; } const k = (1 - f.t / f.life) ** 2; this.put(i, f.p, f.reach, f.r * k, f.g * k, f.b * k); }; lit(2, a); lit(3, b);
    // What burns in his hands lights his arms and the ground in front of him. The flicker is shallow on purpose: no strobing in a headset
    const held = Math.max(L.flame, L.jet * 0.8, L.arc * 0.8, L.hum * 0.6, g.transform.busy ? 0.5 + 0.5 * g.transform.strain : 0), wave = 0.9 + 0.1 * Math.sin(this.flick * 17) * Math.sin(this.flick * 7.3); if (held > 0.05 && (!b || b.rank < held)) { const c = HERO[g.powers.type], k = held * wave * 1.9, h = g.player.hands; this.q.copy(h[0].world).add(h[1].world).multiplyScalar(0.5).addScaledVector(g.player.gaze, 1.6); this.put(3, this.q, 12, c[0] * k, c[1] * k, c[2] * k); }
    else if (!b) this.burning(wave);
  }
  /** The nearest burning storey glows on the street below it. */
  private burning(wave: number) {
    const P = this.g.player.pos; let best = 3600, at: Vector3 | null = null; for (const f of this.g.powers.fire.fires) { const d = f.p.distanceToSquared(P); if (d < best) { best = d; at = f.p; } } if (at) this.put(3, at, 18, 2.1 * wave, 0.95 * wave, 0.3 * wave);
  }
}
/** The light each hero gives off. */
const HERO = { green: [0.42, 1.25, 0.3], red: [1.4, 0.68, 0.24], blue: [0.45, 0.75, 1.3], purple: [0.9, 0.5, 1.4], steel: [0.4, 1.2, 1.0], amber: [1.35, 0.95, 0.3], pink: [1.4, 0.4, 0.85], bone: [1.2, 1.02, 0.7], ice: [0.45, 1.05, 1.3] };
/** Reach in metres, colour, strength, seconds. */
const COLOR: Record<string, [number, number, number, number, number, number]> = {
  iceShot: [9, 0.5, 0.86, 1, 2.4, 0.2], iceFreeze: [11, 0.5, 0.86, 1, 2.6, 0.35], iceBreak: [10, 0.6, 0.9, 1, 3, 0.2], iceSlide: [12, 0.5, 0.86, 1, 2.4, 0.4], iceBurst: [44, 0.5, 0.86, 1, 7, 1],
  sizeUp: [26, 1, 0.9, 0.65, 4, 0.8], sizeDown: [14, 1, 0.9, 0.65, 3, 0.6], sizeLess: [8, 1, 0.9, 0.65, 2.4, 0.25], sizeMore: [10, 1, 0.9, 0.65, 2.4, 0.25], sizeQuake: [36, 1, 0.9, 0.65, 5, 0.5],
  rushOn: [18, 1, 0.3, 0.62, 3.5, 0.4], rushDart: [11, 1, 0.3, 0.62, 3, 0.22], rushFreeze: [40, 1, 0.4, 0.7, 5, 0.9], rushThaw: [34, 1, 0.4, 0.7, 7, 0.4],
  lineShot: [6, 1, 0.78, 0.3, 1.6, 0.14], lineYank: [9, 1, 0.78, 0.3, 2.4, 0.2], lineKnot: [26, 1, 0.78, 0.3, 4, 1.2], lineSlam: [34, 1, 0.8, 0.35, 7, 0.4],
  fireball: [10, 1, 0.55, 0.2, 3, 0.25], fwoosh: [16, 1, 0.5, 0.18, 4, 0.5], bolt: [15, 0.5, 0.78, 1, 3.5, 0.2], thunder: [46, 0.6, 0.8, 1, 9, 0.4], takeoff: [14, 0.5, 0.78, 1, 4, 0.5], arcane: [8, 0.75, 0.4, 1, 2, 0.2], arcaneHit: [11, 0.75, 0.4, 1, 3.5, 0.35], field: [15, 0.75, 0.4, 1, 3, 0.5], well: [26, 0.7, 0.35, 1, 5, 1.6], blink: [10, 0.75, 0.4, 1, 3, 0.35], block: [6, 0.75, 0.5, 1, 2, 0.2], pulse: [9, 0.35, 1, 0.85, 2.6, 0.16], pulseHit: [13, 0.35, 1, 0.85, 4, 0.3], salvo: [12, 1, 0.75, 0.45, 3, 0.4], sonic: [18, 0.6, 1, 0.92, 3.5, 0.35], hammerLift: [24, 0.5, 0.78, 1, 6, 0.5], hammerHit: [16, 0.5, 0.78, 1, 4.5, 0.25], hammerThrow: [10, 0.5, 0.78, 1, 2.5, 0.25], hammerCatch: [9, 0.5, 0.78, 1, 2.5, 0.25], parry: [6, 1, 0.8, 0.5, 2.5, 0.15],
};
