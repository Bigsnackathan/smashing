import { Quaternion, type Vector3 } from 'three';
import type { Game } from '../core/Game';
import type { Npc } from '../combat/Npc';
import type { Prop } from '../city/PropSystem';
import type { Structure } from '../destruction/Structure';
import { UP, V, clamp, damp, smooth } from '../core/util';
import { G, type Collider } from '../physics/PhysicsSystem';
import { IceMesh, type IceKind } from '../render/IceMesh';
import { SEA } from '../world/Atlas';
import type { Kit } from './Kit';

/** One thing made of ice. Growing, standing, sliding along with what it holds, or flying off as a splinter. */
interface Piece { kind: IceKind; p: Vector3; q: Quaternion; s: Vector3; t: number; life: number; wait: number; col: Collider | null; v: Vector3 | null; spin: Vector3 | null; prop: Prop | null; at: Vector3 | null; turn: Quaternion | null; solid: boolean; quick: boolean }
interface Lance { p: Vector3; v: Vector3; t: number; piece: Piece }
const PALE = 0xf2fdff, GLOW = 0x6fd6ff, turn = (d: Vector3) => new Quaternion().setFromUnitVectors(UP, d), rnd = (k = 1) => (Math.random() - 0.5) * 2 * k;

/** Cold that stays: people and cars stand frozen until something breaks them, streets turn to ice, and he rides a ramp he makes as he goes. */
export class IceSystem implements Kit {
  readonly mesh: IceMesh; readonly pieces: Piece[] = []; private lances: Lance[] = []; private chill = new Map<object, number>(); readonly frozen = new Map<Npc, Piece[]>(); readonly rimed = new Map<Prop, { t: number; ice: Piece[] }>(); readonly sheets: { p: Vector3; r: number; t: number }[] = []; private patches: { p: Vector3; s: Structure | null; ice: Piece[]; t: number }[] = []; private waves: { p: Vector3; r: number; R: number; v: number; done: Set<unknown>; break: boolean }[] = [];
  sliding = false; private holdT = 0; private jumpWas = false; private laid = V(); private speed = 0; private count = 0; private lay = [0, 0]; private slipT = 0; private max: number;
  constructor(private g: Game) { this.max = g.perf.tier ? 560 : 380; this.mesh = new IceMesh(this.max); g.render.scene.add(this.mesh.group); }
  get on() { return this.g.powers.type === 'ice'; }
  get soft() { return true; }
  become(on: boolean) { this.sliding = false; this.holdT = 0; this.lay = [0, 0]; if (!on) { for (const l of this.lances) l.piece.life = 0; this.lances.length = 0; } }

