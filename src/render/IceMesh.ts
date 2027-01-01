import { BufferAttribute, BufferGeometry, CylinderGeometry, DynamicDrawUsage, Group, IcosahedronGeometry, InstancedMesh, Matrix4, MeshStandardMaterial, type Vector3, type Quaternion } from 'three';
import { Rng } from '../core/util';

export type IceKind = 'block' | 'spike' | 'plate';
export const ICE_KINDS: IceKind[] = ['block', 'spike', 'plate'];

/** Hard-edged shapes of ice, each about one metre: a chunk round its middle, a spike standing on its foot, a floe lying with its top at zero. */
function cut(kind: IceKind) {
  const r = new Rng(kind === 'block' ? 71 : kind === 'spike' ? 72 : 73); let g: BufferGeometry;
  if (kind === 'block') g = new IcosahedronGeometry(0.5, 1); else if (kind === 'spike') g = new CylinderGeometry(0.02, 0.5, 1, 6, 3).translate(0, 0.5, 0); else g = new CylinderGeometry(0.5, 0.43, 1, 9, 1).translate(0, -0.5, 0);
  const p = g.attributes.position, seen = new Map<string, [number, number, number]>();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), key = `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`; let q = seen.get(key);
    if (!q) { // pushed about by a little, and the chunk squared off so that it fills its box
      if (kind === 'block') { const m = Math.max(Math.abs(x), Math.abs(y), Math.abs(z)), k = (0.5 / m) ** 0.8 * r.range(0.8, 1.08); q = [x * k, y * k, z * k]; } else if (kind === 'spike') { const k = y > 0.9 ? 1 : r.range(0.78, 1.15), bend = y * y * 0.12; q = [x * k + bend, y + (y > 0.1 && y < 0.9 ? r.range(-0.08, 0.08) : 0), z * k]; } else { const k = r.range(0.84, 1.1), flat = Math.hypot(x, z) < 0.01 ? 1 : k; q = [x * flat, y, z * flat]; }
      seen.set(key, q);
    }
    p.setXYZ(i, ...q);
  }
  g = g.index ? g.toNonIndexed() : g; g.deleteAttribute('uv'); g.computeVertexNormals(); g.setAttribute('high', new BufferAttribute(Float32Array.from({ length: g.attributes.position.count }, (_, i) => kind === 'spike' ? g.attributes.position.getY(i) : kind === 'plate' ? 0 : 0.5), 1)); return g;
}
/** Everything frozen on the map, three draw calls in all and none while there is none. */
export class IceMesh {
  readonly group = new Group(); private meshes: Record<IceKind, InstancedMesh>; private n: Record<IceKind, number> = { block: 0, spike: 0, plate: 0 }; private m = new Matrix4();
  constructor(readonly max: number) {
    const mat = new MeshStandardMaterial({ color: 0xa9dcf0, roughness: 0.12, metalness: 0, transparent: true, opacity: 1, flatShading: false, envMapIntensity: 1.5 });
    mat.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float high; varying vec3 vI; varying float vH;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvec3 sz = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz)); vI = position*sz + fract(sz*7.31)*9.0; vH = high;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
  varying vec3 vI; varying float vH;
  float h3(vec3 p){ p = fract(p*vec3(0.1031,0.1030,0.0973)); p += dot(p, p.yxz+33.33); return fract((p.x+p.y)*p.z); }
  float n3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z); }`)
        // Clear in the middle, white with frost and trapped air in veins, thicker and bluer where the eye looks through more of it
        .replace('#include <normal_fragment_maps>', `vec3 eye_ = normalize(vViewPosition); float rim = pow(1.0 - abs(dot(normal, eye_)), 2.2), frost = n3(vI*3.1), c1 = abs(fract(dot(vI, vec3(0.41, 0.23, 0.57)) + frost*0.3) - 0.5), c2 = abs(fract(dot(vI, vec3(-0.52, 0.47, 0.29)) + frost*0.22) - 0.5), vein = max(1.0 - smoothstep(0.004, 0.03, c1), 1.0 - smoothstep(0.004, 0.022, c2))*smoothstep(0.3, 0.55, frost), milk = clamp(smoothstep(0.42, 0.8, frost)*0.8 + vein*0.6 + (1.0 - vH)*0.3, 0.0, 1.0);
          float face = fract(dot(floor(normal*6.0), vec3(0.37, 0.71, 0.53))); diffuseColor.rgb = mix(vec3(0.16, 0.50, 0.70), vec3(0.86, 0.96, 1.0), milk)*(0.82 + face*0.36); diffuseColor.a = clamp(0.34 + milk*0.42 + rim*0.45 + (1.0 - vH)*0.28, 0.0, 0.97);`)
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vec3(0.10, 0.34, 0.46)*(0.12 + rim*0.9 + vein*0.35)*(HDR ? 0.9 : 0.5);');
    };
    const one = (k: IceKind) => { const q = new InstancedMesh(cut(k), mat, max); q.instanceMatrix.setUsage(DynamicDrawUsage); q.count = 0; q.visible = false; q.frustumCulled = false; q.castShadow = false; q.receiveShadow = true; q.renderOrder = 2; q.name = 'ice-' + k; this.group.add(q); return q; }; this.meshes = { block: one('block'), spike: one('spike'), plate: one('plate') };
  }
  begin() { for (const k of ICE_KINDS) this.n[k] = 0; }
  put(k: IceKind, p: Vector3, q: Quaternion, s: Vector3) { if (this.n[k] < this.max) this.meshes[k].setMatrixAt(this.n[k]++, this.m.compose(p, q, s)); }
  end() { for (const k of ICE_KINDS) { const q = this.meshes[k]; q.count = this.n[k]; q.visible = q.count > 0; if (q.visible) { q.instanceMatrix.clearUpdateRanges(); q.instanceMatrix.addUpdateRange(0, q.count * 16); q.instanceMatrix.needsUpdate = true; } } }
}
