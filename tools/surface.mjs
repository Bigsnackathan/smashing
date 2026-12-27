// Mesh and texture tools for the character baker: subdivision, unwrapping, ambient light and relief.
/** Catmull-Clark on quads/tris given faces [{v,u}] ; returns finer positions, uv ids and quads. */
export function subdivide(pos, faces, uvs, extra=[]) {
  const n=pos.length/3, E=new Map(), key=(a,b)=>a<b?a*1e6+b:b*1e6+a, fp=[], ne=[], eidx=(a,b)=>{const k=key(a,b); let e=E.get(k); if(e===undefined){e=ne.length;E.set(k,e);ne.push({a,b,f:[]});} return e;};
  faces.forEach((f,i)=>{ const c=[0,0,0]; for(const v of f.v) for(let k=0;k<3;k++) c[k]+=pos[v*3+k]/f.v.length; fp.push(c); f.v.forEach((v,k)=>ne[eidx(v,f.v[(k+1)%f.v.length])].f.push(i)); });
  const N=n+ne.length+faces.length, out=new Float64Array(N*3), ex=extra.map((x)=>{const o=new Float64Array(N); o.set(x); return o;});
  const acc=new Float64Array(n*3), cnt=new Float64Array(n), fa=new Float64Array(n*3), fc=new Float64Array(n), bnd=new Uint8Array(n), ba=new Float64Array(n*3), bc=new Float64Array(n);
  ne.forEach((e,i)=>{ const b=e.f.length!==2; for(let k=0;k<3;k++){ const m=(pos[e.a*3+k]+pos[e.b*3+k])/2; out[(n+i)*3+k]=b?m:(m*2+fp[e.f[0]][k]+fp[e.f[1]][k])/4; acc[e.a*3+k]+=m; acc[e.b*3+k]+=m; if(b){ba[e.a*3+k]+=m;ba[e.b*3+k]+=m;} } cnt[e.a]++;cnt[e.b]++; if(b){bnd[e.a]=bnd[e.b]=1;bc[e.a]++;bc[e.b]++;} ex.forEach((x)=>{x[n+i]=(x[e.a]+x[e.b])/2;}); });
  faces.forEach((f,i)=>{ for(const v of f.v){ fc[v]++; for(let k=0;k<3;k++) fa[v*3+k]+=fp[i][k]; } for(let k=0;k<3;k++) out[(n+ne.length+i)*3+k]=fp[i][k]; ex.forEach((x)=>{ let s=0; for(const v of f.v) s+=x[v]; x[n+ne.length+i]=s/f.v.length; }); });
  for(let v=0;v<n;v++) for(let k=0;k<3;k++){ const p=pos[v*3+k], c=cnt[v]; out[v*3+k]=!c?p:bnd[v]?(p*2+ba[v*3+k]/bc[v]*2)/4:(fa[v*3+k]/fc[v]+2*acc[v*3+k]/c+(c-3)*p)/c; }
  const uv=[...uvs], um=new Map(), umid=(a,b)=>{const k=key(a,b); let i=um.get(k); if(i===undefined){i=uv.length/2; um.set(k,i); uv.push((uv[a*2]+uv[b*2])/2,(uv[a*2+1]+uv[b*2+1])/2);} return i;}, F=[];
  faces.forEach((f,i)=>{ const c=f.v.length, fc2=uv.length/2; let su=0,sv=0; for(const u of f.u){su+=uv[u*2]/c;sv+=uv[u*2+1]/c;} uv.push(su,sv); for(let k=0;k<c;k++){ const p=(k+c-1)%c; F.push({v:[f.v[k],n+eidx(f.v[k],f.v[(k+1)%c]),n+ne.length+i,n+eidx(f.v[p],f.v[k])],u:[f.u[k],umid(f.u[k],f.u[(k+1)%c]),fc2,umid(f.u[p],f.u[k])]}); } });
  return { pos: out, faces: F, uvs: uv, extra: ex };
}
export const triangles=(faces)=>{ const o=[]; for(const f of faces) for(let k=1;k<f.v.length-1;k++) o.push(f.v[0],f.v[k],f.v[k+1]); return new Uint32Array(o); };
export function neighbours(n, faces){ const s=Array.from({length:n},()=>new Set()); for(const f of faces) f.v.forEach((v,k)=>{const w=f.v[(k+1)%f.v.length]; s[v].add(w); s[w].add(v);}); return s.map((x)=>[...x]); }
export function smooth(pos, nb, it, mask, dim=3){ let p=Float64Array.from(pos); for(let i=0;i<it;i++){ const q=p.slice(); for(let v=0;v<nb.length;v++){ const m=mask?mask[v]:1; if(!m||!nb[v].length) continue; for(let k=0;k<dim;k++){ let s=0; for(const w of nb[v]) s+=p[w*dim+k]; q[v*dim+k]+=(s/nb[v].length-p[v*dim+k])*0.6*m; } } p=q; } return p; }

