export type ModeGroup = 'CW' | 'PH' | 'DG'

export interface Qso {
  id: string
  log: string
  ts: number
  call: string
  band: string
  mode: string
  rx: number
  tx: number
  rstS: string
  rstR: string
  nrS: number
  /** sent exchange as it went out, without RST */
  exS: string
  /** received exchange by field key */
  x: Record<string, string>
  op: string
  run: boolean
  radio: number
  station: string
  xqso?: boolean
  note?: string
  /** rover county or grid we were in */
  myQth?: string
  /** updated at, used to merge logs between computers */
  upd: number
  deleted?: boolean
}

export interface Qtc {
  id: string
  log: string
  ts: number
  dir: 'S' | 'R'
  call: string
  band: string
  mode: string
  freq: number
  series: string
  items: { time: string; call: string; nr: string }[]
  op: string
  upd: number
  deleted?: boolean
}

export interface LogInfo {
  id: string
  name: string
  contest: string
  start: number
  created: number
  cat: {
    operator: string
    band: string
    power: string
    mode: string
    overlay: string
    station: string
    assisted: string
    transmitter: string
    time: string
  }
  exS: string
  ops: string
  soapbox: string
  rover?: string
  countyLine?: string[]
  callHistory?: string
  goals?: number[]
  bonus?: string[]
  opts?: Record<string, string | number | boolean>
  upd: number
  deleted?: boolean
}

export interface Station {
  call: string
  name: string
  address: string
  city: string
  state: string
  zip: string
  country: string
  grid: string
  cqz: number
  ituz: number
  section: string
  county: string
  club: string
  email: string
  licenseYear: string
  power: string
  age: string
  rig: string
  antenna: string
}

export interface Spot {
  id: string
  call: string
  freq: number
  band: string
  mode: string
  ts: number
  by: string
  comment: string
  /** cluster, rbn, self, net, wsjt, scope */
  src: string
  qsx?: number
  snr?: number
  wpm?: number
  busy?: boolean
}

export interface Sked {
  id: string
  log: string
  ts: number
  call: string
  freq: number
  mode: string
  comment: string
  done?: boolean
  upd: number
}

/** A radio on LSB can be doing RTTY from the sound card. This is the mode to log. */
export const shownMode = (r: { mode: string; soft?: [string, string] }) => (r.soft && r.soft[1] === r.mode ? r.soft[0] : r.mode)
export interface RadioState {
  /** switched off from here, or on its way up */
  power?: 'off' | 'waking'
  /** mode follows the band, or waits because a mode was picked by hand */
  auto?: 'on' | 'held'
  /** what we asked for, and what the radio is set to for it */
  soft?: [string, string]
  nr: number
  name: string
  connected: boolean
  freqA: number
  freqB: number
  vfo: 'A' | 'B'
  split: boolean
  mode: string
  ptt: boolean
  rit: number
  ritOn: boolean
  narrow: boolean
  smeter?: number
  error?: string
}

export interface CallHist {
  call: string
  f: Record<string, string>
}
