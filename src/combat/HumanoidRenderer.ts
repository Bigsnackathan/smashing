import { Color, DataTexture, FloatType, Float32BufferAttribute, InstancedBufferGeometry, Mesh, MeshDepthMaterial, MeshStandardMaterial, NearestFilter, Quaternion, RGBADepthPacking, RGBAFormat, Vector3 } from 'three';
import { smooth } from '../core/util';
import { J, headSdf, leanBody, strongBody } from '../player/CharacterModel';

export const PARTS = 11;
export const PART = { pelvis: 0, chest: 1, head: 2, armL: 3, foreL: 4, armR: 5, foreR: 6, legL: 7, shinL: 8, legR: 9, shinR: 10 } as const;
/** Rest-pose pivot of each body part. */
export const PIVOT: [number, number, number][] = [
  [0, 0.93, 0], [0, 1.1, 0], [0, 1.47, 0], [-J.arm[0], J.arm[1], J.arm[2]], [-J.fore[0], J.fore[1], J.fore[2]], [...J.arm], [...J.fore], [-J.leg[0], J.leg[1], 0], [-J.shin[0], J.shin[1], 0], [...J.leg], [...J.shin],
];
export interface Pose { p: Vector3[]; q: Quaternion[] }
export const newPose = (): Pose => ({ p: PIVOT.map((v) => new Vector3(...v)), q: PIVOT.map(() => new Quaternion()) });
export interface Look { shirt: Color; pants: Color; skin: Color; hair: Color }

const COLS = PARTS * 2 + 4;
const GLSL = `
  uniform highp sampler2D uPose; attribute vec4 aSkin; attribute float aZone; varying vec3 vZoneC; varying float vZone;
  const vec3 PIV[11] = vec3[11](${PIVOT.map((v) => `vec3(${v.map((x) => x.toFixed(4)).join(',')})`).join(',')});
  vec3 qr(vec4 q, vec3 v){ return v + 2.0*cross(q.xyz, cross(q.xyz, v) + q.w*v); }
  vec4 px(int c){ return texelFetch(uPose, ivec2(c, gl_InstanceID), 0); }`;

/** Draws a whole crowd in one call. Each person is eleven rigid parts blended at the joints, posed from a texture. */
export class HumanoidRenderer {
  readonly mesh: Mesh; private data: Float32Array; private tex: DataTexture; private geo: InstancedBufferGeometry; private n = 0;
  constructor(readonly max: number, heavy: boolean) {
    this.geo = build(heavy); this.data = new Float32Array(max * COLS * 4);
    this.tex = new DataTexture(this.data, COLS, max, RGBAFormat, FloatType); this.tex.minFilter = this.tex.magFilter = NearestFilter;
    const mat = new MeshStandardMaterial({ roughness: 0.85 }), dep = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
    const begin = `int a = int(aSkin.x)*2, b = int(aSkin.y)*2; float s = px(a).w;
      vec3 transformed = mix(qr(px(b+1), (position - PIV[b/2])*s) + px(b).xyz, qr(px(a+1), (position - PIV[a/2])*s) + px(a).xyz, aSkin.z);`;
    mat.onBeforeCompile = (s) => {
      s.uniforms.uPose = { value: this.tex };
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${GLSL}`)
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normalize(mix(qr(px(int(aSkin.y)*2+1), normal), qr(px(int(aSkin.x)*2+1), normal), aSkin.z));')
        .replace('#include <begin_vertex>', `${begin}\n vZone = aZone; int z = int(aZone+0.5); vZoneC = z < 4 ? px(22 + z).rgb : z == 4 ? vec3(0.05) : z == 5 ? vec3(0.075,0.08,0.09) : vec3(0.95,0.32,0.06);`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vZoneC; varying float vZone;').replace('#include <color_fragment>', 'diffuseColor.rgb = vZoneC;')
        .replace('#include <emissivemap_fragment>', 'if (vZone > 5.6) totalEmissiveRadiance += vZoneC * 1.4;');
    };
    dep.onBeforeCompile = (s) => { s.uniforms.uPose = { value: this.tex }; s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${GLSL}`).replace('#include <begin_vertex>', begin); };
    mat.customProgramCacheKey = () => 'crowd'; dep.customProgramCacheKey = () => 'crowd-d';
    this.mesh = new Mesh(this.geo, mat); this.mesh.customDepthMaterial = dep; this.mesh.frustumCulled = false; this.mesh.castShadow = this.mesh.receiveShadow = true;
  }
  begin() { this.n = 0; }
  push(pose: Pose, scale: number, look: Look) {
    if (this.n >= this.max) return;
    let o = this.n++ * COLS * 4; const d = this.data;
    for (let i = 0; i < PARTS; i++) { const p = pose.p[i], q = pose.q[i]; d[o++] = p.x; d[o++] = p.y; d[o++] = p.z; d[o++] = scale; d[o++] = q.x; d[o++] = q.y; d[o++] = q.z; d[o++] = q.w; }
    for (const c of [look.skin, look.shirt, look.pants, look.hair]) { d[o++] = c.r; d[o++] = c.g; d[o++] = c.b; d[o++] = 1; }
  }
  end() { this.geo.instanceCount = this.n; this.mesh.visible = this.n > 0; this.tex.needsUpdate = true; }
}

