import WebSocket from 'ws'
import type { RigCfg } from '../core/settings.ts'
import { bandOf } from '../core/bands.ts'
import { cwMs } from '../core/morse.ts'
import { line, MEM_MODE, type MemCh } from '../core/control.ts'
import { ELECRAFT, FT450, ICOM, KENWOOD, YAESU, encode, type Drv } from './controls.ts'
import { Link } from './link.ts'
import { Queue, Rig, bcd, serialOrTcp, unbcd } from './rig.ts'
import { AlincoRig, Ft736Rig, OldYaesuRig, OrionRig, TenTecRig, YaesuAckRig } from './rigs-old.ts'
export { Rig, bcd, unbcd, type Scope } from './rig.ts'

// ---- practice radio
export class SimRig extends Rig {
  hasCw = true
  constructor(nr: number, c: RigCfg) { super(nr, c); this.s.connected = true; if (nr === 2) { this.s.freqA = 21025000; this.s.freqB = 21030000 } this.vals = { af: 90, rf: 255, sql: 0, agc: 4, pre: 1, att: 0, nb: 0, nr: 0, nrl: 5, width: 16, ifs: 0, notch: 0, notchf: 150, con: 0, conf: 16, pwr: 100, mic: 128, vox: 0, voxd: 500, voxg: 128, mon: 0, ks: 28, kr: 1, bk: 1, sd: 200, kp: 6, lock: 0 }; setTimeout(() => this.push(), 10) }
  protected drv = FT450.filter(d => d.id in this.simVals)
  private get simVals() { return { af: 1, rf: 1, sql: 1, agc: 1, pre: 1, att: 1, nb: 1, nr: 1, nrl: 1, width: 1, ifs: 1, notch: 1, notchf: 1, con: 1, conf: 1, pwr: 1, mic: 1, vox: 1, voxd: 1, voxg: 1, mon: 1, ks: 1, kr: 1, bk: 1, sd: 1, kp: 1, lock: 1 } }
  /** Made up stations, always at the same places. */
  private hear(f: number) {
    let db = -46 + Math.random() * 4
    for (let k = Math.floor(f / 3700) - 1; k <= Math.floor(f / 3700) + 1; k++) { const h = Math.abs(Math.sin(k * 12.9898) * 43758.5453) % 1, at = k * 3700 + h * 2400, top = -36 + h * 50, off = Math.abs(f - at); if (h > 0.35 && off < 1200) db = Math.max(db, top - Math.max(0, off - 200) / 25) }
    return db
  }
  level() { return Promise.resolve(this.hear(this.rx)) }
  where() { return Promise.resolve(this.rx) }
  watch() { super.watch(); clearInterval(this.timer); this.every(200, () => { if (!this.watched) return clearInterval(this.timer); this.emit('meter', this.s.ptt ? { po: this.vals.pwr * 0.95, alc: 40, swr: 1.3 } : { s: this.hear(this.rx) }) }) }
}

// ---- Icom CI-V
const CIV_MODE: Record<number, string> = { 0: 'LSB', 1: 'USB', 2: 'AM', 3: 'CW', 4: 'RTTY', 5: 'FM', 7: 'CWR', 8: 'RTTYR' }
const toCiv: Record<string, number> = { LSB: 0, USB: 1, AM: 2, CW: 3, RTTY: 4, FM: 5, CWR: 7, RTTYR: 8 }
/** second byte picks what the answer is about, so it has to match too */
const SUB = new Set([0x14, 0x15, 0x16, 0x1c, 0x21, 0x25, 0x26])

