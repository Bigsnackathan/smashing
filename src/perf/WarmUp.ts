import { Light, type InstancedMesh, type Material, type Object3D } from 'three';
import type { RenderSystem } from '../render/Renderer';

/** The layer on which one thing at a time is drawn. */
const ALONE = 30;
const nothing = () => {};

/**
 * A graphics chip makes a program ready only when it is first used, and that can take a second. So every material is drawn once, with its
 * shadow and through the whole film, before anybody plays: one at a time behind the start page, which is live meanwhile. Whoever presses
 * play earlier gets the rest at once, while the page is still up. Nothing is left for the middle of a fight.
 */
export class WarmUp {
  private list: Object3D[] | null = null; private asked = false; private able = false; total = 1;
  constructor(private r: RenderSystem) {}
  get left() { return this.list ? this.list.length : this.total; }
  /** One of each kind: what the program depends on is the material and how the thing moves and is lit. */
  private find() {
    const seen = new Set<string>(), l: Object3D[] = []; this.r.scene.traverse((o) => {
      if (o instanceof Light) { o.layers.enable(ALONE); return; } const m = o as InstancedMesh, mat = m.material as Material | Material[] | undefined; if (!mat || !m.geometry) return;
      const k = [[mat].flat().map((x) => x.uuid), m.isInstancedMesh, !!m.instanceColor, (o as { isSkinnedMesh?: boolean }).isSkinnedMesh, m.castShadow, m.receiveShadow, m.customDepthMaterial?.uuid, Object.keys(m.geometry.attributes), Object.keys(m.geometry.morphAttributes)].join(); if (!seen.has(k)) { seen.add(k); l.push(o); }
    }); this.total = l.length; return l;
  }
  /** Draws the next one. True when there is nothing left. The picture that stood on the canvas has to be drawn again afterwards. */
  step(): boolean {
    const { renderer, scene, camera } = this.r; if (!this.asked) { this.asked = true; const shown: Object3D[] = []; scene.traverse((o) => { if (!o.visible) { shown.push(o); o.visible = true; } }); const go = () => { this.able = true; }; renderer.compileAsync(scene, camera).then(go, go); setTimeout(go, 8000); for (const o of shown) o.visible = false; return false; } // the driver may work on several at once, and the page stays alive
    if (!this.able) return false; this.list ??= this.find(); const o = this.list.pop(); if (o) this.draw(o); return !this.list.length;
  }
  finish() { this.asked = this.able = true; while (!this.step()); }
  private draw(o: Object3D) {
    const { r } = this, m = o as InstancedMesh, { camera, renderer } = r, g = m.geometry, { start, count } = g.drawRange, many = g as unknown as { instanceCount?: number }, n = many.instanceCount, mask = camera.layers.mask, up: [Object3D, boolean][] = [], was = [m.frustumCulled, m.onBeforeRender, m.onBeforeShadow, m.count] as const;
    for (let p: Object3D | null = o; p; p = p.parent) { up.push([p, p.visible]); p.visible = true; } o.layers.enable(ALONE); m.frustumCulled = false; m.onBeforeRender = m.onBeforeShadow = nothing; if (m.isInstancedMesh) m.count = 1; if (n === 0) many.instanceCount = 1; g.setDrawRange(0, 3); // one triangle is enough
    try { camera.layers.set(ALONE); renderer.shadowMap.needsUpdate = true; r.film(); } finally {
      camera.layers.mask = mask; for (const [p, v] of up) p.visible = v; o.layers.disable(ALONE); [m.frustumCulled, m.onBeforeRender, m.onBeforeShadow] = [was[0], was[1], was[2]]; if (m.isInstancedMesh) m.count = was[3]; if (n === 0) many.instanceCount = 0; g.setDrawRange(start, count); renderer.shadowMap.needsUpdate = true;
    }
  }
}
