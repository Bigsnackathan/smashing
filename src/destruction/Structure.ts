import { Vector3 } from 'three';
import { Rng, V, clamp, hash2, type Mat } from '../core/util';
import type { QuadMesh, RGB } from '../render/GeoWriter';
import type { Range } from '../render/ShardMesh';
import type { Collider } from '../physics/PhysicsSystem';
import { L } from '../render/TextureLab';
import type { Shard } from 'physx-1';
import type { Fitting, Pane } from './Fixtures';
import { cooler, dress, parapet, roofGear } from './Facade';

export interface StructureSpec {
  kind: 'building' | 'highway'; name: string;
  x: number; y: number; z: number;
  nx: number; nz: number; ny: number;      // bays and floors
  bw: number; bd: number; fh: number;      // bay width (x), bay depth (z), floor height
  ground: number; body: number; side: number;
  door?: { side: number; layer: number; every?: number };
  tint: RGB; material: Mat;
  roof: 'flat' | 'gable' | 'deck';
  core: boolean;
  /** Bare frame: walls are only columns of this width. */
  skeleton?: number;
}

/** A structure as sent from the worker; its geometry is already in the sector's mesh. */
export interface StructureData { id: number; spec: StructureSpec; quad0: number; quad1: number; roofQuad0: number; extras: Extra[]; pillars: [number, number][]; trims: [number, { q: number; n: number; kind: string }][]; fine: [number, number][]; fine0: number; fine1: number; above: number }

/** Something built onto the outside of a structure: it stands as long as the wall or floor plate beneath it does. */
export interface Extra {
  q: number; n: number; kind: 'parapet' | 'belt' | 'unit' | 'rail' | 'soffit' | 'gable' | 'stack';
  /** Centre of the foot, and size. */
  box: [number, number, number, number, number, number]; layer: number; tint: RGB; side: number;
  /** Segments that have already fallen, once the first has. */
  lost?: boolean[]; range?: Range | null; gone?: boolean; /** Its small parts, if it has any. */ part?: number;
}
export type PanelState = 'intact' | 'glassless' | 'fractured' | 'gone';

/** A flat structural element (wall bay, floor plate, roof plate) that can be fractured. */
export interface Panel {
  s: Structure; kind: 'wall' | 'slab'; floor: number; side: number; bay: number;
  o: Vector3; u: Vector3; v: Vector3; n: Vector3; w: number; h: number; t: number;
  layer: number; inner: number; uvw: number; uvh: number; rnd: number;
  quad: number; state: PanelState; frac: number;
  shards: Shard[] | null; range: Range | null; rebar?: Range | null; cols: Collider[];
  /** Painted damage: cracks (bits 0-1), soot (2-3), lights out (4). */
  wound: number;
  /** Its window is about to go. */
  due?: boolean;
  /** Pieces that have broken free and are about to leave. */
  going?: number;
  /** What is mounted on it, once it has begun to break; its windows that are still whole; those that are not, one bit each. */
  fittings?: Fitting[]; panes?: Pane[]; broken?: number;
}

export interface Slab { y: number; panels: Panel[]; split: boolean; whole: Range | null; col: Collider | null }

export const SIDES = [
  { n: V(0, 0, 1), u: V(1, 0, 0) }, { n: V(1, 0, 0), u: V(0, 0, -1) }, { n: V(0, 0, -1), u: V(-1, 0, 0) }, { n: V(-1, 0, 0), u: V(0, 0, 1) },
];
export const Y = V(0, 1, 0);

