import { fft } from './fft.ts'
import { band, bandOf } from './bands.ts'
import type { IfOff } from './iftap.ts'

// A software radio next to the real one, for the waterfall.
export type SdrKind = 'sdrplay' | 'rtlsdr' | 'airspyhf' | 'hackrf' | 'soapy' | 'sdrconnect' | 'rtltcp' | 'spyserver'
/** Plugged into this computer, in the order they are tried. */
export const USB_KINDS: SdrKind[] = ['sdrplay', 'rtlsdr', 'airspyhf', 'hackrf', 'soapy']
export const SDR_NAMES: Record<SdrKind, string> = { sdrplay: 'SDRplay', rtlsdr: 'RTL-SDR', airspyhf: 'Airspy HF+', hackrf: 'HackRF', soapy: 'SoapySDR', sdrconnect: 'SDRconnect', rtltcp: 'rtl_tcp', spyserver: 'SpyServer' }
export const NET_PORT: Partial<Record<SdrKind, number>> = { sdrconnect: 5454, rtltcp: 1234, spyserver: 5555 }

export interface SdrCfg {
  /** auto takes the first one that is there */
  kind: 'auto' | SdrKind
  id: string
  /** for the ones on the network */
  host: string; port: number
  antenna: string
  /** folder with the library of the SDR, when it is somewhere unusual */
  dir: string
  /** most Hz to take in at once */
  wide: number
  ppm: number
  /** converter in front of the SDR: what it adds, in Hz */
  shift: number
  /** if: the SDR hangs on the IF output of the radio */
  tap: 'antenna' | 'if'
  ifHz: number
  flip: boolean
  off: IfOff
  /** someone said, or HamDesk found out, how it is hooked up */
  known: boolean
}
export const sdrCfg = (): SdrCfg => ({ kind: 'auto', id: '', host: '127.0.0.1', port: 0, antenna: '', dir: '', wide: 2e6, ppm: 0, shift: 0, tap: 'antenna', ifHz: 0, flip: false, off: { U: 0, L: 0, C: 0, O: 0 }, known: false })
/** What the panel wants to see. span 0 is the whole band, gain -1 is automatic. */
export interface SdrView { nr: number; span: number; gain: number; fps: number }
export interface SdrFound { kind: SdrKind; id: string; name: string }
export interface SdrState { s: 'off' | 'look' | 'on' | 'no'; name?: string; why?: string; over?: boolean; /** widest view it can give */ most?: number; antennas?: string[]; found: SdrFound[]; /** hangs on the IF of the radio */ tap?: boolean; /** nobody said yet how it is hooked up */ ask?: boolean; /** moving the dial to find that out */ hook?: boolean }
export const NOSDR: SdrState = { s: 'off', found: [] }
/** One line of the waterfall. d is base64, a byte for each step from lo to hi. */
export interface SdrLine { nr: number; lo: number; hi: number; d: string }

export const BINS = 800
export const LONG = 65536
/** How long a transform has to be so the view is still sharp. */
export const fftFor = (rate: number, span: number) => Math.min(LONG, Math.max(1024, 2 ** Math.ceil(Math.log2((rate / span) * BINS))))

/** What to show around the dial. Stays put until the dial gets near the edge, so the waterfall does not jump about. */
export function windowFor(dial: number, span: number, most: number, was?: { lo: number; hi: number }, steady = true): { lo: number; hi: number } {
  const b = span ? undefined : band(bandOf(dial))
  if (b && b.hi - b.lo <= most) { const p = Math.min((most - (b.hi - b.lo)) / 2, (b.hi - b.lo) * 0.02); return { lo: b.lo - p, hi: b.hi + p } }
  const w = Math.min(span || most, most), m = w * 0.1
  if (steady && was && Math.abs(was.hi - was.lo - w) < 1 && dial >= was.lo + m && dial <= was.hi - m) return was
  return { lo: dial - w / 2, hi: dial + w / 2 }
}
/** The same on an IF. The SDR sees as far as reach to both sides of the dial. */
export function windowIf(dial: number, span: number, reach: number, was?: { lo: number; hi: number }): { lo: number; hi: number } {
  const w = windowFor(dial, span, 2 * reach, was)
  if (w.lo >= dial - reach && w.hi <= dial + reach) return w
  const h = Math.min(reach, (w.hi - w.lo) / 2)
  return { lo: dial - h, hi: dial + h }
}
/** Where to tune the SDR for that. Off to the side when there is room, most SDRs have a false signal in their middle. */
export function centerFor(w: { lo: number; hi: number }, usable: number): number {
  const span = w.hi - w.lo, mid = (w.lo + w.hi) / 2
  return Math.round(span <= usable * 0.45 ? mid + span / 2 + usable * 0.02 : mid)
}

