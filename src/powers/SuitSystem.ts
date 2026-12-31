import { Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V, clamp, damp, lerp, smooth } from '../core/util';
import { armor } from '../player/Armor';

/** Seconds both triggers are held before the suit answers, and before it is sent away again. */
export const CALL_TIME = 0.65, LEAVE_TIME = 0.7;
/** When each piece locks on, in seconds after the call. Hands first, where you can see them, and the visor last. */
const LOCK: [RegExp, number, string][] = [
  [/^handR/, 0.95, 'handR'], [/^handL/, 1.05, 'handL'], [/^gauntletR/, 1.25, 'foreR'], [/^gauntletL/, 1.35, 'foreL'], [/^cannonR/, 1.5, 'foreR'], [/^cannonL/, 1.58, 'foreL'], [/^upperR/, 1.72, 'armR'], [/^upperL/, 1.78, 'armL'], [/^shoulderR/, 1.95, 'shoR'], [/^shoulderL/, 2.02, 'shoL'],
  [/^spine/, 1.9, 'chest'], [/^back/, 2.05, 'chest'], [/^chestR/, 2.2, 'chest'], [/^chestL/, 2.28, 'chest'], [/^core/, 2.42, 'chest'], [/^side/, 2.36, 'chest'], [/^belly/, 2.48, 'spine'], [/^belt/, 2.55, 'hips'], [/^hipR/, 2.6, 'hips'], [/^hipL/, 2.64, 'hips'],
  [/^thighR/, 2.45, 'legR'], [/^thighL/, 2.52, 'legL'], [/^kneeR/, 2.66, 'shinR'], [/^kneeL/, 2.72, 'shinL'], [/^shinR/, 2.76, 'shinR'], [/^shinL/, 2.82, 'shinL'], [/^bootR/, 2.92, 'footR'], [/^bootL/, 2.98, 'footL'], [/^finR/, 2.86, 'chest'], [/^finL/, 2.92, 'chest'], [/^collar/, 3.05, 'chest'], [/^helmet/, 3.2, 'head'], [/^jaw/, 3.34, 'head'], [/^visor/, 3.5, 'head'],
];
/** From the call to the last click, and how long the suit takes to leave. */
export const CALL = 3.9, LEAVE = 1.7; /** When his legs are covered, and when his feet are: until then he keeps his trousers and shoes. */
const PLATED = 2.72, SHOD = 2.98, FLIGHT = 0.85, SETTLE = 0.16;
interface Piece { i: number; name: string; at: number; bone: string; from: Vector3; via: Vector3; axis: Vector3; turns: number; flash: number; here: boolean; seen: boolean; last: Vector3 }

/**
 * An ordinary teenager with an extraordinary suit of armor. Holding both triggers calls it: a woven layer runs up the arms,
 * then the plates come in from the sky, one after another, and lock on around him. The same hold with both fists together sends it off.
 */
export class SuitSystem {
  state: 'off' | 'calling' | 'on' | 'leaving' = 'off'; t = 0; hold = 0; private armed = true; private tick = 0; private list: Piece[] = []; private surge = 0; private flap = 0; private m = V();
  /** Arms held a little away from the body while plates arrive, seen from outside. 0 to 1. */
  pose = 0;
  constructor(private g: Game) {}
  private get mine() { return this.g.powers.type === 'steel'; }
  /** Worn and powered. */
  get on() { return this.mine && this.state === 'on'; }
  get busy() { return this.mine && (this.state === 'calling' || this.state === 'leaving'); }
  /** No suit, no powers: just a kid. */
  get kid() { return this.mine && this.state !== 'on'; }
  /** Both fists together in front of the chest, which is how the suit is sent away. */
  get together() { const { player: p, scaling: s, vr } = this.g, [a, b] = p.hands; return vr.active && a.tracked && b.tracked && a.world.distanceTo(b.world) < 0.26 * s.rigScale && Math.max(a.world.y, b.world.y) < p.eye.y - 0.08 * s.rigScale; }

