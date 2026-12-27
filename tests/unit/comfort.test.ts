import { describe, expect, it } from 'vitest';
import { COMFORT, ComfortModel, Glide, clearAngle, opening, shade, type ComfortLevel, type Motion } from '../../src/player/Comfort';
import { CHOICES, revive } from '../../src/core/Settings';

const still: Motion = { vx: 0, vy: 0, vz: 0, turn: 0, scale: 1.35, height: 2.1, side: 9, soon: 0, fight: 0, warped: false }, HALF = (52 * Math.PI) / 180, DEG = 180 / Math.PI;
/** Plays a journey and reports the strongest moment, the biggest change in one 72nd of a second, and where it ended. */
function ride(secs: number, at: (t: number, m: Motion) => void, hz = 72, level: ComfortLevel = 'light') {
  const c = new ComfortModel(), m = { ...still }; let top = 0, jump = 0, was = 0, peak = 0; const ks: number[] = [];
  for (let i = 0; i < secs * hz; i++) { const t = i / hz; Object.assign(m, still); at(t, m); c.update(m, 1 / hz); const e = shade(1, opening(c.k, COMFORT[level])); jump = Math.max(jump, Math.abs(e - was) * (hz / 72)); was = e; if (c.k > top) { top = c.k; peak = t; } ks.push(c.k); }
  const o = opening(top, COMFORT[level]); return { top, jump, end: c.k, peak, ks, edge: shade(1, o), clear: clearAngle(o, HALF) * DEG };
}
const ramp = (t: number, v: number, secs: number) => v * Math.min(1, t / secs);
const flight = (t: number, m: Motion, v = 62, up = 0.9, g = 16) => { const T = (2 * v * Math.sin(up)) / g; if (t < T) { m.vz = -v * Math.cos(up); m.vy = v * Math.sin(up) - g * t; m.height = 2 + v * Math.sin(up) * t - (g * t * t) / 2; } };

