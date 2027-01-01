import { Comic } from '../render/Comic';
import { COVER } from '../ui/cover';
import { THEME } from '../ui/theme';
import { type InstancedMesh, PerspectiveCamera, Vector3 } from 'three';
import { Bus, V, clamp } from './util';
import { RenderSystem } from '../render/Renderer';
import { loadSurfaces } from '../render/TextureLab';
import { Distant } from '../perf/Distant';
import { ShardMesh } from '../render/ShardMesh';
import { Effects } from '../render/Effects';
import { G, PhysicsSystem } from '../physics/PhysicsSystem';
import { InputState } from '../player/Input';
import { DesktopInput } from '../player/DesktopInput';
import { VRController } from '../player/VRController';
import { PlayerController } from '../player/PlayerController';
import { HeightSettler } from '../player/Tracking';
import { CharacterScalingSystem } from '../player/CharacterScalingSystem';
import { TransformationSystem } from '../player/TransformationSystem';
import { armor } from '../player/Armor';
import { SuitSystem } from '../powers/SuitSystem';
import { HammerSystem } from '../powers/HammerSystem';
import { people } from '../player/People';
import { Avatar } from '../player/Avatar';
import { HapticsSystem } from '../haptics/HapticsSystem';
import { PerformanceManager } from '../perf/PerformanceManager';
import { SlowMotionSystem } from '../abilities/SlowMotionSystem';
import { SuperJumpSystem } from '../abilities/SuperJumpSystem';
import { SuperSpeedSystem } from '../abilities/SuperSpeedSystem';
import { DestructionSystem } from '../destruction/DestructionSystem';
import { WorldReaction } from '../destruction/WorldReaction';
import { StructuralDamageSystem } from '../destruction/StructuralDamageSystem';
import { GroundSystem } from '../destruction/GroundSystem';
import { ObjectInteractionSystem } from '../interaction/ObjectInteractionSystem';
import { PropSystem } from '../city/PropSystem';
import { TrafficSystem } from '../city/TrafficSystem';
import { PeopleSystem } from '../city/PeopleSystem';
import { CitySystem } from '../city/CitySystem';
import { HALF, MIRROR_Z, PITCH, ROAD, generateCity, roadAt, type CityLayout } from '../city/CityGenerator';
import { LandmarkSystem } from '../world/Landmarks';
import { WorldStream } from '../world/WorldStream';
import { SEA, cityAt, cityRect, plateAt, surface } from '../world/Atlas';
import { CombatSystem } from '../combat/CombatSystem';
import { Response } from '../combat/Response';
import { Glow } from '../powers/Glow';
import { PowerSystem } from '../powers/PowerSystem';
import { Menu } from '../ui/Menu';
import { Settings } from './Settings';
import { Military } from '../combat/Military';
import { ThunderClap } from '../abilities/ThunderClap';
import { EnemyAI } from '../combat/EnemyAI';
import { Rescues } from '../rescue/Rescues';
import { Rival } from '../combat/Rival';
import { RagdollSystem } from '../combat/RagdollSystem';
import { AudioSystem } from '../audio/AudioSystem';
import { Director } from '../render/Director';
import { NightLights } from '../render/NightLights';
import { Guide } from '../ui/Guide';
import { Hud } from '../ui/Hud';
import { Challenges } from '../ui/Challenges';
import type { QuadMesh } from '../render/GeoWriter';
import { Coop } from '../net/Coop';

