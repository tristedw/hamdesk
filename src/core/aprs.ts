import { distance } from './geo.ts'

// Reads APRS packets, and keeps what each station last said.

export interface AprsCfg {
  on: boolean
  host: string; port: number
  /** km around the station */
  range: number
  /** where the station is when the grid is not exact enough, "lat, lon" */
  at: string
  /** the call the station itself beacons with, if it does. Its position and telemetry count as the station's */
  call: string
  /** calls to hear from no matter how far away they are. A star at the end stands for any ending */
  follow: string[]
  /** minutes until a station that went quiet leaves the map */
  keep: number
  miles: boolean
  /** street map behind it */
  tiles: boolean; tileUrl: string
}
export const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
export const aprsCfg = (): AprsCfg => ({ on: false, host: 'rotate.aprs2.net', port: 14580, range: 100, at: '', call: '', follow: [], keep: 120, miles: false, tiles: true, tileUrl: TILES })

export interface Wx { /** degrees */ dir?: number; /** km/h */ wind?: number; gust?: number; /** C */ temp?: number; /** mm in the last hour, and day */ rain1?: number; rain24?: number; hum?: number; /** hPa */ baro?: number }
/** What the channels of a telemetry report mean. Sent now and then, apart from the numbers. */
export interface TlmDef { parm?: string[]; unit?: string[]; eqns?: number[]; sense?: string; title?: string }
export interface Packet {
  /** who sent it, or the name of an object */
  name: string; /** who sent the object */ by?: string; dead?: boolean
  path: string
  lat?: number; lon?: number; /** table and code */ sym?: string
  /** km/h */ speed?: number; course?: number; /** m */ alt?: number
  text?: string; status?: string; wx?: Wx
  tlm?: { seq: number; v: number[]; bits?: string }
  def?: TlmDef
}
/** Everything known about one station. */
export interface AprsStn {
  name: string; by?: string; at: number; path: string
  lat?: number; lon?: number; posAt?: number; sym: string
  speed?: number; course?: number; alt?: number; text: string; status: string
  wx?: Wx & { at: number }
  tlm?: { at: number; seq: number; v: number[]; bits?: string; /** earlier raw values, oldest first */ old: number[][] }
  def?: TlmDef
  /** where it was: lat, lon, time */
  trail: [number, number, number][]
  n: number
}
export interface AprsState { s: 'off' | 'wait' | 'on' | 'no'; why?: string; server?: string; /** middle of the map */ at?: [number, number]; /** how sure that is: a place someone typed, a grid, or what its beacon said */ from?: 'typed' | 'grid' | 'beacon' }
export const NOAPRS: AprsState = { s: 'off' }

