"""Mixes the shipped sound effects from CC0 recordings (Kenney, OpenGameArt and Freesound, as packed in the
npm package game-sound-effects). Usage: python3 tools/build-sounds.py <package/public/sounds> public/snd
Each layer is (file, playback rate, volume, delay in ms). Low rates make real sounds big, the way film crews do it."""
import subprocess, sys
from concurrent.futures import ThreadPoolExecutor
SRC, OUT = sys.argv[1], sys.argv[2]
I, O, S, F, R = 'impact-sounds/', 'opengameart/', 'sci-fi-sounds/', 'freesound/', 'rpg-audio/'
M = {}
for n in range(3):
    M[f'thud~{n}'] = [(I + f'impactPunch_heavy_00{n}', .72, 1.2, 0), (I + f'impactSoft_heavy_00{n}', .6, 1, 0), (O + f'drum-{n+1}', .5, .35, 0)]
    M[f'concrete~{n}'] = [(I + f'impactMining_00{n}', .55, 1.3, 0), (I + f'impactMining_00{n+1}', .8, .7, 60), (O + f'ground_slam-{n+1}', .8, .8, 0), (I + f'impactPlate_heavy_00{n}', .45, .3, 20), (I + f'impactMining_00{4-n}', 1.1, .35, 190), (I + f'impactGeneric_light_00{n}', .9, .4, 330)]
    M[f'metal~{n}'] = [(I + f'impactMetal_heavy_00{n}', .6, 1, 0), (I + f'impactPlate_heavy_00{n}', .55, 1, 0), (I + f'impactTin_medium_00{n}', .7, .5, 45)]
    M[f'glass~{n}'] = [(I + f'impactGlass_heavy_00{n}', .85, 1.1, 0), (I + f'impactGlass_medium_00{n+1}', 1, .8, 70), (F + f'porcelain-{n+1}', 1.3, .5, 110), (I + f'impactGlass_light_00{n}', 1.1, .7, 230), (I + f'impactGlass_light_00{n+2}', 1.3, .5, 380)]
    M[f'stomp~{n}'] = [(I + f'footstep_concrete_00{n}', .5, 1.6, 0), (I + f'impactSoft_heavy_00{n}', .42, 1.4, 0), (O + f'ground_slam-{n+2}', .7, .7, 0), (I + f'impactMining_00{n}', 1.2, .22, 40)]
    M[f'step~{n}'] = [(I + f'footstep_concrete_00{n}', 1, 1.4, 0)]
    M[f'whoosh~{n}'] = [(O + f'whoosh-{n+1}', .8, 1, 0)]
    M[f'splash~{n}'] = [(O + f'splash-{n+1}', .5, 1.2, 0), (O + f'splash-{n+2}', .75, .8, 60), (O + 'ocean_wave-1', .8, .4, 150)]
for n in range(2):
    M[f'wood~{n}'] = [(I + f'impactWood_heavy_00{n}', .7, 1, 0), (I + f'impactPlank_medium_00{n}', .75, 1, 15), (O + f'wood_chop-{n+1}', .7, .8, 0), (O + f'twig_snap-{n+1}', .6, 1, 70), (I + f'impactPlank_medium_00{n+2}', .9, .6, 160)]
    M[f'crash~{n}'] = [(O + f'car_crash-{n+1}', .82, 1.3, 0), (I + f'impactPlate_heavy_00{n}', .45, .9, 0), (I + f'impactGlass_heavy_00{n}', .9, .5, 60)]
    M[f'explosion~{n}'] = [(S + f'explosionCrunch_00{n}', .5, 1.2, 0), (S + f'lowFrequency_explosion_00{n}', .75, 1.3, 0), (O + 'thunder-1', .8, .5, 90), (I + f'impactMining_00{n}', .7, .4, 420), (I + 'impactMetal_light_002', .9, .3, 610)]
    M[f'boom~{n}'] = [(S + f'lowFrequency_explosion_00{n}', .62, 1.4, 0), (O + f'ground_slam-{n+3}', .55, 1.1, 0), (S + f'explosionCrunch_00{n+2}', .42, .6, 0)]
    M[f'groan~{n}'] = [(R + f'creak{n+1}', .32, 1.4, 0), (R + f'creak{n+2}', .42, 1, 340), (F + f'gate-{n+1}', .4, .9, 200)]
    M[f'roar~{n}'] = [(O + f'roar-{n+1}', .62, 1.2, 0), (O + f'roar-{n+2}', .5, .9, 40), (O + f'zombie-{n+1}', .55, .6, 0), (S + 'spaceEngineLow_000', .5, .22, 0)]
    M[f'collapse~{n}'] = [(O + 'thunder-1', .55 + n * .08, 1, 0), (S + 'lowFrequency_explosion_000', .5, 1.3, 0)] + [(I + f'impactMining_00{(k * 3 + n) % 5}', .5 + (k * 7 % 5) * .13, .9 - k * .045, 120 + k * 230 + (k * 91 % 70)) for k in range(15)] + [(I + f'impactPlate_heavy_00{k}', .42, .4, 300 + k * 540) for k in range(5)] + [(I + f'impactPlank_medium_00{k}', .5, .5, 200 + k * 420) for k in range(5)] + [(I + 'impactGlass_heavy_001', .7, .35, 500), (I + 'impactGlass_heavy_003', .6, .3, 1300)]
