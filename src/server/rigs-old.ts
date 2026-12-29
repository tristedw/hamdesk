// Radios with binary or odd protocols: older Yaesu, Ten-Tec, Alinco.
import type { RigCfg } from '../core/settings.ts'
import { bandOf } from '../core/bands.ts'
import { Queue, Rig, bcd, serialOrTcp, unbcd } from './rig.ts'

const be = (b: number[], i: number, n: number) => { let v = 0; for (let k = 0; k < n; k++) v = v * 256 + (b[i + k] ?? 0); return v }
const bcdBe = (b: number[], i: number, n: number) => +b.slice(i, i + n).map(x => x.toString(16).padStart(2, '0')).join('') || 0

/** Reads answers of a known length, one question at a time. */
abstract class BlockRig extends Rig {
  private b: number[] = []
  private want = 0
  private got?: (b: number[]) => void
  protected q = new Queue(b => { this.b = []; this.link?.write(Uint8Array.from(b as number[])) })
  protected byte = (10 + (this.cfg.port.stop === 2 ? 1 : 0)) * 1000 / this.cfg.port.baud
  protected ask(out: number[], want: number, got: (b: number[]) => void, set = false, key = '', now = false) {
    this.q.add({ out, set, key, now, wait: Math.round((out.length + want) * this.byte * 1.4 + 200), miss: () => { this.want = 0 } })
    this.jobs.set(out, { want, got })
  }
  private jobs = new WeakMap<object, { want: number; got: (b: number[]) => void }>()
  protected tell(out: number[], key = '', gap = 50) { this.q.add({ out, set: true, key, wait: 0, gap: Math.round(out.length * this.byte) + gap }) }
  protected onData(d: Buffer) {
    const j = this.q.cur && this.jobs.get(this.q.cur.out as object)
    if (!j) return
    this.want = j.want; this.got = j.got
    this.b.push(...d)
    if (this.b.length < this.want) return
    const b = this.b.slice(0, this.want)
    this.b = []
    this.heard()
    this.got(b)
    this.push()
    this.q.done()
  }
  close() { this.q.clear(); super.close() }
}

// ---- FT-817 family and FT-847
const Y5: Record<number, string> = { 0: 'LSB', 1: 'USB', 2: 'CW', 3: 'CWR', 4: 'AM', 6: 'FM', 8: 'FM', 0x0a: 'RTTY', 0x0c: 'USB' }
const Y5r: Record<string, number> = { LSB: 0, USB: 1, CW: 2, CWR: 3, AM: 4, FM: 8, RTTY: 0x0a }
export class YaesuAckRig extends BlockRig {
  private big: boolean
  private n = 0
  constructor(nr: number, c: RigCfg, x: string) { super(nr, c); this.big = x === '847'; this.attach(serialOrTcp(c)) }
  /** The 817 family answers every change with one byte, the 847 does not. */
  private set(b: number[], key = '') { if (this.big) this.tell(b, key, 20); else this.ask(b, 1, () => {}, true, key) }
  protected onOpen() {
    this.q.clear()
    if (this.big) this.tell([0, 0, 0, 0, 0])
    this.every(Math.max(150, this.cfg.poll), () => {
      if (!this.q.idle) return
      if (!this.big && this.n++ % 3 === 2) return this.ask([0, 0, 0, 0, 0xf7], 1, b => { this.s.ptt = b[0] !== 0xff && !(b[0] & 0x80); if (this.s.ptt) this.s.split = !(b[0] & 0x20) })
      this.ask([0, 0, 0, 0, 3], 5, b => {
        const hz = bcdBe(b, 0, 4) * 10
        if (Date.now() >= this.hold && bandOf(hz)) this.note(this.s.vfo, hz)
        this.s.mode = Y5[b[4] & 0x7f] ?? this.s.mode
        if (b[4] & 0x80) this.s.narrow = true; else if (this.s.mode === 'CW') this.s.narrow = false
      })
    })
  }
  private flip() { this.set([0, 0, 0, 0, 0x81]) }
  setFreq(v: 'A' | 'B', hz: number) {
    super.setFreq(v, hz); this.hold = Date.now() + 500
    const f = [...bcd(Math.round(hz / 10), 4)].reverse(), other = v !== this.s.vfo && !this.big
    if (this.big && v !== this.s.vfo) return
    if (other) this.flip()
    this.set([...f, 1], other ? '' : 'f')
    if (other) this.flip()
  }
  setMode(m: string, data = false) { super.setMode(m); this.set([data ? 0x0a : Y5r[m] ?? 1, 0, 0, 0, 7], 'm') }
  setSplit(on: boolean) { super.setSplit(on); if (!this.big) this.set([0, 0, 0, 0, on ? 0x02 : 0x82]) }
  setVfo(v: 'A' | 'B') { if (v !== this.s.vfo && !this.big) this.flip(); super.setVfo(v) }
  swap() { const { freqA: a, freqB: b } = this.s; this.setFreq('A', b); this.setFreq('B', a) }
  setRit(hz: number, on: boolean) {
    super.setRit(hz, on)
    if (this.big) return
    this.set([hz < 0 ? 1 : 0, 0, ...[...bcd(Math.round(Math.abs(hz) / 10), 2)].reverse(), 0xf5], 'r')
    this.set([0, 0, 0, 0, on ? 0x05 : 0x85], 'ro')
  }
  ptt(on: boolean) { super.ptt(on); this.set([0, 0, 0, 0, on ? 0x08 : 0x88]) }
}

