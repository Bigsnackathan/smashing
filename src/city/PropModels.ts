import { BoxGeometry, BufferGeometry, Color, ConeGeometry, CylinderGeometry, ExtrudeGeometry, Float32BufferAttribute, IcosahedronGeometry, Matrix4, MeshStandardMaterial, Euler, Quaternion, Shape, SphereGeometry, TorusGeometry, Vector3 } from 'three';
import { Rng, V, type Mat } from '../core/util';

export interface PropType {
  geo: BufferGeometry; /** Cheap stand-in for distance. */ far?: BufferGeometry; half: [number, number, number]; cy: number; mass: number; mat: Mat;
  /** Energy that tears it off its footing. 0 means it was never fixed. */
  anchor: number; view: number; vehicle?: boolean; hp: number; round?: boolean; breaks?: boolean; colR?: number;
}
type Fin = [paint: number, rough: number, metal: number, glow: number];
const MATTE: Fin = [0, 0.85, 0, 0], METAL: Fin = [0, 0.4, 0.8, 0], PAINT: Fin = [1, 0.28, 0.35, 0], GLASS: Fin = [0, 0.06, 0.7, 0], RUBBER: Fin = [0, 0.95, 0, 0], GLOW: Fin = [0, 0.4, 0, 1];

class B {
  p: number[] = []; n: number[] = []; c: number[] = []; m: number[] = [];
  add(g: BufferGeometry, col: number, f: Fin, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, vary = 0) {
    const q = (g.index ? g.toNonIndexed() : g).applyMatrix4(new Matrix4().compose(V(x, y, z), new Quaternion().setFromEuler(new Euler(rx, ry, rz)), V(sx, sy, sz)));
    const P = q.attributes.position, N = q.attributes.normal, k = new Color(col);
    for (let i = 0; i < P.count; i++) {
      this.p.push(P.getX(i), P.getY(i), P.getZ(i)); this.n.push(N.getX(i), N.getY(i), N.getZ(i));
      const v = vary ? 1 + vary * (Math.sin(P.getX(i) * 9 + P.getZ(i) * 7) * 0.5 + (P.getY(i) - y) * 0.5) : 1;
      this.c.push(k.r * v, k.g * v, k.b * v); this.m.push(...f);
    }
    return this;
  }
  box(col: number, f: Fin, x: number, y: number, z: number, sx: number, sy: number, sz: number, rx = 0, ry = 0, rz = 0) { return this.add(new BoxGeometry(sx, sy, sz), col, f, x, y, z, rx, ry, rz); }
  cyl(col: number, f: Fin, x: number, y: number, z: number, r1: number, r2: number, h: number, seg = 10, rx = 0, rz = 0) { return this.add(new CylinderGeometry(r1, r2, h, seg), col, f, x, y, z, rx, 0, rz); }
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
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aMat; varying vec4 vMat; varying vec3 vTintI;')
      .replace('#include <color_vertex>', 'vColor.rgb = color; vMat = aMat; vTintI = vec3(1.0);\n#ifdef USE_INSTANCING_COLOR\n vTintI = instanceColor.rgb;\n#endif');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vMat; varying vec3 vTintI;')
      .replace('#include <color_fragment>', 'diffuseColor.rgb = vColor.rgb * mix(vec3(1.0), vTintI, vMat.x);')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vMat.y;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vMat.z;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vColor.rgb * vMat.w * 1.6;');
  };
  m.customProgramCacheKey = () => 'prop';
  return m;
}
export const PAINTS = [0xb3201c, 0x1d3f73, 0xd8d8d4, 0x24272b, 0x6d747a, 0x8a8f3c, 0xc66a1c, 0x1f5b46, 0x7b1f3a, 0xe3b63a, 0x4b86a8, 0x3c3a37].map((c) => new Color(c));