M.update({
  'heart': [(O + 'heartbeat-1', .8, 1.4, 0)], 'grunt~0': [(O + 'roar-4', .72, 1.2, 0)], 'grunt~1': [(O + 'roar-5', .75, 1.2, 0)],
  'scream': [(O + 'scream-1', 1.05, 1, 0)], 'rip': [(O + 'zipper-1', .55, .7, 0), (O + 'paper-1', .6, 1.4, 0), (O + 'paper-3', .7, 1.2, 90)],
  'zap~0': [(O + 'gunshot-3', 1, 1.2, 0)], 'zap~1': [(O + 'gunshot-3', 1.12, 1.2, 0)], 'launch': [(O + 'whoosh-4', .5, 1.2, 0), (S + 'lowFrequency_explosion_001', .8, 1.1, 0), (I + 'impactMining_002', .6, .8, 0)],
  'palm~0': [(O + 'clap-1', .9, 1.4, 0), (O + 'slap-1', .8, .6, 0)], 'palm~1': [(O + 'clap-3', .85, 1.4, 0), (O + 'slap-1', .9, .5, 0)],
  # The thunder clap in three weights: a dry crack, a crack with body, and the sky falling in
  'clapS': [(O + 'slap-1', .55, 1.4, 0), (O + 'clap-2', .5, 1.2, 0), (S + 'explosionCrunch_001', .9, .6, 0), (O + 'whoosh-2', .7, .6, 30)],
  'clapM': [(O + 'slap-1', .42, 1.5, 0), (S + 'explosionCrunch_003', .62, 1, 0), (S + 'lowFrequency_explosion_001', .65, 1.3, 10), (O + 'whoosh-5', .5, .9, 60), (O + 'thunder-1', 1.1, .45, 90)],
  'clapL': [(O + 'slap-1', .34, 1.6, 0), (O + 'whip-1', .5, .8, 0), (S + 'explosionCrunch_000', .45, 1.2, 0), (S + 'lowFrequency_explosion_000', .5, 1.6, 0), (O + 'thunder-1', .7, 1.3, 50), (O + 'whoosh-4', .38, 1, 80), (O + 'wind-1', .6, .35, 250)],
  'cannon': [(O + 'gunshot-2', .5, 1.4, 0), (S + 'explosionCrunch_002', .6, .9, 0), (S + 'lowFrequency_explosion_001', .7, 1, 0)], 'rocket': [(S + 'thrusterFire_001', .8, 1, 0), (O + 'whoosh-3', .6, 1, 0), (O + 'hiss-1', .7, .5, 0)],
})
LOOPS = {'rotor': [(O + 'helicopter-1', .9, 1.2, 0)], 'siren': [(O + 'siren-1', 1, .8, 0)], 'city': [(F + 'traffic-1', 1, 1, 0)], 'wind': [(O + 'wind-1', .9, 1.2, 0)], 'forest': [(O + 'forest-1', 1, 1, 0)], 'waves': [(O + 'ocean_wave-2', .9, 1, 0)], 'tank': [(F + 'generator-1', .6, 1.2, 0), (S + 'engineCircular_001', .5, .3, 0)]}
def mix(item, loop=False):
    name, layers = item; cmd = ['ffmpeg', '-v', 'error', '-y']; fl = []
    for i, (f, r, v, d) in enumerate(layers):
        cmd += ['-i', f'{SRC}/{f}.mp3']; fl.append(f'[{i}]aresample=44100,aformat=channel_layouts=mono,silenceremove=start_periods=1:start_threshold=-50dB,asetrate={int(44100 * r)},aresample=44100,volume={v},adelay={d}[a{i}]')
    tail = 'atrim=0:9' if loop else 'atrim=0:' + ('5.5' if name.startswith('collapse') else '4')
    fl.append(''.join(f'[a{i}]' for i in range(len(layers))) + f'amix=inputs={len(layers)}:normalize=0:duration=longest,{tail},' + ('loudnorm=I=-20:TP=-2' if loop else 'highpass=f=24,acompressor=threshold=-18dB:ratio=3:attack=3:release=120:makeup=2,alimiter=limit=0.94:level=1') + ',aresample=44100[o]')
    subprocess.run(cmd + ['-filter_complex', ';'.join(fl), '-map', '[o]', '-ac', '1', '-b:a', '72k', f'{OUT}/{name.replace("~", "-")}.mp3'], check=True)
with ThreadPoolExecutor(4) as ex:
    list(ex.map(mix, M.items())); list(ex.map(lambda i: mix(i, True), LOOPS.items()))
print(len(M) + len(LOOPS), 'sounds')
