import { EventEmitter } from 'node:events'
import type { RigCfg } from '../core/settings.ts'
import type { RadioState } from '../core/types.ts'
import type { Ctl, MemCh, Meter } from '../core/control.ts'
import { decode, type Drv } from './controls.ts'
import { Link } from './link.ts'

export interface Scope { lo: number; hi: number; data: number[] }

export abstract class Rig extends EventEmitter<{ state: [RadioState]; scope: [Scope]; log: [string]; panel: []; meter: [Omit<Meter, 'nr'>] }> {
  /** Scope span each side of the center in Hz, or fixed edges. Only some radios. */
  scopeSet(_o: { fixed?: boolean; span?: number }) { /* no scope */ }
  s: RadioState
  hasCw = false
  protected link?: Link
  protected timer?: NodeJS.Timeout
  private last = ''
  /** ignore polled frequency for a moment after we set it ourselves */
  protected hold = 0
  /** radios that never answer count as connected once the port is open */
  protected mute = false
  private seen = 0
  private dog?: NodeJS.Timeout

  // ---- the control panel
  protected drv: Drv[] = []
  vals: Record<string, number> = {}
  /** AGC value that lets the meter fall back quickly */
  get fastAgc(): number | undefined { return this.drv.some(d => d.id === 'agc') ? 1 : undefined }
  private ctlNo = new Map<string, number>()
  private ctlHeld = new Map<string, number>()
  private ctlUntil = 0
  private ctlTurn = 0
  private ctlTold = 0
  /** Someone is looking at the panel. Ask for all of it for a while. */
  watch() { const was = Date.now() < this.ctlUntil; this.ctlUntil = Date.now() + 9000; if (!was) this.emit('panel') }
  get watched() { return !this.still && Date.now() < this.ctlUntil }
  /** Seek and sweep need the radio to themselves, so the panel waits. */
  still = false
  /** Buttons are always there. The rest is hidden when the radio says no. */
  spec(): Ctl[] { return this.drv.filter(d => d.k === 'do' || d.id in this.vals || (this.ctlNo.get(d.id) ?? 0) < 2).map(({ ask: _a, d: _d, enc: _e, dec: _c, send: _s, ...c }) => c) }
  protected nextCtl(): Drv | undefined {
    const l = this.drv.filter(d => d.ask && (d.id in this.vals || (this.ctlNo.get(d.id) ?? 0) < 2))
    return l.find(d => !(d.id in this.vals) && !this.ctlNo.has(d.id)) ?? l[this.ctlTurn++ % l.length]
  }
  private ctlTell() { if (this.ctlTold) return; this.ctlTold = 1; setTimeout(() => { this.ctlTold = 0; this.emit('panel') }, 60) }
  protected gotCtl(d: Drv, rest: string) {
    if (Date.now() < (this.ctlHeld.get(d.id) ?? 0)) return
    const v = decode(d, rest)
    if (Number.isNaN(v)) return this.noCtl(d)
    this.ctlNo.delete(d.id)
    if (this.vals[d.id] !== v) { this.vals[d.id] = v; this.ctlTell() }
  }
  protected noCtl(d: Drv) { if (d.id in this.vals) return; const n = (this.ctlNo.get(d.id) ?? 0) + 1; this.ctlNo.set(d.id, n); if (n === 2) this.ctlTell() }
  /** Some controls only answer in some modes, so give them another go. */
  protected retryCtl() { for (const [k, n] of this.ctlNo) if (n > 1) this.ctlNo.set(k, 1) }
  protected clearCtl() { this.vals = {}; this.ctlNo.clear(); this.ctlHeld.clear(); this.ctlTell() }
  /** Keeps a value inside what the control allows. */
  setCtl(id: string, v: number) {
    const d = this.drv.find(x => x.id === id)
    if (!d || d.k === 'do' || d.k === 'lamp' || !Number.isFinite(v)) return false
    if (d.opts ? !d.opts.some(o => o[0] === v) : false) return false
    if (!d.opts) v = Math.max(d.min ?? 0, Math.min(d.max ?? 1, Math.round(v)))
    this.vals[id] = v; this.ctlHeld.set(id, Date.now() + 900); this.ctlTell()
    this.putCtl(d, v)
    return true
  }
  ctl(id: string) { return this.drv.find(d => d.id === id) }
  doCtl(id: string) { const d = this.ctl(id); if (!d?.send) return false; this.doSend(d.send); return true }
  protected putCtl(_d: Drv, _v: number) {}
  protected doSend(_s: string | number[]) {}
  /** The meter right now, dB over S9. */
  level(): Promise<number | null> { return Promise.resolve(null) }
  /** Is it sending, asked fresh where the radio can say. */
  sending(): Promise<boolean> { return Promise.resolve(this.s.ptt) }
  /** Where the radio really is, asked fresh. */
  where(): Promise<number | null> { return Promise.resolve(null) }
  readonly hasMem: boolean = false
  readonly hasMenu: boolean = false
  readMem(_n: number): Promise<MemCh | null> { return Promise.resolve(null) }
  writeMem(_m: MemCh): Promise<boolean> { return Promise.resolve(false) }
  recallMem(_n: number) {}
  readMenu(_n: number): Promise<string | null> { return Promise.resolve(null) }
  writeMenu(_n: number, _raw: string): Promise<string | null> { return Promise.resolve(null) }
  power(_on: boolean) {}

