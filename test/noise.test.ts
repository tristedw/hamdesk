import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { WebSocket as WS } from 'ws'
import * as ort from 'onnxruntime-web/wasm'
import { Chain, type ChainSet } from '../src/core/noise/chain.ts'
import { CwFilter } from '../src/core/noise/cw.ts'
import { Far } from '../src/core/noise/far.ts'
import { Plain, TOGETHER, hasSimd } from '../src/core/noise/plain.ts'
import { checkSet, Model, type ModelInfo } from '../src/core/noise/model.ts'
import { kindOf, Pick } from '../src/core/noise/pick.ts'
import { findDev, intoRadio, type Dev } from '../src/core/noise/route.ts'
import { keying } from '../src/core/cwdec.ts'
import { serve } from '../src/server/http.ts'

ort.env.wasm.numThreads = 1
const DIR = 'data/noise/', info = checkSet(JSON.parse(fs.readFileSync(DIR + 'model.json', 'utf8')))
const f32 = (f: string) => { const b = fs.readFileSync(f); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)) }
const open = async (k: 'ssb' | 'cw' | 'detector') => { const i = info.models[k] as ModelInfo; return new Model(ort, await ort.InferenceSession.create(new Uint8Array(fs.readFileSync(DIR + i.file)), { executionProviders: ['wasm'] }), i) }
let seed = 3
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff }, gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd())
const cw = (sr: number, secs: number, hz: number, amp: number) => { const y = new Float32Array(sr * secs); let t = sr * 0.5; while (t < y.length) for (const k of keying('CQ TEST VE7TXK ', 25)) { const b = t + (k.on * sr) / 1000; for (let i = Math.floor(t); i < b && i < y.length; i++) y[i] = amp * Math.min(1, (i - t) / (sr * 0.005), (b - i) / (sr * 0.005)) * Math.sin((2 * Math.PI * hz * i) / sr); t = b + (k.off * sr) / 1000 } return y }
/** signal to everything else, dB */
const sdr = (y: Float32Array, s: Float32Array, from: number) => { let a = 0, b = 0, c = 0; for (let i = from; i < s.length; i++) { a += y[i] * s[i]; b += s[i] ** 2; c += y[i] ** 2 } const p = (a * a) / b; return 10 * Math.log10(p / (c - p + 1e-12)) }
const late = (s: Float32Array, d: number) => { const y = new Float32Array(s.length); y.set(s.subarray(0, s.length - d), d); return y }
const amp = (x: Float32Array, hz: number, a: number, b: number) => { let c = 0, s = 0; for (let i = a; i < b; i++) { const w = (2 * Math.PI * hz * i) / 48000; c += x[i] * Math.cos(w); s += x[i] * Math.sin(w) } return (2 * Math.hypot(c, s)) / (b - a) }
const through = async (c: Chain, x: Float32Array, at?: (i: number) => void) => { const y = new Float32Array(x.length); for (let i = 0; i + c.size <= x.length; i += c.size) { at?.(i); await c.run(x.subarray(i, i + c.size), y.subarray(i, i + c.size)) } return y }
const base: ChainSet = { on: true, strength: 1, notch: false, mode: 'cw' }

