/**
 * The shape of the whole world as pure functions: where cities, roads and wild places are, how high the ground is and what grows on it.
 * No engine imports, so the background worker and the unit tests can use it too.
 */
import { clamp, hash2, smooth } from '../core/util';

export const PITCH = 60;        // block spacing, the same lattice for every city
export const ROAD = 14;         // carriageway width
export const HALF = 360;
/** Every city stands on one endless road lattice; this gives the position of any line of it. */
export const roadAt = (i: number) => -HALF + i * PITCH;
export const lineAt = (x: number) => (x + HALF) / PITCH;
/** Half size of the first city's flat plate. */
export const PLATE = 390;
export const SEA = -4.5;
/** Terrain lattice: tiles of 120 m with 6 m cells, lined up with the roads. */
export const TILE = 120, CELLS = 20, CELL = TILE / CELLS;
/** Land ends within LAND of the middle. Past that is open sea, and at WRAP you come round to the other side. */
export const LAND = 3700, WRAP = 5200;
/** Hill streets run west from these city roads. */
export const HILL_STREETS = [-120, 0, 120];
export const BASE = { x: 800, z: 60, hx: 135, hz: 130, y: 2 };
export const HEAD_Y = 24;
/** Islands in the bay, a leap apart: x, z, radius, height. */
export const ISLES = [[-440, -650, 128, 15], [330, -640, 108, 20], [735, -720, 140, 12], [-650, -830, 74, 34], [1010, -930, 104, 26]] as const;

export type CityKind = 'bay' | 'metro' | 'suburb' | 'desert' | 'industry' | 'alpine' | 'village';
/** A city covers the lattice lines i0..i1 by j0..j1. hw is the row its elevated highway follows. */
export interface City { id: number; name: string; kind: CityKind; i0: number; j0: number; i1: number; j1: number; hw?: number; sub: string }
const C = (name: string, kind: CityKind, i0: number, j0: number, ni: number, nj: number, sub: string, hw?: number): City => ({ id: 0, name, kind, i0, j0, i1: i0 + ni, j1: j0 + nj, sub, hw });
export const CITIES: City[] = [
  C('Bay City', 'bay', 0, 0, 12, 12, 'Where it began', 9),
  C('Port Meridian', 'metro', -12, 24, 32, 20, 'The big one, across the strait', 38),
  C('Westfield', 'suburb', -40, -4, 20, 18, 'Lawns, fences, quiet streets'),
  C('Red Mesa', 'desert', 44, 4, 14, 14, 'Neon in the desert', 12),
  C('Ironworks', 'industry', 30, 26, 12, 12, 'Steel, containers, fuel'),
  C('Pinecrest', 'alpine', -8, -44, 10, 8, 'A town under the peaks'),
  C('Fairview', 'village', -34, 31, 4, 4, 'Farm country'),
  C('Harlow', 'village', 50, -20, 4, 4, 'Last fuel before the hills'),
  C('Eastport', 'village', 50, 48, 4, 4, 'A fishing town'),
  C('Lakeside', 'village', -38, -30, 4, 4, 'Edge of the big woods'),
];
CITIES.forEach((c, i) => (c.id = i));
export const cityRect = (c: City, m = 0) => ({ x0: roadAt(c.i0) - m, z0: roadAt(c.j0) - m, x1: roadAt(c.i1) + m, z1: roadAt(c.j1) + m });
const RECTS = CITIES.map((c) => cityRect(c, 30));
/** The city whose block (i, j) this is. */
export const cityAt = (i: number, j: number) => CITIES.find((c) => i >= c.i0 && i < c.i1 && j >= c.j0 && j < c.j1) ?? null;
/** The city whose streets cross at (i, j). */
export const nodeCity = (i: number, j: number) => CITIES.find((c) => i >= c.i0 && i <= c.i1 && j >= c.j0 && j <= c.j1) ?? null;
/** The city whose flat plate covers a point. */
export function plateAt(x: number, z: number): City | null { for (let k = 0; k < RECTS.length; k++) { const r = RECTS[k]; if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) return CITIES[k]; } return null; }

