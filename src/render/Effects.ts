import {
  AdditiveBlending, BufferAttribute, BufferGeometry, CanvasTexture, Color, DoubleSide, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, IcosahedronGeometry, PlaneGeometry, Quaternion, RingGeometry, ShaderMaterial, Vector3,
} from 'three';
import type { Game } from '../core/Game';
import { V, clamp, type Mat } from '../core/util';

const DUST: Record<Mat, number> = { concrete: 0xb5aa9b, brick: 0xa8836f, wood: 0xb39a76, metal: 0x8f8f8f, glass: 0xb8c4cc, asphalt: 0x9a938a, flesh: 0xa09890, dirt: 0xa89272 };
const CHIP: Record<Mat, number> = { concrete: 0x9d968a, brick: 0x8a4a37, wood: 0x9a6f42, metal: 0x707478, glass: 0xcfe6ee, asphalt: 0x4a4a4c, flesh: 0x777777, dirt: 0x7a6245 };

/** Pooled visual effects. These decorate real debris; they never stand in for it. */
export class Effects {
  private puffs: { p: Vector3; v: Vector3; age: number; life: number; r0: number; r1: number; c: Color; a: number }[] = [];
  private puffMesh: InstancedMesh; private pData: InstancedBufferAttribute; private pCol: InstancedBufferAttribute; private puffI = 0;
  private bits: { p: Vector3; v: Vector3; q: Quaternion; w: Vector3; s: number; life: number; flat: number; glass: boolean }[] = [];
  private rocks: InstancedMesh; private shards: InstancedMesh;
  private rings: { m: Mesh; t: number; dur: number; r: number }[] = [];
  private streaks: InstancedMesh; private streakP: Vector3[] = [];
  private fire: { p: Vector3; age: number; r: number }[] = [];
  private jets: { p: Vector3; t: number }[] = [];
  readonly group = new Group();
  maxPuffs: number;

