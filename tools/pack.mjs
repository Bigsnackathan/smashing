// Reads the gzip'd MakeHuman data packs (CC0) that the character baker uses.
import { readFileSync } from 'node:fs'; import { gunzipSync } from 'node:zlib';
const T = { Float32Array, Uint32Array, Uint16Array, Int16Array, Uint8Array };
export function readPack(path) {
  let b = readFileSync(path); if (b[0] === 0x1f && b[1] === 0x8b) b = gunzipSync(b);
  if (b.toString('latin1', 0, 4) !== 'MHP1') throw Error('not a pack: ' + path);
  const n = b.readUInt32LE(4), h = JSON.parse(b.toString('utf8', 8, 8 + n)), base = 8 + n, arrays = {};
  for (const a of h.arrays) { const C = T[a.type]; if (!C) throw Error(a.type); arrays[a.name] = new C(b.buffer.slice(b.byteOffset + base + a.offset, b.byteOffset + base + a.offset + a.length * C.BYTES_PER_ELEMENT)); }
  return { meta: h.meta, arrays };
}