/** Country roads: corners x, z and the height of the road there. */
export const ROADS: [number, number, number][][] = [
  [[0, 372, 0], [0, 440, 1.5], [0, 1010, 1.5], [0, 1066, 0]],                                                          // causeway to Port Meridian
  [[540, 0, 1.3], [540, 240, 3], [1140, 240, 5], [1800, 240, 4], [2266, 240, 0]],                                      // canyon road to Red Mesa
  [[2700, -134, 0], [2700, -700, 12], [2700, -1306, 0]],                                                               // up to Harlow
  [[1800, 240, 4], [1800, 800, 6], [1800, 1186, 0]],                                                                   // down to Ironworks
  [[854, 1680, 0], [1140, 1680, 3], [1426, 1680, 0]],
  [[-1094, 1620, 0], [-1600, 1620, 10], [-2146, 1620, 0]],
  [[1800, 1934, 0], [1800, 2640, 4], [2626, 2640, 0]],
  [[-700, 120, 42], [-800, 120, 41], [-1240, 120, 10], [-1546, 120, 0]],                                               // off the hill to Westfield
  [[-2520, -614, 0], [-2520, -1200, 16], [-2520, -1906, 0]],
  [[-2520, -2174, 0], [-2520, -2760, 34], [-1700, -2760, 46], [-854, -2760, 0]],                                       // mountain road
  [[0, -1026, 24], [-300, -1026, 25], [-300, -1500, 62], [-300, -2050, 60], [-300, -2506, 0]],                         // headland to Pinecrest
  [[2626, -1440, 0], [2200, -1440, 8], [1780, -1440, 6]],                                                              // Fort Halden
  [[-2280, 494, 0], [-2280, 620, 1.5], [-2280, 960, 1.5], [-2280, 1486, 0]],                                           // western causeway
];
interface Seg { x0: number; z0: number; y0: number; x1: number; z1: number; y1: number; road: number }
const SEGS: Seg[] = []; const segCells = new Map<string, Seg[]>(), SC = 240;
ROADS.forEach((r, road) => { for (let k = 0; k < r.length - 1; k++) { const [x0, z0, y0] = r[k], [x1, z1, y1] = r[k + 1], s = { x0, z0, y0, x1, z1, y1, road }; SEGS.push(s); for (let a = Math.floor((Math.min(x0, x1) - 90) / SC); a <= Math.floor((Math.max(x0, x1) + 90) / SC); a++) for (let b = Math.floor((Math.min(z0, z1) - 90) / SC); b <= Math.floor((Math.max(z0, z1) + 90) / SC); b++) { const q = `${a},${b}`; if (!segCells.has(q)) segCells.set(q, []); segCells.get(q)!.push(s); } } });
/** Distance to the nearest country road and its height there, or null when none is within 90 m. */
export function roadNear(x: number, z: number): { d: number; y: number } | null {
  const l = segCells.get(`${Math.floor(x / SC)},${Math.floor(z / SC)}`); if (!l) return null; let d = 90, y = 0, hit = false;
  for (const s of l) { const dx = s.x1 - s.x0, dz = s.z1 - s.z0, t = clamp(((x - s.x0) * dx + (z - s.z0) * dz) / (dx * dx + dz * dz), 0, 1), e = Math.hypot(x - s.x0 - dx * t, z - s.z0 - dz * t); if (e < d) { d = e; y = s.y0 + (s.y1 - s.y0) * t * t * (3 - 2 * t); hit = true; } }
  return hit ? { d, y } : null;
}

