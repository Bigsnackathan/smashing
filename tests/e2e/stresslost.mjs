// The graphics chip is taken away from the page and given back, as a headset does when it sleeps. The picture has to come back as it was, by itself.
import { open } from './harness.mjs';

export async function play(seed) {
  const g = await open({ width: 320, height: 180, query: '&quality=low' }), t0 = Date.now(), faults = {}, max = {}, note = (k, worst, at) => { faults[k] = { n: 1, worst, at: [0, 'context', at], ex: [] }; };
  try {
    let loads = 0; g.page.on('load', () => loads++);
    // The mean colour of sixteen parts of the picture, so that one black street is not lost in a bright sky
    const colours = () => g.ev(() => { const d = window.view([26, 9, 92], [20, 3, 40], 70), c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true }); c.width = c.height = 4; return new Promise((ok) => { const i = new Image(); i.onload = () => { x.drawImage(i, 0, 0, 4, 4); ok([...x.getImageData(0, 0, 4, 4).data].filter((_, k) => k % 4 < 3)); }; i.src = d; }); });
    await g.ev(() => { game.begin(); game.paused = false; document.getElementById('start').classList.add('off'); game.settings.set('response', 'peaceful'); game.travel(game.player.pos.clone().set(20, 0, 60)); for (let i = 0; i < 40; i++) game.update(1 / 72); for (let k = 0; k < 4; k++) game.ground.crater(game.player.pos.clone().set(14 + k * 5, 0, 70), 3, 0.8); for (let i = 0; i < 20; i++) game.update(1 / 72); });
    const before = await colours(), held = await g.ev(() => { const gl = game.render.renderer.getContext(); window.lost = gl.getExtension('WEBGL_lose_context'); const p = game.player.pos.toArray(); lost.loseContext(); return p; }); await g.page.waitForTimeout(600);
    await g.ev(() => { for (let i = 0; i < 20; i++) { try { game.update(1 / 72); game.draw(); } catch (e) { window.threw = String(e.stack ?? e).slice(0, 300); } } }); await g.ev(() => lost.restoreContext()); let off = 255, sec = 0; const from = Date.now();
    for (let i = 0; i < 12 && off > 24; i++) { await g.page.waitForTimeout(700); await g.page.waitForFunction(() => window.game && window.view && document.documentElement.dataset.ready === '1', null, { timeout: 20000 }).catch(() => {}); const now = await g.ev(() => { for (let i = 0; i < 20; i++) game.update(1 / 72); }).then(colours).catch(() => null); if (now) off = Math.max(...now.map((v, k) => Math.abs(v - before[k]))); sec = (Date.now() - from) / 1000; if (loads) break; }
    max['colour off, of 255'] = Math.round(off); max['seconds to come back'] = +sec.toFixed(1); max['page loaded again'] = loads; if (off > 30 && !loads) note('picture does not come back', Math.round(off), 'of 255, worst sixteenth of the picture');
    const threw = loads ? null : await g.ev(() => window.threw); if (threw) note('the game throws while the picture is gone', 1, threw); const p = await g.ev(() => window.game?.player.pos.toArray()); if (!p || Math.hypot(p[0] - held[0], p[2] - held[2]) > 3) note('player is somewhere else afterwards', 1, [held, p]);
    for (const e of g.errors.filter((e) => !/context lost|CONTEXT_LOST|Context Lost/i.test(e))) (faults['browser error'] ??= { n: 0, worst: 1, at: null, ex: [] }).n++, faults['browser error'].ex.length < 4 && faults['browser error'].ex.push(e.slice(0, 400));
    return { name: 'context', seed, pass: !Object.keys(faults).length, cut: false, load: g.loadMs, wall: +((Date.now() - t0) / 1000).toFixed(1), faults, max, series: [], frames: 0, seconds: 0, cpu: { avg: 0, p95: 0, p99: 0, max: 0 } };
  } finally { await g.close(); }
}
