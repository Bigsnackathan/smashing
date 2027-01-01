import { BufferAttribute, BufferGeometry, IcosahedronGeometry, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Quaternion, Color, type Material, type Vector3 } from 'three';
import type { Game } from '../core/Game';
import { UP, V, clamp } from '../core/util';
import { Structure } from '../destruction/Structure';
import type { Snapshot } from '../destruction/DestructionSystem';
import type { Prop } from '../city/PropSystem';
import type { GroundQuad, PropSpawn } from '../city/Blocks';
import type { Surfaces } from '../render/TextureLab';
import { cityMaterial, terrainMaterial } from '../render/CityMaterial';
import { QuadMesh } from '../render/GeoWriter';
import { SUN, uPass } from '../render/Film';
import { horizon, type Block } from '../render/Horizon';
import { SEA, CITIES, LAND, PLACES, PLATE, ROADS, SITES, TILE, cityRect, hasTile, placeAt, putTile, roadAt, type Place } from './Atlas';
import { JOBS, LEVELS, NODE, SPAN, WOOD, farBox, type FarData, type Job, type NodeData, type RoadData, type SectorData, type TreeData } from './Baker';
import type { Node } from './Terrain';

interface Sector { key: string; chunk: number; mesh: Mesh; structures: Structure[]; ground: GroundQuad[]; props: Prop[]; x: number; z: number; r: number }
interface Far { mesh: Mesh; q: QuadMesh; parts: Map<string, [number, number]>; }
const S = SPAN * 60;

/**
 * Keeps the part of the world around you in full detail and the rest as a cheap skyline. A worker builds the pieces;
 * they are put in place a few at a time so that no frame has to pay for a whole neighbourhood.
 */
/** Houses go before finer ground that is up to this much nearer, in metres: ground is there in a coarse form, a street is not. */
const SOON = 90;
/** Far trees: a lumpy crown, and a conifer of three skirts. */
function crowns(): BufferGeometry[] {
  const ball = new IcosahedronGeometry(2.3, 1), p = ball.attributes.position; for (let i = 0; i < p.count; i++) { const k = 0.86 + 0.34 * Math.abs(Math.sin(p.getX(i) * 1.7 + p.getY(i) * 2.3) * Math.cos(p.getZ(i) * 1.9 + 0.6)); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.82 + 4.7, p.getZ(i) * k); } ball.computeVertexNormals();
  const P: number[] = [], N: number[] = []; for (const [r, y0, y1] of [[2.5, 1.7, 7.6], [1.9, 5, 11], [1.15, 8.8, 14.6]]) for (let i = 0; i < 6; i++) { const a = i * 1.0472, b = a + 1.0472, n = (t: number) => N.push(Math.cos(t) * 0.86, 0.5, Math.sin(t) * 0.86); P.push(Math.cos(b) * r, y0, Math.sin(b) * r, Math.cos(a) * r, y0, Math.sin(a) * r, 0, y1, 0); n(b); n(a); n(a + 0.52); }
  const cone = new BufferGeometry(); cone.setAttribute('position', new BufferAttribute(new Float32Array(P), 3)); cone.setAttribute('normal', new BufferAttribute(new Float32Array(N), 3)); return [ball, cone];
}
export class WorldStream {
  private worker: Worker | null = null; private waiting = new Map<number, (r: never) => void>(); private next = 1; private steps: (() => void)[] = []; /** Ground close by goes before everything else. */ private soon: (() => void)[] = [];
  private nodes = new Map<string, Node>(); private sectors = new Map<string, Sector | null>(); private tiles = new Map<string, Prop[] | null>(); private woods = new Map<string, InstancedMesh[] | null>();
  private far: Far[] = []; private free: number[] = [];
  /** Buildings you brought down stay down, even after you have been to the other end of the map. */
  private fallen = new Map<string, Set<number>>();
  /** The holes, cracks and missing floors of buildings that still stand, oldest first. Key: sector#index. */
  readonly scars = new Map<string, Snapshot>(); readonly maxScars = 80;
  private city: Material; private ground: Material; private near = { value: 150 }; private eye = { value: V() }; private leaves!: MeshStandardMaterial; private shapes: BufferGeometry[];
  private tick = 0; private t = 0; place: Place | null = null; readonly found = new Set<string>(); private bay: { full: Mesh[]; far: Mesh } | null = null;
  /** How far away city blocks and wild props are kept in full. */
  /** How many damaged neighbourhoods far away stay exactly as you left them. */
  keep = 10; readonly reach: number; readonly wild: number;

