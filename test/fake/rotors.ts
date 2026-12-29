// Pretend rotor controllers. Each speaks the real box's protocol.
export type FakeKind = 'gs232a' | 'gs232b' | 'dcu1' | 'spid1' | 'spid2' | 'prosistel' | 'rc2800' | 'easycomm'
const p3 = (n: number) => String(Math.round(n)).padStart(3, '0')

export class FakeRotor {
  az = 90; to = 90; stops = 0; jog = 0; el = 12; stuck = false
  private b = ''
  private bin: number[] = []
  private next = 90
  private at = Date.now()
  constructor(private kind: FakeKind, private speed = 40) {}
  private move() {
    const now = Date.now(), n = ((now - this.at) / 1000) * this.speed
    this.at = now
    if (this.stuck) return
    if (this.jog) { this.az = (this.az + this.jog * n + 360) % 360; this.to = this.az; return }
    const d = ((this.to - this.az + 540) % 360) - 180
    this.az = Math.abs(d) <= n ? this.to : (this.az + Math.sign(d) * n + 360) % 360
  }
  private halt() { this.jog = 0; this.to = this.az; this.stops++ }
  private go(d: number) { this.jog = 0; this.to = d % 360 }
  feed(d: Buffer): (number[] | string)[] {
    this.move()
    if (this.kind.startsWith('spid')) return this.spid(d)
    this.b += d.toString('latin1')
    const o: string[] = [], end = this.kind === 'easycomm' ? '\n' : this.kind === 'dcu1' ? ';' : '\r'
    for (let i; (i = this.b.indexOf(end)) >= 0; ) { const c = this.b.slice(0, i).replace(/[\r\n]/g, ''); this.b = this.b.slice(i + 1); const r = this.line(c); if (r) o.push(r) }
    return o
  }
  private line(c: string): string | undefined {
    let m: RegExpMatchArray | null
    switch (this.kind) {
      case 'gs232a': case 'gs232b':
        if (c === 'C') return this.kind === 'gs232a' ? `+0${p3(this.az)}\r\n` : `AZ=${p3(this.az)}\r\n`
        if (c === 'C2') return this.kind === 'gs232a' ? `+0${p3(this.az)}+0000\r\n` : `AZ=${p3(this.az)}EL=000\r\n`
        if ((m = c.match(/^M(\d{3})$/)) || (m = c.match(/^W(\d{3}) \d{3}$/))) this.go(+m[1])
        if (c === 'S') this.halt(); if (c === 'R') this.jog = 1; if (c === 'L') this.jog = -1
        return
      case 'dcu1':
        if (c === 'AI1') return ';' + p3(this.az)
        if ((m = c.match(/^AP1(\d{3})$/))) this.next = +m[1]
        if (c === 'AM1') this.go(this.next); if (c === '') this.halt()
        return
      case 'prosistel':
        if (c === '\x02A?') return `\x02A,?,${p3(this.az)},R\r`
        if (c === '\x02AS') return '\x02A,S,R\r'
        if ((m = c.match(/^\x02AG(\d{1,3})$/))) { if (+m[1] === 997) this.halt(); else this.go(+m[1]); return '\x02A,G,R\r' }
        return
      case 'rc2800':
        if (c[0] === 'E') return 'E=0.0 S=9 S\r'
        if ((m = c.match(/^A(\d+)$/))) this.go(+m[1]); else if (c === 'S') this.halt(); else if (c !== 'A') return
        return `A=${this.az.toFixed(1)} S=9 S\r`
      case 'easycomm':
        if (/^AZ EL ?$/.test(c)) return `AZ${this.az.toFixed(1)} EL${this.el.toFixed(1)}\n`
        if (/^AZ$/.test(c)) return `AZ${this.az.toFixed(1)}\n`
        if (/^EL$/.test(c)) return `EL${this.el.toFixed(1)}\n`
        if ((m = c.match(/^AZ(\d+(?:\.\d+)?)/))) this.go(+m[1])
        if (/^SA/.test(c)) this.halt(); if (c === 'MR') this.jog = 1; if (c === 'ML') this.jog = -1
        return
    }
  }
  private spid(d: Buffer) {
    const o: number[][] = [], two = this.kind === 'spid2', dig = (n: number, l: number) => [...String(Math.round(n)).padStart(l, '0')].map(Number)
    this.bin.push(...d)
    while (this.bin.length >= 13) {
      if (this.bin[0] !== 0x57 || this.bin[12] !== 0x20) { this.bin.shift(); continue }
      const f = this.bin.splice(0, 13), n = (i: number, l: number) => f.slice(i, i + l).reduce((a, x) => a * 10 + x - 48, 0)
      if (f[11] === 0x0f) this.halt()
      if (f[11] === 0x2f) { if (two) { this.go(n(1, 4) / f[5] - 360); this.el = n(6, 4) / f[10] - 360 } else this.go(n(1, 3) - 360) }
      // the box only answers status and stop
      if (f[11] !== 0x2f) o.push(two ? [0x57, ...dig((this.az + 360) * 10, 4), 2, ...dig((this.el + 360) * 10, 4), 2, 0x20] : [0x57, ...dig(this.az + 360, 3), 0x20])
    }
    return o
  }
}