  // ------------------------------------------------------------------ making ice
  private add(kind: IceKind, p: Vector3, q: Quaternion, s: Vector3, life: number, wait = 0): Piece {
    if (this.pieces.length >= this.max) { const k = this.pieces.findIndex((x) => !x.prop && !x.solid); this.drop(k < 0 ? 0 : k); } const o: Piece = { kind, p: p.clone(), q: q.clone(), s: s.clone(), t: 0, life, wait, col: null, v: null, spin: null, prop: null, at: null, turn: null, solid: false, quick: false }; this.pieces.push(o); return o;
  }
  private drop(k: number) { const o = this.pieces[k]; if (!o) return; if (o.col) { this.g.phys.removeCollider(o.col); o.col = null; } this.pieces.splice(k, 1); }
  /** A plate that can be stood on, its top at p. */
  private plate(p: Vector3, q: Quaternion, w: number, thick: number, l: number, life: number, later = false) { const o = this.add('plate', p, q, V(w, thick, l), life); o.solid = true; o.quick = later; if (!later) this.harden(o); return o; }
  private harden(o: Piece) { const c = V(0, -o.s.y / 2, 0).applyQuaternion(o.q).add(o.p); o.col = this.g.phys.staticBox(c.x, c.y, c.z, o.s.x * 0.43, o.s.y / 2, o.s.z * 0.43, { type: 'ice', ref: null }, o.q); o.col.setFriction(0.05); }
  private spikes(p: Vector3, n: Vector3, count: number, size: number, life: number, wait = 0) { const out: Piece[] = [], a = V(n.z + 0.3, n.x, n.y).cross(n).normalize(), b = n.clone().cross(a); for (let i = 0; i < count; i++) { const k = i ? 0.5 : 0, d = n.clone().addScaledVector(a, rnd(k * 1.4)).addScaledVector(b, rnd(k * 1.4)).normalize(), h = size * (i ? 0.45 + Math.random() * 0.45 : 1); out.push(this.add('spike', p.clone().addScaledVector(a, rnd(size * 0.22 * k * 2)).addScaledVector(b, rnd(size * 0.22 * k * 2)).addScaledVector(n, -0.08 * size), turn(d), V(h * 0.3, h, h * 0.3), life, wait + i * 0.02)); } return out; }
  /** Big splinters that fall and bounce, and the small stuff between them. */
  private splinters(p: Vector3, size: number, n: number, push?: Vector3) {
    const few = this.g.perf.tier ? 1 : 0.7; for (let i = Math.round(n * few); i > 0; i--) { const s = size * (0.12 + Math.random() * 0.26), o = this.add(Math.random() < 0.6 ? 'block' : 'spike', p.clone().add(V(rnd(size * 0.35), rnd(size * 0.5), rnd(size * 0.35))), new Quaternion(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(), V(s, s * (1 + Math.random()), s * 0.7), 1.6 + Math.random() * 1.6); o.t = 1; o.v = V(rnd(4), 1.5 + Math.random() * 4, rnd(4)); if (push) o.v.addScaledVector(push, 0.35 + Math.random() * 0.6); o.spin = V(rnd(9), rnd(9), rnd(9)); }
    this.g.fx.glass(p, V(1, 0, 0), UP, push ? push.clone().multiplyScalar(0.5) : V(0, 0, 1), size, size); this.g.fx.dust(p, 2, size * 0.35, V(0, 0.4, 0), 'glass', 0xd4eef8, 0.3);
  }
  private ring(k: string, p: Vector3, amount: number) { this.g.bus.emit('power', { kind: k, p: p.clone(), k: amount }); }

  /** A person stands still in the middle of a block of ice. */
  freeze(n: Npc, secs = 9) {
    const { g } = this; if (!n.hostile) { g.combat.alarm(n.pos, 6); return; } if (n.state === 'ko' || n.ragdoll || n.ice > 0) return; n.ice = n.kind === 'brute' ? secs * 0.6 : secs; n.aware = 1; n.vel.set(0, 0, 0); this.chill.delete(n);
    const S = n.scale, q = new Quaternion().setFromAxisAngle(UP, n.yaw + rnd(0.3)), ice = [this.add('block', n.pos.clone().setY(n.pos.y + 0.93 * S), q, V(1.02, 2.15, 0.98).multiplyScalar(S), 999)]; ice.push(...this.spikes(n.pos.clone(), UP, 4, 0.75 * S, 999)); this.frozen.set(n, ice); g.glow.burst(ice[0].p, 10, 3, 0.09, 0.4, PALE, GLOW); g.fx.dust(n.pos.clone().setY(n.pos.y + 0.4), 2, 0.5, V(0, 0.3, 0), 'glass', 0xd4eef8, 0.3); this.ring('iceFreeze', ice[0].p, 0.6);
  }
  /** The ice lets go: on its own, or because something struck it. */
  free(n: Npc, dir?: Vector3) {
    const ice = this.frozen.get(n); n.ice = 0; if (!ice) return; this.frozen.delete(n); for (const o of ice) o.life = 0; const p = n.pos.clone().setY(n.pos.y + 0.95 * n.scale); this.splinters(p, 1.7 * n.scale, dir ? 13 : 6, dir?.clone().multiplyScalar(9)); this.ring('iceBreak', p, dir ? 1 : 0.5); if (!dir) { n.go('stagger'); return; } this.g.fx.ring(p, 2.4, 0.22); this.g.haptics.pulse('both', 0.4, 60);
  }
  /** A thing under a crust of ice: an engine dies, tyres slide, and the next blow counts three times. */
  rime(q: Prop, secs = 16) {
    const { g } = this; if (q.gone || q.held || this.rimed.has(q) || this.rimed.size > 30) return; if (q.driven && q.armor <= 0 && !q.type.limb) { const car = !!q.type.far; g.props.loosen(q); if (car) g.props.bail(q); } this.chill.delete(q);
    const [x, y, z] = q.type.half, big = Math.max(x, y, z), ice: Piece[] = [], put = (kind: IceKind, at: Vector3, tq: Quaternion, s: Vector3) => { const o = this.add(kind, q.pos, q.quat, s, 999); o.prop = q; o.at = at; o.turn = tq; ice.push(o); };
    if (big < 1.3) put('block', V(), new Quaternion(), V(x, y, z).multiplyScalar(2.5).addScalar(0.12)); else for (let i = 0; i < 5; i++) put('block', V(rnd(x * 0.75), y * (i < 3 ? 0.6 : -0.1), rnd(z * 0.85)), new Quaternion(), V(x * (0.9 + Math.random() * 0.6), y * (0.7 + Math.random() * 0.5), z * (0.5 + Math.random() * 0.35))); for (let i = 0; i < (big < 1.3 ? 1 : 4); i++) put('spike', V(rnd(x * 0.8), y * 0.7, rnd(z * 0.8)), turn(V(rnd(0.6), 1, rnd(0.6)).normalize()), V(0.16, 0.5, 0.16).multiplyScalar(Math.min(1.6, 0.5 + big * 0.4)));
    for (let i = 0, b = q.body; b && i < b.numColliders(); i++) b.collider(i).setFriction(0.06); this.rimed.set(q, { t: secs, ice }); g.glow.burst(q.pos, 12, 3 + big, 0.1, 0.4, PALE, GLOW); this.ring('iceFreeze', q.pos, 0.8);
  }
  /** What a blow on this thing counts for. The crust goes with it. */
  crack(q: Prop, energy: number, dir: Vector3) { const r = this.rimed.get(q); if (!r || energy < 1500) return 1; this.rimed.delete(q); for (const o of r.ice) o.life = 0; const big = Math.max(...q.type.half); this.splinters(q.pos, 0.8 + big, 8 + Math.round(big * 4), dir.clone().multiplyScalar(7)); this.ring('iceBreak', q.pos, 1); for (let i = 0, b = q.body; b && i < b.numColliders(); i++) b.collider(i).setFriction(q.type.vehicle ? 0.55 : 0.75); return 3; }
  /** Frozen masonry breaks far wider than it would. */
  brittle(s: Structure, p: Vector3, R: number) { let k = 1; for (let i = this.patches.length - 1; i >= 0; i--) { const q = this.patches[i]; if (q.s !== s || q.p.distanceTo(p) > R + 2) continue; k = 1.55; this.patches.splice(i, 1); for (const o of q.ice) o.life = 0; this.splinters(q.p, 1.6, 6); this.ring('iceBreak', q.p, 0.8); } return k; }
  sheet(p: Vector3, r: number, secs = 22) {
    if (this.sheets.some((s) => s.p.distanceTo(p) < (s.r + r) * 0.42)) return; const { g } = this, y = (x: number, z: number) => g.ground.heightAt(x, z), sx = (y(p.x + 1, p.z) - y(p.x - 1, p.z)) / 2, sz = (y(p.x, p.z + 1) - y(p.x, p.z - 1)) / 2, n = V(-sx, 1, -sz).normalize(), at = V(p.x, y(p.x, p.z) + 0.045, p.z), q = turn(n).multiply(new Quaternion().setFromAxisAngle(UP, Math.random() * 6.28)); if (this.sheets.length > 26) { const o = this.sheets.shift()!; o.t = 0; } this.sheets.push({ p: at, r, t: secs }); this.add('plate', at, q, V(r * 2, 0.12, r * 2), secs); if (Math.random() < 0.6) this.spikes(at.clone().add(V(rnd(r * 0.8), 0, rnd(r * 0.8))), n, 2, 0.4, secs);
  }
  private floe(x: number, z: number, r: number, secs = 14) { const p = V(x, SEA + 0.1, z); if (this.pieces.some((o) => o.col && o.p.distanceTo(p) < (o.s.x + r * 2) * 0.24)) return; this.plate(p, new Quaternion().setFromAxisAngle(UP, Math.random() * 6.28), r * 2, 0.5, r * 2, secs); this.g.fx.dust(p, 1, 1, V(0, 0.4, 0), 'glass', 0xe6f6fc, 0.5); }
  private deep(x: number, z: number) { return this.g.terrain.base(x, z) < SEA - 0.35; }

  // ------------------------------------------------------------------ the ramp
  drive(dt: number, raw: number, wish: Vector3): boolean {
    const { g } = this, { input, player: p, scaling: s, powers: w } = g, a = input.jump && !g.menu.open, tap = a && !this.jumpWas; this.jumpWas = a; this.holdT = a ? this.holdT + raw : 0;
    if (tap && p.grounded) { p.vel.y = 13; p.grounded = false; p.pos.y += 0.06; g.bus.emit('jump', { p: p.pos.clone(), power: 0.25 }); g.haptics.pulse('both', 0.5, 90); }
    const go = a && this.holdT > 0.17 && w.energy > 0.01 && p.downed <= 0; if (go && !this.sliding && w.energy > 0.05) { this.sliding = true; this.speed = Math.max(14, Math.hypot(p.vel.x, p.vel.z)); this.laid.copy(p.pos); this.laid.y -= 9; this.ring('iceSlide', p.pos, 1); } if (!go && this.sliding) { this.sliding = false; p.vel.y = Math.max(p.vel.y, 3); }
    // Nobody who freezes water sinks into it
    if (!this.sliding && p.vel.y < 1 && p.pos.y < SEA + 1.6 && p.pos.y > SEA - 1.5) { const k = 0.16, x = p.pos.x + p.vel.x * k, z = p.pos.z + p.vel.z * k; if (this.deep(x, z)) this.floe(x, z, 1.7, 9); if (this.deep(p.pos.x, p.pos.z)) this.floe(p.pos.x, p.pos.z, 1.5, 9); }
    if (!this.sliding || dt <= 0) return false; w.pay(raw * 0.055);
    const d = p.gaze.clone(); d.y = clamp(d.y + 0.06, -0.55, 0.5); if (!g.vr.active) d.y = clamp(p.gaze.y * 1.2 + 0.1, -0.55, 0.5); const flat = V(d.x, 0, d.z).normalize().multiplyScalar(Math.sqrt(1 - d.y * d.y)); d.set(flat.x, d.y, flat.z); void wish;
    const floor = g.ground.heightAt(p.pos.x, p.pos.z) + 0.2; if (p.pos.y < floor + 0.6 && d.y < 0.02) d.y = 0.02; this.speed += ((d.y > 0.2 ? 24 : d.y < -0.15 ? 42 : 32) - this.speed) * damp(1.6, dt); p.vel.lerp(d.multiplyScalar(this.speed), damp(7, dt)); p.grounded = false; p.airTime = 0;
    const gap = p.pos.distanceTo(this.laid); if (gap > 0.95 * s.scale) { const v = p.vel.clone().normalize(), yaw = Math.atan2(-v.x, -v.z), q = new Quaternion().setFromAxisAngle(UP, yaw).multiply(new Quaternion().setFromAxisAngle(V(1, 0, 0), Math.asin(clamp(v.y, -1, 1)))), at = p.pos.clone().addScaledVector(p.vel, 0.24); at.y -= 0.16; this.laid.copy(p.pos);
      this.plate(at, q, 1.75 * s.scale, 0.34, Math.min(2.8, gap + 1.25), 9, true); this.count++; if (this.count % 2) { const side = V(-v.z, 0, v.x).normalize().multiplyScalar((this.count % 4 > 1 ? 1 : -1) * 0.7); this.add('spike', at.clone().add(side).setY(at.y - 0.25), turn(V(side.x * 0.5, -1, side.z * 0.5).normalize()), V(0.22, 0.6 + Math.random() * 0.9, 0.22), 9); }
      if (this.count % 7 === 0) { const h = g.phys.ray(at.clone().setY(at.y - 0.6), V(0, -1, 0), 45, G.STATIC), l = h ? h.t + 0.5 : 0; if (l > 1.4) this.add('spike', at.clone().setY(at.y - 0.3 - l), new Quaternion(), V(0.7 + l * 0.06, l + 0.3, 0.7 + l * 0.06), 9); }
      for (const i of [0, 1]) g.haptics.pulse(i, 0.18 + Math.random() * 0.1, 30); }
    w.loud.hum = Math.max(w.loud.hum, 0.25); if (Math.random() < raw * 40) g.glow.mote(p.pos.clone().add(V(rnd(0.7), 0, rnd(0.7))), p.vel.clone().multiplyScalar(0.3).add(V(rnd(2), Math.random() * 2, rnd(2))), 0.07, 0.01, 0.5, PALE, GLOW, 4, 0.5); if (Math.random() < raw * 14) g.fx.dust(p.pos.clone(), 1, 0.7, V(0, 0.2, 0), 'glass', 0xe6f6fc, 0.35); return true;
  }

  // ------------------------------------------------------------------ hands
  /** Tapped, a lance; held, a stream of cold. */
  cast(i: number, on: boolean, was: boolean, held: number, _dt: number, raw: number) {
    const { g } = this; if (!on) { if (was && this.lay[i] < 0.2 && g.input.hands[i].tracked && g.powers.pay(0.05)) this.lance(i); this.lay[i] = 0; return; } this.lay[i] = held; if (held < 0.2 || !g.powers.pay(raw * 0.09)) return;
    const S = g.scaling.scale, a = g.powers.aimOf(i, 24), L = Math.min(22, a.from.distanceTo(a.to)), side = V(-a.dir.z, 0, a.dir.x).normalize(), up = side.clone().cross(a.dir), few = g.perf.tier ? 1 : 0.6; g.haptics.pulse(i, 0.3 + Math.random() * 0.2, 28); g.powers.loud.jet = Math.max(g.powers.loud.jet, 0.7); g.powers.loud.hum = Math.max(g.powers.loud.hum, 0.3);
    for (let k = 0; k < 3; k++) { const t = performance.now() * 0.011 + k * 2.1, at = (x: number) => a.from.clone().addScaledVector(a.dir, x * L).addScaledVector(side, Math.cos(t + x * 9) * (0.04 + x * 0.34) * S).addScaledVector(up, Math.sin(t + x * 9) * (0.04 + x * 0.34) * S); for (let j = 0; j < 4; j++) g.glow.bolt(at(j / 4), at((j + 1) / 4), 0.022 * S, GLOW, raw * 1.95, 0); } if (Math.random() < raw * 90 * few) g.glow.mote(a.from.clone(), a.dir.clone().multiplyScalar(26).add(V(rnd(2.5), rnd(2.5), rnd(2.5))), 0.07, 0.3, L / 30, PALE, GLOW, 0, 0); if (Math.random() < raw * 16 * few) g.fx.dust(a.from.clone().addScaledVector(a.dir, 1 + Math.random() * (L - 1)), 1, 0.25 + Math.random() * 0.3, a.dir.clone().multiplyScalar(3), 'glass', 0xd4eef8, 0.16);
    const inside = (q: Vector3, r: number) => { const v = q.clone().sub(a.from), l = v.dot(a.dir); return l > 0 && l < L + r + 1.1 && v.addScaledVector(a.dir, -l).length() < 0.5 + l * 0.06 + r; };
    for (const n of g.combat.npcs) if (n.state !== 'ko' && inside(n.pose.p[1], 0.35)) this.cool(n, raw * (n.kind === 'brute' ? 1.5 : 3.2), () => this.freeze(n)); for (const q of g.props.near(a.from.clone().addScaledVector(a.dir, L * 0.5), L * 0.5 + 3)) if (!q.held && !this.rimed.has(q) && inside(q.pos, Math.max(...q.type.half) * 0.6)) { if (q.armor > 0) { if (Math.random() < raw * 7) g.props.hit(q, a.to.clone(), a.dir, 22000, true); } else if (q.type.mass > 4) this.cool(q, raw * (q.type.mass > 900 ? 1.5 : 2.6), () => this.rime(q)); }
    const o = a.hit?.owner; if ((this.slab[i] -= raw) > 0) return; this.slab[i] = 0.13; const wet = a.dir.y < -0.02 ? (SEA + 0.05 - a.from.y) / a.dir.y : 99; if (wet > 0 && wet < 24) { const q = a.from.clone().addScaledVector(a.dir, wet); if (this.deep(q.x, q.z)) { this.floe(q.x, q.z, 2.3, 24); return; } } if (!o) return;
    if (o.type === 'ground') this.sheet(a.to, 1.6 + Math.random()); else if (o.type === 'structure' || o.type === 'landmark') { if (this.patches.some((x) => x.p.distanceTo(a.to) < 1.1)) return; if (this.patches.length > 22) { const x = this.patches.shift()!; for (const y of x.ice) y.life = 0; } const n = V().copy(a.hit!.n as Vector3), ice = this.spikes(a.to, n, 3, 0.8 + Math.random() * 0.5, 30); ice.push(this.add('plate', a.to.clone().addScaledVector(n, 0.05), turn(n), V(2.2, 0.16, 2.2), 30)); this.patches.push({ p: a.to.clone(), s: o.type === 'structure' ? o.ref : null, ice, t: 30 }); }
  }
  private slab = [0, 0];
  private cool(o: object, k: number, done: () => void) { const c = (this.chill.get(o) ?? 0) + k; if (c >= 1) { this.chill.delete(o); done(); } else this.chill.set(o, c); }
  private lance(i: number) {
    const { g } = this, a = g.powers.aimOf(i, 150), S = g.scaling.scale, piece = this.add('spike', a.from, turn(a.dir), V(0.2, 1.5, 0.2).multiplyScalar(S), 4); piece.t = 0.3; this.lances.push({ p: a.from.clone(), v: a.dir.clone().multiplyScalar(75), t: 2.4, piece }); g.haptics.blow(i, 0.9, 'glass'); this.ring('iceShot', a.from, 1); g.glow.burst(a.from, 8, 6, 0.08, 0.25, PALE, GLOW);
  }
  private fly(dt: number) {
    const { g } = this; for (let i = this.lances.length - 1; i >= 0; i--) {
      const l = this.lances[i], sp = l.v.length(), d = l.v.clone().divideScalar(sp), len = sp * dt; l.t -= dt; l.v.y -= 3 * dt; let hit: Npc | null = null, t = len; for (const n of g.combat.npcs) { if (n.state === 'ko' && !n.ragdoll) continue; const v = n.pose.p[1].clone().sub(l.p), x = v.dot(d); if (x > -0.5 && x < t + 0.3 && v.addScaledVector(d, -x).length() < 0.62 * n.scale) { hit = n; t = Math.max(0, x); } }
      const h = g.phys.ray(l.p, d, t, G.STATIC | G.PROP), at = l.p.clone().addScaledVector(d, h ? h.t : t); if (!hit && !h && l.t > 0) { l.p.copy(at); l.piece.p.copy(at).addScaledVector(d, -l.piece.s.y); l.piece.q.copy(turn(d)); g.glow.mote(at.clone().addScaledVector(d, -0.6), V(), 0.12, 0.02, 0.25, PALE, GLOW); continue; }
      this.lances.splice(i, 1); l.piece.life = 0; if (!hit && !h) continue; this.ring('iceBreak', at, 0.8); g.glow.burst(at, 8, 7, 0.1, 0.3, PALE, GLOW); const o = h?.owner; if (h) hit = null;
      if (hit) { this.splinters(at, 0.9, 5, d.clone().multiplyScalar(6)); if (hit.hostile) g.combat.struck(hit, d.clone().setY(Math.max(0.15, d.y)).normalize(), 15, at, true, { zone: 'body', k: 1.2, side: 0, hold: 0.06 }); else g.combat.alarm(hit.pos, 6); }
      else if (o?.type === 'prop') { this.splinters(at, 0.9, 5, d.clone().multiplyScalar(-4)); if (this.rimed.has(o.ref) || o.ref.armor > 0 || o.ref.type.mass < 400) g.props.hit(o.ref, at, d, 90000, true); else { g.props.hit(o.ref, at, d, 42000, true); if (!o.ref.gone) this.rime(o.ref); } }
      else { const n = V().copy(h!.n as Vector3); if (o && o.type !== 'ground' && o.type !== 'ice') g.destruct.strike(at, d, 420000, true, 1.1); else if (o?.type === 'ground') g.ground.crater(at, 1.1, 0.2); this.spikes(at, n, 6, 1.5, 12); this.splinters(at, 0.8, 4, n.clone().multiplyScalar(5)); }
      for (const n of g.combat.npcs) if (n !== hit && n.hostile && n.pose.p[1].distanceTo(at) < 2.6) this.freeze(n, 6);
    }
  }

  // ------------------------------------------------------------------ the big ones
  /** Winter, all at once: it runs outward, and what it reaches stops. */
  unleash() {
    const { g } = this, p = g.player.pos.clone(), R = 32; p.y = g.ground.heightAt(p.x, p.z); this.ring('iceBurst', p, 1); g.fx.ring(p, R, 1); g.fx.roll(p, 2, 14, 22, 1.1, 'glass', 0.28); g.glow.burst(p.clone().setY(p.y + 1.2), g.perf.tier ? 60 : 34, 30, 0.3, 0.9, PALE, GLOW); this.waves.push({ p, r: 0, R, v: 40, done: new Set(), break: false });
    for (let k = 0; k < 3; k++) { const r = 5 + k * 8, m = 6 + k * 3; for (let i = 0; i < m; i++) { const a = (i / m) * 6.283 + k + rnd(0.15), x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r; if (this.deep(x, z)) { this.floe(x, z, 2.6, 24); continue; } const y = g.ground.heightAt(x, z); if (Math.abs(y - p.y) > 5) continue; if (i % 2 === k % 2) this.sheet(V(x, y, z), 3); this.spikes(V(x, y, z), V(Math.cos(a) * 0.45, 1, Math.sin(a) * 0.45).normalize(), 3, 1.8 + k * 0.7, 16, r / 40); } }
  }
  /** Somebody else's winter: the street freezes, and nobody in it does. */
  winter(p: Vector3, R: number) { const { g } = this; for (let i = 0; i < 9; i++) { const a = i * 2.4, r = R * Math.sqrt((i + 0.5) / 9), x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r, y = g.ground.heightAt(x, z); if (Math.abs(y - p.y) > 4) continue; this.sheet(V(x, y, z), 2.4); this.spikes(V(x, y, z), V(Math.cos(a) * 0.5, 1, Math.sin(a) * 0.5).normalize(), 3, 2, 10, r / 30); } }
  /** A cold wind from two hands: it shatters what is frozen and freezes what is not. */
  clapped(at: Vector3, k: number, R: number) { const { g } = this, d = g.player.gaze.clone(), ahead = (q: Vector3) => { const v = q.clone().sub(at), l = v.length(); return l < R * 0.8 && v.dot(d) > l * 0.5; }; for (const n of [...g.combat.npcs]) if (n.hostile && ahead(n.pose.p[1])) { if (n.ice > 0) g.combat.struck(n, n.pose.p[1].clone().sub(at).setY(0.3).normalize(), 14 + k * 10, n.pose.p[1].clone(), true); else this.freeze(n, 5 + k * 5); } for (const q of [...this.rimed.keys()]) if (ahead(q.pos)) g.props.hit(q, q.pos.clone(), q.pos.clone().sub(at).normalize(), 50000 + k * 80000, true); g.fx.dust(at.clone().addScaledVector(d, 3), 5, 0.9, d.clone().multiplyScalar(5), 'glass', 0xd4eef8, 0.3); this.ring('iceShot', at, 0.6 + k * 0.4); }
  stomped(at: Vector3, r: number, power: number) { const { g } = this; if (power < 1.2) return; const y = (x: number, z: number) => g.ground.heightAt(x, z); for (let i = 0; i < 8; i++) { const a = (i / 8) * 6.283 + rnd(0.2), q = r * (0.35 + Math.random() * 0.4), x = at.x + Math.cos(a) * q, z = at.z + Math.sin(a) * q; this.spikes(V(x, y(x, z), z), V(Math.cos(a) * 0.7, 1, Math.sin(a) * 0.7).normalize(), 2, 1.2 + Math.random(), 10, q * 0.02); } for (const n of g.combat.npcs) if (n.hostile && n.pos.distanceTo(at) < r * 0.8) g.combat.struck(n, n.pos.clone().sub(at).setY(1.2).normalize(), 10, n.pose.p[1].clone(), true); this.ring('iceFreeze', at, 1); }
  landed(n: Npc, at: Vector3, dir: Vector3, _k: number, big: boolean) { const { g } = this; this.splinters(at, 0.5, 3, dir.clone().multiplyScalar(5)); g.glow.burst(at, 5, 5, 0.06, 0.2, PALE, GLOW); void n; if (big) { let left = 5; for (const q of g.combat.npcs) if (left && q !== n && q.hostile && q.pos.distanceTo(at) < 8) { left--; this.freeze(q); g.glow.bolt(at, q.pose.p[1], 0.05, GLOW, 0.25, 0.05); } this.sheet(n.pos, 2.4); } }

  // ------------------------------------------------------------------ every frame
  private e = new Quaternion(); private sv = V(); private pv = V();
  update(_dt: number, _raw: number) { }
  /** Runs for every hero: ice outlasts the one who made it. */
  tick(dt: number) {
    const { g } = this; if (!this.pieces.length && !this.lances.length && !this.waves.length) { if (this.drawn) { this.drawn = false; this.mesh.begin(); this.mesh.end(); } return; } this.drawn = true; this.fly(dt);
    for (let i = this.waves.length - 1; i >= 0; i--) { const w = this.waves[i]; w.r += w.v * dt; for (const n of g.combat.npcs) if (!w.done.has(n) && n.pos.distanceTo(w.p) < w.r) { w.done.add(n); this.freeze(n, 12); } let left = 3; for (const q of g.props.near(w.p, w.r)) if (left && !w.done.has(q) && !q.held) { w.done.add(q); if (q.armor > 0) g.props.hit(q, q.pos.clone(), q.pos.clone().sub(w.p).normalize(), 90000, true); else if (q.type.mass > 25) { left--; this.rime(q); } } if (w.r > w.R) this.waves.splice(i, 1); }
    for (const [n] of this.frozen) if (n.gone || n.ragdoll || n.ice <= 0) this.free(n); for (const [q, r] of this.rimed) { r.t -= dt; if (q.gone || r.t <= 0) { this.rimed.delete(q); for (const o of r.ice) o.life = q.gone ? 0 : o.t + 1.2; if (q.gone) this.splinters(q.pos, 1, 5); else for (let i = 0, b = q.body; b && i < b.numColliders(); i++) b.collider(i).setFriction(q.type.vehicle ? 0.55 : 0.75); } }
    for (let i = this.sheets.length - 1; i >= 0; i--) if ((this.sheets[i].t -= dt) <= 1) this.sheets.splice(i, 1); for (let i = this.patches.length - 1; i >= 0; i--) if ((this.patches[i].t -= dt) <= 0) this.patches.splice(i, 1); if (this.chill.size > 60) this.chill.clear(); for (const [o, c] of this.chill) { const k = c - dt * 0.25; if (k <= 0) this.chill.delete(o); else this.chill.set(o, k); }
    if (this.sheets.length && (this.slipT -= dt) <= 0) { this.slipT = 0.2; this.slip(); }
    this.mesh.begin(); const eye = g.player.eye; for (let i = this.pieces.length - 1; i >= 0; i--) {
      const o = this.pieces[i]; if (o.wait > 0) { o.wait -= dt; continue; } o.t += dt; if (o.t >= o.life) { if (o.col && o.life > 3 && o.p.y > g.ground.heightAt(o.p.x, o.p.z) + 1 && o.p.distanceTo(eye) < 60) this.splinters(o.p, 1.1, 2); this.drop(this.pieces.indexOf(o)); continue; }
      if (o.solid && !o.col && o.t > 0.45) this.harden(o);
      if (o.prop) { o.p.copy(o.at!).applyQuaternion(o.prop.quat).add(o.prop.pos); o.q.copy(o.prop.quat).multiply(o.turn!); }
      if (o.v) { o.v.y -= 16 * dt; o.p.addScaledVector(o.v, dt); const S = o.spin!; o.q.premultiply(this.e.set(S.x * dt * 0.5, S.y * dt * 0.5, S.z * dt * 0.5, 1)).normalize(); if (o.v.y < 0) { const y = g.ground.heightAt(o.p.x, o.p.z) + o.s.x * 0.4; if (o.p.y < y && o.p.y > y - 2) { o.p.y = y; if (o.v.y < -3) { o.v.set(o.v.x * 0.55, -o.v.y * 0.3, o.v.z * 0.55); S.multiplyScalar(0.5); } else { o.v.set(o.v.x * 0.9, 0, o.v.z * 0.9); S.multiplyScalar(0.8); } } } }
      const grow = o.v ? 1 : clamp(o.t / (o.quick ? 0.09 : 0.16), 0, 1), k = (grow < 1 ? smooth(0, 1, grow) * 1.06 : 1) * (o.v ? Math.min(1, (o.life - o.t) * 2.5) : o.life < 900 ? Math.min(1, (o.life - o.t) / 1.1) : 1); this.sv.copy(o.s); if (o.kind === 'plate' && !o.v) { this.sv.x *= 0.3 + 0.7 * k; this.sv.z *= 0.3 + 0.7 * k; this.sv.y *= Math.max(0.05, k); } else this.sv.multiplyScalar(Math.max(0.02, k)); this.pv.copy(o.p); this.mesh.put(o.kind, this.pv, o.q, this.sv);
    } this.mesh.end();
  }
  private drawn = false;
  /** Feet and tyres find no hold on a frozen street. */
  private slip() {
    const { g } = this, on = (p: Vector3) => this.sheets.some((s) => Math.hypot(s.p.x - p.x, s.p.z - p.z) < s.r * 0.9 && Math.abs(s.p.y - p.y) < 1.6);
    for (const n of g.combat.npcs) if (n.hostile && n.kind !== 'rival' && !n.down && n.ice <= 0 && n.vel.length() > 1.2 && Math.random() < 0.34 && on(n.pos)) { g.combat.knock(n, n.vel.clone().multiplyScalar(1.15).setY(1.6), n.pos.clone().setY(n.pos.y + 0.2)); this.ring('iceSlip', n.pos, 0.5); }
    for (const s of this.sheets) for (const q of g.props.near(s.p, s.r + 1)) if (q.driven && q.type.far && q.armor <= 0 && Math.abs(q.pos.y - s.p.y) < 3) { const b = g.props.loosen(q); b.setAngvel({ x: 0, y: (Math.random() < 0.5 ? -1 : 1) * (3 + Math.random() * 3), z: 0 }, true); for (let i = 0; i < b.numColliders(); i++) b.collider(i).setFriction(0.12); g.props.bail(q); this.ring('iceSlip', q.pos, 1); }
  }
}