export class Structure {
  readonly w: number; readonly d: number; readonly height: number;
  above: Structure | null = null; below: Structure | null = null;
  /** First facade quad in the chunk mesh; facade quads are ordered floor, side, bay. */
  quad0 = 0; roofQuad0 = 0; extras: Extra[] = []; pillars: [number, number][] = [];
  /** Things bolted to a wall bay (floor * 1000 + side * 100 + bay): they leave with it. */
  trims = new Map<number, { q: number; n: number; kind: string }>();
  /** The group of small parts on each bay, same keys: they leave with it too. */
  fine = new Map<number, number>(); fine0 = 0; fine1 = 0;
  gx = 1; gz = 1;                                 // floor-plate grid
  active = false;
  walls: Panel[][][] = [];                        // [floor][side][bay]
  slabs: Slab[] = [];                             // index = level, ny = roof
  gables: Collider[] = [];
  strips: (Collider | null)[][] = [];             // [floor][side]
  solid: Collider | null = null;                  // one box while untouched
  coreCol: Collider | null = null; coreRange: Range | null = null; core: number[] = [];
  innerRanges: (Range | null)[] = [];
  top: number;                                    // standing floors
  failing = 0; /** How long the failure was going to take. */ failFor = 0; failFloor = -1; lean = new Vector3();
  damageTonnes = 0; byPlayer = false; roofGone = false; dark = false; furnished = new Set<number>();
  readonly gableH: number;

  constructor(readonly id: number, readonly spec: StructureSpec, readonly chunk: number) {
    this.w = spec.nx * spec.bw; this.d = spec.nz * spec.bd; this.height = spec.ny * spec.fh; this.top = spec.ny;
    this.gx = Math.max(1, Math.round(this.w / 7)); this.gz = Math.max(1, Math.round(this.d / 7));
    this.gableH = spec.roof === 'gable' ? this.d * 0.32 : 0;
  }
  /** One past the last quad this structure owns in its chunk. */
  quad1 = 0;
  data(): StructureData { return { id: this.id, spec: this.spec, quad0: this.quad0, quad1: this.quad1, roofQuad0: this.roofQuad0, extras: this.extras, pillars: this.pillars, trims: [...this.trims], fine: [...this.fine], fine0: this.fine0, fine1: this.fine1, above: this.above ? this.above.id - this.id : 0 }; }
  static revive(d: StructureData, chunk: number) { const s = new Structure(d.id, d.spec, chunk); s.quad0 = d.quad0; s.quad1 = d.quad1; s.roofQuad0 = d.roofQuad0; s.extras = d.extras; s.pillars = d.pillars; s.trims = new Map(d.trims); s.fine = new Map(d.fine); s.fine0 = d.fine0; s.fine1 = d.fine1; return s; }
  bays(side: number) { return side % 2 ? this.spec.nz : this.spec.nx; }
  bayWidth(side: number) { return side % 2 ? this.spec.bd : this.spec.bw; }
  /** Outward distance from the centre to a side. */
  reach(side: number) { return side % 2 ? this.w / 2 : this.d / 2; }
  get tonnes() { return (this.w * this.d * this.height * 0.16) | 0; }
  /** How many pieces an extra can lose one by one. */
  segments(e: Extra) { return e.kind === 'parapet' || e.kind === 'belt' ? this.bays(e.side) : e.kind === 'rail' ? this.gx : 1; }
  /** How much of what carries segment i (counted along the positive axis) is still there. */
  support(e: Extra, i: number): number {
    const top = this.spec.ny - 1, roof = this.slabs[this.spec.ny], cell = (x: number, z: number) => { if (this.top < this.spec.ny) return 0; if (!roof?.split) return 1; return roof.panels[clamp(Math.floor((this.d / 2 - (z - this.spec.z)) / (this.d / this.gz)), 0, this.gz - 1) * this.gx + clamp(Math.floor((x - this.spec.x + this.w / 2) / (this.w / this.gx)), 0, this.gx - 1)].frac; };
    if (e.kind === 'rail') return this.top < this.spec.ny ? 0 : roof?.split ? roof.panels[(e.side === 0 ? 0 : this.gz - 1) * this.gx + i].frac : 1;
    if (e.kind === 'unit') return cell(e.box[0], e.box[2]); if (e.kind !== 'parapet' && e.kind !== 'belt') return this.top < this.spec.ny ? 0 : 1;
    const n = this.bays(e.side), b = e.side === 0 || e.side === 3 ? i : n - 1 - i, f = (l: number) => (l < this.top ? this.walls[l]?.[e.side]?.[b]?.frac ?? 1 : 0); return e.kind === 'belt' ? Math.min(f(0), f(1)) : f(top);
  }
  /** Foot centre and size of a run of segments. */
  stretch(e: Extra, a: number, b: number): Extra['box'] { const n = this.segments(e), [x, y, z, sx, sy, sz] = e.box; if (n === 1) return e.box; const alongX = sx > sz, len = alongX ? sx : sz, m = (a + b) / 2 / n - 0.5, l = (len * (b - a)) / n; return alongX ? [x + m * len, y, z, l, sy, sz] : [x, y, z + m * len, sx, sy, l]; }
  contains(p: Vector3, m = 0) {
    const s = this.spec;
    return Math.abs(p.x - s.x) < this.w / 2 + m && Math.abs(p.z - s.z) < this.d / 2 + m && p.y > s.y - m && p.y < s.y + this.top * s.fh + this.gableH + m;
  }

