import { hash2 } from './math';

/** Any seeded random source. */
export interface Rng { next(): number; range(a: number, b: number): number }

/** How a material comes apart. */
export interface Break {
  /** Speed at which the break runs outwards from a blow, in metres a second. Far below the speed of sound in the stuff, so that the eye can follow it. */
  front: number;
  /** Length of a piece across the panel against its height: wood splits along its boards. */
  grain: number;
  /** Number of pieces against concrete's. */
  detail: number;
  /** Seconds the last pieces at the rim of a hole hold on, at most. */
  cling: number;
}
export const BREAKS: Record<string, Break> = {
  glass: { front: 90, grain: 1, detail: 1.1, cling: 0.12 }, concrete: { front: 34, grain: 1, detail: 0.95, cling: 0.7 }, brick: { front: 28, grain: 1.35, detail: 1.15, cling: 0.55 },
  wood: { front: 22, grain: 3, detail: 0.95, cling: 0.45 }, metal: { front: 18, grain: 1, detail: 0.5, cling: 0.3 }, asphalt: { front: 34, grain: 1, detail: 1, cling: 0.3 },
};
/** One irregular piece of a panel, in panel space (x along u, y along v). */
export interface Shard {
  pts: number[];            // x0, y0, x1, y1, ... counter-clockwise
  cx: number; cy: number; area: number;
  anchored: boolean;        // touches the panel border, so neighbouring structure holds it
  nb: number[];             // adjacent shards
  alive: boolean; start: number; count: number;
  gone?: boolean;           // it has left its place for everyone to see
}
interface P { x: number; y: number; cut: boolean } // cut: the edge leaving this vertex is a fracture line

function clip(poly: P[], nx: number, ny: number, c: number): P[] {
  const out: P[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const da = a.x * nx + a.y * ny - c, db = b.x * nx + b.y * ny - c;
    if (da <= 0) out.push(a);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
      const t = da / (da - db), x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
      out.push(da < 0 ? { x, y, cut: true } : { x, y, cut: a.cut });
    }
  }
  return out;
}