/** Owns every system and the order they run in. Systems reach each other only through this object and its event bus. */
export class Game {
  readonly bus = new Bus();
  readonly input = new InputState();
  get terrain() { return this.city.terrain; }
  landmarks!: LandmarkSystem; world!: WorldStream;
  render!: RenderSystem; phys = new PhysicsSystem(); perf!: PerformanceManager;
  desktop!: DesktopInput; vr!: VRController; haptics!: HapticsSystem;
  scaling = new CharacterScalingSystem(); player!: PlayerController; transform!: TransformationSystem; suit!: SuitSystem; hammer!: HammerSystem; avatar!: Avatar;
  slowmo!: SlowMotionSystem; jump!: SuperJumpSystem; speed!: SuperSpeedSystem;
  city!: CityLayout; chunks: QuadMesh[] = []; cityView!: CitySystem; props!: PropSystem; traffic!: TrafficSystem; people!: PeopleSystem;
  shards!: ShardMesh; distant!: Distant; destruct!: DestructionSystem; structural!: StructuralDamageSystem; ground!: GroundSystem; react!: WorldReaction;
  interact!: ObjectInteractionSystem; combat!: CombatSystem; ai!: EnemyAI; rival!: Rival; ragdolls!: RagdollSystem;
  fx!: Effects; audio!: AudioSystem; hud!: Hud; rescues!: Rescues; challenges!: Challenges;
  clap!: ThunderClap; military!: Military; response!: Response; glow!: Glow; powers!: PowerSystem; menu!: Menu; readonly settings = new Settings();
  coop!: Coop; lights!: NightLights; director!: Director; guide!: Guide;
  /** Seconds of near-frozen world left after a heavy hit, so big blows read as heavy. */
  hitStop = 0;
  /** Length of this frame before it was capped: a hitch must not make an arm look faster than it was. */
  real = 0;
  time = 0; paused = true; private calibrated = false; private xrTime = 0; private settler = new HeightSettler(); private visit: unknown = null;

  async init(canvas: HTMLCanvasElement, progress: (t: string, k: number) => Promise<void>, quality?: string | null) {
    await progress('Starting physics', 0.05); await this.phys.init();
    this.render = new RenderSystem(canvas); this.perf = new PerformanceManager(this, quality);
    this.desktop = new DesktopInput(canvas); this.vr = new VRController(this.render.renderer); this.haptics = new HapticsSystem(this.vr);
    await progress('Painting surfaces', 0.15); const tex = await loadSurfaces(this.perf.tier ? 8 : 4);
    await progress('Building the city', 0.35); this.city = generateCity(); this.terrain.attach(this); this.chunks = this.city.chunks;
    this.player = new PlayerController(this); this.interact = new ObjectInteractionSystem(this);
    const c = this.blockCenter(5, 6); this.player.init(c.x, c.z - MIRROR_Z + 7.5, 0);
    this.shards = new ShardMesh(tex, this.perf.shardVerts); this.render.scene.add(this.shards.mesh); this.distant = new Distant(this);
    this.fx = new Effects(this, this.perf.tier ? 1 : 0.55); this.render.scene.add(this.fx.group);
    this.glow = new Glow(this.perf.tier ? 420 : 230); this.render.scene.add(this.glow.group); this.powers = new PowerSystem(this); this.menu = new Menu(this);
    this.transform = new TransformationSystem(this); this.suit = new SuitSystem(this); this.slowmo = new SlowMotionSystem(this); this.jump = new SuperJumpSystem(this); this.speed = new SuperSpeedSystem(this);
    this.cityView = new CitySystem(this, tex);
    this.destruct = new DestructionSystem(this); this.structural = new StructuralDamageSystem(this); this.ground = new GroundSystem(this); this.landmarks = new LandmarkSystem(this);
    await progress('Meeting the locals', 0.5); await Promise.all([people.load(this.perf.tier ? 512 : 256), armor.load()]);
    await progress('Filling the streets', 0.55); this.props = new PropSystem(this); this.render.sort = (eye, gaze, half) => { const c = this.render.sun.shadow.camera; this.props.face(eye, gaze, half); this.shards.face(eye, gaze, half, c.matrixWorldInverse.elements, c.right); }; this.ragdolls = new RagdollSystem(this); this.ai = new EnemyAI(this); this.rival = new Rival(this); this.people = new PeopleSystem(this);
    this.combat = new CombatSystem(this); this.traffic = new TrafficSystem(this); this.clap = new ThunderClap(this); this.military = new Military(this); this.response = new Response(this);
    this.coop = new Coop(this); this.react = new WorldReaction(this); this.ground.init(); this.world = new WorldStream(this, tex); this.landmarks.init(); for (const p of this.city.pads) this.phys.staticBox(p.x, (p.y0 + p.y1) / 2, p.z, p.hx, (p.y1 - p.y0) / 2, p.hz, { type: 'ground', ref: 'pad' }); this.destruct.init(); this.props.init(); this.combat.init(); await progress('Raising the mountains', 0.6); this.world.init(); this.world.arrive();
    this.phys.staticBox(c.x, 2.2, c.z - MIRROR_Z - 2.6, 2.9, 2.2, 2.65, { type: 'ground', ref: 'booth' });
    await progress('Sculpting the hero', 0.7); this.avatar = new Avatar(this); this.avatar.addMirror(c.z - MIRROR_Z, c.x - 2.6, c.x + 2.6); this.hammer = new HammerSystem(this);
    await progress('Tuning sound', 0.88); this.audio = new AudioSystem(this); this.hud = new Hud(this); this.rescues = new Rescues(this); this.challenges = new Challenges(this); this.guide = new Guide(this);
    this.lights = new NightLights(this); this.director = new Director(this); const { sky } = this.render; sky.onThunder = () => this.bus.emit('power', { kind: 'thunder', p: this.player.pos.clone().add(V(200, 120, 90)), k: 0.8 }); sky.set(this.settings.v.sky); this.settings.on((k) => { if (k === 'sky') sky.set(this.settings.v.sky); if (k === 'power') this.showOff(); });
    this.powers.become(this.settings.v.power); this.perf.apply(); await progress('Warming up', 0.95); await this.warmUp();
    this.calmStart = true; await progress('Ready', 1);
  }