  constructor(private g: Game, scale: number) {
    this.maxPuffs = Math.round(210 * scale);
    const maxBits = Math.round(420 * scale);
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const c = cv.getContext('2d')!;
    for (let i = 0; i < 34; i++) { const a = i * 2.4, d = Math.sqrt(i / 34) * 38, x = 64 + Math.cos(a) * d, y = 64 + Math.sin(a) * d, r = 22 + (i % 5) * 2; const gr = c.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(255,255,255,0.17)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = gr; c.fillRect(0, 0, 128, 128); }
    const pg = new PlaneGeometry(1, 1);
    this.pData = new InstancedBufferAttribute(new Float32Array(this.maxPuffs * 4), 4); this.pCol = new InstancedBufferAttribute(new Float32Array(this.maxPuffs * 4), 4);
    this.pData.setUsage(DynamicDrawUsage); this.pCol.setUsage(DynamicDrawUsage);
    pg.setAttribute('iPos', this.pData); pg.setAttribute('iCol', this.pCol);
    const mat = new ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { map: { value: new CanvasTexture(cv) } },
      vertexShader: `attribute vec4 iPos; attribute vec4 iCol; varying vec2 vU; varying vec4 vC;
        void main(){ vU = uv; vC = iCol; vec3 c = iPos.xyz; float s = iPos.w;
          vec3 f = normalize(cameraPosition - c); vec3 r = normalize(cross(vec3(0.0,1.0,0.0), f) + 1e-4); vec3 u = cross(f, r);
          float a = c.x*3.1 + c.z*1.7; vec2 q = mat2(cos(a),-sin(a),sin(a),cos(a)) * position.xy;
          gl_Position = projectionMatrix * viewMatrix * vec4(c + (r*q.x + u*q.y)*s, 1.0); }`,
      fragmentShader: `uniform sampler2D map; varying vec2 vU; varying vec4 vC;
        void main(){ float a = texture2D(map, vU).a * vC.a; if (a < 0.004) discard; gl_FragColor = vec4(vC.rgb * (0.82 + 0.3*vU.y), a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        }`,
    });
    this.puffMesh = new InstancedMesh(pg, mat, this.maxPuffs); this.puffMesh.count = 0; this.puffMesh.frustumCulled = false; this.puffMesh.renderOrder = 5;
    const rg = new IcosahedronGeometry(0.5, 0), rp = rg.attributes.position as BufferAttribute;
    for (let i = 0; i < rp.count; i++) { const h = Math.abs(Math.sin(rp.getX(i) * 91 + rp.getY(i) * 47 + rp.getZ(i) * 13)); rp.setXYZ(i, rp.getX(i) * (0.7 + h * 0.5), rp.getY(i) * (0.4 + h * 0.4), rp.getZ(i) * (0.6 + h * 0.6)); }
    rg.computeVertexNormals();
    this.rocks = new InstancedMesh(rg, new MeshStandardMaterial({ roughness: 0.95, flatShading: true }), maxBits);
    const tg = new BufferGeometry(); tg.setAttribute('position', new BufferAttribute(new Float32Array([-0.5, -0.4, 0, 0.55, -0.25, 0, 0.05, 0.6, 0]), 3)); tg.setAttribute('normal', new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
    this.shards = new InstancedMesh(tg, new MeshStandardMaterial({ color: 0xbfe0ea, roughness: 0.05, metalness: 0.85, side: DoubleSide, transparent: true, opacity: 0.72 }), maxBits);
    for (const m of [this.rocks, this.shards]) { m.count = 0; m.frustumCulled = false; m.instanceMatrix.setUsage(DynamicDrawUsage); }
    const white = new Color(1, 1, 1); for (let i = 0; i < maxBits; i++) this.rocks.setColorAt(i, white);
    for (let i = 0; i < 4; i++) { const m = new Mesh(new RingGeometry(0.86, 1, 48).rotateX(-Math.PI / 2), new MeshBasicMaterial({ color: 0xffe6c4, transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false, side: DoubleSide })); m.visible = false; this.rings.push({ m, t: 1, dur: 1, r: 1 }); this.group.add(m); }
    const sg = new PlaneGeometry(0.012, 1).rotateX(Math.PI / 2);
    this.streaks = new InstancedMesh(sg, new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.25, depthWrite: false, side: DoubleSide }), 36); this.streaks.frustumCulled = false; this.streaks.visible = false;
    for (let i = 0; i < 36; i++) this.streakP.push(V((Math.random() - 0.5) * 14, Math.random() * 6 - 1, (Math.random() - 0.5) * 30));
    this.group.add(this.puffMesh, this.rocks, this.shards, this.streaks);
  }

  dust(p: Vector3, n: number, size: number, dir: Vector3, mat: Mat, col?: number, alpha = 0.62) {
    n = Math.max(1, Math.round(n * this.g.perf.particleScale));
    for (let i = 0; i < n; i++) {
      const e = { p: p.clone().add(V((Math.random() - 0.5) * size, Math.random() * size * 0.5, (Math.random() - 0.5) * size)), v: dir.clone().multiplyScalar(size * (0.5 + Math.random())).add(V((Math.random() - 0.5) * size * 0.9, Math.random() * size * 0.35, (Math.random() - 0.5) * size * 0.9)), age: 0, life: 1.1 + Math.random() * 0.9 + size * 0.42, r0: size * 0.5, r1: size * (1.5 + Math.random()), c: new Color(col ?? DUST[mat]), a: alpha };
      if (this.puffs.length < this.maxPuffs) this.puffs.push(e); else this.puffs[this.puffI++ % this.maxPuffs] = e;
    }
  }
  /** The wall of dust that rolls out of a collapse and hangs in the street for a while. */
  cloud(p: Vector3, r: number, mat: Mat) {
    const n = this.g.perf.tier ? 16 : 6; for (let i = 0; i < n; i++) { const a = (i / n) * 6.283 + Math.random() * 0.4, d = r * (0.3 + Math.random() * 0.5), out = 5 + Math.random() * r * 0.55; const e = { p: p.clone().add(V(Math.cos(a) * d, 1 + Math.random() * 3, Math.sin(a) * d)), v: V(Math.cos(a) * out, 0.8 + Math.random() * 2, Math.sin(a) * out), age: 0, life: 7 + Math.random() * 7, r0: r * 0.28, r1: r * (0.65 + Math.random() * 0.5), c: new Color(DUST[mat]).lerp(new Color(0xb9ab98), 0.5), a: 0.62 }; if (this.puffs.length < this.maxPuffs) this.puffs.push(e); else this.puffs[this.puffI++ % this.maxPuffs] = e; }
  }
  private bit(p: Vector3, v: Vector3, s: number, flat: number, glass: boolean, life: number) {
    const max = this.rocks.instanceMatrix.count;
    if (this.bits.length >= max) this.bits.shift();
    this.bits.push({ p, v, q: new Quaternion().random(), w: V((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14), s, life, flat, glass });
  }
  flame(p: Vector3, size: number) { this.dust(p, 1, size, V(0, 1.7, 0), 'metal', [0xffb347, 0xff7a1f, 0xff4a12, 0x3a3230][Math.floor(Math.random() * 3.4)], 0.9); }
  chips(p: Vector3, v: Vector3, n: number, size: number, mat: Mat, spread = 0.3) {
    n = Math.round(n * this.g.perf.particleScale);
    for (let i = 0; i < n; i++) this.bit(p.clone().add(V((Math.random() - 0.5) * spread, Math.random() * 0.1, (Math.random() - 0.5) * spread)), v.clone().multiplyScalar(0.6 + Math.random() * 0.6).add(V((Math.random() - 0.5) * 4, Math.random() * 2.5, (Math.random() - 0.5) * 4)), size * (0.6 + Math.random()), CHIP[mat], false, 4 + Math.random() * 5);
  }
  glass(c: Vector3, u: Vector3, v: Vector3, n: Vector3, w: number, h: number) {
    const k = Math.round(clamp(w * h * 3.4, 5, 22) * this.g.perf.particleScale);
    for (let i = 0; i < k; i++) this.bit(c.clone().addScaledVector(u, (Math.random() - 0.5) * w).addScaledVector(v, (Math.random() - 0.5) * h), n.clone().multiplyScalar(Math.random() * 3 - 0.8).add(V((Math.random() - 0.5) * 1.5, Math.random(), (Math.random() - 0.5) * 1.5)), 0.12 + Math.random() * 0.3, 0, true, 5 + Math.random() * 5);
  }
  ring(p: Vector3, r: number, dur: number) {
    const e = this.rings.reduce((a, b) => (b.t / b.dur > a.t / a.dur ? b : a));
    e.t = 0; e.dur = dur; e.r = r; e.m.position.copy(p).setY(p.y + 0.12); e.m.visible = true;
  }
  explosion(p: Vector3, r: number) {
    this.fire.push({ p: p.clone(), age: 0, r });
    for (let i = 0; i < 9; i++) this.dust(p, 1, r * 0.55, V((Math.random() - 0.5) * 1.2, 0.7, (Math.random() - 0.5) * 1.2), 'metal', i < 5 ? 0xff9a3c : 0x3a3532, 0.9);
    this.chips(p, V(0, 6, 0), 18, 0.12, 'metal', 1); this.ring(p, r * 1.6, 0.4);
  }
  /** Something enormous hits the water. */
  splash(p: Vector3, r: number) {
    for (let i = 0; i < 12; i++) { const a = (i / 12) * 6.283; this.dust(p.clone().add(V(Math.cos(a) * r * 0.5, 0, Math.sin(a) * r * 0.5)), 1, 1.6 + r * 0.25, V(Math.cos(a) * 0.5, 2.6, Math.sin(a) * 0.5), 'glass', 0xe8f2f6, 0.8); }
    this.ring(p, r * 2.4, 1.4);
  }
  jet(p: Vector3) { this.jets.push({ p: p.clone(), t: 25 }); }

  private m = new Matrix4(); private q = new Quaternion(); private sv = new Vector3(); private col = new Color();
  update(dt: number, raw: number) {
    for (let i = this.jets.length - 1; i >= 0; i--) { const j = this.jets[i]; j.t -= dt; if (Math.random() < dt * 22) this.dust(j.p.clone().setY(j.p.y + 0.4), 1, 0.55, V((Math.random() - 0.5) * 0.7, 9, (Math.random() - 0.5) * 0.7), 'glass', 0xdfeaf2, 0.55); if (j.t <= 0) this.jets.splice(i, 1); }
    let n = 0;
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const e = this.puffs[i]; e.age += dt;
      if (e.age >= e.life) { this.puffs.splice(i, 1); continue; }
    }
    // Back to front so soft edges blend
    const eye = this.g.player.eye;
    const order = this.puffs.map((e) => ({ e, d: e.p.distanceToSquared(eye) })).sort((a, b) => b.d - a.d);
    for (const { e } of order) {
      const k = e.age / e.life, drag = Math.exp(-2.4 * dt); e.v.multiplyScalar(drag); e.p.addScaledVector(e.v, dt); e.p.y += dt * 0.25;
      { const y = this.g.terrain.base(e.p.x, e.p.z) + 0.2; if (e.p.y < y) e.p.y = Math.max(y, -4.3); }
      const r = e.r0 + (e.r1 - e.r0) * Math.sqrt(k), near = clamp((e.p.distanceTo(eye) - r * 0.25) / 1.5, 0.12, 1);
      this.pData.setXYZW(n, e.p.x, e.p.y, e.p.z, r * 2);
      this.pCol.setXYZW(n, e.c.r, e.c.g, e.c.b, Math.min(1, k * 9) * (1 - k) * e.a * near); n++;
    }
    this.puffMesh.count = n; this.pData.needsUpdate = this.pCol.needsUpdate = true;
    let a = 0, b = 0;
    for (let i = this.bits.length - 1; i >= 0; i--) {
      const e = this.bits[i]; e.life -= dt;
      if (e.life <= 0) { this.bits.splice(i, 1); continue; }
      const fl = this.g.ground.heightAt(e.p.x, e.p.z) + 0.02;
      if (e.p.y > fl || e.v.y > 0) {
        e.v.y -= 13 * dt; e.p.addScaledVector(e.v, dt);
        if (e.p.y <= fl) { e.p.y = fl; e.v.multiplyScalar(0.35); e.v.y = Math.abs(e.v.y) > 0.6 ? Math.abs(e.v.y) : 0; e.w.multiplyScalar(0.4); if (!e.v.y && e.glass) { e.q.setFromAxisAngle(V(1, 0, 0), -Math.PI / 2 + 0.1); e.w.set(0, 0, 0); } }
        this.q.set(e.w.x * dt * 0.5, e.w.y * dt * 0.5, e.w.z * dt * 0.5, 1).normalize(); e.q.premultiply(this.q);
      }
      this.m.compose(e.p, e.q, this.sv.setScalar(e.s * Math.min(1, e.life * 2)));
      if (e.glass) this.shards.setMatrixAt(b++, this.m); else { this.rocks.setMatrixAt(a, this.m); this.rocks.setColorAt(a++, this.col.setHex(e.flat)); }
    }
    this.rocks.count = a; this.shards.count = b; this.rocks.instanceMatrix.needsUpdate = this.shards.instanceMatrix.needsUpdate = true; if (this.rocks.instanceColor) this.rocks.instanceColor.needsUpdate = true;
    for (const r of this.rings) if (r.m.visible) { r.t += dt; const k = r.t / r.dur; r.m.scale.setScalar(0.4 + r.r * Math.sqrt(Math.min(1, k))); (r.m.material as MeshBasicMaterial).opacity = Math.max(0, 0.5 * (1 - k)); if (k >= 1) r.m.visible = false; }
    // Wind lines pass the player at speed instead of moving the camera
    const p = this.g.player, v = p.vel.length();
    this.streaks.visible = v > 16;
    if (this.streaks.visible) {
      const d = p.vel.clone().divideScalar(v), rot = this.q.setFromUnitVectors(V(0, 0, 1), d).clone(), len = clamp(v * 0.09, 1, 4);
      this.streakP.forEach((s, i) => { s.z -= v * raw * 0.7; if (s.z < -15) { s.z += 30; s.x = (Math.random() < 0.5 ? -1 : 1) * (2.2 + Math.random() * 6); s.y = Math.random() * 6 - 2; } this.m.compose(s.clone().applyQuaternion(rot).add(p.eye), rot, this.sv.set(1, 1, len)); this.streaks.setMatrixAt(i, this.m); });
      this.streaks.instanceMatrix.needsUpdate = true; (this.streaks.material as MeshBasicMaterial).opacity = clamp((v - 16) / 60, 0, 0.28);
    }
  }
}
