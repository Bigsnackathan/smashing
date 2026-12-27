import { describe, expect, it } from 'vitest';
import { SlowMotionSystem } from '../../src/abilities/SlowMotionSystem';
import { pressed } from '../../src/render/Contact';
import { lampShare } from '../../src/render/Flashes';
const make = () => { const s = new SlowMotionSystem({ input: { slowmo: false }, player: { downed: 0 } } as any), run = (t: number) => { let low = 1; for (let i = 0; i < t * 72; i++) { s.update(1 / 72); low = Math.min(low, s.world); expect(s.player).toBe(1); expect(s.base).toBe(1); } return low; }; return { s, run }; };
describe('the held moment', () => {
  it('slows the world, never the player, and ends', () => { const { s, run } = make(); s.moment(0.3, 0.6); expect(run(0.6)).toBeLessThan(0.35); run(1.5); expect(s.world).toBe(1); });
  it('comes at most once in nine seconds', () => { const { s, run } = make(); s.moment(0.3, 0.6); run(4); s.moment(0.3, 0.6); expect(run(1)).toBe(1); run(5); s.moment(0.3, 0.6); expect(run(1)).toBeLessThan(0.35); });
});
describe('contact shadows', () => {
  it('fade as the foot lifts', () => { expect(pressed(0, 0.2)).toBe(1); expect(pressed(0.1, 0.2)).toBeLessThan(1); expect(pressed(0.5, 0.2)).toBe(0); });
});
describe('lamps on the street', () => {
  it('hand over in the dark, so no light pops', () => { const at = (d: number) => lampShare([{ d: 4 }, { d }, { d: 20 }], 1, 2); expect(at(20)).toBe(0); expect(at(19.9)).toBeLessThan(0.05); expect(at(5)).toBe(1); });
});
