import { AdditiveBlending, BoxGeometry, BufferGeometry, CylinderGeometry, Float32BufferAttribute, InstancedMesh, LineBasicMaterial, LineSegments, Matrix4, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V, clamp, lerp, smooth, type Mat } from '../core/util';
import { G, GROUPS, RAPIER, type Body, type Contact } from '../physics/PhysicsSystem';
import type { Prop } from '../city/PropSystem';
import { HumanoidRenderer, PART, newPose } from './HumanoidRenderer';
import { KINDS, Npc, poseNpc, type NpcKind } from './Npc';

interface Camp { p: Vector3; kinds: NpcKind[]; active: boolean; cool: number }

/** Fists and slams on one side; everyone who can be hit by them on the other. */
export class CombatSystem {
  readonly npcs: Npc[] = [];
  private crowd: HumanoidRenderer; private order: [number, Npc][] = [];
  private cool = [0, 0]; private slamCool = [0, 0];
  readonly missiles: { prop: Prop; age: number; dmg: number }[] = [];
  private lines: LineSegments; private linePts: number[] = []; private tracers: { a: Vector3; b: Vector3; t: number }[] = [];
  private camps: Camp[] = [];
  kos = 0;
  /** Blows landed in a row without a pause. */
  combo = 0; private comboT = 0; busy = 0; guard = 0; private guardT = 0; private packs: InstancedMesh; private shields: InstancedMesh; private tubes: InstancedMesh;
  maxEnemies = 12;

