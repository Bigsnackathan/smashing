import { Vector3, type DirectionalLight, type ShaderMaterial, type WebGLRenderTarget } from 'three';
import { AIR, FILM, OCT, uAir, uAirAt } from './Film';
import { Blit, light, pass } from './Pipeline';

const { cols, rows, size, near, far } = AIR, N = cols * rows, PER = (N - 1) / Math.log2(far / near);
const CELL = `const float SZ = ${size}.0; vec2 cellOf(out float slice){ vec2 c = floor(gl_FragCoord.xy / SZ); slice = c.y * ${cols}.0 + c.x; return gl_FragCoord.xy - c * SZ; }
  float distOf(float s){ return ${near.toFixed(2)} * exp2(s / ${PER.toFixed(5)}); }
  /** The rim of each square repeats what lies across the fold, so no seam shows in the sky. */
  vec3 dirOf(vec2 px){ vec2 p = (px - 1.0) / (SZ - 2.0); if (p.x < 0.0) p = vec2(-p.x, 1.0 - p.y); else if (p.x > 1.0) p = vec2(2.0 - p.x, 1.0 - p.y); if (p.y < 0.0) p = vec2(1.0 - p.x, -p.y); else if (p.y > 1.0) p = vec2(1.0 - p.x, 2.0 - p.y); return deocta(p); }`;
/**
 * The air round the player as a volume: 24 shells of a sphere, each holding how thick the haze is there and how much light
 * reaches it, past every building that throws a shadow. Beams between towers, glowing street lamps and dust clouds all come from
 * here. The sphere does not turn with the head, so it can be measured slowly, one half per frame, and never swims in a headset.
 */
