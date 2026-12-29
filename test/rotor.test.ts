// Every rotor driver over a real serial port or socket. The Arduino one runs against the real firmware, built for this computer.
import { execFile, spawn, spawnSync } from 'node:child_process'
import dgram from 'node:dgram'
import http from 'node:http'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { RotorCfg } from '../src/core/settings.ts'
import { callArea, compass, pad3, turnBy } from '../src/core/rotor.ts'
import { RotorShare, makeRotor } from '../src/server/rotor/drivers.ts'
import { Still } from '../src/server/rotor/still.ts'
import type { Rotor } from '../src/server/rotor/base.ts'
import { FakeRotor, type FakeKind } from './fake/rotors.ts'
import { canWire, until, wire } from './fake/wire.ts'

const has = (b: string) => spawnSync('which', [b]).status === 0
const cfg = (o: Partial<RotorCfg>): RotorCfg => ({ id: 'r', name: 'Tower', kind: 'sim', bands: [], host: '127.0.0.1', tcpPort: 0, offset: 0, port: { path: '', baud: 9600 }, ...o })
const kids: { kill(): unknown }[] = []
afterAll(() => { for (const p of kids) p.kill() })
const near = (a: number, b: number, by: number) => Math.abs(turnBy(a, b)) <= by
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

it('holds the heading still when parked and follows a turn', () => {
  const n = [0, 1, -1, 1, 0, -1, 0, 1, 1, -1, 0, -1], s = new Still(), seen = new Set<number>()
  let t = 0
  for (let i = 0; i < 400; i++) seen.add(Math.round(s.next(120 + n[i % n.length], 0, t += 200)))
  expect([...seen]).toEqual([120])
  // a turn is never far behind and never steps back
  let was = 120
  for (let i = 1; i <= 60; i++) { const v = s.next(120 + i * 1.2 + n[i % n.length], 1, t += 200); expect(v).toBeGreaterThanOrEqual(was); expect(near(v, 120 + i * 1.2, 1.1)).toBe(true); was = v }
  for (let i = 0; i < 30; i++) was = s.next(191 + n[i % n.length], 0, t += 200)
  expect(near(was, 191, 0.9)).toBe(true)
  // moved by hand, then a slow drift
  s.next(210, 0, t += 200); expect(s.next(210, 0, t += 200)).toBe(210)
  for (let i = 0; i < 60; i++) was = s.next(212 + n[i % n.length], 0, t += 200)
  expect(near(was, 212, 1)).toBe(true)
})

it('angles and call areas', () => {
  expect([turnBy(350, 10), turnBy(10, 350), pad3(359.7), pad3(-10), compass(200)]).toEqual([20, -20, '000', '350', 'SSW'])
  expect(callArea('VE7AAA', 'Canada')?.name).toBe('British Columbia'); expect(callArea('W1AW/6', 'United States')?.name).toBe('California'); expect(callArea('VY1AA', 'Canada')?.name).toBe('Yukon'); expect(callArea('JA1ABC', 'Japan')).toBeNull()
})

