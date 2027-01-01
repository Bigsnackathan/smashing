import { Quaternion, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V, clamp } from '../core/util';
import { GROUPS, RAPIER, type Body, type Collider, type Contact } from '../physics/PhysicsSystem';
import type { Range } from '../render/ShardMesh';
import { L } from '../render/TextureLab';
import { MATERIALS, StressGraph, prismVerts, type Plan, type StressNode } from 'physx-1';
import { SIDES, Structure, type Extra, type Panel } from './Structure';

/**
 * A falling section of building: one rigid body. Its lowest storey is not part of the body any more. It is what the rest comes down on:
 * its walls hold, buckle outwards and burst bay by bay, and by how much they still resist on each side the section slows, leans and turns.
 */
interface Block { body: Body; slot: number; /** The roof and what stands on it. */ range: Range; s: Structure; w: number; h: number; d: number; hp: number; age: number; byPlayer: boolean; broken: boolean;
  /** Storeys by number, from the bottom of the section up. lo is the one being crushed, hi is one past the highest. */
  floors: Storey[]; lo: number; hi: number; col: Collider | null; /** The speed it arrived with, when the body itself has struck something. */ hit: Vector3 | null; next: number; /** Its velocity a frame ago. */ was: Vector3; still: number; /** On its side: every storey lands at once. */ flat: boolean; crushed: number; top: Extra['box'][];
  /** The storey under load: drawn anew every frame. */ zone: Range | null; /** The bays that have a place in it. */ held: Set<Bay>; /** How far open it was when last drawn. */ drawn: number[]; pressed: number; /** How far open each side of it still is, as a share of its height. */ open: number[]; /** What it stands on. */ under: any; /** Height of the rubble it has made so far. */ pile: number; /** Share of its strength left: falls while it only just stands. */ tired: number; /** Tonnes counted as each storey goes. */ tonnes: number; gable: boolean; /** Height of the sections that came down before it. */ heap: number;
  /** Set when only part of a floor tore off: its panels, relative to the body's starting point. */ parts?: Part[] }
/** One wall bay of a storey in a falling section, in the space of the section. limit: how far the storey closes before this bay bursts. */
interface Bay { p: Panel; o: Vector3; side: number; limit: number; out: number; gone: boolean }
interface Storey { range: Range | null; bays: Bay[]; /** How much of each side carries. */ sides: number[] }
interface Part { p: Panel; o: Vector3 }
/** The load-bearing model of one building: which parts exist and what holds what. */
interface Frame { g: StressGraph; walls: number[][][]; slabs: number[][]; cores: number[]; roof: number; t: number; groan: number }
interface Ref { f: number; p?: Panel; cell?: number; core?: boolean }

export interface Support { cap: number; side: number[]; weakest: number }

/** Remaining load capacity of one floor, from the area left in each wall and the core. */
export function supportOf(s: Structure, f: number): Support {
  const side: number[] = [];
  let sum = 0, n = 0;
  for (let k = 0; k < 4; k++) { let a = 0; for (const p of s.walls[f][k]) a += p.frac; const c = s.walls[f][k].length; side.push(a / c); sum += a; n += c; }
  const cw = s.spec.core ? n * 0.55 : 0;
  let weakest = 0; for (let k = 1; k < 4; k++) if (side[k] < side[weakest]) weakest = k;
  return { cap: (sum + cw * (s.core[f] ?? 0)) / (n + cw), side, weakest };
}
export class StructuralDamageSystem {
  readonly blocks: Block[] = [];
  private failing: Structure[] = [];
  collapses = 0;
  constructor(private g: Game) {}

  private frames = new Map<Structure, Frame>(); private working = new Set<Structure>();

  /** The structure has left the world. */
  forget(s: Structure) { this.frames.delete(s); this.drawing.delete(s); this.working.delete(s); this.failing = this.failing.filter((q) => q !== s); }

  /** Called after damage: the building's loads are worked out again until it stands still or comes down. */
  check(s: Structure) {
    if (!s.active || s.top <= 0) return;
    if (s.spec.kind !== 'highway') { this.working.add(s); return; }
    const sup = supportOf(s, 0); if (s.failing <= 0 && (sup.cap < 0.55 || sup.side[sup.weakest] < 0.16)) this.fail(s, 0);
  }
  /** Nothing at all left standing in this storey or the next: only thin air under the rest. */
  private bare(s: Structure, f: number) { return supportOf(s, f).cap < 0.02 && (f + 1 >= s.top || supportOf(s, f + 1).cap < 0.02); }
  /** The same building has begun to fall in a friend's game: it goes the same way here. */
  follow(s: Structure, f: number, lean: Vector3) { this.fail(s, f); s.lean.copy(lean); }
  private fail(s: Structure, f: number) {
    s.failFloor = f; s.lean.set(0, 0, 0); const sup = supportOf(s, f);
    for (let k = 0; k < 4; k++) s.lean.addScaledVector(SIDES[k].n, 1 - sup.side[k]); if (this.g.coop?.met) this.g.coop.fell(this.g.coop.ruins.id(s), f, s.lean);
    s.failing = 0.14 + clamp(sup.cap / 0.24, 0, 1) * clamp(0.3 + (s.top - f) * s.spec.fh * 0.012, 0.3, 0.9); s.failFor = s.failing; this.failing.push(s); // the more is left, the longer it fights
    this.g.destruct.unzip(s, f, sup.weakest); this.g.bus.emit('strain', { p: V(s.spec.x, s.spec.y + (f + 0.5) * s.spec.fh, s.spec.z), k: 0.5, size: Math.max(s.w, s.d) });
    this.g.bus.emit('failing', { p: V(s.spec.x, s.spec.y + f * s.spec.fh, s.spec.z), size: Math.max(s.w, s.height * 0.5) });
  }

  /** Describes the undamaged building to Physx-1: walls stand on walls, floors tie them together, the core takes its share. */
  private *framing(s: Structure): Generator<void, Frame> {
    const sp = s.spec, g = new StressGraph(this.g.phys.gravity), rho = MATERIALS[sp.material].density, base = g.node(V(sp.x, sp.y - 1, sp.z), 0, null, true), walls: number[][][] = [], slabs: number[][] = [[]], cores: number[] = [], cw = s.w / s.gx, cd = s.d / s.gz;
    for (let f = 0; f < sp.ny; f++) {
      if (f % 3 === 2) yield; const ring: number[] = [], y = sp.y + (f + 0.5) * sp.fh; walls.push([]);
      for (let k = 0; k < 4; k++) {
        const row = s.walls[f][k].map((p) => { const c = p.o.clone().addScaledVector(p.u, p.w / 2); c.y = y; const i = g.node(c, p.w * p.h * p.t * rho * 0.75, { f, p } satisfies Ref); g.bond(i, f ? walls[f - 1][k][p.bay] : base, p.w * p.t * 40, f); return i; });
        walls[f].push(row); ring.push(...row);
      }
      ring.forEach((a, i) => g.bond(a, ring[(i + 1) % ring.length], 6));
      if (sp.core) { const i = g.node(V(sp.x, y, sp.z), s.w * s.d * 0.09 * sp.fh * 120, { f, core: true } satisfies Ref); g.bond(i, f ? cores[f - 1] : base, (s.w + s.d) * 9, f); cores.push(i); }
      const cells: number[] = [], thick = s.slabPanel(f + 1, 0, 0).t;
      for (let iz = 0; iz < s.gz; iz++) for (let ix = 0; ix < s.gx; ix++) {
        const x = sp.x - s.w / 2 + (ix + 0.5) * cw, z = sp.z + s.d / 2 - (iz + 0.5) * cd, i = g.node(V(x, sp.y + (f + 1) * sp.fh, z), cw * cd * thick * MATERIALS[sp.material === 'wood' ? 'wood' : 'concrete'].density, { f, cell: cells.length } satisfies Ref);
        if (ix) g.bond(i, cells[cells.length - 1], 9); if (iz) g.bond(i, cells[cells.length - s.gx], 9); cells.push(i);
        for (const w of ring) { const n = g.nodes[w]; if (Math.abs(n.x - x) < cw / 2 + 0.6 && Math.abs(n.z - z) < cd / 2 + 0.6) g.bond(i, w, 12); }
        if (sp.core && Math.abs(x - sp.x) < s.w * 0.15 + cw / 2 && Math.abs(z - sp.z) < s.d * 0.15 + cd / 2) g.bond(i, cores[f], 14);
      }
      slabs.push(cells);
    }
    const fr: Frame = { g, walls, slabs, cores, roof: g.nodes[slabs[sp.ny][0]].mass, t: 0, groan: 0 }; const load = this.carry(s, fr), key = [sp.material, sp.nx, sp.nz, sp.ny, sp.bw, sp.bd, sp.fh, sp.core, sp.skeleton, s.gx, s.gz, sp.roof, Math.round(load)].join(), plan = this.plans.get(key);
    if (!plan || !g.adopt(plan)) { yield; yield* g.designing(this.g.perf.tier ? 60 : 20, 2.6, 2.4, this.bending); this.plans.set(key, g.plan); if (this.plans.size > 60) this.plans.delete(this.plans.keys().next().value!); }
    this.frames.set(s, fr); if (this.frames.size > 40) for (const k of this.frames.keys()) if (k !== s && !this.working.has(k)) { this.frames.delete(k); break; }
    return fr;
  }
  /** Designs by building plan: a street is made of a handful of them, and each has to be worked out only once. */
  private plans = new Map<string, Plan>(); private drawing = new Map<Structure, Generator<void, Frame>>();
  /** Weight of whatever still stands on this building's roof. */
  private carry(s: Structure, fr: Frame): number { let m = 0; for (let a = s.above; a; a = a.above) m += a.w * a.d * a.top * a.spec.fh * 130; const top = fr.slabs[s.spec.ny]; for (const i of top) fr.g.nodes[i].mass = fr.roof + m / top.length; return m; }

