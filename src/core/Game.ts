import { Object3D, Vector3 } from 'three';
import { Bus, V, clamp } from './util';
import { RenderSystem } from '../render/Renderer';
import { loadPhotos, makeCityTexture } from '../render/TextureLab';
import { ShardMesh } from '../render/ShardMesh';
import { Effects } from '../render/Effects';
import { PhysicsSystem } from '../physics/PhysicsSystem';
import { InputState } from '../player/Input';
import { DesktopInput } from '../player/DesktopInput';
import { VRController } from '../player/VRController';
import { PlayerController } from '../player/PlayerController';
import { CharacterScalingSystem } from '../player/CharacterScalingSystem';
import { TransformationSystem } from '../player/TransformationSystem';
import { people } from '../player/People';
import { Avatar } from '../player/Avatar';
import { HapticsSystem } from '../haptics/HapticsSystem';
import { PerformanceManager } from '../perf/PerformanceManager';
import { SlowMotionSystem } from '../abilities/SlowMotionSystem';
import { SuperJumpSystem } from '../abilities/SuperJumpSystem';
import { SuperSpeedSystem } from '../abilities/SuperSpeedSystem';
import { DestructionSystem } from '../destruction/DestructionSystem';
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
import { RagdollSystem } from '../combat/RagdollSystem';
import { AudioSystem } from '../audio/AudioSystem';
import { Hud } from '../ui/Hud';
import { Challenges } from '../ui/Challenges';
import type { QuadMesh } from '../render/GeoWriter';

/** Owns every system and the order they run in. Systems reach each other only through this object and its event bus. */
export class Game {
  readonly bus = new Bus();
  readonly input = new InputState();
  get terrain() { return this.city.terrain; }
  landmarks!: LandmarkSystem; world!: WorldStream;
  render!: RenderSystem; phys = new PhysicsSystem(); perf!: PerformanceManager;
  desktop!: DesktopInput; vr!: VRController; haptics!: HapticsSystem;
  scaling = new CharacterScalingSystem(); player!: PlayerController; transform!: TransformationSystem; avatar!: Avatar;
  slowmo!: SlowMotionSystem; jump!: SuperJumpSystem; speed!: SuperSpeedSystem;
  city!: CityLayout; chunks: QuadMesh[] = []; cityView!: CitySystem; props!: PropSystem; traffic!: TrafficSystem; people!: PeopleSystem;
  shards!: ShardMesh; destruct!: DestructionSystem; structural!: StructuralDamageSystem; ground!: GroundSystem;
  interact!: ObjectInteractionSystem; combat!: CombatSystem; ai!: EnemyAI; ragdolls!: RagdollSystem;
  fx!: Effects; audio!: AudioSystem; hud!: Hud; challenges!: Challenges;
  clap!: ThunderClap; military!: Military; response!: Response; glow!: Glow; powers!: PowerSystem; menu!: Menu; readonly settings = new Settings();
  /** Seconds of near-frozen world left after a heavy hit, so big blows read as heavy. */
  hitStop = 0;
  time = 0; paused = true; private calibrated = false; private xrTime = 0;