// ---- FT-736R. Takes orders, never answers.
export class Ft736Rig extends BlockRig {
  protected mute = true
  constructor(nr: number, c: RigCfg) { super(nr, c); this.attach(serialOrTcp(c)) }
  protected onOpen() { this.q.clear(); this.tell([0, 0, 0, 0, 0]) }
  setFreq(v: 'A' | 'B', hz: number) {
    super.setFreq(v, hz)
    const f = [...bcd(Math.round(hz / 10), 4)].reverse()
    if (hz >= 1.2e9) f[0] = (f[0] & 0x0f) | 0xc0
    if (v === this.s.vfo) this.tell([...f, this.s.split ? 0x1e : 0x01], 'f'); else if (this.s.split) this.tell([...f, 0x2e], 'g')
  }
  setMode(m: string) { super.setMode(m); this.tell([({ LSB: 0, USB: 1, CW: 2, FM: 8 } as Record<string, number>)[m] ?? 1, 0, 0, 0, this.s.split ? 0x17 : 0x07], 'm') }
  setSplit(on: boolean) { super.setSplit(on); this.tell([0, 0, 0, 0, on ? 0x0e : 0x8e]) }
  swap() { const { freqA: a, freqB: b } = this.s; this.setFreq('A', b); this.setFreq('B', a) }
  ptt(on: boolean) { super.ptt(on); this.tell([0, 0, 0, 0, on ? 0x08 : 0x88]) }
  close() { this.link?.write(Uint8Array.from([0x80, 0x80, 0x80, 0x80, 0x80])); super.close() }
}