export class CivRig extends Rig {
  hasCw = true
  private buf: number[] = []
  private n = 0
  /** 25 reads both vfos, 26 reads mode with data and filter. Tried first, dropped when the radio says no. */
  private has: Record<number, boolean | undefined> = {}
  private no: Record<number, number> = {}
  private fil = 1
  private sweep: number[] = []
  private scopeLo = 0
  private scopeHi = 0
  private slow = this.cfg.port.baud < 9600
  private q = new Queue(b => { this.link?.write(Uint8Array.from([0xfe, 0xfe, this.cfg.civ, 0xe0, ...b as number[], 0xfd])) })
  protected drv = ICOM
  protected putCtl(d: Drv, v: number) { this.send('c' + d.id, ...encode(d, v) as number[]) }
  protected doSend(b: string | number[]) { this.send('', ...b as number[]) }
  private readonly S: [number, number][] = [[0, -54], [120, 0], [241, 60]]
  private num = (h: string) => parseInt(h, 10)
  level() { return this.query([0x15, 0x02]).then(h => (h ? line(this.S, this.num(h)) : null)) }
  where() { return this.query([0x03]).then(() => this.at) }
  private at: number | null = null
  private query(b: number[]) { return new Promise<string | null>(got => this.q.add({ out: b, wait: this.wait, set: true, got })) }
  private extra() {
    if (!this.watched || this.slow) return
    if (this.s.ptt) { const v: Record<string, number> = {}; for (const [k, n, t] of [['po', 0x11, [[0, 0], [143, 50], [213, 100], [255, 120]]], ['swr', 0x12, [[0, 1], [48, 1.5], [80, 2], [120, 3], [255, 9]]], ['alc', 0x13, [[0, 0], [120, 100]]]] as [string, number, [number, number][]][]) this.query([0x15, n]).then(h => { if (h) { v[k] = line(t, this.num(h)); this.emit('meter', { ...v }) } }); return }
    this.query([0x15, 0x02]).then(h => { if (h) this.emit('meter', { s: line(this.S, this.num(h)) }) })
    for (let i = 0; i < 2; i++) { const d = this.nextCtl(); if (d) this.query(d.ask as number[]).then(h => (h ? this.gotCtl(d, h) : this.noCtl(d))) }
  }
  constructor(nr: number, c: RigCfg, x = '') { super(nr, c); if (x === 'old' || c.port.baud < 9600) this.has = { 0x25: false, 0x26: false, 0x21: false }; this.attach(serialOrTcp(c)) }
  private wait = this.slow ? 450 : 250
  private ask(...b: number[]) { if (this.has[b[0]] !== false) this.q.add({ out: b, wait: this.wait, miss: () => { if (b[0] !== 0x03 && !this.has[b[0]] && this.s.connected) this.nope(b[0], 3) } }) }
  private nope(k: number, max: number) { this.no[k] = (this.no[k] ?? 0) + 1; if (this.no[k] >= max) this.has[k] = false }
  private send(key: string, ...b: number[]) { this.q.add({ out: b, wait: this.wait, set: true, key }) }
  scopeSet(o: { fixed?: boolean; span?: number }) {
    if (o.fixed !== undefined) this.send('scmode', 0x27, 0x14, 0, o.fixed ? 1 : 0)
    if (o.span) this.send('scspan', 0x27, 0x15, 0, ...bcd(o.span, 5))
  }
  protected onOpen() {
    this.q.clear(); this.buf = []; this.n = 0
    this.ask(0x03); this.ask(0x04); this.ask(0x0f)
    if (this.cfg.scope && !this.slow) { this.q.add({ out: [0x27, 0x10, 1], wait: this.wait }); this.q.add({ out: [0x27, 0x11, 1], wait: this.wait }) }
    this.every(this.cfg.poll, () => {
      if (!this.q.idle) return
      const i = this.n++ % 6
      if (this.has[0x25] !== false) this.ask(0x25, 0); else this.ask(0x03)
      if (i === 1) { if (this.has[0x26] !== false) this.ask(0x26, 0); else this.ask(0x04) }
      if (i === 2) this.ask(0x25, 1)
      if (i === 3) this.ask(0x0f)
      if (i === 4) this.ask(0x1c, 0)
      if (i === 5) { this.ask(0x21, 0); this.ask(0x21, 1) }
      this.extra()
    })
  }
  protected onData(d: Buffer) {
    for (const x of d) {
      this.buf.push(x)
      if (x === 0xfd) { const f = this.buf; this.buf = []; this.frame(f) }
      else if (this.buf.length > 1200) this.buf = []
    }
  }
  private frame(f: number[]) {
    let i = 0
    while (f[i] === 0xfe) i++
    if (i < 2 || f[i + 1] !== this.cfg.civ) return
    const c = f[i + 2], p = f.slice(i + 3, -1), job = this.q.cur?.out as number[] | undefined
    this.heard()
    if (c === 0xfa) {
      const k = job?.[0] ?? 0
      if (this.q.cur?.got) { const g = this.q.cur.got; this.q.cur.got = undefined; this.q.done(); return g(null) }
      if (k === 0x17) return this.q.again(150, 80)
      if ([0x25, 0x26, 0x21, 0x1c, 0x0f].includes(k) && !this.has[k]) this.nope(k, k === 0x25 ? 1 : 2)
      const again = k === 0x25 && job!.length > 2 ? [job![1] === 0 ? this.s.vfo : this.s.vfo === 'A' ? 'B' : 'A', unbcd(job!.slice(2))] as const : k === 0x26 && job!.length > 2 ? job![2] : null
      this.q.done()
      if (Array.isArray(again)) this.setFreq(again[0], again[1]); else if (typeof again === 'number') { this.has[0x26] = false; this.send('mode', 0x06, again) }
      return this.push()
    }
    if (c === 0xfb) return this.q.done()
    const cur = this.s.vfo, oth = cur === 'A' ? 'B' : 'A'
    const held = Date.now() < this.hold
    if (p.length && [0x25, 0x26, 0x21, 0x1c, 0x0f].includes(c)) this.has[c] = true
    if ((c === 0x03 || c === 0x00) && p.length >= 4) { if (!held) this.note(cur, unbcd(p.slice(0, 6))) }
    else if (c === 0x25 && p.length >= 5) { if (!held) this.note(p[0] === 0 ? cur : oth, unbcd(p.slice(1, 7))) }
    else if (c === 0x26 && p[0] === 0 && p.length >= 2) { this.s.mode = CIV_MODE[p[1]] ?? this.s.mode; if (p[3]) { this.fil = p[3]; this.s.narrow = p[3] > 1 } }
    else if ((c === 0x04 || c === 0x01) && p.length) { this.s.mode = CIV_MODE[p[0]] ?? this.s.mode; if (p[1]) { this.fil = p[1]; this.s.narrow = p[1] > 1 } }
    else if (c === 0x0f && p.length) { if (p[0] < 2) this.s.split = p[0] === 1 }
    else if (c === 0x1c && p[0] === 0 && p.length > 1) this.s.ptt = p[1] === 1
    else if (c === 0x21 && p[0] === 0 && p.length >= 4) this.s.rit = unbcd(p.slice(1, 3)) * (p[3] ? -1 : 1)
    else if (c === 0x21 && p[0] === 1 && p.length > 1) this.s.ritOn = p[1] === 1
    else if (c === 0x14 && p[0] === 1 && p.length > 2) this.heardAf(p.slice(1, 3).map(x => x.toString(16).padStart(2, '0')).join(''))
    else if (c === 0x27 && p[0] === 0) return this.scope(p.slice(1))
    if (c === 0x03 && p.length >= 4) this.at = unbcd(p.slice(0, 6))
    const mine = job && c === job[0] && (!SUB.has(c) || p[0] === job[1]), got = mine && this.q.cur?.got
    if (mine) this.q.done()
    if (got) got(p.slice(job.length - 1).map(x => x.toString(16).padStart(2, '0')).join(''))
    this.push()
  }
  private scope(p: number[]) {
    // main/sub, sequence, total, then on the first block: mode and edges
    if (p[0] !== 0) return
    const seq = parseInt(p[1].toString(16)), tot = parseInt(p[2].toString(16))
    if (seq === 1) {
      const a = unbcd(p.slice(4, 9)), b = unbcd(p.slice(9, 14))
      if (p[3] === 0) { this.scopeLo = a - b; this.scopeHi = a + b } else { this.scopeLo = a; this.scopeHi = b }
      this.sweep = tot === 1 ? p.slice(15) : []
    } else this.sweep.push(...p.slice(3))
    if (seq === tot && this.sweep.length) this.emit('scope', { lo: this.scopeLo, hi: this.scopeHi, data: this.sweep })
  }
  setFreq(v: 'A' | 'B', hz: number) {
    super.setFreq(v, hz)
    this.hold = Date.now() + (this.slow ? 1000 : 350)
    const f = bcd(hz, this.cfg.civ === 4 ? 4 : hz >= 5.85e9 ? 6 : 5)
    if (this.has[0x25]) this.send('f' + v, 0x25, v === this.s.vfo ? 0 : 1, ...f)
    else if (v === this.s.vfo) this.send('f' + v, 0x05, ...f)
    else { this.send('v1', 0x07, v === 'A' ? 0 : 1); this.send('f' + v, 0x05, ...f); this.send('v2', 0x07, v === 'A' ? 1 : 0) }
  }
  setMode(m: string, data = false) { super.setMode(m); const c = toCiv[m] ?? 1; if (this.has[0x26]) this.send('mode', 0x26, 0, c, data ? 1 : 0, this.fil); else { this.send('mode', 0x06, c); if (data && !this.slow) this.send('data', 0x1a, 0x06, 1, 1) } }
  setSplit(on: boolean) { super.setSplit(on); this.send('split', 0x0f, on ? 1 : 0) }
  setVfo(v: 'A' | 'B') { super.setVfo(v); this.send('vfo', 0x07, v === 'A' ? 0 : 1) }
  swap() { super.swap(); this.hold = Date.now() + 350; this.send('', 0x07, 0xb0) }
  ptt(on: boolean) { super.ptt(on); this.send('ptt', 0x1c, 0, on ? 1 : 0) }
  setRit(hz: number, on: boolean) { super.setRit(hz, on); this.send('rit', 0x21, 0, ...bcd(Math.abs(hz), 2), hz < 0 ? 1 : 0); this.send('riton', 0x21, 1, on ? 1 : 0) }
  setFilter(n: boolean) { super.setFilter(n); if (!this.cfg.filterNarrow) this.send('mode', 0x06, toCiv[this.s.mode] ?? 1, n ? (this.slow ? 2 : 3) : 1) }
  setAnt(n: number) { this.send('ant', 0x12, n - 1) }
  protected askAf() { this.q.add({ out: [0x14, 0x01], wait: this.wait, set: true }) }
  protected setAf(v: string) { this.send('af', 0x14, 0x01, parseInt(v.slice(0, 2), 16), parseInt(v.slice(2), 16)) }
  cw(t: string) { for (let i = 0; i < t.length; i += 30) this.send('', 0x17, ...Buffer.from(t.slice(i, i + 30).toUpperCase(), 'latin1')) }
  cwStop() { this.q.drop(j => (j.out as number[])[0] === 0x17); if ((this.q.cur?.out as number[])?.[0] === 0x17) this.q.done(); this.send('stop', 0x17, 0xff) }
  cwSpeed(w: number) { const v = Math.round(((Math.min(48, Math.max(6, w)) - 6) / 42) * 255); const s = String(v).padStart(4, '0'); this.send('wpm', 0x14, 0x0c, parseInt(s.slice(0, 2), 16), parseInt(s.slice(2), 16)) }
  close() { this.q.clear(); if (this.hot) this.ptt(false); super.close() }
}

