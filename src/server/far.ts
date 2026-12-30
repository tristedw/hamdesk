import { EventEmitter } from 'node:events'
import { randomBytes } from 'node:crypto'
import WebSocket from 'ws'
import type { KeyerCfg, RigCfg, RotorCfg } from '../core/settings.ts'
import type { MemCh, PanelState } from '../core/control.ts'
import type { RadioState } from '../core/types.ts'
import type { RotorAct } from '../core/rotor.ts'
import { PROTO, RX, TX, type Crowd, type El, type FarState, type Snap } from '../core/station.ts'
import { proof, sameText } from './host.ts'
import { isOwn, relayWhy, viaRelay, type Sock } from './relay.ts'
import { Keyer } from './keyer.ts'
import { Rig, type Scope } from './rig.ts'
import { Rotor } from './rotor/base.ts'

type Ev = { state: [FarState]; snap: [Snap]; ev: [string, unknown]; halt: [number, string]; why: [string]; say: [string]; rx: [Buffer] }
/** Our end of the link to a station. Keeps trying until it is closed. */
export class Far extends EventEmitter<Ev> {
  s: FarState = { s: 'wait' }
  private shown = 0
  snap: Snap | null = null
  private w?: Sock
  private t?: NodeJS.Timeout
  private tick?: NodeJS.Timeout
  private n = 0
  private wait = new Map<number, { ok: (v: unknown) => void; no: (e: Error) => void; t?: NodeJS.Timeout }>()
  private heard = 0
  private goes = 0
  private dead = false
  /** push off a friend who is on. Stays that way, so a hiccup does not hand the radio back. */
  private take = false
  /** we only listened when the link broke, so don't grab the radio on the way back */
  private calm = false
  constructor(private o: { /** which computer this is, stays the same while it runs */ me?: string; /** tried first */ relay?: { at: string; pass: string }; /** addresses to try after that */ hosts: string[]; port: number; key: string; name: string; version: string; /** name of a friend at the station */ pal?: (id: string) => string }) { super(); this.setMaxListeners(30); setImmediate(() => this.dial()) }
  get up() { return this.s.s === 'on' }
  /** we operate. A station from before sharing has room for one, so that is us. */
  get hands() { const c = this.s.crowd; return this.up && (!c || c.op === c.me) }
  /** why we can not touch the radio right now, or empty */
  no() { const c = this.up && this.s.crowd, o = c && c.op && c.op !== c.me ? c.list.find(x => x.id === c.op) : null; return o ? `${o.name} is operating. Ask for control first.` : '' }
  takeOver() { this.take = true; clearTimeout(this.t); if (!this.w) this.dial() }
  private tell(s: FarState) { this.s = s; this.emit('state', s) }

