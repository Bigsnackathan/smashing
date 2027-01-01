import { Euler, Quaternion, Vector3 } from 'three';
import { clamp, damp } from '../core/util';
import type { InputState } from './Input';

/** Turns a view-aligned hand into the WebXR grip pose: thumb up, knuckles forward. */
const SIDE = new Vector3(1, 0, 0), UP_Y = new Vector3(0, 1, 0);
const FIST = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2);

/**
 * Keyboard and mouse stand-in for a headset. Hands are simulated in tracking space and swung for real,
 * so punches, grabs, claps and slams go through exactly the same physics path as VR controllers.
 */
export class DesktopInput {
  yaw = 0; pitch = 0;
  readonly keys = new Set<string>();
  private punch = [0, 0]; private nextHand = 1; private clapT = -1; private clapV = 3; private wind = 0; private slam = 0;
  private grab = [false, false];
  enabled = false; private stride = 0;
  /** Ground speed in body lengths per second, so the arms pump with the legs. */
  pace = 0;
  /** Seen from outside the arms hang at the sides; in first person they stay where you can see them. */
  relaxed = false;
  /** Hands with nothing to do right now: the body is free to swing them as it walks. */
  readonly loose = [false, false];
  /** Extra pitch for punches so they land on whoever stands in front, however tall you are. */
  aim = 0;
  private edges = new Set<string>(); private lost = false;

  constructor(el: HTMLElement) {
    addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      if (!e.repeat) this.edges.add(e.code);
      this.keys.add(e.code);
      if (['Space', 'Tab', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
    });
    addEventListener('keyup', (e) => { this.keys.delete(e.code); this.edges.add('-' + e.code); });
    addEventListener('blur', () => { this.lost = this.keys.has('Space'); this.keys.clear(); this.edges.clear(); this.grab = [false, false]; this.wind = 0; });
    el.addEventListener('mousedown', (e) => {
      if (!this.enabled) return;
      if (document.pointerLockElement !== el) { el.requestPointerLock?.(); return; }
      if (e.button === 0) this.doPunch();
      if (e.button === 2) this.grab = [true, true];
    });
    addEventListener('mouseup', (e) => { if (e.button === 2) this.grab = [false, false]; });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('mousemove', (e) => { if (document.pointerLockElement === el) this.look(-e.movementX * 0.0023, -e.movementY * 0.0023); });
  }
  look(dy: number, dp: number) { this.yaw += dy; this.pitch = clamp(this.pitch + dp, -1.45, 1.45); }
  /** Something is carried in the right hand to hit with. swing: how far the blow is, from -0.35 drawn back to 1 fully out. */
  tool = false; get swing() { const p = this.punch[1]; return p <= 0 ? 0 : p > 0.72 ? -0.35 * ((1 - p) / 0.28) : p > 0.45 ? -0.35 + 1.35 * ((0.72 - p) / 0.27) : p / 0.45; }
  doPunch() { if (this.tool) this.nextHand = 1; if (this.punch[this.nextHand] <= 0) { this.punch[this.nextHand] = 1; if (!this.grab[1]) this.nextHand = 1 - this.nextHand; } }
  /** Arms swing shut at this many metres per second of closing speed: the same thing a headset would measure. */
  doClap(speed = 3.2) { this.clapT = 0; this.clapV = speed; }
  doSlam() { this.slam = 1; }
  setGrab(on: boolean) { this.grab = [on, on]; }

