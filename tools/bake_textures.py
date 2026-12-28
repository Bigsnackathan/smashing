#!/usr/bin/env python3
"""Bakes every surface of the city into two texture stacks (see public/tex/CREDITS.md for the photographs it starts from).

    python3 -I tools/bake_textures.py <folder with fitout png maps> <folder with aframe-enviropacks assets> public/tex

Each layer is built like the real thing: a photographed material first, then parts with a height in millimetres, a roughness and a
metalness laid over it. Relief, shading in corners, rain streaks and worn edges are worked out from those heights.
  surface-a.webp  colour          surface-n.webp  relief x, relief y, roughness          surface-m.webp  glass or shade, metal
  detail.png      close-up grain: relief x, relief y, brightness, roughness
"""
import sys, os, glob
import numpy as np
from PIL import Image, ImageDraw, ImageFont

FIT, AF, OUT = sys.argv[1:4]
S, D = 1024, 512
rng = np.random.default_rng(7)
fx = np.fft.fftfreq(S)[None, :]; fy = np.fft.fftfreq(S)[:, None]; FR = np.sqrt(fx ** 2 + fy ** 2)

def blur(a, r, ry=None):
    k = np.exp(-2 * np.pi ** 2 * ((fx * r) ** 2 + (fy * (r if ry is None else ry)) ** 2)); return np.real(np.fft.ifft2(np.fft.fft2(a) * k)).astype(np.float32)
def noise(lo, hi=None, fall=1.0, sx=1.0, sy=1.0, seed=None):
    """Seamless noise with features lo..hi times across the tile, 0 to 1 around 0.5."""
    r = np.random.default_rng(seed) if seed is not None else rng; f = np.sqrt((fx * sx) ** 2 + (fy * sy) ** 2) * S; hi = hi or lo * 8
    k = np.where((f >= lo) & (f <= hi), 1 / np.maximum(f, 1) ** fall, 0); n = np.real(np.fft.ifft2(np.fft.fft2(r.standard_normal((S, S))) * k)); return np.clip(0.5 + n / (n.std() * 5), 0, 1).astype(np.float32)
def smooth(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def lin(c): c = np.asarray(c, np.float32); return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
def srgb(c): c = np.clip(c, 0, 1); return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)
def hexc(h): h = h.lstrip('#'); return lin([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)])

cache = {}
def photo(name):
    if name in cache: return cache[name]
    def one(p, mode='RGB'):
        return np.asarray(Image.open(p).convert(mode).resize((S, S), Image.LANCZOS), np.float32) / 255
    if '.' in name:
        a, n, mr = (one(f'{FIT}/{name}.{k}.png') for k in ('a', 'n', 'mr')); r = mr[..., 1]
    else:
        g = lambda *ks: next(p for p in sorted(glob.glob(f'{AF}/{name}*/*')) if any(k in os.path.basename(p) for k in ks)); a, n, r = one(g('diff', 'Color', 'olor')), one(g('nor', 'Normal')), one(g('rough', 'Rough'), 'L')
    n = n * 2 - 1; z = np.maximum(n[..., 2], 0.25); cache[name] = (lin(a), -n[..., 0] / z, n[..., 1] / z, r); return cache[name]
def tile(a, k):
    """k copies across: smaller, sharper, still seamless."""
    if k == 1: return a
    im = [Image.fromarray(a[..., i] if a.ndim == 3 else a) for i in range(a.shape[2] if a.ndim == 3 else 1)]; s = S // k; out = [np.asarray(i.resize((s, s), Image.LANCZOS)) for i in im]
    if S % k: out = [np.asarray(Image.fromarray(np.tile(o, (k, k))).resize((S, S), Image.LANCZOS)) for o in out]
    else: out = [np.tile(o, (k, k)) for o in out]
    return np.stack(out, -1) if a.ndim == 3 else out[0]