// ---- text protocols ending in ;
interface Meters { po?: number; alc?: number; swr?: number }
abstract class AsciiRig extends Rig {
  private txt = ''
  protected gap = 0
  /** questions in a row without an answer, and how often the port was opened again for it */
  private late = 0
  private tries = 0
  protected q = new Queue(b => { this.link?.write(b as string) })
  constructor(nr: number, c: RigCfg, public x: string) { super(nr, c); this.attach(serialOrTcp(c)) }
  /** Sends changes. One string can hold several commands. */
  protected cmd(s: string, key = '') { for (const c of s.split(/(?<=;)/)) if (c) this.q.add({ out: c, wait: 0, gap: this.gap, set: true, key: key && key + c.slice(0, 2) }) }
  /** Asks and waits for an answer that starts the same way. */
  /** Asks one thing and hands over the rest of the answer. */
  protected query(s: string) { return new Promise<string | null>(ok => this.q.add({ out: s + ';', wait: this.cfg.port.baud < 9600 ? 600 : 300, set: true, got: m => ok(m === null ? null : m.slice(s.length)) })) }
  protected putCtl(d: Drv, v: number) { this.cmd(encode(d, v) as string, 'c' + d.id) }
  protected doSend(s: string | number[]) { this.cmd(s as string) }
  protected S: [number, number][] = [[0, -54], [130, 0], [255, 60]]
  protected sAsk = 'SM0'
  level() { return this.query(this.sAsk).then(m => (m === null ? null : line(this.S, +m))) }
  where() { return this.query('F' + this.s.vfo).then(m => (m === null ? null : +m)) }
  /** Meters while sending: what to ask, and the scale. */
  protected txm: [string, keyof Meters, [number, number][]][] = []
  /** Runs after the normal polling, only while the panel is open. */
  protected extra() {
    if (!this.watched) return
    if (this.s.ptt) { const v: Meters = {}; for (const [a, k, t] of this.txm) this.query(a).then(m => { if (m !== null) { v[k] = line(t, +m); this.emit('meter', { ...v }) } }); return }
    this.query(this.sAsk).then(m => { if (m !== null) this.emit('meter', { s: line(this.S, +m) }) })
    for (let i = 0; i < (this.cfg.port.baud < 9600 ? 1 : 2); i++) { const d = this.nextCtl(); if (d) this.query(d.ask as string).then(m => { if (m !== null) this.gotCtl(d, m); else if (this.s.connected) this.noCtl(d) }) }
  }
  protected ask(s: string) { this.q.add({ out: s, wait: this.cfg.port.baud < 9600 ? 500 : 250, miss: () => { if (++this.late < 20) return; this.late = 0; if (this.talking && this.tries++ < 10) this.link?.redo() } }) }
  private answered() { this.late = this.tries = 0; this.q.done() }
  protected onData(d: Buffer) {
    this.txt += d.toString('latin1')
    for (let i = this.txt.indexOf(';'); i >= 0; i = this.txt.indexOf(';')) {
      const m = this.txt.slice(0, i).trim(); this.txt = this.txt.slice(i + 1)
      const j = this.q.cur
      if (/[?EO]$/.test(m) && m.length < 3) { this.heard(); if (j?.got) { this.answered(); j.got(null) } else if (j?.wait) { this.refused(j.out as string); this.answered() } continue }
      if (!m) continue
      // some radios send meter readings and more without being asked, that does not mean they hear us
      if (this.s.power || (j?.wait && !/^(SM|RM)/.test(m) && m.startsWith((j.out as string).slice(0, 2)))) this.heard(); else this.chat = Date.now()
      this.msg(m)
      if (j?.got) { if (m.startsWith((j.out as string).slice(0, -1))) { this.answered(); j.got(m) } }
      else if (j?.wait && m.startsWith((j.out as string).slice(0, 2))) this.answered()
    }
    if (this.txt.length > 4000) this.txt = ''
    this.push()
  }
  protected refused(_q: string) {}
  protected abstract msg(m: string): void
  close() { this.q.clear(); if (this.hot) this.ptt(false); super.close() }
}

