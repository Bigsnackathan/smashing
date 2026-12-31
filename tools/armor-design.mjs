// The armor, plate by plate. Right side only: the left is its mirror image. Metres and degrees.
// Look: bone-white ceramic shells over a graphite suit, seams that glow sea green, one unbroken visor band, two folding fins.
export function design({ body, head, pants, shoes, J, M, tube, cap, globe, plate, blade, add, sub, mul, norm, cross, mix, smooth, IVORY, GRAPHITE, LIGHT, VISOR, STEEL, UNDER }) {
  const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1], F = [0, 0, -1], bump = (x, c, w) => Math.exp(-(((x - c) / w) ** 2)), vee = (s) => Math.abs(s);

  // ---------------------------------------------------------------- trunk
  const y0 = 0.84, y1 = 1.5, yy = (y) => (y - y0) / (y1 - y0), T = tube(body, /hips|spine|chest|clav|neck|hip|leg/, [0, y0, 0.005], [0, y1, 0.005], F, { iron: 12, nu: 64, nv: 40, max: 0.24, flip: -1 });
  const trunk = (u, a, b, o) => plate(T, { u, v: [yy(a), yy(b)], ...o });
  // Breast: two shells that meet in a glowing seam, swept back to the arms, with an undercut below
  trunk([5, 63], 1.225, 1.405, { o: 0.013, crown: 0.012, n: [9, 8], bone: 'chest', piece: 'chestR', low: (s) => 0.035 * (s < 0 ? -s * 0.4 : s * 1.1) - 0.03, high: (s) => -0.035 * Math.max(0, s) - 0.02 * Math.max(0, -s), lift: (s, q) => 0.007 * smooth(-0.4, -1, q) * (1 - 0.5 * vee(s)) - 0.004 * smooth(0.5, 1, s), style: 1, thick: 0.014, bevel: 0.0035 });
  trunk([9, 58], 1.178, 1.222, { o: 0.008, n: [7, 2], bone: 'chest', piece: 'chestR', mat: GRAPHITE, low: (s) => 0.04 * Math.max(0, s) - 0.03, high: (s) => 0.035 * (s < 0 ? -s * 0.4 : s * 1.1) - 0.03, thick: 0.008 });
  trunk([-3.4, 3.4], 1.17, 1.4, { o: 0.008, crown: 0.002, n: [2, 10], bone: 'chest', piece: 'core', mat: LIGHT, style: 2, both: false, taper: (q) => 0.55 + 0.45 * smooth(-1, 0.6, q), thick: 0.006, bevel: 0.0012 });
  trunk([70, 118], 1.1, 1.29, { o: 0.007, crown: 0.004, n: [5, 6], bone: 'chest', piece: 'sideR', mat: GRAPHITE, style: 3, low: (s) => 0.05 * s, high: (s) => -0.06 * (s + 1) / 2 });
  trunk([74, 114], 1.13, 1.2, { o: 0.013, crown: 0.004, n: [5, 3], bone: 'chest', piece: 'sideR', low: (s) => 0.05 * s, high: (s) => 0.03 * s });
  // Belly: three chevrons that slide over each other, and graphite flanks
  [[1.108, 1.158, 'spine'], [1.052, 1.102, 'spine'], [0.998, 1.046, 'hips']].forEach(([a, b, bone], i) => trunk([-35 + i * 3, 35 - i * 3], a, b, { o: 0.0085 + i * 0.001, crown: 0.003, n: [10, 3], bone, piece: 'belly', both: false, low: (s) => -0.034 + 0.05 * vee(s), high: (s) => -0.03 + 0.045 * vee(s), lift: (s) => 0.004 * bump(s, 0, 0.12), style: i === 0 ? 4 : 0, thick: 0.009 }));
  trunk([41, 100], 1.015, 1.115, { o: 0.006, n: [6, 4], bone: 'spine', piece: 'sideR', mat: GRAPHITE, style: 3, low: (s) => 0.012 * s, high: (s) => 0.035 * -s });
  // Belt, hip shells and the plate in front
  trunk([12, 88], 0.952, 1.0, { o: 0.0125, n: [8, 3], bone: 'hips', piece: 'belt', low: (s) => 0.02 * s, high: (s) => 0.02 * s, thick: 0.011, style: 1 });
  trunk([92, 172], 0.965, 1.015, { o: 0.0125, n: [8, 3], bone: 'hips', piece: 'belt', low: (s) => -0.012 * s, high: (s) => -0.012 * s, thick: 0.011 });
  trunk([-10, 10], 0.925, 0.99, { o: 0.0155, crown: 0.004, n: [4, 4], bone: 'hips', piece: 'belt', mat: STEEL, both: false, taper: (q) => 0.62 + 0.38 * smooth(-1, 0.3, q), style: 5 });
  trunk([54, 128], 0.862, 0.948, { o: 0.019, crown: 0.006, n: [8, 5], bone: 'hipR', piece: 'hipR', low: (s) => 0.035 * s * s, high: (s) => 0.012 * -s * s, taper: (q) => 0.78 + 0.22 * q, thick: 0.011, style: 1, flap: (p) => mul([1, 0, 0], Math.max(0, 0.95 - p[1]) * 0.35) });
