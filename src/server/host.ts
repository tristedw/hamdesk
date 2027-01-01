import http from 'node:http'
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { WebSocketServer } from 'ws'
import type { Sock } from './relay.ts'
import { Line, RATE } from '../core/voice.ts'
import { PROTO, RX, TX, type Crowd, type HostState, type Pal, type Snap, type TurnAsk } from '../core/station.ts'

export const proof = (key: string, who: 'guest' | 'station', a: string, b: string) => createHmac('sha256', key).update(`${who}|${a}|${b}`).digest('base64url')
export const sameText = (a: unknown, b: string) => { const x = Buffer.from(String(a ?? '')), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y) }

type Why = { ok: boolean; why?: string }
export interface HostTo {
  version: string
  snap: (pal?: Pal) => Snap
  /** may the other end transmit */
  send: () => boolean
  /** seconds one over may last */
  limit: () => number
  /** the calls a guest may make, by name */
  calls: Record<string, (...a: never[]) => unknown>
  /** what only the owner's own computer may ask for */
  own: Record<string, (...a: never[]) => unknown>
  /** a friend came while the owner is on */
  knock: (p: Pal) => void
  /** why it may not send right now, or empty */
  no: (nr: number, how: 'ptt' | 'cw') => string
  ptt: (nr: number, on: boolean) => Why
  /** is the radio sending, or about to */
  busy: (nr: number) => boolean
  stop: (nr?: number) => void
  play: (nr: number, d: Buffer | null) => void
  state: (s: Partial<HostState>) => void
  /** a friend came or went */
  seen: (id: string) => void
  /** minutes without doing anything until the radio is free for others, 0 is never */
  idle: () => number
  /** the SDR as it is, without changing what it shows */
  sdr: () => unknown
}
/** Events worth passing on, spots and logs stay home. */
export const PASS = new Set(['radio', 'panel', 'meter', 'seek', 'rotor', 'rotorLog', 'scope', 'tx', 'sdr', 'sdrState'])
/** Too much for a phone that does not draw it. */
const HEAVY = new Set(['scope', 'sdr', 'sdrState', 'rotorLog'])
/** The owner, on a computer or with their own phone. */
const boss = (l: Link) => !l.pal || !!l.pal.phone
/** These outlast a visit, so listening is not enough for them. */
const DEEP = new Set(['power', 'menuWrite', 'memWrite', 'sdrCfg', 'sdrLook', 'sdrFind', 'sdrHook', 'sdrLine'])
/** These put out power, so they need leave to send. */
const SENDS = new Set(['cw', 'tuneCw', 'paddle'])

/** These are fine without having the radio, and never take it. */
const CALM = new Set(['watch', 'sdrWatch'])
/** What a program sends by itself when it lets go or starts up. Nothing to complain about. */
const SOFT = new Set(['stop', 'speed', 'seekStop', 'antenna'])
/** Places for friends. The owner's own computers don't count. */
const MOST = 6

interface Link {
  id: number; w: Sock; /** not set for the owner */ pal?: Pal; /** which of the owner's computers */ me: string; name: string
  /** it knows about sharing. One from before that can only operate, alone. */
  many: boolean
  /** a phone, which has no use for the waterfall */
  lite: boolean
  /** wants no sound, to save data */
  deaf: boolean
  heard: number
  /** when it asked for the radio, and when it was told no */
  asks: number; no: number
}
/**
 * Lets other HamDesks use this radio. Listens on this computer only, the others come in through a relay.
 * One of them operates, the rest listen in. Anything the operator started sending stops when they go quiet.
 */
