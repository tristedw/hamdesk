import type { Fake, State } from './radios.ts'

/** An FT-450D as its CAT book describes it, with a band full of stations to listen to. */
export class Fake450 implements Fake {
  s: State = { A: 14025000, B: 14030000, mode: { A: 'CW', B: 'CW' }, vfo: 'A', split: false, ptt: false, rit: 0, ritOn: false, wpm: 20, sent: '', narrow: false, data: false, af: '128' }
  log: string[] = []
  /** every mode it was told to use */
  modes: string[] = []
  /** plain settings: command, then what it takes */
  reg: Record<string, string> = { RG0: '255', SQ0: '000', GT0: '4', PA0: '1', RA0: '0', NB0: '0', NR0: '0', RL0: '05', SH0: '16', IS0: '+0000', BP00: '000', BP01: '200', CO00: '00', CO01: '16', PC: '100', MG: '128', VX: '0', VD: '0500', VG: '128', ML0: '000', MS: '2', KR: '1', BI: '1', SD: '0200', CS: '0', KP: '06', CT0: '0', OS0: '0', CN0: '12', LK: '0', FS: '0', DA: '0400', SC: '0', TS: '0', AC: '000' }
  private ok: Record<string, RegExp> = { RG0: /^([01]\d\d|2[0-4]\d|25[0-5])$/, SQ0: /^([01]\d\d|2[0-4]\d|25[0-5])$/, GT0: /^[0-4]$/, RL0: /^(0[1-9]|1[01])$/, SH0: /^([0-2]\d|3[01])$/, IS0: /^[+-](0\d{3}|1000)$/, BP00: /^00[01]$/, BP01: /^(?!000)([0-3]\d\d|400)$/, CO00: /^(-[12]|0[0-2])$/, CO01: /^(0[1-9]|[12]\d|3[0-2])$/, PC: /^(0(0[5-9]|[1-9]\d)|100)$/, VD: /^(0[1-9]|[12]\d|30)00$/, ML0: /^00[01]$/, MS: /^[123]$/, SD: /^\d{4}$/, KP: /^(0[2-9]|10)$/, CT0: /^[012]$/, OS0: /^[012]$/, CN0: /^[0-4]\d$/, DA: /^0[0-8]00$/, SC: /^[012]$/, AC: /^00[012]$/, MG: /^[012]\d\d$/, VG: /^[012]\d\d$/ }
  menu: Record<number, string> = { 1: '0', 3: '00', 10: '4', 16: '0200', 20: '06', 21: '20', 24: '30', 25: '+000', 47: '+05', 48: '100', 60: '12', 64: '128' }
  mem: Record<number, string> = { 1: '07074000+000000200000', 7: '14285000+000000200000', 501: '14000000+000000300000' }
  /** where stations are, hz and meter reading */
  air: [number, number][] = []
  /** the meter hangs a little unless AGC is fast */
  private hang = 0
  on = true
  /** needs something on the line 1 to 2 seconds before the real power on */
  sleepy = false
  dead = false
  private woke = 0
  /** the real one moves its dial this much between CW and sideband */
  pitch = 0
  private km: Record<string, string> = {}
  private txt = ''
  inMem = 0
  private memF = 0
  /** what its own display says */
  get shown() { return this.inMem ? this.memF : this.s[this.s.vfo] }
  feed(d: Buffer) { this.txt += d.toString('latin1'); const out: string[] = []; for (let i = this.txt.indexOf(';'); i >= 0; i = this.txt.indexOf(';')) { const m = this.txt.slice(0, i); this.txt = this.txt.slice(i + 1); if (!m) continue; const r = this.one(m); if (r !== undefined) out.push(r + ';') } return out }
  private meter() {
    const f = this.s[this.s.vfo], bw = this.s.mode[this.s.vfo] === 'CW' ? 300 : 1300
    let v = 20 + Math.floor(Math.random() * 14)
    for (const [z, db] of this.air) { const off = Math.abs(z - f); if (off < bw * 1.4) v = Math.max(v, db - Math.max(0, off - bw * 0.7) / bw * 200) }
    this.hang = this.reg.GT0 === '1' ? v : Math.max(v, this.hang - 8)
    return Math.round(this.hang)
  }
  private one(m: string): string | undefined {
    const s = this.s, k = m.slice(0, 2), a = m.slice(2), z = (n: number, d: number) => String(Math.abs(n)).padStart(d, '0'), M: Record<string, string> = { LSB: '1', USB: '2', CW: '3', FM: '4', AM: '5', RTTY: '6', CWR: '7', RTTYR: '9' }, inv = Object.fromEntries(Object.entries(M).map(([x, y]) => [y, x])), no = () => { this.log.push('refused ' + m); return '?' }, other = s.vfo === 'A' ? 'B' : 'A'
    if (!this.on) {
      const gap = Date.now() - this.woke; this.woke = Date.now()
      if (m === 'PS1' && !this.dead && (!this.sleepy || (gap > 1000 && gap < 2000))) this.on = true
      return
    }
    if (k === 'ID') return 'ID0244'
    if (k === 'PS') { if (!a) return 'PS1'; if (a === '0') this.on = false; return }
    if (k === 'FA' || k === 'FB') { const v = k[1] as 'A' | 'B'; if (!a) return k + z(s[v], 8); if (!/^\d{8}$/.test(a)) return no(); s[v] = +a; return }
    if (k === 'MD') { if (a === '0') return 'MD0' + (s.data ? (s.mode[s.vfo] === 'LSB' ? '8' : 'C') : M[s.mode[s.vfo]]); s.data = a[1] === 'C' || a[1] === '8'; const w = a[1] === 'C' ? 'USB' : a[1] === '8' ? 'LSB' : inv[a[1]]; if (!w || s.ptt) return no(); this.modes.push(w); if (this.pitch && (w === 'CW') !== (s.mode[s.vfo] === 'CW')) s[s.vfo] += w === 'CW' ? this.pitch : -this.pitch; s.mode[s.vfo] = w; return }
    if (k === 'FT') { if (!a) return 'FT' + (s.split ? 1 : 0); if (!/^[01]$/.test(a)) return no(); s.split = a === '1'; return }
    if (k === 'TX') { if (!a) return 'TX' + (s.ptt ? 1 : 0); if (!/^[01]$/.test(a)) return no(); s.ptt = a === '1'; return }
    if (k === 'VS') { if (!a) return 'VS' + (s.vfo === 'B' ? 1 : 0); s.vfo = a === '1' ? 'B' : 'A'; return }
    if (m === 'SV') { [s.A, s.B] = [s.B, s.A]; return }
    if (m === 'VV') { s[other] = s[s.vfo]; return }
    if (m === 'VM') { this.inMem ^= 1; return }
    if (k === 'IF') return a ? no() : `IF001${z(this.shown, 8)}${s.rit < 0 ? '-' : '+'}${z(s.rit, 4)}${s.ritOn ? 1 : 0}0${M[s.mode[s.vfo]]}${this.inMem}0120`
    if (m === 'RC') { s.rit = 0; return }
    if (/^R[UD]\d{4}$/.test(m)) { s.rit = (k === 'RU' ? 1 : -1) * +a; return }
    if (/^RT\d$/.test(m)) { s.ritOn = a === '1'; return }
    if (k === 'KS') { if (!a) return 'KS' + z(s.wpm, 3); if (!/^0([0-5]\d|60)$/.test(a)) return no(); s.wpm = +a; return }
    if (/^KM[123]/.test(m)) { if (a.length > 41) return no(); this.km[a[0]] = a.slice(1); return }
    if (k === 'KY') { if (a === '0') { s.sent += '<stop>'; return } const t = this.km[+a - 5]; if (!/^[678]$/.test(a)) return no(); s.sent += (t ?? '') + '|'; return }
    if (k === 'AG') { if (a === '0') return 'AG0' + s.af; if (!/^0[012]\d\d$/.test(a)) return no(); s.af = a.slice(1); return }
    if (k === 'NA') { if (a === '0') return 'NA0' + (s.narrow ? 1 : 0); s.narrow = a[1] === '1'; return }
    if (m === 'SM0') return 'SM0' + z(this.meter(), 3)
    if (k === 'RM') return { 5: 'RM5164', 4: 'RM4060', 6: 'RM6033' }[a] ?? no()
    if (/^RI[0-7]$/.test(m)) return m + '0'
    if (k === 'MR') { const v = this.mem[+a]; return v ? 'MR' + a + v : no() }
    if (k === 'MW') { if (!/^\d{3}\d{8}[+-]\d{4}[01]0[1-9BC]0[012][0-4]\d[012]$/.test(a)) return no(); this.mem[+a.slice(0, 3)] = a.slice(3); return }
    if (k === 'MC') { const v = this.mem[+a]; if (!v) return no(); s[s.vfo] = this.memF = +v.slice(0, 8); this.inMem = 1; s.mode[s.vfo] = inv[v[15]] ?? 'USB'; return }
    if (k === 'EX') { const n = +a.slice(0, 3), v = this.menu[n]; if (v === undefined) return no(); if (a.length === 3) return 'EX' + a + v; if (a.length - 3 !== v.length) return no(); this.menu[n] = a.slice(3); return }
    if (/^(BU0|BD0|QS|QI|QR|CH[01]|PB[012])$/.test(m)) { this.log.push(m); return }
    for (const r of ['BP00', 'BP01', 'CO00', 'CO01', m.slice(0, 3), k]) if (r in this.reg && m.startsWith(r)) {
      const v = m.slice(r.length)
      if (!v) return r + this.reg[r]
      if (this.ok[r] ? !this.ok[r].test(v) : !/^[01]$/.test(v)) return no()
      this.reg[r] = r === 'AC' && v === '002' ? '001' : v
      if (r === 'AC' && v === '002') this.log.push('tune')
      return
    }
    return no()
  }
}
