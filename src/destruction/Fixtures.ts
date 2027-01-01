import { Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V, type Mat } from '../core/util';
import type { Range } from '../render/ShardMesh';
import { L, WINDOWS } from '../render/TextureLab';
import { inside, type Shard } from 'physx-1';
import type { Panel } from './Structure';

/** One thing mounted on a wall bay: a sign, a sill, a pilaster, an awning. It hangs on the pieces of wall behind it. */
export interface Fitting {
  /** Its quads in the sector's mesh. */ q: number; n: number;
  /** What it covers, in metres on the panel, and how far it stands off. */ x0: number; y0: number; x1: number; y1: number; d0: number; d1: number;
  kind: string; sign: boolean; on: Shard[]; of: number; /** The window in front of which it hangs, if nothing else holds it. */ pane: number;
}
/** A window that is still whole in a cracked wall, and the pieces that frame it. */
export interface Pane { w: number; r: Range; on: Shard[] }

const key = (p: Panel) => p.floor * 1000 + p.side * 100 + p.bay;
const windowsOf = (p: Panel) => (p.kind === 'wall' && !p.s.spec.skeleton ? WINDOWS[p.layer] : undefined) ?? [];

/**
 * Signs, trims and panes of a wall that has begun to break. They look and stand as before for as long as the wall behind them does.
 * When that goes they come off as what they are: real pieces with the same paint, which fall and stay.
 */
export class Fixtures {
  private loose = new Set<Panel>(); private n = 0;
  constructor(private g: Game, private trimOff: (p: Panel, burst: boolean) => void, private tear: (p: Panel, s: Shard, v: Vector3) => void, private done: (p: Panel) => void) {}

