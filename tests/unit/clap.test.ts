import { describe, expect, it } from 'vitest';
import { FASTEST, SLOWEST, clapForce, clapPower } from '../../src/abilities/ThunderClap';
import { BASE, HEAD_Y, PLATE, SEA, Terrain } from '../../src/world/Terrain';
import { deckY, BRIDGE } from '../../src/world/WorldMap';

describe('thunder clap', () => {
  it('gets stronger with every bit of hand speed', () => { let last = -1; for (let v = SLOWEST + 0.2; v <= FASTEST; v += 0.4) { const k = clapForce(v); expect(k).toBeGreaterThan(last); last = k; } expect(clapForce(1)).toBe(0); expect(clapForce(30)).toBe(1); });
  it('reaches further and hits harder when faster or bigger', () => { const a = clapPower(1, 0.2, 7e4), b = clapPower(1, 1, 7e4), c = clapPower(2, 1, 4.2e5); expect(b.reach).toBeGreaterThan(a.reach * 1.5); expect(b.energy).toBeGreaterThan(a.energy * 10); expect(c.reach).toBeGreaterThan(b.reach); expect(c.push).toBeGreaterThan(b.push); });
  it('is only a clap for an ordinary kid', () => expect(clapPower(0, 1, 160).energy).toBe(0));
});
describe('terrain', () => {
  const t = new Terrain();
  it('keeps the city flat', () => { for (const [x, z] of [[0, 0], [200, -300], [-350, 340]]) expect(t.base(x, z)).toBeCloseTo(0, 3); });
  it('climbs west, holds the base level, and has water between', () => { expect(t.base(-690, 0)).toBeGreaterThan(30); expect(t.base(BASE.x, BASE.z)).toBeCloseTo(BASE.y, 1); expect(t.base(0, -700)).toBeLessThan(SEA); expect(t.base(-PLATE - 5, 0)).toBeLessThan(4); });
  it('meets the bridge at both ends', () => { expect(Math.abs(deckY(BRIDGE.z0))).toBeLessThan(0.6); expect(Math.abs(t.base(0, BRIDGE.z1 - 4) - HEAD_Y)).toBeLessThan(3); });
});