  constructor(private g: Game, tex: Surfaces) {
    const hi = g.perf.tier > 0; this.reach = hi ? 420 : 250; this.wild = hi ? 300 : 210; if (hi) this.keep = 24; this.city = cityMaterial(tex, null); this.ground = terrainMaterial(tex); g.terrain.use(this.ground);
    try { this.worker = new Worker(new URL('./bake.worker.ts', import.meta.url), { type: 'module' }); this.worker.onmessage = (e: MessageEvent<{ id: number; r: never }>) => { const f = this.waiting.get(e.data.id); this.waiting.delete(e.data.id); this.out--; this.feed(); f?.(e.data.r); }; this.worker.onerror = () => { this.worker = null; this.waiting.clear(); this.queue.length = this.out = 0; this.reset(); if (this.trip) this.trip.left = 0; }; } catch { this.worker = null; }
    const m = (this.leaves = new MeshStandardMaterial({ roughness: 1 })); m.onBeforeCompile = (s) => { s.uniforms.uNear = this.near; s.uniforms.uEye = this.eye;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uNear; uniform vec3 uEye; varying vec3 vCr; varying vec2 vWho;').replace('#include <begin_vertex>', 'vec3 transformed = distance(instanceMatrix[3].xz, uEye.xz) < uNear ? vec3(0.0) : position; vCr = position + vec3(0.0, instanceMatrix[3].x * 3.7, 0.0); vWho = vec2(position.y, fract(instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.61));');
      // A crown from far off is a mass with a ragged edge: clumps in the sun, holes between them, and dark underneath
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vCr; varying vec2 vWho; float ch(vec3 p){ p = fract(p*vec3(0.1031,0.103,0.0973)); p += dot(p, p.yxz+33.33); return fract((p.x+p.y)*p.z); }
        float cn(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(mix(ch(i),ch(i+vec3(1,0,0)),f.x),mix(ch(i+vec3(0,1,0)),ch(i+vec3(1,1,0)),f.x),f.y),mix(mix(ch(i+vec3(0,0,1)),ch(i+vec3(1,0,1)),f.x),mix(ch(i+vec3(0,1,1)),ch(i+vec3(1,1,1)),f.x),f.y),f.z); } float crown;`)
        .replace('#include <color_fragment>', '#include <color_fragment>\n float q = cn(vCr * 1.15), q2 = cn(vCr * 3.3); crown = q * 0.65 + q2 * 0.35; diffuseColor.rgb *= (0.3 + 1.5 * crown * crown + 0.05 * vWho.x) * mix(vec3(1.2, 1.0, 0.7), vec3(0.8, 1.0, 1.05), vWho.y);')
        .replace('#include <normal_fragment_maps>', 'if (abs(dot(normal, normalize(vViewPosition))) < crown * 0.55) discard; normal = normalize(normal + (vec3(q, q2, fract(q * 7.0)) - 0.5) * 0.9);'); };
    this.shapes = crowns();
  }
  /** If the worker cannot run, everything it still owed is asked for again on this thread. */
  private reset() { for (const [k, v] of this.sectors) if (!v) this.sectors.delete(k); for (const [k, v] of this.tiles) if (!v) this.tiles.delete(k); for (const [k, v] of this.woods) if (!v) this.woods.delete(k); for (const n of this.nodes.values()) if (!n.mesh) n.asked = false; }
  /** Work for the worker. It gets only a few pieces at a time; the rest waits here, and the nearest to where the player is heading goes next. */
  private queue: { job: Job; args: number[]; f: (r: never) => void; x: number; z: number; late: number; half: number; still?: () => boolean }[] = []; private out = 0;
  /** What has been worked out for a journey that is about to end. */ private ready = new Map<string, unknown>(); /** Pieces built on this thread because nothing had prepared them. */ rushed = 0;
  /** at: the middle of the piece, how many metres of distance its turn is worth, and half its width. still: whether anybody wants it when its turn comes. */
  private ask<T>(job: Job, args: number[], f: (r: T) => void, now = false, at: [number, number, number, number] = [0, 0, -1e6, 0], still?: () => boolean) {
    if (now || !this.worker) { const k = `${job}:${args}`, r = this.ready.get(k); if (r !== undefined) { this.ready.delete(k); f(r as T); return; } this.rushed++; f((JOBS[job] as (...a: number[]) => unknown)(...args) as T); return; }
    this.queue.push({ job, args, f: f as never, x: at[0], z: at[1], late: at[2], half: at[3], still }); this.feed();
  }
  private feed() {
    while (this.worker && this.out < 3 && this.queue.length) {
      const { pos, vel } = this.g.player ?? { pos: { x: 0, z: 0 }, vel: { x: 0, z: 0 } }, x = pos.x + vel.x, z = pos.z + vel.z; let best = 0, low = 1e12; for (let i = 0; i < this.queue.length; i++) { const q = this.queue[i], d = q.late <= -1e5 ? q.late : Math.hypot(Math.max(0, Math.abs(q.x - x) - q.half), Math.max(0, Math.abs(q.z - z) - q.half)) + q.late; if (d < low) { low = d; best = i; } }
      const [q] = this.queue.splice(best, 1); if (q.still && !q.still()) continue; const id = this.next++; this.out++; this.waiting.set(id, q.f); this.worker.postMessage({ id, job: q.job, args: q.args });
    }
  }
  get busy() { return this.owed + this.soon.length + this.steps.length; }
  /** How many of these kinds wait for the worker. They share its time by distance, so a long list of one kind does not keep another from being asked for. */
  private owes(...kinds: Job[]) { let n = 0; for (const q of this.queue) if (kinds.includes(q.job)) n++; return n; }
  private get owed() { return this.waiting.size + this.queue.length; }

  // ------------------------------------------------------------------ journeys
  /** Arriving from a prepared journey: only what stands close by has to be there in the first frame, the rest follows one piece a frame. */ private gentle = false;
  private ahead = V(); private from: Vector3 | null = null; private list: Map<string, [Job, number[]]> | null = null; private trip: { left: number; until: number; go: () => void } | null = null;
  /** Has everything worked out that is needed to stand at p, while the player is still somewhere else. go is called from update() once it is there. */
  prepare(p: Vector3, go: () => void) {
    this.ready.clear(); const trip = (this.trip = { left: 0, until: performance.now() + 9000, go }); if (!this.worker) return;
    const list = (this.list = new Map()); this.from = p; this.patches(true); this.blocks(true); this.country(true); this.from = null; this.list = null;
    for (let a = Math.floor((p.x - 170) / TILE); a <= Math.floor((p.x + 170) / TILE); a++) for (let b = Math.floor((p.z - 170) / TILE); b <= Math.floor((p.z + 170) / TILE); b++) if (!hasTile(a, b) && !list.has(`node:0,${a >> 1},${b >> 1}`)) list.set(`rise:${a},${b}`, ['rise', [a, b]]);
    trip.left = list.size; let n = 0; for (const [k, [job, args]] of list as Map<string, [Job, number[]]>) this.ask(job, args, (r) => { if (this.trip !== trip) return; this.ready.set(k, r); trip.left--; }, false, [0, 0, -2e5 + n++, 0], () => this.trip === trip);
  }
  /** Notes a piece for a journey instead of building it. */
  private note(job: Job, args: number[]) { this.list!.set(`${job}:${args}`, [job, args]); }

  /** Skylines, roads and the coarse ground: always there, whatever the distance. */
  init() {
    const { g } = this, { scene } = g.render, add = (q: QuadMesh, mat = this.city) => { const m = q.attach(new Mesh(q.geo, mat), () => uPass[0] > 0); m.matrixAutoUpdate = false; m.receiveShadow = true; scene.add(m); return m; }; this.shut(g.city.structures);
    for (const c of CITIES) if (c.id) for (let a = 0; a * 8 < c.i1 - c.i0; a++) for (let b = 0; b * 8 < c.j1 - c.j0; b++) this.ask<FarData>('far', [c.id, a, b], (d) => { const q = QuadMesh.from(d.mesh); q.geo.boundingSphere!.radius += 1; const f: Far = { q, mesh: add(q), parts: new Map(d.parts.map(([k, s, n]) => [k, [s, n]])) }; this.far.push(f); for (const k of f.parts.keys()) if (this.sectors.get(k)) this.skyline(k, false); });
    this.ask('verges', [], (d: SectorData['mesh']) => { const q = QuadMesh.from(d); add(q); g.ground.pave(q); });
    const rm = this.city.clone() as MeshStandardMaterial; rm.onBeforeCompile = this.city.onBeforeCompile; rm.customProgramCacheKey = this.city.customProgramCacheKey; rm.polygonOffset = true; rm.polygonOffsetFactor = -2; rm.polygonOffsetUnits = -4;
    ROADS.forEach((_, i) => this.ask<RoadData>('road', [i], (d) => { const q = QuadMesh.from(d.mesh); add(q, rm); g.ground.pave(q); }));
    // The first city is always loaded; from far away it is drawn as a skyline too
    const q = new QuadMesh(); q.quad(V(-367, -0.12, 367), V(1, 0, 0), V(0, 0, -1), UP, 734, 734, [0, 0, 100, 100], 16, [1, 1, 1]); for (const s of g.city.structures) if (Math.abs(s.spec.x) < PLATE && Math.abs(s.spec.z) < PLATE) farBox(q, s);
    q.build(); const far = add(q); far.visible = false; this.bay = { full: g.cityView.meshes, far };
    g.menu.places = PLACES.map((p) => ({ name: p.name, p: V(p.x, 0, p.z) }));
  }

  // ------------------------------------------------------------------ ground patches
  private node(level: number, a: number, b: number) { const key = `${level}:${a},${b}`; let n = this.nodes.get(key); if (!n) this.nodes.set(key, (n = { key, level, a, b, mesh: null, seen: 0, asked: false })); return n; }
  private want(n: Node, now: boolean) {
    n.seen = this.t; if (n.mesh) return; if (this.list) { if (now) this.note('node', [n.level, n.a, n.b]); return; } if (n.asked && !now) return; n.asked = true; const s = NODE << n.level;
    this.ask<NodeData>('node', [n.level, n.a, n.b], (d) => { if (n.mesh) return; const put = () => { if (!n.mesh && this.nodes.get(n.key) === n) this.g.terrain.show(n, d); }; now ? put() : (n.level ? this.steps : this.soon).push(put); }, now, [(n.a + 0.5) * s, (n.b + 0.5) * s, -220 - n.level, s / 2], () => this.t - n.seen < 2 || ((n.asked = false)));
  }
  /** Height of the ground below the player: what counts is how far up he is from it, not from the sea. */
  private under = 0;
  private lod(level: number, a: number, b: number, now: boolean, out: Node[]): boolean {
    const n = this.node(level, a, b), s = NODE << level, p = this.from ?? this.g.player.pos, dx = Math.max(0, a * s - p.x, p.x - (a + 1) * s), dz = Math.max(0, b * s - p.z, p.z - (b + 1) * s), d = Math.hypot(dx, dz, Math.max(0, p.y - this.under - 60) * 0.7);
    if (level && d < s * (this.g.perf.tier ? 0.8 : this.g.inCity(p) ? 0.26 : 0.5)) {
      const mark = out.length; let all = true; for (let i = 0; i < 4; i++) if (!this.lod(level - 1, a * 2 + (i & 1), b * 2 + (i >> 1), now && d < 200, out)) all = false;
      if (all) { n.seen = this.t; return true; } if (!n.mesh) { this.want(n, now); if (!n.mesh) return false; } out.length = mark; n.seen = this.t; out.push(n); return true;
    }
    this.want(n, now); if (n.mesh) { out.push(n); return true; } return false;
  }
  private patches(now: boolean) {
    const p = this.from ?? this.g.player.pos; this.under = this.g.terrain.base(p.x, p.z); const out: Node[] = [], top = LEVELS - 1, s = NODE << top, k = Math.ceil(LAND / s); for (let a = -k; a < k; a++) for (let b = -k; b < k; b++) this.lod(top, a, b, now, out);
    if (this.list) return; const { vel } = this.g.player;
    // At speed the ground is asked for from where the player will be in a second and a half, so that it is there when he is
    if (!now && Math.hypot(vel.x, vel.z) > 30) { this.from = this.ahead.copy(p).addScaledVector(vel, 1.5).setY(p.y); for (let a = -k; a < k; a++) for (let b = -k; b < k; b++) this.lod(top, a, b, false, []); this.from = null; }
    const on = new Set(out); for (const n of this.nodes.values()) { if (n.mesh) n.mesh.visible = on.has(n) && n.mesh.geometry.index!.count > 0 && (n.mesh.userData.top > SEA - 1 || p.y < SEA + 1); if (n.mesh && !on.has(n) && n.level < top && this.t - n.seen > 12) { this.g.terrain.drop(n); this.nodes.delete(n.key); } }
  }

  // ------------------------------------------------------------------ cities and sites
  private skyline(key: string, on: boolean) {
    for (const f of this.far) { const p = f.parts.get(key); if (!p) continue; f.q.toggle(p[0], p[1], on); const gone = this.fallen.get(key); if (on && gone) for (const i of gone) f.q.toggle(p[0] + 1 + SPAN * SPAN + i * 5, 5, false); return; }
  }
  private open(key: string, d: SectorData, now: boolean, away = 0) {
    if (now && this.gentle && away > 30) { this.steps.push(() => this.open(key, d, false)); return; }
    const { g } = this; if (this.sectors.get(key) || !this.sectors.has(key)) return; const chunk = this.free.pop() ?? g.chunks.length, q = QuadMesh.from(d.mesh), mesh = q.attach(new Mesh(q.geo, this.city), () => uPass[0] > 0); g.chunks[chunk] = q; mesh.castShadow = mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; g.render.scene.add(mesh); this.skyline(key, false);
    const list = d.structures.map((s) => Structure.revive(s, chunk)), gone = this.fallen.get(key); d.structures.forEach((s, i) => { if (s.above) { list[i].above = list[i + s.above]; list[i + s.above].below = list[i]; } });
    const s: Sector = { key, chunk, mesh, structures: [], ground: d.ground, props: [], x: d.x, z: d.z, r: d.r }; this.sectors.set(key, s); list.forEach((st, i) => { (st as { home?: [string, number] }).home = [key, i]; if (gone?.has(i)) { q.toggle(st.quad0, st.quad1 - st.quad0, false); q.drop(st.fine0, st.fine1 - st.fine0); st.top = 0; } else s.structures.push(st); }); this.shut(s.structures);
    const alive = (f: () => void) => () => { if (this.sectors.get(key) === s) f(); }, jobs: (() => void)[] = [];
    jobs.push(() => { for (const x of s.ground) x.chunk = chunk; g.ground.add(s.ground); }); for (let i = 0; i < s.structures.length; i += 8) { const part = s.structures.slice(i, i + 8); jobs.push(() => { for (const x of part) { g.city.structures.push(x); g.destruct.raise(x); } }); }
    for (const x of s.structures) { const id = this.idOf(x), m = this.scars.get(id); if (m) jobs.push(() => { g.destruct.restore(x, m, id); this.scars.delete(id); }); }
    for (let i = 0; i < d.props.length; i += 90) { const part = d.props.slice(i, i + 90); jobs.push(() => this.plant(part, s.props)); }
    jobs.push(() => { for (const x of s.structures) g.coop?.ruins.loaded(x); }); for (const j of jobs) now ? j() : this.steps.push(alive(j));
  }
  private plant(list: PropSpawn[], into: Prop[]) { for (const p of list) into.push(this.g.props.plant(p)); }
  /** All damage done in streets that are not loaded now. */
  past() { return { scars: this.scars, fallen: this.fallen }; }
  private idOf(x: Structure) { const [k, i] = (x as unknown as { home: [string, number] }).home; return `${k}#${i}`; }
  private close(s: Sector) {
    const { g } = this, scars = new Set<Structure>(); for (const x of s.structures) if (x.active && x.top > 0) { const m = g.destruct.snapshot(x); if (x.top < x.spec.ny || m.panels.some((q) => q[3] !== 'intact')) { this.scars.set(this.idOf(x), m); scars.add(x); } }
    while (this.scars.size > this.maxScars) this.scars.delete(this.scars.keys().next().value!);
    const down = s.structures.filter((x) => x.top === 0); if (down.length) { let f = this.fallen.get(s.key); if (!f) this.fallen.set(s.key, (f = new Set())); for (const x of down) f.add((x as unknown as { home: [string, number] }).home[1]); }
    const mine = new Set(s.structures); for (const x of s.structures) this.whole.delete(x); for (const x of s.structures) g.destruct.release(x, scars.has(x) ? this.idOf(x) : undefined); g.city.structures = g.city.structures.filter((x) => !mine.has(x)); g.ground.take(s.ground); for (const p of s.props) if (!p.gone && !p.held) g.props.remove(p, true);
    g.render.scene.remove(s.mesh); s.mesh.geometry.dispose(); this.free.push(s.chunk); this.sectors.delete(s.key); this.skyline(s.key, true);
  }
  private touched(s: Sector) { return s.structures.some((x) => x.active && !x.spec.skeleton); }
  private blocks(now: boolean) {
    const p = this.from ?? this.g.player.pos, R = now ? Math.min(170, this.reach) : this.reach, list: [number, string, () => void, Job, number[]][] = [], away = (x: number, z: number, r: number) => Math.hypot(Math.max(0, Math.abs(p.x - x) - r), Math.max(0, Math.abs(p.z - z) - r));
    for (const c of CITIES) {
      if (!c.id) continue; const r = cityRect(c); if (p.x < r.x0 - R || p.x > r.x1 + R || p.z < r.z0 - R || p.z > r.z1 + R) continue;
      const lo = (v: number, o: number) => Math.max(0, Math.floor((v - R - o) / S)), ai = Math.min((c.i1 - c.i0) / SPAN - 1, Math.floor((p.x + R - r.x0) / S)), bi = Math.min((c.j1 - c.j0) / SPAN - 1, Math.floor((p.z + R - r.z0) / S));
      for (let a = lo(p.x, r.x0); a <= ai; a++) for (let b = lo(p.z, r.z0); b <= bi; b++) { const key = `c${c.id}:${a}:${b}`, d = away(roadAt(c.i0 + a * SPAN) + S / 2, roadAt(c.j0 + b * SPAN) + S / 2, S / 2); if (d > R || (this.sectors.has(key) && (!now || this.sectors.get(key)))) continue; list.push([d, key, () => this.ask<SectorData>('sector', [c.id, a, b], (x) => this.open(key, x, now, d), now, [roadAt(c.i0 + a * SPAN) + S / 2, roadAt(c.j0 + b * SPAN) + S / 2, -SOON, S / 2]), 'sector', [c.id, a, b]]); }
    }
    for (const s of SITES) { const key = `s${s.id}`, d = away(s.x, s.z, Math.max(s.hx, s.hz)); if (d > R + (now ? 0 : 150) || (this.sectors.has(key) && (!now || this.sectors.get(key)))) continue; list.push([d, key, () => this.ask<SectorData>('site', [s.id], (x) => this.open(key, x, now, d), now, [s.x, s.z, -SOON, Math.max(s.hx, s.hz)]), 'site', [s.id]]); }
    list.sort((a, b) => a[0] - b[0]); if (this.list) { for (const q of list) this.note(q[3], q[4]); return; } let left = 10 - this.owes('sector', 'site'); for (const [, key, go] of list) { if (!now && left-- <= 0) break; this.sectors.set(key, null); go(); }
    // What you have damaged is kept for longer, but not for ever
    const old: [number, Sector][] = []; for (const s of this.sectors.values()) if (s) { const d = away(s.x, s.z, s.r); if (d > this.reach * 1.25 + (s.key[0] === 's' ? 160 : 0)) old.push([this.touched(s) ? d : d + 1e6, s]); }
    old.sort((a, b) => b[0] - a[0]); const plain = old.filter((o) => o[0] >= 1e6).length, keep = this.keep; old.slice(0, Math.max(plain, old.length - keep)).slice(0, 2).forEach((o) => this.close(o[1]));
  }
  private country(now: boolean) {
    const p = this.from ?? this.g.player.pos, R = this.wild, gap = (v: number, a: number, s: number) => Math.max(0, a * s - v, v - (a + 1) * s), list: [number, () => void, number, number][] = [];
    for (let a = Math.floor((p.x - R) / TILE); a <= Math.floor((p.x + R) / TILE); a++) for (let b = Math.floor((p.z - R) / TILE); b <= Math.floor((p.z + R) / TILE); b++) { const key = `${a},${b}`; if (this.tiles.has(key) && (!now || this.tiles.get(key))) continue; list.push([Math.hypot(gap(p.x, a, TILE), gap(p.z, b, TILE)), () => { this.tiles.set(key, null); this.ask<PropSpawn[]>('tile', [a, b], (d) => { if (this.tiles.get(key) !== null) return; const out: Prop[] = []; const put = () => { if (this.tiles.get(key) !== null) return; this.plant(d, out); this.tiles.set(key, out); }; now ? put() : this.steps.push(put); }, now, [(a + 0.5) * TILE, (b + 0.5) * TILE, 40, TILE / 2]); }, a, b]); }
    list.sort((a, b) => a[0] - b[0]); if (this.list) { for (const q of list) this.note('tile', [q[2], q[3]]); return; } let left = 12 - this.owes('tile'); for (const [, f] of list) { if (!now && left-- <= 0) break; f(); }
    for (const [k, l] of this.tiles) if (l) { const [a, b] = k.split(',').map(Number); if (Math.hypot(gap(p.x, a, TILE), gap(p.z, b, TILE)) > R * 1.4) { this.tiles.delete(k); this.steps.push(() => { for (const q of l) if (!q.gone && !q.held) this.g.props.remove(q); }); } }
    const F = this.g.perf.tier ? 1900 : 1150; let n = 1; // distant woods
    for (let a = Math.floor((p.x - F) / WOOD); a <= Math.floor((p.x + F) / WOOD); a++) for (let b = Math.floor((p.z - F) / WOOD); b <= Math.floor((p.z + F) / WOOD); b++) { const key = `${a},${b}`; if (this.woods.has(key) || n <= 0 || this.owed > 8 || Math.hypot(gap(p.x, a, WOOD), gap(p.z, b, WOOD)) > F) continue; n--; this.woods.set(key, null); this.ask<TreeData>('wood', [a, b], (d) => this.steps.push(() => this.grow(key, d)), false, [(a + 0.5) * WOOD, (b + 0.5) * WOOD, 500, WOOD / 2]); }
    for (const [k, l] of this.woods) if (l) { const [a, b] = k.split(',').map(Number), d = Math.hypot(gap(p.x, a, WOOD), gap(p.z, b, WOOD)); for (const m of l) m.visible = d < F; if (d > F * 1.5) { for (const m of l) { this.g.render.scene.remove(m); m.dispose(); } this.woods.delete(k); } }
  }
  private grow(key: string, d: TreeData) {
    const out: InstancedMesh[] = [], m = new Matrix4(), q = new Quaternion(), s = V(), c = new Color(); for (const kind of [0, 1]) { const at: number[] = []; for (let i = 0; i < d.at.length; i += 4) if (d.at[i + 3] === kind) at.push(i); if (!at.length) continue; const im = new InstancedMesh(this.shapes[kind], this.leaves, at.length); at.forEach((i, k) => { const r = Math.abs(Math.sin(d.at[i] * 12.9 + d.at[i + 2] * 7.3)); q.setFromAxisAngle(UP, r * 6); im.setMatrixAt(k, m.compose(V(d.at[i], d.at[i + 1], d.at[i + 2]), q, s.setScalar(0.85 + r * 0.4))); im.setColorAt(k, kind ? c.setRGB(0.05 + r * 0.02, 0.1 + r * 0.05, 0.045) : c.setRGB(0.09 + r * 0.05, 0.16 + r * 0.06, 0.05)); }); im.computeBoundingSphere(); im.matrixAutoUpdate = false; this.g.render.scene.add(im); out.push(im); } this.woods.set(key, out);
  }

  /** Everything needed to stand at the player's position, at once. */
  arrive() {
    for (const [k, d] of this.ready) { const put = (a: number, b: number, h: Float32Array) => { if (!hasTile(a, b)) putTile(a, b, h); }, [job, q] = k.split(':'); if (job === 'rise') { const [a, b] = q.split(',').map(Number); put(a, b, d as Float32Array); } if (job === 'node') { const [, a, b] = q.split(',').map(Number); (d as NodeData).tiles?.forEach((h, i) => put(a * 2 + (i & 1), b * 2 + (i >> 1), h)); } } // heights first: everything else stands on them
    this.t += 0.01; this.eye.value.copy(this.g.player.pos); this.patches(true); this.g.terrain.solid(this.g.player.pos, 170, 99); this.g.ground.solid(this.g.player.pos, 170, 999); this.flush(); this.blocks(true); this.country(true); this.nearby(true); this.trip = null; this.ready.clear();
  }
  private turn = 0; readonly whole = new Map<Structure, Block>();
  /** A house is closed until somebody breaks into it: then the backs of its walls can be seen, in the very same picture. Called before every picture. */
  seal(eye: { x: number; y: number; z: number }, all: boolean) { const { g } = this; QuadMesh.sun.copy(SUN); for (const s of g.destruct.active) if (this.whole.delete(s)) g.chunks[s.chunk]?.seal(s.quad0, s.quad1 - s.quad0, false); if (all) horizon.clear(); else horizon.look(eye, this.whole.values()); }
  private shut(l: Structure[]) { for (const s of l) if (s.spec.kind === 'building' && !s.spec.skeleton && s.spec.roof !== 'deck' && !s.active && s.top > 0 && this.g.chunks[s.chunk]?.geo) { this.whole.set(s, { x: s.spec.x, z: s.spec.z, w: s.w, d: s.d, top: s.spec.y + s.top * s.spec.fh }); this.g.chunks[s.chunk].seal(s.quad0, s.quad1 - s.quad0, true); } }
  /** Which small parts are drawn follows the player, one neighbourhood a frame. */
  private nearby(all = false) { const { x, y, z } = this.g.player.eye, l = this.g.chunks; for (let i = 0; i < l.length; i++) { const q = l[(this.turn = (this.turn + 1) % l.length)]; if (q.geo && q.lod(x, y, z) && !all) return; } }
  flush() { for (const f of [...this.soon.splice(0), ...this.steps.splice(0)]) f(); }
  update(raw: number) {
    if (this.trip && (this.trip.left <= 0 || performance.now() > this.trip.until)) { const { go } = this.trip; this.trip = null; this.gentle = true; go(); this.gentle = false; }
    this.t += raw; this.tick -= raw; const { g } = this, p = g.player.pos, t0 = performance.now(), room = (g.perf.tier ? 4 : 2.2) * g.perf.stream; this.soon.shift()?.(); if (this.steps.length) do this.steps.shift()!(); while (this.steps.length && performance.now() - t0 < room);
    const fast = Math.hypot(g.player.vel.x, g.player.vel.z); g.terrain.solid(p, 150 + clamp(fast, 0, 80), 1); g.ground.solid(p, 150 + clamp(fast, 0, 80), 12); this.eye.value.copy(g.props.center); this.near.value = 210 * (g.perf.tier ? 1 : 0.72);
    this.nearby(); if (this.tick > 0) return; this.tick = 0.2; this.patches(false); this.blocks(false); this.country(false);
    if (this.bay) { const d = Math.hypot(Math.max(0, Math.abs(p.x) - 390), Math.max(0, Math.abs(p.z) - 390)), out = d > (g.perf.tier ? 900 : 520); this.bay.far.visible = out; for (const m of this.bay.full) { const b = m.geometry.boundingSphere!; m.visible = Math.abs(b.center.x) < PLATE && Math.abs(b.center.z) < PLATE ? !out : b.center.distanceTo(p) - b.radius < 1300; } }
    const at = placeAt(p.x, p.z); if (at && at !== this.place) { const fresh = !this.found.has(at.name); this.found.add(at.name); if (this.t > 3) g.bus.emit('toast', { text: at.name.toUpperCase(), sub: fresh ? `${at.sub}  ·  ${this.found.size} of ${PLACES.length} places found` : at.sub }); } this.place = at;
  }
}
