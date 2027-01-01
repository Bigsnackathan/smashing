import { BoxGeometry, BufferAttribute, BufferGeometry, Color, ConeGeometry, CylinderGeometry, ExtrudeGeometry, Float32BufferAttribute, IcosahedronGeometry, LatheGeometry, Matrix4, MeshStandardMaterial, Euler, Quaternion, Shape, SphereGeometry, TorusGeometry, Vector2, Vector3 } from 'three';
import { Rng, V, clamp, type Mat } from '../core/util';
import { giantParts } from './GiantModels';
import { uClock } from '../render/Film';

export interface PropType {
  geo: BufferGeometry; /** Cheap stand-in for distance. */ far?: BufferGeometry; /** The same with hardly any triangles, for where it is a few dots wide. */ dim?: BufferGeometry; half: [number, number, number]; cy: number; mass: number; mat: Mat;
  /** Energy that tears it off its footing. 0 means it was never fixed. */
  anchor: number; view: number; vehicle?: boolean; hp: number; round?: boolean; breaks?: boolean; colR?: number;
  /** Part of something that walks: its plating soaks up blows, and it cannot be plucked off while that holds. */
  limb?: boolean;
}
export type Fin = [paint: number, rough: number, metal: number, glow: number];
const MATTE: Fin = [0, 0.85, 0, 0], METAL: Fin = [0, 0.4, 0.8, 0], PAINT: Fin = [1, 0.2, 0.3, 0], GLASS: Fin = [0, 0.06, 0.7, 0], RUBBER: Fin = [0, 0.95, 0, 0], GLOW: Fin = [0, 0.4, 0, 1], /** Lamps that are there to be seen in full sun. */ SIGNAL: Fin = [0, 0.3, 0, 6], CHROME: Fin = [0, 0.16, 0.95, 0],
  /** Told apart by roughness: planks and bark; stone; cloth and dull paint keep MATTE. */ WOOD: Fin = [0, 0.8, 0, 0];
const PLANK = new Set([0x7b5432, 0xa67c4a, 0x7f5b33, 0x8a6238, 0xb08a5c, 0x5a4433, 0x6e3b26, 0x7a4129, 0x6a3823, 0x5d3120, 0xb98a5a, 0xc9a26a, 0xc49a63, 0x8c6a48, 0x3b2a1c]);
/** Foliage: a mottled mass of leaves, or cards of separate leaves (their second and third numbers then hold the place on the card). */
const BUSH: Fin = [0, 0.95, 0, -2], /** Marks a leaf card as a spray of needles, or a frond. */ NEEDLE = -1.25;

export class B {
  p: number[] = []; n: number[] = []; c: number[] = []; m: number[] = [];
  add(g: BufferGeometry, col: number, f: Fin, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, vary = 0) {
    const q = (g.index ? g.toNonIndexed() : g).applyMatrix4(new Matrix4().compose(V(x, y, z), new Quaternion().setFromEuler(new Euler(rx, ry, rz)), V(sx, sy, sz)));
    if (f === MATTE && PLANK.has(col)) f = WOOD; const P = q.attributes.position, N = q.attributes.normal, k = new Color(col);
    for (let i = 0; i < P.count; i++) {
      this.p.push(P.getX(i), P.getY(i), P.getZ(i)); this.n.push(N.getX(i), N.getY(i), N.getZ(i));
      const v = vary ? 1 + vary * (Math.sin(P.getX(i) * 9 + P.getZ(i) * 7) * 0.5 + (P.getY(i) - y) * 0.5) : 1;
      this.c.push(k.r * v, k.g * v, k.b * v); this.m.push(...f);
    }
    return this;
  }
  box(col: number, f: Fin, x: number, y: number, z: number, sx: number, sy: number, sz: number, rx = 0, ry = 0, rz = 0) { return this.add(new BoxGeometry(sx, sy, sz), col, f, x, y, z, rx, ry, rz); }
  cyl(col: number, f: Fin, x: number, y: number, z: number, r1: number, r2: number, h: number, seg = 10, rx = 0, rz = 0) { return this.add(new CylinderGeometry(r1, r2, h, seg), col, f, x, y, z, rx, 0, rz); }
  /** A smooth skin over rows of points, mirrored left to right. paint(i, j) picks the finish of each cell. */
  skin(rows: Vector3[][], paint: (i: number, j: number) => [number, Fin] | null) {
    const N = rows.map((r) => r.map(() => V())), R = rows.length, C = rows[0].length, a = V(), b = V();
    for (let i = 0; i < R - 1; i++) for (let j = 0; j < C - 1; j++) { a.subVectors(rows[i + 1][j + 1], rows[i][j]); b.subVectors(rows[i][j + 1], rows[i + 1][j]); a.cross(b).multiplyScalar(-1); for (const [x, y] of [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]]) N[x][y].add(a); }
    for (let i = 0; i < R; i++) for (let j = 0; j < C; j++) { if (rows[i][j].x < 1e-4) N[i][j].x = 0; N[i][j].normalize(); }
    const k = new Color(); for (let i = 0; i < R - 1; i++) for (let j = 0; j < C - 1; j++) { const f = paint(i, j); if (!f) continue; k.set(f[0]); for (const s of [1, -1]) for (const [x, y] of s > 0 ? [[i, j], [i + 1, j + 1], [i + 1, j], [i, j], [i, j + 1], [i + 1, j + 1]] : [[i, j], [i + 1, j], [i + 1, j + 1], [i, j], [i + 1, j + 1], [i, j + 1]]) { const P = rows[x][y], n = N[x][y]; this.p.push(P.x * s, P.y, P.z); this.n.push(n.x * s, n.y, n.z); this.c.push(k.r, k.g, k.b); this.m.push(...f[1]); } }
    return this;
  }
  build() {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new Float32BufferAttribute(this.n, 3)); g.setAttribute('color', new Float32BufferAttribute(this.c, 3)); g.setAttribute('aMat', new Float32BufferAttribute(this.m, 4));
    return g;
  }
}

/** One material for every prop: per-vertex paint, roughness, metalness and glow. */
export function propMaterial() {
  const m = new MeshStandardMaterial({ vertexColors: true });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uClock; attribute vec4 aMat; varying vec4 vMat; varying vec3 vTintI; varying vec3 vObj; varying vec3 vObN; flat varying float vOwn;')
      .replace('#include <color_vertex>', 'vColor.rgb = color; vMat = aMat; vObj = position; vObN = normal; vTintI = vec3(1.0); vOwn = 0.5;\n#ifdef USE_INSTANCING_COLOR\n vTintI = instanceColor.rgb;\n#endif\n#ifdef USE_INSTANCING\n vOwn = fract(sin(dot(floor(instanceMatrix[3].xz * 4.0), vec2(12.9898, 78.233))) * 43758.5453);\n#endif')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        if (aMat.w < -0.5) { // no two trees are the same, and the wind goes through all of them
          vec3 at = vec3(0.0); float own = 0.5;\n#ifdef USE_INSTANCING\n at = instanceMatrix[3].xyz; own = fract(sin(dot(floor(at.xz * 4.0), vec2(12.9898, 78.233))) * 43758.5453);\n#endif
          float gust = 0.5 + 0.5 * sin(uClock * 0.7 + at.x * 0.05 + at.z * 0.03); transformed += vec3(sin(uClock * 1.9 + position.y * 1.3 + at.x), 0.4 * sin(uClock * 2.7 + position.x * 2.0), cos(uClock * 1.6 + position.x * 1.7 + at.z)) * (0.018 + 0.05 * gust) * (aMat.w > -1.5 ? 1.0 : 0.5); transformed.y += (own - 0.5) * 0.5 * smoothstep(3.0, 6.0, position.y); }`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec4 vMat; varying vec3 vTintI; varying vec3 vObj; varying vec3 vObN; flat varying float vOwn; float pr, pm; vec3 thru, bump;
      float lh(vec3 p){ p = fract(p*vec3(0.1031,0.103,0.0973)); p += dot(p, p.yxz+33.33); return fract((p.x+p.y)*p.z); }
      float ln(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(mix(lh(i),lh(i+vec3(1,0,0)),f.x),mix(lh(i+vec3(0,1,0)),lh(i+vec3(1,1,0)),f.x),f.y),mix(mix(lh(i+vec3(0,0,1)),lh(i+vec3(1,0,1)),f.x),mix(lh(i+vec3(0,1,1)),lh(i+vec3(1,1,1)),f.x),f.y),f.z); }`)
      .replace('#include <color_fragment>', `diffuseColor.rgb = vColor.rgb * mix(vec3(1.0), vTintI, vMat.x); bool leafy = vMat.w < -0.5; pr = vMat.y; pm = vMat.z; thru = vec3(0.0); bump = vec3(0.0); float far = length(vFogRay), wet = uHaze.w; vec3 season = mix(vec3(1.18, 0.98, 0.72), vec3(0.82, 1.0, 1.02), vOwn);
        if (vMat.w < -1.5) { float q = ln(vObj*3.1)*0.4 + ln(vObj*11.0)*0.3 + ln(vec3(atan(vObj.z, vObj.x)*17.0, length(vObj.xz)*1.3, vObj.y*2.2))*0.45; diffuseColor.rgb *= (0.2 + 1.2*q*q + 0.3*q) * season; thru = diffuseColor.rgb * 0.25; }
        else if (vMat.w < -1.1) { // a spray of needles: a rib, side twigs swept forward, and the light coming between them
          float u = vMat.y*2.0 - 1.0, v = vMat.z, au = abs(u), wide = (1.0 - v*v*0.85)*(0.55 + 0.45*smoothstep(0.0, 0.18, v)), soft = smoothstep(18.0, 80.0, far), id = floor(v*11.0 - au*3.4), h = lh(vec3(id, step(0.0, u), vColor.g*777.0)), tw = abs(fract(v*11.0 - au*3.4) - 0.5)*2.0, comb = abs(fract(v*62.0 + au*9.0) - 0.5)*2.0;
          if (au > wide*(0.72 + 0.28*h) || (au > 0.05 && tw > mix(0.74 + 0.2*comb*(1.0 - soft), 0.96, soft*0.7))) discard; diffuseColor.rgb *= (0.55 + 0.5*h + 0.45*v) * season * (0.75 + 0.35*(1.0 - tw)); pr = 0.62; bump = vec3(h - 0.5, 0.5*(1.0 - tw), fract(h*7.0) - 0.5) * 0.8; thru = diffuseColor.rgb * vec3(0.7, 0.8, 0.35); }
        else if (leafy) { // separate leaves, thinning out towards the edge of the card
          const float N = 9.0; vec2 g = vMat.yz*N, c = floor(g), d = fract(g) - 0.5; float h = lh(vec3(c, vColor.g*913.0)), a = h*6.283; d += (vec2(h, fract(h*7.7)) - 0.5)*0.36; vec2 r = vec2(d.x*cos(a) + d.y*sin(a), d.y*cos(a) - d.x*sin(a)); float grow = 1.0 + smoothstep(12.0, 60.0, far)*0.7;
          vec2 m = (c + 0.5)/N - 0.5; float blade = abs(r.y)/(0.24*grow*(1.0 - 4.0*r.x*r.x/(grow*grow))); if (blade > 1.0 || abs(r.x) > 0.5*grow || dot(m, m)*3.5 > 0.35 + 0.7*fract(h*13.3)) discard; diffuseColor.rgb *= (0.62 + 0.75*fract(h*5.1)) * season * (0.8 + 0.3*smoothstep(0.0, 0.25, blade)); pr = 0.5 + 0.2*fract(h*3.3); bump = vec3(fract(h*17.0) - 0.5, fract(h*29.0) - 0.3, fract(h*41.0) - 0.5) * 0.9; thru = diffuseColor.rgb * vec3(1.15, 1.25, 0.5); }
        else if (vMat.w < 0.01) {
          float near = 1.0 - smoothstep(14.0, 40.0, far), low = smoothstep(0.55, -0.1, vObj.y + 0.35*ln(vObj*5.0));
          if (abs(pr - 0.8) < 0.004) { // timber: long fibres, knots, grey where the weather gets at it
            vec3 q = vObj + vOwn*7.0; float g = ln(q*vec3(3.0, 1.1, 3.0) + 4.0*ln(q*vec3(0.9, 0.35, 0.9))), f = ln(q*vec3(70.0, 5.0, 70.0))*0.6 + ln(q*vec3(24.0, 60.0, 24.0))*0.4; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.33)))*1.15, 0.3*g) * (0.5 + 0.55*g + 0.5*f*mix(0.5, 1.0, near)); pr = 0.66 + 0.25*f; bump = (vec3(ln(q*vec3(70.0, 5.0, 70.0) + 3.1), 0.5, ln(q*vec3(70.0, 5.0, 70.0) + 7.7)) - 0.5) * 0.7 * near; }
          else if (vMat.y > 0.8) { // stone, plaster and dull paint: grain, stains running down, chipped spots
            float g1 = ln(vObj*vec3(2.3,0.8,2.3) + vOwn*9.0), g2 = ln(vObj*19.0), g3 = ln(vObj*70.0); diffuseColor.rgb *= 0.66 + 0.36*g1 + 0.2*g2 + 0.18*g3*near; pr = 0.72 + 0.26*g2; bump = (vec3(g3, ln(vObj*70.0 + 5.0), ln(vObj*70.0 + 9.0)) - 0.5) * 0.5 * near; }
          else if (vMat.x > 0.5) { // car paint: flakes, a film of road dust that thickens towards the sills, streaks
            float d1 = ln(vObj*vec3(4.0, 1.5, 4.0) + vOwn*31.0), dirt = clamp((0.16 + 0.55*vOwn)*(0.35*d1 + 0.9*low) * (1.0 - 0.6*wet), 0.0, 0.75); if (near > 0.0) { float fl = lh(floor(vObj*420.0)); diffuseColor.rgb *= 1.0 + (fl - 0.5)*0.09*near; } diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.135, 0.105), dirt); pr = mix(0.13 + 0.1*d1, 0.8, dirt); pm *= 1.0 - dirt; }
          else if (pm > 0.5) { float s1 = ln(vObj*vec3(3.0, 1.2, 3.0) + vOwn*13.0), s2 = ln(vObj*vec3(90.0, 9.0, 90.0)); if (pr > 0.3) { float rust = smoothstep(0.76, 0.9, s1 + 0.1*(s2 - 0.5) + 0.14*low); diffuseColor.rgb = mix(diffuseColor.rgb * (0.86 + 0.2*s1 + 0.08*s2), vec3(0.17, 0.07, 0.03) * (0.6 + 0.8*s2), rust); pm *= 1.0 - 0.85*rust; pr = mix(pr + 0.25*(s2 - 0.5), 0.9, rust); } else pr = clamp(pr + 0.18*(s1 - 0.4), 0.04, 1.0); } // bare metal: brushed, rust from the edges of the stains
        } else { diffuseColor.rgb *= 0.5; pr = 0.12; pm = 0.0; }
        float sky = smoothstep(0.2, 0.8, normalize(vObN).y); if (!leafy) { diffuseColor.rgb *= 1.0 - wet*0.35*step(0.5, vMat.y); } pr = mix(pr, pr*0.4 + 0.03, wet*(0.4 + 0.6*sky));`)
      .replace('#include <normal_fragment_maps>', 'normal = normalize(normal + mat3(viewMatrix) * bump / length(viewMatrix[0].xyz));')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(pr, 0.05, 1.0);').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = pm;')
      .replace('#include <emissivemap_fragment>', `if (vMat.w > 0.01) totalEmissiveRadiance += vColor.rgb * (vMat.w > 1.5 ? HDR ? 5.0 : 2.0 : mix(0.35, HDR ? 9.0 : 3.4, uSky.w));`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        #if NUM_DIR_LIGHTS > 0
        if (leafy) { float sh = 1.0;\n#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0\n sh = 0.45; // the lit side of a leaf shades the other one only in part\n#endif
          float back = pow(clamp(dot(-geometryViewDir, directionalLights[0].direction), 0.0, 1.0), 3.0) * 0.9 + 0.22; reflectedLight.directDiffuse += thru * directionalLights[0].color * RECIPROCAL_PI * back * sh; }
        #endif`);
    s.uniforms.uClock = uClock;
  };
  m.customProgramCacheKey = () => 'prop';
  return m;
}
export const PAINTS = [0xb3201c, 0x1d3f73, 0xd8d8d4, 0x24272b, 0x6d747a, 0x8a8f3c, 0xc66a1c, 0x1f5b46, 0x7b1f3a, 0xe3b63a, 0x4b86a8, 0x3c3a37].map((c) => new Color(c));

