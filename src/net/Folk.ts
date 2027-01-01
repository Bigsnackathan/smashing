import { Color, Quaternion, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V, damp, wrapAngle } from '../core/util';
import { Npc, joinUp, poseNpc, type NpcKind, type NpcState } from '../combat/Npc';

const STATES: NpcState[] = ['idle', 'walk', 'alert', 'chase', 'attack', 'throw', 'aim', 'charge', 'retreat', 'flee', 'stagger', 'ragdoll', 'getup', 'ko', 'leap', 'dodge'], HEAD = 36, RANGE = 110;
const r2 = (v: number) => Math.round(v * 100) / 100;
interface Track { n: Npc; pos: Vector3; yaw: number; vel: Vector3; age: number; p: Vector3[] | null; q: Quaternion[] | null }

/** Passers-by, gangs, soldiers, the rival. Each thinks on one side only; on the other it is a puppet, until somebody there lays hands on it. */
export class Folk {
  private uids = new Map<number, Npc>(); private tracks = new Map<number, Track>(); private told = new Set<number>(); private asked = new Map<number, number>(); private t = 0; private turn = 0;
  constructor(private g: Game, private say: (m: object) => void, private pour: (b: ArrayBuffer) => boolean) {}
  private get co() { return this.g.coop; }
  private uid(n: Npc) { if (!n.uid) { n.uid = (this.co.link.host ? 1 : 2) * 1000000 + n.id; this.uids.set(n.uid, n); } return n.uid; }
  private tell(n: Npc) { const k = n.look, c = (x: Color) => [r2(x.r), r2(x.g), r2(x.b)]; this.told.add(this.uid(n)); this.say({ t: 'n+', id: n.uid, k: n.kind, s: r2(n.scale), sq: n.squad, sp: n.spared || undefined, p: n.pos.toArray().map(r2), l: [k.build.map(r2), k.outfit, k.skinLayer, c(k.hair), c(k.gear), c(k.shirt), c(k.pants)] }); }

  /** Somebody here has laid hands on a puppet. From now on this side thinks for it. False when it cannot be had. */
  claim(n: Npc): boolean { if (!n.puppet) return true; if (n.kind === 'rival' || n.spared || n.taken) return false; n.puppet = false; this.tracks.delete(n.uid); n.aware = 1; n.home.copy(n.pos); n.target.copy(this.g.player.pos); n.fear = 5; this.told.add(n.uid); this.say({ t: 'take', id: n.uid }); return true; }
  /** A blow for somebody who cannot be had. */
  forward(n: Npc, dir: Vector3, dv: number, at: Vector3) { this.say({ t: 'struck', id: n.uid, d: dir.toArray().map(r2), v: r2(dv), at: at.toArray().map(r2) }); this.g.bus.emit('enemyHit', { p: at.clone(), energy: dv, ko: false, kind: n.kind }); }

