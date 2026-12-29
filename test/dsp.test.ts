import { describe, expect, it } from 'vitest'
import { PskRx, RttyRx, pskMod, rttyMod, varicode } from '../src/core/modem.ts'
import { CwRx, keying } from '../src/core/cwdec.ts'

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
describe('cw copy', () => {
  for (const wpm of [15, 25, 32, 40]) it(wpm + ' wpm', () => { const t = 'CQ TEST K1ABC K1ABC TEST 5NN 14 TU W3LPL'; expect(feed(new CwRx(600, SR), noise(cw(t, wpm), 0.15)).trim()).toContain('K1ABC TEST 5NN 14 TU W3LPL') })
})
