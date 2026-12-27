import { Color, DynamicDrawUsage, Group, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, Vector3, Sphere } from 'three';
import type { Game } from '../core/Game';
import { UP, V, clamp } from '../core/util';
import { G, GROUPS, RAPIER, type Body, type Contact } from '../physics/PhysicsSystem';
import { L } from '../render/TextureLab';
import { PAINTS, dent, makePropTypes, propMaterial, type PropType, type WheelSpot } from './PropModels';

export interface Prop {
  id: number; name: string; type: PropType; pos: Vector3; quat: Quaternion; color: Color;
  body: Body | null; anchored: boolean; hp: number; slot: number; lod: string; cell: string;
  unique: InstancedMesh | null; gone: boolean; held: boolean; burning: number;
  thrownAt: Vector3 | null; thrownByPlayer: boolean; explosive: boolean;
  /** Set while the traffic system drives it. */
  driven: boolean; lastHit: number;
  /** Energy an armoured hull still shrugs off while it is being driven. */
  armor: number;
  /** How far a vehicle has come apart: wheels off (bits 0-3), windows out (4), door (5), bonnet (6). */
  lost: number; alarm: number;
}
const CELL = 40, WHITE = new Color(1, 1, 1);

/** Street furniture below about chest height, whose sun shadow is only a few texels wide on a headset. */
export const low = (t: PropType) => !t.vehicle && t.half[1] < 0.73;

/** Every movable object in the city. Only the ones near the player own a physics body. */
export class PropSystem {
  readonly types: Record<string, PropType>;
  private count = 0;
  private cells = new Map<string, Set<Prop>>();
  private meshes: Record<string, { mesh: InstancedMesh; list: Prop[] }> = {};
  readonly live = new Set<Prop>();
  private mat: MeshStandardMaterial = propMaterial();
  readonly group = new Group();
  private timer = 0; private uniques: Prop[] = []; private time = 0;
  wrecked = 0;

  constructor(private g: Game) { this.types = makePropTypes(); this.g.render.scene.add(this.group); }

  init() {
    this.g.bus.on('shock', (e) => { if (e.power < 2) return; let n = 2; for (const p of this.near(e.p, 14 + e.r)) if (n > 0 && p.type.far && p.type.vehicle && !p.driven && !p.alarm && p.body && p.hp > 0.6 && p.hp < 2 && Math.random() < 0.4) { p.alarm = 7; n--; } });
    for (const s of this.g.city.props) this.spawn(s.type, s.x, s.y, s.z, s.ry, s.tint);
    this.refresh();
  }
  /** Where the drawn set was last worked out from; the distant woods begin where it ends. */
  get center() { return this.lastRefresh; }
  spawn(name: string, x: number, y: number, z: number, ry = 0, tint?: number): Prop {
    const type = this.types[name];
    const color = name === 'barrel' ? new Color(tint === 1 ? 0xb8241a : 0x3a6ea5) : name === 'police' || name === 'ambulance' ? new Color(0xeceef0) : name === 'firetruck' ? new Color(0xb51d16) : name === 'boulder' ? new Color(tint === 1 ? 0x77756c : 0xb0683f) : name === 'jeep' ? new Color(0x8c7a55) : tint === undefined ? WHITE.clone() : PAINTS[tint % PAINTS.length].clone();
    const p: Prop = { id: this.count++, name, type, pos: V(x, y + type.cy, z), quat: new Quaternion().setFromAxisAngle(UP, ry), color, body: null, anchored: type.anchor > 0, hp: type.vehicle ? 1 : type.hp, slot: -1, lod: name, cell: '', unique: null, gone: false, held: false, burning: 0, thrownAt: null, thrownByPlayer: false, explosive: (name === 'barrel' && tint === 1) || name === 'tank', driven: false, lastHit: -9, armor: 0, lost: 0, alarm: 0 };
    this.place(p); this.timer = 0;
    return p;
  }
  private place(p: Prop) {
    const k = `${Math.floor(p.pos.x / CELL)},${Math.floor(p.pos.z / CELL)}`;
    if (k === p.cell) return;
    this.cells.get(p.cell)?.delete(p); p.cell = k;
    let s = this.cells.get(k); if (!s) this.cells.set(k, (s = new Set())); s.add(p);
  }
  relocate(p: Prop) { this.place(p); this.sync(p); }
  *near(p: { x: number; z: number }, r: number): Generator<Prop> {
    for (let a = Math.floor((p.x - r) / CELL); a <= Math.floor((p.x + r) / CELL); a++) for (let b = Math.floor((p.z - r) / CELL); b <= Math.floor((p.z + r) / CELL); b++) {
      const s = this.cells.get(`${a},${b}`); if (s) for (const q of [...s]) if (!q.gone && (q.pos.x - p.x) ** 2 + (q.pos.z - p.z) ** 2 < r * r) yield q;
    }
  }

