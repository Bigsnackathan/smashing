// The hero: two sculpted bodies (the boy and what he becomes), an expression, clothes and hair, on one skeleton.
// Shapes come from MakeHuman's CC0 data; this file exaggerates the muscles, unwraps the skin and bakes its relief.
import { MeshoptSimplifier as MS } from 'meshoptimizer/simplifier';
import { mesh } from './people.mjs';
import { ambient, charts, neighbours, paint, smooth, subdivide, triangles, vertexNormals } from './surface.mjs';

const ID = { sex: 'male', race: { caucasian: 0.65, african: 0.15, asian: 0.2 } };
/** How far each part's muscles are pushed past MakeHuman's own strongest shape. */
const AMP = { hips: 0.35, spine: 0.75, chest: 0.85, clav: 0.8, neck: 0.55, arm: 0.4, armT: 0.6, fore: 0.75, foreT: 0.55, leg: 0.45, shin: 0.35 };
const LEAN = { age: { child: 0.3, young: 0.7 }, muscle: 0.32, weight: -0.35, ideal: 0.8, extra: { 'eyes/*-eye-scale-incr': 0.2, 'eyes/*-eye-bag-decr': 0.7, 'nose/nose-scale-horiz-decr': 0.3, 'chin/chin-jaw-drop-incr': 0.2, 'eyebrows/eyebrows-trans-down': 0.4, 'cheek/*-cheek-volume-decr': 0.4, 'head/head-fat-decr': 0.4 } };
const STRONG = {
  age: { young: 0.94, old: 0.06 }, muscle: 1.45, weight: 0.12, ideal: 1, extra: {
    'torso/torso-vshape-incr': 0.75, 'torso/torso-muscle-pectoral-incr': 0.8, 'torso/torso-muscle-dorsi-incr': 1.1, 'torso/torso-scale-horiz-incr': 0.35, 'hip/hip-scale-horiz-decr': 0.3,
    'armslegs/*-upperarm-shoulder-muscle-incr': 1.15, 'armslegs/*-upperarm-muscle-incr': 0.85, 'armslegs/*-lowerarm-muscle-incr': 1.5, 'armslegs/*-lowerarm-scale-horiz-incr': 0.4, 'armslegs/*-upperleg-muscle-incr': 1.2, 'armslegs/*-lowerleg-muscle-incr': 1.1,
    'armslegs/*-hand-scale-incr': 1.5, 'armslegs/*-hand-fingers-diameter-incr': 2.6, 'armslegs/*-hand-fingers-length-decr': 0.5, 'armslegs/*-foot-scale-incr': 1, 'neck/neck-scale-horiz-incr': 1.5, 'neck/neck-scale-depth-incr': 1, 'neck/neck-scale-vert-decr': 0.6,
    'eyes/*-eye-scale-decr': 0.12, 'eyes/*-eye-bag-decr': 0.4, 'eyebrows/eyebrows-trans-forward': 0.55, 'eyebrows/eyebrows-trans-down': 0.75, 'eyebrows/eyebrows-angle-down': 0.7, 'forehead/forehead-nubian-incr': 0.2, 'chin/chin-width-incr': 0.65, 'chin/chin-prominent-incr': 0.6, 'chin/chin-bones-incr': 0.7, 'chin/chin-jaw-drop-incr': 0.3,
    'head/head-square': 0.55, 'cheek/*-cheek-bones-incr': 0.7, 'cheek/*-cheek-inner-decr': 0.5, 'cheek/*-cheek-volume-decr': 0.6, 'nose/nose-width1-incr': 0.4, 'nose/nose-width3-incr': 0.3, 'mouth/mouth-scale-horiz-incr': 0.35, 'mouth/mouth-angles-down': 0.35 },
};
const unit = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => ['expression/units/caucasian/' + k, v]));
const SNARL = unit({ 'eyebrows-left-down': 1, 'eyebrows-right-down': 1, 'nose-compression': 0.6, 'nose-left-elevation': 0.4, 'nose-right-elevation': 0.4, 'nose-left-dilatation': 0.7, 'nose-right-dilatation': 0.7, 'mouth-upward-retraction': 0.35, 'mouth-retraction': 0.5, 'mouth-open': 0.22, 'mouth-depression-retraction': 0.55, 'neck-platysma': 0.8, 'eye-left-slit': 0.3, 'eye-right-slit': 0.3 });

