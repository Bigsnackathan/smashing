import { Color, Quaternion, Vector3 } from 'three';
import { Rng, UP, V, clamp, damp, lerp } from '../core/util';
import type { Body } from '../physics/PhysicsSystem';
import { OUTFITS, PART, PIVOT, newPose, type Look, type Outfit, type Pose } from './HumanoidRenderer';
import type { Ragdoll } from './RagdollSystem';
import { Reaction } from './Reactions';

export type NpcKind = 'civilian' | 'thug' | 'runner' | 'brute' | 'gunner' | 'officer' | 'swat' | 'shield' | 'trooper' | 'leaper';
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
};

const rng = new Rng(4242);
const HAIRS = [0x1b1310, 0x3a2416, 0x6b4a2a, 0x9a7a45, 0x777777], SHIRTS = [0x9c3b34, 0x2f5f8a, 0xd8d2c2, 0x3f6b46, 0xc78a2c, 0x5a4a78, 0x2b2e33, 0xa85f7a, 0x5e8f94], PANTS = [0x2c3a52, 0x26282c, 0x6b5a42, 0x4c5158, 0x7a7466];

export class Npc {
  static next = 1;
  readonly id = Npc.next++;
  pos = V(); vel = V(); yaw = 0; state: NpcState = 'idle'; t = 0; hp: number; readonly scale: number; look: Look; pose: Pose = newPose();
  phase = Math.random() * 6; body: Body | null = null; ragdoll: Ragdoll | null = null; from: Pose | null = null;
  target = V(); home = V(); cool = 0; think = Math.random() * 0.4; side = Math.random() < 0.5 ? 1 : -1; hitDone = false; avoid = 0; aware = 0; seen = false; ko = 0; gone = false;
  /** How fast its body was flying a moment ago. */ readonly rush = V(); /** The last thing it flew into. */ met: unknown = null; leaving = false; /** The push of recent blows, still working its way through the body. */ readonly flinch = V(); /** Where to hide while the gun cools down. */ cover: Vector3 | null = null; vy = 0; jink = 0; burst = 0; burn = 0; shocked = 0; thrown = false; byPlayer = false; squad = -1; fear = 0; sm: number[] | null = null; path: Vector3[] = []; far = false; lean = 0; blend = 1.15;
  /** What the last blows are still doing to this body. */
  readonly r = new Reaction(); fist = [-9, -9];
  /** Which way the blow being thrown is committed, how long someone has been getting nowhere, and how long they have been on their way out. */
  readonly aim = V(); readonly mark = V(); markT = 0; stuck = 0; routeT = 0; leaveT = 0; awed = 0; dazed = 0;
  constructor(readonly kind: NpcKind) {
    const k = KINDS[kind]; this.hp = k.hp; this.scale = k.scale * (kind === 'civilian' ? rng.range(0.93, 1.07) : 1);
    const o: Outfit = kind === 'civilian' ? rng.pick(['shirt', 'tee', 'tee', 'suit', 'casual', 'casual', 'office'] as Outfit[]) : kind === 'brute' ? 'brute' : kind === 'thug' || kind === 'runner' ? 'thug' : 'soldier', f = OUTFITS[o], one = () => new Color(1, 1, 1).multiplyScalar(rng.range(0.8, 1.05));
    const uni: Partial<Record<NpcKind, [number, number, number]>> = { gunner: [0x4a5136, 0xf2ffcc, 0x9e9e61], officer: [0x141a2a, 0x4a68b0, 0x2a3558], swat: [0x101216, 0x3a4048, 0x2c3138], shield: [0x1a1d22, 0x32373e, 0x282c32], trooper: [0x6b2a1a, 0xa89a6a, 0x6e6440], leaper: [0x8a1a12, 0x3a3c44, 0x24262c] }, w = uni[kind];
    this.look = { outfit: o, skinLayer: rng.pick(f.skins as readonly number[] as number[]), hair: new Color(rng.pick(HAIRS)).multiplyScalar(1.6), gear: new Color(w ? w[0] : kind === 'brute' ? 0x2a2c30 : k.tint), shirt: w ? new Color(w[1]) : kind === 'brute' ? new Color(0.45, 0.42, 0.4) : f.dye[0] ? new Color(rng.pick(SHIRTS)).multiplyScalar(1.25) : one(), pants: w ? new Color(w[2]) : kind === 'brute' ? new Color(0.62, 0.38, 0.2) : f.dye[1] ? new Color(rng.pick(PANTS)).multiplyScalar(1.4) : one() };
  }
  get hostile() { return this.kind !== 'civilian'; }
  get down() { return this.state === 'ragdoll' || this.state === 'ko' || this.state === 'getup'; }
  go(s: NpcState) { this.state = s; this.t = 0; this.hitDone = false; }
}

