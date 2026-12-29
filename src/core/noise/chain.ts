import { Down, FS, Ramp, Spectrum, Up, db, part } from './dsp.ts'
import { AutoNotch } from './notch.ts'
import type { Filter } from './model.ts'
import { Pick, type Kind } from './pick.ts'

export const BLOCK = 480, ROWS = 128
export interface ChainSet { on: boolean; strength: number; notch: boolean; /** null: listen and decide */ mode: Kind | 'off' | null }

/** A filter with its rate changes, and the untouched sound held back just as long. */
class Lane {
  readonly size: number; readonly delay: number
  private k: number; private down: Down; private up: Up; private lo: Float32Array; private wet: Float32Array; private dry: Float32Array; private at = 0
  constructor(readonly f: Filter) {
    this.k = FS / f.rate; this.size = f.hop * this.k; this.down = new Down(f.rate); this.up = new Up(f.rate); this.lo = new Float32Array(f.hop); this.wet = new Float32Array(f.hop); this.dry = new Float32Array(f.lag + f.hop)
    this.delay = f.lag * this.k + this.down.delay + this.up.delay - (this.k - 1)
  }
  async run(x: Float32Array, y: Float32Array, g: Ramp) {
    const { f, lo, wet, dry } = this
    this.down.run(x, lo)
    await f.run(lo, wet)
    for (let i = 0; i < f.hop; i++) {
      dry[this.at] = lo[i]
      const d = dry[(this.at + dry.length - f.lag) % dry.length]
      this.at = (this.at + 1) % dry.length
      for (let j = 0; j < this.k; j++) g.next()
      lo[i] = d + ((Number.isFinite(wet[i]) ? wet[i] : 0) - d) * g.v
    }
    this.up.run(lo, y)
  }
}

/** Everything between the input and the volume knob, 48 kHz mono in blocks of BLOCK. Live sound and files use the same code. */
export class Chain {
  readonly size: number
  now: Kind; peakIn = 0; peakOut = 0
  onMode?: (k: Kind) => void
  onColumn?: (before: Uint8Array, after: Uint8Array) => void
  private lanes: Partial<Record<Kind, Lane>> = {}; private cur: Lane | undefined; private next: Lane | undefined; private warm = 0
  private swap = new Ramp(0, 50); private wet: Ramp; private g1: Ramp; private g2: Ramp; private notch = new AutoNotch(); private pick: Pick
  private x: Float32Array; private a: Float32Array; private b: Float32Array; private lo: Float32Array; private dn = new Down(8000); private dn2 = new Down(8000)
  private det = new Float32Array(0); private dn8 = 0; private hi = new Float32Array(1024); private ho = new Float32Array(1024); private hn = 0; private sp = new Spectrum(512); private ref = [0, 0]
  constructor(private set: ChainSet, filters: Partial<Record<Kind, Filter | null>>, private ear?: { f: Filter; pick: Pick }) {
    let n = BLOCK
    for (const k of ['ssb', 'cw'] as const) { const f = filters[k]; if (f) { const l = (this.lanes[k] = new Lane(f)); n = lcm(n, l.size) } }
    if (n > 4800) throw new Error('The block sizes of these models do not fit together')
    this.size = n
    this.pick = ear?.pick ?? new Pick()
    if (ear) this.det = new Float32Array(ear.f.hop)
    this.now = set.mode === 'cw' ? 'cw' : 'ssb'
    this.cur = this.lanes[this.now]
    this.wet = new Ramp(this.open ? 1 : 0, 30); this.g1 = new Ramp(set.strength, 80); this.g2 = new Ramp(set.strength, 80)
    this.x = new Float32Array(n); this.a = new Float32Array(n); this.b = new Float32Array(n); this.lo = new Float32Array(n / 6 + 1)
  }
  private get open() { return this.set.on && this.set.mode !== 'off' }
  /** 48 kHz samples the sound comes out late by, on top of filling a block */
  get delay() { return this.cur?.delay ?? 0 }
  get active() { return this.open && !!this.lanes[this.now] }
  get filter() { return this.lanes[this.now]?.f.name ?? '' }
  whistles() { return this.open && this.set.notch && this.now === 'ssb' ? this.notch.freqs() : [] }
  update(s: ChainSet) {
    this.set = s
    this.g1.to = this.g2.to = s.strength
    if (s.mode === 'cw' || s.mode === 'ssb') this.now = this.pick.mode = s.mode
  }
  /** Leave this kind of signal alone from now on. */
  skip(k: Kind) { delete this.lanes[k] }
  close() { for (const l of new Set([...Object.values(this.lanes), this.cur, this.next])) l?.f.close?.(); this.ear?.f.close?.() }
  private async play(l: Lane, y: Float32Array, g: Ramp) { for (let i = 0; i < this.size; i += l.size) await l.run(this.x.subarray(i, i + l.size), y.subarray(i, i + l.size), g) }