/** Every bone, with its parent and the MakeHuman joint it turns about. The last five per side carry the skin across a joint. */
const FING = [1, 2, 3, 4, 5].flatMap((f) => [1, 2, 3].map((j) => [`f${f}${j}`, j === 1 ? 'hand' : `f${f}${j - 1}`, `finger${f}-${j}`]));
const CORE = [['hips', null, 'spine05'], ['spine', 'hips', 'spine04'], ['chest', 'spine', 'spine02'], ['neck', 'chest', 'neck01'], ['head', 'neck', 'head'], ['jaw', 'head', 'jaw']];
const SIDE = [['clav', 'chest', 'clavicle'], ['arm', 'clav', 'upperarm01'], ['armT', 'arm', 'upperarm02'], ['fore', 'arm', 'lowerarm01'], ['foreT', 'fore', 'lowerarm02'], ['hand', 'fore', 'wrist'], ...FING, ['leg', 'hips', 'upperleg01'], ['shin', 'leg', 'lowerleg01'], ['foot', 'shin', 'foot'], ['toe', 'foot', 'toe3-1'],
  ['sho', 'clav', 'upperarm01'], ['elb', 'arm', 'lowerarm01'], ['wri', 'fore', 'wrist'], ['hip', 'hips', 'upperleg01'], ['kne', 'leg', 'lowerleg01']];
export const RIG = [...CORE, ...['R', 'L'].flatMap((s) => SIDE.map(([n, p, j]) => [n + s, CORE.some((c) => c[0] === p) ? p : p + s, `${j}.${s}`]))];
const B = Object.fromEntries(RIG.map((r, i) => [r[0], i]));
/** Which of our bones carries what MakeHuman gave to one of its own. */
function owner(n) {
  const m = n.match(/^(.*)\.(L|R)$/), s = m?.[2] ?? '', b = m?.[1] ?? n, f = b.match(/^finger(\d)-(\d)/);
  if (f) return `f${f[1]}${f[2]}${s}`;
  const direct = { clavicle: 'clav', shoulder01: 'clav', upperarm01: 'arm', upperarm02: 'armT', lowerarm01: 'fore', lowerarm02: 'foreT', upperleg01: 'leg', upperleg02: 'leg', lowerleg01: 'shin', lowerleg02: 'shin', foot: 'foot' }[b]; if (direct) return direct + s;
  if (/^(wrist|metacarpal)/.test(b)) return 'hand' + s; if (/^toe/.test(b)) return 'toe' + s; if (/^(root|pelvis|spine05)/.test(b)) return 'hips'; if (/^spine0[43]/.test(b)) return 'spine'; if (/^(spine0[12]|breast)/.test(b)) return 'chest'; if (/^neck/.test(b)) return 'neck';
  return /^(jaw|oris04|oris06|oris07|tongue|special0[34])/.test(b) ? 'jaw' : 'head';
}
/** Near a joint, half of what two bones share goes to a third one that turns half as far, so the limb keeps its volume. */
function bridge(w) {
  for (const s of ['R', 'L']) for (const [as, bs, h] of [[['chest', 'clav'], ['arm'], 'sho'], [['arm', 'armT'], ['fore'], 'elb'], [['foreT'], ['hand'], 'wri'], [['hips'], ['leg'], 'hip'], [['leg'], ['shin'], 'kne']]) {
    const id = (n) => B[n + s] ?? B[n], a = as.reduce((t, n) => t + (w.get(id(n)) ?? 0), 0), b = bs.reduce((t, n) => t + (w.get(id(n)) ?? 0), 0), m = Math.min(a, b) * 0.95; if (m < 0.004) continue;
    for (const [l, t] of [[as, a], [bs, b]]) for (const n of l) { const v = w.get(id(n)); if (v) w.set(id(n), v * (1 - m / t)); } w.set(B[h + s], (w.get(B[h + s]) ?? 0) + 2 * m);
  }
  return w;
}
const fall = (d) => Math.exp(-d * d), clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), step = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

