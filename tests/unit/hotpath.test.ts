import { BufferAttribute, BufferGeometry, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { LooseField, RAPIER, World, groups } from 'physx-1';
import { dent } from '../../src/city/PropModels';
import { CELL, TILE, growTile, rawHeight, tileHeights } from '../../src/world/Atlas';

const DT = 1 / 72;
async function world() { const w = new World<any>(); await w.start(-9.81, 3); w.own(w.world.createCollider(RAPIER.ColliderDesc.cuboid(300, 1, 300).setTranslation(0, -1, 0).setCollisionGroups(groups(1, 0xffff))), 'floor'); w.step(DT); return w; }

it('keeps the solver\'s books right without walking the whole world', async () => {
  const w = await world(), n0 = w.world.colliders.len(), b0 = w.world.bodies.len();
  for (let round = 0; round < 5; round++) {
    const bodies = Array.from({ length: 40 }, (_, i) => { const b = w.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(i * 2, 1, 0)); for (const y of [0, 0.6]) w.own(w.world.createCollider(RAPIER.ColliderDesc.cuboid(0.3, 0.3, 0.3).setTranslation(0, y, 0), b), 'box'); return b; });
    const joint = w.world.createImpulseJoint(RAPIER.JointData.spherical({ x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }), bodies[0], bodies[1], true);
    w.step(DT); expect(w.world.colliders.len()).toBe(n0 + 80); expect(bodies[0].numColliders()).toBe(2);
    const handles = bodies.map((b) => b.collider(0).handle); for (const b of bodies) w.world.removeRigidBody(b); w.step(DT);
    expect(w.world.bodies.len()).toBe(b0); expect(w.world.colliders.len()).toBe(n0); expect(w.world.impulseJoints.contains(joint.handle)).toBe(false);
    let left = 0; w.world.forEachCollider((c) => { left++; expect(c.isValid()).toBe(true); }); expect(left).toBe(n0); for (const h of handles) expect(w.world.getCollider(h) ?? null).toBeNull();
  }
});

it('forgets old heaps, however long rubble keeps falling', async () => {
  const f = new LooseField<number>(await world(), 1), heap = (f as unknown as { tops: Map<unknown, unknown> }).tops; f.onRest = () => {};
  for (let k = 0; k < 24; k++) { for (let i = 0; i < 1500; i++) f.add({ x: (i % 50) * 5 - 125, y: 1.5, z: Math.floor(i / 50) * 4 - 60 + k * 0.17 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, 0.1, 1, i); for (let i = 0; i < 260; i++) f.step(DT, 9.81); }
  expect(heap.size).toBeGreaterThan(1000); expect(heap.size).toBeLessThanOrEqual(16000);
}, 20000);

it('dents a car where it was hit, and sends only that part again', () => {
  const g = new BufferGeometry(), P = new Float32Array(300 * 9), N = new Float32Array(300 * 9).fill(0.25);
  for (let t = 0; t < 300; t++) for (let v = 0; v < 3; v++) { P[t * 9 + v * 3] = t * 0.1 + (v === 1 ? 0.1 : 0); P[t * 9 + v * 3 + 1] = 1; P[t * 9 + v * 3 + 2] = v === 2 ? 0.1 : 0; }
  g.setAttribute('position', new BufferAttribute(P, 3)); g.setAttribute('normal', new BufferAttribute(N, 3)); const was = P.slice();
  dent(g, [{ p: new Vector3(10, 1, 0), dir: new Vector3(0, -1, 0), r: 0.5, depth: 0.3 }]);
  let moved = 0; for (let i = 0; i < P.length; i += 3) { const far = Math.abs(was[i] - 10) > 0.7; if (P[i + 1] !== was[i + 1]) { moved++; expect(far).toBe(false); } if (far) expect(N[i]).toBe(0.25); }
  expect(moved).toBeGreaterThan(5); const u = (g.attributes.position as BufferAttribute).updateRanges; expect(u.length).toBe(1); expect(u[0].count).toBeLessThan(200); expect(u[0].start).toBeGreaterThan(700);
});

it('grows the same country row by row as in one go', () => {
  let n = 0; while (!growTile(20, 23, 4)) n++; expect(n).toBeGreaterThan(2); const H = tileHeights(20, 23), W = Math.sqrt(H.length);
  let off = 0; for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) off = Math.max(off, Math.abs(H[j * W + i] - rawHeight(20 * TILE + i * CELL, 23 * TILE + j * CELL)));
  expect(off).toBeLessThan(1e-3); expect(Math.max(...H)).toBeGreaterThan(Math.min(...H));
});
