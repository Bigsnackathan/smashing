import { AdditiveBlending, CircleGeometry, DoubleSide, IcosahedronGeometry, Mesh, Quaternion, ShaderMaterial, Vector3 } from 'three';
import type { Game } from '../core/Game';
import type { PowerType } from '../core/Settings';
import { UP, V, clamp, damp, lerp } from '../core/util';
import { G, GROUPS, type Body } from '../physics/PhysicsSystem';
import type { Prop } from '../city/PropSystem';
import type { Npc } from '../combat/Npc';
import { FireSystem } from './FireSystem';
import { KINDS } from '../combat/Npc';
import { POWERS } from './Powers';
import type { Kit } from './Kit';
import { LineSystem } from './LineSystem';
import { RushSystem } from './RushSystem';
import { SizeSystem } from './SizeSystem';
import { IceSystem } from './IceSystem';

interface Shot { kind: 'fire' | 'seeker' | 'pulse' | 'missile'; p: Vector3; v: Vector3; age: number; k: number; mark: Npc | Prop | null; phase: number; goal?: Vector3 }
export interface Carried { kind: 'prop' | 'shard' | 'npc'; ref: any; body: Body; mass: number; off: Vector3 }
interface Pull { at: Vector3; list: Carried[]; dist: number; age: number }
const HEX = `float hex(vec2 p){ p *= 7.0; vec2 r = vec2(1.0,1.732), h = r*0.5, a = mod(p,r)-h, b = mod(p-h,r)-h, g = dot(a,a) < dot(b,b) ? a : b; g = abs(g); return max(dot(g, normalize(r)), g.x); }`;

/** All heroes. What the hands, the feet and the sky do depends entirely on the one chosen at the start. */
export class PowerSystem {
  type: PowerType = 'green'; energy = 1; readonly fire: FireSystem;
  flying = false; boost = false; private lastTap = -9; private tapWas = false; private time = 0; private fuel = 1; jetting = false;
  private hold = [0, 0]; private was = [false, false]; private cool = [0, 0]; private ult = 0; private ultReady = true; private tick = 0; private shots: Shot[] = [];
  private pulls: (Pull | null)[] = [null, null]; private gripWas = [false, false]; private storms: { p: Vector3; t: number }[] = []; private wells: { p: Vector3; t: number }[] = [];
  /** Shield of the arcane hero: 0 folded, 1 fully open. */
  shield = 0; private flash = 0; private disc: Mesh; private dome: Mesh; private domeT = 1; private domeR = 1; private hum = 0;
  /** Loudness of the looping sounds, read by the audio system. */
  readonly loud = { flame: 0, arc: 0, hum: 0, jet: 0 };
  /** Heroes whose moves live in files of their own. */
  readonly lines: LineSystem; readonly rushing: RushSystem; readonly sizes: SizeSystem; readonly ices: IceSystem; private kits: Partial<Record<PowerType, Kit>>; get kit() { return this.kits[this.type]; }
  haymaker = [0, 0]; private glide = V();
  constructor(private g: Game) {
    this.fire = new FireSystem(g); this.lines = new LineSystem(g); this.rushing = new RushSystem(g); this.sizes = new SizeSystem(g); this.ices = new IceSystem(g); this.kits = { amber: this.lines, pink: this.rushing, bone: this.sizes, ice: this.ices }; const u = () => ({ a: { value: 0 }, t: { value: 0 }, f: { value: 0 } });
    this.disc = new Mesh(new CircleGeometry(1, 40), new ShaderMaterial({ transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending, uniforms: u(), vertexShader: 'varying vec2 p; void main(){ p = position.xy; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }', fragmentShader: `uniform float a,t,f; varying vec2 p; ${HEX} void main(){ float r = length(p), e = smoothstep(0.42,0.5,hex(p)), rim = smoothstep(0.86,0.97,r), w = 0.5+0.5*sin(r*18.0-t*7.0), an = atan(p.y,p.x), ring = smoothstep(0.03,0.0,abs(r-0.66))*step(0.0,sin(an*9.0+t*2.0)); float k = (0.035+e*(0.12+0.16*w)+rim*0.42+ring*0.3+f*0.6)*a; gl_FragColor = HDR ? vec4(mix(vec3(0.3,0.06,1.0),vec3(0.85,0.55,1.0),clamp(rim+f,0.0,1.0))*(k*0.6+k*k*5.0), 1.0) : vec4(mix(vec3(0.55,0.25,1.0),vec3(0.95,0.8,1.0),clamp(rim+f,0.0,1.0))*k, k); }` }));
    this.dome = new Mesh(new IcosahedronGeometry(1, 4), new ShaderMaterial({ transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending, uniforms: u(), vertexShader: 'varying vec3 n,e,q; void main(){ q = position; vec4 w = modelMatrix*vec4(position,1.0); n = normalize(position); e = normalize(cameraPosition-w.xyz); gl_Position = projectionMatrix*viewMatrix*w; }', fragmentShader: `uniform float a,t; varying vec3 n,e,q; ${HEX} void main(){ float rim = pow(1.0-abs(dot(n,e)),2.0), h = smoothstep(0.42,0.5,hex(vec2(atan(q.z,q.x)*1.4,q.y*1.8))); float k = (rim*0.8+h*0.35)*a; gl_FragColor = HDR ? vec4(vec3(0.42,0.14,1.0)*(k*0.5+k*k*3.0), 1.0) : vec4(vec3(0.72,0.45,1.0)*k,k); }` }));
    for (const m of [this.disc, this.dome]) { m.visible = false; m.frustumCulled = false; m.renderOrder = 6; g.render.scene.add(m); }
    g.bus.on('clap', (e) => { if (e.k > 0) this.clapped(e.p, e.k); });
    g.bus.on('shock', (e) => { if ((e.kind === 'land' || e.kind === 'slam') && e.p.distanceTo(g.player.pos) < 6 + g.scaling.scale * 2) this.stomped(e.p, e.r, e.power); });
    g.settings.on((k) => { if (k === 'power') this.become(g.settings.v.power); });
  }
  get def() { return POWERS[this.type]; }
  /** The left stick click means something else to this hero right now. */
  get ownsSprint() { return !!this.kit?.ownsSprint || this.type === 'purple' || ((this.type === 'blue' || this.g.suit.on) && this.flying); }
  get green() { return this.type === 'green'; }
  /** Puts the chosen hero on. Everyone but the strong one stays human-sized and is always at full power. */
  become(t: PowerType) {
    this.kit?.become(false); this.type = t; this.kit?.become(true); this.flying = this.boost = this.jetting = false; this.shots.length = 0; this.energy = this.fuel = 1; this.drop(0); this.drop(1); const { scaling: s, transform: tr } = this.g;
    s.form = t; tr.stage = 1; tr.seq = null; s.power = 1; s.scale = t === 'green' ? 1.359 : 1.1; tr.shirtTear = t === 'green' ? 0.42 : 0; tr.pantsTear = t === 'green' ? 0.3 : 0; this.rush[0] = this.rush[1] = this.ult = 0; if (t === 'steel') this.g.suit.wear(false); else this.g.suit.clear();
  }
  /** Seconds a hand has kept its trigger down. */
  held(i: number) { return this.hold[i]; }
  /** Takes the strength for a move, or says that there is not enough. */
  pay(n: number) { return this.spend(n); }
  private spend(n: number) { if (this.energy < n * 0.5) return false; this.energy = Math.max(0, this.energy - n); return true; }

  // ------------------------------------------------------------------ aiming
  /** Where a hand points, nudged onto whoever is close to that line. */
  aimOf(i: number, reach = 140): { from: Vector3; dir: Vector3; to: Vector3; hit: ReturnType<Game['phys']['ray']>; mark: Npc | Prop | null } {
    const { player: p, phys, combat, military, vr } = this.g, h = p.hands[i], from = h.world.clone(), dir = h.aim.clone();
    if (!vr.active) { const q = phys.ray(p.eye.clone().addScaledVector(p.gaze, 0.6), p.gaze, reach, G.STATIC | G.PROP | G.NPC | G.RAGDOLL); dir.copy(p.eye).addScaledVector(p.gaze, 0.6 + (q ? q.t : reach)).sub(from).normalize(); }
    let mark: Npc | Prop | null = null, best = vr.active ? 0.985 : 0.992;
    const look = (q: Vector3, r: any) => { const v = q.clone().sub(from), l = v.length(); if (l > reach || l < 1) return; const c = v.dot(dir) / l; if (c > best) { best = c; mark = r; } };
    for (const n of combat.npcs) if (n.hostile && n.state !== 'ko') look(n.pose.p[1], n); for (const u of military.units) if (!u.dead) look(u.body.pos, u.body);
    if (mark) { const m = mark as any, q: Vector3 = m.pose ? m.pose.p[1] : m.pos; dir.copy(q).sub(from).normalize(); }
    if (this.g.hammer?.inHand(i)) this.g.hammer.head(from); from.addScaledVector(dir, 0.16 * this.g.scaling.scale); const hit = phys.ray(from, dir, reach, G.STATIC | G.PROP | G.NPC | G.RAGDOLL | G.DEBRIS);
    return { from, dir, to: from.clone().addScaledVector(dir, hit ? hit.t : reach), hit, mark };
  }

