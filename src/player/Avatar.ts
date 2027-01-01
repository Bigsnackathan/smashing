import { SELF } from '../render/Pipeline';
import { Bone, Group, Matrix4, Mesh, Quaternion, SkinnedMesh, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V, clamp, damp, lerp, smooth, wrapAngle } from '../core/util';
import { HERO } from '../render/Comic';
import { HAIRS, PANTS, SHIRTS } from '../powers/Powers';
import { buildCharacter } from './CharacterModel';
import { Gait } from './Gait';
import { Rx, Ry, Rz, about, axis, frame, q4, qc, reach, spin, toward, v3, vc } from './Limb';

const FINGERS = [2, 3, 4, 5], SIDES = ['L', 'R'] as const;

/** The visible hero: posture with weight in it, planted steps, arms that end exactly where the real hands are, breathing, temper. */
export class Avatar {
  readonly group = new Group();
  private c: ReturnType<typeof buildCharacter>;
  private b: Record<string, Bone>; private i: Record<string, number>; private at: Vector3[]; private mark: Record<string, Vector3>;
  readonly gait = new Gait();
  private bodyYaw = 0; private crouch = 1; private lean = 0; private side = 0; private tuck = 0; private prone = 0; private breath = 0; private sink = 0; private sinkV = 0; private twist = 0; private build = 0; private snarl = 0; private gather = 0; private lastSpeed = 0; private push = 0; private sway = 0;
  private fist = [0, 0]; private spread = [0, 0]; private raise = [0, 0]; private fore = [0, 0]; private hang = [new Vector3(), new Vector3()]; private free = [0, 0];
  readonly HEAD_LAYER = 5;
  /** The pose struck on the start page: where each fist goes in body space, how far he hunches and turns. */
  cover: { hands: [Vector3, Vector3]; fists: [number, number]; hunch: number; twist: number; wide: number; bulk?: number } | null = null;
  /** How far the woven suit has spread, and whether the helmet is shut. Written by the suit system. */
  woven = 0; sealed = false; legs = true; shod = true; get suit() { return this.c.suit; } bone(n: string) { return this.b[n]; }
  get meshes(): Mesh[] { return [...this.c.parts, ...this.c.heads]; }
  /** Puts the finished suit on him without any ceremony. */
  armed(on: boolean) { const { suit } = this.c; this.sealed = on; this.legs = this.shod = !on; suit.body.visible = suit.head.visible = on; if (on) for (const q of suit.pos) q.set(0, 0, 0, 0); }
  mirror: { plane: { z: number; x0: number; x1: number }; root: Group } | null = null;
  private inv = new Matrix4();

  constructor(private g: Game) {
    this.c = buildCharacter(!g.perf.tier); this.b = this.c.rig.bones; this.i = this.c.rig.index; this.at = this.c.rig.at; this.mark = this.c.rig.mark;
    this.group.add(this.c.group);
    for (const m of [...this.c.parts, ...this.c.heads]) this.g.render.scene.add(m);
    for (const h of this.c.heads) h.layers.set(this.HEAD_LAYER); for (const m of [...this.c.parts, ...this.c.heads]) { m.layers.enable(HERO); m.layers.enable(SELF); }
    this.g.render.scene.add(this.group);
    this.bodyYaw = this.g.player.yaw;
    // A heavy landing drives him down into his knees; the spring brings him back up past standing and settles
    g.bus.on('land', (e) => { this.gait.reset(); if (e.stage > 0.2) this.sinkV = Math.max(this.sinkV, clamp(e.speed / 9, 0.5, 3.4)); });
  }
  /** A real mirror image: the same skinned meshes drawn through a reflection matrix behind an opening. */
  addMirror(z: number, x0: number, x1: number) {
    const root = new Group(); root.matrixAutoUpdate = false; root.matrix.makeScale(1, 1, -1).setPosition(0, 0, 2 * z);
    for (const m of [...this.c.parts, ...this.c.heads]) { const k = (m as SkinnedMesh).clone() as SkinnedMesh; k.layers.set(0); k.castShadow = false; k.frustumCulled = false; if ((m as Mesh).morphTargetInfluences) k.morphTargetInfluences = (m as Mesh).morphTargetInfluences; root.add(k); }
    this.g.render.scene.add(root); this.mirror = { plane: { z, x0, x1 }, root };
  }
  /** Where the visible fists are, in the world. */
  fistsAt() { return ['f31L', 'f31R'].map((n) => new Vector3().setFromMatrixPosition(this.b[n].matrixWorld)); }
  /** A point of the head, in the world. x to his right, y up from the jaw joint, -z ahead. */
  headAt(x: number, y: number, z: number) { const e = this.mark.eyeR, h = this.rest('head'); return V(x, y - 0.034 + e.y - h.y, z + 0.1 + e.z - h.z).applyMatrix4(this.b.head.matrixWorld); }

