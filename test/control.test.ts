// The control panel and seek, over a serial port against a pretend FT-450D.
import { describe, expect, it } from 'vitest'
import { RIGS, rigCfg } from '../src/core/settings.ts'
import { csvMem, memCsv, menuRaw, menuVal, noise, peaks, sUnits, show, type SeekOpt, type SeekState } from '../src/core/control.ts'
import { FT450 } from '../src/server/controls.ts'
import { findRadio } from '../src/server/find.ts'
import { makeRig } from '../src/server/rigs.ts'
import { Seek } from '../src/server/seek.ts'
import { Fake450 } from './fake/ft450.ts'
import { FAKES } from './fake/radios.ts'
import { canWire, until, wire } from './fake/wire.ts'

async function start(baud = 38400) {
  const m = RIGS.find(r => r.name === 'Yaesu FT-450D')!, gear = new Fake450(), w = await wire(d => gear.feed(d), { byteMs: 11000 / baud })
  const c = { ...rigCfg(1), kind: m.kind, model: m.name, poll: 60 }
  c.port = { ...c.port, path: w.path, baud, stop: m.stop ?? 1 }
  const rig = makeRig(1, c, m.x)!, t = setInterval(() => rig.watch(), 1000)
  rig.watch()
  await until(() => rig.s.connected)
  return { rig, gear, path: w.path, stop: async () => { clearInterval(t); rig.close(); await w.close() } }
}
const opt = (o: Partial<SeekOpt> = {}): SeekOpt => ({ dir: 1, lo: 14000000, hi: 14070000, step: 200, dwell: 15, over: 9, stay: 0, sweep: false, fast: true, skip: [], ...o })

describe('control helpers', () => {
  it('shows values', () => {
    const c = (id: string) => FT450.find(d => d.id === id)!
    expect(show(c('af'), 255)).toBe('100%'); expect(show(c('notchf'), 150)).toBe('1500 Hz'); expect(show(c('conf'), 1)).toBe('250 Hz'); expect(show(c('conf'), 32)).toBe('4000 Hz'); expect(show(c('ifs'), 200)).toBe('+200 Hz')
    expect([-54, -24, 0, 20].map(sUnits)).toEqual(['S0', 'S5', 'S9', 'S9+20'])
  })
  it('keeps the digits of a menu item', () => { expect(menuRaw(-3, '+05')).toBe('-03'); expect(menuRaw(12, '000')).toBe('012'); expect(menuVal('+05')).toBe('5') })
  it('reads back its own memory file', () => {
    const l = [{ n: 7, freq: 14285000, rit: 0, ritOn: false, mode: 'USB', ct: 2, tone: 12, shift: 1 }], r = csvMem(memCsv(l, { 7: 'QRP, "calling"' }))
    expect(r).toEqual({ mems: l, names: { 7: 'QRP, "calling"' }, bad: 0 })
    expect(csvMem('h\n600,14000,USB\n1,99000,USB\n2,7000,XX').bad).toBe(3)
  })
  it('finds peaks over the noise', () => { const p: [number, number][] = Array.from({ length: 50 }, (_, i) => [i * 100, i > 9 && i < 13 ? -10 : i === 30 ? -20 : -45 - (i % 3)]); expect(noise(p.map(x => x[1]))).toBeLessThan(-44); expect(peaks(p, 9).map(x => x.f)).toEqual([1100, 3000]) })
})

