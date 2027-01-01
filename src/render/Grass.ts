import { BufferAttribute, BufferGeometry, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshStandardMaterial, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V } from '../core/util';
import { L } from './TextureLab';
import { uClock } from './Film';
import { ROAD, roadNear } from '../world/Atlas';

/** Blades in a tuft and how far around the player tufts stand, in metres. */
const BLADES = 4;
/**
 * Real grass around your feet. A fixed number of tufts is spread over a square that travels with you: whatever falls out at the back
 * comes in at the front, and a spot always grows the same tuft. They lean in the wind, away from your feet and away from blasts.
 */
export class Grass {
  readonly mesh: Mesh; private at: InstancedBufferAttribute; private look: InstancedBufferAttribute; private seed: Float32Array; private cell: Int32Array; private turn = 0; private foot = new Vector3(); private push = { value: V(0, -99, 0) }; private blast = { value: V(0, 0, 0) }; private force = { value: 0 }; private me = { value: V() }; private n: number; private grown = 0;
  /** reach: how far around the player it stands. wide: how much broader and taller than lawn, for the ring further out. */
  constructor(private g: Game, count: number, private reach = 11, private wide = 1) { const REACH = reach;
    this.n = count; const p: number[] = [], b: number[] = []; for (let i = 0; i < BLADES; i++) { const a = i * 2.4 + 0.3, r = 0.05 + 0.13 * ((i * 0.618) % 1), x = Math.cos(a) * r, z = Math.sin(a) * r, w = 0.009 + 0.005 * ((i * 0.37) % 1), c = Math.cos(a * 1.7) * w, s = Math.sin(a * 1.7) * w, h = 0.75 + 0.5 * ((i * 0.47) % 1), lx = Math.cos(a * 1.3) * 0.5, lz = Math.sin(a * 1.3) * 0.5; const P = [[x - c, 0, z - s], [x + c, 0, z + s], [x + c * 0.7, 0.55 * h, z + s * 0.7], [x - c * 0.7, 0.55 * h, z - s * 0.7], [x, h, z]]; for (const k of [0, 1, 2, 0, 2, 3, 3, 2, 4]) { p.push(...P[k]); b.push(lx, lz); } }
    const g0 = new InstancedBufferGeometry(), src = new BufferGeometry(); src.setAttribute('position', new BufferAttribute(new Float32Array(p), 3)); g0.setAttribute('position', src.attributes.position); const N = new Float32Array(p.length); for (let i = 1; i < N.length; i += 3) N[i] = 1; g0.setAttribute('normal', new BufferAttribute(N, 3)); g0.setAttribute('aLean', new BufferAttribute(new Float32Array(b), 2));
    this.seed = new Float32Array(count * 2); this.cell = new Int32Array(count * 2).fill(1 << 30); this.slot = new Int32Array(count).fill(-1); this.who = new Int32Array(count); const side = Math.ceil(Math.sqrt(count)); for (let i = 0; i < count; i++) { this.seed[i * 2] = (((i % side) + Math.random()) / side) * REACH * 2; this.seed[i * 2 + 1] = ((Math.floor(i / side) + Math.random()) / side) * REACH * 2; }
    g0.setAttribute('aAt', (this.at = new InstancedBufferAttribute(new Float32Array(count * 4), 4))); g0.setAttribute('aLook', (this.look = new InstancedBufferAttribute(new Float32Array(count * 4), 4))); g0.instanceCount = count;
    const m = new MeshStandardMaterial({ roughness: 0.55, metalness: 0, side: 2 });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uClock, uPush: this.push, uBlast: this.blast, uForce: this.force, uMe: this.me });
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aAt, aLook; attribute vec2 aLean; uniform float uClock, uForce; uniform vec3 uPush, uBlast, uMe; varying vec4 vBlade;')
        .replace('#include <begin_vertex>', `float d = distance(aAt.xz, uMe.xz), tall = aAt.w * smoothstep(${REACH.toFixed(1)}, ${(REACH * 0.62).toFixed(1)}, d), k = position.y, a = aLook.w * 6.283; mat2 turn = mat2(cos(a), sin(a), -sin(a), cos(a)); vec2 xz = turn * position.xz * mix(0.7, 1.5, aLook.w) * ${wide.toFixed(1)}, lean = turn * aLean * k * k;
          vec2 wind = vec2(sin(uClock * 1.7 + aAt.x * 0.6 + aAt.z * 0.3), cos(uClock * 1.3 + aAt.z * 0.7)) * 0.16 + 0.12 * sin(uClock * 0.6 + aAt.x * 0.11); vec2 f = aAt.xz - uPush.xz; float near = exp(-dot(f, f) * 3.0) * step(abs(aAt.y - uPush.y), 0.8); vec2 g = aAt.xz - uBlast.xz; float gust = uForce / (1.0 + 0.04 * dot(g, g));
          lean += (wind + normalize(f + 1e-4) * near * 2.0 + normalize(g + 1e-4) * gust) * k * k; float drop = 1.0 / sqrt(1.0 + dot(lean, lean)); vec3 transformed = aAt.xyz + vec3(xz.x, 0.0, xz.y) * step(0.001, tall) + vec3(lean.x, k, lean.y) * drop * tall; vBlade = vec4(aLook.rgb, k);`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vBlade;').replace('#include <color_fragment>', 'diffuseColor.rgb = vBlade.rgb * mix(0.45, 1.35, vBlade.w) * (1.0 - 0.25 * uHaze.w);').replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);')
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.62, 0.3, uHaze.w);')
        .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n#if NUM_DIR_LIGHTS > 0\n reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.1, 1.2, 0.5) * directionalLights[0].color * RECIPROCAL_PI * vBlade.w * 0.5 * pow(clamp(dot(-geometryViewDir, directionalLights[0].direction), 0.0, 1.0), 3.0);\n#endif');
    };
    m.customProgramCacheKey = () => 'grass' + wide; this.mesh = new Mesh(g0, m); this.mesh.frustumCulled = false; this.mesh.receiveShadow = true; this.mesh.userData.level = true; g.render.scene.add(this.mesh);
    const hit = (p: Vector3, f: number) => { if (p.distanceTo(g.player.pos) < 60 && f > this.force.value) { this.blast.value.copy(p); this.force.value = f; } }; g.bus.on('shock', (e) => hit(e.p, Math.min(4, 1 + e.power * 0.4))); g.bus.on('explosion', (e) => hit(e.p, 3));
  }
  private inside(x: number, z: number) { for (const s of this.close) if (Math.abs(x - s.x) < s.w && Math.abs(z - s.z) < s.d) return true; return false; }
  private close: { x: number; z: number; w: number; d: number }[] = []; private when = 0;
  /** The tufts that grow lie at the front of the list, so bare ground costs no triangles: where each tuft lies (-1: nowhere), and whose place it is. */
  private slot: Int32Array; private who: Int32Array; private lo = 1e9; private hi = -1; private wrote(k: number) { this.lo = Math.min(this.lo, k); this.hi = Math.max(this.hi, k); }
  private plant(i: number, x: number, z: number) {
    const { g } = this, l = g.ground.layerAt(x, z), h = Math.abs(Math.sin(Math.floor(x * 9) * 12.9898 + Math.floor(z * 9) * 78.233) * 43758.5453) % 1, h2 = (h * 57.31) % 1, A = this.at.array as Float32Array, C = this.look.array as Float32Array; let tall = 0, c: number[] = [0, 0, 0];
    if (l === L.GRASS) { tall = 0.09 + 0.15 * h * h + (h2 > 0.93 ? 0.14 : 0); c = h2 > 0.9 ? [0.32, 0.29, 0.1] : [0.115 + 0.07 * h2, 0.17 + 0.06 * h, 0.035 + 0.02 * h2]; } else if (l === L.LITTER && h > 0.3) { tall = 0.16 + 0.12 * h2; c = [0.07, 0.13, 0.03]; } else if ((l === L.DIRT && h > 0.6) || (l === L.SAND && h > 0.9)) { tall = 0.14 + 0.16 * h2; c = [0.33, 0.26, 0.12]; }
    tall *= 1 + (this.wide - 1) * 0.3; const base = g.terrain.base(x, z), y = tall ? g.ground.cut(x, z) : base; if (tall && (y < base - 0.12 || base < -3.6 || this.inside(x, z) || (roadNear(x, z)?.d ?? 99) < ROAD / 2 + 0.25 || g.ground.paved(x, z))) tall = 0; let k = this.slot[i]; if (!tall) { if (k < 0) return; const e = --this.grown; this.slot[i] = -1; if (e !== k) { A.copyWithin(k * 4, e * 4, e * 4 + 4); C.copyWithin(k * 4, e * 4, e * 4 + 4); this.slot[(this.who[k] = this.who[e])] = k; this.wrote(k); } return; }
    if (k < 0) { k = this.slot[i] = this.grown++; this.who[k] = i; } A[k * 4] = x; A[k * 4 + 1] = y; A[k * 4 + 2] = z; A[k * 4 + 3] = tall; C[k * 4] = c[0]; C[k * 4 + 1] = c[1]; C[k * 4 + 2] = c[2]; C[k * 4 + 3] = h; this.wrote(k);
  }
  update(raw: number) {
    const p = this.g.player.pos, W = this.reach * 2, { n, seed, cell } = this; this.me.value.copy(p); this.push.value.copy(p); this.force.value *= Math.exp(-raw * 2.4); const high = p.y - this.g.ground.heightAt(p.x, p.z) > 22; this.mesh.visible = !high; if (high) return; void this.foot;
    if ((this.when -= raw) <= 0 || Math.hypot(p.x - this.foot.x, p.z - this.foot.z) > 8) { this.when = 1; this.foot.copy(p); this.close = this.g.city.structures.filter((s) => s.spec.y < 1 && s.top > 0 && Math.abs(s.spec.x - p.x) < s.w / 2 + 26 && Math.abs(s.spec.z - p.z) < s.d / 2 + this.reach + 15).map((s) => ({ x: s.spec.x, z: s.spec.z, w: s.w / 2 + 0.12, d: s.d / 2 + 0.12 })); }
    // A few are looked at every frame: those that have just come in at the front first, the rest in turn for holes that have opened
    let left = 70; this.lo = 1e9; this.hi = -1; for (let i = 0; i < n; i++) { const a = Math.floor((p.x - seed[i * 2] + this.reach) / W), b = Math.floor((p.z - seed[i * 2 + 1] + this.reach) / W); if (a === cell[i * 2] && b === cell[i * 2 + 1]) continue; if (left-- <= 0) break; cell[i * 2] = a; cell[i * 2 + 1] = b; this.plant(i, a * W + seed[i * 2], b * W + seed[i * 2 + 1]); }
    for (let k = 0; k < 6; k++) { const i = (this.turn = (this.turn + 1) % n); if (cell[i * 2] === 1 << 30) continue; this.plant(i, cell[i * 2] * W + seed[i * 2], cell[i * 2 + 1] * W + seed[i * 2 + 1]); }
    this.mesh.visible = this.grown > 0; (this.mesh.geometry as InstancedBufferGeometry).instanceCount = this.grown; const { lo, hi } = this;
    if (hi >= lo) for (const a of [this.at, this.look]) { a.addUpdateRange(lo * 4, (hi - lo + 1) * 4); a.needsUpdate = true; }
  }
}
