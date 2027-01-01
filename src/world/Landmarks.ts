import { Quaternion, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V, clamp, type Mat } from '../core/util';
import { GROUPS, RAPIER, type Body, type Collider, type Contact } from '../physics/PhysicsSystem';
import type { QuadMesh, RGB } from '../render/GeoWriter';
import type { Range } from '../render/ShardMesh';
import { L } from '../render/TextureLab';

/** A visible box or boulder inside a piece, in the piece's own space. */
export interface Part { c: Vector3; h: Vector3; q?: Quaternion; layer: number; tint: RGB; uv?: number; rock?: boolean; topLayer?: number }
export interface Piece {
  id: number; c: Vector3; h: Vector3; q: Quaternion; parts: Part[]; hp: number; max: number; mat: Mat; mass: number; name: string;
  /** This piece falls soon after any of these has gone. */
  needs: number[]; mesh: number; quads: [number, number]; col: Collider | null; gone: boolean; ghost?: boolean;
}
interface Fall { p: Piece; body: Body; slot: number; range: Range; age: number; hit: boolean; byPlayer: boolean; water: boolean }

export interface Lifted { p: Piece; body: Body; slot: number; range: Range }

const FACE: [Vector3, Vector3, Vector3][] = [[V(0, 0, 1), V(1, 0, 0), V(0, 1, 0)], [V(1, 0, 0), V(0, 0, -1), V(0, 1, 0)], [V(0, 0, -1), V(-1, 0, 0), V(0, 1, 0)], [V(-1, 0, 0), V(0, 0, 1), V(0, 1, 0)], [V(0, 1, 0), V(1, 0, 0), V(0, 0, -1)], [V(0, -1, 0), V(1, 0, 0), V(0, 0, 1)]];
const ROCK = 3;
export const partQuads = (p: Part) => (p.rock ? 6 * ROCK * ROCK : 6);
type Emit = (P: Vector3[], N: Vector3[], uv: number[], layer: number, c: RGB) => void;

/** Walks the quads of one part. org and q place it; seed positions keep boulder shapes stable wherever they move. */
function emitPart(pt: Part, org: Vector3, q: Quaternion, seed: Vector3, out: Emit) {
  const rot = pt.q ? q.clone().multiply(pt.q) : q, base = pt.c.clone().applyQuaternion(q).add(org), k = pt.uv ?? 0.2;
  if (!pt.rock) {
    for (const [n, u, v] of FACE) {
      const H = (a: Vector3) => Math.abs(a.x) * pt.h.x + Math.abs(a.y) * pt.h.y + Math.abs(a.z) * pt.h.z, hu = H(u), hv = H(v), hn = H(n), N = n.clone().applyQuaternion(rot);
      const at = (a: number, b: number) => n.clone().multiplyScalar(hn).addScaledVector(u, a * hu).addScaledVector(v, b * hv).applyQuaternion(rot).add(base);
      const road = pt.topLayer !== undefined && n.y > 0.5, sh = n.y < -0.5 ? 0.6 : 1, c: RGB = road ? [1.05, 1.05, 1.05] : [pt.tint[0] * sh, pt.tint[1] * sh, pt.tint[2] * sh];
      out([at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)], [N, N, N, N], road ? [0, 0, 1, 0, 1, (hv * 2) / 8, 0, (hv * 2) / 8] : [0, 0, hu * 2 * k, 0, hu * 2 * k, hv * 2 * k, 0, hv * 2 * k], road ? pt.topLayer! : pt.layer, c);
    }
    return;
  }
  const sx = seed.x + pt.c.x, sy = seed.y + pt.c.y, sz = seed.z + pt.c.z;
  for (const [n, u, v] of FACE) {
    const vert = (a: number, b: number) => {
      const d = n.clone().addScaledVector(u, a).addScaledVector(v, b), s = d.clone().normalize().multiplyScalar(1.24); d.lerp(s, 0.52);
      const w = 1 + 0.13 * Math.sin(d.x * 4.1 + sx) * Math.cos(d.y * 5.3 + sy) + 0.1 * Math.sin(d.z * 6.7 + sz + d.y * 3); d.multiplyScalar(w);
      const p = V(d.x * pt.h.x, d.y * pt.h.y, d.z * pt.h.z), m = V(d.x / pt.h.x, d.y / pt.h.y, d.z / pt.h.z).normalize().lerp(n, 0.25).normalize();
      return { p: p.clone().applyQuaternion(rot).add(base), n: m.applyQuaternion(rot), uv: [(Math.abs(n.x) > 0.5 ? p.z : p.x) / 12, (Math.abs(n.y) > 0.5 ? p.z : p.y) / 9 + sy * 0.03] };
    };
    for (let j = 0; j < ROCK; j++) for (let i = 0; i < ROCK; i++) {
      const g = (a: number) => (a / ROCK) * 2 - 1, q4 = [vert(g(i), g(j)), vert(g(i + 1), g(j)), vert(g(i + 1), g(j + 1)), vert(g(i), g(j + 1))];
      out(q4.map((x) => x.p), q4.map((x) => x.n), q4.flatMap((x) => x.uv), pt.layer, pt.tint);
    }
  }
}

