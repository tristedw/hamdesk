// Mode and filter by the part of the band, against a pretend FT-450D.
import { describe, expect, it } from 'vitest'
import { modeSpot, partOf, type AutoSet } from '../src/core/autoband.ts'
import { BANDS, bandOf } from '../src/core/bands.ts'
import { RIGS, defaults, rigCfg } from '../src/core/settings.ts'
import { AutoBand } from '../src/server/autoband.ts'
import { makeRig } from '../src/server/rigs.ts'
import { Fake450 } from './fake/ft450.ts'
import { canWire, until, wire } from './fake/wire.ts'

const m = (khz: number, ...a: [Record<string, never>?, ('CW' | 'PH' | 'DG')[]?, string?]) => partOf(khz * 1000, ...a)?.mode
const nap = (ms: number) => until(() => false, ms)

describe('parts of the band', () => {
  it('picks the mode', () => {
    expect([1810, 1900, 3520, 3590, 3750, 7020, 7050.6, 7150, 10110, 10145, 14030, 14090, 14200, 18080, 18130, 21030, 21300, 24900, 24960, 28030, 28400, 50150].map(k => m(k)))
      .toEqual(['CW', 'LSB', 'CW', 'PSK31', 'LSB', 'CW', 'PSK31', 'LSB', 'CW', 'PSK31', 'CW', 'PSK31', 'USB', 'CW', 'USB', 'CW', 'USB', 'CW', 'USB', 'CW', 'USB', 'USB'])
  })
  it('knows FT8, FT4, FM and 60 m', () => {
    expect([3573, 3575, 7074, 7047.5, 14074, 14080, 5357, 50313].map(k => m(k))).toEqual(['FT8', 'FT4', 'FT8', 'FT4', 'FT8', 'FT4', 'FT8', 'FT8'])
    expect([5330.5, 5346.5, 5352, 5371.5].map(k => m(k))).toEqual(['USB', 'USB', 'CW', 'USB'])
    expect([29600, 28500, 146520, 144200, 446000, 52525].map(k => m(k))).toEqual(['FM', 'USB', 'FM', 'USB', 'FM', 'FM'])
    expect(m(12000)).toBeUndefined()
  })
  it('stays inside what the contest allows', () => {
    expect([14074, 14150].map(k => m(k, {}, ['CW']))).toEqual(['CW', 'CW'])
    expect([7045, 14020].map(k => m(k, {}, ['PH']))).toEqual(['LSB', 'USB'])
    expect([14074, 14085, 14030].map(k => m(k, {}, ['DG'], 'RTTY'))).toEqual(['RTTY', 'RTTY', 'RTTY'])
    expect([14074, 14090].map(k => m(k, {}, ['CW', 'PH']))).toEqual(['CW', 'CW'])
    expect(m(14074, {}, ['CW', 'PH', 'DG'], 'RTTY')).toBe('FT8')
  })
})

describe('picking a mode by hand', () => {
  const go = (khz: number, mode: string, ...a: [number?, Record<string, { cw: number; dg: number }>?, ('CW' | 'PH' | 'DG')[]?, string?]) => { const f = modeSpot(khz * 1000, mode, ...a); return f && f / 1000 }
  it('goes to its part of the band', () => {
    expect([14200, 7150, 3750, 1900, 10145, 18130, 24950, 14074, 50150, 144200, 5371.5].map(k => go(k, 'CW'))).toEqual([14025, 7025, 3525, 1825, 10115, 18081.5, 24902.5, 14025, 50050, 144060, 5352.5])
    expect([14025, 14074, 18080, 21030, 28030, 50050, 146520, 5352].map(k => go(k, 'USB'))).toEqual([14183.5, 14183.5, 18129.5, 21250, 28700, 50150, 144200, 5360])
    expect([7025, 3525, 1820].map(k => go(k, 'LSB'))).toEqual([7140, 3733.5, 1896.5]); expect(go(14200, 'CWR')).toBe(14025)
  })
  it('stays put when it should', () => {
    expect([[14030, 'CW'], [14030, 'CWR'], [14250, 'USB'], [7150, 'LSB']].map(([k, m]) => go(k as number, m as string))).toEqual([null, null, null, null])
    expect([[14030, 'LSB'], [7030, 'USB'], [10110, 'USB'], [10110, 'LSB'], [12000, 'USB'], [14030, 'AM'], [14030, 'FM'], [14030, 'RTTY'], [5352, 'LSB']].map(([k, m]) => go(k as number, m as string))).toEqual(Array(9).fill(null))
  })
  it('goes back to the last spot, if it is still in that part', () => {
    expect(go(14025, 'USB', 14267000)).toBe(14267); expect(go(14025, 'USB', 14040000)).toBe(14183.5); expect(go(14025, 'USB', 7150000)).toBe(14183.5)
    expect(go(14025, 'USB', 14120000, { '20m': { cw: 14070000, dg: 14150000 } })).toBe(14216.5)
  })
  it('keeps to the contest', () => {
    expect(go(14100, 'CW', undefined, {}, ['CW'])).toBeNull(); expect(go(14025, 'USB', undefined, {}, ['CW'])).toBeNull()
  })
  it('has a spot for every band', () => {
    for (const b of BANDS) { const f = modeSpot(b.hi, 'CW'), u = modeSpot(b.lo, b.lo < 1e7 && b.id !== '60m' ? 'LSB' : 'USB'); for (const x of [f, u]) if (x) expect(bandOf(x)).toBe(b.id) }
  })
})

