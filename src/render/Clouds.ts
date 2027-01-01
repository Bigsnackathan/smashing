import { Color, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat, UnsignedByteType, Vector2, Vector3, Vector4, WebGL3DRenderTarget, type ShaderMaterial, type WebGLRenderTarget } from 'three';
import { FILM, OCT, SUN, uPass, uShade } from './Film';
import { Blit, light, pass } from './Pipeline';

const HASH = `vec3 h3(vec3 p, float n){ p = mod(p, n); p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
  float worley(vec3 p, float n){ p *= n; vec3 i = floor(p), f = fract(p); float d = 9.0; for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec3 o = vec3(x, y, z), q = o + h3(i + o, n) - f; d = min(d, dot(q, q)); } return 1.0 - min(sqrt(d), 1.0); }
  float vnoise(vec3 p, float n){ p *= n; vec3 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); vec2 e = vec2(0.0, 1.0);
    return mix(mix(mix(h3(i, n).x, h3(i + e.yxx, n).x, f.x), mix(h3(i + e.xyx, n).x, h3(i + e.yyx, n).x, f.x), f.y), mix(mix(h3(i + e.xxy, n).x, h3(i + e.yxy, n).x, f.x), mix(h3(i + e.xyy, n).x, h3(i + e.yyy, n).x, f.x), f.y), f.z); }
  float fbm(vec3 p, float n){ float a = 0.0, w = 0.5; for (int i = 0; i < 5; i++) { a += w * vnoise(p + float(i) * 0.37, n); n *= 2.0; w *= 0.5; } return a / 0.97; }
  float wfbm(vec3 p, float n){ return worley(p, n) * 0.625 + worley(p, n * 2.0) * 0.25 + worley(p, n * 4.0) * 0.125; }
  float remap(float v, float a, float b, float c, float d){ return c + (v - a) / (b - a) * (d - c); }`;
/** The sky itself, without clouds. Shared by the dome, the clouds that float in it and the haze that takes its colour. */
export const SKY = `uniform vec3 sun, hor, zen, glow; uniform float night;
  vec3 clearSky(vec3 v){
    float y = max(v.y, 0.0), s = max(dot(v, sun), 0.0), az = dot(normalize(v.xz + 1e-5), normalize(sun.xz + 1e-5)) * 0.5 + 0.5, low = 1.0 - smoothstep(0.1, 0.65, sun.y);
    vec3 h = hor * mix(mix(vec3(1.0), vec3(0.58, 0.62, 0.86), low), vec3(1.0 + 0.25 * low), az * az), c = mix(h, zen, 1.0 - exp(-y * 3.4)); c = mix(c, h * 1.12, exp(-y * 16.0) * 0.55);
    c += zen * 0.35 * exp(-y * 5.0) * (1.0 - night) * (1.0 - az); // the blue the horizon keeps on the far side
    return c + glow * (1.0 - night * 0.9) * (0.16 * pow(s, 3.0) + 0.45 * pow(s, 16.0) + 1.1 * pow(s, 90.0)) * (0.35 + 0.65 * exp(-y * 1.4)); }`;
export const skyUniforms = () => ({ sun: { value: SUN }, hor: { value: new Color() }, zen: { value: new Color() }, glow: { value: new Color() }, night: { value: 0 } });

/** Metres: how wide the weather repeats, and where clouds begin and end. */
const WIDE = 16000, BASE = 950, TOP = 2700;
/**
 * Clouds with volume. Light is marched through a field of noise, over the whole sky, a small tile each frame, and the finished
 * sky fades into the next one. What the player sees is one picture on a dome, so a deep sky costs the headset one lookup.
 */
