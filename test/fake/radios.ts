// Pretend radios. Each one takes bytes and gives back what the real one would send.
import { Fake450 } from './ft450.ts'
export interface Fake { feed(d: Buffer): (number[] | string)[]; s: State; log: string[] }
export interface State { A: number; B: number; mode: Record<'A' | 'B', string>; vfo: 'A' | 'B'; split: boolean; ptt: boolean; rit: number; ritOn: boolean; wpm: number; sent: string; narrow: boolean; data: boolean; af: string }
const fresh = (): State => ({ A: 14025000, B: 14030000, mode: { A: 'CW', B: 'CW' }, vfo: 'A', split: false, ptt: false, rit: 0, ritOn: false, wpm: 20, sent: '', narrow: false, data: false, af: '128' })
const le = (n: number, b: number) => { const s = String(Math.round(n)).padStart(b * 2, '0'); return Array.from({ length: b }, (_, i) => parseInt(s.slice(s.length - 2 - i * 2, s.length - i * 2), 16)) }
const unle = (b: number[]) => +[...b].reverse().map(x => x.toString(16).padStart(2, '0')).join('')
const bcdBe = (n: number, b: number) => le(n, b).reverse()
const bin = (n: number, b: number) => Array.from({ length: b }, (_, i) => Math.floor(n / 256 ** (b - 1 - i)) & 255)
const flip = (o: Record<string, string | number>) => Object.fromEntries(Object.entries(o).map(([a, b]) => [b, a]))
const other = (v: 'A' | 'B') => (v === 'A' ? 'B' : 'A') as 'A' | 'B'

abstract class Base implements Fake {
  s = fresh()
  log: string[] = []
  protected b: number[] = []
  protected out: (number[] | string)[] = []
  feed(d: Buffer) { this.out = []; this.b.push(...d); this.run(); return this.out }
  protected abstract run(): void
}

const CIV: Record<string, number> = { LSB: 0, USB: 1, AM: 2, CW: 3, RTTY: 4, FM: 5, CWR: 7, RTTYR: 8 }
/** level 0: 1980s, level 1: before the 25 command, level 2: current */
export class FakeIcom extends Base {
  constructor(private addr: number, private level: 0 | 1 | 2, private echo = false) { super() }
  private fil = 1
  protected run() {
    for (let i = this.b.indexOf(0xfd); i >= 0; i = this.b.indexOf(0xfd)) {
      const f = this.b.splice(0, i + 1)
      if (this.echo) this.out.push(f)
      if (f[0] !== 0xfe || f[2] !== this.addr) continue
      const r = this.one(f[4], f.slice(5, -1))
      this.out.push([0xfe, 0xfe, 0xe0, this.addr, ...(r === true ? [0xfb] : r === false ? [0xfa] : r), 0xfd])
    }
  }
  private one(c: number, p: number[]): number[] | boolean {
    const s = this.s, L = this.level, v = s.vfo, inv = flip(CIV), n = this.addr === 4 ? 4 : 5
    if (c === 0x03) return [3, ...le(s[v], n)]
    if (c === 0x05 || c === 0x00) { s[v] = unle(p); return true }
    if (c === 0x04) return [4, CIV[s.mode[v]], ...(L ? [this.fil] : [])]
    if (c === 0x06 || c === 0x01) { if (!inv[p[0]]) return false; s.mode[v] = inv[p[0]]; if (p[1]) this.fil = p[1]; s.data = false; return true }
    if (c === 0x07) { if (p[0] === 0) s.vfo = 'A'; else if (p[0] === 1) s.vfo = 'B'; else if (p[0] === 0xb0) [s.A, s.B, s.mode.A, s.mode.B] = [s.B, s.A, s.mode.B, s.mode.A]; else if (p[0] === 0xa0) s[other(v)] = s[v]; return true }
    if (c === 0x0f) { if (!p.length) return L ? [0x0f, s.split ? 1 : 0] : false; if (p[0] < 2) s.split = p[0] === 1; return true }
    if (c === 0x19 && L) return [0x19, 0, this.addr]
    if (c === 0x1c && L) { if (p[0] !== 0) return p.length < 2 ? [0x1c, p[0], 0] : true; if (p.length < 2) return [0x1c, 0, s.ptt ? 1 : 0]; s.ptt = p[1] === 1; return true }
    if (c === 0x14 && p[0] === 0x0c && L) { if (p.length < 3) { const x = String(Math.round((s.wpm - 6) / 42 * 255)).padStart(4, '0'); return [0x14, 0x0c, parseInt(x.slice(0, 2), 16), parseInt(x.slice(2), 16)] } s.wpm = Math.round(+(p[1].toString(16) + p[2].toString(16).padStart(2, '0')) / 255 * 42 + 6); return true }
    if (c === 0x14 && p[0] === 1) { if (p.length < 3) return [0x14, 1, parseInt('0' + s.af[0], 16), parseInt(s.af.slice(1), 16)]; s.af = p.slice(1).map(x => x.toString(16).padStart(2, '0')).join('').slice(1); return true }
    if (c === 0x17 && L === 2) { if (p[0] === 0xff) s.sent += '<stop>'; else { if (p.length > 30) return false; s.sent += String.fromCharCode(...p) } return true }
    if (c === 0x21 && L === 2) {
      if (p[0] === 0) { if (p.length < 3) return [0x21, 0, ...le(Math.abs(s.rit), 2), s.rit < 0 ? 1 : 0]; s.rit = unle(p.slice(1, 3)) * (p[3] ? -1 : 1); return true }
      if (p[0] === 1) { if (p.length < 2) return [0x21, 1, s.ritOn ? 1 : 0]; s.ritOn = p[1] === 1; return true }
    }
    if (c === 0x25 && L === 2) { const w = p[0] ? other(v) : v; if (p.length < 2) return [0x25, p[0], ...le(s[w], 5)]; s[w] = unle(p.slice(1)); return true }
    if (c === 0x26 && L === 2) { const w = p[0] ? other(v) : v; if (p.length < 2) return [0x26, p[0], CIV[s.mode[w]], s.data ? 1 : 0, this.fil]; if (!inv[p[1]]) return false; s.mode[w] = inv[p[1]]; s.data = p[2] === 1; if (p[3]) this.fil = p[3]; return true }
    return false
  }
}

