import type { Filter, ModelInfo } from './model.ts'
import { TOGETHER } from './plain.ts'

/** A model that runs in the helper program. */
export class Far implements Filter {
  readonly rate: number; readonly hop: number; readonly lag: number; readonly name: string
  private wait: ((y: Float32Array | null) => void) | undefined; private near: Filter | undefined
  /** spare: what takes over when the helper goes away */
  private constructor(private ws: WebSocket, readonly info: ModelInfo, private spare: () => Filter) {
    this.rate = info.sample_rate; this.hop = info.hop * TOGETHER; this.lag = info.delay.output_lag_samples; this.name = info.name
    ws.onmessage = e => this.done(new Float32Array(e.data as ArrayBuffer)); ws.onclose = () => this.done(null)
  }
  static open(url: string, info: ModelInfo, spare: () => Filter): Promise<Far | null> {
    return new Promise(ok => {
      const ws = new WebSocket(url), t = setTimeout(() => ws.close(), 5000)
      ws.binaryType = 'arraybuffer'
      ws.onclose = () => { clearTimeout(t); ok(null) }
      ws.onmessage = () => { clearTimeout(t); ok(new Far(ws, info, spare)) }
    })
  }
  private done(y: Float32Array | null) { const w = this.wait; this.wait = undefined; w?.(y) }
  close() { this.ws.close() }
  reset() { if (this.near) this.near.reset(); else if (this.ws.readyState === 1) this.ws.send(new ArrayBuffer(0)) }
  async run(x: Float32Array, y: Float32Array) {
    if (!this.near) {
      const r = this.ws.readyState !== 1 ? null : await new Promise<Float32Array | null>(ok => {
        const t = setTimeout(() => this.ws.close(), 3000)
        this.wait = v => { clearTimeout(t); ok(v) }
        this.ws.send(x.slice(0, this.hop))
      })
      if (r) return y.set(r)
      this.near = this.spare()
    }
    await this.near.run(x, y)
  }
}
