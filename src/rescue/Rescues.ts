import { Quaternion, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V, clamp, damp } from '../core/util';
import type { Npc } from '../combat/Npc';
import type { Prop } from '../city/PropSystem';
import type { Structure } from '../destruction/Structure';
import { G, GROUPS } from '../physics/PhysicsSystem';
import type { Lifted, Piece } from '../world/Landmarks';
import { FOOTBRIDGE, TRAM } from '../world/WorldMap';

export type RescueId = 'fall' | 'span' | 'tram';
export interface Place { id: RescueId; name: string; hint: string; at: Vector3; time: number }
/** Somebody in trouble, and how far along that is. */
interface Soul { n: Npc; state: 'wait' | 'warn' | 'fall' | 'held' | 'safe' | 'lost'; t: number; to: Vector3; /** How fast he was falling a moment ago. */ vy: number }
/** A roof edge with clear ground below: where it is, which way is out, and how high. */
interface Ledge { s: Structure; mid: Vector3; out: Vector3; along: Vector3; half: number }

const CREW = 98, DOWN = V(0, -1, 0);
/** What falls slower than this has been caught, one way or another. */
const SOFT = 7.5;
/** Full speed of the tram, metres a second. */
const FULL = 18, NOSE = 6.5, GAP = 13.4;

/** People who need a hero: catch them off a roof, hold a bridge up while they cross, stop a tram that cannot stop itself. */
export class Rescues {
  private id: RescueId | null = null; private t = 0; private souls: Soul[] = []; verdict = ''; score: number | undefined;
  constructor(private g: Game) {}
  /** Where the three of them begin. */
  places(): Place[] {
    const l = this.ledge(V(-90, 0, -60)), at = l ? l.mid.clone().addScaledVector(l.out, 7).setY(0) : V(-51, 0, -50);
    return [
      { id: 'fall', name: 'FALLING', hint: 'Catch them before they hit the street', at, time: 120 },
      { id: 'span', name: 'HOLD THE BRIDGE', hint: 'Stand under it and push up with both hands', at: V(FOOTBRIDGE.x + 9.2, 0, FOOTBRIDGE.z + 11), time: 90 },
      { id: 'tram', name: 'RUNAWAY TRAM', hint: 'Get in front of it and push back', at: V(TRAM.x - 9.2, 0, -24), time: 120 },
    ];
  }
  line() {
    const n = (s: Soul['state']) => this.souls.filter((q) => q.state === s).length;
    if (this.id === 'fall') return `${n('safe')} safe, ${n('wait') + n('warn') + n('fall') + n('held')} to go`;
    if (this.id === 'span') return this.held ? `${n('safe')} of ${this.souls.length} across` : 'Push it up!';
    return this.tram.length ? `${Math.round(this.v * 3.6)} km/h, ${Math.max(0, Math.round(TRAM.end - this.nose))} m left` : 'It is coming';
  }
  start(id: RescueId) { this.stop(); this.id = id; this.t = 0; this.verdict = 'Out of time'; this.score = undefined; if (id === 'fall') this.startFall(); else if (id === 'span') this.startSpan(); else this.startTram(); }
  /** Whatever was going on is over, and nobody is left hanging. */
  stop() {
    const { g } = this; g.player.shoved = null;
    for (const q of this.souls) { q.n.spared = false; if (q.state === 'held') this.putDown(q); else if (!q.n.ragdoll && !q.n.gone && q.n.pos.y > g.ground.heightAt(q.n.pos.x, q.n.pos.z) + 2) q.n.gone = true; }
    if (this.rig) { g.landmarks.seat(this.rig); this.rig = null; } for (const p of this.tram) if (!p.gone && p.driven && this.v > 0.3) g.props.remove(p); this.souls = []; this.id = null;
  }
  /** One frame. True or false when it is decided. */
  update(dt: number, raw: number): boolean | null { this.t += dt; return this.id === 'fall' ? this.fall(dt, raw) : this.id === 'span' ? this.span(dt, raw) : this.id === 'tram' ? this.run(dt, raw) : false; }

