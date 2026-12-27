import { Game } from './core/Game';
import { CHOICES, type PowerType } from './core/Settings';
import { HAIRS, PANTS, POWERS, SHIRTS } from './powers/Powers';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const q = new URLSearchParams(location.search), game = new Game(), vrB = $<HTMLButtonElement>('vr'), deB = $<HTMLButtonElement>('desk'), msg = $('msg'), bar = document.querySelector<HTMLElement>('#bar i')!;
const progress = async (t: string, k: number) => { msg.textContent = t; bar.style.transform = `scaleX(${k})`; await new Promise((r) => setTimeout(r, 16)); };
let last = 0;

function loop(t: number, frame?: XRFrame) {
  const raw = Math.min(0.1, Math.max(0.001, (t - last) / 1000)); last = t;
  const t0 = performance.now();
  if (!game.paused) game.update(raw, frame); else game.preview(raw);
  game.draw(); game.perf.frame(raw, performance.now() - t0);
}
function play(vr: boolean) { game.paused = false; game.audio.start(); $('start').classList.add('off'); $('hud').classList.toggle('on', !vr); game.desktop.enabled = !vr; }
function menu() { $('start').classList.remove('off'); $('hud').classList.remove('on'); game.desktop.enabled = false; game.paused = true; }

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, o: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]) => { const e = Object.assign(document.createElement(tag), o); e.append(...kids); return e; };
const css = (c: number) => '#' + c.toString(16).padStart(6, '0');
/** The character and settings choices on the start page. The hero in the shop mirror behind the page changes with them. */
function choices() {
  const { v } = game.settings, card = (Object.keys(POWERS) as PowerType[]).map((k) => { const d = POWERS[k], b = el('button', { type: 'button', onclick: () => game.settings.set('power', k) }, d.name, el('span', { textContent: d.line })); b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(v.power === k)); b.style.setProperty('--c', css(d.skin[1])); return b; });
  $('powers').replaceChildren(...card); const dl = el('dl'); for (const [a, b] of POWERS[v.power].how) dl.append(el('dt', { textContent: a }), el('dd', { textContent: b })); $('how').replaceChildren(dl);
  const row = (name: string, list: number[], k: 'tone' | 'hair' | 'shirt' | 'pants') => el('div', { className: 'sw' }, el('b', { textContent: name }), ...list.map((c, i) => { const b = el('button', { type: 'button', ariaLabel: `${name} ${i + 1}`, onclick: () => game.settings.set(k, i) }); b.setAttribute('aria-pressed', String(v[k] === i)); b.style.setProperty('--c', css(c)); return b; }));
  $('looks').replaceChildren(row('Skin', POWERS[v.power].skin, 'tone'), row('Hair', HAIRS, 'hair'), row('Shirt', SHIRTS, 'shirt'), row('Trousers', PANTS, 'pants'));
  $('opts').replaceChildren(...CHOICES.map((c) => el('div', { className: 'op' }, el('b', { textContent: c.title }), el('div', { className: 'row' }, ...c.options.map((o) => { const b = el('button', { type: 'button', textContent: o.label, onclick: () => game.settings.set(c.key, o.value as never) }); b.setAttribute('aria-pressed', String(v[c.key] === o.value)); return b; })), el('small', { textContent: c.options.find((o) => o.value === v[c.key])?.note ?? '' }))));
}

async function boot() {
  choices(); game.settings.on(choices);
  try { await game.init($<HTMLCanvasElement>('view'), progress, q.get('quality')); } catch (e) { console.error(e); msg.textContent = 'The game could not start on this device. It needs WebGL 2 and WebAssembly.'; return; }
  deB.disabled = false;
  const ok = await navigator.xr?.isSessionSupported('immersive-vr').catch(() => false);
  vrB.disabled = !ok; msg.textContent = ok ? 'Ready' : 'Ready. To play in VR, open this page in the Meta Quest browser.';
  if (!ok) { deB.classList.remove('alt'); vrB.classList.add('alt'); }
  vrB.onclick = async () => { try { play(true); await game.vr.start(() => { menu(); game.render.resize(); }, game.perf.tier ? 1 : 0.9); } catch (e) { console.error(e); menu(); msg.textContent = 'VR did not start. Check that the headset is awake and try again.'; } };
  deB.onclick = () => { play(false); $('view').requestPointerLock?.(); };
  addEventListener('keydown', (e) => { if (e.code === 'Escape' && !game.vr.active && !game.paused) menu(); });
  if (q.has('debug')) (window as any).game = game;
  if (!q.has('step')) game.render.renderer.setAnimationLoop(loop);
  document.documentElement.dataset.ready = '1';
}
boot();
