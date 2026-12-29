// passes raw input samples to the window in small blocks
class Tap extends AudioWorkletProcessor {
  constructor() { super(); this.b = new Float32Array(512); this.n = 0; this.ch = 0; this.port.onmessage = e => { this.ch = e.data } }
  process(i) {
    const l = i[0][0], r = i[0][1]
    if (!l) return true
    if (this.ch === 3) { const x = new Float32Array(l.length * 2); x.set(l); x.set(r ?? l, l.length); this.port.postMessage(x); return true }
    for (let k = 0; k < l.length; k++) {
      this.b[this.n++] = this.ch === 1 ? l[k] : this.ch === 2 ? (r ?? l)[k] : r ? (l[k] + r[k]) / 2 : l[k]
      if (this.n === 512) { this.port.postMessage(this.b.slice()); this.n = 0 }
    }
    return true
  }
}
registerProcessor('tap', Tap)