describe('noise canceller', () => {
  it('ships the model files model.json describes', () => { for (const m of Object.values(info.models)) if (m) expect(createHash('sha256').update(fs.readFileSync(DIR + m.file)).digest('hex')).toBe(m.sha256) })
  it('runs the voice and CW models and the detector to the same numbers they were made with', async () => {
    for (const [k, a, b] of [['ssb', 'ssb-in', 'ssb-out'], ['cw', 'cw-in', 'cw-out'], ['detector', 'ear-in', 'ear-out']] as const) {
      const m = await open(k), x = f32(`test/noise/${a}.f32`), want = f32(`test/noise/${b}.f32`), n = k === 'detector' ? 3 : m.hop, y = new Float32Array(n)
      let worst = 0
      for (let i = 0, o = 0; i + m.hop <= x.length; i += m.hop, o += n) { await m.run(x.subarray(i, i + m.hop), y); for (let j = 0; j < n; j++) worst = Math.max(worst, Math.abs(y[j] - want[o + j])) }
      expect(worst).toBeLessThan(1e-4)
    }
  })
  it('runs the models the same on processors without SSE4.1', () => {
    expect(hasSimd()).toBe(true)
    for (const [k, a, b] of [['ssb', 'ssb-in', 'ssb-out'], ['cw', 'cw-in', 'cw-out'], ['detector', 'ear-in', 'ear-out']] as const) {
      const i = info.models[k] as ModelInfo, m = new Plain(new Uint8Array(fs.readFileSync(DIR + i.file)), i), x = f32(`test/noise/${a}.f32`), want = f32(`test/noise/${b}.f32`), n = k === 'detector' ? 3 : m.hop, y = new Float32Array(n)
      // twice, a reset has to clear all it remembers
      for (let go = 0; go < 2; go++) {
        let worst = 0
        m.reset()
        for (let i = 0, o = 0; i + m.hop <= x.length; i += m.hop, o += n) { m.run(x.subarray(i, i + m.hop), y); for (let j = 0; j < n; j++) worst = Math.max(worst, Math.abs(y[j] - want[o + j])) }
        expect(worst).toBeLessThan(1e-5)
      }
    }
  })
  it('gets the same sound out a few steps at a time', () => {
    for (const k of ['ssb', 'cw'] as const) for (const times of [2, TOGETHER]) {
      const i = info.models[k] as ModelInfo, x = f32(`test/noise/${k}-in.f32`), want = f32(`test/noise/${k}-out.f32`), m = new Plain(new Uint8Array(fs.readFileSync(DIR + i.file)), i, times), y = new Float32Array(m.hop)
      expect(m.hop).toBe(i.hop * times)
      // one step done in the app instead of the kernel and old processors get the slow way
      expect(m.image(), `${k} can run in the helper`).toBeTruthy()
      for (let go = 0; go < 2; go++) {
        let worst = 0
        m.reset()
        for (let o = 0; o + m.hop <= x.length; o += m.hop) { m.run(x.subarray(o, o + m.hop), y); for (let j = 0; j < m.hop; j++) worst = Math.max(worst, Math.abs(y[j] - want[o + j])) }
        expect(worst).toBeLessThan(1e-5)
      }
    }
  })
  it('gets the same sound from the helper program, and carries on when it goes away', async ctx => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-noise-')), exe = path.join(dir, 'noise')
    if (process.platform !== 'win32' && spawnSync('cc', ['-O2', '-DALONE', '-fno-strict-aliasing', '-o', exe, 'native/noise.c', '-lm']).status !== 0) return ctx.skip()
    if (process.platform !== 'win32') process.env.HAMDESK_NOISE = exe
    const r = await serve({ dir, ui: 'src/ui', data: 'data', version: '0', token: 'tok' }), i = info.models.ssb as ModelInfo, x = f32('test/noise/ssb-in.f32'), want = f32('test/noise/ssb-out.f32')
    const Real = globalThis.WebSocket
    globalThis.WebSocket = class extends WS { constructor(u: string) { super(u, { headers: { cookie: `hamdesk${r.port}=tok`, origin: `http://127.0.0.1:${r.port}` } }) } } as unknown as typeof WebSocket
    try {
      let spare = 0
      const f = await Far.open(`ws://127.0.0.1:${r.port}/noise/app/ssb`, i, () => { spare++; return new Plain(new Uint8Array(fs.readFileSync(DIR + i.file)), i, TOGETHER) })
      expect(f).toBeTruthy()
      const y = new Float32Array(f!.hop)
      for (let go = 0; go < 2; go++) {
        let worst = 0
        f!.reset()
        for (let o = 0; o + f!.hop <= x.length; o += f!.hop) { await f!.run(x.subarray(o, o + f!.hop), y); for (let j = 0; j < y.length; j++) worst = Math.max(worst, Math.abs(y[j] - want[o + j])) }
        expect(worst).toBeLessThan(1e-5)
      }
      expect(spare).toBe(0)
      f!.close(); y.fill(9)
      await f!.run(x.subarray(0, f!.hop), y)
      expect(spare).toBe(1); expect(y.every(v => Math.abs(v) < 1)).toBe(true)
      expect(await Far.open(`ws://127.0.0.1:${r.port}/noise/own/ssb`, i, () => { throw new Error() })).toBe(null)
    } finally { globalThis.WebSocket = Real; delete process.env.HAMDESK_NOISE; await r.close(); fs.rmSync(dir, { recursive: true }) }
  }, 30000)
  it('gives the plain sound once a filter is dropped, without a gap', async () => {
    const x = cw(48000, 4, 700, 0.2).map(v => v + gauss() * 0.02), c = new Chain(base, { cw: new CwFilter() }), y = await through(c, x, i => { if (i === 96000) c.skip('cw') })
    expect(c.active).toBe(false)
    for (let i = 110000; i < y.length; i++) if (y[i] !== x[i]) throw new Error('not the plain sound at ' + i)
    expect(y.every(Number.isFinite)).toBe(true)
  })
  it('cleans CW without a model, loud or weak, one signal or two', () => {
    for (const [level, gain] of [[0.1, 10], [0.05, 10]]) {
      const s = cw(8000, 20, 600, level), t = cw(8000, 20, 1100, level * 0.7), both = s.map((v, i) => v + t[(i + 9000) % t.length]), x = both.map(v => v + gauss() * 0.07), f = new CwFilter(), y = new Float32Array(x.length)
      for (let i = 0; i < x.length; i += 80) f.run(x.subarray(i, i + 80), y.subarray(i, i + 80))
      expect(sdr(y, late(both, f.lag), 40000) - sdr(x, both, 40000)).toBeGreaterThan(gain)
    }
  })
  it('gives back the untouched sound at no strength, on time', async () => {
    const x = cw(48000, 3, 700, 0.2), c = new Chain({ ...base, strength: 0 }, { cw: new CwFilter() }), y = await through(c, x)
    expect(sdr(y, late(x, Math.round(c.delay)), 48000)).toBeGreaterThan(35)
    const o = new Chain({ ...base, on: false }, { cw: new CwFilter() }), z = await through(o, x)
    expect(z.every((v, i) => v === x[i])).toBe(true)
  })
  it('takes a whistle out of voice', async () => {
    const x = Float32Array.from({ length: 48000 * 4 }, (_, i) => 0.1 * Math.sin((2 * Math.PI * 1500 * i) / 48000) + gauss() * 0.02), c = new Chain({ ...base, mode: 'ssb', notch: true, strength: 0 }, { ssb: new CwFilter() }), y = await through(c, x)
    expect(c.whistles().map(f => Math.abs(f - 1500) < 4)).toEqual([true])
    expect(amp(y, 1500, 48000 * 3, 48000 * 4)).toBeLessThan(0.01)
  })
  it('hears CW by itself and changes over without a gap', async () => {
    const x = cw(48000, 5, 700, 0.2).map(v => v + gauss() * 0.02), ear = await open('detector'), c = new Chain({ ...base, mode: null }, { ssb: await open('ssb'), cw: new CwFilter() }, { f: ear, pick: new Pick(ear.info.decision) }), modes: string[] = []
    c.onMode = k => modes.push(k)
    const y = await through(c, x)
    expect(modes).toEqual(['cw'])
    expect(sdr(y, late(x, Math.round(c.delay)), 48000 * 3)).toBeGreaterThan(8)
    expect(y.reduce((a, v) => Math.max(a, Math.abs(v)), 0)).toBeLessThan(0.4)
  }, 30000)
  it('starts fresh after it was off', async () => {
    const x = cw(48000, 6, 700, 0.2), c = new Chain(base, { cw: new CwFilter() }), y = await through(c, x, i => { if (i === 96000) c.update({ ...base, on: false }); if (i === 144000) c.update(base) })
    expect(sdr(y.slice(170000), late(x, Math.round(c.delay)).slice(170000), 0)).toBeGreaterThan(12)
  })
  it('knows what the radio mode means', () => {
    expect(['CW', 'CWR', 'CW-R'].map(kindOf)).toEqual(['cw', 'cw', 'cw'])
    expect(['USB', 'LSB', 'AM', 'FM', 'FM-N'].map(kindOf)).toEqual(['ssb', 'ssb', 'ssb', 'ssb', 'ssb'])
    expect(['RTTY', 'DATA-U', 'PKTUSB', 'USB-D', 'DIGU', 'FT8', 'PSK31'].map(kindOf)).toEqual(Array(7).fill('off'))
    expect(kindOf('')).toBe(null)
  })
  it('never plays into the radio by accident', () => {
    const d = (deviceId: string, groupId: string, label: string): Dev => ({ deviceId, groupId, label, kind: 'audiooutput' })
    const pc = [d('default', 'g1', 'Default - Speakers (USB Audio CODEC)'), d('a', 'g1', 'Speakers (USB Audio CODEC)'), d('b', 'g2', 'Speakers (Realtek Audio)')]
    expect(intoRadio('', pc, [''])).toBe(true)
    expect(intoRadio('b', pc, ['a'])).toBe(false)
    expect(intoRadio('a', pc, ['a'])).toBe(true)
    const laptop = [d('default', 'g', 'Default - Headphones'), d('x', 'g', 'Headphones')]
    expect(intoRadio('', laptop, ['', ''])).toBe(false)
    expect(intoRadio('', laptop, ['x'])).toBe(true)
    const linux = [d('default', 'default', 'Default'), d('s', '1', 'Speakers'), d('r', '2', 'USB Audio CODEC')]
    expect(intoRadio('', linux, [])).toBe(true)
    expect(intoRadio('s', linux, [])).toBe(false)
    expect(intoRadio('', linux.slice(0, 2), [])).toBe(false)
  })
  it('finds a sound device again when its id has changed', () => {
    const d = (deviceId: string, label: string): Dev => ({ deviceId, label, groupId: '', kind: 'audiooutput' }), l = [d('default', 'Default'), d('n1', 'Speakers'), d('n2', 'Headset'), d('n3', 'Headset')]
    expect(findDev('n2', 'Speakers', 'audiooutput', l)).toBe('n2')
    expect(findDev('old', 'Speakers', 'audiooutput', l)).toBe('n1')
    // two alike or no name: no guessing
    expect(findDev('old', 'Headset', 'audiooutput', l)).toBe('')
    expect(findDev('old', '', 'audiooutput', l)).toBe('')
  })
  it('turns down model files it does not know', () => {
    expect(() => checkSet({ format: 2, models: {} })).toThrow(/newer HamDesk/)
    expect(() => checkSet({ format: 1, models: { ssb: { ...info.models.ssb, file: '../x.onnx' } } })).toThrow()
  })
  it('serves its own and the user\'s models, nothing else', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-noise-')), r = await serve({ dir, ui: 'src/ui', data: 'data', version: '0', token: 'tok' }), h = { cookie: `hamdesk${r.port}=tok` }, at = (p: string) => fetch(`http://127.0.0.1:${r.port}${p}`, { headers: h })
    fs.mkdirSync(path.join(dir, 'noise')); fs.writeFileSync(path.join(dir, 'noise', 'model.json'), '{"mine":1}'); fs.writeFileSync(path.join(dir, 'secret'), 'x')
    expect((await (await at('/d/noise/app/model.json')).json()).format).toBe(1)
    expect(await (await at('/d/noise/own/model.json')).json()).toEqual({ mine: 1 })
    expect((await at('/d/noise/own/..%2Fsecret')).status).toBe(404)
    await r.close(); fs.rmSync(dir, { recursive: true })
  })
})
