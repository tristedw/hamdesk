import { sdrCfg, type SdrCfg } from './sdr.ts'
import { aprsCfg, type AprsCfg } from './aprs.ts'
import type { ModeGroup, Station } from './types.ts'
import type { MsgSet } from './messages.ts'
import type { SpotFilter } from './spots.ts'
import { defaultFilter } from './spots.ts'
import type { CutStyle } from './call.ts'
import type { RotorKind } from './rotor.ts'
import type { BandPlan } from './bands.ts'
import type { AutoSet } from './autoband.ts'
import { noiseDefaults, type NoiseSet } from './noise/route.ts'
import { SCRIPT, type Kept, type Pal, type ScriptSet } from './station.ts'

export interface PortCfg { path: string; baud: number; data?: 5 | 7 | 8; parity?: 'none' | 'even' | 'odd'; stop?: 1 | 1.5 | 2; dtr?: 'on' | 'off' | 'cw' | 'ptt'; rts?: 'on' | 'off' | 'cw' | 'ptt' | 'handshake'; hupcl?: boolean }
export type RigKind = 'none' | 'sim' | 'icom' | 'kenwood' | 'elecraft' | 'yaesu' | 'yaesu5' | 'yaesuold' | 'tentec' | 'alinco' | 'flex' | 'tci' | 'hamlib' | 'station'
export interface RigCfg {
  kind: RigKind
  model: string
  name: string
  port: PortCfg
  host: string
  tcpPort: number
  civ: number
  poll: number
  scope: boolean
  /** voice comes from the computer, so sideband uses the radio's data mode and its data jack */
  voiceData: boolean
  /** transverter offset in Hz added to the dial */
  offset: number
  filterWide: string
  filterNarrow: string
}
export type KeyerKind = 'none' | 'winkeyer' | 'cat' | 'line' | 'cwdaemon' | 'lpt' | 'station'
export interface KeyerCfg {
  kind: KeyerKind; port: PortCfg; line: 'DTR' | 'RTS'; pttLine: 'none' | 'DTR' | 'RTS'; host: string; tcpPort: number; out: 1 | 2
  lead: number; tail: number; weight: number; paddle: 'iambicA' | 'iambicB' | 'ultimatic' | 'bug'; swap: boolean; autospace: boolean; sidetone: number; potMin: number; potRange: number; usePot: boolean; comp: number; firstExt: number
}
/** key: the PTT line on the CW port */
export type PttKind = 'none' | 'cat' | 'DTR' | 'RTS' | 'lpt' | 'key'
/** port is a hex address on Windows and a device on Linux */
export interface LptCfg { on: boolean; port: string; dll: string; foot: boolean }
export interface ClusterCfg { id: string; name: string; host: string; port: number; login: string; init: string; on: boolean; keepalive: number }
export interface RotorCfg { id: string; name: string; kind: RotorKind; /** name from the list in rotor.ts */ model?: string; bands: string[]; host: string; tcpPort: number; port: PortCfg; /** the port is on a serial to network box */ net?: boolean; offset: number; /** it is at the station we are connected to */ far?: boolean }
export interface Antenna { code: number; name: string; bands: string[]; rotor: string; /** degrees it covers, empty for all round */ from?: number; to?: number; both?: boolean }
export interface FskCfg { kind: 'afsk' | 'line' | 'txd' | 'winkeyer' | 'tinyfsk'; port: PortCfg; line: 'DTR' | 'RTS'; ptt: 'none' | 'DTR' | 'RTS'; keyPin: boolean }
export interface KeyMacro { keys: string; label: string; text: string }
export interface UdpTarget { radio: string; contact: string; score: string; spots: string; lookup: string; app: string; on: boolean }
export interface CmdButton { label: string; text: string }

