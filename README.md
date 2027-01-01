# SMASHING

A WebXR superhuman destruction sandbox, alone or with a friend. An ordinary teenager, a city by the bay, and a temper that makes him grow. It runs in the Meta Quest browser and on desktop with nothing to install. Its physics come from [Physx-1](physx-1/README.md), an engine kept in its own folder so other games can use it. People are built from real human body data, walls from photographed materials, and sounds from real recordings, all CC0.

**Play:** https://bigsnackathan.github.io/smashing/

## Controls

| Action | Quest controllers | Desktop |
| --- | --- | --- |
| Transform | Hold **both triggers**, release, hold again | Hold `T` |
| Move | Left stick | `W A S D` |
| Look, turn | Head, right stick (30° steps) | Mouse |
| Punch | Swing your fist; a giant's punch also hits what is just out of reach | Left click |
| Grab, lift, throw, climb | Grip; swing and let go to throw | Hold right mouse or `E` |
| Ground slam | Swing both fists down | `G` |
| Thunder clap | Slap your hands together: the faster the slap, the bigger the blast | Hold `C` to wind up, let go to clap |
| Guard | Both fists up in front of your face. Raise them just in time to throw the attacker back | Hold `B` |
| Leap | Hold and release **A**: look level for distance, up for height. A light marks where you land. Hold it in the air to leap again on landing | `Space` |
| Super speed | Click left stick | `Shift` |
| Slow motion | **B** | `F` |
| Recalibrate height | **X** | |
| Drop a challenge | **Y** | `M` |
| Outside view | | `V` |

The first hold takes you to stage 1 (about 2 ft taller), the second to stage 2 (about 4 ft taller), the third back to normal. Triggers must be released in between. Super abilities need stage 1 or 2. Your left wrist shows stage, health, rage and challenge progress.

Coloured light columns start optional challenges: stand in one. The white ones are rescues. **Falling**: people are trapped on a burning roof and lose their footing one by one; be there when they come down, and set your feet on the street to put them down. **Hold the bridge**: a footbridge breaks; stand under it, push up with both hands above your head (`E` on desktop) and keep it there while six people cross. **Runaway tram**: get in front of it with your hands against it (`E` on desktop) and push back; blows and powers slow it too. Twenty orange shards are hidden on rooftops. Best results are kept in the browser. Stand at the plaza mirror as a normal kid for fresh clothes.

## Play with a friend

**Play with a friend** on the start page makes a room. Tell your friend the five-character code, or send the link; they press the same button and type it in. Headset and computer can play together. Both of you share one city: the same holes, collapses, cars, people, enemies, police and weather. You cannot hurt each other, and enemies go for whoever is closer. If you lose each other, the menu's travel list has your friend first. Rescues, challenges, slow motion and pausing stay your own.

If the line breaks it mends by itself. When the one who made the room leaves, the other keeps the city as it is.

## The heroes

Pick a power and a look on the start page, or in VR from the menu (Y). The choice is kept between visits.

| Power | Only this hero can |
| --- | --- |
| **Strength** (green) | Grow (both triggers), leap across the bay (A), charge a fist (hold a trigger, swing), clap down a block |
| **Fire** (red) | Throw fireballs (tap a trigger), pour out flames (hold), ride jets (hold A), burn buildings floor by floor, supernova |
| **Lightning** (blue) | Fly (A, then look and push the stick; click it to boost), chain lightning (hold a trigger), call down a storm |
| **Arcane tech** (purple) | Lift and hurl from afar (point and grip), seeking bolts (right trigger), shield (left trigger), float, blink, singularity |
| **Armor** | An ordinary teenager with no powers. Hold both triggers (T on a keyboard) and 38 plates fly in and lock on. Then: pulse shots (tap a trigger), beams (hold one), fourteen seeking missiles (fists above your head and both triggers, or H), flight and boost, plating that soaks up hits. Fists together and both triggers, on the ground, sends it away |
| **Grapple** (gold) | Lines of hard light from both wrists: point up at a building and hold a trigger to swing, let go and use the other hand, press A to zip to the hold. On a car, a person or a wall the same line yanks it out, swings it round and throws it. Dive (right stick down), tie people up (clap), tear a whole street into one knot (fists above your head and both triggers) |
| **Speed** (magenta) | Click the left stick and the world slows to a crawl while you do not. Run up buildings and over the roof, across water, past traffic. Tap a trigger to dart at someone, hold it for a flurry that lands all at once, run in a tight circle to raise a whirlwind, and stop time altogether (fists above your head and both triggers) |
| **Size** (bone) | Hold both triggers and pull your hands apart to grow, push them together to shrink: as small as a can (nobody notices you), your own size, as big as a house, and taller than the roofs around you. The right trigger is a shrink ray for people and cars, the left one makes things bigger. A giant's steps flatten cars, his fist takes the front off a building, and both triggers with your fists above your head are a quake |
| **Ice** (pale blue) | Hold a trigger and a stream of cold freezes people, cars, walls, streets and water; tap it for an ice lance. Whatever is frozen shatters at the next blow, people and cars slip on the iced street, and water freezes under your feet. Hold A and look where you want to go: a ramp of ice grows ahead of you and you ride it. Both triggers with your fists above your head freeze the whole block |

