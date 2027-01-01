import { horizon } from '../render/Horizon';
import { AdditiveBlending, BufferGeometry, Float32BufferAttribute, LineBasicMaterial, LineSegments, Quaternion, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { 
UP, V, clamp, lerp, type Mat } from '../core/util';
import { G, GROUPS, RAPIER, type Body, type Contact, type Owner } from '../physics/PhysicsSystem';
import type { Prop } from '../city/PropSystem';
import { Gear } from './Gear';
import { HumanoidRenderer, newPose } from './HumanoidRenderer';
import { KINDS, Npc, poseNpc, type NpcKind } from './Npc';
import { LOW, Swing, meet, type Zone } from './Strike';

/** How a fist landed: where, how hard (1 is a good punch), which way it turns the body, and how long the hit holds. */
export interface Blow { zone: Zone; k: number; side: number; hold: number; /** Speed added for the harm it does, not for the flight. */ extra?: number }
/** A brick or a bottle is held inside a fist and hits with it. Anything heavier is a club, and strikes as the body it is. */
export const fistful = (h: { kind: string; mass: number }) => h.kind !== 'npc' && h.mass < 25;
const X = V(1, 0, 0), ZERO = { x: 0, y: 0, z: 0 };
interface Camp { p: Vector3; kinds: NpcKind[]; active: boolean; cool: number }

/** Fists and slams on one side; everyone who can be hit by them on the other. */
export class CombatSystem {
  readonly npcs: Npc[] = [];
  private crowd: HumanoidRenderer; private order: [number, Npc][] = [];
  private cool = [0, 0]; private slamCool = [0, 0];
  readonly missiles: { prop: Prop; age: number; dmg: number; /** Half its size, for things bigger than a brick. */ r?: number }[] = [];
  private lines: LineSegments; private linePts: number[] = []; private tracers: { a: Vector3; b: Vector3; t: number }[] = [];
  private camps: Camp[] = [];
  kos = 0;
  /** Blows landed in a row without a pause. */
  combo = 0; private comboT = 0; busy = 0; guard = 0; private guardT = 0; readonly gear: Gear;
  maxEnemies = 12;

  constructor(private g: Game) {
    const lo = g.perf.tier === 0;
    this.crowd = new HumanoidRenderer(g.perf.people + 30, lo ? 5 : 9, lo ? 9 : 15, !lo); this.maxEnemies = lo ? 8 : 13; g.ragdolls.max = lo ? 8 : 10;
    const lg = new BufferGeometry(); lg.setAttribute('position', new Float32BufferAttribute(new Float32Array(240), 3)); lg.setDrawRange(0, 0);
    this.lines = new LineSegments(lg, new LineBasicMaterial({ color: 0xff5a2a, transparent: true, opacity: 0.85, blending: AdditiveBlending, depthWrite: false })); this.lines.frustumCulled = false;
    g.render.scene.add(...this.crowd.meshes, this.lines); this.gear = new Gear(g.render.scene, (p) => { const h = g.phys.ray({ x: p.x, y: p.y + 0.3, z: p.z }, { x: 0, y: -1, z: 0 }, 2, G.STATIC), low = g.ground.heightAt(p.x, p.z); return h ? Math.max(low, p.y + 0.3 - h.t) : low; }, 9.81);
    g.bus.on('shock', (e) => { if (e.power > 1.5) this.alarm(e.p, e.r * 5); });
    g.bus.on('impact', (e) => { if (e.byPlayer && e.energy > 5000) { this.alarm(e.p, 32); } });
    g.bus.on('collapse', (e) => { this.alarm(e.p, 110); });
    g.bus.on('explosion', (e) => { this.alarm(e.p, 80); });
  }
  init() {
    const c = (x: number, z: number, ...kinds: NpcKind[]) => this.camps.push({ p: V(x, 0, z), kinds, active: false, cool: 0 });
    const c0 = this.g.blockCenter; let q = c0(3, 7); c(q.x + 15, q.z - 21, 'thug', 'thug', 'runner', 'thug');
    q = c0(6, 9); c(q.x, q.z - 21, 'thug', 'runner', 'thug', 'brute'); q = c0(9, 3); c(q.x + 2, q.z + 2, 'thug', 'gunner', 'brute', 'thug', 'gunner'); q = c0(3, 5); c(q.x, q.z + 8, 'runner', 'thug', 'thug', 'gunner');
    q = c0(8, 8); c(q.x, q.z - 21, 'thug', 'thug', 'runner'); q = c0(2, 2); c(q.x, q.z + 21, 'thug', 'brute', 'runner'); q = c0(10, 9); c(q.x, q.z, 'gunner', 'gunner', 'brute'); q = c0(7, 3); c(q.x - 20, q.z + 14, 'thug', 'thug', 'brute');
  }
  spawn(kind: NpcKind, x: number, z: number, squad = -1): Npc {
    const n = new Npc(kind); n.pos.set(x, this.g.ground.heightAt(x, z), z); n.home.copy(n.pos); n.yaw = Math.random() * 6.28; n.squad = squad; this.npcs.push(n); poseNpc(n, 0); return n;
  }
  /** Whether the player would see someone appear there. */
  sees(q: Vector3) {
    const { eye, gaze } = this.g.player, v = V(q.x, q.y + 1.3, q.z).sub(eye), l = v.length(); if (l < 2) return true; v.divideScalar(l); if (v.dot(gaze) < 0.35) return false;
    const h = this.g.phys.ray(eye, v, l - 0.5, G.STATIC); return !h;
  }
  /** The closest place to a point where a person fits: not in a wall, a car or a room they could never leave. */
  clear(x: number, z: number): Vector3 {
    const { phys, ground } = this.g, q = V();
    for (let k = 0; k < 34; k++) {
      const a = k * 2.4, r = k ? 0.9 * Math.sqrt(k) * 1.15 : 0; q.set(x + Math.cos(a) * r, 0, z + Math.sin(a) * r); q.y = ground.heightAt(q.x, q.z); let bad = q.y < -3.5; if (bad) continue;
      phys.overlapSphere(V(q.x, q.y + 1, q.z), 0.6, G.STATIC | G.PROP, (o) => { if (o.type !== 'ground') bad = true; }); if (bad) continue; const up = phys.ray(V(q.x, q.y + 1, q.z), UP, 7, G.STATIC); if (up && up.owner?.type === 'structure') continue; return q;
    }
    return q.set(x, ground.heightAt(x, z), z);
  }
  get hostiles() { return this.npcs.filter((n) => n.hostile && n.state !== 'ko'); }

  // ------------------------------------------------------------------ player strikes
  /** Both arms, as the player really swings them. */
  readonly swings = [new Swing(), new Swing()]; private clock = 0;
  private turn = new Quaternion(); private pitch = new Quaternion(); private local = V(); private chest = V(); private moved = V(); private was = V();
  private follow(raw: number) {
    const { player: p, scaling: s, vr, input, desktop } = this.g, real = vr.active; this.clock += raw;
    this.turn.setFromAxisAngle(UP, p.yaw); this.moved.copy(p.pos).sub(this.was); this.was.copy(p.pos); if (this.moved.lengthSq() > 9) for (const w of this.swings) w.reset();
    if (real) this.chest.copy(this.g.render.camera.position); else { this.chest.set(0, 0, 0); this.pitch.setFromAxisAngle(X, desktop.pitch); this.turn.multiply(this.pitch); this.pitch.invert(); }
    for (let i = 0; i < 2; i++) {
      this.local.copy(input.hands[i].pos); if (!real) { this.local.y -= 1.585; this.local.applyQuaternion(this.pitch); } // with a mouse the arms hang on the view, and looking around is not a swing
      this.swings[i].update(this.local, p.hands[i].tracked, this.turn, s.rigScale, p.hands[i].world, this.moved, this.chest, raw);
    }
  }
  private fists(raw: number) {
    const { player: p, scaling: s, phys, interact, powers } = this.g, S = s.rigScale;
    // Both fists brought down hard count as a ground slam, so nobody has to punch their real floor
    const [hl, hr] = p.hands, [wl, wr] = this.swings, low = p.pos.y + s.height * 0.52, vy = -2.6;
    if (s.power > 0.5 && p.grounded && this.slamCool[0] <= 0 && hl.tracked && hr.tracked && !interact.held(0) && !interact.held(1) && wl.v.y < Math.min(vy, wl.speed * -0.8) && wr.v.y < Math.min(vy, wr.speed * -0.8) && hl.world.y < low && hr.world.y < low) {
      const at = hl.world.clone().add(hr.world).multiplyScalar(0.5); at.y = this.g.ground.heightAt(at.x, at.z);
      const under = phys.ray(p.eye, V(0, -1, 0), s.height * 1.2, G.STATIC);
      if (under?.owner?.type === 'ground') { this.slamCool[0] = this.slamCool[1] = 0.6; this.cool[0] = this.cool[1] = 0.4; wl.solid = wr.solid = true; wl.hit.add('all'); wr.hit.add('all'); this.slam(at, clamp(-(wl.v.y + wr.v.y) / 2 / 6, 0.5, 1.4)); return; }
    }
    for (let i = 0; i < 2; i++) {
      this.cool[i] -= raw; this.slamCool[i] -= raw; this.gust[i] -= raw;
      const h = p.hands[i], w = this.swings[i], load = interact.held(i); if (!h.tracked || p.downed > 0 || (load && !fistful(load))) continue;
      const hay = powers.haymaker[i];
      if (w.ended && !w.solid && !load && s.power > 0.5 && w.peak > 1.9 && this.gust[i] <= 0 && this.cool[i] <= 0 && w.heading.dot(p.gaze) > 0.3) {
        // The fist met nothing: at the end of the arm the air it pushed goes on alone
        this.gust[i] = 0.3; this.airPunch(i, h.world, w.heading, clamp(w.force, 0.45, 1.5) * (1 + hay * 0.8), w.hit); if (hay > 0.5) { powers.haymaker[i] = 0; this.g.clap.gust(h.world.clone(), w.heading.clone(), 0.25 + hay * 0.4); }
      }
      if (!w.live) { this.nudge(i, raw); continue; }
      if (w.hit.has('all')) continue;
      const r = h.radius * 1.12 + (load ? 0.06 : 0.035) * S, path = w.to.clone().sub(w.from), len = path.length(), dir = w.v.clone().normalize(); let wall = 1.01;
      // Walls, cars, rubble and the road
      const hit = len > 1e-4 && this.cool[i] <= 0 ? phys.sweep(w.from, path.clone().divideScalar(len), h.radius * 1.15, len + 0.03 * s.scale, G.STATIC | G.PROP | G.DEBRIS) : null;
      if (hit?.owner && hit.owner.type !== 'player' && !w.hit.has(hit.owner.ref)) { const at = w.from.clone().addScaledVector(path, Math.min(1, hit.t / len)).addScaledVector(dir, h.radius * 1.15); wall = this.smash(i, w, hit.owner, at, dir, hit.t / len); }
      // People, as they stand right now and not where their capsule was a frame ago
      if (w.hit.size > 5) continue; const eye = p.eye;
      for (const n of this.npcs) {
        // A fist still buried in someone it has just hit has to come out before it can hit them again
        if (w.started && this.clock - n.fist[i] < 0.6 && meet(n.pose, n.scale, w.from, w.from, r)) w.hit.add(n);
        if (w.hit.has(n) || (n.state === 'ko' && !n.ragdoll) || this.clock - n.fist[i] < 0.15 || interact.held(1 - i)?.ref === n) continue;
        const t = meet(n.pose, n.scale, w.from, w.to, r, w.peak > LOW); if (!t || t.t > wall + 0.15) continue; if (t.soon && w.through !== n && w.speed > Math.max(2.5, w.peak * 0.65)) { w.through = n; continue; } // one frame more and it is past the guard, at full speed. A fist that is already braking would never get there
        const at = t.at.clone(), see = at.clone().sub(eye), l = see.length(), b = l > r ? phys.ray(eye, see.divideScalar(l), l - 0.02, G.STATIC) : null; if (b && b.owner?.type !== 'ground') continue; // a wall between you and them is a wall
        w.hit.add(n); n.fist[i] = this.clock; this.punch(i, w, n, t.zone, at, dir, hay);
      }
    }
  }
  /** A fist meets a person. */
  private punch(i: number, w: Swing, n: Npc, zone: Zone, at: Vector3, dir: Vector3, hay: number) {
    const { player: p, scaling: s, bus, haptics, transform, powers, fx } = this.g, tired = w.landed ? 0.72 : 1, k = w.force * (1 + hay * 0.9) * tired, armed = this.g.interact.held(i) ? 1.5 : 1, run = Math.max(0, p.vel.dot(dir)) / 30;
    const first = !w.landed; w.landed = true; const big = s.power > 0.5;
    // The arc of the swing matters: uppercuts launch, overhands drive them into the road, hooks spin them
    const up = dir.y > 0.55, down = dir.y < -0.6 && big, v = dir.clone(), dv = this.punchSpeed(k, hay) * armed * (up ? 1.2 : 1) * (1 + Math.min(0.5, run)); if (up) v.y += 0.9; if (down) { this.g.ground.crater(V(n.pos.x, n.pos.y, n.pos.z), 0.9 + s.power * 0.6, 0.15 + s.power * 0.12); v.y = -0.2; } v.normalize();
    const c = n.pose.p[zone === 'head' ? 2 : 1], side = clamp(((at.z - c.z) * dir.x - (at.x - c.x) * dir.z) / (0.14 * n.scale), -1, 1), alive = !n.ko, was = n.ko > 0;
    this.struck(n, v, dv, at, true, { zone, k: big ? 0.6 + k * 0.6 : k, side, hold: clamp(0.035 + 0.05 * k * (0.6 + s.power * 0.3), 0.035, 0.13), extra: big ? (6 + s.power * 7) * k : 0 }); // the air a huge fist drives ahead of it counts too
    const ko = !was && n.ko > 0, E = s.punchEnergy * k * k * transform.rageBoost * (1 + run), strength = k * armed * (0.5 + s.power * 0.75);
    bus.emit('punchHit', { hand: i, p: at, energy: E }); bus.emit('impact', { p: at, energy: E, material: 'flesh', byPlayer: true });
    bus.emit('blow', { hand: i, p: at.clone(), dir: v.clone(), strength, energy: E, material: 'flesh', target: 'person', zone, ko, charge: hay });
    haptics.blow(i, clamp(strength * 0.75, 0.25, 1.6), n.kind === 'shield' && !n.down ? 'metal' : 'flesh');
    if (first) { this.g.glow.burst(at, 4 + Math.round(k * 4), 3 + k * 4, (0.014 + k * 0.008) * s.rigScale, 0.2, 0xffe9c8, powers.def.glow); // specks, never a flash: this happens an arm's length from the eyes, many times a minute
      if (big) { if (ko || hay > 0.2) fx.ring(at, 0.4 + strength * 0.5, 0.16); p.shake = Math.min(1, p.shake + 0.25 * s.power); transform.addRage(0.004); } }
    if (alive) this.streak(n, at, v, k); this.spend(i, at, dir, hay, n);
  }
  /** What a full charge does on top of the blow. It is used up by the hit it was meant for, not by the air before it. */
  private spend(i: number, at: Vector3, dir: Vector3, hay: number, skip?: unknown) { if (hay < 0.2) return; this.g.powers.haymaker[i] = 0; if (hay > 0.5) { this.gust[i] = 0.3; this.g.clap.gust(at.clone(), dir.clone(), 0.25 + hay * 0.4, skip); } }
  /** A fist meets a thing. Returns how far along its path the fist got: rubble and litter do not stop it. */
  private smash(i: number, w: Swing, o: Owner, at: Vector3, dir: Vector3, t: number): number {
    const { player: p, scaling: s, bus, haptics, transform, powers, destruct, props } = this.g, hay = powers.haymaker[i], k = w.force * (1 + hay * 0.9), run = Math.max(0, p.vel.dot(dir)) / 30, E = s.punchEnergy * k * k * transform.rageBoost * (1 + run), big = s.power > 0.5; let mat: Mat, target: 'solid' | 'prop' | 'shard' = 'solid', stop = true;
    if (o.type === 'structure') { mat = o.ref.spec.material; destruct.strike(at, dir, E, true); }
    else if (o.type === 'landmark') { mat = o.ref.mat; destruct.strike(at, dir, E, true); }
    else if (o.type === 'prop') { const q = o.ref as Prop; mat = q.type.mat; target = 'prop'; stop = q.type.mass > 150; props.hit(q, at, dir, E * 0.55, true); }
    else if (o.type === 'shard') { mat = o.ref.mat; target = 'shard'; stop = false; const b = o.ref.body as Body, dv = Math.min(30, Math.sqrt((2 * E) / b.mass()) * 0.7); b.applyImpulse(dir.clone().multiplyScalar(dv * b.mass()), true); }
    else if (o.type === 'ground') {
      if (dir.y > -0.6 || w.speed < 2.4) return t; mat = 'asphalt';
      if (big && this.slamCool[i] <= 0) { this.slamCool[0] = this.slamCool[1] = 0.6; this.slam(at, k); this.cool[i] = 0.4; w.landed = w.solid = true; w.hit.add('all'); return t; }
    } else return 1.01;
    w.hit.add(o.ref); if (stop) { this.cool[i] = 0.2; w.landed = w.solid = true; } const strength = k * (0.5 + s.power * 0.75);
    bus.emit('punchHit', { hand: i, p: at, energy: E }); bus.emit('impact', { p: at, energy: E, material: mat, byPlayer: true }); bus.emit('blow', { hand: i, p: at.clone(), dir: dir.clone(), strength, energy: E, material: mat, target, ko: false, charge: hay });
    haptics.blow(i, clamp(strength * (stop ? 0.8 : 0.3), 0.15, 1.7), mat); if (big && stop) { p.shake = Math.min(1, p.shake + 0.25 * s.power); transform.addRage(0.004); if (hay > 0.2) this.g.fx.ring(at, 0.7 + strength * 0.8, 0.18); } if (stop) this.spend(i, at, dir, hay);
    return stop ? t : 1.01;
  }
  /** A slow hand moves people instead of hurting them. */
  private nudge(i: number, raw: number) {
    const w = this.swings[i], h = this.g.player.hands[i], { scaling: s } = this.g; if (w.speed < 0.3 || w.v.x * this.g.player.gaze.x + w.v.z * this.g.player.gaze.z < 0) return;
    for (const n of this.npcs) {
      if (n.down || n.r.hold > 0) continue; const t = meet(n.pose, n.scale, w.from, w.to, h.radius); if (!t || t.zone === 'arm') continue; const u = V(w.v.x, 0, w.v.z), l = u.length(); if (l < 0.2) continue; u.divideScalar(l);
      const want = l * s.rigScale * (n.kind === 'brute' && s.power < 1.5 ? 0.4 : 1.15), now = n.vel.dot(u); if (now < want) n.vel.addScaledVector(u, want - now); n.aware = 1; n.r.trunk.v.addScaledVector(V().copy(UP).cross(u), raw * 9);
      if (n.state === 'attack' || (l > 0.9 && s.power > 0.5 && n.state === 'chase')) { n.go('stagger'); n.t = 0.2; } if (Math.random() < raw * 9) this.g.haptics.pulse(i, 0.22, 25);
    }
  }
  private gust = [0, 0];
  /** Only a few may rush in at once; the rest circle and wait for their turn. Between waves of attacks there is a moment to breathe. */
  may(n: Npc) { return n.kind === 'brute' || this.busy < (this.breath > 0 ? 0.5 : (this.g.perf.tier ? 3 : 2) * this.g.settings.numbers + 0.5); }
  /** Pressure builds for a while, lets go for a moment, and comes back a little faster. */
  breath = 0; heat = 0; private press = 0; private calm = 0;
  private pace(dt: number) {
    const p = this.g.player; let near = 0; for (const n of this.npcs) if (n.hostile && !n.down && !n.leaving && n.aware > 0 && n.pos.distanceTo(p.pos) < 26) near++;
    if (!near) { this.calm += dt; if (this.calm > 6) this.heat = this.press = this.breath = 0; return; } this.calm = 0;
    if (this.breath > 0) { this.breath -= dt; if (this.breath <= 0) { this.press = 0; this.heat = Math.min(1, this.heat + 0.2); } return; }
    this.press += dt; if (near > 1 && this.press > 9 + this.heat * 5) this.breath = 2.4 - this.heat; else if (p.health < 28 && this.press > 3) this.breath = 2.6;
  }
  private streak(n: Npc, at: Vector3, dir: Vector3, k: number) {
    if (!n.hostile) return; this.combo++; this.comboT = 2.6; this.g.powers.landed(n, at, dir, k, this.combo); if (this.combo % 5) return;
    this.g.bus.emit('toast', { text: `${this.combo} HITS` }); this.g.bus.emit('finisher', { p: at.clone(), dir: dir.clone(), strength: 1 + this.combo * 0.05, combo: this.combo, power: this.g.powers.type }); this.awe(at, 13 + this.combo * 0.4, 0.45 + Math.min(0.45, this.combo * 0.02));
  }
  /** Something no person should be able to do. They stop, stare and back off; some have seen enough. It wears off, and not twice in a row. */
  awe(at: Vector3, r: number, k: number) {
    let c = 0; for (const n of this.npcs) {
      if (!n.hostile || n.down || n.leaving || n.awed > this.clock || n.state === 'leap' || n.pos.distanceTo(at) > r) continue; const own = n.kind === 'brute' ? 0.35 : n.kind === 'shield' || n.kind === 'trooper' ? 0.6 : 1, f = k * own;
      n.awed = this.clock + 9; n.r.awe = 0.35 + f * (0.7 + Math.random() * 0.7); if (n.state === 'attack' || n.state === 'aim' || n.state === 'throw') { n.go('chase'); n.cool = Math.max(n.cool, 0.6); } c++;
      if (Math.random() < (f - 0.35) * 0.7 && ['thug', 'runner', 'officer', 'gunner'].includes(n.kind)) { n.go('flee'); n.r.awe = 0.25; }
    }
    if (c) this.g.bus.emit('awe', { p: at.clone(), n: c, strength: Math.min(1, k) });
  }
  /** Freezes the body that was struck for a moment, and nothing else. The hands and the view never wait. */
  pause(n: Npc, t: number) { if (!n.down) n.r.hold = Math.max(n.r.hold, Math.min(0.14, t)); }
  /** A blow that throws the hero back. In a headset only the player moves the view, so there it arrives in the hands. */
  shove(v: Vector3) { this.g.player.knock(v); }
  /** Both fists held up in front of the face: blows glance off, and one caught early throws the attacker back. */
  private block(raw: number) {
    const { player: p, scaling: s, vr, input } = this.g, [a, b] = p.hands, S = s.rigScale; let on = false;
    if (vr.active) { const f = V(p.gaze.x, 0, p.gaze.z).normalize(), ok = (h: typeof a) => { const v = h.world.clone().sub(p.eye), z = v.dot(f); return h.tracked && v.y > -0.3 * S && v.y < 0.25 * S && z > 0.06 * S && z < 0.55 * S && this.swings[h === p.hands[0] ? 0 : 1].speed < 1.6; }; on = ok(a) && ok(b) && a.world.distanceTo(b.world) < 0.42 * S && !input.bothTriggers; } else on = input.block;
    on &&= p.downed <= 0 && !this.g.interact.held(0) && !this.g.interact.held(1); this.guardT = on ? this.guardT + raw : 0; this.guard += ((on ? 1 : 0) - this.guard) * Math.min(1, raw * 18);
  }
  /** What is left of a blow after the guard. dir is the way it travels. */
  glance(dir: Vector3, amount: number) {
    const { player: p, bus, haptics } = this.g; if (this.guard < 0.5 || dir.x * p.gaze.x + dir.z * p.gaze.z > 0.2) return amount; const early = this.guardT < 0.4, at = p.hands[0].world.clone().add(p.hands[1].world).multiplyScalar(0.5);
    haptics.pulse('both', early ? 1 : 0.6, early ? 160 : 60); this.g.fx.chips(at, dir.clone().multiplyScalar(-4), early ? 8 : 3, 0.03, 'metal'); bus.emit('power', { kind: 'parry', p: at, k: 1 }); if (!early) return amount * 0.18;
    this.g.fx.ring(at, 3, 0.25); this.g.glow.burst(at, 12, 7, 0.03 * this.g.scaling.rigScale, 0.25, 0xffe9c8, this.g.powers.def.glow); this.guardT = 1; for (const n of this.npcs) if (n.hostile && !n.down && n.pos.distanceTo(p.pos) < 3.2 + this.g.scaling.radius * 2) this.struck(n, n.pos.clone().sub(p.pos).setY(0.4).normalize(), 6 + this.g.scaling.power * 3, n.pose.p[1].clone(), true, { zone: 'body', k: 1.2, side: 0, hold: 0.11 }); return 0;
  }
  /** A giant's fist pushes a wall of air ahead of it: what stands just out of reach is hit as well. */
  private airPunch(hand: number, from: Vector3, dir: Vector3, k: number, skip: Set<unknown>) {
    const { g } = this, s = g.scaling.power, reach = (2.5 + s * 3.5) * (0.6 + k * 0.5), d = dir.clone().lerp(g.player.gaze, 0.6).normalize(), E = g.scaling.punchEnergy * k * k * g.transform.rageBoost;
    const h = g.phys.ray(from, d, reach, G.STATIC), end = h ? h.t : reach, tip = from.clone().addScaledVector(d, end);
    if (h && (h.owner?.type === 'structure' || h.owner?.type === 'landmark')) { g.destruct.strike(tip, d, E * 0.55, true); g.bus.emit('impact', { p: tip, energy: E * 0.5, material: h.owner.type === 'structure' ? h.owner.ref.spec.material : h.owner.ref.mat, byPlayer: true }); g.player.shake = Math.min(1, g.player.shake + 0.2 * s); g.haptics.blow(hand, 0.7, h.owner.type === 'structure' ? h.owner.ref.spec.material : h.owner.ref.mat); g.bus.emit('blow', { hand, p: tip.clone(), dir: d.clone(), strength: k * (0.3 + s * 0.45), energy: E * 0.5, material: h.owner.type === 'structure' ? h.owner.ref.spec.material : h.owner.ref.mat, target: 'solid', ko: false, charge: 0 }); }
    else g.haptics.pulse(hand, 0.3, 40);
    const inside = (q: Vector3) => { const v = q.clone().sub(from), l = v.length(); return l < end + 1.2 && v.dot(d) > l * 0.72 ? l : -1; };
    for (const n of this.npcs) { if (skip.has(n)) continue; const l = inside(n.pose.p[1]); if (l > 0.25) this.struck(n, d.clone().setY(Math.max(0.2, d.y)).normalize(), (7 + s * 7) * k * (1 - 0.5 * l / (end + 1.2)), n.pose.p[1].clone(), true); }
    for (const q of g.props.near(from, reach + 2)) { if (q.held) continue; const l = inside(q.pos); if (l > 0.9) g.props.hit(q, q.pos.clone(), d, E * 0.18, true); }
    g.fx.dust(from.clone().addScaledVector(d, 0.8), 2, 0.7 + s * 0.4, d.clone().multiplyScalar(4), 'glass', 0xc4c9cc, 0.2); g.fx.ring(tip, 1 + s, 0.25);
  }
  private punchSpeed(k: number, hay = 0) { const s = this.g.scaling.power; return (s < 1 ? lerp(2.9, 15, s) : lerp(15, 30, s - 1)) * clamp(k, 0.5, 1.3 + hay * 0.5); }
  slam(at: Vector3, k: number) {
    const s = this.g.scaling.power;
    this.g.ground.crater(at, 1 + s * 1.3 * k, 0.2 + s * 0.22 * k); this.g.props.blast(at, 5 + s * 5, 3 + s * 4, true); this.blast(at, 4 + s * 5, 5 + s * 5);
    this.g.shock(at, 6 + s * 7, 3 + s * 3, 'slam', true); this.g.fx.dust(at, 6, 2 + s, V(0, 0.4, 0), 'asphalt'); this.g.destruct.shatterGlass(at, 6 + s * 5, 14);
    if (k > 0.7) { const a0 = Math.random() * 6.28, m = 3 + Math.round(s * 1.5); for (let i = 0; i < m; i++) this.g.ground.fissure(at, V(Math.cos(a0 + (i / m) * 6.28), 0, Math.sin(a0 + (i / m) * 6.28)), (5 + s * 7) * k, 0.5 + s * 0.35); }
    this.g.haptics.blow(0, 0.9 + s * 0.35 * k, 'asphalt'); this.g.haptics.blow(1, 0.9 + s * 0.35 * k, 'asphalt'); this.awe(at, 14 + s * 9, 0.35 + s * 0.2 * k);
    for (const st of this.g.destruct.near(at, 2 + s)) if (st.contains(at, 1.5 + s)) this.g.destruct.damage(st, at, V(0, 1, 0), 0.8 + s * 0.7, true);
  }
  // ------------------------------------------------------------------ taking hits
  /** dv is the speed the hit would give an average adult. blow tells how a fist landed, and makes the body take it before it flies. */
  struck(n: Npc, dir: Vector3, dv: number, at: Vector3, byPlayer: boolean, blow?: Blow) {
    if (n.spared && byPlayer) return;
    if (n.state === 'ko' && !n.ragdoll) return;
    if (n.puppet && !this.g.coop.folk.claim(n)) { this.g.coop.folk.forward(n, dir, dv, at); return; }
    if (n.ice > 0) { dv = dv * 1.6 + 5; blow = undefined; this.g.powers.ices.free(n, dir); } // what is frozen stiff cannot give
    // A riot shield turns a frontal blow aside until something heavy enough comes along
    const front = n.kind === 'shield' && !n.down && n.shocked <= 0 && dir.x * Math.sin(n.yaw) + dir.z * Math.cos(n.yaw) > 0.35 && dv < 24; if (front) { this.g.fx.chips(at, dir.clone().multiplyScalar(-3), 5, 0.05, 'metal'); this.g.bus.emit('impact', { p: at.clone(), energy: 3000, material: 'metal', byPlayer: false }); }
    if (n.kind === 'rival' && !byPlayer) { dv *= 0.25; if (dv < 4) return; } // what falls on him of his own making hardly counts
    const eff = dv * KINDS[n.kind].resist * (front ? 0.3 : 1), where = !blow || front ? 1 : blow.zone === 'head' ? 1.15 : blow.zone === 'arm' || blow.zone === 'leg' ? 0.85 : 1; n.byPlayer = byPlayer; n.aware = 1;
    n.hp -= (eff + (blow?.extra ?? 0) * KINDS[n.kind].resist * (front ? 0.3 : 1)) * where * (n.hostile ? 5.2 : 1.5); const ko = n.hp <= 0 && n.hostile, fresh = ko && n.ko === 0, soft = n.kind === 'brute' ? 0.7 : 1;
    if (!n.down) n.r.take(front ? 'arm' : blow?.zone ?? 'body', dir, blow ? blow.k : Math.min(1.4, eff / 8), blow?.side ?? 0, soft * (front ? 0.5 : 1));
    this.g.bus.emit('enemyHit', { p: at.clone(), energy: eff, ko: fresh, kind: n.kind });
    if (n.kind === 'rival' && !ko && !n.ragdoll && !this.g.rival.gives(n, eff, dir)) return; // he takes it standing, for a while
    const vel = dir.clone().multiplyScalar(n.kind === 'rival' ? Math.min(46, eff * 2.4) : eff); vel.y += eff > 5 ? clamp(eff * 0.28, 1, 7) : 0;
    if (n.kind === 'brute' && fresh && !n.ragdoll && !n.down && eff < 9 && n.state !== 'leap') { n.go('stagger'); n.r.reel = 0.75; n.r.drop = vel; n.r.hold = blow?.hold ?? 0; } // a big man takes a moment to find out he has lost
    else if (n.r.reel > 0 && n.r.drop && !n.ragdoll && eff < 9) n.r.drop.add(vel);
    else if (eff > 1.8 || ko || n.ragdoll) {
      n.r.reel = 0; n.r.drop = null;
      // Only someone on his feet takes the blow standing. Whoever is limp already flies on: what hits him adds to the way he was going
      if (blow && blow.hold > 0 && !n.ragdoll) { const L = n.r.launch, spin = clamp(blow.side * eff * 0.8, -14, 14); if (L) { L.vel.addScaledVector(vel, 0.6); L.spin = clamp(L.spin + spin, -16, 16); } else n.r.launch = { vel, at: at.clone(), spin }; n.r.hold = Math.min(0.14, Math.max(n.r.hold, blow.hold)); if (!n.down) n.go('stagger'); }
      else { n.r.launch = null; n.r.hold = 0; this.knock(n, vel, at); if (blow && n.ragdoll && Math.abs(blow.side * eff) > 1.3) n.ragdoll.spin(clamp(blow.side * eff * 0.8, -14, 14)); }
    } else { if (n.state !== 'leap') n.go(n.hostile ? 'stagger' : 'flee'); n.vel.addScaledVector(dir, eff); if (blow) n.r.hold = Math.max(n.r.hold, blow.hold * 0.7); }
    if (fresh) { n.ko = 0.01; this.kos++; this.g.bus.emit('ko', { kind: n.kind }); this.g.transform.addRage(0.05); if (n.kind === 'brute' || this.combo > 6) for (const q of this.npcs) if ((q.kind === 'thug' || q.kind === 'runner') && !q.down && q.pos.distanceTo(n.pos) < 18 && Math.random() < 0.35) q.go('flee'); } // seeing their best man fall is enough for some
  }
  /** The moment after the hit has held: now it flies. */
  private release(n: Npc) {
    const L = n.r.launch; n.r.launch = null; n.r.hold = 0; if (!L) return; this.knock(n, L.vel, L.at); if (n.ragdoll && Math.abs(L.spin) > 1) n.ragdoll.spin(L.spin);
  }
  /** must: whatever it costs, he goes limp now. Without it, and with too many limp already, he reels and goes down when there is room. */
  knock(n: Npc, vel: Vector3, at?: Vector3, must = false) { if (n.puppet && !this.g.coop.folk.claim(n)) return; if (!must && !this.g.ragdolls.room(n)) { if (n.state !== 'stagger') n.go('stagger'); n.r.launch = null; n.r.reel = Math.max(n.r.reel, 0.03 + Math.random() * 0.1); if (!n.r.drop || n.r.drop.length() < vel.length()) n.r.drop = vel.clone(); n.r.wait = true; return; }
    n.r.wait = false; n.r.reel = 0; n.r.drop = null; if (n.ice > 0) this.g.powers.ices.free(n, vel.clone().normalize()); n.met = null; n.rush.set(0, 0, 0); if (!n.down) this.gear.drop(n, vel); this.g.ragdolls.start(n, vel, at); n.go('ragdoll'); }
  blast(c: Vector3, r: number, dv: number) {
    for (const n of this.npcs) { const d = n.pos.clone().setY(n.pos.y + 0.9).sub(c), l = d.length(); if (l > r) continue; d.divideScalar(l || 1); d.y = Math.max(0.3, d.y); this.struck(n, d.normalize(), dv * (1 - l / r) + 1, c, true); }
  }
  /** Slipstream of a sprinting giant. */
  wake(p: Vector3, r: number, vel: Vector3) { for (const n of this.npcs) if (!n.down && n.pos.distanceTo(p) < r) this.struck(n, vel.clone().setY(0).normalize(), clamp(vel.length() * 0.42, 5, 17), p, true); }
  alarm(p: Vector3, r: number) {
    for (const n of this.npcs) { const d = n.pos.distanceTo(p); if (d > r || n.down) continue; if (n.hostile) { if (n.state === 'idle' || n.state === 'walk') n.aware = 1; } else { if (n.state !== 'flee' && Math.random() < 0.3) this.g.bus.emit('scream', { p: n.pos.clone() }); n.go('flee'); n.fear = 5 + Math.random() * 5; n.target.copy(p); } }
  }
  rouse(n: Npc) { for (const o of this.npcs) if (o.hostile && o !== n && o.pos.distanceTo(n.pos) < 16) o.aware = 1; }
  seize(n: Npc): any { this.knock(n, V(0, 0.5, 0), undefined, true); n.aware = 1; const b = n.ragdoll?.bodies[1] ?? null; if (b) for (const x of n.ragdoll!.bodies) for (let k = 0; k < x.numColliders(); k++) x.collider(k).setCollisionGroups(GROUPS.held); return b; }
  thrown(n: Npc, v: Vector3) { if (!n.ragdoll) return; n.thrown = true; n.byPlayer = true; for (const b of n.ragdoll.bodies) { b.setLinvel(v, true); for (let k = 0; k < b.numColliders(); k++) b.collider(k).setCollisionGroups(GROUPS.ragdoll); } }
  beginGetup(n: Npc) {
    n.r.clear(); n.flinch.set(0, 0, 0); n.sink = 0; n.from = newPose(); n.pose.p.forEach((p, i) => { n.from!.p[i].copy(p); n.from!.q[i].copy(n.pose.q[i]); });
    const c = n.pose.p[0]; n.pos.set(c.x, this.g.ragdolls.under(n, c.x, c.y, c.z), c.z); n.vel.set(0, 0, 0); n.blend = n.ragdoll?.standing ? 0.3 : 1.15; if (n.ragdoll) { const f = V(0, 0, -1).applyQuaternion(n.pose.q[1]); if (Math.hypot(f.x, f.z) > 0.3) n.yaw = Math.atan2(-f.x, -f.z); } this.g.ragdolls.stop(n); n.go('getup');
  }
  contact(c: Contact) {
    for (const [a, b] of [[c.a, c.b], [c.b, c.a]] as const) {
      if (a.type === 'ragdoll' && a.part < 3) {
        const n = a.ref as Npc, r = n.ragdoll, bd = r?.bodies[a.part]; if (!r || !bd || r.numb > 0 || c.speed < 3.5 || b.ref === n) continue; // its own arms do not count
        if (a.part === 2) r.stun = Math.max(r.stun, Math.min(1.2, c.speed * 0.09)); const v = this.g.phys.preVel.get(bd.handle); if (c.speed >= 6 && v) this.crash(n, b, v, c.speed);
      }
      if (a.type === 'shard' && (b.type === 'npc' || (b.type === 'ragdoll' && b.ref.ragdoll?.numb <= 0))) { const d = a.ref, v = this.g.phys.preVel.get(d.body.handle); if (v && c.speed > 4 && !(d.held && d.mass < 25)) { if (b.type === 'ragdoll') b.ref.ragdoll.numb = 0.15; this.struck(b.ref, v.clone().normalize(), clamp((c.speed * 2 * d.mass) / (d.mass + 80), 0, 22), V().copy(d.body.translation()), true); } }
      if (a.type === 'shard' && (b.type === 'ground' || b.type === 'structure')) { const d = a.ref, sp = c.speed; if (sp > 3) { const p = V().copy(d.body.translation()); this.g.bus.emit('debrisHit', { p, energy: c.energy, material: d.mat }); if (sp > 7 && d.area > 0.8) this.g.fx.dust(p, 1, 0.9, V(0, 0.3, 0), d.mat); this.g.destruct.landed(d, c.energy); } }
      if (a.type === 'block' && b.type === 'npc') this.struck(b.ref, V(0, -0.2, 1), 12, (b.ref as Npc).pos, false);
    }
  }

  /** Looks one step ahead of a flying body: an arm that arrives first stops the trunk through its joints, and then no hard contact is ever reported. */
  private ahead(n: Npc, dt: number) {
    const r = n.ragdoll!; if (r.numb > 0) return; const b = r.bodies[1], v = this.fly.copy(b.linvel()); if (v.lengthSq() >= n.rush.lengthSq()) n.rush.copy(v); else v.copy(n.rush.multiplyScalar(Math.exp(-3 * dt))); const s = v.length(); if (s < 8) return; // what it came with, not what a leading arm has left of it
    const d = this.flyD.copy(v).divideScalar(s), h = this.g.phys.ray(n.pose.p[1], d, s * dt + 0.4 * n.scale, G.STATIC | G.PROP | G.NPC, b); if (!h?.owner || h.owner.type === 'ground' || h.owner.type === 'ragdoll' || h.owner.ref === n.met) return;
    const sp = -(v.x * h.n.x + v.y * h.n.y + v.z * h.n.z); if (sp > 7) { this.crash(n, h.owner, v, sp); if (h.owner.type === 'prop') { n.met = h.owner.ref; r.numb = 0.03; } }
  }
  private fly = V(); private flyD = V();
  /** A flying body met something. */
  private crash(n: Npc, b: Owner, v: Vector3, sp: number) {
    const r = n.ragdoll!; r.numb = 0.15; n.rush.set(0, 0, 0); const go = v.clone(), dir = go.clone().normalize();
    this.g.bus.emit('debrisHit', { p: n.pose.p[1].clone(), energy: 60 * sp * sp, material: 'flesh' });
    if (n.hostile && n.byPlayer) { n.hp -= sp * 1.6; if (n.hp <= 0) this.beaten(n); }
    if (b.type === 'structure' || b.type === 'landmark') this.splat(n, go, dir, sp, b.type === 'structure' ? b.ref.spec.material : b.ref.mat);
    else if (b.type === 'prop') { const q = b.ref as Prop; if (sp > 7 && !q.held) { this.g.props.hit(q, n.pose.p[1].clone().addScaledVector(dir, 0.3), dir, 75 * n.scale ** 3 * sp * sp, n.byPlayer); if (q.type.mass > 150) this.g.bus.emit('splat', { p: n.pose.p[1].clone(), dir, strength: clamp(sp / 20, 0.3, 1.5), speed: sp, material: q.type.mat, through: false }); } }
    else if (b.type === 'npc' && b.ref !== n) { this.struck(b.ref, dir.clone().setY(Math.max(dir.y, 0.15)).normalize(), sp * 0.7 * n.scale, n.pose.p[1].clone(), n.byPlayer); this.g.bus.emit('splat', { p: n.pose.p[1].clone(), dir, strength: clamp(sp / 20, 0.3, 1.5), speed: sp, material: 'flesh', through: false }); }
  }
  /** A body driven into a wall. Slow enough and it folds against it and slides down; fast enough and it goes straight through. */
  private splat(n: Npc, v: Vector3, dir: Vector3, sp: number, mat: Mat) {
    const r = n.ragdoll!, at = n.pose.p[1].clone().addScaledVector(dir, 0.2), { destruct, fx, bus } = this.g, hard = sp > 17; if (sp < 8) return;
    const broke = destruct.strike(at, dir, 820 * n.scale ** 3 * sp * sp * (hard ? 1.6 : 0.4), n.byPlayer, hard ? 1.05 * n.scale : 0) > 0 && hard; fx.dust(at, broke ? 7 : 3, broke ? 1.6 : 0.9, dir.clone().multiplyScalar(broke ? 3 : -1), mat); fx.chips(at, dir.clone().multiplyScalar(broke ? 4 : -4), broke ? 12 : 6, 0.07, mat);
    bus.emit('splat', { p: at, dir, strength: clamp(sp / 20, 0.3, 1.6), speed: sp, material: mat, through: broke });
    if (broke) { for (const b of r.bodies) b.setLinvel({ x: v.x * 0.62, y: v.y * 0.62, z: v.z * 0.62 }, true); r.numb = 0.1; } // the hole is there now, so it carries on
    else { for (const b of r.bodies) { b.setLinvel({ x: v.x * 0.02, y: Math.min(0, v.y * 0.2), z: v.z * 0.02 }, true); b.setAngvel({ x: 0, y: 0, z: 0 }, true); } r.stun = Math.max(r.stun, 0.5); n.r.hold = 0.12; r.numb = 0.3; } // pinned for a moment before it slides off
  }

  // ------------------------------------------------------------------ ranged
  line(a: Vector3, b: Vector3) { this.tracers.push({ a: a.clone(), b, t: 0.03 }); }
  /** One round from a mounted gun. */
  tracer(a: Vector3, d: Vector3, dmg: number) {
    const { player: p, scaling: s, phys } = this.g, t = p.pos.clone().setY(p.pos.y + s.height * 0.6), l = t.clone().sub(a).dot(d), h = phys.ray(a, d, 120, G.STATIC | G.PROP), end = h ? h.t : 120, miss = a.clone().addScaledVector(d, l).distanceTo(t); this.g.bus.emit('enemyShot', { p: a });
    const b = a.clone().addScaledVector(d, Math.min(end, l + 20)); this.tracers.push({ a, b, t: 0.06 }); if (end > l - s.radius && miss < s.radius + s.height * 0.3) p.hurt(dmg, d); else if (h) { this.g.fx.chips(b, V(0, 3, 0), 5, 0.07, 'concrete'); this.g.fx.dust(b, 1, 0.6, V(0, 1, 0), 'concrete'); if (h.owner?.type === 'structure') this.g.destruct.strike(b, d, 900, false); }
  }
  aimLine(n: Npc, k: number) { const a = this.muzzle(n), b = this.g.player.pos.clone().setY(this.g.player.pos.y + this.g.scaling.height * 0.6); if (Math.random() < 0.5 + k * 0.5) this.linePts.push(a.x, a.y, a.z, ...a.clone().lerp(b, 0.15 + k * 0.85).toArray()); }
  private muzzle(n: Npc) { return this.gear.muzzle(n); }
  shoot(n: Npc) {
    const { player: p, scaling: s, phys } = this.g, a = this.muzzle(n), t = p.pos.clone().setY(p.pos.y + s.height * 0.6).add(V((Math.random() - 0.5) * 0.7, (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.7).multiplyScalar(1 + p.vel.length() * 0.12)), d = t.clone().sub(a), l = d.length(); d.divideScalar(l);
    if (n.kind === 'trooper') { this.g.military.fire(a, d.multiplyScalar(30), 3.2, KINDS.trooper.damage, true); return; }
    const h = phys.ray(a, d, 60, G.STATIC | G.PROP), end = h ? h.t : 60; this.g.bus.emit('enemyShot', { p: a });
    const b = a.clone().addScaledVector(d, Math.min(end, l + 20)); this.tracers.push({ a, b, t: 0.09 });
    if (end > l - s.radius && t.distanceTo(p.pos.clone().setY(t.y)) < s.radius + 0.1) p.hurt(KINDS[n.kind].damage, d);
    else if (h) { this.g.fx.chips(b, d.clone().multiplyScalar(-2), 4, 0.05, 'concrete'); if (h.owner?.type === 'prop') this.g.props.hit(h.owner.ref, b, d, 900, false); else if (h.owner?.type === 'structure' || h.owner?.type === 'landmark') this.g.destruct.strike(b, d, 220, false); }
  }

  // ------------------------------------------------------------------ frame
  /** Arriving somewhere else is not a swing. */
  hush() { for (const w of this.swings) w.reset(); }
  /** Strikes run before the physics step so the hit lands in the same frame. */
  pre(raw: number) { this.comboT -= raw; if (this.comboT <= 0) this.combo = 0; this.g.haptics.update(raw); this.follow(raw); this.block(raw); this.fists(raw); this.g.clap.detect(raw); }
  update(dt: number) {
    const { player: p, ragdolls } = this.g;
    this.linePts.length = 0; this.busy = 0; for (const n of this.npcs) if (n.state === 'attack' || n.state === 'charge' || n.state === 'leap') this.busy++; this.pace(dt); this.director(dt); ragdolls.update();
    for (const n of [...this.npcs]) {
      n.shocked = Math.max(0, n.shocked - dt); if (n.burn > 0) this.scorch(n, dt);
      const d = n.pos.distanceTo(p.pos); n.far = d > 45; if (n.puppet) { this.g.coop.folk.puppet(n, dt); if (n.puppet) { this.bodyOf(n, d); if (n.gone) this.dismiss(n); continue; } } if (n.ice > 0) { n.ice = Math.max(0, n.ice - dt); n.vel.set(0, 0, 0); this.bodyOf(n, d); continue; }
      if (n.ragdoll) { const c = n.pose.p[0]; n.pos.set(c.x, c.y - 0.2, c.z); }
      if (n.r.hold > 0) { // the hit still holds it: nothing moves but the shudder
        n.r.hold -= dt; if (n.ragdoll) for (const b of n.ragdoll.bodies) { b.setLinvel(ZERO, true); b.setAngvel(ZERO, true); } else { poseNpc(n, 1e-6); n.r.apply(n, dt); }
        if (n.r.hold <= 0) this.release(n); this.bodyOf(n, d); continue;
      }
      if (n.r.reel > 0 && !n.down) { // out on his feet
        n.t += dt; n.r.reel -= dt; n.vel.multiplyScalar(Math.exp(-3 * dt)); if (n.r.drop) this.g.ai.move(n, n.r.drop.clone().setY(0).normalize(), 1.1, n.yaw, dt); poseNpc(n, dt); n.r.apply(n, dt);
        if (n.r.reel <= 0) { const v = n.r.drop; n.r.drop = null; if (v) this.knock(n, n.r.wait ? v.clampLength(0, 30) : v.setY(0).setLength(clamp(v.length(), 1.6, 3.2)), n.pose.p[2].clone()); } this.bodyOf(n, d); continue;
      }
      if (n.state === 'ragdoll') {
        n.t += dt; const held = this.g.interact.held(0)?.ref === n || this.g.interact.held(1)?.ref === n;
        const r = n.ragdoll;
        if (r && !held) this.ahead(n, dt);
        if (r && !held && n.hostile && r.stuck > 6 && n.hp > 0) { n.hp = 0; this.beaten(n); } // nobody fights on from under a car
        const calm = !!r && this.slow(r) && (r.onFloor || n.t > 9); // far from the player there is no solid ground, and a body never quite settles
        if (r && !held && n.hostile && n.hp <= 0 && (r.standing || (n.t > 7 && calm))) { n.thrown = false; n.go('ko'); } // the beaten stay beaten, however they came to lie
        else if (r && !held) { if (r.standing || (n.t > 12 && calm && !r.pinned)) { n.thrown = false; this.beginGetup(n); } else if (!r.rising && !r.pinned && (r.rest > 0.55 || (n.t > 6 && r.onFloor))) { n.thrown = false; if (n.hp <= 0 && n.hostile) n.go('ko'); else r.rise(); } }
        if (!n.ragdoll && (n.state as string) === 'ragdoll') ragdolls.start(n, V()); // nobody hangs in the air without a body
      } else if (n.state === 'ko') { n.t += dt; if (n.ragdoll && n.t > 5 && n.ragdoll.age < 25 && !this.slow(n.ragdoll)) n.t = 5; // still on the move
        if (!n.ragdoll && n.t < 4.5 && (Math.floor(n.t * 3) !== Math.floor((n.t - dt) * 3)) && !this.lies(n)) ragdolls.start(n, V()); // the ground he lay on is gone
        if (n.t > 5) { ragdolls.stop(n); for (const q of n.pose.p) q.y -= dt * 0.35; } if (n.t > 8) n.gone = true; }
      else if (n.state === 'getup') {
        n.t += dt; 
poseNpc(n, dt); n.r.apply(n, dt); // rises from where he lay
        if (n.t > n.blend) { this.gear.take(n); if (n.hostile) { n.go('chase'); n.cool = 1; n.dazed = n.hp < KINDS[n.kind].hp * 0.6 ? 1.6 : 0.8; } else { n.go('flee'); n.fear = 6; n.target.copy(p.pos); } }
      } else { if (n.hostile) this.g.coop.asPrey(n.pos, () => this.g.ai.update(n, dt)); else this.g.people.think(n, dt, d); poseNpc(n, dt); n.r.apply(n, dt); }
      this.bodyOf(n, d);
      if (n.gone || (n.hostile && d > 240 && n.kind !== 'rival' && !(this.g.coop.on && n.pos.distanceTo(this.g.coop.friend.pos) < 240))) { n.gone = true; this.dismiss(n); }
    }
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const m = this.missiles[i]; m.age += dt; const q = m.prop.pos, s = this.g.scaling;
      const R = m.r ?? 0, co = this.g.coop; if (co.on && !m.prop.gone && m.age > 0.1) { const f = co.friend, S = f.scaling; if (Math.hypot(q.x - f.pos.x, q.z - f.pos.z) < S.radius + 0.25 + R && q.y > f.pos.y - R && q.y < f.pos.y + S.height + R) { f.player.hurt(m.dmg, f.pos.clone().sub(q).setY(0).normalize()); m.prop.body?.setLinvel({ x: 0, y: 1, z: 0 }, true); this.missiles.splice(i, 1); continue; } } if (m.prop.held) { this.missiles.splice(i, 1); continue; } // caught
      if (!m.prop.gone && Math.hypot(q.x - p.pos.x, q.z - p.pos.z) < s.radius + 0.25 + R && q.y > p.pos.y - R && q.y < p.pos.y + s.height + R && m.age > 0.1) { p.hurt(m.dmg, q.clone().sub(p.pos).setY(0).normalize().negate()); if (R) { const v = m.prop.body?.linvel(); if (v) m.prop.body!.setLinvel({ x: v.x * -0.2, y: 4, z: v.z * -0.2 }, true); } else m.prop.body?.setLinvel({ x: 0, y: 1, z: 0 }, true); this.missiles.splice(i, 1); continue; }
      if (m.age > 3) this.missiles.splice(i, 1);
    }
    for (const t of this.tracers) { t.t -= dt; this.linePts.push(...t.a.toArray(), ...t.b.toArray()); } this.tracers = this.tracers.filter((t) => t.t > 0);
    const at = this.lines.geometry.attributes.position; const n = Math.min(this.linePts.length, 240); (at.array as Float32Array).set(this.linePts.slice(0, n)); at.needsUpdate = true; this.lines.geometry.setDrawRange(0, n / 3); this.lines.visible = n > 0;
    this.crowd.begin(); this.order.length = 0;
    const f = p.gaze; for (const q of this.npcs) { const dx = q.pos.x - p.eye.x, dz = q.pos.z - p.eye.z; if (dx * f.x + dz * f.z < -8 && !p.thirdPerson) continue; const r = 1.5 * q.scale; if (!horizon.box(q.pos.x - r, q.pos.z - r, q.pos.x + r, q.pos.z + r, q.pos.y + r * 2)) continue; this.order.push([Math.hypot(dx, dz), q]); }
    this.order.sort((a, b) => a[0] - b[0]); for (const [d, q] of this.order) this.crowd.push(q.pose, q.scale, q.look, d);
    this.crowd.end(); this.gear.update(dt, this.order);
  }
  private dismiss(n: Npc) { this.g.ragdolls.stop(n); if (n.body) { this.g.phys.removeBody(n.body); n.body = null; } this.g.interact.forget(n); this.npcs.splice(this.npcs.indexOf(n), 1); }
  /** Something solid is under at least part of someone who lies there without a body of his own. */
  private lies(n: Npc) { const { phys, ground } = this.g; return n.pose.p.some((p, i) => (i < 3 || i > 6) && (p.y - ground.heightAt(p.x, p.z) < 0.35 || !!phys.ray({ x: p.x, y: p.y + 0.1, z: p.z }, { x: 0, y: -1, z: 0 }, 0.45, G.STATIC | G.PROP))); }
  private slow(r: { vel: { x: number; y: number; z: number } }) { return Math.hypot(r.vel.x, r.vel.y, r.vel.z) < 3; }
  private beaten(n: Npc) { if (n.ko) return; n.ko = 0.01; this.kos++; this.g.bus.emit('ko', { kind: n.kind }); }
  /** Flames eat at whoever is on fire. Civilians beat them out and only get a fright. */
  private scorch(n: Npc, dt: number) {
    n.burn -= dt; if (Math.random() < dt * 14) this.g.fx.flame(n.pose.p[1].clone().add(V((Math.random() - 0.5) * 0.4, Math.random() * 0.5, (Math.random() - 0.5) * 0.4)), 0.5);
    if (n.hostile && n.state !== 'ko') { n.hp -= dt * 13; if (n.hp <= 0 && !n.ko) { n.byPlayer = true; this.struck(n, V(0, 1, 0), 2, n.pose.p[1], true); } }
  }
  /** Standing people near the player get a capsule so fists, cars and debris can touch them. */
  private bodyOf(n: Npc, d: number) {
    const { world } = this.g.phys, need = d < 40 && !n.down && n.state !== 'ko';
    if (need && !n.body) { const h = 1.72 * n.scale, r = 0.24 * n.scale; n.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(n.pos.x, n.pos.y + h / 2, n.pos.z)); this.g.phys.own(world.createCollider(RAPIER.ColliderDesc.capsule(h / 2 - r, r).setCollisionGroups(GROUPS.npc), n.body), { type: 'npc', ref: n }); }
    else if (!need && n.body) { this.g.phys.removeBody(n.body); n.body = null; }
    n.body?.setNextKinematicTranslation({ x: n.pos.x, y: n.pos.y + 0.86 * n.scale, z: n.pos.z });
  }
  /** Gang camps wake up when approached; everyone else comes through the response system. */
  private director(dt: number) {
    const p = this.g.player.pos; if (this.g.response.peaceful) return;
    this.camps.forEach((c, i) => {
      const d = c.p.distanceTo(p), mine = this.npcs.filter((n) => n.squad === i && n.state !== 'ko');
      if (!c.active && mine.length) c.active = true; if (c.active && !mine.length) { c.active = false; c.cool = 80; }
      if (!c.active) { c.cool -= dt; if (d < 100 && d > 18 && c.cool <= 0 && !(this.g.coop.follows && c.p.distanceTo(this.g.coop.friend.pos) < 130) && this.hostiles.length + c.kinds.length <= this.maxEnemies + 2 && (d > 88 || !this.sees(c.p))) { c.active = true; c.kinds.forEach((k, j) => { const q = this.clear(c.p.x + Math.cos(j * 1.7) * 2.6, c.p.z + Math.sin(j * 1.7) * 2.6); this.spawn(k, q.x, q.z, i); }); } }
    });
  }
}