function build(heavy: boolean) {
  const P: number[] = [], N: number[] = [], I: number[] = [], S: number[] = [], Z: number[] = [];
  const g = heavy ? strongBody(0.04, 0.1, 0.88) : leanBody(0.043, 0.1, 0.88);
  g.cone2(0.69, 1.375, 0.005, 0.79, 1.372, 0.002, 0.036, 0.034, 0.03);
  const seg = (x: number, a: number, w: number) => smooth(a - w, a + w, x);
  const add = (m: { pos: number[]; nor: number[]; idx: number[] }, head: boolean) => {
    const o = P.length / 3; P.push(...m.pos); N.push(...m.nor); for (const i of m.idx) I.push(i + o);
    for (let i = 0; i < m.pos.length; i += 3) {
      const x = m.pos[i], y = m.pos[i + 1], z = m.pos[i + 2], ax = Math.abs(x), R = x > 0;
      if (head) { S.push(PART.head, PART.chest, 1, 0); Z.push(heavy ? (z < -0.05 && y > 1.57 && y < 1.625 ? 6 : y > 1.545 || z > 0 ? 5 : 0) : y > 1.648 || (z > 0.012 && y > 1.55 && !(ax > 0.074)) ? 3 : 0); continue; }
      if (y > 1.24 && ax > 0.15) { // arm
        const e = seg(ax, 0.44, 0.05), arm = R ? PART.armR : PART.armL, fore = R ? PART.foreR : PART.foreL;
        if (ax < 0.27) S.push(arm, PART.chest, smooth(0.13, 0.24, ax), 0); else S.push(fore, arm, e, 0);
        Z.push(heavy ? (ax > 0.66 ? 5 : 1) : ax < 0.36 ? 1 : 0); continue;
      }
      if (y < 0.94 && (y < 0.86 || ax > 0.02)) { const k = 1 - smooth(0.44, 0.54, y), leg = R ? PART.legR : PART.legL, shin = R ? PART.shinR : PART.shinL; if (y > 0.76) S.push(leg, PART.pelvis, 1 - smooth(0.8, 0.95, y), 0); else S.push(shin, leg, k, 0); Z.push(y < 0.1 ? 4 : 2); continue; }
      if (y > 1.42) S.push(PART.head, PART.chest, smooth(1.42, 1.5, y), 0); else S.push(PART.chest, PART.pelvis, smooth(1.0, 1.14, y), 0);
      Z.push(y > 1.43 ? 0 : y < 0.96 ? 2 : heavy && y > 1.02 ? (Math.abs(y - 1.31) < 0.022 && z < 0 ? 6 : 5) : 1);
    }
  };
  add(g.mesh(), false);
  const h = headSdf(0.0165); if (heavy) h.ellipsoid(0, 1.64, 0.012, 0.094, 0.1, 0.112, 0.01); add(h.mesh(), true);
  const geo = new InstancedBufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(P, 3)); geo.setAttribute('normal', new Float32BufferAttribute(N, 3)); geo.setAttribute('aSkin', new Float32BufferAttribute(S, 4)); geo.setAttribute('aZone', new Float32BufferAttribute(Z, 1)); geo.setIndex(I);
  geo.instanceCount = 0;
  return geo;
}
