import type { El } from './station.ts'

export interface IambicTo {
  now: () => number
  /** calls back after this many ms, returns how to cancel it */
  after: (ms: number, f: () => void) => () => void
  /** an element starts now. at is when it should have, len how long it is */
  el: (e: El, at: number, len: number) => void
  idle?: () => void
}
/** A paddle keyer: two levers in, evenly timed dits and dahs out. Each element is passed on when it starts. */
export class Iambic {
  private held = { dit: false, dah: false }
  private want = { dit: false, dah: false }
  private last: 'dit' | 'dah' | null = null
  /** end of the last element */
  private end = -Infinity
  private stopIt: (() => void) | null = null
  wpm = 20
  /** B adds one more element when both levers are let go */
  b = true
  constructor(private to: IambicTo) {}
  get on() { return this.stopIt !== null }
  press(k: 'dit' | 'dah') { this.held[k] = true; this.want[k] = true; if (!this.stopIt) this.next(true) }
  release(k: 'dit' | 'dah') { this.held[k] = false }
  /** Everything up, nothing more comes. */
  clear() { this.held = { dit: false, dah: false }; this.want = { dit: false, dah: false }; this.stopIt?.(); this.stopIt = null; this.last = null }
  private next(fresh = false) {
    this.stopIt = null
    const other = this.last === 'dit' ? 'dah' : 'dit', same = this.last ?? 'dah', is = (k: 'dit' | 'dah') => this.want[k] || this.held[k]
    const k = is(other) ? other : is(same) ? same : null
    if (!k) { this.last = null; this.to.idle?.(); return }
    const dit = 1200 / this.wpm, now = this.to.now(), len = k === 'dah' ? dit * 3 : dit
    // in a run the clock is the last element, not when the timer happened to fire
    const at = fresh ? Math.max(now, this.end + dit) : this.end + dit
    if (at > now + 1) { this.stopIt = this.to.after(at - now, () => this.next(fresh)); return }
    const gap = Math.min(12950, Math.round(at - this.end))
    this.last = k; this.end = at + len
    this.want[k] = false
    const o = k === 'dit' ? 'dah' : 'dit'
    if (this.b && this.held[o]) this.want[o] = true
    this.to.el({ dah: k === 'dah', gap, wpm: this.wpm }, at, len)
    this.stopIt = this.to.after(Math.max(0, this.end + dit - now), () => this.next())
  }
}
