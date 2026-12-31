// Shapes the plates of the armored hero around his own body and writes public/people/armor.bin.
// Run: node tools/bake-armor.mjs   (needs public/people/people.bin). The design is original: every plate is described below.
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';

/** How strongly built he is inside the suit. The game holds the same value while he wears it. */
export const BUILD = 0.3;
const root = new URL('../public/people/', import.meta.url);
let raw = readFileSync(new URL('people.bin', root)); if (raw[0] === 0x1f) raw = gunzipSync(raw);
const hn = raw.readUInt32LE(0), info = JSON.parse(raw.subarray(4, 4 + hn)), rig = info.rig, NAMES = rig.names, ix = Object.fromEntries(NAMES.map((n, i) => [n, i]));
const TYPES = { pos: Int16Array, dp: Int16Array, idx: Uint16Array, si: Uint8Array, sw: Uint8Array };
const load = (mesh) => { const m = info.meshes['hero.' + mesh], o = {}; for (const k in TYPES) { const [at, n] = m[k], T = TYPES[k], s = 4 + hn + at; o[k] = new T(raw.buffer.slice(raw.byteOffset + s, raw.byteOffset + s + n * T.BYTES_PER_ELEMENT)); } const n = o.pos.length / 3, P = []; for (let i = 0; i < n; i++) P.push([0, 1, 2].map((c) => o.pos[i * 3 + c] / 16000 + (o.dp[i * 3 + c] / 32000) * BUILD)); const B = []; for (let i = 0; i < n; i++) { let b = 0; for (let j = 1; j < 4; j++) if (o.sw[i * 4 + j] > o.sw[i * 4 + b]) b = j; B.push(NAMES[o.si[i * 4 + b]]); } return { P, B, idx: o.idx }; };
const body = load('body'), head = load('head'), pants = load('pants'), shoes = load('shoes');

// ------------------------------------------------------------------ small maths
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k], sub = (a, b) => add(a, b, -1), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k], len = (a) => Math.hypot(...a), norm = (a) => mul(a, 1 / (len(a) || 1)), cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], mix = (a, b, k) => a.map((x, i) => x + (b[i] - x) * k), clamp = (x, a, b) => Math.min(b, Math.max(a, x)), smooth = (a, b, x) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); }, RAD = Math.PI / 180;
const J = (n) => mix(rig.lean[ix[n]], rig.strong[ix[n]], BUILD), M = (n) => mix(rig.leanX[n], rig.strongX[n], BUILD);

/** Triangles in a tree, for finding the skin under a plate and the light that reaches it. */
class Tree {
  constructor(tris) { this.t = tris; this.root = this.split(tris.map((_, i) => i)); }
  split(l) { const lo = [9, 9, 9], hi = [-9, -9, -9]; for (const i of l) for (const p of this.t[i]) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], p[c]); hi[c] = Math.max(hi[c], p[c]); } if (l.length < 7) return { lo, hi, l }; const s = sub(hi, lo), c = s[0] > s[1] && s[0] > s[2] ? 0 : s[1] > s[2] ? 1 : 2, m = (i) => this.t[i][0][c] + this.t[i][1][c] + this.t[i][2][c]; l.sort((a, b) => m(a) - m(b)); const h = l.length >> 1; return { lo, hi, a: this.split(l.slice(0, h)), b: this.split(l.slice(h)) }; }
  /** Nearest hit, or the furthest when far is set. */
  ray(o, d, max, far = false) {
    let best = far ? -1 : max; const inv = d.map((x) => 1 / (x || 1e-9)), st = [this.root];
    while (st.length) { const n = st.pop(); let t0 = 0, t1 = max; for (let c = 0; c < 3; c++) { let a = (n.lo[c] - o[c]) * inv[c], b = (n.hi[c] - o[c]) * inv[c]; if (a > b) [a, b] = [b, a]; t0 = Math.max(t0, a - 1e-5); t1 = Math.min(t1, b + 1e-5); } if (t0 > t1 || (!far && t0 > best) || (far && t1 < best)) continue;
      if (n.l) { for (const i of n.l) { const [A, B, C] = this.t[i], e1 = sub(B, A), e2 = sub(C, A), p = cross(d, e2), det = dot(e1, p); if (Math.abs(det) < 1e-14) continue; const f = 1 / det, s = sub(o, A), u = f * dot(s, p); if (u < 0 || u > 1) continue; const q = cross(s, e1), v = f * dot(d, q); if (v < 0 || u + v > 1) continue; const t = f * dot(e2, q); if (t > 1e-5 && (far ? t > best && t < max : t < best)) best = t; } } else st.push(n.a, n.b); }
    return far ? (best < 0 ? null : best) : best < max ? best : null;
  }
}
const trisOf = (m, bones) => { const o = []; for (let i = 0; i < m.idx.length; i += 3) { const t = [m.idx[i], m.idx[i + 1], m.idx[i + 2]]; if (!bones || t.some((v) => bones.test(m.B[v]))) o.push(t.map((v) => m.P[v])); } return o; };

