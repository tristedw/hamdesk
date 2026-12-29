import type { LogEngine } from './engine.ts'
import type { LogInfo, Qso, Station } from './types.ts'
import { band as bandInfo, bandOf, group } from './bands.ts'
import { fieldsFor } from './contest.ts'
import { kmBetween } from './contest.ts'
import { wpx } from './call.ts'

const pad = (s: string | number, n: number) => String(s).padEnd(n).slice(0, Math.max(n, String(s).length))
const lpad = (s: string | number, n: number) => String(s).padStart(n)
const iso = (ts: number) => new Date(ts).toISOString()
export const ymd = (ts: number) => iso(ts).slice(0, 10)
export const hhmm = (ts: number) => iso(ts).slice(11, 16).replace(':', '')

export function cabrillo(e: LogEngine, version: string): string {
  const { info, station: s, def } = e
  const c = info.cat
  const H: string[] = ['START-OF-LOG: 3.0']
  const h = (k: string, v: string | undefined) => { if (v && v !== 'N/A') H.push(`${k}: ${v}`) }
  h('LOCATION', s.section || s.state || 'DX')
  h('CALLSIGN', s.call)
  h('CLUB', s.club)
  h('CONTEST', def.cab)
  h('CATEGORY-OPERATOR', c.operator)
  h('CATEGORY-ASSISTED', c.assisted)
  h('CATEGORY-BAND', c.band)
  h('CATEGORY-MODE', c.mode)
  h('CATEGORY-POWER', c.power)
  h('CATEGORY-STATION', c.station)
  h('CATEGORY-TRANSMITTER', c.transmitter)
  h('CATEGORY-TIME', c.time)
  h('CATEGORY-OVERLAY', c.overlay)
  h('GRID-LOCATOR', s.grid)
  h('CLAIMED-SCORE', String(e.score_()))
  h('OPERATORS', info.ops || s.call)
  h('NAME', s.name)
  h('ADDRESS', s.address)
  h('ADDRESS-CITY', s.city)
  h('ADDRESS-STATE-PROVINCE', s.state)
  h('ADDRESS-POSTALCODE', s.zip)
  h('ADDRESS-COUNTRY', s.country)
  h('EMAIL', s.email)
  H.push(`CREATED-BY: Hamdesk ${version}`)
  for (const l of info.soapbox.split(/\n/)) if (l.trim()) h('SOAPBOX', l.trim())
  const fields = fieldsFor(def, e.me)
  const multi = c.transmitter === 'TWO' || c.transmitter === 'UNLIMITED' || c.operator === 'MULTI-OP'
  const stations = [...new Set(e.qsos.map(q => q.station))].sort()
  const rows: { ts: number; l: string }[] = []
  for (const q of e.qsos) {
    const b = bandInfo(q.band)
    const g = group(q.mode)
    const m = g === 'CW' ? 'CW' : g === 'PH' ? (q.mode === 'FM' ? 'FM' : 'PH') : q.mode === 'RTTY' ? 'RY' : 'DG'
    const f = q.tx || q.rx
    const freq = f && f < 30e6 ? Math.round(f / 1000) : b?.cab ?? ''
    const sentEx = q.exS.split(/\s+/).filter(x => x && !(def.id.startsWith('SS') && x === s.call))
    const r = fields.map(x => pad(q.x[x.k] || '-', x.w ?? 6))
    const sent = [...(def.noRst ? [] : [pad(q.rstS, 3)]), ...sentEx.map(x => pad(x, 6))].join(' ')
    const rcvd = [...(def.noRst ? [] : [pad(q.rstR, 3)]), ...r].join(' ')
    const my = q.myQth && /\/R$/.test(s.call) ? s.call : s.call
    rows.push({ ts: q.ts, l: `${q.xqso ? 'X-QSO' : 'QSO'}: ${lpad(freq, 5)} ${m} ${ymd(q.ts)} ${hhmm(q.ts)} ${pad(my, 13)} ${sent} ${pad(q.call, 13)} ${rcvd}${multi ? ` ${Math.min(1, Math.max(0, stations.indexOf(q.station)))}` : ''}`.trimEnd() })
  }
  for (const t of e.qtcs) for (const i of t.items) {
    const b = bandInfo(t.band)
    const m = group(t.mode) === 'PH' ? 'PH' : group(t.mode) === 'CW' ? 'CW' : 'RY'
    const [rx, tx] = t.dir === 'S' ? [t.call, s.call] : [s.call, t.call]
    rows.push({ ts: t.ts, l: `QTC: ${lpad(t.freq ? Math.round(t.freq / 1000) : b?.cab ?? '', 5)} ${m} ${ymd(t.ts)} ${hhmm(t.ts)} ${pad(rx, 13)} ${pad(t.series, 7)} ${pad(tx, 13)} ${i.time} ${pad(i.call, 13)} ${i.nr}` })
  }
  rows.sort((a, b) => a.ts - b.ts)
  return [...H, ...rows.map(r => r.l), 'END-OF-LOG:', ''].join('\r\n')
}

