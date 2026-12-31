import { Bone, BufferAttribute, BufferGeometry, Color, DataTexture, DoubleSide, Group, LinearFilter, LinearMipmapLinearFilter, Matrix4, type Mesh, MeshStandardMaterial, RepeatWrapping, Skeleton, SkinnedMesh, type Texture, Vector2, Vector3 } from 'three';
import { clamp, lerp } from '../core/util';
import { people } from './People';
import { armor, buildArmor } from './Armor';

/** Joints of the crowd's rest pose in metres: a T-pose facing -Z, right hand on +X. The hero has his own, baked with him. */
export const J = { arm: [0.18, 1.375, 0.01], fore: [0.44, 1.375, 0.01], leg: [0.088, 0.9, 0], shin: [0.095, 0.49, 0] } as const;

/**
 * The hero's bones. Each one stores a place and a turn away from the pose he was sculpted in, so nothing is lost to a rest pose.
 * The joints themselves move as he grows: wider shoulders, longer arms, bigger hands, on the same skin.
 */
export class Rig {
  readonly bones: Record<string, Bone> = {}; readonly list: Bone[] = []; readonly skeleton: Skeleton;
  /** Where each joint sits in the sculpted pose at the current build, by bone number, and a few points that are not bones. */
  readonly at: Vector3[] = []; readonly mark: Record<string, Vector3> = {}; readonly index: Record<string, number> = {}; readonly parent = people.rig.parent; private build = -1;
  constructor() {
    const r = people.rig; r.names.forEach((n, i) => { const b = new Bone(); b.name = n; this.list.push(b); this.bones[n] = b; this.index[n] = i; this.at.push(new Vector3()); }); for (const k of Object.keys(r.leanX)) this.mark[k] = new Vector3();
    this.skeleton = new Skeleton(this.list, this.list.map(() => new Matrix4())); this.grow(0);
  }
  grow(k: number) {
    if (Math.abs(k - this.build) < 1e-4) return; this.build = k; const { lean, strong, leanX, strongX } = people.rig, mix = (o: Vector3, a: number[], b: number[]) => o.set(lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k));
    this.at.forEach((o, i) => { mix(o, lean[i], strong[i]); this.skeleton.boneInverses[i].makeTranslation(-o.x, -o.y, -o.z); }); for (const n in this.mark) mix(this.mark[n], leanX[n], strongX[n]);
  }
}

const NOISE = `
  float n3h(vec3 p){ p = fract(p*vec3(0.1031,0.103,0.0973)*7.3); p += dot(p, p.yxz+33.33); return fract((p.x+p.y)*p.z); }
  float n3(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
    return mix(mix(mix(n3h(i),n3h(i+vec3(1,0,0)),f.x),mix(n3h(i+vec3(0,1,0)),n3h(i+vec3(1,1,0)),f.x),f.y),
               mix(mix(n3h(i+vec3(0,0,1)),n3h(i+vec3(1,0,1)),f.x),mix(n3h(i+vec3(0,1,1)),n3h(i+vec3(1,1,1)),f.x),f.y),f.z); }`;

/** The woven suit under the armor spreads from the fingertips up the arms, then over the trunk to the feet. Positive where it has arrived. */
const SWEEP = `uniform float uSuit;
  float woven(vec3 p){ float ax = abs(p.x), far = ax > 0.24 && p.y < 1.45 ? clamp((0.57 - ax)/0.33, 0.0, 1.0)*0.5 : 0.5 + 0.5*clamp(length(vec2(p.x, p.y - 1.3))/1.32, 0.0, 1.0); return uSuit*1.12 - 0.06 - far + 0.03*sin(p.y*70.0)*sin(p.x*90.0 + p.z*60.0); }`;
const uniforms = () => ({ power: { value: 0 }, build: { value: 0 }, shirt: { value: 0 }, pants: { value: 0 }, strain: { value: 0 }, shoes: { value: 0 }, flush: { value: 0 }, tone: { value: new Color(0x3f7d2c) }, tint: { value: 1 }, glow: { value: new Color(0x9dff5a) }, pulse: { value: 0 }, time: { value: 0 }, flex: { value: new Vector2() }, hair: { value: new Color() }, rage: { value: 0 }, suit: { value: 0 } });
export type CharacterUniforms = ReturnType<typeof uniforms>;
const share = (s: { uniforms: Record<string, unknown> }, u: CharacterUniforms) => Object.assign(s.uniforms, { uPower: u.power, uBuild: u.build, uShirt: u.shirt, uPants: u.pants, uStrain: u.strain, uShoes: u.shoes, uFlush: u.flush, uTone: u.tone, uGlow: u.glow, uPulse: u.pulse, uTime: u.time, uFlex: u.flex, uHair: u.hair, uRage: u.rage, uSuit: u.suit });