  wallPanel(floor: number, side: number, bay: number): Panel {
    const s = this.spec, { n, u } = SIDES[side], bw = this.bayWidth(side), nb = this.bays(side);
    const o = V(s.x, s.y + floor * s.fh, s.z).addScaledVector(n, this.reach(side)).addScaledVector(u, bay * bw - (nb * bw) / 2);
    let layer = floor === 0 ? s.ground : side % 2 ? s.side : s.body;
    if (s.door && floor === 0 && side === s.door.side && (s.door.every ? bay % s.door.every === 1 : bay === 0)) layer = s.door.layer;
    let w = bw;
    if (s.roof === 'deck') {
      // Highway spans stand on four corner pillars, one per side index.
      const a = side === 0 || side === 1 ? 1 : -1, k = side === 0 || side === 3 ? 1 : -1, p = 1.3;
      o.set(s.x + a * (this.w / 2 - 0.8), 0, s.z + k * (this.d / 2 - 0.7)).addScaledVector(n, p / 2).addScaledVector(u, -p / 2);
      return { s: this, kind: 'wall', floor, side, bay, o, u, v: Y, n, w: p, h: s.fh - 0.8, t: p, layer: L.CONCRETE, inner: L.CONCRETE, uvw: 0.3, uvh: 1.8, rnd: 0, quad: -1, state: 'intact', frac: 1, shards: null, range: null, cols: [], wound: 0 };
    }
    if (s.skeleton) { o.addScaledVector(u, bay === nb - 1 && nb > 1 ? bw - s.skeleton : 0); w = nb === 1 ? bw : s.skeleton; }
    const inner = s.material === 'wood' ? L.WOOD : s.skeleton ? L.CONCRETE : L.PLASTER;
    const scale = s.skeleton ? 4 : 0;
    return {
      s: this, kind: 'wall', floor, side, bay, o, u, v: Y, n, w, h: s.fh, t: s.skeleton ? s.skeleton : s.material === 'wood' ? 0.2 : s.material === 'metal' ? 0.16 : 0.34,
      layer, inner, uvw: scale ? w / scale : 1, uvh: scale ? s.fh / scale : 1, rnd: hash2(this.id * 3.1 + side, floor * 7.7 + bay), quad: -1, state: 'intact', frac: 1, shards: null, range: null, cols: [], wound: 0,
    };
  }
  slabPanel(level: number, ix: number, iz: number): Panel {
    const s = this.spec, w = this.w / this.gx, h = this.d / this.gz, roof = level === s.ny;
    const o = V(s.x - this.w / 2 + ix * w, s.y + level * s.fh + (roof ? 0 : 0.02), s.z + this.d / 2 - iz * h);
    const deck = s.roof === 'deck';
    return {
      s: this, kind: 'slab', floor: level, side: -1, bay: iz * this.gx + ix, o, u: SIDES[0].u, v: SIDES[2].n, n: Y, w, h, t: s.material === 'wood' ? 0.24 : deck ? 0.7 : 0.38,
      layer: roof ? (deck ? L.ASPHALT : s.material === 'metal' ? L.METAL : L.ROOF) : s.material === 'wood' ? L.WOOD : s.skeleton ? L.CONCRETE : level === 0 && s.y === 0 ? L.FLOOR : L.CARPET, inner: s.material === 'wood' ? L.WOOD : L.CONCRETE,
      uvw: w / 5, uvh: h / 5, rnd: 0.5, quad: -1, state: 'intact', frac: 1, shards: null, range: null, cols: [], wound: 0,
    };
  }

