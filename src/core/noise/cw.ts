import { Fft, hann, part } from './dsp.ts'

const RATE = 8000, HOP = 80, LO = 150, HI = 3000

/**
 * Takes the noise from between and around CW signals. It learns how loud each narrow slice of the
 * passband is when nobody sends, and lets a slice through only while it stands out from that.
 * Every signal in the passband is kept, so a pileup stays a pileup.
 */
export class CwFilter {
  readonly rate = RATE; readonly hop = HOP; readonly lag: number; readonly name = 'Built in CW filter'
  private f: Fft; private wa: Float32Array; private ws: Float32Array; private x: Float32Array; private o: Float32Array
  private a: number; private z: number; private floor: Float32Array; private pw: Float32Array; private sm: Float32Array; private act: Float32Array; private g: Float32Array; private want: Float32Array
  private cap: Float32Array; private rat: Float32Array; private near: number; private seen = 0
  constructor(private n = 512, private low = 0.03) {
    this.lag = n - HOP
    this.f = new Fft(n); this.wa = hann(n).map(Math.sqrt); this.ws = new Float32Array(n); this.x = new Float32Array(n); this.o = new Float32Array(n)
    // the window that undoes the first one at this hop
    for (let i = 0; i < n; i++) { let s = 0; for (let k = i % HOP; k < n; k += HOP) s += this.wa[k] ** 2; this.ws[i] = this.wa[i] / s }
    this.a = Math.round((LO * n) / RATE); this.z = Math.round((HI * n) / RATE)
    const m = n / 2 + 1, z = () => new Float32Array(m)
    this.floor = z(); this.pw = z(); this.sm = z(); this.act = z(); this.g = z().fill(low); this.want = z(); this.rat = z(); this.cap = z(); this.near = Math.round((150 * n) / RATE)
  }
  reset() { for (const b of [this.x, this.o, this.floor, this.sm, this.act]) b.fill(0); this.g.fill(this.low); this.seen = 0 }
  /** How far the strongest signal stands over the noise right now, in dB. */
  snr = 0
  run(inp: Float32Array, out: Float32Array) {
    const { n, x, o, f, wa, ws, a, z, floor, pw, sm, act, g, want, rat, low, cap, near } = this
    x.copyWithin(0, HOP); x.set(inp, n - HOP)
    for (let i = 0; i < n; i++) { f.re[i] = x[i] * wa[i]; f.im[i] = 0 }
    f.run()
    for (let k = a - 2; k <= z + 2; k++) pw[k] = f.re[k] ** 2 + f.im[k] ** 2 + 1e-9
    for (let k = a - 1; k <= z + 1; k++) sm[k] += 0.5 * (0.25 * pw[k - 1] + 0.5 * pw[k] + 0.25 * pw[k + 1] - sm[k])
    this.seen++
    if (this.seen <= 40) for (let k = a; k <= z; k++) floor[k] += (sm[k] - floor[k]) / this.seen
    // the receiver's AGC and static crashes move the whole passband at once, a signal does not
    let top = 0, m = 0
    for (let k = a; k <= z; k++) top = Math.max(top, floor[k])
    for (let k = a; k <= z; k++) if (floor[k] > top * 0.003) rat[m++] = sm[k] / floor[k]
    const now = m ? rat.slice(0, m).sort()[m >> 1] : 1
    const up = 1 + (this.seen < 200 ? 0.03 : 0.008), dn = 1 - (this.seen < 200 ? 0.055 : 0.016)
    // noise changes slowly across the passband. A slice far over its neighbours is somebody sending a lot, not noise
    if (this.seen % 10 === 1) for (let k = a; k <= z; k++) cap[k] = 1.7 * part(floor.subarray(Math.max(a, k - near), Math.min(z, k + near) + 1), 0.5)
    let best = 0
    for (let k = a; k <= z; k++) {
      const v = sm[k] / now
      // sits at the level a slice is under for a third of the time, which key down hardly moves
      floor[k] = Math.max(1e-9, floor[k] * (v > floor[k] ? up : dn))
      const r = v / (Math.min(floor[k], cap[k]) * 1.35)
      best = Math.max(best, r)
      act[k] += (r > 2.8 ? 0.06 : 0.004) * ((r > 2.8 ? 1 : 0) - act[k])
      const need = 5 - 3.4 * act[k]
      want[k] = r > need ? 1 - (need / r) * 0.5 : r > need * 0.6 ? 0.5 * ((r / need - 0.6) / 0.4) ** 2 : 0
    }
    this.snr = 10 * Math.log10(best + 1e-6)
    for (let k = a; k <= z; k++) {
      const w = Math.max(low, want[k], 0.7 * Math.max(want[k - 1], want[k + 1]))
      g[k] += (w > g[k] ? 0.8 : 0.45) * (w - g[k])
    }
    for (let k = 0; k <= n / 2; k++) {
      const q = k < a || k > z ? low : g[k]
      f.re[k] *= q; f.im[k] *= -q
      if (k && k < n / 2) { f.re[n - k] = f.re[k]; f.im[n - k] = -f.im[k] }
    }
    f.run()
    for (let i = 0; i < n; i++) o[i] += (f.re[i] * ws[i]) / n
    out.set(o.subarray(0, HOP))
    o.copyWithin(0, HOP); o.fill(0, n - HOP)
  }
}
