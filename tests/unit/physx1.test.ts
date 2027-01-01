import { describe, expect, it } from 'vitest';
import { MATERIALS, RAPIER, Ragdoll, StressGraph, World, breakup, groups, hull, humanoid, type PoseLike } from 'physx-1';

const PIV = [[0, 0.93, 0], [0, 1.1, 0], [0, 1.47, 0], [-0.18, 1.375, 0], [-0.44, 1.375, 0], [0.18, 1.375, 0], [0.44, 1.375, 0], [-0.09, 0.9, 0], [-0.095, 0.49, 0], [0.09, 0.9, 0], [0.095, 0.49, 0]];
const DT = 1 / 72, FLOOR = 1, BODY = 2;
/** Standing, arms hanging: a quarter turn of each arm from the T pose. */
function stand(): PoseLike {
  const p = PIV.map(([x, y, z]) => ({ x, y, z })), q = PIV.map(() => ({ x: 0, y: 0, z: 0, w: 1 })), c = Math.cos(0.7), s = Math.sin(0.7);
  for (const [a, f, k] of [[3, 4, 1], [5, 6, -1]]) { q[a] = q[f] = { x: 0, y: 0, z: k * s, w: c }; p[f] = { x: p[a].x - k * 0.26 * Math.cos(1.4), y: p[a].y - 0.26 * Math.sin(1.4), z: 0 }; }
  return { p, q };
}
async function world(floor = true) { const w = new World<any>(); await w.start(-9.81, 3); if (floor) w.own(w.world.createCollider(RAPIER.ColliderDesc.cuboid(50, 1, 50).setTranslation(0, -1, 0).setFriction(0.9).setCollisionGroups(groups(FLOOR, 0xffff))), 'floor'); return w; }
const doll = (w: World, scale = 1, up = 0) => { const pose = stand(); for (const p of pose.p) { p.x *= scale; p.y = p.y * scale + up; p.z *= scale; } return new Ragdoll(w, humanoid(PIV), pose, { groups: groups(BODY, FLOOR), floor: FLOOR, owner: () => 'doll', scale }); };
const run = (w: World, r: Ragdoll, t: number, each?: (t: number) => void) => { for (let i = 0; i < t / DT; i++) { r.update(DT); w.step(DT); r.settle(); each?.(i * DT); } };
const apart = (r: Ragdoll) => { let worst = 0; const pl = r.plan; for (const j of pl.joints) { const a = r.bodies[j.parent], c = r.bodies[j.child].translation(), t = a.translation(), q = a.rotation(), P = pl.parts[j.parent].pivot, C = pl.parts[j.child].pivot, o = [(C.x - P.x) * r.scale, (C.y - P.y) * r.scale, (C.z - P.z) * r.scale], ux = 2 * (q.y * o[2] - q.z * o[1]), uy = 2 * (q.z * o[0] - q.x * o[2]), uz = 2 * (q.x * o[1] - q.y * o[0]); worst = Math.max(worst, Math.hypot(t.x + o[0] + q.w * ux + q.y * uz - q.z * uy - c.x, t.y + o[1] + q.w * uy + q.z * ux - q.x * uz - c.y, t.z + o[2] + q.w * uz + q.x * uy - q.y * ux - c.z)); } return worst / r.scale; };

describe('impacts', () => {
  it('reports the real closing energy, and none for a slide', async () => {
    const w = await world(), b = w.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 2.5, 0)); w.own(w.world.createCollider(RAPIER.ColliderDesc.cuboid(0.5, 0.5, 0.5).setDensity(100), b), 'box'); w.track(b);
    let e = 0, s = 0; for (let i = 0; i < 90; i++) { w.step(DT); for (const c of w.contacts) if (c.energy > e) { e = c.energy; s = c.speed; } }
    expect(s).toBeGreaterThan(5.8); expect(s).toBeLessThan(6.7); expect(e / (0.5 * 100 * s * s)).toBeCloseTo(1, 1);
  });
  it('moves what is led by hand at its own speed when the world is held', async () => {
    const w = await world(), b = w.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 3, 0)), took = 1 / 72, dt = took * 0.1; w.own(w.world.createCollider(RAPIER.ColliderDesc.ball(0.2), b), 'hand'); let x = 0, top = 0;
    for (let i = 0; i < 10; i++) { x += 6 * took; b.setNextKinematicTranslation({ x, y: 3, z: 0 }); w.pace(b, dt, took); w.step(dt); top = Math.max(top, b.linvel().x); expect(b.translation().x).toBeCloseTo(x, 4); } expect(top).toBeGreaterThan(5.9); expect(top).toBeLessThan(6.1);
  });
  it('does not let fast things through thin walls', async () => {
    const w = await world(); w.own(w.world.createCollider(RAPIER.ColliderDesc.cuboid(0.05, 5, 5).setTranslation(5, 5, 0)), 'wall');
    const b = w.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 2, 0).setLinvel(120, 0, 0)); w.own(w.world.createCollider(RAPIER.ColliderDesc.ball(0.1), b), 'shot'); w.track(b, 0.1);
    for (let i = 0; i < 30; i++) w.step(DT); expect(b.translation().x).toBeLessThan(5);
  });
  it('breaks brittle things sooner than tough ones', () => { expect(breakup(MATERIALS.glass, 10, 400)).toBeGreaterThan(breakup(MATERIALS.concrete, 10, 400)); expect(breakup(MATERIALS.metal, 10, 400)).toBe(0); });
});

