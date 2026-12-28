import {
  AdditiveBlending, BufferAttribute, BufferGeometry, CanvasTexture, Color, DoubleSide, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, IcosahedronGeometry, PlaneGeometry, Quaternion, RingGeometry, ShaderMaterial, Vector3,
} from 'three';
import type { Game } from '../core/Game';
import { V, clamp, type Mat } from '../core/util';
import { uGlow, uHaze, uSky } from './Film';

const DUST: Record<Mat, number> = { concrete: 0xb5aa9b, brick: 0xab9788, wood: 0xb39a76, metal: 0x8f8f8f, glass: 0xb8c4cc, asphalt: 0x9a938a, flesh: 0xa09890, dirt: 0xa89272 };
const CHIP: Record<Mat, number> = { concrete: 0x9d968a, brick: 0x8a4a37, wood: 0x9a6f42, metal: 0x707478, glass: 0xcfe6ee, asphalt: 0x4a4a4c, flesh: 0x777777, dirt: 0x7a6245 };
const LEAVES = [0x587a31, 0x4b6b2a, 0x6d8a38, 0x3f5f2b];

/** How a puff behaves: a plain puff, a jet that is stopped by the air, a roll that hugs the ground, haze that hangs, or something that glows by itself. */
const PUFF = 0, JET = 1, ROLL = 2, HAZE = 3, GLOW = 4;
/** Numbers per puff: position, velocity, age, life, first and last radius, colour, opacity, kind, seed, ground height, how much of it is drawn. */
const N = 18, VX = 3, AGE = 6, LIFE = 7, R0 = 8, R1 = 9, CR = 10, A = 13, KIND = 14, SEED = 15, GND = 16, VIS = 17;
/** Air drag, rise and spread of each kind. */
const DRAG = [2.4, 4.2, 1.05, 0.7, 2.4], RISE = [0.25, 0.1, 0.02, 0.09, 0.3];

const ROCK = 0, GLASS = 1, LEAF = 2;
/** Numbers per chip: position, velocity, spin, rotation, size, life, kind, floor height, colour. */
const M = 18, BV = 3, BW = 6, BQ = 9, BS = 13, BL = 14, BK = 15, BF = 16, BC = 17;

/** Clouds with soft, torn edges: fractal noise inside a round falloff, wide enough that the shader can eat it away. */
function cloudTexture() {
  const S = 128, cv = document.createElement('canvas'); cv.width = cv.height = S; const c = cv.getContext('2d')!, im = c.createImageData(S, S);
  const h = (x: number, y: number, k: number) => { const s = Math.sin((((x % k) + k) % k) * 127.1 + (((y % k) + k) % k) * 311.7 + k) * 43758.5453; return s - Math.floor(s); };
  const n = (x: number, y: number, k: number) => { const a = Math.floor(x), b = Math.floor(y), u = x - a, v = y - b, s = u * u * (3 - 2 * u), t = v * v * (3 - 2 * v); return (h(a, b, k) * (1 - s) + h(a + 1, b, k) * s) * (1 - t) + (h(a, b + 1, k) * (1 - s) + h(a + 1, b + 1, k) * s) * t; };
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    let f = 0, w = 0.5; for (let k = 4; k < 64; k *= 2) { f += w * n((i / S) * k, (j / S) * k, k); w *= 0.5; }
    const d = Math.hypot(i - 63.5, j - 63.5) / 63.5, e = clamp(1 - d * d * 1.02, 0, 1), o = (j * S + i) * 4; im.data[o] = im.data[o + 1] = im.data[o + 2] = 255; im.data[o + 3] = 255 * clamp(e * (0.12 + f * 1.45), 0, 1) * Math.min(1, e * 3);
  }
  c.putImageData(im, 0, 0); return new CanvasTexture(cv);
}