async function start(over: Partial<AutoSet> = {}, first = 14030000) {
  const gear = new Fake450(); gear.pitch = 700; gear.s.A = first
  const w = await wire(d => gear.feed(d), { byteMs: 0.29 }), x = RIGS.find(r => r.name === 'Yaesu FT-450D')!, c = { ...rigCfg(1), kind: x.kind, model: x.name, poll: 60 }
  c.port = { ...c.port, path: w.path, baud: 38400, stop: 2 }
  const rig = makeRig(1, c, x.x)!, set: AutoSet = { ...defaults({ CW: { run: [], sp: [] }, PH: { run: [], sp: [] }, DG: { run: [], sp: [] } } as never).auto, on: true, ...over }, st = { busy: false }
  await until(() => rig.s.connected && rig.s.freqA === first && rig.s.mode === 'CW')
  const auto = new AutoBand(rig, { set: () => set, part: hz => partOf(hz), busy: () => st.busy || rig.still || rig.s.ptt, mode: v => { const hw = /FT|PSK/.test(v) ? 'USB' : v; rig.s.soft = hw !== v ? [v, hw] : undefined; rig.setMode(hw, hw !== v) }, tell: () => {} })
  return { gear, rig, set, st, auto, mode: () => gear.s.mode.A, stop: async () => { auto.close(); rig.close(); await w.close() } }
}

describe.skipIf(!canWire)('auto mode on a radio', () => {
  it.concurrent('follows the knob and keeps the dial where it was put', async () => {
    const a = await start(); await nap(900); expect(a.gear.modes).toEqual([])
    a.gear.s.A = 14200000
    expect(await until(() => a.mode() === 'USB', 4000)).toBe(true); await nap(2500)
    expect(a.gear.s.A).toBe(14200000); expect(a.gear.modes).toEqual(['USB'])
    a.gear.s.A = 14074000; expect(await until(() => a.gear.s.data, 4000)).toBe(true); await nap(300); expect(a.gear.reg.SH0).toBe('31'); expect(a.gear.s.A).toBe(14074000)
    a.gear.s.A = 7150000; expect(await until(() => a.mode() === 'LSB', 4000)).toBe(true); await nap(300); expect(a.gear.reg.SH0).toBe('16')
    await a.stop()
  }, 25000)
  it.concurrent('does not flip at an edge', async () => {
    const a = await start({}, 14069000); await nap(900); a.gear.s.A = 14100200
    expect(await until(() => a.mode() === 'USB', 4000)).toBe(true); await nap(4000)
    expect(a.gear.modes).toEqual(['USB']); expect(a.gear.s.A).toBe(14100200); await a.stop()
  }, 20000)
  it.concurrent('keeps a mode picked by hand until the next part', async () => {
    const a = await start(); await nap(900)
    a.rig.setMode('USB'); a.auto.hand('USB'); await nap(2500)
    expect(a.mode()).toBe('USB'); expect(a.rig.s.auto).toBe('held')
    a.gear.s.A = 14045000; await nap(1500); expect(a.mode()).toBe('USB')
    a.gear.s.A = 7020000; expect(await until(() => a.mode() === 'CW', 4000)).toBe(true); expect(a.rig.s.auto).toBe('on'); await a.stop()
  }, 20000)
  it.concurrent('sees a mode picked on the radio, and can be told to go on', async () => {
    const a = await start(); await nap(4800)
    a.gear.s.mode.A = 'USB'; expect(await until(() => a.rig.s.auto === 'held', 4000)).toBe(true); await nap(800); expect(a.mode()).toBe('USB')
    a.auto.resume(); expect(await until(() => a.mode() === 'CW', 3000)).toBe(true); await a.stop()
  }, 20000)
  it.concurrent('leaves the radio alone while it sends, even right after tuning', async () => {
    const a = await start(); await nap(900)
    a.gear.s.A = 14200000; a.gear.s.ptt = true; await nap(3500); expect(a.gear.modes).toEqual([]); expect(a.mode()).toBe('CW')
    a.gear.s.ptt = false; expect(await until(() => a.mode() === 'USB', 5000)).toBe(true); await a.stop()
  }, 20000)
  it.concurrent('leaves a seek alone, and does nothing when off', async () => {
    const a = await start(); await nap(900)
    a.rig.still = true; a.rig.setFreq('A', 14200000); await nap(2000); expect(a.gear.modes).toEqual([])
    a.set.on = false; a.rig.still = false; await nap(2000); expect(a.gear.modes).toEqual([]); expect(a.rig.s.auto).toBeUndefined()
    a.set.on = true; expect(await until(() => a.mode() === 'USB', 4000)).toBe(true); await a.stop()
  }, 20000)
})