  // ------------------------------------------------------------------ physics bodies
  wake(p: Prop): Body {
    if (p.body) return p.body;
    const { phys } = this.g, t = p.type;
    const d = p.anchored ? RAPIER.RigidBodyDesc.fixed() : p.driven ? RAPIER.RigidBodyDesc.kinematicPositionBased() : RAPIER.RigidBodyDesc.dynamic().setLinearDamping(0.08).setAngularDamping(0.5).setCcdEnabled(t.mass < 9000);
    const b = phys.world.createRigidBody(d.setTranslation(p.pos.x, p.pos.y, p.pos.z).setRotation(p.quat));
    const [x, y, z] = t.half;
    // half and cy describe the bodywork of a car: its box has to reach down to where the tyres stand, or the wheels sink into the road
    const c = t.round ? RAPIER.ColliderDesc.cylinder(y, x) : t.vehicle ? RAPIER.ColliderDesc.roundCuboid(x - 0.12, (y + t.cy) / 2 - 0.12, z - 0.12, 0.12).setTranslation(0, (y - t.cy) / 2, 0) : RAPIER.ColliderDesc.cuboid(x, y, z);
    phys.own(phys.world.createCollider(c.setMass(t.mass).setFriction(t.vehicle ? 0.55 : 0.75).setRestitution(0.12).setCollisionGroups(GROUPS.prop), b), { type: 'prop', ref: p });
    if (!p.anchored) { phys.track(b); if (!p.driven && this.rests(p)) b.sleep(); }
    p.body = b; this.live.add(p);
    return b;
  }
  /** Is there something under it? The floor may have gone while nobody was near, and then it must not hang there asleep. */
  private rests(p: Prop) {
    const [x, h, z] = p.type.half, y = p.type.vehicle ? p.type.cy : h, q = p.quat, low = Math.abs(2 * (q.x * q.y + q.w * q.z)) * x + Math.abs(1 - 2 * (q.x * q.x + q.z * q.z)) * y + Math.abs(2 * (q.y * q.z - q.w * q.x)) * z, foot = p.pos.y - low;
    return foot < this.g.ground.heightAt(p.pos.x, p.pos.z) + 0.15 || !!this.g.phys.ray(p.pos, DOWN, low + 0.2, G.STATIC | G.PROP, p.body ?? undefined);
  }
  /** Out of sight there may be no ground left to land on, so whatever is still moving there is simply put down. */
  private putDown(p: Prop) { const y = this.g.ground.heightAt(p.pos.x, p.pos.z), b = p.body!.linvel(); if (p.pos.y < y || Math.hypot(b.x, b.y, b.z) > 0.6) { p.pos.y = y + p.type.cy; p.quat.setFromAxisAngle(UP, Math.atan2(2 * (p.quat.w * p.quat.y + p.quat.x * p.quat.z), 1 - 2 * (p.quat.x ** 2 + p.quat.y ** 2))); this.relocate(p); } this.drop(p); }
  private drop(p: Prop) { if (p.body) { this.g.phys.removeBody(p.body); p.body = null; } this.live.delete(p); }
  /** Swaps a fixed or driven object to free dynamics. */
  loosen(p: Prop, dir?: Vector3, energy = p.type.anchor): Body {
    if ((p.anchored || p.driven) && p.body) { this.g.phys.removeBody(p.body); p.body = null; }
    const v = p.driven ? this.g.traffic.release(p) : null;
    if (p.anchored && p.name === 'hydrant') { this.g.fx.jet(p.pos.clone()); this.g.bus.emit('hydrant', { p: p.pos.clone() }); }
    if (p.anchored) { p.anchored = false; this.g.bus.emit('snap', { p: V(0, -p.type.cy, 0).applyQuaternion(p.quat).add(p.pos), name: p.name, dir: dir ?? V(), energy }); }
    p.driven = false;
    const b = this.wake(p); if (v) b.setLinvel(v, true); b.wakeUp(); return b;
  }
  remove(p: Prop) {
    this.drop(p); p.gone = true; this.cells.get(p.cell)?.delete(p);
    if (p.unique) { this.group.remove(p.unique); p.unique.geometry.dispose(); p.unique = null; this.uniques = this.uniques.filter((u) => u !== p); }
    this.g.interact.forget(p); this.timer = 0;
  }

