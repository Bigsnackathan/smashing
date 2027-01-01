import { shadeFrom } from './ShadeIn';
import { CustomToneMapping, DirectionalLight, FogExp2, Group, HemisphereLight, InstancedMesh, Layers, PCFShadowMap, PerspectiveCamera, Quaternion, Scene, Vector3, WebGLRenderer, type Mesh } from 'three';

import { SUN } from './Film';
import type { Comic } from './Comic';
import { GradeTable, gradeFor } from './Grade';
import { FILM } from './Film';
import { Blit, OVERLAY, Pipeline } from './Pipeline';
import { Air } from './Air';
import { Reflect } from './Reflect';
import { uClock } from './Film';
import { Sky } from './Sky';
import { reloadSurfaces } from './TextureLab';
export { SUN };

export class RenderSystem {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(75, 1, 0.05, 7000);
  /** Everything attached to the player's tracking space. Its scale is the player's body scale. */
  readonly rig = new Group();
  readonly sun = new DirectionalLight(0xffe0b8, 3.6);
  readonly sky: Sky;
  /** Contact shadows and airborne dust: part of the film, never of the printed start page. */
  readonly extras = new Group();
  /** Set while something other than the player's eyes shows the scene, such as the start page. */
  view: PerspectiveCamera | null = null;
  /** Set while the start page is up: prints the view as a comic cover. */
  comic: Comic | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    const r = this.renderer;
    r.toneMapping = CustomToneMapping;
    r.shadowMap.enabled = true; r.shadowMap.type = PCFShadowMap; r.shadowMap.autoUpdate = false;
    r.xr.enabled = true; r.xr.setReferenceSpaceType('local-floor');
    r.info.autoReset = false;
    this.rig.add(this.camera); this.scene.add(this.rig, this.extras);
    this.camera.rotation.order = 'YXZ';

    this.scene.fog = new FogExp2(0xb4b4c0, 0.00046); const hemi = new HemisphereLight(0xa9c4e6, 0x6b5a48, 1); this.scene.add(hemi);
    const s = this.sun;
    s.castShadow = true; s.shadow.mapSize.set(2048, 2048);
    const c = s.shadow.camera; c.near = 1; c.far = 640; this.reach(48);
    s.shadow.bias = -0.0006; s.shadow.normalBias = 0.08;
    this.scene.add(s, s.target);