/** The front of a blast running out over the ground: a hard thin edge, and behind it air torn into streaks that thin out as it goes. */
const pressure = () => new ShaderMaterial({ transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending, uniforms: { k: { value: 0 } },
  vertexShader: 'varying vec2 p; void main(){ p = position.xz; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
  fragmentShader: `varying vec2 p; uniform float k; void main(){ float r = length(p), an = atan(p.y, p.x), s = 0.5 + 0.5*sin(an*37.0 + sin(an*13.0)*2.0), q = 0.6 + 0.4*sin(an*7.0 + 1.0)*sin(an*3.0);
    float edge = smoothstep(1.0, 0.985, r)*smoothstep(0.93, 0.985, r), tail = smoothstep(0.5, 0.97, r)*step(r, 0.99)*s*s*q, f = (1.0 - k)*(1.0 - k); gl_FragColor = vec4(vec3(1.0, 0.88, 0.72)*(edge*q*0.55 + tail*0.16)*f, 1.0); }` });

/**
 * Pooled visual effects. These decorate real debris; they never stand in for it.
 * Everything lives in fixed arrays, so a collapse makes no garbage, and the screen area covered by dust has a ceiling.
 */
export class Effects {
  maxPuffs: number; private max: number; private pf: Float32Array; private free: number[] = []; private order: Int16Array; private dist: Float32Array; private live = 0;
  private puffMesh: InstancedMesh; private pData: InstancedBufferAttribute; private pCol: InstancedBufferAttribute; private pMisc: InstancedBufferAttribute;
  private bits: Float32Array; private maxBits: number; private nBits = 0; private lastBit = 0;
  private rocks: InstancedMesh; private shards: InstancedMesh;
  private rings: { m: Mesh; t: number; dur: number; r: number }[] = [];
  private streaks: InstancedMesh; private streakP: Vector3[] = [];
  private jets: { p: Vector3; t: number }[] = [];
  /** Share of the view the dust may cover, counted in full screens. Transparent layers are what a headset can least afford. */
  readonly cover: number; /** What it covers now. */ covered = 0;
  readonly group = new Group();

