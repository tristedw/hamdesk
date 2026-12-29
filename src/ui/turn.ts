/** The tuning knob without the drawing. It glides on screen, and the radio gets a few of the steps and always the last. */
export interface TurnOut {
  now: () => number
  /** to the radio */
  send: (hz: number) => void
  /** on the screen */
  show: (hz: number) => void
  /** standing still again */
  done: () => void
}
/** time between two frequencies sent to the radio, ms */
export const GAP = 80
const round = (hz: number) => Math.round(hz / 10) * 10

export class Turn {
  private at = 0
  private to = 0
  private sent = 0
  private sentAt = -1e9
  private last = 0
  private v = 0
  live = false
  /** where it is going to stop */
  get end() { return round(this.to) }
  constructor(private out: TurnOut) {}
  private begin(from: number) { if (this.live) return; this.live = true; this.at = this.to = this.sent = from; this.v = 0; this.last = this.out.now() - 100 }
  private go(hz: number) { this.to = Math.max(30000, this.to + hz) }
  /** Moved this many pixels. Slow is fine tuning, fast covers ground. `fine` is Hz for one slow pixel. */
  drag(from: number, px: number, fine: number) {
    this.begin(from)
    const t = this.out.now(), dt = Math.max(4, t - this.last); this.last = t
    // speed evened out over a few moves, or one late move would jump
    const k = Math.min(1, dt / 40); this.v += (Math.abs(px) / dt - this.v) * k
    this.go(px * fine * (1 + Math.min(24, (this.v * 3.4) ** 1.8)))
  }
  /** One click of a wheel or an arrow key. Clicks close together count for more. */
  notch(from: number, n: number, step: number) {
    this.begin(from)
    const t = this.out.now(), dt = t - this.last; this.last = t
    this.go(n * step * (dt < 25 ? 5 : dt < 50 ? 3 : dt < 90 ? 2 : 1))
  }
  /** Call for every picture drawn. Returns false once it stands still and the radio has the last frequency. */
  frame(glide = true): boolean {
    if (!this.live) return false
    const gap = this.to - this.at, end = round(this.to)
    this.at = !glide || Math.abs(gap) < 8 ? this.to : this.at + gap * 0.32
    const hz = this.at === this.to ? end : round(this.at), t = this.out.now()
    this.out.show(hz)
    if (hz !== this.sent && t - this.sentAt >= GAP) { this.sent = hz; this.sentAt = t; this.out.send(hz) }
    if (this.at !== this.to || this.sent !== end || t - this.last < 120) return true
    this.live = false; this.out.done()
    return false
  }
  /** Something else tuned the radio. */
  drop() { if (this.live) { this.live = false; this.out.done() } }
}