  // ------------------------------------------------------------------ movement
  /** Flight, floating and jets. Returns true when it has set the velocity itself. */
  drive(dt: number, raw: number, wish: Vector3): boolean {
    const { input: inp, player: p, haptics, jump, bus } = this.g; if (this.green || this.g.suit.kid || p.downed > 0) { this.flying = false; return false; }
    if (this.kit) { this.flying = false; return this.kit.drive(dt, raw, wish); }
    const tap = inp.jump && !this.tapWas; this.tapWas = inp.jump;
    if (this.type === 'red') {
      this.jetting = inp.jump && this.fuel > 0.02; if (p.grounded) this.fuel = Math.min(1, this.fuel + raw * 0.9); else this.fuel = Math.min(1, this.fuel + raw * 0.1);
      if (!this.jetting) return false; this.fuel -= raw * 0.3; if (p.grounded) { p.vel.y = 9; p.pos.y += 0.06; bus.emit('power', { kind: 'fwoosh', p: p.pos.clone(), k: 1 }); this.g.fx.ring(p.pos, 5, 0.4); }
      const d = V(p.gaze.x, 0, p.gaze.z).normalize().multiplyScalar(Math.max(0, inp.move.y)).lerp(wish, 0.5); p.vel.addScaledVector(d, 34 * dt); p.vel.y += (p.vel.y < 24 ? 42 : 12) * dt; const f = Math.hypot(p.vel.x, p.vel.z); if (f > 46) { p.vel.x *= 46 / f; p.vel.z *= 46 / f; }
      haptics.pulse('both', 0.25, 30); p.grounded = false; return true;
    }
    const steel = this.type === 'steel', blue = this.type === 'blue' || steel;
    if (tap) {
      if (!this.flying) { this.flying = true; this.glide.copy(p.vel); if (p.grounded) { p.vel.y = blue ? 14 : 5; p.pos.y += 0.08; if (blue) { this.g.shock(p.pos, 6, 1.6, 'land', true); this.g.glow.burst(p.pos, 14, 9, 0.35, 0.4, this.def.hot, steel ? this.def.glow : 0x2a6cff); } } bus.emit('power', { kind: blue ? 'takeoff' : 'float', p: p.pos.clone(), k: 1 }); haptics.pulse('both', 0.7, 140); }
      else if (this.time - this.lastTap < 0.32) { this.flying = this.boost = false; }
      this.lastTap = this.time;
    }
    if (inp.sprint) { if (blue && this.flying) { this.boost = !this.boost; if (this.boost) { bus.emit('power', { kind: 'boom', p: p.pos.clone(), k: 1 }); this.g.fx.ring(p.eye, 9, 0.35); haptics.pulse('both', 1, 180); this.g.glow.burst(p.eye.clone().addScaledVector(p.gaze, 2), 16, 16, 0.4, 0.45, 0xffffff, steel ? this.def.glow : 0x2a6cff); } inp.sprint = false; } else if (!blue) { this.blink(); inp.sprint = false; } }
    if (!this.flying) { this.boost = false; return false; }
    if (this.boost && inp.move.y < 0.2) this.boost = false;
    // Look where you want to go: the stick pushes along the view, the other stick lifts
    const g = p.gaze, side = V(-g.z, 0, g.x).normalize(), t = V().addScaledVector(g, inp.move.y).addScaledVector(side, inp.move.x), top = blue ? (this.boost ? 135 : 34) : 15; if (t.lengthSq() > 1) t.normalize(); t.multiplyScalar(top); t.y += (inp.lift + (inp.jump && this.time - this.lastTap > 0.2 ? 1 : 0)) * (blue ? 24 : 11);
    if (!blue && !this.g.vr.active) t.y += Math.sin(this.time * 1.7) * 0.35; // a real head is never bobbed
    // The push builds up and fades instead of switching, and coming out of a boost bleeds speed off
    this.glide.lerp(t, damp(9, dt)); p.vel.lerp(this.glide, damp(blue ? (this.boost ? 1.6 : p.vel.length() > top * 1.3 ? 1.9 : 3.6) : 4.4, dt)); if (p.pos.y > 1100) p.vel.y = Math.min(p.vel.y, 0);
    if (p.grounded && t.y < 1) { if (this.time - this.lastTap > 0.6) this.flying = this.boost = false; } else p.grounded = false;
    void jump; return this.flying;
  }
  /** A step through folded space: gone here, there a moment later. */
  private blink() {
    const { player: p, phys, scaling: s, haptics, glow, bus } = this.g; if (!this.spend(0.12)) return; const d = p.gaze.clone(); if (!this.flying) d.setY(Math.max(d.y, 0)).normalize();
    const c = p.pos.clone().setY(p.pos.y + s.height * 0.55), h = phys.sweep(c, d, s.radius, 22, G.STATIC), l = Math.max(0, (h ? h.t : 22) - 0.5), v = p.vel.clone();
    glow.burst(c, 22, 6, 0.4, 0.5, 0xf3e2ff, 0x5a1fc0); this.g.fx.ring(p.pos, 3, 0.3); const q = p.pos.clone().addScaledVector(d, l); q.y = Math.max(q.y, this.g.ground.heightAt(q.x, q.z) + 0.05); p.teleport(q.x, q.y, q.z); p.vel.copy(v); glow.burst(q.clone().setY(q.y + 1), 22, 6, 0.4, 0.5, 0xf3e2ff, 0x5a1fc0); this.g.combat.blast(q, 4, 7); bus.emit('power', { kind: 'blink', p: q, k: 1 }); haptics.pulse('both', 0.9, 90);
  }

