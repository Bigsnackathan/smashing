// The VR part of stress.mjs: the same checks inside a real WebXR session of the emulated headset, entered and left again and again.
import { LIMITS, watch } from './watch.mjs';
import { open } from './harness.mjs';

export async function play(seed, pics, kit, plateau) {
  pics = false; // a picture from another camera inside a session hangs the emulator
  const g = await open({ vr: true, width: 320, height: 180, query: '&quality=low', args: ['--enable-precise-memory-info', '--js-flags=--expose-gc'] }), t0 = Date.now();
  try {
    await g.ev(watch, [seed, LIMITS, false]); await g.ev(kit); if (pics) await g.ev(() => { W.pics = {}; });
    await g.ev(() => {
      localStorage.removeItem('smashing-settings'); const D = (window.D = xrDevice); D.position.set(0, 1.7, 0); D.stereoEnabled = true; window.R = D.controllers.right; window.L = D.controllers.left; window.home = () => { R.position.set(0.25, 1.2, -0.3); L.position.set(-0.25, 1.2, -0.3); for (const c of [L, R]) { c.updateAxes('thumbstick', 0, 0); for (const b of ['trigger', 'squeeze']) c.updateButtonValue(b, 0); } }; home();
      // Each frame of the session is exactly one 72nd of a second. Drawing is skipped except when asked for: it is the computer that is slow here, not the game
      const r = game.render.renderer, E = new game.render.scene.constructor(), upd = game.update.bind(game), full = game.draw.bind(game); let t = 1000, inner = false, cur; window.todo = []; window.on = 0;
      game.update = (raw, f) => { if (inner) return upd(raw, cur); const job = todo[0]; if (!job) return; t += 1000 / 72; cur = f && { predictedDisplayTime: t, getPose: (a, b) => f.getPose(a, b), getViewerPose: (a) => f.getViewerPose(a), getJointPose: (a, b) => f.getJointPose(a, b) }; job.f?.(job.i); inner = true; try { W.step(1 / 72); } finally { inner = false; } if (++job.i >= job.n) { todo.shift(); job.ok(); } };
      window.frames = (n, f) => new Promise((ok) => todo.push({ n, f, i: 0, ok })); window.both = []; game.draw = () => { if (on > 0) { on--; full(); both.push([r.info.render.calls, r.info.render.triangles]); } else { game.render.rig.updateMatrixWorld(true); r.render(E, game.render.camera); } };
      game.perf.frame = () => {}; W.ground = 40; window.grow = (s) => K.stage(s);
    });
    const click = () => g.page.evaluate(() => (document.getElementById('vr').offsetParent ? document.getElementById('vr') : [...document.querySelectorAll('button')].find((b) => /vr/i.test(b.id + b.textContent))).click());
    const laps = 7; for (let lap = 0; lap < laps; lap++) {
      await g.ev((l) => { W.phase = 'visit ' + l; D.position.set(0, l % 3 === 2 ? 1.15 : 1.7, 0); home(); }, lap); await click(); await g.page.waitForFunction(() => game.vr.active, null, { timeout: 20000 });
      await g.ev(async (lap) => {
        const V = W.V, P = game.player, heroes = ['green', 'red', 'amber', 'ice', 'purple', 'blue', 'bone']; await frames(40); const eye = (P.eye.y - P.pos.y) / game.scaling.scale; if (Math.abs(eye - 1.585) > 0.1) W.note('height is wrong after entering', eye, 'lap ' + lap);
        game.travel(V(20, 0, 60)); await frames(20); game.settings.set('power', heroes[lap]); if (!lap) grow(2); await frames(10); const S = K.houses(P.pos.x, P.pos.z, 120, 3)[lap]; if (S) { P.teleport(S.spec.x + 1, 0.1, S.spec.z + S.d / 2 + 1.4 * game.scaling.scale); P.yaw = 0; } await frames(6);
        // Blows, steps, turns, a clap, a slam, a squeeze of both triggers, and a house and people coming down meanwhile
        for (let k = 0; k < 3; k++) await frames(16, (i) => R.position.set(0.2, 1.35, -0.2 - 0.05 * (i < 9 ? i : 16 - i))); if (S) K.fall(S); game.combat.maxEnemies = 12; const F = K.crowd(6, 5); for (const n of F) n.hp = 1e6;
        L.updateAxes('thumbstick', 0.3, -1); await frames(70, (i) => { if (i % 14 === 0) R.updateAxes('thumbstick', i % 28 ? 1 : 0, 0); if (i % 9 === 0) K.hit(F[(i / 9) % 6], 16); D.position.set(Math.sin(i / 20) * 0.25, D.position.y, Math.cos(i / 17) * 0.2); }); L.updateAxes('thumbstick', 0, 0); R.updateAxes('thumbstick', 0, 0);
        await frames(20, (i) => { const x = Math.max(0.03, 0.5 - i * 0.045); L.position.set(-x, 1.3, -0.4); R.position.set(x, 1.3, -0.4); }); await frames(16, (i) => { const y = 1.7 - Math.max(0, i - 6) * 0.1; L.position.set(-0.15, y, -0.4); R.position.set(0.15, y, -0.4); }); home(); R.updateButtonValue('trigger', 1); await frames(50); R.updateButtonValue('trigger', 0); await frames(10);
        L.updateButtonValue('y-button', 1); await frames(8); L.updateButtonValue('y-button', 0); await frames(20); if (!game.menu.open) W.note('menu does not open', 1, heroes[lap]); if (lap % 2) { L.updateButtonValue('y-button', 1); await frames(8); L.updateButtonValue('y-button', 0); await frames(12); if (game.menu.open) W.note('menu does not close', 1, heroes[lap]); } // otherwise he leaves with the menu open
        // The view may only go where the head goes: standing still while a house falls on the street
        W.idle = true; const e = P.eye.clone(), p = P.pos.clone(); let m = 0; await frames(90, (i) => { if (i === 5) e.copy(P.eye); if (i > 5) m = Math.max(m, P.eye.distanceTo(e)); if (i % 20 === 0) { P.knock(V(6, 5, 0)); game.shock(V(P.pos.x + 4, 0.2, P.pos.z), 8, 6, 'slam', true); } }); W.idle = false; W.M['view moved by itself m'] = Math.max(W.M['view moved by itself m'] ?? 0, W.r2(m)); if (m > 0.3) (W.trails ??= []).push(W.ring.slice(-26)), W.note('view moves by itself', m, [heroes[lap], 'body ' + W.r2(P.pos.distanceTo(p))]);
        D.updateVisibilityState('visible-blurred'); await new Promise((r) => setTimeout(r, 120)); const x = P.pos.clone(); await new Promise((r) => setTimeout(r, 120)); if (P.pos.distanceTo(x) > 0.01) W.note('the world goes on behind the headset menu', P.pos.distanceTo(x), ''); D.updateVisibilityState('visible'); await frames(10); on = 2; await frames(3); for (const n of F) n.gone = true; game.response.calm(); await frames(40);
      }, lap);
      if (lap % 2) await g.ev(() => { L.updateButtonValue('trigger', 1); R.updateButtonValue('squeeze', 1); L.updateAxes('thumbstick', 0, -1); }); // leaves in the middle of something
      await g.ev(() => D.activeSession?.end?.()); await g.page.waitForFunction(() => !game.vr.active, null, { timeout: 8000 }).catch(() => {}); await g.page.waitForTimeout(150);
      await g.ev((lap) => { home(); if (game.vr.active || !game.paused) W.note('leaving the session does not pause', 1, lap); const I = game.input; if (I.jump || I.move.x || I.move.y || I.hands.some((h) => h.trigger || h.grip)) W.note('something stays pressed after leaving', 1, [I.jump, I.move.x, I.move.y, I.hands.map((h) => [h.trigger, h.grip])]); if (game.menu.open && lap % 2) W.note('menu still open', 1, lap); game.player.teleport(20, 0.2, 60); on = 1; W.sample('visit ' + lap); }, lap);
    }
    const r = await g.ev(() => { const calls = Math.max(...both.map((b) => b[0])), tris = Math.max(...both.map((b) => b[1])); if (calls > 260) W.note('more draw calls than the headset may have, both eyes', calls, 'at most 260'); if (tris > 9e5) W.note('more triangles than the headset may have, both eyes', tris, 'at most 900000'); W.M['draw calls, both eyes'] = Math.max(...both.map((b) => b[0])); W.M['triangles, both eyes'] = Math.max(...both.map((b) => b[1])); return { ...W.result(), pics: W.pics }; }); plateau(r.series, r); for (const e of g.errors) ((r.faults['browser error'] ??= { n: 0, worst: 1, at: null, ex: [] }).n++, r.faults['browser error'].ex.length < 4 && r.faults['browser error'].ex.push(e.slice(0, 500)));
    if (r.pics) (await import('./stress.mjs')).savePics('vr', r); return { name: 'vr', seed, pass: !Object.keys(r.faults).length, cut: false, load: g.loadMs, wall: +((Date.now() - t0) / 1000).toFixed(1), ...r };
  } finally { await g.close(); }
}
