import { BufferAttribute, Color, DataTexture, DoubleSide, FloatType, InstancedBufferGeometry, Mesh, MeshDepthMaterial, MeshStandardMaterial, NearestFilter, Quaternion, RGBADepthPacking, RGBAFormat, Vector3 } from 'three';
import { J } from '../player/CharacterModel';
import { people } from '../player/People';

export const PARTS = 11;
export const PART = { pelvis: 0, chest: 1, head: 2, armL: 3, foreL: 4, armR: 5, foreR: 6, legL: 7, shinL: 8, legR: 9, shinR: 10 } as const;
/** Rest-pose pivot of each body part. */
export const PIVOT: [number, number, number][] = [
  [0, 0.93, 0], [0, 1.1, 0], [0, 1.47, 0], [-J.arm[0], J.arm[1], J.arm[2]], [-J.fore[0], J.fore[1], J.fore[2]], [...J.arm], [...J.fore], [-J.leg[0], J.leg[1], 0], [-J.shin[0], J.shin[1], 0], [...J.leg], [...J.shin],
];
/** foot: how far each foot is tipped, toes down below zero. The feet are part of the shins and bend in the shader. */
export interface Pose { p: Vector3[]; q: Quaternion[]; foot: [number, number] }
export const newPose = (): Pose => ({ foot: [0, 0], p: PIVOT.map((v) => new Vector3(...v)), q: PIVOT.map(() => new Quaternion()) });

/** Body, clothes and hair baked by tools/bake-people.mjs. Numbers are layers of the crowd texture. */
export const OUTFITS = {
  shirt: { skins: [0, 2, 3, 7], cloth: 8, hair: 15, dye: [0, 0] }, tee: { skins: [1, 0, 3, 2], cloth: 9, hair: 16, dye: [1, 0] }, suit: { skins: [2, 7, 1, 3], cloth: 10, hair: 17, dye: [0, 0] },
  casual: { skins: [4, 6, 5], cloth: 11, hair: 18, dye: [1, 1] }, office: { skins: [5, 4, 6], cloth: 12, hair: 19, dye: [1, 1] },
  thug: { skins: [3, 0, 1, 7], cloth: 13, hair: 17, dye: [0, 0] }, brute: { skins: [7, 3, 1], cloth: 14, hair: 16, dye: [1, 1] }, soldier: { skins: [0, 1, 2, 7], cloth: 13, hair: 17, dye: [1, 1] },
} as const;
export type Outfit = keyof typeof OUTFITS;
export interface Look { outfit: Outfit; skinLayer: number; shirt: Color; pants: Color; hair: Color; gear: Color; /** Colour of the skin, where it is not a human one. */ tone?: Color; /** How thick chest, belly, arms and legs are. */ build: [number, number, number, number] }

const COLS = PARTS * 2 + 5;
const GLSL = `
  uniform highp sampler2D uPose; attribute vec4 aSkin; attribute float ao; varying float vOpen; varying vec4 vTone; varying vec2 vMap; varying float vZone;
  const vec3 PIV[11] = vec3[11](${PIVOT.map((v) => `vec3(${v.map((x) => x.toFixed(4)).join(',')})`).join(',')});
  vec3 qr(vec4 q, vec3 v){ return v + 2.0*cross(q.xyz, cross(q.xyz, v) + q.w*v); }
  vec4 px(int c){ return texelFetch(uPose, ivec2(c, gl_InstanceID), 0); }
  // Thickness belongs to the person, not to the joint, so both parts of a joint agree on it. Feet tip about the ankle.
  vec3 own(vec3 v, float w, int a){
    float chest = px(2).w, belly = px(0).w, arm = px(6).w, leg = px(14).w, out_ = smoothstep(0.16, 0.24, abs(v.x))*step(1.2, v.y), low = 1.0 - smoothstep(0.78, 0.9, v.y), top = smoothstep(1.0, 1.24, v.y), head = smoothstep(1.4, 1.47, v.y);
    if (out_ > 0.0) { float k = mix(chest, arm, out_), h = 1.0 - smoothstep(0.62, 0.72, abs(v.x))*0.6; k = 1.0 + (k - 1.0)*h; v.yz = vec2(1.375, 0.01) + (v.yz - vec2(1.375, 0.01))*k; }
    else { float k = mix(mix(belly, chest, top), 1.0, head); float cx = sign(v.x)*0.092*low; k = mix(k, 1.0 + (leg - 1.0)*smoothstep(0.1, 0.3, v.y), low); v.x = cx + (v.x - cx)*k; v.z *= k; if (v.z < 0.0) v.z *= 1.0 + max(0.0, belly - 1.0)*0.9*smoothstep(0.85, 1.02, v.y)*(1.0 - smoothstep(1.08, 1.28, v.y)); }
    return v; }
  vec3 tip(vec3 v, vec3 at, float y, int a){ float k = (a == 16 ? px(16).w : a == 20 ? px(20).w : 0.0)*(1.0 - smoothstep(0.075, 0.14, y)); float c = cos(k), n = sin(k); v -= at; return at + vec3(v.x, c*v.y - n*v.z, n*v.y + c*v.z); }`;