  constructor(public nr: number, public cfg: RigCfg) {
    super()
    this.s = { nr, name: cfg.model || cfg.name, connected: false, freqA: 14025000, freqB: 14030000, vfo: 'A', split: false, mode: 'CW', ptt: false, rit: 0, ritOn: false, narrow: false }
  }
  protected push() { const k = JSON.stringify(this.s); if (k !== this.last) { this.last = k; this.emit('state', { ...this.s }) } }
  protected attach(l: Link) {
    this.link = l
    const quiet = 'The port is open but the radio does not answer. Check the speed, the model and the cable.'
    l.on('open', () => {
      this.s.connected = this.mute; this.s.error = undefined; this.seen = Date.now(); this.push(); this.onOpen()
      clearInterval(this.dog)
      if (!this.mute) this.dog = setInterval(() => { if (!this.s.power && Date.now() - this.seen > this.patience) { this.s.connected = false; this.s.error = quiet; this.push() } }, 1000)
    })
    l.on('close', w => { this.s.connected = false; this.s.error = w; clearInterval(this.timer); clearInterval(this.dog); this.push() })
    l.on('data', d => { try { this.onData(d) } catch (e) { this.emit('log', String(e)) } })
  }
  protected patience = 6000
  /** call this for every valid answer */
  protected heard() { this.seen = this.chat = Date.now(); if (!this.s.connected) { this.s.connected = true; this.s.error = undefined } }
  /** the radio said something just now */
  protected get talking() { return Date.now() - this.chat < 2500 }
  /** something came in, but maybe the radio sent it without being asked */
  protected chat = 0
  protected onOpen() {}
  protected onData(_d: Buffer) {}
  protected every(ms: number, f: () => void) { clearInterval(this.timer); this.timer = setInterval(f, ms) }
  get rx() { return this.s.vfo === 'A' ? this.s.freqA : this.s.freqB }
  /** what the radio itself said last */
  private said: { A?: number; B?: number } = {}
  private sure?: NodeJS.Timeout
  private put = 0
  protected note(v: 'A' | 'B', hz: number, ours = false) { if (hz < 10000) return; if (!ours) this.said[v] = hz; if (v === 'A') this.s.freqA = hz; else this.s.freqB = hz }
  setFreq(v: 'A' | 'B', hz: number) { this.hold = Date.now() + 250; this.note(v, hz, true); this.push(); this.check(v) }
  /** We show a new frequency at once. If the radio then says nothing at all, go back to the one it last had. */
  private check(v: 'A' | 'B') {
    this.put = Date.now()
    if (this.sure) return
    const t = this.put
    this.sure = setTimeout(() => {
      this.sure = undefined
      const was = this.said[v]
      // more were set while waiting, look at those too
      if (this.seen >= t && this.put > this.seen) return this.check(v)
      if (this.seen >= t || was === undefined || this.s.power) return
      this.note(v, was); this.s.connected = false; this.s.error = 'The radio does not take commands, trying the port again'; this.push()
    }, 3000)
  }
  setMode(m: string, _data = false) { this.s.mode = m; this.push() }
  setSplit(on: boolean) { this.s.split = on; this.push() }
  setVfo(v: 'A' | 'B') { this.s.vfo = v; this.push() }
  swap() { [this.s.freqA, this.s.freqB] = [this.s.freqB, this.s.freqA]; this.push() }
  private sent = false
  private sentAt = 0
  ptt(on: boolean) { this.sent = on; this.sentAt = Date.now(); this.s.ptt = on; this.push() }
  /** True if the radio may still be sending because of us. */
  protected get hot() { return this.sent || Date.now() - this.sentAt < 3000 }
  setRit(hz: number, on: boolean) { this.s.rit = hz; this.s.ritOn = on; this.push() }
  setFilter(narrow: boolean) { this.s.narrow = narrow; const c = narrow ? this.cfg.filterNarrow : this.cfg.filterWide; if (c) this.raw(c); this.push() }
  setAnt(_n: number) {}
  /** Mutes the speaker by command. The level is read first so it can go back to it. */
  private vol = ''
  private afAsk = false
  quiet = false
  hush(on = !this.quiet) {
    if (on === this.quiet) return
    this.quiet = on
    if (on) { this.afAsk = true; this.askAf() } else { this.afAsk = false; if (this.vol) this.setAf(this.vol) }
  }
  protected heardAf(v: string) { if (!this.afAsk) return; this.afAsk = false; this.vol = v; this.setAf(v.slice(0, -3) + '000') }
  protected askAf() {}
  protected setAf(_v: string) {}
  cw(_t: string) {}
  cwStop() {}
  cwSpeed(_w: number) {}
  raw(t: string | Uint8Array) { this.link?.write(t) }
  line(w: 'DTR' | 'RTS', on: boolean) { this.link?.line(w, on) }
  getLink() { return this.link }
  close() { clearInterval(this.timer); clearInterval(this.dog); clearTimeout(this.sure); this.link?.close(); this.removeAllListeners() }
}

