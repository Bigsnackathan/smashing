import { BufferAttribute, BufferGeometry, Color, LatheGeometry, Matrix4, Mesh, MeshStandardMaterial, Quaternion, TorusGeometry, Vector2, Vector3 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Game } from '../core/Game';
import { UP, V, clamp, damp, smooth } from '../core/util';
import { G } from '../physics/PhysicsSystem';
import type { Npc } from '../combat/Npc';

const HEAD = 0.42, POMMEL = -0.24, DOWN = V(0, -1, 0);
/** What a hand that carries it looks like to everything else that asks what the hands are doing. */
const LOAD: any = { kind: 'hammer', ref: null, mass: 60, body: { handle: -1 }, age: 1 };

/** The hammer, built in code: an eight-sided iron core between two bronze faces, split by channels of light, on a wound shaft. The grip is the origin, the head is up, it strikes along z. */
function forge() {
  const paint = (g: BufferGeometry, c: number, metal: number, lit = 0) => { const n = g.attributes.position.count, k = new Color(c), col = new Float32Array(n * 3), m = new Float32Array(n * 2); for (let i = 0; i < n; i++) { col.set([k.r, k.g, k.b], i * 3); m.set([metal, lit], i * 2); } g.setAttribute('color', new BufferAttribute(col, 3)); g.setAttribute('aMat', new BufferAttribute(m, 2)); g.deleteAttribute('uv'); return g; };
  /** A solid turned about an axis, with hard edges: every ring of the outline is its own facet. */
  const turned = (o: [number, number][], sides: number, flat: boolean) => { const g = new LatheGeometry(o.map(([r, y]) => new Vector2(r, y)), sides); if (!flat) return g.toNonIndexed(); const f = g.toNonIndexed(); f.computeVertexNormals(); return f; };
  const along = new Matrix4().makeRotationX(Math.PI / 2), eighth = new Matrix4().makeRotationZ(Math.PI / 8), parts: BufferGeometry[] = [];
  const head = (o: [number, number][], c: number, m: number, lit = 0) => parts.push(paint(turned(o, 8, true).applyMatrix4(along).applyMatrix4(eighth).translate(0, HEAD, 0), c, m, lit));
  head([[0.074, -0.088], [0.086, -0.078], [0.09, 0], [0.086, 0.078], [0.074, 0.088]], 0x23262c, 0.9);
  for (const s of [1, -1]) {
    const face: [number, number][] = [[0.079, 0.098], [0.1, 0.104], [0.108, 0.118], [0.108, 0.142], [0.099, 0.158], [0.082, 0.17], [0.06, 0.174], [0, 0.174]], q = face.map(([r, y]) => [r, y * s] as [number, number]); if (s < 0) q.reverse(); head(q, 0x9a7a52, 1);
    head([[0.076, s * 0.093 - 0.007], [0.0785, s * 0.093], [0.076, s * 0.093 + 0.007]], 0x86c8ff, 0, 1);
  }
  // Four bolts of light sunk into the core, one jagged line on every second side
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2, line = [[-0.066, 0.012], [-0.022, -0.016], [-0.006, 0.014], [0.03, -0.012], [0.066, 0.016]], p: number[] = [], w = 0.0042, r = 0.0846;
    for (let i = 0; i < line.length - 1; i++) { const [z0, x0] = line[i], [z1, x1] = line[i + 1], q = [[x0 - w, z0], [x1 - w, z1], [x1 + w, z1], [x0 + w, z0]].map(([x, z]) => [x, r - Math.abs(z) * 0.045, z]); for (const j of [0, 1, 2, 0, 2, 3]) p.push(...q[j]); }
    const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3)); g.computeVertexNormals(); parts.push(paint(g.applyMatrix4(new Matrix4().makeRotationZ(a)).translate(0, HEAD, 0), 0x86c8ff, 0, 1));
  }
  const shaft = (o: [number, number][], sides: number, c: number, m: number, flat = false) => parts.push(paint(turned(o, sides, flat), c, m));
  shaft([[0.021, HEAD - 0.16], [0.034, HEAD - 0.15], [0.036, HEAD - 0.11], [0.05, HEAD - 0.085], [0.05, HEAD - 0.06]], 8, 0x9a7a52, 1, true);
  shaft([[0, HEAD + 0.118], [0.018, HEAD + 0.114], [0.03, HEAD + 0.1], [0.036, HEAD + 0.076], [0.036, HEAD + 0.06]].reverse() as [number, number][], 8, 0x9a7a52, 1, true);
  const wrap: [number, number][] = []; for (let y = -0.17; y <= HEAD - 0.16; y += 0.0105) wrap.push([0.0176, y], [0.0208, y + 0.0026], [0.0208, y + 0.0075], [0.0176, y + 0.0102]); shaft(wrap, 10, 0x3a2a22, 0);
  shaft([[0, POMMEL], [0.016, POMMEL], [0.029, POMMEL + 0.014], [0.031, POMMEL + 0.034], [0.022, POMMEL + 0.05], [0.026, POMMEL + 0.06], [0.026, POMMEL + 0.07], [0.018, POMMEL + 0.074]], 8, 0x9a7a52, 1, true);
  parts.push(paint(new TorusGeometry(0.022, 0.0042, 6, 14).toNonIndexed().translate(0, POMMEL - 0.016, 0), 0x6d7178, 1));
  const g = mergeGeometries(parts)!; g.computeBoundingSphere(); return g;
}
function metal(u: { lit: { value: number }; t: { value: number } }) {
  const m = new MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 1 });
  m.onBeforeCompile = (s) => {
    s.uniforms.uLit = u.lit; s.uniforms.uT = u.t; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aMat; varying vec2 vMat; varying vec3 vP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvMat = aMat; vP = position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nuniform float uLit, uT; varying vec2 vMat; varying vec3 vP; float hh(vec3 p){ return fract(sin(dot(p, vec3(127.1,311.7,74.7)))*43758.5453); } float hn(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(mix(hh(i),hh(i+vec3(1,0,0)),f.x),mix(hh(i+vec3(0,1,0)),hh(i+vec3(1,1,0)),f.x),f.y),mix(mix(hh(i+vec3(0,0,1)),hh(i+vec3(1,0,1)),f.x),mix(hh(i+vec3(0,1,1)),hh(i+vec3(1,1,1)),f.x),f.y),f.z); }`)
      .replace('#include <color_fragment>', '#include <color_fragment>\nfloat dent = hn(vP*46.0)*0.6 + hn(vP*130.0)*0.4, scr = smoothstep(0.7, 0.78, hn(vP*vec3(420.0, 90.0, 260.0)))*(1.0 - dent*0.5); diffuseColor.rgb *= 0.62 + 0.6*dent; diffuseColor.rgb += vMat.x*scr*0.09;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.86, 0.26 + 0.38*dent - 0.1*scr, vMat.x);').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vMat.x;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\nfloat fl = 0.72 + 0.28*sin(uT*9.0 + vP.z*60.0)*sin(uT*5.3 + vP.x*44.0); totalEmissiveRadiance += vMat.y * vec3(0.22, 0.6, 1.0) * uLit * fl * (HDR ? 9.0 : 1.7);');
  };
  m.customProgramCacheKey = () => 'storm-hammer'; return m;
}

/**
 * The storm hammer. It lies where it fell, and only the lightning hero can lift it: for everyone else it might as well be part of the planet.
 * It is swung, thrown, called back from anywhere, and drinks lightning when it is held up to the sky.
 */
export class HammerSystem {
  state: 'rest' | 'held' | 'fly' | 'back' | 'fall' = 'rest'; hand = 1; readonly mesh: Mesh; readonly pos = V(); readonly quat = new Quaternion(); private vel = V(); private spin = 0; private axis = V(1, 0, 0);
  /** Lightning stored in the head, 0 to 1. */
  charge = 0; private lit = { value: 0.6 }; private t = { value: 0 }; private age = 0; private hits = new Set<unknown>(); private walls = 0; private cool = 0; private was = [false, false]; private ask = [0, 0]; private strain = [0, 0]; private told = 0; private sky = 5; private rel = V(); private hot = false; private late = 0; private check = 0; private clangT = 0; private near = false; private wall = 0; private slack = 0;
  constructor(private g: Game) {
    this.mesh = new Mesh(forge(), metal({ lit: this.lit, t: this.t })); this.mesh.castShadow = true; this.mesh.name = 'hammer'; g.render.scene.add(this.mesh); this.home();
    g.settings.on((k) => { if (k === 'power' && this.state !== 'rest') this.drop(); });
  }
  private get worthy() { return this.g.powers.type === 'blue'; }
  private get S() { return 1; }
  /** Is it in this hand? */
  inHand(i: number) { return this.state === 'held' && this.hand === i; }
  load(i: number) { return this.inHand(i) ? LOAD : null; }
  /** This hand is busy pulling at something that will not move. */
  stuck(i: number) { return this.strain[i] > 0; }
  /** The middle of the head, where the lightning goes in and out. */
  head(out = V()) { return out.set(0, HEAD * this.S, 0).applyQuaternion(this.quat).add(this.pos); }

  /** Head down in the pavement, a few steps from where every game begins. */
  home() { const c = this.g.blockCenter(5, 6); this.plant(V(c.x + 3.9, 0, c.z - 10.6), 0.9); }
  private plant(at: Vector3, turn = Math.random() * 6.28) {
    const { g } = this, S = this.S, h = g.phys.ray(at.clone().setY(at.y + 1.2), DOWN, 6, G.STATIC), y = h ? at.y + 1.2 - h.t : g.ground.heightAt(at.x, at.z); this.state = 'rest'; this.vel.set(0, 0, 0); this.hits.clear(); this.charge = 0;
    this.quat.setFromAxisAngle(UP, turn).multiply(new Quaternion().setFromAxisAngle(V(1, 0, 0), Math.PI - 0.2)); this.pos.set(at.x, y + (HEAD + 0.02) * S, at.z); this.place();
  }
  private place() { this.mesh.position.copy(this.pos); this.mesh.quaternion.copy(this.quat); this.mesh.scale.setScalar(this.S); }
  drop() { this.state = 'fall'; this.vel.set(0, 1, 0); this.age = 0; }

  /** How far a point is from the shaft and the head. */
  private away(q: Vector3) { const a = V(0, POMMEL * this.S, 0).applyQuaternion(this.quat).add(this.pos), b = this.head(), d = b.clone().sub(a), k = clamp(q.clone().sub(a).dot(d) / d.lengthSq(), 0, 1); return a.addScaledVector(d, k).distanceTo(q); }
  /** Can this hand reach it, or, with a mouse, is he looking at it from close by? */
  private reach(i: number) {
    const { player: p, vr, scaling: s } = this.g; if (this.state !== 'rest' && this.state !== 'fall') return false; if (vr.active) return this.away(p.hands[i].world) < 0.2 + 0.12 * s.rigScale;
    const v = this.pos.clone().sub(p.eye), l = v.length(); return l < 2.6 * s.scale && v.dot(p.gaze) > l * 0.72;
  }

  update(dt: number, raw: number) {
    const { g } = this, { player: p, input, vr, glow, haptics, bus, menu } = g, live = !menu.open && p.downed <= 0; this.t.value += raw; this.cool -= raw; this.told -= raw; this.clangT -= raw;
    g.desktop.tool = this.state === 'held' && !vr.active; const key = input.hammer; input.hammer = false; const dist = this.pos.distanceTo(p.pos);
    for (let i = 0; i < 2; i++) {
      const grip = live && input.hands[i].tracked && input.hands[i].grip > (this.was[i] ? 0.35 : 0.6), first = grip && !this.was[i], mine = this.inHand(i); this.was[i] = grip; if (!vr.active && i === 0) { this.strain[0] = 0; continue; }
      if (mine) { if (vr.active ? !grip && (this.slack += raw) > 0.02 : key && live) this.release(i); else if (grip) this.slack = 0; continue; }
      if (this.state === 'held') { this.strain[i] = 0; continue; }
      const at = this.reach(i);
      if (this.worthy) {
        this.strain[i] = 0; if (at && (first || (!vr.active && key))) { this.take(i, true); this.ask[i] = 0; continue; }
        // An empty hand that closes on nothing calls it, from wherever it is
        const free = grip && !g.interact.held(i) && !p.climbing; this.ask[i] = free ? this.ask[i] + raw : 0;
        if (this.state !== 'back' && live && ((vr.active && this.ask[i] > 0.24) || (!vr.active && key && !at))) this.call(i);
      } else {
        // Purple reaches for it from afar; it does not help
        const far = !at && g.powers.type === 'purple' && first && this.state === 'rest' && dist < 60 && this.pos.clone().sub(p.hands[vr.active ? i : 1].world).normalize().dot(vr.active ? p.hands[i].aim : p.gaze) > 0.994;
        if ((at || this.strain[i] > 0) && (grip || (!vr.active && key)) || far) this.refuse(i, raw, first || far || key); else this.strain[i] = 0;
      }
    }
    if (this.state === 'held') this.carry(dt, raw);
    else if (this.state === 'fly' || this.state === 'fall') this.fly(dt);
    else if (this.state === 'back') this.home2(dt, raw);
    else this.lie(raw, dist);
    if (this.state !== 'held') { this.hot = false; this.charge = Math.max(0, this.charge - raw * 0.05); }
    const rest = this.worthy ? 0.75 : 0.3, want = this.state === 'held' ? 0.8 + this.charge * 2.2 : this.state === 'rest' ? rest : 1.6; this.lit.value += (want - this.lit.value) * damp(6, raw); this.place();
    if ((this.state !== 'rest' || (dist < 40 && Math.random() < 0.25)) && Math.random() < raw * (8 + this.charge * 40)) { const o = V(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(), c = this.head(); glow.bolt(c.clone().addScaledVector(o, 0.07), c.clone().addScaledVector(o, 0.17 + this.charge * 0.25), 0.006, 0x8ad0ff, 0.09, 0.3); }
    void haptics; void bus;
  }

  /** Nobody else can. The harder they pull, the clearer that gets. */
  private refuse(i: number, raw: number, first: boolean) {
    const { g } = this, { haptics, bus, scaling: s, glow, powers } = g, was = this.strain[i], k = (this.strain[i] = Math.min(2.4, was + raw)) / 2.4; haptics.pulse(i, 0.25 + k * 0.7, 30);
    if (first && this.told <= 0) { this.told = 2.2; bus.emit('power', { kind: 'hammerNo', p: this.pos.clone(), k: 1 }); bus.emit('toast', { text: 'IT WILL NOT MOVE', sub: 'Only lightning can lift it' }); glow.burst(this.head(), 8, 3, 0.03, 0.3, 0xe6f6ff, 0x2a6cff); }
    if (powers.type === 'green' && was < 1.2 && this.strain[i] >= 1.2) { bus.emit('pave', { p: g.player.pos.clone(), r: 1.4 * s.scale, energy: 60000 }); g.fx.dust(g.player.pos.clone(), 3, 1.2, V(0, 0.4, 0), 'asphalt'); }
    if (Math.random() < raw * 12) glow.bolt(this.head(), g.player.hands[g.vr.active ? i : 1].world, 0.008, 0x8ad0ff, 0.08, 0.25);
  }
  private take(i: number, lifted: boolean) {
    const { g } = this, at = this.head(); this.state = 'held'; this.hand = i; this.slack = 0; this.hot = false; this.hits.clear(); this.cool = 0.25; g.haptics.blow(i, 1.3, 'metal'); g.bus.emit('power', { kind: lifted ? 'hammerLift' : 'hammerCatch', p: at, k: 1 });
    if (!lifted) { g.glow.burst(g.player.hands[i].world, 10, 5, 0.03, 0.25, 0xe6f6ff, 0x2a6cff); return; }
    const sky = at.clone().add(V((Math.random() - 0.5) * 30, 170, (Math.random() - 0.5) * 30)); for (let k = 0; k < 2; k++) g.glow.bolt(sky, at, 0.09 - k * 0.03, 0x7ec8ff, 0.3, 0.45); g.fx.ring(g.player.pos, 8, 0.4); g.bus.emit('power', { kind: 'thunder', p: at, k: 0.8 }); this.charge = Math.max(this.charge, 0.35); g.combat.awe(g.player.pos, 24, 0.6);
  }
  call(i: number) {
    const { g } = this, p = g.player, v = this.pos.clone().sub(p.pos), l = v.length(); if (l > 260) this.pos.copy(p.pos).addScaledVector(v.setY(Math.max(v.y, l * 0.4)).normalize(), 240); // out of sight it takes a short cut
    if (this.state === 'rest') { g.fx.dust(this.head(), 4, 1, V(0, 2, 0), 'asphalt'); this.vel.set(0, 9, 0); } this.state = 'back'; this.hand = i; this.age = 0; this.hits.clear(); this.late = 0; this.wall = 0; this.axis.set(1, 0, 0).applyQuaternion(this.quat); g.bus.emit('power', { kind: 'hammerCall', p: this.pos.clone(), k: clamp(l / 80, 0.3, 1) });
  }
  /** Opens the hand. With a swing behind it that is a throw; without one it just falls. */
  private release(i: number) {
    const { g } = this, { player: p, vr, scaling: s, powers } = g, hv = p.hands[i].swing, sp = hv.length() / s.rigScale; this.slack = 0; if (vr.active && sp < 1.3) { this.drop(); this.vel.copy(p.vel).addScaledVector(hv, 1); return; }
    const d = vr.active ? hv.clone().normalize() : p.gaze.clone(); let best = vr.active ? 0.93 : 0.985, to: Vector3 | null = null; // a throw is forgiving: it finds whoever was meant
    const look = (q: Vector3) => { const v = q.clone().sub(p.hands[i].world), l = v.length(); if (l < 2 || l > 110) return; const c = v.dot(d) / l; if (c > best) { best = c; to = v.divideScalar(l); } };
    for (const n of g.combat.npcs) if (n.hostile && n.state !== 'ko') look(n.pose.p[1]); for (const u of g.military.units) if (!u.dead) look(u.body.pos); if (vr.active && !to) d.lerp(p.gaze, 0.35).normalize(); if (to) d.copy(to);
    this.pos.copy(this.head()).addScaledVector(d, 0.3); this.vel.copy(d).multiplyScalar(vr.active ? clamp(34 + sp * 7, 42, 78) : 66).addScaledVector(p.vel, 0.6); this.state = 'fly'; this.age = 0; this.walls = 0; this.hits.clear(); this.axis.crossVectors(UP, d).normalize(); if (this.axis.lengthSq() < 0.5) this.axis.set(1, 0, 0);
    g.bus.emit('power', { kind: 'hammerThrow', p: this.pos.clone(), k: 0.6 + this.charge * 0.4 }); g.haptics.blow(i, 1, 'metal'); void powers;
  }

  /** In the hand it sits exactly where the fingers close, whatever drives the arm. */
  private carry(dt: number, raw: number) {
    const { g } = this, { player: p, avatar: a, scaling: s, vr, haptics, glow } = g; if (!this.worthy || p.downed > 0 || !p.hands[this.hand].tracked) { this.drop(); return; }
    const T = this.hand ? 'R' : 'L', at = (n: string) => V().setFromMatrixPosition(a.bone(n + T).matrixWorld), h = at('hand'), f = at('f31'), up = at('f51').sub(at('f21')).normalize(), fwd = f.clone().sub(h).normalize(); fwd.addScaledVector(up, -fwd.dot(up)).normalize(); const side = up.clone().cross(fwd);
    this.quat.setFromRotationMatrix(new Matrix4().makeBasis(side, up, fwd)); if (!vr.active && !p.thirdPerson) { const ax = V(-p.gaze.z, 0, p.gaze.x).normalize(); this.quat.premultiply(new Quaternion().setFromAxisAngle(ax, -0.55 - g.desktop.swing * 1.35)).premultiply(new Quaternion().setFromAxisAngle(p.gaze, 0.3)); } const pw = p.hands[this.hand].world; this.pos.copy(pw);
    const c = this.head(), r = c.clone().sub(p.pos), v = raw > 0 ? r.clone().sub(this.rel).divideScalar(raw) : V(), was = this.rel.clone().add(p.pos), sp = v.length(), S = s.rigScale; this.rel.copy(r);
    // Held up to the sky it drinks lightning
    const high = c.y > p.eye.y + 0.42 * S && sp < 2.5 * S; if (high && !g.menu.open) {
      this.charge = Math.min(1, this.charge + raw / 1.7); this.sky -= raw; haptics.pulse(this.hand, 0.2 + this.charge * 0.7, 30); g.powers.loud.arc = Math.max(g.powers.loud.arc, 0.3 + this.charge * 0.7); if (this.sky <= 0) { this.sky = 0.16; const top = c.clone().add(V((Math.random() - 0.5) * 34, 90, (Math.random() - 0.5) * 34)); glow.bolt(top, c, 0.05 + this.charge * 0.13, 0x8ad0ff, 0.14, 0.3); }
      if (this.charge >= 1 && !this.near) { this.near = true; g.bus.emit('charged', { hand: this.hand, p: c.clone(), power: 'blue', strength: 1 }); g.bus.emit('power', { kind: 'thunder', p: c.clone(), k: 0.7 }); haptics.blow(this.hand, 1.4, 'glass'); }
    } else { this.near = this.charge >= 1; this.charge = Math.max(0, this.charge - raw * 0.012); }
    if (sp > 3.2 * S && !this.hot) { this.hot = true; this.hits.clear(); } if (sp < 1.8 * S) this.hot = false; if (sp > 4.5 * S && Math.random() < raw * 90) glow.mote(c, V(), 0.05, 0.01, 0.22, 0xcfe9ff, 0x2a6cff, 0, 0);
    if (!this.hot || this.cool > 0 || dt <= 0) return; const k = clamp(sp / (5.5 * S), 0.6, 1.6) * (1 + this.charge * 0.8), dir = v.clone().normalize(), path = c.clone().sub(was), len = path.length();
    for (const n of g.combat.npcs) if (!this.hits.has(n) && (n.state !== 'ko' || n.ragdoll) && this.touches(n, was, c, 0.3)) { this.hits.add(n); this.whack(n, dir, k, c); }
    const more = vr.active ? 0.06 : 0.75, o = len > 1e-4 ? g.phys.sweep(was, path.divideScalar(len), 0.13, len + more, G.STATIC | G.PROP | G.DEBRIS) : null; if (!o?.owner || this.hits.has(o.owner.ref)) return; const q = was.addScaledVector(path, o.t + 0.13);
    if (o.owner.type === 'ground' && dir.y > -0.55) return; this.hits.add(o.owner.ref); this.cool = 0.22; this.strike(q, dir, k, o.owner, 1); haptics.blow(this.hand, 1.1 + k * 0.4, 'metal'); this.spendCharge(q);
  }
  private touches(n: Npc, a: Vector3, b: Vector3, r: number) { const d = b.clone().sub(a), l = d.lengthSq() || 1; for (const j of [1, 2, 0]) { const q = n.pose.p[j]; if (!q) continue; const k = clamp(q.clone().sub(a).dot(d) / l, 0, 1); if (a.clone().addScaledVector(d, k).distanceTo(q) < r + 0.24 * n.scale) return true; } return false; }
  private whack(n: Npc, dir: Vector3, k: number, at: Vector3) {
    const { g } = this; if (!n.hostile && this.state !== 'held') { g.combat.alarm(n.pos, 8); return; } // in flight it goes round people who have done nothing
    n.shocked = Math.max(n.shocked, 1.2); g.combat.struck(n, dir.clone().setY(Math.max(0.25, dir.y)).normalize(), 13 + 7 * k, n.pose.p[1].clone(), true, { zone: 'body', k: 1.2, side: 0, hold: 0.09, extra: 26 * k }); g.glow.burst(at, 10, 8, 0.05, 0.25, 0xffffff, 0x2a6cff); g.bus.emit('power', { kind: 'hammerHit', p: at.clone(), k: 0.5 }); if (this.state === 'held') g.haptics.blow(this.hand, 1, 'flesh');
    let from = n.pose.p[1].clone(), c = 0; for (const m of g.combat.npcs) if (m !== n && m.hostile && m.state !== 'ko' && c < 2 && m.pose.p[1].distanceTo(from) < 6) { c++; g.glow.bolt(from, m.pose.p[1], 0.05, 0x6ec4ff, 0.12, 0.16); m.shocked = Math.max(m.shocked, 0.9); m.hp -= 8; from = m.pose.p[1].clone(); }
  }
  /** Iron meets the world. */
  private strike(at: Vector3, dir: Vector3, k: number, o: any, ring: number) {
    const { g } = this; g.glow.burst(at, 16, 12, 0.07, 0.3, 0xffffff, 0x2a6cff); g.glow.mote(at, V(), 0.8, 0.2, 0.12, 0xe6f6ff, 0x2a6cff, 0, 0); g.bus.emit('power', { kind: 'hammerHit', p: at.clone(), k: Math.min(1, 0.4 + k * 0.4) }); for (let i = 0; i < 3; i++) g.glow.bolt(at, at.clone().add(V((Math.random() - 0.5) * 4, Math.random() * 2, (Math.random() - 0.5) * 4)), 0.03, 0x6ec4ff, 0.14, 0.2);
    if (o.type === 'prop') g.props.hit(o.ref, at, dir, 130000 * k, true); else if (o.type === 'structure' || o.type === 'landmark') { g.destruct.strike(at, dir, 420000 * k, true, 0.9); g.destruct.shatterGlass(at, 6, 8); g.fx.ring(at, 2.4 * ring, 0.22); if (o.type === 'structure') g.destruct.scorch(o.ref, at, 1.4); }
    else if (o.type === 'ground') { if (this.state === 'held') g.combat.slam(at, clamp(k, 0.6, 1.7)); else g.ground.crater(at, 1.3, 0.25); for (const n of g.combat.npcs) if (n.hostile && n.pos.distanceTo(at) < 7) { n.shocked = Math.max(n.shocked, 1.4); g.glow.bolt(at, n.pose.p[1], 0.05, 0x6ec4ff, 0.16, 0.16); } } else if (o.type === 'shard') o.ref.body.applyImpulse(dir.clone().multiplyScalar(o.ref.mass * 16), true);
  }
  /** A full head lets the sky come down where it lands. */
  private spendCharge(at: Vector3) { if (this.charge > 0.55) { this.g.powers.summon(at, this.charge > 0.95 ? 4 : 1); this.charge = 0; } }

  private fly(dt: number) {
    const { g } = this; if (dt <= 0) return; this.age += dt; const free = this.state === 'fall'; this.vel.y -= (free ? 14 : 2.2) * dt; const l = this.vel.length(), d = this.vel.clone().divideScalar(l || 1), a = this.pos.clone(), step = l * dt;
    this.spin += (free ? 5 : 21) * dt; this.quat.setFromAxisAngle(this.axis, (free ? 5 : 21) * dt).multiply(this.quat.clone()); if (!free) { g.glow.bolt(a, a.clone().addScaledVector(d, Math.min(step, 4)), 0.06, 0x6ec4ff, 0.16, 0.06); g.powers.loud.arc = Math.max(g.powers.loud.arc, clamp(1 - a.distanceTo(g.player.pos) / 60, 0, 0.8)); }
    const h = g.phys.sweep(a, d, 0.16, step + 0.05, G.STATIC | G.PROP), end = h ? h.t : step, b = a.clone().addScaledVector(d, end); if (!free) for (const n of g.combat.npcs) if (!this.hits.has(n) && this.touches(n, a, b, 0.55)) { this.hits.add(n); this.whack(n, d, 1.3, n.pose.p[1]); }
    this.pos.copy(b); if (this.pos.y < g.ground.heightAt(b.x, b.z) - 0.5) { this.pos.y = g.ground.heightAt(b.x, b.z); this.land(); return; }
    if (h?.owner) {
      const o = h.owner; if (o.type === 'ground' || (free && h.n.y > 0.5)) { if (l > 12) this.strike(b, d, 1, o, 1); this.spendCharge(b); this.land(); return; }
      if (o.type === 'prop') { if (!this.hits.has(o.ref) && !free) { this.hits.add(o.ref); this.strike(b, d, 1.2, o, 1); this.vel.multiplyScalar(0.9); } this.pos.copy(a).addScaledVector(d, step); }
      else if (free) { this.vel.reflect(h.n).multiplyScalar(0.25); this.pos.addScaledVector(h.n, 0.1); }
      else { this.strike(b, d, 1.6, o, 1.6); this.spendCharge(b); if (++this.walls < 4 && o.type === 'structure') { this.pos.copy(b).addScaledVector(d, 0.6); this.vel.multiplyScalar(0.86); } else { this.vel.reflect(h.n).multiplyScalar(0.12); this.pos.addScaledVector(h.n, 0.4); this.state = 'fall'; } } // three walls deep, then it has had enough
    }
    if (this.state === 'fly' && (this.age > 2.4 || this.pos.distanceTo(g.player.pos) > 170)) { if (this.worthy) this.call(this.hand); else this.drop(); } // nothing in the way: it turns round by itself
  }
  private land() { const { g } = this; g.bus.emit('power', { kind: 'hammerHit', p: this.pos.clone(), k: 0.35 }); g.fx.dust(this.pos, 4, 0.9, V(0, 0.6, 0), 'asphalt'); this.plant(this.pos.clone()); }

  /** On the way back it steers round nothing. What stands between it and the hand is bad luck. */
  private home2(dt: number, raw: number) {
    const { g } = this, p = g.player, H = p.hands[this.hand], to = H.world.clone().sub(this.pos), l = to.length(); if (dt <= 0) return; if (!this.worthy || p.downed > 0) { this.drop(); return; } this.age += dt; const sp = Math.min(30 + this.age * 90, 96), slow = 0.35 + 0.65 * smooth(1.5, 14, l);
    this.vel.lerp(to.clone().divideScalar(l || 1).multiplyScalar(sp * slow).add(p.vel), damp(5 + this.age * 9, dt)); const a = this.pos.clone(), step = Math.min(this.vel.length() * dt, l), d = this.vel.clone().normalize(); this.pos.addScaledVector(d, step); this.quat.setFromAxisAngle(this.axis, 19 * dt * slow).multiply(this.quat.clone());
    g.glow.bolt(a, this.pos, 0.05, 0x6ec4ff, 0.16, 0.05); if (l < 40) g.haptics.pulse(this.hand, 0.15 + 0.6 * (1 - l / 40), 25); for (const n of g.combat.npcs) if (n.hostile && !this.hits.has(n) && this.touches(n, a, this.pos, 0.4)) { this.hits.add(n); this.whack(n, d, 1, n.pose.p[1]); }
    this.wall -= raw; if (l > 5 && this.wall <= 0) { const h = g.phys.sweep(a, d, 0.14, step + 0.2, G.STATIC | G.PROP); if (h?.owner && h.owner.type !== 'ground' && !this.hits.has(h.owner.ref)) { this.wall = 0.06; if (h.owner.type === 'prop') this.hits.add(h.owner.ref); this.strike(a.addScaledVector(d, h.t), d, 0.8, h.owner, 1); } }
    if (l > 0.55 + step) { if (this.age > 9) { this.pos.copy(H.world).addScaledVector(p.gaze, 3); } return; }
    const busy = g.interact.held(this.hand); if (!busy && (!g.vr.active || this.was[this.hand])) { this.take(this.hand, false); return; } this.late += raw; this.pos.copy(H.world).add(V(0, 0.25, 0)); if (this.late > 1.5) this.drop(); // it hangs there a moment, waiting to be taken
  }
  private lie(raw: number, dist: number) {
    const { g } = this; if ((this.check -= raw) <= 0) { this.check = 0.5; if (dist < 90) { const c = this.head(), h = g.phys.ray(c.clone().setY(c.y + 0.3), DOWN, 1.2, G.STATIC); if (!h && c.y > g.ground.heightAt(c.x, c.z) + 0.5) { this.drop(); this.vel.set(0, 0, 0); return; } } }
    // A fist on it tells you what it is made of
    for (let i = 0; i < 2; i++) { const h = g.player.hands[i]; if (this.clangT <= 0 && h.relVel.length() > 2.6 * g.scaling.rigScale && this.away(h.world) < 0.13 + h.radius) { this.clangT = 0.4; g.haptics.blow(i, 1.3, 'metal'); g.bus.emit('power', { kind: 'hammerNo', p: this.pos.clone(), k: 0.8 }); g.glow.burst(this.head(), 8, 5, 0.03, 0.2, 0xe6f6ff, 0x2a6cff); } }
    // The sky has not forgotten where it is
    if (this.worthy && dist < 320 && (this.sky -= raw) <= 0) { this.sky = 7 + Math.random() * 6; const c = this.head(), top = c.clone().add(V((Math.random() - 0.5) * 40, 180, (Math.random() - 0.5) * 40)); for (let k = 0; k < 2; k++) g.glow.bolt(top, c, (0.16 - k * 0.06) * clamp(dist / 12, 0.35, 1), 0x7ec8ff, 0.26, 0.45); g.glow.burst(c, 6, 5, 0.05, 0.3, 0xffffff, 0x2a6cff); if (dist > 6) g.bus.emit('power', { kind: 'thunder', p: c, k: 0.35 }); }
  }
}
