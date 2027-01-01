import { Quaternion } from 'three';
import { Rng, V, clamp, smooth } from '../core/util';
import type { CityLayout } from '../city/CityGenerator';
import type { StructureSpec, Structure } from '../destruction/Structure';
import { QuadMesh, type RGB } from '../render/GeoWriter';
import { L } from '../render/TextureLab';
import { BASE, CELL, HEAD_Y, HILL_STREETS, ISLES, PLATE, roadNear, trailX } from './Atlas';
/** Nothing wild grows on a country road. */
const onRoad = (x: number, z: number, m = 11) => (roadNear(x, z)?.d ?? 99) < m;
import { LandmarkSystem, type Part, type Piece } from './Landmarks';

export interface Pad { x: number; y0: number; y1: number; z: number; hx: number; hz: number }
interface Ctx { out: CityLayout; add: (s: StructureSpec) => Structure; prop: (t: string, x: number, z: number, ry?: number, tint?: number, y?: number) => void; chunkAt: (x: number, z: number) => number }
const RED: RGB = [1.25, 0.42, 0.25], TAN: RGB = [1.08, 1, 0.86], UP = V(0, 1, 0);
export const BRIDGE = { z0: -372, z1: -988, towers: [-560, -830], half: 9, top: 104 };
/** Middle of the footbridge over the avenue west of the plaza, and the height of its walkway. */
export const FOOTBRIDGE = { x: -60, z: -30, y: 4.6 };
/** The tram runs from north to south down the middle of this avenue, as far as end to either side. */
export const TRAM = { x: 60, end: 345 };
/** Road height on the bridge. */
export const deckY = (z: number) => HEAD_Y * smooth(-366, -520, z) + 3.2 * Math.max(0, 1 - ((z + 695) / 135) ** 2);

