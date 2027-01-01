import type { Heap } from './GroundSystem';
import { Quaternion, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { Rng, V, clamp, type Mat } from '../core/util';
import { GROUPS, RAPIER, type Body, type Collider, type Contact } from '../physics/PhysicsSystem';
import type { RGB } from '../render/GeoWriter';
import type { Range } from '../render/ShardMesh';
import { L, WINDOWS } from '../render/TextureLab';
import { BREAKS, MATERIALS, breachRadius, breakPoly, breakup, floating, fracture, ragged, inside, prismVerts, hull, LooseField, type LoosePiece, type Shard } from 'physx-1';
import { Fixtures } from './Fixtures';
import { SIDES, Structure, Y, type Extra, type Panel, type Slab } from './Structure';

export interface Debris { body: Body; slot: number; range: Range; age: number; area: number; mass: number; mat: Mat; size: number; held: boolean; p: Panel; s: Shard; gen: number; /** Seconds it has hardly moved. */ still: number }

/** One blow, as it runs through the building around it. */
interface Blow { p: Vector3; dir: Vector3; R: number; byPlayer: boolean; /** Gives the hole its own outline. */ seed: number }
/** A piece that has broken free but has not left its place yet. */
interface Loosening { q: Panel; s: Shard; r: Range; t: number; v: Vector3; w?: Vector3; /** At the edge of the hole, only just holding on. */ hang: boolean; ease: number; /** Seconds it is to hang in the air afterwards. */ lift: number; fresh: boolean }
/** The share of a hole's radius that goes at the moment of contact. */
const CORE = 0.35;
/** Rubble closer to the player than this is never cleared away. */
const NEAR = 25;
const GRID = 40, ID = new Quaternion(), UP = V(0, 1, 0);

/**
 * Turns impacts into persistent, material-aware damage. Structures are cheap textured shells until touched,
 * then become panels, then irregular shards that stay in the wall or come loose as rigid bodies.
 */
export class DestructionSystem {
  readonly rng = new Rng(99);
  readonly debris: Debris[] = [];
  private rubble: Rubble[] = [];
  /** Every piece the solver has no room for. Nothing that breaks off is thrown away. */
  loose!: LooseField<LooseRef>;
  readonly active: Structure[] = [];
  maxDebris = 120;
  private dirtyCols = new Set<Panel>();
  tonnes = 0;

  /** Signs, trims and whole panes on walls that are breaking. */
  readonly fixtures: Fixtures;
  constructor(private g: Game) { this.fixtures = new Fixtures(g, (p, b) => this.trimOff(p, b), (p, s, v) => { this.pry(p, s, 0.05 + this.rng.next() * 0.1, v.clone()); this.torn.add(p); }, (p) => this.dirtyCols.add(p)); }
  private torn = new Set<Panel>();

  init() {
    const L = (this.loose = new LooseField<LooseRef>(this.g.phys, 1, -6, 2)); L.look = this.g.perf.tier ? 5 : 8; L.holds = (o) => o?.type !== 'prop'; L.expels = (o) => o?.type !== 'structure' && o?.type !== 'landmark'; L.onHit = (o, w, v) => this.pelt(o, w, v); L.onRest = (o) => this.rest(o); L.onLost = (o) => { this.g.shards.free(o.ref.range); this.g.shards.freeSlot(o.ref.slot); };
    for (const s of this.g.city.structures) this.raise(s);
  }
  private cells = new Map<string, Structure[]>();
  private over(s: Structure, f: (k: string) => void) { const { x, z } = s.spec; for (let a = Math.floor((x - s.w / 2) / GRID); a <= Math.floor((x + s.w / 2) / GRID); a++) for (let b = Math.floor((z - s.d / 2) / GRID); b <= Math.floor((z + s.d / 2) / GRID); b++) f(`${a},${b}`); }
  /** Puts an untouched structure into the physics world. */
  raise(s: Structure) {
      this.over(s, (k) => { const l = this.cells.get(k); if (l) l.push(s); else this.cells.set(k, [s]); });
      s.solid = this.g.phys.staticBox(s.spec.x, s.spec.y + s.height / 2, s.spec.z, s.w / 2, s.height / 2, s.d / 2, { type: 'structure', ref: s });
      if (s.spec.kind === 'highway') { // open underneath: deck and pillars only
        this.g.phys.removeCollider(s.solid);
        s.solid = this.g.phys.staticBox(s.spec.x, s.height - 0.35, s.spec.z, s.w / 2, 0.35, s.d / 2, { type: 'structure', ref: s });
        this.addPillars(s);
      } else if (s.spec.skeleton) this.activate(s);
      else if (s.gableH) for (const k of [1, -1]) {
        const a = Math.atan2(s.gableH, s.d / 2), len = Math.hypot(s.gableH, s.d / 2);
        const c = this.g.phys.staticBox(s.spec.x, s.spec.y + s.height + s.gableH / 2 - 0.1, s.spec.z + (k * s.d) / 4, s.w / 2, 0.1, len / 2, { type: 'structure', ref: s }, new Quaternion().setFromAxisAngle(V(1, 0, 0), k * a));
        s.gables.push(c);
      }
  }
  /** Takes a structure out of the world with everything it owns, broken or not. */
  release(s: Structure, key?: string) {
    const { phys, shards } = this.g; this.over(s, (k) => { const l = this.cells.get(k), i = l?.indexOf(s) ?? -1; if (l && i >= 0) { l.splice(i, 1); if (!l.length) this.cells.delete(k); } });
    const col = (c: Collider | null | undefined) => { if (c) phys.removeCollider(c); }, panel = (p: Panel) => { p.cols.forEach(col); p.cols.length = 0; shards.free(p.range); shards.free(p.rebar); p.range = p.rebar = null; this.fixtures.forget(p); p.shards = null; p.state = 'gone'; p.quad = -1; this.dirtyCols.delete(p); };
    this.edges.delete(s); this.panes = this.panes.filter((o) => o.q.s !== s); this.front = this.front.filter((h) => h.q.s !== s || (h.hang && this.hanging--, false)); this.runs = this.runs.filter((h) => h.q.s !== s); this.spread = this.spread.filter((o) => o.q.s !== s);
    col(s.solid); s.solid = null; col(s.coreCol); s.coreCol = null; s.gables.forEach(col); s.gables = []; for (const e of s.extras) { shards.free(e.range); e.range = null; } s.strips.flat().forEach(col); s.strips = [];
    for (const f of s.walls) for (const w of f) w?.forEach(panel); for (const l of s.slabs) { col(l.col); shards.free(l.whole); l.panels.forEach(panel); } shards.free(s.coreRange); s.innerRanges.forEach((r) => shards.free(r)); s.walls = []; s.slabs = []; s.top = 0;
    const i = this.active.indexOf(s); if (i >= 0) this.active.splice(i, 1); for (const u of this.rubble) if (u.on === s) { u.on = null; u.was = key; } this.g.structural.forget(s);
  }
  private addPillars(s: Structure) {
    s.walls = [[]];
    for (let side = 0; side < 4; side++) {
      const p = s.wallPanel(0, side, 0); s.walls[0][side] = [p];
      const c = p.o.clone().addScaledVector(p.u, p.w / 2).addScaledVector(p.n, -p.t / 2);
      p.cols.push(this.g.phys.staticBox(c.x, p.h / 2, c.z, 0.65, p.h / 2, 0.65, { type: 'structure', ref: s, part: p }));
    }
  }

  // ------------------------------------------------------------------ activation
  activate(s: Structure) {
    if (s.active) return;
    s.active = true; this.active.push(s);
    const { phys } = this.g, sp = s.spec, own = { type: 'structure' as const, ref: s };
    phys.removeCollider(s.solid); s.solid = null;
    if (sp.kind === 'highway') s.walls[0].forEach((w) => { w[0].quad = -1; });
    else for (let f = 0; f < sp.ny; f++) {
      s.walls.push([]); s.strips.push([]);
      for (let side = 0; side < 4; side++) {
        const row: Panel[] = [];
        for (let b = 0; b < s.bays(side); b++) { const p = s.wallPanel(f, side, b); p.quad = s.facadeQuad(f, side, b); row.push(p); }
        s.walls[f].push(row);
        if (sp.skeleton) { s.strips[f].push(null); for (const p of row) this.panelBox(p); continue; }
        const { n } = SIDES[side], t = row[0].t / 2, r = s.reach(side) - t, len = (side % 2 ? s.d : s.w) / 2;
        s.strips[f].push(phys.staticBox(sp.x + n.x * r, sp.y + (f + 0.5) * sp.fh, sp.z + n.z * r, side % 2 ? t : len, sp.fh / 2, side % 2 ? len : t, own));
      }
    }
    for (let l = 0; l <= sp.ny; l++) {
      const roof = l === sp.ny, slab: Slab = { y: sp.y + l * sp.fh, panels: [], split: false, whole: null, col: null };
      s.slabs.push(slab);
      if (l === 0) { if (sp.y > 0) continue; continue; }
      const t = s.slabPanel(l, 0, 0).t / 2;
      slab.col = phys.staticBox(sp.x, slab.y - t, sp.z, s.w / 2 - 0.02, t, s.d / 2 - 0.02, own);
      if (!roof) slab.whole = this.slabQuads(s, l, V(sp.x - s.w / 2 + 0.05, slab.y + 0.02, sp.z + s.d / 2 - 0.05), s.w - 0.1, s.d - 0.1, t * 2);
    }
    if (sp.core) {
      const hx = s.w * 0.15, hz = s.d * 0.15;
      s.core = new Array(sp.ny).fill(1);
      s.coreCol = phys.staticBox(sp.x, sp.y + s.height / 2, sp.z, hx, s.height / 2, hz, { type: 'structure', ref: s, part: 'core' });
      this.coreMesh(s);
    }
  }
  coreMesh(s: Structure) {
    const sm = this.g.shards, hx = s.w * 0.15, hz = s.d * 0.15, H = s.top * s.spec.fh;
    sm.free(s.coreRange);
    s.coreRange = sm.begin(24);
    if (s.coreRange) for (const { n, u } of SIDES) {
      const r = Math.abs(n.x) * hx + Math.abs(n.z) * hz, l = Math.abs(u.x) * hx + Math.abs(u.z) * hz;
      sm.quad(V(s.spec.x, s.spec.y, s.spec.z).addScaledVector(n, r).addScaledVector(u, -l), u.clone().multiplyScalar(l * 2), V(0, H, 0), n, [0, 0, 1, s.top], L.PLASTER, [0.8, 0.8, 0.8], 0, 0);
    }
  }
  private slabQuads(s: Structure, level: number, o: Vector3, w: number, d: number, t: number): Range | null {
    const sm = this.g.shards, p = s.slabPanel(level, 0, 0), r = sm.begin(12);
    if (!r) return null;
    sm.quad(o, V(w, 0, 0), V(0, 0, -d), Y, [0, 0, w / 5, d / 5], p.layer, [0.9, 0.9, 0.9], 0, 0);
    sm.quad(V(o.x, o.y - t, o.z - d), V(w, 0, 0), V(0, 0, d), V(0, -1, 0), [0, 0, w / 5, d / 5], p.inner, [0.75, 0.75, 0.75], 0, 0);
    return r;
  }
  splitSlab(s: Structure, level: number) {
    const slab = s.slabs[level];
    if (slab.split) return;
    slab.split = true; const deck = s.spec.roof === 'deck'; if (deck) for (const e of s.extras) if (e.kind === 'soffit') { this.hideExtra(s, e); e.gone = true; }
    this.g.shards.free(slab.whole); slab.whole = null;
    this.g.phys.removeCollider(slab.col); slab.col = null;
    for (let iz = 0; iz < s.gz; iz++) for (let ix = 0; ix < s.gx; ix++) {
      const p = s.slabPanel(level, ix, iz);
      if (level === s.spec.ny) p.quad = s.roofQuad0 + iz * s.gx + ix; if (deck) p.range = this.slabQuads(s, level, p.o.clone().setY(p.o.y - 0.06), p.w, p.h, p.t - 0.06); else if (level < s.spec.ny) p.range = this.slabQuads(s, level, p.o, p.w, p.h, p.t);
      slab.panels.push(p); this.panelBox(p);
    }
  }
  private splitStrip(s: Structure, f: number, side: number) {
    if (!s.strips[f]?.[side]) return;
    this.g.phys.removeCollider(s.strips[f][side]); s.strips[f][side] = null;
    for (const p of s.walls[f][side]) if (p.state !== 'gone' && !p.cols.length) this.panelBox(p);
  }
  private panelBox(p: Panel, x0 = 0, y0 = 0, x1 = p.w, y1 = p.h) {
    const c = p.o.clone().addScaledVector(p.u, (x0 + x1) / 2).addScaledVector(p.v, (y0 + y1) / 2).addScaledVector(p.n, -p.t / 2);
    const hw = (x1 - x0) / 2, hh = (y1 - y0) / 2, ht = p.t / 2, wall = p.kind === 'wall', xSide = Math.abs(p.n.x) > 0.5;
    p.cols.push(this.g.phys.staticBox(c.x, c.y, c.z, wall ? (xSide ? ht : hw) : hw, wall ? hh : ht, wall ? (xSide ? hw : ht) : hh, { type: 'structure', ref: p.s, part: p }));
  }
  /** Approximates the surviving shards with a few boxes. */
  private rebuildCols(p: Panel) {
    for (const c of p.cols) this.g.phys.removeCollider(c);
    p.cols.length = 0;
    if (p.kind === 'slab' && p.frac < 0.99) { const a = p.o, b = p.o.clone().addScaledVector(p.u, p.w).addScaledVector(p.v, p.h); this.unsettle(p.s, Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.z, b.z), Math.max(a.z, b.z), a.y - 0.4, a.y + 2.8, true, (u) => { const x = (u.x - p.o.x) * p.u.x + (u.z - p.o.z) * p.u.z, y = (u.x - p.o.x) * p.v.x + (u.z - p.o.z) * p.v.z; return !!p.shards?.some((s) => s.alive && inside(s.pts, x, y)); }); }
    else if (p.kind === 'wall' && p.state === 'gone' && p.floor) { const a = p.o, b = p.o.clone().addScaledVector(p.u, p.w); this.unsettle(p.s, Math.min(a.x, b.x) - 0.5, Math.max(a.x, b.x) + 0.5, Math.min(a.z, b.z) - 0.5, Math.max(a.z, b.z) + 0.5, a.y + 0.8, a.y + p.h + 0.8, false); } // pieces that had come to lie on its broken top
    if (p.state === 'gone' || !p.shards) return;
    const nx = Math.max(2, Math.round(p.w / 0.9)), ny = Math.max(2, Math.round(p.h / 0.9)), dx = p.w / nx, dy = p.h / ny;
    for (let j = 0; j < ny; j++) {
      let run = -1;
      for (let i = 0; i <= nx; i++) {
        const x = (i + 0.5) * dx, y = (j + 0.5) * dy, solid = i < nx && (p.shards.some((s) => s.alive && inside(s.pts, x, y)) || this.fixtures.glass(p, x, y));
        if (solid && run < 0) run = i;
        if (!solid && run >= 0) { this.panelBox(p, run * dx, j * dy, i * dx, (j + 1) * dy); run = -1; }
      }
    }
  }

  // ------------------------------------------------------------------ fracturing
  private trimOff(p: Panel, burst: boolean) {
    const t = p.kind === 'wall' ? p.s.trims.get(p.floor * 1000 + p.side * 100 + p.bay) : undefined; if (!t) return; p.s.trims.delete(p.floor * 1000 + p.side * 100 + p.bay);
    for (let i = 0; i < t.n; i++) this.g.chunks[p.s.chunk].hide(t.q + i); if (!burst) return;
    const c = p.o.clone().addScaledVector(p.u, p.w / 2).addScaledVector(p.v, p.h / 2).addScaledVector(p.n, 0.8);
    if (t.kind === 'ac') { const q = this.g.props.spawn('acunit', c.x, c.y, c.z, Math.atan2(p.n.x, p.n.z)); this.g.props.scrap(q); this.g.props.wake(q).wakeUp(); }
    else if (t.kind === 'balcony' || t.kind === 'escape') this.loosePlate(p.o.clone().addScaledVector(p.n, 1.1).addScaledVector(p.v, 0.1), p.u, p.n.clone().negate(), p.v, p.w, 1.1, 0.14, t.kind === 'escape' ? L.STEEL : L.CONCRETE, L.CONCRETE, t.kind === 'escape' ? 'metal' : 'concrete', [0.7, 0.7, 0.7], 3, p.n.clone().multiplyScalar(2), 1, 0.4);
    else if (t.kind === 'pier' || t.kind === 'trim') { const pier = t.kind === 'pier', w = pier ? 0.48 : p.w, h = pier ? p.h : 0.24; this.loosePlate(p.o.clone().addScaledVector(p.n, pier ? 0.34 : 0.3).addScaledVector(p.u, pier ? -0.24 : 0).addScaledVector(p.v, pier ? 0 : p.h - h), p.u, p.v, p.n, w, h, 0.3, L.CONCRETE, L.RUBBLE, 'concrete', p.s.spec.tint, 2, p.n.clone().multiplyScalar(1.6), w / 4, h / 4); }
    else this.g.fx.chips(c, p.n.clone().multiplyScalar(3), 5, 0.16, p.s.spec.material as Mat, p.w * 0.6);
  }
  /** Everything mounted on a bay comes off: sills, ledges, signs, awnings. */
  strip(p: Panel, burst: boolean, vel?: Vector3) {
    this.fixtures.clear(p, burst ? vel ?? p.n.clone().multiplyScalar(1.5) : null);
  }
  /** Reinforcing bars left bent and bare along the broken edge of a panel. */
  rebar(p: Panel) {
    if (p.rebar || !p.shards || p.kind === 'slab' && p.floor === p.s.spec.ny || p.s.spec.material === 'wood' || p.s.spec.material === 'metal') return;
    const ends: [number, number, number][] = [], alive = (x: number, y: number) => p.shards!.some((s) => s.alive && inside(s.pts, x, y)), n = this.g.perf.tier ? 5 : 3;
    for (let i = 0; i < n; i++) { const x = ((i + 0.3 + this.rng.next() * 0.4) / n) * p.w; let was = alive(x, 0.06); for (let y = 0.22; y < p.h; y += 0.16) { const is = alive(x, y); if (is !== was) { ends.push([x, y, was ? 1 : -1]); was = is; } } }
    if (!ends.length) return; ends.length = Math.min(ends.length, n + 1); const sm = this.g.shards; this.makeRoom(ends.length * 36); const r = sm.begin(ends.length * 36); if (!r) return; p.rebar = r;
    for (const [x, y, up] of ends) {
      let a = p.o.clone().addScaledVector(p.u, x).addScaledVector(p.v, y - up * 0.12).addScaledVector(p.n, -p.t * 0.5); const d = p.v.clone().multiplyScalar(up).addScaledVector(p.n, this.rng.range(-0.25, 0.45)).addScaledVector(p.u, this.rng.range(-0.3, 0.3)).normalize(), k = this.rng.range(0.22, 0.55), th = 0.035;
      for (let j = 0; j < 2; j++) { const e = d.clone().multiplyScalar(k); for (const w of [p.u, p.n]) { const q = w.clone().multiplyScalar(th), m = e.clone().cross(q).normalize(); sm.quad(a.clone().addScaledVector(q, -0.5), q, e, m, [0, 0, 0.05, 0.4], L.METAL, [0.62, 0.36, 0.22], 0, 0); } if (j === 0) { const cap = p.u.clone().multiplyScalar(th); sm.quad(a.clone(), cap, e, p.n, [0, 0, 0.05, 0.4], L.METAL, [0.5, 0.3, 0.2], 0, 0); sm.quad(a.clone(), cap, e, p.n, [0, 0, 0.05, 0.4], L.METAL, [0.5, 0.3, 0.2], 0, 0); } a = a.clone().add(e); d.addScaledVector(p.n, this.rng.range(-0.7, 0.9)).addScaledVector(p.u, this.rng.range(-0.8, 0.8)).normalize(); }
    }
  }
  /** Takes a panel out of the standing building without breaking it, because it now belongs to a falling section. */
  lift(p: Panel) {
    if (p.kind === 'wall') this.splitStrip(p.s, p.floor, p.side);
    this.strip(p, true); if (p.quad >= 0) { this.g.chunks[p.s.chunk].hide(p.quad); p.quad = -1; } this.hideExtras(p.s, p);
    this.g.shards.free(p.range); p.range = null; this.g.shards.free(p.rebar); p.rebar = null;
    for (const c of p.cols) this.g.phys.removeCollider(c); p.cols.length = 0; this.dirtyCols.add(p); p.shards = null; p.state = 'gone'; p.frac = 0; this.edges.add(p.s); // rebuildCols then drops what lay on it
  }
  /** The energy of a landing against the toughness of the material decides whether a piece survives it. */
  landed(d: Debris, energy: number) { if (d.gen < 2 && !d.held && d.area > 0.4 && breakup(MATERIALS[d.mat], d.mass, energy)) this.toSplit.add(d); }
  private gen = 0; private toSplit = new Set<Debris>();
  private splitDebris(d: Debris) {
    const i = this.debris.indexOf(d); if (i < 0 || d.held) return; const t = d.body.translation(), r = d.body.rotation(), q = new Quaternion(r.x, r.y, r.z, r.w), lv = d.body.linvel(), p = d.p, u = p.u.clone().applyQuaternion(q), v = p.v.clone().applyQuaternion(q), n = p.n.clone().applyQuaternion(q);
    const o = V(t.x, t.y, t.z).addScaledVector(u, -d.s.cx).addScaledVector(v, -d.s.cy).addScaledVector(n, p.t / 2), fake: Panel = { ...p, o, u, v, n, quad: -1, shards: null, range: null, rebar: null, cols: [], state: 'fractured' };
    const parts = breakPoly(d.s, this.rng, d.area > 2.5 ? 3 : 2); if (parts.length < 2) return;
    this.g.shards.free(d.range); this.g.shards.freeSlot(d.slot); this.g.phys.removeBody(d.body); this.g.interact.forget(d); this.debris.splice(i, 1);
    this.gen = d.gen + 1; for (const s of parts) { const c = u.clone().multiplyScalar(s.cx - d.s.cx).addScaledVector(v, s.cy - d.s.cy); this.spawnDebris(fake, s, V(lv.x, Math.abs(lv.y) * 0.25, lv.z).multiplyScalar(0.7).addScaledVector(c.normalize(), 1.6).add(V(0, this.rng.range(0.4, 1.8), 0))); } this.gen = 0;
    this.g.fx.dust(V(t.x, t.y, t.z), 2, 1.1, V(0, 0.3, 0), d.mat); this.g.fx.chips(V(t.x, t.y, t.z), V(0, 2, 0), 5, 0.09, d.mat, 0.8);
  }
  private hideIntact(p: Panel) {
    if (p.kind === 'wall' && p.s.trims.get(p.floor * 1000 + p.side * 100 + p.bay)?.kind === 'bay') this.trimOff(p, true);
    if (p.quad >= 0) { this.g.chunks[p.s.chunk].hide(p.quad); p.quad = -1; }
    if (p.kind === 'slab' && p.range) { this.g.shards.free(p.range); p.range = null; }
  }
  private hideExtras(s: Structure, p: Panel) {
    if (s.spec.kind === 'highway' && p.kind === 'wall') { const e = s.pillars[p.side]; for (let i = 0; i < e[1]; i++) this.g.chunks[s.chunk].hide(e[0] + i); }
    if (s.gableH && p.kind === 'slab' && p.floor === s.spec.ny || (s.gableH && p.floor === s.spec.ny - 1)) this.dropRoof(s); // a gable goes with the top walls
  }
  // ------------------------------------------------------------------ ledges, parapets and roof furniture
  private edges = new Set<Structure>();
  /** Lets whatever has lost its wall or floor plate fall, one stretch at a time. The rest stays exactly where it was. */
  private trimEdges(s: Structure) {
    if (s.roofGone && s.gableH) return;
    for (const e of s.extras) {
      if (e.gone || e.kind === 'gable' || e.kind === 'stack' || e.kind === 'soffit') continue; const n = s.segments(e), lost = e.lost ?? new Array<boolean>(n).fill(false); let fresh = false;
      for (let i = 0; i < n; i++) if (!lost[i] && s.support(e, i) < 0.5) { lost[i] = fresh = true; this.throwExtra(s, e, i, i + 1); }
      if (!fresh) continue; e.lost = lost; this.hideExtra(s, e); if (lost.every(Boolean)) { e.gone = true; continue; }
      const runs: [number, number][] = []; for (let i = 0; i < n; i++) if (!lost[i]) { const r = runs[runs.length - 1]; if (r && r[1] === i) r[1]++; else runs.push([i, i + 1]); }
      this.makeRoom(runs.length * 36); e.range = this.g.shards.begin(runs.length * 36); if (e.range) for (const [a, b] of runs) this.boxQuads(s.stretch(e, a, b), e.layer, e.tint, 0);
    }
  }
  private hideExtra(s: Structure, e: Extra) { for (let i = 0; i < e.n; i++) this.g.chunks[s.chunk].hide(e.q + i); if (e.part !== undefined) this.g.chunks[s.chunk].drop(e.part); this.g.shards.free(e.range); e.range = null; }
  /** Six faces of a box into the open range. o moves it into the space of a body. */
  boxQuads([x, y, z, sx, sy, sz]: Extra['box'], layer: number, c: RGB, body: number, o = ZERO) {
    const sm = this.g.shards, X = x - o.x, Yb = y - o.y, Z = z - o.z, hx = sx / 2, hz = sz / 2, k = 0.25;
    for (const { n, u } of SIDES) { const w = Math.abs(u.x) * sx + Math.abs(u.z) * sz; sm.quad(V(X + n.x * hx - u.x * hx, Yb, Z + n.z * hz - u.z * hz), u.clone().multiplyScalar(w), V(0, sy, 0), n, [0, 0, w * k, sy * k], layer, c, 0, body); }
    sm.quad(V(X - hx, Yb + sy, Z + hz), V(sx, 0, 0), V(0, 0, -sz), Y, [0, 0, sx * k, sz * k], layer, c, 0, body); sm.quad(V(X - hx, Yb, Z - hz), V(sx, 0, 0), V(0, 0, sz), DOWNV, [0, 0, sx * k, sz * k], layer, [c[0] * 0.6, c[1] * 0.6, c[2] * 0.6], 0, body);
  }
  /** A stretch of ledge comes down as lumps; a box of sheet metal comes down as its panels. */
  private throwExtra(s: Structure, e: Extra, a: number, b: number) {
    const [x, y, z, sx, sy, sz] = s.stretch(e, a, b), mat = (e.layer === L.METAL ? 'metal' : e.layer === L.BRICK ? 'brick' : 'concrete') as Mat, out = e.side >= 0 ? SIDES[e.side].n : UP, u = sx > sz ? V(1, 0, 0) : V(0, 0, -1), n = u.clone().cross(Y).normalize(), w = Math.max(sx, sz), t = Math.min(sx, sz), v0 = out.clone().multiplyScalar(e.side >= 0 ? 1.1 : 0).add(V(0, 0.3, 0));
    if (e.kind === 'unit' || e.kind === 'stack') { for (const k of [1, -1]) this.loosePlate(V(x, y, z).addScaledVector(u, (-k * w) / 2).addScaledVector(n, (k * t) / 2), u.clone().multiplyScalar(k), Y, n.clone().multiplyScalar(k), w, sy, 0.12, e.layer, e.layer, mat, e.tint, 2, v0.clone().addScaledVector(n, k * 0.8), w / 4, sy / 4); this.loosePlate(V(x - sx / 2, y + sy, z + sz / 2), V(1, 0, 0), V(0, 0, -1), Y, sx, sz, 0.12, e.layer, e.layer, mat, e.tint, 2, V(0, -0.5, 0), sx / 4, sz / 4); return; }
    this.loosePlate(V(x, y, z).addScaledVector(u, -w / 2).addScaledVector(n, t / 2), u, Y, n, w, sy, t, e.layer, L.RUBBLE, mat, e.tint, w > 3 ? 3 : 2, v0, w / 4, sy / 4);
  }
  /** Everything on the roof leaves the building. carried: it is already part of a falling section, so it only has to stop being drawn here. */
  dropRoof(s: Structure, carried = false) {
    if (!s.roofGone) for (const e of s.extras) { if (e.gone || e.kind === 'belt') continue; this.hideExtra(s, e); e.gone = true; if (carried || e.kind === 'gable' || e.kind === 'soffit') continue; const n = s.segments(e); for (let i = 0; i < n; i++) if (!e.lost?.[i]) this.throwExtra(s, e, i, i + 1); }
    if (s.roofGone) return; s.roofGone = true;
    for (const c of s.gables) this.g.phys.removeCollider(c); s.gables = [];
    if (s.gableH && !carried) {
      // Rafters and shingles come down as large plates
      for (const k of [1, -1]) {
        const hd = s.d / 2 + 0.4, len = Math.hypot(hd, s.gableH), v = V(0, s.gableH, -k * hd).normalize(), u = V(k, 0, 0), n = u.clone().cross(v).normalize();
        this.loosePlate(V(s.spec.x - (k * s.w) / 2, s.spec.y + s.height, s.spec.z + k * hd), u, v, n, s.w, len, 0.16, L.SHINGLE, L.WOOD, 'wood', [1.1, 1.05, 1], 5, V(0, 0.6, k * 1.2), s.w * 0.55, len * 0.28);
      }
    }
  }
  /** The ledge above the ground floor goes when that floor does. */
  dropBelt(s: Structure) { for (const e of s.extras) if (e.kind === 'belt' && !e.gone) { this.hideExtra(s, e); e.gone = true; const n = s.segments(e); for (let i = 0; i < n; i++) if (!e.lost?.[i]) this.throwExtra(s, e, i, i + 1); } }
  /** Shatters a free rectangle straight into falling pieces. */
  loosePlate(o: Vector3, u: Vector3, v: Vector3, n: Vector3, w: number, h: number, t: number, layer: number, inner: number, mat: Mat, tint: RGB, sites: number, vel: Vector3, uvw: number, uvh: number, glassLayer = false) {
    const fake = { s: { spec: { material: mat, tint } } as any, kind: 'wall', floor: 0, side: 0, bay: 0, o, u, v, n, w, h, t, layer, inner, uvw, uvh, rnd: this.rng.next(), quad: -1, state: 'fractured', frac: 1, shards: null, range: null, rebar: null, cols: [], wound: 0 } as Panel;
    const list = fracture(w, h, [], w / 2, h / 2, Math.min(w, h) * 0.35, this.rng, sites / 14);
    for (const s of list) ragged(s, w, h, Math.min(1.1, Math.min(w, h) * 0.16), this.rng);
    for (const s of list) this.spawnDebris(fake, s, vel.clone().add(V(this.rng.range(-1, 1), this.rng.range(-0.4, 0.8), this.rng.range(-1, 1))), glassLayer);
  }

  private px = new Float64Array(256);
  /** One piece as triangles: its face, its back and its broken sides. Thousands of these are written while a street comes apart, so nothing is made here. */
  writePrism(p: Panel, s: Shard, body: number, origin: Vector3 | null, glass = 0) {
    body |= p.wound << 11;
    const sm = this.g.shards, P = s.pts, n = P.length / 2, { material } = p.s.spec, face = p.kind === 'slab' ? SLAB : p.s.spec.tint, rough = material === 'brick' ? BRICK : ROUGH, rl = material === 'wood' ? L.WOOD : material === 'metal' ? L.METAL : L.RUBBLE;
    const { o, u, v, n: N, t, rnd, layer, inner } = p, ox = o.x - (origin?.x ?? 0), oy = o.y - (origin?.y ?? 0), oz = o.z - (origin?.z ?? 0); if (this.px.length < n * 6) this.px = new Float64Array(n * 6); const C = this.px;
    for (let i = 0; i < n; i++) for (let b = 0; b < 2; b++) { // the back is a little smaller, so pieces never look like cut-out card
      const f = b ? 0.9 : 0.985, d = b ? t : 0, x = s.cx + (P[i * 2] - s.cx) * f, y = s.cy + (P[i * 2 + 1] - s.cy) * f, k = (i * 2 + b) * 3;
      C[k] = ox + u.x * x + v.x * y - N.x * d; C[k + 1] = oy + u.y * x + v.y * y - N.y * d; C[k + 2] = oz + u.z * x + v.z * y - N.z * d;
    }
    const kx = p.uvw / p.w, ky = p.uvh / p.h;
    for (let i = 1; i < n - 1; i++) {
      for (let q = 0; q < 3; q++) { const j = q ? i + q - 1 : 0, k = j * 6; sm.vert(C[k], C[k + 1], C[k + 2], N.x, N.y, N.z, P[j * 2] * kx, P[j * 2 + 1] * ky, layer, face, rnd, body, glass); }
      for (let q = 0; q < 3; q++) { const j = q ? i + 2 - q : 0, k = j * 6 + 3; sm.vert(C[k], C[k + 1], C[k + 2], -N.x, -N.y, -N.z, P[j * 2] / 4, P[j * 2 + 1] / 4, inner, BACK, rnd, body); }
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, ex = P[j * 2] - P[i * 2], ey = P[j * 2 + 1] - P[i * 2 + 1], l = Math.hypot(ex, ey) || 1, a = ey / l, b = -ex / l, nx = u.x * a + v.x * b, ny = u.y * a + v.y * b, nz = u.z * a + v.z * b, q = i * 0.37;
      for (let c = 0; c < 6; c++) { const end = c === 2 || c > 3, back = c === 1 || c === 2 || c === 4, k = (end ? j : i) * 6 + (back ? 3 : 0); sm.vert(C[k], C[k + 1], C[k + 2], nx, ny, nz, q + (end ? l / 2.2 : 0), q + (back ? t / 2.2 : 0), rl, rough, rnd, body); }
    }
  }
  /** Breaks a panel into pieces that are all still in place. False if there is no room to draw them: then it stays as it is, only cracked, and never turns into a wall that is solid but unseen. */
  fracturePanel(p: Panel, ix: number, iy: number, r: number): boolean {
    if (p.state === 'fractured') return true; if (p.state === 'gone') return false; const b = BREAKS[p.s.spec.material] ?? BREAKS.concrete;
    const list = fracture(p.w, p.h, p.kind === 'wall' && !p.s.spec.skeleton ? WINDOWS[p.layer] ?? NONE : NONE, ix, iy, Math.max(0.35, r), this.rng, this.g.perf.fractureDetail * b.detail, p.kind === 'wall' ? b.grain : 1);
    let total = 0; for (const s of list) { s.count = prismVerts(s.pts.length / 2); s.start = total; total += s.count; }
    this.makeRoom(total); const range = this.g.shards.begin(total); if (!range) { this.mark(p, 3); return false; }
    for (const s of list) { s.start += range.start; this.writePrism(p, s, 0, null); }
    if (p.kind === 'wall') this.splitStrip(p.s, p.floor, p.side);
    this.hideIntact(p); this.hideExtras(p.s, p);
    if (p.state === 'glassless') p.broken = 255;
    if (p.range) { this.g.shards.free(p.range); p.range = null; }
    p.state = 'fractured'; p.shards = list; p.range = range; this.fixtures.mount(p);
    this.furnish(p);
    this.dirtyCols.add(p); return true;
  }
  /** Glass falls out of a bay; the frame stays standing with a real opening. */
  breakGlass(p: Panel, rebuild = true) {
    const wins = p.kind === 'wall' && !p.s.spec.skeleton ? WINDOWS[p.layer] : undefined;
    if (!wins || p.state !== 'intact') return; if (!rebuild) p.broken = 255;
    const strips = rebuild ? stripShards(p.w, p.h, wins) : [], total = strips.length * prismVerts(4); let range: Range | null = null;
    if (rebuild) { this.makeRoom(total); range = this.g.shards.begin(total); if (!range) { this.mark(p, 2); return; } strips.forEach((s, i) => { s.start = range!.start + i * prismVerts(4); s.count = prismVerts(4); this.writePrism(p, s, 0, null); }); } // no room to draw the frame: the pane holds
    for (const w of wins) {
      const c = p.o.clone().addScaledVector(p.u, ((w[0] + w[2]) / 2) * p.w).addScaledVector(p.v, ((w[1] + w[3]) / 2) * p.h);
      this.g.fx.glass(c, p.u, p.v, p.n, (w[2] - w[0]) * p.w, (w[3] - w[1]) * p.h);
      this.g.bus.emit('glass', { p: c, size: (w[2] - w[0]) * p.w });
    }
    if (!rebuild) return;
    // Four solid strips around the opening replace the flat quad.
    this.splitStrip(p.s, p.floor, p.side);
    this.hideIntact(p);
    p.state = 'glassless'; p.broken = 255;
    p.range = range;
    p.shards = strips; this.dirtyCols.add(p); this.furnish(p);
  }

  /** The first opening on a floor bay reveals a furnished room whose contents are loose physics objects. */
  private furnish(p: Panel) {
    if (p.kind !== 'wall' || p.s.spec.skeleton || p.s.spec.kind === 'highway' || p.s.furnished.size > 10) return;
    const key = p.floor * 100 + p.side * 20 + p.bay;
    const shop = p.layer === L.SHOP_A || p.layer === L.SHOP_B || p.layer === L.SHOP_C; if ((shop ? (Math.floor(p.rnd * 255) & 7) >= 5 : p.bay % 2) || p.s.furnished.has(key)) return; // behind shop glass the same shelf could be seen all along, see CityMaterial
    p.s.furnished.add(key);
    const c = p.o.clone().addScaledVector(p.u, p.w / 2).addScaledVector(p.n, -2.1), ry = Math.atan2(p.n.x, p.n.z), y = p.s.spec.y + p.floor * p.s.spec.fh + 0.05;
    const kinds = p.s.spec.name === 'house' ? ['sofa', 'table'] : p.s.spec.name === 'warehouse' ? ['crate', 'barrel'] : p.floor === 0 ? ['shelf', 'table'] : ['desk', 'officechair'];
    const { props } = this.g; props.scrap(props.spawn(kinds[0], c.x, y, c.z, ry)); const d = c.clone().addScaledVector(p.n, -1.3); props.scrap(props.spawn(kinds[1], d.x, y, d.z, ry + 0.4));
  }

  private born = 0;
  spawnDebris(p: Panel, s: Shard, vel: Vector3, glass = false, turn?: Vector3): Debris | null {
    const mat = p.s.spec.material as Mat;
    const c = p.o.clone().addScaledVector(p.u, s.cx).addScaledVector(p.v, s.cy).addScaledVector(p.n, -p.t / 2); this.surface(c);
    if (s.area < 0.1) { this.g.fx.chips(c, vel, 3, 0.09, mat); return null; }
    // Spread the cost: in a frame that already made many bodies, small pieces become chips and only slabs stay solid
    const cap = this.g.perf.tier ? 44 : 18;
    if (this.born > cap * (s.area > 1.2 ? 1.7 : s.area > 0.5 ? 1 : 0.5)) { this.fling(p, s, c, vel, glass, turn); return null; }
    this.born++;
    for (let k = 0; k < 2 && this.debris.length >= this.maxDebris; k++) this.recycle();
    if (this.debris.length >= this.maxDebris) { this.fling(p, s, c, vel, glass, turn); return null; }
    const slot = this.g.shards.takeSlot();
    if (slot < 0) return null;
    const count = prismVerts(s.pts.length / 2);
    this.makeRoom(count);
    const range = this.g.shards.begin(count);
    if (!range) { this.g.shards.freeSlot(slot); this.g.fx.chips(c, vel, 4, 0.16, mat); return null; }
    this.writePrism(p, s, slot, c, glass ? 1 : 0);
    const n = s.pts.length / 2, pts = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) for (let b = 0; b < 2; b++) {
      const f = b ? 0.9 : 0.985, x = (s.pts[i * 2] - s.cx) * f, y = (s.pts[i * 2 + 1] - s.cy) * f, z = b ? -p.t / 2 : p.t / 2, k = (i * 2 + b) * 3;
      pts[k] = p.u.x * x + p.v.x * y + p.n.x * z; pts[k + 1] = p.u.y * x + p.v.y * y + p.n.y * z; pts[k + 2] = p.u.z * x + p.v.z * y + p.n.z * z;
    }
    const m = MATERIALS[mat], density = m.density;
    const { world } = this.g.phys;
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(c.x, c.y, c.z).setLinvel(vel.x, vel.y, vel.z).setAngvel(turn ?? this.spin(p, vel, s.area)).setLinearDamping(0.05).setAngularDamping(0.25));
    const desc = (hull(pts) ?? RAPIER.ColliderDesc.ball(Math.sqrt(s.area) * 0.4)).setDensity(density).setFriction(m.friction).setRestitution(m.restitution).setCollisionGroups(GROUPS.debris);
    const d: Debris = { body, slot, range, age: 0, area: s.area, mass: s.area * p.t * density, mat, size: Math.sqrt(s.area), held: false, p, s, gen: this.gen, still: 0 };
    this.g.phys.own(world.createCollider(desc, body), { type: 'shard', ref: d });
    if (s.area > 0.35) this.g.phys.track(body, p.t / 2);
    this.g.shards.setBody(slot, c, ID);
    this.debris.push(d);
    return d;
  }
  /** Pieces tumble over their leading edge, small ones fast and slabs slowly. */
  private spin(p: Panel, v: Vector3, area: number) { const k = clamp(0.9 / Math.sqrt(area), 0.45, 2.2), R = this.rng, a = this.tv.copy(p.n).cross(v).multiplyScalar(-0.28 * k), j = 1.7 * k; return { x: clamp(a.x + R.range(-j, j), -9, 9), y: clamp(a.y + R.range(-j, j), -9, 9), z: clamp(a.z + R.range(-j, j), -9, 9) }; }
  private tv = V();
  private flung = 0; private waiting: [Panel, Shard, Vector3, Vector3, boolean, Vector3 | undefined][] = [];
  /** A falling section that tilts reaches into the ground with one corner. What breaks off down there comes out on top of it, or it would fall for ever. */
  private surface(c: Vector3) { const y = this.g.ground.cut(c.x, c.z); if (c.y < y + 0.05 && c.y > y - 12) c.y = y + 0.12; }
  /** Debris beyond what the solver can carry: flies, lands and piles up all the same. */
  private fling(p: Panel, s: Shard, c: Vector3, vel: Vector3, glass: boolean, turn?: Vector3) {
    const { g } = this, sm = g.shards, mat = p.s.spec.material as Mat; if (this.flung++ >= (g.perf.tier ? 260 : 90)) { if (this.waiting.length < 6000) this.waiting.push([p, s, c, vel, glass, turn]); else g.fx.chips(c, vel, 4, 0.14, mat); return; }
    this.surface(c); const count = prismVerts(s.pts.length / 2), slot = sm.slotsLeft > 200 ? sm.takeSlot() : 0; this.makeRoom(count); const range = sm.begin(count); if (!range) { sm.freeSlot(slot); g.fx.chips(c, vel, 4, 0.16, mat); return; }
    this.writePrism(p, s, slot, c, glass ? 1 : 0); const r = this.rng, j = turn ? 0.3 : 0.8, o = this.loose.add(c, vel.clone().add(V(r.range(-j, j), r.range(-0.3, 0.5), r.range(-j, j))), turn ?? (this.spin(p, vel, s.area) as Vector3), p.n, p.t / 2, s.area, { range, slot });
    if (slot) { sm.setBody(slot, c, ID); return; }
    this.loose.pieces.pop(); if (this.loose.drop(o)) this.rest(o); else sm.free(range);
  }
  /** Breaks panes that nobody sees until the browser has compiled the breaking: the first punch must not pay for that. */
  warm() { const r = new Rng(3), w = Object.values(WINDOWS)[0]; for (let i = 0; i < 40; i++) for (const s of fracture(4, 3, i % 2 && w ? w : NONE, 2, 1.5, 0.9, r, 0.75)) breakPoly(s, r, 2); }
  /** Pieces that have come down on a heap while it is still growing ride up with it, so it never swallows them. */
  private riding: { o: LoosePiece<LooseRef>; up: number }[] = [];
  private ride() { for (let i = this.riding.length - 1; i >= 0; i--) { const { o, up } = this.riding[i]; o.p.y = Math.max(o.p.y, this.g.ground.heightAt(o.p.x, o.p.z) + up); this.g.shards.setBody(o.ref.slot, o.p, o.q); if (!this.grows(o.p)) { this.riding.splice(i, 1); this.rest(o); } } }
  private grows(p: { x: number; y: number; z: number }) { return this.g.ground.rising.some((m) => Math.hypot(m.x - p.x, m.z - p.z) < m.r * 1.15 && p.y < m.y + m.h + 1); }
  private rest(o: LoosePiece<LooseRef>) {
    if (!o.ref.slot && this.grows(o.p)) { this.g.shards.free(o.ref.range); return; } // nothing to lift it by, and the heap would bury it
    if (o.ref.slot && this.grows(o.p)) { this.riding.push({ o, up: o.half * 0.5 }); return; }
    const own = o.on?.type, low = this.g.ground.heightAt(o.p.x, o.p.z);
    if (own !== 'structure' && own !== 'landmark' && o.p.y < low + o.half * 0.4 && low - o.p.y < 7) o.p.y = low + o.half * 0.5; // never under the street
    else if (o.ref.slot && o.p.y > low + 1.2) { // what it was about to land on may have gone while it fell
      const h = this.g.phys.ray({ x: o.p.x, y: o.p.y + 0.2, z: o.p.z }, DOWN, 40, 1); if (!h || h.t > 3.2 || (own === 'structure' && h.owner?.type !== 'structure')) { const f = o.flat; this.loose.clear(o.p, o.size); this.g.shards.setBody(o.ref.slot, o.p, o.q); const n = this.loose.add(o.p, V(0, -0.5, 0), V(1, 0, 1), f, o.half, o.size * o.size, o.ref); Object.assign(n.q, o.q); return; }
    }
    if (o.size > 1 && this.rng.chance(0.2)) this.g.fx.roll(this.tv.set(o.p.x, o.p.y - o.half, o.p.z), 0.2, 3, 1.4, 0.45, 'concrete', 0.4);
    this.g.shards.bake(o.ref.range, o.p, new Quaternion(o.q.x, o.q.y, o.q.z, o.q.w)); this.g.shards.freeSlot(o.ref.slot);
    this.rubble.push({ r: o.ref.range, x: o.p.x, y: o.p.y, z: o.p.z, on: o.on?.type === 'structure' ? o.on.ref : null, area: o.size * o.size, half: o.half });
  }
  /** Rubble lying on a floor that has just gone falls with it. */
  unsettle(s: Structure, x0: number, x1: number, z0: number, z1: number, y0: number, y1 = 1e9, props = true, held?: (u: Rubble) => boolean) {
    const S = s.spec; if (props) this.dropProps(s, Math.max(x0, S.x - s.w / 2 - 1), Math.min(x1, S.x + s.w / 2 + 1), Math.max(z0, S.z - s.d / 2 - 1), Math.min(z1, S.z + s.d / 2 + 1), y0 - 0.6, y1);
    for (let i = this.rubble.length - 1; i >= 0; i--) {
      const u = this.rubble[i]; if (u.on !== s && (u.on || u.heap || u.y < S.y + 1.5 || Math.abs(u.x - S.x) > s.w / 2 + 1.5 || Math.abs(u.z - S.z) > s.d / 2 + 1.5)) continue; // a piece hanging over its edge belongs to it too
      if (u.x < x0 || u.x > x1 || u.z < z0 || u.z > z1 || u.y < y0 || u.y > y1 || !u.r.count || held?.(u)) continue;
      this.letGo(i);
    }
  }
  /** A settled piece falls again. */
  private letGo(i: number) {
    const sm = this.g.shards, u = this.rubble[i], slot = sm.slotsLeft > 200 ? sm.takeSlot() : -1; this.rubble[i] = this.rubble[this.rubble.length - 1]; this.rubble.pop(); this.loose.clear(u, Math.sqrt(u.area)); if (slot < 0) { sm.free(u.r); return; }
    sm.loosen(u.r, slot, u); this.loose.add(u, V(0, -1, 0), V(this.rng.range(-2, 2), 0, this.rng.range(-2, 2)), UP, u.half, u.area, { range: u.r, slot }); sm.setBody(slot, u, ID);
  }
  private turn = 0;
  /** Looks at a few settled pieces each frame, one after the other. What no longer has anything under it, neither something solid nor a lower piece it touches, falls. */
  private sweep() {
    const L = this.rubble; let n = this.g.perf.tier ? 6 : 3;
    for (let k = Math.min(60, L.length); k > 0 && n > 0 && L.length; k--) {
      const i = (this.turn = (this.turn + 1) % L.length), u = L[i], size = Math.sqrt(u.area), r = size * 0.7 + 0.2; if (u.heap || u.area > 900 || !u.r.count || u.y < this.g.ground.heightAt(u.x, u.z) + 0.6 + r) continue;
      n--; if (this.held(u, size) || L.some((v) => v.y < u.y - 0.01 && v.area < 900 && Math.hypot(v.x - u.x, v.y - u.y, v.z - u.z) < 0.56 * (size + Math.sqrt(v.area)) + 0.62)) continue;
      this.letGo(i);
    }
  }
  /** Furniture, cars and lamps whose floor has gone go with it. Things far from the player have no body yet, and a fresh one starts asleep, so each is woken by name. */
  private dropProps(s: Structure, x0: number, x1: number, z0: number, z1: number, y0: number, y1: number) {
    const { props, player } = this.g, X0 = Math.max(x0, s.spec.x - s.w), X1 = Math.min(x1, s.spec.x + s.w), Z0 = Math.max(z0, s.spec.z - s.d), Z1 = Math.min(z1, s.spec.z + s.d); if (Math.hypot(player.pos.x - s.spec.x, player.pos.z - s.spec.z) > 160) return;
    for (const p of props.near({ x: (X0 + X1) / 2, z: (Z0 + Z1) / 2 }, Math.hypot(X1 - X0, Z1 - Z0) / 2 + 1)) { const { x, z } = p.pos, y = p.pos.y - p.type.half[1]; if (p.held || p.driven || x < x0 || x > x1 || z < z0 || z > z1 || y < y0 || y > y1 || y < this.g.ground.heightAt(x, z) + 0.6) continue; (p.anchored ? props.loosen(p) : props.wake(p)).wakeUp(); }
  }
  /** Makes room for a fresh solid piece. One that lies still joins the scenery; if none does, the one that matters least flies on as a light piece, at the same speed and with the same spin. Nothing is ever frozen on the move. */
  private recycle() {
    let best = -1, low = Infinity, still = -1, old = -1; const c = this.g.player.pos;
    for (let i = 0; i < this.debris.length; i++) {
      const d = this.debris[i]; if (d.held || d.age < 0.25) continue; if (d.still > 0.3 && d.age > old && this.resting(d)) { old = d.age; still = i; continue; }
      const t = d.body.translation(), k = d.area * 3 - d.age * 0.8 - Math.min(60, Math.hypot(t.x - c.x, t.y - c.y, t.z - c.z)) * 0.08; if (k < low) { low = k; best = i; }
    }
    if (still >= 0) this.settle(still); else if (best >= 0) this.lighten(best);
  }
  /** Takes a piece away from the solver without anyone seeing it: same look, same motion. */
  private lighten(i: number) {
    const d = this.debris[i], t = d.body.translation(), r = d.body.rotation(), v = d.body.linvel(), w = d.body.angvel(); Object.assign(this.loose.add(t, v, w, d.p.n, d.p.t / 2, d.area, { range: d.range, slot: d.slot }).q, { x: r.x, y: r.y, z: r.z, w: r.w });
    this.g.interact.forget(d); this.toSplit.delete(d); this.g.phys.removeBody(d.body); this.debris.splice(i, 1);
  }
  /** A light piece strikes something that can move: a car rocks, a person's table jumps, glass breaks. Only the harder knocks, a few a frame. */
  private pelts = 0;
  private pelt(o: LoosePiece<LooseRef>, w: any, speed: number) {
    if (w?.type !== 'prop' || speed < 5 || this.pelts <= 0 || w.ref.held || w.ref.gone) return; const E = 0.5 * o.volume * 1900 * speed * speed; if (E < 900) return; this.pelts--;
    const at = V(o.at.x, o.at.y, o.at.z); this.g.props.hit(w.ref, at, V(o.v.x, o.v.y, o.v.z).normalize(), Math.min(E * 0.3, 40000), false, false); this.g.fx.chips(at, V(0, 2, 0), 2, 0.07, w.ref.type.mat, 0.4);
  }
  /** Slow is not the same as at rest: a piece at the top of its arc is slow too, and must not freeze there. */
  private watch = 0;
  /** Whether anything that stays put is under the piece or under one of its edges. */
  private held(t: { x: number; y: number; z: number }, size: number) { const r = size * 0.7 + 0.2; for (const [a, b] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) { const h = this.g.phys.ray({ x: t.x + a, y: t.y + 0.6, z: t.z + b }, DOWN, 1.5 + r, 1); if (h && h.t < 0.9 + r) return true; } return false; }
  private resting(d: Debris) { return !!this.g.phys.ray(d.body.translation(), DOWN, d.size * 0.6 + 0.35, 5, d.body); } // on the ground or on other rubble; a car or a falling section it lies on moves away
  /** A street is put away: what lies in it stays as it lies. Left as bodies, the pieces came back inside walls and each other when the street did, flew apart at 10 to 20 m/s and broke the houses again. */
  bed(x: number, z: number, r: number) { for (let i = this.debris.length - 1; i >= 0; i--) { const d = this.debris[i], t = d.body.translation(); if (!d.held && Math.abs(t.x - x) < r && Math.abs(t.z - z) < r) this.settle(i); } }
  /** A resting piece becomes part of the static world: same look, no simulation cost. */
  private settle(i: number) {
    const d = this.debris[i], t = d.body.translation(), r = d.body.rotation(); if (this.grows(t)) { this.lighten(i); return; } // it rides up with the heap instead of being buried by it
    if (t.y > this.g.ground.heightAt(t.x, t.z) + 0.6 + d.size * 0.4 && !this.held(t, d.size)) { // it lay on other pieces that are gone now
      const o = this.loose.add(t, V(0, -0.5, 0), V(1, 0, 1), d.p.n, d.p.t / 2, d.area, { range: d.range, slot: d.slot }); Object.assign(o.q, r); this.g.phys.removeBody(d.body); this.debris.splice(i, 1); return;
    }
    this.g.shards.bake(d.range, t, new Quaternion(r.x, r.y, r.z, r.w));
    const on = this.g.phys.ray(t, DOWN, d.size + 0.5, 1, d.body)?.owner; this.rubble.push({ r: d.range, x: t.x, y: t.y, z: t.z, on: on?.type === 'structure' ? on.ref : null, area: d.area, half: d.p.t / 2 });
    this.g.shards.freeSlot(d.slot); this.g.phys.removeBody(d.body);
    this.debris.splice(i, 1);
  }
  addRubble(r: Range | null, x: number, z: number, heap?: Rubble['heap']) { if (!r) return; if (heap) heap.n++; this.rubble.push({ r, x, y: 0, z, on: null, area: 1e3, half: 0, heap }); }
  private forgetRubble(u: Rubble) { this.g.shards.free(u.r); if (!u.heap) this.loose.clear(u, Math.sqrt(u.area)); const h = u.heap; if (h && --h.n < h.of * 0.35 && h.mound) { this.g.ground.flatten(h.mound); h.mound = null; } } // no invisible hills
  /** Keeps the vertex pool below its limit by forgetting rubble a little at a time: the furthest of a handful picked at random, from the top of a heap rather than its foot, and never any that lies around the player. What then finds no room has to do without. */
  makeRoom(count: number) {
    const a = this.g.shards.alloc; for (let n = 0; n < 8 && (a.used + count > a.capacity * 0.97 || !a.fits(count)); n++) if (!this.clear(20)) return;
  }
  private clear(tries: number): number {
    let n = 0; const L = this.rubble, c = this.g.player.pos; while (L.length && tries-- > 0) {
      let best = -1, far = NEAR * NEAR; for (let k = 0; k < 10; k++) { const i = Math.floor(this.rng.next() * L.length), u = L[i], e = (u.x - c.x) ** 2 + (u.z - c.z) ** 2, d = e > NEAR * NEAR ? e * (1 + Math.max(0, u.y) * 0.2) : 0; if (d > far) { far = d; best = i; } }
      if (best < 0) continue; const u = L[best]; L[best] = L[L.length - 1]; L.pop(); this.forgetRubble(u); n++;
    } return n;
  }

  // ------------------------------------------------------------------ impacts
  radiusFor(energy: number, mat: Mat) { return breachRadius(MATERIALS[mat], energy); }

  /** Damages every structure around p. Returns the number of pieces knocked loose. */
  strike(p: Vector3, dir: Vector3, energy: number, byPlayer: boolean, minR = 0): number {
    let loose = this.g.landmarks.strike(p, dir, energy, byPlayer, Math.max(0.9, minR * 0.6));
    for (const s of this.near(p, 9)) {
      const R = Math.max(minR, this.radiusFor(energy, s.spec.material));
      if (!s.contains(p, R)) continue;
      loose += this.damage(s, p, dir, R, byPlayer);
    }
    return loose;
  }
  *near(p: Vector3, r: number): Generator<Structure> {
    const seen = new Set<Structure>(), at = (v: number) => Math.floor(v / GRID); for (let a = at(p.x - r); a <= at(p.x + r); a++) for (let b = at(p.z - r); b <= at(p.z + r); b++) for (const s of this.cells.get(`${a},${b}`) ?? []) if (!seen.has(s) && seen.add(s) && s.top > 0 && Math.abs(p.x - s.spec.x) < s.w / 2 + r && Math.abs(p.z - s.spec.z) < s.d / 2 + r && p.y > s.spec.y - r && p.y < s.spec.y + s.top * s.spec.fh + s.gableH + r) yield s;
  }

  damage(s: Structure, p: Vector3, dir: Vector3, R: number, byPlayer: boolean): number {
    if (R < 0.12) return 0; if (R > 0.5) R *= this.g.powers.ices.brittle(s, p, R);
    this.activate(s);
    if (byPlayer) s.byPlayer = true;
    const sp = s.spec, hit: Panel[] = [], glass: Panel[] = [];
    const rel = p.clone().sub(V(sp.x, sp.y, sp.z));
    const f0 = clamp(Math.floor((rel.y - R * 1.7) / sp.fh), 0, s.top), f1 = clamp(Math.floor((rel.y + R * 1.7) / sp.fh), 0, s.top - 1);
    for (let side = 0; side < 4; side++) {
      const { n } = SIDES[side];
      const dist = s.reach(side) - (rel.x * n.x + rel.z * n.z);
      if (Math.abs(dist) > R * 1.7 && sp.kind !== 'highway') continue;
      for (let f = f0; f <= f1; f++) for (const q of s.walls[f]?.[side] ?? []) {
        if (q.state === 'gone') continue;
        const d = panelDist(q, p);
        if (d < R) hit.push(q); else if (d < R * 1.7 && q.state === 'intact') glass.push(q);
      }
    }
    for (let l = Math.max(1, f0); l <= Math.min(s.top, f1 + 1); l++) {
      const slab = s.slabs[l];
      if (!slab || Math.abs(slab.y - p.y) > R) continue;
      this.splitSlab(s, l);
      for (const q of slab.panels) if (q.state !== 'gone' && panelDist(q, p) < R) hit.push(q);
    }
    // What the blow touches breaks on this very frame. The break then runs outwards through the building at the speed its material allows.
    const now = this.g.perf.tier ? 24 : Math.max(1, 5 - this.broke), cut = this.cut, vf = (BREAKS[sp.material] ?? BREAKS.concrete).front; cut.n = cut.area = 0; let first = 0; if (hit.length > 1) hit.sort((x, y) => panelDist(x, p) - panelDist(y, p));
    const blow: Blow = { p: p.clone(), dir: dir.clone(), R, byPlayer, seed: this.rng.range(0, 6.283) };
    for (const q of hit) { const d = panelDist(q, p); if (!first || this.abrupt || (first < now && d < R * CORE)) { first++; this.breach(q, blow, 0); } else { const t = Math.max(0, d - R * CORE) / vf; this.spread.push({ q, b: blow, t, lag: t }); } } this.broke += first;
    const loose = cut.n, area = cut.area;
    if (hit.length) this.edges.add(s);
    glass.forEach((q) => { if (!q.due) { q.due = true; this.panes.push({ q, t: panelDist(q, p) / 60 }); } });
    this.crackAround(s, p, R);
    if (sp.core && Math.abs(rel.x) < s.w * 0.15 + R && Math.abs(rel.z) < s.d * 0.15 + R) for (let f = f0; f <= f1; f++) s.core[f] = Math.max(0, s.core[f] - R * 0.16);
    if (loose) {
      const t = area * 0.8; s.damageTonnes += t; this.tonnes += byPlayer ? t : 0;
      this.g.bus.emit('destroyed', { tonnes: t, byPlayer });
      // Fast grit through the hole and back at the fist, dust that sinks to the floor, and a little that stays
      const fx = this.g.fx, back = dir.clone().negate(), m = sp.material; fx.jetOut(p, dir, 2 + R * 2, 5 + R * 3, 0.5 + R * 0.5, m); fx.jetOut(p, back, 1 + R, 3 + R * 1.4, 0.4 + R * 0.35, m); fx.chips(p, back.multiplyScalar(2.5 + R), 3 + R * 3, 0.06 + R * 0.02, m, R);
      fx.dust(p, 1 + R * 0.8, 0.7 + R * 0.5, dir, m); if (R > 1.1) fx.haze(p.clone().setY(p.y - R * 0.6), 0.8 + R * 0.9, 1 + R * 0.6, m, 0.17);
    } else this.g.fx.chips(p, dir.clone().multiplyScalar(-2), 4, 0.05, sp.material);
    this.g.structural.check(s);
    return loose;
  }
  /** What the last breach knocked out. */
  private broke = 0; private cut = { n: 0, area: 0 }; private spread: { q: Panel; b: Blow; t: number; lag: number }[] = []; private abrupt = false;
  /** For a hand that wants the pieces this instant, such as one tearing them out of the wall: everything inside f comes loose at once. */
  sudden<T>(f: () => T): T { this.abrupt = true; try { return f(); } finally { this.abrupt = false; } }
  /** The blow reaches a panel. What it knocks out is counted and no longer holds or stops anything from now on, but each piece leaves when the break gets to it. lag: how long the break has been on its way. */
  private breach(q: Panel, b: Blow, lag: number) {
    const { p, dir, R } = b, crackOnly = R < 0.34;
    const r = p.clone().sub(q.o), ix = clamp(r.dot(q.u), 0, q.w), iy = clamp(r.dot(q.v), 0, q.h);
    if (crackOnly) { if (q.state === 'intact' && WINDOWS[q.layer]?.some((w) => ix > w[0] * q.w && ix < w[2] * q.w && iy > w[1] * q.h && iy < w[3] * q.h)) this.breakGlass(q); else { if (R > 0.2) this.fracturePanel(q, ix, iy, 0.5); this.fixtures.smash(q, ix, iy, R); } return; }
    const u0 = r.dot(q.u), v0 = r.dot(q.v), depth = Math.abs(r.dot(q.n)), rr = Math.sqrt(Math.max(0, R * R - depth * depth)); if (q.state === 'intact') this.fixtures.struck(q, u0, v0, rr); else this.fixtures.smash(q, u0, v0, rr);
    this.fracturePanel(q, ix, iy, R * 0.7);
    if (!q.shards || !q.range) return;
    const m = BREAKS[q.s.spec.material] ?? BREAKS.concrete, peak = Math.min(22, 6.5 + R * 2.6), rng = this.rng;
    for (const sh of q.shards) {
      if (!sh.alive) continue;
      const dx = sh.cx - u0, dy = sh.cy - v0, d = Math.hypot(dx, dy), a = Math.atan2(dy, dx), rim = rr * (1 + 0.07 * Math.sin(3 * a + b.seed) + 0.06 * Math.sin(5 * a - b.seed * 2)); // no hole is a circle
      const far = Math.hypot(d, depth), at = Math.max(0, (far - R * CORE) / m.front) * rng.range(0.85, 1.2) - lag;
      if (d > rim && !(d < rim * 1.2 && sh.area < 0.3)) { if (d < rim * 1.6 && this.hanging < (this.g.perf.tier ? 90 : 44) && rng.chance(0.35)) { this.hanging++; this.cut.n++; this.cut.area += sh.area; this.pry(q, sh, at + (0.25 + rng.next() ** 2) * m.cling + (d / rim - 1) * 0.5, q.n.clone().multiplyScalar(rng.range(0.1, 0.7)).setY(q.kind === 'slab' ? -0.4 : 0), undefined, true); } continue; }
      // One push for all of them: fastest where the blow lands, hardly any at the rim. Neighbours leave at nearly the same speed and turn the way the wall was bending.
      const e = Math.min(1, far / R), fall = (1 - e) ** 1.2, v = peak * fall + 0.35, k = clamp((0.6 / sh.area) ** 0.12, 0.8, 1.25), l = d + 0.05, ex = dx / l, ey = dy / l, side = peak * 0.22 * fall * Math.min(1, d / (0.3 * R));
      const vel = dir.clone().multiplyScalar(v * k).addScaledVector(q.u, ex * side).addScaledVector(q.v, ey * side).add(V(rng.range(-1, 1), rng.range(-0.5, 1), rng.range(-1, 1)).multiplyScalar(0.2 + v * 0.05));
      const bend = clamp((1.2 * peak * (1 - e) ** 0.2) / R, 0, 7) * Math.min(1, d * 1.5), turn = V().addScaledVector(q.u, ex).addScaledVector(q.v, ey).cross(dir).multiplyScalar(-bend).add(V(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)).multiplyScalar(0.5 + bend * 0.15));
      this.pry(q, sh, this.abrupt ? 0 : at, vel, turn); this.cut.n++; this.cut.area += sh.area;
    }
    this.settlePanel(q, dir, lag);
  }
  /** The break arrives at the panels further out. */
  private spreadOut(dt: number) {
    const most = this.g.perf.tier ? 16 : 4; let n = most - this.broke; this.broke = 0; const cut = this.cut; if (!this.spread.length) return; for (const o of this.spread) o.t -= dt; if (this.spread.length > most) this.spread.sort((a, b) => a.t - b.t);
    for (let i = 0; i < this.spread.length && n > 0; i++) {
      const o = this.spread[i], s = o.q.s, { b } = o; if (o.t > 0) continue; this.spread.splice(i--, 1); if (o.q.state === 'gone') continue; n--; cut.n = cut.area = 0; this.breach(o.q, b, o.lag - o.t); const t = cut.area * 0.8; s.damageTonnes += t;
      if (cut.n && (b.R > 4.5 || this.rng.chance(0.4))) { const c = o.q.o.clone().addScaledVector(o.q.u, o.q.w / 2).addScaledVector(o.q.v, o.q.h / 2), m = s.spec.material, k = clamp(b.R / 6, 0.4, 1); this.g.fx.jetOut(c, b.dir, 2, 7 * k, 2.6 * k, m); if (this.rng.chance(0.4)) this.g.fx.haze(c, 2.6 * k, 1, m, 0.34 * k); if (b.R > 4.5 && o.q.floor === 0 && o.q.kind === 'wall') this.g.fx.roll(c.setY(s.spec.y), 1, 4, 5, 2, m, 0.6); }
      if (b.byPlayer) this.tonnes += t; if (t) this.g.bus.emit('destroyed', { tonnes: t, byPlayer: b.byPlayer }); this.edges.add(s); this.g.structural.check(s);
    }
  }
  // ------------------------------------------------------------------ pieces on their way out
  /** Pieces that have broken free and still stand in their place, waiting for the break to open round them. To everything else in the game they have gone already. */
  private front: Loosening[] = []; private hanging = 0;
  private pry(q: Panel, s: Shard, t: number, v: Vector3, w?: Vector3, hang = false) {
    if (!s.alive) return; s.alive = false; this.dirtyCols.add(q); if (!q.range) { s.gone = true; this.fixtures.shaken(q); this.spawnDebris(q, s, v, false, w); return; }
    const o: Loosening = { q, s, r: q.range, t, v, w, hang, ease: hang ? 0.22 : 0.05, lift: 0, fresh: true }; if (t <= 0 && this.born < (this.g.perf.tier ? 44 : 18)) { this.leave(o); return; } q.going = (q.going ?? 0) + 1; this.front.push(o);
  }
  /** It comes away: from here on it is a piece of debris. */
  private leave(o: Loosening) {
    const { q, s } = o, d = this.spawnDebris(q, s, o.v, false, o.w); s.gone = true; this.fixtures.shaken(q); if (o.r.count) this.g.shards.blank(s.start, s.count); if (d && o.lift) this.levitate([d], o.lift);
  }
  private advance(dt: number) {
    const F = this.front, { perf, fx } = this.g; if (!F.length) return; let room = Math.max(perf.tier ? 40 : 14, Math.ceil(F.length / 7)), move = perf.tier ? 60 : 24;
    if (F.length > 30) F.sort((a, b) => b.t - a.t); // the longest due goes first
    for (let i = F.length - 1; i >= 0; i--) {
      const o = F[i], { q, s } = o; if (!o.fresh) o.t -= dt; o.fresh = false; const torn = !o.r.count || q.range !== o.r; // what it was part of is no longer drawn: it cannot stay
      if (o.t <= 0 || torn) { if (room-- <= 0 && !torn) continue; F[i] = F[F.length - 1]; F.pop(); if (o.hang) this.hanging--; this.leave(o); q.going!--; if (!q.going) this.bared(q); continue; }
      if (o.hang && this.rng.next() < dt * 4) fx.jetOut(q.o.clone().addScaledVector(q.u, s.cx).addScaledVector(q.v, s.cy), DOWNV, 1, 0.7, 0.3, q.s.spec.material);
      if (o.t < o.ease && move-- > 0) this.loosened(o, 1 - o.t / o.ease);
    }
  }
  /** The last moments in the wall: a crack opens all round the piece, and it shifts and tilts a little the way it is about to go. */
  private loosened(o: Loosening, k: number) {
    const { q, s } = o, a = k * k, c = this.tc.copy(q.o).addScaledVector(q.u, s.cx).addScaledVector(q.v, s.cy), l = o.v.length() || 1, far = Math.min(0.07, l * 0.02) * a, ax = this.ta.copy(o.w ?? this.ta.copy(q.n).cross(o.v)); const al = ax.length(); this.tq.setFromAxisAngle(al > 1e-4 ? ax.divideScalar(al) : UP, al > 1e-4 ? 0.06 * a : 0);
    const f = this.pose; Object.assign(f, q); f.u = this.pu.copy(q.u).applyQuaternion(this.tq); f.v = this.pv.copy(q.v).applyQuaternion(this.tq); f.n = this.pn.copy(q.n).applyQuaternion(this.tq); f.o = this.po.copy(c).addScaledVector(o.v, far / l).addScaledVector(DOWNV, o.hang ? 0.03 * a : 0).addScaledVector(f.u, -s.cx).addScaledVector(f.v, -s.cy);
    this.g.shards.reopen(s.start, s.count); this.writePrism(f, s, 0, null);
  }
  private pose = {} as Panel; private tc = V(); private ta = V(); private tq = new Quaternion(); private pu = V(); private pv = V(); private pn = V(); private po = V();
  /** The last piece has left a panel: what remains is its edge, or nothing. */
  private bared(q: Panel) { if (q.state === 'fractured') this.rebar(q); else if (q.state === 'gone') { this.g.shards.free(q.range); q.range = null; } }
  // ------------------------------------------------------------------ falling pieces hit things
  private hitBudget = 0;
  /** What lands on a wall, a floor, a car or the street leaves its mark there, by the energy it really arrives with. */
  contact(c: Contact) {
    for (const [a, b] of [[c.a, c.b], [c.b, c.a]] as const) {
      if (a.type !== 'shard' || c.speed < 4 || c.energy < 900) continue; const d = a.ref as Debris; if (d.held || this.hitBudget <= 0) return; const t = d.body.translation(), p = V(t.x, t.y, t.z), v = this.g.phys.preVel.get(d.body.handle), dir = v ? v.clone().normalize() : DOWNV.clone();
      if (b.type === 'structure') {
        const s = b.ref as Structure, q = b.part as Panel | 'core' | undefined; this.hitBudget--; const at = p.addScaledVector(dir, d.size * 0.4); this.g.fx.chips(at, dir.clone().multiplyScalar(-2).setY(1.6), 3 + c.energy / 9000, 0.07 + d.size * 0.02, s.spec.material, d.size * 0.5); this.g.fx.jetOut(at, dir.clone().negate().setY(0.4), 1 + c.energy / 20000, 2, 0.45 + d.size * 0.2, s.spec.material);
        if (q && q !== 'core') this.mark(q, c.energy > 9000 ? 3 : c.energy > 3000 ? 2 : 1); const R = this.radiusFor(c.energy, s.spec.material) * 0.8; if (R > 0.62 && s.active) this.damage(s, at, dir, Math.min(R, 1.6), false); this.g.bus.emit('chipped', { p: at, energy: c.energy, material: s.spec.material });
      } else if (b.type === 'ground') { if (c.energy < 5000) return; this.hitBudget--; const y = this.g.ground.heightAt(p.x, p.z); if (p.y - y < 3) { p.y = y; this.g.react.pave(p, c.energy * 0.5); this.g.fx.roll(p, d.size * 0.4, 4 + c.energy / 15000, 1.6 + c.speed * 0.16, 0.4 + d.size * 0.25, d.mat, 0.5); this.g.fx.chips(p, V(0, 2.4, 0), 2 + c.energy / 9000, 0.07, 'asphalt', d.size); } }
      else if (b.type === 'prop' && !b.ref.held && c.energy > 1600) { this.hitBudget--; this.g.props.hit(b.ref, p, dir, Math.min(c.energy * 0.6, 160000), false, false); }
      return;
    }
  }
  // ------------------------------------------------------------------ painted damage
  /** Raises the cracks, soot or darkness on a panel. Never heals it. */
  mark(p: Panel, crack: number, soot = 0, dark = false) {
    if (p.state === 'gone') return; const w = Math.max(p.wound & 3, crack) | (Math.max((p.wound >> 2) & 3, Math.min(3, soot)) << 2) | (dark ? 16 : p.wound & 16); if (w === p.wound) return; p.wound = w;
    if (p.quad >= 0) this.g.chunks[p.s.chunk].wound(p.quad, w); if (p.range?.count) this.g.shards.wound(p.range, w); this.fixtures.wound(p, w);
  }
  /** Cracks run out from a blow into the walls around it. */
  private crackAround(s: Structure, p: Vector3, R: number) {
    if (R < 0.3 || s.spec.kind === 'highway' || s.spec.material === 'glass' && R < 0.8) return; const fh = s.spec.fh, vf = (BREAKS[s.spec.material] ?? BREAKS.concrete).front * 3, r = R * 3 + 0.8, f0 = Math.max(0, Math.floor((p.y - s.spec.y - r) / fh)), f1 = Math.min(s.top - 1, Math.floor((p.y - s.spec.y + r) / fh));
    for (let f = f0; f <= f1; f++) for (const row of s.walls[f]) for (const q of row) if (q.state !== 'gone') { const d = panelDist(q, p); if (d < r) this.runs.push({ q, k: d < R * 1.3 ? 3 : d < R * 2.1 ? 2 : 1, t: d / vf }); }
  }
  /** Cracks race ahead of the break that follows them. */
  private runs: { q: Panel; k: number; t: number }[] = [];
  private crackOn(dt: number) { const A = this.runs; let n = this.g.perf.tier ? 60 : 24; for (let i = A.length - 1; i >= 0; i--) { const o = A[i]; if ((o.t -= dt) > 0 || n-- <= 0) continue; A[i] = A[A.length - 1]; A.pop(); this.mark(o.q, o.k); } }
  /** Something huge has come down next door: the walls that face it crack, and some of their windows go. Opening up a building costs a few milliseconds, so at most one new one a time. */
  jar(p: Vector3, r: number, k: number) {
    let fresh = 1, room = this.g.perf.tier ? 30 : 12; for (const s of this.near(p, r)) {
      const S = s.spec; if (S.kind === 'highway' || S.skeleton || (Math.abs(p.x - S.x) < s.w / 2 && Math.abs(p.z - S.z) < s.d / 2) || (!s.active && fresh-- <= 0)) continue; this.activate(s);
      for (let f = 0; f < s.top && room > 0; f++) for (let side = 0; side < 4; side++) { const n = SIDES[side].n; if ((p.x - S.x) * n.x + (p.z - S.z) * n.z < s.reach(side)) continue; for (const q of s.walls[f][side]) { const d = panelDist(q, p); if (d < r && room > 0 && (q.wound & 3) < 2 && this.rng.chance(k * (1 - d / r))) { room--; this.runs.push({ q, k: this.rng.chance(0.3) ? 2 : 1, t: d / 120 }); } } }
    }
  }
  /** Fire blackens the walls it licks. */
  scorch(s: Structure, p: Vector3, r: number) { if (s.active) for (const f of s.walls) for (const row of f) for (const q of row) if (q.state !== 'gone' && Math.abs(q.o.y - p.y) < r + 5) { const c = q.o.clone().addScaledVector(q.u, q.w / 2).addScaledVector(q.v, q.h / 2), up = p.y < c.y ? 0.6 : 1.2, d = Math.hypot(c.x - p.x, (c.y - p.y) * up, c.z - p.z); if (d < r) this.mark(q, 0, ((q.wound >> 2) & 3) + 1); } }
  /** The power goes: every window in the building turns dark. */
  blackout(s: Structure) { if (s.dark || s.spec.kind === 'highway') return; s.dark = true; this.activate(s); for (const f of s.walls) for (const row of f) for (const q of row) this.mark(q, 0, 0, true); }
  private lifted: { d: Debris; t: number }[] = [];
  /** Broken pieces forget their weight for a moment, hang in the air, then drop. */
  levitate(list: Debris[], secs: number) { for (const o of this.front) if (o.fresh) o.lift = secs; for (const d of list) { if (this.lifted.length > 60) return; if (d.held || d.mass > 6000) continue; d.body.setGravityScale(-0.12, true); const v = d.body.linvel(); d.body.setLinvel({ x: v.x * 0.35, y: Math.abs(v.y) * 0.3 + 0.8, z: v.z * 0.35 }, true); this.lifted.push({ d, t: secs * (0.7 + Math.random() * 0.6) }); } }

  /** Drops pieces nothing holds up and updates the panel's remaining strength. */
  settlePanel(q: Panel, dir: Vector3, lag = 0) {
    if (!q.shards) return; const r = this.rng, c = (BREAKS[q.s.spec.material] ?? BREAKS.concrete).cling * 1.7, go = (s: Shard, t: number) => this.pry(q, s, this.abrupt ? 0 : t, dir.clone().multiplyScalar(r.range(0.2, 0.9)).add(V(r.range(-0.3, 0.3), 0, r.range(-0.3, 0.3)))); // nothing but its weight pulls these out
    for (const i of floating(q.shards)) go(q.shards[i], (0.05 + r.next() * 0.22) * c - lag);
    let a = 0, full = 0;
    for (const s of q.shards) { full += s.area; if (s.alive) a += s.area; }
    q.frac = full ? a / full : 0;
    if (q.frac < 0.26) {
      for (const s of q.shards) go(s, (0.1 + (s.cy / q.h) * 0.2 + r.next() * 0.25) * c);
      this.edges.add(q.s); q.frac = 0; q.state = 'gone'; this.g.shards.free(q.rebar); q.rebar = null; if (!q.going) { this.g.shards.free(q.range); q.range = null; } this.dirtyCols.add(q);
    } else if (!q.going) this.rebar(q);
  }
  /** Breaks a panel completely. keep is the share of it that becomes solid bodies; the rest falls all the same, but nothing pushes on it. */
  shatterPanel(q: Panel, vel: Vector3, keep = 0.5) {
    if (q.state === 'gone') return; const whole = q.state === 'intact' || q.state === 'glassless';
    if (whole) {
      if (q.kind === 'wall') this.splitStrip(q.s, q.floor, q.side); if (q.state === 'intact') this.breakGlass(q, false);
      this.hideIntact(q); this.hideExtras(q.s, q); this.g.shards.free(q.range); q.range = null;
      const hi = this.g.perf.tier > 0, few = ++this.burst > (hi ? 26 : 8); // it goes straight to pieces, without being drawn as a cracked wall first
      q.shards = fracture(q.w, q.h, q.kind === 'wall' && !q.s.spec.skeleton ? WINDOWS[q.layer] ?? NONE : NONE, q.w * this.rng.range(0.25, 0.75), q.h * this.rng.range(0.25, 0.75), 0.9, this.rng, few ? 0.3 : hi ? 0.65 : 0.45);
    }
    this.strip(q, true, vel.clone().multiplyScalar(0.7).addScaledVector(q.n, 0.8));
    if (q.shards) for (const s of q.shards) {
      if (!s.alive) continue; s.alive = false; const k = clamp((0.6 / s.area) ** 0.2, 0.7, 1.5), v = vel.clone().multiplyScalar(k * this.rng.range(0.6, 1.2)).add(this.tv.set(this.rng.range(-1, 1), this.rng.range(-0.4, 0.9), this.rng.range(-1, 1)));
      if (this.rng.next() < keep) this.spawnDebris(q, s, v); else if (s.area > 0.12) this.fling(q, s, q.o.clone().addScaledVector(q.u, s.cx).addScaledVector(q.v, s.cy).addScaledVector(q.n, -q.t / 2), v, false);
    }
    this.g.shards.free(q.rebar); q.rebar = null; this.g.shards.free(q.range); q.range = null; q.shards = null; q.state = 'gone'; q.frac = 0; this.dirtyCols.add(q); this.edges.add(q.s);
  }
  private burst = 0;
  /** Pops windows in a radius without breaking walls (shouts, claps, shock waves). The panes go one after another, outwards along each floor. */
  shatterGlass(p: Vector3, r: number, max = 24) {
    let n = 0, fresh = this.g.perf.tier ? 2 : 1; const found = this.found; found.length = 0; // opening up a building costs a few milliseconds, so not a whole street at once
    for (const s of this.near(p, r)) {
      if (s.spec.skeleton || s.spec.kind === 'highway' || (!s.active && fresh-- <= 0)) continue;
      this.activate(s); const fh = s.spec.fh, f0 = Math.max(0, Math.floor((p.y - r - s.spec.y) / fh)), f1 = Math.min(s.top - 1, Math.floor((p.y + r - s.spec.y) / fh));
      for (let f = f0; f <= f1; f++) for (let side = 0; side < 4; side++) for (const q of s.walls[f][side]) if ((q.state === 'intact' || q.panes) && !q.due && WINDOWS[q.layer]) { const d = panelDist(q, p); if (d < r) found.push([d, q]); }
    }
    found.sort((a, b) => a[0] - b[0]); for (const [d, q] of found) { if (n >= max) break; n++; q.due = true; this.panes.push({ q, t: (d - found[0][0]) / 42 + this.rng.range(0, 0.05) }); }
    return n;
  }
  private found: [number, Panel][] = []; private panes: { q: Panel; t: number }[] = [];
  /** Sends the windows of one floor out one bay after another, as when the frame around them twists. */
  unzip(s: Structure, f: number, side: number) { const row = s.walls[f]?.[side]; if (!row) return; const back = this.rng.chance(0.5); row.forEach((q, i) => { if (q.state === 'intact' && !q.due) { q.due = true; this.panes.push({ q, t: (back ? row.length - 1 - i : i) * 0.07 }); } }); }
  private popGlass(dt: number) { let n = this.g.perf.tier ? 8 : 3; const P = this.panes; for (let i = 0; i < P.length; i++) { const o = P[i]; o.t -= dt; if (o.t > 0 || n <= 0) continue; P[i--] = P[P.length - 1]; P.pop(); o.q.due = false; if (o.q.state === 'intact') { n--; this.breakGlass(o.q); } else if (o.q.panes) { n--; this.fixtures.smash(o.q); } } }

  // ------------------------------------------------------------------ coming back to it
  /** Everything needed to put a damaged building back exactly as it was left. */
  snapshot(s: Structure): Snapshot { const panels: Snapshot['panels'] = [], take = (p: Panel, l: number, k: number, i: number) => { if (p.state !== 'intact' || p.wound) panels.push([l, k, i, p.state, p.wound, p.frac, p.shards?.filter((x) => x.alive) ?? null]); }; s.walls.forEach((f, l) => { if (l < s.top) f.forEach((row, k) => row.forEach((p, i) => take(p, l, k, i))); }); s.slabs.forEach((sl, l) => sl.panels.forEach((p, i) => take(p, l, 4, i))); return { top: s.top, core: [...s.core], roofGone: s.roofGone, furnished: [...s.furnished], tonnes: s.damageTonnes, byPlayer: s.byPlayer, dark: !!s.dark, lost: s.extras.map((e) => (e.gone ? true : e.lost ?? null)), panels }; }
  /** Gives one panel the damage it is known to have. */
  private seat(p: Panel, state: Panel['state'], wound: number, frac: number, list: Shard[] | null) {
    const { s } = p, { shards } = this.g, l = p.floor, k = p.kind === 'wall' ? p.side : 4;
      if (k < 4) this.splitStrip(s, l, k); if (state === 'gone') this.strip(p, false); this.hideIntact(p); if (k < 4 && s.spec.kind === 'highway') this.hideExtras(s, p); p.state = state; p.frac = frac; p.wound = wound; p.shards = list && state !== 'gone' ? list.map((x) => ({ ...x, nb: [], anchored: true })) : null; this.dirtyCols.add(p);
      if (p.shards?.length) { let total = 0; for (const x of p.shards) { x.count = prismVerts(x.pts.length / 2); x.start = total; total += x.count; } this.makeRoom(total); p.range = shards.begin(total); if (p.range) for (const x of p.shards) { x.start += p.range.start; this.writePrism(p, x, 0, null); } if (k < 4 && state !== 'gone') { if (state === 'glassless') p.broken = 255; this.fixtures.mount(p, true); } }
  }
  /** Damage somebody else has done to a panel, which may already be damaged here. What is missing afterwards comes loose. */
  adopt(p: Panel, state: Panel['state'], wound: number, frac: number, list: Shard[] | null) {
    const c = p.o.clone().addScaledVector(p.u, p.w / 2).addScaledVector(p.v, p.h / 2), m = p.s.spec.material, was = p.frac, { fx } = this.g;
    if (state === 'gone') { this.shatterPanel(p, p.n.clone().multiplyScalar(1.5), 0.3); fx.jetOut(c, p.n, 2, 4, 1.4, m); }
    else if (state === 'glassless') { if (p.state === 'intact') this.breakGlass(p); }
    else if (state === 'fractured') { const had = p.state === 'intact' ? [0, 1] : p.panes?.map((o) => o.w) ?? []; this.g.shards.free(p.range); this.g.shards.free(p.rebar); p.range = p.rebar = null; this.seat(p, state, Math.max(wound & 3, p.wound & 3) | Math.max(wound & 12, p.wound & 12) | ((wound | p.wound) & 16), frac, list); this.fixtures.lost(p, had); this.rebar(p); if (was - frac > 0.02) { fx.jetOut(c, p.n, 2, 5, 1, m); fx.chips(c, p.n.clone().multiplyScalar(4), 4 + (was - frac) * 12, 0.14, m, 1); } }
    this.mark(p, wound & 3, (wound >> 2) & 3, !!(wound & 16)); if (state !== 'intact') { this.edges.add(p.s); this.g.structural.check(p.s); }
  }
  restore(s: Structure, m: Snapshot, key = '') {
    this.activate(s); if (m.top < s.top) this.g.structural.cut(s, m.top); const { shards } = this.g; s.core = [...m.core]; s.furnished = new Set(m.furnished); s.damageTonnes = m.tonnes; s.byPlayer = m.byPlayer; s.dark = m.dark;
    for (const [l, k, i, state, wound, frac, list] of m.panels) {
      if (k === 4) { if (l > s.top || !s.slabs[l]) continue; this.splitSlab(s, l); } const p = k === 4 ? s.slabs[l].panels[i] : s.walls[l]?.[k]?.[i]; if (!p || p.state === 'gone') continue; if (state === 'intact') { this.mark(p, wound & 3, (wound >> 2) & 3, !!(wound & 16)); continue; }
      this.seat(p, state, wound, frac, list);
    }
    if (m.roofGone) this.dropRoof(s, true); s.extras.forEach((e, i) => { const l = m.lost[i]; if (!l || e.gone) return; this.hideExtra(s, e); if (l === true) { e.gone = true; return; } e.lost = [...l]; const n = l.length, runs: [number, number][] = []; for (let j = 0; j < n; j++) if (!l[j]) { const q = runs[runs.length - 1]; if (q && q[1] === j) q[1]++; else runs.push([j, j + 1]); } if (!runs.length) return; e.range = shards.begin(runs.length * 36); if (e.range) for (const [a, b] of runs) this.boxQuads(s.stretch(e, a, b), e.layer, e.tint, 0); });
    if (key) for (const u of this.rubble) if (u.was === key) { u.on = s; u.was = undefined; }
  }

  update(dt: number) {
    this.born = this.flung = this.burst = 0; this.pelts = this.g.perf.tier ? 6 : 3; this.hitBudget = this.g.perf.tier ? 5 : 2; if (this.riding.length) this.ride(); if (dt > 0) { for (const q of this.torn) { this.torn.delete(q); this.settlePanel(q, q.n); } this.fixtures.update(); this.sweep(); this.crackOn(dt); this.spreadOut(dt); this.advance(dt); this.popGlass(dt); } for (const s of this.edges) { this.edges.delete(s); if (s.active) this.trimEdges(s); if (!this.g.perf.tier) break; }
    { const a = this.g.shards.alloc; if (a.used > a.capacity * 0.86) this.clear(this.g.perf.tier ? 30 : 14); } // a few at a time and ahead of need
    for (const w of this.waiting.splice(0, this.g.perf.tier ? 200 : 70)) this.fling(...w); if (dt > 0) { this.loose.step(dt, this.g.phys.gravity); for (const o of this.loose.pieces) this.g.shards.setBody(o.ref.slot, o.p, o.q); } { let n = this.g.perf.tier ? 5 : 2; for (const d of this.toSplit) { if (n-- <= 0) break; this.toSplit.delete(d); this.splitDebris(d); } if (this.toSplit.size > 30) this.toSplit.clear(); }
    for (let i = this.lifted.length - 1; i >= 0; i--) { const q = this.lifted[i]; q.t -= dt; const on = this.debris.includes(q.d); if (on && Math.random() < dt * 6) { const t = q.d.body.translation(); this.g.glow.mote(V(t.x, t.y, t.z), V(0, 0.4, 0), 0.5, 0.05, 0.4, 0xe2c2ff, 0x5a1fc0, 0, 0); } if (q.t <= 0 || !on) { if (on) q.d.body.setGravityScale(1, true); this.lifted.splice(i, 1); } }
    { const d = this.debris[(this.watch = (this.watch + 1) % (this.debris.length || 1))]; if (d && !d.held && this.g.phys.hangs(d.body, d.size * 0.6 + 0.35)) d.body.wakeUp(); }
    let k = 0;
    for (const p of this.dirtyCols) { this.rebuildCols(p); this.dirtyCols.delete(p); if (++k > 24) break; }
    let far = 2; const eye = this.g.player.pos; // far behind him a few a frame are laid down early, so that `bed` finds little left
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i], t = d.body.translation();
      d.age += dt;
      if (d.body.isSleeping()) { d.still += dt; if (!d.held && (d.age > 25 ? d.age > 60 || this.resting(d) : far > 0 && (t.x - eye.x) ** 2 + (t.z - eye.z) ** 2 > 14400 && far-- > 0)) this.settle(i); continue; }
      const lv = d.body.linvel(), av = d.body.angvel(); d.still = lv.x * lv.x + lv.y * lv.y + lv.z * lv.z < 0.0225 && av.x * av.x + av.y * av.y + av.z * av.z < 0.09 ? d.still + dt : 0;
      if (!(t.y > -6)) { this.g.shards.free(d.range); this.g.shards.freeSlot(d.slot); this.g.phys.removeBody(d.body); this.debris.splice(i, 1); continue; }
      this.g.shards.setBody(d.slot, t, d.body.rotation() as any);
    }
  }
}

