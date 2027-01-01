// Measures what a frame costs: node tests/e2e/bench.mjs [scene ...] [--runs=3] [--json=file] [--profile] [--alloc] [--trace] [--dist=dir] [--every=8] [--with=file.js]
// Times are CPU milliseconds of game.update on THIS machine, in headless Chrome with software rendering. They say nothing about a headset;
// they are for comparing two builds on one machine, run after each other. Random numbers are seeded, so both builds play the same scene.
// --with runs a file in the page before the scene: the quickest way to try a change, or to switch something off and see what it cost.
// Noise: every number is the quickest of the runs, frame by frame. With 3 or more runs the average still moves by about 10% between two identical
// builds on a shared machine, p99 by about 25%, and the worst frame can double: believe an average that changes by more than 15%, and a worst
// frame only if the same frame keeps coming back in `slow` in the --json file. One run alone can be off by half. Draw calls and triangles move by about 2%.
// Uploaded bytes are sampled (2 drawn frames in every 8), so their average moves by up to 40% in scenes with rubble: use --every=1 for those.
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { open } from './harness.mjs';

const arg = (k, d) => { const a = process.argv.find((x) => x === `--${k}` || x.startsWith(`--${k}=`)); return a === undefined ? d : a.includes('=') ? a.slice(a.indexOf('=') + 1) : true; };
const names = process.argv.slice(2).filter((a) => !a.startsWith('--')), runs = +arg('runs', 3), every = +arg('every', 8), dist = arg('dist', 'dist');

/** Every scene: start puts the world in place and returns what to do each frame; frames is how long it is measured. */
const SCENES = {
  idle: { frames: 720, start: () => { go(0); return () => {}; } },
  walk: { frames: 720, start: () => { go(0); hold('KeyW'); return (i) => { if (i % 200 === 199) face(Math.PI / 2); }; } },
  speed: { frames: 720, start: () => { go(2); P.teleport(road.x, 0.1, 240); game.desktop.yaw = 0; hold('KeyW'); tap('ShiftLeft'); return (i) => { if (i % 180 === 179) face(Math.PI / 2); }; } },
  // Paced in real time, because the worker that bakes the city ahead runs in real time
  flight: { frames: 1100, paced: true, start: () => { go(1); game.travel(P.pos.clone().set(9, 0, 200)); return () => { P.pos.set(-300 * Math.min(1, Math.max(0, (P.pos.z - 200) / 900)), 70, P.pos.z + 110 / 72); P.vel.set(0, 0, 110); }; } },
  fight: { frames: 720, start: () => { go(1); game.settings.set('response', 'peaceful'); game.combat.maxEnemies = 15; const k = ['thug', 'runner', 'brute', 'gunner', 'leaper']; for (let i = 0; i < 15; i++) { const a = i * 0.42; game.combat.spawn(k[i % 5], P.pos.x + Math.cos(a) * 9, P.pos.z + Math.sin(a) * 9, 7).aware = 1; } return (i) => { P.health = 100; if (i % 40 === 20) game.desktop.doPunch(); }; } },
  ragdolls: { frames: 500, start: () => { go(1); game.settings.set('response', 'peaceful'); game.ragdolls.max = 15; const L = []; for (let i = 0; i < 15; i++) { const a = i * 0.42, n = game.combat.spawn('thug', P.pos.x + Math.cos(a) * 7, P.pos.z + Math.sin(a) * 7, 7); n.hp = 1e5; L.push(n); } return (i) => { if (i % 90 === 5) for (const n of L) if (!n.gone) { const d = n.pos.clone().sub(P.pos).setY(0).normalize().multiplyScalar(7); d.y = 6; game.combat.knock(n, d); } }; } },
  collapse: { frames: 900, start: () => { go(2); quiet(); const S = towers()[0]; stand(S); return (i) => { if (i === 30) fell(S); }; } },
  collapse3: { frames: 900, start: () => { go(2); quiet(); const S = towers().slice(0, 3); stand(S[0]); return (i) => { if (i === 30) S.forEach(fell); }; } },
  clap: { frames: 500, start: () => { go(2); quiet(); P.teleport(road.x, 0.1, 150); game.desktop.yaw = 0; return (i) => { if (i === 30 || i === 260) game.desktop.doClap(9.5); }; } },
  army: { frames: 1200, start: () => { go(2); game.combat.maxEnemies = 8; game.response.summon(4); return (i) => { P.health = 100; if (i % 90 === 60) game.desktop.doPunch(); }; } },
  travel: { frames: 600, paced: true, start: () => { const L = [[690, 0, 50], [0, 0, -2000], [2000, 0, 300], [-2100, 0, 130], [9, 0, 9]]; go(1); return (i) => { if (i % 120 === 30) (game.depart ?? game.travel).call(game, P.pos.clone().set(...L[Math.floor(i / 120) % 5])); }; } },
};