const KM: Record<string, string> = { 1: 'LSB', 2: 'USB', 3: 'CW', 4: 'FM', 5: 'AM', 6: 'RTTY', 7: 'CWR', 9: 'RTTYR' }
const KMr: Record<string, string> = { LSB: '1', USB: '2', CW: '3', FM: '4', AM: '5', RTTY: '6', CWR: '7', RTTYR: '9' }
/** What differs between the Kenwood style radios. */
interface Ken { ky: 'pad' | 'left' | 'two' | 'bare' | 'none'; vfo: 'FR' | 'FN'; split: 'FT' | 'SP'; gap: number; data?: 'DA' | 'OM' }
const KEN: Record<string, Ken> = {
  '': { ky: 'pad', vfo: 'FR', split: 'FT', gap: 0 },
  '590s': { ky: 'left', vfo: 'FR', split: 'FT', gap: 0, data: 'DA' },
  '590': { ky: 'pad', vfo: 'FR', split: 'FT', gap: 0, data: 'DA' },
  '890': { ky: 'two', vfo: 'FR', split: 'FT', gap: 0, data: 'OM' },
  qrp: { ky: 'bare', vfo: 'FR', split: 'FT', gap: 0 },
  old: { ky: 'none', vfo: 'FR', split: 'FT', gap: 50 },
  sp: { ky: 'none', vfo: 'FR', split: 'SP', gap: 50 },
  fn: { ky: 'none', vfo: 'FN', split: 'SP', gap: 50 },
}
export class KenwoodRig extends AsciiRig {
  private n = 0
  private ele = this.cfg.kind === 'elecraft'
  private k = KEN[this.ele ? 'qrp' : this.x] ?? KEN['']
  hasCw = this.k.ky !== 'none'
  /** Elecraft data mode: 0 DATA A, 1 AFSK A, 2 FSK D, 3 PSK D */
  private dt = 2
  private text: string[] = []
  private busy = false
  private dont = new Set<string>()
  protected drv = this.ele ? ELECRAFT : this.k.gap ? [] : KENWOOD
  protected S: [number, number][] = this.ele ? [[0, -54], [9, 0], [21, 60]] : this.x === '890' ? [[0, -54], [35, 0], [70, 60]] : [[0, -54], [15, 0], [30, 60]]
  protected sAsk = this.ele ? 'SM' : 'SM0'
  get fastAgc() { return this.ele ? 2 : undefined }
  protected onOpen() {
    this.gap = this.k.gap
    this.q.clear(); this.text = []; this.busy = false; this.dont.clear()
    this.cmd(this.ele ? 'K31;AI0;' : 'AI0;')
    this.every(this.cfg.poll, () => {
      if (!this.q.idle) return
      const i = this.n++ % 6
      const w = i === 0 || i === 3 ? 'IF;' : i === 1 ? 'FB;' : i === 5 && this.ele ? 'DT;' : 'FA;'
      this.ask(this.dont.has(w) ? 'FA;' : w)
      this.extra()
    })
  }
  protected refused(q: string) { if (q === 'KY;') { this.busy = false; this.feed() } else if (q !== 'FA;' && q !== 'IF;') this.dont.add(q) }
  private modeOf(c: string) { return this.ele && this.dt === 0 && (c === '6' || c === '9') ? (c === '6' ? 'USB' : 'LSB') : KM[c] }
  protected msg(m: string) {
    const held = Date.now() < this.hold
    if (/^F[AB]\d{11}$/.test(m)) { if (!held) this.note(m[1] as 'A' | 'B', +m.slice(2)) }
    else if (/^IF\d{11}/.test(m) && m.length >= 33) {
      this.s.rit = parseInt(m.slice(18, 23)) || 0
      this.s.ritOn = m[23] === '1'
      this.s.ptt = m[28] === '1'
      this.s.mode = this.modeOf(m[29]) ?? this.s.mode
      if (!this.ele && m[30] < '2') this.s.vfo = m[30] === '1' ? 'B' : 'A'
      this.s.split = m[32] === '1'
      if (!held && m[30] < '2') this.note(this.s.vfo, +m.slice(2, 13))
    } else if (/^MD\d/.test(m)) this.s.mode = this.modeOf(m[2]) ?? this.s.mode
    else if (/^DT\d/.test(m)) this.dt = +m[2]
    else if (/^AG\d{3,4}$/.test(m)) this.heardAf(m)
    else if (/^KY[012]/.test(m)) { this.busy = m[2] === '1'; if (this.busy) setTimeout(() => this.text.length && this.ask('KY;'), 80); else this.feed() }
  }
  setFreq(v: 'A' | 'B', hz: number) { super.setFreq(v, hz); if (this.k.gap) this.hold = Date.now() + 700; this.cmd(`F${v}${String(Math.round(hz)).padStart(11, '0')};`, 'f') }
  setMode(m: string, data = false) {
    super.setMode(m)
    const side = m === 'LSB' ? 'LSB' : 'USB'
    if (this.ele && data) { this.dt = 0; return this.cmd(`MD${side === 'USB' ? 6 : 9};DT0;`, 'm') }
    if (this.ele && m === 'RTTY' && this.dt === 0) { this.dt = 1; return this.cmd('MD6;DT1;', 'm') }
    if (this.k.data === 'OM' && data) return this.cmd(`OM0${side === 'USB' ? 'D' : 'C'};`, 'm')
    this.cmd(`MD${KMr[m] ?? '2'};` + (this.k.data === 'DA' && (m === 'USB' || m === 'LSB' || m === 'FM') ? `DA${data ? 1 : 0};` : ''), 'm')
  }
  setSplit(on: boolean) {
    super.setSplit(on)
    const a = this.s.vfo === 'A'
    if (this.k.split === 'SP') return this.cmd(`SP${on ? 1 : 0};`)
    this.cmd(this.ele ? (on ? 'FT1;' : 'FR0;') : on ? `FT${a ? 1 : 0};` : `FR${a ? 0 : 1};FT${a ? 0 : 1};`)
  }
  setVfo(v: 'A' | 'B') { if (this.ele) { if (v !== this.s.vfo) this.swap(); this.s.vfo = 'A'; this.push(); return } super.setVfo(v); this.cmd(`${this.k.vfo}${v === 'A' ? 0 : 1};`) }
  swap() { const { freqA: a, freqB: b } = this.s; if (this.ele) { super.swap(); this.cmd('SWT11;') } else { this.setFreq('A', b); this.setFreq('B', a) } }
  ptt(on: boolean) { super.ptt(on); this.cmd(on ? 'TX;' : 'RX;') }
  setRit(hz: number, on: boolean) { super.setRit(hz, on); this.cmd('RC;' + (hz ? `R${hz > 0 ? 'U' : 'D'}${String(Math.abs(hz)).padStart(5, '0')};` : '') + `RT${on ? 1 : 0};`) }
  setFilter(n: boolean) { super.setFilter(n); if (this.ele && !this.cfg.filterNarrow) this.cmd(`BW${this.s.mode === 'CW' ? (n ? '0025' : '0050') : n ? '0200' : '0270'};`) }
  setAnt(n: number) { this.cmd(this.ele ? `AN${n};` : `AN${n}99;`) }
  protected askAf() { this.q.add({ out: this.ele || this.k.gap ? 'AG;' : 'AG0;', wait: 300, set: true }) }
  protected setAf(v: string) { this.cmd(v + ';', 'a') }
  cw(t: string) { const s = t.toUpperCase().replace(/;/g, ''); for (let i = 0; i < s.length; i += 24) this.text.push(s.slice(i, i + 24)); if (!this.busy) this.feed() }
  /** The radio takes 24 characters at a time and says when it has room. */
  private feed() {
    const s = this.text.shift()
    if (s === undefined) return
    const k = this.k.ky
    this.cmd(k === 'two' ? `KY2${s};` : `KY ${k === 'bare' ? s : k === 'left' ? s.padStart(24) : s.padEnd(24)};`)
    if (this.text.length) { this.busy = true; this.q.add({ out: 'KY;', wait: 400, set: true, miss: () => { this.busy = false; this.feed() } }) }
  }
  cwStop() { this.text = []; this.busy = false; this.q.drop(j => /^KY/.test(j.out as string)); this.cmd(this.ele ? 'KY \x04;RX;' : 'KY0;RX;') }
  cwSpeed(w: number) { if (this.hasCw) this.cmd(`KS${String(w).padStart(3, '0')};`, 'w') }
}

