import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import WebSocket from 'ws'
import { serve } from '../src/server/http.ts'
import { Iambic } from '../src/core/iambic.ts'
import { keyerCfg, rigCfg, type Settings } from '../src/core/settings.ts'
import { readCode, readLink, useFar, type Crowd, type El, type Snap } from '../src/core/station.ts'
import { Link } from '../src/phone/link.ts'
import type { LineKeyer } from '../src/server/keyer.ts'
import { canWire, wire } from './fake/wire.ts'
import { relay } from './fake/relay.ts'

const open: (() => unknown)[] = []
afterEach(async () => { vi.useRealTimers(); for (const f of open.splice(0).reverse()) await f() })
const nap = (ms: number) => new Promise(r => setTimeout(r, ms))
const wait = async (f: () => unknown, ms = 6000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return; await nap(10) } throw new Error('timed out waiting for ' + f) }
const PASS = 'test-relay-pass-0123456789'
let port = 33000 + Math.floor(Math.random() * 12000)
const start = async (o: (s: Settings) => void) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-')), r = await serve({ dir, ui: 'src/ui', data: 'data', version: '0.0.1' }), h = r.hub, seen: [string, Record<string, unknown>][] = [], emit = h.emit
  open.push(async () => { await r.close(); fs.rmSync(dir, { recursive: true, force: true }) })
  h.emit = ((k: string, v: never) => { seen.push([k, v]); emit(k as never, v) }) as never
  const s = structuredClone(h.set); s.udpIn = false; s.wsjt.on = false; s.wsjt.rigctl = false; o(s); h.api.setSettings(s)
  return { h, rig: () => h.rigs[0]!, last: (k: string) => seen.filter(x => x[0] === k).at(-1)?.[1] }
}
const station = async (o: (s: Settings) => void = () => {}) => {
  const r = await relay(++port, PASS); open.push(() => r.close())
  const s = await start(s => { s.station.call = 'VE7TXK'; s.station.grid = 'CN89'; s.rigs[0] = { ...rigCfg(1), kind: 'sim', name: 'Practice', model: 'Practice' }; s.rotors = [{ id: 'rx', name: 'Tower', kind: 'sim', bands: ['20m'], host: '', tcpPort: 0, port: { path: '', baud: 9600 }, offset: 0 }]; s.host = { on: true, port: ++port, key: '', send: true, in: '', relay: r.at, pass: PASS, pals: [], idle: 0 }; o(s) })
  await wait(() => (s.last('host') as { relay?: { page?: boolean } })?.relay?.page)
  const add = async (name: string) => { const p = (await s.h.api.pals({ do: 'phone', name })).list.at(-1)!, x = await s.h.api.pals({ do: 'code', id: p.id }); return { id: p.id, link: x.link!, code: x.code! } }
  return { ...s, at: r.at, r, add }
}
const phone = (link: string, o: { deaf?: boolean; origin?: string } = {}) => {
  const c = readLink(new URL(link).hash)!, x = { st: [] as { s: string; why?: string }[], snap: null as Snap | null, crowd: undefined as Crowd | undefined, ev: [] as [string, { nr?: number; on?: boolean }][], say: [] as string[], halt: [] as string[], rx: 0, socks: [] as WebSocket[] }
  const l = new Link({ url: `${new URL(link).origin.replace('http', 'ws')}/phone/ws`, ...c, me: 'p1', version: 'phone', deaf: () => o.deaf ?? false, make: (u, p) => { const w = new WebSocket(u, p, { origin: o.origin ?? new URL(link).origin }); x.socks.push(w); w.on('error', () => {}); return w as never } },
    { state: s => x.st.push(s), snap: s => { x.snap = s }, crowd: c => { x.crowd = c }, ev: (k, v) => x.ev.push([k, v as never]), say: w => x.say.push(w), halt: w => x.halt.push(w), rx: () => { x.rx++ }, ms: () => {} })
  open.push(() => l.close())
  return Object.assign(x, { l })
}
const sound = Buffer.concat([Buffer.from([1, 0]), Buffer.alloc(640, 7)])