const KN = 1.852, r1 = (n: number) => Math.round(n * 10) / 10
const b91 = (s: string) => [...s].reduce((a, c) => a * 91 + c.charCodeAt(0) - 33, 0)
const IS91 = /^[!-{]+$/
const num = (s?: string) => (s && /^-?\d+$/.test(s.trim()) ? +s : undefined)

/** ddmm.hh with blanks where the sender keeps it vague: take the middle of what is left. */
function minutes(deg: string, min: string): number {
  const gap = min.search(/ /)
  if (gap < 0) return +deg + +min / 60
  const half = [30, 5, NaN, 0.5, 0.05][gap]
  return +deg + (+min.replace(/ /g, '0') + half) / 60
}
interface Pos { lat: number; lon: number; sym: string; rest: string; speed?: number; course?: number; alt?: number }
function position(s: string): Pos | null {
  const m = s.match(/^(\d\d)([\d ]{2}\.[\d ]{2})([NSns])(.)(\d{3})([\d ]{2}\.[\d ]{2})([EWew])(.)/s)
  if (m) {
    const lat = minutes(m[1], m[2]) * (/s/i.test(m[3]) ? -1 : 1), lon = minutes(m[5], m[6]) * (/w/i.test(m[7]) ? -1 : 1)
    return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon, sym: m[4] + m[8], rest: s.slice(19) } : null
  }
  if (!/^[\/\\A-Za-j]/.test(s) || s.length < 13 || !IS91.test(s.slice(1, 9))) return null
  const lat = 90 - b91(s.slice(1, 5)) / 380926, lon = -180 + b91(s.slice(5, 9)) / 190463, c = s.charCodeAt(10) - 33, v = s.charCodeAt(11) - 33, t = s.charCodeAt(12) - 33
  // a to j stand for an overlay of 0 to 9 here
  const o: Pos = { lat, lon, sym: s[0].replace(/[a-j]/, x => String(x.charCodeAt(0) - 97)) + s[9], rest: s.slice(13) }
  if (s[10] === ' ' || c < 0) return o
  if ((t & 24) === 16) o.alt = Math.round(1.002 ** (c * 91 + v) * 0.3048)
  else if (c <= 89) { o.course = c * 4 || 360; o.speed = r1((1.08 ** v - 1) * KN) }
  return o
}
/** Radios by Kenwood and Yaesu squeeze the position into the address. */
function micE(to: string, s: string): Pos | null {
  if (!/^[0-9A-LP-Z]{6}/.test(to) || s.length < 8) return null
  const d = [...to.slice(0, 6)], dig = d.map(c => (c >= '0' && c <= '9' ? c : c >= 'A' && c <= 'J' ? String(c.charCodeAt(0) - 65) : c >= 'P' && c <= 'Y' ? String(c.charCodeAt(0) - 80) : ' ')).join(''), up = (i: number) => d[i] >= 'P'
  const c = [...s.slice(0, 6)].map(x => x.charCodeAt(0) - 28)
  if (c.some(x => x < 0 || x > 99)) return null
  let lo = c[0] + (up(4) ? 100 : 0), mi = c[1]
  if (lo >= 180 && lo <= 189) lo -= 80; else if (lo >= 190 && lo <= 199) lo -= 190
  if (mi >= 60) mi -= 60
  const lat = minutes(dig.slice(0, 2).replace(/ /g, '0'), `${dig.slice(2, 4)}.${dig.slice(4)}`) * (up(3) ? 1 : -1), lon = (lo + (mi + c[2] / 100) / 60) * (up(5) ? -1 : 1)
  let sp = c[3] * 10 + Math.floor(c[4] / 10), cs = (c[4] % 10) * 100 + c[5]
  if (sp >= 800) sp -= 800
  if (cs >= 400) cs -= 400
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  const o: Pos = { lat, lon, sym: s[7] + s[6], rest: s.slice(8) }
  if (cs) { o.course = cs; o.speed = r1(sp * KN) } else if (sp) o.speed = r1(sp * KN)
  const a = o.rest.match(/^(.?)([!-{]{3})}/s)
  if (a) { o.alt = b91(a[2]) - 10000; o.rest = a[1] + o.rest.slice(a[0].length) }
  // one letter for the kind of radio
  o.rest = o.rest.replace(/^[ >\]`']/, '')
  return o
}
/** Wind and weather, in the order that stations send it. Dots stand for a broken sensor. */
function weather(s: string): { wx: Wx; rest: string } | null {
  const wx: Wx = {}, mph = (v: string) => r1(+v * 1.609344), mm = (v: string) => r1(+v * 0.254)
  let t = s, n = 0
  const w = t.match(/^([\d. ]{3})\/([\d. ]{3})/)
  if (w) { t = t.slice(7); if (num(w[1]) !== undefined) wx.dir = +w[1] % 360; if (num(w[2]) !== undefined) wx.wind = mph(w[2]) }
  for (;;) {
    const m = t.match(/^(?:([csgtrpPLl])([-\d. ]{3})|(h)([\d. ]{2})|(b)([\d. ]{5})|(#)(\d{3}))/)
    if (!m) break
    const k = m[1] ?? m[3] ?? m[5] ?? m[7], raw = m[2] ?? m[4] ?? m[6] ?? m[8], v = num(raw)
    t = t.slice(m[0].length); n++
    if (v === undefined) continue
    if (k === 'c') wx.dir = v % 360; else if (k === 's' && wx.wind === undefined) wx.wind = mph(raw); else if (k === 'g') wx.gust = mph(raw); else if (k === 't') wx.temp = r1((v - 32) / 1.8); else if (k === 'r') wx.rain1 = mm(raw); else if (k === 'p') wx.rain24 = mm(raw); else if (k === 'h') wx.hum = v || 100; else if (k === 'b') wx.baro = v / 10
  }
  return n ? { wx, rest: t } : null
}
/** The free text after a position can hide more numbers. */
function extras(p: Packet, s: string) {
  if (p.sym?.[1] === '_') { const w = weather(s); if (w) { p.wx = w.wx; s = w.rest; delete p.course; delete p.speed } }
  else { const m = s.match(/^(\d{3})\/(\d{3})/); if (m) { if (+m[1] && +m[1] <= 360) p.course = +m[1]; p.speed = r1(+m[2] * KN); s = s.slice(7) } }
  s = s.replace(/^(PHG\d{4,5}\/?|RNG\d{4}|DFS\d{4})/, '')
  s = s.replace(/\/A=(-\d{5}|\d{6})/, (_, f) => { p.alt = Math.round(+f * 0.3048); return '' })
  s = s.replace(/\|((?:[!-{]{2}){2,7})\|/, (_, t: string) => {
    const v = t.match(/../g)!.map(b91)
    p.tlm = { seq: v[0], v: v.slice(1, 6), ...(v[6] === undefined ? {} : { bits: [...(v[6] & 255).toString(2).padStart(8, '0')].reverse().join('') }) }
    return ''
  })
  // two more digits for the position
  s = s.replace(/!([A-Za-z])([ -{])([ -{])!/, (all, k: string, a: string, b: string) => {
    if (p.lat === undefined || p.lon === undefined) return all
    const f = k >= 'a' ? (c: string) => (c === ' ' ? 0 : ((c.charCodeAt(0) - 33) / 91) * 0.01) : (c: string) => (/\d/.test(c) ? +c / 1000 : 0)
    p.lat += (Math.sign(p.lat) * f(a)) / 60; p.lon += (Math.sign(p.lon) * f(b)) / 60
    return ''
  })
  const t = s.replace(/[\x00-\x1f\x7f]/g, '').trim()
  if (t) p.text = t.slice(0, 200)
}
const list = (s: string, n: number) => s.split(',').slice(0, n).map(x => x.trim().slice(0, 24))

/** One line from an APRS server. Null for anything that says nothing about a station. */
export function parseAprs(line: string, deep = 0): Packet | null {
  const h = line.match(/^([A-Za-z0-9-]{1,9})>([^:,]{1,9})((?:,[^:,]*)*):(.+)$/s)
  if (!h) return null
  const p: Packet = { name: h[1].toUpperCase(), path: h[3].slice(1) }, s = h[4], k = s[0]
  const put = (o: Pos | null) => { if (!o) return null; const { rest, ...x } = o; Object.assign(p, x); extras(p, rest); return p }
  const time = (t: string) => (/^\d{6}[zh\/]/.test(t) ? t.slice(7) : t)
  if (k === '}') return deep ? null : parseAprs(s.slice(1), 1)
  if (k === '!' || k === '=') return put(position(s.slice(1)))
  if (k === '/' || k === '@') return put(position(time(s.slice(1))))
  if (k === '`' || k === "'" || k === '\x1c' || k === '\x1d') return put(micE(h[2], s.slice(1)))
  if (k === ';') {
    const m = s.match(/^;(.{9})([*_])(.*)$/s)
    if (!m?.[1].trim()) return null
    p.by = p.name; p.name = m[1].trim(); p.dead = m[2] === '_'
    return put(position(time(m[3]))) ?? (p.dead ? p : null)
  }
  if (k === ')') {
    const m = s.match(/^\)([^!_]{3,9})([!_])(.*)$/s)
    if (!m) return null
    p.by = p.name; p.name = m[1].trim(); p.dead = m[2] === '_'
    return put(position(m[3])) ?? (p.dead ? p : null)
  }
  if (k === 'T') {
    const m = s.match(/^T#(MIC|\d+),?(.*)$/is)
    if (!m) return null
    const f = m[2].split(','), v = f.slice(0, 5).map(x => (x.trim() ? +x : NaN)), bits = f[5]?.match(/^[01]{1,8}/)?.[0]
    if (!v.length || v.every(Number.isNaN)) return null
    p.tlm = { seq: +m[1] || 0, v: v.map(x => (Number.isFinite(x) ? x : 0)), ...(bits ? { bits } : {}) }
    return p
  }
  if (k === ':') {
    const m = s.match(/^:(.{9}):(PARM|UNIT|EQNS|BITS)\.(.*)$/s)
    if (!m) return null
    // some send these for another call
    p.name = m[1].trim().toUpperCase()
    const t = m[3]
    p.def = m[2] === 'PARM' ? { parm: list(t, 13) } : m[2] === 'UNIT' ? { unit: list(t, 13) } : m[2] === 'EQNS' ? { eqns: t.split(',').slice(0, 15).map(x => +x || 0) } : { sense: t.match(/^[01]{1,8}/)?.[0] ?? '', title: t.replace(/^[01]*,?/, '').trim().slice(0, 40) }
    return p
  }
  if (k === '_') { const w = weather(s.slice(9)); if (!w) return null; p.wx = w.wx; p.sym = '/_'; return p }
  if (k === '>') { const t = s.slice(1).replace(/^\d{6}z/, '').replace(/[\x00-\x1f\x7f]/g, '').trim(); if (!t) return null; p.status = t.slice(0, 200); return p }
  return null
}

export interface Reading { name: string; text: string; old: number[] }
const neat = (v: number) => String(Math.abs(v) >= 1000 ? Math.round(v) : Math.round(v * 100) / 100)
/** Telemetry in the units that the station told us. Without those it is the plain numbers. */
export function readings(x: Pick<AprsStn, 'tlm' | 'def'>): { title?: string; v: Reading[]; bits: { name: string; on: boolean; label: string }[] } {
  const t = x.tlm, d = x.def ?? {}
  if (!t) return { v: [], bits: [] }
  const real = (v: number, i: number) => { const e = d.eqns?.slice(i * 3, i * 3 + 3); return e?.length === 3 && e.some(Boolean) ? e[0] * v * v + e[1] * v + e[2] : v }
  // once it told the names, channels without one are not in use
  const used = (i: number) => !d.parm || !!d.parm[i]
  return {
    title: d.title || undefined,
    v: t.v.map((v, i) => ({ i, name: d.parm?.[i] || `Channel ${i + 1}`, text: [neat(real(v, i)), d.unit?.[i]].filter(Boolean).join(' '), old: t.old.map(o => real(o[i] ?? 0, i)) })).filter(r => used(r.i)).map(({ i: _i, ...r }) => r),
    bits: [...(t.bits ?? '')].map((b, i) => ({ i, name: d.parm?.[i + 5] ?? '', on: b === (d.sense?.[i] ?? '1'), label: d.unit?.[i + 5] ?? '' })).filter(b => b.name).map(({ i: _i, ...b }) => b),
  }
}

const TRAIL = 80, OLD = 40
export class AprsBook {
  m = new Map<string, AprsStn>()
  constructor(l: AprsStn[] = []) { for (const s of l) this.m.set(s.name, s) }
  /** Gives back the station it was about, or null when there is nothing new to show. */
  add(p: Packet, now: number): AprsStn | null {
    const was = this.m.get(p.name)
    if (p.dead) { if (was) this.m.delete(p.name); return null }
    const s: AprsStn = was ?? { name: p.name, at: now, path: '', sym: '', text: '', status: '', trail: [], n: 0 }
    s.at = now; s.path = p.path; s.n++
    if (p.by) s.by = p.by
    if (p.sym) s.sym = p.sym
    if (p.lat !== undefined && p.lon !== undefined) {
      const moved = s.lat === undefined ? 0 : distance([s.lat, s.lon!], [p.lat, p.lon])
      // packets can come late or twice, so a place it was at a moment ago is not a move
      const late = moved > 0.02 && s.trail.slice(-6, -1).some(t => now - t[2] < 180000 && t[0] === p.lat && t[1] === p.lon)
      if (!late) {
        if (s.lat === undefined || moved > 0.02) { s.trail.push([p.lat, p.lon, now]); if (s.trail.length > TRAIL) s.trail.shift() }
        Object.assign(s, { lat: p.lat, lon: p.lon, posAt: now, speed: p.speed, course: p.course })
        if (p.alt !== undefined) s.alt = p.alt
        s.text = p.text ?? ''
      }
    }
    if (p.status) s.status = p.status
    if (p.wx) s.wx = { ...p.wx, at: now }
    if (p.def) s.def = { ...s.def, ...p.def }
    if (p.tlm && !(s.tlm && s.tlm.seq === p.tlm.seq && now - s.tlm.at < 60000)) s.tlm = { at: now, ...p.tlm, old: [...(s.tlm?.old ?? []), p.tlm.v].slice(-OLD) }
    this.m.set(s.name, s)
    return s
  }
  sweep(before: number, most = 3000) {
    const out: string[] = []
    for (const [k, s] of this.m) if (s.at < before) { this.m.delete(k); out.push(k) }
    if (this.m.size > most) for (const s of [...this.m.values()].sort((a, b) => a.at - b.at).slice(0, this.m.size - most)) { this.m.delete(s.name); out.push(s.name) }
    return out
  }
}

/** "49.25, -123.1" into numbers. */
export function readAt(t: string): [number, number] | null {
  const m = t.trim().match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)$/)
  return m && Math.abs(+m[1]) <= 90 && Math.abs(+m[2]) <= 180 ? [+m[1], +m[2]] : null
}
export const isFollow = (t: string) => /^[A-Z0-9]{1,7}(-[A-Z0-9]{1,2})?\*?$/.test(t)
export const follows = (l: string[], name: string) => l.some(f => (f.endsWith('*') ? name.startsWith(f.slice(0, -1)) : f === name))
/**
 * What to ask the server for. Servers show this to anyone on their status page, so the middle is only good to about 10 km
 * and the circle is that much wider. What is too far away is sorted out here.
 */
