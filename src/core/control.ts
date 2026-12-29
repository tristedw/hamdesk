// What a radio lets us turn from the computer. The server fills this in, the panel draws it.
export type CtlGroup = 'rx' | 'filter' | 'tx' | 'cw' | 'fm' | 'dial'
export interface Ctl {
  id: string; l: string; g: CtlGroup
  /** sw on or off, lvl a slider, pick a few choices, do a button, lamp only shows */
  k: 'sw' | 'lvl' | 'pick' | 'do' | 'lamp'
  min?: number; max?: number; step?: number
  unit?: string
  /** shown value is the raw one times this */
  mul?: number
  /** raw range spread evenly by octave between these two */
  log?: [number, number]
  opts?: [number, string][]
  /** puts out power */
  tx?: boolean
  hint?: string
  /** slider that belongs to this switch */
  of?: string
}
export interface PanelState { nr: number; spec: Ctl[]; vals: Record<string, number>; mem: boolean; menu: boolean }
/** s is dB over S9, po watts, alc and swr as the meter shows them */
export interface Meter { nr: number; s?: number; po?: number; alc?: number; swr?: number }

export function show(c: Ctl, v: number): string {
  if (c.opts) return c.opts.find(o => o[0] === v)?.[1] ?? String(v)
  if (c.unit === '%') return Math.round(((v - (c.min ?? 0)) / ((c.max ?? 255) - (c.min ?? 0))) * 100) + '%'
  if (c.log) { const f = c.log[0] * (c.log[1] / c.log[0]) ** ((v - c.min!) / (c.max! - c.min!)); return Math.round(f / 10) * 10 + ' Hz' }
  const x = v * (c.mul ?? 1)
  return (c.min! < 0 && x > 0 ? '+' : '') + x + (c.unit ? ' ' + c.unit : '')
}
export const sUnits = (db: number) => (db >= 3 ? `S9+${Math.round(db / 5) * 5 || 5}` : `S${Math.max(0, Math.min(9, Math.round(9 + db / 6)))}`)
export const line = (t: [number, number][], x: number) => { if (x <= t[0][0]) return t[0][1]; for (let i = 1; i < t.length; i++) if (x <= t[i][0]) return t[i - 1][1] + ((x - t[i - 1][0]) / (t[i][0] - t[i - 1][0])) * (t[i][1] - t[i - 1][1]); return t.at(-1)![1] }

export const TONES = [67, 69.3, 71.9, 74.4, 77, 79.7, 82.5, 85.4, 88.5, 91.5, 94.8, 97.4, 100, 103.5, 107.2, 110.9, 114.8, 118.8, 123, 127.3, 131.8, 136.5, 141.3, 146.2, 151.4, 156.7, 159.8, 162.2, 165.5, 167.9, 171.3, 173.8, 177.3, 179.9, 183.5, 186.2, 189.9, 192.8, 196.6, 199.5, 203.5, 206.5, 210.7, 218.1, 225.7, 229.1, 233.6, 241.8, 250.3, 254.1]