export const serialOrTcp = (c: RigCfg) => new Link(c.port.path.startsWith('tcp:') ? { tcp: { host: c.port.path.slice(4).split(':')[0], port: +c.port.path.split(':').at(-1)! } } : { serial: c.port })

export const bcd = (hz: number, bytes = 5) => { const s = String(Math.round(hz)).padStart(bytes * 2, '0'); return Array.from({ length: bytes }, (_, i) => parseInt(s.slice(s.length - 2 - i * 2, s.length - i * 2), 16)) }
export const unbcd = (b: ArrayLike<number>) => { let s = ''; for (let i = b.length - 1; i >= 0; i--) s += b[i].toString(16).padStart(2, '0'); return parseInt(s, 10) }

export interface Job {
  out: number[] | string
  /** ms to wait for an answer, 0 when none comes */
  wait: number
  /** ms of silence after it, old radios need this */
  gap?: number
  /** a change made by the user goes ahead of polling */
  set?: boolean
  /** a newer job with the same key replaces one that has not gone out */
  key?: string
  /** second half of an exchange, nothing may get in between */
  now?: boolean
  tries?: number
  miss?: () => void
  /** gets the answer, or null when none came */
  got?: (m: string | null) => void
}

/** Sends one thing at a time and waits for the answer before the next. */
export class Queue {
  private q: Job[] = []
  private t?: NodeJS.Timeout
  cur?: Job
  constructor(private tx: (b: number[] | string) => void) {}
  get idle() { return !this.cur && !this.q.length }
  add(j: Job) {
    if (j.key) this.q = this.q.filter(x => x.key !== j.key)
    if (j.now) { this.q.unshift(j); if (!this.cur) this.next(); return }
    const i = j.set ? this.q.findIndex(x => !x.set) : -1
    if (i >= 0) this.q.splice(i, 0, j); else this.q.push(j)
    if (!this.cur) this.next()
  }
  private next() {
    clearTimeout(this.t)
    const j = this.cur = this.q.shift()
    if (!j) return
    this.tx(j.out)
    if (j.wait) this.t = setTimeout(() => { j.miss?.(); j.got?.(null); if (this.cur === j) this.end() }, j.wait)
    else this.end()
  }
  private end() {
    const j = this.cur
    clearTimeout(this.t)
    if (j?.gap) this.t = setTimeout(() => this.next(), j.gap); else this.next()
  }
  /** The answer came. */
  done() { if (this.cur) this.end() }
  /** The radio said no or was busy, try the same thing again. */
  again(ms: number, max = 3) {
    const j = this.cur
    if (!j) return
    j.tries = (j.tries ?? 0) + 1
    if (j.tries > max) return this.end()
    clearTimeout(this.t)
    this.t = setTimeout(() => { this.q.unshift(j); this.next() }, ms)
  }
  drop(f: (j: Job) => boolean) { this.q = this.q.filter(j => !f(j)) }
  clear() { clearTimeout(this.t); const l = [...(this.cur ? [this.cur] : []), ...this.q]; this.q = []; this.cur = undefined; for (const j of l) j.got?.(null) }
}
