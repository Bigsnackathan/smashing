/** Real recordings, layered and pitched by tools/build-sounds.py. A number after the dash is a variant of the same sound. */
export const RECORDINGS = 'boom-0 boom-1 cannon city clapL clapM clapS collapse-0 collapse-1 concrete-0 concrete-1 concrete-2 crash-0 crash-1 explosion-0 explosion-1 forest glass-0 glass-1 glass-2 groan-0 groan-1 grunt-0 grunt-1 heart launch metal-0 metal-1 metal-2 palm-0 palm-1 rip roar-0 roar-1 rocket rotor scream siren splash-0 splash-1 splash-2 step-0 step-1 step-2 stomp-0 stomp-1 stomp-2 tank thud-0 thud-1 thud-2 waves whoosh-0 whoosh-1 whoosh-2 wind wood-0 wood-1 zap-0 zap-1'.split(' ');
const LOOPS = ['rotor', 'siren', 'city', 'wind', 'forest', 'waves', 'tank'];

/** Decodes every file in the background. Until one arrives, or if it never does, the synthesised version plays. */
export async function loadRecordings(c: BaseAudioContext, got: (name: string, b: AudioBuffer) => void) {
  const q = [...RECORDINGS]; let n = 0;
  await Promise.all([0, 1, 2, 3].map(async () => {
    for (let f = q.shift(); f; f = q.shift()) try {
      const r = await fetch(new URL(`snd/${f}.mp3`, document.baseURI)); if (!r.ok) continue;
      const b = await c.decodeAudioData(await r.arrayBuffer()), name = f.replace(/-\d$/, ''); got(name, LOOPS.includes(name) ? seamless(c, b) : trimmed(c, b)); n++;
    } catch { /* offline or blocked: keep the synthesised sound */ }
  }));
  return n;
}
/** Encoders pad the start with silence, which would make every punch feel late. */
function trimmed(c: BaseAudioContext, b: AudioBuffer) {
  const s = b.getChannelData(0); let a = 0; while (a < s.length - 1 && Math.abs(s[a]) < 0.012) a++;
  const o = c.createBuffer(1, Math.max(1, s.length - a), b.sampleRate), d = o.getChannelData(0), fade = Math.min(d.length, b.sampleRate * 0.35); for (let i = 0; i < d.length; i++) d[i] = s[i + a] * Math.min(1, (d.length - i) / fade); return o;
}
function seamless(c: BaseAudioContext, b: AudioBuffer) {
  const s = b.getChannelData(0), p = Math.floor(b.sampleRate * 0.12), X = Math.floor(b.sampleRate * 0.6), L = s.length - p * 2 - X, o = c.createBuffer(1, L, b.sampleRate), d = o.getChannelData(0);
  for (let i = 0; i < L; i++) { const k = i < X ? i / X : 1; d[i] = s[p + i] * Math.sqrt(k) + (i < X ? s[p + L + i] * Math.sqrt(1 - k) : 0); } return o;
}