export type SiteKind = 'airbase' | 'radar' | 'farm' | 'refinery' | 'observatory' | 'lighthouse' | 'lumber' | 'station' | 'depot' | 'castle';
export interface Site { id: number; name: string; kind: SiteKind; x: number; z: number; hx: number; hz: number; y: number; sub?: string }
const S = (kind: SiteKind, x: number, z: number, hx: number, hz: number, name = '', sub = '') => ({ id: 0, kind, x, z, hx, hz, y: NaN, name, sub });
export const SITES: Site[] = [
  S('airbase', 1560, -1440, 215, 150, 'Fort Halden', 'Air base'), S('radar', 1120, -2680, 46, 46, 'Listening Post', 'Radar on the ridge'), S('observatory', -1500, -3080, 40, 40, 'Skywatch', 'Observatory'),
  S('refinery', 2520, 1560, 120, 100, 'Blackwater Refinery', 'Highly flammable'), S('lighthouse', -3260, 2860, 22, 22, 'Cape Light', 'The edge of the map'), S('lighthouse', 3300, -2700, 22, 22, 'North Light'),
  S('lumber', -1500, -1500, 60, 46, 'Sawmill Creek', 'Logging camp'), S('depot', -1900, 2640, 90, 60, 'Depot 9', 'Army storage'), S('castle', 1300, 2960, 46, 46, 'Harrow Keep', 'A ruin on the hill'),
  S('station', 2040, 268, 24, 14, 'Canyon Fuel'), S('station', -1300, 1648, 24, 14, 'Crossroads Fuel'), S('station', 1828, 2300, 14, 24, 'Coast Fuel'), S('station', -2492, -1500, 14, 24, 'Pine Fuel'),
  ...([[-1420, 1500], [-1700, 1780], [-1900, 1460], [-2700, 1500], [-2760, 1840], [-2300, 2040], [-1500, 2140], [-3040, 200], [-3100, -300], [-1960, 1060], [-1360, -300], [-1300, 330], [-3000, 900], [2300, 2400], [2280, 2860], [1560, 2500], [900, 2720], [100, 2740], [-600, 2700], [-1200, 2900], [3000, 2100]] as const).map(([x, z]) => S('farm', x, z, 44, 36)),
];
SITES.forEach((s, i) => (s.id = i));

const h2 = (x: number, y: number) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
export const noise = (x: number, y: number) => { const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, u = a * a * (3 - 2 * a), v = b * b * (3 - 2 * b); return (h2(i, j) * (1 - u) + h2(i + 1, j) * u) * (1 - v) + (h2(i, j + 1) * (1 - u) + h2(i + 1, j + 1) * u) * v; };
export const fbm = (x: number, y: number) => noise(x, y) * 0.55 + noise(x * 2.1 + 9, y * 2.1) * 0.3 + noise(x * 4.3, y * 4.3 + 5) * 0.15;
const MESAS = [[560, -300, 62, 46], [815, -325, 92, 72], [1030, -270, 74, 58], [1120, 70, 78, 84], [1040, 320, 88, 62], [770, 335, 76, 48], [545, 295, 48, 36], [648, -215, 17, 52], [935, -205, 15, 60], [668, 250, 14, 40]];