const KW: Record<string, string> = { LSB: '1', USB: '2', CW: '3', FM: '4', AM: '5', RTTY: '6', CWR: '7', RTTYR: '9' }
/** Everything that talks in text up to a semicolon. */
abstract class Semi extends Base {
  protected run() { for (let i = this.b.indexOf(59); i >= 0; i = this.b.indexOf(59)) { const m = String.fromCharCode(...this.b.splice(0, i + 1)).slice(0, -1); const g = /^AG(0?)(\d{3})?$/.exec(m); if (g?.[2]) this.s.af = g[2]; const r = g ? (g[2] ? undefined : m + this.s.af) : this.one(m); if (r) this.out.push(r + ';') } }
  protected abstract one(m: string): string | undefined
}
export class FakeKenwood extends Semi {
  constructor(private kind: 'new' | 'old' | 'fn' | '890' | 'k3', private id = '019') { super() }
  private room = 0
  private dt = 0
  /** old ones answer ?; when hit too fast */
  private at = 0
  protected one(m: string) {
    const s = this.s, k = m.slice(0, 2), a = m.slice(2), inv = flip(KW), old = this.kind === 'old' || this.kind === 'fn', now = Date.now()
    if (old && now - this.at < 15 && this.at) { this.at = now; this.log.push('too fast ' + m); return '?' }
    this.at = now
    if (k === 'ID') return 'ID' + this.id
    if (m === 'PS') return 'PS1'
    if (k === 'FA' || k === 'FB') { const v = k[1] as 'A' | 'B'; if (!a) return k + String(s[v]).padStart(11, '0'); if (a.length !== 11) return '?'; s[v] = +a; return }
    if (k === 'IF') return 'IF' + String(s[s.vfo]).padStart(11, '0') + '     ' + (s.rit < 0 ? '-' : '+') + String(Math.abs(s.rit)).padStart(4, '0') + (s.ritOn ? '1' : '0') + '0' + '0' + '00' + (s.ptt ? '1' : '0') + KW[s.mode[s.vfo]] + (this.kind !== 'k3' && s.vfo === 'B' ? '1' : '0') + '0' + (s.split ? '1' : '0') + (this.kind === 'fn' ? '    ' : '000 ')
    if (k === 'MD') { if (!a) return old ? '?' : 'MD' + KW[s.mode[s.vfo]]; if (!inv[a]) return '?'; s.mode[s.vfo] = inv[a]; return }
    if (k === 'TX') { s.ptt = true; return }
    if (k === 'RX') { s.ptt = false; return }
    if (k === 'AI' || k === 'K3' || k === 'AN' || k === 'BW') return
    if (k === 'RC') { s.rit = 0; return }
    if (k === 'RU' || k === 'RD') { s.rit += (k === 'RU' ? 1 : -1) * (+a || 10); return }
    if (k === 'RT') { if (!a) return 'RT' + (s.ritOn ? 1 : 0); s.ritOn = a === '1'; return }
    if (this.kind === 'fn') { if (k === 'FN') { s.vfo = a === '1' ? 'B' : 'A'; return } if (k === 'SP') { s.split = a === '1'; return } return '?' }
    if (k === 'FR') { if (!a) return 'FR' + (s.vfo === 'B' ? 1 : 0); if (this.kind === 'k3') { s.split = false; return } s.vfo = a === '1' ? 'B' : 'A'; s.split = false; return }
    if (k === 'FT') { const tx = s.split ? other(s.vfo) : s.vfo; if (!a) return 'FT' + (tx === 'B' ? 1 : 0); s.split = (a === '1' ? 'B' : 'A') !== s.vfo; return }
    if (old) return '?'
    if (k === 'KS') { if (!a) return 'KS' + String(s.wpm).padStart(3, '0'); s.wpm = +a; return }
    if (k === 'KY') {
      if (!a) return 'KY' + (this.room > 0 ? (this.room--, 1) : 0)
      if (this.kind !== 'k3' && a === '0') { s.sent += '<stop>'; return }
      if (this.room > 0) { this.log.push('cw buffer full'); return '?' }
      const t = this.kind === '890' ? (a[0] === '2' ? a.slice(1) : null) : a[0] === ' ' ? a.slice(1) : null
      if (t === null || t.length > 24 || (this.kind === 'new' && t.length !== 24)) return '?'
      if (t === '\x04') s.sent += '<stop>'; else { s.sent += this.kind === 'new' ? t.trim() + (t.endsWith(' ') ? ' ' : '') : t; this.room = 2 }
      return
    }
    if (k === 'DA' && this.kind === 'new') { if (!a) return 'DA' + (s.data ? 1 : 0); s.data = a === '1'; return }
    if (k === 'OM' && this.kind === '890') { if (a.length < 2) return 'OM0' + KW[s.mode[s.vfo]]; const d = a[1]; s.data = 'CD'.includes(d); s.mode[s.vfo] = d === 'C' ? 'LSB' : d === 'D' ? 'USB' : inv[d]; return }
    if (this.kind === 'k3') { if (k === 'DT') { if (!a) return 'DT' + this.dt; this.dt = +a; return } if (m === 'SWT11') { [s.A, s.B] = [s.B, s.A]; return } if (k === 'OM') return 'OM AP----------' }
    return '?'
  }
}

