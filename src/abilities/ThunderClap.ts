import { AdditiveBlending, Color, DoubleSide, Group, Mesh, Quaternion, ShaderMaterial, SphereGeometry, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V, clamp, lerp } from '../core/util';
import { G } from '../physics/PhysicsSystem';

/** Closing speed of two real hands, in metres per second: a lazy clap, and about the fastest an arm can manage. */
export const SLOWEST = 1.7, FASTEST = 8.5;
/** 0..1: how hard a clap of this closing speed is. Rises faster than speed does, so a real swing pays off. */
export const clapForce = (speed: number) => clamp((speed - SLOWEST) / (FASTEST - SLOWEST), 0, 1) ** 1.35;
export interface ClapPower { reach: number; energy: number; glass: number; push: number; cone: number }
/** What a clap does for a body of the given power (0..2) at the given force (0..1). */
export function clapPower(power: number, k: number, punch: number): ClapPower {
  return { reach: power < 0.5 ? 4 + k * 4 : (8 + power * 5) + k * (20 + power * 32), energy: power < 0.5 ? 0 : punch * (0.35 + 26 * k ** 2), glass: power < 0.5 ? 0 : 6 + power * 5 + k * 18 * power, push: power < 0.5 ? 0.6 + k * 2 : 4 + power * 3 + k * (10 + power * 11), cone: lerp(0.8, 0.52, k) };
}

/**
 * How fast a clap sends off a thing of this weight, along the ground and upwards: near ones faster than far ones, light ones faster than
 * heavy ones. A wave of air cannot be caught by a lorry the way it is by a bin, but a lorry has a side like a sail, so weight counts less than in a blow.
 */
export function clapThrow(push: number, mass: number, fade: number, k: number) {
  const v = push * 0.62 * (0.45 + 0.6 * clamp(fade, 0, 1)) * clamp((1350 / mass) ** 0.36, 0.3, 1.4); return { out: v, up: Math.min(13, v * (0.24 + 0.2 * k)) };
}

interface Ray { t: number; at: Vector3; dir: Vector3; left: number }
interface Wave { o: Vector3; d: Vector3; k: number; w: ClapPower; r: number; speed: number; rays: Ray[]; seen: Set<unknown>; mesh: Mesh; furrow: number; glassAt: number }

/**
 * Two palms, one shock front. The harder the hands meet, the further the front travels and the more it tears out of
 * everything it crosses: glass first, then people and cars, then the walls themselves, one block after another.
 */
export class ThunderClap {
  readonly waves: Wave[] = []; private pool: Mesh[] = []; readonly group = new Group();
  private cool = 0; private hist: { t: number; v: number }[] = []; private t = 0; private apart = true;
  /** Last clap, for the HUD and the tests. */
  last = { speed: 0, k: 0, reach: 0 }; private hits: { at: Vector3; d: Vector3; E: number }[] = [];

  constructor(private g: Game) {
    const geo = new SphereGeometry(1, 40, 14, 0, Math.PI * 2, 0, 1.05).rotateX(-Math.PI / 2);
    for (let i = 0; i < 6; i++) {
      const m = new Mesh(geo, new ShaderMaterial({ transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending, uniforms: { a: { value: 0 }, t: { value: 0 }, c: { value: new Color(0.86, 0.95, 1) } },
        vertexShader: 'varying vec3 n; varying vec3 e; varying vec3 q; void main(){ q = position; vec4 w = modelMatrix * vec4(position,1.0); n = normalize(mat3(modelMatrix) * normal); e = normalize(cameraPosition - w.xyz); gl_Position = projectionMatrix * viewMatrix * w; }',
        fragmentShader: `uniform float a; uniform float t; uniform vec3 c; varying vec3 n; varying vec3 e; varying vec3 q;
          void main(){ float rim = pow(1.0 - abs(dot(normalize(n), normalize(e))), 2.2), edge = smoothstep(0.5, 0.62, -q.z) , an = atan(q.y, q.x);
          float streak = 0.72 + 0.28 * sin(an * 23.0 + t * 9.0) * sin(an * 11.0 - t * 5.0), lip = smoothstep(0.75, 0.55, -q.z);
          float al = (rim * 0.9 + lip * 0.55) * edge * streak * a; if (al < 0.004) discard; gl_FragColor = HDR ? vec4(c * c * (al * 0.35 + al * al * 2.2), 1.0) : vec4(c * al, al); }` }));
      m.visible = false; m.frustumCulled = false; m.renderOrder = 6; this.pool.push(m); this.group.add(m);
    }
    g.render.scene.add(this.group);
  }