// ---- Yaesu from the 80s and 90s: orders end in the opcode, status comes back as one block
type St = Rig['s']
interface Old {
  /** what to ask for, how many bytes come back, and what they mean */
  read: [number[], number, (b: number[], s: St, note: (v: 'A' | 'B', hz: number) => void) => void][]
  /** opcode that sets the second vfo without switching to it */
  b?: number
  every?: number
  mode?: Record<string, number>
  gap?: number
  /** wants an echo and an OK around every order, see Handshake */
  shake?: '767' | '980'
}
const M7: Record<number, string> = { 0: 'LSB', 1: 'USB', 2: 'CW', 3: 'AM', 4: 'FM', 5: 'RTTY', 6: 'USB' }
const M920: Record<number, string> = { 0: 'LSB', 1: 'CW', 2: 'AM', 3: 'FM', 4: 'RTTY', 5: 'USB', 6: 'FM', 0x40: 'USB', 0x41: 'CW' }
const M747: Record<number, string> = { 1: 'FM', 2: 'AM', 4: 'CW', 8: 'USB', 0x10: 'LSB' }
const M757: Record<number, string> = { 0: 'LSB', 1: 'USB', 2: 'CW', 3: 'CW', 4: 'AM', 5: 'FM' }
const M100: Record<number, string> = { 0: 'LSB', 1: 'USB', 2: 'CW', 3: 'CWR', 4: 'AM', 5: 'RTTY', 6: 'FM', 7: 'FM' }
const M980: Record<number, string> = { 0: 'LSB', 1: 'USB', 2: 'CW', 3: 'CW', 4: 'AM', 5: 'AM', 6: 'RTTY', 7: 'FM' }
const pick = (s: St, m: string | undefined) => { if (m) s.mode = m }
const vfoIs = (s: St, b: boolean) => { s.vfo = b ? 'B' : 'A' }
const both990 = (o: number): Old['read'][0][2] => (b, s, n) => { n('A', be(b, o + 1, 3) * 10); n('B', be(b, o + 17, 3) * 10); pick(s, M7[b[o + (s.vfo === 'B' ? 23 : 7)]]) }
const f890: Old = { read: [
  [[0, 0, 0, 3, 0x10], 18, (b, s, n) => { n('A', be(b, 1, 3) * 10); n('B', be(b, 10, 3) * 10); const o = s.vfo === 'B' ? 9 : 0; pick(s, M7[b[6 + o] & 7]); s.narrow = !!(b[8 + o] & 0xc0) }],
  [[0, 0, 0, 0, 0xfa], 5, (b, s) => { s.split = !!(b[0] & 4); if (b[0] & 0x80) vfoIs(s, !!(b[0] & 0x40)); s.ptt = !!(b[2] & 0x80) }],
] }
export const OLD: Record<string, Old> = {
  '1000MP': { b: 0x8a, read: [
    [[0, 0, 0, 3, 0x10], 32, (b, s, n) => { n('A', Math.round(be(b, 1, 4) * 10 / 16)); n('B', Math.round(be(b, 17, 4) * 10 / 16)); pick(s, M7[b[s.vfo === 'B' ? 23 : 7] & 7]) }],
    [[0, 0, 0, 0, 0xfa], 5, (b, s) => { s.split = !!(b[0] & 1); vfoIs(s, !!(b[0] & 0x10)) }],
  ] },
  '1000D': { b: 0x8a, read: [[[0, 0, 0, 3, 0x10], 32, both990(0)], [[0, 0, 0, 0, 0xfa], 5, (b, s) => { s.split = !!(b[0] & 1); s.ptt = !!(b[0] & 0x80) }]] },
  '990': { read: [[[0, 0, 0, 3, 0x10], 32, both990(0)], [[0, 0, 0, 0, 0xfa], 5, (b, s) => { s.split = !!(b[0] & 1); vfoIs(s, !!(b[0] & 2)); s.ptt = !!(b[0] & 0x80) }]] },
  // early firmware sends its whole memory whatever was asked
  '990a': { every: 1000, read: [[[0, 0, 0, 0, 0x10], 1508, (b, s, n) => { s.split = !!(b[0] & 1); vfoIs(s, !!(b[0] & 2)); s.ptt = !!(b[0] & 0x80); both990(36)(b, s, n) }]] },
  '920': { b: 0x8a, gap: 80, read: [
    [[0, 0, 0, 3, 0x10], 28, (b, s, n) => { n('A', be(b, 1, 4)); n('B', be(b, 15, 4)); const m = b[s.vfo === 'B' ? 21 : 7]; pick(s, M920[m & 0x47]); s.narrow = !!(m & 0x80) }],
    [[0, 0, 0, 1, 0xfa], 8, (b, s) => { const v = b[0] & 3; s.split = v === 1 || v === 2; vfoIs(s, v >= 2); s.ptt = !!(b[0] & 0x80) }],
  ] },
  '890': f890,
  '600': { read: [[[0, 0, 0, 2, 0x10], 19, (b, s, n) => { n(s.vfo, be(b, 2, 3) * 10); pick(s, ({ ...M7, 2: 'CW', 3: 'CW', 4: 'AM', 5: 'RTTY' } as Record<number, string>)[b[7]]) }]] },
  '100': { mode: { CWR: 3, FM: 6, RTTY: 5 }, read: [
    [[0, 0, 0, 0, 0x10], 32, (b, s, n) => { n(s.vfo, Math.round(be(b, 1, 4) * 1.25)); pick(s, M100[b[5] & 15]); s.narrow = b[5] >> 4 > 1 }],
    [[0, 0, 0, 1, 0xfa], 8, (b, s) => { s.split = !!(b[0] & 1); vfoIs(s, !!(b[1] & 4)); s.ptt = !!(b[0] & 0x80) }],
  ] },
  '747': { every: 1500, read: [[[0, 0, 0, 0, 0x10], 344, (b, s, n) => { s.split = !!(b[0] & 2); vfoIs(s, !!(b[0] & 8)); n(s.vfo, bcdBe(b, 1, 4)); n('A', bcdBe(b, 9, 4)); n('B', bcdBe(b, 17, 4)); pick(s, M747[b[24] & 0x1f]); s.narrow = !!(b[24] & 0x80) }]] },
  '757': { every: 500, mode: { AM: 4, FM: 5 }, read: [[[0, 0, 0, 0, 0x10], 75, (b, s, n) => { vfoIs(s, !!(b[0] & 8)); s.ptt = !!(b[0] & 0x20); n('A', unbcd(b.slice(10, 14)) * 10); n('B', unbcd(b.slice(15, 19)) * 10); n(s.vfo, unbcd(b.slice(5, 9)) * 10); pick(s, M757[b[9]]) }]] },
  // the first FT-757GX takes orders only
  '757a': { read: [] },
  '767': { every: 700, shake: '767', read: [] },
  '980': { every: 1200, shake: '980', read: [] },
}
const OM: Record<string, number> = { LSB: 0, USB: 1, CW: 2, AM: 4, FM: 6, RTTY: 8 }