  /** Runs the costly code paths once behind the loading bar, so the first punch does not stutter. */
  private async warmUp() {
    const p = this.player.pos.clone(), at = V(p.x, 420, p.z), slabs = this.destruct.debris;
    this.destruct.loosePlate(at, V(1, 0, 0), V(0, 1, 0), V(0, 0, 1), 9, 9, 0.3, 0, 0, 'concrete', [1, 1, 1], 14, V(), 1, 1);
    this.fx.dust(at, 1, 1, V(), 'concrete'); this.fx.ring(at, 1, 0.1); this.props.warm(); this.destruct.warm(); this.ground.warm();
    const man = this.combat.spawn('thug', p.x + 3, p.z + 2, 7); // someone falls over where nobody sees it
    for (let i = 0; i < 70; i++) { if (i === 4) this.ragdolls.start(man, V(3, 4, 0)); if (i === 60) { this.ragdolls.stop(man); man.gone = true; } this.update(1 / 72); this.destruct.update(0); }
    await this.warmDraw();
    for (const d of slabs) { this.shards.free(d.range); this.shards.freeSlot(d.slot); this.phys.removeBody(d.body); }
    slabs.length = 0; for (const o of this.destruct.loose.pieces.splice(0)) this.destruct.loose.onLost(o); this.shards.flush(); this.time = 0; this.player.teleport(p.x, p.y, p.z);
    this.render.follow(this.player.pos);
  }

  /** Every material is really drawn once, with its shadow, through the whole film: a graphics chip makes a program ready only when it is first used, and that can take a second. */
  private async warmDraw() {
    const { render } = this, { renderer, scene, camera } = render, back: (() => void)[] = []; scene.traverse((o) => {
      const m = o as InstancedMesh, { frustumCulled, count } = m, visible = m.visible || render.rests(m); o.visible = true; o.frustumCulled = false; if (m.isInstancedMesh && !count) m.count = 1; // an empty pool: its one place holds nothing that could be seen
      back.push(() => { o.visible = visible; o.frustumCulled = frustumCulled; if (m.isInstancedMesh && !count) m.count = count; });
    });
    try { await Promise.race([renderer.compileAsync(scene, camera), new Promise((f) => setTimeout(f, 8000))]); render.view = null; // the chip's driver may work on several at once while the page stays alive
       for (const shadows of [true, false]) { renderer.shadowMap.needsUpdate = shadows; render.draw(this.perf.rich); } } finally { for (const f of back) f(); }
  }

