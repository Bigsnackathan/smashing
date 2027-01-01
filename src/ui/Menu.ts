import { AdditiveBlending, DoubleSide, CanvasTexture, CylinderGeometry, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace, SphereGeometry, Vector3 } from 'three';
import { OVERLAY } from '../render/Pipeline';
import type { Game } from '../core/Game';
import { UP, V } from '../core/util';
import { CHOICES, type PowerType, type SettingsData } from '../core/Settings';
import { EXTRA, LEVELS } from '../combat/Response';
import { FACES, panel, put, say } from './art';
import { INK, PAPER, dots, inside, mix, rays, rock, shape, shard, stamp } from './ink';
import { THEME, plain } from './theme';
import { HAIRS, PANTS, POWERS, SHIRTS } from '../powers/Powers';

interface Hit { x: number; y: number; w: number; h: number; act: () => void }
/** The panel bends around you, so its edges are as close to your eyes as its middle. */
const BEND = 1.55, PW = 1.5, PH = 1.05;
const curved = () => { const g = new PlaneGeometry(PW, PH, 28, 1), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const a = p.getX(i) / BEND; p.setX(i, Math.sin(a) * BEND); p.setZ(i, BEND - Math.cos(a) * BEND); } return g; };
const W = 1200, H = 840, hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
/** Widths of the chosen hero's card and of those beside it: together they fill the panel, however many heroes there are. */
const COUNT = Object.keys(POWERS).length, WIDE = COUNT > 5 ? 290 : 316, SLIM = (1126 - WIDE - COUNT * 2) / (COUNT - 1);
/** The panel that hangs in front of you in VR: hero, world and settings. Point with either hand and pull the trigger. */
export class Menu {
  open = false; private tab = 'hero'; private mesh: Mesh; private cv = document.createElement('canvas'); private tex: CanvasTexture; private hits: Hit[] = []; private over = -1; private beam: Mesh; private dot: Mesh; private was = [true, true]; private armed = 0;
  /** Places offered for fast travel. */
  places: { name: string; p: Vector3 }[] = [];
  constructor(private g: Game) {
    this.cv.width = W; this.cv.height = H; this.tex = new CanvasTexture(this.cv); this.tex.colorSpace = SRGBColorSpace; this.tex.anisotropy = 4; const mat = (o: object) => new MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false, fog: false, toneMapped: false, ...o });
    this.mesh = new Mesh(curved(), mat({ map: this.tex, side: DoubleSide })); this.beam = new Mesh(new CylinderGeometry(0.0025, 0.004, 1, 6).rotateX(Math.PI / 2).translate(0, 0, -0.5), mat({ color: 0xffffff, opacity: 0.55, blending: AdditiveBlending })); this.dot = new Mesh(new SphereGeometry(0.009, 10, 8), mat({ color: 0xffffff }));
    this.mesh.renderOrder = 30; this.beam.renderOrder = 31; this.dot.renderOrder = 32; for (const m of [this.mesh, this.beam, this.dot]) { m.visible = false; m.frustumCulled = false; m.layers.set(OVERLAY); g.render.scene.add(m); }
  }
  toggle(on = !this.open) {
    this.open = on; this.was = [true, true]; this.armed = 0.25; for (const m of [this.mesh, this.beam, this.dot]) m.visible = on; if (!on) return;
    const { player: p, scaling: s } = this.g, S = s.rigScale, f = V(p.gaze.x, 0, p.gaze.z).normalize(); this.mesh.position.copy(p.eye).addScaledVector(f, 1.55 * S).add(V(0, -0.1 * S, 0)); this.mesh.scale.setScalar(S); this.mesh.quaternion.setFromAxisAngle(UP, Math.atan2(-f.x, -f.z)); this.paint();
  }
  /** Paints every tab once before play starts, so the menu opens without a hitch. */
  warm() { const was = this.tab; for (const t of ['world', 'set', 'hero']) { this.tab = t; this.paint(); } this.tab = was; }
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
    // A slab of rock with light bursting through it, held together by ink
    c.clearRect(0, 0, W, H); c.save(); c.textBaseline = 'alphabetic'; stamp(c, 'slab' + v.power, 0, 0, W, H, (c) => {
      const frame = shard(10, 10, W - 20, H - 20, 21, 0.012, 1.6), q = c.createLinearGradient(0, 0, 0, H); q.addColorStop(0, mix(th.deep, th.body, 0.75)); q.addColorStop(1, mix(th.deep, INK, 0.35)); shape(c, frame, th.deep, 9, th.hot); shape(c, frame, th.deep, 5);
      inside(c, frame, () => { c.fillStyle = q; c.fillRect(0, 0, W, H); rays(c, W / 2, 330, 1100, 34, 8, mix(th.deep, INK, 0.3) + '99'); dots(c, 0, 0, W, H, 16, -Math.PI / 2, mix(th.deep, th.body, 0.45) + '88', 0.8); });
    });
    const block = (x: number, y: number, w: number, h: number, mood: 'hot' | 'over' | 'dark', seed: number) => stamp(c, [v.power, w, h, mood, seed].join(), x - 8, y - 8, w + 16, h + 16, (c) => rock(c, 8, 8, w, h, th, { mood, seed, slant: 0.14, depth: 7 }));
    const card = (k: PowerType, x: number, y: number, w: number, h: number, name: number, on: boolean, over: boolean) => { const o = { on, over, slant: 0.07, name, focus: 0.3 }; if (FACES[k].complete) stamp(c, ['card', k, w, on, over].join(), x - 10, y - 10, w + 20, h + 20, (c) => panel(c, k, 10, 10, w, h, o)); else panel(c, k, x, y, w, h, o); };
    const hot = (x: number, y: number, w: number, h: number, act: () => void) => { this.hits.push({ x, y, w, h, act }); return n++ === this.over; };
    const cell = (x: number, y: number, w: number, h: number, label: string, on: boolean, act: () => void, size = 34) => { const o = hot(x, y, w, h, act); block(x, y, w, h, on ? 'hot' : o ? 'over' : 'dark', 3 + (n % 6) * 7); say(c, label, x + w / 2, y + h / 2 + size * 0.27, size, on ? INK : PAPER, 'center', w - 34, 800); };
    const head = (t: string, y: number, x = 40) => { say(c, t, x, y + 11, 38, th.hot, 'left', undefined, 800); return x + c.measureText(t).width; };
    let tx = 30; ([['hero', 'Hero', 270], ['world', 'World', 290], ['set', 'Settings', 370], ['', 'Close', 210]] as const).forEach(([k, l, w]) => { const on = this.tab === k, o = hot(tx, 22, w - 8, 92, () => { if (k) this.tab = k; else this.toggle(false); }); if (on) put(c, l.toUpperCase(), tx + w / 2, 96, 66, th, w - 30, 'center', { glow: 14 }); else { block(tx, 26, w - 8, 80, o ? 'over' : 'dark', 60 + w); say(c, l, tx + w / 2 - 4, 76, 42, PAPER, 'center', w - 40, 800); } tx += w; });
    if (this.tab === 'hero') {
      const ids = Object.keys(POWERS) as PowerType[]; let x = 34; ids.forEach((k) => { const on = v.power === k, w = on ? WIDE : SLIM, h = on ? 460 : 420, y = on ? 124 : 148, o = hot(x + 10, y, w - 20, h, () => set('power', k)); if (!on) card(k, x, y, w + 14, h, 48, false, o); x += w + 2; });
      x = 34; ids.forEach((k) => { const on = v.power === k, w = on ? WIDE : SLIM; if (on) card(k, x - 6, 124, w + 26, 460, 62, true, false); x += w + 2; });
      say(c, POWERS[v.power].line, W / 2, 628, 40, PAPER, 'center', 1100, 800);
      const sw = (X0: number, y: number, title: string, list: number[], k: 'tone' | 'hair' | 'shirt' | 'pants') => { head(title, y + 32, X0); list.forEach((q, i) => { const X = X0 + 150 + i * 58, o = hot(X, y, 56, 66, () => set(k, i)), on = v[k] === i; shape(c, shard(X + 6, y + 8, 46, 50, 3, 0.1, 0), hex(q), on ? 7 : 4, on ? th.hot : o ? PAPER : INK); if (on) shape(c, shard(X + 6, y + 8, 46, 50, 3, 0.1, 0), hex(q), 3); }); };
      sw(50, 656, 'Skin', POWERS[v.power].skin, 'tone'); sw(620, 656, 'Hair', HAIRS, 'hair'); sw(50, 740, 'Shirt', SHIRTS, 'shirt'); sw(620, 740, 'Trousers', PANTS, 'pants');
    } else if (this.tab === 'world') {
      const q4 = (i: number, y: number, h: number, l: string, on: boolean, act: () => void) => cell(40 + (i % 4) * 282, y + Math.floor(i / 4) * (h + 8), 274, h, l, on, act);
      head('Pick a fight', 146); const q5 = (i: number, l: string, on: boolean, act: () => void) => cell(40 + (i % 5) * 225, 174 + Math.floor(i / 5) * 84, 218, 76, l, on, act), all = [...LEVELS.slice(1), ...EXTRA]; all.forEach((l, i) => q5(i, plain(l), g.response.level === i + 1, () => { g.response.summon(i + 1); this.toggle(false); })); q5(all.length, 'Send all home', false, () => { g.response.calm(); this.toggle(false); });
      const go = g.coop.on ? [{ name: 'Your friend', p: g.coop.friend.pos }, ...this.places] : this.places; if (go.length) head('Travel to', 370); go.slice(0, 20).forEach((q, i) => q4(i, 398, 74, q.name, g.coop.on && i === 0, () => { g.travel(q.p); this.toggle(false); }));
    } else {
      const rows: (typeof CHOICES[number]['key'])[][] = [['response'], ['difficulty'], ['sky'], ['turn', 'comfort'], ['tips', 'music']];
      rows.forEach((r, j) => r.forEach((key, m) => { const q = CHOICES.find((k) => k.key === key)!, y = 122 + j * 139, span = (1120 - (r.length - 1) * 40) / r.length, x0 = 40 + m * (span + 40), note = q.options.find((o) => o.value === v[key])?.note, x = head(q.title, y + 24, x0); if (note) say(c, note, x + 24, y + 34, 30, PAPER, 'left', x0 + span - x - 30); const w = Math.min(280, (span - (q.options.length - 1) * 6) / q.options.length); q.options.forEach((o, i) => cell(x0 + i * (w + 6), y + 46, w, 80, o.label, v[key] === o.value, () => set(key, o.value as never))); }));
    }
    c.restore(); this.tex.needsUpdate = true;
  }
}
