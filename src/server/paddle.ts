import { performance } from 'node:perf_hooks'
import { Fist, type El } from '../core/station.ts'
import type { Keyer, Lines } from './keyer.ts'

type Shifter = Keyer & { shift: (l: [number, Lines][], end: number) => Promise<boolean> }
export const canPaddle = (k: Keyer | null): k is Shifter => !!k && typeof (k as Partial<Shifter>).shift === 'function'
/** Plays a paddle on the key line, a fixed time behind the hand so the link's hiccups are not heard. */
export class Paddle {
  private q: { at: number; len: number; gap: number; dit: number }[] = []
  private fist: Fist
  private run = 0
  private going = false
  constructor(private k: Shifter, lead: number, private to: { on: () => void; off: () => void }, private hang = 350) { this.fist = new Fist(lead) }
  put(e: El) {
    if (!(e.wpm >= 5 && e.wpm <= 60) || !(e.gap >= 0)) return
    this.q.push({ ...this.fist.next(performance.now(), e), gap: e.gap, dit: 1200 / e.wpm })
    if (!this.going) this.play()
  }
  private async play() {
    const me = ++this.run, c = this.k.cfg, p = c.pttLine !== 'none' && c.pttLine !== c.line ? c.pttLine : null, l = (w: 'DTR' | 'RTS', on: boolean): Lines => (w === 'DTR' ? { dtr: on } : { rts: on })
    this.going = true; this.to.on()
    // due is when the last one should have ended, behind is how far we run after the plan
    let first = true, ok = true, end = 0, due = 0, behind = 0
    while (ok && me === this.run) {
      const some = this.q.splice(0)
      if (!some.length) {
        if (performance.now() - end > this.hang) break
        await new Promise(r => setTimeout(r, 8)); continue
      }
      // the key line can start late, on a slow computer most of all. Everything after it moves along, or the gaps would go missing.
      // All that is here goes out in one list, so a busy moment in between is not heard
      const now = performance.now(), list: [number, Lines][] = []
      let to = 0
      for (const e of some) {
        // only a pause is long enough to catch up in
        if (e.gap > e.dit * 5) behind = Math.max(0, behind - (e.gap - e.dit * 5))
        const at = Math.max(to, e.at + behind - now)
        if (first && p) list.push([Math.max(0, at - c.lead), l(p, true)])
        first = false
        list.push([at, l(c.line, true)], [to = at + e.len, l(c.line, false)])
      }
      due = now + to
      ok = await this.k.shift(list, to)
      end = performance.now()
      if (end - due > 12) behind += end - due
    }
    if (me !== this.run) return
    if (ok && p) await this.k.shift([[0, l(p, false)]], 0)
    if (me !== this.run) return
    this.going = false; this.q = []; this.fist.reset(); this.to.off()
    if (!ok) this.k.stop()
  }
  /** The caller lets go of the key line. */
  stop() { this.run++; this.going = false; this.q = []; this.fist.reset() }
}