/** Bridges, rock arches and stone pillars: huge pieces that hold each other up, drop whole, and shatter where they land. */
export class LandmarkSystem {
  readonly falls: Fall[] = []; private queue: { p: Piece; t: number; byPlayer: boolean }[] = []; broken = 0;
  constructor(private g: Game) {}
  get list() { return this.g.city.landmarks; }
  static draw(p: Piece, m: QuadMesh) { const s = m.quads; for (const pt of p.parts) emitPart(pt, p.c, p.q, p.c, (P, N, uv, l, c) => m.free(P, N, uv, l, c)); p.quads = [s, m.quads - s]; }
  init() {
    for (const p of this.list) if (!p.ghost) p.col = this.g.phys.staticBox(p.c.x, p.c.y, p.c.z, p.h.x, p.h.y, p.h.z, { type: 'landmark', ref: p }, p.q);
  }
  private iq = new Quaternion(); private tv = V();
  private dist(p: Piece, at: Vector3) { this.iq.copy(p.q).invert(); const d = this.tv.copy(at).sub(p.c).applyQuaternion(this.iq); return Math.hypot(Math.max(0, Math.abs(d.x) - p.h.x), Math.max(0, Math.abs(d.y) - p.h.y), Math.max(0, Math.abs(d.z) - p.h.z)); }