export async function hero(L, { size, log = console.log }) {
  await MS.ready;
  const own = L.names.map((n) => B[owner(n)]), toRig = (raw) => { const m = new Map(); let t = 0; for (const [b, x] of raw) { m.set(own[b], (m.get(own[b]) ?? 0) + x); t += x; } for (const [k, v] of m) m.set(k, v / t); return m; };
  const headish = L.weightsOf.map((w) => { let s = 0, t = 0; for (const [b, x] of w) { t += x; if (own[b] === B.head || own[b] === B.jaw) s += x; } return t ? s / t : 0; });
  /** What the sliders cannot do: a smaller head on a bigger body, and trapezius muscles that climb to the ears. */
  const push = (p) => {
    const nk = L.joint(p, 'neck01'), hd = L.joint(p, 'head'), sh = L.joint(p, 'upperarm01.L'), wrists = ['L', 'R'].map((s) => { const q = L.joint(p, 'wrist.' + s), e = L.joint(p, 'lowerarm01.' + s); return { p: q, d: q.clone().sub(e).normalize() }; });
    const digits = ['L', 'R'].flatMap((s) => [1, 2, 3, 4, 5].flatMap((f) => [1, 2, 3].map((k) => { const a = L.joint(p, `finger${f}-${k}.${s}`), d = L.joint(p, `finger${f}-${k}.${s}`, 'tail').sub(a); return { a, d, n: d.lengthSq(), root: k === 1, thumb: f === 1 }; })));
    for (let i = 0; i < p.length; i += 3) {
      const h = headish[i / 3]; if (h > 0) for (const [k, c] of [[0, 0], [1, hd.y - 0.1], [2, hd.z]]) p[i + k] = c + (p[i + k] - c) * (1 - 0.025 * h);
      const x = Math.abs(p[i]), y = p[i + 1], z = p[i + 2], g = fall((x - sh.x * 0.44) / 0.62) * fall((y - (nk.y + 0.1)) / 0.55) * fall((z - nk.z + 0.1) / 0.75) * (1 - h); p[i + 1] += g * 0.5; p[i + 2] -= g * 0.1;
      // A wrist to match the hand
      const w = wrists[p[i] > 0 ? 0 : 1], along = (p[i] - w.p.x) * w.d.x + (y - w.p.y) * w.d.y + (z - w.p.z) * w.d.z, thick = 0.46 * fall((along + 0.35) / (along > -0.35 ? 0.5 : 0.75)), off = [p[i] - w.p.x - w.d.x * along, y - w.p.y - w.d.y * along, z - w.p.z - w.d.z * along];
      if (thick > 0.004 && Math.hypot(...off) < 1) for (let k = 0; k < 3; k++) p[i + k] += off[k] * thick;
      // and fingers thick enough to fill a fist
      if (along > 0.55 && along < 3) { let best = 9, q = null; for (const l of digits) { if (l.a.x > 0 !== p[i] > 0) continue; const t = clamp(((p[i] - l.a.x) * l.d.x + (p[i + 1] - l.a.y) * l.d.y + (p[i + 2] - l.a.z) * l.d.z) / l.n), r = [p[i] - l.a.x - l.d.x * t, p[i + 1] - l.a.y - l.d.y * t, p[i + 2] - l.a.z - l.d.z * t], d = Math.hypot(...r); if (d < best) { best = d; q = [r, l.root ? step(0.35, 0.8, t) : 1, l.thumb]; } } if (best < 0.32) for (let k = 0; k < 3; k++) p[i + k] += q[0][k] * q[1] * (q[2] ? 0.2 : 0.34); }
    } return p;
  };
  const withFace = (b, k) => ({ ...b, extra: { ...b.extra, ...Object.fromEntries(Object.entries(SNARL).map(([n, v]) => [n, v * k])) } });
  const P = [L.shape({ ...ID, ...LEAN }), push(L.shape({ ...ID, ...STRONG })), push(L.shape({ ...ID, ...withFace(STRONG, 1) }))];
  // Both stand on the ground with their eyes at the same height, so growing never moves the player's view
  const frames = P.map((p, k) => { const q = k === 2 ? P[1] : p; let lo = 1e9; for (let i = 0; i < 13380; i++) lo = Math.min(lo, q[i * 3 + 1]); const e = L.joint(q, 'eye.L'), s = 1.585 / (e.y - lo), z = L.joint(q, 'spine05').z; return { s, lo, z }; });
  const S = P.map((p, k) => { const f = frames[k], move = (v) => v.set(-v.x * f.s, (v.y - f.lo) * f.s, -(v.z - f.z) * f.s); return { p, move }; });
  const joints = [0, 1].map((k) => RIG.map(([, , j]) => S[k].move(L.joint(P[k], j)).toArray())), extra = [0, 1].map((k) => { const o = {}; for (const s of ['L', 'R']) { o['eye' + s] = S[k].move(L.joint(P[k], 'eye.' + s)).toArray(); for (const f of [1, 2, 3, 4, 5]) o[`tip${f}${s}`] = S[k].move(L.joint(P[k], `finger${f}-3.${s}`, 'tail')).toArray(); } return o; });

  // --- the skin: muscles pushed further out of a mesh whose edges already follow them
  const body = L.piece('body_male_muscle_13290', S), n = body.main.length, nb = neighbours(n, body.faces), W = body.raw.map(toRig), sum = (w, k) => { let t = 0; for (const [b, x] of w) t += x * (k[RIG[b][0].replace(/[LR]$/, '')] ?? 0); return t; };
  const amp = W.map((w) => sum(w, AMP)), on = amp.map((a) => (a > 0 ? 1 : 0));
  body.pos = body.pos.map((pos, k) => { const a = smooth(pos, nb, 4, on), b = smooth(a, nb, 14, on), g = k ? 1 : 0.12; return pos.map((v, i) => { const m = amp[(i / 3) | 0] * g; return v + (v - a[i]) * m * 0.3 + (a[i] - b[i]) * m; }); });
  const ctrl = Float64Array.from(body.pos[1]); body.pos = body.pos.map((p) => subdivide(Float64Array.from(p), body.faces, body.uvs).pos.slice(0, n * 3)); // on the smooth surface, not around it
  body.nor = body.pos.map((p) => vertexNormals(p, triangles(body.faces)));

  // --- clothes: fitted by MakeHuman, then pushed clear of the bigger muscles
  const suit = L.piece('outfit_male_casualsuit04', S), shoes = L.piece('shoes_shoes05', S), grid = body.pos.map((p) => cells(p));
  const wrap = (pc, gap) => { const nn = neighbours(pc.main.length, pc.faces); pc.pos = pc.pos.map((p, k) => { const N = vertexNormals(p, triangles(pc.faces)); for (let pass = 0; pass < 3; pass++) { const d = new Float64Array(p.length); for (let v = 0; v < p.length; v += 3) { const h = grid[k](p[v], p[v + 1], p[v + 2], body.pos[k], body.nor[k]); const need = gap - h.d; if (need > 0) for (let e = 0; e < 3; e++) d[v + e] = (h.n[e] * 0.7 + N[v + e] * 0.3) * Math.min(need, 0.09); } const s = smooth(d, nn, pass < 2 ? 3 : 0, null); p = p.map((x, i) => x + (Math.abs(s[i]) > Math.abs(d[i]) ? s[i] : d[i])); } return p; }); return pc; };
  wrap(suit, 0.007); wrap(shoes, 0.004);

  const y0 = (v) => body.pos[0][v * 3 + 1], x0 = (v) => Math.abs(body.pos[0][v * 3]), hw = W.map((w) => (w.get(B.head) ?? 0) + (w.get(B.jaw) ?? 0) + (w.get(B.neck) ?? 0) * 0.5), waist = joints[0][B.hips][1];
  // His trousers never come off, so nothing exists underneath the hips
  const alive = (v) => !(y0(v) > 0.76 && y0(v) < waist - 0.03 && x0(v) < 0.3 && sum(W[v], { arm: 1, armT: 1, fore: 1, foreT: 1, hand: 1, wri: 1, f11: 1, f12: 1, f13: 1, f21: 1, f22: 1, f23: 1, f31: 1, f32: 1, f33: 1, f41: 1, f42: 1, f43: 1, f51: 1, f52: 1, f53: 1 }) < 0.3);
  const isl = islands(suit), top = (v) => isl(v)[1] > 1.2;
  const cover = (v) => { const b = body.main[v]; return shoes.hides.has(b) ? 3 : !suit.hides.has(b) ? 0 : y0(v) > waist + 0.03 ? 1 : 2; };

  // --- one drawing sheet for both halves of the body, with the most room for what he sees most: hands and forearms
  const part = (f) => { const w = new Map(); for (const v of f.v) for (const [b, x] of W[v]) w.set(b, (w.get(b) ?? 0) + x); const k = sum(w, { arm: 1, armT: 1, fore: 1, foreT: 1 }), h = sum(w, { shin: 1 }); return k > 2 ? 'arm' : h > 2 ? 'shin' : 'rest'; };
  const old = { faces: body.faces, uvs: body.uvs }, DENS = { hand: 1.75, arm: 1.5, armT: 1.55, fore: 1.75, foreT: 1.8, clav: 1.35, chest: 1.3, spine: 1.2, hips: 0.35, neck: 1, head: 1.4, jaw: 1.4, leg: 0.4, shin: 0.75, foot: 0.6, toe: 0.6, ...Object.fromEntries(FING.map((f) => [f[0], 1.6])) };
  const atlas = charts(body, part, (v) => sum(W[v], DENS)), occ = smooth(ambient(body.pos[1], body.nor[1], triangles(body.faces)), nb, 2, null, 1); log('unwrapped, baking relief');
  // Veins show on the back of the hand and the outside of the arm, not on palms and fingertips
  const back = (v) => { const k = body.pos[1][v * 3] > 0 ? 'R' : 'L', h = joints[1][B['hand' + k]], a = joints[1][B['f21' + k]], c = joints[1][B['f51' + k]], x = [0, 1, 2].map((e) => a[e] - h[e]), y = [0, 1, 2].map((e) => c[e] - h[e]), up = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]].map((q) => (k === 'R' ? q : -q)), l = Math.hypot(...up), f = (body.nor[1][v * 3] * up[0] + body.nor[1][v * 3 + 1] * up[1] + body.nor[1][v * 3 + 2] * up[2]) / l, hand = clamp(W[v].get(B['hand' + k]) ?? 0); return 1 - hand * (1 - step(0.2, 0.6, f)); };
  const maps = paint({ ctrl, ...atlas, old, nor: body.nor[1], occ, way: fibres(body, W, joints[1]), size, origin: ((a, e) => a.map((x, k) => x + (e[k] - x) * 0.25))(joints[1][B.armR], joints[1][B.foreR]), fan: W.map((w, v) => clamp(sum(w, { chest: 1, clav: 1, spine: 0.4 }) * step(1.12, 1.2, body.pos[1][v * 3 + 1]))), veiny: W.map((w, v) => clamp(back(v) * sum(w, { fore: 1, foreT: 0.9, hand: 0.75, armT: 0.7, arm: 0.55, clav: 0.3, neck: 0.3, shin: 0.5, foot: 0.6, chest: 0.12 }))), meat: W.map((w) => clamp(sum(w, { chest: 1, clav: 1, spine: 0.8, hips: 0.6, neck: 0.6, arm: 1, armT: 1, fore: 1, foreT: 0.6, leg: 1, shin: 0.8, hand: 0.25 }))) });
  body.faces = atlas.faces; body.uvs = atlas.uvs;

  const out = {}, add = (name, m, tris, lite, opt = {}) => { m = simplify(m, tris); out[name] = { m, light: light(m, lite), ...opt }; log('hero', name, (m.idx.length / 3) | 0, 'tris', (out[name].light.length / 3) | 0, 'light', m.uv.length / 2, 'verts'); };
  const dress = (m, pc) => { m.weights = m.src.map((v) => bridge(toRig(pc.raw[v]))); return m; };
  /** How much each point swells when the elbow bends: biceps out, forearm tightening behind it. */
  const flex = (v) => { const w = W[v], s = body.pos[1][v * 3] > 0 ? 'R' : 'L', a = joints[1][B['arm' + s]], e = joints[1][B['fore' + s]], p = [0, 1, 2].map((k) => body.pos[1][v * 3 + k]), d = [0, 1, 2].map((k) => e[k] - a[k]), l = Math.hypot(...d), t = d.reduce((q, x, k) => q + x * (p[k] - a[k]), 0) / l / l, up = sum(w, { arm: 1, armT: 1 }); const h = joints[1][B['hand' + s]], c = [0, 1, 2].map((k) => h[k] - e[k]), cu = c[0] * 0 + c[1] * d[1] / l / l + c[2] * d[2] / l / l; let f = [0, 1, 2].map((k) => c[k] - d[k] * (c.reduce((q, x, j) => q + x * d[j], 0) / l / l)); const fl = Math.hypot(...f) || 1; f = f.map((x) => x / fl); const facing = body.nor[1][v * 3] * f[0] + body.nor[1][v * 3 + 1] * f[1] + body.nor[1][v * 3 + 2] * f[2]; void cu;
    return up * fall((t - 0.6) / 0.24) * step(-0.1, 0.75, facing) + 0.4 * up * fall((t - 0.45) / 0.25) * step(0.2, 0.9, -facing) + 0.45 * sum(w, { fore: 1 }) * step(-0.2, 0.8, facing); };
  const isHead = (v) => hw[v] > 0.5, extraOf = (m, f) => { m.extra = Float32Array.from(m.src, f); return m; };
  const hairline = scalp(body, joints, extra, W);
  add('body', extraOf(dress(mesh(body, alive, null, (f) => !f.some(isHead)), body), flex), 17000, 8600, { cover });
  add('head', extraOf(dress(mesh(body, () => true, null, (f) => f.some(isHead)), body), (v) => hairline(v)), 8200, 4200, { snarl: true });
  add('shirt', extraOf(dress(mesh(suit, top), suit), seams(suit, joints)), 3600, 1500);
  add('pants', extraOf(dress(mesh(suit, (v) => !top(v)), suit), () => 0), 4200, 2100);
  add('shoes', extraOf(dress(mesh(shoes), shoes), () => 0), 2400, 1100);
  const bits = ['eyes_low-poly', 'eyebrows_eyebrow009', 'eyelashes_eyelashes01', 'teeth_teeth_base'].map((f, k) => { const pc = L.piece(f, S); let m = dress(quarter(mesh(pc), k), pc); if (k === 3) m = simplify(m, 700); m.extra = new Float32Array(m.uv.length / 2).fill(k / 4); return m; });
  add('face', join(bits), 1800, 1800, { snarl: true });
  add('hair', locks(body, hairline, joints, extra), 9000, 9000, { snarl: true }); out.hair.light = out.hair.m.idx.slice(0, 3 * 8 * 640); // the locks come in random order, so a headset simply gets fewer
  return { out, rig: { names: RIG.map((r) => r[0]), parent: RIG.map((r) => (r[1] === null ? -1 : B[r[1]])), lean: joints[0], strong: joints[1], leanX: extra[0], strongX: extra[1] }, maps };
}