export interface Snapshot { top: number; core: number[]; roofGone: boolean; furnished: number[]; tonnes: number; byPlayer: boolean; dark: boolean; lost: (true | boolean[] | null)[]; panels: [level: number, side: number, bay: number, state: Panel['state'], wound: number, frac: number, shards: Shard[] | null][] }
const NONE: [number, number, number, number][] = [], SLAB: RGB = [0.95, 0.95, 0.95], BACK: RGB = [0.85, 0.85, 0.85], BRICK: RGB = [1.05, 0.72, 0.6], ROUGH: RGB = [1, 0.98, 0.95];
interface Rubble { /** Set while the building it lies in is put away. */ was?: string; r: Range; x: number; y: number; z: number; on: Structure | null; area: number; half: number; heap?: Heap }
interface LooseRef { range: Range; slot: number }
const DOWN = { x: 0, y: -1, z: 0 }, ZERO = V(), DOWNV = V(0, -1, 0);
export function panelDist(q: Panel, p: Vector3) {
  const rx = p.x - q.o.x, ry = p.y - q.o.y, rz = p.z - q.o.z;
  const a = rx * q.u.x + ry * q.u.y + rz * q.u.z, b = rx * q.v.x + ry * q.v.y + rz * q.v.z, c = rx * q.n.x + ry * q.n.y + rz * q.n.z;
  return Math.hypot(Math.max(0, -a, a - q.w), Math.max(0, -b, b - q.h), Math.max(0, c, -c - q.t));
}
function stripShards(w: number, h: number, wins: readonly (readonly number[])[]): Shard[] {
  const v0 = wins[0][1] * h, v1 = wins[0][3] * h, r: number[][] = [];
  if (v0 > 0.02) r.push([0, 0, w, v0]);
  if (v1 < h - 0.02) r.push([0, v1, w, h]);
  let x = 0;
  for (const q of wins) { if (q[0] * w - x > 0.02) r.push([x, v0, q[0] * w, v1]); x = q[2] * w; }
  if (w - x > 0.02) r.push([x, v0, w, v1]);
  return r.map(([a, b, c, d]) => ({ pts: [a, b, c, b, c, d, a, d], cx: (a + c) / 2, cy: (b + d) / 2, area: (c - a) * (d - b), anchored: true, nb: [], alive: true, start: 0, count: 0 }));
}
