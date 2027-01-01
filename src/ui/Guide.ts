import type { Vector3 } from 'three';
import type { Game } from '../core/Game';
import type { PowerType } from '../core/Settings';
import { V } from '../core/util';

interface Step { name: string; vr: string; key: string; done: () => boolean }
/** Teaches one move at a time while you play. A move you have done once is never taught again, and one you ignore steps aside. */
export class Guide {
  now: Step | null = null; private left: Step[] = []; private known: string[] = []; private wait = 2.5; private age = 0; private from: Vector3 = V(); private start = 0; private seen = new Set<string>(); private type: PowerType | null = null;
  constructor(private g: Game) {
    try { this.known = JSON.parse(localStorage.getItem('smashing-moves') ?? '[]'); } catch { /* storage can be blocked */ }
    g.bus.on('power', (e) => this.seen.add(e.kind)); g.bus.on('shock', (e) => this.seen.add(e.kind));
  }
  private steps(t: PowerType): Step[] {
    const { g, seen } = this, s = (name: string, vr: string, key: string, done: () => boolean): Step => ({ name, vr, key, done }), has = (k: string) => () => seen.has(k);
    const walk = s('Walk', 'Push the left stick', 'W A S D and the mouse', () => g.player.pos.distanceTo(this.from) > 5), hit = s('Smash something', 'Swing your fist at a wall or a car', 'Click near a wall or a car', () => g.destruct.tonnes - this.start > 0.4), run = s('Super speed', 'Click the left stick', 'Shift while you walk', () => g.speed.on);
    if (t === 'green') return [walk, hit, s('Leap', 'Hold A, look where you want to land, let go', 'Hold Space, look, let go', () => g.jump.charge > 0.3), s('Thunder clap', 'Slap your hands together, hard', 'Hold C, then let go', has('clap')), run, s('Grow', 'Squeeze both triggers and hold', 'Hold T', () => g.transform.busy)];
    if (t === 'red') return [walk, s('Fireball', 'Point and tap a trigger', 'Tap Q', has('fireball')), s('Flame jet', 'Hold a trigger', 'Hold Q', () => g.powers.held(0) > 0.7 || g.powers.held(1) > 0.7), s('Rocket boost', 'Hold A', 'Hold Space', () => g.powers.jetting), hit];
    if (t === 'blue') return [walk, s('Lightning', 'Point and hold a trigger', 'Hold Q', has('bolt')), s('Fly', 'Press A, then look where you want to go', 'Space, then look around', () => g.powers.flying), s('Boost', 'Click the left stick while you fly', 'Shift while you fly', () => g.powers.boost), s('Lift the storm hammer', 'Find where the lightning strikes and grip the handle', 'Go where the lightning strikes, press Y', () => g.hammer.state === 'held'), s('Throw it and call it back', 'Swing and let go, then squeeze your empty hand', 'Y to throw, Y to call it back', has('hammerCatch')), hit];
    if (t === 'amber') return [walk, s('Swing', 'Point up at a building, hold a trigger', 'Hold Q while you walk', () => g.powers.lines.swinging), s('Swing on', 'Let go, then use the other hand', 'Let go of Q, then hold Z', () => g.powers.lines.swinging && !!g.powers.lines.line[0]), s('Yank a car', 'Hold a trigger on it and pull your hand back', 'Hold Q on a car', has('lineYank')), s('Zip', 'Press A while you hang', 'Space while you hang', has('lineZip')), hit, s('The knot', 'Raise both fists, hold both triggers', 'Hold T', has('lineKnot'))];
    if (t === 'pink') return [walk, s('Rush', 'Click the left stick and run', 'Shift, then run', () => g.powers.rushing.on), s('Run up a wall', 'Keep running straight at a building', 'Shift, then run at a building', () => !!g.powers.rushing.wall), hit, s('Dart', 'Point at a car, tap a trigger', 'Look at a car, tap Q', has('rushDart')), s('Flurry', 'Hold a trigger close to something', 'Hold Q close to something', has('rushHit')), s('Stop time', 'Raise both fists, hold both triggers', 'Hold T', has('rushFreeze'))];
    if (t === 'bone') return [walk, s('Grow', 'Hold both triggers, pull your hands apart', 'Press T', () => g.powers.sizes.level > 1), s('Grow again', 'Once more, and look down', 'Press T once more', () => g.powers.sizes.level > 2), hit, s('Shrink', 'Hold both triggers, push your hands together', 'Press X', has('sizeDown')), s('Shrink ray', 'Hold the right trigger on a car', 'Hold Q on a car', has('sizeLess')), s('Quake', 'Raise both fists, hold both triggers', 'Hold H', has('sizeQuake'))];
    if (t === 'steel') return [walk, s('Call your armor', 'Hold both triggers', 'Hold T', () => g.suit.busy || g.suit.on), s('Fly', 'Press A, then look where you want to go', 'Space, then look around', () => g.powers.flying), s('Pulse shot', 'Point and tap a trigger', 'Tap Q', has('pulse')), s('Cutting beam', 'Hold a trigger and draw it across a wall', 'Hold Q', () => g.powers.rush[0] > 0.3 || g.powers.rush[1] > 0.3), s('Missile swarm', 'Raise both fists, hold both triggers', 'Hold H', has('salvo')), hit, s('Send the armor away', 'Land, press your fists together, hold both triggers', 'Land, then hold T', () => g.suit.state === 'leaving')];
    return [walk, s('Seeker bolts', 'Point and pull the right trigger', 'Q', has('arcane')), s('Telekinesis', 'Point at a car, hold grip, flick to throw', 'Hold the right mouse button on a car', has('grip')), s('Shield', 'Hold the left trigger', 'Hold Z', () => g.powers.shield > 0.6), s('Blink', 'Click the left stick', 'Shift', has('blink'))];
  }
  update(raw: number) {
    const { g } = this, t = g.powers.type; if (g.settings.v.tips === 'off' || g.challenges.active || g.response.active || g.menu.open || g.player.downed > 0) { this.now = null; this.wait = Math.max(this.wait, 2); return; }
    if (t !== this.type) { this.type = t; this.left = this.steps(t).filter((s) => !this.known.includes(t + s.name) && !(s.name === 'Walk' && this.known.some((k) => k.endsWith('Walk')))); this.now = null; this.wait = Math.max(this.wait, 1.2); }
    if (this.now) { this.age += raw; if (this.now.done()) { this.learn(this.now); this.now = null; this.wait = 1.6; } else if (this.age > 45) { this.left.push(this.now); this.now = null; this.wait = 40; } return; }
    this.wait -= raw; if (this.wait > 0 || !this.left.length) return; this.now = this.left.shift()!; this.age = 0; this.seen.clear(); this.from.copy(g.player.pos); this.start = g.destruct.tonnes;
  }
  private learn(s: Step) { const { g } = this; this.known.push(this.type + s.name); try { localStorage.setItem('smashing-moves', JSON.stringify(this.known)); } catch { /* storage can be blocked */ } g.audio.play('chime', null, 0.3, 1.25); if (g.vr.active) g.haptics.pulse('both', 0.35, 60); }
}
