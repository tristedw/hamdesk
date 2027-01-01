import { describe, expect, it } from 'vitest'
import { NOAA, forecast, inPlace, muf, path, readFlare, readK, readSfi, ssnOf, sunNews, verdict, xray, type Sun } from '../src/core/prop.ts'
import { SunWatch } from '../src/server/sun.ts'

const quiet = { sfi: 113, k: 2.67, flare: 'B5.5' }, home: [number, number] = [45, -100]
const sfi = '[{"flux":113,"time_tag":"2026-12-31T20:00:00"}]', k = '[{"time_tag":"2026-12-31T21:00:00","Kp":2.33,"a_running":9,"station_count":6},{"time_tag":"2027-01-01T00:00:00","Kp":2.67,"a_running":12,"station_count":6}]', flare = '[{"time_tag":"2027-01-01T02:09:00Z","satellite":18,"current_class":"B5.5","current_ratio":0.0109}]'
const noaa = (u: string) => (u === NOAA.sfi ? sfi : u === NOAA.k ? k : flare)

describe('the forecast', () => {
  it('matches the worked example in the navy report', () => {
    // Hawaii to California, 17 October, 110 sunspots. Their program stops at 32.
    const want: Record<number, number> = { 2: 32, 3: 29.9, 4: 25, 6: 20.9, 12: 14.6, 13: 14.1, 14: 13.7, 15: 21, 16: 27.6, 17: 31.5, 21: 32 }
    for (const [h, m] of Object.entries(want)) expect(Math.abs(Math.min(32, muf([21, -156.11], [38, -122.1], Date.UTC(1978, 9, 17, +h), 110)) - m), h + ' UTC').toBeLessThan(0.15)
  })
  it('low bands are for the night, high bands for the day', () => {
    const eu: [number, number] = [50, 9], us: [number, number] = [40, -78], s = { ssn: 70, k: 2, flux: 0, watts: 100 }, noon = Date.UTC(2027, 2, 20, 15), night = Date.UTC(2027, 2, 20, 3)
    expect(path(us, eu, 3.53, noon, s)).toMatchObject({ go: 0, why: 'low' }); expect(path(us, eu, 3.53, night, s).go).toBe(2)
    const up = { ...s, ssn: 120 }
    expect(path(us, eu, 21.03, noon, up).go).toBe(2); expect(path(us, eu, 21.03, night, up)).toMatchObject({ go: 0, why: 'high' })
  })
  it('flares and storms hurt', () => {
    const t = Date.UTC(2027, 2, 20, 15), a = path([40, -78], [50, 9], 14.03, t, { ssn: 70, k: 2, flux: 0, watts: 100 }), f = path([40, -78], [50, 9], 14.03, t, { ssn: 70, k: 2, flux: 2e-4, watts: 100 }), g = path([40, -78], [50, 9], 14.03, t, { ssn: 70, k: 7, flux: 0, watts: 100 })
    expect(f.snr).toBeLessThan(a.snr - 15); expect(g.muf).toBeLessThan(a.muf)
    expect(sunNews({ k: 6, flare: 'X2.0' })).toHaveLength(2); expect(sunNews(quiet)).toEqual([])
  })
  it('no holes anywhere on earth or in the year', () => {
    for (const la of [-89, -45, 0, 45, 89]) for (const mo of [0, 5, 9]) for (const b of forecast([la, 170], quiet, Date.UTC(2027, mo, 21, 7))) { expect(b.to.length).toBeGreaterThan(5); for (const x of b.to) { expect(Number.isFinite(x.c.muf) && Number.isFinite(x.c.snr), `${la} ${mo} ${b.band} ${x.id}`).toBe(true); expect(x.day).toHaveLength(24) } }
  })
  it('spots beat the numbers', () => {
    const six = forecast(home, quiet, Date.UTC(2027, 0, 1, 20)).find(b => b.band === '6m')!
    expect([0, 1, 3].map(n => verdict(six, 'dx', n).go)).toEqual([0, 1, 2]); expect(verdict(six, 'dx', 3).day.slice(0, 2)).toEqual([2, 0])
  })
  it('places', () => {
    const me = { cont: 'NA', cqz: 3 }
    expect(inPlace('dx', me, { cont: 'NA', cqz: 3 })).toBe(false); expect(inPlace('NAE', me, { cont: 'NA', cqz: 5 })).toBe(true); expect(inPlace('EU', me, { cont: 'EU', cqz: 14 })).toBe(true); expect(inPlace('ME', me, { cont: 'AS', cqz: 25 })).toBe(false)
  })
})

describe('solar numbers', () => {
  it('reads what NOAA sends', () => {
    expect([readSfi(sfi), readK(k), readFlare(flare)]).toEqual([113, 2.67, 'B5.5'])
    expect([readSfi('[]'), readK('[{"Kp":null}]'), readFlare('{"current_class":"Unk"}'), readSfi('[{"flux":""}]')]).toEqual([null, null, null, null])
    expect(xray('M1.5')).toBeCloseTo(1.5e-5); expect(ssnOf(63.7)).toBe(0); expect(ssnOf(150)).toBeGreaterThan(90)
  })
  it('asks once in a while, keeps the last answer, and falls back to the cluster', async () => {
    const urls: string[] = [], kept: Sun[] = [], w = new SunWatch(null, s => kept.push(s)), T = Date.UTC(2027, 0, 1)
    let dead = false
    w.ask = async u => { urls.push(u); if (dead) throw new Error('no net'); return noaa(u) }
    const [a, b] = await Promise.all([w.get(null, T), w.get(null, T)])
    expect(a).toEqual(b); expect(a).toMatchObject({ ...quiet, from: 'NOAA' }); expect(urls).toHaveLength(3); expect(kept).toHaveLength(1)
    await w.get(null, T + 60000); expect(urls).toHaveLength(3)
    dead = true
    expect(await w.get(null, T + 20 * 60000)).toEqual(a); expect(urls).toHaveLength(6)
    await w.get(null, T + 21 * 60000); expect(urls).toHaveLength(6)
    const wwv = { ts: T + 4 * 3600000, sfi: 120, a: 5, k: 3, text: '' }
    expect(await w.get(wwv, T + 4 * 3600000)).toMatchObject({ sfi: 120, k: 3, from: 'cluster' })
    // nothing about the station goes out
    expect(new Set(urls)).toEqual(new Set(Object.values(NOAA)))
  })
  it('no numbers, no guess', async () => { const w = new SunWatch(null, () => {}); w.ask = async u => { if (u === NOAA.k) throw new Error('x'); return noaa(u) }; expect(await w.get(null)).toBeNull() })
})
