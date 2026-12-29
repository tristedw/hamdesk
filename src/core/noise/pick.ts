import type { Rules } from './model.ts'

export type Kind = 'ssb' | 'cw'
export type Want = Kind | 'auto'

/** Turns what the detector hears into a mode that does not flip in pauses or on whistles. */
export class Pick {
  mode: Kind | null = null
  private p = [0, 0, 1]; private held = [0, 0]
  constructor(private r: Rules = { smooth_s: 0.2, first_level: 0.7, first_s: 0.4, switch_level: 0.75, switch_s: 1 }) {}
  /** p is how sure it is of cw, voice and neither. True when the mode changed. */
  step(p: ArrayLike<number>, dt: number): boolean {
    const { r } = this, a = 1 - Math.exp(-dt / r.smooth_s), lv = this.mode ? r.switch_level : r.first_level, need = this.mode ? r.switch_s : r.first_s
    for (let i = 0; i < 3; i++) this.p[i] += a * (p[i] - this.p[i])
    for (const [i, m] of (['cw', 'ssb'] as const).entries()) {
      this.held[i] = this.p[i] > lv ? this.held[i] + dt : 0
      if (this.held[i] >= need && this.mode !== m) { this.mode = m; return true }
    }
    return false
  }
}

/** What the radio's mode says about the sound. null: ask the detector. off: leave it alone, a program is reading it. */
export function kindOf(mode: string): Kind | 'off' | null {
  if (/^CW/i.test(mode)) return 'cw'
  if (/^(LSB|USB|SSB|AM|FM|PH)/i.test(mode) && !/-?D(ATA)?\d*$|PKT/i.test(mode)) return 'ssb'
  return mode ? 'off' : null
}
