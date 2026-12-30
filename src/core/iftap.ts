import { fft } from './fft.ts'

// An SDR on the IF of the radio. The radio does the tuning, so the band slides past while the SDR stays put.
/** First IF of radios people put a tap in, from service manuals and makers of tap boards. */
export const IFS: [string, number, RegExp][] = [
  ['Yaesu FT-450, FT-450D', 67899000, /FT-450/], ['Yaesu FT-817, 818, 857, 897', 68330000, /FT-8(17|18|57|97)/], ['Yaesu FT-891, 950, 991, 991A, 2000', 69450000, /FT-(891|950|991|2000)/],
  ['Yaesu FTDX1200, FTDX9000', 40455000, /FTDX(1200|9000)/], ['Yaesu FT-890, 900', 70455000, /FT-(890|900)\b/],
  ['Icom IC-718, 7200, 9100, 756PRO II, 756PRO III', 64455000, /IC-(718|7200|9100|756PROI)/], ['Icom IC-706', 69011500, /IC-706/], ['Icom IC-7100', 124487000, /IC-7100/], ['Icom IC-735, 745', 70451500, /IC-7[34]5\b/],
  ['Kenwood TS-480, TS-590', 73095000, /TS-(480|590)/], ['Kenwood TS-590, the other path', 11374000, /(?!)/], ['Kenwood TS-570, 850, 950', 73050000, /TS-(570|850|950)/], ['Kenwood TS-440', 45050000, /TS-440/], ['Kenwood TS-430', 48055000, /TS-430/],
  ['Elecraft K3, K3S', 8215000, /\bK3S?\b/],
]
export const ifOf = (model: string) => IFS.find(x => x[2].test(model))?.[1] ?? 0
/** Radios that mix up to a high IF turn the band around. A guess until it was tried. */
export const flips = (hz: number) => hz > 30e6

/** How far the dial sits from the middle of the IF, it differs by mode. */
export interface IfOff { U: number; L: number; C: number; O: number }
export const offKey = (mode: string): keyof IfOff => (/^CW/.test(mode) ? 'C' : /^(USB|DATA-U|PKTUSB)/.test(mode) ? 'U' : /^(LSB|DATA-L|PKTLSB|RTTY)/.test(mode) ? 'L' : 'O')

/** Moves of the dial to find out which way the band goes, from where it was. */
export const MOVES = [0, 3000, -2000]
const STEP = 100, HALF = 1000
/** What stands out of the noise around a frequency, one value each 100 Hz. from is that frequency, in Hz from the middle of the samples. */
export function bumps(bursts: Float32Array[], rate: number, from: number): Float32Array {
  const len = Math.min(65536, 2 ** Math.ceil(Math.log2(rate / STEP))), hz = rate / len, sum = new Float32Array(len), re = new Float32Array(len), im = new Float32Array(len)
  for (const iq of bursts) {
    let mr = 0, mi = 0
    const n = Math.min(len, iq.length / 2)
    for (let k = 0; k < n; k++) { mr += iq[2 * k]; mi += iq[2 * k + 1] }
    mr /= n; mi /= n; re.fill(0); im.fill(0)
    for (let k = 0; k < n; k++) { const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / (n - 1)); re[k] = (iq[2 * k] - mr) * w; im[k] = (iq[2 * k + 1] - mi) * w }
    fft(re, im)
    for (let k = 0; k < len; k++) sum[k] += re[k] * re[k] + im[k] * im[k]
  }
  const db = new Float32Array(2 * HALF + 1), o = new Float32Array(db.length)
  for (let x = 0; x < db.length; x++) {
    const f = from + (x - HALF) * STEP, p = Math.round((f - STEP / 2) / hz), q = Math.max(p + 1, Math.round((f + STEP / 2) / hz))
    let t = 0
    // the middle of the samples has a false signal in most SDRs
    if (Math.abs(f) > 400) for (let k = p; k < q; k++) if (k >= -len / 2 && k < len / 2) t = Math.max(t, sum[k < 0 ? k + len : k])
    db[x] = 10 * Math.log10(t + 1e-12)
  }
  for (let x = 0; x < db.length; x++) { const s = db.slice(Math.max(0, x - 40), x + 41).sort(); o[x] = Math.min(25, Math.max(0, db[x] - s[s.length >> 1] - 6)) }
  return o
}
/** How alike two are when b is moved by lag, best of a few steps around it. */
function alike(a: Float32Array, b: Float32Array, hz: number): number {
  let best = 0
  for (let lag = Math.round(hz / STEP) - 2; lag <= Math.round(hz / STEP) + 2; lag++) {
    let sa = 0, sb = 0, aa = 0, bb = 0, ab = 0, n = 0
    for (let x = Math.max(0, -lag); x < Math.min(a.length, a.length - lag); x++) { const p = a[x], q = b[x + lag]; sa += p; sb += q; aa += p * p; bb += q * q; ab += p * q; n++ }
    const v = Math.sqrt(Math.max(0, aa - (sa * sa) / n) * Math.max(0, bb - (sb * sb) / n))
    if (v > 1e-6) best = Math.max(best, (ab - (sa * sb) / n) / v)
  }
  return best
}
export interface Slide { /** the band moves the same way as the dial, so it is turned around */ flip: number; /** it moves against the dial */ plain: number; still: number }
/** One picture for each of MOVES. */
export function slide(p: Float32Array[]): Slide {
  const o = { flip: 0, plain: 0, still: 0 }
  for (const [a, b] of [[0, 1], [0, 2], [2, 1]]) { const d = MOVES[b] - MOVES[a]; o.flip += alike(p[a], p[b], d) / 3; o.plain += alike(p[a], p[b], -d) / 3; o.still += alike(p[a], p[b], 0) / 3 }
  return o
}
/** What that says about where the SDR hangs. */
export function verdict(s: Slide): 'flip' | 'plain' | 'still' | '' {
  const l = (Object.entries(s) as ['flip' | 'plain' | 'still', number][]).sort((a, b) => b[1] - a[1])
  return l[0][1] > 0.35 && l[0][1] - l[1][1] > 0.15 ? l[0][0] : ''
}
