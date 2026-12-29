export const CALL_RE = /^(?:[A-Z0-9]{1,4}\/)?(?:\d?[A-Z]{1,2}|[A-Z]\d|\d[A-Z]\d?)\d{1,4}[A-Z]{1,6}(?:\/[A-Z0-9]{1,4}){0,2}$/

export const isCall = (s: string) => CALL_RE.test(s.toUpperCase())
export const cleanCall = (s: string) => s.toUpperCase().replace(/[^A-Z0-9/?]/g, '')

export function baseCall(call: string) {
  const p = call.split('/')
  if (p.length === 1) return call
  return p.reduce((a, b) => (b.length > a.length ? b : a))
}

/** CQ WPX prefix rules. */
export function wpx(call: string): string {
  const parts = call.toUpperCase().split('/')
  const drop = new Set(['P', 'M', 'A', 'E', 'J', 'QRP', 'MM', 'AM', 'AE', 'AG', 'LH', 'KT'])
  const from = (c: string) => {
    const m = c.match(/^(.*\d)[A-Z]*$/)
    return m ? m[1] : c.slice(0, 2) + '0'
  }
  if (parts.length === 1) return from(parts[0])
  const rest = parts.filter((p, i) => i === 0 || !drop.has(p))
  if (rest.length === 1) return from(rest[0])
  const main = rest.reduce((a, b) => (b.length > a.length ? b : a))
  const other = rest.find(p => p !== main) ?? ''
  if (/^\d$/.test(other)) return from(main).replace(/\d+$/, other)
  return /\d$/.test(other) ? other : /\d/.test(other) ? from(other) : other + '0'
}

const pairs = 'EI,SH,S5,H5,HI,UV,B6,D6,BD,A1,J1,TN,TE,MO,MN,GZ,GO,KC,KR,KN,YQ,CN,DN,WA,WP,RL,RF,LF,ZQ,A4,U4,V4,J2,90,38,I5'.split(',')
const sim = new Set(pairs.flatMap(p => [p, p[1] + p[0]]))

/** Edit cost where cw lookalikes count for less. */
export function callCost(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return 99
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) {
      const sub = a[i - 1] === b[j - 1] ? 0 : sim.has(a[i - 1] + b[j - 1]) ? 0.7 : 1
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + sub)
      if (cur[j] < best) best = cur[j]
    }
    if (best > max) return 99
    prev = cur
  }
  return prev[b.length]
}

/** Call lists for the check panel: contains, then near misses. */
export class CallIndex {
  calls: string[] = []
  set = new Set<string>()
  constructor(list: Iterable<string> = []) { this.load(list) }
  load(list: Iterable<string>) {
    this.set = new Set(list)
    this.calls = [...this.set].sort()
  }
  add(c: string) {
    if (this.set.has(c)) return
    this.set.add(c)
    this.calls.push(c)
  }
  has(c: string) { return this.set.has(c) }
  partial(q: string, max = 60) {
    if (q.length < 2) return []
    const re = q.includes('?') ? new RegExp(q.replace(/[/]/g, '\\/').replace(/\?+/g, '.')) : null
    const out: string[] = []
    for (const c of this.calls) if (re ? re.test(c) : c.includes(q)) { out.push(c); if (out.length >= 400) break }
    return out.sort((a, b) => rank(a, q) - rank(b, q) || a.length - b.length).slice(0, max)
  }
  near(q: string, max = 30, limit = 1) {
    if (q.length < 3 || q.includes('?')) return []
    const out: [string, number][] = []
    for (const c of this.calls) {
      if (c === q || c.includes(q)) continue
      const d = callCost(q, c, limit)
      if (d <= limit) out.push([c, d])
    }
    return out.sort((a, b) => a[1] - b[1]).slice(0, max).map(o => o[0])
  }
}
const rank = (c: string, q: string) => (c === q ? 0 : c.startsWith(q) ? 1 : c.endsWith(q) ? 2 : 3)

export function parseScp(txt: string): string[] {
  return txt.split(/\r?\n/).map(l => l.trim().toUpperCase()).filter(l => l && !l.startsWith('#') && /^[A-Z0-9/]+$/.test(l))
}

const CUT: Record<string, string> = { T: '0', O: '0', A: '1', U: '2', V: '3', E: '5', G: '7', D: '8', N: '9' }
export const uncut = (s: string) => s.toUpperCase().replace(/[TOAUVEGDN]/g, c => CUT[c])
export type CutStyle = 'none' | 'T' | 'TN' | 'TAN' | 'TAUVEGDN' | 'ON' | 'O' | 'N' | 'AN'
const CUTS: Record<CutStyle, Record<string, string>> = {
  none: {}, T: { 0: 'T' }, TN: { 0: 'T', 9: 'N' }, TAN: { 0: 'T', 1: 'A', 9: 'N' }, O: { 0: 'O' }, N: { 9: 'N' }, AN: { 1: 'A', 9: 'N' }, ON: { 0: 'O', 9: 'N' },
  TAUVEGDN: { 0: 'T', 1: 'A', 2: 'U', 3: 'V', 5: 'E', 7: 'G', 8: 'D', 9: 'N' },
}
export const cut = (s: string, style: CutStyle) => s.replace(/\d/g, d => CUTS[style][d] ?? d)
