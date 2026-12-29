// Runs the noise models on old processors. The usual runner needs SSE4.1, this one works on anything.
// It reads the same .onnx files and knows the operations our models use. Anything else is turned down when loading.
import { KERNEL } from './kernel.ts'
import type { Filter, ModelInfo } from './model.ts'

/** Can this processor run the usual runner? The bytes are a tiny module with one vector instruction in it. */
export const hasSimd = () => WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]))

interface Raw { name: string; dims: number[]; data: number[] | Float32Array }
interface Node { op: string; in: string[]; out: string[]; a: Record<string, number | number[] | string | Raw> }
interface Graph { nodes: Node[]; init: Raw[] }

/** Just enough of protobuf to get the graph out of an .onnx file. */
export function readOnnx(file: Uint8Array): Graph {
  const text = new TextDecoder(), dv = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength)
  function each(b: Uint8Array, f: (field: number, v: number, sub: Uint8Array) => void) {
    let p = 0
    const varint = () => { let r = 0n, s = 0n, c; do { c = b[p++]; r |= BigInt(c & 127) << s; s += 7n } while (c > 127); return Number(BigInt.asIntN(64, r)) }
    while (p < b.length) {
      const tag = varint(), field = tag >>> 3, kind = tag & 7
      if (kind === 0) f(field, varint(), b.subarray(0, 0))
      else if (kind === 2) { const n = varint(); f(field, 0, b.subarray(p, p += n)) }
      else if (kind === 5) { f(field, dv(b).getFloat32(p, true), b.subarray(p, p += 4)) }
      else if (kind === 1) p += 8
      else throw new Error('Not a model file')
    }
  }
  const ints = (v: number, s: Uint8Array) => { if (!s.length) return [v]; const o: number[] = []; let r = 0n, k = 0n; for (const c of s) { r |= BigInt(c & 127) << k; k += 7n; if (c < 128) { o.push(Number(BigInt.asIntN(64, r))); r = k = 0n } } return o }
  const tensor = (b: Uint8Array): Raw => {
    const t: Raw = { name: '', dims: [], data: [] }
    let type = 1, raw: Uint8Array | undefined
    const list: number[] = []
    each(b, (k, v, s) => { if (k === 1) t.dims.push(...ints(v, s)); else if (k === 2) type = v; else if (k === 8) t.name = text.decode(s); else if (k === 9) raw = s; else if (k === 5 || k === 7) list.push(...ints(v, s)); else if (k === 4) for (let i = 0; i < s.length; i += 4) list.push(dv(s).getFloat32(i, true)) })
    if (!raw) t.data = list
    else if (type === 1) t.data = new Float32Array(new Uint8Array(raw).buffer)
    else if (type === 7) t.data = Array.from({ length: raw.length / 8 }, (_, i) => Number(dv(raw!).getBigInt64(i * 8, true)))
    else if (type === 6) t.data = Array.from({ length: raw.length / 4 }, (_, i) => dv(raw!).getInt32(i * 4, true))
    else if (type === 9) t.data = [...raw]
    else throw new Error(`The model has numbers of kind ${type}, which cannot run on this processor`)
    return t
  }
  const g: Graph = { nodes: [], init: [] }
  each(file, (k, _, b) => {
    if (k === 7) each(b, (k, _, b) => {
      if (k === 5) g.init.push(tensor(b))
      if (k !== 1) return
      const n: Node = { op: '', in: [], out: [], a: {} }
      each(b, (k, _, s) => {
        if (k === 1) n.in.push(text.decode(s)); else if (k === 2) n.out.push(text.decode(s)); else if (k === 4) n.op = text.decode(s)
        else if (k === 5) {
          let name = '', val: Node['a'][string] = 0
          const many: number[] = []
          each(s, (k, v, s) => { if (k === 1) name = text.decode(s); else if (k === 2 || k === 3) val = v; else if (k === 4) val = text.decode(s); else if (k === 5) val = tensor(s); else if (k === 8) { many.push(...ints(v, s)); val = many } })
          n.a[name] = many.length ? many : val
        }
      })
      g.nodes.push(n)
    })
  })
  return g
}