// ---- memories
export interface MemCh { n: number; freq: number; rit: number; ritOn: boolean; mode: string; ct: number; tone: number; shift: number }
export const PMS: Record<number, string> = { 501: 'P1 low', 502: 'P1 high', 503: 'P2 low', 504: 'P2 high' }
const HEAD = 'Channel,Frequency kHz,Mode,Name,Tone mode,Tone Hz,Shift'
const CT = ['off', 'tone squelch', 'tone'], SH = ['simplex', '+', '-']
const cell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
export const memCsv = (l: MemCh[], names: Record<string, string>) => [HEAD, ...l.map(m => [m.n, (m.freq / 1000).toFixed(2), m.mode, cell(names[m.n] ?? ''), CT[m.ct] ?? 'off', TONES[m.tone] ?? '', SH[m.shift] ?? 'simplex'].join(','))].join('\r\n') + '\r\n'
export function csvMem(t: string): { mems: MemCh[]; names: Record<string, string>; bad: number } {
  const mems: MemCh[] = [], names: Record<string, string> = {}
  let bad = 0
  for (const r of t.split(/\r?\n/).slice(1)) {
    if (!r.trim()) continue
    const c = [...r.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map(m => m[1].replace(/^"|"$/g, '').replace(/""/g, '"').trim())
    const n = +c[0], freq = Math.round(+c[1] * 1000), mode = (c[2] ?? '').toUpperCase()
    if (!(n >= 1 && n <= 504) || !(freq >= 30000 && freq <= 56e6) || !(mode in MEM_MODE)) { bad++; continue }
    mems.push({ n, freq, mode, rit: 0, ritOn: false, ct: Math.max(0, CT.indexOf(c[4])), tone: Math.max(0, TONES.indexOf(+c[5])), shift: Math.max(0, SH.indexOf(c[6])) })
    if (c[3]) names[n] = c[3]
  }
  return { mems, names, bad }
}
export const MEM_MODE: Record<string, string> = { LSB: '1', USB: '2', CW: '3', FM: '4', AM: '5', RTTY: '6', CWR: '7', 'DATA-L': '8', RTTYR: '9', 'FM-N': 'B', 'DATA-U': 'C' }

// ---- FT-450 and FT-450D menu
export interface MenuItem { n: number; g: string; l: string; opts?: [string, string][]; min?: number; max?: number; step?: number; mul?: number; unit?: string; sign?: boolean; zero?: string; /** why it can only be read */ ro?: string }
const P = (n: number, g: string, l: string, o: string, from = 0, x: Partial<MenuItem> = {}): MenuItem => ({ n, g, l, opts: o.split('|').map((v, i) => [String(i + from), v]), ...x })
const N = (n: number, g: string, l: string, min: number, max: number, unit = '', x: Partial<MenuItem> = {}): MenuItem => ({ n, g, l, min, max, step: 1, unit, ...x })
const OO = 'Off|On', NR = 'Normal|Reverse', CAT = 'Change this on the radio itself, or Hamdesk loses the connection'
const LINK = { zero: '' }
const KEYS = 'Monitor|Not used|Play voice|Beacon 1|Beacon 2|Beacon 3|Quick split|CW spot|Squelch open|SWR test|Listen on TX|Show voltage|Speak all|Voice 1 listen|Voice 1 record|Voice 1 send|Voice 2 listen|Voice 2 record|Voice 2 send|Down|Fast|Up|DSP|IPO and attenuator|Noise blanker|AGC|Mode down|Mode up|DSP select|Keyer|Clarifier|Band down|Band up|A=B|A/B|Lock|Tune|Speak frequency|Memory write|VFO or memory|Home|Recall quick|VOX|Store quick|Step|Split|PMS|Scan|Menu|Dimmer|Meter'
export const MENU450: MenuItem[] = [
  P(1, 'General', 'Extended menu', OO), P(2, 'General', 'Dial tunes AM and FM', OO), N(3, 'General', 'Turn off by itself after', 0, 12, 'h', { zero: 'Never' }), P(6, 'General', 'Beep tone', '440 Hz|880 Hz|1760 Hz'), N(7, 'General', 'Beep level', 0, 201, '', LINK),
  P(8, 'CAT', 'CAT RTS', OO, 0, { ro: CAT }), P(9, 'CAT', 'CAT time out', '10 ms|100 ms|1000 ms|3000 ms', 0, { ro: CAT }), P(10, 'CAT', 'CAT speed', '4800|9600|19200|38400|Data', 1, { ro: CAT }),
  P(11, 'General', 'Clarifier knob', 'Main dial|Select knob'), P(12, 'General', 'Clock shift', OO), N(13, 'General', 'Display contrast', 1, 24), P(29, 'General', 'Dial step', '1 Hz|10 Hz|20 Hz|100 Hz|200 Hz'), P(31, 'General', 'Emergency channel', OO), P(32, 'General', 'Key hold time', '0.5 s|1.0 s|1.5 s|2.0 s'), P(33, 'General', 'Lock covers', 'Dial|Panel|Everything'), P(45, 'General', 'Meter peak hold', OO), N(47, 'General', 'Quick split offset', -20, 20, 'kHz', { sign: true }), N(55, 'General', 'Scan goes on after', 0, 10, 's', { zero: 'When clear' }), P(56, 'General', 'Select knob does', 'CW sidetone|CW speed|100 kHz steps|1 MHz steps|Mic gain|Power'), P(58, 'General', 'SQL/RF knob', 'Squelch|RF gain'), P(59, 'General', 'Beep after sending', OO),
  N(4, 'CW', 'Beacon repeats after', 0, 255, 's', { zero: 'Off' }), P(14, 'CW', 'CW key works on SSB', OO), P(15, 'CW', 'CW carrier side', 'USB|LSB|Auto'), N(16, 'CW', 'Break-in delay', 0, 3000, 'ms', { step: 10, zero: 'Full' }), P(17, 'CW', 'Paddle', NR), P(18, 'CW', 'QSK time', '15 ms|20 ms|25 ms|30 ms'), P(19, 'CW', 'Keyer paddle', 'Key jack|Mic buttons'), P(20, 'CW', 'Pitch', '400 Hz|400 Hz (1)|400 Hz (2)|500 Hz (3)|500 Hz|600 Hz (5)|600 Hz|700 Hz (7)|700 Hz|800 Hz (9)|800 Hz'), N(21, 'CW', 'Keyer speed', 4, 60, 'wpm'), N(22, 'CW', 'Sidetone level', 0, 201, '', LINK), P(23, 'CW', 'CW training', 'Numbers|Letters|Both'), N(24, 'CW', 'Dash weight', 25, 45, ': 1', { mul: 0.1 }),
  N(25, 'Data', 'Data display offset', -300, 300, 'Hz', { sign: true, mul: 10 }), P(26, 'Data', 'Data mode', 'RTTY|User LSB|User USB'), N(30, 'Data', 'Data VOX', 0, 100, '', { zero: 'Off' }), P(51, 'Data', 'RTTY shift', '170 Hz|200 Hz|425 Hz|850 Hz', 1), P(52, 'Data', 'RTTY tone', '1275 Hz|2125 Hz', 1), P(53, 'Data', 'RTTY receive', NR), P(54, 'Data', 'RTTY send', NR),
  P(34, 'Memory', 'Tune off a memory', OO), P(35, 'Memory', 'Memory groups', OO), P(36, 'Memory', 'Show names', OO),
  N(37, 'Transmit', 'Mic equalizer', 0, 9), P(38, 'Transmit', 'Mic gain', 'Low|Normal|High'), N(48, 'Transmit', 'Power', 5, 100, 'W'), N(61, 'Transmit', 'Transmit time limit', 0, 20, 'min', { zero: 'Off' }), P(62, 'Transmit', 'Tuner', 'ATAS|External|Internal|Internal and ATAS|F-TRANS'), N(63, 'Transmit', 'VOX delay', 1, 30, 'ms', { mul: 100 }), N(64, 'Transmit', 'VOX gain', 1, 255),
  P(49, 'FM', 'Repeater shift', 'Simplex|Plus|Minus'), N(50, 'FM', 'Repeater offset', 0, 999, 'MHz', { mul: 0.1 }), P(57, 'FM', 'Tone', 'Off|Send|Send and squelch'), { n: 60, g: 'FM', l: 'Tone frequency', opts: TONES.map((t, i) => [String(i), `${t.toFixed(1)} Hz`]) },
  P(39, 'Buttons', 'Mic buttons scan', OO), P(42, 'Buttons', 'Mic DWN button', KEYS, 1), P(43, 'Buttons', 'Mic FST button', KEYS, 1), P(44, 'Buttons', 'Mic UP button', KEYS, 1), P(46, 'Buttons', 'C.S button', KEYS, 1),
]
/** The radio says how many digits an item has, so a new value is cut to the same length. */
export const menuVal = (raw: string) => String(parseInt(raw, 10))
export const menuRaw = (v: number, like: string) => { const s = /^[+-]/.test(like); return (s ? (v < 0 ? '-' : '+') : '') + String(Math.abs(v)).padStart(like.length - (s ? 1 : 0), '0') }

// ---- looking for signals
export interface SeekOpt {
  dir: 1 | -1; lo: number; hi: number; step: number
  /** ms to let the meter settle on each step */
  dwell: number
  /** dB over the noise that counts as a signal */
  over: number
  /** seconds to stay on a signal, 0 stays for good */
  stay: number
  /** go once over the range and come back */
  sweep: boolean
  /** set AGC to fast meanwhile, or the meter hangs on */
  fast: boolean
  /** frequencies to pass over */
  skip: number[]
}
export interface SeekState { nr: number; on: boolean; sweep: boolean; lo: number; hi: number; /** new points only */ pts: [number, number][]; fresh?: boolean; floor: number; found?: number; why?: string }

/** Noise level from the readings so far. Most of a band is empty, so it sits in the lower part. */
export function noise(l: number[]) { if (!l.length) return -54; const s = [...l].sort((a, b) => a - b); return s[Math.floor((s.length - 1) * 0.35)] }
export interface Peak { f: number; db: number }
/** Runs of points over the noise, each one a signal. */
export function peaks(pts: [number, number][], over: number, floor = noise(pts.map(p => p[1]))): Peak[] {
  const out: Peak[] = [], s = [...pts].sort((a, b) => a[0] - b[0])
  let run: [number, number][] = []
  const end = () => { if (run.length) { const db = Math.max(...run.map(p => p[1])), top = run.filter(p => p[1] > db - 3); out.push({ f: Math.round(top.reduce((a, p) => a + p[0], 0) / top.length), db }); run = [] } }
  for (const p of s) if (p[1] >= floor + over) run.push(p); else end()
  end()
  return out
}
export const wide = (mode: string) => (mode === 'CW' || mode === 'CWR' ? 500 : /RTTY/.test(mode) ? 500 : mode === 'AM' ? 6000 : mode === 'FM' ? 10000 : 2700)
export const seekStep = (mode: string) => (mode === 'CW' || mode === 'CWR' || /RTTY/.test(mode) ? 200 : mode === 'AM' || mode === 'FM' ? 5000 : 500)
