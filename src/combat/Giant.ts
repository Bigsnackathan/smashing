import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { UP, V, clamp, damp, smooth, wrapAngle } from '../core/util';
import { G } from '../physics/PhysicsSystem';
import type { Prop } from '../city/PropSystem';
import type { Structure } from '../destruction/Structure';
import { GIANT as L } from '../city/GiantModels';
import type { Unit } from './Military';

const STAND = L.thigh + L.shin - 0.45, X = V(1, 0, 0), mat = new Matrix4();
/** Turns a limb whose model hangs along -Y so that it runs from a to b, with its front (-Z) near `front`. */
function along(a: Vector3, b: Vector3, front: Vector3) { const y = a.clone().sub(b).normalize(), z = front.clone().negate(), x = y.clone().cross(z).normalize(); z.crossVectors(x, y); return new Quaternion().setFromRotationMatrix(mat.makeBasis(x, y, z)); }
const put = (p: Prop, at: Vector3, q: Quaternion) => { p.quat.copy(q); p.pos.set(0, p.type.cy, 0).applyQuaternion(q).add(at); };

/** A hand or a foot: where it is, and the step it is taking. */
interface Tip { p: Vector3; from: Vector3; to: Vector3; t: number; hold: boolean }
type Act = '' | 'rise' | 'roar' | 'slam' | 'sweep' | 'stomp' | 'fetch' | 'throw' | 'goto' | 'climb' | 'top' | 'perch' | 'leap' | 'fall';
/** Plates of rock over the limbs: which part (-1 the body), where, and which way they face. */
const PLATES: [number, number, number, number, number, number, number][] = [
  [-1, -1.35, 4.35, -1.95, 0.1, 0.25, 0.1], [-1, 1.35, 4.3, -1.95, 0.1, -0.25, -0.2], [-1, 0, 2.1, -1.5, 0.05, 0, 0.05], [-1, -1.5, 3.6, 2.0, 0, 2.9, 0.1], [-1, 1.5, 3.4, 2.0, 0, 3.4, -0.1], [-1, 0.2, 5.5, 2.25, -0.25, 3.14, 0.2], [-1, -2.75, 6.95, 0.1, 1.2, 0.3, 0], [-1, 2.75, 6.95, 0.1, 1.2, -0.3, 0],
  [4, -0.95, -1.7, 0, 0, 1.5, 0.1], [5, 0.95, -1.7, 0, 0, -1.5, -0.1], [6, -1.15, -1.9, 0, 0, 1.55, 0.2], [7, 1.15, -1.9, 0, 0, -1.55, -0.2], [0, 0, -1.6, -1.0, 0.05, 0.1, 1.5], [1, 0, -1.6, -1.0, 0.05, -0.1, 1.6], [2, 0, -1.4, -1.0, 0, 0.1, 1.5], [3, 0, -1.4, -1.0, 0, -0.1, 1.6],
];
const PLATE_AT = PLATES.map(([of, x, y, z, rx, ry, rz]) => ({ of, p: V(x, y, z), q: new Quaternion().setFromEuler(new Euler(rx, ry, rz)) }));

/**
 * A giant of split rock, as tall as a five storey house. It wades through buildings, climbs the ones that carry it, throws what is parked
 * in the street, and is made of twenty-five separate pieces: plates come off first, then arms and legs, and it fights on with
 * whatever is left, crawling if it has to.
 */
export class Giant {
  /** thighs, shins, upper arms, forearms (left first), head, and then the plates. */
  readonly parts: Prop[] = []; act: Act = 'rise'; private at = 0;
  private hip: Vector3; private vel = V(); private lean = 0.15; private roll = 0; private tips: Tip[] = []; private mark = V(); private done = 0; stagger = 0; private total = 0; private next = 0; private twist = 0;
  private lost = Array<boolean>(9).fill(false); private hand = 1; private load: Prop | null = null; private want: Prop | null = null; private since = 0; private climbs = 6; /** Throws since it last came close, and for how long it has been coming. */ private lobs = 0; private stride = 0;
  /** The wall it is on: the building, the way out of it, and the spot on it. */
  private wall: { s: Structure; n: Vector3; u: Vector3; o: Vector3 } | null = null; private roofY = 0;
  private look = new Quaternion(); private Q = new Quaternion();

  constructor(private g: Game, readonly u: Unit) {
    const { x, z } = u.body.pos, y = g.ground.heightAt(x, z), add = (n: string, armor: number) => { const p = g.props.spawn(n, x, y - 14, z); p.driven = true; p.armor = armor; this.parts.push(p); };
    for (const [n, a] of [['giantlimb', 520000], ['giantlimb', 520000], ['giantshin', 520000], ['giantshin', 520000], ['giantlimb', 480000], ['giantlimb', 480000], ['giantfist', 560000], ['giantfist', 560000], ['gianthead', 800000]] as const) add(n, a);
    for (let i = 0; i < PLATES.length; i++) add('giantslab', 95000);
    this.hip = V(x, y - 13, z); const to = g.player.pos.clone().sub(this.hip); u.yaw = u.aim = Math.atan2(-to.x, -to.z); const r = V(Math.cos(u.yaw), 0, -Math.sin(u.yaw));
    for (let i = 0; i < 4; i++) { const p = this.hip.clone().addScaledVector(r, (i % 2 ? 1 : -1) * (i < 2 ? 1.6 : 4)); p.y = y; this.tips.push({ p, from: p.clone(), to: p.clone(), t: 1, hold: false }); }
    this.total = this.armor; g.ground.crater(V(x, y, z), 6, 0.8); for (let k = 0; k < 7; k++) g.ground.fissure(V(x, y, z), V(Math.cos(k * 0.9), 0, Math.sin(k * 0.9)), 15, 1.1); g.bus.emit('power', { kind: 'giantRise', p: V(x, y, z), k: 1 }); this.pose(g.player.pos, 0);
  }
  private get armor() { let a = Math.max(0, this.u.body.armor); for (const p of this.parts) if (p.driven) a += Math.max(0, p.armor); return a; }
  private leg(i: number) { return this.parts[i].driven && this.parts[2 + i].driven; }
  private arm(i: number) { return this.parts[4 + i].driven && this.parts[6 + i].driven; }
  private get legs() { return +this.leg(0) + +this.leg(1); }
  private get arms() { return +this.arm(0) + +this.arm(1); }
  /** Something that can still move is still a danger. */
  get whole() { return this.legs + this.arms > 0; }
  /** High on a wall or a roof. */
  get up() { return this.act === 'climb' || this.act === 'top' || this.act === 'perch'; }
  private go(a: Act) { if (a === 'throw') this.lobs++; this.act = a; this.at = 0; this.done = 0; }
  private toast(text: string, sub?: string) { this.g.bus.emit('toast', { text, sub }); }