  private pieces() {
    if (this.list.length) return this.list; for (const [i, name] of armor.pieces.entries()) { const r = LOCK.find(([k]) => k.test(name)); this.list.push({ i, name, at: r ? r[1] : 0, bone: r ? r[2] : 'hips', from: V(), via: V(), axis: V(0, 1, 0), turns: 0, flash: 0, here: false, seen: false, last: V() }); } return this.list;
  }
  /** Puts him in the suit, or out of it, without any show. */
  wear(on: boolean) {
    const { scaling: s, transform: t } = this.g; this.state = on ? 'on' : 'off'; this.t = this.hold = this.pose = 0; this.armed = false; this.surge = 0; s.power = t.stage = on ? 1 : 0; s.scale = on ? 1.1 : 1; for (const p of this.pieces()) { p.here = on; p.flash = 0; } this.show();
  }
  /** Leaves the hero to somebody else. */
  clear() { this.state = 'off'; this.t = this.hold = this.pose = this.surge = 0; for (const p of this.pieces()) { p.here = false; p.flash = 0; } this.show(); }

  /** Lights up the pieces whose name starts like this: a shot leaving, a blow landing. */
  kick(name: string, k: number) { for (const p of this.pieces()) if (p.name.startsWith(name)) p.flash = Math.max(p.flash, k); }

  call() {
    if (!this.mine || this.state !== 'off') return; const { g } = this, { player: p, bus } = g; this.state = 'calling'; this.t = 0; this.surge = 0;
    const f = V(p.gaze.x, 0, p.gaze.z).normalize(), side = V(-f.z, 0, f.x), sky = p.pos.clone().addScaledVector(f, 46).add(V(0, 34, 0));
    for (const q of this.pieces()) { // they come out of one spot in the sky ahead, fan out, and swing in from their own side
      const R = q.name.endsWith('R') ? 1 : q.name.endsWith('L') ? -1 : 0, back = /^(back|spine|fin|helmet)/.test(q.name); q.here = q.seen = false; q.flash = 0; q.from.copy(sky).sub(p.pos).addScaledVector(side, (Math.random() - 0.5) * 9).add(V(0, (Math.random() - 0.5) * 6, 0));
      q.via.copy(f).multiplyScalar(back ? -3.4 : 2.2 + Math.random()).addScaledVector(side, R * (2.2 + Math.random() * 1.6) + (R ? 0 : (Math.random() - 0.5) * 2)).add(V(0, /^(boot|shin|knee|thigh)/.test(q.name) ? 0.2 : 1.2 + Math.random(), 0)); q.axis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(); q.turns = (Math.random() < 0.5 ? -1 : 1) * (4 + Math.random() * 5);
    }
    this.sky.copy(sky); g.glow.burst(sky, 18, 14, 1.2, 0.6, 0xffffff, g.powers.def.glow); g.glow.mote(sky, V(), 6, 1, 0.5, 0xffffff, g.powers.def.glow, 0, 0); bus.emit('suit', { kind: 'call', p: sky.clone(), k: 1, piece: '' }); g.haptics.pulse('both', 0.9, 160);
  }
  private sky = V();
  leave() {
    if (!this.on) return; const { g } = this; if (!g.player.grounded || g.powers.flying) { g.bus.emit('toast', { text: 'LAND FIRST' }); return; }
    this.state = 'leaving'; this.t = 0; for (const q of this.pieces()) { const a = Math.random() * 6.28; q.from.set(Math.cos(a) * 14, 42 + Math.random() * 12, Math.sin(a) * 14); q.via.set(Math.cos(a) * 1.5, 1.4, Math.sin(a) * 1.5); q.axis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(); q.turns = 5; q.seen = false; }
    g.bus.emit('suit', { kind: 'leave', p: g.player.pos.clone().setY(g.player.pos.y + 1), k: 1, piece: '' }); g.haptics.pulse('both', 0.7, 200);
  }

