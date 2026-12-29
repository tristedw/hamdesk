import { MORSE } from './morse.ts'

const BACK = new Map(Object.entries(MORSE).filter(([k]) => !'<>&%'.includes(k)).map(([k, v]) => [v, k]))

/** Follows one CW signal at a pitch and copes with speed changes. */
export class CwRx {
  private bi: Float64Array; private bq: Float64Array; private p = 0; private ph = 0; private si = 0; private sq = 0
  private step: number; private cnt = 0; private hi = 0; private lo = 0; private on = false; private len = 0; private dot: number; private el = ''; private gap = false; private hist: number[] = []; private cand = 0
  /** 0 to 1 */
  level = 0
  constructor(public pitch: number, private sr: number, wpm = 25, public squelch = 2.2) {
    const n = Math.round(sr * 0.012); this.bi = new Float64Array(n); this.bq = new Float64Array(n); this.step = sr / 500; this.dot = 1200 / wpm / 2
  }
  get wpm() { return Math.round(600 / this.dot) }
  feed(a: Float32Array): string {
    let out = ''
    for (const x of a) {
      this.ph += (2 * Math.PI * this.pitch) / this.sr
      if (this.ph > 1e6) this.ph %= 2 * Math.PI
      const i = x * Math.cos(this.ph), q = x * Math.sin(this.ph)
      this.si += i - this.bi[this.p]; this.sq += q - this.bq[this.p]; this.bi[this.p] = i; this.bq[this.p] = q
      if (++this.p === this.bi.length) this.p = 0
      if (++this.cnt >= this.step) { this.cnt -= this.step; out += this.tick(Math.hypot(this.si, this.sq) / this.bi.length) }
    }
    return out
  }
  /** every 2 ms */
  private tick(m: number) {
    this.hi = m > this.hi ? this.hi + (m - this.hi) * 0.25 : this.hi * 0.9994
    this.lo = m < this.lo ? this.lo + (m - this.lo) * 0.1 : this.lo + (m - this.lo) * 0.0015
    this.level = Math.min(1, m / (this.hi + 1e-9))
    const good = this.hi > this.lo * this.squelch && this.hi > 1e-4
    const th = this.lo + (this.hi - this.lo) * (this.on ? 0.42 : 0.55)
    const k = good && m > th
    // ignore blips shorter than a third of a dot
    if (k !== this.on) { if (++this.cand < Math.max(2, this.dot * 0.25)) { this.len++; return '' } this.len -= this.cand - 1; const out = this.edge(k); this.len = this.cand; this.cand = 0; this.on = k; return out }
    this.cand = 0
    this.len++
    let out = ''
    if (!this.on) {
      if (this.el && this.len > this.dot * 2) { out = BACK.get(this.el) ?? (this.el.length > 1 ? '_' : ''); this.el = ''; this.gap = true }
      if (this.gap && this.len > this.dot * 5) { out += ' '; this.gap = false }
    }
    return out
  }
  private edge(k: boolean) {
    if (k) { const o = this.el && this.len > this.dot * 2 ? (BACK.get(this.el) ?? '_') : ''; if (o) this.el = ''; return o }
    const l = this.len
    this.hist.push(l); if (this.hist.length > 14) this.hist.shift()
    const s = [...this.hist].sort((a, b) => a - b), a = s[0], z = s.at(-1)!
    if (this.hist.length >= 4) {
      if (z > a * 2) { const mid = Math.sqrt(a * z), d = s.filter(v => v < mid), h = s.filter(v => v >= mid); const est = (d.reduce((x, y) => x + y, 0) + h.reduce((x, y) => x + y, 0)) / (d.length + h.length * 3); this.dot += (est - this.dot) * 0.4 }
      else if (a > this.dot * 2) this.dot += (z / 3 - this.dot) * 0.2
      else this.dot += (Math.min(z, this.dot * 1.6) - this.dot) * 0.05
    }
    this.dot = Math.min(150, Math.max(8, this.dot))
    this.el += l < this.dot * 2 ? '.' : '-'
    if (this.el.length > 7) this.el = ''
    return ''
  }
}

/** Test tone and sidetone: key envelope as on and off lengths in ms. */
export function keying(text: string, wpm: number): { on: number; off: number }[] {
  const d = 1200 / wpm, out: { on: number; off: number }[] = []
  for (const c of text.toUpperCase()) {
    if (c === ' ') { if (out.length) out.at(-1)!.off += 4 * d; continue }
    for (const e of MORSE[c] ?? '') out.push({ on: e === '-' ? 3 * d : d, off: d })
    if (MORSE[c] && out.length) out.at(-1)!.off += 2 * d
  }
  return out
}
