import { Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Npc, poseNpc } from '../../src/combat/Npc';
import { PIVOT, newPose } from '../../src/combat/HumanoidRenderer';

const DT = 1 / 72, PARENT = [-1, 0, 1, 1, 3, 1, 5, 0, 7, 0, 9], SOLE = new Vector3(0.005, 0.085 - PIVOT[10][1], 0.01);
/** How far the worst joint of a drawn body stands open. */
const open = (n: Npc) => Math.max(...PARENT.map((a, i) => (a < 0 ? 0 : new Vector3(...PIVOT[i]).sub(new Vector3(...PIVOT[a])).multiplyScalar(n.scale).applyQuaternion(n.pose.q[a]).add(n.pose.p[a]).distanceTo(n.pose.p[i]))));
const ankles = (n: Npc) => [8, 10].map((i) => SOLE.clone().multiplyScalar(n.scale).applyQuaternion(n.pose.q[i]).add(n.pose.p[i]));
const stand = (kind: 'thug' | 'brute' = 'thug') => { const n = new Npc(kind); for (let i = 0; i < 60; i++) poseNpc(n, DT); return n; };
const blow = (n: Npc, k = 1.4) => n.r.take('body', new Vector3(0.6, 0.1, -0.8).normalize(), k, 0.6, 1);

describe('a body that is struck on its feet', () => {
  it('keeps its legs in its hips and its feet on the ground', () => {
    for (const kind of ['thug', 'brute'] as const) { const n = stand(kind), at = ankles(n); let gap = 0, slid = 0; blow(n); for (let i = 0; i < 40; i++) { poseNpc(n, DT); n.r.apply(n, DT); gap = Math.max(gap, open(n)); ankles(n).forEach((p, k) => { slid = Math.max(slid, p.distanceTo(at[k])); }); } expect(gap).toBeLessThan(0.002); expect(slid).toBeLessThan(0.12 * n.scale); }
  });
  it('bends within three frames, and not all in one', () => {
    const n = stand(), a = n.pose.p[2].clone(), far: number[] = []; n.r.hold = 0.1; blow(n); for (let i = 0; i < 6; i++) { poseNpc(n, 1e-6); n.r.apply(n, DT); far.push(n.pose.p[2].distanceTo(a)); }
    expect(far[2]).toBeGreaterThan(0.15); expect(far[0]).toBeLessThan(far[2] * 0.55); expect(Math.abs(far[5] - far[2])).toBeLessThan(0.05);
  });
});
describe('getting up', () => {
  it('takes the blend out of lying down to its end, wherever he goes meanwhile', () => {
    const n = stand(), from = newPose(), q = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -1.5); from.p.forEach((p, i) => { p.set(...PIVOT[i]).applyQuaternion(q).setY(0.2); from.q[i].copy(q); }); n.from = from; n.go('getup'); for (let i = 0; i < 20; i++) poseNpc(n, DT);
    n.go('stagger'); n.vel.set(9, 0, 0); let jump = 0, was = n.pose.p[0].clone(); for (let i = 0; i < 200; i++) { n.pos.x += 9 * DT; poseNpc(n, DT); jump = Math.max(jump, n.pose.p[0].distanceTo(was)); was = n.pose.p[0].clone(); }
    expect(n.from).toBeNull(); expect(Math.hypot(n.pose.p[0].x - n.pos.x, n.pose.p[0].z - n.pos.z)).toBeLessThan(0.3); expect(jump).toBeLessThan(0.25);
  });
});