  // ------------------------------------------------------------------ people
  private soul(x: number, y: number, z: number, yaw: number): Soul { const n = this.g.combat.spawn('civilian', x, z, CREW); n.pos.set(x, y, z); n.home.copy(n.pos); n.high = y > 0.5; n.yaw = yaw; n.go('idle'); n.spared = true; const q: Soul = { n, state: 'wait', t: 0, to: n.pos.clone(), vy: 0 }; this.souls.push(q); return q; }
  /** Keeps somebody where he is, whatever else is on his mind. */
  private stay(n: Npc) { if (n.state !== 'idle') n.go('idle'); n.t = 0; n.vel.set(0, 0, 0); n.think = 1; n.fear = 0; n.vy = 0; }
  private saved(q: Soul) { q.state = 'safe'; this.g.audio.play('chime', null, 0.4, 1 + this.souls.filter((o) => o.state === 'safe').length * 0.06); this.g.haptics.pulse('both', 0.35, 60); this.g.transform.addRage(0.04); }

  // ------------------------------------------------------------------ falling
  private roof: Ledge | null = null; private next = 0;
  /** The nearest roof edge at a good height with an open street under it. */
  private ledge(at: Vector3): Ledge | null {
    const { g } = this, L = g.city.structures.filter((s) => s.spec.kind === 'building' && !s.active && s.spec.y < 1 && s.height > 17 && s.height < 28 && s.w > 11 && s.d > 9).sort((a, b) => Math.hypot(a.spec.x - at.x, a.spec.z - at.z) - Math.hypot(b.spec.x - at.x, b.spec.z - at.z));
    for (const s of L.slice(0, 40)) for (const side of [0, 1, 2, 3]) {
      const out = [V(0, 0, 1), V(1, 0, 0), V(0, 0, -1), V(-1, 0, 0)][side], along = V(out.z, 0, -out.x), half = s.bays(side) * s.bayWidth(side) / 2 - 1.6, c = V(s.spec.x, 0, s.spec.z).addScaledVector(out, s.reach(side));
      const top = g.phys.ray(c.clone().addScaledVector(out, -1).setY(200), DOWN, 200, G.STATIC); if (!top || Math.abs(200 - top.t - s.spec.y - s.height) > 1.5) continue;
      let free = true; for (const k of [-1, 0, 1]) for (const d of [1.2, 3, 5]) { const h = g.phys.ray(c.clone().addScaledVector(out, d).addScaledVector(along, k * half).setY(190), DOWN, 189.5, G.STATIC); if (h) free = false; } if (!free) continue;
      return { s, mid: c.setY(200 - top.t), out, along, half };
    }
    return null;
  }
  private startFall() {
    const l = (this.roof = this.ledge(this.roof && !this.roof.s.active ? this.roof.mid : V(-90, 0, -60))); if (!l) return; const yaw = Math.atan2(-l.out.x, -l.out.z), e = l.s.extras.find((q) => q.kind === 'parapet'), wall = e && !e.gone ? Math.max(0, e.box[1] + e.box[4] - l.mid.y) : 0; // up on the parapet, where the heat has driven them
    for (let i = 0; i < 6; i++) { const p = l.mid.clone().addScaledVector(l.along, ((i / 5) * 2 - 1) * l.half).addScaledVector(l.out, -0.1); this.soul(p.x, l.mid.y + wall, p.z, yaw); }
    this.next = 3; this.g.bus.emit('scream', { p: l.mid.clone() });
  }
  private fall(dt: number, raw: number): boolean | null {
    const { g } = this, l = this.roof, p = g.player; if (!l) { this.verdict = 'No roof left to fall from'; return false; }
    if (Math.random() < raw * 22) { const at = l.mid.clone().addScaledVector(l.along, (Math.random() * 2 - 1) * l.half).addScaledVector(l.out, -2.6); g.glow.flame(at.setY(at.y + 0.6), 2.2, V(0, 2.5, 0)); if (Math.random() < 0.35) g.fx.dust(at.setY(at.y + 2), 1, 2.2, V(0.4, 2.4, 0), 'asphalt', 0x2c2a29, 0.5); } // the roof behind them burns
    const left = this.souls.filter((q) => q.state === 'wait'); this.next -= dt;
    if (this.next <= 0 && left.length) { const n = this.t > 22 && left.length > 1 && Math.random() < 0.5 ? 2 : 1; for (let i = 0; i < n; i++) { const q = left.splice(Math.floor(Math.random() * left.length), 1)[0]; q.state = 'warn'; q.t = 2.6 + i * 0.9; const u = q.n.pos.clone().addScaledVector(l.out, 3.2).setY(0); g.hud.ping(u, q.t + 2.6); g.bus.emit('scream', { p: q.n.pos.clone() }); } this.next = Math.max(4.2, 7.4 - this.t * 0.06); }
    let k = 0;
    for (const q of this.souls) {
      const { n } = q; if (q.state === 'safe' || q.state === 'lost') continue; q.t -= dt;
      if (n.gone) { q.state = 'lost'; continue; }
      if (q.state === 'wait' || q.state === 'warn') {
        if (n.ragdoll) { q.state = 'fall'; q.t = 0; continue; } // whatever it was, he has been knocked off
        this.stay(n); n.pos.copy(q.to); if (q.state === 'warn') { n.yaw += Math.sin(this.t * 17) * 0.03; if (q.t <= 0) { q.state = 'fall'; q.t = 0; n.hp = 30; g.combat.knock(n, l.out.clone().multiplyScalar(2.7).setY(2.4)); g.bus.emit('scream', { p: n.pos.clone() }); } }
        continue;
      }
      if (q.state === 'held') { this.hold(q, k++, raw); continue; }
      // On the way down. The air holds them up a little, so there is time to get there
      const r = n.ragdoll, b = r?.bodies; if (!b) { q.state = n.pos.y > g.ground.heightAt(n.pos.x, n.pos.z) + 3 ? 'wait' : -q.t > 1 ? 'lost' : 'fall'; continue; }
      const c = b[0].translation(), v = b[0].linvel(); if (v.y < -12.5) for (const x of b) { const w = x.linvel(); if (w.y < -12.5) x.setLinvel({ x: w.x, y: -12.5 - (w.y + 12.5) * -0.2, z: w.z }, true); }
      const at = V(c.x, c.y, c.z), S = g.scaling.scale, chest = p.pos.clone().setY(p.pos.y + g.scaling.height * 0.62), near = Math.min(...p.hands.map((h) => h.world.distanceTo(at)), chest.distanceTo(at) - 0.3 * S);
      if (near < (g.vr.active ? 0.85 : 1.35) * S + 0.35 && p.downed <= 0) { q.state = 'held'; q.t = 0; for (const x of b) for (let i = 0; i < x.numColliders(); i++) x.collider(i).setCollisionGroups(GROUPS.held); g.bus.emit('grab', { hand: 1, mass: 80 }); g.haptics.pulse('both', 0.9, 140); g.hitStop = Math.max(g.hitStop, 0.05); n.thrown = false; continue; }
      const low = c.y - g.ground.heightAt(c.x, c.z); if (low < 1 || (r.onFloor && -q.t > 0.5)) { if (q.vy > -SOFT) this.saved(q); else { q.state = 'lost'; g.bus.emit('splat', { p: at, dir: DOWN.clone(), strength: 1, speed: 12, material: 'asphalt', through: false }); } }
      q.vy = v.y;
    }
    const n = (s: Soul['state']) => this.souls.filter((q) => q.state === s).length, lost = n('lost'), safe = n('safe');
    if (lost > 2) { this.verdict = `${safe} of ${this.souls.length} caught`; return false; }
    if (safe + lost === this.souls.length) { this.verdict = `${safe} of ${this.souls.length} caught`; return true; }
    return null;
  }
  /** Carried in his arms, or over a shoulder when there are more, and set down as soon as he stands on the street. */
  private hold(q: Soul, k: number, raw: number) {
    const { g } = this, p = g.player, b = q.n.ragdoll?.bodies; if (!b) { q.state = 'safe'; return; } q.n.t = 0;
    const S = g.scaling.scale, f = p.gaze.clone().setY(0).normalize(), side = V(-f.z, 0, f.x), to = p.pos.clone().setY(p.pos.y + g.scaling.height * (k ? 0.74 : 0.52)).addScaledVector(f, k ? 0.12 * S : 0.42 * S + 0.1).addScaledVector(side, k ? (k % 2 ? 0.42 : -0.42) * S : 0);
    const c = b[1].translation(), v = to.sub(V(c.x, c.y, c.z)).multiplyScalar(14).clampLength(0, 30).add(p.vel); for (const x of b) { const w = x.linvel(); x.setLinvel({ x: w.x + (v.x - w.x) * 0.8, y: w.y + (v.y - w.y) * 0.8, z: w.z + (v.z - w.z) * 0.8 }, true); const a = x.angvel(); x.setAngvel({ x: a.x * 0.8, y: a.y * 0.8, z: a.z * 0.8 }, true); }
    const down = p.grounded && p.pos.y < g.ground.heightAt(p.pos.x, p.pos.z) + 1.2 && Math.hypot(p.vel.x, p.vel.z) < 9; q.t = down ? Math.max(0, q.t) + raw : 0; if (q.t > 0.55) { this.putDown(q); this.saved(q); }
  }
  private putDown(q: Soul) {
    const { g } = this, { n } = q, b = n.ragdoll?.bodies; if (!b) return; for (const x of b) { x.setLinvel({ x: 0, y: 0, z: 0 }, true); for (let i = 0; i < x.numColliders(); i++) x.collider(i).setCollisionGroups(GROUPS.ragdoll); } n.hp = 30; n.ragdoll!.rise(); g.combat.beginGetup(n); n.spared = false; q.state = 'safe';
  }

