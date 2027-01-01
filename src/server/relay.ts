import { EventEmitter } from 'node:events'
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes } from 'node:crypto'
import WebSocket from 'ws'

/** This computer, where someone's own tunnel comes out. */
export const isOwn = (h: string) => /^(127\.|localhost\b|::1$)/.test(h)
/** What a link needs, a plain websocket has it too. */
export interface Sock {
  readonly readyState: number; readonly bufferedAmount: number
  send(d: string | Buffer): void; /** for news that can wait a moment */ later?(d: string): void; close(): void; terminate(): void; /** this one answers less often, so wait longer before it counts as behind */ slack?: number
  on(k: 'message', f: (d: Buffer, bin: boolean) => void): unknown
  on(k: 'close', f: () => void): unknown
  on(k: 'error', f: (e: Error) => void): unknown
}
interface Raw { /** send what waits for everyone at once */ all?: () => void; send: (d: Buffer) => void; end: (now: boolean) => void; full: () => number }

const SALT = 16, TAG = 16, AWAY = 24000
/**
 * A link through a relay that can not read or change it. Each end sends a salt, everything after that is AES-256-GCM
 * with a counter, so a repeated, lost or swapped block ends the link.
 * Small things travel together, a relay counts messages.
 */
export class Pipe extends EventEmitter implements Sock {
  readyState = 1
  private salt = randomBytes(SALT)
  private out?: Buffer
  private in?: Buffer
  private nOut = 0
  private nIn = 0
  private q: Buffer[] = []
  private size = 0
  private t?: NodeJS.Timeout
  private soon = false
  /** bytes sent, bytes the other end has seen, bytes that came in */
  private sent = 0
  private seen = 0
  private got = 0
  slack = 0
  constructor(private raw: Raw, private key: string, private as: 'station' | 'guest', private hold = 40) { super(); this.on('error', () => {}) }
  /** Call once the way is open. */
  hello() { this.raw.send(this.salt) }
  /** Counts what is still on its way too, the relay takes things faster than the other end does. */
  get bufferedAmount() { return this.size + this.raw.full() + Math.max(0, this.sent - this.seen - AWAY - this.slack) }
  send(d: string | Buffer) { this.put(d, typeof d === 'string') }
  later(d: string) { this.put(d, false) }
  /** Sound and meters wait for each other, anything else goes at once and takes them along. */
  private put(d: string | Buffer, now: boolean) {
    if (this.readyState !== 1) return
    const b = Buffer.from(d as string), h = Buffer.alloc(4)
    h.writeUInt32BE(b.length); h[0] = typeof d === 'string' ? 0 : 1
    this.q.push(h, b); this.size += b.length + 4
    if (now) { if (!this.soon) { this.soon = true; queueMicrotask(() => { this.soon = false; this.go() }) } }
    else this.t ??= setTimeout(() => this.go(), this.hold)
  }
  private iv(n: number) { const b = Buffer.alloc(12); b.writeUIntBE(n, 6, 6); return b }
  private go() { if (this.raw.all) this.raw.all(); else this.flush() }
  flush() {
    clearTimeout(this.t); this.t = undefined
    if (!this.out || !this.q.length || this.readyState !== 1) return
    const a = Buffer.alloc(6)
    a.writeUIntBE(this.got, 0, 6)
    const c = createCipheriv('aes-256-gcm', this.out, this.iv(this.nOut++)), x = Buffer.concat([c.update(Buffer.concat([a, ...this.q])), c.final(), c.getAuthTag()])
    this.q = []; this.size = 0; this.sent += x.length
    this.raw.send(x)
  }
  /** A block from the relay. */
  take(d: Buffer) {
    if (this.readyState !== 1) return
    if (!this.in) {
      if (d.length !== SALT) { this.terminate(); return }
      const s = this.as === 'station' ? [this.salt, d] : [d, this.salt], k = (w: string) => Buffer.from(hkdfSync('sha256', this.key, Buffer.concat(s), `hamdesk relay ${w}`, 32))
      this.in = k(this.as === 'station' ? 'guest' : 'station'); this.out = k(this.as)
      this.flush(); return
    }
    let p: Buffer
    try {
      const c = createDecipheriv('aes-256-gcm', this.in, this.iv(this.nIn++))
      c.setAuthTag(d.subarray(-TAG)); p = Buffer.concat([c.update(d.subarray(0, -TAG)), c.final()])
    } catch { if (this.nIn === 1) this.emit('error', new Error('wrong code')); this.terminate(); return }
    this.got += d.length; this.seen = p.readUIntBE(0, 6)
    for (let i = 6; i + 4 <= p.length;) {
      const n = p.readUIntBE(i + 1, 3), bin = p[i] === 1
      this.emit('message', p.subarray(i + 4, i + 4 + n), bin); i += 4 + n
      if (this.readyState !== 1) return
    }
  }
  /** The way is gone. */
  lost() { if (this.readyState === 3) return; this.readyState = 3; clearTimeout(this.t); setImmediate(() => this.emit('close')) }
  close() { if (this.readyState !== 1) return; this.flush(); this.raw.end(false); this.lost() }
  terminate() { if (this.readyState !== 1) return; this.raw.end(true); this.lost() }
}

