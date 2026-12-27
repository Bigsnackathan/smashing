"""Mixes the shipped sound effects from CC0 recordings (Kenney, OpenGameArt and Freesound, as packed in the
npm package game-sound-effects). Usage: python3 tools/build-sounds.py <package/public/sounds> public/snd [name ...]
Each layer is (file, playback rate, volume, delay in ms). Low rates make real sounds big, the way film crews do it.

A headset's speakers play almost nothing below 100 Hz. So weight is not left to the sub: big sounds are pushed
through a soft clipper, whose overtones between 150 and 800 Hz are what the ear reads as "low and huge"."""
import random, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
SRC, OUT, ONLY = sys.argv[1], sys.argv[2], set(sys.argv[3:])
I, O, S, F, R = 'impact-sounds/', 'opengameart/', 'sci-fi-sounds/', 'freesound/', 'rpg-audio/'
M = {}

def scatter(seed, files, n, t0, t1, rate, vol, fall=1.0):
    """Falling pieces: n hits between t0 and t1 ms, crowded early and quieter as they go."""
    r = random.Random(seed); out = []
    for k in range(n):
        u = ((k + r.random()) / n) ** 1.35
        out.append((r.choice(files), round(r.uniform(*rate), 3), round(vol * (1 - u * 0.8 * fall) * r.uniform(.6, 1.15), 3), int(t0 + (t1 - t0) * u)))
    return out
STONE = [I + f'impactMining_00{k}' for k in range(5)]; GRIT = [I + f'impactGeneric_light_00{k}' for k in range(5)] + STONE[:2]
PLANK = [I + f'impactPlank_medium_00{k}' for k in range(5)] + [I + f'impactWood_light_00{k}' for k in range(5)]
TIN = [I + f'impactMetal_light_00{k}' for k in range(5)] + [I + f'impactTin_medium_00{k}' for k in range(5)] + [I + f'impactPlate_light_00{k}' for k in range(5)]
SHARD = [I + f'impactGlass_light_00{k}' for k in range(5)] + [F + f'porcelain-{k}' for k in (2, 3, 4)]

for n in range(3):
    # The parts of a blow. The game plays them together and chooses how much of each: snap, body, and what falls afterwards.
    M[f'crack~{n}'] = [(STONE[n], 1.05, 1.5, 0), (I + f'impactPlank_medium_00{n}', 1.1, .7, 0), (O + 'whip-1', .7, .5, 0), (STONE[4 - n], 1.5, .6, 22)]
    M[f'concrete~{n}'] = [(STONE[n], .55, 1.4, 0), (STONE[n + 1], .8, .9, 45), (O + f'ground_slam-{n+1}', .9, .6, 0), (I + f'impactPlate_heavy_00{n}', .5, .35, 12), (STONE[4 - n], .95, .5, 130)]
    M[f'rubble~{n}'] = scatter(f'r{n}', STONE, 13, 0, 1500, (.6, 1.25), 1.1) + scatter(f'g{n}', GRIT, 14, 250, 2300, (.8, 1.7), .7)
    M[f'metal~{n}'] = [(I + f'impactMetal_heavy_00{n}', .62, 1.2, 0), (I + f'impactPlate_heavy_00{n}', .6, 1, 0), (I + f'impactTin_medium_00{n}', .7, .6, 30), (S + f'impactMetal_00{n}', .7, .6, 0)]
    M[f'glass~{n}'] = [(I + f'impactGlass_heavy_00{n}', .85, 1.1, 0), (I + f'impactGlass_medium_00{n+1}', 1, .8, 50)] + scatter(f'gl{n}', SHARD, 9, 90, 900, (.9, 1.5), .8)
    M[f'thud~{n}'] = [(I + f'impactPunch_heavy_00{n}', .72, 1.2, 0), (I + f'impactSoft_heavy_00{n}', .7, .8, 0), (O + f'drum-{n+1}', .6, .3, 0)]
    M[f'smack~{n}'] = [(I + f'impactPunch_heavy_00{n+1}', .9, 1.4, 0), (O + 'slap-1', .62 + n * .06, .8, 0), (I + f'impactPlank_medium_00{n}', .7, .5, 6), (I + f'impactPunch_medium_00{n}', .6, .8, 18)]
    M[f'whoosh~{n}'] = [(O + f'whoosh-{(1, 3, 4)[n]}', (.8, .75, .55)[n], 1, 0)]
    # A fist the size of a door pushing air: only the short, dark part
    M[f'swing~{n}'] = [(O + 'whoosh-3', .62 + n * .1, 1.1, 0), (O + 'wind-3', .9 + n * .12, .8, 0)]
    M[f'splash~{n}'] = [(O + f'splash-{n+1}', .5, 1.2, 0), (O + f'splash-{n+2}', .75, .8, 60), (O + 'ocean_wave-1', .8, .4, 150)]
    M[f'collapse~{n}'] = [(S + 'lowFrequency_explosion_000', .5, .8, 0), (O + 'thunder-1', .6 + n * .07, .8, 0)] + scatter(f'c{n}', STONE, 26, 0, 3900, (.42, .95), 1.25, .8) + scatter(f'p{n}', [I + f'impactPlate_heavy_00{k}' for k in range(5)] + PLANK[:5], 9, 150, 3200, (.45, .7), .6) + scatter(f's{n}', SHARD[:5] + TIN[:5], 7, 300, 3000, (.7, 1.1), .35) + scatter(f'd{n}', GRIT, 18, 2200, 5600, (.7, 1.5), .75, .9)
    M[f'explosion~{n}'] = [(S + f'explosionCrunch_00{n}', .5, 1.2, 0), (S + f'explosionCrunch_00{n+2}', .85, .7, 0), (S + f'lowFrequency_explosion_00{n % 2}', .8, .9, 0), (O + 'thunder-1', .8, .7, 90)] + scatter(f'x{n}', STONE[:3] + TIN[:6], 9, 380, 2300, (.7, 1.2), .4)
    # Concrete under too much load: slow creaks with sharp cracks running through them
    M[f'stress~{n}'] = [(R + f'creak{n+1}', .4, 1.1, 0), (F + f'gate-{(2, 3, 2)[n]}', .42 + n * .07, .7, 150)] + scatter(f'q{n}', STONE[:4] + [O + 'twig_snap-1', O + 'twig_snap-2'], 8, 100, 2100, (.5, 1.1), 1.0, 0)