  constructor(private g: Game) {
    const lo = g.perf.tier === 0;
    this.crowd = new HumanoidRenderer(g.perf.people + 30, lo ? 5 : 9, lo ? 9 : 15, !lo); this.maxEnemies = lo ? 8 : 13; g.ragdolls.max = lo ? 4 : 8;
    const lg = new BufferGeometry(); lg.setAttribute('position', new Float32BufferAttribute(new Float32Array(240), 3)); lg.setDrawRange(0, 0);
    this.lines = new LineSegments(lg, new LineBasicMaterial({ color: 0xff5a2a, transparent: true, opacity: 0.85, blending: AdditiveBlending, depthWrite: false })); this.lines.frustumCulled = false;
    this.shields = new InstancedMesh(new BoxGeometry(0.62, 1.15, 0.035), new MeshStandardMaterial({ color: 0x9fb4c0, roughness: 0.18, metalness: 0.5, transparent: true, opacity: 0.72 }), 10); this.tubes = new InstancedMesh(new CylinderGeometry(0.075, 0.075, 1.25, 10).rotateX(Math.PI / 2), new MeshStandardMaterial({ color: 0x3c4232, roughness: 0.6, metalness: 0.4 }), 10); this.packs = new InstancedMesh(new BoxGeometry(0.34, 0.44, 0.17), new MeshStandardMaterial({ color: 0x8a1a12, roughness: 0.45, metalness: 0.5 }), 10); for (const m of [this.shields, this.tubes, this.packs]) { m.frustumCulled = false; m.count = 0; }
    g.render.scene.add(...this.crowd.meshes, this.lines, this.shields, this.tubes, this.packs);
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
  get hostiles() { return this.npcs.filter((n) => n.hostile && n.state !== 'ko'); }

  // ------------------------------------------------------------------ player strikes
  private fists(raw: number) {
    const { player: p, scaling: s, phys, haptics, bus, interact, transform } = this.g;
    // Both fists brought down hard count as a ground slam, so nobody has to punch their real floor
    const [hl, hr] = p.hands, low = p.pos.y + s.height * 0.52, vy = -2.6 * s.rigScale;
    if (s.power > 0.5 && p.grounded && this.slamCool[0] <= 0 && hl.tracked && hr.tracked && !interact.held(0) && !interact.held(1) && hl.relVel.y < vy && hr.relVel.y < vy && hl.world.y < low && hr.world.y < low) {
      const at = hl.world.clone().add(hr.world).multiplyScalar(0.5); at.y = this.g.ground.heightAt(at.x, at.z);
      const under = phys.ray(p.eye, V(0, -1, 0), s.height * 1.2, G.STATIC);
      if (under?.owner?.type === 'ground') { this.slamCool[0] = this.slamCool[1] = 0.6; this.cool[0] = this.cool[1] = 0.4; this.slam(at, clamp(-(hl.relVel.y + hr.relVel.y) / 2 / s.rigScale / 6, 0.5, 1.4)); return; }
    }
    for (let i = 0; i < 2; i++) {
      this.cool[i] -= raw; this.slamCool[i] -= raw; this.gust[i] -= raw;
      const h = p.hands[i]; if (!h.tracked || p.downed > 0 || interact.held(i)) continue;
      const v = h.relVel, sp = v.length() / s.rigScale; // speed of the real arm
      if (this.cool[i] > 0 || sp < 1.7) continue;
      const total = h.world.clone().sub(h.prev), len = total.length(); if (len < 1e-4) continue;
      const dir = v.clone().normalize(), r = h.radius * 1.15, hay = this.g.powers.haymaker[i]; if (s.power > 0.5 && sp > 3 && this.gust[i] <= 0 && dir.dot(p.gaze) > 0.35) { this.gust[i] = 0.32; this.airPunch(h.world, dir, clamp(sp / 6, 0.5, 1.5) * (1 + hay * 0.8)); if (hay > 0.5) { this.g.powers.haymaker[i] = 0; this.g.clap.gust(h.world.clone(), dir, 0.25 + hay * 0.4); } }
      const hit = phys.sweep(h.prev, total.clone().divideScalar(len), r, len + 0.03 * s.scale, G.STATIC | G.PROP | G.NPC | G.RAGDOLL | G.DEBRIS);
      if (!hit?.owner || hit.owner.type === 'player') continue;
      const at = h.prev.clone().addScaledVector(total, Math.min(1, hit.t / len)).addScaledVector(dir, r), k = clamp(sp / 6, 0.3, 1.6) * (1 + hay * 0.9);
      const run = Math.max(0, p.vel.dot(dir)) / 30;
      const E = s.punchEnergy * k * k * transform.rageBoost * (1 + run), o = hit.owner;
      let mat: Mat = 'flesh';
      if (o.type === 'structure') { mat = o.ref.spec.material; this.g.destruct.strike(at, dir, E, true); }
      else if (o.type === 'landmark') { mat = o.ref.mat; this.g.destruct.strike(at, dir, E, true); }
      else if (o.type === 'prop') { mat = (o.ref as Prop).type.mat; this.g.props.hit(o.ref, at, dir, E * 0.55, true); }
      else if (o.type === 'npc') {
        // The arc of the swing matters: uppercuts launch, overhands drive them into the road, hooks spin them
        const up = dir.y > 0.55, down = dir.y < -0.6 && s.power > 0.5, v = dir.clone(), dv = this.punchSpeed(k) * (up ? 1.2 : 1); if (up) v.y += 0.9; if (down) { this.g.ground.crater(V(o.ref.pos.x, o.ref.pos.y, o.ref.pos.z), 0.9 + s.power * 0.6, 0.15 + s.power * 0.12); v.y = -0.2; } v.normalize();
        this.struck(o.ref, v, dv, at, true); this.streak(o.ref, at, v, k); if (o.ref.ragdoll && Math.abs(dir.y) < 0.4) o.ref.ragdoll.spin(clamp(dir.clone().cross(p.gaze).y * dv * 0.6, -14, 14)); if (s.power > 0.5 || k > 1) this.g.hitStop = 0.035 + 0.03 * k;
      }
      else if (o.type === 'ragdoll') { this.struck(o.ref, dir, this.punchSpeed(k) * 0.8, at, true); this.streak(o.ref, at, dir, k); }
      else if (o.type === 'shard') { mat = o.ref.mat; const b = o.ref.body as Body, dv = Math.min(30, Math.sqrt((2 * E) / b.mass()) * 0.7); b.applyImpulse(dir.clone().multiplyScalar(dv * b.mass()), true); }
      else if (o.type === 'ground') {
        mat = 'asphalt';
        if (dir.y > -0.6 || sp < 2.4) continue;
        if (s.power > 0.5 && this.slamCool[i] <= 0) { this.slamCool[0] = this.slamCool[1] = 0.6; this.slam(at, k); this.cool[i] = 0.4; continue; }
      } else continue;
      this.cool[i] = 0.2;
      bus.emit('punchHit', { hand: i, p: at, energy: E }); bus.emit('impact', { p: at, energy: E, material: mat, byPlayer: true });
      haptics.pulse(i, clamp(0.35 + s.power * 0.3 * k, 0, 1), 60 + 60 * s.power);
      if (s.power > 0.5) { p.shake = Math.min(1, p.shake + 0.25 * s.power); transform.addRage(0.004); }
    }
  }
  private gust = [0, 0];
  /** Only a few may rush in at once; the rest circle and wait for their turn. */
  may(n: Npc) { return n.kind === 'brute' || this.busy < (this.g.perf.tier ? 3 : 2) * this.g.settings.numbers + 0.5; }
  private streak(n: Npc, at: Vector3, dir: Vector3, k: number) { if (!n.hostile) return; this.combo++; this.comboT = 2.4; this.g.powers.landed(n, at, dir, k, this.combo); if (this.combo % 5 === 0) this.g.bus.emit('toast', { text: `${this.combo} HITS` }); }
  /** Both fists held up in front of the face: blows glance off, and one caught early throws the attacker back. */
  private block(raw: number) {
    const { player: p, scaling: s, vr, input } = this.g, [a, b] = p.hands, S = s.rigScale; let on = false;
    if (vr.active) { const f = V(p.gaze.x, 0, p.gaze.z).normalize(), ok = (h: typeof a) => { const v = h.world.clone().sub(p.eye), z = v.dot(f); return h.tracked && v.y > -0.3 * S && v.y < 0.25 * S && z > 0.06 * S && z < 0.55 * S && h.relVel.length() < 1.6 * S; }; on = ok(a) && ok(b) && a.world.distanceTo(b.world) < 0.42 * S && !input.bothTriggers; } else on = input.block;
    on &&= p.downed <= 0 && !this.g.interact.held(0) && !this.g.interact.held(1); this.guardT = on ? this.guardT + raw : 0; this.guard += ((on ? 1 : 0) - this.guard) * Math.min(1, raw * 18);
  }
  /** What is left of a blow after the guard. dir is the way it travels. */
  glance(dir: Vector3, amount: number) {
    const { player: p, bus, haptics } = this.g; if (this.guard < 0.5 || dir.x * p.gaze.x + dir.z * p.gaze.z > 0.2) return amount; const early = this.guardT < 0.4, at = p.hands[0].world.clone().add(p.hands[1].world).multiplyScalar(0.5);
    haptics.pulse('both', early ? 1 : 0.6, early ? 160 : 60); this.g.fx.chips(at, dir.clone().multiplyScalar(-4), early ? 8 : 3, 0.03, 'metal'); bus.emit('power', { kind: 'parry', p: at, k: 1 }); if (!early) return amount * 0.18;
    this.g.hitStop = 0.12; this.g.fx.ring(at, 3, 0.25); this.guardT = 1; for (const n of this.npcs) if (n.hostile && !n.down && n.pos.distanceTo(p.pos) < 3.2 + this.g.scaling.radius * 2) this.struck(n, n.pos.clone().sub(p.pos).setY(0.4).normalize(), 6 + this.g.scaling.power * 3, n.pose.p[1], true); return 0;
  }
  /** A giant's fist pushes a wall of air ahead of it: what stands just out of reach is hit as well. */
  private airPunch(from: Vector3, dir: Vector3, k: number) {
    const { g } = this, s = g.scaling.power, reach = (2.5 + s * 3.5) * (0.6 + k * 0.5), d = dir.clone().lerp(g.player.gaze, 0.6).normalize(), E = g.scaling.punchEnergy * k * k * g.transform.rageBoost;
    const h = g.phys.ray(from, d, reach, G.STATIC), end = h ? h.t : reach, tip = from.clone().addScaledVector(d, end);
    if (h && (h.owner?.type === 'structure' || h.owner?.type === 'landmark')) { g.destruct.strike(tip, d, E * 0.55, true); g.bus.emit('impact', { p: tip, energy: E * 0.5, material: h.owner.type === 'structure' ? h.owner.ref.spec.material : h.owner.ref.mat, byPlayer: true }); g.player.shake = Math.min(1, g.player.shake + 0.2 * s); g.haptics.pulse('both', 0.7, 90); }
    const inside = (q: Vector3) => { const v = q.clone().sub(from), l = v.length(); return l < end + 1.2 && v.dot(d) > l * 0.72 ? l : -1; };
    for (const n of this.npcs) { const l = inside(n.pose.p[1]); if (l > 0.9) this.struck(n, d.clone().setY(Math.max(0.2, d.y)).normalize(), (7 + s * 7) * k * (1 - 0.5 * l / (end + 1.2)), n.pose.p[1], true); }
    for (const q of g.props.near(from, reach + 2)) { if (q.held) continue; const l = inside(q.pos); if (l > 0.9) g.props.hit(q, q.pos.clone(), d, E * 0.18, true); }
    g.fx.dust(from.clone().addScaledVector(d, 0.8), 2, 0.7 + s * 0.4, d.clone().multiplyScalar(4), 'glass', 0xc4c9cc, 0.2); g.fx.ring(tip, 1 + s, 0.25);
  }
  private punchSpeed(k: number) { const s = this.g.scaling.power; return (s < 1 ? lerp(2.9, 15, s) : lerp(15, 30, s - 1)) * clamp(k, 0.5, 1.3); }
  slam(at: Vector3, k: number) {
    const s = this.g.scaling.power;
    this.g.ground.crater(at, 1 + s * 1.3 * k, 0.2 + s * 0.22 * k); this.g.props.blast(at, 5 + s * 5, 3 + s * 4, true); this.blast(at, 4 + s * 5, 5 + s * 5);
    this.g.shock(at, 6 + s * 7, 3 + s * 3, 'slam', true); this.g.fx.dust(at, 6, 2 + s, V(0, 0.4, 0), 'asphalt'); this.g.haptics.pulse('both', 1, 200); this.g.destruct.shatterGlass(at, 6 + s * 5, 14);
    if (k > 0.7) { const a0 = Math.random() * 6.28, m = 3 + Math.round(s * 1.5); for (let i = 0; i < m; i++) this.g.ground.fissure(at, V(Math.cos(a0 + (i / m) * 6.28), 0, Math.sin(a0 + (i / m) * 6.28)), (5 + s * 7) * k, 0.5 + s * 0.35); this.g.hitStop = 0.06; }
    for (const st of this.g.destruct.near(at, 2 + s)) if (st.contains(at, 1.5 + s)) this.g.destruct.damage(st, at, V(0, 1, 0), 0.8 + s * 0.7, true);
  }
  // ------------------------------------------------------------------ taking hits
  /** dv is the speed the hit would give an average adult. */
  struck(n: Npc, dir: Vector3, dv: number, at: Vector3, byPlayer: boolean) {
    if (n.state === 'ko' && !n.ragdoll) return;
    // A riot shield turns a frontal blow aside until something heavy enough comes along
    const front = n.kind === 'shield' && !n.down && n.shocked <= 0 && dir.x * Math.sin(n.yaw) + dir.z * Math.cos(n.yaw) > 0.35 && dv < 24; if (front) { this.g.fx.chips(at, dir.clone().multiplyScalar(-3), 5, 0.05, 'metal'); this.g.bus.emit('impact', { p: at.clone(), energy: 3000, material: 'metal', byPlayer: false }); }
    const eff = dv * KINDS[n.kind].resist * (front ? 0.3 : 1); n.byPlayer = byPlayer; n.aware = 1;
    n.flinch.addScaledVector(dir, Math.min(9, eff * 2)); n.hp -= eff * (n.hostile ? 5.2 : 1.5);
    const ko = n.hp <= 0 && n.hostile;
    this.g.bus.emit('enemyHit', { p: at.clone(), energy: eff, ko: ko && n.state !== 'ko', kind: n.kind });
    if (eff > 1.8 || ko || n.ragdoll) this.knock(n, dir.clone().multiplyScalar(eff).add(V(0, eff > 5 ? clamp(eff * 0.28, 1, 7) : 0, 0)), at);
    else { if (n.state !== 'leap') n.go(n.hostile ? 'stagger' : 'flee'); n.vel.addScaledVector(dir, eff); }
    if (ko && n.ko === 0) { n.ko = 0.01; this.kos++; this.g.bus.emit('ko', { kind: n.kind }); this.g.transform.addRage(0.05); if (n.kind === 'brute' || this.combo > 6) for (const q of this.npcs) if ((q.kind === 'thug' || q.kind === 'runner') && !q.down && q.pos.distanceTo(n.pos) < 18 && Math.random() < 0.35) q.go('flee'); } // seeing their best man fall is enough for some
  }
  knock(n: Npc, vel: Vector3, at?: Vector3) { this.g.ragdolls.start(n, vel, at); n.go('ragdoll'); }
  blast(c: Vector3, r: number, dv: number) {
    for (const n of this.npcs) { const d = n.pos.clone().setY(n.pos.y + 0.9).sub(c), l = d.length(); if (l > r) continue; d.divideScalar(l || 1); d.y = Math.max(0.3, d.y); this.struck(n, d.normalize(), dv * (1 - l / r) + 1, c, true); }
  }
  /** Slipstream of a sprinting giant. */
  wake(p: Vector3, r: number, vel: Vector3) { for (const n of this.npcs) if (!n.down && n.pos.distanceTo(p) < r) this.struck(n, vel.clone().setY(0).normalize(), clamp(vel.length() * 0.42, 5, 17), p, true); }
  alarm(p: Vector3, r: number) {
    for (const n of this.npcs) { const d = n.pos.distanceTo(p); if (d > r || n.down) continue; if (n.hostile) { if (n.state === 'idle' || n.state === 'walk') n.aware = 1; } else { if (n.state !== 'flee' && Math.random() < 0.3) this.g.bus.emit('scream', { p: n.pos.clone() }); n.go('flee'); n.fear = 5 + Math.random() * 5; n.target.copy(p); } }
  }
  rouse(n: Npc) { for (const o of this.npcs) if (o.hostile && o !== n && o.pos.distanceTo(n.pos) < 16) o.aware = 1; }
  seize(n: Npc): any { this.knock(n, V(0, 0.5, 0)); n.aware = 1; const b = n.ragdoll?.bodies[1] ?? null; if (b) for (const x of n.ragdoll!.bodies) for (let k = 0; k < x.numColliders(); k++) x.collider(k).setCollisionGroups(GROUPS.held); return b; }
  thrown(n: Npc, v: Vector3) { if (!n.ragdoll) return; n.thrown = true; n.byPlayer = true; for (const b of n.ragdoll.bodies) { b.setLinvel(v, true); for (let k = 0; k < b.numColliders(); k++) b.collider(k).setCollisionGroups(GROUPS.ragdoll); } }
  beginGetup(n: Npc) {
    n.from = newPose(); n.pose.p.forEach((p, i) => { n.from!.p[i].copy(p); n.from!.q[i].copy(n.pose.q[i]); });
    const c = n.pose.p[0]; n.pos.set(c.x, this.g.ragdolls.under(n, c.x, c.y, c.z), c.z); n.vel.set(0, 0, 0); n.blend = n.ragdoll?.standing ? 0.3 : 1.15; if (n.ragdoll) { const f = V(0, 0, -1).applyQuaternion(n.pose.q[1]); if (Math.hypot(f.x, f.z) > 0.3) n.yaw = Math.atan2(-f.x, -f.z); } this.g.ragdolls.stop(n); n.go('getup');
  }
  contact(c: Contact) {
    for (const [a, b] of [[c.a, c.b], [c.b, c.a]] as const) {
      if (a.type === 'ragdoll' && a.part < 3) {
        const n = a.ref as Npc, r = n.ragdoll, bd = r?.bodies[a.part]; if (!r || !bd || r.numb > 0 || c.speed < 3.5) continue;
        if (a.part === 2) r.stun = Math.max(r.stun, Math.min(1.2, c.speed * 0.09)); const v = this.g.phys.preVel.get(bd.handle), sp = c.speed; if (sp < 6 || !v) continue; r.numb = 0.15;
        this.g.bus.emit('debrisHit', { p: n.pose.p[1].clone(), energy: 60 * sp * sp, material: 'flesh' });
        if (n.hostile && n.byPlayer) { n.hp -= sp * 1.6; if (n.hp <= 0 && !n.ko) { n.ko = 0.01; this.kos++; this.g.bus.emit('ko', { kind: n.kind }); } }
        if (b.type === 'structure' && sp > 8) this.g.destruct.strike(n.pose.p[1].clone(), v.clone().normalize(), 45 * sp * sp * 6, n.byPlayer);
        if (b.type === 'npc') this.struck(b.ref, v.clone().normalize(), sp * 0.6, n.pose.p[1], n.byPlayer);
      }
      if (a.type === 'shard' && (b.type === 'npc' || (b.type === 'ragdoll' && b.ref.ragdoll?.numb <= 0))) { const d = a.ref, v = this.g.phys.preVel.get(d.body.handle); if (v && c.speed > 4) { if (b.type === 'ragdoll') b.ref.ragdoll.numb = 0.15; this.struck(b.ref, v.clone().normalize(), clamp((c.speed * 2 * d.mass) / (d.mass + 80), 0, 22), V().copy(d.body.translation()), true); } }
      if (a.type === 'shard' && (b.type === 'ground' || b.type === 'structure')) { const d = a.ref, sp = c.speed; if (sp > 3) { const p = V().copy(d.body.translation()); this.g.bus.emit('debrisHit', { p, energy: c.energy, material: d.mat }); if (sp > 7 && d.area > 0.8) this.g.fx.dust(p, 1, 0.9, V(0, 0.3, 0), d.mat); this.g.destruct.landed(d, c.energy); } }
      if (a.type === 'block' && b.type === 'npc') this.struck(b.ref, V(0, -0.2, 1), 12, (b.ref as Npc).pos, false);
    }
  }

  // ------------------------------------------------------------------ ranged
  line(a: Vector3, b: Vector3) { this.tracers.push({ a: a.clone(), b, t: 0.03 }); }
  /** One round from a mounted gun. */
  tracer(a: Vector3, d: Vector3, dmg: number) {
    const { player: p, scaling: s, phys } = this.g, t = p.pos.clone().setY(p.pos.y + s.height * 0.6), l = t.clone().sub(a).dot(d), h = phys.ray(a, d, 120, G.STATIC | G.PROP), end = h ? h.t : 120, miss = a.clone().addScaledVector(d, l).distanceTo(t); this.g.bus.emit('enemyShot', { p: a });
    const b = a.clone().addScaledVector(d, Math.min(end, l + 20)); this.tracers.push({ a, b, t: 0.06 }); if (end > l - s.radius && miss < s.radius + s.height * 0.3) p.hurt(dmg, d); else if (h) { this.g.fx.chips(b, V(0, 3, 0), 5, 0.07, 'concrete'); this.g.fx.dust(b, 1, 0.6, V(0, 1, 0), 'concrete'); if (h.owner?.type === 'structure') this.g.destruct.strike(b, d, 900, false); }
  }
  aimLine(n: Npc, k: number) { const a = this.muzzle(n), b = this.g.player.pos.clone().setY(this.g.player.pos.y + this.g.scaling.height * 0.6); if (Math.random() < 0.5 + k * 0.5) this.linePts.push(a.x, a.y, a.z, ...a.clone().lerp(b, 0.15 + k * 0.85).toArray()); }
  private muzzle(n: Npc) { return V(0.42 * n.scale, 0, 0).applyQuaternion(n.pose.q[PART.foreR]).add(n.pose.p[PART.foreR]); }
  shoot(n: Npc) {
    const { player: p, scaling: s, phys } = this.g, a = this.muzzle(n), t = p.pos.clone().setY(p.pos.y + s.height * 0.6).add(V((Math.random() - 0.5) * 0.7, (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.7).multiplyScalar(1 + p.vel.length() * 0.12)), d = t.clone().sub(a), l = d.length(); d.divideScalar(l);
    if (n.kind === 'trooper') { this.g.military.fire(a, d.multiplyScalar(30), 3.2, KINDS.trooper.damage, true); return; }
    const h = phys.ray(a, d, 60, G.STATIC | G.PROP), end = h ? h.t : 60; this.g.bus.emit('enemyShot', { p: a });
    const b = a.clone().addScaledVector(d, Math.min(end, l + 20)); this.tracers.push({ a, b, t: 0.09 });
    if (end > l - s.radius && t.distanceTo(p.pos.clone().setY(t.y)) < s.radius + 0.1) p.hurt(KINDS[n.kind].damage, d);
    else if (h) { this.g.fx.chips(b, d.clone().multiplyScalar(-2), 4, 0.05, 'concrete'); if (h.owner?.type === 'prop') this.g.props.hit(h.owner.ref, b, d, 900, false); else if (h.owner?.type === 'structure' || h.owner?.type === 'landmark') this.g.destruct.strike(b, d, 220, false); }
  }

  // ------------------------------------------------------------------ frame
  /** Strikes run before the physics step so the hit lands in the same frame. */
  /** Becoming another hero moves both hands at once, which must not count as a blow. */
  private size = 1; private mute = 0;
  hush() { this.mute = 0.2; }
  pre(raw: number) { this.comboT -= raw; if (this.comboT <= 0) this.combo = 0; this.block(raw); const S = this.g.scaling.scale; if (Math.abs(S - this.size) > 0.12 * this.size) this.mute = 0.3; this.size = S; this.mute -= raw; if (this.mute <= 0) this.fists(raw); this.g.clap.detect(raw); }
  update(dt: number) {
    const { player: p, ragdolls } = this.g;
    this.linePts.length = 0; this.busy = 0; for (const n of this.npcs) if (n.state === 'attack' || n.state === 'charge' || n.state === 'leap') this.busy++; this.director(dt); ragdolls.update();
    for (const n of [...this.npcs]) {
      n.shocked = Math.max(0, n.shocked - dt); if (n.burn > 0) this.scorch(n, dt);
      const d = n.pos.distanceTo(p.pos); n.far = d > 45;
      if (n.ragdoll) { const c = n.pose.p[0]; n.pos.set(c.x, c.y - 0.2, c.z); }
      if (n.state === 'ragdoll') {
        n.t += dt; const held = this.g.interact.held(0)?.ref === n || this.g.interact.held(1)?.ref === n;
        const r = n.ragdoll;
        if (r && !held) { if (r.standing || n.t > 12) { n.thrown = false; this.beginGetup(n); } else if (!r.rising && (r.rest > 0.55 || (n.t > 6 && r.onFloor))) { n.thrown = false; if (n.hp <= 0 && n.hostile) n.go('ko'); else r.rise(); } }
        if (!n.ragdoll && !(n.state as string === 'getup')) this.beginGetup(n);
      } else if (n.state === 'ko') { n.t += dt; if (n.t > 5) { ragdolls.stop(n); for (const q of n.pose.p) q.y -= dt * 0.35; } if (n.t > 8) n.gone = true; }
      else if (n.state === 'getup') {
        n.t += dt; const k = smooth(0, 1, n.t / n.blend), f = n.from!; poseNpc(n, dt);
        n.pose.p.forEach((q, i) => { q.lerpVectors(f.p[i], q.clone(), k); n.pose.q[i].slerpQuaternions(f.q[i], n.pose.q[i].clone(), k); });
        if (n.t > n.blend) { n.from = null; if (n.hostile) { n.go('chase'); n.cool = 0.8; } else { n.go('flee'); n.fear = 6; n.target.copy(p.pos); } }
      } else { if (n.hostile) this.g.ai.update(n, dt); else this.g.people.think(n, dt, d); poseNpc(n, dt); }
      this.bodyOf(n, d);
      if (n.gone || (n.hostile && d > 240)) { ragdolls.stop(n); if (n.body) this.g.phys.removeBody(n.body); this.g.interact.forget(n); this.npcs.splice(this.npcs.indexOf(n), 1); }
    }
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const m = this.missiles[i]; m.age += dt; const q = m.prop.pos, s = this.g.scaling;
      if (!m.prop.gone && Math.hypot(q.x - p.pos.x, q.z - p.pos.z) < s.radius + 0.25 && q.y > p.pos.y && q.y < p.pos.y + s.height && m.age > 0.1) { p.hurt(m.dmg, q.clone().sub(p.pos).setY(0).normalize().negate()); m.prop.body?.setLinvel({ x: 0, y: 1, z: 0 }, true); this.missiles.splice(i, 1); continue; }
      if (m.age > 3) this.missiles.splice(i, 1);
    }
    for (const t of this.tracers) { t.t -= dt; this.linePts.push(...t.a.toArray(), ...t.b.toArray()); } this.tracers = this.tracers.filter((t) => t.t > 0);
    const at = this.lines.geometry.attributes.position; const n = Math.min(this.linePts.length, 240); (at.array as Float32Array).set(this.linePts.slice(0, n)); at.needsUpdate = true; this.lines.geometry.setDrawRange(0, n / 3); this.lines.visible = n > 0;
    this.crowd.begin(); this.order.length = 0;
    const f = p.gaze; for (const q of this.npcs) { const dx = q.pos.x - p.eye.x, dz = q.pos.z - p.eye.z; if (dx * f.x + dz * f.z < -8 && !p.thirdPerson) continue; this.order.push([Math.hypot(dx, dz), q]); }
    this.order.sort((a, b) => a[0] - b[0]); for (const [d, q] of this.order) this.crowd.push(q.pose, q.scale, q.look, d);
    this.crowd.end(); let sh = 0, tu = 0, pk = 0;
    for (const [, q] of this.order) if (!q.down && q.kind === 'shield' && sh < 10) { const o = V(0, 0, -0.42 * q.scale).applyAxisAngle(V(0, 1, 0), q.yaw); this.shields.setMatrixAt(sh++, this.mt.compose(q.pose.p[1].clone().add(o).setY(q.pos.y + 0.95 * q.scale), this.tq.setFromAxisAngle(V(0, 1, 0), q.yaw), this.ts.setScalar(q.scale))); } else if (!q.down && q.kind === 'trooper' && tu < 10) { const o = V(0.24, 0.42, -0.1).multiplyScalar(q.scale).applyAxisAngle(V(0, 1, 0), q.yaw); this.tubes.setMatrixAt(tu++, this.mt.compose(q.pose.p[1].clone().add(o), this.tq.setFromAxisAngle(V(0, 1, 0), q.yaw), this.ts.setScalar(q.scale))); }
    for (const [, q] of this.order) if (q.kind === 'leaper' && pk < 10) { const c = q.pose.q[1]; this.packs.setMatrixAt(pk++, this.mt.compose(V(0, 0.18, 0.2).multiplyScalar(q.scale).applyQuaternion(c).add(q.pose.p[1]), c, this.ts.setScalar(q.scale))); } this.packs.count = pk; this.packs.instanceMatrix.needsUpdate = true;
    this.shields.count = sh; this.tubes.count = tu; this.shields.instanceMatrix.needsUpdate = this.tubes.instanceMatrix.needsUpdate = true;
  }
  private mt = new Matrix4(); private tq = new Quaternion(); private ts = V();
  /** Flames eat at whoever is on fire. Civilians beat them out and only get a fright. */
  private scorch(n: Npc, dt: number) {
    n.burn -= dt; if (Math.random() < dt * 14) this.g.fx.flame(n.pose.p[1].clone().add(V((Math.random() - 0.5) * 0.4, Math.random() * 0.5, (Math.random() - 0.5) * 0.4)), 0.5);
    if (n.hostile && n.state !== 'ko') { n.hp -= dt * 13; if (n.hp <= 0 && !n.ko) { n.byPlayer = true; this.struck(n, V(0, 1, 0), 2, n.pose.p[1], true); } }
  }
  /** Standing people near the player get a capsule so fists, cars and debris can touch them. */
  private bodyOf(n: Npc, d: number) {
    const { world } = this.g.phys, need = d < 40 && !n.down;
    if (need && !n.body) { const h = 1.72 * n.scale, r = 0.24 * n.scale; n.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(n.pos.x, n.pos.y + h / 2, n.pos.z)); this.g.phys.own(world.createCollider(RAPIER.ColliderDesc.capsule(h / 2 - r, r).setCollisionGroups(GROUPS.npc), n.body), { type: 'npc', ref: n }); }
    else if (!need && n.body) { this.g.phys.removeBody(n.body); n.body = null; }
    n.body?.setNextKinematicTranslation({ x: n.pos.x, y: n.pos.y + 0.86 * n.scale, z: n.pos.z });
  }
  /** Gang camps wake up when approached; everyone else comes through the response system. */
  private director(dt: number) {
    const p = this.g.player.pos; if (this.g.response.peaceful) return;
    this.camps.forEach((c, i) => {
      const d = c.p.distanceTo(p), mine = this.npcs.filter((n) => n.squad === i && n.state !== 'ko');
      if (c.active && !mine.length) { c.active = false; c.cool = 80; }
      if (!c.active) { c.cool -= dt; if (d < 75 && d > 18 && c.cool <= 0 && this.hostiles.length + c.kinds.length <= this.maxEnemies + 2) { c.active = true; c.kinds.forEach((k, j) => this.spawn(k, c.p.x + Math.cos(j * 1.7) * 2.6, c.p.z + Math.sin(j * 1.7) * 2.6, i)); } }
    });
  }
}

