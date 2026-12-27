import { describe, expect, it } from 'vitest';
import { NCELLS, bakeNode } from '../../src/world/Baker';
import { plateAt } from '../../src/world/Atlas';
import { SPRINGS, paveRadius, spring } from '../../src/destruction/WorldReaction';

describe('how the world gives', () => {
  it('cracks further for more energy, and never without limit', () => { const E = [500, 5e3, 5e4, 5e5, 5e7]; const r = E.map(paveRadius); for (let i = 1; i < r.length; i++) expect(r[i]).toBeGreaterThan(r[i - 1]); expect(paveRadius(1e12)).toBe(9); });
  it('bends, stays within reach and comes back to rest', () => {
    for (const [name, k] of Object.entries(SPRINGS)) for (const dt of [1 / 90, 1 / 20]) { const s = { ax: 0, az: 0, vx: 40, vz: -30, k }; let on = true, n = 0, most = 0; while (on && n++ < 60 / dt) { on = spring(s, dt); most = Math.max(most, Math.hypot(s.ax, s.az)); } expect(most, name).toBeLessThanOrEqual(k[1] + 1e-9); expect(on, name).toBe(false); }
  });
  it('hangs no ground edge under a city, where craters would show it', () => {
    const d = bakeNode(0, 0, 0); for (let i = NCELLS * NCELLS * 6; i < d.index.length; i += 3) { const t = [0, 1, 2].map((k) => d.index[i + k]); if (t.every((k) => k === 0)) continue; expect(t.every((k) => plateAt(d.pos[k * 3], d.pos[k * 3 + 2]))).toBe(false); }
  });
});
