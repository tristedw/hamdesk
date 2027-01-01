import { PROTO, RX, type Crowd, type Snap } from '../core/station.ts'

// The phone's way to a station. Speaks the same as src/server/relay.ts and far.ts, with what a browser has.
const enc = new TextEncoder(), dec = new TextDecoder(), SALT = 16
type Bytes = Uint8Array<ArrayBuffer>
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const rand = (n: number) => crypto.getRandomValues(new Uint8Array(n))
async function proof(key: string, who: string, a: string, b: string) {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return b64(new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(`${who}|${a}|${b}`))))
}
export interface LinkTo {
  state: (s: { s: 'wait' | 'on' | 'no'; why?: string }) => void
  snap: (x: Snap) => void
  crowd: (c: Crowd | undefined) => void
  ev: (k: string, v: unknown) => void
  say: (why: string, bad: boolean) => void
  halt: (why: string) => void
  rx: (d: Int16Array) => void
  ms: (n: number) => void
}
export interface LinkOpt { url: string; key: string; pass: string; me: string; version: string; deaf: () => boolean; make?: (url: string, p: string[]) => WebSocket }

const WHY: Record<number, [string, boolean]> = {
  4403: ['This code does not work any more. Make a new one on the computer: Settings, Remote station, On a phone.', true],
  4404: ['HamDesk at the station is not online. This page keeps trying.', false],
  4423: ['Too many people are at the station right now. This page keeps trying.', false],
  4429: ["The relay's free requests for today are used up. They start again at midnight UTC.", false],
  4409: ['This code was just opened somewhere else. Each phone needs a code of its own.', true],
}
export class Link {
  up = false
  /** we have the radio */
  hands = false
  private w?: WebSocket
  private t?: ReturnType<typeof setTimeout>
  private goes = 0
  private heard = 0
  private calm = false
  private n = 0
  private wait = new Map<number, { ok: (v: unknown) => void; no: (e: Error) => void; t?: ReturnType<typeof setTimeout> }>()
  private put: (d: string) => void = () => {}
  private over = false
  constructor(private o: LinkOpt, private to: LinkTo) { this.dial() }
  /** ms since the station last said something */
  get quiet() { return performance.now() - this.heard }