describe('never breaks down', () => {
  const box = (w: World, x: number, y: number, h = 0.5) => { const b = w.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y, 0)); w.own(w.world.createCollider(RAPIER.ColliderDesc.cuboid(h, h, h).setDensity(100).setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS), b), 'box'); w.track(b, h); return b; };
  it('refuses shapes without volume instead of throwing in the middle of a frame', async () => {
    const w = await world(), of = (p: number[]) => hull(new Float32Array(p)), cube = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 0, 1, 0, 1, 0, 1, 1, 1, 1, 1];
    expect(of([0, 0, 0, 1, 0, 0, 2, 0, 0, 3, 0, 0])).toBeNull(); expect(of([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1])).toBeNull(); expect(of([NaN, ...cube.slice(1)])).toBeNull();
    const d = of(cube); expect(d).not.toBeNull(); w.world.createCollider(d!); w.step(DT);
  });
  it('spreads a hand movement over the steps of a long frame', async () => {
    const w = await world(), b = w.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 3, 0)), at: number[] = []; b.setNextKinematicTranslation({ x: 1, y: 3, z: 0 });
    for (let i = 0; i < 2; i++) { w.glide(i, 2); w.step(DT); at.push(b.translation().x); } expect(at[0]).toBeCloseTo(0.5, 2); expect(at[1]).toBeCloseTo(1, 2);
  });
  it('survives a hand-moved body being replaced between two steps of a long frame', async () => {
    const w = await world(), b = w.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 3, 0)); b.setNextKinematicTranslation({ x: 1, y: 3, z: 0 });
    w.glide(0, 2); w.step(DT); w.removeBody(b); const c = box(w, 9, 3); // the new body gets the place in memory the old one had
    expect(() => { w.glide(1, 2); w.step(DT); }).not.toThrow(); expect(c.translation().x).toBeCloseTo(9, 1);
  });
  it('knows a sleeping body with nothing under it from one that lies on the floor', async () => {
    const w = await world(), up = box(w, 0, 6), low = box(w, 4, 0.5); w.step(DT); up.setTranslation({ x: 0, y: 6, z: 0 }, false); for (const b of [up, low]) { b.setLinvel({ x: 0, y: 0, z: 0 }, false); b.sleep(); } expect(w.hangs(up, 1.2)).toBe(true); expect(w.hangs(low, 1.2)).toBe(false);
  });
  it('reports no impacts for a frozen frame', async () => { const w = await world(); box(w, 0, 2.5); let n = 0; for (let i = 0; i < 90 && !n; i++) { w.step(DT); n = w.contacts.length; } expect(n).toBeGreaterThan(0); w.step(0); expect(w.contacts.length).toBe(0); });
  it('stops a body whose spin has gone to NaN', async () => { const w = await world(), b = box(w, 0, 3); w.step(DT); b.setAngvel({ x: NaN, y: 0, z: 0 }, true); w.step(DT); const v = b.angvel(); expect(Number.isFinite(v.x + v.y + v.z)).toBe(true); });
  it('keeps a body under many blows at once at a believable speed', async () => {
    const w = await world(), r = doll(w, 1, 1); for (let i = 0; i < 6; i++) r.hit({ x: 40, y: 10, z: 0 }, { x: 0, y: 2.2, z: 0 }); let top = 0; run(w, r, 0.5, () => { for (const b of r.bodies) { const v = b.linvel(); top = Math.max(top, Math.hypot(v.x, v.y, v.z)); } }); expect(top).toBeLessThan(115); expect(top).toBeGreaterThan(30);
  });
});

