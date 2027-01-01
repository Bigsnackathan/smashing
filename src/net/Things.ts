import { IcosahedronGeometry, Mesh, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V, damp } from '../core/util';
import type { Prop } from '../city/PropSystem';

/** Machines with a mind of their own. Only the side that steers one decides what happens to it. */
const RIGID = /^(battletank|turret|helicopter|rotor|drone|mech|giant|tram)/;
/** What a moving thing says about itself: where it is, and who has the better claim to it. */
const HELD = 1, THROWN = 2, TAKEN = 4, DRIVEN = 8, BURNING = 16, SIZE = 40, RANGE = 150, ROCKS = 0xf0000000;
interface Track { p: Prop; pos: Vector3; q: Quaternion; v: Vector3; age: number; }
interface Rest { s: number[]; lost: number; gone?: boolean }
const r2 = (v: number) => Math.round(v * 100) / 100;
/** The same static thing gets the same number on both sides, whenever its street is loaded. */
export function nameTag(name: string, x: number, y: number, z: number): number { let h = 2166136261; const s = `${name},${Math.round(x * 20)},${Math.round(y * 20)},${Math.round(z * 20)}`; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return ((h >>> 0) & 0x3fffffff) || 1; }

/** Cars, benches, tyres, tanks: whoever touches a thing last moves it, and the other side watches. */
export class Things {
  private tags = new Map<number, Prop>(); private tracks = new Map<number, Track>(); private rest = new Map<number, Rest>(); private told = new Set<Prop>(); private moving = new Set<Prop>(); private taken = new Map<Prop, number>(); private asked = new Map<number, number>(); private count = Math.floor(Math.random() * 0x3000000); private t = 0; private scan = 0; private stones: { mesh: Mesh; to: Vector3; age: number }[] = [];
  constructor(private g: Game, private say: (m: object) => void, private pour: (b: ArrayBuffer) => boolean) {}
  private get co() { return this.g.coop; }

  /** A thing that stands in the world from the start has come into view. */
  planted(p: Prop, tag: number) { p.net = tag; this.tags.set(tag, p); const r = this.rest.get(tag); if (r) this.settle(p, r); }
  rigid(p: Prop) { return p.ghost && RIGID.test(p.name); }
  /** Something here has laid hands on a thing the other side was moving. */
  claim(p: Prop) { if (!p.ghost) return; this.taken.set(p, 1.2); this.free(p); }
  /** A blow for a machine that is steered on the other side. */
  forward(p: Prop, at: Vector3, dir: Vector3, energy: number) { if (!this.rigid(p)) return false; this.say({ t: 'phit', id: p.net, at: at.toArray().map(r2), d: dir.toArray().map(r2), e: Math.round(energy) }); this.g.bus.emit('vehicleHit', { p: at.clone(), energy }); this.g.fx.chips(at, dir.clone().multiplyScalar(-4), 6, 0.1, p.type.mat); return true; }
  removed(p: Prop, quiet: boolean) { if (!p.net) return; this.tracks.delete(p.net); if (this.tags.get(p.net) === p) this.tags.delete(p.net); this.told.delete(p); this.moving.delete(p); this.taken.delete(p); if (quiet || this.co.deaf) return; if (p.net < 0x40000000) this.keep(p.net, { s: [], lost: 0, gone: true }); this.say({ t: 'p-', id: p.net }); }
  bent(p: Prop, d: { p: Vector3; dir: Vector3; r: number; depth: number }) { if (!p.net || p.ghost || this.co.deaf) return; this.say({ t: 'dent', id: p.net, p: d.p.toArray().map(r2), d: d.dir.toArray().map(r2), r: r2(d.r), k: r2(d.depth) }); }
  burst(p: Prop) { if (p.net && !this.co.deaf) this.say({ t: 'char', id: p.net }); }
  sized(p: Prop) { if (p.net && !this.co.deaf) this.say({ t: 'ps', id: p.net, k: p.size }); }
  private keep(id: number, r: Rest) { this.rest.delete(id); this.rest.set(id, r); if (this.rest.size > 3000) this.rest.delete(this.rest.keys().next().value!); }

  /** Gives a thing back to the physics of this side. */
  private free(p: Prop) { if (!p.ghost) return; this.tracks.delete(p.net); p.ghost = 0; if (p.driven) { p.driven = false; if (p.body) this.g.props.limp(p); } }
  private haunt(p: Prop, driven: boolean) { const was = p.ghost; p.ghost = driven ? 2 : 1; if (was) return; if (p.held) this.g.interact.forget(p); p.held = false; p.anchored = false; this.g.traffic.release(p); p.driven = true; if (p.body) this.g.props.limp(p); this.moving.delete(p); }

