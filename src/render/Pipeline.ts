import { ClampToEdgeWrapping, HalfFloatType, LinearFilter, Mesh, NoBlending, OrthographicCamera, PerspectiveCamera, PlaneGeometry, RGBAFormat, RGBFormat, Scene, ShaderMaterial, SRGBColorSpace, UnsignedInt101111Type, Vector2, Vector4, WebGLRenderTarget, type Camera, type ShaderMaterialParameters, type WebGLRenderer } from 'three';
import { FILM } from './Film';

/** Panels, messages and tints over the view. They are drawn after grading and bloom, so they keep exactly the colours they were painted in. */
export const OVERLAY = 9;
/** What a mirror and the reflection probe get to see. */
export const SEEN = 10;
/** The hero himself: in the mirror, but not in the probe, which stands where he does. */
export const SELF = 11;

const VERT = 'varying vec2 v; void main(){ v = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
export const pass = (fragmentShader: string, uniforms: ShaderMaterialParameters['uniforms'], more: ShaderMaterialParameters = {}) => new ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: NoBlending, toneMapped: false, ...more });
/** Draws one full rectangle at a time into a picture of its own. */
export class Blit {
  private quad = new Mesh(new PlaneGeometry(2, 2)); private scene = new Scene(); private cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  constructor(readonly r: WebGLRenderer) { this.quad.frustumCulled = false; this.scene.add(this.quad); this.scene.matrixWorldAutoUpdate = false; }
  /** area: the part of the target to fill, in pixels. */
  run(m: ShaderMaterial, to: WebGLRenderTarget | null, area?: Vector4, layer = 0) {
    const { r } = this, was = r.getRenderTarget(), xr = r.xr.enabled, clear = r.autoClear, sh = r.shadowMap.needsUpdate; r.xr.enabled = false; r.autoClear = false; r.shadowMap.needsUpdate = false; this.quad.material = m;
    if (to && area) { to.viewport.copy(area); to.scissor.copy(area); to.scissorTest = true; }
    r.setRenderTarget(to, layer); r.render(this.scene, this.cam); if (to && area) { to.viewport.set(0, 0, to.width, to.height); to.scissor.copy(to.viewport); to.scissorTest = false; }
    r.xr.enabled = xr; r.autoClear = clear; r.shadowMap.needsUpdate = sh; if (was !== to) r.setRenderTarget(was);
  }
}
/** A picture that takes light of any strength. Marked so that materials drawn into it need no second program. */
export function light(w: number, h: number, o: ConstructorParameters<typeof WebGLRenderTarget>[2] = {}) {
  const t = new WebGLRenderTarget(w, h, { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, wrapS: ClampToEdgeWrapping, wrapT: ClampToEdgeWrapping, depthBuffer: false, generateMipmaps: false, ...o }); t.texture.colorSpace = SRGBColorSpace; (t as unknown as { isXRRenderTarget: boolean }).isXRRenderTarget = true; return t;
}

const EYE = `vec2 eye(vec2 p){ if (eyes < 1.5) return p; float e = floor(v.x * eyes) / eyes; return vec2(clamp(p.x, e + px.x, e + 1.0 / eyes - px.x), p.y); }`;
const LEVELS = 6;
/**
 * The scene is drawn into a picture that knows no upper limit. Its bright parts spread over six ever smaller pictures and back,
 * which is how light smears in an eye or a lens, and only then the whole goes through the colour table and onto the display.
 * In the headset both eyes lie side by side in one picture, and no light leaks from one half into the other.
 */
export class Pipeline {
  private hdr: WebGLRenderTarget; private chain: WebGLRenderTarget[] = []; private blit: Blit; private size = new Vector2(); private boxes: Vector4[] = [];
  /** How large the scene is drawn compared to the display. Falls before anything else when frames run late. */
  scale = 1;
  /** Bloom: how much of the light smears, and how bright it has to be. */
  readonly look = { strength: 0.085, knee: 1.1 }; /** Extra smear while something enormous happens, 0 to 1. */ surge = 0;
  private eyes = { value: 1 }; private grain = { value: 0 };
  private bright = pass(`varying vec2 v; uniform sampler2D map; uniform vec2 px; uniform float eyes, knee, expo; ${EYE}
    vec3 tap(vec2 o){ vec3 c = min(texture2D(map, eye(v + o * px)).rgb * expo, vec3(48.0)); return c / (1.0 + max(c.r, max(c.g, c.b)) * 0.35); }
    void main(){ vec3 c = (tap(vec2(-1.0, -1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, 1.0)) + tap(vec2(1.0, 1.0))) * 0.25; float m = max(c.r, max(c.g, c.b)); c /= max(1.0 - m * 0.35, 0.02);
      m = max(c.r, max(c.g, c.b)); float s = clamp(m - knee * 0.5, 0.0, knee); s = s * s / (2.0 * knee + 1e-4); gl_FragColor = vec4(c * max(s, m - knee) / max(m, 1e-4), 1.0); }`, { map: { value: null }, px: { value: new Vector2() }, eyes: this.eyes, knee: { value: 1 }, expo: { value: 1 } });
  private down = pass(`varying vec2 v; uniform sampler2D map; uniform vec2 px; uniform float eyes; ${EYE} vec3 t(float x, float y){ return texture2D(map, eye(v + vec2(x, y) * px)).rgb; }
    void main(){ vec3 a = t(-1.0, -1.0) + t(1.0, -1.0) + t(-1.0, 1.0) + t(1.0, 1.0), b = t(-2.0, 0.0) + t(2.0, 0.0) + t(0.0, -2.0) + t(0.0, 2.0); gl_FragColor = vec4(a * 0.15 + b * 0.075 + t(0.0, 0.0) * 0.1, 1.0); }`, { map: { value: null }, px: { value: new Vector2() }, eyes: this.eyes });
  private up = pass(`varying vec2 v; uniform sampler2D map, over; uniform vec2 px; uniform float eyes, k; ${EYE} vec3 t(float x, float y){ return texture2D(map, eye(v + vec2(x, y) * px)).rgb; }
    void main(){ vec3 a = t(-1.0, -1.0) + t(1.0, -1.0) + t(-1.0, 1.0) + t(1.0, 1.0), b = t(-1.0, 0.0) + t(1.0, 0.0) + t(0.0, -1.0) + t(0.0, 1.0); gl_FragColor = vec4(texture2D(over, v).rgb + (a + b * 2.0 + t(0.0, 0.0) * 4.0) * k * 0.0625, 1.0); }`, { map: { value: null }, over: { value: null }, px: { value: new Vector2() }, eyes: this.eyes, k: { value: 1 } });
  private out: ShaderMaterial; private ups: WebGLRenderTarget[] = [];

