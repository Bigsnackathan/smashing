import { POWERS } from '../powers/Powers';
import type { PowerType } from '../core/Settings';
import { CAPTION, INK, PAPER, carve, dots, inside, mix, rays, shape, shard, stamp, star, text, display, type Tones } from './ink';
import { THEME } from './theme';

type C = CanvasRenderingContext2D;
/** The five heroes, drawn by the game's own cover printer (see tests/e2e/portraits.mjs). */
export const FACES = Object.fromEntries((Object.keys(POWERS) as PowerType[]).map((k) => { const i = new Image(); i.src = `ui/${k}.webp`; return [k, i]; })) as Record<PowerType, HTMLImageElement>;
export const loadFaces = () => Promise.all(Object.values(FACES).map((i) => i.decode().catch(() => undefined)));

const kept = new Map<string, ReturnType<typeof carve>>();
/** Carving is slow, so a word is carved once and kept. */
export function word(s: string, size: number, t: Tones, o: Parameters<typeof carve>[3] = {}) { const k = `${s}|${size}|${t.hot}|${JSON.stringify(o)}`; let v = kept.get(k); if (!v) { if (kept.size > 60) kept.delete(kept.keys().next().value!); kept.set(k, (v = carve(s, size, t, o))); } return v; }
/** Carved word drawn no wider than max. x is its left edge, or its middle or right edge. Returns the width it took. */
export function put(c: C, s: string, x: number, y: number, size: number, t: Tones, max = 1e4, align: 'left' | 'center' | 'right' = 'left', o: Parameters<typeof carve>[3] = {}) { const fine = size < 80 ? 2 : 1, w = word(s, size * fine, t, o), k = Math.min(1 / fine, max / (w.width - w.pad * 2)), W = w.width * k; c.drawImage(w, x - (align === 'left' ? w.pad * k : align === 'center' ? W / 2 : W - w.pad * k), y - w.base * k, W, w.height * k); return W - w.pad * 2 * k; }
/** Numbers that change all the time: the same look, without the carving. */
export function count(c: C, s: string, x: number, y: number, size: number, t: Tones, align: CanvasTextAlign = 'left') { c.font = display(size); c.textAlign = align; c.lineJoin = 'round'; c.strokeStyle = c.fillStyle = INK; c.lineWidth = size * 0.2; c.strokeText(s, x, y); c.strokeText(s, x, y + size * 0.08); c.fillStyle = mix(t.body, t.deep, 0.5); c.fillText(s, x, y + size * 0.07); const g = c.createLinearGradient(0, y - size * 0.75, 0, y); g.addColorStop(0, mix(t.hot, '#ffffff', 0.5)); g.addColorStop(0.5, t.hot); g.addColorStop(1, mix(t.hot, t.body, 0.6)); c.fillStyle = g; c.fillText(s, x, y); }
/** Plain words with an ink edge, readable over anything. */
export function say(c: C, s: string, x: number, y: number, size: number, col = PAPER, align: CanvasTextAlign = 'left', max?: number, weight = 700) { c.font = text(size, weight); c.textAlign = align; if (col !== INK) { c.lineJoin = 'round'; c.strokeStyle = INK; c.lineWidth = size * 0.2; c.strokeText(s, x, y, max); } c.fillStyle = col; c.fillText(s, x, y, max); }

/** One hero in a slanted comic panel, his name smashed across the bottom. */
export function panel(c: C, k: PowerType, x: number, y: number, w: number, h: number, o: { on?: boolean; over?: boolean; name?: number; slant?: number; line?: number; focus?: number; lit?: boolean; zoom?: number } = {}) {
  const { on = false, over = false, slant = 0.12, line = Math.max(3, h * 0.022), name = h * 0.2, focus = 0.36, lit = false, zoom = 1 } = o, t = THEME[k], p = shard(x + line * 2, y + line * 2, w - line * 4, h - line * 4, 5 + k.length, slant, 0.7), im = FACES[k];
  shape(c, p, INK, line * 2.6); shape(c, p, t.body, on || over ? line * 1.7 : line, on ? t.hot : over ? PAPER : mix(PAPER, INK, 0.22)); shape(c, p, t.body, line * 0.6);
  inside(c, p, () => {
    if (im.complete && im.naturalWidth) { const z = Math.max(w / im.naturalWidth, h / im.naturalHeight) * zoom, W = im.naturalWidth * z, H = im.naturalHeight * z; c.drawImage(im, x + (w - W) / 2, y + (h - H) * focus, W, H); } else rays(c, x + w / 2, y + h * 0.4, w, 26, 4, t.deep);
    if (!on && !over && !lit) { c.fillStyle = t.deep + '80'; c.fillRect(x, y, w, h); } const g = c.createLinearGradient(0, y + h * 0.45, 0, y + h); g.addColorStop(0, t.deep + '00'); g.addColorStop(1, mix(t.deep, INK, 0.5) + 'f2'); c.fillStyle = g; c.fillRect(x, y, w, h);
  });
  if (name) put(c, POWERS[k].name.toUpperCase(), x + w / 2 - h * slant * 0.3, y + h - line * 3 - name * 0.32, Math.round(name), t, w * 0.86 - h * slant * 0.4, 'center');
}

