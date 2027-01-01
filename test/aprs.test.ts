import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { AprsBook, aprsCfg, aprsFilter, aprsLogin, follows, parseAprs, readAt, readings, symOf, type AprsStn } from '../src/core/aprs.ts'
import { cover, fromPx, pxPerKm, toPx, zoomFor } from '../src/core/tiles.ts'
import { AprsDesk, type AprsWant } from '../src/server/aprs.ts'
import { Tiles } from '../src/server/tiles.ts'
import { serve } from '../src/server/http.ts'
import { FakeAprs, pos } from './fake/aprs.ts'

const open: (() => unknown)[] = []
afterEach(async () => { for (const f of open.splice(0).reverse()) await f() })
const wait = async (f: () => unknown, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return; await new Promise(r => setTimeout(r, 10)) } throw new Error('timed out waiting for ' + f) }
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-')); open.push(() => fs.rmSync(d, { recursive: true, force: true })); return d }
const P = (info: string, to = 'APRS') => parseAprs(`K1ABC-9>${to},WIDE1-1,qAR,K1XYZ:${info}`)

describe('packets', () => {
  it('plain positions', () => {
    const a = P('!4903.50N/07201.75W-Test /A=001234')!
    expect(a).toMatchObject({ name: 'K1ABC-9', sym: '/-', alt: 376, text: 'Test' }); expect(a.lat).toBeCloseTo(49.05833, 4); expect(a.lon).toBeCloseTo(-72.02917, 4)
    expect(P('@092345z4903.50N/07201.75W>088/036')).toMatchObject({ course: 88, speed: 66.7, sym: '/>' })
    expect(P('=4903.50S\\07201.75E#')).toMatchObject({ sym: '\\#' }); expect(P('=4903.50S\\07201.75E#')!.lat).toBeLessThan(0)
    expect(P('!49  .  N/072  .  W-')!.lat).toBeCloseTo(49.5, 4); expect(P('!4903.5 N/07201.7 W-')!.lat).toBeCloseTo(49.0592, 3)
  })
  it('squeezed positions', () => {
    const a = P('=/5L!!<*e7>7P[')!
    expect(a.lat).toBeCloseTo(49.5, 3); expect(a.lon).toBeCloseTo(-72.75, 3); expect(a).toMatchObject({ sym: '/>', course: 88, speed: 67.1 })
  })
  it('Mic-E', () => {
    const a = P('`(_fn"Oj/]"4T}In the jeep', 'S32U6T')!
    expect(a.lat).toBeCloseTo(33.42733, 4); expect(a.lon).toBeCloseTo(-12.129, 4); expect(a).toMatchObject({ course: 251, speed: 37, sym: '/j', alt: 61, text: 'In the jeep' })
    expect(P('`(_f', 'S32U6T')).toBeNull(); expect(P('`(_fn"Oj/', '!!!!!!')).toBeNull()
  })
  it('weather', () => {
    expect(P('!4903.50N/07201.75W_220/004g005t077r000p010P000h50b09900wRSW')).toMatchObject({ sym: '/_', wx: { dir: 220, wind: 6.4, gust: 8, temp: 25, rain24: 2.5, hum: 50, baro: 990 }, text: 'wRSW' })
    expect(P('!4903.50N/07201.75W_.../...g...t-05h00b.....')!.wx).toEqual({ temp: -20.6, hum: 100 })
    expect(P('_10090556c220s004g005t077')!.wx).toMatchObject({ dir: 220, wind: 6.4, temp: 25 })
  })
  it('objects come and go', () => {
    const b = new AprsBook(), t = Date.now()
    b.add(P(';LEADER   *092345z4903.50N/07201.75W>')!, t); expect(b.m.get('LEADER')).toMatchObject({ by: 'K1ABC-9' })
    expect(P(')AID #2!4903.50N/07201.75WA')).toMatchObject({ name: 'AID #2' })
    b.add(P(';LEADER   _092345z4903.50N/07201.75W>')!, t); expect(b.m.size).toBe(0)
  })
  it('telemetry with its names and sums', () => {
    const b = new AprsBook(), t = Date.now()
    for (const x of ['T#005,199,000,255,073,123,01101001', ':K1ABC-9  :PARM.Battery,Btemp,,,,Door,Sun', ':K1ABC-9  :UNIT.v,C,,,,open,up', ':K1ABC-9  :EQNS.0,0.0518,0,0,.53,-32,3,4.39,49,-32,3,18,1,2,3', ':K1ABC-9  :BITS.10110000,Hilltop site']) b.add(P(x)!, t)
    const r = readings(b.m.get('K1ABC-9')!)
    expect(r.title).toBe('Hilltop site'); expect(r.v.map(x => [x.name, x.text])).toEqual([['Battery', '10.31 v'], ['Btemp', '-32 C']]); expect(r.bits).toEqual([{ name: 'Door', on: false, label: 'open' }, { name: 'Sun', on: false, label: 'up' }])
    b.add(P('T#006,210,000,255,073,123,11101001')!, t + 1000); expect(readings(b.m.get('K1ABC-9')!).v[0].old).toHaveLength(2)
    expect(P('!4903.50N/07201.75W-Solar|!#!*"!|')).toMatchObject({ text: 'Solar', tlm: { seq: 2, v: [9, 91] } })
  })
  it('junk does no harm', () => {
    for (const x of ['', '# comment', 'nonsense', 'K1ABC>APRS:', 'K1ABC>APRS:!', 'K1ABC>APRS:!99', 'K1ABC>APRS:;', 'K1ABC>APRS:T#', 'K1ABC>APRS::K1XYZ    :hello{1', 'K1ABC>APRS:!9903.50N/07201.75W-', 'K1ABC>APRS:}}}', 'K1ABC>APRS:=/\x01\x02\x03\x04\x05\x06\x07\x08>   ']) expect(parseAprs(x)).toBeNull()
    for (let i = 0; i < 4000; i++) { const k = "!=/@`';)T:_>}"[i % 13], s = Array.from({ length: i % 60 }, () => String.fromCharCode(32 + Math.floor(Math.random() * 95))).join(''), p = P(k + s, 'S32U6T'); if (p?.lat !== undefined) { expect(Math.abs(p.lat)).toBeLessThanOrEqual(90.01); expect(Math.abs(p.lon!)).toBeLessThanOrEqual(180.01) } }
  })
  it('a late copy does not pull a car back', () => {
    const b = new AprsBook(), at = (la: number, t: number) => b.add(P('!' + pos(la, -72, '/>'))!, t)
    at(41, 0); at(41.01, 60000); at(41.02, 120000); at(41.01, 125000)
    expect(b.m.get('K1ABC-9')!.lat).toBeCloseTo(41.02, 3); expect(b.m.get('K1ABC-9')!.trail).toHaveLength(3)
  })
  it('small things', () => {
    expect(readAt('41.7146, -72.7271')).toEqual([41.7146, -72.7271]); expect(readAt('95, 3')).toBeNull(); expect(readAt('home')).toBeNull()
    expect(follows(['K1ABC*'], 'K1ABC-9')).toBe(true); expect(follows(['K1ABC'], 'K1ABC-9')).toBe(false)
    expect(aprsFilter([41.7146, -72.7271], 100, ['K1ABC*', 'bad call'])).toBe('r/41.7/-72.7/110 b/K1ABC*')
    expect(aprsLogin('VE3/K1ABC', 'x')).toMatch(/^K1ABC-[A-Z]\d$/); expect(aprsLogin('', 'x')).toBe('')
    expect(symOf('/>')).toEqual(['car', 'Car']); expect(symOf('D#')[0]).toBe('digi'); expect(symOf('')[0]).toBe('dot')
  })
})