**The storm hammer** lies in the first plaza. Only the lightning hero can lift it; for anyone else it will not move. Grip and swing it, let go to throw it through a building, squeeze an empty hand to call it back from anywhere, hold it up to charge it with lightning. On a keyboard: Y lifts, throws and calls. An original design, built in code (`src/powers/HammerSystem.ts`).

For the last three, the big move is both triggers with both fists above your head. On desktop: `Q` right hand, `Z` left hand, `T` big move, `X` down.

## Time and weather

The day moves on while you play: late sun, noon, sunset, night, then a thunderstorm. Windows and street lamps light up, cars switch on their headlights, streets get wet. Settings can hold any one of them.

## Learning the moves

While nobody is chasing you, one move at a time is shown low in view, first walking, then what your hero does best. Do it once and it is never shown again; ignore it and it steps aside. "Teach me the moves" in Settings turns this off.

## The interface

A comic book that has been punched. Titles and hit messages are carved from cracked stone, buttons are cut from rock, and everything glows in the colour of your hero. The start page is a living comic cover: the running game, relit and inked by `src/render/Comic.ts`, with your hero raging in it. Pausing turns the fight into a comic panel too. In VR the menu is a slab curved around you, and health and rage sit on your wrist.

The drawing tools are in `src/ui/ink.ts` and `src/ui/art.ts` and are shared by the page and the headset. The portraits are printed by the game itself: `npm run build && node tests/e2e/portraits.mjs`.

## Fighting

Blows landed in a row build a combo, and every fifth one sets off your hero's finisher: a ground-splitting shock (green), an explosion (red), a lightning strike that jumps through the crowd (blue) a field that throws everyone up (purple) a sonic burst (armor) or a line that drags the whole gang together (gold). Fists also burn, spark or land twice, depending on the hero. Only a few enemies rush in at once. The rest circle, dodge a big swing, or shoot from behind cover, and weaker ones run when their strongest falls.

Jet pack fighters leap at you from far off. Drones swarm and die in one hit. The walker is a seven metre machine whose arms can be torn off once their plating is broken; break a leg and it falls. A red ring on the ground shows where its hammer will land.

**Bedrock** is a giant of split rock, sixteen metres tall. It gets up out of the street, wades through buildings, picks up parked cars and throws them, and climbs a tower to leap down on you. Hit it hard while it is on a wall and it falls. It is built from twenty-six pieces: plates come off first, then arms, legs and head, and it crawls after you with what is left until its core gives. Ask for it in the menu under World, or beat the full assault. Plates and boulders can be thrown back.

**Your rival** has the same power you have. They cross the map over the rooftops to find you, trade punches, back off and use your own power on you: fire, lightning, seekers, pulses, ice, a dash, or whatever heavy thing is lying around. Clap to send a shot back. They take the first blows standing, then fly. At two thirds and one third of their strength they leap up and bring the street down. Pick the fight in the World tab, or wait: unless the world is set to Peaceful, they come looking for you now and then.

## Breaking things

Walls crack before they give way, with the cracks spreading from the hole and climbing when a floor is overloaded. A weak floor bursts bay by bay, then the storeys above come down in tilted slabs. Fire leaves soot, lightning blacks out a building, and arcane blasts leave the pieces floating. Cars lose glass, doors, bonnet and wheels, smoke, catch fire, and their drivers run.

## Police and army

Damage adds up, quiet wears it off. The first answer is always two local officers; each later one is at most one step bigger (SWAT with shields, Blackline, the army, a full assault), and a long rest follows every one. Settings: Peaceful, Relaxed (default), Normal, Intense, plus enemy strength. The army brings jet pack fighters and drones, and the full assault brings the walker. Both army bases defend themselves. The World page of the menu can start any of these on demand, a drone swarm or a lone walker included, or send everyone home.

## The map

About 44 km² of land, thirteen times the first version, with no walls and no loading screens. Ten cities and towns: Bay City (where you start), the big Port Meridian across the strait, the suburb of Westfield, the desert town of Red Mesa with its raised highway, the industrial Ironworks, Pinecrest in the mountains, and four villages. Country roads and causeways with traffic join them. In between are farms, woods, snowy peaks, red canyons, a refinery, an airbase, a radar station, an observatory, lighthouses and a castle ruin. Bay City keeps its suspension bridge, redwoods, hill streets, army base and five islands. Past the last coast is open sea, and flying on brings you round to the other side.

