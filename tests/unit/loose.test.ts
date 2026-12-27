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