/** Skin seen from a hand's width away: a small repeating picture of pores and fine creases (slope in RG, height in B). */
function pores() {
  const n = 128, C = 22, h = new Float32Array(n * n), px: number[] = [], py: number[] = [], rnd = (i: number) => { const s = Math.sin(i * 127.1) * 43758.5453; return s - Math.floor(s); }; for (let i = 0; i < C * C; i++) { px.push((i % C) + 0.15 + rnd(i) * 0.7); py.push(Math.floor(i / C) + 0.15 + rnd(i + 999) * 0.7); }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const u = (x / n) * C, v = (y / n) * C; let a = 9, b = 9; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const cx = Math.floor(u) + i, cy = Math.floor(v) + j, k = ((cy + C) % C) * C + ((cx + C) % C), d = Math.hypot(px[k] + cx - ((cx + C) % C) - u, py[k] + cy - ((cy + C) % C) - v); if (d < a) { b = a; a = d; } else if (d < b) b = d; } h[y * n + x] = Math.min(1, (b - a) * 2.2); }
  const o = new Uint8Array(n * n * 4), at = (x: number, y: number) => h[((y + n) % n) * n + ((x + n) % n)]; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) o.set([128 - (at(x + 1, y) - at(x - 1, y)) * 90, 128 - (at(x, y + 1) - at(x, y - 1)) * 90, at(x, y) * 255, 255], (y * n + x) * 4);
  const t = new DataTexture(o, n, n); t.wrapS = t.wrapT = RepeatWrapping; t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t;
}