describe('touch keyer', () => {
  const run = (o: (k: Iambic, at: (ms: number, f: () => void) => void) => void, wpm = 24) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    const out: [El, number][] = [], k = new Iambic({ now: () => performance.now(), after: (ms, f) => { const t = setTimeout(f, ms); return () => clearTimeout(t) }, el: (e, at) => out.push([e, at]) }); k.wpm = wpm
    o(k, (ms, f) => { setTimeout(f, ms) }); vi.advanceTimersByTime(5000)
    return { t: out.map(x => (x[0].dah ? '-' : '.')).join(''), out }
  }
  it('sends one for a tap, and a run while held', () => {
    expect(run((k, at) => { k.press('dit'); at(5, () => k.release('dit')) }).t).toBe('.')
    const r = run((k, at) => { k.press('dit'); at(220, () => k.release('dit')) }); expect(r.t).toBe('...'); expect(r.out.slice(1).map(x => x[0].gap)).toEqual([50, 50]); expect(r.out[2][1] - r.out[1][1]).toBe(100)
  })
  it('alternates on a squeeze, and B adds one more', () => {
    const c = (b: boolean) => run((k, at) => { k.b = b; k.press('dah'); at(10, () => k.press('dit')); at(320, () => { k.release('dit'); k.release('dah') }) }).t
    expect(c(false)).toBe('-.-'); expect(c(true)).toBe('-.-.')
  })
  it('remembers a tap made during another element, and stops when cleared', () => {
    expect(run((k, at) => { k.press('dah'); at(20, () => k.release('dah')); at(60, () => k.press('dit')); at(70, () => k.release('dit')) }).t).toBe('-.')
    expect(run((k, at) => { k.press('dah'); at(20, () => k.clear()) }).t).toBe('-')
  })
  it('tells the pause before a letter', () => { const r = run((k, at) => { k.press('dit'); at(5, () => k.release('dit')); at(400, () => k.press('dah')); at(410, () => k.release('dah')) }); expect(r.out[1][0]).toMatchObject({ dah: true, gap: 350 }) })
})