/** Where one wheel sits in a car's vertex list, and on the car. */
export interface WheelSpot { s: number; n: number; x: number; y: number; z: number }
interface CarSpec { L: number; W: number; H: number; belt: number; hood: number; ws: number; rs: number; deck: number; clear: number; r: number; boxy?: boolean }
const mixAt = (k: [number, number][], z: number) => { for (let i = 1; i < k.length; i++) if (z <= k[i][0]) { const [a, p] = k[i - 1], [b, q] = k[i], t = clamp((z - a) / (b - a || 1), 0, 1); return p + (q - p) * t * t * (3 - 2 * t); } return k[k.length - 1][1]; };
let WHEEL: ((r: number) => B) | null = null;
function wheel(b: B, x: number, y: number, z: number, r: number, side: number) {
  WHEEL ??= (R) => { // a rounded tyre, a dished rim and five spokes, lying on its side
    const w = new B(), t = 0.105, tyre = new LatheGeometry([[0.66, -t], [0.9, -t], [0.985, -t * 0.72], [1, 0], [0.985, t * 0.72], [0.9, t], [0.66, t * 0.86]].map(([a, h]) => new Vector2(a * R, h * (R / 0.33))), 18);
    w.add(tyre, 0x141416, RUBBER).add(new LatheGeometry([[0.66, 0.086], [0.62, 0.05], [0.58, 0.02], [0, 0.03]].map(([a, h]) => new Vector2(a * R, h)).reverse(), 18), 0x25272a, METAL);
    for (let i = 0; i < 5; i++) { const a = (i / 5) * 6.2832; w.box(0xc4c8cc, CHROME, Math.cos(a) * R * 0.33, 0.066, Math.sin(a) * R * 0.33, R * 0.62, 0.03, R * 0.17, 0, -a, 0); } return w.cyl(0xc4c8cc, CHROME, 0, 0.07, 0, R * 0.14, R * 0.17, 0.05, 10).add(new TorusGeometry(R * 0.63, R * 0.035, 4, 18), 0xc4c8cc, CHROME, 0, 0.08, 0, Math.PI / 2); };
  const g = WHEEL(r), m = new Matrix4().makeRotationZ(side > 0 ? -Math.PI / 2 : Math.PI / 2).setPosition(x, y, z), n = V();
  for (let i = 0; i < g.p.length; i += 3) { n.set(g.p[i], g.p[i + 1], g.p[i + 2]).applyMatrix4(m); b.p.push(n.x, n.y, n.z); n.set(g.n[i], g.n[i + 1], g.n[i + 2]).transformDirection(m); b.n.push(n.x, n.y, n.z); } b.c.push(...g.c); b.m.push(...g.m);
}
/** A car body stretched over cross-sections: rounded corners in plan, crowned bonnet, open wheel arches, curved glass. */
function car(s: CarSpec, extra?: (b: B) => void): BufferGeometry {
  const b = new B(), h = s.L / 2, r = s.r, ax = h - r * 2.15, a = r * 1.17, y0 = s.clear, W = s.W / 2, R = s.boxy ? 0.16 : 0.34, belt = s.belt, white = 0xffffff;
  const top: [number, number][] = [[-h, s.hood * 0.9], [-h + 0.35, s.hood], [s.ws - 0.05, belt + 0.015], [s.rs + 0.1, belt + 0.02], [Math.max(s.rs + 0.15, h - 0.12), s.deck + 0.01], [h, s.deck * 0.97]], st = new Set<number>();
  for (let i = 0; i <= 4; i++) { const q = 1 - Math.cos((i / 4) * 1.5708); st.add(-h + R * q); st.add(h - R * q); } for (const c of [-ax, ax]) for (let i = 0; i <= 8; i++) st.add(c - Math.cos((i / 8) * Math.PI) * a); for (let i = 1; i < 9; i++) st.add(-h + R + ((s.L - 2 * R) * i) / 9);
  const zs = [...st].sort((p, q) => p - q).filter((z, i, l) => !i || z - l[i - 1] > 0.004), arch: number[] = [];
  const rows = zs.map((z, k) => {
    const e = Math.max(0, 1 - (h - Math.abs(z)) / R), cut = 1 - Math.sqrt(Math.max(0, 1 - e * e)), front = z < 0, w = W * (1 - 0.025 * Math.min(1, Math.abs(z) / h) ** 2) - cut * R * (s.boxy ? 0.8 : 1.15), T = mixAt(top, z) - cut * (front ? 0.16 : 0.08);
    let lo = y0 + cut * 0.1; arch[k] = 0; for (const c of [-ax, ax]) { const d = Math.abs(z - c); if (d < a - 1e-3) { lo = Math.max(lo, r + Math.sqrt(a * a - d * d) - 0.02); arch[k] = 1; } }
    const mid = y0 + (T - y0) * 0.5, crease = y0 + (T - y0) * 0.74, bulge = arch[k] ? 0.012 : 0;
    return [[w - 0.2, lo], [w * 0.985 - 0.012 + bulge, lo], [w - 0.004 + bulge, Math.max(lo + 0.035, y0 + 0.12)], [w + bulge, Math.max(lo + 0.07, mid)], [w - 0.004, Math.max(lo + 0.1, crease)], [w - 0.03, Math.max(lo + 0.11, T - 0.06)], [w - 0.085, T - 0.012], [w * 0.55, T + (front ? 0.028 : 0.018)], [0, T + (front ? 0.038 : 0.024)]].map(([x, y]) => V(Math.max(0, x), y, z));
  });
  b.skin(rows, (_i, j) => (j === 0 ? [0x0c0d0e, MATTE] : j === 1 && !s.boxy ? [0x1a1b1d, MATTE] : [white, PAINT]));
  for (const [row, d] of [[rows[0], -1], [rows[rows.length - 1], 1]] as const) b.skin(d < 0 ? [row.map((p) => V(0, p.y, p.z - 0.012)), row] : [row, row.map((p) => V(0, p.y, p.z + 0.012))], (_i, j) => (j < 2 ? [0x1a1b1d, MATTE] : [white, PAINT]));
  // The glasshouse
  const run = s.boxy ? 0.16 : 0.72, back = s.boxy ? 0.08 : 0.62, zf = s.ws, zb = s.rs + 0.1, cz: [number, number][] = []; for (let i = 0; i <= 5; i++) { const t = i / 5; cz.push([zf + run * t, Math.sin(t * 1.5708) ** (s.boxy ? 0.5 : 0.92)]); } for (let i = 1; i < 5; i++) cz.push([zf + run + (zb - back - zf - run) * (i / 5), 1]); for (let i = 5; i >= 0; i--) { const t = i / 5; cz.push([zb - back * t, Math.sin(t * 1.5708) ** (s.boxy ? 0.5 : 0.95)]); }
  const tw = s.W * 0.5 * (s.boxy ? 0.92 : 0.74), bw = s.W * (s.boxy ? 0.485 : 0.455), base = belt - 0.03, mid = (zf + zb) / 2 + 0.06;
  const glass = cz.map(([z, k]) => { const T = base + (s.H - base) * k, end = Math.min(1, Math.min(z - zf, zb - z) / 0.5), q = 0.86 + 0.14 * Math.sqrt(Math.max(0, end)), at = (x: number, y: number) => V(x * q, y, z), side = (f: number) => bw + (tw - bw) * f * k; return [at(side(0), base), at(side(0.55) + 0.012, base + (T - base) * 0.55), at(side(0.9), base + (T - base) * 0.9), at(side(1) - 0.05, T - 0.012 * k), at(tw * 0.5, T + 0.022 * k), at(0, T + 0.03 * k)]; });
  const pillar = (i: number) => i === 4 || i === 10 || (s.boxy && (i < 4 || i > 10)) || Math.abs((cz[i][0] + cz[i + 1][0]) / 2 - mid) < 0.14; b.skin(glass, (i, j) => { const slope = i < 5 || i > cz.length - 7; return j < 2 ? (pillar(i) ? [white, PAINT] : [0x11171b, GLASS]) : j === 2 ? [white, PAINT] : slope ? [0x11171b, GLASS] : [white, PAINT]; });
  const wheels: WheelSpot[] = [];
  for (const k of [-1, 1]) {
    for (const z of [-ax, ax]) { const s0 = b.p.length / 3; wheel(b, k * (W - 0.125), r, z, r, k); wheels.push({ s: s0, n: b.p.length / 3 - s0, x: k * (W - 0.125), y: r, z }); b.cyl(0x0a0b0c, MATTE, k * (W - 0.3), r, z, a * 0.98, a * 0.98, 0.1, 14, 0, Math.PI / 2); }
    const light = new SphereGeometry(1, 12, 8), hx = s.W * 0.34, hy = s.hood * 0.8; b.add(light.clone(), 0x15171a, CHROME, k * hx, hy, -h + 0.035, 0, -k * 0.3, 0, s.W * 0.115, 0.085, 0.09).add(light.clone(), 0xfff2d8, GLOW, k * hx * 0.98, hy, -h + 0.012, 0, -k * 0.3, 0, s.W * 0.08, 0.055, 0.085).add(light, 0xa8100c, GLOW, k * s.W * 0.36, s.deck * 0.85, h - 0.03, 0, k * 0.3, 0, s.W * 0.1, 0.065, 0.075);
    b.add(new SphereGeometry(1, 10, 7), white, PAINT, k * (W + 0.09), belt + 0.09, s.ws + 0.42, 0, 0, 0, 0.105, 0.075, 0.07).box(0x9fb0ba, CHROME, k * (W + 0.09), belt + 0.09, s.ws + 0.482, 0.16, 0.1, 0.01).box(0x16181a, MATTE, k * (W + 0.01), belt + 0.03, s.ws + 0.42, 0.1, 0.03, 0.05);
    const sx = W - 0.0035, sy = (belt + y0) / 2 + 0.03, sh = belt - y0 - 0.16; for (const z of [s.ws + 0.12, mid, Math.min(zb - 0.12, ax - a - 0.02)]) if (Math.abs(z) < ax - a) b.box(0x08090a, MATTE, k * sx, sy, z, 0.012, sh, 0.012); for (const z of [mid - 0.26, zb - 0.55]) if (Math.abs(z) < ax - a + 0.3) b.box(0xb9bec3, CHROME, k * (W + 0.006), y0 + (belt - y0) * 0.78, z, 0.022, 0.028, 0.19);
    b.box(0x121315, MATTE, k * bw * 0.985, belt + 0.004, (zf + zb) / 2 + 0.02, 0.03, 0.022, zb - zf - 0.5);
  }
  const gy = s.hood * 0.63; b.box(0x0a0b0c, MATTE, 0, gy, -h - 0.004, s.W * 0.42, s.hood * 0.17, 0.03); for (let i = 0; i < 4; i++) b.box(0xaeb3b8, CHROME, 0, gy - s.hood * 0.065 + i * s.hood * 0.043, -h - 0.018, s.W * 0.4, 0.012, 0.014);
  b.box(0x111214, MATTE, 0, y0 + 0.13, -h + 0.0, s.W * 0.6, 0.12, 0.04).box(0x1a1b1d, MATTE, 0, y0 + 0.12, h - 0.0, s.W * 0.66, 0.15, 0.05).box(0xe8e8e2, MATTE, 0, y0 + 0.36, h + 0.014, 0.46, 0.13, 0.02).box(0xe8e8e2, MATTE, 0, y0 + 0.19, -h - 0.022, 0.42, 0.11, 0.015).box(0x0a0b0c, MATTE, 0, y0 + 0.06, 0, s.W * 0.86, 0.08, s.L * 0.86);
  if (!s.boxy) b.box(0x0c0d0e, MATTE, 0.3, belt + 0.03, s.ws + 0.03, 0.6, 0.012, 0.02, 0, 0.12).box(0x0c0d0e, MATTE, -0.3, belt + 0.03, s.ws + 0.03, 0.6, 0.012, 0.02, 0, 0.12).cyl(0x6e7276, METAL, W * 0.6, y0 + 0.03, h - 0.02, 0.035, 0.035, 0.14, 8, Math.PI / 2);
  extra?.(b);
  const geo = b.build(); geo.userData.wheels = wheels; return geo;
}
const SEDAN: CarSpec = { L: 4.5, W: 1.82, H: 1.44, belt: 0.95, hood: 0.86, ws: -0.95, rs: 1.5, deck: 0.94, clear: 0.24, r: 0.33 };
const beacons = (b: B, y: number, z: number, w: number) => { b.box(0x15161a, MATTE, 0, y, z, w, 0.06, 0.3); b.box(0xff2018, SIGNAL, -w * 0.28, y + 0.09, z, w * 0.4, 0.13, 0.24); b.box(0x2a56ff, SIGNAL, w * 0.28, y + 0.09, z, w * 0.4, 0.13, 0.24); };
const stripe = (b: B, col: number, s: CarSpec) => { for (const k of [-1, 1]) b.box(col, MATTE, k * (s.W / 2 + 0.004), s.belt - 0.3, 0, 0.014, 0.16, s.L * 0.72); };

