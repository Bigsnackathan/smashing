import { DataTexture, DoubleSide, Material, MeshDepthMaterial, MeshStandardMaterial, RGBADepthPacking } from 'three';
import { FILM, MIRROR } from './Film';
import { L, LAYERS, REVEAL, WINDOWS, type Surfaces } from './TextureLab';

const BODY_GLSL = `
  uniform highp sampler2D uBodies;
  vec4 bodyQ; vec3 bodyP;
  vec3 qrot(vec4 q, vec3 v){ return v + 2.0*cross(q.xyz, cross(q.xyz, v) + q.w*v); }
  void loadBody(float id){
    int i = int(id + 0.5) * 2;
    bodyP = texelFetch(uBodies, ivec2(i,0), 0).xyz;
    bodyQ = texelFetch(uBodies, ivec2(i+1,0), 0);
  }
`;

/** Damage painted on the surface itself: cracks that branch and widen, then soot. Two bits each, and one for dead lights. */
const WOUND = `void wounded(inout vec3 c, inout vec3 light) {
  float ck = mod(vWd, 4.0), so = mod(floor(vWd / 4.0), 4.0);
  if (ck > 0.5) {
    vec2 q = vCUv * 5.2 + vLR.y * 3.0; q += 0.3 * vec2(sin(q.y * 2.3 + sin(q.x * 5.1) * 0.4), sin(q.x * 1.9 + sin(q.y * 6.3) * 0.4)); vec2 ip = floor(q), fp = fract(q); float a = 9.0, b = 9.0; vec2 ia = ip, ib = ip;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 o = vec2(float(x), float(y)); vec2 r = o + vec2(h21(ip + o), h21(ip + o + 17.3)) - fp; float d = dot(r, r); if (d < a) { b = a; ib = ia; a = d; ia = ip + o; } else if (d < b) { b = d; ib = ip + o; } }
    float e = sqrt(b) - sqrt(a), k = h21(ia + ib), part = step(k, 0.12 + ck * 0.2), w = (0.004 + ck * 0.008) * (0.5 + k * 2.0), aa = min(fwidth(e), 0.3) + 0.003;
    float line = clamp((w + aa * 0.5 - e) / aa, 0.0, 1.0) * part, far = clamp(1.3 - aa * 4.0, 0.0, 1.0);
    c = mix(c, c * 0.16, line * far); c *= 1.0 - 0.045 * ck; light *= 1.0 - 0.6 * line;
  }
  if (so > 0.5) { float n = h21(floor(vWP.xz * 3.0) + floor(vWP.y * 3.0)) * 0.12, up = 0.5 + 0.5 * sin(vWP.x * 1.7 + vWP.z * 1.3 + sin(vWP.y * 1.1) * 2.0); c *= 1.0 - clamp(so * 0.26 + up * 0.14 - n, 0.0, 0.93); light *= 1.0 - so * 0.33; }
}`;

/** Close-up grain per layer: which of the four, and how many times it repeats in a metre. 0 stones in tar, 1 masonry, 2 metal and paint, 3 soil and growth. */
const GRAIN = (() => {
  const t: [number, number][] = Array.from({ length: LAYERS }, () => [1, 1.1]), set = (g: number, k: number, ...l: number[]) => l.forEach((i) => (t[i] = [g, k]));
  set(0, 0.9, L.ASPHALT, L.ROAD, L.CROSSWALK, L.PARKING, L.ROOF, L.SHINGLE); set(2, 1.2, L.METAL, L.METAL_WIN, L.ROLLDOOR, L.CURTAIN, L.CURTAIN_DARK, L.STEEL, L.HAZARD, L.SIDING_WIN, L.SIDING_DOOR, L.VICTORIAN, L.WOOD, L.FLOOR, L.LOBBY); set(3, 1.3, L.GRASS, L.DIRT, L.LITTER, L.CARPET); set(1, 0.45, L.REDROCK, L.BUNKER); set(1, 1.6, L.SAND, L.SIDEWALK); return t;
})();
const TABLES = `const vec2 GRAIN[${LAYERS}] = vec2[](${GRAIN.map(([a, b]) => `vec2(${a}.0, ${b.toFixed(2)})`).join(', ')});
  const float REVEAL[${LAYERS}] = float[](${Array.from({ length: LAYERS }, (_, i) => (REVEAL[i] ?? 0).toFixed(3)).join(', ')});
  const vec4 PANE[${LAYERS * 2}] = vec4[](${Array.from({ length: LAYERS }, (_, i) => [0, 1].map((k) => { const w = WINDOWS[i]?.[k] ?? WINDOWS[i]?.[0] ?? [2, 2, 2, 2]; return `vec4(${w.map((x) => x.toFixed(4)).join(', ')})`; }).join(', ')).join(', ')});`;
