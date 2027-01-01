// Plays blocks that come over a link. Holds a little back so uneven arrival is not heard, and stays close to live.
const SIZE = 96000
class Far extends AudioWorkletProcessor {
  constructor(o) {
    super()
    this.q = new Float32Array(SIZE); this.r = 0; this.w = 0; this.go = false; this.last = 0; this.calm = 0; this.low = Infinity
    this.least = sampleRate * 0.1; this.most = sampleRate * 0.4; this.gaps = 0; this.t = 0
    // starts with what this link needed last time
    this.need = Math.min(this.most, Math.max(this.least, sampleRate * (o?.processorOptions?.ms ?? 120) / 1000))
    this.rest = false
    this.port.onmessage = e => { const x = e.data; this.rest = x === 'rest'; if (!this.rest && this.w - this.r + x.length < SIZE) for (let i = 0; i < x.length; i++) this.q[this.w++ % SIZE] = x[i] }
  }
  process(_i, o) {
    const y = o[0][0], N = y.length
    if (!this.go && this.w - this.r >= this.need) this.go = true
    let have = this.w - this.r, jump = 0
    this.t += N
    if (this.t >= sampleRate / 2) {
      this.t = 0
      if (this.go && this.low > this.need + sampleRate * 0.12) jump = Math.floor(this.low - this.need)
      // hiccups come minutes apart, so give the time back slowly
      if (++this.calm > 600 && this.need > this.least) { this.need -= sampleRate * 0.01; this.calm = 480 }
      this.port.postMessage({ gaps: this.gaps, ms: Math.round((have / sampleRate) * 1000), need: Math.round((this.need / sampleRate) * 1000) }); this.low = Infinity
    }
    // the two sound cards never run at quite the same speed, so lean a little towards the wanted amount
    const step = !this.go ? 1 : have > this.need * 1.5 ? 1.003 : have < this.need * 0.5 ? 0.997 : 1
    for (let k = 0; k < N; k++) {
      let v
      if (this.go && this.w - this.r > 2 + jump) {
        const at = p => { const f = Math.floor(p), z = p - f; return this.q[f % SIZE] * (1 - z) + this.q[(f + 1) % SIZE] * z }
        v = at(this.r)
        if (jump) v += (at(this.r + jump) - v) * ((k + 1) / N)
        this.r += step; this.last = v
      } else {
        if (this.go && this.rest) this.go = false
        if (this.go) { this.go = false; this.gaps++; this.calm = 0; this.need = Math.min(this.need + sampleRate * 0.04, this.most) }
        v = this.last *= 0.98
      }
      y[k] = v
    }
    this.r += jump
    this.low = Math.min(this.low, this.w - this.r)
    return true
  }
}
registerProcessor('far', Far)