export interface Look {
  theme: 'light' | 'dark' | 'night' | 'auto'; scale: number; density: 'cozy' | 'compact' | 'roomy'; colors: Record<string, string>; clock: 'utc' | 'both'
  contrast: 'normal' | 'high'
  /** spot colors that stay apart for people who mix up red and green, or blue and yellow */
  vision: 'usual' | 'redgreen' | 'blueyellow'
  accent: string
  /** taller buttons and boxes, for fingers and shaky hands */
  big: boolean
  bold: boolean
  still: boolean
  /** no shading, so a remote desktop has less to send */
  plain: boolean
  dial: 'auto' | 'full' | 'slim' | 'off'
  fkeys: 'all' | 'six' | 'off'
  top: string[]
  side: 'left' | 'right' | 'off'
  screens: string[]
  /** screens someone made, by name: the picture on the button, and if the tuning dial is the slim one */
  own: Record<string, { icon: string; slim: boolean }>
}
export interface Access { speak: boolean; check: boolean; logged: boolean; freq: boolean; notes: boolean; voice: string; rate: number; vol: number; phonetic: boolean; flash: boolean }

export interface Settings {
  setupDone: boolean
  station: Station
  op: string
  so: 'SO1V' | 'SO2V' | 'SO2R'
  rigs: [RigCfg, RigCfg]
  keyers: [KeyerCfg, KeyerCfg]
  ptt: [PttKind, PttKind]
  otrsp: { on: boolean; mk: boolean; port: PortCfg }
  lpt: LptCfg
  /** pretend callers on the practice radio. noise 0 to 100 */
  pile: { on: boolean; most: number; slow: number; fast: number; noise: number }
  /** hold a key to talk. key is a browser key code, limit is in seconds */
  talk: { key: string; way: 'hold' | 'toggle'; anywhere: boolean; limit: number }
  /** voice from a page on another computer */
  remoteMic: { on: boolean; port: number; key: string }
  /** let another computer run the radio here. send: it may also transmit. in: where the radio's sound comes in */
  host: { on: boolean; port: number; key: string; send: boolean; in: string; /** where both ends meet, and what lets them in */ relay: string; pass: string; pals: Pal[]; /** minutes without doing anything until someone else may have the radio, 0 is never */ idle: number }
  /** the radio is at another computer. mic is here, buffer is for a paddle in ms */
  far: { on: boolean; host: string; port: number; key: string; relay: string; pass: string; mic: string; gain: number; ready: boolean; /** bring my voice to one level */ even: boolean; buffer: number; was?: Kept }
  /** the remote CW keyer on USB. No path: found by itself. use: its paddle keys the radio through here, practice: only the tone, sync: it follows our speed, pitch: 0 is the same as the keyer */
  paddle: { on: boolean; path: string; use: boolean; practice: boolean; sync: boolean; tone: boolean; vol: number; pitch: number; /** radio sound while sending: off, turned down to low percent, or as it is. Back this many ms after */ quiet: 'mute' | 'down' | 'no'; low: number; back: number; /** do that for CW messages and voice over the link too */ msgs: boolean; voice: boolean; script: ScriptSet; /** the left and right arrow keys as a paddle, swap: dah on the left */ arrows: { on: boolean; practice: boolean; wpm: number; sync: boolean; b: boolean; swap: boolean } }
  footswitch: { action: 'none' | 'enter' | 'ptt' | 'swap' | 'typing' | 'f1' | 'f2' | 'f3' | 'f4' | 'f11' | 'f12' | 'esc'; radio: 1 | 2 }
  messages: Record<ModeGroup, MsgSet>
  opMessages: Record<string, Record<ModeGroup, MsgSet>>
  perOpMessages: boolean
  varied: [string[], string[]]
  cw: { wpm: number; step: number; step2: number; cut: CutStyle; leadingZeros: number; sidetone: boolean; sidetoneHz: number; cqRepeat: number; stopOnType: boolean }
  esm: { on: boolean; fixCall: boolean; partials: boolean; workDupes: boolean; spOnce: boolean; autosend: number; spaceSends: boolean }
  so2r: { dueling: number; focusOther: boolean; tail: number; stereo: boolean; lockout: 'last' | 'first' }
  audio: { voiceOut: [string, string]; pan: boolean; monitorOut: string; recIn: string; digiIn: [string, string]; digiOut: [string, string]; level: number; cwIn: string; cwChannel: 'mono' | 'left' | 'right'; cwPitch: number; announce: Record<'dupe' | 'error' | 'mult' | 'mult2' | 'split', { on: boolean; text: string }>; piper: string; piperModel: string; recordQsos: boolean; wavDir: string }
  digi: { engine: 'builtin' | 'fldigi' | 'mmtty'; mmtty: [string, string]; mark: number; shift: number; baud: number; reverse: boolean; fldigiHost: string; fldigiPort: number; squelch: number; afc: boolean; usos: boolean; fsk: [FskCfg, FskCfg]; dataMode: 'USB' | 'LSB' | 'RTTY' }
  wsjt: { on: boolean; port: [number, number]; group: string; path: string; rigctl: boolean; rigctlPort: [number, number]; highlight: boolean }
  clusters: ClusterCfg[]
  filter: SpotFilter
  spotComment: string
  autoSpotSp: boolean
  favorites: string[]
  clusterButtons: CmdButton[]
  bandmapButtons: CmdButton[]
  skimmerPort: number
  udp: UdpTarget
  udpIn: boolean
  /** names for typed calls, from the callbooks */
  lookup: { on: boolean }
  /** all: also pass on what other HamDesk computers log */
  bridge: { on: boolean; port: number; send: string; all: boolean }
  score: { on: boolean; urls: string; user: string; pass: string; minutes: number }
  net: { on: boolean; name: string; key: string; port: number; peers: string; block: 'none' | 'band' | 'bandmode' | 'any'; role: 'run' | 'mult' | 'run2'; shareSpots: boolean }
  rotors: RotorCfg[]
  /** a software radio for the waterfall */
  sdr: SdrCfg
  /** stations around ours, from the APRS network */
  aprs: AprsCfg
  /** lets other programs turn our rotors over udp, and tells them the heading */
  rotorShare: { on: boolean; port: number; send: string }
  aim: { presets: { name: string; deg: number }[]; beam: number }
  antennas: Antenna[]
  autoAntenna: boolean
  tune: { ssbStep: number; cwStep: number; pgStep: number; ssbTol: number; cwTol: number; wipeOnQsy: boolean; autoRun: boolean; resetRx: boolean; modeFrom: 'radio' | 'plan' | 'contest' | 'always'; always: string; topAfterLog: boolean; spotMode: boolean; snap: boolean; modeGo: boolean }
  plan: BandPlan
  /** mode and filter by the part of the band */
  auto: AutoSet
  log: { warnZone: boolean; showQ: boolean; keepSerial: boolean; clearExchOnCall: boolean; historyOn: boolean; confirmDelete: boolean; mouseTune: boolean; markUnknown: boolean; skipNonMults: boolean }
  keys: Record<string, string>
  macros: KeyMacro[]
  /** small choices inside panels */
  view: Record<string, unknown>
  /** mults to expect, by contest, for the short list */
  expected: Record<string, string[]>
  look: Look
  access: Access
  layouts: Record<string, unknown>
  ctyDate: string
  scpDate: string
  backupDir: string
  update: { auto: boolean; /** restart for it too, when nobody needs the app */ restart: boolean }
  noise: NoiseSet
}

