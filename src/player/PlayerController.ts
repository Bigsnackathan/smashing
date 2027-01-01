import { Euler, Quaternion, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { RAPIER, GROUPS, G, query, type Body, type Collider } from '../physics/PhysicsSystem';
import { UP, V, damp } from '../core/util';
import { Walk, Knees, Rise, weight, Shove } from './Walk';
import { HandTrack, Lean } from './Tracking';
import { SEA, WRAP } from '../world/Atlas';

export interface Hand {
  world: Vector3; prev: Vector3; quat: Quaternion; vel: Vector3; relVel: Vector3; radius: number; body: Body; tracked: boolean;
  /** Where the hand points, in the world. */
  aim: Vector3;
  /** Best swing of the last moment: what a throw is made of. People open their fingers just after the arm has slowed down. */
  swing: Vector3;
}
/** The last few frames of one hand, in a ring. */
interface Motion { v: Vector3[]; t: number[]; i: number }
const RING = 16, SWING = 0.13;

/** A giant shrugs off what would floor a man. */
const s0 = (g: Game) => (g.powers.type === 'bone' ? Math.max(0.8, g.scaling.scale) : 1);
const NOTURN = { x: 0, y: 0, z: 0, w: 1 };
/** Body of the player: capsule movement, gravity, room-scale tracking, hands and the camera rig. */
export class PlayerController {
  pos = V(); vel = V(); yaw = 0;
  grounded = true; airTime = 0;
  /** Vertical speed of the most recent touchdown. */
  private body!: Body; private col!: Collider; private kcc!: RAPIER.KinematicCharacterController;
  private capsH = 0;
  readonly hands: Hand[] = []; private motion: Motion[] = [];
  readonly eye = V(); readonly gaze = V(0, 0, -1); readonly headQuat = new Quaternion();
  private headLocal = V(); private prevHead: Vector3 | null = null;
  thirdPerson = false;
  climbing = false;
  /** Set while something far heavier than him pushes him along: his feet slide at its speed. */
  shoved: Vector3 | null = null;
  health = 100; hurtFlash = 0; private lastHurt = 0; downed = 0;
  shake = 0; private wet = 0;
  private stepDist = 0;
  /** Set by collisions with walls this frame: how much speed was lost. */
  bumped = V();
  /** Counts how often the body was put somewhere else, so nothing mistakes that for speed. */
  warps = 0;
  /** Smooth artificial turning of this frame, in radians per second. */
  turnRate = 0;
  private lean = new Lean(); private gait = new Walk(); private knees = new Knees(); private rise = new Rise(); private shove = new Shove(); private pushed = { x: 0, z: 0 }; private tracks = [new HandTrack(), new HandTrack()]; private wasVr = false; private follow = { x: 0, z: 0 }; private heading = 0;

  constructor(private g: Game) {}

  init(x: number, z: number, yaw: number) {
    const p = this.g.phys;
    this.pos.set(x, 0.05, z); this.yaw = yaw; this.g.desktop.yaw = yaw;
    this.body = p.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, 1, z));
    this.kcc = p.world.createCharacterController(0.03);
    this.kcc.setApplyImpulsesToDynamicBodies(true);
    this.kcc.enableSnapToGround(0.35);
    this.rebuildCapsule();
    for (let i = 0; i < 2; i++) {
      const b = p.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, 1, z));
      p.own(p.world.createCollider(RAPIER.ColliderDesc.ball(0.09).setCollisionGroups(GROUPS.hand), b), { type: 'hand', ref: i });
      this.hands.push({ world: V(x, 1, z), prev: V(x, 1, z), quat: new Quaternion(), vel: V(), relVel: V(), radius: 0.09, body: b, tracked: true, aim: V(0, 0, -1), swing: V() });
      this.motion.push({ v: Array.from({ length: RING }, () => V()), t: new Array(RING).fill(1), i: 0 });
    }
  }
  private rebuildCapsule() {
    const s = this.g.scaling, h = s.height, r = s.radius;
    if (Math.abs(h - this.capsH) < 0.02) return;
    this.capsH = h;
    const p = this.g.phys;
    if (this.col) p.removeCollider(this.col);
    this.col = p.own(p.world.createCollider(RAPIER.ColliderDesc.capsule(h / 2 - r, r).setCollisionGroups(GROUPS.player), this.body), { type: 'player', ref: this });
    for (const hd of this.hands) { hd.radius = 0.085 * s.scale * (1 + s.power * 0.12); hd.body.collider(0).setRadius(hd.radius); }
    this.kcc.enableAutostep(0.4 * s.scale, 0.15, true);
    this.kcc.setCharacterMass(s.mass);
    this.place(); // a taller capsule has a higher middle: left where it was, its feet would be in the road
  }
  /** Moves the capsule at once, so that queries before the next physics step already find it here. */
  private place() { this.body.setTranslation({ x: this.pos.x, y: this.pos.y + this.capsH / 2, z: this.pos.z }, true); }

  /** What he carries comes along, and nothing he was hanging from does. */
  teleport(x: number, y: number, z: number) {
    this.g.combat?.hush(); const by = V(x, y, z).sub(this.pos);
    this.pos.set(x, y, z); this.vel.set(0, 0, 0); this.prevHead = null; this.warps++; this.lean.clear(); this.knees.clear(); this.rise.clear(); this.shove.clear(); this.sunk = this.jam = 0; this.airTime = 0; this.place();
    this.bring(by);
  }
  /** Hands and whatever they hold make the same jump as the body. */
  private bring(by: Vector3) { for (const h of this.hands) { h.world.add(by); h.prev.copy(h.world); h.body.setTranslation(h.world, true); } this.g.interact.shift(by); }

  private tmp = V(); private wish = V(); private yq = new Quaternion(); private eu = new Euler(0, 0, 0, 'YXZ');

  /** dt is the player's own time step, which slows less than the world in slow motion. */
  update(dt: number, raw: number) {
    const { input: inp, scaling: s, phys } = this.g, vr = this.g.vr.active, cam = this.g.render.camera, rig = this.g.render.rig;
    this.rebuildCapsule();
    if (inp.recalibrate && vr && cam.position.y >= 0.4) { s.calibrate(cam.position.y); this.g.bus.emit('toast', { text: 'Height calibrated' }); }
    if (inp.thirdPerson && !vr) this.thirdPerson = !this.thirdPerson;
    if (this.downed > 0) { this.downed -= raw; if (this.downed <= 0) this.wake(); }

    // Putting the headset on or taking it off keeps the way you face
    if (vr !== this.wasVr) { this.wasVr = vr; const e = this.eu.setFromQuaternion(cam.quaternion).y; if (vr) this.yaw -= e; else { this.yaw += this.heading; this.g.desktop.yaw = this.yaw; } this.prevHead = null; this.lean.clear(); this.turnRate = 0; for (const h of inp.hands) h.fresh = true; }
    // Turning. The rig hangs from the head, so the head is what it turns around
    if (vr) { this.turnRate += (inp.turn * 2.2 - this.turnRate) * damp(inp.turn ? 12 : 18, raw); if (!inp.turn && Math.abs(this.turnRate) < 0.02) this.turnRate = 0; this.yaw -= inp.snap * (Math.PI / 6) + this.turnRate * raw; } else { this.yaw = this.g.desktop.yaw; this.turnRate = 0; }
    this.yq.setFromAxisAngle(UP, this.yaw);

    // Head in tracking space
    if (vr) this.headLocal.copy(cam.position); else this.headLocal.set(0, 1.585, 0);
    const S = s.rigScale;
    // Physical steps take the feet along. A leap of the tracking itself, such as a recentre, is not a step
    const step = this.tmp.set(0, 0, 0);
    if (this.prevHead) { step.copy(this.headLocal).sub(this.prevHead); step.y = 0; if (inp.recentred || step.length() > (inp.resumed ? 3 : Math.max(0.15, inp.poseDt * 8))) step.set(0, 0, 0); step.multiplyScalar(S).applyQuaternion(this.yq); }
    this.prevHead = (this.prevHead ?? V()).copy(this.headLocal);

    // Wanted velocity relative to the view. Straight up or down the view has no heading, so the last one stays
    this.eu.setFromQuaternion(cam.quaternion); if (Math.abs(this.eu.x) < 1.35) this.heading = this.eu.y;
    const heading = this.yaw + (vr ? this.heading : 0);
    const cos = Math.cos(heading), sin = Math.sin(heading);
    const mx = this.downed > 0 ? 0 : inp.move.x, my = this.downed > 0 ? 0 : inp.move.y;
    this.wish.set(mx * cos - my * sin, 0, -mx * sin - my * cos);
    const own = this.g.powers.drive(dt, raw, this.wish);
    const target = this.g.speed.targetSpeed(this.wish.length());
    if (own || !this.grounded || dt <= 0) this.gait.follow(this.vel);
    else this.gait.step(this.vel, this.wish.x * target, this.wish.z * target, weight(s.power, this.g.speed.on), dt);
    if (!own && !this.grounded && this.wish.lengthSq() > 0.01) {
      const k = damp(1.1, dt), keep = Math.hypot(this.vel.x, this.vel.z) > target;
      if (!keep) { this.vel.x += (this.wish.x * target - this.vel.x) * k; this.vel.z += (this.wish.z * target - this.vel.z) * k; }
      else { // in a leap the stick bends the path, it is not an engine: without this, holding it sped a long flight up without end
        const was = Math.hypot(this.vel.x, this.vel.z); this.vel.x += this.wish.x * 32 * dt; this.vel.z += this.wish.z * 32 * dt; const over = was / Math.hypot(this.vel.x, this.vel.z); if (over < 1) { this.vel.x *= over; this.vel.z *= over; }
      }
    }
    if (this.shoved) { this.vel.x = this.shoved.x; this.vel.z = this.shoved.z; }
    const vy0 = this.vel.y; if (this.climbing) this.vel.set(0, 0, 0); else if (!own) this.vel.y = Math.max(-190, this.vel.y - this.g.jump.gravity * dt);

    // Collide and slide
    this.g.speed.smashThrough(dt);
    const f = this.follow; this.lean.ask(step.x, step.z, vr ? s.radius * 0.45 : 0, Math.hypot(this.vel.x, this.vel.z) > 0.3, raw, f);
    const want = V(this.vel.x * dt + f.x, (this.climbing ? 0 : vy0 + this.vel.y) * 0.5 * dt, this.vel.z * dt + f.z).add(this.g.interact.climbDelta); // half way between old and new speed, so a leap is as high at 72 frames as at 120
    const all = G.STATIC | G.BLOCK | (s.power < 1.5 && !this.g.powers.kit?.through ? G.PROP : 0), solid = this.jam < 1 ? all : all & ~G.PROP;
    const { world } = phys, step0 = world.timestep; world.timestep = Math.max(1e-4, dt); // it pushes things at his speed, and works that out from the world's last step: in a held moment that was eight times too short
    this.kcc.computeColliderMovement(this.col, want, undefined, query(solid), (c) => !this.g.interact.isHeld(c)); world.timestep = step0;
    const got = V().copy(this.kcc.computedMovement() as Vector3), was = this.grounded, vy = this.vel.y;
    this.grounded = this.kcc.computedGrounded() && this.vel.y <= 0.5;
    // On flat ground the solver sometimes returns almost no movement although nothing is in the way
    const wl = Math.hypot(want.x, want.z);
    if (wl > 0.02 && Math.hypot(got.x, got.z) < wl * 0.8) {
      let wall = false;
      for (let i = 0; i < this.kcc.numComputedCollisions(); i++) if (Math.abs(this.kcc.computedCollision(i)!.normal1.y) < 0.6) wall = true;
      if (!wall) {
        const d = V(want.x / wl, 0, want.z / wl), h = phys.sweep(this.pos.clone().setY(this.pos.y + this.capsH * 0.55), d, s.radius, wl + 0.05, solid);
        const go = h && !(h.owner?.type === 'prop' && h.owner.ref.held) ? Math.max(0, h.t - 0.05) : wl; got.x = d.x * go; got.z = d.z * go;
        const y = this.g.ground.heightAt(this.pos.x + got.x, this.pos.z + got.z) + 0.03; if (this.pos.y + got.y < y && this.pos.y > y - 1) got.y = y - this.pos.y;
      }
    }
    const y0 = this.pos.y, w0 = this.warps; this.pos.x += got.x; this.pos.y += got.y; this.pos.z += got.z; const y1 = this.pos.y;
    this.free(all, raw, (wl > 0.4 * raw || this.wish.lengthSq() > 0.09) && Math.hypot(got.x, got.z) < Math.max(wl * 0.1, 1e-4)); // held still, his speed never builds up, so what counts is that he wants to walk
    let lifted = this.pos.y - y1; const back = this.lean.settle(f.x, f.z, want.x - got.x, want.z - got.z, s.radius * 0.8), fx = f.x * (1 - back), fz = f.z * (1 - back);
    if (dt > 0 && !this.climbing) { // what stopped the stick slows you down, what stopped your own step does not
      const lx = Math.abs(want.x - got.x), lz = Math.abs(want.z - got.z);
      if (lx > Math.abs(want.x) * 0.5 + 1e-4 && Math.abs(this.vel.x) > 1e-3) this.vel.x = ((got.x - fx) / dt) * 0.8;
      if (lz > Math.abs(want.z) * 0.5 + 1e-4 && Math.abs(this.vel.z) > 1e-3) this.vel.z = ((got.z - fz) / dt) * 0.8;
      if (want.y > 0 && got.y < want.y * 0.4) this.vel.y = Math.min(this.vel.y, 0);
    }
    if (this.grounded && !(own && this.vel.y > 0)) {
      const through = !was && vy < -3 ? this.g.jump.landed(-vy) : 0;
      if (through) { this.vel.y = -through; this.grounded = false; } else this.vel.y = Math.max(this.vel.y, -2); this.airTime = 0;
    } else this.airTime += dt;
    // World limits, water you can wade and sprint across, and no way to fall out
    // No walls: far out over the open sea you come round to the other side
    for (const k of ['x', 'z'] as const) if (Math.abs(this.pos[k]) > WRAP) { const by = V(); by[k] = -Math.sign(this.pos[k]) * WRAP * 2; this.pos.add(by); this.place(); this.bring(by); }
    const floor = this.g.terrain.base(this.pos.x, this.pos.z), fast = this.g.speed.on && Math.hypot(this.vel.x, this.vel.z) > 13, surf = SEA - (fast ? 0.1 : s.height * 0.55);
    if (floor < SEA - s.height * 0.55 && this.pos.y < surf) {
      if (this.vel.y < -6) { this.g.fx.splash(this.pos.clone().setY(SEA), 2 + s.power * 2); this.g.bus.emit('splash', { p: this.pos.clone(), size: 2 + s.power * 2 }); }
      this.pos.y += (surf - this.pos.y) * damp(9, dt); this.vel.y = Math.max(this.vel.y, 0); this.grounded = true; this.airTime = 0; this.wet += raw;
      if (!fast) { this.vel.x *= Math.exp(-1.2 * dt); this.vel.z *= Math.exp(-1.2 * dt); }
      if (fast && Math.random() < 0.5) this.g.fx.dust(this.pos.clone(), 1, 1.4, V(0, 1.6, 0), 'glass', 0xe8f2f6, 0.6);
      if (this.wet > 6 && s.power < 0.5) { this.wet = 0; const q = this.g.shore(this.pos); this.teleport(q.x, q.y, q.z); this.g.bus.emit('toast', { text: 'BACK ON DRY LAND' }); }
    } else { if (floor > SEA) this.wet = 0; const y = this.pos.y; this.surface(raw); lifted += this.pos.y - y; }
    this.body.setNextKinematicTranslation({ x: this.pos.x, y: this.pos.y + this.capsH / 2, z: this.pos.z });

    // Footsteps
    const hs = Math.hypot(this.vel.x, this.vel.z);
    if (this.grounded && hs > 0.6) {
      this.stepDist += hs * dt;
      const stride = (0.75 + hs * 0.16) * s.scale;
      if (this.stepDist > stride) { this.stepDist = 0; this.g.bus.emit('footstep', { p: this.pos.clone(), stage: s.power, speed: hs }); }
    }
    // Recovery
    this.lastHurt += raw; this.hurtFlash = Math.max(0, this.hurtFlash - raw * 2.2);
    if (this.lastHurt > 4 && this.downed <= 0) this.health = Math.min(100, this.health + raw * 14);

    // Rig: the head stays above the capsule, scale grows from the feet
    rig.scale.setScalar(S); rig.quaternion.copy(this.yq);
    this.tmp.set(this.headLocal.x, 0, this.headLocal.z).multiplyScalar(S).applyQuaternion(this.yq);
    if (was && this.grounded && !own) lifted += Math.max(0, got.y - 0.3 * S - Math.hypot(got.x, got.z) * 1.2); // a step up broken ground, higher than knees can take and steeper than any slope he runs up
    const same = this.warps === w0, knee = vr ? this.knees.update(this.pos.y - y0 - lifted, was && this.grounded && !own && same, 0.3 * S, raw) + this.rise.update(same ? lifted : 0, s.height * 0.5, S, raw) : 0;
    if (vr && same) this.shove.update(this.pushed.x, this.pushed.z, 0.9 * S, S, raw); else this.shove.clear();
    rig.position.set(this.pos.x + this.lean.x + this.shove.x - this.tmp.x, this.pos.y + s.lift * S + knee, this.pos.z + this.lean.z + this.shove.z - this.tmp.z);
    if (!vr) {
      this.g.desktop.quat(cam.quaternion);
      cam.position.set(0, 1.585, 0);
    }
    rig.updateMatrixWorld(true);
    this.eye.copy(vr ? this.headLocal : cam.position).applyMatrix4(rig.matrixWorld);
    this.headQuat.copy(this.yq).multiply(cam.quaternion);
    this.gaze.set(0, 0, -1).applyQuaternion(this.headQuat);
    if (!vr && this.thirdPerson) {
      const back = V(0.55, 0.35, 3.1).multiplyScalar(1).applyQuaternion(cam.quaternion), dir = back.clone().multiplyScalar(S).applyQuaternion(this.yq);
      const h = phys.ray(this.eye, dir.clone().normalize(), dir.length(), G.STATIC);
      cam.position.addScaledVector(back, h ? Math.max(0.15, (h.t / dir.length()) * 0.92) : 1);
      cam.updateMatrixWorld(true);
    }
    if (!vr && this.shake > 0.001) { // desktop only: camera shake is never applied to a tracked head
      cam.position.x += (Math.random() - 0.5) * this.shake * 0.05; cam.position.y += (Math.random() - 0.5) * this.shake * 0.05;
      this.shake *= Math.exp(-6 * raw);
    }

    // Hands. Their speed is measured in the room, so nothing the game does to the body can pass for a swing
    const pose = vr ? inp.poseDt || raw : raw, cut = inp.snap !== 0 || this.warps !== this.handWarps || inp.recentred; this.handWarps = this.warps;
    for (let i = 0; i < 2; i++) {
      const h = this.hands[i], hi = inp.hands[i], t = this.tracks[i]; t.update(hi.pos, hi.tracked, hi.fresh, pose, vr ? undefined : 120); hi.holding = !!this.g.interact.held(i) || this.climbing;
      h.prev.copy(h.world); h.tracked = t.tracked; h.world.copy(t.pos).applyMatrix4(rig.matrixWorld);
      if (hi.tracked) { h.quat.copy(this.yq).multiply(hi.quat); h.aim.copy(hi.aim).applyQuaternion(this.yq); }
      if (raw > 0) this.measure(i, t, S, dt / raw, raw);
      if (cut || t.jumped || !hi.tracked) { h.prev.copy(h.world).addScaledVector(h.relVel, -raw); h.body.setTranslation(h.world, true); } // put there, not swept there
      h.body.setNextKinematicTranslation(h.world);
    }
  }
  private handWarps = 0;
  /** Just before the world moves on by dt: body and hands meet it at the speed they really have, however slowly it runs. */
  pace(dt: number, pdt: number, raw: number) { const { phys } = this.g; phys.pace(this.body, dt, pdt); for (const h of this.hands) phys.pace(h.body, dt, raw); }
  /** A blow that would throw the body back. It never moves a tracked head: there the hands feel it instead. */
  knock(v: Vector3) { if (this.g.vr.active) this.g.haptics.pulse('both', Math.min(1, 0.3 + v.length() * 0.08), 120); else this.vel.add(v); }

  /**
   * Speed of the real arm, taken from the headset's own track inside the room, so turning, being carried and growing never
   * look like a swing. The fastest moment of the last instant is kept as well: that is the speed a throw leaves with.
   */
  private measure(i: number, t: HandTrack, S: number, bv: number, raw: number) {
    const h = this.hands[i], m = this.motion[i];
    if (t.jumped || !t.tracked) for (const v of m.v) v.set(0, 0, 0); // found again after a gap: the jump in between was no movement
    h.relVel.copy(t.vel).multiplyScalar(S).applyQuaternion(this.yq); h.vel.copy(h.relVel).addScaledVector(this.vel, bv);
    m.i = (m.i + 1) % RING; m.v[m.i].copy(h.relVel); m.t[m.i] = raw;
    let top = -1; h.swing.set(0, 0, 0);
    for (let k = 0, age = 0; k < RING && age < SWING; age += m.t[(m.i - k + RING) % RING], k++) { const v = m.v[(m.i - k + RING) % RING], l = v.lengthSq(); if (l > top) { top = l; h.swing.copy(v); } }
  }

  /** True while a body overlaps the capsule, or all but touches it. */
  near(b: Body) { for (let i = 0; i < b.numColliders(); i++) if (b.collider(i).contactShape(this.col.shape, this.body.translation(), NOTURN, 0.06)) return true; return false; }

  // ------------------------------------------------------------------ never stuck
  /** Seconds spent below the ground, and seconds spent wedged in with no way to move. */
  private sunk = 0; private jam = 0; private inside: Collider[] = []; private away = V();
  /** Pushes the capsule out of anything that has moved, fallen or grown into it, or that it has grown into. */
  private free(solid: number, raw: number, blocked: boolean) {
    const { world, owners } = this.g.phys, list = this.inside, up = blocked || this.jam >= 1 ? 0.08 : 0, at = this.tmp.set(this.pos.x, this.pos.y + this.capsH / 2 + up, this.pos.z); list.length = 0;
    world.intersectionsWithShape(at, NOTURN, this.col.shape, (c) => { list.push(c); return true; }, undefined, query(solid), this.col); at.y -= up; // a car lying on his head only touches it, and still holds him down
    let wedged = false; this.away.set(0, 0, 0); this.pushed.x = this.pushed.z = 0;
    for (const c of list) {
      if (this.g.interact.isHeld(c)) continue; const o = owners.get(c.handle), k = c.contactShape(this.col.shape, at, NOTURN, up); if (!k) continue; if (k.distance > -0.02) { if (o?.type === 'prop' && k.normal1.y < -0.3) wedged = true; continue; }
      const n = k.normal1, d = -k.distance; if (o?.type === 'block' && this.g.scaling.power >= 1 && this.g.structural.yields(o.ref, this.pos)) continue; wedged = true; if ((o?.type === 'ground' && o.ref === null) || (o?.type === 'prop' && this.jam >= 1)) continue; // the ground itself is looked after by surface()
      if (n.y < -0.3) { const l = Math.hypot(n.x, n.z); if (l > 0.05) { this.away.x += (n.x / l) * d; this.away.z += (n.z / l) * d; } else if (d > 0.25) { const m = c.translation(), x = at.x - m.x, z = at.z - m.z, q = Math.hypot(x, z) || 1; this.away.x += (x / q) * d; this.away.z += (z / q) * d; } continue; } // something overhead only ever pushes sideways, never into the road
      this.away.x += n.x * d; this.away.y += n.y * d; this.away.z += n.z * d;
    }
    this.jam = wedged && blocked ? this.jam + raw : this.jam >= 1 && wedged ? this.jam : 0; // pinned under a wreck: after a second he works his way out from under it
    const l = this.away.length(); if (l < 0.03) return; this.away.multiplyScalar(Math.min(l, 0.05 + 7 * raw) / l); this.pos.add(this.away); this.pushed.x = this.away.x; this.pushed.z = this.away.z; // quick, but seen as a shove and not as a jump
  }
  /** The ground can rise under him or a tile can come late. Whatever happened, he comes back up at once. */
  private surface(raw: number) {
    const y = this.g.ground.heightAt(this.pos.x, this.pos.z), under = y - this.pos.y; this.sunk = under > 0.3 ? this.sunk + raw : 0;
    if (under > 0.9 || this.sunk > 0.25) { this.pos.y = y + 0.05; this.vel.y = Math.max(0, this.vel.y); this.sunk = 0; this.place(); }
  }

  hurt(amount: number, dir: Vector3) {
    if (this.downed > 0 || this.g.powers.guards(dir, amount)) return;
    amount = this.g.combat.glance(dir, amount); if (amount <= 0) return;
    const armor = this.g.powers.green ? [1, 0.22, 0.07][Math.round(this.g.scaling.power)] : this.g.suit.kid ? 1 : this.g.powers.def.armor / (s0(this.g) ** 0.7);
    amount *= this.g.settings.hurt; this.health -= amount * armor; this.lastHurt = 0; this.hurtFlash = Math.min(1, this.hurtFlash + 0.3 + amount * armor * 0.02);
    this.g.transform.addRage(amount * 0.012);
    this.g.bus.emit('playerHurt', { amount: amount * armor, dir });
    if (this.health <= 0) { this.downed = 2.6; this.health = 1; this.g.bus.emit('blackout', {}); }
  }
  private wake() {
    this.health = 100;
    const p = this.g.safeSpot(this.pos);
    this.teleport(p.x, p.y, p.z);
  }
}
