import { describe, expect, it } from 'vitest'
import { PskRx, RttyRx, pskMod, rttyMod, varicode } from '../src/core/modem.ts'
import { keying } from '../src/core/cwdec.ts'
import { CwDecoder } from '../src/core/cw/decoder.ts'
import { Skimmer } from '../src/core/cw/skimmer.ts'

const SR = 12000
let seed = 7
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
const noise = (a: Float32Array, n: number, pad = 0.5) => { const o = new Float32Array(a.length + 2 * pad * SR); o.set(a, pad * SR); for (let i = 0; i < o.length; i++) o[i] += Math.sqrt(-2 * Math.log(rnd() || 1e-9)) * Math.cos(2 * Math.PI * rnd()) * n; return o }
const feed = (rx: { feed(a: Float32Array): string }, a: Float32Array) => { let s = ''; for (let i = 0; i < a.length; i += 1024) s += rx.feed(a.subarray(i, i + 1024)); return s }
const cw = (t: string, wpm: number, f = 600) => { const k = keying(t, wpm), n = k.reduce((a, b) => a + b.on + b.off, 0); const o = new Float32Array(Math.ceil((n / 1000) * SR)); let p = 0; for (const e of k) { const a = (p / 1000) * SR, b = a + (e.on / 1000) * SR; for (let i = Math.ceil(a); i < b; i++) o[i] = 0.5 * Math.sin((2 * Math.PI * f * i) / SR); p += e.on + e.off } return o }

describe('modems', () => {
  const o = { mark: 2125, shift: 170, baud: 45.45, reverse: false, usos: true, squelch: 0.2 }
  it('rtty round trip with noise', () => { const t = 'CQ TEST K1ABC K1ABC CQ 599 14-001 (OK)'; expect(feed(new RttyRx(o, SR), noise(rttyMod(t, o, SR), 0.5))).toContain(t) })
  it('rtty reverse', () => { const r = { ...o, reverse: true }; expect(feed(new RttyRx(r, SR), noise(rttyMod('DL1ABC 599 14', r, SR), 0.1))).toContain('DL1ABC 599 14'); expect(feed(new RttyRx(o, SR), noise(rttyMod('DL1ABC 599 14', r, SR), 0.1))).not.toContain('DL1ABC') })
  it('stays quiet on noise', () => expect(feed(new RttyRx({ ...o, squelch: 0.55 }, SR), noise(new Float32Array(SR * 20), 0.5)).length).toBeLessThan(3))
  it('varicode table is sane', () => { expect(varicode).toHaveLength(128); expect(new Set(varicode).size).toBe(128); expect(varicode.every(v => /^1(.*1)?$/.test(v) && !v.includes('00'))).toBe(true) })
  it('psk31 round trip off frequency', () => { const t = 'CQ CQ de K1ABC K1ABC pse k 599 001'; const s = feed(new PskRx(1002, SR), noise(pskMod(t, 1000, SR), 0.4)); expect(s).toContain('de K1ABC K1ABC pse k 599 001') })
  it('psk63', () => expect(feed(new PskRx(1500, SR, 62.5), noise(pskMod('test K1ABC 59914', 1500, SR, 62.5), 0.2))).toContain('K1ABC 59914'))
})
// a radio's CW filter, three band passes in a row
const narrow = (x: Float32Array, f: number, bw: number) => { let y = x; for (const k of [-0.35, 0, 0.35]) { const w = (2 * Math.PI * (f + k * bw)) / SR, a = Math.sin(w) / (2 * (f / (bw * 0.7))); let x1 = 0, x2 = 0, y1 = 0, y2 = 0; y = y.map(v => { const o = (a * v - a * x2 + 2 * Math.cos(w) * y1 - (1 - a) * y2) / (1 + a); x2 = x1; x1 = v; y2 = y1; y1 = o; return o }) } return y }
const copy = (x: Float32Array, hold?: number) => { let s = ''; const d = new CwDecoder(SR, { onText: c => { s += c } }); if (hold) d.setTone(hold); for (let i = 0; i < x.length; i += 512) d.process(x.subarray(i, i + 512)); return s.trim() }
const T = 'CQ TEST K1ABC K1ABC TEST 5NN 14 TU W3LPL'
describe('cw copy', () => {
  for (const wpm of [15, 25, 28, 32, 40]) it(wpm + ' wpm', () => expect(copy(noise(cw(T, wpm), 0.15, 2))).toBe(T))
  it('clean tone, no noise at all', () => expect(copy(noise(cw(T, 28), 0, 2))).toBe(T))
  it('finds the pitch by itself', () => { for (const f of [430, 660, 900]) expect(copy(noise(cw(T, 28, f), 0.3, 2))).toBe(T) })
  it('works through narrow radio filters', () => { for (const bw of [500, 250]) expect(copy(narrow(noise(cw(T, 25), 0.4, 2), 600, bw))).toBe(T) })
  it('prints nothing on an empty frequency', () => { const e = noise(new Float32Array(SR * 60), 0.02); for (const x of [e, narrow(e, 600, 500), narrow(e, 600, 250), new Float32Array(SR * 20)]) { expect(copy(x)).toBe(''); expect(copy(x, 600)).toBe('') } })
  it('reads other stations at the same time', () => {
    const a = cw(Array(4).fill('CQ TEST W3LPL W3LPL TEST').join(' '), 30, 600), b = cw(Array(3).fill('CQ TEST K1ABC K1ABC TEST').join(' '), 26, 850), x = noise(a.map((v, i) => v + (b[i] ?? 0) * 0.3), 0.02, 1)
    let m = '', o = ''; const d = new CwDecoder(SR, { onText: c => { m += c } }), k = new Skimmer(SR)
    for (let i = 0; i < x.length; i += 512) { const y = x.subarray(i, i + 512); d.process(y); k.process(y, d); for (const l of k.take()) if (Math.abs(l.tone - 850) < 20) o += l.text }
    expect(m).toContain('CQ TEST W3LPL W3LPL TEST'); expect(o).toContain('CQ TEST K1ABC K1ABC TEST')
  })
})
