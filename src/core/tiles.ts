// Flat map squares, the way street maps are cut up. Zoom z has 2^z squares of 256 pixels on each side.
export const TILE = 256
export const ZMIN = 3, ZMAX = 16
const rad = Math.PI / 180

/** Pixels from the top left of the whole world at that zoom. */
export function toPx(lat: number, lon: number, z: number): [number, number] {
  const n = TILE * 2 ** z, s = Math.sin(Math.max(-85.05, Math.min(85.05, lat)) * rad)
  return [((lon + 180) / 360) * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n]
}
export function fromPx(x: number, y: number, z: number): [number, number] {
  const n = TILE * 2 ** z
  return [Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) / rad, (((((x / n) * 360) % 360) + 360) % 360) - 180]
}
/** Pixels in one km at that latitude. */
export const pxPerKm = (lat: number, z: number) => (TILE * 2 ** z) / (40075.017 * Math.cos(lat * rad))
/** The closest zoom that still fits this many km to each side. */
export function zoomFor(lat: number, km: number, w: number, h: number) {
  for (let z = ZMAX; z > ZMIN; z--) if (pxPerKm(lat, z) * km * 2 <= Math.min(w, h)) return z
  return ZMIN
}
/** Squares that cover a window of w by h around a point. x wraps around the world, left and top are in the window. */
export function cover(lat: number, lon: number, z: number, w: number, h: number) {
  const [cx, cy] = toPx(lat, lon, z), n = 2 ** z, x0 = cx - w / 2, y0 = cy - h / 2, out: { k: string; x: number; y: number; left: number; top: number }[] = []
  for (let x = Math.floor(x0 / TILE); x * TILE < x0 + w; x++) for (let y = Math.max(0, Math.floor(y0 / TILE)); y < n && y * TILE < y0 + h; y++) out.push({ k: `${z}/${x}/${y}`, x: ((x % n) + n) % n, y, left: x * TILE - x0, top: y * TILE - y0 })
  return out
}