export const polyArea = (p: number[]) => {
  let a = 0;
  for (let i = 0; i < p.length; i += 2) { const j = (i + 2) % p.length; a += p[i] * p[j + 1] - p[j] * p[i + 1]; }
  return a / 2;
};
export function inside(p: number[], x: number, y: number) {
  let c = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2)
    if (p[i + 1] > y !== p[j + 1] > y && x < ((p[j] - p[i]) * (y - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) c = !c;
  return c;
}

/** Solid rectangles left over after cutting the window openings out of a w x h panel. */
export function solidStrips(w: number, h: number, wins: readonly (readonly number[])[]): [number, number, number, number][] {
  if (!wins.length) return [[0, 0, w, h]];
  const out: [number, number, number, number][] = [];
  const s = [...wins].sort((a, b) => a[0] - b[0]);
  const v0 = Math.min(...s.map((r) => r[1])) * h, v1 = Math.max(...s.map((r) => r[3])) * h;
  if (v0 > 0.02) out.push([0, 0, w, v0]);
  if (v1 < h - 0.02) out.push([0, v1, w, h]);
  let x = 0;
  for (const r of s) { if (r[0] * w - x > 0.02) out.push([x, v0, r[0] * w, v1]); x = r[2] * w; }
  if (w - x > 0.02) out.push([x, v0, w, v1]);
  return out;
}

/**
 * Voronoi fracture with sites crowded around the impact, so pieces are small at the breach and large further out.
 * Straight fracture lines get a matching kink on both sides, which keeps pieces irregular but gap-free.
 */
export function fracture(w: number, h: number, wins: readonly (readonly number[])[], ix: number, iy: number, r: number, rng: Rng, detail = 1, grain = 1): Shard[] {
  if (grain !== 1) { // broken as a squeezed panel, then drawn out again along the grain
    const k = 1 / Math.sqrt(grain), list = fracture(w * k, h / k, wins, ix * k, iy / k, r, rng, detail); for (const s of list) { s.cx /= k; s.cy *= k; for (let i = 0; i < s.pts.length; i += 2) { s.pts[i] /= k; s.pts[i + 1] *= k; } } return list;
  }
  const sites: [number, number][] = [];
  const near = Math.round(6 * detail), far = Math.round(Math.min(14, 4 + (w * h) / 3.2) * detail);
  for (let i = 0; i < near; i++) { const a = (i / near) * 6.283 + rng.range(-0.5, 0.5), d = r * rng.range(0.15, 0.95); sites.push([ix + Math.cos(a) * d, iy + Math.sin(a) * d]); }
  const gx = Math.max(1, Math.round(Math.sqrt((far * w) / h))), gy = Math.max(1, Math.round(far / gx));
  for (let i = 0; i < gx; i++) for (let j = 0; j < gy; j++) sites.push([((i + rng.range(0.08, 0.92)) / gx) * w, ((j + rng.range(0.08, 0.92)) / gy) * h]);

  const shards: Shard[] = [], eps = 0.015;
  for (const [x0, y0, x1, y1] of solidStrips(w, h, wins)) for (let i = 0; i < sites.length; i++) {
    const [sx, sy] = sites[i];
    let p: P[] = [{ x: x0, y: y0, cut: false }, { x: x1, y: y0, cut: false }, { x: x1, y: y1, cut: false }, { x: x0, y: y1, cut: false }];
    for (let j = 0; j < sites.length && p.length > 2; j++) {
      if (j === i) continue;
      const nx = sites[j][0] - sx, ny = sites[j][1] - sy;
      if (nx * nx + ny * ny < 1e-6) { if (j < i) p = []; continue; }
      p = clip(p, nx, ny, (sites[j][0] ** 2 + sites[j][1] ** 2 - sx * sx - sy * sy) / 2);
    }
    if (p.length < 3) continue;
    const pts: number[] = [];
    for (let k = 0; k < p.length; k++) {
      const a = p[k], b = p[(k + 1) % p.length], len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 0.02) continue;
      pts.push(a.x, a.y);
      if (a.cut && len > 0.65) {
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        const k2 = (hash2(Math.round(mx * 50), Math.round(my * 50)) - 0.5) * 0.3, flip = a.x < b.x || (a.x === b.x && a.y < b.y) ? 1 : -1;
        pts.push(mx - (b.y - a.y) * k2 * flip, my + (b.x - a.x) * k2 * flip);
      }
    }
    const area = polyArea(pts);
    if (pts.length < 6 || area < 0.012) continue;
    let cx = 0, cy = 0, edge = false;
    for (let k = 0; k < pts.length; k += 2) {
      cx += pts[k]; cy += pts[k + 1];
      if (pts[k] < eps || pts[k + 1] < eps || pts[k] > w - eps || pts[k + 1] > h - eps) edge = true;
    }
    shards.push({ pts, cx: (cx / pts.length) * 2, cy: (cy / pts.length) * 2, area, anchored: edge, nb: [], alive: true, start: 0, count: 0 });
  }
  // Pieces whose boxes are apart cannot touch, and that settles nearly every pair
  const n = shards.length, box = new Float64Array(n * 4); for (let i = 0; i < n; i++) bounds(shards[i].pts, box, i * 4);
  for (let i = 0; i < n; i++) for (let j = i + 1, a = i * 4; j < n; j++) {
    const b = j * 4; if (box[a] - box[b + 2] > JOIN || box[b] - box[a + 2] > JOIN || box[a + 1] - box[b + 3] > JOIN || box[b + 1] - box[a + 3] > JOIN) continue;
    if (touching(shards[i].pts, shards[j].pts)) { shards[i].nb.push(j); shards[j].nb.push(i); }
  }
  return shards;
}

/** Bites uneven chunks out of the outer edge, so a torn-off wall never looks like a clean rectangle. */
export function ragged(s: Shard, w: number, h: number, bite: number, rng: Rng) {
  const p: number[] = [], n = s.pts.length, on = (x: number, y: number) => x < 0.02 || y < 0.02 || x > w - 0.02 || y > h - 0.02;
  for (let i = 0; i < n; i += 2) {
    const x = s.pts[i], y = s.pts[i + 1], j = (i + 2) % n, X = s.pts[j], Y = s.pts[j + 1], pull = (a: number, b: number, k: number) => { const l = Math.hypot(s.cx - a, s.cy - b) || 1, d = Math.min(l * 0.45, bite * k); p.push(a + ((s.cx - a) / l) * d, b + ((s.cy - b) / l) * d); };
    if (!on(x, y)) { p.push(x, y); continue; }
    pull(x, y, rng.next());
    const len = Math.hypot(X - x, Y - y); if (on(X, Y) && len > bite * 1.4) { const m = rng.range(0.3, 0.7); pull(x + (X - x) * m, y + (Y - y) * m, rng.next() * 1.3); }
  }
  s.pts = p; s.area = Math.abs(polyArea(p));
}