  async init(canvas: HTMLCanvasElement, progress: (t: string, k: number) => Promise<void>, quality?: string | null) {
    await progress('Starting physics', 0.05); await this.phys.init();
    this.render = new RenderSystem(canvas); this.perf = new PerformanceManager(this, quality);
    this.desktop = new DesktopInput(canvas); this.vr = new VRController(this.render.renderer); this.haptics = new HapticsSystem(this.vr);
    await progress('Painting surfaces', 0.15); await loadPhotos(); const tex = makeCityTexture(this.perf.tier ? 512 : 256); tex.anisotropy = this.perf.tier ? 8 : 2;
    await progress('Building the city', 0.35); this.city = generateCity(); this.terrain.attach(this); this.chunks = this.city.chunks;
    this.player = new PlayerController(this); this.interact = new ObjectInteractionSystem(this);
    const c = this.blockCenter(5, 6); this.player.init(c.x, c.z - MIRROR_Z + 2.3, 0);
    this.shards = new ShardMesh(tex, this.perf.shardVerts); this.render.scene.add(this.shards.mesh);
    this.fx = new Effects(this, this.perf.tier ? 1 : 0.55); this.render.scene.add(this.fx.group);
    this.glow = new Glow(this.perf.tier ? 420 : 230); this.render.scene.add(this.glow.group); this.powers = new PowerSystem(this); this.menu = new Menu(this);
    this.transform = new TransformationSystem(this); this.slowmo = new SlowMotionSystem(this); this.jump = new SuperJumpSystem(this); this.speed = new SuperSpeedSystem(this);
    this.cityView = new CitySystem(this, tex);
    this.destruct = new DestructionSystem(this); this.structural = new StructuralDamageSystem(this); this.ground = new GroundSystem(this); this.landmarks = new LandmarkSystem(this);
    await progress('Meeting the locals', 0.5); await people.load(this.perf.tier ? 512 : 256);
    await progress('Filling the streets', 0.55); this.props = new PropSystem(this); this.ragdolls = new RagdollSystem(this); this.ai = new EnemyAI(this); this.people = new PeopleSystem(this);
    this.combat = new CombatSystem(this); this.traffic = new TrafficSystem(this); this.clap = new ThunderClap(this); this.military = new Military(this); this.response = new Response(this);
    this.ground.init(); this.world = new WorldStream(this, tex); this.landmarks.init(); for (const p of this.city.pads) this.phys.staticBox(p.x, (p.y0 + p.y1) / 2, p.z, p.hx, (p.y1 - p.y0) / 2, p.hz, { type: 'ground', ref: 'pad' }); this.destruct.init(); this.props.init(); this.combat.init(); await progress('Raising the mountains', 0.6); this.world.init(); this.world.arrive();
    this.phys.staticBox(c.x, 2.2, c.z - MIRROR_Z - 2.6, 2.9, 2.2, 2.65, { type: 'ground', ref: 'booth' });
    await progress('Sculpting the hero', 0.7); this.avatar = new Avatar(this); this.avatar.addMirror(c.z - MIRROR_Z, c.x - 2.6, c.x + 2.6);
    await progress('Tuning sound', 0.88); this.audio = new AudioSystem(this); this.hud = new Hud(this); this.challenges = new Challenges(this);
    this.powers.become(this.settings.v.power); this.perf.apply(); await progress('Warming up', 0.95); this.warmUp();
    this.calmStart = true; await progress('Ready', 1);
  }

  /** Runs the costly code paths once behind the loading bar, so the first punch does not stutter. */
  private warmUp() {
    const p = this.player.pos.clone(), at = V(p.x, 420, p.z), slabs = this.destruct.debris;
    this.destruct.loosePlate(at, V(1, 0, 0), V(0, 1, 0), V(0, 0, 1), 9, 9, 0.3, 0, 0, 'concrete', [1, 1, 1], 14, V(), 1, 1);
    this.fx.dust(at, 1, 1, V(), 'concrete'); this.fx.ring(at, 1, 0.1);
    for (let i = 0; i < 70; i++) { this.update(1 / 72); this.destruct.update(0); }
    for (const d of slabs) { this.shards.free(d.range); this.shards.freeSlot(d.slot); this.phys.removeBody(d.body); }
    slabs.length = 0; for (const o of this.destruct.loose.pieces.splice(0)) this.destruct.loose.onLost(o); this.shards.flush(); this.time = 0; this.player.teleport(p.x, p.y, p.z);
    const { renderer, scene, camera } = this.render, hidden: Object3D[] = []; scene.traverse((o) => { if (!o.visible) { hidden.push(o); o.visible = true; } });
    renderer.compile(scene, camera); for (const o of hidden) o.visible = false;
    this.render.follow(this.player.pos);
  }