  private dial() {
    if (this.dead) return
    // someone's own tunnel can take many seconds to open its far side
    const r = this.o.relay, ways = this.o.hosts.length + (r ? 1 : 0), at = this.goes % ways, far = r && at === 0, host = far ? '' : this.o.hosts[at - (r ? 1 : 0)], own = !far && isOwn(host)
    const w: Sock = this.w = far ? viaRelay(r.at, r.pass, this.o.key, this.take, (x, full) => { if (full) { say = 'Too many people are at the station right now. HamDesk connects when there is room.'; busy = true } else used(x) }, this.o.me) : new WebSocket(`ws://${host.includes(':') ? `[${host}]` : host}:${this.o.port}`, { handshakeTimeout: own ? 20000 : 6000, perMessageDeflate: false, maxPayload: 4 << 20 }), mine = randomBytes(18).toString('base64url')
    let theirs = '', final = '', say = '', busy = false, inUse: string | undefined
    const used = (x: string) => { inUse = this.o.pal?.(x) || (x ? 'a friend' : ''); say = inUse ? `${inUse === 'a friend' ? 'A friend' : inUse} is using your station.` : 'Someone is using the station right now. HamDesk connects when it is free.'; busy = true }
    const slow = setTimeout(() => { if (!this.up) w.terminate() }, far ? 15000 : 40000)
    w.on('error', e => {
      if (far && /\b423\b/.test(e.message)) return
      if (far) { say = /\b404\b/.test(e.message) ? 'HamDesk at the station is not online. This one keeps trying.' : relayWhy(e.message) || 'The relay does not answer. HamDesk keeps trying.'; busy = /response: (429|5)/.test(e.message); if (e.message === 'wrong code' || /\b403\b/.test(e.message)) final = 'The station code is wrong or no longer works. Get a new one from the station.' }
    })
    w.on('close', () => {
      clearTimeout(slow)
      if (this.w !== w || this.dead) return
      clearInterval(this.tick); this.w = undefined
      const was = this.up
      if (was) this.calm = !!this.s.crowd && !this.hands
      for (const x of this.wait.values()) { clearTimeout(x.t); x.no(new Error('Lost the link to the station')) }
      this.wait.clear()
      this.tell(final ? { s: 'no', why: final } : { s: 'wait', busy: inUse || undefined, why: say || (was ? 'Lost the link to the station. Connecting again.' : r && !far && this.s.why ? this.s.why : 'The station does not answer. HamDesk keeps trying.') })
      // a wrong code will not fix itself soon
      this.t = setTimeout(() => this.dial(), final && ways === 1 ? 15000 : was ? 500 : at + 1 < ways ? 300 : busy ? 30000 : Math.min(8000, 1500 + 500 * this.goes))
      this.goes = was ? 0 : this.goes + 1
    })
    w.on('message', (d, bin) => {
      this.heard = Date.now()
      if (bin) { if (this.up && (d as Buffer)[0] === RX) this.emit('rx', d as Buffer); return }
      let m: { k?: string; p?: number; n?: string; a?: string; who?: string; why?: string; snap?: Snap; nr?: number; t?: number; r?: number; v?: unknown; e?: string; crowd?: Crowd }
      try { m = JSON.parse(d.toString()) } catch { return }
      if (m.k === 'hello' && !theirs) { theirs = String(m.n); w.send(JSON.stringify({ k: 'hi', p: PROTO, v: this.o.version, name: this.o.name, take: this.take, many: true, me: this.o.me, calm: this.calm, n: mine, a: proof(this.o.key, 'guest', theirs, mine) })) }
      else if (m.k === 'busy') used(m.who ?? '')
      else if (m.k === 'no') final = m.why ?? 'The station said no.'
      else if (m.k === 'ok') {
        if (!sameText(m.a, proof(this.o.key, 'station', mine, theirs))) { final = 'Something else answers on that port, not your station.'; w.terminate(); return }
        this.goes = 0; this.snap = m.snap!
        this.tell({ s: 'on', call: m.snap!.call, send: m.snap!.send, owner: m.snap!.owner, by: far ? 'relay' : 'direct', crowd: m.crowd })
        if (m.crowd) this.take = false
        this.emit('snap', m.snap!)
        // often enough that the station can stop sending quickly when we vanish
        let n = 0
        this.tick = setInterval(() => { if (Date.now() - this.heard > 6000) { w.terminate(); return } if (this.hands || ++n % 5 === 0) w.send(JSON.stringify({ t: Date.now() })) }, 200)
      } else if (!this.up) return
      else if (m.t) { const ms = Date.now() - m.t, o = this.s.ms ?? ms, v = Math.round(o + (ms - o) * 0.1); if (v !== this.s.ms) { this.s = { ...this.s, ms: v }; if (Date.now() - this.shown > 2000) { this.shown = Date.now(); this.emit('state', this.s) } } }
      else if (m.r) { const x = this.wait.get(m.r); this.wait.delete(m.r); clearTimeout(x?.t); if (m.e !== undefined) x?.no(new Error(m.e)); else x?.ok(m.v) }
      else if (m.k === 'snap') { this.snap = m.snap!; this.tell({ ...this.s, call: m.snap!.call, send: m.snap!.send }); this.emit('snap', m.snap!) }
      else if (m.k === 'crowd' && m.crowd) this.tell({ ...this.s, crowd: m.crowd })
      else if (m.k === 'say') this.emit('say', m.why ?? '')
      else if (m.k === 'halt') this.emit('halt', m.nr ?? 1, m.why ?? '')
      else if (m.k === 'why') this.emit('why', m.why ?? '')
      else if (typeof m.e === 'string') this.emit('ev', m.e, m.v)
    })
  }
  /** Asks the station to do something. ms 0 waits as long as it takes. */
  call<T = unknown>(name: string, a: unknown[], ms = 10000): Promise<T> {
    if (!this.up || this.w?.readyState !== 1) return Promise.reject(new Error('Not connected to the station'))
    const i = ++this.n
    return new Promise<T>((ok, no) => {
      this.wait.set(i, { ok: ok as (v: unknown) => void, no, t: ms ? setTimeout(() => { this.wait.delete(i); no(new Error('The station did not answer')) }, ms) : undefined })
      this.w!.send(JSON.stringify({ i, m: name, a }))
    })
  }
  /** Same, for things where only a failure is news. */
  tellIt(name: string, ...a: unknown[]) { this.call(name, a).catch(e => { if (this.up) this.emit('why', (e as Error).message) }) }
  /** Sound for the radio, already with its two byte head. */
  tx(d: Buffer) { if (this.up && d[0] === TX && this.w!.bufferedAmount < 32000) this.w!.send(d) }
  close() {
    this.dead = true; clearTimeout(this.t); clearInterval(this.tick)
    for (const x of this.wait.values()) { clearTimeout(x.t); x.no(new Error('The link was closed')) }
    this.wait.clear(); this.removeAllListeners()
    const w = this.w
    this.w = undefined
    if (w?.readyState === 1) { if (this.hands && this.s.crowd) w.send(JSON.stringify({ m: 'turn', a: [{ do: 'free' }] })); w.close(); setTimeout(() => w.terminate(), 500).unref() } else w?.terminate()
  }
}

