import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { BINS, Lines, centerFor, halves, plan, noneWhy, sdrCfg, sdrPrograms, sdrWhy, usbSdrs, windowFor, type SdrCfg, type SdrKind, type SdrLine, type SdrState } from '../src/core/sdr.ts'
import { ifOf } from '../src/core/iftap.ts'
import { SdrDesk } from '../src/server/sdr/desk.ts'
import { Blocks, reader } from '../src/server/sdr/usb.ts'
import { Bursts } from '../src/server/sdr/base.ts'
import { rtlTcp, sdrConnect, spyServer } from './fake/sdrnet.ts'

const nap = (ms: number) => new Promise(r => setTimeout(r, ms))
const wait = async (f: () => unknown, ms = 9000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return; await nap(10) } throw new Error('timed out waiting for ' + f) }
const open: (() => unknown)[] = []
afterEach(async () => { for (const f of open.splice(0).reverse()) await f() })

const tone = (hz: number, rate: number, n: number, amp = 0.1) => { const o = new Float32Array(n * 2); for (let k = 0; k < n; k++) { const a = (2 * Math.PI * hz * k) / rate; o[2 * k] = amp * Math.cos(a) + (Math.random() - 0.5) * 0.001 + 0.05; o[2 * k + 1] = amp * Math.sin(a) + (Math.random() - 0.5) * 0.001 } return o }
const peak = (l: Uint8Array | number[]) => l.indexOf(Math.max(...l))
/** Hz of the strongest signal in a line */
const top = (l: SdrLine) => { const d = Buffer.from(l.d, 'base64'); return l.lo + ((peak([...d]) + 0.5) / d.length) * (l.hi - l.lo) }
const at = (l: SdrLine, hz: number) => { const d = Buffer.from(l.d, 'base64'), x = Math.round(((hz - l.lo) / (l.hi - l.lo)) * d.length); return Math.max(...d.subarray(Math.max(0, x - 3), x + 4)) }

/** Is there a signal where it should be, give or take. */
const shows = (l: SdrLine, hz: number, off = 600) => { const d = [...Buffer.from(l.d, 'base64')], st = (l.hi - l.lo) / d.length, x = Math.floor((hz - 8000 - l.lo) / st), p = d.slice(Math.max(0, x), x + Math.ceil(16000 / st)); return Math.max(...p) > 60 && Math.abs(l.lo + (Math.max(0, x) + peak(p) + 0.5) * st - hz) < off }

