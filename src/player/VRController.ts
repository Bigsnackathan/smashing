import { Quaternion, type WebGLRenderer } from 'three';
import type { HandInput, InputState } from './Input';
import { Grasp, PinchStick, curl, type P3 } from './HandGestures';
import { Buttons } from './Tracking';

const FINGERS = ['middle', 'ring', 'pinky'];
/** Buttons of a Quest hand: the pinch, then the menu gesture and the thumb swipes across the index finger. */
const HAND = { menu: 4, left: 5, right: 6, forward: 7, back: 8, tap: 9 };

/** Reads Quest Touch controllers (xr-standard mapping) or bare hands from the live XR frame. */
export class VRController {
  sources: (XRInputSource | null)[] = [null, null];
  snapTurn = true;
  private keys = [new Buttons(), new Buttons()]; private seen: (XRInputSource | null)[] = [null, null];
  private snapReady = true; private q = new Quaternion(); private guess = [false, false]; private tapped = [false, false]; private squeezed = [false, false];
  private grasp = [new Grasp(), new Grasp()]; private stick = new PinchStick(); private hop = 0; private last = 0; private space: XRReferenceSpace | null = null; private moved = false; private shown = true;
  private starting = false; private was: P3[] = [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }];
  constructor(private renderer: WebGLRenderer) {}
  get active() { return this.renderer.xr.isPresenting; }
  /** The headset shows something over the game, or nothing at all. The world waits meanwhile. */
  get away() { const s = this.active ? this.renderer.xr.getSession() : null; return !!s && s.visibilityState !== undefined && s.visibilityState !== 'visible'; }

  async start(onEnd: () => void, scale: number) {
    if (this.starting || this.active) return null; this.starting = true;
    try {
      const s = await navigator.xr!.requestSession('immersive-vr', { requiredFeatures: ['local-floor'], optionalFeatures: ['bounded-floor', 'layers', 'hand-tracking'] });
      this.renderer.xr.setFramebufferScaleFactor(scale); this.forget();
      s.addEventListener('end', () => { this.forget(); onEnd(); });
      // A quick tap can begin and end between two slow frames. The events still know about it.
      const latch = (l: boolean[]) => (e: XRInputSourceEvent) => { const i = e.inputSource.handedness === 'left' ? 0 : e.inputSource.handedness === 'right' ? 1 : -1; if (i >= 0) l[i] = true; };
      s.addEventListener('selectstart', latch(this.tapped)); s.addEventListener('squeezestart', latch(this.squeezed));
      await this.renderer.xr.setSession(s);
      // 72 Hz is the safe rate for a physics-heavy scene on Quest 3S.
      const rates = (s as any).supportedFrameRates as Float32Array | undefined;
      if (rates && Array.from(rates).includes(72)) (s as any).updateTargetFrameRate?.(72)?.catch?.(() => {});
      return s;
    } finally { this.starting = false; }
  }
  /** Nothing from an earlier session or device may count as a movement or a press. */
  private forget() { this.sources = [null, null]; this.seen = [null, null]; this.snapReady = true; this.last = this.hop = 0; this.space = null; this.stick.reset(); for (let i = 0; i < 2; i++) { this.keys[i].reset(); this.grasp[i].reset(); this.tapped[i] = this.squeezed[i] = this.guess[i] = false; } }

  poll(st: InputState, frame: XRFrame | undefined, raw = 0) {
    const ref = this.renderer.xr.getReferenceSpace(), session = this.renderer.xr.getSession();
    if (!session || !ref || !frame) return;
    const now = (frame as any).predictedDisplayTime ?? 0, gap = (now - this.last) / 1000; st.poseDt = this.last && gap > 0 && gap < 1 ? gap : raw; this.last = now;
    if (ref !== this.space) { this.space = ref; ref.addEventListener?.('reset', () => (this.moved = true)); }
    if (this.moved) { this.moved = false; st.recentred = true; for (const h of st.hands) h.fresh = true; }
    if (!this.shown) for (let i = 0; i < 2; i++) { this.keys[i].reset(); st.hands[i].fresh = st.resumed = true; } this.shown = true;
    this.sources[0] = this.sources[1] = null;
    // Controllers win over hands when both are reported
    for (const src of session.inputSources) { const i = src.handedness === 'left' ? 0 : src.handedness === 'right' ? 1 : -1; if (i >= 0 && (src.gripSpace || src.hand) && (!this.sources[i] || !src.hand)) this.sources[i] = src; }
    for (let i = 0; i < 2; i++) {
      const src = this.sources[i], h = st.hands[i], keys = this.keys[i], tap = this.tapped[i], sq = this.squeezed[i]; this.tapped[i] = this.squeezed[i] = false;
      if (src !== this.seen[i]) { this.seen[i] = src; keys.reset(); this.grasp[i].reset(); h.fresh = true; this.guess[i] = false; st.release(i); if (i === 0) this.stick.reset(); else { this.hop = 0; this.snapReady = false; } }
      if (!src) { h.tracked = false; continue; }
      this.pose(src, h, i, frame, ref);
      if (src.hand) this.bare(src, h, i, st, frame, ref, raw); else this.pad(src, h, i, st, tap, sq);
    }
    st.bothTriggers = st.hands[0].trigger > 0.75 && st.hands[1].trigger > 0.75;
  }
  /** Called while the game waits: whatever is pressed over there does not belong to us. */
  idle(st: InputState) { if (!this.shown) return; this.shown = false; this.last = 0; st.release(0); st.release(1); this.stick.reset(); this.hop = 0; }

  private pose(src: XRInputSource, h: HandInput, i: number, frame: XRFrame, ref: XRReferenceSpace) {
    const pose = src.gripSpace ? frame.getPose(src.gripSpace, ref) : null, ray = frame.getPose(src.targetRaySpace, ref); h.tracked = !!pose;
    if (pose) {
      const { position: p, orientation: o } = pose.transform; h.pos.set(p.x, p.y, p.z); h.quat.set(o.x, o.y, o.z, o.w);
      if (this.guess[i] && !pose.emulatedPosition) h.fresh = true; this.guess[i] = !!pose.emulatedPosition; // seen again after the headset had been guessing
    }
    if (ray) { const o = ray.transform.orientation; h.aim.set(0, 0, -1).applyQuaternion(this.q.set(o.x, o.y, o.z, o.w)); }
  }
  private pad(src: XRInputSource, h: HandInput, i: number, st: InputState, tap: boolean, sq: boolean) {
    const gp = src.gamepad, keys = this.keys[i]; if (!gp) { st.release(i); h.tracked = true; return; }
    const b = gp.buttons, val = (n: number, tapped: boolean) => (keys.muted(n) ? 0 : tapped ? 1 : b[n]?.value || (b[n]?.pressed ? 1 : 0)); keys.read(b);
    h.trigger = val(0, tap); h.grip = val(1, sq); h.cast = h.trigger > 0.55;
    // Quest reports the stick on axes 2 and 3. Older pads have only the first pair.
    const at = gp.axes.length > 3 ? 2 : 0, ax = gp.axes[at] || 0, ay = gp.axes[at + 1] || 0;
    if (i === 0) {
      const m = Math.hypot(ax, ay), k = m > 0.16 ? Math.min(1, (m - 0.16) / 0.74) ** 1.25 / m : 0; // finer control over a slow walk
      st.move.x = ax * k; st.move.y = -ay * k;
      if (keys.hit(3)) st.sprint = true;
      if (keys.hit(4)) st.recalibrate = true;
      if (keys.hit(5)) st.menu = true;
      return;
    }
    const flat = Math.abs(ax) > Math.abs(ay); // pushing up to climb must not turn you
    if (this.snapTurn) {
      if (Math.abs(ax) < 0.4) this.snapReady = true; else if (Math.abs(ax) > 0.7 && flat && this.snapReady) { st.snap = Math.sign(ax); this.snapReady = false; }
      st.turn = 0;
    } else st.turn = Math.abs(ax) > 0.18 && flat ? Math.sign(ax) * Math.min(1, (Math.abs(ax) - 0.18) / 0.77) ** 1.4 : 0;
    st.lift = Math.abs(ay) > 0.35 && !flat ? -Math.sign(ay) * Math.min(1, (Math.abs(ay) - 0.35) / 0.6) : 0;
    if (st.jump && !keys.down(4)) st.jumpUp = true; st.jump = keys.down(4);
    if (keys.hit(5)) st.slowmo = true;
  }
  /** No sticks and no buttons: a pinch is the trigger, a closing fist grabs, a pinch dragged with the left hand walks. */
  private bare(src: XRInputSource, h: HandInput, i: number, st: InputState, frame: XRFrame, ref: XRReferenceSpace, raw: number) {
    const keys = this.keys[i], hand = src.hand!, at = (n: string): P3 | null => { const j = hand.get(n as XRHandJoint), p = j && frame.getJointPose?.(j, ref); return p ? p.transform.position : null; };
    const wrist = at('wrist'), k = FINGERS.map((f) => at(`${f}-finger-phalanx-proximal`)), t = FINGERS.map((f) => at(`${f}-finger-tip`)); if (src.gamepad) keys.read(src.gamepad.buttons);
    const seen = wrist && k.every(Boolean) && t.every(Boolean), c = seen ? curl(wrist!, k as P3[], t as P3[]) : 0, w = this.was[i], v = raw > 0 ? Math.hypot(h.pos.x - w.x, h.pos.y - w.y, h.pos.z - w.z) / raw : 0; w.x = h.pos.x; w.y = h.pos.y; w.z = h.pos.z;
    if (seen) h.grip = this.grasp[i].update(c, v, h.holding, raw); else if (!h.holding) h.grip = 0;
    const pinch = keys.down(0) && c < 0.75; h.trigger = pinch ? 1 : 0;
    if (i === 0) {
      const o = frame.getViewerPose(ref)?.transform.orientation; this.stick.update(pinch && h.tracked, h.pos, raw, o ? Math.atan2(2 * (o.w * o.y + o.x * o.z), 1 - 2 * (o.x * o.x + o.y * o.y)) : 0);
      st.move.x = this.stick.x; st.move.y = this.stick.y; h.trigger = this.stick.pull ? 1 : 0; if (keys.hit(HAND.menu)) st.menu = true; if (keys.hit(HAND.tap)) st.sprint = true; if (keys.hit(HAND.back)) st.recalibrate = true;
    } else {
      st.turn = st.lift = 0; if (keys.hit(HAND.left)) st.snap = -1; if (keys.hit(HAND.right)) st.snap = 1; if (keys.hit(HAND.back)) st.slowmo = true; if (keys.hit(HAND.forward)) this.hop = 0.5;
      const was = st.jump; st.jump = this.hop > 0; this.hop -= raw; if (was && !st.jump) st.jumpUp = true;
    }
    h.cast = h.trigger > 0.55;
  }
}
