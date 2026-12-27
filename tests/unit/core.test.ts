import { describe, expect, it } from 'vitest';
import { Rng } from '../../src/core/util';
import { floating, fracture, polyArea, ragged, solidStrips } from '../../src/destruction/Fracture';
import { RangeAllocator } from '../../src/render/ShardMesh';
import { SEQUENCES, growth } from '../../src/player/TransformationSystem';
import { CharacterScalingSystem, STAGE_HEIGHT } from '../../src/player/CharacterScalingSystem';

describe('fracture', () => {
  it('covers the whole panel without overlaps', () => {
    for (let seed = 1; seed < 30; seed++) { const s = fracture(4, 3.6, [], 2, 1.8, 0.8, new Rng(seed)); expect(s.reduce((a, q) => a + q.area, 0)).toBeGreaterThan(14.4 * 0.97); expect(s.reduce((a, q) => a + q.area, 0)).toBeLessThan(14.4 * 1.01); }
  });
  it('produces irregular pieces, not a grid of boxes', () => {
    const s = fracture(4, 3.6, [], 2, 1.8, 0.8, new Rng(5)); expect(s.length).toBeGreaterThan(8);
    const boxes = s.filter((q) => q.pts.length === 8 && [0, 2, 4, 6].every((i) => Math.abs(q.pts[i] - q.pts[(i + 2) % 8]) < 1e-3 || Math.abs(q.pts[i + 1] - q.pts[(i + 3) % 8]) < 1e-3)); expect(boxes.length).toBe(0);
  });
  it('leaves window openings empty', () => { const w = [[0.2, 0.3, 0.8, 0.8]]; const a = solidStrips(4, 4, w).reduce((t, [x0, y0, x1, y1]) => t + (x1 - x0) * (y1 - y0), 0); expect(a).toBeCloseTo(16 - 0.6 * 0.5 * 16, 5); });
  it('drops pieces that lost every connection to the frame', () => { const s = fracture(4, 4, [], 2, 2, 0.8, new Rng(3)); s.forEach((q) => { if (q.anchored) q.alive = false; }); expect(floating(s).length).toBe(s.filter((q) => q.alive).length); });
  it('keeps torn plates valid', () => { const r = new Rng(9); for (const q of fracture(8, 8, [], 4, 4, 2, r)) { ragged(q, 8, 8, 1, r); expect(q.area).toBeGreaterThan(0); expect(Math.abs(polyArea(q.pts))).toBeCloseTo(q.area, 6); } });
});
describe('range allocator', () => {
  it('survives random use without leaking or overlapping', () => {
    const a = new RangeAllocator(5000), r = new Rng(2), live: [number, number][] = [];
    for (let i = 0; i < 4000; i++) { if (r.chance(0.55)) { const n = r.int(3, 90), s = a.alloc(n); if (s >= 0) { for (const [t, m] of live) expect(s >= t + m || t >= s + n).toBe(true); live.push([s, n]); } } else if (live.length) { const [s, n] = live.splice(Math.floor(r.next() * live.length), 1)[0]; a.release(s, n); } }
    for (const [s, n] of live) a.release(s, n); expect(a.used).toBe(0); expect(a.alloc(5000)).toBe(0);
  });
});
describe('transformation', () => {
  it('every sequence starts at zero, ends complete and pulses inside its duration', () => { for (const s of Object.values(SEQUENCES)) { expect(growth(s, 0)).toBeCloseTo(0, 5); expect(growth(s, s.dur)).toBeCloseTo(1, 5); expect(s.beats.reduce((a, b) => a + b.w, 0)).toBeCloseTo(1, 5); } });
  it('adds about two feet per stage', () => { expect((STAGE_HEIGHT[1] - STAGE_HEIGHT[0]) / 0.3048).toBeCloseTo(2, 5); expect((STAGE_HEIGHT[2] - STAGE_HEIGHT[0]) / 0.3048).toBeCloseTo(4, 5); });
  it('has no lifting power as an ordinary kid and lifts a truck at stage two', () => { const s = new CharacterScalingSystem(); expect(s.liftLimit).toBeLessThan(60); s.power = 1; expect(s.liftLimit).toBeGreaterThan(1500); s.power = 2; expect(s.liftLimit).toBeGreaterThan(11500); });
  it('fits short, tall and seated players', () => { const s = new CharacterScalingSystem(); s.calibrate(1.75); expect(s.calib).toBeCloseTo(1.585 / 1.75, 3); s.calibrate(1.15); expect(s.calib).toBe(1); expect(s.lift).toBeCloseTo(0.435, 3); });
});
