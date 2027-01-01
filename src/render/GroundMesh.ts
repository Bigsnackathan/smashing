import { BufferAttribute, BufferGeometry, Mesh, Sphere, Vector3, type Material } from 'three';

/** One kind of number a corner carries besides its place: how many of them, as bytes or as floats. */
type Kind = [name: string, size: number, of: 'i8' | 'u8' | 'raw' | 'f32'];
export const STREET: Kind[] = [['normal', 4, 'i8'], ['aTint', 4, 'u8'], ['aUv', 2, 'f32'], ['aData', 4, 'raw']];
export const LAND: Kind[] = [['normal', 4, 'i8'], ['aTint', 4, 'u8'], ['aSplat', 4, 'u8'], ['aMix', 4, 'u8']];

/**
 * Ground that has been dug open, in a store of its own: rubble and walls can fill theirs without a street ever going missing.
 * The store is cut into slots of one size, so it cannot break up into gaps too small to use, and a slot is rewritten in place: the old picture stays until the new one is there.
 */
export class GroundMesh {
  readonly mesh: Mesh; readonly pos: Float32Array; readonly at: (Int8Array | Uint8Array | Float32Array)[] = []; used = 0;
  private attrs: BufferAttribute[] = []; private full: Uint8Array; private low = 0; private high = 0; private dirty = new Set<number>(); private per: number; private top = -99;
  /** size: corners in a slot. index: the triangles of one slot; without it every three corners are one. */
  constructor(mat: Material, kinds: Kind[], readonly size: number, readonly slots: number, index?: number[]) {
    const n = size * slots, g = new BufferGeometry(), put = (name: string, a: BufferAttribute) => { g.setAttribute(name, a); this.attrs.push(a); };
    this.pos = new Float32Array(n * 3); this.full = new Uint8Array(slots); this.per = index?.length ?? size; put('position', new BufferAttribute(this.pos, 3));
    for (const [name, k, of] of kinds) { const a = of === 'f32' ? new Float32Array(n * k) : of === 'i8' ? new Int8Array(n * k) : new Uint8Array(n * k); this.at.push(a); put(name, new BufferAttribute(a, k, of === 'i8' || of === 'u8')); }
    if (index) { const I = n > 65535 ? new Uint32Array(slots * index.length) : new Uint16Array(slots * index.length); for (let s = 0, q = 0; s < slots; s++) for (const i of index) I[q++] = s * size + i; g.setIndex(new BufferAttribute(I, 1)); }
    g.boundingSphere = new Sphere(new Vector3(), 1e5); g.setDrawRange(0, 0); const m = (this.mesh = new Mesh(g, mat)); m.frustumCulled = false; m.castShadow = m.receiveShadow = true; m.matrixAutoUpdate = false; m.visible = false;
  }
  get left() { return this.slots - this.used; }
  /** An empty slot, or -1. Everything in it must be written before the next picture. */
  take() { if (this.used >= this.slots) return -1; while (this.full[this.low]) this.low++; const s = this.low; this.full[s] = 1; this.used++; this.high = Math.max(this.high, s + 1); this.dirty.add(s); return s; }
  give(s: number) { if (!this.full[s]) return; this.full[s] = 0; this.used--; this.low = Math.min(this.low, s); this.blank(s, 0); while (this.high && !this.full[this.high - 1]) this.high--; }
  /** Folds away the corners of a slot from number n on. */
  blank(s: number, n: number) { this.pos.fill(0, (s * this.size + n) * 3, (s + 1) * this.size * 3); this.dirty.add(s); }
  /** Says that a slot has been written, and how high it reaches: the mirror leaves out what lies below its own level. */
  wrote(s: number, top: number) { this.dirty.add(s); if (top > this.top) this.mesh.userData.top = this.top = top; }
  /** Hands this frame's writing to the graphics chip in a few pieces. */
  flush() {
    const g = this.mesh.geometry; this.mesh.visible = this.used > 0; g.setDrawRange(0, this.high * this.per); if (!this.dirty.size) return;
    const l = [...this.dirty].sort((a, b) => a - b), runs: [number, number][] = []; this.dirty.clear(); for (const s of l) { const r = runs[runs.length - 1]; if (r && s <= r[1] + 6) r[1] = s + 1; else runs.push([s, s + 1]); }
    for (const a of this.attrs) { const k = this.size * a.itemSize; for (const [x, y] of runs) a.addUpdateRange(x * k, (y - x) * k); a.needsUpdate = true; }
  }
}
