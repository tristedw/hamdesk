import type { RotorCfg } from './settings.ts'

export type RotorKind = 'own' | 'ownweb' | 'gs232' | 'dcu1' | 'spid1' | 'spid2' | 'prosistel' | 'rc2800' | 'easycomm' | 'rotctld' | 'pst' | 'sim' | 'none'

/** What the controller keeps in its own memory. Only our own firmware has this. */
export interface RotorMem {
  fw: string; range: number; start: number; leadcw: number; leadccw: number; runoff: number; stall: number; maxrun: number; dirdly: number
  margin: number; db: number; ovl: number; avg: number; tune: number; filt: number; pts: [adc: number, raw: number, user: number][]
}
export interface RotorState {
  id: string
  online: boolean
  /** heading, -1 before the first reading */
  az: number
  st: 'idle' | 'cw' | 'ccw' | 'wait'
  /** heading it is going to, -1 for none */
  tgt: number
  msg: string
  fault: boolean
  /** degrees from the CCW stop */
  raw?: number
  rawTgt?: number
  adc?: number
  cal?: boolean
  /** calibration step, 0 when it is not running */
  ph?: number
  /** how far off the last turn ended */
  err?: number
  mem?: RotorMem
}
export interface RotorLine { t: number; m: string }
export type RotorAct =
  | { t: 'turn'; deg: number } | { t: 'stop' } | { t: 'jog'; dir: 1 | -1 }
  | { t: 'cal' } | { t: 'learn'; deg: number } | { t: 'point'; adc: number; raw: number } | { t: 'drop'; i: number } | { t: 'clear' } | { t: 'set'; key: string; v: number } | { t: 'defaults' }

export interface RotorModel { name: string; kind: RotorKind; baud?: number; tcp?: number; hint?: string }
/** The list people pick from. Add a line here and a driver in server/rotor/drivers.ts for a new one. */
export const ROTORS: RotorModel[] = [
  { name: 'Arduino rotor controller, USB', kind: 'own', baud: 115200, hint: 'Close rotor-server on that computer first. Only one program can have the port.' },
  { name: 'Arduino rotor controller, through rotor-server', kind: 'ownweb', tcp: 8450, hint: 'Leaves rotor-server running and talks to its web panel.' },
  { name: 'Yaesu GS-232A, GS-232B or a box that copies it', kind: 'gs232', baud: 9600, hint: 'ERC, ARCO and most home built boxes can speak this.' },
  { name: 'Hy-Gain DCU-1, DCU-2 or DCU-3', kind: 'dcu1', baud: 4800 },
  { name: 'Idiom Press Rotor-EZ or RotorCard', kind: 'dcu1', baud: 4800 },
  { name: 'Green Heron RT-21, DCU-1 mode', kind: 'dcu1', baud: 4800 },
  { name: 'SPID Rot1Prog', kind: 'spid1', baud: 1200 },
  { name: 'SPID Rot2Prog', kind: 'spid2', baud: 600 },
  { name: 'SPID MD-01 or MD-02', kind: 'spid2', baud: 460800 },
  { name: 'Prosistel control box D', kind: 'prosistel', baud: 9600 },
  { name: 'M2 RC2800', kind: 'rc2800', baud: 9600 },
  { name: 'EasyComm II', kind: 'easycomm', baud: 9600, hint: 'SatNOGS and K3NG style controllers.' },
  { name: 'Anything Hamlib supports, through rotctld', kind: 'rotctld', tcp: 4533 },
  { name: 'PstRotator or another rotor program', kind: 'pst', tcp: 12040, hint: 'That program keeps the port. The name here has to match the name there.' },
  { name: 'Practice rotor, no hardware', kind: 'sim' },
]
export const modelOf = (c: RotorCfg) => ROTORS.find(m => m.name === c.model && m.kind === c.kind) ?? ROTORS.find(m => m.kind === c.kind)
const SERIAL: RotorKind[] = ['own', 'gs232', 'dcu1', 'spid1', 'spid2', 'prosistel', 'rc2800', 'easycomm']
/** can sit on a port, or behind a serial to network box */
export const onPort = (k: RotorKind) => SERIAL.includes(k)
/** has calibration, travel and settings of its own */
export const isOwn = (k: RotorKind) => k === 'own' || k === 'ownweb' || k === 'sim'
export const canJog = (k: RotorKind) => isOwn(k) || ['gs232', 'easycomm', 'rotctld'].includes(k)

