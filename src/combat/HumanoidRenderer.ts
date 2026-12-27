import { BufferAttribute, Color, DataTexture, DoubleSide, FloatType, InstancedBufferGeometry, Mesh, MeshDepthMaterial, MeshStandardMaterial, NearestFilter, Quaternion, RGBADepthPacking, RGBAFormat, Vector3 } from 'three';
import { J } from '../player/CharacterModel';
import { people } from '../player/People';

export const PARTS = 11;
export const PART = { pelvis: 0, chest: 1, head: 2, armL: 3, foreL: 4, armR: 5, foreR: 6, legL: 7, shinL: 8, legR: 9, shinR: 10 } as const;
/** Rest-pose pivot of each body part. */
export const PIVOT: [number, number, number][] = [
  [0, 0.93, 0], [0, 1.1, 0], [0, 1.47, 0], [-J.arm[0], J.arm[1], J.arm[2]], [-J.fore[0], J.fore[1], J.fore[2]], [...J.arm], [...J.fore], [-J.leg[0], J.leg[1], 0], [-J.shin[0], J.shin[1], 0], [...J.leg], [...J.shin],
];
export interface Pose { p: Vector3[]; q: Quaternion[] }
export const newPose = (): Pose => ({ p: PIVOT.map((v) => new Vector3(...v)), q: PIVOT.map(() => new Quaternion()) });

/** Body, clothes and hair baked by tools/bake-people.mjs. Numbers are layers of the crowd texture. */
export const OUTFITS = {
  shirt: { skins: [0, 2, 3, 7], cloth: 8, hair: 15, dye: [0, 0] }, tee: { skins: [1, 0, 3, 2], cloth: 9, hair: 16, dye: [1, 0] }, suit: { skins: [2, 7, 1, 3], cloth: 10, hair: 17, dye: [0, 0] },
  casual: { skins: [4, 6, 5], cloth: 11, hair: 18, dye: [1, 1] }, office: { skins: [5, 4, 6], cloth: 12, hair: 19, dye: [1, 1] },
  thug: { skins: [3, 0, 1, 7], cloth: 13, hair: 17, dye: [0, 0] }, brute: { skins: [7, 3, 1], cloth: 14, hair: 16, dye: [1, 1] }, soldier: { skins: [0, 1, 2, 7], cloth: 13, hair: 17, dye: [1, 1] },
} as const;
export type Outfit = keyof typeof OUTFITS;
export interface Look { outfit: Outfit; skinLayer: number; shirt: Color; pants: Color; hair: Color; gear: Color }

const COLS = PARTS * 2 + 4;
const GLSL = `
  uniform highp sampler2D uPose; attribute vec4 aSkin; varying vec4 vTone; varying vec2 vMap; varying float vZone;
  const vec3 PIV[11] = vec3[11](${PIVOT.map((v) => `vec3(${v.map((x) => x.toFixed(4)).join(',')})`).join(',')});
  vec3 qr(vec4 q, vec3 v){ return v + 2.0*cross(q.xyz, cross(q.xyz, v) + q.w*v); }
  vec4 px(int c){ return texelFetch(uPose, ivec2(c, gl_InstanceID), 0); }`;
const POSE = `int a = int(aSkin.x+0.5)*2, b = int(aSkin.y+0.5)*2; float s = px(a).w, wa = aSkin.z/255.0;
  vec3 transformed = mix(qr(px(b+1), (position - PIV[b/2])*s) + px(b).xyz, qr(px(a+1), (position - PIV[a/2])*s) + px(a).xyz, wa);
  vZone = aSkin.w; int z = int(aSkin.w+0.5); vMap = uv; vTone = z == 0 ? vec4(1.0,1.0,1.0,px(22).w) : z < 4 ? px(22 + z) : z == 4 ? vec4(1.0,1.0,1.0,21.0) : z == 5 ? vec4(px(22).rgb,23.0) : z == 6 ? vec4(0.95,0.32,0.06,23.0) : vec4(1.0,1.0,1.0,20.0);`;

