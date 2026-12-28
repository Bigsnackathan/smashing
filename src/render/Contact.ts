import { DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, Matrix4, PlaneGeometry, Quaternion, ShaderMaterial, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { UP, V, clamp } from '../core/util';
import { low, type Prop } from '../city/PropSystem';

const MAX = 64;
/** How dark the ground gets under something `up` metres above it whose own size is `size`: gone at about twice its size. */
export const pressed = (up: number, size: number) => clamp(1 - up / (size * 2.2), 0, 1) ** 1.5;

/**
 * The soft dark where things meet the ground: under the hero's soles, cars and people. The sun's shadow map is too coarse for it
 * and there is none at all in the shade, so without this everybody hovers. One draw call for the lot.
 */
export class Contact {
  readonly mesh: InstancedMesh; private a = new Float32Array(MAX * 2); private n = 0; private tick = 0; private cars: Prop[] = []; private m = new Matrix4(); private q = new Quaternion(); private t = new Quaternion(); private s = V(); private up = V(); private at = V();
  constructor(private g: Game) {
    const geo = new PlaneGeometry(2, 2).rotateX(-Math.PI / 2); geo.setAttribute('aD', new InstancedBufferAttribute(this.a, 2).setUsage(DynamicDrawUsage));
    this.mesh = new InstancedMesh(geo, new ShaderMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
      vertexShader: 'attribute vec2 aD; varying vec2 d, p; void main(){ d = aD; p = position.xz; gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec2 d, p; void main(){ vec2 q = max(abs(p) - d.y, 0.0) / (1.0 - d.y); float r = max(0.0, 1.0 - dot(q, q)); r *= r * d.x; gl_FragColor = HDR ? vec4(0.0, 0.0, 0.0, 1.0 - pow(1.0 - r, 2.2)) : vec4(0.012, 0.014, 0.022, r); }' }), MAX);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 1; this.mesh.instanceMatrix.setUsage(DynamicDrawUsage); g.render.extras.add(this.mesh);
  }
  /** box 0 is a blob, towards 1 a box with soft edges. */
  private add(p: Vector3, yaw: number, w: number, l: number, dark: number, box = 0) {
    if (this.n >= MAX || dark < 0.02) return; const G = this.g.ground, e = 0.7, y = G.heightAt(p.x, p.z);
    this.up.set(G.heightAt(p.x - e, p.z) - G.heightAt(p.x + e, p.z), 2 * e, G.heightAt(p.x, p.z - e) - G.heightAt(p.x, p.z + e)).normalize(); this.q.setFromUnitVectors(UP, this.up).multiply(this.t.setFromAxisAngle(UP, yaw));
    this.a[this.n * 2] = dark; this.a[this.n * 2 + 1] = box; this.mesh.setMatrixAt(this.n++, this.m.compose(this.at.set(p.x, y + 0.035, p.z), this.q, this.s.set(w, 1, l)));
  }
  update(raw: number) {
    this.n = 0; const { g } = this, p = g.player, S = g.scaling.scale, wide = 0.42 + g.scaling.power * 0.1, h = (q: Vector3) => q.y - g.ground.heightAt(q.x, q.z);
    const up = h(p.pos); if (up < 9 * S) { // from a leap, the growing spot under him shows where he comes down
      this.add(p.pos, p.yaw, wide * S * (1 + up * 0.12), wide * S * (1 + up * 0.12), 0.5 * clamp(1 - up / (9 * S), 0, 1) ** 1.5);
      for (const f of g.avatar.solesAt()) this.add(f, p.yaw, 0.13 * S * (1 + g.scaling.power * 0.12), 0.24 * S, 0.62 * pressed(Math.max(0, h(f) - 0.1 * S), 0.16 * S));
    }
    if ((this.tick -= raw) < 0) { this.tick = 0.3; this.cars.length = 0; for (const c of g.props.near(p.pos, 48)) if ((c.type.vehicle || (c.type.mass > 900 && !c.type.round) || (!g.perf.tier && low(c.type))) && c.name !== 'helicopter' && c.name !== 'rotor' && c.name !== 'turret') this.cars.push(c); this.cars.sort((a, b) => a.pos.distanceToSquared(p.pos) - b.pos.distanceToSquared(p.pos)); this.cars.length = Math.min(this.cars.length, 26); }
    for (const c of this.cars) { if (c.gone) continue; const [x, y, z] = c.type.half, q = c.quat, top = 1 - 2 * (q.x * q.x + q.z * q.z); if (Math.abs(top) < 0.8) continue; const l = h(c.pos) - y; if (l < 2.5) this.add(c.pos, Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.x * q.x)), x * 1.42, z * 1.2, 0.85 * pressed(Math.max(0, l), 1), 0.55); }
    for (const n of g.combat.npcs) { if (n.ragdoll || n.gone || n.pos.distanceToSquared(p.pos) > 900) continue; const l = h(n.pos); if (l < 2) this.add(n.pos, 0, 0.4 * n.scale, 0.4 * n.scale, 0.5 * pressed(Math.max(0, l), 0.5)); }
    this.mesh.count = this.n; this.mesh.instanceMatrix.needsUpdate = true; this.mesh.geometry.attributes.aD.needsUpdate = true;
  }
}