const blastWord = (title: string, t: Tones) => word(title.toUpperCase(), 68, t);
/** Carves the words of a message ahead of time, one frame before they are needed. */
export const prepare = (title: string, t: Tones) => void blastWord(title, t);
/** A hit message: carved words breaking out of a star, with a caption underneath. */
export function blast(title: string, sub: string | undefined, t: Tones, W = 960, H = 375) {
  const cv = Object.assign(document.createElement('canvas'), { width: W, height: H }), c = cv.getContext('2d')!, s = title.toUpperCase(), w = blastWord(title, t), k = Math.min(1.35, (W * 0.9) / w.width), tw = w.width * k, cy = H * (sub ? 0.42 : 0.5), rx = Math.min(W / 2 - 14, tw * 0.56 + 60), seed = s.length + 3, p = star(W / 2, cy, rx, H * (sub ? 0.39 : 0.44), 15, seed);
  c.save(); c.translate(6, 10); shape(c, p, INK, 7); c.restore(); shape(c, p, CAPTION, 7); inside(c, p, () => { rays(c, W / 2, cy, rx, 30, seed, '#fff3a8'); dots(c, 0, cy - H * 0.4, W, H * 0.8, 15, Math.PI / 2, '#ff7a1a'); });
  c.save(); c.translate(W / 2, cy); c.rotate(-0.035); c.drawImage(w, -tw / 2, -w.height * k / 2, tw, w.height * k); c.restore();
  if (sub) { c.font = text(40, 800); const sw = Math.min(W - 60, c.measureText(sub).width) + 56; caption(c, sub, (W - sw) / 2, H - 84, sw, 66, 40); } return cv;
}
/** The narrator's box. */
export function caption(c: C, s: string, x: number, y: number, w: number, h: number, size: number) { const p = shard(x + 5, y + 5, w - 10, h - 10, s.length, 0.08, 0.5); c.save(); c.translate(3, 5); shape(c, p, INK, 5); c.restore(); shape(c, p, PAPER, 5); c.textBaseline = 'alphabetic'; say(c, s, x + w / 2, y + h / 2 + size * 0.34, size, INK, 'center', w - 34, 800); }

export interface Vitals { power: PowerType; title: string; hp: number; rage: number; charge: number; line: string; t: number }
/** Portrait, health and rage. Rage is a row of shards: they light one by one, and shake when they are all lit. Drawn 512 wide and 200 high. */
export function vitals(c: C, v: Vitals) {
  const t = THEME[v.power], mad = v.rage > 0.85, r = () => (mad ? (Math.random() - 0.5) * 5 : 0), hurt = v.hp < 0.3; c.textBaseline = 'alphabetic';
  stamp(c, ['face', v.power, mad, FACES[v.power].complete].join(), r(), 6 + r(), 180, 190, (c) => panel(c, v.power, 0, 0, 178, 188, { on: mad, lit: true, name: 0, slant: 0.1, focus: 0.26, zoom: 1.7 }));
  const w = 300 * Math.max(0, Math.min(1, v.hp)), bar = shard(176, 78, 318, 34, 3, 0.35, 0.4); shape(c, bar, mix(t.deep, INK, 0.6), 6); inside(c, bar, () => { const g = c.createLinearGradient(0, 78, 0, 112); const [a, b] = hurt ? ['#ff8a5c', '#d01818'] : ['#fffdf0', '#d8cfa0']; g.addColorStop(0, a); g.addColorStop(1, b); c.fillStyle = g; c.beginPath(); c.moveTo(170, 78); c.lineTo(188 + w + 6, 78); c.lineTo(182 + w - 6, 112); c.lineTo(170, 112); c.fill(); dots(c, 176, 78, 320, 34, 9, Math.PI / 2, 'rgba(0,0,0,.22)', 0.9); });
  const N = 10, lit = v.rage * N; for (let i = 0; i < N; i++) { const k = Math.max(0, Math.min(1, lit - i)), p = shard(168 + i * 31.5 + r(), 124 + r(), 36, 40, 31 + i, 0.3, 0.8); shape(c, p, mix(t.deep, INK, 0.5), 5); if (k > 0) inside(c, p, () => { const g = c.createLinearGradient(0, 124, 0, 164); g.addColorStop(0, mad ? '#ffffff' : mix(t.hot, '#ffffff', 0.35)); g.addColorStop(1, mix(t.hot, t.body, mad ? 0.2 : 0.6)); c.fillStyle = g; c.fillRect(160 + i * 31.5, 164 - 42 * k, 50, 44); }); }
  put(c, v.title.toUpperCase(), 186, 62, 44, t, 300); if (v.line) say(c, v.line, 172, 192, 25, PAPER, 'left', 320);
  if (v.charge > 0.02) { c.fillStyle = INK; c.fillRect(168, 168, 328, 6); c.fillStyle = CAPTION; c.fillRect(168, 168, 328 * Math.min(1, v.charge), 6); }
}
