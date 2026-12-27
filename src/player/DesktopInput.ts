import { Euler, Quaternion, Vector3 } from 'three';
import { clamp, damp } from '../core/util';
import type { InputState } from './Input';

/** Turns a view-aligned hand into the WebXR grip pose: thumb up, knuckles forward. */
const SIDE = new Vector3(1, 0, 0);
const FIST = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2);

/**
 * Keyboard and mouse stand-in for a headset. Hands are simulated in tracking space and swung for real,
 * so punches, grabs, claps and slams go through exactly the same physics path as VR controllers.
 */
export class DesktopInput {
  yaw = 0; pitch = 0;
  readonly keys = new Set<string>();
  private punch = [0, 0]; private nextHand = 1; private clap = 0; private slam = 0;
  private grab = [false, false];
  enabled = false;
  /** Extra pitch for punches so they land on whoever stands in front, however tall you are. */
  aim = 0;
  private edges = new Set<string>();

  constructor(el: HTMLElement) {
    addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      if (!e.repeat) this.edges.add(e.code);
      this.keys.add(e.code);
      if (['Space', 'Tab', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
    });
    addEventListener('keyup', (e) => { this.keys.delete(e.code); this.edges.add('-' + e.code); });
    addEventListener('blur', () => this.keys.clear());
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
  doPunch() { if (this.punch[this.nextHand] <= 0) { this.punch[this.nextHand] = 1; if (!this.grab[1]) this.nextHand = 1 - this.nextHand; } }
  doClap() { this.clap = 1; }
  doSlam() { this.slam = 1; }
  setGrab(on: boolean) { this.grab = [on, on]; }

  private e = new Euler(0, 0, 0, 'YXZ'); private t = new Vector3(); private head = new Vector3();
  poll(s: InputState, dt: number, eye: number) {
    const k = (c: string) => this.keys.has(c), hit = (c: string) => this.edges.has(c);
    s.move.x = (k('KeyD') ? 1 : 0) - (k('KeyA') ? 1 : 0);
    s.move.y = (k('KeyW') ? 1 : 0) - (k('KeyS') ? 1 : 0);
    s.turn = 0;
    s.jump = k('Space'); s.jumpUp ||= hit('-Space');
    s.sprint ||= hit('ShiftLeft'); s.slowmo ||= hit('KeyF'); s.menu ||= hit('KeyM'); s.recalibrate ||= hit('KeyR'); s.thirdPerson ||= hit('KeyV');
    s.bothTriggers = k('KeyT');
    if (hit('KeyC')) this.doClap();
    if (hit('KeyG')) this.doSlam();
    if (hit('KeyE')) this.setGrab(true);
    if (hit('-KeyE')) this.setGrab(false);
    this.edges.clear();
    this.clap = Math.max(0, this.clap - dt * 2.6); this.slam = Math.max(0, this.slam - dt * 1.9);

    this.head.set(0, eye, 0);
    this.e.set(this.pitch, 0, 0);
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1, h = s.hands[i];
      this.punch[i] = Math.max(0, this.punch[i] - dt * 3.4);
      const p = this.punch[i];
      const ext = p > 0.72 ? -0.35 * ((1 - p) / 0.28) : p > 0.45 ? -0.35 + 1.35 * ((0.72 - p) / 0.27) : p / 0.45; // wind up, strike, recover
      this.t.set(side * 0.24, -0.34, -0.36);
      if (this.grab[i]) this.t.set(side * 0.24, -0.16, -0.52);
      if (p > 0) this.t.set(side * (0.24 - 0.16 * Math.max(0, ext)), -0.34 + 0.26 * Math.max(0, ext), -0.36 - (ext > 0 ? 0.62 : 0.36) * ext);
      if (p > 0 && !this.grab[i]) this.t.applyAxisAngle(SIDE, this.aim);
      if (this.clap > 0) { const c = this.clap; this.t.set(side * (c > 0.5 ? 0.62 : c > 0.35 ? 0.62 * ((c - 0.35) / 0.15) + 0.03 : 0.05), -0.12, -0.48); }
      this.t.applyEuler(this.e);
      if (this.slam > 0) { const c = this.slam; const y = c > 0.55 ? 0.35 : 0.35 - 1.95 * Math.min(1, (0.55 - c) / 0.14); this.t.set(side * 0.15, y, -0.42); if (c < 0.3) this.t.y = -1.6 + (0.3 - c) * 3; }
      this.t.add(this.head);
      const fast = p > 0 || this.clap > 0 || this.slam > 0;
      h.pos.lerp(this.t, fast ? damp(60, dt) : damp(14, dt));
      h.quat.setFromEuler(this.e).multiply(FIST); h.tracked = true;
      h.grip = this.grab[i] ? 1 : 0; h.trigger = s.bothTriggers ? 1 : p > 0 ? 0.6 : 0;
    }
  }
  quat(out: Quaternion) { return out.setFromEuler(this.e.set(this.pitch, 0, 0)); }
}