  constructor(private g: Game, scale: number) {
    const lo = scale < 1; this.max = this.maxPuffs = lo ? 170 : 330; this.maxBits = Math.round(420 * scale); this.cover = lo ? 3.2 : 9;
    this.pf = new Float32Array(this.max * N); this.order = new Int16Array(this.max); this.dist = new Float32Array(this.max); for (let i = this.max - 1; i >= 0; i--) this.free.push(i);
    this.bits = new Float32Array(this.maxBits * M);
    const pg = new PlaneGeometry(1, 1), attr = () => { const a = new InstancedBufferAttribute(new Float32Array(this.max * 4), 4); a.setUsage(DynamicDrawUsage); return a; };
    this.pData = attr(); this.pCol = attr(); this.pMisc = attr(); pg.setAttribute('iPos', this.pData); pg.setAttribute('iCol', this.pCol); pg.setAttribute('iMisc', this.pMisc);
    const mat = new ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { map: { value: cloudTexture() }, uSky: { value: uSky }, uHaze: { value: uHaze }, uSunGlow: { value: uGlow } },
      // Each card is lit as the ball it stands for, so the side of a cloud that faces the sun is bright and its foot is dark.
      vertexShader: `attribute vec4 iPos; attribute vec4 iCol; attribute vec4 iMisc; uniform vec4 uSky; varying vec2 vU; varying vec4 vC; varying vec3 vL; varying vec4 vM; varying float vY;
        void main(){ vU = uv; vC = iCol; vM = iMisc; vec3 c = iPos.xyz; float s = iPos.w;
          vec3 to = cameraPosition - c; float dist = length(to); vec3 f = to / max(dist, 1e-3); vec3 r = normalize(cross(vec3(0.0,1.0,0.0), f) + 1e-4); vec3 u = cross(f, r);
          float a = iMisc.z*40.0 + iMisc.w*(iMisc.z - 0.5)*2.2; vec2 q = mat2(cos(a),-sin(a),sin(a),cos(a)) * position.xy; if (iMisc.y > 0.5 && iMisc.y < 1.5) { q = position.xy; q.y *= 0.62; vU.x = fract(iMisc.z*7.0) < 0.5 ? uv.x : 1.0 - uv.x; }
          vec3 w = c + (r*q.x + u*q.y)*s; vY = (w.y - iMisc.x) / (0.12*s + 0.05);
          vL = vec3(dot(uSky.xyz, r), dot(uSky.xyz, u), dot(uSky.xyz, f)); vU = vec2(vU.x, vU.y); vM.z = q.x*2.0; vM.x = q.y*2.0;
          gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0); }`,
      fragmentShader: `uniform sampler2D map; uniform vec4 uSky, uHaze, uSunGlow; varying vec2 vU; varying vec4 vC; varying vec3 vL; varying vec4 vM; varying float vY;
        void main(){ float t = texture2D(map, vU).a; float a = smoothstep(0.2 + vM.w*0.26, 0.62 + vM.w*0.22, t) * vC.a * clamp(vY, 0.0, 1.0); if (a < 0.006) discard;
          vec3 col = vC.rgb;
          if (vM.y < 1.7) { vec2 p = vec2(vM.z, vM.x); vec3 n = vec3(p, sqrt(max(0.05, 1.0 - dot(p, p)))); n.xy += (t - 0.5)*0.7; float d = dot(normalize(n), vL)*0.5 + 0.5, day = 1.0 - 0.86*uSky.w, back = pow(max(-vL.z, 0.0), 3.0)*(1.0 - a)*uSunGlow.a;
            col *= mix(vec3(0.5), uHaze.rgb*1.15 + 0.12, 0.5)*mix(1.0, 0.5, uSky.w) + vec3(0.95,0.86,0.74)*d*d*0.6*day; col += uSunGlow.rgb*back*0.55*day; }
          else if (HDR) { // fire: the thick middle burns yellow, thin and older parts redden and go out into smoke
            float r2 = dot(vec2(vM.z, vM.x), vec2(vM.z, vM.x)), hot = smoothstep(0.12, 0.5, vC.r - vC.b), h = clamp((t*1.5 - 0.35)*(1.25 - r2)*(1.15 - vM.w), 0.0, 1.0);
            col = mix(col, vec3(0.035, 0.03, 0.028) + vec3(4.2, 0.85, 0.09)*h*h + vec3(6.5, 4.4, 1.5)*h*h*h*h, hot); }
          gl_FragColor = vec4(col, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        }`,
    });
    this.puffMesh = new InstancedMesh(pg, mat, this.max); this.puffMesh.count = 0; this.puffMesh.frustumCulled = false; this.puffMesh.renderOrder = 5;
    const rg = new IcosahedronGeometry(0.5, 0), rp = rg.attributes.position as BufferAttribute;
    for (let i = 0; i < rp.count; i++) { const h = Math.abs(Math.sin(rp.getX(i) * 91 + rp.getY(i) * 47 + rp.getZ(i) * 13)); rp.setXYZ(i, rp.getX(i) * (0.7 + h * 0.5), rp.getY(i) * (0.4 + h * 0.4), rp.getZ(i) * (0.6 + h * 0.6)); }
    rg.computeVertexNormals();
    this.rocks = new InstancedMesh(rg, new MeshStandardMaterial({ roughness: 0.95, flatShading: true }), this.maxBits);
    const tg = new BufferGeometry(); tg.setAttribute('position', new BufferAttribute(new Float32Array([-0.5, -0.4, 0, 0.55, -0.25, 0, 0.05, 0.6, 0]), 3)); tg.setAttribute('normal', new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
    this.shards = new InstancedMesh(tg, new MeshStandardMaterial({ color: 0xbfe0ea, roughness: 0.05, metalness: 0.85, side: DoubleSide, transparent: true, opacity: 0.72 }), this.maxBits);
    for (const m of [this.rocks, this.shards]) { m.count = 0; m.frustumCulled = false; m.instanceMatrix.setUsage(DynamicDrawUsage); }
    const white = new Color(1, 1, 1); for (let i = 0; i < this.maxBits; i++) this.rocks.setColorAt(i, white);
    for (let i = 0; i < 4; i++) { const m = new Mesh(new RingGeometry(0.5, 1, 56, 2).rotateX(-Math.PI / 2), pressure()); m.visible = false; this.rings.push({ m, t: 1, dur: 1, r: 1 }); this.group.add(m); }
    const sg = new PlaneGeometry(0.012, 1).rotateX(Math.PI / 2);
    this.streaks = new InstancedMesh(sg, new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.25, depthWrite: false, side: DoubleSide }), 36); this.streaks.frustumCulled = false; this.streaks.visible = false;
    for (let i = 0; i < 36; i++) this.streakP.push(V((Math.random() - 0.5) * 14, Math.random() * 6 - 1, (Math.random() - 0.5) * 30));
    this.group.add(this.puffMesh, this.rocks, this.shards, this.streaks);
  }

  // ------------------------------------------------------------------ dust
  /** Takes a puff from the pool. When it is empty, whichever matters least from where the player stands gives way, even if that is the new one. */
  private puff(kind: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, r0: number, r1: number, hex: number, a: number) {
    const f = this.pf, e = this.g.player?.eye, d2 = e ? (x - e.x) ** 2 + (y - e.y) ** 2 + (z - e.z) ** 2 : 1; let i = this.free.pop();
    if (i === undefined) { let least = (r1 * r1 * a) / (d2 + 9); for (let k = 0; k < this.live; k++) { const j = this.order[k], o = j * N, q = (f[o + R1] * f[o + R1] * f[o + A] * (1 - f[o + AGE] / f[o + LIFE])) / (this.dist[j] + 9); if (q < least) { least = q; i = j; } } if (i === undefined) return; f[i * N + VIS] = 0; }
    else { this.order[this.live++] = i; f[i * N + VIS] = 1; }
    this.dist[i] = d2;
    const o = i! * N, c = this.col.setHex(hex); f[o] = x; f[o + 1] = y; f[o + 2] = z; f[o + VX] = vx; f[o + VX + 1] = vy; f[o + VX + 2] = vz; f[o + AGE] = 0; f[o + LIFE] = life; f[o + R0] = r0; f[o + R1] = r1;
    f[o + CR] = c.r; f[o + CR + 1] = c.g; f[o + CR + 2] = c.b; f[o + A] = a; f[o + KIND] = kind; f[o + SEED] = Math.random(); f[o + GND] = this.g.ground ? this.g.ground.heightAt(x, z) : 0;
  }
  private many(n: number) { n *= this.g.perf.particleScale; return Math.max(1, Math.floor(n) + (Math.random() < n % 1 ? 1 : 0)); }
  dust(p: Vector3, n: number, size: number, dir: Vector3, mat: Mat, col?: number, alpha = 0.62) {
    const R = Math.random; for (let i = this.many(n); i > 0; i--) { const s = size * (0.5 + R()); this.puff(col === undefined ? PUFF : GLOW, p.x + (R() - 0.5) * size, p.y + R() * size * 0.5, p.z + (R() - 0.5) * size, dir.x * s + (R() - 0.5) * size * 0.9, dir.y * s + R() * size * 0.35, dir.z * s + (R() - 0.5) * size * 0.9, 1.1 + R() * 0.9 + size * 0.42, size * 0.5, size * (1.5 + R()), col ?? DUST[mat], alpha); }
  }
  /** Air and grit squeezed out of a joint: quick, narrow, and stopped by the air within a few metres. */
  jetOut(p: Vector3, dir: Vector3, n: number, speed: number, size: number, mat: Mat) {
    const R = Math.random; for (let i = this.many(n); i > 0; i--) { const s = speed * (0.45 + R() * 0.75), w = speed * 0.22; this.puff(JET, p.x, p.y, p.z, dir.x * s + (R() - 0.5) * w, dir.y * s + (R() - 0.5) * w, dir.z * s + (R() - 0.5) * w, 0.55 + R() * 0.6 + size * 0.25, size * 0.22, size * (0.9 + R() * 0.7), DUST[mat], 0.72); }
  }
  /** A ring of dust that runs out along the ground from p: r is where it starts, speed how fast it leaves. */
  roll(p: Vector3, r: number, n: number, speed: number, size: number, mat: Mat, alpha = 0.6) {
    const R = Math.random, a0 = R() * 6.283; n = Math.max(4, this.many(n)); for (let i = 0; i < n; i++) { const a = a0 + ((i + R() * 0.6) / n) * 6.283, c = Math.cos(a), s = Math.sin(a), v = speed * (0.7 + R() * 0.6), k = size * (0.8 + R() * 0.5); this.puff(ROLL, p.x + c * r, p.y + k * (0.3 + R() * 0.45), p.z + s * r, c * v, 0.1 + R() * size * 0.3, s * v, 1.3 + size * 0.55 + R() * 1.2, k * 0.45, k * (1.3 + R() * 0.7), DUST[mat], alpha); }
  }
  /** What stays in the air afterwards and catches the light. */
  haze(p: Vector3, r: number, n: number, mat: Mat, alpha = 0.2) {
    const R = Math.random; for (let i = this.many(n); i > 0; i--) { const a = R() * 6.283, d = r * Math.sqrt(R()); this.puff(HAZE, p.x + Math.cos(a) * d, p.y + r * (0.15 + R() * 0.5), p.z + Math.sin(a) * d, (R() - 0.5) * 0.8, 0.15, (R() - 0.5) * 0.8, 8 + R() * 7, r * 0.4, r * (0.8 + R() * 0.5), DUST[mat], alpha); }
  }
  /** The wall of dust that rolls out of a collapse and hangs in the street for a while. */
  cloud(p: Vector3, r: number, mat: Mat) { const hi = this.g.perf.tier > 0; this.roll(p, r * 0.45, hi ? 16 : 12, 5 + r * 0.62, 1.2 + r * 0.26, mat, 0.66); this.haze(p, r * 0.8, hi ? 7 : 5, mat); }
  flame(p: Vector3, size: number) { this.dust(p, 1, size, UP17, 'metal', [0xffb347, 0xff7a1f, 0xff4a12, 0x3a3230][Math.floor(Math.random() * 3.4)], 0.9); }

  // ------------------------------------------------------------------ chips, glass and leaves
  private bit(kind: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, s: number, hex: number, life: number) {
    let i = this.nBits; if (i < this.maxBits) this.nBits++; else i = this.lastBit++ % this.maxBits;
    const b = this.bits, o = i * M, R = Math.random, q = this.q.set(R() - 0.5, R() - 0.5, R() - 0.5, R() - 0.5).normalize(), w = kind === LEAF ? 6 : 14 * clamp(0.16 / s, 0.35, 1.4);
    b[o] = x; b[o + 1] = y; b[o + 2] = z; b[o + BV] = vx; b[o + BV + 1] = vy; b[o + BV + 2] = vz; b[o + BW] = (R() - 0.5) * w; b[o + BW + 1] = (R() - 0.5) * w; b[o + BW + 2] = (R() - 0.5) * w;
    b[o + BQ] = q.x; b[o + BQ + 1] = q.y; b[o + BQ + 2] = q.z; b[o + BQ + 3] = q.w; b[o + BS] = s; b[o + BL] = life; b[o + BK] = kind; b[o + BF] = NaN; b[o + BC] = hex;
  }
  chips(p: Vector3, v: Vector3, n: number, size: number, mat: Mat, spread = 0.3) {
    const R = Math.random; for (let i = this.many(n); i > 0; i--) { const s = size * (0.45 + R() ** 2 * 1.7), k = (0.6 + R() * 0.6) * clamp(Math.sqrt(size / s), 0.7, 1.5); this.bit(ROCK, p.x + (R() - 0.5) * spread, p.y + R() * 0.1, p.z + (R() - 0.5) * spread, v.x * k + (R() - 0.5) * 4, v.y * k + R() * 2.5, v.z * k + (R() - 0.5) * 4, s, CHIP[mat], 4 + R() * 5); }
  }
  /** Leaves and twigs shaken or torn loose; they drift down. */
  leaves(p: Vector3, v: Vector3, n: number, spread: number) {
    const R = Math.random; for (let i = this.many(n); i > 0; i--) this.bit(LEAF, p.x + (R() - 0.5) * spread, p.y + (R() - 0.5) * spread * 0.7, p.z + (R() - 0.5) * spread, v.x * R() + (R() - 0.5) * 1.6, v.y * R() + R(), v.z * R() + (R() - 0.5) * 1.6, 0.1 + R() * 0.12, LEAVES[Math.floor(R() * 4)], 5 + R() * 5);
  }
  /** A pane leaves its frame in a few big pieces and a spray of small ones. The big ones break again where they land. */
  glass(c: Vector3, u: Vector3, v: Vector3, n: Vector3, w: number, h: number) {
    const R = Math.random; for (let i = this.many(clamp(w * h * 2.6, 5, 18)); i > 0; i--) { const a = (R() - 0.5) * w, b = (R() - 0.5) * h, big = i % 3 === 0, k = big ? R() * 0.9 : R() * 3 - 0.8; this.bit(GLASS, c.x + u.x * a + v.x * b, c.y + u.y * a + v.y * b, c.z + u.z * a + v.z * b, n.x * k + (R() - 0.5) * 1.1, n.y * k + R() * 0.6, n.z * k + (R() - 0.5) * 1.1, big ? 0.36 + R() * 0.34 : 0.09 + R() * 0.16, 0, 5 + R() * 5); }
  }

  ring(p: Vector3, r: number, dur: number) {
    let e = this.rings[0]; for (const q of this.rings) if (q.t / q.dur > e.t / e.dur) e = q;
    e.t = 0; e.dur = dur; e.r = r; e.m.position.copy(p).setY(p.y + 0.12); e.m.visible = true;
  }
  explosion(p: Vector3, r: number) {
    for (let i = 0; i < 9; i++) this.dust(p, 1, r * 0.55, V((Math.random() - 0.5) * 1.2, 0.7, (Math.random() - 0.5) * 1.2), 'metal', i < 5 ? 0xff9a3c : 0x3a3532, 0.9);
    this.chips(p, V(0, 6, 0), 18, 0.12, 'metal', 1); this.ring(p, r * 1.6, 0.4); const y = this.g.ground.heightAt(p.x, p.z); if (p.y - y < r) this.roll(V(p.x, y, p.z), r * 0.4, 8, 5 + r * 1.4, 1 + r * 0.16, 'asphalt', 0.5);
  }
  /** Something enormous hits the water. */
  splash(p: Vector3, r: number) {
    for (let i = 0; i < 12; i++) { const a = (i / 12) * 6.283; this.dust(p.clone().add(V(Math.cos(a) * r * 0.5, 0, Math.sin(a) * r * 0.5)), 1, 1.6 + r * 0.25, V(Math.cos(a) * 0.5, 2.6, Math.sin(a) * 0.5), 'glass', 0xe8f2f6, 0.8); }
    this.ring(p, r * 2.4, 1.4);
  }
  jet(p: Vector3) { this.jets.push({ p: p.clone(), t: 25 }); }

  // ------------------------------------------------------------------ frame
  private m = new Matrix4(); private q = new Quaternion(); private e = new Quaternion(); private sv = new Vector3(); private pv = new Vector3(); private col = new Color();
  update(dt: number, raw: number) {
    for (let i = this.jets.length - 1; i >= 0; i--) { const j = this.jets[i]; j.t -= dt; if (Math.random() < dt * 22) this.dust(j.p.clone().setY(j.p.y + 0.4), 1, 0.55, V((Math.random() - 0.5) * 0.7, 9, (Math.random() - 0.5) * 0.7), 'glass', 0xdfeaf2, 0.55); if (j.t <= 0) this.jets.splice(i, 1); }
    this.dustFrame(dt); this.bitFrame(dt);
    for (const r of this.rings) if (r.m.visible) { r.t += dt; const k = r.t / r.dur; r.m.scale.setScalar(0.4 + r.r * Math.sqrt(Math.min(1, k))); (r.m.material as ShaderMaterial).uniforms.k.value = Math.min(1, k); if (k >= 1) r.m.visible = false; }
    // Wind lines pass the player at speed instead of moving the camera
    const p = this.g.player, v = p.vel.length();
    this.streaks.visible = v > 16;
    if (this.streaks.visible) {
      const d = p.vel.clone().divideScalar(v), rot = this.q.setFromUnitVectors(V(0, 0, 1), d).clone(), len = clamp(v * 0.09, 1, 4);
      this.streakP.forEach((s, i) => { s.z -= v * raw * 0.7; if (s.z < -15) { s.z += 30; s.x = (Math.random() < 0.5 ? -1 : 1) * (2.2 + Math.random() * 6); s.y = Math.random() * 6 - 2; } this.m.compose(s.clone().applyQuaternion(rot).add(p.eye), rot, this.sv.set(1, 1, len)); this.streaks.setMatrixAt(i, this.m); });
      this.streaks.instanceMatrix.needsUpdate = true; (this.streaks.material as MeshBasicMaterial).opacity = clamp((v - 16) / 60, 0, 0.28);
    }
  }
  private share = 1;
  private dustFrame(dt: number) {
    const f = this.pf, O = this.order, D = this.dist, eye = this.g.player.eye, drags = this.g.ground; let live = 0;
    for (let k = 0; k < this.live; k++) {
      const i = O[k], o = i * N; f[o + AGE] += dt; if (f[o + AGE] >= f[o + LIFE]) { this.free.push(i); continue; }
      const kind = f[o + KIND], g = Math.exp(-DRAG[kind] * dt); f[o + VX] *= g; f[o + VX + 1] *= g; f[o + VX + 2] *= g;
      f[o] += f[o + VX] * dt; f[o + 1] += (f[o + VX + 1] + RISE[kind]) * dt; f[o + 2] += f[o + VX + 2] * dt;
      if (kind === ROLL || (k + Math.floor(f[o + AGE] * 72)) % 8 === 0) f[o + GND] = Math.max(-4.5, drags.heightAt(f[o], f[o + 2])); // it follows the street down into a crater and up a slope
      if (f[o + 1] < f[o + GND] + 0.1) f[o + 1] = f[o + GND] + 0.1; else if (kind === ROLL) f[o + 1] += (f[o + GND] + f[o + R1] * 0.34 - f[o + 1]) * Math.min(1, dt * 0.8);
      D[i] = (f[o] - eye.x) ** 2 + (f[o + 1] - eye.y) ** 2 + (f[o + 2] - eye.z) ** 2; O[live++] = i;
    }
    this.live = live;
    for (let a = 1; a < live; a++) { const i = O[a], d = D[i]; let b = a - 1; while (b >= 0 && D[O[b]] < d) { O[b + 1] = O[b]; b--; } O[b + 1] = i; } // back to front, almost sorted already
    let cover = 0, n = 0; const P = this.pData.array as Float32Array, C = this.pCol.array as Float32Array, S = this.pMisc.array as Float32Array;
    for (let a = 0; a < live; a++) {
      const i = O[a], o = i * N, kind = f[o + KIND], k = f[o + AGE] / f[o + LIFE], r = f[o + R0] + (f[o + R1] - f[o + R0]) * Math.sqrt(k), d = Math.sqrt(D[i]), c = Math.min(1, (r / Math.max(0.3, d)) ** 2); cover += c;
      // Over the ceiling, some of the large ones fade away; which ones is fixed, so nothing flickers
      const want = c < 0.02 || f[o + SEED] < this.share ? 1 : 0, vis = (f[o + VIS] += clamp(want - f[o + VIS], -dt * 3, dt * 3)); if (vis < 0.02) continue;
      const near = clamp((d - r * 0.3) / 1.6, 0.06, 1), fade = Math.min(1, k * (kind === HAZE ? 4 : 11)) * (k > 0.55 ? 1 - (k - 0.55) / 0.45 : 1), j = n * 4;
      P[j] = f[o]; P[j + 1] = f[o + 1]; P[j + 2] = f[o + 2]; P[j + 3] = r * 2; C[j] = f[o + CR]; C[j + 1] = f[o + CR + 1]; C[j + 2] = f[o + CR + 2]; C[j + 3] = fade * f[o + A] * near * vis;
      S[j] = f[o + GND]; S[j + 1] = kind === GLOW ? 2 : kind === ROLL ? 1 : 0; S[j + 2] = f[o + SEED]; S[j + 3] = k; n++;
    }
    this.covered = Math.min(cover, cover * this.share); this.share += (clamp(this.cover / Math.max(cover, 0.01), 0.12, 1) - this.share) * Math.min(1, dt * 5);
    this.puffMesh.count = n; for (const a of [this.pData, this.pCol, this.pMisc]) { a.clearUpdateRanges(); if (n) { a.addUpdateRange(0, n * 4); a.needsUpdate = true; } }
  }
  private tick = 0; private tinkle = 0;
  private bitFrame(dt: number) {
    const b = this.bits, { m, q, e, pv, sv } = this; let rocks = 0, glass = 0; this.tick++; this.tinkle -= dt;
    for (let i = this.nBits - 1; i >= 0; i--) {
      const o = i * M; b[o + BL] -= dt; if (b[o + BL] <= 0) { const l = --this.nBits * M; if (l !== o) b.copyWithin(o, l, l + M); continue; }
      const kind = b[o + BK], flying = b[o + 1] > b[o + BF] || b[o + BV + 1] > 0 || Number.isNaN(b[o + BF]);
      if (flying && dt > 0) {
        if (Number.isNaN(b[o + BF]) || (this.tick + i) % 5 === 0) b[o + BF] = this.g.ground.heightAt(b[o], b[o + 2]) + 0.02;
        b[o + BV + 1] -= 13 * dt; if (kind === LEAF) { const k = Math.exp(-3.2 * dt), s = Math.sin(this.tick * 0.09 + i) * 1.4 * dt; b[o + BV] = b[o + BV] * k + s; b[o + BV + 1] = Math.max(-1.5, b[o + BV + 1] * k); b[o + BV + 2] = b[o + BV + 2] * k - s; }
        b[o] += b[o + BV] * dt; b[o + 1] += b[o + BV + 1] * dt; b[o + 2] += b[o + BV + 2] * dt;
        if (b[o + 1] <= b[o + BF]) {
          b[o + 1] = b[o + BF]; const hit = -b[o + BV + 1];
          if (kind === GLASS && b[o + BS] > 0.3 && hit > 3) { // a sheet that reaches the pavement goes to pieces there
            const s = b[o + BS] * 0.48, x = b[o], y = b[o + 1] + 0.03, z = b[o + 2]; b[o + BS] = s; for (let j = this.nBits < this.maxBits - 2 ? 3 : 0; j > 0; j--) this.bit(GLASS, x, y, z, (Math.random() - 0.5) * 3.4, 0.8 + Math.random() * 1.6, (Math.random() - 0.5) * 3.4, s * (0.5 + Math.random() * 0.6), 0, 3 + Math.random() * 4);
            if (this.tinkle <= 0) { this.tinkle = 0.09; this.g.bus.emit('glassLand', { p: V(x, y, z), size: s * 2 }); }
          }
          b[o + BV] *= 0.35; b[o + BV + 2] *= 0.35; b[o + BV + 1] = kind !== LEAF && hit * 0.35 > 0.6 ? hit * 0.35 : 0; b[o + BW] *= 0.4; b[o + BW + 1] *= 0.4; b[o + BW + 2] *= 0.4;
          if (!b[o + BV + 1] && kind !== ROCK) { b[o + BQ] = -0.67; b[o + BQ + 1] = 0; b[o + BQ + 2] = 0; b[o + BQ + 3] = 0.742; b[o + BW] = b[o + BW + 1] = b[o + BW + 2] = 0; }
        }
        q.set(b[o + BW] * dt * 0.5, b[o + BW + 1] * dt * 0.5, b[o + BW + 2] * dt * 0.5, 1).normalize(); e.set(b[o + BQ], b[o + BQ + 1], b[o + BQ + 2], b[o + BQ + 3]).premultiply(q); b[o + BQ] = e.x; b[o + BQ + 1] = e.y; b[o + BQ + 2] = e.z; b[o + BQ + 3] = e.w;
      } else e.set(b[o + BQ], b[o + BQ + 1], b[o + BQ + 2], b[o + BQ + 3]);
      const s = b[o + BS] * Math.min(1, b[o + BL] * 2); m.compose(pv.set(b[o], b[o + 1], b[o + 2]), e, kind === LEAF ? sv.set(s, s * 1.5, s * 0.14) : sv.setScalar(s));
      if (kind === GLASS) this.shards.setMatrixAt(glass++, m); else { this.rocks.setMatrixAt(rocks, m); this.rocks.setColorAt(rocks++, this.col.setHex(b[o + BC])); }
    }
    this.rocks.count = rocks; this.shards.count = glass;
    for (const [a, n, k] of [[this.rocks.instanceMatrix, rocks, 16], [this.shards.instanceMatrix, glass, 16], [this.rocks.instanceColor!, rocks, 3]] as const) { a.clearUpdateRanges(); if (n) { a.addUpdateRange(0, n * k); a.needsUpdate = true; } }
  }
}
const UP17 = V(0, 1.7, 0);
