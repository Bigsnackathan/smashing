import { Quaternion, Vector3 } from 'three';

export interface HandInput { pos: Vector3; quat: Quaternion; tracked: boolean; trigger: number; grip: number }

/** Device-independent controls. Desktop and VR both write this, gameplay only reads it. */
export class InputState {
  move = { x: 0, y: 0 };
  turn = 0;                 // smooth turn axis (VR)
  snap = 0;                 // -1 / +1 on the frame of a snap turn
  jump = false; jumpUp = false;
  sprint = false;           // edge
  slowmo = false;           // edge
  menu = false;             // edge
  recalibrate = false;      // edge
  bothTriggers = false;
  thirdPerson = false;      // edge, desktop only
  /** Hands in tracking space (rig local, unscaled metres). */
  hands: [HandInput, HandInput] = [
    { pos: new Vector3(-0.25, 1.1, -0.3), quat: new Quaternion(), tracked: false, trigger: 0, grip: 0 },
    { pos: new Vector3(0.25, 1.1, -0.3), quat: new Quaternion(), tracked: false, trigger: 0, grip: 0 },
  ];
  clearEdges() { this.snap = 0; this.jumpUp = this.sprint = this.slowmo = this.menu = this.recalibrate = this.thirdPerson = false; }
}
