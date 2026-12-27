import { Quaternion, type WebGLRenderer } from 'three';
import type { InputState } from './Input';

/** Reads Quest Touch controllers (xr-standard mapping) from the live XR frame. */
export class VRController {
  sources: (XRInputSource | null)[] = [null, null];
  snapTurn = true;
  private last: boolean[][] = [[], []];
  private snapReady = true; private q = new Quaternion();
  constructor(private renderer: WebGLRenderer) {}
  get active() { return this.renderer.xr.isPresenting; }

  async start(onEnd: () => void, scale: number) {
    const s = await navigator.xr!.requestSession('immersive-vr', { requiredFeatures: ['local-floor'], optionalFeatures: ['bounded-floor', 'layers'] });
    this.renderer.xr.setFramebufferScaleFactor(scale);
    s.addEventListener('end', onEnd);
    await this.renderer.xr.setSession(s);
    // 72 Hz is the safe rate for a physics-heavy scene on Quest 3S.
    const rates = (s as any).supportedFrameRates as Float32Array | undefined;
    if (rates && Array.from(rates).includes(72)) (s as any).updateTargetFrameRate?.(72)?.catch?.(() => {});
    return s;
  }

  poll(st: InputState, frame: XRFrame | undefined) {
    const ref = this.renderer.xr.getReferenceSpace(), session = this.renderer.xr.getSession();
    if (!session || !ref || !frame) return;
    this.sources = [null, null];
    for (const src of session.inputSources) if (src.gripSpace && (src.handedness === 'left' || src.handedness === 'right')) this.sources[src.handedness === 'left' ? 0 : 1] = src;
    for (let i = 0; i < 2; i++) {
      const src = this.sources[i], h = st.hands[i];
      h.tracked = false;
      if (!src) { h.trigger = h.grip = 0; h.cast = false; continue; }
      const pose = frame.getPose(src.gripSpace!, ref);
      if (pose) {
        const { position: p, orientation: o } = pose.transform;
        h.pos.set(p.x, p.y, p.z); h.quat.set(o.x, o.y, o.z, o.w); h.tracked = true;
      }
      const ray = frame.getPose(src.targetRaySpace, ref); if (ray) { const o = ray.transform.orientation; h.aim.set(0, 0, -1).applyQuaternion(this.q.set(o.x, o.y, o.z, o.w)); }
      const gp = src.gamepad;
      if (!gp) continue;
      const b = gp.buttons, down = (n: number) => !!b[n]?.pressed, edge = (n: number) => down(n) && !this.last[i][n];
      h.trigger = b[0]?.value ?? 0; h.grip = b[1]?.value ?? 0; h.cast = h.trigger > 0.55;
      const ax = gp.axes[2] ?? 0, ay = gp.axes[3] ?? 0;
      if (i === 0) {
        const m = Math.hypot(ax, ay), k = m > 0.16 ? Math.min(1, (m - 0.16) / 0.74) / m : 0;
        st.move.x = ax * k; st.move.y = -ay * k;
        if (edge(3)) st.sprint = true;
        if (edge(4)) st.recalibrate = true;
        if (edge(5)) st.menu = true;
      } else {
        if (this.snapTurn) {
          if (Math.abs(ax) < 0.4) this.snapReady = true;
          else if (Math.abs(ax) > 0.7 && this.snapReady) { st.snap = Math.sign(ax); this.snapReady = false; }
          st.turn = 0;
        } else st.turn = Math.abs(ax) > 0.2 ? ax : 0;
        st.lift = Math.abs(ay) > 0.35 && Math.abs(ay) > Math.abs(ax) ? -ay : 0;
        st.jump = down(4);
        if (!down(4) && this.last[1][4]) st.jumpUp = true;
        if (edge(5)) st.slowmo = true;
      }
      this.last[i] = b.map((x) => x.pressed);
    }
    st.bothTriggers = st.hands[0].trigger > 0.75 && st.hands[1].trigger > 0.75;
  }
}