  hear(m: any) {
    const n = this.uids.get(m.id), { combat, interact, ragdolls } = this.g;
    if (m.t === 'n+') { if (n) return; const o = this.co.quietly(() => combat.spawn(m.k as NpcKind, m.p[0], m.p[2], m.sq)), l = m.l; o.pos.set(m.p[0], m.p[1], m.p[2]); o.scale = m.s; o.spared = !!m.sp; o.look = { build: l[0], outfit: l[1], skinLayer: l[2], hair: new Color(...(l[3] as [number, number, number])), gear: new Color(...(l[4] as [number, number, number])), shirt: new Color(...(l[5] as [number, number, number])), pants: new Color(...(l[6] as [number, number, number])) }; o.uid = m.id; o.puppet = true; this.uids.set(m.id, o); this.tracks.set(m.id, { n: o, pos: o.pos.clone(), yaw: o.yaw, vel: V(), age: 0, p: null, q: null }); this.asked.delete(m.id); return; }
    if (!n) return;
    if (m.t === 'n?') { if (!n.puppet && !n.gone) this.tell(n); }
    else if (m.t === 'n-') { if (n.puppet) n.gone = true; }
    else if (m.t === 'take') { if (n.puppet) return; if (interact.held(0)?.ref === n || interact.held(1)?.ref === n) { this.say({ t: 'take', id: n.uid }); return; } ragdolls.stop(n); n.puppet = true; n.ice = n.burn = n.shocked = 0; n.r.clear(); this.tracks.set(n.uid, { n, pos: n.pos.clone(), yaw: n.yaw, vel: V(), age: 0, p: null, q: null }); }
    else if (m.t === 'struck' && !n.puppet) combat.struck(n, V(...(m.d as [number, number, number])), m.v, V(...(m.at as [number, number, number])), true);
  }
  /** id 4, state 1, flags 1, hp 2, position 12, yaw 2, velocity 6, aim 4, t 2, and two spare; lying or flying bodies add every joint. */
  stream(d: DataView) {
    const i16 = (o: number) => d.getInt16(o, true); let o = 4; while (o + HEAD <= d.byteLength) {
      const id = d.getUint32(o, true), st = STATES[d.getUint8(o + 4)], f = d.getUint8(o + 5), hp = i16(o + 6), pos = V(d.getFloat32(o + 8, true), d.getFloat32(o + 12, true), d.getFloat32(o + 16, true)), yaw = i16(o + 20) / 10000, vel = V(i16(o + 22) / 300, i16(o + 24) / 300, i16(o + 26) / 300), aim = i16(o + 28) / 10000, rise = i16(o + 30) / 10000, t = i16(o + 32) / 1000, nb = f & 1 ? d.getUint8(o + 34) : 0; const body = o + HEAD; o = body + nb * 14;
      const n = this.uids.get(id); if (!n) { const now = this.g.time; if (!(now - (this.asked.get(id) ?? -9) < 1)) { this.asked.set(id, now); this.say({ t: 'n?', id }); } continue; } if (!n.puppet) continue;
      const k = this.tracks.get(id) ?? { n, pos: V(), yaw: 0, vel: V(), age: 0, p: null, q: null }; this.tracks.set(id, k); k.pos.copy(pos); k.yaw = yaw; k.vel.copy(vel); k.age = 0; n.hp = hp; n.aim.set(-Math.sin(aim), 0, -Math.cos(aim)); n.rise = rise; n.leaving = (f & 4) !== 0; n.taken = (f & 8) !== 0; n.aware = f & 16 ? 1 : 0; n.ko = f & 2 ? n.ko || 0.01 : 0;
      if (nb) { k.p ??= []; k.q ??= []; for (let b = 0; b < nb; b++) { const a = body + b * 14; (k.p[b] ??= V()).set(pos.x + i16(a) / 1000, pos.y + i16(a + 2) / 1000, pos.z + i16(a + 4) / 1000); (k.q[b] ??= new Quaternion()).set(i16(a + 6) / 32000, i16(a + 8) / 32000, i16(a + 10) / 32000, i16(a + 12) / 32000).normalize(); } } else k.p = k.q = null;
      if (n.state !== st) { if (st === 'getup' && n.down) { n.r.clear(); n.from = { p: n.pose.p.map((v) => v.clone()), q: n.pose.q.map((v) => v.clone()) } as Npc['from']; n.blend = 1.15; n.pos.copy(pos); n.go('getup'); } else { if (!n.down && (st === 'ragdoll' || st === 'ko')) this.g.combat.gear.drop(n, vel); if (n.down && !(st === 'ragdoll' || st === 'ko' || st === 'getup')) { this.g.combat.gear.take(n); n.from = null; n.pos.copy(pos); } n.go(st); } n.t = t; }
    }
  }
  /** One frame of a puppet. Called by the combat system in place of a mind. */
  puppet(n: Npc, dt: number): void {
    const k = this.tracks.get(n.uid); if (n.ragdoll || n.burn > 0 || n.ice > 0 || n.shocked > 0) { if (!this.claim(n)) { this.g.ragdolls.stop(n); n.burn = n.ice = n.shocked = 0; } return; }
    if (!k) { n.gone = true; return; } k.age += this.g.real; if (k.age > 4) { n.gone = true; return; } n.t += dt; const s = damp(13, this.g.real);
    if (k.p && k.q) { for (let b = 0; b < k.p.length; b++) { n.pose.p[b].lerp(V().copy(k.p[b]).addScaledVector(k.vel, Math.min(k.age, 0.2)), s); n.pose.q[b].slerp(k.q[b], s); } joinUp(n.pose, n.scale); n.pos.lerp(k.pos, s); return; }
    n.vel.copy(k.vel); n.pos.addScaledVector(k.vel, k.age < 0.4 ? dt : 0).lerp(V().copy(k.pos).addScaledVector(k.vel, Math.min(k.age, 0.3)), s); if (n.pos.distanceTo(k.pos) > 12) n.pos.copy(k.pos); n.yaw += wrapAngle(k.yaw - n.yaw) * s; if (n.state === 'getup' && n.t > n.blend) n.from = null; poseNpc(n, dt); n.r.apply(n, dt);
  }

