import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { Cty } from '../src/core/cty.ts'
import { CONTESTS, contestById } from '../src/core/contests.ts'
import { LogEngine } from '../src/core/engine.ts'
import { blankLog, cabrillo, adif, parseAdif, adifToQso, scoreText, edi } from '../src/core/exports.ts'
import { side, fieldsFor } from '../src/core/contest.ts'
import type { Qso, Station } from '../src/core/types.ts'
import { wpx, isCall, CallIndex, uncut } from '../src/core/call.ts'
import { parseFreq, bandOf, group } from '../src/core/bands.ts'
import { gridToLL, distance, bearing, sunTimes, llToGrid, subsolar } from '../src/core/geo.ts'
import { expand, esm, parseMc, writeMc, DEFAULTS, type MsgCtx } from '../src/core/messages.ts'
import { parseUdc } from '../src/core/udc.ts'
import { parseSpot, parseWwv } from '../src/core/spots.ts'
import { parseHistory, writeHistory, reverseLookup } from '../src/core/history.ts'
import { decodeWsjt, parseDecode, wsEncode, wsReply } from '../src/core/wsjt.ts'
import { ARRL_SECTIONS } from '../src/core/sections.ts'
import { contactXml, scoreXml } from '../src/core/broadcast.ts'
import { pivot, rates, times } from '../src/core/stats.ts'
import { countiesOf } from '../src/core/contests.ts'
import { COUNTIES } from '../src/core/counties.ts'
import { line, openings, peak } from '../src/core/fft.ts'

const cty = Cty.fromJson(JSON.parse(readFileSync('data/bigcty.json', 'utf8')))
const me: Station = { call: 'K1ABC', name: 'Sam', address: '', city: '', state: 'CT', zip: '', country: 'USA', grid: 'FN31pr', cqz: 5, ituz: 8, section: 'CT', county: '', club: '', email: '', licenseYear: '1998', power: 'KW', age: '40', rig: '', antenna: '' }
let n = 0
const T0 = Date.UTC(2026, 9, 24)
const mk = (call: string, band: string, x: Record<string, string>, mode = 'CW', ts = T0 + ++n * 60000): Qso => ({ id: 'q' + ++n, log: 'l', ts, call, band, mode, rx: 14025000, tx: 14025000, rstS: '599', rstR: '599', nrS: n, exS: '5', x, op: 'K1ABC', run: true, radio: 1, station: 'A', upd: 1 })
const eng = (id: string, st = me, o = {}) => new LogEngine(contestById(id)!, blankLog({ id: 'l', contest: id, name: id, start: T0, ...o }), st, cty)

