import { Color, Bone, BufferAttribute, BufferGeometry, DoubleSide, Group, Matrix4, type Mesh, MeshStandardMaterial, Skeleton, SkinnedMesh, type Texture } from 'three';
import { people } from './People';

/** Rest pose joints in metres, T-pose, facing -Z, right hand on +X. */
export const J = {
  hips: [0, 0.93, 0], spine: [0, 1.06, 0], chest: [0, 1.2, 0], neck: [0, 1.43, 0.008], head: [0, 1.5, 0],
  arm: [0.18, 1.375, 0.01], fore: [0.44, 1.375, 0.01], hand: [0.69, 1.375, 0.01], fing: [0.778, 1.372, 0.005], tip: [0.814, 1.372, 0.005], thumb: [0.712, 1.366, -0.03],
  leg: [0.088, 0.9, 0], shin: [0.095, 0.49, 0], foot: [0.1, 0.085, 0.01],
} as const;
type JN = keyof typeof J;
const PARENT: Partial<Record<JN, JN>> = { spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck', arm: 'chest', fore: 'arm', hand: 'fore', fing: 'hand', tip: 'fing', thumb: 'hand', leg: 'hips', shin: 'leg', foot: 'shin' };
const SIDED: JN[] = ['arm', 'fore', 'hand', 'fing', 'tip', 'thumb', 'leg', 'shin', 'foot'];

export interface Rig { bones: Record<string, Bone>; list: Bone[]; index: Record<string, number>; skeleton: Skeleton }
function makeRig(): Rig {
  const bones: Record<string, Bone> = {}, list: Bone[] = [], index: Record<string, number> = {};
  const add = (n: string, base: JN, s: number) => {
    const b = new Bone(), p = PARENT[base], j = J[base]; b.name = n;
    const w = [j[0] * s, j[1], j[2]];
    if (p) { const pj = J[p], ps = SIDED.includes(p) ? s : 1; b.position.set(w[0] - pj[0] * ps, w[1] - pj[1], w[2] - pj[2]); bones[SIDED.includes(p) ? p + (s > 0 ? 'R' : 'L') : p].add(b); } else b.position.set(w[0], w[1], w[2]);
    index[n] = list.length; bones[n] = b; list.push(b);
  };
  for (const n of ['hips', 'spine', 'chest', 'neck', 'head'] as JN[]) add(n, n, 1);
  for (const [s, t] of [[1, 'R'], [-1, 'L']] as const) for (const n of SIDED) add(n + t, n, s);
  bones.hips.updateMatrixWorld(true);
  return { bones, list, index, skeleton: new Skeleton(list) };
}

const NOISE = `
  float n3h(vec3 p){ p = fract(p*vec3(0.1031,0.103,0.0973)*7.3); p += dot(p, p.yxz+33.33); return fract((p.x+p.y)*p.z); }
  float n3(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
    return mix(mix(mix(n3h(i),n3h(i+vec3(1,0,0)),f.x),mix(n3h(i+vec3(0,1,0)),n3h(i+vec3(1,1,0)),f.x),f.y),
               mix(mix(n3h(i+vec3(0,0,1)),n3h(i+vec3(1,0,1)),f.x),mix(n3h(i+vec3(0,1,1)),n3h(i+vec3(1,1,1)),f.x),f.y),f.z); }`;

export interface CharacterUniforms { power: { value: number }; shirt: { value: number }; pants: { value: number }; strain: { value: number }; shoes: { value: number }; flush: { value: number }; tone: { value: Color }; tint: { value: number }; glow: { value: Color }; pulse: { value: number }; time: { value: number } }

function skinMaterial(u: CharacterUniforms, map: Texture) {
  const m = new MeshStandardMaterial({ map, roughness: 0.58 });
  m.onBeforeCompile = (s) => {
    s.uniforms.uPower = u.power; s.uniforms.uFlush = u.flush; s.uniforms.uShirt = u.shirt; s.uniforms.uShoes = u.shoes; s.uniforms.uTone = u.tone; s.uniforms.uTint = u.tint; s.uniforms.uGlow = u.glow; s.uniforms.uPulse = u.pulse; s.uniforms.uTime = u.time;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aCrease, aCover; uniform float uShirt, uShoes; varying float vCrease; varying vec3 vRest;').replace('#include <begin_vertex>', `#include <begin_vertex>
        vCrease = aCrease; vRest = position; float under = aCover < 0.5 ? 0.0 : aCover < 1.5 ? 0.011*(1.0 - smoothstep(0.0, 0.7, uShirt)) : aCover < 2.5 ? 0.02 : 0.012*(1.0 - uShoes);
        transformed -= normal * under;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nuniform vec3 uTone, uGlow; uniform float uTint, uPulse, uTime; uniform float uPower; uniform float uFlush; varying float vCrease; varying vec3 vRest; ${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float cr = vCrease * (0.35 + 0.65*smoothstep(0.0, 1.5, uPower));
        float big = smoothstep(0.2, 2.0, uPower), fibre = n3(vRest*vec3(34.0,120.0,120.0)), blotch = n3(vRest*vec3(7.0,9.0,7.0) + 3.0);
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.42,0.36,0.34), cr) * (0.93 + 0.14*n3(vRest*55.0)) * (1.0 - 0.13*big*fibre);
        float vein = smoothstep(0.035, 0.0, abs(n3(vRest*vec3(16.0,30.0,30.0)) - 0.5)) * uFlush;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb*vec3(1.05,0.72,0.66), uFlush*0.45 + vein*0.35);
        float lum = dot(diffuseColor.rgb, vec3(0.35, 0.5, 0.15)); vec3 tone = mix(uTone, vec3(dot(uTone, vec3(0.3,0.59,0.11))) * vec3(1.06,1.0,0.86), 0.17 + 0.16*blotch) * mix(0.8, 1.12, blotch); vec3 dyed = tone * (0.08 + pow(lum, 1.25)*2.35) + vec3(0.05)*smoothstep(0.35, 0.8, lum); // the power colours the skin itself, shading and all
        diffuseColor.rgb = mix(diffuseColor.rgb, dyed, uTint);`).replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(0.62, 0.36, smoothstep(0.35, 0.75, blotch) * 0.5 + big * 0.3) + 0.16*(n3(vRest*190.0) - 0.5) + cr*0.2; // sweat on the high spots, dry in the folds`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { float hgt = fibre * 0.0016 * big + n3(vRest*260.0) * 0.0005 + vein * 0.0014; vec3 px = dFdx(vViewPosition), py = dFdy(vViewPosition); vec3 ga = cross(py, normal), gb = cross(normal, px); float det = dot(px, ga), fade = smoothstep(4.0, 1.2, length(vViewPosition)); normal = normalize(abs(det)*normal + fade*sign(det)*(dFdx(hgt)*ga + dFdy(hgt)*gb)); }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        { float rim = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 3.2); totalEmissiveRadiance += (uTone*0.5 + 0.03) * rim * mix(0.5, 0.16, uSky.w); }
        float cx = abs(n3(vRest*vec3(9.0,13.0,9.0) + vec3(0.0,-uTime*0.12,0.0)) - 0.5), crack = smoothstep(0.045, 0.0, cx) * (0.55 + 0.45*sin(uTime*2.2 + vRest.y*9.0));
        totalEmissiveRadiance += uGlow * crack * uPulse;`);
  };
  m.customProgramCacheKey = () => 'skin';
  return m;
}
function clothMaterial(u: CharacterUniforms, kind: 'shirt' | 'pants' | 'shoes', color: number) {
  const m = new MeshStandardMaterial({ color, roughness: 0.95, side: DoubleSide });
  m.onBeforeCompile = (s) => {
    s.uniforms.uTear = kind === 'shirt' ? u.shirt : kind === 'pants' ? u.pants : u.shoes; s.uniforms.uStrain = u.strain;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vRest;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position;');
    const tear = kind === 'shirt'
      ? `float bias = 0.55*smoothstep(0.24,0.34,abs(vRest.x)) + 0.35*smoothstep(0.09,0.0,abs(vRest.x))*step(vRest.z,0.0) + 0.3*smoothstep(1.02,0.94,vRest.y);
         float n = n3(vRest*vec3(9.0,4.5,9.0))*0.65 + n3(vRest*27.0)*0.35; float k = uTear > 1.05 ? -1.0 : n + 0.22 - uTear*(0.92+bias);`
      : kind === 'pants'
      ? `float n = n3(vRest*vec3(17.0,5.0,17.0))*0.6 + n3(vRest*46.0)*0.4;
         float hem = vRest.y - (uTear < 0.02 ? 0.0 : 0.03 + uTear*0.52) - (n-0.5)*0.26*step(0.02,uTear);
         float rip = n3(vRest*vec3(21.0,34.0,9.0)) + 0.30 - uTear*0.8*smoothstep(0.72,0.6,vRest.y); float k = min(hem, rip);`
      : 'float n = 0.0; float k = 0.5 - uTear;';
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nuniform float uTear; uniform float uStrain; varying vec3 vRest; ${NOISE}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        ${tear}
        if (k < 0.0) discard;
        float fold = n3(vRest*vec3(13.0,7.0,13.0));
        diffuseColor.rgb *= mix(0.86 + 0.2*fold, 1.0, uStrain);
        diffuseColor.rgb = mix(diffuseColor.rgb*1.5 + 0.06, diffuseColor.rgb, smoothstep(0.0, ${kind === 'shoes' ? '0.0001' : '0.035'}, k));
        ${kind === 'shirt' ? 'if (vRest.y > 1.235 && vRest.y < 1.285 && abs(vRest.x) < 0.3) diffuseColor.rgb = vec3(0.86,0.82,0.72)*(0.8+0.3*fold);' : ''}
`);
  };
  m.customProgramCacheKey = () => 'cloth-' + kind;
  return m;
}

