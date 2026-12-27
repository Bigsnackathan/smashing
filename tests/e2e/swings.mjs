// Scripted arms for a pretend headset. Hands move in tracking space at a chosen frame rate, exactly as controllers report them,
// so the whole path from controller to blow is measured without needing a real session.
/** Runs in the page. Installs window.arms. */
export const install = () => {
  const g = game, V = (x, y, z) => g.player.pos.clone().set(x, y, z);
  Object.defineProperty(g.vr, 'active', { get: () => window.vrOn !== false, configurable: true });
  const hands = [V(-0.22, 1.05, -0.2), V(0.22, 1.05, -0.2)], pad = { snap: 0, turn: 0, move: [0, 0], trigger: [0, 0] };
  g.vr.poll = (s) => { for (let i = 0; i < 2; i++) { const h = s.hands[i]; h.pos.copy(hands[i]); h.tracked = true; h.grip = 0; h.trigger = pad.trigger[i]; h.cast = h.trigger > 0.55; h.aim.set(0, 0, -1); } s.snap = pad.snap; pad.snap = 0; s.turn = pad.turn; s.move.x = pad.move[0]; s.move.y = pad.move[1]; s.bothTriggers = false; };
  g.render.camera.position.set(0, 1.585, 0); g.render.camera.quaternion.identity(); g.player.thirdPerson = false; g.settings.set('response', 'peaceful');
  const rest = () => { hands[0].set(-0.22, 1.05, -0.2); hands[1].set(0.22, 1.05, -0.2); };
  const ev = { hit: [], fist: [], hurt: 0 }; let frame = 0; g.bus.on('enemyHit', (e) => ev.hit.push({ f: frame, p: e.p.clone(), e: e.energy, ko: e.ko })); g.bus.on('punchHit', (e) => ev.fist.push({ f: frame, p: e.p.clone(), hand: e.hand }));
  const step = (n, dt) => { for (let i = 0; i < n; i++) { frame++; g.update(dt); } };
  /** Real metres in front of the player for a world point. */
  const local = (p) => { const S = g.scaling.rigScale, y = g.player.yaw, x = (p.x - g.player.pos.x) / S, z = (p.z - g.player.pos.z) / S; return V(x * Math.cos(y) - z * Math.sin(y), (p.y - g.player.pos.y) / S, x * Math.sin(y) + z * Math.cos(y)); };
  const clean = () => { for (const n of [...g.combat.npcs]) n.gone = true; rest(); g.player.health = 100; g.player.downed = 0; pad.move = [0, 0]; pad.turn = 0; pad.trigger = [0, 0]; if (g.speed.on) g.speed.on = false; };
  const place = (stage, x = 690, z = 50) => { clean(); g.transform.seq = null; go(stage); g.player.yaw = g.desktop.yaw = 0; g.player.teleport(x, g.ground.heightAt(x, z) + 0.05, z); step(26, 1 / 72); };
  const ease = (t) => t * t * (3 - 2 * t);
  /** Each move: where the fist starts and how it travels to and past the aim point T (real metres). */
  const MOVES = {
    jab: { t: 0.13, back: 0.2, from: (T, s) => V(s * 0.18, T.y * 0.4 + 0.8, T.z * 0.25), over: 0.05 },
    slowjab: { t: 0.24, back: 0.3, from: (T, s) => V(s * 0.18, T.y * 0.4 + 0.8, T.z * 0.25), over: 0.03 },
    hook: { t: 0.2, back: 0.3, from: (T, s) => V(s * 0.5, T.y, T.z * 0.45), over: 0.22, bow: (T, s) => V(s * 0.28, 0, -0.18) },
    uppercut: { t: 0.18, back: 0.3, from: (T, s) => V(s * 0.12, T.y - 0.5, T.z * 0.55), over: 0.16, bow: () => V(0, -0.1, -0.12) },
    overhead: { t: 0.2, back: 0.35, from: (T, s) => V(s * 0.16, T.y + 0.65, T.z * 0.4), over: 0.12, bow: () => V(0, 0.12, -0.1) },
    push: { t: 1.0, back: 0.8, from: (T, s) => V(s * 0.15, T.y, T.z * 0.4), over: 0.05 },
  };
  /** Swings one or both hands at a point and reports what happened and when. */
  const swing = (name, n, { hz = 72, hand = 1, part = 1, dx = 0, dy = 0 } = {}) => {
    const M = MOVES[name], dt = 1 / hz, sides = hand === 2 ? [0, 1] : [hand], goal = n.pose.p[part].clone(); goal.y += (part === 2 ? 0.1 : 0.14) * n.scale + dy; goal.x += dx; const T = local(goal), len = Math.hypot(T.x, T.z); if (len > 0.68) { T.x *= 0.68 / len; T.z *= 0.68 / len; }
    const plan = sides.map((i) => { const s = i ? 1 : -1, A = M.from(T, s), E = T.clone(), d = T.clone().sub(A), l = d.length(); if (hand === 2) E.x += s * 0.05; E.addScaledVector(d, M.over / l); return { i, A, E, B: M.bow?.(T, s) }; });
    for (const q of plan) for (let k = 0, H = hands[q.i].clone(); k < 24; k++) { hands[q.i].lerpVectors(H, q.A, (k + 1) / 24); step(1, 1 / 72); }
    step(8, dt); const h0 = ev.hit.length, f0 = ev.fist.length, hp = n.hp, start = frame; let touch = -1, react = -1, top = 0, tp = null; const was = n.state, ghost = { scale: n.scale, pose: { p: n.pose.p.map((v) => v.clone()) } }; // where the body stood before anything moved it
    const at = (q, t) => { if (t <= M.t) { const k = ease(Math.min(1, t / M.t)), p = q.A.clone().lerp(q.E, k); if (q.B) p.addScaledVector(q.B, Math.sin(k * Math.PI)); return p; } return q.E.clone().lerp(q.A, ease(Math.min(1, (t - M.t) / M.back))); };
    for (let t = dt; t < M.t + M.back + dt; t += dt) {
      for (const q of plan) hands[q.i].copy(at(q, t)); step(1, dt);
      for (const q of plan) { const h = g.player.hands[q.i]; top = Math.max(top, h.relVel.length() / g.scaling.rigScale); if (touch < 0) { const d = gap(ghost, h.prev, h.world); if (d < h.radius) { touch = frame; tp = h.world.clone(); } } }
      if (react < 0 && (n.hp < hp || n.state !== was || n.flinch.lengthSq() > 0.05)) react = frame;
    }
    const hits = ev.hit.slice(h0), fists = ev.fist.slice(f0); for (const q of plan) hands[q.i].copy(q.A);
    return { touch: touch < 0 ? -1 : touch - start, react: react < 0 ? -1 : react - start, hits: hits.length, fists: fists.length, first: hits.length ? hits[0].f - start : -1, fist: fists.length ? fists[0].f - start : -1, off: hits[0] && tp ? +hits[0].p.distanceTo(tp).toFixed(2) : -1, top: +top.toFixed(1), hp: +(hp - n.hp).toFixed(1), state: n.state };
  };
  /** Distance from a fist's path to the closest bone of a body, less the thickness of that bone. */
  const BONE = [[0, 1, 0.13], [1, 2, 0.15], [2, 2, 0.12]], gap = (n, a, b) => { let m = 9; for (let k = 0; k <= 6; k++) { const p = a.clone().lerp(b, k / 6); for (const [i, j, r] of BONE) { const A = n.pose.p[i].clone(), B = n.pose.p[j].clone(); if (i === 2) { A.y += 0.1 * n.scale; B.y += 0.1 * n.scale; } const d = B.clone().sub(A), L = d.lengthSq(), t = L ? Math.max(0, Math.min(1, p.clone().sub(A).dot(d) / L)) : 0; m = Math.min(m, p.distanceTo(A.addScaledVector(d, t)) - r * n.scale); } } return m; };
  const foe = (kind, d, x = 0) => { const p = g.player.pos, n = g.combat.spawn(kind, p.x + x, p.z - d, 7); n.yaw = Math.PI; n.think = 1e9; return n; };
  window.arms = { hands, pad, ev, step, place, clean, rest, swing, foe, local, V, gap, get frame() { return frame; } };
};