/** Lives in the page: counts what goes to the graphics chip, times every system, and plays a scene frame by frame. */
const probe = () => {
  let s = 12345; Math.random = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), s | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  localStorage.removeItem('smashing-settings'); game.settings.set('response', 'normal'); game.settings.set('power', 'green'); game.begin(); game.paused = false; game.desktop.enabled = true; window.P = game.player;
  window.key = (c, d) => dispatchEvent(new KeyboardEvent(d ? 'keydown' : 'keyup', { code: c })); window.tap = (c) => { key(c, 1); key(c, 0); }; window.hold = (c) => key(c, 1);
  window.go = (n) => { const t = game.transform; t.stage = n; t.shirtTear = n ? 1.1 : 0; t.pantsTear = n * 0.35; game.scaling.power = n; game.scaling.scale = [1, 1.359, 1.718][n]; };
  window.face = (a) => { game.desktop.yaw += a; }; window.road = { x: 2.4 };
  window.quiet = () => { game.settings.set('response', 'peaceful'); game.combat.maxEnemies = 0; };
  window.towers = () => { const o = game.player.pos; return game.city.structures.filter((q) => q.spec.name === 'tower' && q.spec.ny > 10 && !q.active && q.spec.y === 0 && Math.abs(q.spec.x) < 300 && Math.abs(q.spec.z) < 300).sort((a, b) => Math.hypot(a.spec.x - o.x, a.spec.z - o.z) - Math.hypot(b.spec.x - o.x, b.spec.z - o.z)); };
  window.stand = (S) => P.teleport(S.spec.x + S.w / 2 + 14, 0.1, S.spec.z + S.d / 2 + 14);
  window.fell = (S) => { game.destruct.activate(S); for (const q of S.walls[0].flat()) game.destruct.shatterPanel(q, q.n, 0.5); S.core[0] = 0; game.structural.check(S); };
  const GL = WebGL2RenderingContext.prototype, U = (window.U = { on: false, buf: 0, tex: 0, calls: 0, compiles: 0, by: {} }), size = (a) => { for (const x of a) if (ArrayBuffer.isView(x)) return x; return null; };
  const who = () => { const l = (new Error().stack ?? '').split('\n'); return l.slice(3, 9).map((q) => /at (\S+)/.exec(q)?.[1]).join('<'); };
  GL.bufferSubData = ((f) => function (t, o, d, a, n) { const b = (n ?? d.length) * d.BYTES_PER_ELEMENT; U.buf += b; U.calls++; return f.apply(this, arguments); })(GL.bufferSubData);
  GL.bufferData = ((f) => function (t, d) { U.buf += typeof d === 'number' ? 0 : d.byteLength; U.calls++; return f.apply(this, arguments); })(GL.bufferData);
  for (const k of ['texSubImage2D', 'texImage2D', 'texSubImage3D', 'texImage3D', 'compressedTexSubImage3D']) GL[k] = ((f) => function (...a) { const v = size(a); if (v) { U.tex += v.byteLength; U.calls++; } return f.apply(this, a); })(GL[k]);
  GL.linkProgram = ((f) => function (p) { U.compiles++; return f.call(this, p); })(GL.linkProgram);
  // Nothing is filled in: a software renderer would take a second a picture, and what is counted is what is asked for
  for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) GL[k] = () => {};
  const T = (window.T = {}), wrap = (o, f, n) => { const g = o[f]; if (typeof g !== 'function') return; T[n] = 0; o[f] = function (...a) { const t = performance.now(); try { return g.apply(this, a); } finally { T[n] += performance.now() - t; } }; };
  window.split = () => { const g = game; for (const k of ['transform', 'suit', 'jump', 'speed', 'player', 'interact', 'powers', 'world', 'traffic', 'people', 'combat', 'rival', 'military', 'response', 'clap', 'props', 'destruct', 'ground', 'structural', 'landmarks', 'react', 'cityView', 'challenges', 'avatar', 'hammer', 'fx', 'glow', 'menu', 'guide', 'hud', 'audio', 'lights', 'director', 'coop', 'rescues']) if (g[k]?.update) wrap(g[k], 'update', k);
    wrap(g.phys.world, 'step', 'solver'); wrap(g.phys, 'step', 'phys(all)'); wrap(g.ragdolls, 'step', 'ragdolls'); wrap(g.shards, 'flush', 'shards'); for (const k of ['structural', 'landmarks', 'props', 'combat', 'destruct']) wrap(g[k], 'contact', `${k}.contact`); wrap(g.render.sky, 'update', 'sky'); wrap(g.render.air, 'update', 'air'); };
  window.alive = () => { const i = game.render.renderer.info, w = game.phys.world; return { bodies: w.bodies.len(), colliders: w.colliders.len(), joints: w.impulseJoints.len(), owners: game.phys.owners.size, geometries: i.memory.geometries, textures: i.memory.textures, programs: i.programs.length, rubble: game.destruct.rubble.length, loose: game.destruct.loose.pieces.length, debris: game.destruct.debris.length, shardVerts: game.shards.alloc.used, props: game.props.list?.length ?? 0, npcs: game.combat.npcs.length, structures: game.city.structures.length }; };
  window.play = async (start, frames, paced, every) => {
    const step = (0, eval)(`(${start})`)(); for (let i = 0; i < 40; i++) { game.update(1 / 72); game.render.renderer.shadowMap.needsUpdate = i % 2 === 0; game.draw(); await new Promise((r) => setTimeout(r)); } await new Promise((r) => setTimeout(r, 300)); gc();
    const ms = [], sys = {}, draw = [], calls = [], tris = [], buf = [], tex = [], worst = []; split(); const before = alive(), links = U.compiles; const ch = new MessageChannel(); let go; ch.port1.onmessage = () => go(); const rest = () => new Promise((r) => { go = r; ch.port2.postMessage(0); });
    for (let i = 0; i < frames; i++) {
      const t0 = performance.now(); for (const k in T) T[k] = 0; step(i); const t1 = performance.now(); game.update(1 / 72); const d = performance.now() - t0; ms.push(d); void t1;
      for (const k in T) (sys[k] ??= []).push(+T[k].toFixed(3)); if (worst.length < 8 || d > worst[worst.length - 1][0]) { worst.push([+d.toFixed(2), i, Object.entries(T).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(', ')]); worst.sort((a, b) => b[0] - a[0]); worst.length = Math.min(8, worst.length); }
      U.buf = U.tex = 0; const t2 = performance.now(), c0 = U.compiles, sh = game.render.renderer.shadowMap; if (every === 1 || i % every < 2) { sh.needsUpdate = i % every % 2 === 0; game.draw(); draw.push(performance.now() - t2); const q = game.render.renderer.info.render; calls.push(q.calls); tris.push(q.triangles); if (every === 1) { buf.push(U.buf); tex.push(U.tex); } else if (i % every === 1) { buf.push(U.buf); tex.push(U.tex); } if (U.compiles > c0) (window.late ??= []).push([i, U.compiles - c0]); }
      if (paced) while (performance.now() - t0 < 1000 / 72) await rest(); else await rest();
    }
    return { ms, draw, sys, calls, tris, buf, tex, worst, before, after: alive(), links: U.compiles - links, late: window.late ?? [], slotsLeft: game.shards.slotsLeft, wait: game.destruct.waiting.length };
  };
};