describe('waterfall lines', () => {
  it('puts a signal where it belongs', () => {
    for (const [span, hz] of [[200000, 31000], [200000, -77000], [1000000, 420000], [10000, 2500]]) {
      const len = plan(2e6, span, 10).len, l = new Lines().push(tone(hz, 2e6, len * 2), 2e6, len, -span / 2, span / 2)!
      expect(l.length).toBe(BINS); expect(Math.abs(-span / 2 + ((peak(l) + 0.5) / BINS) * span - hz)).toBeLessThan((span / BINS) * 1.6)
    }
  })
  it('turns an upside down band around', () => { const l = new Lines().push(tone(30000, 2e6, 16384), 2e6, 8192, 100000, -100000)!; expect(Math.abs(peak(l) - ((100000 - 30000) / 200000) * BINS)).toBeLessThan(3) })
  it('takes the false signal in the middle out', () => { const l = new Lines().push(tone(30000, 2e6, 16384), 2e6, 8192, -100000, 100000)!; expect(Math.max(...l.slice(395, 405))).toBeLessThan(70) })
  it('keeps the noise at one height when the gain changes', () => {
    const w = new Lines(), a = w.push(tone(30000, 2e6, 16384), 2e6, 8192, -1e5, 1e5)!, b = w.push(tone(30000, 2e6, 16384).map(x => x * 30), 2e6, 8192, -1e5, 1e5)!, m = (l: Uint8Array) => [...l].sort((x, y) => x - y)[BINS >> 2]
    expect(Math.abs(m(a) - m(b))).toBeLessThan(6); expect(m(a)).toBeGreaterThan(20)
  })
  it('leaves what the SDR does not reach empty', () => { const l = new Lines().push(tone(1000, 2e5, 16384), 2e5, 8192, -2e5, 2e5)!; expect(Math.max(...l.slice(0, 190))).toBe(0); expect(l[400]).toBeGreaterThan(0) })
  it('uses enough of the signal, but not more than the computer can take', () => {
    for (const r of [15625, 125e3, 5e5, 2e6, 1e7]) for (const f of [1, 6, 10, 20]) for (const b of [0, 8, 250]) { const p = plan(r, r * 0.7, f, b); expect(p.len * p.n * (b === 8 ? Math.min(f, r / p.len) : f)).toBeLessThan(1.1e6); expect(p.len * p.n).toBeLessThanOrEqual(262144) }
    expect(plan(5e5, 364000, 6)).toEqual({ len: 16384, n: 4 }); expect(halves(2e6, 364000)).toBe(2); expect(halves(2e6, 10000)).toBe(7); expect(halves(2e6, 1.5e6)).toBe(0)
  })
  it('levels a slope in the noise but leaves a voice alone', () => {
    const n = 16384, f = new Float32Array(n * 4); let a = 0, b = 0
    for (let k = 0; k < n * 2; k++) { a = a * 0.6 + (Math.random() - 0.5) * 0.1; b = b * 0.6 + (Math.random() - 0.5) * 0.1; f[2 * k] = a; f[2 * k + 1] = b }
    const m = (l: Uint8Array, x: number) => [...l.slice(x, x + 100)].sort((p, q) => p - q)[50], raw = new Lines().push(f, 5e5, 1024, -2e5, 2e5)!, flat = new Lines().push(f, 5e5, 1024, -2e5, 2e5, { flat: true })!
    expect(m(raw, 350) - m(raw, 0)).toBeGreaterThan(12); expect(Math.abs(m(flat, 350) - m(flat, 0))).toBeLessThan(5)
  })
  it('averages lines, and starts over when the view moves', () => {
    const w = new Lines(), noise = () => Float32Array.from({ length: 8192 }, () => Math.random() - 0.5), dev = (l: Uint8Array) => { const m = l.reduce((s, v) => s + v, 0) / l.length; return Math.sqrt(l.reduce((s, v) => s + (v - m) ** 2, 0) / l.length) }
    const a = dev(w.push(noise(), 2e5, 4096, -8e4, 8e4, { avg: 0.85 })!); let l = new Uint8Array(0); for (let k = 0; k < 20; k++) l = w.push(noise(), 2e5, 4096, -8e4, 8e4, { avg: 0.85 }) as never; expect(dev(l)).toBeLessThan(a * 0.6); expect(dev(w.push(noise(), 2e5, 4096, -7e4, 9e4, { avg: 0.85 })!)).toBeGreaterThan(a * 0.7)
  })
  it('says no to too little', () => expect(new Lines().push(new Float32Array(100), 2e6, 1024, -1, 1)).toBeNull())
})

describe('what to show', () => {
  it('shows a whole band and stays put in it', () => { const a = windowFor(14010000, 0, 2e6), b = windowFor(14300000, 0, 2e6); expect(a).toEqual(b); expect(a.lo).toBeLessThan(14e6); expect(a.hi).toBeGreaterThan(14350000) })
  it('moves only near the edge', () => { const a = windowFor(14100000, 1e5, 2e6); expect(windowFor(14130000, 1e5, 2e6, a)).toBe(a); expect(windowFor(14145000, 1e5, 2e6, a).lo).toBe(14095000); expect(windowFor(14101000, 1e5, 2e6, a, false).lo).toBe(14051000) })
  it('shows what fits of a band that is too wide', () => { const a = windowFor(28500000, 0, 1e6); expect(a.hi - a.lo).toBe(1e6) })
  it('keeps the middle of the SDR out of the picture when it can', () => { const w = { lo: 14e6, hi: 14.2e6 }, c = centerFor(w, 1.6e6); expect(c).toBeGreaterThan(w.hi); expect(w.lo).toBeGreaterThan(c - 0.8e6); expect(centerFor({ lo: 14e6, hi: 15e6 }, 1.6e6)).toBe(14.5e6) })
})

