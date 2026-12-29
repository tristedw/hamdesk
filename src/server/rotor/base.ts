import { EventEmitter } from 'node:events'
import type { RotorCfg } from '../../core/settings.ts'
import { turnBy, wrap, type RotorAct, type RotorLine, type RotorState } from '../../core/rotor.ts'
import { Link } from '../link.ts'
import { Still } from './still.ts'

/** let go of a held button for this long and the rotor stops, even if the window is gone */
const HOLD = 1500

/**
 * One rotor. A driver fills in ask, go, halt and data. This part works out which way it is turning,
 * whether it got there and whether it is still answering, so every rotor looks the same on screen.
 */
export abstract class Rotor extends EventEmitter<{ state: [RotorState]; log: [RotorLine] }> {
  s: RotorState
  lines: RotorLine[] = []
  protected l?: Link
  private t?: NodeJS.Timeout
  private hold?: NodeJS.Timeout
  private jogging = 0
  private heard = 0
  private moved = 0
  private from = -1
  private asked = 0
  private last = ''
  protected still = new Still()
  private sum = NaN
  /** quiet for this long means offline */
  protected quiet = 6000

  constructor(public c: RotorCfg, private every = 1000) {
    super()
    this.s = { id: c.id, online: false, az: -1, st: 'idle', tgt: -1, msg: '', fault: false }
  }
  protected start(l?: Link) {
    this.l = l
    l?.on('data', d => { this.data(d); this.push() })
    l?.on('open', () => { this.log('Connected'); this.opened(); this.ask() })
    l?.on('close', why => { if (this.s.msg !== why) this.log(`No link to the controller: ${why}`); this.s.msg = why; this.lost() })
    this.t = setInterval(() => { this.ask(); this.watch(); this.push() }, this.every)
  }
  get az() { return this.s.az < 0 ? -1 : Math.round(this.s.az) % 360 }

  protected abstract ask(): void
  protected abstract go(deg: number, freq: number): void
  protected abstract halt(freq: number): void
  protected data(_d: Buffer) {}
  protected opened() {}
  protected run(_dir: 1 | -1) {}
  /** things only some controllers can do */
  protected more(_a: RotorAct) {}

  log(m: string) { const x = { t: Date.now(), m }; this.lines = [...this.lines.slice(-59), x]; this.emit('log', x) }
  protected push() { const k = JSON.stringify(this.s); if (k === this.last) return; this.last = k; this.emit('state', this.s) }
  protected alive() { this.heard = Date.now(); this.s.online = true }
  protected lost() { this.s.online = false; this.s.st = 'idle'; this.s.tgt = -1; this.from = -1; this.asked = 0; this.still.clear(); this.sum = NaN; this.push() }

  /** A heading from a controller that says nothing else. */
  protected at(deg: number) {
    const s = this.s, now = Date.now(), az = wrap(deg - this.c.offset)
    this.alive()
    const d = s.az < 0 || this.from < 0 ? 0 : turnBy(this.from, az)
    // a parked rotor can read a degree either way, that is not a turn
    const way = s.st === 'cw' ? 1 : s.st === 'ccw' ? -1 : 0, go = way ? d * way >= 1 || d * way <= -3 : Math.abs(d) >= (this.asked ? 1 : 3)
    if (this.from < 0) this.from = az
    else if (go) { this.from = az; this.moved = now; if (!s.fault) s.msg = 'Turning'; s.st = d > 0 ? 'cw' : 'ccw' }
    // counts on past north, so the average does not break there
    this.sum = Number.isNaN(this.sum) ? az : this.sum + turnBy(wrap(this.sum), az)
    s.az = wrap(this.still.next(this.sum, s.st === 'cw' ? 1 : s.st === 'ccw' ? -1 : 0, now))
    this.settle(now)
  }
  private settle(now: number) {
    const s = this.s
    if (now - this.moved < Math.max(2000, this.every * 2.5)) return
    if (s.st !== 'idle') { s.st = 'idle'; if (s.tgt < 0) s.msg = 'Stopped' }
    if (s.tgt < 0 || !this.asked) return
    if (Math.abs(turnBy(s.az, s.tgt)) <= 5) { s.err = turnBy(s.tgt, s.az); s.tgt = -1; s.msg = 'On target'; this.asked = 0; return }
    // some boxes wait a few seconds before they reverse
    if (now - Math.max(this.moved, this.asked) > 9000) { const m = `Stopped at ${this.az}, wanted ${Math.round(s.tgt)}`; s.fault = true; s.msg = m; s.tgt = -1; this.asked = 0; this.log(m) }
  }
  private watch() { if (this.s.online && this.heard && Date.now() - this.heard > this.quiet) { this.s.msg = 'Not answering'; this.log('The controller stopped answering'); this.lost() } }

  turn(deg: number, freq = 0) {
    if (!Number.isFinite(deg)) return
    const d = Math.round(wrap(deg)) % 360, s = this.s
    this.unhold()
    if (!s.online) { this.log(`Not connected, turn to ${d} not sent`); throw new Error(`${this.c.name} is not connected`) }
    s.tgt = d; s.fault = false; s.msg = 'Turning'; this.asked = Date.now()
    this.log(`Turn to ${d}`)
    this.go(Math.round(wrap(d + this.c.offset)) % 360, freq)
    this.push()
  }
  stop(freq = 0) {
    this.unhold()
    this.s.tgt = -1; this.asked = 0; this.s.msg = 'Stopped'
    this.halt(freq)
    this.push()
  }
  jog(dir: 1 | -1) {
    if (!this.s.online) throw new Error(`${this.c.name} is not connected`)
    clearTimeout(this.hold)
    this.hold = setTimeout(() => this.stop(), HOLD)
    if (this.jogging === dir) return
    this.jogging = dir; this.s.tgt = -1; this.asked = 0; this.s.fault = false
    this.log(dir > 0 ? 'Running CW' : 'Running CCW')
    this.run(dir)
  }
  private unhold() { clearTimeout(this.hold); this.jogging = 0 }

  act(a: RotorAct) {
    if (a.t === 'turn') this.turn(a.deg)
    else if (a.t === 'stop') { this.log('Stop'); this.stop() }
    else if (a.t === 'jog') this.jog(a.dir > 0 ? 1 : -1)
    else this.more(a)
  }
  close() {
    const held = this.jogging !== 0
    if (held) this.stop()
    clearInterval(this.t); this.removeAllListeners()
    // give the stop time to get out before the port goes
    if (held) setTimeout(() => this.l?.close(), 80); else this.l?.close()
  }
}
