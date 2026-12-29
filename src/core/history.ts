import type { CallHist } from './types.ts'

const DEF = ['Call', 'Name', 'Loc1', 'Loc2', 'Sect', 'State', 'CK', 'BirthDate', 'Exch1', 'Misc', 'Power', 'CqZone', 'ITUZone', 'UserText', 'LastUpdateNote']
const NAMES = new Map([...DEF, 'Prec'].map(d => [d.toLowerCase(), d]))

/** Call history text files. */
export function parseHistory(txt: string): { rows: CallHist[]; contests: string[] } {
  let order = DEF
  const rows = new Map<string, CallHist>()
  const contests: string[] = []
  const flag = { state: false, four: false, append: true }
  for (const raw of txt.split(/\r?\n/)) {
    const l = raw.trim()
    if (!l) continue
    if (l.startsWith('#')) { const m = l.slice(1).trim().match(/^[A-Z0-9_-]{2,14}$/); if (m) contests.push(m[0]); continue }
    if (l.startsWith('!!')) {
      const p = l.split(/[,;]/).map(s => s.trim())
      const d = p[0].replace(/!/g, '').toLowerCase()
      if (d === 'order') order = p.slice(1).filter(Boolean).map(s => NAMES.get(s.toLowerCase()) ?? s)
      if (d === 'mapstatetosect') flag.state = true
      if (d === 'fourchargridsq') flag.four = true
      if (d === 'noappendusertext') flag.append = false
      continue
    }
    const v = l.split(/[,;]/)
    const f: Record<string, string> = {}
    order.forEach((k, i) => { const s = v[i]?.trim(); if (s) f[k] = k === 'Name' || k === 'UserText' ? s : s.toUpperCase() })
    const call = f.Call
    if (!call) continue
    delete f.Call
    if (flag.state && !f.Sect && f.State) f.Sect = f.State
    if (flag.four && f.Loc1) f.Loc1 = f.Loc1.slice(0, 4)
    const old = rows.get(call)
    if (old && flag.append && old.f.UserText && f.UserText) f.UserText = old.f.UserText + ' ' + f.UserText
    rows.set(call, { call, f: { ...old?.f, ...f } })
  }
  return { rows: [...rows.values()], contests }
}

export function writeHistory(rows: CallHist[]) {
  const used = DEF.filter(k => k === 'Call' || rows.some(r => r.f[k]))
  return ['# Call history from HamDesk', '!!Order!!,' + used.join(','), ...rows.sort((a, b) => a.call.localeCompare(b.call)).map(r => used.map(k => (k === 'Call' ? r.call : (r.f[k] ?? '').replace(/[,;]/g, ' '))).join(','))].join('\r\n') + '\r\n'
}

export function reverseLookup(rows: CallHist[], text: string, startOnly = false, max = 100) {
  const q = text.toUpperCase()
  const out: string[] = []
  for (const r of rows) {
    if (Object.entries(r.f).some(([k, v]) => k !== 'UserText' && (startOnly ? v.toUpperCase().startsWith(q) : v.toUpperCase().includes(q)))) out.push(r.call)
    if (out.length >= max) break
  }
  return out
}