  // ------------------------------------------------------------------ the bridge
  private rig: Lifted | null = null; private sag = 0; private held = false; private weight = 0; private sink = 0; private told = 0; private tilt = 0;
  private get deck(): Piece | null { const L = this.g.landmarks.list.filter((p) => p.name === 'footbridge'); return L.sort((a, b) => b.h.x - a.h.x)[0] ?? null; }
  private startSpan() {
    const { g } = this, B = FOOTBRIDGE; for (const p of g.landmarks.list) if (p.name === 'footbridge' && p.gone) g.landmarks.restore(p); // put up again after the last time
    for (let i = 0; i < 6; i++) { const q = this.soul(B.x - 3.9 + i * 1.5, B.y, B.z + (i % 2 ? 0.8 : -0.7), i < 3 ? Math.PI / 2 : -Math.PI / 2); q.to.set(B.x + (i < 3 ? -1 : 1) * (6.4 + (i % 3) * 0.9), B.y, q.n.pos.z); }
    this.sag = this.sink = this.weight = this.tilt = 0; this.held = false; this.told = 2.5; for (const c of [...g.traffic.cars]) if (Math.hypot(c.prop.pos.x - B.x, c.prop.pos.z - B.z) < 26) g.props.remove(c.prop); // the street is closed
    g.bus.emit('failing', { p: V(B.x, B.y, B.z), size: 12 });
  }
  private span(dt: number, raw: number): boolean | null {
    const { g } = this, B = FOOTBRIDGE, p = g.player, S = g.scaling.scale;
    for (const c of g.traffic.cars) if (Math.abs(c.prop.pos.x - B.x) < 8 && Math.abs(c.prop.pos.z - B.z) < 34) { c.v = 0; c.stuck = 0; }
    if (!this.rig) { // first it groans
      if (Math.random() < raw * 12) g.fx.dust(V(B.x + (Math.random() < 0.5 ? -5.2 : 5.2), B.y - 0.5, B.z + Math.random() * 3 - 1.5), 1, 0.35, V(0, -1, 0), 'concrete'); for (const q of this.souls) this.stay(q.n);
      if (this.t < 2.2) return null; const d = this.deck; this.rig = d && g.landmarks.lift(d); if (!this.rig) { this.verdict = 'The bridge is gone'; return false; }
      for (const x of [-5.2, 5.2]) { g.fx.chips(V(B.x + x, B.y - 0.3, B.z), V(0, -2, 0), 9, 0.14, 'concrete', 1.4); g.fx.dust(V(B.x + x, B.y - 0.4, B.z), 3, 0.8, V(0, -1, 0), 'concrete'); } g.bus.emit('blockHit', { p: V(B.x, B.y, B.z), speed: 9, size: 5 }); for (const q of this.souls) g.bus.emit('scream', { p: q.n.pos.clone() });
    }
    const d = this.rig.p, bottom = d.c.y - 0.85, under = Math.abs(p.pos.x - d.c.x) < d.h.x && Math.abs(p.pos.z - d.c.z) < d.h.z + 0.25 * S && p.pos.y < bottom && p.downed <= 0;
    // What his hands are doing: raised above the brow, flat against the steel
    let hands = 0, high = 0, lean = 0; if (under) { if (g.vr.active) for (const h of p.hands) { if (h.world.y > p.eye.y + 0.06 * S) { hands++; high += h.world.y; lean += (h.world.x - d.c.x); } } else if (g.input.hands.some((h) => h.grip > 0.5 || h.trigger > 0.5)) { hands = 2; g.desktop.lean(2); high = 2 * (p.eye.y + 0.55 * S); lean = 2 * (p.pos.x - d.c.x); } }
    const top = hands ? high / hands + 0.06 * S : under ? p.eye.y + 0.24 * S : 0, touch = bottom - this.sag; const was = this.held; this.held = hands > 0 && touch <= top + 0.12; if (this.held && !was) { g.haptics.pulse('both', 1, 200); g.bus.emit('blockHit', { p: V(p.pos.x, touch, p.pos.z), speed: 5, size: 3 }); g.fx.dust(V(p.pos.x, touch, p.pos.z), 3, 0.5, DOWN.clone(), 'concrete'); }
    // One hand, and it slowly wins; two hands hold it, and a shove lifts it
    if (this.held) { if (Math.floor(this.weight / 3.1) !== Math.floor((this.weight + dt) / 3.1)) { this.sag += 0.3; g.bus.emit('blockHit', { p: V(d.c.x, touch, d.c.z), speed: 6, size: 3 }); g.haptics.pulse('both', 1, 160); g.fx.dust(V(d.c.x, touch, d.c.z), 4, 0.6, DOWN.clone(), 'concrete'); } // it shifts
      const aim = Math.max(0, bottom - top), gain = hands > 1 ? 1.6 : 0.5; this.sink = 0; this.sag += clamp(aim - this.sag, -gain * dt, 2.5 * dt); this.weight += dt; if (hands < 2) this.sag += 0.22 * dt; g.haptics.pulse('both', 0.16 + 0.1 * Math.sin(this.t * 9), 30); if (Math.random() < raw * 3) g.fx.dust(V(d.c.x + (Math.random() * 2 - 1) * 5, touch, d.c.z + Math.random() * 3 - 1.5), 1, 0.3, DOWN.clone(), 'concrete'); }
    else if (top && touch <= top + 0.05) { this.sink = 0; this.sag = Math.min(this.sag + 2 * dt, bottom - top); if ((this.told -= raw) < 0) { this.told = 4; g.bus.emit('toast', { text: 'PUSH IT UP', sub: g.vr.active ? 'Both hands above your head' : 'Hold E to push' }); } } // it lies on his shoulders
    else { this.sink = Math.min(1.15, this.sink + 1.2 * dt); this.sag += this.sink * dt; }
    this.sag = Math.max(0, this.sag); this.tilt += ((this.held ? clamp(-lean / hands, -3, 3) * 0.012 : Math.sin(this.t * 2.2) * 0.012) * Math.min(1, this.sag) - this.tilt) * damp(4, dt);
    const at = d.c.clone().setY(d.c.y - this.sag + (this.held ? Math.sin(this.t * 21) * 0.006 : 0)), rot = new Quaternion().setFromAxisAngle(V(0, 0, 1), this.tilt), floor = (x: number) => at.y + 0.35 + Math.tan(this.tilt) * (x - at.x);
    g.landmarks.carry(this.rig, at, rot);
    // The people on it: nobody dares to move until it stops falling
    for (const q of this.souls) {
      const { n } = q; if (n.ragdoll || n.gone) { if (q.state !== 'lost' && q.state !== 'safe') q.state = 'lost'; continue; } const off = Math.abs(n.pos.x - d.c.x) > d.h.x;
      if (q.state === 'wait' && this.held && this.weight > 1.2 + [2, 1, 0, 0, 1, 2][this.souls.indexOf(q)] * 3.2 + (q.to.x > B.x ? 1.5 : 0)) q.state = 'warn';
      if (q.state === 'warn' && this.held) { const s = Math.sign(q.to.x - n.pos.x); if (n.state !== 'walk') n.go('walk'); n.target.copy(q.to); n.think = 1; n.fear = 0; n.avoid = 0; n.pos.x += s * 0.55 * dt; if (Math.abs(q.to.x - n.pos.x) < 0.75) this.saved(q); } else this.stay(n);
      if (q.state === 'safe') this.stay(n); n.pos.z += (q.to.z - n.pos.z) * damp(3, dt); n.vy = 0; n.high = true; const y = off ? B.y : Math.max(floor(n.pos.x), -1); q.vy = q.state === 'wait' || y < n.pos.y || n.pos.y < 0.5 ? y : Math.max(q.vy, n.pos.y - 0.05) + (y - q.vy) * damp(5, dt); n.pos.y = Math.min(y, q.vy); // up the step where it has broken off
    }
    if (this.souls.every((q) => q.state === 'safe')) { this.verdict = 'All six are across'; g.fx.ring(p.pos.clone(), 5, 0.4); g.bus.emit('blockHit', { p: at, speed: 8, size: 4 }); for (const x of [-5.2, 5.2]) g.glow.burst(V(B.x + x, B.y - 0.3, B.z), 12, 5, 0.06, 0.4, 0xfff0c0, 0xff9a30); for (const q of this.souls) { q.n.spared = false; q.n.high = true; q.n.go('idle'); } this.souls = []; return true; }
    if (touch < 1.1 || this.souls.some((q) => q.state === 'lost')) { const r = this.rig; this.rig = null; g.landmarks.drop(r, at, rot); for (const q of this.souls) q.n.spared = false; for (const q of this.souls) if (q.state !== 'safe' && !q.n.ragdoll) g.combat.knock(q.n, V(0, 1.5, 0)); this.souls = []; this.verdict = 'The bridge came down'; return false; }
    return null;
  }