trunk([-34, 34], 0.835, 0.935, { o: 0.024, crown: 0.004, n: [10, 5], bone: 'hips', piece: 'belt', both: false, low: (s) => 0.075 * s * s, high: (s) => -0.02 * (1 - vee(s)), taper: (q) => 0.7 + 0.3 * q, thick: 0.016, bevel: 0.003, style: 1 });
  trunk([140, 220], 0.85, 0.955, { o: 0.02, crown: 0.004, n: [12, 5], bone: 'hips', piece: 'belt', both: false, mat: GRAPHITE, low: (s) => 0.05 * s * s, thick: 0.014, bevel: 0.003, style: 3 });
  // Woven suit where his own clothes used to be
  const W = tube(pants, null, [0, y0, 0.0], [0, 1.0, 0.0], F, { iron: 10, nu: 48, nv: 16, max: 0.24, flip: -1 });
  plate(W, { u: [-180, 180], v: [0.1, 1.05], o: -0.011, crown: 0, n: [40, 5], bone: 'hips', piece: 'under', mat: UNDER, both: false, thick: 0.004 });
  // Back: blades of the shoulders, a spine of steel links, the mounts of the fins
  trunk([112, 171], 1.225, 1.4, { o: 0.015, crown: 0.01, n: [8, 8], bone: 'chest', piece: 'backR', low: (s) => 0.05 * -s, high: (s) => -0.05 * Math.max(0, -s), style: 1, thick: 0.013 });
  trunk([122, 170], 1.06, 1.17, { o: 0.009, crown: 0.004, n: [6, 5], bone: 'spine', piece: 'backR', mat: GRAPHITE, style: 3, low: (s) => -0.02 * s, high: (s) => 0.045 * -s });
  for (let i = 0; i < 6; i++) { const a = 1.035 + i * 0.062; trunk([180 - 7 - (i > 2 ? 1.5 : 0), 180 + 7 + (i > 2 ? 1.5 : 0)], a, a + 0.052, { o: 0.012 + (i > 2 ? 0.006 : 0), crown: 0.004, n: [4, 2], bone: i > 1 ? 'chest' : 'spine', piece: 'spine', mat: i % 2 ? LIGHT : STEEL, style: i % 2 ? 2 : 0, both: false, high: (s) => 0.014 * (1 - vee(s)), low: (s) => 0.014 * (1 - vee(s)) }); }

  // ---------------------------------------------------------------- neck and shoulders
  const N = tube(body, /neck|chest|clav|head/, [0, 1.42, -0.012], [0, 1.52, -0.045], F, { iron: 8, max: 0.1, flip: -1, nv: 14 });
  plate(N, { u: [6, 82], v: [0.02, 0.5], o: 0.016, n: [8, 4], bone: 'chest', piece: 'collar', lift: (s, q) => 0.012 * smooth(0.2, -1, q), low: (s) => 0.12 * s, high: (s) => 0.12 * s, thick: 0.01, style: 1 });
  plate(N, { u: [88, 176], v: [0.1, 0.72], o: 0.016, n: [8, 4], bone: 'chest', piece: 'collar', lift: (s, q) => 0.012 * smooth(0.2, -1, q), low: (s) => 0.06 * s, high: (s) => 0.1 * s, thick: 0.01 });
  const cl = J('clavR'), arm = J('armR'), S = tube(body, /clav|chest|neck|sho/, [0.045, 1.4, cl[2]], [arm[0], arm[1] + 0.01, arm[2]], Y, { iron: 9, max: 0.16, flip: -1 });
  plate(S, { u: [-62, 66], v: [0.18, 0.86], o: 0.012, crown: 0.006, n: [8, 5], bone: 'clavR', piece: 'collar', low: (s) => 0.05 * s * s, thick: 0.01 });
  // Shoulder: a broad cap over a narrower one, split by a line of light
  const out = norm([0.8, 0.52, -0.06]), D = cap(body, /arm|sho|clav/, add(arm, [0.004, -0.006, 0]), out, Y, { span: 80, iron: 9 });
  plate(D, { u: [-54, 54], v: [-34, 50], o: 0.021, crown: 0.012, n: [9, 8], bone: 'shoR', piece: 'shoulderR', taper: (q) => 1 - 0.28 * Math.max(0, q) - 0.1 * Math.max(0, -q), low: (s) => 16 * s * s, lift: (s, q) => 0.006 * smooth(-0.3, -1, q) + 0.007 * bump(s, 0, 0.16), thick: 0.014, bevel: 0.0035, style: 6 });
  plate(D, { u: [-50, 50], v: [-52, -24], o: 0.012, crown: 0.004, n: [8, 4], bone: 'armR', piece: 'shoulderR', low: (s) => 16 * s * s, high: (s) => 14 * s * s, thick: 0.01, mat: STEEL, style: 0 });

  // ---------------------------------------------------------------- arms
  const el = J('foreR'), wr = J('handR'), side = norm(add(cross(sub(el, arm), Z), [0, 0.0, 0])), outer = side[0] > 0 ? side : mul(side, -1), U = tube(body, /arm|elb|sho/, arm, el, outer, { iron: 8, max: 0.1, flip: 1 });
  plate(U, { u: [-82, 82], v: [0.44, 0.83], o: 0.01, crown: 0.005, n: [9, 6], bone: 'armTR', piece: 'upperR', low: (s) => 0.07 * s * s, high: (s) => -0.09 * s * s, style: 1, thick: 0.009 });
  plate(U, { u: [94, 266], v: [0.4, 0.78], o: 0.006, crown: 0.003, n: [9, 5], bone: 'armTR', piece: 'upperR', mat: GRAPHITE, style: 3 });
  const kn = sub(J('f31R'), wr), acr = sub(J('f21R'), J('f51R')), back = norm(cross(kn, acr)), elOut = norm(sub(add(el, mul(norm(sub(el, arm)), 0.05)), mix(arm, wr, 0.5))), E = cap(body, /elb|fore|arm/, el, elOut, Y, { span: 70, iron: 7 });
  plate(E, { u: [-40, 40], v: [-44, 44], o: 0.0135, crown: 0.006, n: [6, 6], bone: 'elbR', piece: 'upperR', taper: (q) => 1 - 0.45 * q * q, thick: 0.01 });
  // Forearm: a flared gauntlet with the barrel of the cannon along its back
  const G = tube(body, /fore|wri|hand|elb/, el, wr, back, { iron: 8, max: 0.09, flip: -1, v1: 1 });
  plate(G, { u: [-86, 86], v: [0.1, 0.84], o: 0.0115, crown: 0.004, n: [12, 9], bone: 'foreR', piece: 'gauntletR', low: (s) => 0.12 * s * s - 0.02, high: (s) => -0.05 * s * s, lift: (s, q) => 0.013 * smooth(-0.35, -1, q) + 0.003 * smooth(0.6, 1, q), thick: 0.01, bevel: 0.003, style: 7 });
  plate(G, { u: [97, 263], v: [0.2, 0.84], o: 0.008, crown: 0.003, n: [10, 7], bone: 'foreR', piece: 'gauntletR', mat: GRAPHITE, style: 3, lift: (s, q) => 0.006 * smooth(-0.35, -1, q), thick: 0.008 });
  plate(G, { u: [-25, 25], v: [0.2, 0.89], o: 0.023, crown: 0.005, n: [6, 9], bone: 'foreR', piece: 'cannonR', taper: (q) => 0.72 + 0.28 * smooth(1, -0.6, q), low: (s) => 0.05 * s * s, lift: (s, q) => -0.01 * smooth(-0.55, -1, q), mat: STEEL, style: 8, thick: 0.015, bevel: 0.0025 });
  plate(G, { u: [-7, 7], v: [0.34, 0.8], o: 0.0305, crown: 0.001, n: [2, 6], bone: 'foreR', piece: 'cannonR', mat: LIGHT, style: 2, thick: 0.004, bevel: 0.001 });
  for (const [a, b] of [[-88, 88], [92, 268]]) { plate(G, { u: [a, b], v: [0.905, 0.985], o: 0.0105, n: [10, 2], bone: 'wriR', piece: 'cannonR', thick: 0.009, bevel: 0.0018, lift: (s, q) => 0.002 * q }); plate(G, { u: [a, b], v: [0.865, 0.895], o: 0.0065, n: [10, 1], bone: 'foreTR', piece: 'cannonR', mat: LIGHT, thick: 0.004, bevel: 0.0008 }); }

  // ---------------------------------------------------------------- hands: what you see most
  const H = tube(body, /hand|wri|f.1R/, wr, J('f31R'), back, { iron: 5, max: 0.075, flip: -1, v1: 1.05, nu: 48 });
  plate(H, { u: [-72, 74], v: [0.12, 0.84], o: 0.0062, crown: 0.0025, n: [10, 7], bone: 'handR', piece: 'handR', low: (s) => 0.1 * s * s, high: (s) => -0.1 * s * s, thick: 0.006, bevel: 0.0018, style: 9 });
  plate(H, { u: [-20, 20], v: [0.2, 0.66], o: 0.0108, crown: 0.001, n: [4, 4], bone: 'handR', piece: 'handR', taper: (q) => 0.62 - 0.3 * q, thick: 0.004, bevel: 0.0012, mat: STEEL, style: 5 });
  for (const k of [2, 3, 4, 5]) {
    const a = J(`f${k}1R`), b = J(`f${k}2R`), c = J(`f${k}3R`), d = M(`tip${k}R`), w = k === 5 ? 0.88 : 1;
    const seg = (p, q, bone, o, v, x) => { const t = tube(body, new RegExp(`f${k}.R`), p, q, back, { iron: 3, max: 0.018, flip: -1, nu: 24, nv: 10 }); plate(t, { u: [-92, 92], v, o, crown: 0.0012, n: [6, 3], bone, piece: 'handR', thick: 0.0045, bevel: 0.0011, ...x }); };
    const K = cap(body, new RegExp(`f${k}1R|hand`), a, add(back, mul(norm(sub(b, a)), 0.35)), norm(sub(b, a)), { span: 60, iron: 3, max: 0.03, n: 16 }); plate(K, { u: [-42 * w, 42 * w], v: [-40, 44], o: 0.0052, crown: 0.0022, n: [4, 4], bone: `f${k}1R`, piece: 'handR', taper: (q) => 1 - 0.3 * q * q, thick: 0.005, bevel: 0.0013, mat: STEEL });
    seg(a, b, `f${k}1R`, 0.0034, [0.36, 0.9], { high: (s) => -0.1 * s * s }); seg(b, c, `f${k}2R`, 0.0032, [0.1, 0.88], { high: (s) => -0.1 * s * s, low: (s) => 0.1 * s * s }); seg(c, d, `f${k}3R`, 0.003, [0.1, 1.02], { low: (s) => 0.12 * s * s, lift: (s, q) => -0.0012 * smooth(0.3, 1, q) });
  }
  { const a = J('f11R'), b = J('f12R'), c = J('f13R'), d = M('tip1R'), ref = norm(add(back, mul(norm(acr), 0.9))), seg = (p, q, bone, v, o) => plate(tube(body, /f1.R|hand/, p, q, ref, { iron: 3, max: 0.026, flip: -1, nu: 24, nv: 10 }), { u: [-88, 88], v, o, crown: 0.0014, n: [6, 3], bone, piece: 'handR', thick: 0.0045, bevel: 0.0011, high: (s) => -0.08 * s * s, low: (s) => 0.08 * s * s }); seg(a, b, 'f11R', [0.3, 0.94], 0.004); seg(b, c, 'f12R', [0.12, 0.9], 0.0036); seg(c, d, 'f13R', [0.12, 1.02], 0.0032); }

  // ---------------------------------------------------------------- legs
  const hp = J('legR'), ke = J('shinR'), an = J('footR'), toe = J('toeR'), L = tube(body, /leg|kne|hip/, hp, ke, F, { iron: 12, max: 0.14, flip: -1 });
  plate(L, { u: [-62, 44], v: [0.24, 0.83], o: 0.011, crown: 0.007, n: [9, 9], bone: 'legR', piece: 'thighR', low: (s) => 0.03 * s + 0.04 * s * s, high: (s) => -0.07 * s * s, lift: (s) => 0.003 * bump(s, 0.1, 0.2), style: 1, thick: 0.012, bevel: 0.003 });
  plate(L, { u: [50, 116], v: [0.22, 0.8], o: 0.0135, crown: 0.006, n: [6, 9], bone: 'legR', piece: 'thighR', low: (s) => -0.02 * s, high: (s) => -0.09 * smooth(-0.2, 1, s), style: 6, thick: 0.013, bevel: 0.003 });
  plate(L, { u: [122, 290], v: [0.26, 0.8], o: 0.007, crown: 0.003, n: [10, 7], bone: 'legR', piece: 'thighR', mat: GRAPHITE, style: 3, low: (s) => 0.05 * s, thick: 0.007 });
  const PL = tube(pants, /leg|hip/, hp, ke, F, { v0: -0.08, v1: 0.5, iron: 10, max: 0.15, flip: -1 });
  plate({ at: (u, v, o) => { const p = PL.at(u, v, o); return [Math.max(p[0], 0.004), p[1], p[2]]; } }, { u: [-180, 180], v: [-0.02, 0.47], o: -0.012, crown: 0, n: [24, 6], bone: 'legR', piece: 'under', mat: UNDER, thick: 0.004 });
  const KC = cap(body, /kne|leg|shin/, add(ke, [0, 0.012, 0]), F, Y, { span: 72, iron: 9 });
  plate(KC, { u: [-46, 46], v: [-46, 50], o: 0.017, crown: 0.01, n: [7, 8], bone: 'kneR', piece: 'kneeR', taper: (q) => 1 - 0.42 * q * q, lift: (s) => 0.006 * bump(s, 0, 0.2), thick: 0.013, bevel: 0.003, style: 1 });
  const C = tube(body, /shin|foot|kne/, ke, an, F, { iron: 9, max: 0.11, flip: -1 });
  plate(C, { u: [-80, 80], v: [0.14, 0.87], o: 0.0125, crown: 0.004, n: [10, 10], bone: 'shinR', piece: 'shinR', low: (s) => 0.09 * s * s - 0.02, high: (s) => 0.05 * s * s - 0.03, lift: (s, q) => 0.008 * bump(s, 0, 0.13) * smooth(1, 0, q) + 0.012 * smooth(-0.4, -1, q) + 0.01 * smooth(0.5, 1, q), style: 7, thick: 0.013, bevel: 0.003 });
  plate(C, { u: [90, 270], v: [0.14, 0.72], o: 0.011, crown: 0.006, n: [10, 8], bone: 'shinR', piece: 'shinR', low: (s) => 0.04 * s * s, high: (s) => 0.07 * s * s - 0.02, style: 10, thick: 0.012, bevel: 0.003 });
  plate(C, { u: [100, 260], v: [0.755, 0.86], o: 0.009, n: [9, 2], bone: 'shinR', piece: 'shinR', mat: LIGHT, style: 2, thick: 0.005, low: (s) => 0.07 * s * s - 0.02, high: (s) => 0.05 * s * s - 0.02, bevel: 0.001 });
  // Boots
  const dir = norm([toe[0] - an[0], 0, toe[2] - an[2]]), hb = [an[0] - dir[0] * 0.055, 0.042, an[2] - dir[2] * 0.055], tp = [an[0] + dir[0] * 0.2, 0.03, an[2] + dir[2] * 0.2], B = tube(shoes, null, hb, tp, Y, { iron: 8, max: 0.09, flip: -1, nv: 32 }), BB = { at: (u, v, o) => { const p = B.at(u, v, o); return [p[0], Math.max(p[1], -0.016), p[2]]; } };
  plate(BB, { u: [-112, 112], v: [0.4, 0.71], o: 0.007, crown: 0.003, n: [10, 4], bone: 'footR', piece: 'bootR', high: (s) => -0.02 * s * s, low: (s) => -0.16 * s * s, lift: (s, q) => 0.006 * smooth(0, -1, q) * (1 - vee(s)), style: 1, thick: 0.01, bevel: 0.0025 });
  plate(BB, { u: [-112, 112], v: [0.735, 1.0], o: 0.006, crown: 0.004, n: [10, 5], bone: 'toeR', piece: 'bootR', high: (s) => -0.05 * s * s, taper: (q) => 1 - 0.1 * smooth(0.2, 1, q), thick: 0.01, bevel: 0.0025 });
  { const TC = cap(shoes, null, [tp[0] - dir[0] * 0.05, 0.034, tp[2] - dir[2] * 0.05], dir, Y, { span: 80, iron: 5 }); plate({ at: (u, v, o) => { const p = TC.at(u, v, o); return [p[0], Math.max(p[1], -0.016), p[2]]; } }, { u: [-66, 66], v: [-46, 34], o: 0.0045, crown: 0.004, n: [9, 5], bone: 'toeR', piece: 'bootR', mat: STEEL, taper: (q) => 1 - 0.2 * Math.max(0, q), thick: 0.008, bevel: 0.002 }); }
  { const HC = cap(shoes, null, add(an, [0, -0.012, 0]), mul(dir, -1), Y, { span: 80, iron: 7 }); plate({ at: (u, v, o) => { const p = HC.at(u, v, o); return [p[0], Math.max(p[1], -0.016), p[2]]; } }, { u: [-72, 72], v: [-52, 38], o: 0.008, crown: 0.004, n: [9, 7], bone: 'footR', piece: 'bootR', taper: (q) => 1 - 0.3 * smooth(0, 1, q), thick: 0.011, bevel: 0.0025, style: 6 }); }

  // ---------------------------------------------------------------- helmet
  const c0 = [0, 1.592, -0.045], O = globe(head, c0, { iron: 26 }), hat = (u, v, o) => plate(O, { u, v, bone: 'head', ...o });
  hat([-86, 86], [-5, 15], { o: 0.0135, crown: 0.006, n: [22, 5], piece: 'visor', mat: VISOR, both: false, low: (s) => 7 * s * s - 7 * bump(s, 0, 0.22), high: (s) => 3 * s * s, thick: 0.008, bevel: 0.0015 });
  // A hood under it all, which stands in for his own head once the helmet is shut
  plate(O, { u: [-180, 180], v: [-62, 82], o: 0.0015, crown: 0, n: [28, 14], bone: 'head', piece: 'hood', mat: UNDER, both: false, thick: 0.002 });
  plate(N, { u: [-180, 180], v: [-0.05, 0.95], o: 0.002, crown: 0, n: [20, 4], bone: 'neck', piece: 'hood', mat: UNDER, both: false, thick: 0.002 });
  // The skull runs over the top like the shell of a beetle: two halves and a raised ridge
  const HX = tube(head, null, [-0.085, 1.592, -0.045], [0.085, 1.592, -0.045], F, { iron: 22, max: 0.2, nu: 72, nv: 30 });
  const vx = (x) => (x + 0.085) / 0.17;
  plate(HX, { u: [18, 196], v: [vx(0.0142), vx(0.079)], o: 0.0165, crown: 0.003, n: [16, 6], bone: 'head', piece: 'helmet', slant: (q) => 6 * smooth(0, 1, q), taper: (q) => 1 - 0.16 * smooth(0, 1, q), lift: (s, q) => -0.006 * smooth(0.2, 1, q), thick: 0.014, bevel: 0.0028, style: 1 });
  plate(HX, { u: [15, 206], v: [vx(-0.0135), vx(0.0135)], o: 0.0185, crown: 0.0, n: [18, 4], bone: 'head', piece: 'helmet', both: false, mat: STEEL, lift: (s, q) => 0.004 * smooth(-1, -0.3, s) * smooth(1, 0.1, s) + 0.003 * (1 - q * q), taper: (q) => 1 - 0.03 * q * q, thick: 0.016, bevel: 0.002 });
  plate(HX, { u: [17, 60], v: [vx(-0.0035), vx(0.0035)], o: 0.0235, crown: 0, n: [8, 1], bone: 'head', piece: 'helmet', both: false, mat: LIGHT, lift: (s) => 0.0035 * smooth(-1, 0.4, s), thick: 0.006, bevel: 0.0008 });
  hat([88, 142], [-12, 36], { o: 0.0145, crown: 0.004, n: [8, 6], piece: 'helmet', taper: (q) => 1 - 0.15 * q, low: (s) => 6 * s, thick: 0.01, style: 0 });
  hat([8, 88], [16.5, 38], { o: 0.0125, crown: 0.002, n: [10, 4], piece: 'helmet', low: (s) => 3 * s * s, thick: 0.009, bevel: 0.0018 });
  // Jaw: two cheek guards that close in front of the chin
  hat([2.2, 90], [-52, -8.5], { o: 0.0155, crown: 0.004, n: [10, 7], piece: 'jaw', low: (s) => 20 * smooth(-0.1, 1, s) + 14 * smooth(-0.5, -1, s), high: (s) => 6 * smooth(-0.2, 1, s) - 6 * smooth(-0.45, -1, s), lift: (s, q) => 0.007 * smooth(-0.2, -1, s) * smooth(1, -0.6, q), thick: 0.011, bevel: 0.0025, style: 1 });
  hat([-19, 19], [-60, -40], { o: 0.0165, crown: 0.003, n: [6, 6], piece: 'jaw', both: false, mat: STEEL, taper: (q) => 0.6 + 0.4 * smooth(1, -1, q), high: (s) => -4 * s * s, lift: (s, q) => 0.006 * (1 - 0.6 * s * s), style: 11, thick: 0.01 });
  hat([92, 178], [-52, -14], { o: 0.0105, crown: 0.002, n: [8, 6], piece: 'helmet', mat: GRAPHITE, style: 3, high: (s) => 4 * s, thick: 0.007 });
  const ear = cap(head, null, [0.02, 1.588, -0.018], X, Y, { span: 60, iron: 9 });
  plate(ear, { u: [-24, 24], v: [-24, 24], o: 0.016, crown: 0.003, n: [6, 6], bone: 'head', piece: 'helmet', mat: STEEL, taper: (q) => Math.sqrt(1 - 0.72 * q * q), high: (s) => -3 * s * s, lift: () => 0.007, style: 5, thick: 0.012, bevel: 0.002 });
  blade({ a0: [0.09, 1.612, -0.05], a1: [0.091, 1.585, -0.03], b0: [0.1, 1.655, 0.075], b1: [0.099, 1.632, 0.07], up: [1, 0, 0.05], w: 0.0065, wt: 0.0025, n: 5, curve: [0.003, 0, 0], bone: 'head', piece: 'helmet', glow: 1 });

  // ---------------------------------------------------------------- fins on the back: folded down, they open in flight
  const root = [0.075, 1.34, 0.115], hinge = (p) => { const d = sub(p, root), k = Math.min(1, Math.hypot(d[0], d[1], d[2]) / 0.1); return mul([0.12, 0.1, 0.03], k * Math.hypot(d[0], d[1]) / 0.33); };
  blade({ a0: [0.034, 1.385, 0.112], a1: [0.085, 1.365, 0.118], b0: [0.115, 1.02, 0.172], b1: [0.142, 1.1, 0.168], up: norm([0.25, 0.14, 1]), w: 0.012, wt: 0.004, n: 7, curve: [0.012, 0.006, 0.016], bone: 'chest', piece: 'finR', flap: hinge, glow: 1 });
  blade({ a0: [0.03, 1.31, 0.128], a1: [0.07, 1.3, 0.13], b0: [0.066, 0.965, 0.17], b1: [0.095, 1.03, 0.17], up: norm([0.2, 0.14, 1]), w: 0.009, wt: 0.003, n: 6, curve: [0.006, 0.004, 0.014], bone: 'chest', piece: 'finR', mat: GRAPHITE, flap: (p) => mul(hinge(p), 0.6), glow: 1 });
}
