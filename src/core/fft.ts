/** In place radix 2 FFT. Length must be a power of two. */
export function fft(re: Float32Array, im: Float32Array) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1
    for (; j & b; b >>= 1) j ^= b
    j ^= b
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len, half = len >> 1
    for (let k = 0; k < half; k++) {
      const c = Math.cos(a * k), s = Math.sin(a * k)
      for (let i = k; i < n; i += len) {
        const x = re[i + half] * c - im[i + half] * s, y = re[i + half] * s + im[i + half] * c
        re[i + half] = re[i] - x; im[i + half] = im[i] - y; re[i] += x; im[i] += y
      }
    }
  }
}
/** One spectrum line, 0 to 255 on a dB scale, lowest frequency first. IQ gives n bins around the center, plain audio n/2 above it. */
export function line(i: Float32Array, q: Float32Array | null, floor = -110): number[] {
  const n = i.length, re = new Float32Array(n), im = new Float32Array(n), o: number[] = []
  for (let k = 0; k < n; k++) { const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / (n - 1)); re[k] = i[k] * w; im[k] = q ? q[k] * w : 0 }
  fft(re, im)
  const v = (k: number) => Math.max(0, Math.min(255, ((20 * Math.log10(Math.hypot(re[k], im[k]) / (n / 4) + 1e-9) - floor) / -floor) * 255))
  if (q) for (let k = 0; k < n; k++) o.push(v((k + n / 2) % n)); else for (let k = 0; k < n / 2; k++) o.push(v(k))
  return o
}
/** Quiet stretches wide enough to call CQ in, widest first. Values in Hz. */
export function openings(d: ArrayLike<number>, lo: number, hi: number, need: number, limit: number, max = 3) {
  const n = d.length, hz = (hi - lo) / n, out: { at: number; w: number }[] = []
  let a = -1
  for (let k = 0; k <= n; k++) { const q = k < n && d[k] <= limit; if (q && a < 0) a = k; if (!q && a >= 0) { const w = (k - a) * hz; if (w >= need) out.push({ at: lo + (a + (k - a) / 2) * hz, w }); a = -1 } }
  return out.sort((x, y) => y.w - x.w).slice(0, max)
}
/** Strongest point near a frequency. */
export function peak(d: ArrayLike<number>, lo: number, hi: number, f: number, win: number) {
  const n = d.length, hz = (hi - lo) / n, c = (f - lo) / hz, w = win / hz
  let b = Math.max(0, Math.min(n - 1, Math.round(c)))
  for (let k = Math.max(0, Math.ceil(c - w)); k <= Math.min(n - 1, Math.floor(c + w)); k++) if (d[k] > d[b]) b = k
  return lo + (b + 0.5) * hz
}
