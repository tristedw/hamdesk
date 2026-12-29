import { F, M, isWVE, kmBetween, type ContestDef, type Ctx, type Field, type MultDef, type Per } from './contest.ts'
import { HF, VHF, group } from './bands.ts'
import type { ModeGroup } from './types.ts'
import { wpx } from './call.ts'

export function parseIni(txt: string) {
  const o: Record<string, string> = {}
  for (const raw of txt.split(/\r?\n/)) {
    const l = raw.trim()
    if (!l || /^[#;[]/.test(l)) continue
    const i = l.indexOf('=')
    if (i > 0) o[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim()
  }
  return o
}
const split = (s = '') => s.split(',').map(x => x.trim()).filter(Boolean)
const BANDTOK: Record<string, string> = { '1.8': '160m', '3.5': '80m', '7': '40m', '10': '30m', '14': '20m', '18': '17m', '21': '15m', '24': '12m', '28': '10m', '50': '6m', '70': '4m', '144': '2m', '222': '1.25m', '420': '70cm', '432': '70cm', '902': '33cm', '1240': '23cm', '1296': '23cm', '2300': '13cm' }
const bandTok = (t: string) => (/^\d+(m|cm)$/i.test(t) ? t.toLowerCase() : BANDTOK[t])
const truthy = (s?: string) => /^(true|1)$/i.test(s ?? '')

/** One condition out of a PointsPerContact style pair. Unknown words count as a country prefix. */
function matcher(tokRaw: string, secs: () => Set<string>): (c: Ctx) => boolean {
  const all = tokRaw.split('+').map(t => t.trim())
  if (all.length > 1) { const ms = all.map(t => matcher(t, secs)); return c => ms.every(f => f(c)) }
  const t = tokRaw, u = t.toUpperCase()
  const ex = (c: Ctx) => (c.x.exch ?? c.x.sect ?? '').toUpperCase(), misc = (c: Ctx) => (c.x.misc ?? '').toUpperCase()
  const b = bandTok(t)
  if (b) return c => c.band === b
  if (/^(160|80|40|20|15|10|6|2)$/.test(u)) return c => c.band === u + 'm'
  switch (u) {
    case 'SSB': case 'USB': case 'LSB': case 'FM': case 'AM': case 'PH': return c => (u === 'SSB' || u === 'PH' ? c.mode === 'PH' : c.rawMode === u)
    case 'CW': return c => c.mode === 'CW'
    case 'RTTY': case 'DIGI': case 'DIGITAL': case 'PSK': return c => c.mode === 'DG'
    case 'MYCOUNTRY': case 'SAMECOUNTRY': return c => c.me.p === c.th.p
    case 'OTHERCOUNTRY': case 'NOTMYCOUNTRY': return c => c.me.p !== c.th.p
    case 'MYCONTINENT': case 'SAMECONTINENT': return c => c.me.cont === c.th.cont
    case 'OTHERCONTINENT': return c => c.me.cont !== c.th.cont
    case 'OTHER': case 'ANY': case 'ALL': case 'EVERYTHING': return () => true
    case 'MYCQZONE': return c => c.me.cqz === c.th.cqz
    case 'MYIARUZONE': return c => c.me.ituz === c.th.ituz
    case 'MYGRID': return c => !!c.x.grid && c.x.grid.slice(0, 4).toUpperCase() === c.st.grid.slice(0, 4).toUpperCase()
    case 'MYEXCHANGE': return c => !!ex(c) && c.exS.toUpperCase().split(/\s+/).includes(ex(c))
    case 'ISMISC': return c => !!misc(c)
    case 'ISCOMMENT': return c => !!c.x.comment
    case 'EXCH': case 'ISEXCH': return c => !!ex(c)
    case 'EXCHISNUM': return c => /^\d+$/.test(ex(c))
    case 'EXCHISNOTNUM': return c => !!ex(c) && !/^\d+$/.test(ex(c))
    case 'MISCISNUM': return c => /^\d+$/.test(misc(c))
    case 'ISSECT': case 'SECT': return c => secs().has((c.x.sect ?? '').toUpperCase())
    case 'AF': case 'AS': case 'EU': case 'NA': case 'OC': case 'SA': case 'AN': return c => c.th.cont === u
  }
  let m = u.match(/^(SECTIS|EXCHIS|MISCIS)_(.+)$/)
  if (m) { const v = m[2]; const k = m[1]; return c => (k === 'SECTIS' ? (c.x.sect ?? '').toUpperCase() : k === 'EXCHIS' ? ex(c) : misc(c)) === v }
  if (u.startsWith('/')) return c => c.th.call.endsWith(u)
  if (u.includes('*')) { const re = new RegExp('^' + u.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$'); return c => re.test(ex(c)) || re.test(misc(c)) }
  m = u.match(/^(.+)_COUNTRY$/)
  if (m) { const ct = m[1]; return c => c.th.cont === ct }
  return c => c.th.p === t || c.th.pw === t || c.th.call === u
}

function pairs(s: string | undefined, secs: () => Set<string>) {
  const p = split(s), out: { f: (c: Ctx) => boolean; n: number; op: '' | '+' | '*' }[] = []
  for (let i = 0; i + 1 < p.length; i += 2) {
    const op = p[i + 1].startsWith('+') ? '+' : p[i + 1].startsWith('*') ? '*' : ''
    out.push({ f: matcher(p[i], secs), n: parseFloat(p[i + 1].replace(/^[+*]/, '')) || 0, op })
  }
  return out
}

const FIELDS: Record<string, (o: Record<string, string>, i: string[]) => Field | null> = {
  RCVNRTEXT: () => F.nr, NAMETEXT: () => F.name, GRIDSQUARETEXT: () => F.grid,
  EXCHANGE1TEXT: o => ({ k: /cq/i.test(o.zonetype ?? '') && /zn|zone/i.test((o.multiplier1name ?? '') + (o.multsqlstring ?? '')) ? 'zone' : 'exch', label: 'Exchange', t: 'any', w: 6 }),
  MISCTEXT: () => F.any('misc', 'Misc', 7), COMMENTTEXT: () => F.any('comment', 'Comment', 10, true), SECTTEXT: () => F.sect('Section'),
  PRECTEXT: () => ({ k: 'prec', label: 'Prec', t: 'prec', w: 2 }), CKTEXT: () => ({ k: 'ck', label: 'Check', t: 'ck', w: 3 }), POWERTEXT: () => F.any('power', 'Power', 5), ZONETEXT: () => F.cqz, ZNTEXT: () => F.cqz,
}

export interface UdcResult { def: ContestDef; notes: string[]; secFile?: string }

/** Turns a user defined contest file (.udc) into one of ours. */
export function parseUdc(txt: string, secList: string[] = []): UdcResult {
  const o = parseIni(txt)
  const notes: string[] = []
  const secs = new Set(secList.map(s => s.toUpperCase()))
  const getSecs = () => secs
  const name = (o.name || 'UDC').toUpperCase()
  const modes: ModeGroup[] = /^cw$/i.test(o.mode ?? 'CW') ? ['CW'] : /ssb/i.test(o.mode) ? ['PH'] : /rtty|dig|psk/i.test(o.mode) ? ['DG'] : ['CW', 'PH', 'DG']
  const bands = { '1': HF, '2': [...HF, '30m', '17m', '12m'], '3': [...HF, '6m', '2m'], '4': VHF }[o.multiplierbands ?? '1'] ?? HF
  /** minutes until the same station counts again */
  const again = Math.max(0, +(o.dupeqsominutesago ?? 0) || 0)
  const dupe = ({ '1': 'all', '2': 'band', '3': 'bm', '4': 'none' } as Record<string, Per | 'none'>)[o.dupetype ?? '2'] ?? 'band'

  const labels = split((o.frametext ?? '').replace(/\s+/g, ','))
  const ew = split(o.entrywindowinfo)
  const fields: Field[] = []
  let li = 0
  for (let i = 0; i < ew.length; i += 2) {
    const k = ew[i].toUpperCase()
    const label = labels[li++]
    if (k === 'SNTTEXT' || k === 'RCVTEXT' || k === 'SNTNRTEXT') continue
    const f = FIELDS[k]?.(o, ew)
    if (f && !fields.some(x => x.k === f.k)) fields.push({ ...f, label: label && !/^(snt|rcv)/i.test(label) ? label : f.label, list: f.t === 'sect' && secs.size ? [...secs] : f.list })
  }
  for (const rule of split(o.qsoerrorstring?.replace(/[;]/g, ','))) {
    const m = rule.match(/^(\w+?)(_or_Empty|_not_Empty)?$/i)
    if (/or_empty/i.test(rule)) { const last = fields.at(-1); if (last) last.opt = true }
    if (m && /^grid$/i.test(m[1])) fields.filter(f => f.k === 'exch').forEach(f => { f.t = 'grid' })
  }
  if (!fields.length) fields.push({ ...F.nr, opt: true })

  const getV = (c: Ctx, k: string) => (c.x[k] ?? '').toUpperCase()
  const perOf = (v?: string): Per | null => (({ '0': null, '1': 'band', '2': 'mode', '3': 'bm', '4': 'all' }) as Record<string, Per | null>)[v ?? ''] ?? null
  const mults: MultDef[] = []
  const nm = +(o.nummults ?? '1')
  for (let i = 1; i <= Math.min(3, nm); i++) {
    const sfx = i === 1 ? '' : String(i)
    const src = (o['multsqlstring' + sfx] || o[`multiplier${i}name`] || '').trim()
    if (!src || /^n\/?a$/i.test(src)) continue
    const per = perOf(o[`ismult${i}per`] ?? (i === 1 ? o.ismultper : undefined)) ?? perOf(o.ismultper) ?? 'band'
    const s = src.toUpperCase()
    const only = split(o['countmultonlyfor' + sfx]), not = split(o['donotcountmultonlyfor' + sfx]), onlySec = split(o['countmultonlyforsec' + sfx]).map(x => x.toUpperCase()), notMe = truthy(o['donotcountmeasmult' + sfx])
    const cont = s.match(/^(AF|AS|EU|NA|OC|SA)_COUNTRY$/)?.[1]
    const key = (c: Ctx): string | null => {
      if (only.length && !only.includes(c.th.p) && !only.includes(c.th.cont)) return null
      if (not.includes(c.th.p) || not.includes(c.th.cont)) return null
      if (notMe && c.th.p === c.me.p) return null
      if (cont) return c.th.cont === cont ? c.th.p : null
      if (/WPX/.test(s)) return wpx(c.th.call)
      if (/COUNTRY/.test(s)) return (truthy(o.useswaecountries) ? c.th.pw : c.th.p) || null
      if (/^S(UB)?GRID|6.*GRID/.test(s)) return getV(c, 'grid').slice(0, 6) || null
      if (/GRID/.test(s)) return (getV(c, 'grid') || getV(c, 'exch') || getV(c, 'misc')).slice(0, 4) || null
      if (/^FIELD/.test(s)) return (getV(c, 'grid') || getV(c, 'exch')).slice(0, 2) || null
      if (/ZONE|^ZN/.test(s)) { const z = getV(c, 'zone') || getV(c, 'exch'); return /^\d+$/.test(z) ? String(+z) : null }
      if (/CALLSIGN|FIRSTQSO/.test(s)) return c.th.call
      if (/CONTINENT/.test(s)) return c.th.cont || null
      if (/^SECT/.test(s)) { const v = getV(c, 'sect') || getV(c, 'exch'); if (!v || (onlySec.length && !onlySec.includes(v))) return null; return secs.size && !secs.has(v) ? null : v }
      if (/^MISC/.test(s)) return getV(c, 'misc') || null
      if (/^EXCH/.test(s)) return getV(c, 'exch') || getV(c, 'zone') || null
      if (/COMMENT/.test(s)) return getV(c, 'comment') || null
      if (/2LPREFIX/.test(s)) return c.th.call.slice(0, 2)
      if (/LASTLETTER/.test(s)) return c.th.call.slice(-1)
      if (/CALLHIST/.test(s)) return null
      return null
    }
    if (/CALLHIST/.test(s)) notes.push('Multipliers from call history are not counted.')
    mults.push({ name: o[`multiplier${i}name`] || src, per, key, free: (o[i === 1 ? 'multmult' : 'multmult' + i] ?? '1') === '0', show: /COUNTRY/.test(s) ? 'cty' : /ZONE|ZN/.test(s) ? 'zone' : /GRID|FIELD/.test(s) ? 'grid' : /WPX/.test(s) ? 'pfx' : 'sect', list: /^SECT/.test(s) && secs.size ? [...secs] : undefined })
  }
  if (truthy(o.cqzonemultcontest ?? 'false') && !mults.some(m => m.show === 'zone')) mults.push(M.zone(perOf(o.ismultper) ?? 'band', /iaru/i.test(o.zonetype ?? '') ? 90 : 40))

  const ppc = o.pointspercontact ?? '1'
  const dist = ppc.includes('/') && ppc.includes(';') ? ppc.split(';').map(r => r.trim().split('/').map(Number)).filter(r => r.length === 3) : null
  const pp = dist ? [] : pairs(ppc, getSecs)
  const flat = /^\d+(\.\d+)?$/.test(ppc.trim()) ? +ppc : null
  const mult = (['pointsmultbymode', 'pointsmultbyband', 'pointsmultbycontinent', 'pointsmultbycountry'] as const).map(k => pairs(o[k], getSecs))
  const cat = split(o.pointsmultbycategory)
  const bonus = pairs(o.bonuspoints, getSecs)
  const time = split(o.pointsmultattimegmt)
  const local = split(o.pointsmultattimelocal)
  if (o.bonuspoints2) notes.push('Bonus list files are not applied.')
  const points = (c: Ctx) => {
    let n = 0
    if (dist) { const d = c.x.grid ? kmBetween(c.st.grid, c.x.grid) ?? 0 : 0; n = dist.find(r => d >= r[0] && d <= r[1])?.[2] ?? 0 }
    else if (flat !== null) n = flat
    else n = pp.find(p => p.f(c))?.n ?? 0
    for (const m of mult) { const h = m.find(p => p.f(c)); if (h) n *= h.n }
    if (c.ts) {
      const d = new Date(c.ts), hit = (w: string[], t: number) => w.length === 3 && (+w[0] <= +w[1] ? t >= +w[0] && t <= +w[1] : t >= +w[0] || t <= +w[1])
      if (hit(time, d.getUTCHours() * 100 + d.getUTCMinutes())) n *= +time[2]
      if (hit(local, d.getHours() * 100 + d.getMinutes())) n *= +local[2]
    }
    if (cat.length > 1 && /QRP/i.test(c.st.power) && /QRP/i.test(cat[0])) n *= +cat[1] || 1
    const bh = bonus.find(p => p.f(c))
    if (bh) n = bh.op === '*' ? n * bh.n : bh.op === '+' ? n + bh.n : bh.n
    return n
  }
  const wk = split(o.isworkable)
  const okWord = (w: string) => (c: Ctx) => {
    const u = w.toUpperCase()
    if (u === 'ANY') return true
    if (u === 'MYCOUNTRYONLY') return c.me.p === c.th.p
    if (u === 'EXCEPTMYCOUNTRY') return c.me.p !== c.th.p
    const m = u.match(/^(AF|AS|EU|NA|OC|SA)(ONLY)?$/)
    if (m) return c.th.cont === m[1]
    if (u === 'MYCONTINENTONLY') return c.me.cont === c.th.cont
    if (u === 'WVE' || u === 'WVEONLY') return isWVE(c.th)
    return c.th.p === w || c.th.pw === w
  }
  const oks = wk.map(okWord)
  const pm = split(o.powermult)
  const sess = o.multiplesessions?.match(/\/(\d+)/)
  const dx = o.defaultcontestexchange ?? ''
  const def: ContestDef = {
    id: 'UDC_' + name, name: o.displayname || name, kind: 'udc', cab: o.cabrilloname || name, adif: o.cabrilloname || name, modes, bands, dupe: again && dupe === 'none' ? 'band' : dupe, dupeMins: again || undefined, fields, mults, points, trust: 'check',
    noRst: !ew.some(x => /^(snt|rcv)text$/i.test(x)), ok: oks.length ? c => oks.some(f => f(c)) : undefined,
    sent: () => dx.replace(/\b001\b/, '#'), wae: truthy(o.useswaecountries), nrPerBand: o.qsonumbersbyband === '1', sessions: sess ? { minutes: +sess[1] } : undefined,
    dupeX: ({ '1': (c: Ctx) => getV(c, 'sect'), '2': (c: Ctx) => getV(c, 'exch'), '3': (c: Ctx) => c.rawMode, '4': (c: Ctx) => getV(c, 'grid') } as Record<string, (c: Ctx) => string>)[o.dupesqlstring ?? '0'],
    final: pm.length > 1 ? (t => t.points * Math.max(1, mults.some(m => !m.free) ? t.mults : 1) * (+(pm[pm.findIndex(x => x.toUpperCase() === (t.power === 'LOW' ? 'LP' : t.power === 'HIGH' ? 'HP' : t.power)) + 1] ?? 1) || 1) + t.bonus) : undefined,
    rules: o.webaddress, hint: 'Imported from a contest file. Check the score against the rules.',
  }
  const mw = o.multwindowtype
  return { def, notes, secFile: mw && !/^(section|country|zone|n\/a)$/i.test(mw) ? mw : undefined }
}
void group