class Layer:
    """Everything known about one surface. Lengths across and down are shares of the tile, heights are millimetres."""
    def __init__(s, wide=4.0, tall=3.6):
        s.px = wide * 1000 / S; s.py = tall * 1000 / S; s.c = np.full((S, S, 3), 0.2, np.float32); s.h = np.zeros((S, S), np.float32); s.sx = np.zeros((S, S), np.float32); s.sy = s.sx.copy(); s.r = np.full((S, S), 0.8, np.float32); s.m = s.sx.copy(); s.g = s.sx.copy(); s.wet = s.sx.copy()
    def base(s, name, reps, color=None, keep=1.0, bump=1.0, rough=None):
        a, x, y, r = (tile(q, reps) for q in photo(name)); mean = a.reshape(-1, 3).mean(0); lum = a / mean
        if color is not None: t = hexc(color); a = t * (1 + (lum - 1) * keep)
        else: a = mean * (1 + (lum - 1) * keep)
        s.c[:] = np.clip(a, 0.004, 0.95); s.sx[:] = x * bump; s.sy[:] = y * bump; s.r[:] = r if rough is None else np.clip(rough + (r - r.mean()) * 0.9, 0.05, 1); return s
    def fill(s, color, rough=0.7, metal=0.0, vary=0.08):
        n = noise(3, 60); s.c[:] = hexc(color) * (1 + (n[..., None] - 0.5) * vary * 2); s.r[:] = rough + (noise(6, 120) - 0.5) * 0.18; s.m[:] = metal; return s
    def mask(s, x, y, w, h, bev=0.0):
        X = (np.arange(S) + 0.5) / S; ex = np.minimum(X - x, x + w - X); ey = np.minimum(X - y, y + h - X); e = 0.5 / S
        if bev <= 0: return np.outer(np.clip(ey / e * 0.5 + 0.5, 0, 1), np.clip(ex / e * 0.5 + 0.5, 0, 1)).astype(np.float32)
        return np.minimum(np.clip(ey / bev, 0, 1)[:, None], np.clip(ex / bev, 0, 1)[None, :]).astype(np.float32)
    def box(s, x, y, w, h, color=None, up=0.0, rough=0.5, metal=0.0, bev=0.004, vary=0.06, keep=0.0, level=None):
        """A part with bevelled edges standing up (or sunk) by `up` millimetres. level: height measured from the wall instead."""
        k = s.mask(x, y, w, h); b = s.mask(x, y, w, h, bev); b = b * b * (3 - 2 * b); s.h = s.h * (1 - k) + (level if level is not None else s.h + up * b) * k if level is None else s.h * (1 - b) + level * b
        if color is not None:
            n = noise(4, 90); s.c = s.c * (1 - k[..., None] * (1 - keep)) + hexc(color) * (1 + (n[..., None] - 0.5) * vary * 2) * k[..., None] * (1 - keep); s.r = s.r * (1 - k) + (rough + (n - 0.5) * 0.12) * k; s.m = s.m * (1 - k) + metal * k; s.sx *= 1 - k * (1 - keep); s.sy *= 1 - k * (1 - keep)
        return s
    def shade(s, x, y, w, h, a): s.c *= 1 - a * s.mask(x, y, w, h)[..., None]; return s
    def stain(s, amount=0.25, lo=2, seed=None, color=(0.05, 0.045, 0.04)):
        n = smooth(0.5, 0.85, noise(lo, lo * 24, 0.9, seed=seed))[..., None] * amount; s.c = s.c * (1 - n) + s.c * np.array(color, np.float32) * 6 * n; s.r = np.clip(s.r + n[..., 0] * 0.12, 0, 1); return s
    def streaks(s, amount=0.4, frm=None, color=(0.35, 0.32, 0.28), length=0.985):
        """Rain washes dirt down from every ledge."""
        src = frm if frm is not None else np.maximum(np.roll(s.h, -6, 0) * 0 + np.roll(s.h, 5, 0) - s.h, 0) / 40; src = np.clip(src, 0, 1) * smooth(0.35, 0.8, noise(24, 260, 0.5, sy=0.05)); acc = np.zeros(S, np.float32); out = np.zeros((S, S), np.float32)
        for pas in range(2):
            for y in range(S): acc = np.maximum(acc * length, src[y]); out[y] = acc
        out = blur(out, 1.2, 3) * (0.6 + 0.8 * noise(30, 300, 0.4, sy=0.04)); k = np.clip(out * amount, 0, 0.85)[..., None] * (1 - s.g[..., None]); s.c = s.c * (1 - k * (1 - np.array(color, np.float32))); s.r = np.clip(s.r + k[..., 0] * 0.15, 0, 1); return s
    def cracks(s, n, wide=2.2, deep=6, bright=0.3, seal=False):
        im = Image.new('L', (S * 3, S * 3)); d = ImageDraw.Draw(im)
        for _ in range(n):
            x, y, a = rng.random() * S, rng.random() * S, rng.random() * 6.3; pts = [(x, y)]
            for _ in range(rng.integers(14, 46)): a += rng.normal(0, 0.45); st = rng.uniform(6, 20); x += np.cos(a) * st; y += np.sin(a) * st; pts.append((x, y))
            for ox in range(3):
                for oy in range(3): d.line([(p + ox * S, q + oy * S) for p, q in pts], fill=255, width=int(round(wide * (3 if seal else 1))), joint='curve')
        k = np.asarray(im.crop((S, S, S * 2, S * 2)), np.float32) / 255; k = blur(k, 0.7)
        if seal: s.c = s.c * (1 - k[..., None] * 0.62); s.r = s.r * (1 - k * 0.5); s.h += k * 3
        else: s.c = s.c * (1 - k[..., None] * (1 - bright)); s.h -= k * deep
        return s
    def windows(s, rects, frame, mull=(2, 2), sill='#d2c9ba', metal=0.0, lintel=None, deep=95, fr=0.016, curtain=False):
        for u0, v0, u1, v1 in rects:
            x, y, w, h = u0, 1 - v1, u1 - u0, v1 - v0; f = fr; ex, ey = f * 1.0, f * 1.1
            if lintel: s.box(x - 0.035, y - 0.075, w + 0.07, 0.07, lintel, 28, 0.75, bev=0.006, keep=0.25)
            s.box(x - ex - f, y - ey - f, w + 2 * (ex + f), h + 2 * (ey + f), None, level=-deep * 0.55, bev=0.0035); s.shade(x - ex - f, y - ey - f, w + 2 * (ex + f), h + 2 * (ey + f), 0.45)
            s.box(x - f, y - f, w + 2 * f, h + 2 * f, frame, level=-deep * 0.45, rough=0.42, metal=metal, bev=0.003); s.pane(x, y, w, h, deep)
            for i in range(1, mull[0]): s.bar(x + w * i / mull[0] - f * 0.4, y, f * 0.8, h, frame, deep, metal)
            for i in range(1, mull[1]): s.bar(x, y + h * i / mull[1] - f * 0.45, w, f * 0.9, frame, deep, metal)
            if sill: s.box(x - f * 3, y + h + f, w + f * 6, f * 2.6, sill, level=62, rough=0.78, bev=0.005)
        return s
    def pane(s, x, y, w, h, deep):
        k = s.mask(x, y, w, h); s.c = s.c * (1 - k[..., None]) + 0.03 * k[..., None]; s.h = s.h * (1 - k) - deep * k; s.g = np.maximum(s.g, k); s.m *= 1 - k; s.sx *= 1 - k; s.sy *= 1 - k
        e = 1 - s.mask(x, y, w, h, 0.05); low = np.clip((np.arange(S)[:, None] / S - (y + h * 0.6)) / (h * 0.4), 0, 1) ** 2; dirt = np.clip(e * 0.5 + low * 0.35, 0, 1) * smooth(0.3, 0.8, noise(5, 160)); s.r = s.r * (1 - k) + (0.035 + dirt * 0.3) * k
    def bar(s, x, y, w, h, color, deep, metal): k = s.mask(x, y, w, h); s.g *= 1 - k; s.box(x, y, w, h, color, level=-deep * 0.5, rough=0.42, metal=metal, bev=0.003)
    def bolts(s, pts, r=0.008, up=7, color=None):
        X = (np.arange(S) + 0.5) / S
        for u, v in pts:
            q = ((X[None, :] - u) ** 2 + (X[:, None] - v) ** 2) / r ** 2; k = np.clip(1 - q, 0, 1).astype(np.float32); s.h += np.sqrt(k) * up
            if color: e = (k > 0).astype(np.float32)[..., None]; s.c = s.c * (1 - e) + hexc(color) * e
        return s
    def wear(s, amount=0.5, color=(0.55, 0.53, 0.5), metal=0.0):
        """Edges lose their paint first."""
        e = np.clip((s.h - blur(s.h, 4)) / 10, 0, 1) * smooth(0.4, 0.75, noise(12, 300)) * amount * (1 - s.g); s.c = s.c * (1 - e[..., None]) + np.array(color, np.float32) * e[..., None]; s.m = np.maximum(s.m, e * metal); return s
    def text(s, t, y, size, color, up=10, font=None):
        f = ImageFont.truetype(FONT, int(size * S)); im = Image.new('L', (S, S)); d = ImageDraw.Draw(im); b = d.textbbox((0, 0), t, font=f); w = b[2] - b[0]
        if w > S * 0.84: f = ImageFont.truetype(FONT, int(size * S * S * 0.84 / w)); b = d.textbbox((0, 0), t, font=f); w = b[2] - b[0]
        d.text((S / 2 - w / 2 - b[0], y * S - (b[3] + b[1]) / 2), t, font=f, fill=255); k = np.asarray(im, np.float32) / 255; s.c = s.c * (1 - k[..., None]) + hexc(color) * k[..., None]; s.h += blur(k, 1.2) * up; s.r = s.r * (1 - k) + 0.4 * k; return s
    def done(s):
        gx = (np.roll(s.h, -1, 1) - np.roll(s.h, 1, 1)) / (2 * s.px); gy = (np.roll(s.h, -1, 0) - np.roll(s.h, 1, 0)) / (2 * s.py); lim = 1.6; X = np.clip(gx, -lim, lim) + s.sx; Y = np.clip(gy, -lim, lim) + s.sy; z = 1 / np.sqrt(1 + X * X + Y * Y); nx, ny = -X * z, Y * z # y points up
        ao = np.ones((S, S), np.float32)
        for r, k in ((3, 0.35), (10, 0.45), (30, 0.35)): ao *= 1 - np.clip((blur(s.h, r) - s.h) / 90, 0, 1) * k
        nx, ny = nx * (1 - s.g), ny * (1 - s.g); return s.c, nx, ny, np.clip(s.r, 0.02, 1), np.clip(s.m, 0, 1), np.clip(ao, 0, 1), s.g

