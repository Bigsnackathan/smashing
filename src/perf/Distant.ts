import { prismVerts, type Shard } from 'physx-1';
import type { Panel, Structure } from '../destruction/Structure';
import type { Range } from '../render/ShardMesh';
import type { Game } from '../core/Game';

/** Where a piece of a wall in its simple form says that it lies: nowhere. The store takes no notice of anything written there. */
const AWAY = -1e9;
const flat = (x: Shard) => (x.pts.length / 2 - 2) * 6;
interface Form { range: Range; alive: number; wound: number }

/**
 * Room in the store of broken things. A house you broke and left keeps every hole, but from a street away nobody can see how thick the
 * edges of its broken walls are, nor the bars in them. They are taken out, which is more than half of it, and put back before you are near.
 * The fuller the store, the nearer this begins. Without it the far houses kept all they had, and the rubble before your feet had to go.
 */
export class Distant {
  private forms = new Map<Panel, Form>(); private at = 0; private tidy = 0; /** From here on walls are simple, in metres. */ far: number; private readonly most: number; private readonly least: number;
  /** How many walls are in their simple form, for tests. */ get count() { return this.forms.size; }
  constructor(private g: Game) { const hi = g.perf.tier > 0; this.most = this.far = hi ? 400 : 230; this.least = hi ? 130 : 90; }

  private *panels(s: Structure) { for (const f of s.walls) for (const row of f) yield* row; for (const l of s.slabs) yield* l.panels; }
  private gap(s: Structure) { const p = this.g.player.pos; return Math.hypot(Math.max(0, Math.abs(p.x - s.spec.x) - s.w / 2), Math.max(0, Math.abs(p.z - s.spec.z) - s.d / 2)); }

  update(raw: number) {
    const { active } = this.g.destruct, { load } = this.g.shards;
    // It closes in while the store is full and opens again only when there is plenty, so that nothing goes to and fro
    if (load > 0.8) this.far = Math.max(this.least, this.far - raw * 25); else if (load < 0.5) this.far = Math.min(this.most, this.far + raw * 5);
    let room = this.g.perf.tier ? 10 : 5; for (let n = Math.min(active.length, 12); n > 0 && room > 0; n--) {
      const s = active[(this.at = (this.at + 1) % active.length)], d = this.gap(s); if (d > this.far) { for (const p of this.panels(s)) if (this.simple(p) && --room <= 0) break; } else if (d < this.far * 0.8 && this.forms.size) for (const p of this.panels(s)) if (this.whole(p) && --room <= 0 && d > 50) break;
    }
    if ((this.tidy += raw) > 3) { this.tidy = 0; for (const [p, f] of this.forms) if (p.range !== f.range || !f.range.count) this.forms.delete(p); } // it fell, or its street was put away
  }
  /** Only faces and backs. Again if it has been hit since. */
  private simple(p: Panel) {
    const { shards } = this.g, was = this.forms.get(p); if (!p.range?.count || !p.shards) return false; let n = 0, v = 0; for (const x of p.shards) if (x.alive) { n++; v += flat(x); }
    if (was && was.range === p.range && was.alive === n && was.wound === p.wound) return false; if (!v) { if (was) { shards.free(p.range); p.range = null; this.forms.delete(p); } return false; }
    shards.free(p.rebar); p.rebar = null; shards.free(p.range); const r = (p.range = shards.begin(v)); let at = r ? r.start : 0; for (const x of p.shards) { if (r && x.alive) { shards.part(at, flat(x)); this.g.destruct.writePrism(p, x, 0, null); at += flat(x); } x.start = AWAY; }
    if (r) this.forms.set(p, { range: r, alive: n, wound: p.wound }); return true;
  }
  /** As it was left. */
  private whole(p: Panel) {
    const was = this.forms.get(p); if (!was) return false; this.forms.delete(p); if (was.range !== p.range || !p.shards) return false; const { shards, destruct } = this.g; let v = 0; for (const x of p.shards) if (x.alive) v += prismVerts(x.pts.length / 2); if (!v) return false;
    destruct.makeRoom(v); const r = shards.begin(v); if (!r) { this.forms.set(p, was); return false; } shards.free(p.range); p.range = r; let at = r.start;
    for (const x of p.shards) if (x.alive) { x.start = at; x.count = prismVerts(x.pts.length / 2); destruct.writePrism(p, x, 0, null); at += x.count; } destruct.rebar(p); return true;
  }
}
