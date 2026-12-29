import type { LogEngine } from './engine.ts'
import type { Qso } from './types.ts'
import { group } from './bands.ts'
import { side } from './contest.ts'
import { wpx } from './call.ts'

export function rates(q: Qso[], now: number) {
  const n = q.length
  const span = (k: number) => (n >= k ? Math.round((k * 3600000) / Math.max(1000, now - q[n - k].ts)) : 0)
  const hour = Math.floor(now / 3600000) * 3600000
  let last60 = 0, clock = 0
  for (let i = n - 1; i >= 0 && q[i].ts > now - 3600000; i--) { last60++; if (q[i].ts >= hour) clock++ }
  return { last10: span(10), last100: span(100), last60, clock }
}

/** On and off time. A gap of at least minOff minutes counts as off. */
export function times(q: Qso[], start: number, now: number, minOff = 30) {
  let off = 0
  const gaps: { from: number; to: number }[] = []
  let prev = start
  for (const x of q) { if (x.ts - prev >= minOff * 60000) { off += x.ts - prev; gaps.push({ from: prev, to: x.ts }) } prev = Math.max(prev, x.ts) }
  const cur = now - prev
  if (cur >= minOff * 60000) off += cur
  return { off, gaps, since: cur, on: Math.max(0, now - start - off) }
}

export function bestRates(q: Qso[]) {
  const best = (min: number) => { let b = { n: 0, from: 0 }, j = 0; for (let i = 0; i < q.length; i++) { while (q[i].ts - q[j].ts >= min * 60000) j++; if (i - j + 1 > b.n) b = { n: i - j + 1, from: q[j].ts } } return { min, ...b, rate: Math.round((b.n * 60) / min) } }
  return [1, 10, 30, 60, 120].map(best)
}

export function runs(q: Qso[], minLen = 5) {
  const out: { from: number; to: number; n: number; band: string; freq: number; rate: number }[] = []
  let cur: Qso[] = []
  const flush = () => { if (cur.length >= minLen) { const a = cur[0], b = cur.at(-1)!; out.push({ from: a.ts, to: b.ts, n: cur.length, band: a.band, freq: a.rx, rate: Math.round((cur.length * 3600000) / Math.max(60000, b.ts - a.ts)) }) } cur = [] }
  for (const x of q) {
    const l = cur.at(-1)
    if (l && (x.band !== l.band || Math.abs(x.rx - l.rx) > 400 || x.ts - l.ts > 600000)) flush()
    if (x.run) cur.push(x)
  }
  flush()
  return out
}

const p2 = (n: number) => String(n).padStart(2, '0')
const slot = (ts: number, min: number) => { const d = new Date(Math.floor(ts / (min * 60000)) * min * 60000); return `${d.getUTCMonth() + 1}/${p2(d.getUTCDate())} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}` }

export const PIVOT: Record<string, (q: Qso, e: LogEngine) => string> = {
  Hour: q => slot(q.ts, 60), '30 minutes': q => slot(q.ts, 30), '15 minutes': q => slot(q.ts, 15), '10 minutes': q => slot(q.ts, 10), '5 minutes': q => slot(q.ts, 5),
  Day: q => new Date(q.ts).toISOString().slice(0, 10), Band: q => q.band, Mode: q => q.mode, 'Mode group': q => ({ CW: 'CW', PH: 'Phone', DG: 'Digital' })[group(q.mode)], 'Band and mode': q => `${q.band} ${group(q.mode)}`,
  Operator: q => q.op || 'unknown', Radio: q => 'Radio ' + q.radio, Station: q => q.station || 'this one', 'Run or S&P': q => (q.run ? 'Run' : 'S&P'), Continent: (q, e) => side(q.call, e.cty).cont || '?', Country: (q, e) => side(q.call, e.cty).e?.name ?? '?',
  'CQ zone': (q, e) => q.x.zone || String(side(q.call, e.cty).cqz || '?'), Prefix: q => wpx(q.call), Points: (q, e) => String(e.scored.get(q.id)?.points ?? 0), 'New mult': (q, e) => (e.scored.get(q.id)?.mults.length ? 'Yes' : 'No'),
  Section: q => q.x.sect || q.x.qth || '?', Grid: q => (q.x.grid ?? '?').slice(0, 4).toUpperCase(), Check: q => q.x.ck ?? '?', Precedence: q => q.x.prec ?? '?', County: q => q.x.cnty ?? q.x.qth ?? '?', Age: q => q.x.age ?? '?', 'First exchange': q => Object.values(q.x)[0] ?? '?', 'Last call letter': q => q.call.replace(/\/.*$/, '').at(-1) ?? '?', 'Rover location': q => q.myQth || 'home', Call: q => q.call,
}

export function pivot(e: LogEngine, row: string, col: string, withDupes = false) {
  const R = PIVOT[row], C = PIVOT[col]
  const cells = new Map<string, Map<string, number>>()
  const cols = new Set<string>()
  for (const q of e.qsos) {
    const s = e.scored.get(q.id)
    if (!withDupes && (s?.dupe || q.xqso)) continue
    const r = R(q, e), c = C(q, e)
    cols.add(c)
    let m = cells.get(r)
    if (!m) cells.set(r, (m = new Map()))
    m.set(c, (m.get(c) ?? 0) + 1)
  }
  const bandIx = (s: string) => { const i = e.def.bands.indexOf(s.split(' ')[0]); return i < 0 ? 99 : i }
  const ord = (a: string, b: string) => bandIx(a) - bandIx(b) || a.localeCompare(b, 'en', { numeric: true })
  const cs = [...cols].sort(ord)
  let acc = 0
  const rows = [...cells.entries()].sort((a, b) => (/minutes|Hour|Day/.test(row) ? 0 : ord(a[0], b[0]))).map(([k, m]) => { const v = cs.map(c => m.get(c) ?? 0), tot = v.reduce((a, b) => a + b, 0); acc += tot; return { k, v, tot, acc } })
  return { cols: cs, rows, total: cs.map((_, i) => rows.reduce((a, r) => a + r.v[i], 0)), sum: acc }
}

/** What is one more mult worth, in QSOs. */
export function multValue(e: LogEngine) {
  const t = e.totals()
  if (!t.qsos || !t.mults) return 0
  const pts = t.points / t.qsos
  return t.points / t.mults / pts
}
