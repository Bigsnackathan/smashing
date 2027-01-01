import { CanvasTexture, DoubleSide, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshLambertMaterial, PlaneGeometry, Quaternion, ShaderMaterial, Vector3 } from 'three';
import type { Prop } from '../city/PropSystem';
import type { Game } from '../core/Game';
import { UP, V, clamp, type Mat } from '../core/util';
import { uSky } from '../render/Film';
import { L } from '../render/TextureLab';

/** Rooted things that give before they break: how stiff they are (radians per second) and how far they go. */
export const SPRINGS: Record<string, [stiff: number, most: number, damp: number]> = {
  tree: [5.2, 0.3, 1.1], pine: [4.2, 0.24, 0.9], redwood: [1.6, 0.05, 0.5], cactus: [8, 0.12, 2], lamp: [8.5, 0.15, 0.8], floodlight: [6, 0.1, 0.8], trafficlight: [9, 0.13, 0.9], sign: [15, 0.3, 1.2],
};
const SHED: Record<string, number> = { tree: 1, pine: 0.7, redwood: 0.5 };
interface Sway { p: Prop; at: Vector3; q: Quaternion; ax: number; az: number; vx: number; vz: number; k: [number, number, number] }

/** One step of a damped spring that leans in two directions. Returns false once it has come to rest. */
export function spring(s: { ax: number; az: number; vx: number; vz: number; k: readonly [number, number, number] }, dt: number) {
  const [w, most, c] = s.k, n = Math.max(1, Math.ceil(dt * w * 4)), h = dt / n;
  for (let i = 0; i < n; i++) { s.vx += (-w * w * s.ax - 2 * c * s.vx) * h; s.vz += (-w * w * s.az - 2 * c * s.vz) * h; s.ax += s.vx * h; s.az += s.vz * h; }
  const l = Math.hypot(s.ax, s.az); if (l > most) { s.ax *= most / l; s.az *= most / l; s.vx *= 0.5; s.vz *= 0.5; }
  return l > 0.0015 || Math.hypot(s.vx, s.vz) > 0.01;
}
/** Ground cracks for a load of E joules: how far they reach. A walking giant gives about a metre, a fall from a tower about eight. */
export const paveRadius = (E: number) => clamp(0.115 * Math.cbrt(E / 8), 0.3, 9);

const HARD = new Set<number>([L.ASPHALT, L.ROAD, L.CROSSWALK, L.SIDEWALK, L.PARKING, L.CONCRETE]), SOFT: Record<number, Mat> = { [L.GRASS]: 'dirt', [L.DIRT]: 'dirt', [L.SAND]: 'dirt', [L.REDROCK]: 'dirt', [L.LITTER]: 'dirt' };

/**
 * How the street answers. Weight, wind and shock waves crack the pavement, lift its dust, rock cars on their springs,
 * bend trees and lamp posts, shake their leaves loose and blow the litter about. Everything is driven by the energy of the event.
 */
export class WorldReaction {
  readonly group = new Group(); readonly sways = new Map<Prop, Sway>();
  // cracks in the pavement
  private cracks: InstancedMesh; private cPos: InstancedBufferAttribute; private cSpec: InstancedBufferAttribute; private cAge: Float32Array; private nextCrack = 0; readonly maxCracks: number;
  // litter
  private litter: InstancedMesh; private lit: Float32Array; private litN: number; private fresh = 0;
  private m = new Matrix4(); private q = new Quaternion(); private pv = V(); private sv = V();
  private foot = 1; private wind = 0; private seen = 0; private rocked = 0; private shaken = 0;
  /** For tests: how many cracks have been drawn since the start. */
  paved = 0;

