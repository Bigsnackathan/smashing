import { BufferAttribute, BufferGeometry, Color, DoubleSide, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, Quaternion, Vector3, type Material } from 'three';
import type { Game } from '../core/Game';
import { Rng, UP, V } from '../core/util';
import { QuadMesh } from '../render/GeoWriter';
import { FILM, MIRROR, uPass } from '../render/Film';
import { cityMaterial } from '../render/CityMaterial';
import { L, type Surfaces } from '../render/TextureLab';
import { HALF } from './CityGenerator';
import { cityRect, plateAt } from '../world/Atlas';

/** Static city rendering plus ambient life that is not a person or a car: sea, skyline, birds, random events. */
export class CitySystem {
  readonly meshes: Mesh[] = []; /** What streets and walls are made of. */ readonly mat: Material; /** The shore around the first city, and how many of its quads are ground. */ readonly rim: QuadMesh; readonly rims: number;
  private birds: InstancedMesh; private flock: { p: Vector3; v: Vector3; home: Vector3; scared: number; ph: number }[] = []; private eventT = 35; private t = { value: 0 };
  constructor(private g: Game, tex: Surfaces) {
    const { scene } = g.render, mat = (this.mat = cityMaterial(tex, null));
    for (const q of g.chunks) { if (!q.quads) continue; const m = q.attach(new Mesh(q.build(), mat), () => uPass[0] > 0); m.castShadow = m.receiveShadow = true; m.matrixAutoUpdate = false; scene.add(m); this.meshes.push(m); }
    g.render.say = () => g.bus.emit('toast', { text: 'ONE MOMENT', sub: 'The picture is being painted again' });
    // Shore, sea and a far skyline so the island sits in a world
    const far = new QuadMesh(), r = new Rng(8), E = HALF + 7, S = HALF + 30, c: [number, number, number] = [0.9, 0.9, 0.9];
    for (const [x0, z0, x1, z1] of [[-S, -S, S, -E], [-S, E, S, S], [-S, -E, -E, E], [E, -E, S, E]]) for (let x = x0; x < x1 - 1; x += 30) for (let z = z0; z < z1 - 1; z += 30) { const X = Math.min(x1, x + 30), Z = Math.min(z1, z + 30); far.quad(V(x, -0.02, Z), V(1, 0, 0), V(0, 0, -1), UP, X - x, Z - z, [(x - x0) / 8, (z1 - Z) / 8, (X - x0) / 8, (z1 - z) / 8], L.CONCRETE, c); }
    this.rim = far; this.rims = far.quads;
    for (const [n, u] of [[V(0, 0, 1), V(1, 0, 0)], [V(1, 0, 0), V(0, 0, -1)], [V(0, 0, -1), V(-1, 0, 0)], [V(-1, 0, 0), V(0, 0, 1)]]) far.quad(n.clone().multiplyScalar(S).addScaledVector(u, -S).setY(-6), u, UP, n, S * 2, 6, [0, 0, S / 4, 1], L.CONCRETE, [0.6, 0.6, 0.6]);
    const fm = new Mesh(far.build(), mat); fm.matrixAutoUpdate = false; scene.add(fm);
    const water = new MeshStandardMaterial({ color: 0x1d4650, roughness: 0.12, metalness: 0.25 });
    water.onBeforeCompile = (s) => {
      s.uniforms.uT = this.t; Object.assign(s.uniforms, { uMirror: FILM.uMirror, uMirrorM: FILM.uMirrorM, tMirror: FILM.tMirror }); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vSea;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvSea = position;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nuniform float uT; varying vec3 vSea; vec3 seaN; ${MIRROR} vec2 wv(vec2 p, vec2 d, float f, float s, float a){ return d * cos(dot(p, d) * f + uT * s) * a; }`)
        .replace('#include <normal_fragment_maps>', `float sd = length(vViewPosition); vec2 sp = vSea.xz + 2.0 * sin(vSea.zx * 0.13 + uT * 0.3);
          vec2 g = wv(sp, vec2(0.8, 0.6), 0.35, 1.1, 0.045) + wv(sp, vec2(-0.5, 0.86), 0.62, 1.5, 0.045) + wv(sp, vec2(0.97, -0.24), 1.3, 2.1, 0.05) * exp(-sd * 0.006) + wv(sp, vec2(-0.7, -0.7), 2.9, 3.0, 0.06) * exp(-sd * 0.02) + wv(sp, vec2(0.2, 0.98), 5.3, 4.2, 0.05) * exp(-sd * 0.05);
          seaN = normalize(vec3(-g.x, 1.0, -g.y)); normal = normalize(normal + (viewMatrix * vec4(-g.x, 0.0, -g.y, 0.0)).xyz / length(viewMatrix[0].xyz) * mix(1.0, 0.2, smoothstep(40.0, 500.0, sd)));`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.1, 0.34, smoothstep(60.0, 900.0, length(vViewPosition)));')
        .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
          if (uMirror.x > 0.5 && uMirror.y < -4.0) { vec4 mr = mirrored(cameraPosition + vFogRay, normalize(vec3(seaN.x * 0.35, 1.0, seaN.z * 0.35)), roughnessFactor * 0.8); radiance = mix(radiance, mr.rgb, mr.a); }`);
    };
    const sea = new Mesh(new PlaneGeometry(26000, 26000).rotateX(-Math.PI / 2), water); sea.position.y = -4.5; sea.matrixAutoUpdate = false; sea.updateMatrix(); sea.userData.level = true; scene.add(sea);
    const bg = new BufferGeometry(); bg.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, -0.18, 0, 0, 0.16, 0.42, 0.06, 0.05, 0, 0, 0.16, 0, 0, -0.18, -0.42, 0.06, 0.05]), 3));
    this.birds = new InstancedMesh(bg, new MeshBasicMaterial({ color: new Color(0x2e2f33), side: DoubleSide }), 40); this.birds.frustumCulled = false; scene.add(this.birds);
    const spots = [g.blockCenter(6, 7), g.blockCenter(5, 6), g.blockCenter(2, 4), g.blockCenter(9, 10)];
    for (let i = 0; i < 40; i++) { const s = spots[i % 4]; const h = V(s.x + r.range(-14, 14), 0, s.z + r.range(-14, 14)); this.flock.push({ p: h.clone(), v: V(), home: h, scared: 0, ph: r.range(0, 6) }); }
    g.bus.on('shock', (e) => { for (const b of this.flock) if (b.p.distanceTo(e.p) < 60) b.scared = 9; });
    const flush = (p: Vector3, r: number) => { for (const b of this.flock) if (b.scared < 5 && b.p.distanceTo(p) < r) b.scared = 6 + Math.random() * 3; };
    g.bus.on('collapse', (e) => flush(e.p, 130)); g.bus.on('explosion', (e) => flush(e.p, 90)); g.bus.on('strain', (e) => flush(e.p, 45)); g.bus.on('impact', (e) => { if (e.energy > 20000) flush(e.p, 40); }); g.bus.on('footstep', (e) => { if (e.stage > 1.2) flush(e.p, 6 + e.speed * 0.6); });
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
    if (this.eventT < 0) { this.eventT = 50 + Math.random() * 40; if (!plateAt(P.x, P.z)) return; Math.random() < 0.5 && !this.g.response.peaceful ? this.mugging() : this.runaway(); }
  }
  mugging() {
    const { combat, player } = this.g, a = Math.random() * 6.28, s = this.g.streetSpot(player.pos.x + Math.cos(a) * 45, player.pos.z + Math.sin(a) * 45);
    if (combat.hostiles.length > combat.maxEnemies - 3) return;
    const v = combat.spawn('civilian', s.x, s.z); v.go('idle'); for (const k of [-1, 0, 1]) combat.spawn(k ? 'thug' : 'runner', s.x + 1.6 * k, s.z + 1.7);
    this.g.bus.emit('toast', { text: 'ROBBERY NEARBY', sub: 'Follow the beacon if you want to step in' }); this.g.hud.ping(s, 25);
  }
  /** A bus with no brakes heads down the road you are closest to. */
  runaway() { if (this.g.challenges?.active) return;
    const p = this.g.player.pos, c = plateAt(p.x, p.z); if (!c) return; const e = cityRect(c, -8), z = Math.max(e.z0 + 8, Math.min(e.z1 - 8, Math.round((p.z + HALF) / 60) * 60 - HALF)), x = Math.max(e.x0, Math.min(e.x1, p.x + 95)), bus = this.g.props.spawn('bus', x, 0, z + 2.4, Math.PI / 2, 9);
    const b = this.g.props.loosen(bus); b.setLinvel({ x: -23, y: 0, z: 0 }, true); b.collider(0).setFriction(0.02); bus.thrownByPlayer = false;
    this.g.bus.emit('toast', { text: 'RUNAWAY BUS', sub: 'Stop it with your hands. Or do not.' }); this.g.hud.ping(bus.pos, 14);
  }
}