  private think(s: Structure) {
    const fr = this.frames.get(s)!, { g } = fr, ny = s.spec.ny; this.carry(s, fr);
    for (let f = 0; f < ny; f++) {
      const on = f < s.top; fr.walls[f].forEach((row, k) => row.forEach((i, b) => { const q = s.walls[f][k][b]; g.set(i, on ? q.frac : 0); }));
      const sl = s.slabs[f + 1]; fr.slabs[f + 1].forEach((i, c) => g.set(i, on ? (sl.split ? sl.panels[c].frac : 1) : 0));
      if (fr.cores[f] !== undefined) g.set(fr.cores[f], on ? s.core[f] : 0);
    }
    const r = g.relax(s.top > 8 ? 10 : 6);
    for (const b of r.broken) if (b.level !== undefined) { // crushed: the wall under the load bursts
      const ref = (g.nodes[b.a].ref ?? g.nodes[b.b].ref) as Ref, q = ref.p; if (ref.core && s.core[ref.f]) s.core[ref.f] *= 0.5;
      if (q && q.state !== 'gone' && this.crush-- > 0) { this.g.destruct.shatterPanel(q, q.n.clone().multiplyScalar(2.5), 0.45); this.g.fx.jetOut(V(g.nodes[b.a].x, g.nodes[b.a].y, g.nodes[b.a].z), q.n, 3, 6, 1, s.spec.material); }
    }
    // Overloaded walls show it before they give way
    let shown = 0; for (const b of g.bonds) if (b.level !== undefined && b.alive && b.strain > 0.55 && shown < 14) for (const e of [b.a, b.b]) { const q = (g.nodes[e].ref as Ref | null)?.p, k = b.strain > 0.85 ? 3 : b.strain > 0.7 ? 2 : 1; if (q && (q.wound & 3) < k) { shown++; this.g.destruct.mark(q, k); if (k > 1) this.joint(q); if (k > 2 && q.quad >= 0) this.g.chunks[s.chunk].bend(q.quad, q.o, q.u, q.v, q.n, q.w, q.h, 0, 0.1); } }
    if (r.worst > 0.8 && fr.groan <= 0) { fr.groan = 1.6; const f = r.broken[0]?.level ?? 0; const p = V(s.spec.x, s.spec.y + f * s.spec.fh, s.spec.z); this.g.bus.emit('failing', { p, size: s.w }); this.g.bus.emit('strain', { p, k: clamp(r.worst * 0.6, 0, 0.7), size: Math.max(s.w, s.d) }); }
    // A storey with hardly anything left to stand on takes all above it down in one go.
    const all = this.all.fill(0, 0, ny), left = this.left.fill(0, 0, ny); for (const b of g.bonds) if (b.level !== undefined) { all[b.level] += b.k; if (b.alive) left[b.level] += b.k * Math.min(g.nodes[b.a].whole, g.nodes[b.b].whole); }
    for (let f = 0; f < s.top; f++) {
      const sup = supportOf(s, f); // or with one whole side cut out from under it
      if (left[f] < all[f] * 0.24 || sup.side[sup.weakest] < 0.13) { this.fail(s, f); return; }
    }
    for (const is of r.islands) this.tear(s, is);
    const roof = s.above && s.above.top > 0 ? fr.slabs[ny].filter((i) => g.nodes[i].alive).length / fr.slabs[ny].length : 1;
    if (roof < 0.4) { const up = s.above!; this.g.destruct.activate(up); up.byPlayer = s.byPlayer; if (up.failing <= 0) this.fail(up, 0); }
    while (s.top > 0 && s.walls[s.top - 1].every((row) => row.every((p) => p.state === 'gone')) && s.slabs[s.top].split && s.slabs[s.top].panels.every((p) => p.state === 'gone')) this.dropFloors(s, s.top - 1);
    if (!r.broken.length && !r.islands.length) this.working.delete(s);
  }
  private crush = 0; private all = new Float64Array(128); private left = new Float64Array(128);
  /** Grit squeezed out of the seam under a wall. */
  private joint(q: Panel) { this.g.fx.jetOut(q.o.clone().addScaledVector(q.u, Math.random() * q.w).addScaledVector(q.n, 0.1), q.n, 1.4, 2.6, 0.45, q.s.spec.material); }
  /** How much lopsidedness a storey takes before its edge crushes. */
  bending = 2;