for n in range(4):
    # Heel, then toe, then the grit it moved
    a, b = n % 5, (n + 2) % 5
    M[f'stomp~{n}'] = [(I + f'footstep_concrete_00{a}', .5, 1.7, 0), (I + f'impactSoft_heavy_00{a}', .55, 1.1, 0), (STONE[a], .62, .7, 0), (I + f'footstep_concrete_00{b}', .58, 1.2, 105 + n * 9), (I + f'impactSoft_medium_00{b}', .6, .8, 105 + n * 9), (GRIT[a], .9, .35, 150), (GRIT[b], 1.2, .25, 230)]
for n in range(5):
    M[f'step~{n}'] = [(I + f'footstep_concrete_00{n}', 1, 1.3, 0), (I + f'impactGeneric_light_00{n}', 1.3, .12, 25)]
for n in range(3):
    M[f'stepG~{n}'] = [(I + f'footstep_grass_00{n}', .95, 1.3, 0)]; M[f'stepS~{n}'] = [(I + f'footstep_snow_00{n}', .9, 1.3, 0)]
for n in range(2):
    M[f'wood~{n}'] = [(I + f'impactWood_heavy_00{n}', .7, 1, 0), (I + f'impactPlank_medium_00{n}', .75, 1, 12), (O + f'wood_chop-{n+1}', .75, .8, 0), (O + f'twig_snap-{n+1}', .7, 1, 40)]
    M[f'splinter~{n}'] = scatter(f'w{n}', PLANK, 13, 0, 1300, (.75, 1.35), 1) + [(O + 'twig_snap-1', .6, 1, 20), (O + 'twig_snap-2', .7, .9, 240)]
    M[f'rattle~{n}'] = scatter(f't{n}', TIN, 15, 0, 1700, (.65, 1.3), .9) + [(O + f'chain-{n+2}', .7, .3, 120)]
    M[f'crash~{n}'] = [(O + f'car_crash-{n+1}', .82, 1.3, 0), (I + f'impactPlate_heavy_00{n}', .5, .9, 0), (I + f'impactGlass_heavy_00{n}', .9, .6, 60)] + scatter(f'k{n}', TIN + SHARD[:5], 7, 300, 1500, (.8, 1.2), .4)
    M[f'boom~{n}'] = [(S + f'lowFrequency_explosion_00{n}', .72, 1.3, 0), (O + f'ground_slam-{n+3}', .65, 1.2, 0), (S + f'explosionCrunch_00{n+2}', .5, .8, 0)]
    M[f'groan~{n}'] = [(R + f'creak{n+1}', .32, 1.4, 0), (R + f'creak{n+2}', .42, 1, 340), (F + f'gate-{n+2}', .4, .7, 200)]
    M[f'roar~{n}'] = [(O + f'roar-{n+1}', .66, 1.3, 0), (O + f'roar-{n+2}', .52, .9, 30), (O + f'zombie-{n+1}', .6, .7, 0), (O + 'roar-3', .9, .4, 20)]
    M[f'breath~{n}'] = [(F + f'gasp-{n+1}', .62, 1.2, 0), (O + 'breath-3', .7 - n * .08, .7, 60)]
    M[f'thunder~{n}'] = [(O + 'thunder-1', .75 - n * .13, 1.6, 0), (S + 'explosionCrunch_004', .4, .6, 0), (S + 'lowFrequency_explosion_000', .6, .7, 60), (O + 'thunder-1', .5, .9, 700)]
    M[f'gull~{n}'] = [(O + f'seagull-{(2, 5)[n]}', .95, 1, 0)]; M[f'dog~{n}'] = [(O + f'dog-{n+1}', .9, 1, 0), (O + f'dog-{n+1}', .93, .9, 330 + n * 60), (O + f'dog-{n+1}', .88, .8, 820)]
    M[f'horn~{n}'] = [(O + 'car_horn-1', .86 + n * .16, 1, 0)] + ([(O + 'car_horn-1', 1.02, 1, 330)] if n else [])
    M[f'skid~{n}'] = [(F + f'tire_skid-{n+2}', .9, 1, 0)]; M[f'gasp~{n}'] = [(F + f'gasp-{n+1}', 1.15, 1, 0)]
