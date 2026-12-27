import type { PowerType } from '../core/Settings';

/** The whole interface takes on the hero's colour. body fills what is chosen, deep is the ground it sits on, hot marks numbers and headings. */
export const THEME: Record<PowerType, { body: string; deep: string; hot: string }> = {
  green: { body: '#3b7a26', deep: '#14260f', hot: '#c9ff9e' }, red: { body: '#c2331b', deep: '#2e0e08', hot: '#ffd08a' }, blue: { body: '#2866c0', deep: '#0b1b38', hot: '#bfe6ff' }, purple: { body: '#7a3cb4', deep: '#210f36', hot: '#ebcbff' },
};
export const CHALK = '#f4f7ef';
/** One typeface whose letters widen with force: narrow is idle, wide is chosen or fast. */
export type Width = 'tight' | 'normal' | 'wide';
const STRETCH = { tight: 'ultra-condensed', normal: 'normal', wide: 'extra-expanded' } as const;
export function type(c: CanvasRenderingContext2D, size: number, weight = 700, width: Width = 'normal') { c.font = `${weight} ${size}px Anybody, system-ui, sans-serif`; (c as any).fontStretch = STRETCH[width]; }
export const loadType = () => Promise.all(['800 40px Anybody', '500 20px Anybody'].map((f) => document.fonts.load(f))).catch(() => undefined);
/** Messages arrive in capitals from the systems that send them. Short names such as SWAT stay as they are. */
export const plain = (s: string) => (s === s.toUpperCase() && s.length > 4 ? (s.charAt(0) + s.slice(1).toLowerCase()).replace(/\bswat\b/gi, 'SWAT') : s);
