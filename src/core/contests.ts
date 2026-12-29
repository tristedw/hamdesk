import { F, M, isWVE, isUS, same, sameCont, low, isStateProv, type ContestDef, type Ctx, type Field, type Per, type Side, type MultDef, type Totals } from './contest.ts'
import { HF, HF5, VHF, WARC } from './bands.ts'
import * as S from './sections.ts'
import { COUNTIES } from './counties.ts'
import type { ModeGroup, Station } from './types.ts'

const CW: ModeGroup[] = ['CW'], PH: ModeGroup[] = ['PH'], DG: ModeGroup[] = ['DG'], ALL: ModeGroup[] = ['CW', 'PH', 'DG'], MIX: ModeGroup[] = ['CW', 'PH']
const NUM = /^\d+$/
const nr = () => '#'
const zone = (st: Station, me: Side) => String(st.cqz || me.cqz || '')
const itu = (st: Station, me: Side) => String(st.ituz || me.ituz || '')
const grid4 = (st: Station) => st.grid.slice(0, 4).toUpperCase()
const grid6 = (st: Station) => st.grid.slice(0, 6).toUpperCase()
const stateOr = (alt: (st: Station, me: Side) => string) => (st: Station, me: Side) => (isWVE(me) || me.p === 'KH6' || me.p === 'KL') && st.state ? st.state : alt(st, me)

type Opt = Partial<ContestDef> & Pick<ContestDef, 'points'>
const list: ContestDef[] = []
function add(id: string, name: string, kind: ContestDef['kind'], cab: string, o: Opt) {
  list.push({ modes: ALL, bands: HF, dupe: 'band', fields: [F.nr], mults: [], sent: nr, trust: 'check', ...o, id, name, kind, cab, adif: cab })
}
/** Same rules run once per mode under separate names. */
function pair(id: string, name: string, cab: string, o: Opt) {
  add(id + 'CW', name + ' CW', 'hf', cab + '-CW', { ...o, modes: CW })
  add(id + 'SSB', name + ' SSB', 'hf', cab + '-SSB', { ...o, modes: PH })
}

const contPts = (home: number, cont: number, dx: number) => (c: Ctx) => (same(c) ? home : sameCont(c) ? cont : dx)
const km = (per: number, base = 1) => (c: Ctx) => { const d = c.km(); return d === null ? 0 : base + Math.floor(d / per) }
const modePts = (ph: number, cw: number, dg = cw) => (c: Ctx) => (c.mode === 'PH' ? ph : c.mode === 'CW' ? cw : dg)

// ---- general logging
const free: Opt = { points: () => 1, bands: [...HF, ...WARC, ...VHF, '4m', '630m', '2190m'], dupe: 'bm', trust: 'good', sent: () => '' }
add('DX', 'Everyday log', 'general', 'DX', { ...free, fields: [F.any('name', 'Name', 10, true), F.any('qth', 'QTH', 10, true), F.any('comment', 'Comment', 16, true)], mults: [{ ...M.dxcc('all'), free: true }] })
add('DXPEDITION', 'DXpedition', 'general', 'DXPEDITION', { ...free, fields: [F.any('comment', 'Comment', 14, true)] })
add('DXSERIAL', 'Everyday log with serials', 'general', 'DXSERIAL', { ...free, sent: nr, fields: [{ ...F.nr, opt: true }, F.any('comment', 'Comment', 14, true)] })
add('DXSATELLIT', 'Satellite log', 'general', 'SATELLITE', { ...free, fields: [{ ...F.grid, opt: true }, F.any('sat', 'Satellite', 8, true)], sent: grid4, mults: [{ ...M.grid4('all'), free: true }] })
add('VHFDX', 'VHF log', 'general', 'VHFDX', { ...free, bands: VHF, fields: [{ ...F.grid, opt: true }, F.any('comment', 'Comment', 12, true)], sent: grid4, mults: [{ ...M.grid4('band'), free: true }] })
add('VHFSERIAL', 'VHF log with serials', 'general', 'VHFSERIAL', { ...free, bands: VHF, fields: [{ ...F.nr, opt: true }, { ...F.grid, opt: true }], sent: st => '# ' + grid6(st) })
add('POTA', 'Parks on the Air', 'general', 'POTA', { ...free, bands: [...HF, ...WARC, ...VHF], fields: [F.any('ref', 'Their park', 9, true), F.any('state', 'State', 4, true)], sent: stateOr(() => '') })

// ---- CQ
pair('CQWW', 'CQ World Wide DX', 'CQ-WW', {
  fields: [F.cqz], sent: zone, trust: 'good', wae: true, hours: 48,
  points: c => (same(c) ? 0 : !sameCont(c) ? 3 : c.me.cont === 'NA' ? 2 : 1), mults: [M.zone(), M.wae()],
})
pair('CQWPX', 'CQ WPX', 'CQ-WPX', {
  fields: [F.nr], trust: 'good', hours: 48, offTime: 60, mults: [M.wpx()],
  points: c => (same(c) ? 1 : !sameCont(c) ? (low(c) ? 6 : 3) : c.me.cont === 'NA' ? (low(c) ? 4 : 2) : low(c) ? 2 : 1),
})
pair('CQ160', 'CQ 160 Meter', 'CQ-160', {
  bands: ['160m'], trust: 'good', wae: true, hours: 48, offTime: 30,
  fields: [{ ...F.sect('State or zone', [...S.STATES48, 'DC', ...S.PROVS], /^\d{1,2}$/), w: 5 }], sent: stateOr(zone),
  points: c => (!c.th.p ? 5 : same(c) ? 2 : sameCont(c) ? 5 : 10),
  mults: [M.list('States and provinces', [...S.STATES48, 'DC', ...S.PROVS], 'all'), { ...M.wae('all'), key: c => (isWVE(c.th) ? null : c.th.pw || null) }],
})
add('CQWWVHF', 'CQ WW VHF', 'vhf', 'CQ-VHF', { bands: ['6m', '2m'], fields: [F.grid], sent: grid4, noRst: true, trust: 'good', points: c => (c.band === '6m' ? 1 : 2), mults: [M.grid4()], dupeX: c => (/\/R$/.test(c.th.call) ? c.x.grid ?? '' : '') })
add('CQWWRTTY', 'CQ WW RTTY', 'digi', 'CQ-WW-RTTY', {
  modes: DG, bands: HF5, wae: true, trust: 'good', hours: 48, sent: (st, me) => zone(st, me) + (isWVE(me) && st.state ? ' ' + st.state : ''),
  fields: [F.cqz, { ...F.sect('State', [...S.STATES48, 'DC', ...S.PROVS]), opt: true }],
  points: contPts(1, 2, 3), mults: [M.zone(), M.wae(), M.list('States and provinces', [...S.STATES48, 'DC', ...S.PROVS], 'band', 'sect', c => isWVE(c.th))],
})
add('CQWPXRTTY', 'CQ WPX RTTY', 'digi', 'CQ-WPX-RTTY', { modes: DG, bands: HF5, trust: 'good', hours: 48, offTime: 60, points: c => (same(c) ? 1 : sameCont(c) ? 2 : 3) * (c.band === '80m' || c.band === '40m' ? 2 : 1), mults: [M.wpx()] })
add('WWDIGI', 'World Wide Digi DX', 'digi', 'WW-DIGI', { modes: DG, digi: 'FT8', fields: [F.grid], sent: grid4, noRst: true, trust: 'good', hours: 24, points: km(3000), mults: [M.field()] })

// ---- ARRL
const SPX = [...S.STATES48, 'DC', ...S.PROVS]
pair('ARRLDX', 'ARRL International DX', 'ARRL-DX', {
  trust: 'good', hours: 48,
  fields: me => (isWVE(me) ? [{ ...F.any('power', 'Power', 5), t: 'power' }] : [F.sect('State', SPX)]),
  sent: (st, me) => (isWVE(me) ? st.state : st.power || 'KW'),
  ok: c => isWVE(c.me) !== isWVE(c.th), points: c => (isWVE(c.me) !== isWVE(c.th) ? 3 : 0),
  mults: [{ name: 'Mults', per: 'band', show: 'cty', key: c => (isWVE(c.me) ? (isWVE(c.th) ? null : c.th.p || null) : isStateProv(c.x.sect) ? S.normState(c.x.sect.toUpperCase()) : null) }],
})
add('ARRL10M', 'ARRL 10 Meter', 'hf', 'ARRL-10', {
  modes: MIX, bands: ['10m'], dupe: 'bm', trust: 'good', hours: 36, sent: stateOr(nr),
  fields: [F.sect('State or nr', [...S.STATES, 'DC', ...S.PROVS, ...S.XE_STATES], /^(\d+|R[123])$/)],
  points: modePts(2, 4),
  mults: [M.list('States and provinces', [...S.STATES, 'DC', ...S.PROVS, ...S.XE_STATES], 'mode', 'sect', c => isUS(c.th) || c.th.p === 'VE' || c.th.p === 'XE'),
    { ...M.dxcc('mode'), key: c => (isUS(c.th) || c.th.p === 'VE' || c.th.p === 'XE' ? null : c.th.p || (/^R[123]$/.test(c.x.sect ?? '') ? c.x.sect : null)) }],
})
add('ARRL160', 'ARRL 160 Meter', 'hf', 'ARRL-160', {
  modes: CW, bands: ['160m'], trust: 'good', hours: 42, sent: (st, me) => (isUS(me) || me.p === 'VE' ? st.section : ''),
  fields: [{ ...F.sect('Section', S.ARRL_SECTIONS), opt: true }], ok: c => isWVE(c.me) || isUS(c.me) || isWVE(c.th) || isUS(c.th),
  points: c => (isUS(c.th) || c.th.p === 'VE' || S.ARRL_SECTIONS.includes(c.x.sect?.toUpperCase()) ? 2 : 5),
  mults: [M.list('Sections', S.ARRL_SECTIONS, 'all'), { ...M.dxcc('all'), key: c => (c.x.sect && S.ARRL_SECTIONS.includes(c.x.sect.toUpperCase()) ? null : isUS(c.th) || c.th.p === 'VE' ? null : c.th.p || null) }],
})
const ss: Opt = {
  noRst: true, dupe: 'all', trust: 'good', hours: 30, offTime: 30, sent: st => `# ${st.power || 'A'} ${st.call} ${st.licenseYear.slice(-2)} ${st.section}`,
  fields: [{ ...F.nr, w: 5 }, { k: 'prec', label: 'Prec', t: 'prec', w: 2 }, { k: 'ck', label: 'Check', t: 'ck', w: 3 }, F.sect('Section', S.ARRL_SECTIONS)],
  points: () => 2, mults: [M.list('Sections', S.ARRL_SECTIONS, 'all')],
}
add('SSCW', 'ARRL Sweepstakes CW', 'hf', 'ARRL-SS-CW', { ...ss, modes: CW })
add('SSSSB', 'ARRL Sweepstakes SSB', 'hf', 'ARRL-SS-SSB', { ...ss, modes: PH })
const fdFields = [{ k: 'cls', label: 'Class', t: 'cls', w: 4 } as Field, F.sect('Section', S.ARRL_SECTIONS, /^(DX|MX)$/)]
const pwrMult = (p: string) => (p === 'QRP' ? 5 : p === 'LOW' ? 2 : 1)
const fd: Opt = {
  modes: ALL, bands: [...HF, ...VHF], dupe: 'bm', fields: fdFields, noRst: true, trust: 'good', hours: 27, sent: st => `1D ${st.section}`, points: modePts(1, 2),
  mults: [{ ...M.list('Sections', S.ARRL_SECTIONS, 'all'), free: true }], final: t => t.points * pwrMult(t.power) + t.bonus, hint: 'Set bonus points in the log settings.',
}
add('FD', 'ARRL Field Day', 'hf', 'ARRL-FIELD-DAY', fd)
add('FDGOTA', 'ARRL Field Day GOTA', 'hf', 'ARRL-FIELD-DAY-GOTA', fd)
add('WFD', 'Winter Field Day', 'hf', 'WFD', {
  ...fd, bands: [...HF, ...VHF], sent: st => `1H ${st.section}`, trust: 'good', mults: [{ ...M.list('Sections', S.ARRL_SECTIONS, 'all'), free: true }],
  final: (t, c) => t.points * (Number(c.opt.objectives) || 1) + t.bonus, hint: 'Set the objective multiplier in the log settings.',
})
add('ARRLRTTY', 'ARRL RTTY Roundup', 'digi', 'ARRL-RTTY', {
  modes: DG, bands: HF5, trust: 'good', hours: 30, offTime: 30, sent: stateOr(nr), points: () => 1, fields: [F.sect('State or nr', SPX, NUM)],
  mults: [M.list('States and provinces', SPX, 'all', 'sect', c => isWVE(c.th)), { ...M.dxcc('all'), key: c => (isWVE(c.th) ? null : c.th.p || null) }],
})
add('FTROUNDUP', 'FT Roundup', 'digi', 'FT-ROUNDUP', { ...list.at(-1)!, digi: 'FT8' })
add('ARRLIDC', 'ARRL International Digital', 'digi', 'ARRL-DIGI', { modes: DG, digi: 'FT8', bands: [...HF, '6m'], fields: [F.grid], sent: grid4, noRst: true, trust: 'good', hours: 30, offTime: 30, points: km(500), final: t => t.points })
const XEA = ['XE1', 'XE2', 'XE3', 'XF1', 'XF4']
/** licensed this year or in the two before it */
const rookie = (c: Ctx, y = '') => /\d\d$/.test(y) && (new Date(c.ts).getUTCFullYear() - +y.slice(-2) + 100) % 100 <= 2
for (const [id, n, m] of [['RRCW', 'CW', CW], ['RRSSB', 'SSB', PH], ['RRRTTY', 'RTTY', DG]] as [string, string, ModeGroup[]][])
  add(id, `ARRL Rookie Roundup ${n}`, 'hf', 'ARRL-RR-' + n, { modes: m, bands: m === CW ? HF5 : HF5, noRst: true, dupe: 'band', sent: st => `${st.name} ${st.licenseYear.slice(-2)} ${st.state || 'DX'}`, fields: [F.name, { k: 'ck', label: 'Year', t: 'ck', w: 3 }, F.sect('State', [...S.STATES, 'DC', ...S.PROVS, ...XEA], /^DX$/)], points: c => { const a = rookie(c, c.st.licenseYear), b = rookie(c, c.x.ck); return a && b ? 2 : a || b ? 1 : 0 }, mults: [M.list('States and provinces', [...S.STATES, 'DC', ...S.PROVS, ...XEA, 'DX'], 'all')], trust: 'good' })