export class Air {
  private lit: WebGLRenderTarget[]; private sum: WebGLRenderTarget; private a: ShaderMaterial; private b: ShaderMaterial; private at = 0; private phase = 0; private was = new Vector3(1e6, 0, 0); private t = 0;
  constructor(private blit: Blit, private sun: DirectionalLight, noise: unknown) {
    const w = cols * size, h = rows * size; this.lit = [0, 1].map(() => light(w, h)); this.sum = light(w, h); FILM.tAir.value = this.sum.texture; const { uSky, uHaze, uFilm: film, uFlash, uFog: fog, uShade, tSkyLow, tShade, uPass } = FILM;
    this.a = pass(`uniform highp sampler2DShadow shadow; uniform mat4 toSun; uniform vec3 at, sunC; uniform vec4 uSky, uHaze, uFilm, uFlash[8], uFog, uShade, uPass; uniform sampler2D was, tSkyLow, tShade; uniform mediump sampler3D noise; uniform float keep, jit, t; ${OCT} ${CELL}
      float hg(float c, float g){ float k = 1.0 + g * g - 2.0 * g * c; return (1.0 - g * g) / (12.566 * k * sqrt(k)); }
      void main(){ float s; vec2 px = cellOf(s); vec3 d = dirOf(px); float l = distOf(s + jit - 0.5); vec3 p = at + d * l;
        float n = texture(noise, p * vec3(0.011, 0.021, 0.011) - vec3(t * 0.006, t * 0.001, t * 0.004)).r, m = texture(noise, p * 0.043 - vec3(t * 0.017, -t * 0.004, t * 0.009)).g, y = max(p.y, 0.0);
        float k = uFog.x * exp(-uFog.y * y) * (0.35 + 1.5 * n) + uFog.x * 1.6 * exp(-y * 0.35) * smoothstep(0.35, 0.8, n * 0.7 + m * 0.4) * (0.25 + uHaze.w); // mist that pools at street level
        k += uFilm.y * 0.013 * exp(-y * 0.03) * (0.3 + 1.4 * m * n * 2.0);
        vec4 q = toSun * vec4(p, 1.0); vec3 c = q.xyz / q.w; float open = 1.0; if (all(greaterThan(c, vec3(0.0))) && all(lessThan(c, vec3(1.0)))) open = texture(shadow, vec3(c.xy, c.z - 0.002));
        open *= 1.0 - uShade.w * smoothstep(uPass.y, uPass.y + 0.34, texture2D(tShade, p.xz * uShade.z + uShade.xy).r);
        float mu = dot(d, uSky.xyz); vec3 sky = texture2D(tSkyLow, octa(normalize(vec3(d.x, 0.35, d.z)))).rgb; vec3 L = sunC * open * (0.8 * hg(mu, 0.62) + 0.2 * 0.0796) + sky * 0.55 + vec3(0.32, 0.17, 0.07) * uFilm.z * exp(-y * 0.04);
        L *= mix(vec3(1.0), vec3(1.0, 0.86, 0.68), min(uFilm.y * 1.5, 1.0));
        for (int i = 0; i < 4; i++) { vec4 f = uFlash[i * 2]; if (f.w <= 0.0) continue; vec3 v = f.xyz - p; float r = dot(v, v) / (f.w * f.w); if (r < 1.0) L += uFlash[i * 2 + 1].rgb * (1.0 - r) * (1.0 - r) / (1.0 + r * 90.0) * 0.22; }
        vec4 now = vec4(L * k, k); vec4 old = texture2D(was, gl_FragCoord.xy / vec2(${w}.0, ${h}.0)); gl_FragColor = mix(now, old, keep); }`,
      { shadow: { value: null }, toSun: { value: sun.shadow.matrix }, at: { value: new Vector3() }, sunC: { value: new Vector3() }, was: { value: null }, noise: { value: noise }, keep: { value: 0 }, jit: { value: 0 }, t: { value: 0 }, uSky, uHaze, uFilm: film, uFlash, uFog: fog, uShade, tSkyLow, tShade, uPass });
    this.b = pass(`uniform sampler2D map; ${OCT} ${CELL}
      void main(){ float s; vec2 px = cellOf(s); vec3 L = vec3(0.0); float T = 1.0, z = 0.0; for (float i = 0.0; i < ${N}.0; i++) { if (i > s) break; vec4 c = texture2D(map, (px + SZ * vec2(mod(i, ${cols}.0), floor(i / ${cols}.0))) / vec2(${w}.0, ${h}.0)); float e = distOf(i), dl = e - z; z = e; float tr = exp(-c.a * dl); L += T * (c.rgb / max(c.a, 1e-6)) * (1.0 - tr); T *= tr; } gl_FragColor = vec4(L, T); }`, { map: { value: null } });
    uAir.set([0, near, PER, far]);
  }
  /** Frames to skip between two measurements, when drawing is too slow. */ rest = 0; private skip = 0;
  /** Call once a frame, before drawing. */
  update(raw: number, eye: Vector3, on: boolean) {
    this.t += raw; const map = this.sun.shadow.map; if (!on || !map?.depthTexture) { uAir[0] = 0; this.was.set(1e6, 0, 0); return; }
    if (uAir[0] && this.skip++ % (this.rest + 1)) return; const u = this.a.uniforms; this.phase ^= 1;
    if (this.phase) {
      const far = this.was.distanceTo(eye), F = FILM.uFlash.value as Float32Array, flash = Math.max(F[20], F[21], F[22], F[28], F[29], F[30]) > 1.5; /* a flash must not linger in the air */ u.shadow.value = map.depthTexture; u.at.value.copy(eye); u.sunC.value.setFromColor(this.sun.color).multiplyScalar(this.sun.intensity); u.was.value = this.lit[this.at].texture; u.keep.value = far > 40 ? 0 : Math.max(0.35, (flash ? 0.6 : 0.86) - far * 0.3); u.jit.value = (u.jit.value + 0.618034) % 1; u.t.value = this.t; this.at ^= 1; this.blit.run(this.a, this.lit[this.at]); this.was.copy(eye); if (uAir[0]) return; }
    this.b.uniforms.map.value = this.lit[this.at].texture; this.blit.run(this.b, this.sum); uAirAt.set([this.was.x, this.was.y, this.was.z]); uAir[0] = 1;
  }
}