  /** Things that hang on something that has gone fall with it. */
  private shed() {
    const { g, parts: P } = this, names = ['LEG', 'LEG', 'LEG', 'LEG', 'ARM', 'ARM', 'ARM', 'ARM', 'HEAD'];
    for (let i = 0; i < 9; i++) if (!this.lost[i] && !P[i].driven) {
      this.lost[i] = true; const at = P[i].gone ? this.hip.clone() : P[i].pos.clone(); if (i < 2 || i === 4 || i === 5) this.cut(P[i + 2]); PLATE_AT.forEach((q, k) => { if (q.of === i || (q.of === i + 2 && (i < 2 || i === 4 || i === 5))) this.cut(P[9 + k]); });
      this.release(false); this.drop(); this.stagger = 1.9; g.fx.explosion(at, 2.6); g.fx.chips(at, V(0, 5, 0), 26, 0.3, 'concrete', 1.4); g.fx.dust(at, 8, 2.4, V(0, 1, 0), 'concrete'); g.glow.burst(at, 26, 11, 0.12, 0.9, 0xffc27a, 0xff4a12); g.bus.emit('power', { kind: 'giantBreak', p: at, k: 1 }); g.haptics.pulse('both', 0.7, 140);
      if (!(i === 2 && this.lost[0]) && !(i === 3 && this.lost[1]) && !(i === 6 && this.lost[4]) && !(i === 7 && this.lost[5])) this.toast(`${names[i]} BROKEN OFF`, i === 8 ? 'It cannot see where you are' : i < 4 ? 'It drags itself on' : undefined);
    }
  }
  private cut(p: Prop) { if (!p.driven || p.gone) return; const d = p.pos.clone().sub(this.hip).setY(0).normalize(); this.g.props.loosen(p).setLinvel({ x: d.x * 3, y: 2, z: d.z * 3 }, true); }
  private release(thrown: boolean) { const q = this.load; this.load = null; this.want = null; if (q && !q.gone && !thrown && q.driven) this.g.props.loosen(q); }
  /** Whatever it was holding on to, it lets go. */
  private drop() { if (this.up || this.act === 'leap') { this.go('fall'); this.vel.set(0, 0, 0); if (this.wall) this.vel.addScaledVector(this.wall.n, 4); } else if (this.act !== 'fall' && this.act !== 'rise') this.go(''); this.wall = null; }
  /** Something this heavy came down here. */
  private land(q: Vector3, r: number, k: number, hole = r * 0.45) {
    const { g } = this, l = q.distanceTo(g.player.pos); g.shock(q, r, k, 'land', false); if (q.y - g.ground.heightAt(q.x, q.z) < 2) { g.ground.crater(q.clone(), hole, 0.8); for (let i = 0; i < 5; i++) g.ground.fissure(q, V(Math.cos(i * 1.26 + this.u.yaw), 0, Math.sin(i * 1.26 + this.u.yaw)), r * 1.5, 0.8); }
    g.fx.dust(q, 16, 3.6, V(0, 0.8, 0), 'asphalt'); g.fx.ring(q, r * 1.7, 0.5); g.fx.chips(q, V(0, 9, 0), 18, 0.25, 'asphalt', 2); g.destruct.strike(q.clone().setY(q.y + 1), V(0, -1, 0), 1500000, false, 2.8); g.bus.emit('power', { kind: 'giantLand', p: q.clone(), k: Math.min(1, r / 10) });
    if (l < 80) { g.haptics.pulse('both', 1 - l / 90, 200); g.player.shake = Math.max(g.player.shake, 1.4 * (1 - l / 80)); } if (l < r * 0.85 && g.player.pos.y - q.y < 3) g.combat.shove(g.player.pos.clone().sub(q).setY(0).normalize().multiplyScalar(15 / (1 + g.scaling.power)).setY(8)); g.combat.awe(q, 40, 0.6);
  }