  private rest(n: string) { return this.at[this.i[n]]; }
  /** Hangs a bone on another one: it keeps its place on the parent and takes its own turn. */
  private hook(n: string, parent: string, q: Quaternion) { const p = this.b[parent]; this.b[n].position.copy(this.rest(n)).sub(this.rest(parent)).applyQuaternion(p.quaternion).add(p.position); this.b[n].quaternion.copy(q); }
  
  private soles = [V(), V()];
  /** Where the soles touch down, for the dark patch under each. */
  solesAt() { this.soles[0].setFromMatrixPosition(this.b.footL.matrixWorld); this.soles[1].setFromMatrixPosition(this.b.footR.matrixWorld); return this.soles; }
/** Where a point of the sculpted pose goes when it rides on a bone. */
  private ride(p: Vector3, n: string) { return vc(p).sub(this.rest(n)).applyQuaternion(this.b[n].quaternion).add(this.b[n].position); 
}

  update(dt: number) {
    const { player: p, scaling: s, transform: t, render, powers: P, input, desktop } = this.g, b = this.b, S = s.scale, u = this.c.uniforms, vr = this.g.vr.active, third = p.thirdPerson && !vr, flying = P.flying, cover = this.cover;
    // Clothes, colours and temper
    u.power.value = s.power; u.shirt.value = t.shirtTear; u.pants.value = t.pantsTear; u.strain.value = t.strain; u.shoes.value = s.power > 1.55 || t.pantsTear > 0.6 ? 1 : 0;
    u.flush.value += ((t.busy ? 0.9 : t.rage * 0.5) - u.flush.value) * damp(3, dt);
    const set = this.g.settings.v, d = P.def; u.tone.value.setHex(d.skin[set.tone] ?? d.skin[1]); u.glow.value.setHex(d.glow); u.time.value += dt; u.suit.value = this.woven; u.pulse.value += ((P.green ? t.rage * 0.2 : P.type === 'steel' ? 0 : 0.3 + P.charge * 2 + (flying ? 0.35 : 0)) - u.pulse.value) * damp(4, dt);
    u.hair.value.setHex(HAIRS[set.hair]); this.c.hair.color.copy(u.hair.value); this.c.shirt.color.setHex(SHIRTS[set.shirt]); this.c.pants.color.setHex(PANTS[set.pants]);
    const hitting = Math.max(p.hands[0].relVel.length(), p.hands[1].relVel.length()) > 5 * S;
    const build = (P.green ? (s.power < 1 ? s.power * 0.58 : 0.58 + (s.power - 1) * 0.42) : { red: 0.58, blue: 0.44, purple: 0.4, green: 1, steel: 0, amber: 0.38, pink: 0.3, bone: 0.5, ice: 0.42 }[P.type] * s.power + (P.type === 'steel' ? this.c.suit.build * smooth(0, 0.6, this.woven) : 0)) + t.strain * 0.08 * Math.min(1, s.power + 0.2) + (cover?.bulk ? (cover.bulk - 1) * 0.35 : 0);
    this.build += (build - this.build) * (dt > 0 ? damp(t.busy ? 40 : 14, dt) : 1); const m = clamp(this.build, 0, 1.1); // 0 the boy, 1 the giant
    this.snarl += (clamp(cover ? 0.75 : t.busy ? 1 : hitting ? 0.9 : t.rage * 0.8 + (s.power - 1) * 0.12, 0, 1) - this.snarl) * damp(hitting ? 14 : 5, dt); this.c.shape(m, this.snarl); u.rage.value = P.green ? clamp(t.rage * 0.8 + (t.busy ? 0.5 : 0), 0, 1) : P.type === 'steel' ? 0 : 0.25 + P.charge * 0.7;
    const dressed = this.woven < 1, plates = this.c.suit.body.visible, cap = this.c.suit.head.visible; for (const o of [this.c.parts, this.c.heads, this.mirror?.root.children ?? []]) for (const q of o) if (q.name === 'shirt') q.visible = dressed && this.woven < 0.92 && u.shirt.value <= 1.03; else if (q.name === 'shoes') q.visible = this.shod && !u.shoes.value; else if (q.name === 'pants') q.visible = this.legs; else if (q.name === 'armor') q.visible = plates; else if (q.name === 'helmet') q.visible = cap; else if (q.name !== 'body') q.visible = !this.sealed; // nothing left to draw
    if (third) render.camera.layers.enable(this.HEAD_LAYER); else render.camera.layers.disable(this.HEAD_LAYER);

    // Which way the trunk faces: it follows the look, and the feet follow the trunk
    const hs = Math.hypot(p.vel.x, p.vel.z), fwdYaw = Math.atan2(-p.gaze.x, -p.gaze.z), dy = wrapAngle(fwdYaw - this.bodyYaw), slack = hs > 0.5 || flying ? 0 : 0.42, was = this.bodyYaw;
    if (Math.abs(dy) > slack) this.bodyYaw += (dy - Math.sign(dy) * slack) * damp(hs > 0.5 ? 12 : 6, dt); if (cover) this.bodyYaw = fwdYaw;
    const cy = Math.cos(this.bodyYaw), sy = Math.sin(this.bodyYaw), f = -sy * p.vel.x - cy * p.vel.z, ground = p.grounded && !flying;
    this.group.position.copy(p.pos); this.group.rotation.y = this.bodyYaw; this.group.scale.setScalar(S); this.group.updateMatrixWorld(true); this.inv.copy(this.group.matrixWorld).invert();
    const yInv = Ry(-this.bodyYaw), hq = yInv.multiply(p.headQuat).normalize(); const headTurn = qc(hq);

    // Slow things: leaning into speed and turns, sinking on a landing, gathering for a leap, breathing with his temper
    const acc = dt > 0 ? clamp((f - this.lastSpeed) / dt / S, -30, 30) : 0; this.lastSpeed = f; this.push += (acc * 0.012 - this.push) * damp(5, dt); const fast = clamp(f / S / 12, -1, 1);
    this.lean += ((ground ? clamp(fast * 0.34 + this.push, -0.22, 0.5) : clamp(f * 0.008, -0.1, 0.3)) - this.lean) * damp(6, dt); this.side += (clamp(wrapAngle(this.bodyYaw - was) / Math.max(dt, 1e-3) * hs / S * 0.02, -0.25, 0.25) - this.side) * damp(5, dt);
    this.tuck += ((p.grounded || p.climbing ? 0 : clamp(p.airTime * 3.5, 0, 1)) - this.tuck) * damp(8, dt); this.gather += ((third ? this.g.jump.charge : 0) - this.gather) * damp(9, dt);
    if (dt > 0) { const h = Math.min(dt, 0.033); this.sinkV += (-this.sink * 120 - this.sinkV * 13) * h; this.sink = clamp(this.sink + this.sinkV * h, -0.05, 0.42); }
    this.breath += dt * (1.35 + s.power * 0.25 + t.rage * 2.2 + (t.busy ? 4 : 0) + clamp(hs / S / 9, 0, 1) * 2); const br = Math.sin(this.breath), deep = (0.011 + 0.008 * m) * (1 + t.rage * 0.9 + (cover ? 0.6 : 0)); this.sway += dt * 0.7;
    const headH = (p.eye.y - p.pos.y) / S / 1.585; this.crouch += (clamp(headH, 0.45, 1.05) - this.crouch) * damp(18, dt); const low = clamp(1 - this.crouch, 0, 0.55), pose = t.pose, up = clamp(this.sink + this.gather * 0.24, 0, 0.45);
    this.gait.update(dt, p.pos.x, p.pos.z, this.bodyYaw, p.vel.x, p.vel.z, S, 0.115 + 0.095 * m + (cover?.wide ?? 0) + Math.abs(pose) * 0.1); const g = this.gait, bob = ground && third ? g.bob() : 0, sw = ground ? g.swing() : 0, runs = g.run;
    this.prone += ((flying ? clamp(f / 26, 0, 1) * 1.25 : 0) - this.prone) * damp(4, dt);

    // Trunk: hips and shoulders turn against each other, and the punch comes from the ground up
    { const F = v3(-sy, 0, -cy), at = (i: number) => (p.hands[i].tracked && !(third && desktop.loose[i]) ? vc(p.hands[i].world).sub(p.eye).dot(F) / S : 0.2); this.twist += (clamp((at(1) - at(0)) * 0.95, -0.7, 0.7) - this.twist) * damp(16, dt); }
    const hunch = 0.1 + 0.12 * m + (cover ? cover.hunch * 0.62 : 0) + Math.max(0, pose) * 0.75 + Math.min(0, pose) * 0.35 + up * 0.9 + low * 0.55, pitch = this.lean * (1 - this.prone * 0.8) + this.prone, idle = ground && hs < 0.3 ? 1 : 0, wsh = Math.sin(this.sway) * 0.02 * idle;
    const hipsQ = Ry(-sw * lerp(0.1, 0.2, runs) + this.twist * 0.25 + (cover ? cover.twist * 0.3 : 0)).multiply(Rz(Math.cos((g.phase - g.duty / 2) * 6.283) * 0.045 * clamp(g.pace, 0, 1) * (ground ? 1 : 0) - this.side * 0.5 + wsh)).multiply(Rx(-pitch * 0.55 - low * 0.35 - up * 0.7 - 0.02));
    const spineQ = Ry(this.twist * 0.55 + sw * 0.05 + (cover ? cover.twist * 0.6 : 0)).multiply(Rz(-this.side - wsh * 0.6)).multiply(Rx(-pitch * 0.8 - hunch * 0.45 - low * 0.25 - up * 0.5 + br * deep * 0.5)), chestQ = Ry(this.twist + sw * lerp(0.13, 0.26, runs) + (cover ? cover.twist : 0)).multiply(Rz(-this.side - wsh)).multiply(Rx(-pitch - hunch * 0.72 + br * deep * 1.3));
    if (t.busy && third) headTurn.premultiply(Rx(-Math.max(0, pose) * 0.6 - Math.min(0, pose) * 0.55)); if (third && !cover) headTurn.multiply(Rx(-0.05 * m));
    const h0 = b.hips; h0.position.set(0, 0, 0); h0.quaternion.copy(hipsQ); this.hook('spine', 'hips', spineQ); this.hook('chest', 'spine', chestQ); this.hook('neck', 'chest', toward(chestQ, headTurn, 0.45)); this.hook('head', 'neck', headTurn);
    // Hips go where the head says they must in first person; seen from outside they ride on the legs
    const eyes = this.ride(v3(0, this.mark.eyeR.y, this.mark.eyeR.z), 'head'), put = v3(), rh = this.rest('hips'), stand = rh.y - 0.02 - 0.035 * m;
    if (third) { put.set(0, stand + bob - up - Math.max(0, pose) * 0.13 - (cover ? 0.05 : 0) + (flying ? 0.1 : 0) - low * 0.9, 0.03 * m + up * 0.25 - this.lean * 0.12); if (this.prone > 0.01) put.set(0, lerp(put.y, 1.2, clamp(this.prone, 0, 1)), 0.55 * Math.sin(this.prone)); }
    else { const e = vc(p.eye).applyMatrix4(this.inv); put.copy(e).sub(eyes); put.z += lerp(0.085, 0.13, m) + this.lean * 0.12; put.y += -0.012 - 0.02 * m; }
    // Never further from the ground than the legs can reach
    if (ground && third) { let top = 9; for (let i = 0; i < 2; i++) if (g.step[i] < 0) { const L = this.legLen() * 0.992, q = vc(g.foot[i]).setY(p.pos.y).applyMatrix4(this.inv), hx = q.x - this.rest('leg' + SIDES[i]).x, hz = q.z - put.z; top = Math.min(top, Math.sqrt(Math.max(0.1, L * L - hx * hx - hz * hz)) + this.rest('footR').y + 0.05 * runs + (rh.y - this.rest('legR').y)); } put.y = Math.min(put.y, top); }
    for (const n of ['hips', 'spine', 'chest', 'neck', 'head']) b[n].position.add(put); b.chest.scale.setScalar(1 + (br * 0.5 + 0.5) * deep * 0.9); this.hook('jaw', 'head', qc(headTurn).multiply(Rx(-this.snarl * (0.05 + 0.035 * br))));

    for (let i = 0; i < 2; i++) this.arm(i, dt, { m, third, vr, chestQ, sw, runs, br, pose, inp: input.hands[i], hs });
    for (let i = 0; i < 2; i++) this.leg(i, m, runs, flying, ground);
    this.group.updateMatrixWorld(true);
    if (this.mirror) { const { x0, x1, z } = this.mirror.plane, e = render.camera.matrixWorld.elements; this.mirror.root.visible = p.pos.distanceTo(v3((x0 + x1) / 2, 0, z)) < 14 && [x0, (x0 + x1) / 2, x1].some((x) => { const dx = x - e[12], dz = z - e[14], l = Math.hypot(dx, dz); return l < 2.5 || -(e[8] * dx + e[10] * dz) > 0.25 * l; }); } // no picture of him when he looks away from the glass
  }
  private legLen() { const h = this.rest('legR'), k = this.rest('shinR'), a = this.rest('footR'); return h.distanceTo(k) + k.distanceTo(a); }