const wins = new Map<number, Float32Array>()
function win(n: number) {
  let w = wins.get(n)
  if (!w) { w = new Float32Array(n); for (let k = 0; k < n; k++) { const a = (2 * Math.PI * k) / (n - 1); w[k] = 0.42 - 0.5 * Math.cos(a) + 0.08 * Math.cos(2 * a) } wins.set(n, w) }
  return w
}
/** Turns bursts into lines and keeps the noise at one height, whatever the gain does. */
export class Lines {
  private floor?: number
  reset() { this.floor = undefined }
  /** iq: I and Q in turn. from and to are Hz from the middle, from can be the higher one when the band is upside down. */
  push(iq: Float32Array, rate: number, len: number, from: number, to: number, bins = BINS): Uint8Array | null {
    const n = Math.floor(iq.length / 2 / len)
    if (!n) return null
    const w = win(len), sum = new Float32Array(len), re = new Float32Array(len), im = new Float32Array(len)
    for (let b = 0; b < n; b++) {
      // most SDRs have a false signal in the middle, take just that out
      let mr = 0, mi = 0, all = 0
      const at = b * len * 2
      for (let k = 0; k < len; k++) { mr += iq[at + 2 * k] * w[k]; mi += iq[at + 2 * k + 1] * w[k]; all += w[k] }
      mr /= all; mi /= all
      for (let k = 0; k < len; k++) { re[k] = (iq[at + 2 * k] - mr) * w[k]; im[k] = (iq[at + 2 * k + 1] - mi) * w[k] }
      fft(re, im)
      for (let k = 0; k < len; k++) sum[k] += re[k] * re[k] + im[k] * im[k]
    }
    const hz = rate / len, db = new Float32Array(bins), step = (to - from) / bins
    for (let x = 0; x < bins; x++) {
      const a = (from + x * step) / hz, z = (from + (x + 1) * step) / hz, p = Math.round(Math.min(a, z)), q = Math.max(p + 1, Math.round(Math.max(a, z)))
      let top = 0, seen = false
      for (let k = p; k < q; k++) if (k >= -len / 2 && k < len / 2) { seen = true; const v = sum[k < 0 ? k + len : k]; if (v > top) top = v }
      db[x] = seen ? 10 * Math.log10(top / n / len + 1e-15) : NaN
    }
    const s = db.filter(v => v === v).sort()
    if (!s.length) return null
    const q = s[s.length >> 2]
    this.floor = this.floor === undefined || Math.abs(q - this.floor) > 6 ? q : this.floor + (q - this.floor) * 0.3
    const o = new Uint8Array(bins)
    for (let x = 0; x < bins; x++) o[x] = db[x] === db[x] ? Math.max(0, Math.min(255, Math.round(30 + (db[x] - this.floor) * 2))) : 0
    return o
  }
}

