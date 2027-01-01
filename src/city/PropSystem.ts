import { BufferAttribute, Color, DynamicDrawUsage, Group, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, Vector3, Sphere } from 'three';
import { uPass } from '../render/Film';
import type { Game } from '../core/Game';
import { UP, V, clamp, type Mat } from '../core/util';
import { G, GROUPS, RAPIER, type Body, type Contact } from '../physics/PhysicsSystem';
import { L } from '../render/TextureLab';
import type { PropSpawn } from './CityGenerator';
import { nameTag } from '../net/Things';
import { MATERIALS } from 'physx-1';
import { PAINTS, dent, makePropTypes, propMaterial, type Dent, type PropType, type WheelSpot } from './PropModels';

export interface Prop {
  id: number; name: string; type: PropType; pos: Vector3; quat: Quaternion; color: Color;
  body: Body | null; anchored: boolean; hp: number; slot: number; lod: string; cell: string;
  /** Set when it is not the size it was made in. */
  size?: number; unique: InstancedMesh | null; gone: boolean; held: boolean; burning: number;
  thrownAt: Vector3 | null; thrownByPlayer: boolean; explosive: boolean;
  /** Set while the traffic system drives it. */
  driven: boolean; lastHit: number;
  /** Energy an armoured hull still shrugs off while it is being driven. */
  armor: number;
  /** How far a vehicle has come apart: wheels off (bits 0-3), windows out (4), door (5), bonnet (6). */
  lost: number; alarm: number;
  /** In a game with a friend: its number on both sides, whether the friend's side moves it (1, or 2 when somebody drives it), and whether it has ever been moved. */
  net: number; ghost: number; stirred: boolean;
  /** A part that has just come off: what it came off, and until when the two do not hurt each other. */
  off?: Prop; offTill?: number;
}
/** Everything of one kind that is drawn. moved: its bounds may be too wide by now. */
interface Drawn { mesh: InstancedMesh; list: Prop[]; moved: boolean; /** How many at the front of the list the eyes can see. */ seen: number }
const CELL = 40, WHITE = new Color(1, 1, 1);

/** Street furniture below about chest height, whose sun shadow is only a few texels wide on a headset. */
export const low = (t: PropType) => !t.vehicle && t.half[1] < 0.73;

/** Every movable object in the city. Only the ones near the player own a physics body. */
export class PropSystem {
  readonly types: Record<string, PropType>;
  private count = 0;
  private cells = new Map<string, Set<Prop>>();
  private meshes: Record<string, Drawn> = {};
  readonly live = new Set<Prop>();
  private mat: MeshStandardMaterial = propMaterial();
  readonly group = new Group();
  private uniques: Prop[] = []; private time = 0;
  wrecked = 0;

  constructor(private g: Game) { this.types = makePropTypes(); this.g.render.scene.add(this.group); }

