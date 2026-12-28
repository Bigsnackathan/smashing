/**
 * What every material in the world shares: the hour, the air between the eye and the surface, light that is not the sun's,
 * and the way out of the shader. Materials write scene light. In the full pipeline it stays linear and unlimited until bloom and
 * grading have seen it; on the plain path each pixel is graded on the spot, through the same table.
 */
import { ShaderChunk, ShaderLib, ShaderMaterial, UniformsUtils, Vector3, type IUniform, type Texture } from 'three';
import { EPS, HI, LO, SIZE } from './Grade';

export const SUN = new Vector3(-0.62, 0.40, 0.42).normalize();
/** Sun direction and night. */
export const uSky = new Float32Array([-0.7, 0.45, 0.5, 0]);
/** Haze colour and wetness; then the glow around the sun and its strength. */
export const uHaze = new Float32Array(4), uGlow = new Float32Array(4);
/** While playing: 1 (0 on the printed start page), then how much dust hangs in the air, the glow of a lit city at night, and how hard lightning flashes. */
export const uFilm = new Float32Array(4);
/** Light thrown by street lamps, blasts and powers: four of [x, y, z, reach] and [r, g, b, 0]. Reach 0 is off and costs one comparison. */
export const FLASHES = 4, uFlash = new Float32Array(FLASHES * 8);
/** Two layers of air: density at sea level and how fast it thins, for the low haze and for the deep air above it. */
export const uFog = new Float32Array([0.0009, 0.02, 0.00016, 0.0012]);
/** The volume of lit air round the player: 1 when it is there, distance of the first slice, slices per doubling, distance where it ends; and where it was measured from. */
export const uAir = new Float32Array(4), uAirAt = new Float32Array(3);
/** Cloud shadows: offset, scale, strength. */
export const uShade = new Float32Array(4);
/** The mirror: 1 when it shows something, height of its plane, how far things in it are when nothing better is known, sharpness. */
export const uMirror = new Float32Array(4), uMirrorM = new Float32Array(16);
/** Where the reflection probe stood, and how far it has faded from the old picture to the new one. */
export const uProbe = new Float32Array([0, 0, 0, 1]);
/** What this pass is for: x is 1 while drawing a mirror, the probe or anything else that will only be seen at second hand. y: where the weather starts to be cloud. z: the probe is ready. */
export const uPass = new Float32Array(4);
/** Seconds, for things that move by themselves in a shader. */
export const uClock = { value: 0 };

const tex = (): IUniform<Texture | null> => ({ value: null });
/** One object per value, the same one in every material, so setting it once is enough. */
export const FILM = {
  uSky: { value: uSky }, uHaze: { value: uHaze }, uSunGlow: { value: uGlow }, uFilm: { value: uFilm }, uFlash: { value: uFlash }, uFog: { value: uFog }, uAir: { value: uAir }, uAirAt: { value: uAirAt }, uShade: { value: uShade }, uMirror: { value: uMirror }, uMirrorM: { value: uMirrorM }, uProbe: { value: uProbe }, uPass: { value: uPass }, uClock,
  tGrade: tex(), tSkyLow: tex(), tAir: tex(), tShade: tex(), tMirror: tex(), tProbeA: tex(), tProbeB: tex(),
};
/** Hand-written materials get the shared values too. Without them their tables would read from the wrong texture unit and the chip would refuse to draw them. */
ShaderMaterial.prototype.onBeforeCompile = function (s) { for (const k in FILM) s.uniforms[k] ??= (FILM as Record<string, IUniform>)[k]; };
for (const l of Object.values(ShaderLib) as { uniforms: Record<string, unknown> }[]) if (l.uniforms.fogColor) Object.assign(l.uniforms, FILM);
{ // three copies a material's values when it is made. These are meant to be shared.
  const copy = UniformsUtils.clone; (UniformsUtils as { clone: unknown }).clone = (src: Record<string, IUniform>) => { const own: Record<string, IUniform> = {}, all = FILM as Record<string, IUniform>; for (const k in src) if (src[k] !== all[k]) own[k] = src[k]; const o = copy(own) as Record<string, IUniform>; for (const k in src) if (src[k] === all[k]) o[k] = all[k]; return o; };
}

