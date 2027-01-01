import {
  BufferAttribute, BufferGeometry, DataTexture, FloatType, Mesh, NearestFilter, Quaternion, RGBAFormat, Sphere, Vector3,
} from 'three';
import type { Surfaces } from './TextureLab';
import { bodyDepthMaterial, cityMaterial } from './CityMaterial';
import type { RGB } from './GeoWriter';

export interface Range { start: number; count: number }

/** First-fit allocator over a fixed vertex range with coalescing frees. */
export class RangeAllocator {
  private free: Range[];
  used = 0;
  constructor(readonly capacity: number) { this.free = [{ start: 0, count: capacity }]; }
  alloc(count: number): number {
    for (let i = 0; i < this.free.length; i++) {
      const f = this.free[i];
      if (f.count < count) continue;
      const s = f.start;
      f.start += count; f.count -= count;
      if (!f.count) this.free.splice(i, 1);
      this.used += count;
      return s;
    }
    return -1;
  }
  release(start: number, count: number) {
    if (count <= 0) return;
    this.used -= count;
    let i = 0;
    while (i < this.free.length && this.free[i].start < start) i++;
    this.free.splice(i, 0, { start, count });
    const nx = this.free[i + 1];
    if (nx && start + count === nx.start) { this.free[i].count += nx.count; this.free.splice(i + 1, 1); }
    const pv = this.free[i - 1];
    if (pv && pv.start + pv.count === start) { pv.count += this.free[i].count; this.free.splice(i, 1); }
  }
  /** Whether one unbroken stretch of this length is free. */
  fits(count: number) { return this.free.some((f) => f.count >= count); }
  /** One past the highest used element. */
  get high() {
    const l = this.free[this.free.length - 1];
    return l && l.start + l.count === this.capacity ? l.start : this.capacity;
  }
}

export const MAX_BODIES = 2048;

/**
 * Every fractured wall, loose shard, rubble chunk and falling building section in the city.
 * All of it is one geometry and one draw call; body slot 0 is the static world.
 */
export class ShardMesh {
  readonly mesh: Mesh;
  readonly alloc: RangeAllocator;
  private pos: Float32Array; private nor: Int8Array; private uv: Float32Array; private tint: Uint8Array; private data: Uint8Array;
  private attrs: BufferAttribute[];
  private bodyData = new Float32Array(MAX_BODIES * 8);
  private bodyTex: DataTexture;
  private freeSlots: number[] = [];
  private dirty: Range[] = [];
  private w = 0; private end = 0;

  constructor(cityTex: Surfaces, capacity: number) {
    this.alloc = new RangeAllocator(capacity);
    this.pos = new Float32Array(capacity * 3); this.nor = new Int8Array(capacity * 4); this.uv = new Float32Array(capacity * 2);
    this.tint = new Uint8Array(capacity * 4); this.data = new Uint8Array(capacity * 4);
    const g = new BufferGeometry();
    this.attrs = [new BufferAttribute(this.pos, 3), new BufferAttribute(this.nor, 4, true), new BufferAttribute(this.uv, 2), new BufferAttribute(this.tint, 4, true), new BufferAttribute(this.data, 4)];
    ['position', 'normal', 'aUv', 'aTint', 'aData'].forEach((n, i) => g.setAttribute(n, this.attrs[i]));
    g.boundingSphere = new Sphere(new Vector3(), 1e5);
    g.setDrawRange(0, 0);
    this.bodyTex = new DataTexture(this.bodyData, MAX_BODIES * 2, 1, RGBAFormat, FloatType);
    this.bodyTex.minFilter = this.bodyTex.magFilter = NearestFilter;
    for (let i = 0; i < MAX_BODIES; i++) { this.bodyData[i * 8 + 7] = 1; if (i) this.freeSlots.push(i); }
    this.bodyTex.needsUpdate = true;
    this.mesh = new Mesh(g, cityMaterial(cityTex, this.bodyTex));
    this.mesh.customDepthMaterial = bodyDepthMaterial(this.bodyTex);
    this.mesh.frustumCulled = false; this.mesh.castShadow = this.mesh.receiveShadow = true;
  }

  get load() { return this.alloc.used / this.alloc.capacity; }
  takeSlot() { return this.freeSlots.pop() ?? -1; }
  freeSlot(s: number) { if (s > 0) this.freeSlots.push(s); }
  setBody(s: number, p: { x: number; y: number; z: number }, q: { x: number; y: number; z: number; w: number }) {
    const d = this.bodyData, i = s * 8;
    d[i] = p.x; d[i + 1] = p.y; d[i + 2] = p.z; d[i + 4] = q.x; d[i + 5] = q.y; d[i + 6] = q.z; d[i + 7] = q.w;
    this.bodyTex.needsUpdate = true;
  }

