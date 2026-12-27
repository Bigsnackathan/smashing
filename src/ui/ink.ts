/** Drawing tools for a world of broken stone and comic ink. The page and the panels in VR are painted with the same ones. */
export interface Tones { body: string; deep: string; hot: string }
export const INK = '#070a06', PAPER = '#f6f1d3', CAPTION = '#ffe45c';
type C = CanvasRenderingContext2D;
type P = [number, number];
const canvas = (w: number, h: number) => Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.ceil(w)), height: Math.max(1, Math.ceil(h)) });
const stamps = new Map<string, HTMLCanvasElement>();
/** Paints something once and then only copies it, so pointing around a menu costs next to nothing. */
export function stamp(c: C, key: string, x: number, y: number, w: number, h: number, draw: (c: C) => void) { let s = stamps.get(key); if (!s) { if (stamps.size > 220) stamps.delete(stamps.keys().next().value!); s = canvas(w, h); draw(s.getContext('2d')!); stamps.set(key, s); } c.drawImage(s, x, y); }
/** Same seed, same cracks: nothing flickers when it is painted again. */
export const dice = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
export const seedOf = (s: string) => { let h = 7; for (const k of s) h = (h * 31 + k.charCodeAt(0)) >>> 0; return h; };
export const display = (size: number) => `${size}px "Bowlby One", Impact, sans-serif`;
export const text = (size: number, weight = 700) => `${weight} ${size}px "Barlow Condensed", "Arial Narrow", sans-serif`;
export const loadType = () => Promise.all([display(40), text(20, 700), text(20, 800)].map((f) => document.fonts.load(f))).catch(() => undefined);
export const mix = (a: string, b: string, k: number) => { const n = (s: string, i: number) => parseInt(s.slice(1 + i * 2, 3 + i * 2), 16); return '#' + [0, 1, 2].map((i) => Math.round(n(a, i) + (n(b, i) - n(a, i)) * k).toString(16).padStart(2, '0')).join(''); };

const path = (c: C, p: P[]) => { c.beginPath(); p.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); };
/** A four-sided panel cut at a slant, with bites knocked out of its edges. */
export function shard(x: number, y: number, w: number, h: number, seed = 1, slant = 0.12, bites = 1): P[] {
  const r = dice(seed), s = h * slant, q: P[] = [[x + Math.max(0, s), y], [x + w + Math.min(0, s), y], [x + w - Math.max(0, s), y + h], [x - Math.min(0, s), y + h]], out: P[] = [], u = Math.min(w, h);
  q.forEach((a, i) => {
    const b = q[(i + 1) % 4], L = Math.hypot(b[0] - a[0], b[1] - a[1]), dx = (b[0] - a[0]) / L, dy = (b[1] - a[1]) / L; out.push(a);
    const n = Math.round(bites * (i % 2 ? 1 : Math.min(3, L / h) * 0.7 + 0.5)), at: number[] = []; for (let k = 0; k < n; k++) at.push(0.12 + r() * 0.7); at.sort((m, o) => m - o);
    let last = 0; for (const t of at) { const W = u * (0.05 + r() * 0.09), D = u * (0.03 + r() * 0.06), k = t * L; if (k < last + W * 0.5 || k + W > L) continue; last = k + W; for (const [e, d] of [[k, 0], [k + W * (0.3 + r() * 0.3), D], [k + W, 0]]) out.push([a[0] + dx * e - dy * d, a[1] + dy * e + dx * d]); }
  }); return out;
}
/** Cracks that branch away from a point and thin out as they go. */
export function cracks(c: C, x: number, y: number, R: number, seed: number, n = 4, wide = 5) {
  const r = dice(seed); c.lineCap = 'round'; c.lineJoin = 'miter';
  const run = (a: number, px: number, py: number, L: number, w: number, deep: number) => { let k = 0; while (k < L && w > 0.4) { const s = L * (0.1 + r() * 0.16), nx = px + Math.cos(a) * s, ny = py + Math.sin(a) * s; c.lineWidth = w; c.beginPath(); c.moveTo(px, py); c.lineTo(nx, ny); c.stroke(); if (deep < 2 && r() < 0.4) run(a + (r() < 0.5 ? -1 : 1) * (0.6 + r() * 0.5), nx, ny, (L - k) * 0.5, w * 0.6, deep + 1); a += (r() - 0.5) * 1.1; px = nx; py = ny; k += s; w *= 0.82; } };
  const a0 = r() * 6.28; for (let i = 0; i < n; i++) run(a0 + (i / n) * 6.28 + (r() - 0.5) * 0.7, x, y, R * (0.6 + r() * 0.5), wide, 0);
}
/** Printed dots that grow towards one side. angle points at the heavy end. */
export function dots(c: C, x: number, y: number, w: number, h: number, step: number, angle: number, col: string, power = 1) {
  c.fillStyle = col; const dx = Math.cos(angle), dy = Math.sin(angle), m = (Math.abs(dx) * w + Math.abs(dy) * h) / 2; c.beginPath();
  for (let j = 0, Y = y; Y < y + h + step; Y += step * 0.86, j++) for (let X = x + (j % 2 ? step / 2 : 0); X < x + w + step; X += step) { const k = (((X - x - w / 2) * dx + (Y - y - h / 2) * dy) / m) * 0.5 + 0.5, R = step * 0.62 * Math.max(0, k * power - (power - 1) * 0 - 0.18); if (R > 0.35) { c.moveTo(X + R, Y); c.arc(X, Y, R, 0, 6.29); } } c.fill();
}
/** Light bursting out from behind something. */
export function rays(c: C, x: number, y: number, R: number, n: number, seed: number, col: string) { const r = dice(seed); c.fillStyle = col; for (let i = 0; i < n; i++) { const a = ((i + r() * 0.6) / n) * 6.283, w = (0.2 + r() * 0.5) / n * 3.1, k = R * (0.12 + r() * 0.22); c.beginPath(); c.moveTo(x + Math.cos(a) * k, y + Math.sin(a) * k); c.lineTo(x + Math.cos(a - w) * R, y + Math.sin(a - w) * R); c.lineTo(x + Math.cos(a + w) * R, y + Math.sin(a + w) * R); c.fill(); } }
/** The jagged star behind a big hit. */
export function star(cx: number, cy: number, rx: number, ry: number, n: number, seed: number): P[] { const r = dice(seed), o: P[] = []; for (let i = 0; i < n * 2; i++) { const a = (i / (n * 2)) * 6.283 + (r() - 0.5) * 0.12, k = i % 2 ? 0.7 + r() * 0.08 : 0.9 + r() * 0.1; o.push([cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k]); } return o; }
export function shape(c: C, p: P[], fill: string | CanvasGradient, line = 6, ink = INK) { path(c, p); if (line) { c.lineJoin = 'miter'; c.miterLimit = 3; c.lineWidth = line * 2; c.strokeStyle = ink; c.stroke(); } c.fillStyle = fill; c.fill(); }
export function inside(c: C, p: P[], draw: () => void) { c.save(); path(c, p); c.clip(); draw(); c.restore(); }