const port = (baud = 38400): PortCfg => ({ path: '', baud, data: 8, parity: 'none', stop: 1, dtr: 'off', rts: 'off' })
export const rigCfg = (nr: number): RigCfg => ({ kind: 'none', model: '', name: nr === 1 ? 'Radio 1' : 'Radio 2', port: port(), host: '127.0.0.1', tcpPort: nr === 1 ? 4532 : 4533, civ: 0x94, poll: 200, scope: true, voiceData: false, offset: 0, filterWide: '', filterNarrow: '' })
export const fskCfg = (): FskCfg => ({ kind: 'afsk', port: port(9600), line: 'RTS', ptt: 'none', keyPin: false })
export const keyerCfg = (nr: 1 | 2): KeyerCfg => ({ kind: 'none', port: port(1200), line: 'DTR', pttLine: 'none', host: '127.0.0.1', tcpPort: 6789, out: nr, lead: 30, tail: 20, weight: 50, paddle: 'iambicB', swap: false, autospace: false, sidetone: 600, potMin: 15, potRange: 30, usePot: false, comp: 0, firstExt: 0 })

export const lookNow = (): Look => ({ theme: 'auto', scale: 1, density: 'cozy', colors: {}, clock: 'utc', contrast: 'normal', vision: 'usual', accent: '', big: false, bold: false, still: false, plain: false, dial: 'auto', fkeys: 'all', top: ['points', 'contacts', 'mults', 'hour'], side: 'left', screens: ['Contester', 'Radio', 'Listen', 'Digital', 'Rotor'], own: {} })

