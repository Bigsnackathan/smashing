import { BufferAttribute, BufferGeometry, Color, DoubleSide, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, Quaternion, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { Rng, UP, V } from '../core/util';
import { QuadMesh } from '../render/GeoWriter';
import { cityMaterial } from '../render/CityMaterial';
import { L } from '../render/TextureLab';
import { HALF } from './CityGenerator';
import type { Texture } from 'three';

/** Static city rendering plus ambient life that is not a person or a car: sea, skyline, birds, random events. */
export class CitySystem {
  private birds: InstancedMesh; private flock: { p: Vector3; v: Vector3; home: Vector3; scared: number; ph: number }[] = []; private eventT = 35; private t = { value: 0 };
  constructor(private g: Game, tex: Texture) {
    const { scene } = g.render, mat = cityMaterial(tex, null, g.perf.tier > 0);
    for (const q of g.chunks) { if (!q.quads) continue; const m = new Mesh(q.build(), mat); m.castShadow = m.receiveShadow = true; m.matrixAutoUpdate = false; scene.add(m); }
    // Shore, sea and a far skyline so the island sits in a world
    const far = new QuadMesh(), r = new Rng(8), E = HALF + 7, S = HALF + 30, c: [number, number, number] = [0.9, 0.9, 0.9];
    for (const [x0, z0, x1, z1] of [[-S, -S, S, -E], [-S, E, S, S], [-S, -E, -E, E], [E, -E, S, E]]) far.quad(V(x0, -0.02, z1), V(1, 0, 0), V(0, 0, -1), UP, x1 - x0, z1 - z0, [0, 0, (x1 - x0) / 8, (z1 - z0) / 8], L.CONCRETE, c);
    for (const [n, u] of [[V(0, 0, 1), V(1, 0, 0)], [V(1, 0, 0), V(0, 0, -1)], [V(0, 0, -1), V(-1, 0, 0)], [V(-1, 0, 0), V(0, 0, 1)]]) far.quad(n.clone().multiplyScalar(S).addScaledVector(u, -S).setY(-6), u, UP, n, S * 2, 6, [0, 0, S / 4, 1], L.CONCRETE, [0.6, 0.6, 0.6]);
    // Haze-blue shapes across the water to the south; red buttes and wooded ridges close the other horizons
    for (let i = 0; i < 90; i++) { const a = 0.62 + (i / 90) * 1.9, d = r.range(1050, 1350), h = r.range(18, 55) + (Math.sin(a * 7) > 0.4 ? r.range(30, 130) : 0), w = r.range(24, 50); far.box(Math.cos(a) * d, -6, Math.sin(a) * d, w, h, w, r.pick([L.OFFICE, L.CURTAIN_DARK, L.STONE_WIN, L.CURTAIN]), [0.8, 0.82, 0.88], 0.25); }
    const ridge = (ax: number, az: number, bx: number, bz: number, n: number, nx: number, nz: number, h0: number, h1: number, layer: number, tint: [number, number, number], mesa: boolean) => {
      const col = (i: number) => { const t = i / n, w = (k: number, s: number) => Math.sin(t * k + s) * 0.5 + 0.5; let h = w(9, 1) * 0.45 + w(23, 2) * 0.3 + w(61, 4) * 0.25; if (mesa) h = h > 0.5 ? 0.75 + h * 0.25 : h * 0.55; const H = h0 + (h1 - h0) * h, x = ax + (bx - ax) * t + Math.sin(i * 2.1) * 9, z = az + (bz - az) * t + Math.cos(i * 1.7) * 9; return [V(x, -12, z), V(x + nx * H * 0.55, H * 0.42, z + nz * H * 0.55), V(x + nx * H * (mesa ? 0.72 : 1.5), H, z + nz * H * (mesa ? 0.72 : 1.5)), V(x + nx * (H * 1.5 + 160), H * 0.9, z + nz * (H * 1.5 + 160))]; };
      for (let i = 0; i < n; i++) { const p = col(i), q = col(i + 1); for (let k = 0; k < 3; k++) { const P = [q[k], p[k], p[k + 1], q[k + 1]], N = P[1].clone().sub(P[0]).cross(P[2].clone().sub(P[0])).normalize(); if (N.y < 0) { P.reverse(); N.negate(); } far.free(P, [N, N, N, N], P.flatMap((v) => [(v.x + v.z) / 60, v.y / 42]), layer, tint); } }
    };
    ridge(1190, -720, 1190, 560, 52, 1, 0, 60, 190, L.REDROCK, [1, 0.94, 0.9], true); ridge(1300, -1300, 430, -1480, 30, 0.2, -1, 40, 120, L.LITTER, [0.42, 0.56, 0.4], false); ridge(520, -1440, -760, -1440, 46, 0, -1, 70, 170, L.LITTER, [0.42, 0.56, 0.4], false); ridge(-800, -1000, -800, 420, 40, -1, 0, 25, 90, L.GRASS, [0.7, 0.72, 0.5], false);
    const fm = new Mesh(far.build(), mat); fm.matrixAutoUpdate = false; scene.add(fm);
    const water = new MeshStandardMaterial({ color: 0x1d4650, roughness: 0.12, metalness: 0.25 });
    water.onBeforeCompile = (s) => {
      s.uniforms.uT = this.t; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vSea;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvSea = position;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uT; varying vec3 vSea; vec2 wv(vec2 p, vec2 d, float f, float s, float a){ return d * cos(dot(p, d) * f + uT * s) * a; }')
        .replace('#include <normal_fragment_maps>', `float sd = length(vViewPosition); vec2 sp = vSea.xz + 2.0 * sin(vSea.zx * 0.13 + uT * 0.3);
          vec2 g = wv(sp, vec2(0.8, 0.6), 0.35, 1.1, 0.045) + wv(sp, vec2(-0.5, 0.86), 0.62, 1.5, 0.045) + wv(sp, vec2(0.97, -0.24), 1.3, 2.1, 0.05) * exp(-sd * 0.006) + wv(sp, vec2(-0.7, -0.7), 2.9, 3.0, 0.06) * exp(-sd * 0.02) + wv(sp, vec2(0.2, 0.98), 5.3, 4.2, 0.05) * exp(-sd * 0.05);
          normal = normalize(normal + (viewMatrix * vec4(-g.x, 0.0, -g.y, 0.0)).xyz / length(viewMatrix[0].xyz) * mix(1.0, 0.2, smoothstep(40.0, 500.0, sd)));`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.1, 0.34, smoothstep(60.0, 900.0, length(vViewPosition)));');
    };
    const sea = new Mesh(new PlaneGeometry(5000, 5000).rotateX(-Math.PI / 2), water); sea.position.y = -4.5; sea.matrixAutoUpdate = false; sea.updateMatrix(); scene.add(sea);
    const bg = new BufferGeometry(); bg.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, -0.18, 0, 0, 0.16, 0.42, 0.06, 0.05, 0, 0, 0.16, 0, 0, -0.18, -0.42, 0.06, 0.05]), 3));
    this.birds = new InstancedMesh(bg, new MeshBasicMaterial({ color: new Color(0x2e2f33), side: DoubleSide }), 40); this.birds.frustumCulled = false; scene.add(this.birds);
    const spots = [g.blockCenter(6, 7), g.blockCenter(5, 6), g.blockCenter(2, 4), g.blockCenter(9, 10)];
    for (let i = 0; i < 40; i++) { const s = spots[i % 4]; const h = V(s.x + r.range(-14, 14), 0, s.z + r.range(-14, 14)); this.flock.push({ p: h.clone(), v: V(), home: h, scared: 0, ph: r.range(0, 6) }); }
    g.bus.on('shock', (e) => { for (const b of this.flock) if (b.p.distanceTo(e.p) < 60) b.scared = 9; });
  }
  private m = new Matrix4(); private q = new Quaternion(); private one = V(1, 1, 1);
  update(dt: number) {
    const P = this.g.player.pos; this.t.value += dt;
    this.flock.forEach((b, i) => {
      if (b.p.distanceTo(P) < 7) b.scared = 8;
      b.scared -= dt; b.ph += dt * (b.p.y > 0.1 ? 13 : 2);
      if (b.scared > 0) { const a = i * 0.7 + b.ph * 0.05; b.v.lerp(V(Math.cos(a) * 9, b.p.y < 24 ? 6 : 0, Math.sin(a) * 9), dt * 1.8); b.p.addScaledVector(b.v, dt); }
      else if (b.p.y > 0.06) { const t = b.home.clone().sub(b.p); b.v.lerp(t.clampLength(0, 8), dt * 2); b.p.addScaledVector(b.v, dt); if (b.p.y < 0.08) b.p.y = 0.05; } else { b.p.y = 0.05; b.v.set(Math.sin(b.ph * 0.3) * 0.2, 0, Math.cos(b.ph * 0.23) * 0.2); b.p.addScaledVector(b.v, dt); }
      const flap = b.p.y > 0.1 ? Math.sin(b.ph) * 4 : -1.2; this.q.setFromAxisAngle(UP, Math.atan2(-b.v.x, -b.v.z)); const w = b.p.y > 0.1 ? 0.62 : 0.24; this.one.set(w, 0.5 + flap, 0.62); this.birds.setMatrixAt(i, this.m.compose(V(b.p.x, b.p.y + 0.12, b.p.z), this.q, this.one));
    });
    this.birds.instanceMatrix.needsUpdate = true;
    // Unscripted moments
    this.eventT -= dt;
    if (this.eventT < 0) { this.eventT = 50 + Math.random() * 40; Math.random() < 0.5 && !this.g.response.peaceful ? this.mugging() : this.runaway(); }
  }
  mugging() {
    const { combat, player } = this.g, a = Math.random() * 6.28, s = this.g.streetSpot(player.pos.x + Math.cos(a) * 45, player.pos.z + Math.sin(a) * 45);
    if (combat.hostiles.length > combat.maxEnemies - 3) return;
    const v = combat.spawn('civilian', s.x, s.z); v.go('idle'); for (const k of [-1, 0, 1]) combat.spawn(k ? 'thug' : 'runner', s.x + 1.6 * k, s.z + 1.7);
    this.g.bus.emit('toast', { text: 'ROBBERY NEARBY', sub: 'Follow the beacon if you want to step in' }); this.g.hud.ping(s, 25);
  }
  /** A bus with no brakes heads down the road you are closest to. */
  runaway() {
    const p = this.g.player.pos, z = Math.round((p.z + HALF) / 60) * 60 - HALF, x = Math.max(-HALF + 8, Math.min(HALF - 8, p.x + 95)), bus = this.g.props.spawn('bus', x, 0, z + 2.4, Math.PI / 2, 9);
    const b = this.g.props.loosen(bus); b.setLinvel({ x: -23, y: 0, z: 0 }, true); b.collider(0).setFriction(0.02); bus.thrownByPlayer = false;
    this.g.bus.emit('toast', { text: 'RUNAWAY BUS', sub: 'Stop it with your hands. Or do not.' }); this.g.hud.ping(bus.pos, 14);
  }
}
