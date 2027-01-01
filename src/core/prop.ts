import { bearing, distance, subsolar } from './geo.ts'
import { band } from './bands.ts'

/** What the sun is doing. k is the planetary K, flare is the class of the running X-ray level, like M1.2 */
export interface Sun { sfi: number; k: number; flare: string; /** when it was fetched */ ts: number; from: 'NOAA' | 'cluster' }
type LL = [number, number]
export type Go = 0 | 1 | 2
export interface PathCast { go: Go; muf: number; snr: number; why: '' | 'high' | 'low' }
export interface Target { id: string; name: string; c: PathCast; /** 24 steps of an hour, the first is now */ day: Go[] }
export interface BandCast { band: string; to: Target[] }

export const PROP_BANDS = ['160m', '80m', '60m', '40m', '30m', '20m', '17m', '15m', '12m', '10m', '6m']
/** One busy spot for each part of the world. */
const PLACES: [string, string, LL][] = [
  ['EU', 'Europe', [50, 9]], ['NAE', 'North America east', [40, -78]], ['NAW', 'North America west', [39, -121]], ['SA', 'South America', [-23, -47]],
  ['AF', 'Southern Africa', [-27, 27]], ['AS', 'Japan', [36, 138]], ['ME', 'Middle East', [29, 46]], ['OC', 'Australia', [-34, 149]],
]
const rad = (d: number) => (d * Math.PI) / 180, deg = (r: number) => (r * 180) / Math.PI
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))

/** Sunspot number that goes with a solar flux. */
export const ssnOf = (sfi: number) => clamp((-0.728 + Math.sqrt(0.728 ** 2 + 4 * 0.00089 * Math.max(0, sfi - 63.7))) / (2 * 0.00089), 0, 250)
/** X-ray class to watts per square metre. */
export function xray(c: string) { const m = c.match(/^([ABCMX])\s*(\d+(?:\.\d+)?)$/i); return m ? +m[2] * { A: 1e-8, B: 1e-7, C: 1e-6, M: 1e-5, X: 1e-4 }[m[1].toUpperCase() as 'A'] : 0 }
/** A point so far along the great circle. */
export function along(a: LL, az: number, km: number): LL {
  const d = km / 6371, la = rad(a[0]), t = rad(az), s = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(t))
  return [deg(s), ((a[1] + deg(Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(s))) + 540) % 360) - 180]
}

/** Highest frequency that usually gets through, in MHz. MINIMUF 3.5 from the US Navy (NOSC TR 186 and TD 201). */
export function muf(a: LL, b: LL, ts: number, ssn: number) {
  const PI = Math.PI, sg = Math.sign, dt = new Date(ts), T5 = dt.getUTCHours() + dt.getUTCMinutes() / 60
  const wrap = (h: number) => ((h % 24) + 24) % 24
  const G1 = Math.max(distance(a, b) / 6371, 0.01), az = bearing(b, a), K6 = Math.max(1, 1.59 * G1)
  const K5 = K6 === 1 ? 1 : 0.5
  const y1 = 0.0172 * (10 + dt.getUTCMonth() * 30.4 + dt.getUTCDate()), y2 = 0.409 * Math.cos(y1)
  let out = 100
  for (let k1 = 1 / (2 * K6), n = 0; n < 2 && k1 <= 1 - 1 / (2 * K6) + 1e-9; k1 += 0.9999 - 1 / K6, n++) {
    const [lat, lon] = along(b, az, G1 * k1 * 6371), L0 = rad(lat), W0 = rad(-lon)
    const K8 = wrap(3.82 * W0 + 12 + 0.13 * (Math.sin(y1) + 1.2 * Math.sin(2 * y1)))
    let m = Math.sin(Math.min(2.5 * G1 * K5, PI / 2)); m = 1 + 2.5 * m * Math.sqrt(m)
    let K9 = 0, G0 = 0
    if (Math.cos(L0 + y2) > -0.26) {
      const x = clamp((-0.26 + Math.sin(y2) * Math.sin(L0)) / (Math.cos(y2) * Math.cos(L0) + 0.001), -0.99999, 0.99999)
      K9 = 12 - Math.atan(x / Math.sqrt(1 - x * x)) * 7.639437
      const rise = wrap(K8 - K9 / 2), up = wrap(T5 - rise), C0 = Math.abs(Math.cos(L0 + y2)), T9 = Math.max(0.1, 9.7 * C0 ** 9.6)
      const G8 = (PI * T9) / K9, top = (C0 * G8 * (Math.exp(-K9 / T9) + 1)) / (1 + G8 * G8)
      if (up < K9) {
        const G9 = (PI * up) / K9
        G0 = Math.max((C0 * (Math.sin(G9) + G8 * (Math.exp(-up / T9) - Math.cos(G9)))) / (1 + G8 * G8), top * Math.exp((K9 - 24) / 2))
      } else G0 = top * Math.exp((K9 - up) / 2)
    }
    let g = (1 + ssn / 250) * m * Math.sqrt(6 + 58 * Math.sqrt(G0))
    g *= 1 - 0.1 * Math.exp((K9 - 24) / 3)
    g *= 1 + (1 - sg(a[0]) * sg(b[0])) * 0.1
    g *= 1 - 0.1 * (1 + sg(Math.abs(Math.sin(L0)) - Math.cos(L0)))
    out = Math.min(out, g)
  }
  return out
}