export class Host {
  up = false
  private srv = http.createServer((_q, s) => { s.writeHead(426).end() })
  private wss = new WebSocketServer({ noServer: true, maxPayload: 65536, perMessageDeflate: false })
  private links = new Set<Link>()
  /** who operates */
  private op: Link | null = null
  /** whose call is being answered right now, not set for the owner. Read it before waiting for anything. */
  asker?: Pal
  private ids = 0
  private last = 0
  private came = 0
  private warned = 0
  private since0 = 0
  /** the operator's link broke, so the radio waits a moment for them */
  private kept: { pal?: string; me: string; name: string; until: number } | null = null
  private view: { l: Link; at: number } | null = null
  private air = false
  /** radio the operator is sending on */
  private on = 0
  private ptt = false
  private since = 0
  private tail?: NodeJS.Timeout
  private line = new Line()
  private end = 0
  private tick: NodeJS.Timeout
  private strangers = 0
  constructor(readonly port: number, private key: string, private pals: Pal[], private to: HostTo, onErr: (e: string) => void, private o = { dead: 1000, gone: 8000, tail: 80, slow: 500, keep: 8000 }) {
    this.srv.on('upgrade', (q, sk, head) => {
      // browsers always say where a page came from, HamDesk never does. Keeps web pages out.
      if (q.headers.origin || this.strangers >= 4) { sk.destroy(); return }
      this.wss.handleUpgrade(q, sk, head, w => this.join(w))
    })
    this.srv.on('error', e => { const why = (e as NodeJS.ErrnoException).code === 'EADDRINUSE' ? `Another program uses port ${port}, so nobody can connect to this station` : `Station: ${e.message}`; to.state({ up: false, why }); onErr(why) })
    this.srv.listen(port, '127.0.0.1', () => { this.up = true; to.state({ up: true, why: undefined }) })
    this.tick = setInterval(() => this.watch(), 100)
  }
  /** name of the operator, empty when nobody does */
  get guest() { return this.op?.name ?? '' }
  /** the friend who operates, not set for the owner */
  get pal() { return this.op?.pal }
  has(id: string) { return [...this.links].some(l => l.pal?.id === id) }

  /** Friends changed. Whoever lost their place goes, the owner stays. */
  friends(l: Pal[]) {
    this.pals = l
    for (const x of [...this.links]) {
      if (!x.pal) continue
      const now = l.find(p => p.id === x.pal!.id && p.key === x.pal!.key && p.may !== 'off')
      if (!now) { this.out(x, 'The owner of the station ended your access.'); continue }
      x.pal = now; x.name = now.name
      if (now.may !== 'send' && this.on && x === this.op) this.halt('The station only lets you listen now')
    }
    this.again(); this.push()
  }
  private out(l: Link, why: string) { if (l === this.op) this.halt(why); this.say(l.w, { k: 'no', why }); this.gone(l, true); l.w.close() }
  /** Someone at the door, from the port or from a relay. The relay knows who: '' is the owner. */
  join(w: Sock, from?: string) {
    if (this.strangers >= 4) { w.terminate(); return }
    const mine = randomBytes(18).toString('base64url')
    let l: Link | null = null, asked = false, over = false
    this.strangers++
    const known = () => { if (!over) { over = true; this.strangers-- } }
    const slow = setTimeout(() => { if (!l) w.terminate() }, 20000)
    const no = (why: string) => setTimeout(() => { this.say(w, { k: 'no', why }); w.close() }, this.o.slow)
    w.on('error', () => {})
    w.on('close', () => { clearTimeout(slow); known(); if (l) this.gone(l) })
    w.on('message', (d, bin) => {
      if (l) { if (!this.links.has(l)) return; l.heard = Date.now(); if (bin) { if (l === this.op) this.sound(d as Buffer) } else this.take(l, d.toString()); return }
      if (bin || asked) return
      asked = true
      let m: { k?: string; p?: number; n?: string; a?: string; name?: string; take?: boolean; many?: boolean; me?: string; calm?: boolean; lite?: boolean; deaf?: boolean }
      try { m = JSON.parse(d.toString()) } catch { w.terminate(); return }
      if (m?.k !== 'hi' || typeof m.n !== 'string' || m.n.length < 16) { w.terminate(); return }
      const n = m.n, fits = (k: string) => !!k && sameText(m.a, proof(k, 'guest', mine, n)), pal = from === '' ? undefined : this.pals.find(p => p.may !== 'off' && (from === undefined || p.id === from) && fits(p.key)), key = pal?.key ?? this.key
      if (!pal && (from || !fits(this.key))) { no('The station code is wrong or out of date. Copy it again from the station.'); return }
      if (m.p !== PROTO) { no('The two computers run different versions of HamDesk. Update both.'); return }
      const many = m.many === true, me = String(m.me ?? '').slice(0, 20), old = [...this.links].find(x => (pal ? x.pal?.id === pal.id : !x.pal && x.me === me)), op = this.op === old ? null : this.op
      const keep = !op && pal && this.keeps(pal.id, me)
      if (!many && ((op && pal) || keep)) { if (op && !op.pal) this.to.knock(pal!); no('Someone is using the station right now. Update HamDesk to listen in, or wait until it is free.'); return }
      if (!many && op?.pal && m.take === false) { setTimeout(() => { this.say(w, { k: 'busy', who: op.pal!.id }); w.close() }, this.o.slow); return }
      if (!old && [...this.links].filter(x => !x.pal === !pal).length >= (pal ? MOST : 3)) { no('Too many people are at the station right now. HamDesk connects when there is room.'); return }
      known()
      const was = !!old && old === this.op
      l = { id: ++this.ids, w, pal, me, name: pal?.name ?? String(m.name || 'Another computer').slice(0, 60), many, lite: m.lite === true, deaf: m.deaf === true, heard: Date.now(), asks: 0, no: 0 }
      // for one person the newest link counts, the old one may be dead
      if (old) { const why = 'Another computer connected to the station.'; if (was) { this.halt(why); this.op = null } this.links.delete(old); this.say(old.w, { k: 'no', why }); old.w.close() }
      this.links.add(l); this.came = Date.now()
      // the owner's other computers from before sharing take over, as they always did
      const go = was || (op ? !pal && (!many || m.take === true) : !keep && m.calm !== true)
      if (go) this.pass(l, 'The owner took over the station.', true)
      w.slack = l === this.op ? 0 : 48000
      this.say(w, { k: 'ok', a: proof(key, 'station', n, mine), crowd: many ? this.crowd(l) : undefined, snap: this.to.snap(pal) })
      if (pal) this.to.seen(pal.id)
      this.push()
    })
    this.say(w, { k: 'hello', p: PROTO, v: this.to.version, n: mine })
  }
  private gone(l: Link, forGood = false) {
    if (!this.links.has(l)) return
    if (l === this.op) {
      this.halt(''); this.op = null
      if (!forGood && this.links.size > 1) this.kept = { pal: l.pal?.id, me: l.me, name: l.name, until: Date.now() + this.o.keep }
      this.to.state({ guest: '', pal: undefined, since: 0 })
    }
    this.links.delete(l); if (l.pal) this.to.seen(l.pal.id)
    if (!this.links.size) this.kept = null
    this.push()
  }

