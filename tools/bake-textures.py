"""Shrinks and packs the CC0 MakeHuman textures: python3 -I tools/bake-textures.py <textures folder> <output folder> <work folder of bake-people.mjs>"""
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageEnhance
D, O = sys.argv[1].rstrip('/') + '/', sys.argv[2].rstrip('/') + '/'

def load(n, size):
    im = Image.open(D + n); im = im.convert('RGBA' if im.mode in ('RGBA', 'LA', 'P') else 'RGB'); return im.resize((size, size), Image.LANCZOS)

def cover(im, box, dx, dy):
    """Replaces a printed logo with plain cloth from elsewhere on the same garment, with a soft edge."""
    s = im.size[0]; x0, y0, x1, y1 = [round(v * s) for v in box]; ox, oy = round(dx * s), round(dy * s); w, h = x1 - x0, y1 - y0
    m = Image.new('L', (w, h), 0); b = max(2, w // 14); ImageDraw.Draw(m).rectangle((b, b, w - b, h - b), fill=255); m = m.filter(ImageFilter.GaussianBlur(b / 2)); im.paste(im.crop((x0 + ox, y0 + oy, x1 + ox, y1 + oy)), (x0, y0), m); return im

def edge(im):
    """Spreads hair colour into the see-through area so mipmaps do not get dark or white fringes."""
    r, g, b, a = im.split(); rgb = Image.merge('RGB', (r, g, b)); s = Image.composite(rgb, Image.new('RGB', im.size, tuple(int(v) for v in Image.composite(rgb, Image.new('RGB', im.size), a.point(lambda v: 255 if v > 128 else 0)).resize((1, 1), Image.BOX).getpixel((0, 0)))), a.point(lambda v: 255 if v > 40 else 0)); s = Image.composite(rgb, s.filter(ImageFilter.GaussianBlur(6)), a.point(lambda v: 255 if v > 90 else 0)); s.putalpha(a); return s

def quarters(names, size):
    im = Image.new('RGBA', (size, size), (128, 128, 128, 255)); h = size // 2
    for i, n in enumerate(names):
        if n: q = load(n, h).convert('RGBA'); im.paste(edge(q) if n.endswith('png') else q, (i % 2 * h, i // 2 * h))
    return im

def cloth(n, size):
    im = load(n, size)
    if 'male_casualsuit04' in n: im = cover(im, (0.455, 0.07, 0.665, 0.25), -0.375, 0.0)
    if n.startswith('outfit_male_casualsuit06'): im = cover(im, (0.47, 0.09, 0.66, 0.21), 0, 0.13); im = cover(im, (0.18, 0.09, 0.32, 0.2), 0, 0.13)
    if n.startswith('outfit_female_casualsuit01'): im = cover(im, (0.68, 0.12, 0.87, 0.36), -0.5, 0)
    return im

def skin(n, size):
    """Skins are only ever seen on faces, arms, hands and shins (and the hero's chest): the rest is made plain."""
    s = load(n, size); k = size / 1024; box = lambda *p: [(x * k, y * k) for x, y in p]; m = Image.new('L', s.size, 0); ImageDraw.Draw(m).polygon(box((130, 100), (530, 100), (560, 620), (120, 620)), fill=255); s.paste(s.filter(ImageFilter.GaussianBlur(22 * k)), (0, 0), m.filter(ImageFilter.GaussianBlur(12 * k)))
    c = s.crop((int(150 * k), int(560 * k), int(300 * k), int(640 * k))).resize((1, 1), Image.BOX).getpixel((0, 0)); m = Image.new('L', s.size, 0); ImageDraw.Draw(m).polygon(box((180, 600), (560, 600), (640, 640), (640, 1024 * .845), (430, 870), (340, 700)), fill=255); s.paste(Image.new('RGB', s.size, c), (0, 0), m.filter(ImageFilter.GaussianBlur(14 * k))); return s

P = 512
pages = ['skin_young_caucasian_male.jpg', 'skin_young_african_male.jpg', 'skin_middleage_asian_male.jpg', 'skin_young_caucasian_male2.jpg', 'skin_young_caucasian_female.jpg', 'skin_young_african_female.jpg', 'skin_young_asian_female.jpg', 'skin_middleage_caucasian_male.jpg',
  'outfit_male_casualsuit03.jpg', 'outfit_male_casualsuit06.jpg', 'outfit_male_elegantsuit01.jpg', 'outfit_female_casualsuit01_dye.jpg', 'outfit_female_elegantsuit01_dye.jpg', 'outfit_male_casualsuit05.jpg', 'outfit_male_worksuit01.jpg',
  'hair_short02_dye.png', 'hair_short01_dye.png', 'hair_short04_dye.png', 'hair_ponytail01_dye.png', 'hair_afro01_dye.png']
W = Image.new('RGBA', (P * 4, P * 6), (255, 255, 255, 255))
for i, n in enumerate(pages):
    im = cloth(n, P) if n.startswith('outfit') else edge(load(n, P)) if n.startswith('hair') else skin(n, P); W.paste(im.convert('RGBA'), (i % 4 * P, i // 4 * P))
for i, q in ((20, ['eyes_brown.png', 'eyebrows_eyebrow001.png', None, None]), (21, ['outfit_shoes02.jpg', 'outfit_shoes05.jpg', 'outfit_shoes04.jpg', 'outfit_shoes06.jpg'])): W.paste(quarters(q, P), (i % 4 * P, i // 4 * P))
W.save(O + 'crowd.webp', quality=80, method=6)

# The hero's own drawing sheet: relief as four grey pictures on one page (WebP would smear them as colours), and the skin photo laid out to match
M = sys.argv[3].rstrip('/') + '/'; r = np.fromfile(M + 'relief.raw', np.uint8); n = int((r.size // 4) ** 0.5); r = r.reshape(n, n, 4)
Image.fromarray(np.vstack([np.hstack([r[..., 0], r[..., 1]]), np.hstack([r[..., 2], r[..., 3]])])).save(O + 'hero-relief.webp', quality=80, method=6)
uv = np.fromfile(M + 'photo.raw', np.float32).reshape(n, n, 2); s = np.asarray(Image.open(D + 'skin_young_caucasian_male.jpg').convert('RGB').filter(ImageFilter.GaussianBlur(0.8))); k = s.shape[0]
x, y = np.clip((uv[..., 0] * k).astype(int), 0, k - 1), np.clip(((1 - uv[..., 1]) * k).astype(int), 0, k - 1); c = s[y, x]; c[uv[..., 0] < 0] = s.reshape(-1, 3).mean(0); Image.fromarray(c).resize((1024, 1024), Image.LANCZOS).save(O + 'hero-skin.webp', quality=84, method=6)
# Shirt is dyed in the game, jeans keep their own colour
a, c = cloth('outfit_male_casualsuit04_dye.jpg', 1024), cloth('outfit_male_casualsuit04.jpg', 1024); m = Image.new('L', a.size, 0); ImageDraw.Draw(m).rectangle((0, 415, 815, 1024), fill=255); a.paste(c, (0, 0), m); a.save(O + 'hero-cloth.webp', quality=84, method=6)
load('outfit_male_casualsuit04_normal.jpg', 1024).save(O + 'hero-cloth-n.webp', quality=82, method=6)
load('outfit_shoes05.jpg', 512).save(O + 'hero-shoes.webp', quality=84, method=6)
quarters(['eyes_green.png', 'eyebrows_eyebrow009.png', 'eyelashes_eyelashes01.png', 'teeth_teeth_base.png'], 1024).save(O + 'hero-face.webp', quality=88, method=6)