  strike(at: Vector3, dir: Vector3, E: number, byPlayer: boolean, R = 0.8): number {
    let n = 0;
    for (const p of this.list) {
      if (p.gone || Math.abs(p.c.x - at.x) > 40 || Math.abs(p.c.z - at.z) > 40 || this.dist(p, at) > R) continue;
      n++; const before = p.hp; p.hp -= E;
      const k = clamp(Math.cbrt(E / 60000), 0.2, 2.4); this.g.fx.chips(at, dir.clone().multiplyScalar(-4).add(V(0, 2, 0)), 5 + k * 5, 0.1 + k * 0.1, p.mat); this.g.fx.dust(at, 1 + k * 2, 0.7 + k, dir.clone().negate(), p.mat, p.name === 'rock' ? 0xb8734c : undefined);
      // Every quarter of its strength lost sheds real chunks
      if (p.hp > 0 && Math.floor((before / p.max) * 4) !== Math.floor((p.hp / p.max) * 4)) this.spall(p, at, dir);
      if (p.hp <= 0) this.release(p, byPlayer, dir);
    }
    return n;
  }
  private spall(p: Piece, at: Vector3, dir: Vector3) {
    const pt = p.parts[0], u = Math.abs(dir.y) > 0.8 ? V(1, 0, 0) : V(-dir.z, 0, dir.x).normalize(), v = dir.clone().cross(u).normalize().negate();
    this.g.destruct.loosePlate(at.clone().addScaledVector(u, -1.4).addScaledVector(v, -1.4), u, v, u.clone().cross(v), 2.8, 2.8, 0.7, pt.layer, pt.layer, p.mat, pt.tint, 6, dir.clone().multiplyScalar(-3), 0.4, 0.4);
  }
  release(p: Piece, byPlayer: boolean, dir = V(), silent = false) {
    if (p.gone) return; p.gone = true; this.broken++; this.g.coop?.piece(this.list.indexOf(p), dir);
    const { g } = this, sm = g.shards; for (let i = 0; i < p.quads[1]; i++) g.chunks[p.mesh].hide(p.quads[0] + i);
    if (p.col) { g.phys.removeCollider(p.col); p.col = null; }
    if (!silent) { g.bus.emit('failing', { p: p.c.clone(), size: Math.max(p.h.x, p.h.y, p.h.z) * 2 }); g.fx.dust(p.c, 7, Math.max(p.h.x, p.h.z) * 0.7, V(0, 0.2, 0), p.mat, p.name === 'rock' ? 0xb8734c : undefined); }
    if (byPlayer) g.destruct.tonnes += p.mass; g.bus.emit('destroyed', { tonnes: p.mass, byPlayer });
    for (const q of g.props.near(p.c, Math.max(p.h.x, p.h.z) + 4)) if (!q.held && q.type.mass > 0 && Math.abs(q.pos.y - p.c.y) < p.h.y + 6 && this.dist(p, q.pos) < 5) g.props.loosen(q);
    const count = p.parts.reduce((a, b) => a + partQuads(b), 0) * 6, slot = sm.takeSlot(); g.destruct.makeRoom(count); const range = slot >= 0 ? sm.begin(count) : null;
    if (range) {
      const O = V(); for (const pt of p.parts) emitPart(pt, O, ID, p.c, (P, N, uv, l, c) => { for (const i of [0, 1, 2, 0, 2, 3]) sm.vert(P[i].x, P[i].y, P[i].z, N[i].x, N[i].y, N[i].z, uv[i * 2], uv[i * 2 + 1], l, c, 0, slot); });
      const k = () => (Math.random() - 0.5) * 0.35, body = g.phys.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(p.c.x, p.c.y, p.c.z).setRotation(p.q).setLinvel(dir.x * 3, -0.5, dir.z * 3).setAngvel({ x: k() + dir.z * 0.2, y: k() * 0.4, z: k() - dir.x * 0.2 }));
      const col = g.phys.world.createCollider(RAPIER.ColliderDesc.cuboid(p.h.x * 0.94, p.h.y * 0.9, p.h.z * 0.94).setDensity(200).setFriction(0.7).setCollisionGroups(GROUPS.block), body); const f: Fall = { p, body, slot, range, age: 0, hit: false, byPlayer, water: false };
      g.phys.own(col, { type: 'chunk', ref: f }); g.phys.track(body); sm.setBody(slot, p.c, p.q); this.falls.push(f);
    } else if (slot >= 0) sm.freeSlot(slot);
    for (const o of this.list) if (!o.gone && o.needs.includes(p.id) && !this.queue.some((q) => q.p === o)) this.queue.push({ p: o, t: 0.18 + Math.random() * 0.35, byPlayer });
  }
  /** Takes a piece out of its place whole, so that it can be moved about by hand. Nobody can break it meanwhile. */
  lift(p: Piece): Lifted | null {
    if (p.gone) return null; const { g } = this, sm = g.shards, count = p.parts.reduce((a, b) => a + partQuads(b), 0) * 6, slot = sm.takeSlot(); if (slot < 0) return null; g.destruct.makeRoom(count); const range = sm.begin(count); if (!range) { sm.freeSlot(slot); return null; }
    p.gone = true; g.chunks[p.mesh].toggle(p.quads[0], p.quads[1], false); if (p.col) { g.phys.removeCollider(p.col); p.col = null; }
    const O = V(); for (const pt of p.parts) emitPart(pt, O, ID, p.c, (P, N, uv, l, c) => { for (const i of [0, 1, 2, 0, 2, 3]) sm.vert(P[i].x, P[i].y, P[i].z, N[i].x, N[i].y, N[i].z, uv[i * 2], uv[i * 2 + 1], l, c, 0, slot); });
    const body = g.phys.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(p.c.x, p.c.y, p.c.z).setRotation(p.q)); g.phys.own(g.phys.world.createCollider(RAPIER.ColliderDesc.cuboid(p.h.x, p.h.y, p.h.z).setCollisionGroups(GROUPS.static).setFriction(0.9), body), { type: 'landmark', ref: p });
    sm.setBody(slot, p.c, p.q); return { p, body, slot, range };
  }
  carry(l: Lifted, at: Vector3, q: Quaternion) { l.body.setNextKinematicTranslation(at); l.body.setNextKinematicRotation(q); this.g.shards.setBody(l.slot, at, q); }
  private unlift(l: Lifted) { this.g.shards.free(l.range); this.g.shards.freeSlot(l.slot); this.g.phys.removeBody(l.body); this.restore(l.p); }
  /** Back where it came from, as good as new. */
  seat(l: Lifted) { this.unlift(l); }
  /** Lets go of it where it is, and it falls. */
  drop(l: Lifted, at: Vector3, q: Quaternion) { const { p } = l, c = p.c.clone(), r = p.q.clone(); this.unlift(l); p.c.copy(at); p.q.copy(q); this.release(p, false); p.c.copy(c); p.q.copy(r); }
  /** Rebuilds a piece that has been broken. */
  restore(p: Piece) { p.gone = false; p.hp = p.max; this.g.chunks[p.mesh].toggle(p.quads[0], p.quads[1], true); if (!p.col) p.col = this.g.phys.staticBox(p.c.x, p.c.y, p.c.z, p.h.x, p.h.y, p.h.z, { type: 'landmark', ref: p }, p.q); this.queue = this.queue.filter((q) => q.p !== p); }
  contact(c: Contact) {
    for (const [a, b] of [[c.a, c.b], [c.b, c.a]] as const) {
      if (a.type !== 'chunk') continue; const f = a.ref as Fall, v = this.g.phys.preVel.get(f.body.handle), sp = v?.length() ?? 0;
      if (b.type === 'prop') { this.g.props.crush(b.ref, sp); continue; } if (b.type === 'npc') { this.g.combat.struck(b.ref, V(0, -0.3, 1), 14, (b.ref as any).pos, f.byPlayer); continue; }
      if (f.age < 0.25 || b.type === 'player') continue;
      if (b.type === 'structure' && v) this.g.destruct.strike(V().copy(f.body.translation() as any).addScaledVector(v.clone().normalize(), f.p.h.y), v.clone().normalize(), 4e6, f.byPlayer);
      if (sp > 5 || b.type === 'ground') f.hit = true;
    }
  }
  private shatter(f: Fall, water: boolean) {
    const { g } = this, p = f.p, t = V().copy(f.body.translation() as any), r = f.body.rotation(), q = new Quaternion(r.x, r.y, r.z, r.w), v = g.phys.preVel.get(f.body.handle)?.clone() ?? V();
    g.shards.free(f.range); g.shards.freeSlot(f.slot); g.phys.removeBody(f.body);
    if (water) { g.fx.splash(t.clone().setY(-4.4), Math.max(p.h.x, p.h.z)); g.bus.emit('splash', { p: t.clone(), size: Math.max(p.h.x, p.h.z) }); return; }
    // The biggest part breaks along all of its faces
    const vel = v.multiplyScalar(0.22); vel.y = Math.abs(vel.y) * 0.25;
    for (const pt of [...p.parts].sort((a, b) => b.h.x * b.h.y * b.h.z - a.h.x * a.h.y * a.h.z).slice(0, 2)) {
      const rot = pt.q ? q.clone().multiply(pt.q) : q, base = pt.c.clone().applyQuaternion(q).add(t);
      for (const [n, u, w] of FACE) {
        const H = (a: Vector3) => Math.abs(a.x) * pt.h.x + Math.abs(a.y) * pt.h.y + Math.abs(a.z) * pt.h.z, hu = H(u), hw = H(w); if (hu * hw < 1.6) continue;
        const N = n.clone().applyQuaternion(rot), U = u.clone().applyQuaternion(rot), W = w.clone().applyQuaternion(rot), lay = pt.topLayer !== undefined && n.y > 0.5 ? pt.topLayer : pt.layer;
        g.destruct.loosePlate(base.clone().addScaledVector(N, H(n)).addScaledVector(U, -hu).addScaledVector(W, -hw), U, W, N, hu * 2, hw * 2, clamp(H(n) * 0.7, 0.3, 1.8), lay, pt.rock ? pt.layer : p.mat === 'metal' ? L.STEEL : L.RUBBLE, p.mat, pt.tint, g.perf.tier ? 7 : 4, vel.clone().addScaledVector(N, 2.5), hu * 0.3, hw * 0.3);
      }
    }
    const y = g.ground.heightAt(t.x, t.z), g0 = V(t.x, y, t.z), R = Math.max(p.h.x, p.h.z);
    if (t.y - y < 14) { g.ground.mound(g0, R * 0.8, clamp(R * 0.18, 0.5, 2.6), p.mat, p.parts[0].tint, p.name === 'rock' ? L.REDROCK : undefined); g.ground.crater(g0, clamp(R * 0.6, 2, 7), 0.7); }
    for (let i = 0; i < 10; i++) { const a = (i / 10) * 6.283; g.fx.dust(g0.clone().add(V(Math.cos(a) * R * 0.6, 1, Math.sin(a) * R * 0.6)), 2, 5, V(Math.cos(a), 0.2, Math.sin(a)), p.mat, p.name === 'rock' ? 0xb8734c : undefined); }
    g.bus.emit('blockHit', { p: g0, speed: 20, size: R * 2 }); g.shock(g0, R * 2, 5, 'land', false);
  }
  update(dt: number) {
    for (let i = this.queue.length - 1; i >= 0; i--) { const q = this.queue[i]; q.t -= dt; if (q.t <= 0 && this.falls.length < (this.g.perf.tier ? 26 : 14)) { this.queue.splice(i, 1); this.release(q.p, q.byPlayer, V(), this.falls.length > 6); } }
    for (let i = this.falls.length - 1; i >= 0; i--) {
      const f = this.falls[i], t = f.body.translation(); f.age += dt; const sea = t.y < -5 && this.g.terrain.base(t.x, t.z) < -5;
      if (f.hit || sea || f.age > 12 || t.y < -20 || (f.age > 1.5 && f.body.isSleeping())) { this.falls.splice(i, 1); this.shatter(f, sea); continue; }
      this.g.shards.setBody(f.slot, t, f.body.rotation() as any);
    }
  }
}
const ID = new Quaternion();
