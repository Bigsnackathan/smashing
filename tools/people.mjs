// Shapes, dresses and re-poses MakeHuman bodies (CC0 data) onto the game's own skeleton.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { readPack } from './pack.mjs';
const V = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
/** Must match J in src/player/CharacterModel.ts. */
export const J = { hips: [0, 0.93, 0], neck: [0, 1.43, 0.008], head: [0, 1.5, 0], arm: [0.18, 1.375, 0.01], fore: [0.44, 1.375, 0.01], hand: [0.69, 1.375, 0.01], fing: [0.778, 1.372, 0.005], leg: [0.088, 0.9, 0], shin: [0.095, 0.49, 0], foot: [0.1, 0.085, 0.01] };
export const BONES = ['hips', 'spine', 'chest', 'neck', 'head', ...['R', 'L'].flatMap((s) => ['arm', 'fore', 'hand', 'fing', 'tip', 'thumb', 'leg', 'shin', 'foot'].map((b) => b + s))];
const TORSO = 0, ARM = 1, FORE = 2, FORE2 = 3, HAND = 4, FIN = 5, LEG = 6, SHIN = 7, FOOT = 8;

export function library(dir) {
  const base = readPack(dir + 'base.pack'), tg = readPack(dir + 'targets.pack'), P = base.arrays.positions, nv = base.meta.vertexCount, bones = base.meta.bones, bi = new Map(bones.map((b, i) => [b.name, i]));
  const { wOff, wBone, wVal } = base.arrays;
  // Every MakeHuman bone becomes one of ours. Seen from behind, his right is +X, as in the game.
  const info = bones.map((b) => {
    const n = b.name, m = n.match(/\.(L|R)$/), s = m?.[1] ?? '', is = (r) => r.test(n);
    if (is(/^upperarm/)) return { g: 'arm' + s, k: ARM, s }; if (is(/^lowerarm01/)) return { g: 'fore' + s, k: FORE, s }; if (is(/^lowerarm02/)) return { g: 'fore' + s, k: FORE2, s };
    if (is(/^wrist|^metacarpal/)) return { g: 'hand' + s, k: HAND, s }; const f = n.match(/^finger(\d)-(\d)/); if (f) return { g: (f[1] === '1' ? (f[2] === '1' ? 'hand' : 'thumb') : f[2] === '1' ? 'fing' : 'tip') + s, k: FIN, s, f: +f[1], j: +f[2] };
    if (is(/^upperleg/)) return { g: 'leg' + s, k: LEG, s }; if (is(/^lowerleg/)) return { g: 'shin' + s, k: SHIN, s }; if (is(/^foot|^toe/)) return { g: 'foot' + s, k: FOOT, s };
    if (is(/^(root|pelvis|spine05)/)) return { g: 'hips', k: TORSO, s }; if (is(/^spine0[43]/)) return { g: 'spine', k: TORSO, s }; if (is(/^(spine0[12]|breast|clavicle|shoulder)/)) return { g: 'chest', k: TORSO, s }; if (is(/^neck/)) return { g: 'neck', k: TORSO, s };
    return { g: 'head', k: TORSO, s };
  });
  /** Adds one sculpted difference. Indices and coordinates are stored as steps from the one before. */
  const addTarget = (p, name, w) => {
    const t = tg.meta.targets[name]; if (!t) throw Error('no target ' + name); if (!w) return; const [o, n, q] = t, a = tg.arrays, c = [0, 0, 0]; let v = 0;
    for (let i = o; i < o + n; i++) { v += a.idx[i]; ['x', 'y', 'z'].forEach((k, e) => { c[e] = (c[e] + (a[k + 'lo'][i] | (a[k + 'hi'][i] << 8))) & 65535; p[v * 3 + e] += ((c[e] << 16) >> 16) * q * w; }); }
  };

  /** body: { sex, race:{caucasian,african,asian}, age:{young,child,old}, muscle -1..1, weight -1..1, extra:{target:w} } */
  function shape(b) {
    const p = Float64Array.from(P), T = tg.meta.targets, mix = (x, lo) => (x < 0 ? { ['min' + lo]: -x, ['average' + lo]: 1 + x } : { ['max' + lo]: x, ['average' + lo]: 1 - x });
    for (const [age, wa] of Object.entries(b.age)) {
      for (const [r, wr] of Object.entries(b.race)) addTarget(p, `macrodetails/${r}-${b.sex}-${age}`, wa * wr);
      for (const [m, wm] of Object.entries(mix(b.muscle, 'muscle'))) for (const [w, ww] of Object.entries(mix(b.weight, 'weight'))) {
        const k = `${b.sex}-${age}-${m}-${w}`, q = wa * wm * ww; if (!q) continue; addTarget(p, `macrodetails/universal-${k}`, q);
        const pr = `macrodetails/proportions/${k}-idealproportions`; if (b.ideal && T[pr]) addTarget(p, pr, q * b.ideal);
      }
    }
    for (const [k, w] of Object.entries(b.extra ?? {})) for (const n of T[k] ? [k] : [k.replace('*', 'l'), k.replace('*', 'r')]) addTarget(p, n, w);
    return p;
  }
  const at = (p, i) => V(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
  function joint(p, name, end = 'head') { const b = bones[bi.get(name)], c = V(), l = base.meta.joints[b[end]]; for (const i of l) c.add(at(p, i)); return c.divideScalar(l.length); }

  /** Returns a function moving a point, given its MakeHuman bone weights, from the relaxed pose to the game's T-pose skeleton. */
  function reposer(p, scale, curl = [0, 0.1, 0.2, 0.28], thumb = null) {
    const flip = (v) => V(-v.x * 0.1, v.y * 0.1, -v.z * 0.1), jt = (n, e) => flip(joint(p, n, e));
    let lo = 1e9, hi = -1e9; for (let i = 0; i < 13380; i++) { const y = p[i * 3 + 1] * 0.1; lo = Math.min(lo, y); hi = Math.max(hi, y); } const s = scale ?? 1.75 / (hi - lo);
    const hipL = jt('upperleg01.L'), hipR = jt('upperleg01.R'), nk = jt('neck01'), hd = jt('head'), hy = (hipL.y + hipR.y) / 2, hz = (hipL.z + hipR.z) / 2;
    const torso = (v) => { const y = v.y; let Y, z0; const k = (a, b) => (y - a) / (b - a); if (y < hy) { Y = 0.9 + (y - hy) * s; z0 = -hz * s; } else if (y < nk.y) { const t = k(hy, nk.y); Y = 0.9 + t * (J.neck[1] - 0.9); z0 = -hz * s * (1 - t) + (J.neck[2] - nk.z * s) * t; } else if (y < hd.y) { const t = k(nk.y, hd.y); Y = J.neck[1] + t * (J.head[1] - J.neck[1]); z0 = (J.neck[2] - nk.z * s) * (1 - t) + (J.head[2] + 0.004 - hd.z * s) * t; } else { Y = J.head[1] + (y - hd.y) * s; z0 = J.head[2] + 0.004 - hd.z * s; } return V(v.x * s, Y, v.z * s + z0); };
    const minrot = (a, b) => new Quaternion().setFromUnitVectors(a.clone().normalize(), b.clone().normalize()), side = {};
    const seg = (O, O2, R, d, ax, r = s) => { const D = d.clone().normalize(); return (v) => { const q = v.clone().sub(O), t = q.dot(D); q.multiplyScalar(r).addScaledVector(D, t * (ax - r)); return q.applyQuaternion(R).add(O2); }; };
    for (const S of ['L', 'R']) {
      const g = S === 'R' ? 1 : -1, X = V(g, 0, 0), w = (a) => V(a[0] * g, a[1], a[2]), sh = jt('upperarm01.' + S), el = jt('lowerarm01.' + S), wr = jt('wrist.' + S), k = [2, 3, 4, 5].map((f) => jt(`finger${f}-1.${S}`)), T = {};
      const Ra = minrot(el.clone().sub(sh), X), df = wr.clone().sub(el), Rf = minrot(df.clone().applyQuaternion(Ra), X).multiply(Ra), dh = k[1].clone().sub(wr), ac = k[0].clone().sub(k[3]);
      const basis = (d, a) => { const x = d.clone().normalize(), z = a.clone().addScaledVector(x, -a.dot(x)).normalize(); return new Matrix4().makeBasis(x, z.clone().cross(x), z); }, Rh = new Quaternion().setFromRotationMatrix(basis(X, V(0, 0, -1)).multiply(basis(dh, ac).transpose()));
      T[ARM] = seg(sh, w(J.arm), Ra, el.clone().sub(sh), 0.26 / el.distanceTo(sh)); T[FORE] = seg(el, w(J.fore), Rf, df, 0.25 / df.length()); T[FORE2] = seg(el, w(J.fore), Rf.clone().slerp(Rh, 0.5), df, 0.25 / df.length());
      // the twisted half still has to end at the wrist
      { const f2 = T[FORE2], e = w(J.hand).sub(f2(wr)); T[FORE2] = (v) => f2(v).addScaledVector(e, Math.min(1, Math.max(0, v.clone().sub(el).dot(df) / df.lengthSq()))); }
      T[HAND] = seg(wr, w(J.hand), Rh, dh, (0.778 - 0.69) / dh.length());
      T.fin = {}; for (let f = 1; f <= 5; f++) { let prev = T[HAND]; for (let j = 1; j <= 3; j++) { const n = `finger${f}-${j}.${S}`, O = jt(n), d = jt(n, 'tail').sub(O); let R = Rh; if (f > 1) { const c = curl[j]; R = minrot(d.clone().applyQuaternion(Rh), V(g * Math.cos(c), -Math.sin(c), (3.4 - f) * -0.03)).multiply(Rh); } else if (thumb) R = minrot(d.clone().applyQuaternion(Rh), V(g * thumb[j - 1][0], thumb[j - 1][1], thumb[j - 1][2])).multiply(Rh); prev = T.fin[f + '-' + j] = seg(O, prev(O), R, d, s); } }
      const hp = jt('upperleg01.' + S), kn = jt('lowerleg01.' + S), an = jt('foot.' + S), dl = kn.clone().sub(hp), ds = an.clone().sub(kn), tl = w(J.shin).sub(w(J.leg)), ts = w(J.foot).sub(w(J.shin)), Rl = minrot(dl, tl), Rs = minrot(ds.clone().applyQuaternion(Rl), ts).multiply(Rl);
      T[LEG] = seg(hp, w(J.leg), Rl, dl, tl.length() / dl.length()); T[SHIN] = seg(kn, w(J.shin), Rs, ds, ts.length() / ds.length());
      const toe = jt('toe3-1.' + S).sub(an).setY(0), Ry = minrot(toe, V(g * 0.06, 0, -1)), ky = J.foot[1] / (an.y - lo); T[FOOT] = (v) => { const q = v.clone().sub(an).applyQuaternion(Ry); return V(q.x * s, q.y * ky, q.z * s).add(w(J.foot)); };
      side[S] = T;
    }
    const cache = new Array(bones.length), of = (b) => (cache[b] ??= (() => { const i = info[b]; return i.k === TORSO ? torso : i.k === FIN ? side[i.s].fin[i.f + '-' + i.j] : side[i.s][i.k]; })());
    return (v, wts) => { const q = flip(v), o = V(); let sum = 0; for (const [b, w] of wts) { o.addScaledVector(of(b)(q), w); sum += w; } return o.divideScalar(sum); };
  }
  const vw = (v) => { const o = []; for (let i = wOff[v]; i < wOff[v + 1]; i++) o.push([wBone[i], wVal[i]]); return o; };
  const VW = Array.from({ length: nv }, (_, v) => vw(v)), names = bones.map((b) => b.name);
  const toGame = (wts) => { const m = new Map(); for (const [b, w] of wts) { const g = BONES.indexOf(info[b].g); m.set(g, (m.get(g) ?? 0) + w); } return m; };

  /** The body itself, or a garment, hair or eye mesh fitted to it: points in each shape, bone weights and faces. */
  function piece(file, shapes) {
    const pk = file ? readPack(dir + `proxies/${file}.pack`) : null, a = pk?.arrays ?? base.arrays, n = pk ? pk.meta.vertexCount : nv, wts = [], main = [];
    for (let v = 0; v < n; v++) { if (!pk) { wts.push(VW[v]); main.push(v); continue; } const m = new Map(); let bw = -9, bv = 0; for (let k = 0; k < 3; k++) { const w = a.weights[v * 3 + k], r = a.refs[v * 3 + k]; if (w > bw) { bw = w; bv = r; } if (w > 0) for (const [b, x] of VW[r]) m.set(b, (m.get(b) ?? 0) + x * w); } wts.push([...m]); main.push(bv); }
    const pos = shapes.map(({ p, move, puff = 0 }) => {
      const sc = (pk?.meta.scale ?? [null, null, null]).map((s, k) => (s ? Math.abs(p[s[0] * 3 + k] - p[s[1] * 3 + k]) / s[2] : 1)), out = new Float32Array(n * 3);
      for (let v = 0; v < n; v++) { const q = V(); if (pk) { for (let k = 0; k < 3; k++) { const r = a.refs[v * 3 + k], w = a.weights[v * 3 + k]; q.x += p[r * 3] * w; q.y += p[r * 3 + 1] * w; q.z += p[r * 3 + 2] * w; } q.x += a.offsets[v * 3] * sc[0]; q.y += a.offsets[v * 3 + 1] * sc[1]; q.z += a.offsets[v * 3 + 2] * sc[2]; } else q.copy(at(p, v)); move(q, wts[v]).toArray(out, v * 3); }
      return out;
    });
    const faces = []; let o = 0; const cnt = pk ? a.faceSizes : null, nf = pk ? cnt.length : base.meta.faceCount;
    for (let f = 0; f < nf; f++) { const c = cnt ? cnt[f] : 4, vs = [], us = []; for (let k = 0; k < c; k++) { vs.push(a.faceVerts[o + k]); us.push(a.faceUVs[o + k]); } o += c; if (c === 4 && vs[2] === vs[3]) { vs.pop(); us.pop(); } faces.push({ v: vs, u: us }); }
    return { pos, raw: wts, weights: wts.map(toGame), faces, uvs: a.uvs, main, hides: a.deleteVerts ? new Set(a.deleteVerts) : new Set(), material: pk?.meta.material };
  }
  return { shape, reposer, piece, joint, names, weightsOf: VW, targets: tg.meta.targets };
}

/** Cuts a piece down to a triangle mesh with one vertex per position and texture corner. keep(v) and keepFace(f) drop hidden parts. */
export function mesh(pc, keep = () => true, inflate = null, keepFace = () => true) {
  const n = pc.pos[0].length / 3, F = pc.faces.filter((f) => f.v.every((v) => keep(v)) && keepFace(f.v)), N = pc.pos.map((P) => {
    const o = new Float32Array(n * 3), a = V(), b = V(), c = V(); for (const f of pc.faces) for (let k = 1; k < f.v.length - 1; k++) { const [i, j, l] = [f.v[0], f.v[k], f.v[k + 1]]; a.fromArray(P, i * 3); b.fromArray(P, j * 3).sub(a); c.fromArray(P, l * 3).sub(a); b.cross(c); for (const q of [i, j, l]) { o[q * 3] += b.x; o[q * 3 + 1] += b.y; o[q * 3 + 2] += b.z; } }
    for (let i = 0; i < n; i++) { a.fromArray(o, i * 3).normalize().toArray(o, i * 3); } return o;
  });
  const map = new Map(), vs = [], uv = [], idx = [];
  for (const f of F) { const id = f.v.map((v, k) => { const key = v * 100000 + f.u[k]; let i = map.get(key); if (i === undefined) { i = vs.length; map.set(key, i); vs.push(v); uv.push(pc.uvs[f.u[k] * 2], pc.uvs[f.u[k] * 2 + 1]); } return i; }); for (let k = 1; k < id.length - 1; k++) idx.push(id[0], id[k], id[k + 1]); }
  const take = (A) => { const o = new Float32Array(vs.length * 3); vs.forEach((v, i) => { for (let k = 0; k < 3; k++) o[i * 3 + k] = A[v * 3 + k]; }); return o; };
  const pos = pc.pos.map(take), nor = N.map(take); if (inflate) pos.forEach((P, s) => { for (let i = 0; i < vs.length; i++) { const d = inflate(vs[i], P[i * 3 + 1]); for (let k = 0; k < 3; k++) P[i * 3 + k] += nor[s][i * 3 + k] * d; } });
  return { src: vs, pos, nor, uv: new Float32Array(uv), idx: new Uint32Array(idx), weights: vs.map((v) => pc.weights[v]) };
}