describe.skipIf(!canWire)('rotors on a port', () => {
  for (const [kind, fake] of [['gs232', 'gs232a'], ['gs232', 'gs232b'], ['dcu1', 'dcu1'], ['spid1', 'spid1'], ['spid2', 'spid2'], ['prosistel', 'prosistel'], ['rc2800', 'rc2800'], ['easycomm', 'easycomm']] as [RotorCfg['kind'], FakeKind][]) it.concurrent(fake, async () => {
    const g = new FakeRotor(fake), w = await wire(d => g.feed(d)), r = makeRotor(cfg({ kind, offset: 10, port: { path: w.path, baud: 9600 } }))!
    expect(await until(() => r.az === 80, 6000)).toBe(true)
    r.turn(120); expect(await until(() => g.to === 130)).toBe(true)
    expect(await until(() => r.s.st === 'cw', 5000)).toBe(true); expect(r.s.tgt).toBe(120)
    expect(await until(() => r.s.msg === 'On target', 9000)).toBe(true); expect(r.az).toBe(120); expect([r.s.st, r.s.tgt]).toEqual(['idle', -1])
    if (fake === 'spid2') expect(g.el).toBeCloseTo(12, 0)
    r.turn(300); await until(() => g.to === 310); await until(() => r.s.st === 'ccw' || r.s.st === 'cw', 5000)
    r.stop(); expect(await until(() => g.stops > 0)).toBe(true); expect(near(g.az, 310, 5)).toBe(false); expect(r.s.tgt).toBe(-1)
    r.close(); await sleep(60); await w.close()
  }, 40000)

  it.concurrent('says so when it jams or goes quiet, and will not turn while offline', async () => {
    const g = new FakeRotor('gs232a'), w = await wire(d => (g.stuck && g.jog === 9 ? [] : g.feed(d))), r = makeRotor(cfg({ kind: 'gs232', port: { path: w.path, baud: 9600 } }))!
    expect(() => r.turn(10)).toThrow('not connected')
    await until(() => r.s.online, 6000); g.stuck = true; r.turn(200)
    expect(await until(() => r.s.fault, 14000)).toBe(true); expect(r.s.msg).toBe('Stopped at 90, wanted 200')
    g.jog = 9; expect(await until(() => !r.s.online, 10000)).toBe(true); expect(r.s.msg).toBe('Not answering')
    r.close(); await w.close()
  }, 40000)

  it.concurrent('stops by itself when nobody holds the button any more', async () => {
    const g = new FakeRotor('gs232a'), w = await wire(d => g.feed(d)), r = makeRotor(cfg({ kind: 'gs232', port: { path: w.path, baud: 9600 } }))!
    await until(() => r.s.online, 6000)
    r.jog(1); await sleep(900); r.jog(1); await sleep(900); expect(g.jog).toBe(1); expect(g.stops).toBe(0)
    expect(await until(() => g.jog === 0, 2500)).toBe(true); expect(g.stops).toBe(1)
    r.jog(-1); await until(() => g.jog === -1); r.close(); expect(await until(() => g.jog === 0, 1000)).toBe(true)
    await sleep(100); await w.close()
  }, 20000)

  // Hamlib is the judge here: it has to be able to run our pretend boxes, or they prove nothing
  describe.skipIf(!has('rotctl'))('pretend boxes pass with Hamlib', () => {
    for (const [fake, model] of [['gs232b', 603], ['spid1', 902], ['spid2', 901], ['prosistel', 1701], ['rc2800', 1001], ['easycomm', 202]] as [FakeKind, number][]) it.concurrent(fake, async () => {
      const g = new FakeRotor(fake), w = await wire(d => g.feed(d))
      const run = (...a: string[]) => new Promise<string>(ok => execFile('rotctl', ['-m', String(model), '-r', w.path, ...a], { timeout: 12000 }, (e, o, x) => ok(o + (e ? x : ''))))
      expect(parseFloat(await run('p'))).toBeCloseTo(90, 0)
      await run('P', '150', '0'); expect(await until(() => g.to === 150)).toBe(true)
      await w.close()
    }, 40000)
  })

  describe.skipIf(!has('g++'))('Arduino controller, real firmware', () => {
    const dir = mkdtempSync(join(tmpdir(), 'uno-')), bin = join(dir, 'uno'), src = join(import.meta.dirname, 'fake/uno')
    const boot = async (fast: number) => {
      if (!existsSync(bin)) { const b = spawnSync('g++', ['-std=c++17', '-O1', '-w', '-I' + src, '-o', bin, join(src, 'host.cpp')]); if (b.status) throw new Error(String(b.stderr)) }
      const app = join(dir, 'a' + fast), gear = join(dir, 'g' + fast), s = spawn('socat', [`pty,raw,echo=0,link=${app}`, `pty,raw,echo=0,link=${gear}`], { stdio: 'ignore' }); kids.push(s)
      await until(() => existsSync(app) && existsSync(gear))
      const u = spawn(bin, [gear, String(fast)], { stdio: 'ignore' }); kids.push(u)
      const r = makeRotor(cfg({ kind: 'own', port: { path: app, baud: 115200 } }))!
      kids.push({ kill: () => r.close() })
      let tru = NaN
      const raw = r as unknown as { l: { write(s: string): void; on(k: 'data', f: (d: Buffer) => void): void } }
      raw.l.on('data', d => { const m = d.toString().match(/true ([\d.]+)/); if (m) tru = +m[1] })
      return { r, poke: (c: string) => raw.l.write(c), real: async () => { tru = NaN; raw.l.write('~'); await until(() => !Number.isNaN(tru)); return tru } }
    }
    it('calibrates, turns, tunes itself, learns and keeps settings', async () => {
      const { r, real, poke } = await boot(20), seen = new Set<number>(), jams: string[] = []
      r.on('state', s => { if (s.ph) seen.add(s.ph) }); r.on('log', l => jams.push(l.m))
      expect(await until(() => r.s.online && r.s.mem, 6000)).toBe(true)
      expect([r.s.mem!.fw, r.s.mem!.range, r.s.cal]).toEqual(['1.1', 450, false])
      r.turn(90); expect(await until(() => r.s.msg === 'not calibrated')).toBe(true)
      r.act({ t: 'cal' }); expect(await until(() => jams.includes('cal done'), 60000)).toBe(true)
      expect(seen.size).toBeGreaterThan(5); expect(await until(() => r.s.mem!.pts.length >= 11, 6000)).toBe(true); expect(r.s.cal).toBe(true)
      expect(Math.abs(r.s.mem!.runoff - 7)).toBeLessThanOrEqual(3)
      for (const d of [300, 45, 200]) { r.turn(d); expect(await until(() => r.s.st !== 'idle')).toBe(true); expect(await until(() => r.s.msg === 'on target' && r.s.st === 'idle', 20000)).toBe(true); await sleep(400); expect(near(await real(), d, 4), `true ${await real()} for ${d}`).toBe(true); expect(near(r.az, d, 3)).toBe(true) }
      // 45 can be reached twice on a 450 degree rotor, it takes the near one
      r.turn(40); await until(() => (r.s.rawTgt ?? 0) > 0); expect([40, 400]).toContain(Math.round(r.s.rawTgt!)); r.stop(); expect(await until(() => r.s.st === 'idle' && r.s.msg === 'stopped')).toBe(true)
      await sleep(300); r.act({ t: 'learn', deg: r.az }); expect(await until(() => r.s.mem!.pts.some(p => p[2] === 1))).toBe(true)
      const n = r.s.mem!.pts.length; r.act({ t: 'drop', i: r.s.mem!.pts.findIndex(p => p[2] === 1) }); expect(await until(() => r.s.mem!.pts.length === n - 1)).toBe(true)
      r.act({ t: 'set', key: 'LEADCW', v: 2.5 }); r.act({ t: 'set', key: 'MARGIN', v: 3 }); expect(await until(() => r.s.mem!.leadcw === 2.5 && r.s.mem!.margin === 3)).toBe(true)
      expect(() => r.act({ t: 'set', key: 'MARGIN', v: 90 })).toThrow('0 to 30'); expect(() => r.act({ t: 'set', key: 'X', v: 1 })).toThrow()
      r.jog(1); expect(await until(() => r.s.st === 'cw')).toBe(true); r.stop(); await until(() => r.s.st === 'idle')
      poke('!'); r.turn(300); expect(await until(() => r.s.fault, 8000)).toBe(true); expect(jams).toContain('Fault: stalled')
      r.close()
    }, 120000)
  })
})

