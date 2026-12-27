import { describe, expect, it } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import { Swing, meet } from '../../src/combat/Strike';
import { HapticsSystem } from '../../src/haptics/HapticsSystem';

const V = (x = 0, y = 0, z = 0) => new Vector3(x, y, z), UP = V(0, 1, 0), HEAD = V(0, 1.6, 0);
/** Follows a hand along a path at a frame rate. turn and moved stand for what the thumbsticks do. */
const follow = (path: (t: number) => Vector3, T: number, hz: number, turn = (_t: number) => 0, moved = V(), scale = 1) => {
  const w = new Swing(), dt = 1 / hz; let ids = 0, hot = 0, force = 0;
  for (let t = 0; t <= T + 1e-6; t += dt) { const q = new Quaternion().setFromAxisAngle(UP, turn(t)), l = path(t); w.update(l, true, q, scale, l.clone().multiplyScalar(scale).applyQuaternion(q), moved, HEAD, dt); if (w.started) ids++; if (w.live) { hot++; force = Math.max(force, w.force); } }
  return { ids, hot, force, w };
};
const jab = (T: number) => (t: number) => { const k = Math.min(1, t / T), s = k * k * (3 - 2 * k); return V(0.15, 1.3, -0.2 - 0.45 * s); };

describe('a swing', () => {
  it('is worth the same at every frame rate', () => { const f = [36, 72, 90, 120].map((hz) => follow(jab(0.14), 0.14, hz)); for (const r of f) { expect(r.ids).toBe(1); expect(r.force).toBeGreaterThan(0.45); } const a = f.map((r) => r.force); expect(Math.max(...a) / Math.min(...a)).toBeLessThan(1.3); });
  it('grows with the speed and the length of it', () => { expect(follow(jab(0.1), 0.1, 72).force).toBeGreaterThan(follow(jab(0.25), 0.25, 72).force * 1.4); const flick = follow((t) => V(0.15, 1.3, -0.4 - 0.1 * Math.min(1, t / 0.03)), 0.05, 120); expect(flick.force).toBeLessThan(follow(jab(0.13), 0.13, 120).force); });
  it('is not turning on the spot, walking, or being carried', () => { const still = () => V(0.2, 1.2, -0.6); expect(follow(still, 1, 72, (t) => (t > 0.5 ? Math.PI / 6 : 0)).ids).toBe(0); expect(follow(still, 1, 72, (t) => t * 2.2).ids).toBe(0); expect(follow(still, 1, 72, undefined, V(0, 0, -0.5)).ids).toBe(0); });
  it('is not growing either', () => { const w = new Swing(), q = new Quaternion(), l = V(0.2, 1.2, -0.6); for (let i = 0; i < 40; i++) { const s = 1 + i * 0.02; w.update(l, true, q, s, l.clone().multiplyScalar(s), V(), HEAD, 1 / 72); expect(w.live).toBe(false); } });
  it('ends when the arm is drawn back, which strikes nobody', () => { const T = 0.13, r = follow((t) => (t < T ? jab(T)(t) : jab(T)(Math.max(0, 2 * T - t))), T * 2, 90); expect(r.ids).toBe(1); expect(r.w.live).toBe(false); });
  it('ignores a controller that jumps', () => expect(follow((t) => V(0.2, 1.2, t > 0.5 ? -0.9 : -0.2), 1, 72).ids).toBe(0));
});

