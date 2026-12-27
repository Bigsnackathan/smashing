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
  private birds: InstancedMesh; private flock: { p: Vector3; v: Vector3; home: Vector3; scared: number; ph: number }[] = []; private eventT = 35;
  constructor(private g: Game, tex: Texture) {
    const { scene } = g.render, mat = cityMaterial(tex, null);
    for (const q of g.chunks) { if (!q.quads) continue; const m = new Mesh(q.build(), mat); m.castShadow = m.receiveShadow = true; m.matrixAutoUpdate = false; scene.add(m); }
    // Shore, sea and a far skyline so the island sits in a world
    const far = new QuadMesh(), r = new Rng(8), E = HALF + 7, S = HALF + 30, c: [number, number, number] = [0.9, 0.9, 0.9];
    for (const [x0, z0, x1, z1] of [[-S, -S, S, -E], [-S, E, S, S], [-S, -E, -E, E], [E, -E, S, E]]) far.quad(V(x0, -0.02, z1), V(1, 0, 0), V(0, 0, -1), UP, x1 - x0, z1 - z0, [0, 0, (x1 - x0) / 8, (z1 - z0) / 8], L.CONCRETE, c);
    for (const [n, u] of [[V(0, 0, 1), V(1, 0, 0)], [V(1, 0, 0), V(0, 0, -1)], [V(0, 0, -1), V(-1, 0, 0)], [V(-1, 0, 0), V(0, 0, 1)]]) far.quad(n.clone().multiplyScalar(S).addScaledVector(u, -S).setY(-6), u, UP, n, S * 2, 6, [0, 0, S / 4, 1], L.CONCRETE, [0.6, 0.6, 0.6]);
    for (let i = 0; i < 150; i++) { const a = (i / 150) * 6.283 + r.range(-0.02, 0.02), d = r.range(780, 1050), h = r.range(20, 60) + (Math.sin(a * 3) > 0.3 ? r.range(30, 130) : 0), w = r.range(22, 48); far.box(Math.cos(a) * d, -6, Math.sin(a) * d, w, h, w, r.pick([L.OFFICE, L.CURTAIN_DARK, L.STONE_WIN, L.CURTAIN]), [0.8, 0.82, 0.88], 0.25); }
    const fm = new Mesh(far.build(), mat); fm.matrixAutoUpdate = false; scene.add(fm);
    const sea = new Mesh(new PlaneGeometry(3000, 3000).rotateX(-Math.PI / 2), new MeshStandardMaterial({ color: 0x27424c, roughness: 0.22, metalness: 0.35 })); sea.position.y = -4.5; sea.matrixAutoUpdate = false; sea.updateMatrix(); scene.add(sea);
    const bg = new BufferGeometry(); bg.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, -0.18, 0, 0, 0.16, 0.42, 0.06, 0.05, 0, 0, 0.16, 0, 0, -0.18, -0.42, 0.06, 0.05]), 3));
    this.birds = new InstancedMesh(bg, new MeshBasicMaterial({ color: new Color(0x2e2f33), side: DoubleSide }), 40); this.birds.frustumCulled = false; scene.add(this.birds);
    const spots = [g.blockCenter(6, 7), g.blockCenter(5, 6), g.blockCenter(2, 4), g.blockCenter(9, 10)];
    for (let i = 0; i < 40; i++) { const s = spots[i % 4]; const h = V(s.x + r.range(-14, 14), 0, s.z + r.range(-14, 14)); this.flock.push({ p: h.clone(), v: V(), home: h, scared: 0, ph: r.range(0, 6) }); }
    g.bus.on('shock', (e) => { for (const b of this.flock) if (b.p.distanceTo(e.p) < 60) b.scared = 9; });
  }
  private m = new Matrix4(); private q = new Quaternion(); private one = V(1, 1, 1);
  update(dt: number) {
    const P = this.g.player.pos;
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
    if (this.eventT < 0) { this.eventT = 50 + Math.random() * 40; Math.random() < 0.5 ? this.mugging() : this.runaway(); }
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
