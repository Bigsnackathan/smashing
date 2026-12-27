/** Synthesised stand-ins. They play until the real recordings have loaded, and for good if those cannot be fetched. */
type F = (t: number, n: () => number) => number;
const TAU = Math.PI * 2;
class LP { y = 0; constructor(private sr: number) {} f(x: number, hz: number) { const a = 1 - Math.exp((-TAU * hz) / this.sr); return (this.y += a * (x - this.y)); } }
class BP { a = 0; b = 0; constructor(private sr: number) {} f(x: number, hz: number, q: number) { const f = 2 * Math.sin((Math.PI * Math.min(hz, this.sr / 6)) / this.sr); this.b += f * this.a; const h = x - this.b - this.a / q; this.a += f * h; return this.a; } }

export function makeSounds(ctx: BaseAudioContext): Record<string, AudioBuffer> {
  const sr = ctx.sampleRate, out: Record<string, AudioBuffer> = {};
  let seed = 1234; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 1073741823.5 - 1);
  const make = (name: string, dur: number, f: F, peak = 0.9) => {
    const b = ctx.createBuffer(1, Math.ceil(dur * sr), sr), d = b.getChannelData(0); let m = 1e-4;
    for (let i = 0; i < d.length; i++) { d[i] = f(i / sr, rnd); m = Math.max(m, Math.abs(d[i])); }
    const fade = Math.min(d.length, 0.01 * sr); for (let i = 0; i < d.length; i++) d[i] *= (peak / m) * Math.min(1, (d.length - i) / fade);
    out[name] = b;
  };
  const exp = (t: number, k: number) => Math.exp(-t * k), sat = (x: number) => Math.tanh(x);
  /** Scattered grains: falling pieces after the first hit. */
  const grains = (n: number, dur: number, k0: number) => { const g = Array.from({ length: n }, () => ({ t: Math.abs(rnd()) ** 1.6 * dur, a: Math.abs(rnd()), f: 0.6 + Math.abs(rnd()) })); return (t: number, w: (dt: number, f: number) => number) => { let s = 0; for (const q of g) if (t > q.t && t < q.t + 0.12) s += q.a * exp(t - q.t, k0) * w(t - q.t, q.f); return s; }; };
  { const a = new LP(sr), b = new LP(sr); make('thud', 0.5, (t, n) => sat(Math.sin(TAU * (95 * t - 90 * t * t)) * exp(t, 11) * 1.6 + a.f(n(), 900) * exp(t, 38) * 2 + b.f(n(), 160) * exp(t, 9))); }
  { const a = new LP(sr), b = new LP(sr), g = grains(46, 1.3, 45), c = new BP(sr); make('concrete', 1.7, (t, n) => { const w = n(); return sat(Math.sin(TAU * (62 * t - 22 * t * t)) * exp(t, 6) * 1.5 + a.f(w, 2600 * exp(t, 5) + 250) * exp(t, 5.5) * 1.8 + b.f(w, 120) * exp(t, 3.5) * 1.5 + c.f(g(t, () => n()), 1500, 1.4) * 0.9); }); }
  { const a = new BP(sr), g = grains(20, 0.6, 60), b = new BP(sr); make('wood', 0.9, (t, n) => { const w = n(); return a.f(w, 420, 5) * exp(t, 16) * 2 + Math.sin(TAU * 180 * t) * exp(t, 26) + b.f(g(t, () => n()), 1100, 5) * 1.5 + w * exp(t, 130) * 0.7; }); }
  { const P = [212, 347, 538, 811, 1190, 1733, 2410], a = new LP(sr); make('metal', 1.5, (t, n) => { let s = 0; P.forEach((f, i) => (s += Math.sin(TAU * f * t * (1 + 0.004 * Math.sin(t * 31 + i))) * exp(t, 3.4 + i * 1.6) * (0.9 - i * 0.09))); return sat(s * 0.7 + a.f(n(), 3500) * exp(t, 24) * 2.4 + Math.sin(TAU * 74 * t) * exp(t, 13) * 1.6); }); }
  { const a = new LP(sr), g = grains(30, 1, 40), P = [171, 283, 466, 702]; make('crash', 1.9, (t, n) => { let s = 0; P.forEach((f, i) => (s += Math.sin(TAU * f * t + 2 * Math.sin(TAU * 41 * t)) * exp(t, 5 + i * 2))); return sat(s * 0.8 + a.f(n(), 4200 * exp(t, 4) + 300) * exp(t, 5) * 2.6 + g(t, (d, f) => Math.sin(TAU * 2400 * f * d)) * 0.35 + Math.sin(TAU * 52 * t) * exp(t, 7) * 1.6); }); }
  { const g = grains(75, 1.2, 30), h = new BP(sr); make('glass', 1.6, (t, n) => h.f(n(), 5200, 1.2) * exp(t, 20) * 1.6 + g(t, (d, f) => Math.sin(TAU * (2600 + 3600 * f) * d) + 0.5 * Math.sin(TAU * (4100 + 5200 * f) * d)) * 0.5, 0.75); }
  { const a = new LP(sr), b = new LP(sr), g = grains(120, 4.6, 26), c = new BP(sr); make('collapse', 6, (t, n) => { const w = n(), e = Math.min(1, t * 3) * exp(Math.max(0, t - 1.6), 0.95); return sat(a.f(w, 95) * 7 * e + b.f(w, 520 + 260 * Math.sin(t * 5)) * 1.5 * e + c.f(g(t, () => n()), 850, 1.2) * 1.5 + Math.sin(TAU * (38 - t * 2) * t) * e * 0.7); }); }
  { const a = new BP(sr), b = new BP(sr); make('groan', 2.2, (t, n) => { const f = 88 + 34 * Math.sin(t * 2.6) + 14 * Math.sin(t * 9.1), saw = ((f * t) % 1) * 2 - 1; return (a.f(saw + n() * 0.5, 330 + 130 * Math.sin(t * 3.3), 9) + b.f(saw, 760, 12) * 0.5) * Math.sin(Math.min(1, t / 2.2) * Math.PI); }, 0.7); }
  { const a = new LP(sr), b = new LP(sr); make('explosion', 3, (t, n) => sat((a.f(n(), 3800 * exp(t, 4.2) + 130) * 3 + b.f(n(), 75) * 5) * exp(t, 1.9) + Math.sin(TAU * (58 * t - 11 * t * t)) * exp(t, 3) * 2)); }
  { const a = new LP(sr); make('taiko', 0.9, (t, n) => sat(Math.sin(TAU * (72 * t + 26 * (1 - exp(t, 22)) / 22)) * exp(t, 5.5) * 2 + a.f(n(), 1500 * exp(t, 20) + 90) * exp(t, 16) * 1.5)); }
  { const a = new BP(sr); make('rim', 0.12, (t, n) => a.f(n(), 2900, 2) * exp(t, 55), 0.6); }
  make('sub', 1.3, (t) => sat(Math.sin(TAU * (31 * t + 22 * (1 - exp(t, 9)) / 9)) * Math.min(1, t * 90) * exp(t, 3.4) * 1.6));
  // Weight for small speakers: a falling tone driven so hard that its overtones carry it
  { const a = new LP(sr); make('slug', 0.55, (t, n) => Math.tanh((Math.sin(TAU * (78 * t + 95 * (1 - exp(t, 26)) / 26)) + a.f(n(), 500) * 0.8 * exp(t, 30)) * exp(t, 9) * 5) * exp(t, 5)); }
  { const a = new BP(sr), b = new BP(sr); make('riser', 2.4, (t, n) => (a.f(n(), 200 + 260 * t * t, 3) + b.f(n(), 900 + 700 * t, 4) * 0.4) * (t / 2.4) ** 2.2, 0.7); }
  { const a = new LP(sr), b = new BP(sr); make('rain', 4, (t, n) => { const w = n(); return (a.f(w, 6500) * 0.5 + b.f(Math.abs(n()) > 0.985 ? n() * 6 : 0, 3100, 1.4)) * Math.min(1, t * 6, (4 - t) * 6 + 0.25); }, 0.5); }
  { const a = new BP(sr); make('crickets', 3, (t, n) => Math.sin(TAU * 4350 * t) * Math.max(0, Math.sin(TAU * 27 * t)) * (t % 0.75 < 0.32 ? 1 : 0) * 0.6 + Math.sin(TAU * 3900 * t) * Math.max(0, Math.sin(TAU * 22 * t)) * (t % 1.5 > 0.95 ? 1 : 0) * 0.35 + a.f(n(), 5200, 1) * 0.06, 0.4); }
  { const a = new LP(sr), b = new BP(sr); make('boom', 1.8, (t, n) => sat(Math.sin(TAU * (46 * t - 7 * t * t)) * exp(t, 2.9) * 2.4 + a.f(n(), 420 * exp(t, 3) + 60) * exp(t, 3.4) * 3 + b.f(n(), 900, 1) * exp(t, 14))); }
  { const a = new BP(sr); make('whoosh', 0.42, (t, n) => a.f(n(), 380 + 1500 * Math.sin((t / 0.42) * Math.PI), 1.3) * Math.sin((t / 0.42) * Math.PI) ** 2, 0.6); }
  { const a = new BP(sr), b = new LP(sr); make('launch', 1.2, (t, n) => sat(a.f(n(), 260 + 2100 * t, 1.1) * exp(t, 2.6) * 2 + Math.sin(TAU * (50 * t + 28 * t * t)) * exp(t, 5) * 1.6 + b.f(n(), 200) * exp(t, 9) * 2)); }
  { const a = new LP(sr), b = new LP(sr); make('step', 0.16, (t, n) => a.f(n(), 1300) * exp(t, 48) + b.f(n(), 240) * exp(t, 34) * 1.6, 0.7); }
  { const a = new LP(sr), b = new LP(sr); make('stomp', 0.75, (t, n) => sat(Math.sin(TAU * (54 * t - 24 * t * t)) * exp(t, 7.5) * 2 + a.f(n(), 700) * exp(t, 17) * 1.6 + b.f(n(), 110) * exp(t, 7) * 1.4)); }
  { const f = (t: number, t0: number, k: number) => (t < t0 ? 0 : Math.sin(TAU * (56 * (t - t0) - 40 * (t - t0) ** 2)) * exp(t - t0, k)); make('heart', 0.6, (t) => f(t, 0, 16) + 0.75 * f(t, 0.19, 19)); }
  { const A = new BP(sr), B = new BP(sr), C = new BP(sr), l = new LP(sr); make('roar', 2.3, (t, n) => { const e = Math.min(1, t * 5) * exp(Math.max(0, t - 0.9), 1.9), f = 84 + 48 * Math.sin(Math.min(1, t / 0.7) * 1.57) - 26 * t + 5 * Math.sin(t * 71), s = sat((((f * t) % 1) * 2 - 1) * 1.4 + n() * 0.75 + Math.sin(TAU * f * 0.5 * t) * 0.8); return l.f(sat((A.f(s, 560 + 190 * Math.sin(t * 2.2), 4) * 1.3 + B.f(s, 1180, 5) * 0.7 + C.f(s, 2500, 6) * 0.35) * 1.8), 3600) * e; }); }
  { const g = grains(60, 0.55, 90), a = new BP(sr); make('rip', 0.65, (t, n) => a.f(g(t, () => n()) + n() * 0.18 * Math.sin((t / 0.65) * Math.PI), 2300 + 900 * Math.sin(t * 21), 0.9), 0.7); }
  { const a = new BP(sr), b = new BP(sr); make('shout', 0.5, (t, n) => { const f = 165 + 60 * Math.sin((t / 0.5) * 3) , s = ((f * t) % 1) * 2 - 1 + n() * 0.22; return (a.f(s, 720, 6) + b.f(s, 1220, 7) * 0.7) * Math.sin((t / 0.5) * Math.PI) ** 0.6; }, 0.6); }
  { const a = new BP(sr), b = new BP(sr); make('scream', 0.85, (t, n) => { const f = 520 + 210 * Math.sin((t / 0.85) * 2.4) + 14 * Math.sin(t * 44), s = Math.sin(TAU * f * t) + 0.4 * Math.sin(TAU * 2 * f * t) + n() * 0.12; return (a.f(s, 1050, 3) + b.f(s, 2800, 5) * 0.6) * Math.min(1, t * 14) * exp(Math.max(0, t - 0.4), 5); }, 0.42); }
  { const a = new BP(sr), b = new LP(sr); make('grunt', 0.32, (t, n) => { const f = 128 - 120 * t, s = ((f * t) % 1) * 2 - 1 + n() * 0.45; return a.f(s, 520, 4) * exp(t, 8) + b.f(n(), 350) * exp(t, 30) * 1.4; }, 0.7); }
  { const a = new LP(sr); make('zap', 0.34, (t, n) => Math.sin(TAU * (1500 * t - 1900 * t * t)) * exp(t, 11) * 0.7 + a.f(n(), 5000) * exp(t, 30), 0.55); }
  { const a = new BP(sr); make('slow', 1.1, (t, n) => Math.sin(TAU * (240 * t - 92 * t * t)) * exp(t, 2) * 0.7 + a.f(n(), 1500 * exp(t, 2), 2) * exp(t, 3) * 0.5, 0.55); }
  { const a = new LP(sr); make('alarm', 0.3, (t, n) => a.f(Math.sign(Math.sin(TAU * 620 * t)) + 0.8 * Math.sign(Math.sin(TAU * 780 * t)) + n() * 0.05, 3200) * Math.min(1, t * 80), 0.5); }
  { make('servo', 0.5, (t, n) => (((170 + 210 * Math.sin((t / 0.5) * Math.PI)) * t) % 1 * 0.7 + Math.sin(TAU * 340 * t) * 0.3 + n() * 0.15) * Math.sin((t / 0.5) * Math.PI), 0.5); }
  { make('chime', 0.9, (t) => [880, 1318, 1760].reduce((s, f, i) => s + (t > i * 0.07 ? Math.sin(TAU * f * t) * exp(t - i * 0.07, 5) : 0), 0), 0.4); }
  // The four powers
  { const a = new LP(sr), b = new BP(sr); make('fireball', 0.9, (t, n) => { const w = n(); return sat(a.f(w, 300 + 2600 * exp(t, 6)) * Math.min(1, t * 40) * exp(t, 4) * 3 + b.f(w, 700 * exp(t, 2), 1.5) * exp(t, 5) + Math.sin(TAU * (90 * t - 40 * t * t)) * exp(t, 8)); }); }
  { const a = new LP(sr), b = new LP(sr); make('fwoosh', 1.6, (t, n) => { const w = n(); return sat((a.f(w, 200 + 3200 * Math.sin(Math.min(1, t * 2.2) * 1.57) * exp(t, 1.6)) * 3 + b.f(w, 90) * 4) * Math.min(1, t * 9) * exp(t, 2.3)); }); }
  { const a = new BP(sr), g = grains(50, 0.4, 120); make('bolt', 0.7, (t, n) => sat(n() * exp(t, 34) * 2.4 + a.f(n(), 3600 * exp(t, 3) + 500, 1) * exp(t, 9) * 2 + g(t, () => n()) * 0.8 + Math.sin(TAU * 118 * t) * exp(t, 8) * 0.8)); }
  { const a = new LP(sr), b = new LP(sr); make('thunder', 4.5, (t, n) => { const w = n(), r = 0.6 + 0.4 * Math.sin(t * 7) * Math.sin(t * 3.1); return sat(w * exp(t, 28) * 2.4 + a.f(w, 2600 * exp(t, 5) + 140) * exp(t, 1.5) * 3 * r + b.f(w, 70) * exp(t, 0.8) * 7 * r); }); }
  { const S = [523, 784, 1175, 1568]; make('arcane', 0.45, (t) => S.reduce((s, f, i) => s + Math.sin(TAU * f * (1 + 0.6 * t) * t + 2.5 * Math.sin(TAU * f * 1.41 * t) * exp(t, 9)) * exp(t, 9 + i * 3) * 0.4, 0), 0.5); }
  { make('arcaneHit', 0.6, (t, n) => sat(Math.sin(TAU * (660 * t - 500 * t * t) + 4 * Math.sin(TAU * 233 * t) * exp(t, 6)) * exp(t, 8) + n() * exp(t, 40)), 0.6); }
  { make('field', 1.1, (t) => sat([110, 165, 222, 331].reduce((s, f, i) => s + Math.sin(TAU * f * t + 1.8 * Math.sin(TAU * f * 2.01 * t) * exp(t, 3)) * exp(t, 3 + i) * 0.7, 0)), 0.8); }
  { make('blink', 0.55, (t, n) => sat(Math.sin(TAU * (1800 * t - 2600 * t * t)) * Math.sin((t / 0.55) * Math.PI) + n() * 0.2 * exp(t, 12)), 0.45); }
  // Loops: crossfaded so the seam is silent
  const loop = (name: string, dur: number, f: F, peak: number) => { make(name, dur + 0.5, f, peak); const s = out[name].getChannelData(0), L = Math.floor(dur * sr), X = s.length - L, b = ctx.createBuffer(1, L, sr), d = b.getChannelData(0); for (let i = 0; i < L; i++) d[i] = i < X ? s[i] * (i / X) + s[L + i] * (1 - i / X) : s[i]; out[name] = b; };
  { const a = new LP(sr), b = new BP(sr); loop('wind', 3, (t, n) => { const w = n(); return a.f(w, 480 + 200 * Math.sin(t * 2.1)) * 1.4 + b.f(w, 900 + 320 * Math.sin(t * 3.4), 2) * 0.5; }, 0.7); }
  { const a = new LP(sr), b = new BP(sr), c = new BP(sr); loop('city', 9, (t, n) => { const w = n(); return a.f(w, 170) * 3 + b.f(w, 420, 1.4) * 0.22 * (1 + Math.sin(t * 0.7)) + c.f(w, 2600, 2) * 0.03 + 0.05 * Math.sin(TAU * 392 * t) * Math.max(0, Math.sin(t * 0.7 - 1) - 0.96) * 20; }, 0.5); }
  { const a = new LP(sr); loop('engine', 1, (t, n) => { const f = 46; return a.f(sat((((f * t) % 1) * 2 - 1) * 1.6 + (((f * 1.5 * t) % 1) * 2 - 1) * 0.6 + n() * 0.35), 420); }, 0.6); }
  { let ph = 0; loop('siren', 4, (t) => { ph += (TAU * (760 + 330 * Math.sin(TAU * 0.5 * t))) / sr; return sat(Math.sin(ph) * 1.6); }, 0.45); }
  { const a = new LP(sr); loop('rumble', 3, (t, n) => a.f(n(), 85) * (1 + 0.3 * Math.sin(t * 6)), 0.9); }
  // Air past the ears at flying speed: hiss that flutters
  { const a = new BP(sr), b = new LP(sr); loop('rush', 5, (t, n) => { const w = n(), e = 0.7 + 0.3 * Math.sin(TAU * 1.4 * t) * Math.sin(TAU * 0.6 * t); return (a.f(w, 1500 + 500 * Math.sin(TAU * 0.4 * t), 0.8) * 0.8 + b.f(w, 300) * 1.5) * e; }, 0.6); }
  { const a = new LP(sr), b = new BP(sr); loop('flame', 2, (t, n) => { const w = n(), c = 0.7 + 0.3 * Math.sin(t * 23) * Math.sin(t * 9.4); return a.f(w, 700) * 2.2 * c + b.f(w, 1900, 1.2) * 0.35 * c; }, 0.8); }
  { const a = new BP(sr); let g = 0; loop('arc', 1.5, (t, n) => { g *= 0.9985; if (Math.abs(n()) > 0.9985) g = 1; return sat((((118 * t) % 1) * 2 - 1) * 0.3 + a.f(n(), 4200, 1) * (0.5 + g * 3)); }, 0.6); }
  loop('hum', 2, (t) => Math.sin(TAU * 98 * t) * 0.6 + Math.sin(TAU * 147 * t + Math.sin(TAU * 4 * t)) * 0.4 + Math.sin(TAU * 294 * t) * 0.15 * (1 + Math.sin(TAU * 3 * t)), 0.5);
  return out;
}
/** What surrounds the listener: walls that slap back, a small hard room, open land, or cliffs that answer late. */
export type Room = 'street' | 'inside' | 'open' | 'canyon';
const ROOMS: Record<Room, { dur: number; fall: number; dark: number; gain: number; taps: [number, number][] }> = {
  street: { dur: 1.7, fall: 3.6, dark: 0.3, gain: 0.05, taps: [[0.052, 0.5], [0.087, 0.42], [0.131, 0.34], [0.21, 0.22], [0.33, 0.13]] },
  inside: { dur: 0.9, fall: 7, dark: 0.45, gain: 0.09, taps: [[0.011, 0.6], [0.019, 0.5], [0.031, 0.4], [0.047, 0.3]] },
  open: { dur: 1.1, fall: 4.5, dark: 0.12, gain: 0.022, taps: [[0.16, 0.12]] },
  canyon: { dur: 2.2, fall: 2.2, dark: 0.16, gain: 0.03, taps: [[0.29, 0.4], [0.47, 0.3], [0.78, 0.22], [1.15, 0.14]] },
};
/** Room response, the same every time it is made. */
export function makeImpulse(ctx: BaseAudioContext, room: Room = 'street', size = 1) {
  const q = ROOMS[room], sr = ctx.sampleRate, n = Math.ceil(sr * q.dur * size), b = ctx.createBuffer(2, n, sr); let seed = 77; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 1073741823.5 - 1);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c); let y = 0; for (let i = 0; i < n; i++) { const t = i / sr; y += q.dark * (rnd() * Math.min(1, t * 60) - y); d[i] = y * q.gain * Math.exp(-t * q.fall) * Math.min(1, (n - i) / (0.05 * sr)) * 2.2; }
    // Each wall answers a little differently in each ear
    for (const [t, v] of q.taps) { const at = Math.floor((t + (c ? 0.0045 : 0) * (t * 40 % 2 > 1 ? 1 : -1)) * sr), w = Math.floor(sr * 0.0035); for (let i = 0; i < w && at + i < n; i++) d[at + i] += rnd() * v * 0.16 * (1 - i / w); }
  }
  return b;
}
