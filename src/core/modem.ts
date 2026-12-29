// RTTY and PSK31 in plain code. Runs on blocks of audio samples.

const LTRS = '\0E\nA SIU\rDRJNFCKTZLWHYPQOBG\u000fMXV\u000e'
const FIGS = "\x003\n- \x0787\r$4',!:(5\")2#6019?&\u000f./;\u000e"
const FIG = 27, LET = 31

/** Text to 5 bit Baudot codes. */
export function baudot(text: string, usos = true): number[] {
  const out = [LET, LET]
  let fig = false
  for (const c of text.toUpperCase()) {
    if (c === ' ' || c === '\r' || c === '\n') { out.push(LTRS.indexOf(c)); if (c === ' ' && usos) fig = false; continue }
    const l = LTRS.indexOf(c), f = FIGS.indexOf(c)
    if (l > 0 && l !== FIG && l !== LET) { if (fig) { out.push(LET); fig = false } out.push(l) }
    else if (f > 0 && f !== FIG && f !== LET) { if (!fig) { out.push(FIG); fig = true } out.push(f) }
  }
  return out
}

export interface Rtty { mark: number; shift: number; baud: number; reverse: boolean; usos: boolean }

export function rttyMod(text: string, o: Rtty, sr: number, level = 0.8): Float32Array {
  const bit = sr / o.baud, hi = o.mark + o.shift, bits: [number, number][] = [[1, 8]]
  for (const c of baudot(text, o.usos)) { bits.push([0, 1]); for (let i = 0; i < 5; i++) bits.push([(c >> i) & 1, 1]); bits.push([1, 1.5]) }
  bits.push([1, 3])
  const n = Math.ceil(bits.reduce((a, b) => a + b[1], 0) * bit), out = new Float32Array(n)
  let ph = 0, i = 0, end = 0
  for (const [b, len] of bits) {
    end += len * bit
    const w = (2 * Math.PI * ((b === 1) !== o.reverse ? o.mark : hi)) / sr
    for (; i < end && i < n; i++) { ph += w; out[i] = Math.sin(ph) * level }
  }
  return ramp(out, sr)
}
function ramp(a: Float32Array, sr: number) { const r = Math.min(a.length >> 1, Math.round(sr * 0.005)); for (let i = 0; i < r; i++) { const g = i / r; a[i] *= g; a[a.length - 1 - i] *= g } return a }

/** Complex mixer with a moving average, one per tone. */
class Tone {
  private bi: Float64Array; private bq: Float64Array; private p = 0; private ph = 0; private si = 0; private sq = 0
  constructor(public f: number, private sr: number, n: number) { this.bi = new Float64Array(n); this.bq = new Float64Array(n) }
  push(x: number) {
    this.ph += (2 * Math.PI * this.f) / this.sr
    if (this.ph > 1e6) this.ph %= 2 * Math.PI
    const i = x * Math.cos(this.ph), q = x * Math.sin(this.ph)
    this.si += i - this.bi[this.p]; this.sq += q - this.bq[this.p]
    this.bi[this.p] = i; this.bq[this.p] = q
    if (++this.p === this.bi.length) this.p = 0
    return Math.hypot(this.si, this.sq) / this.bi.length
  }
}

export class RttyRx {
  private m: Tone; private s: Tone; private st = 0; private t = 0; private code = 0; private fig = false; private prev = 1; private em = 0.001; private es = 0.001
  /** 0 to 1, how clean the tones look */
  q = 0
  readonly bit: number
  constructor(public o: Rtty & { squelch: number }, sr: number) {
    this.bit = sr / o.baud
    const n = Math.round(this.bit * 0.8)
    this.m = new Tone(o.reverse ? o.mark + o.shift : o.mark, sr, n); this.s = new Tone(o.reverse ? o.mark : o.mark + o.shift, sr, n)
  }
  feed(a: Float32Array): string {
    let out = ''
    const dec = 1 / (this.bit * 12)
    for (const x of a) {
      const m = this.m.push(x), s = this.s.push(x)
      // track each tone's peak so selective fading does not bias the slicer
      this.em = Math.max(m, this.em - this.em * dec); this.es = Math.max(s, this.es - this.es * dec)
      const v = m * this.em - s * this.es - (this.em * this.em - this.es * this.es) / 2
      const b = v > 0 ? 1 : 0
      this.q += (Math.abs(m - s) / (m + s + 1e-6) - this.q) * (1 / (this.bit * 20))
      if (this.st === 0) { if (this.prev === 1 && b === 0) { this.st = 1; this.t = 0 } }
      else {
        this.t++
        const k = this.t / this.bit
        if (this.st === 1 && k >= 0.5) { if (b) this.st = 0; else { this.st = 2; this.code = 0 } }
        else if (this.st >= 2 && this.st <= 6 && k >= this.st - 0.5) { this.code |= b << (this.st - 2); this.st++ }
        else if (this.st === 7 && k >= 6.5) { this.st = 0; if (b && this.q >= this.o.squelch) out += this.char(this.code) }
      }
      this.prev = b
    }
    return out
  }
  private char(c: number) {
    if (c === LET) { this.fig = false; return '' }
    if (c === FIG) { this.fig = true; return '' }
    const r = (this.fig ? FIGS : LTRS)[c]
    if (r === ' ' && this.o.usos) this.fig = false
    return r === '\0' || r === '\x07' || r === '\r' ? '' : r
  }
}