describe('what is wrong', () => {
  const x = { usb: [], errs: [], programs: [], platform: 'win32' }
  it('knows SDRs by their USB numbers', () => expect(usbSdrs(['1df7:3000', '0bda:2838', '046d:c52b', '1D50:6089']).map(u => u.kind)).toEqual(['sdrplay', 'rtlsdr', 'hackrf']))
  it('knows programs that hold one', () => expect(sdrPrograms(['SDRuno.exe', 'C:\\x\\SDRconnect.exe', 'explorer.exe', '/usr/bin/gqrx', 'SDRuno.exe'])).toEqual(['SDRuno', 'SDRconnect', 'Gqrx']))
  it('says what to do', () => {
    expect(noneWhy(x)).toContain('Plug one into')
    expect(noneWhy({ ...x, usb: usbSdrs(['1df7:3000']), errs: [{ kind: 'sdrplay', code: 'nolib', text: '' }] })).toBe('SDRplay is plugged in. SDRplay: Install the SDRplay API from sdrplay.com, then press Look again.')
    expect(noneWhy({ ...x, usb: usbSdrs(['1df7:3000']), programs: ['SDRuno'] })).toContain('SDRuno is open and probably has it. Close it')
    expect(noneWhy({ ...x, programs: ['SDRuno'] })).toContain('Close it, then press Look again')
    expect(sdrWhy('sdrplay', 'noservice', '', x)).toContain('SDRplay API Service'); expect(sdrWhy('rtlsdr', 'driver', '', x)).toContain('Zadig')
    expect(sdrWhy('rtlsdr', 'nolib', '', { ...x, platform: 'linux' })).toContain('librtlsdr '); expect(sdrWhy('sdrplay', 'oldlib', '2.13', x)).toContain('version 2.13')
  })
  it('has no broken sentences', () => { for (const k of ['sdrplay', 'rtlsdr', 'airspyhf', 'hackrf', 'soapy'] as SdrKind[]) for (const c of ['nolib', 'oldlib', 'noservice', 'driver', 'busy', 'none', 'open', 'lost']) for (const platform of ['win32', 'linux', 'darwin']) for (const programs of [[], ['SDRuno', 'HDSDR']]) { const t = sdrWhy(k, c, '', { programs, platform }); expect(t).toMatch(/^[A-Z][^]*[a-zA-Z0-9]\.$/); expect(t).not.toMatch(/\.\.|undefined| {2}/) } })
})

describe('streams', () => {
  it('puts blocks together again however they come', () => {
    const got: string[] = [], b = new Blocks((k, d) => got.push(k + d), () => got.push('bad')), m = (k: string, t: string) => { const h = Buffer.alloc(8); h.write('SDR' + k); h.writeUInt32LE(t.length, 4); return Buffer.concat([h, Buffer.from(t)]) }, all = Buffer.concat([m('I', 'one'), m('O', ''), m('Q', 'x'.repeat(50)), m('E', 'end')])
    for (const n of [1, 3, 7, 9, 200]) { got.length = 0; for (let i = 0; i < all.length; i += n) b.push(all.subarray(i, i + n)); expect(got).toEqual(['Ione', 'O', 'Q' + 'x'.repeat(50), 'Eend']) }
    got.length = 0; b.push(Buffer.from('not one of ours')); expect(got).toEqual(['bad'])
  })
  it('takes bursts with a pause', async () => { const o: Float32Array[] = [], b = new Bursts(d => o.push(d)); b.len = 100; b.ms = 80; for (let i = 0; i < 10; i++) b.push(60, k => k); expect(o.length).toBe(1); expect(o[0].length).toBe(200); expect(o[0][120]).toBe(0); await nap(90); b.push(100, k => k); expect(o.length).toBe(2) })
})