FONT = next((p for p in ['/usr/share/fonts/truetype/dejavu/DejaVuSansCondensed-Bold.ttf', '/usr/share/fonts/truetype/liberation/LiberationSansNarrow-Bold.ttf', '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf'] + sorted(glob.glob('/usr/share/fonts/**/*Bold*.ttf', recursive=True)) if os.path.exists(p)), None)
W = {'BRICK_WIN': [(.26, .26, .74, .82)], 'BRICK_TWIN': [(.12, .24, .42, .82), (.58, .24, .88, .82)], 'OFFICE': [(.05, .3, .95, .84)], 'CURTAIN': [(.03, .05, .97, .95)], 'CURTAIN_DARK': [(.03, .24, .97, .96)], 'STONE_WIN': [(.28, .16, .72, .88)], 'METAL_WIN': [(.12, .58, .88, .84)], 'SHOP_A': [(.07, .12, .93, .66)], 'SHOP_B': [(.05, .06, .95, .64)], 'SHOP_C': [(.08, .14, .92, .66)], 'SIDING_WIN': [(.3, .32, .7, .8)], 'STUCCO_WIN': [(.22, .3, .78, .8)], 'LOBBY': [(.04, .03, .96, .86)], 'VICTORIAN': [(.14, .24, .42, .8), (.58, .24, .86, .8)], 'DECO': [(.12, .2, .38, .9), (.62, .2, .88, .9)]}
ORDER = 'BRICK_WIN BRICK_TWIN OFFICE CURTAIN CURTAIN_DARK STONE_WIN METAL METAL_WIN SHOP_A SHOP_B SIDING_WIN SIDING_DOOR LOBBY ROLLDOOR BRICK STUCCO ASPHALT ROAD CROSSWALK SIDEWALK GRASS PARKING DIRT ROOF SHINGLE RUBBLE CARPET PLASTER SHOP_C WOOD CONCRETE STUCCO_WIN SAND REDROCK LITTER VICTORIAN DECO STEEL BUNKER HAZARD FLOOR'.split()