const VARI = '1010101011 1011011011 1011101101 1101110111 1011101011 1101011111 1011101111 1011111101 1011111111 11101111 11101 1101101111 1011011101 11111 1101110101 1110101011 1011110111 1011110101 1110101101 1110101111 1101011011 1101101011 1101101101 1101010111 1101111011 1101111101 1110110111 1101010101 1101011101 1110111011 1011111011 1101111111 1 111111111 101011111 111110101 111011011 1011010101 1010111011 101111111 11111011 11110111 101101111 111011111 1110101 110101 1010111 110101111 10110111 10111101 11101101 11111111 101110111 101011011 101101011 110101101 110101011 110110111 11110101 110111101 111101101 1010101 111010111 1010101111 1010111101 1111101 11101011 10101101 10110101 1110111 11011011 11111101 101010101 1111111 111111101 101111101 11010111 10111011 11011101 10101011 11010101 111011101 10101111 1101111 1101101 101010111 110110101 101011101 101110101 101111011 1010101101 111110111 111101111 111111011 1010111111 101101101 1011011111 1011 1011111 101111 101101 11 111101 1011011 101011 1101 111101011 10111111 11011 111011 1111 111 111111 110111111 10101 10111 101 110111 1111011 1101011 11011111 1011101 111010101 1010110111 110111011 1010110101 1011010111 1110110101'.split(' ')
const UNVARI = new Map(VARI.map((v, i) => [v, String.fromCharCode(i)]))
export const varicode = VARI

/** baud 31.25 or 62.5, zero bit flips the phase */
export function pskMod(text: string, f: number, sr: number, baud = 31.25, level = 0.8): Float32Array {
  let bits = '0'.repeat(24)
  for (const c of text) { const v = VARI[c.charCodeAt(0)]; if (v) bits += v + '00' }
  bits += '1'.repeat(16)
  const n = sr / baud, out = new Float32Array(Math.ceil(bits.length * n))
  let a = 1, i = 0
  for (let k = 0; k < bits.length; k++) {
    const b = bits[k] === '0' ? -a : a
    for (; i < (k + 1) * n && i < out.length; i++) { const x = i / n - k, w = (1 - Math.cos(Math.PI * x)) / 2; out[i] = (a * (1 - w) + b * w) * Math.sin((2 * Math.PI * f * i) / sr) * level }
    a = b
  }
  return ramp(out, sr)
}

export class PskRx {
  private ph = 0; private n: number; private ci: Float64Array; private cq: Float64Array; private p = 0; private si = 0; private sq = 0
  private dn: number; private cnt = 0; private env = new Float64Array(16); private t = 0; private li = 0; private lq = 0; private reg = ''; private mix: { i: number; q: number }[] = []
  q = 0
  constructor(public f: number, private sr: number, public baud = 31.25, public squelch = 0.35, public afc = true) {
    this.n = Math.round(sr / baud); this.ci = new Float64Array(this.n); this.cq = new Float64Array(this.n); this.dn = sr / baud / 16
  }
  feed(a: Float32Array): string {
    let out = ''
    for (const x of a) {
      this.ph += (2 * Math.PI * this.f) / this.sr
      if (this.ph > 1e6) this.ph %= 2 * Math.PI
      const i = x * Math.cos(this.ph), q = -x * Math.sin(this.ph)
      this.si += i - this.ci[this.p]; this.sq += q - this.cq[this.p]; this.ci[this.p] = i; this.cq[this.p] = q
      if (++this.p === this.n) this.p = 0
      this.cnt++
      if (this.cnt >= this.dn) { this.cnt -= this.dn; out += this.sub(this.si / this.n, this.sq / this.n) }
    }
    return out
  }
  private sub(i: number, q: number) {
    // the envelope dips at phase flips, so the strongest of 16 slots is mid symbol
    const k = this.t++ & 15
    this.env[k] += (Math.hypot(i, q) - this.env[k]) * 0.05
    this.mix[k] = { i, q }
    if (k !== 15) return ''
    let best = 0
    for (let j = 1; j < 16; j++) if (this.env[j] > this.env[best] * 1.02) best = j
    if (best === 0 && this.env[15] > this.env[0]) best = 15
    const c = this.mix[best]
    const re = c.i * this.li + c.q * this.lq, im = c.q * this.li - c.i * this.lq, mag = Math.hypot(re, im) || 1e-12
    this.li = c.i; this.lq = c.q
    this.q += (Math.abs(re) / mag * 2 - 1 - this.q) * 0.04
    if (this.afc && this.q > this.squelch) { const e = Math.atan2(re < 0 ? -im : im, Math.abs(re)); this.f += (e * this.baud) / (2 * Math.PI) * 0.03 }
    const bit = re > 0 ? '1' : '0'
    this.reg += bit
    if (this.reg.endsWith('00')) { const v = this.reg.slice(0, -2).replace(/^0+/, ''); this.reg = ''; return v && this.q > this.squelch ? (UNVARI.get(v) ?? '') : '' }
    if (this.reg.length > 40) this.reg = this.reg.slice(-12)
    return ''
  }
}