export function defaults(msgs: Record<ModeGroup, MsgSet>): Settings {
  return {
    setupDone: false,
    station: { call: '', name: '', address: '', city: '', state: '', zip: '', country: '', grid: '', cqz: 0, ituz: 0, section: '', county: '', club: '', email: '', licenseYear: '', power: '100', age: '', rig: '', antenna: '' },
    op: '', so: 'SO1V', rigs: [rigCfg(1), rigCfg(2)], keyers: [keyerCfg(1), keyerCfg(2)], ptt: ['cat', 'cat'], otrsp: { on: false, mk: false, port: port(9600) }, lpt: { on: false, port: '', dll: '', foot: false }, pile: { on: false, most: 4, slow: 22, fast: 32, noise: 40 }, talk: { key: '', way: 'hold', anywhere: true, limit: 120 }, remoteMic: { on: false, port: 8453, key: '' }, host: { on: false, port: 8454, key: '', send: false, in: '', relay: '', pass: '', pals: [], idle: 10 }, far: { on: false, host: '127.0.0.1', port: 8454, key: '', relay: '', pass: '', mic: '', gain: 1, ready: true, even: true, buffer: 250 }, paddle: { on: false, path: '', use: true, practice: false, sync: false, tone: true, vol: 40, pitch: 0, quiet: 'mute', low: 15, back: 300, msgs: true, voice: false, script: { ...SCRIPT }, arrows: { on: false, practice: true, wpm: 28, sync: false, b: true, swap: false } }, footswitch: { action: 'none', radio: 1 },
    messages: msgs, opMessages: {}, perOpMessages: false, varied: [['tu', 'r', 'ee'], ['73', 'gl', 'tnx']],
    cw: { wpm: 28, step: 2, step2: 1, cut: 'TN', leadingZeros: 1, sidetone: false, sidetoneHz: 600, cqRepeat: 2.0, stopOnType: true },
    esm: { on: false, fixCall: true, partials: true, workDupes: true, spOnce: false, autosend: 0, spaceSends: false },
    so2r: { dueling: 100, focusOther: false, tail: 0, stereo: false, lockout: 'last' },
    audio: { voiceOut: ['', ''], pan: false, monitorOut: '', recIn: '', digiIn: ['', ''], digiOut: ['', ''], level: 0.7, cwIn: 'off', cwChannel: 'mono', cwPitch: 600, announce: { dupe: { on: false, text: 'dupe' }, error: { on: false, text: '?' }, mult: { on: false, text: 'm' }, mult2: { on: false, text: 'mm' }, split: { on: false, text: 'split' } }, piper: '', piperModel: '', recordQsos: false, wavDir: '' },
    digi: { engine: 'builtin', mmtty: ['', ''], mark: 2125, shift: 170, baud: 45.45, reverse: false, fldigiHost: '127.0.0.1', fldigiPort: 7362, squelch: 0.35, afc: true, usos: true, fsk: [fskCfg(), fskCfg()], dataMode: 'USB' },
    wsjt: { on: false, port: [2237, 2239], group: '', path: '', rigctl: true, rigctlPort: [4542, 4543], highlight: true },
    clusters: [
      { id: 've7cc', name: 'VE7CC', host: 'dxc.ve7cc.net', port: 23, login: '', init: '', on: false, keepalive: 0 },
      { id: 'w3lpl', name: 'W3LPL', host: 'w3lpl.net', port: 7373, login: '', init: '', on: false, keepalive: 0 },
      { id: 'rbn', name: 'RBN CW and RTTY', host: 'telnet.reversebeacon.net', port: 7000, login: '', init: '', on: false, keepalive: 0 },
      { id: 'rbnd', name: 'RBN FT8 and FT4', host: 'telnet.reversebeacon.net', port: 7001, login: '', init: '', on: false, keepalive: 0 },
    ],
    filter: { ...defaultFilter }, spotComment: '', autoSpotSp: false, favorites: [],
    clusterButtons: [{ label: 'Last 30', text: 'SH/DX 30' }, { label: 'WWV', text: 'SH/WWV' }, { label: 'Users', text: 'SH/U' }, { label: 'Sun', text: 'SH/SUN' }, { label: 'Bye', text: 'BYE' }],
    bandmapButtons: [{ label: 'CQ', text: '{F1}' }, { label: 'My call', text: '{F4}' }, { label: 'Again', text: '{F8}' }, { label: 'Clear RIT', text: '{CLEARRIT}' }],
    skimmerPort: 0,
    udp: { on: false, radio: '127.0.0.1:12060', contact: '127.0.0.1:12060', score: '', spots: '', lookup: '', app: '127.0.0.1:12060' }, udpIn: true, lookup: { on: true }, bridge: { on: false, port: 12060, send: '', all: false },
    score: { on: false, urls: 'https://contestonlinescore.com/post/', user: '', pass: '', minutes: 2 },
    net: { on: false, name: '', key: '', port: 12070, peers: '', block: 'none', role: 'run', shareSpots: true },
    sdr: sdrCfg(), aprs: aprsCfg(), rotors: [], rotorShare: { on: false, port: 12040, send: '127.0.0.1:13010' }, aim: { presets: [], beam: 60 }, antennas: [], autoAntenna: false,
    tune: { ssbStep: 100, cwStep: 20, pgStep: 1000, ssbTol: 500, cwTol: 300, wipeOnQsy: true, autoRun: true, resetRx: true, modeFrom: 'radio', always: 'CW', topAfterLog: false, spotMode: false, snap: true, modeGo: true }, plan: {}, auto: { on: false, cw: 'normal', ph: 'normal', dg: 'wide' },
    log: { warnZone: true, showQ: true, keepSerial: true, clearExchOnCall: true, historyOn: true, confirmDelete: true, mouseTune: true, markUnknown: true, skipNonMults: false },
    keys: {}, macros: [], view: {}, expected: {}, look: lookNow(), access: { speak: false, check: true, logged: true, freq: true, notes: true, voice: '', rate: 1.2, vol: 1, phonetic: false, flash: false }, layouts: {}, ctyDate: '', scpDate: '', backupDir: '', update: { auto: true, restart: true },
    noise: noiseDefaults(),
  }
}

