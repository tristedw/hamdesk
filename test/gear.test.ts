// Keyers, rotors and SO2R boxes over a real serial port, against pretend gear.
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterAll, describe, expect, it } from 'vitest'
import { baudot } from '../src/core/modem.ts'
import { Fsk } from '../src/server/fsk.ts'
import { fskCfg, keyerCfg, rigCfg } from '../src/core/settings.ts'
import { Otrsp } from '../src/server/aux.ts'
import { Link } from '../src/server/link.ts'
import { LineKeyer, WinKeyer } from '../src/server/keyer.ts'
import { makeRig } from '../src/server/rigs.ts'
import { FakeOtrsp, FakeWinKeyer } from './fake/gear.ts'
import { canWire, until, wire } from './fake/wire.ts'

const kids: { kill(): unknown }[] = []
afterAll(() => { for (const p of kids) p.kill() })
const wk = async () => { const g = new FakeWinKeyer(), w = await wire(d => g.feed(d)); g.send = b => w.send(b); const c = keyerCfg(1), k = new WinKeyer({ ...c, kind: 'winkeyer', usePot: true, port: { ...c.port, path: w.path } }); await until(() => k.ok); return { g, k, stop: async () => { k.close(); await new Promise(r => setTimeout(r, 80)); await w.close() } } }