/** Builds the hero once. Growth is morphing plus scale on one mesh, so he stays the same person at every stage. */
export function buildCharacter(light = false) {
  const rig = makeRig();
  const u: CharacterUniforms = { power: { value: 0 }, shirt: { value: 0 }, pants: { value: 0 }, strain: { value: 0 }, shoes: { value: 0 }, flush: { value: 0 }, tone: { value: new Color(0x3f7d2c) }, tint: { value: 1 }, glow: { value: new Color(0x9dff5a) }, pulse: { value: 0 }, time: { value: 0 } };
  const t = people.tex, order = people.bones.map((n) => rig.index[n]), skin = skinMaterial(u, t.skin), shirt = clothMaterial(u, 'shirt', 0x5a7fb8), pants = clothMaterial(u, 'pants', 0xffffff), shoes = clothMaterial(u, 'shoes', 0xffffff);
  shirt.map = pants.map = t.cloth; shirt.normalMap = pants.normalMap = t.clothN; shoes.map = t.shoes;
  const hair = new MeshStandardMaterial({ map: t.hair, color: 0x8a6f60, roughness: 0.6, alphaTest: 0.42, side: DoubleSide }), face = new MeshStandardMaterial({ map: t.face, roughness: 0.25, alphaTest: 0.35, side: DoubleSide });
  hair.alphaToCoverage = face.alphaToCoverage = true;
  const group = new Group(); group.add(rig.bones.hips);
  const parts: SkinnedMesh[] = [], heads: (SkinnedMesh | Mesh)[] = [];
  const add = (name: string, m: MeshStandardMaterial, isHead = false) => {
    const a = people.mesh('hero.' + name), g = new BufferGeometry(), f = (x: ArrayLike<number>, k: number) => Float32Array.from(x, (v) => v * k);
    g.setAttribute('position', new BufferAttribute(f(a.pos, 1 / 16000), 3)); g.setAttribute('normal', new BufferAttribute(f(a.nor, 1 / 127), 3)); g.setAttribute('uv', new BufferAttribute(a.uv, 2, true)); g.setIndex(new BufferAttribute(light ? a.idxl : a.idx, 1));
    g.setAttribute('skinIndex', new BufferAttribute(Uint16Array.from(a.si as Uint8Array, (b) => order[b]), 4)); g.setAttribute('skinWeight', new BufferAttribute(f(a.sw, 1 / 255), 4)); g.setAttribute('aCrease', new BufferAttribute(f(a.crease, 1 / 255), 1)); g.setAttribute('aCover', new BufferAttribute(f(a.cover, 1), 1));
    g.morphAttributes.position = [new BufferAttribute(f(a.dp, 1 / 32000), 3)]; g.morphAttributes.normal = [new BufferAttribute(f(a.dn, 2 / 127), 3)]; g.morphTargetsRelative = true;
    const s = new SkinnedMesh(g, m); s.bindMode = 'detached' as any; s.bind(rig.skeleton, new Matrix4()); s.castShadow = s.receiveShadow = true; s.frustumCulled = false; s.morphTargetInfluences = [0]; s.morphTargetDictionary = { power: 0 };
    s.name = name; if (name === 'face') s.castShadow = false; (isHead ? heads : parts).push(s);
  };
  add('body', skin); add('shirt', shirt); add('pants', pants); add('shoes', shoes); add('head', skin, true); add('hair', hair, true); add('face', face, true);
  return { rig, uniforms: u, group, parts, heads, hair, shirt, pants };
}
