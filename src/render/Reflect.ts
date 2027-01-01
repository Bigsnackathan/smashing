import { InstancedMesh, Matrix4, PerspectiveCamera, Plane, Quaternion, Vector3, Vector4, type Material, type Mesh, type SkinnedMesh, type Scene, type ShaderMaterial, type WebGLRenderer, type WebGLRenderTarget, LinearMipmapLinearFilter } from 'three';
import { FILM, OCT, uMirror, uMirrorM, uPass, uProbe } from './Film';
import { ROUND, around, type Block } from './Horizon';
import { Blit, SEEN, SELF, light, pass } from './Pipeline';

const FACES: [number, number, number, number, number, number][] = [[1, 0, 0, 0, 1, 0], [-1, 0, 0, 0, 1, 0], [0, 1, 0, 0, 0, 1], [0, -1, 0, 0, 0, -1], [0, 0, 1, 0, 1, 0], [0, 0, -1, 0, 1, 0]];
/** Side of the square one whole view of the surroundings is folded onto. */
const ALL = 256;
/**
 * Reflections of the world as it really is right now.
 * The mirror draws the scene once more from below a level surface: wet streets, the sea, a polished floor. It also keeps how far
 * away everything in it is, so that each eye can look up its own correct reflection in one shared picture.
 * The probe looks round in all directions, one sixth at a time, and gives glass, paint and metal a real street to reflect.
 */