describe('country lookup', () => {
  it.each([['K1ABC', 'K'], ['DL1ABC', 'DL'], ['VP2E/K1ABC', 'VP2E'], ['K1ABC/VE3', 'VE'], ['KH6XYZ', 'KH6'], ['W1AW/P', 'K'], ['PJ4/K2NG', 'PJ4'], ['9A1A', '9A'], ['JA1NUT', 'JA'], ['UA9ABC', 'UA9'], ['OH2BH/QRP', 'OH']])('%s is %s', (c, p) => expect(cty.lookup(c)?.p).toBe(p))
  it('zones', () => { expect(cty.lookup('W6XYZ')?.cqz).toBe(3); expect(cty.lookup('VE7ABC')?.cqz).toBe(3) })
  it('mm has none', () => expect(cty.lookup('K1ABC/MM')).toBeNull())
  it('reads cty.dat', () => {
    const c = Cty.fromDat('Sov Mil Order of Malta:   15:  28:  EU:   41.90:   -12.43:    -1.0:  1A:\n    1A;\nUnited States: 05: 08: NA: 37.60: 91.87: 5.0: K:\n    AA,K,W,W6(3)[6],=VE3XX(4)[4],=VER20260101;\n')
    expect(c.lookup('W6ABC')?.cqz).toBe(3); expect(c.lookup('VE3XX')?.p).toBe('K'); expect(c.lookup('W1A')?.lon).toBe(-91.87); expect(c.version).toBe('20260101')
  })
})
describe('calls', () => {
  it.each([['N8ABC', 'N8'], ['W8ABC/3', 'W3'], ['LY1000A', 'LY1000'], ['PA/N8BJQ', 'PA0'], ['WH6/N8BJQ', 'WH6'], ['K1ABC/QRP', 'K1'], ['RAEM', 'RA0'], ['OE2S', 'OE2']])('wpx %s', (c, p) => expect(wpx(c)).toBe(p))
  it('valid', () => { for (const c of ['K1A', 'VP2E/K1ABC', '3DA0RU', 'E73M', '9A1A', 'W1AW/4', 'S50XX', 'LZ1300M']) expect(isCall(c), c).toBe(true); for (const c of ['14025', 'ABC', 'CQ', '5']) expect(isCall(c), c).toBe(false) })
  it('partials', () => { const i = new CallIndex(['K1ABC', 'K1ABD', 'W1ABC', 'DL1XYZ']); expect(i.partial('1AB')).toHaveLength(3); expect(i.near('K1ABE')).toContain('K1ABC'); expect(i.partial('K?ABC')).toEqual(['K1ABC']) })
  it('cut numbers', () => expect(uncut('5NT')).toBe('590'))
})
describe('bands', () => {
  it('typed freq', () => { expect(parseFreq('14025.1', 7e6)).toBe(14025100); expect(parseFreq('25', 14.05e6)).toBe(14025000); expect(parseFreq('+2', 14e6)).toBe(14002000); expect(parseFreq('210', 21.05e6)).toBe(21210000); expect(parseFreq('K1A', 1)).toBeNull(); expect(parseFreq('0', 7.05e6)).toBe(7000000) })
  it('band', () => expect(bandOf(7025000)).toBe('40m'))
})
describe('geo', () => {
  it('distance', () => { const a = gridToLL('FN31pr')!, b = gridToLL('JO31aa')!; expect(distance(a, b)).toBeGreaterThan(5800); expect(distance(a, b)).toBeLessThan(6200); expect(bearing(a, b)).toBeGreaterThan(40); expect(bearing(a, b)).toBeLessThan(60) })
  it('grid round trip', () => { const g = gridToLL('FN31pr')!; expect(llToGrid(g[0], g[1]).toLowerCase()).toBe('fn31pr') })
  it('sun', () => { const s = sunTimes(Date.UTC(2026, 2, 20), 0, 0); expect(new Date(s.rise!).getUTCHours()).toBe(6); expect(new Date(s.set!).getUTCHours()).toBe(18); expect(Math.abs(subsolar(Date.UTC(2026, 5, 21, 12))[0] - 23.4)).toBeLessThan(0.2) })
})
describe('scoring', () => {
  it('cqww', () => {
    const e = eng('CQWWCW')
    e.load([mk('DL1ABC', '20m', { zone: '14' }), mk('G3XYZ', '20m', { zone: '14' }), mk('VE3ABC', '20m', { zone: '4' }), mk('W6XYZ', '20m', { zone: '3' }), mk('DL1ABC', '20m', { zone: '14' }), mk('DL1ABC', '15m', { zone: '14' })])
    expect(e.points).toBe(3 + 3 + 2 + 0 + 3)
    expect(e.totals().byMult).toEqual([4, 5])
    expect(e.score_()).toBe(11 * 9)
    expect(e.check('DL1ABC', '20m', 'CW').dupe).toBe(true)
    expect(e.check('JA1AA', '20m', 'CW', { zone: '25' }).newMults).toHaveLength(2)
  })
  it('wpx low bands', () => { const e = eng('CQWPXCW'); e.load([mk('DL1ABC', '40m', { nr: '1' }), mk('VE3AA', '80m', { nr: '1' }), mk('DL1ZZ', '20m', { nr: '2' }), mk('K2AA', '20m', { nr: '2' })]); expect(e.points).toBe(6 + 4 + 3 + 1); expect(e.totals().mults).toBe(3) })
  it('arrl dx', () => {
    const e = eng('ARRLDXCW'); e.load([mk('DL1ABC', '20m', { power: '100' }), mk('KH6AA', '20m', { power: '100' })]); expect(e.points).toBe(6); expect(e.totals().mults).toBe(2); expect(e.check('W1AW', '20m', 'CW').ok).toBe(false)
    const d = eng('ARRLDXCW', { ...me, call: 'DL1ABC', state: '', cqz: 14 }); d.load([mk('W1AW', '20m', { sect: 'CT' }), mk('VE3AA', '20m', { sect: 'ON' })]); expect(d.score_()).toBe(6 * 2); expect(fieldsFor(d.def, d.me)[0].k).toBe('sect')
  })
  it('sweepstakes', () => { expect(ARRL_SECTIONS).toHaveLength(85); const e = eng('SSCW'); e.load([mk('W6YX', '20m', { nr: '1', prec: 'A', ck: '71', sect: 'SCV' }), mk('W6YX', '15m', { nr: '1', prec: 'A', ck: '71', sect: 'SCV' })]); expect(e.score_()).toBe(2); expect(e.qsos.filter(q => e.scored.get(q.id)?.dupe)).toHaveLength(1) })
  it('wae weights', () => { const e = eng('WAECW'); e.load([mk('DL1ABC', '80m', { nr: '1' }), mk('G3AA', '40m', { nr: '1' }), mk('F5AA', '10m', { nr: '1' })]); e.putQtc({ id: 't', log: 'l', ts: T0, dir: 'S', call: 'DL1ABC', band: '80m', mode: 'CW', freq: 3.5e6, series: '1/10', items: Array(10).fill({ time: '0000', call: 'X', nr: '1' }), op: '', upd: 1 }); expect(e.score_()).toBe((3 + 10) * (4 + 3 + 2)) })
  it('iaru', () => { const e = eng('IARU'); e.load([mk('W1AW', '20m', { zone: '8' }), mk('DL1ABC', '20m', { zone: '28' }), mk('DA0HQ', '20m', { zone: 'DARC' }), mk('W6AA', '20m', { zone: '6' })]); expect(e.points).toBe(1 + 5 + 1 + 3); expect(e.totals().mults).toBe(4) })
  it('naqp', () => { const e = eng('NAQPCW'); e.load([mk('W6AA', '20m', { name: 'AL', sect: 'CA' }), mk('XE1AA', '20m', { name: 'J' }), mk('DL1AA', '20m', { name: 'K' }), mk('KH6AA', '20m', { name: 'L', sect: 'HI' })]); expect(e.score_()).toBe(4 * 3) })
  it('ww digi distance', () => { const e = eng('WWDIGI'); e.load([mk('DL1AA', '20m', { grid: 'JO31' }, 'FT8')]); expect(e.points).toBe(2) })
  it('digi 500km', () => { const e = eng('ARRLIDC'); e.load([mk('W1AW', '20m', { grid: 'FN31' }, 'FT8')]); expect(e.score_()).toBe(1) })
  it('qso party counties and dupes by county', () => { const e = eng('QSOP_CA'); e.load([mk('W6AA/M', '20m', { nr: '1', qth: 'ALAM' }), mk('W6AA/M', '20m', { nr: '2', qth: 'SCLA' }), mk('W6AA/M', '20m', { nr: '3', qth: 'SCLA' })]); expect(e.valid).toBe(2); expect(e.points).toBe(6); expect(e.totals().mults).toBe(2) })
  it('qso party sides, power and bonus', () => {
    const go = (id: string, st: object, qs: [string, string, string, string?][], power = 'HIGH') => { const l = blankLog({ id: 'l', contest: id, name: id }); l.cat = { ...l.cat, power: power as never }; const e = new LogEngine(contestById(id)!, l, { ...me, ...st }, cty); e.load(qs.map(([c, b, x, m], i) => ({ ...mk(c, b, { qth: x }, m ?? 'CW'), id: 'q' + i }))); return e }
    // Virginia Albemarle is ALB, which is also an old name for Alberta
    const va = go('QSOP_VA', { state: 'CT' }, [['W4AA', '20m', 'ALB'], ['W4BB/M', '20m', 'ACC'], ['K9XX', '20m', 'IL']]); expect([va.points, va.totals().mults]).toEqual([5, 2])
    const nh = go('QSOP_NH', { state: 'CT' }, [['W1AA', '20m', 'HIL'], ['W1AA', '40m', 'HIL']]); expect(nh.totals().mults).toBe(2)
    const inn = go('QSOP_NH', { state: 'NH', county: 'HIL' }, [['W1AA', '20m', 'HIL'], ['W1AA', '40m', 'HIL'], ['K9XX', '20m', 'IL'], ['DL1ABC', '20m', 'DX']]); expect(inn.totals().mults).toBe(3)
    const ks = go('QSOP_KS', { state: 'KS' }, [['KS0KS', '20m', 'ALL'], ['W0AA', '20m', 'BAR'], ['K9XX', '20m', 'IL', 'USB']]); expect(ks.score_()).toBe((3 + 3 + 2) * 2 + 100)
    expect(go('QSOP_DE', { state: 'CT' }, [['W3AA', '20m', 'NDE']], 'QRP').score_()).toBe(60)
    const pa = go('QSOP_PA', { state: 'PA', county: 'BUX' }, [['K3ZMC', '20m', COUNTIES.PA[0]], ['K1AA', '20m', 'EMA'], ['K1BB', '20m', 'MA'], ['DL1ABC', '20m', 'DX', 'USB']], 'QRP'); expect(pa.score_()).toBe((2 + 2 + 2 + 1) * 3 * 2 + 200)
    expect(go('QSOP_FL', { state: 'CT' }, [['W4AA', '20m', COUNTIES.FL[0]], ['W4AA', '20m', COUNTIES.FL[0], 'USB']], 'LOW').score_()).toBe(3 * 2 * 2)
    const nc = go('QSOP_NC', { state: 'NC' }, [['W3AA', '20m', 'DC'], ['W3BB', '20m', 'MD'], ['N4H', '20m', COUNTIES.NC[0]]]); expect(nc.score_()).toBe(9 * 3 + 50)
    expect(go('QSOP_WV', { state: 'CT' }, [['W8WVA', '20m', 'KAN'], ['W8WVA', '40m', 'KAN']]).score_()).toBe(4 + 200)
  })
  it('county lists have the right size', () => { for (const [k, n] of [['TX', 254], ['GA', 159], ['VA', 133], ['7QP', 259], ['NE', 93]] as const) expect(new Set(COUNTIES[k]).size).toBe(n); expect(countiesOf('MT')!.length).toBe(56) })
  it('spectrum math', () => {
    const n = 1024, i = new Float32Array(n), q = new Float32Array(n); for (let k = 0; k < n; k++) { const a = (2 * Math.PI * 200 * k) / n; i[k] = Math.cos(a) * 0.5; q[k] = Math.sin(a) * 0.5 }
    const l = line(i, q), at = l.indexOf(Math.max(...l)); expect(at).toBe(n / 2 + 200); expect(peak(l, 0, 1024, 700, 60)).toBeCloseTo(712.5, 0)
    expect(openings([9, 0, 0, 0, 9, 0, 9], 0, 700, 200, 1)).toEqual([{ at: 250, w: 300 }])
  })
  it('edit then rescore', () => { const e = eng('CQWWCW'); const q = mk('DL1ABC', '20m', { zone: '14' }); e.load([q]); e.put({ ...q, call: 'JA1AA', x: { zone: '25' }, upd: 2 }); expect(e.byCall.has('DL1ABC')).toBe(false); e.put({ ...q, deleted: true, upd: 3 }); expect(e.score_()).toBe(0) })
  it('every contest runs', () => {
    expect(new Set(CONTESTS.map(c => c.id)).size).toBe(CONTESTS.length)
    for (const st of [me, { ...me, call: 'DL1ABC', state: 'B', cqz: 14, ituz: 28, grid: 'JO31aa' }]) for (const d of CONTESTS) {
      const e = new LogEngine(d, blankLog({ id: 'l', contest: d.id, name: d.id }), st, cty)
      const f = fieldsFor(d, e.me)
      const x = Object.fromEntries(f.map(k => [k.k, k.t === 'grid' ? 'JO31' : k.list?.[0] ?? '14']))
      e.load(['DL1XX', 'W1AW', 'JA1AA', 'SP1AA', 'UA3AA'].map(c => mk(c, d.bands[0], x, d.modes[0] === 'CW' ? 'CW' : d.modes[0] === 'PH' ? 'USB' : 'RTTY')))
      expect(Number.isFinite(e.score_()), d.id).toBe(true)
      expect(typeof d.sent(st, e.me)).toBe('string')
      expect(cabrillo(e, '1')).toContain('END-OF-LOG:')
    }
  })
})
const ctx: MsgCtx = { mycall: 'K1ABC', call: 'DL1XX', lastCall: 'G3AA', serial: 7, prevNr: 6, exch: '# CT', mode: 'CW', rstS: '599', name: 'Hans', grid: 'FN31', hisGrid: 'JO31', bearing: '50', km: '6000', freq: 14025100, otherFreq: 7010000, leftFreq: 14025100, rightFreq: 7010000, otherBand: '40', op: 'K1ABC', cluster: '', rover: '', countyLine: '', lastExch: '', passFreq: '14030.5', wavDir: '', prevTime: 0, ts: T0, leadingZeros: 3, cut: s => s, vary: () => '', fkey: k => (k === 5 ? '!' : 'cq *') }
describe('messages', () => {
  const text = (m: string, o = {}) => expand(m, { ...ctx, ...o }).filter(s => s.t === 'text').map(s => (s as { s: string }).s).join('')
  it('macros', () => { expect(text('5nn {EXCH}')).toBe('5nn 007 CT'); expect(text('{F5} tu *')).toBe('DL1XX tu K1ABC'); expect(text('! {NAMEANDSPACE}#')).toBe('DL1XX Hans 007'); expect(text('{LASTPASSEDFREQ}')).toBe('14030R5'); expect(text('{CALL}', { call: '' })).toBe('G3AA') })
  it('actions', () => { expect(expand('tu * {END}{LOG}{S&P}', ctx).map(s => s.t)).toEqual(['text', 'end', 'do', 'do']); expect(expand('{CAT1ASC FA00007000000;}', ctx)[0]).toEqual({ t: 'do', c: 'CAT1ASC', a: 'FA00007000000;' }); expect(expand('{OTRSP TX1}', ctx)[0]).toMatchObject({ c: 'OTRSP', a: 'TX1' }); expect(expand('{SH/DX}', ctx)[0]).toMatchObject({ c: 'TELNET', a: 'SH/DX' }) })
  it('wav lists', () => expect(expand('{OPERATOR}/cq.wav,!', { ...ctx, mode: 'PH' })).toEqual([{ t: 'wav', f: 'K1ABC/cq.wav' }, { t: 'text', s: 'DL1XX' }]))
  it('mc round trip', () => { const s = parseMc(writeMc(DEFAULTS.CW)); expect(s.run[0]).toEqual({ label: 'CQ', text: 'cq test * * test' }); expect(s.sp).toHaveLength(12); expect(parseMc('F1 CQ,cq\nF2 Ex,5nn').sp[1].text).toBe('5nn') })
  const b = { run: true, call: '', exchOk: false, exchEmpty: true, exchSent: false, mySent: false, dupe: false, workDupes: false, callChanged: false, fixCall: true, stacked: false, spOnce: false }
  it('esm run', () => { expect(esm(b).keys).toEqual([1]); expect(esm({ ...b, call: 'K1A' })).toMatchObject({ keys: [5, 2], focus: 'exch' }); expect(esm({ ...b, call: 'K1A', dupe: true }).keys).toEqual([6]); expect(esm({ ...b, call: 'K1A', exchSent: true, exchOk: true })).toMatchObject({ keys: [3], log: true }); expect(esm({ ...b, call: 'K1A', exchSent: true, exchOk: true, callChanged: true }).keys).toEqual([5, 3]); expect(esm({ ...b, call: 'K1A', exchSent: true }).log).toBe(false) })
  it('esm sp', () => { const s = { ...b, run: false, call: 'K1A' }; expect(esm(s).keys).toEqual([4]); expect(esm({ ...s, mySent: true, exchOk: true })).toMatchObject({ keys: [2], log: true }) })
})
describe('udc', () => {
  const U = `[Contest]\nName = TESTDX\nDisplayName= Test DX\nCabrilloName=TEST-DX\nMode=BOTH\nDupeType=3\nMultSqlString=CountryPrefix\nIsMultPer=1\nPointsPerContact = MyCountry, 1, SameContinent+80m, 4, SameContinent, 2, OtherContinent, 5\nNumMults=1\nEntryWindowInfo = SNTText, 500, RCVText, 500, RcvNrText, 700\nFrameText= Snt Rcv Nr\nIsWorkable = Any\nDefaultContestExchange = 001\nBonusPoints = W1AW, +10\nCqZoneMultContest = False\n`
  it('imports', () => { const { def } = parseUdc(U); const e = new LogEngine(def, blankLog({ id: 'l', contest: def.id, name: 'x' }), me, cty); e.load([mk('DL1AA', '20m', { nr: '1' }), mk('VE3AA', '80m', { nr: '1' }), mk('W1AW', '20m', { nr: '1' })]); expect(e.points).toBe(5 + 4 + 11); expect(e.score_()).toBe(20 * 3); expect(def.noRst).toBe(false); expect(fieldsFor(def, e.me).map(f => f.k)).toEqual(['nr']) })
  it('distance table', () => { const { def } = parseUdc('Name=VHFT\nMultiplierBands=4\nNumMults=0\nPointsPerContact= 0/500/1; 501/9999/7\nEntryWindowInfo= GridSquareText, 500'); const e = new LogEngine(def, blankLog({ id: 'l', contest: def.id, name: 'x' }), me, cty); e.load([mk('DL1AA', '2m', { grid: 'JO31' }), mk('W1AW', '2m', { grid: 'FN31' })]); expect(e.score_()).toBe(8) })
})
describe('udc time rules', () => {
  it('counts a station again after the wait', () => {
    const { def, notes } = parseUdc('Name=AGAIN\nDupeType=4\nDupeQsoMinutesAgo=30\nNumMults=0\nPointsPerContact=1'); expect(notes).toEqual([])
    const e = new LogEngine(def, blankLog({ id: 'l', contest: def.id, name: 'x' }), me, cty)
    e.load([0, 10, 31, 45, 62].map(m => mk('DL1AA', '20m', {}, 'CW', T0 + m * 60000))); expect(e.points).toBe(3)
  })
  it('local hours pay more', () => {
    const d = new Date(T0), h = d.getHours() * 100, { def } = parseUdc(`Name=LOC\nNumMults=0\nPointsPerContact=2\nPointsMultAtTimeLocal=${h}, ${h + 59}, 3`)
    const e = new LogEngine(def, blankLog({ id: 'l', contest: def.id, name: 'x' }), me, cty)
    e.load([mk('DL1AA', '20m', {}, 'CW', T0), mk('F6AA', '20m', {}, 'CW', T0 + 2 * 36e5)]); expect(e.points).toBe(8)
  })
})
describe('files', () => {
  it('cabrillo', () => { const e = eng('CQWWCW'); e.load([mk('DL1ABC', '20m', { zone: '14' }, 'CW', T0 + 5 * 60000)]); expect(cabrillo(e, '1')).toMatch(/QSO: 14025 CW 2026-10-24 0005 K1ABC\s+599 5\s+DL1ABC\s+599 14/) })
  it('adif round trip', () => { const e = eng('SSCW'); const q = mk('W6YX', '20m', { nr: '12', prec: 'A', ck: '71', sect: 'SCV' }); e.load([q]); const r = parseAdif(adif(e.qsos, e, '1')); expect(r).toHaveLength(1); const b = adifToQso(r[0], 'l', ['nr', 'prec', 'ck', 'sect'], () => 'z')!; expect(b.x).toEqual(q.x); expect(b.ts).toBe(q.ts); expect(b.tx).toBe(q.tx) })
  it('reads extras other loggers add', () => { const f = (k: string, v: string) => `<${k}:${v.length}>${v}`, r = parseAdif('<EOH>' + f('CALL', 'K1ABC') + f('QSO_DATE', '20260101') + f('TIME_ON', '1230') + f('BAND', '20m') + f('APP_LOG_ISRUNQSO', '1') + f('APP_LOG_RADIO_NR', '2') + f('APP_LOG_EXCHANGE1', 'EMA') + '<EOR>'); expect(adifToQso(r[0], 'l', ['sect'], () => 'i')).toMatchObject({ run: true, radio: 2, x: { sect: 'EMA' } }) })
  it('reads foreign adif', () => { const r = parseAdif('junk<EOH><call:5>K1ABC<qso_date:8>20260101<TIME_ON:4>1230<BAND:3>20m<MODE:3>SSB<EOR>'); expect(adifToQso(r[0], 'l', [], () => 'z')).toMatchObject({ call: 'K1ABC', band: '20m', mode: 'USB' }) })
  it('edi and score text', () => { const e = eng('VHFREG1', { ...me, call: 'DL1ABC', grid: 'JO31aa' }); e.load([mk('PA0AA', '2m', { nr: '3', grid: 'JO22bb' })]); expect(edi(e, '2m')).toContain('[QSORecords;1]'); expect(scoreText(e)).toContain('Score:') })
  it('history', () => { const h = parseHistory('# NAQPCW\n!!Order!!,Call,Name,State\nK1ABC,Sam,CT\nW6AA,Al,CA\n'); expect(h.contests).toEqual(['NAQPCW']); expect(h.rows[1].f).toEqual({ Name: 'Al', State: 'CA' }); expect(parseHistory(writeHistory(h.rows)).rows).toEqual(h.rows); expect(reverseLookup(h.rows, 'CT')).toEqual(['K1ABC']) })
})
describe('spots', () => {
  const now = Date.UTC(2026, 9, 24, 12, 35)
  it('cluster', () => expect(parseSpot('DX de W3LPL:     14025.0  P5DX         CW up 2                         1234Z FM19', now)).toMatchObject({ call: 'P5DX', freq: 14025000, band: '20m', mode: 'CW', by: 'W3LPL', qsx: 14027000 }))
  it('rbn', () => expect(parseSpot('DX de EA5WU-#:   7018.3  RW1M           CW    19 dB  18 WPM  CQ      1234Z', now)).toMatchObject({ src: 'rbn', snr: 19, wpm: 18, mode: 'CW' }))
  it('ft8', () => expect(parseSpot('DX de K1ABC: 14074.5 JA1AA  1234Z', now)?.mode).toBe('FT8'))
  it('wwv', () => expect(parseWwv('WWV de W0MU <18Z> : SFI=150, A=8, K=2, No Storms', now)).toMatchObject({ sfi: 150, k: 2 }))
})
describe('wsjt', () => {
  it('decode', () => { const b = new wsEncode.W().head(2, 'WSJT-X').u8(1).u32(1000).u32(-12 >>> 0).f64(0.3).u32(1500).str('~').str('CQ DL1ABC JO31').u8(0).out(); const m = decodeWsjt(b)!; expect(m).toMatchObject({ t: 'decode', snr: -12, df: 1500, msg: 'CQ DL1ABC JO31' }); expect(wsReply('WSJT-X', (m as unknown as { raw: never }).raw).length).toBeGreaterThan(40) })
  it.each([['CQ DL1ABC JO31', 'DL1ABC', 'JO31', true], ['CQ DX K1ABC FN31', 'K1ABC', 'FN31', true], ['CQ TEST K1ABC FN31', 'K1ABC', 'FN31', true], ['K1ABC DL1ABC JO31', 'DL1ABC', 'JO31', false], ['K1ABC DL1ABC RR73', 'DL1ABC', '', false]])('%s', (m, from, grid, cq) => expect(parseDecode(m)).toMatchObject({ from, grid, cq }))
  it('garbage', () => expect(decodeWsjt(new Uint8Array([1, 2, 3]))).toBeNull())
})
describe('other', () => {
  it('xml', () => { const e = eng('CQWWCW'); const q = mk('DL1ABC', '20m', { zone: '14' }); e.load([q]); expect(contactXml('contactinfo', q, e)).toContain('<call>DL1ABC</call>'); expect(scoreXml(e, '1')).toContain('<score>6</score>') })
  it('stats', () => { const e = eng('CQWWCW'); e.load([mk('DL1ABC', '20m', { zone: '14' }), mk('G3AA', '15m', { zone: '14' })]); expect(pivot(e, 'Continent', 'Band').rows[0]).toMatchObject({ k: 'EU', tot: 2 }); expect(rates(e.qsos, e.qsos[1].ts + 1000).last60).toBe(2); expect(times(e.qsos, e.qsos[0].ts, e.qsos[1].ts, 60).off).toBe(0) })
  it('groups', () => expect([group('USB'), group('CW'), group('FT8')]).toEqual(['PH', 'CW', 'DG']))
  it('5000 qsos is quick', () => { const e = eng('CQWWCW'); const a = Array.from({ length: 5000 }, (_, i) => mk(`DL${i % 10}A${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + (i % 25))}`, ['20m', '15m', '40m'][i % 3], { zone: '14' })); const t = performance.now(); e.load(a); expect(performance.now() - t).toBeLessThan(500) })
  void side
})