  init() {
    this.g.bus.on('shock', (e) => { if (e.power < 2) return; let n = 2; for (const p of this.near(e.p, 14 + e.r)) if (n > 0 && p.type.far && p.type.vehicle && !p.driven && !p.alarm && p.body && p.hp > 0.6 && p.hp < 2 && Math.random() < 0.4) { p.alarm = 7; n--; } });
    for (const s of this.g.city.props) this.plant(s);
    this.patrol(true);
  }
  /** Something that belongs to the city from the start. */
  plant(s: PropSpawn) { const p = this.spawn(s.type, s.x, s.y, s.z, s.ry, s.tint); this.g.coop?.things.planted(p, nameTag(s.type, s.x, s.y, s.z)); return p; }
  *all(): Generator<Prop> { for (const c of this.cells.values()) for (const p of c) if (!p.gone) yield p; }
  /** Takes away its body, so that it gets one that suits what it has become. */
  limp(p: Prop) { const near = !!p.body; this.drop(p); if (near) this.wake(p); }
  /** A dent somebody else has made. */
  beatIn(p: Prop, d: Dent) { this.bend(p, d.r < 0 ? FLAT : d); }
  /** Where the drawn set was last worked out from; the distant woods begin where it ends. */
  get center() { return this.lastRefresh; }
  spawn(name: string, x: number, y: number, z: number, ry = 0, tint?: number): Prop {
    const type = this.types[name];
    const color = name === 'barrel' ? new Color(tint === 1 ? 0xb8241a : 0x3a6ea5) : name === 'police' || name === 'ambulance' ? new Color(0xeceef0) : name === 'firetruck' ? new Color(0xb51d16) : name === 'boulder' ? new Color(tint === 1 ? 0x77756c : 0xb0683f) : name === 'jeep' ? new Color(0x8c7a55) : tint === undefined ? WHITE.clone() : PAINTS[tint % PAINTS.length].clone();
    const p: Prop = { id: this.count++, name, type, pos: V(x, y + type.cy, z), quat: new Quaternion().setFromAxisAngle(UP, ry), color, body: null, anchored: type.anchor > 0, hp: type.vehicle ? 1 : type.hp, slot: -1, lod: name, cell: '', unique: null, gone: false, held: false, burning: 0, thrownAt: null, thrownByPlayer: false, explosive: (name === 'barrel' && tint === 1) || name === 'tank', driven: false, lastHit: -9, armor: 0, lost: 0, alarm: 0, net: 0, ghost: 0, stirred: false };
    this.place(p); this.fresh.push(p);
    return p;
  }
  private place(p: Prop) {
    const k = `${Math.floor(p.pos.x / CELL)},${Math.floor(p.pos.z / CELL)}`;
    if (k === p.cell) return;
    this.cells.get(p.cell)?.delete(p); p.cell = k;
    let s = this.cells.get(k); if (!s) this.cells.set(k, (s = new Set())); s.add(p);
  }
  private scraps: Prop[] = [];
  /** Small things the destruction has added to the city: furniture, tyres, doors. They would go on adding up for as long as you play. */
  scrap(p: Prop) { this.scraps.push(p); }
  /** Past a number nobody can take in at once, the oldest that are far out of sight are swept up. */
  private tidy(c: Vector3) { const S = this.scraps, max = this.g.perf.tier ? 1600 : 900; for (let n = 60; n > 0 && S.length > max; n--) { const p = S.shift()!; if (p.gone) continue; if (p.held || p.pos.distanceTo(c) < Math.max(110, p.type.view + 20)) S.push(p); else this.remove(p); } }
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
    const d = p.anchored ? RAPIER.RigidBodyDesc.fixed() : p.driven ? RAPIER.RigidBodyDesc.kinematicPositionBased() : RAPIER.RigidBodyDesc.dynamic().setLinearDamping(0.08).setAngularDamping(0.5).setCcdEnabled(t.mass < 9000).setAdditionalSolverIterations(t.mass > 300 ? HEAVY : 0);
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
    p.stirred = true; if (p.ghost) { if (this.g.coop.things.rigid(p)) return this.wake(p); this.g.coop.things.claim(p); }
    if ((p.anchored || p.driven) && p.body) { this.g.phys.removeBody(p.body); p.body = null; }
    const v = p.driven ? this.g.traffic.release(p) : null;
    if (p.anchored && p.name === 'hydrant') { this.g.fx.jet(p.pos.clone()); this.g.bus.emit('hydrant', { p: p.pos.clone() }); }
    if (p.anchored) { p.anchored = false; this.g.bus.emit('snap', { p: V(0, -p.type.cy, 0).applyQuaternion(p.quat).add(p.pos), name: p.name, dir: dir ?? V(), energy }); }
    p.driven = false;
    const b = this.wake(p); if (v) b.setLinvel(v, true); b.wakeUp(); return b;
  }
  remove(p: Prop, quiet = false) {
    this.g.coop?.things.removed(p, quiet);
    this.drop(p); p.gone = true; this.cells.get(p.cell)?.delete(p);
    if (p.unique) this.restore(p); this.bent.delete(p); this.unshow(p);
    this.g.interact.forget(p);
  }

  // ------------------------------------------------------------------ damage
  /** An impact of the given energy at a point on this object. */
  hit(p: Prop, at: Vector3, dir: Vector3, energy: number, byPlayer: boolean, push = true) {
    if (p.gone || (p.ghost && this.g.coop.things.forward(p, at, dir, energy))) return;
    const t = p.type; energy *= this.g.powers.ices.crack(p, energy, dir);
    if (p.anchored && energy < t.anchor) { if (energy > 200) this.g.bus.emit('impact', { p: at, energy, material: t.mat, byPlayer }); return; }
    if (t.limb && p.driven && t.mat === 'concrete' && !byPlayer) { if (energy < 200000) return; energy = 60000; } // masonry it brings down on itself; a whole storey still counts
    if (t.limb && p.driven) energy = Math.min(energy, 170000); if (p.armor > 0 && p.driven && (p.armor -= energy) > 0) { if (t.mat === 'concrete') { this.g.bus.emit('impact', { p: at.clone(), energy, material: 'concrete', byPlayer }); this.g.fx.chips(at, dir.clone().multiplyScalar(-6), 12, 0.2, 'concrete', 0.5); this.g.fx.dust(at, 2, 1.2, dir.clone().multiplyScalar(-1), 'concrete'); } else { this.g.bus.emit('vehicleHit', { p: at.clone(), energy }); this.dentProp(p, at, dir, energy); this.g.fx.chips(at, dir.clone().multiplyScalar(-4), 6, 0.08, 'metal'); } return; }
    const drove = p.driven && p.ghost !== 1 && !!t.far && p.armor <= 0; const b = this.loosen(p, dir, energy); if (drove && energy > 4000) this.bail(p);
    this.g.bus.emit(t.vehicle ? 'vehicleHit' : 'impact', { p: at.clone(), energy, material: t.mat, byPlayer } as any);
    if (push && !p.held) {
      const dv = Math.min(42, Math.sqrt((2 * energy) / t.mass) * 0.82), j = dir.clone(); j.y += 0.22; j.setLength(dv * t.mass); // the lift is part of the blow, not on top of it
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
    const spots = p.type.geo.userData.wheels as WheelSpot[] | undefined; if (!spots || energy < 9000) return; const off = V(0, -p.type.cy, 0), out = (l: Vector3) => l.add(off).applyQuaternion(p.quat).add(p.pos), hard = energy / p.type.mass;
    if (!(p.lost & 16)) { p.lost |= 16; this.g.fx.glass(p.pos.clone().setY(p.pos.y + p.type.half[1] * 0.5), V(1, 0, 0), UP, dir, 1.6, 0.6); }
    const cv = p.body?.linvel(), cw = p.body?.angvel(), spin = cw ? V(cw.x, cw.y, cw.z) : V(), run = cv ? V(cv.x, cv.y, cv.z) : V();
    const throwOff = (name: string, l: Vector3, k: number) => { const w = out(l), q = this.spawn(name, w.x, w.y, w.z); this.scrap(q); q.off = p; q.offTill = this.time + 0.6; q.color.copy(p.color); q.quat.copy(p.quat); const b = this.wake(q); b.wakeUp(); const v = w.clone().sub(p.pos).setY(0).normalize().multiplyScalar(3 + k).addScaledVector(dir, 3 + Math.min(9, hard * 0.05)); v.add(run).add(spin.clone().cross(w.clone().sub(p.pos))).clampLength(0, 60); b.setLinvel({ x: v.x, y: v.y + 3 + Math.random() * 4, z: v.z }, true); b.setAngvel({ x: Math.random() * 12 - 6, y: Math.random() * 12 - 6, z: Math.random() * 12 - 6 }, true); };
    const [hx, hy, hz] = p.type.half, side = V(1, 0, 0).applyQuaternion(p.quat).dot(at.clone().sub(p.pos)) > 0 ? 1 : -1;
    if (hard > 22 && !(p.lost & 32) && hz < 3) { p.lost |= 32; throwOff('cardoor', V(side * (hx + 0.62), hy, 0), 2); }
    if (hard > 60 && !(p.lost & 64) && hz < 3) { p.lost |= 64; throwOff('bonnet', V(0, p.type.cy + hy + 0.12, -hz * 0.7), 1); this.g.fx.dust(out(V(0, p.type.cy, -hz * 0.8)), 3, 1, V(0, 2, 0), 'metal', 0xe8e8e8, 0.5); }
    let n = hard > 320 ? 2 : hard > 90 ? 1 : 0;
    for (const i of [0, 1, 2, 3].sort((a, b) => out(V(spots[a].x, spots[a].y, spots[a].z)).distanceToSquared(at) - out(V(spots[b].x, spots[b].y, spots[b].z)).distanceToSquared(at))) { if (n <= 0) break; if (p.lost & (1 << i)) continue; n--; p.lost |= 1 << i; const w = spots[i]; throwOff('tyre', V(Math.sign(w.x) * (hx + 0.38), w.y, w.z), 4); }
  }
  private inv = new Quaternion();
  /** Notes a dent. The bodywork is beaten out in update(), a few cars a frame: a clap can hit forty of them in one. */
  private dentProp(p: Prop, at: Vector3, dir: Vector3, energy: number) {
    if (energy < 2500) return;
    this.inv.copy(p.quat).invert();
    const l = at.clone().sub(p.pos).applyQuaternion(this.inv); l.y += p.type.cy;
    const k = Math.cbrt(energy / 1000);
    this.bend(p, { p: l, dir: dir.clone().applyQuaternion(this.inv), r: clamp(0.5 + k * 0.17, 0.5, 2.4), depth: clamp(k * 0.055, 0.05, 0.62) });
  }
  private bend(p: Prop, d: Dent) { this.g.coop?.things.bent(p, d); const l = this.bent.get(p); if (l) l.push(d); else this.bent.set(p, [d]); }
  /** Cars with dents that have not been beaten out yet, oldest first. */
  private bent = new Map<Prop, Dent[]>();
  /** Works off the dents, the ones the player can see best first. */
  private beat() {
    const c = this.g.player.pos, hi = this.g.perf.tier > 0; let made = hi ? 3 : 1, left = hi ? 160000 : 45000; // bodies and corners a frame can afford
    while (this.bent.size && left > 0) {
      let p: Prop | null = null, best = Infinity; for (const q of this.bent.keys()) { const d = q.pos.distanceToSquared(c); if (d < best && (q.unique || made > 0)) { best = d; p = q; } }
      if (!p) return; const blows = this.bent.get(p)!; if (!p.unique) { made--; this.own(p); } const g = p.unique!.geometry, size = g.attributes.position.count;
      this.strip(p); const now = blows.splice(0, Math.max(1, Math.floor(left / size))); left -= size * now.length + 4000; if (!blows.length) this.bent.delete(p);
      if (now.includes(FLAT)) this.flatten(p.unique!); dent(g, now.filter((b) => b !== FLAT));
    }
  }
  /** Runs the code that beats out dents until the browser has compiled it, on a car nobody sees. */
  warm() { const g = this.types.sedan.geo.clone(), d: Dent[] = [{ p: V(0.5, 0.8, 1), dir: V(0, 0, -1), r: 1.2, depth: 0.2 }]; for (let i = 0; i < 12; i++) dent(g, d); g.dispose(); }
  /** Gives a prop bodywork of its own, taken over from the prop that has kept its own the longest when there are too many. */
  private own(p: Prop) {
    let mesh: InstancedMesh | null = null;
    if (this.uniques.length >= (this.g.perf.tier ? 26 : 14)) {
      const o = this.uniques[0], old = o.unique!, same = o.type === p.type; this.restore(o, same); this.fresh.push(o);
      if (same) { mesh = old; for (const k in p.type.geo.attributes) { const a = old.geometry.attributes[k] as BufferAttribute; a.array.set(p.type.geo.attributes[k].array); a.addUpdateRange(0, a.array.length); a.needsUpdate = true; } }
    }
    if (!mesh) { mesh = new InstancedMesh(p.type.geo.clone(), this.mat, 1); mesh.castShadow = mesh.receiveShadow = true; mesh.boundingSphere = new Sphere(); p.type.geo.computeBoundingSphere(); }
    mesh.userData.lost = 0; mesh.setColorAt(0, p.color); mesh.instanceColor!.needsUpdate = true;
    this.unshow(p); p.unique = mesh; this.group.add(mesh); this.uniques.push(p); this.sync(p);
  }
  private flatten(u: InstancedMesh) { const g = u.geometry; g.scale(1.05, 0.55, 1.04); g.computeVertexNormals(); for (const k of ['position', 'normal']) { const a = g.attributes[k] as BufferAttribute; a.addUpdateRange(0, a.array.length); } }
  /** Gives up a prop's own bodywork. keep: the mesh goes straight to another prop. */
  private restore(p: Prop, keep = false) {
    this.group.remove(p.unique!); if (!keep) { p.unique!.geometry.dispose(); p.unique!.dispose(); } p.unique = null; this.uniques.splice(this.uniques.indexOf(p), 1);
  }
  /** Takes the windows and wheels a car has lost off its bodywork. */
  private strip(p: Prop) {
    const u = p.unique!, was = u.userData.lost as number, spots = p.type.geo.userData.wheels as WheelSpot[] | undefined; if (!spots || was === p.lost) return; u.userData.lost = p.lost; const g = u.geometry.attributes, all = (a: BufferAttribute) => { a.addUpdateRange(0, a.array.length); a.needsUpdate = true; };
    if (p.lost & ~was & 16) { const m = g.aMat as BufferAttribute, c = g.color as BufferAttribute; for (let i = 0; i < m.count; i++) if (m.getZ(i) > 0.69 && m.getZ(i) < 0.71 && m.getY(i) < 0.07) { m.setXYZW(i, 0, 0.95, 0, 0); c.setXYZ(i, 0.012, 0.012, 0.014); } all(m); all(c); }
    const P = g.position as BufferAttribute; for (let i = 0; i < 4; i++) if (p.lost & ~was & (1 << i)) { const w = spots[i]; for (let k = w.s; k < w.s + w.n; k++) P.setXYZ(k, w.x * 0.8, w.y, w.z); P.addUpdateRange(w.s * 3, w.n * 3); P.needsUpdate = true; }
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
  bolted(p: Prop) { return (p.ghost > 0 && this.g.coop.things.rigid(p)) || p.driven && !!p.type.limb && p.armor > (p.name === 'giantslab' ? 40000 : 130000); }
  explode(p: Prop) {
    if (p.gone) return;
    if (p.name === 'drone') { const at = p.pos.clone(); this.remove(p); this.g.fx.explosion(at, 1.8); this.g.bus.emit('explosion', { p: at, r: 1.8 }); this.g.combat.blast(at, 2.5, 5); return; }
    const at = p.pos.clone(), r = p.name === 'tank' ? 11 : p.type.vehicle ? 6.5 : 4.5, keep = p.type.vehicle;
    p.burning = 0; p.explosive = false; if (keep) this.g.coop?.things.burst(p);
    if (!keep) this.remove(p);
    else { p.color.setRGB(0.07, 0.065, 0.06); this.repaint(p); p.hp = 1e9; this.loosen(p).applyImpulse({ x: (Math.random() - 0.5) * 4 * p.type.mass, y: 7 * p.type.mass, z: (Math.random() - 0.5) * 4 * p.type.mass }, true); }
    this.g.fx.explosion(at, r); if (keep) this.g.powers.fire.light(p.pos, UP, Math.min(2, 0.7 + p.type.half[2] * 0.3), null, p);
    this.g.bus.emit('explosion', { p: at, r });
    this.g.destruct.strike(at, V(0, 0.4, 0), r * 26000, true, r * 0.42);
    if (at.y - this.g.ground.heightAt(at.x, at.z) < 2.5) this.g.ground.crater(at, r * 0.42, 0.35);
    this.blast(at, r * 1.5, r * 1.9, true, p);
    this.g.combat.blast(at, r * 1.5, r * 1.6);
    const d = this.g.player.pos.distanceTo(at); if (d < r * 1.4) this.g.player.hurt((1 - d / (r * 1.4)) * 60, this.g.player.pos.clone().sub(at).normalize());
  }
  /** Pushes a thing off at dv metres per second along dir, a little to one side of its middle so that it tumbles. What it weighs is the caller's business. */
  shove(p: Prop, dir: Vector3, dv: number) {
    if (p.gone || p.held || p.anchored || p.driven || (p.ghost && this.g.coop.things.rigid(p))) return; const b = this.loosen(p), m = p.type.mass, h = p.type.half;
    b.applyImpulseAtPoint(dir.clone().multiplyScalar(dv * m), V((Math.random() - 0.5) * h[0] * 0.5, (Math.random() - 0.2) * h[1] * 0.6, (Math.random() - 0.5) * h[2] * 0.3).applyQuaternion(p.quat).add(p.pos), true);
    p.thrownByPlayer = true; if (!p.thrownAt) p.thrownAt = p.pos.clone();
  }
  /** Radial shove. Strong ones also break light objects off their footing. */
  blast(c: Vector3, r: number, dv: number, damage: boolean, skip?: Prop) {
    for (const p of this.near(c, r)) {
      if (p === skip || p.held || Math.abs(p.pos.y - c.y) > r) continue;
      const d = p.pos.clone().sub(c), l = d.length(), k = 1 - l / (r + 0.01), e = 0.5 * p.type.mass * (dv * k) ** 2;
      if (p.anchored && e < p.type.anchor) continue;
      if ((p.driven && p.type.limb) || (p.ghost && this.g.coop.things.rigid(p))) { if (damage) this.hit(p, p.pos.clone(), d.divideScalar(l || 1), Math.min(e * 0.02, 60000 * k), true, false); continue; }
      const m = clamp(900 / p.type.mass, 0.25, 1.5) * dv * k;
      d.divideScalar(l || 1); d.y = Math.max(d.y, 0.45); const b = this.loosen(p, d, e);
      b.applyImpulse(d.clone().multiplyScalar(m * p.type.mass), true); b.applyTorqueImpulse({ x: (Math.random() - 0.5) * m * p.type.mass * 0.3, y: 0, z: (Math.random() - 0.5) * m * p.type.mass * 0.3 }, true);
      if (damage && k > 0.25) this.hit(p, p.pos.clone().addScaledVector(d, -0.5), d, e * 1.4, true, false);
    }
  }
  push(c: Vector3, r: number, vel: Vector3, dv: number) {
    for (const p of this.near(c, r)) if (!p.anchored && !p.held && (!p.driven || p.ghost === 1) && p.type.mass < 1600) { const k = dv * clamp(80 / p.type.mass, 0.05, 1.4); if (k > 0.3) this.loosen(p).applyImpulse({ x: vel.x * 0.04 * k * p.type.mass, y: k * 0.5 * p.type.mass, z: vel.z * 0.04 * k * p.type.mass }, true); }
  }
  /** Something enormous landed on it. */
  crush(p: Prop, speed: number) {
    if (p.gone || speed < 3 || this.time - p.lastHit < 0.4) return;
    p.lastHit = this.time;
    if (p.type.vehicle) { this.hit(p, p.pos.clone().setY(p.pos.y + p.type.half[1]), V(0, -1, 0), p.type.mass * 500, false, false); this.bend(p, FLAT); }
    else if (p.type.mass < 700) { this.g.fx.chips(p.pos, V(0, 2, 0), 8, 0.12, p.type.mat); this.remove(p); }
  }

  /**
   * Collision events from the physics step. Physx-1 has measured how fast the two closed in on each other and how much energy
   * was in that, from the masses that really took part: a crate does not hit a tank with the weight of the tank, and sliding along is no blow.
   */
  contact(c: Contact) {
    if (c.a.type === 'prop' && c.b.type === 'prop') { this.clash(c, c.a.ref, c.b.ref); return; }
    for (const [a, b] of [[c.a, c.b], [c.b, c.a]] as const) {
      if (a.type !== 'prop') continue;
      const p = a.ref as Prop;
      if (p.gone || !p.body || p.driven) continue;
      const v = this.g.phys.preVel.get(p.body.handle); if (!v) continue;
      const ob = (a === c.a ? c.cb : c.ca).parent(), ov = ob ? this.g.phys.preVel.get(ob.handle) : undefined, rel = ov ? v.clone().sub(ov) : v.clone(), run = rel.length(), sp = Math.min(c.speed, run * 1.5);
      if (run < 0.5 || sp < (p.held ? 6 : 2.2)) continue; // a carried car is also a club
      const e = 0.5 * p.type.mass * sp * sp, dir = rel.divideScalar(run); // what it hits does not give way, so all of it goes into the blow
      const at = p.pos.clone().addScaledVector(dir, this.reach(p, dir) + 0.1);
      if (b.type === 'structure' || b.type === 'landmark') {
        if (e > 9000 && sp > 4 && Math.abs(dir.y) < 0.92) {
          const n = this.g.destruct.strike(at, dir, e * 1.6, p.thrownByPlayer, 0);
          if (n && !p.held && !p.gone && p.body) { const k = this.through(p.type.mass, run, e * 1.6, (b.type === 'structure' ? b.ref.spec.material : b.ref.mat) as Mat); p.body.setLinvel({ x: v.x * k, y: v.y * k, z: v.z * k }, true); } // it went through
        }
        if (this.time - p.lastHit > 0.15) { p.lastHit = this.time; this.hit(p, at, dir.clone().negate(), e * 0.35, p.thrownByPlayer, false); }
      } else if (b.type === 'ground') {
        if (this.time - p.lastHit > 0.25) {
          p.lastHit = this.time; this.g.bus.emit(p.type.vehicle ? 'vehicleHit' : 'debrisHit', { p: at, energy: e, material: p.type.mat } as any);
          if (p.type.vehicle && sp > 7) this.hit(p, at, dir.clone().negate(), e * 0.3, p.thrownByPlayer, false); else if (p.type.breaks && e > p.type.hp) this.hit(p, at, dir.clone().negate(), e, true, false); else if (p.explosive && e > p.type.hp) this.explode(p);
          if (e > 300000 && p.pos.y - this.g.ground.heightAt(p.pos.x, p.pos.z) < 3) this.g.ground.crater(p.pos.clone(), 1.6, 0.2);
        }
        if (p.thrownAt && p.thrownByPlayer) { const d = Math.hypot(p.pos.x - p.thrownAt.x, p.pos.z - p.thrownAt.z); if (p.type.vehicle && d > 4) this.g.bus.emit('carTossed', { distance: d }); p.thrownAt = null; }
      } else if (b.type === 'npc' && !(p.held && p.type.mass < 25)) {
        const up = !b.ref.down; this.g.combat.struck(b.ref, dir, clamp(run * Math.min(1.6, p.type.mass / 60), 0, 30), at, p.thrownByPlayer);
        // Standing he was as firm as a rock to the solver. Knocked off his feet he only weighs what a person weighs
        if (up && b.ref.down && !p.held && !p.gone && p.body) { const k = p.type.mass / (p.type.mass + 80 * b.ref.scale ** 3); p.body.setLinvel({ x: v.x * k, y: v.y * k, z: v.z * k }, true); }
      }
    }
  }
  /** Is the ground itself loaded here? A house may be, without the street it stands on. */
  private grounded(x: number, y: number, z: number) { let on = false; this.g.phys.overlapSphere({ x, y, z }, 0.5, G.STATIC, (o) => { if (o.type === 'ground') on = true; }); return on; }
  /** From the middle of a thing to its skin in this direction. A lorry that comes nose first strikes four metres ahead of its middle. */
  private reach(p: Prop, dir: Vector3) { const d = dir.clone().applyQuaternion(this.inv.copy(p.quat).invert()), h = p.type.half; return Math.min(h[0] / Math.max(1e-3, Math.abs(d.x)), h[1] / Math.max(1e-3, Math.abs(d.y)), h[2] / Math.max(1e-3, Math.abs(d.z)), Math.hypot(h[0], h[1], h[2])); }
  /** What is left of a thing's speed once it has gone through a wall: it paid for the breaking, and it had to shove the pieces out of its way. */
  private through(mass: number, v: number, energy: number, mat: Mat) { const m = MATERIALS[mat] ?? MATERIALS.concrete, r = this.g.destruct.radiusFor(energy, mat), wall = Math.PI * r * r * 0.5 * 0.3 * m.density; return Math.sqrt(Math.max(0, 1 - (wall * m.toughness) / (0.5 * mass * v * v))) * (mass / (mass + wall * 0.12)); }
  /** Two things meet. Both take the energy that was in the blow; what it does to them is up to how heavy and how tough each is. */
  private clash(c: Contact, p: Prop, o: Prop) {
    if (p.gone || o.gone || !p.body || !o.body || c.speed < (p.held || o.held ? 6 : 2.2)) return;
    if ((p.off === o && this.time < p.offTill!) || (o.off === p && this.time < o.offTill!)) return; // a door flying off its own car
    const a = this.g.phys.preVel.get(p.body.handle), b = this.g.phys.preVel.get(o.body.handle), rel = V(); if (a) rel.copy(a); if (b) rel.sub(b); const run = rel.length(); if (run < 0.5) return;
    const dir = rel.divideScalar(run), e = c.energy * 1.2; if (e < 1500) return;
    const fast = p.anchored ? o : o.anchored ? p : null, post = fast === p ? o : p, v = fast && !fast.anchored && !fast.driven && !fast.held ? (fast === p ? a : b)?.clone() : null;
    for (const [q, by, d] of [[o, p, dir], [p, o, dir.clone().negate()]] as const) { // q is hurt by by, which comes from behind d
      if (q.gone || (q.type.limb && q.driven && !by.thrownByPlayer) || this.time - q.lastHit <= 0.15) continue; q.lastHit = this.time; // what a machine kicks aside or sheds does not hurt it
      this.hit(q, q.pos.clone().addScaledVector(d, -Math.min(q.type.half[0], q.type.half[2])), d, e, by.thrownByPlayer || q.thrownByPlayer, q.anchored || q.driven);
    }
    // To the solver a lamp post was part of the earth. It has come off, so it only cost him the speed it took along
    if (v && !fast!.gone && fast!.body && (post.gone || !post.anchored)) { const k = fast!.type.mass / (fast!.type.mass + post.type.mass); fast!.body.setLinvel({ x: v.x * k, y: v.y * k, z: v.z * k }, true); }
  }

  // ------------------------------------------------------------------ frame
  private m = new Matrix4(); private one = V(1, 1, 1); private off = new Vector3();
  matrix(p: Prop, out: Matrix4) { this.off.set(0, -p.type.cy, 0).applyQuaternion(p.quat).add(p.pos); return out.compose(this.off, p.quat, p.size ? this.fit.setScalar(p.size) : this.one); }
  private fit = V();
  /** Makes one thing another size, 1 being the size it was made in. Its weight, its toughness and its body follow. */
  resize(p: Prop, size: number) {
    const k = size / (p.size ?? 1), t = p.type, held = p.held, v = this.loosen(p).linvel(), was = { x: v.x, y: v.y, z: v.z }, up = (p.type.vehicle ? t.cy : t.half[1]) * (k - 1); this.drop(p); p.size = size;
    p.type = { ...t, half: [t.half[0] * k, t.half[1] * k, t.half[2] * k], cy: t.cy * k, mass: Math.max(0.4, t.mass * k ** 3), hp: t.hp * k * k, anchor: 0 }; p.pos.y += up; const b = this.wake(p); b.setLinvel(was, true); b.wakeUp(); this.relocate(p); this.sync(p); if (held) { p.held = false; this.g.interact.forget(p); } this.g.coop?.things.sized(p);
  }
  /** Grows a kind's bounds to hold p. They shrink again at the next refresh. */
  private bound(m: InstancedMesh, p: Prop) { const b = m.boundingSphere; if (!b) return; if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere(); const s = m.geometry.boundingSphere!; b.radius = Math.max(b.radius, b.center.distanceTo(p.pos) + (s.radius + s.center.length()) * (p.size ?? 1) + Math.abs(p.type.cy)); }
  /** Shows a new colour. */
  repaint(p: Prop) { const e = this.meshes[p.lod], m = p.unique ?? (e && e.list[p.slot] === p ? e.mesh : null); if (m) { m.setColorAt(p.unique ? 0 : p.slot, p.color); touch(m.instanceColor!, p.unique ? 0 : p.slot); } }
  /** Pushes a prop's transform to its instance. */
  sync(p: Prop) {
    this.matrix(p, this.m);
    if (p.unique) { const u = p.unique, g = p.type.geo.boundingSphere!, b = u.boundingSphere!; u.setMatrixAt(0, this.m); u.instanceMatrix.needsUpdate = true; b.center.copy(p.pos); b.radius = (g.radius * 1.1 + g.center.length() + 0.7) * (p.size ?? 1) + Math.abs(p.type.cy); return; }
    const e = this.meshes[p.lod];
    if (e && p.slot >= 0 && e.list[p.slot] === p) { e.mesh.setMatrixAt(p.slot, this.m); e.moved = true; this.bound(e.mesh, p); touch(e.mesh.instanceMatrix, p.slot); }
  }
  /** Props that have appeared since the last frame. */
  private fresh: Prop[] = [];
  /** Which mesh draws a prop at this squared distance; null when it is too far to see. */
  private look(p: Prop, d2: number, lod: number) { const v = p.type.view * lod; return p.unique || d2 >= v * v ? null : p.type.far && d2 > (this.g.perf.tier ? 3844 : 1296) ? p.name + '@' : p.name; }
  /** Puts a prop in the mesh that suits its distance from c, which may be none, and gives it a body if it is close. */
  private judge(p: Prop, c: Vector3, lod: number) {
    const d2 = (p.pos.x - c.x) ** 2 + (p.pos.z - c.z) ** 2, n = this.look(p, d2, lod); if (d2 < 48 * 48 && !p.body) this.wake(p);
    const was = this.meshes[p.lod], on = p.slot >= 0 && was?.list[p.slot] === p; if (on && (p.lod === n || !n)) return; // leaving is up to sweep()
    if (on) this.unshow(p); if (!n) return; let e = this.meshes[n]; const i = e ? e.list.length : 0; if (!e || i >= e.mesh.instanceMatrix.count) e = this.grow(n, p.type, n === p.name);
    p.lod = n; p.slot = i; e.list.push(p); e.mesh.count = i + 1; e.moved = true; e.mesh.setColorAt(i, p.color); touch(e.mesh.instanceColor!, i); this.sync(p);
  }
  /** Room for more of one kind. In a headset knee-high things get a contact patch instead of a shadow (Contact). */
  private grow(n: string, t: PropType, near: boolean) {
    const old = this.meshes[n], mesh = new InstancedMesh(near ? t.geo : t.far!, this.mat, Math.max(16, Math.ceil((old?.list.length ?? 0) * 1.6))); mesh.receiveShadow = near; mesh.castShadow = near && (this.g.perf.tier > 0 || !low(t) && n !== 'gianthead' && n !== 'giantslab'); mesh.instanceMatrix.setUsage(DynamicDrawUsage); mesh.setColorAt(0, WHITE); mesh.boundingSphere = new Sphere(); mesh.count = 0;
    if (old) { mesh.instanceMatrix.array.set(old.mesh.instanceMatrix.array); mesh.instanceColor!.array.set(old.mesh.instanceColor!.array); mesh.boundingSphere.copy(old.mesh.boundingSphere!); this.group.remove(old.mesh); old.mesh.dispose(); }
    this.group.add(mesh); const e: Drawn = { mesh, list: old?.list ?? [], moved: true, seen: 1e9 }; this.meshes[n] = e;
    // Reflections look the other way and shadows fall from behind, so those still draw every one
    mesh.onBeforeRender = () => { if (!uPass[0]) mesh.count = Math.min(e.seen, e.list.length); }; mesh.onAfterRender = () => { mesh.count = e.list.length; }; return e;
  }
  /**
   * A kind is drawn in one go, all round the player. Just before each picture, those in front of the eyes are moved to the head of their list
   * and only they are drawn. half is the widest angle the eyes reach from straight ahead; anything past a quarter turn means all round.
   */
  face(eye: Vector3, gaze: Vector3, half: number) {
    const k = half > 1.5 ? -2 : Math.cos(half);
    for (const n in this.meshes) {
      const e = this.meshes[n], L = e.list; let i = 0, j = L.length - 1; if (j < 0) { e.seen = 0; continue; }
      while (i <= j) { if (this.ahead(L[i], eye, gaze, k)) i++; else if (!this.ahead(L[j], eye, gaze, k)) j--; else this.swap(e, i++, j--); } e.seen = i;
    }
  }
  private ahead(p: Prop, eye: Vector3, gaze: Vector3, k: number) {
    const g = p.type.geo; if (!g.boundingSphere) g.computeBoundingSphere(); const s = g.boundingSphere!, r = (s.radius + s.center.length()) * (p.size ?? 1) + Math.abs(p.type.cy), x = p.pos.x - eye.x, y = p.pos.y - eye.y, z = p.pos.z - eye.z;
    return x * gaze.x + y * gaze.y + z * gaze.z > Math.sqrt(x * x + y * y + z * z) * k - r;
  }
  private swap(e: Drawn, i: number, j: number) {
    const p = e.list[i], q = e.list[j]; e.list[i] = q; q.slot = i; e.list[j] = p; p.slot = j;
    for (const [a, n] of [[e.mesh.instanceMatrix, 16], [e.mesh.instanceColor!, 3]] as const) { const v = a.array; for (let c = 0; c < n; c++) { const t = v[i * n + c]; v[i * n + c] = v[j * n + c]; v[j * n + c] = t; } touch(a, i); touch(a, j); }
  }
  /** Takes one prop out of what is drawn: the last one of its kind moves into its place. */
  private unshow(p: Prop) {
    const e = this.meshes[p.lod], i = p.slot; p.slot = -1; if (!e || i < 0 || e.list[i] !== p) return; const q = e.list.pop()!, { instanceMatrix: m, instanceColor: k } = e.mesh, j = e.list.length; e.mesh.count = j; if (q === p) return;
    e.list[i] = q; q.slot = i; m.array.copyWithin(i * 16, j * 16, j * 16 + 16); touch(m, i); k!.array.copyWithin(i * 3, j * 3, j * 3 + 3); touch(k!, i);
  }
  /** The walk round the neighbourhood: where it was started from, and the square of cells it has got to. */
  private from = V(); private spot = 0; private kind = 0; private kinds: string[] = [];
  /**
   * Works out again which instances are drawn and which objects have bodies, based on distance. It never stops: a few cells
   * and a few kinds each frame, so that looking through seven thousand objects is not felt as a hitch twice a second. Newcomers are
   * added first and what has gone out of sight leaves only after the distant woods have moved up, so there is never a gap.
   */
  private patrol(all = false) {
    const { from: c } = this, me = this.g.player.pos, gone = this.lastRefresh.distanceTo(me), lod = this.g.perf.tier ? 1 : 0.72, R = 460 * lod, W = Math.ceil((R * 2) / CELL) + 1, frames = gone > 14 ? 10 : 28;
    if (gone > 60) { all = true; this.spot = 0; } if (this.spot === 0) c.copy(me);
    const total = W * W, a0 = Math.floor((c.x - R) / CELL), b0 = Math.floor((c.z - R) / CELL);
    if (this.spot < total) {
      const end = all ? total : Math.min(total, this.spot + Math.ceil(total / frames));
      for (; this.spot < end; this.spot++) { const s = this.cells.get(`${a0 + Math.floor(this.spot / W)},${b0 + (this.spot % W)}`); if (s) for (const p of s) if (!p.gone) this.judge(p, c, lod); }
      if (this.spot < total) return;
      this.lastRefresh.copy(c); this.kind = 0; this.kinds = Object.keys(this.meshes); this.retire(c); this.tidy(c); if (!all) return;
    }
    const end = all ? this.kinds.length : Math.min(this.kinds.length, this.kind + (frames > 10 ? 6 : 15)); for (; this.kind < end; this.kind++) this.sweep(this.meshes[this.kinds[this.kind]], c, lod);
    if (this.kind >= this.kinds.length) this.spot = 0;
  }
  /** Bodies far behind the player are given back to the solver. */
  private retire(c: Vector3) {
    for (const p of this.live) {
      if (p.held || p.burning || !p.body) continue; const d2 = (p.pos.x - c.x) ** 2 + (p.pos.z - c.z) ** 2; if (d2 < 75 * 75) continue;
      if (p.anchored || p.driven || p.body.isSleeping()) this.drop(p); else if (d2 > 230 * 230) this.putDown(p);
    }
  }
  /** Takes out what is no longer in sight and draws the bounds of a kind tight again, so one that is only behind the viewer, or out of the sun's reach, costs no draw call. */
  private sweep(e: Drawn, c: Vector3, lod: number) {
    const L = e.list; for (let i = L.length - 1; i >= 0; i--) { const p = L[i]; if (this.look(p, (p.pos.x - c.x) ** 2 + (p.pos.z - c.z) ** 2, lod) === p.lod) continue; this.unshow(p); if (!p.gone) this.judge(p, c, lod); }
    if (!e.moved || !L.length) return; e.moved = false; const b = e.mesh.boundingSphere!; b.center.set(0, 0, 0); for (const p of L) b.center.addScaledVector(p.pos, 1 / L.length); b.radius = 0; for (const p of L) this.bound(e.mesh, p);
  }
  private lastRefresh = V(1e9, 0, 0);
  private watch: IterableIterator<Prop> | null = null;
  /** One sleeping thing a frame is asked whether it still lies on something. */
  private checkOne() {
    const p = (this.watch ??= this.live.values()).next(); if (p.done) { this.watch = null; return; } const q = p.value;
    if (q.body && !q.anchored && !q.driven && !q.held && this.g.phys.hangs(q.body, Math.hypot(...q.type.half) + 0.1)) q.body.wakeUp();
  }
  update(dt: number) {
    this.checkOne(); this.beat(); for (const p of this.fresh.splice(0)) if (!p.gone) this.judge(p, this.lastRefresh, this.g.perf.tier ? 1 : 0.72); this.patrol();
    this.time += dt;
    for (const p of this.live) {
      const b = p.body!;
      if (p.burning > 0) {
        if (!p.ghost) p.burning -= dt; if (Math.random() < dt * 16) this.g.fx.dust(p.pos.clone().setY(p.pos.y + 0.6), 1, 0.9, V(0, 1.6, 0), 'metal', Math.random() < 0.5 ? 0xff8a2a : 0x2b2725, 0.85);
        if (p.burning <= 0) { this.explode(p); continue; }
      }
      if (p.type.far && p.type.vehicle && p.hp < 0.5 && !p.burning && Math.random() < dt * 4) { const f = V(0, p.type.half[1] * 0.4, -p.type.half[2] * 0.8).applyQuaternion(p.quat).add(p.pos); this.g.fx.dust(f, 1, 0.7, V(0, 1.6, 0), 'metal', p.hp < 0.25 ? 0x2b2725 : 0xb9b9b9, 0.5); }
      if (p.alarm > 0) { const was = p.alarm; p.alarm -= dt; if (Math.floor(was * 2) !== Math.floor(p.alarm * 2)) { this.g.bus.emit('power', { kind: 'alarm', p: p.pos, k: 1 }); for (const k of [-1, 1]) for (const e of [-1, 1]) this.g.glow.mote(V(k * p.type.half[0] * 0.75, 0, e * p.type.half[2]).applyQuaternion(p.quat).add(p.pos), V(), 0.3, 0.12, 0.22, 0xffc04a, 0xff7a10, 0, 0); } }
      if (p.anchored || p.driven || (b.isSleeping() && !p.held)) continue;
      const t = b.translation(), r = b.rotation();
      if (!(t.y > -8) || !Number.isFinite(t.x + t.y + t.z + r.x + r.y + r.z + r.w)) { this.remove(p); continue; } // fallen into the deep, or no longer a number
      { const y = this.g.ground.cut(t.x, t.z); if (y > -4 && t.y < y - 0.6 && !p.held) { if (!this.grounded(t.x, y, t.z)) { p.pos.set(t.x, t.y, t.z); this.putDown(p); continue; } b.setTranslation({ x: t.x, y: y + p.type.cy, z: t.z }, false); b.setLinvel({ x: 0, y: 0, z: 0 }, false); b.sleep(); } } // it slipped through the ground; where none is loaded, nothing would hold it, so it is put down for good
      p.pos.set(t.x, t.y, t.z); p.quat.set(r.x, r.y, r.z, r.w); this.place(p); this.sync(p);
    }
  }
}
const DOWN = { x: 0, y: -1, z: 0 };
/** Notes that entry i has changed, so that only it is sent and not the whole kind. Many scattered ones are joined: a hundred small transfers cost more than one. */
export function touch(a: BufferAttribute, i: number) {
  const R = a.updateRanges, n = a.itemSize, from = i * n; a.needsUpdate = true; for (const q of R) if (from >= q.start && from + n <= q.start + q.count) return;
  if (R.length > 15) { let lo = from, hi = from + n; for (const q of R) { lo = Math.min(lo, q.start); hi = Math.max(hi, q.start + q.count); } a.clearUpdateRanges(); a.addUpdateRange(lo, hi - lo); } else a.addUpdateRange(from, n);
}
/** More rounds for the solver wherever something heavy lies in the heap. With the usual three, a pile of cars that lands makes speed out of nothing: a car could jump up at 13 m/s. */
const HEAVY = 5;
/** Stands for being flattened by something enormous. */
const FLAT: Dent = { p: V(), dir: V(), r: -1, depth: 0 };