describe.skipIf(!canWire)('FT-450D panel', () => {
  it.concurrent('opens the port again when the radio talks but never answers', async () => {
    const gear = new Fake450(); let deaf = true
    const w = await wire(d => deaf ? [] : gear.feed(d)), t = setInterval(() => w.send('SM0050;'), 200)
    const c = { ...rigCfg(1), kind: 'yaesu' as const, model: 'Yaesu FT-450D', poll: 60 }
    c.port = { ...c.port, path: w.path, baud: 38400 }
    const m = RIGS.find(r => r.name === c.model)!, rig = makeRig(1, { ...c, kind: m.kind }, m.x)!
    const errs: string[] = []; rig.on('state', s => { if (s.error) errs.push(s.error) })
    expect(await until(() => errs.some(e => /stuck/.test(e)), 12000)).toBe(true)
    deaf = false; clearInterval(t)
    expect(await until(() => rig.s.connected && rig.s.freqA === gear.s.A, 8000)).toBe(true)
    rig.close(); await w.close()
  }, 25000)
  it.concurrent('reads and sets every control', async () => {
    const { rig, gear, stop } = await start()
    const l = FT450.filter(d => d.ask)
    expect(await until(() => l.every(d => d.id in rig.vals), 15000), l.filter(d => !(d.id in rig.vals)).map(d => d.id).join()).toBe(true)
    for (const d of l) {
      if (d.k === 'lamp') continue
      const was = rig.vals[d.id], v = d.opts ? d.opts.find(o => o[0] !== was)![0] : d.k === 'sw' ? 1 - was : was === d.max ? d.min! : d.max!
      rig.setCtl(d.id, v)
      await until(() => false, 30); rig.vals[d.id] = -999
      expect(await until(() => rig.vals[d.id] === v, 9000), `${d.id} ${was} to ${v}, got ${rig.vals[d.id]}`).toBe(true)
    }
    for (const d of FT450.filter(x => x.k === 'do')) expect(rig.doCtl(d.id)).toBe(true)
    gear.reg.NB0 = '0'; expect(await until(() => rig.vals.nb === 0, 9000)).toBe(true)
    expect(rig.setCtl('agc', 9)).toBe(false); rig.setCtl('pwr', 900); expect(rig.vals.pwr).toBe(100)
    expect(gear.log.filter(x => x.startsWith('refused'))).toEqual([])
    await stop()
  }, 120000)

  it.concurrent('meters', async () => {
    const { rig, gear, stop } = await start(); let m: Record<string, number> = {}
    rig.on('meter', x => { m = x as never }); gear.air = [[14025000, 151]]
    expect(await until(() => m.s! > -2 && m.s! < 2)).toBe(true)
    rig.ptt(true); expect(await until(() => m.po === 50 && m.swr === 1.5 && m.alc)).toBe(true); rig.ptt(false)
    await stop()
  }, 20000)

  it.concurrent('goes back to receive when it closes while sending', async () => {
    const { rig, gear, stop } = await start(); rig.ptt(true); expect(await until(() => gear.s.ptt)).toBe(true); rig.close(); expect(await until(() => !gear.s.ptt)).toBe(true); await stop()
  }, 20000)

  it.concurrent('memories and menu', async () => {
    const { rig, gear, stop } = await start()
    expect(await rig.readMem(7)).toMatchObject({ n: 7, freq: 14285000, mode: 'USB' }); expect(await rig.readMem(8)).toBeNull()
    expect(await rig.writeMem({ n: 8, freq: 7030000, rit: -120, ritOn: true, mode: 'CW', ct: 2, tone: 8, shift: 1 })).toBe(true)
    expect(await rig.readMem(8)).toEqual({ n: 8, freq: 7030000, rit: -120, ritOn: true, mode: 'CW', ct: 2, tone: 8, shift: 1 })
    rig.recallMem(7); expect(await until(() => gear.s.A === 14285000)).toBe(true)
    expect(await rig.readMenu(47)).toBe('+05'); expect(await rig.writeMenu(47, '-03')).toBe('-03'); expect(await rig.readMenu(2)).toBeNull()
    rig.power(false); expect(await until(() => !gear.on)).toBe(true); rig.power(true); expect(await until(() => gear.on, 3000)).toBe(true)
    await stop()
  }, 20000)

  it.concurrent('finds the port speed and model', async () => {
    const gear = new Fake450(), w = await wire(d => gear.feed(d))
    expect((await findRadio([w.path], true)).found).toMatchObject({ model: 'Yaesu FT-450D', path: w.path })
    await w.close()
  }, 20000)

  const run = async (o: Partial<SeekOpt>, air: [number, number][], f0 = 14003000, during?: (s: Seek, g: Fake450, r: Awaited<ReturnType<typeof start>>['rig']) => void) => {
    const { rig, gear, stop } = await start(); gear.air = air; rig.setFreq('A', f0); await until(() => gear.s.A === f0); await until(() => 'agc' in rig.vals, 9000)
    const say: Omit<SeekState, 'nr'>[] = [], s = new Seek(rig, opt(o), x => say.push(x)); during?.(s, gear, rig)
    await s.run(); await until(() => false, 100)
    return { say, gear, rig, stop, end: say.at(-1)!, hits: say.filter(x => x.found).map(x => x.found!) }
  }
  it.concurrent('stops on the next signal up, then the one after', async () => {
    const air: [number, number][] = [[14010000, 120], [14016000, 190]]
    const r = await run({}, air); expect(Math.abs(r.gear.s.A - 14010000)).toBeLessThan(150); expect(r.end.on).toBe(false); expect(r.gear.reg.GT0).toBe('4')
    const s = new Seek(r.rig, opt(), () => {}); await s.run(); await until(() => false, 60); expect(Math.abs(r.gear.s.A - 14016000)).toBeLessThan(150)
    await r.stop()
  }, 60000)
  it.concurrent('goes down, wraps, and skips', async () => {
    const r = await run({ dir: -1, hi: 14030000, skip: [14025000] }, [[14025000, 150], [14012000, 150]], 14004000)
    expect(Math.abs(r.gear.s.A - 14012000)).toBeLessThan(150); await r.stop()
  }, 60000)
  it.concurrent('stays a while and moves on', async () => {
    const r = await run({ stay: 0.3, hi: 14030000 }, [[14008000, 150], [14015000, 150], [14022000, 150]], 14003000, s => setTimeout(() => s.stop(), 14000))
    expect(r.hits.length).toBeGreaterThanOrEqual(3); expect(r.hits.slice(0, 3).map(f => Math.round(f / 1000))).toEqual([14008, 14015, 14022]); await r.stop()
  }, 60000)
  it.concurrent('sweeps and comes back', async () => {
    const r = await run({ sweep: true, hi: 14020000 }, [[14005000, 150], [14013000, 200]], 14003000), pts = r.say.flatMap(x => x.pts)
    expect(r.gear.s.A).toBe(14003000); expect(peaks(pts, 12).map(p => Math.round(p.f / 1000))).toEqual([14005, 14013]); await r.stop()
  }, 60000)
  it.concurrent('a click during a sweep wins', async () => {
    const r = await run({ sweep: true, hi: 14060000 }, [], 14003000, (s, _g, rig) => setTimeout(() => { s.leave(); rig.setFreq('A', 14041000) }, 1200))
    await until(() => false, 600); expect(r.end.on).toBe(false); expect(r.gear.s.A).toBe(14041000); expect(r.rig.s.freqA).toBe(14041000); await r.stop()
  }, 60000)
  it.concurrent('goes back to the VFO when it is showing a memory', async () => {
    const { rig, gear, stop } = await start(); rig.recallMem(7); await until(() => gear.shown === 14285000); await until(() => false, 1500)
    rig.setFreq('A', 14033000); expect(await until(() => gear.shown === 14033000, 1500)).toBe(true); await until(() => false, 1500); expect(gear.inMem).toBe(0)
    rig.setFreq('A', 14034000); await until(() => false, 1500); expect(gear.shown).toBe(14034000); await stop()
  }, 60000)
  it.concurrent('turns off and on, needing the wake up command first', async () => {
    const { rig, gear, stop } = await start(); gear.sleepy = true; await until(() => false, 500)
    rig.power(false); expect(await until(() => !gear.on, 1000)).toBe(true); await until(() => false, 7000); expect(rig.s).toMatchObject({ connected: false, power: 'off' }); expect(rig.s.error).toBeUndefined()
    rig.power(true); expect(rig.s.power).toBe('waking'); expect(await until(() => rig.s.connected, 9000)).toBe(true); expect(rig.s.power).toBeUndefined(); expect(gear.on).toBe(true)
    rig.power(false); await until(() => !gear.on, 1000); await until(() => false, 3000); gear.on = true; expect(await until(() => rig.s.connected, 7000)).toBe(true)
    rig.power(false); await until(() => !gear.on, 1000); gear.dead = true; rig.power(true); expect(await until(() => !!rig.s.error, 25000)).toBe(true); expect(rig.s.power).toBe('off'); await stop()
  }, 60000)
  it.concurrent('is not fooled by a radio that talks but does not listen', async () => {
    const gear = new Fake450(); let deaf = false
    const w = await wire(d => deaf ? [] : gear.feed(d)), m = RIGS.find(r => r.name === 'Yaesu FT-450D')!, c = { ...rigCfg(1), kind: m.kind, model: m.name, poll: 60 }; c.port = { ...c.port, path: w.path, baud: 38400 }
    const rig = makeRig(1, c, m.x)!; await until(() => rig.s.connected && rig.s.freqA === 14025000); await until(() => false, 600)
    const t = setInterval(() => w.send('SM0050;RM1050;'), 100), say: Omit<SeekState, 'nr'>[] = []
    deaf = true; await new Seek(rig, opt({ sweep: true }), x => say.push(x)).run(); expect(say.at(-1)!.why).toMatch(/commands/); expect(say.flatMap(x => x.pts).length).toBeLessThan(4)
    deaf = false; expect(await until(() => rig.s.connected && rig.s.freqA === gear.s.A, 9000)).toBe(true); await until(() => false, 500)
    const at = gear.s.A; deaf = true; rig.setFreq('A', 14200000); expect(rig.s.freqA).toBe(14200000)
    expect(await until(() => rig.s.freqA === at && !rig.s.connected, 7500)).toBe(true); expect(rig.s.error).toBeTruthy()
    deaf = false; expect(await until(() => rig.s.connected, 9000)).toBe(true); clearInterval(t); rig.close(); await w.close()
  }, 60000)
  it.concurrent('gives up on an empty band', async () => { const r = await run({ hi: 14010000 }, []); expect(r.end.why).toMatch(/No signal/); await r.stop() }, 60000)
  it.concurrent('lets go when the dial is turned', async () => { const r = await run({}, [], 14003000, (_s, g) => setTimeout(() => { const k = setInterval(() => { g.s.A = 14200000 }, 1); setTimeout(() => clearInterval(k), 1500) }, 700)); expect(r.end.why).toMatch(/dial/); await r.stop() }, 60000)
  it.concurrent('stops when the radio sends', async () => { const r = await run({}, [], 14003000, (_s, _g, rig) => setTimeout(() => rig.ptt(true), 500)); expect(r.end.why).toMatch(/sending/); await r.stop() }, 60000)
  it.concurrent('works at 4800 too', async () => {
    const { rig, gear, stop } = await start(4800); gear.air = [[14006000, 170]]; rig.setFreq('A', 14003000); await until(() => gear.s.A === 14003000)
    await new Seek(rig, opt({ dwell: 40 }), () => {}).run(); await until(() => Math.abs(gear.s.A - 14006000) < 150, 1000); expect(Math.abs(gear.s.A - 14006000)).toBeLessThan(150); await stop()
  }, 60000)
  it.concurrent('other radios ignore an open panel they cannot serve', async () => {
    for (const name of ['Icom IC-7300', 'Kenwood TS-590SG', 'Elecraft K3', 'Yaesu FT-991A', 'Yaesu FT-857']) {
      const m = RIGS.find(r => r.name === name)!, g = FAKES[name](), w = await wire(d => g.feed(d)), c = { ...rigCfg(1), kind: m.kind, model: name, poll: 40, civ: m.civ ?? 0x94 }; c.port = { ...c.port, path: w.path, baud: m.baud! }
      const rig = makeRig(1, c, m.x)!; const t = setInterval(() => rig.watch(), 500); rig.watch()
      expect(await until(() => rig.s.connected && (name === 'Yaesu FT-857' || rig.vals.af === 128), 9000), name).toBe(true)
      await until(() => false, 1500); rig.setFreq('A', 21030000); expect(await until(() => Math.abs(g.s.A - 21030000) < 20), name).toBe(true); g.s.A = 21040000; expect(await until(() => Math.abs(rig.s.freqA - 21040000) < 20, 5000), name).toBe(true)
      if (name !== 'Yaesu FT-857') { rig.setCtl('af', 200); expect(await until(() => g.s.af === '200'), name).toBe(true) }
      clearInterval(t); rig.close(); await w.close()
    }
  }, 60000)
})