const JOIN = 0.02;
/** Writes the box around a polygon: left, bottom, right, top. */
function bounds(p: number[], out: Float64Array, o: number) {
  let x = Infinity, y = Infinity, X = -Infinity, Y = -Infinity;
  for (let i = 0; i < p.length; i += 2) { const a = p[i], b = p[i + 1]; if (a < x) x = a; if (a > X) X = a; if (b < y) y = b; if (b > Y) Y = b; }
  out[o] = x; out[o + 1] = y; out[o + 2] = X; out[o + 3] = Y;
}
/** How many corners of p lie on the outline of q; stops at two. */
function corners(p: number[], q: number[], hits: number) {
  for (let i = 0; i < p.length; i += 2) {
    const px = p[i], py = p[i + 1];
    for (let j = 0, k = q.length - 2; j < q.length; k = j, j += 2) {
      const ax = q[k], ay = q[k + 1], dx = q[j] - ax, dy = q[j + 1] - ay, t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1))), ex = px - ax - dx * t, ey = py - ay - dy * t;
      if (ex * ex + ey * ey < JOIN * JOIN) { if (++hits > 1) return hits; break; }
    }
  }
  return hits;
}
/** Two polygons share an edge when two corners of one or the other lie on both outlines. */
const touching = (a: number[], b: number[]) => { const n = corners(a, b, 0); return n > 1 || corners(b, a, n) > 1; };

/** Shards that lost every path to the panel border: nothing holds them up any more. */
export function floating(shards: Shard[]): number[] {
  const ok = new Uint8Array(shards.length), stack: number[] = [];
  shards.forEach((s, i) => { if (s.alive && s.anchored) { ok[i] = 1; stack.push(i); } });
  while (stack.length) for (const j of shards[stack.pop()!].nb) if (shards[j].alive && !ok[j]) { ok[j] = 1; stack.push(j); }
  return shards.map((s, i) => (s.alive && !ok[i] ? i : -1)).filter((i) => i >= 0);
}

/** Vertices needed by writePrism for a polygon with n corners. */
export const prismVerts = (n: number) => ((n - 2) * 2 + n * 2) * 3;

/** Cuts a polygon in halves by random lines near its middle until there are about 2^(cuts-1) pieces. */
export function breakPoly(s: Shard, rng: Rng, cuts: number): Shard[] {
  let list = [s.pts];
  for (let c = 0; c < cuts - 1 || list.length < 2 && c < 3; c++) list = list.flatMap((p) => {
    let cx = 0, cy = 0, far = 0, ax = 1, ay = 0; for (let i = 0; i < p.length; i += 2) { cx += p[i]; cy += p[i + 1]; } cx /= p.length / 2; cy /= p.length / 2;
    for (let i = 0; i < p.length; i += 2) { const d = Math.hypot(p[i] - cx, p[i + 1] - cy); if (d > far) { far = d; ax = (p[i] - cx) / d; ay = (p[i + 1] - cy) / d; } } // across the long way
    const a = rng.range(-0.6, 0.6), nx = ax * Math.cos(a) - ay * Math.sin(a), ny = ax * Math.sin(a) + ay * Math.cos(a), k = cx * nx + cy * ny + rng.range(-0.2, 0.2) * far;
    return [1, -1].map((sg) => { const o: number[] = []; for (let i = 0; i < p.length; i += 2) { const j = (i + 2) % p.length, da = (p[i] * nx + p[i + 1] * ny - k) * sg, db = (p[j] * nx + p[j + 1] * ny - k) * sg; if (da <= 0) o.push(p[i], p[i + 1]); if (da * db < 0) { const t = da / (da - db); o.push(p[i] + (p[j] - p[i]) * t, p[i + 1] + (p[j + 1] - p[i + 1]) * t); } } return o; }).filter((o) => o.length >= 6);
  });
  return list.map((pts) => { let cx = 0, cy = 0, area = 0; for (let i = 0; i < pts.length; i += 2) { const j = (i + 2) % pts.length; cx += pts[i]; cy += pts[i + 1]; area += pts[i] * pts[j + 1] - pts[j] * pts[i + 1]; } return { pts, cx: (cx / pts.length) * 2, cy: (cy / pts.length) * 2, area: Math.abs(area / 2), anchored: false, nb: [], alive: true, start: 0, count: 0 }; }).filter((q) => q.area > 0.02);
}