  // ------------------------------------------------------------------ damage
  /** An impact of the given energy at a point on this object. */
  hit(p: Prop, at: Vector3, dir: Vector3, energy: number, byPlayer: boolean, push = true) {
    if (p.gone) return;
    const t = p.type;
    if (p.anchored && energy < t.anchor) { if (energy > 200) this.g.bus.emit('impact', { p: at, energy, material: t.mat, byPlayer }); return; }
    if (p.name.startsWith('mech') && p.driven) energy = Math.min(energy, 170000); if (p.armor > 0 && p.driven && (p.armor -= energy) > 0) { this.g.bus.emit('vehicleHit', { p: at.clone(), energy }); this.dentProp(p, at, dir, energy); this.g.fx.chips(at, dir.clone().multiplyScalar(-4), 6, 0.08, 'metal'); return; }
    const drove = p.driven && !!t.far && p.armor <= 0; const b = this.loosen(p, dir, energy); if (drove && energy > 4000) this.bail(p);
    this.g.bus.emit(t.vehicle ? 'vehicleHit' : 'impact', { p: at.clone(), energy, material: t.mat, byPlayer } as any);
    if (push && !p.held) {
      const dv = Math.min(42, Math.sqrt((2 * energy) / t.mass) * 0.8), j = dir.clone().multiplyScalar(dv * t.mass); j.y += dv * t.mass * 0.22;
      b.applyImpulseAtPoint(j, at.clone().lerp(p.pos, 0.55), true);
      if (byPlayer) { p.thrownByPlayer = true; if (!p.thrownAt) p.thrownAt = p.pos.clone(); }
    }
    if (t.vehicle || p.name === 'container' || p.name === 'dumpster' || p.name === 'tank') this.dentProp(p, at, dir, energy);
    if (t.vehicle) {
      p.hp -= energy / (t.mass * 420);
      if (energy > 9000) { this.g.fx.chips(at, dir.clone().multiplyScalar(-3).add(V(0, 2, 0)), 5, 0.09, 'metal'); this.g.fx.glass(at.clone().setY(at.y + 0.4), V(1, 0, 0), UP, dir, 1, 0.5); this.g.bus.emit('glass', { p: at, size: 1 }); }
      this.wear(p, at, dir, energy); p.alarm = 0;
      if (p.hp <= 0 && !p.burning) { p.burning = 2.6 + Math.random() * 1.5; this.wrecked++; }
    } else if (t.breaks && energy > t.hp) this.smash(p, dir, energy);
    else if (p.explosive && energy > t.hp) this.explode(p);
  }
  /** The driver gets out and runs. */
  bail(p: Prop) { const { combat, perf } = this.g; if (combat.npcs.length > perf.people + 12 || Math.random() < 0.2) return; const s = V(-(p.type.half[0] + 0.7), 0, 0).applyQuaternion(p.quat), n = combat.spawn('civilian', p.pos.x + s.x, p.pos.z + s.z); n.go('flee'); n.fear = 9; n.target.copy(this.g.player.pos); }
  /** Vehicles come apart in stages: glass, a door, the bonnet, then the wheels. */
  private wear(p: Prop, at: Vector3, dir: Vector3, energy: number) {
    const spots = p.type.geo.userData.wheels as WheelSpot[] | undefined; if (!spots || !p.unique || energy < 9000) return; const g = p.unique.geometry, off = V(0, -p.type.cy, 0), out = (l: Vector3) => l.add(off).applyQuaternion(p.quat).add(p.pos), hard = energy / p.type.mass;
    if (!(p.lost & 16)) { p.lost |= 16; const m = g.attributes.aMat, c = g.attributes.color; for (let i = 0; i < m.count; i++) if (m.getZ(i) > 0.69 && m.getZ(i) < 0.71 && m.getY(i) < 0.07) { m.setXYZW(i, 0, 0.95, 0, 0); c.setXYZ(i, 0.012, 0.012, 0.014); } m.needsUpdate = c.needsUpdate = true; this.g.fx.glass(p.pos.clone().setY(p.pos.y + p.type.half[1] * 0.5), V(1, 0, 0), UP, dir, 1.6, 0.6); }
    const throwOff = (name: string, l: Vector3, k: number) => { const w = out(l), q = this.spawn(name, w.x, w.y, w.z); q.color.copy(p.color); q.quat.copy(p.quat); const b = this.wake(q); b.wakeUp(); const v = w.clone().sub(p.pos).setY(0).normalize().multiplyScalar(3 + k).addScaledVector(dir, 3 + Math.min(9, hard * 0.05)); b.setLinvel({ x: v.x, y: 3 + Math.random() * 4, z: v.z }, true); b.setAngvel({ x: Math.random() * 12 - 6, y: Math.random() * 12 - 6, z: Math.random() * 12 - 6 }, true); };
    const [hx, hy, hz] = p.type.half, side = V(1, 0, 0).applyQuaternion(p.quat).dot(at.clone().sub(p.pos)) > 0 ? 1 : -1;
    if (hard > 22 && !(p.lost & 32) && hz < 3) { p.lost |= 32; throwOff('cardoor', V(side * (hx + 0.3), hy, 0), 2); }
    if (hard > 60 && !(p.lost & 64) && hz < 3) { p.lost |= 64; throwOff('bonnet', V(0, p.type.cy + hy * 0.4, -hz * 0.7), 1); this.g.fx.dust(out(V(0, p.type.cy, -hz * 0.8)), 3, 1, V(0, 2, 0), 'metal', 0xe8e8e8, 0.5); }
    let n = hard > 320 ? 2 : hard > 90 ? 1 : 0; const P = g.attributes.position;
    for (const i of [0, 1, 2, 3].sort((a, b) => out(V(spots[a].x, spots[a].y, spots[a].z)).distanceToSquared(at) - out(V(spots[b].x, spots[b].y, spots[b].z)).distanceToSquared(at))) { if (n <= 0) break; if (p.lost & (1 << i)) continue; n--; p.lost |= 1 << i; const w = spots[i]; for (let k = w.s; k < w.s + w.n; k++) P.setXYZ(k, w.x * 0.8, w.y, w.z); P.needsUpdate = true; throwOff('tyre', V(w.x * 1.35, w.y, w.z), 4); }
  }
  private inv = new Quaternion();
  private dentProp(p: Prop, at: Vector3, dir: Vector3, energy: number) {
    if (energy < 2500) return;
    if (!p.unique) {
      if (this.uniques.length >= (this.g.perf.tier ? 26 : 14)) { const o = this.uniques.shift()!; if (o.unique) { this.group.remove(o.unique); o.unique.geometry.dispose(); o.unique = null; } }
      p.unique = new InstancedMesh(p.type.geo.clone(), this.mat, 1); p.unique.setColorAt(0, p.color); p.unique.castShadow = p.unique.receiveShadow = true; p.unique.frustumCulled = false;
      this.group.add(p.unique); this.uniques.push(p); this.timer = 0; this.sync(p);
    }
    this.inv.copy(p.quat).invert();
    const l = at.clone().sub(p.pos).applyQuaternion(this.inv); l.y += p.type.cy;
    const k = Math.cbrt(energy / 1000);
    dent(p.unique.geometry, l, dir.clone().applyQuaternion(this.inv), clamp(0.5 + k * 0.17, 0.5, 2.4), clamp(k * 0.055, 0.05, 0.62));
  }
  /** Wooden things splinter into planks. */
  private smash(p: Prop, dir: Vector3, energy: number) {
    const [x, y, z] = p.type.half, v = dir.clone().multiplyScalar(clamp(Math.sqrt(energy / p.type.mass) * 0.4, 1, 14)), q = p.quat;
    const ax = (a: number, b: number, c: number) => V(a, b, c).applyQuaternion(q);
    this.g.destruct.loosePlate(p.pos.clone().add(ax(-x, -y, z)), ax(1, 0, 0), ax(0, 1, 0), ax(0, 0, 1), x * 2, y * 2, 0.06, L.WOOD, L.WOOD, 'wood', [1, 1, 1], 6, v, x, y);
    this.g.destruct.loosePlate(p.pos.clone().add(ax(-x, y, z)), ax(1, 0, 0), ax(0, 0, -1), ax(0, 1, 0), x * 2, z * 2, 0.06, L.WOOD, L.WOOD, 'wood', [1, 1, 1], 6, v, x, z);
    this.g.fx.chips(p.pos, v, 8, 0.09, 'wood', x);
    this.g.bus.emit('impact', { p: p.pos.clone(), energy, material: 'wood', byPlayer: true });
    this.remove(p);
  }
  /** A walker's limb cannot simply be plucked off while its plating holds. */
  bolted(p: Prop) { return p.driven && p.name.startsWith('mech') && p.armor > 130000; }
  explode(p: Prop) {
    if (p.gone) return;
    if (p.name === 'drone') { const at = p.pos.clone(); this.remove(p); this.g.fx.explosion(at, 1.8); this.g.bus.emit('explosion', { p: at, r: 1.8 }); this.g.combat.blast(at, 2.5, 5); return; }
    const at = p.pos.clone(), r = p.name === 'tank' ? 11 : p.type.vehicle ? 6.5 : 4.5, keep = p.type.vehicle;
    p.burning = 0; p.explosive = false;
    if (!keep) this.remove(p);
    else { p.color.setRGB(0.07, 0.065, 0.06); p.unique?.setColorAt(0, p.color); if (p.unique?.instanceColor) p.unique.instanceColor.needsUpdate = true; p.hp = 1e9; this.loosen(p).applyImpulse({ x: (Math.random() - 0.5) * 4 * p.type.mass, y: 7 * p.type.mass, z: (Math.random() - 0.5) * 4 * p.type.mass }, true); }
    this.g.fx.explosion(at, r); if (keep) this.g.powers.fire.light(p.pos, UP, Math.min(2, 0.7 + p.type.half[2] * 0.3), null, p);
    this.g.bus.emit('explosion', { p: at, r });
    this.g.destruct.strike(at, V(0, 0.4, 0), r * 26000, true, r * 0.42);
    if (at.y - this.g.ground.heightAt(at.x, at.z) < 2.5) this.g.ground.crater(at, r * 0.42, 0.35);
    this.blast(at, r * 1.5, r * 1.9, true, p);
    this.g.combat.blast(at, r * 1.5, r * 1.6);
    const d = this.g.player.pos.distanceTo(at); if (d < r * 1.4) this.g.player.hurt((1 - d / (r * 1.4)) * 60, this.g.player.pos.clone().sub(at).normalize());
  }
  /** Radial shove. Strong ones also break light objects off their footing. */
  blast(c: Vector3, r: number, dv: number, damage: boolean, skip?: Prop) {
    for (const p of this.near(c, r)) {
      if (p === skip || p.held || Math.abs(p.pos.y - c.y) > r) continue;
      const d = p.pos.clone().sub(c), l = d.length(), k = 1 - l / (r + 0.01), e = 0.5 * p.type.mass * (dv * k) ** 2;
      if (p.anchored && e < p.type.anchor) continue;
      if (p.driven && p.name.startsWith('mech')) { if (damage) this.hit(p, p.pos.clone(), d.divideScalar(l || 1), Math.min(e * 0.02, 60000 * k), true, false); continue; }
      const m = clamp(900 / p.type.mass, 0.25, 1.5) * dv * k;
      d.divideScalar(l || 1); d.y = Math.max(d.y, 0.45); const b = this.loosen(p, d, e);
      b.applyImpulse(d.clone().multiplyScalar(m * p.type.mass), true); b.applyTorqueImpulse({ x: (Math.random() - 0.5) * m * p.type.mass * 0.3, y: 0, z: (Math.random() - 0.5) * m * p.type.mass * 0.3 }, true);
      if (damage && k > 0.25) this.hit(p, p.pos.clone().addScaledVector(d, -0.5), d, e * 1.4, true, false);
    }
  }
  push(c: Vector3, r: number, vel: Vector3, dv: number) {
    for (const p of this.near(c, r)) if (!p.anchored && !p.held && !p.driven && p.type.mass < 1600) { const k = dv * clamp(80 / p.type.mass, 0.05, 1.4); if (k > 0.3) this.wake(p).applyImpulse({ x: vel.x * 0.04 * k * p.type.mass, y: k * 0.5 * p.type.mass, z: vel.z * 0.04 * k * p.type.mass }, true); }
  }
  /** Something enormous landed on it. */
  crush(p: Prop, speed: number) {
    if (p.gone || speed < 3 || this.time - p.lastHit < 0.4) return;
    p.lastHit = this.time;
    if (p.type.vehicle) { this.hit(p, p.pos.clone().setY(p.pos.y + p.type.half[1]), V(0, -1, 0), p.type.mass * 500, false, false); if (p.unique) { p.unique.geometry.scale(1.05, 0.55, 1.04); p.unique.geometry.computeVertexNormals(); } }
    else if (p.type.mass < 700) { this.g.fx.chips(p.pos, V(0, 2, 0), 8, 0.12, p.type.mat); this.remove(p); }
  }