/** The same silhouette in a dozen boxes, used beyond a few car lengths. */
function farCar(s: CarSpec, body: [number, number, number][] = []) {
  const b = new B(), h = s.L / 2, m = (s.ws + s.rs) / 2, l = s.rs - s.ws, y0 = s.clear, cab = s.boxy ? 0.97 : 0.7;
  b.box(0xffffff, PAINT, 0, (y0 + s.belt) / 2, 0, s.W, s.belt - y0, s.L); b.box(0x1c2429, GLASS, 0, (s.belt + s.H) / 2 - 0.05, m, s.W * 0.86, s.H - s.belt, l * cab); b.box(0xffffff, PAINT, 0, s.H - 0.02, m, s.W * 0.84, 0.07, l * cab * 0.94);
  for (const z of [-1, 1]) b.box(0x17181a, RUBBER, 0, s.r, z * (h - s.r * 2.15), s.W + 0.03, s.r * 1.9, s.r * 1.8);
  b.box(0xfff2d8, GLOW, 0, s.hood * 0.83, -h, s.W * 0.9, 0.12, 0.03); b.box(0x9c0f0c, GLOW, 0, s.deck * 0.84, h, s.W * 0.9, 0.12, 0.03);
  for (const [z, len, top] of body) b.box(0xffffff, PAINT, 0, (y0 + top) / 2 + 0.2, z, s.W * 0.99, top - y0 - 0.4, len);
  return b.build();
}
const LEAVES = [0x4b6b2a, 0x5b7c31, 0x3c5a28, 0x6b8a3a], BARK = 0x5a4a3c;
/** A limb that tapers and bends: rings of n corners along a few points. */
function limb(b: B, pts: Vector3[], r: number[], n: number) {
  const k = new Color(BARK), ring = pts.map((p, i) => { const d = V().subVectors(pts[Math.min(pts.length - 1, i + 1)], pts[Math.max(0, i - 1)]).normalize(), u = V(1, 0, 0.01).cross(d).normalize(), w = d.clone().cross(u); return Array.from({ length: n + 1 }, (_, j) => { const a = (j / n) * Math.PI * 2, o = u.clone().multiplyScalar(Math.cos(a)).addScaledVector(w, Math.sin(a)); return [p.clone().addScaledVector(o, r[i] * (i ? 1 : 1 + 0.35 * Math.abs(Math.sin(a * 2.5)))), o] as const; }); });
  for (let i = 0; i < ring.length - 1; i++) for (let j = 0; j < n; j++) for (const [x, y] of [[i, j], [i, j + 1], [i + 1, j + 1], [i, j], [i + 1, j + 1], [i + 1, j]]) { const [p, o] = ring[x][y]; b.p.push(p.x, p.y, p.z); b.n.push(o.x, o.y, o.z); b.c.push(k.r, k.g, k.b); b.m.push(...WOOD); }
}
/** Clumps of leaves: a dark heart in each and sprays of leaves around it. mid is the height that the crown bulges out from. */
function foliage(b: B, clumps: [Vector3, number][], r: Rng, detail = 1, mid = 4.8, leaf = 1, LEAF = LEAVES, heart = 0x3a5a22, round = 1) {
  clumps.forEach(([c, R], i) => { // a dark heart, so that the crown is not see-through
    const g = new IcosahedronGeometry(round ? 1 : 1.1, round), p = g.attributes.position, n = g.attributes.normal; for (let k = 0; k < p.count; k++) { const h = 0.82 + 0.3 * Math.abs(Math.sin(p.getX(k) * 4 + p.getY(k) * 5 + p.getZ(k) * 3 + i)); n.setXYZ(k, p.getX(k), p.getY(k), p.getZ(k)); p.setXYZ(k, p.getX(k) * h, p.getY(k) * h, p.getZ(k) * h); }
    const q = detail ? 0.62 : 0.9; b.add(g, detail ? heart : LEAF[i % 3], BUSH, c.x, c.y, c.z, 0, r.next() * 6, 0, R * q, R * q * 0.78, R * q, 0.2);
  });
  const per = detail ? 17 : 5; clumps.forEach(([c, R]) => { for (let i = 0; i < per; i++) { // sprays of leaves, some of them hanging
    const h = 1 - ((i + 0.5) / per) * 1.8, a = i * 2.39996 + c.x * 9, q = Math.sqrt(Math.max(0, 1 - h * h)), n = V(Math.cos(a) * q, h, Math.sin(a) * q), at = c.clone().add(V(n.x * R * 0.8, n.y * R * 0.66, n.z * R * 0.8)), face = n.clone().add(V(r.range(-0.9, 0.9), r.range(-0.4, 1), r.range(-0.9, 0.9))).normalize(), u = V(0, 1, 0).cross(face).normalize(), v = face.clone().cross(u), S = r.range(0.62, 0.9) * leaf * (detail ? 1 : 1.25), k = new Color(LEAF[Math.floor(r.next() * 4)]).multiplyScalar(r.range(0.8, 1.3)), N = n.clone().multiplyScalar(0.8).add(V(at.x * 0.16, (at.y - mid) * 0.2, at.z * 0.16)).normalize();
    for (const s of [1, -1]) for (const [x, y] of s > 0 ? [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]] : [[0, 0], [1, 1], [1, 0], [0, 0], [0, 1], [1, 1]]) { const p = at.clone().addScaledVector(u, (x * 2 - 1) * S).addScaledVector(v, (y * 2 - 1) * S); b.p.push(p.x, p.y, p.z); b.n.push(N.x, N.y, N.z); b.c.push(k.r, k.g, k.b); b.m.push(0, x, y, -1); }
  } });
}
/** A street tree: a leaning trunk that forks into limbs, each carrying its own clumps of leaves with sky between them. */
function tree(seed: number, detail = 1, round = 1) {
  const b = new B(), r = new Rng(seed), top = V(0.1, 2.5, -0.06), clumps: [Vector3, number][] = [];
  limb(b, detail ? [V(0, -0.1, 0), V(0.05, 0.9, 0.03), V(-0.03, 1.8, 0.02), top] : [V(0, -0.1, 0), top], detail ? [0.23, 0.155, 0.135, 0.125] : [0.18, 0.13], detail ? 8 : 4);
  for (let i = 0; i < 6; i++) { const a = i * 1.047 + r.range(-0.25, 0.25), out = i === 5 ? 0.25 : r.range(1.15, 1.75), y = i === 5 ? 6.5 : 4.0 + (i % 3) * 0.72 + r.range(-0.2, 0.2), end = V(Math.cos(a) * out, y, Math.sin(a) * out), mid = top.clone().lerp(end, 0.5).add(V(Math.cos(a) * 0.12, -0.18, Math.sin(a) * 0.12)); if (detail) limb(b, [top.clone().add(V(0, -0.12, 0)), mid, end], [0.085, 0.055, 0.022], 5); clumps.push([end, i === 5 ? 1.0 : r.range(0.92, 1.18)]); } clumps.push([V(0.1, 5.1, 0), 1.2]);
  foliage(b, clumps, r, detail, 4.8, 1, LEAVES, 0x3a5a22, round); return b.build(); // the leaves are the same in all forms, only the ball behind them has fewer corners
}
/** One flat blade of green between two edges, bent along the way. pts run from the stem to the tip. */
function frond(b: B, pts: Vector3[], side: Vector3, half: number, up: Vector3, col: Color) {
  const n = pts.length - 1; for (let i = 0; i < n; i++) for (const s of [1, -1]) for (const [x, y] of s > 0 ? [[-1, 0], [1, 0], [1, 1], [-1, 0], [1, 1], [-1, 1]] : [[-1, 0], [1, 1], [1, 0], [-1, 0], [-1, 1], [1, 1]]) { const p = pts[i + y].clone().addScaledVector(side, x * half); b.p.push(p.x, p.y, p.z); b.n.push(up.x + side.x * x * 0.35, up.y, up.z + side.z * x * 0.35); b.c.push(col.r, col.g, col.b); b.m.push(0, (x + 1) / 2, (i + y) / n, NEEDLE); }
}
/** A conifer of height H: a fluted trunk, and whorls of boughs that sweep down and lift again at their tips. bare is how much of the trunk carries none. */
function conifer(seed: number, H: number, R: number, bare: number, bark: number, tiers: number, detail = 1) {
  const b = new B(), r = new Rng(seed), s = detail ? 10 : 5, foot = H * 0.034; const tr = new CylinderGeometry(foot * 0.06, foot, H * 0.98, s, detail ? 6 : 1).translate(0, H * 0.49, 0), tp = tr.attributes.position;
  for (let i = 0; i < tp.count; i++) { const y = tp.getY(i) / H, a = Math.atan2(tp.getZ(i), tp.getX(i)), k = (1 + 0.6 * Math.exp(-y * 26)) * (detail ? 1 + 0.09 * Math.sin(a * 5) * Math.exp(-y * 5) : 1); tp.setX(i, tp.getX(i) * k); tp.setZ(i, tp.getZ(i) * k); } tr.computeVertexNormals(); b.add(tr, bark, WOOD, 0, -0.1, 0);
  const n = detail ? tiers : Math.ceil(tiers * 0.62); for (let i = 0; i < n; i++) {
    const f = i / (n - 1), y = H * (bare + (0.985 - bare) * f), reach = R * (Math.pow(1 - f, 0.8) * (0.86 + 0.24 * r.next()) + 0.07), arms = detail ? (f > 0.85 ? 5 : 8) : 7, a0 = r.next() * 6.28;
    if (i % 2 === 0 || !detail) b.add(new ConeGeometry(reach * (detail ? 0.3 : 0.42), (H * (1 - bare) / n) * (detail ? 3.6 : 2.6), detail ? 7 : 6, 1, true), 0x15220f, BUSH, 0, y - reach * 0.12, 0, 0, a0, 0, 1, 1, 1, 0.2);
    for (let k = 0; k < arms; k++) {
      const a = a0 + (k / arms) * 6.283 + r.range(-0.2, 0.2), l = reach * r.range(0.95, 1.3), dx = Math.cos(a), dz = Math.sin(a), sag = l * r.range(0.42, 0.72) * (1 - f * 0.75), at = (t: number, d: number) => V(dx * l * t, y + (1 - f) * 0.1 * l * t - sag * d, dz * l * t), c = new Color([0x33502c, 0x3d5c30, 0x2b452a, 0x466636][Math.floor(r.next() * 4)]).multiplyScalar(r.range(0.85, 1.25));
      frond(b, detail ? [at(0.04, 0), at(0.55, 0.8), at(1, 0.82)] : [at(0, 0), at(1, 1)], V(-dz, (k % 2 ? 0.55 : -0.55) + r.range(-0.15, 0.15), dx).normalize(), l * (detail ? 0.5 : 0.62), V(dx * 0.45, 0.85, dz * 0.45), c);
    }
  }
  return b.build();
}
/** A stone broken out of something bigger: a lump with a few flat faces struck off it and the edges worn round. */
function stone(seed: number, size: number, detail: number) {
  const g = new IcosahedronGeometry(1, detail), p = g.attributes.position, r = new Rng(seed), cut = Array.from({ length: 9 }, () => ({ n: V(r.range(-1, 1), r.range(-0.8, 1), r.range(-1, 1)).normalize(), d: r.range(0.62, 0.86) })), v = V(), sum = new Map<string, Vector3>(), key = (i: number) => `${Math.round(p.getX(i) * 500)},${Math.round(p.getY(i) * 500)},${Math.round(p.getZ(i) * 500)}`;
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).normalize(); const w = Math.sin(v.x * 6.1 + seed) * Math.sin(v.y * 7.3 + 1) * Math.sin(v.z * 5.7 + 2); for (const c of cut) { const o = v.dot(c.n) - c.d; if (o > 0) v.addScaledVector(c.n, -o * 0.92); } v.multiplyScalar(1 + w * 0.06); p.setXYZ(i, v.x * size * 1.2, v.y * size * 0.82, v.z * size); }
  g.computeVertexNormals(); const N = g.attributes.normal; for (let i = 0; i < p.count; i++) { const k = key(i), m = sum.get(k) ?? V(); m.add(v.fromBufferAttribute(N, i)); sum.set(k, m); } for (let i = 0; i < p.count; i++) { const m = sum.get(key(i))!.clone().normalize().lerp(v.fromBufferAttribute(N, i), 0.45).normalize(); N.setXYZ(i, m.x, m.y, m.z); } return g;
}
/** A ribbed column with a round top. */
const rib = (r: number, h: number, n = 9) => { const g = new SphereGeometry(1, n * 2, 10), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = r * (1 + 0.16 * Math.cos(Math.atan2(z, x) * n)); p.setXYZ(i, x * k, y * r + (y > 0 ? 1 : -1) * Math.max(0, h / 2 - r), z * k); } g.computeVertexNormals(); return g; };

