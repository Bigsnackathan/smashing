import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Buttons, HandTrack, HeightSettler, Lean } from '../../src/player/Tracking';
import { Walk, Knees, close, weight } from '../../src/player/Walk';
import { Grasp, PinchStick, curl } from '../../src/player/HandGestures';
import { InputState } from '../../src/player/Input';
import { VRController } from '../../src/player/VRController';

const dt = 1 / 72, P = (x: number, y = 1.2, z = -0.3) => new Vector3(x, y, z);
describe('hand tracking', () => {
  const settled = () => { const h = new HandTrack(); for (let i = 0; i < 20; i++) h.update(P(0), true, false, dt); return h; };
  it('measures a real swing', () => { const h = settled(); for (let i = 1; i < 12; i++) h.update(P(i * 5 * dt), true, false, dt); expect(h.vel.x).toBeGreaterThan(4.5); expect(h.vel.x).toBeLessThan(5.1); });
  it('is the same at 72, 90 and 120 frames', () => { const v = [72, 90, 120].map((hz) => { const h = new HandTrack(); for (let i = 0; i < hz; i++) h.update(P(0), true, false, 1 / hz); for (let i = 1; i <= hz * 0.1; i++) h.update(P((i * 5) / hz), true, false, 1 / hz); return h.vel.x; }); for (const x of v) expect(x).toBeCloseTo(v[0], 1); });
  it('does not strike on coming back into view somewhere else', () => { const h = settled(); for (let i = 0; i < 40; i++) h.update(P(9), false, false, dt); expect(h.tracked).toBe(false); h.update(P(0.7, 1.6), true, false, dt); expect(h.jumped).toBe(true); expect(h.vel.length()).toBe(0); for (let i = 0; i < 20; i++) { h.update(P(0.7, 1.6), true, false, dt); expect(h.vel.length()).toBe(0); } });
  it('rides out a dropped frame in the middle of a punch', () => { const h = settled(); let x = 0; for (let i = 1; i < 14; i++) { x += 6 * dt; h.update(P(x), i !== 8, false, dt); if (i === 8) expect(h.tracked).toBe(true); } expect(h.vel.x).toBeGreaterThan(5.5); expect(h.vel.x).toBeLessThan(6.2); });
  it('a swapped device and an impossible jump are not swings', () => { const h = settled(); h.update(P(0.15), true, true, dt); expect(h.vel.length()).toBe(0); const g = settled(); g.update(P(0.6), true, false, dt); expect(g.vel.length()).toBe(0); expect(g.jumped).toBe(true); });
  it('a hitch does not turn a slow hand into a fast one', () => { const h = settled(); h.update(P(0.2), true, false, 0.1); expect(h.vel.length()).toBeLessThan(2.1); });
});
describe('buttons', () => {
  const b = (...n: number[]) => Array.from({ length: 6 }, (_, i) => ({ pressed: n.includes(i) }));
  it('one press is one edge, and one held from before is none', () => { const k = new Buttons(); k.read(b(4)); expect(k.hit(4) || k.down(4)).toBe(false); k.read(b()); k.read(b(4)); expect(k.hit(4)).toBe(true); k.read(b(4)); expect(k.hit(4)).toBe(false); expect(k.down(4)).toBe(true); k.reset(); k.read(b(4)); expect(k.down(4)).toBe(false); });
});
describe('leaning and height', () => {
  it('a small lean leaves the feet alone, a step takes them along', () => { const l = new Lean(), o = { x: 0, z: 0 }; let feet = 0; for (let i = 0; i < 10; i++) { l.ask(0.01, 0, 0.15, false, dt, o); l.settle(o.x, o.z, 0, 0, 0.3); feet += o.x; } expect(feet).toBeCloseTo(0, 6); expect(l.x).toBeCloseTo(0.1, 6); for (let i = 0; i < 100; i++) { l.ask(0.01, 0, 0.15, false, dt, o); l.settle(o.x, o.z, 0, 0, 0.3); feet += o.x; } expect(feet + l.x).toBeCloseTo(1.1, 6); expect(l.x).toBeCloseTo(0.15, 6); });
  it('a wall stops the feet first and the head only at the wall', () => { const l = new Lean(), o = { x: 0, z: 0 }; for (let i = 0; i < 60; i++) { l.ask(0.01, 0, 0.15, false, dt, o); l.settle(o.x, o.z, o.x, 0, 0.3); if (i === 24) expect(l.x).toBeCloseTo(0.25, 5); } expect(l.x).toBeCloseTo(0.3, 6); });
  it('waits for a head that holds still', () => { const h = new HeightSettler(); let y = 0.8, n = 0; for (let i = 0; i < 72; i++) { y += 0.012; if (h.update(y, dt)) n++; } expect(n).toBe(0); for (let i = 0; i < 30 && !h.update(y, dt); i++) n++; expect(n).toBeLessThan(25); });
});
describe('walking with weight', () => {
  const run = (hz: number, tgt: (t: number) => [number, number], w: ReturnType<typeof weight>, secs: number, from = 0) => { const g = new Walk(), v = new Vector3(0, 0, -from), p = new Vector3(), tr: number[] = []; g.follow(v); for (let i = 0; i < Math.round(secs * hz); i++) { const [x, z] = tgt(i / hz); g.step(v, x, z, w, 1 / hz); p.addScaledVector(v, 1 / hz); tr.push(v.length()); } return { v, p, tr }; };
  it('closes a gap completely and never past it', () => { let g = 5; for (let i = 0; i < 200; i++) { const n = close(g, 6, 4, dt); expect(n).toBeLessThanOrEqual(g); expect(n).toBeGreaterThanOrEqual(0); g = n; } expect(g).toBe(0); });
  it('covers the same ground at 72, 90 and 120 frames', () => { for (const on of [false, true]) { const top = on ? 38 : 6.5, r = [72, 90, 120].map((h) => run(h, (t) => (t < 1.5 ? [0, -top] : t < 2.5 ? [top, 0] : [0, 0]), weight(2, on), 4)); for (const q of r) expect(q.p.distanceTo(r[0].p) / r[0].p.length()).toBeLessThan(0.012); } });
  it('eases into a walk, reaches it soon, and stops dead', () => { const r = run(72, (t) => [0, t < 1 ? -5 : 0], weight(1, false), 2.2); expect(r.tr[0]).toBeLessThan(0.4); expect(r.tr[36]).toBeGreaterThan(4.6); expect(r.tr[72 + 36]).toBeLessThan(0.2); expect(r.v.length()).toBe(0); });
  it('a giant builds up a run, carves a bend and digs in to stop', () => { const w = weight(2, true), up = run(72, () => [0, -38], w, 2.5); expect(up.tr.findIndex((v) => v > 30) / 72).toBeGreaterThan(0.5); expect(up.tr[179]).toBeGreaterThan(37.5); const s = run(72, () => [0, 0], w, 2, 38); const t = s.tr.findIndex((v) => v < 0.1) / 72; expect(t).toBeGreaterThan(0.5); expect(t).toBeLessThan(1.2); const bend = run(72, () => [38, 0], w, 0.5, 38); expect(bend.v.x).toBeGreaterThan(25); });
  it('a kerb lifts the view smoothly and ends level, and a long slope leaves no lag', () => { const k = new Knees(); let y = 0, was = 0, big = 0; for (let i = 0; i < 90; i++) { const d = i === 5 ? 0.3 : 0; y += d; const e = y + k.update(d, true, 0.4, dt); big = Math.max(big, Math.abs(e - was)); was = e; } expect(big).toBeLessThan(0.08); expect(was).toBeCloseTo(0.3, 2); const q = new Knees(); let o = 0; for (let i = 0; i < 200; i++) o = q.update(0.03, true, 0.4, dt); expect(Math.abs(o)).toBeLessThan(0.05); });
});
describe('bare hands', () => {
  it('tells a fist from a flat hand', () => { const w = P(0, 0, 0), k = [P(0, 0, -0.09), P(0, 0, -0.09), P(0, 0, -0.08)]; expect(curl(w, k, k.map((q) => P(0, 0, q.z * 1.95)))).toBe(0); expect(curl(w, k, k.map(() => P(0, -0.03, -0.07)))).toBeGreaterThan(0.95); });
  it('closing a hand reaches once, a fist that caught nothing stays a fist', () => { const g = new Grasp(); expect(g.update(0, 0, false, dt)).toBe(0); expect(g.update(1, 0, false, dt)).toBe(1); for (let i = 0; i < 40; i++) g.update(1, 0, false, dt); expect(g.update(1, 0, false, dt)).toBe(0); g.update(0, 0, false, dt); expect(g.update(1, 5, false, dt)).toBe(0); g.update(0, 0, false, dt); g.update(1, 0, false, dt); for (let i = 0; i < 40; i++) expect(g.update(1, 6, true, dt)).toBe(1); });
  it('a dragged pinch walks and is no trigger, a tap is one', () => { const s = new PinchStick(); s.update(true, P(0, 1, 0), dt, 0); for (let i = 1; i < 9; i++) { s.update(true, P(0, 1, -0.014 * i), dt, 0); expect(s.pull).toBe(false); } expect(s.y).toBeGreaterThan(0.8); expect(Math.abs(s.x)).toBeLessThan(0.01); s.update(false, P(0), dt, 0); expect(s.pull).toBe(false); expect(s.y).toBe(0); s.update(true, P(0), dt, 0); s.update(false, P(0), dt, 0); expect(s.pull).toBe(true); s.update(true, P(0), dt, 0); for (let i = 0; i < 12; i++) s.update(true, P(0), dt, 0); expect(s.pull).toBe(true); });
});