  private dial() {
    clearTimeout(this.t)
    if (this.over) return
    const { key } = this.o, w = this.w = (this.o.make ?? ((u, p) => new WebSocket(u, p)))(this.o.url, ['hamdesk', this.o.pass, this.o.me])
    w.binaryType = 'arraybuffer'
    const salt = rand(SALT), mine = b64(rand(18))
    let inn: CryptoKey | undefined, out: CryptoKey | undefined, nIn = 0, nOut = 0, got = 0, theirs = '', final = '', line = Promise.resolve(), sends = Promise.resolve(), q: Bytes[] = [], tick: ReturnType<typeof setInterval> | undefined, ended = false
    const iv = (n: number) => { const b = new Uint8Array(12), v = new DataView(b.buffer); v.setUint16(6, Math.floor(n / 2 ** 32)); v.setUint32(8, n); return b }
    const six = (b: Uint8Array, n: number) => { const v = new DataView(b.buffer, b.byteOffset); v.setUint16(0, Math.floor(n / 2 ** 32)); v.setUint32(2, n) }
    const bad = (why = '') => { if (why) final = why; w.close(); end(0) }
    const flush = () => {
      if (!out || !q.length || w.readyState !== 1) return
      const size = q.reduce((a, b) => a + b.length, 6), p = new Uint8Array(size), n = nOut++, k = out
      six(p, got); let i = 6; for (const b of q) { p.set(b, i); i += b.length } q = []
      // one after the other, the far end counts them
      sends = sends.then(async () => { const x = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv(n) }, k, p); if (w.readyState === 1) w.send(x) })
    }
    const put = (d: string) => {
      const t = enc.encode(d), b = new Uint8Array(t.length + 4)
      new DataView(b.buffer).setUint32(0, t.length); b.set(t, 4); q.push(b)
      if (q.length === 1) queueMicrotask(flush)
    }
    const end = (code: number) => {
      if (ended) return
      ended = true; clearInterval(tick); clearTimeout(slow)
      if (this.w !== w || this.over) return
      const was = this.up, [why, stop] = final ? [final, true] : WHY[code] ?? [was ? 'Lost the link. Connecting again.' : navigator.onLine === false ? 'This phone has no internet.' : 'The station does not answer. This page keeps trying.', false]
      if (was) this.calm = !this.hands
      this.up = this.hands = false; this.put = () => {}; this.w = undefined
      for (const x of this.wait.values()) { clearTimeout(x.t); x.no(new Error('Lost the link to the station')) }
      this.wait.clear()
      this.to.crowd(undefined); this.to.state({ s: stop ? 'no' : 'wait', why })
      this.goes = was ? 0 : this.goes + 1
      if (!stop) this.t = setTimeout(() => this.dial(), was ? 400 : code === 4429 ? 30000 : Math.min(8000, 1000 + 700 * this.goes))
    }
    const slow = setTimeout(() => { if (!this.up) bad() }, 15000)
    const block = async (d: Bytes) => {
      if (ended) return
      if (!inn) {
        if (d.length !== SALT) return bad()
        const s = new Uint8Array(SALT * 2); s.set(d); s.set(salt, SALT)
        const base = await crypto.subtle.importKey('raw', enc.encode(key), 'HKDF', false, ['deriveKey']), k = (who: string, use: 'encrypt' | 'decrypt') => crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: s, info: enc.encode(`hamdesk relay ${who}`) }, base, { name: 'AES-GCM', length: 256 }, false, [use])
        inn = await k('station', 'decrypt'); out = await k('guest', 'encrypt'); flush(); return
      }
      let p: Bytes
      try { p = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv(nIn++) }, inn, d)) } catch { return bad(nIn === 1 ? WHY[4403][0] : '') }
      got += d.length
      for (let i = 6; i + 4 <= p.length && !ended;) { const n = (p[i + 1] << 16) | (p[i + 2] << 8) | p[i + 3]; await msg(p.slice(i + 4, i + 4 + n), p[i] === 1); i += 4 + n }
    }
    const msg = async (d: Bytes, bin: boolean) => {
      if (bin && d[0] === RX) { if (this.up) this.to.rx(new Int16Array(d.buffer, 2, (d.length - 2) >> 1)); return }
      let m: { k?: string; n?: string; a?: string; why?: string; snap?: Snap; t?: number; r?: number; v?: unknown; e?: string; crowd?: Crowd }
      try { m = JSON.parse(dec.decode(d)) } catch { return }
      if (m.k === 'hello' && !theirs) { theirs = String(m.n); put(JSON.stringify({ k: 'hi', p: PROTO, v: this.o.version, name: 'Phone', many: true, me: this.o.me, take: false, calm: this.calm, lite: true, deaf: this.o.deaf(), n: mine, a: await proof(key, 'guest', theirs, mine) })) }
      else if (m.k === 'no') final = m.why ?? 'The station said no.'
      else if (m.k === 'ok' && !this.up) {
        if (m.a !== await proof(key, 'station', mine, theirs)) return bad('Something else answers there, not your station.')
        if (ended) return
        this.up = true; this.goes = 0; this.put = put; clearTimeout(slow)
        this.crowd(m.crowd); this.to.snap(m.snap!); this.to.state({ s: 'on' })
        // the station stops sending when this goes quiet
        let n = 0
        tick = setInterval(() => { if (this.quiet > 6000) { bad(); return } if (this.hands || ++n % 5 === 0) put(JSON.stringify({ t: Date.now() })) }, 200)
      } else if (!this.up) return
      else if (m.t) this.to.ms(Date.now() - m.t)
      else if (m.r) { const x = this.wait.get(m.r); this.wait.delete(m.r); clearTimeout(x?.t); if (m.e !== undefined) x?.no(new Error(m.e)); else x?.ok(m.v) }
      else if (m.k === 'snap') this.to.snap(m.snap!)
      else if (m.k === 'crowd') this.crowd(m.crowd)
      else if (m.k === 'say') this.to.say(m.why ?? '', false)
      else if (m.k === 'why') this.to.say(m.why ?? '', true)
      else if (m.k === 'halt') this.to.halt(m.why ?? '')
      else if (typeof m.e === 'string') this.to.ev(m.e, m.v)
    }
    w.onopen = () => { this.heard = performance.now(); w.send(salt) }
    w.onmessage = e => { this.heard = performance.now(); if (typeof e.data !== 'string') { const d = new Uint8Array(e.data as ArrayBuffer); line = line.then(() => block(d)).catch(() => bad()) } }
    // what came last may say why, so read it first
    w.onclose = e => { line = line.then(() => end(e.code)) }
  }
  private crowd(c?: Crowd) { this.hands = !c || c.op === c.me; this.to.crowd(c) }
  call<T = unknown>(name: string, a: unknown[], ms = 10000): Promise<T> {
    if (!this.up) return Promise.reject(new Error('Not connected to the station'))
    const i = ++this.n
    return new Promise<T>((ok, no) => {
      this.wait.set(i, { ok: ok as (v: unknown) => void, no, t: ms ? setTimeout(() => { this.wait.delete(i); no(new Error('The station did not answer')) }, ms) : undefined })
      this.put(JSON.stringify({ i, m: name, a }))
    })
  }
  /** Same, when nobody waits for the answer. A failure comes back as a line to show. */
  tell(name: string, ...a: unknown[]) { if (this.up) this.put(JSON.stringify({ m: name, a })) }
  /** Back from the pocket: don't wait for the next try. */
  wake() { if (this.over) return; if (!this.w) this.dial(); else if (this.up && this.quiet > 2500) { const w = this.w; w.close(); w.onclose?.({ code: 0 } as CloseEvent) } }
  close() { this.over = true; clearTimeout(this.t); this.w?.close(); this.w = undefined; this.up = this.hands = false }
}