  // ---- who has the radio
  /** is it held for somebody else */
  private keeps(pal: string | undefined, me: string) { const k = this.kept; return !!k && k.until > Date.now() && !(k.pal === pal && (pal || k.me === me)) }
  private called(l: Link) { return boss(l) ? 'The owner' : l.name }
  /** Puts someone else in charge, or nobody. Nobody has to connect again. */
  private pass(to: Link | null, why: string, quiet = false) {
    const was = this.op
    if (was === to) return
    if (was) { this.halt(why); for (const nr of [1, 2]) void (this.to.calls.seekStop as ((nr: number) => unknown) | undefined)?.(nr) }
    this.op = to; this.kept = null; this.last = Date.now(); this.warned = 0; this.since0 = to ? Date.now() : 0
    if (to) { to.asks = 0; to.w.slack = 0 }
    if (was) {
      was.w.slack = 48000
      if (was.many) { if (why) this.say(was.w, { k: 'say', why }) } else { this.links.delete(was); this.say(was.w, { k: 'no', why }); was.w.close() }
    }
    this.to.state({ guest: this.guest, pal: to?.pal?.id, since: this.since0 })
    if (to && !quiet) this.say(to.w, { k: 'say', why: 'You have control now' })
    this.push()
  }
  private next() { return [...this.links].filter(l => l.asks && l !== this.op).sort((a, b) => a.asks - b.asks)[0] ?? null }
  private turn(l: Link, q: TurnAsk) {
    const op = this.op, mine = op === l, other = () => { const x = [...this.links].find(x => x.id === (q as { id?: number }).id); if (!mine) throw new Error('Only the one operating can do that'); if (!x || x === l) throw new Error('They are not here any more'); return x }
    if (q?.do === 'ask' || q?.do === 'take') {
      if (mine) return
      if (!op && (boss(l) || !this.keeps(l.pal?.id, l.me))) { this.pass(l, ''); return }
      if (boss(l) && q.do === 'take') { this.pass(l, 'The owner took over the station.'); return }
      if (q.do === 'take') throw new Error(op ? `${this.called(op)} is operating. Ask for control instead.` : 'The one operating just dropped out. Their place is kept for a few seconds.')
      if (Date.now() - l.no < 60000) throw new Error('They said not now. Ask again in a minute.')
      l.asks ||= Date.now()
      if (op && !op.many) this.note(`${this.called(l)} would like to use the radio. Disconnect from the station to let them on.`)
    } else if (q?.do === 'cancel') l.asks = 0
    else if (q?.do === 'give') { const x = other(); this.pass(x, `${this.called(x)} has control now`); return }
    else if (q?.do === 'no') { const x = other(); if (x.asks) { x.asks = 0; x.no = Date.now(); this.say(x.w, { k: 'say', why: `${this.called(l)}: not now` }) } this.act() }
    else if (q?.do === 'free') { if (mine) this.pass(this.next(), 'You only listen now'); return }
    else if (q?.do === 'stay') { if (mine) this.act() }
    else throw new Error('The station does not know that one. Update HamDesk there.')
    this.push()
  }
  /** The operator did something. */
  private act() { this.last = Date.now(); if (this.warned) { this.warned = 0; this.push() } }
  private crowd(l: Link): Crowd {
    return { me: l.id, op: this.op?.id ?? 0, tx: this.air, soon: !!this.warned, list: [...this.links].map(x => ({ id: x.id, name: boss(x) && !boss(l) ? 'The owner' : x.name, owner: boss(x), asks: !!x.asks })) }
  }
  private told = ''
  private push() {
    for (const l of this.links) if (l.many) this.say(l.w, { k: 'crowd', crowd: this.crowd(l) })
    const also = [...this.links].filter(l => l !== this.op).map(l => l.name), t = JSON.stringify(also)
    if (t !== this.told) { this.told = t; this.to.state({ also }) }
  }