const X = V(1, 0, 0), nX = V(-1, 0, 0), a = V(), b = V();
const rx = (t: number) => new Quaternion().setFromAxisAngle(X, t);
const dirQ = (rest: Vector3, x: number, y: number, z: number) => new Quaternion().setFromUnitVectors(rest, a.set(x, y, z).normalize());

/** Procedural full-body pose from movement and state. Local space faces -Z, like the hero. */
export function poseNpc(n: Npc, dt: number) {
  const s = n.scale, sp = Math.hypot(n.vel.x, n.vel.z), P = n.pose, run = clamp((sp - 2) / 3, 0, 1), mv = clamp(sp / 0.8, 0, 1);
  n.phase += dt * (sp > 0.1 ? 3.6 + sp * 1.55 : 0) / s;
  const sw = Math.sin(n.phase), cw = Math.cos(n.phase), Y = new Quaternion().setFromAxisAngle(UP, n.yaw);
  let lean = -run * 0.22, dip = 0, crouch = 0, twist = 0;
  let aL = [-0.12, -1, -sw * 0.55 * mv * (0.6 + run)], aR = [0.12, -1, sw * 0.55 * mv * (0.6 + run)], fL = [-0.05, -1 + run * 0.9, aL[2] - 0.15 - run * 0.9], fR = [0.05, -1 + run * 0.9, aR[2] - 0.15 - run * 0.9];
  const guard = () => { aL = [-0.35, -0.75, -0.5]; fL = [0.25, 0.55, -0.8]; aR = [0.35, -0.75, -0.5]; fR = [-0.25, 0.55, -0.8]; crouch = 0.08; };
  const t = n.t;
  if (n.hostile && ['chase', 'attack', 'alert', 'retreat', 'stagger'].includes(n.state) && sp < 3) guard();
  if (n.kind === 'shield' && !n.down && n.state !== 'flee') { aL = [-0.05, -0.35, -0.9]; fL = [0.35, 0.35, -0.9]; }
  if (n.state === 'attack') {
    const k = clamp(t / 0.55, 0, 1), wind = k < 0.45 ? k / 0.45 : 0, hit = k >= 0.45 ? Math.sin(clamp((k - 0.45) / 0.55, 0, 1) * Math.PI) : 0;
    twist = n.side * (hit * 0.7 - wind * 0.8); lean += wind * 0.16 - hit * 0.24; crouch += wind * 0.05; // the striking shoulder goes back first, then through
    const A = n.side > 0 ? aR : aL, F = n.side > 0 ? fR : fL;
    A[0] = n.side * lerp(0.5, 0.05, hit); A[1] = lerp(-0.4, 0.05, hit); A[2] = lerp(0.95 * wind, -1, hit); F[0] = 0; F[1] = lerp(0.5, 0.05, hit); F[2] = -1;
  } else if (n.state === 'throw') {
    const k = clamp(t / 0.7, 0, 1); if (k < 0.55) { aR = [0.6, 0.5, 0.5]; fR = [0.1, 0.8, 0.4]; twist = 0.5; } else { aR = [0.1, 0, -1]; fR = [0, -0.3, -1]; twist = -0.5; lean = -0.2; }
  } else if (n.state === 'aim') { aR = [0.12, -0.05, -1]; fR = [-0.05, 0.02, -1]; aL = [-0.1, -0.25, -1]; fL = [0.35, 0.15, -1]; }
  else if (n.state === 'charge') { lean = -0.55; aL = [-0.6, -0.5, -0.6]; aR = [0.6, -0.5, -0.6]; fL = [0.3, -0.1, -1]; fR = [-0.3, -0.1, -1]; }
  else if (n.state === 'stagger') { const k = Math.sin(clamp(t / 0.5, 0, 1) * Math.PI); lean = 0.5 * k; twist = n.side * 0.7 * k; crouch += 0.1 * k; aL = [-0.9, -0.2 + k * 0.5, 0.1]; aR = [0.9, -0.1 + k * 0.4, 0.2]; fL = [-0.4, 0.5, -0.5]; fR = [0.4, 0.4, -0.6]; }
  else if (n.state === 'idle' && sp < 0.2) { const br = Math.sin(n.phase * 0.2 + n.id + n.t * 1.6) * 0.03; lean += br; aL[2] += br; aR[2] -= br; if (n.id % 3 === 0 && !n.hostile) { fR = [-0.25, 0.75, -0.6]; aR = [0.15, -1, -0.15]; } }
  else if (n.state === 'flee') { aL = [-0.4, 0.75, -0.2 + sw * 0.3]; aR = [0.4, 0.75, -0.2 - sw * 0.3]; fL = [0.1, 1, -0.2]; fR = [-0.1, 1, -0.2]; lean = -0.25; }
  else if (n.state === 'dodge') { lean = -0.15; crouch = 0.2; twist = n.side * 0.5; aL = [-0.5, -0.4, -0.7]; aR = [0.5, -0.4, -0.7]; fL = [0.3, 0.6, -0.6]; fR = [-0.3, 0.6, -0.6]; }
  else if (n.state === 'leap') { const up = n.vy > 0; if (n.t < 0.35) { crouch = 0.3; lean = -0.35; aL = [-0.4, -0.7, 0.6]; aR = [0.4, -0.7, 0.6]; } else { lean = up ? -0.3 : 0.1; aL = [-0.8, up ? -0.5 : 0.6, 0.1]; aR = [0.8, up ? -0.5 : 0.6, 0.1]; fL = [-0.2, up ? -0.8 : 0.9, -0.4]; fR = [0.2, up ? -0.8 : 0.9, -0.4]; } }
  if (n.cover && sp < 0.8 && n.state === 'chase') { crouch = 0.27; lean = -0.2; }
  if (n.shocked > 0) { const j = () => (Math.random() - 0.5) * 0.7; aL = [-0.8 + j(), 0.1 + j(), j()]; aR = [0.8 + j(), 0.1 + j(), j()]; fL = [-0.3, 0.8 + j(), j()]; fR = [0.3, 0.8 + j(), j()]; lean = 0.15 + j() * 0.3; }
  else if (n.burn > 0) { const w = Math.sin(n.phase * 1.7); aL = [-0.7, 0.6 + w * 0.4, -0.3]; aR = [0.7, 0.6 - w * 0.4, -0.3]; fL = [-0.2, 0.7, -0.6 * w]; fR = [0.2, 0.7, 0.6 * w]; }
  // Poses flow into each other instead of snapping
  const now = [...aL, ...aR, ...fL, ...fR, lean, twist, crouch]; if (!n.sm) n.sm = now; else { const k = dt > 0 ? damp(n.state === 'attack' || n.state === 'throw' ? 26 : 12, dt) : 1; for (let i = 0; i < 15; i++) n.sm[i] += (now[i] - n.sm[i]) * k; }
  const m = n.sm; aL = m.slice(0, 3); aR = m.slice(3, 6); fL = m.slice(6, 9); fR = m.slice(9, 12); [lean, twist, crouch] = [m[12], m[13], m[14]]; const sway = sw * 0.09 * mv * (0.5 + run); twist += sway;
  if (n.flinch.lengthSq() > 0.01) { const f = n.flinch, c = Math.cos(n.yaw), z = Math.sin(n.yaw); lean += clamp((f.x * z + f.z * c) * 0.09, -0.7, 0.7); twist += clamp((f.x * c - f.z * z) * 0.12, -0.9, 0.9); f.multiplyScalar(Math.exp(-7 * dt)); }
  dip = Math.abs(cw) * (0.03 + run * 0.035) * mv + crouch;
  const pel = b.copy(n.pos).setY(n.pos.y + (PIVOT[0][1] - dip) * s), set = (i: number, parent: number, q: Quaternion) => {
    P.q[i].copy(q);
    if (parent >= 0) P.p[i].set(PIVOT[i][0] - PIVOT[parent][0], PIVOT[i][1] - PIVOT[parent][1], PIVOT[i][2] - PIVOT[parent][2]).multiplyScalar(s).applyQuaternion(P.q[parent]).add(P.p[parent]);
  };
  P.p[0].copy(pel); set(0, -1, Y.clone().multiply(rx(lean * 0.4)));
  const chest = Y.clone().multiply(new Quaternion().setFromAxisAngle(UP, twist)).multiply(rx(lean)); set(1, 0, chest);
  set(2, 1, Y.clone().multiply(rx(lean * 0.2 + (n.state === 'idle' ? Math.sin(n.phase * 0.2 + n.id) * 0.05 : 0))));
  set(PART.armL, 1, chest.clone().multiply(dirQ(nX, aL[0], aL[1], aL[2]))); set(PART.foreL, PART.armL, chest.clone().multiply(dirQ(nX, fL[0], fL[1], fL[2])));
  set(PART.armR, 1, chest.clone().multiply(dirQ(X, aR[0], aR[1], aR[2]))); set(PART.foreR, PART.armR, chest.clone().multiply(dirQ(X, fR[0], fR[1], fR[2])));
  const amp = (0.45 + run * 0.45) * mv, bend = 0.25 + crouch * 3;
  for (const [leg, shin, k, c] of [[PART.legL, PART.shinL, sw, cw], [PART.legR, PART.shinR, -sw, -cw]] as const) {
    const h = k * amp + crouch * 2.2, kn = -(Math.max(0, c) * (0.5 + run * 1.1) * mv + bend * mv * 0.5 + crouch * 4);
    set(leg, 0, Y.clone().multiply(rx(h))); set(shin, leg, Y.clone().multiply(rx(h + kn)));
  }
}
