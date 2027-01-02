// Sidetone for the paddle. Key marks come straight here from a worker, so a busy window is not heard.
// The keyer makes dits and dahs of an exact length. They arrive a little uneven, so they are played by the book, LAG ms behind.
const LAG = 15
class Side extends AudioWorkletProcessor {
  constructor() {
    super()
    this.l = []; this.off = Infinity; this.vol = 0; this.hz = 600; this.dit = 0; this.g = 0; this.ph = 0; this.down = 0; this.up = -1e9
    this.port.onmessage = e => { const m = e.data; if (m.port) m.port.onmessage = x => this.key(x.data); else if (m.beep) { const a = currentTime * 1000; this.l.push({ a, b: a + m.beep }) } else Object.assign(this, m) }
  }
  clock() { this.off = Math.min(this.off + 0.001, Date.now() - currentTime * 1000) }
  key({ down, at, wpm }) {
    this.clock()
    if (wpm) this.dit = 1200 / wpm
    const now = currentTime * 1000, { dit } = this, last = this.l.at(-1)
    if (down) {
      if (last && last.b === Infinity) return
      let a = at - this.off + LAG
      // the gap inside a letter is one dit
      if (last && dit && at - this.up < dit * 1.9 && Math.abs(last.b + dit - a) < 40) a = last.b + dit
      this.down = at; this.l.push({ a: Math.max(now, a), b: Infinity })
    } else if (last && last.b === Infinity) {
      let n = at - this.down
      const by = (n < dit * 2 ? 1 : 3) * dit
      if (dit && Math.abs(n - by) < dit * 0.95) n = by
      this.up = at; last.b = Math.max(now, last.a + n)
    }
  }
  process(_i, [out]) {
    this.clock()
    const t = currentTime * 1000, step = 1000 / sampleRate, rise = step / 4
    // the last one stays, the next one is placed after it
    while (this.l.length > 1 && this.l[0].b < t) this.l.shift()
    for (let i = 0; i < out[0].length; i++) {
      const x = t + i * step, on = this.l.some(s => s.a <= x && x < s.b)
      this.g = Math.min(1, Math.max(0, this.g + (on ? rise : -rise)))
      if (!this.g) this.ph = 0
      const v = this.g ? Math.sin(this.ph) * this.g * this.vol : 0
      this.ph += (2 * Math.PI * this.hz) / sampleRate
      for (const c of out) c[i] = v
    }
    return true
  }
}
registerProcessor('side', Side)
