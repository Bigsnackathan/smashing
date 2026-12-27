// Bakes the hero, the crowd and the enemies: node tools/bake-people.mjs <folder with the CC0 MakeHuman packs> <work folder> [skin size]
// Writes public/people/people.bin, and the hero's baked skin relief into the work folder for tools/bake-textures.py.
import { mkdirSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { MeshoptSimplifier as MS } from 'meshoptimizer/simplifier';
import { hero, islands } from './hero.mjs';
import { ambient, vertexNormals } from './surface.mjs';
import { BONES, library, mesh } from './people.mjs';
await MS.ready;
const dir = (process.argv[2] ?? '').replace(/\/?$/, '/'), L = library(dir), out = new URL('../public/people/', import.meta.url).pathname; mkdirSync(out, { recursive: true }); const work = (process.argv[3] ?? '/tmp/people-bake').replace(/\/?$/, '/'); mkdirSync(work, { recursive: true });
const chunks = [], head = { meshes: {} }; let size = 0;
const put = (a) => { const at = size, b = Buffer.from(a.buffer, a.byteOffset, a.byteLength); chunks.push(b); size += b.length; const pad = (4 - (size % 4)) % 4; if (pad) { chunks.push(Buffer.alloc(pad)); size += pad; } return [at, a.length]; };
const q16 = (a, k) => Int16Array.from(a, (v) => Math.max(-32767, Math.min(32767, Math.round(v * k)))), q8 = (a) => Int8Array.from(a, (v) => Math.round(Math.max(-1, Math.min(1, v)) * 127));

/** Fewer triangles where the surface is flat, keeping texture seams and shading in place. */
function simplify(m, tris, w = 0.6, flags = []) {
  tris = Math.round(tris); if (m.idx.length / 3 <= tris) return m;
  const n = m.uv.length / 2, at = new Float32Array(n * 5); for (let i = 0; i < n; i++) { at.set([m.uv[i * 2], m.uv[i * 2 + 1], m.nor[0][i * 3], m.nor[0][i * 3 + 1], m.nor[0][i * 3 + 2]], i * 5); }
  let [idx] = MS.simplifyWithAttributes(m.idx, m.pos[0], 3, at, 5, [w, w, 0.12, 0.12, 0.12], null, tris * 3, 0.25, flags); if (idx.length > tris * 3.6) [idx] = MS.simplifySloppy(m.idx, m.pos[0], 3, null, tris * 3, 0.2);
  return pick(m, idx);
}
/** Keeps only the vertices a list of triangles uses. */
function pick(m, idx) {
  const map = new Map(), vs = []; const ix = Uint32Array.from(idx, (i) => { let k = map.get(i); if (k === undefined) { k = vs.length; map.set(i, k); vs.push(i); } return k; }), t3 = (A) => { const o = new Float32Array(vs.length * 3); vs.forEach((v, i) => { for (let k = 0; k < 3; k++) o[i * 3 + k] = A[v * 3 + k]; }); return o; };
  return { ...m, pos: m.pos.map(t3), nor: m.nor.map(t3), uv: Float32Array.from(vs.flatMap((v) => [m.uv[v * 2], m.uv[v * 2 + 1]])), idx: ix, weights: vs.map((v) => m.weights[v]), src: vs.map((v) => m.src[v]), extra: m.extra && Float32Array.from(vs, (v) => m.extra[v]) };
}

/** Moves a part's texture into one quarter of a shared page: 0 and 1 on top, 2 and 3 below. */
const quarter = (m, k) => { m.uv = m.uv.map((v, i) => Math.min(0.998, Math.max(0.002, v)) * 0.5 + (i % 2 ? (k > 1 ? 0 : 0.5) : (k % 2) * 0.5)); return m; };

// ------------------------------------------------------------------ hero
{
  const { out: parts, rig, maps } = await hero(L, { size: +(process.argv[4] ?? 1024) }); head.rig = rig; writeFileSync(work + 'relief.raw', maps.relief); writeFileSync(work + 'photo.raw', Buffer.from(maps.photo.buffer));
  for (const [name, { m, light: lite, cover, snarl }] of Object.entries(parts)) {
    const n = m.uv.length / 2, si = new Uint8Array(n * 4), sw = new Uint8Array(n * 4), less = (a, b, k) => Float32Array.from(a, (v, i) => (v - b[i]) * k);
    m.weights.forEach((w, i) => { const t = [...w].sort((a, b) => b[1] - a[1]).slice(0, 4), s = t.reduce((a, b) => a + b[1], 0); let left = 255; t.forEach(([b, x], k) => { const q = k === t.length - 1 ? left : Math.min(left, Math.round((x / s) * 255)); left -= q; si[i * 4 + k] = b; sw[i * 4 + k] = q; }); });
    head.meshes['hero.' + name] = { pos: put(q16(m.pos[0], 16000)), nor: put(q8(m.nor[0])), uv: put(Uint16Array.from(m.uv, (v) => Math.max(0, Math.min(65535, Math.round(v * 65535))))), idx: put(Uint16Array.from(m.idx)), idxl: put(Uint16Array.from(lite)), si: put(si), sw: put(sw), dp: put(q16(less(m.pos[1], m.pos[0], 1), 32000)), dn: put(q8(less(m.nor[1], m.nor[0], 0.5))),
      ...(snarl ? { rp: put(q16(less(m.pos[2], m.pos[1], 1), 64000)), rn: put(q8(less(m.nor[2], m.nor[1], 0.5))) } : {}), extra: put(Uint8Array.from(m.extra, (v) => Math.round(Math.max(0, Math.min(1, v)) * 255))), cover: put(Uint8Array.from(m.src, (v) => (cover ? cover(v) : 0))) };
  }
}

// ------------------------------------------------------------------ crowd and enemies
const young = { young: 1 }, PART = { hips: 0, spine: 0, chest: 1, neck: 2, head: 2, armL: 3, foreL: 4, armR: 5, foreR: 6, legL: 7, shinL: 8, legR: 9, shinR: 10, handL: 4, fingL: 4, tipL: 4, thumbL: 4, handR: 6, fingR: 6, tipR: 6, thumbR: 6, footL: 8, footR: 10 };
const Z = { skin: 0, shirt: 1, pants: 2, hair: 3, shoes: 4, gear: 5, glow: 6, face: 7 };
// Hands hang half open; people who fight carry them closed, thumb over the fingers
const EASY = [[0, 0.32, 0.8, 1.15], [[0.8, -0.35, -0.5], [0.92, -0.3, -0.24], [0.97, -0.24, 0]]], FIST = [[0, 1.35, 2.75, 3.7], [[0.78, -0.5, -0.38], [0.66, -0.68, 0.3], [0.1, -0.14, 1]]];
// Shoes and faces share pages: quarter 0..3 of the texture named by the page
export const TYPES = {
  shirt: { b: { sex: 'male', race: { caucasian: 1 }, age: young, muscle: 0, weight: 0 }, fit: 'outfit_male_casualsuit03', shoe: ['shoes_shoes02', 0], hair: 'hair_short02' },
  tee: { b: { sex: 'male', race: { african: 0.6, caucasian: 0.4 }, age: young, muscle: 0.4, weight: -0.2 }, fit: 'outfit_male_casualsuit06', shoe: ['shoes_shoes05', 1], hair: 'hair_short01' },
  suit: { b: { sex: 'male', race: { asian: 0.5, caucasian: 0.5 }, age: { young: 0.6, old: 0.4 }, muscle: 0, weight: 0.3 }, fit: 'outfit_male_elegantsuit01', shoe: ['shoes_shoes04', 2], hair: 'hair_short04' },
  casual: { b: { sex: 'female', race: { caucasian: 0.7, asian: 0.3 }, age: young, muscle: 0, weight: 0 }, fit: 'outfit_female_casualsuit01', shoe: ['shoes_shoes04', 2], hair: 'hair_ponytail01' },
  office: { b: { sex: 'female', race: { african: 0.7, caucasian: 0.3 }, age: young, muscle: 0, weight: 0.3 }, fit: 'outfit_female_elegantsuit01', shoe: ['shoes_shoes06', 3], hair: 'hair_afro01' },
  thug: { b: { sex: 'male', race: { caucasian: 0.6, asian: 0.2, african: 0.2 }, age: young, muscle: 0.7, weight: 0.1 }, fit: 'outfit_male_casualsuit05', shoe: ['shoes_shoes04', 2], hair: 'hair_short04', gear: 'mask' },
  brute: { b: { sex: 'male', race: { caucasian: 1 }, age: { young: 0.75, old: 0.25 }, muscle: 1.35, weight: 0.35, extra: { 'armslegs/*-upperarm-shoulder-muscle-incr': 1, 'armslegs/*-upperarm-muscle-incr': 1, 'armslegs/*-lowerarm-muscle-incr': 1, 'torso/torso-muscle-dorsi-incr': 1, 'torso/torso-vshape-incr': 0.6, 'neck/neck-scale-horiz-incr': 1 } }, fit: 'outfit_male_worksuit01', shoe: ['shoes_shoes04', 2], hair: null, gear: 'visor' },
  soldier: { b: { sex: 'male', race: { caucasian: 0.5, african: 0.3, asian: 0.2 }, age: young, muscle: 0.6, weight: 0 }, fit: 'outfit_male_casualsuit05', shoe: ['shoes_shoes04', 2], hair: null, gear: 'helmet' },
};
for (const [name, t] of Object.entries(TYPES)) {
  const p = L.shape({ ideal: 0.5, ...t.b }), S = [{ p, move: L.reposer(p, undefined, ...(['thug', 'brute', 'soldier'].includes(name) ? FIST : EASY)) }], body = L.piece(t.b.sex === 'male' ? 'body_male1591' : 'body_female1605', S), fit = L.piece(t.fit, S), shoe = L.piece(t.shoe[0], S), hid = new Set([...fit.hides, ...shoe.hides]), isl = islands(fit), long = t.fit.includes('worksuit') || t.fit.includes('female_elegant');
  const parts = (far) => {
    const low = L.piece('body_proxy741', S), bd = far ? low : body, r = [];
    r.push([Z.skin, mesh(bd, (v) => !hid.has(bd.main[v])), far ? 190 : 1500]);
    const shirt = (v) => { const [a, b] = isl(v); return b > 1.2 && a > 0.55 && !(long && name === 'brute' && b < 1.3); }; r.push([Z.shirt, mesh(fit, shirt, () => 0.0035), far ? 190 : 1300]); r.push([Z.pants, mesh(fit, (v) => !shirt(v), () => 0.002), far ? 170 : 900]); r.push([Z.shoes, quarter(mesh(shoe), t.shoe[1]), far ? 40 : 330]);
    if (t.hair) r.push([Z.hair, mesh(L.piece(t.hair, S)), far ? 130 : 1100]);
    r.push([Z.face, quarter(mesh(L.piece('eyes_low-poly', S)), 0), far ? 32 : 120]); if (!far) { r.push([Z.face, quarter(mesh(L.piece('eyebrows_eyebrow001', S)), 1), 60]); }
    const hd = (y0, y1, d, z, k = () => true, n = 200) => { const P = bd.pos[0], m = mesh(bd, (v) => { const x = P[v * 3], y = P[v * 3 + 1], q = P[v * 3 + 2]; return y > y0 && y < y1 && Math.abs(x) < 0.16 && k(x, y, q); }, () => d); r.push([z, m, far ? n / 4 : n]); };
    const E = L.piece('eyes_low-poly', S).pos[0]; let ey = 0; for (let i = 1; i < E.length; i += 3) ey += E[i] / (E.length / 3); // everything on the head sits relative to the eyes
    // Goggles: a smooth strip wrapped around the face
    const band = (h, d) => { let ez = 0; for (let i = 2; i < E.length; i += 3) ez = Math.min(ez, E[i]); const c = ez + 0.1, pos = [], nor = [], uv = [], idx = [], n = 12; for (let i = 0; i <= n; i++) for (const [j, y] of [-1, -0.8, 0.8, 1].entries()) { const a = (i / n - 0.5) * 2.5, e = Math.abs(y) === 1 ? 0.012 : 0; pos.push(Math.sin(a) * (0.083 + d - e), ey + y * h, c - Math.cos(a) * (0.105 + d - e)); nor.push(Math.sin(a), 0, -Math.cos(a)); uv.push(0.5, 0.5); if (i < n && j < 3) { const k = i * 4 + j; idx.push(k, k + 1, k + 4, k + 1, k + 5, k + 4); } } const m = new Map([[BONES.indexOf('head'), 1]]); r.push([Z.glow, { pos: [new Float32Array(pos)], nor: [new Float32Array(nor)], uv: new Float32Array(uv), idx: new Uint32Array(idx), weights: Array.from({ length: pos.length / 3 }, () => m), src: Array.from({ length: pos.length / 3 }, (_, i) => i) }, far ? 24 : 80]); };
    if (t.gear === 'mask') hd(1.44, ey - 0.022, 0.006, Z.gear, () => true, 260);
    if (t.gear === 'visor') { hd(ey - 0.05, 2, 0.022, Z.gear, () => true, 480); band(0.024, 0.037); }
    if (t.gear === 'helmet') { hd(ey + 0.03, 2, 0.032, Z.gear, () => true, 340); hd(ey - 0.07, ey + 0.05, 0.03, Z.gear, (x, y, z) => z > -0.03, 200); band(0.021, 0.012); hd(1.44, ey - 0.022, 0.007, Z.gear, () => true, 160); const P = fit.pos[0]; r.push([Z.gear, mesh(fit, (v) => { const x = P[v * 3], y = P[v * 3 + 1]; return y > 1.0 && y < 1.36 && Math.abs(x) < 0.165; }, () => 0.022), far ? 60 : 320]); }
    return r;
  };
  for (const far of [0, 1]) {
    const pos = [], nor = [], uv = [], skin = [], idx = []; let tris = 0;
    for (const [z, m0, n] of parts(far)) {
      if (!m0.idx.length) continue; const m = simplify(m0, n, far ? 0.15 : 0.5), o = pos.length / 3; tris += m.idx.length / 3; pos.push(...m.pos[0]); nor.push(...m.nor[0]); uv.push(...m.uv); for (const i of m.idx) idx.push(i + o);
      m.weights.forEach((w, i) => { const a = new Map(); for (const [b, x] of w) { const n = BONES[b]; if (n === 'spine') { a.set(0, (a.get(0) ?? 0) + x * 0.6); a.set(1, (a.get(1) ?? 0) + x * 0.4); } else a.set(PART[n], (a.get(PART[n]) ?? 0) + x); } const s = [...a].sort((p, q) => q[1] - p[1]), k = s[1] ? s[0][1] / (s[0][1] + s[1][1]) : 1; 
        // A skirt is one piece of cloth: it hangs between the legs instead of splitting along the middle
        const x = m.pos[0][i * 3], y = m.pos[0][i * 3 + 1]; if (name === 'office' && z === Z.pants && y < 0.84) { const t = Math.max(0, Math.min(1, 0.5 + x / 0.24)); skin.push(9, 7, Math.round(t * t * (3 - 2 * t) * 255), z); return; }
        skin.push(s[0][0], s[1]?.[0] ?? s[0][0], Math.round(k * 255), z); });
    }
    const open = ambient(Float32Array.from(pos), vertexNormals(Float32Array.from(pos), Uint32Array.from(idx)), Uint32Array.from(idx), 90, 360); head.meshes[`${name}.${far ? 'far' : 'near'}`] = { ao: put(Uint8Array.from(open, (v) => Math.round(255 * Math.max(0, Math.min(1, v * 1.12))))), pos: put(q16(pos, 16000)), nor: put(q8(nor)), uv: put(Uint16Array.from(uv, (v) => Math.max(0, Math.min(65535, Math.round(v * 65535))))), idx: put(Uint16Array.from(idx)), skin: put(Uint8Array.from(skin)) }; console.log(name, far ? 'far' : 'near', tris, 'tris', pos.length / 3, 'verts');
  }
}
const h = Buffer.from(JSON.stringify(head)), pad = Buffer.alloc((4 - ((h.length + 4) % 4)) % 4, 32), len = Buffer.alloc(4); len.writeUInt32LE(h.length + pad.length); const zip = gzipSync(Buffer.concat([len, h, pad, ...chunks]), { level: 9 }); writeFileSync(out + 'people.bin', zip); console.log('people.bin', (zip.length / 1024) | 0, 'KB zipped,', ((size + h.length) / 1024) | 0, 'KB');
