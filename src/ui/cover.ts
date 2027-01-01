import type { PowerType } from '../core/Settings';
import type { Avatar } from '../player/Avatar';
import { V } from '../core/util';

type Shot = NonNullable<Avatar['cover']> & { far: number; fov: number; eye: number; look: number; side: number; nod: number };
/** How each hero stands on the cover, and the lens he is seen through. Body space: x to his right, y up, -z ahead, 1.72 tall. Index 0 is the left hand. */
export const COVER: Record<PowerType, Shot> = {
  green: { hands: [V(-0.34, 1.02, -0.46), V(0.34, 1.02, -0.46)], fists: [1, 1], hunch: 0.7, twist: 0.12, wide: 0.12, bulk: 1.35, far: 0.92, fov: 66, eye: 0.98, look: 1.22, side: 0, nod: -0.12 },
  red: { hands: [V(-0.36, 1.22, -0.45), V(0.42, 1.0, -0.36)], fists: [0.95, 0.95], hunch: 0.4, twist: 0.3, wide: 0.1, bulk: 1.25, far: 0.92, fov: 66, eye: 0.98, look: 1.2, side: 0, nod: -0.12 },
  blue: { hands: [V(-0.36, 1.0, -0.4), V(0.34, 1.74, -0.26)], fists: [1, 1], hunch: 0.15, twist: -0.2, wide: 0.1, bulk: 1.25, far: 0.98, fov: 68, eye: 0.92, look: 1.25, side: 0, nod: -0.15 },
  steel: { hands: [V(-0.3, 0.98, -0.42), V(0.36, 1.24, -0.44)], fists: [1, 0.95], hunch: 0.22, twist: 0.28, wide: 0.1, far: 0.94, fov: 66, eye: 0.96, look: 1.2, side: 0.05, nod: -0.12 },
  amber: { hands: [V(-0.4, 1.04, -0.3), V(0.3, 1.5, -0.5)], fists: [0.9, 0.35], hunch: 0.35, twist: -0.3, wide: 0.16, bulk: 1.15, far: 0.98, fov: 68, eye: 0.92, look: 1.22, side: 0.06, nod: -0.14 },
  pink: { hands: [V(-0.3, 1.32, -0.42), V(0.36, 0.94, 0.12)], fists: [0.7, 0.8], hunch: 0.6, twist: 0.42, wide: 0.2, bulk: 1.1, far: 0.96, fov: 67, eye: 0.96, look: 1.18, side: -0.08, nod: -0.13 },
  bone: { hands: [V(-0.5, 1.5, -0.3), V(0.5, 1.5, -0.3)], fists: [0.15, 0.15], hunch: 0.3, twist: 0, wide: 0.22, bulk: 1.3, far: 1, fov: 70, eye: 0.7, look: 1.22, side: 0, nod: -0.16 },
  ice: { hands: [V(-0.34, 1.12, -0.36), V(0.3, 1.46, -0.5)], fists: [0.1, 0], hunch: 0.35, twist: -0.3, wide: 0.24, bulk: 1.1, far: 0.98, fov: 68, eye: 0.9, look: 1.2, side: 0.06, nod: -0.1 },
  purple: { hands: [V(-0.3, 1.32, -0.5), V(0.38, 1.05, -0.4)], fists: [0.05, 0.25], hunch: 0.25, twist: 0.3, wide: 0.06, bulk: 1.2, far: 0.95, fov: 66, eye: 0.98, look: 1.2, side: -0.05, nod: -0.12 },
};