export const wrap = (d: number) => ((d % 360) + 360) % 360
/** shortest way from a to b, -180 to 180 */
export const turnBy = (a: number, b: number) => wrap(b - a + 180) - 180
export const pad3 = (d: number) => String(Math.round(wrap(d)) % 360).padStart(3, '0')
const ROSE = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW']
export const compass = (d: number) => ROSE[Math.round(wrap(d) / 22.5) % 16]

export const CAL_STEPS = ['Run to the CCW stop', 'Read the CCW stop', 'Sweep CW, timing the pot', 'Read the CW stop', 'Sweep CCW, timing the pot', 'Read the CCW stop again', 'Coast test, turning CW', 'Measure it', 'Coast test, turning CCW', 'Build the points and save']

/** The settings the controller takes, with the limits its firmware checks. mul turns degrees into the tenths it wants. */
export const MEM_KEYS: Record<string, { of: Exclude<keyof RotorMem, 'fw' | 'pts'>; lo: number; hi: number; mul?: number }> = {
  RANGE: { of: 'range', lo: 90, hi: 540 }, START: { of: 'start', lo: 0, hi: 359 }, MARGIN: { of: 'margin', lo: 0, hi: 30 }, OVL: { of: 'ovl', lo: 0, hi: 1 },
  LEADCW: { of: 'leadcw', lo: -5, hi: 15, mul: 10 }, LEADCCW: { of: 'leadccw', lo: -5, hi: 15, mul: 10 }, TUNE: { of: 'tune', lo: 0, hi: 1 }, DB: { of: 'db', lo: 0, hi: 10, mul: 10 },
  DIRDLY: { of: 'dirdly', lo: 200, hi: 10000 }, MAXRUN: { of: 'maxrun', lo: 10, hi: 600 }, RUNOFF: { of: 'runoff', lo: -50, hi: 50 }, AVG: { of: 'avg', lo: 1, hi: 64 }, FILT: { of: 'filt', lo: 1, hi: 32 }, STALL: { of: 'stall', lo: 1000, hi: 20000 },
}

// Rough middle of each call area, for calls where the country alone is too big to aim at.
const US: Record<string, [string, number, number]> = { 1: ['New England', 42.5, -71.8], 2: ['New York and New Jersey', 41.5, -74.5], 3: ['Pennsylvania, Maryland and Delaware', 40.2, -77], 4: ['the Southeast', 33.5, -83], 5: ['the South Central states', 32.5, -96], 6: ['California', 36, -119.5], 7: ['the Northwest', 43, -115], 8: ['Michigan, Ohio and West Virginia', 40.5, -83], 9: ['Illinois, Indiana and Wisconsin', 41.8, -88], 0: ['the Central states', 41, -97] }
const CA: Record<string, [string, number, number]> = { 1: ['Nova Scotia', 45, -63], 2: ['Quebec', 46.8, -72], 3: ['Ontario', 44, -79.5], 4: ['Manitoba', 50, -97.5], 5: ['Saskatchewan', 51.5, -106], 6: ['Alberta', 52.5, -114], 7: ['British Columbia', 49.8, -121.5], 8: ['the Northwest Territories', 62.5, -114.4], 9: ['New Brunswick', 46.5, -66.2], VO1: ['Newfoundland', 48.5, -56], VO2: ['Labrador', 53.5, -61], VY0: ['Nunavut', 63.7, -68.5], VY1: ['Yukon', 61, -135.5], VY2: ['Prince Edward Island', 46.3, -63.2] }
/** Where a US or Canadian call most likely is, from its number. */
export function callArea(call: string, country: string): { name: string; lat: number; lon: number } | null {
  const parts = call.toUpperCase().split('/').filter(p => p && !/^(P|M|QRP|QRPP|A|R|LH|B)$/.test(p))
  if (!parts.length) return null
  const base = parts.reduce((a, b) => (b.length > a.length ? b : a)), oth = parts.find(p => p !== base)
  const at = !oth ? base : /^\d$/.test(oth) ? base.replace(/\d/, oth) : oth, n = at.match(/\d/)?.[0] ?? ''
  const a = country === 'United States' ? US[n] : country === 'Canada' ? CA[at.slice(0, 3)] ?? CA[n] : undefined
  return a ? { name: a[0], lat: a[1], lon: a[2] } : null
}