const POSE = `int a = int(aSkin.x+0.5)*2, b = int(aSkin.y+0.5)*2; float s = px(4).w, wa = aSkin.z/255.0; vec3 me = own(position, wa, a); me = tip(me, vec3(0.0, 0.085, 0.01), position.y, a); vOpen = ao;
  vec3 transformed = mix(qr(px(b+1), (me - PIV[b/2])*s) + px(b).xyz, qr(px(a+1), (me - PIV[a/2])*s) + px(a).xyz, wa);
  vZone = aSkin.w; int z = int(aSkin.w+0.5); vMap = uv; vTone = z == 0 ? vec4(px(26).rgb,px(22).w) : z < 4 ? px(22 + z) : z == 4 ? vec4(1.0,1.0,1.0,21.0) : z == 5 ? vec4(px(22).rgb,23.0) : z == 6 ? vec4(0.95,0.32,0.06,23.0) : vec4(1.0,1.0,1.0,20.0);`;

/** Draws everyone who wears one outfit in one call. Each person is eleven parts blended at the joints, posed from a texture. */
class Batch {
  readonly mesh: Mesh; private data: Float32Array; private tex: DataTexture; private geo = new InstancedBufferGeometry(); n = 0;
  constructor(readonly max: number, name: string, mat: (pose: DataTexture) => [MeshStandardMaterial, MeshDepthMaterial]) {
    const a = people.mesh(name); this.data = new Float32Array(max * COLS * 4); this.tex = new DataTexture(this.data, COLS, max, RGBAFormat, FloatType); this.tex.minFilter = this.tex.magFilter = NearestFilter;
    this.geo.setAttribute('position', new BufferAttribute(Float32Array.from(a.pos, (v: number) => v / 16000), 3)); this.geo.setAttribute('normal', new BufferAttribute(Float32Array.from(a.nor, (v: number) => v / 127), 3)); this.geo.setAttribute('uv', new BufferAttribute(a.uv, 2, true)); this.geo.setAttribute('aSkin', new BufferAttribute(a.skin, 4)); this.geo.setAttribute('ao', new BufferAttribute(a.ao, 1, true)); this.geo.setIndex(new BufferAttribute(a.idx, 1)); this.geo.instanceCount = 0;
    const [m, d] = mat(this.tex); this.mesh = new Mesh(this.geo, m); this.mesh.customDepthMaterial = d; this.mesh.frustumCulled = false; this.mesh.castShadow = this.mesh.receiveShadow = true;
  }
  push(pose: Pose, scale: number, look: Look) {
    if (this.n >= this.max) return; let o = this.n++ * COLS * 4; const d = this.data, k = OUTFITS[look.outfit];
    for (let i = 0; i < PARTS; i++) { const p = pose.p[i], q = pose.q[i], B = look.build; d[o++] = p.x; d[o++] = p.y; d[o++] = p.z; d[o++] = i === 0 ? B[1] : i === 1 ? B[0] : i === 3 ? B[2] : i === 7 ? B[3] : i === 8 ? pose.foot[0] : i === 10 ? pose.foot[1] : scale; d[o++] = q.x; d[o++] = q.y; d[o++] = q.z; d[o++] = q.w; }
    d[o++] = look.gear.r; d[o++] = look.gear.g; d[o++] = look.gear.b; d[o++] = look.skinLayer; for (const [c, l] of [[look.shirt, k.cloth], [look.pants, k.cloth], [look.hair, k.hair]] as const) { d[o++] = c.r; d[o++] = c.g; d[o++] = c.b; d[o++] = l; } const t = look.tone; d[o++] = t?.r ?? 1; d[o++] = t?.g ?? 1; d[o++] = t?.b ?? 1; d[o] = 1;
  }
  end() { this.geo.instanceCount = this.n; this.mesh.visible = this.n > 0; if (this.n) this.tex.needsUpdate = true; }
}
function materials(pose: DataTexture, near: boolean): [MeshStandardMaterial, MeshDepthMaterial] {
  const mat = new MeshStandardMaterial({ roughness: 0.8, side: DoubleSide }), dep = new MeshDepthMaterial({ depthPacking: RGBADepthPacking, side: DoubleSide });
  mat.onBeforeCompile = (s) => {
    s.uniforms.uPose = { value: pose }; s.uniforms.uCrowd = { value: people.crowd };
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${GLSL}`)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normalize(mix(qr(px(int(aSkin.y+0.5)*2+1), normal), qr(px(int(aSkin.x+0.5)*2+1), normal), aSkin.z/255.0));').replace('#include <begin_vertex>', POSE);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform mediump sampler2DArray uCrowd; varying vec4 vTone; varying vec2 vMap; varying float vZone, vOpen;')
      .replace('#include <color_fragment>', 'vec4 tx = texture(uCrowd, vec3(vMap, floor(vTone.w + 0.5))); if (tx.a < 0.4) discard; diffuseColor.rgb = tx.rgb * vTone.rgb * mix(0.42, 1.06, smoothstep(0.1, 0.95, vOpen));')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = abs(vZone) < 0.3 ? 0.62 : abs(vZone - 7.0) < 0.3 ? 0.25 : abs(vZone - 3.0) < 0.3 ? 0.7 : abs(vZone - 5.0) < 0.3 ? 0.5 : 0.88;')
      // Folds, seams and pores are painted in the pictures: their shades become slopes that catch the light
      .replace('#include <normal_fragment_maps>', near ? `if (abs(vZone - 3.0) > 0.3 && vZone < 4.5) { float h = dot(tx.rgb, vec3(0.3, 0.5, 0.2))*0.011; vec3 px_ = dFdx(-vViewPosition), py_ = dFdy(-vViewPosition), ga = cross(py_, normal), gb = cross(normal, px_); float det = dot(px_, ga); normal = normalize(abs(det)*normal - sign(det)*(clamp(dFdx(h), -0.004, 0.004)*ga + clamp(dFdy(h), -0.004, 0.004)*gb)); }` : '')
      .replace('#include <emissivemap_fragment>', 'if (abs(vZone - 6.0) < 0.3) totalEmissiveRadiance += vTone.rgb * (HDR ? 5.0 : 1.4);');
  };
  dep.onBeforeCompile = (s) => { s.uniforms.uPose = { value: pose }; s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${GLSL}`).replace('#include <begin_vertex>', POSE); };
  mat.customProgramCacheKey = () => 'crowd' + near; dep.customProgramCacheKey = () => 'crowd-d'; return [mat, dep];
}

/** The whole crowd: a detailed and a light version of each outfit. Only outfits in view cost a draw call. */
export class HumanoidRenderer {
  private near = new Map<Outfit, Batch>(); private far = new Map<Outfit, Batch>();
  readonly meshes: Mesh[] = [];
  constructor(max: number, readonly maxNear: number, readonly reach: number, private farShadows = true) { for (const k of Object.keys(OUTFITS) as Outfit[]) { const a = new Batch(maxNear, k + '.near', (t) => materials(t, true)), b = new Batch(max, k + '.far', (t) => materials(t, false)); b.mesh.castShadow = this.farShadows; this.near.set(k, a); this.far.set(k, b); this.meshes.push(a.mesh, b.mesh); } }
  private count = 0;
  begin() { this.count = 0; for (const m of [this.near, this.far]) for (const b of m.values()) b.n = 0; }
  /** Call in order of distance: the first few in reach get full detail. */
  push(pose: Pose, scale: number, look: Look, dist: number) { const close = dist < this.reach * scale && this.count < this.maxNear; if (close) this.count++; (close ? this.near : this.far).get(look.outfit)!.push(pose, scale, look); }
  end() { for (const m of [this.near, this.far]) for (const b of m.values()) b.end(); }
}