// ------------------------------------------------------------------ charts: smooth surfaces laid over a part of the body
/** Radii over a grid, cleaned of holes, with muscles and wrinkles ironed out, but never inside the skin. */
function table(nu, nv, wrap, cast, iron) {
  let r = Array.from({ length: nv }, (_, j) => Array.from({ length: nu }, (_, i) => cast(i / (wrap ? nu : nu - 1), j / (nv - 1)))); const at = (g, j, i) => g[clamp(j, 0, nv - 1)][wrap ? (i + nu) % nu : clamp(i, 0, nu - 1)];
  for (let k = 0; k < 60 && r.some((x) => x.includes(null)); k++) r = r.map((row, j) => row.map((x, i) => { if (x !== null) return x; const n = [[0, 1], [0, -1], [1, 0], [-1, 0]].map(([a, b]) => at(r, j + a, i + b)).filter((y) => y !== null); return n.length ? n.reduce((a, b) => a + b, 0) / n.length : null; }));
  const skin = r, blur = (g) => g.map((row, j) => row.map((_, i) => { let s = 0, w = 0; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const k = (2 - Math.abs(a)) * (2 - Math.abs(b)); s += at(g, j + a, i + b) * k; w += k; } return s / w; }));
  for (let k = 0; k < iron; k++) r = blur(r).map((row, j) => row.map((x, i) => Math.max(x, skin[j][i]))); r = blur(blur(r));
  return (s, q) => { const x = wrap ? (((s % 1) + 1) % 1) * nu : clamp(s, 0, 1) * (nu - 1), y = clamp(q, 0, 1) * (nv - 1), i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j; return (at(r, j, i) * (1 - a) + at(r, j, i + 1) * a) * (1 - b) + (at(r, j + 1, i) * (1 - a) + at(r, j + 1, i + 1) * a) * b; };
}
/** Around a line from A to B. u in degrees, 0 towards ref and growing towards A->B x ref (or its opposite), v along the line. */
function tube(m, bones, A, B, ref, { v0 = 0, v1 = 1, flip = 1, iron = 6, max = 0.3, nu = 56, nv = 28, bend = null } = {}) {
  const ax = sub(B, A), L = len(ax), a = norm(ax), e1 = norm(sub(ref, mul(a, dot(ref, a)))), e2 = mul(cross(a, e1), flip), tree = new Tree(trisOf(m, bones)), mid = (v) => { const p = add(A, ax, v); return bend ? add(p, bend(v)) : p; }, dir = (u) => add(mul(e1, Math.cos(u)), e2, Math.sin(u));
  const R = table(nu, nv, true, (s, q) => tree.ray(mid(v0 + (v1 - v0) * q), dir(s * 2 * Math.PI), max, true), iron);
  return { L, at: (u, v, o) => { const s = (u * RAD) / (2 * Math.PI); return add(mid(v), dir(u * RAD), R(s, (v - v0) / (v1 - v0)) + o); } };
}
/** A cap seen from its middle: u and v in degrees to the side and up from the pole. */
function cap(m, bones, C, pole, up, { span = 85, iron = 5, max = 0.3, n = 36, grow = 0 } = {}) {
  const p = norm(pole), e2 = norm(sub(up, mul(p, dot(up, p)))), e1 = norm(cross(e2, p)), tree = m && new Tree(trisOf(m, bones)), dir = (u, v) => { const l = Math.hypot(u, v) * RAD, k = l < 1e-6 ? 0 : Math.sin(l) / l; return add(add(mul(p, Math.cos(l)), e1, u * RAD * k), e2, v * RAD * k); };
  const R = m ? table(n, n, false, (s, q) => tree.ray(C, dir((s * 2 - 1) * span, (q * 2 - 1) * span), max, true), iron) : () => grow;
  return { at: (u, v, o) => add(C, dir(u, v), R(u / span / 2 + 0.5, v / span / 2 + 0.5) + o) };
}
/** Like a globe: u degrees round from the front, v degrees up. */
function globe(m, C, { iron = 14, max = 0.3 } = {}) {
  const tree = new Tree(trisOf(m)), dir = (u, v) => [Math.sin(u) * Math.cos(v), Math.sin(v), -Math.cos(u) * Math.cos(v)], R = table(56, 40, true, (s, q) => tree.ray(C, dir(s * 2 * Math.PI, (q * 2 - 1) * 1.45), max, true), iron);
  return { at: (u, v, o) => add(C, dir(u * RAD, v * RAD), R(u / 360, (v * RAD) / 2.9 + 0.5) + o) };
}