function skinMaterial(u: CharacterUniforms, map: Texture, relief: Texture, pore: Texture, head: boolean) {
  const m = new MeshStandardMaterial({ map, normalMap: relief, roughness: 0.5 });
  m.onBeforeCompile = (s) => {
    share(s, u); s.uniforms.uPore = { value: pore };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aExtra, aCover; uniform float uShirt, uShoes; uniform vec2 uFlex; varying float vGrows; varying vec3 vRest; uniform float uSuit;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vRest = position; float under = aCover < 0.5 ? 0.0 : aCover < 1.5 ? 0.008*(1.0 - smoothstep(0.0, 0.7, uShirt)) : aCover < 2.5 ? 0.016 : 0.016*(1.0 - uShoes);
        ${head ? 'vGrows = aExtra;' : 'vGrows = 0.0; under -= aExtra * (position.x > 0.0 ? uFlex.y : uFlex.x); // a bent arm swells'}
        transformed -= normal * under * (1.0 - smoothstep(0.0, 0.9, uSuit));`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nuniform vec3 uTone, uGlow, uHair; uniform float uPulse, uTime, uPower, uFlush, uBuild; uniform sampler2D uPore; varying float vGrows; varying vec3 vRest; ${NOISE} ${SWEEP}`)
      // Light creeps a little way past the edge of the shade and comes back warmer, as it does through real skin
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>
        vec3 skinUnder;
        void RE_Direct_Skin( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
          float nl = dot(geometryNormal, directLight.direction), lit = saturate(nl), wrap = saturate((nl + 0.2) / 1.2); wrap *= wrap;
          reflectedLight.directSpecular += lit * directLight.color * BRDF_GGX(directLight.direction, geometryViewDir, geometryNormal, material);
          reflectedLight.directDiffuse += directLight.color * RECIPROCAL_PI * (material.diffuseContribution * lit + skinUnder * max(0.0, wrap - lit * 0.72));
        }
        #undef RE_Direct
        #define RE_Direct RE_Direct_Skin`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec4 rel = texture2D(normalMap, vNormalMapUv); vec3 fine = texture2D(uPore, vNormalMapUv*26.0).xyz;
        float big = smoothstep(0.1, 1.0, uBuild), shade = mix(1.0, rel.z, 0.35 + 0.65*big), vein = rel.w, near = smoothstep(3.2, 0.7, length(vViewPosition));`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float lum = dot(diffuseColor.rgb, vec3(0.3, 0.5, 0.2)), blood = clamp((diffuseColor.r - diffuseColor.g - 0.335)*9.0, 0.0, 1.0), blotch = n3(vRest*vec3(7.0,9.0,7.0) + 3.0);
        // The power colours the skin itself: deeper in the folds, warmer where blood runs close, paler over bone and tendon
        float g = dot(uTone, vec3(0.3,0.59,0.11)); vec3 pale = mix(uTone, vec3(g)*vec3(1.16,1.06,0.86), 0.34), warm = mix(uTone, vec3(g)*vec3(1.9,0.72,0.5), 0.4), deep = uTone*uTone*1.5 + uTone*0.18;
        vec3 tone = mix(uTone, pale, smoothstep(0.35, 0.8, blotch)*0.55 + max(0.0, rel.z - 0.9)*2.0*big*0.3); tone = mix(tone, warm, clamp(blood*0.75 + uFlush*0.22, 0.0, 0.85));
        diffuseColor.rgb = mix(deep, tone, smoothstep(0.05, 0.85, shade)) * (0.26 + 1.15*lum) * (0.9 + 0.16*fine.z*near) * mix(0.42, 1.0, shade);
        diffuseColor.rgb = mix(diffuseColor.rgb, deep*1.25, vein*smoothstep(0.25, 1.0, uBuild)*(0.4 + 0.35*uFlush));
        ${head ? 'diffuseColor.rgb = mix(diffuseColor.rgb, uHair*0.1, vGrows*0.93);' : ''}
        float wv = uSuit > 0.0 ? woven(vRest) : -1.0, worn = ${head ? 'smoothstep(1.51, 1.5, vRest.y)*' : ''}step(0.0, wv);
        // Woven suit: fine ribs that follow the body, darker in the valleys
        float rib = 0.5 + 0.5*sin((vRest.y + abs(vRest.x)*0.55)*900.0), hexa = n3(vRest*vec3(160.0)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.021,0.025,0.031)*(0.55 + 0.75*mix(0.5, rib, near) + 0.4*hexa)*mix(0.6, 1.0, shade), worn);
        skinUnder = mix(diffuseColor.rgb, uTone*vec3(1.25,0.82,0.55), 0.45) * vec3(1.15,0.86,0.72); skinUnder = mix(skinUnder, diffuseColor.rgb, worn);`)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = mix(0.68, 0.53, smoothstep(0.4, 0.8, blotch)*0.6 + big*0.4) + (0.62 - fine.z)*0.16*near + (1.0 - shade)*0.25${head ? ' + vGrows*0.2' : ''}; roughnessFactor = mix(roughnessFactor, 0.62, worn); // sweat on the high spots, dry in the folds`)
      .replace('#include <normal_fragment_maps>', 'normal = normalize(tbn * vec3((rel.xy*2.0 - 1.0039)*mix(0.35, 1.25, big) + (fine.xy*2.0 - 1.0039)*0.32*near*(1.0 - worn), 1.0));')
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.indirectDiffuse *= mix(0.35, 1.0, shade); reflectedLight.indirectSpecular *= shade*shade;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        { float rim = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 3.0); totalEmissiveRadiance += (uTone*0.42 + 0.02) * rim * shade * mix(0.42, 0.12, uSky.w) * (1.0 - worn*0.85); }
        float crack = vein * (0.6 + 0.4*sin(uTime*2.2 + vRest.y*9.0)); // power shows in the veins
        totalEmissiveRadiance += uGlow * crack * uPulse * (1.0 - worn) * (HDR ? 4.5 : 1.0);
        if (uSuit > 0.0 && uSuit < 1.0) totalEmissiveRadiance += uGlow * smoothstep(0.035, 0.0, abs(wv)) * (HDR ? 7.0 : 1.4)${head ? ' * step(vRest.y, 1.52)' : ''};`);
  };
  m.customProgramCacheKey = () => 'skin' + head;
  return m;
}

function clothMaterial(u: CharacterUniforms, kind: 'shirt' | 'pants' | 'shoes', color: number) {
  const m = new MeshStandardMaterial({ color, roughness: 0.92, side: DoubleSide });
  // k is how far this thread is from giving way: below zero it is gone, just above it is a frayed edge
  const tear = kind === 'shirt'
    ? `float frayed = n3(vRest*vec3(38.0,30.0,38.0))*0.55 + n3(vRest*vec3(110.0,26.0,110.0))*0.45, k = uTear < 0.02 ? 1.0 : uTear > 1.03 ? -1.0 : (vTear + (frayed - 0.5)*0.34) - (uTear*1.12 - 0.36); k *= 0.12;`
    : kind === 'pants'
    ? `float a = atan(vRest.z, abs(vRest.x) - 0.13), saw = n3(vec3(a*2.6 + sign(vRest.x)*4.0, vRest.y*1.5, 2.0))*0.7 + n3(vec3(a*9.0, vRest.y*7.0, sign(vRest.x)))*0.3;
       float k = uTear < 0.02 ? 1.0 : vRest.y - 0.02 - uTear*0.62 - (saw - 0.5)*(0.05 + 0.24*uTear);
       // A few worn-through slashes, not round holes
       if (vRest.z < 0.0 && uTear > 0.1) { float side = sign(vRest.x), fray = (n3(vRest*vec3(60.0,18.0,60.0)) - 0.5)*0.014, open = smoothstep(0.1, 0.75, uTear); vec2 sl = vec2(abs(vRest.x) - 0.125, vRest.y), c1 = side > 0.0 ? vec2(-0.05, 0.64) : vec2(-0.045, 0.56), c2 = side > 0.0 ? vec2(-0.045, 0.5) : vec2(-0.05, 0.485);
         for (int i = 0; i < 2; i++) { vec2 d = sl - (i == 0 ? c1 : c2); d.y += d.x*0.3*side; float h = length(d*vec2(0.42, 1.0)) + fray - 0.0145*open; k = min(k, h); } }`
    : 'float k = 0.5 - uTear;';
  m.onBeforeCompile = (s) => {
    share(s, u); s.uniforms.uTear = kind === 'shirt' ? u.shirt : kind === 'pants' ? u.pants : u.shoes;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aExtra; varying vec3 vRest; varying float vTear;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position; vTear = aExtra;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nuniform float uTear, uStrain, uBuild; uniform vec3 uTone; varying vec3 vRest; varying float vTear; uniform vec3 uGlow; ${NOISE} ${SWEEP}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        ${tear}
        if (k < 0.0) discard; float wv = uSuit > 0.0 ? woven(vRest) : -1.0; ${kind === 'shirt' ? 'if (wv > 0.0) discard;' : ''}
        float weave = n3(vRest*vec3(420.0,300.0,420.0)), worn = 1.0 - smoothstep(0.0, ${kind === 'shoes' ? '0.0001' : '0.008'}, k);
        diffuseColor.rgb *= 0.86 + 0.24*weave; ${kind === 'shoes' ? '' : 'diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.33)))*1.7 + 0.05, 0.6)*(0.7 + 0.7*weave), worn*0.85); if (!gl_FrontFacing) diffuseColor.rgb *= 0.35;'}${kind === 'shirt' ? '' : `
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.021,0.025,0.031)*(0.95 + 0.75*sin((vRest.y + abs(vRest.x)*0.55)*900.0)*0.5 + 0.4*weave), step(0.0, wv)); // trousers and shoes keep their place and turn into the weave until plates cover them`}`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\nif (uSuit > 0.0) totalEmissiveRadiance += uGlow * smoothstep(0.045, 0.0, abs(wv)) * (HDR ? 7.0 : 1.4);')
      // The torn edge curls towards the light, which gives the cloth its thickness
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        ${kind === 'shoes' ? '' : `{ vec3 px = dFdx(vViewPosition), py = dFdy(vViewPosition), ga = cross(py, normal), gb = cross(normal, px); float det = dot(px, ga), h = min(k, 0.012)*0.8; normal = normalize(abs(det)*normal - sign(det)*(dFdx(h)*ga + dFdy(h)*gb)); }`}`);
  };
  m.customProgramCacheKey = () => 'cloth-' + kind;
  return m;
}
/** Solid locks: dark at the root, streaked along their length, with a soft shine across. */
function hairMaterial(u: CharacterUniforms) {
  const m = new MeshStandardMaterial({ roughness: 0.55, side: DoubleSide });
  m.onBeforeCompile = (s) => {
    share(s, u); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aExtra; varying vec3 vLock;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvLock = vec3(uv, aExtra);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vLock; ${NOISE}`).replace('#include <map_fragment>', `float strand = n3(vec3(vLock.x*11.0, vLock.y*0.6, vLock.z*57.0))*0.6 + n3(vec3(vLock.x*31.0, vLock.y*1.0, vLock.z*91.0))*0.4;
        diffuseColor.rgb *= 0.34 * (0.25 + 0.7*smoothstep(0.0, 0.8, vLock.y)) * (0.35 + 1.2*strand) * (0.8 + 0.4*fract(vLock.z*7.31));`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = 0.42 + 0.35*strand;');
  };
  m.customProgramCacheKey = () => 'hair'; return m;
}
/** Eyes, brows, lashes and teeth share one page. The eyes are wet, and light up when he loses his temper. */
function faceMaterial(u: CharacterUniforms, map: Texture) {
  const m = new MeshStandardMaterial({ map, roughness: 0.5, alphaTest: 0.35, side: DoubleSide }); m.alphaToCoverage = true;
  m.onBeforeCompile = (s) => {
    share(s, u); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aExtra; varying float vPart;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvPart = aExtra;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uGlow, uHair; uniform float uRage; varying float vPart;')
      .replace('#include <color_fragment>', 'float eyeball = step(vPart, 0.1), brow = step(0.1, vPart)*step(vPart, 0.6), irisR = length(fract(vMapUv*2.0) - 0.5); if (eyeball > 0.5) diffuseColor.a = 1.0; diffuseColor.rgb = mix(diffuseColor.rgb*mix(0.8, 0.62, eyeball), uHair*0.12, brow);')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.35, 0.09, eyeball) + brow*0.5;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uGlow * eyeball * smoothstep(0.17, 0.09, irisR) * smoothstep(0.02, 0.06, irisR) * uRage * (HDR ? 9.0 : 1.6);');
  };
  m.customProgramCacheKey = () => 'face'; return m;
}

