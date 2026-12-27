import { clamp, lerp, type Mat } from '../core/util';
import type { Layer } from './Mixer';

/** What a blow is made of. Every function here is pure, so a test can check the recipe without a sound card. */
const BODY: Record<Mat, string> = { concrete: 'concrete', brick: 'concrete', asphalt: 'concrete', wood: 'wood', metal: 'metal', glass: 'glass', flesh: 'smack', dirt: 'thud' };
const SNAP: Partial<Record<Mat, string>> = { concrete: 'crack', brick: 'crack', asphalt: 'crack', wood: 'crack', metal: 'metal' };
const FALLS: Partial<Record<Mat, string>> = { concrete: 'rubble', brick: 'rubble', asphalt: 'rubble', wood: 'splinter', metal: 'rattle', glass: 'glass' };

/** Joules to 0..1. A kid's punch is near 0, a car crash about half, a giant's best blow 1. */
export const force = (joules: number) => clamp((Math.log10(Math.max(10, joules)) - 2.2) / 3.2, 0, 1);

/** Snap, body, weight, sub and what falls down afterwards. Each joins as the blow gets harder. */
export function blow(k: number, mat: Mat, own = false): Layer[] {
  const l: Layer[] = [{ n: BODY[mat], v: lerp(0.2, 0.85, k), r: lerp(1.4, 0.72, k) }], snap = SNAP[mat], falls = FALLS[mat];
  if (snap && k > 0.25) l.push({ n: snap, v: lerp(0.15, 0.8, k), r: lerp(1.35, 0.95, k) });
  if (k > 0.5) l.push({ n: 'slug', v: (k - 0.4) * 1.2, r: lerp(1.25, 0.85, k) });
  if (k > 0.68) l.push({ n: 'boom', v: (k - 0.5) * 1.3, r: lerp(1.3, 0.95, k) });
  if (own && k > 0.75) l.push({ n: 'sub', v: (k - 0.5) * 1.2 });
  if (falls && k > 0.42) l.push({ n: falls, v: (k - 0.25) * 0.95, r: lerp(1.25, 0.85, k), at: 0.1 + k * 0.1 });
  return l;
}
/** A fist into a body. dv is the speed the hit gives, in metres per second. */
export function hitBody(dv: number, ko: boolean, heavy: boolean): Layer[] {
  const k = clamp(dv / 22, 0, 1), l: Layer[] = [{ n: 'smack', v: 0.4 + k * 0.4, r: lerp(1.2, 0.8, k) * (heavy ? 0.85 : 1) }, { n: 'thud', v: 0.3 + k * 0.35, r: 1.15 - k * 0.3 }];
  if (k > 0.35 || ko) l.push({ n: 'slug', v: 0.2 + k * 0.45 + (ko ? 0.15 : 0), r: 1.1 - k * 0.2 });
  if (ko && k > 0.3) l.push({ n: 'boom', v: 0.3 + k * 0.4, r: 1.3, at: 0.02 }); return l;
}
/** size is the longest side of what falls, in metres. */
export function collapse(size: number): Layer[] {
  const k = clamp(size / 55, 0.1, 1), l: Layer[] = [{ n: 'collapse', v: 1.35, r: lerp(1.3, 0.8, k) }, { n: 'crack', v: 0.9, r: 0.7 }, { n: 'boom', v: 1.1, r: lerp(1.2, 0.75, k), at: 0.03 }, { n: 'sub', v: 0.8, r: 0.8, at: 0.05 }, { n: 'glass', v: 0.4, r: 0.8, at: 0.35 }];
  if (k > 0.3) l.push({ n: 'collapse', v: 0.8, r: lerp(1, 0.66, k), at: 0.9 }, { n: 'rubble', v: 0.7, r: 0.8, at: 2.6 }); return l;
}
export function blast(r: number): Layer[] { const k = clamp(r / 11, 0.1, 1); return [{ n: 'explosion', v: 1.1, r: lerp(1.3, 0.8, k) }, { n: 'crack', v: 0.6 + k * 0.3, r: 0.8 }, { n: 'boom', v: 0.5 + k * 0.5, r: 1.1 - k * 0.2 }, { n: 'sub', v: 0.4 + k * 0.4 }, { n: 'rubble', v: 0.35 + k * 0.4, at: 0.45, r: 1.1 }]; }
/** Feet, then the ground answering. k is 0 for a hop and 1 for a fall from the clouds. */
export function landing(k: number, hard: boolean): Layer[] {
  const l: Layer[] = [{ n: 'stomp', v: 0.6 + k * 0.4, r: 1.1 - k * 0.3 }, { n: 'thud', v: 0.4 + k * 0.4, r: 0.9 }];
  if (k > 0.15) l.push({ n: hard ? 'crack' : 'thud', v: 0.4 + k * 0.6, r: 1 - k * 0.25 }, { n: 'slug', v: 0.4 + k * 0.6, r: 1 - k * 0.2 });
  if (k > 0.3) l.push({ n: hard ? 'concrete' : 'thud', v: 0.4 + k * 0.6, r: 0.75 }, { n: 'boom', v: 0.3 + k * 0.8, r: 1.15 - k * 0.3 }, { n: 'sub', v: 0.3 + k * 0.6 });
  if (hard && k > 0.25) l.push({ n: 'rubble', v: 0.3 + k * 0.6, r: 1.1 - k * 0.2, at: 0.14 }); return l;
}
/** The clap: palms at once, a breath of nothing, then the front. Only the hardest leaves the gap. */
export const GAP = 0.07;
export function clap(k: number): Layer[] {
  const l: Layer[] = [{ n: 'palm', v: 0.8, r: 1.1 - k * 0.45 }]; if (k <= 0) return l;
  const L = clamp((k - 0.45) / 0.4, 0, 1), M = clamp(1 - Math.abs(k - 0.5) / 0.4, 0, 1), S = clamp(1.2 - k * 1.6, 0, 1), at = k > 0.75 ? GAP : 0;
  if (S > 0) l.push({ n: 'clapS', v: S, at }); if (M > 0) l.push({ n: 'clapM', v: M, r: 1.05 - k * 0.1, at }); if (L > 0) l.push({ n: 'clapL', v: 1.15 * L, r: 1.12 - k * 0.2, at }, { n: 'slug', v: L, r: 0.8, at }, { n: 'sub', v: L, at }, { n: 'rubble', v: 0.5 * L, at: 0.6 }); return l;
}
