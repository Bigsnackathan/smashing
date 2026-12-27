import { AdditiveBlending, CanvasTexture, CylinderGeometry, Mesh, MeshBasicMaterial, PlaneGeometry, Quaternion, SphereGeometry, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { UP, V, clamp } from '../core/util';
import { CHOICES, type PowerType, type SettingsData } from '../core/Settings';
import { EXTRA, LEVELS } from '../combat/Response';
import { HAIRS, PANTS, POWERS, SHIRTS } from '../powers/Powers';

interface Hit { x: number; y: number; w: number; h: number; act: () => void }
const W = 1200, H = 840, hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
/** The panel that hangs in front of you in VR: hero, world and settings. Point with either hand and pull the trigger. */
export class Menu {
  open = false; private tab = 'hero'; private mesh: Mesh; private cv = document.createElement('canvas'); private tex: CanvasTexture; private hits: Hit[] = []; private over = -1; private beam: Mesh; private dot: Mesh; private was = [true, true]; private armed = 0;
  /** Places offered for fast travel. */
  places: { name: string; p: Vector3 }[] = [];
  constructor(private g: Game) {
    this.cv.width = W; this.cv.height = H; this.tex = new CanvasTexture(this.cv); const mat = (o: object) => new MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false, fog: false, toneMapped: false, ...o });
    this.mesh = new Mesh(new PlaneGeometry(1.5, 1.05), mat({ map: this.tex })); this.beam = new Mesh(new CylinderGeometry(0.0025, 0.004, 1, 6).rotateX(Math.PI / 2).translate(0, 0, -0.5), mat({ color: 0xffffff, opacity: 0.55, blending: AdditiveBlending })); this.dot = new Mesh(new SphereGeometry(0.009, 10, 8), mat({ color: 0xffffff }));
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
      const h = p.hands[i], o = h.world.clone().sub(this.mesh.position).applyQuaternion(q).divideScalar(S), d = h.aim.clone().applyQuaternion(q), t = d.z < -0.05 ? -o.z / d.z : -1, x = o.x + d.x * t, y = o.y + d.y * t, on = t > 0 && Math.abs(x) < 0.76 && Math.abs(y) < 0.54, press = g.input.hands[i].trigger > 0.6;
      if (on && !show) { show = true; this.beam.position.copy(h.world); this.beam.quaternion.setFromUnitVectors(V(0, 0, -1), h.aim); this.beam.scale.set(S, S, t * S); this.dot.position.copy(h.world).addScaledVector(h.aim, t * S); this.dot.scale.setScalar(S); const cx = (x / 1.5 + 0.5) * W, cy = (0.5 - y / 1.05) * H; best = this.hits.findIndex((k) => cx > k.x && cx < k.x + k.w && cy > k.y && cy < k.y + k.h); if (press && !this.was[i] && best >= 0 && this.armed <= 0) { g.haptics.pulse(i, 0.8, 50); g.audio.play('chime', null, 0.25, 1.4); this.hits[best].act(); if (this.open) this.paint(); } }
      this.was[i] = press;
    }
    this.beam.visible = this.dot.visible = show; if (best !== this.over) { this.over = best; if (best >= 0) g.haptics.pulse(1, 0.15, 20); this.paint(); }
  }
  private paint() {
    const { g } = this, c = this.cv.getContext('2d')!, v = g.settings.v, set = <K extends keyof SettingsData>(k: K, x: SettingsData[K]) => g.settings.set(k, x), font = (n: number, w = 600) => (c.font = `${w} ${n}px system-ui, sans-serif`); let n = 0; this.hits = [];
    c.clearRect(0, 0, W, H); c.fillStyle = 'rgba(16,17,21,0.94)'; c.beginPath(); c.roundRect(0, 0, W, H, 36); c.fill(); c.textBaseline = 'middle';
    const btn = (x: number, y: number, w: number, h: number, label: string, on: boolean, act: () => void, col = '#e4572a', sub = '') => { const hot = n++ === this.over; c.fillStyle = on ? col : hot ? 'rgba(255,255,255,0.24)' : 'rgba(255,255,255,0.09)'; c.beginPath(); c.roundRect(x, y, w, h, 14); c.fill(); if (hot) { c.strokeStyle = '#fff'; c.lineWidth = 4; c.stroke(); } c.fillStyle = on ? '#fff' : '#ece5d8'; c.textAlign = 'center'; font(sub ? 38 : 31, 700); c.fillText(label, x + w / 2, y + h / 2 - (sub ? 22 : 0), w - 20); if (sub) { font(23, 500); c.fillStyle = on ? 'rgba(255,255,255,0.92)' : '#b9b1a4'; const words = sub.split(' '), lines = ['']; for (const t of words) if (c.measureText(lines[lines.length - 1] + t).width > w - 50) lines.push(t + ' '); else lines[lines.length - 1] += t + ' '; lines.forEach((t, i) => c.fillText(t.trim(), x + w / 2, y + h / 2 + 20 + i * 27)); } this.hits.push({ x, y, w, h, act }); };
    const head = (t: string, y: number) => { c.textAlign = 'left'; c.fillStyle = '#b9b1a4'; font(27); c.fillText(t, 40, y); };
    [['hero', 'Hero'], ['world', 'World'], ['set', 'Settings']].forEach(([k, l], i) => btn(40 + i * 250, 30, 234, 74, l, this.tab === k, () => { this.tab = k; }, '#4a4e57')); btn(W - 210, 30, 170, 74, 'Close', false, () => this.toggle(false));
    const swatch = (y: number, title: string, list: number[], k: 'tone' | 'hair' | 'shirt' | 'pants') => { head(title, y + 32); list.forEach((q, i) => { const x = 250 + i * 88, hot = n++ === this.over; c.fillStyle = hex(q); c.beginPath(); c.roundRect(x, y, 68, 64, 12); c.fill(); if (v[k] === i || hot) { c.strokeStyle = v[k] === i ? '#fff' : 'rgba(255,255,255,0.5)'; c.lineWidth = 6; c.stroke(); } this.hits.push({ x, y, w: 68, h: 64, act: () => set(k, i) }); }); };
    if (this.tab === 'hero') {
      (Object.keys(POWERS) as PowerType[]).forEach((k, i) => { const d = POWERS[k]; btn(40 + (i % 2) * 566, 134 + Math.floor(i / 2) * 176, 554, 162, d.name, v.power === k, () => set('power', k), hex(d.skin[1]), d.line); });
      swatch(504, 'Skin', POWERS[v.power].skin, 'tone'); swatch(582, 'Hair', HAIRS, 'hair'); swatch(660, 'Shirt', SHIRTS, 'shirt'); swatch(738, 'Trousers', PANTS, 'pants');
    } else if (this.tab === 'world') {
      head(v.response === 'peaceful' ? 'Start a fight anyway' : 'Start a fight now', 146); const q4 = (i: number, y: number, h: number, l: string, on: boolean, act: () => void, col?: string) => btn(40 + (i % 4) * 282, y + Math.floor(i / 4) * (h + 12), 274, h, l, on, act, col), name = (l: string) => l.charAt(0) + l.slice(1).toLowerCase();
      [...LEVELS.slice(1), ...EXTRA].forEach((l, i) => q4(i, 172, 72, name(l), g.response.level === i + 1, () => { g.response.summon(i + 1); this.toggle(false); })); q4(7, 172, 72, 'Send all home', false, () => { g.response.calm(); this.toggle(false); }, '#4a4e57');
      if (this.places.length) head('Travel to', 372); this.places.slice(0, 20).forEach((q, i) => q4(i, 402, 70, q.name, false, () => { g.travel(q.p); this.toggle(false); }));
    } else {
      CHOICES.forEach((q, j) => { const y = 134 + j * 150; head(q.title, y + 18); const w = (W - 80 - (q.options.length - 1) * 12) / q.options.length; q.options.forEach((o, i) => btn(40 + i * (w + 12), y + 44, w, 78, o.label, v[q.key] === o.value, () => set(q.key, o.value as never))); });
      const sel = CHOICES[0].options.find((o) => o.value === v.response); c.textAlign = 'left'; c.fillStyle = '#f0b35a'; font(29); c.fillText(sel?.note ?? '', 40, 772);
    }
    this.tex.needsUpdate = true;
  }
}
void Quaternion; void clamp;