add('ARRL-SCR', 'ARRL School Club Roundup', 'hf', 'ARRL-SCR', { dupe: 'bm', fields: [{ k: 'cls', label: 'Class', t: 'sect', list: ['I', 'C', 'S'], w: 2 }, F.sect('State', [...S.STATES, 'DC', ...S.PROVS], /^[A-Z0-9]{1,4}$/)], sent: st => `I ${st.state}`, points: modePts(1, 2), mults: [M.list('States and provinces', [...S.STATES, 'DC', ...S.PROVS], 'all'), { ...M.dxcc('all'), key: c => (isUS(c.th) || c.th.p === 'VE' ? null : c.th.p || null) }, { ...M.call(), name: 'Clubs', key: c => (c.x.cls?.toUpperCase() === 'C' ? c.th.call : null) }, { ...M.call(), name: 'Schools', key: c => (c.x.cls?.toUpperCase() === 'S' ? c.th.call : null) }], final: t => t.points * (t.byMult[0] + t.byMult[1] + 2 * t.byMult[2] + 5 * t.byMult[3]) + t.bonus, trust: 'good' })

const vhfPts = (m: Record<string, number>, rest: number) => (c: Ctx) => m[c.band] ?? rest
const roverDupe = (c: Ctx) => (/\/R$/.test(c.th.call) ? (c.x.grid ?? '').slice(0, 4).toUpperCase() : '')
const vhfBase = { fields: [F.grid], sent: grid4, noRst: true, mults: [M.grid4()], dupeX: roverDupe, trust: 'good' as const, hours: 33 }
add('ARRLVHFJAN', 'ARRL January VHF', 'vhf', 'ARRL-VHF-JAN', { ...vhfBase, bands: VHF, points: vhfPts({ '6m': 1, '2m': 1, '1.25m': 2, '70cm': 2, '33cm': 4, '23cm': 4 }, 8) })
add('ARRLVHFJUN', 'ARRL June VHF', 'vhf', 'ARRL-VHF-JUN', { ...vhfBase, bands: VHF, points: vhfPts({ '6m': 1, '2m': 1, '1.25m': 2, '70cm': 2, '33cm': 3, '23cm': 3 }, 4) })
add('ARRLVHFSEP', 'ARRL September VHF', 'vhf', 'ARRL-VHF-SEP', { ...vhfBase, bands: VHF, points: vhfPts({ '6m': 1, '2m': 1, '1.25m': 2, '70cm': 2, '33cm': 3, '23cm': 3 }, 4) })
add('ARRL222', 'ARRL 222 MHz and Up Distance', 'vhf', 'ARRL-222', { ...vhfBase, trust: 'good', bands: VHF.slice(2), sent: grid6, mults: [], points: c => Math.max(1, Math.round(c.km() ?? 0)) * ({ '1.25m': 2, '70cm': 1, '33cm': 4, '23cm': 2, '13cm': 6, '9cm': 10, '5cm': 10, '3cm': 6 }[c.band] ?? 20), final: t => t.points })
add('ARRL10GHz', 'ARRL 10 GHz and Up', 'vhf', 'ARRL-10-GHZ', { ...vhfBase, trust: 'good', bands: VHF.slice(9), sent: grid6, dupeX: c => (c.x.grid ?? '') + c.myQth, points: c => Math.round(c.km() ?? 0) * (VHF.indexOf(c.band) - 8 > 5 ? 5 : VHF.indexOf(c.band) - 8), mults: [{ ...M.call('band'), name: 'Unique calls' }], final: t => t.points + t.mults * 100 })

// ---- NCJ, CWops and other North American
const NAMULT = [...S.STATES, 'DC', ...S.PROVS]
const naKey = (c: Ctx) => { const v = S.normState((c.x.sect ?? '').toUpperCase()); if (NAMULT.includes(v)) return v; return c.th.cont === 'NA' && !isWVE(c.th) ? c.th.p : null }
const naqp: Opt = { bands: HF, noRst: true, trust: 'good', hours: 12, offTime: 30, sent: st => `${st.name} ${st.state}`.trim(), fields: [F.name, { ...F.any('sect', 'State', 5, true) }], points: () => 1, mults: [{ name: 'States and countries', per: 'band', show: 'sect', list: NAMULT, key: naKey }] }
add('NAQPCW', 'North American QSO Party CW', 'hf', 'NAQP-CW', { ...naqp, modes: CW })
add('NAQPSSB', 'North American QSO Party SSB', 'hf', 'NAQP-SSB', { ...naqp, modes: PH })
add('NAQPRTTY', 'North American QSO Party RTTY', 'digi', 'NAQP-RTTY', { ...naqp, modes: DG, bands: HF5 })
const sprint: Opt = { noRst: true, trust: 'good', hours: 4, sent: st => `# ${st.name} ${st.state}`.trim(), fields: [F.nr, F.name, { ...F.any('sect', 'State', 5) }], points: () => 1, mults: [{ name: 'States and countries', per: 'all', show: 'sect', list: NAMULT, key: naKey }] }
add('SPRINTCW', 'NA Sprint CW', 'hf', 'NA-SPRINT-CW', { ...sprint, modes: CW, bands: ['80m', '40m', '20m'] })
add('SPRINTSSB', 'NA Sprint SSB', 'hf', 'NA-SPRINT-SSB', { ...sprint, modes: PH, bands: ['80m', '40m', '20m'] })
add('SPRINTRTTY', 'NA Sprint RTTY', 'digi', 'NA-SPRINT-RTTY', { ...sprint, modes: DG, bands: ['80m', '40m', '20m'] })
add('SPRINTNS', 'NCCC Sprint', 'hf', 'NS', { ...sprint, modes: ALL, mults: [{ name: 'States and countries', per: 'band', show: 'sect', list: NAMULT, key: naKey }], hours: 1 })
add('SPRINTLADD', 'NCCC Sprint Ladder', 'hf', 'NSL', { ...sprint, modes: ALL, dupeGap: 1, mults: [{ name: 'States and countries', per: 'band', show: 'sect', list: NAMULT, key: naKey }], hours: 1, trust: 'good' })
add('CWOPS', 'CWops CWT', 'hf', 'CW-OPS', { modes: CW, noRst: true, hours: 1, trust: 'good', sent: st => `${st.name} ${st.club || st.state}`.trim(), fields: [F.name, F.any('nr', 'Nr or state', 6)], points: () => 1, mults: [M.call()] })
add('CWOPSOPEN', 'CW Open', 'hf', 'CW-OPEN', { modes: CW, noRst: true, hours: 4, trust: 'good', sent: st => `# ${st.name}`, fields: [F.nr, F.name], points: () => 1, mults: [M.call()] })
add('SST', 'K1USN Slow Speed Test', 'hf', 'K1USN-SST', { modes: CW, bands: HF, noRst: true, hours: 1, sent: st => `${st.name} ${st.state}`.trim(), fields: [F.name, F.any('sect', 'State', 5)], points: () => 1, mults: [{ name: 'States and countries', per: 'band', show: 'sect', key: c => (isWVE(c.th) ? S.normState((c.x.sect ?? '').toUpperCase()) || null : c.th.p || null) }], trust: 'good' })
add('MST', 'ICWC Medium Speed Test', 'hf', 'ICWC-MST', { modes: CW, noRst: true, hours: 1, sent: st => `${st.name} #`, fields: [F.name, F.nr], points: () => 1, mults: [M.call()], trust: 'good' })
add('STEWPERRY', 'Stew Perry Topband', 'hf', 'STEW-PERRY', { modes: CW, bands: ['160m'], noRst: true, fields: [F.grid], sent: grid4, trust: 'good', points: km(500), final: t => t.points * ({ QRP: 4, LOW: 2 }[t.power] ?? 1) })
add('XMAS', 'DARC Christmas', 'hf', 'DARC-XMAS', { modes: MIX, bands: ['80m', '40m'], dupe: 'bm', fields: [F.nr, F.any('dok', 'DOK', 5, true)], points: () => 1, trust: 'good', mults: [M.any('DOK', 'dok', 'bm', c => (c.x.dok ?? '').toUpperCase() !== 'NM'), M.wpx('bm')] })
/** 5W, 250MW, 1W5, 100 */
const watts = (s = '') => {
  const h = s.toUpperCase().match(/^(\d+)W(\d+)$/)
  if (h) return +`${h[1]}.${h[2]}`
  const m = s.toUpperCase().match(/^([\d.]+)\s*(MW|W)?$/); return m ? +m[1] / (m[2] === 'MW' ? 1000 : 1) : null
}
add('ARCI', 'QRP ARCI', 'hf', 'QRP-ARCI', { modes: CW, fields: [F.any('sect', 'State', 5), F.any('nr', 'Member nr or power', 6)], sent: st => `${st.state} ${st.power || '5W'}`, points: c => (NUM.test(c.x.nr ?? '') ? 5 : sameCont(c) ? 2 : 4), mults: [M.any('States and countries', 'sect', 'band')], final: (t, c) => { const w = watts(c.st.power) ?? (t.power === 'QRP' ? 5 : 100); return t.points * t.mults * (w > 5 ? 1 : w > 1 ? 7 : w > 0.25 ? 10 : w > 0.055 ? 15 : 20) + t.bonus }, trust: 'good', hint: 'Put your real power in the station setup, like 5W or 250MW. It sets the power multiplier.' })
add('QCWAQSO', 'QCWA QSO Party', 'hf', 'QCWA', { dupe: 'bm', fields: [{ k: 'ck', label: 'Year', t: 'ck', w: 3 }, F.name, F.any('sect', 'Chapter or state', 5)], sent: st => `${st.licenseYear.slice(-2)} ${st.name} ${st.state}`, bands: [...HF, '6m'], points: modePts(1, 2), bonusEach: { W2MM: 100 }, mults: [M.any('Chapters', 'sect', 'all')], trust: 'good', hint: 'CW and digital on one band count as one mode. Work a station on just one of them.' })
add('EQSO', 'Elecraft QSO Party', 'hf', 'ELECRAFT', { fields: [F.any('sect', 'State', 5), F.any('nr', 'Rig or power', 7)], sent: st => `${st.state} ${st.power}`, points: () => 1, mults: [M.any('States', 'sect', 'band')], trust: 'basic' })

// ---- IARU, IOTA
add('IARU', 'IARU HF Championship', 'hf', 'IARU-HF', {
  modes: MIX, dupe: 'bm', fields: [{ ...F.ituz, label: 'Zone or HQ', w: 6 }], sent: itu, trust: 'good', hours: 24,
  points: c => { const z = c.x.zone ?? ''; if (z && !NUM.test(z)) return 1; return +z === +itu(c.st, c.me) ? 1 : sameCont(c) ? 3 : 5 },
  mults: [{ ...M.zone('band', 90), name: 'ITU zones' }, { name: 'HQ', per: 'band', show: 'other', key: c => (c.x.zone && !NUM.test(c.x.zone) ? c.x.zone.toUpperCase() : null) }],
})
add('WRTC', 'WRTC', 'hf', 'WRTC', { ...list.at(-1)!, bands: HF5, points: c => (c.th.cont === 'EU' ? 2 : 5), mults: [{ ...M.dxcc(), key: c => (c.x.zone && !NUM.test(c.x.zone) ? null : c.th.p || null) }, list.at(-1)!.mults[1]], trust: 'good', hint: 'Points are from the 2026 rules, for teams in England.' })
add('IOTA', 'RSGB IOTA', 'hf', 'RSGB-IOTA', {
  modes: MIX, bands: HF5, dupe: 'bm', hours: 24, sent: () => '#', fields: [F.nr, F.any('iota', 'IOTA ref', 6, true)],
  points: c => { const r = (c.x.iota ?? '').replace('-', '').toUpperCase(), mine = (c.exS.match(/[A-Z]{2}-?\d{3}/i)?.[0] ?? '').replace('-', '').toUpperCase(); if (mine) return r && r !== mine ? 15 : 5; return r ? 15 : 2 },
  mults: [{ name: 'Islands', per: 'bm', show: 'other', key: c => { const m = (c.x.iota ?? '').toUpperCase().match(/^([A-Z]{2})-?(\d{3})$/); return m ? `${m[1]}-${m[2]}` : null } }], trust: 'good',
})