interface Kernel {
  memory: WebAssembly.Memory; __heap_base: WebAssembly.Global
  gemm(co: number, r: number, n: number, w: number, p: number, b: number, y: number): void; pack(r: number, n: number, st: number, rows: number, p: number): void; vm(r: number, n: number, x: number, w: number, y: number): void
  relu(n: number, x: number, y: number): void; prelu(n: number, x: number, a: number, y: number): void; line(n: number, x: number, s: number, b: number, y: number): void
  add: Two; sub: Two; mul: Two
}
type Two = (n: number, a: number, sa: number, b: number, sb: number, y: number) => void
/** p is a byte address. fixed: the same on every run. */
interface T { p: number; d: number[]; fixed: boolean }

const size = (d: number[]) => d.reduce((a, b) => a * b, 1), up4 = (n: number) => (n + 3) & ~3, even = (n: number) => (n + 1) & ~1
const tight = (d: number[]) => d.filter(x => x !== 1).join()
const JS2: Record<string, (a: number, b: number) => number> = { Add: (a, b) => a + b, Sub: (a, b) => a - b, Mul: (a, b) => a * b, Div: (a, b) => a / b, Pow: (a, b) => (b === 2 ? a * a : b === 0.5 ? Math.sqrt(a) : Math.pow(a, b)), Equal: (a, b) => +(a === b) }
const JS1: Record<string, (a: number) => number> = { Neg: a => -a, Sqrt: Math.sqrt, Log: Math.log, Exp: Math.exp, Tanh: Math.tanh, Sigmoid: a => 1 / (1 + Math.exp(-a)), Reciprocal: a => 1 / a, Abs: Math.abs }

export class Plain implements Filter {
  readonly rate: number; readonly hop: number; readonly lag: number; readonly name: string
  private k: Kernel; private f!: Float32Array; private u!: Uint32Array; private top: number
  private steps: (() => void)[] = []; private t = new Map<string, T>(); private back: [T, T][] = []; private clear: [number, number][] = []; private rings: { at: number }[] = []
  private x: T; private y: T

