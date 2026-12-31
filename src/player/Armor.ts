import { BufferAttribute, BufferGeometry, Matrix4, MeshDepthMaterial, MeshStandardMaterial, RGBADepthPacking, type Skeleton, SkinnedMesh, Vector4 } from 'three';
import { unzip } from './People';
import type { CharacterUniforms } from './CharacterModel';

/** The baked plates of the suit (see tools/bake-armor.mjs and tools/armor-design.mjs). */
class ArmorData {
  /** Names of the pieces that fly on their own, and how strongly built he is inside. */
  pieces: string[] = []; build = 0.3; private map: Record<string, [number, number]> = {}; private buf!: ArrayBuffer; private base = 0;
  async load() { const r = await fetch(new URL('people/armor.bin', document.baseURI)); if (!r.ok) throw new Error(`armor.bin: ${r.status}`); this.buf = await unzip(r); const n = new DataView(this.buf).getUint32(0, true), h = JSON.parse(new TextDecoder().decode(new Uint8Array(this.buf, 4, n))); this.pieces = h.pieces; this.build = h.build; this.map = h.map; this.base = 4 + n; }
  get<T>(T: new (b: ArrayBuffer, at: number, n: number) => T, key: string) { const [at, n] = this.map[key]; return new T(this.buf, this.base + at, n); }
}
export const armor = new ArmorData();
export const MAX = 40;

/** Where each piece is on its way: every vertex knows its piece, so one draw call carries them all. */
const PLACE = `
  attribute vec4 aUv, aMat; attribute vec3 aOpen, aFlap, aPivot; uniform vec4 uP[${MAX}], uS[${MAX}]; uniform float uFlap;
  vec3 turned(vec3 v, vec4 s){ float a = length(s.xyz); if (a < 1e-4) return v; vec3 k = s.xyz/a; float c = cos(a), n = sin(a); return v*c + cross(k, v)*n + k*dot(k, v)*(1.0 - c); }`;
const MOVE = `
  int pc = int(aMat.y + 0.5); vec4 pp = uP[pc], ps = uS[pc]; transformed += aFlap*uFlap + aOpen*max(pp.w, 0.0);
  transformed = aPivot + turned(transformed - aPivot, ps); if (pp.w < 0.0) transformed = vec3(0.0, -50.0, 0.0);`;

