import dgram from 'node:dgram'
import type { RotorCfg } from '../../core/settings.ts'
import { pad3 } from '../../core/rotor.ts'
import { rotorStopXml, rotorXml } from '../../core/broadcast.ts'
import { Link } from '../link.ts'
import { udpSend } from '../aux.ts'
import { Rotor } from './base.ts'
import { OwnSerial, OwnSim, OwnWeb } from './own.ts'

/** Controllers that trade short lines of text. re picks the heading out of whatever has come in. */
interface Talk { ask: string; go: (deg: number) => string; stop: string; run?: [cw: string, ccw: string]; re: RegExp; hi?: string }
const TALK: Partial<Record<RotorCfg['kind'], Talk>> = {
  gs232: { ask: 'C\r', go: d => `M${pad3(d)}\r`, stop: 'S\r', run: ['R\r', 'L\r'], re: /(?:\+0|AZ=)(\d{3})(?=\D)/g },
  dcu1: { ask: 'AI1;', go: d => `AP1${pad3(d)};AM1;`, stop: ';', re: /(?<![\w.])(\d{3}(?:\.\d)?)(?:;|$)/g },
  prosistel: { ask: '\x02A?\r', go: d => `\x02AG${pad3(d)}\r`, stop: '\x02AG997\r', re: /\x02A,\?,(\d+(?:\.\d+)?),\w\r/g, hi: '\x02AS\r' },
  rc2800: { ask: 'A\r', go: d => `A${d}\r`, stop: 'S\r', re: /A(?: P)?= *(\d+(?:\.\d+)?) S=/g },
  // asks for both, some boxes ignore AZ alone
  easycomm: { ask: 'AZ EL \n', go: d => `AZ${d}.0\n`, stop: 'SA\n', run: ['MR\n', 'ML\n'], re: /AZ(-?\d+(?:\.\d+)?)(?=[\s;])/g },
  rotctld: { ask: 'p\n', go: d => `P ${d}.0 0.0\n`, stop: 'S\n', run: ['M 16 -1\n', 'M 8 -1\n'], re: /(-?\d+\.\d+)\n-?\d+\.\d+\n/g },
}
class Texter extends Rotor {
  private b = ''
  constructor(c: RotorCfg, private k: Talk) { super(c, 750); this.start(linkFor(c)) }
  protected opened() { this.b = ''; if (this.k.hi) this.l!.write(this.k.hi) }
  protected ask() { this.l!.write(this.k.ask) }
  protected go(deg: number) { this.l!.write(this.k.go(deg)) }
  protected halt() { this.l!.write(this.k.stop) }
  protected run(dir: 1 | -1) { const r = this.k.run; if (r) this.l!.write(dir > 0 ? r[0] : r[1]) }
  protected data(d: Buffer) {
    this.b = (this.b + d.toString('latin1')).slice(-120)
    let end = 0
    for (const m of this.b.matchAll(this.k.re)) { this.at(+m[1]); end = m.index + m[0].length }
    this.b = this.b.slice(end)
  }
}
const linkFor = (c: RotorCfg) => new Link(c.net || c.kind === 'rotctld' ? { tcp: { host: c.host, port: c.tcpPort || 4533 } } : { serial: c.port })

/** SPID boxes use 13 byte frames, with 360 added to every angle. */
class Spid extends Rotor {
  private b: number[] = []
  private ph = 1
  private pv = 1
  private el = 0
  constructor(c: RotorCfg) { super(c, 1000); this.start(linkFor(c)) }
  private get two() { return this.c.kind === 'spid2' }
  private send(k: number, az?: number) {
    const f = [0x57, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, k, 0x20], dig = (n: number, len: number) => [...String(Math.round(n)).padStart(len, '0')].map(x => x.charCodeAt(0))
    if (az !== undefined) {
      // az only here, so the elevation it is at goes back unchanged
      if (this.two) { f.splice(1, 4, ...dig(this.ph * (360 + az), 4)); f[5] = this.ph; f.splice(6, 4, ...dig(this.pv * (360 + this.el), 4)); f[10] = this.pv }
      else f.splice(1, 4, ...dig(360 + az, 3), 0x30)
    }
    this.l!.write(Uint8Array.from(f))
  }
  protected ask() { this.send(0x1f) }
  protected halt() { this.send(0x0f) }
  protected go(deg: number) { this.send(0x2f, deg) }
  protected data(d: Buffer) {
    this.b.push(...d)
    const n = this.two ? 12 : 5
    while (this.b.length >= n) {
      if (this.b[0] !== 0x57 || this.b[n - 1] !== 0x20) { this.b.shift(); continue }
      const f = this.b.splice(0, n)
      if (this.two) { this.ph = f[5] || 1; this.pv = f[10] || 1; this.el = f[6] * 100 + f[7] * 10 + f[8] + f[9] / 10 - 360 }
      this.at(f[1] * 100 + f[2] * 10 + f[3] + (this.two ? f[4] / 10 : 0) - 360)
    }
  }
}