/** call areas count as their own mult in these places */
const AREAS = /^(K|VE|VK|ZL|ZS|JA|PY|LU|CE|UA9|BY|YB)$/
const area = (l: string[] | RegExp) => (c: Ctx) => ((Array.isArray(l) ? l.includes(c.th.p) : l.test(c.th.p)) ? c.th.p + (c.th.call.replace(/\/.*$/, '').match(/\d/)?.[0] ?? '') : null)
const areaOrCty = (l: string[] | RegExp) => (c: Ctx) => area(l)(c) ?? (c.th.p || null)
const EU27 = new Set(['ON', 'DL', 'F', 'TK', 'PA', 'I', 'IS', 'EA', 'EA6', 'SP', 'OK', 'OM', 'HA', 'LZ', 'YO', 'S5', '9A', 'OE', 'SM', 'OH', 'OH0', 'OJ0', 'OZ', 'EI', 'SV', 'SV5', 'SV9', 'SV/a', 'CT', 'CU', 'LX', 'ES', 'YL', 'LY', '5B', '9H'])

// ---- contests with a home side
interface Home { p: string[]; label: string; list?: string[]; homePts?: (c: Ctx) => number; dxPts?: (c: Ctx) => number; per?: Per; sentHome: (st: Station) => string; o?: Partial<ContestDef>; dxDist?: (c: Ctx) => string | null; openToAll?: boolean; cty?: (c: Ctx) => string | null }
function home(id: string, name: string, cab: string, h: Home, kind: ContestDef['kind'] = 'hf') {
  const at = (s: Side) => h.p.includes(s.p)
  const v = (c: Ctx) => { const s = (c.x.sect ?? '').toUpperCase().replace(/^\d+\s*/, ''); return s && !NUM.test(s) ? s : null }
  add(id, name, kind, cab, {
    fields: [F.sect(h.label + ' or nr', h.list, /^\d+( ?[A-Z0-9]+)?$/)], sent: (st, me) => (at(me) ? h.sentHome(st) : '#'), modes: MIX, dupe: 'bm', bands: HF, hours: 24,
    points: c => { const a = at(c.me), b = at(c.th); if (!a && !b && !h.openToAll) return 0; return a ? (h.homePts ?? contPts(1, 1, 3))(c) : (h.dxPts ?? (() => 3))(c) },
    ok: h.openToAll ? undefined : c => at(c.me) || at(c.th),
    mults: [
      { name: h.label, per: h.per ?? 'band', list: h.list, show: 'sect', key: c => (at(c.th) ? (h.dxDist?.(c) ?? v(c)) : null) },
      { name: 'Countries', per: h.per ?? 'band', show: 'cty', key: c => ((at(c.me) || h.openToAll) && !at(c.th) ? (h.cty ? h.cty(c) : c.th.pw || c.th.p || null) : null) },
    ],
    ...h.o,
  })
}
const st = (s: Station) => s.state
home('SPDX', 'SP DX', 'SP-DX', { p: ['SP'], label: 'Province', list: S.SP_PROV, sentHome: st, homePts: contPts(0, 1, 3), o: { trust: 'good' } })
home('SPDXRTTY', 'SP DX RTTY', 'SPDX-RTTY', { p: ['SP'], label: 'Province', list: S.SP_PROV, sentHome: st, openToAll: true, homePts: contPts(2, 5, 10), dxPts: contPts(2, 5, 10), o: { trust: 'good', hint: 'From an older copy of the rules.', modes: DG, bands: HF5, mults: [{ ...M.list('Provinces', S.SP_PROV), key: c => (c.th.p === 'SP' && S.SP_PROV.includes((c.x.sect ?? '').toUpperCase()) ? c.x.sect.toUpperCase() : null) }, M.dxcc(), { name: 'Continents', per: 'all', show: 'other', key: c => c.th.cont || null }], final: t => t.points * (t.byMult[0] + t.byMult[1]) * t.byMult[2] } }, 'digi')
home('PACC', 'PACC', 'PACC', { p: ['PA'], label: 'Province', list: S.PA_PROV, sentHome: st, homePts: () => 1, dxPts: () => 1, per: 'bm', cty: areaOrCty(['K', 'VE', 'VK', 'ZL', 'ZS', 'JA', 'PY', 'LU', 'CE', 'UA9']), o: { trust: 'good' } })
home('ARIDX', 'ARI International DX', 'ARI-DX', { p: ['I', 'IS'], label: 'Province', sentHome: st, openToAll: true, homePts: c => (['I', 'IS'].includes(c.th.p) ? 10 : sameCont(c) ? 1 : 3), dxPts: c => (['I', 'IS'].includes(c.th.p) ? 10 : same(c) ? 0 : sameCont(c) ? 1 : 3), o: { modes: ALL, trust: 'good' } })
home('HELVETIA', 'Helvetia', 'HELVETIA', { p: ['HB'], label: 'Canton', list: S.HB_CANTONS, sentHome: s => '# ' + s.state, homePts: contPts(1, 1, 3), dxPts: () => 3, o: { hint: 'USKA changed these rules in 2026. Check the points before you send the log.' } })
home('HADX', 'Hungarian DX', 'HA-DX', { p: ['HA'], label: 'County', sentHome: st, openToAll: true, homePts: contPts(2, 5, 10), dxPts: c => (c.th.p === 'HA' ? 10 : same(c) ? 2 : sameCont(c) ? 2 : 5), o: { trust: 'good' } })
home('OKOMDX', 'OK/OM DX CW', 'OK-OM-DX', { p: ['OK', 'OM'], label: 'District', sentHome: st, openToAll: true, homePts: c => (same(c) ? 2 : sameCont(c) ? 3 : 5), dxPts: c => (['OK', 'OM'].includes(c.th.p) ? 10 : same(c) ? 1 : sameCont(c) ? 3 : 5), o: { modes: CW, dupe: 'band', trust: 'good' } })
home('LZDX', 'LZ DX', 'LZ DX', { p: ['LZ'], label: 'District or ITU zone', list: S.LZ_DIST, sentHome: st, openToAll: true, homePts: contPts(1, 1, 3), dxPts: c => (c.th.p === 'LZ' ? 10 : sameCont(c) ? 1 : 3), o: { trust: 'good', bands: HF5, sent: (s, me) => (me.p === 'LZ' ? s.state : itu(s, me)), mults: [{ ...M.list('Districts', S.LZ_DIST, 'band'), key: c => (c.me.p !== 'LZ' && S.LZ_DIST.includes((c.x.sect ?? '').toUpperCase()) ? c.x.sect.toUpperCase() : null) }, { ...M.dxcc(), key: c => (c.me.p === 'LZ' ? c.th.p || null : null) }, { ...M.zone('band', 90), name: 'ITU zones', key: c => (NUM.test(c.x.sect ?? '') ? String(+c.x.sect) : null) }] } })
home('YOHFDX', 'YO DX HF', 'YO-DX-HF', { p: ['YO'], label: 'District', list: S.YO_DIST, sentHome: st, openToAll: true, homePts: contPts(0, 4, 8), dxPts: c => (c.th.p === 'YO' ? 8 : same(c) ? 1 : sameCont(c) ? 2 : 4), o: { trust: 'good', mults: [{ ...M.list('Districts', S.YO_DIST, 'band'), key: c => { const v = (c.x.sect ?? '').toUpperCase(); return c.me.p !== 'YO' && c.th.p === 'YO' && S.YO_DIST.includes(v) ? v : null } }, { ...M.dxcc(), key: c => (c.me.p === 'YO' && c.th.p === 'YO' ? null : c.th.p || null) }] } })
home('UKRAINDX', 'Ukrainian DX', 'UKRAINIAN DX', { p: ['UR'], label: 'Oblast', sentHome: st, openToAll: true, homePts: contPts(1, 2, 3), dxPts: c => (c.th.p === 'UR' ? 10 : same(c) ? 1 : sameCont(c) ? 2 : 3), o: { modes: ALL, wae: true, trust: 'good', mults: [{ name: 'Oblasts', per: 'band', show: 'sect', key: c => { const v = (c.x.sect ?? '').toUpperCase(); return c.me.p !== 'UR' && c.th.p === 'UR' && v && !NUM.test(v) ? v : null } }, M.wae()] } })
home('RUSSIANDX', 'Russian DX', 'RDXC', { p: ['UA', 'UA9', 'UA2'], label: 'Oblast', sentHome: st, openToAll: true, homePts: contPts(2, 3, 5), dxPts: c => (['UA', 'UA9', 'UA2'].includes(c.th.p) ? 10 : same(c) ? 2 : sameCont(c) ? 3 : 5), o: { trust: 'good' } })
home('UNDX', 'Kazakhstan DX', 'UN-DX', { p: ['UN'], label: 'District', sentHome: st, openToAll: true, homePts: contPts(2, 3, 5), dxPts: c => (c.th.p === 'UN' ? 10 : contPts(2, 3, 5)(c)), o: { trust: 'good' } })
home('HOLYLAND', 'Holyland DX', 'HOLYLAND', { p: ['4X'], label: 'Area', sentHome: s => s.state, homePts: () => 2, dxPts: c => (low(c) ? 2 : 1), o: { modes: ALL, trust: 'good' } })
const CTS = ['CT', 'CT3', 'CU']
home('PORTUGAL', 'Portugal Day', 'PORTUGAL-DAY', { p: ['CT', 'CT3', 'CU'], label: 'District', sentHome: st, openToAll: true, homePts: c => (CTS.includes(c.th.p) ? 5 : 1), dxPts: c => (CTS.includes(c.th.p) ? 10 : sameCont(c) ? 1 : 2), o: { bands: HF5, trust: 'good', final: t => t.points * (5 * t.byMult[0] + t.byMult[1]) } })
const trc = (c: Ctx) => /TRC$/i.test((c.x.sect ?? '').trim())
add('TRCDX', 'TRC DX', 'hf', 'TRC-DX', { modes: MIX, dupe: 'bm', fields: [F.any('sect', 'Nr or nr TRC', 8)], sent: s => (s.club.toUpperCase() === 'TRC' ? '# TRC' : '#'), points: c => (trc(c) ? (c.st.club.toUpperCase() === 'TRC' ? 1 : 10) : sameCont(c) ? 1 : 2), mults: [M.dxcc('bm'), { ...M.dxcc('bm'), name: 'TRC countries', key: c => (trc(c) ? c.th.p || null : null) }], trust: 'good', hint: 'TRC members: put TRC in the club field of the station setup.' })
const FR = ['F', 'TK', 'FG', 'FM', 'FY', 'FR', 'FH', 'FP', 'FK', 'FO', 'FW', 'FS', 'FJ']
for (const [m, n] of [['CW', 'CW'], ['SSB', 'SSB']] as const) {
  const mo = m === 'CW' ? CW : PH
  home('REF' + m, `REF ${n}`, 'REF-' + m, { p: FR, label: 'Department', sentHome: st, homePts: c => (!c.th.p ? 3 : FR.includes(c.th.p) ? (sameCont(c) ? 6 : 15) : sameCont(c) ? 1 : 2), dxPts: c => (sameCont(c) ? 1 : 3), o: { modes: mo, bands: HF5, trust: 'good', fields: [F.any('sect', 'Dept or nr', 5)], mults: [{ name: 'Departments', per: 'band', show: 'other', key: c => (c.th.p === 'F' || c.th.p === 'TK' ? (c.x.sect ?? '').toUpperCase() || null : null) }, { name: 'Countries', per: 'band', show: 'cty', key: c => (c.th.p === 'F' || c.th.p === 'TK' || (!FR.includes(c.me.p) && !FR.includes(c.th.p)) ? null : c.th.p || null) }] } })
  home('UBA' + m, `UBA DX ${n}`, 'UBA-DX-' + m, { p: ['ON'], label: 'Section', sentHome: s => '# ' + (s.section || 'XXX'), openToAll: true, homePts: c => (c.th.p === 'ON' ? 1 : EU27.has(c.th.p) ? 2 : 3), dxPts: c => (['UA', 'UA2', 'UA9', 'EU'].includes(c.th.p) ? 0 : c.th.p === 'ON' ? 10 : EU27.has(c.th.p) ? 3 : 1), o: { modes: mo, bands: HF5, trust: 'good', hint: 'The sponsor adds a bonus for the share of Belgian stations in your log.', mults: [
    { name: 'Sections', per: 'band', show: 'other', key: c => { const v = (c.x.sect ?? '').toUpperCase().replace(/^\d+\s*/, ''); return c.me.p !== 'ON' && c.th.p === 'ON' && v && v !== 'XXX' ? v : null } },
    { name: 'Belgian prefixes', per: 'band', show: 'pfx', key: c => (c.me.p !== 'ON' && c.th.p === 'ON' ? M.wpx().key(c) : null) },
    { name: 'Countries', per: 'band', show: 'cty', key: c => (c.me.p === 'ON' || (EU27.has(c.th.p) && c.th.p !== 'ON') ? c.th.p || null : null) }] } })
  home('KINGEA' + m, `King of Spain ${n}`, 'EA-MAJESTAD-' + m, { p: ['EA', 'EA6', 'EA8', 'EA9'], label: 'Province', list: S.EA_PROV, sentHome: st, openToAll: true, homePts: c => (['EA', 'EA6', 'EA8', 'EA9'].includes(c.th.p) ? 2 : 1), dxPts: c => (['EA', 'EA6', 'EA8', 'EA9'].includes(c.th.p) ? 3 : 1), o: { modes: mo, trust: 'good', mults: [M.list('Provinces', S.EA_PROV), M.dxcc()] } })
  home('JIDX' + m, `JIDX ${n}`, 'JIDX-' + m, { p: ['JA', 'JD/o', 'JD/m'], label: 'Prefecture', list: S.JA_PREF, sentHome: st, dxPts: c => ({ '160m': 4, '80m': 2, '10m': 2 }[c.band] ?? 1), homePts: c => ({ '160m': 4, '80m': 2, '10m': 2 }[c.band] ?? 1), o: { modes: mo, trust: 'good', fields: [F.sect('Prefecture or zone', S.JA_PREF, /^\d{1,2}$/)], sent: (s, me) => (me.p === 'JA' ? s.state : zone(s, me)), mults: [{ name: 'Prefectures', per: 'band', list: S.JA_PREF, show: 'sect', key: c => (c.me.p !== 'JA' && c.th.p === 'JA' && NUM.test(c.x.sect ?? '') ? c.x.sect.padStart(2, '0') : null) }, { name: 'Zones', per: 'band', show: 'zone', key: c => (c.me.p === 'JA' && NUM.test(c.x.sect ?? '') ? String(+c.x.sect) : null) }, { name: 'Countries', per: 'band', show: 'cty', key: c => (c.me.p === 'JA' ? c.th.p || null : null) }] } })
  const asia = (c: Ctx) => ({ '160m': 3, '80m': 2, '10m': 2 }[c.band] ?? 1)
  add('ALLASIA' + m, `All Asian DX ${n}`, 'hf', 'AA-DX-' + m, { modes: mo, fields: [{ k: 'age', label: 'Age', t: 'num', w: 3 }], sent: s => s.age || '01', hours: 48, points: c => (same(c) ? 0 : c.me.cont === 'AS' ? asia(c) * (c.th.cont === 'AS' ? 1 : 3) : c.th.cont === 'AS' ? asia(c) : 0), ok: c => c.me.cont === 'AS' || c.th.cont === 'AS', trust: 'good', mults: [{ name: 'Mults', per: 'band', show: 'pfx', key: c => (c.me.cont === 'AS' ? c.th.p || null : c.th.cont === 'AS' ? M.wpx().key(c) : null) }] })
  add('OCEANIA' + m, `Oceania DX ${n}`, 'hf', 'OCEANIA-DX-' + m, { modes: mo, hours: 24, points: c => (c.me.cont === 'OC' || c.th.cont === 'OC' ? { '160m': 20, '80m': 10, '40m': 5, '20m': 1, '15m': 2, '10m': 3 }[c.band] ?? 0 : 0), mults: [M.wpx('band')], trust: 'good' })
  add('SAC' + m, `Scandinavian Activity ${n}`, 'hf', 'SAC-' + m, { modes: mo, bands: HF5, hours: 24, ok: c => SCAN.has(c.me.p) !== SCAN.has(c.th.p), points: c => (SCAN.has(c.me.p) ? (sameCont(c) ? 2 : 3) : sameCont(c) ? 1 : low(c) ? 3 : 1), mults: [{ name: 'Mults', per: 'band', show: 'other', key: c => (SCAN.has(c.me.p) ? c.th.p || null : `${c.th.p}${c.th.call.match(/\d/)?.[0] ?? '0'}`) }], trust: 'good' })
  add('NRAU' + m, `NRAU Baltic ${n}`, 'hf', 'NRAU-BALTIC-' + m, { modes: mo, bands: ['80m', '40m'], fields: [F.nr, F.any('sect', 'Region', 4)], sent: s => '# ' + s.state, points: () => 2, mults: [M.any('Regions', 'sect', 'band')], trust: 'good' })
  add('EUS' + (m === 'CW' ? 'CW' : 'SSB'), `EU Sprint ${n}`, 'hf', 'EU-SPRINT-' + m, { modes: mo, bands: ['80m', '40m', '20m'], noRst: true, sent: s => `# ${s.name}`, fields: [F.nr, F.name], points: () => 1, mults: [], final: t => t.points, trust: 'good' })
  add('LOTW' + m, `LOTW QSO Party ${n}`, 'hf', 'LOTW-' + m, { modes: mo, fields: [F.any('sect', 'State or prefix', 5)], sent: stateOr((_, me) => me.p), points: () => 1, mults: [M.any('States and countries', 'sect', 'band')], trust: 'basic' })
  add('BFRR' + m, `CIS DX ${n}`, 'hf', 'CIS-DX-' + m, { modes: mo, fields: [F.any('sect', 'Area or nr', 6)], points: contPts(1, 2, 3), mults: [M.dxcc(), M.any('Areas', 'sect', 'band', c => !NUM.test(c.x.sect ?? ''))], trust: 'basic' })
  add('APS' + m, `Asia Pacific Sprint ${n}`, 'hf', 'AP-SPRINT-' + m, { modes: mo, bands: ['40m', '20m', '15m'], points: () => 1, mults: [M.wpx('all')], trust: 'good' })
  add('PABEKER' + m, `PA Beker ${n}`, 'hf', 'PA-BEKER-' + m, { modes: mo, bands: ['80m', '40m'], fields: [F.any('sect', 'Region', 3)], sent: s => s.state, points: () => 1, mults: [M.any('Regions', 'sect', 'band')], trust: 'good' })
  add('RFC' + m, `RFC ${n}`, 'hf', 'RFC-' + m, { modes: mo, fields: [F.any('sect', 'Grid', 5), F.nr], points: () => 1, mults: [M.any('Grids', 'sect', 'band')], trust: 'basic' })
  add('HAMSPIR' + m, `Ham Spirit ${n}`, 'hf', 'HAM-SPIRIT-' + m, { modes: mo, fields: [F.any('sect', 'Zone and grid', 6)], sent: (s, me) => itu(s, me) + s.grid.slice(0, 2), points: c => (/\/MM$/.test(c.th.call) ? 3 : parseInt(c.x.sect ?? '') === +itu(c.st, c.me) ? 1 : sameCont(c) ? 3 : 5), mults: [M.any('Zone and grid', 'sect', 'band')], trust: 'good', hint: 'From the 2022 rules.' })
  add('UKRCH' + m, `Ukrainian Championship ${n}`, 'hf', 'UKR-CHAMP-' + m, { modes: mo, bands: ['80m', '40m'], fields: [F.any('sect', 'District', 3), F.nr], sent: s => s.state + ' #', points: () => 1, mults: [M.any('Districts', 'sect', 'band')], trust: 'basic' })
  home('UKEIDX' + m, `UK/EI DX ${n}`, 'UKEI-DX-' + m, { p: ['G', 'GM', 'GW', 'GI', 'GD', 'GJ', 'GU', 'EI'], label: 'District', sentHome: s => '# ' + s.state, openToAll: true, homePts: c => (sameCont(c) ? 2 : 4) * (low(c) ? 2 : 1), dxPts: c => (sameCont(c) ? 1 : 2) * (['G', 'GM', 'GW', 'GI', 'GD', 'GJ', 'GU', 'EI'].includes(c.th.p) ? 2 : 1) * (low(c) ? 2 : 1), o: { modes: mo, bands: HF5, dupe: 'band', trust: 'good', hint: 'UK and Irish stations get double points from 0100 to 0459 UTC. The sponsor adds that.' } })
}
const SCAN = new Set(['LA', 'JW', 'JX', 'OX', 'OY', 'OZ', 'SM', 'OH', 'OH0', 'OJ0', 'TF'])