  blockCenter(i: number, j: number) { return V(roadAt(i) + PITCH / 2, 0, roadAt(j) + PITCH / 2); }
  /** Is somebody standing here in a wall, a pier or a pillar, or all but touching one? */
  private walled(p: Vector3) {
    for (const s of this.destruct?.near(p, 0.8) ?? []) if (s.spec.kind !== 'highway' && s.contains(p.clone().setY(p.y + 1), 0.6)) return true; // a building that has only just been set down is not in the physics world yet
    let hit = false; this.phys.overlapSphere({ x: p.x, y: p.y + 1.25, z: p.z }, 0.9, G.STATIC, (o) => { if (o.type !== 'ground') hit = true; }); return hit;
  }
  /** The place itself wherever it is free, otherwise the nearest one that is. */
  private aside(p: Vector3) {
    if (!this.walled(p)) return p; for (let r = 1.5; r < 30; r += 1.5) for (let k = 0; k < 8; k++) { const a = k * 0.7854 + r, x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r, q = V(x, plateAt(x, z) ? p.y : this.ground.heightAt(x, z), z); if (Math.abs(q.y - p.y) < 2 && !this.walled(q)) return q; } return p;
  }
  /** Closest free point on a pavement in a city, the ground itself in the country, and the nearest land out at sea. */
  streetSpot(x: number, z: number): Vector3 { return this.aside(this.pavement(x, z)); }
  private pavement(x: number, z: number): Vector3 {
    let c = plateAt(x, z); if (!c) { const h = this.ground.heightAt(x, z); if (h > -2) return V(x, h, z); const q = this.landNear(x, z); if (!q) return V(9, 0, 9); c = plateAt(q.x, q.z); if (!c) return q; x = q.x; z = q.z; }
    const e = cityRect(c), i = Math.floor((clamp(x, e.x0, e.x1 - 1) + HALF) / PITCH), j = Math.floor((clamp(z, e.z0, e.z1 - 1) + HALF) / PITCH), a = roadAt(i), b = roadAt(j), m = ROAD / 2 + 3.2, lx = clamp(x - a, m, PITCH - m), lz = clamp(z - b, m, PITCH - m);
    const dx = Math.min(lx - m, PITCH - m - lx), dz = Math.min(lz - m, PITCH - m - lz);
    return dx < dz ? V(a + (lx < PITCH / 2 ? m : PITCH - m), 0, b + lz) : V(a + lx, 0, b + (lz < PITCH / 2 ? m : PITCH - m));
  }
  private landNear(x: number, z: number) { for (let r = 20; r < 2600; r *= 1.25) for (let k = 0; k < 16; k++) { const a = (k / 16) * 6.283, X = x + Math.cos(a) * r, Z = z + Math.sin(a) * r, h = surface(X, Z); if (h > SEA + 3.4) return V(X, h, Z); } return null; }
  inCity(p: Vector3) { return !!cityAt(Math.floor((p.x + HALF) / PITCH), Math.floor((p.z + HALF) / PITCH)); }
  /** Turns to the longest clear view, leaning towards the middle of the place, so nobody arrives nose to a wall. */
  private faceOpen(p: Vector3) {
    const { player: q, phys } = this, eye = q.pos.clone().setY(q.pos.y + 2.2), to = p.clone().sub(q.pos).setY(0).normalize(); let best = -1, yaw = q.yaw; const turned = this.vr.active ? Math.atan2(-q.gaze.x, -q.gaze.z) - q.yaw : 0; // where the head already looks counts
    for (let i = 0; i < 24; i++) { const a = (i / 24) * Math.PI * 2, d = V(-Math.sin(a), 0, -Math.cos(a)); let clear = 160; for (const k of [-0.22, 0, 0.22]) { const h = phys.ray(eye, d.clone().applyAxisAngle(V(0, 1, 0), k), 160, G.STATIC | G.PROP); if (h) clear = Math.min(clear, h.t); } const v = clear + d.dot(to) * 25; if (v > best) { best = v; yaw = a; } }
    q.yaw = yaw - turned; this.desktop.yaw = yaw; this.desktop.pitch = 0.05;
  }
  /** Fast travel: arrive standing, with nothing chasing you. */
  travel(p: Vector3) { const q = this.streetSpot(p.x + 21, p.z); this.response.calm(); this.player.teleport(q.x, q.y + 0.3, q.z); this.world.arrive(); const f = this.aside(q); if (f !== q) this.player.teleport(f.x, f.y + 0.3, f.z); this.faceOpen(p); this.bus.emit('power', { kind: 'blink', p: this.player.pos.clone(), k: 1 }); }
  /** The same, but the place is made ready first while you still stand where you are, so that the picture never stops. */
  depart(p: Vector3) { p = p.clone(); const q = this.streetSpot(p.x + 21, p.z); this.bus.emit('power', { kind: 'blink', p: this.player.pos.clone(), k: 0.5 }); this.world.prepare(q, () => this.travel(p)); }
  safeSpot(p: Vector3) { const q = this.streetSpot(p.x, p.z); return q.setY(q.y + 0.1); }
  /** Nearest place to climb out of the water. */
  shore(p: Vector3) { const q = this.streetSpot(p.x, p.z); return q.setY(q.y + 0.2); }
  /** The highway span over a point, whichever city it belongs to. */
  highwayAt(x: number, z: number) { for (const s of this.destruct.near(V(x, 8, z), 0.1)) if (s.spec.kind === 'highway') return s; return null; }

