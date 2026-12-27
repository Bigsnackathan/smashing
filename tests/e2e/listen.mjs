// Plays the game's real sound graph into an offline buffer, so a test can measure what a player would hear.
import { writeFileSync } from 'node:fs';

/** Adds window.listen to the page. Game time and audio time advance together, one step per 640 samples. */
export async function ears(g) {
  await g.ev(() => {
    window.listen = async ({ seconds, cues = [], every = '', play = true, rate = 44100 }) => {
      const c = new OfflineAudioContext(2, rate * seconds, rate), a = game.audio, real = performance.now.bind(performance), step = 640 / rate, keep = window.AudioContext, live = a.ctx;
      window.AudioContext = function () { return c; };
      if (a.reset) a.reset(); else { a.ctx = null; a.voices = 0; a.last = {}; a.real.clear(); a.recorded = 0; a.loops = {}; }
      a.start(); for (let i = 0; i < 400 && a.recorded < (window.SOUNDS ?? 60); i++) await new Promise((r) => setTimeout(r, 25));
      let now = real(); const base = now; performance.now = () => now; const E = every && new Function('t', 'dt', every), todo = cues.map(([t, f]) => [t, new Function(f)]).sort((p, q) => p[0] - q[0]); let peakVoices = 0, spent = 0, frames = 0;
      const tick = (t) => { now = base + t * 1000; while (todo.length && todo[0][0] <= t) todo.shift()[1](); if (E) E(t, step); if (play) game.update(step); else { const s = real(); a.update(step); spent += real() - s; frames++; } peakVoices = Math.max(peakVoices, a.voices); };
      const last = Math.floor((rate * seconds) / 640) - 1, stop = (i) => (i <= last ? c.suspend(i * step) : null); let next = stop(1); // the next stop is booked before the sound runs on
      const loop = async () => { for (let i = 1; next; i++) { await next; await new Promise((r) => { const m = new MessageChannel(); m.port1.onmessage = r; m.port2.postMessage(0); }); try { tick(i * step); } catch (e) { console.error(String(e.stack)); } next = stop(i + 1); c.resume(); } };
      tick(0); const waits = loop(), out = await c.startRendering(); await waits; performance.now = real; window.AudioContext = keep; a.ctx = live;
      const L = out.getChannelData(0), R = out.getChannelData(1), I = new Float32Array(L.length * 2); for (let i = 0; i < L.length; i++) { I[i * 2] = L[i]; I[i * 2 + 1] = R[i]; }
      const u = new Uint8Array(I.buffer); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return { pcm: btoa(s), peakVoices, cpu: frames ? spent / frames : 0 };
    };
  });
  return async (o) => { const r = await g.ev((o) => window.listen(o), o); const b = Buffer.from(r.pcm, 'base64'); return { x: new Float32Array(b.buffer, b.byteOffset, b.length / 4), voices: r.peakVoices, cpu: r.cpu, rate: o.rate ?? 44100 }; };
}

export function saveWav(file, { x, rate }) {
  const b = Buffer.alloc(44 + x.length * 4); b.write('RIFF', 0); b.writeUInt32LE(36 + x.length * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(3, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 8, 28); b.writeUInt16LE(8, 32); b.writeUInt16LE(32, 34); b.write('data', 36); b.writeUInt32LE(x.length * 4, 40);
  Buffer.from(x.buffer, x.byteOffset, x.length * 4).copy(b, 44); writeFileSync(file, b);
}
const db = (v) => 10 * Math.log10(Math.max(v, 1e-12));
const biquad = (b0, b1, b2, a1, a2) => { let x1 = 0, x2 = 0, y1 = 0, y2 = 0; return (x) => { const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; }; };
/** RBJ filters, enough for loudness weighting and three bands. */
function rbj(type, f, q, rate, gain = 0) {
  const w = (2 * Math.PI * f) / rate, s = Math.sin(w) / (2 * q), c = Math.cos(w), A = 10 ** (gain / 40), r = 2 * Math.sqrt(A) * s;
  if (type === 'shelf') { const a0 = A + 1 - (A - 1) * c + r; return biquad((A * (A + 1 + (A - 1) * c + r)) / a0, (-2 * A * (A - 1 + (A + 1) * c)) / a0, (A * (A + 1 + (A - 1) * c - r)) / a0, (2 * (A - 1 - (A + 1) * c)) / a0, (A + 1 - (A - 1) * c - r) / a0); }
  const a0 = 1 + s, k = type === 'low' ? 1 - c : 1 + c, m = type === 'low' ? k : -k; return biquad(k / 2 / a0, m / a0, k / 2 / a0, (-2 * c) / a0, (1 - s) / a0);
}
/** Peak, loudness (ITU-R BS.1770 weighting) and how the energy splits between sub, body, presence and air. t0 and t1 are seconds. */
export function measure({ x, rate }, t0 = 0, t1 = x.length / 2 / rate) {
  const a = Math.floor(t0 * rate), b = Math.min(x.length / 2, Math.floor(t1 * rate)), n = b - a; let peak = 0, over = 0, sum = 0; const hop = Math.floor(rate * 0.1), k = new Float64Array(Math.ceil(n / hop)), low = [0, 0, 0, 0];
  for (let ch = 0; ch < 2; ch++) {
    const s = rbj('shelf', 1500, 0.707, rate, 4), h = rbj('high', 38, 0.5, rate), L1 = rbj('low', 90, 0.707, rate), L2 = rbj('low', 400, 0.707, rate), L3 = rbj('low', 3000, 0.707, rate);
    for (let i = 0; i < n; i++) { const v = x[(a + i) * 2 + ch], m = Math.abs(v); if (m > peak) peak = m; if (m >= 1) over++; const w = h(s(v)); sum += w * w; k[Math.floor(i / hop)] += w * w; const p = L1(v), q = L2(v), r = L3(v); low[0] += p * p; low[1] += (q - p) ** 2; low[2] += (r - q) ** 2; low[3] += (v - r) ** 2; }
  }
  let mom = 0; for (let i = 0; i + 4 <= k.length; i++) mom = Math.max(mom, (k[i] + k[i + 1] + k[i + 2] + k[i + 3]) / (hop * 4)); const E = low.reduce((p, q) => p + q, 1e-12);
  return { peak: +db(peak * peak).toFixed(1), over, lufs: +(db(sum / n) - 0.7).toFixed(1), loudest: +(db(mom) - 0.7).toFixed(1), bands: low.map((v) => Math.round((v / E) * 100)) };
}
/** Left minus right level in dB: positive means the sound sits on the left. */
export function side({ x, rate }, t0, t1) { let l = 0, r = 0; for (let i = Math.floor(t0 * rate); i < t1 * rate; i++) { l += x[i * 2] ** 2; r += x[i * 2 + 1] ** 2; } return db(l) - db(r); }
/** Seconds until the level first passes a threshold after t0. */
export function onset({ x, rate }, t0, level) { for (let i = Math.floor(t0 * rate); i < x.length / 2; i++) if (Math.max(Math.abs(x[i * 2]), Math.abs(x[i * 2 + 1])) > level) return i / rate - t0; return Infinity; }