describe.skipIf(!canWire)('gear over a serial port', () => {
  it.concurrent('winkeyer opens, sends, says when it is done', async () => {
    const { g, k, stop } = await wk()
    expect(k.ok).toBe(true); expect(k.version).toBe(31)
    k.speed(45); await until(() => g.wpm === 45); expect(g.wpm).toBe(45)
    const t = Date.now()
    expect(await k.send('TEST W1AW')).toBe(true)
    expect(g.sent).toBe('TEST W1AW'); expect(Date.now() - t).toBeGreaterThan(1200)
    const both = await Promise.all([k.send('AB'), k.send('CD')]); expect(both).toEqual([true, true]); expect(g.sent).toBe('TEST W1AWAB CD')
    await stop()
  }, 20000)
  it.concurrent('winkeyer sends rtty', async () => {
    const { g, k, stop } = await wk()
    expect(await k.rtty('CQ TEST K1ABC', { baud: 45.45, reverse: false, usos: true, keyPin: false })).toBe(true)
    expect(g.sent).toBe('[CQ TEST K1ABC]'); expect(g.fskOn[0] & 0x80).toBe(0x80); await until(() => g.fsk[0] === 0); expect(g.fsk[0]).toBe(0)
    await stop()
  }, 20000)
  it.concurrent('fsk on the data pin puts out the right codes', async () => {
    const got: number[] = [], w = await wire(d => { got.push(...d); return [] })
    const f = new Fsk({ ...fskCfg(), kind: 'txd', port: { ...fskCfg().port, path: w.path } }, 45.45, () => null, () => null)
    await until(() => f.ok)
    expect(await f.send('RYRY 599', { baud: 45.45, reverse: false, usos: true })).toBe(true)
    expect(got.map(b => b & 31)).toEqual(baudot('RYRY 599')); f.close(); await new Promise(r => setTimeout(r, 80)); await w.close()
  }, 20000)
  it('fsk on a line keeps 45 baud timing', () => {
    for (const reverse of [false, true]) {
      const o = { baud: 45.45, reverse, usos: true }, p = Fsk.plan('CQ TEST K1ABC 599 001', { ...fskCfg(), kind: 'line', line: 'DTR', ptt: 'RTS' }, o), u = 1000 / 45.45
      const on = (t: number) => { let v = false; for (const [at, l] of p.list) if (at <= t && l.dtr !== undefined) v = l.dtr; return v }, mark = (t: number) => on(t) === reverse
      const out: number[] = []; let t = 50.01
      for (let k = 0; k < baudot('CQ TEST K1ABC 599 001').length; k++) { expect(mark(t + u / 2)).toBe(false); let b = 0; for (let i = 0; i < 5; i++) if (mark(t + (i + 1.5) * u)) b |= 1 << i; expect(mark(t + 6.7 * u)).toBe(true); out.push(b); t += 7.5 * u }
      expect(out).toEqual(baudot('CQ TEST K1ABC 599 001')); expect(p.list[0]).toEqual([0, { rts: true }]); expect(p.list.at(-1)![1]).toEqual({ rts: false })
    }
  })
  it.concurrent('winkeyer stops, hears the paddle and the speed knob', async () => {
    const { g, k, stop } = await wk()
    let broke = 0, wpm = 0
    k.onBreak = () => broke++; k.onSpeed = w => { wpm = w }
    const p = k.send('CQ CQ CQ CQ CQ'); await until(() => g.sent.length > 2); k.stop()
    expect(await p).toBe(false); await until(() => !g.busy); const n = g.sent.length; await new Promise(r => setTimeout(r, 300)); expect(g.sent.length).toBe(n)
    const q = k.send('CQ CQ CQ'); await until(() => g.busy); g.paddle(); expect(await q).toBe(false); expect(broke).toBe(1)
    g.pot(13); await until(() => wpm > 0); expect(wpm).toBe(k.cfg.potMin + 13)
    k.tune(true); await until(() => g.tune); expect(g.tune).toBe(true); k.tune(false); await until(() => !g.tune); expect(g.tune).toBe(false)
    await stop()
  }, 20000)
  it.concurrent('winkeyer never overflows on a long text', async () => {
    const { g, k, stop } = await wk(), long = 'THE QUICK BROWN FOX JUMPS OVER THE LAZY DOG '.repeat(5).trim()
    k.speed(99)
    expect(await k.send(long)).toBe(true); expect(g.over).toBe(false); expect(g.sent).toBe(long)
    await stop()
  }, 40000)

  it('speaks MK2R', async () => {
    let got = ''; const w = await wire(d => { got += d.toString('latin1'); return [] }), o = new Otrsp({ path: w.path, baud: 9600 }, true); kids.push({ kill: () => o.close() })
    await until(() => o.l.up); o.focus(2, 1, false); o.focus(2, 1, true); o.aux(1, 3)
    await until(() => got.includes('AS13')); expect(got).toBe('FT2\rFR1\rFT2\rFRS\rAS13\r')
  })
  it.concurrent('otrsp switches transmit, receive and aux', async () => {
    const g = new FakeOtrsp(), w = await wire(d => g.feed(d)), o = new Otrsp({ path: w.path, baud: 9600 })
    await until(() => o.l.up)
    o.focus(1, 1, false); o.focus(2, 1, true); await until(() => g.tx === 2 && g.rx === '1S'); expect([g.tx, g.rx]).toEqual([2, '1S'])
    o.focus(2, 1, true); o.cmd('AUX1' + 5); await until(() => g.aux['1'] === '5')
    expect(g.got).toEqual(['TX1', 'RX1', 'TX2', 'RX1S', 'AUX15'])
    o.close(); await w.close()
  })

  const ham = (b: string) => spawnSync('which', [b]).status === 0
  ;(ham('rigctld') ? it.concurrent : it.skip)('radio through the real rigctld', async () => {
    const p = spawn('rigctld', ['-m', '1', '-P', 'RIG', '-t', '14534'], { stdio: 'ignore' }); kids.push(p)
    const r = makeRig(1, { ...rigCfg(1), kind: 'hamlib', host: '127.0.0.1', tcpPort: 14534, poll: 50 })!
    expect(await until(() => r.s.connected, 9000)).toBe(true)
    r.setFreq('A', 21025500); r.s.freqA = 0; expect(await until(() => r.s.freqA === 21025500)).toBe(true)
    for (const m of ['USB', 'LSB', 'CW', 'RTTY']) { r.setMode(m); r.s.mode = '?'; expect(await until(() => r.s.mode === m), m).toBe(true) }
    r.setSplit(true); r.setFreq('B', 21030000); r.s.split = false; r.s.freqB = 0; expect(await until(() => r.s.split && r.s.freqB === 21030000)).toBe(true)
    r.ptt(true); r.s.ptt = false; expect(await until(() => r.s.ptt)).toBe(true); r.ptt(false); expect(await until(() => !r.s.ptt)).toBe(true)
    r.close(); p.kill()
  }, 30000)

  it('moving one line leaves the other alone', async () => {
    const w = await wire(() => []), c = keyerCfg(1), l = new Link({ serial: { ...c.port, path: w.path, dtr: 'off', rts: 'off' } }), seen: object[] = []
    await until(() => l.up)
    const sp = (l as unknown as { sp: { set: (o: object, f: () => void) => void } }).sp
    sp.set = (o, f) => { seen.push({ ...o }); setTimeout(f, 5) }
    l.line('DTR', true); await new Promise(r => setTimeout(r, 20))
    l.line('DTR', false); l.line('RTS', false); await new Promise(r => setTimeout(r, 30))
    expect(seen[0]).toEqual({ dtr: true, rts: false }); expect(seen.at(-1)).toEqual({ dtr: false, rts: false })
    l.close(); await w.close()
  })

  it('line keying keeps time while the main thread is busy', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hd-')), lib = join(dir, 'lib.cjs'), out = join(dir, 'out.txt')
    writeFileSync(lib, `const fs = require('fs'); exports.asyncSet = async (fd, o) => { fs.appendFileSync(${JSON.stringify(out)}, JSON.stringify(o) + '\\n') }`)
    const w = await wire(() => []), c = keyerCfg(1)
    const k = new LineKeyer({ ...c, kind: 'line', line: 'DTR', pttLine: 'RTS', lead: 20, tail: 10, port: { ...c.port, path: w.path } }, () => null, lib)
    await until(() => k.ok); k.speed(30)
    const p = k.send('PARIS')
    // a rescore of a big log looks like this
    for (let i = 0; i < 12; i++) { const t = Date.now(); while (Date.now() - t < 60); await new Promise(r => setTimeout(r, 5)) }
    expect(await p).toBe(true)
    const steps = readFileSync(out, 'utf8').trim().split('\n').map(x => JSON.parse(x) as { dtr?: boolean; rts?: boolean })
    expect(steps[0]).toEqual({ dtr: false, rts: true }); expect(steps.at(-1)).toEqual({ dtr: false, rts: false })
    // the driver sets both lines on every call, so ptt has to be in all of them
    expect(steps.slice(0, -1).every(x => x.rts === true && x.dtr !== undefined)).toBe(true)
    expect(steps.filter(x => x.dtr === true).length).toBe(14)
    // first dit, first dah of P at 30 wpm: 40 ms and 120 ms
    const at = k.seen
    expect(Math.abs(at[2] - at[1] - 40)).toBeLessThan(2); expect(Math.abs(at[4] - at[3] - 120)).toBeLessThan(2)
    const worst = Math.max(...at.slice(1, -1).map((x, i, a) => i ? Math.abs(((x - a[0]) / 40) - Math.round((x - a[0]) / 40)) * 40 : 0)); expect(worst).toBeLessThan(3)
    const q = k.send('CQ CQ CQ CQ'); await new Promise(r => setTimeout(r, 200)); k.stop(); expect(await q).toBe(false)
    expect(JSON.parse(readFileSync(out, 'utf8').trim().split('\n').at(-1)!)).toEqual({ dtr: false, rts: false })
    k.close(); await new Promise(r => setTimeout(r, 80)); await w.close()
  }, 20000)
})