const POLE: LL = [80.7, -72.7]
const magLat = (p: LL) => Math.abs(90 - distance(p, POLE) / 111.19)

/** One path at one time. Counts what the D layer eats, so low bands close by day, and what is left over the usual noise. */
export function path(a: LL, b: LL, mhz: number, ts: number, s: { ssn: number; k: number; flux: number; watts: number }): PathCast {
  const km = distance(a, b), hops = Math.max(1, Math.ceil(km / 3500)), az = bearing(a, b), sun = subsolar(ts)
  // takeoff angle for one hop off a layer at 300 km, and how slanted that is at 100 km
  const th = km / hops / 2 / 6371, el = Math.max(rad(3), Math.atan((Math.cos(th) - 6371 / 6671) / Math.sin(th))), sec = 1 / Math.cos(Math.asin((6371 * Math.cos(el)) / 6471))
  let loss = 0, storm = 1
  for (let n = 0; n < hops; n++) {
    const p = along(a, az, (km * (n + 0.5)) / hops), chi = distance(p, sun) / 111.19, ml = magLat(p)
    const day = chi < 100 ? Math.max(0.02, Math.cos(rad(0.881 * chi)) ** 1.3) : 0.02
    loss += (677.2 * sec * (1 + 0.0037 * s.ssn) * day) / ((mhz + 1.3) ** 1.98 + 10.2)
    // a flare from M1 up, after NOAA's D region absorption product
    if (s.flux >= 1e-5 && chi < 90) { const haf = (10 * Math.log10(s.flux) + 65) * Math.cos(rad(chi)) ** 0.75; loss += 2 * sec * (haf / mhz) ** 1.5 }
    // rough guesses for a storm: polar paths lose signal, and the top end drops away from the equator
    if (ml > 60) loss += Math.max(0, s.k - 2) * 3
    if (ml > 40) storm = Math.min(storm, 1 - 0.06 * Math.max(0, s.k - 4))
  }
  const top = muf(a, b, ts, s.ssn) * storm
  // dipole class antennas, which are poor on the lowest bands. Noise of a quiet suburb in a CW filter.
  const gain = mhz < 3 ? -4 : mhz < 5 ? 2 : mhz < 9 ? 6 : 10, noise = -174 + 27 + 72.5 - 27.7 * Math.log10(mhz)
  const snr = 30 + 10 * Math.log10(Math.max(0.1, s.watts)) + gain - (32.4 + 20 * Math.log10(mhz) + 20 * Math.log10(km / Math.cos(el))) - loss - 3 * (hops - 1) - noise
  const hi: Go = mhz <= top * 0.85 ? 2 : mhz <= top * 1.05 ? 1 : 0, lo: Go = snr >= -4 ? 2 : snr >= -14 ? 1 : 0, go = Math.min(hi, lo) as Go
  return { go, muf: top, snr, why: go === 2 ? '' : hi <= lo ? 'high' : 'low' }
}