// ---- why there is no picture
const MAKERS: [RegExp, SdrKind, string][] = [
  [/^1df7:/, 'sdrplay', 'SDRplay'], [/^0bda:28(32|38)$/, 'rtlsdr', 'RTL-SDR'], [/^03eb:800c$/, 'airspyhf', 'Airspy HF+'], [/^1d50:(6089|604b|cc15)$/, 'hackrf', 'HackRF'],
  [/^1d50:60a1$/, 'soapy', 'Airspy'], [/^0403:601f$|^1d50:6108$/, 'soapy', 'LimeSDR'], [/^2cf0:/, 'soapy', 'BladeRF'], [/^0456:b673$/, 'soapy', 'Pluto'], [/^2500:|^3923:/, 'soapy', 'USRP'],
]
/** SDRs among the USB devices, by maker and product number. */
export function usbSdrs(ids: string[]): { kind: SdrKind; name: string }[] {
  const o: { kind: SdrKind; name: string }[] = []
  for (const id of ids) { const m = MAKERS.find(x => x[0].test(id.toLowerCase())); if (m && !o.some(x => x.name === m[2])) o.push({ kind: m[1], name: m[2] }) }
  return o
}
const PROGRAMS: [RegExp, string][] = [
  [/^sdruno/i, 'SDRuno'], [/^sdrconnect/i, 'SDRconnect'], [/^hdsdr/i, 'HDSDR'], [/^sdrsharp/i, 'SDR#'], [/^sdr(pp|\+\+)/i, 'SDR++'], [/^sparksdr/i, 'SparkSDR'], [/^cubicsdr/i, 'CubicSDR'], [/^sdrangel/i, 'SDRangel'], [/^gqrx/i, 'Gqrx'], [/^sdr-?console|^sdr console/i, 'SDR Console'],
  [/^rtl_tcp/i, 'rtl_tcp'], [/^rsp_?tcp/i, 'RSP TCP Server'], [/^spyserver/i, 'SpyServer'], [/^openwebrx/i, 'OpenWebRX'], [/^dump1090|^readsb/i, 'the ADS-B decoder'], [/^linrad/i, 'Linrad'], [/^cwsl_/i, 'CWSL'], [/^cwskimmer|^skimsrv/i, 'CW Skimmer'], [/^sdrtrunk/i, 'SDRTrunk'],
]
export const sdrPrograms = (l: string[]) => [...new Set(l.flatMap(p => { const f = p.split(/[\\/]/).pop()!, m = PROGRAMS.find(x => x[0].test(f)); return m ? [m[1]] : [] }))]
export interface Look { usb: { kind: SdrKind; name: string }[]; /** kind and code of what went wrong */ errs: { kind: SdrKind; code: string; text: string }[]; programs: string[]; platform: string }
const GET: Record<string, string> = {
  sdrplay: 'Install the SDRplay API from sdrplay.com, then press Look again', rtlsdr: 'Its library is missing. Pick the folder that has rtlsdr.dll in the SDR settings, any RTL-SDR program comes with it', airspyhf: 'Its library is missing. Pick the folder that has airspyhf.dll in the SDR settings, SDR# and SDR++ come with it',
  hackrf: 'Its library is missing. Pick the folder that has hackrf.dll in the SDR settings', soapy: 'It needs SoapySDR with the plugin for it. On Windows that is in PothosSDR or radioconda',
}
const lib = (kind: SdrKind, platform: string) => (platform === 'win32' ? GET[kind] : GET[kind].replace(/rtlsdr\.dll/, 'librtlsdr').replace(/airspyhf\.dll/, 'libairspyhf').replace(/hackrf\.dll/, 'libhackrf').replace(/\. On Windows.*/, ''))
const holds = (l: string[]) => (l.length ? `${l.join(' and ')} is open and probably has it. Close ${l.length > 1 ? 'them' : 'it'}, then press Look again` : '')
/** One plain sentence or two about what to do. */
export function sdrWhy(kind: SdrKind, code: string, text: string, x: Pick<Look, 'programs' | 'platform'>): string {
  const n = SDR_NAMES[kind], h = holds(x.programs)
  if (code === 'nolib') return `${n}: ${lib(kind, x.platform)}.`
  if (code === 'oldlib') return `The ${n} library on that computer does not fit${/[\d.]+$/.test(text) ? `, it is version ${text.match(/[\d.]+$/)![0]}` : ''}. Install the newest one.`
  if (code === 'noservice') return `The SDRplay service does not answer. ${x.platform === 'win32' ? 'Restart "SDRplay API Service" in Windows Services, or restart that computer' : 'Restart the SDRplay service, or that computer'}.`
  if (code === 'driver') return `The RTL-SDR has the wrong USB driver. Run Zadig once and give it WinUSB.`
  if (code === 'busy' || code === 'none') return h ? `${h}.` : code === 'busy' ? `${n} is there but another program has it. Close that program, then press Look again.` : `No ${n} found. Check its USB cable, then press Look again.`
  if (code === 'lost') return `${n} stopped sending. Check its USB cable. HamDesk keeps trying.`
  return `${n} did not start${text ? `: ${text}` : ''}.`
}
/** Nothing usable was found, so say what is closest to working. */
export function noneWhy(x: Look): string {
  for (const u of x.usb) {
    const e = x.errs.find(e => e.kind === u.kind)
    if (e) return `${u.name} is plugged in. ${sdrWhy(u.kind, e.code, e.text, x)}`
    return `${u.name} is plugged in, but ${x.programs.length ? `another program seems to have it. ${holds(x.programs)}.` : u.kind === 'soapy' ? `${lib('soapy', x.platform).replace(/^It/, 'it')}.` : 'it does not answer. Unplug it, plug it back in and press Look again.'}`
  }
  const h = holds(x.programs)
  return h ? `No free SDR found. ${h}.` : 'No SDR found. Plug one into the radio computer and press Look again. One on the network goes in the SDR settings.'
}