/** The station's radio, looking like one of our own. */
export class FarRig extends Rig {
  hasCw = true
  onNo?: (why: string) => void
  private p?: PanelState
  private real?: RadioState
  private late?: NodeJS.Timeout
  private subs: (() => void)[] = []
  constructor(nr: number, c: RigCfg, private far: Far) {
    super(nr, c)
    this.s.error = 'Not connected to the station'
    const on = <K extends keyof Ev>(k: K, f: (...a: Ev[K]) => void) => { far.on(k, f as never); this.subs.push(() => far.off(k, f as never)) }
    on('snap', () => this.fill()); on('state', s => { if (s.s !== 'on') { this.s = { ...this.s, connected: false, ptt: false, error: s.why ?? 'Not connected to the station' }; this.real = undefined; this.push() } })
    on('ev', (k, v) => {
      const x = v as { nr: number }
      if (x?.nr !== nr) return
      if (k === 'radio') this.got(v as RadioState)
      else if (k === 'panel') this.gotPanel(v as PanelState)
      else if (k === 'meter') { const { nr: _n, ...m } = v as { nr: number }; this.emit('meter', m) }
      else if (k === 'scope') { const { nr: _n, ...m } = v as Scope & { nr: number }; this.emit('scope', m) }
    })
    if (far.snap && far.up) this.fill()
  }
  private fill() { const x = this.far.snap!; const r = x.radios[this.nr - 1], p = x.panels[this.nr - 1]; if (r) this.got(r); if (p) this.gotPanel(p) }
  /** What we just set is ahead of what the station says, so its older news waits a moment. */
  private got(r: RadioState) {
    const left = this.hold - Date.now()
    if (left > 0 && r.connected) { this.real = r; this.late ??= setTimeout(() => { this.late = undefined; if (this.real) this.got(this.real) }, left + 5); return }
    this.real = undefined
    this.s = { ...r, nr: this.nr, auto: this.s.auto }; this.push()
  }
  private gotPanel(p: PanelState) { this.p = p; this.vals = { ...p.vals }; Object.assign(this, { hasMem: p.mem, hasMenu: p.menu }); this.emit('panel') }
  /** Someone else operates, so say that and leave everything as it is. */
  private shut() { const why = this.far.no(); if (why) this.onNo?.(why); return !!why }
  private set1(p: Partial<RadioState>, name: string, ...a: unknown[]) { if (this.shut()) return; this.hold = Date.now() + 350 + Math.min(1000, 2 * (this.far.s.ms ?? 100)); this.s = { ...this.s, ...p }; this.push(); this.far.tellIt(name, this.nr, ...a) }
  spec() { return this.p?.spec ?? [] }
  ctl(id: string) { return this.spec().find(c => c.id === id) as ReturnType<Rig['ctl']> }
  setCtl(id: string, v: number) { if (!this.ctl(id) || !Number.isFinite(v) || this.shut()) return false; this.vals[id] = v; this.emit('panel'); this.far.tellIt('ctl', this.nr, id, v); return true }
  doCtl(id: string) { if (!this.ctl(id) || this.shut()) return false; this.far.call<{ ok: boolean; why?: string }>('ctlDo', [this.nr, id]).then(r => { if (!r.ok && r.why) this.onNo?.(r.why) }).catch(e => this.onNo?.((e as Error).message)); return true }
  watch() { if (this.far.up) this.far.call('watch', [this.nr]).catch(() => {}) }
  setFreq(v: 'A' | 'B', hz: number) { this.set1(v === 'A' ? { freqA: hz } : { freqB: hz }, 'freq', v, hz) }
  setMode(m: string) { this.set1({ mode: m }, 'mode', m) }
  setSplit(on: boolean) { this.set1({ split: on }, 'split', on) }
  setVfo(v: 'A' | 'B') { this.set1({ vfo: v }, 'vfo', v) }
  swap() { this.set1({ freqA: this.s.freqB, freqB: this.s.freqA }, 'swapVfo') }
  setRit(hz: number, on: boolean) { this.set1({ rit: hz, ritOn: on }, 'rit', hz, on) }
  setFilter(narrow: boolean) { this.set1({ narrow }, 'filter', narrow) }
  /** Often picked by itself, so only while we operate. */
  setAnt(n: number) { if (this.far.hands) this.far.tellIt('antenna', this.nr, n) }
  scopeSet(o: { fixed?: boolean; span?: number }) { this.far.tellIt('scopeSet', this.nr, o) }
  hush(on = !this.quiet) { if (this.shut()) return; this.quiet = on; this.far.tellIt('hush', this.nr, on) }
  power(on: boolean) { this.far.tellIt('power', this.nr, on) }
  ptt(on: boolean) {
    if (on ? this.shut() : !this.far.hands) return
    this.s = { ...this.s, ptt: on }; this.push()
    this.far.call<{ ok: boolean; why?: string }>('ptt', [this.nr, on]).then(r => { if (!r.ok) this.onNo?.(r.why ?? 'The station did not let it send') }).catch(e => { if (on) this.onNo?.((e as Error).message) })
  }
  readMem(n: number) { return this.far.call<MemCh[]>('memRead', [this.nr, n, n], 20000).then(l => l[0] ?? null) }
  writeMem(m: MemCh) { return this.far.call<boolean>('memWrite', [this.nr, m], 20000) }
  recallMem(n: number) { this.far.tellIt('memRecall', this.nr, n) }
  readMenu(n: number) { return this.far.call<Record<number, string>>('menuRead', [this.nr, [n]], 20000).then(x => x[n] ?? null) }
  writeMenu(n: number, raw: string) { return this.far.call<string | null>('menuWrite', [this.nr, n, raw], 20000) }
  raw() { this.onNo?.('Radio commands typed by hand do not go over the station link') }
  line() { /* the station has its own way to transmit */ }
  close() { clearTimeout(this.late); this.subs.forEach(f => f()); super.close() }
}