  update(dt: number, mid: Vector3) {
    const { g, u, parts: P } = this, { player: p } = g; if (dt <= 0) { this.pose(mid, 0); return; }
    this.shed(); const now = this.armor; this.stagger = Math.max(0, this.stagger - dt); if (this.total - now > (this.up ? 260000 : 420000) && this.stagger <= 0) { this.stagger = 1.3; this.release(false); this.drop(); u.cool = Math.max(u.cool, 0.6); g.bus.emit('power', { kind: 'giantHurt', p: this.head(), k: 0.7 }); this.total = now; } this.total += (now - this.total) * damp(0.6, dt);
    const blind = this.lost[8], aim = blind ? p.pos.clone().add(V(Math.sin(u.t * 0.9) * 9, 0, Math.cos(u.t * 0.7) * 9)) : p.pos, to = aim.clone().sub(this.hip).setY(0), d = to.length(), bear = Math.atan2(-to.x, -to.z), calm = p.downed > 0 || !!u.leaving, floor = g.ground.heightAt(this.hip.x, this.hip.z);
    this.at += dt; this.since += dt; const f = V(-Math.sin(u.yaw), 0, -Math.cos(u.yaw)), r = V(-f.z, 0, f.x); let go = 0, face = u.leaving ? bear + Math.PI : bear, turn = this.legs === 2 ? 1 : 0.6, free = true;
    const legs = this.legs, tall = legs === 2 ? STAND : legs === 1 ? 4.3 : 2.4; let high = tall, lean = legs === 2 ? 0.16 : legs === 1 ? 0.62 : 1.12;
    // ---- what to do next
    if (this.act === '' && !calm && this.stagger <= 0 && u.cool <= 0) this.choose(d, mid.y - floor, floor);
    if (calm && !['', 'rise', 'fall', 'leap', 'climb', 'top', 'perch'].includes(this.act)) { this.release(false); this.go(''); }
    if (calm && this.up && this.at > 3) { this.go('leap'); this.mark.copy(this.hip).addScaledVector(f, 14); this.mark.y = g.ground.heightAt(this.mark.x, this.mark.z); }
    if (this.stagger > 0) { go = this.act === 'fall' ? 0 : -1; lean -= 0.3 * Math.sin(Math.min(1, this.stagger) * Math.PI); } else if (this.act === '') go = u.leaving ? 6 : d > 34 ? 6.4 : d > 11 ? 4 : d < 6 ? -2 : 0;
    if (legs < 2) go *= legs ? 0.5 : 0.36;

    // ---- the acts
    const T = this.at;
    if (this.act === 'rise') { free = false; const k = smooth(0.3, 3.1, T); this.hip.y = floor - 13 + (13 + STAND) * k; lean = 0.7 - 0.5 * k; if (Math.random() < dt * 26) { const a = Math.random() * 6.28; g.fx.dust(V(this.hip.x + Math.cos(a) * 4, floor + 0.4, this.hip.z + Math.sin(a) * 4), 2, 2.4, V(0, 2.4, 0), 'asphalt'); g.fx.chips(V(this.hip.x + Math.cos(a) * 3, floor + 1, this.hip.z + Math.sin(a) * 3), V(0, 7, 0), 3, 0.25, 'asphalt', 1); } if (T > 3.2) { this.go('roar'); } }
    else if (this.act === 'roar') { go = 0; lean = T < 0.5 ? 0.35 : -0.12; if (T > 0.5 && !this.done) { this.done = 1; this.roar(); } if (T > 2.1) { this.go(''); u.cool = 0.8; } }
    else if (this.act === 'slam' || this.act === 'stomp') {
      const slam = this.act === 'slam', hit = slam ? 1.25 : 1.1, reach = legs === 2 ? 9 : 7; go = 0; if (T < hit - 0.3) this.mark.copy(aim).addScaledVector(p.vel, 0.15); else turn = 0; const m = this.mark.clone().sub(this.hip).setY(0), far = slam ? reach : 5; if (m.length() > far) this.mark.copy(this.hip).addScaledVector(m.normalize(), far); this.mark.y = g.ground.heightAt(this.mark.x, this.mark.z); const R = slam ? 7 : 6; if (T < hit) this.warn(this.mark, R);
      lean += slam ? (T < hit - 0.2 ? -0.42 * smooth(0, 0.7, T) : 0.62 * smooth(hit + 0.9, hit + 0.1, T)) : -0.1; if (slam && T > hit - 0.1) high -= 1.7 * smooth(hit + 0.9, hit, T);
      if (T > hit && !this.done) { this.done = 1; this.land(this.mark, R, 6); } if (T > hit + 1.1) { this.go(''); u.cool = 1.1 + Math.random(); }
    } else if (this.act === 'sweep') { go = 0; turn = T < 0.7 ? 1 : 0; this.twist = T < 0.75 ? 0.75 * smooth(0, 0.7, T) * (this.hand ? -1 : 1) : (0.75 - 1.7 * smooth(0.75, 1.15, T)) * (this.hand ? -1 : 1); lean += 0.28; high -= 1.3; if (T > 0.78 && T < 1.2) this.rake(f, r, floor); if (T > 1.9) { this.go(''); u.cool = 0.9 + Math.random(); } }
    else if (this.act === 'fetch') { // walk to the car it picked out
      const q = this.want, to2 = q ? q.pos.clone().sub(this.hip).setY(0) : null; if (!q || q.gone || q.held || q.driven && !q.type.vehicle || T > 6) { this.want = null; this.go(''); u.cool = 0.4; } else { face = Math.atan2(-to2!.x, -to2!.z); const l = to2!.length(); go = l > 7 ? 6 : l < 3 ? -2 : 0; if (l <= 7.2 && Math.abs(wrapAngle(face - u.yaw)) < 0.5) this.go('throw'); } }
    else if (this.act === 'throw') this.lob(T, aim, mid, floor, (a, b) => { lean += a; high -= b; }), go = 0;
    else if (this.act === 'goto') { const w = this.wall!, stand = w.o.clone().addScaledVector(w.n, 3.4), q = stand.sub(this.hip).setY(0), l = q.length(); if (T > 11 || w.s.top * w.s.spec.fh < 9 || w.s.failing > 0) { this.wall = null; this.go(''); } else if (l < 1.8) this.grip(); else { face = l > 5 ? Math.atan2(-q.x, -q.z) : Math.atan2(w.n.x, w.n.z); this.vel.lerp(q.divideScalar(l).multiplyScalar(6.4), damp(3, dt)); this.walk(dt, floor, null); free = false; this.stand(dt, high); } }
    else if (this.act === 'climb') { free = false; lean = 0.12; face = this.scale(dt); }
    else if (this.act === 'top') { free = false; const w = this.wall!, k = smooth(0, 1.2, T), a = V(w.o.x, 0, w.o.z), deep = Math.min(4.5, Math.abs(w.n.x) > 0.5 ? w.s.w / 2 : w.s.d / 2); this.hip.set(a.x, 0, a.z).addScaledVector(w.n, 2.3 + (-deep - 2.3) * k).setY(this.roofY - 1 + (STAND + 0.6) * Math.min(1, k * 1.2)); lean = 0.6 * (1 - k); face = Math.atan2(w.n.x, w.n.z); this.tips.forEach((q, i) => { if (i < 2 && T > 0.35 + i * 0.3) q.p.lerp(this.hip.clone().addScaledVector(r, i ? 1.7 : -1.7).setY(this.roofY), damp(12, dt)); }); if (T > 1.3) { this.go('perch'); g.bus.emit('impact', { p: this.hip.clone().setY(this.roofY), energy: 200000, material: 'concrete', byPlayer: false }); } }
    else if (this.act === 'perch') { free = false; this.hip.y += (this.roofY + STAND - this.hip.y) * damp(6, dt); lean = T < 1.7 ? -0.12 : 0.3; if (T > 0.5 && !this.done) { this.done = 1; this.roar(); } if (T < 2.4) { this.mark.copy(aim).addScaledVector(p.vel, 0.4); const m = this.mark.clone().sub(this.hip).setY(0); if (m.length() > 46) this.mark.copy(this.hip).addScaledVector(m.normalize(), 46); this.mark.y = g.ground.heightAt(this.mark.x, this.mark.z); } if (T > 1.4) { this.warn(this.mark, 10); high = 0; this.hip.y -= dt * 3; } if (T > 2.7) { g.destruct.strike(this.hip.clone().setY(this.roofY), V(0, -1, 0), 900000, false, 2.4); this.go('leap'); } if (this.gone()) this.drop(); }
    else if (this.act === 'leap') { free = false; if (!this.done) { this.done = 1; const t = clamp(this.hip.distanceTo(this.mark) / 22, 1.1, 1.9); this.next = t; this.vel.copy(this.mark).setY(this.mark.y + 5).sub(this.hip).divideScalar(t); this.vel.y += (g.phys.gravity * t) / 2; g.bus.emit('power', { kind: 'giantLeap', p: this.hip.clone(), k: 1 }); } this.warn(this.mark, 10); lean = 0.35; this.air(dt, 10, 8); }
    else if (this.act === 'fall') { free = false; lean = -0.5; this.air(dt, 8, 5); }

    // ---- the body
    u.yaw += clamp(wrapAngle(face - u.yaw), -1.25 * dt, 1.25 * dt) * (this.act === 'climb' || this.act === 'top' ? 2.4 : this.act === 'rise' || this.act === 'leap' || this.act === 'fall' ? 0 : turn);
    if (this.act !== 'sweep') this.twist += (0 - this.twist) * damp(4, dt); this.lean += (lean - this.lean) * damp(this.act === 'slam' && T > 1.05 && T < 1.5 ? 16 : 4.5, dt);
    if (free) { this.vel.lerp(f.clone().multiplyScalar(go), damp(2, dt)); this.walk(dt, floor, f); this.stand(dt, high); }
    const hurt = 1 - clamp(u.body.armor / 2200000, 0, 1); if (Math.random() < dt * (1.5 + 12 * hurt)) { const q = this.hip.clone().add(V((Math.random() - 0.5) * 3, 1 + Math.random() * 5, (Math.random() - 0.5) * 3)); g.glow.mote(q, V(0, 1.4 + Math.random(), 0), 0.9, 0.1, 1.4, 0xffc27a, 0xff4a12, 0, 0); if (Math.random() < hurt) g.fx.dust(q, 1, 1.6, V(0, 2.2, 0), 'asphalt', 0x26221f, 0.55); }
    this.hands(dt, f, r, mid, floor); this.pose(mid, dt); u.vel.copy(this.vel); void P;
  }