  // ------------------------------------------------------------------ the tram
  private tram: Prop[] = []; private nose = 0; private v = 0; private pushT = 0; private slid = 0; private horn = 0;
  private startTram() {
    const { g } = this; for (const p of this.tram) if (!p.gone) g.props.remove(p); this.tram = []; this.v = FULL; this.nose = -TRAM.end + 30; this.pushT = 0; this.slid = 0; this.horn = 0;
    for (let i = 0; i < 3; i++) { const p = g.props.spawn('tram', TRAM.x, 0.03, this.nose - NOSE - i * GAP, Math.PI, 2); p.driven = true; p.armor = 1e9; p.color.setRGB(0.5, 0.06, 0.05); this.tram.push(p); }
  }
  private run(dt: number, raw: number): boolean | null {
    const { g } = this, p = g.player, S = g.scaling.scale, T = this.tram; if (T.some((q) => q.gone)) { p.shoved = null; this.verdict = 'There is nothing left to stop'; return false; }
    // Whatever hits it costs it speed
    for (const q of T) { const spent = 1e9 - q.armor; q.armor = 1e9; if (spent > 3000) this.v -= Math.min(1.5, (spent / 170000) * 1.3); }
    // Somebody strong in front of it
    const gap = p.pos.z - this.nose, side = Math.abs(p.pos.x - TRAM.x), reach = g.scaling.radius + 0.42 * S, on = this.v > 0 && p.downed <= 0 && g.scaling.power > 0.5 && side < 1.25 + g.scaling.radius && gap > -2.5 && gap < reach + 0.35 + this.v * dt * 1.5 && p.pos.y < g.ground.heightAt(p.pos.x, p.pos.z) + 2.2;
    if (on) {
      const first = this.pushT === 0; this.pushT += raw; if (first) { this.v *= 0.86; g.haptics.pulse('both', 1, 260); g.bus.emit('vehicleHit', { p: V(p.pos.x, p.pos.y + 1.2 * S, this.nose), energy: 260000 }); g.fx.dust(p.pos.clone(), 5, 1.4, V(0, 0.6, 1), 'asphalt'); g.hitStop = Math.max(g.hitStop, 0.06); }
      let k = 1.1; if (g.vr.active) { for (const h of p.hands) if (h.world.z < p.eye.z - 0.16 * S && h.world.y > p.pos.y + 0.5 * S) k += 1.25; } else if (g.input.hands.some((h) => h.grip > 0.5)) { k += 2.5; g.desktop.lean(1); } else if (g.input.move.y > 0.3) k += 1.2;
      this.v = Math.max(0, this.v - k * (0.7 + 0.3 * g.scaling.power) * dt); p.shoved = V(0, 0, this.v); const want = this.nose + this.v * dt + reach; p.pos.z += clamp(want - p.pos.z, -0.3, 1.2) * damp(20, raw); p.vel.y = Math.min(p.vel.y, 0);
      this.slid += this.v * dt; if (this.slid > 1.7 && p.grounded) { this.slid = 0; for (const x of [-0.24, 0.24]) g.fx.dust(p.pos.clone().add(V(x * S, 0.1, 0.5)), 1, 0.9, V(x * 3, 1, 1.4), 'asphalt'); g.fx.chips(p.pos.clone().add(V(0, 0.1, 0.4)), V(0, 2.4, this.v * 0.3), 5, 0.12, 'asphalt', 0.5); g.ground.crater(p.pos.clone().setY(0), 0.9, 0.16); } g.haptics.pulse('both', 0.25 + this.v * 0.03, 30);
    } else { p.shoved = null; if (this.pushT > 0 && this.v < FULL) this.v = Math.min(FULL, this.v + 0.5 * dt); }
    if (this.v > 0.35) this.nose += this.v * dt;
    for (const [i, q] of T.entries()) {
      if (!q.driven) continue; q.pos.set(TRAM.x + Math.sin(this.nose * 0.21 + i) * 0.02, 0.03 + q.type.cy, this.nose - NOSE - i * GAP); q.quat.setFromAxisAngle(V(0, 1, 0), Math.PI + Math.sin(this.nose * 0.13 + i * 2) * 0.004); if (q.body) { q.body.setNextKinematicTranslation(q.pos); q.body.setNextKinematicRotation(q.quat); } g.props.relocate(q);
      if (on && this.v > 1 && q.pos.distanceTo(p.pos) < 60) for (let n = 0; n < 2; n++) if (Math.random() < raw * 40) { const w = V(q.pos.x + (Math.random() < 0.5 ? -0.75 : 0.75), 0.1, q.pos.z + (Math.random() < 0.5 ? 3.3 : -3.3)); g.glow.mote(w, V((Math.random() - 0.5) * 3, 1.5 + Math.random() * 2, this.v * 0.5), 0.05, 0.02, 0.35, 0xfff2c8, 0xff8a20, -6); } // locked wheels
    }
    // Anything left on the line is thrown aside
    if (this.v > 3) {
      const at = V(TRAM.x, 1.2, this.nose + 0.5); for (const q of g.props.near(at, 4.5)) { if (q.held || T.includes(q) || Math.abs(q.pos.x - TRAM.x) > 1.3 + q.type.half[0] * 0.9 + (q.type.vehicle ? 0.4 : 0) || q.pos.z < this.nose - 1 || q.pos.y > 4) continue; const a = V(Math.sign(q.pos.x - TRAM.x || Math.random() - 0.5) * 0.9, 0.35, 1).normalize(); g.props.hit(q, q.pos.clone().setZ(q.pos.z - q.type.half[0]), a, 0.5 * q.type.mass * (this.v * 1.1) ** 2 + q.type.anchor * 1.05, false); }
      for (const n of g.combat.npcs) if (!n.down && Math.abs(n.pos.x - TRAM.x) < 1.7 && n.pos.y < 2 && n.pos.z > this.nose - 1 && n.pos.z < this.nose + 1.4) { if (n.kind === 'civilian') { n.pos.x += Math.sign(n.pos.x - TRAM.x || 1) * 1.4; n.go('flee'); n.fear = 3; n.target.set(TRAM.x, 0, this.nose); } else g.combat.knock(n, V(Math.sign(n.pos.x - TRAM.x || 1) * 5, 4, this.v)); }
    }
    if ((this.horn -= dt) < 0 && this.v > 4) { this.horn = 4.5; g.audio.play('alarm', V(TRAM.x, 2.5, this.nose), 0.9, 0.42); }
    if (this.v <= 0.35) { p.shoved = null; const left = Math.round(TRAM.end - this.nose); this.v = 0; this.verdict = `Stopped with ${left} m to go`; this.letOut(); return true; }
    if (this.nose > TRAM.end) { p.shoved = null; for (const q of T) { q.armor = 0; const b = g.props.loosen(q); b.setLinvel({ x: (Math.random() - 0.5) * 5, y: 2, z: this.v }, true); b.setAngvel({ x: 0, y: (Math.random() - 0.5) * 0.8, z: (Math.random() - 0.5) * 0.9 }, true); } this.v = 0; this.verdict = 'It ran off the end of the line'; g.bus.emit('vehicleHit', { p: V(TRAM.x, 1, this.nose), energy: 900000 }); return false; }
    return null;
  }
  /** The doors open, and out they come. */
  private letOut() { const { g } = this; this.tram.slice(0, 2).forEach((q, i) => { for (const z of [-3.1, 3.1]) { const n = g.combat.spawn('civilian', q.pos.x - 2.2, q.pos.z + z); n.pos.y = g.ground.heightAt(n.pos.x, n.pos.z); n.yaw = Math.PI / 2; n.go('idle'); n.t = -3 - i; } }); g.fx.dust(V(TRAM.x, 0.4, this.nose), 6, 1.4, V(0, 1, 0), 'metal', 0xe8e8e8, 0.4); for (const q of this.tram) { q.armor = 0; g.props.loosen(q); } }
}
