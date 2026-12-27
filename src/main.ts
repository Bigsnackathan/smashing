import { Game } from './core/Game';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const q = new URLSearchParams(location.search), game = new Game(), vrB = $<HTMLButtonElement>('vr'), deB = $<HTMLButtonElement>('desk'), msg = $('msg'), bar = document.querySelector<HTMLElement>('#bar i')!;
const progress = async (t: string, k: number) => { msg.textContent = t; bar.style.transform = `scaleX(${k})`; await new Promise((r) => setTimeout(r, 16)); };
let last = 0;

function loop(t: number, frame?: XRFrame) {
  const raw = Math.min(0.1, Math.max(0.001, (t - last) / 1000)); last = t;
  const t0 = performance.now();
  if (!game.paused) game.update(raw, frame);
  game.draw(); game.perf.frame(raw, performance.now() - t0);
}
function play(vr: boolean) { game.paused = false; game.audio.start(); $('start').classList.add('off'); $('hud').classList.toggle('on', !vr); game.desktop.enabled = !vr; }
function menu() { $('start').classList.remove('off'); $('hud').classList.remove('on'); game.desktop.enabled = false; game.paused = true; }

async function boot() {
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