const YM: Record<string, string> = { 1: 'LSB', 2: 'USB', 3: 'CW', 4: 'FM', 5: 'AM', 6: 'RTTY', 7: 'CWR', 8: 'LSB', 9: 'RTTYR', A: 'FM', B: 'FM', C: 'USB', D: 'AM' }
const YMr: Record<string, string> = { LSB: '1', USB: '2', CW: '3', FM: '4', AM: '5', RTTY: '6', CWR: '7', RTTYR: '9' }
export class YaesuRig extends AsciiRig {
  hasCw = true
  private n = 0
  private dig = this.x === '8' || this.x === '450' ? 8 : 9
  /** FT says which VFO is shown or not, instead of A or B */
  private rel = this.x === '450'
  protected drv = this.rel ? FT450 : YAESU
  protected txm: [string, keyof Meters, [number, number][]][] = [['RM5', 'po', this.rel ? [[0, 0], [74, 10], [164, 50], [238, 100]] : [[0, 0], [100, 25], [150, 50], [205, 100], [255, 200]]], ['RM4', 'alc', [[0, 0], [255, 100]]], ['RM6', 'swr', [[0, 1], [33, 1.5], [66, 2], [99, 2.5], [132, 3], [255, 6]]]]
  private st = this.x.startsWith('st')
  private text: string[] = []
  private cwT?: NodeJS.Timeout
  private wpm = 28
  protected onOpen() { this.q.clear(); this.every(this.cfg.poll, () => { if (!this.q.idle) return
    if (this.s.power) { if (this.s.power === 'off' && Date.now() - this.txAt > 5000) { this.txAt = Date.now(); this.ask('FA;') } return }
    if (this.still) { if (Date.now() - this.txAt > 400) { this.txAt = Date.now(); this.ask('TX;') } return }
    const i = this.n++ % 7; this.ask(i === 1 ? 'FB;' : i === 2 ? 'MD0;' : i === 3 ? (this.st ? 'ST;' : 'FT;') : i === 4 ? 'TX;' : i === 5 ? 'VS;' : i === 6 ? 'IF;' : 'FA;'); this.extra() }) }
  private ft = false
  private txAt = 0
  protected msg(m: string) {
    if (/^F[AB]\d{8,9}$/.test(m)) { this.dig = m.length - 2; if (Date.now() >= this.hold) this.note(m[1] as 'A' | 'B', +m.slice(2)) }
    else if (/^MD0./.test(m)) { const o = this.s.mode; this.s.mode = YM[m[3]] ?? o; if (o !== this.s.mode) this.retryCtl() }
    else if (/^NA0\d$/.test(m)) this.s.narrow = m[3] === '1'
    else if (/^ST\d$/.test(m)) this.s.split = m[2] !== '0'
    else if (/^FT\d$/.test(m)) { this.ft = m[2] === '1'; this.s.split = this.rel ? this.ft : this.ft !== (this.s.vfo === 'B') }
    else if (/^TX\d$/.test(m)) this.s.ptt = m[2] !== '0'
    else if (/^AG0\d{3}$/.test(m)) this.heardAf(m)
    else if (/^VS\d$/.test(m)) this.s.vfo = m[2] === '1' ? 'B' : 'A'
    else if (/^IF.{3}\d{8,9}[+-]\d{4}/.test(m)) { const i = 5 + this.dig; this.s.rit = +m.slice(i, i + 5); this.s.ritOn = m[i + 5] === '1'; if (Date.now() >= this.hold) this.mem = this.rel && m[i + 8] === '1' }
  }
  /** showing a memory, where a new VFO frequency would not be seen */
  private mem = false
  setFreq(v: 'A' | 'B', hz: number) { super.setFreq(v, hz); if (this.mem) { this.mem = false; this.hold = Date.now() + 600; this.cmd('VM;') } this.cmd(`F${v}${String(Math.round(hz)).padStart(this.dig, '0')};`, 'f') }
  setMode(m: string, data = false) { super.setMode(m); this.cmd(`MD0${data && m === 'LSB' ? '8' : data ? 'C' : YMr[m] ?? '2'};`, 'm') }
  setSplit(on: boolean) { super.setSplit(on); this.cmd(this.st ? `ST${on ? 1 : 0};` : this.rel ? `FT${on ? 1 : 0};` : on === (this.s.vfo === 'A') ? 'FT3;' : 'FT2;') }
  setVfo(v: 'A' | 'B') { super.setVfo(v); this.cmd(`VS${v === 'A' ? 0 : 1};`) }
  swap() { super.swap(); this.cmd('SV;') }
  ptt(on: boolean) { super.ptt(on); this.cmd(`TX${on ? 1 : 0};`) }
  setRit(hz: number, on: boolean) { super.setRit(hz, on); this.cmd('RC;' + (hz ? `R${hz > 0 ? 'U' : 'D'}${String(Math.abs(hz)).padStart(4, '0')};` : '') + `RT${on ? 1 : 0};`) }
  setFilter(n: boolean) { super.setFilter(n); if (!this.cfg.filterNarrow) this.cmd(`NA0${n ? 1 : 0};`) }
  setAnt(n: number) { this.cmd(`AN0${n};`) }
  sending() { return this.query('TX').then(m => (m === null ? this.s.ptt : m !== '0')) }
  protected askAf() { this.q.add({ out: 'AG0;', wait: 300, set: true }) }
  protected setAf(v: string) { this.cmd(v + ';', 'a') }
  cwSpeed(w: number) { this.wpm = w; this.cmd(`KS${String(w).padStart(3, '0')};`, 'w') }
  /** No text command here, so the text goes to keyer memory 1 and that gets played. */
  cw(t: string) {
    let s = t.toUpperCase().replace(/[;}]/g, '')
    const n = this.rel ? 40 : 50
    while (s.length > n) { const i = s.lastIndexOf(' ', n) > 0 ? s.lastIndexOf(' ', n) : n; this.text.push(s.slice(0, i)); s = s.slice(i).trimStart() }
    if (s) this.text.push(s)
    if (!this.cwT) this.play()
  }
  private play() {
    const s = this.text.shift()
    this.cwT = undefined
    if (!s) return
    this.cmd(`KM1${s};KY${this.x === 'st1' ? 1 : 6};`)
    this.cwT = setTimeout(() => this.play(), cwMs(s, this.wpm) + 120)
  }
  cwStop() { clearTimeout(this.cwT); this.cwT = undefined; this.text = []; this.cmd('KY0;TX0;') }
  close() { clearTimeout(this.cwT); super.close() }
}