  constructor(private r: WebGLRenderer) {
    this.blit = new Blit(r); this.hdr = this.target(4, 4);
    this.out = pass(`varying vec2 v; uniform sampler2D map, bloom; uniform float strength, grain;
      float h(vec2 p){ vec3 q = fract(p.xyx * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      void main(){ vec3 c = max(texture2D(map, v).rgb, 0.0) * toneMappingExposure; c += texture2D(bloom, v).rgb * strength; c = graded(c);
        gl_FragColor = vec4(c, 1.0); gl_FragColor = linearToOutputTexel(gl_FragColor); gl_FragColor.rgb += (h(gl_FragCoord.xy + grain) - 0.5) / 255.0; }`, { map: { value: null }, bloom: { value: null }, strength: { value: 0 }, grain: this.grain, tGrade: FILM.tGrade }, { toneMapped: true });
    this.out.fragmentShader = this.out.fragmentShader.replace('void main', '#ifndef TONE_MAPPING\nvec3 graded(vec3 c){ return c; }\n#endif\nvoid main');
  }
  private target(w: number, h: number) {
    // Three small floats in the space of one plain pixel: as cheap for the headset's tiles as an ordinary picture
    return light(w, h, { samples: 4, depthBuffer: true, resolveDepthBuffer: false, format: RGBFormat, type: UnsignedInt101111Type });
  }
  private fit(w: number, h: number) {
    w = Math.max(8, Math.round(w)); h = Math.max(8, Math.round(h)); if (this.hdr.width === w && this.hdr.height === h) return; this.hdr.setSize(w, h);
    for (const t of [...this.chain, ...this.ups]) t.dispose(); this.chain = []; this.ups = []; let a = Math.ceil(w / 4), b = Math.ceil(h / 4);
    for (let i = 0; i < LEVELS && Math.min(a, b) > 3; i++) { const o = { format: RGBFormat, type: UnsignedInt101111Type }; this.chain.push(light(a, b, o)); if (i) this.ups.push(light(this.chain[i - 1].width, this.chain[i - 1].height, o)); a = Math.ceil(a / 2); b = Math.ceil(b / 2); }
  }
  /** Draws the scene, blooms, grades and puts it where the renderer was pointing: the page or the headset. expo is the exposure. */
  draw(scene: Scene, cam: Camera, expo: number) {
    const { r } = this, to = r.getRenderTarget(), xr = r.xr.isPresenting; if (to) this.size.set(to.width, to.height); else r.getDrawingBufferSize(this.size); this.fit(this.size.x * this.scale, this.size.y * this.scale); const kx = this.hdr.width / this.size.x, ky = this.hdr.height / this.size.y;
    const eyes = xr ? (r.xr.getCamera().cameras as unknown as (PerspectiveCamera & { viewport: Vector4 })[]) : []; // each eye's window shrinks with the picture
    if (xr) { r.xr.updateCamera(cam as PerspectiveCamera); r.xr.cameraAutoUpdate = false; eyes.forEach((e, i) => { (this.boxes[i] ??= new Vector4()).copy(e.viewport); e.viewport.set(Math.round(e.viewport.x * kx), Math.round(e.viewport.y * ky), Math.floor(e.viewport.z * kx), Math.floor(e.viewport.w * ky)); }); }
    r.toneMappingExposure = -1; r.setRenderTarget(this.hdr); r.render(scene, cam); if (xr) { eyes.forEach((e, i) => e.viewport.copy(this.boxes[i])); r.xr.cameraAutoUpdate = true; }
    this.eyes.value = Math.max(1, eyes.length); const c = this.chain, u = this.ups, set = (m: ShaderMaterial, t: WebGLRenderTarget) => { m.uniforms.map.value = t.texture; m.uniforms.px.value.set(1 / t.width, 1 / t.height); return m; };
    this.bright.uniforms.knee.value = this.look.knee; this.bright.uniforms.expo.value = expo; this.blit.run(set(this.bright, this.hdr), c[0]); for (let i = 1; i < c.length; i++) this.blit.run(set(this.down, c[i - 1]), c[i]);
    let from = c[c.length - 1]; for (let i = c.length - 2; i >= 0; i--) { this.up.uniforms.over.value = c[i].texture; this.up.uniforms.k.value = 0.94 + this.surge * 0.12; this.blit.run(set(this.up, from), u[i]); from = u[i]; }
    r.toneMappingExposure = expo; const o = this.out.uniforms; o.map.value = this.hdr.texture; o.bloom.value = from.texture; o.strength.value = this.look.strength * (1 + this.surge * 1.1); this.grain.value = (this.grain.value + 17.7) % 251; this.blit.run(this.out, to); r.setRenderTarget(to);
  }
}