  // ------------------------------------------------------------------ frame
  update(dt: number, raw: number) {
    const { g } = this, { input, player: p, vr, haptics } = g; this.time += raw; this.energy = Math.min(1, this.energy + raw * (this.shield > 0.5 ? 0.03 : 0.11)); this.flash = Math.max(0, this.flash - raw * 4); this.tick -= raw;
    for (const k of Object.keys(this.loud) as (keyof typeof this.loud)[]) this.loud[k] *= Math.exp(-9 * raw);
    const steel = this.type === 'steel', idle = g.suit.kid, both = !idle && (vr.active ? input.bothTriggers && p.hands.every((h) => h.world.y > p.eye.y + 0.02) : steel || this.kit?.ownsBoth ? input.special : input.bothTriggers), open = g.menu.open || p.downed > 0 || idle, folded = steel && input.bothTriggers && (!vr.active || g.suit.together);
    for (let i = 0; i < 2; i++) {
      this.cool[i] -= raw; const on = !open && !both && !folded && input.hands[i].cast && p.hands[i].tracked && !(this.green && input.bothTriggers), h = on ? this.hold[i] + raw : 0;
      if (this.green) { const h0 = this.haymaker[i]; this.haymaker[i] = on ? Math.min(1, h0 + raw / 0.8) : Math.max(0, h0 - raw * (g.combat.swings[i].live ? 0.25 : 0.9)); if (on) this.wind(i, h0, this.haymaker[i], raw); if (this.haymaker[i] > 0.1 && Math.random() < raw * 40 * this.haymaker[i]) { const w = p.hands[i].world; g.glow.mote(w.clone().add(V((Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.5)), V(0, 0.6, 0), 0.1, 0.02, 0.35, 0xe9ffc0, 0x3aa01a); } }
      else if (!g.interact.held(i) || g.hammer.inHand(i)) this.cast(i, on, h, dt, raw);
      this.hold[i] = h; this.was[i] = on;
    }
    if (!this.green) { if (both && !open && this.ultReady) { this.ult += raw / 0.9; this.ticks[0] -= raw; if (this.ticks[0] <= 0) { this.ticks[0] = 0.16 - Math.min(1, this.ult) * 0.11; haptics.pulse('both', 0.2 + this.ult * 0.75, 34); } this.gather(raw); if (this.ult >= 1) { this.ult = 0; this.ultReady = false; this.unleash(); } } else { this.ult = Math.max(0, this.ult - raw * 2); if (!both) this.ultReady = true; } }
    if (this.type === 'purple') this.telekinesis(dt, raw, open);
    this.fly(dt); this.echo(dt); this.weather(dt); this.fire.update(dt); this.kit?.update(dt, raw); this.ices.tick(dt); this.aura(raw); this.shieldArm(raw);
  }
  get charge() { return this.ult; }
  private ticks = [0, 0];
  /** What holding a charge feels like: ticks that come closer together and grow, light drawn into the fist, and a jolt when it is full. */
  private wind(i: number, was: number, now: number, raw: number) {
    const { haptics, glow, player: p, bus, fx, scaling: s } = this.g, w = p.hands[i].world, d = this.def; this.ticks[i] -= raw;
    if (was < 1 && now >= 1) { haptics.blow(i, 1.1, 'metal'); bus.emit('charged', { hand: i, p: w.clone(), power: this.type, strength: 1 }); glow.burst(w, 14, 3.4, 0.16, 0.3, 0xffffff, d.glow); fx.ring(w, 1.1 * s.scale, 0.22); this.ticks[i] = 0.2; return; }
    if (now >= 1) { if (this.ticks[i] <= 0) { this.ticks[i] = 0.09; haptics.pulse(i, 0.34 + Math.random() * 0.14, 40); } if (Math.random() < raw * 26) glow.mote(w, V(), 0.24 * s.scale, 0.1, 0.09, d.hot, d.glow, 0, 0, 0.7); }
    else if (this.ticks[i] <= 0) { this.ticks[i] = 0.17 - now * 0.11; haptics.pulse(i, 0.12 + now * 0.5, 22); }
    if (Math.random() < raw * 34 * now) { const o = V(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(0.55 * s.scale); glow.mote(w.clone().add(o), o.multiplyScalar(-4).add(p.vel), 0.07, 0.02, 0.24, d.hot, d.glow, 0, 0); }
  }
  /** 0..1: how long a stream has been kept up. Fire goes white and reaches further, lightning thickens and starts to surge. */
  readonly rush = [0, 0];

  private cast(i: number, on: boolean, held: number, dt: number, raw: number) {
    const { g } = this, { bus, haptics, player: p } = g; if (this.kit) { this.kit.cast(i, on, this.was[i], held, dt, raw); return; }
    if (this.type === 'red') {
      if (!on && this.was[i] && g.input.hands[i].tracked && this.hold[i] < 0.24 && this.cool[i] <= 0 && this.spend(0.1)) { const a = this.aimOf(i); this.cool[i] = 0.18; this.shots.push({ kind: 'fire', p: a.from, v: a.dir.multiplyScalar(62).add(p.vel.clone().multiplyScalar(0.4)), age: 0, k: 1, mark: null, phase: 0 }); g.glow.burst(a.from, 8, 5, 0.25, 0.3, 0xffe08a, 0xff3a0a); bus.emit('power', { kind: 'fireball', p: a.from.clone(), k: 1 }); haptics.pulse(i, 0.9, 90); }
      const hot = on && held > 0.24 && this.spend(raw * 0.12); this.rise(i, hot, raw, 1.5); if (hot) this.stream(i, dt, raw);
    } else if (this.type === 'steel') {
      if (!on && this.was[i] && g.input.hands[i].tracked && this.hold[i] < 0.26 && this.cool[i] <= 0) this.pulseShot(i);
      const hot = on && held > 0.26 && this.spend(raw * 0.15); this.rise(i, hot, raw, 1.4); if (hot) this.beam(i, raw);
    } else if (this.type === 'blue') { const live = on && this.spend(raw * 0.14); this.rise(i, live, raw, 1.2); if (live) this.arc(i, held, raw); }
    else if (i === 1 && on && this.cool[1] <= 0 && this.spend(0.055)) {
      const n = ++this.hum, heavy = n % 5 === 0; this.cool[1] = 0.2; const a = this.aimOf(1), s = V(-a.dir.z, 0, a.dir.x).normalize(); this.shots.push({ kind: 'seeker', p: a.from, v: a.dir.clone().multiplyScalar(34).addScaledVector(s, Math.sin(n * 2.1) * 11).add(V(0, 5 + Math.cos(n * 1.7) * 5, 0)).add(p.vel), age: 0, k: heavy ? 2 : 1, mark: a.mark, phase: n }); bus.emit('power', { kind: 'arcane', p: a.from.clone(), k: heavy ? 1.6 : 1 }); if (heavy) { haptics.blow(1, 1, 'metal'); g.glow.burst(a.from, 10, 4, 0.2, 0.25, 0xffffff, 0x7a2cff); } else haptics.pulse(1, 0.3 + (n % 5) * 0.12, 45); // four that build, and a fifth that hits like a truck
      g.glow.mote(a.from, V(), 0.3, 0.02, 0.18, 0xf3e2ff, 0x7a2cff);
    }
  }
  /** Where the barrel on the back of a forearm ends, and where it shoots. */
  private barrel(i: number, reach = 160) { const a = this.aimOf(i, reach), h = this.g.player.hands[i], S = this.g.scaling.scale, up = V(i ? 1 : -1, 0, 0).applyQuaternion(h.quat); if (!this.g.vr.active) up.lerp(UP, 0.7).normalize(); a.from.addScaledVector(up, 0.055 * S).addScaledVector(a.dir, -0.1 * S); a.dir.copy(a.to).sub(a.from).normalize(); return a; }
  private pulseShot(i: number) {
    if (!this.spend(0.045)) return; const { g } = this, a = this.barrel(i), { glow } = g.powers.def; this.cool[i] = 0.13; this.shots.push({ kind: 'pulse', p: a.from.clone(), v: a.dir.clone().multiplyScalar(150).add(g.player.vel), age: 0, k: 1, mark: null, phase: 0 });
    g.glow.mote(a.from, a.dir.clone().multiplyScalar(2).add(g.player.vel), 0.12, 0.3, 0.1, 0xffffff, glow, 0, 0); g.glow.burst(a.from, 5, 4, 0.05, 0.16, 0xffffff, glow); g.bus.emit('power', { kind: 'pulse', p: a.from.clone(), k: 1 }); g.haptics.blow(i, 0.8, 'metal'); g.suit.kick(i ? 'cannonR' : 'cannonL', 0.9);
  }
  private burnT = [0, 0];
  /** A thin line of light that goes on through. It cuts what it is drawn across: glass, walls, engines. */
  private beam(i: number, raw: number) {
    const { g } = this, a = this.barrel(i, 150), R = this.rush[i], { glow } = this.def, o = a.hit?.owner, sp = V(Math.random() - 0.5, Math.random() - 0.2, Math.random() - 0.5); this.loud.hum = Math.max(this.loud.hum, 0.55 + R * 0.45); this.loud.arc = Math.max(this.loud.arc, 0.25 + R * 0.2);
    g.glow.bolt(a.from, a.to, 0.02 + R * 0.028 + Math.random() * 0.006, glow, 0.045, 0); g.glow.mote(a.from, g.player.vel, 0.07 + R * 0.05, 0.04, 0.05, 0xffffff, glow, 0, 0); g.haptics.pulse(i, 0.25 + R * 0.35 + Math.random() * 0.12, 30); if (R > 0.4) g.suit.kick(i ? 'cannonR' : 'cannonL', R * 0.5); if (!a.hit) return;
    g.glow.mote(a.to, V(), 0.28 + R * 0.25, 0.1, 0.08, 0xffffff, glow, 0, 0); if (Math.random() < raw * 60) g.glow.mote(a.to, sp.addScaledVector(a.hit.n, 0.9).multiplyScalar(9), 0.05, 0.01, 0.5, 0xffe9b0, 0xff6a1a, -9, 0.6);
    if ((this.burnT[i] -= raw) > 0) return; this.burnT[i] = 0.075;
    if (o?.type === 'npc' || o?.type === 'ragdoll') { const n = o.ref as Npc; n.aware = 1; if (!n.hostile) { g.combat.alarm(n.pos, 8); return; } n.hp -= 3 + R * 3; if (n.hp <= 0 && !n.ko) g.combat.struck(n, a.dir.clone().setY(0.35).normalize(), 10, a.to, true); else if (!n.down) { n.r.take('body', a.dir, 0.25 + R * 0.2, 0, n.kind === 'brute' ? 0.5 : 1); n.vel.addScaledVector(a.dir, (0.6 + R) * KINDS[n.kind].resist); } }
    else if (o?.type === 'prop') g.props.hit(o.ref, a.to, a.dir, 15000 * (1 + R), true); else if (o?.type === 'structure' || o?.type === 'landmark') { g.destruct.strike(a.to, a.dir, 42000 * (1 + R * 1.6), true, 0); if (o.type === 'structure') g.destruct.scorch(o.ref, a.to, 0.7 + R * 0.5); g.destruct.shatterGlass(a.to, 1.6 + R, 2); if (Math.random() < 0.5) g.fx.chips(a.to, a.dir.clone().multiplyScalar(-4), 4, 0.06, 'concrete'); }
    else if (o?.type === 'ground') { if (Math.random() < 0.3) g.fx.dust(a.to, 1, 0.5, V(0, 0.8, 0), 'asphalt'); } else if (o?.type === 'shard') o.ref.body.applyImpulse(a.dir.clone().multiplyScalar(o.ref.mass * 1.6), true);
  }
  /** Fourteen small rockets climb off the back, spread, and pick their own targets: people first, then armor, then whatever you look at. */
  private salvo() {
    const { g } = this, { player: p, scaling: s } = g, f = p.gaze.clone(), side = V(-f.z, 0, f.x).normalize(), from = p.pos.clone().setY(p.pos.y + s.height * 0.8).addScaledVector(V(f.x, 0, f.z).normalize(), -0.25 * s.scale), near = (q: Vector3, far: number) => { const v = q.clone().sub(p.eye), l = v.length(); return l < far && v.dot(f) > l * 0.35 ? l : -1; };
    const marks: { at: number; m: Npc | Prop }[] = []; for (const n of g.combat.npcs) if (n.hostile && n.state !== 'ko') { const l = near(n.pose.p[1], 110); if (l > 0) marks.push({ at: l, m: n }); } for (const u of g.military.units) if (!u.dead) { const l = near(u.body.pos, 190); if (l > 0) for (let k = 0; k < 3; k++) marks.push({ at: l * 0.5 + k * 20, m: u.body }); } marks.sort((a, b) => a.at - b.at);
    for (let i = 0; i < 14; i++) { const sg = i % 2 ? 1 : -1, row = Math.floor(i / 2), v = side.clone().multiplyScalar(sg * (5 + row * 1.7)).add(V(0, 13 + (row % 3) * 3.5, 0)).addScaledVector(f, -2 + row * 1.6).add(p.vel); let goal: Vector3 | undefined; if (!marks.length) { const d = f.clone().applyAxisAngle(UP, (row - 3) * 0.055 * sg + (Math.random() - 0.5) * 0.05); d.y += (Math.random() - 0.35) * 0.12; d.normalize(); const h = g.phys.ray(p.eye.clone().addScaledVector(d, 1.2), d, 170, G.STATIC | G.PROP); goal = p.eye.clone().addScaledVector(d, h ? h.t + 1.2 : 120); }
      this.shots.push({ kind: 'missile', p: from.clone().addScaledVector(side, sg * 0.16 * s.scale), v, age: -row * 0.055, k: 1, mark: marks.length ? marks[i % marks.length].m : null, phase: i * 1.7, goal }); }
    g.bus.emit('power', { kind: 'salvo', p: from, k: 1 }); g.fx.dust(from, 4, 0.9, V(0, 0.6, 0), 'asphalt'); g.suit.kick('fin', 1); g.suit.kick('back', 1);
  }
  private rise(i: number, on: boolean, raw: number, t: number) {
    const was = this.rush[i]; this.rush[i] = on ? Math.min(1, was + raw / t) : 0; if (!on || was >= 1 || this.rush[i] < 1) return; const { haptics, bus, player: p, glow } = this.g, w = p.hands[i].world;
    haptics.blow(i, 1.2, this.type === 'blue' ? 'glass' : 'concrete'); bus.emit('charged', { hand: i, p: w.clone(), power: this.type, strength: 1 }); glow.burst(w, 16, 5, 0.2, 0.3, 0xffffff, this.def.glow);
  }
  /** A roaring cone of fire. It washes over things rather than hitting a point. */
  private stream(i: number, dt: number, raw: number) {
    const { g } = this, a = this.aimOf(i, 28), R = this.rush[i], far = 17 + 6 * R, L = Math.min(far, a.from.distanceTo(a.to)); this.loud.flame = 1; g.haptics.pulse(i, 0.28 + R * 0.34 + Math.random() * 0.2, 30);
    const n = g.perf.tier ? 3 : 2; for (let k = 0; k < n; k++) { const v = a.dir.clone().add(V((Math.random() - 0.5) * 0.22, (Math.random() - 0.5) * 0.22, (Math.random() - 0.5) * 0.22)).multiplyScalar(24 + R * 9 + Math.random() * 10).add(g.player.vel); g.glow.mote(a.from.clone().addScaledVector(v, Math.random() * 0.02), v, 0.12 + R * 0.07, 0.9 + R * 0.5 + Math.random() * 0.8, 0.5 + Math.random() * 0.25, R > 0.7 && k === 0 ? 0xffffff : 0xffd27a, R > 0.7 ? 0xe0480c : 0xb02206, 3, 0.8, 0.8); }
    if (this.tick > 0) return; this.tick = 0.11; const at = a.from.clone().addScaledVector(a.dir, L);
    for (const q of g.combat.npcs) { const v = q.pose.p[1].clone().sub(a.from), l = v.length(); if (l < far && v.dot(a.dir) > l * 0.94 && !g.phys.ray(a.from, v.clone().divideScalar(l), l - 0.4, G.STATIC)) { this.fire.burn(q, 3.5); if (!q.hostile) continue; q.hp -= 2.5; if (!q.down) { q.r.take('body', a.dir, 0.12 + R * 0.16, 0, q.kind === 'brute' ? 0.5 : 1); q.vel.addScaledVector(a.dir, (0.5 + R * 1.3) * KINDS[q.kind].resist); } } }
    for (const q of g.props.near(a.from, 18)) { const v = q.pos.clone().sub(a.from), l = v.length(); if (l < far && v.dot(a.dir) > l * 0.92) { if (q.driven && q.armor > 0) g.props.hit(q, q.pos.clone(), a.dir, 26000, true); else this.fire.ignite(q); } }
    const o = a.hit?.owner; if (o && L < far) { if (o.type === 'structure') { if (Math.random() < 0.5) this.fire.light(at, a.hit!.n, 1.5, o.ref); g.destruct.strike(at, a.dir, 9000 * (1 + R), true, 0); } else if (o.type === 'ground' && Math.random() < 0.35) this.fire.light(at, UP, 1.1); else if (o.type === 'landmark') g.destruct.strike(at, a.dir, 14000, true, 0); }
    void raw; void dt;
  }
  private surge = [0, 0];
  /** Lightning takes the shortest way, then jumps on to whatever stands near. */
  private arc(i: number, held: number, raw: number) {
    const { g } = this, col = 0x6ec4ff, R = this.rush[i], surge = R >= 1 && (this.surge[i] -= raw) <= 0, first = !this.was[i] || surge; this.loud.arc = 1; if (this.cool[i] > 0 && !surge) return; this.cool[i] = 0.075; if (surge) { this.surge[i] = 0.65; g.haptics.blow(i, 1, 'glass'); } if (!this.was[i]) this.surge[i] = 0; const a = this.aimOf(i, 110); if (!surge) g.haptics.pulse(i, 0.3 + R * 0.3 + Math.random() * 0.35, 40);
    g.glow.bolt(a.from, a.to, 0.09 + R * 0.05 + (first ? 0.1 : 0) + (surge ? 0.08 : 0), col, surge ? 0.2 : 0.11, 0.09); g.glow.mote(a.to, V(), 0.7, 0.2, 0.16, 0xe6f6ff, 0x2a6cff); if (first) g.bus.emit('power', { kind: 'bolt', p: a.to.clone(), k: 0.6 });
    let from = a.to.clone(); const seen = new Set<unknown>(), k = first ? 3 : 1, o = a.hit?.owner;
    if (o?.type === 'npc' || o?.type === 'ragdoll') { this.jolt(o.ref, a.dir, k); seen.add(o.ref); } else if (o?.type === 'prop') { this.juice(o.ref, a.to, a.dir, k); seen.add(o.ref); } else if (o && (o.type === 'structure' || o.type === 'landmark')) { g.destruct.strike(a.to, a.dir, (first ? 70000 : 15000) * (1 + Math.min(1, held) * 0.5), true, 0); if (Math.random() < 0.4) g.fx.chips(a.to, a.dir.clone().multiplyScalar(-4), 5, 0.07, 'concrete'); if (first) { g.destruct.shatterGlass(a.to, 7, 8); if (o.type === 'structure') g.destruct.blackout(o.ref); } }
    for (let c = 0; c < 4; c++) { let best: any = null, bd = 9.5; for (const n of g.combat.npcs) if (n.hostile && n.state !== 'ko' && !seen.has(n)) { const d = n.pose.p[1].distanceTo(from); if (d < bd) { bd = d; best = n; } } if (!best) for (const q of g.props.near(from, 7)) if (q.type.mat === 'metal' && !seen.has(q)) { const d = q.pos.distanceTo(from); if (d < bd) { bd = d; best = q; } } if (!best) break; seen.add(best); const to = best.pose ? best.pose.p[1].clone() : best.pos.clone(); g.glow.bolt(from, to, 0.05, col, 0.1, 0.16); if (best.pose) this.jolt(best, to.clone().sub(from).normalize(), k * 0.7); else if (c < 2) this.juice(best, to, to.clone().sub(from).normalize(), k * 0.5); from = to; }
    void raw;
  }
  private jolt(n: Npc, dir: Vector3, k: number) { n.aware = 1; if (!n.hostile) { this.g.combat.alarm(n.pos, 5); return; } n.shocked = Math.max(n.shocked, 0.7); if (n.ragdoll) for (const b of n.ragdoll.bodies) b.applyImpulse({ x: (Math.random() - 0.5) * 9, y: Math.random() * 7, z: (Math.random() - 0.5) * 9 }, true); n.hp -= 3.2 * k; if (n.hp <= 0 && !n.ko) this.g.combat.struck(n, dir.clone().setY(0.4), 9, n.pose.p[1], true); else if (k > 2) this.g.combat.struck(n, dir, 3, n.pose.p[1], true); }
  /** Current through metal: engines die, alarms spark, and small things are flung about. */
  private juice(q: Prop, at: Vector3, dir: Vector3, k: number) { const { props, glow } = this.g; props.hit(q, at, dir, (q.type.limb ? 17000 : q.armor > 0 ? 42000 : Math.min(26000, q.type.mass * 13)) * k, true); for (let i = 0; i < 2; i++) { const [x, y, z] = q.type.half, r = () => q.pos.clone().add(V((Math.random() - 0.5) * 2 * x, (Math.random() - 0.5) * 2 * y, (Math.random() - 0.5) * 2 * z)); glow.bolt(r(), r(), 0.018, 0x9ad8ff, 0.12, 0.2); } }

  // ------------------------------------------------------------------ the big ones
  private gather(raw: number) { const { player: p, glow } = this.g, d = this.def, at = p.hands[0].world.clone().add(p.hands[1].world).multiplyScalar(0.5).add(V(0, 0.25, 0)); for (let i = 0; i < 2; i++) if (Math.random() < raw * 60) { const o = V(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(2.6); glow.mote(at.clone().add(o), o.multiplyScalar(-3), 0.16, 0.05, 0.4, d.hot, d.glow, 0, 0); } glow.mote(at, V(), 0.15 + this.ult * 0.6, 0.1, 0.07, d.hot, d.glow, 0, 0, 0.7); if (this.type === 'blue') glow.bolt(at, at.clone().add(V((Math.random() - 0.5) * 9, 26, (Math.random() - 0.5) * 9)), 0.05, 0x8ad0ff, 0.06, 0.1); }
  unleash() {
    const { g } = this, { player: p } = g; this.energy = Math.max(0, this.energy - 0.45); for (const i of [0, 1]) g.haptics.blow(i, 1.8, 'asphalt'); p.shake = 2; g.combat.awe(p.pos, 45, 0.85);
    if (this.kit) { this.kit.unleash(); return; }
    if (this.type === 'red') this.nova(p.pos.clone().setY(p.pos.y + 1), 30); else if (this.type === 'steel') this.salvo();
    else { const a = p.gaze.clone(), h = g.phys.ray(p.eye.clone().addScaledVector(a, 1), a, 160, G.STATIC | G.PROP), at = p.eye.clone().addScaledVector(a, h ? h.t : 70); if (!h) at.y = Math.max(g.ground.heightAt(at.x, at.z), this.type === 'blue' ? -1e9 : at.y); if (this.type === 'blue') { for (let i = 0; i < 6; i++) this.storms.push({ p: at.clone().add(V((Math.random() - 0.5) * (i ? 34 : 0), 0, (Math.random() - 0.5) * (i ? 34 : 0))), t: 0.05 + i * 0.32 }); g.bus.emit('power', { kind: 'thunder', p: at, k: 1 }); } else { this.wells.push({ p: at.add(V(0, 6, 0)), t: 4.2 }); g.bus.emit('power', { kind: 'well', p: at.clone(), k: 1 }); } }
  }
  private nova(c: Vector3, R: number) {
    const { g } = this; g.bus.emit('explosion', { p: c.clone(), r: 9 }); g.bus.emit('power', { kind: 'fwoosh', p: c.clone(), k: 2 }); g.fx.ring(c, R, 0.7); g.fx.explosion(c, 5); g.glow.burst(c, g.perf.tier ? 90 : 45, 46, 1.6, 0.9, 0xffe6a0, 0xc02606, 3); g.combat.blast(c, R, 20); g.props.blast(c, R * 0.8, 15, true); g.destruct.shatterGlass(c, R, 20);
    for (const n of g.combat.npcs) if (n.pos.distanceTo(c) < R) this.fire.burn(n, 5); for (let i = 0; i < 12; i++) { const a = (i / 12) * 6.283, d = V(Math.cos(a), 0.06, Math.sin(a)), h = g.phys.ray(c, d, R, G.STATIC); if (h?.owner?.type === 'structure' || h?.owner?.type === 'landmark') { const at = c.clone().addScaledVector(d, h.t); g.destruct.strike(at, d, 900000 * (1 - h.t / R * 0.6), true, 1.2); if (h.owner.type === 'structure') this.fire.light(at.addScaledVector(h.n, 0.2), h.n, 1.8, h.owner.ref); } else { const q = c.clone().addScaledVector(d, R * (0.25 + Math.random() * 0.4)); q.y = g.ground.heightAt(q.x, q.z); if (i % 3 === 0) this.fire.light(q, UP, 1.4); } }
    let n = 7; for (const q of g.props.near(c, R * 0.7)) { if (n-- <= 0) break; this.fire.ignite(q); } if (c.y - g.ground.heightAt(c.x, c.z) < 3) g.ground.crater(c, 4, 0.7);
  }
  /** Calls lightning down on a place: the first bolt exactly there, the rest around it. */
  summon(at: Vector3, n: number) { for (let i = 0; i < n; i++) this.storms.push({ p: at.clone().add(V((Math.random() - 0.5) * (i ? 26 : 0), 0, (Math.random() - 0.5) * (i ? 26 : 0))), t: 0.04 + i * 0.22 }); }
  private smite(at: Vector3) {
    const { g } = this, sky = at.clone().add(V((Math.random() - 0.5) * 40, 190, (Math.random() - 0.5) * 40)), h = g.phys.ray(at.clone().setY(at.y + 120), V(0, -1, 0), 180, G.STATIC), y = h ? at.y + 120 - h.t : g.ground.heightAt(at.x, at.z), p = at.clone().setY(y);
    for (let i = 0; i < 3; i++) g.glow.bolt(sky, p, 0.7 - i * 0.18, 0x7ec8ff, 0.34 + i * 0.06, 0.55); g.glow.burst(p, 22, 20, 0.9, 0.45, 0xffffff, 0x2a6cff); g.glow.mote(p, V(), 9, 5, 0.22, 0xcfe9ff, 0x2a6cff, 0, 0, 0.8); g.fx.ring(p, 13, 0.4); g.bus.emit('power', { kind: 'thunder', p: p.clone(), k: 1 }); g.bus.emit('shock', { p: p.clone(), r: 12, power: 4, kind: 'transform' });
    const E = 1500000; if (h?.owner?.type === 'structure') { g.destruct.blackout(h.owner.ref); g.destruct.damage(h.owner.ref, p, V(0, -1, 0), 3.6, true); g.destruct.scorch(h.owner.ref, p, 9); let k = 3; for (const s of g.destruct.near(p, 45)) if (k-- > 0) g.destruct.blackout(s); } else g.destruct.strike(p, V(0, -1, 0), E, true, 1); if (h?.owner?.type === 'ground') g.ground.crater(p, 3, 0.6); g.destruct.shatterGlass(p, 22, 16); g.props.blast(p, 11, 13, true); g.combat.blast(p, 10, 16);
    for (const n of g.combat.npcs) if (n.pos.distanceTo(p) < 16) this.jolt(n, UP, 6); for (const u of g.military.units) if (!u.dead && Math.hypot(u.body.pos.x - p.x, u.body.pos.z - p.z) < 9) g.props.hit(u.body, u.body.pos.clone(), V(0, -1, 0), 260000, true); g.haptics.pulse('both', 1, 160); g.player.shake = Math.min(2, g.player.shake + 1);
  }
  private weather(dt: number) {
    const { g } = this; for (let i = this.storms.length - 1; i >= 0; i--) if ((this.storms[i].t -= dt) <= 0) this.smite(this.storms.splice(i, 1)[0].p);
    for (let i = this.wells.length - 1; i >= 0; i--) {
      const w = this.wells[i]; w.t -= dt; this.loud.hum = 1; const R = 26, spin = this.time * 3; for (let k = 0; k < 3; k++) { const a = Math.random() * 6.28, r = 3 + Math.random() * 7, o = V(Math.cos(a) * r, (Math.random() - 0.5) * 3, Math.sin(a) * r); g.glow.mote(w.p.clone().add(o), V(-o.z, 0, o.x).multiplyScalar(1.6).addScaledVector(o, -1.8), 0.35, 0.05, 0.5, 0xe2c2ff, 0x4a10b0, 0, 0); } g.glow.mote(w.p, V(), 1.7 + Math.sin(spin) * 0.3, 1, 0.09, 0xffffff, 0x7a2cff, 0, 0, 0.6);
      const pull = (b: Body, m: number, k: number) => { const t = b.translation(), d = V(w.p.x - t.x, w.p.y - t.y, w.p.z - t.z), l = d.length(); if (l > R || l < 0.5) return; const f = (k * dt * m * (1 - l / R + 0.35)) / l, s = 0.45; b.applyImpulse({ x: (d.x - d.z * s) * f, y: d.y * f + m * 13 * dt, z: (d.z + d.x * s) * f }, true); };
      for (const q of g.props.near(w.p, R)) { if (q.held || q.type.mass > 24000 || g.props.bolted(q) || q.anchored && q.type.anchor > 20000) continue; const b = q.body && !q.anchored && !q.driven ? q.body : g.props.loosen(q); pull(b, q.type.mass, 46); } for (const d of g.destruct.debris) pull(d.body, d.mass, 52); for (const n of g.combat.npcs) { const l = n.pos.distanceTo(w.p); if (l < R * 0.8 && !n.ragdoll && n.state !== 'ko') g.combat.knock(n, w.p.clone().sub(n.pos).normalize().multiplyScalar(6).setY(5)); if (n.ragdoll) for (const b of n.ragdoll.bodies) pull(b, b.mass(), 55); }
      if (Math.random() < dt * 5) { const a = Math.random() * 6.28, d = V(Math.cos(a), -0.15, Math.sin(a)), h = g.phys.ray(w.p, d, R * 0.8, G.STATIC); if (h?.owner?.type === 'structure') { const at = w.p.clone().addScaledVector(d, h.t); g.destruct.strike(at, d.clone().negate(), 260000, true, 0.8); } }
      if (w.t <= 0) { this.wells.splice(i, 1); g.fx.ring(w.p, 24, 0.5); g.glow.burst(w.p, 50, 34, 0.9, 0.7, 0xffffff, 0x6a1fe0); g.props.blast(w.p, 24, 20, true); g.combat.blast(w.p, 22, 18); for (const d of g.destruct.debris) { const t = d.body.translation(), v = V(t.x - w.p.x, t.y - w.p.y, t.z - w.p.z), l = v.length(); if (l < 20) d.body.setLinvel(v.multiplyScalar(30 / (l + 1)), true); } g.bus.emit('explosion', { p: w.p.clone(), r: 8 }); this.pulse(w.p, 24); for (let k = 0; k < 8; k++) { const a = k * 0.785, d = V(Math.cos(a), -0.1, Math.sin(a)), h = g.phys.ray(w.p, d, 22, G.STATIC); if (h?.owner?.type === 'structure') g.destruct.strike(w.p.clone().addScaledVector(d, h.t), d, 700000, true, 1); } }
    }
  }
  private pulse(p: Vector3, r: number) { this.dome.position.copy(p); this.domeT = 0; this.domeR = r; }

  /** What a clap and a hard landing do besides moving air. */
  private clapped(at: Vector3, k: number) {
    const { g } = this, d = g.player.gaze.clone(); if (this.green || g.suit.kid) return; const R = 10 + k * 22; if (this.kit) { this.kit.clapped(at, k, R); return; }
    if (this.type === 'steel') { g.fx.ring(at, R * 0.6, 0.35); g.destruct.shatterGlass(at.clone().addScaledVector(d, R * 0.5), R * 0.6, 8 + k * 12); for (const n of g.combat.npcs) { const v = n.pose.p[1].clone().sub(at), l = v.length(); if (n.hostile && l < R && v.dot(d) > l * 0.55) n.shocked = Math.max(n.shocked, 0.8 + k); } for (let i = 0; i < 18; i++) { const v = d.clone().add(V((Math.random() - 0.5) * 0.9, (Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.9)).normalize().multiplyScalar(30 + Math.random() * 30 * k); g.glow.mote(at, v, 0.06, 0.02, 0.35, 0xffffff, this.def.glow, 0, 1.4); } for (const w of ['handL', 'handR', 'gauntlet']) g.suit.kick(w, 1); g.bus.emit('power', { kind: 'sonic', p: at.clone(), k }); return; }
    if (this.type === 'purple') { this.pulse(at, R * 0.8); g.combat.blast(at, R * 0.7, 9 + k * 8); for (const s of g.military.shells) if (!s.mine && s.p.distanceTo(at) < R) { s.mine = true; s.age = 0; s.v.multiplyScalar(-1.3); } g.bus.emit('power', { kind: 'field', p: at.clone(), k }); return; }
    const targets: Vector3[] = []; const inside = (q: Vector3) => { const v = q.clone().sub(at), l = v.length(); return l < R && v.dot(d) > l * 0.6; };
    for (const n of g.combat.npcs) if (inside(n.pose.p[1])) { targets.push(n.pose.p[1].clone()); if (this.type === 'red') this.fire.burn(n, 4); else this.jolt(n, d, 4); }
    for (const q of g.props.near(at, R)) if (inside(q.pos) && targets.length < 12) { if (this.type === 'red') this.fire.ignite(q); else if (q.type.mat === 'metal') { targets.push(q.pos.clone()); this.juice(q, q.pos.clone(), d, 1.4); } }
    if (this.type === 'red') { for (let i = 0; i < (g.perf.tier ? 60 : 28); i++) { const v = d.clone().add(V((Math.random() - 0.5) * 1.1, (Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 1.1)).normalize().multiplyScalar(20 + Math.random() * 26 * k); g.glow.mote(at, v, 0.4, 1.6 + k, 0.7 + Math.random() * 0.3, 0xffd27a, 0xa01c04, 2, 1.2, 0.85); } for (const e of [-0.5, -0.2, 0.2, 0.5]) { const r = d.clone().applyAxisAngle(UP, e), h = g.phys.ray(at, r, R, G.STATIC); if (h?.owner?.type === 'structure') this.fire.light(at.clone().addScaledVector(r, h.t), h.n, 1.6, h.owner.ref); } g.bus.emit('power', { kind: 'fwoosh', p: at.clone(), k }); }
    else { while (targets.length < 5) targets.push(at.clone().addScaledVector(d.clone().applyAxisAngle(UP, (Math.random() - 0.5) * 1.6), R * (0.5 + Math.random() * 0.5))); for (const t of targets) g.glow.bolt(at, t, 0.09, 0x7ec8ff, 0.28, 0.14); g.bus.emit('power', { kind: 'bolt', p: at.clone(), k }); }
  }
  private stomped(at: Vector3, r: number, power: number) {
    const { g } = this; if (this.green || g.suit.kid || power < 1.5) return; if (this.kit) { this.kit.stomped(at, r, power); return; } const n = 9;
    if (this.type === 'red') for (let i = 0; i < n * 3; i++) { const a = (i / (n * 3)) * 6.283; g.glow.mote(at.clone().add(V(0, 0.3, 0)), V(Math.cos(a), 0.12, Math.sin(a)).multiplyScalar(r * 2.6), 0.5, 1.3, 0.6, 0xffc65a, 0xa01c04, 2.4, 2.6); if (i % 9 === 0 && power > 3) this.fire.light(at.clone().add(V(Math.cos(a) * r * 0.35, 0, Math.sin(a) * r * 0.35)), UP, 1); }
    else if (this.type === 'blue') { for (let i = 0; i < n; i++) { const a = (i / n) * 6.283; g.glow.bolt(at.clone().add(V(0, 0.2, 0)), at.clone().add(V(Math.cos(a) * r * 0.8, 0.3, Math.sin(a) * r * 0.8)), 0.06, 0x7ec8ff, 0.25, 0.12); } for (const q of g.combat.npcs) if (q.pos.distanceTo(at) < r) this.jolt(q, UP, 2); }
    else if (this.type === 'steel') { for (let i = 0; i < 22; i++) { const a = (i / 22) * 6.283; g.glow.mote(at.clone().add(V(0, 0.15, 0)), V(Math.cos(a), 0.05, Math.sin(a)).multiplyScalar(r * 3), 0.09, 0.03, 0.4, 0xffffff, this.def.glow, 0, 2.4); } g.suit.kick('boot', 1); g.suit.kick('shin', 0.8); g.suit.kick('knee', 0.8); for (const q of g.combat.npcs) if (q.hostile && q.state !== 'ko' && q.pos.distanceTo(at) < r * 0.7) q.shocked = Math.max(q.shocked, 0.7); }
    else { this.pulse(at, r * 0.8); for (const q of g.props.near(at, r)) if (!q.anchored && !q.driven && !q.held && q.type.mass < 5000) g.props.wake(q).applyImpulse({ x: 0, y: q.type.mass * 8, z: 0 }, true); }
  }

  // ------------------------------------------------------------------ projectiles
  private fly(dt: number) {
    const { g } = this;
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const s = this.shots[i]; s.age += dt; if (s.kind === 'missile') { if (s.age > 0) this.steer(s, dt); else { s.p.addScaledVector(g.player.vel, dt); continue; } } const purple = s.kind === 'seeker', steel = s.kind === 'pulse' || s.kind === 'missile';
      if (purple) { let m: any = s.mark; if (m && (m.gone || m.state === 'ko')) m = s.mark = null; if (!m && s.age < 1.4) { let bd = 40; for (const n of g.combat.npcs) if (n.hostile && n.state !== 'ko') { const v = n.pos.clone().sub(s.p), l = v.length(); if (l < bd && v.dot(s.v) > l * s.v.length() * 0.5) { bd = l; s.mark = n; } } } const T: Vector3 | null = m ? (m.pose ? m.pose.p[1] : m.pos) : null; if (T) s.v.lerp(T.clone().sub(s.p).setLength(58), damp(5 + s.age * 8, dt)); else s.v.setLength(Math.min(58, s.v.length() + dt * 60)); } else if (!steel) s.v.y -= 5 * dt;
      const l = s.v.length(), d = s.v.clone().divideScalar(l || 1), h = g.phys.ray(s.p, d, l * dt + 0.25, G.STATIC | G.PROP | G.NPC | G.RAGDOLL | G.DEBRIS); const p0 = s.p.clone();
      if (h || s.age > (purple ? 2.4 : s.kind === 'pulse' ? 1.6 : 4)) { const at = s.p.clone().addScaledVector(d, h ? h.t : 0); this.shots.splice(i, 1); this.land(s, at, d, h); continue; }
      s.p.addScaledVector(s.v, dt); if (s.kind === 'pulse') { g.glow.bolt(p0, s.p, 0.045, this.def.glow, 0.07, 0); g.glow.mote(s.p, V(), 0.14, 0.05, 0.05, 0xffffff, this.def.glow, 0, 0); } else if (s.kind === 'missile') { g.glow.bolt(p0, s.p, 0.03, 0xffb060, 0.2, 0); g.glow.mote(s.p, V(), 0.13, 0.04, 0.07, 0xffffff, 0xff8a3a, 0, 0); } else if (purple) { g.glow.bolt(p0, s.p, 0.05 * s.k, 0xc07aff, 0.16, 0); g.glow.mote(s.p, V(), 0.2 * s.k, 0.02, 0.2, 0xffffff, 0x7a2cff, 0, 0); } else { g.glow.mote(s.p, V(), 0.55, 0.3, 0.09, 0xfff0b8, 0xff8a2a, 0, 0); for (let k = 0; k < 2; k++) g.glow.flame(p0.clone().lerp(s.p, Math.random()), 0.5); }
    }
  }
  /** Out and up first, then round onto the target, with a wobble that dies away as it closes in. */
  private steer(s: Shot, dt: number) {
    let m = s.mark as any; if (m && (m.gone || m.state === 'ko')) { s.goal = (m.pose ? m.pose.p[1] : m.pos).clone(); m = s.mark = null; } const T: Vector3 | undefined = m ? (m.pose ? m.pose.p[1] : m.pos) : s.goal, sp = Math.min(78, 18 + s.age * 60); if (!T || s.age < 0.26) { s.v.multiplyScalar(1 - dt * 0.6); return; }
    const to = T.clone().sub(s.p), l = to.length(), w = Math.min(1, l / 30) * 9; to.setLength(sp).add(V(Math.sin(s.age * 9 + s.phase) * w, Math.cos(s.age * 8 + s.phase * 2) * w, Math.cos(s.age * 9 + s.phase) * w)); s.v.lerp(to, damp(3.5 + s.age * 9, dt)).setLength(sp);
  }
  private land(s: Shot, at: Vector3, d: Vector3, h: ReturnType<Game['phys']['ray']>) {
    const { g } = this, o = h?.owner;
    if (s.kind === 'pulse') {
      g.glow.burst(at, 12, 9, 0.16, 0.3, 0xffffff, this.def.glow); g.glow.mote(at, V(), 0.9, 0.2, 0.12, 0xffffff, this.def.glow, 0, 0); g.fx.ring(at, 2.2, 0.2); g.bus.emit('power', { kind: 'pulseHit', p: at.clone(), k: 1 });
      if (o?.type === 'npc' || o?.type === 'ragdoll') g.combat.struck(o.ref, d.clone().setY(d.y + 0.2).normalize(), 12, at, true, { zone: 'body', k: 1, side: 0, hold: 0.06 }); else if (o?.type === 'prop') g.props.hit(o.ref, at, d, 62000, true); else if (o?.type === 'structure' || o?.type === 'landmark') { g.destruct.strike(at, d, 210000, true, 0.8); g.destruct.shatterGlass(at, 4, 5); } else if (o?.type === 'ground') g.ground.crater(at, 0.9, 0.14); else if (o?.type === 'shard') o.ref.body.applyImpulse(d.clone().multiplyScalar(o.ref.mass * 14), true); return;
    }
    if (s.kind === 'missile') {
      g.fx.explosion(at, 2.1); g.glow.burst(at, 9, 11, 0.5, 0.4, 0xffe6a0, 0xc02606, 2); g.bus.emit('explosion', { p: at.clone(), r: 2.4 }); g.combat.blast(at, 3.6, 10); g.props.blast(at, 3.6, 6, true); if (o?.type === 'structure' || o?.type === 'landmark') g.destruct.strike(at, d, 170000, true, 0.8); else if (o?.type === 'prop') g.props.hit(o.ref, at, d, 70000, true); else if (o?.type === 'ground') g.ground.crater(at, 1.1, 0.2); return;
    }
    if (s.kind === 'fire') {
      g.fx.explosion(at, 3.2); g.glow.burst(at, 20, 13, 0.9, 0.55, 0xffe6a0, 0xc02606, 3); g.bus.emit('explosion', { p: at.clone(), r: 3.6 }); g.combat.blast(at, 5, 11); g.props.blast(at, 5.5, 8, true); this.fire.heat(at, 3.4, 4);
      if (o?.type === 'structure' || o?.type === 'landmark') { g.destruct.strike(at, d, 380000, true, 0.9); if (o.type === 'structure') this.fire.light(at, h!.n, 1.7, o.ref); } else if (o?.type === 'ground') { g.ground.crater(at, 1.5, 0.25); this.fire.light(at, UP, 1.3); } else if (o?.type === 'prop') g.props.hit(o.ref, at, d, 90000, true);
    } else {
      g.glow.burst(at, 10, 9, 0.4, 0.35, 0xf3e2ff, 0x6a1fe0); g.bus.emit('power', { kind: 'arcaneHit', p: at.clone(), k: 1 });
      if (o?.type === 'npc' || o?.type === 'ragdoll') { const heavy = s.k > 1; g.combat.struck(o.ref, d.clone().setY(d.y + 0.25).normalize(), heavy ? 16 : 8, at, true, { zone: 'body', k: heavy ? 1.4 : 0.8, side: 0, hold: heavy ? 0.09 : 0.045 }); if (heavy) { g.fx.ring(at, 3, 0.25); g.combat.blast(at, 3.4, 8); } } else if (o?.type === 'prop') g.props.hit(o.ref, at, d, 24000, true); else if (o?.type === 'structure' || o?.type === 'landmark') { const old = new Set(g.destruct.debris); g.destruct.strike(at, d, 90000, true, 0.6); g.destruct.levitate(g.destruct.debris.filter((q) => !old.has(q)), 1.8); } else if (o?.type === 'shard') o.ref.body.applyImpulse(d.clone().multiplyScalar(o.ref.mass * 9), true);
    }
  }

  // ------------------------------------------------------------------ telekinesis
  /** Takes hold of a thing or a person from afar, or says that it cannot. */
  take(o: any, off: Vector3): Carried | null {
    const { g } = this; if (o.type === 'prop') { const q = o.ref as Prop; if (q.gone || q.held || q.type.mass > 24000 || g.props.bolted(q)) return null; const b = g.props.loosen(q); q.held = true; q.thrownByPlayer = true; q.thrownAt = null; return { kind: 'prop', ref: q, body: b, mass: q.type.mass, off }; }
    if (o.type === 'shard') { if (o.ref.held) return null; o.ref.held = true; return { kind: 'shard', ref: o.ref, body: o.ref.body, mass: o.ref.mass, off }; }
    if ((o.type === 'npc' || o.type === 'ragdoll') && o.ref.kind !== 'civilian') { const b = g.combat.seize(o.ref); return b ? { kind: 'npc', ref: o.ref, body: b, mass: 85, off } : null; } return null;
  }
  private telekinesis(dt: number, raw: number, open: boolean) {
    const { g } = this, { input, vr } = g;
    for (let i = 0; i < (vr.active ? 2 : 1); i++) {
      const grip = !open && input.hands[i].grip > (this.gripWas[i] ? 0.35 : 0.6), P = this.pulls[i], hand = vr.active ? i : 1;
      if (grip && !this.gripWas[i] && !g.interact.held(i)) {
        const a = this.aimOf(hand, 70), o = a.hit?.owner; if (o && a.hit!.t > 1.2) {
          const list: Carried[] = [], add = (x: any, v: Vector3) => { const c = this.take(x, v); if (c) list.push(c); return !!c; };
          if (o.type === 'structure' || o.type === 'landmark') { // wrench a piece out of the wall and take it along
            const old = new Set(g.destruct.debris); if (o.type === 'structure') g.destruct.sudden(() => g.destruct.damage(o.ref, a.to, a.dir.clone().negate(), 1.9, true)); else g.destruct.strike(a.to, a.dir, 600000, true, 1); g.destruct.debris.filter((q) => !old.has(q)).sort((x, y) => y.area - x.area).slice(0, 6).forEach((q, k) => add({ type: 'shard', ref: q }, V(Math.cos(k * 1.9), Math.sin(k * 2.6) * 0.7, Math.sin(k * 1.9)).multiplyScalar(k ? 1.5 : 0)));
          } else if (o.type !== 'ground' && add(o, V())) { let k = 1; for (const q of g.props.near(a.to, 4)) if (k < 5 && q !== o.ref && q.type.mass < 500 && !q.anchored) { if (add({ type: 'prop', ref: q }, V(Math.cos(k * 1.9) * 2, 0.6, Math.sin(k * 1.9) * 2))) k++; } }
          else for (const q of g.props.near(a.to, 3.5)) if (!q.anchored && list.length < 5) add({ type: 'prop', ref: q }, V(Math.cos(list.length * 1.9), 0.4, Math.sin(list.length * 1.9)).multiplyScalar(list.length ? 1.6 : 0));
          if (list.length) { this.pulls[i] = { at: a.to.clone(), list, dist: clamp(a.from.distanceTo(a.to) * 0.6, 5, 22), age: 0 }; g.bus.emit('power', { kind: 'grip', p: a.to.clone(), k: 1 }); g.haptics.pulse(i, 0.9, 120); }
        }
      }
      if (P) { if (!grip) { this.drop(i, true); } else this.carry(i, hand, P, dt, raw); } this.gripWas[i] = grip;
    }
  }
  private carry(i: number, hand: number, P: Pull, dt: number, raw: number) {
    const { g } = this, h = g.player.hands[hand], from = h.world, dir = g.vr.active ? h.aim : g.player.gaze; P.age += raw; this.loud.hum = 0.7; P.at.copy(g.vr.active ? from : g.player.eye).addScaledVector(dir, P.dist); const y = g.ground.heightAt(P.at.x, P.at.z); if (P.at.y < y + 1.2) P.at.y = y + 1.2;
    P.list = P.list.filter((c) => this.alive(c)); if (!P.list.length) { this.pulls[i] = null; return; } if (dt <= 0) return;
    for (const c of P.list) { const t = c.body.translation(), T = P.at.clone().add(c.off.clone().applyAxisAngle(UP, this.time * 1.1)), v = T.sub(V(t.x, t.y, t.z)).multiplyScalar(7 * Math.min(1, P.age * 2 + 0.2)).add(g.player.vel).clampLength(0, 75); c.body.setLinvel(v, true); const w = c.body.angvel(); c.body.setAngvel({ x: w.x * 0.96, y: w.y * 0.96 + 0.04, z: w.z * 0.96 }, true); if (Math.random() < raw * 14) g.glow.mote(V(t.x, t.y, t.z).add(V((Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2)), V(0, 0.5, 0), 0.2, 0.03, 0.4, 0xe2c2ff, 0x5a1fc0); }
    if (this.tick <= 0) { this.tick = 0.05; const t = P.list[0].body.translation(); g.glow.bolt(from, V(t.x, t.y, t.z), 0.03, 0xb070ff, 0.07, 0.05); } g.haptics.pulse(i, 0.12, 25);
  }
  /** A pulled thing may have burst, or a person got up and gone down again with a new body, since the last frame. */
  alive(c: Pull['list'][number]) { return c.kind === 'prop' ? !c.ref.gone && c.ref.body === c.body : c.kind === 'shard' ? this.g.destruct.debris.includes(c.ref) : !!c.ref.ragdoll?.bodies.includes(c.body); }
  /** Lets go of things taken with take(), at this speed. */
  toss(list: Carried[], v: Vector3) {
    const { g } = this; list = list.filter((c) => this.alive(c));
    for (const c of list) { if (c.kind === 'prop') { c.ref.held = false; if (c.ref.gone || c.ref.body !== c.body) continue; c.ref.thrownAt = c.ref.pos.clone(); } else if (c.kind === 'shard') { c.ref.held = false; if (!g.destruct.debris.includes(c.ref)) continue; c.body.collider(0).setCollisionGroups(GROUPS.debris); } c.body.setLinvel(v.clone().add(V((Math.random() - 0.5) * 3, Math.random() * 2, (Math.random() - 0.5) * 3)), true); if (c.kind === 'npc') g.combat.thrown(c.ref, v); }
  }
  private drop(i: number, fling = false) {
    const P = this.pulls[i]; this.pulls[i] = null; if (!P) return; P.list = P.list.filter((c) => this.alive(c)); const { g } = this, hand = g.vr.active ? i : 1, h = g.player.hands[hand], sp = h.relVel.length() / g.scaling.rigScale, go = fling && (!g.vr.active || sp > 1.3), aim = g.vr.active ? h.relVel.clone().normalize().lerp(h.aim, 0.55).normalize() : g.player.gaze.clone(), v = go ? aim.multiplyScalar(g.vr.active ? clamp(sp * 13, 24, 70) : 48).add(V(0, 2, 0)).add(g.player.vel) : g.player.vel.clone();
    this.toss(P.list, v);
    if (go) { g.bus.emit('throwObj', { p: P.at.clone(), mass: P.list[0].mass, speed: v.length() }); g.haptics.pulse(i, 1, 120); }
  }
  /** What a fist does besides hitting. Every fifth blow in a row sets off something bigger. */
  landed(n: Npc, at: Vector3, dir: Vector3, k: number, combo: number) {
    const { g } = this, big = combo > 0 && combo % 5 === 0;
    if (this.kit) this.kit.landed(n, at, dir, k, big); else
    if (this.type === 'red') { this.fire.burn(n, 3); g.glow.burst(at, 9, 8, 0.09 * g.scaling.rigScale, 0.3, 0xffc870, 0xc02606, 2); }
    else if (this.type === 'blue') { let from = at.clone(), left = big ? 7 : 2; this.jolt(n, dir, 3); for (const q of g.combat.npcs) if (q !== n && q.hostile && q.state !== 'ko' && q.pose.p[1].distanceTo(at) < (big ? 16 : 7) && left-- > 0) { g.glow.bolt(from, q.pose.p[1], 0.06, 0x7ec8ff, 0.16, 0.15); this.jolt(q, q.pos.clone().sub(at).normalize(), big ? 6 : 2.5); from = q.pose.p[1].clone(); } }
    else if (this.type === 'steel') { if (g.suit.kid) return; n.shocked = Math.max(n.shocked, 0.25); g.glow.burst(at, 7, 7, 0.05 * g.scaling.rigScale, 0.2, 0xffffff, this.def.glow); for (const w of ['hand', 'cannon']) g.suit.kick(w, 0.8); }
    else if (this.type === 'purple') this.echoes.push({ n, d: dir.clone(), t: 0.22, k }); // the blow lands a second time by itself
    if (!big) return; for (const i of [0, 1]) g.haptics.blow(i, 1.7, 'concrete'); g.combat.pause(n, 0.13); g.glow.burst(at, 24, 11, 0.05 * g.scaling.rigScale, 0.4, 0xffe9c8, this.def.glow); g.fx.ring(at, 5 + g.scaling.power * 2, 0.3);
    if (this.type === 'green') { g.shock(n.pos.clone(), 9, 3 + g.scaling.power, 'slam', true); for (const q of g.combat.npcs) { const l = q.pos.distanceTo(n.pos); if (q.hostile && q.state !== 'ko' && l < 7) g.combat.knock(q, q.pos.clone().sub(g.player.pos).setY(0).normalize().multiplyScalar(11 - l).setY(6)); } g.ground.crater(n.pos.clone(), 2, 0.4); for (let i = 0; i < 3; i++) g.ground.fissure(n.pos.clone(), V(Math.cos(i * 2.1), 0, Math.sin(i * 2.1)), 6, 0.6); }
    else if (this.type === 'red') { g.fx.explosion(at, 3); g.bus.emit('power', { kind: 'fwoosh', p: at.clone(), k: 1 }); this.fire.heat(at, 5, 4); g.combat.blast(at, 5.5, 10); g.props.blast(at, 5, 8, true); }
    else if (this.type === 'blue') { g.glow.bolt(at.clone().add(V(0, 60, 0)), at, 0.3, 0x7ec8ff, 0.25, 0.4); g.bus.emit('power', { kind: 'thunder', p: at.clone(), k: 1 }); }
    else if (this.type === 'steel') { g.bus.emit('power', { kind: 'sonic', p: at.clone(), k: 1 }); g.fx.ring(at, 7, 0.3); g.combat.blast(at, 6, 11); g.props.blast(at, 5.5, 8, true); g.destruct.shatterGlass(at, 9, 8); }
    else if (this.type === 'purple') { this.pulse(at, 8); g.bus.emit('power', { kind: 'field', p: at.clone(), k: 1 }); for (const q of g.combat.npcs) if (q.hostile && q.state !== 'ko' && q.pos.distanceTo(at) < 8) g.combat.knock(q, V(0, 9, 0)); }
  }
  private echoes: { n: Npc; d: Vector3; t: number; k: number }[] = [];
  private echo(dt: number) { for (let i = this.echoes.length - 1; i >= 0; i--) { const e = this.echoes[i]; if ((e.t -= dt) > 0) continue; this.echoes.splice(i, 1); if (e.n.gone) continue; const at = e.n.pose.p[1].clone(); this.g.glow.burst(at, 8, 5, 0.3, 0.3, 0xf3e2ff, 0x6a1fe0); this.g.fx.ring(at, 1.6, 0.2); this.g.combat.struck(e.n, e.d.setY(0.3).normalize(), 9 * e.k + 3, at, true, { zone: 'body', k: 0.9, side: 0, hold: 0.05 }); } }
  get carrying() { return this.pulls.some((x) => x); }

  // ------------------------------------------------------------------ shield and glow
  /** True when the shield takes this hit. dir is the way the blow travels. */
  guards(dir: Vector3, amount: number) {
    if (this.type !== 'purple' || this.shield < 0.6) return false; if (dir.dot(this.g.player.hands[0].aim) > 0.35) return false; this.flash = 1; this.energy = Math.max(0, this.energy - amount * 0.004); if (this.energy <= 0) this.shield = 0; this.g.haptics.pulse(0, 1, 90); this.g.bus.emit('power', { kind: 'block', p: this.disc.position.clone(), k: 1 }); return true;
  }
  private shieldArm(raw: number) {
    const { g } = this, h = g.player.hands[0], on = this.type === 'purple' && this.hold[0] > 0 && this.energy > 0.02; this.shield += ((on ? 1 : 0) - this.shield) * damp(on ? 16 : 10, raw); if (this.shield < 0.02) this.shield = 0; if (on) this.loud.hum = Math.max(this.loud.hum, 0.35);
    const u = (this.disc.material as ShaderMaterial).uniforms; this.disc.visible = this.shield > 0; if (this.disc.visible) { const S = g.scaling.scale; this.disc.position.copy(h.world).addScaledVector(h.aim, 0.34 * S); this.disc.quaternion.setFromUnitVectors(V(0, 0, 1), h.aim); this.disc.scale.setScalar(0.92 * S * this.shield); u.a.value = this.shield; u.t.value = this.time; u.f.value = this.flash; for (const s of g.military.shells) if (!s.mine && s.p.distanceTo(this.disc.position) < 3.2 && s.v.dot(h.aim) < 0) { s.mine = true; s.age = 0; s.v.copy(h.aim).multiplyScalar(70); this.flash = 1; g.haptics.pulse(0, 1, 140); g.bus.emit('power', { kind: 'block', p: s.p.clone(), k: 1 }); }
      if (on && h.relVel.dot(h.aim) > 3 * S && this.cool[0] <= 0) { this.cool[0] = 0.7; const at = this.disc.position.clone(); this.flash = 1; for (const n of g.combat.npcs) { const v = n.pose.p[1].clone().sub(at), l = v.length(); if (l < 5 && v.dot(h.aim) > l * 0.5) g.combat.struck(n, h.aim.clone().setY(h.aim.y + 0.25).normalize(), 13, n.pose.p[1], true); } for (const q of g.props.near(at, 5)) if (q.pos.clone().sub(at).normalize().dot(h.aim) > 0.5) g.props.hit(q, q.pos.clone(), h.aim, 26000, true); g.fx.ring(at, 3, 0.25); g.bus.emit('power', { kind: 'field', p: at, k: 0.4 }); } }
    this.domeT += raw * 1.7; const d = (this.dome.material as ShaderMaterial).uniforms; this.dome.visible = this.domeT < 1; if (this.dome.visible) { this.dome.scale.setScalar(0.5 + this.domeR * Math.sqrt(this.domeT)); d.a.value = 1 - this.domeT; d.t.value = this.time; }
  }
  /** Light from the boots and the fins, stronger the harder he flies. */
  private thrust(raw: number) {
    const { g } = this, { player: p, glow } = g, c = this.def; if (!this.flying) return; const v = p.vel.length(), k = 0.45 + 0.55 * clamp(v / 34, 0, 1), S = g.scaling.scale; this.loud.jet = Math.max(this.loud.jet, 0.35 + k * 0.45 + (this.boost ? 0.2 : 0));
    const n = this.boost ? 1 : 0.7; for (const b of ['footL', 'footR', 'finL', 'finR']) { const fin = b.startsWith('fin'), q = V(fin ? (b === 'finR' ? 0.11 : -0.11) : 0, fin ? -0.12 : -0.05, fin ? 0.16 : 0.02).multiplyScalar(S), m = g.avatar.bone(fin ? 'chest' : b); q.applyQuaternion(m.getWorldQuaternion(this.wq)).add(V().setFromMatrixPosition(m.matrixWorld)); const d = V(0, -1, 0).applyQuaternion(this.wq); if (fin) d.lerp(p.vel, v > 6 ? -0.03 : 0).normalize(); if (Math.random() < raw * 60 * n) glow.mote(q, d.multiplyScalar(5 + k * 9).add(p.vel), (fin ? 0.035 : 0.055) * S * (1 + k), 0.012, 0.16 + k * 0.08, c.hot, c.glow, 0, 1); }
    if (this.boost && !g.vr.active && p.thirdPerson) glow.bolt(p.pos, p.pos.clone().addScaledVector(p.vel, -0.1), 0.07, c.glow, 0.1, 0);
  }
  private wq = new Quaternion();
  private aura(raw: number) {
    const { g } = this, { player: p, glow, scaling: s, vr } = g; if (this.green || g.suit.kid || this.kit) return; if (this.type === 'steel') { this.thrust(raw); return; } const d = this.def, seen = vr.active || !p.thirdPerson, k = raw * (g.perf.tier ? 1 : 0.6);
    const body = () => { const a = Math.random() * 6.28; return p.pos.clone().add(V(Math.cos(a) * 0.3, Math.random() * (seen ? 1.05 : 1.7) * s.scale, Math.sin(a) * 0.3)); };
    for (let i = 0; i < 2; i++) { const w = p.hands[i].world.clone().add(V((Math.random() - 0.5) * 0.12, (Math.random() - 0.5) * 0.12, (Math.random() - 0.5) * 0.12)); if (this.type === 'red' && Math.random() < k * 26) glow.mote(w, V(0, 0.5, 0).addScaledVector(p.vel, 0.7), 0.09, 0.02, 0.32, 0xffc65a, 0xc02606, 3); if (this.type === 'blue' && Math.random() < k * 9) glow.bolt(w, w.clone().add(V((Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.4)), 0.006, 0x9ad8ff, 0.09, 0.3); if (this.type === 'purple' && Math.random() < k * 14) { const a = this.time * 5 + i * 3; glow.mote(p.hands[i].world.clone().add(V(Math.cos(a) * 0.14, Math.sin(a * 1.3) * 0.08, Math.sin(a) * 0.14)), V(), 0.045, 0.01, 0.4, 0xf3e2ff, 0x7a2cff, 0, 0); } }
    if (this.type === 'red') { if (Math.random() < k * 26) glow.flame(body(), 0.22, p.vel.clone().multiplyScalar(0.8)); if (this.jetting) { this.loud.jet = 1; for (let i = 0; i < 2; i++) for (const q of [p.hands[i].world, p.pos]) glow.mote(q.clone().add(V((Math.random() - 0.5) * 0.2, -0.1, (Math.random() - 0.5) * 0.2)), V((Math.random() - 0.5) * 2, -16, (Math.random() - 0.5) * 2).add(p.vel), 0.2, 0.5, 0.26, 0xfff0b8, 0xff4a0a, 0, 1); if (g.ground.heightAt(p.pos.x, p.pos.z) > p.pos.y - 6 && Math.random() < raw * 6) this.fire.heat(p.pos, 2.4, 2); } const v = Math.hypot(p.vel.x, p.vel.z); if (p.grounded && v > 15 && Math.random() < raw * 5) this.fire.light(p.pos.clone().addScaledVector(p.vel, -0.12), UP, 0.8); }
    if (this.type === 'blue') { if (Math.random() < k * 7) { const a = body(); glow.bolt(a, body(), 0.01, 0x7ec8ff, 0.1, 0.25); } if (this.flying) { const v = p.vel.length(); this.loud.arc = Math.max(this.loud.arc, 0.25); if (v > 20) { const b = p.pos.clone().addScaledVector(p.vel, -0.03); glow.mote(b, p.vel.clone().multiplyScalar(0.25), 0.3 + v * 0.003, 0.05, 0.5, 0x9ad8ff, 0x143a9a, 0, 0.5, 0.6); if (this.boost && !seen) glow.bolt(b, b.clone().addScaledVector(p.vel, -0.12), 0.1, 0x5ab8ff, 0.12, 0.08); } } }
    if (this.type === 'purple' && this.flying && Math.random() < k * 20) { const a = Math.random() * 6.28; glow.mote(p.pos.clone().add(V(Math.cos(a) * 0.6, -0.05, Math.sin(a) * 0.6)), V(0, -0.8, 0), 0.14, 0.02, 0.6, d.hot, 0x5a1fc0, 0, 0.5); }
  }
}
void lerp; void Quaternion;