const NOISE = `float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
  float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }`;
/** Rain on standing water: rings that open and fade, three at a time. */
const RINGS = `vec2 rings(vec2 p, float t){ vec2 g = vec2(0.0); for (int k = 0; k < 3; k++) { float s = 0.45 + float(k) * 0.2; vec2 q = p * s * 3.0 + float(k) * 7.3, c = floor(q); float o = h21(c), a = fract(t * 1.3 + o); vec2 d = fract(q) - 0.3 - 0.4 * vec2(o, fract(o * 17.0)); float l = length(d) + 1e-3, w = l - a * 0.32; g += d / l * sin(w * 60.0) * exp(-w * w * 900.0) * (1.0 - a); } return g; }`;
const uniformsFor = (tex: Surfaces) => ({ uCity: { value: tex.color }, uRelief: { value: tex.relief }, uGrain: { value: tex.detail }, uClock: FILM.uClock });
/** Shade in corners belongs to light from all around, not to the sun. */
const SHADE = 'reflectedLight.indirectDiffuse *= aoK; reflectedLight.indirectSpecular *= mix(aoK, 1.0, 0.3);';

/** Natural ground: four materials blended per vertex, rock projected from the side on cliffs. */
export function terrainMaterial(tex: Surfaces): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ roughness: 0.96 });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniformsFor(tex));
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aTint; attribute vec4 aSplat; attribute vec4 aMix; varying vec3 vT; varying vec4 vS; varying vec3 vM; varying vec3 vWP; varying vec3 vWN;')
      .replace('#include <begin_vertex>', 'vec3 transformed = position; vT = aTint.rgb * 2.0078; vS = aSplat; vM = aMix.xyz; vWP = position; vWN = normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      uniform mediump sampler2DArray uCity, uRelief, uGrain; varying vec3 vT; varying vec4 vS; varying vec3 vM; varying vec3 vWP; varying vec3 vWN; ${NOISE} float aoK; vec4 rel; vec2 slope;
      float tw; // where two grounds meet, the stones and blades of the one stand out of the other instead of fading into it
      void lay(inout vec3 c, float w, vec2 uv, float l){ if (w < 0.01) return; vec4 a = texture(uCity, vec3(uv, l)); vec3 r = texture(uRelief, vec3(uv, l)).rgb; w *= w * (0.12 + 3.0 * a.a * a.a); tw += w; c += w * a.rgb; rel += w * vec4(r.rg * 2.0 - 1.0, r.b, a.a * 2.04); }`)
      .replace('#include <map_fragment>', `
        vec2 gu = vec2(vWP.x, -vWP.z) / 6.0; vec2 g2 = vec2(gu.x * 0.83 - gu.y * 0.56, gu.x * 0.56 + gu.y * 0.83) * 0.21; vec3 gc = vec3(0.0); rel = vec4(0.0); tw = 1e-4; vec3 an = abs(vWN); bool alongZ = an.x > an.z; float cliff = 0.0; float d0 = length(vFogRay), far = smoothstep(12.0, 70.0, d0);
        float rag = 1.0 + 0.9 * (vn(vWP.xz * 0.5) * 0.6 + vn(vWP.xz * 2.3) * 0.4 - 0.5); vec4 S = vec4(vS.xyz * vec3(rag, 1.0, 2.0 - rag), vS.w * rag); float lit = vM.x * (2.0 - rag), moss = lit * smoothstep(0.42, 0.62, vn(vWP.xz * 0.09 + 7.0) * 0.6 + vn(vWP.xz * 0.6) * 0.4) * 0.75; lit -= moss; S.z += moss;
        if (S.x > 0.01) { lay(gc, S.x * (1.0 - 0.6 * far), gu, ${L.SAND}.0); if (far > 0.0) lay(gc, S.x * 0.6 * far, g2, ${L.SAND}.0); }
        if (S.y > 0.01) { // bedrock: seen from the side on a cliff and from above on a ledge, laid down in beds that weather at different rates
          float top = smoothstep(0.6, 0.86, an.y), ax = smoothstep(-0.12, 0.12, an.x - an.z), h = alongZ ? vWP.z : vWP.x; vec3 rk = vec3(0.0); vec4 keepR = rel; float keepW = tw; rel = vec4(0.0); tw = 1e-4; float sc = mix(1.0, 0.37, far);
          lay(rk, (1.0 - top) * ax, vec2(vWP.z, vWP.y * 1.33) * sc / 9.0, ${L.REDROCK}.0); lay(rk, (1.0 - top) * (1.0 - ax), vec2(vWP.x, vWP.y * 1.33) * sc / 9.0, ${L.REDROCK}.0); lay(rk, top, gu * 0.9, ${L.REDROCK}.0); rk /= tw; rel /= tw;
          float v = clamp(dot(rk, vec3(0.7, 1.6, 2.0)) / 0.46, 0.35, 1.9), bed = vWP.y + 3.2 * vn(vWP.xz * 0.026) + 0.8 * vn(vWP.xz * 0.13), b1 = vn(vec2(bed * 0.34, 3.0)), b2 = vn(vec2(bed * 1.5, 9.0)), pale = smoothstep(0.62, 0.86, b2) * smoothstep(0.3, 0.6, b1), dark = smoothstep(0.5, 0.82, vn(vec2(h * 0.33, vWP.y * 0.035))) * smoothstep(0.25, 0.7, vn(vec2(h * 1.3, vWP.y * 0.06 + 4.0))) * (1.0 - top), seam = 1.0 - smoothstep(0.0, 0.06, abs(b2 - 0.5)) * (1.0 - far * 0.6);
          vec3 red = mix(mix(vec3(0.27, 0.085, 0.04), vec3(0.42, 0.17, 0.085), b1), vec3(0.56, 0.36, 0.22), pale), grey = mix(mix(vec3(0.12, 0.115, 0.11), vec3(0.24, 0.235, 0.225), b1), vec3(0.34, 0.33, 0.3), pale);
          rk = mix(red, grey, vM.z) * v; rk = mix(rk, vec3(0.075, 0.05, 0.04), dark * 0.62); rk *= 1.0 - 0.45 * seam * (1.0 - top); rel.y += (vn(vec2((bed + 0.16) * 1.5, 9.0)) - vn(vec2((bed - 0.16) * 1.5, 9.0))) * -2.2 * (1.0 - top) * (1.0 - 0.7 * far);
          float w = S.y * S.y * 2.0; rel = keepR + rel * w; tw = keepW + w; gc += rk * w; cliff = S.y * (1.0 - top); }
        if (S.z > 0.01) { lay(gc, S.z * (1.0 - 0.6 * far), gu, ${L.GRASS}.0); if (far > 0.0) lay(gc, S.z * 0.6 * far, g2, ${L.GRASS}.0); }
        if (S.w > 0.01) lay(gc, S.w, gu, ${L.DIRT}.0);
        if (lit > 0.01) lay(gc, lit, gu, ${L.LITTER}.0);
        gc /= tw; rel /= tw;
        float near = 1.0 - smoothstep(8.0, 22.0, d0); slope = rel.xy; aoK = clamp(rel.w, 0.4, 1.0);
        if (near > 0.0) { vec2 du = (cliff > 0.5 ? vec2(alongZ ? vWP.z : vWP.x, vWP.y) : vec2(vWP.x, -vWP.z)) * 1.1; vec4 d = texture(uGrain, vec3(du, cliff > 0.5 || vS.x > 0.5 ? 1.0 : 3.0)); slope += (d.rg * 2.0 - 1.0) * near * 0.8; gc *= mix(1.0, d.b * 2.2, near * 0.75); }
        gc *= vT * (0.66 + 0.6 * vn(vWP.xz * 0.035) * (0.5 + vn(vWP.xz * 0.21)) + 0.14 * vn(vWP.xz * 1.7)); float sn = vn(vWP.xz * vec2(0.9, 0.35)) + 0.5 * vn(vWP.xz * vec2(3.1, 1.1)), sno = smoothstep(0.2, 0.55, vM.y + 0.35 * (rel.z - 0.6) - 0.3 * cliff); if (vM.y > 0.01) { vec2 q = vWP.xz; slope = mix(slope, vec2(vn((q + vec2(0.2, 0.0)) * vec2(0.9, 0.35)) - vn((q - vec2(0.2, 0.0)) * vec2(0.9, 0.35)), vn((q + vec2(0.0, 0.3)) * vec2(0.9, 0.35)) - vn((q - vec2(0.0, 0.3)) * vec2(0.9, 0.35))) * vec2(1.2, -1.2), sno); aoK = mix(aoK, 1.0, sno); } diffuseColor.rgb = mix(gc, vec3(0.74, 0.79, 0.86) * (0.9 + 0.1 * sn), sno); diffuseColor.rgb *= 1.0 - 0.32 * uHaze.w * (1.0 - vM.y);`)
      .replace('#include <normal_fragment_maps>', `{ vec3 ax = cliff > 0.5 ? (alongZ ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0)) : vec3(1.0, 0.0, 0.0), ay = cliff > 0.5 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, -1.0); vec3 wn = normalize(vWN) + (ax * slope.x + ay * slope.y) * (1.0 - vM.y * 0.8) * 0.9; normal = normalize(mat3(viewMatrix) * wn); }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(mix(max(rel.z, 0.6), 0.55, vM.y) - 0.3 * uHaze.w * (1.0 - vM.y), 0.2, 1.0);').replace('#include <aomap_fragment>', SHADE);
  };
  m.customProgramCacheKey = () => 'terrain';
  return m;
}