const better = (x: PathCast, y: PathCast) => (y.go > x.go || (y.go === x.go && y.snr > x.snr) ? y : x)
/** Every band from here to each part of the world, now and for the next day. */
export function forecast(me: LL, sun: Pick<Sun, 'sfi' | 'k' | 'flare'>, ts: number, watts = 100, bands = PROP_BANDS): BandCast[] {
  const ssn = ssnOf(sun.sfi), flux = xray(sun.flare)
  const far = PLACES.filter(p => distance(me, p[2]) > 1500), near = [0, 90, 180, 270].map(a => along(me, a, 800))
  return bands.map(id => {
    const b = band(id)!, mhz = (b.lo + b.cw) / 2e6
    const all = (name: string, i: string, f: (t: number, flux: number) => PathCast): Target => { const c = f(ts, flux); return { id: i, name, c, day: Array.from({ length: 24 }, (_, h) => (h ? f(ts + h * 3600000, 0).go : c.go)) } }
    const one = (ll: LL) => (t: number, fl: number) => path(me, ll, mhz, t, { ssn, k: sun.k, watts, flux: fl })
    return { band: id, to: [all('Within 1,000 km', 'near', (t, fl) => near.map(n => one(n)(t, fl)).reduce(better)), ...far.map(([i, name, ll]) => all(name, i, one(ll)))] }
  })
}

/** Is a station in that part of the world, seen from someone at home? */
export function inPlace(id: string, home: { cont: string; cqz: number }, x: { cont: string; cqz: number }) {
  if (id === 'near') return x.cqz === home.cqz
  if (id === 'dx') return x.cont !== home.cont || x.cqz !== home.cqz
  if (id === 'NAE') return x.cqz === 4 || x.cqz === 5
  if (id === 'NAW') return x.cqz === 3
  if (id === 'ME') return [20, 21, 39].includes(x.cqz) && x.cont === 'AS'
  if (id === 'AS') return x.cont === 'AS' && [19, 23, 24, 25, 26, 27].includes(x.cqz)
  return x.cont === id
}
export interface Call { go: Go; /** the parts of the world that are open, or may be */ open: string[]; day: Go[]; why: '' | 'high' | 'low'; heard: number }
/** Go or no go for one band. What is really heard nearby beats the numbers. */
export function verdict(b: BandCast, want: string, heard: number): Call {
  const l = b.to.filter(x => (want === 'dx' ? x.id !== 'near' : x.id === want)), top = (g: Go[]) => Math.max(0, ...g) as Go
  const calc = top(l.map(x => x.c.go)), go: Go = heard >= 3 ? 2 : heard && !calc ? 1 : calc
  const day = Array.from({ length: 24 }, (_, h) => top(l.map(x => x.day[h])))
  day[0] = go
  return { go, day, heard, open: l.filter(x => x.c.go === calc && calc).map(x => x.name), why: go ? '' : l.length > 0 && l.every(x => x.c.why === 'low') ? 'low' : 'high' }
}

// ---- NOAA Space Weather Prediction Center, public and free of any key
export const NOAA = { sfi: 'https://services.swpc.noaa.gov/products/summary/10cm-flux.json', k: 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json', flare: 'https://services.swpc.noaa.gov/json/goes/primary/xray-flares-latest.json' }
const num = (v: unknown, lo: number, hi: number) => { const n = typeof v === 'string' && v.trim() ? +v : v; return typeof n === 'number' && n >= lo && n <= hi ? n : null }
const last = (t: string) => { const j = JSON.parse(t) as unknown; return (Array.isArray(j) ? j.at(-1) : j) as Record<string, unknown> | undefined }
export const readSfi = (t: string) => num(last(t)?.flux, 50, 500)
export const readK = (t: string) => num(last(t)?.Kp, 0, 9)
export const readFlare = (t: string) => { const c = last(t)?.current_class; return typeof c === 'string' && xray(c) ? c : null }
/** One plain line when the sun is up to something. */
export function sunNews(s: Pick<Sun, 'k' | 'flare'>) {
  const x = xray(s.flare), l = []
  if (x >= 1e-5) l.push(`${s.flare} flare, low bands fade by day`)
  if (s.k >= 5) l.push(`Storm, K ${s.k.toFixed(1)}, polar paths suffer`)
  return l
}