  private arm(i: number, dt: number, o: { m: number; third: boolean; vr: boolean; chestQ: Quaternion; sw: number; runs: number; br: number; pose: number; inp: { grip: number; trigger: number; cast: boolean }; hs: number }) {
    const { player: p, transform: t, scaling: s } = this.g, T = SIDES[i], sg = i ? 1 : -1, b = this.b, S = s.scale, h = p.hands[i], cover = this.cover, m = o.m, n = (x: string) => x + T, R = (x: string) => this.rest(n(x));
    const bArm = vc(R('fore')).sub(R('arm')), bFore = vc(R('hand')).sub(R('fore')), bHinge = vc(bArm).cross(bFore).normalize(), bKnuckle = vc(R('f31')).sub(R('hand')), bAcross = vc(R('f21')).sub(R('f51')), bBack = vc(bAcross).cross(bKnuckle).multiplyScalar(sg).normalize();
    const palm = bKnuckle.length() * 0.62, l1 = bArm.length(), l2 = bFore.length();
    let wrist = vc(h.world).applyMatrix4(this.inv), q = Ry(-this.bodyYaw).multiply(h.quat); const kx = v3(0, -1, 0).applyQuaternion(q), ky = v3(sg, 0, 0).applyQuaternion(q);
    // Arms with nothing to do hang from the shoulders and swing against the legs
    this.free[i] += ((o.third && !cover && this.g.desktop.loose[i] && !t.busy && h.tracked ? 1 : 0) - this.free[i]) * damp(9, dt); const pump = o.sw * sg, w = this.free[i];
    if (w > 0.001) {
      const A = this.ride(R('arm'), 'chest'), air = this.tuck * (1 - this.prone), fly = this.g.powers.flying ? 1 : 0, L = l1 + l2, walk = clamp(o.hs / S / 1.2, 0, 1);
      const a = lerp(0.06 + pump * 0.42 * walk, -0.25 + pump * 1.0, o.runs) + this.gather * -0.9 + air * 0.35, e = lerp(0.32 + 0.16 * m + Math.max(0, pump) * 0.3 * walk, 1.5 + pump * 0.35, o.runs) + air * 0.5, out = 0.1 + 0.13 * m + air * 0.55 + Math.sin(this.breath * 0.5) * 0.01;
      const E = v3(sg * Math.sin(out) * l1, -Math.cos(out) * Math.cos(a) * l1, -Math.sin(a) * l1).add(A), D = v3(-sg * 0.1 * (1 + o.runs), -Math.cos(a + e), -Math.sin(a + e)).normalize(), W = vc(E).addScaledVector(D, l2); if (this.prone > 0.05) { const ahead = i && fly ? 1 : -1; W.lerp(v3(sg * 0.14, 0.12 * ahead, -0.62 * ahead).multiplyScalar(L / 0.54).add(A), clamp(this.prone, 0, 1)); D.lerp(v3(0, 0.05, -ahead), clamp(this.prone, 0, 1)).normalize(); }
      const back = v3(sg * (0.9 - 0.2 * m), 0.1, -0.4 - 0.25 * m).addScaledVector(D, 0); this.hang[i].copy(W); wrist.addScaledVector(kx, -palm).lerp(W, w).addScaledVector(kx, palm); kx.lerp(D, w).normalize(); ky.lerp(back, w).normalize(); wrist.addScaledVector(kx, 0);
      if (w > 0.5) { wrist.copy(vc(h.world).applyMatrix4(this.inv)).addScaledVector(v3(0, -1, 0).applyQuaternion(q), -palm).lerp(W, w).addScaledVector(kx, palm); }
    }
    if (this.g.suit.pose > 0.01 && !o.vr) wrist.lerp(o.third ? v3(sg * 0.5, 1.02, -0.2) : v3(sg * 0.25, 1.42, -0.5), this.g.suit.pose); if (t.busy && !o.vr) { const k = smooth(0, 1, Math.abs(o.pose)); wrist.lerp(o.pose > 0 ? v3(sg * 0.13, 1.08 - o.pose * 0.1, -0.33) : v3(sg * (0.6 + 0.08 * m), 1.2, -0.2), k); }
    if (cover) wrist = v3(cover.hands[i].x * (1 + 0.12 * m), cover.hands[i].y + o.br * 0.012, cover.hands[i].z);
    // The shoulder blade goes along: up with a raised arm, forward with a punch, and a little further when the arm is too short
    const clavQ = qc(o.chestQ), rest = this.ride(R('arm'), 'chest'), to = vc(wrist).sub(rest), far = to.length() / (l1 + l2); to.normalize().applyQuaternion(qc(o.chestQ).invert()); const stretch = clamp((far - 0.8) * 2.2, 0, 1);
    this.raise[i] += (smooth(-0.25, 1, to.y) * 0.42 + stretch * 0.1 * Math.max(0, to.y + 0.2) + o.br * 0.012 + (t.busy ? 0.1 : 0) + 0.04 * this.snarl - this.raise[i]) * damp(20, dt); this.fore[i] += (clamp(-to.z, -0.3, 1) * (0.14 + 0.26 * stretch) - this.fore[i]) * damp(20, dt); clavQ.multiply(Rz(sg * this.raise[i])).multiply(Ry(sg * this.fore[i]));
    this.hook(n('clav'), 'chest', clavQ); const A = this.ride(R('arm'), n('clav'));
    if (cover || (t.busy && !o.vr)) { const E = reach(A, wrist, l1, l2, v3(sg * 0.9, -0.8, 0.45), v3()), out = vc(wrist).sub(E).normalize(); kx.copy(out); ky.set(sg * 0.75, 0.55, -0.1); }
    wrist.addScaledVector(kx, -palm);
    // Elbows hang down and out; they lift as the palm turns over and when the lats are in the way
    const over = clamp(ky.y, -0.4, 1), pole = v3(sg * (0.6 + 0.35 * m + over * 0.55), -0.95 + over * 0.45 + smooth(0.1, 0.6, to.y) * 0.25, 0.42), long = Math.max(1, vc(wrist).sub(A).length() / (l1 + l2) / 0.997), hinge = v3(), E = reach(A, wrist, l1 * long, l2 * long, pole, hinge), d1 = vc(E).sub(A).normalize(), d2 = vc(wrist).sub(E).normalize();
    const armQ = frame(d1, hinge).multiply(frame(bArm, bHinge).invert()), foreQ = frame(d2, hinge).multiply(frame(bFore, bHinge).invert()), handQ = frame(kx, ky).multiply(frame(bKnuckle, bBack).invert());
    const swing = q4().setFromUnitVectors(vc(bArm).normalize().applyQuaternion(clavQ), d1).multiply(clavQ), roll = qc(handQ).multiply(qc(foreQ).invert()), upperQ = toward(swing, armQ, 0.4);
    const bone = (x: string, at: Vector3, r: Quaternion, k = 1) => { b[n(x)].position.copy(at); b[n(x)].quaternion.copy(r); b[n(x)].scale.setScalar(k); };
    bone('arm', A, upperQ); bone('sho', A, toward(clavQ, upperQ, 0.55)); bone('armT', vc(R('armT')).sub(R('arm')).applyQuaternion(armQ).add(A), armQ); const bend = Math.acos(clamp(d1.dot(d2), -1, 1));
    bone('fore', E, spin(roll, d2, 0.12).multiply(foreQ)); bone('elb', E, toward(armQ, foreQ, 0.5), 1 + bend * 0.045); bone('foreT', vc(d2).multiplyScalar(R('foreT').distanceTo(R('fore')) * long).add(E), spin(roll, d2, 0.62).multiply(foreQ)); bone('wri', wrist, toward(spin(roll, d2, 0.9).multiply(foreQ), handQ, 0.5)); bone('hand', wrist, handQ);
    const u = this.c.uniforms.flex.value, tense = smooth(0.35, 1.9, bend) * (0.007 + 0.017 * m) + this.fist[i] * 0.003 * (1 + m); if (i) u.y = tense; else u.x = tense;

    // Fingers close one after another, little finger first, and the thumb locks over them
    const hold = this.g.interact.held(i), quick = h.relVel.length() > 2.5 * S, want = cover ? cover.fists[i] : hold ? (this.g.hammer?.inHand(i) ? 0.9 : 0.62) : Math.max(o.inp.grip, o.inp.trigger * 0.9, quick ? 1 : 0.16, t.busy ? 1 : 0, this.snarl > 0.5 ? 0.9 : 0, !o.vr && !this.g.desktop.relaxed && !o.inp.cast ? 0.95 : 0, w * (0.42 + 0.45 * o.runs + 0.1 * m));
    this.fist[i] += (want - this.fist[i]) * damp(quick ? 30 : 16, dt); this.spread[i] += ((o.inp.cast ? 1 : 0) - this.spread[i]) * damp(12, dt); const c = this.fist[i], back = bBack, fwd = vc(bKnuckle).normalize(), side = vc(back).cross(fwd).multiplyScalar(-sg).normalize(); // side points to the thumb
    for (const k of FINGERS) {
      const c1 = clamp(c * 1.15 - (4 - Math.abs(k - 5)) * 0.03 * (1 - c), 0, 1), dir = vc(R(`f${k}2`)).sub(R(`f${k}1`)).normalize(), hinge1 = vc(back).cross(dir).normalize(), fan = Math.atan2(dir.dot(side), dir.dot(fwd)), q1 = qc(handQ).multiply(axis(back, -sg * fan * (0.6 + 0.4 * c1) + sg * (3.4 - k) * 0.07 * this.spread[i])).multiply(axis(hinge1, 0.06 + c1 * (1.38 + (k - 2) * 0.03)));
      this.hook(`f${k}1${T}`, n('hand'), q1); const q2 = qc(q1).multiply(axis(hinge1, 0.05 + c1 * 1.72)); this.hook(`f${k}2${T}`, `f${k}1${T}`, q2); this.hook(`f${k}3${T}`, `f${k}2${T}`, qc(q2).multiply(axis(hinge1, c1 * 1.12)));
    }
    // The thumb swings out over the palm, then lies across the closed fingers and locks them
    const k = smooth(0.1, 0.9, c), dirOf = (a: string, z: Vector3) => vc(z).sub(R(a)).normalize(), turn = (a: string, z: Vector3, to2: Vector3) => qc(handQ).multiply(q4().slerp(q4().setFromUnitVectors(dirOf(a, z), to2), k)), tip = this.mark['tip1' + T];
    this.hook(n('f11'), n('hand'), turn('f11', R('f12'), v3().addScaledVector(fwd, 0.72).addScaledVector(back, -0.62).addScaledVector(side, 0.32).normalize()));
    const from = this.ride(R('f12'), n('f11')), t1 = R('f12').distanceTo(R('f13')), t2 = R('f13').distanceTo(tip), hi = qc(handQ).invert(), wide = R('f21').distanceTo(R('f31'));
    const goal = vc(b[n('f22')].position).lerp(b[n('f23')].position, 0.5).lerp(vc(b[n('f32')].position).lerp(b[n('f33')].position, 0.5), 0.75).applyQuaternion(hi).addScaledVector(back, -wide * 0.95);
    const base = vc(from).applyQuaternion(hi), kn = reach(base, goal, t1, t2, v3().addScaledVector(side, 1).addScaledVector(back, -0.35).addScaledVector(fwd, 0.35), v3()), e1 = vc(kn).sub(base).normalize(), e2 = vc(goal).sub(kn).normalize();
    this.hook(n('f12'), n('f11'), turn('f12', R('f13'), e1)); this.hook(n('f13'), n('f12'), turn('f13', tip, e2));
  }