/** Builds the hero once. Growth is morphing plus scale on one mesh, so he stays the same person at every stage. */
export function buildCharacter(light = false) {
  const rig = new Rig(), u = uniforms(), t = people.tex, pore = pores(), skin = skinMaterial(u, t.skin, t.relief, pore, false), face = skinMaterial(u, t.skin, t.relief, pore, true), shirt = clothMaterial(u, 'shirt', 0x5a7fb8), pants = clothMaterial(u, 'pants', 0xffffff), shoes = clothMaterial(u, 'shoes', 0xffffff), hair = hairMaterial(u);
  shirt.map = pants.map = t.cloth; shirt.normalMap = pants.normalMap = t.clothN; shoes.map = t.shoes;
  const group = new Group(); for (const b of rig.list) group.add(b);
  const parts: SkinnedMesh[] = [], heads: (SkinnedMesh | Mesh)[] = [];
  const add = (name: string, m: MeshStandardMaterial, isHead = false) => {
    const a = people.mesh('hero.' + name), g = new BufferGeometry(), f = (x: ArrayLike<number>, k: number) => Float32Array.from(x, (v) => v * k);
    g.setAttribute('position', new BufferAttribute(f(a.pos, 1 / 16000), 3)); g.setAttribute('normal', new BufferAttribute(f(a.nor, 1 / 127), 3)); g.setAttribute('uv', new BufferAttribute(a.uv, 2, true)); g.setIndex(new BufferAttribute(light ? a.idxl : a.idx, 1));
    g.setAttribute('skinIndex', new BufferAttribute(a.si, 4)); g.setAttribute('skinWeight', new BufferAttribute(a.sw, 4, true)); g.setAttribute('aExtra', new BufferAttribute(f(a.extra, 1 / 255), 1)); g.setAttribute('aCover', new BufferAttribute(f(a.cover, 1), 1));
    g.morphAttributes.position = [new BufferAttribute(f(a.dp, 1 / 32000), 3)]; g.morphAttributes.normal = [new BufferAttribute(f(a.dn, 2 / 127), 3)]; if (a.rp) { g.morphAttributes.position.push(new BufferAttribute(f(a.rp, 1 / 64000), 3)); g.morphAttributes.normal.push(new BufferAttribute(f(a.rn, 2 / 127), 3)); } g.morphTargetsRelative = true;
    const s = new SkinnedMesh(g, m); s.bindMode = 'detached' as never; s.bind(rig.skeleton, new Matrix4()); s.castShadow = s.receiveShadow = true; s.frustumCulled = false; s.morphTargetInfluences = a.rp ? [0, 0] : [0];
    s.name = name; if (name === 'face') s.castShadow = false; (isHead ? heads : parts).push(s);
  };
  add('body', skin); add('shirt', shirt); add('pants', pants); add('shoes', shoes); add('head', face, true); add('hair', hair, true); add('face', faceMaterial(u, t.face), true);
  const suit = buildArmor(rig.skeleton, u, light, armor.build); parts.push(suit.body); heads.push(suit.head);
  /** How big he is, 0 to 1, and how angry he looks. */
  const shape = (build: number, snarl: number) => { const k = clamp(build, 0, 1.12); rig.grow(k); u.build.value = k; for (const m of [...parts, ...heads]) { const i = m.morphTargetInfluences; if (!i?.length) continue; i[0] = k; if (i.length > 1) i[1] = snarl; } };
  return { rig, uniforms: u, group, parts, heads, hair, shirt, pants, shape, suit };
}
