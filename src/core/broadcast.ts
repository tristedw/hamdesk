// Contact, radio, score and spot broadcasts in the common contest logger XML, so existing tools keep working.
// Rotor programs only listen for this exact tag.
const ROTOR = 'N1MMRotor'
import type { LogEngine } from './engine.ts'
import type { Qso, RadioState, Spot } from './types.ts'
import { BANDS, band as bandInfo, bandOf } from './bands.ts'
import { wpx } from './call.ts'

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!)
const doc = (root: string, f: Record<string, unknown>) => `<?xml version="1.0" encoding="utf-8"?>\n<${root}>\n${Object.entries(f).map(([k, v]) => `\t<${k}>${esc(v)}</${k}>`).join('\n')}\n</${root}>`
const ts = (t: number) => new Date(t).toISOString().slice(0, 19).replace('T', ' ')
const guid = (id: string) => id.replace(/-/g, '')
const yn = (b: unknown) => (b ? 'True' : 'False')

export function contactXml(root: 'contactinfo' | 'contactreplace' | 'lookupinfo', q: Qso, e: LogEngine, old?: Qso) {
  const c = e.cty.lookup(q.call), s = e.scored.get(q.id), x = q.x
  return doc(root, {
    app: 'HAMDESK', contestname: e.def.cab, contestnr: 1, timestamp: ts(q.ts), mycall: e.station.call, band: bandInfo(q.band)?.n1 ?? '', rxfreq: Math.round(q.rx / 10), txfreq: Math.round(q.tx / 10), operator: q.op, mode: q.mode, call: q.call,
    countryprefix: c?.p ?? '', wpxprefix: wpx(q.call), stationprefix: e.station.call, continent: c?.cont ?? '', snt: q.rstS, sntnr: q.nrS, rcv: q.rstR, rcvnr: x.nr ?? 0, gridsquare: x.grid ?? '', exchange1: x.sect ?? x.qth ?? x.exch ?? '', section: x.sect ?? '', comment: x.comment ?? q.note ?? '', qth: x.qth ?? '', name: x.name ?? '', power: x.power ?? '', misctext: x.misc ?? '', zone: x.zone ?? c?.cqz ?? 0, prec: x.prec ?? '', ck: x.ck ?? 0,
    ismultiplier1: s?.newMult[0] ? 1 : 0, ismultiplier2: s?.newMult[1] ? 1 : 0, ismultiplier3: s?.newMult[2] ? 1 : 0, points: s?.points ?? 0, radionr: q.radio, run1run2: q.radio, RoverLocation: q.myQth ?? '', RadioInterfaced: 1, NetworkedCompNr: 0, IsOriginal: yn(true), NetBiosName: q.station, IsRunQSO: q.run ? 1 : 0, StationName: q.station, ID: guid(q.id), IsClaimedQso: q.xqso ? 0 : 1, oldtimestamp: ts((old ?? q).ts), oldcall: (old ?? q).call, SentExchange: q.exS,
  })
}
export const deleteXml = (q: Qso) => doc('contactdelete', { app: 'HAMDESK', timestamp: ts(q.ts), call: q.call, band: bandInfo(q.band)?.n1 ?? '', contestnr: 1, StationName: q.station, ID: guid(q.id) })
export const appXml = (e: LogEngine | null, station: string) => doc('AppInfo', { app: 'HAMDESK', dbname: 'hamdesk', contestnr: 1, contestname: e?.def.cab ?? '', StationName: station, stationcall: e?.station.call ?? '' })

export function radioXml(r: RadioState, o: { station: string; call: string; op: string; run: boolean; focus: number; active: number; antenna: number; rotor: string; stereo: boolean; caption: string }) {
  const rx = r.vfo === 'A' ? r.freqA : r.freqB, tx = r.split ? r.freqB : rx
  return doc('RadioInfo', { app: 'HAMDESK', StationName: o.station, RadioNr: r.nr, Freq: Math.round(rx / 10), TXFreq: Math.round(tx / 10), Mode: r.mode, OpCall: o.op, IsRunning: yn(o.run), FocusEntry: 0, EntryWindowHwnd: 0, Antenna: o.antenna, Rotors: o.rotor, FocusRadioNr: o.focus, IsStereo: yn(o.stereo), IsSplit: yn(r.split), ActiveRadioNr: o.active, IsTransmitting: yn(r.ptt), FunctionKeyCaption: o.caption, RadioName: r.name, AuxAntSelected: -1, AuxAntSelectedName: '', IsConnected: yn(r.connected), mycall: o.call })
}
export const spotXml = (s: Spot, action: 'add' | 'delete', status: string, station: string) => doc('spot', { app: 'HAMDESK', StationName: station, dxcall: s.call, frequency: (s.freq / 1000).toFixed(2), spottercall: s.by, timestamp: ts(s.ts), action, mode: s.mode, comment: s.comment, status, statuslist: status })
export const rotorXml = (rotor: string, deg: number, offset = 0, freq = 0) => `<${ROTOR}><rotor>${esc(rotor)}</rotor><goazi>${deg.toFixed(1)}</goazi><offset>${offset.toFixed(1)}</offset><bidirectional>0</bidirectional><freqband>${(freq / 1e6).toFixed(1)}</freqband></${ROTOR}>`
export const rotorStopXml = (rotor: string, freq = 0) => `<${ROTOR}><stop><rotor>${esc(rotor)}</rotor><freqband>${(freq / 1e6).toFixed(1)}</freqband></stop></${ROTOR}>`

