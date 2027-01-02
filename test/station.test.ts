import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import WebSocket from 'ws'
import { serve, type Running } from '../src/server/http.ts'
import { relayWhy, ticket } from '../src/server/relay.ts'
import { proof } from '../src/server/host.ts'
import { Paddle } from '../src/server/paddle.ts'
import { keyerCfg, rigCfg, type Settings } from '../src/core/settings.ts'
import { BoxReader, Fist, PaddleKeys, Strokes, PROTO, RX, STATION, TX, dropFar, echoMs, makeCode, readCode, readRelay, useFar, type El, type TurnAsk } from '../src/core/station.ts'
import { BLOCK, Even, toInt } from '../src/core/voice.ts'
import type { Rig } from '../src/server/rigs.ts'
import { canWire, wire } from './fake/wire.ts'
import type { LineKeyer } from '../src/server/keyer.ts'
import { paddleBox } from './fake/paddle.ts'
import { Fake450 } from './fake/ft450.ts'
import { relay } from './fake/relay.ts'
import { rtlTcp } from './fake/sdrnet.ts'
import { FakeAprs } from './fake/aprs.ts'
import type { SdrLine, SdrState } from '../src/core/sdr.ts'
import { isPad } from '../src/server/link.ts'

const open: (() => unknown)[] = []
afterEach(async () => { for (const f of open.splice(0).reverse()) await f() })
const nap = (ms: number) => new Promise(r => setTimeout(r, ms))
const wait = async (f: () => unknown, ms = 6000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return; await nap(10) } throw new Error('timed out waiting for ' + f) }
let port = 20000 + Math.floor(Math.random() * 12000)
const start = async (o: (s: Settings) => void = () => {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-')), r = await serve({ dir, ui: 'src/ui', data: 'data', version: '0.0.1' })
  open.push(async () => { await r.close(); fs.rmSync(dir, { recursive: true, force: true }) })
  const seen: [string, never][] = [], emit = r.hub.emit
  r.hub.emit = ((k: string, v: never) => { seen.push([k, v]); emit(k as never, v) }) as never
  const s = structuredClone(r.hub.set); s.udpIn = false; s.wsjt.on = false; s.wsjt.rigctl = false; o(s); r.hub.api.setSettings(s)
  return { r, h: r.hub, seen, rig: () => (r.hub.rigs[0] as Rig), last: (k: string) => seen.filter(x => x[0] === k).at(-1)?.[1] as unknown as Record<string, unknown>, set: (f: (s: Settings) => void) => { const n = structuredClone(r.hub.set); f(n); r.hub.api.setSettings(n) } }
}
const station = async (o: { send?: boolean; on?: (s: Settings) => void } = {}) => {
  const p = ++port, x = await start(s => { s.station.call = 'VE7TXK'; s.rigs[0] = { ...rigCfg(1), kind: 'sim', name: 'Practice', model: 'Practice' }; s.audio.voiceOut = ['radio', '']; s.audio.digiOut = ['radio', '']; s.rotors = [{ id: 'rx', name: 'Tower', kind: 'sim', bands: ['20m'], host: '', tcpPort: 0, port: { path: '', baud: 9600 }, offset: 0 }]; s.host = { on: true, port: p, key: '', send: o.send ?? true, in: '', relay: '', pass: '', pals: [], idle: 0 }; o.on?.(s) })
  await wait(() => x.h.host?.up)
  return { ...x, p, key: x.h.set.host.key }
}
/** A wire in between that can be cut or held up, like a tunnel. */
const pipe = async (to: number) => {
  let held = false; const all = new Set<net.Socket>(), jam: (() => void)[] = []
  const s = net.createServer(a => { const b = net.connect(to, '127.0.0.1'); for (const [x, y] of [[a, b], [b, a]]) { all.add(x); x.on('error', () => {}); x.on('data', d => (held ? jam.push(() => y.write(d)) : y.write(d))); x.on('close', () => { if (!held) y.destroy() }) } })
  const p = ++port
  await new Promise<void>(f => s.listen(p, '127.0.0.1', f)); open.push(() => { all.forEach(x => x.destroy()); s.close() })
  return { p, hold: () => { held = true }, go: () => { held = false; jam.splice(0).forEach(f => f()) }, cut: () => all.forEach(x => x.destroy()), shut: () => { s.close(); all.forEach(x => x.destroy()) } }
}
const home = async (p: number, key: string) => { const x = await start(s => { s.far.port = p; s.far.key = key; useFar(s) }); await wait(() => x.h.far?.up && x.rig()?.s.connected && x.h.set.rigs[0].name === 'Practice'); return x }
const voice = (x: Awaited<ReturnType<typeof start>>, v = 0.1) => x.h.sound(Buffer.concat([Buffer.from([TX, 0]), Buffer.from(toInt(new Float32Array(BLOCK).fill(v)).buffer)]))

describe('station link', () => {
  it('runs the far radio like its own', async () => {
    const s = await station(), m = await home(s.p, s.key)
    expect(s.last('host').guest).toBeTruthy()
    m.h.api.freq(1, 'A', 14200000); m.h.api.mode(1, 'USB')
    await wait(() => s.rig().s.freqA === 14200000 && s.rig().s.mode === 'USB')
    s.h.api.freq(1, 'A', 14210000); await wait(() => m.rig().s.freqA === 14210000)
    expect(m.rig().spec().map(c => c.id)).toEqual(s.rig().spec().map(c => c.id))
    m.h.api.ctl(1, 'pwr', 20); await wait(() => s.rig().vals.pwr === 20)
    s.h.api.ctl(1, 'af', 33); await wait(() => m.rig().vals.af === 33)
  })
  it('shows and turns the far rotor', async () => {
    const s = await station(), m = await home(s.p, s.key)
    await wait(() => m.h.rotors.get('rx')?.s.online)
    m.h.api.rotorAct('rx', { t: 'turn', deg: 40 }); await wait(() => s.h.rotors.get('rx')!.s.tgt === 40 && m.h.rotors.get('rx')!.s.tgt === 40)
    m.h.api.rotorAct('rx', { t: 'stop' }); await wait(() => m.h.rotors.get('rx')!.s.tgt === -1)
  })
  it('seeks at the station and shows it here', async () => {
    const s = await station(), m = await home(s.p, s.key)
    await m.h.api.seek(1, { dir: 1, lo: 14000000, hi: 14010000, step: 500, dwell: 20, over: 60, stay: 0, sweep: true, fast: false, skip: [] })
    await wait(() => m.last('seek')); m.h.api.seekStop(1); await wait(() => m.last('seek').on === false)
  })
  it('carries sound both ways, and voice only while sending', async () => {
    const s = await station(), m = await home(s.p, s.key), got: Buffer[] = []
    m.h.toWindow = d => got.push(d)
    s.h.sound(Buffer.concat([Buffer.from([RX, 0]), Buffer.alloc(640, 7)])); await wait(() => got.length)
    expect(got[0].length).toBe(642); expect(got[0][5]).toBe(7)
    m.h.api.mode(1, 'USB'); await wait(() => s.rig().s.mode === 'USB')
    voice(m); await nap(60); expect(s.last('mic')).toBeUndefined()
    m.h.api.holdTalk(true, 1); await wait(() => s.rig().s.ptt)
    for (let i = 0; i < 10; i++) voice(m)
    await wait(() => s.seen.filter(x => x[0] === 'mic').length === 10)
    m.h.api.holdTalk(false); await nap(100)
    // 0.15 s lead and 0.2 s of voice are still in line
    expect(s.rig().s.ptt).toBe(true); await wait(() => !s.rig().s.ptt, 1000)
  })
  it('sends CW with the timing made at the station', async () => {
    const s = await station(), m = await home(s.p, s.key)
    m.h.api.mode(1, 'CW'); await wait(() => s.rig().s.mode === 'CW')
    const r = m.h.cw(1, 'TEST'); await wait(() => s.last('tx')?.on); expect(s.last('tx').text).toBe('TEST')
    expect((await r).ok).toBe(true); expect(s.last('tx').on).toBe(false)
    const l = m.h.cw(1, 'CQ CQ CQ CQ CQ CQ'); await wait(() => s.last('tx')?.on); m.h.stopTx(); expect((await l).ok).toBe(false); await wait(() => !s.last('tx').on)
  })
  it('does not send when the station only lets us listen', async () => {
    const s = await station({ send: false }), m = await home(s.p, s.key)
    m.h.api.mode(1, 'USB'); await wait(() => m.rig().s.mode === 'USB' && s.rig().s.mode === 'USB')
    m.h.api.holdTalk(true, 1); await wait(() => m.last('alert')); expect(String(m.last('alert').text)).toMatch(/only lets you listen/)
    await wait(() => !m.last('tx').on); expect(s.rig().s.ptt).toBe(false)
    m.h.api.mode(1, 'CW'); await wait(() => s.rig().s.mode === 'CW'); expect((await m.h.cw(1, 'E')).ok).toBe(false)
    expect(s.last('tx')).toBeUndefined()
    m.h.api.ctl(1, 'vox', 1); await nap(100); expect(s.rig().vals.vox).not.toBe(1)
  })
  it('stops sending when the link hangs, is cut, or runs too long', async () => {
    const s = await station(), w = await pipe(s.p), m = await home(w.p, s.key)
    m.h.api.mode(1, 'USB'); await wait(() => s.rig().s.mode === 'USB')
    m.h.api.holdTalk(true, 1); await wait(() => s.rig().s.ptt)
    w.hold(); let t = Date.now(); await wait(() => !s.rig().s.ptt, 3000); expect(Date.now() - t).toBeLessThan(1500); expect(Date.now() - t).toBeGreaterThan(700)
    w.go(); await wait(() => !m.last('tx').on)
    m.h.api.holdTalk(true, 1); await wait(() => s.rig().s.ptt)
    w.cut(); t = Date.now(); await wait(() => !s.rig().s.ptt); expect(Date.now() - t).toBeLessThan(400); await wait(() => !m.last('tx').on && !m.rig().s.connected)
    await wait(() => m.h.far?.up && m.rig().s.connected); expect(s.rig().s.ptt).toBe(false)
    m.h.api.mode(1, 'CW'); await wait(() => s.rig().s.mode === 'CW')
    const c = m.h.cw(1, 'CQ CQ CQ CQ CQ CQ CQ CQ CQ CQ'); await wait(() => s.last('tx').on); w.hold(); await wait(() => !s.last('tx').on, 2000); w.cut(); w.go(); expect((await c).ok).toBe(false)
    s.set(x => { x.talk.limit = 5 }); await wait(() => m.h.far?.up && m.rig().s.connected, 12000)
    m.h.api.mode(1, 'USB'); await wait(() => s.rig().s.mode === 'USB'); m.set(x => { x.talk.limit = 60 })
    m.h.api.holdTalk(true, 1); await wait(() => s.rig().s.ptt); await wait(() => !s.rig().s.ptt, 7000); await wait(() => !m.last('tx').on)
  }, 40000)
  it('stops here when someone stops it at the station', async () => {
    const s = await station(), m = await home(s.p, s.key)
    m.h.api.mode(1, 'USB'); await wait(() => s.rig().s.mode === 'USB')
    m.h.api.holdTalk(true, 1); await wait(() => s.rig().s.ptt); s.h.api.stop(); await wait(() => !m.last('tx').on); expect(s.rig().s.ptt).toBe(false)
  })
  it('turns strangers, web pages and wrong codes away', async () => {
    const s = await station()
    const raw = (o = {}) => { const w = new WebSocket(`ws://127.0.0.1:${s.p}`, o), got: Record<string, string>[] = []; let gone = false; w.on('error', () => { gone = true }); w.on('close', () => { gone = true }); w.on('message', d => got.push(JSON.parse(d.toString()))); open.push(() => w.terminate()); return { w, got, gone: () => gone } }
    const a = raw({ origin: 'http://evil.example' }); await wait(a.gone); expect(a.got).toEqual([])
    const b = raw(); await wait(() => b.got[0]); b.w.send(JSON.stringify({ m: 'ptt', a: [1, true], i: 1 })); await wait(b.gone); expect(s.rig().s.ptt).toBe(false)
    const c = raw(); await wait(() => c.got[0]); const n = 'x'.repeat(24); c.w.send(JSON.stringify({ k: 'hi', p: PROTO, n, a: proof('wrong', 'guest', c.got[0].n, n) })); await wait(() => c.got[1]); expect(c.got[1].k).toBe('no'); await wait(c.gone)
    expect(JSON.stringify([b.got, c.got])).not.toContain(s.key); expect(s.last('host').guest).toBe('')
    const d = raw(); await wait(() => d.got[0]); d.w.send(JSON.stringify({ k: 'hi', p: PROTO, n, a: proof(s.key, 'guest', d.got[0].n, n) })); await wait(() => d.got[1]?.k === 'ok')
    d.w.send(JSON.stringify({ i: 5, m: 'setSettings', a: [{}] })); await wait(() => d.got.some(x => (x as { r?: unknown }).r === 5)); expect(d.got.find(x => (x as { r?: unknown }).r === 5)!.e).toMatch(/does not know/)
    d.w.send(JSON.stringify({ i: 6, m: 'constructor', a: [] })); await wait(() => d.got.some(x => (x as { r?: unknown }).r === 6)); expect(d.got.find(x => (x as { r?: unknown }).r === 6)!.e).toBeTruthy()
  })
  it('does not trust something else on the port', async () => {
    const { WebSocketServer } = await import('ws'), p = ++port, f = new WebSocketServer({ port: p, host: '127.0.0.1' }); open.push(() => f.close())
    f.on('connection', w => { w.send(JSON.stringify({ k: 'hello', p: PROTO, v: '1', n: 'y'.repeat(24) })); w.on('message', () => w.send(JSON.stringify({ k: 'ok', a: 'nope', snap: {} }))) })
    const m = await start(s => { s.far.port = p; s.far.key = 'k'.repeat(24); useFar(s) }); await wait(() => m.h.far?.s.s === 'no'); expect(m.h.far!.s.why).toMatch(/not your station/)
  })
})

describe('station settings', () => {
  it('reads its own codes only', () => {
    expect(readCode(' ' + makeCode(8454, 'abc-DEF_1234567890') + '\n')).toEqual({ port: 8454, key: 'abc-DEF_1234567890', relay: '', pass: '' })
    for (const x of ['', 'hamdesk-80-abcdefghijklmnopq', 'hamdesk-8454-short', 'http://x']) expect(readCode(x)).toBeNull()
  })
  it('puts everything back after', async () => {
    const m = await start(s => { s.rigs[0] = { ...rigCfg(1), kind: 'yaesu', name: 'Mine' }; s.audio.voiceOut = ['spk', '']; s.noise.in = 'line' }), s = structuredClone(m.h.set), was = structuredClone(s)
    useFar(s); expect([s.rigs[0].kind, s.keyers[0].kind, s.audio.recIn, s.noise.in, s.noise.on]).toEqual([STATION, STATION, STATION, STATION, true])
    const twice = structuredClone(s); useFar(twice); expect(twice).toEqual(s)
    dropFar(s); expect(s).toEqual(was)
  })
})

describe('paddle', () => {
  it('reads what the keyer types', () => {
    const got: El[] = [], k = new PaddleKeys(e => got.push(e)), type = (f: string, t: string) => { k.key(f, f, true); for (const c of t) { expect(k.key('Key', c, true)).toBe(true); k.key('Key', c, false) } k.key(f, f, false) }
    type('F18', '20'); type('F17', 'a00'); type('F17', 'b06'); type('F16', 'buffer=300'); type('F17', 'zz')
    expect(got).toEqual([{ dah: false, gap: 0, wpm: 20 }, { dah: true, gap: 60, wpm: 20 }])
    expect(k.key('KeyA', 'a', true)).toBe(false)
  })
  it('takes out uneven arrival', () => {
    const f = new Fist(250), a = [0, 180, 190, 300].map(t => f.next(t, { dah: false, gap: 60, wpm: 20 }))
    expect(a.map(x => Math.round(x.at))).toEqual([370, 490, 610, 730])
    expect(f.next(9000, { dah: false, gap: 500, wpm: 20 }).at).toBe(9370)
  })
  it('keeps every gap when the key line starts late', async () => {
    const at: number[] = []; let n = 0
    const k = { cfg: keyerCfg(1), ok: true, stop() {}, shift: async (l: [number, object][], end: number) => { await nap(n++ ? 2 : 300); const t = performance.now(); for (const [w] of l) at.push(t + w); await nap(Math.max(0, t + end - performance.now())); return true } }
    const dit = 1200 / 28, p = new Paddle(k as never, 250, { on() {}, off() {} }, 150)
    for (const [i, dah] of [true, false, true, false, true, true].entries()) { await nap(dit * (dah ? 3 : 1)); p.put({ dah, gap: i ? dit : 9000, wpm: 28 }); await nap(dit) }
    await wait(() => at.length === 12)
    for (let i = 1; i < 12; i++) expect(Math.abs(at[i] - at[i - 1] - dit * (i % 2 && [0, 2, 4, 5].includes((i - 1) / 2) ? 3 : 1))).toBeLessThan(14)
  })
  it('keeps a letter whole when it starts with a dit at a slow speed', () => {
    // heard when each one ends, and the dah comes 150 ms late
    const dit = 1200 / 14, f = new Fist(250), a = f.next(dit, { dah: false, gap: 2000, wpm: 14 }), b = f.next(dit * 5 + 150, { dah: true, gap: 90, wpm: 14 })
    expect(Math.round(b.at - a.at - a.len)).toBe(90)
  })
  it('finds the speed when the keyer typed it before we were there', () => {
    const got: El[] = [], told: number[] = [], k = new PaddleKeys(e => got.push(e), 28, n => told.push(n)), el = (x: string, gap: number) => { const t = Math.round(gap / 10); k.key('F17', '', true); for (const c of x + Math.floor(t / 36).toString(36) + (t % 36).toString(36)) k.key('Key', c, true); k.key('F17', '', false) }
    // CQ at 14, then faster, in a letter
    for (const [x, g] of [['b', 9000], ['a', 86], ['b', 87], ['a', 86], ['b', 270], ['b', 86]] as const) el(x, g)
    expect(Math.abs(got[3].wpm - 14)).toBeLessThan(2); expect(got.slice(3).every(e => e.wpm === got[3].wpm)).toBe(true)
    el('a', 50); expect(k.wpm).toBe(24); expect(told.length).toBe(2)
    // short letters sent at the right speed by hand change nothing
    for (const g of [150, 190, 160, 50, 170, 50, 50]) el('a', g)
    expect(k.wpm).toBe(24)
  })
  it('keys the line in order and lets go at the end', async () => {
    const line: string[] = [], at: number[] = [], k = { cfg: { ...keyerCfg(1), pttLine: 'RTS' as const }, ok: true, stop() {}, shift: async (l: [number, object][], end: number) => { const t = performance.now(); for (const [w, o] of l) { await nap(Math.max(0, t + w - performance.now())); line.push(JSON.stringify(o)); at.push(performance.now()) } await nap(Math.max(0, t + end - performance.now())); return true } }
    let off = 0; const p = new Paddle(k as never, 100, { on() {}, off() { off++ } }, 150)
    p.put({ dah: false, gap: 0, wpm: 24 }); p.put({ dah: true, gap: 50, wpm: 24 }); await wait(() => off)
    expect(line).toEqual(['{"rts":true}', '{"dtr":true}', '{"dtr":false}', '{"dtr":true}', '{"dtr":false}', '{"rts":false}'])
    expect(Math.abs(at[4] - at[3] - 150)).toBeLessThan(15); expect(Math.abs(at[3] - at[2] - 50)).toBeLessThan(15)
  })
})

describe('paddle keyer on USB', () => {
  it('reads reports, letters and key events out of one stream', () => {
    const got: unknown[] = [], r = new BoxReader({ report: (v, fw, wait) => got.push([v.W, v.P, fw, wait]), wait: n => got.push(n), key: d => got.push(d), text: c => got.push(c) })
    for (const x of ['\x01\x1eV5 W2', '2 P650 J7\x1fE\x02', '\x1eJ12\x1f', '\x1ehello\x1f']) r.feed(Buffer.from(x, 'latin1'))
    expect(got).toEqual([true, [22, 650, 5, 7], 'E', false, 12])
  })
  it('makes dits and dahs from key up and down', () => {
    const got: El[] = [], s = new Strokes(e => got.push(e))
    s.key(false, 5, 24)
    for (const [d, t] of [[1, 100], [0, 153], [1, 200], [0, 349], [1, 520], [0, 571]]) s.key(!!d, t, 24)
    expect(got).toEqual([{ dah: false, gap: 12950, wpm: 24 }, { dah: true, gap: 50, wpm: 24 }, { dah: false, gap: 171, wpm: 24 }])
  })
  it('knows the board by its USB numbers', () => { expect(isPad('2341', '8037')).toBe(true); expect(isPad('1B4F', '9206')).toBe(true); expect(isPad('2341', '0043')).toBe(false); expect(isPad('0403', '6001')).toBe(false); expect(isPad()).toBe(false) })

  const plug = async () => { const b = await paddleBox(); open.push(() => b.close()); return b }
  const lined = (heard: unknown[]) => { const k = Object.assign(Object.create(null), { cfg: { ...keyerCfg(1), kind: 'line', line: 'DTR', pttLine: 'RTS', lead: 10 }, ok: true, wpm: 25, speed() {}, stop() {}, tune() {}, close() {}, shift: async (l: [number, object][], end: number) => { const t = Date.now(); for (const x of l) heard.push([t + x[0], x[1]]); await nap(end); return true } }); return k }
  it.runIf(canWire)('shows and changes every setting, and saves them in the keyer', async () => {
    const b = await plug(), x = await start(s => { s.paddle.on = true; s.paddle.path = b.path })
    await wait(() => x.last('paddle')?.s === 'on')
    expect(x.last('paddle')).toMatchObject({ v: { W: 25, M: 50, P: 600 }, fw: 5, takes: false }); expect(b.events).toBe(true); expect(b.host).toBe(false)
    for (const [k, v] of [['W', 30], ['M', 35], ['I', 0], ['D', 5], ['X', 1], ['B', 0], ['P', 700], ['K', 0], ['Y', 0], ['L', 28], ['G', 70], ['A', 0], ['C', 20], ['Z', 0], ['O', 106], ['N', 5]] as const) x.h.api.boxSet(k, v)
    await wait(() => b.saved.N === 5); expect(b.saved).toEqual({ W: 30, M: 35, I: 0, D: 5, X: 1, B: 0, P: 700, K: 0, Y: 0, L: 28, G: 70, A: 0, C: 20, Z: 0, O: 106, N: 5 })
    x.h.api.boxSet('W', 99); await wait(() => b.v.W === 50); expect(() => x.h.api.boxSet('T' as never, 1)).toThrow()
    x.h.api.boxScript('buffer', 350); x.h.api.boxScript('mode', 'w'); await wait(() => b.script.length === 2); expect(b.script).toEqual(['buffer=350', 'mode=w'])
    await wait(() => (x.last('paddle') as { wait: number }).wait > 0); expect(() => x.h.api.boxScript('mode', 'x;')).toThrow()
    x.h.api.boxReset(); await wait(() => (x.last('paddle') as { v: { W: number } }).v.W === 28)
    x.set(s => { s.paddle.sync = true }); x.h.api.speed(1, 33); await wait(() => b.v.W === 33)
    x.set(s => { s.paddle.on = false }); await wait(() => b.got.slice(-2).join() === 'H0,S0'); expect(x.last('paddle').s).toBe('off')
  })
  it.runIf(canWire)('keys the far radio, and types again when the link goes', async () => {
    const st = await station(), heard: [number, object][] = []; st.h.keyers[0] = lined(heard) as never; st.h.api.mode(1, 'CW')
    const b = await plug(), w = await pipe(st.p), m = await home(w.p, st.key)
    m.set(s => { s.paddle.on = true; s.paddle.path = b.path; s.far.buffer = 150 })
    await wait(() => b.host); await wait(() => m.rig().s.mode === 'CW')
    await b.send('-.', 'N'); await wait(() => heard.filter(x => 'dtr' in x[1]).length === 4); await wait(() => !st.h['txNow'][0])
    const k = heard.filter(x => 'dtr' in x[1]).map(x => x[0]), dit = 48
    expect(Math.abs(k[1] - k[0] - dit * 3)).toBeLessThan(6); expect(Math.abs(k[2] - k[1] - dit)).toBeLessThan(16); expect(Math.abs(k[3] - k[2] - dit)).toBeLessThan(6)
    expect(m.last('padText')).toBe('N')
    // the same paddle typed into our window must not key twice
    const n = heard.length; m.h.api.paddle(1, { dah: false, gap: 50, wpm: 25 }); await nap(250); expect(heard.length).toBe(n)
    w.cut(); w.hold(); await wait(() => !b.host, 3000)
  })
  it.runIf(canWire)('leaves the paddle typing when the station only lets you listen', async () => {
    const st = await station({ send: false }), b = await plug(), m = await home(st.p, st.key)
    m.set(s => { s.paddle.on = true; s.paddle.path = b.path }); await wait(() => m.last('paddle')?.s === 'on'); await nap(150); expect(b.host).toBe(false)
    st.set(s => { s.host.send = true }); await wait(() => b.host)
    m.set(s => { s.paddle.use = false }); await wait(() => !b.host)
  })
  const old = async () => {
    const o = { on: true, stuck: false, asked: '', port: ++port }
    const s = http.createServer((q, a) => { let t = ''; q.on('data', d => { t += d }); q.on('end', () => { if (q.method === 'POST') { o.asked = q.url + t; if (!o.stuck) o.on = false } a.end(o.on || q.method === 'POST' ? JSON.stringify({ connected: true, keyer: { wpm: 28 }, bridge: {}, login: true }) : 'gone') }) })
    await new Promise<void>(f => s.listen(o.port, '127.0.0.1', f)); open.push(() => { s.close() }); return o
  }
  const hunt = async (list: () => string[], page = 1, f: (s: Settings) => void = () => {}) => { const x = await start(); x.h.boxOpts = { list: async () => list(), page, every: 150 }; x.set(s => { s.paddle.on = true; f(s) }); return x }
  it.runIf(canWire)('finds the keyer by itself, also when it comes back somewhere else', async () => {
    const a = await plug(), b = await plug(), seen: string[] = [], x = await hunt(() => seen)
    await wait(() => String(x.last('paddle').why).includes('Plug in the keyer'))
    seen.push(a.path); await wait(() => x.last('paddle').s === 'on'); expect(x.last('paddle').port).toBe(a.path)
    seen.length = 0; await a.close(); await wait(() => x.last('paddle').s === 'wait'); expect(x.last('alert')).toMatchObject({ level: 'warn' })
    seen.push(b.path); await wait(() => x.last('paddle').s === 'on'); expect(x.last('paddle').port).toBe(b.path)
    await wait(() => x.last('alert').level === 'info')
  })
  it.runIf(canWire)('passes over a board that is not the keyer, and ports in use for something else', async () => {
    const no = await plug(), mine = await plug(), yes = await plug(); no.quiet = true
    const x = await hunt(() => [mine.path, no.path, yes.path], 1, s => { s.keyers[1].port.path = mine.path })
    await wait(() => x.last('paddle').s === 'on', 9000); expect(x.last('paddle').port).toBe(yes.path); expect(mine.got).toEqual([])
  }, 12000)
  it.runIf(canWire)('stays off a board nobody turned on, and tells about it once', async () => {
    const b = await plug(), x = await start(); x.h.boxOpts = { list: async () => [b.path] }
    await x.h['boxHint'](); await x.h['boxHint'](); expect(x.seen.filter(e => e[0] === 'alert').length).toBe(1); await nap(200); expect(b.got).toEqual([])
  })
  it.runIf(canWire)('leaves the port to the old web page, and turns that off', async () => {
    const o = await old(), b = await plug(), x = await hunt(() => [b.path], o.port)
    await wait(() => x.last('paddle').old); expect(x.last('paddle').s).toBe('wait'); expect(b.got).toEqual([])
    expect(await x.h.api.boxOldOff()).toBe(true); expect(o.asked).toBe('/api/login{"on":false}')
    await wait(() => x.last('paddle').s === 'on'); expect(x.last('paddle').old).toBeUndefined()
    o.on = o.stuck = true; await wait(() => x.last('paddle').old); expect(x.last('paddle').s).toBe('wait'); expect(await x.h.api.boxOldOff()).toBe(false)
  }, 15000)
  it.runIf(canWire).each([[2, 7], [3, 10], [4, 15], [5, 16]])('works with firmware %i', async (fw, n) => {
    const heard: [number, object][] = [], b = await paddleBox(fw); open.push(() => b.close())
    const x = await hunt(() => [b.path]); await wait(() => x.last('paddle').s === 'on')
    expect(x.last('paddle').fw).toBe(fw); expect(Object.keys(x.last('paddle').v as object).length).toBe(n)
    x.h.keyers[0] = lined(heard) as never; x.h.api.mode(1, 'CW'); x.h['boxAim'](); await wait(() => x.last('paddle').takes)
    await b.send('.-', 'A'); await wait(() => heard.filter(k => 'dtr' in k[1]).length === 4); await wait(() => x.last('padText') as unknown === 'A')
    x.h.api.boxSet('P', 500); await wait(() => b.saved.P === 500)
    if (fw < 5) { expect(() => x.h.api.boxSet('Y', 1)).toThrow('older'); expect(() => x.h.api.boxScript('lead', 20)).toThrow('older') }
    if (fw < 4) expect(() => x.h.api.boxReset()).toThrow('older')
  })
  it.runIf(canWire)('works with the two oldest ones, that never answer', async () => {
    for (const fw of [1, 0]) {
      const heard: [number, object][] = [], b = await paddleBox(fw), x = await hunt(() => [b.path])
      await wait(() => String(x.last('paddle').why).includes('Press the paddle')); await b.send('.', 'E'); await wait(() => x.last('paddle').s === 'on')
      expect(x.last('paddle').fw).toBe(fw); await wait(() => x.last('padText') as unknown === 'E'); await wait(() => b.got.at(-1) === (fw ? 'W28' : 'W20'))
      x.h.keyers[0] = lined(heard) as never; x.h.api.mode(1, 'CW'); x.h['boxAim'](); await b.send('-', 'T'); await nap(250)
      expect(x.last('paddle').takes).toBe(fw === 1); expect(heard.filter(k => 'dtr' in k[1]).length).toBe(fw ? 2 : 0)
      x.set(s => { s.paddle.on = false }); await b.close()
    }
  }, 20000)
  it('the tone keeps its lengths when the marks come in unevenly', () => {
    let P: any, t = 0; const wall = 1e12, real = Date.now
    const g = globalThis as unknown as { currentTime?: number }
    try {
      new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', fs.readFileSync('src/ui/public/side.js', 'utf8'))(class { port = { onmessage: null as any } }, (_n: string, c: unknown) => { P = c }, 48000)
      g.currentTime = 0; Date.now = () => wall + t
      const dit = 1200 / 28, p = new P(), ch = { onmessage: null as any }, ev: { at: number; down: boolean }[] = []
      p.port.onmessage({ data: { port: ch } }); p.port.onmessage({ data: { vol: 1, hz: 600, dit } })
      let x = 50, i = 0; for (const c of '-.-.--.-') { ev.push({ at: x + (i++ % 3) * 6, down: true }); x += dit * (c === '-' ? 3 : 1); ev.push({ at: x + (i++ % 3) * 6, down: false }); x += dit }
      const on: number[] = []; let was = false, last = 0
      for (let n = 0; n < 700; n++) {
        t = g.currentTime! * 1000; while (ev.length && ev[0].at <= t) { const e = ev.shift()!; ch.onmessage({ data: { down: e.down, at: wall + e.at } }) }
        const o = [new Float32Array(128)]; p.process([], [o])
        o[0].forEach((v, k) => { const now = t + k / 48; if (v) { if (!was) { was = true; on.push(now) } last = now } else if (was && now - last > 5) { was = false; on.push(last) } }); g.currentTime! += 128 / 48000
      }
      const l = on.flatMap((a, k) => (k % 2 ? [(a - on[k - 1] - 4) / dit] : []))
      expect(l.map(Math.round)).toEqual([3, 1, 3, 1, 3, 3, 1, 3]); for (const a of l) expect(Math.abs(a - Math.round(a))).toBeLessThan(0.05)
    } finally { Date.now = real; delete g.currentTime }
  })
  it.runIf(canWire)('practice only makes the tone', async () => {
    const heard: [number, object][] = [], b = await plug(), x = await hunt(() => [b.path], 1, s => { s.paddle.practice = true })
    x.h.keyers[0] = lined(heard) as never; x.h.api.mode(1, 'CW'); await wait(() => b.host); await b.send('.-', 'A'); await nap(200)
    expect(heard).toEqual([]); expect(x.seen.filter(e => e[0] === 'padKey').length).toBe(4); expect(x.last('padText')).toBe('A')
    x.set(s => { s.paddle.practice = false }); await wait(() => b.host); await b.send('.', 'E'); await wait(() => heard.length)
  })
  const arrowed = (x: Awaited<ReturnType<typeof start>>) => { const k = () => x.seen.filter(e => e[0] === 'padKey').map(e => e[1] as { down: boolean; at: number; out: boolean }); return { k, els: () => k().flatMap((m, i) => (m.down && k()[i + 1] ? [Math.round((k()[i + 1].at - m.at) / 40)] : [])) } }
  it('the arrow keys are a paddle, off and then in practice until asked', async () => {
    const heard: [number, object][] = [], x = await start(s => { s.rigs[0] = { ...rigCfg(1), kind: 'sim' } }), { k, els } = arrowed(x)
    expect(x.h.set.paddle.arrows).toMatchObject({ on: false, practice: true })
    await wait(() => x.rig()?.s.connected); x.h.keyers[0] = lined(heard) as never; x.h.api.mode(1, 'CW'); await wait(() => x.rig().s.mode === 'CW')
    x.h.api.arrow('dit', true); await nap(100); expect(k()).toEqual([])
    x.set(s => { Object.assign(s.paddle.arrows, { on: true, wpm: 30 }) })
    x.h.api.arrow('dit', true); x.h.api.arrow('dah', true); await wait(() => k().length >= 7); x.h.api.arrow('dit', false); x.h.api.arrow('dah', false)
    await wait(() => x.seen.some(e => e[0] === 'padText')); expect(els().slice(0, 4)).toEqual([1, 3, 1, 3]); expect(k().length % 2).toBe(0)
    expect(heard).toEqual([]); expect(k().every(m => !m.out)).toBe(true); expect(x.last('padText')).toMatch(/^.$/)
    x.set(s => { s.paddle.arrows.practice = false }); x.h.api.arrow('dah', true); x.h.api.arrow('dah', false)
    await wait(() => heard.filter(h => 'dtr' in h[1]).length === 2); const d = heard.filter(h => 'dtr' in h[1]); expect(Math.abs(d[1][0] - d[0][0] - 120)).toBeLessThan(5); expect(k().at(-1)!.out).toBe(true)
    x.h.api.mode(1, 'USB'); await wait(() => x.rig().s.mode === 'USB'); await nap(300); expect(() => x.h.api.arrow('dit', true)).toThrow('CW first')
  })
  it('an arrow key that is never let go does not keep sending', async () => {
    const x = await start(s => { s.paddle.arrows.on = true }), { k } = arrowed(x), still = async () => { const n = k().length; await nap(300); return k().length === n && !k().at(-1)!.down }
    x.h.api.arrow('dit', true); const b = setInterval(() => x.h.api.arrowStill(), 250)
    await nap(1500); expect(await still()).toBe(false); clearInterval(b)
    await nap(1300); expect(await still()).toBe(true)
    x.h.api.arrow('dah', true); await nap(200); x.h.api.arrowOff(); await nap(200); expect(await still()).toBe(true)
    x.h.api.arrow('dah', true); await nap(200); x.h.api.stop(); await nap(200); expect(await still()).toBe(true)
    x.h.api.arrow('dah', true); x.set(s => { s.paddle.arrows.on = false }); await nap(200); expect(await still()).toBe(true)
  })
  it('the arrow keys key the far radio and stop with the link', async () => {
    const heard: [number, object][] = [], s = await station(), m = await home(s.p, s.key), { k } = arrowed(m)
    s.h.keyers[0] = lined(heard) as never; m.h.api.mode(1, 'CW'); await wait(() => s.rig().s.mode === 'CW' && m.rig().s.mode === 'CW')
    m.set(x => { Object.assign(x.paddle.arrows, { on: true, practice: false }) })
    m.h.api.arrow('dit', true); const b = setInterval(() => m.h.api.arrowStill(), 250); open.push(() => clearInterval(b))
    await wait(() => heard.filter(h => 'dtr' in h[1]).length >= 8)
    s.h.host!.close(); await wait(() => !m.h.far?.up); await nap(300); const n = k().length, l = heard.length; await nap(400)
    expect(k().length).toBe(n); expect(k().at(-1)!.down).toBe(false); expect(heard.length).toBe(l); expect(() => m.h.api.arrow('dah', true)).toThrow('not connected')
  })
  it.runIf(canWire)('says so when something else is on the port', async () => {
    const b = await plug(); b.quiet = true
    const x = await start(s => { s.paddle.on = true; s.paddle.path = b.path }); await wait(() => String(x.last('paddle')?.why).includes('Nothing answers'), 6000)
    b.quiet = false; await wait(() => x.last('paddle').s === 'on')
  })
})

describe('evening out a voice', () => {
  const blk = (v: number) => new Float32Array(BLOCK).map((_, i) => v * Math.sin(i * 0.3)), top = (d: Float32Array) => Math.max(...d.map(Math.abs))
  it('lifts a quiet voice, holds a loud one and leaves pauses alone', () => {
    const e = new Even(); let x = e.push(blk(0.08))
    for (let i = 0; i < 150; i++) x = e.push(blk(0.08))
    expect(top(x)).toBeGreaterThan(0.7); expect(top(x)).toBeLessThan(0.81)
    expect(top(e.push(blk(0.9)))).toBeLessThan(0.801); expect(top(e.push(blk(0.9)))).toBeLessThan(0.801)
    const g = top(e.push(blk(0.004))); for (let i = 0; i < 200; i++) x = e.push(blk(0.004)); expect(top(x)).toBeLessThan(g * 1.05)
  })
})

describe('voice on the PTT line of the CW port', () => {
  it.runIf(canWire)('moves only that line, and says so when the port is not there', async () => {
    const w = await wire(() => []); open.push(() => w.close())
    const x = await start(s => { s.rigs[0] = { ...rigCfg(1), kind: 'sim', name: 'Practice', model: 'Practice' }; s.ptt[0] = 'key'; s.keyers[0] = { ...keyerCfg(1), kind: 'line', line: 'DTR', pttLine: 'RTS', port: { path: w.path, baud: 9600 } } })
    const k = x.h.keyers[0] as LineKeyer; await wait(() => k.ok); x.h.api.mode(1, 'USB')
    const now = () => ({ ...(k as unknown as { l: { now: object } }).l.now })
    x.h.api.holdTalk(true, 1); expect(now()).toEqual({ dtr: false, rts: true }); x.h.api.holdTalk(false, 1); expect(now()).toEqual({ dtr: false, rts: false })
    x.h.api.holdTalk(true, 1); x.h.stopTx(1); expect(now()).toEqual({ dtr: false, rts: false })
    x.set(s => { s.keyers[0].kind = 'none' }); expect(x.h.api.ptt(1, true, 'Voice')).toMatchObject({ ok: false }); expect(x.rig().s.ptt).toBe(false)
  })
})

const PASS = 'test-relay-pass-0123456789'
const meet = async (o: Parameters<typeof relay>[2] = {}) => { if (process.env.HAMDESK_RELAY) return null; const r = await relay(++port, PASS, o); open.push(() => r.close()); return r }
const over = async (at: string, o: (s: Settings) => void = () => {}) => {
  const s = await station({ on: x => { x.host.relay = at; x.host.pass = PASS; o(x) } })
  await wait(() => (s.last('host') as { relay?: { s: string } }).relay?.s === 'on')
  return s
}
const via = async (at: string, key: string, o: (s: Settings) => void = () => {}) => { const x = await start(s => { s.far.port = 1; s.far.key = key; s.far.relay = at; s.far.pass = PASS; useFar(s); o(s) }); return x }
const AT = process.env.HAMDESK_RELAY ?? ''
describe('through a relay', () => {
  it('runs the radio, the sound and the sending', async () => {
    const r = await meet(), at = r?.at ?? AT, s = await over(at), m = await via(at, s.key), got: Buffer[] = []
    await wait(() => m.h.far?.up && m.rig()?.s.connected); expect(m.h.far!.s.by).toBe('relay')
    m.h.toWindow = d => got.push(d)
    m.h.api.freq(1, 'A', 14200000); m.h.api.mode(1, 'USB'); await wait(() => s.rig().s.freqA === 14200000 && s.rig().s.mode === 'USB')
    for (let i = 0; i < 100; i++) { s.h.sound(Buffer.concat([Buffer.from([RX, i]), Buffer.alloc(640, i)])); await nap(4) }
    await wait(() => got.length === 100); expect(got.every((b, i) => b.length === 642 && b[1] === i && b[300] === i)).toBe(true)
    await m.h.api.ptt(1, true, ''); await wait(() => s.rig().s.ptt); voice(m); await wait(() => s.seen.some(x => x[0] === 'mic'))
    await m.h.api.ptt(1, false, ''); await wait(() => !s.rig().s.ptt)
    m.set(dropFar); await wait(() => !(s.last('host').guest))
  })
  it('stops sending when either end vanishes', async () => {
    const r = await meet(), at = r?.at ?? AT, s = await over(at), m = await via(at, s.key)
    await wait(() => m.h.far?.up && m.rig()?.s.connected); m.h.api.mode(1, 'USB'); await wait(() => s.rig().s.mode === 'USB')
    await m.h.api.ptt(1, true, ''); await wait(() => s.rig().s.ptt)
    if (r) r.jam(); else m.h.far!.close()
    const t = Date.now(); await wait(() => !s.rig().s.ptt); expect(Date.now() - t).toBeLessThan(1500)
  })
  it('comes back when the relay does, and when the station does', async () => {
    const r = await meet(), at = r?.at ?? AT, s = await over(at), m = await via(at, s.key)
    await wait(() => m.h.far?.up)
    if (r) { r.cut(); await wait(() => !m.h.far!.up); await wait(() => m.h.far!.up, 9000) }
    s.set(x => { x.host.on = false }); await wait(() => m.h.far!.s.why?.includes('not online'), 9000)
    s.set(x => { x.host.on = true }); await wait(() => m.h.far!.up, 12000); expect(m.h.far!.s.by).toBe('relay')
  }, 40000)
  it('is learned over a plain link and used from then on', async () => {
    const r = await meet(), at = r?.at ?? AT, s = await over(at), m = await home(s.p, s.key)
    await wait(() => m.h.far?.up && m.h.far.s.by === 'relay'); expect(m.h.set.far.relay).toBe(at)
  })
  it('says so when the relay is down or used up, and keeps trying', async () => {
    const s = await station(), at = `127.0.0.1:${++port}`, m = await via(at, s.key); let code = 429
    await wait(() => m.h.far?.s.why?.includes('does not answer'))
    const srv = http.createServer(); srv.on('upgrade', (_q, k) => k.end(`HTTP/1.1 ${code} No\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`)); await new Promise<void>(f => srv.listen(port, '127.0.0.1', f)); open.push(() => srv.close())
    await wait(() => m.h.far?.s.why?.includes('used up'), 9000); expect(m.h.far!.s.s).toBe('wait')
    s.set(x => { x.host.relay = at; x.host.pass = PASS }); await wait(() => (s.last('host') as { relay?: { why?: string } }).relay?.why?.includes('used up'))
    expect(relayWhy('Unexpected server response: 500')).toContain('problem (500)'); expect(relayWhy('getaddrinfo ENOTFOUND x')).toContain('internet')
  }, 20000)
  it('uses an address of your own when the relay is down', async () => {
    const s = await station(), m = await start(x => { x.far.port = s.p; x.far.key = s.key; x.far.relay = `127.0.0.2:${++port}`; x.far.pass = PASS; x.far.host = '0.0.0.0'; useFar(x) })
    await wait(() => m.h.far?.up); expect(m.h.far!.s.by).toBe('direct')
  })
  it('takes the settings of an older version as they are', async () => {
    const r = await meet(), at = r?.at ?? AT, s = await over(at), m = await start(x => { x.far = { ...x.far, port: 1, key: s.key, relay: at, pass: PASS, host: '127.0.0.1', rustdesk: '123456789', auto: true } as never; useFar(x) })
    await wait(() => m.h.far?.up); expect(m.h.far!.s.by).toBe('relay')
  })
  it('keeps out a wrong code and a wrong pass', async () => {
    const r = await meet(), at = r?.at ?? AT, s = await over(at), a = await via(at, 'x'.repeat(24)), b = await via(at, s.key, x => { x.far.pass = 'y'.repeat(24) })
    await wait(() => a.h.far?.s.s === 'no' && b.h.far?.s.s === 'no'); expect(a.h.far!.s.why).toContain('no longer works'); expect(s.last('host').guest).toBeFalsy()
    const c = await station({ on: x => { x.host.relay = at; x.host.pass = 'z'.repeat(24) } }); await wait(() => (c.last('host') as { relay?: { s: string; why?: string } }).relay?.why?.includes('does not know'))
    expect((s.last('host') as { relay?: { s: string } }).relay?.s).toBe('on')
  })
  it('shows the relay nothing and ends when a block was changed', async () => {
    if (AT) return
    const all: Buffer[] = []; let bad = false
    const r = await meet({ spy: d => { all.push(Buffer.from(d)); if (bad) d[8] ^= 1; return d } }), s = await over(r!.at), m = await via(r!.at, s.key)
    await wait(() => m.h.far?.up); await nap(300); const t = Buffer.concat(all).toString('latin1'); expect(t).not.toContain('Practice'); expect(t).not.toContain('VE7TXK')
    let fell = false; m.h.far!.on('state', x => { if (x.s !== 'on') fell = true }); bad = true; await wait(() => fell)
  })
  it('sends few blocks', async () => {
    if (AT) return
    let n = 0
    const r = await meet({ spy: d => { n++; return d } }), s = await over(r!.at), m = await via(r!.at, s.key)
    await wait(() => m.h.far?.up); n = 0; const t = Date.now()
    while (Date.now() - t < 2000) { s.h.sound(Buffer.concat([Buffer.from([RX, 0]), Buffer.alloc(640)])); await nap(20) }
    // a free relay takes 100000 a day, 20 of ours count as one
    expect(n).toBeLessThan(45)
    await wait(() => (m.h.far!.s.ms ?? 99) < 25)
  })
})
describe('software radio at the station', () => {
  const lines = (m: Awaited<ReturnType<typeof start>>) => m.seen.filter(x => x[0] === 'sdr').map(x => x[1] as unknown as SdrLine), view = { nr: 1, span: 200000, gain: -1, fps: 6 }
  const dongle = async () => { const f = await rtlTcp(); open.push(f.close); return { f, on: (s: Settings) => { s.sdr = { ...s.sdr, kind: 'rtltcp', port: f.port } } } }
  it('draws here what the SDR there hears', async () => {
    const d = await dongle(), s = await station({ on: d.on }), m = await home(s.p, s.key)
    m.h.api.freq(1, 'A', 14100000); await wait(() => s.rig().s.freqA === 14100000)
    await m.h.api.sdrWatch(view); await wait(() => lines(m).length > 3)
    expect(lines(m).at(-1)!.lo).toBeGreaterThan(13.99e6); expect(lines(m).at(-1)!.d).toBe(lines(s).find(l => l.d === lines(m).at(-1)!.d)!.d); expect((m.last('sdrState') as unknown as SdrState).name).toBe('RTL-SDR over the network')
    // settings are the ones at the station
    expect((await m.h.api.sdrCfg()).port).toBe(d.f.port); expect(m.h.set.sdr.port).toBe(0)
    await m.h.api.sdrCfg({ ppm: 3 }); expect(s.h.set.sdr).toMatchObject({ ppm: 3, port: d.f.port }); const n = lines(m).length; await m.h.api.sdrWatch(view); await wait(() => lines(m).length > n + 2)
    for (const dir of ['\\\\1.2.3.4\\x', '//1.2.3.4/x', '\\\\?\\UNC\\1.2.3.4\\x']) await expect((async () => m.h.api.sdrCfg({ dir }))()).rejects.toThrow('station computer itself')
    await m.h.api.sdrCfg({ dir: 'C:\\SDR' }); expect(s.h.set.sdr.dir).toBe('C:\\SDR'); await m.h.api.sdrCfg({ dir: '' })
    await m.h.api.sdrCfg({ kind: 'sdrplay', wide: 'x' as never }); expect(s.h.set.sdr.wide).toBe(2e6); await wait(() => !d.f.on)
  })
  it('finds the IF tap from here and does not send meanwhile', async () => {
    let s: Awaited<ReturnType<typeof station>> | undefined
    const f = await rtlTcp(() => [14.025e6, 14.0712e6, 14.1004e6, 14.142e6, 14.163e6].map(r => 67.899e6 - (r - (s?.rig().s.freqA ?? 0)))); open.push(f.close)
    s = await station({ on: x => { x.sdr = { ...x.sdr, kind: 'rtltcp', port: f.port }; x.rigs[0].model = 'Yaesu FT-450D'; x.auto.on = true } }); const m = await home(s.p, s.key)
    m.h.api.freq(1, 'A', 14100000); m.h.api.mode(1, 'CW'); await wait(() => s!.rig().s.freqA === 14100000 && s!.rig().s.mode === 'CW'); await nap(1800)
    await m.h.api.sdrWatch(view); await wait(() => lines(m).length > 1); expect((m.last('sdrState') as unknown as SdrState).ask).toBe(true)
    const r = m.h.api.sdrHook(); await wait(() => s!.rig().s.freqA !== 14100000); expect(s.h.ptt(1, true, 'USB')).toMatchObject({ ok: false, why: expect.stringContaining('moving the dial') }); expect(() => s!.h.api.tuneCw(1, true)).toThrow('moving the dial')
    expect(await r).toMatchObject({ ok: true, say: expect.stringContaining('67.899') }); expect(s.rig().s).toMatchObject({ freqA: 14100000, mode: 'CW' }); expect(s.h.set.sdr).toMatchObject({ tap: 'if', ifHz: 67899000, flip: true, known: true })
    const n = lines(m).length; await wait(() => lines(m).length > n + 2); expect((await m.h.api.sdrLine(14100400)).off.C).toBe(-400)
    await m.h.api.sdrCfg({ tap: 'antenna' }); await m.h.api.sdrCfg({ ifHz: 0 }); expect(await m.h.api.sdrCfg({ tap: 'if' })).toMatchObject({ ifHz: 67899000, flip: true })
  }, 30000)
  it('lets a friend look, and change it once they may transmit', async () => {
    const d = await dongle(), r = await meet(), at = r?.at ?? AT, s = await over(at, d.on), p = (await s.h.api.pals({ do: 'add', name: 'VE7ABC' })).list[0], c = readCode((await s.h.api.pals({ do: 'code', id: p.id })).code!)!
    const m = await via(c.relay, c.key, x => { x.far.pass = c.pass }); await wait(() => m.h.far?.up && m.rig()?.s.connected, 9000)
    // lines ride along with the sound, so they cost nothing extra
    const t = setInterval(() => s.h.sound(Buffer.concat([Buffer.from([RX, 0]), Buffer.alloc(640, 7)])), 20); open.push(() => clearInterval(t))
    await m.h.api.sdrWatch(view); await wait(() => lines(m).length > 3)
    for (const f of [() => m.h.api.sdrCfg({ ppm: 9 }), () => m.h.api.sdrCfg(), () => m.h.api.sdrFind(), () => m.h.api.sdrHook(), () => m.h.api.sdrLook(), () => m.h.api.sdrLine(14e6)]) await expect((async () => f())()).rejects.toThrow('only lets you listen')
    expect(s.h.set.sdr.ppm).toBe(0)
    s.h.api.setSettings({ ...structuredClone(s.h.set), sdr: { ...s.h.set.sdr, dir: 'C:\\SDR' } }); await s.h.api.pals({ do: 'may', id: p.id, may: 'send' })
    expect(await m.h.api.sdrCfg({ ppm: 9, wide: 3e6, dir: '/tmp/bad', host: '10.0.0.9', port: 22 })).toMatchObject({ ppm: 9, wide: 3e6, dir: '', host: '', port: 0 })
    expect(s.h.set.sdr).toMatchObject({ kind: 'rtltcp', ppm: 9, wide: 3e6, dir: 'C:\\SDR', host: '127.0.0.1', port: d.f.port })
    expect(await m.h.api.sdrCfg({ tap: 'if' })).toMatchObject({ tap: 'if', dir: '' }); expect((await m.h.api.sdrFind()).found).toBeInstanceOf(Array)
    await expect((async () => m.h.api.pals({ do: 'may', id: p.id, may: 'send' }))()).rejects.toThrow('Only the owner')
    await s.h.api.pals({ do: 'may', id: p.id, may: 'listen' }); await expect((async () => m.h.api.sdrCfg({ ppm: 1 }))()).rejects.toThrow('only lets you listen'); expect(s.h.set.sdr.ppm).toBe(9)
  })
})

it('knows how long our own CW still comes back', () => { expect(echoMs({ far: true, buffer: 250, ms: 140, late: 130, clean: 60 })).toBe(760); expect(echoMs({ far: false, buffer: 250, ms: 0, late: 0, clean: 60 })).toBe(220); expect(echoMs({ far: true, buffer: 1000, ms: 9000, late: 0, clean: 0 })).toBe(4000) })
describe('friends', () => {
  const add = async (s: Awaited<ReturnType<typeof start>>, name: string, may: 'listen' | 'send' = 'listen') => { const p = (await s.h.api.pals({ do: 'add', name })).list.at(-1)!; await s.h.api.pals({ do: 'may', id: p.id, may }); return { id: p.id, code: readCode((await s.h.api.pals({ do: 'code', id: p.id })).code!)! } }
  const come = async (c: NonNullable<ReturnType<typeof readCode>>, o: (s: Settings) => void = () => {}) => { const m = await via(c.relay, c.key, s => { s.far.pass = c.pass; o(s) }); return m }
  const up = (m: Awaited<ReturnType<typeof start>>) => wait(() => m.h.far?.up, 9000), why = (m: Awaited<ReturnType<typeof start>>, t: string) => wait(() => m.h.far?.s.why?.includes(t), 15000)
  it('get in with a code of their own and no more than that', async () => {
    const r = await meet(), at = r?.at ?? AT, s = await over(at), a = await add(s, 'VE7ABC'), b = await add(s, 'VE7XYZ', 'send')
    expect(a.code.pass).not.toContain(PASS); expect(JSON.stringify(a.code)).not.toContain(s.key)
    const m = await come(a.code); await up(m)
    expect(s.last('host')).toMatchObject({ guest: 'VE7ABC', pal: a.id }); expect(m.h.far!.s).toMatchObject({ owner: false, send: false })
    const snap = JSON.stringify(m.h.far!.snap); expect(snap).not.toContain(PASS); expect(snap).not.toContain('VE7XYZ'); expect(m.h.far!.snap!.me).toBeUndefined(); expect(m.h.set.station.call).toBe(''); expect(m.h.set.far.pass).toBe(a.code.pass)
    m.set(x => { x.station.call = 'VE7ABC'; x.station.grid = 'CN89'; x.aprs = { ...x.aprs, on: true, host: '127.0.0.1', port: 1 } }); expect(m.h.api.aprs().s).toMatchObject({ s: 'no', why: expect.stringContaining('did not share') })
    await wait(() => m.rig()?.s.connected); m.h.api.freq(1, 'A', 14200000); m.h.api.mode(1, 'USB'); await wait(() => s.rig().s.freqA === 14200000 && m.rig().s.mode === 'USB')
    await m.h.api.ptt(1, true, ''); await nap(200); expect(s.rig().s.ptt).toBe(false)
    await expect(m.h.api.pals({ do: 'list' })).rejects.toThrow('Only the owner'); for (const c of ['power', 'menuWrite', 'memWrite']) await expect(m.h.far!.call(c, [1])).rejects.toThrow('only lets you listen')
    // the radio's own buttons send too
    const own = s.rig().ctl.bind(s.rig()); s.rig().ctl = id => (id === 'tune' ? { id, tx: true, send: 'x' } as never : own(id))
    for (const c of [['ctlDo', 'tune'], ['ctl', 'vox', 1]]) await expect(m.h.far!.call(c[0] as string, [1, ...c.slice(1)])).rejects.toThrow('only lets you listen')
    // the owner changes their mind while they are on
    await s.h.api.pals({ do: 'may', id: a.id, may: 'send' }); await wait(() => m.h.far!.s.send); await m.h.api.ptt(1, true, ''); await wait(() => s.rig().s.ptt)
    await s.h.api.pals({ do: 'may', id: a.id, may: 'listen' }); await wait(() => !s.rig().s.ptt); expect(m.h.far!.up).toBe(true)
    await s.h.api.pals({ do: 'may', id: a.id, may: 'send' }); s.set(x => { x.host.send = false }); await wait(() => !m.h.far!.s.send)
    expect(b.code.key).not.toBe(a.code.key)
  }, 20000)
  it('get the whole radio when they may transmit, and VOX goes off after them', async () => {
    const r = await meet(), at = r?.at ?? AT, s = await over(at), a = await add(s, 'A', 'send'), b = await add(s, 'B'), m = await come(a.code); await up(m); await wait(() => m.rig()?.s.connected)
    const ask = (x: typeof m, id: string, v: number) => x.h.far!.call('ctl', [1, id, v])
    await ask(m, 'pwr', 60); await ask(m, 'vox', 1); await wait(() => s.rig().vals.pwr === 60 && s.rig().vals.vox === 1)
    for (const c of ['menuWrite', 'memWrite']) await m.h.far!.call(c, [1]).catch(e => expect(String(e)).not.toContain('lets you listen'))
    m.h.far!.close(); await wait(() => s.rig().vals.vox === 0); expect(s.rig().vals.pwr).toBe(60); expect(s.h.store.get('palVox')).toEqual([])
    const n = await come(b.code); await up(n); for (const c of ['pwr', 'vox']) await expect(ask(n, c, 1)).rejects.toThrow('only lets you listen'); await ask(n, 'af', 33); await wait(() => s.rig().vals.af === 33); n.h.far!.close(); await wait(() => !s.last('host').guest)
    // the owner's own VOX stays
    const me = await via(at, s.key); await up(me); await ask(me, 'vox', 1); await wait(() => s.rig().vals.vox === 1); me.h.far!.close(); await nap(2500); expect(s.rig().vals.vox).toBe(1)
  }, 30000)
  it('see the rotor from the first moment, also when it is parked', async () => {
    const r = await meet(), at = r?.at ?? AT, s = await over(at, x => { x.rotors = [{ id: 'rx', name: 'Tower', kind: 'sim', bands: ['20m'], host: '', tcpPort: 0, port: { path: '', baud: 9600 }, offset: 0 }] })
    await wait(() => s.last('rotor')?.online); await nap(300); const a = await add(s, 'A'), m = await come(a.code); await up(m)
    await wait(() => m.last('rotor')?.online, 2500); expect(m.last('rotor').az).toBe(s.last('rotor').az)
    m.h.api.rotorAct('rx', { t: 'turn', deg: 30 }); await wait(() => s.last('rotor').tgt === 30 && m.last('rotor').tgt === 30)
  }, 20000)
  it('are gone at once when cut off, and nobody else notices', async () => {
    const r = await meet(), at = r?.at ?? AT, s = await over(at), a = await add(s, 'A', 'send'), b = await add(s, 'B'), m = await come(a.code); await up(m)
    await wait(() => m.rig()?.s.connected); m.h.api.mode(1, 'USB'); await wait(() => m.rig().s.mode === 'USB'); await m.h.api.ptt(1, true, ''); await wait(() => s.rig().s.ptt)
    await s.h.api.pals({ do: 'may', id: a.id, may: 'off' }); await wait(() => !s.rig().s.ptt && !m.h.far!.up, 1500); expect(s.last('host').guest).toBe('')
    await why(m, 'ended your access'); const n = await come(b.code); await up(n); await nap(2500); expect(n.h.far!.up).toBe(true)
    await s.h.api.pals({ do: 'drop', id: b.id }); await wait(() => !n.h.far!.up); await why(n, 'ended your access'); expect((await s.h.api.pals({ do: 'list' })).list.map(p => p.name)).toEqual(['A'])
  }, 30000)
  const role = (m: Awaited<ReturnType<typeof start>>) => { const c = m.h.far?.s.crowd; return !m.h.far?.up || !c ? 'out' : c.op === c.me ? 'on' : c.op ? 'listens' : 'free' }
  const is = (m: Awaited<ReturnType<typeof start>>, r: string, ms = 9000) => wait(() => role(m) === r, ms), turn = (m: Awaited<ReturnType<typeof start>>, q: TurnAsk) => m.h.api.farTurn(q)
  const idOf = (m: Awaited<ReturnType<typeof start>>, name: string) => m.h.far!.s.crowd!.list.find(x => x.name === name)!.id
  const said = (m: Awaited<ReturnType<typeof start>>, t: string) => wait(() => m.seen.some(e => e[0] === 'alert' && JSON.stringify(e[1]).includes(t)))
  it('listen in while someone operates, and can not touch anything', async () => {
    const r = await meet(), at = r?.at ?? AT, s = await over(at), a = await add(s, 'A', 'send'), b = await add(s, 'B', 'send'), me = await via(at, s.key); await is(me, 'on')
    const m = await come(a.code), n = await come(b.code); await is(m, 'listens'); await is(n, 'listens')
    expect(s.last('host')).toMatchObject({ also: ['A', 'B'] }); expect(m.h.far!.s.crowd!.list.map(x => x.name)).toEqual(['The owner', 'A', 'B'])
    // they see and hear it all
    const got: Buffer[] = [], own: Buffer[] = []; m.h.toWindow = d => got.push(d); me.h.toWindow = d => own.push(d)
    await wait(() => m.rig()?.s.connected); me.h.api.freq(1, 'A', 14200000); me.h.api.mode(1, 'USB'); await wait(() => m.rig().s.freqA === 14200000 && m.rig().s.mode === 'USB' && n.rig().s.freqA === 14200000)
    const hear = () => s.h.sound(Buffer.concat([Buffer.from([RX, 0]), Buffer.alloc(640, 7)])); hear(); await wait(() => got.length && own.length)
    // but change nothing, not even when their HamDesk asks past its own window
    m.h.api.freq(1, 'A', 7100000); await said(m, 'is operating'); for (const c of [['freq', 1, 'A', 7100000], ['ptt', 1, true], ['ctl', 1, 'af', 3], ['rotorAct', 'rx', { t: 'stop' }]]) await expect(m.h.far!.call(c[0] as string, c.slice(1))).rejects.toThrow('is operating')
    expect((await m.h.api.ptt(1, true, '')).ok).toBe(false); m.h.stopTx(); voice(m); await nap(200); expect(s.rig().s).toMatchObject({ freqA: 14200000, ptt: false }); expect(m.rig().s.freqA).toBe(14200000)
    // they keep hearing it while somebody sends
    await me.h.api.ptt(1, true, ''); await wait(() => m.h.far!.s.crowd!.tx); got.length = own.length = 0; hear(); await wait(() => own.length && got.length)
    m.h.stopTx(); await nap(150); expect(s.rig().s.ptt).toBe(true); await me.h.api.ptt(1, false, ''); await wait(() => !m.h.far!.s.crowd!.tx)
    m.h.far!.close(); await wait(() => !(s.last('host') as { also: string[] }).also.includes('A')); expect(role(me)).toBe('on')
  }, 30000)
  it('ask for the radio and get it, with no new link', async () => {
    const r = await meet(), at = r?.at ?? AT, s = await over(at), a = await add(s, 'A', 'send'), b = await add(s, 'B'), m = await come(a.code); await is(m, 'on'); const n = await come(b.code); await is(n, 'listens')
    const w = (n.h.far as unknown as { w: unknown }).w; await expect(turn(n, { do: 'take' })).rejects.toThrow('Ask for control'); await expect(turn(n, { do: 'give', id: idOf(n, 'B') })).rejects.toThrow('Only the one operating')
    await turn(n, { do: 'ask' }); await wait(() => m.h.far!.s.crowd!.list.find(x => x.name === 'B')!.asks); await turn(m, { do: 'no', id: idOf(m, 'B') }); await said(n, 'A: not now'); await expect(turn(n, { do: 'ask' })).rejects.toThrow('not now')
    // VOX and an over end with the change
    await wait(() => m.rig()?.s.connected); m.h.api.mode(1, 'USB'); await wait(() => s.rig().s.mode === 'USB'); await m.h.far!.call('ctl', [1, 'vox', 1]); await wait(() => s.rig().vals.vox === 1); await m.h.api.ptt(1, true, ''); await wait(() => s.rig().s.ptt)
    await turn(m, { do: 'give', id: idOf(m, 'B') }); await is(n, 'on'); await is(m, 'listens'); await wait(() => !s.rig().s.ptt && s.rig().vals.vox === 0 && !m.last('tx').on); expect((n.h.far as unknown as { w: unknown }).w).toBe(w)
    expect(s.last('host')).toMatchObject({ guest: 'B', pal: b.id, also: ['A'] })
    // the rules go with the person
    await n.h.api.ptt(1, true, ''); await nap(200); expect(s.rig().s.ptt).toBe(false); await expect(n.h.far!.call('menuWrite', [1])).rejects.toThrow('only lets you listen'); await n.h.far!.call('ctl', [1, 'af', 44]); await wait(() => s.rig().vals.af === 44)
    // let go, then whoever touches it first has it
    await turn(n, { do: 'free' }); await is(m, 'free'); expect(s.last('host').guest).toBe(''); m.h.api.freq(1, 'A', 14250000); await is(m, 'on'); await is(n, 'listens'); await wait(() => s.rig().s.freqA === 14250000)
  }, 30000)
  it('the owner can always take it, and see who is there', async () => {
    const r = await meet(), at = r?.at ?? AT, s = await over(at), a = await add(s, 'VE7ABC', 'send'), m = await come(a.code); await is(m, 'on'); const me = await via(at, s.key); await is(me, 'listens'); expect(role(m)).toBe('on')
    expect(await me.h.api.pals({ do: 'list' })).toMatchObject({ relay: true, old: false, solo: false, list: [{ name: 'VE7ABC', on: true, here: true }] })
    await turn(me, { do: 'take' }); await is(me, 'on'); await is(m, 'listens'); expect((await me.h.api.pals({ do: 'list' })).list[0]).toMatchObject({ on: false, here: true })
    // a break does not change who has it
    await expect(turn(m, { do: 'take' })).rejects.toThrow('Ask for control'); (me.h.far as unknown as { w: { terminate: () => void } }).w.terminate(); await wait(() => role(m) === 'free'); await expect(m.h.far!.call('freq', [1, 'A', 7000000])).rejects.toThrow('dropped out'); await is(me, 'on'); expect(role(m)).toBe('listens')
    ;(m.h.far as unknown as { w: { terminate: () => void } }).w.terminate(); await wait(() => role(m) === 'out'); await is(m, 'listens')
    // gone for good lets the one waiting in
    await turn(m, { do: 'ask' }); me.set(dropFar); await is(m, 'on')
  }, 40000)
  it('someone who does nothing gives way, but never while sending', async () => {
    const r = await meet(), at = r?.at ?? AT, s = await over(at, x => { x.host.idle = 0.03 }), a = await add(s, 'A', 'send'), b = await add(s, 'B'), m = await come(a.code); await is(m, 'on'); await nap(2500); expect(role(m)).toBe('on')
    await wait(() => m.rig()?.s.connected); m.h.api.mode(1, 'USB'); await wait(() => m.rig().s.mode === 'USB'); await m.h.api.ptt(1, true, ''); await wait(() => s.rig().s.ptt); const n = await come(b.code); await is(n, 'listens'); await turn(n, { do: 'ask' }); await nap(3000); expect(role(m)).toBe('on')
    await turn(n, { do: 'cancel' }); await m.h.api.ptt(1, false, ''); await wait(() => m.h.far!.s.crowd!.soon, 4000); await turn(m, { do: 'stay' }); await wait(() => !m.h.far!.s.crowd!.soon); expect(role(m)).toBe('on')
    await is(m, 'free', 4000); await said(m, 'did nothing for a while'); await turn(n, { do: 'take' }); await is(m, 'listens')
    s.set(x => { x.host.idle = 0 }); await nap(2500); expect(role(n)).toBe('on')
  }, 40000)
  it('gives way to someone who asks when nobody is there to answer', async () => {
    const r = await meet(), at = r?.at ?? AT, s = await over(at, x => { x.host.idle = 0.05 }), a = await add(s, 'A'), me = await via(at, s.key); await is(me, 'on'); await wait(() => me.rig()?.s.connected)
    const busy = setInterval(() => me.h.far!.call('ctl', [1, 'af', 20]).catch(() => {}), 200); open.push(() => clearInterval(busy)); const m = await come(a.code); await is(m, 'listens'); await turn(m, { do: 'ask' }); await nap(2500); expect(role(me)).toBe('on')
    clearInterval(busy); await is(m, 'on', 2500); await said(me, 'got no answer'); await is(me, 'listens')
  }, 20000)
  it('a full house costs the relay no more than one', async () => {
    const r = await meet(); if (!r) return
    const s = await over(r.at), me = await via(r.at, s.key); await is(me, 'on')
    const flow = async () => { const t = setInterval(() => s.h.sound(Buffer.concat([Buffer.from([RX, 0]), Buffer.alloc(640, 3)])), 20); open.push(() => clearInterval(t)); await nap(500); const n = r.count(); await nap(3000); clearInterval(t); return r.count() - n }
    const one = await flow(), l: Awaited<ReturnType<typeof start>>[] = []
    for (let i = 0; i < 6; i++) { const f = await add(s, `F${i}`), x = await come(f.code); await is(x, 'listens'); l.push(x) }
    let got = 0; l[5].h.toWindow = () => got++; const all = await flow()
    // each listener says hello once a second, the sound itself goes up once
    expect(got).toBeGreaterThan(130); expect(all - one).toBeLessThan(6 * 4 + 12)
    const g = await add(s, 'G'), x = await come(g.code); await why(x, 'Too many'); const own = await via(r.at, s.key); await is(own, 'listens')
  }, 60000)
  it('can not pose as the station or make up a code', async () => {
    const r = await meet(), at = r?.at ?? AT, s = await over(at), a = await add(s, 'A'), dial = (pass: string, as: string, more = {}) => new Promise<number>(f => { const w = new WebSocket(`ws://${at}/`, { headers: { authorization: `Bearer ${pass}`, 'x-hamdesk': as, ...more } }); w.on('open', () => { w.close(); f(101) }); w.on('unexpected-response', (_q, x) => f(x.statusCode!)); w.on('error', () => f(0)) })
    expect(await dial(a.code.pass, 'station')).toBe(403); expect(await dial(a.code.pass, 'station', { 'x-who': '' })).toBe(403); expect(await dial('AAAAAAAAAAAA' + a.code.pass.slice(12), 'guest', { 'x-who': '' })).toBe(403)
    expect(await dial(ticket('q'.repeat(32), a.id), 'guest')).toBe(403); expect(await dial(ticket(PASS, 'AAAAAAAAAAAA'), 'guest')).toBe(403)
    // the right door with somebody else's key
    const b = await add(s, 'B'), m = await come({ ...a.code, key: b.code.key }); await why(m, 'no longer works'); expect(s.last('host').guest).toBeFalsy()
    expect((s.last('host') as { relay?: { s: string } }).relay?.s).toBe('on')
  }, 20000)
  it('wait and get in over a plain link too, and an old relay says so', async () => {
    const r = AT ? null : await relay(++port, PASS, { old: true }); if (!r) return
    open.push(() => r.close()); const s = await over(r.at); await wait(() => (s.last('host') as { relay?: { old?: boolean } }).relay?.old, 7000); expect((await s.h.api.pals({ do: 'list' })).old).toBe(true)
    const a = await add(s, 'A'), me = await start(x => { x.far.port = s.p; x.far.key = s.key; useFar(x) }), pal = () => start(x => { x.far.port = s.p; x.far.key = a.code.key; useFar(x) })
    await up(me); const p = await pal(); await is(p, 'listens'); expect(me.h.far!.up).toBe(true)
  }, 25000)
})
it('the code can carry the relay', () => {
  expect(readCode(makeCode(8454, 'abc-DEF_1234567890', 'a.b.workers.dev', PASS))).toEqual({ port: 8454, key: 'abc-DEF_1234567890', relay: 'a.b.workers.dev', pass: PASS })
})
it('reads the line of a relay', () => {
  expect(readRelay(` https://A.b.workers.dev/${PASS}\n`)).toEqual({ at: 'a.b.workers.dev', pass: PASS })
  for (const x of ['', 'a.b.workers.dev', 'a.b.workers.dev/short', `a b/${PASS}`]) expect(readRelay(x)).toBeNull()
})

describe.skipIf(!canWire)('voice through the data jack', () => {
  const real = async (voiceData: boolean) => {
    const gear = new Fake450(), w = await wire(d => gear.feed(d), { byteMs: 0.28 }); open.push(() => w.close())
    const s = await station({ on: x => { const c = x.rigs[0] = { ...rigCfg(1), kind: 'yaesu', model: 'Yaesu FT-450D', name: 'FT-450D', poll: 60, voiceData }; c.port = { ...c.port, path: w.path, baud: 38400, stop: 2 } } })
    await wait(() => s.rig()?.s.connected); return { s, gear, m: await start(x => { x.far.port = s.p; x.far.key = s.key; useFar(x) }) }
  }
  it('picks data mode for sideband, and again when someone changed it at the radio', async () => {
    const { s, gear, m } = await real(true); await wait(() => m.h.far?.up && m.rig()?.s.connected)
    m.h.api.mode(1, 'USB'); await wait(() => gear.s.mode.A === 'USB' && gear.s.data); await wait(() => m.rig().s.mode === 'USB')
    gear.s.data = false; await nap(400)
    expect((await m.h.api.ptt(1, true, '')).ok).toBe(true); await wait(() => gear.s.ptt); expect(gear.s.data).toBe(true)
    await m.h.api.ptt(1, false, ''); await wait(() => !gear.s.ptt); await wait(() => !s.rig().s.ptt)
    m.h.api.mode(1, 'CW'); await wait(() => gear.s.mode.A === 'CW' && !gear.s.data)
  })
  it('goes to a spot with the mode, past the dial jump, here and over the link', async () => {
    const { s, gear, m } = await real(false); gear.pitch = 700; await wait(() => m.h.far?.up && m.rig()?.s.connected)
    for (const [h, rig] of [[m.h, m.rig], [s.h, s.rig]] as const) {
      h.api.mode(1, 'USB', { vfo: 'A', hz: 14183500 }); await wait(() => gear.s.mode.A === 'USB' && gear.s.A === 14183500); await nap(500); expect([gear.s.A, rig().s.freqA, rig().s.mode]).toEqual([14183500, 14183500, 'USB'])
      h.api.mode(1, 'CW', { vfo: 'A', hz: 14025000 }); await wait(() => gear.s.mode.A === 'CW' && gear.s.A === 14025000); await nap(500); expect([gear.s.A, rig().s.freqA]).toEqual([14025000, 14025000])
    }
    s.set(x => { x.auto.on = true }); await nap(1500); s.h.api.mode(1, 'USB', { vfo: 'A', hz: 14183500 }); await nap(3000); expect([gear.s.A, gear.s.mode.A]).toEqual([14183500, 'USB'])
    gear.modes = []; s.h.api.mode(1, 'CWR', { vfo: 'A', hz: 14025000 }); await nap(3500); expect(gear.s.A).toBe(14025000); expect(gear.modes.length).toBe(1)
  }, 30000)
  it('stays plain sideband otherwise', async () => {
    const { gear, m } = await real(false); await wait(() => m.h.far?.up && m.rig()?.s.connected)
    m.h.api.mode(1, 'USB'); await wait(() => gear.s.mode.A === 'USB'); await nap(200); expect(gear.s.data).toBe(false)
  })
})

describe('connecting by itself', () => {
  it('takes the station details on a new copy, and leaves a set up one alone', async () => {
    const st = await station({ on: s => { s.station.grid = 'CN89'; s.station.name = 'Test' } }), a = await home(st.p, st.key)
    expect(a.h.set.station).toMatchObject({ call: 'VE7TXK', grid: 'CN89', name: 'Test' }); expect(a.h.set.setupDone).toBe(true); a.set(dropFar)
    const b = await start(s => { s.station.call = 'VE7ABC'; s.far.port = st.p; s.far.key = st.key; useFar(s) }); await wait(() => b.h.far?.up && b.h.set.rigs[0].name === 'Practice'); expect(b.h.set.station.call).toBe('VE7ABC')
  })
  it('the APRS map sits at the station, not at home', async () => {
    const srv = new FakeAprs(); await srv.open(); open.push(() => srv.close())
    const st = await station({ on: s => { s.station.grid = 'FN31pr' } }), a = await start(s => { s.station.call = 'K1ABC'; s.station.grid = 'CN89'; s.aprs = { ...s.aprs, on: true, host: '127.0.0.1', port: srv.port }; s.far.port = st.p; s.far.key = st.key; useFar(s) })
    await wait(() => a.h.api.aprs().s.s === 'on'); expect(a.h.set.station.grid).toBe('CN89'); expect(srv.got).toHaveLength(1)
    expect(srv.got[0]).toMatch(/^user K1ABC-\w\w? pass -1 .* filter r\/41\.7\/-72\.7\/110 b\/K1ABC\*\/VE7TXK\*$/); expect(st.h.api.aprs().s.s).toBe('off')
  })
  it('comes back alone after both ends restart', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-')), up = (d: string) => serve({ dir: d, ui: 'src/ui', data: 'data', version: '0.0.1' }), d2 = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-')), p = ++port
    open.push(() => { for (const d of [dir, d2]) fs.rmSync(d, { recursive: true, force: true }) })
    let a = await up(dir), b = await up(d2)
    const s = structuredClone(a.hub.set); s.udpIn = s.wsjt.on = s.wsjt.rigctl = false; s.rigs[0] = { ...rigCfg(1), kind: 'sim', name: 'Practice', model: 'Practice' }; s.host = { on: true, port: p, key: '', send: true, in: '', relay: '', pass: '', pals: [], idle: 0 }; a.hub.api.setSettings(s)
    const t = structuredClone(b.hub.set); t.udpIn = t.wsjt.on = t.wsjt.rigctl = false; t.far.port = p; t.far.key = a.hub.set.host.key; t.far.mic = 'mymic'; useFar(t); b.hub.api.setSettings(t)
    await wait(() => b.hub.far?.up); await b.close(); await a.close()
    b = await up(d2); await nap(700); a = await up(dir); open.push(() => a.close(), () => b.close())
    await wait(() => b.hub.far?.up && b.hub.rigs[0]?.s.connected, 9000); expect(b.hub.set.far.mic).toBe('mymic'); expect(b.hub.far!.s.send).toBe(true)
  }, 20000)
})

describe('sound over an uneven link', () => {
  const run = (file: string, mins: number) => {
    let P: any
    new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', fs.readFileSync(file, 'utf8'))(class { port = { postMessage: (m: unknown) => { last = m }, onmessage: null as any } }, (_n: string, c: unknown) => { P = c }, 48000)
    let last: any, stuck = 0
    const p = new P({}), late: number[] = [], out = [[new Float32Array(128)]], x = new Float32Array(960).fill(0.1)
    // blocks every 20 ms, held up now and then like a tunnel does, in order
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    for (let i = 0; i < mins * 3000; i++) { if (rnd() < 1 / 1700) stuck = i * 20 + 110 + rnd() * 90; late.push(Math.max(i * 20 + rnd() * 25, stuck, late[i - 1] ?? 0)) }
    for (let n = 0, i = 0; n * 128 / 48 < mins * 60000; n++) { while (i < late.length && late[i] <= n * 128 / 48) { p.port.onmessage({ data: x }); i++ } p.process([], out) }
    return last
  }
  it('has few holes and stays close to live', () => {
    const r = run('src/ui/public/far.js', 10)
    expect(r.gaps).toBeLessThan(5); expect(r.need).toBeLessThan(260)
  })
})