// ---- WAE with QTCs
const waeKey = (c: Ctx) => (c.me.cont === 'EU' ? (c.th.cont === 'EU' ? null : /^(K|VE|VK|ZL|ZS|JA|PY|UA9|BY)$/.test(c.th.p) ? c.th.p + (c.th.call.match(/\d/)?.[0] ?? '') : c.th.p || null) : c.th.cont === 'EU' ? c.th.pw || null : null)
const wae: Opt = { bands: HF5, wae: true, qtc: true, trust: 'good', hours: 48, offTime: 60, points: c => ((c.me.cont === 'EU') !== (c.th.cont === 'EU') ? 1 : 0), ok: c => (c.me.cont === 'EU') !== (c.th.cont === 'EU'), mults: [{ name: 'Mults', per: 'band', show: 'cty', key: waeKey, weight: b => (b === '80m' ? 4 : b === '40m' ? 3 : 2) }], final: t => (t.qsos + t.qtc) * t.mults }
add('WAECW', 'WAE DX CW', 'hf', 'WAEDC-CW', { ...wae, modes: CW })
add('WAESSB', 'WAE DX SSB', 'hf', 'WAEDC-SSB', { ...wae, modes: PH })
add('WAERTTY', 'WAE DX RTTY', 'digi', 'WAEDC-RTTY', { ...wae, modes: DG, points: () => 1, ok: undefined, mults: [{ ...wae.mults![0], key: c => (c.th.cont === 'EU' ? c.th.pw || null : areaOrCty(AREAS)(c)) }] })
add('WAG', 'Worked All Germany', 'hf', 'WAG', {
  modes: MIX, bands: HF5, dupe: 'bm', hours: 24, fields: [F.any('sect', 'DOK or nr', 6)], sent: (s, me) => (me.p === 'DL' ? s.state || 'NM' : '#'), trust: 'good',
  points: c => (c.me.p === 'DL' ? (c.th.p === 'DL' ? 1 : sameCont(c) ? 3 : 5) : c.th.p === 'DL' ? 3 : 0), ok: c => c.me.p === 'DL' || c.th.p === 'DL',
  mults: [{ name: 'Mults', per: 'band', show: 'other', key: c => { if (c.me.p === 'DL') return c.th.pw || c.th.p || null; const m = (c.x.sect ?? '').toUpperCase().match(/^\d*([A-Z])/); return m && c.x.sect.toUpperCase() !== 'NM' ? m[1] : null } }],
})

// ---- RAC
const rac: Opt = {
  modes: MIX, bands: [...HF, '6m', '2m'], dupe: 'bm', trust: 'good', hours: 24, fields: [F.any('sect', 'Province or nr', 5)], sent: (s, me) => (me.p === 'VE' ? s.state : '#'),
  points: c => (/^(VE|VA|VO|VY)\d?RAC$|RAC$/.test(c.th.call) && c.th.p === 'VE' ? 20 : c.th.p === 'VE' || /^VE0/.test(c.th.call) ? 10 : 2),
  mults: [M.list('Provinces', S.PROVS, 'bm', 'sect', c => c.th.p === 'VE')],
}
add('RAC', 'RAC Canada Day / Winter', 'hf', 'RAC', rac)

// ---- RSGB
const UK = new Set(['G', 'GM', 'GW', 'GI', 'GD', 'GJ', 'GU'])
add('RSGB160CW', 'RSGB 1.8 MHz', 'hf', 'RSGB-160', { modes: MIX, bands: ['160m'], dupe: 'bm', fields: [F.nr, F.any('sect', 'District', 3, true)], points: () => 2, mults: [M.any('Districts', 'sect', 'all', c => UK.has(c.th.p)), { ...M.dxcc('all'), key: c => (UK.has(c.th.p) ? null : c.th.p || null) }], final: t => t.points + t.mults * 5, trust: 'good', hint: 'SSB counts in the February contest only.' })
add('RSGB2128', 'RSGB 21/28 MHz', 'hf', 'RSGB-21/28', { modes: MIX, bands: ['15m', '10m'], fields: [F.nr, F.any('sect', 'District', 3, true)], points: () => 3, mults: [M.dxcc()] })
add('RSGB80MCC', 'RSGB 80m Club Championship', 'hf', 'RSGB-80MCC', { bands: ['80m'], points: () => 1, final: t => t.points, trust: 'good' })
add('RSGBAFS-C', 'RSGB AFS CW', 'hf', 'RSGB-AFS-CW', { modes: CW, bands: ['80m', '40m'], points: () => 1, final: t => t.points, trust: 'good' })
add('RSGBAFS-S', 'RSGB AFS SSB', 'hf', 'RSGB-AFS-SSB', { modes: PH, bands: ['80m', '40m'], points: () => 1, final: t => t.points, trust: 'good' })
const ukuk = (c: Ctx) => UK.has(c.me.p) && UK.has(c.th.p) && !/HQ/i.test(c.x.hq ?? '')
add('RSGBBERU', 'RSGB Commonwealth', 'hf', 'RSGB-COMMONWEALTH', { modes: CW, bands: HF5, fields: [F.nr, F.any('hq', 'HQ', 3, true)], points: c => (ukuk(c) ? 0 : sameCont(c) ? 5 : 10), mults: [{ name: 'Call areas', per: 'band', first: 3, show: 'other', key: c => (/HQ/i.test(c.x.hq ?? '') ? 'HQ ' + c.th.call : ukuk(c) || !c.th.p ? null : UK.has(c.th.p) ? c.th.p : c.th.p + (c.th.call.replace(/\/.*$/, '').match(/\d/)?.[0] ?? '')) }], final: t => t.points + t.mults * 20, trust: 'good', hint: 'The first three contacts with each call area on a band earn 20 more each.' })
add('RSGBCLUB', 'RSGB Club Calls', 'hf', 'RSGB-CLUB', { bands: ['160m'], fields: [F.nr, F.any('cls', 'HQ/CM/NC', 3), F.any('club', 'Club', 5, true)], points: c => 3 + ({ HQ: 25, CM: 5 }[(c.x.cls ?? '').toUpperCase()] ?? 0), final: t => t.points + t.bonus, trust: 'good', hint: 'The RSGB HQ station is worth 50 more. Add that as a bonus in the log settings.' })
add('RSGBDX', 'RSGB DX', 'hf', 'RSGB-DX', { fields: [F.nr, F.any('sect', 'District', 3, true)], points: contPts(1, 2, 3), mults: [M.any('Districts', 'sect'), M.dxcc()] })
add('RSGBLP', 'RSGB Low Power', 'hf', 'RSGB-LOW-POWER', { modes: CW, bands: ['80m', '40m', '20m'], fields: [F.nr, F.any('power', 'Power', 5)], sent: s => '# ' + (s.power || '5W'), points: c => ((watts(c.x.power) ?? 99) > 10 ? 5 : /\/[PM]$/.test(c.th.call) ? 15 : 10), final: t => t.points, trust: 'good' })
add('ROPOCO', 'RoPoCo', 'hf', 'ROPOCO', { bands: ['80m'], fields: [F.any('code', 'Locator', 8)], sent: s => s.zip, points: () => 10, final: t => t.points, hint: 'Send the locator you got last with {LASTEXCH}.' })
const portable = (s: Side) => /\/(P|M|MM|AM)$/.test(s.call)
add('FDREG1', 'IARU Region 1 Field Day', 'hf', 'IARU-FIELD-DAY', { modes: MIX, points: c => (portable(c.th) ? (c.th.cont === 'EU' ? 4 : 6) : !portable(c.me) ? 0 : c.th.cont === 'EU' ? 2 : 3), mults: [M.wae('band')], wae: true, trust: 'good', hint: 'Log with /P on your call if you are portable. Two fixed stations score nothing.' })

