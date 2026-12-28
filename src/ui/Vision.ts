import { BufferAttribute, BufferGeometry, Color, Mesh, NormalBlending, Quaternion, ShaderMaterial, Vector3, Vector4, type FogExp2, type PerspectiveCamera } from 'three';
import { OVERLAY } from '../render/Pipeline';
import type { Game } from '../core/Game';
import { clamp, smooth } from '../core/util';
import { COMFORT, ComfortModel, Glide, opening, type Motion, type Opening } from '../player/Comfort';
import { G } from '../physics/PhysicsSystem';

/** A ring that starts where the picture begins to change, so the clear middle of the view costs nothing. */
function ring(n = 56) {
  const g = new BufferGeometry(), p = new Float32Array((n + 1) * 6), ix: number[] = []; for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI * 2; for (let k = 0; k < 2; k++) p.set([Math.cos(a), Math.sin(a), k], (i * 2 + k) * 3); if (i < n) ix.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3); }
  g.setAttribute('position', new BufferAttribute(p, 3)); g.setIndex(ix); return g;
}
/**
 * Every point is a direction from the head, not a place, so both eyes see each shade in the same direction and there is
 * no second edge, whatever the lenses and their angles are. ext is how far the lenses reach: left, right, down, up.
 */
const VERT = `uniform vec4 ext; uniform float from, shift; varying vec2 v;
  void main(){ float r = mix(from, 5.0, position.z); v = position.xy * r; vec2 e = vec2(v.x < 0.0 ? ext.x : ext.y, v.y < 0.0 ? ext.z : ext.w); vec3 d = vec3(v * e + vec2(shift, 0.0), -1.0); gl_Position = projectionMatrix * vec4(mat3(modelViewMatrix) * d, 1.0); }`;
const NOISE = 'float grain(){ return (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 160.0; }';