export function makePropTypes(): Record<string, PropType> {
  const t: Record<string, PropType> = {};
  const veh = (n: string, s: CarSpec, mass: number, x?: (b: B) => void) => (t[n] = { geo: car(s, x), far: farCar(s, n === 'truck' ? [[1, 5, 3.1]] : n === 'firetruck' ? [[1.1, 6, 2.7]] : n === 'van' || n === 'ambulance' ? [[1.1, 2.9, 2]] : []), half: [s.W / 2, (s.H - s.clear) / 2, s.L / 2], cy: (s.H + s.clear) / 2, mass, mat: 'metal', anchor: 0, view: 240, vehicle: true, hp: 1 });
  veh('sedan', SEDAN, 1350);
  veh('suv', { ...SEDAN, L: 4.7, W: 1.95, H: 1.8, belt: 1.12, hood: 1.05, ws: -1.05, rs: 2.05, deck: 1.1, clear: 0.32, r: 0.39 }, 2000);
  const van = { ...SEDAN, L: 5.3, W: 2.02, H: 2.3, belt: 1.25, hood: 1.12, ws: -1.95, rs: 2.55, deck: 1.24, clear: 0.3, r: 0.38, boxy: true };
  veh('van', van, 2200, (b) => { for (const k of [-1, 1]) b.box(0xffffff, PAINT, k * 0.94, 1.7, 1.1, 0.1, 1.05, 2.9); b.box(0xffffff, PAINT, 0, 1.75, 2.52, 1.8, 0.95, 0.08); });
  veh('pickup', { ...SEDAN, L: 5.4, W: 1.98, H: 1.82, belt: 1.12, hood: 1.08, ws: -1.1, rs: 0.65, deck: 1.1, clear: 0.36, r: 0.41 }, 2100, (b) => b.box(0x1b1c1e, MATTE, 0, 1.13, 1.78, 1.6, 0.03, 1.55));
  const tr: CarSpec = { ...SEDAN, L: 7.4, W: 2.4, H: 2.75, belt: 1.55, hood: 1.5, ws: -3.5, rs: -1.75, deck: 0.95, clear: 0.5, r: 0.5, boxy: true };
  veh('truck', tr, 7800, (b) => b.box(0xffffff, PAINT, 0, 2.15, 1.0, 2.4, 2.35, 5.0).box(0x8a8d90, METAL, 0, 2.15, 3.52, 2.2, 2.15, 0.06)); t.truck.half = [1.2, 1.4, 3.7]; t.truck.cy = 1.9;
  const bus: CarSpec = { ...SEDAN, L: 10.6, W: 2.55, H: 3.05, belt: 1.45, hood: 1.42, ws: -5.15, rs: 5.1, deck: 1.45, clear: 0.42, r: 0.5, boxy: true };
  veh('bus', bus, 11500, (b) => { for (let i = 0; i < 6; i++) for (const k of [-1, 1]) b.box(0xffffff, PAINT, k * 1.18, 2.2, -4 + i * 1.7, 0.08, 1.5, 0.12); });
  { const w = new B(); w.add(new CylinderGeometry(0.34, 0.34, 0.2, 16), 0x141416, RUBBER, 0, 0.1, 0).cyl(0xa4a8ac, CHROME, 0, 0.1, 0, 0.2, 0.2, 0.22, 12); t.tyre = { geo: w.build(), half: [0.34, 0.1, 0.34], cy: 0.1, mass: 22, mat: 'metal', anchor: 0, view: 90, hp: 1e9, round: true };
    const d = new B(); d.box(0xffffff, PAINT, 0, 0.05, 0.16, 1.1, 0.07, 0.62).box(0x0f1417, GLASS, 0, 0.05, -0.3, 0.9, 0.03, 0.34).box(0x17181a, MATTE, 0, 0.0, 0.16, 1.0, 0.05, 0.54); t.cardoor = { geo: d.build(), half: [0.55, 0.06, 0.48], cy: 0.05, mass: 32, mat: 'metal', anchor: 0, view: 90, hp: 1e9 };
    const h = new B(); h.box(0xffffff, PAINT, 0, 0.06, 0, 1.5, 0.05, 1.1).box(0xffffff, PAINT, 0, 0.09, 0, 0.7, 0.04, 1.0).box(0x17181a, MATTE, 0, 0.02, 0, 1.3, 0.04, 0.9); t.bonnet = { geo: h.build(), half: [0.75, 0.06, 0.55], cy: 0.05, mass: 24, mat: 'metal', anchor: 0, view: 90, hp: 1e9 }; }
  veh('police', SEDAN, 1500, (b) => { beacons(b, 1.5, 0.35, 1.2); stripe(b, 0x1c3f94, SEDAN); });
  veh('ambulance', van, 2800, (b) => { beacons(b, 2.36, -1.2, 1.6); stripe(b, 0xc2261c, van); for (const k of [-1, 1]) { b.box(0xffffff, PAINT, k * 0.95, 1.72, 1.1, 0.1, 1.05, 2.9); b.box(0xc2261c, MATTE, k * 1.006, 1.75, 1.1, 0.01, 0.6, 0.2); b.box(0xc2261c, MATTE, k * 1.006, 1.75, 1.1, 0.01, 0.2, 0.6); } });
  veh('firetruck', { ...tr, L: 8.4 }, 12500, (b) => { beacons(b, 2.8, -2.9, 1.9); b.box(0xffffff, PAINT, 0, 1.95, 1.1, 2.4, 1.9, 6); b.box(0xc9ccd0, METAL, 0, 3.05, 0.9, 0.7, 0.12, 6.6); for (let i = 0; i < 12; i++) b.box(0xc9ccd0, METAL, 0, 3.14, -2.1 + i * 0.55, 0.6, 0.05, 0.06); for (const k of [-1, 1]) for (let i = 0; i < 3; i++) b.box(0xb9bdc1, METAL, k * 1.21, 1.6, -0.7 + i * 1.7, 0.02, 0.9, 1.4); }); t.firetruck.half = [1.2, 1.35, 4.2]; t.firetruck.cy = 1.85;

  const P = (n: string, geo: B, half: [number, number, number], cy: number, mass: number, mat: Mat, anchor: number, view: number, hp = 1e9, o: Partial<PropType> = {}) => (t[n] = { geo: geo.build(), half, cy, mass, mat, anchor, view, hp, ...o });
  P('lamp', new B().cyl(0x3d4246, METAL, 0, 3, 0, 0.06, 0.1, 6, 8).cyl(0x33373a, METAL, 0, 0.25, 0, 0.16, 0.2, 0.5, 8).box(0x3d4246, METAL, 0, 5.95, -0.75, 0.08, 0.08, 1.6).box(0x2c3033, METAL, 0, 5.92, -1.6, 0.26, 0.1, 0.6).box(0xffe3b0, GLOW, 0, 5.86, -1.6, 0.2, 0.03, 0.5), [0.1, 3, 0.1], 3, 160, 'metal', 5000, 130);
  P('trafficlight', new B().cyl(0x2c3033, METAL, 0, 2.6, 0, 0.08, 0.11, 5.2, 8).box(0x2c3033, METAL, 0, 5.1, -2.2, 0.1, 0.1, 4.4).box(0x16181a, MATTE, 0, 4.7, -4.1, 0.34, 0.95, 0.3).box(0x3a0d08, MATTE, 0, 5.0, -4.26, 0.2, 0.2, 0.04).box(0x6b5510, MATTE, 0, 4.7, -4.26, 0.2, 0.2, 0.04).box(0x1ba04c, SIGNAL, 0, 4.4, -4.26, 0.2, 0.2, 0.04), [0.12, 2.6, 0.12], 2.6, 260, 'metal', 7000, 150);
  t.tree = { geo: tree(4), far: tree(4, 0), dim: tree(4, 0, 0), half: [0.24, 2.6, 0.24], cy: 2.6, mass: 420, mat: 'wood', anchor: 9000, view: 210, hp: 1e9 };
  { const b = new B().cyl(0x5a4433, MATTE, 0, 0.22, 0, 0.17, 0.27, 0.5, 8); for (let i = 0; i < 9; i++) { const a = i * 0.698, h = 0.18 + ((i * 7) % 5) * 0.09; b.add(new ConeGeometry(0.05, h, 4), i % 2 ? 0xc49a63 : 0xa67c4a, MATTE, Math.cos(a) * 0.12, 0.46 + h / 2, Math.sin(a) * 0.12, Math.sin(a) * 0.25, a, -Math.cos(a) * 0.25); } P('stump', b.cyl(0xc9a26a, MATTE, 0, 0.47, 0, 0.13, 0.16, 0.05, 8), [0.2, 0.25, 0.2], 0.25, 160, 'wood', 40000, 90); }
  { const b = new B(), W = 1.28, H = 6.4, CREAM = 0xf3e9d2, DARK = 0x1d2023, LACQUER: Fin = [0, 0.3, 0.05, 0]; // a tram car: its front is -Z like every vehicle
    b.box(0xffffff, PAINT, 0, 1.0, 0, W * 2, 1.0, H * 2 - 0.5).box(CREAM, LACQUER, 0, 2.92, 0, W * 2, 0.44, H * 2 - 0.5).box(DARK, GLASS, 0, 2.1, 0, W * 2 - 0.1, 1.24, H * 2 - 0.6).box(0xc9ccd0, METAL, 0, 3.24, 0, W * 2 - 0.3, 0.2, H * 2 - 0.9).box(DARK, MATTE, 0, 0.44, 0, W * 2 - 0.5, 0.3, H * 2 - 1.4).box(CREAM, LACQUER, 0, 1.47, 0, W * 2 + 0.04, 0.09, H * 2 - 0.48);
    for (let i = 0; i < 8; i++) for (const k of [-1, 1]) b.box(CREAM, LACQUER, k * (W - 0.03), 2.1, -H + 0.75 + i * ((H * 2 - 1.5) / 7), 0.08, 1.24, i % 3 === 1 ? 0.2 : 0.12);
    for (const k of [-1, 1]) for (const z of [-3.1, 3.1]) b.box(0xffffff, PAINT, k * (W + 0.005), 1.75, z, 0.05, 2.35, 1.5).box(DARK, GLASS, k * (W + 0.02), 2.0, z - 0.36, 0.05, 1.5, 0.56).box(DARK, GLASS, k * (W + 0.02), 2.0, z + 0.36, 0.05, 1.5, 0.56);
    for (const e of [-1, 1]) { b.box(0xffffff, PAINT, 0, 1.0, e * (H - 0.14), W * 2 - 0.34, 1.0, 0.36).box(0x2c3c46, GLASS, 0, 2.12, e * (H - 0.2), W * 2 - 0.34, 1.26, 0.22, e * 0.1).box(CREAM, LACQUER, 0, 2.12, e * (H - 0.1), 0.09, 1.26, 0.1, e * 0.1).box(0x15171a, MATTE, -0.55, 1.78, e * (H + 0.01), 0.7, 0.03, 0.03, 0, 0, 0.5).box(CREAM, LACQUER, 0, 1.3, e * (H + 0.03), 0.62, 0.34, 0.03).box(0xb9371f, PAINT, 0, 1.3, e * (H + 0.05), 0.46, 0.2, 0.03).box(CREAM, LACQUER, 0, 2.94, e * (H - 0.2), W * 2 - 0.34, 0.42, 0.34).box(0xffd9a0, GLOW, 0, 2.95, e * (H - 0.02), 1.3, 0.24, 0.04).box(0x2a2c2f, METAL, 0, 0.56, e * (H + 0.02), 2.0, 0.24, 0.3); for (const k of [-1, 1]) b.cyl(0xfff3d6, SIGNAL, k * 0.78, 1.02, e * (H + 0.05), 0.15, 0.15, 0.06, 14, Math.PI / 2).box(0xff2a18, GLOW, k * 1.0, 1.35, e * (H + 0.04), 0.2, 0.08, 0.04); }
    for (const z of [-4.1, -2.5, 2.5, 4.1]) for (const k of [-1, 1]) b.cyl(0x3a3d41, METAL, k * 0.78, 0.37, z, 0.37, 0.37, 0.14, 16, 0, Math.PI / 2);
    b.box(0x3a3d41, METAL, 0, 3.5, 0.6, 1.5, 0.06, 0.1).box(0x3a3d41, METAL, 0, 3.75, 0.2, 0.06, 0.06, 1.4, 0.5).box(0x3a3d41, METAL, 0, 3.4, -2.4, 1.2, 0.26, 1.8);
    P('tram', b, [1.3, 1.45, 6.45], 1.85, 22000, 'metal', 0, 420, 1, { vehicle: true, limb: true }); }
  P('hydrant', new B().cyl(0xc22a1d, MATTE, 0, 0.35, 0, 0.13, 0.16, 0.7, 10).add(new SphereGeometry(0.14, 10, 6), 0xc22a1d, MATTE, 0, 0.72, 0).cyl(0xd8d3c0, METAL, 0, 0.48, 0, 0.06, 0.06, 0.44, 8, 0, Math.PI / 2), [0.17, 0.42, 0.17], 0.42, 130, 'metal', 2500, 70);
  P('bin', new B().cyl(0x2f4a3a, MATTE, 0, 0.5, 0, 0.32, 0.27, 1, 12).cyl(0x1b1c1d, MATTE, 0, 1.02, 0, 0.34, 0.34, 0.07, 12), [0.3, 0.52, 0.3], 0.52, 24, 'metal', 0, 70);
  P('bench', new B().box(0x7b5432, MATTE, 0, 0.46, 0, 1.8, 0.06, 0.46).box(0x7b5432, MATTE, 0, 0.8, 0.24, 1.8, 0.36, 0.05, -0.15).box(0x2a2c2e, METAL, -0.7, 0.23, 0, 0.06, 0.46, 0.44).box(0x2a2c2e, METAL, 0.7, 0.23, 0, 0.06, 0.46, 0.44), [0.9, 0.48, 0.28], 0.48, 60, 'wood', 0, 80, 30000, { breaks: true });
  P('mailbox', new B().box(0x274b86, MATTE, 0, 0.72, 0, 0.5, 0.95, 0.46).cyl(0x274b86, MATTE, 0, 1.18, 0, 0.23, 0.23, 0.5, 12, 0, Math.PI / 2).box(0x1a1a1a, MATTE, 0, 0.12, 0, 0.4, 0.24, 0.36), [0.26, 0.7, 0.24], 0.7, 70, 'metal', 900, 80);
  P('sign', new B().cyl(0x8a8d90, METAL, 0, 1.3, 0, 0.035, 0.035, 2.6, 6).add(new CylinderGeometry(0.4, 0.4, 0.03, 8), 0xb3201c, MATTE, 0, 2.4, 0.05, Math.PI / 2, 0, Math.PI / 8), [0.08, 1.35, 0.08], 1.35, 28, 'metal', 700, 80);
  const box = new B().box(0x8f887c, MATTE, 0, 0.33, 0, 0.86, 0.62, 2.36).box(0x9a9286, MATTE, 0, 0.66, 0, 0.98, 0.1, 2.48).box(0x7d766a, MATTE, 0, 0.05, 0, 0.94, 0.1, 2.44).box(0x3a2c20, MATTE, 0, 0.715, 0, 0.78, 0.02, 2.28); foliage(box, [[V(0.02, 0.98, -0.78), 0.4], [V(-0.05, 1.08, -0.2), 0.47], [V(0.06, 1.0, 0.36), 0.42], [V(-0.02, 1.02, 0.86), 0.36]], new Rng(77), 1, 0.7, 0.42); P('planter', box, [0.45, 0.5, 1.2], 0.5, 900, 'concrete', 0, 110);
  P('dumpster', new B().box(0x2d5a3f, MATTE, 0, 0.7, 0, 1.9, 1.15, 1.2).box(0x1b1d1e, MATTE, 0, 1.33, 0.06, 1.95, 0.08, 1.24, 0.08).box(0x23462f, MATTE, 0, 0.7, 0.62, 1.7, 0.1, 0.06), [0.97, 0.68, 0.62], 0.68, 480, 'metal', 0, 90);
  P('crate', new B().box(0xa67c4a, MATTE, 0, 0.5, 0, 0.94, 0.94, 0.94).box(0x7f5b33, MATTE, 0, 0.06, 0, 1, 0.12, 1).box(0x7f5b33, MATTE, 0, 0.94, 0, 1, 0.12, 1).box(0x7f5b33, MATTE, 0, 0.5, 0, 1.0, 0.1, 1.0), [0.5, 0.5, 0.5], 0.5, 70, 'wood', 0, 90, 2500, { breaks: true });
  P('barrel', new B().cyl(0xffffff, [1, 0.45, 0.4, 0], 0, 0.45, 0, 0.3, 0.3, 0.9, 14).cyl(0xffffff, [1, 0.45, 0.4, 0], 0, 0.3, 0, 0.315, 0.315, 0.04, 14).cyl(0xffffff, [1, 0.45, 0.4, 0], 0, 0.6, 0, 0.315, 0.315, 0.04, 14), [0.31, 0.45, 0.31], 0.45, 60, 'metal', 0, 90, 9000, { round: true });
  P('container', new B().box(0xffffff, [1, 0.6, 0.3, 0], 0, 1.3, 0, 2.4, 2.55, 6).box(0x2a2b2c, MATTE, 0, 1.3, 3.01, 2.2, 2.35, 0.05).box(0x9c9fa1, METAL, 0.4, 1.3, 3.05, 0.05, 2.3, 0.05).box(0x9c9fa1, METAL, -0.4, 1.3, 3.05, 0.05, 2.3, 0.05), [1.2, 1.28, 3], 1.28, 3600, 'metal', 0, 200, 1);
  P('tank', new B().cyl(0xd4d6d4, [0, 0.4, 0.5, 0], 0, 2.4, 0, 1.6, 1.6, 4.2, 20).add(new SphereGeometry(1.6, 20, 8, 0, 6.3, 0, 1.57), 0xd4d6d4, [0, 0.4, 0.5, 0], 0, 4.5, 0, 0, 0, 0, 1, 0.35, 1).cyl(0xb3201c, MATTE, 0, 3.2, 0, 1.615, 1.615, 0.4, 20).cyl(0x55585a, METAL, 0, 0.15, 0, 1.7, 1.7, 0.3, 20), [1.5, 2.5, 1.5], 2.5, 5200, 'metal', 60000, 380, 260000, { round: true });
  P('fence', new B().box(0xe9e6de, MATTE, 0, 0.75, 0, 2.5, 0.08, 0.05).box(0xe9e6de, MATTE, 0, 0.35, 0, 2.5, 0.08, 0.05).add((() => { const b = new B(); for (let i = 0; i < 9; i++) b.box(0xe9e6de, MATTE, -1.15 + i * 0.29, 0.5, 0.04, 0.12, 1, 0.03); return b.build(); })(), 0xe9e6de, MATTE), [1.25, 0.5, 0.05], 0.5, 22, 'wood', 260, 75, 800, { breaks: true });
  P('bbq', new B().add(new SphereGeometry(0.32, 12, 8), 0x1c1d1f, METAL, 0, 0.85, 0, 0, 0, 0, 1, 0.8, 1).cyl(0x777a7c, METAL, 0.15, 0.35, 0.1, 0.02, 0.02, 0.75, 5).cyl(0x777a7c, METAL, -0.15, 0.35, 0.1, 0.02, 0.02, 0.75, 5).cyl(0x777a7c, METAL, 0, 0.35, -0.15, 0.02, 0.02, 0.75, 5), [0.32, 0.55, 0.32], 0.55, 18, 'metal', 0, 50);
  const rock = stone(3, 0.7, 2);
  P('rock', new B().add(rock, 0x7d7970, MATTE, 0, 0.45, 0), [0.65, 0.42, 0.55], 0.42, 700, 'concrete', 0, 110);
  P('statue', new B().box(0xb5ada0, MATTE, 0, 0.6, 0, 2.2, 1.2, 2.2).box(0xa39b8e, MATTE, 0, 1.35, 0, 1.6, 0.3, 1.6).add(new TorusGeometry(1.0, 0.2, 8, 24), 0x7f6a3c, METAL, 0, 2.9, 0, 0.3, 0.4, 0).add(new SphereGeometry(0.45, 14, 10), 0x9a7f45, METAL, 0, 2.9, 0).cyl(0x7f6a3c, METAL, 0, 1.8, 0, 0.12, 0.2, 0.8, 8), [1.1, 1.9, 1.1], 1.9, 6800, 'concrete', 45000, 190);
  P('pipe', new B().add(new CylinderGeometry(0.42, 0.42, 4, 14, 1, true), 0x9d9a92, MATTE, 0, 0.42, 0, 0, 0, Math.PI / 2).add(new CylinderGeometry(0.34, 0.34, 4, 14, 1, true).scale(-1, 1, 1), 0x55534e, MATTE, 0, 0.42, 0, 0, 0, Math.PI / 2), [2, 0.42, 0.42], 0.42, 1100, 'concrete', 0, 110);
  P('girder', new B().box(0xa8502a, MATTE, 0, 0.36, 0, 6, 0.05, 0.3).box(0xa8502a, MATTE, 0, 0.03, 0, 6, 0.05, 0.3).box(0x8f4323, MATTE, 0, 0.2, 0, 6, 0.32, 0.04), [3, 0.2, 0.15], 0.2, 620, 'metal', 0, 120);
  P('barrier', new B().box(0xe07b1a, MATTE, 0, 0.7, 0, 1.5, 0.28, 0.05).box(0xf0f0ea, MATTE, 0.3, 0.7, 0.002, 0.25, 0.28, 0.052).box(0xf0f0ea, MATTE, -0.35, 0.7, 0.002, 0.25, 0.28, 0.052).box(0x55585a, METAL, -0.6, 0.42, 0, 0.06, 0.85, 0.4).box(0x55585a, METAL, 0.6, 0.42, 0, 0.06, 0.85, 0.4), [0.75, 0.44, 0.2], 0.44, 20, 'metal', 0, 70);
  P('cone', new B().add(new ConeGeometry(0.17, 0.66, 10), 0xe2571a, MATTE, 0, 0.36, 0).box(0x26262a, MATTE, 0, 0.02, 0, 0.4, 0.04, 0.4).cyl(0xf4f4f0, MATTE, 0, 0.42, 0, 0.09, 0.125, 0.12, 10), [0.17, 0.33, 0.17], 0.33, 4, 'wood', 0, 50);
  const cr = new B(), Yc = 0xd9a21a; cr.box(0x8f887c, MATTE, 0, 0.4, 0, 3.4, 0.8, 3.4); for (const a of [-0.7, 0.7]) for (const c of [-0.7, 0.7]) cr.box(Yc, MATTE, a, 17, c, 0.16, 33, 0.16); for (let i = 0; i < 16; i++) for (const k of [0, 1, 2, 3]) cr.box(Yc, MATTE, k < 2 ? (k ? 0.7 : -0.7) : 0, 1.6 + i * 2, k < 2 ? 0 : k === 2 ? 0.7 : -0.7, k < 2 ? 0.07 : 2, 0.07, k < 2 ? 2 : 0.07, k < 2 ? 0.75 * (i % 2 ? 1 : -1) : 0, 0, k < 2 ? 0 : 0.75 * (i % 2 ? 1 : -1));
  cr.box(Yc, MATTE, 0, 34, -9, 0.5, 0.9, 24).box(Yc, MATTE, 0, 34, 7, 0.9, 0.7, 9).box(0x77736a, MATTE, 0, 33.2, 10, 1.6, 2, 2).box(0xf0f0ea, GLASS, 1, 33, 0, 1.2, 1.7, 1.5).cyl(0x222222, METAL, 0, 24, -17, 0.03, 0.03, 19, 4).box(0xd9a21a, MATTE, 0, 14.4, -17, 0.5, 0.6, 0.5);
  P('crane', cr, [0.9, 17, 0.9], 17, 9000, 'metal', 90000, 400);
  P('cafetable', new B().cyl(0xeceae4, MATTE, 0, 0.74, 0, 0.42, 0.42, 0.04, 16).cyl(0x2a2c2e, METAL, 0, 0.37, 0, 0.03, 0.03, 0.74, 6).cyl(0x2a2c2e, METAL, 0, 0.02, 0, 0.25, 0.25, 0.04, 12).cyl(0x9a3324, MATTE, 0, 2.2, 0, 0.05, 1.2, 0.4, 8).cyl(0x8a8d90, METAL, 0, 1.5, 0, 0.02, 0.02, 1.5, 6), [0.35, 1.1, 0.35], 1.1, 26, 'metal', 0, 80);
  P('desk', new B().box(0xb08a5c, MATTE, 0, 0.74, 0, 1.5, 0.05, 0.75).box(0x55585a, METAL, -0.68, 0.36, 0, 0.05, 0.72, 0.65).box(0x55585a, METAL, 0.68, 0.36, 0, 0.05, 0.72, 0.65).box(0x16181a, MATTE, 0, 1.05, -0.1, 0.6, 0.36, 0.04).box(0x3f7fa8, SIGNAL, 0, 1.05, -0.077, 0.55, 0.31, 0.01), [0.75, 0.6, 0.38], 0.6, 45, 'wood', 0, 60, 4000, { breaks: true });
  P('officechair', new B().box(0x26282c, MATTE, 0, 0.5, 0, 0.5, 0.1, 0.5).box(0x26282c, MATTE, 0, 0.88, 0.24, 0.46, 0.6, 0.08).cyl(0x777a7c, METAL, 0, 0.27, 0, 0.03, 0.03, 0.4, 6).cyl(0x1c1d1f, MATTE, 0, 0.06, 0, 0.28, 0.28, 0.06, 5), [0.26, 0.6, 0.26], 0.6, 14, 'metal', 0, 50);
  P('sofa', new B().box(0x6b4a54, MATTE, 0, 0.32, 0, 1.9, 0.4, 0.85).box(0x6b4a54, MATTE, 0, 0.7, 0.36, 1.9, 0.6, 0.2).box(0x5d3f49, MATTE, -0.92, 0.48, 0, 0.18, 0.5, 0.85).box(0x5d3f49, MATTE, 0.92, 0.48, 0, 0.18, 0.5, 0.85), [0.98, 0.48, 0.44], 0.48, 60, 'wood', 0, 60);
  P('table', new B().box(0x8a6238, MATTE, 0, 0.74, 0, 1.3, 0.06, 0.8).box(0x8a6238, MATTE, -0.55, 0.36, 0, 0.07, 0.72, 0.6).box(0x8a6238, MATTE, 0.55, 0.36, 0, 0.07, 0.72, 0.6), [0.65, 0.39, 0.4], 0.39, 28, 'wood', 0, 60, 3000, { breaks: true });
  const shf = new B(); for (let i = 0; i < 4; i++) { shf.box(0xc9c3b6, MATTE, 0, 0.2 + i * 0.5, 0, 1.6, 0.04, 0.45); for (let k = 0; k < 6; k++) shf.box([0xb3402a, 0x2f6a8f, 0xd9a21a, 0x4b7b3a][(i + k) % 4], MATTE, -0.62 + k * 0.25, 0.33 + i * 0.5, 0, 0.17, 0.22, 0.3); } shf.box(0x8a8d90, METAL, -0.8, 1, 0, 0.04, 2, 0.45).box(0x8a8d90, METAL, 0.8, 1, 0, 0.04, 2, 0.45);
  P('shelf', shf, [0.82, 1, 0.24], 1, 80, 'metal', 0, 60);
  P('brick', new B().box(0x9a4632, MATTE, 0, 0.05, 0, 0.22, 0.1, 0.11), [0.11, 0.05, 0.055], 0.05, 3, 'brick', 0, 45);
  // ---- Hill, headland and desert ----------------------------------------------------------------
  const cc = new B(); cc.box(0x7a1f1a, MATTE, 0, 0.95, 0, 2.3, 0.95, 7.6).box(0xe9dfc4, MATTE, 0, 1.5, 0, 2.34, 0.12, 7.64).box(0x3b2a1c, MATTE, 0, 0.42, 0, 1.9, 0.3, 7).box(0xd8cba8, MATTE, 0, 3.05, 0, 2.5, 0.16, 8.2).box(0x7a1f1a, MATTE, 0, 3.25, 0, 1.5, 0.28, 6.2).box(0x1c2429, GLASS, 0, 2.25, 0.2, 2.1, 1.1, 3.8).box(0xffe3b0, GLOW, 0, 2.6, -3.86, 0.3, 0.3, 0.06);
  for (const x of [-1.08, 1.08]) for (let i = 0; i < 9; i++) cc.box(0x8a6238, MATTE, x, 2.25, -3.7 + i * 0.925, 0.09, 1.6, 0.09); for (const x of [-0.8, 0.8]) for (const z of [-2.3, 2.3]) cc.cyl(0x2a2c2e, METAL, x, 0.3, z, 0.3, 0.3, 0.14, 12, 0, Math.PI / 2);
  P('cablecar', cc, [1.2, 1.65, 3.9], 1.65, 6800, 'wood', 0, 260, 1, { vehicle: true });
  t.pine = { geo: conifer(31, 14.6, 2.5, 0.13, 0x54453a, 13), far: conifer(31, 14.6, 2.5, 0.13, 0x54453a, 13, 0), half: [0.36, 4.6, 0.36], cy: 4.6, mass: 900, mat: 'wood', anchor: 14000, view: 210, hp: 1e9, round: true };
  P('hay', new B().cyl(0xc9a85a, MATTE, 0, 0.85, 0, 0.85, 0.85, 1.3, 14, 0, Math.PI / 2).cyl(0xa98a42, MATTE, 0, 0.85, 0, 0.5, 0.5, 1.33, 10, 0, Math.PI / 2), [0.65, 0.85, 0.85], 0.85, 320, 'wood', 0, 200, 12000, { breaks: true });
  const tb = new B().cyl(0xe8eaea, METAL, 0, 14, 0, 0.45, 0.9, 28, 10).box(0xd8dada, METAL, 0, 28.2, 0.4, 1.3, 1.3, 3.4); for (let i = 0; i < 3; i++) { const a = i * 2.094 + 0.4; tb.box(0xf0f2f2, METAL, -Math.sin(a) * 6, 28.2 + Math.cos(a) * 6, -1.5, 0.7, 12, 0.14, 0, 0, a); }
  P('turbine', tb, [0.8, 14, 0.8], 14, 12000, 'metal', 90000, 460);
  t.redwood = { geo: conifer(12, 36, 5.2, 0.3, 0x7a4129, 16), far: conifer(12, 36, 5.2, 0.3, 0x7a4129, 16, 0), half: [1.05, 17, 1.05], cy: 17, mass: 9500, mat: 'wood', anchor: 60000, view: 460, hp: 1e9, round: true };
  const fern = new B(), fr = new Rng(9); for (let i = 0; i < 13; i++) { const a = i * 2.4, l = fr.range(0.75, 1.25), dx = Math.cos(a), dz = Math.sin(a), h = fr.range(0.4, 0.75); frond(fern, [V(dx * 0.04, 0.02, dz * 0.04), V(dx * l * 0.4, h, dz * l * 0.4), V(dx * l * 0.8, h * 0.95, dz * l * 0.8), V(dx * l, h * 0.55, dz * l)], V(-dz, 0, dx), l * 0.2, V(dx * 0.3, 0.9, dz * 0.3), new Color([0x4c7a34, 0x3f6a2c, 0x5a8a3a][i % 3])); }
  P('fern', fern, [0.4, 0.4, 0.4], 0.4, 6, 'wood', 40, 90);
  const sage = new B(), sr = new Rng(41); for (let i = 0; i < 7; i++) { const a = i * 0.9; limb(sage, [V(0, -0.05, 0), V(Math.cos(a) * 0.2, 0.25, Math.sin(a) * 0.2), V(Math.cos(a) * 0.42, 0.5 + (i % 3) * 0.12, Math.sin(a) * 0.42)], [0.035, 0.022, 0.01], 4); } foliage(sage, [[V(0.3, 0.52, 0.1), 0.36], [V(-0.25, 0.5, 0.25), 0.34], [V(-0.1, 0.62, -0.28), 0.38]], sr, 1, 0.3, 0.32, [0x8a8a5c, 0x787a50, 0x9a9468, 0x6c7048], 0x4a4a30); P('shrub', sage, [0.35, 0.4, 0.35], 0.4, 8, 'wood', 60, 130);
  P('boulder', new B().add(stone(8, 1.75, 3), 0xffffff, [1, 0.95, 0, 0], 0, 1.05, 0).add(stone(5, 0.5, 1), 0xffffff, [1, 0.95, 0, 0], 1.5, 0.12, 1.1).add(stone(6, 0.36, 1), 0xffffff, [1, 0.95, 0, 0], -1.6, 0.06, -0.9), [1.55, 1.05, 1.4], 1.05, 5200, 'concrete', 0, 230); t.boulder.far = new B().add(stone(8, 1.75, 1), 0xffffff, [1, 0.95, 0, 0], 0, 1.05, 0).build();
  P('log', new B().cyl(0x6e3b26, MATTE, 0, 0.7, 0, 0.62, 0.74, 9, 10, 0, Math.PI / 2).cyl(0xb98a5a, MATTE, 4.52, 0.7, 0, 0.6, 0.6, 0.04, 10, 0, Math.PI / 2), [4.5, 0.65, 0.65], 0.7, 3600, 'wood', 0, 200);
  const cg = 0x5c7a48; P('cactus', new B().add(rib(0.29, 4.4, 10), cg, MATTE, 0, 1.95, 0).add(rib(0.17, 1.1, 7), cg, MATTE, 0.55, 1.72, 0, 0, 0, Math.PI / 2).add(rib(0.18, 1.7, 7), cg, MATTE, 0.98, 2.42, 0).add(rib(0.16, 1, 7), cg, MATTE, -0.5, 2.12, 0.04, 0, 0, Math.PI / 2).add(rib(0.165, 1.4, 7), cg, MATTE, -0.88, 2.7, 0.04), [0.3, 1.95, 0.3], 1.95, 480, 'wood', 5000, 200);
  const wt = new B().cyl(0x8c6a48, MATTE, 0, 9.4, 0, 2.1, 2.1, 3.6, 18).add(new ConeGeometry(2.4, 1.3, 18), 0x5a4433, MATTE, 0, 11.9, 0); for (const a of [0.8, 2.37, 3.94, 5.5]) wt.box(0x5a4433, MATTE, Math.cos(a) * 1.8, 3.8, Math.sin(a) * 1.8, 0.22, 7.8, 0.22); for (const y of [2.2, 5]) for (const k of [0, 1]) wt.box(0x5a4433, MATTE, 0, y, 0, k ? 0.1 : 3.6, 0.12, k ? 3.6 : 0.1);
  P('watertower', wt, [1.9, 6.2, 1.9], 6.2, 7000, 'wood', 40000, 260);
  P('twall', new B().box(0xb4a88f, MATTE, 0, 1.75, 0, 2.95, 3.5, 0.34).box(0xa5987f, MATTE, 0, 0.3, 0, 2.95, 0.6, 1.3).box(0x8f836c, MATTE, 0, 3.46, 0, 2.96, 0.08, 0.4), [1.47, 1.75, 0.45], 1.75, 3400, 'concrete', 0, 240);
  const OD = 0x5f6042; veh('jeep', { ...SEDAN, L: 4.8, W: 2.15, H: 1.95, belt: 1.25, hood: 1.18, ws: -0.8, rs: 2.2, deck: 1.24, clear: 0.45, r: 0.48, boxy: true }, 2700, (b) => b.box(0x2b2d26, MATTE, 0, 1.5, 2.5, 0.8, 0.8, 0.25));
  const fl = new B().cyl(0x55585a, METAL, 0, 5, 0, 0.12, 0.2, 10, 8); for (const x of [-0.8, 0, 0.8]) fl.box(0x2b2d30, METAL, x, 10, -0.1, 0.6, 0.5, 0.25).box(0xfff0cf, GLOW, x, 10, -0.24, 0.5, 0.4, 0.02); P('floodlight', fl, [0.18, 5, 0.18], 5, 600, 'metal', 9000, 260);
  P('radar', new B().cyl(0x8a8d86, METAL, 0, 3, 0, 0.9, 1.4, 6, 12).add(new SphereGeometry(4.4, 22, 8, 0, 6.3, 0, 0.75), 0xd6d8d2, METAL, 0, 9.6, 2.6, -1.9, 0, 0, 1, 1, 1).cyl(0x55585a, METAL, 0, 7.4, -0.6, 0.12, 0.12, 3, 6, 1.2).box(0x4a4d48, METAL, 0, 6.3, 0, 2, 1, 2), [1.5, 4.5, 1.5], 4.5, 9000, 'metal', 60000, 420);
  const jt = new B(), JG = 0x7f858b; jt.cyl(JG, METAL, 0, 1.9, 0, 0.85, 0.85, 9, 14, Math.PI / 2).add(new ConeGeometry(0.85, 4, 14), JG, METAL, 0, 1.9, -6.5, -Math.PI / 2).add(new SphereGeometry(0.65, 14, 8), 0x1c2429, GLASS, 0, 2.55, -3.3, 0, 0, 0, 0.8, 0.8, 2.3).cyl(0x1b1c1e, METAL, 0, 1.9, 4.8, 0.7, 0.8, 1, 14, Math.PI / 2);
  const wing = (a: number[][], th: number) => { const s = new Shape(); a.forEach(([x, z], i) => (i ? s.lineTo(x, z) : s.moveTo(x, z))); s.closePath(); const g = new ExtrudeGeometry(s, { depth: th, bevelEnabled: false }); g.rotateX(Math.PI / 2); return g; };
  jt.add(wing([[0, -3], [5.6, 2.2], [5.6, 3.4], [0, 3.6]], 0.14), JG, METAL, 0, 1.95, 0).add(wing([[0, 3.6], [-5.6, 3.4], [-5.6, 2.2], [0, -3]], 0.14), JG, METAL, 0, 1.95, 0).add(wing([[0, 3.4], [2.6, 4.9], [2.6, 5.6], [0, 5.4]], 0.1), JG, METAL, 0, 2, 0).add(wing([[0, 5.4], [-2.6, 5.6], [-2.6, 4.9], [0, 3.4]], 0.1), JG, METAL, 0, 2, 0); for (const k of [-1, 1]) jt.box(JG, METAL, k * 0.8, 3.2, 4.4, 0.1, 2.1, 1.7, 0.4, 0, -k * 0.3).box(0x1b1c1e, METAL, k * 1.0, 1.7, -0.8, 0.7, 0.8, 1.6).cyl(0xd8d8d4, METAL, k * 3.6, 1.7, 1.4, 0.13, 0.13, 3, 8, Math.PI / 2); for (const [x, z] of [[-1.3, 1.6], [1.3, 1.6], [0, -4]]) jt.cyl(0x17181a, RUBBER, x, 0.4, z, 0.4, 0.4, 0.25, 12, 0, Math.PI / 2).box(0x9a9da0, METAL, x, 1, z, 0.12, 1.2, 0.12);
  P('jet', jt, [2.2, 1.2, 6.4], 1.4, 9200, 'metal', 0, 380, 1, { vehicle: true });
  // War machines. Turrets and rotors are drawn separately so they can turn.
  const tk = new B(), TC = 0x8c7a55, TD = 0x6f6144; const hull = new Shape(); hull.moveTo(-3.7, 0.95); hull.lineTo(-3.2, 0.5); hull.lineTo(3.3, 0.5); hull.lineTo(3.75, 1.0); hull.lineTo(3.6, 1.55); hull.lineTo(-1.9, 1.62); hull.closePath(); const hg = new ExtrudeGeometry(hull, { depth: 2.1, bevelEnabled: false }); hg.translate(0, 0, -1.05); hg.rotateY(-Math.PI / 2); tk.add(hg, TC, MATTE);
  for (const k of [-1, 1]) { tk.box(0x2a2925, RUBBER, k * 1.45, 0.62, 0, 0.62, 0.95, 6.6).box(0x2a2925, RUBBER, k * 1.45, 0.62, 0, 0.6, 0.6, 7.3); for (let i = 0; i < 7; i++) tk.cyl(TD, MATTE, k * 1.74, 0.5, -2.7 + i * 0.9, 0.36, 0.36, 0.12, 12, 0, Math.PI / 2); tk.box(TC, MATTE, k * 1.45, 1.22, 0.1, 0.74, 0.1, 7.2); for (let i = 0; i < 5; i++) tk.box(TD, MATTE, k * 1.84, 1.0, -2.6 + i * 1.3, 0.06, 0.55, 1.2); for (let i = 0; i < 22; i++) tk.box(0x1d1c1a, RUBBER, k * 1.45, 1.1, -3.15 + i * 0.3, 0.64, 0.05, 0.12); }
  tk.box(0x33322c, METAL, 0, 1.4, 3.66, 1.5, 0.35, 0.08); P('battletank', tk, [1.8, 0.8, 3.7], 0.85, 21000, 'metal', 0, 420, 1, { vehicle: true });
  const tt = new B(), th = new Shape(); th.moveTo(-1.9, 0); th.lineTo(-1.5, 0.72); th.lineTo(1.7, 0.78); th.lineTo(2.1, 0.15); th.lineTo(1.9, 0); th.closePath(); const tg2 = new ExtrudeGeometry(th, { depth: 2.4, bevelEnabled: false }); tg2.translate(0, 0, -1.2); tg2.rotateY(-Math.PI / 2); tt.add(tg2, TC, MATTE).cyl(TD, MATTE, 0, 0.42, -3.9, 0.1, 0.13, 4.6, 12, Math.PI / 2).cyl(TD, MATTE, 0, 0.42, -4.3, 0.17, 0.17, 0.6, 12, Math.PI / 2).box(TD, MATTE, 0, 0.42, -1.9, 0.9, 0.6, 0.5).cyl(TD, MATTE, 0.5, 0.86, 0.3, 0.42, 0.42, 0.2, 12).cyl(0x2a2c2e, METAL, 0.5, 1.12, -0.3, 0.03, 0.03, 1.3, 6, Math.PI / 2).cyl(0x2a2c2e, METAL, -0.9, 1.7, 1.4, 0.015, 0.025, 1.9, 5); for (const k of [-1, 1]) tt.box(TD, MATTE, k * 1.35, 0.4, 0.8, 0.35, 0.5, 1.5); P('turret', tt, [1.3, 0.42, 2], 0.42, 5200, 'metal', 0, 420, 1);
  const hc = new B(), HC = 0x3f4638; hc.add(new SphereGeometry(1, 18, 12), HC, METAL, 0, 1.75, -0.6, 0, 0, 0, 1.05, 1.1, 2.7).add(new SphereGeometry(0.86, 16, 10), 0x1c2429, GLASS, 0, 2.05, -2.1, -0.15, 0, 0, 0.92, 0.92, 1.5).cyl(HC, METAL, 0, 2.1, 4.2, 0.2, 0.62, 6.4, 10, Math.PI / 2).box(HC, METAL, 0, 3.0, 7.1, 0.12, 1.9, 0.9, -0.4).box(HC, METAL, 0, 2.2, 6.6, 2.2, 0.08, 0.6).cyl(0x2b2e28, METAL, 0, 3.05, -0.3, 0.35, 0.6, 0.6, 10).cyl(0x1b1c1e, METAL, 0, 3.4, -0.3, 0.1, 0.1, 0.5, 6).cyl(0x1b1c1e, METAL, 0, 0.75, -2.7, 0.07, 0.07, 1.3, 8, Math.PI / 2);
  for (const k of [-1, 1]) hc.box(HC, METAL, k * 1.45, 1.75, -0.2, 1.4, 0.1, 0.8).cyl(0x2b2e28, METAL, k * 2.0, 1.5, -0.3, 0.27, 0.27, 1.6, 10, Math.PI / 2).cyl(0x1b1c1e, METAL, k * 1.0, 0.12, -0.4, 0.05, 0.05, 4.2, 6, Math.PI / 2).box(0x1b1c1e, METAL, k * 0.92, 0.5, -1.4, 0.06, 0.8, 0.06, 0, 0, k * 0.25).box(0x1b1c1e, METAL, k * 0.92, 0.5, 0.7, 0.06, 0.8, 0.06, 0, 0, k * 0.25).box(k > 0 ? 0x20ff50 : 0xff2018, GLOW, k * 2.17, 1.78, -0.2, 0.06, 0.08, 0.1);
  P('helicopter', hc, [1.2, 1.4, 3.6], 1.6, 5600, 'metal', 0, 460, 1, { vehicle: true });
  const ro = new B(); for (let i = 0; i < 4; i++) ro.box(0x17181a, MATTE, Math.cos(i * 1.571) * 2.7, 0, Math.sin(i * 1.571) * 2.7, 5.2, 0.05, 0.3, 0.06, -i * 1.571, 0); P('rotor', ro, [2.5, 0.05, 2.5], 0, 300, 'metal', 0, 460, 1); void OD;
  // The walking machine: every limb hangs down its own -Y from the joint, so it can be aimed like a bone
  { const M = 0x5a5f58, D = 0x2a2d2b, Y = 0xc98a1e, RED = 0xff2a12, STEEL: Fin = [0, 0.5, 0.55, 0], mech = (n: string, b: B, half: [number, number, number], cy: number, mass: number) => P(n, b, half, cy, mass, 'metal', 0, 420, 1, { limb: true });
    const h = new B().box(D, STEEL, 0, 0, 0, 1.9, 0.6, 1.2).cyl(0x8f9498, CHROME, 0, 0.45, 0, 0.55, 0.65, 0.5, 14).box(M, STEEL, 0, 1.35, 0.1, 2.5, 1.5, 1.9).box(M, STEEL, 0, 1.25, -1.0, 1.9, 1.05, 0.7, 0.22).box(M, STEEL, 0, 2.15, -0.15, 1.7, 0.35, 1.7, -0.1).box(D, STEEL, 0, 1.75, -1.18, 1.5, 0.42, 0.5, -0.18).box(RED, SIGNAL, 0, 1.78, -1.44, 1.1, 0.13, 0.06, -0.18).box(D, STEEL, 0, 1.4, 1.2, 1.7, 1.3, 0.5);
    for (const k of [-1, 1]) { h.box(Y, STEEL, k * 1.45, 1.9, 0, 0.7, 0.85, 1.25, 0, 0, -k * 0.12).box(D, STEEL, k * 1.45, 1.35, 0, 0.55, 0.4, 0.9).box(M, STEEL, k * 1.05, 2.85, 0.2, 0.85, 0.75, 1.3, 0.12).cyl(0x3a3d3a, METAL, k * 0.55, 1.9, 1.5, 0.16, 0.2, 1.4, 10, 0.25).box(0xfff0cf, GLOW, k * 0.98, 1.25, -1.36, 0.28, 0.16, 0.06); for (let i = 0; i < 6; i++) h.cyl(0x0c0d0c, MATTE, k * 1.05 + ((i % 3) - 1) * 0.25, 2.72 + Math.floor(i / 3) * 0.3, -0.47, 0.095, 0.095, 0.06, 10, Math.PI / 2); for (let i = 0; i < 3; i++) h.box(D, STEEL, k * 0.95, 0.95 + i * 0.22, -1.25, 0.45, 0.07, 0.16, 0.22); }
    mech('mechhull', h, [1.6, 1.5, 1.25], 1.4, 26000);
    mech('mechthigh', new B().cyl(0x8f9498, CHROME, 0, 0, 0, 0.42, 0.42, 0.95, 16, 0, Math.PI / 2).box(M, STEEL, 0, -1.05, 0, 0.7, 1.7, 0.85).box(Y, STEEL, 0, -0.95, -0.46, 0.5, 1.1, 0.12).cyl(0xa4a9ad, CHROME, 0.27, -1.1, 0.5, 0.09, 0.09, 1.6, 8).cyl(D, STEEL, 0, -2.2, 0, 0.36, 0.36, 0.85, 14, 0, Math.PI / 2), [0.42, 1.1, 0.5], -1.1, 1900);
    mech('mechshin', new B().box(M, STEEL, 0, -1.0, 0, 0.6, 1.7, 0.7).box(M, STEEL, 0, -0.75, -0.38, 0.75, 1.2, 0.2, -0.06).cyl(0xa4a9ad, CHROME, 0, -0.9, 0.45, 0.1, 0.1, 1.5, 8).cyl(D, STEEL, 0, -1.95, 0, 0.3, 0.3, 0.8, 12, 0, Math.PI / 2).cyl(D, STEEL, 0, -2.22, 0, 0.62, 0.82, 0.32, 14).box(Y, STEEL, 0, -2.2, -0.75, 0.5, 0.25, 0.5).box(D, STEEL, 0.3, -2.22, 0.65, 0.3, 0.22, 0.5, 0, 0.3).box(D, STEEL, -0.3, -2.22, 0.65, 0.3, 0.22, 0.5, 0, -0.3), [0.5, 1.15, 0.55], -1.15, 2200);
    const gn = new B().cyl(0x8f9498, CHROME, 0, 0, 0, 0.42, 0.42, 0.8, 14, 0, Math.PI / 2).box(M, STEEL, 0, -0.8, 0, 0.7, 1.3, 0.75).box(Y, STEEL, 0, -0.75, 0.42, 0.45, 0.9, 0.1).cyl(D, STEEL, 0, -1.55, 0, 0.42, 0.42, 0.4, 14).cyl(D, STEEL, 0, -2.65, 0, 0.36, 0.36, 0.14, 14); for (let i = 0; i < 6; i++) gn.cyl(0x3a3e42, METAL, Math.cos(i * 1.047) * 0.24, -2.25, Math.sin(i * 1.047) * 0.24, 0.07, 0.07, 1.4, 8); mech('mechgun', gn, [0.42, 1.4, 0.45], -1.35, 2000);
    mech('mechfist', new B().cyl(0x8f9498, CHROME, 0, 0, 0, 0.42, 0.42, 0.8, 14, 0, Math.PI / 2).box(M, STEEL, 0, -0.95, 0, 0.6, 1.6, 0.65).cyl(0xa4a9ad, CHROME, 0, -2.0, 0, 0.2, 0.2, 1.0, 10).box(D, STEEL, 0, -2.75, 0, 1.15, 0.95, 1.15).box(Y, STEEL, 0, -2.5, 0, 1.22, 0.16, 1.22).box(0x8f9498, CHROME, 0, -3.25, 0, 0.95, 0.12, 0.95), [0.55, 1.6, 0.55], -1.6, 2400);
    const dr = new B().add(new SphereGeometry(0.24, 12, 8), 0x2b2e33, STEEL, 0, 0, 0, 0, 0, 0, 1, 0.6, 1.35).box(RED, SIGNAL, 0, 0, -0.32, 0.2, 0.05, 0.03).cyl(0x15161a, METAL, 0, -0.14, -0.2, 0.03, 0.03, 0.4, 6, Math.PI / 2); for (let i = 0; i < 4; i++) { const a = i * 1.5708 + 0.785, x = Math.cos(a) * 0.46, z = Math.sin(a) * 0.46; dr.box(0x3a3e44, STEEL, x * 0.5, 0.02, z * 0.5, 0.5, 0.045, 0.07, 0, -a, 0).add(new TorusGeometry(0.21, 0.02, 5, 16), 0xc98a1e, STEEL, x, 0.05, z, Math.PI / 2).cyl(0x9aa0a8, METAL, x, 0.06, z, 0.185, 0.185, 0.012, 14); }
    P('drone', dr, [0.55, 0.16, 0.55], 0, 34, 'metal', 0, 260, 700); }
  giantParts(() => new B(), (n, b, half, cy, mass) => P(n, b, half, cy, mass, 'concrete', 0, 520, 1, { limb: true }));
  // Fragments shaken loose from facades
  P('acunit', new B().box(0xb9bcbc, METAL, 0, 0.3, 0, 0.9, 0.6, 0.55).box(0x3a3d3f, MATTE, 0, 0.3, -0.28, 0.7, 0.45, 0.02), [0.45, 0.3, 0.27], 0.3, 45, 'metal', 0, 60);
  return t;
}

