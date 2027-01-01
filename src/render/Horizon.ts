/** Directions round about, and how many houses may stand behind each other in one of them. */
const BINS = 360, DEEP = 10, STEP = (Math.PI * 2) / BINS;
export interface Block { x: number; z: number; w: number; d: number; top: number }

/**
 * What stands behind a house is not drawn. Before every picture the houses that are whole are looked at from the eye: each hides, in the
 * directions it fills, everything further away and lower than its roof seems from here. Kept a little too small on every side, so that
 * the distance between two eyes or a step until the next picture never uncovers a gap.
 */
export class Horizon {
  private dist = new Float32Array(BINS * DEEP); private rise = new Float32Array(BINS * DEEP); private n = new Uint8Array(BINS); private x = 0; private y = 0; private z = 0; private on = false;
  private dx = new Float32Array(BINS + 1); private dz = new Float32Array(BINS + 1); private near: [number, Block][] = [];
  constructor() { for (let i = 0; i <= BINS; i++) { this.dx[i] = Math.cos(i * STEP); this.dz[i] = Math.sin(i * STEP); } }
  clear() { this.on = false; }
  look(eye: { x: number; y: number; z: number }, blocks: Iterable<Block>, reach = 260) {
    const { dist, rise, n, near, dx, dz } = this, { x, y, z } = eye; this.x = x; this.y = y; this.z = z; this.on = true; n.fill(0); near.length = 0;
    for (const b of blocks) { const d = Math.hypot(Math.max(0, Math.abs(b.x - x) - b.w / 2), Math.max(0, Math.abs(b.z - z) - b.d / 2)); if (d < reach && d > 0.5 && (b.top - y) / d > -0.6 && Math.max(b.w, b.d) / d > 0.06) near.push([d, b]); } near.sort((a, b) => a[0] - b[0]);
    for (const [, b] of near) {
      const x0 = b.x - b.w / 2 + 0.4 - x, x1 = b.x + b.w / 2 - 0.4 - x, z0 = b.z - b.d / 2 + 0.4 - z, z1 = b.z + b.d / 2 - 0.4 - z; if (x1 <= x0 || z1 <= z0) continue; const [from, to] = span(x0, z0, x1, z1); // the directions it touches
      let a = NaN, c = NaN; for (let i = Math.floor(from / STEP), e = Math.ceil(to / STEP); i <= e; i++) {
        const k = ((i % BINS) + BINS) % BINS, X = dx[k], Z = dz[k], tx0 = x0 / X, tx1 = x1 / X, tz0 = z0 / Z, tz1 = z1 / Z, t0 = Math.max(Math.min(tx0, tx1), Math.min(tz0, tz1)), t1 = Math.min(Math.max(tx0, tx1), Math.max(tz0, tz1)), hit = t0 > 0 && t0 < t1, A = a, C = c; a = hit ? t0 : NaN; c = hit ? t1 : NaN;
        if (!hit || !(A > 0)) continue; const j = (k + BINS - 1) % BINS, h = b.top - y, up = h > 0 ? h / Math.max(A, t0) : h / Math.min(C, t1), far = Math.max(C, t1), m = n[j], o = j * DEEP; // both edges of this direction meet the house
        if (m === DEEP || (m && rise[o + m - 1] >= up && dist[o + m - 1] <= far)) continue; dist[o + m] = m ? Math.max(far, dist[o + m - 1]) : far; rise[o + m] = m ? Math.max(up, rise[o + m - 1]) : up; n[j] = m + 1;
      }
    }
  }
  /** May anything of this box be seen? */
  box(x0: number, z0: number, x1: number, z1: number, top: number) {
    if (!this.on) return true; x0 -= this.x; x1 -= this.x; z0 -= this.z; z1 -= this.z; const d = Math.hypot(Math.max(0, x0, -x1), Math.max(0, z0, -z1)); if (d < 8) return true;
    const h = top + 0.3 - this.y, far = Math.hypot(Math.max(-x0, x1), Math.max(-z0, z1)), up = h > 0 ? h / d : h / far, [from, to] = span(x0, z0, x1, z1), { n, dist, rise } = this;
    for (let i = Math.floor(from / STEP), e = Math.floor(to / STEP); i <= e; i++) { const k = ((i % BINS) + BINS) % BINS, o = k * DEEP; let best = -9; for (let m = 0; m < n[k] && dist[o + m] < d; m++) best = rise[o + m]; if (up >= best) return true; }
    return false;
  }
}
const at = [0, 0];
/** The directions from the origin that a rectangle beside it fills: from and to, of which the second may go past a full turn. */
function span(x0: number, z0: number, x1: number, z1: number) {
  const m = Math.atan2((z0 + z1) / 2, (x0 + x1) / 2); let a = 0, b = 0; for (let i = 0; i < 4; i++) { let d = Math.atan2(i & 1 ? z0 : z1, i & 2 ? x0 : x1) - m; if (d > Math.PI) d -= Math.PI * 2; else if (d < -Math.PI) d += Math.PI * 2; if (d < a) a = d; if (d > b) b = d; } at[0] = m + a; at[1] = m + b; return at;
}
/** One for the eyes, and one for the picture that glass reflects, which is taken a side at a time from a place of its own. */
export const horizon = new Horizon(), around = new Horizon();
/** The name of the camera that looks round about for what glass reflects. */
export const ROUND = 'round';
