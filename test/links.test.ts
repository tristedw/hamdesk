// Printer port, MMTTY and the link to another logger, against stand-ins.
import dgram from 'node:dgram'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { blankLog, parseAdif } from '../src/core/exports.ts'
import { keyerCfg } from '../src/core/settings.ts'
import type { Qso } from '../src/core/types.ts'
import { serve } from '../src/server/http.ts'
import { Lpt, LptKeyer } from '../src/server/lpt.ts'
import { Mmtty } from '../src/server/mmtty.ts'

const open: (() => unknown)[] = []
afterEach(async () => { for (const f of open.splice(0).reverse()) await f() })
const nap = (ms: number) => new Promise(r => setTimeout(r, ms))
const until = async (f: () => unknown, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return; await nap(10) } throw new Error('timed out: ' + f) }
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hl-'))

describe.skipIf(process.platform === 'win32')('printer port', () => {
  const port = async () => {
    const f = path.join(tmp(), 'lpt'); fs.writeFileSync(f, '')
    const l = new Lpt({ on: true, port: f, dll: '', foot: false }); open.push(() => l.close()); await until(() => l.up)
    const read = () => fs.readFileSync(f, 'utf8').trim().split('\n').map(x => x.split(' ')).map(([t, k, v]) => ({ t: +t / 1000, k, v: +v }))
    return { l, read }
  }
  const pins = (v: number) => ({ cw: !(v & 8), ptt: !!(v & 4), r2: !(v & 2) })
  it('keys CW on pin 17 with PTT on pin 16', async () => {
    const { l, read } = await port(), k = new LptKeyer({ ...keyerCfg(1), kind: 'lpt', lead: 30, tail: 20 }, () => l)
    k.speed(25)
    expect(await k.send('AN')).toBe(true); await nap(80)
    const c = read().filter(x => x.k === 'c').map(x => ({ t: x.t, ...pins(x.v) })), i = c.findIndex(x => x.ptt), t0 = c[i].t
    const on = c.slice(i).filter((x, j, a) => j && x.cw !== a[j - 1].cw), u = 48
    const want = [30, 30 + u, 30 + 2 * u, 30 + 5 * u, 30 + 8 * u, 30 + 11 * u, 30 + 12 * u, 30 + 13 * u]
    expect(on.length).toBe(8)
    on.forEach((x, j) => expect(Math.abs(x.t - t0 - want[j])).toBeLessThan(12))
    expect(pins(read().filter(x => x.k === 'c').at(-1)!.v)).toEqual({ cw: false, ptt: false, r2: false })
  })
  it('stops at once', async () => {
    const { l, read } = await port(), k = new LptKeyer({ ...keyerCfg(1), kind: 'lpt' }, () => l)
    const p = k.send('CQ CQ CQ CQ CQ CQ'); await nap(300); k.stop(); await nap(60); const n = read().length; await nap(400)
    expect(read().length).toBe(n); expect(pins(read().filter(x => x.k === 'c').at(-1)!.v)).toEqual({ cw: false, ptt: false, r2: false }); void p
  })
  it('sets radio, stereo and antenna pins', async () => {
    const { l, read } = await port()
    l.radio(2, true); l.antenna(5); await until(() => read().filter(x => x.k === 'd').at(-1)?.v === (1 | 64 | 8))
    expect(pins(read().filter(x => x.k === 'c').at(-1)!.v).r2).toBe(true)
  })
  it('says so when the port is not there', async () => { const l = new Lpt({ on: true, port: '/nope/x', dll: '', foot: false }); let e = ''; l.on('bad', t => { e = t }); await until(() => e); expect(e).toMatch(/could not open/) })
})

it('talks to MMTTY through the helper', async () => {
  const f = path.join(tmp(), 'h.mjs')
  fs.writeFileSync(f, `import rl from 'node:readline'
const o=s=>console.log(s); o('H 1'); for (const c of 'CQ K1ABC') o('C '+c.charCodeAt(0))
rl.createInterface({input:process.stdin}).on('line',l=>{ if(l[0]==='T'){o('P 1');for(const c of l.slice(2))o('C '+c.charCodeAt(0));setTimeout(()=>o('P 0'),50)} if(l[0]==='Q')process.exit() })`)
  const m = new Mmtty('x', '', [process.execPath, [f]]); open.push(() => m.close())
  let rx = ''; const tx: boolean[] = []; m.on('rx', t => { rx += t }); m.on('tx', t => tx.push(t))
  await until(() => rx.includes('K1ABC'))
  expect(await m.send('w1aw 599 05')).toBe(true); expect(tx).toEqual([true, false]); await nap(100); expect(rx).toBe('CQ K1ABC')
})