export class OldYaesuRig extends BlockRig {
  private o: Old
  private n = 0
  private flags = 0
  private cat = false
  constructor(nr: number, c: RigCfg, x: string) { super(nr, c); this.o = OLD[x] ?? OLD['1000MP']; this.patience = 9000; this.mute = !this.o.read.length && !this.o.shake; this.attach(serialOrTcp(c)) }
  protected onOpen() {
    this.q.clear(); this.cat = false
    const o = this.o
    this.every(Math.max(this.cfg.poll, o.every ?? 200), () => {
      if (!this.q.idle) return
      if (o.shake) return this.cat ? this.shake([0, 0, 0, 0, 1]) : this.shake([0, 0, 0, 0, 0])
      const r = o.read[this.n++ % o.read.length]
      if (r) this.ask(r[0], r[1], b => r[2](b, this.s, (v, hz) => { if (Date.now() >= this.hold && hz >= 100000 && hz < 5e8) this.note(v, hz) }))
    })
  }
  private op(b: number[], key = '') { if (this.o.shake) this.shake(b, true, key); else this.tell(b, key, this.o.gap ?? 50) }
  /** 767 and 980: the radio echoes the order, we send OK, then it answers with status. */
  private shake(b: number[], set = false, key = '') {
    const seven = this.o.shake === '767', op = b[4], sub = b[3]
    const len = op < 2 ? (seven ? 86 : 148) : op === 0x0a ? (seven ? (sub <= 0x15 ? 8 : sub === 0x60 ? 68 : sub === 0x70 || sub === 0x80 ? 5 : 26) : 22) : 5
    this.ask(b, 5, e => {
      if (e.some((x, i) => x !== b[i])) return
      this.ask([0, 0, 0, 0, 0x0b], len, r => {
        // the 767 sends its block back to front
        if (seven) this.see767(r.reverse()); else this.see980(r)
      }, true, '', true)
    }, set, key)
  }
  private fresh(v: 'A' | 'B', hz: number) { if (Date.now() >= this.hold) this.note(v, hz) }
  private see767(r: number[]) {
    this.flags = r[0]
    this.cat = !!(r[0] & 0x80)
    this.s.ptt = !!(r[0] & 1); this.s.split = !!(r[0] & 8); vfoIs(this.s, !!(r[0] & 0x10))
    if (r.length >= 5) this.fresh(this.s.vfo, bcdBe(r, 1, 4))
    if (r.length >= 8) pick(this.s, M7[r[6] & 7])
    if (r.length >= 26) { this.fresh('A', bcdBe(r, 14, 4)); this.fresh('B', bcdBe(r, 20, 4)) }
  }
  private see980(r: number[]) {
    const t = r.slice(-7)
    if (r.length === 148) this.cat = r[121] !== 0
    if (r.length < 7) return this.fresh('A', unbcd(r.slice(0, 4)) * 10)
    this.s.ptt = !!(t[6] & 1); this.s.split = !!(t[6] & 8)
    this.fresh('A', unbcd(t.slice(2, 6)) * 10); pick(this.s, M980[t[1]])
  }
  setFreq(v: 'A' | 'B', hz: number) {
    super.setFreq(v, hz); this.hold = Date.now() + Math.max(700, (this.o.every ?? 0) + 400)
    const f = bcd(Math.round(hz / 10), 4), o = this.o
    if (o.shake === '980') { if (v === 'A') this.op([...f, 8], 'f'); return }
    const set = o.shake ? 8 : 0x0a, sel = o.shake ? 9 : 5
    if (o.b) return this.op([...f, v === 'A' ? 0x0a : o.b], 'f' + v)
    if (v === this.s.vfo) return this.op([...f, set], 'f')
    this.op([0, 0, 0, v === 'A' ? 0 : 1, sel]); this.op([...f, set]); this.op([0, 0, 0, v === 'A' ? 1 : 0, sel])
  }
  setMode(m: string) {
    super.setMode(m)
    if (this.o.shake === '767') return this.op([0, 0, 0, ({ LSB: 0x10, USB: 0x11, CW: 0x12, AM: 0x13, FM: 0x14, RTTY: 0x15 } as Record<string, number>)[m] ?? 0x11, 0x0a], 'm')
    if (this.o.shake === '980') return this.op([0, 0, 0, ({ LSB: 0x10, USB: 0x11, CW: 0x12, AM: 0x14, RTTY: 0x16, FM: 0x17 } as Record<string, number>)[m] ?? 0x11, 0x0a], 'm')
    this.op([0, 0, 0, (this.o.mode?.[m] ?? OM[m] ?? 1) + (this.o.b && this.s.vfo === 'B' ? 0x80 : 0), 0x0c], 'm')
  }
  setSplit(on: boolean) {
    const was = this.s.split
    super.setSplit(on)
    // the 767 has only a toggle
    if (this.o.shake === '767') { if (was !== on) this.op([0, 0, 0, 0x30, 0x0a]) } else if (!this.o.shake) this.op([0, 0, 0, on ? 1 : 0, 1])
  }
  setVfo(v: 'A' | 'B') { super.setVfo(v); if (this.o.shake !== '980') this.op([0, 0, 0, v === 'A' ? 0 : 1, this.o.shake ? 9 : 5]) }
  swap() { const { freqA: a, freqB: b } = this.s; this.setFreq('A', b); this.setFreq('B', a) }
  ptt(on: boolean) { super.ptt(on); if (!this.o.shake) this.op([0, 0, 0, on ? 1 : 0, 0x0f]) }
  setRit(hz: number, on: boolean) {
    super.setRit(hz, on)
    if (this.o.shake || !this.o.read.length) return
    if (!this.o.every) this.op([...bcd(Math.round(Math.abs(hz) / 10), 2), hz < 0 ? 0xff : 0, 0xff, 9], 'r')
    this.op([0, 0, 0, on ? 1 : 0, 9], 'ro')
  }
  setFilter(n: boolean) { super.setFilter(n); if (!this.cfg.filterNarrow && !this.o.shake && !this.o.b && this.s.mode === 'CW') this.op([0, 0, 0, n ? 3 : 2, 0x0c], 'm') }
  close() { if (this.o.shake && this.cat) this.link?.write(Uint8Array.from([0, 0, 0, this.o.shake === '767' ? 1 : 0, 0])); super.close() }
}