export function vertexNormals(pos, idx) {
  const n = new Float32Array(pos.length); for (let t = 0; t < idx.length; t += 3) { const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3, ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2], x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx; for (const i of [a, b, c]) { n[i] += x; n[i + 1] += y; n[i + 2] += z; } }
  for (let i = 0; i < n.length; i += 3) { const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1; n[i] /= l; n[i + 1] /= l; n[i + 2] /= l; } return n;
}

/** How much open sky each point sees, from depth pictures taken all around. */
export function ambient(pos, nor, idx, dirs = 120, R = 420) {
  const n = pos.length / 3, lit = new Float64Array(n), all = new Float64Array(n), X = new Float32Array(n), Y = new Float32Array(n), Z = new Float32Array(n); let ext = 0; for (let i = 0; i < pos.length; i++) ext = Math.max(ext, Math.abs(pos[i] - (i % 3 === 1 ? 0.9 : 0))); const s = R / 2 / (ext * 1.05);
  for (let q = 0; q < dirs; q++) {
    const y = 1 - (2 * q + 1) / dirs, r = Math.sqrt(1 - y * y), a = q * 2.39996, f = [Math.cos(a) * r, y, Math.sin(a) * r], h = Math.hypot(f[0], f[2]) || 1, rx = [f[2] / h, 0, -f[0] / h], u = [f[1] * rx[2] - f[2] * rx[1], f[2] * rx[0] - f[0] * rx[2], f[0] * rx[1] - f[1] * rx[0]], zb = new Float32Array(R * R).fill(-1e9);
    for (let i = 0; i < n; i++) { const x = pos[i * 3], yy = pos[i * 3 + 1] - 0.9, z = pos[i * 3 + 2]; X[i] = R / 2 + (x * rx[0] + yy * rx[1] + z * rx[2]) * s; Y[i] = R / 2 + (x * u[0] + yy * u[1] + z * u[2]) * s; Z[i] = x * f[0] + yy * f[1] + z * f[2]; }
    for (let t = 0; t < idx.length; t += 3) raster(X, Y, idx[t], idx[t + 1], idx[t + 2], R, (o, wa, wb, wc) => { const z = wa * Z[idx[t]] + wb * Z[idx[t + 1]] + wc * Z[idx[t + 2]]; if (z > zb[o]) zb[o] = z; });
    for (let i = 0; i < n; i++) { const c = nor[i * 3] * f[0] + nor[i * 3 + 1] * f[1] + nor[i * 3 + 2] * f[2]; if (c <= 0.05) continue; all[i] += c; const o = Math.round(Y[i] + nor[i * 3 + 1] * 0) * R + Math.round(X[i]); if (zb[o] < Z[i] + 0.012 + 0.012 * (1 - c)) lit[i] += c; }
  }
  return Float32Array.from(lit, (v, i) => (all[i] ? v / all[i] : 1));
}
function raster(X, Y, A, B, C, R, put) {
  const ax = X[A], ay = Y[A], bx = X[B], by = Y[B], cx = X[C], cy = Y[C], ar = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); if (!ar) return; const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.01)), x1 = Math.min(R - 1, Math.floor(Math.max(ax, bx, cx) + 0.01)), y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.01)), y1 = Math.min(R - 1, Math.floor(Math.max(ay, by, cy) + 0.01));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const wb = ((x - ax) * (cy - ay) - (y - ay) * (cx - ax)) / ar, wc = ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / ar, wa = 1 - wb - wc; if (wa > -1e-3 && wb > -1e-3 && wc > -1e-3) put(y * R + x, wa, wb, wc); }
}

