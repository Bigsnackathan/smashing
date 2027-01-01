import { Quaternion, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V, clamp } from '../core/util';
import { GROUPS, RAPIER, type Body, type Collider, type Contact } from '../physics/PhysicsSystem';
import type { Range } from '../render/ShardMesh';
import { L } from '../render/TextureLab';
import { MATERIALS, StressGraph, prismVerts, type StressNode } from 'physx-1';
import { SIDES, Structure, type Extra, type Panel } from './Structure';

/** A falling section of building: one rigid body carrying the facade that was standing a moment ago. */
interface Block { body: Body; slot: number; range: Range; s: Structure; w: number; h: number; d: number; hp: number; age: number; byPlayer: boolean; broken: boolean;
  /** Its storeys from the bottom up. They are crushed one at a time: lo is the lowest still whole, hi is one past the highest. */
  floors: (Range | null)[]; /** How much of each side of each storey is there to burst. */ sides: number[][]; lo: number; hi: number; col: Collider | null; /** The speed it arrived with, while a storey is waiting to be crushed. */ hit: Vector3 | null; next: number; /** Its velocity a frame ago. */ was: Vector3; still: number; /** On its side: every storey lands at once. */ flat: boolean; crushed: number; top: Extra['box'][];
  /** Set when only part of a floor tore off: its panels, relative to the body's starting point. */ parts?: Part[] }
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
  forget(s: Structure) { this.frames.delete(s); this.working.delete(s); this.failing = this.failing.filter((q) => q !== s); }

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
    s.failing = (s.top - f) * s.spec.fh > 9 ? clamp(1 + s.height * 0.022, 1.3, 2.4) : 0.5; s.failFor = s.failing; this.failing.push(s);
    this.g.destruct.unzip(s, f, sup.weakest); this.g.bus.emit('strain', { p: V(s.spec.x, s.spec.y + (f + 0.5) * s.spec.fh, s.spec.z), k: 0.5, size: Math.max(s.w, s.d) });
    this.g.bus.emit('failing', { p: V(s.spec.x, s.spec.y + f * s.spec.fh, s.spec.z), size: Math.max(s.w, s.height * 0.5) });
  }

  /** Describes the undamaged building to Physx-1: walls stand on walls, floors tie them together, the core takes its share. */
  private frame(s: Structure): Frame {
    const old = this.frames.get(s); if (old) return old;
    const sp = s.spec, g = new StressGraph(this.g.phys.gravity), rho = MATERIALS[sp.material].density, base = g.node(V(sp.x, sp.y - 1, sp.z), 0, null, true), walls: number[][][] = [], slabs: number[][] = [[]], cores: number[] = [], cw = s.w / s.gx, cd = s.d / s.gz;
    for (let f = 0; f < sp.ny; f++) {
      const ring: number[] = [], y = sp.y + (f + 0.5) * sp.fh; walls.push([]);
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
    const fr: Frame = { g, walls, slabs, cores, roof: g.nodes[slabs[sp.ny][0]].mass, t: 0, groan: 0 }; this.carry(s, fr); g.design(2.6, 2.4, this.bending);
    this.frames.set(s, fr); if (this.frames.size > 24) for (const k of this.frames.keys()) if (k !== s && !this.working.has(k)) { this.frames.delete(k); break; }
    return fr;
  }
  /** Weight of whatever still stands on this building's roof. */
  private carry(s: Structure, fr: Frame) { let m = 0; for (let a = s.above; a; a = a.above) m += a.w * a.d * a.top * a.spec.fh * 130; const top = fr.slabs[s.spec.ny]; for (const i of top) fr.g.nodes[i].mass = fr.roof + m / top.length; }

  private think(s: Structure) {
    const fr = this.frame(s), { g } = fr, ny = s.spec.ny; this.carry(s, fr);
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
    const bl: Block = { body, slot, range, s, w: hi.x - lo.x, h: hi.y - lo.y, d: hi.z - lo.z, hp: 1, age: 0, byPlayer: s.byPlayer, broken: false, floors: [], sides: [], lo: 0, hi: 0, col: null, hit: null, next: 0, was: V(), still: 0, flat: false, crushed: 0, top: [], parts: panels.map((p) => ({ p: { ...p, shards: p.shards && p.shards.filter((q) => q.alive).map((q) => ({ ...q })) }, o: p.o.clone().sub(c) })) };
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
    if (s.byPlayer) g.destruct.tonnes += t;
    g.bus.emit('destroyed', { tonnes: t, byPlayer: s.byPlayer });
    for (let k = 0; k < 4; k++) for (let i = 0; i < 2; i++) g.fx.jetOut(V(sp.x, y0 + 1.2, sp.z).addScaledVector(SIDES[k].n, s.reach(k)).addScaledVector(SIDES[k].u, (Math.random() - 0.5) * s.w * 0.8), SIDES[k].n, 4, 11, 3.2, sp.material);

    // The failed floor itself bursts apart
    for (const row of s.walls[f]) for (const p of row) g.destruct.shatterPanel(p, p.n.clone().multiplyScalar(3), 0.4);
    if (sp.kind === 'highway') { this.deckFall(s); return; }
    // Everything above becomes falling sections of up to eight floors
    const top = s.top;
    let a = f + 1;
    const segs: [number, number][] = [];
    while (a < top) { const n = Math.min(g.perf.tier ? 5 : 8, top - a); segs.push([a, a + n]); a += n; }
    if (!segs.length) { // single storey: the roof plate comes down in pieces
      for (let l = f + 1; l <= top; l++) { const sl = s.slabs[l]; g.phys.removeCollider(sl.col); sl.col = null; g.shards.free(sl.whole); sl.whole = null; }
      this.roofDown(s);
    }
    this.copy = g.perf.tier ? 60000 : 14000;
    segs.forEach(([x, y], i) => { if (!this.makeBlock(s, x, y, i)) for (let l = x; l < y; l++) for (const row of s.walls[l]) for (const p of row) g.destruct.shatterPanel(p, p.n, 0.3); });
    this.dropFloors(s, f, segs.length > 0 && !s.gableH);
    if (s.above && s.above.top > 0) { const up = s.above; g.destruct.activate(up); up.lean.copy(s.lean); up.byPlayer = s.byPlayer; up.failing = 0; this.collapse(up, 0); }
  }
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
    g.destruct.dropRoof(s, carried); if (!quiet && f < 1) g.destruct.dropBelt(s); if (!quiet) g.destruct.unsettle(s, -1e9, 1e9, -1e9, 1e9, s.spec.y + f * s.spec.fh + 1.6);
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
    const floors: (Range | null)[] = [], roof = b === sp.ny && !s.roofGone && !s.gableH, top: Extra['box'][] = [], boxes: [Extra, Extra['box']][] = [];
    if (roof) for (const e of s.extras) { if (e.gone || e.kind === 'belt' || e.kind === 'soffit' || e.kind === 'gable') continue; const n = s.segments(e); for (let i = 0; i < n; i++) { if (e.lost?.[i]) continue; let j = i + 1; while (j < n && !e.lost?.[j]) j++; const x = s.stretch(e, i, j); boxes.push([e, x]); if (top.length < 10) top.push([x[0] - c.x, x[1] - c.y, x[2] - c.z, x[3], x[4], x[5]]); i = j; } }
    const W = V(s.w, 0, 0), D = V(0, 0, -s.d), D2 = V(0, 0, s.d), H = V(0, sp.fh, 0), uv: [number, number, number, number] = [0, 0, s.w / 5, s.d / 5];
    for (let f = a; f < b; f++) {
      const whole: Panel[] = [], torn: Panel[] = []; let n = 12, open = false;
      for (const row of s.walls[f]) for (const p of row) {
        if (p.state === 'gone') { open = true; continue; } let v = 0; if (p.shards) for (const q of p.shards) if (q.alive) v += prismVerts(q.pts.length / 2);
        if (p.shards && v <= this.copy) { torn.push(p); n += v; this.copy -= v; open = true; } else { whole.push(p); n += 6; }
      }
      if (open) n += whole.length * 6; const last = f === b - 1; if (last) n += 6 + boxes.length * 36;
      g.destruct.makeRoom(n); const range = sm.begin(n); floors.push(range); if (!range) continue; const y = (f - a) * sp.fh - h / 2;
      for (const p of torn) for (const q of p.shards!) if (q.alive) g.destruct.writePrism(p, q, slot, c);
      for (const p of whole) { const o = p.o.clone().sub(c); sm.quad(o, p.u.clone().multiplyScalar(p.w), H, p.n, [0, 0, p.uvw, p.uvh], p.layer, sp.tint, p.rnd, slot | (Math.max(p.wound, 2) << 11), p.state === 'intact' ? 1 : 0); if (open) sm.quad(o.addScaledVector(p.n, -p.t).addScaledVector(p.u, p.w), p.u.clone().multiplyScalar(-p.w), H, p.n.clone().negate(), [0, 0, p.w / 4, p.h / 4], p.inner, [0.85, 0.85, 0.85], 0, slot); }
      sm.quad(V(-s.w / 2, y + 0.05, s.d / 2), W, D, UP, uv, f === a ? L.RUBBLE : L.CARPET, [0.8, 0.8, 0.8], 0, slot); sm.quad(V(-s.w / 2, y, -s.d / 2), W, D2, DOWN, uv, L.RUBBLE, [0.7, 0.7, 0.7], 0, slot);
      if (last) { sm.quad(V(-s.w / 2, h / 2, s.d / 2), W, D, UP, uv, L.ROOF, [1, 1, 1], 0, slot); for (const [e, x] of boxes) g.destruct.boxQuads(x, e.layer, e.tint, slot, c); }
    }
    const lean = s.lean.clone(); lean.y = 0;
    const k = Math.min(1, lean.length()) * (0.1 + index * 0.05); if (lean.lengthSq() > 1e-4) lean.normalize();
    const body = g.phys.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(c.x, c.y, c.z).setAngvel({ x: lean.z * k, y: 0, z: -lean.x * k }).setLinvel(lean.x * k * 6, -1, lean.z * k * 6).setAngularDamping(0.05));
    const bl: Block = { body, slot, range: { start: 0, count: 0 }, s, w: s.w, h, d: s.d, hp: 1, age: 0, byPlayer: s.byPlayer, broken: false, floors, sides: s.walls.slice(a, b).map((f) => f.map((row) => row.reduce((m, p) => m + (p.state === 'gone' ? 0 : p.frac), 0) / row.length)), lo: 0, hi: b - a, col: null, hit: null, next: 0, was: V(), still: 0, flat: false, crushed: 0, top };
    this.hull(bl); g.phys.track(body); sm.setBody(slot, c, new Quaternion()); this.blocks.push(bl);
    return bl;
  }
  /** Gives the section a solid box around the storeys it still has. */
  private hull(b: Block) {
    const { phys } = this.g, fh = b.s.spec.fh; phys.removeCollider(b.col);
    b.col = phys.own(phys.world.createCollider(RAPIER.ColliderDesc.cuboid(b.w / 2 - 0.15, ((b.hi - b.lo) * fh) / 2 - 0.06, b.d / 2 - 0.15).setTranslation(0, ((b.lo + b.hi) * fh) / 2 - b.h / 2, 0).setDensity(180).setFriction(0.6).setCollisionGroups(GROUPS.block), b.body), { type: 'block', ref: b });
  }
  /** One storey gives way under the weight above it: its walls burst outwards, its air blows out as dust, and the rest keeps coming. */
  private crushFloor(b: Block, falling: boolean) {
    const { g } = this, sp = b.s.spec, fh = sp.fh, hi = g.perf.tier > 0, t = b.body.translation(), r = b.body.rotation(), q = new Quaternion(r.x, r.y, r.z, r.w), c = V(t.x, t.y, t.z), up = V(0, 1, 0).applyQuaternion(q), v = b.hit ?? V(0, -5, 0), speed = v.length();
    const i = up.y < -0.2 ? --b.hi : b.lo++, y = i * fh - b.h / 2, at = (x: number, Y: number, z: number) => V(x, Y, z).applyQuaternion(q).add(c), mat = sp.material === 'glass' ? 'concrete' : sp.material; g.shards.free(b.floors[i]); b.floors[i] = null; b.crushed++;
    for (let k = 0; k < 4; k++) {
      if ((b.sides[i]?.[k] ?? 0) < 0.3) continue; // that wall was gone before it fell
      const n = SIDES[k].n, u = SIDES[k].u, w = k % 2 ? b.d : b.w, reach = k % 2 ? b.w / 2 : b.d / 2, N = n.clone().applyQuaternion(q), o = at(n.x * reach - (u.x * w) / 2, y, n.z * reach - (u.z * w) / 2);
      g.destruct.loosePlate(o, u.clone().applyQuaternion(q), up.clone(), N, w, fh, 0.4, sp.skeleton ? L.CONCRETE : sp.body, L.PLASTER, mat, sp.tint, hi ? 7 : 3, N.clone().multiplyScalar(2.2 + speed * 0.22).add(V(v.x * 0.4, 0.5, v.z * 0.4)), b.s.bays(k), 1);
      if (hi || (k + i) % 2 === 0) g.fx.jetOut(at(n.x * reach, y + fh * 0.4, n.z * reach).addScaledVector(u, (Math.random() - 0.5) * w * 0.6), N, 4, 7 + speed * 0.7, 3, mat);
      if (!sp.skeleton && (k + i) % 4 === 0) g.fx.glass(at(n.x * reach, y + fh / 2, n.z * reach), u, up, N, 2.4, 1.6);
    }
    if (hi || i % 2 === 0) g.destruct.loosePlate(at(-b.w * 0.42, y + 0.3, b.d * 0.42), V(1, 0, 0).applyQuaternion(q), V(0, 0, -1).applyQuaternion(q), up.clone(), b.w * 0.84, b.d * 0.84, 0.34, L.CARPET, L.CONCRETE, sp.material === 'wood' ? 'wood' : 'concrete', [0.85, 0.85, 0.85], hi ? 6 : 3, V(v.x * 0.4, 0.4, v.z * 0.4), b.w / 5, b.d / 5);
    const size = Math.max(b.w, b.d), low = V(c.x, 0, c.z), foot = at(0, y, 0); low.y = g.ground.heightAt(foot.x, foot.z); low.x = foot.x; low.z = foot.z; const down = Math.abs(foot.y - low.y) < 5;
    if (down) { g.fx.roll(low, size * 0.42, hi ? 12 : 9, 5 + speed * 0.55, 2.4 + size * 0.12, mat, 0.82); if (b.crushed % 2) g.fx.haze(low, size * 0.55, 2, mat, 0.34); if (b.crushed === 1) { g.shock(low, size * 0.9, clamp(speed * 0.35, 2, 9), 'land', false); if (b.byPlayer) for (let j = 0; j < 3; j++) g.ground.fissure(low.clone(), V(Math.cos(j * 2.1), 0, Math.sin(j * 2.1)), size, 0.9); } }
    g.bus.emit('floorCrush', { p: down ? low : foot, size, left: b.hi - b.lo, speed });
    if (b.hi <= b.lo) { this.finish(b, low, down, size); return; }
    this.hull(b); b.hit = null; b.still = 0; b.next = b.age + 0.03;
    if (falling) { const w = b.body.angvel(), m = Math.hypot(w.x, w.y, w.z), k = m > 0.5 ? 0.5 / m : 1; b.body.setLinvel({ x: v.x * 0.8, y: Math.min(-5, v.y * 0.82), z: v.z * 0.8 }, true); b.body.setAngvel({ x: w.x * k, y: w.y * k, z: w.z * k }, true); }
  }
  /** The last storey is down: what is left is a heap, and the dust that hangs over it. */
  private finish(b: Block, p: Vector3, down: boolean, size: number) {
    const { g } = this, sp = b.s.spec, t = b.body.translation(), r = b.body.rotation(), q = new Quaternion(r.x, r.y, r.z, r.w);
    for (const [x, y, z, sx, sy, sz] of b.top.splice(0)) { const e = Math.max(sx, sz), u = V(sx > sz ? 1 : 0, 0, sx > sz ? 0 : -1), n = u.clone().cross(UP), o = V(x, y, z).addScaledVector(u, -e / 2).applyQuaternion(q).add(t as Vector3); g.destruct.loosePlate(o, u.applyQuaternion(q), UP.clone().applyQuaternion(q), n.applyQuaternion(q), e, sy, Math.min(0.4, sx, sz), L.CONCRETE, L.RUBBLE, 'concrete', sp.tint, 2, V(0, 1, 0), e / 4, sy / 4); }
    if (down) { g.ground.mound(p, size * 0.62, clamp(b.h * 0.13, 0.7, 4.5), sp.material, sp.tint); g.fx.haze(p, size * 0.8, g.perf.tier ? 9 : 6, sp.material, 0.36); } else g.fx.haze(V(t.x, t.y, t.z), size * 0.5, 4, sp.material, 0.26);
    this.remove(b);
  }
  private remove(b: Block) { const { shards, phys } = this.g; for (const f of b.floors) shards.free(f); shards.free(b.range); shards.freeSlot(b.slot); phys.removeBody(b.body); b.broken = true; b.lo = b.hi; }

  contact(c: Contact) {
    for (const [a, b] of [[c.a, c.b], [c.b, c.a]] as const) {
      if (a.type !== 'block') continue;
      const bl = a.ref as Block;
      if (bl.broken) continue;
      const v = this.g.phys.preVel.get(bl.body.handle), speed = c.speed;
      if (b.type === 'prop') { this.g.props.crush(b.ref, speed); continue; }
      if (!bl.parts && b.type === 'ground') { if (bl.age > 0.05 && speed > 1.5) { if (!bl.hit) this.g.bus.emit('blockHit', { p: nearestOnBlock(bl, null), speed, size: bl.w }); bl.hit = v?.clone() ?? V(0, -speed, 0); } continue; }
      if (speed < 4 || bl.age < 0.12) continue;
      const p = nearestOnBlock(bl, b.type === 'structure' ? V((b.ref as Structure).spec.x, 0, (b.ref as Structure).spec.z) : null);
      this.g.bus.emit('blockHit', { p, speed, size: bl.w });
      if (b.type === 'structure') {
        const s = b.ref as Structure;
        if (bl.parts) { bl.hp -= 0.34; this.g.destruct.damage(s, p, v!.clone().normalize(), clamp(1 + speed * 0.12, 1, 4), bl.byPlayer); }
        else if (s === bl.s && s.top > 0) { // pancake: the section eats the floor below it
          bl.hp -= 0.12;
          const f = s.top - 1;
          for (const row of s.walls[f]) for (const q of row) this.g.destruct.shatterPanel(q, q.n.clone().multiplyScalar(5), 0.25);
          this.dropFloors(s, f); this.check(s);
          for (let i = 0; i < 4; i++) { const k = SIDES[i].n; this.g.fx.jetOut(V(s.spec.x, s.spec.y + (f + 0.5) * s.spec.fh, s.spec.z).addScaledVector(k, s.reach(i)), k, 4, 8 + speed * 0.6, 3.2, s.spec.material); }
          this.g.bus.emit('floorCrush', { p: V(s.spec.x, s.spec.y + f * s.spec.fh, s.spec.z), size: Math.max(s.w, s.d), left: f, speed });
          if (v) bl.body.setLinvel({ x: v.x, y: v.y * 0.82, z: v.z }, true);
        } else if (s !== bl.s) { bl.hp -= 0.25; this.g.destruct.damage(s, p, v!.clone().normalize(), clamp(2.2 + speed * 0.14, 2, 6), bl.byPlayer); if (v) bl.body.setLinvel({ x: v.x * 0.5, y: v.y * 0.7, z: v.z * 0.5 }, true); }
        else bl.hp -= 0.5;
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
    for (const s of this.working) { if (s.top <= 0) { this.working.delete(s); continue; } if (s.failing > 0) continue; if (!this.frames.has(s)) { if (busy) continue; busy = 2; this.frame(s); continue; } // working out a new building is a frame's work by itself
      const fr = this.frame(s); fr.t -= dt; fr.groan -= dt; if (fr.t <= 0 && busy < (this.g.perf.tier ? 2 : 1)) { busy++; fr.t = 0.11; this.think(s); } }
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
      const t = b.body.translation(), v = b.body.linvel(); b.still = Math.hypot(v.x, v.y, v.z) < 0.7 ? b.still + dt : 0;
      if (t.y + (b.parts ? 0 : ((b.lo + b.hi) * b.s.spec.fh) / 2 - b.h / 2) < -8) { // the storeys that are left, not the middle of what it was
        this.remove(b); this.blocks.splice(i, 1); continue; }
      if (!b.parts && !b.hit && b.was.y < -2 && v.y > b.was.y * 0.5) b.hit = b.was.clone(); // stopped by whatever lay in its way: a heap, a car, the section below
      const stuck = b.age > 0.4 && b.still > 0.3; // nothing this heavy comes to rest in one piece
      if (b.parts) { if (b.broken || stuck || b.age > 14) { this.scatter(b); this.blocks.splice(i, 1); continue; } }
      else if (room > 0 && b.age >= b.next && (b.hit || b.flat || stuck || b.hp <= 0 || b.age > 14)) {
        const r = b.body.rotation(), up = 1 - 2 * (r.x * r.x + r.z * r.z); if (Math.abs(up) < 0.5 || b.hp <= 0 || b.age > 14) b.flat = true;
        room--; this.crushFloor(b, !b.flat); if (b.hi <= b.lo) { this.blocks.splice(i, 1); continue; }
      }
      const now = b.body.linvel(); b.was.set(now.x, now.y, now.z); this.g.shards.setBody(b.slot, t, b.body.rotation() as any);
      if (Math.random() < dt * 5) this.g.fx.dust(V(t.x + (Math.random() - 0.5) * b.w, t.y + (b.lo * b.s.spec.fh) - b.h / 2, t.z + (Math.random() - 0.5) * b.d), 1, 2.2, UP, b.s.spec.material, undefined, 0.3);
    }
  }
}
const UP = V(0, 1, 0), DOWN = V(0, -1, 0);

function nearestOnBlock(b: Block, target: Vector3 | null): Vector3 {
  const t = b.body.translation(), p = V(t.x, Math.max(0.5, t.y - b.h * 0.3), t.z);
  if (!target) return p.setY(t.y - b.h * 0.5);
  const d = V(target.x - t.x, 0, target.z - t.z), l = d.length() || 1;
  return p.addScaledVector(d, (Math.min(b.w, b.d) * 0.55) / l);
}
export type { Block, Panel };
