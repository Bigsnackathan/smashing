import {
  ACESFilmicToneMapping, BackSide, Color, DirectionalLight, FogExp2, Group, HemisphereLight, Mesh, PCFShadowMap, PerspectiveCamera, PMREMGenerator, Scene, ShaderMaterial, SphereGeometry, Vector3, WebGLRenderer,
} from 'three';

export const SUN = new Vector3(-0.62, 0.46, 0.42).normalize();
const HORIZON = new Color(0xd9b794);

export class RenderSystem {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(75, 1, 0.05, 2200);
  /** Everything attached to the player's tracking space. Its scale is the player's body scale. */
  readonly rig = new Group();
  readonly sun = new DirectionalLight(0xffe0b8, 3.6);
  readonly sky: Mesh;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    const r = this.renderer;
    r.toneMapping = ACESFilmicToneMapping; r.toneMappingExposure = 0.92;
    r.shadowMap.enabled = true; r.shadowMap.type = PCFShadowMap; r.shadowMap.autoUpdate = false;
    r.xr.enabled = true; r.xr.setReferenceSpaceType('local-floor');
    r.info.autoReset = false;
    this.rig.add(this.camera); this.scene.add(this.rig);
    this.camera.rotation.order = 'YXZ';

    this.sky = new Mesh(new SphereGeometry(1, 32, 20), skyMaterial());
    this.sky.scale.setScalar(1500); this.sky.frustumCulled = false; this.sky.renderOrder = -10;
    this.scene.add(this.sky);
    this.scene.fog = new FogExp2(HORIZON.getHex(), 0.0021);
    this.scene.add(new HemisphereLight(0xa9c4e6, 0x6b5a48, 1.05));

    const s = this.sun;
    s.castShadow = true; s.shadow.mapSize.set(2048, 2048);
    const c = s.shadow.camera; c.left = c.bottom = -48; c.right = c.top = 48; c.near = 1; c.far = 260;
    s.shadow.bias = -0.0006; s.shadow.normalBias = 0.08;
    this.scene.add(s, s.target);

    const pm = new PMREMGenerator(r), es = new Scene(), em = new Mesh(new SphereGeometry(10, 32, 20), skyMaterial());
    es.add(em);
    this.scene.environment = pm.fromScene(es, 0.01).texture;
    this.scene.environmentIntensity = 0.55;
    pm.dispose();
    this.resize();
    addEventListener('resize', () => this.resize());
  }
  resize() {
    if (this.renderer.xr.isPresenting) return;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
    this.renderer.setSize(innerWidth, innerHeight);
    this.camera.aspect = innerWidth / innerHeight; this.camera.updateProjectionMatrix();
  }
  private snapped = new Vector3();
  /** Shadow frustum follows the player, snapped to texels so edges do not shimmer. */
  follow(p: Vector3) {
    const step = 96 / this.sun.shadow.mapSize.x * 4;
    this.snapped.set(Math.round(p.x / step) * step, 0, Math.round(p.z / step) * step);
    this.sun.target.position.copy(this.snapped);
    this.sun.position.copy(this.snapped).addScaledVector(SUN, 130);
    this.sky.position.copy(p);
  }
}

function skyMaterial() {
  return new ShaderMaterial({
    side: BackSide, depthWrite: false, fog: false,
    uniforms: { sun: { value: SUN }, hor: { value: HORIZON } },
    vertexShader: 'varying vec3 d; void main(){ d = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `varying vec3 d; uniform vec3 sun; uniform vec3 hor;
      float h(vec2 p){ p=fract(p*vec2(127.1,311.7)); p+=dot(p,p+34.5); return fract(p.x*p.y); }
      float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
      float fbm(vec2 p){ float a=0.0,w=0.5; for(int i=0;i<4;i++){ a+=w*n(p); p=p*2.03+7.1; w*=0.5; } return a; }
      void main(){
        vec3 v = normalize(d); float y = max(v.y, 0.0);
        float s = max(dot(v, sun), 0.0);
        vec3 c = mix(hor, vec3(0.16,0.33,0.62), pow(smoothstep(0.0,0.75,y),0.55));
        c = mix(c, vec3(1.0,0.62,0.34), 0.45*pow(s,5.0)*(1.0-y));
        if (v.y > 0.02) {
          vec2 p = v.xz/(v.y+0.16)*1.25;
          float k = smoothstep(0.48,0.82,fbm(p+3.0)) * smoothstep(0.02,0.22,v.y);
          vec3 cc = mix(vec3(0.62,0.58,0.62), vec3(1.12,0.98,0.84), smoothstep(0.75,0.4,fbm(p*1.7+sun.xz*0.3+3.0)));
          c = mix(c, cc + 0.35*pow(s,8.0), k*0.75);
        }
        c += vec3(1.0,0.82,0.55)*(pow(s,350.0)*3.0 + pow(s,28.0)*0.28) * step(0.0, v.y);
        gl_FragColor = vec4(c,1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}