/** Another program has the rotor. We ask it over UDP, and hear the heading if it broadcasts it. */
class Pst extends Rotor {
  private u = dgram.createSocket({ type: 'udp4', reuseAddr: true })
  constructor(c: RotorCfg) {
    super(c)
    this.quiet = 1e12
    this.u.on('error', () => {})
    this.u.on('message', d => { const m = d.toString('latin1').match(/^(.*?) @ (-?\d+)/); if (m && m[1].trim().toLowerCase() === c.name.trim().toLowerCase()) { this.quiet = 6000; this.at(+m[2] / 10 + c.offset); this.push() } })
    this.u.bind(13010)
    this.s.online = true
    this.start()
  }
  private to() { return `${this.c.host}:${this.c.tcpPort || 12040}` }
  protected ask() {}
  protected go(_deg: number, freq: number) {
    const want = this.s.tgt
    udpSend(this.to(), rotorXml(this.c.name, want, this.c.offset, freq))
    // nothing heard back so far, so show what was asked for
    if (this.quiet > 1e6) { this.s.az = want; this.s.tgt = -1; this.s.msg = 'Asked for this heading' }
  }
  protected halt(freq: number) { udpSend(this.to(), rotorStopXml(this.c.name, freq)) }
  close() { super.close(); this.u.close() }
}

export function makeRotor(c: RotorCfg): Rotor | null {
  const k = TALK[c.kind]
  if (k) return new Texter(c, k)
  switch (c.kind) {
    case 'own': return new OwnSerial(c)
    case 'ownweb': return new OwnWeb(c)
    case 'sim': return new OwnSim(c)
    case 'spid1': case 'spid2': return new Spid(c)
    case 'pst': return new Pst(c)
  }
  return null
}

const tag = (x: string, t: string) => x.match(new RegExp(`<${t}>([^<]*)</${t}>`))?.[1]
/** Other programs send turns here and hear the heading back. */
export class RotorShare {
  private s = dgram.createSocket({ type: 'udp4', reuseAddr: true })
  private t: NodeJS.Timeout
  constructor(port: number, private to: string, private all: () => Rotor[], onErr: (e: string) => void) {
    this.s.on('error', e => onErr(`Could not listen for rotor commands on port ${port}: ${e.message}`))
    this.s.on('message', d => this.msg(d.toString('utf8')))
    this.s.bind(port)
    this.t = setInterval(() => { for (const r of this.mine()) if (r.s.online && r.s.az >= 0) udpSend(this.to, `${r.c.name} @ ${Math.round(r.s.az * 10) % 3600}`) }, 500)
  }
  // rotors run by PstRotator would send the message straight back here
  private mine() { return this.all().filter(r => r.c.kind !== 'pst') }
  private msg(x: string) {
    const n = tag(x, 'rotor')?.trim().toLowerCase(), l = this.mine(), r = l.find(y => y.c.name.trim().toLowerCase() === n) ?? (l.length === 1 ? l[0] : undefined)
    if (!r) return
    if (/<stop\b/.test(x)) { r.log('Stop, from another program'); r.stop(); return }
    const go = parseFloat(tag(x, 'goazi') ?? '')
    if (Number.isFinite(go)) { r.log('Next turn is from another program'); try { r.turn(go - (parseFloat(tag(x, 'offset') ?? '') || 0)) } catch { /* it is offline and says so in its log */ } }
  }
  close() { clearInterval(this.t); this.s.close() }
}