const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1), at = (a, q) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * q))] ?? 0, mid = (a) => at(a, 0.5), r = (x, n = 2) => +x.toFixed(n);
const local = ['/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);

export async function bench(name, { profile = false, alloc = false, trace = false, extra = '' } = {}) {
  // Isolated pages get a clock that ticks every 5 microseconds instead of every 100
  const server = await preview({ build: { outDir: dist }, preview: { port: 7100 + Math.floor(Math.random() * 900), host: '127.0.0.1', headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } }, logLevel: 'error' });
  const browser = await chromium.launch({ executablePath: process.env.CHROME ?? local, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--js-flags=--expose-gc'] });
  try {
    const g = await open({ query: '&quality=low', width: 320, height: 180, dev: server.resolvedUrls.local[0], guest: browser }), S = SCENES[name]; await g.ev(probe); const cdp = await g.page.context().newCDPSession(g.page); let more = {}; if (extra) await g.ev(extra);
    await g.ev(() => gc()); const heap0 = await g.ev(() => performance.memory.usedJSHeapSize);
    if (profile) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); await cdp.send('Profiler.start'); }
    if (alloc) await cdp.send('HeapProfiler.startSampling', { samplingInterval: 8192, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    const events = []; if (trace) { cdp.on('Tracing.dataCollected', (e) => events.push(...e.value)); await cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['devtools.timeline', 'v8', 'disabled-by-default-v8.gc'] } }); }
    const out = await g.ev(([s, n, p, e]) => play(s, n, p, e), [S.start.toString(), S.frames, !!S.paced, every]);
    if (profile) more.profile = (await cdp.send('Profiler.stop')).profile; if (alloc) more.alloc = (await cdp.send('HeapProfiler.stopSampling')).profile;
    if (trace) { const end = new Promise((f) => cdp.once('Tracing.tracingComplete', f)); await cdp.send('Tracing.end'); await end; more.events = events; }
    await g.ev(() => gc()); out.heap = [heap0, await g.ev(() => performance.memory.usedJSHeapSize)]; out.errors = g.errors; return { ...out, ...more, notes: await g.ev(() => window.notes) };
  } finally { await browser.close(); await server.close(); }
}
/** The numbers of one scene. Every run plays the same frames, so the quickest of the runs is taken frame by frame: what other programs on this machine cost falls out. */
export const sum = (list) => { const f = (k) => mid(list.map(k)), sys = {}, ms = list[0].ms.map((_, i) => Math.min(...list.map((o) => o.ms[i]))); const low = (g) => list[0].ms.map((_, i) => Math.min(...list.map((o) => g(o)[i]))); for (const k in list[0].sys) { const a = low((o) => o.sys[k]); sys[k] = [r(mean(a)), r(Math.max(...a), 1)]; }
  const why = (i) => Object.keys(sys).map((k) => [k, Math.min(...list.map((o) => o.sys[k][i]))]).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(', ');
  return { avg: r(mean(ms)), p99: r(at(ms, 0.99), 1), worst: r(Math.max(...ms), 1), over4: ms.filter((x) => x > 4).length, slow: ms.map((x, i) => [r(x, 1), i]).sort((a, b) => b[0] - a[0]).slice(0, 12).map(([x, i]) => [x, i, why(i)]), frames: list[0].ms.length, draw: r(f((o) => mid(o.draw))), calls: Math.round(f((o) => mean(o.calls))), tris: Math.round(f((o) => mean(o.tris)) / 1000), bufKB: Math.round(f((o) => mean(o.buf)) / 1024), bufMaxKB: Math.round(f((o) => Math.max(...o.buf)) / 1024), texKB: Math.round(f((o) => mean(o.tex)) / 1024), drawMax: r(Math.max(...list[0].draw.map((_, i) => Math.min(...list.map((o) => o.draw[i])))), 1), links: f((o) => o.links), heapMB: [r(f((o) => o.heap[0] / 1048576), 0), r(f((o) => o.heap[1] / 1048576), 0)], spread: [r(Math.min(...list.map((o) => mean(o.ms)))), r(Math.max(...list.map((o) => mean(o.ms))))], sys, after: list[0].after, before: list[0].before }; };

