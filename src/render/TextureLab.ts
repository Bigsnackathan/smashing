import {
  DataArrayTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat, SRGBColorSpace, UnsignedByteType,
} from 'three';
import { Rng } from '../core/util';

/** Layers of the city texture array. Every surface in the world samples this one texture. */
export const L = {
  BRICK_WIN: 0, BRICK_TWIN: 1, OFFICE: 2, CURTAIN: 3, CURTAIN_DARK: 4, STONE_WIN: 5, METAL: 6, METAL_WIN: 7,
  SHOP_A: 8, SHOP_B: 9, SIDING_WIN: 10, SIDING_DOOR: 11, LOBBY: 12, ROLLDOOR: 13, BRICK: 14, STUCCO: 15,
  ASPHALT: 16, ROAD: 17, CROSSWALK: 18, SIDEWALK: 19, GRASS: 20, PARKING: 21, DIRT: 22, ROOF: 23, SHINGLE: 24,
  RUBBLE: 25, CARPET: 26, PLASTER: 27, SHOP_C: 28, WOOD: 29, CONCRETE: 30, STUCCO_WIN: 31,
  SAND: 32, REDROCK: 33, LITTER: 34, VICTORIAN: 35, DECO: 36, STEEL: 37, BUNKER: 38, HAZARD: 39,
} as const;
export const LAYERS = 40;

/** Glass rectangles per layer in panel space: [u0, v0, u1, v1], v pointing up. The fracture code cuts real holes here. */
export const WINDOWS: Record<number, [number, number, number, number][]> = {
  [L.BRICK_WIN]: [[0.26, 0.26, 0.74, 0.82]],
  [L.BRICK_TWIN]: [[0.12, 0.24, 0.42, 0.82], [0.58, 0.24, 0.88, 0.82]],
  [L.OFFICE]: [[0.05, 0.3, 0.95, 0.84]],
  [L.CURTAIN]: [[0.03, 0.05, 0.97, 0.95]],
  [L.CURTAIN_DARK]: [[0.03, 0.24, 0.97, 0.96]],
  [L.STONE_WIN]: [[0.28, 0.16, 0.72, 0.88]],
  [L.METAL_WIN]: [[0.12, 0.58, 0.88, 0.84]],
  [L.SHOP_A]: [[0.07, 0.12, 0.93, 0.66]],
  [L.SHOP_B]: [[0.05, 0.06, 0.95, 0.64]],
  [L.SHOP_C]: [[0.08, 0.14, 0.92, 0.66]],
  [L.SIDING_WIN]: [[0.3, 0.32, 0.7, 0.8]],
  [L.STUCCO_WIN]: [[0.22, 0.3, 0.78, 0.8]],
  [L.LOBBY]: [[0.04, 0.03, 0.96, 0.86]],
  [L.VICTORIAN]: [[0.14, 0.24, 0.42, 0.8], [0.58, 0.24, 0.86, 0.8]],
  [L.DECO]: [[0.12, 0.2, 0.38, 0.9], [0.62, 0.2, 0.88, 0.9]],
};

/** Photographed walls and slabs (Poly Haven, CC0) laid under the painted detail. */
const photos: Record<string, ImageBitmap> = {};
export async function loadPhotos(): Promise<void> {
  await Promise.all(['brick', 'brick2', 'concrete', 'plaster', 'stone', 'slab'].map(async (n) => { try { photos[n] = await createImageBitmap(await (await fetch(new URL(`tex/${n}.webp`, document.baseURI))).blob()); } catch { /* the plain colour stands in */ } }));
}

