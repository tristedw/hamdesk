const R = 6371
const rad = (d: number) => (d * Math.PI) / 180
const deg = (r: number) => (r * 180) / Math.PI

export const isGrid = (s: string) => /^[A-R]{2}\d{2}([A-X]{2}(\d{2})?)?$/i.test(s)

export function gridToLL(g: string): [number, number] | null {
  if (!isGrid(g)) return null
  const u = g.toUpperCase()
  const c = (i: number, b: number) => u.charCodeAt(i) - b
  let lon = c(0, 65) * 20 - 180 + c(2, 48) * 2
  let lat = c(1, 65) * 10 - 90 + c(3, 48)
  if (u.length >= 6) {
    lon += c(4, 65) / 12
    lat += c(5, 65) / 24
    if (u.length >= 8) {
      lon += c(6, 48) / 120 + 1 / 240
      lat += c(7, 48) / 240 + 1 / 480
    } else {
      lon += 1 / 24
      lat += 1 / 48
    }
  } else {
    lon += 1
    lat += 0.5
  }
  return [lat, lon]
}

export function llToGrid(lat: number, lon: number, len = 6) {
  const x = lon + 180, y = lat + 90
  const A = (n: number) => String.fromCharCode(65 + n)
  let g = A(Math.floor(x / 20)) + A(Math.floor(y / 10)) + Math.floor((x % 20) / 2) + Math.floor(y % 10)
  if (len > 4) g += A(Math.floor(((x % 2) / 2) * 24)) + A(Math.floor((y % 1) * 24))
  return g
}

export function distance(a: [number, number], b: [number, number]) {
  const dLat = rad(b[0] - a[0]), dLon = rad(b[1] - a[1])
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)))
}

export function bearing(a: [number, number], b: [number, number]) {
  const dLon = rad(b[1] - a[1])
  const y = Math.sin(dLon) * Math.cos(rad(b[0]))
  const x = Math.cos(rad(a[0])) * Math.sin(rad(b[0])) - Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(dLon)
  return (deg(Math.atan2(y, x)) + 360) % 360
}

/** Point under the sun right now, [lat, lon]. */
export function subsolar(ts: number): [number, number] {
  const n = ts / 86400000 - 10957.5
  const L = (280.46 + 0.9856474 * n) % 360
  const g = rad((357.528 + 0.9856003 * n) % 360)
  const lam = rad(L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g))
  const eps = rad(23.439 - 0.0000004 * n)
  const dec = Math.asin(Math.sin(eps) * Math.sin(lam))
  const ra = deg(Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam)))
  const gmst = (280.46061837 + 360.98564736629 * n) % 360
  let lon = (ra - gmst) % 360
  if (lon > 180) lon -= 360
  if (lon < -180) lon += 360
  return [deg(dec), lon]
}

export function sunAlt(ts: number, lat: number, lon: number) {
  const [d, sl] = subsolar(ts)
  return deg(Math.asin(Math.sin(rad(lat)) * Math.sin(rad(d)) + Math.cos(rad(lat)) * Math.cos(rad(d)) * Math.cos(rad(lon - sl))))
}

/** Sunrise and sunset (ms) for the UTC day of ts. Null when the sun does not cross. */
export function sunTimes(ts: number, lat: number, lon: number): { rise: number | null; set: number | null } {
  const day = Math.floor(ts / 86400000) * 86400000
  const f = (t: number) => sunAlt(t, lat, lon) + 0.833
  let rise: number | null = null, set: number | null = null
  const step = 600000
  for (let t = day; t < day + 86400000; t += step) {
    const a = f(t), b = f(t + step)
    if (a < 0 === b < 0) continue
    let lo = t, hi = t + step
    for (let i = 0; i < 12; i++) {
      const m = (lo + hi) / 2
      if (f(m) < 0 === a < 0) lo = m
      else hi = m
    }
    if (a < 0) rise = lo
    else set = lo
  }
  return { rise, set }
}