const tag = (k: string, v: string | number | undefined) => (v === undefined || v === '' ? '' : `<${k}:${new TextEncoder().encode(String(v)).length}>${v} `)

export function adifMode(m: string): [string, string?] {
  if (m === 'USB' || m === 'LSB') return ['SSB', m]
  if (m === 'FT4') return ['MFSK', 'FT4']
  if (/^PSK\d+$/.test(m)) return ['PSK', m]
  if (m === 'CWR') return ['CW']
  return [m]
}

export function adifRecord(q: Qso, e: LogEngine | null, s: Station, contest: string) {
  const [mode, sub] = adifMode(q.mode)
  const x = q.x, c = e?.cty.lookup(q.call), sc = e?.scored.get(q.id)
  const st = x.state ?? (x.sect && /^[A-Z]{2}$/.test(x.sect) && c?.p === 'K' ? x.sect : undefined)
  const inUS = c?.p === 'K' || c?.p === 'VE'
  return [
    tag('CALL', q.call), tag('QSO_DATE', ymd(q.ts).replace(/-/g, '')), tag('TIME_ON', iso(q.ts).slice(11, 19).replace(/:/g, '')), tag('TIME_OFF', iso(q.ts).slice(11, 19).replace(/:/g, '')),
    tag('BAND', q.band.replace('light', 'submm')), tag('STATION_CALLSIGN', s.call), tag('FREQ', (q.tx / 1e6).toFixed(5)), tag('FREQ_RX', (q.rx / 1e6).toFixed(5)), tag('CONTEST_ID', contest),
    tag('MODE', mode), tag('SUBMODE', sub), tag('RST_SENT', q.rstS), tag('RST_RCVD', q.rstR), tag('OPERATOR', q.op), tag('STX', q.nrS || undefined), tag('STX_STRING', q.exS), tag('SRX', x.nr && /^\d+$/.test(x.nr) ? x.nr : undefined),
    tag('SRX_STRING', Object.values(x).filter(Boolean).join(' ')), tag('NAME', x.name), tag('GRIDSQUARE', x.grid), tag('MY_GRIDSQUARE', s.grid), tag('STATE', inUS ? st : undefined), tag('ARRL_SECT', x.sect && c?.p === 'K' && !/^\d/.test(x.sect) ? x.sect : undefined),
    tag('CHECK', x.ck), tag('CLASS', x.cls), tag('PRECEDENCE', x.prec), tag('IOTA', x.iota), tag('SAT_NAME', x.sat), tag('SIG', x.ref ? 'POTA' : undefined), tag('SIG_INFO', x.ref), tag('PFX', wpx(q.call)), tag('CQZ', c?.cqz), tag('ITUZ', c?.ituz), tag('CONT', c?.cont), tag('DXCC', c?.code || undefined), tag('COUNTRY', c?.name), tag('COMMENT', [x.comment, q.note].filter(Boolean).join(' ')), tag('TX_PWR', /^\d+$/.test(s.power) ? s.power : undefined),
    tag('APP_HAMDESK_EXCHANGE1', x.sect ?? x.qth), tag('APP_HAMDESK_POINTS', sc?.points), tag('APP_HAMDESK_RADIO_NR', q.radio), tag('APP_HAMDESK_CONTINENT', c?.cont), tag('APP_HAMDESK_ISRUNQSO', q.run ? 1 : 0), tag('APP_HAMDESK_NETBIOSNAME', q.station), tag('APP_HAMDESK_ID', q.id.replace(/-/g, '')),
    tag('APP_HAMDESK_X', JSON.stringify(x)), q.xqso ? tag('APP_HAMDESK_XQSO', 1) : '', '<EOR>',
  ].join('')
}

export function adif(qsos: Qso[], e: LogEngine, version: string) {
  return `Hamdesk export\r\n${tag('ADIF_VER', '3.1.4')}${tag('PROGRAMID', 'Hamdesk')}${tag('PROGRAMVERSION', version)}<EOH>\r\n` + qsos.map(q => adifRecord(q, e, e.station, e.def.adif)).join('\r\n') + '\r\n'
}