M.update({
  'heart': [(O + 'heartbeat-1', .8, 1.4, 0), (I + 'impactSoft_medium_000', .6, .5, 0), (I + 'impactSoft_medium_001', .55, .35, 290)], 'grunt~0': [(O + 'roar-4', .72, 1.2, 0)], 'grunt~1': [(O + 'roar-5', .75, 1.2, 0)],
  'scream': [(O + 'scream-1', 1.05, 1, 0)], 'rip': [(O + 'zipper-1', .55, .7, 0), (O + 'paper-1', .6, 1.4, 0), (O + 'paper-3', .7, 1.2, 90)],
  'zap~0': [(O + 'gunshot-3', 1, 1.2, 0)], 'zap~1': [(O + 'gunshot-3', 1.12, 1.2, 0)], 'launch': [(O + 'whoosh-3', .6, 1.1, 0), (O + 'whoosh-4', .5, .35, 0), (S + 'lowFrequency_explosion_001', .9, 1.1, 0), (STONE[2], .6, 1, 0), (STONE[3], .9, .6, 60)],
  'palm~0': [(O + 'clap-1', .9, 1.4, 0), (O + 'slap-1', .8, .6, 0)], 'palm~1': [(O + 'clap-3', .85, 1.4, 0), (O + 'slap-1', .9, .5, 0)],
  # The thunder clap in three weights: a dry crack, a crack with body, and the sky falling in
  'clapS': [(O + 'slap-1', .55, 1.4, 0), (O + 'clap-2', .5, 1.2, 0), (S + 'explosionCrunch_001', .9, .6, 0), (O + 'whoosh-2', .7, .6, 30)],
  'clapM': [(O + 'slap-1', .42, 1.5, 0), (S + 'explosionCrunch_003', .62, 1, 0), (S + 'lowFrequency_explosion_001', .75, 1.1, 10), (O + 'whoosh-5', .5, .9, 60), (O + 'thunder-1', 1.1, .45, 90)],
  'clapL': [(O + 'slap-1', .34, 1.6, 0), (O + 'whip-1', .5, .8, 0), (S + 'explosionCrunch_000', .45, 1.2, 0), (S + 'lowFrequency_explosion_000', .6, 1.4, 0), (O + 'thunder-1', .7, 1.3, 50), (O + 'whoosh-3', .38, .9, 80), (O + 'wind-1', .6, .35, 250)],
  'cannon': [(O + 'gunshot-2', .5, 1.4, 0), (S + 'explosionCrunch_002', .6, .9, 0), (S + 'lowFrequency_explosion_001', .7, 1, 0)], 'rocket': [(S + 'thrusterFire_001', .8, 1, 0), (O + 'whoosh-3', .6, 1, 0), (O + 'hiss-1', .7, .5, 0)],
  'crow': [(O + 'crow-1', .95, 1, 0), (O + 'crow-1', .9, .8, 700)], 'owl': [(F + 'owl-2', 1, 1, 0)], 'wolf': [(F + 'wolf_howl-1', .92, 1, 0)],
  # A street full of people seeing it: the crowd, plus a few voices close by
  'panic': [(O + 'crowd-1', 1.18, 1.3, 0), (O + 'scream-1', 1.2, .35, 350), (O + 'scream-1', .92, .3, 1300), (F + 'gasp-1', 1.2, .8, 60), (F + 'gasp-2', 1.1, .7, 240)],
})
# Loops: several takes one after another or on top of each other, so the ear does not catch the repeat
LOOPS = {'rotor': [(O + 'helicopter-1', .9, 1.2, 0)], 'siren': [(O + 'siren-1', 1, .8, 0)], 'city': [(F + 'traffic-1', 1, 1, 0), (F + 'traffic-3', .92, .5, 0)], 'wind': [(O + 'wind-1', .9, 1.2, 0)], 'forest': [(O + 'forest-1', 1, 1, 0), (O + 'forest-5', .95, .35, 0)],
  'waves': [(O + f'ocean_wave-{(2, 4, 1, 3, 2, 4)[k]}', (.8, .72, .9, .76, .7, .85)[k], (1, .8, .9, .7, .9, .8)[k], k * 1900) for k in range(6)], 'tank': [(F + 'generator-1', .6, 1.2, 0), (S + 'engineCircular_001', .5, .3, 0)],
  'rain': [(O + 'rain-1', 1, 1, 0), (O + 'rain-2', .9, .5, 0)], 'crickets': [(O + 'crickets-1', 1, .8, 0), (O + 'crickets-4', .9, .7, 0)], 'desert': [(O + 'wind-4', .55, 1.2, 0), (O + 'wind-2', .5, .5, 2500)], 'murmur': [(O + 'crowd-1', .85, 1, 0)]}
