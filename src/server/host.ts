import http from 'node:http'
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { WebSocketServer } from 'ws'
import type { Sock } from './relay.ts'
import { Line, RATE } from '../core/voice.ts'
import { PROTO, RX, TX, type HostState, type Snap } from '../core/station.ts'

export const proof = (key: string, who: 'guest' | 'station', a: string, b: string) => createHmac('sha256', key).update(`${who}|${a}|${b}`).digest('base64url')
export const sameText = (a: unknown, b: string) => { const x = Buffer.from(String(a ?? '')), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y) }

type Why = { ok: boolean; why?: string }
export interface HostTo {
  version: string
  snap: () => Snap
  /** may the other end transmit */
  send: () => boolean
  /** seconds one over may last */
  limit: () => number
  /** the calls a guest may make, by name */
  calls: Record<string, (...a: never[]) => unknown>
  /** why it may not send right now, or empty */
  no: (nr: number, how: 'ptt' | 'cw') => string
  ptt: (nr: number, on: boolean) => Why
  /** is the radio sending, or about to */
  busy: (nr: number) => boolean
  stop: (nr?: number) => void
  play: (nr: number, d: Buffer | null) => void
  state: (s: Partial<HostState>) => void
}
/** Events worth passing on, spots and logs stay home. */
export const PASS = new Set(['radio', 'panel', 'meter', 'seek', 'rotor', 'rotorLog', 'scope', 'tx'])
/** These put out power, so they need leave to send. */
const SENDS = new Set(['cw', 'tuneCw', 'paddle'])

/**
 * Lets one other HamDesk use this radio. Listens on this computer only, the other end comes in through a relay.
 * Anything the guest started sending stops when the guest goes quiet.
 */
export class Host {
  up = false
  guest = ''
  private srv = http.createServer((_q, s) => { s.writeHead(426).end() })
  private wss = new WebSocketServer({ noServer: true, maxPayload: 65536, perMessageDeflate: false })
  private who: Sock | null = null
  private heard = 0
  /** radio the guest is sending on */
  private on = 0
  private ptt = false
  private since = 0
  private tail?: NodeJS.Timeout
  private line = new Line()
  private end = 0
  private tick: NodeJS.Timeout
  private strangers = 0
  constructor(readonly port: number, private key: string, private to: HostTo, onErr: (e: string) => void, private o = { dead: 1000, gone: 8000, tail: 80, slow: 500 }) {
    this.srv.on('upgrade', (q, sk, head) => {
      // browsers always say where a page came from, HamDesk never does. Keeps web pages out.
      if (q.headers.origin || this.strangers >= 4) { sk.destroy(); return }
      this.wss.handleUpgrade(q, sk, head, w => this.join(w))
    })
    this.srv.on('error', e => { const why = (e as NodeJS.ErrnoException).code === 'EADDRINUSE' ? `Another program uses port ${port}, so nobody can connect to this station` : `Station: ${e.message}`; to.state({ up: false, why }); onErr(why) })
    this.srv.listen(port, '127.0.0.1', () => { this.up = true; to.state({ up: true, why: undefined }) })
    this.tick = setInterval(() => this.watch(), 100)
  }

  /** Someone at the door, from the port or from a relay. */
  join(w: Sock) {
    if (this.strangers >= 4) { w.terminate(); return }
    const mine = randomBytes(18).toString('base64url')
    let ok = false, asked = false
    this.strangers++
    const known = () => { if (!ok) this.strangers-- }
    const slow = setTimeout(() => { if (!ok) w.terminate() }, 20000)
    const no = (why: string) => setTimeout(() => { this.say(w, { k: 'no', why }); w.close() }, this.o.slow)
    w.on('error', () => {})
    w.on('close', () => { clearTimeout(slow); known(); ok = true; if (this.who === w) this.leave() })
    w.on('message', (d, bin) => {
      if (ok) { if (this.who !== w) return; this.heard = Date.now(); if (bin) this.sound(d as Buffer); else this.take(w, d.toString()); return }
      if (bin || asked) return
      asked = true
      let m: { k?: string; p?: number; n?: string; a?: string; name?: string }
      try { m = JSON.parse(d.toString()) } catch { w.terminate(); return }
      if (m?.k !== 'hi' || typeof m.n !== 'string' || m.n.length < 16) { w.terminate(); return }
      if (!this.key || !sameText(m.a, proof(this.key, 'guest', mine, m.n))) { no('The station code is wrong or out of date. Copy it again from the station.'); return }
      if (m.p !== PROTO) { no('The two computers run different versions of HamDesk. Update both.'); return }
      known(); ok = true
      // the newest one wins, the old link may be a dead one
      const old = this.who
      if (old) { this.halt('Someone else connected to the station'); this.who = null; this.say(old, { k: 'no', why: 'Another computer connected to the station.' }); old.close() }
      this.who = w; this.heard = Date.now(); this.guest = String(m.name || 'Another computer').slice(0, 60)
      this.say(w, { k: 'ok', a: proof(this.key, 'station', m.n, mine), snap: this.to.snap() })
      this.to.state({ guest: this.guest, since: Date.now() })
    })
    this.say(w, { k: 'hello', p: PROTO, v: this.to.version, n: mine })
  }
  private leave() { this.halt(''); this.who = null; this.guest = ''; this.to.state({ guest: '', since: 0 }) }

