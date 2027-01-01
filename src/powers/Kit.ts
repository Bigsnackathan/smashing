import type { Vector3 } from 'three';
import type { Npc } from '../combat/Npc';

/** What a hero brings along when his moves live in a file of their own. PowerSystem calls it at the same moments it runs the others. */
export interface Kit {
  /** The left stick click means something else to this hero right now. */
  readonly ownsSprint?: boolean;
  /** Lands lightly: no crater and no hole in the roof from an ordinary fall. */
  readonly soft?: boolean;
  /** Runs past cars instead of into them. */
  readonly through?: boolean;
  /** Does not break through walls by running at them. */
  readonly climbs?: boolean;
  /** Both triggers mean something else to this hero unless his fists are up. On a keyboard his biggest move has a key of its own. */
  readonly ownsBoth?: boolean;
  /** Put on, or taken off for someone else. */
  become(on: boolean): void;
  /** Movement. True when it has set the velocity itself. */
  drive(dt: number, raw: number, wish: Vector3): boolean;
  /** One hand, once per frame: is it asked to use its power, was it a frame ago, and for how long. */
  cast(i: number, on: boolean, was: boolean, held: number, dt: number, raw: number): void;
  update(dt: number, raw: number): void;
  unleash(): void;
  clapped(at: Vector3, k: number, R: number): void;
  stomped(at: Vector3, r: number, power: number): void;
  landed(n: Npc, at: Vector3, dir: Vector3, k: number, big: boolean): void;
}