  /** Watches the real hands. The clap goes off when they meet, sized by the fastest closing speed just before. */
  detect(raw: number) {
    const { player: p, scaling: s, interact } = this.g, a = p.hands[0], b = p.hands[1]; this.cool -= raw; this.t += raw;
    if (!a.tracked || !b.tracked || p.downed > 0 || interact.held(0) || interact.held(1)) { this.hist.length = 0; return; }
    const gap = b.world.clone().sub(a.world), d = gap.length(), close = d > 1e-3 ? a.relVel.clone().sub(b.relVel).dot(gap.divideScalar(d)) / s.rigScale : 0;
    this.hist.push({ t: this.t, v: close }); while (this.hist.length && this.t - this.hist[0].t > 0.14) this.hist.shift();
    if (d > 0.34 * s.rigScale) this.apart = true;
    if (!this.apart || this.cool > 0 || d > 0.23 * s.rigScale) return;
    const top = this.hist.map((h) => h.v).sort((x, y) => y - x), peak = top.length > 2 ? (top[0] + top[1]) / 2 : top[0] ?? 0;
    this.apart = false; if (peak < SLOWEST) return;
    this.fire(a.world.clone().add(b.world).multiplyScalar(0.5), p.gaze, peak);
  }

  fire(at: Vector3, gaze: Vector3, speed: number) {
    const { scaling: s, player: p, bus } = this.g, k = clapForce(speed), w = clapPower(s.power, k, s.punchEnergy * this.g.transform.rageBoost), d = gaze.clone(); d.y = clamp(d.y, -0.45, 0.8); d.normalize();
    this.cool = 0.35 + k * 0.4; this.last = { speed, k, reach: w.reach }; bus.emit('clap', { p: at.clone(), k: s.power < 0.5 ? 0 : 0.15 + k * 0.85 });
    if (s.power < 0.5) this.g.haptics.pulse('both', 0.4, 50); this.g.transform.addRage(0.02 + k * 0.05);
    const mesh = this.pool.find((m) => !m.visible) ?? this.pool[0]; const wave: Wave = { o: at.clone(), d, k, w, r: 0.2, speed: 55 + k * 95, rays: [], seen: new Set(), mesh, furrow: 4 + s.scale * 2, glassAt: 0 };
    this.waves.push(wave); if (this.waves.length > 5) this.end(this.waves.shift()!);
    mesh.visible = true; mesh.quaternion.setFromUnitVectors(V(0, 0, -1), d);
    if (s.power < 0.5) { this.g.combat.alarm(at, 10 + k * 14); return; }
    this.g.shock(at, 8 + s.power * 4 + k * 12, 1.6 + s.power + k * 4, 'clap', true); p.shake = Math.min(2.2, p.shake + 0.4 + k * 1.8); if (k > 0.35) this.g.combat.awe(at, w.reach * 0.8, k * 0.95); for (const i of [0, 1]) this.g.haptics.blow(i, 0.5 + k * 1.1, 'concrete');
    // Everything loose at arm's length goes first
    this.g.fx.dust(at.clone().addScaledVector(d, 1), 5, 0.8 + k * 1.4, d.clone().multiplyScalar(3), 'glass', 0xc4c9cc, 0.22);
    const side = V(-d.z, 0, d.x).normalize(), up = side.clone().cross(d).normalize(), nY = 3 + Math.round(k * 4), spread = 0.26 + k * 0.3;
    for (const e of [-0.05, 0.13, ...(k > 0.4 ? [0.33] : [])]) for (let i = 0; i < nY; i++) { const a = nY > 1 ? (i / (nY - 1)) * 2 - 1 : 0; this.cast(wave, at, d.clone().addScaledVector(side, a * spread).addScaledVector(up, e).normalize(), 0, 1 + Math.round(k * 2)); }
    // The road splits open under a hard one
    if (k > 0.5) { const y = this.g.ground.heightAt(p.pos.x, p.pos.z); if (p.pos.y - y < 1.5) for (const q of [0, ...(k > 0.8 ? [0.35, -0.35] : [])]) this.g.ground.fissure(p.pos.clone().setY(y), V(d.x, 0, d.z).normalize().addScaledVector(side, q), w.reach * 0.55, 0.7 + s.power * 0.5 * k); }
  }
  /** A narrower wave thrown by a charged fist. */
  gust(at: Vector3, dir: Vector3, k: number, skip?: unknown) {
    const { scaling: s } = this.g, w = clapPower(s.power, k, s.punchEnergy), mesh = this.pool.find((m) => !m.visible) ?? this.pool[0]; w.cone = 0.86; w.reach *= 0.9; const wave: Wave = { o: at, d: dir.clone(), k, w, r: 0.2, speed: 95, rays: [], seen: new Set(skip ? [skip] : []), mesh, furrow: 4, glassAt: 0 };
    this.waves.push(wave); if (this.waves.length > 5) this.end(this.waves.shift()!); mesh.visible = true; mesh.quaternion.setFromUnitVectors(V(0, 0, -1), dir); this.g.bus.emit('clap', { p: at.clone(), k: 0.35 + k * 0.4 });
    for (const e of [-0.1, 0, 0.1]) this.cast(wave, at, dir.clone().applyAxisAngle(V(0, 1, 0), e), 0, 2);
  }
  private cast(w: Wave, from: Vector3, dir: Vector3, base: number, left: number) {
    const h = this.g.phys.ray(from, dir, w.w.reach - base, G.STATIC); if (!h?.owner || (h.owner.type !== 'structure' && h.owner.type !== 'landmark')) return;
    w.rays.push({ t: base + h.t, at: from.clone().addScaledVector(dir, h.t), dir, left });
  }
  private end(w: Wave) { w.mesh.visible = false; }