const YW: Record<string, string> = { LSB: '1', USB: '2', CW: '3', FM: '4', AM: '5', RTTY: '6', CWR: '7', RTTYR: '9' }
export class FakeYaesu extends Semi {
  private mem = ''
  constructor(private o: { digits: 8 | 9; st: boolean; play: string; id: string }) { super() }
  protected one(m: string) {
    const s = this.s, k = m.slice(0, 2), a = m.slice(2), inv = flip(YW), o = this.o
    if (k === 'ID') return 'ID' + o.id
    if (k === 'FA' || k === 'FB') { const v = k[1] as 'A' | 'B'; if (!a) return k + String(s[v]).padStart(o.digits, '0'); if (a.length !== o.digits) return '?'; s[v] = +a; return }
    if (k === 'MD') { if (a.length === 1) return 'MD0' + (s.data ? (s.mode[s.vfo] === 'LSB' ? '8' : 'C') : YW[s.mode[s.vfo]]); s.data = a[1] === 'C' || a[1] === '8'; const w = a[1] === 'C' ? 'USB' : a[1] === '8' ? 'LSB' : inv[a[1]]; if (!w) return '?'; s.mode[s.vfo] = w; return }
    if (k === 'ST' && o.st) { if (!a) return 'ST' + (s.split ? 1 : 0); s.split = a !== '0'; return }
    if (k === 'FT') { if (o.st) return '?'; const tx = s.split ? other(s.vfo) : s.vfo; if (!a) return 'FT' + (tx === 'B' ? 1 : 0); s.split = (a === '3' ? 'B' : 'A') !== s.vfo; return }
    if (k === 'TX') { if (!a) return 'TX' + (s.ptt ? 1 : 0); s.ptt = a === '1'; return }
    if (k === 'VS') { if (!a) return 'VS' + (s.vfo === 'B' ? 1 : 0); s.vfo = a === '1' ? 'B' : 'A'; return }
    if (k === 'SV') { [s.A, s.B] = [s.B, s.A]; return }
    if (k === 'IF') return 'IF001' + String(s[s.vfo]).padStart(o.digits, '0') + (s.rit < 0 ? '-' : '+') + String(Math.abs(s.rit)).padStart(4, '0') + (s.ritOn ? 1 : 0) + '0' + YW[s.mode[s.vfo]] + '00000'
    if (k === 'RC') { s.rit = 0; return }
    if (k === 'RU' || k === 'RD') { s.rit = (k === 'RU' ? 1 : -1) * +a; return }
    if (k === 'RT') { s.ritOn = a === '1'; return }
    if (k === 'KS') { if (!a) return 'KS' + String(s.wpm).padStart(3, '0'); s.wpm = +a; return }
    if (k === 'KM' && a[0] === '1') { if (a.length > 51) return '?'; this.mem = a.slice(1); return }
    if (k === 'KY') { if (a === '0') s.sent += '<stop>'; else if (a === o.play) s.sent += this.mem + '|'; else return '?'; return }
    if (k === 'NA') { s.narrow = a[1] === '1'; return }
    if (k === 'AI' || k === 'AN') return
    return '?'
  }
}