describe('map squares', () => {
  it('there and back, and the right square', () => {
    const [x, y] = toPx(41.7146, -72.7271, 11), g = fromPx(x, y, 11)
    expect([Math.floor(x / 256), Math.floor(y / 256)]).toEqual([610, 762]); expect(g[0]).toBeCloseTo(41.7146, 6); expect(g[1]).toBeCloseTo(-72.7271, 6)
    const z = zoomFor(41.7, 50, 800, 600); expect(pxPerKm(41.7, z) * 100).toBeLessThanOrEqual(600); expect(pxPerKm(41.7, z + 1) * 100).toBeGreaterThan(600)
    const c = cover(41.7, 179.99, 5, 800, 600); expect(c.every(t => Tiles.ok(5, t.x, t.y))).toBe(true); expect(new Set(c.map(t => t.k)).size).toBe(c.length); expect(c.length).toBeGreaterThanOrEqual(12)
  })
  it('asks once, then only if it changed', async () => {
    const heads: http.IncomingHttpHeaders[] = []
    const s = http.createServer((q, r) => { heads.push(q.headers); if (q.headers['if-none-match'] === 'v1') r.writeHead(304, { 'Cache-Control': 'max-age=100' }).end(); else r.writeHead(200, { 'Content-Type': 'image/png', ETag: 'v1', 'Cache-Control': 'max-age=0' }).end('pic') })
    await new Promise<void>(f => s.listen(0, '127.0.0.1', f)); open.push(() => { s.closeAllConnections(); s.close() })
    const t = new Tiles(tmp(), () => `http://127.0.0.1:${(s.address() as AddressInfo).port}/{z}/{x}/{y}.png`)
    const [a, b] = await Promise.all([t.get(5, 9, 11), t.get(5, 9, 11)]); expect(String(a)).toBe('pic'); expect(b).toBe(a); expect(heads).toHaveLength(1)
    expect(heads[0]['user-agent']).toBe('HamDesk'); expect(heads[0].referer).toBeUndefined()
    expect(String(await t.get(5, 9, 11))).toBe('pic'); expect(heads).toHaveLength(2); await t.get(5, 9, 11); expect(heads).toHaveLength(2)
    expect(await t.get(5, 99, 1)).toBeNull(); expect(await t.get(22, 1, 1)).toBeNull()
  })
})

