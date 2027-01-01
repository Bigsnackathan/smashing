import { describe, expect, it } from 'vitest';
import { grader, gradeFor } from '../../src/render/Grade';
import { Pace } from '../../src/perf/Pace';
const T = 14.6, V = 13.889, run = (p: Pace, s: number, cpu: (i: number) => number, gpu: (i: number) => number = () => 5) => { let t = 0; for (let i = 0; t < s; i++) { const c = cpu(i), raw = Math.ceil(Math.max(c, gpu(i)) / V - 1e-6) * V / 1000; p.feed(raw, c, T); t += raw; } return [p.cpu.step, p.gpu.step]; };
describe('what is given up when frames run late', () => {
  it('a game that thinks too long never touches the picture', () => { const p = new Pace(), s = run(p, 20, () => 20); expect(s[0]).toBe(4); expect(s[1]).toBe(0); });
  it('a picture that takes too long never touches the game', () => { const p = new Pace(), s = run(p, 10, () => 5, () => 20); expect(s[0]).toBe(0); expect(s[1]).toBe(3); });
  it('a freeze or a late frame now and then changes nothing', () => { const p = new Pace(); p.feed(0.6, 600, T); expect(run(p, 2, () => 5)).toEqual([0, 0]); expect(run(p, 60, (i) => (i % 12 ? 8 : 20))).toEqual([0, 0]); });
  it('everything is back within a quarter of a minute', () => { const p = new Pace(); run(p, 20, () => 20); expect(run(p, 15, () => 5)).toEqual([0, 0]); });
  it('and comes back with one frame in twelve still late', () => { const p = new Pace(); run(p, 6, () => 20); expect(run(p, 30, (i) => (i % 12 ? 8 : 20))).toEqual([0, 0]); });
});
describe('the colour table', () => {
  it('reads the film curve from a table without changing a colour', () => { // numbers from the sum worked out in full
    const f = grader(gradeFor('sunset', 'metro')); for (const [c, w] of [[[0.02, 0.03, 0.05], [0.01036, 0.01714, 0.06141]], [[0.18, 0.18, 0.18], [0.22867, 0.20154, 0.22298]], [[4, 0.5, 0.1], [0.97264, 0.55091, 0.22991]], [[0, 0, 0], [0, 0, 0]], [[40, 40, 40], [1, 1, 0.9441]]]) { const o = [0, 0, 0]; f(c[0], c[1], c[2], o); o.forEach((v, i) => expect(Math.abs(Math.sqrt(v) - Math.sqrt(w[i])) * 255).toBeLessThan(1)); }
  });
});
