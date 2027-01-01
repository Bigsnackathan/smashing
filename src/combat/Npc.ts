import { Color, Quaternion, Vector3 } from 'three';
import { Rng, V, clamp, lerp, smooth } from '../core/util';
import { Gait } from '../player/Gait';
import { Rx, Ry, Rz, frame, q4, qc, reach, v3, vc } from '../player/Limb';
import type { Body } from '../physics/PhysicsSystem';
import { OUTFITS, PART, PIVOT, newPose, type Look, type Outfit, type Pose } from './HumanoidRenderer';
import type { Ragdoll } from './RagdollSystem';
import { Reaction } from './Reactions';

export type NpcKind = 'civilian' | 'thug' | 'runner' | 'brute' | 'gunner' | 'officer' | 'swat' | 'shield' | 'trooper' | 'rival' | 'leaper';
export type NpcState = 'idle' | 'walk' | 'alert' | 'chase' | 'attack' | 'throw' | 'aim' | 'charge' | 'retreat' | 'flee' | 'stagger' | 'ragdoll' | 'getup' | 'ko' | 'leap' | 'dodge';

export const KINDS: Record<NpcKind, { hp: number; speed: number; scale: number; resist: number; damage: number; tint: number; pants: number }> = {
  civilian: { hp: 30, speed: 1.45, scale: 1, resist: 1, damage: 0, tint: 0, pants: 0 },
  thug: { hp: 42, speed: 4.4, scale: 1.05, resist: 1, damage: 11, tint: 0x5b2320, pants: 0x25272c },
  runner: { hp: 30, speed: 6.2, scale: 1, resist: 1.15, damage: 8, tint: 0x8a7a1e, pants: 0x2d2f28 },
  brute: { hp: 240, speed: 3.8, scale: 1.52, resist: 0.42, damage: 30, tint: 0x3a2b52, pants: 0x1b1c20 },
  gunner: { hp: 46, speed: 3.6, scale: 1.08, resist: 1, damage: 9, tint: 0x24434c, pants: 0x1d2226 },
  officer: { hp: 34, speed: 3.4, scale: 1.02, resist: 1, damage: 4, tint: 0x1c2a4a, pants: 0x1a2238 },
  swat: { hp: 62, speed: 3.9, scale: 1.07, resist: 0.85, damage: 6, tint: 0x15181d, pants: 0x15181d },
  shield: { hp: 105, speed: 3.1, scale: 1.12, resist: 0.7, damage: 14, tint: 0x15181d, pants: 0x15181d },
  leaper: { hp: 78, speed: 5.2, scale: 1.08, resist: 0.85, damage: 15, tint: 0x2a1a1a, pants: 0x1a1a1e },
  trooper: { hp: 95, speed: 2.7, scale: 1.2, resist: 0.65, damage: 24, tint: 0x3a4030, pants: 0x3a4030 },
  /** Someone with the hero's own powers. See Rival.ts. */
  rival: { hp: 820, speed: 13, scale: 1.24, resist: 0.42, damage: 18, tint: 0x1a1b20, pants: 0x24252b },
};

const rng = new Rng(4242);
const HAIRS = [0x1b1310, 0x3a2416, 0x6b4a2a, 0x9a7a45, 0x777777], SHIRTS = [0x9c3b34, 0x2f5f8a, 0xd8d2c2, 0x3f6b46, 0xc78a2c, 0x5a4a78, 0x2b2e33, 0xa85f7a, 0x5e8f94], PANTS = [0x2c3a52, 0x26282c, 0x6b5a42, 0x4c5158, 0x7a7466];

