export const FS = 48000

/** Kaiser windowed low pass, unity gain at DC. */
export function lowpass(cut: number, width: number, fs: number, att = 70): Float32Array {
  const n = Math.ceil((att - 8) / (2.285 * 2 * Math.PI * width / fs)) | 1, beta = 0.1102 * (att - 8.7), h = new Float32Array(n), mid = (n - 1) / 2
  const bessel = (x: number) => { let s = 1, t = 1; for (let k = 1; k < 40; k++) { t *= (x / 2 / k) ** 2; s += t } return s }
  let sum = 0
  for (let i = 0; i < n; i++) {
    const t = i - mid, a = (2 * cut) / fs
    h[i] = (t === 0 ? a : Math.sin(Math.PI * a * t) / (Math.PI * t)) * bessel(beta * Math.sqrt(Math.max(0, 1 - (t / mid) ** 2)))
    sum += h[i]
  }
  for (let i = 0; i < n; i++) h[i] /= sum
  return h
}
// radio audio ends near 3 kHz, so a gentle slope is fine and keeps the delay near 1 ms
const rateFilter = (low: number) => { const edge = Math.min(3400, low * 0.4), stop = low - edge; return lowpass((edge + stop) / 2, stop - edge, FS) }

/** 48 kHz down to a lower rate, as a stream. */
export class Down {
  private k: number; private h: Float32Array; private hist: Float32Array; private pos: number; private phase = 0
  constructor(low: number) { this.k = FS / low; this.h = rateFilter(low); this.hist = new Float32Array(this.h.length + 4096); this.pos = this.h.length }
  get delay() { return (this.h.length - 1) / 2 }
  run(x: Float32Array, y: Float32Array): number {
    const { h, hist, k } = this, taps = h.length
    let m = 0
    for (let i = 0; i < x.length; i++) {
      if (this.pos === hist.length) { hist.copyWithin(0, hist.length - taps); this.pos = taps }
      hist[this.pos++] = x[i]
      if (++this.phase === k) { this.phase = 0; let s = 0; for (let j = 0, p = this.pos - taps; j < taps; j++) s += hist[p + j] * h[j]; y[m++] = s }
    }
    return m
  }
}
/** Back up to 48 kHz. */
export class Up {
  private k: number; private h: Float32Array; private taps: number; private hist: Float32Array; readonly delay: number
  constructor(low: number) { const h = rateFilter(low); this.k = FS / low; this.delay = (h.length - 1) / 2; this.taps = Math.floor(h.length / this.k) + 1; this.h = new Float32Array(this.taps * this.k); this.h.set(h); this.hist = new Float32Array(this.taps) }
  run(x: Float32Array, y: Float32Array) {
    const { h, hist, k, taps } = this
    let o = 0
    for (let i = 0; i < x.length; i++) {
      hist.copyWithin(1, 0, taps - 1); hist[0] = x[i]
      for (let p = 0; p < k; p++) { let s = 0; for (let j = 0; j < taps; j++) s += hist[j] * h[j * k + p]; y[o++] = s * k }
    }
  }
}

/** Moves a value to its target over a fixed time. */
export class Ramp {
  to: number; private step: number
  constructor(public v: number, ms: number) { this.to = v; this.step = 1000 / (ms * FS) }
  next() { if (this.v < this.to) this.v = Math.min(this.to, this.v + this.step); else if (this.v > this.to) this.v = Math.max(this.to, this.v - this.step); return this.v }
}

/** FFT with its tables worked out once, for audio that never stops. */
export class Fft {
  readonly re: Float32Array; readonly im: Float32Array
  private c: Float32Array; private s: Float32Array; private rev: Uint16Array
  constructor(readonly n: number) {
    this.re = new Float32Array(n); this.im = new Float32Array(n); this.c = new Float32Array(n / 2); this.s = new Float32Array(n / 2); this.rev = new Uint16Array(n)
    for (let i = 0; i < n / 2; i++) { this.c[i] = Math.cos((2 * Math.PI * i) / n); this.s[i] = -Math.sin((2 * Math.PI * i) / n) }
    for (let i = 1; i < n; i++) this.rev[i] = (this.rev[i >> 1] >> 1) | (i & 1 ? n >> 1 : 0)
  }
  run() {
    const { re, im, c, s, rev, n } = this
    for (let i = 0; i < n; i++) { const j = rev[i]; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t } }
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1, st = n / len
      for (let i = 0; i < n; i += len) for (let j = 0, t = 0; j < half; j++, t += st) {
        const a = i + j, b = a + half, x = re[b] * c[t] - im[b] * s[t], y = re[b] * s[t] + im[b] * c[t]
        re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y
      }
    }
  }
}
export const hann = (n: number) => Float32Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n))

/** Power spectrum of one windowed frame, lowest frequency first. */
export class Spectrum {
  private f: Fft; private w: Float32Array; readonly p: Float32Array
  constructor(readonly n: number) { this.f = new Fft(n); this.w = hann(n); this.p = new Float32Array(n / 2 + 1) }
  run(x: Float32Array, at = 0) {
    const { f, w, p, n } = this, g = 16 / (n * n)
    for (let i = 0; i < n; i++) { f.re[i] = x[at + i] * w[i]; f.im[i] = 0 }
    f.run()
    for (let i = 0; i <= n / 2; i++) p[i] = (f.re[i] ** 2 + f.im[i] ** 2) * g
    return p
  }
}
export const db = (p: number) => 10 * Math.log10(p + 1e-12)
/** Value a share of the way up a sorted copy. */
export function part(v: ArrayLike<number>, q: number) { const s = Float32Array.from(v).sort(); return s[Math.floor(q * (s.length - 1))] }