describe('the server', () => {
  const want = (port: number, o: Partial<AprsWant> = {}, c = {}): AprsWant => ({ c: { ...aprsCfg(), on: true, host: '127.0.0.1', port, ...c }, login: 'K1ABC-Q1', calls: ['K1ABC'], at: [41.7146, -72.7271], from: 'grid', version: '1', ...o })
  const desk = async (o = {}) => {
    const srv = new FakeAprs(); await srv.open(); open.push(() => srv.close())
    const seen = new Map<string, AprsStn>(), gone: string[] = [], f = path.join(tmp(), 'aprs.json'), d = new AprsDesk(f, { state: () => {}, add: (l, x) => { l.forEach(s => seen.set(s.name, s)); gone.push(...x); x.forEach(n => seen.delete(n)) } }, { quiet: 90000, flush: 20, ...o })
    open.push(() => d.close())
    return { srv, seen, gone, d, f }
  }
  it('only listens, and keeps what is near or followed', async () => {
    const { srv, seen, gone, d, f } = await desk()
    d.set(want(srv.port)); await wait(() => d.s.s === 'on'); expect(d.s).toMatchObject({ server: 'PRETEND', from: 'grid' })
    expect(srv.got).toEqual(['user K1ABC-Q1 pass -1 vers HamDesk 1 filter r/41.7/-72.7/110 b/K1ABC*'])
    srv.say(`K1NEAR-9>APRS:!${pos(41.8, -72.7)}`, `K1FAR>APRS:!${pos(45, -72.7)}`, `K1ABC-7>APRS:!${pos(45, -72.7)}`); await wait(() => seen.size === 2)
    expect([...seen.keys()].sort()).toEqual(['K1ABC-7', 'K1NEAR-9'])
    // drives out of the circle
    srv.say(`K1NEAR-9>APRS:!${pos(44, -72.7)}`); await wait(() => gone.includes('K1NEAR-9'))
    d.set(want(srv.port, {}, { range: 50, follow: ['N1XX-5'] })); await wait(() => srv.got.length === 2); expect(srv.got[1]).toBe('#filter r/41.7/-72.7/60 b/K1ABC*/N1XX-5'); expect(srv.socks.size).toBe(1)
    expect(srv.got.every(l => /^(user|#filter) /.test(l))).toBe(true)
    d.close(); expect(JSON.parse(fs.readFileSync(f, 'utf8'))).toHaveLength(1)
  })
  it('the beacon of the station moves the middle', async () => {
    const { srv, d } = await desk()
    d.set(want(srv.port, { at: null }, { call: 'K1ABC-10' })); await wait(() => d.s.s === 'on'); expect(d.s.at).toBeUndefined(); expect(srv.got[0]).toMatch(/filter b\/K1ABC\*\/K1ABC-10$/)
    srv.say(`K1ABC-10>APRS:!${pos(42.5, -71.5, '/_')}`); await wait(() => d.s.from === 'beacon'); expect(d.s.at![0]).toBeCloseTo(42.5, 3); await wait(() => srv.got.length === 2); expect(srv.got[1]).toContain('r/42.5/-71.5/110')
  })
  it('comes back after the line drops, and stops when turned off', async () => {
    const { srv, d } = await desk()
    d.set(want(srv.port)); await wait(() => d.s.s === 'on'); srv.socks.forEach(s => s.destroy()); await wait(() => d.s.s === 'wait'); await wait(() => d.s.s === 'on', 6000)
    d.set(want(srv.port, {}, { on: false })); expect(d.s.s).toBe('off'); await wait(() => !srv.socks.size)
  }, 10000)
  it('in the app: off until someone turns it on', async () => {
    const srv = new FakeAprs(); await srv.open(); open.push(() => srv.close())
    const r = await serve({ dir: tmp(), ui: 'src/ui', data: 'data', version: '1' }); open.push(() => r.close())
    const set = (aprs: object, station = {}) => r.hub.api.setSettings({ ...r.hub.set, udpIn: false, wsjt: { ...r.hub.set.wsjt, rigctl: false }, station: { ...r.hub.set.station, ...station }, aprs: { ...r.hub.set.aprs, host: '127.0.0.1', port: srv.port, ...aprs } })
    set({}, { call: 'K1ABC' }); await new Promise(f => setTimeout(f, 100)); expect(srv.got).toEqual([])
    set({ on: true }); expect(r.hub.api.aprs().s).toMatchObject({ s: 'no' }); expect(r.hub.api.aprs().s.why).toContain('grid')
    set({}, { grid: 'FN31pr' }); await wait(() => r.hub.api.aprs().s.s === 'on'); srv.say(`W1AW>APRS:!${pos(41.7146, -72.7271, '/-')}`); await wait(() => r.hub.api.aprs().list.length === 1)
  })
})