/** One blow to a hull, in the prop's own space. */
export interface Dent { p: Vector3; dir: Vector3; r: number; depth: number }
let bent = new Uint8Array(0);
/**
 * Pushes vertices inwards around each impact, giving every wreck its own dents. Only the triangles that moved get new normals
 * and only that stretch of the buffers goes back to the graphics chip: the rest of the car has not changed.
 */
export function dent(g: BufferGeometry, blows: readonly Dent[]) {
  const pos = g.attributes.position as BufferAttribute, nor = g.attributes.normal as BufferAttribute, P = pos.array as Float32Array, N = nor.array as Float32Array, tris = P.length / 9;
  if (bent.length < tris) bent = new Uint8Array(tris); else bent.fill(0, 0, tris);
  let lo = tris, hi = -1;
  for (const { p, dir, r, depth } of blows) for (let i = 0; i < P.length; i += 3) {
    const x = P[i], y = P[i + 1], z = P[i + 2], dx = x - p.x, dy = y - p.y, dz = z - p.z, d2 = dx * dx + dy * dy + dz * dz; if (d2 > r * r) continue;
    const k = (1 - Math.sqrt(d2) / r) ** 1.4 * depth * (0.7 + 0.6 * Math.abs(Math.sin(x * 17 + y * 23 + z * 13)));
    P[i] = x + dir.x * k; P[i + 1] = Math.max(0.05, y + dir.y * k); P[i + 2] = z + dir.z * k;
    const t = (i / 9) | 0; bent[t] = 1; if (t < lo) lo = t; if (t > hi) hi = t;
  }
  if (hi < 0) return;
  for (let t = lo; t <= hi; t++) {
    if (!bent[t]) continue; const i = t * 9, ax = P[i + 6] - P[i + 3], ay = P[i + 7] - P[i + 4], az = P[i + 8] - P[i + 5], bx = P[i] - P[i + 3], by = P[i + 1] - P[i + 4], bz = P[i + 2] - P[i + 5];
    let x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx; const l = Math.hypot(x, y, z) || 1; x /= l; y /= l; z /= l;
    for (let k = i; k < i + 9; k += 3) { N[k] = x; N[k + 1] = y; N[k + 2] = z; }
  }
  for (const a of [pos, nor]) { a.addUpdateRange(lo * 9, (hi - lo + 1) * 9); a.needsUpdate = true; }
}
