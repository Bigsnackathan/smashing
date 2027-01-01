import type { PowerType } from '../core/Settings';
import type { Tones } from './ink';

/** Every hero prints the interface in his own three colours: body fills stone, deep is the shadow behind it, hot is what glows. */
export const THEME: Record<PowerType, Tones> = {
  green: { body: '#3f951f', deep: '#12290c', hot: '#b6ff3d' }, red: { body: '#c2331b', deep: '#2e0e08', hot: '#ffc23d' }, blue: { body: '#2866c0', deep: '#0b1b38', hot: '#8fe0ff' }, purple: { body: '#7a3cb4', deep: '#210f36', hot: '#e79bff' }, steel: { body: '#6f7f88', deep: '#10191d', hot: '#6dffdf' }, amber: { body: '#c98a12', deep: '#2b1a04', hot: '#ffe45c' }, pink: { body: '#c42470', deep: '#300a1e', hot: '#ff9fd2' }, bone: { body: '#8f7c58', deep: '#1f190e', hot: '#fff0bd' }, ice: { body: '#3f8fb0', deep: '#0b2430', hot: '#d8fbff' },
};
/** Messages arrive in capitals from the systems that send them. Short names such as SWAT stay as they are. */
export const plain = (s: string) => (s === s.toUpperCase() && s.length > 4 ? (s.charAt(0) + s.slice(1).toLowerCase()).replace(/\bswat\b/gi, 'SWAT') : s);
