import { MeshDepthMaterial, Vector3 } from 'three';

const eye = { value: new Vector3() }, far = { value: 36 };
/** Told once a frame where the player stands and from how far away a thing is drawn in its simple form, which throws no shadow. The point measured from trails behind him: near forms are handed out a few at a time and come late in fast flight, and their shadows have to begin from nothing then too. */
export const shadeFrom = (p: Vector3, d: number) => { const e = eye.value; if (e.distanceToSquared(p) > 3600) e.copy(p); else e.lerp(p, 0.035); far.value = d; };
/**
 * Shadows of trees and cars, which only their near form throws. A whole dark shape used to jump onto the ground when one of them came near.
 * Now it grows denser over the last quarter of the way: every second or fourth dot of the shadow's own grid, so fine a pattern that its soft edges blur it into a half shade.
 */
export const shadeIn = new MeshDepthMaterial();
shadeIn.onBeforeCompile = (s) => {
  s.uniforms.uEye = eye; s.uniforms.uFar = far;
  s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform vec3 uEye; uniform float uFar; varying float vIn;').replace('#include <begin_vertex>', `#include <begin_vertex>
    #ifdef USE_INSTANCING
      vIn = (uFar * 0.97 - distance(instanceMatrix[3].xz, uEye.xz)) / (uFar * 0.25);
    #else
      vIn = 1.0;
    #endif`);
  s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vIn;').replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
    if (vIn < 1.0) { ivec2 b = ivec2(gl_FragCoord.xy) & 1; if (vIn < (float((b.x ^ b.y) * 2 + b.x) + 0.5) / 4.0) discard; }`);
};
