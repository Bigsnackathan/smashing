import type { Vector3 } from 'three';
import type { Game } from '../core/Game';
import type { Npc } from '../combat/Npc';
import type { Prop } from '../city/PropSystem';
import { UP, V, clamp, lerp, smooth } from '../core/util';
import { G } from '../physics/PhysicsSystem';
import type { Kit } from './Kit';

/** Body scale of each size: a toy, a person, a house, and taller than the roofs around him. */
export const SIZES = [0.12, 1.1, 4.2, 12];
const PALE = 0xfffaf0, GLOW = 0xffe2a0, TINY = 0.22;
interface Change { from: number; to: number; t: number; dur: number; beat: number }

/** Changes how big he is, and how big everything else is. */
export class SizeSystem implements Kit {
  readonly ownsBoth = true; level = 1; change: Change | null = null; private apart = 0; private held = false; private keys = [false, false]; private foot = 1; private room = 0; private jumpWas = false; private small = new Map<Npc, { to: number }>(); private ray = [0, 0]; private seen = 1; private hidden = 0;
  constructor(private g: Game) { g.bus.on('footstep', () => this.step()); }
  get on() { return this.g.powers.type === 'bone'; }
  become(on: boolean) { this.change = null; this.level = 1; this.held = false; this.small.clear(); if (!on) this.lens(1); }
  /** A giant comes down like one; a toy weighs nothing. */
  get soft() { return this.g.scaling.scale < 2; }

  // ------------------------------------------------------------------ growing and shrinking
  /** One size up or down. */
  go(by: number) {
    const { g } = this, to = clamp(this.level + by, 0, SIZES.length - 1); if (to === this.level || this.change) return false; const s = g.scaling; this.change = { from: Math.log(s.scale), to: Math.log(SIZES[to]), t: 0, dur: 0.95, beat: 0 }; this.level = to;
    g.bus.emit('power', { kind: by > 0 ? 'sizeUp' : 'sizeDown', p: g.player.pos.clone(), k: to / 3 }); g.haptics.pulse('both', 0.8, 200); if (g.player.grounded && by > 0) g.fx.ring(g.player.pos, 3 + SIZES[to] * 1.3, 0.5); return true;
  }
  private resize(raw: number) {
    const C = this.change; if (!C) return; const { g } = this, { scaling: s, player: p } = g, was = s.scale; C.t += raw; const k = clamp(C.t / C.dur, 0, 1), e = smooth(0, 1, k) + Math.sin(k * Math.PI * 3) * 0.035 * (1 - k); s.scale = Math.exp(lerp(C.from, C.to, e)); s.power = s.scale <= 1.2 ? 1 : clamp(1 + Math.log(s.scale / 1.2) / 2.1, 1, 2);
    const up = C.to > C.from; if (C.t > C.beat * 0.3) { C.beat++; g.bus.emit('transformPulse', { strength: up ? 0.3 + C.beat * 0.25 : 0.25, index: C.beat }); g.haptics.pulse('both', up ? 0.5 + C.beat * 0.15 : 0.4, 110); g.glow.burst(p.pos.clone().setY(p.pos.y + s.height * 0.5), 12, 3 + s.scale * 3, 0.08 * Math.sqrt(s.scale) + 0.04, 0.4, PALE, GLOW); }
    if (up && s.scale > 1.3 && (this.room -= raw) <= 0) { this.room = 0.12; this.burst(s.scale - was > 0 ? 1 : 0.5); }
    if (k >= 1) { s.scale = Math.exp(C.to); this.change = null; if (up && s.scale > 2) { g.combat.blast(p.pos.clone(), 1.5 + s.scale * 0.55, 8 + s.scale * 0.6); if (p.grounded) { g.shock(p.pos.clone(), 4 + s.scale, 1.4 + s.scale * 0.2, 'slam', true); g.ground.crater(p.pos.clone(), 1 + s.scale * 0.22, 0.2 + s.scale * 0.03); } } }
  }
  /** Whatever he has grown into gives way. */
  private burst(k: number) {
    const { g } = this, { player: p, scaling: s } = g, hit = new Set<unknown>(); let left = 3; for (const y of [0.3, 0.6, 0.95]) { const c = p.pos.clone().setY(p.pos.y + s.height * y); g.phys.overlapSphere(c, s.radius * 1.15, G.STATIC, (o, col) => { if (left <= 0 || (o.type !== 'structure' && o.type !== 'landmark') || hit.has(o.ref)) return; hit.add(o.ref); left--; const q = col.projectPoint(c, true)?.point, at = q ? V(q.x, q.y, q.z) : c.clone(), d = at.clone().sub(c); if (d.lengthSq() < 0.01) d.copy(UP); d.normalize(); if (o.type === 'structure') g.destruct.damage(o.ref, at, d, clamp(s.radius * 1.4 * k, 1.2, 5), true); else g.destruct.strike(at, d, 900000, true, 1.5); }); }
  }

