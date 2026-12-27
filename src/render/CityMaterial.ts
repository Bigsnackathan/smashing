import { DataTexture, DoubleSide, Material, MeshDepthMaterial, MeshStandardMaterial, RGBADepthPacking, ShaderChunk, ShaderLib, Texture, Vector3 } from 'three';
import { L } from './TextureLab';

// Aerial perspective: haze thins with height and glows toward the sun. View space is scaled with the
// player's body, so distances are converted back to world metres first.
export const SUN = new Vector3(-0.62, 0.40, 0.42).normalize();
/** The hour, shared by every material: sun direction and night, haze colour and wetness, glow around the sun and its strength.
 *  Plain float arrays, because three copies vectors but passes these on by reference. */
export const uSky = new Float32Array([-0.7, 0.45, 0.5, 0]), uHaze = new Float32Array(4), uGlow = new Float32Array(4);
/** While playing: how far the cinema grade is on (0 on the printed start page), then how much dust hangs in the air, then the glow of a lit city at night. */
export const uFilm = new Float32Array(4);
/** Light thrown by street lamps, blasts and powers: four of [x, y, z, reach] and [r, g, b, 0]. Reach 0 is off and costs one comparison. */
export const FLASHES = 4, uFlash = new Float32Array(FLASHES * 8);
for (const l of Object.values(ShaderLib) as { uniforms: Record<string, unknown> }[]) if (l.uniforms.fogColor) Object.assign(l.uniforms, { uSky: { value: uSky }, uHaze: { value: uHaze }, uSunGlow: { value: uGlow }, uFilm: { value: uFilm }, uFlash: { value: uFlash } });
// Filmic curve that keeps colours alive in bright light, where the usual one washes them out
ShaderChunk.tonemapping_pars_fragment = ShaderChunk.tonemapping_pars_fragment.replace('vec3 CustomToneMapping( vec3 color ) { return color; }', `vec3 CustomToneMapping( vec3 color ) {
  color *= toneMappingExposure; float l = dot(color, vec3(0.2126, 0.7152, 0.0722)); color = max(mix(vec3(l), color, 1.16), 0.0); color = mix(color, vec3(l), smoothstep(1.2, 9.0, l) * 0.45);
  return clamp((color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14), 0.0, 1.0); }`);
ShaderChunk.fog_pars_vertex = '#ifdef USE_FOG\n varying vec3 vFogRay;\n#endif';
ShaderChunk.fog_vertex = `#ifdef USE_FOG
  vFogRay = (transpose(mat3(viewMatrix)) * mvPosition.xyz) / dot(viewMatrix[0].xyz, viewMatrix[0].xyz);
#endif`;
ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG
  uniform vec3 fogColor; varying vec3 vFogRay; uniform float fogDensity; uniform vec4 uSky, uHaze, uSunGlow, uFilm, uFlash[8];
#endif`;
ShaderChunk.fog_fragment = `#ifdef USE_FOG
  float fogD = length(vFogRay); vec3 fogR = vFogRay / max(fogD, 1e-4);
  float fogY = max(cameraPosition.y + vFogRay.y * 0.5, 0.0);
  float fogK = 1.0 - exp(-fogD * fogDensity * (0.35 + 0.65 * exp(-fogY * 0.012)) - pow(fogD * fogDensity * 0.55, 2.0));
  float fogS = pow(max(dot(fogR, uSky.xyz), 0.0), 5.0);
  vec3 fogC = mix(uHaze.rgb, uSunGlow.rgb, fogS * uSunGlow.a);
  // A second, low layer: streets fill with haze while the towers stand clear of it, so far reads as far and tall as tall
  float fogH = exp(-max(cameraPosition.y + vFogRay.y, 0.0) * 0.024);
  fogK = 1.0 - (1.0 - fogK) * (1.0 - 0.8 * uFilm.x * fogH * (1.0 - exp(-max(fogD - 25.0, 0.0) * fogDensity * 4.0))); fogC += vec3(0.30, 0.165, 0.07) * uFilm.z * fogH; // a city at night glows from below
  float fogW = uFilm.x * uFilm.y * fogH * (1.0 - exp(-fogD * 0.022)); fogK = 1.0 - (1.0 - fogK) * (1.0 - fogW); fogC = mix(fogC, fogC * vec3(1.04, 0.95, 0.84), clamp(fogW * 2.0, 0.0, 1.0));
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogC, clamp(fogK, 0.0, 0.96));
#endif`;

