import { Quaternion, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V, clamp } from '../core/util';
import { GROUPS, RAPIER, type Body, type Contact } from '../physics/PhysicsSystem';
import type { Range } from '../render/ShardMesh';
import { L } from '../render/TextureLab';
import { MATERIALS, StressGraph, prismVerts, type StressNode } from 'physx-1';
import { SIDES, Structure, type Panel } from './Structure';

/** A falling section of building: one rigid body carrying the facade that was standing a moment ago. */
interface Block { body: Body; slot: number; range: Range; s: Structure; w: number; h: number; d: number; hp: number; age: number; byPlayer: boolean; broken: boolean; /** Set when only part of a floor tore off: its panels, relative to the body's starting point. */ parts?: Part[] }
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
  private fail(s: Structure, f: number) {
    s.failFloor = f; s.lean.set(0, 0, 0); const sup = supportOf(s, f);
    for (let k = 0; k < 4; k++) s.lean.addScaledVector(SIDES[k].n, 1 - sup.side[k]);
    s.failing = (s.top - f) * s.spec.fh > 9 ? clamp(1 + s.height * 0.022, 1.3, 2.4) : 0.5; this.failing.push(s);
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
      if (q && q.state !== 'gone' && this.crush-- > 0) { this.g.destruct.shatterPanel(q, q.n.clone().multiplyScalar(2.5), 0.45); this.g.fx.dust(V(g.nodes[b.a].x, g.nodes[b.a].y, g.nodes[b.a].z), 2, 1.8, q.n, s.spec.material); }
    }
    // Overloaded walls show it before they give way
    let shown = 0; for (const b of g.bonds) if (b.level !== undefined && b.alive && b.strain > 0.55 && shown < 14) for (const e of [b.a, b.b]) { const q = (g.nodes[e].ref as Ref | null)?.p, k = b.strain > 0.85 ? 3 : b.strain > 0.7 ? 2 : 1; if (q && (q.wound & 3) < k) { shown++; this.g.destruct.mark(q, k); if (k > 1) this.g.fx.dust(V(g.nodes[e].x, g.nodes[e].y, g.nodes[e].z).addScaledVector(q.n, 0.2), 1, 0.8, q.n, s.spec.material); } }
    if (r.worst > 0.8 && fr.groan <= 0) { fr.groan = 1.6; const f = r.broken[0]?.level ?? 0; this.g.bus.emit('failing', { p: V(s.spec.x, s.spec.y + f * s.spec.fh, s.spec.z), size: s.w }); }
    // A storey with hardly anything left to stand on takes all above it down in one go.
    for (let f = 0; f < s.top; f++) {
      let all = 0, left = 0; for (const b of g.bonds) if (b.level === f) { all += b.k; if (b.alive) left += b.k * Math.min(g.nodes[b.a].whole, g.nodes[b.b].whole); }
      const sup = supportOf(s, f); // or with one whole side cut out from under it
      if (left < all * 0.24 || sup.side[sup.weakest] < 0.13) { this.fail(s, f); return; }
    }
    for (const is of r.islands) this.tear(s, is);
    const roof = s.above && s.above.top > 0 ? fr.slabs[ny].filter((i) => g.nodes[i].alive).length / fr.slabs[ny].length : 1;
    if (roof < 0.4) { const up = s.above!; this.g.destruct.activate(up); up.byPlayer = s.byPlayer; if (up.failing <= 0) this.fail(up, 0); }
    while (s.top > 0 && s.walls[s.top - 1].every((row) => row.every((p) => p.state === 'gone')) && s.slabs[s.top].split && s.slabs[s.top].panels.every((p) => p.state === 'gone')) this.dropFloors(s, s.top - 1);
    if (!r.broken.length && !r.islands.length) this.working.delete(s);
  }
  private crush = 0;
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
    const bl: Block = { body, slot, range, s, w: hi.x - lo.x, h: hi.y - lo.y, d: hi.z - lo.z, hp: 1, age: 0, byPlayer: s.byPlayer, broken: false, parts: panels.map((p) => ({ p: { ...p, shards: p.shards && p.shards.filter((q) => q.alive).map((q) => ({ ...q })) }, o: p.o.clone().sub(c) })) };
    // Neighbouring panels share one box, a little smaller than they look so the piece starts free of its surroundings
    const boxes: { p: Panel; x0: number; x1: number; y0: number; y1: number }[] = [], m = 0.12, rho = MATERIALS[sp.material].density;
    for (const p of [...panels].sort((a, b) => a.floor - b.floor || a.side - b.side || a.bay - b.bay)) { const q = boxes[boxes.length - 1], d = q && p.o.clone().sub(q.p.o); if (d && q.p.kind === p.kind && q.p.floor === p.floor && q.p.side === p.side && Math.abs(d.dot(p.u) - q.x1) < 0.05 && Math.abs(d.dot(p.v)) < 0.05) q.x1 += p.w; else boxes.push({ p, x0: 0, x1: p.w, y0: 0, y1: p.h }); }
    for (const b of boxes) { const { p } = b, q = at(p, (b.x0 + b.x1) / 2, p.h / 2, p.t / 2).sub(c), hu = Math.max(0.1, (b.x1 - b.x0) / 2 - m), hv = Math.max(0.1, p.h / 2 - m), ht = p.t / 2, x = Math.abs(p.n.x) > 0.5, wall = p.kind === 'wall';
      g.phys.own(g.phys.world.createCollider(RAPIER.ColliderDesc.cuboid(wall ? (x ? ht : hu) : hu, wall ? hv : ht, wall ? (x ? hu : ht) : hv).setTranslation(q.x, q.y, q.z).setDensity(rho).setFriction(0.7).setCollisionGroups(GROUPS.block), body), { type: 'block', ref: bl }); }
    for (const p of panels) g.destruct.lift(p);
    g.phys.track(body, 0.3); sm.setBody(slot, c, new Quaternion()); this.blocks.push(bl); g.bus.emit('collapse', { p: c, size: Math.max(bl.w, bl.h) * 0.7, byPlayer: s.byPlayer });
    for (let i = 0; i < 4; i++) g.fx.dust(V(lo.x + Math.random() * bl.w, lo.y, lo.z + Math.random() * bl.d), 2, 2.4, V(0, -0.3, 0), sp.material);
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
    const g0 = V(c.x, g.ground.heightAt(c.x, c.z), c.z), size = Math.max(b.w, b.d); if (c.y - b.h / 2 < g0.y + 2 && size > 6) g.ground.mound(g0, size * 0.4, clamp(b.h * 0.07, 0.3, 1.6), sp.material, sp.tint);
    g.fx.cloud(g0, size * 0.6, sp.material); g.shock(g0, size * 0.7, clamp(size * 0.3, 1.5, 6), 'land', false); g.shards.free(b.range); g.shards.freeSlot(b.slot); g.phys.removeBody(b.body);
  }

  private collapse(s: Structure, f: number) {
    const { g } = this, sp = s.spec, y0 = sp.y + f * sp.fh, H = (s.top - f) * sp.fh;
    this.collapses++;
    const c = V(sp.x, y0 + H / 2, sp.z);
    g.bus.emit('collapse', { p: c, size: Math.max(s.w, H), byPlayer: s.byPlayer });
    const t = s.w * s.d * H * 0.16;
    if (s.byPlayer) g.destruct.tonnes += t;
    g.bus.emit('destroyed', { tonnes: t, byPlayer: s.byPlayer });
    for (let i = 0; i < 10; i++) g.fx.dust(V(sp.x + (Math.random() - 0.5) * s.w, y0 + 1, sp.z + (Math.random() - 0.5) * s.d), 3, 4.5, V(0, 0.2, 0), sp.material);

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
    segs.forEach(([x, y], i) => this.makeBlock(s, x, y, i));
    this.dropFloors(s, f);
    if (s.above && s.above.top > 0) { const up = s.above; g.destruct.activate(up); up.lean.copy(s.lean); up.byPlayer = s.byPlayer; up.failing = 0; this.collapse(up, 0); }
  }
  private roofDown(s: Structure) {
    const sp = s.spec, y = sp.y + s.top * sp.fh;
    this.g.destruct.dropRoof(s);
    for (let i = 0; i < s.gx * s.gz; i++) this.g.chunks[s.chunk].hide(s.roofQuad0 + i);
    this.g.destruct.loosePlate(V(sp.x - s.w / 2, y, sp.z + s.d / 2), V(1, 0, 0), V(0, 0, -1), V(0, 1, 0), s.w, s.d, 0.3, sp.material === 'wood' ? L.WOOD : L.ROOF, sp.material === 'wood' ? L.WOOD : L.CONCRETE, sp.material, sp.tint, 12, V(0, -2, 0), s.w / 5, s.d / 5);
  }
  private deckFall(s: Structure) {
    const sp = s.spec, y = s.height;
    this.g.destruct.dropRoof(s);
    this.g.chunks[s.chunk].hide(s.roofQuad0);
    for (const sl of s.slabs) { this.g.phys.removeCollider(sl.col); sl.col = null; for (const p of sl.panels) for (const c of p.cols) this.g.phys.removeCollider(c); for (const p of sl.panels) this.g.shards.free(p.range); }
    for (const w of s.walls[0]) this.g.destruct.shatterPanel(w[0], s.lean.clone(), 0.5);
    s.top = 0;
    this.g.destruct.loosePlate(V(sp.x - s.w / 2, y, sp.z + s.d / 2), V(1, 0, 0), V(0, 0, -1), V(0, 1, 0), s.w, s.d, 0.7, L.ASPHALT, L.CONCRETE, 'concrete', [1.1, 1.1, 1.1], 9, s.lean.clone().multiplyScalar(1.4), s.w / 7, s.d / 7);
  }

  /** Removes floors f and up from the standing structure. */
  private dropFloors(s: Structure, f: number) {
    const { g } = this, m = g.chunks[s.chunk];
    g.destruct.dropRoof(s); g.destruct.unsettle(s, -1e9, 1e9, -1e9, 1e9, s.spec.y + f * s.spec.fh + 1.6);
    for (let l = f; l < s.top; l++) for (let side = 0; side < 4; side++) {
      g.phys.removeCollider(s.strips[l][side]); s.strips[l][side] = null;
      for (const p of s.walls[l][side]) { if (p.quad >= 0) m.hide(p.quad); g.shards.free(p.range); p.range = null; g.shards.free(p.rebar); p.rebar = null; const t = s.trims.get(l * 1000 + side * 100 + p.bay); if (t) for (let i = 0; i < t.n; i++) m.hide(t.q + i); for (const c of p.cols) g.phys.removeCollider(c); p.cols.length = 0; p.shards = null; p.state = 'gone'; p.frac = 0; }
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

  /** Copies the current look of floors a..b (including holes) into one falling rigid body. */
  private makeBlock(s: Structure, a: number, b: number, index: number): Block | null {
    const { g } = this, sp = s.spec, sm = g.shards, h = (b - a) * sp.fh, c = V(sp.x, sp.y + a * sp.fh + h / 2, sp.z);
    let quads = 4;
    for (let f = a; f < b; f++) { quads += 1; for (const row of s.walls[f]) for (const p of row) if (p.state !== 'gone') quads++; }
    const slot = sm.takeSlot();
    if (slot < 0) return null;
    g.destruct.makeRoom(quads * 6);
    const range = sm.begin(quads * 6);
    if (!range) { sm.freeSlot(slot); return null; }
    let used = 0;
    for (let f = a; f < b; f++) {
      for (const row of s.walls[f]) for (const p of row) if (p.state !== 'gone') {
        used++;
        const o = p.o.clone().sub(c), broken = p.state === 'fractured';
        const k = broken ? 0.55 + p.rnd * 0.4 : 1;
        sm.quad(o, p.u.clone().multiplyScalar(p.w * k), V(0, p.h * (broken ? 0.7 + p.rnd * 0.3 : 1), 0), p.n, [0, 0, p.uvw * k, p.uvh], p.layer, sp.tint, p.rnd, slot | (Math.max(p.wound, 2) << 11), p.state === 'intact' ? 1 : 0);
      }
      used++;
      sm.quad(V(-s.w / 2, (f - a) * sp.fh - h / 2 + 0.05, s.d / 2), V(s.w, 0, 0), V(0, 0, -s.d), V(0, 1, 0), [0, 0, s.w / 5, s.d / 5], f === a ? L.RUBBLE : L.CARPET, [0.8, 0.8, 0.8], 0, slot);
    }
    sm.quad(V(-s.w / 2, h / 2, s.d / 2), V(s.w, 0, 0), V(0, 0, -s.d), V(0, 1, 0), [0, 0, s.w / 5, s.d / 5], L.ROOF, [1, 1, 1], 0, slot);
    sm.quad(V(-s.w / 2, -h / 2, -s.d / 2), V(s.w, 0, 0), V(0, 0, s.d), V(0, -1, 0), [0, 0, s.w / 5, s.d / 5], L.RUBBLE, [0.8, 0.8, 0.8], 0, slot);
    used += 2;
    for (let i = used; i < quads; i++) sm.quad(V(), V(), V(), V(0, 1, 0), [0, 0, 0, 0], 0, [0, 0, 0], 0, slot);

    const lean = s.lean.clone(); lean.y = 0;
    const k = Math.min(1, lean.length()) * (0.1 + index * 0.05); if (lean.lengthSq() > 1e-4) lean.normalize();
    const body = g.phys.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(c.x, c.y, c.z).setAngvel({ x: lean.z * k, y: 0, z: -lean.x * k }).setLinvel(lean.x * k * 6, -1, lean.z * k * 6).setAngularDamping(0.05));
    const col = g.phys.world.createCollider(RAPIER.ColliderDesc.cuboid(s.w / 2 - 0.15, h / 2 - 0.06, s.d / 2 - 0.15).setDensity(180).setFriction(0.6).setCollisionGroups(GROUPS.block), body);
    const bl: Block = { body, slot, range, s, w: s.w, h, d: s.d, hp: 1, age: 0, byPlayer: s.byPlayer, broken: false };
    g.phys.own(col, { type: 'block', ref: bl }); g.phys.track(body);
    sm.setBody(slot, c, new Quaternion());
    this.blocks.push(bl);
    return bl;
  }

  contact(c: Contact) {
    for (const [a, b] of [[c.a, c.b], [c.b, c.a]] as const) {
      if (a.type !== 'block') continue;
      const bl = a.ref as Block;
      if (bl.broken) continue;
      const v = this.g.phys.preVel.get(bl.body.handle), speed = c.speed;
      if (b.type === 'prop') { this.g.props.crush(b.ref, speed); continue; }
      if (speed < 4 || bl.age < 0.12) continue;
      const p = nearestOnBlock(bl, b.type === 'structure' ? V((b.ref as Structure).spec.x, 0, (b.ref as Structure).spec.z) : null);
      this.g.bus.emit('blockHit', { p, speed, size: bl.w });
      if (b.type === 'structure') {
        const s = b.ref as Structure;
        if (bl.parts) { bl.hp -= 0.34; this.g.destruct.damage(s, p, v!.clone().normalize(), clamp(1 + speed * 0.12, 1, 4), bl.byPlayer); }
        else if (s === bl.s && s.top > 0) { // pancake: the section eats the floor below it
          bl.hp -= 0.3;
          const f = s.top - 1;
          for (const row of s.walls[f]) for (const q of row) this.g.destruct.shatterPanel(q, q.n.clone().multiplyScalar(5), 0.25);
          this.dropFloors(s, f); this.check(s);
          for (let i = 0; i < 6; i++) { const k = SIDES[i % 4].n; this.g.fx.dust(V(s.spec.x, s.spec.y + f * s.spec.fh, s.spec.z).addScaledVector(k, s.reach(i % 4)), 3, 4, k, s.spec.material); }
          if (v) bl.body.setLinvel({ x: v.x, y: v.y * 0.72, z: v.z }, true);
        } else if (s !== bl.s) { bl.hp -= 0.4; this.g.destruct.damage(s, p, v!.clone().normalize(), clamp(2.2 + speed * 0.14, 2, 6), bl.byPlayer); if (v) bl.body.setLinvel({ x: v.x * 0.5, y: v.y * 0.7, z: v.z * 0.5 }, true); }
        else bl.hp -= 0.5;
      } else if (b.type === 'ground') bl.hp = 0;
      else if (b.type === 'block') bl.hp -= 0.28;
      if (bl.hp <= 0) bl.broken = true;
    }
  }

  /** The section hits the ground: walls come off as big plates, the inside becomes a rubble mound. */
  private shatter(b: Block) {
    if (b.parts) { this.scatter(b); return; }
    const { g } = this, t = b.body.translation(), r = b.body.rotation(), q = new Quaternion(r.x, r.y, r.z, r.w), sp = b.s.spec, c = V(t.x, t.y, t.z);
    const v = g.phys.preVel.get(b.body.handle) ?? V();
    const vel = v.clone().multiplyScalar(0.25); vel.y = Math.min(1, vel.y * -0.05);
    const floors = Math.max(1, Math.round(b.h / sp.fh));
    for (let k = 0; k < 4; k++) {
      const n = SIDES[k].n, u = SIDES[k].u, w = k % 2 ? b.d : b.w, reach = k % 2 ? b.w / 2 : b.d / 2;
      const o = n.clone().multiplyScalar(reach).addScaledVector(u, -w / 2).add(V(0, -b.h / 2, 0)).applyQuaternion(q).add(c);
      g.destruct.loosePlate(o, u.clone().applyQuaternion(q), V(0, 1, 0).applyQuaternion(q), n.clone().applyQuaternion(q), w, b.h, 0.4, sp.skeleton ? L.CONCRETE : sp.body, L.PLASTER, sp.material === 'glass' ? 'concrete' : sp.material, sp.tint, g.perf.tier > 0 ? 11 : 7, vel.clone().addScaledVector(n.clone().applyQuaternion(q), 3.5), b.s.bays(k), floors);
    }
    const g0 = V(c.x, g.ground.heightAt(c.x, c.z), c.z);
    g.ground.mound(g0, Math.max(b.w, b.d) * 0.62, clamp(b.h * 0.13, 0.7, 4.5), sp.material, sp.tint);
    for (let i = 0; i < 12; i++) { const a = (i / 12) * 6.283; g.fx.dust(g0.clone().add(V(Math.cos(a) * b.w * 0.5, 1, Math.sin(a) * b.d * 0.5)), 3, 6.5, V(Math.cos(a), 0.15, Math.sin(a)), 'concrete'); }
    g.fx.cloud(g0, Math.max(b.w, b.d) * 0.9, sp.material); if (b.byPlayer) for (let i = 0; i < 3; i++) g.ground.fissure(g0.clone().setY(g0.y), V(Math.cos(i * 2.1), 0, Math.sin(i * 2.1)), Math.max(b.w, b.d), 0.9);
    g.shock(g0, Math.max(b.w, b.h) * 0.9, clamp(v.length() * 0.35, 2, 9), 'land', false);
    g.shards.free(b.range); g.shards.freeSlot(b.slot); g.phys.removeBody(b.body);
  }

  /** The last seconds of a building: the weak storey bursts bay by bay, windows pop above it, and cracks climb. */
  private crumble(s: Structure, dt: number) {
    if (s.spec.kind === 'highway' || dt <= 0) return; const { destruct, fx, player } = this.g, any = <T>(l: T[]) => l[Math.floor(Math.random() * l.length)], f = s.failFloor, busy = this.failing.length;
    if (!s.walls[f]) return; const panel = (l: number) => { const row = any(s.walls[l] ?? []); return row?.length ? any(row) : null; };
    if (Math.random() < (dt * 16) / busy) { const q = panel(Math.min(s.top - 1, f + Math.floor(Math.random() ** 2 * (s.top - f)))); if (q) destruct.mark(q, 3); }
    if (Math.random() < (dt * 7) / busy) { const q = panel(Math.min(s.top - 1, f + Math.floor(Math.random() * 4))); if (q?.state === 'intact') destruct.breakGlass(q); }
    if (Math.random() < (dt * 4.5) / busy) { const q = panel(f); if (q && q.state !== 'gone' && supportOf(s, f).cap > 0.12) { destruct.shatterPanel(q, q.n.clone().multiplyScalar(4 + Math.random() * 4), 0.55); const c = q.o.clone().addScaledVector(q.u, q.w / 2).addScaledVector(q.v, q.h / 2); fx.dust(c, 4, 2.2, q.n, s.spec.material); this.g.bus.emit('impact', { p: c, energy: 60000, material: s.spec.material, byPlayer: false }); } }
    const d = Math.hypot(player.pos.x - s.spec.x, player.pos.z - s.spec.z); if (d < 60) { player.shake = Math.max(player.shake, 0.5 * (1 - d / 60)); if (Math.random() < dt * 9) this.g.haptics.pulse('both', 0.35 * (1 - d / 60), 60); }
  }
  update(dt: number) {
    this.crush = this.g.perf.tier ? 6 : 3; let busy = 0; // one or two buildings think per frame
    for (const s of this.working) { if (s.top <= 0) { this.working.delete(s); continue; } if (s.failing > 0) continue; const fr = this.frame(s); fr.t -= dt; fr.groan -= dt; if (fr.t <= 0 && busy < 2) { busy++; fr.t = 0.11; this.think(s); } }
    for (let i = this.failing.length - 1; i >= 0; i--) {
      const s = this.failing[i];
      s.failing -= dt;
      if (Math.random() < dt * 14) { const k = SIDES[Math.floor(Math.random() * 4)], side = SIDES.indexOf(k); this.g.fx.dust(V(s.spec.x, s.spec.y + (s.failFloor + Math.random()) * s.spec.fh, s.spec.z).addScaledVector(k.n, s.reach(side)).addScaledVector(k.u, (Math.random() - 0.5) * s.w), 1, 1.4, k.n, s.spec.material); }
      this.crumble(s, dt);
      if (s.failing <= 0) { this.failing.splice(i, 1); s.failing = 0; if (s.top > s.failFloor) { this.collapse(s, s.failFloor); this.check(s); if (s.below) this.check(s.below); } }
    }
    for (let i = this.blocks.length - 1; i >= 0; i--) {
      const b = this.blocks[i];
      b.age += dt;
      const t = b.body.translation();
      if (b.broken || b.age > 14 || t.y < -5 || (b.age > 2 && b.body.isSleeping())) { this.shatter(b); this.blocks.splice(i, 1); continue; }
      this.g.shards.setBody(b.slot, t, b.body.rotation() as any);
      if (Math.random() < dt * 9) this.g.fx.dust(V(t.x + (Math.random() - 0.5) * b.w, t.y - b.h / 2, t.z + (Math.random() - 0.5) * b.d), 1, 3, V(0, 1, 0), 'concrete');
    }
  }
}

function nearestOnBlock(b: Block, target: Vector3 | null): Vector3 {
  const t = b.body.translation(), p = V(t.x, Math.max(0.5, t.y - b.h * 0.3), t.z);
  if (!target) return p.setY(t.y - b.h * 0.5);
  const d = V(target.x - t.x, 0, target.z - t.z), l = d.length() || 1;
  return p.addScaledVector(d, (Math.min(b.w, b.d) * 0.55) / l);
}
export type { Block, Panel };