interface CarSpec { L: number; W: number; H: number; belt: number; hood: number; ws: number; rs: number; deck: number; clear: number; r: number; boxy?: boolean }
function car(s: CarSpec, extra?: (b: B) => void): BufferGeometry {
  const b = new B(), h = s.L / 2, r = s.r, ax = h - r * 2.15, a = r * 1.14, y0 = s.clear;
  const sh = new Shape(); // side view, front at -x
  sh.moveTo(-h + 0.06, y0 + 0.05);
  for (const cx of [-ax, ax]) { sh.lineTo(cx - a, y0); for (let i = 0; i <= 7; i++) { const t = Math.PI - (i / 7) * Math.PI; sh.lineTo(cx + Math.cos(t) * a, r + Math.sin(t) * a - 0.02); } sh.lineTo(cx + a, y0); }
  sh.lineTo(h - 0.05, y0 + 0.07); sh.lineTo(h, s.belt * 0.72); sh.lineTo(h - 0.04, s.deck);
  sh.lineTo(s.rs + 0.1, s.belt); sh.lineTo(s.ws, s.belt); sh.lineTo(-h + 0.22, s.hood); sh.lineTo(-h, s.hood * 0.78); sh.closePath();
  const bev = 0.07, ex = (q: Shape, w: number, bv = bev) => { const g = new ExtrudeGeometry(q, { depth: w - bv * 2, bevelEnabled: true, bevelSize: bv * 0.8, bevelThickness: bv, bevelSegments: 2, steps: 1, bevelOffset: -bv * 0.8 }); g.translate(0, 0, -(w - bv * 2) / 2); g.rotateY(-Math.PI / 2); return g; };
  b.add(ex(sh, s.W), 0xffffff, PAINT);
  const run = s.boxy ? 0.12 : 0.62, back = s.boxy ? 0.06 : 0.5;
  const top = (o: number) => { const q = new Shape(); q.moveTo(s.ws + o, s.belt - 0.03); q.lineTo(s.rs + 0.08 - o, s.belt - 0.03); q.lineTo(s.rs - back - o * 0.4, s.H - o); q.lineTo(s.ws + run + o * 0.4, s.H - o); q.closePath(); return q; };
  const taper = (g: BufferGeometry) => { const p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) * (1 - Math.max(0, (p.getY(i) - s.belt) / (s.H - s.belt)) * (s.boxy ? 0.05 : 0.17))); g.computeVertexNormals(); return g; };
  b.add(taper(ex(top(0.035), s.W * 0.93, 0.03)), 0x1c2429, GLASS);
  // Roof and pillars over the glass
  const tw = s.W * 0.93 * (s.boxy ? 0.95 : 0.83), x0 = s.ws + run, x1 = s.rs - back;
  b.box(0xffffff, PAINT, 0, s.H - 0.015, (x0 + x1) / 2, tw, 0.07, x1 - x0 + 0.1);
  for (const k of [-1, 1]) {
    for (const [zb, zt] of [[s.ws + 0.03, x0], [(s.ws + s.rs) / 2 + 0.05, (x0 + x1) / 2 + 0.05], [s.rs + 0.04, x1]]) {
      const A = V(k * s.W * 0.462, s.belt - 0.02, zb), T = V(k * tw * 0.5, s.H - 0.02, zt), d = T.clone().sub(A), q = new Quaternion().setFromUnitVectors(V(0, 1, 0), d.clone().normalize()), e = new Euler().setFromQuaternion(q), m = A.add(T).multiplyScalar(0.5);
      b.box(0xffffff, PAINT, m.x, m.y, m.z, 0.05, d.length(), 0.09, e.x, e.y, e.z);
    }
    for (const z of [-ax, ax]) { b.cyl(0x17181a, RUBBER, k * (s.W / 2 - 0.12), r, z, r, r, 0.23, 14, 0, Math.PI / 2); b.cyl(0xa9adb0, METAL, k * (s.W / 2 - 0.02), r, z, r * 0.6, r * 0.6, 0.05, 8, 0, Math.PI / 2); }
    b.box(0xfff2d8, GLOW, k * s.W * 0.36, s.hood * 0.83, -h - 0.005, s.W * 0.2, 0.13, 0.05); b.box(0x9c0f0c, GLOW, k * s.W * 0.38, s.deck * 0.84, h - 0.015, s.W * 0.16, 0.14, 0.05);
    b.box(0xffffff, PAINT, k * (s.W / 2 + 0.08), s.belt + 0.06, s.ws + 0.28, 0.16, 0.12, 0.09); b.box(0x0c0c0c, MATTE, k * (s.W / 2 + 0.003), s.belt - 0.16, (s.ws + s.rs) / 2 + 0.24, 0.012, 0.03, 0.16);
    b.box(0x101112, MATTE, k * (s.W / 2 + 0.001), (s.belt + y0) / 2 + 0.06, (s.ws + s.rs) / 2, 0.006, s.belt - y0 - 0.2, 0.014);
  }
  b.box(0x0e0f10, MATTE, 0, s.hood * 0.6, -h - 0.01, s.W * 0.62, s.hood * 0.2, 0.05); b.box(0x1a1b1d, MATTE, 0, y0 + 0.12, -h + 0.01, s.W * 0.94, 0.18, 0.1); b.box(0x1a1b1d, MATTE, 0, y0 + 0.14, h - 0.01, s.W * 0.94, 0.18, 0.1);
  b.box(0xe8e8e2, MATTE, 0, y0 + 0.32, h + 0.01, 0.46, 0.13, 0.02); b.box(0x0a0b0c, MATTE, 0, y0 + 0.05, 0, s.W * 0.9, 0.06, s.L * 0.9);
  extra?.(b);
  return b.build();
}
const SEDAN: CarSpec = { L: 4.5, W: 1.82, H: 1.44, belt: 0.95, hood: 0.86, ws: -0.95, rs: 1.5, deck: 0.94, clear: 0.24, r: 0.33 };
const beacons = (b: B, y: number, z: number, w: number) => { b.box(0x15161a, MATTE, 0, y, z, w, 0.06, 0.3); b.box(0xff2018, GLOW, -w * 0.28, y + 0.09, z, w * 0.4, 0.13, 0.24); b.box(0x2a56ff, GLOW, w * 0.28, y + 0.09, z, w * 0.4, 0.13, 0.24); };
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
const LEAF = [0x4b6b2a, 0x587a31, 0x3f5f2b];
function tree(seed: number, detail = 1) {
  const b = new B(), r = new Rng(seed);
  b.cyl(0x5a4433, MATTE, 0, 1.5, 0, 0.1, 0.19, 3.2, detail ? 7 : 4);
  if (detail) for (const [a, l] of [[0.5, 1.4], [2.6, 1.2], [4.4, 1.3]]) b.cyl(0x5a4433, MATTE, Math.cos(a) * 0.4, 3.2, Math.sin(a) * 0.4, 0.04, 0.08, l, 5, Math.sin(a) * 0.6, -Math.cos(a) * 0.6);
  for (let i = 0; i < 6; i++) {
    const g = new IcosahedronGeometry(detail ? 1 : 1.15, detail), p = g.attributes.position;
    for (let k = 0; k < p.count; k++) { const h = 0.8 + 0.32 * Math.abs(Math.sin(p.getX(k) * 7 + p.getY(k) * 11 + p.getZ(k) * 5 + i)); p.setXYZ(k, p.getX(k) * h, p.getY(k) * h, p.getZ(k) * h); }
    g.computeVertexNormals();
    const a = i * 1.26, d = i === 5 ? 0 : 0.95; b.add(g, LEAF[i % 3], [0, 0.95, 0, 0], Math.cos(a) * d, i === 5 ? 5 : 3.7 + r.next() * 0.8, Math.sin(a) * d, 0, r.next() * 6, 0, 1.15, 0.85, 1.15, 0.22);
  }
  return b.build();
}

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
  veh('police', SEDAN, 1500, (b) => { beacons(b, 1.5, 0.35, 1.2); stripe(b, 0x1c3f94, SEDAN); });
  veh('ambulance', van, 2800, (b) => { beacons(b, 2.36, -1.2, 1.6); stripe(b, 0xc2261c, van); for (const k of [-1, 1]) { b.box(0xffffff, PAINT, k * 0.95, 1.72, 1.1, 0.1, 1.05, 2.9); b.box(0xc2261c, MATTE, k * 1.006, 1.75, 1.1, 0.01, 0.6, 0.2); b.box(0xc2261c, MATTE, k * 1.006, 1.75, 1.1, 0.01, 0.2, 0.6); } });
  veh('firetruck', { ...tr, L: 8.4 }, 12500, (b) => { beacons(b, 2.8, -2.9, 1.9); b.box(0xffffff, PAINT, 0, 1.95, 1.1, 2.4, 1.9, 6); b.box(0xc9ccd0, METAL, 0, 3.05, 0.9, 0.7, 0.12, 6.6); for (let i = 0; i < 12; i++) b.box(0xc9ccd0, METAL, 0, 3.14, -2.1 + i * 0.55, 0.6, 0.05, 0.06); for (const k of [-1, 1]) for (let i = 0; i < 3; i++) b.box(0xb9bdc1, METAL, k * 1.21, 1.6, -0.7 + i * 1.7, 0.02, 0.9, 1.4); }); t.firetruck.half = [1.2, 1.35, 4.2]; t.firetruck.cy = 1.85;

  const P = (n: string, geo: B, half: [number, number, number], cy: number, mass: number, mat: Mat, anchor: number, view: number, hp = 1e9, o: Partial<PropType> = {}) => (t[n] = { geo: geo.build(), half, cy, mass, mat, anchor, view, hp, ...o });
  P('lamp', new B().cyl(0x3d4246, METAL, 0, 3, 0, 0.06, 0.1, 6, 8).cyl(0x33373a, METAL, 0, 0.25, 0, 0.16, 0.2, 0.5, 8).box(0x3d4246, METAL, 0, 5.95, -0.75, 0.08, 0.08, 1.6).box(0x2c3033, METAL, 0, 5.92, -1.6, 0.26, 0.1, 0.6).box(0xffe3b0, GLOW, 0, 5.86, -1.6, 0.2, 0.03, 0.5), [0.1, 3, 0.1], 3, 160, 'metal', 5000, 130);
  P('trafficlight', new B().cyl(0x2c3033, METAL, 0, 2.6, 0, 0.08, 0.11, 5.2, 8).box(0x2c3033, METAL, 0, 5.1, -2.2, 0.1, 0.1, 4.4).box(0x16181a, MATTE, 0, 4.7, -4.1, 0.34, 0.95, 0.3).box(0xff3a20, GLOW, 0, 5.0, -4.26, 0.2, 0.2, 0.04).box(0x6b5510, MATTE, 0, 4.7, -4.26, 0.2, 0.2, 0.04).box(0x1ba04c, GLOW, 0, 4.4, -4.26, 0.2, 0.2, 0.04), [0.12, 2.6, 0.12], 2.6, 260, 'metal', 7000, 150);
  t.tree = { geo: tree(4), far: tree(4, 0), half: [0.24, 2.6, 0.24], cy: 2.6, mass: 420, mat: 'wood', anchor: 9000, view: 210, hp: 1e9 };
  P('hydrant', new B().cyl(0xc22a1d, MATTE, 0, 0.35, 0, 0.13, 0.16, 0.7, 10).add(new SphereGeometry(0.14, 10, 6), 0xc22a1d, MATTE, 0, 0.72, 0).cyl(0xd8d3c0, METAL, 0, 0.48, 0, 0.06, 0.06, 0.44, 8, 0, Math.PI / 2), [0.17, 0.42, 0.17], 0.42, 130, 'metal', 2500, 70);
  P('bin', new B().cyl(0x2f4a3a, MATTE, 0, 0.5, 0, 0.32, 0.27, 1, 12).cyl(0x1b1c1d, MATTE, 0, 1.02, 0, 0.34, 0.34, 0.07, 12), [0.3, 0.52, 0.3], 0.52, 24, 'metal', 0, 70);
  P('bench', new B().box(0x7b5432, MATTE, 0, 0.46, 0, 1.8, 0.06, 0.46).box(0x7b5432, MATTE, 0, 0.8, 0.24, 1.8, 0.36, 0.05, -0.15).box(0x2a2c2e, METAL, -0.7, 0.23, 0, 0.06, 0.46, 0.44).box(0x2a2c2e, METAL, 0.7, 0.23, 0, 0.06, 0.46, 0.44), [0.9, 0.48, 0.28], 0.48, 60, 'wood', 0, 80, 30000, { breaks: true });
  P('mailbox', new B().box(0x274b86, MATTE, 0, 0.72, 0, 0.5, 0.95, 0.46).cyl(0x274b86, MATTE, 0, 1.18, 0, 0.23, 0.23, 0.5, 12, 0, Math.PI / 2).box(0x1a1a1a, MATTE, 0, 0.12, 0, 0.4, 0.24, 0.36), [0.26, 0.7, 0.24], 0.7, 70, 'metal', 900, 80);
  P('sign', new B().cyl(0x8a8d90, METAL, 0, 1.3, 0, 0.035, 0.035, 2.6, 6).add(new CylinderGeometry(0.4, 0.4, 0.03, 8), 0xb3201c, MATTE, 0, 2.4, 0.05, Math.PI / 2, 0, Math.PI / 8), [0.08, 1.35, 0.08], 1.35, 28, 'metal', 700, 80);
  P('planter', new B().box(0x8f887c, MATTE, 0, 0.35, 0, 0.9, 0.7, 2.4).add(new IcosahedronGeometry(0.6, 1), 0x4b6b2a, MATTE, 0, 0.95, -0.6).add(new IcosahedronGeometry(0.65, 1), 0x587a31, MATTE, 0, 0.95, 0.5), [0.45, 0.5, 1.2], 0.5, 900, 'concrete', 0, 110);
  P('dumpster', new B().box(0x2d5a3f, MATTE, 0, 0.7, 0, 1.9, 1.15, 1.2).box(0x1b1d1e, MATTE, 0, 1.33, 0.06, 1.95, 0.08, 1.24, 0.08).box(0x23462f, MATTE, 0, 0.7, 0.62, 1.7, 0.1, 0.06), [0.97, 0.68, 0.62], 0.68, 480, 'metal', 0, 90);
  P('crate', new B().box(0xa67c4a, MATTE, 0, 0.5, 0, 0.94, 0.94, 0.94).box(0x7f5b33, MATTE, 0, 0.06, 0, 1, 0.12, 1).box(0x7f5b33, MATTE, 0, 0.94, 0, 1, 0.12, 1).box(0x7f5b33, MATTE, 0, 0.5, 0, 1.0, 0.1, 1.0), [0.5, 0.5, 0.5], 0.5, 70, 'wood', 0, 90, 2500, { breaks: true });
  P('barrel', new B().cyl(0xffffff, [1, 0.45, 0.4, 0], 0, 0.45, 0, 0.3, 0.3, 0.9, 14).cyl(0xffffff, [1, 0.45, 0.4, 0], 0, 0.3, 0, 0.315, 0.315, 0.04, 14).cyl(0xffffff, [1, 0.45, 0.4, 0], 0, 0.6, 0, 0.315, 0.315, 0.04, 14), [0.31, 0.45, 0.31], 0.45, 60, 'metal', 0, 90, 9000, { round: true });
  P('container', new B().box(0xffffff, [1, 0.6, 0.3, 0], 0, 1.3, 0, 2.4, 2.55, 6).box(0x2a2b2c, MATTE, 0, 1.3, 3.01, 2.2, 2.35, 0.05).box(0x9c9fa1, METAL, 0.4, 1.3, 3.05, 0.05, 2.3, 0.05).box(0x9c9fa1, METAL, -0.4, 1.3, 3.05, 0.05, 2.3, 0.05), [1.2, 1.28, 3], 1.28, 3600, 'metal', 0, 200, 1);
  P('tank', new B().cyl(0xd4d6d4, [0, 0.4, 0.5, 0], 0, 2.4, 0, 1.6, 1.6, 4.2, 20).add(new SphereGeometry(1.6, 20, 8, 0, 6.3, 0, 1.57), 0xd4d6d4, [0, 0.4, 0.5, 0], 0, 4.5, 0, 0, 0, 0, 1, 0.35, 1).cyl(0xb3201c, MATTE, 0, 3.2, 0, 1.615, 1.615, 0.4, 20).cyl(0x55585a, METAL, 0, 0.15, 0, 1.7, 1.7, 0.3, 20), [1.5, 2.5, 1.5], 2.5, 5200, 'metal', 60000, 190, 260000, { round: true });
  P('fence', new B().box(0xe9e6de, MATTE, 0, 0.75, 0, 2.5, 0.08, 0.05).box(0xe9e6de, MATTE, 0, 0.35, 0, 2.5, 0.08, 0.05).add((() => { const b = new B(); for (let i = 0; i < 9; i++) b.box(0xe9e6de, MATTE, -1.15 + i * 0.29, 0.5, 0.04, 0.12, 1, 0.03); return b.build(); })(), 0xe9e6de, MATTE), [1.25, 0.5, 0.05], 0.5, 22, 'wood', 260, 75, 800, { breaks: true });
  P('bbq', new B().add(new SphereGeometry(0.32, 12, 8), 0x1c1d1f, METAL, 0, 0.85, 0, 0, 0, 0, 1, 0.8, 1).cyl(0x777a7c, METAL, 0.15, 0.35, 0.1, 0.02, 0.02, 0.75, 5).cyl(0x777a7c, METAL, -0.15, 0.35, 0.1, 0.02, 0.02, 0.75, 5).cyl(0x777a7c, METAL, 0, 0.35, -0.15, 0.02, 0.02, 0.75, 5), [0.32, 0.55, 0.32], 0.55, 18, 'metal', 0, 50);
  const rock = new IcosahedronGeometry(0.7, 1); { const p = rock.attributes.position; for (let i = 0; i < p.count; i++) { const h = 0.75 + 0.35 * Math.abs(Math.sin(p.getX(i) * 5 + p.getY(i) * 9 + p.getZ(i) * 4)); p.setXYZ(i, p.getX(i) * h * 1.2, p.getY(i) * h * 0.8, p.getZ(i) * h); } rock.computeVertexNormals(); }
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
  P('desk', new B().box(0xb08a5c, MATTE, 0, 0.74, 0, 1.5, 0.05, 0.75).box(0x55585a, METAL, -0.68, 0.36, 0, 0.05, 0.72, 0.65).box(0x55585a, METAL, 0.68, 0.36, 0, 0.05, 0.72, 0.65).box(0x16181a, MATTE, 0, 1.05, -0.1, 0.6, 0.36, 0.04).box(0x3f7fa8, GLOW, 0, 1.05, -0.077, 0.55, 0.31, 0.01), [0.75, 0.6, 0.38], 0.6, 45, 'wood', 0, 60, 4000, { breaks: true });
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
  const rw = (d: number) => { const b = new B(), q = new Rng(12), s = d ? 9 : 5; b.cyl(0x7a4129, MATTE, 0, 9, 0, 0.72, 1.25, 18, s).cyl(0x6e3b26, MATTE, 0, 27, 0, 0.16, 0.72, 18, s).cyl(0x6a3823, MATTE, 0, 0.7, 0, 1.2, 1.9, 1.5, s);
    if (d) for (let i = 0; i < 7; i++) { const a = i * 0.9; b.box(0x5d3120, MATTE, Math.cos(a) * 1.05, 5, Math.sin(a) * 1.05, 0.22, 10, 0.3, 0, -a, 0.03); }
    for (let i = 0; i < (d ? 20 : 8); i++) { const f = i / (d ? 20 : 8), y = 12 + f * 23.5, R = (1 - f) * 4.3 + 0.9, g = new ConeGeometry(R, d ? 2.6 : 5.4, d ? 9 : 5, 1), pos = g.attributes.position; for (let k = 0; k < pos.count; k++) { const w = 0.72 + 0.45 * Math.abs(Math.sin(pos.getX(k) * 3.7 + pos.getZ(k) * 5.1 + i)); pos.setXYZ(k, pos.getX(k) * w, pos.getY(k) - (pos.getY(k) < 0 ? w * 0.7 : 0), pos.getZ(k) * w); } g.computeVertexNormals(); b.add(g, [0x2f4a28, 0x38552d, 0x284023][i % 3], [0, 0.95, 0, 0], q.range(-0.3, 0.3), y, q.range(-0.3, 0.3), q.range(-0.12, 0.12), q.range(0, 6), q.range(-0.12, 0.12), 1, 1, 1, 0.18); }
    return b.build(); };
  t.redwood = { geo: rw(1), far: rw(0), half: [1.05, 17, 1.05], cy: 17, mass: 9500, mat: 'wood', anchor: 60000, view: 460, hp: 1e9, round: true };
  const fern = (n: number, len: number, col: number[], up: number) => { const b = new B(); for (let i = 0; i < n; i++) { const a = i * 2.4, l = len * (0.7 + 0.3 * Math.sin(i * 7)); b.add(new ConeGeometry(0.13 * len, l, 3, 1), col[i % col.length], [0, 0.95, 0, 0], Math.sin(a) * l * 0.36, l * up, Math.cos(a) * l * 0.36, Math.cos(a) * 1.0, 0, -Math.sin(a) * 1.0, 1, 1, 0.3, 0.2); } return b; };
  P('fern', fern(14, 1.3, [0x3f6a2c, 0x355a26, 0x4c7a34], 0.3), [0.4, 0.4, 0.4], 0.4, 6, 'wood', 40, 70); P('shrub', fern(16, 1.0, [0x7d7a4c, 0x6c6a40, 0x8f8558], 0.36), [0.35, 0.4, 0.35], 0.4, 8, 'wood', 60, 110);
  const big = rock.clone().scale(2.5, 2.4, 2.5); for (const [n, c] of [['boulder', 0xffffff]] as const) P(n, new B().add(big, c, [1, 0.95, 0, 0], 0, 1.05, 0), [1.55, 1.05, 1.4], 1.05, 5200, 'concrete', 0, 230);
  P('log', new B().cyl(0x6e3b26, MATTE, 0, 0.7, 0, 0.62, 0.74, 9, 10, 0, Math.PI / 2).cyl(0xb98a5a, MATTE, 4.52, 0.7, 0, 0.6, 0.6, 0.04, 10, 0, Math.PI / 2), [4.5, 0.65, 0.65], 0.7, 3600, 'wood', 0, 200);
  const cg = 0x4f6b3c; P('cactus', new B().cyl(cg, MATTE, 0, 1.9, 0, 0.26, 0.3, 3.8, 9).add(new SphereGeometry(0.26, 9, 5), cg, MATTE, 0, 3.8, 0).cyl(cg, MATTE, 0.55, 1.7, 0, 0.17, 0.17, 0.9, 8, 0, Math.PI / 2).cyl(cg, MATTE, 0.95, 2.3, 0, 0.17, 0.18, 1.35, 8).cyl(cg, MATTE, -0.5, 2.1, 0, 0.15, 0.15, 0.8, 8, 0, Math.PI / 2).cyl(cg, MATTE, -0.84, 2.6, 0, 0.15, 0.16, 1.1, 8), [0.3, 1.95, 0.3], 1.95, 480, 'wood', 5000, 200);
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
  // Fragments shaken loose from facades
  P('acunit', new B().box(0xb9bcbc, METAL, 0, 0.3, 0, 0.9, 0.6, 0.55).box(0x3a3d3f, MATTE, 0, 0.3, -0.28, 0.7, 0.45, 0.02), [0.45, 0.3, 0.27], 0.3, 45, 'metal', 0, 60);
  return t;
}

/** Pushes vertices inwards around an impact, giving each wreck its own dents. All in the prop's local space. */
export function dent(g: BufferGeometry, p: Vector3, dir: Vector3, r: number, depth: number) {
  const a = g.attributes.position, v = new Vector3();
  for (let i = 0; i < a.count; i++) {
    v.set(a.getX(i), a.getY(i), a.getZ(i)); const d = v.distanceTo(p);
    if (d > r) continue;
    const k = (1 - d / r) ** 1.4 * depth * (0.7 + 0.6 * Math.abs(Math.sin(v.x * 17 + v.y * 23 + v.z * 13)));
    a.setXYZ(i, v.x + dir.x * k, Math.max(0.05, v.y + dir.y * k), v.z + dir.z * k);
  }
  a.needsUpdate = true; g.computeVertexNormals();
}
