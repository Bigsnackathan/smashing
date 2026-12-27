import { Bone, Group, Matrix4, Mesh, Object3D, Quaternion, SkinnedMesh, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { UP, V, clamp, damp, lerp, wrapAngle } from '../core/util';
import { HERO } from '../render/Comic';
import { J, buildCharacter } from './CharacterModel';

import { HAIRS, PANTS, SHIRTS } from '../powers/Powers';

/** Two-bone solve: returns the middle joint, bent toward the pole. */
export function solveJoint(a: Vector3, t: Vector3, l1: number, l2: number, pole: Vector3, out: Vector3) {
  const d = t.clone().sub(a), len = clamp(d.length(), Math.abs(l1 - l2) + 1e-3, l1 + l2 - 1e-3); d.normalize();
  const c = (l1 * l1 + len * len - l2 * l2) / (2 * l1 * len), s = Math.sqrt(Math.max(0, 1 - c * c));
  const p = pole.clone().addScaledVector(d, -pole.dot(d)); if (p.lengthSq() < 1e-6) p.set(0, 0, 1); p.normalize();
  return out.copy(a).addScaledVector(d, l1 * c).addScaledVector(p, l1 * s);
}

/** How far a thumb turns to lie across the knuckles of a closed fist. */
const thumb = (s: number) => new Quaternion().setFromUnitVectors(V(0.075 * s, -0.054, -0.038).normalize(), V(0.06 * s, -0.02, 0.08).normalize());
const THUMB_R = thumb(1), THUMB_L = thumb(-1);
/** The visible hero: procedural posture, gait, arm IK to the real hands, breathing and transformation poses. */
export class Avatar {
  readonly group = new Group();
  private c: ReturnType<typeof buildCharacter>;
  private b: Record<string, Bone>;
  private bodyYaw = 0; private phase = 0; private crouch = 1; private lean = 0; private tuck = 0; private prone = 0; private breath = 0; private impact = 0; private twist = 0;
  private fist = [0, 0];
  readonly HEAD_LAYER = 5;
  /** The pose struck on the start page: where each fist goes in body space, how far he hunches and turns. */
  cover: { hands: [Vector3, Vector3]; fists: [number, number]; hunch: number; twist: number; wide: number; bulk?: number } | null = null;
  mirror: { plane: { z: number; x0: number; x1: number }; root: Group } | null = null;
  private inv = new Matrix4();

  constructor(private g: Game) {
    this.c = buildCharacter(!g.perf.tier);
    this.b = this.c.rig.bones;
    this.group.add(this.c.rig.bones.hips);
    for (const m of [...this.c.parts, ...this.c.heads]) this.g.render.scene.add(m);
    for (const h of this.c.heads) h.layers.set(this.HEAD_LAYER); for (const m of [...this.c.parts, ...this.c.heads]) m.layers.enable(HERO);
    this.g.render.scene.add(this.group);
    this.bodyYaw = this.g.player.yaw;
    g.bus.on('land', (e) => { if (e.stage > 0.4) this.impact = Math.max(this.impact, clamp(e.speed / 26, 0, 1)); });
  }
  /** A real mirror image: the same skinned meshes drawn through a reflection matrix behind an opening. */
  addMirror(z: number, x0: number, x1: number) {
    const root = new Group(); root.matrixAutoUpdate = false; root.matrix.makeScale(1, 1, -1).setPosition(0, 0, 2 * z);
    for (const m of [...this.c.parts, ...this.c.heads]) { const k = (m as SkinnedMesh).clone() as SkinnedMesh; k.layers.set(0); k.castShadow = false; k.frustumCulled = false; k.morphTargetInfluences = (m as Mesh).morphTargetInfluences; root.add(k); }
    this.g.render.scene.add(root); this.mirror = { plane: { z, x0, x1 }, root };
  }

  private setWorld(bone: Bone, q: Quaternion) { // q is in avatar space
    const p = new Quaternion(); let o: Object3D | null = bone.parent; const chain: Object3D[] = [];
    while (o && o !== this.group) { chain.push(o); o = o.parent; }
    for (let i = chain.length - 1; i >= 0; i--) p.multiply(chain[i].quaternion);
    bone.quaternion.copy(p.invert().multiply(q));
  }
  private jointPos(name: string) { return new Vector3().setFromMatrixPosition(this.b[name].matrixWorld).applyMatrix4(this.inv); }
  private basis(x: Vector3, y: Vector3) { const z = x.clone().cross(y).normalize(), y2 = z.clone().cross(x).normalize(); return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y2, z)); }

  /** Where the visible fists are, in the world. */
  fistsAt() { return ['handL', 'handR'].map((n) => new Vector3().setFromMatrixPosition(this.b[n].matrixWorld)); }

  /** A point of the head, in the world. x to his right, y up from the jaw joint, -z ahead. */
  private soles = [V(), V()];
  /** Where the soles touch down, for the dark patch under each. */
  solesAt() { this.soles[0].setFromMatrixPosition(this.b.footL.matrixWorld); this.soles[1].setFromMatrixPosition(this.b.footR.matrixWorld); return this.soles; }
  headAt(x: number, y: number, z: number) { return V(x, y, z).applyMatrix4(this.b.head.matrixWorld); }

  update(dt: number) {
    const { player: p, scaling: s, transform: t, render } = this.g, b = this.b, S = s.scale;
    const u = this.c.uniforms;
    u.power.value = s.power; u.shirt.value = t.shirtTear; u.pants.value = t.pantsTear; u.strain.value = t.strain; u.shoes.value = s.power > 1.55 || t.pantsTear > 0.6 ? 1 : 0;
    u.flush.value += ((t.busy ? 0.9 : t.rage * 0.35) - u.flush.value) * damp(3, dt);
    const P = this.g.powers, v = this.g.settings.v, d = P.def; u.tone.value.setHex(d.skin[v.tone] ?? d.skin[1]); u.glow.value.setHex(d.glow); u.time.value += dt; u.pulse.value += ((P.green ? t.rage * 0.2 : 0.3 + P.charge * 2 + (P.flying ? 0.35 : 0)) - u.pulse.value) * damp(4, dt); this.c.hair.color.setHex(HAIRS[v.hair]); this.c.shirt.color.setHex(SHIRTS[v.shirt]); this.c.pants.color.setHex(PANTS[v.pants]);
    const muscle = clamp(s.power * (P.green ? 1 : 0.6) * 0.52 + (s.power > 1 ? (s.power - 1) * -0.04 : 0), 0, 1) + t.strain * 0.07 * Math.min(1, s.power + 0.2);
    for (const m of [...this.c.parts, ...this.c.heads]) if (m.morphTargetInfluences?.length) m.morphTargetInfluences[0] = muscle * (this.cover?.bulk ?? 1);
    for (const o of [this.c.parts, this.mirror?.root.children ?? []]) for (const m of o) if (m.name === 'shirt') m.visible = u.shirt.value <= 1.05; else if (m.name === 'shoes') m.visible = !u.shoes.value; // nothing left to draw
    const third = p.thirdPerson && !this.g.vr.active;
    if (third) render.camera.layers.enable(this.HEAD_LAYER); else render.camera.layers.disable(this.HEAD_LAYER);

    // Trunk
    const fwdYaw = Math.atan2(-p.gaze.x, -p.gaze.z), hs = Math.hypot(p.vel.x, p.vel.z);
    const dy = wrapAngle(fwdYaw - this.bodyYaw), slack = hs > 0.5 ? 0 : 0.45;
    if (Math.abs(dy) > slack) this.bodyYaw += (dy - Math.sign(dy) * slack) * damp(hs > 0.5 ? 12 : 7, dt);
    const headH = (p.eye.y - p.pos.y) / S / 1.585;
    // Seen from outside, heavy landings sink deep and take a moment to push back up from
    this.impact = Math.max(0, this.impact - dt * 1.25); const sink = third ? Math.sin(Math.min(1, this.impact * 1.3) * 1.57) * 0.42 : 0;
    this.crouch += (clamp(headH - sink, 0.45, 1.05) - this.crouch) * damp(18, dt);
    const f = -Math.sin(this.bodyYaw) * p.vel.x - Math.cos(this.bodyYaw) * p.vel.z; // forward speed
    this.lean += (clamp(f * 0.012, -0.12, 0.42) * (p.grounded ? 1 : 0.6) - this.lean) * damp(6, dt);
    this.tuck += ((p.grounded || p.climbing ? 0 : clamp(p.airTime * 3, 0, 1)) - this.tuck) * damp(8, dt);
    this.breath += dt * (1.3 + s.power * 0.4 + t.rage * 2 + (t.busy ? 4 : 0));
    const pose = t.pose, bend = clamp(1 - this.crouch, 0, 0.5) * 1.5, br = Math.sin(this.breath) * 0.02 * (1 + s.power * 0.6);
    this.group.position.copy(p.pos); this.group.rotation.y = this.bodyYaw; this.group.scale.setScalar(S);
    const back = third ? 0 : 0.1 + this.lean * 0.25;
    // Keep the neck under the tracked head
    const headOff = V(p.eye.x - p.pos.x, 0, p.eye.z - p.pos.z).divideScalar(S).applyAxisAngle(UP, -this.bodyYaw);
    const drop = pose > 0 ? pose * 0.12 : 0;
    b.hips.position.set(headOff.x, J.hips[1] * lerp(1, this.crouch, 0.95) - drop - 0.012, headOff.z + back + bend * 0.12);
    // In flight the body trails behind the head instead of standing under it
    this.prone += ((this.g.powers.flying ? clamp(f / 30, 0, 1) * 1.25 : 0) - this.prone) * damp(4, dt);
    if (this.prone > 0.01) { const l = 0.655, y = (p.eye.y - p.pos.y) / S - 0.03; b.hips.position.set(headOff.x, y - Math.cos(this.prone) * l, headOff.z + back + Math.sin(this.prone) * l); }
    const Rx = (a: number) => new Quaternion().setFromAxisAngle(V(1, 0, 0), a);
    b.hips.quaternion.copy(Rx(-this.lean * 0.5 * (1 - this.prone) - bend * 0.35 - pose * 0.1 - this.prone));
    b.spine.quaternion.copy(Rx(-this.lean * 0.4 - bend * 0.3 - pose * 0.3 + br));
    // The shoulders follow the fists: a punch comes from the hips up
    { const fwd = V(-Math.sin(this.bodyYaw), 0, -Math.cos(this.bodyYaw)), reach = (i: number) => (p.hands[i].tracked ? p.hands[i].world.clone().sub(p.eye).dot(fwd) / S : 0); this.twist += (clamp((reach(1) - reach(0)) * 0.95 + Math.sin(this.phase) * 0.12 * clamp(hs / 4, 0, 1), -0.6, 0.6) - this.twist) * damp(16, dt); }
    const Ry = (a: number) => new Quaternion().setFromAxisAngle(UP, a);
    b.spine.quaternion.premultiply(Ry(this.twist * 0.4));
    b.chest.quaternion.copy(Ry(this.twist * 0.6)).multiply(Rx(-this.lean * 0.2 + bend * 0.1 - pose * 0.32 - br));
    if (this.cover) { b.spine.quaternion.multiply(Rx(-this.cover.hunch * 0.5)); b.chest.quaternion.premultiply(Ry(this.cover.twist)).multiply(Rx(-this.cover.hunch * 0.5)); }
    b.chest.scale.setScalar(1 + br * 0.5); b.neck.quaternion.identity();
    b.hips.updateMatrixWorld(true); this.group.updateMatrixWorld(true); this.inv.copy(this.group.matrixWorld).invert();
    const yInv = new Quaternion().setFromAxisAngle(UP, -this.bodyYaw), hq = yInv.clone().multiply(p.headQuat);
    if (t.busy && third) hq.premultiply(Rx(-pose * 0.55));
    this.setWorld(b.neck, new Quaternion().slerp(hq, 0.4)); this.setWorld(b.head, hq);

    // Arms
    for (let i = 0; i < 2; i++) {
      const T = i ? 'R' : 'L', sg = i ? 1 : -1, h = p.hands[i], A = this.jointPos('arm' + T), l1 = 0.26, l2 = 0.25;
      let target = h.world.clone().applyMatrix4(this.inv), q = yInv.clone().multiply(h.quat);
      if (t.busy && !this.g.vr.active) { // transformation pose: arms fold in, then burst outwards
        const k = Math.abs(pose), to = pose > 0 ? V(sg * 0.12, 1.12 - drop, -0.3) : V(sg * 0.55, 1.28, -0.16);
        target = target.lerp(to, smoothK(k));
      }
      if (this.cover) { target = this.cover.hands[i].clone().add(V(0, br * 0.5, 0)); const out = target.clone().sub(solveJoint(A, target, l1, l2, V(sg * 0.75, -0.9, 0.5), V())).normalize(); q = new Quaternion().setFromUnitVectors(V(0, -1, 0), out); }
      const dir = i ? 1 : -1, gx = V(0, -1, 0).applyQuaternion(q), gy = V(dir, 0, 0).applyQuaternion(q); // knuckles, back of hand
      const wrist = target.clone().addScaledVector(gx, -0.055);
      const E = solveJoint(A, wrist, l1, l2, V(sg * 0.75, -0.9, 0.5), V());
      const d1 = E.clone().sub(A).normalize(), d2 = wrist.clone().sub(E).normalize(), n = d1.clone().cross(d2); if (n.lengthSq() < 1e-6) n.set(0, sg, 0); n.normalize().multiplyScalar(1);
      this.setWorld(b['arm' + T], this.basis(d1.clone().multiplyScalar(sg), n.clone().multiplyScalar(sg)));
      const fy = n.clone().multiplyScalar(sg).lerp(gy, 0.5).normalize();
      this.setWorld(b['fore' + T], this.basis(d2.clone().multiplyScalar(sg), fy));
      this.setWorld(b['hand' + T], this.basis(gx.clone().multiplyScalar(sg), gy));
      b['arm' + T].updateMatrixWorld(true);
      b['hand' + T].position.copy(b['fore' + T].worldToLocal(wrist.clone().applyMatrix4(this.group.matrixWorld)));
      const inp = this.g.input.hands[i], hold = this.g.interact.held(i), want = hold ? 0.62 : Math.max(inp.grip, inp.trigger * 0.9, h.relVel.length() > 2.5 * S ? 1 : 0.18, t.busy ? 1 : 0, !this.g.vr.active && !this.g.desktop.relaxed && !this.g.input.hands[i].cast ? 0.95 : 0);
      this.fist[i] += ((this.cover?.fists[i] ?? want) - this.fist[i]) * damp(18, dt);
      const c = this.fist[i], Rz = (a: number) => new Quaternion().setFromAxisAngle(V(0, 0, 1), a);
      b['fing' + T].quaternion.copy(Rz(-sg * c * 1.55)); b['tip' + T].quaternion.copy(Rz(-sg * c * 1.7)); b['thumb' + T].quaternion.identity().slerp(sg > 0 ? THUMB_R : THUMB_L, c);
    }

    // Legs: distance-driven gait, planted feet, tucked in the air
    const stride = clamp(0.32 + hs * 0.05 / S, 0.3, 0.85), moving = clamp(hs / 1.2, 0, 1) * (p.grounded ? 1 : 0);
    this.phase += (hs * dt) / (stride * S * 4) * Math.PI * 2;
    const vx = Math.cos(-this.bodyYaw) * p.vel.x + Math.sin(-this.bodyYaw) * p.vel.z, mvx = hs > 0.1 ? vx / hs : 0, mvf = hs > 0.1 ? f / hs : 0;
    const run = clamp((hs - 3 * S) / 8, 0, 1);
    for (let i = 0; i < 2; i++) {
      const T = i ? 'R' : 'L', sg = i ? 1 : -1, H = this.jointPos('leg' + T), ph = this.phase + (i ? Math.PI : 0), sw = Math.sin(ph), lift = Math.max(0, Math.cos(ph));
      const foot = V(H.x + sg * (0.015 + s.power * 0.035) + mvx * sw * stride * moving, 0.085 + lift * lerp(0.09, 0.38, run) * moving, b.hips.position.z * 0.8 - mvf * sw * stride * moving - 0.01);
      const wide = Math.abs(pose) * 0.1 + (this.cover?.wide ?? 0); foot.x += sg * wide;
      foot.lerp(V(H.x + sg * 0.04, H.y - (i ? 0.52 : 0.68), H.z + (i ? -0.16 : 0.2)), this.tuck * (this.g.powers.flying ? 0 : 1)); if (this.g.powers.flying) foot.copy(V(H.x + sg * 0.03, H.y - Math.cos(this.prone) * (i ? 0.78 : 0.7), H.z + Math.sin(this.prone) * 0.78 + 0.1 + Math.sin(this.breath * 1.3 + i) * 0.03));
      const K = solveJoint(H, foot, 0.41, 0.407, V(sg * 0.12, 0.1, -1), V());
      const legQ = (d: Vector3) => { const X = d.clone().cross(V(0, 0, -1)); X.negate(); if (X.lengthSq() < 1e-5) X.set(1, 0, 0); X.normalize(); if (X.x < 0) X.negate(); const Yy = d.clone().negate(), Z = X.clone().cross(Yy).normalize(); return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(Yy.clone().cross(Z).normalize(), Yy, Z)); };
      this.setWorld(b['leg' + T], legQ(K.clone().sub(H).normalize())); this.setWorld(b['shin' + T], legQ(foot.clone().sub(K).normalize()));
      this.setWorld(b['foot' + T], Rx(-sw * 0.35 * moving * (0.4 + run) - this.tuck * 0.7));
    }
    this.group.updateMatrixWorld(true);
    if (this.mirror) this.mirror.root.visible = p.pos.distanceTo(V((this.mirror.plane.x0 + this.mirror.plane.x1) / 2, 0, this.mirror.plane.z)) < 14;
  }
}
const smoothK = (k: number) => k * k * (3 - 2 * k);