// ---- Ten-Tec Jupiter, Argonaut V, Omni VII: letters with binary numbers
const TT: Record<string, string> = { 0: 'AM', 1: 'USB', 2: 'LSB', 3: 'CW', 4: 'FM', 5: 'CWR', 6: 'RTTY' }
const TTr: Record<string, string> = { AM: '0', USB: '1', LSB: '2', CW: '3', FM: '4', CWR: '3', RTTY: '2' }
const TTLEN: Record<string, number> = { A: 6, B: 6, M: 4, O: 3, N: 3, G: 2, Z: 2, C: 4 }
export class TenTecRig extends Rig {
  private b: number[] = []
  private n = 0
  private modes = ['1', '1']
  private q = new Queue(b => { this.link?.write(typeof b === 'string' ? b : Uint8Array.from(b)) })
  constructor(nr: number, c: RigCfg, private x: string) { super(nr, c); this.attach(serialOrTcp(c)) }
  private ask(s: string) { this.q.add({ out: s, wait: this.cfg.port.baud < 9600 ? 400 : 200 }) }
  private tell(b: number[] | string, key = '') { this.q.add({ out: b, set: true, key, wait: this.x === 'argo' ? 400 : 0, gap: 30 }) }
  protected onOpen() { this.q.clear(); this.b = []; this.every(this.cfg.poll, () => { if (this.q.idle) this.ask(['?A\r', '?B\r', '?M\r', this.x === 'omni7' ? '?N\r' : '?O\r'][this.n++ % 4]) }) }
  protected onData(d: Buffer) {
    this.b.push(...d)
    for (;;) {
      const L = TTLEN[String.fromCharCode(this.b[0])]
      if (!this.b.length || (L && this.b.length < L)) break
      if (!L || this.b[L - 1] !== 13) { this.b.shift(); continue }
      const f = this.b.splice(0, L), k = String.fromCharCode(f[0]), o = this.q.cur?.out
      this.heard()
      if (k === 'A' || k === 'B') { if (Date.now() >= this.hold) this.note(k, be(f, 1, 4)) }
      else if (k === 'M') { this.modes = [String.fromCharCode(f[1]), String.fromCharCode(f[2])]; pick(this.s, TT[this.modes[0]]) }
      else if (k === 'O' || k === 'N') this.s.split = (f[1] & 0x0f) === 1
      if (k === 'G' || k === 'Z' || (typeof o === 'string' && o[0] === '?' && o[1] === k)) this.q.done()
    }
    this.push()
  }
  setFreq(v: 'A' | 'B', hz: number) { super.setFreq(v, hz); const f = Math.round(hz); this.tell([42, v.charCodeAt(0), f >>> 24, (f >> 16) & 255, (f >> 8) & 255, f & 255, 13], 'f' + v) }
  setMode(m: string) { super.setMode(m); this.modes[0] = TTr[m] ?? '1'; this.tell(`*M${this.modes.join('')}\r`, 'm') }
  setSplit(on: boolean) { super.setSplit(on); this.tell(this.x === 'omni7' ? [42, 78, on ? 1 : 0, 13] : this.x === 'argo' ? [42, 79, on ? 1 : 0, 13] : `*O${on ? 1 : 0}\r`) }
  setVfo(v: 'A' | 'B') { if (this.x === 'argo') { super.setVfo(v); this.tell(`*EV${v}\r`) } else if (v !== this.s.vfo) this.swap() }
  swap() { const { freqA: a, freqB: b } = this.s; this.setFreq('A', b); this.setFreq('B', a) }
  ptt(on: boolean) { super.ptt(on); this.tell(this.x === 'omni7' ? [42, 84, on ? 4 : 0, 1, 13] : `${this.x === 'argo' ? '#' : 'Q'}${on ? 1 : 0}\r`) }
  close() { this.q.clear(); super.close() }
}

