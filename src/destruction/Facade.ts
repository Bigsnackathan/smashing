import { Vector3 } from 'three';
import { Rng, V, hash2 } from '../core/util';
import { LIT, type QuadMesh, type RGB } from '../render/GeoWriter';
import { L, SHOPS, WINDOWS } from '../render/TextureLab';
import { SIDES, Y, type Panel, type Structure } from './Structure';

/** Which faces of a block are built. Those that can never be seen are left out. */
const F = 1, T = 2, B = 4, LE = 8, RI = 16, ENDS = LE | RI, ALL = 31;
const STONE: RGB = [1.05, 1.0, 0.92], DARK: RGB = [0.34, 0.34, 0.36], IRON: RGB = [0.2, 0.2, 0.22], ALU: RGB = [0.95, 0.98, 1.02];
const SIGNS: RGB[] = [[1.9, 0.28, 0.16], [0.2, 0.95, 1.7], [1.9, 1.15, 0.3], [0.35, 1.6, 0.62], [1.7, 1.6, 1.35], [1.6, 0.4, 1.2]];
const MASONRY = new Set<number>([L.BRICK_WIN, L.BRICK_TWIN, L.STONE_WIN, L.STUCCO_WIN, L.DECO]);

/**
 * The parts of a facade that stand out from the wall: sills, lintels, quoins, fins, shades, pilasters, canopies, shop signs, porches.
 * They are real geometry with real shadows and outlines, kept apart from the walls so that only what is near is drawn. Every piece
 * belongs to one bay of the wall and leaves with it. With distance each one sinks into the wall instead of popping away.
 */