  /** So that the far side of the bay is still there for someone the size of a toy. */
  private lens(S: number) { const c = this.g.render.camera, far = S < 0.9 ? 7000 / S : 7000, near = S < 0.5 ? 0.09 : 0.05; if (Math.abs(c.far / far - 1) > 0.05 || c.near !== near || (far === 7000 && c.far !== 7000)) { c.far = far; c.near = near; c.updateProjectionMatrix(); } }

  drive(dt: number, raw: number, _wish: Vector3): boolean {
    const { g } = this, { input, player: p, scaling: s, vr } = g, tap = input.jump && !this.jumpWas; this.jumpWas = input.jump; void dt;
    if (tap && p.grounded) { const S = s.scale; p.vel.y = S < 0.5 ? 15 : S < 2 ? 15 : S < 6 ? 19 : 25; const f = V(p.gaze.x, 0, p.gaze.z).normalize(); if (input.move.y > 0.2) p.vel.addScaledVector(f, S < 0.5 ? 9 : 5 + S * 0.7); p.grounded = false; p.pos.y += 0.06; g.bus.emit('jump', { p: p.pos.clone(), power: S > 2 ? 1 : 0.25 }); if (S > 2) { g.ground.crater(p.pos.clone(), 1 + S * 0.15, 0.2); g.fx.dust(p.pos.clone(), 6, 1 + S * 0.3, V(0, 0.4, 0), 'asphalt'); } g.haptics.pulse('both', 0.6, 110); }
    // Pull yourself apart, or squeeze yourself together
    const both = input.bothTriggers && !g.menu.open; if (vr.active) { const d = input.hands[0].pos.distanceTo(input.hands[1].pos); if (both && !this.held) this.apart = d; if (both && !p.hands.every((h) => h.world.y > p.eye.y)) { if (d - this.apart > 0.26) { if (this.go(1)) this.apart = d; } else if (this.apart - d > 0.2 && this.go(-1)) this.apart = d; if (Math.random() < raw * 30) { const a = p.hands[0].world, b = p.hands[1].world; g.glow.bolt(a, b, 0.008 * s.scale, GLOW, 0.06, 0.06); } } this.held = both; }
    else { const grow = both, less = input.lift < -0.5; if (grow && !this.keys[0]) this.go(1); if (less && !this.keys[1]) this.go(-1); this.keys = [grow, less]; }
    this.resize(raw); return false;
  }

