// What a player would notice, checked from inside the page after every frame. Used by stress.mjs.
// Limits are chosen from the player's side: what the eye or the hand feels as wrong, not what the game happens to manage.
export const LIMITS = {
  JOINT: 0.05, // metres two bones may come apart at a joint (times body size): about the width of an elbow. More is seen as a stretched limb
  TORN: 0.15, // and this far apart for even one frame is a limb torn off
  TREMBLE: 0.004, // metres a hand, foot or head of a body lying down may jump back and forth from frame to frame
  LEAP: 0.35, // metres a body may move in one frame beyond what its speed explains
  SUNK: 0.25, // metres the middle of a bone may be under the road
  VIEW: 0.3, // metres the player may be moved in one frame without a speed or a travel that explains it
  DEEP: 0.3, INSIDE: 0.5, // metres in a wall, and seconds he may stay there
  HOLE: 0.45, // metres by which the drawn ground may lie below where it should be
  SPEED: 90, // m/s for loose bodies near the player; nothing in the game throws that hard on purpose
  DRIFT: 0.75, // metres someone who stands still may wander
  FROZEN: 1.5, // seconds an enemy may hang in the air without moving
  ASLEEP: 20, // seconds from the last blow until a body has come to rest, got up or gone
};

/** Runs in the page. Installs window.W. live keeps the real clock and the worker that bakes the world. */
export const watch = ([seed, LIM, live]) => {
  const g = game, P = g.player, real = performance.now.bind(performance), V = (x = 0, y = 0, z = 0) => P.pos.clone().set(x, y, z), r2 = (x) => Math.round(x * 100) / 100, fin = Number.isFinite;
  let s = seed; Math.random = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), s | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  if (!live) { g.world.worker = null; let fake = 0; performance.now = () => (fake += 0.001); }
  const W = (window.W = { F: {}, M: {}, S: [], cpu: [], t: 0, f: 0, phase: '', real, V, r2, idle: false, ground: 45, probes: 0, ragT: [] });
  /** One fault: how often, how bad at worst, and the first few cases in full. */
  const plain = (d) => (Array.isArray(d) ? d.map(plain) : d && typeof d === 'object' ? String(d.spec?.name ?? d.name ?? d.kind ?? (d.constructor === Object ? Object.entries(d).filter((e) => typeof e[1] !== 'object').map((e) => e.join(' ')).join(', ') : d.constructor?.name)) : d);
  W.note = (k, size, d, where) => { d = plain(d); if (W.pics && where && Math.abs(size) > 1.4 * (W.pics[k]?.size ?? 0) && (W.pics[k]?.n ?? 0) < 4) W.pics[k] = { where: [where.x, where.y, where.z], size: Math.abs(size), n: (W.pics[k]?.n ?? 0) + 1 }; const f = (W.F[k] ??= { n: 0, worst: 0, at: null, ex: [] }); f.n++; if (Math.abs(size) > Math.abs(f.worst)) { f.worst = r2(size); f.at = [r2(W.t), W.phase, d]; } if (f.ex.length < 4 && (!f.ex.length || W.t - f.ex.at(-1)[0] > 0.5)) f.ex.push([r2(W.t), W.phase, r2(size), d]); };
  const top = (k, v) => { if (!(v <= (W.M[k] ?? -Infinity))) W.M[k] = r2(v); };
  const alive = (b) => g.phys.exists(b);

  // ---- people
  { const n = g.combat.spawn('thug', P.pos.x + 30, P.pos.z, 7), r = g.ragdolls.start(n, V(0, 1, 0)); W.plan = r.plan; n.gone = true; g.ragdolls.stop(n); g.combat.npcs.splice(g.combat.npcs.indexOf(n), 1); }
  const J = W.plan.joints, piv = W.plan.parts.map((p) => p.pivot), a = V(), q = P.headQuat.clone(), last = new WeakMap();
  /** Distance between the two ends of a joint. */
  const gap = (pp, pq, cp, j, k) => { const c = piv[j.child], o = piv[j.parent]; a.set((c.x - o.x) * k, (c.y - o.y) * k, (c.z - o.z) * k).applyQuaternion(q.set(pq.x, pq.y, pq.z, pq.w)); return Math.hypot(pp.x + a.x - cp.x, pp.y + a.y - cp.y, pp.z + a.z - cp.z); };
  const TIPS = [2, 4, 6, 8, 10], NAMES = ['pelvis', 'chest', 'head', 'armL', 'foreL', 'armR', 'foreR', 'legL', 'shinL', 'legR', 'shinR'];
  const people = (dt) => {
    const held = [0, 1].map((i) => g.interact.held(i)?.ref);
    for (const r of g.ragdolls.list) {
      const n = r.npc, L = last.get(r) ?? { apart: 0, low: 0, pos: null, tip: r.bodies.map(() => null), d: r.bodies.map(() => null), shake: [], quiet: 0 }, B = r.bodies.map((b) => ({ p: b.translation(), q: b.rotation(), v: b.linvel(), c: b.worldCom() })); last.set(r, L);
      if (B.some((b) => !fin(b.p.x + b.p.y + b.p.z + b.q.w + b.v.x))) { W.note('ragdoll not a number', 1, n.state); continue; }
      let m = 0, mj = null; for (const j of J) { const d = gap(B[j.parent].p, B[j.parent].q, B[j.child].p, j, r.scale) / r.scale; if (d > m) { m = d; mj = j; } } top('joint apart m', m); const who = [n.kind, NAMES[mj?.child], n.state, r.reflex, held.includes(n) ? 'held' : 'free', 'speed ' + r2(Math.hypot(r.vel.x, r.vel.y, r.vel.z))];
      L.apart = m > LIM.JOINT ? L.apart + 1 : 0; if (L.apart === 3) W.note('joint apart for 3 frames', m, who, B[1].p); if (m > LIM.TORN) W.note('joint torn apart', m, who, B[1].p);
      let v = 0, low = 0; for (const b of B) { v = Math.max(v, Math.hypot(b.v.x, b.v.y, b.v.z)); const y = g.ground.cut(b.c.x, b.c.z); if (y > -2) low = Math.max(low, y - b.c.y); } top('ragdoll speed', v); if (v > LIM.SPEED) W.note('ragdoll too fast', v, who);
      L.low = low > LIM.SUNK ? L.low + dt : 0; top('bone under road m', low); if (L.low > 0.3) { W.note('ragdoll in the road', low, who, B[1].p); L.low = -1; }
      // Put somewhere else between two frames
      if (L.pos && dt > 0) for (let i = 0; i < B.length; i++) { const o = L.pos[i], d = Math.hypot(B[i].p.x - o.p.x, B[i].p.y - o.p.y, B[i].p.z - o.p.z), sp = Math.max(Math.hypot(B[i].v.x, B[i].v.y, B[i].v.z), Math.hypot(o.v.x, o.v.y, o.v.z)) + 2; if (d > sp * dt * 1.3 + LIM.LEAP * r.scale) { W.note('ragdoll jumps', d, [...who, NAMES[i], 'up ' + r2(B[i].p.y - o.p.y)], B[1].p); break; } }
      // Trembling: ends of the limbs going back and forth while the body as a whole lies still
      if (L.pos && dt > 0 && dt < 0.03) { const c = Math.hypot(r.vel.x, r.vel.y, r.vel.z); let t = 0; for (const i of TIPS) { const o = L.pos[i], d = V(B[i].c.x - o.c.x, B[i].c.y - o.c.y, B[i].c.z - o.c.z), e = L.d[i]; if (e && d.dot(e) < 0 && d.length() > LIM.TREMBLE && e.length() > LIM.TREMBLE) t = Math.max(t, Math.min(d.length(), e.length())); L.d[i] = d; }
        if (c < 0.6 && r.onFloor && !held.includes(n) && !r.rising && r.reflex !== 'stumble' && r.reflex !== 'steady') { L.shake.push(t); if (L.shake.length > 36) L.shake.shift(); const k = L.shake.filter(Boolean).length; top('tremble share', k / 36); if (L.shake.length === 36 && k > 12) { W.note('lying body trembles', Math.max(...L.shake) * 1000, [...who, 'mm, in ' + k + ' of 36 frames'], B[1].p); L.shake.length = 0; } } else L.shake.length = 0; }
      L.pos = B; const since = r.stun > 0 || held.includes(n) || n.hp > 0 && r.pain > 0.95 ? 0 : (L.quiet += dt); if (since > LIM.ASLEEP) { W.note('ragdoll never ends', since, who); L.quiet = -60; }
    }
    for (const n of g.combat.npcs) {
      const d = n.pos.distanceTo(P.pos); if (!fin(n.pos.x + n.pos.y + n.pos.z + n.vel.x) || n.pose.p.some((p) => !fin(p.x + p.y + p.z)) || n.pose.q.some((p) => !fin(p.x + p.w))) { W.note('person not a number', 1, [n.kind, n.state]); continue; }
      if (d > 60) { last.delete(n); continue; } const L = last.get(n) ?? { hang: 0, apart: 0 }, s0 = L.state; last.set(n, L);
      // The bones as they are drawn, in every state
      let m = 0, mj = null; for (const j of J) { const e = gap(n.pose.p[j.parent], n.pose.q[j.parent], n.pose.p[j.child], j, n.scale) / n.scale; if (e > m) { m = e; mj = j; } } top('drawn joint apart m', m); L.apart = m > LIM.JOINT ? L.apart + 1 : 0; if (L.apart === 3 || (m > LIM.TORN && L.apart < 3)) W.note('drawn limb stretched', m, [n.kind, NAMES[mj.child], n.state, 'from ' + s0], n.pose.p[1]);
      const p = n.pose.p[1]; if (L.p && !n.ragdoll && dt > 0 && n.kind !== 'rival') { const e = Math.hypot(p.x - L.p.x, p.y - L.p.y, p.z - L.p.z), v = Math.hypot(n.vel.x, n.vy, n.vel.z) + 3; if (e > v * dt * 1.3 + LIM.LEAP * n.scale && L.p.distanceTo(L.feet ?? n.pos) < 1.6 * n.scale && (g.combat.sees(n.pos) || d < 8)) W.note('person jumps', e, [n.kind, s0 + ' to ' + n.state, 'up ' + r2(p.y - L.p.y), 'away ' + r2(d), 'feet moved ' + r2(n.pos.distanceTo(L.feet ?? n.pos)), 'feet to chest ' + r2(p.distanceTo(n.pos)), 'was limp ' + !!L.limp, 'before ' + r2(L.p.distanceTo(L.feet ?? n.pos))], p); } (L.feet ??= V()).copy(n.pos); L.limp = !!n.ragdoll; (L.p ??= V()).copy(p); L.state = n.state;
      if (!n.down && !n.gone) { const y = g.ground.heightAt(n.pos.x, n.pos.z); if (n.pos.y < y - 0.3) W.note('person in the road', y - n.pos.y, [n.kind, n.state], n.pos);
        if (n.pos.y > y + 0.6 && n.ice <= 0) { const o = L.still; if (o && n.pos.distanceTo(o) < 0.05) L.hang += dt; else { L.hang = 0; L.still = n.pos.clone(); } if (L.hang > LIM.FROZEN && !g.phys.ray({ x: n.pos.x, y: n.pos.y + 0.5, z: n.pos.z }, { x: 0, y: -1, z: 0 }, 1.1, 0xffff & ~32, n.body ?? undefined)) { W.note('person hangs in the air', n.pos.y - y, [n.kind, n.state], n.pos); L.hang = -9; } } else L.hang = 0; }
    }
  };

  // ---- the player
  let came = -99; const stood = P.pos.clone(); // after a journey the land is drawn coarsely for a few frames: looked at in pictures, that shows as a change of detail and not as a hole
  let quick = 0, dry = -9; g.bus.on('toast', (e) => { if (e.text === 'BACK ON DRY LAND') dry = W.t; }); // the game puts a swimmer ashore, and says so
  const was = V(), vel = V(), anchor = V(); let warps = P.warps, under = 0, inside = 0, blind = 0, down = 0, stray = 0; /* what a hero at full speed runs into may fly off faster than anything thrown */
  const player = (dt) => {
    const p = P.pos; if (![p.x, p.y, p.z, P.vel.x, P.vel.y, P.vel.z, P.eye.x, P.eye.y, P.eye.z, P.gaze.x].every(fin)) { W.note('player not a number', 1, [p.toArray(), P.vel.toArray()]); P.teleport(0, 0.2, 40); return; }
    const v = P.vel.length(), d = p.distanceTo(was), reach = Math.max(v, vel.length()) * dt * 1.1, hero = g.powers.type; top('player speed', v); quick = Math.max(v, quick * 0.995);
    if (P.warps !== warps) { if (P.downed <= 0 && down <= 0 && W.t - dry > 0.2 && hero !== 'purple' && hero !== 'pink') W.note('player teleported', d, [hero, was.toArray().map(r2), p.toArray().map(r2)]); } else if (d > reach + LIM.VIEW && d < 5000 && !P.climbing) (W.trails ??= []).length < 3 && W.trails.push(W.ring.slice(-14)), W.note('player moved without cause', d - reach, [hero, 'by ' + p.clone().sub(was).toArray().map(r2), 'speed ' + r2(v), 'stage ' + g.scaling.power]);
    const gy = g.ground.heightAt(p.x, p.z); under = gy > -2 && p.y < gy - 0.3 ? under + dt : 0; if (gy > -2) top('player under road m', gy - p.y); if (under > 0.3) { W.note('player under the ground', gy - p.y, [hero, r2(p.x), r2(p.z)]); under = -1; }
    if (gy > -2 && P.eye.y < g.ground.cut(P.eye.x, P.eye.z) + 0.02) W.note('eyes under the ground', g.ground.cut(P.eye.x, P.eye.z) - P.eye.y, [hero, r2(g.scaling.scale)]);
    if (W.f % 3 === 0) { let deep = 0, what = ''; const c0 = P.col; g.phys.world.intersectionsWithShape({ x: p.x, y: p.y + P.capsH / 2, z: p.z }, { x: 0, y: 0, z: 0, w: 1 }, c0.shape, (c) => { const o = g.phys.owners.get(c.handle); if (o && (['structure', 'landmark', 'block', 'ground'].includes(o.type) || (o.type === 'prop' && !o.ref.held && g.scaling.power < 1.5))) { const k = c0.contactCollider(c, 0); if (k && -k.distance > deep) { deep = -k.distance; what = o.type + ' ' + (o.ref?.name ?? o.ref?.spec?.name ?? o.ref ?? ''); } } return true; }, undefined, undefined, c0); top('player in solid m', deep);
      if (deep > LIM.DEEP) { inside += dt * 3; if (inside > LIM.INSIDE) { W.note('player inside ' + what.split(' ')[0], deep, [hero, what, 'stage ' + g.scaling.power, 'scale ' + r2(g.scaling.scale)]); inside = -2; } } else inside = Math.min(0, inside + dt);
      let wall = null; g.phys.world.intersectionsWithPoint(P.eye, (c) => { const o = g.phys.owners.get(c.handle); if (o && ['structure', 'landmark', 'ground', 'block'].includes(o.type)) wall = o; return !wall; }); blind = wall ? blind + dt * 3 : 0; if (blind > 0.25) { W.note('eyes inside ' + wall.type, blind, [hero, wall.ref?.spec?.name ?? wall.ref ?? '', 'scale ' + r2(g.scaling.scale)]); blind = -2; } }
    down = P.downed > 0 ? down + dt : 0; if (down > 4) { W.note('downed for ever', down, hero); down = -99; }
    if (W.idle && P.grounded && !P.shoved) { if (stray === 0) { anchor.copy(p); stray = 1; } else if (Math.hypot(p.x - anchor.x, p.z - anchor.z) > LIM.DRIFT) { W.note('player drifts while standing', p.distanceTo(anchor), [hero, 'stage ' + g.scaling.power]); anchor.copy(p); } } else stray = 0;
  };

  // ---- everything loose
  const bodies = () => {
    let n = 0; const odd = W.odd ??= new Map();
    g.phys.world.bodies.forEach((b) => {
      const t = b.translation(), v = b.linvel(), c = b.numColliders() ? b.collider(0) : null, o = c && g.phys.owners.get(c.handle); n++; if (!fin(t.x + t.y + t.z + v.x + v.y + v.z + b.rotation().w)) { W.note('body not a number', 1, o?.type); return; }
      if (!b.isDynamic() || o?.type === 'block') return; const d = Math.hypot(t.x - P.pos.x, t.z - P.pos.z), name = [o?.type, o?.ref?.name ?? o?.ref?.mat ?? o?.ref?.kind], y = g.ground.cut(t.x, t.z), sp = Math.hypot(v.x, v.y, v.z);
      if (d < 200) top(o?.type + ' speed', sp); if (sp > Math.max(LIM.SPEED, 1.5 * quick) && o?.type !== 'ragdoll' && d < 200) W.note('loose body too fast', sp, name); if (t.y > 900 || t.y < -60) W.note('body outside the world', t.y, [...name, r2(d)]);
      if (o?.type === 'ragdoll') return; const low = y > -2 && t.y < y - 0.5; const k = low ? (odd.get(b.handle) ?? 0) + 1 : 0; if (k) odd.set(b.handle, k); else odd.delete(b.handle); if (k === 3) W.note(d < 300 ? 'body under the ground' : 'body falls through the ground far behind', y - t.y, [...name, 'asleep ' + b.isSleeping(), r2(d)], t);
    });
    return n;
  };
  const DOWN = { x: 0, y: -1, z: 0 };
  const hanging = () => {
    for (const q of g.props.live) { if (!q.body || q.anchored || q.driven || q.held || !q.body.isSleeping() || q.pos.distanceTo(P.pos) > 90) continue; const t = q.body.translation(), lo = Math.hypot(...q.type.half); if (g.phys.ray(t, DOWN, lo + 0.4, 0xffff, q.body)) { q._h = 0; continue; } let touch = 0; for (let i = 0; i < q.body.numColliders(); i++) g.phys.world.contactPairsWith(q.body.collider(i), () => touch++); if (!touch && (q._h = (q._h ?? 0) + 1) === 3) W.note('thing hangs in the air', t.y - g.ground.cut(t.x, t.z), q.name, t); }
    for (const d of g.destruct.debris) { if (!d.body.isSleeping() || d.held) continue; const t = d.body.translation(); if (g.phys.ray(t, DOWN, d.size + 0.6, 0xffff, d.body)) { d._h = 0; continue; } let n = 0; g.phys.world.contactPairsWith(d.body.collider(0), (c) => g.phys.world.contactPair(d.body.collider(0), c, (m) => (n += m.numContacts()))); if (!n && (d._h = (d._h ?? 0) + 1) === 3) W.note('debris hangs in the air', t.y, [r2(d.size), d.mat], t); }
  };
  const matrices = () => {
    const S = g.shards.bodyData; for (let i = 0; i < S.length; i++) if (!fin(S[i])) { W.note('drawn piece not a number', 1, 'slot ' + (i >> 3)); break; }
    for (const [k, e] of Object.entries(g.props.meshes)) { const m = e.mesh.instanceMatrix.array, n = e.mesh.count * 16; for (let i = 0; i < n; i++) if (!fin(m[i])) { W.note('drawn thing not a number', 1, k); break; } }
    g.render.scene.traverse((o) => { const e = o.matrixWorld.elements; if (!fin(e[0] + e[5] + e[10] + e[12] + e[13] + e[14])) W.note('matrix not a number', 1, o.type + ' ' + o.name); });
  };

  // ---- is the ground there, for the eye and for the feet
  const gl = {}, N = 96;
  const setup = () => {
    const pipe = g.render.pipeline, RT = pipe.hdr.constructor, SM = pipe.out.constructor; gl.rt = new RT(N, N, { type: 1015, format: 1023, minFilter: 1003, magFilter: 1003, depthBuffer: true }); gl.buf = new Float32Array(N * N * 4);
    const mk = (shard, top) => new SM({ side: 2, uniforms: { uTop: { value: 0 } }, vertexShader: `${shard ? 'attribute vec4 aData;' : ''} varying vec3 w; varying float b; void main(){ vec4 p = modelMatrix * vec4(position, 1.0); w = p.xyz; b = ${shard ? 'aData.z + mod(aData.w, 8.0) * 256.0' : '0.0'}; gl_Position = projectionMatrix * viewMatrix * p; }`, fragmentShader: `uniform float uTop; varying vec3 w; varying float b; void main(){ if (b > 0.5${top ? ' || w.y > uTop' : ''}) discard; gl_FragColor = vec4(w, 1.0); }`, toneMapped: false });
    gl.m = { top: [mk(0, 1), mk(1, 1)], eye: [mk(0, 0), mk(1, 0)] }; const O = g.render.sun.shadow.camera.constructor, C = g.render.camera.constructor; gl.top = new O(-24, 24, 24, -24, 0.1, 400); gl.eye = new C(80, 1, 0.05, 400); for (const c of [gl.top, gl.eye]) { c.matrixAutoUpdate = true; c.layers.set(20); }
  };
  const paint = (cam, kind, top) => {
    const { renderer: r, scene } = g.render, list = [], bg = scene.background, fog = scene.fog, xr = r.xr.enabled, to = r.getRenderTarget(), auto = r.autoClear, sh = r.shadowMap.needsUpdate, cc = r.getClearAlpha(), col = scene.children[0].position.constructor && g.render.sun.color.clone(); r.getClearColor(col);
    scene.traverse((o) => { const at = o.geometry?.attributes; if (o.isMesh && !o.isInstancedMesh && at && (at.aSplat || (at.aTint && at.aData))) list.push([o, o.material, o.layers.mask]); }); for (const e of list) { e[0].material = gl.m[kind][e[0] === g.shards.mesh ? 1 : 0]; e[0].layers.enable(20); } for (const m of gl.m[kind]) m.uniforms.uTop.value = top ?? 0;
    scene.background = null; scene.fog = null; r.xr.enabled = false; r.shadowMap.needsUpdate = false; r.autoClear = true; r.setClearColor(0, 0); r.setRenderTarget(gl.rt); cam.updateMatrixWorld(true); r.render(scene, cam); r.readRenderTargetPixels(gl.rt, 0, 0, N, N, gl.buf);
    r.setRenderTarget(to); r.setClearColor(col, cc); r.autoClear = auto; r.shadowMap.needsUpdate = sh; r.xr.enabled = xr; scene.background = bg; scene.fog = fog; for (const [o, m, l] of list) { o.material = m; o.layers.mask = l; }
  };
  let bad = new Map();
  W.probe = () => {
    if (!gl.rt) setup(); g.shards.flush(); const p = P.pos, B = gl.buf, now = new Map(); W.probes++;
    // From above: the highest drawn thing that is not above the road, in squares of half a metre
    let hi = -99; for (let i = 0; i < 64; i++) hi = Math.max(hi, g.ground.cut(p.x + ((i % 8) - 3.5) * 6.8, p.z + ((i >> 3) - 3.5) * 6.8)); const seen = g.ground.cut(p.x, p.z) > -2 || hi > -2;
    if (seen) { gl.top.position.set(p.x, hi + 100, p.z); gl.top.up.set(0, 0, -1); gl.top.lookAt(p.x, 0, p.z); paint(gl.top, 'top', hi + 0.6); let miss = 0, deep = 0;
      for (let i = 0; i < N * N; i++) { const u = ((i % N) + 0.5) / N * 48 - 24, v = (Math.floor(i / N) + 0.5) / N * 48 - 24, x = p.x + u, z = p.z - v, y = g.ground.cut(x, z); if (y < -2) continue; const d = B[i * 4 + 3] > 0.5 ? y - B[i * 4 + 1] : 99; if (d > LIM.HOLE) { const k = Math.round(x * 2) + ',' + Math.round(z * 2); now.set(k, [d, x, z]); miss++; deep = Math.max(deep, d); } }
      W.M['missing ground m2'] = Math.max(W.M['missing ground m2'] ?? 0, miss / 4); let stay = 0, w = null; for (const [k, e] of now) if (bad.has(k)) { stay++; if (!w || Math.hypot(e[1] - p.x, e[2] - p.z) < Math.hypot(w[1] - p.x, w[2] - p.z)) w = e; } if (stay > 2) W.note('ground not drawn', stay / 4, ['m2, nearest ' + r2(Math.hypot(w[1] - p.x, w[2] - p.z)) + ' m away', w[0] > 98 ? 'nothing there' : 'lower by ' + r2(w[0]), [r2(w[1]), r2(w[2])], 'pool ' + r2(g.shards.load)], { x: w[1], y: g.ground.cut(w[1], w[2]), z: w[2] }); }
    bad = now;
    // Through his own eyes, looking a little down, each time another way round
    const yaw = W.probes * 1.9; gl.eye.position.copy(P.eye); gl.eye.up.set(0, 1, 0); gl.eye.lookAt(P.eye.x - Math.sin(yaw) * 10, P.eye.y - 4.5, P.eye.z - Math.cos(yaw) * 10); paint(gl.eye, 'eye'); let see = 0, w = null;
    for (let i = 0; i < N * N; i++) { const x = B[i * 4], y = B[i * 4 + 1], z = B[i * 4 + 2]; if (B[i * 4 + 3] < 0.5) { const d = V(((i % N) + 0.5) / N * 2 - 1, (Math.floor(i / N) + 0.5) / N * 2 - 1, 0.5).unproject(gl.eye).sub(P.eye).normalize(); if (d.y > -0.12) continue; let t = 0.5; while (t < 60 && P.eye.y + d.y * t > g.ground.cut(P.eye.x + d.x * t, P.eye.z + d.z * t)) t += 0.5; if (t >= 60) continue; /* from a mountain top a look slightly down meets no ground for a kilometre: the ray is walked along the real ground */ if (g.ground.cut(P.eye.x + d.x * t, P.eye.z + d.z * t) < -2) continue; see++; w ??= ['nothing drawn', r2(t)]; } else { if (Math.hypot(x - P.eye.x, z - P.eye.z) > 60) continue; const c = g.ground.cut(x, z); if (c > -2 && y < c - LIM.HOLE * 1.5) { see++; w ??= ['seen through the road', r2(c - y), r2(Math.hypot(x - P.eye.x, z - P.eye.z))]; } } }
    top('hole in the view %', (see / N / N) * 100); if (see > 46) W.note('hole in the ground seen', (see / N / N) * 100, ['% of the view', ...w]);
    // For the feet
    for (let i = 0; i < 20; i++) { const a = i * 2.4, r = Math.sqrt(i) * 3, x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r, y = g.ground.cut(x, z); if (y < -2) continue; const h = g.phys.ray({ x, y: y + 1.2, z }, DOWN, 3, 1); if (!h || 1.2 - h.t < -0.5) { const k = `${Math.round(x)},${Math.round(z)}`; if (W.thin?.[0] === k) W.note('ground not solid', h ? h.t - 1.2 : 99, [r2(x), r2(z), 'away ' + r2(r)]); W.thin = [k]; break; } }
  };

  // ---- one frame
  let errors = 0;
  /** With --pics: the first case of each fault, seen from a few steps away, on the frame it happened. */
  const snap = () => { for (const [k, o] of Object.entries(W.pics)) { if (o.pic) continue; const [x, y, z] = o.where, d = V(P.eye.x - x, 0, P.eye.z - z), l = Math.hypot(d.x, d.z) || 1; const his = [...g.avatar.c.parts, ...g.avatar.c.heads].filter((m) => m.visible); for (const m of his) m.visible = false; o.pic = window.view([x + (d.x / l) * 3.2, y + 1, z + (d.z / l) * 3.2], [x, y, z], 60); for (const m of his) m.visible = true; } }; W.snap = () => snap();
  // The last 40 frames of the player, kept so that a jump explains itself: height, ground height, solid ground under him, speed up, standing
  const by = {}; for (const k of ['free', 'surface']) { const f = P[k].bind(P); P[k] = (...a) => { const y = P.pos.y, r = f(...a); by[k] = P.pos.y - y; if (k === 'free' && Math.abs(by[k]) > 0.02) by.what = P.inside.map((c) => { const o = g.phys.owners.get(c.handle), t = c.translation(); return `${o?.type} ${o?.ref?.kind ?? o?.ref?.p?.m ?? ''} ${r2(t.y)}`; }).join('+'); return r; }; } // who moved him
  W.ring = []; const trail = () => { const p = P.pos, h = g.phys.ray({ x: p.x, y: p.y + 2, z: p.z }, { x: 0, y: -1, z: 0 }, 12, 1); W.ring.push([r2(p.x), r2(p.y), r2(p.z), 'ground ' + r2(g.ground.heightAt(p.x, p.z)), h ? `${h.owner?.type} ${r2(p.y + 2 - h.t)}` : 'nothing solid', 'vy ' + r2(P.vel.y), P.grounded ? 'stands' : 'air', 'up by pushing out ' + r2(by.free ?? 0), 'by surface ' + r2(by.surface ?? 0), Math.abs(by.free ?? 0) > 0.02 ? by.what : ''].join(' ')); if (W.ring.length > 40) W.ring.shift(); };
  W.step = (dt) => {
    if (stood.distanceTo(P.pos) > 50) came = W.f; was.copy(P.pos); vel.copy(P.vel); warps = P.warps; const t0 = real(); try { g.update(dt); } catch (e) { errors++; W.note('exception', 1, String(e.stack ?? e).replace(/http\S*assets.[^:]*/g, '').slice(0, 700)); if (errors > 40) throw e; }
    W.cpu.push(real() - t0); if (!(W.f % 3) || P.pos.distanceTo(was) > 0.06 && P.vel.length() < 3) trail(); W.t += dt; W.f++; const d = Math.min(dt, 0.05) * g.slowmo.world; player(Math.min(dt, 0.05)); people(Math.min(dt, 0.05) * (g.hitStop > 0 ? 0.12 : 1) * g.slowmo.world || d);
    if (W.f % 12 === 0) bodies(); if (W.f % 36 === 0) hanging(); if (W.f % 72 === 0) matrices(); if (W.ground && W.f % W.ground === 0 && W.f - came > 20) W.probe(); if (g.perf.hold && (g.perf.step || g.perf.quality < 1)) W.note('quality moved although held', g.perf.step, g.perf.quality);
    for (const u of g.destruct.loose.pieces) if (u.age > 30 && !u._o) { u._o = 1; W.note('scrap never lands', u.age, [r2(u.p.y), r2(Math.hypot(u.v.x, u.v.y, u.v.z))]); }
    for (const b of g.structural.blocks) { const o = b.body.translation(), e = (b._w ??= { y: o.y, t: 0 }); if (Math.abs(o.y - e.y) < 0.15) { e.t += d; if (e.t > 1.5 && b.age > 1) { W.note('building part stands still in the air', o.y, [b.s.spec.name, 'age ' + r2(b.age)], o); e.t = -9; } } else { e.y = o.y; e.t = 0; } }
    if (W.pics) snap(); stood.copy(P.pos);
  };
  /** Plays a generator of frames: each value it gives is the length of the next one. Returns true once it has ended. */
  W.play = (it, n) => { for (let i = 0; i < n; i++) { const r = it.next(); if (r.done) return true; W.step(r.value ?? 1 / 72); } return false; };
  /** How much there is of everything. gc has to be exposed for the heap to mean anything. */
  W.sample = (label) => {
    g.draw(); window.gc?.(); const w = g.phys.world, i = g.render.renderer.info; let b = 0, dyn = 0, c = 0, o = 0; w.bodies.forEach((x) => { b++; if (x.isDynamic()) dyn++; }); w.colliders.forEach(() => c++); g.render.scene.traverse(() => o++);
    const q = { label, t: r2(W.t), bodies: b, dynamic: dyn, colliders: c, owners: g.phys.owners.size, joints: w.impulseJoints.len(), props: g.props.live.size, debris: g.destruct.debris.length, rubble: g.destruct.rubble.length, loose: g.destruct.loose.pieces.length, pool: r2(g.shards.load), slots: g.shards.slotsLeft, npcs: g.combat.npcs.length, ragdolls: g.ragdolls.list.length, structures: g.city.structures.length, objects: o, geometries: i.memory.geometries, textures: i.memory.textures, programs: i.programs?.length, heap: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : 0 }; W.S.push(q); return q;
  };
  W.result = () => { const c = [...W.cpu].sort((x, y) => x - y), at = (k) => +(c[Math.min(c.length - 1, Math.floor(c.length * k))] ?? 0).toFixed(1); return { trails: W.trails, faults: W.F, max: W.M, series: W.S, frames: W.f, seconds: r2(W.t), probes: W.probes, cpu: { avg: +(c.reduce((x, y) => x + y, 0) / (c.length || 1)).toFixed(2), p95: at(0.95), p99: at(0.99), max: at(1) } }; };
};