export function parseAdif(txt: string): Record<string, string>[] {
  // lengths in the wild count chars or bytes, so work on chars and be lenient
  const out: Record<string, string>[] = []
  const eoh = txt.search(/<eoh>/i)
  let i = eoh >= 0 ? eoh + 5 : 0
  let rec: Record<string, string> = {}
  const re = /<([A-Za-z0-9_]+)(?::(\d+))?(?::[^>]*)?>/g
  re.lastIndex = i
  for (let m = re.exec(txt); m; m = re.exec(txt)) {
    const k = m[1].toUpperCase()
    if (k === 'EOR') { if (Object.keys(rec).length) out.push(rec); rec = {}; continue }
    const n = +(m[2] ?? 0)
    i = m.index + m[0].length
    rec[k] = txt.slice(i, i + n).trim()
    re.lastIndex = i + n
  }
  return out
}

export function adifToQso(r: Record<string, string>, log: string, fieldKeys: string[], newId: () => string): Qso | null {
  const call = r.CALL?.toUpperCase()
  if (!call || !r.QSO_DATE) return null
  const d = r.QSO_DATE, t = (r.TIME_ON ?? '0000').padEnd(6, '0')
  const ts = Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8), +t.slice(0, 2), +t.slice(2, 4), +t.slice(4, 6))
  if (!Number.isFinite(ts)) return null
  const f = Math.round(parseFloat(r.FREQ ?? '0') * 1e6)
  const band = bandOf(f) || (r.BAND ?? '').toLowerCase()
  if (!band) return null
  const freq = f || bandInfo(band)?.lo || 0
  let mode = (r.SUBMODE || r.MODE || 'CW').toUpperCase()
  if (mode === 'SSB') mode = freq < 10e6 ? 'LSB' : 'USB'
  // loggers put their own extras in APP_<name>_<field>, and they agree on these field names
  const a: Record<string, string> = {}
  for (const [k, v] of Object.entries(r)) { const m = k.match(/^APP_[^_]+_(EXCHANGE1|ISRUNQSO|RADIO_NR|NETBIOSNAME)$/); if (m) a[m[1]] = v }
  let x: Record<string, string> = {}
  if (r.APP_HAMDESK_X) { try { x = JSON.parse(r.APP_HAMDESK_X) } catch { x = {} } }
  else {
    const guess: Record<string, string | undefined> = {
      nr: r.SRX, name: r.NAME, grid: r.GRIDSQUARE, zone: r.CQZ, sect: r.ARRL_SECT || a.EXCHANGE1 || r.STATE, qth: a.EXCHANGE1 || r.STATE || r.QTH, ck: r.CHECK, cls: r.CLASS, prec: r.PRECEDENCE, iota: r.IOTA, comment: r.COMMENT, sat: r.SAT_NAME, ref: r.SIG_INFO, state: r.STATE,
    }
    for (const k of fieldKeys) { const v = guess[k] ?? (k === fieldKeys[0] ? r.SRX_STRING : undefined); if (v) x[k] = v }
  }
  return {
    id: newId(), log, ts, call, band, mode, tx: freq, rx: Math.round(parseFloat(r.FREQ_RX || r.FREQ || '0') * 1e6) || freq, rstS: r.RST_SENT ?? '', rstR: r.RST_RCVD ?? '', nrS: +(r.STX ?? 0) || 0, exS: r.STX_STRING ?? '', x,
    op: (r.OPERATOR ?? '').toUpperCase(), run: a.ISRUNQSO === '1', radio: +(a.RADIO_NR ?? 1) || 1, station: a.NETBIOSNAME ?? '', xqso: r.APP_HAMDESK_XQSO === '1' || undefined, upd: Date.now(),
  }
}