export class Npc {
  static next = 1;
  readonly id = Npc.next++;
  pos = V(); vel = V(); yaw = 0; state: NpcState = 'idle'; t = 0; hp: number; scale: number; look: Look; pose: Pose = newPose();
  phase = Math.random() * 6; body: Body | null = null; ragdoll: Ragdoll | null = null; from: Pose | null = null;
  target = V(); home = V(); cool = 0; think = Math.random() * 0.4; side = Math.random() < 0.5 ? 1 : -1; hitDone = false; avoid = 0; aware = 0; seen = false; ko = 0; gone = false;
  /** How fast its body was flying a moment ago. */ readonly rush = V(); /** The last thing it flew into. */ met: unknown = null; leaving = false; /** The push of recent blows, still working its way through the body. */ readonly flinch = V(); /** Where to hide while the gun cools down. */ cover: Vector3 | null = null; vy = 0; /** Standing on something above the street. */ high = false; jink = 0; burst = 0; burn = 0; shocked = 0; /** Seconds left inside a block of ice. */ ice = 0; thrown = false; /** Somebody he has come to save: his own fists pass them by. */ spared = false; byPlayer = false; squad = -1; fear = 0; /** Pose numbers on springs, and how fast they move. */ readonly sm = new Float32Array(18); readonly smv = new Float32Array(18); fresh = true; readonly gait = new Gait(); path: Vector3[] = []; far = false; lean = 0; /** How far a trailing foot holds the hips down. */ sink = 0; blend = 1.15;
  /** In a game with a friend: its number on both sides, whether the friend's side thinks for it, and whether it is in the friend's hands. */
  uid = 0; puppet = false; taken = false;
  /** What the last blows are still doing to this body. */
  readonly r = new Reaction(); fist = [-9, -9];
  /** Which way the blow being thrown is committed, how long someone has been getting nowhere, and how long they have been on their way out. */
  readonly aim = V(); /** How far up or down that blow goes, as a slope. */ rise = 0; readonly mark = V(); markT = 0; stuck = 0; routeT = 0; leaveT = 0; awed = 0; dazed = 0;
  constructor(readonly kind: NpcKind) {
    const k = KINDS[kind]; this.hp = k.hp; this.scale = k.scale * (kind === 'civilian' ? rng.range(0.93, 1.07) : 1);
    const o: Outfit = kind === 'civilian' ? rng.pick(['shirt', 'tee', 'tee', 'suit', 'casual', 'casual', 'office'] as Outfit[]) : kind === 'brute' ? 'brute' : kind === 'thug' || kind === 'runner' ? 'thug' : 'soldier', f = OUTFITS[o], one = () => new Color(1, 1, 1).multiplyScalar(rng.range(0.8, 1.05));
    const uni: Partial<Record<NpcKind, [number, number, number]>> = { gunner: [0x4a5136, 0xf2ffcc, 0x9e9e61], officer: [0x141a2a, 0x4a68b0, 0x2a3558], swat: [0x101216, 0x3a4048, 0x2c3138], shield: [0x1a1d22, 0x32373e, 0x282c32], trooper: [0x6b2a1a, 0xa89a6a, 0x6e6440], leaper: [0x8a1a12, 0x3a3c44, 0x24262c] }, w = uni[kind];
    // Nobody is built like his neighbour: heavy, slight, broad or long-legged
    const fat = Math.max(0, rng.range(-0.8, 1)) ** 2 * 0.3, fit = rng.range(-0.05, 0.07), wild = kind === 'civilian' ? 1 : 0.4, big = kind === 'brute' ? 0.1 : kind === 'trooper' ? 0.08 : kind === 'shield' ? 0.06 : 0;
    this.look = { build: [1 + (fat * 0.4 + fit) * wild + big, 1 + (fat * 1.1 + fit * 0.4) * wild + big * 0.4, 1 + (fat * 0.6 + fit * 1.4) * wild + big * 1.6, 1 + (fat * 0.5 + fit * 0.6) * wild + big * 0.8], outfit: o, skinLayer: rng.pick(f.skins as readonly number[] as number[]), hair: new Color(rng.pick(HAIRS)).multiplyScalar(1.6), gear: new Color(w ? w[0] : kind === 'brute' ? 0x2a2c30 : k.tint), shirt: w ? new Color(w[1]) : kind === 'brute' ? new Color(0.45, 0.42, 0.4) : f.dye[0] ? new Color(rng.pick(SHIRTS)).multiplyScalar(1.25) : one(), pants: w ? new Color(w[2]) : kind === 'brute' ? new Color(0.62, 0.38, 0.2) : f.dye[1] ? new Color(rng.pick(PANTS)).multiplyScalar(1.4) : one() };
  }
  get hostile() { return this.kind !== 'civilian'; }
  get down() { return this.state === 'ragdoll' || this.state === 'ko' || this.state === 'getup'; }
  go(s: NpcState) { this.state = s; this.t = 0; this.hitDone = false; if (s === 'getup') { this.gait.reset(); this.fromT = 0; } else if (s === 'ragdoll' || s === 'ko') this.from = null; }
  /** Seconds into the blend out of the pose he lay in, and where he stood when it began. It runs to its end whatever he does meanwhile, and comes along with him. */
  fromT = 0; readonly fromAt = V();
  /** How every bone was turned one frame ago, and how long that frame was (0: it was held still). */
  readonly was: Quaternion[] = PIVOT.map(() => new Quaternion()); wasDt = 0;
}

