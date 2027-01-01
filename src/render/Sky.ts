import { AdditiveBlending, BackSide, Color, type DirectionalLight, DoubleSide, type FogExp2, type HemisphereLight, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PMREMGenerator, PlaneGeometry, Scene, ShaderMaterial, SphereGeometry, Vector3, type WebGLRenderer, type WebGLRenderTarget } from 'three';
import { FILM as SHARED, OCT, SUN, uFilm, uFog, uGlow, uHaze, uSky } from './Film';
import { Clouds, SKY, skyUniforms } from './Clouds';
import { Blit } from './Pipeline';

export type SkyName = 'day' | 'golden' | 'sunset' | 'night' | 'storm';
interface Look { mist?: number[]; sun: number[]; light: number; power: number; above: number; below: number; fill: number; horizon: number; zenith: number; glow: number; glowK: number; haze: number; fog: number; exposure: number; night: number; wet: number; cloud: number; lit: number; shade: number }
/** Five skies. Everything that depends on the hour is here: the lamps, windows, haze and puddles all read from it. */
const LOOKS: Record<SkyName, Look> = {
  day: { sun: [-0.42, 0.72, 0.5], light: 0xfff1dc, power: 4.3, above: 0xb4d2ff, below: 0x857a68, fill: 1.0, horizon: 0xb9d6ec, zenith: 0x1b5cb4, glow: 0xfff0d0, glowK: 0.45, haze: 0x9dbcd8, fog: 0.00036, exposure: 0.74, night: 0, wet: 0, cloud: 0.5, lit: 0xffffff, shade: 0xa3b0c4 },
  golden: { sun: [-0.62, 0.4, 0.42], light: 0xffdcae, power: 4.5, above: 0xa8c4ea, below: 0x7a6450, fill: 0.95, horizon: 0xeec69a, zenith: 0x2f69ac, glow: 0xffc88a, glowK: 0.8, haze: 0xb8bcc8, fog: 0.00042, exposure: 0.78, night: 0.05, wet: 0, cloud: 0.55, lit: 0xfff0da, shade: 0xa8a0b0 },
  sunset: { sun: [-0.84, 0.21, 0.4], light: 0xffa468, power: 4.0, above: 0x90a0d4, below: 0x5e4c4e, fill: 0.95, horizon: 0xffa468, zenith: 0x34488c, glow: 0xff7a38, glowK: 0.9, haze: 0xa890a0, fog: 0.0005, exposure: 0.84, night: 0.5, wet: 0.12, cloud: 0.7, lit: 0xffb088, shade: 0x6c5a80 },
  night: { sun: [0.5, 0.6, 0.55], light: 0xa4bcff, power: 1.35, above: 0x4c64a4, below: 0x2a2a38, fill: 0.95, horizon: 0x2c4070, zenith: 0x050a1e, glow: 0x7a98e0, glowK: 0.2, haze: 0x1c2a4c, fog: 0.0006, exposure: 1.15, night: 1, wet: 0.45, cloud: 0.35, lit: 0x3e5080, shade: 0x0e1830 },
  storm: { sun: [-0.35, 0.7, 0.5], light: 0xc4d2e2, power: 1.1, above: 0x93a5b8, below: 0x4c4c50, fill: 1.0, horizon: 0x7f8c97, zenith: 0x3d4853, glow: 0xa8b4be, glowK: 0.2, haze: 0x6d7a85, fog: 0.0013, exposure: 0.86, night: 0.6, wet: 1, cloud: 1, lit: 0x8a969f, shade: 0x343d47 },
};
/** The same hours as seen while playing: harder sun, darker shade, more air. The start page is printed from the ones above and keeps its look. */
const FILM: Record<SkyName, Partial<Look>> = {
  day: { mist: [0.0007, 0.02, 0.00008, 0.0009], power: 5.8, fill: 0.62, fog: 0.00055, exposure: 0.76 },
  golden: { mist: [0.0007, 0.018, 0.00007, 0.001], power: 6.9, light: 0xffd6a4, fill: 0.56, above: 0x8fb0ea, fog: 0.00052, haze: 0xb4b8c4, glowK: 0.95, exposure: 0.78 },
  sunset: { mist: [0.0011, 0.016, 0.0001, 0.001], power: 5.0, light: 0xffb98a, fill: 0.66, fog: 0.00075, haze: 0xa88ea4, glowK: 1.0, exposure: 0.86 },
  night: { mist: [0.0016, 0.02, 0.0001, 0.001], light: 0xc2d0f0, power: 2.1, above: 0x566080, below: 0x3a3028, fill: 0.62, haze: 0x222c40, fog: 0.0009, exposure: 1.22 },
  storm: { mist: [0.0034, 0.011, 0.00024, 0.0007], power: 2.4, light: 0xd2dcea, above: 0x8a9cb0, fill: 0.66, haze: 0x66747f, fog: 0.0016, exposure: 0.9 },
};
/** How dark a cloud's shadow is on the ground. Under a closed sky there is none to see. */
const SHADE: Record<SkyName, number> = { day: 0.6, golden: 0.5, sunset: 0.35, night: 0.3, storm: 0 };
const ORDER: SkyName[] = ['golden', 'day', 'golden', 'sunset', 'night', 'storm'], SPELL = 200, BLEND = 34;
const rgb = (h: number) => { const c = new Color(h); return [c.r, c.g, c.b]; };
const pack = (l: Look) => { const s = new Vector3(...l.sun).normalize(); return [s.x, s.y, s.z, l.power, l.fill, l.glowK, l.fog, l.exposure, l.night, l.wet, l.cloud, ...rgb(l.light), ...rgb(l.above), ...rgb(l.below), ...rgb(l.horizon), ...rgb(l.zenith), ...rgb(l.glow), ...rgb(l.haze), ...rgb(l.lit), ...rgb(l.shade), ...(l.mist ?? [0, 0, 0, 0])]; };

