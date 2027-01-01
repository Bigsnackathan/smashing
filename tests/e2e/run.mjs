// Plays the built game in headless browsers: npm run build && npm run test:e2e [suite ...]
import { spawn } from 'node:child_process';


const all = ['coop', 'coopvr', 'transform', 'destruction', 'abilities', 'clap', 'world', 'army', 'combat', 'activities', 'quest', 'vr', 'tracking', 'powers', 'armor', 'armorvr', 'hammer', 'giant', 'grapple', 'grapplevr', 'rush', 'size', 'sizebig', 'ice', 'iceride', 'rival', 'rivals', 'rescue', 'rescuevr', 'response', 'open', 'machines', 'brawl', 'fists', 'foes', 'damage', 'looks', 'soak', 'collapse', 'breakage', 'sound', 'ground', 'physics', 'limp', 'journey'], want = process.argv.slice(2), list = want.length ? want : all;


let bad = 0;
const one = (n) => new Promise((ok) => { const t = Date.now(), p = spawn(process.execPath, [new URL('./suites.mjs', import.meta.url).pathname, n]); let o = ''; p.stdout.on('data', (d) => (o += d)); p.stderr.on('data', (d) => (o += d)); const k = setTimeout(() => p.kill('SIGKILL'), 240000); p.on('close', (c) => { clearTimeout(k); if (c) bad++; console.log(`${c ? 'FAIL' : 'ok  '} ${n} (${((Date.now() - t) / 1000).toFixed(0)} s)\n${o.replace(/^/gm, '     ')}`); ok(); }); });
const q = [...list]; await Promise.all([0, 1].map(async () => { while (q.length) await one(q.shift()); }));
process.exit(bad ? 1 : 0);