/** CW is made at the station, so its timing does not depend on the link. */
export class FarKeyer extends Keyer {
  onNo?: (why: string) => void
  constructor(c: KeyerCfg, private nr: number, private far: Far) { super(c) }
  get ok() { return this.far.up }
  async send(t: string) {
    const no = this.far.no()
    if (no) { this.onNo?.(no); return false }
    try { const r = await this.far.call<{ ok: boolean; why?: string }>('cw', [this.nr, t, this.wpm], 0); if (r.why) this.onNo?.(r.why); return r.ok } catch (e) { this.onNo?.((e as Error).message); return false }
  }
  stop() { if (this.far.hands) this.far.tellIt('stop', this.nr) }
  speed(w: number) { super.speed(w); if (this.far.hands) this.far.tellIt('speed', this.nr, w) }
  tune(on: boolean) { this.far.call('tuneCw', [this.nr, on]).catch(e => this.onNo?.((e as Error).message)) }
  paddle(e: El, lead: number) { if (this.far.up && !this.far.no()) this.far.tellIt('paddle', this.nr, e, lead) }
}

/** The station works out the turning, this only shows it. */
export class FarRotor extends Rotor {
  private stops: (() => void)[] = []
  constructor(c: RotorCfg, private far: Far) {
    super(c, 60000)
    const fill = () => { const r = far.snap?.rotors.find(x => x.c.id === c.id); if (r) { this.s = r.s; this.lines = r.lines; this.push() } }
    const ev = (k: string, v: unknown) => {
      if (k === 'rotor' && (v as { id: string }).id === c.id) { this.s = v as typeof this.s; this.push() }
      else if (k === 'rotorLog' && (v as { id: string }).id === c.id) { const l = (v as { line: { t: number; m: string } }).line; this.lines = [...this.lines.slice(-59), l]; this.emit('log', l) }
    }, st = (s: FarState) => { if (s.s !== 'on') { this.s = { ...this.s, online: false, st: 'idle', tgt: -1, msg: 'Not connected to the station' }; this.push() } }
    far.on('snap', fill); far.on('ev', ev); far.on('state', st)
    this.stops = [() => far.off('snap', fill), () => far.off('ev', ev), () => far.off('state', st)]
    if (far.up) fill()
  }
  protected ask() {}
  protected go() {}
  protected halt() {}
  turn(deg: number) { this.act({ t: 'turn', deg }) }
  stop() { this.act({ t: 'stop' }) }
  act(a: RotorAct) { if (!this.far.up) throw new Error(`${this.c.name} is not connected`); const no = this.far.no(); if (no) throw new Error(no); this.far.tellIt('rotorAct', this.c.id, a) }
  close() { this.stops.forEach(f => f()); super.close() }
}