describe('ragdoll', () => {
  it('keeps its joints together and comes to rest after a heavy hit', async () => {
    const w = await world(), r = doll(w); r.will = 0.8; r.hit({ x: 9, y: 4, z: 3 }, { x: 0, y: 1.3, z: 0 }); let worst = 0, top = 0;
    run(w, r, 7, () => { worst = Math.max(worst, apart(r)); const v = r.bodies[4].linvel(); top = Math.max(top, Math.hypot(v.x, v.y, v.z)); });
    expect(worst).toBeLessThan(0.17); expect(top).toBeLessThan(45); expect(r.rest).toBeGreaterThan(0.3);
  });
  it('knees and elbows never bend the wrong way far', async () => {
    const w = await world(), r = doll(w); r.will = 0; r.hit({ x: -4, y: 6, z: 8 }, { x: 0, y: 0.4, z: 0 }); let bad = 0;
    run(w, r, 4, () => { for (const [t, s] of r.plan.legs) { const a = r.bodies[t].rotation(), b = r.bodies[s].rotation(), x = a.w * b.x - a.x * b.w - a.y * b.z + a.z * b.y, v = a.w * b.w + a.x * b.x + a.y * b.y + a.z * b.z; let k = 2 * Math.atan2(x, v); if (k > Math.PI) k -= 2 * Math.PI; if (k < -Math.PI) k += 2 * Math.PI; bad = Math.max(bad, k); } });
    expect(bad).toBeLessThan(0.3);
  });
  it('cannot push itself around in mid air', async () => {
    const w = await world(false); w.world.gravity = { x: 0, y: 0, z: 0 }; const r = doll(w, 1, 5); (w.world as any).gravity = { x: 0, y: -0.001, z: 0 }; const p0 = { ...r.com }; run(w, r, 2); r.update(DT);
    expect(Math.hypot(r.com.x - p0.x, r.com.y - p0.y, r.com.z - p0.z)).toBeLessThan(0.12);
  });
  it('stumbles and stays up after a shove, and falls after a beating', async () => {
    const w = await world(), a = doll(w); a.catchBalance(); a.hit({ x: 0, y: 0, z: 1.6 }, { x: 0, y: 1.3, z: -0.1 }, 0.02); let up = false; run(w, a, 3.5, () => { up ||= a.standing; }); expect(up).toBe(true);
    const v = await world(), b = doll(v); b.catchBalance(); b.hit({ x: 0, y: 1, z: 9 }, { x: 0, y: 1.3, z: -0.1 }); let ok = false; run(v, b, 2.5, () => { ok ||= b.standing; }); expect(ok).toBe(false); expect(b.bodies[1].translation().y).toBeLessThan(0.6);
  });
  it('gets back on its feet from either side', async () => {
    for (const z of [8, -8]) { const w = await world(), r = doll(w); r.hit({ x: 0, y: 2, z }, { x: 0, y: 1.3, z: 0 }); run(w, r, 4); expect(r.bodies[1].translation().y).toBeLessThan(0.7); r.rise(); let t = -1; run(w, r, 4, (k) => { if (r.standing && t < 0) t = k; }); expect(t).toBeGreaterThan(0.5); expect(r.bodies[2].translation().y).toBeGreaterThan(1.1); }
  });
  it('throws its arms toward the ground when it falls', async () => {
    const w = await world(), r = doll(w); let brace = false; r.hit({ x: 0, y: 0.5, z: -6.8 }, { x: 0, y: 1.3, z: 0.1 }, 0.02); let lowest = 9; run(w, r, 1, () => { if (r.reflex === 'brace') { brace = true; lowest = Math.min(lowest, r.bodies[4].translation().y - r.bodies[1].translation().y); } }); expect(brace).toBe(true); expect(lowest).toBeLessThan(0.05);
  });
  /** Struck ten times in two seconds, from every side. */
  const beat = async (each: (r: Ragdoll) => void, dv = 18) => { for (let n = 0; n < 3; n++) { const w = await world(), r = new Ragdoll(w, humanoid(PIV), stand(), { groups: groups(BODY, FLOOR | BODY), floor: FLOOR, owner: () => 'doll' }); r.will = n % 2 ? 0.9 : 0; for (let i = 0; i < 10; i++) { const a = i * 2.4 + n, p = r.bodies[[2, 1, 8, 4][i % 4]].translation(), d = { x: Math.cos(a), y: 0.25, z: Math.sin(a) }; r.hit({ x: d.x * dv, y: d.y * dv, z: d.z * dv }, { x: p.x - d.x * 0.1, y: p.y, z: p.z - d.z * 0.1 }); for (let k = 0; k < 14; k++) { r.update(DT); w.step(DT); r.settle(); each(r); } } w.world.free(); } };
  const rel = (r: Ragdoll, j: { parent: number; child: number }) => { const p = r.bodies[j.parent].rotation(), c = r.bodies[j.child].rotation(); return { x: p.w * c.x - p.x * c.w - p.y * c.z + p.z * c.y, y: p.w * c.y + p.x * c.z - p.y * c.w - p.z * c.x, z: p.w * c.z - p.x * c.y + p.y * c.x - p.z * c.w, w: p.w * c.w + p.x * c.x + p.y * c.y + p.z * c.z }; };
  it('stays in one piece under blow after blow', async () => { let worst = 0; await beat((r) => { worst = Math.max(worst, apart(r)); }); expect(worst).toBeLessThan(0.03); });
  it('a beating bends no neck, spine, shoulder or knee further than a little past its range', async () => {
    let worst = 0; await beat((r) => { for (const j of r.plan.joints) { const q = rel(r, j); if (j.kind === 'hinge') { let a = 2 * Math.atan2(q.x, q.w); if (a > Math.PI) a -= 2 * Math.PI; if (a < -Math.PI) a += 2 * Math.PI; worst = Math.max(worst, a - j.max!, j.min! - a); continue; }
      const e = r.plan.parts[j.child].end, l = Math.hypot(e.x, e.y, e.z), a = { x: e.x / l, y: e.y / l, z: e.z / l }, tx = 2 * (q.y * a.z - q.z * a.y), ty = 2 * (q.z * a.x - q.x * a.z), tz = 2 * (q.x * a.y - q.y * a.x), c = j.centre!; worst = Math.max(worst, Math.acos(Math.max(-1, Math.min(1, (a.x + q.w * tx + q.y * tz - q.z * ty) * c.x + (a.y + q.w * ty + q.z * tx - q.x * tz) * c.y + (a.z + q.w * tz + q.x * ty - q.y * tx) * c.z))) - j.swing!); } }); expect(worst).toBeLessThan(0.45);
  });
  it('lands at high speed without coming apart or going through the ground', async () => {
    for (let n = 0; n < 6; n++) { const w = await world(), r = doll(w, 1, 2); for (const b of r.bodies) { b.setLinvel({ x: n * 4, y: -25 - n * 6, z: 3 }, true); b.setAngvel({ x: n, y: 2, z: -n }, true); } let worst = 0; for (let i = 0; i < 90; i++) { r.update(DT); w.step(DT); r.settle(); worst = Math.max(worst, apart(r)); } expect(worst).toBeLessThan(0.05); for (const b of r.bodies) expect(b.worldCom().y).toBeGreaterThan(-0.02); w.world.free(); }
  });
  it('is stopped by a thin wall as a whole', async () => {
    for (const v of [15, 30, 45, 60]) { const w = await world(); w.own(w.world.createCollider(RAPIER.ColliderDesc.cuboid(0.06, 6, 20).setTranslation(3, 6, 0).setCollisionGroups(groups(FLOOR, 0xffff))), 'wall'); const r = doll(w, 1, 0.5); for (const b of r.bodies) b.setLinvel({ x: v, y: 1, z: 0 }, true); let worst = 0; for (let i = 0; i < 80; i++) { r.update(DT); w.step(DT); r.settle(); worst = Math.max(worst, apart(r)); } for (const b of r.bodies) expect(b.worldCom().x).toBeLessThan(3); expect(worst).toBeLessThan(0.05); w.world.free(); }
  });
  it('carries the weight of each bone in the middle of that bone', async () => {
    const w = await world(), r = doll(w); w.step(1e-5); r.bodies.forEach((b, i) => { const e = r.plan.parts[i].end, c = b.localCom(); expect(Math.hypot(c.x - e.x / 2, c.y - e.y / 2, c.z - e.z / 2)).toBeLessThan(0.001); });
  });
  it('a car comes to lie on top of a body, not inside it', async () => {
    const w = await world(), pose = stand(), r = new Ragdoll(w, humanoid(PIV), pose, { groups: groups(BODY, 0xffff), floor: FLOOR, grab: 4, owner: () => 'doll' }); r.will = 0; r.hit({ x: 0, y: 1, z: 5 }, { x: 0, y: 1.3, z: 0 }); const go = (t: number, each?: () => void) => { for (let i = 0; i < t / DT; i++) { r.update(DT); w.step(DT); r.settle(); each?.(); } }; go(2);
    const h = r.bodies[0].translation(), car = w.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(h.x, 1.6, h.z)); w.own(w.world.createCollider(RAPIER.ColliderDesc.cuboid(0.9, 0.65, 2.2).setMass(1300).setCollisionGroups(groups(4, 0xffff)), car), 'car'); w.track(car, 0.5); go(2);
    let deep = 0; go(1, () => { for (const b of r.bodies) w.world.contactPairsWith(b.collider(0), (o) => w.world.contactPair(b.collider(0), o, (m) => { if (w.owners.get(o.handle) === 'car') for (let k = 0; k < m.numContacts(); k++) deep = Math.max(deep, -m.contactDist(k)); })); });
    expect(deep).toBeLessThan(0.015); expect(r.pinned).toBe(true); w.removeBody(car); go(0.5); expect(r.pinned).toBe(false);
  });
  it('draws a whole skeleton even if the solver has left it open', async () => {
    const w = await world(), r = doll(w), P = stand(); r.bodies[4].setTranslation({ x: -2, y: 1, z: 0 }, true); r.write(P); expect(Math.hypot(P.p[4].x - P.p[3].x, P.p[4].y - P.p[3].y, P.p[4].z - P.p[3].z)).toBeCloseTo(0.26, 3);
  });
  it('works for giants too', async () => { const w = await world(), r = doll(w, 1.6); r.hit({ x: 6, y: 5, z: 0 }, { x: 0, y: 2, z: 0 }); let worst = 0; run(w, r, 5, () => (worst = Math.max(worst, apart(r)))); expect(worst).toBeLessThan(0.17); });
});