describe('meeting a body', () => {
  const rest = [[0, 0.93, 0], [0, 1.1, 0], [0, 1.47, 0], [-0.18, 1.375, 0], [-0.44, 1.375, 0], [0.18, 1.375, 0], [0.44, 1.375, 0], [-0.09, 0.9, 0], [-0.095, 0.49, 0], [0.09, 0.9, 0], [0.095, 0.49, 0]], pose = () => ({ p: rest.map(([x, y, z]) => V(x, y, z)), q: rest.map(() => new Quaternion()) });
  it('tells a head from a belly from a shin', () => { const at = (y: number, x = 0) => meet(pose(), 1, V(x, y, 0.8), V(x, y, 0.05), 0.1)?.zone; expect(at(1.6)).toBe('head'); expect(at(1.22)).toBe('body'); expect(at(0.95)).toBe('hips'); expect(at(0.3, 0.09)).toBe('leg'); });
  it('catches a fist that crosses the whole body between two frames', () => { expect(meet(pose(), 1, V(0, 1.6, 1.2), V(0, 1.6, -1.2), 0.08)).not.toBeNull(); expect(meet(pose(), 1, V(-1, 1.25, 0.05), V(1, 1.25, 0.05), 0.08)).not.toBeNull(); });
  it('does not count a miss', () => { expect(meet(pose(), 1, V(0, 2.1, 0.8), V(0, 2.1, -0.8), 0.1)).toBeNull(); expect(meet(pose(), 1, V(0, 1.3, 0.9), V(0, 1.3, 0.45), 0.1)).toBeNull(); });
  it('does not take brushing past a leg for a blow, but does take a real one', () => {
    const p = pose(); expect(meet(p, 1, V(0.285, 0.9, 0), V(0.285, 0.3, 0), 0.12)).toBeNull(); expect(meet(p, 1, V(0.6, 0.6, 0), V(0.3, 0.55, 0), 0.12)?.zone).toBe('leg');
    p.p[8].z = p.p[10].z = 0.2; expect(meet(p, 1, V(0.05, 0.3, 0.3), V(0.02, 1.2, 0.26), 0.12)?.zone).toBe('body'); expect(meet(p, 1, V(0.09, 0.7, 0.6), V(0.09, 0.4, 0.3), 0.12, false)).toBeNull(); }); // an uppercut starts under his bent knee
  it('goes through a raised guard to the face behind it, but hits an arm held out to the side', () => {
    const p = pose(); p.p[3].set(-0.18, 1.4, -0.1); p.p[4].set(-0.12, 1.45, 0.2); p.q[4].setFromAxisAngle(V(0, 0, 1), -1.4); const a = V(-0.08, 1.6, 0.7), b = V(-0.08, 1.6, 0.3), first = meet(p, 1, a, b, 0.1); expect(first?.zone).toBe('head'); expect(first?.soon).toBe(true);
    expect(meet(p, 1, b, V(-0.08, 1.6, 0.1), 0.1)).toMatchObject({ zone: 'head', soon: false }); expect(meet(pose(), 1, V(0.5, 1.375, 0.6), V(0.5, 1.375, 0.05), 0.1)?.zone).toBe('arm'); });
  it('follows a head that leans away', () => { const p = pose(); p.p[2].x += 0.45; const t = meet(p, 1, V(0.45, 1.6, 0.8), V(0.45, 1.6, 0), 0.1); expect(t?.zone).toBe('head'); expect(meet(p, 1, V(0, 1.72, 0.8), V(0, 1.72, 0.02), 0.06)).toBeNull(); });
});

describe('haptics', () => {
  it('crack first, then a rumble that dies away, in the hand that struck', () => {
    const h = new HapticsSystem({ sources: [null, null] } as any); h.blow(1, 1, 'metal'); const n0 = h.log.length; expect(n0).toBe(1); for (let i = 0; i < 90; i++) h.update(1 / 72);
    const s = h.log.map((q) => q.strength); expect(h.log.every((q) => q.hand === 1)).toBe(true); expect(s.length).toBeGreaterThan(4); for (let i = 1; i < s.length; i++) expect(s[i]).toBeLessThan(s[i - 1]); });
  it('harder is stronger, and metal rings longer than flesh', () => { const play = (k: number, m: 'metal' | 'flesh') => { const h = new HapticsSystem({ sources: [null, null] } as any); h.blow(0, k, m); for (let i = 0; i < 90; i++) h.update(1 / 72); return h.log; }; expect(play(1.2, 'flesh')[0].strength).toBeGreaterThan(play(0.3, 'flesh')[0].strength); expect(play(1, 'metal').length).toBeGreaterThan(play(1, 'flesh').length); });
});
