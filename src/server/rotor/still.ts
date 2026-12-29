/**
 * Holds a reading steady while nothing moves. The sensor wanders by a degree or so even with the rotor parked.
 * A real turn goes straight through, only small steps the wrong way are left out.
 */
export class Still {
  private avg = NaN
  private out = NaN
  private last = 0
  private ran = -1e9
  private far = 0
  /** size of one degree in this reading */
  constructor(private unit = 1) {}
  clear() { this.avg = this.out = NaN; this.ran = -1e9; this.far = 0 }
  /** dir is which way it turns, 0 when stopped */
  next(v: number, dir: number, now = Date.now()) {
    const u = this.unit, dt = now - this.last
    this.last = now
    if (Number.isNaN(this.out)) return (this.avg = this.out = v)
    if (dir) {
      this.ran = now; this.far = 0; this.avg = v
      const d = (v - this.out) * dir
      if (d > 0 || d < -3 * u) this.out = v
      return this.out
    }
    // two in a row well away from the average is a move, not noise
    this.far = Math.abs(v - this.avg) > 2.5 * u ? this.far + 1 : 0
    if (this.far > 1) { this.far = 0; this.ran = now; return (this.avg = this.out = v) }
    // it coasts for a moment after a turn, so catch up faster then
    const fresh = now - this.ran < 2000
    if (!this.far) this.avg += (v - this.avg) * (1 - Math.exp(-dt / (fresh ? 400 : 4000)))
    if (Math.abs(this.avg - this.out) > (fresh ? 0.3 : 0.9) * u) this.out = this.avg
    return this.out
  }
}