  /** Emits the undamaged look: two triangles per bay, detail comes from the texture array and shader. */
  buildIntact(m: QuadMesh, rng: Rng) {
    const s = this.spec;
    this.quad0 = m.quads; this.fine0 = m.fine.parts.length / 8;
    for (let f = 0; f < s.ny; f++) for (let side = 0; side < 4; side++) for (let b = 0; b < this.bays(side); b++) {
      const p = this.wallPanel(f, side, b);
      if (s.roof === 'deck') { m.quad(p.o, p.u, p.v, p.n, 0, 0, [0, 0, 1, 1], p.layer, s.tint); continue; }
      m.quad(p.o, p.u, p.v, p.n, p.w, p.h, [0, 0, p.uvw, p.uvh], p.layer, s.tint, p.rnd, f === 0 && s.y === 0 ? 0.72 : 0.94);
    }
    this.roofQuad0 = m.quads;
    for (let iz = 0; iz < this.gz; iz++) for (let ix = 0; ix < this.gx; ix++) {
      const p = this.slabPanel(s.ny, ix, iz);
      if (s.roof === 'deck') { const v0 = 1 - (iz + 1) / this.gz; m.quad(p.o.clone().add(V(0, 0, -p.h)), V(0, 0, 1), V(1, 0, 0), Y, p.h, p.w, [v0, (2 * ix) / this.gx, v0 + 1 / this.gz, (2 * (ix + 1)) / this.gx], L.ROAD, [1.1, 1.1, 1.1]); }
      else m.quad(p.o, p.u, p.v, p.n, p.w, p.h, [0, 0, p.uvw, p.uvh], p.layer, [1, 1, 1]);
    }
    const H = s.y + this.height, put = (kind: Extra['kind'], at: [number, number, number], size: [number, number, number], layer: number, tint: RGB, build: () => void, near?: (f: QuadMesh) => void) => { const q = m.quads, f = m.fine, k = f.quads; build(); near?.(f); this.extras.push({ q, n: m.quads - q, kind, side: -1, box: [...at, ...size], layer, tint, part: f.quads > k ? f.part(k, at[0], at[1] + size[1] / 2, at[2], 0, 0, 125) : undefined }); }, box = (kind: Extra['kind'], side: number, ...a: Parameters<QuadMesh['box']>) => { const [q, n] = m.box(...a); this.extras.push({ q, n, kind, side, box: [a[0], a[1], a[2], a[3], a[4], a[5]], layer: a[6], tint: a[7] }); };
    if (s.roof === 'flat' && !s.skeleton) {
      const c: RGB = s.material === 'glass' ? [0.7, 0.75, 0.8] : [0.95, 0.92, 0.86], t = 0.35, ph = s.ny > 8 ? 1.1 : 0.8;
      const grand = s.material !== 'glass' && s.material !== 'metal' && s.ny > 2 && !this.above, edge = (side: number, x: number, z: number, sx: number, sz: number) => { const q = m.quads; parapet(m, side, x, H, z, side % 2 ? sz : sx, ph, t, L.CONCRETE, c, grand); this.extras.push({ q, n: m.quads - q, kind: 'parapet', side, box: [x, H, z, sx, ph, sz], layer: L.CONCRETE, tint: c }); };
      edge(0, s.x, s.z + this.d / 2 - t / 2 + 0.08, this.w + 0.3, t); edge(2, s.x, s.z - this.d / 2 + t / 2 - 0.08, this.w + 0.3, t); edge(1, s.x + this.w / 2 - t / 2 + 0.08, s.z, t, this.d - 0.4); edge(3, s.x - this.w / 2 + t / 2 - 0.08, s.z, t, this.d - 0.4);
      // Belt course above the ground floor
      if (s.y === 0 && s.ny > 2 && s.material !== 'glass') for (const side of [0, 1, 2, 3]) {
        const { n } = SIDES[side], r = this.reach(side) + 0.09, len = side % 2 ? this.d : this.w;
        box('belt', side, s.x + n.x * r, s.fh - 0.1, s.z + n.z * r, side % 2 ? 0.28 : len + 0.4, 0.3, side % 2 ? len + 0.4 : 0.28, L.CONCRETE, c);
      }
      const k = Math.max(1, Math.round((this.w * this.d) / 140));
      for (let i = 0; i < k; i++) {
        const sx = rng.range(1.6, 3.2), sz = rng.range(1.4, 2.6);
        const x = s.x + rng.range(-0.36, 0.36) * this.w, z = s.z + rng.range(-0.36, 0.36) * this.d, sy = rng.range(1, 2.2); put('unit', [x, H, z], [sx, sy, sz], L.METAL, [0.95, 0.97, 1], () => cooler(m, true, x, H, z, sx, sy, sz), (f) => cooler(f, false, x, H, z, sx, sy, sz));
      }
      roofGear(this, m, put);
      if (s.core && !this.above) box('unit', -1, s.x, H, s.z, this.w * 0.3, 3.2, this.d * 0.3, L.CONCRETE, [0.9, 0.9, 0.9]);
    } else if (s.roof === 'gable') {
      const hw = this.w / 2 + 0.45, hd = this.d / 2 + 0.5, len = Math.hypot(hd, this.gableH), q0 = m.quads;
      for (const k of [1, -1]) {
        const v = V(0, this.gableH, -k * hd).normalize(), u = V(k, 0, 0), n = u.clone().cross(v).normalize();
        m.quad(V(s.x - k * hw, H - 0.05, s.z + k * hd), u, v, n, hw * 2, len, [0, 0, hw * 0.55, len * 0.28], L.SHINGLE, [1.1, 1.05, 1]);
        // Gable end: a quad with one collapsed edge
        const gx = s.x + k * (this.w / 2 - 0.02);
        m.quad(V(gx, H, s.z + k * this.d / 2), V(0, 0, -k), Y, V(k, 0, 0), this.d, 0.001, [0, 0, 1, 0], L.STUCCO, s.tint);
        const i = m.quads * 12 - 6;
        m.pos[i + 1] = m.pos[i + 4] = H + this.gableH * 0.93; m.pos[i + 2] = m.pos[i + 5] = s.z;
      }
      this.extras.push({ q: q0, n: m.quads - q0, kind: 'gable', side: -1, box: [s.x, H, s.z, this.w, this.gableH, this.d], layer: L.SHINGLE, tint: [1, 1, 1] });
      box('stack', -1, s.x + this.w * 0.25, H + this.gableH * 0.3, s.z + this.d * 0.2, 0.8, this.gableH, 0.8, L.BRICK, [1, 1, 1]);
    } else if (s.roof === 'deck') {
      for (const k of [1, -1]) box('rail', k > 0 ? 0 : 2, s.x, H, s.z + k * (this.d / 2 - 0.2), this.w, 0.95, 0.32, L.CONCRETE, [1, 1, 1]);
      for (const k of [1, -1]) box('rail', k > 0 ? 0 : 2, s.x, H - 0.8, s.z + k * (this.d / 2 - 0.4), this.w, 0.8, 0.8, L.CONCRETE, [0.85, 0.85, 0.85]);
      for (const a of [1, -1]) for (const k of [1, -1]) this.pillars.push(m.box(s.x + a * (this.w / 2 - 0.8), 0, s.z + k * (this.d / 2 - 0.7), 1.3, H - 0.8, 1.3, L.CONCRETE, [0.92, 0.92, 0.92]));
      const q = m.quad(V(s.x - this.w / 2, H - 0.4, s.z - this.d / 2), V(1, 0, 0), V(0, 0, 1), V(0, -1, 0), this.w, this.d, [0, 0, this.w / 5, this.d / 5], L.CONCRETE, [0.7, 0.7, 0.7]);
      this.extras.push({ q, n: 1, kind: 'soffit', side: -1, box: [s.x, H - 0.4, s.z, this.w, 0, this.d], layer: L.CONCRETE, tint: [0.7, 0.7, 0.7] });
    }
  }
  /** Depth on the facades: bay windows, balconies, fire escapes, piers, awnings and air conditioners. */
  buildTrims(m: QuadMesh, rng: Rng) { this.trim(m, rng); dress(this, m); this.quad1 = m.quads; this.fine1 = m.fine.parts.length / 8; }
  private trim(m: QuadMesh, rng: Rng) {
    const s = this.spec; if (s.roof === 'deck' || s.skeleton) return;
    const block = (p: Panel, x0: number, y0: number, x1: number, y1: number, d0: number, d: number, layer: number, c: RGB, front = layer) => { // box on the wall, in panel space
      const at = (x: number, y: number, z: number) => p.o.clone().addScaledVector(p.u, x).addScaledVector(p.v, y).addScaledVector(p.n, z), nu = p.u.clone().negate(), nn = p.n.clone().negate(), D = d - d0, k = 0.25;
      m.quad(at(x0, y0, d), p.u, p.v, p.n, x1 - x0, y1 - y0, front === layer ? [0, 0, (x1 - x0) * k, (y1 - y0) * k] : [0, 0, 1, 1], front, c, p.rnd, 0.9);
      m.quad(at(x1, y0, d), nn, p.v, p.u, D, y1 - y0, [0, 0, D * k, (y1 - y0) * k], layer, c, 0, 0.8); m.quad(at(x0, y0, d0), p.n, p.v, nu, D, y1 - y0, [0, 0, D * k, (y1 - y0) * k], layer, c, 0, 0.8);
      m.quad(at(x0, y1, d), p.u, nn, p.v, x1 - x0, D, [0, 0, (x1 - x0) * k, D * k], layer, c); m.quad(at(x0, y0, d0), p.u, p.n, p.v.clone().negate(), x1 - x0, D, [0, 0, (x1 - x0) * k, D * k], layer, [c[0] * 0.55, c[1] * 0.55, c[2] * 0.55]);
    };
    const white: RGB = [1.15, 1.12, 1.05], iron: RGB = [0.22, 0.22, 0.24], vic = s.name === 'victorian', flats = !vic && s.roof === 'flat' && (s.material === 'brick' || s.body === L.STUCCO_WIN) && s.ny > 2 && s.ny < 14, tall = s.roof === 'flat' && s.ny > 6 && s.material !== 'glass' && s.material !== 'metal', esc = flats && rng.chance(0.6) ? rng.int(0, 3) : -1, bal = flats && esc < 0, piers = tall && rng.chance(0.75);
    for (let f = 0; f < s.ny; f++) for (let side = 0; side < 4; side++) for (let b = 0; b < this.bays(side); b++) {
      const p = this.wallPanel(f, side, b), q = m.quads; let kind = '';
      if (vic) { if (side % 2 === 0) { if (b === 1) { kind = 'bay'; block(p, 0.35, 0.25, p.w - 0.35, p.h - 0.1, 0, 0.85, L.STUCCO, s.tint, L.VICTORIAN); block(p, 0.22, p.h - 0.14, p.w - 0.22, p.h + 0.08, 0, 1, L.CONCRETE, white); } else { kind = 'trim'; block(p, 0, p.h - 0.2, p.w, p.h, 0, 0.22, L.CONCRETE, white); if (f === s.ny - 1) block(p, 0, p.h - 0.02, p.w, p.h + 0.3, 0, 0.5, L.CONCRETE, white); } } }
      else if (side === esc && b === 1 && f > 0) { kind = 'escape'; block(p, 0.1, 0.02, p.w - 0.1, 0.1, 0, 1.15, L.STEEL, iron); block(p, 0.1, 1.0, p.w - 0.1, 1.07, 1.1, 1.16, L.STEEL, iron); for (const x of [0.1, p.w / 2, p.w - 0.16]) block(p, x, 0.1, x + 0.06, 1.0, 1.1, 1.16, L.STEEL, iron); const n = p.n, r = Math.hypot(p.w - 1, p.h), dir = p.u.clone().multiplyScalar(f % 2 ? 1 : -1).multiplyScalar(p.w - 1).addScaledVector(p.v, -p.h).normalize(); m.quad(p.o.clone().addScaledVector(p.u, f % 2 ? 0.5 : p.w - 0.5).addScaledVector(n, 0.4).addScaledVector(p.v, 0.08), n, dir, n.clone().cross(dir).normalize(), 0.6, r, [0, 0, 0.2, 2], L.STEEL, iron); }
      else if (bal && f > 0 && b % 3 === 1 && side % 2 === 0) { kind = 'balcony'; block(p, 0.25, -0.02, p.w - 0.25, 0.14, 0, 1.25, L.CONCRETE, [0.95, 0.93, 0.88]); block(p, 0.25, 1.0, p.w - 0.25, 1.08, 1.18, 1.25, L.STEEL, iron); for (let x = 0.27; x < p.w - 0.25; x += (p.w - 0.55) / 5) m.quad(p.o.clone().addScaledVector(p.u, x).addScaledVector(p.n, 1.21).addScaledVector(p.v, 0.14), p.u, p.v, p.n, 0.05, 0.88, [0, 0, 0.1, 0.5], L.STEEL, iron); }
      else if (piers && f > 0 && b % 2 === 0) { kind = 'pier'; const c: RGB = [s.tint[0] * 0.95, s.tint[1] * 0.93, s.tint[2] * 0.9], a = p.o.clone().addScaledVector(p.n, 0.34).addScaledVector(p.u, -0.24); m.quad(a, p.u, p.v, p.n, 0.48, p.h, [0, 0, 0.12, 0.9], L.CONCRETE, c); m.quad(a.clone().addScaledVector(p.u, 0.48), p.n.clone().negate(), p.v, p.u, 0.34, p.h, [0, 0, 0.09, 0.9], L.CONCRETE, c); m.quad(p.o.clone().addScaledVector(p.u, -0.24), p.n, p.v, p.u.clone().negate(), 0.34, p.h, [0, 0, 0.09, 0.9], L.CONCRETE, c); if (f === s.ny - 1) block(p, -0.35, p.h - 0.25, p.w * 2 > this.bayWidth(side) * (this.bays(side) - b) ? p.w : p.w * 2 - 0.35, p.h + 0.05, 0, 0.5, L.CONCRETE, c); }
      else if (f === 0 && s.y === 0 && flats && side % 2 === 0 && rng.chance(0.4)) { kind = 'awning'; const v = p.v.clone().multiplyScalar(0.75).addScaledVector(p.n, -1.3).normalize(), c = rng.pick<RGB>([[1.1, 0.3, 0.24], [0.28, 0.6, 0.45], [0.3, 0.45, 0.8], [1.1, 0.85, 0.4]]); m.quad(p.o.clone().addScaledVector(p.v, 2.35).addScaledVector(p.n, 1.32), p.u, v, p.u.clone().cross(v).normalize(), p.w, 1.5, [0, 0, 1, 0.4], L.PLASTER, c); m.quad(p.o.clone().addScaledVector(p.v, 2.1).addScaledVector(p.n, 1.32), p.u, p.v, p.n, p.w, 0.26, [0, 0, 1, 0.1], L.PLASTER, [c[0] * 0.8, c[1] * 0.8, c[2] * 0.8]); }
      else if (f > 0 && (flats || s.name === 'house') && rng.chance(0.13)) { kind = 'ac'; const x = p.w * rng.range(0.25, 0.6); block(p, x, 0.75, x + 0.8, 1.3, 0, 0.5, L.METAL, [1, 1, 1]); }
      if (kind) this.trims.set(f * 1000 + side * 100 + b, { q, n: m.quads - q, kind });
    }
  }
  facadeQuad(floor: number, side: number, bay: number) {
    const per = 2 * (this.spec.nx + this.spec.nz);
    let q = this.quad0 + floor * per + bay;
    for (let k = 0; k < side; k++) q += this.bays(k);
    return q;
  }
}
