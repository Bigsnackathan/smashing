import type { Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V } from '../core/util';
import type { Panel, PanelState, Structure } from '../destruction/Structure';
import type { Shard } from 'physx-1';

const RANK: PanelState[] = ['intact', 'glassless', 'fractured', 'gone'];
/** One panel: storey, side (4 is the floor above it), bay, state, paint, share left, and the outline of each piece still in place. */
type Bit = [l: number, k: number, i: number, state: number, wound: number, frac?: number, pieces?: number[][]];
export interface Ruin { t: 'ruin'; id: string; top: number; roof: boolean; p: Bit[]; old?: boolean }
const spot = (l: number, k: number, i: number) => (l * 5 + k) * 1000 + i, r2 = (v: number) => Math.round(v * 100) / 100, mix = (state: number, wound: number, frac: number) => state | (wound << 2) | ((state === 2 ? Math.round(frac * 200) : 0) << 8), code = (p: Panel) => mix(RANK.indexOf(p.state), p.wound, p.frac);

/**
 * Keeps the buildings of two players the same. Damage only ever grows, so each side sends what it has broken and both
 * keep the worse of the two: in whatever order the news arrives, they end up with the same ruins.
 */
export class Ruins {
  private known = new Map<string, Map<number, number>>(); private tops = new Map<string, number>(); private later = new Map<string, Ruin[]>(); private names: Map<string, Structure> | null = null; private of: unknown = null; private size = 0; private due: { s: Structure; top: number; t: number }[] = [];
  /** Buildings whose state the other side has to hear about. */
  readonly touched = new Set<Structure>(); private past = new Set<Structure>();
  constructor(private g: Game, private say: (m: object) => void) {}

  id(s: Structure): string { const h = (s as unknown as { home?: [string, number] }).home; return h ? `${h[0]}#${h[1]}` : ''; }
  find(id: string): Structure | undefined { const l = this.g.city.structures; if (!this.names || this.of !== l || this.size !== l.length) { this.names = new Map(l.map((s) => [this.id(s), s])); this.of = l; this.size = l.length; } return this.names.get(id); }

  private *panels(s: Structure): Generator<[number, Panel, number, number, number]> {
    for (let l = 0; l < s.top; l++) for (let k = 0; k < 4; k++) { const row = s.walls[l]?.[k]; if (row) for (let i = 0; i < row.length; i++) yield [spot(l, k, i), row[i], l, k, i]; }
    for (let l = 1; l <= s.top; l++) { const sl = s.slabs[l]; if (sl?.split) for (let i = 0; i < sl.panels.length; i++) yield [spot(l, 4, i), sl.panels[i], l, 4, i]; }
  }
  /** What is different from the last time the two sides spoke about this building. */
  private news(s: Structure, id: string, max: number): { m: Ruin | null; more: boolean } {
    let seen = this.known.get(id); if (!seen) this.known.set(id, (seen = new Map())); const p: Bit[] = []; let room = max, more = false;
    for (const [key, q, l, k, i] of this.panels(s)) {
      if (q.state === 'intact' && !q.wound) continue; const c = code(q); if (seen.get(key) === c) continue; if (room <= 0) { more = true; break; } seen.set(key, c);
      const b: Bit = [l, k, i, RANK.indexOf(q.state), q.wound]; if (q.state === 'fractured') { b.push(Math.round(q.frac * 1000) / 1000, (q.shards ?? []).filter((x) => x.alive).map((x) => [r2(x.cx), r2(x.cy), r2(x.area), ...x.pts.map(r2)])); room -= 3; } room--; p.push(b);
    }
    const top = s.failing > 0 ? (this.tops.get(id) ?? s.spec.ny) : s.top, low = top < (this.tops.get(id) ?? s.spec.ny); if (low) this.tops.set(id, top);
    return { m: p.length || low ? { t: 'ruin', id, top: this.tops.get(id) ?? s.spec.ny, roof: s.roofGone, p } : null, more };
  }
  /** Sends what has changed, a few buildings at a time. */
  flush() { let n = 6; for (const s of this.touched) { if (n-- <= 0) return; const id = this.id(s); if (!id || !s.active) { this.touched.delete(s); continue; } const { m, more } = this.news(s, id, 60); if (!more) this.touched.delete(s); if (m) this.say(this.past.has(s) ? { ...m, old: true } : m); if (!more) this.past.delete(s); } }
  /** Everything that is broken here, for somebody who has just arrived. */
  all() {
    this.known.clear(); this.tops.clear(); for (const s of this.g.destruct.active) if (!s.spec.skeleton && this.id(s)) { this.touched.add(s); this.past.add(s); }
    for (const s of this.g.city.structures) if (s.top < s.spec.ny) { const id = this.id(s); if (id && !s.active) this.say({ t: 'ruin', id, top: s.top, roof: true, p: [], old: true }); }
    const { scars, fallen } = this.g.world.past(); for (const [id, m] of scars) this.say({ t: 'ruin', id, top: m.top, roof: m.roofGone, old: true, p: m.panels.map(([l, k, i, st, w, f, sh]): Bit => st === 'fractured' ? [l, k, i, 2, w, f, (sh ?? []).map((x) => [r2(x.cx), r2(x.cy), r2(x.area), ...x.pts.map(r2)])] : [l, k, i, RANK.indexOf(st), w]) }); for (const [key, set] of fallen) for (const i of set) this.say({ t: 'ruin', id: `${key}#${i}`, top: 0, roof: true, p: [], old: true });
  }

