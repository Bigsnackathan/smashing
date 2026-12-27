import { Quaternion, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V, clamp } from '../core/util';
import { GROUPS, RAPIER, type Body, type Contact } from '../physics/PhysicsSystem';
import type { Range } from '../render/ShardMesh';
import { L } from '../render/TextureLab';
import { SIDES, Structure, type Panel } from './Structure';

/** A falling section of building: one rigid body carrying the facade that was standing a moment ago. */
interface Block { body: Body; slot: number; range: Range; s: Structure; w: number; h: number; d: number; hp: number; age: number; byPlayer: boolean; broken: boolean }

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
/** A floor gives way when too little of it is left for what it carries, or when one whole side is cut out. */
export function mustFail(s: Structure, f: number, sup: Support): boolean {
  const above = s.top - f + (s.above ? s.above.top : 0);
  const need = clamp(0.34 + above * 0.012, 0.34, 0.6);
  return sup.cap < need || sup.side[sup.weakest] < 0.16;
}

export class StructuralDamageSystem {
  readonly blocks: Block[] = [];
  private failing: Structure[] = [];
  collapses = 0;
  constructor(private g: Game) {}

  check(s: Structure) {
    if (s.failing > 0 || !s.active || s.top <= 0) return;
    for (let f = 0; f < s.top; f++) {
      const sup = supportOf(s, f);
      if (!mustFail(s, f, sup)) continue;
      s.failFloor = f;
      s.lean.set(0, 0, 0);
      for (let k = 0; k < 4; k++) s.lean.addScaledVector(SIDES[k].n, 1 - sup.side[k]);
      const big = (s.top - f) * s.spec.fh > 9;
      s.failing = big ? 1.9 : 0.55;
      this.failing.push(s);
      this.g.bus.emit('failing', { p: V(s.spec.x, s.spec.y + f * s.spec.fh, s.spec.z), size: Math.max(s.w, s.height * 0.5) });
      return;
    }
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
    g.destruct.dropRoof(s);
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
        sm.quad(o, p.u.clone().multiplyScalar(p.w * k), V(0, p.h * (broken ? 0.7 + p.rnd * 0.3 : 1), 0), p.n, [0, 0, p.uvw * k, p.uvh], p.layer, sp.tint, p.rnd, slot, p.state === 'intact' ? 1 : 0);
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
      const v = this.g.phys.preVel.get(bl.body.handle);
      const speed = v ? v.length() : 0;
      if (b.type === 'prop') { this.g.props.crush(b.ref, speed); continue; }
      if (speed < 4 || bl.age < 0.12) continue;
      const p = nearestOnBlock(bl, b.type === 'structure' ? V((b.ref as Structure).spec.x, 0, (b.ref as Structure).spec.z) : null);
      this.g.bus.emit('blockHit', { p, speed, size: bl.w });
      if (b.type === 'structure') {
        const s = b.ref as Structure;
        if (s === bl.s && s.top > 0) { // pancake: the section eats the floor below it
          bl.hp -= 0.3;
          const f = s.top - 1;
          for (const row of s.walls[f]) for (const q of row) this.g.destruct.shatterPanel(q, q.n.clone().multiplyScalar(5), 0.25);
          this.dropFloors(s, f);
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

  update(dt: number) {
    for (let i = this.failing.length - 1; i >= 0; i--) {
      const s = this.failing[i];
      s.failing -= dt;
      if (Math.random() < dt * 14) { const k = SIDES[Math.floor(Math.random() * 4)], side = SIDES.indexOf(k); this.g.fx.dust(V(s.spec.x, s.spec.y + (s.failFloor + Math.random()) * s.spec.fh, s.spec.z).addScaledVector(k.n, s.reach(side)).addScaledVector(k.u, (Math.random() - 0.5) * s.w), 1, 1.4, k.n, s.spec.material); }
      if (s.failing <= 0) { this.failing.splice(i, 1); s.failing = 0; if (s.top > s.failFloor) this.collapse(s, s.failFloor); }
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
