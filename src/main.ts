import { Game } from './core/Game';
import { CHOICES, type PowerType } from './core/Settings';
import { loadFaces, panel, word } from './ui/art';
import { INK, PAPER, loadType, mix, rock, shape, shard } from './ui/ink';
import { repaint, skin, stone } from './ui/skin';
import { THEME } from './ui/theme';
import { tidyCode } from './net/Link';
import { HAIRS, PANTS, POWERS, SHIRTS } from './powers/Powers';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const q = new URLSearchParams(location.search), game = new Game(), vrB = $<HTMLButtonElement>('vr'), deB = $<HTMLButtonElement>('desk'), msg = $('msg'), tones = () => THEME[game.settings.v.power];
let done = 0;
const progress = async (t: string, k: number) => { msg.textContent = t; done = k; repaint(); await new Promise((r) => setTimeout(r, 16)); };
let last = 0;

/** Is every program ready? */
let warm = false;
function loop(t: number, frame?: XRFrame) {
  const raw = Math.min(0.1, Math.max(0.001, (t - last) / 1000)); last = t;
  const t0 = performance.now();
  if (game.vr.away) game.vr.idle(game.input); // the headset's own menu is up, or it is off the head
  else if (!game.paused) game.update(raw, frame); else game.preview(raw);
  if (!warm && !game.vr.active) warm = game.warm.step(); // behind the start page, a piece a frame
  game.draw(); game.perf.frame(raw, performance.now() - t0);
}
function play(vr: boolean) { if (!warm) { warm = true; game.warm.finish(); } game.begin(); game.paused = false; game.audio.start(); $('start').classList.add('off'); $('hud').classList.toggle('on', !vr); game.desktop.enabled = !vr; }
function menu() { deB.lastChild!.textContent = 'Keep playing'; $('tale').lastChild!.textContent = 'The city is holding its breath.'; $('start').classList.remove('off'); $('hud').classList.remove('on'); game.desktop.enabled = false; game.paused = true; }

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, o: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]) => { const e = Object.assign(document.createElement(tag), o); e.append(...kids); return e; };
const css = (c: number) => '#' + c.toString(16).padStart(6, '0');
/** What every hero can do, with a headset and with a keyboard. */
const COMMON: [string, string, string][] = [['Punch', 'Swing your fist', 'Click'], ['Guard', 'Both fists in front of your face', 'B'], ['Grab, throw, climb', 'Grip buttons', 'Right mouse or E'], ['Ground slam', 'Swing both fists down', 'G'], ['Clap', 'Slap your hands together', 'Hold C'], ['Move', 'Left stick', 'W A S D'], ['Turn', 'Right stick', 'Mouse'], ['Super speed', 'Click the left stick', 'Shift'], ['Slow motion', 'B', 'F'], ['Menu', 'Y', 'Esc'], ['Recalibrate height', 'X', ''], ['Outside view', '', 'V']];
const table = (rows: string[][]) => el('table', {}, ...rows.map((r) => el('tr', {}, ...r.map((t) => el('td', { textContent: t })))));
/** Title and headings are carved, so they change stone with the hero. */
const carved = (id: string, w: string, size: number, o = {}) => { const e = id === 'h1' ? document.querySelector('h1')! : $(id), src = word(w, size, tones(), o), cv = el('canvas', { width: src.width, height: src.height }); cv.getContext('2d')!.drawImage(src, 0, 0); e.replaceChildren(cv); };
let seeds = 2;
const cut = (b: HTMLElement, mood: () => 'idle' | 'hot' | 'dark', slant?: number) => { stone(b, tones, mood, (seeds += 3), slant); return b; };
/** The parts of the page that are painted once and repainted when the hero changes. */
function dress() {
  for (const b of document.querySelectorAll<HTMLElement>('.act')) cut(b, () => (b.classList.contains('main') ? 'hot' : 'idle'));
  skin($('tale'), (c, w, h) => { const p = shard(3, 3, w - 6, h - 8, 4, 0.1, 0.6); c.save(); c.translate(3, 5); shape(c, p, INK, 4); c.restore(); shape(c, p, PAPER, 4); }); skin($('h-tip'), (c, w, h) => { const p = shard(3, 3, w - 6, h - 8, 7, 0.1, 0.6); c.save(); c.translate(3, 5); shape(c, p, INK, 5); c.restore(); shape(c, p, PAPER, 5); });
  skin($('look'), (c, w, h) => shape(c, shard(3, 3, w - 6, h - 6, 12, innerWidth > 820 ? 0.22 : 0.03, 0.6), mix(tones().deep, INK, 0.45) + 'e6', 4));
  skin($('bar'), (c, w, h) => { rock(c, 0, 0, w, h, tones(), { mood: 'dark', seed: 5, slant: 0.4, crack: false }); if (done > 0.03) rock(c, 0, 0, Math.max(30, w * done), h, tones(), { mood: 'hot', seed: 5, slant: 0.4 }); });
}
/** The choices on the start page. The hero raging behind it changes with them. */
function choices() {
  const { v } = game.settings, th = tones(); for (const k of ['body', 'deep', 'hot'] as const) document.documentElement.style.setProperty('--' + k, th[k]); carved('h1', 'SMASHING', 230, { swell: 0.2, glow: 26 }); carved('t-opts', 'SETTINGS', 92); carved('t-keys', 'CONTROLS', 92); carved('t-duo', 'TWO PLAYERS', 92); duo(); $('tale').lastChild?.nodeType === 3 ? ($('tale').lastChild!.textContent = POWERS[v.power].line) : $('tale').append(POWERS[v.power].line);
  const row = (name: string, list: number[], k: 'tone' | 'hair' | 'shirt' | 'pants') => el('div', { className: 'sw' }, el('b', { textContent: name }), ...list.map((c, i) => { const b = el('button', { type: 'button', ariaLabel: `${name} ${i + 1}`, onclick: () => game.settings.set(k, i) }); b.setAttribute('aria-pressed', String(v[k] === i)); b.style.setProperty('--k', css(c)); return b; }));
  const box = $('powers'), look = $('look'), ids = Object.keys(POWERS) as PowerType[], label = look.contains(document.activeElement) ? document.activeElement!.getAttribute('aria-label') : '';
  if (!box.children.length) box.append(...ids.map((k) => { const b = el('button', { type: 'button', className: 'pick', ariaLabel: `${POWERS[k].name}: ${POWERS[k].line}`, onclick: () => game.settings.set('power', k) }); b.setAttribute('role', 'radio'); skin(b, (c, w, h, over) => panel(c, k, 0, 0, w, h, { on: game.settings.v.power === k, over, slant: innerWidth > 820 ? 0.2 : 0.12, focus: innerWidth > 820 ? 0.3 : 0.22, zoom: innerWidth > 820 ? 1 : 1.45, name: innerWidth > 820 ? h * 0.2 : 30 })); return el('div', { className: 'slab' }, b); }));
  ids.forEach((k, i) => { const s = box.children[i], on = v.power === k; s.classList.toggle('on', on); s.querySelector('.pick')!.setAttribute('aria-checked', String(on)); });
  look.replaceChildren(...look.querySelectorAll(':scope > .skin'), row('Skin', POWERS[v.power].skin, 'tone'), row('Hair', HAIRS, 'hair'), row('Shirt', SHIRTS, 'shirt'), row('Trousers', PANTS, 'pants')); if (label) look.querySelector<HTMLElement>(`[aria-label="${label}"]`)?.focus();
  const at = document.activeElement?.closest('#opts-list') ? document.activeElement.id : ''; seeds = 40; $('opts-list').replaceChildren(...CHOICES.map((c) => el('div', { className: 'op' }, el('h3', { textContent: c.title }), el('div', { className: 'row' }, ...c.options.map((o) => { const b = el('button', { type: 'button', id: `o-${c.key}-${o.value}`, textContent: o.label, onclick: () => game.settings.set(c.key, o.value as never) }), on = v[c.key] === o.value; b.setAttribute('aria-pressed', String(on)); return cut(b, () => (on ? 'hot' : 'dark')); })), el('p', { textContent: c.options.find((o) => o.value === v[c.key])?.note ?? '' })))); if (at) $(at)?.focus();
  $('keys-list').replaceChildren(el('h3', { textContent: `Only ${POWERS[v.power].name.toLowerCase()} can` }), table(POWERS[v.power].how.map(([a, b]) => { const m = /^(.*?) \(([^)]*)\)(.*)$/.exec(b); return m ? [a, m[1] + m[3], m[2].charAt(0).toUpperCase() + m[2].slice(1)] : [a, b, '']; })), el('h3', { textContent: 'Every hero' }), table([['', 'Headset', 'Keyboard'], ...COMMON])); repaint();
}

