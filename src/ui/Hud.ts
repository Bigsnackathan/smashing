import { AdditiveBlending, CanvasTexture, CylinderGeometry, DoubleSide, Mesh, MeshBasicMaterial, PlaneGeometry, Quaternion, ShaderMaterial, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { UP, V, clamp, damp } from '../core/util';

const STAGE = ['NORMAL', 'STAGE 1', 'MAXIMUM'];
/** Wrist display and floating messages in VR, a light overlay on desktop, and the comfort vignette. */
export class Hud {
  private wrist: Mesh; private wc = document.createElement('canvas'); private wt: CanvasTexture;
  private toastM: Mesh; private tc = document.createElement('canvas'); private tt: CanvasTexture; private toastT = 0; private queue: { text: string; sub?: string }[] = [];
  private vig: Mesh; private pulse = 0; private dark = 0; private redraw = 0; private toastP = V(); private dom: Record<string, HTMLElement> = {}; private pings: { m: Mesh; t: number; p: Vector3 }[] = [];
  constructor(private g: Game) {
    const { scene, camera } = g.render;
    this.wc.width = 512; this.wc.height = 320; this.wt = new CanvasTexture(this.wc); this.tc.width = 1024; this.tc.height = 256; this.tt = new CanvasTexture(this.tc);
    const mk = (t: CanvasTexture, w: number, h: number) => { const m = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, side: DoubleSide, fog: false, toneMapped: false })); m.frustumCulled = false; m.renderOrder = 20; scene.add(m); return m; };
    this.wrist = mk(this.wt, 0.13, 0.081); this.toastM = mk(this.tt, 1.5, 0.375); this.toastM.visible = false; (this.toastM.material as MeshBasicMaterial).depthTest = false;
    // Drawn from the view direction, so both eyes agree and nothing moves the camera
    this.vig = new Mesh(new PlaneGeometry(6, 6), new ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, uniforms: { k: { value: 0 }, hurt: { value: 0 }, dark: { value: 0 }, surge: { value: 0 } }, vertexShader: 'varying vec3 v; void main(){ vec4 p = modelViewMatrix*vec4(position,1.0); v = p.xyz; gl_Position = projectionMatrix*p; }', fragmentShader: 'varying vec3 v; uniform float k,hurt,dark,surge; void main(){ float a = length(v.xy)/-v.z; float t = smoothstep(mix(1.5,0.42,k), mix(1.9,0.95,k), a)*step(0.01,k); float h = smoothstep(0.35,1.2,a); vec3 c = vec3(0.0); float o = t*0.96; c = mix(c, vec3(0.55,0.02,0.0), hurt*h); o = max(o, hurt*h*0.42); c = mix(c, vec3(1.0,0.55,0.2), surge*h*(1.0-hurt)*(1.0-t)); o = max(o, surge*h*0.34); o = max(o, dark); if (o < 0.004) discard; gl_FragColor = vec4(mix(c, vec3(0.0), dark), o); }' }));
    this.vig.position.z = -0.6; this.vig.renderOrder = 50; this.vig.frustumCulled = false; camera.add(this.vig);
    g.bus.on('toast', (e) => { if (this.queue.length < 3) this.queue.push(e); }); g.bus.on('transformPulse', (e) => (this.pulse = Math.min(1, 0.45 + e.strength * 0.3)));
    for (const id of ['hud', 'h-stage', 'h-rage', 'h-hp', 'h-info', 'h-toast', 'h-charge', 'cross']) { const e = document.getElementById(id); if (e) this.dom[id] = e; }
  }
  /** Light column that marks something worth walking to. */
  ping(p: Vector3, secs: number) { this.pings.push({ m: this.beacon(0xff7a3a), t: secs, p }); }
  beacon(col: number) { const m = new Mesh(new CylinderGeometry(1.1, 1.1, 60, 20, 1, true), new ShaderMaterial({ transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending, uniforms: { c: { value: [(col >> 16) / 255, ((col >> 8) & 255) / 255, (col & 255) / 255] } }, vertexShader: 'varying float h; void main(){ h = uv.y; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }', fragmentShader: 'varying float h; uniform vec3 c; void main(){ gl_FragColor = vec4(c, 0.16*pow(1.0-h,2.5)*(1.0+1.5*smoothstep(0.03,0.0,h))); }' })); m.geometry.translate(0, 30, 0); this.g.render.scene.add(m); return m; }

  private paint() {
    const { transform: t, scaling: s, player: p, destruct, slowmo, speed, challenges, combat, powers: pw, response: rs } = this.g, c = this.wc.getContext('2d')!;
    c.clearRect(0, 0, 512, 320); c.fillStyle = 'rgba(14,15,18,0.86)'; c.beginPath(); c.roundRect(0, 0, 512, 320, 26); c.fill();
    c.textBaseline = 'alphabetic'; c.textAlign = 'left'; c.fillStyle = '#f3ede2'; c.font = '700 52px system-ui, sans-serif'; c.fillText(t.busy ? 'CHANGING' : pw.green ? STAGE[t.stage] : pw.def.name.toUpperCase(), 28, 68);
    c.textAlign = 'right'; c.font = '600 34px system-ui, sans-serif'; c.fillStyle = '#c9c0b0'; c.fillText(`${(s.height).toFixed(2)} m`, 484, 64);
    const bar = (y: number, k: number, col: string, l: string) => { c.fillStyle = 'rgba(255,255,255,0.13)'; c.fillRect(150, y - 21, 334, 22); c.fillStyle = col; c.fillRect(150, y - 21, 334 * clamp(k, 0, 1), 22); c.textAlign = 'left'; c.fillStyle = '#c9c0b0'; c.font = '600 27px system-ui, sans-serif'; c.fillText(l, 28, y); };
    bar(118, p.health / 100, '#7fb069', 'Health'); if (pw.green) bar(160, t.rage, '#e2572b', 'Rage'); else bar(160, pw.energy, '#' + pw.def.glow.toString(16).padStart(6, '0'), 'Power');
    c.font = '600 30px system-ui, sans-serif'; c.fillStyle = '#f3ede2'; c.fillText(`${Math.round(destruct.tonnes).toLocaleString('en')} t wrecked`, 28, 212); c.textAlign = 'right'; c.fillText(`${Math.round(Math.hypot(p.vel.x, p.vel.z) * 3.6)} km/h`, 484, 212);
    c.textAlign = 'left'; c.fillStyle = '#f0b35a'; c.fillText(challenges.line() ?? ([combat.combo > 1 ? `${combat.combo} hits` : '', pw.boost ? 'Boost' : pw.flying ? 'Flying' : speed.on ? 'Super speed' : '', rs.active ? rs.title : '', slowmo.on ? 'Slow motion' : ''].filter(Boolean).join('  ·  ') || `${combat.kos} knocked out`), 28, 262);
    const hold = t.hold / 0.55 || this.g.jump.charge || pw.charge; c.fillStyle = 'rgba(255,255,255,0.13)'; c.fillRect(28, 288, 456, 8); c.fillStyle = '#ffffff'; c.fillRect(28, 288, 456 * clamp(hold, 0, 1), 8); this.wt.needsUpdate = true;
  }
  update(raw: number) {
    const { player: p, vr, render, scaling: s } = this.g, S = s.rigScale;
    this.redraw -= raw; if (this.redraw <= 0) { this.redraw = 0.12; if (vr.active) this.paint(); else this.desktop(); }
    this.wrist.visible = vr.active;
    if (vr.active) { const h = p.hands[0], q = h.quat; this.wrist.position.set(-0.045, 0.075, 0.035).multiplyScalar(S).applyQuaternion(q).add(h.world); this.wrist.scale.setScalar(S); this.wrist.quaternion.copy(q).multiply(new Quaternion().setFromAxisAngle(V(0, 1, 0), -Math.PI / 2)).multiply(new Quaternion().setFromAxisAngle(V(0, 0, 1), Math.PI / 2)); const toEye = p.eye.clone().sub(this.wrist.position).normalize(); this.wrist.quaternion.slerp(new Quaternion().setFromRotationMatrix(render.camera.matrixWorld), clamp(toEye.dot(p.gaze.clone().negate()) * 0.9, 0, 0.85)); }
    // Messages hang in the world in front of you and drift after your view
    this.toastT -= raw; if (this.toastT <= 0) { const n = this.queue.shift(); if (n) { this.toastT = 3.2; this.write(n); } else this.toastM.visible = false; }
    if (this.toastT > 0 && vr.active) { const f = p.gaze.clone().setY(0).normalize(), w = p.eye.clone().addScaledVector(f, 2.3 * S).add(V(0, 0.36 * S, 0)); if (!this.toastM.visible) this.toastP.copy(w); this.toastM.visible = true; this.toastP.lerp(w, damp(3.5, raw)); this.toastM.position.copy(this.toastP); this.toastM.scale.setScalar(S); this.toastM.quaternion.setFromAxisAngle(UP, Math.atan2(p.eye.x - this.toastP.x, p.eye.z - this.toastP.z)); }
    const u = (this.vig.material as ShaderMaterial).uniforms, v = p.vel.length();
    const want = vr.active && this.g.settings.v.comfort === 'on' ? clamp((v - 3.5) / 20, 0, 1) * 0.92 : 0; u.k.value += (want - u.k.value) * damp(6, raw); u.hurt.value = p.hurtFlash; this.pulse = Math.max(0, this.pulse - raw * 2.4); u.surge.value = this.pulse;
    this.dark += ((p.downed > 0 ? clamp(1.4 - Math.abs(p.downed - 0.7) * 0.7, 0, 1) : 0) - this.dark) * damp(7, raw); u.dark.value = this.dark; this.vig.visible = u.k.value > 0.01 || p.hurtFlash > 0 || this.pulse > 0 || this.dark > 0.005;
    for (let i = this.pings.length - 1; i >= 0; i--) { const q = this.pings[i]; q.t -= raw; q.m.position.copy(q.p).setY(0); if (q.t <= 0) { render.scene.remove(q.m); this.pings.splice(i, 1); } }
  }
  private write(n: { text: string; sub?: string }) {
    const c = this.tc.getContext('2d')!; c.clearRect(0, 0, 1024, 256); c.textAlign = 'center'; c.lineJoin = 'round'; c.strokeStyle = 'rgba(10,10,12,0.85)'; c.lineWidth = 14; c.font = '800 86px system-ui, sans-serif'; c.strokeText(n.text, 512, 110, 980); c.fillStyle = '#fff6e6'; c.fillText(n.text, 512, 110, 980);
    if (n.sub) { c.font = '600 46px system-ui, sans-serif'; c.lineWidth = 10; c.strokeText(n.sub, 512, 190, 980); c.fillStyle = '#f0b35a'; c.fillText(n.sub, 512, 190, 980); } this.tt.needsUpdate = true;
    const e = this.dom['h-toast']; if (e) { e.replaceChildren(Object.assign(document.createElement('b'), { textContent: n.text }), Object.assign(document.createElement('span'), { textContent: n.sub ?? '' })); e.classList.remove('show'); void e.offsetWidth; e.classList.add('show'); }
  }
  private desktop() {
    const { transform: t, scaling: s, player: p, destruct, slowmo, speed, challenges, jump, combat, powers: pw, response: rs } = this.g, d = this.dom; if (!d.hud) return;
    d['h-stage'].textContent = `${t.busy ? 'CHANGING' : pw.green ? STAGE[t.stage] : pw.def.name.toUpperCase()}  ${s.height.toFixed(2)} m`; d['h-hp'].style.transform = `scaleX(${p.health / 100})`; d['h-rage'].style.transform = `scaleX(${pw.green ? t.rage : pw.energy})`;
    d['h-info'].textContent = [`${Math.round(Math.hypot(p.vel.x, p.vel.z) * 3.6)} km/h`, `${Math.round(destruct.tonnes).toLocaleString('en')} t wrecked`, pw.boost ? 'boost' : pw.flying ? 'flying' : speed.on ? 'super speed' : '', combat.combo > 1 ? `${combat.combo} hits` : '', rs.active ? rs.title.toLowerCase() : '', slowmo.on ? 'slow motion' : '', challenges.line() ?? ''].filter(Boolean).join('   ');
    d['h-charge'].style.transform = `scaleX(${Math.max(jump.charge, t.hold / 0.55, pw.charge)})`;
  }
}