// ---- digital
const rtty = (id: string, name: string, cab: string, o: Opt) => add(id, name, 'digi', cab, { modes: DG, bands: HF5, ...o })
rtty('BARTGRTTYS', 'BARTG HF RTTY', 'BARTG-RTTY', { trust: 'good', hours: 48, fields: [F.nr, F.any('time', 'Time', 5)], sent: () => '# {TIME2}', points: () => 1, mults: [M.dxcc(), { name: 'Call areas', per: 'band', show: 'other', key: area(['K', 'VE', 'JA', 'VK']) }, { name: 'Continents', per: 'all', show: 'other', key: c => c.th.cont || null }], final: t => t.points * (t.byMult[0] + t.byMult[1]) * t.byMult[2] })
rtty('BARTGSRTTY', 'BARTG Sprint', 'BARTG-SPRINT', { trust: 'good', noRst: true, points: () => 1, mults: [{ ...M.dxcc('all') }, { name: 'Call areas', per: 'all', show: 'other', key: area(['K', 'VE', 'JA', 'VK']) }, { name: 'Continents', per: 'all', show: 'other', key: c => c.th.cont || null }], final: t => t.points * (t.byMult[0] + t.byMult[1]) * t.byMult[2] })
rtty('BAR75RTTYS', 'BARTG Sprint 75', 'BARTG-75', { ...list.at(-1)!, trust: 'good' })
rtty('SARTGRTTY', 'SARTG WW RTTY', 'SARTG-RTTY', { trust: 'good', points: c => (same(c) ? 5 : sameCont(c) ? 10 : 15), mults: [M.dxcc(), { name: 'Call areas', per: 'band', show: 'other', key: area(['K', 'VE', 'JA', 'VK']) }] })
rtty('SARTGNYRTY', 'SARTG New Year RTTY', 'SARTG-NY-RTTY', { bands: ['80m', '40m'], fields: [F.nr, F.name], sent: s => '# ' + s.name, trust: 'good', points: () => 1, mults: [{ ...M.dxcc(), key: c => (SCAN.has(c.th.p) ? null : c.th.p || null) }, { name: 'Scandinavian areas', per: 'band', show: 'other', key: c => (SCAN.has(c.th.p) ? c.th.p + (c.th.call.match(/\d/)?.[0] ?? '') : null) }] })
rtty('ANATOLRTTY', 'TA / Anatolian RTTY', 'ANATOLIAN-RTTY', { points: contPts(1, 2, 3), mults: [M.dxcc()], trust: 'basic' })
rtty('CISDXRTTY', 'CIS DX RTTY', 'CIS-DX-RTTY', { fields: [F.any('sect', 'Area or nr', 6)], points: contPts(1, 2, 3), mults: [M.dxcc()], trust: 'basic' })
rtty('DARCRTTY', 'DARC RTTY', 'DARC-RTTY', { bands: ['80m', '40m'], fields: [F.any('sect', 'DOK or nr', 6)], sent: (s, me) => (me.p === 'DL' ? s.state || 'NM' : '#'), points: () => 1, mults: [M.any('DOK', 'sect', 'band', c => !/^(\d+|NM)$/i.test(c.x.sect ?? '')), M.wpx('band')], trust: 'good' })
rtty('DLDXRTTY', 'DL DX RTTY', 'DL-DX-RTTY', { points: contPts(5, 10, 15), mults: [M.dxcc(), { name: 'Call areas', per: 'band', show: 'other', key: area(['K', 'VE', 'JA', 'VK']) }] })
rtty('DMCRTTY', 'DMC RTTY', 'DMC-RTTY', { points: () => 1, mults: [M.wpx('all')], trust: 'basic' })
rtty('DRCGWWRTTY', 'DRCG Long Distance RTTY', 'DRCG-WW-RTTY', { fields: [F.cqz], sent: zone, points: contPts(1, 2, 3), mults: [{ name: 'Countries and areas', per: 'band', show: 'other', key: areaOrCty(['K', 'VE', 'VK', 'JA']) }], trust: 'basic' })
rtty('EARTTY', 'EA RTTY', 'EA-RTTY', { fields: [F.sect('Province or nr', S.EA_PROV, NUM)], sent: (s, me) => (/^EA/.test(me.p) ? s.state : '#'), points: c => (/^EA/.test(c.th.p) ? (/^EA/.test(c.me.p) ? 2 : 3) : 1), trust: 'good', mults: [M.dxcc(), M.list('Provinces', S.EA_PROV), { name: 'Call areas', per: 'band', show: 'other', key: area(['K', 'VE', 'JA', 'VK']) }] })
rtty('EAPSK', 'EA PSK31', 'EA-PSK31', { ...list.at(-1)!, digi: 'PSK31' })
rtty('EPCPSK63QP', 'EPC PSK63 QSO Party', 'EPC-PSK63', { digi: 'PSK63', bands: HF, fields: [F.any('nr', 'EPC nr or serial', 8)], points: c => (/EPC/i.test(c.x.nr ?? '') ? 5 : 1), mults: [M.any('EPC members', 'nr', 'band', c => /EPC/i.test(c.x.nr ?? ''))], trust: 'check', hint: 'Log members with EPC in front of the number.' })
rtty('EPCWWDX', 'EPC WW DX', 'EPC-WW-DX', { digi: 'PSK125', points: c => (/\/[AM]M$/.test(c.th.call) ? 3 : same(c) ? 1 : sameCont(c) ? (c.band === '15m' || c.band === '10m' ? 3 : 2) : ({ '80m': 6, '10m': 5 }[c.band] ?? 4)), mults: [M.dxcc()], trust: 'good' })
rtty('EPCRUDX', 'EPC Russia DX', 'EPCRU-DX', { digi: 'PSK63', fields: [F.any('nr', 'Exchange', 8)], points: contPts(1, 2, 3), mults: [M.dxcc()], trust: 'basic' })
rtty('EUPSKDX', 'EU PSK DX', 'EU-PSK-DX', { digi: 'PSK63', bands: HF5, fields: [F.any('sect', 'Area or nr', 6)], points: c => (/\/MM$/.test(c.th.call) ? 3 : c.me.cont !== 'EU' && c.th.cont === 'EU' ? 5 : contPts(1, 2, 3)(c)), mults: [M.any('EU areas', 'sect', 'band', c => !NUM.test(c.x.sect ?? '')), M.dxcc()], trust: 'good' })
rtty('JARLWWRTY', 'JARL WW RTTY', 'JARTS-WW-RTTY', { fields: [{ k: 'age', label: 'Age', t: 'num', w: 3 }], sent: s => s.age || '01', trust: 'good', bands: HF5, points: c => (sameCont(c) ? 2 : 3), mults: [{ name: 'Countries and areas', per: 'band', show: 'other', key: areaOrCty(['K', 'VE', 'JA', 'VK']) }] })
rtty('JTDXRTTY', 'JT DX RTTY', 'JT-DX-RTTY', { fields: [F.cqz], sent: zone, points: c => (same(c) && c.me.p === 'JT' ? 0 : contPts(1, 2, 3)(c)), mults: [{ ...M.dxcc(), key: c => (c.th.p === 'JT' ? null : c.th.p || null) }, { ...M.call('band'), name: 'JT stations', key: c => (c.th.p === 'JT' ? c.th.call : null) }], trust: 'check' })
rtty('LOTWRTTY', 'LOTW QSO Party Digital', 'LOTW-RTTY', { fields: [F.any('sect', 'State or prefix', 5)], sent: stateOr((_, me) => me.p), points: () => 1, mults: [M.any('States and countries', 'sect', 'band')], trust: 'basic' })
rtty('MAKRORTTY', 'Makrothen RTTY', 'MAKROTHEN-RTTY', { trust: 'good', noRst: true, fields: [F.grid], sent: grid4, points: c => Math.round((c.km() ?? 0) * (c.band === '80m' ? 2 : c.band === '40m' ? 1.5 : 1)), final: t => t.points })
rtty('OKDXRTTY', 'OK DX RTTY', 'OK-DX-RTTY', { fields: [F.cqz], sent: zone, points: c => (sameCont(c) ? 1 : 2) * (low(c) ? 3 : 1), trust: 'good', mults: [M.dxcc(), { name: 'OK stations', per: 'band', show: 'other', key: c => (c.th.p === 'OK' && c.me.p !== 'OK' ? c.th.call : null) }] })
rtty('RFCDIGI', 'RFC Digi', 'RFC-DIGI', { fields: [F.nr, F.grid], sent: s => '# ' + grid4(s), points: () => 1, mults: [M.grid4()], trust: 'basic' })
for (const [id, n] of [['RUCUPRTTY', 'Russian Cup Digital'], ['RUSDXRTTY', 'Russian DX RTTY'], ['RUS-WW-DIG', 'Russian WW Digital'], ['RUS-WW-MM', 'Russian WW MultiMode'], ['RUS-WW-PSK', 'Russian WW PSK']])
  rtty(id, n, id, { modes: id === 'RUS-WW-MM' ? ALL : DG, digi: id === 'RUS-WW-PSK' ? 'PSK31' : 'RTTY', bands: HF, dupe: 'bm', fields: [F.any('sect', 'Oblast or nr', 6)], sent: (s, me) => (/^UA/.test(me.p) ? s.state : '#'), points: c => (/^UA/.test(c.th.p) && !/^UA/.test(c.me.p) ? 10 : contPts(1, 2, 3)(c)), mults: [M.any('Oblasts', 'sect', 'band', c => /^UA/.test(c.th.p)), M.dxcc()], trust: 'basic' })
const SCCA = ['K', 'VE', 'VK', 'ZL', 'ZS', 'JA', 'PY', 'LU', 'UA9']
const wwMode = (id: string, o: Partial<ContestDef>) => Object.assign(list.find(d => d.id === id)!, {
  dupeX: (c: Ctx) => c.rawMode, trust: 'good', points: (c: Ctx) => (id === 'RUS-WW-DIG' && /\/QRP$/.test(c.th.call) ? 5 : contPts(1, 3, 5)(c)) * (low(c) ? 2 : 1),
  mults: (id === 'RUS-WW-PSK' ? [''] : ['x']).flatMap(x => [
    { name: 'Oblasts', per: 'band' as Per, show: 'other' as const, key: (c: Ctx) => { const v = (c.x.sect ?? '').toUpperCase(); return /^[A-Z]{2}$/.test(v) ? (x ? `${v} ${c.rawMode}` : v) : null } },
    { name: 'Countries', per: 'band' as Per, show: (x ? 'other' : 'cty') as 'cty', key: (c: Ctx) => (c.th.p ? (x ? `${c.th.p} ${c.rawMode}` : c.th.p) : null) },
  ]), ...o,
})
wwMode('RUS-WW-DIG', {})
wwMode('RUS-WW-MM', {})
wwMode('RUS-WW-PSK', {})
rtty('SCCRTTY', 'SCC RTTY Championship', 'SCC-RTTY', { fields: [F.any('year', 'Year', 5)], sent: s => s.licenseYear, trust: 'good', points: c => { const a = area(SCCA)(c); return same(c) ? (a && a !== c.me.p + (c.me.call.replace(/\/.*$/, '').match(/\d/)?.[0] ?? '') ? 2 : 1) : sameCont(c) ? 2 : 3 }, mults: [M.any('Years', 'year', 'band')] })
rtty('TARARTTY', 'TARA RTTY Melee', 'TARA-RTTY', { bands: HF, fields: [F.sect('State or nr', SPX, NUM)], sent: stateOr(nr), points: () => 1, mults: [M.list('States and provinces', SPX, 'all'), { ...M.dxcc('all'), key: c => (isWVE(c.th) ? null : c.th.p || null) }], trust: 'good' })
rtty('TARAPSK', 'TARA PSK Rumble', 'TARA-PSK', { digi: 'PSK31', fields: [F.name, F.any('area', 'Call area', 5)], sent: s => `${s.name} ${s.call.match(/^[A-Z]+\d/)?.[0] ?? ''}`, bands: [...HF, '6m'], points: () => 1, mults: [M.dxcc(), { name: 'Call areas', per: 'band', show: 'other', key: area(['K', 'VE', 'JA', 'VK']) }], trust: 'good' })
rtty('TARAGRID', 'TARA Grid Dip', 'TARA-GRID-DIP', { fields: [F.name, F.grid], sent: s => `${s.name} ${grid4(s)}`, points: () => 1, mults: [M.grid4()], trust: 'basic' })
rtty('UKDXRTTY', 'UK DX RTTY', 'UK-DX-RTTY', { fields: [F.any('sect', 'Area or nr', 5)], points: c => (UK.has(c.th.p) && !UK.has(c.me.p) ? 5 : contPts(1, 2, 3)(c)), mults: [M.dxcc(), M.any('UK areas', 'sect', 'band', c => UK.has(c.th.p) && !NUM.test(c.x.sect ?? ''))], trust: 'check' })
for (const [id, n] of [['UKRAINDIGI', 'Ukrainian DX Digi'], ['UKRAINRTTY', 'Ukrainian RTTY'], ['UKRCHRTTY', 'Ukrainian Championship RTTY'], ['UKRTTYOPEN', 'Ukrainian Open RTTY']])
  rtty(id, n, id, { fields: [F.any('sect', 'Oblast or nr', 7)], sent: (s, me) => (me.p === 'UR' ? s.state : '#'), points: c => (c.th.p === 'UR' && c.me.p !== 'UR' ? 10 : contPts(1, 2, 3)(c)), mults: [M.any('Oblasts', 'sect', 'band', c => c.th.p === 'UR'), M.dxcc()], trust: 'basic' })