export function makeCityTexture(S = 512): DataArrayTexture {
  const rng = new Rng(77);
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d', { willReadFrequently: true })!;
  const data = new Uint8Array(S * S * 4 * LAYERS);

  const fill = (c: string) => { g.fillStyle = c; g.fillRect(0, 0, S, S); };
  /** Tiles a photo over the layer, shifted so that its average is the colour asked for. keep = how much of its own contrast stays. */
  const photo = (n: string, reps: number, c: string, keep = 1) => {
    fill(c); const im = photos[n]; if (!im) return; const [tr, tg, tb] = g.getImageData(0, 0, 1, 1).data;
    g.imageSmoothingQuality = 'high'; for (let i = 0; i < reps; i++) for (let j = 0; j < reps; j++) g.drawImage(im, Math.round((i * S) / reps), Math.round((j * S) / reps), Math.ceil(S / reps), Math.ceil(S / reps));
    const px = g.getImageData(0, 0, S, S), d = px.data, m = [0, 0, 0]; for (let i = 0; i < d.length; i += 4) { m[0] += d[i]; m[1] += d[i + 1]; m[2] += d[i + 2]; }
    const k = [tr, tg, tb].map((t, a) => t / (m[a] / (S * S))); for (let i = 0; i < d.length; i += 4) for (let a = 0; a < 3; a++) { const t = a === 0 ? tr : a === 1 ? tg : tb; d[i + a] = t + (d[i + a] * k[a] - t) * keep; } g.putImageData(px, 0, 0);
  };
  const R = (c: string, x: number, y: number, w: number, h: number) => { g.fillStyle = c; g.fillRect(x * S, y * S, w * S, h * S); };
  const stains = (n: number, a: number, dark = true) => {
    for (let i = 0; i < n; i++) {
      const x = rng.next() * S, y = rng.next() * S, r = rng.range(0.06, 0.3) * S;
      for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
        if (x + ox < -r || x + ox > S + r || y + oy < -r || y + oy > S + r) continue;
        const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
        const c = dark ? '0,0,0' : '255,255,255';
        gr.addColorStop(0, `rgba(${c},${a})`); gr.addColorStop(1, `rgba(${c},0)`);
        g.fillStyle = gr; g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
      }
    }
  };
  const cracks = (n: number, col = 'rgba(0,0,0,0.35)', w = 1.3) => {
    g.strokeStyle = col; g.lineWidth = w * S / 512;
    for (let i = 0; i < n; i++) {
      let x = rng.next() * S, y = rng.next() * S, a = rng.next() * 6.3;
      g.beginPath(); g.moveTo(x, y);
      for (let k = 0; k < 14; k++) { a += rng.range(-0.7, 0.7); x += Math.cos(a) * S * 0.025; y += Math.sin(a) * S * 0.025; g.lineTo(x, y); }
      g.stroke();
    }
  };
  const bricks = (n: string, c: string, keep = 1) => photo(n, n === 'brick' ? 3 : 2, c, keep);
  /** Recess shading, frame, mullions and sill around each window of a layer. */
  const windows = (layer: number, frame: string, mull: [number, number], sill = true) => {
    for (const [u0, v0, u1, v1] of WINDOWS[layer]) {
      const x = u0 * S, y = (1 - v1) * S, w = (u1 - u0) * S, h = (v1 - v0) * S, f = S * 0.014;
      g.fillStyle = 'rgba(0,0,0,0.4)'; g.fillRect(x - f * 1.8, y - f * 2.6, w + f * 3.6, h + f * 4);
      g.fillStyle = frame; g.fillRect(x - f, y - f, w + f * 2, h + f * 2);
      if (sill) {
        g.fillStyle = 'rgba(214,206,192,1)'; g.fillRect(x - f * 3, y + h + f, w + f * 6, f * 2.4);
        g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(x - f * 3, y + h + f * 3.4, w + f * 6, f * 1.2);
      }
      g.fillStyle = '#7f93a0'; g.fillRect(x, y, w, h);
      g.fillStyle = frame;
      for (let i = 1; i < mull[0]; i++) g.fillRect(x + (w * i) / mull[0] - f / 2, y, f, h);
      for (let i = 1; i < mull[1]; i++) g.fillRect(x, y + (h * i) / mull[1] - f / 2, w, f);
    }
  };
  /** Copies the canvas into a layer. Alpha is the glass mask: panes (canvas colour #7f93a0) become 255. */
  const commit = (layer: number, grain: number) => {
    const im = g.getImageData(0, 0, S, S).data;
    const off = layer * S * S * 4;
    const hasGlass = !!WINDOWS[layer];
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4, o = off + ((S - 1 - y) * S + x) * 4;
      const glass = hasGlass && Math.abs(im[i] - 127) < 3 && Math.abs(im[i + 1] - 147) < 3 && Math.abs(im[i + 2] - 160) < 3;
      const n = glass ? 0 : (rng.next() - 0.5) * grain;
      data[o] = Math.max(0, Math.min(255, im[i] + n));
      data[o + 1] = Math.max(0, Math.min(255, im[i + 1] + n));
      data[o + 2] = Math.max(0, Math.min(255, im[i + 2] + n));
      data[o + 3] = glass ? 255 : 0;
    }
  };

  bricks('brick', '#7d4a3a'); windows(L.BRICK_WIN, '#e9e2d2', [2, 2]); commit(L.BRICK_WIN, 16);
  bricks('brick2', '#83685a', 1.25); windows(L.BRICK_TWIN, '#3a3530', [1, 2]); commit(L.BRICK_TWIN, 16);
  bricks('brick', '#7a4838'); stains(4, 0.12); commit(L.BRICK, 16);

  photo('concrete', 1, '#b9b3a7'); stains(5, 0.07); R('#a19b8f', 0, 0, 1, 0.03); R('#8d877c', 0, 0.03, 1, 0.012);
  R('#cbc5b8', 0, 0.76, 1, 0.02); windows(L.OFFICE, '#2f3338', [4, 1], false); commit(L.OFFICE, 14);

  fill('#59656d'); windows(L.CURTAIN, '#c4ccd1', [3, 2], false); commit(L.CURTAIN, 8);
  fill('#2b3036'); R('#3b434b', 0, 0.8, 1, 0.16); windows(L.CURTAIN_DARK, '#171a1e', [2, 1], false); commit(L.CURTAIN_DARK, 8);

  photo('stone', 2, '#cfc2a6', 1.3); stains(5, 0.08);
  R('#ddd1b8', 0.17, 0, 0.05, 1); R('#ddd1b8', 0.78, 0, 0.05, 1); R('rgba(0,0,0,0.2)', 0.222, 0, 0.008, 1); R('rgba(0,0,0,0.2)', 0.832, 0, 0.008, 1);
  windows(L.STONE_WIN, '#4a4238', [2, 3]); commit(L.STONE_WIN, 14);

  const corrugated = (base: string) => {
    fill(base);
    for (let i = 0; i < 32; i++) { R('rgba(255,255,255,0.13)', i / 32, 0, 0.008, 1); R('rgba(0,0,0,0.2)', i / 32 + 0.016, 0, 0.01, 1); }
    stains(5, 0.1);
    for (let i = 0; i < 10; i++) { const x = rng.next(); const y = rng.next() * 0.5; R('rgba(120,62,25,0.22)', x, y, 0.008, rng.range(0.1, 0.5)); }
  };
  corrugated('#8d979b'); commit(L.METAL, 10);
  corrugated('#8d979b'); windows(L.METAL_WIN, '#4b5256', [5, 1]); commit(L.METAL_WIN, 10);
  corrugated('#9aa1a2'); R('#5f666a', 0.08, 0.1, 0.84, 0.9);
  for (let i = 0; i < 18; i++) { R('#a8b0b3', 0.11, 0.13 + i * 0.048, 0.78, 0.04); R('rgba(0,0,0,0.3)', 0.11, 0.166 + i * 0.048, 0.78, 0.006); }
  R('#d9a514', 0.08, 0.95, 0.84, 0.03); commit(L.ROLLDOOR, 10);

  const shop = (layer: number, wall: () => void, sign: string, ink: string, name: string, aw: [string, string]) => {
    wall(); windows(layer, '#24272b', [3, 1], false);
    R('rgba(0,0,0,0.35)', 0.02, 0.045, 0.96, 0.15); R(sign, 0.03, 0.03, 0.94, 0.15);
    g.fillStyle = ink; g.font = `900 ${S * 0.105}px "Arial Narrow", Arial, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(name, S / 2, S * 0.11, S * 0.86);
    for (let i = 0; i < 12; i++) R(aw[i % 2], 0.03 + i * 0.0783, 0.215, 0.0783, 0.1);
    R('rgba(0,0,0,0.35)', 0.03, 0.3, 0.94, 0.03);
    commit(layer, 10);
  };
  shop(L.SHOP_A, () => bricks('brick', '#664637'), '#123c3a', '#f5e9c8', 'NOODLE & CO-OP', ['#b8352a', '#efe5d0']);
  shop(L.SHOP_B, () => photo('plaster', 1, '#3c4046'), '#e3b51f', '#1a1a1a', 'IRON ALLEY GYM', ['#1d1f22', '#e3b51f']);
  shop(L.SHOP_C, () => bricks('brick2', '#7c7166', 1.2), '#25344f', '#ffffff', 'CORNER RECORDS', ['#25548c', '#e8e8e8']);

  const siding = (c: string) => { fill(c); for (let i = 0; i < 22; i++) { R('rgba(0,0,0,0.2)', 0, i / 22, 1, 0.005); R('rgba(255,255,255,0.14)', 0, i / 22 + 0.006, 1, 0.006); } stains(3, 0.05); };
  siding('#d8d4c8'); windows(L.SIDING_WIN, '#ffffff', [2, 2]); commit(L.SIDING_WIN, 8);
  siding('#d8d4c8'); R('#ffffff', 0.3, 0.28, 0.4, 0.72); R('#6b2f24', 0.34, 0.32, 0.32, 0.68);
  for (const [x, y] of [[0.38, 0.37], [0.52, 0.37], [0.38, 0.6], [0.52, 0.6]]) { R('rgba(0,0,0,0.3)', x, y, 0.1, 0.18); R('rgba(255,255,255,0.08)', x + 0.01, y + 0.01, 0.08, 0.16); }
  R('#e4c04a', 0.61, 0.66, 0.025, 0.025); commit(L.SIDING_DOOR, 8);
  photo('plaster', 2, '#d9cdb7', 0.7); stains(7, 0.06); cracks(3, 'rgba(80,60,40,0.25)'); commit(L.STUCCO, 18);
  photo('plaster', 2, '#d9cdb7', 0.7); stains(5, 0.06); windows(L.STUCCO_WIN, '#5a3d28', [3, 1]); commit(L.STUCCO_WIN, 18);
  photo('stone', 1, '#6f7376'); R('#d7dadb', 0, 0, 1, 0.1); R('rgba(0,0,0,0.4)', 0, 0.1, 1, 0.02); windows(L.LOBBY, '#d9dee0', [4, 1], false); commit(L.LOBBY, 8);

  const asphalt = () => { photo('slab', 2, '#4a4b4d', 0.8); stains(8, 0.09); stains(4, 0.05, false); cracks(5, 'rgba(15,15,15,0.5)'); };
  asphalt(); commit(L.ASPHALT, 34);
  // Road tile: u spans the full 14 m carriageway, v runs 8 m along it.
  asphalt(); R('rgba(0,0,0,0.13)', 0.08, 0, 0.09, 1); R('rgba(0,0,0,0.13)', 0.83, 0, 0.09, 1);
  R('#d9a92b', 0.489, 0, 0.007, 1); R('#d9a92b', 0.504, 0, 0.007, 1);
  R('#dcdcd6', 0.247, 0.1, 0.009, 0.4); R('#dcdcd6', 0.744, 0.1, 0.009, 0.4);
  R('#c8c8c2', 0.018, 0, 0.006, 1); R('#c8c8c2', 0.976, 0, 0.006, 1); commit(L.ROAD, 34);
  asphalt(); for (let i = 0; i < 14; i++) R('rgba(226,226,220,0.88)', 0.02 + i * 0.07, 0.08, 0.036, 0.84); commit(L.CROSSWALK, 34);
  photo('slab', 1, '#a8a49c', 0.55); stains(9, 0.06);
  for (let i = 0; i < 4; i++) { R('rgba(0,0,0,0.36)', i / 4, 0, 0.007, 1); R('rgba(0,0,0,0.36)', 0, i / 4, 1, 0.007); R('rgba(255,255,255,0.12)', i / 4 + 0.007, 0, 0.004, 1); }
  cracks(2); commit(L.SIDEWALK, 20);
  fill('#4f6b2e'); stains(12, 0.1); stains(8, 0.05, false);
  for (let i = 0; i < 5200; i++) { g.strokeStyle = `hsla(${rng.range(70, 100)},${rng.range(30, 48)}%,${rng.range(18, 42)}%,0.7)`; const x = rng.next() * S, y = rng.next() * S; g.lineWidth = 1; g.beginPath(); g.moveTo(x, y); g.lineTo(x + rng.range(-3, 3), y - rng.range(3, 9)); g.stroke(); }
  commit(L.GRASS, 14);
  asphalt(); R('#dcdcd6', 0, 0, 0.012, 1); R('#dcdcd6', 0.328, 0, 0.012, 1); R('#dcdcd6', 0.66, 0, 0.012, 1); commit(L.PARKING, 34);
  fill('#8a7354'); stains(14, 0.1); stains(8, 0.08, false);
  for (let i = 0; i < 900; i++) { g.fillStyle = `hsl(32,${rng.range(10, 30)}%,${rng.range(28, 62)}%)`; g.beginPath(); g.arc(rng.next() * S, rng.next() * S, rng.range(0.6, 3.2), 0, 7); g.fill(); }
  commit(L.DIRT, 30);
  photo('plaster', 1, '#6c6a66'); stains(10, 0.1); R('rgba(0,0,0,0.3)', 0, 0.5, 1, 0.006); R('rgba(0,0,0,0.3)', 0.5, 0, 0.006, 1); commit(L.ROOF, 44);
  fill('#4a3a35');
  for (let r = 0; r < 20; r++) for (let c = -1; c < 14; c++) { g.fillStyle = `hsl(14,${rng.range(8, 20)}%,${rng.range(19, 32)}%)`; g.fillRect(((c + (r % 2) * 0.5) / 13) * S + 1, (r / 20) * S + 1, S / 13 - 2, S / 20 - 1); R('rgba(0,0,0,0.3)', 0, (r + 1) / 20 - 0.006, 1, 0.006); }
  commit(L.SHINGLE, 14);
  photo('plaster', 1, '#9b948a'); stains(16, 0.12); stains(10, 0.1, false);
  for (let i = 0; i < 1300; i++) { const l = rng.range(38, 74); g.fillStyle = `hsl(${rng.range(24, 44)},8%,${l}%)`; g.beginPath(); g.arc(rng.next() * S, rng.next() * S, rng.range(0.8, 6), 0, 7); g.fill(); }
  g.strokeStyle = 'rgba(96,52,28,0.85)'; g.lineWidth = 4;
  for (let i = 0; i < 5; i++) { const y = rng.next() * S; g.beginPath(); g.moveTo(rng.next() * S * 0.6, y); g.lineTo(rng.range(0.6, 1) * S, y + rng.range(-14, 14)); g.stroke(); }
  commit(L.RUBBLE, 34);
  fill('#5c6670'); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) if ((i + j) % 2) R('rgba(255,255,255,0.06)', i / 4, j / 4, 0.25, 0.25); commit(L.CARPET, 26);
  photo('plaster', 1, '#d3ccbf', 0.5); stains(6, 0.05); R('#8a7f70', 0, 0.955, 1, 0.045); commit(L.PLASTER, 8);
  fill('#a0774a'); for (let i = 0; i < 10; i++) { R(`rgba(0,0,0,${rng.range(0, 0.18)})`, 0, i / 10, 1, 0.1); R('rgba(40,20,5,0.6)', 0, i / 10, 1, 0.006); }
  for (let i = 0; i < 220; i++) R('rgba(60,32,10,0.16)', rng.next(), rng.next(), rng.range(0.05, 0.4), 0.003); commit(L.WOOD, 16);
  photo('concrete', 1, '#aaa69d'); stains(12, 0.07); R('rgba(0,0,0,0.25)', 0.5, 0, 0.004, 1);
  for (const x of [0.12, 0.38, 0.62, 0.88]) for (const y of [0.12, 0.38, 0.62, 0.88]) { g.fillStyle = 'rgba(0,0,0,0.3)'; g.beginPath(); g.arc(x * S, y * S, S * 0.008, 0, 7); g.fill(); }
  cracks(2); commit(L.CONCRETE, 18);

  // Beyond the city: desert, canyon rock, forest floor, painted ladies, deco towers, bridge steel, army concrete
  fill('#cf9b6a'); stains(16, 0.05); stains(16, 0.09, false);
  for (let i = 0; i < 26; i++) { const y = (i / 26) * S; g.strokeStyle = `rgba(${i % 2 ? '255,226,180' : '120,66,34'},0.13)`; g.lineWidth = S / 90; g.beginPath(); for (let k = 0; k <= 24; k++) { const x = (k / 24) * S; g.lineTo(x, y + Math.sin((k / 24) * Math.PI * 4 + i * 0.6) * S * 0.012); } g.stroke(); }
  for (let i = 0; i < 260; i++) { g.fillStyle = `hsl(${rng.range(16, 32)},${rng.range(25, 45)}%,${rng.range(28, 62)}%)`; g.beginPath(); g.arc(rng.next() * S, rng.next() * S, rng.range(0.6, 2.6), 0, 7); g.fill(); }
  commit(L.SAND, 26);
  fill('#a4512f');
  for (let y = 0, i = 0; y < 1; i++) { const h = rng.range(0.012, 0.075); R(`hsl(${rng.range(10, 24)},${rng.range(42, 62)}%,${rng.range(28, 50)}%)`, 0, y, 1, h); R('rgba(40,12,4,0.4)', 0, y + h - 0.004, 1, 0.004); R('rgba(255,210,170,0.14)', 0, y, 1, 0.004); y += h; }
  stains(20, 0.12); stains(9, 0.08, false); cracks(16, 'rgba(38,12,6,0.5)', 1.8);
  for (let i = 0; i < 24; i++) R('rgba(30,10,6,0.12)', rng.next(), rng.next() * 0.6, rng.range(0.004, 0.02), rng.range(0.1, 0.5)); commit(L.REDROCK, 34);
  fill('#4a3a26'); stains(14, 0.14);
  for (let i = 0; i < 5200; i++) { g.strokeStyle = `hsla(${rng.chance(0.3) ? rng.range(70, 110) : rng.range(18, 36)},${rng.range(25, 50)}%,${rng.range(14, 40)}%,0.8)`; const x = rng.next() * S, y = rng.next() * S, a = rng.next() * 6.3, l = rng.range(3, 9); g.lineWidth = 1.2; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); }
  commit(L.LITTER, 20);
  fill('#e9e6de'); for (let i = 0; i < 22; i++) { R('rgba(0,0,0,0.22)', 0, i / 22, 1, 0.005); R('rgba(255,255,255,0.4)', 0, i / 22 + 0.005, 1, 0.005); }
  R('#ffffff', 0, 0, 1, 0.05); R('rgba(0,0,0,0.3)', 0, 0.05, 1, 0.008); for (let i = 0; i < 16; i++) R('#d2cdc0', i / 16 + 0.012, 0.062, 0.032, 0.05);
  for (const u of [0.28, 0.72]) { g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo((u - 0.2) * S, 0.2 * S); g.lineTo(u * S, 0.125 * S); g.lineTo((u + 0.2) * S, 0.2 * S); g.fill(); R('#ffffff', u - 0.185, 0.185, 0.37, 0.64); }
  R('#f7f4ec', 0.485, 0.12, 0.03, 0.88); windows(L.VICTORIAN, '#f8f6f0', [1, 2]); commit(L.VICTORIAN, 8);
  photo('stone', 2, '#c9bda4', 1.2); stains(5, 0.06); for (const x of [0, 0.44, 0.96]) { R('#ddd3bd', x, 0, x === 0.44 ? 0.12 : 0.04, 1); R('rgba(0,0,0,0.25)', x + (x === 0.44 ? 0.12 : 0.04), 0, 0.008, 1); }
  for (const x of [0.12, 0.62]) { for (let i = 0; i < 5; i++) R(i % 2 ? '#8b7a58' : '#5d5140', x, 0.82 + i * 0.03, 0.26, 0.028); } windows(L.DECO, '#4b4336', [2, 3], false); commit(L.DECO, 14);
  fill('#e8e6e2'); stains(8, 0.08); R('rgba(0,0,0,0.25)', 0, 0.49, 1, 0.012); R('rgba(0,0,0,0.25)', 0.49, 0, 0.012, 1);
  for (let i = 0; i < 16; i++) for (const [x, y] of [[i / 16 + 0.03, 0.03], [i / 16 + 0.03, 0.46], [i / 16 + 0.03, 0.54], [i / 16 + 0.03, 0.97], [0.03, i / 16 + 0.03], [0.46, i / 16 + 0.03], [0.54, i / 16 + 0.03], [0.97, i / 16 + 0.03]]) { g.fillStyle = 'rgba(0,0,0,0.35)'; g.beginPath(); g.arc(x * S + 1, y * S + 1, S * 0.008, 0, 7); g.fill(); g.fillStyle = 'rgba(255,255,255,0.6)'; g.beginPath(); g.arc(x * S, y * S, S * 0.0065, 0, 7); g.fill(); }
  for (let i = 0; i < 14; i++) R('rgba(90,40,16,0.16)', rng.next(), rng.next() * 0.6, 0.007, rng.range(0.08, 0.4)); commit(L.STEEL, 10);
  photo('concrete', 1, '#a79a82', 1.2); stains(14, 0.1); for (let i = 0; i < 20; i++) R('rgba(70,50,30,0.14)', rng.next(), 0, 0.01, rng.range(0.1, 0.6)); cracks(3); commit(L.BUNKER, 22);
  fill('#e0b01f'); g.fillStyle = '#1c1c1e'; for (let i = -1; i < 9; i++) { g.beginPath(); g.moveTo((i / 4) * S, 0); g.lineTo((i / 4 + 0.125) * S, 0); g.lineTo((i / 4 - 0.875) * S, S); g.lineTo((i / 4 - 1) * S, S); g.fill(); } stains(6, 0.12); commit(L.HAZARD, 14);

  const tex = new DataArrayTexture(data, S, S, LAYERS);
  tex.format = RGBAFormat; tex.type = UnsignedByteType; tex.colorSpace = SRGBColorSpace;
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.minFilter = LinearMipmapLinearFilter; tex.magFilter = LinearFilter;
  tex.generateMipmaps = true; tex.anisotropy = 4; tex.needsUpdate = true;
  return tex;
}