describe('comfort edges', () => {
  it('stay away when nothing artificial happens', () => { expect(ride(4, () => {}).top).toBe(0); });
  it('stay away on a slow walk and barely show on a brisk one', () => { expect(ride(4, (t, m) => { m.vz = -ramp(t, 2.3, 0.3); }).edge).toBeLessThan(0.01); expect(ride(4, (t, m) => { m.vz = -ramp(t, 5, 0.35); }).edge).toBeLessThan(0.05); });
  it('ignore snap turns, and come in for smooth ones, open on the side turned to', () => {
    expect(ride(3, () => {}).top).toBe(0); const r = ride(3, (t, m) => { m.turn = t < 2 ? 2.2 : 0; }); expect(r.edge).toBeGreaterThan(0.04); expect(r.end).toBeLessThan(r.top * 0.6);
    const c = new ComfortModel(); for (let i = 0; i < 72; i++) c.update({ ...still, turn: 2.2 }, 1 / 72); expect(c.lean).toBeLessThan(-0.9);
  });
  it('soften a run close to walls more than the same speed in open flight', () => {
    const run = ride(4, (t, m) => { m.vz = -ramp(t, 24, 1); m.side = 4; }), high = ride(4, (t, m) => { m.vz = -ramp(t, 24, 1); m.height = 90; m.side = 60; }); expect(run.edge).toBeGreaterThan(0.08); expect(high.edge).toBeLessThan(run.edge * 0.5);
    expect(ride(6, (_, m) => { m.vz = -34; m.height = 120; m.side = 60; }).end).toBeLessThan(0.05);
  });
  it('come in before a leap lands and never pop', () => {
    for (const lvl of ['light', 'strong'] as const) { const r = ride(9, (t, m) => { if (t < 0.9) m.soon = t; else flight(t - 0.9, m); }, 72, lvl); expect(r.top).toBeGreaterThan(0.3); expect(r.jump).toBeLessThan(lvl === 'light' ? 0.02 : 0.045); }
  });
  it('treat a blink as a cut, not as a thousand metres per second', () => { const r = ride(3, (t, m) => { m.warped = Math.abs(t - 1) < 0.005; }); expect(r.top).toBeGreaterThan(0.05); expect(r.top).toBeLessThan(0.6); expect(r.jump).toBeLessThan(0.02); expect(r.end).toBeLessThan(0.05); });
  it('step back while you stand and fight', () => { const lunge = (f: number) => ride(3, (t, m) => { m.turn = 1.6; m.fight = f; m.vz = -1.5 * Math.sin(t * 9); }).top; expect(lunge(1)).toBeLessThan(lunge(0) * 0.35); });
  it('are the same at 72, 90 and 120 frames', () => { const f = (t: number, m: Motion) => { m.vz = -ramp(t, 24, 0.8); m.side = 5; }, a = [72, 90, 120].map((h) => ride(3, f, h)); for (const q of a) { expect(q.top).toBeCloseTo(a[0].top, 1); expect(Math.abs(q.top - a[0].top)).toBeLessThan(0.03); } });
  it('come fast and leave slowly', () => { const r = ride(6, (t, m) => { m.turn = t < 2 ? 2.2 : 0; }), up = r.ks.findIndex((k) => k > r.top * 0.8) / 72, down = r.ks.findIndex((k, i) => i > 144 && k < r.top * 0.2) / 72 - 2; expect(up).toBeLessThan(0.6); expect(down).toBeGreaterThan(up * 1.6); expect(down).toBeLessThan(2.5); });
  it('keep a wide, clear middle even at their strongest', () => {
    const l = opening(1, COMFORT.light), s = opening(1, COMFORT.strong); expect(clearAngle(l, HALF) * DEG).toBeGreaterThan(44); expect(clearAngle(s, HALF) * DEG).toBeGreaterThan(34); expect(shade(1.41, l)).toBeLessThanOrEqual(0.58); expect(shade(1.41, s)).toBeLessThanOrEqual(0.82); expect(shade(0.65, l)).toBe(0);
    for (const k of [0, 0.01]) expect(shade(1.41, opening(k, COMFORT.strong))).toBeLessThan(0.01); expect(shade(1.41, opening(1, COMFORT.off))).toBe(0);
  });
  it('flashes glide instead of popping', () => { const g = new Glide(26, 3.2); let was = 0, big = 0; for (let i = 0; i < 200; i++) { const v = g.to(i < 3 ? 1 : 0, 1 / 72); big = Math.max(big, Math.abs(v - was)); was = v; } expect(big).toBeLessThan(0.3); expect(was).toBe(0); });
});
describe('comfort setting', () => {
  it('offers off, light and strong, and carries the old switch over', () => { expect(CHOICES.find((c) => c.key === 'comfort')!.options.map((o) => o.value)).toEqual(['off', 'light', 'strong']); expect(revive({ comfort: 'on', hair: 2 })).toEqual({ comfort: 'light', hair: 2 }); expect(revive({ comfort: 'off' }).comfort).toBe('off'); expect('comfort' in revive({ comfort: 'nonsense' })).toBe(false); expect(revive({ comfort: 'strong' }).comfort).toBe('strong'); });
});
if (process.env.REPORT) it('report', () => {
  const S: [string, number, (t: number, m: Motion) => void][] = [['still', 3, () => {}], ['walk 2.3', 4, (t, m) => { m.vz = -ramp(t, 2.3, 0.3); }], ['walk 6.5', 4, (t, m) => { m.vz = -ramp(t, 6.5, 0.4); }], ['run 24', 5, (t, m) => { m.vz = -ramp(t, 24, 1); }], ['run 38 street', 5, (t, m) => { m.vz = -ramp(t, 38, 1.2); m.side = 6; m.scale = 1.72; m.height = 2.7; }], ['leap 62', 10, (t, m) => flight(t, m)], ['fly 34 low 5m', 5, (t, m) => { m.vz = -ramp(t, 34, 1); m.height = 5; }], ['fly 34 at 120m', 5, (t, m) => { m.vz = -ramp(t, 34, 1); m.height = 120; m.side = 60; }], ['boost 135 at 120m', 5, (t, m) => { m.vz = -ramp(t, 135, 1.5); m.height = 120; m.side = 60; }], ['smooth turn', 3, (t, m) => { m.turn = t < 2 ? 2.2 : 0; }], ['blink', 3, (t, m) => { m.warped = Math.abs(t - 1) < 0.005; }]];
  for (const l of ['light', 'strong'] as const) for (const [n, s, f] of S) { const r = ride(s, f, 72, l); process.stderr.write([l.padEnd(7), n.padEnd(19), 'k', r.top.toFixed(2), 'edge', r.edge.toFixed(2), 'clear', r.clear.toFixed(0), 'end', r.end.toFixed(2), 'step', r.jump.toFixed(4)].join(' ') + '\n'); }
});
