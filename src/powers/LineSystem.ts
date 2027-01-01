import type { Vector3 } from 'three';
import type { Game } from '../core/Game';
import type { Npc } from '../combat/Npc';
import type { Prop } from '../city/PropSystem';
import { UP, V, clamp, damp } from '../core/util';
import { G } from '../physics/PhysicsSystem';
import type { Carried } from './PowerSystem';
import type { Kit } from './Kit';

interface Line {
  /** anchor: something to swing from. wall: a hold in masonry that comes out when pulled. thing: a loose object or a person. miss: nothing there. */
  kind: 'anchor' | 'wall' | 'thing' | 'miss'; at: Vector3; n: Vector3; owner: any; off: Vector3 | null; age: number; fly: number; rope: number; load: Carried | null; reach: number; tug: number; check: number; seen: boolean;
}
interface Knot { list: Carried[]; t: number; at: Vector3; hit: boolean }
const REACH = 135, FAST = 58, GOLD = 0xffc02a, PALE = 0xfff3c4;

/** Lines of hard light from both wrists. They hold on to buildings to swing from, and to anything else to pull it over. */
export class LineSystem implements Kit {
  get soft() { return !this.dive; } private dive = false; readonly line: (Line | null)[] = [null, null]; private zip = 0; private jumpWas = false; private cool = 0; private knot: Knot | null = null; private snared: { n: Npc; t: number }[] = []; private tick = 0; private tugged = [0, 0];
  constructor(private g: Game) {}
  become(on: boolean) { if (!on) { this.let(0); this.let(1); this.knot = null; this.snared.length = 0; } this.zip = 0; }
  /** Hanging from at least one line. */
  get swinging() { return this.line.some((l) => l?.kind === 'anchor' && l.fly <= 0) && !this.g.player.grounded; }