/** Nearest skin point to a place, and how far outside the skin that place is. */
function cells(p) {
  const C = 0.03, m = new Map(), k = (x, y, z) => ((x + 60) * 130 + (y + 5)) * 130 + z + 60, q = (v) => Math.floor(v / C); for (let i = 0; i < p.length; i += 3) { const h = k(q(p[i]), q(p[i + 1]), q(p[i + 2])); let l = m.get(h); if (!l) m.set(h, (l = [])); l.push(i); }
  return (x, y, z, P, N) => { const near = []; for (let r = 1; r < 5 && near.length < 4; r++) { near.length = 0; for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) for (let c = -r; c <= r; c++) { const l = m.get(k(q(x) + a, q(y) + b, q(z) + c)); if (l) for (const i of l) near.push([Math.hypot(P[i] - x, P[i + 1] - y, P[i + 2] - z), i]); } }
    if (!near.length) return { d: 1, n: [0, 0, 0] }; near.sort((a, b) => a[0] - b[0]); let d = 0, w = 0; const o = [0, 0, 0]; for (const [l, i] of near.slice(0, 5)) { const g = 1 / (l + 0.004); d += g * ((x - P[i]) * N[i] + (y - P[i + 1]) * N[i + 1] + (z - P[i + 2]) * N[i + 2]); for (let e = 0; e < 3; e++) o[e] += N[i + e] * g; w += g; } return { d: d / w, n: o.map((v) => v / w) }; };
}
/** Which way the muscle under each point pulls. */
function fibres(body, W, J) {
  const n = body.main.length, p = body.pos[1], o = new Float64Array(n * 3), dir = (a, b) => { const d = [0, 1, 2].map((k) => b[k] - a[k]), l = Math.hypot(...d) || 1; return d.map((x) => x / l); };
  for (let v = 0; v < n; v++) { const s = p[v * 3] > 0 ? 'R' : 'L', at = [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]], a = J[B['arm' + s]], e = J[B['fore' + s]], h = J[B['hand' + s]], arm = dir(a, e), pit = [a[0] + arm[0] * 0.07, a[1] + arm[1] * 0.07, a[2]], fan = dir(pit, at), up = [0, 1, 0];
    const D = { hips: up, spine: up, neck: up, chest: at[1] < J[B.chest][1] - 0.02 ? up : fan, clav: fan, arm, armT: arm, fore: dir(e, h), foreT: dir(e, h), leg: dir(J[B['leg' + s]], J[B['shin' + s]]), shin: dir(J[B['shin' + s]], J[B['foot' + s]]) };
    for (const [b, w] of W[v]) { const d = D[RIG[b][0].replace(/[LR]$/, '')] ?? dir(e, h); const f = o[v * 3] * d[0] + o[v * 3 + 1] * d[1] + o[v * 3 + 2] * d[2] < 0 ? -1 : 1; for (let k = 0; k < 3; k++) o[v * 3 + k] += d[k] * w * f; } }
  return smooth(o, neighbours(n, body.faces), 3, null);
}
/** Where the shirt gives way, 0 at a seam that goes first up to 1 for the last scrap: shoulders, sides, spine and down from the collar. */
function seams(suit, J) {
  const p = suit.pos[0], j = J[0], a = j[B.armR], nk = j[B.neck], hy = j[B.hips][1];
  return (v) => { const x = p[v * 3], y = p[v * 3 + 1], z = p[v * 3 + 2], ax = Math.abs(x), t = clamp((nk[1] - y) / (nk[1] - hy)), front = z < 0;
    const mid = front ? ax / 0.17 + t * 0.55 : ax / 0.2 + Math.abs(t - 0.4) * 0.5, side = Math.abs(z - a[2] * 0.5) / 0.16 + 0.12 + 0.35 * Math.abs(t - 0.45), sleeve = 0.16 + Math.abs(ax - a[0] - 0.01) / 0.1, low = 0.5 + (1 - t) * 0.6; return clamp(Math.min(mid, side, sleeve, low), 0, 1); };
}
/** 1 where hair grows, fading out at the hairline. */
function scalp(body, J, X, W) {
  const p = body.pos[0], e = X[0].eyeR; return (v) => { const x = Math.abs(p[v * 3]), y = p[v * 3 + 1] - e[1], z = p[v * 3 + 2] - e[2], b = clamp((z - 0.0) / 0.19); const head = (W[v].get(B.head) ?? 0); if (head < 0.35) return 0;
    const line = z < 0.055 ? 0.062 - 0.012 * step(0.02, 0.05, x) - 0.03 * step(0.035, 0.055, z) : z < 0.075 ? 0.0 : z < 0.105 ? 0.028 : -0.03 - 0.05 * step(0.11, 0.16, z); return step(-0.006, 0.006, y - line) * (b >= 0 ? 1 : 0); };
}
/** Flat tapering locks of hair lying over each other like tiles, swept forward from the crown. Solid geometry: no see-through cards to flicker in a headset. */
function locks(body, grows, J, X) {
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647), faces = body.faces.filter((f) => f.v.every((v) => grows(v) > 0.25)), P0 = body.pos[0], area = faces.map((f) => { const a = f.v[0] * 3, b = f.v[2] * 3; return Math.hypot(P0[a] - P0[b], P0[a + 1] - P0[b + 1], P0[a + 2] - P0[b + 2]) ** 2; }), total = area.reduce((a, b) => a + b, 0);
  const roots = []; for (let tries = 0; tries < 90000 && roots.length < 1050; tries++) { let r = rnd() * total, i = 0; while ((r -= area[i]) > 0 && i < faces.length - 1) i++; const f = faces[i], a = rnd(), b = rnd(), w = [(1 - a) * (1 - b), a * (1 - b), a * b, (1 - a) * b], c = [0, 1, 2].map((k) => f.v.reduce((s, v, q) => s + P0[v * 3 + k] * w[q], 0)); if (roots.some((o) => Math.hypot(o.c[0] - c[0], o.c[1] - c[1], o.c[2] - c[2]) < 0.0052)) continue; roots.push({ f, w, c, r: Array.from({ length: 6 }, rnd) }); }
  const SEG = 4, pos = [[], [], []], nor = [[], [], []], uv = [], idx = [], ex = [];
  for (const o of roots) {
    const base = pos[0].length / 3;
    for (let k = 0; k < 3; k++) {
      const p = body.pos[k], N = body.nor[k], at = (A) => [0, 1, 2].map((e) => o.f.v.reduce((s, v, q) => s + A[v * 3 + e] * o.w[q], 0)), c = at(p), x = X[Math.min(k, 1)], ey = x.eyeR[1], ez = x.eyeR[2], mid = [0, ey + 0.028, ez + 0.092], wild = k ? 1.5 : 1;
      const out = (q) => { const r = [0, 1, 2].map((e) => q[e] - mid[e]), l = Math.hypot(...r); return { r: r.map((v) => v / l), l }; }, h = clamp((c[1] - ey - 0.03) / 0.085), zz = clamp((c[2] - ez) / 0.19), top = step(0.3, 0.8, h), nr = at(N);
      // Forward off the crown and to one side, down over the temples and the neck
      const a = (o.r[0] - 0.5) * 0.9, flow = [(-0.42 + a) * top + Math.sign(c[0]) * 0.05, -0.55 - 0.45 * (1 - top), -0.95 * top + (zz > 0.6 ? 0.15 : -0.35) * (1 - top) + a * 0.3];
      const len = (0.026 + 0.034 * top + 0.012 * step(0.7, 1, zz)) * (0.7 + 0.6 * o.r[2]) * (k ? 1.15 : 1), wd = (0.0044 + 0.0026 * o.r[3]) * (0.85 + 0.4 * top) * (k ? 1.08 : 1), lift = (0.12 + 0.55 * top * o.r[4] ** 2 + 0.3 * top * step(0.25, 0, zz)) * wild, thick = 0.003 + 0.011 * top * o.r[5] + 0.003 * (1 - top) * o.r[5];
      let q = c.map((v, e) => v + nr[e] * 0.0005), l0 = out(q).l;
      for (let s = 0; s <= SEG; s++) {
        const t = s / SEG, n = out(q).r, fd = flow[0] * n[0] + flow[1] * n[1] + flow[2] * n[2]; let d = flow.map((v, e) => v - n[e] * fd); const dl = Math.hypot(...d) || 1; d = d.map((v) => v / dl); const side = [d[1] * n[2] - d[2] * n[1], d[2] * n[0] - d[0] * n[2], d[0] * n[1] - d[1] * n[0]], w = wd * (t < 0.35 ? 0.75 + t * 0.7 : 1 - ((t - 0.3) / 0.7) ** 1.5) + 0.0002;
        const rise = Math.min(1, t * 3) * thick + lift * len * t * t * 0.9, tilt = (o.r[1] - 0.5) * 0.9; for (const j of [-1, 1]) { for (let e = 0; e < 3; e++) { pos[k].push(q[e] + n[e] * (rise + j * w * tilt * 0.4) + side[e] * j * w); nor[k].push(n[e] * 0.8 + side[e] * j * 0.32 - side[e] * tilt * 0.45 + d[e] * 0.25 * (t - 0.2) - nr[e] * 0); } if (!k) { uv.push((j + 1) / 2, t); ex.push(o.r[0]); } }
        q = q.map((v, e) => v + d[e] * (len / SEG)); const r2 = out(q); q = q.map((v, e) => v + r2.r[e] * (l0 * 0.35 + r2.l * 0.65 - r2.l) * 0.5); l0 = Math.max(l0, 0);
      }
    }
    for (let s = 0; s < SEG; s++) { const a = base + s * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  for (const a of nor) for (let i = 0; i < a.length; i += 3) { const l = Math.hypot(a[i], a[i + 1], a[i + 2]); a[i] /= l; a[i + 1] /= l; a[i + 2] /= l; }
  return { pos: pos.map((a) => new Float32Array(a)), nor: nor.map((a) => new Float32Array(a)), uv: new Float32Array(uv), idx: new Uint32Array(idx), extra: new Float32Array(ex), src: ex.map((_, i) => i), weights: ex.map(() => new Map([[B.head, 1]])) };
}

/** Fewer triangles where the big body is flat, keeping texture seams, open edges and shading. */
function simplify(m, tris) {
  if (m.idx.length / 3 <= tris) return m; const n = m.uv.length / 2, at = new Float32Array(n * 8); for (let i = 0; i < n; i++) at.set([m.uv[i * 2], m.uv[i * 2 + 1], ...m.nor[1].subarray(i * 3, i * 3 + 3), ...m.nor[0].subarray(i * 3, i * 3 + 3)], i * 8);
  return pick(m, MS.simplifyWithAttributes(m.idx, m.pos[1], 3, at, 8, [0.5, 0.5, 0.1, 0.1, 0.1, 0.05, 0.05, 0.05], null, tris * 3, 0.2, ['LockBorder'])[0]);
}
/** A coarser list of triangles over the same points, for the headset. */
function light(m, tris) { if (tris * 3 >= m.idx.length) return m.idx; const n = m.uv.length / 2, at = new Float32Array(n * 3); for (let i = 0; i < n * 3; i++) at[i] = m.nor[1][i]; return MS.simplifyWithAttributes(m.idx, m.pos[1], 3, at, 3, [0.09, 0.09, 0.09], null, tris * 3, 0.1, ['LockBorder'])[0]; }
function pick(m, idx) {
  const map = new Map(), vs = [], ix = Uint32Array.from(idx, (i) => { let k = map.get(i); if (k === undefined) { k = vs.length; map.set(i, k); vs.push(i); } return k; }), t = (A, c) => Float32Array.from({ length: vs.length * c }, (_, i) => A[vs[(i / c) | 0] * c + (i % c)]);
  return { pos: m.pos.map((a) => t(a, 3)), nor: m.nor.map((a) => t(a, 3)), uv: t(m.uv, 2), idx: ix, weights: vs.map((v) => m.weights[v]), src: vs.map((v) => m.src[v]), extra: t(m.extra ?? new Float32Array(m.uv.length / 2), 1) };
}
const quarter = (m, k) => { m.uv = m.uv.map((v, i) => clamp(v, 0.002, 0.998) * 0.5 + (i % 2 ? (k > 1 ? 0 : 0.5) : (k % 2) * 0.5)); return m; };
function join(l) { const cat = (f) => Float32Array.from(l.flatMap((m) => [...f(m)])), idx = []; let o = 0; for (const m of l) { for (const i of m.idx) idx.push(i + o); o += m.uv.length / 2; } return { pos: l[0].pos.map((_, k) => cat((m) => m.pos[k])), nor: l[0].nor.map((_, k) => cat((m) => m.nor[k])), uv: cat((m) => m.uv), extra: cat((m) => m.extra), idx: new Uint32Array(idx), weights: l.flatMap((m) => m.weights), src: l.flatMap((m) => m.src) }; }
/** Loose parts of a garment, so a shirt can be told from trousers whatever the texture layout. */
export function islands(pc) { const p = Array.from(pc.main, (_, i) => i), f = (i) => { while (p[i] !== i) i = p[i] = p[p[i]]; return i; }; for (const q of pc.faces) for (const v of q.v) p[f(v)] = f(q.v[0]); const P = pc.pos[0], lo = new Map(); for (let i = 0; i < p.length; i++) { const r = f(i), y = P[i * 3 + 1], e = lo.get(r) ?? [9, -9]; e[0] = Math.min(e[0], y); e[1] = Math.max(e[1], y); lo.set(r, e); } return (v) => lo.get(f(v)); }