const desk = (cfg: Partial<SdrCfg> = {}, o = { idle: 15000, retry: 300 }) => {
  const x = { mode: 'USB', model: 'Yaesu FT-450D', dial: 14.1e6, tx: false, c: { ...sdrCfg(), ...cfg }, lines: [] as SdrLine[], st: [] as SdrState[], last: () => x.lines.at(-1)!, d: null as unknown as SdrDesk, view: (span = 200000, gain = -1, fps = 10) => x.d.watch({ nr: 1, span, gain, fps }), on: async (span = 200000) => { x.view(span); await wait(() => x.d.s.s === 'on' && x.lines.length > 2) } }
  x.d = new SdrDesk({ cfg: () => x.c, dial: () => x.dial, busy: () => x.tx, line: l => x.lines.push(l), state: s => x.st.push(s), mode: () => x.mode, model: () => x.model, move: async (_n, hz) => { x.dial = hz; await nap(30) }, save: c => { x.c = { ...x.c, ...c }; x.d.restart() } }, o)
  open.push(async () => { x.d.close(); await x.d.done })
  return x
}

describe('SDRs on the network', () => {
  it('reads rtl_tcp', async () => {
    const f = await rtlTcp(); open.push(f.close); const x = desk({ kind: 'rtltcp', port: f.port }); await x.on()
    await wait(() => shows(x.last(), 14.1e6) && shows(x.last(), 14.025e6))
    expect(f.cmds.some(c => c[0] === 9 && c[1] === 2)).toBe(true); expect(f.cmds.find(c => c[0] === 2)![1]).toBe(2.048e6)
    x.view(200000, 100); await wait(() => f.cmds.some(c => c[0] === 13 && c[1] === 28)); x.d.close(); await wait(() => !f.on)
  })
  it('reads SpyServer', async () => {
    const f = await spyServer(); open.push(f.close); const x = desk({ kind: 'spyserver', port: f.port }); await x.on()
    await wait(() => shows(x.last(), 14.1e6) && shows(x.last(), 14.025e6)); expect(f.hello()).toBe('HamDesk'); expect(f.set[102]).toBe(1)
  })
  it('looks over the shoulder of SDRconnect', async () => {
    const f = await sdrConnect({ half: true, hz: 14.11e6 }); open.push(f.close); const x = desk({ kind: 'sdrconnect', port: f.port }); await x.on()
    await wait(() => shows(x.last(), 14.1e6))
    // still in sight, so its own picture is left alone
    x.dial = 14.2e6; await wait(() => x.last().hi > 14.25e6); expect(f.sets).toEqual([]); expect(shows(x.last(), 14.2e6)).toBe(true)
    x.dial = 7.1e6; await wait(() => f.sets.length); x.d.close(); await wait(() => !f.on())
  })
  it('says when SDRconnect is not playing', async () => { const f = await sdrConnect({ stopped: true }); open.push(f.close); const x = desk({ kind: 'sdrconnect', port: f.port }); x.view(); await wait(() => x.d.s.s === 'no', 12000); expect(x.d.s.why).toContain('Press its play button') })
  it('says when nobody is there and gets it when it comes', async () => {
    const f = await rtlTcp(), p = f.port; f.close(); await nap(50); const x = desk({ kind: 'rtltcp', port: p }); x.view(); await wait(() => x.d.s.s === 'no'); expect(x.d.s.why).toBe(`No SDR at 127.0.0.1 port ${p}: nothing answers at that address and port.`)
  })
})