/** Two players: one makes a room, the other comes in with its code. */
function duo(note = '') {
  const co = game.coop, l = co?.link, box = $('duo-list'), typed = box.querySelector('input')?.value ?? '', op = (t: string, kids: (Node | string)[], text = '') => el('div', { className: 'op' }, el('h3', { textContent: t }), el('div', { className: 'row' }, ...kids), el('p', { textContent: text })); let n = 70;
  const b = (label: string, act: () => void, hot = false) => { const e = el('button', { type: 'button', textContent: label, onclick: act }); if (hot) e.setAttribute('aria-pressed', 'true'); seeds = n += 3; return cut(e, () => (hot ? 'hot' : 'dark')); };
  if (!l) { box.replaceChildren(el('p', { textContent: 'The city is still loading.' })); return; }
  if (l.state === 'off') {
    const field = document.createElement('input'); field.type = 'text'; field.value = typed || tidyCode(q.get('join') ?? ''); field.maxLength = 9; field.autocomplete = 'off'; field.spellcheck = false; field.ariaLabel = 'Code of the room'; field.onkeydown = (e) => { if (e.key === 'Enter') void l.join(field.value); };
    box.replaceChildren(op('Make a room', [b('Get a code', () => void l.open(), true)], 'You get a code. Your friend types it in on their headset or computer.'), op('Join a room', [field, b('Join', () => void l.join(field.value))], l.note || 'Type the code your friend has.'), el('p', { textContent: 'You share one city. Everything either of you smashes is smashed for both, and you cannot hurt each other.' }));
  } else if (l.host && l.state !== 'on') {
    const link = `${location.origin}${location.pathname}?join=${l.code}`, kids = l.state === 'waiting' ? [b('Copy link', () => void navigator.clipboard.writeText(link).then(() => duo('Link copied. Send it to your friend.'), () => duo(link))), b('Close room', () => l.close())] : [b('Cancel', () => l.close())];
    box.replaceChildren(el('div', { className: 'op' }, el('h3', { textContent: 'Your code' }), el('p', { className: 'code', textContent: l.state === 'waiting' ? l.code : '. . .' }), el('div', { className: 'row' }, ...kids), el('p', { textContent: note || l.note || (l.state === 'waiting' ? 'Waiting for your friend. You can start playing, they can come in any time.' : 'Getting a code.') })));
  } else box.replaceChildren(op(l.state === 'on' ? 'You are playing together' : l.state === 'lost' ? 'Connection lost' : 'Joining', [b(l.state === 'on' ? 'Leave' : 'Cancel', () => l.close())], l.note || (l.state === 'on' ? `Room ${l.code}. In the game, a column of light shows where your friend is, and the World page of the menu takes you there.` : 'Looking for your friend.')));
  repaint();
}