/** Height of the untouched world. West: stepped hill streets. East: red rock desert. North: the wooded headland across the bay. */
function bayHeight(x: number, z: number): number {
  if (Math.abs(x) <= PLATE && Math.abs(z) <= PLATE) return 0;
  for (const [ix, iz, r, H] of ISLES) { const e = Math.hypot(x - ix, z - iz); if (e < r * 1.3) { const d = e + (fbm(x / 34 + ix, z / 34) - 0.5) * r * 0.5; return -9 + (H + 9 + (fbm(x / 30, z / 30) - 0.4) * 14 * smooth(26, 60, e)) * smooth(r, r * 0.66, d); } }
  if (z < -930) {
    const shore = smooth(-962, -996, z + (fbm(x / 40, 3) - 0.5) * 22 * smooth(12, 60, Math.abs(x))), side = smooth(470, 405, Math.abs(x));
    const flat = Math.min(smooth(14, 60, Math.hypot(x, (z + 1010) * 0.55)), smooth(30, 62, Math.hypot(x - 70, z + 1200)), smooth(5, 18, Math.abs(x - trailX(z))));
    let h = HEAD_Y + (fbm(x / 95, z / 95) * 44 - 12) * flat; h = Math.max(h, 78 * smooth(-1370, -1402, z));
    return -9 + (h + 9) * shore * side * smooth(-1429, -1416, z);
  }
  if (x < -PLATE + 1 && Math.abs(z) < 380) {
    const d = -PLATE - x, k = Math.floor(d / 78), f = d - k * 78; // flat crossing, then a steep block
    const up = (Math.min(k, 3) + (k < 3 ? clamp((f - 19.5) / 58.5, 0, 1) : 0)) * 14;
    const side = smooth(330, 225, Math.abs(z)), end = smooth(368, 338, d);
    return -9 + (up + 9) * side * end;
  }
  if (x > PLATE - 1) {
    const e = smooth(PLATE, 450, x), road = smooth(9, 26, Math.abs(z)) , bx = Math.max(0, Math.abs(x - BASE.x) - BASE.hx), bz = Math.max(0, Math.abs(z - BASE.z) - BASE.hz), base = smooth(0, 34, Math.hypot(bx, bz));
    let h = 2 * smooth(400, 640, x) + e * road * base * (fbm(x / 58, z / 58) * 9 - 2.6);
    for (const [mx, mz, r, H] of MESAS) { const d = Math.hypot(x - mx, z - mz) + (fbm(x / 21 + mx, z / 21) - 0.5) * r * 0.55; if (d < r * 1.5) h = Math.max(h, h + (H * smooth(r, r * 0.76, d) + H * 0.2 * smooth(r * 1.5, r * 0.9, d)) * (0.9 + 0.16 * fbm(x / 13, z / 13)) * base * Math.max(road, 0)); }
    const wall = Math.max(smooth(1100, 1140, x), smooth(338, 364, z), smooth(-372, -400, z)); if (wall > 0) h = Math.max(h, 66 * wall * (0.7 + 0.5 * fbm(x / 40, z / 40)));
    return -9 + (h * e + 9) * smooth(-429, -412, z) * smooth(PLATE, 376, z) * smooth(1169, 1154, x);
  }
  return -9;
}
/** Forest track from the bridge to the cabin. */
export const trailX = (z: number) => 70 * smooth(-1030, -1185, z) + Math.sin((z + 1010) * 0.03) * 14 * smooth(-1010, -1060, z) * smooth(-1190, -1150, z);