describe('on the IF of the radio', () => {
  const RF = [14.025e6, 14.0712e6, 14.1004e6, 14.142e6, 14.163e6, 14.2e6]
  /** way -1 turns the band around. off: how far the dial is from the middle */
  const tap = async (f: number, way: number, o: { off?: number; rf?: number[] } = {}, cfg: Partial<SdrCfg> = {}) => { const hold: { x?: ReturnType<typeof desk> } = {}, s = await rtlTcp(() => (o.rf ?? RF).map(r => f + (o.off ?? 0) + (r - hold.x!.dial) * way)); open.push(s.close); const x = hold.x = desk({ kind: 'rtltcp', port: s.port, ...cfg }); return { x, s } }
  it('finds the IF and which way round it is', async () => {
    const { x, s } = await tap(67.899e6, -1); await x.on(0); expect(x.d.s.ask).toBe(true)
    expect(await x.d.hook()).toMatchObject({ ok: true, say: expect.stringContaining('67.899 MHz, turned around') }); expect(x.c).toMatchObject({ tap: 'if', ifHz: 67.899e6, flip: true }); expect(x.dial).toBe(14.1e6)
    const n = x.lines.length; await wait(() => x.lines.length > n + 3); for (const f of RF) expect(shows(x.last(), f, 1200)).toBe(true)
    // the picture stands still and the SDR too while the dial goes about
    const t = s.cmds.length, w = x.last(); x.dial = 14.16e6; const m = x.lines.length; await wait(() => x.lines.length > m + 3); expect(x.last().lo).toBe(w.lo); expect(shows(x.last(), 14.2e6, 1200)).toBe(true); expect(s.cmds.length).toBe(t)
  })
  it('finds one it did not expect', async () => { const { x } = await tap(73.05e6, 1); await x.on(); const r = await x.d.hook(); expect(r.ok).toBe(true); expect(Math.abs(x.c.ifHz - 73.05e6)).toBeLessThan(5e4); expect(x.c.flip).toBe(false) }, 60000)
  it('knows an antenna', async () => { const f = await rtlTcp(() => RF); open.push(f.close); const x = desk({ kind: 'rtltcp', port: f.port }); await x.on(); expect((await x.d.hook()).say).toContain('on an antenna'); expect(x.c.tap).toBe('antenna') })
  it('does not guess on a dead band, and puts the dial back', async () => { const f = await rtlTcp(() => []); open.push(f.close); const x = desk({ kind: 'rtltcp', port: f.port }); await x.on(); const c = x.c; expect((await x.d.hook()).ok).toBe(false); expect(x.c).toBe(c); expect(x.dial).toBe(14.1e6) }, 60000)
  it('stops when the radio sends or someone has the dial', async () => {
    const { x } = await tap(67.899e6, -1); await x.on(); const a = expect(x.d.hook()).rejects.toThrow('turned the dial'); await wait(() => x.dial !== 14.1e6); x.dial = 14.3e6; await a; expect(x.dial).toBe(14.3e6); expect(x.d.hooking).toBe(false)
    x.dial = 14.1e6; const b = expect(x.d.hook()).rejects.toThrow('started sending'); await wait(() => x.d.hooking); x.tx = true; await b; x.tx = false; await expect(x.d.hook()).resolves.toMatchObject({ ok: true })
  }, 40000)
  it('lines up by the signal I hear', async () => {
    const { x } = await tap(67.899e6, -1, { off: 1500 }, { tap: 'if', ifHz: 67.899e6, flip: true, known: true }); x.dial = 14.1004e6; await x.on(); await wait(() => shows(x.last(), 14.0989e6))
    const c = x.d.lineUp(14.0989e6); expect(c.off).toMatchObject({ U: 1500, L: -1500, C: 0 }); x.c = { ...x.c, ...c }; await wait(() => shows(x.last(), 14.1004e6)); expect(() => x.d.lineUp(14.3e6)).toThrow('too far off')
  })
  it('does not make up an IF for a radio it does not know', () => { expect(ifOf('')).toBe(0); expect(ifOf('Yaesu FT-450D')).toBe(67.899e6); expect(ifOf('Kenwood TS-590')).toBe(73.095e6) })
  it('says when the SDR does not reach the IF', async () => { const { x } = await tap(67.899e6, 1, {}, { tap: 'if', ifHz: 2e9 }); x.view(); await wait(() => x.d.s.s === 'no'); expect(x.d.s.why).toContain('can not tune to 2000 MHz') })
})