const look = (n: SkyName, film: boolean) => pack(film ? { ...LOOKS[n], ...FILM[n] } : LOOKS[n]);

/** The hour and the weather. Changes blend over half a minute when time is left to run. */
export class Sky {
  readonly dome: Mesh; name: SkyName = 'golden'; private moving = false; private step = 0; private t = 0; private from: number[]; private to: number[]; private envT = 0; private envScene = new Scene(); private pm: PMREMGenerator;
  private mat: ShaderMaterial; private rain: Mesh; private bolt = 9; flash = 0; onThunder: (() => void) | null = null;
  readonly clouds: Clouds; private eye = new Vector3(0, 20, 0);
  constructor(r: WebGLRenderer, private scene: Scene, private sun: DirectionalLight, private hemi: HemisphereLight) {
    const su = skyUniforms(); this.clouds = new Clouds(new Blit(r), 768, su, 64); this.mat = skyMaterial(su, this.clouds); this.dome = new Mesh(new SphereGeometry(1, 32, 20), this.mat); this.dome.scale.setScalar(1500); this.dome.frustumCulled = false; this.dome.renderOrder = -10; scene.add(this.dome);
    this.envScene.add(new Mesh(new SphereGeometry(10, 32, 20), this.mat)); this.pm = new PMREMGenerator(r); this.from = this.to = pack(LOOKS.golden);
    const q = new PlaneGeometry(1, 1), g = new InstancedBufferGeometry(), n = 900, seed = new Float32Array(n * 3); for (let i = 0; i < seed.length; i++) seed[i] = Math.random(); g.index = q.index; g.setAttribute('position', q.attributes.position); g.setAttribute('aS', new InstancedBufferAttribute(seed, 3)); g.instanceCount = n;
    this.rain = new Mesh(g, new ShaderMaterial({ transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending, uniforms: { t: { value: 0 }, eye: { value: new Vector3() }, a: { value: 0 } },
      vertexShader: 'attribute vec3 aS; uniform float t; uniform vec3 eye; varying float k; void main(){ vec3 b = vec3(34.0, 22.0, 34.0), v = vec3(2.5, -(17.0 + 6.0*aS.x), 1.5), p = eye + mod(aS*b + v*t - eye, b) - b*0.5; vec3 d = normalize(v), s = normalize(cross(d, p - eye)); float l = distance(p, eye); p += s*position.x*(0.006 + l*0.0009) + d*position.y*0.75; k = (position.y + 0.5) * smoothstep(0.6, 2.5, l) * smoothstep(17.0, 9.0, l); gl_Position = projectionMatrix*viewMatrix*vec4(p, 1.0); }',
      fragmentShader: 'varying float k; uniform float a; void main(){ gl_FragColor = vec4(vec3(0.62,0.7,0.8)*k*a*(HDR ? 0.3 : 1.0), 1.0); }' })); this.rain.frustumCulled = false; this.rain.visible = false; scene.add(this.rain);
    this.show(this.to); this.bake();
  }
  private film = false; private zone = new Color(); private floor = new Color(); /** How far the lens is open, for the pipeline. */ exposure = 1; private fill = 1;
  /** Switches between the printed cover and the film. Called before every frame, does nothing unless it changes. */
  shoot(on: boolean) {
    if (on === this.film) return; this.film = on; uFilm[0] = on ? 1 : 0; const same = this.from === this.to, was = ORDER[(this.step + ORDER.length - 1) % ORDER.length]; this.to = look(this.name, on); this.from = same ? this.to : look(was, on);
    const k = same ? 1 : Math.min(1, this.t / BLEND), e = k * k * (3 - 2 * k); this.show(this.from.map((x, i) => x + (this.to[i] - x) * e)); this.bake();
  }
  /** 'auto' lets the hours pass by themselves. */
  /** How wet the streets are and how deep the night is, 0 to 1. */
  get wet() { return uHaze[3]; }
  get night() { return uSky[3]; }
  set(w: SkyName | 'auto') { this.moving = w === 'auto'; this.t = 0; if (this.moving) { this.step = 0; w = ORDER[0]; } this.name = w as SkyName; this.from = this.to = look(this.name, this.film); this.show(this.to); this.bake(); }
  /** The hour, for a friend who shares this sky, and back. */
  get state(): [boolean, SkyName, number, number] { return [this.moving, this.name, this.step, Math.round(this.t * 10) / 10]; }
  follow([moving, name, step, t]: [boolean, SkyName, number, number]) { if (moving !== this.moving || name !== this.name) this.set(name); this.moving = moving; this.step = step; if (Math.abs(this.t - t) > 4) this.t = t; }
  /** The graphics chip has lost its memory: what was drawn into it once has to be drawn again. */
  renew() { this.clouds.grow(); this.envs = [null, null]; this.bake(); }
  /** The light that comes from the whole sky, clouds included. */
  private bake() {
    // One for the page and one for the game: going from one to the other does not make them again, which would stop the picture
    const k = this.film ? 1 : 0, key = this.from === this.to ? this.name : '', old = this.envs[k]; if (!old || !key || old.key !== key) { if (this.film) this.clouds.fresh(this.eye); this.envs[k] = { key, map: this.pm.fromScene(this.envScene, 0.01) }; old?.map.dispose(); } this.scene.environment = this.envs[k]!.map.texture;
  }
  private envs: ({ key: string; map: WebGLRenderTarget } | null)[] = [null, null];
  private show(v: number[]) {
    const c = (i: number, o: Color) => o.setRGB(v[i], v[i + 1], v[i + 2]), u = this.mat.uniforms; SUN.set(v[0], v[1], v[2]).normalize(); uSky.set([SUN.x, SUN.y, SUN.z, v[8]]); uHaze.set([v[29], v[30], v[31], v[9]]); uGlow.set([v[26], v[27], v[28], v[5]]); uFog.set(v.slice(38, 42));
    c(11, this.sun.color); this.sun.intensity = v[3]; c(14, this.hemi.color); c(17, this.hemi.groundColor); this.hemi.intensity = this.fill = v[4]; (this.scene.fog as FogExp2).density = v[6]; this.exposure = v[7]; this.scene.environmentIntensity = this.film ? 0.44 + v[8] * 0.12 : 0.55 + v[8] * 0.35;
    c(20, u.hor.value); c(23, u.zen.value); c(26, u.glow.value); c(32, u.lit.value); c(35, u.shade.value); u.night.value = Math.max(0, v[8] - v[9] * v[10] * 0.4); u.cloud.value = v[10];
    const sunk = 1 - 0.75 * v[8] * (1 - v[9]); this.clouds.set(0.18 + v[10] * 0.42, Math.max(0, v[9] - 0.5) * 2, 0.75 * (1 - v[9]), this.sun.color, v[3] * sunk, this.zone.setRGB(v[20] * 0.5 + v[14] * 0.5, v[21] * 0.5 + v[15] * 0.5, v[22] * 0.5 + v[16] * 0.5), this.floor.setRGB(v[17], v[18], v[19]).multiplyScalar(0.5 + v[3] * 0.08));
  }
  update(raw: number, eye: Vector3) {
    this.dome.position.copy(eye); this.eye.copy(eye); if (this.film) this.clouds.update(raw, eye, SHADE[this.name]); this.t += raw; this.mat.uniforms.t.value += raw;
    if (this.moving) {
      if (this.t > SPELL) { this.t = 0; this.envT = 0; this.from = this.to; this.step = (this.step + 1) % ORDER.length; this.name = ORDER[this.step]; this.to = look(this.name, this.film); }
      if (this.from !== this.to) { const k = Math.min(1, this.t / BLEND), e = k * k * (3 - 2 * k); this.show(this.from.map((x, i) => x + (this.to[i] - x) * e)); if (this.t > this.envT || k === 1) { this.envT = this.t + BLEND / 3; this.bake(); } if (k === 1) this.from = this.to; }
    }
    const wet = uHaze[3], u = (this.rain.material as ShaderMaterial).uniforms; this.rain.visible = wet > 0.6; if (this.rain.visible) { u.t.value = (u.t.value + raw) % 600; u.eye.value.copy(eye); u.a.value = (wet - 0.6) * 1.1; }
    if (wet > 0.8) { this.bolt -= raw; if (this.bolt < 0) { this.bolt = 7 + Math.random() * 14; this.flash = 1; setTimeout(() => this.onThunder?.(), 500 + Math.random() * 1800); } }
    if (this.flash > 0) { this.flash = Math.max(0, this.flash - raw * 2.6); const f = this.flash * (0.6 + 0.4 * Math.sin(this.flash * 40)); this.hemi.intensity = this.fill + f * 3; this.mat.uniforms.flash.value = f; }
  }
}