  update(raw: number) {
    if (!this.mine) return; const { g } = this, { input, haptics, player: p, scaling: s, transform: t, vr, glow } = g, up = p.hands.every((h) => h.world.y > p.eye.y + 0.02);
    // The gesture. Without the suit any hold will do; with it both triggers mean fire, so the fists have to come together (one key on a keyboard)
    const ask = input.bothTriggers && p.downed <= 0 && !g.menu.open && !this.busy && (this.state === 'off' || (vr.active ? this.together && !up : true));
    if (!input.bothTriggers) this.armed = true; const full = this.state === 'off' ? CALL_TIME : LEAVE_TIME;
    if (ask && this.armed) {
      this.hold += raw; this.tick -= raw; const k = this.hold / full; if (this.tick <= 0) { this.tick = 0.11 - k * 0.06; haptics.pulse('both', 0.15 + k * 0.6, 34); }
      if (this.state === 'off') for (const h of p.hands) if (Math.random() < raw * 60 * k) { const a = this.t + Math.random() * 6.28; glow.mote(h.world.clone().add(V(Math.cos(a) * 0.12, (Math.random() - 0.5) * 0.12, Math.sin(a) * 0.12)), V(-Math.sin(a), 0.6, Math.cos(a)).multiplyScalar(0.7), 0.022, 0.006, 0.4, g.powers.def.hot, g.powers.def.glow, 0, 0); }
      if (this.hold >= full) { this.hold = 0; this.armed = false; if (this.state === 'off') this.call(); else this.leave(); }
    } else this.hold = Math.max(0, this.hold - raw * 3);

    if (this.state === 'calling') {
      this.t += raw; const k = smooth(1.1, 3.4, this.t); s.scale = lerp(1, 1.1, k); s.power = lerp(0, 0.45, k); this.pose = smooth(0.1, 0.6, this.t) * (1 - smooth(3.3, 3.8, this.t));
      if (this.t >= 3.5 && !this.surge) this.powerUp(); if (this.t >= CALL) { this.state = 'on'; s.power = t.stage = 1; s.scale = 1.1; }
    } else if (this.state === 'leaving') { this.t += raw; const k = smooth(0, LEAVE * 0.8, this.t); s.scale = lerp(1.1, 1, k); s.power = lerp(0.45, 0, k); t.stage = 0; this.pose = Math.sin(clamp(this.t / LEAVE, 0, 1) * Math.PI) * 0.7; if (this.t >= LEAVE) this.wear(false); }
    this.surge = Math.max(this.state === 'calling' ? this.surge : 0, this.surge - raw * 1.2); if (this.state === 'on' && this.surge > 0) this.surge = Math.max(0, this.surge - raw);
    this.move(raw); this.show(raw);
  }
  /** The last plate is on: everything lights up at once. */
  private powerUp() {
    const { g } = this, { player: p } = g, c = p.pos.clone().setY(p.pos.y + 1.1); this.surge = 1; for (const q of this.list) q.flash = Math.max(q.flash, 0.8); g.fx.ring(p.pos, 9, 0.5); g.glow.burst(p.pos.clone().setY(p.pos.y + 0.2), 26, 9, 0.16, 0.5, 0xffffff, g.powers.def.glow);
    g.shock(p.pos, 7, 1.6, 'transform', true); g.fx.dust(p.pos.clone().setY(p.pos.y + 0.1), 5, 1.6, V(0, 0.2, 0), 'asphalt'); for (const i of [0, 1]) g.haptics.blow(i, 1.5, 'metal'); g.combat.awe(p.pos, 22, 0.6); g.bus.emit('suit', { kind: 'ready', p: c, k: 1, piece: '' }); g.powers.energy = 1;
  }
  private place = V(); private vel = V();
  private move(raw: number) {
    const { g } = this, suit = g.avatar.suit, { glow, haptics, bus } = g, live = g.powers.def.glow, S = g.scaling.scale; if (this.state === 'off') return;
    for (const q of this.list) {
      const pos = suit.pos[q.i], spin = suit.spin[q.i]; q.flash = Math.max(0, q.flash - raw * 3.2);
      if (/^(under|hood)$/.test(q.name)) { q.here = this.state === 'on' || (this.state === 'calling' ? this.t > (q.name === 'under' ? PLATED : 3.1) : this.t < (q.name === 'under' ? 0.2 : 0.1)); pos.set(0, 0, 0, q.here ? 0 : -1); continue; }
      if (this.state === 'on') { pos.set(0, 0, 0, 0); spin.set(0, 0, 0, q.flash); continue; }
      let k: number; if (this.state === 'calling') { if (q.here) { const s = clamp((this.t - q.at) / SETTLE, 0, 1); pos.set(0, 0, 0, (1 - s) * 0.5); spin.set(0, 0, 0, q.flash); continue; } k = (this.t - (q.at - FLIGHT)) / FLIGHT; } else k = 1 - (this.t - 0.1 - (3.5 - q.at) * 0.16) / 0.95;
      if (k <= 0) { pos.set(0, 0, 0, -1); q.seen = false; continue; }
      if (k >= 1) { pos.set(0, 0, 0, 0); spin.set(0, 0, 0, q.flash); if (this.state === 'calling') { q.here = true; q.flash = 1; this.lock(q, haptics, bus, live, S); } continue; }
      // Fast out of the sky, a breath in front of the body, then home
      const e = 1 - (1 - k) ** 2.4, a = (1 - e) ** 2, b = 2 * e * (1 - e); this.place.copy(q.from).multiplyScalar(a).addScaledVector(q.via, b * 0.9); pos.set(this.place.x, this.place.y, this.place.z, 0.5 + 2.2 * (1 - e)); const w = q.turns * (1 - e) ** 1.4; spin.set(q.axis.x * w, q.axis.y * w, q.axis.z * w, 0.25 + 0.6 * (1 - e)); q.here = false;
      const at = this.m.setFromMatrixPosition(g.avatar.bone(q.bone).matrixWorld).add(this.place); if (q.seen && raw > 0) { this.vel.copy(at).sub(q.last); const l = this.vel.length(); if (l > 1.3 && l < 24) { glow.bolt(q.last, at, 0.03, live, 0.22, 0); q.last.copy(at); } if (Math.random() < raw * 26 && (g.player.thirdPerson && !g.vr.active || at.distanceToSquared(g.player.eye) > 4)) glow.mote(at, V(), 0.05, 0.01, 0.35, g.powers.def.hot, live, 0, 0); } else q.last.copy(at); q.seen = true;
    }
  }
  private lock(q: Piece, haptics: Game['haptics'], bus: Game['bus'], live: number, S: number) {
    const { g } = this, at = V().setFromMatrixPosition(g.avatar.bone(q.bone).matrixWorld), big = /^(chest|back|helmet|shoulder)/.test(q.name); if (!/^(visor|jaw|helmet|collar)/.test(q.name) || g.player.thirdPerson) g.glow.burst(at, big ? 7 : 4, 2.4, 0.03 * S, 0.22, 0xffffff, live);
    const side = q.name.endsWith('R') ? 1 : q.name.endsWith('L') ? 0 : -1; if (side >= 0 && /^(hand|gauntlet|cannon|upper|shoulder)/.test(q.name)) haptics.blow(side, 0.9, 'metal'); else haptics.pulse('both', big ? 0.7 : 0.4, big ? 90 : 50); bus.emit('suit', { kind: 'lock', p: at, k: big ? 1 : 0.6, piece: q.name });
  }
  /** Hands the state over to the shaders. */
  private show(raw = 0) {
    const { g } = this, a = g.avatar; if (!a) return; const { suit } = a, w = this.state === 'off' ? 0 : this.state === 'on' ? 1 : this.state === 'calling' ? clamp(this.t / 1.15, 0, 1) : 1 - clamp((this.t - 0.55) / 0.95, 0, 1), p = g.powers, fly = p.flying && this.on;
    a.woven = this.mine ? w : 0; a.sealed = this.mine && (this.state === 'on' || (this.state === 'calling' ? this.t > 3.3 : this.state === 'leaving' && this.t < 0.12)); if (g.render.reflect) g.render.reflect.wait = this.busy; const over = this.mine && this.state === 'on'; a.legs = !over && !(this.mine && (this.state === 'calling' ? this.t > PLATED : this.state === 'leaving' && this.t < 0.2)); a.shod = !over && !(this.mine && (this.state === 'calling' ? this.t > SHOD : this.state === 'leaving' && this.t < 0.2)); suit.body.visible = this.mine && this.state !== 'off'; suit.head.visible = suit.body.visible && !(this.state === 'calling' && this.t < 2.2) && !(this.state === 'leaving' && this.t > 1.2); if (this.state === 'on') for (const q of this.list) { suit.pos[q.i].set(0, 0, 0, 0); suit.spin[q.i].set(0, 0, 0, q.flash); }
    this.flap += ((fly ? 0.55 + 0.45 * clamp(g.player.vel.length() / 60, 0, 1) : this.surge * 0.8) - this.flap) * damp(7, raw); suit.u.uFlap.value = this.flap; suit.u.uHurt.value = this.on ? clamp(1 - g.player.health / 100, 0, 1) : 0; suit.u.uHeat.value = Math.max(this.surge, p.charge, fly && p.boost ? 0.5 : 0, p.rush[0], p.rush[1]); suit.u.uLive.value = this.state === 'on' ? 0.55 + 0.45 * p.energy + (p.energy < 0.12 ? 0.25 * Math.sin(this.beat += raw * 22) : 0) : this.state === 'calling' ? 0.18 + 0.82 * this.surge : 0.4;
  }
  private beat = 0;
}