describe('phone', () => {
  it('runs the radio and the rotor through the relay', async () => {
    const s = await station(), a = await s.add('My phone'), p = phone(a.link); await wait(() => p.l.up)
    expect(p.snap).toMatchObject({ call: 'VE7TXK', send: true, owner: false, boss: true, grid: 'CN89' }); expect(JSON.stringify(p.snap)).not.toContain(PASS); expect(p.snap!.pals).toBeUndefined()
    expect(s.last('host')).toMatchObject({ guest: 'My phone', pal: a.id })
    p.l.tell('freq', 1, 'A', 14025000); p.l.tell('mode', 1, 'CW'); await wait(() => s.rig().s.freqA === 14025000 && s.rig().s.mode === 'CW' && p.ev.some(x => x[0] === 'radio'))
    await wait(() => s.h.rotors.get('rx')!.s.online); await p.l.call('rotorAct', ['rx', { t: 'turn', deg: 40 }]); await wait(() => s.h.rotors.get('rx')!.s.tgt === 40); p.l.tell('rotorAct', 'rx', { t: 'stop' }); await wait(() => s.h.rotors.get('rx')!.s.tgt === -1)
    for (const c of ['pals', 'setSettings']) await expect(p.l.call(c, [{ do: 'list' }])).rejects.toThrow()
  })
  it('gets sound only when it wants it, and never the waterfall', async () => {
    const s = await station(), p = phone((await s.add('A')).link, { deaf: true }); await wait(() => p.l.up)
    for (let i = 0; i < 5; i++) s.h.sound(sound); s.h.emit('scope', { nr: 1, lo: 0, hi: 1, data: [1] }); await nap(200); expect(p.rx).toBe(0); expect(p.ev.some(x => x[0] === 'scope')).toBe(false)
    await p.l.call('sound', [true]); for (let i = 0; i < 5; i++) s.h.sound(sound); await wait(() => p.rx === 5); await p.l.call('sound', [false]); s.h.sound(sound); await nap(150); expect(p.rx).toBe(5)
  })
  it('sends CW, and stops when it is gone', async () => {
    const s = await station(), a = await s.add('A'), p = phone(a.link); await wait(() => p.l.up)
    p.l.tell('mode', 1, 'USB'); await wait(() => s.rig().s.mode === 'USB'); expect(await p.l.call('cw', [1, 'TEST', 24])).toMatchObject({ ok: false })
    p.l.tell('mode', 1, 'CW'); await wait(() => s.rig().s.mode === 'CW')
    expect(await p.l.call('cw', [1, 'E', 24], 0)).toMatchObject({ ok: true })
    void p.l.call('cw', [1, 'CQ CQ CQ CQ CQ CQ CQ CQ', 20], 0).catch(() => {}); await wait(() => s.last('tx')?.on); s.r.jam(); const t = Date.now(); await wait(() => !s.last('tx')!.on, 3000); expect(Date.now() - t).toBeLessThan(1600)
  }, 20000)
  it('can not send when the station or the list says no', async () => {
    const s = await station(x => { x.host.send = false }), a = await s.add('A'), p = phone(a.link); await wait(() => p.l.up); expect(p.snap!.send).toBe(false)
    p.l.tell('mode', 1, 'CW'); await wait(() => s.rig().s.mode === 'CW'); expect(await p.l.call('cw', [1, 'E', 24])).toMatchObject({ ok: false }); await expect(p.l.call('paddle', [1, { dah: false, gap: 0, wpm: 20 }, 250])).rejects.toThrow('only lets you listen')
    await s.h.api.setSettings({ ...structuredClone(s.h.set), host: { ...s.h.set.host, send: true } }); await wait(() => p.snap!.send)
    await s.h.api.pals({ do: 'may', id: a.id, may: 'listen' }); await wait(() => !p.snap!.send); await expect(p.l.call('tuneCw', [1, true])).rejects.toThrow('only lets you listen'); expect(s.last('tx')).toBeUndefined()
  })
  it('the owner takes control with it, a friend on a phone has to ask', async () => {
    const s = await station(), a = await s.add('My phone')
    const f = (await s.h.api.pals({ do: 'add', name: 'VE7ABC' })).list.at(-1)!, fc = await s.h.api.pals({ do: 'code', id: f.id }), c = readCode(fc.code!)!
    const m = await start(x => { x.far.port = 1; x.far.key = s.h.set.host.key; x.far.relay = s.at; x.far.pass = PASS; useFar(x) }); await wait(() => m.h.far?.up)
    const g = phone(fc.link!); expect(readLink(new URL(fc.link!).hash)).toEqual({ key: c.key, pass: c.pass }); await wait(() => g.l.up); expect(g.l.hands).toBe(false); expect(g.snap!.boss).toBeUndefined(); expect(g.snap!.grid).toBeUndefined()
    await expect(g.l.call('turn', [{ do: 'take' }])).rejects.toThrow('Ask for control'); await expect(g.l.call('freq', [1, 'A', 14200000])).rejects.toThrow('Ask for control')
    const p = phone(a.link); await wait(() => p.l.up); expect(p.l.hands).toBe(false); await p.l.call('turn', [{ do: 'take' }]); await wait(() => p.l.hands && !m.h.far!.hands)
    await wait(() => g.crowd?.op && g.crowd.list.find(x => x.id === g.crowd!.op)?.name === 'The owner')
    await m.h.api.farTurn({ do: 'take' }); await wait(() => !p.l.hands && m.h.far!.hands)
  }, 20000)
  it('is out at once when removed, and says so', async () => {
    const s = await station(), a = await s.add('Lost'), p = phone(a.link); await wait(() => p.l.up); await s.h.api.pals({ do: 'drop', id: a.id }); await wait(() => p.st.at(-1)?.s === 'no')
    const q = phone(a.link); await wait(() => q.st.at(-1)?.s === 'no'); expect(q.st.at(-1)!.why).toContain('does not work any more')
  })
  it('keeps trying when the station is away, and comes back', async () => {
    const s = await station(), a = await s.add('A'), set = (on: boolean) => s.h.api.setSettings({ ...structuredClone(s.h.set), host: { ...s.h.set.host, on } }); set(false); await nap(200)
    const p = phone(a.link); await wait(() => p.st.at(-1)?.why?.includes('not online')); set(true); await wait(() => p.l.up, 12000)
    p.socks.at(-1)!.terminate(); await wait(() => p.st.at(-1)?.s === 'wait'); await wait(() => p.l.up); expect(p.l.hands).toBe(true)
  }, 20000)
  it('the relay lets no other page in, and not with the owner\'s own pass', async () => {
    const s = await station(), a = await s.add('A'), c = readLink(new URL(a.link).hash)!
    const hit = (u: string, p: string[], origin?: string) => new Promise<number>(f => { const w = new WebSocket(`ws://${s.at}${u}`, p, origin ? { origin } : {}); w.on('unexpected-response', (_q, r) => { f(r.statusCode!); w.terminate() }); w.on('error', () => {}); w.on('close', n => f(n)) })
    expect(await hit('/phone/ws', ['hamdesk', c.pass], 'https://evil.example')).toBe(404); expect(await hit('/', ['hamdesk', c.pass], `http://${s.at}`)).toBe(404); expect(await hit('/phone/ws', ['hamdesk', c.pass])).toBe(404)
    expect(await hit('/phone/ws', ['hamdesk', PASS], `http://${s.at}`)).toBe(4403); expect(await hit('/phone/ws', ['hamdesk', 'x'.repeat(55)], `http://${s.at}`)).toBe(4403)
    expect((s.last('host') as { relay: { s: string } }).relay.s).toBe('on')
  })
  it.runIf(canWire)('keys the line from the paddles on the glass', async () => {
    const w = await wire(() => []); open.push(() => w.close())
    const s = await station(x => { x.keyers[0] = { ...keyerCfg(1), kind: 'line', line: 'DTR', pttLine: 'none', port: { path: w.path, baud: 9600 } } }), k = s.h.keyers[0] as LineKeyer; await wait(() => k.ok)
    const p = phone((await s.add('A')).link); await wait(() => p.l.up); p.l.tell('mode', 1, 'CW'); await wait(() => s.rig().s.mode === 'CW')
    const at: number[] = [], put = k.shift.bind(k); k.shift = (l: never, end: number) => { at.push(...(l as [number, { dtr?: boolean }][]).filter(x => x[1].dtr !== undefined).map(x => performance.now() + x[0])); return put(l, end) }
    const t = new Iambic({ now: () => performance.now(), after: (ms, f) => { const x = setTimeout(f, ms); return () => clearTimeout(x) }, el: e => p.l.tell('paddle', 1, e, 250) }); t.wpm = 20
    t.press('dah'); await nap(30); t.press('dit'); await nap(440); t.release('dit'); t.release('dah')
    await wait(() => s.last('tx')?.on); expect(s.last('tx')!.text).toBe('Paddle'); await wait(() => !s.last('tx')!.on)
    const d = at.slice(1).map((x, i) => Math.round(x - at[i])); expect(d.length).toBe(7)
    d.forEach((x, i) => expect(Math.abs(x - [180, 60, 60, 60, 180, 60, 60][i])).toBeLessThan(15)); expect(p.say).toEqual([])
  })
})
