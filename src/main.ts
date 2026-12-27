import { Game } from './core/Game';
import { CHOICES, type PowerType } from './core/Settings';
import { THEME, loadType } from './ui/theme';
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
function play(vr: boolean) { game.begin(); game.paused = false; game.audio.start(); $('start').classList.add('off'); $('hud').classList.toggle('on', !vr); game.desktop.enabled = !vr; }
function menu() { $('start').classList.remove('off'); $('hud').classList.remove('on'); game.desktop.enabled = false; game.paused = true; }

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, o: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]) => { const e = Object.assign(document.createElement(tag), o); e.append(...kids); return e; };
const css = (c: number) => '#' + c.toString(16).padStart(6, '0');
/** What every hero can do, with a headset and with a keyboard. */
const COMMON: [string, string, string][] = [['Punch', 'Swing your fist', 'Click'], ['Guard', 'Both fists in front of your face', 'B'], ['Grab, throw, climb', 'Grip buttons', 'Right mouse or E'], ['Ground slam', 'Swing both fists down', 'G'], ['Clap', 'Slap your hands together', 'Hold C'], ['Move', 'Left stick', 'W A S D'], ['Turn', 'Right stick', 'Mouse'], ['Super speed', 'Click the left stick', 'Shift'], ['Slow motion', 'B', 'F'], ['Menu', 'Y', 'Esc'], ['Recalibrate height', 'X', ''], ['Outside view', '', 'V']];
const table = (rows: string[][]) => el('table', {}, ...rows.map((r) => el('tr', {}, ...r.map((t) => el('td', { textContent: t })))));
/** The choices on the start page. The hero standing in the city behind it changes with them. */
function choices() {
  const { v } = game.settings, th = THEME[v.power]; for (const k of ['body', 'deep', 'hot'] as const) document.documentElement.style.setProperty('--' + k, th[k]);
  const row = (name: string, list: number[], k: 'tone' | 'hair' | 'shirt' | 'pants') => el('div', { className: 'sw' }, el('b', { textContent: name }), ...list.map((c, i) => { const b = el('button', { type: 'button', ariaLabel: `${name} ${i + 1}`, onclick: () => game.settings.set(k, i) }); b.setAttribute('aria-pressed', String(v[k] === i)); b.style.setProperty('--k', css(c)); return b; }));
  const box = $('powers'), ids = Object.keys(POWERS) as PowerType[], had = document.activeElement?.closest('.slab') as HTMLElement | null, label = document.activeElement?.getAttribute('aria-label');
  if (!box.children.length) box.append(...ids.map((k) => { const d = POWERS[k], b = el('button', { type: 'button', className: 'pick', onclick: () => game.settings.set('power', k) }, el('b', { textContent: d.name }), el('span', { textContent: d.line })), s = el('div', { className: 'slab' }, b, el('div', { className: 'look' })); b.setAttribute('role', 'radio'); s.style.setProperty('--c', THEME[k].body); return s; }));
  ids.forEach((k, i) => { const s = box.children[i], on = v.power === k; s.classList.toggle('on', on); s.querySelector('.pick')!.setAttribute('aria-checked', String(on)); s.querySelector('.look')!.replaceChildren(...(on ? [row('Skin', POWERS[k].skin, 'tone'), row('Hair', HAIRS, 'hair'), row('Shirt', SHIRTS, 'shirt'), row('Trousers', PANTS, 'pants')] : [])); });
  if (had && label) had.querySelector<HTMLElement>(`[aria-label="${label}"]`)?.focus();
  const at = document.activeElement?.closest('#opts-list') ? document.activeElement.id : ''; $('opts-list').replaceChildren(...CHOICES.map((c) => el('div', { className: 'op' }, el('h3', { textContent: c.title }), el('div', { className: 'row' }, ...c.options.map((o) => { const b = el('button', { type: 'button', id: `o-${c.key}-${o.value}`, textContent: o.label, onclick: () => game.settings.set(c.key, o.value as never) }); b.setAttribute('aria-pressed', String(v[c.key] === o.value)); return b; })), el('p', { textContent: c.options.find((o) => o.value === v[c.key])?.note ?? '' })))); if (at) $(at)?.focus();
  $('keys-list').replaceChildren(el('h3', { textContent: `Only ${POWERS[v.power].name.toLowerCase()} can` }), table(POWERS[v.power].how.map(([a, b]) => { const m = /^(.*?) \(([^)]*)\)(.*)$/.exec(b); return m ? [a, m[1] + m[3], m[2].charAt(0).toUpperCase() + m[2].slice(1)] : [a, b, '']; })), el('h3', { textContent: 'Every hero' }), table([['', 'Headset', 'Keyboard'], ...COMMON]));
}

async function boot() {
  choices(); game.settings.on(choices); for (const k of ['opts', 'keys']) $('b-' + k).onclick = () => $<HTMLDialogElement>(k).showModal(); await loadType(); $('start').classList.add('hit');
  try { await game.init($<HTMLCanvasElement>('view'), progress, q.get('quality')); } catch (e) { console.error(e); msg.textContent = 'The game could not start on this device. It needs WebGL 2 and WebAssembly.'; return; }
  deB.disabled = false;
  const ok = await navigator.xr?.isSessionSupported('immersive-vr').catch(() => false);
  vrB.disabled = !ok; msg.textContent = ok ? 'Ready' : 'For VR, open this page in the Meta Quest browser.';
  if (!ok) { deB.classList.add('main'); vrB.classList.remove('main'); }
  vrB.onclick = async () => { try { play(true); await game.vr.start(() => { menu(); game.render.resize(); }, game.perf.tier ? 1 : 0.9); } catch (e) { console.error(e); menu(); msg.textContent = 'VR did not start. Check that the headset is awake and try again.'; } };
  deB.onclick = () => { play(false); $('view').requestPointerLock?.(); };
  addEventListener('keydown', (e) => { if (e.code === 'Escape' && !game.vr.active && !game.paused) menu(); });
  if (q.has('debug')) (window as any).game = game;
  if (!q.has('step')) game.render.renderer.setAnimationLoop(loop);
  document.documentElement.dataset.ready = '1';
}
boot();