  // ------------------------------------------------------------------ the ray
  /** Right hand: smaller. Left hand: bigger. People only ever get smaller. */
  cast(i: number, on: boolean, _was: boolean, held: number, _dt: number, raw: number) {
    const { g } = this; if (!on || held < 0.1 || g.input.bothTriggers) { this.ray[i] = 0; return; } if (!g.powers.pay(raw * 0.1)) return; const a = g.powers.aimOf(i, 90), S = g.scaling.scale, o = a.hit?.owner, less = i === 1, far = a.from.distanceTo(a.to); g.haptics.pulse(i, 0.25 + Math.random() * 0.15, 26); g.powers.loud.hum = Math.max(g.powers.loud.hum, 0.55);
    const side = V(-a.dir.z, 0, a.dir.x).normalize(), up = side.clone().cross(a.dir).normalize(), n = 9, t = g.player.airTime + performance.now() * 0.012, at = (k: number) => { const r = (less ? 1 - k : k) * 0.16 * Math.sqrt(S) + 0.012, w = k * 16 + (less ? t : -t); return a.from.clone().addScaledVector(a.dir, k * far).addScaledVector(side, Math.cos(w) * r).addScaledVector(up, Math.sin(w) * r); }; for (let k = 0; k < n; k++) g.glow.bolt(at(k / n), at((k + 1) / n), 0.018 * Math.sqrt(S), GLOW, raw * 1.95, 0); g.glow.mote(a.to, V(), 0.3, 0.05, 0.06, PALE, GLOW, 0, 0);
    if ((this.ray[i] += raw) < 0.16 || !o) return; this.ray[i] = -0.25;
    if (o.type === 'npc' || o.type === 'ragdoll') { if (o.ref.hostile) this.shrink(o.ref); else g.combat.alarm(o.ref.pos, 6); } else if (o.type === 'prop') this.scaleProp(o.ref, less ? 0.62 : 1.45, a.dir); else if (o.type === 'structure' || o.type === 'landmark') g.destruct.strike(a.to, a.dir, 260000, true, 0.9); else if (o.type === 'ground') g.ground.crater(a.to, 1.2, less ? 0.25 : 0.12);
  }
  /** Makes a thing smaller or bigger, weight and strength included. */
  private scaleProp(q: Prop, k: number, dir: Vector3) {
    const { g } = this; if (q.gone || q.type.limb || q.armor > 0) { if (!q.gone) g.props.hit(q, q.pos.clone(), dir, 60000, true); return; } const now = q.size ?? 1, to = clamp(now * k, 0.15, 3), m = Math.max(...q.type.half); if (Math.abs(to / now - 1) < 0.05 || (to > now && m * (to / now) > 7)) return;
    g.props.resize(q, to); g.glow.burst(q.pos, 14, 3 + m * 2, 0.1 + m * 0.05, 0.35, PALE, GLOW); g.fx.ring(q.pos, 0.6 + m * 1.6, 0.25); g.bus.emit('power', { kind: k < 1 ? 'sizeLess' : 'sizeMore', p: q.pos.clone(), k: clamp(m / 3, 0.2, 1) });
  }
  shrink(n: Npc) { if (n.kind === 'rival') { this.g.combat.struck(n, this.g.player.gaze.clone().setY(0.2).normalize(), 9, n.pose.p[1].clone(), true); return; } if (!n.hostile || n.state === 'ko' || n.ragdoll || this.small.has(n) || n.scale < 0.4) return; this.small.set(n, { to: n.scale * TINY }); n.hp *= 0.3; n.shocked = Math.max(n.shocked, 0.6); const { g } = this, c = n.pose.p[1].clone(); g.glow.burst(c, 16, 5, 0.1, 0.35, PALE, GLOW); g.bus.emit('power', { kind: 'sizeLess', p: c, k: 0.8 }); }