def brick(c=None, k=1.0): return Layer().base('wall.brick-red', 3, c, k, 1.5, 0.86)
def brick2(c=None, k=1.1): return Layer().base('wall.brick-white', 2, c, k, 1.5, 0.88)
def concrete(c, reps=1, k=1.0): return Layer().base('wall.concrete', reps, c, k, 1.0, 0.82).stain(0.22, 3)
def stone(c, k=1.2, reps=2): return Layer().base('wall.stone', reps, c, k, 1.6, 0.72)
def stucco(c): return Layer().base('wall.plaster-clay', 2, c, 0.9, 1.5, 0.93).stain(0.16, 2)
def corrugated(c):
    s = Layer().fill(c, 0.42, 0.75, 0.05); X = (np.arange(S) / S * 32) % 1; s.h += (np.cos(X * 2 * np.pi) * 16)[None, :]; s.box(0, 0.495, 1, 0.012, None, 6); s.bolts([(i / 16 + 1 / 64, 0.503) for i in range(16)], 0.005, 4)
    rust = smooth(0.62, 0.85, noise(3, 200, 0.9)) * (0.4 + 0.6 * smooth(0.4, 0.8, noise(10, 200, 0.4, sy=0.06))); s.c = s.c * (1 - rust[..., None]) + np.array([0.20, 0.075, 0.03]) * (0.6 + 0.8 * noise(40, 400)[..., None]) * rust[..., None]; s.m *= 1 - rust; s.r = s.r * (1 - rust) + 0.92 * rust; return s.streaks(0.35)
def asphalt(wide=8.0, tall=8.0, c='#4a4a4b'):
    s = Layer(wide, tall); n, f = noise(2, 40, 1.0), noise(120, 500, 0.0); s.c[:] = hexc(c) * (0.72 + 0.56 * n[..., None]) * (0.8 + 0.4 * f[..., None]) * np.array([1.02, 1.0, 0.97]); s.r[:] = 0.88 - 0.1 * n; s.h += f * 5
    s.stain(0.3, 4).cracks(7, 1.6, 7, 0.3).cracks(3, 2.0, 0, seal=True); return s
def paint(s, x, y, w, h, c, worn=0.55):
    k = s.mask(x, y, w, h) * (1 - smooth(0.52, 0.68, noise(30, 480, 0.5)) * worn); k = k[..., None]; s.c = s.c * (1 - k) + hexc(c) * (0.8 + 0.25 * noise(20, 200)[..., None]) * k; s.r = s.r * (1 - k[..., 0]) + 0.62 * k[..., 0]; s.h += k[..., 0] * 1.5; return s
def shop(wall, key, sign, ink, name, aw):
    s = wall; s.box(0, 0.93, 1, 0.07, '#4a4744', 25, 0.7); s.windows(W[key], '#26292d', (3, 1), None, 0.5, deep=120, fr=0.014); s.box(0.02, 0.022, 0.96, 0.165, sign, 90, 0.38, 0.1, 0.006); s.box(0.03, 0.034, 0.94, 0.141, sign, -10, 0.45, 0.1, 0.003); s.text(name, 0.106, 0.1, ink, 22)
    for i in range(12): s.box(0.03 + i * 0.94 / 12, 0.215, 0.94 / 12, 0.1, aw[i % 2], 130, 0.92, 0, 0.03)
    s.box(0.03, 0.305, 0.94, 0.03, aw[0], 150, 0.92, 0, 0.012); s.shade(0.03, 0.335, 0.94, 0.04, 0.55); return s.streaks(0.3).stain(0.12)
def siding(c, n=22, s=None):
    s = s or Layer(); s.fill(c, 0.55, 0, 0.05); y = (np.arange(S) / S * n) % 1; s.h += (y * 18)[:, None]; g = noise(20, 400, 0.4, sx=0.06); s.h += g * 1.5; s.c *= (0.93 + 0.14 * g)[..., None]; s.shade(0, 0, 0, 0, 0); s.c *= (1 - 0.45 * np.clip((0.07 - y) / 0.07, 0, 1))[:, None, None]; return s