// ---- The land around the bay -----------------------------------------------------------------
const OLD = { x0: -727, x1: 1141, z0: -1404, z1: 388 };
/** Above zero on land, below in the sea; roughly metres from the shore. */
export function coast(x: number, z: number) {
  const n = (fbm(x / 420 + 7, z / 420) - 0.5) * 420, r = Math.pow(Math.abs(x) ** 6 + Math.abs(z) ** 6, 1 / 6), edge = LAND - 210 - r + n;
  const half = 200 + 125 * smooth(-1500, -1000, x) * smooth(1500, 1200, x) - 420 * smooth(1250, 1700, x), strait = Math.abs(z - 690) - half + n * 0.16;
  return Math.min(edge, strait);
}
export const desertAt = (x: number, z: number) => smooth(1000, 1350, x + (fbm(x / 300, z / 300) - 0.5) * 300) * smooth(-1950, -1650, z) * smooth(1080, 820, z);
export const alpineAt = (x: number, z: number) => smooth(-1650, -2500, z + (fbm(x / 500 + 3, z / 500) - 0.5) * 500);
const ridge = (x: number, z: number) => { let a = 0, w = 0.55, f = 1; for (let i = 0; i < 4; i++) { const n = 1 - Math.abs(noise(x * f + i * 17.3, z * f - i * 9.1) * 2 - 1); a += n * n * w; w *= 0.48; f *= 2.07; } return a; };
function wild(x: number, z: number): number {
  const c = coast(x, z); if (c < -60) return -9;
  const D = desertAt(x, z), A = alpineAt(x, z); let h = 3.5;
  if (A < 1 && D < 1) h += (fbm(x / 340, z / 340) * 46 - 13 + fbm(x / 90, z / 90) * 7) * (1 - D) * (1 - A * 0.5) * smooth(40, 500, c);
  if (A > 0) h += A * smooth(-40, 700, c) * (ridge(x / 980, z / 980) ** 1.5 * 470 + fbm(x / 120, z / 120) * 26 * A);
  if (D > 0) { h += D * (fbm(x / 70, z / 70) * 8 - 2.5);
    const g = 430, a = Math.floor(x / g), b = Math.floor(z / g); for (let i = a - 1; i <= a + 1; i++) for (let j = b - 1; j <= b + 1; j++) { const k = h2(i + 0.3, j + 0.7); if (k < 0.42) continue; const mx = (i + 0.2 + 0.6 * h2(i, j)) * g, mz = (j + 0.2 + 0.6 * h2(j, i + 5)) * g, r = 34 + 90 * h2(i + 9, j), H = 34 + 74 * h2(i, j + 9), d = Math.hypot(x - mx, z - mz) + (fbm(x / 21 + mx, z / 21) - 0.5) * r * 0.55; if (d < r * 1.5) h = Math.max(h, D * (H * smooth(r, r * 0.76, d) + H * 0.2 * smooth(r * 1.5, r * 0.9, d)) * (0.9 + 0.16 * fbm(x / 13, z / 13))); } }
  return -9 + (Math.max(h, 1.5) + 9) * smooth(-55, 45, c);
}
function land(x: number, z: number): number {
  const qx = clamp(x, OLD.x0, OLD.x1), qz = clamp(z, OLD.z0, OLD.z1), d = Math.hypot(x - qx, z - qz); if (d === 0) return bayHeight(x, z);
  const w = x > OLD.x1 && z > -420 ? 130 : 300; if (d >= w) return wild(x, z); const t = smooth(0, w, d); return bayHeight(qx, qz) * (1 - t) + wild(x, z) * t;
}
for (const s of SITES) s.y = Math.max(3, Math.round(land(s.x, s.z) * 0.9 * 10) / 10);
const siteCells = new Map<string, Site[]>(); for (const s of SITES) for (let a = Math.floor((s.x - s.hx - 90) / SC); a <= Math.floor((s.x + s.hx + 90) / SC); a++) for (let b = Math.floor((s.z - s.hz - 90) / SC); b <= Math.floor((s.z + s.hz + 90) / SC); b++) { const q = `${a},${b}`; if (!siteCells.has(q)) siteCells.set(q, []); siteCells.get(q)!.push(s); }
export const siteAt = (x: number, z: number, m = 0) => siteCells.get(`${Math.floor(x / SC)},${Math.floor(z / SC)}`)?.find((s) => Math.abs(x - s.x) < s.hx + m && Math.abs(z - s.z) < s.hz + m) ?? null;

/** Exact height of the untouched world at any point. */
export function rawHeight(x: number, z: number): number {
  let near = 1e9, k = -1; for (let i = 0; i < RECTS.length; i++) { const r = RECTS[i], d = Math.hypot(Math.max(0, r.x0 - x, x - r.x1), Math.max(0, r.z0 - z, z - r.z1)); if (d < near) { near = d; k = i; } }
  if (near === 0) return 0;
  let h = land(x, z); const fall = CITIES[k].kind === 'alpine' ? 420 : CITIES[k].kind === 'bay' ? 0 : 200;
  if (near < fall) { const t = smooth(0, fall, near); h = h * t; }
  const s = siteCells.get(`${Math.floor(x / SC)},${Math.floor(z / SC)}`); if (s) for (const q of s) { const d = Math.hypot(Math.max(0, Math.abs(x - q.x) - q.hx), Math.max(0, Math.abs(z - q.z) - q.hz)); if (d < 85) h = q.y + (h - q.y) * smooth(0, 85, d); }
  const r = roadNear(x, z); if (r) h = r.y + (h - r.y) * smooth(9, h < r.y - 6 ? 34 : 62, r.d);
  return h;
}

