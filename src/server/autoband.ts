import type { AutoSet, Part } from '../core/autoband.ts'
import { shownMode } from '../core/types.ts'
import type { Rig } from './rig.ts'

export interface AutoFrom {
  set: () => AutoSet
  part: (hz: number) => Part | null
  /** sending, or a seek is running */
  busy: () => boolean
  mode: (m: string) => void
  tell: () => void
}
const REST = 500, QUIET = 1500, LATE = 2500
const WIDTH = { narrow: 0, normal: 16, wide: 31 }

/** Sets mode and filter for the part of the band we are in. A mode picked by hand stays until we leave that part. */
export class AutoBand {
  private t: NodeJS.Timeout
  private part = ''
  private want = ''
  private held = false
  private heldF = 0
  private f = 0
  private moved = 0
  private quiet = 0
  private came = 0
  private again = false
  /** the radio moved its own dial when the mode changed, that is not tuning */
  private own = 0
  private target = 0
  private landing = 0
  private asking = false
  private dead = false
  constructor(private rig: Rig, private from: AutoFrom) { this.t = setInterval(() => { this.tick().catch(() => { this.asking = false }) }, 120) }
  close() { this.dead = true; clearInterval(this.t) }
  /** Start over here, also after a mode was picked by hand. */
  resume() { this.part = ''; this.held = false; this.landing = 0; this.moved = 0; this.show() }
  /** Someone picked this mode. */
  hand(mode: string) {
    if (!this.from.set().on) return
    const p = this.from.part(this.rig.rx)
    this.part = p?.key ?? ''; this.want = mode; this.held = !!p && p.mode !== mode; this.heldF = this.f = this.rig.rx; this.came = 0; this.quiet = Date.now() + QUIET; this.target = 0; this.show()
  }
  /** A memory comes with its own mode, so leave the next stop alone. */
  land() { this.landing = Date.now() + 4000 }
  private show() { const v = !this.from.set().on ? undefined : this.held ? 'held' as const : 'on' as const; if (this.rig.s.auto !== v) { this.rig.s.auto = v; this.from.tell() } }

  private async tick() {
    const { rig } = this, now = Date.now()
    if (this.asking || this.dead) return
    if (!this.from.set().on || !rig.s.connected) { this.part = ''; this.held = false; return this.show() }
    this.show()
    if (this.from.busy()) { this.moved = now; return }
    const f = rig.rx
    if (f !== this.f) { this.f = f; this.moved = now }
    if (now < this.quiet || now - this.moved < REST) return
    if (this.target) { this.own = f !== this.target && Math.abs(f - this.target) <= 1000 ? f : 0; this.target = 0 }
    if (this.own === f) return
    this.own = 0
    if (this.held && Math.abs(f - this.heldF) < 1000) return
    const p = this.from.part(f), is = shownMode(rig.s)
    if (!p) { this.part = ''; this.held = false; return this.show() }
    if (p.key !== this.part) {
      if (this.landing > now) { this.landing = 0; this.part = p.key; this.want = p.mode; this.held = is !== p.mode; this.heldF = f; return this.show() }
      if (await this.put(p, f, true)) { this.part = p.key; this.came = Date.now(); this.again = false; this.held = false; this.show() }
    } else if (!this.held && is !== this.want) {
      // changing band on the radio brings back its last mode a moment later, a change after that is a person
      if (now - this.came < QUIET + LATE && !this.again) { if (await this.put(p, f, false)) this.again = true } else { this.held = true; this.heldF = f; this.show() }
    }
  }
  private async put(p: Part, f: number, filter: boolean) {
    const { rig } = this
    this.asking = true
    // what we know may be a second old, so ask before touching anything
    const at = await rig.where(), tx = await rig.sending()
    this.asking = false
    if (this.dead || tx || this.from.busy() || rig.rx !== f || (at !== null && Math.abs(at - f) > 10)) { this.moved = Date.now(); return false }
    this.want = p.mode
    if (shownMode(rig.s) !== p.mode) {
      this.from.mode(p.mode)
      // an FT-450D moves the dial by the CW pitch between CW and sideband
      rig.setFreq(rig.s.vfo, f)
      this.target = f; this.quiet = Date.now() + QUIET
    }
    const w = this.from.set()[p.g === 'CW' ? 'cw' : p.g === 'PH' ? 'ph' : 'dg']
    if (filter && w && p.mode !== 'FM') {
      if (rig.ctl('width')) { if (rig.s.narrow) rig.setFilter(false); rig.setCtl('width', WIDTH[w]) } else rig.setFilter(w === 'narrow')
    }
    return true
  }
}
