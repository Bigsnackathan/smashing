import { ClampToEdgeWrapping, Data3DTexture, HalfFloatType, LinearFilter, RGBAFormat } from 'three';
import type { SkyName } from './Sky';

/** One look, in the terms a colourist would use. Every hour, weather and place is described by these numbers and nothing else. */
export interface Grade {
  /** Stops of exposure. */ ev: number;
  /** White balance: warm above zero, cool below. */ temp: number; /** Magenta above zero, green below. */ tint: number;
  /** Steepness of the film curve through middle grey. */ contrast: number; sat: number;
  /** What each part of the range leans towards, as small offsets per channel. */ low: number[]; mid: number[]; high: number[];
}
const g = (ev: number, temp: number, tint: number, contrast: number, sat: number, low: number[], mid: number[], high: number[]): Grade => ({ ev, temp, tint, contrast, sat, low, mid, high });
/** The hours. Shade always leans away from the light, which is what separates a street in the sun from the same street in shadow. */
export const HOURS: Record<SkyName, Grade> = {
  day: g(0.0, 0.05, 0, 1.36, 1.08, [-0.012, 0.0, 0.018], [0, 0, 0], [0.02, 0.008, -0.015]),
  golden: g(0.02, 0.03, 0.01, 1.44, 1.1, [-0.018, 0.002, 0.026], [0.01, 0, -0.006], [0.035, 0.012, -0.04]),
  sunset: g(0.05, 0.03, 0.05, 1.44, 1.04, [-0.004, -0.008, 0.034], [0.014, -0.004, 0.004], [0.045, 0.004, -0.045]),
  night: g(0.34, -0.1, 0.0, 1.34, 1.04, [-0.012, 0.004, 0.024], [-0.006, 0.0, 0.01], [0.03, 0.01, -0.02]),
  storm: g(0.05, -0.08, -0.03, 1.46, 0.84, [-0.01, 0.008, 0.014], [-0.004, 0.004, 0.002], [0.0, 0.006, 0.0]),
};
/** What a place adds to the hour. */
export const PLACES: Record<string, Partial<Grade>> = {
  bay: {}, metro: { temp: -0.03, contrast: 0.05, sat: -0.03, low: [-0.004, 0.004, 0.008] }, suburb: { temp: 0.02, sat: 0.05, contrast: -0.03 },
  desert: { temp: 0.09, contrast: 0.04, sat: 0.04, low: [-0.012, 0.004, 0.012], high: [0.015, 0.006, -0.02] }, industry: { temp: 0.03, tint: -0.06, sat: -0.12, contrast: 0.05, low: [-0.002, 0.008, -0.002] },
  alpine: { temp: -0.09, sat: -0.02, contrast: 0.03, high: [-0.008, 0.002, 0.014] }, village: { temp: 0.04, sat: 0.03 }, forest: { tint: -0.03, temp: -0.02, sat: 0.02, contrast: 0.05, low: [-0.008, 0.008, 0.004] },
  coast: { temp: -0.02, sat: 0.05, low: [-0.01, 0.004, 0.012] }, open: {}, inside: { ev: 0.55, temp: 0.03, contrast: -0.06 },
};
const PLAIN = g(0, 0, 0, 1, 1, [0, 0, 0], [0, 0, 0], [0, 0, 0]);
export const packGrade = (q: Partial<Grade>, base = PLAIN) => { const o = { ...base, ...q }; return [o.ev, o.temp, o.tint, o.contrast, o.sat, ...o.low, ...o.mid, ...o.high]; };
const NIL = g(0, 0, 0, 0, 0, [0, 0, 0], [0, 0, 0], [0, 0, 0]);
/** The numbers of an hour in a place. */
export const gradeFor = (h: SkyName, place: string) => { const a = packGrade(HOURS[h]), b = packGrade(PLACES[place] ?? {}, NIL); return a.map((x, i) => x + b[i]); };