it('practice rotor calibrates like the real one', async () => {
  const { SimUno } = await import('../src/server/rotor/sim.ts')
  let last: { az: number; msg: string } = { az: 0, msg: '' }, mem: { pts: number[][]; runoff: number } | undefined
  const u = new SimUno(t => { for (const l of t.trim().split('\r\n')) { const j = JSON.parse(l); if (j.t === 's') last = j; if (j.t === 'c') mem = j } }, 0)
  u.feed('CAL\r'); u.tick(400000); u.feed('?S\r?\r'); expect(last.msg).toBe('cal done'); expect(mem!.pts.length).toBe(11); expect(Math.abs(mem!.runoff - 7)).toBeLessThanOrEqual(3)
  for (const d of [300, 45, 200]) { u.feed(`M${pad3(d)}\r`); u.tick(90000); u.feed('?\r'); expect(near(last.az, d, 2)).toBe(true); expect(near(u.pos, d, 4)).toBe(true) }
})

it('goes through rotor-server', async () => {
  const cmds: string[] = []; let online = true
  const s = http.createServer((q, a) => {
    const u = new URL(q.url!, 'http://x')
    if (u.pathname === '/api/cmd') { cmds.push(u.searchParams.get('c')!); a.end('{"ok":true}'); return }
    a.end(JSON.stringify({ online, port: 'COM3', name: 'rotor', s: { t: 's', az: 123.4, raw: 123.4, adc: 300, st: 'cw', mode: 1, tgt: 200, cal: 1, ph: 0, fault: 0, err: 0.4, msg: 'turning', up: 9 }, c: { t: 'c', fw: '1.1', range: 450, start: 0, leadcw: 1, leadccw: 1, runoff: 9, stall: 3000, maxrun: 120, dirdly: 1500, margin: 1, db: 1, ovl: 0, avg: 16, tune: 1, filt: 16, pts: [] }, log: [] }))
  })
  await new Promise<void>(f => s.listen(0, '127.0.0.1', f))
  const r = makeRotor(cfg({ kind: 'ownweb', tcpPort: (s.address() as { port: number }).port }))!
  expect(await until(() => r.s.online && r.s.tgt === 200)).toBe(true); expect([r.az, r.s.st, r.s.mem?.range]).toEqual([123, 'cw', 450])
  r.turn(77); r.act({ t: 'set', key: 'DB', v: 1.5 }); r.stop(); await until(() => cmds.length === 3); expect(cmds.sort()).toEqual(['M077', 'S', 'X DB 15'])
  online = false; expect(await until(() => !r.s.online)).toBe(true); r.close(); s.close()
})