  // ------------------------------------------------------------------ shooting
  cast(i: number, on: boolean, was: boolean, held: number, dt: number, raw: number) {
    if (on && !was) this.shoot(i); const L = this.line[i]; if (!L || !on) return; L.seen = true; void held;
    if (L.fly > 0 || L.kind === 'anchor' || L.kind === 'miss') return; const { g } = this, h = g.player.hands[i], to = L.at.clone().sub(h.world).normalize(), pull = g.vr.active ? h.relVel.dot(to) < -1.7 * g.scaling.scale || L.age > 0.8 : L.age > 0.18;
    if (L.load) this.carry(i, L, dt, raw); else if (pull && (L.tug -= raw) <= 0) this.yank(i, L);
  }
  private shoot(i: number) {
    const { g } = this, { player: p } = g, a = g.powers.aimOf(i, REACH), pick = this.pick(a), o = pick?.owner ?? a.hit?.owner, air = !p.grounded; this.let(i); const make = (kind: Line['kind'], at: Vector3, n: Vector3, owner: any): Line => (this.line[i] = { kind, at: at.clone(), n: n.clone(), owner, off: null, age: 0, fly: a.from.distanceTo(at) / 420, rope: 0, load: null, reach: a.from.distanceTo(at), tug: 0, check: 0.2, seen: true });
    const swing = () => { const q = this.find(i); if (q) make('anchor', q.at, q.n, null); return !!q; }, n = a.hit ? V().copy(a.hit.n as Vector3) : V(0, 1, 0);
    if (o?.type === 'prop' && !o.ref.gone) { const q = o.ref as Prop, firm = q.type.mass > 24000 || q.anchored || q.armor > 0; const L = make(air && firm ? 'anchor' : 'thing', a.to, n, o); if (!q.anchored) L.off = a.to.clone().sub(q.pos).applyQuaternion(q.quat.clone().invert()); }
    else if ((o?.type === 'npc' || o?.type === 'ragdoll') && o.ref.kind !== 'civilian') { make('thing', a.to, n, o); this.snare(o.ref, 1.6); }
    else if (o?.type === 'shard') make('thing', a.to, n, o);
    else if (o?.type === 'structure' || o?.type === 'landmark') { const high = a.to.y > p.pos.y + 6 * g.scaling.scale && a.hit!.t > 5; if (high) make('anchor', a.to, n, null); else if (air) { if (!swing()) make('anchor', a.to, n, null); } else make('wall', a.to, n, o); }
    else if (!swing()) make('miss', o ? a.to : a.from.clone().addScaledVector(a.dir, 34), n, null);
    const L = this.line[i]!; g.bus.emit('power', { kind: 'lineShot', p: a.from.clone(), k: L.kind === 'miss' ? 0.6 : 1 }); g.haptics.blow(i, 0.55, 'metal'); g.glow.burst(a.from, 6, 4, 0.05, 0.18, PALE, GOLD);
  }
  /** A shot that goes just past a car was meant for it. */
  private pick(a: ReturnType<Game['powers']['aimOf']>) {
    const { g } = this, was = a.hit?.owner; if (a.dir.y > 0.3 || (was && was.type !== 'ground' && !((was.type === 'structure' || was.type === 'landmark') && a.hit!.t > 30))) return null; let best = 0.988, got: { owner: any; at: Vector3 } | null = null; const far = Math.min(60, (a.hit?.t ?? 60) + 14);
    for (const q of g.props.near(a.from, far)) { if (q.held || q.type.mass < 60 || g.props.bolted(q)) continue; const v = q.pos.clone().sub(a.from), l = v.length(), c = v.dot(a.dir) / l; if (l > 2 && l < far && c > best) { best = c; got = { owner: { type: 'prop', ref: q }, at: q.pos.clone() }; } }
    if (got) a.to.copy(got.at); return got;
  }
  /** Points up and ahead for the best place to hang from: high, in the way you are going, on the side of the hand that asks. */
  private find(i: number) {
    const { g } = this, { player: p } = g, c = p.pos.clone().setY(p.pos.y + g.scaling.height * 0.8), f = V(p.gaze.x, 0, p.gaze.z).normalize().addScaledVector(V(p.vel.x, 0, p.vel.z), 1 / 60).normalize(), sg = i ? -1 : 1; let best: { at: Vector3; n: Vector3 } | null = null, top = 0;
    for (const yaw of [0.3, 0.65, 0, 1.05, -0.35, -0.8]) for (const pitch of [0.55, 0.85, 0.3, 1.15]) {
      const d = f.clone().applyAxisAngle(UP, yaw * sg).multiplyScalar(Math.cos(pitch)).setY(Math.sin(pitch)), h = g.phys.ray(c, d, 105, G.STATIC); if (!h || h.t < 8 || (h.owner?.type !== 'structure' && h.owner?.type !== 'landmark') || d.y * h.t < 7) continue;
      const k = 2 + d.x * f.x + d.z * f.z + Math.min(1, (d.y * h.t) / 26) - Math.abs(h.t - 34) / 60 - Math.abs(yaw) * 0.12; if (k > top) { top = k; best = { at: c.clone().addScaledVector(d, h.t), n: V().copy(h.n as Vector3) }; }
    }
    return best;
  }
  /** Lets a line go. What it swung keeps its speed, and what it carried flies. */
  private let(i: number) {
    const L = this.line[i]; if (!L) return; this.line[i] = null; const { g } = this, { player: p } = g;
    if (L.load) {
      const h = p.hands[i], sp = h.relVel.length() / g.scaling.rigScale, go = !g.vr.active || sp > 1.2, d = g.vr.active ? h.relVel.clone().normalize().lerp(h.aim, 0.5).normalize() : p.gaze.clone(), t = L.load.body.translation(), was = L.load.body.linvel(), v = go ? d.multiplyScalar(g.vr.active ? clamp(sp * 12, 22, 66) : 46).add(V(0, 2.5, 0)).add(p.vel) : V(was.x, was.y, was.z).clampLength(0, 40);
      g.powers.toss([L.load], v); if (go) { g.bus.emit('throwObj', { p: V(t.x, t.y, t.z), mass: L.load.mass, speed: v.length() }); g.haptics.blow(i, 1, 'metal'); }
    } else if (L.kind === 'anchor' && L.fly <= 0 && !p.grounded) { if (!this.line[1 - i] && p.vel.length() > 9) { p.vel.multiplyScalar(1.05); p.vel.y += 6; } g.bus.emit('power', { kind: 'lineOff', p: p.hands[i].world.clone(), k: clamp(p.vel.length() / 50, 0.2, 1) }); g.haptics.pulse(i, 0.35, 45); }
    for (let k = 0; k < 6; k++) g.glow.mote(p.hands[i].world.clone().lerp(L.at, k / 6), V(0, -1.5, 0), 0.05, 0.01, 0.3, PALE, GOLD, -3, 1);
  }