  /** Collision events from the physics step. Energy comes from the velocity before the solver removed it. */
  contact(c: Contact) {
    for (const [a, b, cb] of [[c.a, c.b, c.cb], [c.b, c.a, c.ca]] as const) {
      if (a.type !== 'prop') continue;
      const p = a.ref as Prop;
      if (p.gone || !p.body || (p.driven && b.type !== 'prop')) continue;
      const v = this.g.phys.preVel.get(p.body.handle); if (!v) continue;
      const ob = cb.parent(), ov = ob ? this.g.phys.preVel.get(ob.handle) : undefined, rel = ov ? v.clone().sub(ov) : v.clone(), sp = rel.length();
      if (sp < (p.held ? 6 : 2.2)) continue; // a carried car is also a club
      const e = 0.5 * p.type.mass * sp * sp, dir = rel.clone().divideScalar(sp);
      const at = p.pos.clone().addScaledVector(dir, Math.min(p.type.half[0], p.type.half[2]) + 0.1);
      if (b.type === 'structure' || b.type === 'landmark') {
        if (e > 9000 && sp > 4 && Math.abs(dir.y) < 0.92) {
          const n = this.g.destruct.strike(at, dir, e * 1.6, p.thrownByPlayer, 0);
          if (n && !p.held) p.body.setLinvel({ x: v.x * 0.45, y: v.y * 0.5, z: v.z * 0.45 }, true); // it went through
        }
        if (this.time - p.lastHit > 0.15) { p.lastHit = this.time; this.hit(p, at, dir.clone().negate(), e * 0.35, p.thrownByPlayer, false); }
      } else if (b.type === 'ground') {
        if (this.time - p.lastHit > 0.25) {
          p.lastHit = this.time; this.g.bus.emit(p.type.vehicle ? 'vehicleHit' : 'debrisHit', { p: at, energy: e, material: p.type.mat } as any);
          if (p.type.vehicle && sp > 7) this.hit(p, at, dir.clone().negate(), e * 0.3, p.thrownByPlayer, false); else if (p.type.breaks && e > p.type.hp) this.hit(p, at, dir.clone().negate(), e, true, false); else if (p.explosive && e > p.type.hp) this.explode(p);
          if (e > 300000 && p.pos.y - this.g.ground.heightAt(p.pos.x, p.pos.z) < 3) this.g.ground.crater(p.pos.clone(), 1.6, 0.2);
        }
        if (p.thrownAt && p.thrownByPlayer) { const d = Math.hypot(p.pos.x - p.thrownAt.x, p.pos.z - p.thrownAt.z); if (p.type.vehicle && d > 4) this.g.bus.emit('carTossed', { distance: d }); p.thrownAt = null; }
      } else if (b.type === 'prop') {
        const o = b.ref as Prop;
        if (e > 1500 && this.time - o.lastHit > 0.15) { o.lastHit = this.time; this.hit(o, at, dir, e * 0.5, p.thrownByPlayer, o.anchored || o.driven); this.hit(p, at, dir.clone().negate(), e * 0.25, p.thrownByPlayer, false); }
      } else if (b.type === 'npc' && !(p.held && p.type.mass < 25)) this.g.combat.struck(b.ref, dir, clamp(sp * Math.min(1.6, p.type.mass / 60), 0, 30), at, p.thrownByPlayer);
    }
  }