  /** A pressure wave: moves loose things, knocks people down, rattles glass and alerts everyone who hears it. */
  shock(p: Vector3, r: number, power: number, kind: 'land' | 'clap' | 'transform' | 'slam', byPlayer: boolean) {
    this.bus.emit('shock', { p: p.clone(), r, power, kind });
    this.fx.ring(p, r, 0.45);
    if (kind === 'land') { this.props.blast(p, r, power * 0.75, false); this.combat.blast(p, r, power * 1.3); if (power > 3) this.destruct.shatterGlass(p, r * 0.8, 14); if (!byPlayer && this.player.pos.distanceTo(p) < r) this.player.hurt(power * 5, V(0, 1, 0)); }
    if (kind === 'transform') this.combat.blast(p, r * 0.6, power * 1.3);
  }

  private aimAssist() {
    const { player: p, scaling: s, desktop: d } = this, f = V(-Math.sin(d.yaw), 0, -Math.cos(d.yaw)); let best = 1.1 + s.scale * 1.7; d.aim = 0;
    for (const n of this.combat.npcs) { if (n.ko || n.down) continue; const v = n.pos.clone().sub(p.pos).setY(0), l = v.length(); if (l < best && v.dot(f) > l * 0.75) { best = l; d.aim = clamp(Math.atan2(n.pos.y + 1.25 * n.scale - p.eye.y + 0.12 * s.scale, l) - d.pitch, -1.1, 0.4); } }
  }

