import { AdditiveBlending, CanvasTexture, CylinderGeometry, DoubleSide, Mesh, MeshBasicMaterial, PlaneGeometry, Quaternion, SRGBColorSpace, ShaderMaterial, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { UP, V, clamp, damp } from '../core/util';
import { blast, count, prepare, say, vitals, type Vitals } from './art';
import { CAPTION, INK, PAPER, display, shape, shard, text } from './ink';
import { THEME, plain } from './theme';

const STAGE = ['Normal', 'Grown', 'Maximum'];
/** Wrist display and floating messages in VR, a light overlay on desktop, and the comfort vignette. */
export class Hud {
  private wrist: Mesh; private wc = document.createElement('canvas'); private wt: CanvasTexture;
  private toastM: Mesh; private tt = new CanvasTexture(document.createElement('canvas')); private toastT = 0; private queue: { text: string; sub?: string }[] = [];
  private tipM: Mesh; private pc = document.createElement('canvas'); private pt: CanvasTexture; private tip = ''; private tipP = V(); private tipK = 0; private grow = 0;
  private vig: Mesh; private pulse = 0; private dark = 0; private redraw = 0; private toastP = V(); private dom: Record<string, HTMLElement> = {}; private pings: { m: Mesh; t: number; p: Vector3 }[] = [];
  constructor(private g: Game) {
    const { scene, camera } = g.render;
    this.wc.width = 512; this.wc.height = 320; this.wt = new CanvasTexture(this.wc); this.pc.width = 1024; this.pc.height = 200; this.pt = new CanvasTexture(this.pc); for (const t of [this.wt, this.tt, this.pt]) t.colorSpace = SRGBColorSpace;
    const mk = (t: CanvasTexture, w: number, h: number) => { const m = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, side: DoubleSide, fog: false, toneMapped: false })); m.frustumCulled = false; m.renderOrder = 20; scene.add(m); return m; };
    this.wrist = mk(this.wt, 0.13, 0.081); this.toastM = mk(this.tt, 1.6, 0.625); this.toastM.visible = false; (this.toastM.material as MeshBasicMaterial).depthTest = false;
    this.tipM = mk(this.pt, 1.12, 0.219); this.tipM.visible = false; (this.tipM.material as MeshBasicMaterial).depthTest = false;
    // Drawn from the view direction, so both eyes agree and nothing moves the camera
    this.vig = new Mesh(new PlaneGeometry(6, 6), new ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, uniforms: { k: { value: 0 }, hurt: { value: 0 }, dark: { value: 0 }, surge: { value: 0 } }, vertexShader: 'varying vec3 v; void main(){ vec4 p = modelViewMatrix*vec4(position,1.0); v = p.xyz; gl_Position = projectionMatrix*p; }', fragmentShader: 'varying vec3 v; uniform float k,hurt,dark,surge; void main(){ float a = length(v.xy)/-v.z; float t = smoothstep(mix(1.5,0.42,k), mix(1.9,0.95,k), a)*step(0.01,k); float h = smoothstep(0.35,1.2,a); vec3 c = vec3(0.0); float o = t*0.96; c = mix(c, vec3(0.55,0.02,0.0), hurt*h); o = max(o, hurt*h*0.42); c = mix(c, vec3(1.0,0.55,0.2), surge*h*(1.0-hurt)*(1.0-t)); o = max(o, surge*h*0.34); o = max(o, dark); if (o < 0.004) discard; gl_FragColor = vec4(mix(c, vec3(0.0), dark), o); }' }));
    this.vig.position.z = -0.6; this.vig.renderOrder = 50; this.vig.frustumCulled = false; camera.add(this.vig);
    g.bus.on('toast', (e) => { if (this.queue.length < 3) { this.queue.push(e); prepare(plain(e.text), this.theme); this.toastT = Math.max(this.toastT, 0.03); } }); g.bus.on('transformPulse', (e) => (this.pulse = Math.min(1, 0.45 + e.strength * 0.3)));
    for (const id of ['hud', 'h-vitals', 'h-info', 'h-toast', 'h-say', 'h-charge', 'h-tip', 'cross']) { const e = document.getElementById(id); if (e) this.dom[id] = e; }
  }
  /** Light column that marks something worth walking to. */
  ping(p: Vector3, secs: number) { this.pings.push({ m: this.beacon(0xff7a3a), t: secs, p }); }
  beacon(col: number) { const m = new Mesh(new CylinderGeometry(1.1, 1.1, 60, 20, 1, true), new ShaderMaterial({ transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending, uniforms: { c: { value: [(col >> 16) / 255, ((col >> 8) & 255) / 255, (col & 255) / 255] } }, vertexShader: 'varying float h, e; void main(){ h = uv.y; vec3 q = normalize((modelMatrix*vec4(0.0,30.0,0.0,1.0)).xyz*vec3(1.0,0.0,1.0) - cameraPosition*vec3(1.0,0.0,1.0)); e = abs(dot(normalize(normal*vec3(1.0,0.0,1.0)), q)); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }', fragmentShader: 'varying float h, e; uniform vec3 c; void main(){ gl_FragColor = vec4(c, (0.2*e*e*e + 0.05*pow(e,24.0))*pow(1.0-h,2.5)*(1.0+2.0*smoothstep(0.02,0.0,h))); }' })); m.geometry.translate(0, 30, 0); this.g.render.scene.add(m); return m; }

  private get theme() { return THEME[this.g.powers.type]; }
  private get title() { const { transform: t, powers: pw } = this.g; return t.busy ? 'Changing' : pw.green ? STAGE[t.stage] : pw.def.name; }
  /** What is going on right now, most important first. */
  private get state() { const { slowmo, speed, challenges, combat, powers: pw, response: rs } = this.g, l = challenges.line(); return l ? [l] : [combat.combo > 1 ? `${combat.combo} hits` : '', pw.boost ? 'Boost' : pw.flying ? 'Flying' : speed.on ? 'Super speed' : '', rs.active ? plain(rs.title) : '', slowmo.on ? 'Slow motion' : ''].filter(Boolean); }
  private get vitals(): Vitals { const { transform: t, player: p, powers: pw, jump } = this.g; return { power: pw.type, title: this.title, hp: p.health / 100, rage: pw.green ? t.rage : pw.energy, charge: Math.max(t.hold / 0.55, jump.charge, pw.charge), line: this.state.join(', ') || `${this.g.combat.kos} knocked out`, t: 0 }; }
  private get kmh() { const { player: p, powers: pw } = this.g; return Math.round(Math.hypot(p.vel.x, p.vel.y * (pw.flying ? 1 : 0), p.vel.z) * 3.6); }
  private paint() {
    const c = this.wc.getContext('2d')!, th = this.theme; c.clearRect(0, 0, 512, 320); vitals(c, this.vitals); shape(c, shard(6, 210, 500, 102, 9, 0.12, 0.5), th.deep + 'f2', 5);
    count(c, `${this.kmh}`, 34, 272, 54, th); count(c, Math.round(this.g.destruct.tonnes).toLocaleString('en'), 480, 272, 54, th, 'right'); say(c, 'km/h', 34, 300, 24); say(c, 'tonnes wrecked', 474, 300, 24, PAPER, 'right'); this.wt.needsUpdate = true;
  }
  update(raw: number) {
    const { player: p, vr, render, scaling: s } = this.g, S = s.rigScale;
    this.redraw -= raw; if (this.redraw <= 0) { this.redraw = 0.12; if (vr.active) this.paint(); else this.desktop(); }
    this.wrist.visible = vr.active;
    if (vr.active) { const h = p.hands[0], q = h.quat; this.wrist.position.set(-0.045, 0.075, 0.035).multiplyScalar(S).applyQuaternion(q).add(h.world); this.wrist.scale.setScalar(S); this.wrist.quaternion.copy(q).multiply(new Quaternion().setFromAxisAngle(V(0, 1, 0), -Math.PI / 2)).multiply(new Quaternion().setFromAxisAngle(V(0, 0, 1), Math.PI / 2)); const toEye = p.eye.clone().sub(this.wrist.position).normalize(); this.wrist.quaternion.slerp(new Quaternion().setFromRotationMatrix(render.camera.matrixWorld), clamp(toEye.dot(p.gaze.clone().negate()) * 0.9, 0, 0.85)); }
    // Messages hang in the world in front of you and drift after your view
    this.toastT -= raw; if (this.toastT <= 0) { const n = this.queue.shift(); if (n) { this.toastT = 3.2; this.grow = 0; this.write(n); } else this.toastM.visible = false; }
    if (this.toastT > 0 && vr.active) { const f = p.gaze.clone().setY(0).normalize(), w = p.eye.clone().addScaledVector(f, 2.3 * S).add(V(0, 0.4 * S, 0)); this.grow = Math.min(1, this.grow + raw * 4.5); const pop = this.grow < 0.55 ? 0.3 + 1.6 * this.grow : 1 + 0.18 * (1 - this.grow) / 0.45; if (!this.toastM.visible) this.toastP.copy(w); this.toastM.visible = true; this.toastP.lerp(w, damp(3.5, raw)); this.toastM.position.copy(this.toastP); this.toastM.scale.setScalar(S * pop * Math.min(1, this.toastT * 8)); this.toastM.quaternion.setFromAxisAngle(UP, Math.atan2(p.eye.x - this.toastP.x, p.eye.z - this.toastP.z)); }
    this.showTip(raw, S);
    const u = (this.vig.material as ShaderMaterial).uniforms, v = p.vel.length();
    const want = vr.active && this.g.settings.v.comfort === 'on' ? clamp((v - 3.5) / 20, 0, 1) * 0.92 : 0; u.k.value += (want - u.k.value) * damp(6, raw); u.hurt.value = p.hurtFlash; this.pulse = Math.max(0, this.pulse - raw * 2.4); u.surge.value = this.pulse;
    this.dark += ((p.downed > 0 ? clamp(1.4 - Math.abs(p.downed - 0.7) * 0.7, 0, 1) : 0) - this.dark) * damp(7, raw); u.dark.value = this.dark; this.vig.visible = u.k.value > 0.01 || p.hurtFlash > 0 || this.pulse > 0 || this.dark > 0.005;
    for (let i = this.pings.length - 1; i >= 0; i--) { const q = this.pings[i]; q.t -= raw; q.m.position.copy(q.p).setY(0); if (q.t <= 0) { render.scene.remove(q.m); this.pings.splice(i, 1); } }
  }
  /** A hit message bursts out of a comic star. The words are also spoken to screen readers. */
  private write(n: { text: string; sub?: string }) {
    const pic = blast(plain(n.text), n.sub, this.theme); this.tt.image = pic; this.tt.needsUpdate = true;
    const e = this.dom['h-toast']; if (e) { e.replaceChildren(pic); e.classList.remove('show'); void e.offsetWidth; e.classList.add('show'); this.dom['h-say'].textContent = [plain(n.text), n.sub].filter(Boolean).join('. '); }
  }
  /** The move being taught, low in view and out of the way of the fight. */
  private showTip(raw: number, S: number) {
    const { guide, vr, player: p } = this.g, n = guide?.now ?? null, key = n ? n.name + vr.active : '';
    if (key !== this.tip) {
      this.tip = key; const d = this.dom['h-tip']; if (d) { d.classList.toggle('on', !!n && !vr.active); if (n) { d.querySelector('b')!.textContent = n.name; d.querySelector('span')!.textContent = n.key; } }
      if (n) { const c = this.pc.getContext('2d')!; c.clearRect(0, 0, 1024, 200); c.font = text(50, 800); const b = c.measureText(n.vr).width; c.font = display(58); const w = Math.min(1010, Math.max(b, c.measureText(n.name).width) + 110), p = shard(512 - w / 2, 10, w, 166, 7, 0.1, 0.6); c.save(); c.translate(5, 9); shape(c, p, INK, 8); c.restore(); shape(c, p, PAPER, 8); c.textAlign = 'center'; c.fillStyle = INK; c.fillText(n.name, 512, 82, 900); say(c, n.vr, 512, 146, 50, INK, 'center', 900, 800); this.pt.needsUpdate = true; }
    }
    this.tipK += ((n && vr.active ? 1 : 0) - this.tipK) * damp(9, raw); this.tipM.visible = this.tipK > 0.02; if (!this.tipM.visible) return;
    const f = p.gaze.clone().setY(0).normalize(), w = p.eye.clone().addScaledVector(f, 1.8 * S).add(V(0, -0.5 * S, 0)); if (this.tipK < 0.1 || this.tipP.distanceTo(w) > 6 * S) this.tipP.copy(w); this.tipP.lerp(w, damp(4, raw)); this.tipM.position.copy(this.tipP); this.tipM.scale.setScalar(S * this.tipK); this.tipM.rotation.set(-0.25, Math.atan2(p.eye.x - this.tipP.x, p.eye.z - this.tipP.z), 0, 'YXZ');
  }
  private desktop() {
    const { destruct, scaling: s, combat } = this.g, d = this.dom, th = this.theme; if (!d.hud?.classList.contains('on')) return; const v = this.vitals;
    { const c = (d['h-vitals'] as HTMLCanvasElement).getContext('2d')!; c.setTransform(2, 0, 0, 2, 0, 0); c.clearRect(0, 0, 512, 208); vitals(c, { ...v, charge: 0 }); }
    const c = (d['h-info'] as HTMLCanvasElement).getContext('2d')!; c.setTransform(2, 0, 0, 2, 0, 0); c.clearRect(0, 0, 340, 210); if (combat.combo > 1) { count(c, `${combat.combo} HITS`, 328, 56, 44, { body: '#ff7a1a', deep: '#5a1500', hot: CAPTION }, 'right'); }
    const kmh = this.kmh; count(c, `${kmh}`, 268, 138, 52 + Math.min(24, kmh * 0.1), th, 'right'); say(c, 'km/h', 328, 138, 27, PAPER, 'right'); count(c, Math.round(destruct.tonnes).toLocaleString('en'), 190, 190, 34, th, 'right'); say(c, 'tonnes wrecked', 328, 188, 23, PAPER, 'right'); say(c, `${s.height.toFixed(2)} m tall`, 328, 88, 22, PAPER, 'right');
    d['h-charge'].style.transform = `scaleX(${v.charge})`; (d['h-charge'].parentElement as HTMLElement).style.visibility = v.charge > 0.02 ? 'visible' : 'hidden';
  }
}