// ------------------------------------------------------------------ plates
const IVORY = 0, GRAPHITE = 1, LIGHT = 2, VISOR = 3, STEEL = 4, UNDER = 5; let COARSE = 1; let out = { pos: [], nor: [], uv: [], bone: [], mat: [], open: [], flap: [], idx: [] }; const PIECES = [];
const piece = (n) => { let i = PIECES.indexOf(n); if (i < 0) i = PIECES.push(n) - 1; return i; };
const mirrorName = (n) => n.replace(/R$/, 'L');
function push(o, side) {
  // side 1 as shaped, -1 mirrored to the left
  const base = out.pos.length / 3, n = o.pos.length, c = mul(o.pos.reduce((a, b) => add(a, b), [0, 0, 0]), 1 / n), dirs = norm(o.nor.reduce((a, b) => add(a, b), [0, 0, 0])), f = (v) => (side > 0 ? v : [-v[0], v[1], v[2]]), pc = piece(side > 0 ? o.piece : mirrorName(o.piece)), bone = ix[side > 0 ? o.bone : mirrorName(o.bone)]; void c;
  for (let i = 0; i < n; i++) { out.pos.push(...f(o.pos[i])); out.nor.push(...f(o.nor[i])); const u = o.uv[i]; out.uv.push(side > 0 || o.style === 12 ? u[0] : -u[0], u[1], u[2], u[3]); out.bone.push(bone); out.mat.push([o.mat[i] ?? o.mat, pc, o.style ?? 0]); out.open.push(...f(mul(dirs, o.open ?? 0.05))); out.flap.push(...f(o.flap ? o.flap(o.pos[i]) : [0, 0, 0])); }
  for (let i = 0; i < o.idx.length; i += 3) side > 0 ? out.idx.push(base + o.idx[i], base + o.idx[i + 1], base + o.idx[i + 2]) : out.idx.push(base + o.idx[i], base + o.idx[i + 2], base + o.idx[i + 1]);
}
/**
 * One plate: a patch of a chart with a rounded edge and visible thickness.
 * u, v: its range. o: height over the skin. crown: extra height in the middle. lift(s, q): any other shape, s and q from -1 to 1.
 * low, high(s): moves the lower and upper edge. taper(q): narrows it. both: also on the other side of the body.
 */