  // ------------------------------------------------------------------ swinging
  drive(dt: number, raw: number, wish: Vector3): boolean {
    const { g } = this, { input, player: p, scaling: s, haptics } = g, tap = input.jump && !this.jumpWas; this.jumpWas = input.jump; this.cool -= raw; this.zip = Math.max(0, this.zip - dt);
    const on = [0, 1].filter((i) => { const L = this.line[i]; return L?.kind === 'anchor' && L.fly <= 0; });
    if (p.grounded) this.dive = false; else if (input.lift < -0.6 && p.airTime > 0.15) { if (!this.dive) { this.dive = true; g.bus.emit('power', { kind: 'lineZip', p: p.pos.clone(), k: 0.6 }); haptics.pulse('both', 0.6, 90); } this.let(0); this.let(1); p.vel.y = Math.max(-85, p.vel.y - 110 * dt); return false; } // straight down on purpose: that one does break the street
    if (tap) { if (on.length) { this.zip = 1.5; g.bus.emit('power', { kind: 'lineZip', p: p.pos.clone(), k: 1 }); haptics.pulse('both', 0.8, 120); } else if (this.cool <= 0) this.leap(wish); }
    if (!on.length || dt <= 0) return false; const c = p.pos.clone().setY(p.pos.y + s.height * 0.6), v = p.vel;
    if (p.grounded) { if (on.every((i) => this.line[i]!.age > 0.35) && !this.zip) return false; v.y = Math.max(v.y, 10); p.pos.y += 0.06; const f = V(p.gaze.x, 0, p.gaze.z).normalize(); if (Math.hypot(v.x, v.z) < 12) v.addScaledVector(f, 8); }
    v.y -= 23 * dt; let top = 0;
    for (const i of on) {
      const L = this.line[i]!, to = L.at.clone().sub(c), hs = Math.hypot(v.x, v.z); if (!this.zip && hs > 5) { const sx = -v.z / hs, sz = v.x / hs, off = (to.x * sx + to.z * sz) * 0.8; to.x -= sx * off; to.z -= sz * off; } // the swing stays in the line of travel, however far to the side the hold is: along the street, not into the wall
      const l = to.length(); if (l < 0.5) continue; const u = to.divideScalar(l); if (!L.rope) L.rope = l;
      // Never so long that the bottom of the swing is under the street
      const x = p.pos.x + v.x * 0.5, z = p.pos.z + v.z * 0.5, low = Math.max(g.ground.heightAt(p.pos.x, p.pos.z), g.ground.heightAt(x, z), -4), room = Math.max(6, L.at.y - low - 4.2 * s.scale); L.rope = Math.max(Math.min(L.rope, room), L.rope - 17 * dt);
      if (this.zip > 0) { v.lerp(u.clone().multiplyScalar(FAST), damp(6, dt)); L.rope = Math.min(L.rope, l); if (l < 4.5 * s.scale) { this.zip = 0; this.let(i); v.y = Math.max(v.y * 0.5, 15); v.addScaledVector(V(p.gaze.x, 0, p.gaze.z).normalize(), 9); this.g.bus.emit('power', { kind: 'lineOff', p: c, k: 1 }); return true; } continue; }
      if (l > L.rope) { const inw = v.dot(u), need = Math.min(20, (l - L.rope) * 5); if (inw < need) v.addScaledVector(u, (need - inw) * (inw < 0 ? 1 : damp(12, dt))); top = Math.max(top, clamp(v.length() / 40, 0, 1)); }
      // A real pull on the line throws you along it
      this.tugged[i] -= raw; if (g.vr.active && this.tugged[i] <= 0 && p.hands[i].relVel.dot(u) < -2.4 * s.scale) { this.tugged[i] = 0.55; v.addScaledVector(u, 13); haptics.blow(i, 1, 'metal'); g.bus.emit('power', { kind: 'lineZip', p: p.hands[i].world.clone(), k: 0.5 }); }
      if (top > 0.2 && Math.random() < raw * 16) haptics.pulse(i, 0.1 + top * 0.3, 28);
    }
    const f = Math.hypot(v.x, v.z), w = wish.length(); if (w > 0.1 && !this.zip) { const d = wish.clone().divideScalar(w), sp = v.length(); if (sp < 52) v.addScaledVector(d, 15 * w * dt); if (f > 4) { const k = damp(1.1, dt) * w, m = Math.hypot(v.x + (d.x * f - v.x) * k, v.z + (d.z * f - v.z) * k) || 1, nx = v.x + (d.x * f - v.x) * k, nz = v.z + (d.z * f - v.z) * k; v.x = (nx / m) * f; v.z = (nz / m) * f; } }
    if (v.length() > 66) v.setLength(66); p.grounded = false; return true;
  }
  /** Off the ground with a spring. In the air two lines catch the walls ahead and fling you on. */
  private leap(wish: Vector3) {
    const { g } = this, { player: p, haptics, bus } = g, f = V(p.gaze.x, 0, p.gaze.z).normalize(); if (wish.lengthSq() > 0.04) f.lerp(wish, 0.6).normalize();
    if (p.grounded || p.airTime < 0.12) { p.vel.addScaledVector(f, 8); p.vel.y = 23; p.grounded = false; p.pos.y += 0.06; this.cool = 0.25; g.fx.ring(p.pos, 4, 0.3); bus.emit('jump', { p: p.pos.clone(), power: 0.4 }); haptics.pulse('both', 0.7, 110); return; }
    const L = [this.find(0), this.find(1)]; if (!L[0] && !L[1]) return; if (!g.powers.pay(0.18)) return; this.cool = 0.5;
    L.forEach((q, i) => { if (q) { g.glow.bolt(p.hands[i].world, q.at, 0.05, GOLD, 0.22, 0); g.glow.burst(q.at, 5, 3, 0.1, 0.25, PALE, GOLD); } }); const d = p.gaze.clone(); d.y = clamp(d.y + 0.38, 0.12, 1); p.vel.lerp(d.normalize().multiplyScalar(50), 0.85); bus.emit('power', { kind: 'lineZip', p: p.pos.clone(), k: 1 }); g.fx.ring(p.eye, 5, 0.25); haptics.pulse('both', 1, 150);
  }