    this.sky = new Sky(r, this.scene, s, hemi); this.pipeline = new Pipeline(r); this.air = new Air(new Blit(r), s, this.sky.clouds.noise.texture); FILM.tGrade.value = this.table.tex; this.table.set(gradeFor('golden', ''), 99);
    this.resize();
    addEventListener('resize', () => this.resize());
    canvas.addEventListener('webglcontextlost', () => this.lost()); canvas.addEventListener('webglcontextrestored', () => void this.regain());
  }
  /** Says something to the player when getting the picture back takes long. */
  say: (() => void) | null = null; private dark = 0; /** True from the moment the picture is lost until everything in it is back. */ restoring = false;
  /** A phone call, another game or a driver can take the graphics chip away. The browser gives it back empty; if it never does, only starting again helps. */
  private lost() { let n = 0; this.restoring = true; clearInterval(this.dark); this.dark = window.setInterval(() => { if (document.visibilityState !== 'visible') return; if (++n === 2) this.say?.(); if (n === 15 && this.renderer.getContext().isContextLost()) location.reload(); }, 1000); }
  private async regain() { this.sky.renew(); this.renderer.shadowMap.needsUpdate = true; try { await reloadSurfaces(); } catch { await new Promise((f) => setTimeout(f, 1500)); await reloadSurfaces().catch(() => location.reload()); } clearInterval(this.dark); this.restoring = false; this.renderer.shadowMap.needsUpdate = true; }
  resize() {
    if (this.renderer.xr.isPresenting) return;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
    this.renderer.setSize(innerWidth, innerHeight);
    this.camera.aspect = innerWidth / innerHeight; this.camera.updateProjectionMatrix();
  }
  private half = 48; /** How far over the ground the shadows reach: a low sun stretches their square. */ get shade() { return this.half / Math.max(0.25, SUN.y); }
  /** Half the width of the area that casts shadows. */
  reach(h: number) { this.half = h; const c = this.sun.shadow.camera; c.left = c.bottom = -h; c.right = c.top = h; c.updateProjectionMatrix(); this.sun.shadow.normalBias = 0.05 + h * 0.0006; }
  private snapped = new Vector3();
  /** Light, glow and grading for everything the player sees. */
  pipeline!: Pipeline; readonly air: Air; reflect!: Reflect; private seenAt = new Vector3(); private seenBy = new Quaternion(); private then = 0; readonly table = new GradeTable();
  private pools: InstancedMesh[] | null = null; private resting = new Set<InstancedMesh>();
  /** Is it out of sight only because it is empty? */
  rests(m: InstancedMesh) { return this.resting.has(m); }
  /** An empty pool still costs a draw call for each eye, so it sits out until something is in it. */
  private rest() {
    if (!this.pools) { const l: InstancedMesh[] = []; this.scene.traverse((o) => { if ((o as InstancedMesh).isInstancedMesh) l.push(o as InstancedMesh); }); this.pools = l; }
    for (const m of this.pools) if (m.count === 0 && m.visible) { m.visible = false; this.resting.add(m); } else if (m.count > 0 && this.resting.delete(m)) m.visible = true;
  }
  /** full: scene light through bloom and grading. Otherwise every pixel is graded where it is drawn, which costs a headset less. */
  draw(full: boolean) {
    this.rest(); const { renderer: r, scene, camera } = this, cam = this.view ?? camera, printed = !!(this.view && this.comic); this.sky.shoot(!printed); this.extras.visible = !printed; r.toneMappingExposure = this.sky.exposure;
    if (this.view && this.comic) { this.sort?.(this.seenAt, this.gaze, 9); this.comic.draw(r, scene, this.view); return; }
    const now = performance.now(), dt = Math.min(0.1, (now - this.then) / 1000), xr = r.xr.isPresenting; this.then = now; uClock.value = (now / 1000) % 1000; camera.updateWorldMatrix(true, false); cam.matrixWorld.decompose(this.seenAt, this.seenBy, this.sizeOf);
    const wide = xr ? 1.08 : Math.atan(Math.tan(cam.fov * Math.PI / 360) * Math.hypot(1, cam.aspect)); this.sort?.(this.seenAt, this.gaze.set(0, 0, -1).applyQuaternion(this.seenBy), wide + 0.18); // the head may turn a little further before the picture is shown
    this.reflect.update(dt, this.seenAt, this.seenBy, !r.shadowMap.needsUpdate, xr ? 104 : Math.min(120, cam.fov + 8), xr ? 1.2 : cam.aspect, this.sky.name);
    if (full) this.pipeline.draw(scene, cam, this.sky.exposure); else r.render(scene, cam);
    this.over(cam);
  }
  /** Told where the eyes are just before each picture. */
  sort: ((eye: Vector3, gaze: Vector3, half: number) => void) | null = null; private gaze = new Vector3();
  private sizeOf = new Vector3(); private lay = new Layers(); private panels: Mesh[] | null = null;
  /** Panels, messages and tints: last, straight onto the display, in the exact colours they were painted. */
  private over(cam: PerspectiveCamera) {
    if (!this.panels) { const l: Mesh[] = []; this.scene.traverse((o) => { if (o.layers.mask === 1 << OVERLAY) l.push(o as Mesh); }); this.panels = l; } if (!this.panels.some((m) => m.visible)) return;
    const { renderer: r, scene } = this, bg = scene.background, auto = r.autoClear, sh = r.shadowMap.needsUpdate; this.lay.mask = cam.layers.mask; cam.layers.set(OVERLAY); r.autoClear = false; r.shadowMap.needsUpdate = false; scene.background = null; r.clearDepth(); r.render(scene, cam); r.autoClear = auto; r.shadowMap.needsUpdate = sh; scene.background = bg; cam.layers.mask = this.lay.mask;
  }
  private sx = new Vector3(); private sy = new Vector3(); private sz = new Vector3();
  /** Shadow frustum follows the player in whole texels, counted the way the light looks at the ground and not along the streets: otherwise every edge crawls as he walks. */
  follow(p: Vector3) {
    shadeFrom(p, this.half > 60 ? 62 : 36);
    const step = (this.half * 8) / this.sun.shadow.mapSize.x, { sx, sy, sz } = this, on = (a: Vector3, s: number) => Math.round(p.dot(a) / s) * s;
    sz.copy(SUN).normalize(); sx.set(sz.z, 0, -sz.x).normalize(); sy.crossVectors(sz, sx); this.snapped.set(0, 0, 0).addScaledVector(sx, on(sx, step)).addScaledVector(sy, on(sy, step)).addScaledVector(sz, on(sz, 8));
    this.sun.target.position.copy(this.snapped);
    this.sun.position.copy(this.snapped).addScaledVector(SUN, 330);
  }
}