const X = V(1, 0, 0), nX = V(-1, 0, 0), FOOT = 0.085, HX = 0.088, L1 = Math.hypot(PIVOT[9][1] - PIVOT[10][1], PIVOT[10][0] - PIVOT[9][0]), L2 = Math.hypot(PIVOT[10][1] - FOOT, 0.005), STAND = PIVOT[0][1], THIGH = V(PIVOT[10][0] - PIVOT[9][0], PIVOT[10][1] - PIVOT[9][1], 0), CALF = V(0.005, FOOT - PIVOT[10][1], 0.01), AHEAD = V(0, 0, -1);
const w = new Float32Array(18), KEEP = Array.from({ length: PIVOT.length }, () => new Quaternion());
/** Arm directions, chest space: left upper arm 0, right upper arm 3, left forearm 6, right forearm 9, then lean 12, twist 13, crouch 14, side 15, nod 16, look 17. */
const arm = (i: number, x: number, y: number, z: number, fx: number, fy: number, fz: number) => { const s = i ? 1 : -1, o = i * 3; w[o] = s * x; w[o + 1] = y; w[o + 2] = z; w[6 + o] = s * fx; w[7 + o] = fy; w[8 + o] = fz; };
const both = (x: number, y: number, z: number, fx: number, fy: number, fz: number) => { arm(0, x, y, z, fx, fy, fz); arm(1, x, y, z, fx, fy, fz); };

/** Bends one leg so that it hangs from the hip at H and its ankle is at A, as far as it reaches. Returns how the shin is turned. */
function stepTo(P: Pose, s: number, i: number, H: Vector3, A: Vector3, pole: Vector3) {
  const leg = i ? PART.legR : PART.legL, hinge = v3(), K = reach(H, A, L1 * s, L2 * s, pole, hinge), d1 = vc(K).sub(H).normalize(), d2 = vc(A).sub(K).normalize(), side = (b: Vector3) => vc(AHEAD).cross(b);
  P.q[leg].copy(frame(d1, hinge).multiply(frame(THIGH, side(THIGH)).invert())); P.q[leg + 1].copy(frame(d2, hinge).multiply(frame(CALF, side(CALF)).invert())); hang(P, s, leg); hang(P, s, leg + 1); return P.q[leg + 1];
}
/** Moves the hips of a finished pose, and everything on them. The feet stay where they stand: the legs bend or stretch for it, and only past their length do they drag. */
export function shiftHips(P: Pose, s: number, by: Vector3) {
  const foot = [0, 1].map((i) => { const k = i ? PART.shinR : PART.shinL; return vc(CALF).multiplyScalar(s).applyQuaternion(P.q[k]).add(P.p[k]); }); for (let i = 0; i < PART.legL; i++) P.p[i].add(by);
  for (let i = 0; i < 2; i++) { const leg = i ? PART.legR : PART.legL, pitch = Math.asin(clamp(vc(AHEAD).applyQuaternion(P.q[leg + 1]).y, -1, 1)); hang(P, s, leg); const q = stepTo(P, s, i, P.p[leg], foot[i], vc(AHEAD).applyQuaternion(P.q[leg])); P.foot[i] = clamp(P.foot[i] + pitch - Math.asin(clamp(vc(AHEAD).applyQuaternion(q).y, -1, 1)), -1.1, 0.9); } // and the soles stay as they were
}
const PARENT = [-1, 0, 1, 1, 3, 1, 5, 0, 7, 0, 9];
const hang = (P: Pose, s: number, i: number) => { const a = PARENT[i]; P.p[i].set(PIVOT[i][0] - PIVOT[a][0], PIVOT[i][1] - PIVOT[a][1], PIVOT[i][2] - PIVOT[a][2]).multiplyScalar(s).applyQuaternion(P.q[a]).add(P.p[a]); };
/** Hangs every bone on its parent again, after a pose was put together from pieces. */
export function joinUp(P: Pose, s: number) { for (let i = 1; i < PARENT.length; i++) hang(P, s, i); }

