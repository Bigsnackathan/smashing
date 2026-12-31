import { DataArrayTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace, Texture, UnsignedByteType, RGBAFormat } from 'three';

type Arr = Int16Array | Int8Array | Uint16Array | Uint8Array;
const TYPE: Record<string, any> = { pos: Int16Array, nor: Int8Array, uv: Uint16Array, idx: Uint16Array, idxl: Uint16Array, si: Uint8Array, sw: Uint8Array, dp: Int16Array, dn: Int8Array, rp: Int16Array, rn: Int8Array, extra: Uint8Array, cover: Uint8Array, skin: Uint8Array, ao: Uint8Array };
/** Bone order used by tools/bake-people.mjs. */
const BONES = ['hips', 'spine', 'chest', 'neck', 'head', ...['R', 'L'].flatMap((s) => ['arm', 'fore', 'hand', 'fing', 'tip', 'thumb', 'leg', 'shin', 'foot'].map((b) => b + s))];
const COLS = 4, ROWS = 6;

/** The baked bodies, clothes, hair and skins of everyone in the game (see tools/bake-people.mjs). */
class People {
  readonly bones = BONES;
  tex!: { skin: Texture; relief: Texture; cloth: Texture; clothN: Texture; shoes: Texture; face: Texture };
  /** The hero's joints in both of his builds, and the points of his eyes and fingertips. */
  rig!: { names: string[]; parent: number[]; lean: number[][]; strong: number[][]; leanX: Record<string, number[]>; strongX: Record<string, number[]> };
  /** One layer per skin, garment and hairstyle, shared by the whole crowd. */
  crowd!: DataArrayTexture;
  private head!: Record<string, Record<string, [number, number]>>; private buf!: ArrayBuffer; private base = 0;

  mesh(name: string): Record<string, any> { const o: Record<string, Arr> = {}; for (const [k, [at, n]] of Object.entries(this.head[name])) o[k] = new TYPE[k](this.buf, this.base + at, n); return o; }

  async load(size: number) {
    const url = (n: string) => new URL('people/' + n, document.baseURI).href, get = async (n: string) => { const r = await fetch(url(n)); if (!r.ok) throw new Error(`${n}: ${r.status}`); return r; };
    const pic = async (n: string, color = true) => { const t = new Texture(await createImageBitmap(await (await get(n)).blob(), { imageOrientation: 'flipY', premultiplyAlpha: 'none' })); t.flipY = false; t.wrapS = t.wrapT = RepeatWrapping; if (color) t.colorSpace = SRGBColorSpace; t.anisotropy = 4; t.needsUpdate = true; return t; };
    const [bin, sheet, skin, cloth, clothN, shoes, face, relief] = await Promise.all([get('people.bin').then(unzip), get('crowd.webp').then((r) => r.blob()).then((b) => createImageBitmap(b)), pic('hero-skin.webp'), pic('hero-cloth.webp'), pic('hero-cloth-n.webp', false), pic('hero-shoes.webp'), pic('hero-face.webp'), get('hero-relief.webp').then((r) => r.blob()).then((b) => createImageBitmap(b)).then(four)]);
    const n = new DataView(bin).getUint32(0, true); const info = JSON.parse(new TextDecoder().decode(new Uint8Array(bin, 4, n))); this.head = info.meshes; this.rig = info.rig; this.buf = bin; this.base = 4 + n;
    this.tex = { skin, relief, cloth, clothN, shoes, face };
    // Cut the sheet into layers, upside down because textures start at the bottom
    const c = document.createElement('canvas'); c.width = c.height = size; const x = c.getContext('2d', { willReadFrequently: true })!, s = sheet.width / COLS, out = new Uint8Array(size * size * 4 * COLS * ROWS); x.scale(1, -1);
    for (let i = 0; i < COLS * ROWS; i++) { x.clearRect(0, -size, size, size); x.drawImage(sheet, (i % COLS) * s, Math.floor(i / COLS) * s, s, s, 0, -size, size, size); out.set(x.getImageData(0, 0, size, size).data, i * size * size * 4); }
    sheet.close(); const t = (this.crowd = new DataArrayTexture(out, size, size, COLS * ROWS)); t.format = RGBAFormat; t.type = UnsignedByteType; t.colorSpace = SRGBColorSpace; t.generateMipmaps = true; t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter; t.anisotropy = 2; t.needsUpdate = true;
  }
}
/** The file is stored zipped, because plain hosts do not compress .bin files. A server that already unzipped it is fine too. */
async function unzip(r: Response) { const b = await r.arrayBuffer(), h = new Uint8Array(b, 0, 2); return h[0] === 0x1f && h[1] === 0x8b ? new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : b; }
/** Unpacks four grey pictures on one page into the four channels of one texture: slope, shade and veins of the skin. */
function four(b: ImageBitmap) {
  const n = b.width / 2, c = document.createElement('canvas'); c.width = c.height = n * 2; const x = c.getContext('2d', { willReadFrequently: true })!; x.drawImage(b, 0, 0); b.close(); const o = new Uint8Array(n * n * 4);
  for (let k = 0; k < 4; k++) { const d = x.getImageData((k % 2) * n, (k >> 1) * n, n, n).data; for (let j = 0; j < n; j++) for (let i = 0, q = ((n - 1 - j) * n) * 4 + k, s = j * n * 4; i < n; i++, q += 4, s += 4) o[q] = d[s]; }
  const t = new DataTexture(o, n, n); t.wrapS = t.wrapT = RepeatWrapping; t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t;
}
export const people = new People();
export { unzip };
