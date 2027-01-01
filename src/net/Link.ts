import type { DataConnection, Peer } from 'peerjs';

/** Raised whenever two different versions of the game could no longer understand each other. */
export const PROTOCOL = 1;
export type LinkState = 'off' | 'opening' | 'waiting' | 'joining' | 'on' | 'lost';
/** Nothing that can be mistaken for something else when it is read aloud. */
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', LONG = 5, PART = 48000, ROOM = (code: string) => `smashing-game-${PROTOCOL}-${code}`;
export const tidyCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, LONG);
const fresh = () => Array.from(crypto.getRandomValues(new Uint32Array(LONG)), (n) => LETTERS[n % LETTERS.length]).join('');

/** What a broken connection means to the person who sees it. */
const SAY: Record<string, string> = {
  'peer-unavailable': 'Nobody is waiting with that code. Check it, and make sure your friend still has the game open.',
  network: 'The meeting point cannot be reached. Check your internet connection and try again.', 'server-error': 'The meeting point is not answering right now. Try again in a minute.', 'browser-incompatible': 'This browser cannot connect two players.',
};

/**
 * Two players, one code. A public meeting point introduces them; after that everything goes straight from one to the other.
 * Two channels: one where every word arrives, in order, and one for what is out of date a moment later.
 */
export class Link {
  state: LinkState = 'off'; code = ''; host = false; note = '';
  onState: () => void = () => {}; onWord: (m: any) => void = () => {}; onStream: (d: DataView) => void = () => {};
  /** Bytes that have left since the start. */
  sent = 0;
  private peer: Peer | null = null; private words: DataConnection | null = null; private stream: DataConnection | null = null; private parts = new Map<number, string[]>(); private nextPart = 1; private heard = 0; private silent = 0; private tries = 0; private turn = 0;
  /** Words that came while the second channel was still opening. Answering them before saying hello would be talking to someone who does not listen yet. */
  private early: any[] = [];

  private go(s: LinkState, note = '') { this.state = s; this.note = note; this.onState(); }
  async open() { this.close(); this.host = true; this.code = fresh(); await this.start(ROOM(this.code), 'opening'); }
  async join(code: string) { this.close(); this.host = false; this.code = tidyCode(code); if (this.code.length !== LONG) { this.go('off', `A code has ${LONG} letters and numbers.`); return; } await this.start(undefined, 'joining'); }