/** A block of rock: lit from above, shaded in dots, split by cracks, standing on its own thickness. */
export function rock(c: C, x: number, y: number, w: number, h: number, t: Tones, o: { seed?: number; slant?: number; mood?: 'idle' | 'hot' | 'dark' | 'over'; depth?: number; line?: number; crack?: boolean } = {}) {
  const { seed = 3, slant = 0.1, mood = 'idle', depth = Math.min(10, h * 0.1), line = Math.max(2.5, Math.min(6, h * 0.05)), crack = true } = o, H = h - depth, p = shard(x + line, y + line, w - line * 2, H - line * 2, seed, slant);
  const top = { idle: mix(t.body, t.hot, 0.12), over: mix(t.body, t.hot, 0.45), hot: t.hot, dark: mix(t.deep, t.body, 0.3) }[mood], low = { idle: mix(t.body, t.deep, 0.5), over: t.body, hot: mix(t.hot, t.body, 0.6), dark: mix(t.deep, INK, 0.4) }[mood];
  c.save(); c.translate(0, depth); shape(c, p, mood === 'dark' ? INK : mix(t.deep, INK, 0.35), line); c.restore(); const g = c.createLinearGradient(0, y, 0, y + H); g.addColorStop(0, top); g.addColorStop(1, low); shape(c, p, g, line);
  inside(c, p, () => {
    dots(c, x, y, w, H, Math.max(5, h * 0.085), Math.PI * 0.32, mood === 'dark' ? 'rgba(0,0,0,.4)' : mix(t.deep, t.body, 0.25) + (mood === 'hot' ? '55' : '88')); c.fillStyle = 'rgba(255,255,255,.28)'; c.fillRect(x, y + line, w, Math.max(2, h * 0.035));
    if (crack) { const r = dice(seed + 9), side = r() < 0.5 ? 0.04 : 0.97, cy = y + H * (0.2 + r() * 0.6), W = Math.max(1.5, h * 0.028); c.strokeStyle = 'rgba(255,255,255,.22)'; cracks(c, x + w * side + 1.5, cy + 1.5, h * 0.75, seed + 5, 5, W); c.strokeStyle = mood === 'hot' ? mix(t.body, t.deep, 0.7) : INK; cracks(c, x + w * side, cy, h * 0.75, seed + 5, 5, W); }
  });
}

/**
 * Letters hewn from stone. Each one stands at its own angle, has corners knocked off, cracks running through it and a
 * thick side that falls away below. Returns a canvas, with the room its outline needs already around it.
 */