export function dress(s: Structure, m: QuadMesh) {
  const q = s.spec; if (q.roof === 'deck' || q.skeleton) return; const fine = m.fine, rng = new Rng(s.id * 97 + 13), X = (p: Panel, x: number, y: number, z: number) => p.o.clone().addScaledVector(p.u, x).addScaledVector(p.v, y).addScaledVector(p.n, z);
  let sideNow = 0;
  const block = (p: Panel, x0: number, y0: number, x1: number, y1: number, d0: number, d: number, layer: number, c: RGB, faces = ALL, lit = false, own = true) => {
    if (x1 <= x0 || y1 <= y0) return; if (own) fine.cut(); const nu = p.u.clone().negate(), nn = p.n.clone().negate(), D = d - d0, W = x1 - x0, H = y1 - y0, k = 0.25, g = lit ? LIT : 0, ox = p.bay * p.w * k, sh: RGB = [c[0] * 0.7, c[1] * 0.7, c[2] * 0.7]; fine.sink = sideNow | (Math.min(63, Math.round(d / 0.02)) << 2);
    if (faces & F) fine.quad(X(p, x0, y0, d), p.u, p.v, p.n, W, H, [ox + x0 * k, y0 * k, ox + x1 * k, y1 * k], layer, c, p.rnd, 0.94, g);
    if (faces & RI) fine.quad(X(p, x1, y0, d), nn, p.v, p.u, D, H, [0, 0, D * k, H * k], layer, c, 0, 0.8, g);
    if (faces & LE) fine.quad(X(p, x0, y0, d0), p.n, p.v, nu, D, H, [0, 0, D * k, H * k], layer, c, 0, 0.8, g);
    if (faces & T) fine.quad(X(p, x0, y1, d), p.u, nn, p.v, W, D, [ox + x0 * k, 0, ox + x1 * k, D * k], layer, c, 0, 1, g);
    if (faces & B) fine.quad(X(p, x0, y0, d0), p.u, p.n, p.v.clone().negate(), W, D, [ox + x0 * k, 0, ox + x1 * k, D * k], layer, sh, 0, 1, g);
  };
  const lampAt = (p: Panel, x: number, y: number, d: number, w: number, dd: number, c: RGB) => { fine.sink = sideNow | (Math.min(63, Math.round(d / 0.02)) << 2); fine.quad(X(p, x, y, d - dd), p.u, p.n, p.v.clone().negate(), w, dd, [0, 0, 1, 1], L.PLASTER, c, 0, 1, LIT); };
  const style = hash2(s.id, 3.3), top = q.ny - 1, glassy = q.material === 'glass', trim: RGB = q.material === 'brick' ? STONE : [Math.min(1.35, q.tint[0] * 1.2), Math.min(1.35, q.tint[1] * 1.17), Math.min(1.35, q.tint[2] * 1.12)], accent = rng.pick<RGB>([[0.24, 0.42, 0.34], [0.5, 0.16, 0.13], [0.18, 0.26, 0.42], [0.3, 0.3, 0.32], [0.9, 0.88, 0.82]]);
  for (let f = 0; f < q.ny; f++) for (let side = 0; side < 4; side++) for (let b = 0, nb = s.bays(side); b < nb; b++) {
    sideNow = side; const p = s.wallPanel(f, side, b), key = f * 1000 + side * 100 + b, q0 = fine.quads, W = p.w, H = p.h, Lr = p.layer, up = q.y + f * q.fh, low = up < 11, mid = up < 40, had = s.trims.get(key)?.kind, last = b === nb - 1, street = f === 0 && q.y === 0;
    if (up > 36 && f < q.ny - 2) continue; // nobody gets close enough to a wall that high to see its sills
    if (had === 'bay') continue;
    if (MASONRY.has(Lr)) {
      for (const [x0, y0, x1, y1] of WINDOWS[Lr] ?? []) {
        const a = x0 * W, z = x1 * W; block(p, a - 0.12, y0 * H - 0.17, z + 0.12, y0 * H - 0.03, 0, 0.17, L.CONCRETE, trim, low ? ALL : F | B);
        if (Lr === L.BRICK_WIN || Lr === L.BRICK_TWIN) { block(p, a - 0.14, y1 * H + 0.03, z + 0.14, y1 * H + 0.27, 0, 0.09, L.CONCRETE, trim, low ? F | B | ENDS : F); if (low) block(p, (a + z) / 2 - 0.11, y1 * H, (a + z) / 2 + 0.11, y1 * H + 0.34, 0, 0.15, L.CONCRETE, trim, F | B | ENDS); }
        else if (Lr === L.STONE_WIN && mid) { block(p, a - 0.2, y1 * H + 0.1, z + 0.2, y1 * H + 0.25, 0, 0.26, L.CONCRETE, trim, low ? ALL : F | B); if (low) for (const x of [a - 0.18, z + 0.02]) block(p, x, y0 * H, x + 0.16, y1 * H + 0.1, 0, 0.1, L.CONCRETE, trim, F | ENDS); }
        else if (Lr === L.STUCCO_WIN && mid) { if (style > 0.5) for (const [x, w] of [[a - 0.44, 0.4], [z + 0.04, 0.4]]) block(p, x, y0 * H, x + w, y1 * H, 0, 0.06, L.PLASTER, accent, F | ENDS); else block(p, a - 0.1, y1 * H + 0.02, z + 0.1, y1 * H + 0.14, 0, 0.12, L.CONCRETE, trim, F | B | T); }
      }
      if (Lr === L.DECO) { block(p, W / 2 - 0.13, 0, W / 2 + 0.13, H, 0, 0.3, L.CONCRETE, trim, F | ENDS); if (low) block(p, W / 2 - 0.22, H - 0.5, W / 2 + 0.22, H - 0.1, 0, 0.4, L.CONCRETE, trim, ALL); }
      // Corners: cut stones on low buildings, a flat strip on tall ones
      if (b === 0 || last) {
        const at = (w: number): [number, number] => (b === 0 && !(last && nb === 1) ? [-0.02, w] : [W - w, W + 0.02]); if (q.ny < 9 && low) for (let i = 0; i < 5; i++) { const [a, z] = at(i % 2 ? 0.34 : 0.54), h = H / 5; block(p, a, i * h + 0.02, z, (i + 1) * h - 0.02, 0, 0.1, L.CONCRETE, trim, F | T | B | (b === 0 ? RI : LE)); } else { const [a, z] = at(0.4); block(p, a, 0, z, H, 0, 0.1, L.CONCRETE, trim, F | (b === 0 ? RI : LE)); }
      }
      if (f > 0 && f % 4 === 0 && f !== top && q.ny > 5) block(p, 0, -0.1, W, 0.14, 0, 0.16, L.CONCRETE, trim, F | T | B);
    } else if (Lr === L.OFFICE) {
      block(p, 0, -0.07, W, 0.09, 0, 0.14, L.CONCRETE, trim, low ? F | T | B : F | B); if (style > 0.5) block(p, 0.12, H * 0.86, W - 0.12, H * 0.86 + 0.07, 0, 0.62, L.STEEL, ALU, low ? ALL : F | B); else { const n = low ? 3 : 1; for (let i = 1; i <= n; i++) block(p, (W * i) / (n + 1) - 0.04, H * 0.28, (W * i) / (n + 1) + 0.04, H * 0.86, 0, 0.22, L.STEEL, DARK, F | ENDS); }
    } else if (Lr === L.CURTAIN || Lr === L.CURTAIN_DARK) {
      const c = Lr === L.CURTAIN ? ALU : DARK, d = style > 0.5 ? 0.26 : 0.12; block(p, -0.035, 0, 0.035, H, 0, d, L.STEEL, c, F | ENDS); if (mid) block(p, 0, -0.05, W, 0.05, 0, 0.1, L.STEEL, c, low ? F | T | B : F | B); if (low) block(p, W / 2 - 0.025, 0, W / 2 + 0.025, H, 0, 0.08, L.STEEL, c, F | ENDS); if (last) block(p, W - 0.05, 0, W + 0.05, H, 0, d, L.STEEL, c, F | ENDS);
    } else if (Lr === L.LOBBY) {
      block(p, -0.24, 0, 0.24, H, 0, 0.32, L.CONCRETE, trim, F | ENDS); block(p, -0.32, 0, 0.32, 0.5, 0, 0.42, L.CONCRETE, trim, F | T | ENDS); block(p, -0.3, H - 0.46, 0.3, H - 0.2, 0, 0.42, L.CONCRETE, trim, F | T | B | ENDS); if (last) block(p, W - 0.24, 0, W, H, 0, 0.32, L.CONCRETE, trim, F | LE);
      block(p, 0, H - 0.24, W, H + 0.04, 0, 0.36, L.CONCRETE, trim, F | T | B); block(p, 0.24, 0, W - 0.24, 0.13, 0, 0.08, L.STEEL, DARK, F | T);
      if (nb > 2 && b === nb >> 1) { block(p, -0.5, H - 0.72, W + 0.5, H - 0.5, 0, 2.1, L.STEEL, glassy ? ALU : DARK, ALL); lampAt(p, 0.2, H - 0.725, 1.7, W - 0.4, 0.16, [1.9, 1.5, 0.95]); lampAt(p, 0.2, H - 0.725, 0.9, W - 0.4, 0.16, [1.9, 1.5, 0.95]); }
    } else if (Lr === L.SHOP_A || Lr === L.SHOP_B || Lr === L.SHOP_C) {
      const shop = Math.floor(b / 2), h = hash2(s.id * 5 + side, shop + 0.5), c = SIGNS[Math.floor(h * SIGNS.length)], head = Lr === L.SHOP_B ? 0.68 : 0.7, end = b % 2 === 0;
      block(p, end ? -0.17 : -0.05, 0, end ? 0.17 : 0.05, H - 0.1, 0, end ? 0.24 : 0.1, L.CONCRETE, trim, F | ENDS); if (last) block(p, W - 0.17, 0, W, H - 0.1, 0, 0.24, L.CONCRETE, trim, F | LE); if (end) block(p, -0.23, 0, 0.23, 0.42, 0, 0.31, L.CONCRETE, trim, F | T | ENDS);
      block(p, 0, H - 0.12, W, H + 0.06, 0, 0.36, L.CONCRETE, trim, F | T | B); block(p, 0, H - 0.24, W, H - 0.12, 0, 0.24, L.CONCRETE, trim, F | B); block(p, 0.17, 0, W - 0.05, 0.3, 0, 0.09, L.CONCRETE, DARK, F | T);
      if (h > 0.12) { const y0 = H * head + 0.06, y1 = H - 0.25; block(p, 0.24, y0, W - 0.24, y1, 0, 0.17, L.STEEL, IRON, ALL); fine.sink = side | (9 << 2); const r = Math.floor(h * 61) % SHOPS.length; if (end || last) fine.quad(X(p, 0.3, y0 + 0.05, 0.176), p.u, p.v, p.n, W - 0.6, y1 - y0 - 0.1, [0, 1 - (r + 1) / 8, 1, 1 - r / 8], L.SIGN, c, 0, 1, LIT); if (low) for (const x of [0.24, W - 0.3]) block(p, x, y0, x + 0.06, y1, 0.17, 0.2, L.PLASTER, c, F, true, false); }
      if (end && h > 0.55 && had !== 'awning') { block(p, W - 0.1, H - 0.05, W - 0.04, H, 0, 1.0, L.STEEL, IRON, F | B | T | ENDS); block(p, W - 0.14, H - 1.05, W, H - 0.08, 0.3, 0.98, L.STEEL, IRON, ALL, false, false); const k = Math.floor(h * 97) % 4, sc = SIGNS[Math.floor(h * 37) % SIGNS.length], uv: [number, number, number, number] = [k / 4, 0, (k + 1) / 4, 0.25]; fine.sink = side | (49 << 2); fine.quad(X(p, W + 0.006, H - 1.0, 0.94), p.n.clone().negate(), p.v, p.u, 0.6, 0.88, uv, L.SIGN, sc, 0, 1, LIT); fine.quad(X(p, W - 0.146, H - 1.0, 0.34), p.n, p.v, p.u.clone().negate(), 0.6, 0.88, uv, L.SIGN, sc, 0, 1, LIT); }
    } else if (Lr === L.METAL || Lr === L.METAL_WIN || Lr === L.ROLLDOOR) {
      if (b % 2 === 0) block(p, -0.09, 0, 0.09, H, 0, 0.16, L.METAL, [0.8, 0.82, 0.85], F | ENDS); if (b % 3 === 1 && Lr !== L.ROLLDOOR) { block(p, 0.5, 0, 0.62, H, 0.06, 0.18, L.STEEL, ALU, F | ENDS); block(p, 0.44, H * 0.5, 0.68, H * 0.5 + 0.06, 0, 0.2, L.STEEL, DARK, F | T); }
      if (f === top) block(p, 0, H - 0.2, W, H - 0.02, 0, 0.26, L.METAL, [0.9, 0.92, 0.95], F | B); if (street) block(p, 0, 0, W, 0.5, 0, 0.1, L.CONCRETE, STONE, F | T);
      if (Lr === L.ROLLDOOR) { block(p, 0.15, H * 0.8, W - 0.15, H * 0.8 + 0.42, 0, 0.42, L.METAL, [0.7, 0.72, 0.75], ALL); for (const x of [0.1, W - 0.34]) { block(p, x, 0, x + 0.24, H * 0.8, 0, 0.14, L.HAZARD, [1, 1, 1], F | ENDS); block(p, x, 0, x + 0.22, 1.05, 0.7, 0.92, L.HAZARD, [1, 1, 1], ALL); } block(p, W / 2 - 0.2, H * 0.8 + 0.55, W / 2 + 0.2, H * 0.8 + 0.7, 0, 0.4, L.STEEL, DARK, F | T | ENDS); lampAt(p, W / 2 - 0.17, H * 0.8 + 0.545, 0.38, 0.34, 0.3, [1.9, 1.35, 0.7]); }
      else if (Lr === L.METAL_WIN && b % 4 === 2 && low) block(p, W * 0.3, 0.5, W * 0.3 + 0.9, 1.3, 0, 0.3, L.METAL, [0.6, 0.62, 0.64], ALL);
    } else if (Lr === L.SIDING_WIN || Lr === L.SIDING_DOOR) {
      const white: RGB = q.tint[0] < 0.75 ? [0.5, 0.34, 0.22] : [1.5, 1.46, 1.38]; if (Lr === L.SIDING_WIN) { const [x0, y0, x1, y1] = WINDOWS[Lr][0], a = x0 * W, z = x1 * W, lo = y0 * H, hi = y1 * H; block(p, a - 0.13, lo - 0.12, z + 0.13, lo, 0, 0.12, L.PLASTER, white, ALL); block(p, a - 0.12, hi, z + 0.12, hi + 0.13, 0, 0.08, L.PLASTER, white, ALL); for (const x of [a - 0.11, z]) block(p, x, lo, x + 0.11, hi, 0, 0.06, L.PLASTER, white, F | ENDS); for (const x of [a - 0.52, z + 0.14]) { block(p, x, lo, x + 0.38, hi, 0, 0.05, L.WOOD, [accent[0] * 1.6, accent[1] * 1.6, accent[2] * 1.6], F | ENDS); } }
      if (b === 0) block(p, -0.03, 0, 0.14, H, 0, 0.05, L.PLASTER, white, F | RI); if (last) block(p, W - 0.14, 0, W + 0.03, H, 0, 0.05, L.PLASTER, white, F | LE); if (street) block(p, 0, 0, W, 0.32, 0, 0.07, L.BRICK, [0.9, 0.9, 0.9], F | T); if (f === top) block(p, 0, H - 0.17, W, H, 0, 0.09, L.PLASTER, white, F | B);
      if (Lr === L.SIDING_DOOR) { block(p, 0.2, 0, W - 0.1, 0.3, 0, 1.7, L.CONCRETE, STONE, F | T | ENDS); block(p, 0.7, 0, W - 0.7, 0.15, 1.7, 2.05, L.CONCRETE, STONE, F | T | ENDS); for (const x of [0.3, W - 0.4]) block(p, x, 0.3, x + 0.14, H - 0.42, 1.44, 1.58, L.PLASTER, white, F | LE | RI); block(p, 0.1, H - 0.42, W, H - 0.22, 0, 1.75, L.PLASTER, white, ALL); block(p, 0, H - 0.22, W + 0.1, H - 0.12, 0, 1.85, L.SHINGLE, [1, 1, 1], F | T | ENDS); lampAt(p, W / 2 - 0.12, H - 0.425, 0.9, 0.24, 0.24, [1.9, 1.45, 0.85]); for (const [a, z] of [[0.3, 0.9], [W - 0.95, W - 0.3]]) { block(p, a, 1.05, z, 1.12, 1.47, 1.55, L.PLASTER, white, F | T | B); for (let x = a + 0.1; x < z; x += 0.16) block(p, x, 0.3, x + 0.04, 1.05, 1.49, 1.53, L.PLASTER, white, F); } }
    }
    // Brackets carry the ledge under the roof
    if (f === top && !s.above && q.roof === 'flat' && MASONRY.has(Lr) && q.ny < 15) { block(p, 0, H - 0.5, W, H - 0.36, 0, 0.14, L.CONCRETE, trim, F | B); const n = Math.round(W / 0.8); for (let i = 0; i < n; i++) { const x = ((i + 0.5) / n) * W; block(p, x - 0.1, H - 0.36, x + 0.1, H - 0.03, 0, 0.36, L.CONCRETE, trim, F | B | ENDS); } }
    fine.sink = 0; if (fine.quads > q0) { const c = X(p, W / 2, H / 2, 0); s.fine.set(key, fine.part(q0, c.x, c.y, c.z, p.n.x, p.n.z)); }
  }
}