// ------------------------------------------------------------------ the way out
/** A negative exposure means: leave the light as it is, the pipeline does the rest. */
const EXPO = '#ifndef EXPO\n#define EXPO\nuniform float toneMappingExposure;\n#endif\n';
export const GRADE = `uniform mediump sampler3D tGrade;
  vec3 graded(vec3 c){ c = (log2(max(c, 0.0) + ${EPS.toFixed(10)}) - ${LO.toFixed(1)}) * ${((SIZE - 1) / SIZE / (HI - LO)).toFixed(8)} + ${(0.5 / SIZE).toFixed(8)}; c = texture(tGrade, clamp(c, 0.0, 1.0)).rgb; return c * c; }`;
ShaderChunk.tonemapping_pars_fragment = `${EXPO}
  ${GRADE}
  vec3 CustomToneMapping( vec3 color ) { return toneMappingExposure < 0.0 ? color : graded(color * toneMappingExposure); }`;
ShaderChunk.colorspace_pars_fragment = EXPO + ShaderChunk.colorspace_pars_fragment + `
  #define HDR (toneMappingExposure < 0.0)
  /** For things that give light rather than reflect it. c is the colour as it should look, k how many times brighter than white paper it burns. */
  vec3 burn(vec3 c, float k){ return toneMappingExposure < 0.0 ? pow(c, vec3(2.2)) * k : c; }`;
// Haze lies between the eye and the surface, so grading has to come after it: fogged materials do both at the end
const GRADE_NOW = '#if defined( TONE_MAPPING )\n gl_FragColor.rgb = toneMapping( gl_FragColor.rgb );\n#endif\n', ENCODE = 'gl_FragColor = toneMappingExposure < 0.0 ? gl_FragColor : linearToOutputTexel( gl_FragColor );';
ShaderChunk.tonemapping_fragment = `#ifndef USE_FOG\n${GRADE_NOW}\n#endif`; ShaderChunk.colorspace_fragment = `#ifndef USE_FOG\n${ENCODE}\n#endif`;

// ------------------------------------------------------------------ the air
/** Folds the whole sphere of directions onto a square, without a tangent in sight. */
export const OCT = `vec2 octa(vec3 d){ d /= abs(d.x) + abs(d.y) + abs(d.z); vec2 p = d.y >= 0.0 ? d.xz : (1.0 - abs(d.zx)) * vec2(d.x >= 0.0 ? 1.0 : -1.0, d.z >= 0.0 ? 1.0 : -1.0); return p * 0.5 + 0.5; }
  vec3 deocta(vec2 p){ p = p * 2.0 - 1.0; vec3 d = vec3(p.x, 1.0 - abs(p.x) - abs(p.y), p.y); if (d.y < 0.0) d.xz = (1.0 - abs(d.zx)) * vec2(d.x >= 0.0 ? 1.0 : -1.0, d.z >= 0.0 ? 1.0 : -1.0); return normalize(d); }`;
