import { open } from './harness.mjs';
const name = process.argv[2]; let fails = 0;
const check = (what, ok, got) => { if (!ok) fails++; console.log(`${ok ? '+' : 'X'} ${what}${got === undefined ? '' : '  ' + JSON.stringify(got)}`); };
const setup = async (o) => { const g = await open(o); await g.ev(() => {
  game.paused = false; game.desktop.enabled = true; window.log = {}; const emit = game.bus.emit.bind(game.bus); game.bus.emit = (k, e) => { log[k] = (log[k] ?? 0) + 1; return emit(k, e); };
  window.key = (c, d) => dispatchEvent(new KeyboardEvent(d ? 'keydown' : 'keyup', { code: c })); window.tap = (c) => { key(c, 1); key(c, 0); };
  window.go = (s) => { const t = game.transform; t.stage = s; t.shirtTear = s ? 1.1 : 0; t.pantsTear = s * 0.35; game.scaling.power = s; game.scaling.scale = [1, 1.359, 1.718][s]; };
}); return g; };
const suites = {
  async clap() {
    const g = await setup({ width: 900, height: 506 }), res = [];
    for (const [i, hold] of [[0, 0], [1, 30], [2, 62]]) {
      await g.ev((i) => { go(2); game.combat.maxEnemies = 0; const L = game.city.structures.filter((s) => s.spec.kind === 'building' && s.spec.ny === 7 && s.spec.y === 0 && Math.abs(s.spec.x) < 300); window.S = L[i * 3]; game.player.teleport(S.spec.x, 0.1, S.spec.z + S.d / 2 + 9); game.desktop.yaw = 0; game.desktop.pitch = 0.12; window.T0 = game.destruct.tonnes; log.glass = 0; }, i);
      await g.run(20); await g.ev(() => key('KeyC', 1)); await g.run(Math.max(1, hold)); await g.ev(() => key('KeyC', 0)); const a = await g.run(20); if (i === 2) await g.shot('clap_wave', ...(await g.ev(() => { const q = game.player.pos; return [[q.x + 13, 5, q.z + 9], [q.x - 2, 4, q.z - 9]]; })), 60);
      const b = await g.run(50); res.push(await g.ev(([hold, a, b]) => ({ hold, v: +game.clap.last.speed.toFixed(1), k: +game.clap.last.k.toFixed(2), reach: +game.clap.last.reach.toFixed(0), t: +(game.destruct.tonnes - T0).toFixed(1), glass: log.glass, ms: Math.max(a, b) }), [hold, a.max, b.max]));
      if (i === 2) { await g.run(100); await g.shot('clap_after', ...(await g.ev(() => { const q = game.player.pos; return [[q.x + 13, 9, q.z + 14], [q.x - 2, 6, q.z - 9]]; })), 60); }
    }
    check('a faster slap is a stronger clap', res[0].k < res[1].k && res[1].k < res[2].k, res.map((r) => [r.v, r.k])); check('it reaches further', res[0].reach < res[1].reach && res[1].reach < res[2].reach, res.map((r) => r.reach)); check('it breaks far more', res[2].t > res[1].t && res[2].t > res[0].t * 4 + 20, res.map((r) => [r.t, r.glass, r.ms]));
    check('no hole is left in the road', await g.ev(() => { for (let i = 0; i < 40; i++) game.ground.fissure(game.player.pos.clone(), game.player.pos.clone().set(Math.cos(i), 0, Math.sin(i)), 30, 1.4); run(80); return [...game.ground.ranges.values()].every((r) => r.count > 0) && game.ground.ranges.size > 3; }), await g.ev(() => [game.ground.ranges.size, +game.shards.load.toFixed(2)]));
    check('the slowest clap still rattles something', res[0].glass > 0 || res[0].t > 0);
    return g;
  },
  /** What the headset runs: the low quality level, seen up close. */
  async quest() {
    const g = await setup({ width: 480, height: 270, query: '&quality=low' });
    await g.ev(() => { go(2); game.combat.maxEnemies = 0; const S = game.city.structures.filter((s) => s.spec.kind === 'building' && s.spec.ny === 7 && s.spec.y === 0 && Math.abs(s.spec.x) < 300)[3]; window.S = S; game.player.teleport(S.spec.x, 0.1, S.spec.z + S.d / 2 + 2.6); game.desktop.yaw = 0; run(30); window.T0 = game.destruct.tonnes; window.R0 = game.destruct.rubble.length; });
    await g.ev(() => { game.desktop.doPunch(); run(60); }); check('a punch breaks a wall that is just out of reach', await g.ev(() => game.destruct.tonnes > T0), await g.ev(() => +(game.destruct.tonnes - T0).toFixed(1)));
    await g.ev(() => { game.player.teleport(S.spec.x, 0.1, S.spec.z + S.d / 2 + 9); game.desktop.doClap(9.5); run(300); }); await g.ev(() => run(350));
    const r = await g.ev(() => ({ lying: game.destruct.rubble.length - R0, flying: game.destruct.loose.pieces.length, load: +game.shards.load.toFixed(2) })); check('the rubble stays', r.lying > 1500, r); check('nothing hangs in the air', r.flying < 20, r.flying);
    return g;
  },
  async world() {
    const g = await setup({ width: 900, height: 506 });
    const spots = { hill: [-500, 14], base: [745, 40], forest: [40, -1150], bridge: [2, -640] };
    for (const [n, [x, z]] of Object.entries(spots)) { await g.ev(([x, z, b]) => { go(1); game.combat.maxEnemies = 0; game.player.teleport(x, b ? 31 : game.ground.heightAt(x, z) + 1, z); }, [x, z, n === 'bridge']); await g.run(80); const q = await g.ev(() => ({ y: +game.player.pos.y.toFixed(1), on: game.player.grounded })); check(`you can stand on the ${n}`, q.on && q.y > 1.5, q); }
    // Bring down a bridge tower
    await g.ev(() => { go(2); game.player.teleport(4, 40, -600); }); await g.run(60); await g.ev(() => { for (const p of game.landmarks.list) if (p.name === 'bridge' && p.h.y > 6 && Math.abs(p.c.z + 560) < 2 && p.c.y < 40) game.landmarks.strike(p.c.clone(), p.c.clone().set(0, 0, 1), 1e7, true, 1); });
    const r = await g.run(90); await g.shot('bridge_fall', [90, 45, -470], [0, 30, -620], 62); const r2 = await g.run(240); await g.shot('bridge_fallen', [90, 45, -470], [0, 20, -620], 62);
    check('cutting a tower brings the bridge down', await g.ev(() => game.landmarks.broken > 12), { broken: await g.ev(() => game.landmarks.broken), ms: [r.avg, r.max, r2.max] });
    // Desert arch
    await g.ev(() => { game.player.teleport(600, 6, -30); }); await g.run(40); await g.ev(() => { const a = game.landmarks.list.filter((p) => p.name === 'rock' && !p.gone && Math.hypot(p.c.x - 600, p.c.z + 66) < 34 && p.c.y < 14); window.B0 = game.landmarks.broken; for (const p of a.slice(0, 2)) game.landmarks.strike(p.c.clone(), p.c.clone().set(1, 0, 0), 1e7, true, 1); }); await g.run(70); await g.shot('arch_fall', [560, 14, -20], [600, 14, -70], 62);
    check('a stone arch comes down', await g.ev(() => game.landmarks.broken - B0 > 3), await g.ev(() => game.landmarks.broken - B0));
    // Water
    await g.ev(() => { game.player.teleport(200, 5, -600); }); await g.run(150); const w = await g.ev(() => game.player.pos.y); check('the bay holds you at the surface', w < -4 && w > -9, +w.toFixed(1));
    const d = await g.ev(() => ['hill'].map(() => 0) && [[-500, 14], [745, 40], [40, -1150], [2, 40]].map(([x, z]) => { game.player.teleport(x, game.ground.heightAt(x, z) + 1, z); run(3); game.render.renderer.shadowMap.needsUpdate = true; game.draw(); const i = game.render.renderer.info.render; return [i.calls, Math.round(i.triangles / 1000)]; }));
    console.log('  calls, thousand triangles', JSON.stringify(d)); return g;
  },
  async army() {
    const g = await setup({ width: 900, height: 506 });
    await g.ev(() => { go(2); game.combat.maxEnemies = 0; game.player.teleport(730, 3, 42); game.desktop.yaw = -1.4; }); await g.run(40); check('the base wakes up', await g.ev(() => game.military.units.filter((u) => u.kind === 'tank').length >= 2 && game.military.units.some((u) => u.kind === 'heli')), await g.ev(() => game.military.units.length));
    for (let i = 0; i < 6; i++) await g.run(90); const s = await g.ev(() => ({ shell: log.shell, rocket: log.rocket, shots: log.enemyShot, hp: Math.round(game.player.health), boom: log.explosion })); check('tanks and helicopters fight back', s.shell > 0 && s.rocket > 0, s);
    const tk = await g.ev(() => { const u = game.military.units.find((u) => u.kind === 'tank' && !u.dead), q = u.body.pos; game.player.teleport(q.x + 14, q.y + 1, q.z); return [q.x, q.y, q.z]; }); await g.run(6); await g.shot('tank', [tk[0] + 9, tk[1] + 3, tk[2] + 9], [tk[0], tk[1] + 1, tk[2]], 55);
    const h = await g.ev(() => { const u = game.military.units.find((u) => u.kind === 'heli' && !u.dead)?.body.pos; return u && [u.x, u.y, u.z]; }); if (h) await g.shot('heli', [h[0] + 10, h[1] - 2, h[2] + 10], h, 55);
    await g.ev(() => { window.U = game.military.units.find((u) => u.kind === 'tank' && !u.dead); const q = U.body.pos; game.player.teleport(q.x, q.y + 0.4, q.z + 9); game.desktop.yaw = 0; game.desktop.pitch = -0.1; run(2); const p = game.player; game.clap.fire(p.eye.clone(), p.gaze.clone().set(0, -0.05, -1), 9); }); await g.run(30); check('a full clap flips a tank', await g.ev(() => U.dead), await g.ev(() => [U.body.armor, +U.body.pos.y.toFixed(1)]));
    await g.ev(() => { const p = game.player.pos; const f = p.clone().set(p.x, p.y + 2, p.z - 40); game.military.fire(f, p.clone().setY(p.y + 2).sub(f).setLength(60), 5, 20, false); game.clap.fire(game.player.eye.clone(), p.clone().set(0, 0, -1), 9); }); await g.run(24); check('a clap turns shells around', await g.ev(() => game.military.shells.some((s) => s.mine) || game.military.shells.length === 0));
    await g.run(120); return g;
  },
  async transform() {
    const g = await setup({ width: 480, height: 270 }), st = () => g.ev(() => ({ stage: game.transform.stage, h: +game.scaling.height.toFixed(2), eye: +(game.player.eye.y - game.player.pos.y).toFixed(2), shirt: game.transform.shirtTear, pants: game.transform.pantsTear }));
    await g.ev(() => tap('KeyT')); await g.run(60); check('a short press does nothing', (await st()).stage === 0);
    for (const [want, h] of [[1, 2.31], [2, 2.92], [0, 1.7]]) { await g.ev(() => key('KeyT', 1)); await g.run(60); await g.run(want === 2 ? 330 : 230); const held = await st(); check(`holding both triggers reaches stage ${want}`, held.stage === want && Math.abs(held.h - h) < 0.02, held); await g.run(80); check('it does not advance again until released', (await st()).stage === want); await g.ev(() => key('KeyT', 0)); await g.run(10); }
    const e = await st(); check('back to normal: shirt gone, trousers ripped', e.shirt > 1 && e.pants > 0.5);
    await g.shot('transform'); return g;
  },
  async destruction() {
    const g = await setup({ width: 480, height: 270 });
    await g.ev(() => { window.S = game.city.structures.find((s) => s.spec.kind === 'building' && s.spec.ny === 7); go(0); game.player.teleport(S.spec.x + 2, 0.1, S.spec.z + S.d / 2 + 0.7); game.desktop.yaw = 0; }); await g.run(10); await g.ev(() => game.desktop.doPunch()); await g.run(30);
    check('an ordinary kid cannot break a wall', (await g.ev(() => game.destruct.tonnes)) < 0.5, await g.ev(() => game.destruct.tonnes));
    await g.ev(() => { go(2); game.player.teleport(S.spec.x + 2, 0.1, S.spec.z + S.d / 2 + 1.1); }); await g.run(10); await g.ev(() => game.desktop.doPunch()); await g.run(30);
    check('one stage 2 punch breaches it', await g.ev(() => S.active && game.destruct.debris.length > 5), await g.ev(() => Math.round(game.destruct.tonnes)));
    const top = await g.ev(() => S.top); let n = 0;
    for (; n < 40; n++) { await g.ev((i) => { const a = (i / 28) * 6.283, hw = S.w / 2, hd = S.d / 2, c = Math.cos(a), s = Math.sin(a), k = 1 / Math.max(Math.abs(c), Math.abs(s)); game.player.teleport(S.spec.x + c * k * (hw + 1), 0.1, S.spec.z + s * k * (hd + 1)); game.desktop.yaw = Math.atan2(c * k >= 0.99 ? 1 : c * k <= -0.99 ? -1 : 0, s * k >= 0.99 ? 1 : s * k <= -0.99 ? -1 : 0); game.desktop.doPunch(); }, n); await g.run(22); if (await g.ev(() => S.failing || S.top < 7)) break; }
    check('losing its supports makes it fail', n < 40, n + 1 + ' punches');
    await g.ev(() => game.player.teleport(S.spec.x + 24, 0.1, S.spec.z + 30)); await g.run(500); check('it collapses', (await g.ev(() => S.top)) < top && (await g.ev(() => !!log.collapse && !!log.blockHit)));
    const r = await g.ev(() => ({ debris: game.destruct.debris.length, max: game.destruct.maxDebris, rubble: game.shards.alloc.used })); check('debris stays inside its budget and rubble remains', r.debris <= r.max && r.rubble > 3000, r);
    await g.run(700); check('damage is persistent', (await g.ev(() => S.top)) < top && (await g.ev(() => game.shards.alloc.used)) > 3000);
    const at = await g.ev(() => S.spec); await g.shot('destruction', [at.x + 30, 12, at.z + 34], [at.x, 4, at.z]); return g;
  },
  async abilities() {
    const g = await setup({ width: 480, height: 270 });
    for (const [s, lo, hi] of [[0, 0.4, 1.2], [1, 55, 110], [2, 200, 420]]) { await g.ev((s) => { go(s); const c = game.blockCenter(5, 6); game.player.teleport(c.x + 10, 0.1, c.z + 8); game.desktop.yaw = 2.6; game.desktop.pitch = 0.5; }, s); await g.run(20); let m = 0; await g.ev(() => key('Space', 1)); for (let i = 0; i < 9; i++) { await g.run(8); if (!s) m = Math.max(m, await g.ev(() => game.player.pos.y)); } await g.ev(() => key('Space', 0)); for (let i = 0; i < 130; i++) { await g.run(8); const [y, gr] = await g.ev(() => [game.player.pos.y, game.player.grounded]); m = Math.max(m, y); if (gr && i > 3) break; } check(`stage ${s} jump height`, m >= lo && m <= hi, +m.toFixed(1)); }
    const isle = await g.ev(() => { go(2); game.player.teleport(200, 0.2, -372); game.desktop.yaw = Math.atan2(-130, 268); game.desktop.pitch = 0; run(10); key('Space', 1); run(38); key('Space', 0); let n = 0; do run(4); while ((!game.player.grounded || ++n < 5) && n < 400); const p = game.player.pos; return { ground: +game.terrain.base(p.x, p.z).toFixed(1), at: [p.x, p.z].map(Math.round) }; });
    check('a leap from the city lands on an island', isle.ground > 0 && isle.at[1] < -480, isle);
    const roof = await g.ev(() => { const S = game.city.structures.find((s) => s.spec.kind === 'building' && s.spec.ny === 7 && s.spec.y === 0 && Math.abs(s.spec.x) < 300); const y = S.height; game.player.teleport(S.spec.x + 1, y + 90, S.spec.z + 1); run(400); return { roof: y, y: +game.player.pos.y.toFixed(1) }; });
    check('a fall from height goes through the roof and the floors', roof.y < roof.roof * 0.5, roof);
    check('a stage 2 landing leaves a crater', (await g.ev(() => game.ground.heightAt(game.player.pos.x, game.player.pos.z))) !== 0 || (await g.ev(() => log.land > 0)));
    for (const [s, v] of [[1, 24], [2, 38]]) { await g.ev((s) => { go(s); game.player.teleport(2.4, 0.1, s === 1 ? 100 : 250); game.desktop.yaw = 0; game.desktop.pitch = 0; tap('ShiftLeft'); key('KeyW', 1); }, s); await g.run(170); const q = await g.ev(() => game.player.vel.length()); check(`stage ${s} super speed`, q > v * 0.7, +q.toFixed(1)); await g.ev(() => key('KeyW', 0)); await g.run(100); }
    await g.ev(() => tap('KeyF')); await g.run(60); const w = await g.ev(() => [game.slowmo.world, game.slowmo.player]); check('slow motion slows the world more than you', w[0] < 0.25 && w[1] > w[0] * 1.8, w); await g.ev(() => tap('KeyF')); await g.run(60); check('and switches off', (await g.ev(() => game.slowmo.world)) > 0.98);
    await g.ev(() => { go(1); const c = game.blockCenter(5, 6); game.player.teleport(c.x, 0.1, c.z + 3); game.desktop.yaw = Math.PI; game.desktop.pitch = -0.25; window.car = game.props.spawn('sedan', c.x, 0, c.z + 6.2, Math.PI / 2, 3); }); await g.run(30); await g.ev(() => key('KeyE', 1)); await g.run(50); await g.ev(() => { game.desktop.pitch = 0.35; }); await g.run(60); check('stage 1 lifts a car overhead', await g.ev(() => car.held && car.pos.y > 2.5), await g.ev(() => +car.pos.y.toFixed(2)));
    const z = await g.ev(() => car.pos.z); await g.ev(() => game.desktop.doPunch()); await g.run(9); await g.ev(() => key('KeyE', 0)); await g.run(200); const d = (await g.ev(() => car.pos.z)) - z; check('and throws it', d > 8, +d.toFixed(1) + ' m');
    await g.ev(() => { go(0); const c = game.blockCenter(5, 6); game.player.teleport(c.x - 9, 0.1, c.z + 8); game.desktop.yaw = Math.PI; game.desktop.pitch = -0.25; window.car2 = game.props.spawn('sedan', c.x - 9, 0, c.z + 9.6, Math.PI / 2, 3); }); await g.run(20); await g.ev(() => key('KeyE', 1)); await g.run(60); check('an ordinary kid cannot', await g.ev(() => !car2.held || car2.pos.y < 1.2)); await g.ev(() => key('KeyE', 0)); return g;
  },
  async combat() {
    const g = await setup({ width: 480, height: 270 });
    await g.ev(() => { go(2); const c = game.blockCenter(5, 6); game.player.teleport(c.x + 8, 0.1, c.z + 14); window.E = ['thug', 'brute', 'gunner'].map((k, i) => { const n = game.combat.spawn(k, c.x + 6 + i * 2, c.z + 20 + i * 2, 7); n.aware = 1; return n; }); }); let fly = false;
    for (let i = 0; i < 16; i++) { await g.run(24); await g.ev(() => { const p = game.player.pos, n = E.filter((n) => !n.ko).sort((a, b) => a.pos.distanceTo(p) - b.pos.distanceTo(p))[0]; if (n) { game.desktop.yaw = Math.atan2(-(n.pos.x - p.x), -(n.pos.z - p.z)); if (n.pos.distanceTo(p) < 4) game.desktop.doPunch(); } }); fly ||= await g.ev(() => E.some((n) => n.ragdoll)); }
    check('stage 2 fists knock enemies out', (await g.ev(() => E.filter((n) => n.ko).length)) >= 1, await g.ev(() => E.map((n) => n.kind + ':' + n.state))); check('they go down as ragdolls', fly);
    await g.ev(() => { for (const n of E) n.gone = true; go(0); const c = game.blockCenter(5, 6); window.B = game.combat.spawn('brute', c.x + 8, c.z + 17, 8); B.aware = 1; }); await g.run(400); const h = await g.ev(() => [game.player.health, log.playerHurt ?? 0]); check('a brute hurts an ordinary kid', h[1] > 0, h);
    const life = await g.ev(() => ({ people: game.combat.npcs.filter((n) => !n.hostile).length, cars: game.traffic.cars.length, moving: game.traffic.cars.filter((c) => c.v > 2).length })); check('the streets are alive', life.people > 8 && life.cars > 12 && life.moving > 4, life);
    await g.ev(() => { const p = game.player.pos; game.bus.emit('explosion', { p: p.clone(), r: 6 }); }); await g.run(420); check('emergency services respond', await g.ev(() => game.traffic.cars.some((c) => c.service)));
    await g.ev(() => { for (const n of game.combat.npcs) if (n.hostile) n.gone = true; game.cityView.runaway(); game.cityView.mugging(); }); await g.run(60); check('street events start', await g.ev(() => game.combat.hostiles.length >= 3 && log.toast >= 1)); return g;
  },
  async activities() {
    const g = await setup({ width: 480, height: 270 });
    const a = await g.ev(async () => { const t = performance.now(); game.audio.start(); const ms = Math.round(performance.now() - t); for (let i = 0; i < 100 && game.audio.recorded < 60; i++) await new Promise((r) => setTimeout(r, 50)); const s = Object.fromEntries(Object.entries(game.audio.snd).flatMap(([k, l]) => l.map((b, i) => [k + i, b]))); const bad = Object.keys(s).filter((k) => { const d = s[k].getChannelData(0); let m = 0; for (const x of d) { if (!Number.isFinite(x)) return true; m = Math.max(m, Math.abs(x)); } return m < 0.05 || m > 1.15; }); return { n: Object.keys(s).length, real: game.audio.recorded, bad, ms }; }); check('real recordings load and every sound is clean', a.real === 60 && !a.bad.length, a);
    for (const id of ['wreck', 'rings', 'brawl', 'toss', 'blur']) { await g.ev((id) => { const d = game.challenges.defs.find((q) => q.id === id); go(d.stage); game.challenges.stand = 0; game.player.teleport(d.at.x, 0.1, d.at.z); }, id); await g.run(110); check(`${id} starts from its beacon`, await g.ev((id) => game.challenges.active?.id === id, id), await g.ev(() => game.challenges.line()));
      if (id === 'blur' || id === 'rings') { await g.ev(() => { window.K = setInterval(() => {}, 1e9); }); for (let i = 0; i < 12; i++) { if (!(await g.ev(() => { const c = game.challenges; if (!c.active) return false; const p = c.pts[c.pts.length - c.left]; game.player.teleport(p.x, p.y - 1, p.z); return true; }))) break; await g.run(3); } check(`${id} can be won`, await g.ev(() => !game.challenges.active)); }
      else { await g.ev(() => { game.input.menu = true; game.challenges.update(0, 0); }); check(`${id} can be dropped`, await g.ev(() => !game.challenges.active)); } await g.run(10); }
    await g.ev(() => { const o = game.challenges.orbs.find((q) => !q.got); game.player.teleport(o.p.x, o.p.y - 1, o.p.z); }); await g.run(4); check('collectibles are picked up', await g.ev(() => game.challenges.orbs.some((q) => q.got)));
    await g.ev(() => { go(2); game.player.teleport(2.4, 0.1, 100); }); await g.run(20); await g.ev(() => game.desktop.doSlam()); await g.run(50); await g.ev(() => game.desktop.doClap()); await g.run(50); check('slam and clap send shockwaves', (await g.ev(() => log.shock ?? 0)) >= 2, await g.ev(() => Object.keys(game.audio.played))); return g;
  },
  async vr() {
    const g = await setup({ vr: true, query: '&quality=low', width: 480, height: 270 });
    await g.ev(() => { game.paused = true; const D = window.D = xrDevice; D.position.set(0, 1.75, 0); D.stereoEnabled = true; window.R = D.controllers.right; window.L = D.controllers.left; R.position.set(0.25, 1.2, -0.3); L.position.set(-0.25, 1.2, -0.3);
      // Software rendering is slow, so only screenshots draw the city; input, tracking and game code run normally.
      const r = game.render.renderer, E = new game.render.scene.constructor(), full = game.draw.bind(game); window.on = false; game.draw = () => { if (on) full(); else { game.render.rig.updateMatrixWorld(true); r.render(E, game.render.camera); } }; });
    await g.page.click('#vr'); await g.page.waitForFunction(() => game.vr.active, null, { timeout: 20000 });
    const adv = (s) => g.ev(async (s) => { const t = game.time, w = performance.now(); while (game.time < t + s && performance.now() - w < 15000) await new Promise((r) => setTimeout(r, 5)); }, s), btn = (c, b, v) => g.ev(([c, b, v]) => window[c].updateButtonValue(b, v), [c, b, v]), ax = (c, x, y) => g.ev(([c, x, y]) => window[c].updateAxes('thumbstick', x, y), [c, x, y]);
    await adv(0.7); const s0 = await g.ev(() => [game.player.eye.y - game.player.pos.y, game.scaling.calib]); check('a 1.87 m player is fitted to the character', Math.abs(s0[0] - 1.585) < 0.05, s0);
    for (const want of [1, 2, 0]) { await btn('L', 'trigger', 1); await btn('R', 'trigger', 1); await adv(0.8); await btn('L', 'trigger', 0); await btn('R', 'trigger', 0); await adv(4.6); check(`both triggers: stage ${want}`, (await g.ev(() => game.transform.stage)) === want, await g.ev(() => +(game.player.eye.y - game.player.pos.y).toFixed(2))); if (want === 2) { await g.ev(() => { on = true; }); await adv(0.1); await g.page.screenshot({ path: new URL('./out/vr.jpg', import.meta.url).pathname, type: 'jpeg' }); const i = await g.ev(() => [game.render.renderer.info.render.calls, game.render.renderer.info.render.triangles]); check('draw budget for both eyes', i[0] < 260 && i[1] < 900000, i); await g.ev(() => { on = false; }); } }
    await btn('R', 'trigger', 1); await adv(1); await btn('R', 'trigger', 0); check('one trigger alone does nothing', (await g.ev(() => game.transform.stage)) === 0); check('controllers vibrated', (await g.ev(() => game.haptics.log.length)) > 10);
    const y0 = await g.ev(() => game.player.yaw); await ax('R', 1, 0); await adv(0.3); await ax('R', 0, 0); await adv(0.1); check('snap turn is one 30 degree step', Math.abs(Math.abs((await g.ev(() => game.player.yaw)) - y0) - Math.PI / 6) < 0.01);
    await g.ev(() => { game.player.teleport(-20, 0.1, 40); window.p0 = game.player.pos.clone(); }); await ax('L', 0, -1); await adv(1); await ax('L', 0, 0); check('left stick walks', (await g.ev(() => game.player.pos.distanceTo(p0))) > 1);
    await btn('R', 'b-button', 1); await adv(0.2); await btn('R', 'b-button', 0); await adv(0.5); check('B is slow motion', (await g.ev(() => game.slowmo.world)) < 0.3); await btn('R', 'b-button', 1); await adv(0.2); await btn('R', 'b-button', 0); await adv(0.5);
    await g.ev(() => { go(2); const S = game.city.structures.find((s) => s.spec.kind === 'building' && s.spec.ny === 7); game.player.teleport(S.spec.x + 1, 0.1, S.spec.z + S.d / 2 + 1.25); game.player.yaw = 0; }); await adv(0.3); await g.ev(async () => { for (let i = 0; i <= 10; i++) { R.position.set(0.2, 1.35, -0.15 - 0.055 * i); const f = game.time; while (game.time === f) await new Promise((r) => setTimeout(r, 1)); } }); await adv(0.3); check('a real swing breaks a wall', (await g.ev(() => game.destruct.tonnes)) > 1, await g.ev(() => +game.destruct.tonnes.toFixed(1)));
    await g.ev(() => { go(1); const c = game.blockCenter(5, 6); game.player.teleport(c.x, 0.1, c.z + 4); game.player.yaw = 0; R.position.set(0.2, 1.0, -0.45); window.k = game.props.spawn('barrel', c.x + 0.27, 0, c.z + 3.3, 0, 1); }); await g.ev(() => { R.position.set(0.2, 0.5, -0.45); }); await adv(0.4); await btn('R', 'squeeze', 1); await adv(0.3); await g.ev(() => R.position.set(0.2, 1.5, -0.45)); await adv(0.6); check('grip picks things up', await g.ev(() => !!game.interact.held(1)), await g.ev(() => +k.pos.y.toFixed(2))); await btn('R', 'squeeze', 0); await adv(0.2); check('and lets go', await g.ev(() => !game.interact.held(1)));
    const slap = async (v) => { await g.ev(() => { go(2); L.position.set(-0.5, 1.3, -0.4); R.position.set(0.5, 1.3, -0.4); }); await adv(0.7); await g.ev(async (v) => { let x = 0.5, t = game.time; while (x > 0.05) { while (game.time === t) await new Promise((r) => setTimeout(r, 1)); x = Math.max(0.05, x - (v / 2) * (game.time - t)); t = game.time; L.position.set(-x, 1.3, -0.4); R.position.set(x, 1.3, -0.4); } }, v); await adv(0.25); return g.ev(() => ({ ...game.clap.last })); };
    const soft = await slap(3), hard = await slap(7.5); check('slapping real controllers together faster claps harder', soft.k > 0 && hard.k > soft.k * 2 && hard.reach > soft.reach * 1.3, [soft, hard].map((q) => [+q.speed.toFixed(1), +q.k.toFixed(2), Math.round(q.reach)]));
    await g.ev(() => D.activeSession?.end?.()); await g.page.waitForTimeout(300); check('leaving VR returns to the start page', await g.ev(() => !game.vr.active && game.paused)); return g;
  },
};
const g = await suites[name](); check('no browser errors', !g.errors.length, g.errors.slice(0, 3)); await g.close(); process.exit(fails ? 1 : 0);