  private choose(d: number, dy: number, floor: number) {
    const { g } = this, { player: p } = g, any = this.arms > 0, roll = Math.random(); this.hand = this.arm(1) && (!this.arm(0) || Math.random() < 0.5) ? 1 : 0; this.climbs--;
    // He is up on a building, or it has been a while: up it goes
    if (this.legs === 2 && this.arms === 2 && (this.climbs <= 0 || (dy > 8 && this.climbs < 4))) { this.climbs = 5; if (this.tower(dy > 8 ? p.pos : this.hip)) { this.go('goto'); return; } }
    if (d < 12.5) this.lobs = 0;
    if (d < 6.5 && this.legs === 2 && roll < 0.35 && dy < 5) this.go('stomp'); else if (d < 12.5 && dy < 9 && any) this.go(roll < 0.6 ? 'slam' : 'sweep');
    else if (this.lobs >= 2 && (this.stride += 0.5) < 9) this.u.cool = 0.5; // enough thrown: with cars all around it used to stand off for ever. Now it comes for him, and only picks up the next one if it cannot get there
    else if (any && d < 95) { if (this.stride) this.lobs = this.stride = 0; this.lobs += 0.34; let best: Prop | null = null, b = 1e9; for (const q of g.props.near(this.hip, 24)) if (q.type.vehicle && !q.held && !q.anchored && q.type.mass > 700 && q.type.mass < 12000 && q.name !== 'helicopter' && !g.military.units.some((u) => u.body === q) && q.pos.y - floor < 4) { const l = q.pos.distanceTo(this.hip) + (q.pos.distanceTo(p.pos) < 6 ? 30 : 0); if (l < b) { b = l; best = q; } } this.want = best; this.go(best ? 'fetch' : 'throw'); }
    else this.u.cool = 0.5;
  }
  /** Picks a building that is worth climbing and will hold. */
  private tower(near: Vector3) {
    let best: Structure | null = null, b = 60; for (const s of this.g.destruct.near(near, 45)) { const h = s.top * s.spec.fh, l = Math.hypot(s.spec.x - near.x, s.spec.z - near.z) - h * 0.3; if (s.spec.kind !== 'building' || s.spec.y !== 0 || s.gableH || s.spec.skeleton || s.failing > 0 || h < 12 || h > 46 || Math.min(s.w, s.d) < 9 || l > b) continue; b = l; best = s; }
    if (!best) return false; const s = best, x = this.hip.x - s.spec.x, z = this.hip.z - s.spec.z, side = Math.abs(x) - s.w / 2 > Math.abs(z) - s.d / 2, n = side ? V(Math.sign(x) || 1, 0, 0) : V(0, 0, Math.sign(z) || 1), a = V(-n.z, 0, n.x), room = (side ? s.d : s.w) / 2 - 3;
    const o = V(s.spec.x, 0, s.spec.z).addScaledVector(n, side ? s.w / 2 : s.d / 2).addScaledVector(a, clamp(side ? z * a.z : x * a.x, -Math.max(0, room), Math.max(0, room))); this.g.destruct.activate(s); this.wall = { s, n, u: a, o }; return true;
  }
  private gone() { const s = this.wall?.s; return !s || s.failing > 0 || s.spec.y + s.top * s.spec.fh < this.roofY - 1; }
  private grip() { const w = this.wall!; this.go('climb'); this.next = 0; this.roofY = w.s.spec.y + w.s.top * w.s.spec.fh; this.vel.set(0, 0, 0); for (const q of this.tips) { q.from.copy(q.p); q.to.copy(q.p); q.t = 1; q.hold = false; } }
  /** Hand over hand up a wall, every hold punched into it. Returns the way it faces. */
  private scale(dt: number) {
    const { g } = this, w = this.wall!, order = [2, 1, 3, 0]; if (this.gone()) { this.drop(); return this.u.yaw; }
    const at = w.o.clone().addScaledVector(w.n, 2.35), moving = this.tips.find((q) => q.t < 1); this.hip.x += (at.x - this.hip.x) * damp(5, dt); this.hip.z += (at.z - this.hip.z) * damp(5, dt); const held = this.tips.filter((q) => q.hold).length; this.hip.y += (held > 1 ? 3.6 : 1.2) * dt * (moving ? 1.15 : 0.5);
    if (!moving) { const i = order[this.next++ % 4], q = this.tips[i], hand = i > 1; q.from.copy(q.p); q.to.copy(w.o).addScaledVector(w.u, (i % 2 ? 1 : -1) * (hand ? 2.7 : 1.8) * (w.u.x * Math.cos(this.u.yaw) - w.u.z * Math.sin(this.u.yaw) > 0 ? 1 : -1)).addScaledVector(w.n, hand ? 0.1 : 0.5).setY(Math.max(1.2, this.hip.y + (hand ? 9.4 : -3.2) + Math.random() * 0.6)); q.to.y = Math.min(q.to.y, this.roofY + 0.2); q.t = 0; q.hold = false; }
    this.tips.forEach((q, i) => { if (q.t >= 1) return; q.t = Math.min(1, q.t + dt / 0.36); q.p.lerpVectors(q.from, q.to, smooth(0, 1, q.t)).addScaledVector(w.n, Math.sin(q.t * Math.PI) * 1.5); if (q.t >= 1) { q.hold = true; g.destruct.damage(w.s, q.to.clone().addScaledVector(w.n, -0.2), w.n.clone().negate(), i > 1 ? 1.25 : 0.95, false); g.fx.dust(q.to, 3, 1.6, w.n.clone(), 'concrete'); g.bus.emit('impact', { p: q.to.clone(), energy: 90000, material: 'concrete', byPlayer: false }); } });
    if (this.hip.y > this.roofY - 1.2) this.go('top'); return Math.atan2(w.n.x, w.n.z);
  }
  /** In the air, until something catches it. */
  private air(dt: number, r: number, k: number) {
    const { g } = this, stand = this.legs === 2 ? STAND : 4; this.vel.y -= g.phys.gravity * dt; this.hip.addScaledVector(this.vel, dt); this.tips.forEach((q, i) => { if (i < 2) q.p.lerp(this.hip.clone().add(V(Math.cos(this.u.yaw) * (i ? 1.6 : -1.6), -5.6, -Math.sin(this.u.yaw) * (i ? 1.6 : -1.6))), damp(9, dt)); q.t = 1; });
    const low = g.ground.heightAt(this.hip.x, this.hip.z); if (this.hip.y > low + stand * 0.62 || this.vel.y > 0) return; const fell = this.act === 'fall', at = V(this.hip.x, low, this.hip.z), sp = -this.vel.y; this.hip.y = low + stand * 0.62; this.vel.set(0, 0, 0); this.wall = null; this.go(''); this.u.cool = fell ? 1.6 : 1.2; this.stagger = fell ? 2.4 : 0.7;
    this.tips.forEach((q, i) => { if (i < 2) q.p.y = low; }); if (fell && sp < 5) return; this.land(at, r, k); if (fell) { this.u.body.armor -= Math.min(420000, sp * 16000); this.total = this.armor; g.bus.emit('power', { kind: 'giantHurt', p: at, k: 1 }); if (sp > 9) this.toast('KNOCKED IT DOWN'); }
  }
  /** One step at a time, each of them felt streets away; what is in the way goes. */
  private walk(dt: number, floor: number, f: Vector3 | null) {
    const { g, u } = this, { player: p, haptics } = g, r = V(Math.cos(u.yaw), 0, -Math.sin(u.yaw)), sp = Math.hypot(this.vel.x, this.vel.z), legs = this.legs;
    if (sp > 0.6) { const v = this.vel.clone().setY(0).divideScalar(sp); for (const y of [2.6, 7.5]) { const o = V(this.hip.x, floor + y, this.hip.z), h = g.phys.ray(o, v, 3.8, G.STATIC); if (h?.owner?.type === 'structure' && h.owner.ref !== this.wall?.s) { g.destruct.strike(o.addScaledVector(v, h.t), v, 1100000, false, 3); this.vel.multiplyScalar(1 - Math.min(0.9, dt * 3)); } } }
    this.hip.x += this.vel.x * dt; this.hip.z += this.vel.z * dt; void f;
    // With legs gone the arms do the walking
    const use = legs === 2 ? [0, 1] : legs === 1 ? [this.leg(0) ? 0 : 1, 2, 3] : [2, 3], live = use.filter((i) => i < 2 || this.arm(i - 2)), busy = live.some((i) => this.tips[i].t < 1), arming = this.act === 'slam' || this.act === 'sweep' || this.act === 'throw' || this.act === 'roar';
    const home = (i: number) => V(this.hip.x, 0, this.hip.z).addScaledVector(r, (i % 2 ? 1 : -1) * (i < 2 ? 1.75 : 3.6)).addScaledVector(V(-Math.sin(u.yaw), 0, -Math.cos(u.yaw)), i < 2 ? 0 : legs ? 5 : 6.5).addScaledVector(this.vel, i < 2 ? 0.42 : 0.3); let far = 1.7, pick = -1;
    for (const i of live) {
      const q = this.tips[i]; if (i > 1 && arming) { q.t = 1; continue; } if (i < 2 && this.act === 'stomp' && i === this.hand) { const m = this.at < 0.75 ? this.mark.clone().lerp(this.hip, 0.45).setY(floor + 4.6 * smooth(0, 0.6, this.at)) : this.mark; q.p.lerp(m, damp(this.at < 0.8 ? 7 : 26, dt)); q.t = 1; continue; }
      if (q.t < 1) {
        q.t = Math.min(1, q.t + dt / (i < 2 ? 0.6 : 0.5)); q.p.lerpVectors(q.from, q.to, smooth(0, 1, q.t)); q.p.y += Math.sin(q.t * Math.PI) * (i < 2 ? 1.8 : 2.4);
        if (q.t >= 1) { q.p.copy(q.to); const l = q.p.distanceTo(p.pos); g.bus.emit('power', { kind: 'giantStep', p: q.p.clone(), k: clamp(sp / 6, 0.4, 1) }); g.fx.dust(q.p, 5, 2.4, V(0, 0.5, 0), 'asphalt'); if (l < 70) { haptics.pulse('both', 0.55 * (1 - l / 70), 90); p.shake = Math.max(p.shake, 0.7 * (1 - l / 70)); } for (const o of g.props.near(q.p, 2.6)) if (!o.type.limb && !o.held && o !== this.load) g.props.crush(o, 14); g.combat.blast(q.p, 3.4, 5); if (Math.random() < 0.6) g.ground.crater(q.p.clone(), 1.7, 0.16); }
      } else if (!busy) { const e = home(i).sub(q.p).setY(0).length(); if (e > far) { far = e; pick = i; } }
    }
    if (pick >= 0) { const q = this.tips[pick], h = home(pick); q.from.copy(q.p); q.to.copy(h).setY(g.ground.heightAt(h.x, h.z)); q.t = 0; }
  }
  private stand(dt: number, high: number) { const a = this.leg(0) ? this.tips[0].p.y : 1e9, b = this.leg(1) ? this.tips[1].p.y : 1e9, low = Math.min(a, b, this.g.ground.heightAt(this.hip.x, this.hip.z) + 3); this.hip.y += (low + high + (this.tips[0].t < 1 || this.tips[1].t < 1 ? 0.22 : 0) - this.hip.y) * damp(this.act === 'slam' ? 9 : 5, dt); }
  /** Fire along the edge of the place where it is about to land. */
  private warn(q: Vector3, r: number) { for (let k = 0; k < 3; k++) { const a = Math.random() * 6.283; this.g.glow.mote(q.clone().add(V(Math.cos(a) * r * 0.8, 0.3, Math.sin(a) * r * 0.8)), V(0, 0.7, 0), 0.45, 0.07, 0.35, 0xffb07a, 0xff2a0a, 0, 0); } }
  head() { return V(0, L.neck + 0.8, -1.4).applyQuaternion(this.Q).add(this.hip); }
  private roar() { const { g } = this, m = this.head(), l = m.distanceTo(g.player.pos); g.bus.emit('power', { kind: 'giantRoar', p: m, k: 1 }); g.glow.burst(m, 22, 9, 0.1, 0.8, 0xffc27a, 0xff4a12); g.destruct.shatterGlass(m, 26, 26); if (l < 60) g.haptics.pulse('both', 0.6 * (1 - l / 60), 700); for (const n of g.combat.npcs) if (!n.hostile && n.pos.distanceTo(this.hip) < 70) { g.combat.alarm(n.pos, 5); } }
  /** An arm as long as a bus, swept along the street. */
  private rake(f: Vector3, r: Vector3, floor: number) {
    const { g } = this, { player: p } = g, w = this.tips[2 + this.hand].p, dir = r.clone().multiplyScalar(this.hand ? -1 : 1).addScaledVector(f, 0.35).normalize(); if (Math.random() < 0.5) g.fx.dust(w, 2, 2, dir.clone().multiplyScalar(4), 'asphalt');
    for (const q of g.props.near(w, 3.6)) if (!q.type.limb && !q.held && q.pos.y - floor < 6 && q.type.mass < 14000 && !(q.anchored && q.type.anchor > 80000)) { const b = g.props.loosen(q, dir, 40000), k = clamp(3200 / q.type.mass, 0.5, 1.4); b.setLinvel({ x: dir.x * 19 * k, y: 7 * k, z: dir.z * 19 * k }, true); b.setAngvel({ x: 3, y: 4, z: -3 }, true); }
    for (const n of [...g.combat.npcs]) if (!n.down && n.pos.distanceTo(w) < 4.2) g.combat.knock(n, dir.clone().multiplyScalar(15).setY(7)); g.destruct.strike(w.clone(), dir, 500000, false, 2);
    if (!this.done && Math.hypot(w.x - p.pos.x, w.z - p.pos.z) < 2.6 + g.scaling.radius && Math.abs(p.pos.y + g.scaling.height / 2 - w.y) < 2.6 + g.scaling.height / 2) { this.done = 1; p.hurt(30, dir.clone().negate()); g.combat.shove(dir.clone().multiplyScalar(18 / (1 + g.scaling.power)).setY(7)); g.bus.emit('power', { kind: 'giantLand', p: p.pos.clone(), k: 0.5 }); }
  }
  /** Picks up what it came for, or a piece of the road, and throws it at him. */
  private lob(T: number, aim: Vector3, mid: Vector3, floor: number, bend: (lean: number, low: number) => void) {
    const { g } = this, tip = this.tips[2 + this.hand].p; if (!this.arm(this.hand)) { this.release(false); this.go(''); return; }
    if (T < 0.75) { bend(0.75 * smooth(0, 0.5, T), 2.6 * smooth(0, 0.5, T)); const q = this.want; if (q && (q.gone || q.held)) this.want = null; else if (!q && T < 0.1) { const f = V(-Math.sin(this.u.yaw), 0, -Math.cos(this.u.yaw)); this.mark.copy(this.hip).addScaledVector(f, 5.5).setY(floor); } }
    if (T >= 0.7 && !this.load && this.done === 0) {
      this.done = 1; let q = this.want; if (!q) { q = g.props.spawn('boulder', tip.x, tip.y - 1, tip.z, 0, 1); g.ground.crater(V(tip.x, floor, tip.z), 2.2, 0.7); g.fx.dust(tip, 6, 2, V(0, 1, 0), 'asphalt'); }
      if (q.driven) g.props.bail(q); g.props.loosen(q); q.body && g.phys.removeBody(q.body); q.body = null; g.props.live.delete(q); q.driven = true; q.thrownByPlayer = false; this.load = q; this.want = null; g.bus.emit('vehicleHit', { p: q.pos.clone(), energy: 30000 }); g.haptics.pulse('both', 0.2, 60);
    }
    const q = this.load; if (q && (q.gone || !q.driven || q.held)) { this.load = null; this.go(''); this.u.cool = 0.8; return; } // shot or snatched out of its hand
    if (q) { bend(T < 1.7 ? -0.25 : 0.4, 0); const a = tip.clone().add(V(0, 0.4 + q.type.half[1], 0)); q.pos.lerp(a, T < 0.95 ? 0.35 : 1); q.quat.slerp(new Quaternion().setFromEuler(new Euler(0.4, this.u.yaw + 1.2, 0.5)), 0.12); if (q.body) { q.body.setNextKinematicTranslation(q.pos); q.body.setNextKinematicRotation(q.quat); } g.props.relocate(q); }
    if (T > 1.95 && q) {
      this.load = null; const b = g.props.loosen(q), to = aim.clone().setY(this.lost[8] ? mid.y : mid.y).addScaledVector(g.player.vel, 0.35), d = to.sub(q.pos), t = clamp(d.length() / 34, 0.45, 2.2); b.setLinvel({ x: d.x / t, y: d.y / t + (g.phys.gravity * t) / 2, z: d.z / t }, true); b.setAngvel({ x: 3 - Math.random() * 6, y: 2, z: 4 }, true); g.combat.missiles.push({ prop: q, age: 0, dmg: 26, r: Math.min(1.6, q.type.half[2] * 0.7) }); g.bus.emit('power', { kind: 'giantThrow', p: q.pos.clone(), k: 1 });
    }
    if (T > 2.7) { this.go(''); this.u.cool = 0.9 + Math.random() * 1.2; }
  }