/** What lies over the whole view: the soft edges that keep fast travel comfortable, the sting of a blow, the surge of a change and passing out. */
export class Vision {
  readonly model = new ComfortModel(); readonly now: Opening = { open: 1.25, feather: 0.6, alpha: 0 };
  private edge: Mesh; private tint: Mesh; private motion: Motion = { vx: 0, vy: 0, vz: 0, turn: 0, scale: 1, height: 2, side: 9, soon: 0, fight: 0, warped: false };
  private ext = new Vector4(1, 1, 1, 1); private warps = 0; private at = new Vector3(); private fight = 0; private turnN = 0; private left = 60; private right = 60;
  private hurt = new Glide(26, 3.2); private surge = new Glide(20, 3); private dark = new Glide(6, 3.4); private pulse = 0; private veil = 0; private d = new Vector3();
  constructor(private g: Game) {
    const geo = ring(), mk = (order: number, uniforms: ShaderMaterial['uniforms'], fragmentShader: string) => { const m = new Mesh(geo, new ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, blending: NormalBlending, uniforms: { ext: { value: this.ext }, from: { value: 0 }, shift: { value: 0 }, ...uniforms }, vertexShader: VERT, fragmentShader })); m.renderOrder = order; m.frustumCulled = false; m.visible = false; m.layers.set(OVERLAY); g.render.camera.add(m); return m; };
    // Under the wrist, messages and menu in drawing order, and thinned out around both fists
    this.edge = mk(15, { o: { value: new Vector3() }, tone: { value: new Color() }, grid: { value: 0 }, room: { value: g.render.camera.matrix }, hands: { value: [new Vector4(), new Vector4(), new Vector4(), new Vector4()] } },
      `uniform vec3 o, tone; uniform float grid, shift; uniform vec4 ext, hands[4]; uniform mat4 room; varying vec2 v; ${NOISE}
      void main(){ float r = length(v), k = smoothstep(o.x, o.x + o.y, r) * o.z; k *= 1.0 - 0.4 * smoothstep(0.25, 1.0, -v.y / max(r, 0.01));
        vec3 d = normalize(vec3(v * vec2(v.x < 0.0 ? ext.x : ext.y, v.y < 0.0 ? ext.z : ext.w) + vec2(shift, 0.0), -1.0));
        for (int i = 0; i < 4; i++) k *= smoothstep(hands[i].w * 0.95, hands[i].w * 2.1, acos(clamp(dot(d, hands[i].xyz), -1.0, 1.0)));
        vec3 c = tone; if (grid > 0.0) { vec3 q = mat3(room) * d; vec2 a = vec2(atan(q.x, -q.z), asin(clamp(q.y, -1.0, 1.0))) * 3.8197, f = abs(fract(a) - 0.5), w = fwidth(a); w.x = min(w.x, 0.2); float l = max(smoothstep(0.5 - w.x * 1.6, 0.5, f.x), smoothstep(0.5 - w.y * 1.6, 0.5, f.y)); c += l * grid * 0.35 * tone + l * grid * 0.05; }
        k += k > 0.01 ? grain() : 0.0; if (k < 0.004) discard; gl_FragColor = vec4(c, k); }`);
    this.tint = mk(50, { hurt: { value: 0 }, surge: { value: 0 }, dark: { value: 0 } },
      `uniform float hurt, surge, dark; varying vec2 v; ${NOISE} void main(){ float r = length(v), h = smoothstep(0.45, 1.35, r), a = hurt * h * 0.42, b = surge * h * 0.34, k = max(a, b); vec3 c = mix(vec3(1.0, 0.6, 0.28), vec3(0.5, 0.03, 0.01), a / max(a + b, 0.001)); float n = clamp(dark * (1.0 + 0.5 * smoothstep(0.1, 1.2, r) * (1.0 - dark)), 0.0, 1.0); float all = 1.0 - (1.0 - k) * (1.0 - n); c = mix(c, vec3(0.02, 0.008, 0.01), n / max(all, 0.001)); k = all; k += k > 0.01 && k < 0.99 ? grain() : 0.0; if (k < 0.004) discard; gl_FragColor = vec4(c, k); }`);
    g.bus.on('transformPulse', (e) => (this.pulse = Math.min(1, 0.45 + e.strength * 0.3))); for (const k of ['punchHit', 'enemyHit', 'playerHurt'] as const) g.bus.on(k, () => (this.fight = 1));
  }
  /** Reaches of the real lenses, both eyes together, seen from the head. */
  private lenses() {
    const { renderer, camera } = this.g.render, xr = this.g.vr.active ? renderer.xr.getCamera().cameras : [], e = this.ext; let l = 0, r = 0, b = 0, t = 0;
    for (const c of xr.length ? xr : [camera as PerspectiveCamera]) { const m = c.projectionMatrix.elements; if (!m[0] || !m[5]) continue; l = Math.max(l, (1 - m[8]) / m[0]); r = Math.max(r, (1 + m[8]) / m[0]); b = Math.max(b, (1 - m[9]) / m[5]); t = Math.max(t, (1 + m[9]) / m[5]); }
    if (l > 0) e.set(l, r, b, t);
  }
  /** One ray every third frame, in turn: the floor, and what slides past on either side. */
  private feel() {
    const { player: p, phys } = this.g, n = (this.turnN = (this.turnN + 1) % 9), m = this.motion, hs = Math.hypot(p.vel.x, p.vel.z);
    if (n === 0) { const h = phys.ray(p.eye, this.d.set(0, -1, 0), 90, G.STATIC); m.height = h ? h.t : 90; }
    else if (n === 3 || n === 6) { const s = n === 3 ? 1 : -1; let t = 60; if (hs > 1) { this.d.set((-p.vel.z / hs) * s + (p.vel.x / hs) * 0.5, 0, (p.vel.x / hs) * s + (p.vel.z / hs) * 0.5).normalize(); t = phys.ray(p.eye, this.d, 14, G.STATIC)?.t ?? 60; } if (n === 3) this.left = t; else this.right = t; m.side = Math.min(this.left, this.right); }
  }
  update(raw: number) {
    const { g } = this, { player: p, vr, scaling: s, jump } = g, S = s.rigScale, m = this.motion, style = COMFORT[g.settings.v.comfort]; this.lenses();
    const warp = p.warps !== this.warps; this.warps = p.warps; const far = warp ? p.eye.distanceTo(this.at) : 0; this.at.copy(p.eye);
    if (vr.active && far > 40) this.veil = 1; this.veil = Math.max(0, this.veil - raw / 0.5); // arriving somewhere else opens like an eye
    this.fight = Math.max(0, this.fight - raw / 3);
    if (vr.active && style.max > 0) {
      this.feel(); const fall = -p.vel.y, land = fall > 8 && !g.powers.flying ? 1 - smooth(0.12, 0.5, (m.height - (p.eye.y - p.pos.y)) / fall) : 0;
      m.vx = p.vel.x; m.vy = p.grounded ? 0 : p.vel.y; m.vz = p.vel.z; m.turn = p.turnRate; m.scale = S; m.soon = Math.max(jump.charge * 0.8, land); m.fight = clamp(this.fight * 1.5, 0, 1); m.warped = warp; this.model.update(m, raw);
    } else this.model.reset();
    opening(this.model.k, style, this.now); const u = (this.edge.material as ShaderMaterial).uniforms, o = this.now; this.edge.visible = this.model.k > 0.01;
    if (this.edge.visible) {
      u.o.value.set(o.open, o.feather, o.alpha); u.from.value = Math.max(0.2, o.open * 0.98); u.shift.value = this.model.lean * 0.1; u.grid.value = style.grid * this.model.k; u.room.value = g.render.camera.matrix;
      const f = (g.render.scene.fog as FogExp2 | null)?.color; if (f) u.tone.value.copy(f).multiplyScalar(0.16).convertLinearToSRGB(); // a dimmer piece of today's haze, never black
      for (let i = 0; i < 2; i++) { const h = p.hands[i], back = this.d.set(0, 0, 0.17).multiplyScalar(S).applyQuaternion(h.quat); this.hand(u.hands.value[i * 2], h.world, 0.1 * S, h.tracked); this.hand(u.hands.value[i * 2 + 1], back.add(h.world), 0.09 * S, h.tracked); }
    }
    this.pulse = Math.max(0, this.pulse - raw * 2.4); const t = (this.tint.material as ShaderMaterial).uniforms, w = Math.max(p.downed > 0 ? smooth(2.6, 1.5, p.downed) : 0, 0);
    t.hurt.value = this.hurt.to(p.hurtFlash, raw); t.surge.value = this.surge.to(this.pulse, raw); t.dark.value = Math.max(this.dark.to(w, raw), smooth(0, 1, this.veil) * 0.96);
    this.tint.visible = t.hurt.value > 0.004 || t.surge.value > 0.004 || t.dark.value > 0.004; t.from.value = t.dark.value > 0.004 ? 0 : 0.44;
  }
  /** Direction and angular size of something held up in front of the head. */
  private hand(out: Vector4, at: Vector3, r: number, seen: boolean) { const { player: p } = this.g, d = this.q.copy(at).sub(p.eye), l = Math.max(d.length(), r); d.divideScalar(l).applyQuaternion(this.inv.copy(p.headQuat).invert()); out.set(d.x, d.y, d.z, seen ? Math.asin(Math.min(0.9, r / l)) : 0.001); }
  private q = new Vector3(); private inv = new Quaternion();
}
