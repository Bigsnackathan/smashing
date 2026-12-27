/** Small vector helpers on plain numbers, so the engine works with any renderer's vector class. */
export interface Vec { x: number; y: number; z: number }
export interface Quat extends Vec { w: number }
export const v3 = (x = 0, y = 0, z = 0): Vec => ({ x, y, z });
export const set = (o: Vec, x: number, y: number, z: number) => { o.x = x; o.y = y; o.z = z; return o; };
export const copy = (o: Vec, a: Vec) => set(o, a.x, a.y, a.z);
export const add = (o: Vec, a: Vec, k = 1) => { o.x += a.x * k; o.y += a.y * k; o.z += a.z * k; return o; };
export const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y + a.z * b.z;
export const len = (a: Vec) => Math.hypot(a.x, a.y, a.z);
export const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export const cross = (o: Vec, a: Vec, b: Vec) => set(o, a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
export const norm = (a: Vec) => { const l = len(a) || 1; a.x /= l; a.y /= l; a.z /= l; return a; };
export const rot = (o: Vec, q: Quat, a: Vec) => {
  const tx = 2 * (q.y * a.z - q.z * a.y), ty = 2 * (q.z * a.x - q.x * a.z), tz = 2 * (q.x * a.y - q.y * a.x);
  return set(o, a.x + q.w * tx + q.y * tz - q.z * ty, a.y + q.w * ty + q.z * tx - q.x * tz, a.z + q.w * tz + q.x * ty - q.y * tx);
};
export const unrot = (o: Vec, q: Quat, a: Vec) => { inv.x = -q.x; inv.y = -q.y; inv.z = -q.z; inv.w = q.w; return rot(o, inv, a); };
const inv: Quat = { x: 0, y: 0, z: 0, w: 1 };
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const ramp = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export class Random {
  constructor(private s: number) {}
  next() {
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number) { return a + (b - a) * this.next(); }
}
export const hash2 = (x: number, y: number) => { const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return h - Math.floor(h); };
