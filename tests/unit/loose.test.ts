import { beforeAll, expect, it } from 'vitest';
import { LooseField, RAPIER, World, groups } from 'physx-1';

const w = new World<any>();
beforeAll(async () => { await w.start(); w.own(w.world.createCollider(RAPIER.ColliderDesc.cuboid(60, 1, 60).setTranslation(0, -1, 0).setCollisionGroups(groups(1, 0xffff))), 'floor'); w.step(1 / 72); });

it('keeps every piece, laid flat on the ground and heaped up', () => {
  const f = new LooseField<number>(w, 1), done: any[] = []; let lost = 0; f.onRest = (o) => done.push(o); f.onLost = () => lost++;
  for (let i = 0; i < 800; i++) f.add({ x: (i % 5) * 0.4, y: 3 + (i % 90) * 0.3, z: (i % 7) * 0.4 }, { x: (i % 3) - 1, y: 0, z: (i % 4) - 1.5 }, { x: 3, y: 1, z: -2 }, { x: 0, y: 0, z: 1 }, 0.12, 0.8, i);
  for (let i = 0; i < 72 * 14; i++) f.step(1 / 72, 9.81);
  expect(lost).toBe(0); expect(done.length).toBe(800); expect(new Set(done.map((o) => o.ref)).size).toBe(800);
  const y = done.map((o) => o.p.y); expect(Math.min(...y)).toBeGreaterThan(0); expect(Math.max(...y)).toBeLessThan(4); expect(Math.max(...y)).toBeGreaterThan(0.8);
  // the flat side (local z) points mostly up or down
  const up = done.map((o) => Math.abs(2 * (o.q.y * o.q.z - o.q.w * o.q.x))); expect(up.filter((u) => u > 0.7).length).toBeGreaterThan(760);
});
it('reports what falls out of the world', () => {
  const f = new LooseField<number>(w, 1); let lost = 0; f.onLost = () => lost++; f.add({ x: 200, y: 2, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, 0.1, 1, 0);
  for (let i = 0; i < 200; i++) f.step(1 / 72, 9.81); expect(lost).toBe(1);
});
/** A one-sided street, as the game's ground is: a look from below finds nothing. */
const street: any = { ray: (p: any, d: any, max: number) => { if (p.y < 0 || d.y >= 0) return null; const t = p.y / -d.y; return t <= max ? { t, n: { x: 0, y: 1, z: 0 }, owner: 'street' } : null; } };
it('loses nobody through the street, however many come and go, and heaps nobody up on thin air', () => {
  let s = 5; const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; }, f = new LooseField<number>(street, 1); f.look = 8; let lost = 0, up = 0, fast = 0; const done: any[] = [], was = new Map<any, any>(); f.onLost = () => lost++; f.onRest = (o) => done.push(o);
  for (let t = 0; t < 1100; t++) {
    if (t < 400) for (let k = 0; k < 20; k++) f.add({ x: r() * 20, y: 2 + r() * 30, z: r() * 20 }, { x: r() * 8 - 4, y: -r() * 12, z: r() * 8 - 4 }, { x: 1, y: 1, z: 1 }, { x: 0, y: 1, z: 0 }, 0.15, 0.3 + r() * 3, k);
    f.step(1 / 72, 14); for (const o of f.pieces) if (o.rest >= 0) { const w = was.get(o); if (!w) was.set(o, { y: o.p.y, q: { ...o.q }, size: o.size }); else { up = Math.max(up, o.p.y - w.y); const d = Math.abs(w.q.x * o.q.x + w.q.y * o.q.y + w.q.z * o.q.z + w.q.w * o.q.w), a = 2 * Math.acos(Math.min(1, d)) * 72; if (o.size > 1.5) fast = Math.max(fast, a); w.q = { ...o.q }; } }
  }
  expect(lost).toBe(0); expect(done.length).toBe(8000); expect(up).toBeLessThan(0.5); expect(fast).toBeLessThan(9); // radians a second for a slab: gravity turns it no faster
}, 20000);
it('comes out on top of a heap that has grown round it, and slides off what can drive away', () => {
  const q = new World<any>(); return q.start().then(() => {
    q.own(q.world.createCollider(RAPIER.ColliderDesc.cuboid(60, 1, 60).setTranslation(0, -1, 0).setCollisionGroups(groups(1, 0xffff))), 'floor'); q.own(q.world.createCollider(RAPIER.ColliderDesc.cuboid(3, 1, 3).setTranslation(0, 1, 0).setCollisionGroups(groups(1, 0xffff))), 'heap'); q.own(q.world.createCollider(RAPIER.ColliderDesc.cuboid(1, 0.7, 2).setTranslation(20, 0.7, 0).setCollisionGroups(groups(2, 0xffff))), 'car'); q.step(1 / 72);
    const f = new LooseField<string>(q, 1, -6, 2), done: any[] = []; let hits = 0; f.holds = (o) => o !== 'car'; f.onRest = (o) => done.push(o); f.onHit = (_, o) => { if (o === 'car') hits++; };
    f.add({ x: 0, y: 1, z: 0 }, { x: 0, y: -4, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, 0.1, 1, 'in'); f.add({ x: 20, y: 6, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, 0.1, 1, 'over'); for (let i = 0; i < 900; i++) f.step(1 / 72, 14);
    const a = done.find((o) => o.ref === 'in'), b = done.find((o) => o.ref === 'over'); expect(a.p.y).toBeGreaterThan(1.9); expect(hits).toBeGreaterThan(0); expect(b.p.y).toBeLessThan(0.6); expect(b.on).toBe('floor');
  });
});
