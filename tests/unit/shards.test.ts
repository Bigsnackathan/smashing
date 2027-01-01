import { describe, expect, it, vi } from 'vitest';
import { Quaternion, Vector3 } from 'three';
vi.mock('../../src/render/CityMaterial', () => ({ cityMaterial: () => ({}), bodyDepthMaterial: () => ({}) }));
import { ShardMesh } from '../../src/render/ShardMesh';
// The sun straight above: x and z of the world are across and up in its picture
const SUN = [1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1], up = new Vector3(0, 1, 0), look = (m: ShardMesh, x = 0, z = 0, gx = 0, gz = -1) => m.face({ x, y: 1.7, z }, { x: gx, y: 0, z: gz }, 0.9, SUN, 44);
const store = (n = 60000) => new ShardMesh({} as never, n), slab = (m: ShardMesh, x: number, z: number, body = 0) => { const r = m.begin(6)!; m.quad(new Vector3(x, 0, z), new Vector3(1, 0, 0), new Vector3(0, 0, -1), up, [0, 0, 1, 1], 0, [1, 1, 1], 0, body); return r; };
describe('the store of broken things', () => {
  it('draws what is in view, and throws shadows from what is near', () => { const m = store(); slab(m, 0, -20); slab(m, 0, -120); slab(m, 0, 20); slab(m, 0, 120); m.flush(); look(m); expect(m.drawn).toEqual([4, 4]); look(m, 0, 0, 0, 1); expect(m.drawn).toEqual([4, 4]); });
  it('a new piece shows at once, wherever it is, and a freed one goes', () => { const m = store(); slab(m, 0, -20); m.flush(); look(m); const r = slab(m, 0, 20); m.flush(); look(m); expect(m.drawn[0]).toBe(4); m.free(r); m.flush(); look(m, 5); expect(m.drawn[0]).toBe(2); });
  it('what moves is always drawn, and stays where it comes to rest', () => { const m = store(), r = slab(m, 0, 0, 7); m.flush(); look(m, 0, 30, 0, 1); expect(m.drawn[0]).toBe(2); m.bake(r, { x: 0, y: 0, z: 200 }, new Quaternion()); m.flush(); look(m, 0, 40, 0, 1); expect(m.drawn[0]).toBe(2); look(m, 0, 40, 0, -1); expect(m.drawn[0]).toBe(0); });
  it('a slowly turning head makes its lists over several frames, and nothing in view is ever missing', () => {
    const m = store(200000); for (let i = 0; i < 30000; i++) { const a = i * 2.399963, d = 20 + (i % 97); slab(m, Math.sin(a) * d, Math.cos(a) * d); } m.flush(); let part = 0;
    const has = (a: number) => { const I = m.mesh.geometry.index!.array; const set = new Set<number>(); for (let k = 0; k < m.drawn[0] * 3; k += 3) set.add(I[k]); expect(set.size).toBe(m.drawn[0]); for (let i = 0; i < 30000; i++) { const b = i * 2.399963, t = Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a))); if (t < 0.88 && !set.has(i * 6)) throw new Error(`piece ${i} is missing at ${a}`); } };
    const draw = (m as never as { view: { busy: boolean } }).view; for (let f = 0; f < 90; f++) { const a = f * 0.008 * (f > 60 ? 6 : 1); m.face({ x: 0, y: 1.7, z: 0 }, { x: Math.sin(a), y: 0, z: Math.cos(a) }, 0.9, SUN, 44); if (draw.busy) part++; (m.mesh.onBeforeRender as (...a: unknown[]) => void)(0, 0, { name: '' }); if (f % 9 === 0 || f > 84) has(a); } expect(part).toBeGreaterThan(5); expect(m.drawn[0]).toBeLessThan(30000);
  });
  it('parts taken out of a piece are left out, and can be written again', () => { const m = store(), r = m.begin(12)!; const q = (z: number) => m.quad(new Vector3(0, 0, z), new Vector3(1, 0, 0), new Vector3(0, 0, -1), up, [0, 0, 1, 1], 0, [1, 1, 1], 0, 0); q(-9); q(-12); m.flush(); look(m); m.blank(r.start, 6); look(m, 5); expect(m.drawn[0]).toBe(2); m.reopen(r.start, 6); q(-9); m.flush(); look(m, 5); expect(m.drawn[0]).toBe(4); });
  it('writing to a piece that is put away does nothing', () => { const m = store(); const r = slab(m, 0, -9); m.reopen(-5e8, 6); for (let i = 0; i < 6; i++) m.vert(1, 1, 1, 0, 1, 0, 0, 0, 0, [1, 1, 1], 0, 0); m.blank(-5e8, 6); m.flush(); look(m); expect(m.drawn[0]).toBe(2); expect(r.count).toBe(6); });
  it('never loses or doubles a triangle in a long fight', () => {
    const m = store(9000), live: ReturnType<typeof slab>[] = []; let s = 7; const R = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 4000; i++) { if (R() < 0.53 && live.length < 1300) live.push(slab(m, R() * 60 - 30, -R() * 60)); else if (live.length) m.free(live.splice(Math.floor(R() * live.length), 1)[0]); if (i % 3 === 0) m.flush(); if (i % 7 === 0) look(m, R() * 20); }
    m.flush(); m.face({ x: 500, y: 0, z: 0 }, { x: 0, y: 0, z: -1 }, 9, SUN, 44); expect(m.drawn[0]).toBe(live.length * 2);
  });
});