  blockCenter(i: number, j: number) { return V(roadAt(i) + PITCH / 2, 0, roadAt(j) + PITCH / 2); }
  /** Closest point on a pavement in a city, the ground itself in the country, and the nearest land out at sea. */
  streetSpot(x: number, z: number): Vector3 {
    let c = plateAt(x, z); if (!c) { const h = this.ground.heightAt(x, z); if (h > -2) return V(x, h, z); const q = this.landNear(x, z); if (!q) return V(9, 0, 9); c = plateAt(q.x, q.z); if (!c) return q; x = q.x; z = q.z; }
    const e = cityRect(c), i = Math.floor((clamp(x, e.x0, e.x1 - 1) + HALF) / PITCH), j = Math.floor((clamp(z, e.z0, e.z1 - 1) + HALF) / PITCH), a = roadAt(i), b = roadAt(j), m = ROAD / 2 + 2, lx = clamp(x - a, m, PITCH - m), lz = clamp(z - b, m, PITCH - m);
    const dx = Math.min(lx - m, PITCH - m - lx), dz = Math.min(lz - m, PITCH - m - lz);
    return dx < dz ? V(a + (lx < PITCH / 2 ? m : PITCH - m), 0, b + lz) : V(a + lx, 0, b + (lz < PITCH / 2 ? m : PITCH - m));
  }
  private landNear(x: number, z: number) { for (let r = 20; r < 2600; r *= 1.25) for (let k = 0; k < 16; k++) { const a = (k / 16) * 6.283, X = x + Math.cos(a) * r, Z = z + Math.sin(a) * r, h = surface(X, Z); if (h > SEA + 3.4) return V(X, h, Z); } return null; }
  inCity(p: Vector3) { return !!cityAt(Math.floor((p.x + HALF) / PITCH), Math.floor((p.z + HALF) / PITCH)); }
  /** Fast travel: arrive standing, with nothing chasing you. */
  travel(p: Vector3) { const q = this.streetSpot(p.x, p.z); this.response.calm(); this.player.teleport(q.x, q.y + 0.3, q.z); this.world.arrive(); this.bus.emit('power', { kind: 'blink', p: this.player.pos.clone(), k: 1 }); }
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
    raw = Math.min(raw, 0.05); this.time += raw;
    const inXR = this.vr.active;
    if (inXR) {
      this.vr.poll(this.input, frame);
      this.xrTime += raw; // the first frames can still carry the desktop camera's height
      if (!this.calibrated && this.xrTime > 0.35 && this.render.camera.position.y > 0.4) { this.calibrated = true; this.scaling.calibrate(this.render.camera.position.y); }
    } else { this.calibrated = false; this.xrTime = 0; this.scaling.calib = 1; this.scaling.lift = 0; this.aimAssist(); this.desktop.relaxed = this.player.thirdPerson; this.desktop.pace = this.player.grounded ? Math.hypot(this.player.vel.x, this.player.vel.z) / this.scaling.scale : 0; this.desktop.poll(this.input, raw, 1.585); }
    this.vr.snapTurn = this.settings.v.turn === 'snap'; this.slowmo.update(raw);
    this.hitStop = Math.max(0, this.hitStop - raw); const dt = raw * this.slowmo.world * (this.hitStop > 0 ? 0.12 : 1), pdt = raw * this.slowmo.player;
    this.transform.update(raw); this.jump.update(raw); this.speed.update(pdt);
    this.player.update(pdt, raw); this.combat.pre(raw); this.interact.update(dt, raw); this.powers.update(dt, raw);
    this.world.update(raw); this.traffic.update(dt); this.people.update(dt); this.combat.update(dt); this.military.update(dt); this.response.update(dt); this.clap.update(dt);
    const n = dt > 1 / 45 ? 2 : 1;
    for (let i = 0; i < n; i++) { this.ragdolls.step(dt / n); this.phys.step(dt / n); for (const c of this.phys.contacts) for (const s of [this.structural, this.landmarks, this.props, this.combat]) if (this.phys.live(c)) s.contact(c); }
    this.props.update(dt, raw); this.destruct.update(dt); this.ground.update(); this.structural.update(dt); this.landmarks.update(dt); this.cityView.update(dt);
    this.challenges.update(dt, raw); this.avatar.update(raw); this.fx.update(dt, raw); this.glow.update(dt, raw, this.player.eye); this.menu.update(raw); this.hud.update(raw); this.audio.update(raw);
    this.shards.flush(); this.render.follow(this.player.pos); this.input.clearEdges();
  }
  /** While the start page is up, the hero in the mirror follows the choices made there. */
  preview(raw: number) { if (!this.avatar || !this.calmStart) return; this.time += raw; this.avatar.update(raw); }
  private calmStart = false;
  draw() { this.render.renderer.info.reset(); this.render.draw(this.perf.tier > 0 && this.perf.quality > 0.55 && !this.vr.active); }
}
