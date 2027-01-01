import { Matrix4, type Camera } from 'three';

const pv = new Matrix4(), sides = new Float32Array(16), old = new Float32Array(16).fill(NaN);
/** Can this camera see into the box? Long low tiles and tall thin towers fill little of the ball around them, and a ball is all that three.js asks for. */
export function inView(cam: Camera, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
  const e = pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).elements; let same = true; for (let i = 0; i < 16; i++) { const v = Math.fround(e[i]); if (old[i] !== v) { same = false; old[i] = v; } }
  if (!same) for (let s = 0; s < 4; s++) for (let i = 0; i < 4; i++) sides[s * 4 + i] = e[i * 4 + 3] + (s & 1 ? -1 : 1) * e[i * 4 + (s >> 1)]; // left, right, below, above
  for (let s = 0; s < 16; s += 4) { const a = sides[s], b = sides[s + 1], c = sides[s + 2]; if (a * (a > 0 ? x1 : x0) + b * (b > 0 ? y1 : y0) + c * (c > 0 ? z1 : z0) + sides[s + 3] < 0) return false; }
  return true;
}