/** Lays one half of a symmetric body out flat, each part at its own density, and gives the other half the mirrored coordinates. */
export function charts(pc, part, dens) {
  const P = pc.pos[0], Q = pc.pos[1], par = Array.from({ length: pc.uvs.length / 2 }, (_, i) => i), fi = (i) => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; }; for (const f of pc.faces) for (const u of f.u) par[fi(u)] = fi(f.u[0]);
  const mid = (f) => [0, 1, 2].map((k) => f.v.reduce((s, v) => s + P[v * 3 + k], 0) / f.v.length), half = pc.faces.map((f) => mid(f)[0] >= 0), kind = pc.faces.map(part), C = new Map(), cand = new Map();
  pc.faces.forEach((f, i) => { if (!half[i]) return; const key = fi(f.u[0]) + kind[i]; let c = C.get(key); if (!c) C.set(key, (c = { ids: new Map(), v: [], uv: [], e: new Map(), f: [] })); const m = mid(f), id = f.u.map((u, k) => { let q = c.ids.get(u); if (q === undefined) { q = c.v.length; c.ids.set(u, q); c.v.push(f.v[k]); c.uv.push([pc.uvs[u * 2], pc.uvs[u * 2 + 1]]); } let l = cand.get(f.v[k]); if (!l) cand.set(f.v[k], (l = [])); let e = l.find((x) => x.c === c && x.i === q); if (!e) l.push((e = { c, i: q, m: [], kind: kind[i] })); e.m.push(m); return q; }); c.f.push([i, id]); for (let a = 0; a < id.length; a++) for (let b = a + 1; b < id.length; b++) c.e.set(Math.min(id[a], id[b]) * 1e5 + Math.max(id[a], id[b]), 1); });
  const list = [...C.values()];
  for (const c of list) {
    const tiny = c.f.length < 440 && c.f.length > 0 && c.v.every((v) => P[v * 3 + 1] > 1.35) ? 0.35 : 1, D = c.v.map((v) => dens(v) * tiny), E = [...c.e.keys()].map((k) => { const a = Math.floor(k / 1e5), b = k % 1e5, va = c.v[a] * 3, vb = c.v[b] * 3, l = (A) => Math.hypot(A[va] - A[vb], A[va + 1] - A[vb + 1], A[va + 2] - A[vb + 2]); return [a, b, (l(P) * 0.35 + l(Q) * 0.65) * (D[a] + D[b]) / 2]; });
    let s = 0, w = 0; for (const [a, b, l] of E) { s += l; w += Math.hypot(c.uv[a][0] - c.uv[b][0], c.uv[a][1] - c.uv[b][1]); } const k = s / w; c.uv = c.uv.map((u) => [u[0] * k, u[1] * k]); const cnt = new Float64Array(c.v.length); for (const [a, b] of E) { cnt[a]++; cnt[b]++; }
    for (let it = 0; it < 900; it++) { const dx = c.uv.map(() => [0, 0]); for (const [a, b, l] of E) { const x = c.uv[b][0] - c.uv[a][0], y = c.uv[b][1] - c.uv[a][1], d = Math.hypot(x, y) || 1e-9, g = ((d - l) / d) * 0.5; dx[a][0] += x * g; dx[a][1] += y * g; dx[b][0] -= x * g; dx[b][1] -= y * g; } c.uv.forEach((u, i) => { u[0] += (dx[i][0] / cnt[i]) * 1.6; u[1] += (dx[i][1] / cnt[i]) * 1.6; }); }
    let lo = [1e9, 1e9], hi = [-1e9, -1e9]; const box = () => { lo = [1e9, 1e9]; hi = [-1e9, -1e9]; for (const u of c.uv) for (const e of [0, 1]) { lo[e] = Math.min(lo[e], u[e]); hi[e] = Math.max(hi[e], u[e]); } };
    let best = [1e9, 0]; for (let a = 0; a < 45; a++) { const t = (a / 45) * Math.PI, cs = Math.cos(t), sn = Math.sin(t); let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (const u of c.uv) { const x = u[0] * cs - u[1] * sn, y = u[0] * sn + u[1] * cs; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } const ar = (x1 - x0) * (y1 - y0); if (ar < best[0]) best = [ar, t]; }
    { const cs = Math.cos(best[1]), sn = Math.sin(best[1]); c.uv = c.uv.map((u) => [u[0] * cs - u[1] * sn, u[0] * sn + u[1] * cs]); } box(); c.uv = c.uv.map((u) => [u[0] - lo[0], u[1] - lo[1]]); c.w = hi[0] - lo[0]; c.h = hi[1] - lo[1]; if (c.h > c.w) { c.uv = c.uv.map((u) => [u[1], c.w - u[0]]); [c.w, c.h] = [c.h, c.w]; }
  }
  // Best of many random skyline packings: the one that needs the smallest square
  let seed = 3; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647); let win = null; const gap = 0.012;
  const pack = (S, order, rot) => { const sky = [[0, S, 0]], at = []; for (const [k, i] of order.entries()) { const c = list[i], w = (rot[k] ? c.h : c.w) + gap, h = (rot[k] ? c.w : c.h) + gap; let b = null; for (let a = 0; a < sky.length; a++) { const x = sky[a][0]; if (x + w > S) break; let y = 0; for (const s of sky) if (s[0] < x + w && s[0] + s[1] > x) y = Math.max(y, s[2]); if (y + h <= S && (!b || y < b[1])) b = [x, y]; } if (!b) return null; at[i] = [b[0], b[1], rot[k]]; const nx = []; for (const s of sky) { const e = s[0] + s[1]; if (e <= b[0] || s[0] >= b[0] + w) nx.push(s); else { if (s[0] < b[0]) nx.push([s[0], b[0] - s[0], s[2]]); if (e > b[0] + w) nx.push([b[0] + w, e - b[0] - w, s[2]]); } } nx.push([b[0], w, b[1] + h]); nx.sort((p, q) => p[0] - q[0]); sky.splice(0, sky.length, ...nx); } return at; };
  const area = list.reduce((s, c) => s + c.w * c.h, 0); let S = Math.sqrt(area) * 1.7; for (let it = 0; it < 4000; it++) { const order = list.map((c, i) => [c.w * c.h * (0.5 + rnd()), i]).sort((a, b) => b[0] - a[0]).map((x) => x[1]), at = pack(S, order, order.map(() => rnd() < 0.5)); if (at) { win = [S, at]; S *= 0.985; } }
  const [size, at] = win; list.forEach((c, i) => { const [x, y, r] = at[i]; c.uv = c.uv.map((u) => (r ? [(u[1] + x + gap / 2) / size, (c.w - u[0] + y + gap / 2) / size] : [(u[0] + x + gap / 2) / size, (u[1] + y + gap / 2) / size])); });
  console.log('atlas', list.length, 'pieces,', size.toFixed(2), 'm across, filled', (area / size / size).toFixed(2));
  const uvs = []; for (const c of list) { c.base = uvs.length / 2; for (const u of c.uv) uvs.push(u[0], u[1]); }
  // Twins: the same point on the other side
  const near = [...cand.keys()], cell = new Map(), q = (x, y, z) => Math.round(x * 100) * 4e6 + Math.round(y * 100) * 2e3 + Math.round(z * 100); for (const v of near) { const k = q(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]); let l = cell.get(k); if (!l) cell.set(k, (l = [])); l.push(v); }
  const twin = (v) => { const x = -P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2]; let b = -1, bd = 1e9; for (let r = 1; r < 4 && b < 0; r++) for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) for (let k = -r; k <= r; k++) for (const w of cell.get(q(x + i * 0.01, y + j * 0.01, z + k * 0.01)) ?? []) { const d = (P[w * 3] - x) ** 2 + (P[w * 3 + 1] - y) ** 2 + (P[w * 3 + 2] - z) ** 2; if (d < bd) { bd = d; b = w; } } return b; };
  const memo = new Map(), faces = pc.faces.map((f, i) => { const m = mid(f), g = half[i] ? m : [-m[0], m[1], m[2]]; return { v: f.v, u: f.v.map((v) => { let t = v; if (!half[i] || !cand.has(v)) { t = memo.get(v) ?? twin(v); memo.set(v, t); } let b = null, bd = 1e9; for (const e of cand.get(t)) for (const x of e.m) { const d = Math.hypot(x[0] - g[0], x[1] - g[1], x[2] - g[2]) + (e.kind === kind[i] ? 0 : 1); if (d < bd) { bd = d; b = e; } } return b.c.base + b.i; }) }; });
  // A face must stay on one piece: where the halves disagree at a cut, all corners follow the first
  const own = new Int32Array(uvs.length / 2); list.forEach((c, i) => own.fill(i, c.base, c.base + c.uv.length)); let odd = 0; for (const f of faces) { const c0 = own[f.u[0]]; if (f.u.some((u) => own[u] !== c0)) { odd++; f.u = f.u.map(() => f.u[0]); } }
  console.log('faces across two pieces', odd); return { faces, uvs, half };
}