const Y8: Record<string, number> = { LSB: 0, USB: 1, CW: 2, CWR: 3, AM: 4, FM: 8, RTTY: 0x0a }
export class Fake817 extends Base {
  constructor(private big = false) { super() }
  protected run() {
    while (this.b.length >= 5) {
      const f = this.b.splice(0, 5), s = this.s, op = f[4], ack = () => { if (!this.big) this.out.push([0]) }, inv = flip(Y8)
      if (op === 3) this.out.push([...bcdBe(s[s.vfo] / 10, 4), Y8[s.mode[s.vfo]]])
      else if (op === 0xf7) this.out.push([s.ptt ? (s.split ? 0 : 0x20) : 0xff])
      else if (op === 0xe7) this.out.push([0x05])
      else if (op === 1) { s[s.vfo] = unle(f.slice(0, 4).reverse()) * 10; ack() }
      else if (op === 7) { if (inv[f[0]]) s.mode[s.vfo] = inv[f[0]]; ack() }
      else if (op === 0x81) { s.vfo = other(s.vfo); ack() }
      else if (op === 0x02 || op === 0x82) { s.split = op === 2; ack() }
      else if (op === 0x08 || op === 0x88) { s.ptt = op === 8; ack() }
      else if (op === 0xf5) { s.rit = unle(f.slice(2, 4).reverse()) * 10 * (f[0] ? -1 : 1); ack() }
      else if (op === 0x05 || op === 0x85) { s.ritOn = op === 5; ack() }
      else if (op === 0xbb) this.out.push([0, 0])
      else ack()
    }
  }
}

