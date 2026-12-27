import { AdditiveBlending, DoubleSide, CanvasTexture, CylinderGeometry, Mesh, MeshBasicMaterial, PlaneGeometry, SphereGeometry, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { UP, V } from '../core/util';
import { CHOICES, type PowerType, type SettingsData } from '../core/Settings';
import { EXTRA, LEVELS } from '../combat/Response';
import { CHALK, THEME, plain, type } from './theme';
import { HAIRS, PANTS, POWERS, SHIRTS } from '../powers/Powers';

interface Hit { x: number; y: number; w: number; h: number; act: () => void }
/** The panel bends around you, so its edges are as close to your eyes as its middle. */
const BEND = 1.55, PW = 1.5, PH = 1.05;
const curved = () => { const g = new PlaneGeometry(PW, PH, 28, 1), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const a = p.getX(i) / BEND; p.setX(i, Math.sin(a) * BEND); p.setZ(i, BEND - Math.cos(a) * BEND); } return g; };
const W = 1200, H = 840, hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
/** The panel that hangs in front of you in VR: hero, world and settings. Point with either hand and pull the trigger. */
export class Menu {
  open = false; private tab = 'hero'; private mesh: Mesh; private cv = document.createElement('canvas'); private tex: CanvasTexture; private hits: Hit[] = []; private over = -1; private beam: Mesh; private dot: Mesh; private was = [true, true]; private armed = 0;
  /** Places offered for fast travel. */
  places: { name: string; p: Vector3 }[] = [];
  constructor(private g: Game) {
    this.cv.width = W; this.cv.height = H; this.tex = new CanvasTexture(this.cv); const mat = (o: object) => new MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false, fog: false, toneMapped: false, ...o });
    this.mesh = new Mesh(curved(), mat({ map: this.tex, side: DoubleSide })); this.beam = new Mesh(new CylinderGeometry(0.0025, 0.004, 1, 6).rotateX(Math.PI / 2).translate(0, 0, -0.5), mat({ color: 0xffffff, opacity: 0.55, blending: AdditiveBlending })); this.dot = new Mesh(new SphereGeometry(0.009, 10, 8), mat({ color: 0xffffff }));
    this.mesh.renderOrder = 30; this.beam.renderOrder = 31; this.dot.renderOrder = 32; for (const m of [this.mesh, this.beam, this.dot]) { m.visible = false; m.frustumCulled = false; g.render.scene.add(m); }
  }
  toggle(on = !this.open) {
    this.open = on; this.was = [true, true]; this.armed = 0.25; for (const m of [this.mesh, this.beam, this.dot]) m.visible = on; if (!on) return;
    const { player: p, scaling: s } = this.g, S = s.rigScale, f = V(p.gaze.x, 0, p.gaze.z).normalize(); this.mesh.position.copy(p.eye).addScaledVector(f, 1.55 * S).add(V(0, -0.1 * S, 0)); this.mesh.scale.setScalar(S); this.mesh.quaternion.setFromAxisAngle(UP, Math.atan2(-f.x, -f.z)); this.paint();
  }
  update(raw: number) {
    const { g } = this; if (g.input.menu && g.vr.active && !g.challenges.active) { this.toggle(); g.input.menu = false; } if (!this.open) return; if (!g.vr.active) { this.toggle(false); return; }
    this.armed -= raw; const p = g.player, S = g.scaling.rigScale, q = this.mesh.quaternion.clone().invert(); if (p.eye.distanceTo(this.mesh.position) > 4.5 * S) { this.toggle(false); return; }
    let best = -1, show = false; for (const i of [1, 0]) {
      const h = p.hands[i], o = h.world.clone().sub(this.mesh.position).applyQuaternion(q).divideScalar(S), d = h.aim.clone().applyQuaternion(q), A = d.x * d.x + d.z * d.z, B = o.x * d.x + (o.z - BEND) * d.z, C = o.x * o.x + (o.z - BEND) ** 2 - BEND * BEND, D = B * B - A * C, t = D > 0 && A > 0.01 ? (-B + Math.sqrt(D)) / A : -1, x = Math.atan2(o.x + d.x * t, BEND - o.z - d.z * t) * BEND, y = o.y + d.y * t, on = t > 0 && Math.abs(x) < 0.76 && Math.abs(y) < 0.54, press = g.input.hands[i].trigger > 0.6;
      if (on && !show) { show = true; this.beam.position.copy(h.world); this.beam.quaternion.setFromUnitVectors(V(0, 0, -1), h.aim); this.beam.scale.set(S, S, t * S); this.dot.position.copy(h.world).addScaledVector(h.aim, t * S); this.dot.scale.setScalar(S); const cx = (x / 1.5 + 0.5) * W, cy = (0.5 - y / 1.05) * H; best = this.hits.findIndex((k) => cx > k.x && cx < k.x + k.w && cy > k.y && cy < k.y + k.h); if (press && !this.was[i] && best >= 0 && this.armed <= 0) { g.haptics.pulse(i, 0.8, 50); g.audio.play('chime', null, 0.25, 1.4); this.hits[best].act(); if (this.open) this.paint(); } }
      this.was[i] = press;
    }
    this.beam.visible = this.dot.visible = show; if (best !== this.over) { this.over = best; if (best >= 0) g.haptics.pulse(1, 0.15, 20); this.paint(); }
  }
  /** Where a point of the painted panel sits in the world. */
  at(x: number, y: number) { const a = (x / W - 0.5) * PW / BEND; return V(Math.sin(a) * BEND, (0.5 - y / H) * PH, BEND - Math.cos(a) * BEND).multiplyScalar(this.mesh.scale.x).applyQuaternion(this.mesh.quaternion).add(this.mesh.position); }
  private paint() {
    const { g } = this, c = this.cv.getContext('2d')!, v = g.settings.v, th = THEME[v.power], set = <K extends keyof SettingsData>(k: K, x: SettingsData[K]) => g.settings.set(k, x); let n = 0; this.hits = [];
    c.clearRect(0, 0, W, H); c.save(); c.beginPath(); c.roundRect(0, 0, W, H, 16); c.clip(); c.fillStyle = th.deep; c.fillRect(0, 0, W, H); c.textBaseline = 'middle';
    const hot = (x: number, y: number, w: number, h: number, act: () => void) => { this.hits.push({ x, y, w, h, act }); return n++ === this.over; };
    const ring = (x: number, y: number, w: number, h: number) => { c.strokeStyle = CHALK; c.lineWidth = 5; c.strokeRect(x + 2.5, y + 2.5, w - 5, h - 5); };
    const cell = (x: number, y: number, w: number, h: number, label: string, on: boolean, act: () => void, size = 32) => { const o = hot(x, y, w, h, act); c.fillStyle = on ? CHALK : o ? 'rgba(244,247,239,0.28)' : 'rgba(244,247,239,0.12)'; c.fillRect(x, y, w, h); if (o) ring(x, y, w, h); c.fillStyle = on ? th.deep : CHALK; c.textAlign = 'center'; type(c, size, on ? 850 : 650); c.fillText(label, x + w / 2, y + h / 2 + 2, w - 20); };
    const head = (t: string, y: number, x = 40) => { c.textAlign = 'left'; c.fillStyle = th.hot; type(c, 30, 700); c.fillText(t, x, y); return x + c.measureText(t).width; };
    // Tabs: the one you are on is wide and in your colour
    let tx = 0; ([['hero', 'Hero'], ['world', 'World'], ['set', 'Settings'], ['', 'Close']] as const).forEach(([k, l]) => { const on = this.tab === k, w = on ? 480 : 240, o = hot(tx, 0, w, 100, () => { if (k) this.tab = k; else this.toggle(false); }); if (on || o) { c.fillStyle = on ? th.body : 'rgba(244,247,239,0.2)'; c.fillRect(tx, 0, w, 100); } if (o) ring(tx, 0, w, 100); c.textAlign = 'left'; c.fillStyle = CHALK; type(c, 42, on ? 900 : 700, on ? 'wide' : 'normal'); c.fillText(l, tx + 40, 53, w - 60); tx += w; });
    if (this.tab === 'hero') {
      let y = 100; (Object.keys(POWERS) as PowerType[]).forEach((k) => { const on = v.power === k, h = on ? 206 : 112, o = hot(0, y, W, h, () => set('power', k)); c.fillStyle = THEME[k].body; c.fillRect(0, y, W, h); if (o) { c.fillStyle = 'rgba(255,255,255,0.14)'; c.fillRect(0, y, W, h); ring(0, y, W, h); } c.textAlign = 'left'; c.fillStyle = CHALK; type(c, on ? 86 : 60, 900, on ? 'wide' : 'tight'); c.fillText(POWERS[k].name, 40, y + (on ? 78 : h / 2 + 3), 1120); if (on) { type(c, 34, 600); c.fillText(POWERS[k].line, 40, y + 162, 1120); } y += h; });
      const sw = (x: number, y: number, title: string, list: number[], k: 'tone' | 'hair' | 'shirt' | 'pants') => { head(title, y + 32, x); list.forEach((q, i) => { const X = x + 156 + i * 58, o = hot(X, y, 54, 62, () => set(k, i)); c.fillStyle = hex(q); c.fillRect(X, y, 54, 62); if (v[k] === i || o) { c.strokeStyle = CHALK; c.lineWidth = v[k] === i ? 8 : 4; c.strokeRect(X + 4, y + 4, 46, 54); if (v[k] === i) { c.strokeStyle = th.deep; c.lineWidth = 3; c.strokeRect(X + 9, y + 9, 36, 44); } } }); };
      sw(40, 666, 'Skin', POWERS[v.power].skin, 'tone'); sw(620, 666, 'Hair', HAIRS, 'hair'); sw(40, 750, 'Shirt', SHIRTS, 'shirt'); sw(620, 750, 'Trousers', PANTS, 'pants');
    } else if (this.tab === 'world') {
      const q4 = (i: number, y: number, h: number, l: string, on: boolean, act: () => void) => cell(40 + (i % 4) * 282, y + Math.floor(i / 4) * (h + 10), 274, h, l, on, act, 30);
      head('Pick a fight', 142); [...LEVELS.slice(1), ...EXTRA].forEach((l, i) => q4(i, 172, 74, plain(l), g.response.level === i + 1, () => { g.response.summon(i + 1); this.toggle(false); })); q4(7, 172, 74, 'Send all home', false, () => { g.response.calm(); this.toggle(false); });
      if (this.places.length) head('Travel to', 372); this.places.slice(0, 20).forEach((q, i) => q4(i, 402, 72, q.name, false, () => { g.travel(q.p); this.toggle(false); }));
    } else {
      const rows: (typeof CHOICES[number]['key'])[][] = [['response'], ['difficulty'], ['sky'], ['turn', 'comfort'], ['tips', 'music']];
      rows.forEach((r, j) => r.forEach((key, m) => { const q = CHOICES.find((k) => k.key === key)!, y = 116 + j * 144, span = (1120 - (r.length - 1) * 40) / r.length, x0 = 40 + m * (span + 40), note = q.options.find((o) => o.value === v[key])?.note, x = head(q.title, y + 24, x0); if (note) { type(c, 28, 500); c.fillStyle = CHALK; c.fillText(note, x + 28, y + 24); } const w = Math.min(280, (span - (q.options.length - 1) * 8) / q.options.length); q.options.forEach((o, i) => cell(x0 + i * (w + 8), y + 50, w, 76, o.label, v[key] === o.value, () => set(key, o.value as never))); }));
    }
    c.restore(); this.tex.needsUpdate = true;
  }
}