/**
 * One material for every city surface: intact facades, ground, roofs, fractured shards and debris.
 * aData = (layer, random, body slot low byte, high byte). Bodies are looked up in a texture so all debris is one draw call.
 */
export function cityMaterial(tex: Surfaces, bodies: DataTexture | null): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ roughness: 0.92, metalness: 0, side: DoubleSide });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniformsFor(tex), { uMirror: FILM.uMirror, uMirrorM: FILM.uMirrorM, tMirror: FILM.tMirror });
    if (bodies) s.uniforms.uBodies = { value: bodies };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aTint; attribute vec4 aData; attribute vec2 aUv;
        varying vec2 vCUv; varying vec4 vTint; varying vec3 vWN; varying vec3 vWP; flat varying vec2 vLR; flat varying float vWd;
        ${bodies ? 'varying vec3 vOP, vON;' : ''} ${bodies ? BODY_GLSL : ''}`)
      .replace('#include <beginnormal_vertex>', `
        vec3 objectNormal = normal;
        ${bodies ? 'vON = normal; loadBody(aData.z + mod(aData.w, 8.0) * 256.0); objectNormal = qrot(bodyQ, objectNormal);' : ''}
        vWN = objectNormal;`)
      .replace('#include <begin_vertex>', `
        vec3 transformed = position;
        ${bodies ? 'vOP = position; transformed = qrot(bodyQ, transformed) + bodyP;' : ''}
        vCUv = aUv; vTint = aTint; vLR = vec2(aData.x, aData.y); vWd = floor(aData.w / 8.0 + 0.01); ${bodies ? '' : `if (aData.z > 0.5) { float sd = mod(aData.z, 4.0); transformed -= (sd < 0.5 ? vec3(0.0, 0.0, 1.0) : sd < 1.5 ? vec3(1.0, 0.0, 0.0) : sd < 2.5 ? vec3(0.0, 0.0, -1.0) : vec3(-1.0, 0.0, 0.0)) * floor(aData.z / 4.0) * 0.021 * smoothstep(34.0, 63.0, distance(transformed, cameraPosition)); }`} vWP = transformed;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform mediump sampler2DArray uCity, uRelief, uGrain; uniform float uClock;
        varying vec2 vCUv; varying vec4 vTint; varying vec3 vWN; varying vec3 vWP; flat varying vec2 vLR; flat varying float vWd; ${bodies ? 'varying vec3 vOP, vON;' : '\n#define vOP vWP\n#define vON vWN\n'}
        float glassMask, pud, aoK, roughK, metalK, dampK, mirrorK, waterK; vec3 roomLight, slopeW, waterN; ${NOISE} ${TABLES} ${RINGS} ${MIRROR}
        ${WOUND}`)
      .replace('#include <map_fragment>', `
        int layer = int(vLR.x + 0.5); float lf = float(layer), away = length(vFogRay); vec2 cuv = vCUv; roomLight = vec3(0.0); slopeW = vec3(0.0); mirrorK = 0.0; waterK = 0.0; waterN = vec3(0.0, 1.0, 0.0);
        vec3 wN = normalize(gl_FrontFacing ? vWN : -vWN), eyeV = vFogRay / max(away, 1e-4);
        vec2 dx = dFdx(vCUv), dy = dFdy(vCUv); vec3 px = dFdx(vWP), py = dFdy(vWP); float det = dx.x * dy.y - dx.y * dy.x; vec3 Tw = vec3(0.0), Bw = vec3(0.0); if (abs(det) > 1e-14) { Tw = (px * dy.y - py * dx.y) / det; Bw = (py * dx.x - px * dy.x) / det; } // metres per repeat, along and up the surface
        // Panes sit deep in the wall: what is seen through the opening is shifted, and at a slant the side of the opening shows
        float reveal = 0.0, depth = REVEAL[layer]; vec3 side = vec3(0.0);
        if (depth > 0.0 && gl_FrontFacing && away < 160.0 && vTint.a > 0.02) {
          vec2 f = fract(vCUv); vec4 w = PANE[layer * 2]; if (f.x > w.z + 0.02) w = PANE[layer * 2 + 1]; w += vec4(-0.016, -0.018, 0.016, 0.018);
          if (f.x > w.x && f.x < w.z && f.y > w.y && f.y < w.w) {
            float dn = max(-dot(eyeV, wN), 0.06), fade = 1.0 - smoothstep(90.0, 160.0, away); vec3 go = eyeV * (depth * fade / dn); vec2 mv = vec2(dot(go, Tw) / max(dot(Tw, Tw), 1e-6), dot(go, Bw) / max(dot(Bw, Bw), 1e-6)), q = f + mv, hit = clamp(q, w.xy, w.zw); vec2 over = abs(q - hit) / max(abs(mv), vec2(1e-5)); float o = max(over.x, over.y);
            if (o > 0.0) { reveal = 1.0 - o; side = over.x > over.y ? normalize(Tw) * -sign(mv.x) : normalize(Bw) * -sign(mv.y); q = f + mv * reveal; q = over.x > over.y ? vec2(mv.x > 0.0 ? w.z + 0.03 : w.x - 0.03, q.y) : vec2(q.x, mv.y > 0.0 ? w.w + 0.035 : w.y - 0.035); }
            cuv = floor(vCUv) + q; } }
        vec4 cityTexel = textureGrad(uCity, vec3(cuv, lf), dx, dy), rel = textureGrad(uRelief, vec3(cuv, lf), dx, dy);
        bool lit = abs(vTint.a - 0.502) < 0.02; glassMask = lit ? 0.0 : smoothstep(0.5, 0.8, cityTexel.a) * step(0.02, vTint.a) * step(reveal, 0.0); aoK = cityTexel.a > 0.5 ? 1.0 : cityTexel.a * 2.04; roughK = rel.b; metalK = rel.a; vec2 sl = (rel.rg * 2.0 - 1.0); sl /= sqrt(max(1.0 - dot(sl, sl), 0.15)); slopeW = (length(Tw) > 0.0 ? normalize(Tw) * sl.x + normalize(Bw) * sl.y : vec3(0.0)) * (gl_FrontFacing ? 1.0 : 0.0);
        diffuseColor.rgb = cityTexel.rgb * mix(vTint.rgb * 2.0, vec3(1.0), glassMask);
        if (reveal > 0.0) { slopeW = vec3(0.0); wN = side; aoK *= mix(1.0, 0.45, reveal); diffuseColor.rgb *= mix(1.0, 0.7, reveal); }
        float up = smoothstep(0.7, 0.95, abs(vWN.y)); vec2 mq = mix(vec2(vOP.x + vOP.z, vOP.y * 0.35), vOP.xz, up);
        float big = vn(mq * 0.11), mid = vn(mq * 0.63 + 9.0); diffuseColor.rgb *= mix(1.0, 0.74 + 0.5 * big * (0.6 + 0.8 * mid), 1.0 - glassMask); roughK = clamp(roughK + (mid - 0.5) * 0.16 * (1.0 - glassMask), 0.02, 1.0); // weathering, so no two stretches look the same
        if (layer == ${L.REDROCK}) { float bed = vOP.y + 1.6 * vn(vOP.xz * 0.09), b1 = vn(vec2(bed * 0.34, 3.0)), b2 = vn(vec2(bed * 1.5, 9.0)); float v = clamp(dot(cityTexel.rgb, vec3(0.7, 1.6, 2.0)) / 0.46, 0.4, 1.8); diffuseColor.rgb = mix(mix(vec3(0.27, 0.085, 0.04), vec3(0.42, 0.17, 0.085), b1), vec3(0.56, 0.36, 0.22), smoothstep(0.62, 0.86, b2) * smoothstep(0.3, 0.6, b1)) * v * (0.6 + 0.5 * big) * (vTint.r * 1.8) * (1.0 - 0.4 * (1.0 - smoothstep(0.0, 0.06, abs(b2 - 0.5)))); } // the same beds as in the cliffs
        bool road = layer >= ${L.ASPHALT} && layer <= ${L.CROSSWALK} || layer == ${L.PARKING};
        if (road && vWN.y > 0.5) {
          vec4 b = texture(uCity, vec3(vWP.zx * 0.0531 + 0.31, ${L.ASPHALT}.0)); diffuseColor.rgb *= 0.55 + b.g * 6.2; // a second, larger pattern
          vec2 c = vWP.xz / vec2(7.3, 9.1), i = floor(c), f = (c - i) * vec2(7.3, 9.1); float r = h21(i + 3.0); if (r > 0.66) { vec2 o = vec2(0.8 + 2.0 * fract(r * 7.0), 0.9 + 3.0 * fract(r * 13.0)), z = vec2(1.6 + 2.6 * fract(r * 23.0), 1.4 + 3.6 * fract(r * 37.0)), e = min(f - o, o + z - f); float k = min(e.x, e.y); if (k > 0.0) { diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.042, 0.042, 0.045) * (0.8 + 0.5 * mid) + diffuseColor.rgb * 0.25, 0.8); roughK = 0.82; if (k < 0.07) { diffuseColor.rgb *= 0.35; roughK = 0.45; } } } // repairs, their seams sealed with tar
          if (layer == ${L.ROAD} && away < 90.0) { vec2 m = vec2(vCUv.x * 14.0, vCUv.y * 8.0); float row = floor(m.y / 16.0), pick = h21(vec2(row, floor(vWP.x / 60.0) + floor(vWP.z / 60.0) * 7.0)); vec2 q = m - vec2(pick < 0.5 ? 4.9 : 8.8, row * 16.0 + 4.0 + 7.0 * pick); float l = length(q);
            if (pick > 0.25 && l < 0.44) { float ring = smoothstep(0.35, 0.36, l), w = step(0.42, fract(q.x * 9.0)) * step(0.42, fract(q.y * 9.0)) * step(l, 0.3); diffuseColor.rgb = l > 0.4 ? vec3(0.09) : mix(vec3(0.11, 0.10, 0.095) * (0.8 + 0.6 * w), vec3(0.012), step(0.35, l)); metalK = l < 0.35 ? 0.75 : 0.0; roughK = 0.42 - 0.12 * w; slopeW = vec3(0.0); aoK = mix(1.0, 0.4, ring); } // manhole covers
            vec2 g = vec2(min(m.x, 14.0 - m.x) - 0.42, mod(m.y, 24.0) - 5.0); vec2 a = abs(g) - vec2(0.24, 0.45); if (max(a.x, a.y) < 0.0) { float bar = step(0.45, fract(g.y * 11.0)); bool rim = max(a.x, a.y) > -0.045; diffuseColor.rgb = rim ? vec3(0.12) : mix(vec3(0.004), vec3(0.1), bar); metalK = rim || bar > 0.5 ? 0.7 : 0.0; roughK = 0.5; slopeW = vec3(0.0); } } // drains along the kerb
        }
        float near = (1.0 - smoothstep(9.0, 24.0, away)) * (1.0 - glassMask);
        if (near > 0.0) { vec3 an = abs(vON); vec2 gr = GRAIN[layer]; vec2 q = (an.y > 0.7 ? vec2(vOP.x, -vOP.z) : an.x > an.z ? vec2(vOP.z, vOP.y) : vec2(vOP.x, vOP.y)) * gr.y; vec4 d = textureLod(uGrain, vec3(q, gr.x), log2(max(away, 0.4) * gr.y * 512.0 * 0.0012)); vec2 k = (d.rg * 2.0 - 1.0) * near * 0.7; vec3 ax = an.y > 0.7 || an.z >= an.x ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0), ay = an.y > 0.7 ? vec3(0.0, 0.0, -1.0) : vec3(0.0, 1.0, 0.0); slopeW += ax * k.x + ay * k.y; diffuseColor.rgb *= mix(1.0, 0.35 + d.b * 1.48, near * 0.8); roughK = clamp(roughK - (d.b - 0.44) * 0.35 * near, 0.03, 1.0); }
        // Less sky reaches the foot of a wall and the floor of a narrow street
        aoK *= 1.0 - 0.42 * uFilm.x * (1.0 - up) * exp(-max(vWP.y, 0.0) * 0.42); diffuseColor.rgb *= 1.0 - 0.22 * uFilm.x * (1.0 - up) * exp(-max(vWP.y, 0.0) * 1.6) * (0.5 + mid);
        bool open = vWN.y > 0.5 && layer != ${L.CARPET} && layer != ${L.PLASTER} && layer != ${L.WOOD} && layer != ${L.FLOOR}; dampK = uHaze.w * (layer == ${L.CARPET} || layer == ${L.PLASTER} || layer == ${L.FLOOR} || layer == ${L.WOOD} ? 0.0 : 1.0) * (1.0 - glassMask);
        pud = 0.0; if (open && uHaze.w > 0.02) { float pn = vn(vWP.xz * 0.22) * 0.62 + vn(vWP.xz * 0.9) * 0.3 + big * 0.08, lo = 0.7 - 0.3 * uHaze.w; pud = smoothstep(lo, lo + 0.05, pn) * smoothstep(0.02, 0.3, uHaze.w); }
        diffuseColor.rgb *= 1.0 - dampK * (0.42 - 0.2 * metalK) * (1.0 - 0.5 * pud); roughK = mix(roughK, roughK * 0.42 + 0.05, dampK * (up > 0.5 ? 1.0 : 0.6)); // damp stone is darker and smoother
        if (pud > 0.0) { roughK = mix(roughK, 0.03, pud); metalK *= 1.0 - pud; diffuseColor.rgb *= 1.0 - 0.45 * pud; slopeW *= 1.0 - pud; aoK = mix(aoK, 1.0, pud); if (uHaze.w > 0.6 && away < 30.0) { vec2 g = rings(vWP.xz, uClock) * (1.0 - away / 30.0); slopeW += vec3(g.x, 0.0, g.y) * 0.22 * pud; } }
        if (layer == ${L.FLOOR}) pud = 0.0;
        if (uMirror.x > 0.5 && vWN.y > 0.9 && abs(vWP.y - uMirror.y) < 0.35) mirrorK = layer == ${L.FLOOR} ? 1.0 : open ? max(pud, dampK * 0.75) : 0.0;
        if (glassMask > 0.01) {
          if (gl_FrontFacing) {
            // Interior mapping: a cheap box room behind every pane.
            vec3 n = normalize(vWN), v = eyeV;
            vec3 t = normalize(vec3(n.z, 0.0, -n.x) + 1e-5);
            vec3 d = vec3(dot(v,t)/4.0, v.y/3.6, -dot(v,n)/4.5) + 1e-5;
            vec2 cell = floor(cuv);
            vec3 p = vec3(fract(cuv), 0.0);
            vec3 k = (step(0.0, d) - p) / d;
            float tm = min(k.x, min(k.y, k.z));
            vec3 h = p + d*tm;
            float r = h21(cell + vLR.y*0.37);
            vec3 wall = mix(vec3(0.42,0.36,0.29), vec3(0.28,0.33,0.38), r);
            vec3 c = tm == k.z ? wall * (0.7 + 0.3*step(0.12, abs(h.x - r))) : tm == k.y ? (d.y > 0.0 ? vec3(0.75) * (0.5 + step(abs(h.x-0.5),0.12)*step(abs(h.z-0.5),0.3)*4.5) : wall*0.4) : wall*0.65;
            if (tm == k.z && r > 0.38) { vec2 sh = vec2(h.x*9.0, h.y*6.5), sc = floor(sh), sf = fract(sh); float good = h21(sc + cell*3.1), on = step(sf.y, 0.35 + 0.5*good) * step(0.1, sf.x) * step(h.y, 0.62) * step(0.18, h21(sc.yx + cell)); c = mix(c * step(0.08, sf.y), 0.25 + 0.6*vec3(good, fract(good*7.3), fract(good*13.7)), on * 0.8); } // stocked shelves on the back wall
            else if (tm == k.z) c = mix(c, vec3(0.5,0.42,0.3) * (0.6 + 0.6*h21(cell + 5.0)), step(abs(h.x - 0.5), 0.2) * step(abs(h.y - 0.55), 0.14)); // or a picture
            bool shop = layer == ${L.SHOP_A} || layer == ${L.SHOP_B} || layer == ${L.SHOP_C};
            if (shop) { // the room that is really there: open right through to the far windows, a shelf in the bays that have one
              vec3 D = vec3(dot(v, t), v.y, -dot(v, n)) + 1e-5, Q = vec3(fract(cuv) * vec2(length(Tw), length(Bw)), 0.0); float th = length(Bw) - 0.4, tz = 13.0 / max(D.z, 1e-4), ty = D.y < 0.0 ? -Q.y / D.y : max(th - Q.y, 0.0) / D.y; tm = min(tz, ty); h = Q + D * tm;
              c = tz < ty ? mix(vec3(0.42, 0.39, 0.34), vec3(0.75, 0.8, 0.86), step(abs(fract(h.x / 4.0) - 0.5), 0.4) * step(abs(h.y - 1.5), 0.9)) : D.y < 0.0 ? vec3(0.07, 0.085, 0.16) * (0.8 + 0.4 * h21(floor(h.xz * 9.0))) : vec3(0.3, 0.28, 0.25); h.z = h.z / 16.0;
              float ts = 2.1 / max(D.z, 1e-4); vec3 S = Q + D * ts; float sx = S.x - length(Tw) * 0.5; if (mod(vLR.y + 0.5, 8.0) < 5.0 && ts < tm && abs(sx) < 0.82 && S.y < 2.0) { float row = S.y / 0.4, fy = fract(row), k1 = h21(floor(vec2(sx * 6.0, row)) + 3.0); if (abs(sx) > 0.77 || fy < 0.12) c = vec3(0.45, 0.44, 0.42); else if (fy < 0.72) c = k1 < 0.25 ? vec3(0.7, 0.12, 0.08) : k1 < 0.5 ? vec3(0.85, 0.6, 0.12) : k1 < 0.75 ? vec3(0.1, 0.25, 0.6) : vec3(0.15, 0.45, 0.2); h.z = 0.1; } }
            float bl = shop ? 0.0 : h21(cell*2.3 + vLR.y*0.11); if (bl > 0.72 && fract(cuv.y) > 1.9 - bl*1.5) c = vec3(0.62,0.56,0.46) * (0.75 + 0.25*step(0.35, fract(cuv.y*22.0))); // blinds
            float lit = step(mix(0.72, 0.62, uSky.w), h21(cell*1.7 + vLR.y)) * step(vWd, 15.5);
            roomLight = c * mix(0.10 * (1.0 - 0.8 * uSky.w), mix(0.5, 1.5, uSky.w), lit) * mix(vec3(0.8,0.9,1.0), r < 0.22 ? vec3(0.72,0.88,1.0) : vec3(1.0, 0.62 + 0.3*r, 0.26 + 0.34*r), lit) * (lit > 0.5 ? 0.55 + 0.75*r : 1.0) * (1.0 - 0.55*h.z);
          } else {
            // Looking out: haze above, rooftops across the way, street below
            vec3 v = eyeV; float az = atan(v.x, v.z)*9.0, e = v.y / max(0.05, length(v.xz)), roof = 0.05 + 0.3*h21(vec2(floor(az), 3.0)), day = 1.0 - 0.9*uSky.w; vec3 sk = skyLow(v) * 1.1;
            float win = step(0.35, fract(az*5.0)) * step(0.4, fract(e*26.0)); roomLight = e > roof ? sk : e > -0.03 ? mix(vec3(0.34,0.29,0.24), vec3(0.2,0.2,0.22), h21(vec2(floor(az), 8.0))) * day * (1.0 - 0.45*win) + win*uSky.w*step(0.6, h21(floor(vec2(az*5.0, e*26.0))))*vec3(0.9,0.6,0.3) : vec3(0.13,0.13,0.14) * day;
          }
          bool tower = layer == ${L.CURTAIN} || layer == ${L.CURTAIN_DARK} || layer == ${L.LOBBY} || layer == ${L.OFFICE}; vec2 pane = floor(cuv * 2.0); slopeW = vec3(h21(pane + vLR.y) - 0.5, h21(pane + 7.0) - 0.5, h21(pane + 3.0) - 0.5) * 0.022; // no two panes hang quite straight
          diffuseColor.rgb = mix(diffuseColor.rgb, gl_FrontFacing ? tower ? vec3(0.30, 0.36, 0.40) : vec3(0.16, 0.18, 0.19) : vec3(0.02), glassMask); metalK = mix(metalK, gl_FrontFacing ? tower ? 0.55 : 0.35 : 0.0, glassMask); aoK = mix(aoK, 1.0, glassMask);
          float fres = pow(1.0 - max(-dot(eyeV, wN), 0.0), 5.0); roomLight *= (1.0 - fres) * (tower ? 0.62 : 0.85);
        }
        if (!gl_FrontFacing && glassMask < 0.5) { diffuseColor.rgb = vec3(0.42,0.39,0.34) * (0.85 + 0.25*vn(mq*1.3)); metalK = 0.0; roughK = 0.95; }
        if (vWd > 0.5) wounded(diffuseColor.rgb, roomLight);`)
      .replace('#include <normal_fragment_maps>', 'if (reveal > 0.0) normal = normalize(mat3(viewMatrix) * wN); normal = normalize(normal + mat3(viewMatrix) * slopeW / length(viewMatrix[0].xyz));')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughK;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metalK;')
      .replace('#include <emissivemap_fragment>', `totalEmissiveRadiance += roomLight * glassMask; if (lit) totalEmissiveRadiance += vTint.rgb * vTint.rgb * 4.0 * (layer == ${L.SIGN} ? cityTexel.r : 1.0) * mix(0.55, 2.6, uSky.w) * step(vWd, 15.5);`)
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
        if (mirrorK > 0.01) { vec4 mr = mirrored(vWP, normalize(vec3(0.0, 1.0, 0.0) + slopeW * vec3(0.35, 0.0, 0.35)), roughnessFactor); radiance = mix(radiance, mr.rgb, mr.a * mirrorK); }`)
      .replace('#include <aomap_fragment>', SHADE);
  };
  m.customProgramCacheKey = () => (bodies ? 'city-b' : 'city');
  return m;
}

export function bodyDepthMaterial(bodies: DataTexture): Material {
  const m = new MeshDepthMaterial({ depthPacking: RGBADepthPacking, side: DoubleSide });
  m.onBeforeCompile = (s) => {
    s.uniforms.uBodies = { value: bodies };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n attribute vec4 aData; ${BODY_GLSL}`)
      .replace('#include <begin_vertex>', 'loadBody(aData.z + mod(aData.w, 8.0) * 256.0); vec3 transformed = qrot(bodyQ, position) + bodyP;');
  };
  m.customProgramCacheKey = () => 'city-depth';
  return m;
}
