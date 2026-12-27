# SMASHING

A single-player WebXR superhuman destruction sandbox. An ordinary teenager, an island city, and a temper that makes him grow. It runs in the Meta Quest browser and on desktop, with no downloads: every model, texture and sound is generated in code.

**Play:** https://bigsnackathan.github.io/smashing/

## Controls

| Action | Quest controllers | Desktop |
| --- | --- | --- |
| Transform | Hold **both triggers**, release, hold again | Hold `T` |
| Move | Left stick | `W A S D` |
| Look, turn | Head, right stick (30° steps) | Mouse |
| Punch | Swing your fist | Left click |
| Grab, lift, throw, climb | Grip; swing and let go to throw | Hold right mouse or `E` |
| Ground slam | Swing both fists down | `G` |
| Thunder clap | Clap your hands together | `C` |
| Super jump | Hold and release **A**, look where you want to go | `Space` |
| Super speed | Click left stick | `Shift` |
| Slow motion | **B** | `F` |
| Recalibrate height | **X** | |
| Drop a challenge | **Y** | `M` |
| Outside view | | `V` |

The first hold takes you to stage 1 (about 2 ft taller), the second to stage 2 (about 4 ft taller), the third back to normal. Triggers must be released in between. Super abilities need stage 1 or 2. Your left wrist shows stage, health, rage and challenge progress.

Coloured light columns start optional challenges: stand in one. Twenty orange shards are hidden on rooftops. Best results are kept in the browser. Stand at the plaza mirror as a normal kid for fresh clothes.

## Run it

Needs Node 20.19 or newer.

```bash
npm install
npm run dev          # http://localhost:5173
npm run build        # typecheck and production build in dist/
npm test             # unit tests
npm run test:e2e     # plays the built game in headless Chrome (run build first)
```

`npm run test:e2e vr` runs one suite. Set `CHROME=/path/to/chrome` if Chrome is not found.

### On a Quest

WebXR needs HTTPS. The simplest way is the play link above. For local work, either:

- `npm run dev:https`, open `https://<computer-ip>:5173` in the Quest browser and accept the certificate warning, or
- connect USB, run `adb reverse tcp:5173 tcp:5173`, and open `http://localhost:5173` on the headset.

Press **Enter VR**, stand up straight for a second (that sets your height), then play. Seated play is detected and raised to standing height.

URL options: `?quality=low` or `?quality=high` forces a detail level, `?debug` exposes `window.game` in the console.

## Architecture

`src/core/Game.ts` owns every system and the order they run in. Systems talk through it and through a typed event bus (`src/core/util.ts`), so sound, haptics and HUD never appear inside gameplay code.

| System | File | Job |
| --- | --- | --- |
| PlayerController | `player/PlayerController.ts` | Capsule movement, view, hands, health |
| VRController | `player/VRController.ts` | WebXR session and Touch controllers |
| DesktopInput | `player/DesktopInput.ts` | Keyboard and mouse driving the same simulated hands |
| TransformationSystem | `player/TransformationSystem.ts` | Trigger logic, three timed sequences, clothing damage, rage |
| CharacterScalingSystem | `player/CharacterScalingSystem.ts` | Size to reach, mass, strength, speed; height calibration |
| CharacterModel, Avatar | `player/` | Sculpted body, muscle morph, tearing cloth shader, body IK, mirror |
| PhysicsSystem | `physics/PhysicsSystem.ts` | Rapier world, ownership, contacts, queries |
| DestructionSystem | `destruction/DestructionSystem.ts` | Panel fracture, glass, debris, rubble |
| StructuralDamageSystem | `destruction/StructuralDamageSystem.ts` | Support per floor, failure, falling sections, pancaking |
| GroundSystem | `destruction/GroundSystem.ts` | Craters and rubble mounds with matching collision |
| ObjectInteractionSystem | `interaction/` | Grab, carry, throw, climb |
| SuperJump, SuperSpeed, SlowMotion | `abilities/` | One file each |
| CombatSystem, EnemyAI, RagdollSystem | `combat/` | Fists, reactions, behaviour, physical bodies |
| CitySystem and friends | `city/` | Layout, props, traffic, pedestrians, birds, street events |
| AudioSystem, HapticsSystem | `audio/`, `haptics/` | Synthesised sounds, propagation, rumble |
| PerformanceManager | `perf/` | Device budgets and adaptive quality |

**How destruction works.** An intact building is a few quads per floor. The first strong hit activates it: walls and slabs become panels with their own colliders. A broken panel is cut into Voronoi pieces crowded around the impact, window openings are left out, and long fracture lines are kinked. Pieces with no path to the frame fall as convex rigid bodies, then settle into static rubble. Each floor tracks how much support is left and where. When it is too little, the building groans, fails, and its upper floors fall as rigid sections that crush floors below, hit neighbours, and break into plates and a mound. Damage stays for the whole session.

**How it stays fast.** All debris, rubble and falling sections share one draw call, with body transforms read from a texture. City blocks are merged meshes using one texture array. Pedestrians and enemies are two instanced draws. Cars and trees swap to simple shapes at distance, only nearby objects have physics bodies, debris has a hard limit, and quality adapts to frame time.

## What has been tested

| | Status |
| --- | --- |
| Unit tests (fracture, memory allocator, sequences, scaling) | Automated |
| Desktop play: every ability, collapse, combat, challenges | Automated in headless Chrome with software rendering |
| VR session: stereo, triggers, grip, sticks, buttons, haptic calls, height calibration | Automated with Meta's IWER headset emulator |
| Frame rate, comfort, rumble feel and sound mix on a real Quest 3S | **Not tested yet, needs the headset** |

Measured with Quest settings in the emulator: about 80 draw calls and 170,000 to 250,000 triangles per eye.

Approximations made for the Quest: distant pedestrians and cars are not simulated beyond a few blocks, floors carry load per floor and quadrant rather than per beam, and rubble older than the debris limit stops moving.
