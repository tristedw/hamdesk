import type { KeyerCfg, RigCfg, RotorCfg, Settings } from './settings.ts'
import type { PanelState } from './control.ts'
import type { RotorLine, RotorState } from './rotor.ts'
import type { RadioState } from './types.ts'

// A radio at another computer. The station has the hardware, the other end has everything else.
export const PROTO = 1
/** Stands for the station wherever a sound device is picked. */
export const STATION = 'station'
/** first byte of a sound block: from the radio, or to it */
export const RX = 1, TX = 2

/** What the station tells about itself when someone connects. */
export interface Snap {
  call: string; send: boolean; so: Settings['so']
  /** who the station belongs to, for a new copy at the other end */
  me?: Settings['station']
  /** the other end is the owner's own computer, not a friend */
  owner?: boolean
  /** the owner's own phone: it may take the radio, but never sees codes */
  boss?: boolean
  /** where the station is, for the map on the owner's phone */
  grid?: string
  /** everyone with a code, for the owner only */
  pals?: { id: string; name: string }[]
  /** a shorter way here, for next time */
  relay?: { at: string; pass: string }
  rigs: { name: string; model: string; on: boolean }[]
  radios: RadioState[]; panels: PanelState[]
  rotors: { c: RotorCfg; s: RotorState; lines: RotorLine[] }[]
}
/** Everyone at the station right now. op is the one who operates, 0 when nobody does. Numbers are only for this visit. */
export interface Crowd {
  me: number; op: number
  /** the radio is sending */
  tx: boolean
  /** the one operating did nothing for a while and is about to lose the radio */
  soon: boolean
  list: { id: number; name: string; /** the owner's own computer */ owner: boolean; /** would like to operate */ asks: boolean }[]
}
export type TurnAsk = { do: 'ask' | 'cancel' | 'take' | 'free' | 'stay' } | { do: 'give' | 'no'; id: number }
export interface FarState { crowd?: Crowd; s: 'off' | 'wait' | 'on' | 'no'; why?: string; ms?: number; call?: string; send?: boolean; by?: 'direct' | 'relay'; owner?: boolean; /** friend who is on right now, so we did not push in */ busy?: string }
export interface HostState { on: boolean; up: boolean; /** who operates from away */ guest: string; /** who only listens in */ also?: string[]; since: number; why?: string; /** id of the friend who is on */ pal?: string; relay?: { s: 'wait' | 'on' | 'no'; why?: string; /** it is from before friends */ old?: boolean; /** it is from before listening in */ solo?: boolean; /** it has the phone page */ page?: boolean } }
/** A friend with a code of their own. */
export interface Pal { id: string; name: string; key: string; may: 'off' | 'listen' | 'send'; /** a phone of the owner, not a friend */ phone?: boolean }
export interface PalList { list: { id: string; name: string; may: Pal['may']; phone?: boolean; on: boolean; /** listening in */ here?: boolean; /** last time here */ seen?: number }[]; relay: boolean; old: boolean; solo?: boolean; /** the relay has the phone page */ page?: boolean; /** minutes without doing anything until the radio is free again, 0 is never */ idle?: number; send: boolean; code?: string; /** opens the phone page with its code in it */ link?: string }
export type PalAsk = { do: 'list' } | { do: 'add'; name: string } | { do: 'phone'; name: string } | { do: 'may'; id: string; may: Pal['may'] } | { do: 'code' | 'drop'; id: string } | { do: 'idle'; min: number }

