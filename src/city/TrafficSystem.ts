import { Quaternion, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { UP, V, clamp, damp } from '../core/util';
import type { Prop } from './PropSystem';
import { HALF, LANE, PITCH, ROAD, roadAt } from './CityGenerator';
import { CITIES, ROADS, cityRect, desertAt, nodeCity, plateAt, surface } from '../world/Atlas';

const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const; // north, east, south, west
export interface Car { prop: Prop; i: number; j: number; d: number; next: number; s: number; turn: boolean; v: number; max: number; panic: number; service: boolean; target: Vector3 | null; parked: number; highway: number; hz: number; /** A stretch of country road, and which way along it. */ way: Way | null; stuck: number; vel: Vector3 }

interface Way { ax: number; az: number; bx: number; bz: number; len: number; dir: number }
const WAYS = ROADS.flatMap((r) => r.slice(1).map(([bx, , bz_], k) => ({ ax: r[k][0], az: r[k][1], bx, bz: r[k + 1][1], len: Math.hypot(bx - r[k][0], r[k + 1][1] - r[k][1]), z: bz_ })));
/** Two crossings are joined when both belong to the same city. */
const joined = (i: number, j: number, a: number, b: number) => { const c = nodeCity(i, j); return !!c && nodeCity(a, b) === c; };
/** Traffic keeps right, queues, obeys lights and panics. Hit a car and it becomes a loose physics object. */
export class TrafficSystem {
  readonly cars: Car[] = []; private time = 0; private spawnT = 0; private calls: { p: Vector3; t: number }[] = [];
  constructor(private g: Game) {
    g.bus.on('collapse', (e) => this.call(e.p)); g.bus.on('explosion', (e) => this.call(e.p));
    g.bus.on('shock', (e) => { for (const c of this.cars) if (c.prop.pos.distanceTo(e.p) < 30 + e.power * 4) c.panic = 6; });
  }
  private call(p: Vector3) { if (this.calls.length < 1 && this.cars.filter((c) => c.service).length < 3) this.calls.push({ p: p.clone(), t: 5 }); }
  private still: Prop[] = [];
  /** true when north-south traffic may go. */
  green(d: number) { const ph = this.time % 22; return d % 2 === 0 ? ph < 9.5 : ph > 11 && ph < 20.5; }

  private point(c: Car, out: Vector3): Quaternion {
    const [hx, hz] = DIRS[c.d], r = ROAD / 2, L = PITCH - ROAD, ax = roadAt(c.i) - hz * LANE, az = roadAt(c.j) + hx * LANE;
    if (c.s <= L) { out.set(ax + hx * (r + c.s), 0, az + hz * (r + c.s)); return new Quaternion().setFromAxisAngle(UP, Math.atan2(-hx, -hz)); }
    // Curve through the crossing
    const [nx, nz] = DIRS[c.next], bi = c.i + hx, bj = c.j + hz, k = clamp((c.s - L) / ROAD, 0, 1);
    const A = V(ax + hx * (r + L), 0, az + hz * (r + L)), B = V(roadAt(bi) - nz * LANE + nx * r, 0, roadAt(bj) + nx * LANE + nz * r);
    const C = c.next === c.d ? A.clone().add(B).multiplyScalar(0.5) : V(hx ? B.x : A.x, 0, hx ? A.z : B.z), u = 1 - k;
    out.set(u * u * A.x + 2 * u * k * C.x + k * k * B.x, 0, u * u * A.z + 2 * u * k * C.z + k * k * B.z);
    const tx = u * (C.x - A.x) + k * (B.x - C.x), tz = u * (C.z - A.z) + k * (B.z - C.z);
    return new Quaternion().setFromAxisAngle(UP, Math.atan2(-tx, -tz));
  }
  private choose(c: Car) {
    const [hx, hz] = DIRS[c.d], i = c.i + hx, j = c.j + hz, opts = [c.d, c.d, (c.d + 1) % 4, (c.d + 3) % 4].filter((d) => { const a = i + DIRS[d][0], b = j + DIRS[d][1]; return joined(i, j, a, b); });
    if (c.target) return opts.sort((a, b) => Math.hypot(roadAt(i + DIRS[a][0]) - c.target!.x, roadAt(j + DIRS[a][1]) - c.target!.z) - Math.hypot(roadAt(i + DIRS[b][0]) - c.target!.x, roadAt(j + DIRS[b][1]) - c.target!.z))[0] ?? (c.d + 1) % 4;
    return opts[Math.floor(Math.random() * opts.length)] ?? (c.d + 2) % 4;
  }
  spawn(name: string, i: number, j: number, d: number, s: number, service = false): Car | null {
    const a = i + DIRS[d][0], b = j + DIRS[d][1]; if (!joined(i, j, a, b)) return null;
    const c: Car = { prop: null as any, i, j, d, next: d, s, turn: false, v: 8, max: service ? 19 : 9 + Math.random() * 4, panic: 0, service, target: null, parked: 0, highway: 0, hz: 0, way: null, stuck: 0, vel: V() };
    const p = V(), q = this.point(c, p); if (this.cars.some((o) => o.prop.pos.distanceTo(p) < 11)) return null;
    c.prop = this.g.props.spawn(name, p.x, 0, p.z, 0, Math.floor(Math.random() * 12)); c.prop.driven = true; c.prop.quat.copy(q); this.cars.push(c); c.next = this.choose(c); return c;
  }
  private spawnHighway(dir: number, P: Vector3) {
    const c0 = plateAt(P.x, P.z); if (!c0 || c0.hw === undefined) return; const e = cityRect(c0, -5), x = clamp(P.x + (Math.random() < 0.5 ? -1 : 1) * (90 + Math.random() * 90), e.x0, e.x1), z = roadAt(c0.hw); if (Math.abs(z - P.z) > 260 || !this.g.highwayAt(x, z)) return;
    if (this.cars.some((c) => c.highway === dir && c.hz === z && Math.abs(c.prop.pos.x - x) < 14)) return;
    const c = this.make(20 + Math.random() * 6, 21); c.highway = dir; c.hz = z;
    c.prop = this.g.props.spawn(['sedan', 'suv', 'van', 'truck', 'sedan'][Math.floor(Math.random() * 5)], x, 8.62, z + dir * 3.2, dir > 0 ? -Math.PI / 2 : Math.PI / 2, Math.floor(Math.random() * 12)); c.prop.driven = true; this.cars.push(c);
  }
  private make(max: number, v: number): Car { return { prop: null as any, i: 0, j: 0, d: 0, next: 0, s: 0, turn: false, v, max, panic: 0, service: false, target: null, parked: 0, highway: 0, hz: 0, way: null, stuck: 0, vel: V() }; }
  /** Somebody on a country road, just out of sight. */
  private spawnCountry(P: Vector3) {
    const w = WAYS[Math.floor(Math.random() * WAYS.length)], ux = (w.bx - w.ax) / w.len, uz = (w.bz - w.az) / w.len, t = (P.x - w.ax) * ux + (P.z - w.az) * uz, s = t + (Math.random() < 0.5 ? -1 : 1) * (120 + Math.random() * 160); if (s < 8 || s > w.len - 8 || Math.abs((P.x - w.ax) * uz - (P.z - w.az) * ux) > 200) return false;
    const c = this.make(17 + Math.random() * 7, 16); c.way = { ...w, dir: Math.random() < 0.5 ? 1 : -1 }; c.s = s; const at = V(), q = this.along(c, at); if (this.cars.some((o) => o.prop.pos.distanceTo(at) < 16)) return true;
    c.prop = this.g.props.spawn(desertAt(at.x, at.z) > 0.5 ? ['pickup', 'truck', 'suv', 'jeep'][Math.floor(Math.random() * 4)] : ['sedan', 'suv', 'pickup', 'van', 'truck', 'bus'][Math.floor(Math.random() * 6)], at.x, at.y, at.z, 0, Math.floor(Math.random() * 12)); c.prop.driven = true; c.prop.quat.copy(q); this.cars.push(c); return true;
  }
  private along(c: Car, out: Vector3): Quaternion {
    const w = c.way!, ux = ((w.bx - w.ax) / w.len) * w.dir, uz = ((w.bz - w.az) / w.len) * w.dir, x = w.ax + ux * w.dir * c.s - uz * LANE, z = w.az + uz * w.dir * c.s + ux * LANE, y = surface(x, z), rise = (surface(x + ux * 4, z + uz * 4) - surface(x - ux * 4, z - uz * 4)) / 8;
    out.set(x, y + 0.11, z); return new Quaternion().setFromAxisAngle(UP, Math.atan2(-ux, -uz)).multiply(new Quaternion().setFromAxisAngle(V(1, 0, 0), Math.atan(rise)));
  }
  /** The car has run into the player: it knocks an ordinary man over and folds itself around anyone stronger. True when it stops being traffic. */
  private strike(c: Car, f: Vector3, side: Vector3, half: number) {
    const { player: P, scaling: s, props } = this.g, p = c.prop, x = P.pos.x - p.pos.x, z = P.pos.z - p.pos.z, a = x * f.x + z * f.z; if (a < 0 || a > half + s.radius + 0.15 || Math.abs(x * side.x + z * side.z) > p.type.half[0] + s.radius * 0.7) return false;
    const foot = p.pos.y - p.type.cy; if (P.pos.y > foot + p.type.half[1] * 1.6 || P.pos.y + s.height < foot || P.downed > 0) return false;
    if (s.power < 0.5) { P.hurt(c.v * 2.4, f.clone()); P.vel.addScaledVector(f, c.v * 0.7).setY(3.2); c.v *= 0.25; return false; }
    if (P.vel.dot(f) > c.v * 0.7) return false; // running along with it is no crash
    const at = p.pos.clone().addScaledVector(f, half); props.hit(p, at, f.clone().negate(), 0.5 * p.type.mass * c.v * c.v * 1.5, true, false); this.g.haptics.pulse('both', 0.8, 120); return !p.driven;
  }
  speedOf(p: Prop) { return this.cars.find((c) => c.prop === p)?.vel ?? null; }
  /** Hands a car over to the physics engine; returns its current velocity. */
  release(p: Prop): Vector3 | null { const k = this.cars.findIndex((c) => c.prop === p); if (k < 0) return null; return this.cars.splice(k, 1)[0].vel.clone(); }

  update(dt: number) {
    this.time += dt; this.spawnT -= dt;
    const P = this.g.player.pos;
    if (this.spawnT <= 0) {
      this.spawnT = 0.25; const max = this.g.perf.cars * (this.g.coop.near(170) ? 0.5 : 1), hw = this.cars.filter((c) => c.highway).length;
      if (hw < max * 0.24) this.spawnHighway(Math.random() < 0.5 ? 1 : -1, P);
      if (this.cars.filter((c) => c.way).length < max * (plateAt(P.x, P.z) ? 0.2 : 0.5)) for (let k = 0; k < 24; k++) if (this.spawnCountry(P)) break;
      if (this.cars.length - hw < max * 0.76) for (let k = 0; k < 4; k++) { const i = Math.round((P.x + HALF) / PITCH) + Math.floor(Math.random() * 7) - 3, j = Math.round((P.z + HALF) / PITCH) + Math.floor(Math.random() * 7) - 3; if (!nodeCity(i, j)) continue; const s = Math.random() * 30, at = V(roadAt(i), 0, roadAt(j)); if (at.distanceTo(P) < (this.time < 2 ? 25 : 70)) continue; this.spawn(['sedan', 'sedan', 'suv', 'van', 'pickup', 'sedan', 'truck', 'bus'][Math.floor(Math.random() * 8)], i, j, Math.floor(Math.random() * 4), s); }
      for (let k = this.cars.length - 1; k >= 0; k--) { const c = this.cars[k]; if (c.prop.pos.distanceTo(P) > (c.way ? 340 : 230) || (c.stuck > 25 && c.prop.pos.distanceTo(P) > 60)) { this.cars.splice(k, 1); this.g.props.remove(c.prop); } }
    }
    for (const c of [...this.calls]) { c.t -= dt; if (c.t > 0) continue; this.calls.splice(this.calls.indexOf(c), 1); const ti = Math.round((c.p.x + HALF) / PITCH), tj = Math.round((c.p.z + HALF) / PITCH); ['police', 'firetruck', 'ambulance'].forEach((n, k) => { const e = plateAt(c.p.x, c.p.z); if (!e) return; const i = clamp(ti + (tj % 2 ? 3 : -3), e.i0, e.i1), j = clamp(tj + k - 1, e.j0, e.j1), car = this.spawn(n, i, j, i > ti ? 3 : 1, 10, true); if (car) car.target = c.p.clone(); }); }
    const at = V(), ps = this.g.scaling, still = this.still; still.length = 0; for (const o of this.g.props.live) if (o.type.vehicle && (!o.driven || o.ghost)) still.push(o); // once for all the cars: after a clap hundreds of things are awake
    for (const c of [...this.cars]) {
      const p = c.prop; if (p.gone || !p.driven) { const k = this.cars.indexOf(c); if (k >= 0) this.cars.splice(k, 1); continue; }
      c.panic = Math.max(0, c.panic - dt);
      const f = V(0, 0, -1).applyQuaternion(p.quat), side = V(-f.z, 0, f.x), half = p.type.half[2]; let lim = c.max * (c.panic > 0 ? 1.7 : 1);
      const block = (q: Vector3, m: number, w: number) => { const x = q.x - p.pos.x, z = q.z - p.pos.z, a = x * f.x + z * f.z - half - m; if (Math.abs(q.y - p.pos.y) < 3.5 && a > -half * 2 && a < 16 && x * f.x + z * f.z > 0 && Math.abs(x * side.x + z * side.z) < w) lim = Math.min(lim, Math.max(0, (a - 2.2) * 1.3)); };
      for (const o of this.cars) if (o !== c && Math.abs(o.prop.pos.x - p.pos.x) < 24 && Math.abs(o.prop.pos.z - p.pos.z) < 24) block(o.prop.pos, o.prop.type.half[2], 1.9);
      if (!c.panic) { block(P, ps.radius, 1.7); if (this.g.coop.on) block(this.g.coop.friend.pos, this.g.coop.friend.scaling.radius, 1.7); }
      let heap = false; for (const m of this.g.ground.mounds) if (Math.abs(m.x - p.pos.x) < 20 && Math.abs(m.z - p.pos.z) < 20) { const was = lim; block(V(m.x, p.pos.y, m.z), m.r * 0.8, 1 + m.r * 0.8); heap ||= lim < was; }
      for (const o of still) if (o !== p && Math.abs(o.pos.x - p.pos.x) < 18 && Math.abs(o.pos.z - p.pos.z) < 18) block(o.pos, 1.5, 1.75);
      if (c.highway) {
        const span = this.g.highwayAt(p.pos.x + f.x * (half + 0.5), c.hz); if (!span || span.top === 0) { this.g.props.loosen(p); continue; }
        c.v += clamp(lim - c.v, -16 * dt, 5 * dt); at.copy(p.pos).addScaledVector(f, c.v * dt); { const e = CITIES.find((q) => q.hw !== undefined && roadAt(q.hw) === c.hz)!, r = cityRect(e, -3); if (at.x < r.x0 || at.x > r.x1) { this.cars.splice(this.cars.indexOf(c), 1); this.g.props.remove(p); continue; } }
        c.vel.copy(f).multiplyScalar(c.v); p.pos.copy(at);
      } else if (c.way) {
        c.v += clamp(lim - c.v, -14 * dt, 4 * dt); c.stuck = c.v < 0.2 ? c.stuck + dt : 0; c.s += c.v * dt * c.way.dir; if (c.s < 6 || c.s > c.way.len - 6) { this.cars.splice(this.cars.indexOf(c), 1); this.g.props.remove(p); continue; }
        const q = this.along(c, at); at.y += p.type.cy; p.quat.slerp(q, damp(10, dt)); c.vel.copy(f).multiplyScalar(c.v); p.pos.copy(at);
      } else {
        const L = PITCH - ROAD;
        if (!c.panic && !c.service && c.s < L - half - 2.5 && c.s > L - 22 && !this.green(c.d)) lim = Math.min(lim, Math.max(0, (L - half - 3.4 - c.s) * 1.2));
        if (c.s > L - 4 && c.next !== c.d) lim = Math.min(lim, 7.5);
        if (c.service && c.target && Math.hypot(p.pos.x - c.target.x, p.pos.z - c.target.z) < 34) { lim = 0; c.parked += dt; if (c.parked > 45) { c.target = null; c.service = false; } }
        c.v += clamp(lim - c.v, -14 * dt, 5.5 * dt); c.stuck = c.v < 0.2 && !c.parked ? c.stuck + dt : 0; c.s += c.v * dt;
        if (c.s >= PITCH) { c.s -= PITCH; c.i += DIRS[c.d][0]; c.j += DIRS[c.d][1]; c.d = c.next; c.next = this.choose(c); }
        const q = this.point(c, at); at.y = p.type.cy; p.quat.slerp(q, damp(14, dt)); c.vel.copy(f).multiplyScalar(c.v); p.pos.copy(at);
        // Running people over is possible, but they get knocked aside rather than ignored
        if (c.v > 3) for (const n of this.g.combat.npcs) if (!n.down && Math.abs(n.pos.x - p.pos.x) < 6 && Math.abs(n.pos.z - p.pos.z) < 6) { const x = n.pos.x - p.pos.x, z = n.pos.z - p.pos.z; if (Math.abs(x * side.x + z * side.z) < 1.2 && Math.abs(x * f.x + z * f.z) < half + 0.4) this.g.combat.struck(n, f, c.v * 0.7, n.pos.clone(), false); }
      }
      if (heap && c.stuck > 5 && !c.service) { this.g.props.bail(p); this.g.props.loosen(p); continue; } // the street is gone under rubble
      if (c.v > 3 && this.strike(c, f, side, half)) continue;
      if (c.panic > 0 && c.stuck > 1.4 && !c.service && Math.random() < dt * 0.6 && p.pos.distanceTo(P) < 70) { this.g.props.bail(p); this.g.props.loosen(p); continue; } // blocked in: they leave the car and run
      if (p.body) { p.body.setNextKinematicTranslation(p.pos); p.body.setNextKinematicRotation(p.quat); }
      this.g.props.relocate(p);
    }
  }
}