export function carve(word: string, size: number, t: Tones, o: { depth?: number; wild?: number; seed?: number; swell?: number; crack?: number; glow?: number; tight?: number } = {}) {
  const { depth = size * 0.13, wild = 1, seed = seedOf(word), swell = 0, crack = 1, glow = 0, tight = 0.045 } = o, r = dice(seed), m = document.createElement('canvas').getContext('2d')!; m.font = display(size);
  const line = Math.max(2, size * 0.045), pad = line * 2 + size * 0.1 * wild + glow, ls = [...word].map((ch, i, a) => { const k = a.length > 1 ? Math.abs(i / (a.length - 1) - 0.5) * 2 : 0; return { ch, w: m.measureText(ch).width, s: 1 + swell * k * k, a: (r() - 0.5) * 0.09 * wild, y: (r() - 0.5) * size * 0.07 * wild, x: 0 }; });
  let x = pad; for (const l of ls) { l.x = x; x += l.w * l.s - size * tight; } const up = size * 0.76 * (1 + swell), W = x + pad, H = up + pad * 2 + depth + size * 0.06, base = pad + up;
  // Face mask first, chips and all, so the thickness and the outline follow the broken edge
  const face = canvas(W, H), f = face.getContext('2d')!; f.font = display(size); f.textBaseline = 'alphabetic'; f.fillStyle = '#fff';
  for (const l of ls) { f.save(); f.translate(l.x + (l.w * l.s) / 2, base + l.y); f.rotate(l.a); f.scale(l.s, l.s); f.fillText(l.ch, -l.w / 2, 0); f.restore(); }
  f.globalCompositeOperation = 'destination-out'; for (const l of ls) if (l.ch !== ' ') for (let i = 0; i < 2 * crack; i++) { const e = r() * 4 | 0, cx = l.x + l.w * l.s * (e % 2 ? 0.98 : 0.02 + r() * 0.1), cy = base - size * 0.74 * l.s * (e > 1 ? 1 : 0.02) + (r() - 0.5) * size * 0.1, q = size * (0.05 + r() * 0.07) * Math.min(1, wild); if (q < 1) continue; path(f, Array.from({ length: 5 }, (_, k): P => { const a = (k / 5) * 6.28 + r(); return [cx + Math.cos(a) * q * (0.6 + r() * 0.7), cy + Math.sin(a) * q * (0.6 + r() * 0.7)]; })); f.fill(); }
  const tint = (col: string | CanvasGradient) => { const q = canvas(W, H), g = q.getContext('2d')!; g.drawImage(face, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = col; g.fillRect(0, 0, W, H); return q; };
  const out = canvas(W, H), c = out.getContext('2d')!, ink = tint(INK); const g = c.createLinearGradient(0, pad, 0, base); g.addColorStop(0, mix(t.hot, '#ffffff', 0.35)); g.addColorStop(0.32, t.hot); g.addColorStop(0.62, mix(t.hot, t.body, 0.75)); g.addColorStop(1, mix(t.body, t.deep, 0.35));
  if (glow) { c.shadowColor = t.hot; c.shadowBlur = glow; c.drawImage(tint(t.body), 0, 0); c.shadowBlur = 0; }
  const ring = canvas(W, H), rc = ring.getContext('2d')!, N = 14; for (let i = 0; i < N; i++) { const a = (i / N) * 6.283; rc.drawImage(ink, Math.cos(a) * line, Math.sin(a) * line); } for (const k of [0, 0.5, 1]) c.drawImage(ring, 0, depth * k);
  const side = canvas(W, H), s = side.getContext('2d')!; const sg = c.createLinearGradient(0, base - size, 0, base + depth); sg.addColorStop(0, mix(t.body, t.deep, 0.55)); sg.addColorStop(1, mix(t.deep, INK, 0.4)); const body = tint(sg); for (let i = Math.ceil(depth); i >= 0; i -= 2) s.drawImage(body, 0, i); c.drawImage(side, 0, 0);
  const top = tint(g), q = top.getContext('2d')!; q.globalCompositeOperation = 'source-atop'; dots(q, 0, base - size * 0.5, W, size * 0.62, Math.max(4, size * 0.052), Math.PI / 2, mix(t.deep, t.body, 0.35) + '99', 1.05);
  for (let i = 0; i < Math.min(420, W * H / 260) * crack; i++) { q.fillStyle = r() < 0.5 ? 'rgba(0,0,0,.13)' : 'rgba(255,255,255,.16)'; const e = 1 + r() * size * 0.018; q.fillRect(r() * W, r() * H, e, e * 0.8); }
  if (crack) ls.forEach((l, i) => { if (l.ch === ' ' || r() > 0.85) return; const X = l.x + l.w * l.s * (0.2 + r() * 0.6), Y = base - size * (r() < 0.5 ? 0.76 : 0.02), sd = seed + i * 17, w = size * 0.026 * crack; q.strokeStyle = 'rgba(255,255,255,.5)'; cracks(q, X + w * 0.7, Y + w * 0.5, size * 0.62, sd, 3, w); q.strokeStyle = mix(t.deep, INK, 0.5); cracks(q, X, Y, size * 0.62, sd, 3, w); });
  // A lit upper edge
  const hi = tint('rgba(255,255,255,.75)'), hc = hi.getContext('2d')!; hc.globalCompositeOperation = 'destination-out'; hc.drawImage(face, 0, Math.max(1.2, size * 0.018)); q.drawImage(hi, 0, 0); c.drawImage(top, 0, 0);
  return Object.assign(out, { pad, base });
}