const tiles = new Map<number, Float32Array>(), W = CELLS + 1;
/** Heights at the corners of one 120 m tile. Made once and kept: the whole world is about 8 MB. */
export function tileHeights(a: number, b: number): Float32Array {
  const k = (a + 512) * 1024 + b + 512; let h = tiles.get(k); if (h) return h; h = new Float32Array(W * W);
  if (Math.abs(a * TILE + 60) > LAND + 400 || Math.abs(b * TILE + 60) > LAND + 400) h.fill(-9); else for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) h[j * W + i] = rawHeight(a * TILE + i * CELL, b * TILE + j * CELL);
  tiles.set(k, h); return h;
}
const growing = new Map<number, { h: Float32Array; j: number }>();
/** Works out a few rows of a tile ahead of time. True once the whole tile is there: at 110 m/s a whole one at once is a hitch. */
export function growTile(a: number, b: number, rows: number): boolean {
  if (hasTile(a, b)) return true; const k = (a + 512) * 1024 + b + 512; let g = growing.get(k); if (!g) growing.set(k, (g = { h: new Float32Array(W * W), j: 0 })); if (growing.size > 24) growing.delete(growing.keys().next().value!);
  const out = Math.abs(a * TILE + 60) > LAND + 400 || Math.abs(b * TILE + 60) > LAND + 400;
  for (; g.j < W && rows > 0; g.j++, rows--) for (let i = 0; i < W; i++) g.h[g.j * W + i] = out ? -9 : rawHeight(a * TILE + i * CELL, b * TILE + g.j * CELL);
  if (g.j < W) return false; tiles.set(k, g.h); growing.delete(k); return true;
}
export function putTile(a: number, b: number, h: Float32Array) { tiles.set((a + 512) * 1024 + b + 512, h); }
export const hasTile = (a: number, b: number) => tiles.has((a + 512) * 1024 + b + 512);
/** Height of the drawn surface, before any damage. */
export function surface(x: number, z: number): number {
  if (plateAt(x, z)) return 0;
  const a = Math.floor(x / TILE), b = Math.floor(z / TILE), H = tileHeights(a, b), fx = clamp((x - a * TILE) / CELL, 0, CELLS - 1e-4), fz = clamp((z - b * TILE) / CELL, 0, CELLS - 1e-4), i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, k = j * W + i;
  return u + v <= 1 ? H[k] + (H[k + 1] - H[k]) * u + (H[k + W] - H[k]) * v : H[k + W + 1] + (H[k + W] - H[k + W + 1]) * (1 - u) + (H[k + 1] - H[k + W + 1]) * (1 - v);
}
export function slope(x: number, z: number): [number, number, number] { const e = 3, a = rawHeight(x - e, z) - rawHeight(x + e, z), c = rawHeight(x, z - e) - rawHeight(x, z + e), l = Math.hypot(a, e * 2, c); return [a / l, (e * 2) / l, c / l]; }