const OY: Record<string, number> = { LSB: 0, USB: 1, CW: 2, AM: 4, FM: 6, RTTY: 8 }
const R7: Record<string, number> = { LSB: 0, USB: 1, CW: 2, AM: 3, FM: 4, RTTY: 5 }
export class FakeOldYaesu extends Base {
  private cat = false
  private pend?: number[]
  constructor(private kind: '1000MP' | '1000D' | '990' | '990a' | '920' | '890' | '600' | '100' | '747' | '757' | '767' | '980' | '736') { super() }
  protected run() { while (this.b.length >= 5) this.one(this.b.splice(0, 5)) }
  private rec(v: 'A' | 'B'): number[] {
    const s = this.s, f = s[v], m = s.mode[v]
    if (this.kind === '1000MP') return [0, ...bin(Math.round(f * 1.6), 4), 0, 0, R7[m], 0x80, 0, 0, 0, 0, 0, 0, 0]
    if (this.kind === '920') return [0, ...bin(f, 4), 0, 0, { LSB: 0, USB: 0x40, CW: 0x41, AM: 2, FM: 3, RTTY: 4 }[m] ?? 0, 0, 0, 0, 0, 0, 0]
    if (this.kind === '890') return [0, ...bin(f / 10, 3), 0, 0, R7[m], 0, 0]
    return [0, ...bin(f / 10, 3), 0, 0, 0, R7[m], 0, 0, 0, 0, 0, 0, 0, 0]
  }
  private one(f: number[]) {
    const s = this.s, op = f[4], p4 = f[3], K = this.kind, v = s.vfo
    if (K === '767' || K === '980') return this.shake(f)
    if (K === '736') { const hz = unle([...f.slice(0, 4)].reverse()) * 10; if (op === 0) this.cat = true; if (op === 0x80) this.cat = false; if (!this.cat) return; if (op === 1 || op === 0x1e) s.A = hz; if (op === 0x2e) s.B = hz; if (op === 7 || op === 0x17) s.mode.A = { 0: 'LSB', 1: 'USB', 2: 'CW', 8: 'FM' }[f[0]] ?? '?'; if (op === 0x0e || op === 0x8e) s.split = op === 0x0e; if (op === 8 || op === 0x88) s.ptt = op === 8; return }
    if (op === 1) s.split = p4 === 1
    else if (op === 5) s.vfo = p4 ? 'B' : 'A'
    else if (op === 0x0a) s[['1000MP', '1000D', '920'].includes(K) ? 'A' : v] = unle(f.slice(0, 4)) * 10
    else if (op === 0x8a) s.B = unle(f.slice(0, 4)) * 10
    else if (op === 0x0c) { const w = p4 & 0x80 ? 'B' : ['1000MP', '1000D', '920'].includes(K) ? 'A' : v; const t = K === '757' ? { 0: 'LSB', 1: 'USB', 2: 'CW', 3: 'CW', 4: 'AM', 5: 'FM' } : K === '100' ? { 0: 'LSB', 1: 'USB', 2: 'CW', 3: 'CWR', 4: 'AM', 5: 'RTTY', 6: 'FM' } : { 0: 'LSB', 1: 'USB', 2: 'CW', 3: 'CW', 4: 'AM', 5: 'AM', 6: 'FM', 7: 'FM', 8: 'RTTY', 9: 'RTTY' }; s.mode[w] = (t as Record<number, string>)[p4 & 0x7f] ?? s.mode[w]; s.narrow = (p4 & 0x7f) === 3 }
    else if (op === 0x0f) s.ptt = p4 === 1
    else if (op === 0x09) { if (p4 === 0xff) s.rit = unle(f.slice(0, 2)) * 10 * (f[2] ? -1 : 1); else if (p4 < 2) s.ritOn = p4 === 1 }
    else if (op === 0xfa) {
      if (K === '1000MP') this.out.push([(s.split ? 1 : 0) | (v === 'B' ? 0x10 : 0), 0, 0, 0x03, 0x93])
      if (K === '1000D') this.out.push([(s.split ? 1 : 0) | (s.ptt ? 0x80 : 0), 0x20, s.ptt ? 1 : 0, 0x10, 0x21])
      if (K === '990' || K === '990a') this.out.push([(s.split ? 1 : 0) | (v === 'B' ? 2 : 0) | (s.ptt ? 0x80 : 0), 0x20, 0, 0x09, 0x90])
      if (K === '920') this.out.push([(v === 'A' ? (s.split ? 1 : 0) : s.split ? 2 : 3) | (s.ptt ? 0x80 : 0), 0x20, 0, 0, 0, 0, 0x09, 0x20])
      if (K === '890') this.out.push([0x80 | (v === 'B' ? 0x40 : 0) | (s.split ? 4 : 0), 0, s.ptt ? 0x80 : 0, 0x08, 0x41])
      if (K === '100') this.out.push([(s.split ? 1 : 0) | (s.ptt ? 0x80 : 0), v === 'B' ? 4 : 0, 0, 0, 0, 0, 0, 0])
      if (K === '600') this.out.push([0, 0, 0, 6, 0])
    } else if (op === 0x10) {
      const A = this.rec('A'), B = this.rec('B'), cur = v === 'A' ? A : B
      if (K === '990a') this.out.push([(s.split ? 1 : 0) | (v === 'B' ? 2 : 0) | (s.ptt ? 0x80 : 0), 0, 0, 1, ...cur, ...cur, ...A, ...B, ...Array(1508 - 68).fill(0)])
      else if (K === '747') this.out.push([(s.split ? 2 : 0) | (v === 'B' ? 8 : 0), ...bcdBe(s[v], 4), 0, 0, 0, 0, ...bcdBe(s.A, 4), 0, 0, 0, 0, ...bcdBe(s.B, 4), 0, 0, 1, { FM: 1, AM: 2, CW: 4, USB: 8, LSB: 16 }[s.mode[v]] ?? 0, ...Array(319).fill(0)])
      else if (K === '757') { const M = { LSB: 0, USB: 1, CW: 2, AM: 4, FM: 5 } as Record<string, number>; this.out.push([(v === 'B' ? 8 : 0) | (s.ptt ? 0x20 : 0), 0, 0, 0, 0, ...le(s[v] / 10, 4), M[s.mode[v]], ...le(s.A / 10, 4), M[s.mode.A], ...le(s.B / 10, 4), M[s.mode.B], ...Array(55).fill(0)]) }
      else if (K === '600') this.out.push([0, 0, ...bin(s[v] / 10, 3), 0, 0, { LSB: 0, USB: 1, CW: 2, AM: 4, RTTY: 5 }[s.mode[v]] ?? 0, ...Array(11).fill(0)])
      else if (K === '100') this.out.push([5, ...bin(Math.round(s[v] / 1.25), 4), { LSB: 0, USB: 1, CW: 2, CWR: 3, AM: 4, RTTY: 5, FM: 6 }[s.mode[v]] ?? 0, ...Array(26).fill(0)])
      else if (p4 === 3) this.out.push([...A, ...B])
      else if (p4 === 2) this.out.push(K === '890' ? [0, ...cur, ...B] : K === '1000D' ? cur : [...cur, ...cur])
    }
  }
  private shake(f: number[]) {
    if (f[4] !== 0x0b) { this.pend = f; this.out.push(f); return }
    const c = this.pend, s = this.s, seven = this.kind === '767'
    if (!c) return
    this.pend = undefined
    const op = c[4], x = c[3]
    let len = 5
    if (op === 0) { this.cat = seven ? x === 0 : !this.cat; len = seven ? 86 : 148 }
    else if (!this.cat) return
    if (op === 1) len = seven ? 86 : 148
    if (op === 8) s[seven ? s.vfo : 'A'] = unle(c.slice(0, 4)) * 10
    if (op === 9 && seven) s.vfo = x ? 'B' : 'A'
    if (op === 0x0a) {
      const t = seven ? ['LSB', 'USB', 'CW', 'AM', 'FM', 'RTTY'] : ['LSB', 'USB', 'CW', 'CW', 'AM', 'AM', 'RTTY', 'FM']
      if (x >= 0x10 && x < 0x18) s.mode[seven ? s.vfo : 'A'] = t[x - 0x10]
      if (seven && x === 0x30) s.split = !s.split
      len = seven ? (x <= 0x15 ? 8 : 26) : 22
    }
    if (seven) {
      const M = { LSB: 0, USB: 1, CW: 2, AM: 3, FM: 4, RTTY: 5 } as Record<string, number>, v = s.vfo
      const full = [(s.ptt ? 1 : 0) | (s.split ? 8 : 0) | (v === 'B' ? 0x10 : 0) | (this.cat ? 0x80 : 0), ...bcdBe(s[v], 4), 0, M[s.mode[v]], 0, ...Array(6).fill(0), ...bcdBe(s.A, 4), 0, M[s.mode.A], ...bcdBe(s.B, 4), 0, M[s.mode.B], ...Array(60).fill(0)]
      this.out.push(full.slice(0, len).reverse())
    } else {
      const m = ['LSB', 'USB', 'CW', '', 'AM', '', 'RTTY', 'FM'].indexOf(s.mode.A)
      const full = [...Array(121).fill(0), this.cat ? 1 : 0, ...Array(19).fill(0), 0, m, ...le(s.A / 10, 4), (s.ptt ? 1 : 0) | (s.split ? 8 : 0) | 0x20]
      this.out.push(len === 5 ? [...le(s.A / 10, 4), 0x20] : full.slice(-len))
    }
  }
}