for (const id of ['UKRAINDIGI', 'UKRCHRTTY', 'RUSDXRTTY']) list.find(d => d.id === id)!.trust = 'check'
Object.assign(list.find(d => d.id === 'UKRAINDIGI')!, { points: (c: Ctx) => (c.th.p === 'UR' && c.me.p !== 'UR' ? 5 : sameCont(c) ? 1 : 3) * (c.band === '80m' ? 2 : 1) })
Object.assign(list.find(d => d.id === 'UKRCHRTTY')!, { bands: ['160m', '80m'], points: () => 2, mults: [M.any('Regions', 'sect', 'band', c => !NUM.test(c.x.sect ?? ''))], final: (t: Totals) => t.points + 10 * t.mults })
Object.assign(list.find(d => d.id === 'UKRTTYOPEN')!, { bands: HF, noRst: true, fields: [F.any('sect', 'Region', 3), F.nr], sent: (s: Station) => s.state + ' #', points: () => 2, mults: [M.any('Regions', 'sect', 'band')], final: (t: Totals) => t.points + 10 * t.mults, trust: 'good', hint: 'You may work the same station again in the next round of each part.' })
Object.assign(list.find(d => d.id === 'RUSDXRTTY')!, { points: (c: Ctx) => (sameCont(c) ? 5 : 10) })
rtty('VOLTARTTY', 'Alessandro Volta RTTY', 'VOLTA-RTTY', { bands: HF5, fields: [F.nr, F.cqz], sent: (s, me) => '# ' + zone(s, me), points: c => (same(c) ? 0 : km(1000)(c) || contPts(0, 2, 5)(c)), mults: [M.dxcc()], trust: 'basic' })
rtty('XERTTY', 'Mexico RTTY', 'XE-RTTY', { fields: [F.sect('State or nr', S.XE_STATES, NUM)], sent: (s, me) => (me.p === 'XE' ? s.state : '#'), points: c => (c.th.p === 'XE' ? 4 : contPts(2, 3, 3)(c)), mults: [{ ...M.dxcc(), key: c => (c.th.p === 'XE' ? null : c.th.p || null) }, M.list('XE states', S.XE_STATES)], trust: 'good' })
rtty('10MRTTY', '10 Meter RTTY', '10-RTTY', { ...list.find(d => d.id === 'ARRLRTTY')!, bands: ['10m'], trust: 'good' })

// ---- the rest of HF
const basic = (id: string, name: string, o: Partial<ContestDef> = {}) => add(id, name, 'hf', o.cab ?? id, { points: contPts(1, 2, 3), mults: [M.dxcc()], trust: 'basic', ...o })
basic('9ACW', '9A DX', { cab: '9A-DX', modes: MIX, points: c => (c.th.p === '9A' ? (low(c) ? 10 : 6) : contPts(1, 1, 3)(c) * (low(c) ? 2 : 1)), mults: [M.wae()], wae: true, trust: 'good' })
basic('AGCW', 'AGCW Happy New Year', { cab: 'AGCW-HNY', modes: CW, bands: ['80m', '40m', '20m'], fields: [F.nr, F.any('member', 'Member nr', 6, true)], points: () => 1, mults: [M.any('Members', 'member', 'all')], trust: 'good' })
basic('ASRUCHAMP', 'Asiatic Russia Championship', { fields: [F.any('loc', 'Location', 3), F.nr] })
const BALT = ['ES', 'YL', 'LY']
basic('BALTIC', 'Baltic', { cab: 'BALTIC-CONTEST', bands: ['80m'], modes: MIX, dupe: 'bm', points: c => (BALT.includes(c.me.p) ? (c.th.cont === 'EU' ? 1 : 2) : BALT.includes(c.th.p) ? (c.me.cont === 'EU' ? 10 : 20) : 1), mults: [], final: t => t.points, trust: 'good' })
const BLACK = ['LZ', 'YO', 'UR', 'UA', '4L', 'TA', 'TA1']
basic('BSCI', 'Black Sea Cup', { cab: 'BSCI', modes: MIX, dupe: 'bm', fields: [F.any('zone', 'ITU zone or HQ', 6)], sent: itu, points: c => (/^BS\d/i.test(c.x.zone ?? '') || BLACK.includes(c.th.p) ? 10 : !sameCont(c) ? 5 : +(c.x.zone ?? 0) === +itu(c.st, c.me) ? 1 : 3), mults: [M.any('Zones, HQ and members', 'zone', 'band'), { ...M.dxcc(), name: 'Black Sea countries', key: c => (BLACK.includes(c.th.p) ? c.th.p : null) }], trust: 'check' })
basic('CME', 'Concurso Municipios de Espana', { modes: PH, bands: HF5, fields: [F.any('sect', 'Town code or nr', 6)], points: () => 1, mults: [M.any('Towns', 'sect', 'band', c => /[A-Z]/i.test(c.x.sect ?? ''))], trust: 'good' })
basic('CNCW', 'Concurso Nacional CW', { modes: CW, fields: [F.sect('Province', S.EA_PROV)], sent: st, points: () => 1, mults: [M.list('Provinces', S.EA_PROV)] })
basic('CQM', 'CQ-M International', { cab: 'CQ-M', modes: MIX, dupe: 'bm', bands: HF, points: contPts(1, 2, 3), trust: 'good', hint: 'The sponsor counts countries from the R-150-S list. Countries are counted by DXCC here.' })
basic('CQMMDX', 'CQ MM DX', { modes: CW, bands: HF5, dupe: 'band', fields: [F.any('exch', 'Continent', 5)], sent: (_, me) => me.cont, points: c => (/\/[AM]M$/.test(c.th.call) ? 3 : /^(EU|NA|SA|AS|AF|OC|AN)[MQY]$/i.test(c.x.exch ?? '') ? 10 : same(c) ? 1 : (sameCont(c) ? 2 : 3) * (c.band === '80m' || c.band === '40m' ? 2 : 1)), mults: [M.wpx('band'), M.dxcc('all')], trust: 'check' })
basic('CQSASSB', 'CQ South America', { cab: 'CQ-SA', modes: PH, fields: [F.any('sect', 'Continent', 4)], sent: (_, me) => me.cont, mults: [M.wpx('band')] })
basic('DARC10M', 'DARC 10 Meter', { cab: 'DARC-10M', modes: MIX, bands: ['10m'], dupe: 'bm', fields: [F.nr, F.any('dok', 'DOK', 5, true)], points: () => 1, mults: [M.dxcc('mode'), M.any('DOK', 'dok', 'mode', c => (c.x.dok ?? '').toUpperCase() !== 'NM')], trust: 'good' })
basic('DIGCW', 'DIG QSO Party CW', { modes: CW, bands: HF5, fields: [F.any('member', 'DIG nr', 6, true)], points: c => (NUM.test(c.x.member ?? '') ? 10 : 1), mults: [M.any('Members', 'member', 'all', c => NUM.test(c.x.member ?? '')), M.dxcc('band')], trust: 'good' })
basic('DIGSSB', 'DIG QSO Party SSB', { modes: PH, bands: HF5, fields: [F.any('member', 'DIG nr', 6, true)], points: c => (NUM.test(c.x.member ?? '') ? 10 : 1), mults: [M.any('Members', 'member', 'all', c => NUM.test(c.x.member ?? '')), M.dxcc('band')], trust: 'good' })
basic('DZCUP', 'UA1DZ Cup', { modes: MIX, bands: HF5, dupe: 'bm', fields: [F.any('grid', 'Grid or RDA', 6)], sent: grid4, points: c => { const d = c.km(), sp = !/^[A-R]{2}\d{2}/i.test(c.x.grid ?? ''); return (d ? Math.round(10 * Math.log10(Math.max(1, d))) : 0) + (sp ? 50 : 0) + (c.th.call === 'R1DZ' ? 100 : 0) }, mults: [M.any('SP and LO districts', 'grid', 'all', c => !/^[A-R]{2}\d{2}/i.test(c.x.grid ?? ''))], final: t => t.points + 300 * t.mults, trust: 'check', hint: 'Stations that send a district have no grid, so the distance part is left out for them.' })
basic('ECLIPSE', 'Eclipse QSO Party', { modes: ALL, dupe: 'bm', fields: [F.grid], sent: grid4, points: modePts(1, 2), mults: [M.grid4()], trust: 'good', hint: 'The sponsor adds the bonus points for being outdoors, in the shadow and so on.' })
basic('EUAS-CHAMP', 'EU Asia Championship', {})
basic('EUHFC', 'EU HF Championship', { cab: 'EUHFC', modes: MIX, dupe: 'bm', trust: 'good', fields: [{ k: 'ck', label: 'Year', t: 'ck', w: 3 }], sent: s => s.licenseYear.slice(-2), points: () => 1, ok: c => c.me.cont === 'EU' && c.th.cont === 'EU', mults: [M.any('Years', 'ck', 'band')], hours: 12 })
basic('FOCBWQP', 'FOC QSO Party', { modes: CW, bands: HF5, fields: [F.name, F.any('nr', 'FOC nr', 5, true)], sent: s => s.name, points: () => 1, mults: [M.dxcc('all')] })
basic('FOCCW', 'FOC Marathon', { modes: CW, fields: [F.any('nr', 'FOC nr', 5)], sent: s => s.club, points: c => (+(c.x.nr ?? 0) > 0 ? 1 : 0), mults: [{ ...M.dxcc('all'), key: c => (+(c.x.nr ?? 0) > 0 ? c.th.p || null : null) }, { name: 'Continents', per: 'all', show: 'other', key: c => (+(c.x.nr ?? 0) > 0 ? c.th.cont || null : null) }], final: t => t.points + 2 * t.byMult[0] + 5 * t.byMult[1], trust: 'good', hint: 'Log 0000 for non members. The sponsor adds the five and six band bonuses.' })
basic('GACW', 'GACW WWSA', { cab: 'GACW-WWSA', modes: CW, fields: [F.cqz], sent: zone, points: c => (c.me.cont !== 'SA' && c.th.cont === 'SA' ? 5 : contPts(0, 1, 3)(c)), mults: [M.zone(), M.dxcc()], trust: 'check' })
basic('GCUP', 'Gagarin Cup', { cab: 'GAGARIN-CUP', modes: MIX, dupe: 'bm', bands: HF, fields: [F.ituz], sent: itu, points: c => contPts(2, 3, 4)(c) * ({ '160m': 3, '80m': 3, '40m': 2 }[c.band] ?? 1) * (c.mode === 'PH' ? 2 : 1), mults: [M.zone('band', 90), { name: 'Special stations', per: 'bm', show: 'other', key: c => (/^[A-Z]{2}$/i.test(c.x.zone ?? '') ? c.th.call : null) }], trust: 'good', hint: 'Satellite contacts have their own points. Add those as a bonus. The cosmonaut stations count double as multipliers.' })
basic('HSCCW', 'HSC CW', { modes: CW, bands: HF5, fields: [F.any('member', 'HSC nr', 5)], sent: s => s.club || 'NM', points: c => (NUM.test(c.x.member ?? '') ? 5 : 1), mults: [], final: t => t.points, trust: 'good' })
basic('JADOMESTIC', 'JA domestic', { cab: 'JA-DOMESTIC', modes: ALL, dupe: 'bm', bands: [...HF, '6m', '2m', '70cm'], fields: [F.any('sect', 'Area and power', 8)], sent: s => s.state + 'M', points: () => 1, mults: [{ name: 'Areas', per: 'band', show: 'other', key: c => (c.x.sect ?? '').toUpperCase().replace(/[HMLP]$/, '') || null }] })
basic('JTDX', 'Mongolian DX', { cab: 'JT-DX', modes: MIX, dupe: 'bm', bands: HF, fields: [F.cqz], sent: zone, points: list.find(d => d.id === 'JTDXRTTY')!.points, mults: list.find(d => d.id === 'JTDXRTTY')!.mults, trust: 'good' })
list.find(d => d.id === 'JTDXRTTY')!.trust = 'good'
basic('LZOPEN', 'LZ Open', { modes: CW, bands: ['80m', '40m'], fields: [F.any('exch', 'Two serials', 8)], sent: () => '# {LASTEXCH}', points: c => (same(c) ? 1 : 2), dupeMins: 30, mults: [], final: t => t.points, trust: 'check' })
basic('MINITESTCW', 'Minitest CW', { modes: CW, bands: ['80m'], points: () => 1, mults: [M.wpx('all')] })
basic('NAVAL', 'International Naval', { fields: [F.any('member', 'Member or nr', 7)], points: c => (NUM.test(c.x.member ?? '') ? 1 : 10), mults: [M.any('Members', 'member', 'all', c => !NUM.test(c.x.member ?? ''))], bands: HF5, trust: 'good' })
basic('NRAU10M', 'NRAU 10m Activity', { modes: ALL, bands: ['10m'], dupe: 'bm', fields: [F.grid], sent: grid6, points: c => Math.max(1, Math.ceil(c.km() ?? 0)), mults: [M.grid4('mode')], final: t => t.points + t.mults * 500, trust: 'good', hint: 'The sponsor scores CW, SSB, FM and digital hours apart. Send one log with all of them.' })
basic('NRRLVINTER', 'NRRL Winter Test', { modes: MIX, dupe: 'bm', bands: ['80m', '40m'], fields: [F.nr, F.grid], sent: s => '# ' + grid4(s), points: () => 2, mults: [{ ...M.grid4('bm'), key: c => { const g = (c.x.grid ?? '').slice(0, 4).toUpperCase(); return g && g !== grid4(c.st) ? g : null } }], trust: 'check', hint: 'Grids and stations count again in each period. Start a new log for each period to see that.' })
const deg = (s = '') => { const m = s.toUpperCase().match(/^(\d+)([NS])\s*(\d+)([EOW])$/); return m ? { lat: +m[1] * (m[2] === 'S' ? -1 : 1), lon: +m[3] * (m[4] === 'W' ? -1 : 1) } : null }
const raem = (c: Ctx) => {
  const a = c.me.e, b = deg(c.x.coord) ?? c.th.e
  if (!a || !b) return 50
  const dl = Math.abs(a.lon - b.lon), p = 50 + Math.round(Math.abs(a.lat - b.lat)) + Math.round(dl > 180 ? 360 - dl : dl) + (Math.abs(b.lat) >= 66 ? 100 : 0) + (c.th.call === 'RAEM' ? 300 : 0)
  return Math.round(p * (Math.abs(a.lat) >= 66 ? 1.1 : 1))
}
basic('RAEM', 'RAEM', { modes: CW, bands: HF, fields: [F.nr, F.any('coord', 'Coordinates', 8)], sent: (_, me) => '# ' + (me.e ? `${Math.round(Math.abs(me.e.lat))}${me.e.lat < 0 ? 'S' : 'N'}${Math.round(Math.abs(me.e.lon))}${me.e.lon < 0 ? 'W' : 'O'}` : ''), points: raem, mults: [], final: t => t.points, trust: 'good', hint: 'Coordinates look like 57N85O. O or E is east, W is west.' })
basic('RCCCUP', 'Russian Contest Club Cup', { modes: MIX, bands: HF5, dupe: 'bm', fields: [F.any('exch', 'Zone or member', 8)], sent: (s, me) => (/^RCC/i.test(s.club) ? s.club : itu(s, me)), points: c => (/^RCC/i.test(c.x.exch ?? '') ? 10 : sameCont(c) ? 3 : 5), mults: [M.any('Zones and members', 'exch', 'bm')], trust: 'good' })
basic('RDAC', 'Russian District Award', { modes: MIX, dupe: 'bm', fields: [F.any('sect', 'District or nr', 6)], sent: (s, me) => (/^UA/.test(me.p) ? s.state : '#'), points: c => (/^UA/.test(c.me.p) ? (/^UA/.test(c.th.p) ? (sameCont(c) ? 1 : 2) : sameCont(c) ? 3 : 5) : /^UA/.test(c.th.p) ? 10 : 0), mults: [M.any('Districts', 'sect', 'all', c => /^UA/.test(c.th.p) && !NUM.test(c.x.sect ?? '')), { ...M.dxcc(), key: c => (/^UA/.test(c.me.p) ? c.th.p || null : null) }], trust: 'good' })
basic('RFCHAMP', 'Russian Federation Championship', { points: () => 1, mults: [] })
basic('RRTC', 'RRTC', { modes: MIX, dupe: 'bm', bands: ['40m', '20m', '15m', '10m'], fields: [F.any('zone', 'Zone or team', 5)], sent: itu, points: c => (!NUM.test(c.x.zone ?? '') ? 1 : +c.x.zone === (c.st.ituz || c.me.ituz) ? 2 : 3), mults: [M.any('Zones and teams', 'zone', 'band')], trust: 'check' })
basic('RRTCT', 'RRTC team', { modes: MIX, dupe: 'bm', fields: [F.any('zone', 'Zone or team', 5)] })
basic('RUSSIAN160', 'Russian 160 Meter', { modes: MIX, bands: ['160m'], dupe: 'bm', fields: [F.any('sect', 'Oblast or nr', 6)], sent: (s, me) => (/^UA/.test(me.p) ? s.state : '#'), points: c => (/^UA/.test(c.th.p) && !/^UA/.test(c.me.p) ? 10 : contPts(2, 3, 5)(c)) * (c.mode === 'PH' ? 2 : 1), mults: [M.dxcc('mode'), M.any('Oblasts', 'sect', 'mode', c => /^UA/.test(c.th.p) && !NUM.test(c.x.sect ?? ''))], trust: 'check' })
basic('RUSYLOM', 'Russian YL/OM', { modes: MIX, dupe: 'bm', bands: ['40m', '20m', '15m', '10m'], fields: [F.any('g', '88 or 73', 3)], sent: () => '73', points: c => (c.x.g === '88' ? 5 : 1), mults: [{ ...M.call('bm'), name: 'YL stations', key: c => (c.x.g === '88' ? c.th.call : null) }], trust: 'good', hint: 'YL operators send 88. Change the exchange in the log settings.' })
basic('SAMOVAR', 'Samovar', { fields: [F.any('zone', 'Zone', 4), F.nr], points: () => 1, mults: [M.any('Zones', 'zone', 'band')] })
basic('SYLRA', 'SYLRA', { modes: ALL, fields: [F.any('g', '88 or 73', 3)], sent: () => '73', points: () => 1 })
for (const [id, n] of [['UBAON', 'UBA ON'], ['UBASPRING', 'UBA Spring'], ['UBAWINTER', 'UBA Winter']]) basic(id, n, { dupe: 'bm', bands: ['80m', '40m', '6m', '2m'], fields: [F.nr, F.any('sect', 'UBA section', 4, true)], sent: s => '# ' + s.section, points: c => (c.th.p === 'ON' || c.me.p === 'ON' ? 3 : 0), mults: [{ name: 'Sections', per: 'band', show: 'other', key: c => { const v = (c.x.sect ?? '').toUpperCase(); return v && v !== 'XXX' ? (c.me.p === 'ON' ? v : `${v} ${c.mode}`) : null } }, { ...M.dxcc('bm'), key: c => (c.me.p === 'ON' && c.th.p !== 'ON' ? c.th.p || null : null) }], trust: id === 'UBAWINTER' ? 'check' : 'good' })
basic('WWIH', 'WW Iron Ham', { modes: ALL })
basic('WWPMC', 'WW Peace Messenger Cities', { fields: [F.any('exch', 'City or nr', 6)], modes: MIX, dupe: 'bm', points: c => (!/^[A-Z]{3}$/i.test(c.x.exch ?? '') ? 5 : /^[A-Z]{3}$/i.test(c.exS) ? (c.exS.toUpperCase() === c.x.exch.toUpperCase() ? 5 : 10) : 25), mults: [M.any('Cities', 'exch', 'bm', c => /^[A-Z]{3}$/i.test(c.x.exch ?? ''))], trust: 'check' })
basic('YUDX', 'YU DX', { cab: 'YUDX', modes: MIX, bands: HF5, dupe: 'band', fields: [F.any('sect', 'District or nr', 5)], sent: (s, me) => (me.p === 'YU' ? s.state : '#'), points: c => (c.th.p === 'YU' && c.me.p !== 'YU' ? 10 : same(c) ? 1 : sameCont(c) ? 2 : 4), mults: [M.dxcc(), M.any('Districts', 'sect', 'band', c => c.th.p === 'YU' && !NUM.test(c.x.sect ?? ''))], trust: 'good' })
basic('YV', 'YV DX', { cab: 'YV-DX', modes: MIX, dupe: 'bm', points: contPts(1, 3, 5), trust: 'good', hint: 'From an older copy of the rules.', mults: [M.dxcc(), { name: 'YV areas', per: 'band', show: 'other', key: c => (c.th.p === 'YV' ? 'YV' + (c.th.call.match(/\d/)?.[0] ?? '') : null) }] })