  update(raw: number) {
    for (const [id, n] of this.uids) if (n.gone) { this.uids.delete(id); this.tracks.delete(id); this.told.delete(id); if (!n.puppet) this.say({ t: 'n-', id }); }
    if ((this.t -= raw) > 0) return; this.t = 1 / 12; this.turn++; const f = this.co.friend.pos, out: [Npc, boolean][] = []; let size = 4; const { interact } = this.g;
    for (const n of this.g.combat.npcs) { if (n.puppet || n.gone) continue; const d = n.pos.distanceTo(f); if (d > RANGE + (n.hostile ? 60 : 0) || (d > 45 && (this.turn + n.id) % 3)) continue; const lie = n.state === 'ragdoll' || n.state === 'ko' || n.ice > 0; if (size > 15000) break; if (!this.told.has(this.uid(n))) this.tell(n); out.push([n, lie]); size += HEAD + (lie ? n.pose.p.length * 14 : 0); }
    if (!out.length) return; const b = new ArrayBuffer(size), d = new DataView(b), i16 = (o: number, v: number) => d.setInt16(o, Math.max(-32767, Math.min(32767, Math.round(v))), true); d.setUint8(0, 3); let o = 4;
    for (const [n, lie] of out) {
      const held = interact.held(0)?.ref === n || interact.held(1)?.ref === n; d.setUint32(o, n.uid, true); d.setUint8(o + 4, STATES.indexOf(n.ice > 0 && !n.down ? 'ragdoll' : n.state)); d.setUint8(o + 5, (lie ? 1 : 0) | (n.ko > 0 ? 2 : 0) | (n.leaving ? 4 : 0) | (held ? 8 : 0) | (n.aware > 0 ? 16 : 0)); i16(o + 6, n.hp); d.setFloat32(o + 8, n.pos.x, true); d.setFloat32(o + 12, n.pos.y, true); d.setFloat32(o + 16, n.pos.z, true); i16(o + 20, wrapAngle(n.yaw) * 10000); const v = lie && n.ragdoll ? n.ragdoll.bodies[0].linvel() : n.vel; i16(o + 22, v.x * 300); i16(o + 24, v.y * 300); i16(o + 26, v.z * 300); i16(o + 28, Math.atan2(-n.aim.x, -n.aim.z) * 10000); i16(o + 30, n.rise * 10000); i16(o + 32, n.t * 1000); d.setUint8(o + 34, lie ? n.pose.p.length : 0); o += HEAD;
      if (lie) for (let j = 0; j < n.pose.p.length; j++) { const p = n.pose.p[j], q = n.pose.q[j]; i16(o, (p.x - n.pos.x) * 1000); i16(o + 2, (p.y - n.pos.y) * 1000); i16(o + 4, (p.z - n.pos.z) * 1000); i16(o + 6, q.x * 32000); i16(o + 8, q.y * 32000); i16(o + 10, q.z * 32000); i16(o + 12, q.w * 32000); o += 14; }
    }
    this.pour(b);
  }
  clear() { for (const t of this.tracks.values()) if (t.n.puppet) t.n.gone = true; this.tracks.clear(); this.uids.clear(); this.told.clear(); this.asked.clear(); for (const n of this.g.combat.npcs) if (!n.puppet) n.uid = 0; }
  get puppets() { return this.tracks.size; }
}
