import { Color, MeshNormalMaterial, DepthTexture, HalfFloatType, Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, UnsignedIntType, Vector2, Vector3, WebGLRenderTarget, Matrix4, type PerspectiveCamera, type WebGLRenderer } from 'three';

/** Everything the hero is made of also sits on this layer. */
export const HERO = 6;
/**
 * Turns one view of the running game into a comic cover: the hero is relit from the depth buffer and inked,
 * the city behind him becomes a two-tone print with halftone shadows. Only the start page uses it.
 */
export class Comic {
  private rt: WebGLRenderTarget; private quad: Mesh; private scene = new Scene(); private cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1); private size = new Vector2();
  private nt = new WebGLRenderTarget(4, 4, { samples: 4 }); private normals = new MeshNormalMaterial();
  readonly u = { norm: { value: this.nt.texture }, map: { value: null as unknown }, depth: { value: null as unknown }, px: { value: new Vector2() }, inv: { value: new Matrix4() }, view: { value: new Matrix4() }, eye: { value: new Vector3() }, hero: { value: new Vector3() }, reach: { value: 2 }, focus: { value: new Vector2(0.5, 0.5) }, body: { value: new Color() }, deep: { value: new Color() }, hot: { value: new Color() }, time: { value: 0 }, kick: { value: 0 }, grain: { value: 6 }, eyes: { value: [new Vector3(), new Vector3()] } };
  constructor() {
    this.rt = new WebGLRenderTarget(4, 4, { type: HalfFloatType, samples: 4, depthTexture: new DepthTexture(4, 4, UnsignedIntType) }); this.u.map.value = this.rt.texture; this.u.depth.value = this.rt.depthTexture;
    this.quad = new Mesh(new PlaneGeometry(2, 2), new ShaderMaterial({ uniforms: this.u, depthTest: false, depthWrite: false, toneMapped: false, vertexShader: 'varying vec2 v; void main(){ v = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: FRAG })); this.quad.frustumCulled = false; this.scene.add(this.quad);
  }
  draw(r: WebGLRenderer, world: Scene, cam: PerspectiveCamera) {
    r.getDrawingBufferSize(this.size); if (this.rt.width !== this.size.x || this.rt.height !== this.size.y) { this.rt.setSize(this.size.x, this.size.y); this.nt.setSize(this.size.x, this.size.y); }
    const u = this.u; u.px.value.set(1 / this.size.x, 1 / this.size.y); u.inv.value.copy(cam.matrixWorld).multiply(cam.projectionMatrixInverse); u.view.value.copy(cam.matrixWorldInverse); u.eye.value.setFromMatrixPosition(cam.matrixWorld);
    const f = u.hero.value.clone(); f.y += u.reach.value * 0.75; f.project(cam); u.focus.value.set(f.x * 0.5 + 0.5, f.y * 0.5 + 0.5); u.grain.value = Math.max(5, this.size.y / 150);
    r.setRenderTarget(this.rt); r.clear(); r.render(world, cam);
    // His own surface directions, smooth and exact, for the new light and for cutting him out of the scene
    const l = cam.layers.mask, bg = world.background, a = r.getClearAlpha(); world.background = null; world.overrideMaterial = this.normals; cam.layers.set(HERO); r.setClearAlpha(0); r.setRenderTarget(this.nt); r.clear(); r.render(world, cam); world.overrideMaterial = null; world.background = bg; cam.layers.mask = l; r.setClearAlpha(a); r.setRenderTarget(null); r.render(this.scene, this.cam);
  }
}

const FRAG = /* glsl */ `
varying vec2 v; uniform sampler2D map, depth, norm; uniform vec2 px, focus; uniform mat4 inv, view; uniform vec3 eye, hero, body, deep, hot; uniform vec3 eyes[2]; uniform float reach, time, kick, grain;
vec3 at(vec2 q){ float d = texture2D(depth, q).x; vec4 p = inv*vec4(vec3(q, d)*2.0 - 1.0, 1.0); return p.xyz/p.w; }
float isHero(vec2 q){ return step(0.5, texture2D(norm, q).a); }
float hash(float n){ return fract(sin(n*91.7)*4373.3); }
vec3 film(vec3 c){ c *= 1.15; c = (c*(2.51*c + 0.03))/(c*(2.43*c + 0.59) + 0.14); return pow(clamp(c, 0.0, 1.0), vec3(0.4545)); }
float screen(vec2 q, float s){ q = mat2(0.866, -0.5, 0.5, 0.866)*q/s; q = fract(q) - 0.5; return length(q); }
void main(){
  vec3 p = at(v), raw = film(texture2D(map, v).rgb); float m = isHero(v), dist = length(p - eye);
  // Ink: silhouettes and hard folds, thicker around the hero
  float w = mix(1.0, 1.9, m), edge = 0.0, sil = 0.0; vec2 o[4]; o[0] = vec2(1.0, 0.0); o[1] = vec2(0.0, 1.0); o[2] = vec2(0.707, 0.707); o[3] = vec2(0.707, -0.707); float k = max(1.0, grain/5.0);
  for (int i = 0; i < 4; i++) { vec2 q = o[i]*px*w*k; vec3 a = at(v + q), b = at(v - q); float la = length(a - eye), lb = length(b - eye); edge = max(edge, abs(la + lb - 2.0*dist)/dist); sil = max(sil, max(abs(isHero(v + q) - m), abs(isHero(v - q) - m))); }
  float lum = raw.r*0.3 + raw.g*0.59 + raw.b*0.11;
  vec2 fc = v/px; float dt = screen(fc, grain);
  // The city: printed in the colours of the hero, brightest behind him, with speed lines bursting out of his chest
  vec2 r = (v - focus)*vec2(px.y/px.x, 1.0); float ang = atan(r.y, r.x), rad = length(r);
  float cell = floor(ang*22.0), line = smoothstep(0.42, 0.5, abs(fract(ang*22.0) - 0.5) + 0.32*hash(cell)); line *= smoothstep(0.28 + 0.3*hash(cell + 3.0), 0.95, rad);
  float far = smoothstep(30.0, 900.0, dist), L = clamp(lum*1.05 + 0.02, 0.0, 1.0); L = mix(L, 0.8, far*0.6);
  float glow = exp(-rad*rad*3.6)*(0.85 + 0.6*kick);
  vec3 ink = deep*0.16; float tone = smoothstep(0.1, 0.62, L); float ht = step(dt*1.55, tone*0.92 + 0.02);
  vec3 lowC = mix(deep*0.35, deep, tone), highC = mix(body*0.55, body*1.05, tone); vec3 city = mix(lowC, highC, mix(tone, ht, 0.45)); city = mix(city, mix(body*1.15, hot, 0.45), smoothstep(0.62, 1.0, L)*0.7);
  city *= 0.45 + 0.75*glow; city += hot*glow*glow*0.35; city = mix(city, ink, line*0.55*(1.0 - glow)); city = mix(city, ink, smoothstep(0.02, 0.06, edge)*0.75*(1.0 - far));
  // Fire, sparks and spells keep their own colour
  float sat = max(raw.r, max(raw.g, raw.b)) - min(raw.r, min(raw.g, raw.b)); city = mix(city, raw*1.1, smoothstep(0.9, 1.0, max(raw.r, max(raw.g, raw.b)))*smoothstep(0.25, 0.6, sat)*(1.0 - far));
  // The hero: hard key light, coloured rim from behind and a glow from below, all worked out from depth
  vec3 c = city;
  if (m > 0.5) {
    vec3 n = normalize(texture2D(norm, v).xyz*2.0 - 1.0); float side = 1.0 - clamp(n.z, 0.0, 1.0), rimR = smoothstep(0.42, 0.8, side)*smoothstep(0.1, 0.7, n.x + n.y*0.25), rimL = smoothstep(0.5, 0.85, side)*smoothstep(0.2, 0.8, -n.x + n.y*0.1), under = smoothstep(0.15, 0.95, -n.y);
    float key = clamp(dot(n, normalize(vec3(-0.55, 0.62, 0.55))), 0.0, 1.0), l = clamp(lum*1.7, 0.0, 1.0), sh = key*(0.35 + 0.65*l);
    float st = mix(sh, smoothstep(0.2, 0.3, sh)*0.4 + smoothstep(0.46, 0.56, sh)*0.35 + smoothstep(0.72, 0.8, sh)*0.25, 0.6);
    vec3 base = mix(vec3(lum), raw, 1.15); c = base*mix(0.1, 1.5, st); c *= 1.0 - 0.65*step(dt, 0.42*(1.0 - smoothstep(0.05, 0.42, sh)));
    c += body*under*0.4*(1.0 - st) + mix(body*1.4, hot, 0.55)*rimR + body*1.3*rimL; c = mix(c, ink, smoothstep(0.035, 0.09, edge)*0.8);
  }
  c = mix(c, ink*0.5, sil*0.95);
  // Eyes that burn when he is angry
  for (int i = 0; i < 2; i++) { vec2 q = (v - eyes[i].xy)*vec2(px.y/px.x, 1.0)/eyes[i].z; float g = exp(-dot(q*vec2(0.75, 1.5), q*vec2(0.75, 1.5))*3.2), h = exp(-dot(q, q)*0.35); c = mix(c, mix(hot, vec3(1.0), 0.65), clamp(g*1.5*step(0.5, m), 0.0, 1.0)); c += hot*h*0.35; } c = mix(c, hot, kick*0.25*glow);
  c *= 1.0 - 0.45*smoothstep(0.45, 1.1, length((v - 0.5)*vec2(1.1, 1.0)));
  gl_FragColor = vec4(c, 1.0);
}`;