  private async start(id: string | undefined, s: LinkState) {
    this.go(s); const turn = ++this.turn; let make: typeof Peer;
    try { make = (await import('peerjs')).Peer; } catch { if (turn === this.turn) this.fail('network'); return; } if (turn !== this.turn) return;
    const where = new URLSearchParams(location.search).get('meet'), local = where && /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? { host: location.hostname, port: +where, path: '/', secure: false } : {}; // tests bring a meeting point of their own
    const p = (this.peer = id ? new make(id, { debug: 0, ...local }) : new make({ debug: 0, ...local })), mine = () => this.peer === p;
    p.on('open', () => { if (!mine()) return; if (this.host) { if (this.state === 'opening') this.go('waiting'); } else this.call(); });
    p.on('connection', (c) => { if (!mine()) return; if (this.words && this.words.peer !== c.peer && this.words.open && performance.now() - this.heard < 4000) { c.on('open', () => { c.send('full'); setTimeout(() => c.close(), 400); }); return; } this.take(c); });
    p.on('disconnected', () => { if (mine() && !p.destroyed) setTimeout(() => { if (mine() && !p.destroyed && p.disconnected) p.reconnect(); }, 1500); }); // the two go on talking without the meeting point
    p.on('error', (e) => { if (!mine()) return; const k = String(e.type); if (k === 'unavailable-id' && this.state === 'opening') { void this.open(); return; } if (this.state === 'on') return; if (this.state === 'lost') return; this.fail(k); });
  }
  private fail(k: string) { const note = SAY[k] ?? 'The connection did not work. Try again.'; this.shut(); this.go('off', note); }
  private call() { const p = this.peer; if (!p || p.destroyed) return; for (const label of ['words', 'stream']) this.take(p.connect(ROOM(this.code), { label, reliable: label === 'words', serialization: 'raw' })); const turn = this.turn; setTimeout(() => { if (turn === this.turn && this.state === 'joining') this.fail('network'); }, 25000); }
  private take(c: DataConnection) {
    if (c.label === 'words') this.early.length = 0; const old = c.label === 'words' ? this.words : this.stream; if (c.label === 'words') this.words = c; else this.stream = c; if (old && old !== c) old.close(); const mine = () => this.words === c || this.stream === c;
    c.on('open', () => { if (mine() && this.words?.open && this.stream?.open) { this.heard = performance.now(); this.tries = 0; this.silent = 0; this.parts.clear(); if (this.state !== 'on') { this.go('on'); for (const m of this.early.splice(0)) this.onWord(m); } } });
    c.on('data', (d) => { if (!mine()) return; this.heard = performance.now(); this.silent = 0; if (typeof d === 'string') this.word(d); else if (d instanceof ArrayBuffer) this.onStream(new DataView(d)); else if (ArrayBuffer.isView(d)) this.onStream(new DataView(d.buffer, d.byteOffset, d.byteLength)); });
    c.on('close', () => { if (mine()) this.drop(); });
  }
  private word(s: string) {
    if (s === '.') return; if (s === 'full') { this.shut(); this.go('off', 'Two are already playing there.'); return; } if (s === 'bye') { const again = this.host; this.words?.close(); this.stream?.close(); this.words = this.stream = null; if (again) this.go('waiting', 'Your friend has left.'); else { this.shut(); this.go('off', 'Your friend has left.'); } return; }
    if (s[0] === '~') { const [, id, i, n] = /^~(\d+)\|(\d+)\|(\d+)\|/.exec(s)!, head = id.length + i.length + n.length + 4, list = this.parts.get(+id) ?? []; list[+i] = s.slice(head); this.parts.set(+id, list); if (list.filter((x) => x !== undefined).length < +n) return; this.parts.delete(+id); s = list.join(''); }
    let m: any; try { m = JSON.parse(s); } catch { return; } if (this.state === 'on') this.onWord(m); else this.early.push(m);
  }
  /** Gone without a word. The one who came by code knocks again; the host keeps the door open. */
  private drop() {
    if (this.state !== 'on' && this.state !== 'lost') return; this.words = this.stream = null; if (this.host) { this.go('waiting', 'The connection to your friend broke. They can come back with the same code.'); return; }
    this.go('lost', 'The connection broke. Trying again.'); this.knock();
  }
  private knock() { const turn = this.turn; if (++this.tries > 12) { this.fail('network'); return; } setTimeout(() => { if (turn !== this.turn || this.state !== 'lost') return; if (this.peer?.disconnected && !this.peer.destroyed) this.peer.reconnect(); else this.call(); setTimeout(() => { if (turn === this.turn && this.state === 'lost') this.knock(); }, 4000); }, 1000); }

  /** Arrives for certain, and in order. */
  say(m: object) { if (!this.words?.open) return; const s = JSON.stringify(m); this.sent += s.length; if (s.length < PART) { this.words.send(s); return; } const id = this.nextPart++, n = Math.ceil(s.length / PART); for (let i = 0; i < n; i++) this.words.send(`~${id}|${i}|${n}|${s.slice(i * PART, (i + 1) * PART)}`); }
  /** Worth something only now. Left out when the line is busy. */
  pour(b: ArrayBuffer): boolean { const c = this.stream; if (!c?.open || (c.dataChannel?.bufferedAmount ?? 0) > 60000) return false; this.sent += b.byteLength; c.send(b); return true; }
  /** Once a second, whether or not a frame was drawn: a headset that has been put down for a moment is not a lost friend. Silence is counted in beats, so one long hitch here is not mistaken for it. */
  private pulse() { if (this.state !== 'on') return; if (this.words?.open) this.words.send('.'); if (++this.silent > 12) { this.silent = 0; this.words?.close(); this.stream?.close(); this.drop(); } }
  constructor() { setInterval(() => this.pulse(), 1000); }
  private shut() { this.turn++; const p = this.peer; this.peer = this.words = this.stream = null; this.parts.clear(); this.tries = 0; p?.destroy(); }
  /** Leaves on purpose. */
  close() { if (this.words?.open) this.words.send('bye'); const p = this.peer; if (p && this.words?.open) { this.turn++; this.peer = this.words = this.stream = null; setTimeout(() => p.destroy(), 300); } else this.shut(); this.code = ''; if (this.state !== 'off') this.go('off'); }
}