  constructor(private g: Game) {
    const lo = !g.perf.tier, geo = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2); this.maxCracks = lo ? 36 : 80;
    this.cPos = new InstancedBufferAttribute(new Float32Array(this.maxCracks * 4), 4); this.cSpec = new InstancedBufferAttribute(new Float32Array(this.maxCracks * 4), 4); this.cAge = new Float32Array(this.maxCracks).fill(1e9); geo.setAttribute('iPos', this.cPos); geo.setAttribute('iSpec', this.cSpec);
    this.cracks = new InstancedMesh(geo, new ShaderMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6, uniforms: { map: { value: crackTexture() }, uSky: { value: uSky } },
      vertexShader: 'attribute vec4 iPos; attribute vec4 iSpec; varying vec2 u; varying vec2 k; void main(){ u = uv*2.0 - 1.0; float a = iSpec.x; vec2 p = position.xz*iPos.w*2.0; k = vec2(iSpec.y, iSpec.z); vec4 v = viewMatrix * vec4(iPos.xyz + vec3(p.x*cos(a) - p.y*sin(a), 0.0, p.x*sin(a) + p.y*cos(a)), 1.0); gl_Position = projectionMatrix * v; }',
      // inner is where a crater has already opened the ground: nothing is painted over it
      fragmentShader: 'uniform sampler2D map; uniform vec4 uSky; varying vec2 u; varying vec2 k; void main(){ float d = length(u); vec4 t = texture2D(map, u*0.5 + 0.5); float a = t.a * k.x * smoothstep(k.y, k.y + 0.08, d) * smoothstep(1.0, 0.8, d); if (a < 0.02) discard; gl_FragColor = vec4(mix(vec3(0.022,0.02,0.018), vec3(0.3,0.28,0.25)*(1.0 - 0.85*uSky.w), t.r), a);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}' }), this.maxCracks);
    this.cracks.count = 0; this.cracks.frustumCulled = false; this.cracks.renderOrder = 1;
    // Paper, wrappers and dead leaves. They lie still until something moves the air.
    this.litN = lo ? 80 : 150; this.lit = new Float32Array(this.litN * 8); this.litter = new InstancedMesh(new PlaneGeometry(0.2, 0.28), new MeshLambertMaterial({ side: DoubleSide }), this.litN); this.litter.frustumCulled = false; this.litter.instanceMatrix.setUsage(DynamicDrawUsage);
    const cols = [0xe4e0d2, 0xcfd6da, 0xb58a4a, 0x8c6a34, 0xd9c79a, 0xa8482f, 0xe9e6dc], col = g.render.scene.fog!.color.clone();
    for (let i = 0; i < this.litN; i++) { this.lit[i * 8] = 1e6; this.litter.setColorAt(i, col.setHex(cols[i % cols.length])); this.litter.setMatrixAt(i, this.m.makeScale(0, 0, 0)); }
    this.group.add(this.cracks, this.litter); g.render.scene.add(this.group); this.listen();
  }

  private listen() {
    const { bus } = this.g;
    bus.on('footstep', (e) => this.step(e.p, e.stage, e.speed));
    bus.on('land', (e) => this.landed(e.p, e.speed, e.stage));
    bus.on('jump', (e) => { if (e.power > 0.25 && this.low(e.p)) { const y = this.g.ground.heightAt(e.p.x, e.p.z), at = e.p.clone().setY(y), m = this.g.scaling.mass, k = Math.min(1, e.power / 2); this.pave(at, 0.5 * m * (12 + e.power * 26) ** 2, k > 0.3 ? 0.42 : 0); this.g.fx.roll(at, 0.8, 8 + k * 8, 5 + k * 13, 0.9 + k * 1.5, this.matAt(at)); this.gust(at, 5 + k * 9, V(), 5 + k * 9); } });
    bus.on('shock', (e) => { this.shake(e.p, e.r * 1.5 + 5, e.power); this.rock(e.p, e.r * (e.kind === 'land' ? 2 : 1.6) + 4, e.power * 0.3, e.kind === 'land' ? e.r : 0); this.gust(e.p, e.r + 4, V(), 2 + e.power * 1.6); });
    bus.on('collapse', (e) => { this.shake(e.p, e.size * 1.2 + 14, 2.4); this.rock(e.p, e.size + 14, 0.9); });
    bus.on('floorCrush', (e) => { this.shake(e.p, e.size * 1.3 + 14, 1.2 + e.speed * 0.08); this.rock(e.p, e.size * 1.2 + 12, 0.5 + e.speed * 0.05); this.gust(e.p, e.size * 1.3 + 6, V(), 6); this.beside(e.p, e.size, e.speed); });
    bus.on('explosion', (e) => { this.shake(e.p, e.r * 3 + 6, 2 + e.r * 0.3); this.rock(e.p, e.r * 2.6 + 4, 1.4, e.r * 1.5); this.gust(e.p, e.r * 2.5 + 4, V(), 9); });
    bus.on('snap', (e) => this.snapped(e.p, e.name, e.dir, e.energy));
  }
  private calm = 0;
  /** What stands next to a falling building feels it: the air it squeezes out and the blow through the ground throw light things, push cars and break what is not firmly rooted; the walls across the street crack. */
  private beside(p: Vector3, size: number, speed: number) {
    if (speed < 3 || this.calm > 0) return; this.calm = 0.16; const { g } = this, k = clamp(speed / 16, 0.2, 1.3), low = p.y - g.ground.heightAt(p.x, p.z) < 8;
    if (low) g.props.blast(p, size * 0.55 + 7, 1.8 + 3.6 * k, false); g.destruct.jar(p, size * 0.5 + 9, 0.35 + 0.4 * k); g.destruct.shatterGlass(p, size * 0.5 + 8, g.perf.tier ? 6 : 3);
  }
  private low(p: Vector3) { return Math.abs(p.y - this.g.ground.heightAt(p.x, p.z)) < 0.7; }
  private matAt(p: Vector3): Mat { return SOFT[this.g.ground.layerAt(p.x, p.z)] ?? 'asphalt'; }

  // ------------------------------------------------------------------ weight on the ground
  /** The grown hero weighs as much as a small car on one foot. */
  private step(p: Vector3, stage: number, speed: number) {
    if (stage < 0.9 || !this.low(p)) return; const { scaling: s, player: pl, fx } = this.g, side = (this.foot = -this.foot) * 0.13 * s.scale, at = p.clone().add(V(Math.cos(pl.yaw) * side, 0, -Math.sin(pl.yaw) * side)); at.y = this.g.ground.heightAt(at.x, at.z);
    const v = 1.5 + speed * 0.5, E = 0.5 * s.mass * v * v, heavy = clamp(stage - 0.9, 0, 1), mat = this.matAt(at);
    if (stage > 1.3) this.pave(at, E * 1.6); fx.roll(at, 0.2 * s.scale, 4 + heavy * 3, 1 + v * 0.3, 0.26 + heavy * 0.22 + speed * 0.012, mat, 0.34 + heavy * 0.14);
    if (stage > 1.3) { if (speed > 9) fx.chips(at, V(-Math.sin(pl.yaw) * -2, 2.4, Math.cos(pl.yaw) * 2), 3, 0.06, mat, 0.5); this.gust(at, 2.4 + speed * 0.08, V(), 1.4 + speed * 0.08); this.rock(at, 5, 0.16 + speed * 0.008); this.shake(at, 6, 0.25 + speed * 0.02); }
  }
  private landed(p: Vector3, speed: number, stage: number) {
    if (stage < 0.5 || speed < 3 || !this.low(p)) return; const { g } = this, at = p.clone(); at.y = g.ground.heightAt(p.x, p.z);
    const E = 0.5 * g.scaling.mass * speed * speed, k = clamp(speed / 60, 0, 1), mat = this.matAt(at), digs = speed >= 9;
    const R = this.pave(at, E, digs ? 0.4 : 0); g.fx.roll(at, 0.5 + k, 7 + k * 11, 3 + speed * 0.28, 0.6 + k * 2.4, mat, 0.62); if (!digs) return;
    g.fx.haze(at, 2 + R * 0.5, 2 + k * 3, mat, 0.18); g.fx.jetOut(at.clone().setY(at.y + 0.3), UP, 3 + k * 5, 5 + speed * 0.2, 1 + k * 1.4, mat);
    // The slab under him breaks and the pieces around the rim are thrown up and out: more and further the harder he lands
    const n = Math.round(2 + k * (g.perf.tier ? 9 : 6)), r = 0.9 + R * 0.3, hard = mat === 'asphalt';
    for (let i = 0; i < n; i++) {
      const a = ((i + Math.random() * 0.5) / n) * 6.283, d = V(Math.cos(a), 0, Math.sin(a)), t = V(-d.z, 0, d.x), w = 0.7 + Math.random() * (0.7 + k * 1.5), up = d.clone().multiplyScalar(0.8).setY(0.45 + Math.random() * 0.3).normalize();
      g.destruct.loosePlate(at.clone().addScaledVector(d, r).addScaledVector(t, w / 2).setY(at.y + 0.25), t.clone().negate(), up, t.clone().negate().cross(up).normalize(), w, w * 0.8, 0.14 + k * 0.16, hard ? L.ASPHALT : L.DIRT, hard ? L.RUBBLE : L.DIRT, hard ? 'asphalt' : 'dirt', [1, 1, 1], 2, d.clone().multiplyScalar(1.6 + k * 5 + Math.random() * 2).setY(3 + k * 6 + Math.random() * 2), 0.3, 0.3);
    }
  }
  /** Cracks the pavement for a load of E joules. inner leaves the middle clear, as a share of the radius. Returns the radius. */
  pave(p: Vector3, E: number, inner = 0) {
    const r = paveRadius(E); if (!HARD.has(this.g.ground.layerAt(p.x, p.z))) return r;
    // A foot put down where the ground is already broken makes it worse, not double
    for (let i = 0; i < this.cracks.count; i++) if (inner === 0 && this.cAge[i] < 60 && Math.hypot(this.cPos.getX(i) - p.x, this.cPos.getZ(i) - p.z) < this.cPos.getW(i) * 0.5 && this.cPos.getW(i) >= r * 0.8) { this.cSpec.setY(i, Math.min(1, this.cSpec.getY(i) + 0.15)); this.cSpec.needsUpdate = true; return r; }
    const i = this.nextCrack; this.nextCrack = (i + 1) % this.maxCracks; this.cracks.count = Math.max(this.cracks.count, i + 1); this.cAge[i] = 0; this.paved++;
    this.cPos.setXYZW(i, p.x, this.g.ground.heightAt(p.x + (inner ? r * 0.8 : 0), p.z) + 0.025, p.z, r); this.cSpec.setXYZW(i, Math.random() * 6.283, clamp(0.55 + r * 0.12, 0, 0.95), inner, 0); this.cPos.needsUpdate = this.cSpec.needsUpdate = true;
    for (const c of this.g.ground.craters) this.fit(i, c);
    if (E > 2500) this.g.bus.emit('pave', { p: p.clone(), r, energy: E }); return r;
  }

  // ------------------------------------------------------------------ things that give
  /** Everything rooted within r leans away from p and swings back. */
  shake(p: Vector3, r: number, power: number, along?: Vector3) {
    if (power < 0.1) return; let n = this.g.perf.tier ? 60 : 30;
    for (const q of this.g.props.near(p, r)) {
      const k = q.anchored ? SPRINGS[q.name] : undefined; if (!k || q.held) continue; if (n-- <= 0) break;
      const x = q.pos.x - p.x, z = q.pos.z - p.z, l = Math.hypot(x, z) || 1, f = power * (1 - l / (r + 0.01)) * 0.55; this.kick(q, along ? along.x : x / l, along ? along.z : z / l, f);
      if (SHED[q.name] && f > 0.25 && this.shaken < 6) { this.shaken++; this.g.fx.leaves(q.pos.clone().setY(q.pos.y + q.type.half[1] * 0.75), V((x / l) * f * 3, 0, (z / l) * f * 3), Math.min(9, 2 + f * 5) * SHED[q.name], 3); }
    }
  }
  /** Pushes the top of a rooted thing. */
  kick(p: Prop, dx: number, dz: number, f: number) {
    const k = SPRINGS[p.name]; if (!k || !p.anchored || p.gone) return; let s = this.sways.get(p);
    if (!s) { if (this.sways.size > (this.g.perf.tier ? 80 : 36)) return; s = { p, at: V(0, -p.type.cy, 0).applyQuaternion(p.quat).add(p.pos), q: p.quat.clone(), ax: 0, az: 0, vx: 0, vz: 0, k }; this.sways.set(p, s); }
    const v = Math.min(f, 2.5) * k[0] * k[1] * 0.9; s.vx += dz * v; s.vz -= dx * v;
  }
  /** Cars bounce on their springs. inside is the part of the circle something else already throws about. */
  rock(p: Vector3, r: number, dv: number, inside = 0) {
    if (dv < 0.05) return; let n = this.g.perf.tier ? 16 : 8;
    for (const q of this.g.props.near(p, r)) {
      const m = q.type.mass; if (!q.body || q.anchored || q.driven || q.held || m > 9000 || !q.body.isDynamic()) continue; const x = q.pos.x - p.x, z = q.pos.z - p.z, l = Math.hypot(x, z); if (l < inside || l > r || Math.abs(q.pos.y - p.y) > 8) continue; if (n-- <= 0) break;
      const f = Math.min(2.6, dv * (1 - l / r) * (q.type.vehicle ? 1 : 1.3)); if (f < 0.05) continue; const a = Math.random() < 0.5 ? -1 : 1, u = V(0, 0, 1).applyQuaternion(q.quat), t = f * m * q.type.half[0] * 0.55 * a;
      q.body.applyImpulse({ x: 0, y: f * m, z: 0 }, true); q.body.applyTorqueImpulse({ x: u.x * t, y: 0, z: u.z * t }, true); this.rocked++;
    }
  }
  private snapped(p: Vector3, name: string, dir: Vector3, E: number) {
    const { g } = this, y = g.ground.heightAt(p.x, p.z), at = p.clone(); if (SHED[name]) {
      const big = name === 'redwood' ? 4 : name === 'pine' ? 1.6 : 1; // a torn stump stays in the earth, splinters fly the way it was pushed
      if (at.y < y + 1.2) { const st = g.props.spawn('stump', at.x, y - 0.05, at.z, Math.random() * 6); st.quat.setFromAxisAngle(UP, Math.random() * 6); g.props.wake(st).collider(0).setCollisionGroups(0); /* the trunk above still stands in the same place */ if (big > 1) g.props.relocate(st); }
      g.fx.chips(at.clone().setY(at.y + 0.6), dir.clone().multiplyScalar(4).setY(2.5), 8 + big * 3, 0.13 * Math.sqrt(big), 'wood', 0.5 * big); g.fx.leaves(at.clone().setY(at.y + 4 * Math.sqrt(big)), dir.clone().multiplyScalar(3), 14, 3.4); g.fx.roll(at.setY(y), 0.3, 5, 2, 0.5, 'dirt', 0.5);
    } else if (at.y < y + 1.2) { this.pave(at.setY(y), clamp(E, 800, 9000)); g.fx.chips(at, dir.clone().multiplyScalar(2).setY(3), 6, 0.1, 'concrete', 0.4); g.fx.roll(at, 0.2, 5, 2.2, 0.4, 'concrete', 0.5); if (name === 'lamp' || name === 'trafficlight' || name === 'floodlight') for (let i = 0; i < 7; i++) g.glow.mote(at.clone().setY(at.y + 0.2), V((Math.random() - 0.5) * 5, 2 + Math.random() * 4, (Math.random() - 0.5) * 5), 0.09, 0.01, 0.35 + Math.random() * 0.3, 0xfff0b0, 0xff9a30, 0, 0); }
  }

  // ------------------------------------------------------------------ moving air
  /** A puff of air from p (or along a direction) picks up whatever is loose and light. */
  gust(p: Vector3, r: number, along: Vector3, speed: number) {
    const l = this.lit; for (let i = 0; i < this.litN; i++) { const o = i * 8, x = l[o] - p.x, z = l[o + 2] - p.z, d = Math.hypot(x, z); if (d > r || Math.abs(l[o + 1] - p.y) > r) continue; const k = (1 - d / r) * speed * (0.5 + Math.random() * 0.6), m = d || 1; l[o + 3] += (x / m) * k + along.x * k; l[o + 4] += k * (0.45 + Math.random() * 0.35); l[o + 5] += (z / m) * k + along.z * k; l[o + 6] = 1; }
  }
  /** Loose paper that is flying now. */
  get airborne() { let n = 0; for (let i = 0; i < this.litN; i++) if (this.lit[i * 8 + 6]) n++; return n; }
  private strew(o: number) { // puts a piece down somewhere ahead of the player
    const P = this.g.player, a = Math.random() * 6.283, first = this.fresh < this.litN, d = first ? 3 + Math.random() * 25 : 20 + Math.random() * 9; this.fresh++; const x = P.pos.x + Math.cos(a) * d, z = P.pos.z + Math.sin(a) * d, l = this.lit; l[o] = x; l[o + 2] = z; l[o + 1] = this.g.ground.heightAt(x, z) + 0.03; l[o + 3] = l[o + 4] = l[o + 5] = l[o + 6] = 0; l[o + 7] = Math.random() * 6.283; return HARD.has(this.g.ground.layerAt(x, z));
  }
  private air(dt: number) {
    const l = this.lit, P = this.g.player.pos; let any = false, moved = this.g.perf.tier ? 12 : 6;
    for (let i = 0; i < this.litN; i++) {
      const o = i * 8, far = (l[o] - P.x) ** 2 + (l[o + 2] - P.z) ** 2 > 32 * 32;
      if (far) { if (moved-- <= 0) continue; const on = this.strew(o); this.m.compose(this.pv.set(l[o], l[o + 1], l[o + 2]), this.q.setFromAxisAngle(UP, l[o + 7]).multiply(FLAT), this.sv.setScalar(on ? 1 : 0)); this.litter.setMatrixAt(i, this.m); any = true; continue; }
      if (!l[o + 6] || dt <= 0) continue; any = true; const k = Math.exp(-1.5 * dt), t = this.g.time * 3 + i; // flutters down slower than it went up
      l[o + 3] = l[o + 3] * k + Math.sin(t) * 1.6 * dt; l[o + 5] = l[o + 5] * k + Math.cos(t * 0.8) * 1.6 * dt; l[o + 4] = Math.max(-1.1, l[o + 4] * k - 5 * dt); l[o] += l[o + 3] * dt; l[o + 1] += l[o + 4] * dt; l[o + 2] += l[o + 5] * dt; l[o + 7] += dt * 2.4;
      const y = this.g.ground.heightAt(l[o], l[o + 2]) + 0.03, rest = l[o + 1] <= y && l[o + 4] <= 0; if (rest) { l[o + 1] = y; l[o + 3] = l[o + 4] = l[o + 5] = l[o + 6] = 0; }
      this.q.setFromAxisAngle(UP, l[o + 7]).multiply(FLAT); if (!rest) this.q.multiply(TURN.setFromAxisAngle(SIDE, Math.sin(t * 2.3) * 1.3)); this.litter.setMatrixAt(i, this.m.compose(this.pv.set(l[o], l[o + 1], l[o + 2]), this.q, this.sv.setScalar(1)));
    }
    if (any) this.litter.instanceMatrix.needsUpdate = true;
  }

  // ------------------------------------------------------------------ frame
  update(dt: number) { this.calm -= dt;
    const { g } = this, p = g.player; this.shaken = Math.max(0, this.shaken - dt * 8);
    for (const [q, s] of this.sways) {
      if (q.gone || !q.anchored || q.held) { this.sways.delete(q); continue; }
      const on = dt > 0 ? spring(s, dt) : true; if (on) q.quat.setFromAxisAngle(this.pv.set(s.ax, 0, s.az).normalize(), Math.hypot(s.ax, s.az)).multiply(s.q); else { q.quat.copy(s.q); this.sways.delete(q); }
      q.pos.set(0, q.type.cy, 0).applyQuaternion(q.quat).add(s.at); g.props.sync(q);
    }
    // The wind of something fast going past
    const v = p.vel.length(); this.wind -= dt; if (v > 16 && this.wind <= 0) {
      this.wind = 0.1; const y = g.ground.heightAt(p.pos.x, p.pos.z), h = p.pos.y - y; if (h < 9) { const d = p.vel.clone().divideScalar(v), k = (1 - h / 9) * clamp((v - 10) / 30, 0.2, 2), at = p.pos.clone().addScaledVector(d, v * 0.06); this.shake(at, 5 + k * 4, k * 1.5, d); this.gust(at, 4 + k * 3, d.setY(0), 3 + k * 5); if (h > 1.4 && v > 24) g.fx.roll(p.pos.clone().setY(y), 0.8, 3, 4 + k * 3, 0.9 + k * 0.7, this.matAt(p.pos), 0.4); }
    }
    this.undermine(); this.air(dt); if (dt > 0) for (let i = 0; i < this.cracks.count; i++) this.cAge[i] += dt;
  }
  /** Painted cracks lie flat, so they give way to a hole: one around it keeps only its outer part, one beside it goes. */
  private fit(i: number, c: { x: number; z: number; r: number }) {
    const w = this.cPos.getW(i), d = Math.hypot(this.cPos.getX(i) - c.x, this.cPos.getZ(i) - c.z), R = c.r * 1.35; if (d > w * 0.85 + R || !this.cSpec.getY(i)) return;
    const k = (d + R) / w; if (d < w * 0.4 && k < 0.8) this.cSpec.setZ(i, Math.max(this.cSpec.getZ(i), k)); else this.cSpec.setY(i, 0); this.cSpec.needsUpdate = true;
  }
  /** What stood where a crater has just opened has nothing under it any more. */
  private undermine() {
    const c = this.g.ground.craters; if (c.length <= this.seen) { this.seen = c.length; return; }
    for (let n = 3; this.seen < c.length && n > 0; n--) { const k = c[this.seen++]; for (let i = 0; i < this.cracks.count; i++) this.fit(i, k); const y = this.g.ground.heightAt(k.x, k.z); for (const q of this.g.props.near(k, k.r)) { if (q.held || q.driven || q.pos.y - q.type.half[1] > y + 3) continue; if (q.anchored) { if (k.d > 0.3 && Math.hypot(q.pos.x - k.x, q.pos.z - k.z) < k.r * 0.72) { const d = V(q.pos.x - k.x, 0, q.pos.z - k.z).normalize(); this.g.props.loosen(q).applyTorqueImpulse({ x: -d.z * q.type.mass, y: 0, z: d.x * q.type.mass }, true); } } else this.g.props.wake(q).wakeUp(); } }
  }
}
const FLAT = new Quaternion().setFromAxisAngle(V(1, 0, 0), -Math.PI / 2), SIDE = V(1, 0, 0), TURN = new Quaternion();

