import { DataArrayTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace, Texture, UnsignedByteType, RGBAFormat } from 'three';

type Arr = Int16Array | Int8Array | Uint16Array | Uint8Array;
const TYPE: Record<string, any> = { pos: Int16Array, nor: Int8Array, uv: Uint16Array, idx: Uint16Array, idxl: Uint16Array, si: Uint8Array, sw: Uint8Array, dp: Int16Array, dn: Int8Array, crease: Uint8Array, cover: Uint8Array, skin: Uint8Array };
/** Bone order used by tools/bake-people.mjs. */
const BONES = ['hips', 'spine', 'chest', 'neck', 'head', ...['R', 'L'].flatMap((s) => ['arm', 'fore', 'hand', 'fing', 'tip', 'thumb', 'leg', 'shin', 'foot'].map((b) => b + s))];
const COLS = 4, ROWS = 6;

/** The baked bodies, clothes, hair and skins of everyone in the game (see tools/bake-people.mjs). */
class People {
  readonly bones = BONES;
  tex!: { skin: Texture; cloth: Texture; clothN: Texture; shoes: Texture; hair: Texture; face: Texture };
  /** One layer per skin, garment and hairstyle, shared by the whole crowd. */
  crowd!: DataArrayTexture;
  private head!: Record<string, Record<string, [number, number]>>; private buf!: ArrayBuffer; private base = 0;

  mesh(name: string): Record<string, any> { const o: Record<string, Arr> = {}; for (const [k, [at, n]] of Object.entries(this.head[name])) o[k] = new TYPE[k](this.buf, this.base + at, n); return o; }

  async load(size: number) {
    const url = (n: string) => new URL('people/' + n, document.baseURI).href, get = async (n: string) => { const r = await fetch(url(n)); if (!r.ok) throw new Error(`${n}: ${r.status}`); return r; };
    const pic = async (n: string, color = true) => { const t = new Texture(await createImageBitmap(await (await get(n)).blob(), { imageOrientation: 'flipY', premultiplyAlpha: 'none' })); t.flipY = false; t.wrapS = t.wrapT = RepeatWrapping; if (color) t.colorSpace = SRGBColorSpace; t.anisotropy = 4; t.needsUpdate = true; return t; };
    const [bin, sheet, skin, cloth, clothN, shoes, hair, face] = await Promise.all([get('people.bin').then((r) => r.arrayBuffer()), get('crowd.webp').then((r) => r.blob()).then((b) => createImageBitmap(b)), pic('hero-skin.webp'), pic('hero-cloth.webp'), pic('hero-cloth-n.webp', false), pic('hero-shoes.webp'), pic('hero-hair.webp'), pic('hero-face.webp')]);
    const n = new DataView(bin).getUint32(0, true); this.head = JSON.parse(new TextDecoder().decode(new Uint8Array(bin, 4, n))).meshes; this.buf = bin; this.base = 4 + n;
    this.tex = { skin, cloth, clothN, shoes, hair, face };
    // Cut the sheet into layers, upside down because textures start at the bottom
    const c = document.createElement('canvas'); c.width = c.height = size; const x = c.getContext('2d', { willReadFrequently: true })!, s = sheet.width / COLS, out = new Uint8Array(size * size * 4 * COLS * ROWS); x.scale(1, -1);
    for (let i = 0; i < COLS * ROWS; i++) { x.clearRect(0, -size, size, size); x.drawImage(sheet, (i % COLS) * s, Math.floor(i / COLS) * s, s, s, 0, -size, size, size); out.set(x.getImageData(0, 0, size, size).data, i * size * size * 4); }
    sheet.close(); const t = (this.crowd = new DataArrayTexture(out, size, size, COLS * ROWS)); t.format = RGBAFormat; t.type = UnsignedByteType; t.colorSpace = SRGBColorSpace; t.generateMipmaps = true; t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter; t.anisotropy = 2; t.needsUpdate = true;
  }
}
export const people = new People();
