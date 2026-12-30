import { noise, wide, type SeekOpt, type SeekState } from '../core/control.ts'
import type { Rig } from './rig.ts'

const nap = (ms: number) => new Promise(r => setTimeout(r, ms))

/** Steps the radio along a range and reads its meter, until something is louder than the noise. */
export class Seek {
  private dead = false
  private why = 'Stopped'
  private at = 0
  constructor(private rig: Rig, private o: SeekOpt, private say: (s: Omit<SeekState, 'nr'>) => void) {}
  get on() { return !this.dead }
  /** Someone tuned somewhere else, so stop and stay there. */
  leave() { this.at = 0; this.stop() }
  stop(why = 'Stopped') { if (!this.dead) { this.dead = true; this.why = why } }

  private set(f: number) { this.at = f; this.rig.setFreq(this.rig.s.vfo, f) }
  /** loudest of a few readings, since CW and voice come and go */
  private async read(n: number, gap = 40) { let m: number | null = null; for (let i = 0; i < n && !this.dead; i++) { if (i) await nap(gap); const v = await this.rig.level(); if (v !== null) m = Math.max(m ?? -99, v) } return m }

  async run() {
    const { rig, o } = this, v = rig.s.vfo, lo = Math.min(o.lo, o.hi), hi = Math.max(o.lo, o.hi), step = Math.max(10, o.step, (hi - lo) / 3000), mode = rig.s.mode, bw = wide(mode), start = rig.rx
    // a sweep takes steps as wide as the filter and only looks closer where it hears something
    const jump = o.sweep ? Math.max(1, Math.floor((bw * 0.8) / step)) * step : step
    const out = (x: Partial<SeekState>) => this.say({ on: true, sweep: o.sweep, lo, hi, pts: [], floor: noise(seen), ...x })
    const looked = new Set<number>(), seen: number[] = [], early: [number, number][] = [], skip = o.skip.slice()
    const agc = rig.vals.agc, fast = rig.fastAgc
    if (o.fast && fast !== undefined && agc !== undefined && agc !== fast) rig.setCtl('agc', fast)
    let f = o.sweep ? (o.dir > 0 ? lo : hi) : Math.max(lo, Math.min(hi, start)), n = 0, deaf = 0, left = f, armed = o.sweep || f !== start, turns = 0
    rig.still = true
    out({ fresh: true })
    if (!o.sweep) f += o.dir * step
    try {
      while (!this.dead) {
        if (f > hi || f < lo) {
          if (o.sweep) { this.why = ''; break }
          if (++turns > 1) { this.why = 'No signal found. Try a lower limit.'; break }
          f = o.dir > 0 ? lo : hi
        }
        if (rig.s.ptt) { this.stop('Stopped, the radio is sending'); break }
        if (!rig.s.connected) { this.stop('Lost the radio'); break }
        this.set(f)
        await nap(o.dwell)
        if (this.dead) break
        const db = await this.read(o.sweep ? 2 : 1, 15)
        if (db === null) { if (++deaf > 4) { this.stop('The radio does not give a meter reading'); break } continue }
        deaf = 0
        seen.push(db); if (seen.length > 80) seen.shift()
        out({ pts: [[f, db]] }); rig.emit('meter', { s: db })
        if (o.sweep && jump > step && seen.length > 5 && db >= noise(seen) + o.over) {
          for (let g = f - jump + step; g < f + jump && !this.dead; g += step) {
            if (g === f || g < lo || g > hi || looked.has(g)) continue
            looked.add(g); this.set(g); await nap(o.dwell)
            const d = await this.read(2, 15)
            if (d !== null) out({ pts: [[g, d]] })
          }
          if (this.dead) break
        }
        // someone turned the knob, let them have it
        if (++n % 8 === 0 || n === 1) {
          let mute = 0
          const off = async () => { const now = await rig.where(); if (now === null) mute++; return now !== null && rig.s.vfo === v && Math.abs(now - this.at) > Math.max(20, step / 2) }
          // some radios answer with the old frequency for a moment, so ask twice
          if (await off() && (await nap(150), await off())) { this.at = 0; this.stop('Stopped, the dial was moved'); break }
          if (mute) { await nap(150); await off(); if (mute > 1 && !this.dead) { this.stop('Stopped, the radio does not take commands'); break } }
        }
        if (!o.sweep) {
          const lim = noise(seen) + o.over
          if (db < lim || Math.abs(f - left) > bw * 1.2) armed = true
          // the first few readings only tell how loud the noise is
          if (seen.length < 6) early.push([f, db])
          let hit = armed && db >= lim && seen.length >= 6 ? f : 0
          if (seen.length === 6) { const e = early.find(([z, d]) => d >= lim && Math.abs(z - left) > bw); if (e) hit = e[0] }
          if (hit && skip.some(s => Math.abs(s - hit) < bw)) { hit = 0; armed = false; left = f }
          if (hit) {
            const on = await this.center(hit, step, lim, mode)
            if (this.dead) break
            if (on) {
              out({ found: on.f, pts: [[on.f, on.db]] })
              if (!o.stay) { this.why = ''; break }
              const t = Date.now()
              while (!this.dead && Date.now() - t < o.stay * 1000) await nap(50)
              left = on.f; armed = false; turns = 0; f = on.f
            }
          }
        }
        f += o.dir * jump
      }
      if (o.sweep && this.at) this.set(start)
    } finally {
      this.dead = true; rig.still = false
      if (o.fast && fast !== undefined && agc !== undefined && agc !== fast) rig.setCtl('agc', agc)
      out({ on: false, why: this.why })
    }
  }
  /** Makes sure it was not a crackle, then finds the middle of the signal. */
  private async center(f: number, step: number, lim: number, mode: string) {
    this.set(f); await nap(this.o.dwell)
    let up = 0
    for (let i = 0; i < 6 && up < 2 && !this.dead; i++) { const v = await this.read(1); if (v !== null && v >= lim) up++; await nap(50) }
    if (up < 2) return null
    const d = Math.max(50, step / 2), got: [number, number][] = []
    for (let k = -3; k <= 3 && !this.dead; k++) { this.set(f + k * d); await nap(this.o.dwell); const v = await this.read(3, 50); if (v !== null) got.push([f + k * d, v]) }
    if (this.dead || !got.length) return null
    const db = Math.max(...got.map(g => g[1])), top = got.filter(g => g[1] > db - 3), mid = top.reduce((a, g) => a + g[0], 0) / top.length
    const r = /CW|RTTY/.test(mode) ? 10 : mode === 'AM' || mode === 'FM' ? 1000 : 500, z = Math.round(mid / r) * r
    this.set(z)
    return { f: z, db }
  }
}
