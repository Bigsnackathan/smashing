import { DataArrayTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, RGBAFormat, SRGBColorSpace, UnsignedByteType } from 'three';

/** Layers of the surface stacks. Every surface in the world samples these. tools/bake_textures.py builds them in this order. */
export const L = {
  BRICK_WIN: 0, BRICK_TWIN: 1, OFFICE: 2, CURTAIN: 3, CURTAIN_DARK: 4, STONE_WIN: 5, METAL: 6, METAL_WIN: 7,
  SHOP_A: 8, SHOP_B: 9, SIDING_WIN: 10, SIDING_DOOR: 11, LOBBY: 12, ROLLDOOR: 13, BRICK: 14, STUCCO: 15,
  ASPHALT: 16, ROAD: 17, CROSSWALK: 18, SIDEWALK: 19, GRASS: 20, PARKING: 21, DIRT: 22, ROOF: 23, SHINGLE: 24,
  RUBBLE: 25, CARPET: 26, PLASTER: 27, SHOP_C: 28, WOOD: 29, CONCRETE: 30, STUCCO_WIN: 31,
  SAND: 32, REDROCK: 33, LITTER: 34, VICTORIAN: 35, DECO: 36, STEEL: 37, BUNKER: 38, HAZARD: 39, FLOOR: 40,
} as const;
export const LAYERS = 41;
/** How far the glass sits behind the wall, in metres. A pane is drawn that deep, so windows have real reveals. */
export const REVEAL: Record<number, number> = { [L.BRICK_WIN]: 0.13, [L.BRICK_TWIN]: 0.13, [L.OFFICE]: 0.18, [L.CURTAIN]: 0.05, [L.CURTAIN_DARK]: 0.07, [L.STONE_WIN]: 0.24, [L.METAL_WIN]: 0.08, [L.SHOP_A]: 0.22, [L.SHOP_B]: 0.18, [L.SHOP_C]: 0.22, [L.SIDING_WIN]: 0.07, [L.STUCCO_WIN]: 0.18, [L.LOBBY]: 0.14, [L.VICTORIAN]: 0.1, [L.DECO]: 0.2 };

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

/** Colour with glass or corner shade, relief with roughness and metal, and close-up grain: everything a surface needs to answer light. */
export interface Surfaces { color: DataArrayTexture; relief: DataArrayTexture; detail: DataArrayTexture }
const SIZE = 512;
async function pixels(name: string) {
  const im = await createImageBitmap(await (await fetch(new URL(`tex/${name}.webp`, document.baseURI))).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }), cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height;
  const g = cv.getContext('2d', { willReadFrequently: true })!; g.drawImage(im, 0, 0); im.close(); return (x: number, y: number) => new Uint32Array(g.getImageData(x * SIZE, y * SIZE, SIZE, SIZE).data.buffer);
}
/** Unpacks the baked pictures: eight layers across, top row first, while a texture starts at the bottom. */
export async function loadSurfaces(aniso: number): Promise<Surfaces> {
  const [a, n, m, d] = await Promise.all(['surface-a', 'surface-n', 'surface-m', 'detail'].map(pixels)), S = SIZE, color = new Uint32Array(S * S * LAYERS), relief = new Uint32Array(S * S * LAYERS), detail = new Uint32Array(S * S * 4);
  for (let l = 0; l < LAYERS; l++) {
    const x = l % 8, y = l >> 3, A = a(x, y), N = n(x, y), M = m(x, y); for (let r = 0; r < S; r++) { const o = (l * S + (S - 1 - r)) * S; for (let c = 0, i = r * S; c < S; c++, i++) { color[o + c] = (A[i] & 0xffffff) | (M[i] << 24); relief[o + c] = (N[i] & 0xffffff) | ((M[i] & 0xff00) << 16); } }
    if (l % 5 === 4) await new Promise((f) => setTimeout(f, 0)); // keep the loading bar alive
  }
  for (let l = 0; l < 4; l++) { const D = d(l & 1, l >> 1); for (let r = 0; r < S; r++) detail.set(D.subarray(r * S, (r + 1) * S), (l * S + (S - 1 - r)) * S); }
  const make = (px: Uint32Array, depth: number, srgb: boolean, an: number) => {
    const t = new DataArrayTexture(new Uint8Array(px.buffer), S, S, depth); t.format = RGBAFormat; t.type = UnsignedByteType; t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace; t.wrapS = t.wrapT = RepeatWrapping; t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter; t.generateMipmaps = true; t.anisotropy = an; t.needsUpdate = true;
    t.onUpdate = () => { t.onUpdate = null; (t.image as { data: unknown }).data = null; }; return t; // the graphics chip has its own copy
  };
  return { color: make(color, LAYERS, true, aniso), relief: make(relief, LAYERS, false, Math.max(1, aniso / 2)), detail: make(detail, 4, false, aniso) };
}