export function scoreXml(e: LogEngine, version: string) {
  const c = e.info.cat, s = e.station, t = e.totals()
  const types = ['country', 'zone', 'state', 'grid', 'prefix']
  const kind = (i: number) => ({ cty: 'country', zone: 'zone', sect: 'state', grid: 'gridsquare', pfx: 'wpxprefix', other: 'hq' })[e.def.mults[i]?.show ?? 'other'] ?? types[i]
  const L = ['<?xml version="1.0"?>', '<dynamicresults>', `<contest>${esc(e.def.cab)}</contest>`, `<call>${esc(s.call)}</call>`, `<ops>${esc(e.info.ops || s.call)}</ops>`, `<class power="${esc(c.power)}" assisted="${esc(c.assisted)}" transmitter="${esc(c.transmitter)}" ops="${esc(c.operator)}" bands="${esc(c.band)}" mode="${esc(c.mode)}" overlay="${esc(c.overlay)}"></class>`, `<club>${esc(s.club)}</club>`, '<qth>', `<dxcccountry>${esc(e.me.p)}</dxcccountry>`, `<cqzone>${s.cqz}</cqzone>`, `<iaruzone>${s.ituz}</iaruzone>`, `<arrlsection>${esc(s.section)}</arrlsection>`, `<stprvoth>${esc(s.state)}</stprvoth>`, `<grid6>${esc(s.grid)}</grid6>`, '</qth>', '<breakdown>', `<qso band="total" mode="ALL">${t.qsos}</qso>`]
  t.byMult.forEach((n, i) => { if (!e.def.mults[i].free) L.push(`<mult band="total" mode="ALL" type="${kind(i)}">${n}</mult>`) })
  L.push(`<point band="total" mode="ALL">${t.points}</point>`)
  for (const r of e.summary()) { const b = bandInfo(r.band)?.n1 ?? r.band, m = r.mode === 'PH' ? 'PH' : r.mode === 'DG' ? 'DIG' : 'CW'; L.push(`<qso band="${b}" mode="${m}">${r.q}</qso>`, `<point band="${b}" mode="${m}">${r.p}</point>`); r.m.forEach((n, i) => { if (!e.def.mults[i].free) L.push(`<mult band="${b}" mode="${m}" type="${kind(i)}">${n}</mult>`) }) }
  L.push('</breakdown>', `<score>${e.score_()}</score>`, `<timestamp>${ts(Date.now())}</timestamp>`, `<soft>Hamdesk</soft>`, `<version>${esc(version)}</version>`, '</dynamicresults>')
  return L.join('\n')
}

export function readXml(s: string): { root: string; f: Record<string, string> } | null {
  const r = s.match(/<([A-Za-z_]\w*)[^>?]*>/)
  if (!r) return null
  const f: Record<string, string> = {}
  for (const m of s.matchAll(/<(\w+)>([^<]*)<\/\1>/g)) f[m[1].toLowerCase()] = m[2].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  return { root: r[1], f }
}

/** Turns a contact broadcast by another logger into one of ours. Its id stays the same, so changes and deletes find it again. */
export function fromContact(f: Record<string, string>, log: string, keys: string[]): Qso | null {
  const call = (f.call ?? '').toUpperCase().trim(), ts = Date.parse((f.timestamp ?? '').replace(' ', 'T') + 'Z'), rx = +f.rxfreq * 10 || 0, tx = +f.txfreq * 10 || rx
  const band = bandOf(rx) || BANDS.find(b => b.n1 === f.band?.replace(',', '.'))?.id || ''
  if (!call || !ts || !band) return null
  const id = (f.id ?? '').replace(/-/g, '').toLowerCase(), x: Record<string, string> = {}
  const e1 = f.exchange1 ?? '', has = (v?: string) => (v && v !== '0' ? v : '')
  const from: Record<string, string> = { nr: has(f.rcvnr), sect: f.section || e1, qth: f.qth || e1, grid: f.gridsquare || e1, zone: has(f.zone), itu: has(f.zone), prec: f.prec, ck: has(f.ck), name: f.name, power: f.power || e1, misc: f.misctext, comment: f.comment }
  for (const k of keys) { const v = (k in from ? from[k] : e1) || ''; if (v && k !== 'rst') x[k] = v.toUpperCase() }
  if (f.comment) x.comment = f.comment
  return {
    id: /^[0-9a-f]{32}$/.test(id) ? id.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-') : `ext-${ts}-${call}-${band}`, log, ts, call, band, mode: (f.mode || 'CW').toUpperCase(), rx: rx || tx, tx, rstS: f.snt || '599', rstR: f.rcv || '599', nrS: +f.sntnr || 0, exS: f.sentexchange ?? '', x,
    op: f.operator || f.mycall || '', run: f.isrunqso === '1' || /true/i.test(f.isrunqso ?? ''), radio: +f.radionr || 1, station: f.stationname || f.netbiosname || 'Other', ...(f.isclaimedqso === '0' || /false/i.test(f.isclaimedqso ?? '') ? { xqso: true } : {}), upd: 0,
  }
}