def make(n):
    if n == 'BRICK_WIN': s = brick('#84493a'); s.box(0, 0.965, 1, 0.035, '#b9ab97', 30, 0.8, keep=0.3); return s.windows(W[n], '#e6dfcf', (2, 2), '#c9bfae', lintel='#c3b7a3').streaks(0.5).stain(0.15)
    if n == 'BRICK_TWIN': s = brick2('#93705c'); s.box(0, 0.965, 1, 0.035, '#6f6257', 26, 0.8, keep=0.3); return s.windows(W[n], '#34302b', (1, 2), '#a89b88', lintel='#a2927e').streaks(0.5).stain(0.15)
    if n == 'BRICK': return brick('#80483a').stain(0.3).streaks(0.35, noise(8, 80) * 0.5)
    if n == 'OFFICE':
        s = concrete('#b8b0a2', 1, 1.1); s.box(0, 0.0, 1, 0.055, '#9a9387', 45, 0.8, keep=0.5); s.box(0, 0.75, 1, 0.022, '#c9c2b4', 40, 0.75, keep=0.4); s.box(0, 0.8, 0.496, 0.18, None, 14, bev=0.006); s.box(0.504, 0.8, 0.496, 0.18, None, 14, bev=0.006); return s.windows(W[n], '#2c3035', (4, 1), None, 0.6, deep=130).streaks(0.6)
    if n == 'CURTAIN': return Layer().fill('#8d979d', 0.34, 0.85, 0.03).windows(W[n], '#b9c1c6', (3, 2), None, 0.85, deep=60).streaks(0.15)
    if n == 'CURTAIN_DARK': s = Layer().fill('#23272c', 0.3, 0.7, 0.04); s.box(0.01, 0.79, 0.98, 0.18, '#343c44', 18, 0.22, 0.6); return s.windows(W[n], '#14171a', (2, 1), None, 0.7, deep=70).streaks(0.15)
    if n == 'STONE_WIN':
        s = stone('#cbbd9f').stain(0.2); s.box(0.165, 0, 0.055, 1, '#d8ccb2', 55, 0.7, keep=0.4, bev=0.01); s.box(0.78, 0, 0.055, 1, '#d8ccb2', 55, 0.7, keep=0.4, bev=0.01); s.box(0, 0.955, 1, 0.045, '#d8ccb2', 70, 0.7, keep=0.4, bev=0.01); return s.windows(W[n], '#3e372e', (2, 3), '#d6cab0', deep=140, lintel='#dccfb4').streaks(0.55)
    if n == 'METAL': return corrugated('#9aa4a9')
    if n == 'METAL_WIN': return corrugated('#9aa4a9').windows(W[n], '#444b4f', (5, 1), '#7a8286', 0.7).streaks(0.3)
    if n == 'ROLLDOOR':
        s = corrugated('#a3aaac'); s.box(0.08, 0.1, 0.84, 0.9, '#4c5357', level=-60, rough=0.5, metal=0.6)
        for i in range(18): s.box(0.11, 0.13 + i * 0.048, 0.78, 0.045, '#9ba4a8', 26, 0.45, 0.5, 0.012)
        s.box(0.08, 0.95, 0.84, 0.035, '#d9a514', 14, 0.6); return s.wear(0.7, (0.4, 0.4, 0.4), 0.8).streaks(0.4).stain(0.2)
    if n == 'SHOP_A': return shop(brick('#6a4434'), n, '#0f3634', '#f5e9c8', 'NOODLE & CO-OP', ['#b03125', '#e8dcc4'])
    if n == 'SHOP_B': return shop(Layer().base('wall.plaster-white', 1, '#3c4046', 1, 1.4, 0.8), n, '#dba91c', '#17181a', 'IRON ALLEY GYM', ['#1d1f22', '#dba91c'])
    if n == 'SHOP_C': return shop(brick2('#857a6e'), n, '#22314a', '#f4f4f0', 'CORNER RECORDS', ['#25548c', '#e2e2dc'])
    if n == 'SIDING_WIN': return siding('#d6d2c6').windows(W[n], '#f2f1ec', (2, 2), '#efeee8', deep=60, lintel='#efeee8').streaks(0.35)
    if n == 'SIDING_DOOR':
        s = siding('#d6d2c6'); s.box(0.29, 0.26, 0.42, 0.74, '#efeee8', 40, 0.5); s.box(0.34, 0.32, 0.32, 0.68, '#6b2a20', level=-20, rough=0.35)
        for x, y in ((.38, .37), (.52, .37), (.38, .6), (.52, .6)): s.box(x, y, 0.1, 0.18, '#61261d', -14, 0.35, bev=0.012)
        s.bolts([(0.622, 0.672)], 0.014, 30, '#c9a23a'); return s.streaks(0.3)
    if n == 'STUCCO': return stucco('#d3c5ac').cracks(4, 1.3, 5, 0.55).streaks(0.35, noise(5, 60) * 0.4)
    if n == 'STUCCO_WIN': return stucco('#d3c5ac').windows(W[n], '#54382a', (3, 1), '#c8b694', deep=110, lintel='#6e4c34').streaks(0.5)
    if n == 'LOBBY': s = stone('#5c6063', 1.0, 1); s.r *= 0.35; s.box(0, 0, 1, 0.11, '#cfd3d4', 90, 0.25, 0.85, 0.008); return s.windows(W[n], '#cfd5d7', (4, 1), None, 0.9, deep=90)
    if n == 'ASPHALT': return asphalt()
    if n in ('ROAD', 'CROSSWALK'):
        s = asphalt(14, 8)
        for u in (0.10, 0.21, 0.32, 0.6, 0.71, 0.83): w = np.exp(-(((np.arange(S) + 0.5) / S - u - 0.02) / 0.028) ** 2)[None, :].astype(np.float32); s.c *= (1 - w * 0.2)[..., None]; s.r = np.clip(s.r - w * 0.16, 0, 1) # polished and blackened where wheels run
        for u in (0.155, 0.27, 0.655, 0.77): w = np.exp(-(((np.arange(S) + 0.5) / S - u - 0.02) / 0.02) ** 2)[None, :].astype(np.float32) * smooth(0.35, 0.8, noise(6, 90, sy=0.15)); s.c *= (1 - w * 0.3)[..., None]; s.r -= w * 0.22 # oil
        if n == 'ROAD':
            for x, w, c in ((.489, .007, '#d6a11f'), (.504, .007, '#d6a11f'), (.018, .006, '#c4c4bc'), (.976, .006, '#c4c4bc')): paint(s, x, -1, w, 3, c)
            for x in (.247, .744): paint(s, x, 0.1, 0.009, 0.4, '#d6d6ce')
            for y in (0, 1): s.box(0, y - 0.002, 1, 0.004, '#1b1b1b', -3, 0.9)
        else:
            for i in range(14): paint(s, 0.02 + i * 0.07, 0.08, 0.036, 0.84, '#dadad2')
        return s
    if n == 'PARKING':
        s = asphalt()
        for x in (0, .328, .66): paint(s, x, -1, 0.012, 3, '#d6d6ce')
        return s
    if n == 'SIDEWALK':
        s = Layer(6, 6).base('wall.plaster-white', 2, '#a29d93', 1.3, 1.0, 0.86).stain(0.35, 3); f = noise(120, 500, 0.0); s.c *= (0.86 + 0.28 * f)[..., None]; s.h += f * 3
        for i in range(4):
            for j in range(4): k = s.mask(i / 4, j / 4, 0.25, 0.25)[..., None]; s.c *= 1 + (rng.random() - 0.5) * 0.16 * k; s.h += k[..., 0] * rng.uniform(0, 4)
            s.box(i / 4 - 0.004, -1, 0.008, 3, '#5a554c', -11, 0.95); s.box(-1, i / 4 - 0.004, 3, 0.008, '#5a554c', -11, 0.95)
        X = np.arange(S) / S
        for _ in range(26): u, v, r = rng.random(), rng.random(), rng.uniform(0.004, 0.009); q = ((X[None, :] - u) ** 2 + (X[:, None] - v) ** 2) / r ** 2; s.c *= 1 - 0.5 * np.clip(1.4 - q, 0, 1)[..., None] # old chewing gum
        return s.cracks(4, 1.5, 6, 0.35)
    if n == 'GRASS':
        s = Layer(6, 6); im = np.zeros((S, S), np.float32); hue = noise(3, 60); b1, b2 = noise(60, 500, 0.0, sx=0.3), noise(60, 500, 0.0, sy=0.3); b = np.maximum(b1, b2); s.c[:] = (hexc('#3d5320') * (1 - hue[..., None]) + hexc('#7c8440') * hue[..., None]) * (0.35 + 1.5 * smooth(0.35, 0.85, b)[..., None]); d = smooth(0.62, 0.8, noise(3, 90))[..., None] * 0.6; s.c = s.c * (1 - d) + hexc('#7a6748') * (0.5 + noise(40, 400)[..., None]) * d; s.h += b * 60; s.r[:] = 0.95; return s
    if n == 'DIRT': return Layer(6, 6).base('forrest_ground_03', 2, '#86694a', 1.3, 1.4, 0.94).stain(0.25)
    if n == 'ROOF':
        s = Layer(6, 6).base('wall.plaster-white', 2, '#66625c', 1.2, 0.8, 0.95).stain(0.45, 2); f = noise(100, 500, 0.0); s.c *= (0.6 + 0.8 * f)[..., None]; s.h += f * 8
        for x in (0, .5): s.box(x - 0.012, -1, 0.024, 3, '#4b4845', 6, 0.7); s.box(-1, x - 0.012, 3, 0.024, '#4b4845', 6, 0.7)
        return s
    if n == 'SHINGLE':
        s = Layer(); s.fill('#4a3a35', 0.93, 0, 0.1)
        for r in range(20):
            for c in range(-1, 14): s.box(((c + (r % 2) * 0.5) / 13) + 0.001, r / 20, 1 / 13 - 0.003, 0.05, (lambda k: '#%02x%02x%02x' % tuple(int(v * k * w) for v, w in zip((80, 66, 60), (1, rng.uniform(0.93, 1.04), rng.uniform(0.9, 1.06)))))(rng.uniform(0.68, 1.25)), 6 + rng.uniform(0, 6), 0.95, vary=0.2)
        y = (np.arange(S) / S * 20) % 1; s.h += (y * 14)[:, None]; s.c *= (0.55 + 0.45 * np.clip(y * 5, 0, 1))[:, None, None] * (0.75 + 0.5 * noise(150, 500, 0.0))[..., None]; return s.stain(0.25)
    if n == 'RUBBLE':
        s = Layer(4, 4).base('wall.concrete', 1, '#8f877c', 1.2, 1, 0.93); a = noise(24, 200, 0.5); b = noise(9, 90, 0.7); s.h += (np.abs(a - 0.5) * 130 + b * 90); s.c *= (0.55 + 0.9 * b)[..., None] * (0.7 + 1.4 * np.abs(a - 0.5) * 2)[..., None]; k = smooth(0.7, 0.8, noise(14, 120))[..., None]; s.c = s.c * (1 - k) + hexc('#7b4636') * k; return s
    if n == 'CARPET': s = Layer().fill('#4f5a66', 0.97, 0, 0.1); w = noise(200, 500, 0.0); s.h += w * 5; s.c *= (0.8 + 0.4 * w)[..., None]; [s.box(i / 4, j / 4, 0.25, 0.25, None, 1.5, bev=0.003) or s.shade(i / 4, j / 4, 0.25, 0.25, 0.12) for i in range(4) for j in range(4) if (i + j) % 2]; return s.stain(0.2)
    if n == 'PLASTER': s = Layer().base('wall.plaster-white', 1, '#d0c8ba', 0.7, 1.2, 0.86).stain(0.12); s.box(0, 0.95, 1, 0.05, '#7d7264', 22, 0.5, bev=0.008); return s
    if n == 'WOOD': s = Layer().base('WoodFloor041', 1, '#94683f', 1.2, 1.6, 0.42); return s.stain(0.15)
    if n == 'CONCRETE':
        s = concrete('#a5a096', 1, 1.2); s.box(0.498, -1, 0.004, 3, '#5d594f', -8, 0.95); s.box(-1, 0.498, 3, 0.004, '#5d594f', -8, 0.95); s.bolts([(x, y) for x in (.12, .38, .62, .88) for y in (.12, .38, .62, .88)], 0.0085, -14); return s.cracks(4, 1.4, 6, 0.4).streaks(0.4, noise(6, 60) * 0.5).stain(0.2)
    if n == 'SAND':
        s = Layer(6, 6).base('sandstone_cracks', 1, '#c79767', 0.5, 0.35, 0.95); y = np.arange(S) / S * 26 * 2 * np.pi; w = np.sin(y[:, None] + 6 * (noise(2, 9, 1.4) - 0.5) * 6); s.h += w * 9 * noise(2, 10); s.c *= (1 + 0.07 * w)[..., None]; f = noise(150, 500, 0.0); s.c *= (0.86 + 0.28 * f)[..., None]; s.h += f * 3; return s
    if n == 'REDROCK':
        s = Layer(12, 9).base('sandstone_cracks', 2, '#9c4c2d', 1.2, 1.6, 0.93); y = np.arange(S) / S; w = noise(2, 12, 1.2); st = noise(10, 90, 0.5, sx=0.02); st = np.take_along_axis(st, ((np.arange(S)[:, None] + (w * 60).astype(int)) % S), 0); s.h += st * 420; s.c *= (0.5 + 1.0 * st)[..., None]; k = smooth(0.6, 0.7, st)[..., None]; s.c = s.c * (1 - k * 0.5) + hexc('#c98a5c') * k * 0.5; return s.cracks(12, 2.6, 60, 0.3)
    if n == 'LITTER': s = Layer(6, 6).base('forrest_ground_03', 2, '#46351f', 1.4, 1.6, 0.96); a = np.maximum(noise(70, 420, 0.1, sx=0.35), noise(70, 420, 0.1, sy=0.35)); s.h += a * 40; s.c *= (0.4 + 1.3 * a)[..., None]; k = smooth(0.58, 0.72, noise(6, 160))[..., None] * 0.6; s.c = s.c * (1 - k) + hexc('#4d5a24') * (0.4 + a[..., None]) * k; return s
    if n == 'VICTORIAN':
        s = siding('#e6e2d9'); s.box(0, 0, 1, 0.05, '#f6f4ee', 120, 0.5, bev=0.012)
        for i in range(16): s.box(i / 16 + 0.012, 0.055, 0.032, 0.055, '#efece4', 90, 0.5, bev=0.006)
        for u in (.28, .72):
            for k in range(8): s.box(u - 0.2 + k * 0.022, 0.2 - (k + 1) * 0.0095, 0.4 - k * 0.044, 0.0105, '#f6f4ee', 60, 0.5, bev=0.003)
            s.box(u - 0.185, 0.185, 0.37, 0.64, '#f6f4ee', 45, 0.5, bev=0.006)
        s.box(0.485, 0.12, 0.03, 0.88, '#f3f0e8', 50, 0.5, bev=0.008); return s.windows(W[n], '#f8f6f0', (1, 2), '#f6f4ee', deep=80).streaks(0.3)
    if n == 'DECO':
        s = stone('#c4b596', 1.1).stain(0.2)
        for x, w in ((0, .04), (.44, .12), (.96, .04)): s.box(x, -1, w, 3, '#d8ccb3', 110, 0.68, keep=0.35, bev=0.012)
        s.box(0.485, -1, 0.03, 3, '#dfd4bd', 40, 0.65, bev=0.008)
        for x in (.12, .62):
            for i in range(5): s.box(x, 0.82 + i * 0.03, 0.26, 0.026, ['#5d5140', '#a08a5c'][i % 2], [18, 50][i % 2], 0.4, [0.1, 0.7][i % 2], 0.005)
        return s.windows(W[n], '#453d31', (2, 3), None, 0.3, deep=130).streaks(0.45)
    if n == 'STEEL':
        s = Layer(2, 2).fill('#dcd9d4', 0.48, 0.25, 0.06); s.box(-1, 0.49, 3, 0.012, '#5b5752', -8, 0.8); s.box(0.49, -1, 0.012, 3, '#5b5752', -8, 0.8); e = (0.03, 0.46, 0.54, 0.97); s.bolts([(i / 16 + 0.03, y) for i in range(16) for y in e] + [(x, i / 16 + 0.03) for i in range(16) for x in e], 0.0085, 9)
        k = smooth(0.62, 0.8, noise(3, 260, 0.8))[..., None]; s.c = s.c * (1 - k) + np.array([0.19, 0.07, 0.028]) * (0.5 + noise(50, 400)[..., None]) * k; s.r = s.r * (1 - k[..., 0]) + 0.93 * k[..., 0]; return s.streaks(0.5, k[..., 0] * 0.6, (0.4, 0.2, 0.11)).wear(0.5, (0.4, 0.38, 0.35), 0.7)
    if n == 'BUNKER': return concrete('#9f917a', 1, 1.3).cracks(5, 1.6, 8, 0.4).streaks(0.6, noise(8, 80) * 0.7).stain(0.35)
    if n == 'HAZARD': s = Layer(2, 2).fill('#d8a51b', 0.5, 0.1, 0.06); y, x = np.mgrid[0:S, 0:S] / S; k = ((x + y) * 4 % 1 < 0.5).astype(np.float32); k = blur(k, 0.8)[..., None]; s.c = s.c * (1 - k) + 0.012 * k; s.h += k[..., 0] * 0.6; s.wear(1); w = smooth(0.62, 0.72, noise(5, 300))[..., None] * 0.7; s.c = s.c * (1 - w) + 0.18 * w; s.r += w[..., 0] * 0.2; return s.stain(0.35)
    if n == 'FLOOR':
        s = Layer(3, 3).base('wall.stone', 1, '#7d776d', 1.3, 0.2, 0.2); s.r = 0.1 + 0.22 * smooth(0.45, 0.8, noise(3, 90)); k = noise(5, 200, 0.9, sx=0.4); s.c *= (0.7 + 0.6 * k)[..., None]
        for i in range(3): s.box(i / 3 - 0.002, -1, 0.004, 3, '#3b3834', -2, 0.8); s.box(-1, i / 3 - 0.002, 3, 0.004, '#3b3834', -2, 0.8)
        return s
    raise KeyError(n)

