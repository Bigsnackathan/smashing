import { AdditiveBlending, CanvasTexture, CylinderGeometry, DoubleSide, Mesh, MeshBasicMaterial, PlaneGeometry, Quaternion, ShaderMaterial, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { UP, V, clamp, damp } from '../core/util';
import { CHALK, THEME, plain, type } from './theme';

const STAGE = ['Normal', 'Grown', 'Maximum'];
/** Wrist display and floating messages in VR, a light overlay on desktop, and the comfort vignette. */
export class Hud {
  private wrist: Mesh; private wc = document.createElement('canvas'); private wt: CanvasTexture;
  private toastM: Mesh; private tc = document.createElement('canvas'); private tt: CanvasTexture; private toastT = 0; private queue: { text: string; sub?: string }[] = [];
  private tipM: Mesh; private pc = document.createElement('canvas'); private pt: CanvasTexture; private tip = ''; private tipP = V(); private tipK = 0; private grow = 0; private note: { text: string; sub?: string } | null = null;
  private vig: Mesh; private pulse = 0; private dark = 0; private redraw = 0; private toastP = V(); private dom: Record<string, HTMLElement> = {}; private pings: { m: Mesh; t: number; p: Vector3 }[] = [];
  constructor(private g: Game) {
    const { scene, camera } = g.render;
    this.wc.width = 512; this.wc.height = 320; this.wt = new CanvasTexture(this.wc); this.tc.width = 1024; this.tc.height = 256; this.tt = new CanvasTexture(this.tc); this.pc.width = 1024; this.pc.height = 200; this.pt = new CanvasTexture(this.pc);
    const mk = (t: CanvasTexture, w: number, h: number) => { const m = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, side: DoubleSide, fog: false, toneMapped: false })); m.frustumCulled = false; m.renderOrder = 20; scene.add(m); return m; };
    this.wrist = mk(this.wt, 0.13, 0.081); this.toastM = mk(this.tt, 1.5, 0.375); this.toastM.visible = false; (this.toastM.material as MeshBasicMaterial).depthTest = false;
    this.tipM = mk(this.pt, 1.12, 0.219); this.tipM.visible = false; (this.tipM.material as MeshBasicMaterial).depthTest = false;
    // Drawn from the view direction, so both eyes agree and nothing moves the camera
    this.vig = new Mesh(new PlaneGeometry(6, 6), new ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, uniforms: { k: { value: 0 }, hurt: { value: 0 }, dark: { value: 0 }, surge: { value: 0 } }, vertexShader: 'varying vec3 v; void main(){ vec4 p = modelViewMatrix*vec4(position,1.0); v = p.xyz; gl_Position = projectionMatrix*p; }', fragmentShader: 'varying vec3 v; uniform float k,hurt,dark,surge; void main(){ float a = length(v.xy)/-v.z; float t = smoothstep(mix(1.5,0.42,k), mix(1.9,0.95,k), a)*step(0.01,k); float h = smoothstep(0.35,1.2,a); vec3 c = vec3(0.0); float o = t*0.96; c = mix(c, vec3(0.55,0.02,0.0), hurt*h); o = max(o, hurt*h*0.42); c = mix(c, vec3(1.0,0.55,0.2), surge*h*(1.0-hurt)*(1.0-t)); o = max(o, surge*h*0.34); o = max(o, dark); if (o < 0.004) discard; gl_FragColor = vec4(mix(c, vec3(0.0), dark), o); }' }));
    this.vig.position.z = -0.6; this.vig.renderOrder = 50; this.vig.frustumCulled = false; camera.add(this.vig);
    g.bus.on('toast', (e) => { if (this.queue.length < 3) this.queue.push(e); }); g.bus.on('transformPulse', (e) => (this.pulse = Math.min(1, 0.45 + e.strength * 0.3)));
    for (const id of ['hud', 'h-stage', 'h-rage', 'h-hp', 'h-info', 'h-toast', 'h-charge', 'h-speed', 'h-more', 'h-tip', 'cross']) { const e = document.getElementById(id); if (e) this.dom[id] = e; }
  }
  /** Light column that marks something worth walking to. */
  ping(p: Vector3, secs: number) { this.pings.push({ m: this.beacon(0xff7a3a), t: secs, p }); }
  beacon(col: number) { const m = new Mesh(new CylinderGeometry(1.1, 1.1, 60, 20, 1, true), new ShaderMaterial({ transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending, uniforms: { c: { value: [(col >> 16) / 255, ((col >> 8) & 255) / 255, (col & 255) / 255] } }, vertexShader: 'varying float h, e; void main(){ h = uv.y; vec3 q = normalize((modelMatrix*vec4(0.0,30.0,0.0,1.0)).xyz*vec3(1.0,0.0,1.0) - cameraPosition*vec3(1.0,0.0,1.0)); e = abs(dot(normalize(normal*vec3(1.0,0.0,1.0)), q)); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }', fragmentShader: 'varying float h, e; uniform vec3 c; void main(){ gl_FragColor = vec4(c, (0.2*e*e*e + 0.05*pow(e,24.0))*pow(1.0-h,2.5)*(1.0+2.0*smoothstep(0.02,0.0,h))); }' })); m.geometry.translate(0, 30, 0); this.g.render.scene.add(m); return m; }

  private get theme() { return THEME[this.g.powers.type]; }
  private get title() { const { transform: t, powers: pw } = this.g; return t.busy ? 'Changing' : pw.green ? STAGE[t.stage] : pw.def.name; }
  /** What is going on right now, most important first. */
  private get state() { const { slowmo, speed, challenges, combat, powers: pw, response: rs } = this.g, l = challenges.line(); return l ? [l] : [combat.combo > 1 ? `${combat.combo} hits` : '', pw.boost ? 'Boost' : pw.flying ? 'Flying' : speed.on ? 'Super speed' : '', rs.active ? plain(rs.title) : '', slowmo.on ? 'Slow motion' : ''].filter(Boolean); }
  private paint() {
    const { transform: t, scaling: s, player: p, destruct, combat, powers: pw } = this.g, c = this.wc.getContext('2d')!, th = this.theme;
    c.clearRect(0, 0, 512, 320); c.globalAlpha = 0.94; c.fillStyle = th.deep; c.beginPath(); c.roundRect(0, 0, 512, 320, 12); c.fill(); c.globalAlpha = 1; c.textBaseline = 'alphabetic';
    c.textAlign = 'left'; c.fillStyle = CHALK; type(c, 40, 900, 'wide'); c.fillText(this.title, 24, 52, 350); c.textAlign = 'right'; type(c, 30, 650); c.fillStyle = th.hot; c.fillText(`${s.height.toFixed(2)} m`, 488, 50);
    const bar = (y: number, k: number, col: string, l: string) => { const w = 464 * clamp(k, 0, 1); c.fillStyle = 'rgba(244,247,239,0.16)'; c.fillRect(24, y, 464, 38); c.fillStyle = col; c.fillRect(24, y, w, 38); type(c, 26, 750); c.textAlign = 'left'; for (const [x, W, ink] of [[24, w, th.deep], [24 + w, 464 - w, CHALK]] as const) { c.save(); c.beginPath(); c.rect(x, y, W, 38); c.clip(); c.fillStyle = ink; c.fillText(l, 36, y + 29); c.restore(); } };
    bar(72, p.health / 100, CHALK, 'Health'); bar(118, pw.green ? t.rage : pw.energy, th.hot, pw.green ? 'Rage' : 'Power');
    const kmh = Math.round(Math.hypot(p.vel.x, p.vel.y * (pw.flying ? 1 : 0), p.vel.z) * 3.6); c.fillStyle = CHALK; c.textAlign = 'left'; type(c, 60, 900, kmh > 150 ? 'wide' : 'normal'); c.fillText(`${kmh}`, 24, 222, 200); c.textAlign = 'right'; type(c, 60, 900); c.fillText(Math.round(destruct.tonnes).toLocaleString('en'), 488, 222, 230);
    type(c, 24, 600); c.fillStyle = th.hot; c.fillText('tonnes wrecked', 488, 250); c.textAlign = 'left'; c.fillText('km/h', 24, 250);
    c.fillStyle = CHALK; type(c, 27, 700); c.fillText(this.state.join(', ') || `${combat.kos} knocked out`, 24, 288, 464);
    const hold = t.hold / 0.55 || this.g.jump.charge || pw.charge; c.fillStyle = th.hot; c.fillRect(0, 306, 512 * clamp(hold, 0, 1), 14); this.wt.needsUpdate = true;
  }
  update(raw: number) {
    const { player: p, vr, render, scaling: s } = this.g, S = s.rigScale;
    this.redraw -= raw; if (this.redraw <= 0) { this.redraw = 0.12; if (vr.active) this.paint(); else this.desktop(); }
    this.wrist.visible = vr.active;
    if (vr.active) { const h = p.hands[0], q = h.quat; this.wrist.position.set(-0.045, 0.075, 0.035).multiplyScalar(S).applyQuaternion(q).add(h.world); this.wrist.scale.setScalar(S); this.wrist.quaternion.copy(q).multiply(new Quaternion().setFromAxisAngle(V(0, 1, 0), -Math.PI / 2)).multiply(new Quaternion().setFromAxisAngle(V(0, 0, 1), Math.PI / 2)); const toEye = p.eye.clone().sub(this.wrist.position).normalize(); this.wrist.quaternion.slerp(new Quaternion().setFromRotationMatrix(render.camera.matrixWorld), clamp(toEye.dot(p.gaze.clone().negate()) * 0.9, 0, 0.85)); }
    // Messages hang in the world in front of you and drift after your view
    this.toastT -= raw; if (this.toastT <= 0) { const n = this.queue.shift(); if (n) { this.toastT = 3.2; this.grow = 0; this.note = n; this.write(n); } else this.toastM.visible = false; }
    if (this.toastT > 0 && vr.active) { const f = p.gaze.clone().setY(0).normalize(), w = p.eye.clone().addScaledVector(f, 2.3 * S).add(V(0, 0.36 * S, 0)); if (this.grow < 1) { this.grow = Math.min(1, this.grow + raw * 5); this.banner(); } if (!this.toastM.visible) this.toastP.copy(w); this.toastM.visible = true; this.toastP.lerp(w, damp(3.5, raw)); this.toastM.position.copy(this.toastP); this.toastM.scale.setScalar(S); this.toastM.quaternion.setFromAxisAngle(UP, Math.atan2(p.eye.x - this.toastP.x, p.eye.z - this.toastP.z)); }
    this.showTip(raw, S);
    const u = (this.vig.material as ShaderMaterial).uniforms, v = p.vel.length();
    const want = vr.active && this.g.settings.v.comfort === 'on' ? clamp((v - 3.5) / 20, 0, 1) * 0.92 : 0; u.k.value += (want - u.k.value) * damp(6, raw); u.hurt.value = p.hurtFlash; this.pulse = Math.max(0, this.pulse - raw * 2.4); u.surge.value = this.pulse;
    this.dark += ((p.downed > 0 ? clamp(1.4 - Math.abs(p.downed - 0.7) * 0.7, 0, 1) : 0) - this.dark) * damp(7, raw); u.dark.value = this.dark; this.vig.visible = u.k.value > 0.01 || p.hurtFlash > 0 || this.pulse > 0 || this.dark > 0.005;
    for (let i = this.pings.length - 1; i >= 0; i--) { const q = this.pings[i]; q.t -= raw; q.m.position.copy(q.p).setY(0); if (q.t <= 0) { render.scene.remove(q.m); this.pings.splice(i, 1); } }
  }
  private write(n: { text: string; sub?: string }) {
    this.banner(); const e = this.dom['h-toast']; if (e) { e.replaceChildren(Object.assign(document.createElement('b'), { textContent: plain(n.text) }), Object.assign(document.createElement('span'), { textContent: n.sub ?? '' })); e.classList.remove('show'); void e.offsetWidth; e.classList.add('show'); }
  }
  /** A slab in the hero's colour that slams open around its words. */
  private banner() {
    const n = this.note; if (!n) return; const c = this.tc.getContext('2d')!, th = this.theme, k = 1 - (1 - this.grow) ** 3, text = plain(n.text); c.clearRect(0, 0, 1024, 256); c.textAlign = 'center'; c.textBaseline = 'alphabetic';
    type(c, 38, 600); const sw = n.sub ? c.measureText(n.sub).width : 0; let size = 82; type(c, size, 900, 'wide'); let tw = c.measureText(text).width; if (tw > 930) { size = Math.max(50, size * 930 / tw); type(c, size, 900, 'wide'); tw = Math.min(930, c.measureText(text).width); }
    const w = Math.min(1024, Math.max(tw, sw) + 90) * (0.35 + 0.65 * k), h = n.sub ? 186 : 132, y = (256 - h) / 2; c.fillStyle = th.body; c.fillRect(512 - w / 2, y, w, h); c.save(); c.beginPath(); c.rect(512 - w / 2, y, w, h); c.clip(); c.fillStyle = CHALK; c.fillText(text, 512, y + 92, 960);
    if (n.sub) { type(c, 38, 600); c.fillText(n.sub, 512, y + 152, 960); } c.restore(); this.tt.needsUpdate = true;
  }
  /** The move being taught, low in view and out of the way of the fight. */
  private showTip(raw: number, S: number) {
    const { guide, vr, player: p } = this.g, n = guide?.now ?? null, key = n ? n.name + vr.active : '';
    if (key !== this.tip) {
      this.tip = key; const d = this.dom['h-tip']; if (d) { d.classList.toggle('on', !!n && !vr.active); if (n) { d.children[0].textContent = n.name; d.children[1].textContent = n.key; } }
      if (n) { const c = this.pc.getContext('2d')!, th = this.theme; c.clearRect(0, 0, 1024, 200); type(c, 44, 650); const b = c.measureText(n.vr).width; type(c, 60, 900, 'wide'); const w = Math.min(1024, Math.max(b, c.measureText(n.name).width) + 90); c.fillStyle = th.deep; c.fillRect(512 - w / 2, 0, w, 188); c.fillStyle = th.hot; c.fillRect(512 - w / 2, 188, w, 12); c.textAlign = 'center'; c.textBaseline = 'alphabetic'; c.fillText(n.name, 512, 78, 960); type(c, 44, 650); c.fillStyle = CHALK; c.fillText(n.vr, 512, 146, 960); this.pt.needsUpdate = true; }
    }
    this.tipK += ((n && vr.active ? 1 : 0) - this.tipK) * damp(9, raw); this.tipM.visible = this.tipK > 0.02; if (!this.tipM.visible) return;
    const f = p.gaze.clone().setY(0).normalize(), w = p.eye.clone().addScaledVector(f, 1.8 * S).add(V(0, -0.5 * S, 0)); if (this.tipK < 0.1 || this.tipP.distanceTo(w) > 6 * S) this.tipP.copy(w); this.tipP.lerp(w, damp(4, raw)); this.tipM.position.copy(this.tipP); this.tipM.scale.setScalar(S * this.tipK); this.tipM.rotation.set(-0.25, Math.atan2(p.eye.x - this.tipP.x, p.eye.z - this.tipP.z), 0, 'YXZ');
  }
  private desktop() {
    const { transform: t, scaling: s, player: p, destruct, jump, powers: pw } = this.g, d = this.dom; if (!d.hud) return;
    d['h-stage'].textContent = this.title; d['h-hp'].style.transform = `scaleX(${p.health / 100})`; d['h-rage'].style.transform = `scaleX(${pw.green ? t.rage : pw.energy})`;
    const kmh = Math.round(Math.hypot(p.vel.x, p.vel.y * (pw.flying ? 1 : 0), p.vel.z) * 3.6); d['h-speed'].textContent = `${kmh}`; d['h-speed'].style.fontStretch = `${clamp(70 + kmh * 0.3, 70, 150)}%`;
    d['h-more'].textContent = ['km/h', `${Math.round(destruct.tonnes).toLocaleString('en')} tonnes wrecked`, `${s.height.toFixed(2)} m tall`, ...this.state].join('\n');
    d['h-charge'].style.transform = `scaleX(${Math.max(jump.charge, t.hold / 0.55, pw.charge)})`;
  }
}