  private tell(p: Prop) {
    if (!p.net) { p.net = (this.co.link.host ? 0x40000000 : 0x80000000) + ++this.count; this.tags.set(p.net, p); } this.told.add(p);
    this.say({ t: 'p+', id: p.net, n: p.name, c: p.color.getHex(), k: p.size ?? 1, s: this.pose(p), h: r2(Math.min(p.hp, 1e6)), l: p.lost, a: p.anchored || undefined });
  }
  private pose(p: Prop) { return [r2(p.pos.x), r2(p.pos.y), r2(p.pos.z), ...p.quat.toArray().map((v) => Math.round(v * 1000) / 1000)]; }
  /** Brings a thing to where the other side left it. */
  private settle(p: Prop, r: Rest) {
    const { props } = this.g; if (r.gone) { this.co.quietly(() => props.remove(p)); return; } const wake = p.ghost || p.anchored; this.free(p); p.anchored = false; p.driven = false; this.g.traffic.release(p); p.lost |= r.lost; const s = r.s; p.pos.set(s[0], s[1], s[2]); p.quat.set(s[3], s[4], s[5], s[6]).normalize(); if (p.body && wake) props.limp(p);
    if (p.body) { p.body.setTranslation(p.pos, false); p.body.setRotation(p.quat, false); p.body.setLinvel({ x: 0, y: 0, z: 0 }, false); p.body.setAngvel({ x: 0, y: 0, z: 0 }, false); p.body.sleep(); } props.relocate(p);
  }
  /** Everything that is no longer where it was built, for somebody who has just arrived. */
  all() {
    this.told.clear(); const s: unknown[] = []; for (const p of this.g.props.all()) if (!p.ghost && p.net && p.net < 0x40000000 && !p.driven && (!p.anchored && p.stirred)) this.keep(p.net, { s: this.pose(p), lost: p.lost }); for (const [id, r] of this.rest) s.push([id, r.lost, r.gone ? 0 : r.s]); for (let i = 0; i < s.length; i += 200) this.say({ t: 'pr', l: s.slice(i, i + 200) });
  }

  hear(m: any) {
    const { props } = this.g, p = this.tags.get(m.id);
    if (m.t === 'p+') { if (p) return; const s = m.s, q = this.co.quietly(() => props.spawn(m.n, s[0], s[1], s[2])); q.pos.y = s[1]; q.quat.set(s[3], s[4], s[5], s[6]).normalize(); q.color.setHex(m.c); q.hp = m.h; q.lost = m.l; q.anchored = !!m.a; q.net = m.id; q.stirred = true; q.explosive &&= m.h < 1e5; this.tags.set(m.id, q); this.told.add(q); this.asked.delete(m.id); if (m.k !== 1) this.co.quietly(() => props.resize(q, m.k)); props.relocate(q); props.scrap(q); }
    else if (m.t === 'p?') { if (p && !p.ghost && !p.gone) this.tell(p); }
    else if (m.t === 'p-') { if (m.id < 0x40000000) this.keep(m.id, { s: [], lost: 0, gone: true }); if (!p) return; const near = p.pos.distanceTo(this.g.player.pos) < 90; if (near && !RIGID.test(p.name)) this.g.fx.chips(p.pos, V(0, 2, 0), 8, 0.1, p.type.mat, p.type.half[0]); this.co.quietly(() => props.remove(p)); }
    else if (m.t === 'pr') for (const [id, lost, s] of m.l) { const r: Rest = { s: s || [], lost, gone: !s }; if (id < 0x40000000) this.keep(id, r); const q = this.tags.get(id); if (q && !(this.taken.get(q)! > 0) && !q.held && !(this.moving.has(q) && this.co.link.host)) this.settle(q, r); }
    else if (m.t === 'dent' && p) this.co.quietly(() => props.beatIn(p, { p: V(...(m.p as [number, number, number])), dir: V(...(m.d as [number, number, number])), r: m.r, depth: m.k }));
    else if (m.t === 'char' && p) { p.burning = 0; p.explosive = false; p.hp = 1e9; p.color.setRGB(0.07, 0.065, 0.06); props.repaint(p); this.g.powers.fire.light(p.pos, V(0, 1, 0), Math.min(2, 0.7 + p.type.half[2] * 0.3), null, p); }
    else if (m.t === 'ps' && p) this.co.quietly(() => { const was = p.ghost; this.free(p); props.resize(p, m.k); if (was) this.haunt(p, was === 2); });
    else if (m.t === 'phit' && p && !p.ghost) props.hit(p, V(...(m.at as [number, number, number])), V(...(m.d as [number, number, number])), m.e, true);
  }
  /** Where everything the other side moves is right now. */
  stream(d: DataView) {
    for (let o = 4; o + SIZE <= d.byteLength; o += SIZE) {
      const id = d.getUint32(o, true), pos = V(d.getFloat32(o + 4, true), d.getFloat32(o + 8, true), d.getFloat32(o + 12, true)), i = (k: number) => d.getInt16(o + 16 + k * 2, true), q = new Quaternion(i(0) / 32000, i(1) / 32000, i(2) / 32000, i(3) / 32000).normalize(), v = V(i(4) / 100, i(5) / 100, i(6) / 100), f = d.getUint16(o + 30, true), lost = d.getUint16(o + 32, true);
      if (id >= ROCKS) { this.stone(id - ROCKS, pos, q, v, d.getFloat32(o + 36, true)); continue; } const p = this.tags.get(id);
      if (!p) { if (id >= 0x40000000) { const t = this.g.time; if (!(t - (this.asked.get(id) ?? -9) < 1)) { this.asked.set(id, t); this.say({ t: 'p?', id }); } } continue; }
      if (!p.ghost) { const rank = (k: number) => (k & HELD ? 8 : 0) + (k & TAKEN ? 4 : 0) + (k & THROWN ? 2 : 0), a = this.taken.has(p) || this.moving.has(p) || p.held || (p.driven && !!p.type.vehicle) ? rank(this.flags(p)) + (this.co.link.host ? 1 : 0) : -1; if (a > rank(f) + (this.co.link.host ? 0 : 1)) continue; }
      this.haunt(p, (f & DRIVEN) !== 0); p.stirred = true; p.burning = f & BURNING ? Math.max(0.5, p.burning) : 0; if (lost & ~p.lost) { p.lost |= lost; this.co.quietly(() => this.g.props.beatIn(p, { p: V(0, 0.5, 0), dir: V(0, -1, 0), r: 0.2, depth: 0.01 })); }
      const t = this.tracks.get(id); if (t && t.p === p) { t.pos.copy(pos); t.q.copy(q); t.v.copy(v); t.age = 0; } else { this.tracks.set(id, { p, pos, q, v, age: 0 }); if (p.pos.distanceTo(pos) > 8) { p.pos.copy(pos); p.quat.copy(q); } }
    }
  }
  private flags(p: Prop) { return (p.held ? HELD : 0) | (p.thrownByPlayer && p.body && !p.body.isSleeping() ? THROWN : 0) | (this.taken.has(p) ? TAKEN : 0) | (p.driven ? DRIVEN : 0) | (p.burning > 0 ? BURNING : 0); }