  // ------------------------------------------------------------------ pulling
  private yank(i: number, L: Line) {
    const { g } = this, { player: p } = g, o = L.owner, back = p.hands[i].world.clone().sub(L.at), l = back.length(), d = back.divideScalar(l || 1); L.tug = 0.55; let c: Carried | null = null;
    if (L.kind === 'wall') { // out comes a piece of the wall, and the biggest one stays on the line
      const old = new Set(g.destruct.debris); if (o.type === 'structure') g.destruct.sudden(() => g.destruct.damage(o.ref, L.at, d, 1.7, true)); else g.destruct.strike(L.at, d, 520000, true, 1); const got = g.destruct.debris.filter((q) => !old.has(q)).sort((a, b) => b.area - a.area); for (const q of got.slice(1, 10)) q.body.setLinvel(d.clone().multiplyScalar(9 + Math.random() * 9).add(V(0, 3, 0)), true);
      if (got[0]) c = g.powers.take({ type: 'shard', ref: got[0] }, V());
    } else if (o.type === 'npc' || o.type === 'ragdoll') { if (o.ref.gone) { this.let(i); return; } c = g.powers.take(o, V()); } else if (o.type === 'shard') c = g.destruct.debris.includes(o.ref) ? g.powers.take(o, V()) : null;
    else { const q = o.ref as Prop; if (q.gone) { this.let(i); return; } c = q.armor > 0 || q.type.limb ? null : g.powers.take(o, V()); if (!c) { g.props.hit(q, L.at.clone(), d, q.armor > 0 ? 70000 : 60000, true); if (q.body && !q.gone && !q.anchored) q.body.applyImpulse(d.clone().setY(d.y + 0.15).multiplyScalar(Math.min(q.type.mass, 14000) * 5), true); } }
    g.bus.emit('power', { kind: 'lineYank', p: L.at.clone(), k: c ? clamp(c.mass / 1500, 0.35, 1) : 1 }); g.haptics.blow(i, 1.1, 'metal'); g.glow.burst(L.at, 9, 6, 0.09, 0.25, PALE, GOLD);
    if (!c) return; L.load = c; L.kind = 'thing'; L.off = null; L.reach = l; c.body.setLinvel(d.multiplyScalar(clamp(12 + l * 0.9, 16, 44)).add(V(0, 5, 0)), true);
  }
  /** The thing hangs on the end of the line like a flail: it follows the wrist, but late and with its own weight. */
  private carry(i: number, L: Line, dt: number, raw: number) {
    const { g } = this, { player: p, scaling: s } = g, c = L.load!; if (!g.powers.alive(c)) { L.load = null; this.line[i] = null; return; } if (dt <= 0) return;
    const size = c.kind === 'prop' ? Math.max(...(c.ref as Prop).type.half) : 0.7, near = 3.2 * s.scale + size * 1.5; L.reach += (near - L.reach) * damp(3.4, dt); const from = g.vr.active ? p.hands[i].world : p.eye, d = g.vr.active ? p.hands[i].aim : p.gaze, T = from.clone().addScaledVector(d, L.reach), t = c.body.translation(), q = V(t.x, t.y, t.z), low = g.ground.heightAt(T.x, T.z) + size + 0.3; T.y = Math.max(T.y, low);
    const gap = T.sub(q), want = gap.multiplyScalar(5.2).add(p.vel).clampLength(0, 62), v = c.body.linvel(); c.body.setLinvel(V(v.x, v.y, v.z).lerp(want, damp(8, dt)), true); const w = c.body.angvel(); c.body.setAngvel({ x: w.x * 0.97, y: w.y * 0.97, z: w.z * 0.97 }, true); L.at.copy(q); if (Math.random() < raw * 12) g.haptics.pulse(i, 0.1 + clamp(c.mass / 6000, 0, 0.35), 26);
  }
  private snare(n: Npc, t: number) { if (n.kind === 'civilian') return; n.aware = 1; n.shocked = Math.max(n.shocked, t); const s = this.snared.find((q) => q.n === n); if (s) s.t = Math.max(s.t, t); else this.snared.push({ n, t }); }