export class Reflect {
  private flat: WebGLRenderTarget; private cam = new PerspectiveCamera(90, 1, 0.1, 7000); private blit: Blit; private plane = new Plane(); private clip = new Vector4(); private q = new Vector4(); private m = new Matrix4();
  private face: WebGLRenderTarget; private all: WebGLRenderTarget[]; private fold: ShaderMaterial; private side = 6; private from = new Vector3(); private last = new Vector3(1e9, 0, 0); private age = 0; private at = 0; private look = new PerspectiveCamera(90, 1, 0.3, 7000); private n = 0; private sorted = 0; private mood = '';
  /** Level of the surface that mirrors, or null for none. */ level: number | null = null; mirrorOn = true; probeOn = true; /** Reflections are drawn only every so many turns when drawing is too slow. */ every = 1; private turns = 0; /** Something costly is on screen for a moment: the probe can wait. */ wait = false;
  constructor(private r: WebGLRenderer, private scene: Scene, private small: boolean) {
    this.blit = new Blit(r); this.flat = light(small ? 704 : 1280, small ? 448 : 800, { depthBuffer: true, generateMipmaps: true, minFilter: LinearMipmapLinearFilter }); this.face = light(128, 128, { depthBuffer: true }); this.all = [0, 1].map(() => light(ALL, ALL, { generateMipmaps: true, minFilter: LinearMipmapLinearFilter }));
    this.fold = pass(`varying vec2 v; uniform sampler2D map; uniform mat4 vp; ${OCT} void main(){ vec3 d = deocta(v); vec4 p = vp * vec4(d, 1.0); if (p.w <= 0.0) discard; vec2 q = p.xy / p.w; if (max(abs(q.x), abs(q.y)) > 1.0) discard; gl_FragColor = vec4(min(texture2D(map, q * 0.5 + 0.5).rgb, vec3(24.0)), 1.0); }`, { map: { value: this.face.texture }, vp: { value: new Matrix4() } });
    FILM.tMirror.value = this.flat.texture; FILM.tProbeA.value = FILM.tProbeB.value = this.all[0].texture; for (const c of [this.cam, this.look]) { c.layers.set(SEEN); c.matrixAutoUpdate = false; } this.cam.layers.enable(SELF); this.look.name = ROUND;
  }
  private low: Mesh[] = []; private hid: Mesh[] = []; private seen: Mesh[] = []; private c = new Vector3();
  /** Big solid things are worth reflecting. Small loose ones, smoke and light are not. */
  private sort() { this.low.length = this.seen.length = 0; this.scene.traverse((o) => { const m = o as Mesh; if (o.userData.top !== undefined) this.low.push(m); if (m.isMesh && o.layers.isEnabled(SEEN)) this.seen.push(m); if (!m.isMesh || o.userData.level || o.layers.isEnabled(SEEN)) return; const t = m.material as Material; if (o.userData.seen || o.layers.mask !== 1 ? o.userData.seen : !t.transparent && !(o as InstancedMesh).isInstancedMesh) { o.layers.enable(SEEN); this.seen.push(m); } }); }
  private shoot(cam: PerspectiveCamera, to: WebGLRenderTarget) {
    const { r, scene } = this, xr = r.xr.enabled, was = r.getRenderTarget(), ex = r.toneMappingExposure, sh = r.shadowMap.needsUpdate, on = uMirror[0], pr = uPass[2]; r.xr.enabled = false; r.shadowMap.needsUpdate = false; r.toneMappingExposure = -1; uMirror[0] = 0; uPass[0] = 1; uPass[2] = 0;
    FILM.tMirror.value = this.all[0].texture; // nothing may read the picture that is being drawn
    r.setRenderTarget(to); r.clear(); r.render(scene, cam); FILM.tMirror.value = this.flat.texture; r.xr.enabled = xr; r.toneMappingExposure = ex; r.shadowMap.needsUpdate = sh; uMirror[0] = on; uPass[0] = 0; uPass[2] = pr; r.setRenderTarget(was);
  }
  /** The houses that hide what is behind them. */
  blocks: () => Iterable<Block> = () => [];
  private f = new Vector3(); private u = new Vector3();
  private x = new Vector3(); private y = new Vector3(); private z = new Vector3(); private rays = Array.from({ length: 24 }, () => new Vector3());
  /** The world seen from under the surface, straight below the head. The picture is fitted around the directions in which the surface can
   *  be seen at all, so none of it is spent on what lies above the horizon. False if the surface is out of sight. */
  private reflect(eye: Vector3, head: Quaternion, h: number, fov: number, aspect: number) {
    const { cam, rays, x, y, z } = this, t = Math.tan((fov * Math.PI) / 360); let any = false; z.set(0, 0, 0);
    rays.forEach((r, i) => { const k = i % 6, s = (k / 6) * 2 - 1, e = (i / 6) | 0; r.set((e === 0 ? s : e === 1 ? 1 : e === 2 ? -s : -1) * t * aspect, (e === 0 ? -1 : e === 1 ? s : e === 2 ? 1 : -s) * t, -1).applyQuaternion(head).normalize(); r.y = -r.y; if (r.y > 0) any = true; else r.y = 0; z.add(r.normalize()); });
    if (!any) return false; z.normalize(); this.u.set(0, 1, 0); if (z.y > 0.9) { this.u.set(0, 1, 0).applyQuaternion(head); this.u.y *= -1; } x.crossVectors(z, this.u).normalize(); y.crossVectors(x, z); let l = 0, r = 0, b = 0, o = 0;
    for (const q of rays) { const d = Math.max(0.12, q.dot(z)), u = q.dot(x) / d, v = q.dot(y) / d; l = Math.min(l, u); r = Math.max(r, u); b = Math.min(b, v); o = Math.max(o, v); }
    const n = 0.1, m = 0.05 * (r - l), w = 0.05 * (o - b); cam.position.copy(eye).setY(2 * h - eye.y); cam.matrix.makeBasis(x, y, z.negate()).setPosition(cam.position); cam.matrixWorld.copy(cam.matrix); cam.matrixWorldInverse.copy(cam.matrixWorld).invert(); cam.projectionMatrix.makePerspective((l - m) * n, (r + m) * n, (o + w) * n, (b - w) * n, n, 7000);
    uMirrorM.set(this.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).elements);
    // Nothing below the surface may show up in it: the near side of the view is tilted into the plane
    this.plane.set(this.f.set(0, 1, 0), -h - 0.03).applyMatrix4(cam.matrixWorldInverse); const p = cam.projectionMatrix, e = p.elements, { clip, q } = this; clip.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant); q.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]); clip.multiplyScalar(2 / clip.dot(q)); e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1; e[14] = clip.w;
    // Ground that never rises above the surface cannot show up in it
    const hid = this.hid; hid.length = 0; for (const o of this.low) if (o.visible && o.userData.top < h + 0.4) { o.visible = false; hid.push(o); }
    this.shoot(cam, this.flat); for (const o of hid) o.visible = true; uMirror[0] = 1; uMirror[1] = h; return true;
  }
  /** One look in one direction, folded into the square. */
  private turn() {
    const { look } = this, [x, y, z, a, b, c] = FACES[this.side]; look.position.copy(this.from); look.up.set(a, b, c); look.lookAt(this.f.set(x, y, z).add(this.from)); look.updateMatrix(); look.matrixWorld.copy(look.matrix); look.matrixWorldInverse.copy(look.matrixWorld).invert();
    // A speck in a picture this small is not worth a draw call, on a headset nor is land far behind the nearest streets, and nobody is reflected in glass from above their own head
    const hid = this.hid; hid.length = 0; for (const o of this.seen) { if (!o.visible) continue; const b = o.geometry.boundingSphere, R = b ? b.radius * o.matrixWorld.getMaxScaleOnAxis() : 0, D = b ? this.c.copy(b.center).applyMatrix4(o.matrixWorld).distanceTo(this.from) : 0; if ((o as SkinnedMesh).isSkinnedMesh || (b && (R < (this.small ? 0.22 : 0.04) * D || (this.small && D - R > 600)))) { o.visible = false; hid.push(o); } }
    this.shoot(look, this.face); for (const o of hid) o.visible = true;
    const vp = this.fold.uniforms.vp.value as Matrix4, t = this.all[this.at ^ 1]; look.matrix.setPosition(0, 0, 0); vp.multiplyMatrices(look.projectionMatrix, this.m.copy(look.matrix).invert()); t.texture.generateMipmaps = this.side === 5; this.blit.run(this.fold, t);
    if (++this.side < 6) return; this.at ^= 1; FILM.tProbeA.value = FILM.tProbeB.value; FILM.tProbeB.value = this.all[this.at].texture; uProbe.set([this.from.x, this.from.y, this.from.z, uPass[2] ? 0 : 1]); uPass[2] = 1; this.last.copy(this.from); this.age = 0;
  }
  /** Call once a frame before drawing. free: this frame does not also draw shadows. mood: changes when all light changes. */
  update(raw: number, eye: Vector3, head: Quaternion, free: boolean, fov: number, aspect: number, mood: string) {
    uProbe[3] = Math.min(1, uProbe[3] + raw * 1.6); this.age += raw; if (this.sorted++ % 45 === 0) this.sort();
    if (this.level === null || !this.mirrorOn || eye.y < this.level + 0.05) uMirror[0] = 0;
    if (!free || this.turns++ % this.every) return; this.n++;
    const mirror = this.level !== null && this.mirrorOn && eye.y > this.level + 0.05; if (this.side >= 6 && this.probeOn && uProbe[3] >= 1 && (this.age > 9 || mood !== this.mood || this.last.distanceToSquared(eye) > 150)) { this.side = 0; this.mood = mood; this.from.copy(eye); this.from.y += 0.6; around.look(this.from, this.blocks()); }
    // Both at once would be a long frame, so they take turns
    if (this.side < 6 && !this.wait && (!mirror || this.n % 3 === 0)) this.turn(); else if (mirror) this.reflect(eye, head, this.level!, fov, aspect);
    if (!this.probeOn) uPass[2] = 0;
  }
}
