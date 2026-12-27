# Physx-1

The physics core of SMASHING, kept in its own folder so other games can use it: reactive ragdolls, structures that carry real load and collapse, fracture, impact energy and materials.

It has no graphics code and knows nothing about the game. It works with any renderer.

**What it is built on.** The step-by-step motion of rigid bodies and joints is solved by [Rapier](https://rapier.rs) (compiled Rust, Apache 2.0). Everything on top of that is Physx-1. Writing a new low-level solver in TypeScript would have been slower and less stable, and the parts that make a game feel good sit above that level.

## Use it in another game

Copy the `physx-1` folder and install the solver: `npm install @dimforge/rapier3d-simd-compat@^0.21.0`.

```ts
import { World, RAPIER, groups, query } from './physx-1';

const FLOOR = 1, BODY = 2;
const world = new World<{ name: string }>();
await world.start();                                   // gravity in m/s², default -9.81
world.own(world.world.createCollider(RAPIER.ColliderDesc.cuboid(50, 1, 50).setTranslation(0, -1, 0).setCollisionGroups(groups(FLOOR, 0xffff))), { name: 'floor' });

world.step(1 / 72);
for (const c of world.contacts) {
  if (!world.live(c)) continue;                        // an earlier impact this step removed one of them
  console.log(c.a.name, c.b.name, c.speed, c.energy);  // closing speed in m/s, energy in joules
}
```

### Ragdolls

```ts
import { Ragdoll, humanoid } from './physx-1';

const plan = humanoid(pivots);                         // joint positions of your skeleton, in rest pose
const r = new Ragdoll(world, plan, pose, { groups: groups(BODY, 0xffff), floor: query(FLOOR), owner: (part) => ({ name: 'part ' + part }) });

r.catchBalance();                                      // try to stay standing
r.hit({ x: 4, y: 1, z: 0 }, hitPoint);                 // speed it gives, and where
// every physics step:  r.update(dt);  then copy r.bodies to your skeleton
r.will = 0.3;                                          // 1 awake, 0 unconscious
r.rise();                                              // get up; done when r.standing is true
r.heldAt = handPosition;                               // struggle against being held
r.dispose();
```

`r.reflex` says what it is doing: `stumble`, `flail`, `brace`, `curl`, `hurt`, `struggle`, `rise`, `steady` or `limp`.

### Structures

```ts
import { StressGraph } from './physx-1';

const g = new StressGraph();
const ground = g.node({ x: 0, y: 0, z: 0 }, 0, null, true);
const wall = g.node({ x: 0, y: 2, z: 0 }, 4000, myWall);
g.bond(ground, wall, 1, 0);                            // stiffness, and the storey it carries
g.design();                                            // size everything for the undamaged building
g.set(wall, 0.4);                                      // 40% of the wall is left
const { broken, islands, worst } = g.relax();          // call every few frames until nothing breaks
```

`islands` are the parts that lost every path to the ground: turn those into falling bodies.

### Debris by the thousand

```ts
import { LooseField } from './physx-1';

const f = new LooseField<MyMesh>(world, FLOOR);
f.add(position, velocity, spin, flatSide, halfThickness, area, mesh);
f.onRest = (o) => freeze(o.ref, o.p, o.q);             // lying flat, on top of what already landed there
// every physics step:  f.step(dt, 9.81);  then draw f.pieces
```

A solver can carry a hundred or two loose bodies. This carries thousands: they bounce off the world, land on their flat side and heap up, but do not push on each other. Use real bodies for the few largest pieces and this for the rest.

### Fracture and materials

`fracture(w, h, holes, x, y, radius, rng)` cuts a panel into pieces that are small near the hit and large further away. `breachRadius(material, energy)` gives the size of a hole, and `breakup(material, mass, energy)` says whether a falling piece breaks again. `MATERIALS` holds density, friction, bounce and toughness for concrete, brick, asphalt, wood, metal, glass, dirt and flesh.

## Where the ideas come from

| Idea | Learned from | In Physx-1 |
| --- | --- | --- |
| Bodies that react instead of playing a clip | [Euphoria](https://en.wikipedia.org/wiki/Euphoria_(software)), used in GTA IV and Red Dead Redemption | Reflexes chosen every step from balance, fall speed, height and pain |
| Muscles with limited strength on every joint | [Tips for animating active ragdolls](https://gamedeveloper.com/design/8-tips-for-animating-active-ragdolls) | Torque limits per joint, equal and opposite on both bones |
| Keeping balance by stepping | [SIMBICON](https://www.cs.ubc.ca/~van/papers/2007-siggraph-simbicon.pdf) | Feet are placed ahead of the falling centre of mass |
| Stiff but stable muscles | [Stable PD controllers](https://faculty.cc.gatech.edu/~turk/my_papers/stable_pd.pdf) | Muscle torque uses the next step's pose |
| Load moving through a structure | [NVIDIA Blast stress solver](https://nvidia-omniverse.github.io/PhysX/blast/docs/api/extensions/ext_stress.html) | `StressGraph`: load paths, bending, chain failure |
| Buildings that fall for a reason | [Red Faction's GeoMod 2.0](https://www.redfactionwiki.com/wiki/GeoMod_2.0) | Collapse only follows from lost support |

No code from any of these was used.

## Limits

- Structures are checked per wall, slab and storey, not per beam or brick.
- Humanoid ragdolls only have a ready-made plan. Other bodies work by writing a `BodyPlan`, but the reflexes are tuned for two arms and two legs.
- Tuned at 72 steps per second. Not measured on a real headset yet.
- PhysX is a trademark of NVIDIA. This engine is unrelated to it, so check the name before selling or publishing the engine by itself.

Tests: `tests/unit/physx1.test.ts`.