  /** Opens a range for writing. Returns null when the pool is exhausted. */
  begin(count: number): Range | null {
    const s = this.alloc.alloc(count);
    if (s < 0) return null;
    this.w = s; this.end = s + count;
    this.dirty.push({ start: s, count });
    return { start: s, count };
  }
  /** Opens part of a range again, to write the same number of vertices anew. */
  reopen(start: number, count: number) { this.w = start; this.end = start + count; this.dirty.push({ start, count }); }
  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, layer: number, c: RGB, rnd: number, body: number, glass = 0) {
    const i = this.w++;
    if (i >= this.end) throw new Error('ShardMesh range overflow');
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.nor[i * 4] = nx * 127; this.nor[i * 4 + 1] = ny * 127; this.nor[i * 4 + 2] = nz * 127;
    this.uv[i * 2] = u; this.uv[i * 2 + 1] = v;
    this.tint[i * 4] = Math.min(255, c[0] * 127); this.tint[i * 4 + 1] = Math.min(255, c[1] * 127); this.tint[i * 4 + 2] = Math.min(255, c[2] * 127); this.tint[i * 4 + 3] = glass * 255;
    this.data[i * 4] = layer; this.data[i * 4 + 1] = rnd * 255; this.data[i * 4 + 2] = body & 255; this.data[i * 4 + 3] = body >> 8;
  }
  /** Two triangles, origin o with edges a and b, normal n. */
  quad(o: Vector3, a: Vector3, b: Vector3, n: Vector3, uv: [number, number, number, number], layer: number, c: RGB, rnd: number, body: number, glass = 0) {
    const P = (s: number, t: number) => this.vert(o.x + a.x * s + b.x * t, o.y + a.y * s + b.y * t, o.z + a.z * s + b.z * t, n.x, n.y, n.z, uv[0] + (uv[2] - uv[0]) * s, uv[1] + (uv[3] - uv[1]) * t, layer, c, rnd, body, glass);
    P(0, 0); P(1, 0); P(1, 1); P(0, 0); P(1, 1); P(0, 1);
  }

  /** Collapses triangles without giving the memory back (used for parts of a range). */
  blank(start: number, count: number) {
    this.pos.fill(0, start * 3, (start + count) * 3);
    this.dirty.push({ start, count });
  }
  free(r: Range | null | undefined) {
    if (!r || !r.count) return;
    this.blank(r.start, r.count);
    this.alloc.release(r.start, r.count);
    r.count = 0;
  }

  private tv = new Vector3();
  /** Copies vertices into another range as a rigid body part: position becomes local to origin. */
  copyLocal(src: number, count: number, origin: Vector3, body: number): Range | null {
    const s = this.alloc.alloc(count);
    if (s < 0) return null;
    this.pos.copyWithin(s * 3, src * 3, (src + count) * 3);
    this.nor.copyWithin(s * 4, src * 4, (src + count) * 4);
    this.uv.copyWithin(s * 2, src * 2, (src + count) * 2);
    this.tint.copyWithin(s * 4, src * 4, (src + count) * 4);
    this.data.copyWithin(s * 4, src * 4, (src + count) * 4);
    for (let i = s; i < s + count; i++) {
      this.pos[i * 3] -= origin.x; this.pos[i * 3 + 1] -= origin.y; this.pos[i * 3 + 2] -= origin.z;
      this.data[i * 4 + 2] = body & 255; this.data[i * 4 + 3] = (this.data[i * 4 + 3] & 248) | (body >> 8);
    }
    this.dirty.push({ start: s, count });
    return { start: s, count };
  }
  /** Cracks and soot on pieces already written. */
  wound(r: Range, w: number) { for (let i = r.start; i < r.start + r.count; i++) this.data[i * 4 + 3] = (this.data[i * 4 + 3] & 7) | (w << 3); this.dirty.push({ start: r.start, count: r.count }); }
  /** Freezes a rigid body's vertices into the static world. */
  bake(r: Range, p: { x: number; y: number; z: number }, q: Quaternion) {
    const v = this.tv;
    for (let i = r.start; i < r.start + r.count; i++) {
      v.set(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]).applyQuaternion(q);
      this.pos[i * 3] = v.x + p.x; this.pos[i * 3 + 1] = v.y + p.y; this.pos[i * 3 + 2] = v.z + p.z;
      v.set(this.nor[i * 4], this.nor[i * 4 + 1], this.nor[i * 4 + 2]).applyQuaternion(q);
      this.nor[i * 4] = v.x; this.nor[i * 4 + 1] = v.y; this.nor[i * 4 + 2] = v.z;
      this.data[i * 4 + 2] = 0; this.data[i * 4 + 3] &= 248;
    }
    this.dirty.push({ start: r.start, count: r.count });
  }
  /** Turns a frozen piece back into one that moves, around the given point. */
  loosen(r: Range, slot: number, p: { x: number; y: number; z: number }) {
    for (let i = r.start; i < r.start + r.count; i++) { this.pos[i * 3] -= p.x; this.pos[i * 3 + 1] -= p.y; this.pos[i * 3 + 2] -= p.z; this.data[i * 4 + 2] = slot & 255; this.data[i * 4 + 3] = (this.data[i * 4 + 3] & 248) | (slot >> 8); }
    this.dirty.push({ start: r.start, count: r.count });
  }
  get slotsLeft() { return this.freeSlots.length; }

  /** Merges this frame's writes into a few GPU uploads. */
  flush() {
    this.mesh.geometry.setDrawRange(0, this.alloc.high);
    if (!this.dirty.length) return;
    this.dirty.sort((a, b) => a.start - b.start);
    const out: Range[] = [];
    for (const d of this.dirty) {
      const l = out[out.length - 1];
      if (l && d.start <= l.start + l.count + 2048) l.count = Math.max(l.count, d.start + d.count - l.start);
      else out.push({ start: d.start, count: d.count });
    }
    for (const a of this.attrs) {
      for (const r of out) a.addUpdateRange(r.start * a.itemSize, r.count * a.itemSize);
      a.needsUpdate = true;
    }
    this.dirty.length = 0;
  }
}