/** Fills in anything a saved settings file is missing. */
export function merge<T>(base: T, over: unknown): T {
  if (over === undefined || over === null) return base
  if (Array.isArray(base)) return (Array.isArray(over) ? over.map((v, i) => (base[i] && typeof base[i] === 'object' && !Array.isArray(base[i]) && i < base.length && base.length === 2 ? merge(base[i], v) : v)) : base) as T
  if (typeof base === 'object' && base && typeof over === 'object') {
    const o = { ...(base as object), ...(over as object) } as Record<string, unknown>
    for (const [k, v] of Object.entries(base as object)) o[k] = merge(v, (over as Record<string, unknown>)[k])
    return o as T
  }
  return (typeof over === typeof base ? over : base) as T
}

/** Keys that make sense to hold down while talking, with the Windows key number. */
export const TALK_KEYS: [string, string, number][] = [
  ['AltRight', 'Right Alt', 0xa5], ['ControlRight', 'Right Ctrl', 0xa3], ['ShiftRight', 'Right Shift', 0xa1], ['ContextMenu', 'Menu key', 0x5d], ['ScrollLock', 'Scroll Lock', 0x91], ['Backquote', 'Key left of 1', 0xc0],
  ['Numpad0', 'Numpad 0', 0x60], ...Array.from({ length: 12 }, (_, n): [string, string, number] => [`F${n + 13}`, `F${n + 13}`, 0x7c + n]),
]