// ---- Ten-Tec Orion, Orion II and Eagle: plain text ending in CR
const OR: Record<string, string> = { 0: 'USB', 1: 'LSB', 2: 'CW', 3: 'CWR', 4: 'AM', 5: 'FM', 6: 'RTTY' }
const ORr: Record<string, string> = { USB: '0', LSB: '1', CW: '2', CWR: '3', AM: '4', FM: '5', RTTY: '6' }
abstract class LineRig extends Rig {
  private txt = ''
  protected n = 0
  protected q = new Queue(b => { this.link?.write(b as string) })
  constructor(nr: number, c: RigCfg) { super(nr, c); this.attach(serialOrTcp(c)) }
  protected ask(s: string) { this.q.add({ out: s + '\r', wait: 250 }) }
  protected tell(s: string, key = '') { this.q.add({ out: s + '\r', wait: 0, gap: 15, set: true, key }) }
  protected onData(d: Buffer) {
    this.txt += d.toString('latin1')
    const L = this.txt.split(/[\r\n]+/)
    this.txt = L.pop()!.slice(-400)
    for (const l of L) if (l && !this.skip(l)) { this.heard(); this.msg(l); if (this.q.cur?.wait) this.q.done() }
    this.push()
  }
  protected skip(_l: string) { return false }
  protected abstract msg(l: string): void
  close() { this.q.clear(); super.close() }
}
export class OrionRig extends LineRig {
  hasCw = true
  private keyed = false
  protected onOpen() { this.q.clear(); this.every(this.cfg.poll, () => { if (this.q.idle) this.ask(['?AF', '?BF', '?RMM', '?KV', '?S'][this.n++ % 5]) }) }
  protected msg(l: string) {
    const f = l.match(/^@([AB])F\s*(\d+)/)
    if (f) { if (Date.now() >= this.hold) this.note(f[1] as 'A' | 'B', +f[2]) }
    else if (/^@RMM\d/.test(l)) pick(this.s, OR[l[4]])
    else if (/^@KV[ABN]{3}/.test(l)) { vfoIs(this.s, l[3] === 'B'); this.s.split = l[5] !== l[3] }
    else if (/^@S[RT]/.test(l)) this.s.ptt = l[2] === 'T'
  }
  private kv() { const a = this.s.vfo, b = a === 'A' ? 'B' : 'A'; this.tell(`*KV${a}${b}${this.s.split ? b : a}`) }
  setFreq(v: 'A' | 'B', hz: number) { super.setFreq(v, hz); this.tell(`*${v}F${Math.round(hz)}`, 'f' + v) }
  setMode(m: string) { super.setMode(m); this.tell(`*RMM${ORr[m] ?? '0'}`, 'm') }
  setSplit(on: boolean) { super.setSplit(on); this.kv() }
  setVfo(v: 'A' | 'B') { super.setVfo(v); this.kv() }
  swap() { const { freqA: a, freqB: b } = this.s; this.setFreq('A', b); this.setFreq('B', a) }
  setRit(hz: number, on: boolean) { super.setRit(hz, on); this.tell(`*RMR${on ? hz : 0}`, 'r') }
  setFilter(n: boolean) { super.setFilter(n); if (!this.cfg.filterNarrow) this.tell(`*RMF${/CW|RTTY/.test(this.s.mode) ? (n ? 300 : 600) : n ? 1800 : 2700}`, 'w') }
  ptt(on: boolean) { super.ptt(on); this.tell(on ? '*TK' : '*TU') }
  cw(t: string) { if (!this.keyed) { this.keyed = true; this.tell('*CK1') } for (const c of t.toUpperCase()) this.tell('/' + c) }
  cwStop() { this.q.drop(j => (j.out as string)[0] === '/'); this.tell('*TU') }
  cwSpeed(w: number) { this.tell(`*CS${w}`, 'cs') }
}