/** What lets one friend into the relay, without the owner's own pass. The relay can check it on its own. */
export const ticket = (pass: string, id: string) => id + createHmac('sha256', createHash('sha256').update(pass).digest('hex')).update(`friend|${id}`).digest('base64url')

const dial = (at: string, pass: string, as: string, more: Record<string, string> = {}) => new WebSocket(`${isOwn(at) ? 'ws' : 'wss'}://${at}/`, { handshakeTimeout: 10000, perMessageDeflate: false, maxPayload: 5 << 20, headers: { authorization: `Bearer ${pass}`, 'x-hamdesk': as, ...more } })

/** What went wrong at the relay, in words. Empty when it is nothing special. */
export function relayWhy(e: string): string {
  const n = +(e.match(/response: (\d+)/)?.[1] ?? 0), d = new Date()
  if (n === 429 || n >= 500) return `${n === 429 ? "The relay's free requests for today are used up" : `The relay has a problem (${n}). Its free requests for today may be used up`}. They start again at ${new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. HamDesk keeps trying.`
  return /ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH/.test(e) ? 'No way to the relay. Check the internet on this computer. HamDesk keeps trying.' : ''
}

/** Our way to a station through a relay. */
export function viaRelay(at: string, pass: string, key: string, take = true, busy: (who: string, full: boolean) => void = () => {}, me = ''): Pipe {
  const w = dial(at, pass, 'guest', { 'x-take': take ? '1' : '0', 'x-me': me }), p = new Pipe({ send: d => { if (w.readyState === 1) w.send(d) }, end: now => (now ? w.terminate() : w.close()), full: () => w.bufferedAmount }, key, 'guest')
  w.on('open', () => p.hello()); w.on('message', (d, bin) => { if (bin) p.take(d as Buffer) })
  w.on('unexpected-response', (q, r) => { if (r.statusCode === 423) busy(String(r.headers['x-who'] ?? ''), r.headers['x-full'] === '1'); p.emit('error', new Error(`Unexpected server response: ${r.statusCode}`)); q.destroy(); p.lost() })
  w.on('error', e => p.emit('error', e)); w.on('close', () => p.lost())
  return p
}