  // ------------------------------------------------------------------ being huge
  /** Every step of a giant comes down on something. */
  private step() {
    if (!this.on) return; const { g } = this, { player: p, scaling: s } = g, S = s.scale; if (S < 2.5) return; this.foot = -this.foot; const o = this.foot * 0.13 * S, at = p.pos.clone().add(V(Math.cos(p.yaw) * o, 0, -Math.sin(p.yaw) * o)).addScaledVector(V(p.vel.x, 0, p.vel.z), 0.12), r = 0.17 * S; at.y = g.ground.heightAt(at.x, at.z); if (p.pos.y - at.y > 2) return;
    for (const n of g.combat.npcs) if (n.hostile && n.state !== 'ko' && n.pos.distanceTo(at) < r + 0.5) g.combat.struck(n, n.pos.clone().sub(at).setY(0).normalize().setY(0.25).normalize(), 26, n.pose.p[1].clone(), true); for (const q of g.props.near(at, r + 2)) { if (q.held || q.type.limb) continue; const d = Math.hypot(q.pos.x - at.x, q.pos.z - at.z) - Math.max(q.type.half[0], q.type.half[2]) * 0.7; if (d > r || q.pos.y - at.y > s.height * 0.3) continue; if (q.armor > 0 || !q.type.vehicle) g.props.hit(q, q.pos.clone().setY(q.pos.y + q.type.half[1]), V(0, -1, 0), 26000 * S, true); else { q.lastHit = -9; g.props.crush(q, 9); } }
    if (S > 6) { g.ground.crater(at, 1.5, 0.12); g.fx.dust(at, 4, 2.2, V(0, 0.5, 0), 'asphalt'); g.bus.emit('power', { kind: 'sizeStep', p: at, k: clamp(p.vel.length() / 30, 0.4, 1) }); for (const c of g.combat.npcs) if (c.kind === 'civilian' && c.pos.distanceTo(at) < 24) g.combat.alarm(c.pos, 3); }
  }
  /** Both fists into the street, and the street goes up. */
  unleash() {
    const { g } = this, { player: p, scaling: s } = g, S = clamp(s.scale, 1, 12), R = 15 + S * 1.8, at = p.pos.clone(); g.shock(at, R, 4 + S * 0.5, 'slam', true); g.ground.crater(at, 3 + S * 0.35, 0.8); for (let i = 0; i < 6; i++) g.ground.fissure(at.clone(), V(Math.cos(i * 1.047), 0, Math.sin(i * 1.047)), R * 0.9, 0.7 + S * 0.05); g.combat.blast(at, R * 0.7, 18 + S); g.props.blast(at, R * 0.7, 10 + S, true); g.destruct.shatterGlass(at, R * 1.3, 26); g.fx.dust(at, 14, 4 + S * 0.4, V(0, 1, 0), 'asphalt'); g.bus.emit('power', { kind: 'sizeQuake', p: at, k: 1 });
    let n = 5; for (const st of g.destruct.near(at, R * 0.7)) { if (n-- <= 0) break; const e = st.spec, q = V(clamp(at.x, e.x - st.w / 2, e.x + st.w / 2), at.y + 2, clamp(at.z, e.z - st.d / 2, e.z + st.d / 2)), d = q.clone().sub(at).setY(0.1).normalize(); g.destruct.damage(st, q, d, 2.2 + S * 0.3, true); }
    for (const q of g.combat.npcs) if (q.hostile && q.pos.distanceTo(at) < R) this.shrink(q);
  }
  clapped(at: Vector3, k: number, R: number) { const { g } = this, S = g.scaling.scale, d = g.player.gaze.clone(); if (S > 2) { const c = at.clone().addScaledVector(d, R * 0.4); g.combat.blast(c, R * 0.6 + S, 10 + k * 14); g.props.blast(c, R * 0.5 + S, 8 + k * 10, true); g.destruct.shatterGlass(c, R + S * 2, 14 + k * 20); } else for (const n of g.combat.npcs) { const v = n.pose.p[1].clone().sub(at), l = v.length(); if (n.hostile && l < R * 0.7 && v.dot(d) > l * 0.55) this.shrink(n); } g.fx.ring(at, R * 0.5, 0.35); g.bus.emit('power', { kind: 'sizeLess', p: at.clone(), k }); }
  stomped(at: Vector3, r: number, power: number) { const { g } = this, S = g.scaling.scale; if (power < 1.5 || S < 2) return; for (let i = 0; i < 4; i++) g.ground.fissure(at.clone(), V(Math.cos(i * 1.57 + 0.5), 0, Math.sin(i * 1.57 + 0.5)), r, 0.6); g.combat.blast(at, r * 0.6, 12); }
  /** Every fifth blow leaves the whole gang knee high. */
  landed(n: Npc, at: Vector3, dir: Vector3, _k: number, big: boolean) { const { g } = this; if (g.scaling.scale < 0.5) { g.glow.burst(at, 8, 5, 0.03, 0.2, PALE, GLOW); g.combat.knock(n, dir.clone().setY(0).normalize().multiplyScalar(9).setY(7)); } if (!big) return; let left = 6; for (const q of g.combat.npcs) if (left > 0 && q.hostile && q.pos.distanceTo(at) < 10) { left--; this.shrink(q); g.glow.bolt(at, q.pose.p[1], 0.06, GLOW, 0.3, 0.04); } }

  update(dt: number, raw: number) {
    const { g } = this, { player: p, scaling: s } = g, S = s.scale; if (Math.abs(S - this.seen) > 1e-3 || this.seen < 1) { this.seen = S; this.lens(S); }
    for (const [n, q] of this.small) { if (n.gone || n.ragdoll || n.state === 'ko') { this.small.delete(n); continue; } n.scale += (q.to - n.scale) * Math.min(1, dt * 7); if (n.body) { g.phys.removeBody(n.body); n.body = null; } if (n.scale < q.to * 1.03) { n.scale = q.to; this.small.delete(n); } }
    // Nobody looks down for somebody the size of a can
    if (S < 0.4 && (this.hidden -= raw) < 0) { this.hidden = 0.3; for (const n of g.combat.npcs) if (n.hostile && !n.down && n.state !== 'ko' && n.pos.distanceTo(p.pos) > 3) { n.aware = 0; if (n.state === 'chase' || n.state === 'aim') n.go('idle'); } }
    if (Math.random() < raw * 9) { const h = p.hands[Math.random() < 0.5 ? 0 : 1].world; g.glow.mote(h.clone().add(V((Math.random() - 0.5) * 0.14 * S, (Math.random() - 0.5) * 0.14 * S, (Math.random() - 0.5) * 0.14 * S)), V(0, 0.15 * S, 0), 0.022 * S, 0.005 * S, 0.6, PALE, GLOW, 0, 0.5); }
  }
}