  /** Advances the whole game by one frame. raw is real time; the world may run slower. */
  update(raw: number, frame?: XRFrame) {
    this.real = raw; raw = Math.min(raw, 0.05); this.time += raw;
    const inXR = this.vr.active;
    if (inXR) {
      const now = this.render.renderer.xr.getSession(); if (now !== this.visit) { this.visit = now; this.calibrated = false; this.xrTime = 0; this.settler.reset(); } // taken off and put on again, maybe by someone else, maybe sitting down
      this.vr.poll(this.input, frame, raw);
      this.xrTime += raw; // the first frames can still carry the desktop camera's height
      if (!this.calibrated && this.xrTime > 0.1 && this.settler.update(this.render.camera.position.y, raw)) { this.calibrated = true; this.scaling.calibrate(this.render.camera.position.y); }
    } else { this.calibrated = false; this.xrTime = 0; this.settler.reset(); this.scaling.calib = 1; this.scaling.lift = 0; this.aimAssist(); this.desktop.relaxed = this.player.thirdPerson; this.desktop.pace = this.player.grounded ? Math.hypot(this.player.vel.x, this.player.vel.z) / this.scaling.scale : 0; this.desktop.poll(this.input, raw, 1.585); }
    this.vr.snapTurn = this.settings.v.turn === 'snap'; this.slowmo.update(raw);
    this.hitStop = Math.max(0, this.hitStop - raw); const dt = raw * this.slowmo.world * (this.hitStop > 0 ? 0.12 : 1), pdt = raw * this.slowmo.player;
    const { coop } = this; coop.tee = true; this.transform.update(raw); this.suit.update(raw); this.jump.update(raw); this.speed.update(pdt);
    this.player.update(pdt, raw); this.combat.pre(raw); this.interact.update(dt, raw); this.powers.update(dt, raw);
    this.world.update(raw); this.traffic.update(dt); this.people.update(dt); this.combat.update(dt); this.rival.update(dt); coop.shout = true; this.military.update(dt); this.response.update(dt); coop.shout = false; this.clap.update(dt); coop.before(raw);
    const n = dt > 1 / 45 ? 2 : 1; this.player.pace(dt, pdt, raw);
    for (let i = 0; i < n; i++) { if (n > 1) this.phys.glide(i, n); this.ragdolls.step(dt / n); this.phys.step(dt / n); for (const r of this.ragdolls.list) r.settle(); for (const c of this.phys.contacts) for (const s of [this.structural, this.landmarks, this.props, this.combat, this.destruct]) if (this.phys.live(c)) { coop.tee = s === this.props || s === this.combat; s.contact(c); } }
    coop.tee = true; this.props.update(dt); coop.tee = false; this.destruct.update(dt); coop.tee = true; this.ground.update(dt); coop.tee = false; this.structural.update(dt); this.landmarks.update(dt); this.react.update(dt); this.cityView.update(dt);
    this.challenges.update(dt, raw); this.avatar.update(raw); coop.tee = true; this.hammer.update(dt, raw); coop.tee = false; coop.after(raw); this.fx.update(dt, raw); this.glow.update(dt, raw, this.player.eye); this.menu.update(raw); if (!this.attract) this.guide.update(raw); this.hud.update(raw); this.audio.update(raw);
    this.distant.update(raw); this.shards.flush(); this.render.follow(this.player.pos); this.render.sky.update(raw, this.player.eye); this.lights.update(raw); this.render.air.update(raw, this.player.eye, this.perf.volume); this.director.update(raw); this.input.clearEdges();
  }
  /** True until the first time someone presses play. */
  private attract = true; private calmStart = false; private still = new PerspectiveCamera(36, 1, 0.1, 7000); private kick = 0;
  /** The start page looks at the chosen hero standing in the running city. A paused game only keeps him breathing. */
  preview(raw: number) {
    if (!this.avatar || !this.calmStart) return; if (!this.attract) { this.coop.idle(raw); this.time += raw; this.avatar.update(raw); this.freeze(); return; }
    const { player: p, powers: w, transform: t, scaling: s, still: c, glow } = this; if (w.green && t.stage !== 2) { t.stage = 2; s.power = 2; s.scale = 1.718; t.shirtTear = 0.62; t.pantsTear = 0.5; } if (w.type === 'steel' && !this.suit.on) this.suit.wear(true);
    p.thirdPerson = true; this.desktop.yaw = Math.sin(this.time * 0.35) * 0.16; this.desktop.pitch = COVER[w.type].nod; this.update(raw); this.kick = Math.max(0, this.kick - raw * 2.2);
    const S = s.scale, W = innerWidth, H = innerHeight, tall = W < H, sway = Math.sin(this.time * 0.35), q = COVER[w.type], u = this.ink(); const up1 = Math.min(1, this.kick * 1.5); this.avatar.cover = { ...q, hands: [q.hands[0].clone().lerp(V(-0.24, 1.8, -0.3), up1), q.hands[1].clone().lerp(V(0.24, 1.8, -0.3), up1)] };
    const R = q.far * S * (tall ? 1.5 : 1) * (1 - this.kick * 0.14), a = q.side + sway * 0.05; c.aspect = W / H; c.fov = q.fov; c.setViewOffset(W, H, tall ? 0 : -W * 0.2, H * (tall ? 0.06 : 0.02), W, H);
    c.position.set(p.pos.x + Math.sin(a) * R, p.pos.y + q.eye * S, p.pos.z - Math.cos(a) * R); c.lookAt(p.pos.x, p.pos.y + q.look * S, p.pos.z); c.updateMatrixWorld(); c.layers.enable(this.avatar.HEAD_LAYER);
    [-1, 1].forEach((k, i) => { const e = this.avatar.headAt(k * 0.031, 0.034, -0.1).project(c); u.eyes.value[i].set(e.x * 0.5 + 0.5, e.y * 0.5 + 0.5, 0.009 * (1.25 / q.far) * (tall ? 0.8 : 1)); });
    u.hero.value.copy(p.pos); u.reach.value = S; u.kick.value = this.kick;
    const h = this.avatar.fistsAt(), up = V(0, 1.2, 0); if (w.type === 'bone') for (const q of h) { const r = 0.24 + Math.sin(this.time * 2) * 0.05; for (let i = 0; i < 7; i++) { const a = this.time * 2 + i * 0.898, c = (x: number) => q.clone().add(V(Math.cos(x) * r, Math.sin(x) * r, 0.05)); glow.bolt(c(a), c(a + 0.7), 0.012, 0xffe2a0, raw * 1.95, 0); } } if (w.type === 'red') for (const q of h) for (let i = 0; i < 2; i++) glow.flame(q.clone().add(V((Math.random() - 0.5) * 0.22, 0.05, (Math.random() - 0.5) * 0.22)), 0.34, up); if (w.type === 'blue' && Math.random() < raw * 9) { const q = h[Math.random() < 0.5 ? 0 : 1]; glow.bolt(q, q.clone().add(V(Math.random() - 0.5, Math.random() * 1.1 - 0.4, Math.random() - 0.5)), 0.012, 0x7ec8ff, 0.16, 0.3); } if (w.type === 'amber') for (const [i, q] of h.entries()) { const far = q.clone().add(V(i ? 5 : -5, 9, 4)); glow.bolt(q, far, 0.012, 0xffc02a, 0.05, 0); if (Math.random() < raw * 14) glow.mote(q.clone().lerp(far, Math.random() * 0.2), V(0, -0.3, 0), 0.03, 0.01, 0.6, 0xfff3c4, 0xffc02a); } if (w.type === 'pink' && Math.random() < raw * 22) { const q = h[Math.random() < 0.5 ? 0 : 1], y = (Math.random() - 0.5) * 0.3; glow.bolt(q.clone().add(V(0, y, 0)), q.clone().add(V(Math.random() < 0.5 ? 2.5 : -2.5, y * 2, 2.5)), 0.014, 0xff3f9f, 0.22, 0.02); } if (w.type === 'ice' && Math.random() < raw * 34) { const q = h[Math.random() < 0.5 ? 0 : 1]; glow.mote(q.clone().add(V((Math.random() - 0.5) * 0.3, (Math.random() - 0.5) * 0.3, (Math.random() - 0.5) * 0.3)), V((Math.random() - 0.5) * 0.4, -0.5, 0.3), 0.045, 0.01, 0.9, 0xf2fdff, 0x6fd6ff, 0, 0.3); } if (w.type === 'steel') for (const e of u.eyes.value) e.set(-9, -9, 0.001); if (w.type === 'purple') for (const q of h) if (Math.random() < raw * 30) glow.mote(q.clone().add(V(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(0.3)), V(0, 0.4, 0), 0.05, 0.01, 0.7, 0xf3e2ff, 0x8a3cf0, 0.2, 1);
  }
  /** The cover printer, loaded with the hero's colours. */
  private ink() { const u = (this.render.comic ??= new Comic()).u, th = THEME[this.powers.type]; u.time.value = this.time; for (const k of ['body', 'deep', 'hot'] as const) u[k].value.set(th[k]).convertLinearToSRGB(); return u; }
  /** A paused fight becomes a comic panel seen through his own eyes. */
  private freeze() { const u = this.ink(), { player: p, scaling: s } = this; u.kick.value = -0.6; u.reach.value = s.scale; u.hero.value.copy(p.eye).addScaledVector(p.gaze, 8).setY(p.eye.y - s.scale * 0.75); for (const e of u.eyes.value) e.set(-9, -9, 0.001); }
  /** A new pick lands with a jolt of its own power. */
  private showOff() { if (!this.attract || !this.calmStart) return; const { player: p, powers: w } = this, m = p.pos.clone().setY(p.pos.y + 1.2); this.kick = 1; this.glow.burst(m, 26, 7, 0.22, 0.5, w.def.hot, w.def.glow, 1); this.fx.ring(p.pos, 4, 0.35); if (w.type === 'blue') this.glow.bolt(m.clone().add(V(1, 40, 6)), p.pos.clone(), 0.14, 0x9ad8ff, 0.3, 0.3); }
  /** Leaves the start page: the hero turns to face the plaza and the skyline. */
  begin() { if (!this.attract) return; this.attract = false; if (this.avatar) this.avatar.cover = null; this.powers.become(this.settings.v.power); const p = this.player; p.thirdPerson = false; p.yaw = this.desktop.yaw = Math.PI; this.desktop.pitch = 0.04; p.teleport(p.pos.x, p.pos.y, p.pos.z); this.menu.warm(); }
  draw() { this.render.renderer.info.reset(); this.render.view = this.paused && this.calmStart && !this.vr.active ? (this.attract ? this.still : this.render.camera) : null; this.render.draw(this.perf.rich); }
}