/** The table is read by the logarithm of the light: from LO stops below 1 up to HI above it. The shader does the same sum. */
export const LO = -10, HI = 6, EPS = 2 ** LO, SIZE = 32;
const lum = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b, clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const MID_IN = 0.18, MID_OUT = 0.2, WHITE = 22, SHOULDER = 0.965;
/** Film: a straight middle, a long soft shoulder up to WHITE, and a toe that still tells dark from black. */
function curve(a: number) {
  const ad = a * SHOULDER, ma = MID_IN ** a, mad = MID_IN ** ad, wa = WHITE ** a, wad = WHITE ** ad, d = (wad - mad) * MID_OUT, b = (-ma + wa * MID_OUT) / d, c = (wad * ma - wa * mad * MID_OUT) / d;
  return (x: number) => (x <= 0 ? 0 : clamp01(x ** a / (x ** ad * b + c)));
}
/** Bright colours travel towards white as light does on film, instead of clipping one channel after the other. */
const IN = 0.09;
/** How finely the film curve is kept. Steps are even in the fourth root of the light, which puts most of them where the eye looks hardest. */
const STEPS = 4096, TOP = 160, K = STEPS / TOP ** 0.25;
/** The curves last used. Steepness is rounded far below what shows, so a slow change of hour finds the curve of the frame before again. */
const curves = new Map<number, Float32Array>();
function film(contrast: number) {
  const key = Math.round(contrast * 2000); let t = curves.get(key); if (t) return t; const f = curve(key / 2000); t = new Float32Array(STEPS + 2); for (let i = 0; i < t.length; i++) { const r = i / K, q = r * r; t[i] = f(q * q); }
  if (curves.size > 7) curves.delete(curves.keys().next().value!); curves.set(key, t); return t;
}
/** Scene light in, light on the display out (linear, 0 to 1). */
export function grader(p: number[]) {
  const [ev, temp, tint, contrast, sat, l0, l1, l2, m0, m1, m2, h0, h1, h2] = p, T = film(contrast), w0 = 1 + temp * 0.55 + tint * 0.2, w1 = 1 - tint * 0.45, w2 = 1 - temp * 0.75 + tint * 0.2, n = 2 ** ev / lum(w0, w1, w2), G0 = w0 * n, G1 = w1 * n, G2 = w2 * n, back = -IN / (1 - IN);
  const C = (x: number) => { if (!(x > 0)) return 0; const y = Math.sqrt(Math.sqrt(x)) * K; if (y >= STEPS) return T[STEPS]; const i = y | 0; return T[i] + (T[i + 1] - T[i]) * (y - i); };
  return (r: number, g: number, b: number, o: { [i: number]: number }) => {
    let x = r * G0, y = g * G1, z = b * G2, m = (x + y + z) / 3; x = C(x + (m - x) * IN); y = C(y + (m - y) * IN); z = C(z + (m - z) * IN); m = (x + y + z) / 3;
    x = Math.sqrt(clamp01(x + (m - x) * back)); y = Math.sqrt(clamp01(y + (m - y) * back)); z = Math.sqrt(clamp01(z + (m - z) * back)); // the wheels work on what the eye sees as even steps
    const l = lum(x, y, z), d = 1 - l, s = d * d * d * Math.min(1, l * 9) * 1.6, h = l * l * l * (1 - l * 0.55) * 1.4, e = 4 * l * d, hi = Math.max(x, y, z), chroma = hi > 0 ? 1 - Math.min(x, y, z) / hi : 0, k = 1 + (sat - 1) * (1 - chroma * 0.75);
    x = clamp01(l + (x - l) * k + l0 * s + m0 * e + h0 * h); y = clamp01(l + (y - l) * k + l1 * s + m1 * e + h1 * h); z = clamp01(l + (z - l) * k + l2 * s + m2 * e + h2 * h); o[0] = x * x; o[1] = y * y; o[2] = z * z;
  };
}
const HALF = (() => { // enough for 0 to 1
  const f = new Float32Array(1), i = new Int32Array(f.buffer); return (v: number) => { f[0] = v; const x = i[0], e = ((x >> 23) & 255) - 112, m = (x >> 13) & 1023; return e <= 0 ? (e < -10 ? 0 : ((m | 1024) >> (1 - e))) : (e << 10) | m; };
})();

/** The steps of light along each side of the table. */
const AT = Float64Array.from({ length: SIZE }, (_, i) => Math.max(0, 2 ** (LO + ((HI - LO) * i) / (SIZE - 1)) - EPS));

/** The colour table every pixel passes through once. It is worked out a few slices a frame, so a change of hour costs nothing you could notice. */
export class GradeTable {
  readonly tex: Data3DTexture; private data = new Uint16Array(SIZE ** 3 * 4); private now: number[] = []; private next = SIZE; private f = grader(packGrade({})); private o = [0, 0, 0];
  constructor() {
    const t = (this.tex = new Data3DTexture(this.data as never, SIZE, SIZE, SIZE)); t.format = RGBAFormat; t.type = HalfFloatType; t.minFilter = t.magFilter = LinearFilter; t.wrapS = t.wrapT = t.wrapR = ClampToEdgeWrapping; t.unpackAlignment = 1; t.generateMipmaps = false; t.clone = () => t; // shared by every material as it is
  }
  /** Aims at a look. slices: how much of the table to work out now. */
  set(p: number[], slices = 2) {
    if (this.next >= SIZE) { if (this.now.length && this.now.every((x, i) => Math.abs(x - p[i]) < 0.0015)) return; this.now = p.slice(); this.f = grader(p); this.next = 0; }
    const o = this.o, end = Math.min(SIZE, this.next + slices);
    for (let b = this.next; b < end; b++) for (let g = 0; g < SIZE; g++) for (let r = 0; r < SIZE; r++) { this.f(AT[r], AT[g], AT[b], o); const i = (b * SIZE * SIZE + g * SIZE + r) * 4; for (let c = 0; c < 3; c++) this.data[i + c] = HALF(Math.sqrt(o[c])); this.data[i + 3] = 15360; }
    this.next = end; if (end === SIZE) this.tex.needsUpdate = true;
  }
}