if (process.argv[1]?.endsWith('bench.mjs')) {
  const all = {}; console.log('| scene | avg ms | p99 | worst | frames >4ms | draw() CPU | calls | k tris | buffer KB/frame (max) | texture KB/frame | late shaders | heap MB before/after | avg, lowest to highest run |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const n of names.length ? names : Object.keys(SCENES)) {
    const list = []; for (let i = 0; i < runs; i++) list.push(await bench(n, { profile: !!arg('profile'), alloc: !!arg('alloc'), trace: !!arg('trace'), extra: arg('with') ? readFileSync(arg('with'), 'utf8') : '' })); const q = (all[n] = { ...sum(list), runs: list.map(({ profile, alloc, events, sys, ...o }) => o) });
    console.log(`| ${n} | ${q.avg} | ${q.p99} | ${q.worst} | ${q.over4}/${q.frames} | ${q.draw} | ${q.calls} | ${q.tris} | ${q.bufKB} (${q.bufMaxKB}) | ${q.texKB} | ${q.links} | ${q.heapMB.join(' / ')} | ${q.spread.join(' to ')} |`);
    for (const k of ['profile', 'alloc', 'events']) if (list[0][k]) writeFileSync(new URL(`./tmp/${n}.${k}.json`, import.meta.url), JSON.stringify(list[0][k])); if (list[0].notes) console.log(n, 'notes', JSON.stringify(list[0].notes)); for (const o of list) if (o.errors.length) console.log(n, 'errors', o.errors.slice(0, 3));
  }
  if (arg('json')) writeFileSync(arg('json'), JSON.stringify(all));
}
