import { Vector3, Quaternion } from 'three';

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Frame-rate independent exponential approach factor. */
export const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
export const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class Rng {
  constructor(private s: number) {}
  next() {
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number) { return a + (b - a) * this.next(); }
  int(a: number, b: number) { return Math.floor(this.range(a, b + 1)); }
  pick<T>(a: readonly T[]): T { return a[Math.floor(this.next() * a.length)]; }
  chance(p: number) { return this.next() < p; }
}

export const hash2 = (x: number, y: number) => {
  const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return h - Math.floor(h);
};

export const V = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
export const Q = () => new Quaternion();
export const UP = V(0, 1, 0);

/** Events that systems announce so audio, haptics, AI and challenges can react without coupling. */
export interface GameEvents {
  impact: { p: Vector3; energy: number; material: Mat; byPlayer: boolean };
  glass: { p: Vector3; size: number };
  crack: { p: Vector3 };
  /** A big sheet of glass broke on the ground. */
  glassLand: { p: Vector3; size: number };
  /** A building that is still standing is overloaded: k is the worst share of its strength in use, 0.55 to 1. */
  strain: { p: Vector3; k: number; size: number };
  /** One storey of a falling building was crushed. left: storeys still to come in this section. */
  floorCrush: { p: Vector3; size: number; left: number; speed: number };
  /** Something heavy from above hit a wall or a floor and marked it. */
  chipped: { p: Vector3; energy: number; material: Mat };
  /** Something fixed to the ground (tree, lamp, sign) was broken off its footing. dir is the way it falls. */
  snap: { p: Vector3; name: string; dir: Vector3; energy: number };
  /** The pavement cracked under a weight. */
  pave: { p: Vector3; r: number; energy: number };
  failing: { p: Vector3; size: number };
  collapse: { p: Vector3; size: number; byPlayer: boolean };
  blockHit: { p: Vector3; speed: number; size: number };
  explosion: { p: Vector3; r: number };
  shock: { p: Vector3; r: number; power: number; kind: 'land' | 'clap' | 'transform' | 'slam' };
  destroyed: { tonnes: number; byPlayer: boolean };
  vehicleHit: { p: Vector3; energy: number };
  debrisHit: { p: Vector3; energy: number; material: Mat };
  footstep: { p: Vector3; stage: number; speed: number };
  jump: { p: Vector3; power: number };
  land: { p: Vector3; speed: number; stage: number };
  grab: { hand: number; mass: number };
  throwObj: { p: Vector3; mass: number; speed: number };
  punchAir: { hand: number; speed: number };
  punchHit: { hand: number; p: Vector3; energy: number };
  transformStart: { from: number; to: number; duration: number };
  transformPulse: { strength: number; index: number };
  transformEnd: { stage: number };
  tear: { strength: number };
  slowmo: { on: boolean };
  speed: { on: boolean };
  enemyHit: { p: Vector3; energy: number; ko: boolean; kind: string };
  enemyShout: { p: Vector3; pitch: number };
  enemyShot: { p: Vector3 };
  scream: { p: Vector3 };
  playerHurt: { amount: number; dir: Vector3 };
  blackout: Record<string, never>;
  carTossed: { distance: number };
  splash: { p: Vector3; size: number };
  clap: { p: Vector3; k: number };
  shell: { p: Vector3 };
  rocket: { p: Vector3 };
  toast: { text: string; sub?: string };
  hydrant: { p: Vector3 };
  ko: { kind: string };
  siren: { p: Vector3 };
  power: { kind: string; p: Vector3; k: number };
  /** The armor: called, a piece locking on, ready for use, sent away. */
  suit: { kind: 'call' | 'lock' | 'ready' | 'leave'; p: Vector3; k: number; piece: string };
  /** A fist, or the wave of air in front of one, met something. strength 1 is a good punch, about 3 the best there is; dir is the way it travels. */
  blow: { hand: number; p: Vector3; dir: Vector3; strength: number; energy: number; material: Mat; target: 'person' | 'solid' | 'prop' | 'shard'; zone?: 'head' | 'body' | 'hips' | 'arm' | 'leg'; ko: boolean; charge: number };
  /** A body was driven into a wall, a car or another person. through: the wall gave way and it kept going. */
  splat: { p: Vector3; dir: Vector3; strength: number; speed: number; material: Mat; through: boolean };
  /** Every fifth blow in a row. */
  finisher: { p: Vector3; dir: Vector3; strength: number; combo: number; power: string };
  /** An enemy drew back to strike. The blow comes `wait` seconds later. */
  windup: { p: Vector3; kind: string; wait: number };
  /** A fist or a power reached full charge. */
  charged: { hand: number; p: Vector3; power: string; strength: number };
  /** Enemies stop dead at the sight of something enormous. n of them, strength 0 to 1. */
  awe: { p: Vector3; n: number; strength: number };
}
export type Mat = 'concrete' | 'brick' | 'wood' | 'metal' | 'glass' | 'asphalt' | 'flesh' | 'dirt';

export class Bus {
  private m = new Map<string, ((e: any) => void)[]>();
  on<K extends keyof GameEvents>(k: K, f: (e: GameEvents[K]) => void) {
    const a = this.m.get(k) ?? [];
    a.push(f);
    this.m.set(k, a);
  }
  emit<K extends keyof GameEvents>(k: K, e: GameEvents[K]) {
    const a = this.m.get(k);
    if (a) for (const f of a) f(e);
    this.ears?.emit(k, e); this.tap?.(k, e);
  }
  private ears: Bus | null = null;
  /** Listeners that only make sound and light. They also hear what happens on a friend's side. */
  get ear(): Bus { return (this.ears ??= new Bus()); }
  /** Hears everything that is said here. */
  tap: ((k: keyof GameEvents, e: any) => void) | null = null;
}