// ---- VHF Europe
const r1: Opt = { bands: ['6m', ...VHF.slice(1)], fields: [F.nr, { ...F.grid, w: 7 }], sent: s => '# ' + grid6(s), points: c => Math.max(1, Math.round(c.km() ?? 0)), mults: [], final: t => t.points, trust: 'good', nrPerBand: true }
add('VHFREG1', 'IARU Region 1 VHF', 'vhf', 'IARU-R1-VHF', r1)
add('MARCONI', 'Marconi Memorial VHF', 'vhf', 'MARCONI-VHF', { ...r1, modes: CW })
add('VHFNAC', 'NAC Activity', 'vhf', 'NAC', { ...r1, fields: [F.grid], sent: grid6, points: c => Math.round(c.km() ?? 0), mults: [M.grid4('band')], final: t => t.points + t.mults * 500, trust: 'check' })
add('VHFHELV26', 'Helvetia VHF', 'vhf', 'HELVETIA-VHF', { ...r1, fields: [F.nr, F.grid, F.any('sect', 'Canton', 3, true)], mults: [M.list('Cantons', S.HB_CANTONS)], final: undefined, trust: 'check' })
add('VHFDZCUP', 'UA1DZ VHF Cup', 'vhf', 'UA1DZ-VHF', { ...r1, trust: 'basic' })
add('VHFHGOB', 'HG OB VHF', 'vhf', 'HG-OB', { ...r1, trust: 'basic' })
add('DDFM50', 'REF DDFM 50 MHz', 'vhf', 'REF-DDFM50', { ...r1, bands: ['6m'], fields: [F.nr, F.grid], sent: s => '# ' + grid4(s), mults: [M.dxcc(), M.grid4(), M.any('Members', 'member', 'band')], final: t => t.points + 500 * t.mults + t.bonus, trust: 'good', hint: 'Committee stations are worth 1000 more each. Add that as a bonus in the log settings.' })
add('REGIOVHF', 'VRZA Region VHF', 'vhf', 'VRZA-REGIO', { ...r1, fields: [F.nr, F.any('sect', 'Region', 3)], sent: s => '# ' + s.state, points: () => 1, mults: [M.any('Regions', 'sect')], final: undefined, trust: 'basic' })
add('UKSMG', 'UKSMG 6 Meter', 'vhf', 'UKSMG', { ...r1, bands: ['6m'], fields: [F.nr, F.grid, F.any('member', 'Member', 5, true)], mults: [M.grid4()], final: undefined, trust: 'check' })

