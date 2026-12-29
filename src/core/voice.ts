/** Voice from another computer: 16 bit mono at this rate, 20 ms in each block. */
export const RATE = 16000, BLOCK = 320

/** Changes the sample rate of a stream. Filters first when going down, so nothing folds back. */
export class Resample {
  private b = new Float32Array(0)
  private at = 0
  private step: number
  private cut: number
  private w: number
  constructor(from: number, to: number) { this.step = from / to; this.cut = Math.min(1, to / from) * 0.94; this.w = Math.ceil(12 / this.cut) }
  push(d: Float32Array): Float32Array {
    const { step, cut, w } = this, b = new Float32Array(this.b.length + d.length)
    b.set(this.b); b.set(d, this.b.length)
    const o: number[] = []
    let t = this.at
    for (; t + w < b.length; t += step) {
      const c = Math.floor(t)
      let y = 0
      for (let k = Math.max(0, c - w + 1); k <= c + w; k++) { const x = (k - t) * cut * Math.PI, u = (k - t) / w; if (Math.abs(u) < 1) y += b[k] * (Math.abs(x) < 1e-6 ? 1 : Math.sin(x) / x) * (0.5 + 0.5 * Math.cos(Math.PI * u)) * cut }
      o.push(y)
    }
    const drop = Math.max(0, Math.min(b.length, Math.floor(t) - w))
    this.b = b.slice(drop); this.at = t - drop
    return Float32Array.from(o)
  }
}

export const toInt = (d: Float32Array) => { const o = new Int16Array(d.length); for (let i = 0; i < d.length; i++) o[i] = Math.max(-1, Math.min(1, d[i])) * 32767; return o }
export const toFloat = (d: Int16Array) => { const o = new Float32Array(d.length); for (let i = 0; i < d.length; i++) o[i] = d[i] / 32768; return o }

/** Collects samples and hands them on in even blocks. */
export class Blocks {
  private b: number[] = []
  constructor(private n: number, private out: (d: Float32Array) => void) {}
  push(d: Float32Array) { for (const x of d) { this.b.push(x); if (this.b.length === this.n) { this.out(Float32Array.from(this.b)); this.b = [] } } }
  clear() { this.b = [] }
}
/** Lines blocks up to play. Starts a little late so small hiccups on the way are not heard. */
export class Line {
  private t = 0
  constructor(readonly lead = 0.15, readonly most = 0.6) {}
  /** When to play the next block, or null to drop it. */
  next(now: number, secs: number): number | null {
    if (this.t < now) this.t = now + this.lead
    if (this.t - now > this.most) return null
    const at = this.t
    this.t += secs
    return at
  }
  reset() { this.t = 0 }
}

/** Brings a voice to about the same peak, loud words down at once and quiet ones up slowly. Room noise in pauses is not lifted. */
export class Even {
  private g = 1
  constructor(private top = 0.8, private most = 10, private quiet = 0.012) {}
  push(d: Float32Array): Float32Array {
    let p = 0
    for (const x of d) p = Math.max(p, Math.abs(x))
    const was = this.g, want = Math.min(this.most, this.top / Math.max(p, 1e-6))
    if (want < was) this.g = want
    else if (p > this.quiet) this.g = Math.min(want, was * (1 + d.length / RATE * 1.5))
    const o = new Float32Array(d.length), ramp = Math.min(48, d.length)
    // the new gain comes in over 3 ms, and nothing goes past the top meanwhile
    for (let i = 0; i < d.length; i++) o[i] = Math.max(-this.top, Math.min(this.top, d[i] * (was + (this.g - was) * Math.min(1, (i + 1) / ramp))))
    return o
  }
}