  private async take(w: Sock, t: string) {
    let m: { t?: number; i?: number; m?: string; a?: unknown[] }
    try { m = JSON.parse(t) } catch { return }
    if (typeof m?.t === 'number') { this.say(w, { t: m.t }); return }
    if (typeof m?.m !== 'string' || !Array.isArray(m.a)) return
    try {
      const v = await this.run(m.m, m.a)
      if (m.i) this.say(w, { r: m.i, v: v ?? null })
    } catch (e) { this.say(w, m.i ? { r: m.i, e: (e as Error).message } : { k: 'why', why: (e as Error).message }) }
  }
  private run(name: string, a: unknown[]): unknown {
    const nr = a[0] === 2 ? 2 : 1
    if (name === 'ptt') return this.key1(nr, a[1] === true)
    if (name === 'stop') { this.drop(); this.to.stop(a[0] === 1 || a[0] === 2 ? a[0] : undefined); return }
    if (!Object.hasOwn(this.to.calls, name)) throw new Error('The station does not know that one. Update HamDesk there.')
    if (SENDS.has(name) && !(name === 'tuneCw' && !a[1])) {
      const why = this.may() || this.to.no(nr, 'cw')
      if (why) { if (name === 'cw') return { ok: false, why }; throw new Error(why) }
      this.mine(nr)
      const p = Promise.resolve((this.to.calls[name] as (...x: unknown[]) => unknown)(...a))
      const over = () => { if (this.on === nr && !this.ptt && !this.to.busy(nr)) this.drop() }
      return p.finally(over)
    }
    return (this.to.calls[name] as (...x: unknown[]) => unknown)(...a)
  }
  /** is the guest the one who is sending */
  get sends() { return this.on > 0 }
  private may() { return this.to.send() ? '' : 'The station only lets you listen. Allow sending there first: Settings, Remote station.' }
  private mine(nr: number) { if (!this.on) this.since = Date.now(); this.on = nr }

  private key1(nr: number, on: boolean): Why {
    if (!on) {
      if (!this.ptt || this.tail) return { ok: true }
      // let the last words out first, they are still on their way to the sound card
      const left = Math.max(0, this.end - Date.now())
      this.tail = setTimeout(() => { const n = this.on; this.drop(); if (n) this.to.ptt(n, false) }, left ? left + this.o.tail : 0)
      return { ok: true }
    }
    if (this.ptt && this.tail && this.on === nr) { clearTimeout(this.tail); this.tail = undefined; return { ok: true } }
    if (this.ptt) return { ok: true }
    const why = this.may() || this.to.no(nr, 'ptt')
    if (why) return { ok: false, why }
    const r = this.to.ptt(nr, true)
    if (r.ok) { this.line.reset(); this.end = 0; this.mine(nr); this.ptt = true }
    return r
  }
  private sound(d: Buffer) {
    if (d[0] !== TX || !this.ptt || this.tail || d.length < 4) return
    // the same sum the sound card end does, so we know when the last block is out
    const n = (d.length - 2) >> 1, now = Date.now() / 1000, at = this.line.next(now, n / RATE)
    if (at !== null) this.end = (at + n / RATE) * 1000
    this.to.play(this.on, d.subarray(2, 2 + n * 2))
  }
  /** Forget about the guest's sending. Does not touch the radio. */
  private drop() { clearTimeout(this.tail); this.tail = undefined; if (this.ptt) this.to.play(this.on, null); this.ptt = false; this.on = 0; this.since = 0 }
  /** Stops what the guest was sending and tells it why. */
  private halt(why: string) {
    const nr = this.on
    if (!nr) return
    this.drop(); this.to.stop(nr)
    this.say(this.who, { k: 'halt', nr, why })
  }
  private watch() {
    const now = Date.now()
    if (this.who && now - this.heard > this.o.gone) { this.who.terminate(); return }
    if (!this.on) return
    if (now - this.heard > this.o.dead) this.halt('The link went quiet, so the station stopped sending')
    else if (now - this.since > this.to.limit() * 1000) this.halt(`The station stopped sending after ${this.to.limit()} seconds`)
  }
  /** Everything the hub tells its own window comes by here. */
  hear(k: string, v: unknown) {
    if (k === 'tx') {
      const x = v as { nr: number; on: boolean }
      if (!x.on && this.on === x.nr && !this.to.busy(x.nr)) { if (this.ptt) this.halt('Stopped at the station'); else this.drop() }
    }
    const w = this.who
    if (!w || !PASS.has(k) || ((k === 'scope' || k === 'meter') && w.bufferedAmount > 20000)) return
    if (w.later && (k === 'scope' || k === 'meter' || k === 'panel')) w.later(JSON.stringify({ e: k, v }))
    else this.say(w, { e: k, v })
  }
  /** Sound from the radio. Late blocks are worth nothing, so they are dropped when the link is full. */
  rx(d: Buffer) { const w = this.who; if (w?.readyState === 1 && d[0] === RX && w.bufferedAmount < 24000) w.send(d) }
  again() { this.say(this.who, { k: 'snap', snap: this.to.snap() }) }
  private say(w: Sock | null, m: object) { if (w?.readyState === 1) w.send(JSON.stringify(m)) }
  close() { clearInterval(this.tick); this.halt('The station closed'); const w = this.who; this.who = null; this.guest = ''; w?.close(); for (const c of this.wss.clients) if (c as Sock !== w) c.terminate(); setTimeout(() => w?.terminate(), 300).unref(); this.srv.close(); this.up = false }
}
