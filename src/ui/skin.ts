import { rock, type Tones } from './ink';

type Paint = (c: CanvasRenderingContext2D, w: number, h: number, over: boolean) => void;
const all = new Map<HTMLElement, () => void>(), pad = 8;
const seen = new ResizeObserver((l) => { for (const e of l) all.get(e.target as HTMLElement)?.(); });
/** Paints behind an element's own words, and again whenever it changes size or is pointed at. */
export function skin(e: HTMLElement, paint: Paint) {
  const old = e.querySelector<HTMLCanvasElement>(':scope > .skin'), cv = old ?? Object.assign(document.createElement('canvas'), { className: 'skin' }); if (!old) { cv.setAttribute('aria-hidden', 'true'); e.prepend(cv); for (const k of ['pointerenter', 'pointerleave', 'focus', 'blur']) e.addEventListener(k, () => all.get(e)?.()); }
  all.set(e, () => { const w = e.offsetWidth, h = e.offsetHeight, d = Math.min(2, devicePixelRatio || 1); if (!w || !h) return; cv.width = (w + pad * 2) * d; cv.height = (h + pad * 2) * d; cv.style.cssText = `left:${-pad}px;top:${-pad}px;width:${w + pad * 2}px;height:${h + pad * 2}px`; const c = cv.getContext('2d')!; c.scale(d, d); c.translate(pad, pad); paint(c, w, h, e.matches(':hover') || e.matches(':focus-visible')); });
  seen.observe(e); all.get(e)!();
}
export const repaint = () => { for (const [e, f] of all) if (e.isConnected) f(); else { all.delete(e); seen.unobserve(e); } };
/** A button cut from rock. */
export const stone = (e: HTMLElement, tones: () => Tones, mood: () => 'idle' | 'hot' | 'dark', seed: number, slant = 0.1) => skin(e, (c, w, h, over) => rock(c, 0, 0, w, h, tones(), { seed, slant, mood: over && !(e as HTMLButtonElement).disabled ? (mood() === 'hot' ? 'hot' : 'over') : mood() }));