const h3 = (x, y, z) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177); h = Math.imul(h ^ (h >>> 13), 1103515245); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
export function noise(x, y, z) { const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z); x -= X; y -= Y; z -= Z; x = x * x * x * (x * (x * 6 - 15) + 10); y = y * y * y * (y * (y * 6 - 15) + 10); z = z * z * z * (z * (z * 6 - 15) + 10); const m = (a, b, t) => a + (b - a) * t; return m(m(m(h3(X, Y, Z), h3(X + 1, Y, Z), x), m(h3(X, Y + 1, Z), h3(X + 1, Y + 1, Z), x), y), m(m(h3(X, Y, Z + 1), h3(X + 1, Y, Z + 1), x), m(h3(X, Y + 1, Z + 1), h3(X + 1, Y + 1, Z + 1), x), y), z); }

/** Draws the difference between the sculpted surface and the light mesh into pictures: slope (2), shade, veins, and where to read the skin photo. */
export function paint({ ctrl, faces, uvs, half, old, nor, occ, way, veiny, meat, fan, origin: O, size: R }) {
  const n = ctrl.length / 3, ex = [0, 1, 2].map((k) => Float64Array.from({ length: n }, (_, i) => nor[i * 3 + k])).concat([0, 1, 2].map((k) => Float64Array.from({ length: n }, (_, i) => way[i * 3 + k])), [Float64Array.from(occ), Float64Array.from(veiny), Float64Array.from(meat), Float64Array.from(fan)]);
  let g = { pos: ctrl, faces, uvs, extra: ex }; for (let i = 0; i < 2; i++) g = subdivide(g.pos, g.faces, g.uvs, g.extra);
  const N = g.pos.length / 3, nb = neighbours(N, g.faces), T = triangles(g.faces), m8 = g.extra[8], p = g.pos, dent = (it) => { const s = smooth(p, nb, it, null), nn = vertexNormals(p, T); return Float64Array.from({ length: N }, (_, i) => (s[i * 3] - p[i * 3]) * nn[i * 3] + (s[i * 3 + 1] - p[i * 3 + 1]) * nn[i * 3 + 1] + (s[i * 3 + 2] - p[i * 3 + 2]) * nn[i * 3 + 2]); };
  const c1 = dent(5), c2 = dent(40), nn = vertexNormals(p, T); for (let i = 0; i < N; i++) { const d = Math.max(0, c1[i]) * 1.2 * m8[i] + Math.max(0, c2[i] - 0.0006) * 0.35 * m8[i]; for (let k = 0; k < 3; k++) p[i * 3 + k] -= nn[i * 3 + k] * d; } const H = vertexNormals(p, T);
  const done = new Uint8Array(R * R), out = new Uint8Array(R * R * 4), src = new Float32Array(R * R * 2).fill(-1), X = Float32Array.from({ length: g.uvs.length / 2 }, (_, i) => g.uvs[i * 2] * R - 0.5), Y = Float32Array.from({ length: g.uvs.length / 2 }, (_, i) => (1 - g.uvs[i * 2 + 1]) * R - 0.5), E = g.extra;
  const wave = (x, y, z, d, k, s) => { x -= O[0]; y -= O[1]; z -= O[2]; const t = (x * d[0] + y * d[1] + z * d[2]) * s; return noise((x - d[0] * t) * k, (y - d[1] * t) * k, (z - d[2] * t) * k); };
  // Long wandering lines along the limb that meet now and then, all of one thickness: distance to where a slow noise crosses its middle
  const line = (x, y, z, d, k, s, w) => { const e = 0.0015, v = wave(x, y, z, d, k, s), g = Math.hypot(wave(x + e, y, z, d, k, s) - v, wave(x, y + e, z, d, k, s) - v, wave(x, y, z + e, d, k, s) - v) / e; return Math.exp(-((Math.abs(v - 0.5) / Math.max(g, 3) / w) ** 2)); };
  const ACROSS = [0.92, -0.38, 0], vein = (x, y, z, d, fa) => { if (fa > 0.5) d = ACROSS; const w = 0.014 * (noise(x * 30, y * 30, z * 30) - 0.5), on = noise(x * 13 + 7, y * 13, z * 13); return Math.max(line(x + w, y - w, z + w, d, 24, 0.82, 0.0021) * Math.min(1, Math.max(0, on * 4 - 1.2)), 0.6 * line(x - w + 3, y + w, z, d, 38, 0.72, 0.0014) * Math.min(1, Math.max(0, on * 5 - 2.6))); };
  // Muscle strands: along a limb they run side by side, on the chest and back they fan out from the armpit
  const strands = (x, y, z, d, k, s, fa) => { if (fa > 0.02) { const r = [x - O[0], y - O[1], z - O[2]], l = Math.hypot(...r) + 0.02; d = fa > 0.5 ? r.map((v) => v / l) : d; } return (fa < 0.98 ? (1 - fa) * wave(x, y, z, d, k, s) : 0) + (fa > 0.02 ? fa * noise(d[0] * k * 0.13, d[1] * k * 0.13 + 9, d[2] * k * 0.13 + Math.hypot(x - O[0], y - O[1], z - O[2]) * 9) : 0); };
  const relief = (x, y, z, d, me, ve, fa) => me * (strands(x, y, z, d, 190, 0.94, fa) * 0.0009 + strands(x + 5, y, z, d, 75, 0.9, fa) * 0.0018) + (ve > 0.02 ? ve * vein(x, y, z, d, fa) * 0.0019 : 0) + noise(x * 420, y * 420, z * 420) * 0.00022;
  g.faces.forEach((f, fi) => {
    if (!half[fi >> 4]) return; for (const [a, b, c] of [[0, 1, 2], [0, 2, 3]]) {
      const V = [f.v[a], f.v[b], f.v[c]], U = [f.u[a], f.u[b], f.u[c]], P0 = V[0] * 3, e1 = [0, 1, 2].map((k) => p[V[1] * 3 + k] - p[P0 + k]), e2 = [0, 1, 2].map((k) => p[V[2] * 3 + k] - p[P0 + k]), u1 = g.uvs[U[1] * 2] - g.uvs[U[0] * 2], v1 = g.uvs[U[1] * 2 + 1] - g.uvs[U[0] * 2 + 1], u2 = g.uvs[U[2] * 2] - g.uvs[U[0] * 2], v2 = g.uvs[U[2] * 2 + 1] - g.uvs[U[0] * 2 + 1], det = u1 * v2 - u2 * v1; if (Math.abs(det) < 1e-14) continue;
      const tu = e1.map((x, k) => (x * v2 - e2[k] * v1) / det), tv = e2.map((x, k) => (x * u1 - e1[k] * u2) / det);
      raster(X, Y, U[0], U[1], U[2], R, (o, wa, wb, wc) => {
        const mix = (A, k) => wa * A[V[0] * 3 + k] + wb * A[V[1] * 3 + k] + wc * A[V[2] * 3 + k], m1 = (A) => wa * A[V[0]] + wb * A[V[1]] + wc * A[V[2]], L = [m1(E[0]), m1(E[1]), m1(E[2])], ll = Math.hypot(...L) || 1; for (let k = 0; k < 3; k++) L[k] /= ll;
        // Directions of growing u and v on the light surface, as the shader will find them
        const cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], sg = Math.sign(det); let t = cr(tv, L).map((x) => x * sg), bb = cr(L, tu).map((x) => x * sg); const lt = Math.hypot(...t) || 1, lb = Math.hypot(...bb) || 1; t = t.map((x) => x / lt); bb = bb.map((x) => x / lb);
        const x = mix(p, 0), y = mix(p, 1), z = mix(p, 2), d = [m1(E[3]), m1(E[4]), m1(E[5])], dl = Math.hypot(...d) || 1; for (let k = 0; k < 3; k++) d[k] /= dl; const cav = m1(c1), wide = m1(c2), me = m1(m8) * Math.max(0, Math.min(1, 0.75 - cav * 700)), ve = m1(E[7]), fa = m1(E[9]), q = 0.0007, h0 = relief(x, y, z, d, me, ve, fa), ha = (relief(x + t[0] * q, y + t[1] * q, z + t[2] * q, d, me, ve, fa) - h0) / q, hb = (relief(x + bb[0] * q, y + bb[1] * q, z + bb[2] * q, d, me, ve, fa) - h0) / q;
        const n3 = [mix(H, 0), mix(H, 1), mix(H, 2)]; let a = n3[0] * t[0] + n3[1] * t[1] + n3[2] * t[2], b2 = n3[0] * bb[0] + n3[1] * bb[1] + n3[2] * bb[2]; const c0 = Math.max(0.15, n3[0] * L[0] + n3[1] * L[1] + n3[2] * L[2]); a = a / c0 - ha; b2 = b2 / c0 - hb; const l = Math.hypot(a, b2, 1), i = o * 4;
        out[i] = Math.round((a / l) * 127 + 128); out[i + 1] = Math.round((b2 / l) * 127 + 128); out[i + 2] = Math.round(255 * Math.max(0.1 + 0.68 * (z > 0 ? Math.exp(-((x / 0.035) ** 2)) * Math.max(0, Math.min(1, (1.42 - y) / 0.08)) : 0), // the groove of the spine stays a soft fold, not a black line
          Math.min(1, (0.3 + 0.7 * Math.min(1, m1(E[6]) * 1.15)) * (0.5 + 0.5 * Math.exp(-Math.max(0, cav) * 300)) * (0.72 + 0.28 * Math.exp(-Math.max(0, wide - 0.001) * 90)) * (1 + Math.max(0, -cav) * 120)))); out[i + 3] = Math.round(255 * Math.min(1, Math.max(ve, 0.5 * m1(m8)) * vein(x, y, z, d, fa)));
        done[o] = 1;
      });
    }
  });
  // The photo coordinates come from the plain mesh
  const X0 = Float32Array.from({ length: uvs.length / 2 }, (_, i) => uvs[i * 2] * R - 0.5), Y0 = Float32Array.from({ length: uvs.length / 2 }, (_, i) => (1 - uvs[i * 2 + 1]) * R - 0.5);
  faces.forEach((f, i) => { if (!half[i]) return; const u = old.faces[i].u; for (const [a, b, c] of [[0, 1, 2], [0, 2, 3]]) raster(X0, Y0, f.u[a], f.u[b], f.u[c], R, (o, wa, wb, wc) => { for (const k of [0, 1]) src[o * 2 + k] = wa * old.uvs[u[a] * 2 + k] + wb * old.uvs[u[b] * 2 + k] + wc * old.uvs[u[c] * 2 + k]; }); });
  // Colour bleeds past the cuts so small versions of the picture do not show them
  let full = Uint8Array.from(done, (v, i) => (v && src[i * 2] >= 0 ? 1 : 0)); for (let pass = 0; pass < Math.max(6, R / 128); pass++) { const f2 = full.slice(); for (let y = 1; y < R - 1; y++) for (let x = 1; x < R - 1; x++) { const o = y * R + x; if (full[o]) continue; for (const q of [o - 1, o + 1, o - R, o + R]) if (full[q]) { for (let k = 0; k < 4; k++) out[o * 4 + k] = out[q * 4 + k]; src[o * 2] = src[q * 2]; src[o * 2 + 1] = src[q * 2 + 1]; f2[o] = 1; break; } } full = f2; }
  for (let i = 0; i < R * R; i++) if (!full[i]) { out[i * 4] = out[i * 4 + 1] = 128; out[i * 4 + 2] = 255; } return { relief: out, photo: src, size: R };
}