function plates(u: CharacterUniforms, own: Record<string, { value: unknown }>) {
  const m = new MeshStandardMaterial({ roughness: 0.35, metalness: 0 });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, own, { uGlow: u.glow, uTime: u.time });
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>${PLACE}\nvarying vec4 vU; varying vec4 vM; varying vec3 vRest; varying float vFlash;`)
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nobjectNormal = turned(objectNormal, uS[int(aMat.y + 0.5)]);')
      .replace('#include <begin_vertex>', `#include <begin_vertex>${MOVE}\nvU = aUv; vM = aMat; vRest = position; vFlash = ps.w;`)
      .replace('#include <skinning_vertex>', '#include <skinning_vertex>\ntransformed += pp.w < 0.0 ? vec3(0.0) : pp.xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec4 vU; varying vec4 vM; varying vec3 vRest; varying float vFlash; uniform vec3 uGlow; uniform float uTime, uLive, uHurt, uHeat;
      float h3(vec3 p){ p = fract(p*0.1031*7.3); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y)*p.z); }
      float nz(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.0 - 2.0*f); return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z); }
      float cut(float d, float w){ return 1.0 - smoothstep(w*0.45, w, abs(d)); }`)
      .replace('#include <map_fragment>', `
        int kind = int(vM.x + 0.5), style = int(vM.w + 0.5); vec2 c = vU.xy, hs = vU.zw, e2 = hs - abs(c); float e = min(e2.x, e2.y), dist = length(vViewPosition), near = smoothstep(5.0, 1.2, dist), ao = vM.z;
        // Machined detail, measured in metres from the edges of each plate, so it stays crisp right in front of the eyes
        float g = 0.0, lit = 0.0, bolt = 0.0;
        if (style == 1) { g = cut(e - 0.0085, 0.0011)*step(0.22, fract((c.x - c.y)*11.0 + 0.1)); bolt = 1.0 - smoothstep(0.0016, 0.0023, length(e2 - 0.0155)); }
        else if (style == 3) g = smoothstep(0.25, 0.42, abs(fract(c.y*150.0) - 0.5))*step(0.0045, e)*0.7;
        else if (style == 5) g = cut(e - 0.0045, 0.0009);
        else if (style == 6) { g = cut(e - 0.0095, 0.0011); lit = step(abs(c.x), 0.0016)*step(abs(c.y - hs.y*0.2), hs.y*0.36); }
        else if (style == 7) { g = max(cut(abs(c.x) - hs.x*0.66 + c.y*0.22, 0.0012), cut(e - 0.007, 0.0009)*step(abs(c.x), hs.x*0.6)); bolt = 1.0 - smoothstep(0.0015, 0.0022, length(vec2(abs(c.x) - hs.x*0.8, abs(c.y) - hs.y*0.62))); }
        else if (style == 8) { float q = c.y + hs.y*0.5; g = cut(e - 0.004, 0.0008); if (q > 0.0 && q < 0.05 && abs(c.x) > 0.007 && e2.x > 0.0035) g = max(g, smoothstep(0.22, 0.32, abs(fract(q*140.0) - 0.5))); }
        else if (style == 9) { g = cut(e - 0.0055, 0.0008); if (abs(c.x) > hs.x*0.45 && abs(c.x) < hs.x*0.78) g = max(g, cut(c.y + abs(c.x)*0.5, 0.0009)); }
        else if (style == 10) { g = cut(e - 0.009, 0.0011); if (abs(c.x) < hs.x*0.34 && c.y > hs.y*0.05 && c.y < hs.y*0.62) g = max(g, smoothstep(0.2, 0.3, abs(fract((c.y - abs(c.x)*0.6)*75.0) - 0.5))); }
        else if (style == 11) { if (e2.y > 0.006) g = smoothstep(0.2, 0.3, abs(fract(c.x*150.0) - 0.5))*step(0.004, e2.x); }
        else if (style == 12) lit = step(hs.x*0.86, c.x);
        g *= near; bolt *= near;
        float grit = nz(vRest*190.0)*0.5 + nz(vRest*47.0)*0.5, wear = smoothstep(0.0021, 0.0004, e + (grit - 0.5)*0.0042)*near, burnt = smoothstep(1.02 - uHurt*0.62, 1.16 - uHurt*0.62, nz(vRest*13.0)*0.72 + grit*0.36);
        vec3 col = kind == 0 ? vec3(0.66,0.635,0.58) : kind == 1 ? vec3(0.036,0.042,0.05) : kind == 4 ? vec3(0.3,0.315,0.33) : kind == 3 ? vec3(0.006,0.02,0.022) : kind == 5 ? vec3(0.021,0.025,0.031) : vec3(0.02);
        float metal = kind == 4 ? 0.85 : kind == 1 ? 0.35 : 0.0, rough = kind == 0 ? 0.3 : kind == 1 ? 0.42 : kind == 4 ? 0.36 : kind == 3 ? 0.07 : 0.6;
        if (kind == 0) { col *= 0.93 + 0.1*grit; col = mix(col, vec3(0.2,0.21,0.22), wear*0.7); metal = wear*0.6; } else if (kind == 4 || kind == 1) col *= 1.0 + wear*1.3;
        if (kind == 5) col *= 0.55 + 0.75*mix(0.5, 0.5 + 0.5*sin((vRest.y + abs(vRest.x)*0.55)*900.0), near);
        if (kind != 2 && kind != 3) { col = mix(col, vec3(0.018,0.016,0.015), burnt*0.85); rough = mix(rough + (grit - 0.5)*0.14, 0.85, burnt); }
        col *= mix(1.0, 0.13, g); col = mix(col, vec3(0.1), bolt*0.8); metal = mix(metal, 0.8, bolt); rough += g*0.3; if (kind == 2) lit = style == 2 ? smoothstep(0.1, 0.16, abs(fract((c.y + abs(c.x)*0.6)*62.0) - 0.5) + (1.0 - near)) : 1.0;
        diffuseColor.rgb = col*mix(0.42, 1.0, ao);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(rough, 0.05, 1.0);').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metal;')
      .replace('#include <normal_fragment_maps>', `{ vec3 px = dFdx(vViewPosition), py = dFdy(vViewPosition), ga = cross(py, normal), gb = cross(normal, px); float det = dot(px, ga), h = (g - bolt)*0.0005; normal = normalize(abs(det)*normal - sign(det)*(dFdx(h)*ga + dFdy(h)*gb)); }`)
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.indirectDiffuse *= mix(0.4, 1.0, ao)*(1.0 - g*0.6); reflectedLight.indirectSpecular *= ao*ao*(1.0 - g*0.8);')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        { float K = HDR ? 1.0 : 0.3, rim = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 3.0), beat = 0.86 + 0.14*sin(uTime*2.6 - vRest.y*7.0);
          totalEmissiveRadiance += uGlow*lit*uLive*beat*(2.3 + uHeat*4.0)*K;
          if (kind == 3) { float line = cut(c.y - 0.001, 0.0026)*smoothstep(1.0, 0.75, abs(c.x)/hs.x), scan = 0.5 + 0.5*sin(c.x*30.0 - uTime*1.6); totalEmissiveRadiance += uGlow*uLive*(0.05 + 0.16*smoothstep(-hs.y, hs.y, -c.y) + rim*0.5 + line*(1.6 + scan))*K; }
          totalEmissiveRadiance += uGlow*vFlash*(0.12 + rim*1.5 + smoothstep(0.004, 0.0, e)*3.0)*K*2.0; if (kind == 0) totalEmissiveRadiance += vec3(0.6,0.75,0.8)*rim*ao*0.1*mix(1.0, 0.3, uSky.w)*K; }`);
  };
  m.customProgramCacheKey = () => 'armor'; return m;
}

/** The suit on the hero's own bones. pos and spin are written by the suit system, one entry per piece. */
export function buildArmor(skeleton: Skeleton, u: CharacterUniforms, light: boolean, build: number) {
  const f = (a: ArrayLike<number>, k: number) => Float32Array.from(a, (v) => v * k), q = light ? 'light.' : 'fine.', n = armor.get(Uint8Array, q + 'bone').length, pos = Array.from({ length: MAX }, () => new Vector4(0, 0, 0, -1)), spin = Array.from({ length: MAX }, () => new Vector4(0, 0, 0, 0));
  const own = { uP: { value: pos }, uS: { value: spin }, uFlap: { value: 0 }, uLive: { value: 1 }, uHurt: { value: 0 }, uHeat: { value: 0 } }, bones = armor.get(Uint8Array, q + 'bone'), si = new Uint8Array(n * 4), sw = new Uint8Array(n * 4); for (let i = 0; i < n; i++) { si[i * 4] = bones[i]; sw[i * 4] = 255; }
  const attrs = { position: new BufferAttribute(f(armor.get(Int16Array, q + 'pos'), 1 / 16000), 3), normal: new BufferAttribute(f(armor.get(Int8Array, q + 'nor'), 1 / 127), 3), aUv: new BufferAttribute(f(armor.get(Int16Array, q + 'uv'), 1 / 30000), 4), aMat: new BufferAttribute(Float32Array.from(armor.get(Uint8Array, q + 'mat'), (v, i) => (i % 4 === 2 ? v / 255 : v)), 4), aOpen: new BufferAttribute(f(armor.get(Int8Array, q + 'open'), 1 / 1000), 3), aFlap: new BufferAttribute(f(armor.get(Int8Array, q + 'flap'), 1 / 800), 3), aPivot: new BufferAttribute(f(armor.get(Int16Array, q + 'pivot'), 1 / 16000), 3), skinIndex: new BufferAttribute(si, 4), skinWeight: new BufferAttribute(sw, 4, true) };
  const mat = plates(u, own), depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking }); depth.onBeforeCompile = (s) => { Object.assign(s.uniforms, own); s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>${PLACE}`).replace('#include <begin_vertex>', `#include <begin_vertex>${MOVE}`).replace('#include <skinning_vertex>', '#include <skinning_vertex>\ntransformed += pp.w < 0.0 ? vec3(0.0) : pp.xyz;'); }; depth.customProgramCacheKey = () => 'armor-depth';
  const mesh = (key: string, name: string) => { const g = new BufferGeometry(); for (const [k, a] of Object.entries(attrs)) g.setAttribute(k, a); g.setIndex(new BufferAttribute(armor.get(Uint16Array, q + key), 1)); const s = new SkinnedMesh(g, mat); s.bindMode = 'detached' as never; s.bind(skeleton, new Matrix4()); s.castShadow = s.receiveShadow = true; s.frustumCulled = false; s.customDepthMaterial = depth; s.name = name; s.visible = false; return s; };
  return { body: mesh('idx', 'armor'), head: mesh('idxh', 'helmet'), pos, spin, u: own, build };
}
export type Suit = ReturnType<typeof buildArmor>;
