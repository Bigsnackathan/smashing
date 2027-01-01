import { Mesh, Quaternion, Sphere, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { Bus, V, damp } from '../core/util';
import type { PowerType } from '../core/Settings';
import { Avatar } from '../player/Avatar';
import { CharacterScalingSystem } from '../player/CharacterScalingSystem';
import type { Hand, PlayerController } from '../player/PlayerController';
import { HERO } from '../render/Comic';
import { SELF } from '../render/Pipeline';
import { POWERS } from '../powers/Powers';

const TYPES = Object.keys(POWERS) as PowerType[], FLOATS = 76;
/** Lays values over an object without touching it: everything else is still read from the original. */
const over = <T extends object>(base: T, mine: Record<string, unknown>): T => { const o = Object.create(base); for (const k in mine) Object.defineProperty(o, k, { value: mine[k], writable: true, configurable: true, enumerable: true }); return o; };
type Loose = Record<string, any>;

/** What one hero tells the other about himself, many times a second. */
export function portray(g: Game): ArrayBuffer {
  const { player: p, scaling: s, transform: t, powers: w, settings, input, desktop, jump, suit, avatar, hammer } = g, a = new Float32Array(FLOATS + 1); let n = 1; const put = (...v: number[]) => { for (const x of v) a[n++] = x; }, vec = (v: Vector3) => put(v.x, v.y, v.z), rel = (v: Vector3) => put(v.x - p.pos.x, v.y - p.pos.y, v.z - p.pos.z), turn = (q: Quaternion) => put(q.x, q.y, q.z, q.w);
  new DataView(a.buffer).setUint8(0, 1); const v = settings.v;
  put(TYPES.indexOf(w.type), v.tone, v.hair, v.shirt, v.pants, (p.grounded ? 1 : 0) | (w.flying ? 2 : 0) | (p.thirdPerson && !g.vr.active ? 4 : 0) | (p.climbing ? 8 : 0) | (p.downed > 0 ? 16 : 0) | (t.busy ? 32 : 0) | (g.vr.active ? 64 : 0) | (hammer.state === 'held' ? 128 : 0) | (desktop.loose[0] ? 256 : 0) | (desktop.loose[1] ? 512 : 0) | (hammer.state !== 'rest' ? 1024 : 0) | (suit.on ? 2048 : 0));
  vec(p.pos); put(p.vel.x, p.grounded ? 0 : p.vel.y, p.vel.z); put(p.yaw); rel(p.eye); vec(p.gaze); turn(p.headQuat);
  for (let i = 0; i < 2; i++) { const h = p.hands[i], q = input.hands[i]; rel(h.world); turn(h.quat); vec(h.relVel); put(h.radius, h.tracked ? 1 : 0, q.grip, q.trigger, q.cast ? 1 : 0); }
  put(s.scale, s.power, t.shirtTear, t.pantsTear, t.strain, t.pose, t.rage, w.charge, avatar.woven, p.airTime, suit.pose, jump.charge, t.stage, p.health); vec(hammer.pos); turn(hammer.quat);
  if (n > FLOATS) throw new Error('hero ' + n); return a.buffer;
}

/** The other player: a stand-in the rest of the game can aim at, and the body everyone sees. */
export class Friend {
  readonly player: PlayerController; readonly scaling = new CharacterScalingSystem(); private world: Game; private avatar: Avatar; private p: Loose; private t: Loose; private w: Loose; private set: Loose; private inp: Loose; private desk: Loose; private jump: Loose; private suit: Loose; private vr: Loose; private stick: Mesh | null = null;
  private to = { pos: V(), vel: V(), eye: V(), gaze: V(0, 0, -1), head: new Quaternion(), hand: [V(), V()], turn: [new Quaternion(), new Quaternion()], hammer: V(), swing: new Quaternion(), age: 0 }; private eye = V(0, 1.6, 0); private hand = [V(), V()]; private heard = false; type: PowerType = 'green'; stage = 0; health = 100; private flags = 0; private drawn: PowerType | '' = ''; private ball = new Sphere(); private shade: boolean | null = null;
  constructor(private g: Game, hit: (amount: number, dir: Vector3) => void, push: (v: Vector3) => void) {
    const hands: Hand[] = [0, 1].map(() => ({ world: V(), prev: V(), quat: new Quaternion(), vel: V(), relVel: V(), radius: 0.08, body: null as never, tracked: true, aim: V(0, 0, -1), swing: V() }));
    this.p = over(g.player, { pos: V(), vel: V(), yaw: 0, eye: V(), gaze: V(0, 0, -1), headQuat: new Quaternion(), hands, grounded: true, airTime: 0, thirdPerson: false, climbing: false, downed: 0, shake: 0, turnRate: 0, warps: 0, health: 100, hurt: hit, knock: push, teleport() {}, shoved: null }); this.player = this.p as unknown as PlayerController;
    this.t = over(g.transform, { stage: 0, busy: false, rage: 0, strain: 0, shirtTear: 0, pantsTear: 0, pose: 0, addRage() {} }); this.w = over(g.powers, { type: 'green', def: POWERS.green, green: true, flying: false, boost: false, charge: 0 }); this.set = { v: { ...g.settings.v } };
    this.inp = { hands: [0, 1].map(() => ({ grip: 0, trigger: 0, cast: false, tracked: true })) }; this.desk = { loose: [false, false], relaxed: false }; this.jump = { charge: 0 }; this.suit = over(g.suit, { pose: 0 }); this.vr = { active: false };
    const scene = g.render.scene, camera = over(g.render.camera, { layers: { enable() {}, disable() {} } });
    this.world = over(g, { player: this.p, scaling: this.scaling, transform: this.t, powers: this.w, settings: over(g.settings, this.set), input: this.inp, desktop: this.desk, jump: this.jump, suit: this.suit, vr: this.vr, bus: new Bus(), render: over(g.render, { scene, camera }), interact: { held: () => null }, hammer: { inHand: () => false, load: () => null, stuck: () => false, state: 'rest' } });
    this.avatar = new Avatar(this.world); for (const m of this.avatar.meshes) { m.layers.set(0); m.layers.enable(HERO); m.layers.disable(SELF); m.visible = false; m.frustumCulled = true; (m as unknown as { boundingSphere: Sphere }).boundingSphere = this.ball; } this.avatar.group.visible = false;
  }
  get pos(): Vector3 { return this.p.pos; }
  get ready() { return this.heard; }
  get color() { return POWERS[this.type].glow; }

  hear(d: DataView) {
    const a = new Float32Array(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength)), { to, p, t, scaling: s } = this; let n = 1; const get = () => a[n++], vec = (v: Vector3) => v.set(get(), get(), get()), turn = (q: Quaternion) => q.set(get(), get(), get(), get());
    this.type = TYPES[get()] ?? 'green'; const v = this.set.v; v.tone = get(); v.hair = get(); v.shirt = get(); v.pants = get(); v.power = this.type; const f = (this.flags = get()), on = (b: number) => (f & b) !== 0;
    vec(to.pos); vec(to.vel); p.yaw = get(); vec(to.eye); vec(to.gaze); turn(to.head); to.age = 0;
    for (let i = 0; i < 2; i++) { const h = p.hands[i] as Hand, q = this.inp.hands[i]; vec(to.hand[i]); turn(to.turn[i]); vec(h.relVel); h.radius = get(); h.tracked = get() > 0; q.grip = get(); q.trigger = get(); q.cast = get() > 0; this.desk.loose[i] = on(i ? 512 : 256); }
    s.form = this.type; s.scale = get(); s.power = get(); t.shirtTear = get(); t.pantsTear = get(); t.strain = get(); t.pose = get(); t.rage = get(); this.w.charge = get(); this.avatar.woven = get(); p.airTime = get(); this.suit.pose = get(); this.jump.charge = get(); this.stage = t.stage = get(); this.health = p.health = get(); vec(to.hammer); turn(to.swing);
    p.grounded = on(1); this.w.flying = on(2); p.thirdPerson = on(4); p.climbing = on(8); p.downed = on(16) ? 1 : 0; t.busy = on(32); this.vr.active = on(64); this.w.type = this.type; this.w.def = POWERS[this.type]; this.w.green = this.type === 'green';
    if (!this.heard || to.pos.distanceTo(p.pos) > 30) { this.heard = true; p.pos.copy(to.pos); this.eye.copy(to.eye); for (const i of [0, 1]) { this.hand[i].copy(to.hand[i]); p.hands[i].quat.copy(to.turn[i]); } p.headQuat.copy(to.head); p.gaze.copy(to.gaze); }
  }
  update(raw: number) {
    if (!this.heard) return; const { to, p, g, avatar } = this, k = damp(16, raw); to.age += raw; const ahead = Math.min(to.age, 0.25);
    p.vel.lerp(to.vel, k); p.pos.addScaledVector(p.vel, raw).lerp(V().copy(to.pos).addScaledVector(to.vel, ahead), k); this.eye.lerp(to.eye, k); p.eye.copy(p.pos).add(this.eye); p.gaze.lerp(to.gaze, k).normalize(); p.headQuat.slerp(to.head, k);
    for (let i = 0; i < 2; i++) { const h = p.hands[i] as Hand; h.prev.copy(h.world); this.hand[i].lerp(to.hand[i], damp(24, raw)); h.world.copy(p.pos).add(this.hand[i]); h.quat.slerp(to.turn[i], damp(24, raw)); h.aim.set(0, 0, -1).applyQuaternion(h.quat); }
    const near = p.pos.distanceTo(g.player.pos) < 420; for (const m of avatar.meshes) m.visible = near; avatar.group.visible = near; this.ball.center.copy(p.pos).setY(p.pos.y + this.scaling.height * 0.55); this.ball.radius = this.scaling.height * 0.9; const shade = g.perf.tier > 0 || p.pos.distanceTo(g.player.pos) < 16; if (shade !== this.shade) { this.shade = shade; for (const m of avatar.meshes) m.castShadow = shade && (g.perf.tier > 0 || /^(body|pants|armor)$/.test(m.name)) && m.name !== 'face'; } if (near) { avatar.armed(this.type === 'steel' && (this.flags & 2048) !== 0); avatar.update(raw); this.hammerAt(k); } else if (this.stick) this.stick.visible = false; this.drawn = this.type;
  }
  /** The storm hammer, while it is not simply standing where it always stands. */
  private hammerAt(k: number) { const out = (this.flags & 1024) !== 0; if (!out) { if (this.stick) this.stick.visible = false; return; } if (!this.stick) { this.stick = this.g.hammer.mesh.clone(); this.g.render.scene.add(this.stick); this.stick.position.copy(this.to.hammer); } this.stick.visible = true; this.stick.position.lerp(this.to.hammer, damp(24, 1 / 72) || k); this.stick.quaternion.slerp(this.to.swing, 0.35); }
  /** The fists people see, in the world. */
  fists() { return this.avatar.fistsAt(); }
  get look() { return this.drawn; }
  hide() { this.heard = false; for (const m of this.avatar.meshes) m.visible = false; this.avatar.group.visible = false; if (this.stick) this.stick.visible = false; }
}