export interface Soil { sand: number; rock: number; grass: number; soil: number; litter: number; snow: number; grey: number; tint: [number, number, number] }
/** How thick the woods are, 0 to 1. */
export function forest(x: number, z: number, h: number): number {
  if (h < 2.5 || plateAt(x, z)) return 0; const n = fbm(x / 260 + 21, z / 260 - 8), D = desertAt(x, z), A = alpineAt(x, z);
  return clamp(smooth(0.5 - 0.22 * A, 0.62 - 0.16 * A, n) * (1 - D) * smooth(330, 240, h) * smooth(0, 90, coast(x, z)), 0, 1);
}
/** Fields lie in the gentle country: 0 where there are none, otherwise a number that names the crop. */
export function field(x: number, z: number): number {
  if (alpineAt(x, z) > 0.05 || desertAt(x, z) > 0.05 || coast(x, z) < 80 || (x > OLD.x0 - 60 && x < OLD.x1 + 100 && z < OLD.z1 + 60 && z > OLD.z0 - 200)) return 0;
  const a = Math.floor(x / 132), b = Math.floor(z / 96), k = h2(a + 0.5, b * 1.7); if (k < 0.45) return 0; const u = x / 132 - a, v = z / 96 - b; return u < 0.05 || v < 0.06 ? 0 : k;
}
const CROPS: [number, number, number][] = [[1.25, 1.1, 0.55], [0.75, 1.05, 0.5], [1.05, 0.8, 0.55], [0.95, 1.2, 0.6], [1.35, 1.2, 0.75]];
export function soil(x: number, z: number, h: number, ny: number, wood = forest(x, z, h)): Soil {
  const old = x > OLD.x0 - 40 && x < OLD.x1 + 40 && z > OLD.z0 - 40 && z < OLD.z1, D = old && x > PLATE && z > -430 ? 1 : desertAt(x, z), v = 0.8 + 0.4 * fbm(x / 33, z / 33), steep = smooth(0.9, 0.72, ny);
  const s: Soil = { sand: 0, rock: 0, grass: 0, soil: 0, litter: 0, snow: 0, grey: 1 - D, tint: [v, v, v * 0.95] };
  if (old && z < -930 && Math.abs(x) < 480) { const p = (1 - steep) * smooth(0.52, 0.7, fbm(x / 26 + 40, z / 26)); s.grass = p; s.litter = 1 - p; s.tint = [0.82 * v, 0.9 * v, 0.74 * v]; return s; }
  const A = alpineAt(x, z), rock = Math.max(steep * D, smooth(0.86, 0.68, ny) * Math.max(A, h > 40 ? 0.6 : 0)), beach = smooth(1.2, -1.5, h) * (1 - rock), dry = Math.max(D, beach);
  s.rock = rock; s.sand = (1 - rock) * dry; const g = (1 - rock) * (1 - dry); s.snow = smooth(190, 260, h + (fbm(x / 60, z / 60) - 0.5) * 70) * smooth(0.6, 0.8, ny) * A;
  const f = D < 0.3 ? field(x, z) : 0; s.litter = g * wood * 0.9; s.soil = g * (1 - wood * 0.9) * Math.max(steep, f > 0.86 ? 0.8 : 0); s.grass = g - s.litter - s.soil;
  const t = s.tint;
  if (D > 0.5) { t[0] = 1.02 * v; t[1] = 0.96 * v; t[2] = 0.9 * v; } else if (f > 0 && wood < 0.2) { const c = CROPS[Math.floor(f * 97) % 5]; t[0] *= c[0]; t[1] *= c[1]; t[2] *= c[2]; } else if (wood > 0.1) { t[0] *= 1 - wood * 0.25; t[1] *= 1 - wood * 0.12; t[2] *= 1 - wood * 0.3; }
  return s;
}
export interface Place { name: string; sub: string; x: number; z: number; r: number }
/** Everything worth travelling to. */
export const PLACES: Place[] = [
  ...CITIES.map((c) => ({ name: c.name, sub: c.sub, x: c.id ? roadAt((c.i0 + c.i1) >> 1) + 9 : 9, z: c.id ? roadAt((c.j0 + c.j1) >> 1) + 9 : 9, r: Math.max(c.i1 - c.i0, c.j1 - c.j0) * 32 })),
  { name: 'Red rock base', sub: 'Tanks and helicopters', x: 640, z: 8, r: 150 }, { name: 'Redwood headland', sub: 'Across the bridge', x: 0, z: -1040, r: 200 },
  ...SITES.filter((s) => s.sub).map((s) => ({ name: s.name, sub: s.sub!, x: s.x, z: s.z + s.hz + 6, r: s.hx + 60 })),
];
export const placeAt = (x: number, z: number) => { const c = plateAt(x, z); return c ? PLACES[c.id] : PLACES.find((p, i) => i >= CITIES.length && Math.hypot(p.x - x, p.z - z) < p.r) ?? null; };
void hash2;