/** Everything outside the street grid: a hill district, a suspension bridge, a redwood headland, and an army base among red rock. */
export function extendWorld({ out, add, prop, chunkAt }: Ctx) {
  const t = out.terrain, r = new Rng(77), H = (x: number, z: number) => t.base(x, z);
  const X = V(1, 0, 0), nZ = V(0, 0, -1);
  const put = (type: string, x: number, z: number, ry = 0, tint?: number, dy = 0) => prop(type, x, z, ry, tint, H(x, z) + dy);
  /** Surface strip that follows the ground, cut at terrain cells so it never sinks in. */
  const ribbon = (x0: number, z0: number, x1: number, z1: number, w: number, layer: number, lift = 0.07, len = 8) => {
    const alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0), a = alongX ? x0 : z0, b = alongX ? x1 : z1, s = Math.sign(b - a), cuts = [a]; let c = s > 0 ? Math.floor(a / CELL + 1) * CELL : Math.ceil(a / CELL - 1) * CELL; for (; (b - c) * s > 0.01; c += CELL * s) cuts.push(c); cuts.push(b);
    for (let i = 0; i < cuts.length - 1; i++) {
      const p = cuts[i], q = cuts[i + 1], C = (u: number, k: number) => { const x = alongX ? u : x0 + k * w / 2, z = alongX ? z0 + k * w / 2 : u; return V(x, H(alongX ? u : x0, alongX ? z0 : u) + lift, z); }, v0 = Math.abs(p - a) / len, v1 = Math.abs(q - a) / len;
      const P = [C(p, 1), C(q, 1), C(q, -1), C(p, -1)]; let uv = [0, v0, 0, v1, 1, v1, 1, v0]; if ((alongX ? s : -s) < 0) { P.reverse(); uv = [1, v0, 1, v1, 0, v1, 0, v0]; } if (!alongX) { /* winding depends on the axis */ }
      if (layer !== L.ROAD) for (let k = 0; k < 4; k++) { uv[k * 2] = P[k].x / 4; uv[k * 2 + 1] = P[k].z / 4; }
      const n = P[1].clone().sub(P[0]).cross(P[2].clone().sub(P[0])).normalize(); if (n.y < 0) { P.reverse(); uv = [uv[6], uv[7], uv[4], uv[5], uv[2], uv[3], uv[0], uv[1]]; n.negate(); }
      const ch = chunkAt((P[0].x + P[2].x) / 2, (P[0].z + P[2].z) / 2); out.beds.push([ch, out.chunks[ch].free(P, [n, n, n, n], uv, layer, [1, 1, 1])]);
    }
  };
  const seat = (x: number, z: number, hx: number, hz: number) => { let a = 1e9, b = -1e9; for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) { const h = H(x + i * hx, z + j * hz); a = Math.min(a, h); b = Math.max(b, h); } return [a, b]; };
  /** Building on a slope: a foundation fills the gap below its lowest corner. */
  const build = (s: Omit<StructureSpec, 'y'>) => { const hx = (s.nx * s.bw) / 2, hz = (s.nz * s.bd) / 2, [a, b] = seat(s.x, s.z, hx, hz), y = b + 0.12; out.chunks[chunkAt(s.x, s.z)].box(s.x, a - 1, s.z, hx * 2 + 0.3, y - a + 1, hz * 2 + 0.3, L.CONCRETE, [0.85, 0.82, 0.78]); out.pads.push({ x: s.x, z: s.z, y0: a - 1, y1: y, hx: hx + 0.15, hz: hz + 0.15 }); return add({ ...s, y }); };

  // ---- The hill: painted houses on streets too steep for sense ------------------------------
  const PASTEL: RGB[] = [[1, 0.72, 0.62], [0.68, 0.86, 1], [1, 0.9, 0.6], [0.72, 0.95, 0.76], [0.92, 0.78, 1], [1, 1, 0.96], [0.55, 0.66, 0.82], [0.98, 0.62, 0.5], [0.86, 0.9, 0.86]];
  for (const z of HILL_STREETS) {
    ribbon(-368, z, z ? -700 : -648, z, 14, L.ROAD); for (const k of [-1, 1]) ribbon(-390, z + k * 8.6, z ? -700 : -648, z + k * 8.6, 3.2, L.SIDEWALK, 0.16);
    for (let k = 0; k < 3; k++) for (let n = 0; n < 4; n++) for (const s of [-1, 1]) {
      const x = -PLATE - 78 * k - 19.5 - 8.5 - n * 13.4, zz = z + s * 16.2, tint = r.pick(PASTEL);
      build({ kind: 'building', x, z: zz, nx: 3, nz: 2, ny: r.chance(0.7) ? 3 : 2, bw: 3.9, bd: 5.4, fh: 3.3, ground: L.VICTORIAN, body: L.VICTORIAN, side: L.SIDING_WIN, door: { side: s > 0 ? 2 : 0, layer: L.SIDING_DOOR }, tint, material: 'wood', roof: r.chance(0.7) ? 'gable' : 'flat', core: false, name: 'victorian' });
      if (n % 2) put(r.pick(['sedan', 'suv', 'van', 'pickup']), x + 3, z + s * 5.3, Math.PI / 2, r.int(0, 11), 0.25);
      if (n % 2 === 0) put('lamp', x, z + s * 7.6, s > 0 ? 0 : Math.PI);
    }
  }
  for (let k = 1; k < 4; k++) { const x = -PLATE - 78 * k - 10; ribbon(x, -222, x, 222, 13, L.ROAD, 0.09); put('cablecar', x + 2.4, 34, 0, 0, 0.1); if (k < 3) for (const s of [-1, 1]) put('cablecar', -PLATE - 78 * k - 48, (HILL_STREETS[k]) + s * 2.4, Math.PI / 2, 0, 0.7); }
  const tw = build({ kind: 'building', x: -684, z: 0, nx: 4, nz: 4, ny: 14, bw: 3.2, bd: 3.2, fh: 3.8, ground: L.DECO, body: L.DECO, side: L.DECO, tint: [1.12, 1.08, 1], material: 'concrete', roof: 'flat', core: true, name: 'tower' }); out.rooftops.push(V(-684, tw.spec.y + tw.height + 0.1, 0));
  for (let i = 0; i < 46; i++) { const x = r.range(-715, -640), z = r.range(-215, 215); if (Math.abs(x + 684) + Math.abs(z) < 26 || HILL_STREETS.some((q) => Math.abs(z - q) < 13)) continue; put('tree', x, z, r.range(0, 6)); }
  for (let i = 0; i < 60; i++) { const x = r.range(-630, -400), z = r.pick([-60, 60]) + r.range(-22, 22); put('tree', x, z, r.range(0, 6)); }

  // ---- Islands in the bay: somewhere to leap to, and something to land on ---------------------
  {
    const c: [number, number, number] = [0.95, 0.92, 0.86], blk = (x: number, z: number, nx: number, nz: number, ny: number, body: number, side: number, tint: RGB, material: 'brick' | 'concrete', bw = 4, core = false) => { const s = build({ kind: 'building', x, z, nx, nz, ny, bw, bd: bw, fh: 3.6, ground: body, body, side, tint, material, roof: 'flat', core, name: 'block' }); out.rooftops.push(V(x, s.spec.y + s.height + 0.1, z)); };
    const [a, f, t2, l, m] = ISLES;
    blk(a[0], a[1], 4, 3, 4, L.STONE_WIN, L.STONE_WIN, c, 'concrete'); blk(a[0] + 34, a[1] + 22, 3, 3, 2, L.BRICK_WIN, L.BRICK, [1, 1, 1], 'brick'); blk(a[0] - 32, a[1] + 14, 3, 2, 3, L.BRICK_TWIN, L.BRICK_TWIN, [1.05, 0.95, 0.9], 'brick');
    blk(f[0], f[1], 9, 3, 4, L.BUNKER, L.BUNKER, [1, 0.97, 0.9], 'concrete'); blk(f[0] + 4, f[1] - 26, 3, 3, 7, L.STONE_WIN, L.STONE_WIN, c, 'concrete', 3.4, true); blk(f[0] - 34, f[1] + 24, 3, 3, 2, L.OFFICE, L.OFFICE, c, 'concrete'); // the old island prison
    for (const [dx, dz, n] of [[0, 0, 15], [-36, 18, 9], [34, -20, 11]]) blk(t2[0] + dx, t2[1] + dz, 4, 4, n, L.CURTAIN, L.CURTAIN, [1, 1, 1], 'concrete', 4, true); blk(t2[0] + 4, t2[1] + 40, 4, 3, 5, L.BRICK_WIN, L.BRICK_WIN, [1, 1, 1], 'brick'); // a cluster of towers on their own island
    blk(l[0], l[1], 2, 2, 7, L.STUCCO_WIN, L.STUCCO, [1.2, 1.18, 1.12], 'concrete', 3.2, true); blk(m[0], m[1], 5, 4, 3, L.STONE_WIN, L.STONE_WIN, c, 'concrete');
    ISLES.forEach(([ix, iz, r0], n) => { for (let i = 0; i < 26; i++) { const an = r.range(0, 6.283), d = r.range(0.3, 0.68) * r0, x = ix + Math.cos(an) * d, z = iz + Math.sin(an) * d; if (H(x, z) < 3 || out.structures.some((s) => Math.abs(x - s.spec.x) < s.w / 2 + 4 && Math.abs(z - s.spec.z) < s.d / 2 + 4)) continue; put(n % 2 ? r.pick(['tree', 'shrub', 'boulder']) : 'tree', x, z, r.range(0, 6)); } for (let i = 0; i < 5; i++) { const x = ix + (i - 2) * 6, z = iz + 0.42 * r0; if (H(x, z) > 3) put(r.pick(['pickup', 'van', 'barrel', 'crate']), x, z, r.range(0, 6), 0, 0.2); } });
  }

  // ---- The bridge ---------------------------------------------------------------------------
  const pieces = out.landmarks, mesh = () => { out.chunks.push(new QuadMesh()); return out.chunks.length - 1; };
  const piece = (m: number, name: string, c: ReturnType<typeof V>, h: ReturnType<typeof V>, q: Quaternion, parts: Part[], hp: number, mat: Piece['mat'], needs: number[], ghost = false) => { const p: Piece = { id: pieces.length, name, c, h, q, parts, hp, max: hp, mat, mass: h.x * h.y * h.z * (mat === 'metal' ? 0.6 : 4), needs, mesh: m, quads: [0, 0], col: null, gone: false, ghost }; LandmarkSystem.draw(p, out.chunks[m]); pieces.push(p); return p.id; };
  const ID = new Quaternion(), B = BRIDGE, towerIds: number[][] = [], tm = mesh();
  for (const z of B.towers) {
    const ids: number[] = [], base = deckY(z); let last = [-1, -1];
    for (let lv = 0; lv < 6; lv++) {
      const y0 = lv === 0 ? -9 : base + 2 + (lv - 1) * 16, y1 = base + 2 + lv * 16, wd = 2.9 - lv * 0.26, now: number[] = [];
      for (const s of [0, 1]) now.push(piece(tm, 'bridge', V((s ? 1 : -1) * (B.half + 2.6), (y0 + y1) / 2, z), V(wd, (y1 - y0) / 2, wd * 1.25), ID.clone(), [
        { c: V(), h: V(wd, (y1 - y0) / 2, wd * 1.25), layer: L.STEEL, tint: RED, uv: 0.16 }, { c: V(0, 0, 0), h: V(wd * 0.55, (y1 - y0) / 2, wd * 1.42), layer: L.STEEL, tint: [1.1, 0.36, 0.21], uv: 0.16 }, ...(lv === 0 ? [{ c: V(0, 0, 0), h: V(4.6, 7, 7), layer: L.CONCRETE, tint: [0.9, 0.88, 0.84] as RGB }] : [])], 2.6e6, 'metal', lv ? [last[s]] : []));
      if (lv) ids.push(piece(tm, 'bridge', V(0, y1 - 2.4, z), V(B.half + 2.6 - wd, 2.2, 1.5), ID.clone(), [{ c: V(), h: V(B.half + 2.6 - wd, 2.2, 1.5), layer: L.STEEL, tint: RED, uv: 0.16 }, { c: V(0, -0.4, 0), h: V(B.half + 2.6 - wd, 1.2, 1.9), layer: L.STEEL, tint: [1.05, 0.34, 0.2], uv: 0.16 }], 1.2e6, 'metal', now));
      ids.push(...now); last = now;
    }
    towerIds.push(ids);
  }
  const n = 42, dz = (B.z1 - B.z0) / n, topY = (z: number) => deckY(z) + 2 + 5 * 16 + 0.5;
  const cable = (z: number) => { const [a, b] = B.towers; if (z > a) { const k = clamp((z - a) / (B.z0 - 14 - a), 0, 1); return topY(a) + (4 - topY(a)) * (k * 1.18 - 0.18 * k * k); } if (z < b) { const k = clamp((z - b) / (B.z1 + 14 - b), 0, 1); return topY(b) + (HEAD_Y + 4 - topY(b)) * (k * 1.18 - 0.18 * k * k); } const k = ((z - (a + b) / 2) / ((a - b) / 2)) ** 2; return deckY((a + b) / 2) + 6 + (topY(a) - deckY((a + b) / 2) - 6) * k; };
  let prev = -1; const dm = [mesh(), mesh(), mesh()];
  for (let i = 0; i < n; i++) {
    const za = B.z0 + i * dz, zb = za + dz, zc = (za + zb) / 2, ya = deckY(za), yb = deckY(zb), len = Math.hypot(dz, yb - ya) / 2 + 0.06, q = new Quaternion().setFromAxisAngle(X, Math.atan2(yb - ya, -dz)), hw = B.half, parts: Part[] = [{ c: V(), h: V(hw, 0.45, len), layer: L.CONCRETE, tint: [0.92, 0.9, 0.88], topLayer: L.ROAD }];
    for (const s of [-1, 1]) {
      parts.push({ c: V(s * hw, 0.95, 0), h: V(0.09, 0.08, len), layer: L.STEEL, tint: RED }, { c: V(s * hw, 0.55, 0), h: V(0.05, 0.05, len), layer: L.STEEL, tint: RED }, { c: V(s * hw, -0.5, 0), h: V(0.28, 0.3, len), layer: L.STEEL, tint: RED }, { c: V(s * hw, -3.4, 0), h: V(0.28, 0.3, len), layer: L.STEEL, tint: RED });
      for (const e of [-1, 0, 1]) parts.push({ c: V(s * hw, 0.6, e * len * 0.66), h: V(0.1, 0.42, 0.1), layer: L.STEEL, tint: RED }); const dq = new Quaternion().setFromAxisAngle(X, (i % 2 ? 1 : -1) * Math.atan2(2.9, len * 2)); parts.push({ c: V(s * hw, -1.95, 0), h: V(0.16, 0.16, Math.hypot(1.45, len)), q: dq, layer: L.STEEL, tint: RED });
      // Hanger and its length of main cable go down with the deck they carry
      const ca = cable(za), cb = cable(zb), cl = Math.hypot(dz, cb - ca) / 2 + 0.1, iq = q.clone().invert(), cq = iq.clone().multiply(new Quaternion().setFromAxisAngle(X, Math.atan2(cb - ca, -dz))), cc = V(s * (hw + 1.1), (ca + cb) / 2 - (ya + yb) / 2, 0).applyQuaternion(iq); parts.push({ c: cc, h: V(0.34, 0.34, cl), q: cq, layer: L.STEEL, tint: [1.15, 0.38, 0.22] });
      const hh = (cable(zc) - deckY(zc)) / 2; if (hh > 1) parts.push({ c: V(s * (hw + 0.6), hh, 0).applyQuaternion(iq), h: V(0.07, hh, 0.07), q: iq, layer: L.STEEL, tint: [0.8, 0.3, 0.2] });
    }
    parts.push({ c: V(0, -3.4, 0), h: V(hw, 0.22, 0.25), layer: L.STEEL, tint: RED });
    const tower = B.towers.map((z, k) => [Math.abs(z - zc), k]).sort((a, b) => a[0] - b[0])[0], needs = tower[0] < 150 ? towerIds[tower[1]].slice(0, 6) : [];
    if (i % 3 === 1 && (ya < 16 || zc < -950) && ya > 5) { const pb = H(0, zc); parts.push({ c: V(0, -(ya - pb) / 2 - 0.4, 0).applyQuaternion(q.clone().invert()), h: V(hw * 0.7, (ya - pb) / 2, 1.2), q: q.clone().invert(), layer: L.CONCRETE, tint: [0.88, 0.86, 0.82] }); }
    prev = piece(dm[Math.floor((i / n) * 3)], 'bridge', V(0, (ya + yb) / 2 - 0.42, zc), V(hw, 0.48, len), q, parts, 9e5, 'concrete', needs);
    if (i > 3 && i < n - 2 && r.chance(0.62)) { const s = r.pick([-1, 1]), k = r.pick(['sedan', 'suv', 'pickup', 'van', 'sedan', 'truck', 'bus']); prop(k, s * 4.4, zc, s > 0 ? 0 : Math.PI, r.int(0, 11), deckY(zc) + 0.12); }
  } void prev;
  ribbon(0, B.z1 - 1, 0, -1032, 16, L.ROAD, 0.1);

  // ---- A footbridge over the avenue, and the tram line ---------------------------------------
  {
    const { x, z } = FOOTBRIDGE, TEAL: RGB = [0.13, 0.42, 0.42], PALE: RGB = [0.95, 0.94, 0.9], m = chunkAt(x + 1, z), y = FOOTBRIDGE.y, ends: number[] = []; out.props = out.props.filter((p) => !(Math.abs(Math.abs(p.x - x) - 9.2) < 3 && Math.abs(p.z - z) < 4.5)); const rails = (hx: number, hz: number): Part[] => [-1, 1].flatMap((k) => [{ c: V(0, 1.1, k * (hz - 0.06)), h: V(hx, 0.05, 0.05), layer: L.PLASTER, tint: TEAL }, { c: V(0, 0.62, k * (hz - 0.06)), h: V(hx, 0.34, 0.025), layer: L.PLASTER, tint: PALE }, { c: V(0, -0.55, k * (hz - 0.18)), h: V(hx, 0.3, 0.16), layer: L.PLASTER, tint: TEAL }, ...Array.from({ length: Math.round(hx / 1.2) + 1 }, (_, i, n = Math.round(hx / 1.2)) => ({ c: V(-hx + 0.06 + (i / n) * (hx * 2 - 0.12), 0.68, k * (hz - 0.06)), h: V(0.06, 0.46, 0.06), layer: L.PLASTER, tint: TEAL }))]);
    for (const s of [-1, 1]) {
      const tx = x + s * 9.2, steps: Part[] = []; const rise = y - 0.3, run = 5.04, tilt = new Quaternion().setFromAxisAngle(X, -Math.atan2(rise, run)); for (let i = 0; i < 12; i++) steps.push({ c: V(0, -y / 2 + 0.35 + ((i + 0.5) * rise) / 12, -1.7 - (11 - i) * 0.42), h: V(1.1, 0.12, 0.24), layer: L.CONCRETE, tint: PALE });
      for (const k of [-1, 1]) for (const up of [0, 1.1]) steps.push({ c: V(k * 1.12, up + 0.05, -1.5 - run / 2), h: V(0.05, up ? 0.04 : 0.24, Math.hypot(rise, run) / 2), q: tilt, layer: L.PLASTER, tint: TEAL });
      const t = piece(m, 'footbridge', V(tx, y / 2 - 0.35, z), V(1.2, y / 2 - 0.35, 1.5), ID.clone(), [{ c: V(), h: V(1.2, y / 2 - 0.35, 1.5), layer: L.CONCRETE, tint: PALE }, { c: V(0, y / 2 - 1.2, 0), h: V(1.26, 0.28, 1.56), layer: L.PLASTER, tint: TEAL }, ...steps], 9e5, 'concrete', []);
      ends.push(piece(m, 'footbridge', V(x + s * 7.9, y - 0.35, z), V(2.6, 0.35, 1.9), ID.clone(), [{ c: V(), h: V(2.6, 0.35, 1.9), layer: L.CONCRETE, tint: PALE }, ...rails(2.6, 1.9), { c: V(s * 2.56, 0.85, 0), h: V(0.05, 0.5, 1.8), layer: L.PLASTER, tint: TEAL }], 5e5, 'concrete', [t]));
    }
    piece(m, 'footbridge', V(x, y - 0.35, z), V(5.28, 0.35, 1.9), ID.clone(), [{ c: V(), h: V(5.28, 0.35, 1.9), layer: L.CONCRETE, tint: PALE }, ...rails(5.28, 1.9)], 5e5, 'concrete', ends);
    for (let a = -TRAM.end; a < TRAM.end; a += 15) { const ch = chunkAt(TRAM.x, a + 7.5), c = out.chunks[ch], lay = ([q]: [number, number]) => out.beds.push([ch, q + 4, [q, q + 1, q + 2, q + 3]]); lay(c.box(TRAM.x, -0.1, a + 7.5, 1.95, 0.122, 15, L.CONCRETE, [0.5, 0.5, 0.5])); for (const k of [-1, 1]) lay(c.box(TRAM.x + k * 0.72, -0.1, a + 7.5, 0.075, 0.15, 15, L.STEEL, [1.25, 1.25, 1.3])); }
  }

  // ---- The headland: redwoods and a cabin ----------------------------------------------------
  for (let i = 0, k = 0; k < 250 && i < 2400; i++) {
    const x = r.range(-385, 385), z = r.range(-1378, -1000); if (Math.hypot(x, z + 1010) < 36 || Math.hypot(x - 70, z + 1200) < 28 || Math.abs(x - trailX(z)) < 7 || onRoad(x, z) || H(x, z) < 12 || t.normal(x, z).y < 0.74) continue;
    k++; put('redwood', x, z, r.range(0, 6), undefined, -0.4); if (r.chance(0.5)) put('fern', x + r.range(-4, 4), z + r.range(-4, 4), r.range(0, 6)); if (r.chance(0.12)) put('boulder', x + 4, z + 3, r.range(0, 6), 1); if (r.chance(0.07)) put('log', x + 5, z, r.range(0, 6));
  }
  build({ kind: 'building', x: 70, z: -1208, nx: 3, nz: 2, ny: 1, bw: 4, bd: 4.4, fh: 3.1, ground: L.SIDING_WIN, body: L.SIDING_WIN, side: L.SIDING_WIN, door: { side: 0, layer: L.SIDING_DOOR }, tint: [0.62, 0.44, 0.3], material: 'wood', roof: 'gable', core: false, name: 'house' });
  put('pickup', 58, -1194, 0.7, 8); put('bbq', 79, -1200); put('bench', 72, -1200, 0); for (let i = 0; i < 5; i++) put('crate', 60 + i * 1.2, -1206, 0.1 * i); put('log', 84, -1192, 1.2); put('log', 85, -1189.5, 1.25);

  // ---- The desert: road, ghost town, arches, base --------------------------------------------
  ribbon(368, 0, BASE.x - BASE.hx, 0, 14, L.ROAD);
  for (const [x, z, k] of [[452, 17, 0], [470, 18, 1], [490, 17, 0], [455, -18, 1], [476, -17, 0], [498, -18, 1]]) build({ kind: 'building', x, z, nx: 3, nz: 2, ny: 1 + k, bw: 4, bd: 4.4, fh: 3.3, ground: k ? L.STUCCO_WIN : L.SIDING_WIN, body: L.STUCCO_WIN, side: L.STUCCO, door: { side: z > 0 ? 2 : 0, layer: L.SIDING_DOOR }, tint: k ? [1.05, 0.9, 0.75] : [0.86, 0.78, 0.66], material: k ? 'brick' : 'wood', roof: k ? 'flat' : 'gable', core: false, name: 'house' });
  put('pickup', 463, 6, 0.4, 6); put('barrel', 482, 9, 0, 1); put('barrel', 483, 9.6, 0, 1); put('watertower', 512, 26);
  const rm = mesh(), rock = (x: number, y: number, z: number, hx: number, hy: number, hz: number, q: Quaternion, needs: number[], hp = 1.5e6) => { const v = r.range(0.92, 1.1); return piece(rm, 'rock', V(x, y, z), V(hx * 0.9, hy * 0.92, hz * 0.9), q, [{ c: V(), h: V(hx, hy, hz), layer: L.REDROCK, tint: [1.1 * v, 1.02 * v, 0.96 * v], rock: true }], hp, 'dirt', needs); };
  const arch = (x: number, z: number, yaw: number, R: number, tall: number, thick: number) => {
    const g = H(x, z) - 2, m = 11, Yq = new Quaternion().setFromAxisAngle(UP, yaw), ids: number[] = [], at = (k: number) => { const a = Math.PI * (k / (m - 1)); return V(Math.cos(a) * R, Math.sin(a) * tall, 0); };
    for (let k = 0; k < m; k++) { const p = at(k), a = at(Math.max(0, k - 0.5)), b = at(Math.min(m - 1, k + 0.5)), d = b.clone().sub(a), w = thick * (1.35 - 0.55 * Math.sin((k / (m - 1)) * Math.PI)); const lp = p.applyQuaternion(Yq); ids.push(rock(x + lp.x, g + lp.y, z + lp.z, w, d.length() * 0.66 + thick * 0.25, w * 1.1, Yq.clone().multiply(new Quaternion().setFromUnitVectors(UP, d.normalize())), [], 1.7e6)); }
    ids.forEach((id, k) => { if (k > 0 && k < m - 1) pieces[id].needs = k === (m - 1) / 2 ? [ids[k - 1], ids[k + 1]] : k < m / 2 ? [ids[k - 1], ids[k + 1]] : [ids[k + 1], ids[k - 1]]; });
  };
  arch(600, -66, 0.35, 27, 34, 4.6); arch(604, -84, -0.55, 22, 25, 4); arch(738, -168, 0.1, 15, 22, 3); arch(560, 120, 1.1, 20, 26, 3.8);
  for (let i = 0; i < 16; i++) { const x = r.range(440, 1080), z = r.range(-330, 330); if (Math.abs(z) < 26 || onRoad(x, z, 26) || (Math.abs(x - BASE.x) < 165 && Math.abs(z - BASE.z) < 160) || H(x, z) > 14 || [[600, -72], [738, -168], [560, 120]].some(([a, b]) => Math.hypot(x - a, z - b) < 48)) continue; let y = H(x, z) - 1, w = r.range(3, 5.4), last: number[] = []; const lv = r.int(3, 5); for (let k = 0; k < lv; k++) { const hh = r.range(2.6, 4.4), cap = k === lv - 1; last = [rock(x + r.range(-0.6, 0.6), y + hh, z + r.range(-0.6, 0.6), cap ? w * 1.7 : w, cap ? hh * 0.7 : hh, cap ? w * 1.6 : w, new Quaternion().setFromAxisAngle(UP, r.range(0, 3)), last, 7e5)]; y += hh * 1.75; w *= 0.84; } }
  for (let i = 0; i < 70; i++) { const x = r.range(405, 1090), z = r.range(-330, 330); if (Math.abs(z) < 12 || onRoad(x, z) || (Math.abs(x - BASE.x) < 140 && Math.abs(z - BASE.z) < 135) || t.normal(x, z).y < 0.86) continue; put(r.pick(['cactus', 'cactus', 'shrub', 'shrub', 'shrub', 'boulder']), x, z, r.range(0, 6), 0); }
  // Base apron
  const b0 = BASE.x - BASE.hx, b1 = BASE.x + BASE.hx, c0 = BASE.z - BASE.hz, c1 = BASE.z + BASE.hz;
  for (let x = b0; x < b1 - 1; x += 13.5) for (let z = c0 + 6; z < c1 - 6; z += 13.25) if (x < b0 + 210) { const ch = chunkAt(x, z); out.beds.push([ch, out.chunks[ch].quad(V(x, BASE.y + 0.07, z + 13.25), X, nZ, UP, 13.5, 13.25, [0, 0, 2.2, 2.2], L.BUNKER, [0.95, 0.93, 0.9])]); }
  ribbon(b0 + 222, c1 - 4, b0 + 222, c0 + 4, 24, L.ROAD, 0.09, 14);
  const S = (o: Partial<StructureSpec> & Pick<StructureSpec, 'x' | 'z' | 'nx' | 'nz' | 'ny' | 'bw' | 'bd' | 'fh'>) => build({ kind: 'building', ground: L.BUNKER, body: L.BUNKER, side: L.BUNKER, tint: TAN, material: 'concrete', roof: 'flat', core: false, name: 'base', ...o });
  for (const z of [-22, 30, 82]) S({ x: b0 + 168, z, nx: 5, nz: 6, ny: 2, bw: 6, bd: 6, fh: 6, ground: L.METAL, body: L.METAL_WIN, side: L.METAL_WIN, door: { side: 1, layer: L.ROLLDOOR, every: 2 }, tint: [0.98, 0.92, 0.76], material: 'metal', name: 'warehouse' });
  S({ x: b0 + 82, z: BASE.z, nx: 7, nz: 5, ny: 4, bw: 4, bd: 4, fh: 3.7, ground: L.BUNKER, body: L.OFFICE, side: L.OFFICE, core: true, door: { side: 3, layer: L.ROLLDOOR, every: 3 } });
  for (const z of [-32, 130, 152]) for (const x of [40, 62, 84]) S({ x: b0 + x, z: z + (z < 0 ? 0 : 6), nx: 4, nz: 2, ny: 1, bw: 4, bd: 5, fh: 3.2, ground: L.SIDING_WIN, body: L.SIDING_WIN, side: L.SIDING_WIN, tint: [0.86, 0.84, 0.62], material: 'wood', roof: 'gable', name: 'house' });
  for (const [x, z] of [[14, c0 + 14], [14, c1 - 14], [256, c0 + 14], [256, c1 - 14]]) { S({ x: b0 + x, z, nx: 1, nz: 1, ny: 3, bw: 5, bd: 5, fh: 4.2, skeleton: 0.6 }); }
  for (const [x, z] of [[30, 34], [30, 86], [118, 14], [118, 106]]) S({ x: b0 + x, z, nx: 3, nz: 2, ny: 1, bw: 4, bd: 5, fh: 3.4 });
  const wall = (x0: number, z0: number, x1: number, z1: number) => { const l = Math.hypot(x1 - x0, z1 - z0), k = Math.floor(l / 3.1); for (let i = 0; i < k; i++) { const f = (i + 0.5) / k, x = x0 + (x1 - x0) * f, z = z0 + (z1 - z0) * f; if (Math.abs(z) < 10 && x < b0 + 4) continue; put('twall', x, z, Math.abs(x1 - x0) > Math.abs(z1 - z0) ? 0 : Math.PI / 2); } };
  wall(b0, c0 + 4, b0, c1 - 4); wall(b0, c0 + 4, b0 + 200, c0 + 4); wall(b0, c1 - 4, b0 + 200, c1 - 4);
  for (let i = 0; i < 5; i++) { put('jeep', b0 + 46 + i * 6, 62, 0, 0); put('container', b0 + 118 + (i % 3) * 3, 46 + Math.floor(i / 3) * 7, 0, 7); } for (const [x, z] of [[24, 12], [24, -14]]) put('barrier', b0 + x, z); put('truck', b0 + 48, 20, 1.57, 5); put('truck', b0 + 60, 20, 1.57, 5);
  put('tank', b0 + 118, 132); put('tank', b0 + 126, 132); for (let i = 0; i < 12; i++) put('barrel', b0 + 112 + (i % 6) * 0.8, 124 + Math.floor(i / 6) * 0.8, 0, 1);
  for (const z of [-30, 26, 80]) put('jet', b0 + 205, z, Math.PI / 2, 0); for (let i = 0; i < 14; i++) put('crate', b0 + 140 + (i % 5) * 1.3, 4 + Math.floor(i / 5) * 1.3, 0);
  put('radar', b0 + 82, BASE.z + 32); for (let i = 0; i < 8; i++) put('floodlight', b0 + 20 + i * 24, c0 + 12, Math.PI);
}