// Lamps, blasts and powers light every lit surface: walls, road, cars, people and the hero's own hands. No shadows, no extra draw calls.
ShaderChunk.lights_fragment_end += `
#if defined( USE_FOG ) && defined( STANDARD )
  if (uFilm.x > 0.0) for (int i = 0; i < ${FLASHES}; i++) {
    vec4 fl = uFlash[i * 2]; if (fl.w <= 0.0) continue; vec3 fd = fl.xyz - cameraPosition - vFogRay; float fq = dot(fd, fd) / (fl.w * fl.w); if (fq >= 1.0) continue;
    float fn = dot(normalize(mat3(viewMatrix) * fd), normal); fq = (1.0 - fq) * (1.0 - fq) / (1.0 + fq * 9.0);
    reflectedLight.directDiffuse += uFlash[i * 2 + 1].rgb * fq * clamp(fn * 0.85 + 0.15, 0.0, 1.0) * diffuseColor.rgb;
  }
#endif`;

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

/** Relief from the texture itself: mortar, planks, cracks and pebbles catch the low sun. */
const BUMP = `
  if (glassMask < 0.5) {
    float bs = 1.0/512.0; vec3 lw = vec3(0.35,0.5,0.15); float ly = floor(vLR.x + 0.5);
    float b0 = dot(cityTexel.rgb, lw), bu = dot(texture(uCity, vec3(vCUv + vec2(bs,0.0), ly)).rgb, lw) - b0, bv = dot(texture(uCity, vec3(vCUv + vec2(0.0,bs), ly)).rgb, lw) - b0;
    vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition); vec2 du = dFdx(vCUv), dv = dFdy(vCUv); float dt = du.x*dv.y - du.y*dv.x;
    float fade = (1.0 - smoothstep(0.002, 0.008, max(length(du), length(dv)))) * (1.0 - pud * 0.9);
    if (abs(dt) > 1e-12 && fade > 0.01) { vec3 T = normalize((sx*dv.y - sy*du.y) * sign(dt)), Bt = normalize((sy*du.x - sx*dv.x) * sign(dt)); normal = normalize(normal - (T*bu + Bt*bv) * 3.2 * fade); }
  } else normal = normalize(normal + 0.03*(vec3(h21(floor(vCUv*2.0)+vLR.y), h21(floor(vCUv*2.0)+7.0), 0.5)-0.5));`;

/** Natural ground: four materials blended per vertex, rock projected from the side on cliffs. */
export function terrainMaterial(tex: Texture): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ roughness: 0.96 });
  m.onBeforeCompile = (s) => {
    s.uniforms.uCity = { value: tex };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aTint; attribute vec4 aSplat; attribute vec4 aMix; varying vec3 vT; varying vec4 vS; varying vec3 vM; varying vec3 vWP; varying vec3 vWN;')
      .replace('#include <begin_vertex>', 'vec3 transformed = position; vT = aTint.rgb * 2.0078; vS = aSplat; vM = aMix.xyz; vWP = position; vWN = normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform mediump sampler2DArray uCity; varying vec3 vT; varying vec4 vS; varying vec3 vM; varying vec3 vWP; varying vec3 vWN; float th(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); } float tn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(th(i), th(i+vec2(1,0)), f.x), mix(th(i+vec2(0,1)), th(i+vec2(1,1)), f.x), f.y); }')
      .replace('#include <map_fragment>', `
        vec2 gu = vec2(vWP.x, -vWP.z) / 6.0; vec2 g2 = vec2(gu.x * 0.83 - gu.y * 0.56, gu.x * 0.56 + gu.y * 0.83) * 0.21; vec3 gc = vec3(0.0); float ry = vWP.y / 9.0;
        if (vS.x > 0.01) gc += vS.x * mix(texture(uCity, vec3(gu, ${L.SAND}.0)).rgb, texture(uCity, vec3(g2, ${L.SAND}.0)).rgb, 0.55);
        if (vS.y > 0.01) { vec3 an = abs(vWN); vec3 rk = mix(texture(uCity, vec3(vWP.z/12.0, ry, ${L.REDROCK}.0)).rgb, texture(uCity, vec3(vWP.x/12.0, ry, ${L.REDROCK}.0)).rgb, smoothstep(-0.15, 0.15, an.z - an.x)); if (vM.z > 0.01) { vec3 st = texture(uCity, vec3(an.x > an.z ? vWP.z/14.0 : vWP.x/14.0, vWP.y/14.0 + (vWP.x + vWP.z)*0.03, ${L.CONCRETE}.0)).rgb; float cr = 0.72 + 0.5 * fract(sin(dot(floor(vWP.xz * 0.4 + vWP.y * 0.3), vec2(12.9, 78.2))) * 43758.5) * 0.12; rk = mix(rk, st * vec3(0.50, 0.50, 0.52) * cr, vM.z); } gc += vS.y * rk; }
        if (vS.z > 0.01) gc += vS.z * mix(texture(uCity, vec3(gu, ${L.GRASS}.0)).rgb, texture(uCity, vec3(g2, ${L.GRASS}.0)).rgb, 0.55);
        if (vS.w > 0.01) gc += vS.w * texture(uCity, vec3(gu, ${L.DIRT}.0)).rgb;
        if (vM.x > 0.01) gc += vM.x * texture(uCity, vec3(gu, ${L.LITTER}.0)).rgb;
        gc *= vT * (0.72 + 0.5 * tn(vWP.xz * 0.035) * (0.5 + tn(vWP.xz * 0.21)) + 0.12 * tn(vWP.xz * 1.7)); diffuseColor.rgb = mix(gc, vec3(0.86, 0.9, 0.96) * (0.86 + 0.5 * gc.g), vM.y);`);
  };
  m.customProgramCacheKey = () => 'terrain';
  return m;
}

