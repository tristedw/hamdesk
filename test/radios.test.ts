// Drives every radio driver over a real serial port against a pretend radio.
import { describe, expect, it } from 'vitest'
import { RIGS, rigCfg } from '../src/core/settings.ts'
import { makeRig, type Rig } from '../src/server/rigs.ts'
import { OLD } from '../src/server/rigs-old.ts'
import { FAKES } from './fake/radios.ts'
import { canWire, until, wire } from './fake/wire.ts'

const noB = ['Yaesu FT-600', 'Yaesu FT-100', 'Yaesu FT-980', 'Yaesu FT-857', 'Yaesu FT-847', 'Alinco DX-77', 'Icom IC-7100', 'Icom IC-756PROIII', 'Icom IC-735', 'Icom IC-751A', 'Ten-Tec Omni VI']
const noSplit = ['Yaesu FT-847', 'Yaesu FT-980']
const noRtty = ['Yaesu FT-747GX', 'Yaesu FT-757GXII', 'Yaesu FT-890', 'Ten-Tec Jupiter', 'Ten-Tec Argonaut V', 'Ten-Tec Omni VII', 'Alinco DX-77', 'Yaesu FT-736R']
const noPtt = ['Yaesu FT-767GX', 'Yaesu FT-980', 'Alinco DX-77', 'Icom IC-735', 'Icom IC-751A', 'Ten-Tec Omni VI']
const near = (a: number, b: number) => Math.abs(a - b) <= 25

async function start(name: string) {
  const m = RIGS.find(r => r.name === name)!, gear = FAKES[name]()
  const w = await wire(d => gear.feed(d), { byteMs: m.baud! <= 4800 ? 11000 / m.baud! : 0 })
  const c = { ...rigCfg(1), kind: m.kind, model: name, poll: 60, civ: m.civ ?? 0x94 }
  c.port = { ...c.port, path: w.path, baud: m.baud!, stop: m.stop ?? 1 }
  const rig = makeRig(1, c, m.x)!
  return { rig, gear, stop: async () => { rig.close(); await w.close() } }
}

describe.skipIf(!canWire)('radios over a serial port', () => {
  it('has a pretend radio for every old Yaesu table', () => { for (const k of Object.keys(OLD)) if (k !== '757a') expect(Object.keys(FAKES).some(n => RIGS.find(r => r.name === n)?.x === k), k).toBe(true) })

  for (const name of Object.keys(FAKES)) it.concurrent(name, async () => {
    const { rig, gear, stop } = await start(name), g = gear.s, fail: string[] = [], quiet = name === 'Yaesu FT-736R', slow = 9000
    const ok = async (what: string, f: () => boolean) => { if (!(await until(f, slow))) fail.push(`${what} rig=${JSON.stringify(rig.s)} gear=${JSON.stringify(g)}`) }
    await ok('connects', () => rig.s.connected)
    if (!quiet) { await ok('reads A', () => near(rig.s.freqA, 14025000)); if (!noB.includes(name)) { g.B = 14041200; await ok('reads B', () => near(rig.s.freqB, 14041200)) } }
    rig.setFreq('A', 21025500); await ok('sets A', () => near(g.A, 21025500))
    if (!quiet) { g.A = 21031000; await ok('follows the knob', () => near(rig.s.freqA, 21031000)) }
    if (!['Yaesu FT-847', 'Yaesu FT-980', 'Yaesu FT-736R', 'Alinco DX-77'].includes(name)) { rig.setFreq('B', 7031200); await ok('sets B', () => near(g.B, 7031200)); await ok('stays on A', () => g.vfo === 'A' && near(g.A, 21031000)) }
    for (const m of ['USB', 'CW', 'LSB', ...(noRtty.includes(name) ? [] : ['RTTY'])]) {
      rig.setMode(m); await ok('sets ' + m, () => g.mode.A === m)
      if (!quiet) { rig.s.mode = '?'; await ok('reads ' + m, () => rig.s.mode === m) }
    }
    if (!noSplit.includes(name)) { rig.setSplit(true); await ok('split on', () => g.split); if (!quiet && !['Yaesu FT-600', 'Yaesu FT-757GXII', 'Yaesu FT-857', 'Icom IC-735', 'Icom IC-751A', 'Ten-Tec Omni VI'].includes(name)) { rig.s.split = false; await ok('reads split', () => rig.s.split) } rig.setSplit(false); await ok('split off', () => !g.split) }
    if (!noPtt.includes(name)) { rig.ptt(true); await ok('ptt on', () => g.ptt); if (!quiet && !name.includes('FT-1000MP') && !/FT-600|FT-747|FT-847|Jupiter|Argonaut|Omni VII/.test(name)) { rig.s.ptt = false; await ok('reads ptt', () => rig.s.ptt) } rig.ptt(false); await ok('ptt off', () => !g.ptt) }
    await stop()
    expect([...fail, ...gear.log]).toEqual([])
  }, 90000)

  for (const name of ['Icom IC-7300', 'Kenwood TS-590SG', 'Kenwood TS-890', 'Elecraft K3', 'Yaesu FTDX101', 'Yaesu FT-710', 'Ten-Tec Orion']) it.concurrent(name + ' sends CW', async () => {
    const { rig, gear, stop } = await start(name), long = 'CQ TEST CQ TEST DE W1AW W1AW TEST CQ TEST DE W1AW W1AW TEST'
    await until(() => rig.s.connected)
    expect(rig.hasCw).toBe(true)
    rig.cwSpeed(48)
    rig.cw(long)
    const flat = (s: string) => s.replace(/[| ]/g, '')
    expect(await until(() => flat(gear.s.sent) === flat(long), 40000), gear.s.sent).toBe(true)
    expect(Math.abs(gear.s.wpm - 48)).toBeLessThan(2)
    rig.cw(long + ' ' + long + ' ' + long); await until(() => flat(gear.s.sent).length > flat(long).length + 10); rig.cwStop()
    const L = gear.s.sent.length; await new Promise(r => setTimeout(r, 700))
    expect(gear.s.sent.length - L).toBeLessThan(60)
    await stop()
  }, 60000)

  for (const name of ['Icom IC-7300', 'Kenwood TS-590SG', 'Elecraft K3', 'Yaesu FTDX101']) it.concurrent(name + ' mutes and comes back', async () => {
    const { rig, gear, stop } = await start(name); await until(() => rig.s.connected)
    rig.hush(true); expect(await until(() => gear.s.af === '000')).toBe(true); expect(rig.quiet).toBe(true)
    rig.hush(); expect(await until(() => gear.s.af === '128')).toBe(true)
    await stop()
  }, 30000)

  it('says so when the port is open but nothing answers', async () => {
    const w = await wire(() => []), c = { ...rigCfg(1), kind: 'icom' as const, model: 'Icom IC-7300' }
    c.port = { ...c.port, path: w.path }
    const rig: Rig = makeRig(1, c)!
    expect(await until(() => rig.s.error?.includes('does not answer'), 9000)).toBe(true)
    expect(rig.s.connected).toBe(false)
    rig.close(); await w.close()
  }, 15000)
})
