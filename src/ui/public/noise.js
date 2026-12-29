// Sound in and out for the noise canceller. Both ends run on the same clock, the filter sits in a worker in between.
const SIZE = 48000
class Noise extends AudioWorkletProcessor {
  constructor() {
    super()
    this.b = new Float32Array(480); this.n = 0; this.ch = 0; this.gain = 0; this.want = 1
    this.q = new Float32Array(SIZE); this.r = 0; this.w = 0; this.go = false; this.need = this.least = 960; this.last = 0
    this.gaps = 0; this.low = Infinity; this.t = 0; this.calm = 0; this.quiet = 0
    this.port.onmessage = e => {
      const m = e.data
      if (m.port) { this.io = m.port; this.io.onmessage = x => this.take(x.data) }
      if (m.gain !== undefined) this.want = m.gain
      if (m.ch !== undefined) this.ch = m.ch
      if (m.need) { this.need = Math.max(this.need, m.need); this.least = m.need; this.go = false }
    }
  }
  take(x) { if (this.w - this.r + x.length < SIZE) for (let i = 0; i < x.length; i++) this.q[this.w++ % SIZE] = x[i] }
  process(i, o) {
    const l = i[0][0], r = i[0][1], y = o[0][0], N = y.length
    for (let k = 0; k < N; k++) {
      this.b[this.n++] = !l ? 0 : !r ? l[k] : this.ch === 1 ? l[k] : this.ch === 2 ? r[k] : (l[k] + r[k]) / 2
      if (this.n === 480) { this.io?.postMessage(this.b, [this.b.buffer]); this.b = new Float32Array(480); this.n = 0 }
    }
    if (!this.go && this.w - this.r >= this.need) this.go = true
    // more waiting than needed after a hiccup, so skip ahead with a short fade
    let jump = 0
    this.t += N
    if (this.t >= 24000) {
      if (this.go && this.low > this.need + 720) jump = Math.floor(this.low - this.need)
      if (++this.calm > 60 && this.need > this.least) { this.need -= 240; this.calm = 0 }
      this.port.postMessage({ gaps: this.gaps, wait: Math.min(this.low, this.w - this.r) }); this.low = Infinity; this.t = 0
    }
    for (let k = 0; k < N; k++) {
      let v = 0
      if (this.go && this.r < this.w) {
        v = this.q[this.r % SIZE]
        if (jump) v += (this.q[(this.r + jump) % SIZE] - v) * ((k + 1) / N)
        this.r++
        this.last = v
      } else {
        if (this.go) { this.go = false; this.gaps++; this.calm = 0; this.need = Math.min(this.need + 480, 7200) }
        v = this.last *= 0.98
      }
      this.gain += (this.want - this.gain) * 0.002
      v *= this.gain
      const m = Math.abs(v)
      y[k] = m > 0.8 ? Math.sign(v) * (0.8 + 0.2 * Math.tanh((m - 0.8) / 0.2)) : v
    }
    this.r += jump
    this.low = Math.min(this.low, this.w - this.r)
    for (let c = 1; c < o[0].length; c++) o[0][c].set(y)
    return true
  }
}
registerProcessor('noise', Noise)
