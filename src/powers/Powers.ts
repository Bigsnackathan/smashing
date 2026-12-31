import type { PowerType } from '../core/Settings';

export interface PowerDef { id: PowerType; name: string; line: string; skin: number[]; glow: number; hot: number; punch: number; run: number; walk: number; lift: number; armor: number; how: [string, string][] }
/** Everything that sets the five heroes apart before a single ability is used. skin holds the three shades on offer. */
export const POWERS: Record<PowerType, PowerDef> = {
  green: { id: 'green', name: 'Strength', line: 'Leap across the bay, throw trucks, clap down a city block', skin: [0x5f9e3a, 0x3f7d2c, 0x2c5a26], glow: 0x9dff5a, hot: 0xe9ffc0, punch: 1, run: 24, walk: 5, lift: 2600, armor: 0.22,
    how: [['Grow', 'Hold both triggers (T)'], ['Leap', 'Hold and release A (Space)'], ['Haymaker', 'Hold one trigger, then swing (hold Q, click)'], ['Thunder clap', 'Slap your hands together (hold C)']] },
  red: { id: 'red', name: 'Fire', line: 'Throw fire, burn buildings down, ride your own jets', skin: [0xc8402a, 0xa52a1c, 0x74170f], glow: 0xff6a1a, hot: 0xffe08a, punch: 0.62, run: 26, walk: 5.4, lift: 2200, armor: 0.26,
    how: [['Fireball', 'Tap a trigger (Q)'], ['Flame jet', 'Hold a trigger (hold Q)'], ['Rocket boost', 'Hold A (Space)'], ['Heat wave', 'Clap (hold C)'], ['Supernova', 'Both triggers with your fists above your head (T)']] },
  blue: { id: 'blue', name: 'Lightning', line: 'Full flight, chained lightning, storms on command', skin: [0x4a8fd8, 0x2f6cc0, 0x1f478c], glow: 0x5ab8ff, hot: 0xe6f6ff, punch: 0.55, run: 40, walk: 6, lift: 1800, armor: 0.3,
    how: [['Fly', 'Press A, then steer by looking (Space)'], ['Boost', 'Click the left stick (Shift)'], ['Up, down', 'Right stick (Space, X). Tap A twice to drop'], ['Lightning', 'Hold a trigger (hold Q)'], ['Storm strike', 'Both triggers with your fists above your head (T)'], ['Storm hammer', 'Only you can lift it. Grip it, swing it, let go to throw, squeeze to call it back (Y)']] },
  purple: { id: 'purple', name: 'Arcane tech', line: 'Shields, seeking bolts, telekinesis, a hole in space', skin: [0x9a5ad0, 0x7a3cb4, 0x512680], glow: 0xc07aff, hot: 0xf3e2ff, punch: 0.4, run: 18, walk: 5, lift: 1500, armor: 0.36,
    how: [['Telekinesis', 'Point at something and hold grip, flick to throw (right mouse)'], ['Seeker bolts', 'Right trigger (Q)'], ['Shield', 'Hold left trigger (hold Z)'], ['Float', 'Press A, right stick up or down (Space, X)'], ['Blink', 'Click the left stick (Shift)'], ['Singularity', 'Both triggers with your fists above your head (T)']] },
  steel: { id: 'steel', name: 'Armor', line: 'An ordinary teenager, until the armor answers the call', skin: [0xdba883, 0xa9734f, 0x6b4632], glow: 0x35ffd0, hot: 0xd8fff4, punch: 0.7, run: 26, walk: 5.4, lift: 2400, armor: 0.16,
    how: [['Call the armor', 'Hold both triggers (hold T)'], ['Fly', 'Press A, then steer by looking (Space)'], ['Boost', 'Click the left stick (Shift)'], ['Pulse shot', 'Tap a trigger (Q)'], ['Cutting beam', 'Hold a trigger (hold Q)'], ['Missile swarm', 'Both triggers with your fists above your head (hold H)'], ['Send it away', 'Fists together, hold both triggers (hold T)']] },
};
export const HAIRS = [0x8a6f60, 0x2a211d, 0xd9b070, 0xa8452a, 0xe8e6e2, 0x4a4f8a], SHIRTS = [0x5a7fb8, 0xb8453a, 0x3a3d42, 0xd8d2c4, 0x4f8a5a, 0xd9a23a, 0x6f4a9a], PANTS = [0xffffff, 0x8a8f98, 0xb89a72, 0x5f7a5a];
