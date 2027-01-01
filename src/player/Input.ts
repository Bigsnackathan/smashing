import { Quaternion, Vector3 } from 'three';

export interface HandInput { pos: Vector3; quat: Quaternion; tracked: boolean; trigger: number; grip: number;
  /** Another device, or the same one after a gap: where it was before says nothing about how it moves. */
  fresh: boolean;
  /** Written back by the game: this hand has hold of something. */
  holding: boolean;
  /** Pointing direction in tracking space, and whether the hand is asked to use its power. */
  aim: Vector3; cast: boolean }
const hand = (side: number): HandInput => ({ pos: new Vector3(side * 0.25, 1.1, -0.3), quat: new Quaternion(), tracked: false, fresh: true, holding: false, trigger: 0, grip: 0, aim: new Vector3(0, 0, -1), cast: false });

/** Device-independent controls. Desktop and VR both write this, gameplay only reads it. */
export class InputState {
  move = { x: 0, y: 0 };
  turn = 0;                 // smooth turn axis (VR)
  snap = 0;                 // -1 / +1 on the frame of a snap turn
  lift = 0;                 // up and down while flying
  jump = false; jumpUp = false;
  /** The device went away while a button was held. That is not the same as letting go: whatever was winding up is dropped. */
  cancel = false;
  sprint = false;           // edge
  slowmo = false;           // edge
  menu = false;             // edge
  recalibrate = false;      // edge
  bothTriggers = false;
  /** Desktop only: the hero's biggest move on a key of its own, where both triggers already mean something else. */
  special = false;
  /** Desktop only: throws the storm hammer, or calls it back. */
  hammer = false;
  block = false;            // desktop only: in VR the arms themselves are the guard
  thirdPerson = false;      // edge, desktop only
  /** Seconds between the two moments the hands were measured at. Longer than the game's own step after a hitch. */
  poseDt = 0;
  /** Tracking space itself was moved, by the headset's own recentre. */
  recentred = false;
  /** First frame after the game stood still while the player did not. */
  resumed = false;
  /** Hands in tracking space (rig local, unscaled metres). */
  hands: [HandInput, HandInput] = [hand(-1), hand(1)];
  /** Written back by the game, desktop only: which way an arm stretches, for example along a line it hangs from. */
  reach: [Vector3 | null, Vector3 | null] = [null, null];
  /** Lets go of everything one side controls. */
  release(i: number) {
    const h = this.hands[i]; h.tracked = false; h.trigger = h.grip = 0; h.cast = false;
    if (i === 0) this.move.x = this.move.y = 0; else { if (this.jump) this.cancel = true; this.jump = false; this.turn = this.lift = 0; }
  }
  clearEdges() { this.snap = 0; this.cancel = this.recentred = this.resumed = this.jumpUp = this.sprint = this.slowmo = this.menu = this.recalibrate = this.thirdPerson = false; for (const h of this.hands) h.fresh = false; }
}