/** REG1TEST, one file per band. */
export function edi(e: LogEngine, bandId: string) {
  const s = e.station, q = e.qsos.filter(x => x.band === bandId && !x.xqso)
  const day = (t: number) => ymd(t).slice(2).replace(/-/g, '')
  const L: string[] = ['[REG1TEST;1]', `TName=${e.def.name}`, `TDate=${q[0] ? day(q[0].ts).padStart(8, '20') : ''};${q.at(-1) ? day(q.at(-1)!.ts).padStart(8, '20') : ''}`, `PCall=${s.call}`, `PWWLo=${s.grid.toUpperCase()}`, 'PExch=', `PAdr1=${s.address}`, `PSect=${e.info.cat.operator}`, `PBand=${EDI[bandId] ?? bandId}`, `PClub=${s.club}`, `RName=${s.name}`, `RCall=${s.call}`, `RAdr1=${s.address}`, `RPoCo=${s.zip}`, `RCity=${s.city}`, `RCoun=${s.country}`, 'RPhon=', `RHBBS=${s.email}`, `MOpe1=${e.info.ops}`, `STXEq=${s.rig}`, `SPowe=${s.power}`, `SAnte=${s.antenna}`]
  let pts = 0
  const grids = new Set<string>(), dx = new Set<string>()
  let odx = { call: '', grid: '', km: 0 }
  const seen = new Set<string>()
  const rows = q.map(x => {
    const g = (x.x.grid ?? '').toUpperCase(), km = Math.round(kmBetween(s.grid, g) ?? 0), sc = e.scored.get(x.id)
    const p = sc?.dupe ? 0 : sc?.points ?? 0
    pts += p
    if (km > odx.km) odx = { call: x.call, grid: g, km }
    const ng = g.length >= 4 && !grids.has(g.slice(0, 4)), c = e.cty.lookup(x.call)?.p ?? '', nd = !!c && !dx.has(c)
    grids.add(g.slice(0, 4)); dx.add(c)
    const m = group(x.mode) === 'CW' ? 2 : x.mode === 'FM' ? 6 : group(x.mode) === 'PH' ? 1 : 7
    const r = [day(x.ts), hhmm(x.ts), x.call, m, x.rstS, lpad(x.nrS, 3).replace(/ /g, '0'), x.rstR, (x.x.nr ?? '').padStart(3, '0'), '', g, p, '', ng ? 'N' : '', nd ? 'N' : '', sc?.dupe ? 'D' : ''].join(';')
    seen.add(x.call)
    return r
  })
  L.push(`CQSOs=${q.length};1`, `CQSOP=${pts}`, `CWWLs=${grids.size};0;1`, 'CWWLB=0', 'CExcs=0;0;1', 'CExcB=0', `CDXCs=${dx.size};0;1`, 'CDXCB=0', `CToSc=${pts}`, `CODXC=${odx.call};${odx.grid};${odx.km}`, '[Remarks]', e.info.soapbox, `[QSORecords;${q.length}]`, ...rows, '[END]', '')
  return L.join('\r\n')
}
const EDI: Record<string, string> = { '6m': '50 MHz', '4m': '70 MHz', '2m': '144 MHz', '1.25m': '222 MHz', '70cm': '432 MHz', '23cm': '1,3 GHz', '13cm': '2,3 GHz', '9cm': '3,4 GHz', '5cm': '5,7 GHz', '3cm': '10 GHz', '1.25cm': '24 GHz', '6mm': '47 GHz', '4mm': '76 GHz' }

export function scoreText(e: LogEngine) {
  const t = e.totals(), rows = e.summary(), names = e.def.mults.filter(m => !m.free).map(m => m.name)
  const L = [`${e.def.name}  ${e.station.call}`, '', [pad('Band', 7), pad('Mode', 5), lpad('QSOs', 7), lpad('Points', 9), ...names.map(n => lpad(n.slice(0, 12), 13))].join('')]
  for (const r of rows) L.push([pad(r.band, 7), pad(r.mode, 5), lpad(r.q, 7), lpad(r.p, 9), ...r.m.filter((_, i) => !e.def.mults[i].free).map(n => lpad(n, 13))].join(''))
  L.push([pad('Total', 12), lpad(t.qsos, 7), lpad(t.points, 9), ...t.byMult.filter((_, i) => !e.def.mults[i].free).map(n => lpad(n, 13))].join(''), '', ...(t.qtc ? [`QTCs: ${t.qtc}`] : []), `Score: ${e.score_().toLocaleString('en-US')}`)
  return L.join('\r\n') + '\r\n'
}

export function genericText(e: LogEngine, byBand = false) {
  const f = fieldsFor(e.def, e.me)
  const q = byBand ? [...e.qsos].sort((a, b) => a.rx - b.rx || a.ts - b.ts) : e.qsos
  if (byBand) q.sort((a, b) => e.def.bands.indexOf(a.band) - e.def.bands.indexOf(b.band) || a.ts - b.ts)
  return [['Date', 'Time', 'Freq', 'Mode', 'Call', 'Snt', 'Sent', 'Rcv', ...f.map(x => x.label), 'Pts', 'Mults', 'Op'].join('\t'), ...q.map(x => [ymd(x.ts), hhmm(x.ts), (x.rx / 1000).toFixed(1), x.mode, x.call, x.rstS, x.exS, x.rstR, ...f.map(k => x.x[k.k] ?? ''), e.scored.get(x.id)?.points ?? 0, e.scored.get(x.id)?.mults.join(' ') ?? '', x.op].join('\t'))].join('\r\n') + '\r\n'
}

export function blankLog(over: Partial<LogInfo> & { id: string; contest: string; name: string }): LogInfo {
  return { start: Date.now(), created: Date.now(), cat: { operator: 'SINGLE-OP', band: 'ALL', power: 'LOW', mode: 'MIXED', overlay: 'N/A', station: 'FIXED', assisted: 'NON-ASSISTED', transmitter: 'ONE', time: 'N/A' }, exS: '', ops: '', soapbox: '', upd: Date.now(), ...over }
}