  update(raw: number) {
    for (const [p, t] of this.taken) if (t > raw) this.taken.set(p, t - raw); else this.taken.delete(p);
    for (const [id, t] of this.tracks) { // follow what the other side moves
      const { p } = t; if (p.gone || !p.ghost) { this.tracks.delete(id); continue; } t.age += raw; if (t.age > 3.5) { const car = p.ghost === 2; this.free(p); if (car || RIGID.test(p.name)) this.co.quietly(() => this.g.props.remove(p)); continue; }
      const k = damp(15, raw), to = V().copy(t.pos).addScaledVector(t.v, Math.min(t.age, 0.3)); p.pos.addScaledVector(t.v, t.age < 0.3 ? raw : 0).lerp(to, k); p.quat.slerp(t.q, k); if (p.body) { p.body.setNextKinematicTranslation(p.pos); p.body.setNextKinematicRotation(p.quat); } this.g.props.relocate(p);
    }
    for (const s of this.stones) { s.age += raw; s.mesh.visible = s.age < 0.5; if (s.mesh.visible) s.mesh.position.lerp(s.to, damp(18, raw)); }
    if ((this.t -= raw) > 0) return; this.t = 1 / 15; const { props } = this.g, f = this.co.friend.pos, mine: [number, Prop][] = [], now = new Set<Prop>();
    for (const p of props.live) { if (p.ghost || p.anchored || p.gone || p.type.mass < 3) continue; if (!(p.driven || p.held || p.burning > 0 || this.taken.has(p) || (p.body && !p.body.isSleeping()))) continue; const d = p.pos.distanceTo(f); p.stirred = true; if (d < RANGE || p.held) mine.push([p.held ? -1 : d, p]); }
    for (const c of this.g.traffic.cars) if (!c.prop.body && !c.prop.ghost) { const d = c.prop.pos.distanceTo(f); if (d < RANGE) mine.push([d, c.prop]); } for (const u of this.g.military.units) for (const p of [u.body, u.top, ...(u.walker?.parts ?? [])]) if (p && !p.gone && !p.body && !p.ghost) { const d = p.pos.distanceTo(f); if (d < RANGE * 2) mine.push([d * 0.3, p]); }
    mine.sort((a, b) => a[0] - b[0]); mine.length = Math.min(mine.length, 90); const rocks: [Vector3, { x: number; y: number; z: number; w: number }, { x: number; y: number; z: number }, number][] = []; for (const d of this.g.destruct.debris) if (d.mass > 40 && d.held) rocks.push([V().copy(d.body.translation()), d.body.rotation(), d.body.linvel(), d.mass]); for (const d of this.stray) if (this.g.destruct.debris.includes(d) && !d.held && !d.body.isSleeping()) rocks.push([V().copy(d.body.translation()), d.body.rotation(), d.body.linvel(), d.mass]); this.stray = this.g.destruct.debris.filter((d) => d.mass > 40 && (d.held || (this.stray.includes(d) && !d.body.isSleeping()))).slice(0, 6);
    const n = mine.length + Math.min(6, rocks.length); if (n) {
      const b = new ArrayBuffer(4 + n * SIZE), d = new DataView(b); d.setUint8(0, 2); let o = 4; const put = (id: number, pos: Vector3, q: { x: number; y: number; z: number; w: number }, v: { x: number; y: number; z: number }, fl: number, lost: number, x: number) => { d.setUint32(o, id, true); d.setFloat32(o + 4, pos.x, true); d.setFloat32(o + 8, pos.y, true); d.setFloat32(o + 12, pos.z, true); [q.x, q.y, q.z, q.w].forEach((k, i) => d.setInt16(o + 16 + i * 2, k * 32000, true)); [v.x, v.y, v.z].forEach((k, i) => d.setInt16(o + 24 + i * 2, Math.max(-32000, Math.min(32000, k * 100)), true)); d.setUint16(o + 30, fl, true); d.setUint16(o + 32, lost, true); d.setFloat32(o + 36, x, true); o += SIZE; };
      for (const [, p] of mine) { if (!this.told.has(p) && (!p.net || p.net >= 0x40000000 || p.size)) this.tell(p); now.add(p); const c = p.driven ? this.g.traffic.speedOf(p) : null, v = c ?? (p.body && !p.driven ? p.body.linvel() : ZERO); put(p.net, p.pos, p.quat, v, this.flags(p), p.lost, 0); } rocks.slice(0, 6).forEach((r, i) => put(ROCKS + i, r[0], r[1], r[2], 0, 0, r[3])); this.pour(b);
    }
    const still: unknown[] = []; for (const p of this.moving) if (!now.has(p) && !p.gone && !p.ghost && p.net && !p.driven) { const r = { s: this.pose(p), lost: p.lost }; if (p.net < 0x40000000) this.keep(p.net, r); still.push([p.net, r.lost, r.s]); } if (still.length) this.say({ t: 'pr', l: still }); this.moving = now;
    // New things that simply lie about near the friend: tyres, doors, somebody's sofa
    if (++this.scan % 8 === 0) { const l: [number, Prop][] = []; for (const p of props.near(f, 90)) if (!p.net && !p.ghost && p.type.mass >= 3) l.push([p.pos.distanceToSquared(f) - (p.type.vehicle ? 900 : 0), p]); l.sort((a, b) => a[0] - b[0]); for (const [, p] of l.slice(0, this.told.size > 900 ? 2 : 16)) this.tell(p); }
  }
  private stray: Game['destruct']['debris'][number][] = [];
  /** A lump of wall in the friend's hands, or just out of them. */
  private stone(i: number, pos: Vector3, q: Quaternion, v: Vector3, mass: number) { let s = this.stones[i]; if (!s) { const mesh = new Mesh(new IcosahedronGeometry(1, 1), new MeshStandardMaterial({ color: 0x8f8a82, roughness: 0.95, flatShading: true })); mesh.castShadow = true; this.g.render.scene.add(mesh); s = this.stones[i] = { mesh, to: V(), age: 9 }; } if (s.age > 0.4) s.mesh.position.copy(pos); s.to.copy(pos).addScaledVector(v, 0.06); s.mesh.quaternion.copy(q); const k = Math.cbrt(mass / 2400) * 0.62; s.mesh.scale.set(k * 1.5, k * 1.2, k * 0.7); s.age = 0; }
  /** The friend has gone: what they moved stays where it is, and what they drove leaves with them. */
  clear() { for (const t of [...this.tracks.values()]) { const { p } = t, car = p.ghost === 2 || RIGID.test(p.name); this.free(p); if (car && !p.gone) this.co.quietly(() => this.g.props.remove(p)); } this.tracks.clear(); this.told.clear(); this.moving.clear(); this.taken.clear(); for (const s of this.stones) s.mesh.visible = false; }
  get ghosts() { return this.tracks.size; }
}
const ZERO = { x: 0, y: 0, z: 0 };