  // ------------------------------------------------------------------ the big ones
  /** A line to everything in reach, all of it torn together into one knot, and the knot into the street. */
  unleash() {
    const { g } = this, { player: p } = g, f = V(p.gaze.x, 0, p.gaze.z).normalize(), at = p.pos.clone().addScaledVector(f, 13).setY(p.pos.y + 9), list: Carried[] = [], add = (o: any) => { const c = list.length < 12 ? g.powers.take(o, V()) : null; if (c) { list.push(c); return true; } return false; }; this.let(0); this.let(1);
    for (const n of g.combat.npcs.filter((n) => n.hostile && n.state !== 'ko' && n.pos.distanceTo(at) < 42).sort((a, b) => a.pos.distanceToSquared(at) - b.pos.distanceToSquared(at)).slice(0, 8)) add({ type: 'npc', ref: n });
    for (const q of [...g.props.near(at, 38)].filter((q) => q.armor <= 0 && !q.type.limb && q.type.mass > 60 && q.type.mass < 9000).sort((a, b) => b.type.mass - a.type.mass)) if (!add({ type: 'prop', ref: q }) && list.length >= 12) break;
    for (const u of g.military.units) if (!u.dead && u.body.pos.distanceTo(at) < 60) { const d = at.clone().sub(u.body.pos).normalize(); g.props.hit(u.body, u.body.pos.clone(), d, 240000, true); g.glow.bolt(p.hands[0].world, u.body.pos, 0.09, GOLD, 0.35, 0); }
    list.forEach((c, i) => c.off.set(Math.cos(i * 2.4), Math.sin(i * 1.7) * 0.7, Math.sin(i * 2.4)).multiplyScalar(i ? 2 : 0)); this.knot = { list, t: 0, at, hit: false }; g.bus.emit('power', { kind: 'lineKnot', p: at.clone(), k: 1 });
  }
  private tie(dt: number, raw: number) {
    const K = this.knot; if (!K || dt <= 0) return; const { g } = this, { player: p } = g; K.t += dt; K.list = K.list.filter((c) => g.powers.alive(c)); const down = K.t > 1.15, y = g.ground.heightAt(K.at.x, K.at.z);
    K.list.forEach((c, i) => { const t = c.body.translation(), q = V(t.x, t.y, t.z); if (down) c.body.setLinvel({ x: (K.at.x - q.x) * 4, y: -62, z: (K.at.z - q.z) * 4 }, true); else c.body.setLinvel(K.at.clone().add(c.off).sub(q).multiplyScalar(5.5 * Math.min(1, K.t * 2.5)).clampLength(0, 70), true); g.glow.bolt(p.hands[i % 2].world, q, 0.03, GOLD, raw * 1.95, 0); });
    if (!down || K.t < 1.33) return; this.knot = null; const at = K.at.clone().setY(y + 0.4); g.powers.toss(K.list, V(0, -30, 0)); g.shock(at, 15, 6, 'slam', true); g.ground.crater(at, 4.5, 0.9); g.combat.blast(at, 9, 24); g.props.blast(at, 9, 9, true); g.fx.dust(at, 10, 4, V(0, 1, 0), 'asphalt'); g.glow.burst(at, 40, 26, 0.3, 0.5, PALE, GOLD); g.destruct.shatterGlass(at, 20, 14); for (let k = 0; k < 4; k++) g.ground.fissure(at.clone(), V(Math.cos(k * 1.57 + 0.4), 0, Math.sin(k * 1.57 + 0.4)), 10, 0.7); g.bus.emit('power', { kind: 'lineSlam', p: at, k: 1 }); for (const i of [0, 1]) g.haptics.blow(i, 1.8, 'concrete');
  }
  /** Both hands let a fan of lines go: whoever stands in it is tied up. */
  clapped(at: Vector3, k: number, R: number) {
    const { g } = this, d = g.player.gaze.clone(); let left = 14; for (const n of g.combat.npcs) { const q = n.pose.p[1], v = q.clone().sub(at), l = v.length(); if (n.hostile && n.state !== 'ko' && l < R && v.dot(d) > l * 0.6 && left-- > 0) { this.snare(n, 2 + k * 2.5); g.glow.bolt(at, q, 0.05, GOLD, 0.3, 0.02); } }
    for (let i = 0; i < 9; i++) { const e = at.clone().addScaledVector(d.clone().applyAxisAngle(UP, (i - 4) * 0.15), R * 0.8); e.y += (i % 3) * 1.4 - 1; g.glow.bolt(at, e, 0.035, GOLD, 0.25, 0.01); } g.bus.emit('power', { kind: 'lineShot', p: at.clone(), k: 1.4 });
  }
  /** Lines shoot out along the ground and jerk everything they find off its feet. */
  stomped(at: Vector3, r: number, power: number) {
    const { g } = this; if (power < 1.5) return; let left = 12; for (const n of g.combat.npcs) if (n.hostile && n.state !== 'ko' && n.pos.distanceTo(at) < r && left-- > 0) { g.glow.bolt(at.clone().setY(at.y + 0.3), n.pose.p[0], 0.05, GOLD, 0.25, 0.02); g.combat.knock(n, at.clone().sub(n.pos).setY(0).normalize().multiplyScalar(5).setY(9)); }
    for (let i = 0; i < 8; i++) { const a = i * 0.785; g.glow.bolt(at.clone().setY(at.y + 0.2), at.clone().add(V(Math.cos(a) * r * 0.8, 0.2, Math.sin(a) * r * 0.8)), 0.04, GOLD, 0.22, 0.01); }
  }
  /** Every fifth blow ties the victim to the others and brings them all together. */
  landed(n: Npc, at: Vector3, _dir: Vector3, _k: number, big: boolean) {
    const { g } = this; g.glow.burst(at, 6, 6, 0.04 * g.scaling.rigScale, 0.22, PALE, GOLD); if (!big) return; let left = 6; for (const q of g.combat.npcs) { const l = q.pos.distanceTo(n.pos); if (q !== n && q.hostile && q.state !== 'ko' && l < 18 && left-- > 0) { g.glow.bolt(at, q.pose.p[1], 0.07, GOLD, 0.35, 0.01); g.combat.knock(q, n.pos.clone().sub(q.pos).setY(0).normalize().multiplyScalar(6 + l * 0.9).setY(4)); } } g.bus.emit('power', { kind: 'lineYank', p: at.clone(), k: 1 });
  }

