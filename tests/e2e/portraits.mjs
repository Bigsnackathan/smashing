// Prints the heroes for the power panels with the game's own cover shader, into public/ui.
// Run after npm run build: node tests/e2e/portraits.mjs [hero]
import { mkdirSync, writeFileSync } from 'node:fs';
import { open } from './harness.mjs';
const dir = new URL('../../public/ui/', import.meta.url).pathname; mkdirSync(dir, { recursive: true });
for (const p of process.argv[2] ? [process.argv[2]] : ['green', 'red', 'blue', 'purple', 'steel', 'amber', 'pink', 'bone', 'ice']) {
  const g = await open({ width: 640, height: 800, query: '&quality=high' });
  const url = await g.ev(async (p) => {
    document.getElementById('start').style.display = 'none'; game.settings.set('power', p); for (let i = 0; i < 40; i++) game.preview(0.04); game.render.renderer.shadowMap.needsUpdate = true;
    const c = game.still, set = c.setViewOffset.bind(c); c.setViewOffset = (w, h) => set(w, h, 0, h * 0.0, w, h); const l = c.lookAt.bind(c); c.lookAt = (x, y, z) => l(x, y + ({ green: 0.2, blue: 0.12 }[p] ?? 0.235) * game.scaling.scale, z); Object.defineProperty(c, 'fov', { get: () => 33, set() {} }); game.preview(0.03); game.draw();
    const s = game.render.renderer.domElement, o = document.createElement('canvas'); o.width = 512; o.height = 640; o.getContext('2d').drawImage(s, 0, 0, 512, 640); return o.toDataURL('image/webp', 0.82);
  }, p);
  writeFileSync(dir + p + '.webp', Buffer.from(url.split(',')[1], 'base64')); console.log(p, g.errors.slice(0, 2)); await g.close();
}
process.exit();