/** A square tower: walls on four sides, floor plates between them. */
function tower(floors: number, bays = 4) {
  const g = new StressGraph(), base = g.node({ x: 0, y: -1, z: 0 }, 0, null, true), walls: number[][] = [];
  for (let f = 0; f < floors; f++) {
    const row: number[] = []; for (let s = 0; s < 4; s++) for (let b = 0; b < bays; b++) { const t = (b + 0.5) * 4 - bays * 2, r = bays * 2; row.push(g.node({ x: s === 0 ? t : s === 1 ? r : s === 2 ? -t : -r, y: f * 3 + 1.5, z: s === 0 ? r : s === 1 ? -t : s === 2 ? -r : t }, 4000, { f, s, b })); }
    const slab = g.node({ x: 0, y: f * 3 + 3, z: 0 }, 60000, { f, slab: true }); row.forEach((w, i) => { g.bond(w, f ? walls[f - 1][i] : base, 40, f); g.bond(w, slab, 6); g.bond(w, row[(i + 1) % row.length], 5); }); walls.push(row);
  }
  g.design(); return { g, walls };
}
describe('stress', () => {
  it('can be designed a little at a time, and the design put on a second tower of the same plan', () => {
    const a = tower(12).g, b = tower(12).g, c = tower(12).g; a.design(); for (const q of b.nodes) q.u = 0; let n = 0; for (const _ of b.designing(1)) n++; expect(n).toBeGreaterThan(3); a.bonds.forEach((q, i) => expect(b.bonds[i].cap).toBeCloseTo(q.cap, 3));
    expect(c.adopt(a.plan)).toBe(true); expect(c.relax().worst).toBeCloseTo(a.relax().worst, 3); expect(tower(5).g.adopt(a.plan)).toBe(false);
  });
  it('leaves an undamaged tower alone', () => { const { g } = tower(12), r = g.relax(); expect(r.broken.length).toBe(0); expect(r.islands.length).toBe(0); expect(r.worst).toBeLessThan(0.7); });
  it('survives a lost wall bay but not a lost side', () => {
    const { g, walls } = tower(10); g.remove(walls[0][1]); let fell = 0; for (let i = 0; i < 60; i++) fell += g.relax().islands.reduce((a, x) => a + x.length, 0); expect(fell).toBeLessThan(4);
    for (let i = 0; i < 6; i++) if (g.nodes[walls[0][i]].alive) g.remove(walls[0][i]); let n = 0; for (let i = 0; i < 400; i++) n += g.relax().islands.reduce((a, x) => a + x.length, 0); expect(n).toBeGreaterThan(100);
  });
  it('drops only what was cut loose', () => { const { g, walls } = tower(5); for (const w of walls[4]) g.remove(w); const r = g.relax(); expect(r.islands.flat().every((n) => n.ref.f === 4)).toBe(true); });
});