// ---- Alinco DX-77 and DX-70
export class AlincoRig extends LineRig {
  protected onOpen() { this.q.clear(); this.every(Math.max(300, this.cfg.poll), () => { if (this.q.idle) this.ask(['AL3H', 'AL3H', 'AL3I', 'AL3B'][this.n++ % 4]) }) }
  /** Everything is echoed first, then answered. */
  protected skip(l: string) { return l.startsWith('AL') }
  protected msg(l: string) {
    if (l === 'SEND' || l === 'REV') this.s.ptt = l === 'SEND'
    else if (l === 'ON' || l === 'OF') this.s.split = l === 'ON'
    else if (l.length > 15) {
      const hz = +l.slice(6, 16)
      if (hz && Date.now() >= this.hold) this.note(this.s.vfo, hz)
      pick(this.s, ({ 0: 'LSB', 1: 'USB', 2: 'CW', 3: 'CW', 4: 'AM', 5: 'FM' } as Record<string, string>)[l[3]])
    }
  }
  setFreq(v: 'A' | 'B', hz: number) { super.setFreq(v, hz); if (v === this.s.vfo) this.tell(`AL0B${String(Math.round(hz)).padStart(6, '0')}`, 'f'); else if (this.s.split) this.tell(`AL0A${String(Math.round(hz)).padStart(6, '0')}`, 'g') }
  setMode(m: string) { super.setMode(m); this.tell(`AL2G${({ LSB: 0, USB: 1, CWR: 2, CW: 3, AM: 4, FM: 5 } as Record<string, number>)[m] ?? 1}`, 'm') }
  setSplit(on: boolean) { super.setSplit(on); this.tell(`AL2F${on ? 1 : 0}`) }
  setVfo(v: 'A' | 'B') { super.setVfo(v); this.tell(`AL1A${v === 'A' ? 1 : 2}`) }
  swap() { const { freqA: a, freqB: b } = this.s; this.setFreq('A', b); this.setFreq('B', a) }
  setFilter(n: boolean) { super.setFilter(n); this.tell(`AL2J0${n ? 0 : 1}`) }
}
