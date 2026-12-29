// Streaming models described by model.json. Sizes, names and rules all come from that file,
// so a newer model only needs new files.
import type { InferenceSession, Tensor } from 'onnxruntime-common'

interface Port { name: string; shape: number[] }
export interface Rules { smooth_s: number; first_level: number; first_s: number; switch_level: number; switch_s: number }
export interface ModelInfo {
  file: string; sha256: string; name: string; version: number; status: string; passed: boolean; date: string; sample_rate: number; hop: number
  delay: { output_lag_samples: number }; input: Port; output: Port; states: { input: string; output: string; shape: number[] }[]
  decision?: Rules; test?: { input: string; expected: string; max_abs_error: number }
}
export interface ModelSet { format: number; updated: string; models: Partial<Record<'ssb' | 'cw' | 'detector', ModelInfo | null>> }

/** One block of sound in, one out. */
export interface Filter { readonly rate: number; readonly hop: number; readonly lag: number; readonly name: string; reset(): void; close?(): void; run(x: Float32Array, y: Float32Array): void | Promise<void> }

export function checkSet(j: unknown): ModelSet {
  const s = j as ModelSet
  if (s?.format !== 1 || !s.models) throw new Error('These models need a newer HamDesk')
  for (const m of Object.values(s.models)) if (m && (!/^[\w.-]+\.onnx$/.test(m.file) || !(m.hop > 0) || !(m.sample_rate > 0) || 48000 % m.sample_rate || !Array.isArray(m.states) || m.input?.shape?.[1] !== m.hop)) throw new Error(`${m.file} is not described right in model.json`)
  return s
}

type Ort = { Tensor: new (t: 'float32', d: Float32Array, s: readonly number[]) => Tensor }
export class Model implements Filter {
  readonly rate: number; readonly hop: number; readonly lag: number; readonly name: string
  private st: Record<string, Tensor> = {}
  constructor(private ort: Ort, private ses: InferenceSession, readonly info: ModelInfo) { this.rate = info.sample_rate; this.hop = info.hop; this.lag = info.delay.output_lag_samples; this.name = info.name; this.reset() }
  reset() { for (const s of this.info.states) this.st[s.input] = new this.ort.Tensor('float32', new Float32Array(s.shape.reduce((a, b) => a * b, 1)), s.shape) }
  async run(x: Float32Array, y: Float32Array) {
    const { info } = this, r = await this.ses.run({ ...this.st, [info.input.name]: new this.ort.Tensor('float32', x.slice(), info.input.shape) })
    for (const s of info.states) this.st[s.input] = r[s.output]
    y.set(r[info.output.name].data as Float32Array)
  }
}
