// Shared helpers for driving the built game in a headless browser.
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';

const local = ['/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);
export const OUT = new URL('./out/', import.meta.url).pathname; mkdirSync(OUT, { recursive: true });

/** Opens the game with its render loop stopped; frames advance only when a test asks. */
export async function open({ query = '', vr = false, width = 960, height = 540, dev = null, guest = null, args = [] } = {}) {
  const server = dev ? null : await preview({ preview: { port: 4173 + Math.floor(Math.random() * 500), host: '127.0.0.1' }, logLevel: 'error' });
  const url = dev ?? server.resolvedUrls.local[0];
  const browser = guest ?? await chromium.launch({ executablePath: process.env.CHROME ?? local, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns', ...args] });
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = []; page.on('pageerror', (e) => errors.push(String(e.stack ?? e))); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  if (vr) { await page.addInitScript(readFileSync(new URL('../../node_modules/iwer/build/iwer.min.js', import.meta.url), 'utf8')); await page.addInitScript(() => { const X = window.IWER ?? globalThis.IWER; const d = new X.XRDevice(X.metaQuest3); d.installRuntime({ forceInstall: true }); window.xrDevice = d; }); }
  const t0 = Date.now();
  await page.goto(`${url}?debug${vr ? "" : "&step"}${query}`); await page.waitForFunction(() => document.documentElement.dataset.ready === '1' || /could not/.test(document.getElementById('msg').textContent), null, { timeout: 180000 });
  const loadMs = Date.now() - t0;
  await page.evaluate(() => {
    const g = window.game;
    g.perf.hold = true; g.perf.look(0);
    window.run = (n, dt = 1 / 72) => { let t = 0, m = 0; for (let i = 0; i < n; i++) { const a = performance.now(); g.update(dt); const d = performance.now() - a; t += d; m = Math.max(m, d); } return { avg: +(t / n).toFixed(2), max: +m.toFixed(1) }; };
    /** Draws from a free camera without disturbing the player's rig. */
    window.view = (p, l, fov = 60) => {
      const cam = g.render.camera, T = cam.position.constructor, sp = cam.position.clone(), sq = cam.quaternion.clone(), par = cam.parent, m = cam.layers.mask, f = cam.fov;
      g.render.scene.add(cam); cam.position.set(...p); cam.lookAt(new T(...l)); cam.fov = fov; cam.updateProjectionMatrix(); cam.updateMatrixWorld(true); cam.layers.enableAll(); cam.layers.disable(9);
      // Reflections are drawn over several frames: give them time to catch up with this view
      if (window.settle) { for (let i = 0; i < 12; i++) g.draw(); g.render.renderer.info.reset(); }
      const u = window.shot(); par.add(cam); cam.position.copy(sp); cam.quaternion.copy(sq); cam.layers.mask = m; cam.fov = f; cam.updateProjectionMatrix(); return u;
    };
    window.shot = (q = 0.85) => { g.render.renderer.shadowMap.needsUpdate = true; g.draw(); return g.render.renderer.domElement.toDataURL('image/jpeg', q); };
  });
  return {
    page, errors, loadMs, browser, url, run: (n, dt) => page.evaluate(([n, dt]) => window.run(n, dt), [n, dt]), ev: (f, a) => page.evaluate(f, a),
    shot: async (name, p, l, fov) => { const d = await page.evaluate(([p, l, fov]) => (p ? window.view(p, l, fov) : window.shot()), [p, l, fov]); const { writeFileSync } = await import('node:fs'); writeFileSync(OUT + name + '.jpg', Buffer.from(d.split(',')[1], 'base64')); },
    close: async () => { if (!guest) await browser.close(); else await page.close(); await server?.close(); },
  };
}

/** Two players in one browser, with a meeting point of their own. both(n) lets both games run side by side. */
export async function openTwo({ query = '', vr = false, join = true, ...o } = {}) {
  const { PeerServer } = await import('peer'), port = 9300 + Math.floor(Math.random() * 500), meet = PeerServer({ port, host: '127.0.0.1', path: '/' }), q = `&meet=${port}${query}`;
  const a = await open({ query: q, ...o }), b = await open({ query: q, vr, ...o, dev: a.url, guest: a.browser }), wait = (p, s) => p.waitForFunction((s) => game.coop.link.state === s, s, { timeout: 30000 });
  const two = { a, b, port, errors: a.errors, both: async (n, step = 4) => { for (let i = 0; i < n; i += step) { await a.run(step); await b.run(step); } }, until: async (p, f, n = 240, x) => { for (let i = 0; i < n; i += 6) { if (await p.ev(f, x)) return true; await two.both(6, 3); } return !!(await p.ev(f, x)); },
    meet: async () => { await a.ev(() => void game.coop.link.open()); await wait(a.page, 'waiting'); await b.ev((c) => void game.coop.link.join(c), await a.ev(() => game.coop.link.code)); await Promise.all([wait(a.page, 'on'), wait(b.page, 'on')]); await two.both(24, 3); },
    close: async () => { a.errors.push(...b.errors.splice(0)); if (!b.page.isClosed()) await b.close(); await a.close(); await new Promise((r) => meet.close ? meet.close(r) : r()); } };
  if (join) await two.meet(); return two;
}