export interface RigModel { name: string; kind: RigKind; baud?: number; civ?: number; stop?: 1 | 2; x?: string }
const ic = (name: string, hex: string, baud = 19200): RigModel => ({ name: 'Icom ' + name, kind: 'icom', civ: parseInt(hex, 16), baud })
const many = (pfx: string, kind: RigKind, names: string, baud: number, x?: string, stop?: 1 | 2): RigModel[] => names.split('|').map(n => ({ name: `${pfx} ${n}`, kind, baud, x, stop }))
export const RIGS: RigModel[] = [
  ...many('Elecraft', 'elecraft', 'K4|K3|K3S|KX3|KX2|K2', 38400),
  ...[['IC-705', 'A4', 115200], ['IC-7300', '94', 115200], ['IC-7300MK2', 'B6', 115200], ['IC-7610', '98', 115200], ['IC-7760', 'B2', 115200], ['IC-9700', 'A2', 115200], ['IC-7100', '88'], ['IC-7200', '76'], ['IC-7400', '66'], ['IC-7410', '80'], ['IC-7600', '7A'], ['IC-7700', '74'], ['IC-7800', '6A'], ['IC-7850', '8E'], ['IC-7851', '8E'], ['IC-9100', '7C'], ['IC-7000', '70'], ['IC-703', '68'], ['IC-706', '48', 9600], ['IC-706MKII', '4E', 9600], ['IC-706MKIIG', '58'], ['IC-718', '5E'], ['IC-725', '28', 1200], ['IC-728', '38', 1200], ['IC-729', '3A', 1200], ['IC-735', '04', 1200], ['IC-736', '40', 9600], ['IC-737', '3C', 9600], ['IC-738', '44', 9600], ['IC-746', '56'], ['IC-746PRO', '66'], ['IC-751A', '1C', 1200], ['IC-756', '50'], ['IC-756PRO', '5C'], ['IC-756PROII', '64'], ['IC-756PROIII', '6E'], ['IC-761', '1E', 1200], ['IC-765', '2C', 1200], ['IC-775DSP', '46', 9600], ['IC-781', '26', 1200], ['IC-821H', '4C', 9600], ['IC-910H', '60'], ['IC-271', '20', 1200], ['IC-275', '10', 1200], ['IC-375', '12', 1200], ['IC-471', '22', 1200], ['IC-475', '14', 1200], ['IC-575', '16', 1200], ['IC-707', '3E', 1200], ['IC-726', '30', 1200], ['IC-820H', '42', 9600], ['IC-905', 'AC', 115200], ['IC-970', '2E', 9600], ['IC-1271', '24', 1200], ['IC-1275', '18', 1200]].map(a => ic(a[0] as string, a[1] as string, a[2] as number | undefined)),
  ...many('Kenwood', 'kenwood', 'TS-890|TS-990', 115200, '890'), ...many('Kenwood', 'kenwood', 'TS-590SG', 115200, '590'), ...many('Kenwood', 'kenwood', 'TS-590S', 115200, '590s'), ...many('Kenwood', 'kenwood', 'TS-480|TS-2000|TS-870', 57600), ...many('Kenwood', 'kenwood', 'TS-570', 9600), ...many('Kenwood', 'kenwood', 'TS-850|TS-950SDX|TS-690|TS-450', 4800, 'old', 2), ...many('Kenwood', 'kenwood', 'TS-940|TS-790|TS-50', 4800, 'sp', 2), ...many('Kenwood', 'kenwood', 'TS-440|TS-140|TS-680|TS-711|TS-811', 4800, 'fn', 2),
  ...many('Yaesu', 'yaesu', 'FTDX101|FTDX10|FTX-1', 38400, 'st'), ...many('Yaesu', 'yaesu', 'FT-710', 38400, 'st1'), ...many('Yaesu', 'yaesu', 'FT-991|FT-991A|FT-891', 38400, '9'), ...many('Yaesu', 'yaesu', 'FTDX3000|FTDX1200|FTDX5000|FTDX9000|FT-2000|FT-950', 38400, '8'), ...many('Yaesu', 'yaesu', 'FT-450D|FT-450', 38400, '450', 2),
  ...many('Yaesu', 'yaesu5', 'FT-817|FT-818|FT-857|FT-897', 38400, undefined, 2), ...many('Yaesu', 'yaesu5', 'FT-847', 57600, '847', 2), ...many('Yaesu', 'yaesu5', 'FT-736R', 4800, '736', 2),
  ...([['FT-1000MP', '1000MP'], ['FT-1000MP Mark-V', '1000MP'], ['FT-1000D', '1000D'], ['FT-990', '990'], ['FT-990 (firmware before 1.3)', '990a'], ['FT-920', '920'], ['FT-900', '890'], ['FT-890', '890'], ['FT-840', '890'], ['FT-600', '600'], ['FT-100', '100'], ['FT-747GX', '747'], ['FT-80C', '747'], ['FT-757GXII', '757'], ['FT-757GX', '757a'], ['FT-767GX', '767'], ['FT-980', '980']] as const).flatMap(a => many('Yaesu', 'yaesuold', a[0], 4800, a[1], 2)),
  ...many('Ten-Tec', 'tentec', 'Jupiter', 57600), ...many('Ten-Tec', 'tentec', 'Argonaut V', 1200, 'argo'), ...many('Ten-Tec', 'tentec', 'Omni VII', 57600, 'omni7'), ...many('Ten-Tec', 'tentec', 'Orion|Orion II|Eagle|Argonaut VI', 57600, 'orion'), { name: 'Ten-Tec Omni VI', kind: 'icom', civ: 4, baud: 19200, x: 'old' },
  ...many('Alinco', 'alinco', 'DX-77|DX-70', 9600, undefined, 2),
  { name: 'FlexRadio 6000 / 8000 (network)', kind: 'flex' }, { name: 'FlexRadio SmartCAT / PowerSDR', kind: 'kenwood', baud: 38400 }, { name: 'Expert SDR / SunSDR (TCI)', kind: 'tci' }, { name: 'Thetis / PowerSDR (Kenwood CAT)', kind: 'kenwood', baud: 57600 },
  { name: 'Xiegu G90', kind: 'icom', civ: 0x70, baud: 19200, x: 'old' }, { name: 'Xiegu X6100 / X5105', kind: 'icom', civ: 0x70, baud: 19200, x: 'old' }, { name: 'Xiegu X6200', kind: 'icom', civ: 0xa4, baud: 19200, x: 'old' }, { name: 'Xiegu X108G', kind: 'icom', civ: 0x70, baud: 19200, x: 'old' },
  { name: 'QRP Labs QMX / QDX', kind: 'kenwood', baud: 38400, x: 'qrp' }, { name: '(tr)uSDX', kind: 'kenwood', baud: 38400, x: 'qrp' },
  { name: 'Any other radio through Hamlib rigctld', kind: 'hamlib' }, { name: 'Practice radio (no hardware)', kind: 'sim' },
]