  /** A part of the building that lost its last connection falls as the irregular piece it is. */
  private tear(s: Structure, island: StressNode[]) {
    const { g } = this, panels: Panel[] = [];
    for (const n of island) { const r = n.ref as Ref; if (r.core) { s.core[r.f] = 0; continue; } if (r.p) { if (r.p.state !== 'gone') panels.push(r.p); } else if (r.f < s.top) { g.destruct.splitSlab(s, r.f + 1); const p = s.slabs[r.f + 1].panels[r.cell!]; if (p.state !== 'gone') panels.push(p); } }
    if (!panels.length) return;
    const size = panels.reduce((a, p) => a + p.w * p.h * p.frac, 0), tonnes = size * 0.32; if (s.byPlayer) g.destruct.tonnes += tonnes; g.bus.emit('destroyed', { tonnes, byPlayer: s.byPlayer });
    if (panels.length < 3 || !this.makeChunk(s, panels)) for (const p of panels) g.destruct.shatterPanel(p, V(0, -1, 0).addScaledVector(p.n, 0.6), 0.7);
  }
  private makeChunk(s: Structure, panels: Panel[]): Block | null {
    const { g } = this, sm = g.shards, sp = s.spec, at = (p: Panel, x: number, y: number, d = 0) => p.o.clone().addScaledVector(p.u, x).addScaledVector(p.v, y).addScaledVector(p.n, -d);
    const lo = V(1e9, 1e9, 1e9), hi = V(-1e9, -1e9, -1e9); let verts = 0; for (const p of panels) { for (const q of [at(p, 0, 0), at(p, p.w, p.h), at(p, 0, 0, p.t)]) { lo.min(q); hi.max(q); } verts += p.shards ? p.shards.reduce((a, q) => a + (q.alive ? prismVerts(q.pts.length / 2) : 0), 0) : 36; }
    const c = lo.clone().add(hi).multiplyScalar(0.5), slot = sm.takeSlot(); if (slot < 0) return null; g.destruct.makeRoom(verts); const range = sm.begin(verts); if (!range) { sm.freeSlot(slot); return null; }
    for (const p of panels) {
      if (p.shards) { for (const q of p.shards) if (q.alive) g.destruct.writePrism(p, q, slot, c); continue; }
      const o = p.o.clone().sub(c), U = p.u.clone().multiplyScalar(p.w), H = p.v.clone().multiplyScalar(p.h), T = p.n.clone().multiplyScalar(-p.t), i = o.clone().add(T), un = p.u.clone().negate(), vn = p.v.clone().negate(), nn = p.n.clone().negate(), e: [number, number, number, number] = [0, 0, 1, 0.1], rl = p.inner;
      sm.quad(o, U, H, p.n, [0, 0, p.uvw, p.uvh], p.layer, p.kind === 'slab' ? [0.95, 0.95, 0.95] : sp.tint, p.rnd, slot | (p.wound << 11), p.kind === 'wall' && !sp.skeleton ? 1 : 0); sm.quad(i.clone().add(U), U.clone().negate(), H, nn, [0, 0, p.w / 4, p.h / 4], rl, [0.85, 0.85, 0.85], 0, slot);
      sm.quad(i, T.clone().negate(), H, un, e, L.RUBBLE, [1, 1, 1], 0, slot); sm.quad(o.clone().add(U), T, H, p.u, e, L.RUBBLE, [1, 1, 1], 0, slot); sm.quad(o.clone().add(H), U, T, p.v, e, L.RUBBLE, [1, 1, 1], 0, slot); sm.quad(i, U, T.clone().negate(), vn, e, L.RUBBLE, [1, 1, 1], 0, slot);
    }
    // Tips towards the side it hangs over, away from what is still standing
    const off = V(c.x - sp.x, 0, c.z - sp.z); if (off.lengthSq() > 1) off.normalize(); const body = g.phys.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(c.x, c.y, c.z).setLinvel(off.x * 0.7, -0.5, off.z * 0.7).setAngvel({ x: off.z * 0.22, y: 0, z: -off.x * 0.22 }).setAngularDamping(0.05));
    const bl: Block = { body, slot, range, s, w: hi.x - lo.x, h: hi.y - lo.y, d: hi.z - lo.z, hp: 1, age: 0, byPlayer: s.byPlayer, broken: false, floors: [], lo: 0, hi: 0, col: null, hit: null, next: 0, was: V(), still: 0, flat: false, crushed: 0, top: [], ...CALM, open: [], parts: panels.map((p) => ({ p: { ...p, shards: p.shards && p.shards.filter((q) => q.alive).map((q) => ({ ...q })) }, o: p.o.clone().sub(c) })) };
    // Neighbouring panels share one box, a little smaller than they look so the piece starts free of its surroundings
    const boxes: { p: Panel; x0: number; x1: number; y0: number; y1: number }[] = [], m = 0.12, rho = MATERIALS[sp.material].density;
    for (const p of [...panels].sort((a, b) => a.floor - b.floor || a.side - b.side || a.bay - b.bay)) { const q = boxes[boxes.length - 1], d = q && p.o.clone().sub(q.p.o); if (d && q.p.kind === p.kind && q.p.floor === p.floor && q.p.side === p.side && Math.abs(d.dot(p.u) - q.x1) < 0.05 && Math.abs(d.dot(p.v)) < 0.05) q.x1 += p.w; else boxes.push({ p, x0: 0, x1: p.w, y0: 0, y1: p.h }); }
    for (const b of boxes) { const { p } = b, q = at(p, (b.x0 + b.x1) / 2, p.h / 2, p.t / 2).sub(c), hu = Math.max(0.1, (b.x1 - b.x0) / 2 - m), hv = Math.max(0.1, p.h / 2 - m), ht = p.t / 2, x = Math.abs(p.n.x) > 0.5, wall = p.kind === 'wall';
      g.phys.own(g.phys.world.createCollider(RAPIER.ColliderDesc.cuboid(wall ? (x ? ht : hu) : hu, wall ? hv : ht, wall ? (x ? hu : ht) : hv).setTranslation(q.x, q.y, q.z).setDensity(rho).setFriction(0.7).setCollisionGroups(GROUPS.block), body), { type: 'block', ref: bl }); }
    for (const p of panels) g.destruct.lift(p);
    g.phys.track(body, 0.3); sm.setBody(slot, c, new Quaternion()); this.blocks.push(bl); g.bus.emit('collapse', { p: c, size: Math.max(bl.w, bl.h) * 0.7, byPlayer: s.byPlayer });
    for (let i = 0; i < 3; i++) g.fx.jetOut(V(lo.x + Math.random() * bl.w, lo.y, lo.z + Math.random() * bl.d), DOWN, 2, 3, 1.4, sp.material);
    return bl;
  }
  /** It lands and comes apart along its own panels. */
  private scatter(b: Block) {
    const { g } = this, t = b.body.translation(), r = b.body.rotation(), q = new Quaternion(r.x, r.y, r.z, r.w), c = V(t.x, t.y, t.z), lv = b.body.linvel(), w = b.body.angvel(), W = V(w.x, w.y, w.z), sp = b.s.spec; 
    for (const { p, o } of b.parts!.sort((x, y) => y.p.w * y.p.h * y.p.frac - x.p.w * x.p.h * x.p.frac)) {
      const O = o.clone().applyQuaternion(q), u = p.u.clone().applyQuaternion(q), v = p.v.clone().applyQuaternion(q), N = p.n.clone().applyQuaternion(q), vel = W.clone().cross(O).add(V(lv.x, lv.y * 0.3, lv.z)).multiplyScalar(0.6).clampLength(0, 9), at = O.add(c);
      if (p.shards) { const f: Panel = { ...p, o: at, u, v, n: N, quad: -1, range: null, rebar: null, cols: [], state: 'fractured' }; for (const x of p.shards) g.destruct.spawnDebris(f, x, vel); }
      else g.destruct.loosePlate(at, u, v, N, p.w, p.h, p.t, p.layer, p.inner, p.kind === 'slab' && sp.material !== 'wood' ? 'concrete' : sp.material, sp.tint, 4, vel, p.uvw, p.uvh);
    }
    const g0 = V(c.x, g.ground.heightAt(c.x, c.z), c.z), size = Math.max(b.w, b.d), low = c.y - b.h / 2 < g0.y + 2; if (low && size > 6) g.ground.mound(g0, size * 0.4, clamp(b.h * 0.07, 0.3, 1.6), sp.material, sp.tint);
    if (low) { g.fx.cloud(g0, size * 0.6, sp.material); g.shock(g0, size * 0.7, clamp(size * 0.3, 1.5, 6), 'land', false); } else g.fx.haze(c, size * 0.5, 4, sp.material, 0.3); g.shards.free(b.range); g.shards.freeSlot(b.slot); g.phys.removeBody(b.body);
  }

  private collapse(s: Structure, f: number) {
    const { g } = this, sp = s.spec, y0 = sp.y + f * sp.fh, H = (s.top - f) * sp.fh;
    this.collapses++;
    const c = V(sp.x, y0 + H / 2, sp.z);
    g.bus.emit('collapse', { p: c, size: Math.max(s.w, H), byPlayer: s.byPlayer });
    const t = s.w * s.d * H * 0.16;
    for (let k = 0; k < 4; k++) g.fx.jetOut(V(sp.x, y0 + 1.2, sp.z).addScaledVector(SIDES[k].n, s.reach(k)).addScaledVector(SIDES[k].u, (Math.random() - 0.5) * s.w * 0.8), SIDES[k].n, 3, 7, 2.2, sp.material);
    if (sp.kind === 'highway') { this.count(t, s.byPlayer); for (const row of s.walls[f]) for (const p of row) g.destruct.shatterPanel(p, p.n.clone().multiplyScalar(3), 0.4); this.deckFall(s); return; }
    // The failed storey and everything above it: sections of up to eight floors. Nothing is pushed. From here on there is only weight against what still resists.
    const top = s.top, segs: [number, number][] = [], sup = supportOf(s, f); for (let a = f; a < top;) { const n = Math.min(g.perf.tier ? 6 : 9, top - a); segs.push([a, a + n]); a += n; }
    this.copy = g.perf.tier ? 60000 : 14000; const made: Block[] = [];
    segs.forEach(([x, y], i) => { const b = this.makeBlock(s, x, y, i); if (b) { b.tonnes = (t * (y - x)) / (top - f) / (y - x); made.push(b); } else { this.count((t * (y - x)) / (top - f), s.byPlayer); for (let l = x; l < y; l++) for (const row of s.walls[l]) for (const p of row) g.destruct.shatterPanel(p, p.n, 0.3); if (y === top) this.roofDown(s); } });
    const core = sp.core ? (s.core[f] ?? 0) * 0.5 : 0; if (made.length && made[0].floors.length) { const l = sup.side.map((v) => v + core), m = (l[0] + l[1] + l[2] + l[3]) / 4, k = Math.min(1.3, 0.42 / Math.max(0.05, m)); made[0].floors[0].sides = l.map((v) => v * k); } // just too little to hold it
    this.dropFloors(s, f, made.length > 0);
    if (s.above && s.above.top > 0) { const up = s.above; g.destruct.activate(up); up.lean.copy(s.lean); up.byPlayer = s.byPlayer; up.failing = 0; this.collapse(up, 0); }
  }
  private count(t: number, byPlayer: boolean) { if (t <= 0) return; if (byPlayer) this.g.destruct.tonnes += t; this.g.bus.emit('destroyed', { tonnes: t, byPlayer }); }
  private roofDown(s: Structure) {
    const sp = s.spec, y = sp.y + s.top * sp.fh;
    this.g.destruct.dropRoof(s);
    for (let i = 0; i < s.gx * s.gz; i++) this.g.chunks[s.chunk].hide(s.roofQuad0 + i);
    this.g.destruct.loosePlate(V(sp.x - s.w / 2, y, sp.z + s.d / 2), V(1, 0, 0), V(0, 0, -1), V(0, 1, 0), s.w, s.d, 0.3, sp.material === 'wood' ? L.WOOD : L.ROOF, sp.material === 'wood' ? L.WOOD : L.CONCRETE, sp.material, sp.tint, 12, V(0, -2, 0), s.w / 5, s.d / 5);
  }
  private deckFall(s: Structure) {
    const { g } = this, sp = s.spec, y = s.height, lean = s.lean.clone().multiplyScalar(1.4), sl = s.slabs[1], rest = sl.panels.filter((p) => p.state !== 'gone');
    g.destruct.dropRoof(s); g.destruct.unsettle(s, -1e9, 1e9, -1e9, 1e9, y - 1);
    for (let i = 0; i < s.gx * s.gz; i++) g.chunks[s.chunk].hide(s.roofQuad0 + i);
    g.phys.removeCollider(sl.col); sl.col = null;
    if (sl.split) for (const p of rest) { for (const c of p.cols) g.phys.removeCollider(c); p.cols.length = 0; g.destruct.shatterPanel(p, lean.clone().setY(-1), 0.8); } // only what was still there comes down
    else g.destruct.loosePlate(V(sp.x - s.w / 2, y, sp.z + s.d / 2), V(1, 0, 0), V(0, 0, -1), V(0, 1, 0), s.w, s.d, 0.7, L.ASPHALT, L.CONCRETE, 'concrete', [1.1, 1.1, 1.1], 9, lean, s.w / 7, s.d / 7);
    for (const w of s.walls[0]) g.destruct.shatterPanel(w[0], s.lean.clone(), 0.5);
    s.top = 0; g.fx.haze(V(sp.x, y * 0.5, sp.z), s.w * 0.4, 4, 'concrete', 0.25);
  }

  /** Removes floors f and up from the standing structure. */
  /** Puts back the outline of a building that lost its upper floors earlier, without anything falling. */
  cut(s: Structure, f: number) { this.dropFloors(s, f, true, true); }
  private dropFloors(s: Structure, f: number, carried = false, quiet = false) {
    const { g } = this, m = g.chunks[s.chunk];
    g.destruct.dropRoof(s, carried); if (!quiet && f < 1) g.destruct.dropBelt(s); if (!quiet) g.destruct.unsettle(s, -1e9, 1e9, -1e9, 1e9, s.spec.y + f * s.spec.fh + 0.6);
    for (let l = f; l < s.top; l++) for (let side = 0; side < 4; side++) {
      g.phys.removeCollider(s.strips[l][side]); s.strips[l][side] = null;
      for (const p of s.walls[l][side]) { if (p.quad >= 0) m.hide(p.quad); g.shards.free(p.range); p.range = null; g.shards.free(p.rebar); p.rebar = null; const t = s.trims.get(l * 1000 + side * 100 + p.bay); if (t) for (let i = 0; i < t.n; i++) m.hide(t.q + i); g.destruct.strip(p, false); for (const c of p.cols) g.phys.removeCollider(c); p.cols.length = 0; p.shards = null; p.state = 'gone'; p.frac = 0; }
    }
    for (let l = f + 1; l < s.slabs.length; l++) {
      const sl = s.slabs[l];
      g.phys.removeCollider(sl.col); sl.col = null; g.shards.free(sl.whole); sl.whole = null;
      for (const p of sl.panels) { if (p.quad >= 0) m.hide(p.quad); g.shards.free(p.range); p.range = null; p.shards = null; for (const c of p.cols) g.phys.removeCollider(c); p.cols.length = 0; p.state = 'gone'; }
    }
    for (let i = 0; i < s.gx * s.gz; i++) m.hide(s.roofQuad0 + i);
    s.top = f;
    g.phys.removeCollider(s.coreCol); s.coreCol = null;
    if (s.spec.core && f > 0) {
      s.coreCol = g.phys.staticBox(s.spec.x, s.spec.y + (f * s.spec.fh) / 2, s.spec.z, s.w * 0.15, (f * s.spec.fh) / 2, s.d * 0.15, { type: 'structure', ref: s, part: 'core' });
      g.destruct.coreMesh(s);
    } else { g.shards.free(s.coreRange); s.coreRange = null; }
  }

  /** Vertices left for copying broken walls into the falling sections of this collapse. */
  private copy = 0;
  /** Copies the current look of floors a..b, holes and all, into one falling rigid body. Each storey keeps its own vertices, so it can be crushed on its own. */
  private makeBlock(s: Structure, a: number, b: number, index: number): Block | null {
    const { g } = this, sp = s.spec, sm = g.shards, h = (b - a) * sp.fh, c = V(sp.x, sp.y + a * sp.fh + h / 2, sp.z), slot = sm.takeSlot(); if (slot < 0) return null;
    const floors: Storey[] = [], last = b === sp.ny && !s.roofGone, gable = last && s.gableH > 0, top: Extra['box'][] = [], boxes: [Extra, Extra['box']][] = [];
    if (last) for (const e of s.extras) { if (e.gone || e.kind === 'belt' || e.kind === 'soffit' || e.kind === 'gable') continue; const n = s.segments(e); for (let i = 0; i < n; i++) { if (e.lost?.[i]) continue; let j = i + 1; while (j < n && !e.lost?.[j]) j++; const x = s.stretch(e, i, j); boxes.push([e, x]); if (top.length < 10) top.push([x[0] - c.x, x[1] - c.y, x[2] - c.z, x[3], x[4], x[5]]); i = j; } }
    for (let f = a; f < b; f++) floors.push(this.storey(s, f, slot, c));
    const W = V(s.w, 0, 0), D = V(0, 0, -s.d), D2 = V(0, 0, s.d), uv: [number, number, number, number] = [0, 0, s.w / 5, s.d / 5], n = 12 + boxes.length * 36 + (gable ? 36 : 0); g.destruct.makeRoom(n); const range = sm.begin(n);
    if (range) {
      sm.quad(V(-s.w / 2, h / 2, s.d / 2), W, D, UP, uv, L.ROOF, [1, 1, 1], 0, slot); sm.quad(V(-s.w / 2, h / 2 - 0.3, -s.d / 2), W, D2, DOWN, uv, L.RUBBLE, [0.7, 0.7, 0.7], 0, slot); for (const [e, x] of boxes) g.destruct.boxQuads(x, e.layer, e.tint, slot, c);
      if (gable) for (const k of [1, -1]) { const r = this.slope(s, k, h / 2); sm.quad(r.o, r.u.clone().multiplyScalar(r.w), r.v.clone().multiplyScalar(r.l), r.n, [0, 0, r.w * 0.55, r.l * 0.28], L.SHINGLE, [1.1, 1.05, 1], 0, slot); sm.quad(r.o.clone().addScaledVector(r.u, r.w).addScaledVector(r.n, -0.1), r.u.clone().multiplyScalar(-r.w), r.v.clone().multiplyScalar(r.l), r.n.clone().negate(), [0, 0, r.w * 0.3, r.l * 0.3], L.WOOD, [0.8, 0.8, 0.8], 0, slot);
        const x = (k * s.w) / 2 - k * 0.02, A = V(x, h / 2, (k * s.d) / 2), B = V(x, h / 2, (-k * s.d) / 2), T = V(x, h / 2 + s.gableH * 0.97, 0); for (const [q, N] of [[[A, B, T], V(k, 0, 0)], [[B, A, T], V(-k, 0, 0)]] as const) q.forEach((v, i) => sm.vert(v.x, v.y, v.z, N.x, N.y, N.z, [0, 1, 0.5][i], i > 1 ? 0.4 : 0, L.STUCCO, sp.tint, 0, slot)); }
    }
    // At rest. Only a building that has lost everything on all sides alike needs a nudge, so small that no eye can see it
    const lean = s.lean.clone().setY(0), k = 0.012 + 0.006 * index; if (lean.lengthSq() < 1e-3) lean.set(Math.random() - 0.5, 0, Math.random() - 0.5); lean.normalize();
    const body = g.phys.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(c.x, c.y, c.z).setAngvel({ x: lean.z * k, y: 0, z: -lean.x * k }).setAngularDamping(0.5));
    const bl: Block = { body, slot, range: range ?? { start: 0, count: 0 }, s, w: s.w, h, d: s.d, hp: 1, age: 0, byPlayer: s.byPlayer, broken: false, floors, lo: 0, hi: b - a, col: null, hit: null, next: 0, was: V(), still: 0, flat: false, crushed: 0, top, ...CALM, open: [1, 1, 1, 1], gable };
    this.hull(bl); g.phys.track(body); sm.setBody(slot, c, new Quaternion()); this.blocks.push(bl);
    return bl;
  }
  /** One side of a pitched roof over a wall top at height y, in the space of the section. */
  private slope(s: Structure, k: number, y: number) { const hd = s.d / 2 + 0.4, l = Math.hypot(hd, s.gableH), v = V(0, s.gableH, -k * hd).normalize(), u = V(k, 0, 0), w = s.w + 0.6; return { o: V((-k * w) / 2, y, k * hd), u, v, n: u.clone().cross(v).normalize(), w, l }; }
  /** Writes down one standing storey as part of a section whose middle is at c. */
  private storey(s: Structure, f: number, slot: number, c: Vector3): Storey {
    const { g } = this, sp = s.spec, sm = g.shards, bays: Bay[] = [], torn: Panel[] = [], whole: Panel[] = []; let n = 12, open = false;
    s.walls[f].forEach((row, side) => { for (const p of row) {
      if (p.state === 'gone') { open = true; continue; } let v = 0; if (p.shards) for (const q of p.shards) if (q.alive) v += prismVerts(q.pts.length / 2);
      if (p.shards && v <= this.copy) { torn.push(p); n += v; this.copy -= v; open = true; } else { whole.push(p); n += 6; }
      bays.push({ p: { ...p, fittings: undefined, panes: undefined, quad: -1, range: null, rebar: null, cols: [], shards: p.shards && torn[torn.length - 1] === p ? p.shards.filter((q) => q.alive).map((q) => ({ ...q })) : null }, o: p.o.clone().sub(c), side, limit: 0.32 + Math.random() * 0.45, out: Math.random() < 0.78 ? 1 : -0.7, gone: false });
    } });
    if (open) n += whole.length * 6; g.destruct.makeRoom(n); const range = sm.begin(n), y = sp.y + f * sp.fh - c.y, H = V(0, sp.fh, 0), W = V(s.w, 0, 0);
    if (range) {
      for (const p of torn) for (const q of p.shards!) if (q.alive) g.destruct.writePrism(p, q, slot, c);
      for (const p of whole) { const o = p.o.clone().sub(c); sm.quad(o, p.u.clone().multiplyScalar(p.w), H, p.n, [0, 0, p.uvw, p.uvh], p.layer, sp.tint, p.rnd, slot | (Math.max(p.wound, 2) << 11), p.state === 'intact' ? 1 : 0); if (open) sm.quad(o.addScaledVector(p.n, -p.t).addScaledVector(p.u, p.w), p.u.clone().multiplyScalar(-p.w), H, p.n.clone().negate(), [0, 0, p.w / 4, p.h / 4], p.inner, [0.85, 0.85, 0.85], 0, slot); }
      sm.quad(V(-s.w / 2, y + 0.05, s.d / 2), W, V(0, 0, -s.d), UP, [0, 0, s.w / 5, s.d / 5], L.CARPET, [0.8, 0.8, 0.8], 0, slot); sm.quad(V(-s.w / 2, y, -s.d / 2), W, V(0, 0, s.d), DOWN, [0, 0, s.w / 5, s.d / 5], L.RUBBLE, [0.7, 0.7, 0.7], 0, slot);
    }
    return { range, bays, sides: s.walls[f].map((row) => row.reduce((m, p) => m + (p.state === 'gone' ? 0 : p.frac), 0) / row.length) };
  }
  /** Gives the section a solid box around the storeys that are still whole: all but the one it is coming down on. Of the last one only the roof is left. */
  private hull(b: Block) {
    const { phys } = this.g, fh = b.s.spec.fh, y1 = b.hi * fh - b.h / 2, y0 = Math.min(y1 - 0.7, (b.lo + (b.flat ? 0 : 1)) * fh - b.h / 2); phys.removeCollider(b.col); const hy = Math.max(0.3, (y1 - y0) / 2 - 0.06);
    b.col = phys.own(phys.world.createCollider(RAPIER.ColliderDesc.cuboid(b.w / 2 - 0.15, hy, b.d / 2 - 0.15).setTranslation(0, (y0 + y1) / 2, 0).setDensity(180).setFriction(0.6).setCollisionGroups(GROUPS.block), b.body), { type: 'block', ref: b });
  }
  private bq = new Quaternion(); private bc = V(); private bu = V();
  /** Reads where the section is now. */
  private pose(b: Block) { const t = b.body.translation(), r = b.body.rotation(); this.bq.set(r.x, r.y, r.z, r.w); this.bc.set(t.x, t.y, t.z); this.bu.set(0, 1, 0).applyQuaternion(this.bq); }
  private at(x: number, y: number, z: number) { return V(x, y, z).applyQuaternion(this.bq).add(this.bc); }
  /** How far open the storey under load is at a point of its plan. */
  private gap(b: Block, x: number, z: number) { const o = b.open, k = (o[0] + o[1] + o[2] + o[3]) / 4 + ((o[1] - o[3]) * x) / b.w + ((o[0] - o[2]) * z) / b.d; return k < 0.06 ? 0.06 : k > 1 ? 1 : k; }
  /**
   * The storey under load. Each of its four sides pushes back with what it has left: nearly nothing once its walls have folded.
   * The push is applied to the falling section where that side carries it, which is all that makes it lean. Returns true once the storey is flat.
   */
  private press(b: Block, dt: number): boolean {
    const { g } = this, fh = b.s.spec.fh, st = b.floors[b.lo]; this.pose(b); const m = b.body.mass(), G = g.phys.gravity, lv = b.body.linvel(), av = b.body.angvel(), y = (b.lo + 1) * fh - b.h / 2, W = V(av.x, av.y, av.z); let sum = 0, met = 0; b.under = null;
    for (let i = 0; i < 4; i++) {
      const n = SIDES[i].n, p = this.at(n.x * b.w * 0.42, y, n.z * b.d * 0.42), from = { x: p.x, y: p.y + 0.3, z: p.z }, hit = g.phys.ray(from, DOWN, fh * 1.5 + 0.3, 1 | 128, b.body), own = hit?.owner?.type === 'block' ? (hit.owner.ref as Block) : null; if (hit) { met++; if (i === 0 || !b.under) b.under = hit.owner; } const k = hit ? Math.max(0, hit.t - 0.3) / fh : 1.4;
      b.open[i] = Math.min(1.05, k); sum += Math.min(1.05, k); if (!hit || k > 1.04) continue;
      const str = st.sides[i] * b.tired, hold = str * crushing(k), r = p.clone().sub(this.bc), v = lv.y + W.clone().cross(r).y - (own && !own.broken ? own.body.linvel().y : 0); if (v > 0) continue;
      const J = Math.min(hold * m * G * dt * 0.25, m * 0.25 * (-v * 0.9 + G * dt)); if (J <= 0) continue; b.body.applyImpulseAtPoint({ x: 0, y: J, z: 0 }, p, true); if (own && !own.broken) own.body.applyImpulseAtPoint({ x: 0, y: -J, z: 0 }, p, true);
    }
    const mean = sum / 4; this.bend(b, st, Math.min(1, mean), lv); return met > 1 && mean * fh < Math.max(0.16 * fh, 0.32 + b.pile);
  }
  /** Draws the storey under load: its walls keep their length, so as it closes they fold outwards at half height, until each bay bursts at its own moment. */
  private bend(b: Block, st: Storey, mean: number, lv: { x: number; y: number; z: number }) {
    const { g } = this, sm = g.shards, sp = b.s.spec, fh = sp.fh, head = (b.lo + 1) * fh - b.h / 2;
    if (b.pressed !== b.lo) { // it has just become the lowest: what was torn lets go, the rest starts to carry
      b.pressed = b.lo; sm.free(st.range); st.range = null; sm.free(b.zone); const vel = V(lv.x, lv.y * 0.9, lv.z);
      for (const y of st.bays) if (y.p.shards) { y.gone = true; const f: Panel = { ...y.p, o: y.o.clone().applyQuaternion(this.bq).add(this.bc), u: y.p.u.clone().applyQuaternion(this.bq), v: y.p.v.clone().applyQuaternion(this.bq), n: y.p.n.clone().applyQuaternion(this.bq), state: 'fractured' }; for (const q of y.p.shards) g.destruct.spawnDebris(f, q, vel.clone().addScaledVector(f.n, 0.3 + Math.random() * 1.2)); }
      const n = st.bays.reduce((a, y) => a + (y.gone ? 0 : 48), 12); g.destruct.makeRoom(n); b.zone = sm.begin(n); b.drawn = []; if (b.zone) { b.held = new Set(st.bays.filter((y) => !y.gone)); } else for (const y of st.bays) if (!y.gone) this.burst(b, y, lv);
    }
    const of = (y: Bay) => { const { p } = y; return [this.gap(b, y.o.x, y.o.z), this.gap(b, y.o.x + p.u.x * p.w, y.o.z + p.u.z * p.w)]; };
    for (const y of st.bays) if (!y.gone) { const [k0, k1] = of(y); if ((k0 + k1) / 2 < y.limit || b.tired < 0.25) this.burst(b, y, lv); } // first, because what flies off is drawn into the same store
    if (!b.zone) return; const fresh = b.drawn.length !== 4, step = Math.hypot(this.bc.x - g.player.pos.x, this.bc.z - g.player.pos.z) > 45 ? 0.05 : 0.012; let moved = fresh; for (let i = 0; i < 4 && !moved; i++) moved = Math.abs(Math.min(1, b.open[i]) - b.drawn[i]) > step;
    for (const y of b.held) if (y.gone) { b.held.delete(y); moved = true; } if (!moved) return; b.drawn = b.open.map((k) => Math.min(1, k)); // a storey that only rides along is not drawn again
    sm.reopen(b.zone.start, b.zone.count);
    for (const y of st.bays) {
      if (y.p.shards) continue; const { p } = y, X0 = y.o.x, Z0 = y.o.z, X1 = X0 + p.u.x * p.w, Z1 = Z0 + p.u.z * p.w, [k0, k1] = of(y), k = (k0 + k1) / 2;
      if (y.gone) { for (let i = 0; i < 48; i++) sm.vert(0, 0, 0, 0, 1, 0, 0, 0, p.layer, sp.tint, 0, b.slot); continue; }
      const f0 = 0.5 * fh * Math.sqrt(1 - k0 * k0) * y.out, f1 = 0.5 * fh * Math.sqrt(1 - k1 * k1) * y.out, P = this.fold, w = b.slot | (Math.max(p.wound, k < 0.97 ? 3 : 2) << 11), N = p.n;
      for (let j = 0; j < 3; j++) { const t = j / 2, o0 = (j === 1 ? f0 : j === 0 ? f0 * 0.3 : 0), o1 = (j === 1 ? f1 : j === 0 ? f1 * 0.3 : 0); P[j].set(X0 + N.x * o0, head - fh * k0 * (1 - t), Z0 + N.z * o0); P[j + 3].set(X1 + N.x * o1, head - fh * k1 * (1 - t), Z1 + N.z * o1); }
      for (let j = 0; j < 2; j++) { // outside, inside and the two broken edges of each half
        const A = P[j], B = P[j + 3], C = P[j + 1], U = this.e0.subVectors(B, A), H = this.e1.subVectors(C, A), M = this.e2.crossVectors(U, H).normalize(), T = this.e3.copy(M).multiplyScalar(-p.t), v0 = (j * p.uvh) / 2;
        sm.quad(A, U, H, M, [0, v0, p.uvw, v0 + p.uvh / 2], p.layer, sp.tint, p.rnd, w, p.state === 'intact' && k > 0.97 ? 1 : 0); const I = this.e4.copy(A).add(T), nn = this.e5.copy(M).negate(); sm.quad(I, H, U, nn, [0, 0, p.h / 8, p.w / 4], p.inner, [0.8, 0.8, 0.8], 0, b.slot);
        const un = this.e6.copy(U).normalize().negate(); sm.quad(I, this.e7.copy(T).negate(), H, un, [0, 0, 0.1, 0.7], L.RUBBLE, [0.9, 0.9, 0.9], 0, b.slot); sm.quad(this.e8.copy(B), T, this.e9.subVectors(P[j + 4], B), un.negate(), [0, 0, 0.1, 0.7], L.RUBBLE, [0.9, 0.9, 0.9], 0, b.slot);
      }
    }
    const q = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([a, c]) => V((a * b.w) / 2, head - fh * this.gap(b, (a * b.w) / 2, (c * b.d) / 2) + 0.05, (c * b.d) / 2)), uv: [number, number, number, number] = [0, 0, b.w / 5, b.d / 5]; // the floor it stands on stays down
    sm.quad(q[0], q[1].clone().sub(q[0]), q[3].clone().sub(q[0]), UP, uv, b.crushed ? L.RUBBLE : L.CARPET, [0.8, 0.8, 0.8], 0, b.slot); sm.quad(q[3].setY(q[3].y - 0.05), q[2].clone().sub(q[3]), q[0].clone().sub(q[3]), DOWN, uv, L.RUBBLE, [0.7, 0.7, 0.7], 0, b.slot);
  }
  private fold = Array.from({ length: 6 }, () => V()); private e0 = V(); private e1 = V(); private e2 = V(); private e3 = V(); private e4 = V(); private e5 = V(); private e6 = V(); private e7 = V(); private e8 = V(); private e9 = V();
  /** One bay gives up. It breaks at the fold, and both halves go on moving the way the fold was opening. */
  /** A section on its way down comes onto someone as strong as it is heavy: it breaks round him instead of pushing him along. False once it lies still. */
  yields(b: Block, p: Vector3) {
    if (b.parts || b.flat || b.still > 0.3 || b.hi <= b.lo) return false; const { bays } = b.floors[b.lo] ?? { bays: [] }; this.pose(b); const lv = b.body.linvel(), y = b.lo * b.s.spec.fh - b.h / 2;
    for (const w of bays) if (!w.gone && !w.p.shards) { const c = this.at(w.o.x + (w.p.u.x * w.p.w) / 2, y, w.o.z + (w.p.u.z * w.p.w) / 2); if (Math.hypot(c.x - p.x, c.z - p.z) < w.p.w * 0.8 && c.y - p.y < 6) { this.burst(b, w, { x: lv.x, y: lv.y, z: lv.z }); break; } } return true;
  }
  private burst(b: Block, y: Bay, lv: { x: number; y: number; z: number }) {
    y.gone = true; const { g } = this, { p } = y, sp = b.s.spec, fh = sp.fh, st = b.floors[b.lo], head = (b.lo + 1) * fh - b.h / 2, k = this.gap(b, y.o.x + (p.u.x * p.w) / 2, y.o.z + (p.u.z * p.w) / 2), out = 0.5 * fh * Math.sqrt(1 - k * k) * y.out, speed = Math.abs(lv.y), hi = g.perf.tier > 0, mat = sp.material === 'glass' ? 'concrete' : sp.material, N = p.n.clone().applyQuaternion(this.bq);
    if (st) st.sides[y.side] *= 1 - 0.8 / Math.max(1, b.s.bays(y.side)); const push = (1.1 + speed * 0.34) * y.out, lay = p.layer;
    for (let j = 0; j < 2; j++) {
      const at = (h: number) => this.at(y.o.x + p.n.x * (h === 1 ? out : h === 0 ? out * 0.3 : 0), head - fh * k * (1 - h / 2), y.o.z + p.n.z * (h === 1 ? out : h === 0 ? out * 0.3 : 0)), a = at(j), c = at(j + 1), u = p.u.clone().applyQuaternion(this.bq), v = c.sub(a).normalize(), n = u.clone().cross(v).normalize();
      g.destruct.loosePlate(a, u, v, n, p.w, p.h / 2, p.t, lay, p.inner, mat, sp.tint, hi ? 4 : 2, N.clone().multiplyScalar(push * (j ? 0.7 : 1)).add(V(lv.x * 0.6, lv.y * (j ? 0.55 : 0.2) + 0.4, lv.z * 0.6)), p.uvw, p.uvh / 2);
    }
    const c = this.at(y.o.x + (p.u.x * p.w) / 2 + p.n.x * out, head - (fh * k) / 2, y.o.z + (p.u.z * p.w) / 2 + p.n.z * out); if (hi || Math.random() < 0.55) g.fx.jetOut(c, N, 3, 4 + speed * 0.8, 1.8, mat);
    if (p.state === 'intact' && !sp.skeleton && Math.random() < 0.5) g.fx.glass(c, p.u, UP, N, Math.min(2.4, p.w * 0.6), 1.3);
  }
  /** One storey is flat: what was left of its walls bursts, its air blows out as dust, and the weight comes down on the next one. */
  private crushFloor(b: Block) {
    const { g } = this, sp = b.s.spec, fh = sp.fh, hi = g.perf.tier > 0; this.pose(b); const q = this.bq.clone(), c = this.bc.clone(), lv = b.body.linvel(), v = b.hit && b.hit.length() > Math.hypot(lv.x, lv.y, lv.z) ? b.hit : V(lv.x, lv.y, lv.z), speed = v.length(), mat = sp.material === 'glass' ? 'concrete' : sp.material;
    const i = b.flat && this.bu.y < -0.2 ? b.hi - 1 : b.lo, st = b.floors[i], y = i * fh - b.h / 2, at = (X: number, Y: number, Z: number) => V(X, Y, Z).applyQuaternion(q).add(c);
    if (b.flat) { for (let k = 0; k < 4; k++) b.open[k] = 1; const lo = b.lo; b.lo = i; for (const w of st.bays) { if (!w.p.shards) { if (!w.gone) this.burst(b, w, v); } else if (b.pressed !== i) { const f: Panel = { ...w.p, o: at(w.o.x, w.o.y, w.o.z), u: w.p.u.clone().applyQuaternion(q), v: w.p.v.clone().applyQuaternion(q), n: w.p.n.clone().applyQuaternion(q), state: 'fractured' }; for (const x of w.p.shards) g.destruct.spawnDebris(f, x, v.clone().multiplyScalar(0.5)); } } b.lo = lo; }
    else for (const w of st.bays) if (!w.gone) this.burst(b, w, v);
    g.shards.free(st.range); st.range = null; if (b.pressed === i) { g.shards.free(b.zone); b.zone = null; b.pressed = -1; } b.crushed++; this.count(b.tonnes, b.byPlayer);
    const head = b.flat ? y + 0.3 : y + fh * (1 - Math.min(0.9, (b.open[0] + b.open[1] + b.open[2] + b.open[3]) / 4)) + 0.25;
    if (hi || b.crushed % 2) g.destruct.loosePlate(at(-b.w * 0.42, head, b.d * 0.42), V(1, 0, 0).applyQuaternion(q), V(0, 0, -1).applyQuaternion(q), V(0, 1, 0).applyQuaternion(q), b.w * 0.84, b.d * 0.84, 0.34, L.CARPET, L.CONCRETE, sp.material === 'wood' ? 'wood' : 'concrete', [0.85, 0.85, 0.85], hi ? 6 : 3, V(v.x * 0.4, 0.3, v.z * 0.4), b.w / 5, b.d / 5);
    const size = Math.max(b.w, b.d), foot = at(0, head, 0), low = V(foot.x, g.ground.heightAt(foot.x, foot.z), foot.z), down = Math.abs(foot.y - low.y) < 5;
    if (down) { g.fx.roll(low, size * 0.42, hi ? 12 : 9, 5 + speed * 0.55, 2.4 + size * 0.12, mat, 0.82); if (b.crushed % 2) g.fx.haze(low, size * 0.55, 2, mat, 0.34); if (b.crushed === 1) { g.shock(low, size * 0.9, clamp(speed * 0.35, 2, 9), 'land', false); if (b.byPlayer) for (let j = 0; j < 3; j++) g.ground.fissure(low.clone(), V(Math.cos(j * 2.1), 0, Math.sin(j * 2.1)), size, 0.9); } }
    if (b.flat && i === b.hi - 1 && b.hi - 1 > b.lo) b.hi--; else b.lo++;
    const s = b.s, rest = b.under; b.pile = Math.min(1.1, b.pile + fh * 0.07);
    if (!b.flat && rest?.type === 'structure' && rest.ref === s && s.top > 0) { // the standing storey below takes the load: it is the next to go
      const f = s.top - 1; b.lo = i; b.floors[i] = this.swallow(b, s, f); this.dropFloors(s, f, true); this.check(s); const n = b.hi - b.lo; b.pile = Math.min(b.pile, 0.5); b.body.setLinvel({ x: v.x, y: (v.y * n) / (n + 0.6), z: v.z }, true); this.tell(b, down ? low : foot, size, speed, f); b.hit = null; b.still = 0; b.tired = clamp(0.35 + speed * 0.09, 0.35, 1); b.next = b.age + 0.02; this.hull(b); return;
    }
    if (!b.flat && rest?.type === 'structure' && rest.ref !== s && speed > 4) g.destruct.damage(rest.ref as Structure, foot, V(v.x, v.y, v.z).normalize(), clamp(2 + speed * 0.12, 2, 5), b.byPlayer);
    this.tell(b, down ? low : foot, size, speed, b.hi - b.lo);
    if (b.hi <= b.lo) { this.finish(b, low, down, size); return; }
    const struck = b.hit; b.hit = null; b.still = 0; b.tired = clamp(0.35 + speed * 0.09, 0.35, 1); b.next = b.age + (b.flat ? 0.07 : 0.02); this.hull(b);
    if (struck && !b.flat) { const w = b.body.angvel(), m = Math.hypot(w.x, w.y, w.z), k = m > 0.5 ? 0.5 / m : 1; b.body.setLinvel({ x: v.x * 0.8, y: v.y * 0.85, z: v.z * 0.8 }, true); b.body.setAngvel({ x: w.x * k, y: w.y * k, z: w.z * k }, true); } // the body itself had struck the ground, and the solver stopped it dead
  }
  private tell(b: Block, p: Vector3, size: number, speed: number, left: number) { if (b.crushed === 1) this.g.bus.emit('blockHit', { p, speed, size: b.w }); this.g.bus.emit('floorCrush', { p, size, left, speed }); }
  /** Takes a storey off the standing building and puts it under the section that has come down on it. */
  private swallow(b: Block, s: Structure, f: number): Storey {
    const fh = s.spec.fh, c = V(s.spec.x, s.spec.y + f * fh - (b.lo * fh - b.h / 2), s.spec.z); this.copy = this.g.perf.tier ? 9000 : 2500; return this.storey(s, f, b.slot, c);
  }
  /** The last storey is down: what is left is a heap, and the dust that hangs over it. */
  private finish(b: Block, p: Vector3, down: boolean, size: number) {
    const { g } = this, sp = b.s.spec, t = b.body.translation(), r = b.body.rotation(), q = new Quaternion(r.x, r.y, r.z, r.w), lv = b.body.linvel(), vel = V(lv.x * 0.4, lv.y * 0.25, lv.z * 0.4), T = V(t.x, t.y, t.z);
    if (b.gable) for (const k of [1, -1]) { const e = this.slope(b.s, k, b.h / 2); g.destruct.loosePlate(e.o.applyQuaternion(q).add(T), e.u.applyQuaternion(q), e.v.applyQuaternion(q), e.n.applyQuaternion(q), e.w, e.l, 0.16, L.SHINGLE, L.WOOD, 'wood', [1.1, 1.05, 1], 5, vel.clone().add(V(0, 0, k * 0.8).applyQuaternion(q)), e.w * 0.55, e.l * 0.28); }
    else if (b.range.count) g.destruct.loosePlate(V(-b.w / 2, b.h / 2, b.d / 2).applyQuaternion(q).add(T), V(1, 0, 0).applyQuaternion(q), V(0, 0, -1).applyQuaternion(q), UP.clone().applyQuaternion(q), b.w, b.d, 0.3, sp.material === 'wood' ? L.WOOD : L.ROOF, sp.material === 'wood' ? L.WOOD : L.CONCRETE, sp.material === 'glass' ? 'concrete' : sp.material, sp.tint, g.perf.tier ? 12 : 8, vel, b.w / 5, b.d / 5);
    for (const [x, y, z, sx, sy, sz] of b.top.splice(0)) { const e = Math.max(sx, sz), u = V(sx > sz ? 1 : 0, 0, sx > sz ? 0 : -1), n = u.clone().cross(UP), o = V(x, y, z).addScaledVector(u, -e / 2).applyQuaternion(q).add(T); g.destruct.loosePlate(o, u.applyQuaternion(q), UP.clone().applyQuaternion(q), n.applyQuaternion(q), e, sy, Math.min(0.4, sx, sz), L.CONCRETE, L.RUBBLE, 'concrete', sp.tint, 2, vel.clone(), e / 4, sy / 4); }
    const over = this.blocks.find((o) => o !== b && !o.parts && !o.broken && o.s === b.s); if (over) over.heap += b.h + b.heap; // the heap is made once, when the last section is down
    if (down) { if (!over) g.ground.mound(p, size * 0.62, clamp((b.h + b.heap) * 0.13, 0.7, 4.5), sp.material, sp.tint); g.fx.haze(p, size * 0.8, g.perf.tier ? 9 : 6, sp.material, 0.36); } else g.fx.haze(T, size * 0.5, 4, sp.material, 0.26);
    this.remove(b);
  }
  private remove(b: Block) { const { shards, phys } = this.g; for (const f of b.floors) shards.free(f.range); shards.free(b.zone); b.zone = null; if (!b.parts && b.hi > b.lo) this.count(b.tonnes * (b.hi - b.lo), b.byPlayer); shards.free(b.range); shards.freeSlot(b.slot); phys.removeBody(b.body); b.broken = true; b.lo = b.hi; }

  contact(c: Contact) {
    for (const [a, b] of [[c.a, c.b], [c.b, c.a]] as const) {
      if (a.type !== 'block') continue;
      const bl = a.ref as Block;
      if (bl.broken) continue;
      const v = this.g.phys.preVel.get(bl.body.handle), speed = c.speed;
      if (b.type === 'prop') { this.g.props.crush(b.ref, speed); continue; }
      if (!bl.parts && b.type === 'ground') { if (bl.age > 0.05 && speed > 1.5) { if (!bl.hit) this.g.bus.emit('blockHit', { p: nearestOnBlock(bl, null), speed, size: bl.w }); bl.hit = v?.clone() ?? V(0, -speed, 0); } continue; }
      if (speed < 4 || bl.age < 0.12) continue; if (b.type === 'block' && !bl.parts) { const o = b.ref as Block; if (!o.parts && !bl.hit && bl.body.translation().y > o.body.translation().y) bl.hit = v?.clone() ?? V(0, -speed, 0); continue; }
      const p = nearestOnBlock(bl, b.type === 'structure' ? V((b.ref as Structure).spec.x, 0, (b.ref as Structure).spec.z) : null);
      this.g.bus.emit('blockHit', { p, speed, size: bl.w });
      if (b.type === 'structure') {
        const s = b.ref as Structure;
        if (bl.parts) { bl.hp -= 0.34; this.g.destruct.damage(s, p, v!.clone().normalize(), clamp(1 + speed * 0.12, 1, 4), bl.byPlayer); }
        else if (s === bl.s && s.top > 0) { // pancake: the section eats the floor below it
          if (!bl.hit) bl.hit = v?.clone() ?? V(0, -speed, 0); bl.under = b;
        } else if (s !== bl.s) { bl.hp -= 0.25; this.g.destruct.damage(s, p, v!.clone().normalize(), clamp(2.2 + speed * 0.14, 2, 6), bl.byPlayer); if (v) bl.body.setLinvel({ x: v.x * 0.5, y: v.y * 0.7, z: v.z * 0.5 }, true); }
        else bl.hit ??= v?.clone() ?? V(0, -speed, 0);
      } else if (b.type === 'ground') bl.hp = 0;
      else if (b.type === 'block' && bl.parts) bl.hp -= 0.28;
      if (bl.hp <= 0) bl.broken = true;
    }
  }

  /** The last seconds of a building: the weak storey bursts bay by bay, windows pop above it, and cracks climb. */
  private crumble(s: Structure, dt: number) {
    if (s.spec.kind === 'highway' || dt <= 0) return; const { destruct, fx, player } = this.g, any = <T>(l: T[]) => l[Math.floor(Math.random() * l.length)], f = s.failFloor, busy = this.failing.length;
    if (!s.walls[f]) return; const panel = (l: number) => { const row = any(s.walls[l] ?? []); return row?.length ? any(row) : null; };
    if (Math.random() < (dt * 16) / busy) { const q = panel(Math.min(s.top - 1, f + Math.floor(Math.random() ** 2 * (s.top - f)))); if (q) destruct.mark(q, 3); }
    const k = clamp(1 - s.failing / (s.failFor || 1), 0, 1), was = clamp(1 - (s.failing + dt) / (s.failFor || 1), 0, 1), sp = s.spec, sup = supportOf(s, f);
    // The weak storey bellies outwards, most on its worst side, while grit runs from its seams
    if (Math.floor(k * 12) !== Math.floor(was * 12)) { const m = this.g.chunks[s.chunk]; for (let i = 0; i < 4; i++) { const out = 0.34 * k * k * (0.35 + 0.65 * (1 - sup.side[i])); for (const q of s.walls[f][i]) if (q.quad >= 0) { if (out > 0.08) destruct.strip(q, true); m.bend(q.quad, q.o, q.u, q.v, q.n, q.w, q.h, 0, out); } for (const q of s.walls[f + 1]?.[i] ?? []) if (q.quad >= 0 && f + 1 < s.top) m.bend(q.quad, q.o, q.u, q.v, q.n, q.w, q.h, out, 0); } }
    if (Math.floor(k * 4) !== Math.floor(was * 4) && k < 1) { this.g.bus.emit('strain', { p: V(sp.x, sp.y + (f + 0.5) * sp.fh, sp.z), k, size: Math.max(s.w, s.d) }); destruct.unzip(s, Math.min(s.top - 1, f + Math.floor(k * 4)), Math.floor(Math.random() * 4)); }
    if (Math.random() < (dt * 4.5) / busy) { const q = panel(f); if (q && q.state !== 'gone' && sup.cap > 0.12) { destruct.shatterPanel(q, q.n.clone().multiplyScalar(4 + Math.random() * 4), 0.55); const c = q.o.clone().addScaledVector(q.u, q.w / 2).addScaledVector(q.v, q.h / 2); fx.jetOut(c, q.n, 3, 9, 1.5, s.spec.material); this.g.bus.emit('impact', { p: c, energy: 60000, material: s.spec.material, byPlayer: false }); } }
    const d = Math.hypot(player.pos.x - s.spec.x, player.pos.z - s.spec.z); if (d < 60) { player.shake = Math.max(player.shake, 0.5 * (1 - d / 60)); if (Math.random() < dt * 9) this.g.haptics.pulse('both', 0.35 * (1 - d / 60), 60); }
  }
  update(dt: number) {
    this.crush = this.g.perf.tier ? 6 : 3; let busy = 0; // one or two buildings think per frame
    for (const s of this.working) { if (s.top <= 0) { this.working.delete(s); continue; } if (s.failing > 0) continue; if (!this.frames.has(s)) { // working out a new building takes a few frames. What has plainly lost its footing does not wait for that
        for (let f = 0; f < s.top && s.failing <= 0; f++) { const sup = supportOf(s, f); if (sup.cap < 0.2 || sup.side[sup.weakest] < 0.13) this.fail(s, f); } if (busy) continue; busy = 2; let d = this.drawing.get(s); if (!d) this.drawing.set(s, (d = this.framing(s))); if (d.next().done) this.drawing.delete(s); continue; }
      const fr = this.frames.get(s)!; fr.t -= dt; fr.groan -= dt; if (fr.t <= 0 && busy < (this.g.perf.tier ? 2 : 1)) { busy++; fr.t = 0.11; this.think(s); } }
    for (let i = this.failing.length - 1; i >= 0; i--) {
      const s = this.failing[i];
      s.failing -= dt; if (s.failing > 0.12 && s.spec.kind !== 'highway' && s.top > s.failFloor && this.bare(s, s.failFloor)) s.failing = 0.12; // nothing hangs in the air once its last wall has gone
      if (Math.random() < dt * 16) { const side = Math.floor(Math.random() * 4), row = s.walls[Math.min(s.top - 1, s.failFloor + Math.floor(Math.random() * 2))]?.[side], q = row?.[Math.floor(Math.random() * row.length)]; if (q) this.joint(q); }
      this.crumble(s, dt);
      if (s.failing <= 0) { this.failing.splice(i, 1); s.failing = 0; if (s.top > s.failFloor) { this.collapse(s, s.failFloor); this.check(s); if (s.below) this.check(s.below); } }
    }
    let room = this.g.perf.tier ? 3 : 1; // storeys crushed per frame
    for (let i = this.blocks.length - 1; i >= 0; i--) {
      const b = this.blocks[i]; if (dt <= 0) continue; b.age += dt;
      const t = b.body.translation(), v = b.body.linvel(); b.still = Math.abs(v.y) < 0.9 && (!b.parts || Math.hypot(v.x, v.z) < 0.7) ? b.still + dt : 0;
      if (t.y + (b.parts ? 0 : ((b.lo + b.hi) * b.s.spec.fh) / 2 - b.h / 2) < -8) { // the storeys that are left, not the middle of what it was
        this.remove(b); this.blocks.splice(i, 1); continue; }
      if (!b.parts && !b.hit && b.was.y < -2 && v.y > b.was.y * 0.5) b.hit = b.was.clone(); // stopped by whatever lay in its way: a heap, a car, the section below
      const stuck = b.age > 0.3 && b.still > 0.22; // nothing this heavy comes to rest in one piece
      if (b.parts) { if (b.broken || stuck || b.age > 14) { this.scatter(b); this.blocks.splice(i, 1); continue; } }
      else {
        const r = b.body.rotation(), up = 1 - 2 * (r.x * r.x + r.z * r.z); if (!b.flat && (up < 0.55 || b.age > 14)) { b.flat = true; if (b.zone) { this.pose(b); for (const y of b.floors[b.lo].bays) if (!y.gone) this.burst(b, y, v); } this.hull(b); }
        if (stuck) b.tired = Math.max(0.1, b.tired - dt * 2.5); const down = !b.flat && this.press(b, dt); if (room > 0 && b.age >= b.next && (b.flat ? b.hit || stuck || b.age > 14 || b.crushed : down || (b.hit && b.age > 0.1) || (stuck && b.tired < 0.2))) { room--; this.crushFloor(b); if (b.hi <= b.lo) { this.blocks.splice(i, 1); continue; } }
      }
      const now = b.body.linvel(); b.was.set(now.x, now.y, now.z); this.g.shards.setBody(b.slot, t, b.body.rotation() as any);
      if (Math.random() < dt * 5) this.g.fx.dust(V(t.x + (Math.random() - 0.5) * b.w, t.y + (b.lo * b.s.spec.fh) - b.h / 2, t.z + (Math.random() - 0.5) * b.d), 1, 2.2, UP, b.s.spec.material, undefined, 0.3);
    }
  }
}
const UP = V(0, 1, 0), DOWN = V(0, -1, 0);
const CALM = { zone: null as Range | null, held: new Set<Bay>(), drawn: [] as number[], pressed: -1, under: null as any, pile: 0, tired: 1, tonnes: 0, gable: false, heap: 0 };
/** What a wall still carries when the storey has closed to k of its height, in multiples of the weight it was built for: firm at first, then it has folded. */
const crushing = (k: number) => (k > 0.93 ? 1.9 : k > 0.72 ? 0.55 + ((k - 0.72) / 0.21) * 1.35 : k > 0.3 ? 0.55 : 0.55 + (0.3 - k) * 2);

function nearestOnBlock(b: Block, target: Vector3 | null): Vector3 {
  const t = b.body.translation(), p = V(t.x, Math.max(0.5, t.y - b.h * 0.3), t.z);
  if (!target) return p.setY(t.y - b.h * 0.5);
  const d = V(target.x - t.x, 0, target.z - t.z), l = d.length() || 1;
  return p.addScaledVector(d, (Math.min(b.w, b.d) * 0.55) / l);
}
export type { Block, Panel };