/**
 * One material for every city surface: intact facades, ground, roofs, fractured shards and debris.
 * aData = (layer, random, body slot low byte, high byte). Bodies are looked up in a texture so all debris is one draw call.
 */
export function cityMaterial(tex: Texture, bodies: DataTexture | null, detail = true): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ roughness: 0.92, metalness: 0, side: DoubleSide, envMapIntensity: 0.85 });
  m.onBeforeCompile = (s) => {
    s.uniforms.uCity = { value: tex };
    if (bodies) s.uniforms.uBodies = { value: bodies };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aTint; attribute vec4 aData; attribute vec2 aUv;
        varying vec2 vCUv; varying vec4 vTint; varying vec3 vWN; varying vec3 vWP; flat varying vec2 vLR; flat varying float vWd;
        ${bodies ? BODY_GLSL : ''}`)
      .replace('#include <beginnormal_vertex>', `
        vec3 objectNormal = normal;
        ${bodies ? 'loadBody(aData.z + mod(aData.w, 8.0) * 256.0); objectNormal = qrot(bodyQ, objectNormal);' : ''}
        vWN = objectNormal;`)
      .replace('#include <begin_vertex>', `
        vec3 transformed = position;
        ${bodies ? 'transformed = qrot(bodyQ, transformed) + bodyP;' : ''}
        vCUv = aUv; vTint = aTint; vLR = vec2(aData.x, aData.y); vWd = floor(aData.w / 8.0 + 0.01); vWP = transformed;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform mediump sampler2DArray uCity;
        varying vec2 vCUv; varying vec4 vTint; varying vec3 vWN; varying vec3 vWP; flat varying vec2 vLR; flat varying float vWd;
        float glassMask; vec3 roomLight; float pud;
        float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
        float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
        ${WOUND}`)
      .replace('#include <map_fragment>', `
        vec4 cityTexel = texture(uCity, vec3(vCUv, floor(vLR.x + 0.5)));
        glassMask = cityTexel.a * step(0.02, vTint.a);
        roomLight = vec3(0.0);
        diffuseColor.rgb = cityTexel.rgb * mix(vTint.rgb * 2.0, vec3(1.0), glassMask);
        float up = smoothstep(0.7, 0.95, abs(vWN.y)); vec2 mq = mix(vec2(vWP.x + vWP.z, vWP.y * 0.35), vWP.xz, up);
        diffuseColor.rgb *= mix(1.0, 0.76 + 0.44 * vn(mq * 0.11) * (0.6 + 0.8 * vn(mq * 0.63 + 9.0)), 1.0 - glassMask); // weathering, so no two stretches look the same
        diffuseColor.rgb *= 1.0 - 0.34 * uFilm.x * (1.0 - up) * exp(-max(vWP.y, 0.0) * 0.42); // less sky reaches the foot of a wall
        pud = uHaze.w * step(0.5, vWN.y) * step(1.6, abs(vLR.x - 27.5)); // carpets, plaster and floorboards stay dry
         if (pud > 0.01) { float pn = vn(vWP.xz * 0.22) * 0.65 + vn(vWP.xz * 0.9) * 0.35; pud = mix(pud * 0.45, 1.0, smoothstep(0.72 - 0.25 * uHaze.w, 0.8 - 0.25 * uHaze.w, pn)) * min(1.0, uHaze.w * 1.6); diffuseColor.rgb *= 1.0 - 0.5 * pud; }
        if (glassMask > 0.01) {
          if (gl_FrontFacing) {
            // Interior mapping: a cheap box room behind every pane.
            vec3 n = normalize(vWN), v = normalize(vWP - cameraPosition);
            vec3 t = normalize(vec3(n.z, 0.0, -n.x) + 1e-5);
            vec3 d = vec3(dot(v,t)/4.0, v.y/3.6, -dot(v,n)/4.5) + 1e-5;
            vec2 cell = floor(vCUv);
            vec3 p = vec3(fract(vCUv), 0.0);
            vec3 k = (step(0.0, d) - p) / d;
            float tm = min(k.x, min(k.y, k.z));
            vec3 h = p + d*tm;
            float r = h21(cell + vLR.y*0.37);
            vec3 wall = mix(vec3(0.42,0.36,0.29), vec3(0.28,0.33,0.38), r);
            vec3 c = tm == k.z ? wall * (0.7 + 0.3*step(0.12, abs(h.x - r))) : tm == k.y ? (d.y > 0.0 ? vec3(0.75) * (0.5 + step(abs(h.x-0.5),0.12)*step(abs(h.z-0.5),0.3)*2.5) : wall*0.4) : wall*0.65;
            if (tm == k.z && r > 0.38) { vec2 sh = vec2(h.x*9.0, h.y*6.5), sc = floor(sh), sf = fract(sh); float good = h21(sc + cell*3.1), on = step(sf.y, 0.35 + 0.5*good) * step(0.1, sf.x) * step(h.y, 0.62) * step(0.18, h21(sc.yx + cell)); c = mix(c * step(0.08, sf.y), 0.25 + 0.6*vec3(good, fract(good*7.3), fract(good*13.7)), on * 0.8); } // stocked shelves on the back wall
            else if (tm == k.z) c = mix(c, vec3(0.5,0.42,0.3) * (0.6 + 0.6*h21(cell + 5.0)), step(abs(h.x - 0.5), 0.2) * step(abs(h.y - 0.55), 0.14)); // or a picture
            float bl = h21(cell*2.3 + vLR.y*0.11); if (bl > 0.72 && fract(vCUv.y) > 1.9 - bl*1.5) c = vec3(0.62,0.56,0.46) * (0.75 + 0.25*step(0.35, fract(vCUv.y*22.0))); // blinds
            float lit = step(mix(0.62, 0.66, uSky.w), h21(cell*1.7 + vLR.y)) * step(vWd, 15.5);
            roomLight = c * mix(0.24 * (1.0 - 0.88 * uSky.w), mix(0.62, 0.8, uSky.w), lit) * mix(vec3(0.8,0.9,1.0), r < 0.22 ? vec3(0.72,0.88,1.0) : vec3(1.0, 0.62 + 0.3*r, 0.26 + 0.34*r), lit) * (lit > 0.5 ? 0.55 + 0.75*r : 1.0) * (1.0 - 0.55*h.z);
          } else {
            // Looking out: haze above, rooftops across the way, street below
            vec3 v = normalize(vWP - cameraPosition); float az = atan(v.x, v.z)*9.0, e = v.y / max(0.05, length(v.xz)), roof = 0.05 + 0.3*h21(vec2(floor(az), 3.0)), day = 1.0 - 0.9*uSky.w; vec3 sk = mix(uHaze.rgb*1.05, uHaze.rgb*vec3(0.45,0.62,0.9), smoothstep(0.1, 1.2, e)) * mix(1.0, 0.6, uSky.w);
            float win = step(0.35, fract(az*5.0)) * step(0.4, fract(e*26.0)); roomLight = e > roof ? sk : e > -0.03 ? mix(vec3(0.34,0.29,0.24), vec3(0.2,0.2,0.22), h21(vec2(floor(az), 8.0))) * day * (1.0 - 0.45*win) + win*uSky.w*step(0.6, h21(floor(vec2(az*5.0, e*26.0))))*vec3(0.9,0.6,0.3) : vec3(0.13,0.13,0.14) * day;
          }
          diffuseColor.rgb = mix(diffuseColor.rgb, gl_FrontFacing ? vec3(0.3,0.35,0.4) : vec3(0.02), glassMask);
        }
        if (!gl_FrontFacing && glassMask < 0.5) diffuseColor.rgb = vec3(0.42,0.39,0.34) * (0.85 + 0.25*vn(mq*1.3));
        if (vWd > 0.5) wounded(diffuseColor.rgb, roomLight);`)
      .replace('#include <normal_fragment_maps>', detail ? BUMP : 'if (glassMask > 0.5) normal = normalize(normal + 0.02*(vec3(h21(floor(vCUv*2.0)+vLR.y), h21(floor(vCUv*2.0)+7.0), 0.5)-0.5));')
      .replace('#include <roughnessmap_fragment>', 'float cityLum = dot(cityTexel.rgb, vec3(0.33)); float roughnessFactor = mix(mix(clamp(1.02 - cityLum*0.28, 0.55, 1.0), 0.06, pud * 0.92), 0.05, glassMask);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = gl_FrontFacing ? glassMask * 0.4 : 0.0;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += roomLight * glassMask;');
  };
  m.customProgramCacheKey = () => ((bodies ? 'city-b' : 'city') + detail);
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