The World page of the menu lists every place and takes you there. What you wreck in one neighbourhood stays wrecked when you come back: fallen buildings always, smaller damage for the last ten neighbourhoods on a Quest and 24 on a desktop.

The first city is inspired by the kinds of places [the 2003 film was shot in](https://movie-locations.com/movies/h/Hulk.php). It is not a copy, and the character is original.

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
| PowerSystem, FireSystem, Glow | `powers/` | The heroes, spreading fire, flames and lightning; LineSystem swings, yanks and ties up; RushSystem slows the world and runs up walls; SizeSystem grows and shrinks him and everything else; IceSystem freezes, shatters and lays the ramp; SuitSystem calls and dismisses the armor |
| Response | `combat/Response.ts` | Who comes, how strong, and when they rest |
| Menu, Settings | `ui/Menu.ts`, `core/Settings.ts` | In-VR panel and saved choices |
| TransformationSystem | `player/TransformationSystem.ts` | Trigger logic, three timed sequences, clothing damage, rage |
| CharacterScalingSystem | `player/CharacterScalingSystem.ts` | Size to reach, mass, strength, speed; height calibration |
| People, CharacterModel, Armor, Avatar | `player/` | Baked bodies, muscle morph, tearing cloth shader, body IK, mirror |
| **Physx-1** | `physx-1/` | The engine: impacts, ragdolls, stress, fracture, materials. No game or graphics code |
| PhysicsSystem | `physics/PhysicsSystem.ts` | Connects Physx-1 to the game |
| DestructionSystem | `destruction/DestructionSystem.ts` | Turns fractured panels into holes, glass, debris and rubble |
| StructuralDamageSystem | `destruction/StructuralDamageSystem.ts` | Builds each building's load graph, then drops what loses support |
| GroundSystem | `destruction/GroundSystem.ts` | Craters and rubble mounds with matching collision |
| ObjectInteractionSystem | `interaction/` | Grab, carry, throw, climb |
| ThunderClap | `abilities/ThunderClap.ts` | Hand speed to force, travelling shock front, what it breaks |
| SuperJump, SuperSpeed, SlowMotion | `abilities/` | One file each |
| CombatSystem, EnemyAI, RagdollSystem | `combat/` | Fists, reactions, behaviour, physical bodies |
| Military | `combat/Military.ts` | Tanks, helicopters, shells, rockets, when they turn up |
| Atlas | `world/Atlas.ts` | The map itself: cities, roads, places and ground height as pure functions |
| WorldStream, Baker, Sites | `world/` | Builds what is near you in a background worker, puts away what is far, remembers damage |
| Terrain, WorldMap, Landmarks | `world/` | Ground in rings of falling detail; the first map's scenery; breakable bridge and arches |
| CitySystem and friends | `city/` | Layout, props, traffic, pedestrians, birds, street events |
| AudioSystem, Impacts, Mixer | `audio/` | What each event sounds like, what a blow is made of, voices, ducking and the ceiling nothing clips through |
| Ambience, Score | `audio/` | Places, weather, engines and crowds; music in four moods (calm, tension, fight, aftermath) |
| Link, Coop | `net/` | Two browsers, one city: whoever touched a thing last simulates it, the other sees a puppet; damage to buildings only ever adds up |
| Flashes, Contact, Motes, NightLights | `render/` | Light thrown by lamps, blasts and powers, dark patches under feet and cars, dust and embers |
| HapticsSystem | `haptics/` | Rumble |
| PerformanceManager | `perf/` | Device budgets and adaptive quality |

**How destruction works.** An intact building is a few quads per floor. The first strong hit activates it: walls and slabs become panels with their own colliders. A broken panel is cut into Voronoi pieces crowded around the impact, window openings are left out, and long fracture lines are kinked. Pieces with no path to the frame fall as convex rigid bodies, up to the limit the device can solve. All the others still fly, land on their flat side and heap up (`LooseField` in Physx-1), so nothing that breaks off disappears. When memory runs out, the rubble furthest from you goes first. Weight flows to the ground through whatever is still connected. Neighbours of a missing wall carry more, a storey that lost one side bends toward it, and joints past their limit break and pass their load on. The building groans, then the parts with no path to the ground fall as rigid sections that crush floors below, hit neighbours, and break into plates and a mound. Damage stays for the whole session.

**How the world streams.** Every city shares one 60 m street lattice, so any block can be planned from its coordinates alone. A web worker bakes ground tiles, 2 by 2 block sectors, woods and skylines into plain arrays; the game only uploads them, a little each frame. Far cities are one mesh of boxes, far woods are simple trees, and far ground uses larger squares.

**How it looks.** The scene is drawn in linear light without an upper limit. Bright parts spread over six smaller pictures (bloom), then everything passes once through a colour table built from the hour, the weather and the place. Clouds are marched into a sky map a few rows at a time. The air around the player is a volume of 24 shells that knows sun, shadow, lamps and blasts, so beams and dust are lit by what is really there. Wet streets, the sea and polished floors use a true planar mirror, fitted to the part you can see; glass, paint and metal use a probe of the surroundings. Surfaces are 42 photo-based layers with colour, relief, roughness and metal, plus windows with depth, rooms behind them, weathering and repairs worked out in the shader. Small parts of buildings (sills, bolts, railings, coolers) are only drawn nearby. When frames run late, sharpness goes first, then beams, then the mirror, and the film pipeline last (`perf/PerformanceManager.ts`).

**How it sounds.** A blow is one voice made of several recordings: snap, body, weight, and the pieces that fall afterwards, chosen by energy and material. Big sources carry further than small ones, sound arrives late and dull from far away, and everything else steps back until the largest hits have landed. Weight sits between 90 and 400 Hz, because headset speakers play almost nothing lower. `node tests/e2e/run.mjs sound` renders the real sound graph offline and measures it.

**How it stays fast.** All debris, rubble and falling sections share one draw call, with body transforms read from a texture. City blocks are merged meshes using one texture array. People are drawn once per outfit, with light versions at distance. Cars and trees swap to simple shapes at distance, only nearby objects have physics bodies, debris has a hard limit, and quality adapts to frame time.

## What has been tested

| | Status |
| --- | --- |
| Unit tests (Physx-1 ragdolls, stress, impacts and fracture; memory allocator, sequences, scaling, clap force, the world map) | Automated |
| Desktop play: every ability, collapse, combat, army, travel to every place, a flight between cities, challenges | Automated in headless Chrome with software rendering |
| Start page, all heroes, day, night and storm, taught moves, music | Automated in headless Chrome |
| VR session: menu ray, stereo, triggers, slow and fast claps, grip, sticks, buttons, haptic calls, height calibration | Automated with Meta's IWER headset emulator |
| Sound: levels, clipping, direction, delay, voice limit, rendered offline from the real sound graph | Automated |
| Playing with a friend: two browsers, one of them in the emulated headset, sharing buildings, holes, cars, people, tanks and powers; leaving, joining late, a broken line | Automated on one computer |
| Playing with a friend from two homes, or with two real headsets | **Not tested yet** |
| Frame rate, comfort, rumble feel and sound mix on a real Quest 3S | **Not tested yet, needs the headset** |

Measured with Quest settings in the emulator: about 112 draw calls and 260,000 triangles per eye at the start in Bay City. Frame rate on a real headset is the first thing to check. `?quality=low` keeps the lowest settings.

Approximations made for the Quest: distant pedestrians and cars are not simulated beyond a few blocks, buildings carry load per wall, slab and storey rather than per beam, and rubble older than the debris limit stops moving.

## Credits

People: [MakeHuman](http://www.makehumancommunity.org) body, clothing and skin data, CC0, listed in [CREDITS.md](public/people/CREDITS.md). Baked with `node tools/bake-people.mjs <assets> <work> 1536` and `python3 tools/bake-textures.py <assets>/textures public/people <work>`, where `<assets>` is the `assets` folder of the npm package `ara3d-data` and `<work>` is any scratch folder. The baked files are in the repository, so this is only needed to change them.

Armor: an original design, modelled in code (`tools/armor-design.mjs`) and baked with `node tools/bake-armor.mjs`.

Walls, ground and roofs: Poly Haven, Texture Haven and CC0 Textures photos, all CC0, listed in [CREDITS.md](public/tex/CREDITS.md). Baked with `python3 tools/bake_textures.py <fitout textures> <enviropacks assets> public/tex`. Rigid body solver: [Rapier](https://rapier.rs).

Playing together: [PeerJS](https://peerjs.com), MIT. Its free public server only introduces the two browsers; the game itself then travels straight from one to the other.

Lettering: [Bowlby One](https://fonts.google.com/specimen/Bowlby+One) by Vernon Adams and [Barlow Condensed](https://github.com/jpt/barlow) by Jeremy Tribby, [SIL Open Font License](public/font/LICENSE.txt). The music is composed and played live in the browser by `src/audio/Score.ts`.

Sounds are mixed by `tools/build-sounds.py` from CC0 recordings by [Kenney](https://kenney.nl) and contributors to [OpenGameArt](https://opengameart.org) and [Freesound](https://freesound.org), as packed in the npm package `game-sound-effects`. Background reading for the mix: [an interview with the 2003 film's sound crew](https://www.mixonline.com/?p=97341).
