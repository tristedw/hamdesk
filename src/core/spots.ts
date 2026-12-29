import type { Spot } from './types.ts'
import { bandOf, group, planMode, ssbMode, type BandPlan } from './bands.ts'
import { isCall } from './call.ts'

const DX = /^DX de\s+([A-Z0-9/#-]+?)-?#?:?\s+(\d+(?:\.\d+)?)\s+([A-Z0-9/]+)\s+(.*?)\s*(\d{4})Z/i
const SHDX = /^\s*(\d{4,}\.\d)\s+([A-Z0-9/]+)\s+(\d{1,2}-\w{3}-\d{4})\s+(\d{4})Z\s+(.*?)\s*<([A-Z0-9/#-]+)>/i
const FT: [number, string][] = [[1840, 'FT8'], [3573, 'FT8'], [3575, 'FT4'], [7074, 'FT8'], [7047.5, 'FT4'], [10136, 'FT8'], [10140, 'FT4'], [14074, 'FT8'], [14080, 'FT4'], [18100, 'FT8'], [18104, 'FT4'], [21074, 'FT8'], [21140, 'FT4'], [24915, 'FT8'], [24919, 'FT4'], [28074, 'FT8'], [28180, 'FT4'], [50313, 'FT8'], [50318, 'FT4']]

export function spotMode(hz: number, comment: string, plan?: BandPlan) {
  const c = comment.toUpperCase()
  const m = c.match(/\b(CW|SSB|USB|LSB|RTTY|FT8|FT4|PSK\d*|JT65|FM|AM)\b/)
  if (m) return m[1] === 'SSB' ? ssbMode(hz) : m[1] === 'PSK' ? 'PSK31' : m[1]
  const k = hz / 1000
  const ft = FT.find(([f]) => k >= f - 0.1 && k <= f + 3)
  if (ft) return ft[1]
  const g = planMode(hz, plan)
  return g === 'CW' ? 'CW' : g === 'DG' ? 'RTTY' : ssbMode(hz)
}

export function parseSpot(line: string, now: number, plan?: BandPlan): Spot | null {
  const l = line.replace(/[\x07\r\n]/g, '').trimStart()
  const m = l.match(DX)
  let by: string, khz: number, call: string, comment: string, hhmm: string
  if (m) [, by, , call, comment, hhmm] = m, khz = +m[2]
  else {
    const s = l.match(SHDX)
    if (!s) return null
    khz = +s[1]; call = s[2]; hhmm = s[4]; comment = s[5]; by = s[6]
  }
  call = call.toUpperCase()
  const freq = Math.round(khz * 1000), band = bandOf(freq)
  if (!band || !isCall(call)) return null
  const d = new Date(now)
  let ts = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), +hhmm.slice(0, 2), +hhmm.slice(2))
  if (ts > now + 600000) ts -= 86400000
  if (now - ts < 90000) ts = now
  const rbn = /-#|#:/.test(l.slice(0, 26)) || /\bdB\b.*\b(WPM|BPS)\b/i.test(comment)
  const snr = comment.match(/(-?\d+)\s*dB/i), wpm = comment.match(/(\d+)\s*(?:WPM|BPS)/i)
  const q = comment.match(/\b(?:QSX|UP)\s*(\d+(?:\.\d+)?)?/i)
  let qsx: number | undefined
  if (q) {
    const v = q[1] ? parseFloat(q[1]) : 1
    qsx = /QSX/i.test(q[0]) && v > 100 ? (v > 1000 ? v * 1000 : Math.floor(freq / 1e6) * 1e6 + v * 1000) : freq + v * 1000
    if (bandOf(qsx) !== band) qsx = undefined
  }
  return { id: `${call}|${band}|${group(spotMode(freq, comment, plan))}`, call, freq, band, mode: spotMode(freq, comment, plan), ts, by: by.toUpperCase(), comment: comment.trim(), src: rbn ? 'rbn' : 'cluster', qsx, snr: snr ? +snr[1] : undefined, wpm: wpm ? +wpm[1] : undefined }
}

export interface Wwv { ts: number; sfi: number; a: number; k: number; text: string }
export function parseWwv(l: string, now: number): Wwv | null {
  const m = l.match(/^WWV de\s+\S+\s+<?(\d*)Z?>?.*?SFI=\s*(\d+),\s*A=\s*(\d+),\s*K=\s*(\d+),?\s*(.*)/i) ?? l.match(/^WCY de\s+\S+\s+<?(\d*)>?.*?K=\s*(\d+).*?A=\s*(\d+).*?SFI=\s*(\d+)(.*)/i)
  if (!m) return null
  return /^WCY/i.test(l) ? { ts: now, k: +m[2], a: +m[3], sfi: +m[4], text: l.trim() } : { ts: now, sfi: +m[2], a: +m[3], k: +m[4], text: l.trim() }
}

export interface SpotFilter {
  bands: string[]; modes: string[]; contestOnly: boolean; minutes: number
  spotterCont: string[]; spotterPrefix: string[]; dxPrefixOut: string[]
  blackCalls: string[]; blackSpotters: string[]; preferred: string[]
  onlyHistory: boolean; hideBusted: boolean; needTwo: boolean; showDupes: boolean; rbn: boolean; human: boolean; randomize: boolean
}
export const defaultFilter: SpotFilter = { bands: [], modes: [], contestOnly: true, minutes: 30, spotterCont: [], spotterPrefix: [], dxPrefixOut: [], blackCalls: [], blackSpotters: [], preferred: [], onlyHistory: false, hideBusted: true, needTwo: false, showDupes: true, rbn: true, human: true, randomize: false }
