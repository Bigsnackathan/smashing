import { describe, expect, it } from 'vitest';
import { Gait } from '../../src/player/Gait';

const DT = 1 / 60;
/** Walks a body along x and returns the gait, how far any planted foot moved, and the furthest a planted foot was from the hips. */
function walk(speed: (t: number) => number, secs: number, size = 1) {
  const g = new Gait(); let x = 0, slid = 0, far = 0; const last = [NaN, NaN];
  for (let t = 0; t < secs; t += DT) { const v = speed(t); x += v * DT; g.update(DT, x, 0, -Math.PI / 2, v, 0, size, 0.1 * size); for (let i = 0; i < 2; i++) { const f = g.foot[i]; if (g.step[i] < 0) { if (!Number.isNaN(last[i])) slid = Math.max(slid, Math.abs(f.x - last[i])); far = Math.max(far, Math.abs(f.x - x)); last[i] = f.x; } else last[i] = NaN; } }
  return { g, x, slid, far };
}
describe('footsteps', () => {
  it('never move a planted foot, walking, running or as a giant', () => { for (const [v, s] of [[1.3, 1], [5, 1], [9, 1.7]]) expect(walk(() => v, 6, s).slid).toBeLessThan(1e-6); });
  it('keep planted feet within reach of the hips', () => { expect(walk(() => 1.4, 6).far).toBeLessThan(0.75); expect(walk(() => 5, 6).far).toBeLessThan(0.8); });
  it('bring both feet back under a body that stops', () => { const { g, x } = walk((t) => (t < 2 ? 7 : Math.max(0, 7 - (t - 2) * 25)), 3.4); for (let i = 0; i < 2; i++) { expect(g.step[i]).toBe(-1); expect(Math.abs(g.foot[i].x - x)).toBeLessThan(0.16); } });
  it('do not jump when a charge ends against someone', () => { const g = new Gait(); let x = 0, big = 0; const was = [0, 0]; for (let t = 0; t < 2; t += DT) { const v = t < 1 ? 10 : Math.max(-2.5, -2.5 + (t - 1) * 9); x += v * DT; g.update(DT, x, 0, -Math.PI / 2, v, 0, 1.52, 0.15); for (let i = 0; i < 2; i++) { if (t > 0.98) big = Math.max(big, Math.abs(g.foot[i].x - was[i])); was[i] = g.foot[i].x; } } expect(big).toBeLessThan(0.6); });
});
