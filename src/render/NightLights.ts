import { AdditiveBlending, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, Matrix4, PlaneGeometry, Quaternion, ShaderMaterial, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { UP, V } from '../core/util';
import { uHaze, uSky } from './Film';
import { Contact } from './Contact';
import { Flashes, type LampSpot } from './Flashes';
import { Motes } from './Motes';
import { Grass } from './Grass';

const MAX = 150;
/** All light that is not the sun's: owns the flashes, contact shadows and airborne specks. Itself it draws pools of light under street lamps and ahead of cars, and the soft halo around each lamp. All of it is one draw call, and nothing by day. */
export class NightLights {
  readonly mesh: InstancedMesh; private col = new Float32Array(MAX * 4); private timer = 0; private lamps: { at: Vector3; q: Quaternion }[] = []; private m = new Matrix4(); private s = V(); private q = new Quaternion(); private n = 0;
  readonly flashes: Flashes; readonly contact: Contact; readonly motes: Motes; readonly grass: Grass; readonly meadow: Grass; private spots: LampSpot[] = [];
  constructor(private g: Game) {
    const geo = new PlaneGeometry(2, 2).rotateX(-Math.PI / 2); geo.setAttribute('aC', new InstancedBufferAttribute(this.col, 4).setUsage(DynamicDrawUsage));
    this.mesh = new InstancedMesh(geo, new ShaderMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
      vertexShader: 'attribute vec4 aC; varying vec4 c; varying vec2 p; void main(){ c = aC; p = position.xz; vec4 w; if (aC.a > 0.5) { vec4 o = viewMatrix * vec4(instanceMatrix[3].xyz, 1.0); o.xy += p * instanceMatrix[0].x * length(viewMatrix[0].xyz); w = o; } else w = viewMatrix * instanceMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * w; }',
      fragmentShader: 'varying vec4 c; varying vec2 p; void main(){ float r = max(0.0, 1.0 - dot(p, p)); vec3 k = HDR ? c.rgb * c.rgb * (c.a > 0.5 ? 3.0 : 0.5) : c.rgb; gl_FragColor = vec4(k * (c.a > 0.5 ? pow(r, 5.0) : r * r * r), 1.0); }' }), MAX);
    this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.instanceMatrix.setUsage(DynamicDrawUsage); g.render.scene.add(this.mesh);
    this.flashes = new Flashes(g); this.contact = new Contact(g); this.motes = new Motes(g, g.perf.tier ? 420 : 220); this.grass = new Grass(g, g.perf.tier ? 4200 : 2100); this.meadow = new Grass(g, g.perf.tier ? 3600 : 1500, 38, 3);
  }
  private add(at: Vector3, q: Quaternion, w: number, l: number, r: number, g: number, b: number, halo = 0) { if (this.n >= MAX) return; const o = this.n * 4; this.col[o] = r; this.col[o + 1] = g; this.col[o + 2] = b; this.col[o + 3] = halo; this.mesh.setMatrixAt(this.n++, this.m.compose(at, q, this.s.set(w, 1, l))); }
  update(raw: number) {
    const k = Math.max(0, (uSky[3] - 0.3) / 0.7); this.pools(raw, k); this.flashes.update(raw, this.spots, k); this.contact.update(raw); this.grass.update(raw); this.meadow.update(raw); this.motes.update(raw * this.g.slowmo.world, raw, this.flashes.air, uHaze[3], uSky[3]);
  }
  private pools(raw: number, k: number) {
    this.mesh.visible = k > 0.01; if (!this.mesh.visible) { this.spots.length = 0; return; } const { g } = this, q = g.perf.tier ? 0.5 : 0.85, P = g.player.pos;
    if ((this.timer -= raw) < 0) {
      this.timer = 0.4; this.lamps.length = 0; for (const p of g.props.near(P, g.perf.tier ? 150 : 105)) if (p.name === 'lamp' && p.anchored) this.lamps.push({ at: p.pos, q: p.quat }); this.lamps.sort((a, b) => a.at.distanceToSquared(P) - b.at.distanceToSquared(P)); this.lamps.length = Math.min(this.lamps.length, g.perf.tier ? 50 : 34);
    }
    this.n = 0; let sp = 0; for (const l of this.lamps) {
      const head = V(0, 2.75, -1.6).applyQuaternion(l.q).add(l.at), y = g.ground.heightAt(head.x, head.z); if (Math.abs(head.y - y) > 8) continue; const o = (this.spots[sp++] ??= { x: 0, y: 0, z: 0, d: 0 }); o.x = head.x; o.y = head.y - 0.35; o.z = head.z; o.d = Math.hypot(head.x - P.x, head.z - P.z);
      const e = 2, n = V(g.ground.heightAt(head.x - e, head.z) - g.ground.heightAt(head.x + e, head.z), 2 * e, g.ground.heightAt(head.x, head.z - e) - g.ground.heightAt(head.x, head.z + e)).normalize();
      this.add(V(head.x, y + 0.07, head.z), this.q.setFromUnitVectors(UP, n), 10, 10, 0.52 * k * q, 0.34 * k * q, 0.17 * k * q); this.add(head, l.q, 1.5, 1.5, 0.75 * k, 0.5 * k, 0.24 * k, 1);
    }
    this.spots.length = sp; this.spots.sort((a, b) => a.d - b.d);
    for (const c of g.traffic.cars) { const p = c.prop; if (p.gone || !p.driven || p.pos.distanceToSquared(P) > 8100) continue; const f = V(0, 0, -1).applyQuaternion(p.quat); if (Math.abs(f.y) > 0.25) continue; const y = p.pos.y - p.type.cy; this.add(V(p.pos.x + f.x * 9, y + 0.06, p.pos.z + f.z * 9), p.quat, 2.7, 6.5, 0.24 * k, 0.22 * k, 0.17 * k); this.add(V(p.pos.x + f.x * (p.type.half[2] + 0.1), y + 0.75, p.pos.z + f.z * (p.type.half[2] + 0.1)), p.quat, 1.1, 1.1, 0.5 * k, 0.46 * k, 0.36 * k, 1); }
    this.mesh.count = this.n; this.mesh.instanceMatrix.needsUpdate = true; this.mesh.geometry.attributes.aC.needsUpdate = true;
  }
}
