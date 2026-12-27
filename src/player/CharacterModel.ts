import { Bone, BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group, Matrix4, Mesh, MeshStandardMaterial, Skeleton, SkinnedMesh, SphereGeometry, Uint16BufferAttribute } from 'three';
import { Rng, clamp, smooth } from '../core/util';
import { SdfGrid } from './Sdf';

/** Rest pose joints in metres, T-pose, facing -Z, right hand on +X. */
export const J = {
  hips: [0, 0.93, 0], spine: [0, 1.06, 0], chest: [0, 1.2, 0], neck: [0, 1.43, 0.008], head: [0, 1.5, 0],
  arm: [0.18, 1.375, 0.01], fore: [0.44, 1.375, 0.01], hand: [0.69, 1.375, 0.01], fing: [0.778, 1.372, 0.005], tip: [0.814, 1.372, 0.005], thumb: [0.712, 1.366, -0.03],
  leg: [0.088, 0.9, 0], shin: [0.095, 0.49, 0], foot: [0.1, 0.085, 0.01],
} as const;
type JN = keyof typeof J;
const PARENT: Partial<Record<JN, JN>> = { spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck', arm: 'chest', fore: 'arm', hand: 'fore', fing: 'hand', tip: 'fing', thumb: 'hand', leg: 'hips', shin: 'leg', foot: 'shin' };
const SIDED: JN[] = ['arm', 'fore', 'hand', 'fing', 'tip', 'thumb', 'leg', 'shin', 'foot'];

/** The teenager's own build. */
export function leanBody(res: number, far?: number, bx = 0.75) {
  return new SdfGrid([-bx, -0.06, -0.24], [bx, 1.54, 0.2], res, far)
    .ellipsoid(0, 1.26, 0.002, 0.155, 0.17, 0.1).ellipsoid(0, 1.08, 0, 0.128, 0.17, 0.087).ellipsoid(0, 0.94, 0.005, 0.15, 0.115, 0.1)
    .cone(0, 1.38, 0.012, 0, 1.53, -0.002, 0.053, 0.05).cone2(0.03, 1.42, 0.02, 0.15, 1.385, 0.012, 0.042, 0.044)
    .ell2(0.172, 1.372, 0.01, 0.06, 0.057, 0.057).cone2(0.18, 1.375, 0.01, 0.44, 1.375, 0.01, 0.045, 0.036).cone2(0.44, 1.375, 0.01, 0.71, 1.375, 0.01, 0.038, 0.026)
    .ell2(0.075, 0.91, 0.04, 0.085, 0.09, 0.08).cone2(0.088, 0.88, 0, 0.095, 0.49, -0.004, 0.081, 0.05).cone2(0.095, 0.49, 0, 0.1, 0.07, 0.012, 0.049, 0.034).ell2(0.098, 0.37, 0.024, 0.042, 0.1, 0.044)
    .ell2(0.1, 0.036, -0.05, 0.042, 0.038, 0.125);
}
/** The same skeleton at full transformation: every muscle group sculpted, definition kept by tight blends. */
export function strongBody(res: number, far?: number, bx = 0.75) {
  const g = new SdfGrid([-bx, -0.06, -0.26], [bx, 1.62, 0.24], res, far), k = 0.016;
  g.ellipsoid(0, 1.27, 0.012, 0.2, 0.18, 0.118, 0.03).ellipsoid(0, 1.08, 0.004, 0.142, 0.18, 0.095, 0.03).ellipsoid(0, 0.94, 0.008, 0.165, 0.12, 0.112, 0.03)
    .cone(0, 1.4, 0.014, 0, 1.54, 0, 0.079, 0.068, 0.03).cone2(0.03, 1.49, 0.02, 0.18, 1.41, 0.018, 0.05, 0.062, 0.03)
    .ell2(0.092, 1.305, -0.084, 0.108, 0.078, 0.064, k).ell2(0.15, 1.255, 0.036, 0.082, 0.115, 0.074, 0.03)
    .ell2(0.212, 1.388, 0.004, 0.092, 0.088, 0.09, k).cone2(0.18, 1.375, 0.01, 0.44, 1.375, 0.01, 0.06, 0.048, k)
    .ell2(0.325, 1.392, -0.026, 0.1, 0.057, 0.054, k).ell2(0.31, 1.362, 0.044, 0.112, 0.058, 0.052, k)
    .cone2(0.44, 1.375, 0.01, 0.71, 1.375, 0.01, 0.05, 0.034, k).ell2(0.515, 1.385, -0.006, 0.1, 0.05, 0.055, k).ell2(0.52, 1.36, 0.03, 0.095, 0.045, 0.045, k)
    .ell2(0.08, 0.91, 0.055, 0.1, 0.1, 0.09, 0.02).cone2(0.098, 0.88, 0, 0.099, 0.49, -0.004, 0.112, 0.066, 0.02)
    .ell2(0.138, 0.72, -0.044, 0.07, 0.175, 0.07, k).ell2(0.066, 0.65, -0.046, 0.05, 0.125, 0.056, k).ell2(0.1, 0.7, 0.05, 0.07, 0.16, 0.06, k)
    .cone2(0.097, 0.49, 0, 0.1, 0.07, 0.012, 0.056, 0.04, k).ell2(0.128, 0.355, 0.032, 0.052, 0.115, 0.062, k).ell2(0.076, 0.345, 0.034, 0.05, 0.11, 0.06, k)
    .ell2(0.1, 0.038, -0.05, 0.047, 0.041, 0.13, 0.02);
  for (let i = 0; i < 3; i++) g.ell2(0.04, 1.175 - i * 0.066, -0.084 + i * 0.004, 0.037, 0.032, 0.024, 0.009);
  g.ell2(0.112, 1.07, -0.045, 0.035, 0.11, 0.05, 0.014);
  return g;
}
export function headSdf(res = 0.0046) {
  const g = new SdfGrid([-0.12, 1.42, -0.15], [0.12, 1.75, 0.14], res, 0.03);
  g.cone(0, 1.42, 0.012, 0, 1.53, 0.004, 0.051, 0.05, 0.02).ellipsoid(0, 1.622, 0.014, 0.076, 0.1, 0.094, 0.03).ellipsoid(0, 1.553, -0.024, 0.058, 0.063, 0.064, 0.03)
    .ellipsoid(0, 1.51, -0.064, 0.024, 0.017, 0.018, 0.022).ell2(0.041, 1.572, -0.052, 0.028, 0.023, 0.025, 0.02).ell2(0.05, 1.53, -0.02, 0.018, 0.026, 0.03, 0.02)
    .cone(-0.043, 1.613, -0.073, 0.043, 1.613, -0.073, 0.013, 0.013, 0.012)
    .ell2(0.031, 1.592, -0.092, 0.0165, 0.0095, 0.018, 0.012, -1)
    .cone(0, 1.604, -0.083, 0, 1.567, -0.103, 0.0075, 0.0115, 0.01).ell2(0.0105, 1.562, -0.094, 0.0075, 0.0065, 0.009, 0.006)
    .ellipsoid(0, 1.541, -0.079, 0.027, 0.0042, 0.0085, 0.004).ellipsoid(0, 1.533, -0.0785, 0.022, 0.005, 0.0085, 0.004)
    .ell2(0.078, 1.58, 0.01, 0.0085, 0.03, 0.018, 0.008).ell2(0.083, 1.583, 0.006, 0.005, 0.017, 0.009, 0.005, -1);
  return g;
}
function hairSdf(res = 0.0055) {
  const g = new SdfGrid([-0.135, 1.52, -0.155], [0.135, 1.8, 0.16], res, 0.03), r = new Rng(12);
  g.ellipsoid(0, 1.645, 0.03, 0.082, 0.092, 0.093, 0.02);
  for (let i = 0; i < 130; i++) {
    const a = i * 2.39996, h = 1 - (i / 130) * 1.05, s = Math.sqrt(Math.max(0, 1 - h * h)); // golden-angle cap
    const nx = Math.cos(a) * s, nz = Math.sin(a) * s, ny = h, x = nx * 0.08, y = 1.632 + ny * 0.095, z = 0.018 + nz * 0.095;
    const front = -nz;
    if (y < 1.655 && front > 0.25) continue; // keep the face clear
    if (y < 1.6 && Math.abs(nx) > 0.6) continue;
    const len = 0.035 + r.next() * 0.035, sweep = front > 0.3 ? 0.03 : -0.012; // fringe falls to one side
    g.cone(x, y, z, x + nx * 0.02 + sweep + r.range(-0.014, 0.014), y + ny * 0.024 - (front > 0.3 ? 0.018 : 0.026) + r.range(-0.012, 0.014), z + nz * len * 0.7 + (front > 0.3 ? -0.012 : 0.012), 0.017, 0.0035, 0.005);
  }
  return g;
}
function handSdf(side: number, res = 0.0056) {
  const g = new SdfGrid(side > 0 ? [0.655, 1.32, -0.12] : [-0.9, 1.32, -0.12], side > 0 ? [0.9, 1.42, 0.09] : [-0.655, 1.42, 0.09], res, 0.03), s = side;
  g.cone(s * 0.665, 1.375, 0.01, s * 0.7, 1.375, 0.01, 0.0275, 0.027, 0.02).ellipsoid(s * 0.735, 1.374, 0.006, 0.052, 0.0185, 0.043, 0.02);
  for (let i = 0; i < 4; i++) { const z = -0.026 + i * 0.0205, l = [0.066, 0.075, 0.07, 0.055][i]; g.cone(s * 0.772, 1.374, z, s * (0.772 + l * 0.5), 1.372, z, 0.0115, 0.0105, 0.006).cone(s * (0.772 + l * 0.5), 1.372, z, s * (0.772 + l), 1.37, z, 0.0105, 0.009, 0.004); }
  g.cone(s * 0.705, 1.368, -0.02, s * 0.742, 1.364, -0.056, 0.0165, 0.0125, 0.012).cone(s * 0.742, 1.364, -0.056, s * 0.772, 1.362, -0.07, 0.0125, 0.0095, 0.006);
  return g;
}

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

function weights(pos: number[], ix: Record<string, number>, kind: 'body' | 'head' | 'hand') {
  const si: number[] = [], sw: number[] = [];
  const segs: [string, readonly number[], readonly number[], number][] = [];
  const seg = (n: JN, to: readonly number[], w = 1) => { if (SIDED.includes(n)) for (const s of [1, -1]) segs.push([n + (s > 0 ? 'R' : 'L'), [J[n][0] * s, J[n][1], J[n][2]], [to[0] * s, to[1], to[2]], w]); else segs.push([n, J[n], to, w]); };
  seg('hips', [0, 1.0, 0], 1.2); seg('spine', J.chest, 1.1); seg('chest', [0, 1.38, 0], 1.35); seg('neck', J.head);
  seg('arm', J.fore); seg('fore', J.hand); seg('hand', [0.75, 1.375, 0.01]); seg('leg', J.shin); seg('shin', J.foot); seg('foot', [0.1, 0.03, -0.14]);
  for (let i = 0; i < pos.length; i += 3) {
    const [x, y, z] = [pos[i], pos[i + 1], pos[i + 2]];
    if (kind === 'head') { const k = smooth(1.45, 1.51, y); si.push(ix.head, ix.neck, 0, 0); sw.push(k, 1 - k, 0, 0); continue; }
    if (kind === 'hand') {
      const s = x > 0 ? 'R' : 'L', ax = Math.abs(x), th = z < -0.033 && ax < 0.79 ? smooth(-0.033, -0.045, z) : 0;
      if (th > 0) { si.push(ix['thumb' + s], ix['hand' + s], 0, 0); sw.push(th, 1 - th, 0, 0); continue; }
      const a = smooth(0.768, 0.786, ax), b = smooth(0.806, 0.822, ax), f = 1 - smooth(0.67, 0.7, ax);
      si.push(ix['hand' + s], ix['fing' + s], ix['tip' + s], ix['fore' + s]); sw.push((1 - a) * (1 - f), a * (1 - b), a * b, f * (1 - a)); continue;
    }
    const c: [number, number][] = [];
    for (const [n, a, b, w] of segs) {
      if (/[RL]$/.test(n) && (n.endsWith('R') ? x < -0.01 : x > 0.01)) continue;
      if (/^(leg|shin|foot)/.test(n) && y > 1.02) continue;
      const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], t = clamp(((x - a[0]) * dx + (y - a[1]) * dy + (z - a[2]) * dz) / (dx * dx + dy * dy + dz * dz), 0, 1);
      const d = Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t, z - a[2] - dz * t) / w;
      c.push([ix[n], 1 / (d ** 5 + 1e-7)]);
    }
    c.sort((p, q) => q[1] - p[1]);
    let sum = 0; for (let k = 0; k < 4; k++) sum += c[k]?.[1] ?? 0;
    for (let k = 0; k < 4; k++) { si.push(c[k]?.[0] ?? 0); sw.push((c[k]?.[1] ?? 0) / sum); }
  }
  return { si, sw };
}