  update(dt: number) {
    const { g } = this, pow = g.scaling.power;
    for (let i = this.waves.length - 1; i >= 0; i--) {
      const w = this.waves[i], r0 = w.r, { reach, cone } = w.w; w.r = Math.min(reach, w.r + w.speed * dt); const fade = 1 - w.r / reach;
      w.mesh.position.copy(w.o); w.mesh.scale.setScalar(w.r); const u = (w.mesh.material as ShaderMaterial).uniforms; u.a.value = (pow < 0.5 ? 0.12 : 0.3 + w.k * 0.6) * Math.sqrt(fade); u.t.value = this.t; u.c.value.setHex(g.powers.def.hot);
      const inside = (p: Vector3) => { const x = p.x - w.o.x, y = p.y - w.o.y, z = p.z - w.o.z, l = Math.hypot(x, y, z); return l < w.r + 1 && l > r0 - 3 && (l < 2.5 + g.scaling.scale * 2 || (x * w.d.x + y * w.d.y + z * w.d.z) / l > cone) ? l : -1; };
      const out = (p: Vector3) => p.clone().sub(w.o).normalize().lerp(w.d, 0.55).normalize();
      for (const n of g.combat.npcs) { if (w.seen.has(n)) continue; const l = inside(n.pose.p[1]); if (l < 0) continue; w.seen.add(n); if (pow < 0.5) { if (w.k > 0.3) g.combat.struck(n, out(n.pos), w.w.push, n.pose.p[1], true); continue; } const v = out(n.pos); v.y = Math.max(v.y, 0.22 + w.k * 0.2); g.combat.struck(n, v, w.w.push * (0.45 + 0.75 * fade), n.pose.p[1], true); }
      if (pow > 0.5) {
        for (const p of g.props.near(w.o, w.r + 2)) {
          if (w.seen.has(p) || p.held) continue; const l = inside(p.pos); if (l < 0) continue; w.seen.add(p);
          const v = out(p.pos), dv = w.w.push * (0.35 + 0.85 * fade) * clamp((1100 * (0.4 + pow)) / p.type.mass, 0.1, 1.15), e = 0.5 * p.type.mass * dv * dv; if (p.anchored && e * 3 < p.type.anchor) continue;
          v.y = Math.max(v.y, 0.18 + w.k * 0.25); g.props.hit(p, p.pos.clone().addScaledVector(v, -Math.min(p.type.half[0], 1)), v, e * 1.7, true, false);
          const s = clapThrow(w.w.push, p.type.mass, fade, w.k); g.props.shove(p, v.setY(0).normalize().multiplyScalar(s.out).setY(s.up).normalize(), Math.hypot(s.out, s.up));
        }
        g.military.clap(inside, w.d, w.w.push, w.seen);
        if (w.r - w.glassAt > 5) { w.glassAt = w.r; const c = w.o.clone().addScaledVector(w.d, w.r); g.destruct.shatterGlass(c, Math.min(w.w.glass, 4 + w.r * 0.7), g.perf.tier ? 10 + w.k * 26 : 5 + w.k * 9); const gy = g.ground.heightAt(c.x, c.z); if (Math.abs(c.y - gy) < 14 + w.r * 0.4) for (const q of [-0.5, 0, 0.5]) g.fx.dust(V(c.x - w.d.z * q * w.r, gy + 0.4, c.z + w.d.x * q * w.r), 1, 1.6 + w.k * 2.6, w.d.clone().multiplyScalar(1.4).setY(0.25), 'asphalt'); }
        for (let j = w.rays.length - 1; j >= 0; j--) { const q = w.rays[j]; if (q.t > w.r) continue; w.rays.splice(j, 1); this.hits.push({ at: q.at, d: q.dir, E: w.w.energy * (g.perf.tier ? 1 : 0.35) * (0.3 + 0.7 * (1 - q.t / reach)) }); if (q.left > 0) this.cast(w, q.at.clone().addScaledVector(q.dir, 1.5), q.dir, q.t + 1.5, q.left - 1); }
      }
      if (w.r >= reach) { this.end(w); this.waves.splice(i, 1); }
    }
    // Walls are the expensive part, so a big clap spends a few frames on them
    for (let n = 0; n < (g.perf.tier ? 3 : 1) && this.hits.length; n++) { const h = this.hits.shift()!; g.destruct.strike(h.at, h.d, h.E, true); g.bus.emit('impact', { p: h.at, energy: h.E * 0.3, material: 'concrete', byPlayer: true }); }
  }
}
void Quaternion;