it('takes turns from other programs and sends the heading back', async () => {
  const heard: string[] = [], ear = dgram.createSocket('udp4'); ear.on('message', d => heard.push(d.toString())); await new Promise<void>(f => ear.bind(0, '127.0.0.1', f))
  const r = makeRotor(cfg({ kind: 'sim' }))!, l: Rotor[] = [r]; await until(() => r.s.online)
  const sh = new RotorShare(14040, `127.0.0.1:${ear.address().port}`, () => l, e => { throw new Error(e) }), say = (x: string) => ear.send(x, 14040, '127.0.0.1')
  expect(await until(() => heard.some(h => /^Tower @ \d+$/.test(h)))).toBe(true)
  say('<cmd><rotor>Tower</rotor><goazi>210.0</goazi><offset>10.0</offset><bidirectional>0</bidirectional><freqband>14.0</freqband></cmd>')
  expect(await until(() => r.s.st === 'cw' && Math.abs(r.s.tgt - 200) < 1)).toBe(true)
  say('<cmd><stop><rotor>Tower</rotor><freqband>14.0</freqband></stop></cmd>'); expect(await until(() => r.s.msg === 'stopped')).toBe(true)
  sh.close(); r.close(); ear.close()
})
it('hears the heading from another rotor program', async () => {
  const got: string[] = [], far = dgram.createSocket('udp4'); far.on('message', d => got.push(d.toString())); await new Promise<void>(f => far.bind(0, '127.0.0.1', f))
  const r = makeRotor(cfg({ kind: 'pst', tcpPort: far.address().port }))!
  await sleep(100); r.turn(75); expect(await until(() => got.some(x => x.includes('<goazi>75.0')))).toBe(true); expect(r.az).toBe(75)
  far.send('Tower @ 1234', 13010, '127.0.0.1'); expect(await until(() => r.az === 123)).toBe(true)
  r.close(); far.close()
})
it.skipIf(!has('rotctld'))('through the real rotctld', async () => {
  const p = spawn('rotctld', ['-m', '1', '-t', '14533'], { stdio: 'ignore' }); kids.push(p)
  const r = makeRotor(cfg({ kind: 'rotctld', tcpPort: 14533 }))!
  expect(await until(() => r.az >= 0, 9000)).toBe(true); r.turn(45); expect(await until(() => r.az === 45 && r.s.msg === 'On target', 25000)).toBe(true)
  r.jog(1); await until(() => r.s.st === 'cw', 5000); r.close(); p.kill()
}, 40000)