/** Slices of the lit air: how many, how they lie in the picture, and how wide each one is. */
export const AIR = { cols: 6, rows: 4, size: 80, near: 1.2, far: 150 };
const N = AIR.cols * AIR.rows;
export const AIR_GLSL = `
  uniform vec3 fogColor; uniform float fogDensity; uniform vec4 uSky, uHaze, uSunGlow, uFilm, uFlash[8], uFog, uAir, uShade, uPass; uniform vec3 uAirAt; uniform sampler2D tAir, tSkyLow, tShade;
  ${OCT}
  /** The sky as seen through a lot of air. Looking down, it is the light the horizon sends. */
  vec3 skyLow(vec3 d){ d.y = max(d.y, 0.03) * 0.9 + 0.02; return texture2D(tSkyLow, octa(normalize(d))).rgb; }
  /** How much air lies on a line that starts at height y, climbs dy and is l long. */
  float airOn(float y, float dy, float l, vec2 k){ float e = k.y * dy; return k.x * exp(-k.y * max(y, 0.0)) * l * (abs(e) < 1e-3 ? 1.0 : (1.0 - exp(-e)) / e); }
  vec4 airSlice(vec2 q, float i){ return texture2D(tAir, (q + vec2(mod(i, ${AIR.cols}.0), floor(i / ${AIR.cols}.0))) / vec2(${AIR.cols}.0, ${AIR.rows}.0)); }
  /** Light and shade of everything between the eye and a point v away from it. */
  vec3 through(vec3 c, vec3 v){
    float d = length(v); vec3 r = v / max(d, 1e-4); vec3 e = cameraPosition; float s = max(dot(r, uSky.xyz), 0.0), from = uAir.x > 0.5 ? uAir.w : 0.0;
    if (d > from) {
      float l = d - from, y = e.y + r.y * from, dy = r.y * l, k = airOn(y, dy, l, vec2(uFog.x * (1.0 + uFilm.y * 3.0), uFog.y)), h = airOn(y, dy, l, uFog.zw);
      vec3 sky = skyLow(r), glow = uSunGlow.rgb * uSunGlow.a * (0.35 * pow(s, 4.0) + 0.5 * pow(s, 24.0)); vec3 town = vec3(0.30, 0.165, 0.07) * uFilm.z * exp(-max(e.y + v.y, 0.0) * 0.02);
      // The deep air scatters blue away first, so far shade turns blue while far light turns warm
      vec3 far = exp(-h * vec3(0.72, 1.0, 1.42)); float low = exp(-k); c = c * far + sky * (1.0 - far) * vec3(0.94, 0.98, 1.06); c = mix(mix(sky, uHaze.rgb, 0.45) + glow * 0.55 + town, c, max(low, 0.05));
    }
    if (uAir.x > 0.5) {
      vec3 q = v + e - uAirAt; float w = length(q); vec2 o = octa(q / max(w, 1e-4)); o = (o * ${AIR.size - 2}.0 + 1.0) / ${AIR.size}.0; float z = clamp(log2(max(w, 1e-3) / uAir.y) * uAir.z, -1.0, ${N - 1}.0), i = floor(z), t = z - i;
      vec4 a = i < 0.0 ? vec4(0.0, 0.0, 0.0, 1.0) : airSlice(o, i), b = airSlice(o, min(i + 1.0, ${N - 1}.0)); a = mix(a, b, t); c = c * a.a + a.rgb;
    }
    return c;
  }
  /** Sunlight left under the clouds. */
  float cloudShade(vec3 p){ return uShade.w <= 0.0 ? 1.0 : 1.0 - uShade.w * smoothstep(uPass.y, uPass.y + 0.34, texture2D(tShade, (p.xz - uSky.xz / max(uSky.y, 0.25) * p.y) * uShade.z + uShade.xy).r); }`;
ShaderChunk.fog_pars_vertex = '#ifdef USE_FOG\n varying vec3 vFogRay;\n#endif';
// View space is scaled with the player's body, so distances are turned back into world metres first
ShaderChunk.fog_vertex = `#ifdef USE_FOG
  vFogRay = (transpose(mat3(viewMatrix)) * mvPosition.xyz) / dot(viewMatrix[0].xyz, viewMatrix[0].xyz);
#endif`;
ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG
  varying vec3 vFogRay; ${AIR_GLSL}
#endif`;
ShaderChunk.fog_fragment = `#ifdef USE_FOG
  if (uFilm.x > 0.5) gl_FragColor.rgb = through(gl_FragColor.rgb, vFogRay);
  else { // the start page is printed from a plainer picture
    float fogD = length(vFogRay); vec3 fogR = vFogRay / max(fogD, 1e-4); float fogY = max(cameraPosition.y + vFogRay.y * 0.5, 0.0);
    float fogK = 1.0 - exp(-fogD * fogDensity * (0.35 + 0.65 * exp(-fogY * 0.012)) - pow(fogD * fogDensity * 0.55, 2.0));
    gl_FragColor.rgb = mix(gl_FragColor.rgb, mix(uHaze.rgb, uSunGlow.rgb, pow(max(dot(fogR, uSky.xyz), 0.0), 5.0) * uSunGlow.a), clamp(fogK, 0.0, 0.96));
  }
  ${GRADE_NOW} ${ENCODE}
  if (uPass.x > 0.5) gl_FragColor.a = length(vFogRay);
#endif`;

// ------------------------------------------------------------------ what shines back
const PROBE = `uniform vec4 uProbe; uniform sampler2D tProbeA, tProbeB;
  /** The street around, as it looks along r from p. The walls are taken to stand some way off, so it shifts as you walk. */
  vec3 around(vec3 p, vec3 r, float rough){ vec3 d = normalize(r + clamp((p - uProbe.xyz) / 34.0, -0.7, 0.7)); vec2 o = octa(d); o = clamp(o, 0.006, 0.994); float l = rough * 7.0; vec3 c = textureLod(tProbeB, o, l).rgb; return uProbe.w < 1.0 ? mix(textureLod(tProbeA, o, l).rgb, c, uProbe.w) : c; }`;
