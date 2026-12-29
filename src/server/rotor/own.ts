import http from 'node:http'
import type { RotorCfg } from '../../core/settings.ts'
import { MEM_KEYS, pad3, wrap, type RotorAct, type RotorMem } from '../../core/rotor.ts'
import { Link } from '../link.ts'
import { Rotor } from './base.ts'
import { Still } from './still.ts'
import { SimUno } from './sim.ts'

interface Status { az: number; raw: number; adc: number; st: 'idle' | 'cw' | 'ccw' | 'wait'; mode: number; tgt: number; cal: number; ph: number; fault: number; err: number; msg: string }

/** The Arduino controller on a G-450ADC (tristedw/rotor-controller). It works out motion, faults and calibration by itself, we show what it says. */
abstract class Own extends Rotor {
  protected quiet = 3000
  // the sensor counts about two for each degree
  private pot = new Still(2)
  protected abstract cmd(c: string): void
  protected status(m: Status) {
    const s = this.s, off = this.c.offset, start = s.mem?.start
    if (!s.online) this.pot.clear()
    this.alive()
    const dir = m.st === 'cw' ? 1 : m.st === 'ccw' ? -1 : 0, raw = this.still.next(m.raw, dir), one = (n: number) => Math.round(n * 10) / 10
    if (m.fault && !s.fault) this.log(`Fault: ${m.msg}`)
    Object.assign(s, { az: one(wrap(m.az - off + raw - m.raw)), raw: one(raw), adc: one(this.pot.next(m.adc, dir)), st: m.st, rawTgt: m.tgt >= 0 ? m.tgt : undefined, tgt: m.tgt >= 0 && start !== undefined ? wrap(start + m.tgt - off) : -1, cal: !!m.cal, ph: m.mode === 3 ? m.ph : 0, fault: !!m.fault, err: m.err, msg: m.msg })
  }
  protected mem(m: RotorMem) { this.alive(); this.s.mem = { fw: m.fw, range: m.range, start: m.start, leadcw: m.leadcw, leadccw: m.leadccw, runoff: m.runoff, stall: m.stall, maxrun: m.maxrun, dirdly: m.dirdly, margin: m.margin, db: m.db, ovl: m.ovl, avg: m.avg, tune: m.tune, filt: m.filt, pts: m.pts } }
  protected line(t: string) {
    if (!t.startsWith('{')) return
    let j: { t?: string; m?: string }
    // a line cut short by a reset is not worth an error
    try { j = JSON.parse(t) } catch { return }
    if (j.t === 's') this.status(j as unknown as Status)
    else if (j.t === 'c') this.mem(j as unknown as RotorMem)
    else if (j.t === 'e' && j.m) this.log(j.m)
  }
  protected go(deg: number) { this.cmd('M' + pad3(deg)) }
  protected halt() { this.cmd('S') }
  protected run(dir: 1 | -1) { this.cmd(dir > 0 ? 'R' : 'L') }
  protected more(a: RotorAct) {
    if (a.t === 'cal') this.cmd('CAL')
    else if (a.t === 'learn') { this.log(`Learn ${pad3(a.deg)} here`); this.cmd('H' + pad3(a.deg + this.c.offset)) }
    else if (a.t === 'point') this.cmd(`P${Math.round(a.adc)},${Math.round(a.raw)}`)
    else if (a.t === 'drop') this.cmd('PD' + Math.round(a.i))
    else if (a.t === 'clear') { this.log('Points cleared'); this.cmd('PC') }
    else if (a.t === 'defaults') { this.log('Back to factory settings'); this.cmd('DEF') }
    else if (a.t === 'set') {
      const k = MEM_KEYS[a.key]
      if (!k || !(a.v >= k.lo && a.v <= k.hi)) throw new Error(k ? `Use ${k.lo} to ${k.hi}` : `No setting called ${a.key}`)
      this.cmd(`X ${a.key} ${Math.round(a.v * (k.mul ?? 1))}`); this.log(`${a.key} set to ${a.v}`)
    }
  }
}

abstract class OwnLines extends Own {
  private b = ''
  private n = 0
  protected opened() { this.b = ''; this.n = 0 }
  protected ask() { this.cmd('?'); if (this.n++ % 25 === 0) this.cmd('?S') }
  protected text(t: string) {
    this.b += t
    for (let i = this.b.indexOf('\n'); i >= 0; i = this.b.indexOf('\n')) { this.line(this.b.slice(0, i).trim()); this.b = this.b.slice(i + 1) }
    if (this.b.length > 4000) this.b = ''
  }
}
export class OwnSerial extends OwnLines {
  // hupcl off keeps DTR low, otherwise opening the port resets the Uno
  constructor(c: RotorCfg, l?: Link) { super(c, 200); this.start(l ?? new Link(c.net ? { tcp: { host: c.host, port: c.tcpPort } } : { serial: { ...c.port, dtr: 'off', rts: 'off', hupcl: false } })) }
  protected data(d: Buffer) { this.text(d.toString('latin1')) }
  protected cmd(c: string) { this.l?.write(c + '\r') }
}
export class OwnSim extends OwnLines {
  private uno = new SimUno(t => { this.text(t); this.push() }, 3)
  constructor(c: RotorCfg) { super(c, 200); this.start(); this.opened(); this.log('Practice rotor ready') }
  protected cmd(c: string) { this.uno.feed(c + '\r') }
  close() { super.close(); this.uno.close() }
}
/** Same controller, but rotor-server on the station computer has the port. */
export class OwnWeb extends Own {
  private busy = false
  private seen = ''
  constructor(c: RotorCfg) { super(c, 250); this.start() }
  private get(p: string) {
    return new Promise<string>((ok, no) => {
      const r = http.get({ host: this.c.host || '127.0.0.1', port: this.c.tcpPort || 8450, path: p, timeout: 2500 }, s => { let t = ''; s.setEncoding('utf8'); s.on('data', d => { t += d; if (t.length > 200000) r.destroy(new Error('Too much')) }); s.on('end', () => (s.statusCode === 200 ? ok(t) : no(new Error(s.statusCode === 503 ? 'The controller is offline' : `rotor-server answered ${s.statusCode}`)))) })
      r.on('timeout', () => r.destroy(new Error('No answer'))); r.on('error', no)
    })
  }
  protected ask() {
    if (this.busy) return
    this.busy = true
    this.get('/api/state').then(t => {
      const j = JSON.parse(t) as { online: boolean; s: Status | null; c: RotorMem | null; log?: { t: string; m: string }[] }
      if (!j.online) { if (this.s.online) this.log('The controller is offline'); this.s.msg = 'rotor-server is up, the controller is not'; this.lost(); return }
      if (j.c) this.mem(j.c)
      if (j.s) this.status(j.s)
      const e = j.log?.at(-1), k = e ? e.t + e.m : ''
      if (k && this.seen && k !== this.seen) this.log(e!.m)
      this.seen = k; this.push()
    }).catch(e => { this.s.msg = (e as Error).message; if (this.s.online) this.lost(); else this.push() }).finally(() => { this.busy = false })
  }
  protected cmd(c: string) { this.get('/api/cmd?c=' + encodeURIComponent(c)).catch(e => { this.s.msg = (e as Error).message; this.log(`Not sent: ${(e as Error).message}`); this.push() }) }
}