function skyMaterial(su: ReturnType<typeof skyUniforms>, clouds: Clouds) {
  return new ShaderMaterial({
    side: BackSide, depthWrite: false, fog: false,
    uniforms: { ...su, ...clouds.shown, uFilm: { value: uFilm }, tGrade: SHARED.tGrade, lit: { value: new Color() }, shade: { value: new Color() }, cloud: { value: 0.5 }, t: { value: 0 }, flash: { value: 0 } },
    vertexShader: 'varying vec3 d; void main(){ d = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `varying vec3 d; ${SKY} ${OCT} uniform vec3 lit, shade; uniform vec4 uFilm; uniform float cloud, t, flash, turn; uniform sampler2D tCloudA, tCloudB;
      float h(vec2 p){ p=fract(p*vec2(127.1,311.7)); p+=dot(p,p+34.5); return fract(p.x*p.y); }
      float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
      float fbm(vec2 p){ float a=0.0,w=0.5; for(int i=0;i<4;i++){ a+=w*n(p); p=mat2(1.6,1.2,-1.2,1.6)*p+7.1; w*=0.5; } return a; }
      void main(){
        vec3 v = normalize(d); float y = max(v.y, 0.0), s = max(dot(v, sun), 0.0);
        if (uFilm.x > 0.5) {
          vec3 r = normalize(vec3(v.x, max(v.y, 0.004), v.z)); vec2 o = octa(r); vec4 k = mix(texture2D(tCloudA, o), texture2D(tCloudB, o), turn); vec3 c = clearSky(r);
          if (night > 0.5 && v.y > 0.0) { vec3 q = v * 190.0, i = floor(q), f = fract(q) - 0.5; float r1 = h(i.xy + i.z * 17.3); c += mix(vec3(0.6,0.75,1.0), vec3(1.0,0.86,0.66), h(i.yz)) * step(0.985, r1) * smoothstep(0.3, 0.0, length(f)) * (0.5 + 170.0 * (r1 - 0.985)) * smoothstep(0.02, 0.35, v.y) * smoothstep(0.55, 1.0, night);
            float band = exp(-pow(dot(v, normalize(vec3(0.6, 0.35, -0.7))) * 4.5, 2.0)) * (0.35 + 0.65 * n(v.xz * 5.0 + v.y * 3.0)) * smoothstep(0.05, 0.4, v.y); c += vec3(0.05, 0.055, 0.085) * band * night; }
          float disc = smoothstep(0.99955, 0.99972, s), moon = smoothstep(0.99925, 0.99935, s); c += mix(glow * disc * 42.0, vec3(0.95, 0.97, 1.05) * moon * (1.6 + 1.6 * n(v.xy * 90.0 + v.z * 70.0)), step(0.8, night)) * (1.0 - step(0.8, night) * 0.0);
          c = c * k.a + k.rgb; c += flash * vec3(0.75, 0.82, 1.0) * (1.0 - k.a) * (0.25 + 5.0 * exp(-3.5 * distance(normalize(v.xz + 1e-4), vec2(0.86, 0.5)))) * (0.6 + n(v.xz / (v.y + 0.2) * 3.0));
          gl_FragColor = vec4(c, 1.0);
        } else {
        vec3 c = mix(hor, zen, pow(smoothstep(0.0, 0.7, y), 0.5));
        c = mix(c, glow, 0.6 * pow(s, 4.0) * (1.0 - y) * (1.0 - night * 0.8));
        if (night > 0.6 && v.y > 0.0) { vec3 q = v * 190.0, i = floor(q); float r = h(i.xy + i.z * 17.3); vec3 f = fract(q) - 0.5; c += vec3(0.8,0.88,1.0) * step(0.985, r) * smoothstep(0.32, 0.0, length(f)) * (0.4 + 40.0 * (r - 0.985)) * smoothstep(0.02, 0.3, v.y) * smoothstep(0.6, 1.0, night) * 1.5; }
        float disc = smoothstep(0.99925, 0.9995, s), k = 0.0;
        c += glow * (pow(s, 350.0) * 3.0 + pow(s, 28.0) * 0.3) * (1.0 - night * 0.92) + vec3(0.9,0.95,1.1) * disc * (0.75 + 0.35 * n(v.xy * 90.0)) * night * 1.6 + vec3(0.25,0.33,0.55) * pow(s, 60.0) * night * 0.5;
        if (v.y > 0.015) {
          vec2 p = v.xz / (v.y + 0.14) * 1.15 + vec2(t * 0.004, 0.0); float a = fbm(p + 3.0), e = fbm(p + 3.0 + normalize(sun.xz) * 0.16);
          float th = mix(0.66, 0.3, cloud); k = smoothstep(th, th + 0.24, a) * smoothstep(0.015, 0.2, v.y);
          float lift = clamp(0.62 + (a - e) * 3.4, 0.0, 1.0); vec3 cc = mix(shade, lit, lift) + glow * pow(s, 7.0) * 0.7 * (1.0 - night) * (1.0 - k * 0.55);
          c = mix(c, cc + flash * vec3(0.8,0.85,1.0) * (0.4 + a), k * mix(0.86, 1.0, cloud));
        }
        gl_FragColor = vec4(c, 1.0);
        }
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        if (toneMappingExposure < 0.0) gl_FragColor.a = 5000.0;
      }`,
  });
}
