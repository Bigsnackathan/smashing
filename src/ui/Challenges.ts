import { Mesh, MeshBasicMaterial, OctahedronGeometry, TorusGeometry, Vector3 } from 'three';
import type { Game } from '../core/Game';
import { V } from '../core/util';
import type { RescueId } from '../rescue/Rescues';

interface Def { id: string; name: string; hint: string; at: Vector3; color: number; time: number; stage: number; rescue?: RescueId }
/** Optional activities. Stand in a light column to begin, walk away or press the menu button to drop it. */
export class Challenges {
  readonly defs: Def[]; private beacons: Mesh[] = []; active: Def | null = null; private t = 0; private stand = 0; private start = 0; private left = 0; private pts: Vector3[] = []; private rings: Mesh[] = []; private wave = 0; private best = 0; private tosses = 0;
  readonly orbs: { m: Mesh; p: Vector3; got: boolean }[] = []; private save: { best: Record<string, number>; orbs: number[] };
  constructor(private g: Game) {
    this.save = { best: {}, orbs: [] }; try { Object.assign(this.save, JSON.parse(localStorage.getItem('smashing') ?? '{}')); } catch { /* storage can be blocked */ }
    const c = (i: number, j: number, x = 0, z = 0) => g.blockCenter(i, j).add(V(x, 0, z));
    this.defs = [
      { id: 'wreck', name: 'WRECKING BALL', hint: 'Bring down 2,500 tonnes', at: c(5, 6, 14, 6), color: 0xff6a2a, time: 100, stage: 1 },
      { id: 'rings', name: 'ROOFTOP RINGS', hint: 'Leap through every ring', at: c(6, 6, 21, 0), color: 0x4ab8ff, time: 120, stage: 1 },
      { id: 'brawl', name: 'STREET BRAWL', hint: 'Survive three waves', at: c(6, 8, 0, -21), color: 0xff3a4a, time: 240, stage: 0 },
      { id: 'toss', name: 'CAR TOSS', hint: 'Throw a car 60 m, three tries', at: c(8, 4, 21, 0), color: 0xffd23a, time: 90, stage: 1 },
      { id: 'blur', name: 'BLUR', hint: 'Sprint through ten gates', at: c(4, 6, 0, 26), color: 0x7dff9a, time: 60, stage: 1 },
    ];
    for (const r of g.rescues.places()) this.defs.push({ id: r.id, name: r.name, hint: r.hint, at: r.at, color: 0xf4f0ff, time: r.time, stage: 1, rescue: r.id });
    const all = g.hud.beacons(this.defs.map((d) => [d.at, d.color])); this.beacons = [all];
    // Twenty hidden shards of anger on rooftops
    const roofs = g.city.rooftops.filter((_, i) => i % Math.max(1, Math.floor(g.city.rooftops.length / 20)) === 0).slice(0, 20);
    roofs.forEach((r, i) => { const p = r.clone().add(V(0, 2.2, 4)), m = new Mesh(new OctahedronGeometry(0.45), new MeshBasicMaterial({ color: 0xff5a2a, fog: false })); m.position.copy(p); const got = this.save.orbs.includes(i); m.visible = !got; g.render.scene.add(m); this.orbs.push({ m, p, got }); });
    g.bus.on('carTossed', (e) => { if (this.active?.id === 'toss') { this.tosses++; this.best = Math.max(this.best, e.distance); g.bus.emit('toast', { text: `${e.distance.toFixed(0)} METRES`, sub: `Best ${this.best.toFixed(0)} m` }); if (this.best >= 60) this.finish(true, this.best); else if (this.tosses >= 3) this.finish(false); } else if (e.distance > 35) g.bus.emit('toast', { text: `CAR THROWN ${e.distance.toFixed(0)} m` }); });
  }
  line() {
    const a = this.active; if (!a) return null; const t = `${Math.ceil(this.t)} s`; if (a.rescue) return this.g.rescues.line();
    if (a.id === 'wreck') return `${Math.round(this.g.destruct.tonnes - this.start)} / 2500 t  ${t}`; if (a.id === 'brawl') return `Wave ${this.wave} of 3, ${this.foes()} left  ${t}`; if (a.id === 'toss') return `Best ${this.best.toFixed(0)} m, try ${this.tosses + 1}  ${t}`; return `${this.left} to go  ${t}`;
  }
  private foes() { return this.g.combat.npcs.filter((n) => n.squad === 99 && !n.ko).length; }
  begin(d: Def) {
    if (this.g.transform.stage < d.stage) { this.g.bus.emit('toast', { text: d.name, sub: this.g.suit.kid ? 'Call your armor first: hold both triggers' : 'Transform first: hold both triggers' }); this.stand = -4; return; }
    this.active = d; this.t = d.time; this.start = this.g.destruct.tonnes; this.wave = 0; this.best = 0; this.tosses = 0; this.g.bus.emit('toast', { text: d.name, sub: d.hint }); if (d.rescue) this.g.rescues.start(d.rescue);
    if (d.id === 'rings') { let p = d.at.clone(); const pool = this.g.city.rooftops.filter((r) => r.y < 75); this.pts = []; for (let i = 0; i < 8; i++) { const n = pool.filter((r) => !this.pts.some((q) => q.distanceTo(r) < 12) && r.distanceTo(p) > 25).sort((a, b) => a.distanceTo(p) - b.distanceTo(p))[0]; if (!n) break; p = n; this.pts.push(n.clone().add(V(0, 4, 0))); } }
    else if (d.id === 'blur') { this.pts = []; const b = this.g.blockCenter(4, 6), k = [[30, 30], [30, -30], [90, -30], [90, -90], [30, -90], [-30, -90], [-30, -30], [-90, -30], [-90, 30], [-30, 30]]; for (const [x, z] of k) this.pts.push(b.clone().add(V(x, 2, z))); } else this.pts = [];
    this.left = this.pts.length; this.rings = this.pts.map((p, i) => { const m = new Mesh(new TorusGeometry(d.id === 'blur' ? 4.5 : 3.6, 0.22, 8, 36), new MeshBasicMaterial({ color: i ? 0x8899aa : d.color, fog: false })); m.position.copy(p); this.g.render.scene.add(m); return m; });
  }
  finish(won: boolean, score?: number) {
    const d = this.active; if (!d) return; this.active = null; if (d.rescue) this.g.rescues.stop(); for (const r of this.rings) this.g.render.scene.remove(r); this.rings = []; this.stand = -5;
    const s = score ?? d.time - this.t; let sub = won ? (score ? `${s.toFixed(0)} m` : `${s.toFixed(1)} s`) : 'Come back any time';
    if (won) { const b = this.save.best[d.id]; if (b === undefined || (score ? s > b : s < b)) { this.save.best[d.id] = s; sub += '  New best'; } this.store(); }
    this.g.bus.emit('toast', { text: d.rescue ? (won ? 'THEY ARE SAFE' : 'RESCUE OVER') : won ? 'CHALLENGE WON' : 'CHALLENGE OVER', sub: d.rescue ? this.g.rescues.verdict : sub });
  }
  private store() { try { localStorage.setItem('smashing', JSON.stringify(this.save)); } catch { /* storage can be blocked */ } }
  update(dt: number, raw: number) {
    const { player: p, scaling: s, time, combat, input, transform } = this.g, mid = p.pos.clone().setY(p.pos.y + s.height * 0.5);
    this.orbs.forEach((o, i) => { if (o.got) return; o.m.visible = o.p.distanceToSquared(p.pos) < 62500; o.m.rotation.y = time * 1.6; o.m.position.y = o.p.y + Math.sin(time * 2 + i) * 0.25; if (o.p.distanceTo(mid) < 2.4 + s.scale) { o.got = true; o.m.visible = false; this.save.orbs.push(i); this.store(); transform.addRage(0.35); this.g.bus.emit('toast', { text: 'SHARD OF ANGER', sub: `${this.orbs.filter((q) => q.got).length} of ${this.orbs.length}` }); } });
    this.beacons.forEach((b) => (b.visible = !this.active));
    if (!this.active) {
      const d = this.defs.find((q) => Math.hypot(q.at.x - p.pos.x, q.at.z - p.pos.z) < 1.8 && p.pos.y < 2);
      if (d) { this.stand += raw; if (this.stand > 0.9) { this.stand = 0; this.begin(d); } } else this.stand = Math.min(0, this.stand + raw);
      // Fresh clothes at the plaza mirror
      const m = this.g.avatar.mirror?.plane; if (m && transform.stage === 0 && !transform.busy && transform.shirtTear > 0.5 && Math.abs(p.pos.x - (m.x0 + m.x1) / 2) < 1.6 && p.pos.z - m.z < 1.9 && p.pos.z > m.z) { transform.freshClothes(); this.g.bus.emit('toast', { text: 'FRESH CLOTHES' }); }
      return;
    }
    this.t -= dt; const a = this.active;
    if (input.menu || this.t <= 0) { this.finish(false); return; }
    if (a.rescue) { const r = this.g.rescues.update(dt, raw); if (r !== null) this.finish(r, r ? this.g.rescues.score : undefined); return; }
    if (a.id === 'wreck' && this.g.destruct.tonnes - this.start >= 2500) this.finish(true);
    if (this.pts.length) { const i = this.pts.length - this.left; this.rings.forEach((r) => { r.rotation.y = Math.atan2(p.pos.x - r.position.x, p.pos.z - r.position.z); }); if (this.pts[i].distanceTo(mid) < 6) { this.g.render.scene.remove(this.rings[i]); this.left--; this.g.audio.play('chime', null, 0.4, 1 + i * 0.06); this.g.haptics.pulse('both', 0.5, 60); const n = this.rings[i + 1]; if (n) (n.material as MeshBasicMaterial).color.setHex(a.color); else this.finish(true); } }
    if (a.id === 'brawl' && this.foes() === 0) { if (this.wave === 3) { this.finish(true); return; } this.wave++; const k = ([['thug', 'thug', 'thug'], ['thug', 'runner', 'thug', 'gunner'], ['thug', 'brute', 'runner', 'gunner', 'thug']] as const)[this.wave - 1]; k.forEach((x, j) => { const q = this.g.streetSpot(a.at.x + Math.cos(j * 1.3) * 14, a.at.z + Math.sin(j * 1.3) * 14), n = combat.spawn(x, q.x, q.z, 99); n.aware = 1; }); this.g.bus.emit('toast', { text: `WAVE ${this.wave}` }); }
  }
}