  async run(inp: Float32Array, out: Float32Array) {
    const { x, a, b, size: n } = this
    for (let i = 0; i < n; i++) { x[i] = Number.isFinite(inp[i]) ? inp[i] : 0; this.peakIn = Math.max(this.peakIn, Math.abs(x[i])) }
    const m = this.dn.run(x, this.lo), raw = this.lo.slice(0, m), clean = x.slice()
    this.notch.run(x, this.open && this.set.notch && this.now === 'ssb')
    // the new filter runs unheard until it has caught up, then fades in
    const to = this.lanes[this.now]
    if (this.next && this.next !== to && this.swap.v === 0) this.next = undefined
    if (to && !this.cur) this.cur = to
    if (to && !this.next && to !== this.cur) { this.next = to; to.f.reset(); this.warm = Math.ceil((to.delay + FS * 0.15) / n); this.swap.v = this.swap.to = 0; this.g2.v = this.g1.v }
    this.wet.to = this.open && to ? 1 : 0
    const idle = !this.wet.v && !this.wet.to
    if (idle && this.cur && !Object.values(this.lanes).includes(this.cur)) { this.cur.f.close?.(); this.cur = undefined }
    if (idle || !this.cur) { a.set(clean); if (this.next) { this.cur = this.next; this.next = undefined } }
    else {
      await this.play(this.cur, a, this.g1)
      if (this.next) { await this.play(this.next, b, this.g2); if (this.warm > 0) this.warm--; else this.swap.to = 1 }
    }
    for (let i = 0; i < n; i++) {
      let y = a[i]
      if (this.next && this.swap.to) y += (b[i] - y) * this.swap.next()
      y = clean[i] + (y - clean[i]) * this.wet.next()
      out[i] = Number.isFinite(y) ? y : 0
      this.peakOut = Math.max(this.peakOut, Math.abs(out[i]))
    }
    if (this.next && this.swap.v === 1) { this.cur = this.next; this.next = undefined; this.swap.v = this.swap.to = 0; this.g1.v = this.g2.v }
    this.notch.listen(raw)
    if (this.ear && this.set.mode === null) await this.hear(raw)
    if (this.onColumn) this.draw(raw, this.dn2.run(out, this.lo))
  }
  private async hear(x: Float32Array) {
    const { f, pick } = this.ear!, p = new Float32Array(3)
    for (const v of x) {
      // it can miss CW with dead silent gaps, a trace of noise fixes that and only it hears it
      this.det[this.dn8++] = v + (Math.random() + Math.random() - 1) * 4e-4
      if (this.dn8 < f.hop) continue
      this.dn8 = 0
      await f.run(this.det, p)
      if (pick.step(p, f.hop / f.rate) && pick.mode && pick.mode !== this.now) { this.now = pick.mode; this.onMode?.(this.now) }
    }
  }
  /** A column each 25 ms. The colors follow the input, so what the filter takes away looks darker. */
  private draw(raw: Float32Array, m: number) {
    const { hi, ho } = this
    for (let i = 0; i < m; i++) {
      hi[this.hn] = raw[i]; ho[this.hn++] = this.lo[i]
      if (this.hn < 712) continue
      const v = this.sp.run(hi).slice(), mid = db(part(v.subarray(16, 180), 0.5)), top = db(part(v.subarray(16, 180), 0.97)), r = this.ref
      if (mid > -110) { if (!r[0]) { r[0] = mid; r[1] = top } r[0] += 0.02 * (mid - r[0]); r[1] += (top > r[1] ? 0.1 : 0.004) * (top - r[1]) }
      const floor = r[0] - 14, span = Math.max(30, r[1] + 4 - floor), paint = (p: Float32Array) => Uint8Array.from({ length: ROWS }, (_, k) => Math.max(0, Math.min(255, ((db(Math.max(p[Math.floor(k * 1.5)], p[Math.floor(k * 1.5) + 1])) - floor) / span) * 255)))
      this.onColumn!(paint(v), paint(this.sp.run(ho)))
      hi.copyWithin(0, 200, 712); ho.copyWithin(0, 200, 712); this.hn = 512
    }
  }
}
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a), lcm = (a: number, b: number) => (a / gcd(a, b)) * b