export const makeCode = (port: number, key: string, relay = '', pass = '') => `hamdesk-${port}-${key}${relay && pass ? `@${relay}/${pass}` : ''}`
/** The phone page on a relay. What comes after the # stays on the phone, no server gets to see it. */
export const makeLink = (relay: string, key: string, pass: string) => `${/^(127\.|localhost\b)/.test(relay) ? 'http' : 'https'}://${relay}/phone#${key}.${pass}`
export function readLink(hash: string): { key: string; pass: string } | null { const m = hash.match(/^#?([\w-]{16,64})\.([\w-]{20,80})$/); return m && { key: m[1], pass: m[2] } }
/** The line a relay prints when it is set up: address/pass. */
export function readRelay(t: string): { at: string; pass: string } | null { const m = t.trim().match(/^(?:\w+:\/\/)?([a-zA-Z\d.-]+(?::\d+)?)\/([\w-]{20,80})$/); return m && { at: m[1].toLowerCase(), pass: m[2] } }
export function readCode(t: string): { port: number; key: string; relay: string; pass: string } | null {
  const m = t.trim().match(/^hamdesk-(\d{4,5})-([\w-]{16,64})(?:@([a-z\d.:-]+)\/([\w-]{20,80}))?$/)
  return m && +m[1] > 1023 && +m[1] < 65536 ? { port: +m[1], key: m[2], relay: m[3] ?? '', pass: m[4] ?? '' } : null
}

/** What gets swapped out while the station's gear is in use, kept so it can come back. */
export interface Kept { so: Settings['so']; rigs: Settings['rigs']; keyers: Settings['keyers']; ptt: Settings['ptt']; rotors: RotorCfg[]; audio: Pick<Settings['audio'], 'voiceOut' | 'digiOut' | 'digiIn' | 'recIn' | 'cwIn'>; noise: { on: boolean; in: string; inName: string } }

const farRig = (c: RigCfg, name = 'Station radio', model = ''): RigCfg => ({ ...c, kind: 'station', name, model })
/** Point the radio, keyer, rotor and sound at the station. */
export function useFar(s: Settings) {
  if (s.far.on) return
  const a = s.audio, n = s.noise
  s.far.was = structuredClone({ so: s.so, rigs: s.rigs, keyers: s.keyers, ptt: s.ptt, rotors: s.rotors, audio: { voiceOut: a.voiceOut, digiOut: a.digiOut, digiIn: a.digiIn, recIn: a.recIn, cwIn: a.cwIn }, noise: { on: n.on, in: n.in, inName: n.inName } })
  s.far.on = true; s.host.on = false; s.remoteMic.on = false
  if (s.so === 'SO2R') s.so = 'SO1V'
  s.rigs = [farRig(s.rigs[0]), { ...s.rigs[1], kind: 'none' }]
  s.keyers = s.keyers.map(k => ({ ...k, kind: 'station' })) as [KeyerCfg, KeyerCfg]
  s.ptt = ['cat', 'cat']; s.rotors = []
  a.voiceOut = [STATION, STATION]; a.digiOut = [STATION, STATION]; a.digiIn = [STATION, STATION]; a.recIn = STATION; a.cwIn = STATION
  n.on = true; n.in = STATION; n.inName = ''
}
/** Back to what this computer had before. */
export function dropFar(s: Settings) {
  if (!s.far.on) return
  const w = s.far.was
  s.far.on = false; delete s.far.was
  if (!w) return
  Object.assign(s, { so: w.so, rigs: w.rigs, keyers: w.keyers, ptt: w.ptt, rotors: w.rotors })
  Object.assign(s.audio, w.audio); Object.assign(s.noise, w.noise)
}
/** Takes over names and rotors from the station. True when something changed. */
export function fitFar(s: Settings, x: Snap): boolean {
  const was = JSON.stringify([s.so, s.rigs, s.rotors, s.station, s.setupDone, s.far.relay, s.far.pass]), two = x.so === 'SO2R' && x.rigs.length > 1
  s.so = two ? 'SO2R' : s.so === 'SO2R' ? 'SO1V' : s.so
  s.rigs = [0, 1].map(i => { const r = x.rigs[i]; return i === 0 || two ? farRig(s.rigs[i], r?.name || 'Station radio', r?.model ?? '') : { ...s.rigs[i], kind: 'none' } }) as [RigCfg, RigCfg]
  // a copy that was never set up takes the call and the rest from the station
  if (!s.station.call && x.me?.call) { s.station = { ...s.station, ...x.me }; s.setupDone = true }
  // bands and names changed here stay
  s.rotors = x.rotors.map(r => { const o = s.rotors.find(y => y.id === r.c.id && y.far); return { ...r.c, far: true, ...(o ? { name: o.name, bands: o.bands } : {}) } })
  if (x.relay) { s.far.relay = x.relay.at; s.far.pass = x.relay.pass }
  return JSON.stringify([s.so, s.rigs, s.rotors, s.station, s.setupDone, s.far.relay, s.far.pass]) !== was
}

/** One dit or dah from a paddle. gap is the silence before it in ms, long gaps are cut short. */
export interface El { dah: boolean; gap: number; wpm: number }
export const PADDLE_KEYS = ['F16', 'F17', 'F18', 'F19']
/**
 * Reads what the paddle keyer types: F17 held around a or b and two base 36 digits for the gap in 10 ms,
 * F18 held around the speed, F16 held around settings for the station script.
 */
export class PaddleKeys {
  private held = ''
  private buf = ''
  /** the last gaps that could be inside a letter, in ms */
  private gaps: number[] = []
  /** The keyer types its speed only when it changed, so start from the last one known. */
  constructor(private out: (e: El) => void, public wpm = 28, private told: (wpm: number) => void = () => {}) {}
  /** True when the key belongs to the paddle and must go no further. */
  key(code: string, key: string, down: boolean): boolean {
    if (PADDLE_KEYS.includes(code)) {
      if (down) { if (this.held !== code) { this.held = code; this.buf = '' } }
      else if (this.held === code) this.end()
      return true
    }
    if (!this.held) return false
    if (down && key.length === 1) this.buf += key.toLowerCase()
    return true
  }
  private end() {
    const k = this.held, b = this.buf
    this.held = ''; this.buf = ''
    if (k === 'F18') { const n = parseInt(b, 10); if (n >= 5 && n <= 60) { this.gaps = []; this.at(n) } }
    if (k === 'F17' && /^[ab][0-9a-z]{2}$/.test(b)) { const gap = parseInt(b.slice(1), 36) * 10; this.check(gap); this.out({ dah: b[0] === 'b', gap, wpm: this.wpm }) }
  }
  private at(n: number) { if (n !== this.wpm) this.told(this.wpm = n) }
  /** The speed was typed into another window, or before we started. Inside a letter the gap is always one dit, which gives it away. */
  private check(gap: number) {
    const dit = 1200 / this.wpm
    if (gap < 20 || gap > 250) { this.gaps = []; return }
    this.gaps = [...this.gaps.slice(-2), gap]
    const lo = Math.min(...this.gaps), to = (ms: number) => this.at(Math.min(60, Math.max(5, Math.round(1200 / ms))))
    // never shorter than a dit, so this one is faster
    if (gap < dit * 0.8 - 5) { this.gaps = [gap]; to(gap) }
    // a hand does not make three long ones the same
    else if (this.gaps.length > 2 && lo > dit * 1.2 + 5 && Math.max(...this.gaps) - lo <= 10) to(lo)
  }
  clear() { this.held = ''; this.buf = '' }
}
/** When to play each element, in ms. Starts late by lead, so uneven arrival is not heard. */
export class Fist {
  private end = -Infinity
  constructor(public lead: number) {}
  next(now: number, e: El): { at: number; len: number } {
    const dit = 1200 / e.wpm, len = dit * (e.dah ? 3 : 1)
    let at = this.end + e.gap
    // a long pause, or far behind: start over. We hear of an element when it ends, and a dah after a dit ends two dits later
    if (at < now || at > now + this.lead * 2 + 1500) at = now + this.lead + dit * 3 - len
    this.end = at + len
    return { at, len }
  }
  reset() { this.end = -Infinity }
}

/**
 * How long after the last key up our own sending can still be heard coming back, in ms: the paddle delay and a dah, there and back,
 * the sound blocks at the station, and what waits here to be played and cleaned. Without a station only the last part.
 */
export const echoMs = (o: { far: boolean; buffer: number; ms: number; late: number; clean: number; dah?: number }) => Math.min(4000, Math.round((o.far ? o.buffer + (o.dah ?? 0) + o.ms + 60 + o.late : 40) + o.clean + 120))

/** Keyer settings: command letter on its serial port, and the range it takes. */
export const BOX = {
  W: [5, 50], M: [0, 100], I: [0, 1], D: [0, 20], X: [0, 1], B: [0, 1], P: [300, 1200], K: [0, 1], Y: [0, 1], L: [12, 40], G: [30, 100],
  A: [0, 1], C: [5, 100], Z: [0, 1], O: [33, 126], N: [0, 15],
} as const
export type BoxKey = keyof typeof BOX
export type BoxVals = Partial<Record<BoxKey, number>>
/** Settings of the keying script at the station. The keyer types them there, nothing comes back. */
export interface ScriptSet { mode: 'r' | 'w' | 'l'; buffer: number; delay: number; lead: number; hang: number }
export const SCRIPT: ScriptSet = { mode: 'r', buffer: 300, delay: 20, lead: 30, hang: 900 }
export const SCRIPT_RANGE = { buffer: [100, 1500], delay: [4, 40], lead: [0, 200], hang: [100, 3000] } as const
export interface PaddleState { s: 'off' | 'wait' | 'on'; why?: string; v: BoxVals; fw: number; /** bytes waiting to be typed to the script */ wait: number; /** its paddle comes to HamDesk instead of being typed */ takes: boolean; port?: string; /** its old web page runs on this computer */ old?: boolean }

/** Splits what the keyer sends: reports in a frame, key down and up, and the letters it reads. */
export class BoxReader {
  private f: string | null = null
  constructor(private to: { report: (v: BoxVals, fw: number, wait: number) => void; wait: (n: number) => void; key: (down: boolean) => void; text: (c: string) => void }) {}
  feed(d: Uint8Array) {
    for (const b of d) {
      if (b === 0x1e) this.f = ''
      else if (this.f !== null) { if (b === 0x1f) { this.frame(this.f); this.f = null } else if (this.f.length < 200) this.f += String.fromCharCode(b); else this.f = null }
      else if (b === 1 || b === 2) this.to.key(b === 1)
      else if (b >= 32 && b < 127) this.to.text(String.fromCharCode(b))
    }
  }
  private frame(t: string) {
    if (/^J\d+$/.test(t)) return this.to.wait(+t.slice(1))
    const v: BoxVals = {}; let fw = 0, wait = 0
    for (const x of t.trim().split(/\s+/)) { const n = +x.slice(1), k = x[0]; if (!/^[A-Z]\d+$/.test(x)) continue; if (k === 'V') fw = n; else if (k === 'J') wait = n; else if (k in BOX) v[k as BoxKey] = n }
    if (fw && v.W) this.to.report(v, fw, wait)
  }
}
/** Turns key down and up into dits and dahs with the pause before each. */
export class Strokes {
  private down = 0
  private up = 0
  constructor(private out: (e: El) => void) {}
  key(down: boolean, now: number, wpm: number) {
    if (down) { this.down = now; return }
    if (!this.down) return
    const dit = 1200 / wpm, gap = this.up ? this.down - this.up : 12950
    this.out({ dah: now - this.down > dit * 2, gap: Math.round(Math.abs(gap - dit) < dit * 0.3 ? dit : Math.min(12950, gap)), wpm })
    this.down = 0; this.up = now
  }
  clear() { this.down = 0 }
}