const TW: Record<string, string> = { AM: '0', USB: '1', LSB: '2', CW: '3', FM: '4' }
export class FakeTenTec extends Base {
  constructor(private kind: 'jupiter' | 'argo' | 'omni7') { super() }
  protected run() {
    for (;;) {
      const k = String.fromCharCode(this.b[0] ?? 0), c = String.fromCharCode(this.b[1] ?? 0)
      const L = k === '*' ? ({ A: 7, B: 7, M: 5, O: 4, N: 4, E: 5, T: 5, W: 4 }[c] ?? 3) : 3
      if (this.b.length < L) return
      const f = this.b.splice(0, L), s = this.s, inv = flip(TW), G = () => { if (this.kind === 'argo') this.out.push('G\r') }
      if (f[L - 1] !== 13) { this.log.push('bad frame'); this.b = []; return }
      if (k === '?') {
        if (c === 'A' || c === 'B') this.out.push([f[1], ...bin(s[c], 4), 13])
        if (c === 'M') this.out.push('M' + TW[s.mode.A] + TW[s.mode.B] + '\r')
        if (c === 'O' && this.kind !== 'omni7') this.out.push(this.kind === 'argo' ? [79, s.split ? 1 : 0, 13] : `O${s.split ? 1 : 0}\r`)
        if (c === 'N' && this.kind === 'omni7') this.out.push([78, s.split ? 1 : 0, 13])
        if (c === 'W') this.out.push([87, 20, 13])
        if (c === 'E') this.out.push(`EV${s.vfo}\r`)
        if (c === 'C') this.out.push([67, 0, s.ptt ? 1 : 0, 13])
      } else if (k === '*') {
        if (c === 'A' || c === 'B') s[c] = f[2] * 2 ** 24 + f[3] * 65536 + f[4] * 256 + f[5]
        if (c === 'M') { s.mode.A = inv[String.fromCharCode(f[2])]; s.mode.B = inv[String.fromCharCode(f[3])] }
        if (c === 'O' || c === 'N') s.split = (f[2] & 15) === 1
        if (c === 'E') s.vfo = f[3] === 66 ? 'B' : 'A'
        if (c === 'T') s.ptt = f[2] === 4
        G()
      } else if (k === 'Q' || k === '#') { s.ptt = c === '1'; G() }
    }
  }
}
export class FakeOrion extends Base {
  protected run() {
    for (let i = this.b.indexOf(13); i >= 0; i = this.b.indexOf(13)) {
      const m = String.fromCharCode(...this.b.splice(0, i + 1)).slice(0, -1), s = this.s, M = ['USB', 'LSB', 'CW', 'CWR', 'AM', 'FM', 'RTTY']
      const r = (t: string) => this.out.push('@' + t + '\r'), v = m[1] as 'A' | 'B'
      if (/^\?[AB]F/.test(m)) r(`${v}F${String(s[v]).padStart(8, '0')}`)
      else if (/^\*[AB]F/.test(m)) s[v] = +m.slice(3)
      else if (m === '?RMM') r('RMM' + M.indexOf(s.mode.A))
      else if (/^\*RMM/.test(m)) s.mode.A = M[+m[4]]
      else if (m === '?KV') r(`KV${s.vfo}${other(s.vfo)}${s.split ? other(s.vfo) : s.vfo}`)
      else if (/^\*KV/.test(m)) { s.vfo = m[3] as 'A' | 'B'; s.split = m[5] !== m[3] }
      else if (m === '?S') r(s.ptt ? 'STWF002R000S256' : 'SRM055S000')
      else if (m === '*TK') s.ptt = true
      else if (m === '*TU') s.ptt = false
      else if (/^\*CS/.test(m)) s.wpm = +m.slice(3)
      else if (m[0] === '/') s.sent += m.slice(1)
      else if (/^\*RMR/.test(m)) s.rit = +m.slice(4)
      else if (m === '?V') this.out.push('Version 3.032x7\r')
      else if (/^\?RMF/.test(m)) r('RMF500')
    }
  }
}
export class FakeAlinco extends Base {
  protected run() {
    for (let i = this.b.indexOf(13); i >= 0; i = this.b.indexOf(13)) {
      const m = String.fromCharCode(...this.b.splice(0, i + 1)).slice(0, -1), s = this.s, k = m.slice(2, 4), a = m.slice(4), M = ['LSB', 'USB', 'CW', 'CW', 'AM', 'FM']
      const r = (t: string) => this.out.push(m + '\r\n' + t + '\r\n')
      if (k === '0B') { s[s.vfo] = +a; r('OK') } else if (k === '0A') { s[other(s.vfo)] = +a; r('OK') }
      else if (k === '1A') { s.vfo = a === '2' ? 'B' : 'A'; r('OK') }
      else if (k === '2G') { s.mode[s.vfo] = M[+a]; r('OK') }
      else if (k === '2F') { s.split = a === '1'; r('OK') }
      else if (k === '3H') r('00' + '0' + { LSB: 0, USB: 1, CW: 3, AM: 4, FM: 5 }[s.mode[s.vfo]] + '00' + String(s[s.vfo]).padStart(10, '0') + String(s[other(s.vfo)]).padStart(10, '0'))
      else if (k === '3I') r(s.split ? 'ON' : 'OF')
      else if (k === '3B') r(s.ptt ? 'SEND' : 'REV')
      else r('OK')
    }
  }
}

