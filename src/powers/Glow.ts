import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh, Mesh, PlaneGeometry, ShaderMaterial, Vector3 } from 'three';
import { V } from '../core/util';

interface Mote { p: Vector3; v: Vector3; age: number; life: number; r0: number; r1: number; a: Color; b: Color; drag: number; rise: number; k: number }
interface Bolt { a: Vector3; b: Vector3; t: number; life: number; w: number; col: Color; jag: number; seed: number }

/** Light that moves: flames, sparks and plasma as billboards, and jagged ribbons for lightning. Two draw calls in all. */
export class Glow {
  readonly group = new Group(); private motes: Mote[] = []; private bolts: Bolt[] = []; private mesh: InstancedMesh; private pos: InstancedBufferAttribute; private col: InstancedBufferAttribute; private next = 0;
  private rib: Mesh; private rp: Float32Array; private rc: Float32Array; private readonly quads: number; private tick = 0; private seed = 1;
  constructor(readonly max: number) {
    const g = new PlaneGeometry(1, 1); this.pos = new InstancedBufferAttribute(new Float32Array(max * 4), 4); this.col = new InstancedBufferAttribute(new Float32Array(max * 4), 4); this.pos.setUsage(DynamicDrawUsage); this.col.setUsage(DynamicDrawUsage); g.setAttribute('iPos', this.pos); g.setAttribute('iCol', this.col);
    this.mesh = new InstancedMesh(g, new ShaderMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending,
      vertexShader: `attribute vec4 iPos, iCol; varying vec2 u; varying vec4 c; void main(){ u = uv*2.0-1.0; c = iCol; vec3 o = iPos.xyz, f = normalize(cameraPosition-o), r = normalize(cross(vec3(0.0,1.0,0.0),f)+1e-4), k = cross(f,r); float a = o.x*2.3+o.z*3.1; vec2 q = mat2(cos(a),-sin(a),sin(a),cos(a))*position.xy; gl_Position = projectionMatrix*viewMatrix*vec4(o+(r*q.x+k*q.y)*iPos.w,1.0); }`,
      fragmentShader: `varying vec2 u; varying vec4 c; void main(){ float d = dot(u,u); if (d > 1.0) discard; float s = c.a*9.0;
        if (HDR) { // tongues rather than balls: the edge is pulled about, thin parts keep their colour and only the heart runs hot
          vec2 q = u + 0.26*vec2(sin(u.y*4.3+s), cos(u.x*3.7-s*1.3)) + 0.13*vec2(sin(u.y*9.7-s*2.1), cos(u.x*8.9+s*1.7)); float a = pow(max(0.0,1.0-dot(q,q)),1.4)*(1.0-d)*min(1.0,c.a); gl_FragColor = vec4(c.rgb*(a*1.5 + a*a*a*6.0) + dot(c.rgb,vec3(0.33))*a*a*a*a*1.6, 1.0); return; }
        float n = 0.72+0.28*sin(u.x*7.0+c.a*21.0)*sin(u.y*6.0-c.a*17.0); float a = pow(1.0-d,1.7)*n*min(1.0,c.a); gl_FragColor = vec4(c.rgb*a*1.5, a); }` }), max);
    this.mesh.count = 0; this.mesh.frustumCulled = false; this.mesh.renderOrder = 7;
    this.quads = max * 2; this.rp = new Float32Array(this.quads * 12); this.rc = new Float32Array(this.quads * 16); const b = new BufferGeometry(), ix = new Uint32Array(this.quads * 6), s = new Float32Array(this.quads * 4);
    for (let i = 0; i < this.quads; i++) { ix.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6); s.set([-1, 1, 1, -1], i * 4); }
    b.setAttribute('position', new BufferAttribute(this.rp, 3).setUsage(DynamicDrawUsage)); b.setAttribute('aCol', new BufferAttribute(this.rc, 4).setUsage(DynamicDrawUsage)); b.setAttribute('aS', new BufferAttribute(s, 1)); b.setIndex(new BufferAttribute(ix, 1)); b.setDrawRange(0, 0);
    this.rib = new Mesh(b, new ShaderMaterial({ transparent: true, depthWrite: false, side: DoubleSide, premultipliedAlpha: true, vertexShader: 'attribute vec4 aCol; attribute float aS; varying vec4 c; varying float s; void main(){ c = aCol; s = aS; gl_Position = projectionMatrix*viewMatrix*vec4(position,1.0); }', fragmentShader: 'varying vec4 c; varying float s; void main(){ float d = abs(s), core = smoothstep(0.34,0.1,d), halo = pow(1.0-d,1.6)*0.7; gl_FragColor = HDR ? vec4((mix(c.rgb,vec3(1.0),core*0.75)*core*16.0 + c.rgb*halo*2.6)*c.a, core*0.9*c.a) : vec4((mix(c.rgb,vec3(1.0),core*0.9)*core + c.rgb*c.rgb*halo)*c.a, (core*0.9 + halo*0.45)*c.a); }' }));
    this.rib.frustumCulled = false; this.rib.renderOrder = 8; this.group.add(this.mesh, this.rib);
  }
  mote(p: Vector3, v: Vector3, r0: number, r1: number, life: number, a: number | Color, b: number | Color, rise = 0, drag = 1.5, k = 1) {
    const m: Mote = { p: p.clone(), v: v.clone(), age: 0, life, r0, r1, a: new Color(a), b: new Color(b), drag, rise, k }; if (this.motes.length < this.max) this.motes.push(m); else this.motes[this.next++ % this.max] = m;
  }
  /** A tongue of flame drifting up. */
  flame(p: Vector3, size: number, v?: Vector3) { const h = Math.random(); this.mote(p, (v ?? V()).clone().add(V((Math.random() - 0.5) * size, Math.random() * size, (Math.random() - 0.5) * size)), size * (0.5 + h * 0.4), size * 0.25, 0.35 + Math.random() * 0.4, h < 0.5 ? 0xffc65a : 0xff8a2a, 0x8a1404, 3.2 * size + 1.2); }
  burst(p: Vector3, n: number, speed: number, size: number, life: number, a: number, b: number, rise = 0) { for (let i = 0; i < n; i++) { const d = V(Math.random() - 0.5, Math.random() - 0.35, Math.random() - 0.5).normalize(); this.mote(p, d.multiplyScalar(speed * (0.35 + Math.random() * 0.65)), size * (0.6 + Math.random() * 0.6), size * 0.15, life * (0.6 + Math.random() * 0.6), a, b, rise); } }
  bolt(a: Vector3, b: Vector3, w: number, col: number, life = 0.12, jag = 0.12) { if (this.bolts.length > 40) this.bolts.shift(); this.bolts.push({ a: a.clone(), b: b.clone(), t: 0, life, w, col: new Color(col), jag, seed: this.seed++ * 17.13 }); }
  update(dt: number, raw: number, eye: Vector3) {
    let n = 0; for (let i = this.motes.length - 1; i >= 0; i--) { const m = this.motes[i]; if ((m.age += dt) >= m.life) { this.motes[i] = this.motes[this.motes.length - 1]; this.motes.pop(); } }
    for (const m of this.motes) { const k = m.age / m.life, f = Math.exp(-m.drag * dt); m.v.multiplyScalar(f); m.v.y += m.rise * dt; m.p.addScaledVector(m.v, dt); this.pos.setXYZW(n, m.p.x, m.p.y, m.p.z, (m.r0 + (m.r1 - m.r0) * k) * 2); this.col.setXYZW(n, m.a.r + (m.b.r - m.a.r) * k, m.a.g + (m.b.g - m.a.g) * k, m.a.b + (m.b.b - m.a.b) * k, m.k * (1 - k * k)); n++; }
    this.mesh.count = n; this.mesh.visible = n > 0; this.pos.needsUpdate = this.col.needsUpdate = n > 0; this.tick += raw; let q = 0;
    for (let i = this.bolts.length - 1; i >= 0; i--) if ((this.bolts[i].t += raw) > this.bolts[i].life) this.bolts.splice(i, 1);
    const flick = Math.floor(this.tick * 28);
    for (const b of this.bolts) q = this.ribbon(b.a, b.b, b.w, b.col, 1 - b.t / b.life, b.jag, b.seed + flick * 3.7, q, eye, 2);
    const g = this.rib.geometry; g.setDrawRange(0, q * 6); this.rib.visible = q > 0; if (q) { g.attributes.position.needsUpdate = g.attributes.aCol.needsUpdate = true; }
  }
  private ribbon(a: Vector3, b: Vector3, w: number, col: Color, al: number, jag: number, seed: number, q: number, eye: Vector3, depth: number): number {
    const d = b.clone().sub(a), L = d.length(); if (L < 0.01) return q; const n = Math.min(14, Math.max(2, Math.round(3 + L * 0.4))), u = d.clone().cross(V(0.31, 1, 0.17)).normalize(), v = u.clone().cross(d).normalize(), h = (i: number) => { const x = Math.sin(seed + i * 12.9898) * 43758.5453; return (x - Math.floor(x)) * 2 - 1; };
    let p = a.clone(), side = d.clone().cross(eye.clone().sub(a)).normalize(), pw = w;
    for (let i = 1; i <= n && q < this.quads; i++) {
      const k = i / n, amp = jag * Math.min(L, 12) * Math.sin(k * Math.PI), c = a.clone().addScaledVector(d, k).addScaledVector(u, h(i) * amp).addScaledVector(v, h(i + 40) * amp), s2 = c.clone().sub(p).cross(eye.clone().sub(c)).normalize(), nw = w * (0.75 + 0.35 * Math.abs(h(i + 80)));
      const o = q * 12, P = this.rp; P[o] = p.x - side.x * pw; P[o + 1] = p.y - side.y * pw; P[o + 2] = p.z - side.z * pw; P[o + 3] = p.x + side.x * pw; P[o + 4] = p.y + side.y * pw; P[o + 5] = p.z + side.z * pw; P[o + 6] = c.x + s2.x * nw; P[o + 7] = c.y + s2.y * nw; P[o + 8] = c.z + s2.z * nw; P[o + 9] = c.x - s2.x * nw; P[o + 10] = c.y - s2.y * nw; P[o + 11] = c.z - s2.z * nw;
      for (let j = 0; j < 4; j++) this.rc.set([col.r, col.g, col.b, al], q * 16 + j * 4); q++;
      if (depth > 0 && jag > 0.05 && L > 3 && h(i + 120) > 0.55) q = this.ribbon(c, c.clone().addScaledVector(d, 0.16 * Math.abs(h(i + 9))).addScaledVector(u, h(i + 3) * L * 0.12).addScaledVector(v, h(i + 5) * L * 0.12), w * 0.45, col, al * 0.7, jag * 1.2, seed + i, q, eye, depth - 1);
      p = c; side = s2; pw = nw;
    }
    return q;
  }
}