  /** How much higher or lower the open ground is under a foot than under the middle of him. Floors and roofs are flat. */
  private slope(f: Vector3) { const { player: p, ground, scaling: s } = this.g; return Math.abs(ground.heightAt(p.pos.x, p.pos.z) - p.pos.y) < 0.12 * s.scale ? clamp(ground.heightAt(f.x, f.z) - p.pos.y, -0.32 * s.scale, 0.32 * s.scale) : 0; }

  private leg(i: number, m: number, runs: number, flying: boolean, ground: boolean) {
    const p = this.g.player, T = SIDES[i], sg = i ? 1 : -1, b = this.b, g = this.gait, n = (x: string) => x + T, R = (x: string) => this.rest(n(x)), H = this.ride(R('leg'), 'hips'), l1 = R('leg').distanceTo(R('shin')), l2 = R('shin').distanceTo(R('foot')), L = l1 + l2, hq = b.hips.quaternion;
    const f = vc(g.foot[i]).setY(p.pos.y).applyMatrix4(this.inv), S = this.g.scaling.scale; let turn = wrapAngle(g.yaw[i] - this.bodyYaw) - sg * (0.12 + 0.12 * m), tip = 0; const rest = R('foot'), ankle = v3(f.x, rest.y + g.up[i] / S + (ground ? this.slope(g.foot[i]) / S : 0), f.z), toe = vc(R('toe')).sub(rest), ball = Math.hypot(toe.x, toe.z);
    // The heel comes up as the body passes over the ball of the foot, and the toe leads on the way down
    if (g.step[i] < 0) { const behind = clamp((ankle.z - H.z - 0.1) * 2.2, 0, 1.15) * clamp(g.pace, 0, 1); tip = -behind; } else { const k = g.step[i]; tip = -lerp(0.9, -0.28, smooth(0, 0.75, k)) * clamp(g.pace, 0, 1) * lerp(0.8, 1.15, runs); if (k > 0.9) tip *= (1 - k) * 10; }
    if (this.tuck > 0.001) { const fall = this.g.player.vel.y < 0 ? 1 : 0, air = v3(H.x + sg * (0.07 + 0.04 * m), H.y - L * (i ? 0.66 : 0.86) - fall * 0.05, H.z + (i ? -0.2 : 0.12)); if (flying) air.copy(v3(sg * (0.03 + 0.03 * m), -(i ? 0.97 : 0.9) * L, (i ? 0.02 : 0.1) + Math.sin(this.breath * 0.9 + i * 2) * 0.02).applyQuaternion(Rx(-this.prone * 1.05)).add(H)); ankle.lerp(air, this.tuck); turn *= 1 - this.tuck; tip = lerp(tip, flying ? -0.75 - this.prone : -0.45, this.tuck); }
    if (tip < 0 && !this.tuck) { const a = -tip; ankle.y += Math.sin(a) * ball * (g.step[i] < 0 ? 1 : 0.4) - (1 - Math.cos(a)) * rest.y; ankle.z -= ((1 - Math.cos(a)) * ball + Math.sin(a) * rest.y) * (g.step[i] < 0 ? 1 : 0); }
    // A foot may trail or lead only as far as the leg can follow: at a sprint the ground runs away faster than any step, and then the foot lets go of it
    if (ground) { const x = ankle.x - H.x, z = ankle.z - H.z, q = Math.hypot(x, z), a = L * 0.5, over = q - a; if (over > 0) { const k = (a + L * 0.22 * (1 - Math.exp(-over / (L * 0.22)))) / q; ankle.x = H.x + x * k; ankle.z = H.z + z * k; } const d = ankle.distanceTo(H); if (d > L * 1.03) ankle.sub(H).multiplyScalar((L * 1.03) / d).add(H); }
    const hinge = v3(), fwd = v3(sg * (0.16 + 0.16 * m) - Math.sin(turn) * 0.6, 0.1, -1), long = Math.max(1, ankle.distanceTo(H) / L / 0.999), K = reach(H, ankle, l1 * (ground ? 1 : long), l2 * (ground ? 1 : long), fwd, hinge), d1 = vc(K).sub(H).normalize(), d2 = vc(ankle).sub(K).normalize(), z = v3(0, 0, -1), b1 = vc(R('shin')).sub(R('leg')), b2 = vc(rest).sub(R('shin')), foot = vc(K).addScaledVector(d2, l2 * long);
    const legQ = frame(d1, hinge).multiply(frame(b1, vc(z).cross(b1)).invert()), shinQ = frame(d2, hinge).multiply(frame(b2, vc(z).cross(b2)).invert()), yaw0 = Math.atan2(-toe.x, -toe.z), footQ = Ry(turn - yaw0).multiply(axis(v3(-toe.z, 0, toe.x).normalize(), 0)); footQ.premultiply(about(Math.cos(turn), 0, -Math.sin(turn), tip));
    const bone = (x: string, at: Vector3, r: Quaternion, k = 1) => { b[n(x)].position.copy(at); b[n(x)].quaternion.copy(r); b[n(x)].scale.setScalar(k); }, bend = Math.acos(clamp(d1.dot(d2), -1, 1));
    bone('leg', H, legQ); bone('hip', H, toward(hq, legQ, 0.5)); bone('shin', K, shinQ); bone('kne', K, toward(legQ, shinQ, 0.5), 1 + bend * 0.05); bone('foot', foot, footQ); this.hook(n('toe'), n('foot'), toward(footQ, Ry(turn - yaw0), g.step[i] < 0 && ground ? 0.9 : 0.25));
  }
}