// ---- FT-450 and FT-450D, with memories and menu
const MM = Object.fromEntries(Object.entries(MEM_MODE).map(([a, b]) => [b, a]))
export class Ft450Rig extends YaesuRig {
  protected S: [number, number][] = [[0, -54], [18, -48], [151, 0], [255, 60]]
  readonly hasMem = true
  readonly hasMenu = true
  protected onOpen() { this.clearCtl(); super.onOpen() }
  readMem(n: number): Promise<MemCh | null> {
    return this.query('MR' + String(n).padStart(3, '0')).then(m => {
      const x = m && /^(\d{8})([+-]\d{4})([01])[01](.).(\d)(\d\d)(\d)/.exec(m)
      return x && +x[1] >= 30000 ? { n, freq: +x[1], rit: +x[2], ritOn: x[3] === '1', mode: MM[x[4]] ?? 'USB', ct: +x[5], tone: +x[6], shift: +x[7] } : null
    })
  }
  async writeMem(m: MemCh) {
    const z = (v: number, d: number) => String(Math.round(Math.abs(v))).padStart(d, '0')
    this.cmd(`MW${z(m.n, 3)}${z(m.freq, 8)}${m.rit < 0 ? '-' : '+'}${z(m.rit, 4)}${m.ritOn ? 1 : 0}0${MEM_MODE[m.mode] ?? '2'}0${m.ct}${z(m.tone, 2)}${m.shift};`)
    const got = await this.readMem(m.n)
    return got?.freq === Math.round(m.freq)
  }
  recallMem(n: number) { this.cmd(`MC${String(n).padStart(3, '0')};`) }
  readMenu(n: number) { return this.query('EX' + String(n).padStart(3, '0')).then(m => (m && /^[+-]?\d+$/.test(m) ? m : null)) }
  async writeMenu(n: number, raw: string) { this.cmd(`EX${String(n).padStart(3, '0')}${raw};`); return this.readMenu(n) }
  /** It needs one command to wake up and a second or so before the real one. */
  power(on: boolean) {
    clearTimeout(this.pw)
    this.q.clear()
    if (!on) {
      this.link?.write('PS0;')
      this.deaf = Date.now() + 2500; this.s.power = 'off'; this.s.connected = false; this.s.error = undefined
      return this.push()
    }
    this.s.power = 'waking'; this.s.error = undefined; this.push()
    // other programs on a shared port can spoil the timing, so give it a few goes
    let n = 0
    const go = () => {
      if (!this.s.power) return
      if (++n > 4) { this.s.power = 'off'; this.s.error = 'The radio did not turn on. Check that it has power.'; return this.push() }
      this.link?.write('PS1;')
      this.pw = setTimeout(() => { this.link?.write('PS1;'); this.pw = setTimeout(() => { this.link?.write('FA;'); this.pw = setTimeout(go, 1500) }, 2500) }, 1200)
    }
    go()
  }
  private pw?: NodeJS.Timeout
  /** the last few answers can still be on their way when it goes off */
  private deaf = 0
  protected heard() { if (this.s.power && Date.now() < this.deaf) return; this.s.power = undefined; super.heard() }
  close() { clearTimeout(this.pw); super.close() }
}