const NOISE = `
  float n3h(vec3 p){ p = fract(p*vec3(0.1031,0.103,0.0973)*7.3); p += dot(p, p.yxz+33.33); return fract((p.x+p.y)*p.z); }
  float n3(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
    return mix(mix(mix(n3h(i),n3h(i+vec3(1,0,0)),f.x),mix(n3h(i+vec3(0,1,0)),n3h(i+vec3(1,1,0)),f.x),f.y),
               mix(mix(n3h(i+vec3(0,0,1)),n3h(i+vec3(1,0,1)),f.x),mix(n3h(i+vec3(0,1,1)),n3h(i+vec3(1,1,1)),f.x),f.y),f.z); }`;

export interface CharacterUniforms { power: { value: number }; shirt: { value: number }; pants: { value: number }; strain: { value: number }; shoes: { value: number }; flush: { value: number } }

function skinMaterial(u: CharacterUniforms) {
  const m = new MeshStandardMaterial({ vertexColors: true, roughness: 0.62 });
  m.onBeforeCompile = (s) => {
    s.uniforms.uPower = u.power; s.uniforms.uFlush = u.flush;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aCrease; varying float vCrease; varying vec3 vRest;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvCrease = aCrease; vRest = position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nuniform float uPower; uniform float uFlush; varying float vCrease; varying vec3 vRest; ${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float cr = vCrease * smoothstep(0.2, 2.0, uPower);
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.5,0.33,0.27), cr);
        float vein = smoothstep(0.035, 0.0, abs(n3(vRest*vec3(16.0,30.0,30.0)) - 0.5)) * uFlush;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb*vec3(1.05,0.72,0.66), uFlush*0.45 + vein*0.35);`);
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
         float n = n3(vRest*vec3(9.0,4.5,9.0))*0.65 + n3(vRest*27.0)*0.35; float k = n + 0.22 - uTear*(0.92+bias);`
      : kind === 'pants'
      ? `float n = n3(vRest*vec3(17.0,5.0,17.0))*0.6 + n3(vRest*46.0)*0.4;
         float hem = vRest.y - (uTear < 0.02 ? 0.0 : 0.03 + uTear*0.52) - (n-0.5)*0.26*step(0.02,uTear);
         float rip = n3(vRest*vec3(21.0,34.0,9.0)) + 0.30 - uTear*0.8*smoothstep(0.86,0.7,vRest.y); float k = min(hem, rip);`
      : 'float n = 0.0; float k = 0.5 - uTear;';
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nuniform float uTear; uniform float uStrain; varying vec3 vRest; ${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        ${tear}
        if (k < 0.0) discard;
        float weave = 0.93 + 0.07*sin(vRest.y*2200.0)*sin(vRest.x*2200.0);
        float fold = n3(vRest*vec3(13.0,7.0,13.0));
        diffuseColor.rgb *= weave * mix(0.78 + 0.34*fold, 1.0, uStrain);
        diffuseColor.rgb = mix(diffuseColor.rgb*1.5 + 0.06, diffuseColor.rgb, smoothstep(0.0, ${kind === 'shoes' ? '0.0001' : '0.035'}, k));
        ${kind === 'shirt' ? 'if (vRest.y > 1.235 && vRest.y < 1.285 && abs(vRest.x) < 0.3) diffuseColor.rgb = vec3(0.86,0.82,0.72)*(0.8+0.3*fold);' : ''}
        ${kind === 'shoes' ? 'if (vRest.y < 0.022) diffuseColor.rgb = vec3(0.85); else if (vRest.y < 0.035) diffuseColor.rgb = vec3(0.7,0.15,0.1);' : ''}`);
  };
  m.customProgramCacheKey = () => 'cloth-' + kind;
  return m;
}

/** Builds the hero once. Growth is morphing plus scale on one mesh, so he stays the same person at every stage. */
export function buildCharacter(coarse = 1) {
  const rig = makeRig();
  const u: CharacterUniforms = { power: { value: 0 }, shirt: { value: 0 }, pants: { value: 0 }, strain: { value: 0 }, shoes: { value: 0 }, flush: { value: 0 } };
  const lean = leanBody(0.0125 * coarse), strong = strongBody(0.0125 * coarse, 0.1), b = lean.mesh();
  const skin = new Color(0xc58a63), n = b.pos.length / 3, dp: number[] = [], dn: number[] = [], crease: number[] = [], col: number[] = [];
  for (let i = 0; i < n; i++) {
    const [x, y, z] = [b.pos[i * 3], b.pos[i * 3 + 1], b.pos[i * 3 + 2]], [a, c, d] = [b.nor[i * 3], b.nor[i * 3 + 1], b.nor[i * 3 + 2]];
    let t = 0; for (let k = 0; k < 14; k++) t += strong.sample(x + a * t, y + c * t, z + d * t) * -0.85; // march to the muscular surface
    t = clamp(t, -0.01, 0.1) * (Math.abs(x) > 0.66 ? smooth(0.71, 0.66, Math.abs(x)) : 1) * (y > 1.49 ? smooth(1.53, 1.49, y) : 1);
    dp.push(a * t, c * t, d * t);
    const X = x + a * t, Y = y + c * t, Z = z + d * t, N = strong.normal(X, Y, Z);
    dn.push(N[0] - a, N[1] - c, N[2] - d);
    const e = 0.022, occ = clamp(1 - strong.sample(X + N[0] * e, Y + N[1] * e, Z + N[2] * e) / e, 0, 1);
    crease.push(clamp(occ * 2.1, 0, 1)); const v = 0.96 + 0.06 * Math.sin(x * 40 + y * 31); col.push(skin.r * v, skin.g * v, skin.b * v);
  }
  const w = weights(b.pos, rig.index, 'body');
  const geo = (keep: (x: number, y: number, z: number) => boolean, off: (x: number, y: number, z: number) => number, loose: (y: number) => number) => {
    const map = new Int32Array(n).fill(-1), P: number[] = [], N: number[] = [], M: number[] = [], MN: number[] = [], I: number[] = [], SI: number[] = [], SW: number[] = [], C: number[] = [], K: number[] = [];
    for (let i = 0; i < b.idx.length; i += 3) {
      const t = [b.idx[i], b.idx[i + 1], b.idx[i + 2]];
      if (!t.every((v) => keep(b.pos[v * 3], b.pos[v * 3 + 1], b.pos[v * 3 + 2]))) continue;
      for (const v of t) {
        if (map[v] < 0) {
          map[v] = P.length / 3; const y = b.pos[v * 3 + 1], o = off(b.pos[v * 3], y, b.pos[v * 3 + 2]), l = loose(y);
          for (let k = 0; k < 3; k++) { P.push(b.pos[v * 3 + k] + b.nor[v * 3 + k] * (o + l)); N.push(b.nor[v * 3 + k]); M.push(dp[v * 3 + k] - b.nor[v * 3 + k] * l * 0.9); MN.push(dn[v * 3 + k]); C.push(col[v * 3 + k]); }
          for (let k = 0; k < 4; k++) { SI.push(w.si[v * 4 + k]); SW.push(w.sw[v * 4 + k]); }
          K.push(crease[v]);
        }
        I.push(map[v]);
      }
    }
    return assemble(P, N, I, SI, SW, C, K, M, MN);
  };
  const none = () => 0;
  const body = geo((x) => Math.abs(x) < 0.705, none, none);
  const shirt = geo((x, y, z) => (y > 1.3 ? Math.abs(x) < 0.36 : Math.abs(x) < 0.3) && y > 0.92 && y < 1.455 && !(y > 1.42 && Math.hypot(x, z) < 0.075), () => 0.009, (y) => 0.008 + 0.02 * smooth(1.25, 1.0, y));
  const pants = geo((_x, y) => y < 0.985 && y > 0.075, () => 0.008, (y) => 0.006 + 0.014 * smooth(0.8, 0.25, y));
  const shoes = geo((_x, y) => y < 0.125, (_x, y) => 0.011 + (y < 0.03 ? 0.006 : 0), none);

  const mats = { skin: skinMaterial(u), shirt: clothMaterial(u, 'shirt', 0x27406b), pants: clothMaterial(u, 'pants', 0x3b3f49), shoes: clothMaterial(u, 'shoes', 0xe6e2da) };
  const group = new Group(); group.add(rig.bones.hips);
  const parts: SkinnedMesh[] = [], heads: (SkinnedMesh | Mesh)[] = [];
  const add = (g: BufferGeometry, m: MeshStandardMaterial, isHead = false) => {
    const s = new SkinnedMesh(g, m); s.bindMode = 'detached' as any; s.bind(rig.skeleton, new Matrix4()); s.castShadow = s.receiveShadow = true; s.frustumCulled = false;
    if (g.morphAttributes.position) { s.morphTargetInfluences = [0]; s.morphTargetDictionary = { power: 0 }; }
    (isHead ? heads : parts).push(s); return s;
  };
  add(body, mats.skin); add(shirt, mats.shirt); add(pants, mats.pants); add(shoes, mats.shoes);
  for (const s of [1, -1]) {
    const h = handSdf(s, 0.0056 * coarse).mesh(), hw = weights(h.pos, rig.index, 'hand'), c: number[] = [];
    for (let i = 0; i < h.pos.length; i += 3) { const nail = Math.abs(h.pos[i]) > 0.8 ? 0.06 : 0, kn = Math.abs(Math.abs(h.pos[i]) - 0.775) < 0.008 ? 0.9 : 1; c.push((skin.r + nail) * kn, (skin.g + nail) * kn * 0.98, (skin.b + nail) * kn * 0.97); }
    add(assemble(h.pos, h.nor, h.idx, hw.si, hw.sw, c, new Array(h.pos.length / 3).fill(0)), mats.skin);
  }
  // Head: painted features on sculpted geometry
  const hs = headSdf(0.0046 * coarse), hm = hs.mesh(), hw = weights(hm.pos, rig.index, 'head'), hc: number[] = [], lip = new Color(0xa3553f), brow = new Color(0x2a1a12), c = new Color();
  for (let i = 0; i < hm.pos.length; i += 3) {
    const x = Math.abs(hm.pos[i]), y = hm.pos[i + 1], z = hm.pos[i + 2]; c.copy(skin);
    if (z < -0.06) {
      c.lerp(lip, Math.max(0, 1 - Math.hypot(x / 0.029, (y - 1.537) / 0.0095)) > 0 ? 0.42 : 0);
      c.lerp(new Color(0xc06a50), 0.16 * Math.max(0, 1 - Math.hypot((x - 0.045) / 0.028, (y - 1.562) / 0.022)));
      const by = 1.6165 + 0.005 * Math.sin(clamp((x - 0.012) / 0.042, 0, 1) * Math.PI); if (x > 0.012 && x < 0.05 && Math.abs(y - by) < 0.004) c.lerp(brow, 0.3);
      const ey = Math.hypot((x - 0.031) / 0.0185, (y - 1.592) / 0.0115); if (ey < 1) c.lerp(new Color(0x5a3426), 0.55);
      if (Math.hypot(x - 0.006, y - 1.5575) < 0.0035 && z < -0.09) c.multiplyScalar(0.4);
    }
    const e = 0.012, N = [hm.nor[i], hm.nor[i + 1], hm.nor[i + 2]]; c.multiplyScalar(1 - 0.42 * clamp(1 - hs.sample(hm.pos[i] + N[0] * e, y + N[1] * e, z + N[2] * e) / e, 0, 1));
    hc.push(c.r, c.g, c.b);
  }
  add(assemble(hm.pos, hm.nor, hm.idx, hw.si, hw.sw, hc, new Array(hm.pos.length / 3).fill(0)), mats.skin, true);
  const hh = hairSdf(0.0055 * coarse).mesh(), hhw = weights(hh.pos, rig.index, 'head'), hcol: number[] = [];
  for (let i = 0; i < hh.pos.length; i += 3) { const v = 0.7 + 0.6 * Math.abs(Math.sin(hh.pos[i] * 210 + hh.pos[i + 1] * 90)); hcol.push(0.085 * v, 0.048 * v, 0.03 * v); }
  for (let i = 1; i < hhw.sw.length; i += 4) { hhw.sw[i - 1] = 1; hhw.sw[i] = 0; }
  add(assemble(hh.pos, hh.nor, hh.idx, hhw.si, hhw.sw, hcol, new Array(hh.pos.length / 3).fill(0)), new MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }), true);
  // Brows are strands of their own, so they stay crisp and catch the light
  const bw = new SdfGrid([-0.062, 1.598, -0.105], [0.062, 1.628, -0.03], 0.0022, 0.02), br = new Rng(4);
  for (const s of [1, -1]) for (let i = 0; i < 9; i++) { const q = i / 8, x = 0.013 + q * 0.037, y = 1.6095 + Math.sin(q * 2.5) * 0.0065, z = -0.0895 + q * q * 0.013; bw.cone(s * x, y - 0.0015, z, s * (x + 0.007), y + 0.0022 - q * 0.002 + br.range(0, 0.001), z + q * 0.004, 0.0026, 0.0011, 0.0015); }
  const bm = bw.mesh(), bmw = weights(bm.pos, rig.index, 'head'); add(assemble(bm.pos, bm.nor, bm.idx, bmw.si, bmw.sw, bm.pos.map((_, i) => [0.03, 0.017, 0.011][i % 3]), new Array(bm.pos.length / 3).fill(0)), new MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), true);
  // Eyes as skinned spheres so they mirror and move with the head
  for (const s of [1, -1]) {
    const e = new SphereGeometry(0.0148, 20, 16), p = e.attributes.position, P: number[] = [], N: number[] = [], C: number[] = [];
    for (let i = 0; i < p.count; i++) {
      const X = p.getX(i), Y = p.getY(i), Z = p.getZ(i), r = Math.hypot(X, Y); P.push(X + s * 0.031, Y + 1.592, Z - 0.0705); N.push(X / 0.0148, Y / 0.0148, Z / 0.0148);
      const k = Z > 0 ? 9 : r; if (k < 0.0032) C.push(0.01, 0.01, 0.01); else if (k < 0.0068) C.push(0.13, 0.22, 0.12); else C.push(0.82, 0.79, 0.76);
    }
    const w2 = weights(P, rig.index, 'head');
    add(assemble(P, N, Array.from(e.index!.array), w2.si, w2.sw, C, new Array(p.count).fill(0)), new MeshStandardMaterial({ vertexColors: true, roughness: 0.12 }), true);
  }
  // Eyelids: skin shells around each eye
  for (const s of [1, -1]) for (const [t0, tl] of [[0, 1.3], [1.95, 1.19]]) {
    const e = new SphereGeometry(0.0161, 20, 8, 0, Math.PI * 2, t0, tl), p = e.attributes.position, P: number[] = [], N: number[] = [], C: number[] = [];
    for (let i = 0; i < p.count; i++) { const X = p.getX(i), Y = p.getY(i), Z = p.getZ(i), edge = t0 === 0 && Y < 0.0057 ? 0.22 : 0.86; P.push(X + s * 0.031, Y + 1.592 - s * X * 0.07, Z - 0.0705); N.push(X / 0.0161, Y / 0.0161, Z / 0.0161); C.push(skin.r * edge, skin.g * edge, skin.b * edge); }
    const w2 = weights(P, rig.index, 'head'); add(assemble(P, N, Array.from(e.index!.array), w2.si, w2.sw, C, new Array(p.count).fill(0)), mats.skin, true);
  }
  return { rig, uniforms: u, group, parts, heads };
}

function assemble(P: number[], N: number[], I: number[], SI: number[], SW: number[], C: number[], K: number[], M?: number[], MN?: number[]) {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(P, 3)); g.setAttribute('normal', new Float32BufferAttribute(N, 3)); g.setAttribute('color', new Float32BufferAttribute(C, 3));
  g.setAttribute('aCrease', new Float32BufferAttribute(K, 1)); g.setAttribute('skinIndex', new Uint16BufferAttribute(SI, 4)); g.setAttribute('skinWeight', new Float32BufferAttribute(SW, 4)); g.setIndex(I);
  if (M && MN) { g.morphAttributes.position = [new Float32BufferAttribute(M, 3)]; g.morphAttributes.normal = [new Float32BufferAttribute(MN, 3)]; g.morphTargetsRelative = true; }
  return g;
}