function plate(chart, { u, v, o = 0.01, crown = 0.004, lift, low, high, taper, slant, n = [6, 6], bevel = 0.0022, thick = 0.008, bone, piece: pc, mat = IVORY, style = 0, both = true, open, flap }) {
  const lod = (x) => (COARSE === 1 || x < 3 ? x : Math.max(2, Math.round(x * COARSE))), ns = lod(n[0]), nq = lod(n[1]), map = (s, q) => { const k = taper ? taper(q) : 1, um = (u[0] + u[1]) / 2, uh = (u[1] - u[0]) / 2, a = v[0] + (low ? low(s) : 0), b = v[1] + (high ? high(s) : 0); return [um + uh * s * k + (slant ? slant(q) : 0), a + ((b - a) * (q + 1)) / 2]; }, H = (s, q) => o + crown * (1 - s * s) * (1 - q * q) + (lift ? lift(s, q) : 0), P = (s, q, h = 0) => { const [a, b] = map(s, q); return chart.at(a, b, H(s, q) + h); };
  const e = 0.012, nrm = (s, q) => { const a = sub(P(s + e, q), P(s - e, q)), b = sub(P(s, q + e), P(s, q - e)); let c = norm(cross(a, b)); const out = sub(P(s, q, 0.01), P(s, q)); if (dot(c, out) < 0) c = mul(c, -1); return c; };
  // Rows of the grid: the bevel is as wide in metres everywhere
  const wS = (q) => { let l = 0; for (let i = 0; i < 8; i++) l += len(sub(P(-1 + (i + 1) / 4, q), P(-1 + i / 4, q))); return l; }, wQ = (s) => { let l = 0; for (let i = 0; i < 8; i++) l += len(sub(P(s, -1 + (i + 1) / 4), P(s, -1 + i / 4))); return l; };
  const S = [], Q = []; for (let i = 0; i <= ns; i++) S.push(-1 + (2 * i) / ns); for (let i = 0; i <= nq; i++) Q.push(-1 + (2 * i) / nq); const ls = Q.map(wS), lq = S.map(wQ), r = { pos: [], nor: [], uv: [], idx: [], mat, style, bone, piece: pc, open, flap }, id = [];
  const vert = (p, nn, uv) => { r.pos.push(p); r.nor.push(nn); r.uv.push(uv); return r.pos.length - 1; };
  for (let j = 0; j <= nq; j++) for (let i = 0; i <= ns; i++) { const ks = Math.min(0.45, bevel / ls[j]) * 2, kq = Math.min(0.45, bevel / lq[i]) * 2, s = S[i] * (1 - ks), q = Q[j] * (1 - kq); id.push(vert(P(s, q), nrm(s, q), [(S[i] * ls[j]) / 2, (Q[j] * lq[i]) / 2, ls[j] / 2, lq[i] / 2])); }
  const W = ns + 1, quad = (a, b, c, d) => { const n0 = cross(sub(r.pos[b], r.pos[a]), sub(r.pos[c], r.pos[a])), want = add(add(r.nor[a], r.nor[b]), r.nor[c]); dot(n0, want) >= 0 ? r.idx.push(a, b, c, a, c, d) : r.idx.push(a, c, b, a, d, c); };
  for (let j = 0; j < nq; j++) for (let i = 0; i < ns; i++) quad(j * W + i, j * W + i + 1, (j + 1) * W + i + 1, (j + 1) * W + i);
  // The rim: once round, down the side and under
  const loop = []; for (let i = 0; i < ns; i++) loop.push([i, 0]); for (let j = 0; j < nq; j++) loop.push([ns, j]); for (let i = ns; i > 0; i--) loop.push([i, nq]); for (let j = nq; j > 0; j--) loop.push([0, j]);
  const rim = loop.map(([i, j]) => { const s = S[i], q = Q[j], c = P(s, q), nn = nrm(s * 0.98, q * 0.98), inn = P(s * 0.9, q * 0.9), corner = (i === 0 || i === ns) && (j === 0 || j === nq); let side = i === 0 || i === ns ? sub(P(s, q), P(s * 0.9, q)) : sub(P(s, q), P(s, q * 0.9)); if (corner) side = sub(c, inn); side = norm(sub(side, mul(nn, dot(side, nn)))); const uv = r.uv[id[j * W + i]]; const p1 = add(add(c, nn, -bevel), side, corner ? -bevel * 0.4 : 0), p2 = add(p1, nn, -thick + bevel); return [id[j * W + i], vert(p1, side, uv), vert(add(p2, side, -thick * 0.25), norm(add(side, nn, -0.4)), uv)]; });
  for (let i = 0; i < rim.length; i++) { const a = rim[i], b = rim[(i + 1) % rim.length]; quad(a[0], b[0], b[1], a[1]); quad(a[1], b[1], b[2], a[2]); }
  push(r, 1); if (both) push(r, -1);
}
/** A swept blade: a flat wing profile from a root edge to a tip edge, thin at the sides. */
function blade({ a0, a1, b0, b1, up, w = 0.01, wt = 0.004, n = 5, curve = [0, 0, 0], bone, piece: pc, mat = IVORY, style = 0, flap, both = true, glow = 0 }) {
  if (COARSE < 1) n = Math.max(3, Math.round(n * COARSE)); const r = { pos: [], nor: [], uv: [], idx: [], mat: [], style: glow ? 12 : style, bone, piece: pc, flap, open: 0.08 }, prof = [[0, 0], [0.12, 0.7], [0.45, 1], [0.8, 0.7], [1, 0]], ring = [...prof, ...prof.slice(1, 4).reverse().map(([x, y]) => [x, -y])], K = ring.length, U = norm(up);
  for (let j = 0; j <= n; j++) { const t = j / n, bow = mul(curve, 4 * t * (1 - t)), A = add(mix(a0, b0, t), bow), B = add(mix(a1, b1, t), bow), h = w + (wt - w) * t, chord = norm(sub(B, A)); ring.forEach(([x, y]) => { r.pos.push(add(mix(A, B, x), U, y * h)); const nn = x < 0.05 ? mul(chord, -1) : x > 0.95 ? chord : norm(add(mul(U, Math.sign(y)), chord, (x - 0.45) * 0.5)); r.nor.push(nn); r.uv.push([(x - 0.5) * len(sub(B, A)), (t - 0.5) * len(sub(a0, b0)), len(sub(B, A)) / 2, len(sub(a0, b0)) / 2]); r.mat.push(mat); }); }
  const q = (a, b, c, d) => { const m = cross(sub(r.pos[b], r.pos[a]), sub(r.pos[c], r.pos[a])), w2 = add(add(r.nor[a], r.nor[b]), add(r.nor[c], r.nor[d])); dot(m, w2) >= 0 ? r.idx.push(a, b, c, a, c, d) : r.idx.push(a, c, b, a, d, c); };
  for (let j = 0; j < n; j++) for (let i = 0; i < K; i++) q(j * K + i, j * K + ((i + 1) % K), (j + 1) * K + ((i + 1) % K), (j + 1) * K + i); for (const j of [0, n]) { const c = r.pos.length, m = j ? 1 : -1; r.pos.push(mul(ring.reduce((s, _, i) => add(s, r.pos[j * K + i]), [0, 0, 0]), 1 / K)); r.nor.push(norm(mul(sub(b0, a0), m))); r.uv.push([0, 0, 0.01, 0.01]); r.mat.push(mat); for (let i = 0; i < K; i++) q(c, j * K + i, j * K + ((i + 1) % K), c); }
  push(r, 1); if (both) push(r, -1);
}
const { design } = await import('./armor-design.mjs');
/** For the head: worn by nobody who looks out of it, so it is drawn on its own. */
const onHead = (bone) => bone === ix.head || bone === ix.neck;
function bake(coarse) {
  COARSE = coarse; out = { pos: [], nor: [], uv: [], bone: [], mat: [], open: [], flap: [], idx: [] };
  design({ body, head, pants, shoes, J, M, tube, cap, globe, plate, blade, add, sub, mul, norm, cross, dot, mix, smooth, clamp, IVORY, GRAPHITE, LIGHT, VISOR, STEEL, UNDER });
  // How much sky each point sees
  const nV = out.pos.length / 3, V3 = (a, i) => [a[i * 3], a[i * 3 + 1], a[i * 3 + 2]], all = []; for (let i = 0; i < out.idx.length; i += 3) all.push([0, 1, 2].map((k) => V3(out.pos, out.idx[i + k]))); const world = new Tree([...all, ...trisOf(body)]), ao = [], RAYS = 40;
  const sph = Array.from({ length: RAYS }, (_, i) => { const z = 1 - (2 * i + 1) / RAYS, a = i * 2.39996, r = Math.sqrt(1 - z * z); return [r * Math.cos(a), z, r * Math.sin(a)]; });
  for (let i = 0; i < nV; i++) { const n = V3(out.nor, i), p = add(V3(out.pos, i), n, 0.0015); let s = 0, w = 0; for (const d of sph) { const c = dot(d, n); if (c < 0.08) continue; w += c; const t = world.ray(p, d, 0.09); s += c * (t === null ? 1 : Math.sqrt(t / 0.09) * 0.8); } ao.push(s / w); }
  // The middle of each piece, which it turns around in flight
  const mid = PIECES.map(() => [0, 0, 0, 0]); for (let i = 0; i < nV; i++) { const m = mid[out.mat[i][1]], p = V3(out.pos, i); for (let c = 0; c < 3; c++) m[c] += p[c]; m[3]++; }
  const pivot = out.mat.flatMap((m) => [0, 1, 2].map((c) => mid[m[1]][c] / mid[m[1]][3])), a = [], b = []; for (let i = 0; i < out.idx.length; i += 3) (onHead(out.bone[out.idx[i]]) ? b : a).push(out.idx[i], out.idx[i + 1], out.idx[i + 2]);
  const q = (T, x, k) => T.from(x, (v) => Math.round(clamp(v * k, -32767, 32767)));
  console.log(`${nV} corners, ${a.length / 3} triangles on the body, ${b.length / 3} on the head`);
  return { pos: q(Int16Array, out.pos, 16000), nor: Int8Array.from(out.nor, (x) => Math.round(x * 127)), uv: q(Int16Array, out.uv, 30000), bone: Uint8Array.from(out.bone), mat: Uint8Array.from(out.mat.flatMap((m, i) => [m[0], m[1], Math.round(ao[i] * 255), m[2]])), open: Int8Array.from(out.open, (x) => Math.round(clamp(x * 1000, -127, 127))), flap: Int8Array.from(out.flap, (x) => Math.round(clamp(x * 800, -127, 127))), pivot: q(Int16Array, pivot, 16000), idx: Uint16Array.from(a), idxh: Uint16Array.from(b) };
}
const parts = {}; for (const [n, k] of [['fine', 1], ['light', 0.6]]) for (const [key, a] of Object.entries(bake(k))) parts[`${n}.${key}`] = a;
let at = 0; const map = {}, chunks = []; for (const [k, a] of Object.entries(parts)) { const pad = (4 - (at % 4)) % 4; if (pad) { chunks.push(Buffer.alloc(pad)); at += pad; } map[k] = [at, a.length]; const b = Buffer.from(a.buffer, a.byteOffset, a.byteLength); chunks.push(b); at += b.length; }
let hdr = Buffer.from(JSON.stringify({ build: BUILD, pieces: PIECES, map })); hdr = Buffer.concat([hdr, Buffer.alloc((4 - (hdr.length % 4)) % 4, 32)]); const sz = Buffer.alloc(4); sz.writeUInt32LE(hdr.length); const file = gzipSync(Buffer.concat([sz, hdr, ...chunks]), { level: 9 }); writeFileSync(new URL('armor.bin', root), file);
console.log(`${PIECES.length} pieces, ${(file.length / 1024).toFixed(0)} KB`);