/** Cracks running out from the middle, forking and thinning, with pale crushed edges near the centre. */
function crackTexture() {
  const S = 256, cv = document.createElement('canvas'); cv.width = cv.height = S; const c = cv.getContext('2d')!; let s = 7; const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const run = (x: number, y: number, a: number, l: number, w: number, deep: number) => { const pts: [number, number][] = [[x, y]]; for (let i = 0; i < l / 9; i++) { a += (r() - 0.5) * 0.85; x += Math.cos(a) * 9; y += Math.sin(a) * 9; pts.push([x, y]); if (deep && r() < 0.2) run(x, y, a + (r() < 0.5 ? -1 : 1) * (0.5 + r() * 0.6), l * 0.42, w * 0.6, deep - 1); }
    for (const [col, k] of [['rgba(255,255,255,0.34)', 2.6], ['rgba(0,0,0,1)', 1]] as const) for (let i = 1; i < pts.length; i++) { c.strokeStyle = col; c.lineWidth = Math.max(0.7, w * k * (1 - (i / pts.length) * 0.75)); c.beginPath(); c.moveTo(...pts[i - 1]); c.lineTo(...pts[i]); c.stroke(); } };
  c.lineCap = 'round'; const g = c.createRadialGradient(128, 128, 4, 128, 128, 58); g.addColorStop(0, 'rgba(255,255,255,0.3)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.fillRect(0, 0, S, S);
  for (let i = 0; i < 11; i++) { const a = (i / 11) * 6.283 + (r() - 0.5) * 0.4; run(128 + Math.cos(a) * 8, 128 + Math.sin(a) * 8, a, 62 + r() * 56, 3.4, 2); }
  for (const q of [26, 52]) for (let i = 0; i < 9; i++) if (r() < 0.7) { const a = (i / 9) * 6.283, b = a + 0.4 + r() * 0.35, d = q * (0.85 + r() * 0.3); c.strokeStyle = 'rgba(0,0,0,0.9)'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(128 + Math.cos(a) * d, 128 + Math.sin(a) * d); c.lineTo(128 + Math.cos(b) * q, 128 + Math.sin(b) * q); c.stroke(); }
  const t = new CanvasTexture(cv); t.anisotropy = 4; return t;
}
