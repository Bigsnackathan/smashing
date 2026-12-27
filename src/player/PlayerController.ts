import { Euler, Quaternion, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { RAPIER, GROUPS, G, query, type Body, type Collider } from '../physics/PhysicsSystem';
import { UP, V, damp, wrapAngle } from '../core/util';
import { SEA, WRAP } from '../world/Atlas';

export interface Hand {
  world: Vector3; prev: Vector3; quat: Quaternion; vel: Vector3; relVel: Vector3; radius: number; body: Body; tracked: boolean;
  /** Where the hand points, in the world. */
  aim: Vector3;
}

/** Body of the player: capsule movement, gravity, room-scale tracking, hands and the camera rig. */
export class PlayerController {
  pos = V(); vel = V(); yaw = 0;
  grounded = true; airTime = 0;
  /** Vertical speed of the most recent touchdown. */
  private body!: Body; private col!: Collider; private kcc!: RAPIER.KinematicCharacterController;
  private capsH = 0;
  readonly hands: Hand[] = [];
  readonly eye = V(); readonly gaze = V(0, 0, -1); readonly headQuat = new Quaternion();
  private headLocal = V(); private prevHead: Vector3 | null = null;
  thirdPerson = false;
  climbing = false;
  health = 100; hurtFlash = 0; private lastHurt = 0; downed = 0;
  shake = 0; private wet = 0;
  private stepDist = 0;
  /** Set by collisions with walls this frame: how much speed was lost. */
  bumped = V();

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
      this.hands.push({ world: V(x, 1, z), prev: V(x, 1, z), quat: new Quaternion(), vel: V(), relVel: V(), radius: 0.09, body: b, tracked: true, aim: V(0, 0, -1) });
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
  }

  teleport(x: number, y: number, z: number) { this.g.combat?.hush();
    this.pos.set(x, y, z); this.vel.set(0, 0, 0); this.prevHead = null;
    this.body.setTranslation({ x, y: y + this.capsH / 2, z }, true);
  }

  private tmp = V(); private wish = V(); private yq = new Quaternion(); private eu = new Euler(0, 0, 0, 'YXZ');

  /** dt is the player's own time step, which slows less than the world in slow motion. */
  update(dt: number, raw: number) {
    const { input: inp, scaling: s, phys } = this.g, vr = this.g.vr.active, cam = this.g.render.camera, rig = this.g.render.rig;
    this.rebuildCapsule();
    if (inp.recalibrate && vr) { s.calibrate(cam.position.y); this.g.bus.emit('toast', { text: 'Height calibrated' }); }
    if (inp.thirdPerson && !vr) this.thirdPerson = !this.thirdPerson;
    if (this.downed > 0) { this.downed -= raw; if (this.downed <= 0) this.wake(); }

    // Turning
    if (vr) { this.yaw -= inp.snap * (Math.PI / 6) + inp.turn * 2.2 * raw; } else this.yaw = this.g.desktop.yaw;
    this.yq.setFromAxisAngle(UP, this.yaw);

    // Head in tracking space
    if (vr) this.headLocal.copy(cam.position); else this.headLocal.set(0, 1.585, 0);
    const S = s.rigScale;
    // Physical steps move the capsule too, so walls stop the real player
    const step = this.tmp.set(0, 0, 0);
    if (this.prevHead) { step.copy(this.headLocal).sub(this.prevHead); step.y = 0; if (step.length() > 0.5) step.set(0, 0, 0); step.multiplyScalar(S).applyQuaternion(this.yq); }
    this.prevHead = (this.prevHead ?? V()).copy(this.headLocal);

    // Wanted velocity relative to the view
    this.eu.setFromQuaternion(cam.quaternion);
    const heading = this.yaw + (vr ? this.eu.y : 0);
    const cos = Math.cos(heading), sin = Math.sin(heading);
    const mx = this.downed > 0 ? 0 : inp.move.x, my = this.downed > 0 ? 0 : inp.move.y;
    this.wish.set(mx * cos - my * sin, 0, -mx * sin - my * cos);
    const own = this.g.powers.drive(dt, raw, this.wish);
    const target = this.g.speed.targetSpeed(this.wish.length());
    const acc = this.grounded ? this.g.speed.accel : 1.1;
    if (!own && (this.grounded || this.wish.lengthSq() > 0.01)) {
      const k = damp(acc, dt), keep = !this.grounded && Math.hypot(this.vel.x, this.vel.z) > target;
      if (!keep) { this.vel.x += (this.wish.x * target - this.vel.x) * k; this.vel.z += (this.wish.z * target - this.vel.z) * k; }
      else { this.vel.x += this.wish.x * 32 * dt; this.vel.z += this.wish.z * 32 * dt; }
    }
    if (this.climbing) this.vel.set(0, 0, 0); else if (!own) this.vel.y = Math.max(-190, this.vel.y - this.g.jump.gravity * dt);

    // Collide and slide
    this.g.speed.smashThrough(dt);
    const want = V(this.vel.x * dt + step.x, this.vel.y * dt, this.vel.z * dt + step.z).add(this.g.interact.climbDelta);
    const solid = G.STATIC | G.BLOCK | (s.power < 1.5 ? G.PROP : 0);
    this.kcc.computeColliderMovement(this.col, want, undefined, query(solid), (c) => !this.g.interact.isHeld(c));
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
    this.pos.x += got.x; this.pos.y += got.y; this.pos.z += got.z;
    if (dt > 0 && !this.climbing) {
      const lx = Math.abs(want.x - got.x), lz = Math.abs(want.z - got.z);
      if (lx > Math.abs(want.x) * 0.5 + 1e-4) this.vel.x = (got.x / dt) * 0.8;
      if (lz > Math.abs(want.z) * 0.5 + 1e-4) this.vel.z = (got.z / dt) * 0.8;
      if (want.y > 0 && got.y < want.y * 0.4) this.vel.y = Math.min(this.vel.y, 0);
    }
    if (this.grounded && !(own && this.vel.y > 0)) {
      const through = !was && vy < -3 ? this.g.jump.landed(-vy) : 0;
      if (through) { this.vel.y = -through; this.grounded = false; } else this.vel.y = Math.max(this.vel.y, -2); this.airTime = 0;
    } else this.airTime += dt;
    // World limits, water you can wade and sprint across, and no way to fall out
    // No walls: far out over the open sea you come round to the other side
    for (const k of ['x', 'z'] as const) if (Math.abs(this.pos[k]) > WRAP) { this.pos[k] -= Math.sign(this.pos[k]) * WRAP * 2; this.body.setTranslation({ x: this.pos.x, y: this.pos.y + this.capsH / 2, z: this.pos.z }, true); }
    const floor = this.g.terrain.base(this.pos.x, this.pos.z), fast = this.g.speed.on && Math.hypot(this.vel.x, this.vel.z) > 13, surf = SEA - (fast ? 0.1 : s.height * 0.55);
    if (floor < SEA - s.height * 0.55 && this.pos.y < surf) {
      if (this.vel.y < -6) { this.g.fx.splash(this.pos.clone().setY(SEA), 2 + s.power * 2); this.g.bus.emit('splash', { p: this.pos.clone(), size: 2 + s.power * 2 }); }
      this.pos.y += (surf - this.pos.y) * damp(9, dt); this.vel.y = Math.max(this.vel.y, 0); this.grounded = true; this.airTime = 0; this.wet += raw;
      if (!fast) { this.vel.x *= Math.exp(-1.2 * dt); this.vel.z *= Math.exp(-1.2 * dt); }
      if (fast && Math.random() < 0.5) this.g.fx.dust(this.pos.clone(), 1, 1.4, V(0, 1.6, 0), 'glass', 0xe8f2f6, 0.6);
      if (this.wet > 6 && s.power < 0.5) { this.wet = 0; const q = this.g.shore(this.pos); this.teleport(q.x, q.y, q.z); this.g.bus.emit('toast', { text: 'BACK ON DRY LAND' }); }
    } else { if (floor > SEA) this.wet = 0; const y = this.g.ground.heightAt(this.pos.x, this.pos.z); if (this.pos.y < y - 1.5) this.teleport(this.pos.x, y + 0.3, this.pos.z); }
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
    rig.position.set(this.pos.x - this.tmp.x, this.pos.y + s.lift * S, this.pos.z - this.tmp.z);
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

    // Hands
    for (let i = 0; i < 2; i++) {
      const h = this.hands[i], hi = inp.hands[i];
      h.prev.copy(h.world); h.tracked = hi.tracked;
      if (hi.tracked) { h.world.copy(hi.pos).applyMatrix4(rig.matrixWorld); h.quat.copy(this.yq).multiply(hi.quat); h.aim.copy(hi.aim).applyQuaternion(this.yq); }
      if (raw > 0) {
        this.tmp.copy(h.world).sub(h.prev).divideScalar(Math.max(raw, 1e-3));
        if (this.tmp.lengthSq() > 120 * 120) this.tmp.set(0, 0, 0);
        h.vel.lerp(this.tmp, 0.65);
        const bv = raw > 0 ? dt / raw : 1;
        h.relVel.copy(h.vel).addScaledVector(this.vel, -bv); if (this.grounded) h.relVel.y += Math.min(0, this.vel.y) * bv; // the pull that keeps feet on the ground is not a swing
      }
      h.body.setNextKinematicTranslation(h.world);
    }
    void wrapAngle;
  }

  hurt(amount: number, dir: Vector3) {
    if (this.downed > 0 || this.g.powers.guards(dir, amount)) return;
    amount = this.g.combat.glance(dir, amount); if (amount <= 0) return;
    const armor = this.g.powers.green ? [1, 0.22, 0.07][Math.round(this.g.scaling.power)] : this.g.powers.def.armor;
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