/** A made-up headset: just enough of WebXR to swap, drop and blank out devices between frames. */
function headset() {
  const pad = (hand: string) => ({ handedness: hand, gripSpace: { hand }, targetRaySpace: { hand }, gamepad: { buttons: Array.from({ length: 6 }, () => ({ pressed: false, value: 0 })), axes: [0, 0, 0, 0] } }) as any;
  const L = pad('left'), R = pad('right'), session: any = { inputSources: [L, R], visibilityState: 'visible' }, lost = new Set(), ref = {}; let now = 0;
  const vr = new VRController({ xr: { isPresenting: true, getReferenceSpace: () => ref, getSession: () => session } } as any), st = new InputState();
  const step = () => { st.clearEdges(); now += 1000 / 72; vr.poll(st, { predictedDisplayTime: now, getPose: (s: any) => (lost.has(s.hand) ? null : { emulatedPosition: false, transform: { position: { x: 0, y: 1, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } } }) } as any, dt); };
  const press = (s: any, n: number, v = 1) => { s.gamepad.buttons[n] = { pressed: v > 0.5, value: v }; }; step(); return { L, R, session, lost, vr, st, step, press, pad };
}
describe('controllers', () => {
  it('a controller that goes to sleep lets go of the stick, the turn and the leap', () => {
    const h = headset(); h.L.gamepad.axes[3] = -1; h.R.gamepad.axes[2] = 1; h.vr.snapTurn = false; h.press(h.R, 4); h.step(); expect(h.st.move.y).toBeCloseTo(1); expect(h.st.turn).toBeCloseTo(1); expect(h.st.jump).toBe(true);
    h.session.inputSources = []; h.step(); expect(h.st.move.y).toBeCloseTo(0); expect(h.st.turn).toBe(0); expect(h.st.jump).toBe(false); expect(h.st.cancel).toBe(true); expect(h.st.hands[0].tracked).toBe(false);
  });
  it('held buttons do not fire again when devices swap sides or come back', () => {
    const h = headset(); h.press(h.R, 0); h.press(h.R, 1); h.press(h.R, 4); h.press(h.L, 5); h.step(); expect(h.st.menu).toBe(true); expect(h.st.hands[1].trigger).toBe(1);
    const L2 = { ...h.R, handedness: 'left' }, R2 = { ...h.L, handedness: 'right' }; h.session.inputSources = [L2, R2]; h.step(); expect(h.st.recalibrate || h.st.slowmo || h.st.sprint || h.st.menu).toBe(false); expect(h.st.hands[0].trigger).toBe(0); expect(h.st.hands[0].grip).toBe(0); expect(h.st.hands[0].fresh).toBe(true); expect(h.st.jump).toBe(false);
    h.press(L2, 0, 0); h.step(); h.press(L2, 0); h.step(); expect(h.st.hands[0].trigger).toBe(1);
  });
  it('survives a source without a gamepad and one without a pose', () => { const h = headset(); h.L.gamepad.axes[3] = -1; h.step(); h.session.inputSources = [{ ...h.L, gamepad: null }, h.R]; h.step(); expect(h.st.move.y).toBeCloseTo(0); expect(h.st.hands[0].tracked).toBe(true); h.lost.add('right'); h.press(h.R, 1); h.step(); expect(h.st.hands[1].tracked).toBe(false); expect(h.st.hands[1].grip).toBe(1); });
  it('one flick is one snap turn and climbing in flight does not turn', () => { const h = headset(), snaps = () => { h.step(); return h.st.snap; }; h.R.gamepad.axes[2] = 0.9; expect(snaps()).toBe(1); expect(snaps()).toBe(0); h.R.gamepad.axes[2] = 0; snaps(); h.R.gamepad.axes[2] = 0.75; h.R.gamepad.axes[3] = -0.9; expect(snaps()).toBe(0); expect(h.st.lift).toBeGreaterThan(0.8); });
  it('nothing pressed in the headset menu reaches the game', () => { const h = headset(); h.L.gamepad.axes[3] = -1; h.step(); h.session.visibilityState = 'visible-blurred'; expect(h.vr.away).toBe(true); h.vr.idle(h.st); expect(h.st.move.y).toBe(0); h.L.gamepad.axes[3] = 0; h.press(h.R, 5); h.session.visibilityState = 'visible'; h.step(); expect(h.st.slowmo).toBe(false); expect(h.st.resumed).toBe(true); expect(h.st.hands[1].fresh).toBe(true); });
});