export interface RelayState { s: 'wait' | 'on' | 'no'; why?: string; old?: boolean; solo?: boolean; page?: boolean }
/** The station's end. Stays at the relay and waits for someone to come. */
export class RelayPost {
  private w?: WebSocket
  private t?: NodeJS.Timeout
  private pipes = new Map<number, Pipe>()
  /** the relay lets more than one in. One from before that has no numbers on what comes in. */
  private many = false
  private box: [number, Buffer][] | null = null
  private goes = 0
  private dead = false
  private heard = 0
  private tick: NodeJS.Timeout
  private ids: string[] = []
  private ack?: NodeJS.Timeout
  /** keyOf: '' is the owner, anything else a friend. knock: a friend tried while the owner is on. */
  constructor(private at: string, private pass: string, private o: { keyOf: (who: string) => string | undefined; join: (p: Pipe, who: string) => void; knock: (who: string) => void }, private tell: (s: RelayState) => void, private every = 20000) {
    this.tick = setInterval(() => { const w = this.w; if (w?.readyState !== 1) return; if (Date.now() - this.heard > this.every * 2.2) w.terminate(); else w.send('p') }, every)
    this.go()
  }
  /** Tells the relay which friends may come in. A relay from before that says nothing back. */
  allow(ids: string[]) {
    this.ids = ids
    const w = this.w
    if (w?.readyState !== 1) return
    w.send(`g:${ids.join(',')}`); clearTimeout(this.ack)
    this.ack = setTimeout(() => { if (this.w === w && w.readyState === 1) this.tell({ s: 'on', old: true }) }, 5000)
  }
  private go() {
    if (this.dead) return
    const w = this.w = dial(this.at, this.pass, 'station', { 'x-many': '1' })
    this.many = false
    let why = 'The relay does not answer. HamDesk keeps trying.', busy = false
    w.on('open', () => { this.goes = 0; this.heard = Date.now(); this.tell({ s: 'on' }); this.allow(this.ids) })
    w.on('error', e => { if (/\b403\b/.test(e.message)) why = 'This relay does not know this station. Paste its line again'; else { const x = relayWhy(e.message); busy = /response: (429|5)/.test(e.message); if (x) why = x } })
    w.on('message', (d, bin) => {
      this.heard = Date.now()
      if (bin) { const b = d as Buffer; if (!this.many) this.pipes.values().next().value?.take(b); else if (b.length > 4) this.pipes.get(b.readUInt32BE(0))?.take(b.subarray(4)); return }
      const t = d.toString()
      if (t === 'many') { this.many = true; return }
      if (t === 'page') { this.tell({ s: 'on', page: true }); return }
      if (t === 'g') { clearTimeout(this.ack); if (!this.many) this.tell({ s: 'on', solo: true }); return }
      if (t.startsWith('w:')) { this.o.knock(t.slice(2)); return }
      const m = t.match(/^([ox]):(\d+)(?::([\w-]{12}))?$/)
      if (!m) return
      const id = +m[2]
      if (m[1] === 'x') { this.drop(id); return }
      if (!this.many) this.drop()
      const who = m[3] ?? '', key = this.o.keyOf(who)
      if (!key) { w.send(`x:${m[2]}`); return }
      const p = new Pipe({ all: () => this.all(w), send: b => { if (this.box) this.box.push([id, b]); else this.ship(w, [[id, b]]) }, end: () => { if (w.readyState === 1) w.send(`x:${id}`); this.pipes.delete(id) }, full: () => w.bufferedAmount }, key, 'station', 60)
      this.pipes.set(id, p); p.hello(); this.o.join(p, who)
    })
    w.on('close', () => {
      this.drop(); clearTimeout(this.ack)
      if (this.dead || this.w !== w) return
      this.tell({ s: why.startsWith('This') ? 'no' : 'wait', why })
      this.t = setTimeout(() => this.go(), busy ? 30000 : Math.min(30000, 1000 * 2 ** Math.min(5, this.goes++)))
    })
  }
  /** Everyone's part goes out as one message, so more listeners don't use up more of the relay's day. */
  private all(w: WebSocket) {
    if (this.box) return
    const box: [number, Buffer][] = this.box = []
    try { for (const p of [...this.pipes.values()]) p.flush() } finally { this.box = null }
    this.ship(w, box)
  }
  private ship(w: WebSocket, l: [number, Buffer][]) {
    if (!l.length || w.readyState !== 1) return
    const num = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b }
    if (l.length === 1) { w.send(Buffer.concat([num(l[0][0]), l[0][1]])); return }
    w.send(Buffer.concat([num(0xffffffff), ...l.flatMap(([id, b]) => [num(id), num(b.length), b])]))
  }
  private drop(id?: number) { for (const [n, p] of [...this.pipes]) if (id === undefined || n === id) { this.pipes.delete(n); p.lost() } }
  close() { this.dead = true; clearTimeout(this.t); clearTimeout(this.ack); clearInterval(this.tick); const w = this.w; if (w?.readyState === 1) { w.close(); setTimeout(() => w.terminate(), 500).unref() } else w?.terminate(); this.drop() }
}