  // ------------------------------------------------------------------ frame
  update(dt: number, raw: number) {
    const { g } = this, { player: p, glow } = g; this.tick -= raw; const beat = this.tick <= 0; if (beat) this.tick = 0.1;
    for (let i = 0; i < 2; i++) {
      const L = this.line[i], r = g.input.reach; r[i] = null; if (!L) continue; if (!L.seen) { this.let(i); continue; } L.seen = false; L.age += raw; const from = p.hands[i].world, was = L.fly; L.fly -= raw;
      if (was > 0 && L.fly <= 0) { if (L.kind === 'miss') { this.line[i] = null; continue; } g.bus.emit('power', { kind: 'lineHook', p: L.at.clone(), k: 1 }); g.haptics.pulse(i, 0.7, 40); glow.burst(L.at, 8, 5, 0.09, 0.25, PALE, GOLD); if (L.kind === 'anchor') g.fx.chips(L.at, L.n.clone().multiplyScalar(4), 4, 0.05, 'concrete'); }
      const o = L.owner?.ref; if (L.off && o) { if (o.gone) { this.line[i] = null; continue; } L.at.copy(L.off).applyQuaternion(o.quat).add(o.pos); } else if (L.kind === 'thing' && !L.load && o?.pose) { if (o.gone) { this.line[i] = null; continue; } L.at.copy(o.pose.p[1]); }
      if (L.kind === 'anchor' && (L.check -= raw) < 0) { L.check = 0.2; if (o ? o.gone : !g.phys.ray(L.at.clone().addScaledVector(L.n, 0.5), L.n.clone().negate(), 1.6, G.STATIC)) { this.line[i] = null; g.bus.emit('power', { kind: 'lineOff', p: L.at.clone(), k: 0.5 }); continue; } }
      // The line itself: taut under load, hanging a little when slack
      const f = L.fly > 0 ? 1 - L.fly / Math.max(1e-3, L.fly + L.age) : 1, to = from.clone().lerp(L.at, clamp(f, 0, 1)), l = from.distanceTo(to), slack = L.kind === 'anchor' && L.rope ? clamp(L.rope - l, 0, 12) : L.kind === 'thing' || L.kind === 'wall' ? 0.6 : 0, w = g.vr.active ? 0.015 : 0.02;
      if (slack > 0.3) { const m = from.clone().lerp(to, 0.5); m.y -= Math.min(4, slack * 0.4 + 0.2); let a = from; for (let k = 1; k <= 4; k++) { const t = k / 4, b = from.clone().multiplyScalar((1 - t) * (1 - t)).addScaledVector(m, 2 * t * (1 - t)).addScaledVector(to, t * t); glow.bolt(a, b, w, GOLD, raw * 1.95, 0); a = b; } } else glow.bolt(from, to, w, GOLD, raw * 1.95, 0);
      glow.mote(to, V(), 0.12, 0.05, 0.05, PALE, GOLD, 0, 0); if (Math.random() < raw * 9) glow.mote(from.clone().lerp(to, Math.random()), V(0, -0.4, 0), 0.05, 0.01, 0.5, PALE, GOLD); g.powers.loud.hum = Math.max(g.powers.loud.hum, L.kind === 'anchor' ? 0.12 + clamp(p.vel.length() / 60, 0, 1) * 0.3 : 0.15);
      r[i] = L.kind === 'miss' ? null : L.at.clone().sub(p.eye).normalize();
    }
    for (let i = this.snared.length - 1; i >= 0; i--) { const s = this.snared[i]; s.t -= dt; if (s.t <= 0 || s.n.gone || s.n.state === 'ko') { this.snared.splice(i, 1); continue; } if (!beat) continue; const q = s.n.pose.p, c = q[0].clone().lerp(q[1], Math.random()), a = Math.random() * 3.14, o = V(Math.cos(a), 0.1, Math.sin(a)).multiplyScalar(0.3 * s.n.scale); glow.bolt(c.clone().add(o), c.clone().sub(o), 0.012, GOLD, 0.2, 0); }
    this.tie(dt, raw); if (!g.powers.loud.hum && Math.random() < raw * 8) glow.mote(p.hands[Math.random() < 0.5 ? 0 : 1].world, V(), 0.03, 0.01, 0.4, PALE, GOLD, 0.5, 0);
  }
}
