// Pretend keyers and SO2R boxes.
import { cwMs } from '../../src/core/morse.ts'

/** K1EL WinKeyer 3. Opens on 00 02, reports busy, break in and a full buffer. */
export class FakeWinKeyer {
  fsk: number[] = []; fskOn: number[] = []
  open = false; wpm = 20; sent = ''; buf = ''; busy = false; tune = false; mode = 0; pins = 0; over = false
  send: (b: number[]) => void = () => {}
  private b: number[] = []
  private t?: NodeJS.Timeout
  private x = false
  private args: Record<number, number> = { 1: 1, 2: 1, 3: 1, 4: 2, 5: 3, 6: 1, 7: 0, 8: 0, 9: 1, 0x0a: 0, 0x0b: 1, 0x0c: 1, 0x0d: 1, 0x0e: 1, 0x0f: 15, 0x10: 1, 0x11: 1, 0x12: 1, 0x13: 0, 0x14: 1, 0x15: 0, 0x16: 1, 0x17: 1, 0x18: 1, 0x19: 1, 0x1a: 1, 0x1b: 2, 0x1c: 1, 0x1d: 1, 0x1e: 0, 0x1f: 0 }
  private status() { this.send([0xc0 | (this.busy ? 4 : 0) | (this.x ? 1 : 0)]) }
  feed(d: Buffer) {
    this.b.push(...d)
    while (this.b.length) {
      const c = this.b[0]
      if (c >= 0x20) { this.b.shift(); if (this.open) { this.buf += String.fromCharCode(c); if (this.buf.length > 128) this.over = true; this.flow(); this.go() } continue }
      if (c === 0) { if (this.b.length < 2) return []; const [, a] = this.b.splice(0, 2); if (a === 2) { this.open = true; this.send([31]) } if (a === 3) this.open = false; if (a === 4) this.b.shift(); if (a === 0x13) this.fsk = this.b.splice(0, 2); if (a === 0x13 && this.fsk[0]) this.fskOn = [...this.fsk]; continue }
      const n = this.args[c]
      if (this.b.length < n + 1) return []
      const [, a, b2] = this.b.splice(0, n + 1)
      if (!this.open) continue
      if (c === 2) this.wpm = a
      if (c === 9) this.pins = a
      if (c === 0x0e) this.mode = a
      if (c === 0x0b) this.tune = a === 1
      if (c === 0x0a) { this.buf = ''; clearTimeout(this.t); this.t = undefined; this.busy = false; this.x = false; this.status() }
      if (c === 0x15) this.status()
      void b2
    }
    return []
  }
  private flow() { const x = this.buf.length > 85; if (x !== this.x) { this.x = x; this.status() } }
  private go() {
    if (this.t || !this.buf) return
    if (!this.busy) { this.busy = true; this.status() }
    const c = this.buf[0]
    this.t = setTimeout(() => { this.buf = this.buf.slice(1); this.sent += c; this.t = undefined; this.flow(); if (this.buf) this.go(); else { this.busy = false; this.status() } }, cwMs(c, this.wpm))
  }
  /** someone touched the paddle */
  paddle() { this.buf = ''; clearTimeout(this.t); this.t = undefined; this.busy = false; this.send([0xc6]); this.status() }
  pot(n: number) { this.send([0x80 | n]) }
}

export class FakeOtrsp {
  got: string[] = []; tx = 0; rx = ''; aux: Record<string, string> = {}
  private b = ''
  feed(d: Buffer) {
    this.b += d.toString('latin1')
    const o: string[] = []
    for (let i; (i = this.b.indexOf('\r')) >= 0; ) {
      const c = this.b.slice(0, i); this.b = this.b.slice(i + 1); this.got.push(c)
      if (/^TX[12]$/.test(c)) this.tx = +c[2]
      if (/^RX[12][SR]?$/.test(c)) this.rx = c.slice(2)
      if (/^AUX[12]\d+$/.test(c)) this.aux[c[3]] = c.slice(4)
      if (c === '?NAME') o.push('NAMEFAKE BOX\r')
    }
    return o
  }
}
