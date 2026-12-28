import { AdditiveBlending, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, ShaderMaterial, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V, damp } from '../core/util';
import { SUN, uGlow } from './Film';

/**
 * Specks in the air, only when there is a reason for them: dust hanging after a collapse, bright where you look towards the sun,
 * and embers over a fire. They live on the graphics chip, so they cost one draw call while shown and nothing otherwise.
 */
export class Motes {
  readonly mesh: Mesh; private u; private dust = 0; private ember = 0;
  constructor(private g: Game, count: number) {
    const q = new PlaneGeometry(1, 1), geo = new InstancedBufferGeometry(), seed = new Float32Array(count * 4); for (let i = 0; i < seed.length; i++) seed[i] = Math.random(); geo.index = q.index; geo.setAttribute('position', q.attributes.position); geo.setAttribute('aS', new InstancedBufferAttribute(seed, 4)); geo.instanceCount = count;
    const m = new ShaderMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, uniforms: { t: { value: 0 }, eye: { value: V() }, k: { value: V() }, sun: { value: new Vector3() }, tint: { value: V() } },
      vertexShader: `attribute vec4 aS; uniform float t; uniform vec3 eye, k, sun, tint; varying vec2 p; varying vec3 c;
        void main(){ float hot = step(1.0 - k.y, aS.w); vec3 b = vec3(18.0, 11.0, 18.0), v = mix(vec3(0.35, -0.12, 0.22), vec3(0.6, 1.9 + aS.x, 0.4), hot);
          vec3 w = aS.xyz * b + v * t + vec3(sin(t * 0.7 + aS.x * 40.0), sin(t * 0.5 + aS.y * 40.0), cos(t * 0.6 + aS.z * 40.0)) * mix(0.35, 0.8, hot); w = eye + mod(w - eye, b) - b * 0.5;
          vec3 d = w - eye; float l = length(d), s = max(dot(d / l, sun), 0.0), near = smoothstep(0.7, 2.2, l) * smoothstep(9.0, 6.0, l);
          c = hot > 0.5 ? vec3(1.6, 0.55, 0.12) * (0.6 + 0.4 * sin(t * 5.0 + aS.y * 60.0)) * near : tint * (0.10 + 1.1 * pow(s, 3.0)) * near * step(aS.w, k.x);
          vec4 o = viewMatrix * vec4(w, 1.0); p = position.xy * 2.0; o.xy += position.xy * (0.012 + 0.02 * aS.y + 0.0035 * l) * length(viewMatrix[0].xyz); gl_Position = projectionMatrix * o; }`,
      fragmentShader: 'varying vec2 p; varying vec3 c; void main(){ float r = max(0.0, 1.0 - dot(p, p)); gl_FragColor = vec4(c * r * r * (HDR ? 1.0 + 5.0 * step(c.b * 4.0, c.r) : 1.0), 1.0); }' });
    this.u = m.uniforms; this.mesh = new Mesh(geo, m); this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 6; g.render.extras.add(this.mesh);
  }
  /** air: dust in it, 0 to 1. dt runs with the world, so slow motion holds the specks still. */
  update(dt: number, raw: number, air: number, wet: number, night: number) {
    let fire = 0; const P = this.g.player.pos; for (const f of this.g.powers.fire.fires) if (f.p.distanceToSquared(P) < 700) fire += 0.22; fire = Math.min(0.75, fire);
    this.dust += (Math.min(1, air * 2) * (1 - wet) - this.dust) * damp(1.5, raw); this.ember += (fire - this.ember) * damp(1.5, raw); this.mesh.visible = this.dust > 0.03 || this.ember > 0.03; if (!this.mesh.visible) return;
    const u = this.u; u.t.value = (u.t.value + dt) % 3600; u.eye.value.copy(this.g.player.eye); u.k.value.set(this.dust * (1 - night * 0.8), this.ember, 0); u.sun.value.copy(SUN); u.tint.value.set(uGlow[0], uGlow[1], uGlow[2]);
  }
}
