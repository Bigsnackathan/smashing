import { describe, expect, it } from 'vitest';
import { blow, clap, collapse, force, hitBody, landing } from '../../src/audio/Impacts';
import { air, ceiling, falloff, travel } from '../../src/audio/Mixer';
import { RECORDINGS } from '../../src/audio/Recordings';
import { AFTER, nextMood } from '../../src/audio/Score';
const loud = (l: { v: number }[]) => l.reduce((a, q) => a + q.v * q.v, 0);
describe('what a blow is made of', () => {
  it('gains layers and depth with energy', () => { const a = blow(force(800), 'concrete', true), b = blow(force(200000), 'concrete', true); expect(a.length).toBeLessThan(b.length); expect(loud(b)).toBeGreaterThan(loud(a) * 4); expect(b[0].r!).toBeLessThan(a[0].r!); });
  it('lets each material fall in its own way', () => { const tail = (m: any) => blow(0.8, m).at(-1)!.n; expect([tail('brick'), tail('wood'), tail('metal'), tail('glass')]).toEqual(['rubble', 'splinter', 'rattle', 'glass']); expect(tail('flesh')).not.toBe('rubble'); });
  it('stays small enough for a headset', () => { for (const l of [blow(1, 'concrete', true), collapse(90), landing(1, true), clap(1), hitBody(40, true, true)]) expect(l.length).toBeLessThanOrEqual(8); });
  it('opens a gap in the hardest clap only', () => { expect(clap(1).filter((l) => l.n === 'clapL')[0].at).toBeGreaterThan(0.04); expect(clap(0.5).every((l) => !l.at || l.n === 'rubble')).toBe(true); expect(clap(0)).toHaveLength(1); });
  it('names only sounds that exist', () => { const known = new Set([...RECORDINGS.map((r) => r.replace(/-\d$/, '')), 'slug', 'sub']); for (const m of ['concrete', 'brick', 'wood', 'metal', 'glass', 'asphalt', 'flesh', 'dirt'] as const) for (const l of [...blow(1, m, true), ...collapse(60), ...landing(1, false), ...clap(0.6), ...hitBody(9, true, false)]) expect(known.has(l.n), l.n).toBe(true); });
});
describe('how sound travels', () => {
  it('is late, dull and faint far away, and never late in reach', () => { expect(travel(3)).toBe(0); expect(travel(180)).toBeGreaterThan(0.4); expect(air(200)).toBeLessThan(air(20) / 3); expect(falloff(35, 30)).toBeGreaterThan(falloff(35, 5) * 3); });
  it('has a ceiling nothing gets through', () => { for (let x = -4; x <= 4; x += 0.05) { expect(Math.abs(ceiling(x))).toBeLessThan(0.96); expect(ceiling(x + 0.05)).toBeGreaterThanOrEqual(ceiling(x)); } expect(ceiling(0.4)).toBe(0.4); });
});
describe('the score', () => {
  it('walks from calm to a fight and home again', () => {
    expect(nextMood('calm', 0, 0, 99, 9)).toBe('calm'); expect(nextMood('calm', 0.4, 0, 99, 9)).toBe('tension'); expect(nextMood('tension', 0.6, 0.3, 0, 9)).toBe('fight');
    expect(nextMood('fight', 0, 0, 1, 9)).toBe('fight'); expect(nextMood('fight', 0, 0, 5, 9)).toBe('aftermath'); expect(nextMood('fight', 0.4, 0, 5, 9)).toBe('tension'); expect(nextMood('aftermath', 0, 0, 30, AFTER - 1)).toBe('aftermath'); expect(nextMood('aftermath', 0, 0, 30, AFTER + 1)).toBe('calm');
  });
});