describe('sponsor rules, 0.3.1', () => {
  const de = { call: 'DL1ABC', state: '', grid: 'JO31', cqz: 14, ituz: 28 }
  const run = (id: string, st: object, qs: [string, string, Record<string, string>, string?][], power = 'HIGH') => {
    const l = blankLog({ id: 'l', contest: id, name: id, start: T0 }); l.cat = { ...l.cat, power: power as never }
    const e = new LogEngine(contestById(id)!, l, { ...me, ...st }, cty)
    e.load(qs.map(([c, b, x, m], i) => ({ ...mk(c, b, x, m ?? 'CW'), id: 'q' + i })))
    return e
  }
  it('rookie roundup', () => { const q = [['K2AA', '20m', { name: 'AL', ck: '25', sect: 'NY' }], ['K3AA', '20m', { name: 'BO', ck: '90', sect: 'PA' }]] as [string, string, Record<string, string>][]; expect(run('RRCW', { licenseYear: '2024' }, q).points).toBe(3); expect(run('RRCW', {}, q).points).toBe(1) })
  it('school club roundup', () => expect(run('ARRL-SCR', {}, [['K2AA', '20m', { cls: 'S', sect: 'NY' }], ['K3AA', '20m', { cls: 'C', sect: 'PA' }]]).score_()).toBe(4 * (2 + 2 + 5)))
  it('10 GHz', () => { const e = run('ARRL10GHz', { grid: 'FN31pr' }, [['K2AA', '3cm', { grid: 'FN20xx' }], ['K2AA', '1.25cm', { grid: 'FN20xx' }]]); const s = e.score_() - 200; expect(s % 3).toBe(0); expect(s).toBeGreaterThan(300) })
  it('QRP ARCI power', () => { const q = [['K2AA', '20m', { sect: 'NY', nr: '123' }]] as [string, string, Record<string, string>][]; expect(run('ARCI', { power: '5W' }, q).score_()).toBe(35); expect(run('ARCI', { power: '250MW' }, q).score_()).toBe(75); expect(run('ARCI', { power: '100' }, q).score_()).toBe(5) })
  it('SP DX from Poland', () => { const e = run('SPDX', { call: 'SP1AA' }, [['SP2BB', '20m', { sect: '1' }], ['DL1XX', '20m', { sect: '2' }], ['K1XX', '20m', { sect: '3' }]]); expect(e.points).toBe(4) })
  it('ARI', () => expect(run('ARIDX', { call: 'I2AA' }, [['IK1AA', '20m', { sect: 'GE' }], ['K1XX', '20m', { sect: '3' }]]).points).toBe(13))
  it('REF', () => {
    expect(run('REFCW', de, [['F5AA', '20m', { sect: '75' }], ['FG5AA', '20m', { sect: 'FG' }], ['F6BB', '40m', { sect: '75' }]]).score_()).toBe(5 * 3)
    expect(run('REFCW', { call: 'F5ZZ' }, [['F5AA', '20m', { sect: '75' }], ['FG5AA', '20m', { sect: 'FG' }], ['DL1XX', '20m', { sect: '1' }], ['K1XX', '20m', { sect: '2' }]]).points).toBe(6 + 15 + 1 + 2)
  })
  it('SCC areas', () => expect(run('SCCRTTY', {}, [['W1AA', '20m', { year: '1980' }, 'RTTY'], ['W6AA', '20m', { year: '1980' }, 'RTTY'], ['VE3AA', '20m', { year: '1990' }, 'RTTY'], ['DL1AA', '20m', { year: '1991' }, 'RTTY']]).points).toBe(1 + 2 + 2 + 3))
  it('DARC RTTY', () => expect(run('DARCRTTY', {}, [['DL1AA', '80m', { sect: 'F01' }, 'RTTY'], ['DK2AA', '80m', { sect: 'NM' }, 'RTTY'], ['OK1AA', '80m', { sect: '12' }, 'RTTY']]).score_()).toBe(3 * 4))
  it('RAEM', () => { const e = run('RAEM', de, [['RA9AA', '20m', { nr: '1', coord: '57N85O' }], ['RAEM', '20m', { nr: '1', coord: '56N38O' }], ['K1XX', '20m', { nr: '1', coord: '' }]]); const l = e.me.e!; expect(e.points).toBeGreaterThan(300 + 150); expect(l.lon).toBeGreaterThan(0); expect(contestById('RAEM')!.sent(me, e.me)).toMatch(/^# \d+N\d+O$/) })
  it('new party scoring', () => {
    expect(run('QSOP_ME', { state: 'CT' }, [['W1AA', '20m', { qth: 'AND' }]]).points).toBe(2)
    expect(run('QSOP_SC', { state: 'SC' }, [['K1XX', '20m', { qth: 'CT' }], ['W4CAE', '20m', { qth: COUNTIES.SC[0] }]]).score_()).toBe((4 + 2) * 3 + 350)
    expect(run('QSOP_WI', { state: 'CT' }, [['W9FK', '20m', { qth: COUNTIES.WI[0] }]], 'QRP').score_()).toBe(4 + 100)
    expect(run('QSOP_ON', { state: 'CT' }, [['VA3RAC', '20m', { qth: COUNTIES.ON[0] }]]).score_()).toBe(2 + 8)
    expect(run('QSOP_NV', { state: 'CT' }, [['K7AA', '6m', { qth: 'CLA' }, 'USB'], ['K7AA', '20m', { qth: 'CLA' }, 'USB']]).points).toBe(1 + 2)
  })
  it('RUS WW digital counts each mode', () => { const q = (m: string) => ['RA3AA', '40m', { sect: 'MA' }, m] as [string, string, Record<string, string>, string]; const e = run('RUS-WW-DIG', de, [q('RTTY'), q('BPSK63'), q('RTTY')]); expect(e.valid).toBe(2); expect(e.score_()).toBe((6 + 6) * 4) })
  it('BERU first three', () => { const v = (c: string) => [c, '20m', { nr: '1', hq: '' }] as [string, string, Record<string, string>]; const e = run('RSGBBERU', { call: 'G3AA' }, [v('VK2AA'), v('VK2BB'), v('VK2CC'), v('VK2DD'), v('GM3XX')]); expect(e.score_()).toBe(40 + 60); expect(e.check('VK2EE', '20m', 'CW', { nr: '1' }).newMults.length).toBe(0); expect(e.check('VK3EE', '20m', 'CW', { nr: '1' }).newMults.length).toBe(1) })
  it('UK EI', () => { const r = (st: object, c: string, b: string) => run('UKEIDXCW', st, [[c, b, { sect: '1' }]]).points; expect([r(de, 'G3AA', '40m'), r(de, 'F5AA', '20m'), r(de, 'K1XX', '20m'), r({}, 'G3AA', '80m'), r({}, 'W2AA', '20m'), r({ call: 'G3AA' }, 'K1XX', '80m')]).toEqual([4, 1, 2, 8, 1, 8]) })
  it('RCC cup, RDA, TRC', () => {
    expect(run('RCCCUP', de, [['RA3AA', '20m', { exch: 'RCC23' }], ['K1XX', '20m', { exch: '8' }]]).score_()).toBe(15 * 2)
    expect(run('RDAC', de, [['RA3AA', '20m', { sect: 'TB02' }], ['RA3AA', '40m', { sect: 'TB02' }], ['K1XX', '20m', { sect: '3' }]]).score_()).toBe(20)
    expect(run('TRCDX', de, [['OK1AA', '20m', { sect: '5 TRC' }], ['K1XX', '20m', { sect: '3' }]]).score_()).toBe(12 * 3)
  })
  it('low power and FOC', () => { expect(run('RSGBLP', de, [['G3AA/P', '40m', { nr: '1', power: '1W5' }], ['G3BB', '40m', { nr: '1', power: '10W' }], ['G3CC', '40m', { nr: '1', power: 'QRO' }]]).score_()).toBe(30); expect(run('FOCCW', {}, [['G3AA', '40m', { nr: '1234' }], ['DL1XX', '40m', { nr: '0000' }]]).score_()).toBe(1 + 2 + 5) })
  it('more parties', () => {
    expect(run('QSOP_WA', { state: 'CT' }, [['W7DX', '20m', { qth: 'KING' }], ['W7DX', '20m', { qth: 'KING' }, 'USB'], ['W7DX', '40m', { qth: 'KING' }]]).score_()).toBe(8 * run('QSOP_WA', { state: 'CT' }, [['W7DX', '20m', { qth: 'KING' }]]).totals().mults + 1000)
    expect(run('QSOP_CP', { state: 'AB' }, [['VE5AA', '20m', { qth: 'XYZ' }], ['VE4AA', '20m', { qth: 'QRS' }], ['K1XX', '20m', { qth: 'CT' }]]).totals().mults).toBe(3)
    expect(run('QSOP_NY', { state: 'NY' }, [['K2AA', '20m', { qth: 'ALB' }], ['DL1XX', '20m', { qth: 'DX' }]]).score_()).toBe(4 * 2)
    expect(contestById('QSOP_MN')!.sent({ ...me, state: 'CT' }, eng('QSOP_MN').me)).toBe('Sam CT')
  })
  it('0.3.2 leftovers', () => {
    const sc = (id: string, st: object, q: [string, string, Record<string, string>, string?][]) => run(id, st, q).score_()
    expect(sc('RSGB160CW', { call: 'G3AA' }, [['G3BB', '160m', { nr: '1', sect: 'SE' }], ['DL1XX', '160m', { nr: '1' }], ['G3CC', '160m', { nr: '1', sect: 'SE' }]])).toBe(6 + 10)
    expect(run('FDREG1', { call: 'DL1AA/P' }, [['G3BB', '20m', { nr: '1' }], ['K1XX', '20m', { nr: '1' }], ['G3CC/P', '20m', { nr: '1' }], ['K2XX/P', '20m', { nr: '1' }]]).points).toBe(15)
    expect(run('FDREG1', de, [['G3BB', '20m', { nr: '1' }]]).points).toBe(0)
    expect(run('HAMSPIRCW', { ...de, ituz: 28 }, [['DL1XX', '20m', { sect: '28JO' }], ['G3AA', '20m', { sect: '27IO' }], ['K1XX', '20m', { sect: '8FN' }]]).score_()).toBe(9 * 3)
    expect(sc('QSOP_MARAC', {}, [['K2AA/M', '20m', { qth: 'KENT DE' }], ['DL1XX', '20m', { qth: 'DX' }], ['K3AA', '20m', { qth: 'KENT DE' }, 'USB']])).toBe(18 * 2)
    expect(sc('WRTC', { call: 'G3AA' }, [['DL1XX', '20m', { zone: '28' }], ['K1XX', '20m', { zone: '8' }], ['DA0HQ', '20m', { zone: 'DARC' }]])).toBe(9 * 3)
    expect(sc('YV', {}, [['YV5AA', '20m', { nr: '1' }], ['YV1AA', '20m', { nr: '2' }]])).toBe(10 * 3)
    expect(sc('QCWAQSO', {}, [['W2MM', '20m', { ck: '55', name: 'AL', sect: '1' }], ['K3AA', '20m', { ck: '60', name: 'BO', sect: 'PA' }, 'USB']])).toBe(3 * 2 + 100)
    expect(sc('ECLIPSE', {}, [['K3AA', '20m', { grid: 'FN20' }], ['K4AA', '20m', { grid: 'EM73' }, 'USB']])).toBe(3 * 2)
    const h = (a: number) => COUNTIES.AC?.[a] ?? 'ABC'
    expect(run('QSOP_AC', { state: 'NS' }, [['VE9AA', '20m', { qth: h(0) }], ['VO1ACQ', '20m', { qth: h(0) }], ['K1XX', '20m', { qth: 'CT' }], ['W3AA', '20m', { qth: 'DC' }]]).score_()).toBe(4 * 4 + 5)
  })
})