  private e = new Euler(0, 0, 0, 'YXZ'); private t = new Vector3(); private head = new Vector3(); private v = new Vector3();
  poll(s: InputState, dt: number, eye: number) {
    const k = (c: string) => this.keys.has(c), hit = (c: string) => this.edges.has(c);
    s.move.x = (k('KeyD') ? 1 : 0) - (k('KeyA') ? 1 : 0);
    s.move.y = (k('KeyW') ? 1 : 0) - (k('KeyS') ? 1 : 0);
    s.turn = 0;
    if (this.lost) { this.lost = false; s.cancel = true; } s.jump = k('Space'); s.jumpUp ||= hit('-Space');
    s.sprint ||= hit('ShiftLeft'); s.slowmo ||= hit('KeyF'); s.menu ||= hit('KeyM'); s.recalibrate ||= hit('KeyR'); s.thirdPerson ||= hit('KeyV');
    s.bothTriggers = k('KeyT'); s.special = k('KeyH'); if (hit('KeyY')) s.hammer = true; s.lift = k('KeyX') ? -1 : 0; s.block = k('KeyB');
    if (k('KeyC')) this.wind = Math.min(1, this.wind + dt / 0.9); else if (hit('-KeyC') || this.wind > 0) { this.doClap(3 + this.wind * 6.5); this.wind = 0; } // hold to pull the arms wider and slap faster
    if (hit('KeyG')) this.doSlam();
    if (hit('KeyE')) this.setGrab(true);
    if (hit('-KeyE')) this.setGrab(false);
    this.edges.clear();
    if (this.clapT >= 0 && (this.clapT += dt) > 0.62 + 0.9 / this.clapV) this.clapT = -1;
    this.slam = Math.max(0, this.slam - dt * 1.9);

    if (this.pressed > 0) this.pressed--; else this.press = 0;
    this.stride += dt * (4 + Math.min(10, this.pace) * 0.9); this.head.set(0, eye, 0);
    this.e.set(this.pitch, 0, 0);
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1, h = s.hands[i];
      this.punch[i] = Math.max(0, this.punch[i] - dt * 3.4);
      const p = this.punch[i];
      const ext = p > 0.72 ? -0.35 * ((1 - p) / 0.28) : p > 0.45 ? -0.35 + 1.35 * ((0.72 - p) / 0.27) : p / 0.45; // wind up, strike, recover
      this.t.set(side * 0.25, -0.27 + Math.sin(this.stride * 0.32) * 0.006, -0.43); // fists up, where you can see them
      const loose = this.relaxed && p <= 0 && !this.grab[i] && this.clapT < 0 && this.wind <= 0 && this.slam <= 0, run = Math.min(1, this.pace / 7); this.loose[i] = loose && !h.cast && !s.bothTriggers && !s.block; if (loose) this.t.set(side * (0.33 - 0.06 * run), -0.78 + 0.3 * run, -0.03 - 0.12 * run);
      if (this.pace > 0.4) { const w = Math.sin(this.stride) * side, a = Math.min(1, this.pace / 7); this.t.z += w * 0.2 * a; this.t.y += Math.max(0, -w) * 0.14 * a; this.t.x -= side * 0.05 * a; }
      if (this.grab[i]) this.t.set(side * 0.24, -0.16, -0.52);
      if (p > 0) this.t.set(side * (0.24 - 0.16 * Math.max(0, ext)), -0.34 + 0.26 * Math.max(0, ext), -0.36 - (ext > 0 ? 0.62 : 0.36) * ext);
      if (p > 0 && !this.grab[i]) this.t.applyAxisAngle(SIDE, this.aim);
      const wide = 0.42 + 0.1 * Math.min(1.6, this.clapV / 5);
      if (this.wind > 0) this.t.set(side * (0.3 + 0.38 * this.wind), -0.14, -0.4 + 0.12 * this.wind);
      if (this.clapT >= 0) this.t.set(side * Math.max(0.045, wide - Math.max(0, this.clapT - 0.12) * this.clapV * 0.5), -0.12, -0.48);
      if (s.block && p <= 0) this.t.set(side * 0.13, -0.02, -0.34);
      if (!loose) this.t.applyEuler(this.e);
      if (this.slam > 0) { const c = this.slam; const y = c > 0.55 ? 0.35 : 0.35 - 1.95 * Math.min(1, (0.55 - c) / 0.14); this.t.set(side * 0.15, y, -0.42); if (c < 0.3) this.t.y = -1.6 + (0.3 - c) * 3; }
      this.t.add(this.head);
      const fast = p > 0 || this.clapT >= 0 || this.slam > 0;
      h.pos.lerp(this.t, fast ? damp(60, dt) : damp(14, dt));
      h.quat.setFromEuler(this.e).multiply(FIST); h.tracked = true;
      h.grip = this.grab[i] ? 1 : 0; h.trigger = s.bothTriggers ? 1 : p > 0 ? 0.6 : 0; h.cast = k(i ? 'KeyQ' : 'KeyZ') || (i === 1 && p > 0.45 && h.cast); h.aim.set(0, 0, -1).applyEuler(this.e);
      if (h.cast && p <= 0) this.t.add(this.v.set(side * -0.04, 0.12, -0.3).applyEuler(this.e)); const far = s.reach[i]; if (far && p <= 0) { this.t.copy(far).multiplyScalar(0.56).applyAxisAngle(UP_Y, -this.yaw).add(this.head); this.t.x += side * 0.16; this.t.y -= 0.12; } if (this.press && this.grab[i]) { if (this.press > 1) this.t.set(side * 0.27, 0.5, -0.16); else this.t.set(side * 0.27, -0.1, -0.56).applyEuler(this.e); this.t.add(this.head); h.pos.lerp(this.t, damp(16, dt)); } if (s.bothTriggers) this.t.set(side * 0.2, 0.42, -0.24).add(this.head); if ((h.cast && p <= 0) || s.bothTriggers) h.pos.lerp(this.t, damp(22, dt));
    }
  }
  /** His hands go up against something overhead (2) or out against something in front (1) for as long as this is called. */
  lean(how: number) { this.press = how; this.pressed = 2; }
  private press = 0; private pressed = 0;
  quat(out: Quaternion) { return out.setFromEuler(this.e.set(this.pitch, 0, 0)); }
}