WEIGHT = {'boom', 'stomp', 'collapse', 'explosion', 'thunder', 'clapL', 'clapM', 'roar', 'concrete', 'thud', 'cannon', 'heart', 'launch'}
LONG = {'collapse': 7, 'thunder': 6, 'panic': 6, 'rubble': 2.8, 'swing': .55, 'smack': .7, 'crack': .5, 'stress': 3.4, 'breath': 2.2, 'launch': 2.2, 'dog': 1.4, 'horn': .9, 'rip': 2, 'owl': 3}
def mix(item, loop=False):
    name, layers = item; base = name.split('~')[0]; cmd = ['ffmpeg', '-v', 'error', '-y']; fl = []
    for i, (f, r, v, d) in enumerate(layers):
        cmd += ['-i', f'{SRC}/{f}.mp3']; fl.append(f'[{i}]aresample=44100,aformat=channel_layouts=mono,silenceremove=start_periods=1:start_threshold=-50dB,asetrate={int(44100 * r)},aresample=44100,volume={v},adelay={d}[a{i}]')
    end = 11 if loop else LONG.get(base, 4); tail = f'atrim=0:{end}' + ('' if loop else f',afade=t=out:st={end * .72}:d={end * .28}')
    shape = 'loudnorm=I=-20:TP=-2' if loop else 'highpass=f=30' + (',highpass=f=130' if base in ('rubble', 'splinter', 'rattle', 'crack') else '') + (',equalizer=f=62:t=q:w=.8:g=-4,volume=2.2,asoftclip=type=tanh:param=1,equalizer=f=230:t=q:w=.8:g=3.5,equalizer=f=1900:t=q:w=.7:g=3.5' if base in WEIGHT else '') + ',acompressor=threshold=-16dB:ratio=2.5:attack=6:release=140:makeup=1.6,alimiter=limit=0.9:level=1'
    fl.append(''.join(f'[a{i}]' for i in range(len(layers))) + f'amix=inputs={len(layers)}:normalize=0:duration=longest,{tail},{shape},aresample=44100[o]')
    subprocess.run(cmd + ['-filter_complex', ';'.join(fl), '-map', '[o]', '-map_metadata', '-1', '-ac', '1', '-b:a', '64k', f'{OUT}/{name.replace("~", "-")}.mp3'], check=True)
pick = lambda d: [i for i in d.items() if not ONLY or i[0].split('~')[0] in ONLY]
with ThreadPoolExecutor(3) as ex:
    list(ex.map(mix, pick(M))); list(ex.map(lambda i: mix(i, True), pick(LOOPS)))
print(len(pick(M)) + len(pick(LOOPS)), 'sounds')
