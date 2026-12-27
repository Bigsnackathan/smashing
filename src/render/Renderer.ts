import { InstancedMesh,
  CustomToneMapping, DirectionalLight, FogExp2, Group, HalfFloatType, HemisphereLight, PCFShadowMap, PerspectiveCamera, Scene, Vector2, Vector3, WebGLRenderer, WebGLRenderTarget,
} from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

import { SUN } from './CityMaterial';
import type { Comic } from './Comic';
import { Sky } from './Sky';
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

    this.sky = new Sky(r, this.scene, s, hemi);
    this.resize();
    addEventListener('resize', () => this.resize());
  }
  resize() {
    if (this.renderer.xr.isPresenting) return;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
    this.renderer.setSize(innerWidth, innerHeight);
    this.camera.aspect = innerWidth / innerHeight; this.camera.updateProjectionMatrix();
    if (this.composer) { const v = this.renderer.getDrawingBufferSize(new Vector2()); this.composer.setSize(v.x, v.y); }
  }
  private half = 48;
  /** Half the width of the area that casts shadows. */
  reach(h: number) { this.half = h; const c = this.sun.shadow.camera; c.left = c.bottom = -h; c.right = c.top = h; c.updateProjectionMatrix(); this.sun.shadow.normalBias = 0.05 + h * 0.0006; }
  private snapped = new Vector3(); private composer: EffectComposer | null = null; private bloom: UnrealBloomPass | null = null; private pass: RenderPass | null = null;
  /** Flat-screen glow around the sun, windows and fire. A headset keeps the direct path, which is much cheaper. */
  glow() {
    const { x, y } = this.renderer.getDrawingBufferSize(new Vector2()), rt = new WebGLRenderTarget(x, y, { type: HalfFloatType, samples: 4 }); this.composer = new EffectComposer(this.renderer, rt); this.composer.setPixelRatio(1); this.composer.setSize(x, y);
    this.bloom = new UnrealBloomPass(new Vector2(x / 2, y / 2), 0.34, 0.6, 1.25); this.composer.addPass((this.pass = new RenderPass(this.scene, this.camera))); this.composer.addPass(this.bloom); this.composer.addPass(new OutputPass());
  }
  private pools: InstancedMesh[] | null = null; private resting = new Set<InstancedMesh>();
  /** An empty pool still costs a draw call for each eye, so it sits out until something is in it. */
  private rest() {
    if (!this.pools) { const l: InstancedMesh[] = []; this.scene.traverse((o) => { if ((o as InstancedMesh).isInstancedMesh) l.push(o as InstancedMesh); }); this.pools = l; }
    for (const m of this.pools) if (m.count === 0 && m.visible) { m.visible = false; this.resting.add(m); } else if (m.count > 0 && this.resting.delete(m)) m.visible = true;
  }
  draw(rich: boolean) {
    this.rest(); const cam = this.view ?? this.camera; if (this.pass) this.pass.camera = cam;
    const printed = !!(this.view && this.comic); this.sky.shoot(!printed); this.extras.visible = !printed;
    if (this.view && this.comic) { this.comic.draw(this.renderer, this.scene, this.view); return; }
    if (!rich || !this.composer || this.renderer.xr.isPresenting) { this.renderer.render(this.scene, cam); return; }
    this.composer.render();
  }
  /** Shadow frustum follows the player, snapped to texels so edges do not shimmer. */
  follow(p: Vector3) {
    const step = (this.half * 8) / this.sun.shadow.mapSize.x;
    this.snapped.set(Math.round(p.x / step) * step, Math.round(p.y / 8) * 8, Math.round(p.z / step) * step);
    this.sun.target.position.copy(this.snapped);
    this.sun.position.copy(this.snapped).addScaledVector(SUN, 330);
  }
}