type Put = (kind: 'unit', at: [number, number, number], size: [number, number, number], layer: number, tint: RGB, build: () => void, close?: (f: QuadMesh) => void) => void;
/** Things that stand on a roof. Each is one loose object to the physics, however many parts it is drawn with. */
export function roofGear(s: Structure, m: QuadMesh, put: Put) {
  const q = s.spec, H = q.y + s.height, rng = new Rng(s.id * 53 + 7), old = q.material === 'brick' || q.body === L.STONE_WIN || q.body === L.DECO, spots: [number, number, number][] = [], free = (r: number) => { for (let k = 0; k < 12; k++) { const x = q.x + rng.range(-0.5, 0.5) * (s.w - 2 * r - 1), z = q.z + rng.range(-0.5, 0.5) * (s.d - 2 * r - 1); if (spots.every((o) => Math.hypot(o[0] - x, o[1] - z) > o[2] + r) && !(q.core && Math.abs(x - q.x) < s.w * 0.17 + r && Math.abs(z - q.z) < s.d * 0.17 + r)) { spots.push([x, z, r]); return [x, z]; } } return null; };
  if (s.above) return; const O = q.ny > 2;
  if (old && O && q.ny < 22 && s.w > 8 && rng.chance(0.75)) { const at = free(1.8); if (at) put('unit', [at[0], H, at[1]], [3, 5.4, 3], L.WOOD, [0.8, 0.66, 0.52], () => pipe(m, at[0], H + 1.94, at[1], 1.35, 2.5, L.WOOD, [0.95, 0.8, 0.66], 8, true, 0.95), (c) => tank(c, at[0], H, at[1])); }
  if (O && rng.chance(0.8)) { const at = free(1.6); if (at) { const [x, z] = at; put('unit', [x, H, z], [2.6, 2.5, 3], L.BRICK, [0.9, 0.9, 0.9], () => m.box(x, H, z, 2.6, 2.5, 3, old ? L.BRICK : L.CONCRETE, [0.95, 0.93, 0.9]), (m) => { m.box(x, H + 2.5, z, 2.9, 0.14, 3.3, L.CONCRETE, STONE); m.quad(V(x - 0.5, H, z + 1.52), V(1, 0, 0), Y, V(0, 0, 1), 1, 2.05, [0.32, 0, 0.62, 0.7], L.SIDING_DOOR, [0.5, 0.52, 0.55]); m.quad(V(x - 0.15, H + 2.2, z + 1.53), V(1, 0, 0), Y, V(0, 0, 1), 0.3, 0.12, [0, 0, 1, 1], L.PLASTER, [1.8, 1.3, 0.7], 0, 1, LIT); }); } }
  for (let i = 0, n = Math.min(4, Math.round((s.w * s.d) / 90)); i < n; i++) { const at = free(0.5); if (!at) continue; const [x, z] = at, h = rng.range(0.7, 1.5); put('unit', [x, H, z], [0.5, h, 0.5], L.STEEL, ALU, () => {}, (m) => { pipe(m, x, H, z, 0.17, h, L.STEEL, ALU, 6); pipe(m, x, H + h, z, 0.3, 0.16, L.STEEL, ALU, 6, true); }); }
  if (s.w > 14 && rng.chance(0.6)) { const at = free(2.2); if (at) { const [x, z] = at, len = 4.2; put('unit', [x, H, z], [len, 0.9, 0.7], L.METAL, ALU, () => m.box(x, H + 0.35, z, len, 0.55, 0.6, L.METAL, [1.05, 1.07, 1.1]), (m) => { m.box(x + len / 2 - 0.3, H + 0.35, z + 0.8, 0.6, 0.55, 1, L.METAL, [1.05, 1.07, 1.1]); for (const k of [-1.6, 0, 1.6]) m.box(x + k, H, z, 0.1, 0.35, 0.7, L.STEEL, DARK); }); } }
  if (q.y + s.height > 62) { const x = q.x + s.w * 0.1, z = q.z - s.d * 0.08, y = H + (q.core ? 3.2 : 0), h = 9 + rng.next() * 9; put('unit', [x, y, z], [0.5, h, 0.5], L.STEEL, [0.9, 0.3, 0.2], () => m.box(x, y, z, 0.16, h, 0.16, L.STEEL, [1.5, 0.35, 0.22]), (m) => { for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) m.box(x + a * 0.28, y, z + b * 0.28, 0.07, h * 0.6, 0.07, L.STEEL, [1.5, 0.35, 0.22]); for (let k = 0; k < 5; k++) { m.box(x, y + (h * 0.6 * (k + 0.5)) / 5, z + 0.28, 0.62, 0.06, 0.06, L.STEEL, [1.5, 1.45, 1.4]); m.box(x + 0.28, y + (h * 0.6 * (k + 0.5)) / 5, z, 0.06, 0.06, 0.62, L.STEEL, [1.5, 1.45, 1.4]); } for (const n of SIDES) m.quad(V(x, y + h, z).addScaledVector(n.n, 0.14).addScaledVector(n.u, -0.14), n.u, Y, n.n, 0.28, 0.32, [0, 0, 1, 1], L.PLASTER, [2, 0.1, 0.05], 0, 1, LIT); }); }
}
/** An upright drum. top: with a lid. */
function pipe(m: QuadMesh, x: number, y: number, z: number, r: number, h: number, layer: number, c: RGB, n = 8, cone = false, tip = 0) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, b = ((i + 1) / n) * Math.PI * 2, A = V(Math.cos(a), 0, -Math.sin(a)), C = V(Math.cos(b), 0, -Math.sin(b)), at = (d: Vector3, k: number, l: number) => V(x + d.x * k, y + l, z + d.z * k), w = (r * Math.PI * 2) / n / 3, u = i * w;
    if (h > 0) m.free([at(A, r, 0), at(C, r, 0), at(C, r, h), at(A, r, h)], [A, C, C, A], [u, 0, u + w, 0, u + w, h / 3, u, h / 3], layer, c); if (cone) { const N = [A, C, C, A].map((d) => d.clone().setY(tip ? 1.2 : 9).normalize()); m.free([at(A, r * (tip ? 1.08 : 1), h), at(C, r * (tip ? 1.08 : 1), h), V(x, y + h + tip, z), V(x, y + h + tip, z)], N, [u, 0, u + w, 0, u + w, 0.4, u, 0.4], tip ? L.SHINGLE : layer, c); }
  }
}
/** The timber water tank of an old roof: staves, hoops, a pointed lid, on an iron frame. */
function tank(m: QuadMesh, x: number, y: number, z: number) {
  for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) m.box(x + a * 0.95, y, z + b * 0.95, 0.14, 1.9, 0.14, L.STEEL, IRON); m.box(x, y + 1.78, z, 2.5, 0.16, 2.5, L.STEEL, IRON); for (const b of [-0.95, 0.95]) m.box(x, y + 0.85, z + b, 1.9, 0.08, 0.06, L.STEEL, IRON);
  for (const h of [0.35, 1.2, 2.1]) pipe(m, x, y + 1.94 + h, z, 1.38, 0.07, L.STEEL, IRON, 12);
}
/** The usual cooling unit, with louvres and fans. */
export function cooler(m: QuadMesh, main: boolean, x: number, y: number, z: number, sx: number, sy: number, sz: number) {
  if (main) { m.box(x, y, z, sx, sy, sz, L.METAL, [0.95, 0.97, 1], 0.4); return; } for (const a of [-1, 1]) m.box(x + a * sx * 0.38, y, z, 0.16, 0.16, sz + 0.24, L.STEEL, IRON); for (const k of [1, -1]) m.quad(V(x - k * sx * 0.42, y + 0.32, z + k * (sz / 2 + 0.012)), V(k, 0, 0), Y, V(0, 0, k), sx * 0.84, sy * 0.5, [0, 0, 0.5, 1.6], L.ROLLDOOR, [0.5, 0.52, 0.55]);
  const n = sx > 2.3 ? 2 : 1; for (let i = 0; i < n; i++) { const cx = x + (n === 2 ? (i - 0.5) * sx * 0.48 : 0), r = Math.min(sz * 0.36, (sx / n) * 0.4); pipe(m, cx, y + sy, z, r, 0.2, L.STEEL, ALU, 10); m.quad(V(cx - r * 0.72, y + sy + 0.05, z + r * 0.72), V(1, 0, 0), V(0, 0, -1), Y, r * 1.44, r * 1.44, [0, 0, 0.3, 0.3], L.STEEL, [0.12, 0.12, 0.13]); m.box(cx, y + sy + 0.12, z, r * 1.9, 0.04, 0.07, L.STEEL, IRON); m.box(cx, y + sy + 0.12, z, 0.07, 0.04, r * 1.9, L.STEEL, IRON); }
}
/** Wall, moulding and coping round the edge of a roof. */
export function parapet(m: QuadMesh, side: number, x: number, y: number, z: number, len: number, h: number, t: number, layer: number, c: RGB, grand: boolean) {
  const { n, u } = SIDES[side], k = 0.25, nn = n.clone().negate(), at = (a: number, l: number, o: number) => V(x, y + l, z).addScaledVector(u, a).addScaledVector(n, o), O = t / 2, run = (l0: number, h0: number, o: number, below: boolean, above: boolean, col: RGB) => { const e = len / 2 + (o - O), w = e * 2; m.quad(at(-e, l0, o), u, Y, n, w, h0, [0, 0, w * k, h0 * k], layer, col, 0, 0.9); if (below) m.quad(at(-e, l0, -O), u, n, V(0, -1, 0), w, o + O, [0, 0, w * k, 0.1], layer, [col[0] * 0.55, col[1] * 0.55, col[2] * 0.55]); if (above) m.quad(at(-e, l0 + h0, o), u, nn, Y, w, o + O, [0, 0, w * k, 0.1], layer, col); if (side % 2 === 0) { m.quad(at(e, l0, o), nn, Y, u, o + O, h0, [0, 0, 0.1, h0 * k], layer, col); m.quad(at(-e, l0, -O), n, Y, u.clone().negate(), o + O, h0, [0, 0, 0.1, h0 * k], layer, col); } };
  run(0, h, O, false, false, c); m.quad(at(len / 2, 0, -O), u.clone().negate(), Y, nn, len, h, [0, 0, len * k, h * k], layer, c, 0, 0.75); run(h, 0.13, O + 0.11, true, true, [c[0] * 1.12, c[1] * 1.12, c[2] * 1.12]); m.quad(at(len / 2 + 0.05, h, -O), u.clone().negate(), Y, nn, len + 0.1, 0.13, [0, 0, len * k, 0.03], layer, c);
  if (grand) { run(-0.05, 0.16, O + 0.34, true, true, c); run(0.11, 0.12, O + 0.2, false, true, c); }
}