describe('link to another logger', () => {
  const free = () => new Promise<number>(r => { const s = dgram.createSocket('udp4'); s.bind(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)) }) })
  const start = async () => {
    const port = await free(), got: string[] = [], u = dgram.createSocket('udp4'); u.on('message', d => got.push(d.toString()))
    const to = await new Promise<number>(r => u.bind(0, '127.0.0.1', () => r(u.address().port))); open.push(() => u.close())
    const r = await serve({ dir: tmp(), ui: 'src/ui', data: 'data', version: '0' }); open.push(() => r.close())
    const s = structuredClone(r.hub.set); s.setupDone = true; s.station = { ...s.station, call: 'K1ABC', cqz: 5 }; s.bridge = { on: true, port, send: '127.0.0.1:' + to, all: false }; s.net.on = false; s.wsjt.on = false; s.udpIn = false
    r.hub.api.setSettings(s); const b = blankLog({ id: '', contest: 'CQWWCW', name: 'x' }); r.hub.api.newLog({ contest: 'CQWWCW', name: 'x', start: b.start, cat: b.cat, exS: '5', ops: '', soapbox: '' })
    await nap(100)
    const msg = (root: string, o: Record<string, unknown> = {}) => u.send(`<?xml version="1.0"?><${root}>${Object.entries({ app: 'OTHER', timestamp: '2026-11-28 12:00:05', mycall: 'K1ABC', band: '14', rxfreq: 1402510, txfreq: 1402510, operator: 'W1XX', mode: 'CW', call: 'DL1ABC', snt: '599', sntnr: 0, rcv: '599', rcvnr: 0, zone: 14, exchange1: '', isrunqso: 1, radionr: 1, StationName: 'RUN1', ID: 'f9ffac4fcd3e479ca86e137df1338531', IsClaimedQso: 1, ...o }).map(([k, v]) => `<${k}>${v}</${k}>`).join('')}</${root}>`, port, '127.0.0.1')
    const all = () => r.hub.store.qsos(r.hub.cur!.id).filter(q => !q.deleted)
    return { r, msg, all, got }
  }
  it('takes contacts, changes and deletes, and sends none of them back', async () => {
    const { r, msg, all, got } = await start()
    msg('contactinfo'); await until(() => all().length === 1)
    expect(all()[0]).toMatchObject({ call: 'DL1ABC', band: '20m', rx: 14025100, x: { zone: '14' }, op: 'W1XX', station: 'RUN1', run: true }); expect(r.hub.eng!.points).toBe(3)
    msg('contactinfo'); msg('contactreplace', { call: 'DL1ABD', oldcall: 'DL1ABC' }); await until(() => all()[0].call === 'DL1ABD'); expect(all().length).toBe(1)
    msg('contactdelete', { call: 'DL1ABD' }); await until(() => all().length === 0)
    expect(got).toEqual([])
  })
  it('hands over ours once and knows it when it comes back', async () => {
    const { r, msg, all, got } = await start(), ts = Date.parse('2026-11-28T13:00:00Z')
    const q: Qso = { id: 'a1', log: r.hub.cur!.id, ts, call: 'JA1XYZ', band: '15m', mode: 'CW', rx: 21012000, tx: 21012000, rstS: '599', rstR: '599', nrS: 1, exS: '5', x: { zone: '25' }, op: 'K1ABC', run: false, radio: 1, station: 'me', upd: Date.now() }
    r.hub.api.putQso(q); await until(() => got.length); const a = parseAdif(got[0])[0]
    expect(a).toMatchObject({ CALL: 'JA1XYZ', QSO_DATE: '20261128', TIME_ON: '130000', FREQ: '21.01200' })
    const back = { call: 'JA1XYZ', timestamp: '2026-11-28 13:00:00', band: '21', rxfreq: 2101200, txfreq: 2101200, zone: 25, ID: 'a'.repeat(32) }
    msg('contactinfo', back); await nap(150); expect(all().length).toBe(1)
    msg('contactreplace', { ...back, zone: 24 }); await until(() => all()[0].x.zone === '24'); expect(all()).toHaveLength(1); expect(got).toHaveLength(1)
  })
})