/** Draws everyone who wears one outfit in one call. Each person is eleven parts blended at the joints, posed from a texture. */
class Batch {
  readonly mesh: Mesh; private data: Float32Array; private tex: DataTexture; private geo = new InstancedBufferGeometry(); n = 0;
  constructor(readonly max: number, name: string, mat: (pose: DataTexture) => [MeshStandardMaterial, MeshDepthMaterial]) {
    const a = people.mesh(name); this.data = new Float32Array(max * COLS * 4); this.tex = new DataTexture(this.data, COLS, max, RGBAFormat, FloatType); this.tex.minFilter = this.tex.magFilter = NearestFilter;
    this.geo.setAttribute('position', new BufferAttribute(Float32Array.from(a.pos, (v: number) => v / 16000), 3)); this.geo.setAttribute('normal', new BufferAttribute(Float32Array.from(a.nor, (v: number) => v / 127), 3)); this.geo.setAttribute('uv', new BufferAttribute(a.uv, 2, true)); this.geo.setAttribute('aSkin', new BufferAttribute(a.skin, 4)); this.geo.setIndex(new BufferAttribute(a.idx, 1)); this.geo.instanceCount = 0;
    const [m, d] = mat(this.tex); this.mesh = new Mesh(this.geo, m); this.mesh.customDepthMaterial = d; this.mesh.frustumCulled = false; this.mesh.castShadow = this.mesh.receiveShadow = true;
  }
  push(pose: Pose, scale: number, look: Look) {
    if (this.n >= this.max) return; let o = this.n++ * COLS * 4; const d = this.data, k = OUTFITS[look.outfit];
    for (let i = 0; i < PARTS; i++) { const p = pose.p[i], q = pose.q[i]; d[o++] = p.x; d[o++] = p.y; d[o++] = p.z; d[o++] = scale; d[o++] = q.x; d[o++] = q.y; d[o++] = q.z; d[o++] = q.w; }
    d[o++] = look.gear.r; d[o++] = look.gear.g; d[o++] = look.gear.b; d[o++] = look.skinLayer; for (const [c, l] of [[look.shirt, k.cloth], [look.pants, k.cloth], [look.hair, k.hair]] as const) { d[o++] = c.r; d[o++] = c.g; d[o++] = c.b; d[o++] = l; }
  }
  end() { this.geo.instanceCount = this.n; this.mesh.visible = this.n > 0; if (this.n) this.tex.needsUpdate = true; }
}
function materials(pose: DataTexture): [MeshStandardMaterial, MeshDepthMaterial] {
  const mat = new MeshStandardMaterial({ roughness: 0.8, side: DoubleSide }), dep = new MeshDepthMaterial({ depthPacking: RGBADepthPacking, side: DoubleSide });
  mat.onBeforeCompile = (s) => {
    s.uniforms.uPose = { value: pose }; s.uniforms.uCrowd = { value: people.crowd };
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${GLSL}`)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normalize(mix(qr(px(int(aSkin.y+0.5)*2+1), normal), qr(px(int(aSkin.x+0.5)*2+1), normal), aSkin.z/255.0));').replace('#include <begin_vertex>', POSE);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform mediump sampler2DArray uCrowd; varying vec4 vTone; varying vec2 vMap; varying float vZone;')
      .replace('#include <color_fragment>', 'vec4 tx = texture(uCrowd, vec3(vMap, floor(vTone.w + 0.5))); if (tx.a < 0.4) discard; diffuseColor.rgb = tx.rgb * vTone.rgb;')
      .replace('#include <emissivemap_fragment>', 'if (abs(vZone - 6.0) < 0.3) totalEmissiveRadiance += vTone.rgb * 1.4;');
  };
  dep.onBeforeCompile = (s) => { s.uniforms.uPose = { value: pose }; s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${GLSL}`).replace('#include <begin_vertex>', POSE); };
  mat.customProgramCacheKey = () => 'crowd'; dep.customProgramCacheKey = () => 'crowd-d'; return [mat, dep];
}

/** The whole crowd: a detailed and a light version of each outfit. Only outfits in view cost a draw call. */
export class HumanoidRenderer {
  private near = new Map<Outfit, Batch>(); private far = new Map<Outfit, Batch>();
  readonly meshes: Mesh[] = [];
  constructor(max: number, readonly maxNear: number, readonly reach: number, private farShadows = true) { for (const k of Object.keys(OUTFITS) as Outfit[]) { const a = new Batch(maxNear, k + '.near', materials), b = new Batch(max, k + '.far', materials); b.mesh.castShadow = this.farShadows; this.near.set(k, a); this.far.set(k, b); this.meshes.push(a.mesh, b.mesh); } }
  private count = 0;
  begin() { this.count = 0; for (const m of [this.near, this.far]) for (const b of m.values()) b.n = 0; }
  /** Call in order of distance: the first few in reach get full detail. */
  push(pose: Pose, scale: number, look: Look, dist: number) { const close = dist < this.reach * scale && this.count < this.maxNear; if (close) this.count++; (close ? this.near : this.far).get(look.outfit)!.push(pose, scale, look); }
  end() { for (const m of [this.near, this.far]) for (const b of m.values()) b.end(); }
}
