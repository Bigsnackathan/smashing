import { describe, expect, it } from 'vitest';
import { Horizon } from '../../src/render/Horizon';
/** Does a straight line from the eye reach the point without meeting a block? */
const clear = (e: number[], p: number[], B: { x: number; z: number; w: number; d: number; top: number }[]) => !B.some((b) => { let t0 = 0, t1 = 1; for (const [o, d, lo, hi] of [[e[0], p[0] - e[0], b.x - b.w / 2, b.x + b.w / 2], [e[1], p[1] - e[1], -50, b.top], [e[2], p[2] - e[2], b.z - b.d / 2, b.z + b.d / 2]]) { if (Math.abs(d) < 1e-9) { if (o < lo || o > hi) return false; continue; } const a = (lo - o) / d, c = (hi - o) / d; t0 = Math.max(t0, Math.min(a, c)); t1 = Math.min(t1, Math.max(a, c)); } return t0 < t1; });
describe('what stands behind a house', () => {
  it('is hidden, and nothing else', () => { const h = new Horizon(), B = [{ x: 0, z: -20, w: 20, d: 10, top: 15 }]; h.look({ x: 0, y: 1.7, z: 0 }, B); expect(h.box(-2, -60, 2, -56, 4)).toBe(false); expect(h.box(-2, -60, 2, -56, 60)).toBe(true); expect(h.box(30, -60, 34, -56, 4)).toBe(true); expect(h.box(-2, 56, 2, 60, 4)).toBe(true); expect(h.box(-2, -14, 2, -12, 2)).toBe(true); });
  it('never hides what a straight line from the eye can reach', () => {
    let s = 5, hidden = 0; const R = (a: number, b: number) => a + ((s = (s * 16807) % 2147483647) / 2147483647) * (b - a), h = new Horizon();
    for (let k = 0; k < 120; k++) {
      const B = Array.from({ length: 40 }, () => ({ x: R(-150, 150), z: R(-150, 150), w: R(8, 30), d: R(8, 30), top: R(4, 60) })), e = [R(-20, 20), R(0.5, 40), R(-20, 20)]; if (B.some((b) => Math.abs(b.x - e[0]) < b.w / 2 + 1 && Math.abs(b.z - e[2]) < b.d / 2 + 1)) continue; h.look({ x: e[0], y: e[1], z: e[2] }, B);
      for (let i = 0; i < 60; i++) { const x = R(-200, 200), z = R(-200, 200), w = R(0.5, 40), d = R(0.5, 40), top = R(0.5, 40); if (h.box(x, z, x + w, z + d, top)) continue; hidden++; for (let j = 0; j < 40; j++) { const p = [x + R(0, w), j % 2 ? top : R(0, top), z + R(0, d)]; if (clear(e, p, B)) throw new Error(`seen: ${[e, p]}`); } }
    } expect(hidden).toBeGreaterThan(800);
  });
});
