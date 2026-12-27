import { describe, expect, it } from 'vitest';
import { BASE, CITIES, LAND, PLACES, ROADS, SEA, SITES, cityRect, plateAt, rawHeight, surface, tileHeights } from '../../src/world/Atlas';
describe('world map', () => {
  it('is more than ten times the land of the first map', () => {
    let now = 0, old = 0; const s = 40;
    for (let x = -LAND - 200; x < LAND + 200; x += s) for (let z = -LAND - 200; z < LAND + 200; z += s) if (rawHeight(x, z) > SEA + 0.3) { now++; if (x > -760 && x < 1142 && z > -1406 && z < 388) old++; }
    expect(now / old).toBeGreaterThan(10);
  });
  it('keeps cities apart and level', () => {
    CITIES.forEach((a, i) => { const p = cityRect(a, 30); CITIES.slice(i + 1).forEach((b) => { const q = cityRect(b, 30); expect(p.x1 < q.x0 || q.x1 < p.x0 || p.z1 < q.z0 || q.z1 < p.z0, `${a.name} / ${b.name}`).toBe(true); });
      expect(plateAt((p.x0 + p.x1) / 2, (p.z0 + p.z1) / 2)?.id).toBe(a.id); });
  });
  it('joins its land roads without steps', () => { for (const r of ROADS) for (let k = 0; k < r.length - 1; k++) { const [a, b, h] = r[k], [c, d, e] = r[k + 1]; expect(Math.abs(e - h) / Math.hypot(c - a, d - b)).toBeLessThan(0.2); } });
  it('puts places and sites on dry land', () => { for (const p of [...PLACES, ...SITES]) expect(rawHeight(p.x, p.z), p.name).toBeGreaterThan(SEA); expect(BASE.y).toBeGreaterThan(SEA); });
  it('bakes the same ground everywhere it is asked', () => { expect(tileHeights(3, -7)).toEqual(tileHeights(3, -7)); expect(Number.isFinite(surface(1234, -987))).toBe(true); });
});