ShaderChunk.fog_pars_fragment = ShaderChunk.fog_pars_fragment.replace('#endif', `#if defined( STANDARD )\n ${PROBE}\n#endif\n#endif`);
/** The mirror picture, looked up for this very eye: the reflected ray is followed as far as the picture says it goes. */
export const MIRROR = `uniform vec4 uMirror; uniform mat4 uMirrorM; uniform sampler2D tMirror;
  vec4 mirrored(vec3 p, vec3 n, float rough){
    vec3 v = normalize(p - cameraPosition), r = reflect(v, n); r.y = max(r.y, 0.01); r = normalize(r); float t = 18.0, l = rough * 9.0; vec4 c = vec4(0.0); vec2 q = vec2(0.0); vec3 low = vec3(cameraPosition.x, 2.0 * uMirror.y - cameraPosition.y, cameraPosition.z); float s = distance(p, low);
    for (int i = 0; i < 3; i++) { vec4 h = uMirrorM * vec4(p + r * t, 1.0); q = h.xy / max(h.w, 0.01) * 0.5 + 0.5; c = textureLod(tMirror, clamp(q, 0.002, 0.998), i < 2 ? 0.0 : l); if (i < 2) t = clamp(c.a - s, 0.5, 4000.0); }
    vec2 e = smoothstep(vec2(0.0), vec2(0.05), q) * smoothstep(vec2(0.0), vec2(0.05), 1.0 - q); return vec4(c.rgb, e.x * e.y); }`;
{ const a = 'radiance += iblRadiance;'; if (!ShaderChunk.lights_fragment_maps.includes(a)) throw new Error('three has changed its reflections');
  ShaderChunk.lights_fragment_maps = ShaderChunk.lights_fragment_maps.replace(a, `#if defined( USE_FOG ) && defined( STANDARD )
    if (uPass.z > 0.5 && material.roughness < 0.6) { vec3 rw = normalize(inverseTransformDirection(reflect(-geometryViewDir, geometryNormal), viewMatrix)); iblRadiance = mix(around(cameraPosition + vFogRay, rw, material.roughness), iblRadiance, smoothstep(0.35, 0.6, material.roughness)); }
  #endif
  ${a}`); }

// ------------------------------------------------------------------ the light
{ // clouds pass over the land
  const a = 'directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap', b = ShaderChunk.lights_fragment_begin; if (!b.includes(a)) throw new Error('three has changed its sun light');
  ShaderChunk.lights_fragment_begin = b.replace(a, `#ifdef USE_FOG\n if (uFilm.x > 0.5 && directLight.visible) directLight.color *= cloudShade(cameraPosition + vFogRay);\n#endif\n${a}`);
}
// Lamps, blasts and powers light every lit surface: walls, road, cars, people and the hero's own hands. A diffuse part and a tight shine, no shadows, no extra draw calls.
ShaderChunk.lights_fragment_end += `
#if defined( USE_FOG ) && defined( STANDARD )
  if (uFilm.x > 0.5) for (int i = 0; i < ${FLASHES}; i++) {
    vec4 fl = uFlash[i * 2]; if (fl.w <= 0.0) continue; vec3 fd = fl.xyz - cameraPosition - vFogRay; float fq = dot(fd, fd) / (fl.w * fl.w); if (fq >= 1.0) continue;
    vec3 fv = normalize(mat3(viewMatrix) * fd); float fn = dot(fv, normal); fq = 1.6 * (1.0 - fq) * (1.0 - fq) / (1.0 + fq * 36.0);
    reflectedLight.directDiffuse += uFlash[i * 2 + 1].rgb * fq * clamp(fn * 0.85 + 0.15, 0.0, 1.0) * diffuseColor.rgb;
    float fa = roughnessFactor * roughnessFactor + 0.02, fh = max(dot(normal, normalize(fv + geometryViewDir)), 0.0), fg = fa / (fh * fh * (fa * fa - 1.0) + 1.0); reflectedLight.directSpecular += uFlash[i * 2 + 1].rgb * fq * min(fg * fg * 0.02, 4.0) * clamp(fn * 4.0, 0.0, 1.0);
  }
#endif`;