// ---- QSO parties
/** What a station inside the state counts: c its counties, s states, h the state itself from the first county, p provinces, d each country, x one mult for all DX. */
interface QP {
  id: string; n: string; st: string[]; ph: number; cw: number; dg?: number; serial?: boolean; ca?: boolean; cab?: string
  per?: Per; outPer?: Per; in?: string; pw?: [number, number, number]; once?: Record<string, number>; each?: Record<string, number>
  /** point factor for stations outside, Delaware does this */
  out?: number; qrp?: number
  /** points for a station outside the state, and on 6 and 2 */
  oth?: number; vhf?: number
  /** once per mode, and a name in the exchange */
  mode?: Record<string, number>; name?: 1; sec?: 1; ok?: 1; hint?: string
}
const Q = (id: string, n: string, ph = 1, cw = 2, o: Partial<QP> = {}): QP => ({ id, n, st: [id], ph, cw, ...o })
export const PARTIES: QP[] = [
  Q('7QP', '7th Call Area', 2, 3, { st: S.W7_STATES, dg: 4, in: 'spd', ok: 1, hint: 'Stations in the 7th area count 10 countries at most.' }), Q('AK', 'Alaska'), Q('AL', 'Alabama', 2, 2, { per: 'mode', in: 'shpd', ok: 1 }), Q('AR', 'Arkansas', 1, 1, { in: 'cspx', each: { WR5P: 200 }, ok: 1, hint: 'Mobile and portable stations in Arkansas get 2 points a contact and 200 for each county, add that by hand.' }), Q('AZ', 'Arizona', 1, 2, { per: 'mode', outPer: 'bm', in: 'shpd', once: { K7A: 100 }, ok: 1 }), Q('BC', 'British Columbia', 2, 4, { ca: true, per: 'bm', in: 'cshp', each: { VA7ODX: 20 }, ok: 1 }),
  Q('CA', 'California', 3, 3, { serial: true, in: 'sph', ok: 1, hint: 'The sponsor counts 58 multipliers at most.' }), Q('CO', 'Colorado', 2, 2, { per: 'mode', in: 'cspx', ok: 1 }), Q('CT', 'Connecticut'), Q('DE', 'Delaware', 1, 2, { per: 'band', in: 'spd', out: 10, pw: [1, 2, 3], ok: 1 }), Q('FL', 'Florida', 1, 2, { per: 'mode', in: 'shpd', pw: [1, 2, 3], ok: 1 }), Q('GA', 'Georgia', 1, 2, { per: 'mode', in: 'shp', ok: 1 }),
  Q('HI', 'Hawaii', 2, 3, { outPer: 'band', in: 'cspd', ok: 1 }), Q('IA', 'Iowa', 1, 2, { in: 'cshp', ok: 1 }), Q('ID', 'Idaho', 1, 2, { per: 'mode', in: 'shpd', qrp: 5, ok: 1 }), Q('IL', 'Illinois', 1, 2, { in: 'cspd', hint: 'Illinois stations count 5 countries at most. Confirm with the sponsor if counties count once or on each band.' }), Q('IN', 'Indiana', 1, 2, { per: 'mode', in: 'csp', ok: 1 }), Q('KS', 'Kansas', 2, 3, { in: 'shpx', once: { KS0KS: 100 }, ok: 1 }), Q('KY', 'Kentucky', 1, 2, { in: 'csp', pw: [1, 2, 3], each: { W4NJA: 100, KY4XX: 100 }, ok: 1, hint: 'The sponsor adds 100 for sending a Cabrillo log.' }), Q('LA', 'Louisiana', 2, 4, { per: 'bm', in: 'cspd', once: { W5YL: 100 }, ok: 1, hint: 'From the 2011 rules. The bonus station may have changed since.' }),
  Q('MD', 'Maryland-DC', 1, 3, { st: ['MD', 'DC'], dg: 2, in: 'cspd', pw: [1, 2, 3], once: { W3VPR: 50 }, ok: 1 }), Q('ME', 'Maine', 2, 2, { oth: 1, per: 'bm', in: 'cshpd', ok: 1 }), Q('MI', 'Michigan', 1, 2, { serial: true, per: 'mode', in: 'cspx', ok: 1 }), Q('MN', 'Minnesota', 2, 2, { in: 'cspx', name: 1, ok: 1 }), Q('MO', 'Missouri', 1, 2, { in: 'cspx', once: { W0MA: 100, K0GQ: 100 }, ok: 1, hint: 'The sponsor adds 100 for sending the log and up to 250 for contacts on 40 and 80 in set hours.' }), Q('MS', 'Mississippi', 1, 2, { in: 'cspd', ok: 1, hint: 'On FT8 the sponsor counts grids for stations outside Mississippi.' }), Q('MT', 'Montana', 1, 2, { per: 'mode', in: 'shp', pw: [1, 2, 3], ok: 1 }),
  Q('NC', 'North Carolina', 2, 3, { dg: 5, in: 'cspx', once: { N4H: 50, N4I: 50, N4K: 50, N4E: 50, N4N: 50, N4C: 50 }, ok: 1, hint: 'The sponsor adds 200 for all six bonus calls. Bonus calls can change each year.' }), Q('ND', 'North Dakota', 1, 1, { in: 'csp', ok: 1 }), Q('NE', 'Nebraska', 1, 2, { in: 'shpd', pw: [1, 2, 2], hint: 'Low power counts double. The QRP factor is not confirmed.' }), Q('NEWE', 'New England', 1, 2, { st: S.NE_STATES, in: 'spd', ok: 1 }), Q('NH', 'New Hampshire', 1, 2, { outPer: 'band', in: 'cspd', ok: 1 }), Q('NJ', 'New Jersey', 3, 3, { in: 'csp' }), Q('NM', 'New Mexico', 1, 2, { in: 'cspd', name: 1, pw: [1, 2, 5], ok: 1, hint: 'New Mexico mobiles add 5000 for each county.' }), Q('NV', 'Nevada', 2, 3, { vhf: 1, in: 'cshpd', ok: 1, hint: 'Nevada stations count 20 countries at most.' }), Q('NY', 'New York', 1, 2, { dg: 3, in: 'cshp', ok: 1 }),
  Q('OH', 'Ohio', 1, 2, { per: 'mode', in: 'cspx', ok: 1 }), Q('OK', 'Oklahoma', 2, 3, { hint: 'The sponsor adds bonus points for counties on low bands and for the same station on several bands. Add those by hand.' }), Q('ON', 'Ontario', 2, 2, { ca: true, per: 'band', in: 'cspd', each: { VA3CCO: 8, VE3CCO: 8, VE3ODX: 8, VA3RAC: 8, VE3RHQ: 8 }, ok: 1 }), Q('OR', 'Oregon', 1, 2, { in: 'cspd' }), Q('PA', 'Pennsylvania', 1, 2, { serial: true, sec: 1, dg: 0, in: 'cspx', pw: [1, 1, 2], each: { K3ZMC: 200 }, ok: 1, hint: 'K3ZMC is the bonus station for 2026, it can change each year. The sponsor pays mobiles 500 for each county with 10 contacts.' }), Q('QC', 'Quebec', 1, 2, { ca: true, per: 'band', in: 'cspx', ok: 1 }), Q('SC', 'South Carolina', 2, 2, { oth: 4, per: 'bm', in: 'cshp', each: { W4CAE: 350, WW4SF: 250, K4YTZ: 250 }, ok: 1 }), Q('SD', 'South Dakota', 1, 2, { dg: 1, in: 'cspd', once: { W0OJY: 100 }, ok: 1 }),
  Q('TN', 'Tennessee', 3, 3, { per: 'band', in: 'cspd', each: { K4TCG: 100 }, ok: 1, hint: 'Tennessee mobiles add 500 for each county with 10 contacts.' }), Q('TX', 'Texas', 2, 3, { in: 'cspd', ok: 1, hint: 'The sponsor adds bonus points for Texas mobiles. Add those by hand.' }), Q('UT', 'Utah'), Q('VA', 'Virginia', 1, 2, { in: 'cspd', ok: 1, hint: 'Contacts with Virginia mobiles, rovers and expeditions count 3 points. Give those calls /M or /R.' }), Q('VT', 'Vermont', 1, 3, { dg: 2, per: 'mode', in: 'cspd', pw: [1, 1.5, 2], ok: 1 }), Q('WA', 'Salmon Run (Washington)', 2, 3, { in: 'cspd', mode: { W7DX: 500 }, ok: 1, hint: 'Washington stations count 10 countries at most.' }), Q('WI', 'Wisconsin', 1, 2, { in: 'cshp', pw: [1, 1.5, 2], each: { W9FK: 100 }, ok: 1 }), Q('WV', 'West Virginia', 1, 2, { in: 'cshpd', each: { W8WVA: 100 }, ok: 1 }), Q('WY', 'Wyoming'),
  Q('AC', 'Atlantic Canada', 1, 1, { st: ['NB', 'NS', 'PE', 'NL'], ca: true, per: 'band', in: 'shp', each: { VE1RAC: 5, VE9RAC: 5, VY2RAC: 5, VO1RAC: 5, VO2RAC: 5, VE0MMA: 5, VO1ACQ: 5, VE9ACQ: 5, VA1ACQ: 5 }, ok: 1 }), Q('CP', 'Canadian Prairies', 1, 1, { st: ['AB', 'SK', 'MB'], ca: true, per: 'band', in: 'shp', ok: 1 }), Q('MAQP', 'Mid Atlantic', 1, 2, { st: ['DE', 'MD', 'DC', 'NJ', 'NY', 'PA', 'VA', 'WV'] }), Q('MCC', 'Maritimes', 1, 2, { st: ['NB', 'NS', 'PE'], ca: true }),
]
/** Counties of a party. States with no party of their own borrow the 7QP and New England codes. */
export const countiesOf = (id: string): string[] | undefined => COUNTIES[id] ?? (['CT'].includes(id) ? COUNTIES.NEWE : S.W7_STATES.includes(id) ? COUNTIES['7QP'] : undefined)?.filter(c => c.startsWith(id)).map(c => c.slice(2))
const STPR = new Set([...S.STATES, 'DC', ...S.PROVS])
const HOMEP = (s: Side, ca?: boolean) => (ca ? s.p === 'VE' : isUS(s))
/** DX stations send DX or their prefix. */
const DXOK = /^(DX|[A-Z]\d?[A-Z]?|\d[A-Z]|[A-Z]{2}\d?)$/
for (const p of PARTIES) {
  const list = countiesOf(p.id), set = new Set(list), inn = p.in ?? 'cspx', per = p.per ?? 'all'
  const inside = (st: Station, opt: Record<string, unknown>) => (opt.inside === undefined ? p.st.includes(st.state.toUpperCase()) : !!opt.inside)
  const county = (c: Ctx) => { const v = (c.x.qth ?? '').toUpperCase(); return !v || !HOMEP(c.th, p.ca) ? null : list ? (set.has(v) ? v : null) : !isStateProv(v) && !/^(DX|\d+)$/.test(v) ? v : null }
  const home = (co: string, call = '') => (p.id === 'CP' ? ({ 4: 'MB', 5: 'SK', 6: 'AB' }[call.replace(/\/.*$/, '').match(/\d/)?.[0] ?? ''] ?? 'AB') : p.id === 'AC' ? (/^V[AE]9/.test(call) ? 'NB' : /^VO/.test(call) ? 'NL' : /^VY2/.test(call) ? 'PE' : 'NS') : p.id === '7QP' || p.id === 'NEWE' ? co.slice(0, 2) : p.st[0])
  const area = (c: Ctx) => {
    if (!inside(c.st, c.opt)) return null
    const co = county(c)
    if (co) return /h/.test(inn) || p.st.length > 1 ? home(co, c.th.call) : null
    const raw = (c.x.qth ?? '').toUpperCase(), v = S.normState(raw)
    if (p.sec && raw && raw !== 'DX') return S.ARRL_SECTIONS.includes(raw) ? raw : null
    if (STPR.has(v) && (isUS(c.th) || c.th.p === 'VE')) return S.PROVS.includes(v) ? (inn.includes('p') ? v : null) : inn.includes('s') ? (v === 'DC' && !['MD', 'NC', 'OH', 'FL', 'MI', 'KY', 'SC', 'ON', 'HI', 'MN', 'ND'].includes(p.id) ? 'MD' : v) : null
    if (isUS(c.th) || c.th.p === 'VE') return null
    return inn.includes('x') ? 'DX' : inn.includes('d') ? 'DX ' + c.th.p : null
  }
  const cm = (name: string, pr: Per, when: (c: Ctx) => boolean): MultDef => ({ name, per: pr, show: 'sect', list, key: c => (when(c) ? county(c) : null) })
  const own = inn.includes('c'), two = p.outPer && p.outPer !== per
  add('QSOP_' + p.id, `${p.n} QSO Party`, 'qp', p.cab ?? `${p.id}-QSO-PARTY`, {
    bands: [...HF, '6m', '2m'], dupe: 'bm', dupeX: c => county(c) ?? '', trust: p.ok ? 'good' : 'check', hours: 12,
    fields: [...(p.serial ? [F.nr] : []), ...(p.name ? [F.name] : []), list ? F.sect(p.sec ? 'County or section' : 'County or state', [...list, ...(p.sec ? S.ARRL_SECTIONS : STPR)], DXOK, 'qth') : F.sect('County or state', undefined, undefined, 'qth')],
    sent: s => (p.serial ? '# ' : '') + (p.name && s.name ? s.name + ' ' : '') + (p.st.includes(s.state.toUpperCase()) ? s.county : s.state || 'DX'),
    points: c => {
      const i = inside(c.st, c.opt)
      if (!county(c) && !i) return 0
      if (p.qrp && c.opt.qrp) return p.qrp
      if (p.vhf && VHF.includes(c.band)) return p.vhf
      if (p.oth && !county(c)) return p.oth
      return (p.id === 'VA' && county(c) && /\/[MR]$/.test(c.th.call) ? 3 : modePts(p.ph, p.cw, p.dg ?? p.cw)(c)) * (i ? 1 : p.out ?? 1)
    },
    mults: [
      ...(two ? [cm('Counties', p.outPer!, c => !inside(c.st, c.opt)), cm('Counties from inside', per, c => inside(c.st, c.opt) && own)] : [cm('Counties', per, c => own || !inside(c.st, c.opt))]),
      { name: p.sec ? 'Sections' : 'States and provinces', per, show: 'sect', list: p.sec ? S.ARRL_SECTIONS : [...S.STATES, ...S.PROVS], key: area },
    ],
    ...(p.pw ? { final: (t: Totals) => t.points * t.mults * p.pw![t.power === 'QRP' ? 2 : t.power === 'LOW' ? 1 : 0] + t.bonus } : {}),
    bonusOnce: p.once, bonusEach: p.each, bonusMode: p.mode,
    hint: p.hint ?? (p.ok ? undefined : 'Counties are built in. Confirm points and bonus calls with the sponsor.'),
  })
}
add('QSOP_MARAC', 'County Hunters', 'qp', 'MARAC', { bands: [...HF, '6m', '2m'], dupe: 'bm', dupeX: c => c.x.qth ?? '', fields: [F.any('qth', 'County and state', 8)], sent: s => (s.county ? `${s.county} ${s.state}` : 'DX'), points: c => (!isUS(c.th) ? 2 : /\/M$/.test(c.th.call) ? 15 : 1), mults: [{ name: 'Counties', per: 'all', show: 'other', key: c => { const v = (c.x.qth ?? '').trim().toUpperCase().replace(/\s+/g, ' '); return !isUS(c.th) || !v || v === 'DX' ? null : (c.mode === 'PH' ? 'PH ' : 'CW ') + v } }], trust: 'good', hint: 'Mobiles count 15 points when the call ends in /M. FT8 does not count.' })
add('QSOP_IN7QPNE', 'IN, 7QP, NEQP and DE weekend', 'qp', 'IN7QPNE', { bands: HF, dupe: 'bm', dupeX: c => c.x.qth ?? '', fields: [F.sect('County or state', [...COUNTIES['7QP'], ...COUNTIES.NEWE, ...COUNTIES.IN.map(c => 'IN' + c), ...COUNTIES.DE, ...STPR], DXOK, 'qth')], sent: s => s.state, points: modePts(2, 3, 4), mults: [M.any('Counties', 'qth', 'all', c => !isStateProv(c.x.qth))], trust: 'check', hint: 'One log for four parties. Send the same Cabrillo to each sponsor.' })

export const CONTESTS = list
export const contestById = (id: string) => list.find(d => d.id === id)