/** One pretend radio for each protocol variant, with the model it stands for. */
export const FAKES: Record<string, () => Fake> = {
  'Icom IC-7300': () => new FakeIcom(0x94, 2), 'Icom IC-7610': () => new FakeIcom(0x98, 2), 'Icom IC-7100': () => new FakeIcom(0x88, 1), 'Icom IC-756PROIII': () => new FakeIcom(0x6e, 1, true), 'Icom IC-735': () => new FakeIcom(0x04, 0), 'Icom IC-751A': () => new FakeIcom(0x1c, 0, true), 'Ten-Tec Omni VI': () => new FakeIcom(4, 0),
  'Kenwood TS-590SG': () => new FakeKenwood('new', '023'), 'Kenwood TS-2000': () => new FakeKenwood('new', '019'), 'Kenwood TS-890': () => new FakeKenwood('890', '024'), 'Kenwood TS-850': () => new FakeKenwood('old', '009'), 'Kenwood TS-440': () => new FakeKenwood('fn', '004'), 'Elecraft K3': () => new FakeKenwood('k3', '017'),
  'Yaesu FTDX101': () => new FakeYaesu({ digits: 9, st: true, play: '6', id: '0681' }), 'Yaesu FT-710': () => new FakeYaesu({ digits: 9, st: true, play: '1', id: '0800' }), 'Yaesu FT-991A': () => new FakeYaesu({ digits: 9, st: false, play: '6', id: '0670' }), 'Yaesu FT-450D': () => new Fake450(), 'Yaesu FT-2000': () => new FakeYaesu({ digits: 8, st: false, play: '6', id: '0251' }),
  'Yaesu FT-857': () => new Fake817(), 'Yaesu FT-847': () => new Fake817(true), 'Yaesu FT-736R': () => new FakeOldYaesu('736'),
  'Yaesu FT-1000MP': () => new FakeOldYaesu('1000MP'), 'Yaesu FT-1000D': () => new FakeOldYaesu('1000D'), 'Yaesu FT-990': () => new FakeOldYaesu('990'), 'Yaesu FT-990 (firmware before 1.3)': () => new FakeOldYaesu('990a'), 'Yaesu FT-920': () => new FakeOldYaesu('920'), 'Yaesu FT-890': () => new FakeOldYaesu('890'), 'Yaesu FT-600': () => new FakeOldYaesu('600'), 'Yaesu FT-100': () => new FakeOldYaesu('100'), 'Yaesu FT-747GX': () => new FakeOldYaesu('747'), 'Yaesu FT-757GXII': () => new FakeOldYaesu('757'), 'Yaesu FT-767GX': () => new FakeOldYaesu('767'), 'Yaesu FT-980': () => new FakeOldYaesu('980'),
  'Ten-Tec Jupiter': () => new FakeTenTec('jupiter'), 'Ten-Tec Argonaut V': () => new FakeTenTec('argo'), 'Ten-Tec Omni VII': () => new FakeTenTec('omni7'), 'Ten-Tec Orion': () => new FakeOrion(), 'Alinco DX-77': () => new FakeAlinco(),
}
