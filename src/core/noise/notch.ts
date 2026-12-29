import { Ramp, Spectrum, FS } from './dsp.ts'

const N = 1024, HOP = 256, LOW = 38, HIGH = 450, NEED = 25, MAX = 6 // 300 to 3500 Hz, 0.8 s

class Tone {
  f = 0; gone = 0; mix = new Ramp(0, 60)
  private b0 = 1; private a1 = 0; private a2 = 0; private z1 = 0; private z2 = 0
  /** 45 Hz wide, enough for a little drift and narrow enough for voice */
  tune(hz: number) {
    this.f = hz
    const w = (2 * Math.PI * hz) / FS, oct = Math.log2((hz + 22.5) / Math.max(20, hz - 22.5)), al = Math.sin(w) * Math.sinh(((Math.LN2 / 2) * oct * w) / Math.sin(w))
    this.b0 = 1 / (1 + al); this.a1 = (-2 * Math.cos(w)) / (1 + al); this.a2 = (1 - al) / (1 + al)
  }
  step(v: number, all: number) {
    const g = this.mix.next() * all, y = this.b0 * v + this.z1
    this.z1 = this.a1 * v - this.a1 * y + this.z2
    this.z2 = this.b0 * v - this.a2 * y
    return v + (y - v) * g
  }
}

/** Finds steady whistles and takes them out. It looks at a copy of the sound, so it adds no delay. */
export class AutoNotch {
  private sp = new Spectrum(N); private buf = new Float32Array(N); private fill = 0
  private score = new Float32Array(N / 2 + 1); private next = new Float32Array(N / 2 + 1); private where = new Float32Array(N / 2 + 1)
  private tones: Tone[] = []; private all = new Ramp(0, 40); private side = new Float32Array(16)

  /** x is the untouched input at 8 kHz */
  listen(x: Float32Array) { for (const v of x) { this.buf[this.fill++] = v; if (this.fill === N) { this.look(); this.buf.copyWithin(0, HOP); this.fill = N - HOP } } }
  /** 48 kHz, in place */
  run(x: Float32Array, on: boolean) {
    this.all.to = on ? 1 : 0
    if (!this.tones.length) { this.all.v = this.all.to; return }
    for (let i = 0; i < x.length; i++) { const a = this.all.next(); let v = x[i]; for (const t of this.tones) v = t.step(v, a); x[i] = v }
    if (this.tones.some(t => !t.mix.to && !t.mix.v)) this.tones = this.tones.filter(t => t.mix.to || t.mix.v)
  }
  freqs() { return this.tones.filter(t => t.mix.to > 0).map(t => Math.round(t.f)).sort((a, b) => a - b) }

  private look() {
    const p = this.sp.run(this.buf), { score, next, where, side } = this
    for (let k = LOW; k < HIGH; k++) {
      // a whistle stands out from both sides, most of the time
      let m = 0
      for (let d = 5; d <= 12; d++) { side[m++] = p[k - d]; side[m++] = p[k + d] }
      side.sort()
      const c = p[k], peak = c >= p[k - 1] && c >= p[k + 1] && c > 1e-10 && c > 16 * side[8]
      next[k] = peak ? Math.min(Math.max(score[k - 1], score[k], score[k + 1]) + 1, NEED + 12) : Math.max(0, score[k] - 2.5)
      if (peak) {
        const l = Math.log(p[k - 1] + 1e-20), h = Math.log(p[k + 1] + 1e-20), q = l - 2 * Math.log(c) + h
        where[k] = ((k + (q ? Math.max(-0.5, Math.min(0.5, (0.5 * (l - h)) / q)) : 0)) * 8000) / N
      }
    }
    this.score = next; this.next = score
    const s = this.score
    for (const t of this.tones) {
      const k = Math.round((t.f * N) / 8000)
      let best = 0
      for (let d = -2; d <= 2; d++) if (s[k + d] > 6 && (!best || s[k + d] > s[best])) best = k + d
      if (best) { t.gone = 0; if (Math.abs(where[best] - t.f) > 0.5) t.tune(t.f + 0.3 * (where[best] - t.f)) } else if (++t.gone > 30) t.mix.to = 0
    }
    for (let k = LOW; k < HIGH; k++) {
      if (s[k] < NEED || s[k] < s[k - 1] || s[k] < s[k + 1]) continue
      const have = this.tones.filter(t => Math.abs(t.f - where[k]) < 30)
      for (const t of have) t.mix.to = 1
      if (have.length || this.tones.length >= MAX) continue
      const t = new Tone(); t.tune(where[k]); t.mix.to = 1; this.tones.push(t)
    }
  }
}
