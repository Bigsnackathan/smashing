import { MeshDepthMaterial, Vector3 } from 'three';

const eye = { value: new Vector3() }, far = { value: 36 };
/** Told once a frame where the player stands and from how far away a thing is drawn in its simple form, which throws no shadow. */
export const shadeFrom = (p: Vector3, d: number) => { eye.value.copy(p); far.value = d; };
/**
 * Shadows of trees and cars, which only their near form throws. A whole dark shape used to jump onto the ground when one of them came near.
 * Now it grows denser over the last quarter of the way: a fixed pattern of dots, as coarse as the shadow's own grid, which its soft edges blur into a half shade.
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
    if (vIn < 1.0) { ivec2 b = ivec2(gl_FragCoord.xy) & 3; int k = b.x ^ b.y; if (vIn < (float((k & 1) * 8 + (b.x & 1) * 4 + (k >> 1) * 2 + (b.x >> 1)) + 0.5) / 16.0) discard; }`);
};