  /** News from the other side. */
  hear(m: Ruin) {
    const s = this.find(m.id); if (!s) { const l = this.later.get(m.id); if (l) l.push(m); else this.later.set(m.id, [m]); if (this.later.size > 400) this.later.delete(this.later.keys().next().value!); return; }
    this.apply(s, m);
  }
  /** A building has come into the world here: what was said about it in the meantime counts now. */
  loaded(s: Structure) { const id = this.id(s), l = this.later.get(id); if (!l) return; this.later.delete(id); for (const m of l) this.apply(s, { ...m, old: true }); }
  private apply(s: Structure, m: Ruin) {
    const { destruct, structural } = this.g; if (s.top <= 0) return; let seen = this.known.get(m.id); if (!seen) this.known.set(m.id, (seen = new Map())); destruct.activate(s); this.tops.set(m.id, Math.min(this.tops.get(m.id) ?? s.spec.ny, m.top));
    if (m.top < s.top) { if (m.old) { structural.cut(s, m.top); if (m.top <= 0) return; } else this.due.push({ s, top: m.top, t: 4 }); } // it is on its way down here as well
    for (const [l, k, i, st, wound, frac = 0, pieces] of m.p) {
      if (k === 4) { if (l > s.top || !s.slabs[l] || (!s.slabs[l].split && st === 0)) continue; destruct.splitSlab(s, l); } const p = k === 4 ? s.slabs[l].panels[i] : s.walls[l]?.[k]?.[i]; if (!p) continue; const key = spot(l, k, i), mine = RANK.indexOf(p.state);
      if (p.state === 'gone' && st < 3) continue; // ours is worse, and they will hear of it
      if (st > mine || (st === 2 && mine === 2 && frac < p.frac - 0.004)) destruct.adopt(p, RANK[st], wound, frac, pieces ? pieces.map(([cx, cy, area, ...pts]) => ({ cx, cy, area, pts, anchored: true, nb: [], alive: true, start: 0, count: 0 }) as Shard) : null); else destruct.mark(p, wound & 3, (wound >> 2) & 3, !!(wound & 16));
      if (RANK.indexOf(p.state) === st && (st !== 2 || Math.abs(p.frac - frac) < 0.004)) seen.set(key, mix(st, p.wound, frac));
    }
    if (m.old && m.roof && !s.roofGone) destruct.dropRoof(s, true);
  }
  /** The other side's building has begun to fall: this one goes the same way at the same moment. */
  fall(id: string, f: number, lean: Vector3) { const s = this.find(id); if (!s || s.top <= f || s.failing > 0) return; this.g.destruct.activate(s); this.g.structural.follow(s, f, lean); }
  update(raw: number) { for (let i = this.due.length - 1; i >= 0; i--) { const d = this.due[i]; if (d.s.failing > 0) continue; if ((d.t -= raw) > 0 && d.s.top > d.top) continue; this.due.splice(i, 1); if (d.s.top > d.top) { this.g.structural.cut(d.s, d.top); this.g.fx.cloud(V(d.s.spec.x, d.s.spec.y, d.s.spec.z), Math.max(d.s.w, d.s.d) * 0.5, d.s.spec.material); } } }
  clear() { this.known.clear(); this.tops.clear(); this.later.clear(); this.touched.clear(); this.past.clear(); this.due.length = 0; }
}