  private async take(l: Link, t: string) {
    const w = l.w
    let m: { t?: number; i?: number; m?: string; a?: unknown[] }
    try { m = JSON.parse(t) } catch { return }
    if (typeof m?.t === 'number') { const x = JSON.stringify({ t: m.t }); if (w.later && l !== this.op) w.later(x); else w.send(x); return }
    if (typeof m?.m !== 'string' || !Array.isArray(m.a)) return
    try {
      const v = await this.run(l, m.m, m.a)
      if (m.i) this.say(w, { r: m.i, v: v ?? null })
    } catch (e) { this.say(w, m.i ? { r: m.i, e: (e as Error).message } : { k: 'why', why: (e as Error).message }) }
  }
  private run(l: Link, name: string, a: unknown[]): unknown {
    const nr = a[0] === 2 ? 2 : 1
    this.asker = l.pal
    if (name === 'sound') { l.deaf = a[0] === false; return }
    if (name === 'turn') return this.turn(l, a[0] as TurnAsk)
    if (Object.hasOwn(this.to.own, name)) { if (l.pal) throw new Error('Only the owner of the station can do that'); return (this.to.own[name] as (...x: unknown[]) => unknown)(...a) }
    if (l.pal && l.pal.may !== 'send' && DEEP.has(name)) throw new Error('The owner of the station only lets you listen')
    if (name !== 'ptt' && name !== 'stop' && !Object.hasOwn(this.to.calls, name)) throw new Error('The station does not know that one. Update HamDesk there.')
    if (name === 'sdrWatch') {
      // there is one picture, the operator picks what it shows
      const now = Date.now(), v = this.view
      if (l !== this.op && v && v.l !== l && this.links.has(v.l) && now - v.at < 10000) return this.to.sdr()
      this.view = { l, at: now }
    }
    if (l !== this.op && !CALM.has(name) && !(name === 'sdrCfg' && !a.length)) {
      if (SOFT.has(name) || ((name === 'ptt' || name === 'tuneCw') && !a[1])) return { ok: true }
      if (this.op) throw new Error(`${this.called(this.op)} is operating. Ask for control first.`)
      if (l.pal && this.keeps(l.pal.id, l.me)) throw new Error('The one operating just dropped out. Their place is kept for a few seconds.')
      // nobody operates, so whoever touches it first does
      this.pass(l, '')
    }
    if (l === this.op && !CALM.has(name)) this.act()
    if (name === 'ptt') return this.key1(nr, a[1] === true)
    if (name === 'stop') { this.drop(); this.to.stop(a[0] === 1 || a[0] === 2 ? a[0] : undefined); return }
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
  /** is the operator the one who is sending */
  get sends() { return this.on > 0 }
  /** Why whoever is on may not send, or empty. */
  may() { return !this.to.send() ? 'The station only lets you listen. Allow sending there first: Settings, Remote station.' : this.pal && this.pal.may !== 'send' ? 'The owner of the station only lets you listen' : '' }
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
    this.say(this.op?.w, { k: 'halt', nr, why })
  }
  private watch() {
    const now = Date.now(), op = this.op
    for (const l of [...this.links]) if (now - l.heard > this.o.gone) l.w.terminate()
    if (this.kept && now > this.kept.until) this.kept = null
    if (!op && !this.kept) { const n = this.next(); if (n) this.pass(n, '') }
    const air = this.on > 0 || this.to.busy(1) || this.to.busy(2), ms = this.to.idle() * 60000
    if (air !== this.air) { this.air = air; this.push() }
    if (op) {
      const n = ms ? this.next() : null, rest = Math.min(60000, ms / 2)
      if (air) this.act()
      // asked, and nobody there to answer
      else if (n && now - Math.max(n.asks, this.last) > rest) this.pass(n, `${this.called(n)} asked for control and got no answer, so they have it now`)
      // alone, nobody needs the radio
      else if (!ms || this.links.size < 2) { if (this.warned) this.act() }
      else if (!this.warned) { if (now - this.last > ms - rest) { this.warned = now; this.push() } }
      else if (now - this.warned > rest) this.pass(this.next(), 'You did nothing for a while, so you only listen now. Touch the radio to take it back if it is free.')
    }
    if (!this.on || !this.op) return
    if (now - this.op.heard > this.o.dead) this.halt('The link went quiet, so the station stopped sending')
    else if (now - this.since > this.to.limit() * 1000) this.halt(`The station stopped sending after ${this.to.limit()} seconds`)
  }
  /** Everything the hub tells its own window comes by here. */
  hear(k: string, v: unknown) {
    if (k === 'tx') {
      const x = v as { nr: number; on: boolean }
      if (!x.on && this.on === x.nr && !this.to.busy(x.nr)) { if (this.ptt) this.halt('Stopped at the station'); else this.drop() }
    }
    if (!this.links.size || !PASS.has(k)) return
    const j = JSON.stringify({ e: k, v }), soon = k === 'scope' || k === 'meter' || k === 'panel' || k === 'sdr'
    for (const l of this.links) {
      const w = l.w, room = l === this.op ? 1 : 0.5
      if (l.lite && HEAVY.has(k)) continue
      if (w.readyState !== 1 || ((k === 'scope' || k === 'meter') && w.bufferedAmount > 20000 * room) || (k === 'sdr' && w.bufferedAmount > 12000 * room)) continue
      if (w.later && soon) w.later(j); else w.send(j)
    }
  }
  /** Sound from the radio. Late blocks are worth nothing, so they are dropped when the link is full. Who listens in needs none while the radio sends. */
  rx(d: Buffer) { if (d[0] === RX) for (const l of this.links) if (!l.deaf && l.w.readyState === 1 && (l === this.op || !this.air) && l.w.bufferedAmount < (l === this.op ? 24000 : 14000)) l.w.send(d) }
  knock(p: Pal) { this.to.knock(p) }
  /** Someone is here and did something in the last while, or just came. */
  busy(ms: number) { return this.on > 0 || (this.links.size > 0 && Date.now() - Math.max(this.last, this.came) < ms) }
  /** A line for everyone who is here. */
  all(why: string) { for (const l of this.links) this.say(l.w, { k: l.many ? 'say' : 'why', why }) }
  /** A line for whoever operates. */
  note(why: string) { this.say(this.op?.w, { k: 'why', why }) }
  again() { for (const l of this.links) this.say(l.w, { k: 'snap', snap: this.to.snap(l.pal) }) }
  private say(w: Sock | undefined, m: object) { if (w?.readyState === 1) w.send(JSON.stringify(m)) }
  close() { clearInterval(this.tick); this.halt('The station closed'); const all = [...this.links].map(l => l.w); this.links.clear(); this.op = null; for (const w of all) w.close(); for (const c of this.wss.clients) if (!all.includes(c as Sock)) c.terminate(); setTimeout(() => all.forEach(w => w.terminate()), 300).unref(); this.srv.close(); this.up = false }
}
