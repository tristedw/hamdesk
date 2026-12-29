// Pretend callers that answer a CQ, for practice without going on the air.
import { callCost } from './call.ts'
import type { Field } from './contest.ts'
import { PROVS, STATES, SECTION_GROUPS } from './sections.ts'

export interface Say { text: string; wpm: number; pitch: number; vol: number; delay: number }
export interface Who { call: string; x: Record<string, string>; ex: string }
interface Caller extends Who { wpm: number; pitch: number; vol: number; left: number }
type Rnd = () => number

const pick = <T,>(l: readonly T[], r: Rnd) => l[Math.floor(r() * l.length)]
const int = (lo: number, hi: number, r: Rnd) => lo + Math.floor(r() * (hi - lo + 1))
const PFX = ['K1', 'W2', 'N3', 'K4', 'W5', 'N6', 'K7', 'W8', 'N9', 'K0', 'VE3', 'DL1', 'DK5', 'G3', 'G4', 'F5', 'F6', 'I2', 'IK4', 'EA3', 'EA5', 'SP5', 'SP9', 'OK1', 'OM3', 'HA5', 'YU1', 'S57', 'S51', '9A2', 'UA3', 'RA3', 'UR5', 'LY2', 'YL2', 'ES5', 'OH2', 'SM5', 'LA7', 'OZ1', 'PA3', 'ON4', 'HB9', 'OE3', 'CT1', 'SV1', 'LZ2', 'YO3', 'JA1', 'JH4', 'JA7', 'PY2', 'LU5', 'CE3', 'ZL1', 'VK2', 'ZS6', 'KH6', 'KP4']
const NAMES = ['BOB', 'JIM', 'TOM', 'ED', 'JOHN', 'MIKE', 'DAN', 'AL', 'KEN', 'PETE', 'ANN', 'SUE', 'RON', 'JAN', 'IVO', 'LEO']

export const someCall = (r: Rnd = Math.random) => pick(PFX, r) + Array.from({ length: int(1, 3, r) }, () => String.fromCharCode(65 + int(0, 25, r))).join('')

/** An exchange that fits the contest fields. */
export function madeUp(fields: Field[], hit: { p: string; cqz: number; ituz: number; cont: string }, r: Rnd = Math.random): Record<string, string> {
  const x: Record<string, string> = {}, us = hit.p === 'K', ve = hit.p === 'VE'
  for (const f of fields) {
    if (f.opt) continue
    x[f.k] = f.t === 'nr' ? String(int(1, 1400, r)) : f.t === 'cqz' ? String(hit.cqz) : f.t === 'ituz' ? String(hit.ituz)
      : f.t === 'state' ? (us ? pick(STATES, r) : ve ? pick(PROVS, r) : 'DX')
      : f.list?.length ? pick(f.list, r) : f.t === 'sect' ? pick(SECTION_GROUPS.flatMap(g => g[1]), r)
      : f.t === 'name' ? pick(NAMES, r) : f.t === 'grid' ? String.fromCharCode(65 + int(3, 14, r), 65 + int(8, 15, r)) + int(10, 99, r)
      : f.t === 'num' ? String(int(18, 80, r)) : f.t === 'power' ? pick(['100', '200', '400', '1000', 'KW'], r) : f.t === 'prec' ? pick([...'QABUMS'], r) : f.t === 'ck' ? String(int(50, 99, r)) : f.t === 'cls' ? int(1, 5, r) + pick([...'ABCDEF'], r) : '1'
  }
  return x
}
const cuts = (s: string) => s.replace(/9/g, 'N').replace(/0/g, 'T')

export class Pileup {
  list: Caller[] = []
  /** the one we are working now */
  now: Caller | null = null
  worked = 0
  constructor(private o: { me: string; most: number; slow: number; fast: number; next: () => Who | null; rnd?: Rnd }) {}
  private get r() { return this.o.rnd ?? Math.random }
  private say(c: Caller, text: string, delay = 0): Say { return { text, wpm: c.wpm, pitch: c.pitch, vol: c.vol, delay } }
  private fill() {
    const want = int(1, this.o.most, this.r)
    for (let n = 0; this.list.length < want && n < 20; n++) {
      const w = this.o.next()
      if (!w || this.list.some(c => c.call === w.call)) continue
      this.list.push({ ...w, wpm: int(this.o.slow, this.o.fast, this.r), pitch: int(-300, 300, this.r), vol: 0.25 + this.r() * 0.75, left: int(2, 6, this.r) })
    }
  }
  private all(l = this.list) { return l.map(c => this.say(c, c.call, Math.floor(this.r() * 700))) }
  /** What comes back after we send this. */
  heard(t: string): Say[] {
    const w = t.toUpperCase().split(/\s+/).filter(Boolean), me = this.o.me
    const cq = w.some(x => /^(CQ|TEST|QRZ\??|TU|EE)$/.test(x)), ask = w.some(x => x.endsWith('?') || x === 'AGN')
    const hit = w.map(x => this.list.find(c => c.call === x)).find(Boolean)
    const end = cq && !!hit && this.now === hit
    if (hit && !end) {
      this.now = hit
      // our exchange came with his call, or it is just his call and a question mark
      return w.length > 1 && !ask ? [this.say(hit, (this.r() < 0.3 ? 'R ' : '') + hit.ex, 150)] : [this.say(hit, hit.call, 200)]
    }
    const part = w.map(x => x.replace(/\?/g, '')).filter(x => x.length > 1 && x !== me && !/^(CQ|TEST|QRZ|TU|EE|AGN|NR|5NN|599|R|DE)$/.test(x) && /[A-Z]/.test(x))
    const near = part.length && !end ? this.list.filter(c => part.some(p => c.call.includes(p) || (p.length > 3 && callCost(p, c.call, 1) <= 1))) : []
    if (near.length) {
      // sent him a wrong call with an exchange, he puts it right
      if (!ask && w.length > 1 && near.length === 1) { this.now = near[0]; return [this.say(near[0], `${near[0].call} ${near[0].call} ${near[0].ex}`, 200)] }
      return this.all(near)
    }
    if (ask && !cq) return this.now ? [this.say(this.now, this.now.ex, 150)] : this.all()
    if (!cq && !w.includes(me)) return this.now && w.length ? [this.say(this.now, this.now.ex, 150)] : []
    if (this.now) { this.list = this.list.filter(c => c !== this.now); this.now = null }
    this.list = this.list.filter(c => c.left-- > 0)
    this.fill()
    return this.all()
  }
  /** Checks what was logged against what was sent. */
  check(call: string, x: Record<string, string>): string | null {
    const c = this.now ?? this.list.find(y => y.call === call)
    if (!c) return `${call} was not calling you`
    this.now = c; this.worked++
    if (c.call !== call) return `The call was ${c.call}`
    const n = (s = '') => s.toUpperCase().replace(/^0+(?=\w)/, '')
    const bad = Object.entries(c.x).find(([k, v]) => n(x[k]) !== n(v))
    return bad ? `${call} sent ${bad[1]}, you logged ${x[bad[0]] || 'nothing'}` : null
  }
}
export const exText = (x: Record<string, string>, rst: boolean) => [rst ? '5NN' : '', ...Object.values(x).map(v => (/^\d+$/.test(v) ? cuts(v.length < 3 && v.length > 1 ? v : v) : v))].filter(Boolean).join(' ')