def small(a): return np.asarray(Image.fromarray(np.asarray(a, np.float32)).resize((D, D), Image.BOX))
def main():
    A, N, M = [], [], []; pick = sys.argv[4].split(',') if len(sys.argv) > 4 else None
    for i, n in enumerate(ORDER):
        if pick and n not in pick: continue
        c, nx, ny, r, m, ao, g = make(n).done(); c = np.stack([small(c[..., k]) for k in range(3)], -1); nx, ny, m, ao, g = (small(q) for q in (nx, ny, m, ao, g)); r = np.sqrt(small(r * r)); A.append((srgb(c) * 255 + 0.5).astype(np.uint8)); N.append((np.stack([nx * 0.5 + 0.5, ny * 0.5 + 0.5, r], -1) * 255 + 0.5).clip(0, 255).astype(np.uint8)); mask = np.where(g > 0.5, 0.5 + g * 0.5, ao * 0.49); M.append((np.stack([mask, m, mask * 0], -1) * 255 + 0.5).clip(0, 255).astype(np.uint8)); print(i, n, 'mean', c.reshape(-1, 3).mean(0).round(3), 'rough', r.mean().round(2), flush=True)
    sheet = lambda l: np.concatenate(l, 0)
    if pick: Image.fromarray(np.concatenate([np.concatenate(l, 1) for l in (A, N, M)], 0)).save(f'{OUT}/pick.png'); return
    # Eight across keeps every side below the limit of the format
    grid = lambda l: np.concatenate([np.concatenate(l[k:k + 8], 1) for k in range(0, len(l), 8)], 0)
    while len(A) % 8:
        for l in (A, N, M): l.append(np.zeros_like(l[0]))
    Image.fromarray(grid(A)).save(f'{OUT}/surface-a.webp', quality=90, method=6); Image.fromarray(grid(N)).save(f'{OUT}/surface-n.webp', quality=92, method=6); Image.fromarray(grid(M)).save(f'{OUT}/surface-m.webp', quality=90, method=6)
    det = []
    def grain(h, light, rough, k): gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * k; gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * k; z = 1 / np.sqrt(1 + gx * gx + gy * gy); det.append(np.stack([small(-gx * z) * 0.5 + 0.5, small(gy * z) * 0.5 + 0.5, np.clip(small(light), 0, 1), np.clip(small(rough), 0, 1)], -1))
    X = np.mgrid[0:S, 0:S].astype(np.float32); pts = rng.random((2600, 2)) * S; near, idx = np.full((S, S), 1e9, np.float32), np.zeros((S, S), np.int32) # stones pressed into tar
    for i, (px, py) in enumerate(pts):
        R = 34; ys = (np.arange(int(py) - R, int(py) + R)) % S; xs = (np.arange(int(px) - R, int(px) + R)) % S; dy = np.arange(-R, R)[:, None] - (py - int(py)); dx = np.arange(-R, R)[None, :] - (px - int(px)); d = (dx * dx + dy * dy).astype(np.float32); sub = near[np.ix_(ys, xs)]; k = d < sub; sub = np.where(k, d, sub); near[np.ix_(ys, xs)] = sub; j = idx[np.ix_(ys, xs)]; idx[np.ix_(ys, xs)] = np.where(k, i, j)
    tone = rng.random(len(pts)).astype(np.float32)[idx]; top = np.clip(1 - np.sqrt(near) / 13, 0, 1) ** 0.6 * (0.3 + 0.7 * rng.random(len(pts)).astype(np.float32)[idx]); fine = noise(100, 500, 0.0); grain(top * 9 + fine * 3, 0.22 + top * 0.42 * (0.5 + tone) + fine * 0.18, 0.62 - top * 0.25, 0.32)
    p = noise(30, 500, 0.5); pit = smooth(0.74, 0.84, noise(40, 300, 0.2)); grain(p * 7 - pit * 7 + fine * 2, 0.25 + p * 0.45 + fine * 0.18 - pit * 0.28, 0.4 + p * 0.2, 0.4)
    sc = np.maximum(smooth(0.72, 0.85, noise(40, 500, 0.0, sx=0.02)), smooth(0.74, 0.86, noise(40, 500, 0.0, sy=0.025))); q = noise(4, 200); grain(fine * 0.8 - sc * 1.4, 0.36 + q * 0.22 + sc * 0.18, 0.28 + q * 0.4 - sc * 0.1, 0.35)
    a = np.maximum(noise(30, 400, 0.2, sx=0.25), noise(30, 400, 0.2, sy=0.25)); grain(a * 16 + fine * 3, 0.02 + 0.85 * a, 0.5 + fine * 0.1, 0.35)
    out = np.concatenate([np.concatenate(det[:2], 1), np.concatenate(det[2:], 1)], 0); Image.fromarray((out[..., :3] * 255 + 0.5).astype(np.uint8)).save(f'{OUT}/detail.webp', quality=92, method=6); print('detail rough', [d[..., 3].mean().round(2) for d in det], 'light', [d[..., 2].mean().round(3) for d in det])
main()