  // ------------------------------------------------------------------ frame
  private m = new Matrix4(); private one = V(1, 1, 1); private off = new Vector3();
  matrix(p: Prop, out: Matrix4) { this.off.set(0, -p.type.cy, 0).applyQuaternion(p.quat).add(p.pos); return out.compose(this.off, p.quat, this.one); }
  /** Grows a kind's bounds to hold p. They shrink again at the next refresh. */
  private bound(m: InstancedMesh, p: Prop) { const b = m.boundingSphere; if (!b) return; if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere(); const s = m.geometry.boundingSphere!; b.radius = Math.max(b.radius, b.center.distanceTo(p.pos) + s.radius + s.center.length() + Math.abs(p.type.cy)); }
  /** Pushes a prop's transform to its instance. */
  sync(p: Prop) {
    this.matrix(p, this.m);
    if (p.unique) { p.unique.setMatrixAt(0, this.m); p.unique.instanceMatrix.needsUpdate = true; return; }
    const e = this.meshes[p.lod];
    if (e && p.slot >= 0 && e.list[p.slot] === p) { e.mesh.setMatrixAt(p.slot, this.m); this.bound(e.mesh, p); e.mesh.instanceMatrix.needsUpdate = true; }
  }
  /** Rebuilds which instances are drawn and which objects have bodies, based on distance. */
  private refresh() {
    const c = this.g.player.pos, lists: Record<string, Prop[]> = {};
    const lod = this.g.perf.tier ? 1 : 0.72, R = 460 * lod, near2 = (this.g.perf.tier ? 62 : 36) ** 2;
    for (const p of this.near(c, R)) {
      const d2 = (p.pos.x - c.x) ** 2 + (p.pos.z - c.z) ** 2, vd = p.type.view * lod;
      if (!p.unique && d2 < vd * vd) { p.lod = p.type.far && d2 > near2 ? p.name + '@' : p.name; (lists[p.lod] ??= []).push(p); }
      if (d2 < 48 * 48 && !p.body) this.wake(p);
    }
    for (const p of this.live) {
      if (p.held || p.burning || !p.body) continue; const d2 = (p.pos.x - c.x) ** 2 + (p.pos.z - c.z) ** 2; if (d2 < 75 * 75) continue;
      if (p.anchored || p.driven || p.body.isSleeping()) this.drop(p); else if (d2 > 230 * 230) this.putDown(p);
    }
    for (const base in this.types) for (const n of this.types[base].far ? [base, base + '@'] : [base]) {
      const list = lists[n] ?? []; let e = this.meshes[n];
      if (!list.length) { if (e) { e.mesh.count = 0; e.list = []; } continue; }
      if (!e || e.mesh.instanceMatrix.count < list.length) {
        if (e) { this.group.remove(e.mesh); e.mesh.dispose(); }
        const mesh = new InstancedMesh(n === base ? this.types[base].geo : this.types[base].far!, this.mat, Math.ceil(list.length * 1.4) + 8); mesh.castShadow = mesh.receiveShadow = n === base; mesh.instanceMatrix.setUsage(DynamicDrawUsage); mesh.setColorAt(0, WHITE);
        this.group.add(mesh); e = this.meshes[n] = { mesh, list };
      }
      e.list = list; e.mesh.count = list.length;
      // Real bounds, so a kind that is only behind the viewer, or out of the sun's reach, costs no draw call. In a headset knee-high things get a contact patch instead of a shadow (Contact).
      const b = (e.mesh.boundingSphere ??= new Sphere()); b.center.set(0, 0, 0); for (const p of list) b.center.addScaledVector(p.pos, 1 / list.length); b.radius = 0; for (const p of list) this.bound(e.mesh, p); if (!this.g.perf.tier && n === base) e.mesh.castShadow = !low(this.types[base]);
      list.forEach((p, i) => { p.slot = i; e.mesh.setMatrixAt(i, this.matrix(p, this.m)); e.mesh.setColorAt(i, p.color); });
      e.mesh.instanceMatrix.needsUpdate = true; e.mesh.instanceColor!.needsUpdate = true;
    }
  }
  private lastRefresh = V(1e9, 0, 0);
  private watch: IterableIterator<Prop> | null = null;
  /** One sleeping thing a frame is asked whether it still lies on something. */
  private checkOne() {
    const p = (this.watch ??= this.live.values()).next(); if (p.done) { this.watch = null; return; } const q = p.value;
    if (q.body && !q.anchored && !q.driven && !q.held && this.g.phys.hangs(q.body, Math.hypot(...q.type.half) + 0.1)) q.body.wakeUp();
  }
  update(dt: number, raw: number) {
    this.checkOne();
    this.time += dt; this.timer -= raw;
    if (this.timer <= 0 || this.lastRefresh.distanceTo(this.g.player.pos) > 14) { this.timer = 0.5; this.lastRefresh.copy(this.g.player.pos); this.refresh(); }
    for (const p of this.live) {
      const b = p.body!;
      if (p.burning > 0) {
        p.burning -= dt; if (Math.random() < dt * 16) this.g.fx.dust(p.pos.clone().setY(p.pos.y + 0.6), 1, 0.9, V(0, 1.6, 0), 'metal', Math.random() < 0.5 ? 0xff8a2a : 0x2b2725, 0.85);
        if (p.burning <= 0) { this.explode(p); continue; }
      }
      if (p.type.far && p.type.vehicle && p.hp < 0.5 && !p.burning && Math.random() < dt * 4) { const f = V(0, p.type.half[1] * 0.4, -p.type.half[2] * 0.8).applyQuaternion(p.quat).add(p.pos); this.g.fx.dust(f, 1, 0.7, V(0, 1.6, 0), 'metal', p.hp < 0.25 ? 0x2b2725 : 0xb9b9b9, 0.5); }
      if (p.alarm > 0) { const was = p.alarm; p.alarm -= dt; if (Math.floor(was * 2) !== Math.floor(p.alarm * 2)) { this.g.bus.emit('power', { kind: 'alarm', p: p.pos, k: 1 }); for (const k of [-1, 1]) for (const e of [-1, 1]) this.g.glow.mote(V(k * p.type.half[0] * 0.75, 0, e * p.type.half[2]).applyQuaternion(p.quat).add(p.pos), V(), 0.3, 0.12, 0.22, 0xffc04a, 0xff7a10, 0, 0); } }
      if (p.anchored || p.driven || (b.isSleeping() && !p.held)) continue;
      const t = b.translation(), r = b.rotation();
      if (!(t.y > -8)) { this.remove(p); continue; } // fallen into the deep, or no longer a number
      { const y = this.g.ground.cut(t.x, t.z); if (y > -4 && t.y < y - 0.6 && !p.held) { b.setTranslation({ x: t.x, y: y + p.type.cy, z: t.z }, false); b.setLinvel({ x: 0, y: 0, z: 0 }, false); b.sleep(); } } // it flew past the ground that is loaded
      p.pos.set(t.x, t.y, t.z); p.quat.set(r.x, r.y, r.z, r.w); this.place(p); this.sync(p);
    }
  }
}
const DOWN = { x: 0, y: -1, z: 0 };