export function aprsFilter(at: [number, number] | null, km: number, calls: string[]) {
  const b = [...new Set(calls.filter(isFollow))].slice(0, 30)
  return [at && `r/${at[0].toFixed(1)}/${at[1].toFixed(1)}/${Math.round(km) + 10}`, b.length && `b/${b.join('/')}`].filter(Boolean).join(' ')
}
/** Log in with an ending of our own. With the plain call we could push off an igate that runs under it. */
export function aprsLogin(call: string, me: string) {
  const c = call.toUpperCase().split('/').reduce((a, b) => (b.length > a.length ? b : a), '').replace(/[^A-Z0-9]/g, '').slice(0, 6), n = [...me].reduce((a, x) => (a * 31 + x.charCodeAt(0)) >>> 0, 7)
  return c.length < 3 ? '' : `${c}-${String.fromCharCode(65 + (n % 26))}${Math.floor(n / 26) % 10}`
}

/** What a symbol stands for. Kinds without a picture of their own share one. */
export type Kind = 'car' | 'truck' | 'bus' | 'bike' | 'walk' | 'boat' | 'sail' | 'plane' | 'heli' | 'balloon' | 'train' | 'sat' | 'home' | 'wx' | 'digi' | 'gate' | 'tent' | 'help' | 'tower' | 'water' | 'dot'
const SYM: Record<string, [Kind, string]> = {
  '/>': ['car', 'Car'], '/v': ['car', 'Van'], '/j': ['car', 'Jeep'], '/R': ['car', 'Camper'], '/P': ['help', 'Police'], '/!': ['help', 'Police'], '/a': ['help', 'Ambulance'], '/f': ['help', 'Fire truck'], '/d': ['help', 'Fire station'], '/h': ['help', 'Hospital'], '/k': ['truck', 'Truck'], '/u': ['truck', 'Truck'], '/U': ['bus', 'Bus'], '/b': ['bike', 'Bicycle'], '/<': ['bike', 'Motorcycle'], '/[': ['walk', 'On foot'], '/e': ['walk', 'Horse'],
  '/s': ['boat', 'Ship'], '/Y': ['sail', 'Sailboat'], '/C': ['boat', 'Canoe'], "/'": ['plane', 'Small plane'], '/^': ['plane', 'Plane'], '/g': ['plane', 'Glider'], '/X': ['heli', 'Helicopter'], '/O': ['balloon', 'Balloon'], '/=': ['train', 'Train'], '/S': ['sat', 'Spacecraft'],
  '/-': ['home', 'House'], '/y': ['home', 'House with a beam'], '/_': ['wx', 'Weather station'], '/W': ['wx', 'Weather service'], '/#': ['digi', 'Digipeater'], '/&': ['gate', 'Gateway'], '/r': ['tower', 'Repeater'], '/n': ['dot', 'Node'], '/;': ['tent', 'Campsite'], '/w': ['water', 'Water station'], '/l': ['dot', 'Laptop'], '/$': ['dot', 'Phone'], '/K': ['home', 'School'],
  '\\>': ['car', 'Car'], '\\k': ['truck', 'Truck'], '\\u': ['truck', 'Truck'], '\\v': ['car', 'Van'], '\\s': ['boat', 'Ship'], '\\^': ['plane', 'Plane'], '\\-': ['home', 'House'], '\\_': ['wx', 'Weather station'], '\\#': ['digi', 'Digipeater'], '\\&': ['gate', 'Gateway'], '\\r': ['tower', 'Repeater'], '\\S': ['sat', 'Satellite'], '\\w': ['water', 'Flooding'], '\\!': ['help', 'Emergency'], '\\;': ['tent', 'Park or picnic'], '\\[': ['walk', 'On foot'], '\\n': ['dot', 'Marker'],
}
/** Letters and digits in front are an overlay on the second table. */
export const symOf = (sym: string): [Kind, string] => SYM[sym] ?? SYM['\\' + (sym[1] ?? '')] ?? ['dot', 'Station']
const GOES = new Set<Kind>(['car', 'truck', 'bus', 'bike', 'walk', 'boat', 'sail', 'plane', 'heli', 'balloon', 'train'])
export const groupOf = (s: Pick<AprsStn, 'sym' | 'trail'>): 'move' | 'wx' | 'net' | 'fixed' => { const k = symOf(s.sym)[0]; return k === 'wx' ? 'wx' : k === 'digi' || k === 'gate' || k === 'tower' ? 'net' : GOES.has(k) || s.trail.length > 2 ? 'move' : 'fixed' }