const cc = (() => { try { execFileSync('cc', ['--version'], { stdio: 'ignore' }); return true } catch { return false } })()
describe.skipIf(!cc || process.platform === 'win32' || !reader())('SDRs on USB', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-sdr-')), L: Record<string, [number, string]> = { sdrplay: [1, 'sdrplay_api'], rtlsdr: [2, 'rtlsdr'], airspyhf: [3, 'airspyhf'], hackrf: [4, 'hackrf'], soapy: [5, 'SoapySDR'] }
  if (cc && process.platform !== 'win32') for (const [k, [n, f]] of Object.entries(L)) { fs.mkdirSync(`${dir}/${k}`); execFileSync('cc', ['-w', '-shared', '-fPIC', `-DLIB=${n}`, '-o', `${dir}/${k}/lib${f}.${process.platform === 'darwin' ? 'dylib' : 'so'}`, 'test/fake/sdrlibs.c', '-lm', '-lpthread']) }
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))
  const log = path.join(dir, 'log'), did = () => { try { return fs.readFileSync(log, 'utf8') } catch { return '' } }
  const go = (kind: SdrKind, cfg: Partial<SdrCfg> = {}, how = '', o?: { idle: number; retry: number }) => { fs.rmSync(log, { force: true }); process.env.FAKE_LOG = log; process.env.FAKE_SDR = how; return desk({ dir: `${dir}/${kind}`, ...cfg }, o) }
  for (const k of Object.keys(L) as SdrKind[]) it(`finds and shows ${k}`, async () => {
    const x = go(k); await x.on(); expect(x.d.s.found.map(f => f.kind)).toContain(k)
    await wait(() => shows(x.last(), 14.1e6)); expect(at(x.last(), 14.1e6)).toBeGreaterThan(70)
    x.view(0); x.dial = 14.05e6; await wait(() => x.last().lo < 14e6 && Math.abs(top(x.last()) - 14.025e6) < 1000); expect(at(x.last(), 14.2e6)).toBeGreaterThan(at(x.last(), 14.15e6) + 15)
    x.d.close(); await x.d.done; expect(did()).toContain('close')
  })
  it('lets go of the SDRplay when nobody looks', async () => { const x = go('sdrplay', {}, '', { idle: 1500, retry: 300 }); await x.on(); await wait(() => x.d.s.s === 'off'); await x.d.done; expect(did()).toMatch(/uninit 0\nrelease 1\nclose 0/); const n = x.lines.length; x.view(); await wait(() => x.lines.length > n + 2) })
  it('follows the dial and pauses while sending', async () => {
    const x = go('sdrplay'); await x.on(); x.dial = 14.2e6; await wait(() => Math.abs((x.last().lo + x.last().hi) / 2 - 14.2e6) < 1); await wait(() => shows(x.last(), 14.2e6))
    x.tx = true; await nap(250); const n = x.lines.length; await nap(400); expect(x.lines.length).toBe(n); x.tx = false; await wait(() => x.lines.length > n)
    x.dial = 7.1e6; await wait(() => x.last().lo === 7e6); expect(did()).toMatch(/tune 7\d+/)
  })
  it('works on an IF output, with a converter and with a correction', async () => {
    // the fake band is at 14 MHz, so say that is the IF
    const x = go('sdrplay', { tap: 'if', ifHz: 14.1e6 }); x.dial = 7.05e6; await x.on(); await wait(() => shows(x.last(), 7.05e6)); const n = did(); x.dial = 7.06e6; await wait(() => shows(x.last(), 7.06e6)); expect(did()).toBe(n)
    x.c = { ...x.c, flip: true }; x.d.restart(); await x.on(); x.view(5e5); await wait(() => x.last().hi - x.last().lo > 4e5 && Math.abs(top(x.last()) - (7.06e6 + 75000)) < 1500)
    x.c = { ...sdrCfg(), dir: x.c.dir, shift: 7e6 }; x.dial = 7.1e6; x.d.restart(); const k = x.lines.length; x.view(); await wait(() => x.lines.length > k + 3 && shows(x.last(), 7.1e6))
    x.c = { ...sdrCfg(), dir: x.c.dir, ppm: 50 }; x.dial = 14.1e6; x.d.restart(); const j = x.lines.length; await wait(() => x.lines.length > j + 3 && shows(x.last(), 14.1e6 + 705, 400))
  })
  it('says who has it and gets it back', async () => {
    const x = go('sdrplay', {}, 'busy'); x.view(); await wait(() => x.d.s.s === 'no'); expect(x.d.s.why).toMatch(/another program has it|probably has it/)
    process.env.FAKE_SDR = ''; await wait(() => x.d.s.s === 'on'); expect(x.d.s.why).toBeUndefined()
  })
  it('says when the service is down or nothing is there', async () => {
    const x = go('sdrplay', { kind: 'sdrplay' }, 'service'); x.view(); await wait(() => x.d.s.s === 'no'); expect(x.d.s.why).toContain('service'); x.d.close()
    const y = go('sdrplay', {}, 'none'); y.view(); await wait(() => y.d.s.s === 'no'); expect(y.d.s.why).toContain('No SDR found'); expect((await y.d.find()).why).toContain('No SDR found')
  })
  it('notices when it is pulled out', async () => { const x = go('sdrplay', {}, 'die', { idle: 60000, retry: 5000 }); x.view(); await wait(() => x.d.s.s === 'no', 14000); expect(x.d.s.why).toContain('stopped sending') })
  it('looks again while it runs', async () => { const x = go('rtlsdr'); await x.on(); const r = await x.d.find(); expect(r.found[0].kind).toBe('rtlsdr'); const n = x.lines.length; await wait(() => x.lines.length > n + 2) })
  for (const [k, span] of [['sdrplay', 0], ['sdrplay', 100000], ['airspyhf', 0]] as [SdrKind, number][]) it(`shows weak CW from ${k}, ${span || 'whole band'}`, async () => {
    const x = go(k, {}, 'weak'); if (span) x.dial = 14.08e6; x.d.watch({ nr: 1, span, gain: -1, fps: 6, avg: 0.4, flat: true }); await wait(() => x.lines.length > 8)
    const noise = [...Buffer.from(x.last().d, 'base64')].sort((a, b) => a - b); for (const f of span ? [14.061e6] : [14.061e6, 14.2471e6]) { expect(shows(x.last(), f, 700) || at(x.last(), f) > noise[Math.floor(noise.length * 0.99)]).toBe(true); expect(at(x.last(), f)).toBeGreaterThan(noise[400] + (k === 'sdrplay' ? 14 : 8)) }
  })
  it('cuts out narrow views right, also upside down', async () => {
    const x = go('sdrplay'); for (const [d, s] of [[14.1e6, 10000], [14.2e6, 50000], [14.024e6, 25000]]) { x.dial = d; const n = x.lines.length; x.view(s); await wait(() => x.lines.length > n + 3 && x.last().hi - x.last().lo === s); expect(shows(x.last(), d === 14.024e6 ? 14.025e6 : d, s / 100)).toBe(true) }
    x.c = { ...x.c, tap: 'if', ifHz: 14.1e6, flip: true }; x.dial = 7.05e6; x.d.restart(); x.view(400000); const n = x.lines.length; await wait(() => x.lines.length > n + 3 && x.last().hi < 8e6); expect(shows(x.last(), 7.125e6, 700)).toBe(true); expect(shows(x.last(), 6.95e6, 700)).toBe(true)
    // the dial moves a lot, the part has to come along
    x.dial = 7.15e6; await wait(() => shows(x.last(), 7.225e6, 700)); expect(shows(x.last(), 7.05e6, 700)).toBe(true)
  })
  it('turns the knobs of the SDR while it runs', async () => {
    const x = go('sdrplay', { knobs: { 'sdrplay.lna': 4 } }); await x.on(); await wait(() => did().includes('lna 4')); expect(x.d.s.knobs!.map(k => k.id)).toEqual(['lna', 'red', 'agc', 'set', 'notch', 'dab']); await wait(() => x.d.s.now)
    const set = (k: Record<string, number>) => { const w = x.c; x.c = { ...w, knobs: { ...w.knobs, ...k } }; x.d.changed(w, x.c) }, inits = did().split('init').length
    set({ 'sdrplay.red': 25 }); await wait(() => /red 25/.test(did())); expect(did().trim().endsWith('agc 0')).toBe(true); set({ 'sdrplay.notch': 1 }); await wait(() => did().includes('notch 1')); set({ 'sdrplay.lna': -1, 'sdrplay.red': -1 }); await wait(() => /lna 2\nred 40\nagc 2\n$/.test(did()))
    expect(did().split('init').length).toBe(inits); const n = x.lines.length; await wait(() => x.lines.length > n + 2)
  })
  it('takes the SDR at its word on gain and overload', async () => {
    const x = go('sdrplay', {}, 'loud'); await x.on(); await wait(() => x.d.s.over); expect(did()).toContain('ack')
    x.view(200000, 100); await wait(() => did().includes('lna 0')); x.view(200000, 0); await wait(() => did().includes('lna 7')); const n = x.lines.length; await wait(() => x.lines.length > n + 3)
  })
})