// ---- Hamlib rigctld
export class HamlibRig extends Rig {
  hasCw = true
  private q: { c: string; n: number; f: (l: string[]) => void }[] = []
  private got: string[] = []
  private txt = ''
  private busy = 0
  constructor(nr: number, c: RigCfg) { super(nr, c); this.attach(new Link({ tcp: { host: c.host, port: c.tcpPort } })) }
  private ask(c: string, n = 0, f: (l: string[]) => void = () => {}) { this.q.push({ c, n, f }); if (this.q.length === 1) this.go() }
  private go() { const h = this.q[0]; if (h) { this.busy = Date.now(); this.link?.write(h.c + '\n') } }
  protected onOpen() {
    this.q = []; this.got = []; this.txt = ''
    let i = 0
    this.every(this.cfg.poll, () => {
      if (this.q.length) { if (Date.now() - this.busy > 4000) { this.q = []; this.got = [] } return }
      this.ask('f', 1, l => { if (+l[0] && Date.now() >= this.hold) this.note(this.s.vfo, +l[0]) })
      const k = i++ % 4
      if (k === 0) this.ask('m', 2, l => { const m = l[0]; this.s.mode = m === 'PKTUSB' ? 'USB' : m === 'PKTLSB' ? 'LSB' : m || this.s.mode })
      if (k === 1) this.ask('s', 2, l => { this.s.split = l[0] === '1' })
      if (k === 2) this.ask('t', 1, l => { this.s.ptt = l[0] !== '0' })
      if (k === 3 && this.s.split) this.ask('i', 1, l => { if (+l[0]) this.note(this.s.vfo === 'A' ? 'B' : 'A', +l[0]) })
    })
  }
  protected onData(d: Buffer) {
    this.heard()
    this.txt += d.toString()
    for (let i = this.txt.indexOf('\n'); i >= 0; i = this.txt.indexOf('\n')) {
      const l = this.txt.slice(0, i).trim(); this.txt = this.txt.slice(i + 1)
      const h = this.q[0]
      if (!h) continue
      const err = /^RPRT/.test(l)
      if (!err) this.got.push(l)
      if (err || (h.n && this.got.length >= h.n)) { const g = this.got; this.got = []; this.q.shift(); if (!err) h.f(g); this.go() }
    }
    this.push()
  }
  level() { return new Promise<number | null>(ok => { const t = setTimeout(() => ok(null), 1000); this.ask('l STRENGTH', 1, l => { clearTimeout(t); ok(Number.isNaN(+l[0]) ? null : +l[0]) }) }) }
  where() { return new Promise<number | null>(ok => { const t = setTimeout(() => ok(null), 1000); this.ask('f', 1, l => { clearTimeout(t); ok(+l[0] || null) }) }) }
  watch() { super.watch(); this.level().then(s => { if (s !== null) this.emit('meter', { s }) }) }
  setFreq(v: 'A' | 'B', hz: number) { super.setFreq(v, hz); if (v === this.s.vfo) this.ask(`F ${Math.round(hz)}`); else this.ask(`I ${Math.round(hz)}`) }
  setMode(m: string, data = false) { super.setMode(m); this.ask(`M ${data ? 'PKT' : ''}${m} 0`) }
  setSplit(on: boolean) { super.setSplit(on); this.ask(`S ${on ? 1 : 0} ${this.s.vfo === 'A' ? 'VFOB' : 'VFOA'}`) }
  setVfo(v: 'A' | 'B') { super.setVfo(v); this.ask(`V VFO${v}`) }
  swap() { super.swap(); this.ask('G XCHG') }
  ptt(on: boolean) { super.ptt(on); this.ask(`T ${on ? 1 : 0}`) }
  setRit(hz: number, on: boolean) { super.setRit(hz, on); this.ask(`J ${on ? hz : 0}`) }
  setAnt(n: number) { this.ask(`Y ${n} 0`) }
  cw(t: string) { this.ask('b ' + t.replace(/[\r\n]/g, ' ')) }
  cwStop() { this.ask('\\stop_morse') }
  cwSpeed(w: number) { this.ask(`L KEYSPD ${w}`) }
  raw(t: string | Uint8Array) { this.ask(`w ${typeof t === 'string' ? t : Buffer.from(t).toString('latin1')}`) }
}

// ---- FlexRadio network api
export class FlexRig extends Rig {
  hasCw = true
  private c = 0
  private txt = ''
  private slices = new Map<number, Record<string, string>>()
  constructor(nr: number, c: RigCfg) { super(nr, c); this.attach(new Link({ tcp: { host: c.host, port: c.tcpPort || 4992 } })) }
  private cmd(s: string) { this.link?.write(`C${++this.c}|${s}\n`) }
  protected onOpen() { this.cmd('client program HamDesk'); this.cmd('sub slice all'); this.cmd('sub tx all'); this.every(5000, () => this.cmd('ping')) }
  private pick() { const a = [...this.slices.entries()].filter(([, s]) => s.in_use !== '0').sort((x, y) => x[0] - y[0]); return a[this.nr - 1] ? [a[this.nr - 1], a[this.nr]] as const : [a[0], a[1]] as const }
  protected patience = 13000
  protected onData(d: Buffer) {
    this.heard()
    this.txt += d.toString()
    const L = this.txt.split('\n'); this.txt = L.pop() ?? ''
    for (const l of L) {
      const m = l.match(/\|slice (\d+) (.*)/)
      if (m) { const o = this.slices.get(+m[1]) ?? {}; for (const kv of m[2].split(' ')) { const [k, v] = kv.split('='); if (v !== undefined) o[k] = v } this.slices.set(+m[1], o) }
      const t = l.match(/\|interlock .*state=(\w+)/)
      if (t) this.s.ptt = t[1] === 'TRANSMITTING'
    }
    const [a, b] = this.pick()
    if (a && Date.now() >= this.hold) {
      if (a[1].RF_frequency) this.s.freqA = Math.round(+a[1].RF_frequency * 1e6)
      this.s.mode = ({ DIGU: 'USB', DIGL: 'LSB' } as Record<string, string>)[a[1].mode] ?? a[1].mode ?? this.s.mode
      this.s.rit = +a[1].rit_freq || 0; this.s.ritOn = a[1].rit_on === '1'
      if (b?.[1].RF_frequency) this.s.freqB = Math.round(+b[1].RF_frequency * 1e6)
      this.s.split = b?.[1].tx === '1'
    }
    this.push()
  }
  setFreq(v: 'A' | 'B', hz: number) { super.setFreq(v, hz); const s = this.pick()[v === 'A' ? 0 : 1]; if (s) this.cmd(`slice tune ${s[0]} ${(hz / 1e6).toFixed(6)} autopan=1`) }
  setMode(m: string, data = false) { super.setMode(m); const s = this.pick()[0]; if (s) this.cmd(`slice set ${s[0]} mode=${data ? (m === 'LSB' ? 'DIGL' : 'DIGU') : m}`) }
  setSplit(on: boolean) { super.setSplit(on); const [a, b] = this.pick(); const s = on ? b : a; if (s) this.cmd(`slice set ${s[0]} tx=1`) }
  ptt(on: boolean) { super.ptt(on); this.cmd(`xmit ${on ? 1 : 0}`) }
  setRit(hz: number, on: boolean) { super.setRit(hz, on); const s = this.pick()[0]; if (s) this.cmd(`slice set ${s[0]} rit_on=${on ? 1 : 0} rit_freq=${hz}`) }
  cw(t: string) { this.cmd(`cwx send "${t.replace(/ /g, '\x7f').replace(/"/g, '')}"`) }
  cwStop() { this.cmd('cwx clear') }
  cwSpeed(w: number) { this.cmd(`cwx wpm ${w}`) }
  raw(t: string | Uint8Array) { this.cmd(String(t)) }
  /** Puts a spot on the panadapter. */
  spot(call: string, hz: number, color: string) { this.cmd(`spot add rx_freq=${(hz / 1e6).toFixed(6)} callsign=${call} color=${color} lifetime_seconds=1800`) }
}