export class Clouds {
  readonly noise: WebGL3DRenderTarget; private weather: WebGLRenderTarget; private maps: WebGLRenderTarget[]; private low: WebGLRenderTarget; private at = 0; private tile = 0; private readonly tiles: number;
  private march: ShaderMaterial; private lowMat: ShaderMaterial; private box = new Vector4(); private wind = new Vector2(0.31, 0.12); private tick = 0;
  /** For the dome: the sky before, the sky now, and how far one has turned into the other. */
  readonly shown = { tCloudA: { value: null as unknown }, tCloudB: { value: null as unknown }, turn: { value: 1 } };
  constructor(private blit: Blit, readonly size: number, sky: ReturnType<typeof skyUniforms>, steps: number) {
    const N = 64; this.noise = new WebGL3DRenderTarget(N, N, N, { format: RGBAFormat, type: UnsignedByteType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false }); const nt = this.noise.texture; nt.wrapS = nt.wrapT = nt.wrapR = RepeatWrapping;
    this.weather = light(512, 512, { type: UnsignedByteType, minFilter: LinearMipmapLinearFilter, generateMipmaps: true, wrapS: RepeatWrapping, wrapT: RepeatWrapping }); this.grow(); FILM.tShade.value = this.weather.texture;
    this.maps = [0, 1, 2].map(() => light(size, size)); this.low = light(64, 64); this.tiles = size <= 768 ? 8 : 6;
    this.march = pass(MARCH.replaceAll('STEPS', String(steps)), { ...sky, noise: { value: nt }, weather: { value: this.weather.texture }, eye: { value: new Vector3() }, wind: { value: new Vector2() }, power: { value: new Color() }, amb: { value: new Color() }, gnd: { value: new Color() }, cover: { value: 0.5 }, dark: { value: 0 }, ice: { value: 0.5 }, time: { value: 0 } });
    this.lowMat = pass(`varying vec2 v; uniform sampler2D map; uniform float px; ${OCT} ${SKY}
      void main(){ vec3 d = deocta(v), r = normalize(vec3(d.x, max(d.y, 0.015), d.z)); vec3 up = vec3(0.0, 1.0, 0.0), t = normalize(cross(up, r)), b = cross(r, t); vec4 c = vec4(0.0); float w = 0.0;
        for (int i = 0; i < 12; i++) { float a = float(i) * 2.4, k = sqrt(float(i) / 12.0) * 0.34; vec3 q = normalize(r + t * cos(a) * k + b * abs(sin(a)) * k * 0.6 + up * 0.04); c += texture2D(map, octa(q)); w += 1.0; } c /= w; gl_FragColor = vec4(clearSky(r) * c.a + c.rgb, 1.0); }`, { ...sky, map: { value: null }, px: { value: 1 / size } });
    FILM.tSkyLow.value = this.low.texture;
  }
  /** Draws the noise that clouds are carved from, and the weather map. Once at the start, and again if the graphics chip has forgotten them. */
  grow() {
    const { blit } = this, N = 64, nm = pass(`varying vec2 v; uniform float z; ${HASH} void main(){ vec3 p = vec3(v, z); float w = wfbm(p, 4.0), f = fbm(p, 4.0); gl_FragColor = vec4(clamp(remap(f * 1.15, 0.0, 1.0, w * 0.85, 1.0), 0.0, 1.0), wfbm(p + 0.31, 5.0), wfbm(p + 0.63, 9.0), wfbm(p, 14.0)); }`, { z: { value: 0 } });
    for (let i = 0; i < N; i++) { nm.uniforms.z.value = (i + 0.5) / N; blit.run(nm, this.noise as unknown as WebGLRenderTarget, undefined, i); } nm.dispose();
    // Red: how likely a cloud is. Green: how tall it grows. Blue: thin ice clouds, combed by the high wind
    const wm = pass(`varying vec2 v; ${HASH} void main(){ vec3 p = vec3(v, 0.37); float big = fbm(p, 3.0), cell = wfbm(p, 9.0), a = clamp(remap(big * 1.25, cell * 0.0 + 0.12, 1.0, 0.0, 1.0), 0.0, 1.0); a = clamp(a * 0.55 + cell * 0.62 - 0.12, 0.0, 1.0);
      vec2 q = v + 0.03 * vec2(fbm(p + 0.2, 4.0), fbm(p + 0.7, 4.0)); float c = fbm(vec3(q.x, q.y, 0.7) * vec3(1.0, 1.0, 1.0), 5.0), s = 0.0; for (int i = 0; i < 6; i++) s += fbm(vec3(q + vec2(0.011, 0.004) * float(i), 0.21), 22.0) / 6.0; gl_FragColor = vec4(a, fbm(p + 0.5, 6.0), clamp((s - 0.38) * 3.2, 0.0, 1.0) * smoothstep(0.42, 0.75, c), 1.0); }`, {});
    blit.run(wm, this.weather); wm.dispose();
  }
  /** What the weather asks for. power: the sun's light. amb: light from the sky above, gnd: from below. */
  set(cover: number, dark: number, ice: number, power: Color, k: number, amb: Color, gnd: Color) { const u = this.march.uniforms; u.cover.value = cover; uPass[1] = 1 - cover; u.dark.value = dark; u.ice.value = ice; u.power.value.copy(power).multiplyScalar(k); u.amb.value.copy(amb); u.gnd.value.copy(gnd); }
  private paint(i: number, t: WebGLRenderTarget) { const n = this.tiles, s = Math.ceil(this.size / n), x = i % n, y = (i / n) | 0; this.blit.run(this.march, t, this.box.set(x * s, y * s, Math.min(s, this.size - x * s), Math.min(s, this.size - y * s))); }
  private next() { return this.maps[(this.at + 1) % 3]; }
  /** Draws a whole sky at once, for a new hour. */
  fresh(eye: Vector3) { this.march.uniforms.eye.value.copy(eye); const t = this.next(); this.blit.run(this.march, t); this.at = (this.at + 1) % 3; this.shown.tCloudA.value = this.shown.tCloudB.value = t.texture; this.shown.turn.value = 1; this.tile = 0; this.haze(); }
  private haze() { this.lowMat.uniforms.map.value = this.maps[this.at].texture; this.blit.run(this.lowMat, this.low); }
  update(raw: number, eye: Vector3, shadow: number) {
    const u = this.march.uniforms, all = this.tiles * this.tiles; u.time.value += raw; const drift = u.time.value * 14 / WIDE;
    if (this.tile === 0) { u.eye.value.copy(eye); u.wind.value.copy(this.wind).multiplyScalar(drift); }
    this.paint(this.tile++, this.next()); this.shown.turn.value = Math.min(1, this.tile / all);
    if (this.tile >= all) { this.tile = 0; this.shown.tCloudA.value = this.maps[this.at].texture; this.at = (this.at + 1) % 3; this.shown.tCloudB.value = this.maps[this.at].texture; this.shown.turn.value = 0; }
    if (this.tick++ % 12 === 0) this.haze();
    // Their shadows drift over the land with them
    const s = BASE + 400; uShade[0] = this.wind.x * drift + (SUN.x / Math.max(SUN.y, 0.25)) * (s / WIDE); uShade[1] = this.wind.y * drift + (SUN.z / Math.max(SUN.y, 0.25)) * (s / WIDE); uShade[2] = 1 / WIDE; uShade[3] = shadow;
  }
}
const MARCH = `varying vec2 v; uniform mediump sampler3D noise; uniform sampler2D weather; uniform vec3 eye, power, amb, gnd; uniform vec2 wind; uniform float cover, dark, ice, time; ${OCT} ${SKY}
  const float R = 420000.0;
  float rmp(float v, float a, float b){ return clamp((v - a) / (b - a), 0.0, 1.0); }
  float high(vec3 p){ return (length(vec3(p.x - eye.x, p.y + R, p.z - eye.z)) - R - ${BASE}.0) / ${TOP - BASE}.0; }
  float field(vec3 p, float h, bool fine){
    vec2 q = p.xz / ${WIDE}.0 + wind; vec4 w = textureLod(weather, q, fine ? 0.0 : 1.0); float tall = mix(0.32 + 0.68 * w.g, 1.0, dark), c = rmp(w.r, 1.0 - cover, 1.0 - cover + 0.34); c = mix(c, max(c, 0.72), dark);
    float body = rmp(h, 0.0, 0.07) * rmp(h, tall, tall * 0.35), base = texture(noise, vec3(p.x, p.y * 1.15, p.z) / 2300.0 + vec3(wind.x, 0.0, wind.y) * 5.0).r; float d = rmp(base * body, 1.0 - c * 0.92, 1.0) * c;
    if (fine && d > 0.0) { vec4 n = texture(noise, p / 620.0 + vec3(wind.x * 9.0, -time * 0.0016, wind.y * 9.0)); float e = n.g * 0.6 + n.b * 0.28 + n.a * 0.12; e = mix(e, 1.0 - e, clamp(h * 7.0, 0.0, 1.0)); d = rmp(d, e * 0.34 * (1.0 - d * 0.6), 1.0); }
    return d; }
  float hg(float c, float g){ float k = 1.0 + g * g - 2.0 * g * c; return (1.0 - g * g) / (12.566 * k * sqrt(k)); }
  float hit(vec3 d, float h){ float b = d.y * (R + eye.y), c = (R + eye.y) * (R + eye.y) - (R + h) * (R + h); return -b + sqrt(max(b * b - c, 0.0)); }
  float grain(vec2 p){ vec3 q = fract(p.xyx * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  void main(){
    vec3 d = deocta(v); if (d.y < -0.02) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; } d = normalize(vec3(d.x, max(d.y, 0.004), d.z));
    float a = hit(d, ${BASE}.0), b = min(hit(d, ${TOP}.0), a + 14000.0), big = (b - a) / float(STEPS / 2), fineL = max(big * 0.2, 45.0), len = big, t = a + big * grain(gl_FragCoord.xy + time), T = 1.0, mu = dot(d, sun), dist = 0.0, w = 0.0; vec3 S = vec3(0.0);
    float ph = mix(hg(mu, 0.72), hg(mu, -0.18), 0.45), ph2 = mix(hg(mu, 0.4), hg(mu, -0.1), 0.5); vec3 L = normalize(vec3(sun.x, max(sun.y, 0.12), sun.z));
    int idle = 0; bool close = false; // long strides through clear air, short ones inside a cloud
    for (int i = 0; i < STEPS; i++) {
      if (t > b) break; vec3 p = eye + d * t; float h = clamp(high(p), 0.001, 0.999);
      if (!close) { if (field(p, h, false) > 0.0) { close = true; idle = 0; len = fineL; t -= big * 0.9; continue; } }
      else { float n = field(p, h, true); if (n <= 0.003) { if (++idle > 5) { close = false; len = big; } } else { idle = 0;
        float o = 0.0, st = 70.0; vec3 q = p; for (int k = 0; k < 5; k++) { q += L * st; float hq = high(q); if (hq > 1.0) break; o += field(q, hq, k < 2) * st; st *= 1.75; }
        float ext = mix(0.017, 0.03, dark), x = o * ext; // three bounces of light, each softer and reaching deeper than the last
        float beam = exp(-x) * ph + 0.55 * exp(-x * 0.32) * ph2 + 0.28 * exp(-x * 0.09) * 0.0796, powder = 1.0 - 0.75 * exp(-n * 9.0) * (0.5 - 0.5 * mu);
        vec3 sky = mix(gnd * 0.55, amb, smoothstep(0.0, 0.75, h)) * mix(0.42 + 0.7 * h, 0.2 + 0.45 * h, dark) * (0.55 + 0.45 * exp(-n * 3.0)); vec3 s = power * beam * powder * 3.4 + sky;
        float tr = exp(-n * ext * len * 1.3), k = T * (1.0 - tr); S += s * k; dist += t * k; w += k; T *= tr; if (T < 0.015) break; } }
      t += len; }
    if (T < 0.02) T = 0.0; if (w > 0.0) dist /= w;
    // Ice clouds, far above the rest
    float hi = hit(d, 7200.0); vec2 q = (eye.xz + d.xz * hi) / 26000.0 + wind * 0.6; float c = textureLod(weather, q, 0.0).b * ice * smoothstep(0.03, 0.25, d.y); vec3 cs = (power * (hg(mu, 0.6) * 1.6 + 0.09) + amb * 0.35); S += T * cs * c * 0.6; T *= 1.0 - c * 0.5;
    // Air between here and there takes them back into the sky
    float air = exp(-dist / 21000.0) * smoothstep(0.0, 0.05, d.y); if (w <= 0.0) air = 1.0; gl_FragColor = vec4(S * air, mix(1.0, T, air)); }`;