  /** Where the hands want to be, when they are not holding the body up. */
  private hands(dt: number, f: Vector3, r: Vector3, mid: Vector3, floor: number) {
    if (this.act === 'climb') return; const T = this.at, crawl = this.legs < 2 && this.act !== 'fall' && this.act !== 'leap';
    for (let i = 0; i < 2; i++) {
      const tip = this.tips[2 + i], s = i ? 1 : -1, S = V(s * L.shoulder, L.up, 0).applyQuaternion(this.Q).add(this.hip), step = this.tips[1 - i].t < 1 ? 1 : 0, mine = this.hand === i; let q: Vector3 | null = null, k = 5;
      const rest = S.clone().addScaledVector(r, s * 0.9).addScaledVector(f, 1.2 + step * 2.2).add(V(0, -7.4 + step * 0.7, 0));
      if (this.act === 'slam') { const hit = 1.25; if (T < hit - 0.14) { q = S.clone().addScaledVector(r, -s * 2).addScaledVector(f, -0.8).add(V(0, 7, 0)); k = 7; } else if (T < hit + 0.6) { q = this.mark.clone().addScaledVector(r, s * 1.1).setY(this.mark.y + 0.4); k = 30; } else q = rest; }
      else if (this.act === 'sweep' && mine) { if (T < 0.75) q = S.clone().addScaledVector(r, s * 6.5).addScaledVector(f, -1.5).setY(floor + 4); else if (T < 1.25) { const a = smooth(0.75, 1.15, T); q = this.hip.clone().addScaledVector(r, s * 9.5 * (1 - 2 * a)).addScaledVector(f, 9.5 * Math.sin(Math.PI * clamp(a, 0.12, 0.88))).setY(floor + 1.5); k = 24; } }
      else if (this.act === 'throw' && mine) { const at = this.load ?? this.want; if (T < 0.9) { q = (at && !this.load ? at.pos.clone() : this.load ? this.load.pos.clone() : this.mark.clone()).add(V(0, 0.5, 0)); k = 9; } else if (T < 1.75) { q = S.clone().addScaledVector(r, s * 1.4).addScaledVector(f, -2.4).add(V(0, 6.6, 0)); k = 7; } else if (T < 2.2) { q = S.clone().addScaledVector(f, 6.5).add(V(0, 4.2, 0)); k = 22; } }
      else if (this.act === 'roar' || this.act === 'perch') { const c = this.hip.clone().addScaledVector(f, 2.6).add(V(0, L.up - 1.6, 0)), beat = Math.sin(T * 13 + i * Math.PI) > 0 && T > 0.7 && T < 1.8; q = this.act === 'perch' && beat ? c.addScaledVector(r, s * 1.1) : S.clone().addScaledVector(r, s * 5.6).addScaledVector(f, 1).add(V(0, T > 0.5 && this.act === 'roar' ? 3.2 : -1.5, 0)); k = 11; }
      else if (this.act === 'top') { q = this.wall ? this.wall.o.clone().addScaledVector(this.wall.u, (this.tips[2 + i].to.clone().sub(this.wall.o).dot(this.wall.u))).setY(this.roofY).lerp(rest, smooth(0.6, 1.2, T)) : rest; k = 10; }
      else if (this.act === 'leap') { q = S.clone().addScaledVector(r, s * 1.5).addScaledVector(f, 1).add(V(0, this.vel.y > -8 ? 6.6 : 3, 0)); k = 6; } else if (this.act === 'fall' || this.stagger > 0.3) { q = S.clone().addScaledVector(r, s * 6).add(V(0, 2.4 * Math.sin(T * 9 + i * 2), 0)); k = 6; }
      else if (this.act === 'rise') { q = V(this.hip.x, floor + 0.3, this.hip.z).addScaledVector(r, s * 5).addScaledVector(f, 1.5).lerp(rest, smooth(2.2, 3.1, T)); k = 8; }
      if (!q) { if (crawl) continue; q = rest; } // the arms are its legs now
      tip.p.lerp(q, damp(k, dt)); tip.t = 1;
    } void mid;
  }
  private pose(mid: Vector3, dt: number) {
    const { u, parts: P } = this, Y = new Quaternion().setFromAxisAngle(UP, u.yaw), step = this.tips[0].t < 1 ? 1 : this.tips[1].t < 1 ? -1 : 0; this.roll += (step * 0.055 - this.roll) * damp(6, dt || 1e-3);
    this.Q.copy(Y).multiply(new Quaternion().setFromAxisAngle(UP, this.twist)).multiply(new Quaternion().setFromAxisAngle(X, -this.lean)).multiply(new Quaternion().setFromAxisAngle(V(0, 0, 1), this.roll)); if (u.body.driven) put(u.body, this.hip, this.Q);
    const f = V(0, 0, -1).applyQuaternion(Y), at = (x: number, y: number, z: number) => V(x, y, z).applyQuaternion(this.Q).add(this.hip);
    const two = (a: number, b: number, H: Vector3, T: Vector3, A: number, B: number, pole: Vector3, front: Vector3) => {
      const v = T.clone().sub(H), l = clamp(v.length(), Math.abs(A - B) + 0.3, A + B - 0.03); v.normalize(); const x = (A * A - B * B + l * l) / (2 * l), h = Math.sqrt(Math.max(0, A * A - x * x)), out = pole.clone().addScaledVector(v, -pole.dot(v)).normalize(), K = H.clone().addScaledVector(v, x).addScaledVector(out, h), E = H.clone().addScaledVector(v, l);
      if (P[a].driven) put(P[a], H, along(H, K, front)); if (P[b].driven) put(P[b], K, along(K, E, front)); return E;
    };
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1, r = V(s, 0, 0).applyQuaternion(Y), foot = this.tips[i].p.clone(); if (!P[i].driven && !P[4 + i].driven) continue;
      if (!this.leg(i) || this.act === 'rise') foot.copy(this.hip).addScaledVector(r, 1.7).addScaledVector(f, this.act === 'rise' ? 0 : -3.4).add(V(0, this.act === 'rise' ? -7 : -1.6, 0));
      if (this.act === 'rise') this.tips[i].p.copy(foot).setY(Math.min(foot.y, this.g.ground.heightAt(foot.x, foot.z)));
      two(i, 2 + i, at(s * L.hip, 0, 0), foot.add(V(0, 0.15, 0)), L.thigh, L.shin, f.clone().addScaledVector(r, 0.35), f);
      const S = at(s * L.shoulder, L.up, 0), T = this.tips[2 + i].p, E = two(4 + i, 6 + i, S, T, L.arm, L.fore, r.clone().addScaledVector(f, -0.55).add(V(0, -0.35, 0)), f); if (this.act !== 'climb' && !(this.legs < 2)) T.copy(E); // the hand is where the arm lets it be
    }
    const N = at(0, L.neck, -1.35), d = mid.clone().sub(N), loc = d.applyQuaternion(this.Q.clone().invert()), yaw = clamp(Math.atan2(-loc.x, -loc.z), -1.1, 1.1), pitch = clamp(Math.atan2(loc.y, Math.hypot(loc.x, loc.z)), -0.75, 0.6), roar = (this.act === 'roar' || this.act === 'perch') && this.at > 0.4 && this.at < 1.9;
    this.look.slerp(new Quaternion().setFromAxisAngle(UP, roar ? 0 : yaw).multiply(new Quaternion().setFromAxisAngle(X, roar ? 0.5 + Math.sin(this.at * 40) * 0.03 : pitch)), damp(5, dt || 1e-3)); if (P[8].driven) put(P[8], N, this.Q.clone().multiply(this.look));
    PLATE_AT.forEach((m, k) => { const q = P[9 + k], o = m.of < 0 ? u.body : P[m.of]; if (!q.driven || q.gone || o.gone) return; q.quat.copy(o.quat).multiply(m.q); q.pos.copy(m.p); q.pos.y -= o.type.cy; q.pos.applyQuaternion(o.quat).add(o.pos); });
  }
}