  private at(p: Panel, x: number, y: number) { return p.shards?.find((s) => s.alive && !s.gone && inside(s.pts, x, y)); }
  /** Looks up what is mounted on a panel and what holds it. */
  private build(p: Panel): Fitting[] {
    if (p.fittings) return p.fittings; const out: Fitting[] = (p.fittings = []); if (p.kind !== 'wall') return out;
    const m = this.g.chunks[p.s.chunk], f = p.s.fine.get(key(p)), t = p.s.trims.get(key(p)), wins = windowsOf(p), P = V();
    const add = (q: number, n: number, kind: string) => {
      const z = m.corners(q).p; if (z.every((k) => !k)) return; // it has come off before
      const o: Fitting = { q, n, x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9, d0: 1e9, d1: -1e9, kind, sign: false, on: [], of: 0, pane: -1 };
      for (let i = q; i < q + n; i++) { const c = m.corners(i); if (c.layer === L.SIGN) o.sign = true; for (let k = 0; k < 12; k += 3) { P.set(c.p[k], c.p[k + 1], c.p[k + 2]).sub(p.o); const x = P.dot(p.u), y = P.dot(p.v), d = P.dot(p.n); o.x0 = Math.min(o.x0, x); o.x1 = Math.max(o.x1, x); o.y0 = Math.min(o.y0, y); o.y1 = Math.max(o.y1, y); o.d0 = Math.min(o.d0, d); o.d1 = Math.max(o.d1, d); } }
      const a = Math.max(0.03, Math.min(p.w - 0.1, o.x0)), b = Math.min(p.w - 0.03, Math.max(0.1, o.x1)), c = Math.max(0.03, Math.min(p.h - 0.1, o.y0)), d = Math.min(p.h - 0.03, Math.max(0.1, o.y1));
      for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) { const x = a + ((i + 0.5) / 4) * (b - a), y = c + ((j + 0.5) / 3) * (d - c), w = wins.findIndex((w) => x > w[0] * p.w && x < w[2] * p.w && y > w[1] * p.h && y < w[3] * p.h); if (w >= 0) { o.pane = w; continue; } o.of++; const s = this.at(p, x, y); if (s) o.on.push(s); }
      if ((p.layer === L.SHOP_A || p.layer === L.SHOP_B || p.layer === L.SHOP_C) && o.y0 > p.h * 0.6 && o.x1 - o.x0 > p.w * 0.6 && o.y1 - o.y0 > 0.3) o.sign = true; // without lettering, but it covers the painted one all the same
      out.push(o);
    };
    if (f !== undefined) { const [q0, n] = m.run(f); let from = q0; for (let i = q0 + 1; i <= q0 + n; i++) if (i === q0 + n || m.starts(i)) { add(from, i - from, ''); from = i; } }
    if (t && t.kind !== 'bay') add(t.q, t.n, t.kind);
    return out;
  }
  /** The wall has been divided into pieces. What they no longer carry comes off; quiet: it did so long ago. */
  mount(p: Panel, quiet = false) { p.fittings = undefined; this.build(p); this.glaze(p); if (quiet) this.check(p, true); else this.loose.add(p); }
  /** A piece of this panel has left its place. */
  shaken(p: Panel) { if (p.fittings?.length || p.panes?.length) this.loose.add(p); }

  // ------------------------------------------------------------------ panes
  /** Puts back the glass of every window whose frame is whole. */
  private glaze(p: Panel) {
    this.unglaze(p); const wins = windowsOf(p), list: Pane[] = [], sm = this.g.shards; if (!p.shards) return;
    for (let w = 0; w < wins.length; w++) {
      if (p.broken && p.broken & (1 << w)) continue; const [x0, y0, x1, y1] = wins[w].map((k, i) => k * (i % 2 ? p.h : p.w)), on: Shard[] = []; let whole = true;
      for (let i = 0; i < 6 && whole; i++) { const k = (i + 0.5) / 6, x = x0 + (x1 - x0) * k, y = y0 + (y1 - y0) * k; for (const [a, b] of [[x, y0 - 0.06], [x, y1 + 0.06], [x0 - 0.06, y], [x1 + 0.06, y]]) { if (a < 0.02 || b < 0.02 || a > p.w - 0.02 || b > p.h - 0.02) continue; const s = this.at(p, a, b); if (!s) { whole = false; break; } if (!on.includes(s)) on.push(s); } }
      if (!whole) continue; const r = sm.begin(6); if (!r) continue; const kx = p.uvw / p.w, ky = p.uvh / p.h;
      sm.quad(p.o.clone().addScaledVector(p.u, x0).addScaledVector(p.v, y0).addScaledVector(p.n, -0.004), p.u.clone().multiplyScalar(x1 - x0), p.v.clone().multiplyScalar(y1 - y0), p.n, [x0 * kx, y0 * ky, x1 * kx, y1 * ky], p.layer, p.s.spec.tint, p.rnd, p.wound << 11, 1); list.push({ w, r, on });
    }
    p.panes = list.length ? list : undefined;
  }
  private unglaze(p: Panel) { for (const o of p.panes ?? []) this.g.shards.free(o.r); p.panes = undefined; }
  private crash(p: Panel, w: number) {
    const k = windowsOf(p)[w], c = p.o.clone().addScaledVector(p.u, ((k[0] + k[2]) / 2) * p.w).addScaledVector(p.v, ((k[1] + k[3]) / 2) * p.h); p.broken = (p.broken ?? 0) | (1 << w);
    this.g.fx.glass(c, p.u, p.v, p.n, (k[2] - k[0]) * p.w, (k[3] - k[1]) * p.h); this.g.bus.emit('glass', { p: c, size: (k[2] - k[0]) * p.w }); this.done(p);
  }
  /** Breaks the panes within r of a point on the panel. */
  smash(p: Panel, x = 0, y = 0, r = 1e9) {
    if (!p.panes) return; p.panes = p.panes.filter((o) => { const [a, b, c, d] = windowsOf(p)[o.w], dx = Math.max(a * p.w - x, 0, x - c * p.w), dy = Math.max(b * p.h - y, 0, y - d * p.h); if (Math.hypot(dx, dy) > r) return true; this.g.shards.free(o.r); this.crash(p, o.w); return false; }); if (!p.panes.length) p.panes = undefined; this.shaken(p);
  }
  /** Remembers which windows a blow reaches before the wall is divided, and lets them go. */
  struck(p: Panel, x: number, y: number, r: number) { windowsOf(p).forEach(([a, b, c, d], w) => { if (!((p.broken ?? 0) & (1 << w)) && Math.hypot(Math.max(a * p.w - x, 0, x - c * p.w), Math.max(b * p.h - y, 0, y - d * p.h)) <= r) this.crash(p, w); }); }
  /** Windows that were whole before somebody else's damage came in, and are not any more. */
  lost(p: Panel, had: number[]) { for (const w of had) if (windowsOf(p)[w] && !p.panes?.some((o) => o.w === w)) this.crash(p, w); }
  glass(p: Panel, x: number, y: number) { return !!p.panes?.some((o) => { const [a, b, c, d] = windowsOf(p)[o.w]; return x > a * p.w && x < c * p.w && y > b * p.h && y < d * p.h; }); }
  forget(p: Panel) { this.unglaze(p); this.loose.delete(p); p.fittings = undefined; }
  wound(p: Panel, w: number) { for (const o of p.panes ?? []) this.g.shards.wound(o.r, w); }

  // ------------------------------------------------------------------ coming off
  update() { this.n = 0; for (const p of this.loose) { this.loose.delete(p); this.check(p, false); } }
  private check(p: Panel, quiet: boolean) {
    if (p.panes?.some((o) => o.on.some((s) => s.gone))) { p.panes = p.panes.filter((o) => { if (!o.on.some((s) => s.gone)) return true; this.g.shards.free(o.r); this.crash(p, o.w); return false; }); if (!p.panes.length) p.panes = undefined; }
    const F = p.fittings; if (!F) return;
    for (let i = F.length - 1; i >= 0; i--) { const o = F[i], k = o.of ? o.on.filter((s) => !s.gone).length / o.of : o.pane >= 0 && p.panes?.some((q) => q.w === o.pane) ? 1 : 0; if (k >= 0.4) continue; F.splice(i, 1); this.off(p, o, quiet ? null : p.n.clone().multiplyScalar(0.5 + Math.random())); }
  }
  /** Everything on the panel goes at once: it has burst, or it has become part of something else. */
  clear(p: Panel, v: Vector3 | null) {
    if (p.kind !== 'wall') return; if (v) this.smash(p); this.loose.delete(p); this.unglaze(p); const k = key(p), f = p.s.fine.get(k); if (v) for (const o of this.build(p)) this.off(p, o, v.clone().add(V((Math.random() - 0.5) * 1.5, Math.random(), (Math.random() - 0.5) * 1.5)));
    if (f !== undefined) { this.g.chunks[p.s.chunk].drop(f); p.s.fine.delete(k); } p.fittings = []; this.trimOff(p, !!v);
  }
  private off(p: Panel, o: Fitting, v: Vector3 | null) {
    if (o.kind && o.kind !== 'awning') { this.trimOff(p, !!v); return; } const { g } = this, m = g.chunks[p.s.chunk], sm = g.shards, w = o.x1 - o.x0, h = o.y1 - o.y0, t = Math.max(0.03, o.d1 - o.d0), flat = !!o.kind;
    const c = p.o.clone().addScaledVector(p.u, (o.x0 + o.x1) / 2).addScaledVector(p.v, (o.y0 + o.y1) / 2).addScaledVector(p.n, (o.d0 + o.d1) / 2), slot = v && this.n++ < (g.perf.tier ? 40 : 14) && sm.slotsLeft > 200 ? sm.takeSlot() : -1, count = o.n * 6 + (flat ? 0 : 6); let r: Range | null = null;
    if (slot >= 0) { g.destruct.makeRoom(count); r = sm.begin(count); if (!r) sm.freeSlot(slot); }
    if (r) { // the same quads, now round a middle of their own, and a back, which nobody could see while it hung on the wall
      for (let q = o.q; q < o.q + o.n; q++) m.each(q, (x, y, z, a, b, d, s, u, l, C, rnd, glass) => sm.vert(x - c.x, y - c.y, z - c.z, a, b, d, s, u, l, C, rnd, slot | (16 << 11), glass));
      if (!flat) sm.quad(p.o.clone().addScaledVector(p.u, o.x1).addScaledVector(p.v, o.y0).addScaledVector(p.n, o.d0).sub(c), p.u.clone().multiplyScalar(-w), p.v.clone().multiplyScalar(h), p.n.clone().negate(), [0, 0, w / 4, h / 4], o.sign ? L.STEEL : L.RUBBLE, [0.5, 0.5, 0.5], 0, slot);
      const j = () => (Math.random() - 0.5) * 3; g.destruct.loose.add(c, v!, { x: j() + p.u.x, y: j() * 0.4, z: j() + p.u.z }, flat ? p.v : p.n, flat ? 0.05 : t / 2, Math.max(0.02, w * (flat ? t : h)), { range: r, slot }); sm.setBody(slot, c, { x: 0, y: 0, z: 0, w: 1 });
    } else if (v) g.fx.chips(c, v, 2, 0.14, p.s.spec.material as Mat, w * 0.6);
    m.erase(o.q, o.n); if (o.kind) { p.s.trims.delete(key(p)); return; }
    if (o.sign && v && p.shards) for (const s of p.shards) if (s.alive && s.cx > o.x0 && s.cx < o.x1 && s.cy > o.y0 && s.cy < o.y1) this.tear(p, s, v); // it takes what is left of its backing along
  }
}
