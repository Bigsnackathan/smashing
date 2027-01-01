import { describe, expect, it } from 'vitest';
import { clapPower, clapThrow } from '../../src/abilities/ThunderClap';
import { heft } from '../../src/interaction/ObjectInteractionSystem';
import { InstancedBufferAttribute } from 'three';
import { touch } from '../../src/city/PropSystem';
import { Rise } from '../../src/player/Walk';

describe('what a thing weighs counts', () => {
  it('in a throw: a crate flies, a car less, a lorry least', () => { const [crate, car, truck] = [40, 1400, 9000].map((m) => heft(m, 20000)); expect(crate).toBeGreaterThan(0.95); expect(car).toBeLessThan(crate * 0.9); expect(truck).toBeLessThan(car * 0.7); expect(truck).toBeGreaterThan(0.25); });
  it('and a stronger arm minds it less', () => expect(heft(1400, 20000)).toBeGreaterThan(heft(1400, 2600)));
  it('in a clap, which grows with hero and charge', () => {
    const v = (power: number, k: number, m: number, fade = 1) => clapThrow(clapPower(power, k, 1e5).push, m, fade, k).out; expect(v(2, 1, 15)).toBeGreaterThan(v(2, 1, 1400) * 1.2); expect(v(2, 1, 9000)).toBeLessThan(v(2, 1, 1400) * 0.6);
    expect(v(2, 1, 1400)).toBeGreaterThan(v(1, 1, 1400)); expect(v(2, 1, 1400)).toBeGreaterThan(v(2, 0.3, 1400)); expect(v(2, 1, 1400, 0)).toBeLessThan(v(2, 1, 1400) * 0.6); expect(v(2, 1, 1400)).toBeLessThan(30);
  });
});
describe('the view in the headset', () => {
  it('follows a forced lift slowly and gets there', () => { const r = new Rise(), dt = 1 / 72; let was = r.update(0.5, 1, 1, dt), top = 0; expect(was).toBeLessThan(-0.48); for (let i = 0; i < 72 * 4; i++) { const o = r.update(0, 1, 1, dt); top = Math.max(top, (o - was) / dt); was = o; } expect(top).toBeLessThan(1.15); expect(was).toBeCloseTo(0, 2); });
});
describe('what is sent to the graphics card', () => {
  it('is only what changed, in few pieces', () => { const a = new InstancedBufferAttribute(new Float32Array(16 * 1000), 16); touch(a, 5); touch(a, 5); touch(a, 900); expect(a.updateRanges).toEqual([{ start: 80, count: 16 }, { start: 14400, count: 16 }]); for (let i = 100; i < 300; i += 3) touch(a, i); expect(a.updateRanges.length).toBeLessThanOrEqual(16); for (const i of [5, 900, 100, 298]) expect(a.updateRanges.some((r) => r.start <= i * 16 && r.start + r.count >= i * 16 + 16)).toBe(true); });
});
