import { performance } from 'node:perf_hooks'
import { Fist, type El } from '../core/station.ts'
import type { Keyer, Lines } from './keyer.ts'

type Shifter = Keyer & { shift: (l: [number, Lines][], end: number) => Promise<boolean> }
export const canPaddle = (k: Keyer | null): k is Shifter => !!k && typeof (k as Partial<Shifter>).shift === 'function'
/** Plays a paddle on the key line, a fixed time behind the hand so the link's hiccups are not heard. */
export class Paddle {
  private q: { at: number; len: number }[] = []
  private fist: Fist
  private run = 0
  private going = false
  constructor(private k: Shifter, lead: number, private to: { on: () => void; off: () => void }, private hang = 350) { this.fist = new Fist(lead) }
  put(e: El) {
    if (!(e.wpm >= 5 && e.wpm <= 60) || !(e.gap >= 0)) return
    this.q.push(this.fist.next(performance.now(), e))
    if (!this.going) this.play()
  }
  private async play() {
    const me = ++this.run, c = this.k.cfg, p = c.pttLine !== 'none' && c.pttLine !== c.line ? c.pttLine : null, l = (w: 'DTR' | 'RTS', on: boolean): Lines => (w === 'DTR' ? { dtr: on } : { rts: on })
    this.going = true; this.to.on()
    let first = true, ok = true, end = 0
    while (ok && me === this.run) {
      const e = this.q.shift()
      if (!e) {
        if (performance.now() - end > this.hang) break
        await new Promise(r => setTimeout(r, 8)); continue
      }
      const wait = Math.max(0, e.at - performance.now()), list: [number, Lines][] = first && p ? [[Math.max(0, wait - c.lead), l(p, true)]] : []
      first = false
      list.push([wait, l(c.line, true)], [wait + e.len, l(c.line, false)])
      ok = await this.k.shift(list, wait + e.len)
      end = performance.now()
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