// ---- TCI
export class TciRig extends Rig {
  hasCw = true
  private ws?: WebSocket
  private dead = false
  private re?: NodeJS.Timeout
  constructor(nr: number, c: RigCfg) { super(nr, c); this.open() }
  private open() {
    if (this.dead) return
    const w = new WebSocket(`ws://${this.cfg.host}:${this.cfg.tcpPort || 40001}`)
    this.ws = w
    w.on('open', () => { this.s.connected = true; this.s.error = undefined; this.push() })
    w.on('message', d => { for (const m of d.toString().split(';')) this.msg(m.trim()); this.push() })
    w.on('error', e => { this.s.error = e.message })
    w.on('close', () => { this.s.connected = false; this.push(); if (!this.dead) this.re = setTimeout(() => this.open(), 3000) })
  }
  private msg(m: string) {
    const i = m.indexOf(':'); if (i < 0) return
    const k = m.slice(0, i).toLowerCase(), a = m.slice(i + 1).split(',')
    if (+a[0] !== this.nr - 1 && !['cw_macros_speed'].includes(k)) return
    if (k === 'vfo' && Date.now() >= this.hold) this.note(a[1] === '0' ? 'A' : 'B', +a[2])
    if (k === 'modulation') this.s.mode = ({ DIGU: 'USB', DIGL: 'LSB', NFM: 'FM' } as Record<string, string>)[a[1].toUpperCase()] ?? a[1].toUpperCase()
    if (k === 'trx') this.s.ptt = a[1] === 'true'
    if (k === 'split_enable') this.s.split = a[1] === 'true'
    if (k === 'rit_enable') this.s.ritOn = a[1] === 'true'
    if (k === 'rit_offset') this.s.rit = +a[1]
  }
  private cmd(s: string) { if (this.ws?.readyState === 1) this.ws.send(s + ';') }
  private get t() { return this.nr - 1 }
  setFreq(v: 'A' | 'B', hz: number) { super.setFreq(v, hz); this.cmd(`vfo:${this.t},${v === 'A' ? 0 : 1},${Math.round(hz)}`) }
  setMode(m: string, data = false) { super.setMode(m); this.cmd(`modulation:${this.t},${m === 'RTTY' || (data && m === 'LSB') ? 'digl' : data ? 'digu' : m.toLowerCase()}`) }
  setSplit(on: boolean) { super.setSplit(on); this.cmd(`split_enable:${this.t},${on}`) }
  ptt(on: boolean) { super.ptt(on); this.cmd(`trx:${this.t},${on}`) }
  setRit(hz: number, on: boolean) { super.setRit(hz, on); this.cmd(`rit_offset:${this.t},${hz}`); this.cmd(`rit_enable:${this.t},${on}`) }
  cw(t: string) { this.cmd(`cw_macros:${this.t},${t.replace(/:/g, '^').replace(/,/g, '~').replace(/;/g, '*')}`) }
  cwStop() { this.cmd('cw_macros_stop') }
  cwSpeed(w: number) { this.cmd(`cw_macros_speed:${w}`) }
  raw(t: string | Uint8Array) { this.cmd(String(t).replace(/;$/, '')) }
  spot(call: string, hz: number, color: string) { this.cmd(`spot:${call},cw,${Math.round(hz)},${parseInt(color.slice(1), 16)},`) }
  close() { this.dead = true; clearTimeout(this.re); this.ws?.close(); super.close() }
}

export function makeRig(nr: number, c: RigCfg, x = ''): Rig | null {
  switch (c.kind) {
    case 'sim': return new SimRig(nr, c)
    case 'icom': return new CivRig(nr, c, x)
    case 'kenwood': case 'elecraft': return new KenwoodRig(nr, c, x)
    case 'yaesu': return x === '450' ? new Ft450Rig(nr, c, x) : new YaesuRig(nr, c, x || '9')
    case 'yaesu5': return x === '736' ? new Ft736Rig(nr, c) : new YaesuAckRig(nr, c, x)
    case 'yaesuold': return new OldYaesuRig(nr, c, x)
    case 'tentec': return x === 'orion' ? new OrionRig(nr, c) : new TenTecRig(nr, c, x)
    case 'alinco': return new AlincoRig(nr, c)
    case 'flex': return new FlexRig(nr, c)
    case 'tci': return new TciRig(nr, c)
    case 'hamlib': return new HamlibRig(nr, c)
    default: return null
  }
}