async function boot() {
  await loadType(); dress(); choices(); let was = game.settings.v.power;
  game.settings.on(() => { choices(); if (game.settings.v.power === was) return; was = game.settings.v.power; const s = $('start').classList; s.remove('hit'); void $('start').offsetWidth; s.add('hit'); }); void loadFaces().then(repaint); for (const k of ['opts', 'keys', 'duo']) $('b-' + k).onclick = () => $<HTMLDialogElement>(k).showModal(); $('start').classList.add('hit');
  try { await game.init($<HTMLCanvasElement>('view'), progress, q.get('quality')); } catch (e) { console.error(e); msg.textContent = 'The game could not start on this device. It needs WebGL 2 and WebAssembly.'; return; }
  deB.disabled = false; $('start').classList.add('live'); game.coop.onState = () => duo(); duo(); if (tidyCode(q.get('join') ?? '').length === 5) { $<HTMLDialogElement>('duo').showModal(); void game.coop.link.join(q.get('join')!); }
  const ok = await navigator.xr?.isSessionSupported('immersive-vr').catch(() => false);
  vrB.disabled = !ok; msg.textContent = ok ? 'Ready' : 'For VR, open this page in the Meta Quest browser.';
  if (!ok) { deB.classList.add('main'); vrB.classList.remove('main'); repaint(); }
  vrB.onclick = async () => { try { play(true); await game.vr.start(() => { menu(); game.render.resize(); }, game.perf.frameScale); } catch (e) { console.error(e); menu(); msg.textContent = 'VR did not start. Check that the headset is awake and try again.'; } };
  deB.onclick = () => { play(false); $('view').requestPointerLock?.(); };
  addEventListener('keydown', (e) => { if (e.code === 'Escape' && !game.vr.active && !game.paused) menu(); });
  if (q.has('debug')) (window as any).game = game;
  if (!q.has('step')) game.render.renderer.setAnimationLoop(loop);
  document.documentElement.dataset.ready = '1';
}
boot();