  constructor(file: Uint8Array, readonly info: ModelInfo) {
    this.rate = info.sample_rate; this.hop = info.hop; this.lag = info.delay.output_lag_samples; this.name = info.name
    this.k = new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(atob(KERNEL), c => c.charCodeAt(0)))).exports as unknown as Kernel
    this.top = this.k.__heap_base.value; this.views()
    const g = readOnnx(file)
    for (const i of g.init) this.t.set(i.name, this.fix(i))
    this.x = this.make(info.input.shape); this.t.set(info.input.name, this.x)
    for (const s of info.states) { const t = this.make(s.shape); this.t.set(s.input, t); this.clear.push([t.p, size(s.shape)]) }
    this.plan(g)
    const out = this.t.get(info.output.name)
    if (!out) throw new Error(`The model has no ${info.output.name}`)
    this.y = out
    this.reset()
  }
  reset() { for (const [p, n] of this.clear) this.f.fill(0, p >> 2, (p >> 2) + n); for (const r of this.rings) r.at = 0 }
  run(x: Float32Array, y: Float32Array) {
    this.f.set(x.subarray(0, this.hop), this.x.p >> 2)
    for (const s of this.steps) s()
    y.set(this.f.subarray(this.y.p >> 2, (this.y.p >> 2) + size(this.y.d)))
    for (const [from, to] of this.back) this.f.copyWithin(to.p >> 2, from.p >> 2, (from.p >> 2) + size(from.d))
  }

  private views() { this.f = new Float32Array(this.k.memory.buffer); this.u = new Uint32Array(this.k.memory.buffer) }
  /** Memory for n numbers, with a little room behind it as the kernels write in fours. */
  private mem(n: number) {
    const p = (this.top + 15) & ~15, short = (this.top = p + (n + 4) * 4) - this.k.memory.buffer.byteLength
    if (short > 0) { this.k.memory.grow(Math.ceil(short / 65536) + 16); this.views() }
    return p
  }
  private make(d: number[], fixed = false): T { return { p: this.mem(size(d)), d: [...d], fixed } }
  private fix(r: Raw) { const t = this.make(r.dims, true); this.f.set(r.data, t.p >> 2); return t }
  private vals(t: T) { return Array.from(this.f.subarray(t.p >> 2, (t.p >> 2) + size(t.d))) }

  private plan(g: Graph) {
    const by = new Map<string, Node>(), used = new Map<string, Node[]>(), ends = new Map(this.info.states.map(s => [s.output, s.input])), done = new Set<Node>()
    for (const n of g.nodes) { for (const o of n.out) by.set(o, n); for (const i of n.in) used.set(i, [...(used.get(i) ?? []), n]) }
    const alone = (n: Node | undefined, op: string) => (n?.op === op && used.get(n.out[0])?.length === 1 ? n : undefined)
    // x > 0 ? x : a * x comes out of the exporter as five steps
    const leaky = new Map<Node, { x: string; a: string }>()
    for (const s of g.nodes) {
      const pos = s.op === 'Sub' ? alone(by.get(s.in[0]), 'Relu') : undefined, m = pos && alone(by.get(s.in[1]), 'Mul')
      const neg = m && m.in.map(i => alone(by.get(i), 'Relu')).find(Boolean), flip = neg && alone(by.get(neg.in[0]), 'Neg')
      if (pos && m && neg && flip && flip.in[0] === pos.in[0]) { leaky.set(s, { x: pos.in[0], a: m.in.find(i => i !== neg.out[0])! }); for (const n of [pos, m, neg, flip]) done.add(n) }
    }
    for (const n of g.nodes) {
      if (done.has(n)) continue
      const i = n.in.map(x => this.t.get(x)), l = leaky.get(n)
      if (l && i.length) {
        const x = this.t.get(l.x)!, a = this.t.get(l.a)!
        if (!a.fixed || size(a.d) !== 1) throw new Error('This model needs a newer processor')
        const y = this.make(x.d), v = this.f[a.p >> 2], c = size(x.d)
        this.t.set(n.out[0], y); this.steps.push(() => this.k.prelu(c, x.p, v, y.p)); continue
      }
      // history + newest frame, looked at by one filter and kept for next time: turn it into a ring instead of moving it all along
      if (n.op === 'Concat' && n.a.axis === 2 && i.length === 2 && i[0]!.d.length === 4 && i[1]!.d[2] === 1 && this.info.states.some(s => s.input === n.in[0]) && used.get(n.in[0])!.length === 1) {
        const u = used.get(n.out[0]) ?? [], conv = u.find(x => x.op === 'Conv' && x.in[0] === n.out[0]), cut = u.find(x => x.op === 'Slice'), kept = i[0]!.d[2]
        const w = conv && this.t.get(conv.in[1])!, s = cut && cut.in.slice(1).map(x => this.constant(x, by)), dil = (conv?.a.dilations as number[])?.[0] ?? 1
        if (conv && cut && w && s && u.length === 2 && ends.get(cut.out[0]) === n.in[0] && !used.get(cut.out[0]) && w.d[3] === 1 && (w.d[2] - 1) * dil === kept && !((conv.a.pads as number[]) ?? []).some(Boolean) && ((conv.a.strides as number[]) ?? [1, 1]).every(x => x === 1) && (s[0]?.[0] === 1 || s[0]?.[0] === -kept) && (s[1]?.[0] ?? 0) >= kept + 1 && s[2]?.[0] === 2 && (s[3]?.[0] ?? 1) === 1) {
          this.ring(conv, i[1]!, kept + 1, dil); done.add(conv); done.add(cut); continue
        }
      }
      const at = this.steps.length, p = n.in.filter(Boolean).every(x => this.t.get(x)?.fixed)
      this.node(n, i)
      // nothing in it changes, so work it out once, now
      if (p) { for (const s of this.steps.splice(at)) s(); for (const o of n.out) { const t = this.t.get(o); if (t) t.fixed = true } }
    }
    for (const s of this.info.states) {
      if (by.get(s.output) && done.has(by.get(s.output)!)) continue
      const from = this.t.get(s.output), to = this.t.get(s.input)!
      if (!from || size(from.d) !== size(to.d)) throw new Error(`The model does not give back ${s.output}`)
      // a state that is only a view on another one has to be copied out before that one changes
      const own = this.make(from.d), c = size(from.d)
      this.steps.push(() => this.f.copyWithin(own.p >> 2, from.p >> 2, (from.p >> 2) + c)); this.back.push([own, to])
    }
  }
  private constant(name: string, by: Map<string, Node>) { const v = by.get(name)?.a.value as Raw | undefined, t = this.t.get(name); return v ? [...v.data] : t?.fixed ? this.vals(t) : undefined }

  /** w as [out][rows] into groups of four outputs. */
  private weights(w: Float32Array, co: number, rows: number) { const p = this.mem(up4(co) * rows), o = p >> 2; for (let c = 0; c < co; c++) for (let r = 0; r < rows; r++) this.f[o + (c >> 2) * 4 * rows + r * 4 + (c & 3)] = w[c * rows + r]; return p }
  private bias(b: T | undefined, co: number) { const p = this.mem(up4(co)); this.f.fill(0, p >> 2, (p >> 2) + up4(co)); if (b) this.f.copyWithin(p >> 2, b.p >> 2, (b.p >> 2) + co); return p }
  private read(t: T) { return this.f.slice(t.p >> 2, (t.p >> 2) + size(t.d)) }

  private ring(conv: Node, x: T, slots: number, dil: number) {
    const w = this.t.get(conv.in[1])!, [co, ci, kh] = w.d, F = x.d[3], rows = ci * kh, one = ci * F
    const wp = this.weights(this.read(w), co, rows), bp = this.bias(conv.in[2] ? this.t.get(conv.in[2]) : undefined, co), hist = this.mem(slots * one), ptr = this.mem(rows), pk = this.mem(rows * even(F)), y = this.make([1, co, 1, F]), raw = this.mem(up4(co) * even(F)), r = { at: 0 }
    this.rings.push(r); this.clear.push([hist, slots * one]); this.t.set(conv.out[0], y)
    this.steps.push(() => {
      this.f.copyWithin((hist >> 2) + r.at * one, x.p >> 2, (x.p >> 2) + one)
      // the oldest one sits right after the newest
      for (let t = 0; t < kh; t++) { const s = hist + ((r.at + 1 + t * dil) % slots) * one * 4; for (let c = 0; c < ci; c++) this.u[(ptr >> 2) + c * kh + t] = s + c * F * 4 }
      r.at = (r.at + 1) % slots
      this.k.pack(rows, F, 1, ptr, pk); this.product(co, rows, F, wp, pk, bp, raw, y.p)
    })
  }
  private product(co: number, rows: number, n: number, w: number, p: number, b: number, raw: number, y: number) {
    if (!(n & 1) && !(co & 3)) return this.k.gemm(co, rows, n, w, p, b, y)
    this.k.gemm(co, rows, even(n), w, p, b, raw)
    for (let c = 0; c < co; c++) this.f.copyWithin((y >> 2) + c * n, (raw >> 2) + c * even(n), (raw >> 2) + c * even(n) + n)
  }

  private conv(n: Node, x: T, w: T, b?: T) {
    const [co, ci, kh, kw] = w.d, [, cx, H, W] = x.d, [sh, sw] = (n.a.strides as number[]) ?? [1, 1], [dh, dw] = (n.a.dilations as number[]) ?? [1, 1], [t, l, bo, r] = (n.a.pads as number[]) ?? [0, 0, 0, 0]
    if (((n.a.group as number) ?? 1) !== 1 || cx !== ci || x.d[0] !== 1 || !w.fixed) throw new Error('This model needs a newer processor')
    const PH = H + t + bo, PW = W + l + r, oh = Math.floor((PH - (kh - 1) * dh - 1) / sh) + 1, ow = Math.floor((PW - (kw - 1) * dw - 1) / sw) + 1, rows = ci * kh * kw, pad = !!(t || l || bo || r)
    // one spare value behind each row, an odd width reads one step too far
    const px = pad || ow & 1 ? this.mem(ci * PH * PW + sw * 2) : x.p, wp = this.weights(this.read(w), co, rows), bp = this.bias(b, co), ptr = Array.from({ length: oh }, () => this.mem(rows)), pk = this.mem(rows * even(ow)), y = this.make([1, co, oh, ow]), raw = this.mem(up4(co) * even(ow)), row = oh > 1 ? this.mem(co * ow) : 0
    for (let o = 0; o < oh; o++) for (let c = 0, q = ptr[o] >> 2; c < ci; c++) for (let h = 0; h < kh; h++) for (let k = 0; k < kw; k++) this.u[q++] = px + ((c * PH + o * sh + h * dh) * PW + k * dw) * 4
    this.steps.push(() => {
      if (px !== x.p) for (let c = 0; c < ci; c++) for (let h = 0; h < H; h++) { const s = (x.p >> 2) + (c * H + h) * W; this.f.copyWithin((px >> 2) + (c * PH + h + t) * PW + l, s, s + W) }
      for (let o = 0; o < oh; o++) {
        this.k.pack(rows, ow, sw, ptr[o], pk); this.product(co, rows, ow, wp, pk, bp, raw, row || y.p)
        if (row) for (let c = 0; c < co; c++) this.f.copyWithin((y.p >> 2) + (c * oh + o) * ow, (row >> 2) + c * ow, (row >> 2) + (c + 1) * ow)
      }
    })
    return y
  }

  private matmul(a: T, b: T) {
    const m = a.d.at(-2)!, k = a.d.at(-1)!, n = b.d.at(-1)!, A = a.d.slice(0, -2), B = b.d.slice(0, -2), L = Math.max(A.length, B.length), dim = (s: number[], i: number) => s[i - L + s.length] ?? 1
    const batch = Array.from({ length: L }, (_, i) => Math.max(dim(A, i), dim(B, i))), y = this.make([...batch, m, n]), N = size(batch)
    const at = (s: number[], j: number) => { let o = 0, st = 1; for (let i = L - 1; i >= 0; i--) { const v = j % batch[i]; j = Math.floor(j / batch[i]); if (dim(s, i) > 1) o += v * st; st *= dim(s, i) } return o }
    const pa = Array.from({ length: N }, (_, j) => a.p + at(A, j) * m * k * 4), ib = Array.from({ length: N }, (_, j) => at(B, j))
    if (b.fixed) {
      const w = this.read(b), g = up4(n), wp = this.mem(size(B) * k * g)
      this.f.fill(0, wp >> 2, (wp >> 2) + size(B) * k * g)
      for (let q = 0; q < size(B); q++) for (let i = 0; i < k; i++) for (let j = 0; j < n; j++) this.f[(wp >> 2) + q * k * g + (j >> 2) * 4 * k + i * 4 + (j & 3)] = w[(q * k + i) * n + j]
      // a row can spill up to three values into the next one, which is written right after
      this.steps.push(() => { for (let q = 0; q < N; q++) for (let r = 0; r < m; r++) this.k.vm(k, n, pa[q] + r * k * 4, wp + ib[q] * k * g * 4, y.p + (q * m + r) * n * 4) })
    } else this.steps.push(() => { const { f } = this; for (let q = 0; q < N; q++) for (let r = 0; r < m; r++) for (let j = 0; j < n; j++) { let s = 0; for (let i = 0; i < k; i++) s += f[(pa[q] >> 2) + r * k + i] * f[(b.p >> 2) + (ib[q] * k + i) * n + j]; f[(y.p >> 2) + (q * m + r) * n + j] = s } })
    return y
  }

  private two(op: string, a: T, b: T) {
    const L = Math.max(a.d.length, b.d.length), dim = (s: number[], i: number) => s[i - L + s.length] ?? 1, d = Array.from({ length: L }, (_, i) => (dim(a.d, i) === 1 ? dim(b.d, i) : dim(a.d, i))), y = this.make(d), n = size(d), na = size(a.d), nb = size(b.d)
    const quick = ({ Add: this.k.add, Sub: this.k.sub, Mul: this.k.mul } as Record<string, Two>)[op], fn = JS2[op], even = (s: T, c: number) => c === 1 || tight(s.d) === tight(d)
    if (even(a, na) && even(b, nb)) {
      const sa = na === 1 ? 0 : 1, sb = nb === 1 ? 0 : 1
      if (quick) this.steps.push(() => quick(n, a.p, sa, b.p, sb, y.p))
      else this.steps.push(() => { const { f } = this, o = y.p >> 2, p = a.p >> 2, q = b.p >> 2; for (let i = 0; i < n; i++) f[o + i] = fn(f[p + i * sa], f[q + i * sb]) })
      return y
    }
    const map = (s: T) => Int32Array.from({ length: n }, (_, j) => { let o = 0, st = 1; for (let i = L - 1; i >= 0; i--) { const v = j % d[i]; j = Math.floor(j / d[i]); if (dim(s.d, i) > 1) o += v * st; st *= dim(s.d, i) } return (s.p >> 2) + o }), ia = map(a), ib = map(b)
    this.steps.push(() => { const { f } = this, o = y.p >> 2; for (let i = 0; i < n; i++) f[o + i] = fn(f[ia[i]], f[ib[i]]) })
    return y
  }
  /** y[i] = x[from[i]] */
  private gather(x: T, d: number[], from: (at: number[]) => number) {
    const n = size(d), at = d.map(() => 0), ix = new Int32Array(n)
    for (let i = 0; i < n; i++) { ix[i] = from(at); for (let k = d.length - 1; k >= 0 && ++at[k] === d[k]; k--) at[k] = 0 }
    if (ix.every((v, i) => v === ix[0] + i)) return { p: x.p + (n ? ix[0] : 0) * 4, d, fixed: false } as T
    const y = this.make(d)
    this.steps.push(() => { const { f } = this, o = y.p >> 2, s = x.p >> 2; for (let i = 0; i < n; i++) f[o + i] = f[s + ix[i]] })
    return y
  }
  private gru(n: Node, i: (T | undefined)[]) {
    const [x, W, R, B, , h0] = i, h = n.a.hidden_size as number, [seq, batch, k] = x!.d
    if (seq !== 1 || n.a.linear_before_reset !== 1 || (n.a.direction ?? 'forward') !== 'forward' || n.a.activations || !h0) throw new Error('This model needs a newer processor')
    const w = this.read(W!), r = this.read(R!), b = B ? this.read(B) : new Float32Array(6 * h), y = this.make([1, 1, batch, h]), z = new Float32Array(h), g = new Float32Array(h), sig = JS1.Sigmoid
    this.t.set(n.out[0], y); if (n.out[1]) this.t.set(n.out[1], { ...y, d: [1, batch, h] })
    this.steps.push(() => {
      const { f } = this
      for (let q = 0; q < batch; q++) {
        const xs = (x!.p >> 2) + q * k, hs = (h0.p >> 2) + q * h, o = (y.p >> 2) + q * h
        const wx = (g: number, j: number) => { let s = b[g * h + j]; for (let c = 0, p = (g * h + j) * k; c < k; c++) s += w[p + c] * f[xs + c]; return s }, rh = (g: number, j: number) => { let s = b[(3 + g) * h + j]; for (let c = 0, p = (g * h + j) * h; c < h; c++) s += r[p + c] * f[hs + c]; return s }
        for (let j = 0; j < h; j++) { z[j] = sig(wx(0, j) + rh(0, j)); g[j] = sig(wx(1, j) + rh(1, j)) }
        for (let j = 0; j < h; j++) f[o + j] = z[j] * f[hs + j] + (1 - z[j]) * Math.tanh(wx(2, j) + g[j] * rh(2, j))
      }
    })
  }

  private node(n: Node, i: (T | undefined)[]) {
    const x = i[0]!, a = n.a, set = (t: T) => { this.t.set(n.out[0], t) }, view = (d: number[]) => set({ p: x.p, d, fixed: false }), N = x ? size(x.d) : 0, rank = x?.d.length ?? 0, ax = (v: number, r = rank) => (v < 0 ? v + r : v)
    const nums = (k: number, name: string) => { const t = i[k]; if (t && !t.fixed) throw new Error('This model needs a newer processor'); return t ? this.vals(t) : (a[name] as number[] | undefined) }
    const steps = (d: number[]) => { const s = d.map(() => 1); for (let k = d.length - 2; k >= 0; k--) s[k] = s[k + 1] * d[k + 1]; return s }, dot = (s: number[], at: number[]) => { let o = 0; for (let k = 0; k < s.length; k++) o += s[k] * at[k]; return o }
    if (JS2[n.op]) return set(this.two(n.op, x, i[1]!))
    if (JS1[n.op]) { const y = this.make(x.d), fn = JS1[n.op]; this.steps.push(() => { const { f } = this, o = y.p >> 2, s = x.p >> 2; for (let k = 0; k < N; k++) f[o + k] = fn(f[s + k]) }); return set(y) }
    switch (n.op) {
      case 'Constant': { const v = (a.value ?? a.value_float ?? a.value_int) as Raw | number; return set(typeof v === 'number' ? this.fix({ name: '', dims: [], data: [v] }) : this.fix(v)) }
      case 'ConstantOfShape': { const d = nums(0, '')!; return set(this.fix({ name: '', dims: d, data: Array(size(d)).fill((a.value as Raw | undefined)?.data[0] ?? 0) })) }
      case 'Identity': case 'Cast': return view(x.d)
      case 'Reshape': { const s = nums(1, 'shape')!.map((v, k) => (v === 0 && !a.allowzero ? x.d[k] : v)), k = s.indexOf(-1); if (k >= 0) s[k] = N / -size(s); return view(s) }
      case 'Unsqueeze': { const ax1 = nums(1, 'axes')!, r = rank + ax1.length, s = new Set(ax1.map(v => ax(v, r))), left = [...x.d]; return view(Array.from({ length: r }, (_, k) => (s.has(k) ? 1 : left.shift()!))) }
      case 'Squeeze': { const s = nums(1, 'axes')?.map(v => ax(v)); return view(x.d.filter((v, k) => (s ? !s.includes(k) : v !== 1))) }
      case 'Relu': { const y = this.make(x.d); this.steps.push(() => this.k.relu(N, x.p, y.p)); return set(y) }
      case 'Clip': { const lo = nums(1, 'min')?.[0] ?? -Infinity, hi = nums(2, 'max')?.[0] ?? Infinity, y = this.make(x.d); this.steps.push(() => { const { f } = this; for (let k = 0; k < N; k++) f[(y.p >> 2) + k] = Math.min(hi, Math.max(lo, f[(x.p >> 2) + k])) }); return set(y) }
      case 'Trilu': { if (N !== 1) throw new Error('This model needs a newer processor'); return view(x.d) }
      case 'MatMul': return set(this.matmul(x, i[1]!))
      case 'Conv': return set(this.conv(n, x, i[1]!, i[2]))
      case 'GRU': return this.gru(n, i)
      case 'BatchNormalization': {
        const [s, b, m, v] = i.slice(1).map(t => this.read(t!)), ch = x.d[1], c = N / ch, y = this.make(x.d), g = s.map((q, k) => q / Math.sqrt(v[k] + ((a.epsilon as number) ?? 1e-5))), o = b.map((q, k) => q - m[k] * g[k])
        this.steps.push(() => { for (let k = 0; k < ch; k++) this.k.line(c, x.p + k * c * 4, g[k], o[k], y.p + k * c * 4) }); return set(y)
      }
      case 'Transpose': { const p = (a.perm as number[]) ?? x.d.map((_, k) => rank - 1 - k), s = steps(x.d), t = p.map(k => s[k]); return set(this.gather(x, p.map(k => x.d[k]), at => dot(t, at))) }
      case 'Gather': { const k = ax((a.axis as number) ?? 0), ix = i[1]!, v = nums(1, '')!.map(q => (q < 0 ? q + x.d[k] : q)), s = steps(x.d), e = ix.d.length, is = steps(ix.d), d = [...x.d.slice(0, k), ...ix.d, ...x.d.slice(k + 1)]; return set(this.gather(x, d, at => dot(s, [...at.slice(0, k), v[dot(is, at.slice(k, k + e))], ...at.slice(k + e)]))) }
      case 'Expand': { const t = nums(1, 'shape')!, L = Math.max(rank, t.length), dim = (s: number[], k: number) => s[k - L + s.length] ?? 1, d = Array.from({ length: L }, (_, k) => (dim(t, k) === 1 ? dim(x.d, k) : dim(t, k))), s = steps(x.d); return set(this.gather(x, d, at => dot(s, at.slice(L - rank).map((v, k) => (x.d[k] === 1 ? 0 : v))))) }
      case 'Where': { const y = this.make(x.d), [p, q] = [i[1]!, i[2]!]; if (size(p.d) !== N || size(q.d) !== N) throw new Error('This model needs a newer processor'); this.steps.push(() => { const { f } = this; for (let k = 0; k < N; k++) f[(y.p >> 2) + k] = f[((f[(x.p >> 2) + k] ? p : q).p >> 2) + k] }); return set(y) }
      case 'Slice': {
        const st = nums(1, 'starts')!, en = nums(2, 'ends')!, axes = (nums(3, 'axes') ?? st.map((_, k) => k)).map(v => ax(v)), by = nums(4, 'steps') ?? st.map(() => 1), d = [...x.d], from = x.d.map(() => 0), s = steps(x.d)
        if (by.some(v => v !== 1)) throw new Error('This model needs a newer processor')
        axes.forEach((k, j) => { const c = (v: number) => Math.max(0, Math.min(x.d[k], v < 0 ? v + x.d[k] : v)); from[k] = c(st[j]); d[k] = Math.max(0, c(en[j]) - from[k]) })
        const o = dot(s, from); return set(this.gather(x, d, at => o + dot(s, at)))
      }
      case 'Concat': {
        const l = (i as T[]).filter(t => size(t.d) > 0), k = ax(a.axis as number, l[0].d.length), d = [...l[0].d]; d[k] = l.reduce((s, t) => s + t.d[k], 0)
        const y = this.make(d), outer = size(d.slice(0, k)), whole = size(d.slice(k))
        this.steps.push(() => { const { f } = this; let o = y.p >> 2; for (const t of l) { const c = whole / d[k] * t.d[k]; for (let q = 0; q < outer; q++) f.copyWithin(o + q * whole, (t.p >> 2) + q * c, (t.p >> 2) + (q + 1) * c); o += c } }); return set(y)
      }
      case 'ReduceMean': case 'ReduceMax': {
        const s = new Set((nums(1, 'axes') ?? x.d.map((_, k) => k)).map(v => ax(v))), keep = (a.keepdims ?? 1) !== 0, d = x.d.map((v, k) => (s.has(k) ? 1 : v)), ds = steps(d), xs = steps(x.d), to = Int32Array.from({ length: N }, (_, j) => dot(ds, x.d.map((v, k) => (s.has(k) ? 0 : Math.floor(j / xs[k]) % v)))), y = this.make(d), M = size(d), max = n.op === 'ReduceMax', acc = new Float64Array(M)
        this.steps.push(() => { const { f } = this; acc.fill(max ? -Infinity : 0); for (let j = 0; j < N; j++) { const v = f[(x.p >> 2) + j]; if (!max) acc[to[j]] += v; else if (v > acc[to[j]]) acc[to[j]] = v } for (let j = 0; j < M; j++) f[(y.p >> 2) + j] = max ? acc[j] : acc[j] / (N / M) })
        return set({ ...y, d: keep ? d : x.d.filter((_, k) => !s.has(k)) })
      }
      case 'Softmax': { const c = x.d.at(-1)!, y = this.make(x.d); if (ax((a.axis as number) ?? -1) !== rank - 1) throw new Error('This model needs a newer processor'); this.steps.push(() => { const { f } = this; for (let q = 0; q < N; q += c) { const e = f.subarray((x.p >> 2) + q, (x.p >> 2) + q + c), m = Math.max(...e); let s = 0; for (const v of e) s += Math.exp(v - m); for (let k = 0; k < c; k++) f[(y.p >> 2) + q + k] = Math.exp(e[k] - m) / s } }); return set(y) }
    }
    throw new Error(`The model uses ${n.op}, which cannot run on this processor`)
  }
}
