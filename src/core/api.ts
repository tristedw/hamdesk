import type { LogInfo, Qso, Qtc, RadioState, Sked } from './types.ts'
import type { Settings } from './settings.ts'
import type { StoredSpot, NodeState } from '../server/cluster.ts'
import type { PeerInfo } from '../server/net.ts'
import type { Wwv } from './spots.ts'
import type { RotorLine, RotorState } from './rotor.ts'
import type { WsMsg } from './wsjt.ts'
import type { Meter, PanelState, SeekState } from './control.ts'
import type { SdrLine, SdrState } from './sdr.ts'
import type { AprsState, AprsStn } from './aprs.ts'
import type { UpdateState } from './update.ts'
import type { FarState, HostState, PaddleState } from './station.ts'

export interface Boot {
  version: string; platform: string; settings: Settings; logs: LogInfo[]; counts: Record<string, number>
  cur: { info: LogInfo; qsos: Qso[]; qtcs: Qtc[] } | null
  spots: StoredSpot[]; radios: RadioState[]; peers: PeerInfo[]; skeds: Sked[]; nodes: NodeState[]; hist: { src: string; n: number }[]
  rotors: RotorState[]; rotorLog: Record<string, RotorLine[]>
  udcs: { id: string; txt: string; secs: string[] }[]; scp: number; worked: number; me: string; dir: string; wwv: Wwv | null; update: UpdateState; panels: PanelState[]; host: HostState; far: FarState; paddle: PaddleState
}
export interface Events {
  boot: Boot
  settings: Settings
  logs: { logs: LogInfo[]; counts: Record<string, number> }
  cur: Boot['cur']
  info: LogInfo
  qso: Qso
  qtc: Qtc
  spots: { add: StoredSpot[]; del: string[] }
  radio: RadioState
  scope: { nr: number; lo: number; hi: number; data: number[]; src?: string }
  sdr: SdrLine
  sdrState: SdrState
  aprs: { add: AprsStn[]; del: string[] }
  aprsState: AprsState
  line: { id: string; name: string; text: string }
  node: NodeState
  peers: PeerInfo[]
  talk: { from: string; text: string; ts: number; mine?: boolean }
  pass: { from: string; freq: number; mode: string; call: string; x: Record<string, string> }
  stack: { from: string; call: string }
  skeds: Sked[]
  ws: { nr: number; m: WsMsg }
  wwv: Wwv
  rotor: RotorState
  rotorLog: { id: string; line: RotorLine }
  tx: { nr: number; on: boolean; text: string }
  alert: { level: 'info' | 'warn' | 'error'; text: string }
  digi: { nr: number; rx?: string; up?: boolean; tx?: boolean }
  wpm: { nr: number; wpm: number }
  hist: { src: string; n: number }[]
  udcs: Boot['udcs']
  data: { cty?: string; scp?: number }
  score: { ok: boolean; text: string; ts: number }
  foot: { down: boolean }
  /** someone started talking, stop anything the window is playing */
  hush: { nr: number }
  /** a block of voice from another computer, or its end when there is no sound in it */
  mic: { nr: number; d?: string; /** data mode sound */ digi?: boolean }
  tune: { nr: number; freq: number }
  panel: PanelState
  meter: Meter
  seek: SeekState
  update: UpdateState
  /** someone else is using this station */
  host: HostState
  /** our link to a station */
  far: FarState
  /** the remote CW keyer */
  paddle: PaddleState
  /** at is the clock when the key moved, so the tone keeps its length when the window is busy */
  /** out: it goes to a radio */
  padKey: { down: boolean; at: number; wpm?: number; out: boolean }
  padText: string
}