/**
 * Full-body pose from movement and state. Local space faces -Z, like the hero. The feet are planted on the ground by a Gait and
 * the legs reach for them, so nobody slides; everything above the hips is a set of targets on springs, so moves flow into each other.
 */
export function poseNpc(n: Npc, dt: number) {
  n.wasDt = dt > 1e-4 ? dt : 0; for (let i = 0; i < n.was.length; i++) n.was[i].copy(n.pose.q[i]);
  const s = n.scale, sp = Math.hypot(n.vel.x, n.vel.z), P = n.pose, t = n.t, st = n.state, id = n.id, g = n.gait, heavy = n.kind === 'brute' || n.kind === 'trooper' || n.kind === 'rival' ? 1 : 0, flying = st === 'leap' && t >= 0.35;
  g.update(dt, n.pos.x, n.pos.z, n.yaw, n.vel.x, n.vel.z, s, 0.1 + heavy * 0.05 + (n.hostile && sp < 3 ? 0.04 : 0)); n.phase += dt * (1.5 + (id % 7) * 0.08 + (n.hostile ? 0.6 : 0));
  const c = Math.cos(n.yaw), z = Math.sin(n.yaw), ahead = (-z * n.vel.x - c * n.vel.z) / s, run = g.run, pace = clamp(ahead / 1.2, -1, 1), sw = g.swing(), br = Math.sin(n.phase), slow = Math.sin(n.phase * 0.31 + id);
  w.fill(0); w[12] = -clamp(ahead, -3, 9) * 0.03 - run * 0.06 - br * 0.012; w[16] = 0.02;
  // Arms swing against the legs: loose and long at a walk, bent and pumping at a run
  for (let i = 0; i < 2; i++) { const k = (i ? sw : -sw) * Math.sign(pace || 1), a = lerp(0.04 + k * 0.42 * Math.abs(pace), -0.15 + k * 0.95, run), e = lerp(0.24 + (id % 4) * 0.05 + Math.max(0, k) * 0.35, 1.5 + k * 0.3, run), o = 0.13 + heavy * 0.16 + run * 0.06; arm(i, o, -Math.cos(a), -Math.sin(a), -0.08 - run * 0.22, -Math.cos(a + e), -Math.sin(a + e)); }
  const guard = () => { both(0.34, -0.8, -0.42 - br * 0.02, -0.3, 0.72, -0.62); w[14] = 0.07 + br * 0.008; w[13] = 0.35 * (id % 2 ? 1 : -1); w[12] -= 0.1; };
  const gun = n.kind === 'gunner' || n.kind === 'officer' || n.kind === 'swat' || n.kind === 'trooper';
  if (n.hostile && sp < 3 && (st === 'chase' || st === 'alert' || st === 'retreat' || st === 'attack')) { if (gun) { arm(1, 0.25, -0.85, -0.3, -0.35, -0.45, -0.85); arm(0, 0.3, -0.75, -0.5, -0.75, -0.3, -0.7); w[14] = 0.05; } else guard(); }
  if (st === 'attack') { // wind up from the hips, drive through, recover
    const i = n.side > 0 ? 1 : 0, wind = smooth(0, 0.14, t) * (1 - smooth(0.17, 0.26, t)), hit = smooth(0.17, 0.26, t) * (1 - smooth(0.46, 0.62, t)); w[13] = n.side * (hit * 0.75 - wind * 0.85); w[12] -= hit * 0.24 - wind * 0.1; w[14] = 0.07 + wind * 0.07 + hit * 0.05; w[15] = -n.side * wind * 0.12;

    const up = n.rise + 0.34; // the chest leans into the blow, and the arm makes up for it
    if (heavy) arm(i, lerp(0.7, 0.12, hit), lerp(0.55 * wind - 0.3, up - 0.1, hit), lerp(0.5 * wind - 0.2, -1, hit), lerp(0.1, -0.08, hit), lerp(0.9, up, hit), lerp(-0.2, -1, hit));
    else arm(i, lerp(0.55, 0.06, hit), lerp(-0.45, up - 0.06, hit), lerp(0.6 * wind - 0.2, -1, hit), lerp(-0.1, -0.05, hit), lerp(0.45, up + 0.04, hit), -1);
  } else if (st === 'throw') { const k = smooth(0.3, 0.42, t), d = smooth(0.55, 0.75, t); arm(1, lerp(0.75, 0.1, k), lerp(0.5, -0.05 - d * 0.6, k), lerp(0.45, -1, k), lerp(0.05, -0.2, k), lerp(0.95, -0.3 - d * 0.4, k), lerp(0.3, -0.9, k)); arm(0, 0.5, lerp(0.1, -0.7, k), lerp(-0.85, 0.3, k), 0.2, lerp(0.2, -0.3, k), -0.9); w[13] = lerp(-0.75, 0.6, k); w[12] = lerp(0.16, -0.32, k); w[14] = 0.08; }
  else if (st === 'aim') { const kick = n.burst ? Math.exp(-(t % 0.12) * 20) * 0.05 : 0; arm(1, 0.1, -0.08 + kick, -1, -0.06, 0.03 + kick * 2, -1); arm(0, 0.05, -0.3, -1, -0.5, 0.18, -0.9); w[12] = -0.1 + kick; w[13] = 0.2; w[14] = 0.08; w[16] = -0.06; }
  else if (st === 'charge') { w[12] = -0.62; w[14] = 0.1; w[13] = sw * 0.2; both(0.7, -0.55, -0.35, -0.25, 0.2, -1); w[16] = 0.35; }
  else if (st === 'stagger') { const k = Math.sin(clamp(t / 0.5, 0, 1) * Math.PI); w[12] = 0.42 * k; w[13] = n.side * 0.7 * k; w[14] = 0.13 * k; w[15] = n.side * 0.16 * k; w[16] = 0.35 * k; arm(0, 0.9, -0.45 + k * 0.6, 0.05, 0.4, 0.35, -0.6); arm(1, 0.85, -0.55 + k * 0.4, 0.25, 0.3, 0.2, -0.7); }
  else if (st === 'dodge') { w[12] = -0.2; w[14] = 0.22; w[15] = n.side * 0.3; both(0.4, -0.55, -0.6, -0.3, 0.75, -0.5); }
  else if (st === 'leap') { const up = n.vy > 0; if (t < 0.35) { w[14] = 0.32; w[12] = -0.5; both(0.35, -0.6, 0.7, 0.05, -0.7, 0.4); } else { w[12] = up ? -0.25 : -0.45; both(up ? 0.5 : 0.55, up ? -0.8 : 0.7, 0.15, up ? 0.1 : -0.35, up ? -0.9 : 0.8, -0.4); } }
  else if (st === 'flee') { // some shield their heads, some sprint and look back
    w[12] = -0.2 - run * 0.1; w[17] = Math.max(0, Math.sin(n.phase * 1.3 + id) - 0.55) * 2.6 * (id % 2 ? 1 : -1) * (n.hostile ? 0 : 1); if (id % 3 === 0 && !n.hostile) { both(0.62, 0.12 + sw * 0.08, -0.6, -0.5, 0.75, 0.5); w[14] = 0.07; w[16] = -0.3; w[17] = 0; }
  } else if ((st === 'idle' || st === 'walk') && sp < 0.35) { // weight rests on one leg, and hands find something to do
    w[15] = 0.055 * Math.sign(slow) * smooth(0, 0.35, Math.abs(slow)); w[17] = Math.sin(n.phase * 0.23 + id * 2) * 0.55; w[13] = slow * 0.08; const k = id % 5;
    if (k === 1) both(0.28, -0.9, -0.24, -0.9, 0.14, -0.45); else if (k === 2) both(0.62, -0.78, 0.18, -0.72, -0.55, -0.3); else if (k === 3 && !n.hostile) { arm(1, 0.2, -0.92, -0.3, -0.35, 0.62, -0.75); w[16] = -0.38; w[17] *= 0.15; }
  }
  if (n.kind === 'shield' && !n.down && st !== 'flee') { arm(0, 0.02, -0.5, -0.86, -0.45, 0.3, -0.85); if (st !== 'attack' && st !== 'stagger') w[13] = -0.28; } // the shoulder behind the shield leads
  if (n.kind === 'trooper' && !n.down && n.shocked <= 0 && st !== 'stagger' && st !== 'flee') { arm(1, 0.3, -0.7, -0.62, -0.15, 0.72, -0.68); arm(0, -0.3, -0.55, -0.78, -0.62, 0.53, -0.6); } // the launcher rests on his shoulder with a hand under it
  if (n.cover && sp < 0.8 && st === 'chase') { w[14] = 0.32; w[12] = -0.3; }
  if (st === 'getup' && n.blend > 0.6) { const k = 1 - smooth(0.5, 1, t / n.blend); w[14] = 0.42 * k; w[12] = -0.75 * k; w[16] = 0.4 * k; arm(0, 0.25, -0.8, -0.5, -0.1, -0.95, -0.3); arm(1, 0.3, -0.85, lerp(0, -0.4, k), -0.2, -0.8, -0.5); }
  if (n.shocked > 0) { const j = () => (Math.random() - 0.5) * 0.7; arm(0, 0.8 + j(), 0.1 + j(), j(), 0.3, 0.8 + j(), j()); arm(1, 0.8 + j(), 0.1 + j(), j(), 0.3, 0.8 + j(), j()); w[12] = 0.15 + j() * 0.3; }
  else if (n.burn > 0) { const q = Math.sin(n.phase * 9); arm(0, 0.7, 0.6 + q * 0.4, -0.3, 0.2, 0.7, -0.6 * q); arm(1, 0.7, 0.6 - q * 0.4, -0.3, 0.2, 0.7, 0.6 * q); }
  // Springs a little short of stiff: a limb runs past where it is going and settles back
  const m = n.sm; if (n.fresh || dt <= 0) { n.fresh = false; m.set(w); n.smv.fill(0); } else { const f = st === 'attack' || st === 'throw' ? 34 : run > 0.5 ? 24 : 13, h = Math.min(dt, 1 / 30) / 2; for (let q = 0; q < 2; q++) for (let i = 0; i < 18; i++) { const r = i < 12 ? f : Math.min(f, 20); n.smv[i] += ((w[i] - m[i]) * r * r - n.smv[i] * 1.6 * r) * h; m[i] += n.smv[i] * h; } }
  let lean = m[12], twist = m[13]; const crouch = Math.max(0, m[14]);
  if (n.flinch.lengthSq() > 0.01) { const f = n.flinch; lean += clamp((f.x * z + f.z * c) * 0.09, -0.7, 0.7); twist += clamp((f.x * c - f.z * z) * 0.12, -0.9, 0.9); f.multiplyScalar(Math.exp(-7 * dt)); }

  const Y = qc(q4()).copy(Ry(n.yaw)), still = 1 - clamp(sp / 0.5, 0, 1), drop = Math.cos((g.phase - g.duty / 2) * 6.283) * 0.05 * Math.min(1, g.pace) * (flying ? 0 : 1);
  const set = (i: number, parent: number, q: Quaternion) => { P.q[i].copy(q); if (parent >= 0) P.p[i].set(PIVOT[i][0] - PIVOT[parent][0], PIVOT[i][1] - PIVOT[parent][1], PIVOT[i][2] - PIVOT[parent][2]).multiplyScalar(s).applyQuaternion(P.q[parent]).add(P.p[parent]); };
  // The hips ride on the planted feet: over the standing leg, down with a crouch, never further than the legs reach
  const cr = v3(m[15] * 0.55 * still, STAND - 0.018 - crouch + (flying ? 0 : g.bob()), crouch * 0.32 + lean * -0.1 * still).multiplyScalar(s).applyQuaternion(Y).add(n.pos); P.p[0].copy(cr);
  set(0, -1, qc(Y).multiply(Ry(twist * 0.35 - sw * lerp(0.1, 0.2, run))).multiply(Rz(m[15] * 0.7 + drop)).multiply(Rx(lean * 0.4 - crouch * 0.6)));
  if (!flying) { let top = 1e9; for (let i = 0; i < 2; i++) if (g.step[i] < 0) { const f = g.foot[i], x = f.x - P.p[0].x, y = f.z - P.p[0].z, q = Math.hypot(x, y), r = Math.max(0, q - HX * s), L = (L1 + L2) * 0.995 * s; top = Math.min(top, n.pos.y + FOOT * s + Math.sqrt(Math.max(0.05, L * L - r * r)) + (STAND - PIVOT[9][1]) * s + 0.06 * run * s); }
    // A foot left far behind pulls the hips down a little and then lets go: they must never drop to the knees for it, nor jump back up
    const need = clamp(P.p[0].y - top, 0, 0.13 * s); n.sink += (need - n.sink) * Math.min(1, dt * (need > n.sink ? 26 : 9)); P.p[0].y -= n.sink; } else n.sink = 0;
  const chest = qc(Y).multiply(Ry(twist + sw * lerp(0.1, 0.24, run))).multiply(Rz(-m[15] * 0.7 - drop * 0.5)).multiply(Rx(lean)); set(1, 0, chest);
  set(2, 1, qc(Y).multiply(Ry(twist * 0.25 + m[17])).multiply(Rx(lean * 0.25 + m[16])).multiply(Rz(slow * 0.03)));
  for (let i = 0; i < 2; i++) {
    const o = i * 3, a = v3(m[o], m[o + 1], m[o + 2]).normalize(), f = v3(m[6 + o], m[7 + o], m[8 + o]).normalize(), up = q4().setFromUnitVectors(i ? X : nX, a), k = i ? PART.armR : PART.armL;
    set(k, 1, qc(chest).multiply(up)); set(k + 1, k, qc(chest).multiply(q4().setFromUnitVectors(a, f)).multiply(up)); // the forearm bends from the upper arm, so the palm turns with it
  }
  for (let i = 0; i < 2; i++) {
    const sg = i ? 1 : -1, H = v3(sg * HX, PIVOT[9][1] - STAND, 0).multiplyScalar(s).applyQuaternion(P.q[0]).add(P.p[0]), f = g.foot[i], yaw = g.yaw[i] - sg * (0.12 + heavy * 0.12), k = g.step[i]; let tip = 0;
    const F = v3(0, 0, -1).applyQuaternion(Ry(yaw)), A = v3(f.x, n.pos.y + FOOT * s + g.up[i], f.z);
    if (k < 0) tip = -clamp((-(A.x - H.x) * F.x - (A.z - H.z) * F.z) / s * 1.9 - 0.12, 0, 1) * clamp(g.pace, 0, 1); else tip = (lerp(-0.85, 0.3, smooth(0, 0.75, k)) * clamp(g.pace, 0, 1) * (k > 0.9 ? (1 - k) * 10 : 1));
    if (tip < 0 && !flying) { const r = 0.13 * s * (k < 0 ? 1 : 0.4); const h = FOOT * s; A.y += Math.sin(-tip) * r - (1 - Math.cos(tip)) * h; A.addScaledVector(F, (1 - Math.cos(tip)) * r + Math.sin(-tip) * h * (k < 0 ? 1 : 0)); } // the heel rolls up over the ball, which stays put
    if (flying) { A.copy(H).addScaledVector(F, (i ? 0.24 : -0.16) * s); A.y -= (L1 + L2) * (i ? 0.68 : 0.88) * s; tip = -0.5; }
    const q2 = stepTo(P, s, i, H, A, vc(F).applyQuaternion(Ry(-sg * (0.12 + crouch * 0.9))));
    // The sole stays level however the shin leans
    const fwd = vc(AHEAD).applyQuaternion(q2), pitch = Math.asin(clamp(fwd.y, -1, 1)); P.foot[i] = clamp(tip - pitch, -1.1, 0.9);
  }
  if (n.from) { // rising from where he lay: the joints turn, the bones keep their length
    if (!n.fromT) n.fromAt.copy(n.pos); n.fromT += Math.max(dt, 1e-6); const k = smooth(0, 1, n.fromT / n.blend), f = n.from; for (let i = 0; i < KEEP.length; i++) KEEP[i].slerpQuaternions(f.q[i], P.q[i], k);
    P.p[0].lerpVectors(v3(f.p[0].x - n.fromAt.x + n.pos.x, f.p[0].y - n.fromAt.y + n.pos.y, f.p[0].z - n.fromAt.z + n.pos.z), P.p[0], k); set(0, -1, KEEP[0]); set(1, 0, KEEP[1]); set(2, 1, KEEP[2]); for (const i of [3, 5, 7, 9]) { set(i, i < 7 ? 1 : 0, KEEP[i]); set(i + 1, i, KEEP[i + 1]); }
    if (k >= 1) n.from = null;
  }
}
