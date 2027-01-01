import { create } from 'zustand'
import { Link } from './link.ts'
import { Iambic } from '../core/iambic.ts'
import { audio, beep, beepOff, late, openRx, playRx, quietRx, restRx } from './sound.ts'
import { echoMs, readCode, readLink, type Crowd, type Snap, type TurnAsk } from '../core/station.ts'
import type { Meter, PanelState, SeekState } from '../core/control.ts'
import type { RadioState } from '../core/types.ts'
import type { RotorAct } from '../core/rotor.ts'

export type Tab = 'radio' | 'cw' | 'rotor'
/** What this phone remembers. */
export interface Mem { tab: Tab; wpm: number; pitch: number; vol: number; lead: number; swap: boolean; b: boolean; step: number; msgs: string[] | null; spots: Record<string, number>; rotor: string }
const MEM: Mem = { tab: 'radio', wpm: 20, pitch: 600, vol: 60, lead: 250, swap: false, b: true, step: 100, msgs: null, spots: {}, rotor: '' }
const load = <T,>(k: string, or: T): T => { try { const x = JSON.parse(localStorage.getItem(k) ?? 'null'); return x ?? or } catch { return or } }
const keep = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* private window */ } }

export interface S {
  code: { key: string; pass: string } | null
  link: 'wait' | 'on' | 'no'; why: string; ms: number
  call: string; send: boolean; boss: boolean; grid: string
  crowd?: Crowd
  radio: RadioState | null; panel: PanelState | null; meter: Meter | null; seek: boolean
  rotors: Snap['rotors']
  /** the radio is sending, and what */
  tx: boolean; text: string
  /** the paddles and messages go out */
  armed: boolean
  hear: boolean
  toast: { t: string; bad: boolean; n: number } | null
  mem: Mem
}
const first = { link: 'wait' as const, why: '', ms: 0, call: '', send: false, boss: false, grid: '', crowd: undefined, radio: null, panel: null, meter: null, seek: false, rotors: [], tx: false, text: '', armed: false }
export const useS = create<S>(() => ({ ...first, code: null, hear: false, toast: null, mem: { ...MEM, ...load<Partial<Mem>>('hamdesk-phone', {}) } }))
export const get = useS.getState, put = useS.setState
export const setMem = (p: Partial<Mem>) => { const mem = { ...get().mem, ...p }; put({ mem }); keep('hamdesk-phone', mem) }

let link: Link | null = null, n = 0, off: ReturnType<typeof setTimeout> | undefined
export function toast(t: string, bad = false) { if (!t) return; clearTimeout(off); put({ toast: { t, bad, n: ++n } }); off = setTimeout(() => put({ toast: null }), bad ? 5000 : 3000) }
const fail = (e: unknown) => toast((e as Error).message, true)
export const freqOf = (r: RadioState | null) => (!r ? 0 : r.vfo === 'B' ? r.freqB : r.freqA)
/** Somebody else has the radio. */
export const other = (s: S) => { const c = s.crowd; return c && c.op && c.op !== c.me ? c.list.find(x => x.id === c.op) : undefined }
/** Why nothing can be sent right now, or empty. */
export const noSend = (s: S) => s.link !== 'on' ? 'Not connected' : other(s) ? `${other(s)!.name} has control` : !s.send ? 'The station only lets this phone listen. Allow sending on the computer.' : !s.radio?.connected ? 'The radio is not connected' : !/^CW/.test(s.radio.mode) ? `The radio is in ${s.radio.mode}` : ''

// ---- what we set is ahead of what the station says
let hold = 0, real: RadioState | null = null, lateT: ReturnType<typeof setTimeout> | undefined
function gotRadio(r: RadioState) {
  const left = hold - Date.now()
  if (left > 0 && r.connected) { real = r; lateT ??= setTimeout(() => { lateT = undefined; if (real) gotRadio(real) }, left + 5); return }
  real = null; put({ radio: r })
}
const mine = (p: Partial<RadioState>) => { const r = get().radio; if (!r) return; hold = Date.now() + 350 + Math.min(1000, 2 * get().ms); put({ radio: { ...r, ...p } }) }

export function connect(code: { key: string; pass: string }) {
  link?.close(); keep('hamdesk-code', code); put({ ...first, code })
  link = new Link({ url: `${location.origin.replace(/^http/, 'ws')}/phone/ws`, ...code, me: id(), version: 'phone', deaf: () => !get().hear }, {
    state: x => { if (x.s !== 'on') { disarm(); put({ tx: false, text: '', meter: null }) } put({ link: x.s, why: x.why ?? '' }) },
    snap: x => { real = null; hold = 0; put({ call: x.call, send: x.send, boss: !!x.boss, grid: x.grid ?? '', radio: x.radios[0] ?? null, panel: x.panels[0] ?? null, rotors: x.rotors }); if (!x.send) disarm() },
    crowd: crowd => { put({ crowd }); if (crowd && crowd.op !== crowd.me) { disarm(); if (crowd.tx) restRx() } },
    ev: (k, v) => {
      const x = v as { nr?: number; id?: string }
      if (k === 'rotor') put(s => ({ rotors: s.rotors.map(r => (r.c.id === x.id ? { ...r, s: v as typeof r.s } : r)) }))
      if (x?.nr !== 1) return
      if (k === 'radio') gotRadio(v as RadioState)
      else if (k === 'panel') put({ panel: v as PanelState })
      else if (k === 'meter') put({ meter: v as Meter })
      else if (k === 'seek') put({ seek: (v as SeekState).on })
      else if (k === 'tx') { const t = v as { on: boolean; text: string }; put({ tx: t.on, text: t.on ? t.text : '' }); if (t.on) quietRx(600000); else back(get().ms + late + 300) }
    },
    say: (why, bad) => { if (bad) { if (Date.now() - said < 2500) return; said = Date.now() } toast(why, bad) },
    halt: why => { disarm(); put({ tx: false, text: '' }); back(300); toast(why, true) },
    rx: playRx, ms: m => { const o = get().ms || m; const v = Math.round(o + (m - o) * 0.1); if (v !== get().ms) put({ ms: v }) },
  })
}
let said = 0
const back = (ms: number) => quietRx(ms, true)
const id = () => { let x = load('hamdesk-id', ''); if (!x) { x = crypto.randomUUID().replace(/-/g, '').slice(0, 16); keep('hamdesk-id', x) } return x }
export const forget = () => { link?.close(); link = null; localStorage.removeItem('hamdesk-code'); history.replaceState(null, '', location.pathname); put({ ...first, code: null }) }
export const again = () => { const c = get().code; if (c) connect(c) }
/** The line someone pasted: a code from HamDesk, or the link behind the QR. Returns what is wrong with it. */
export function paste(t: string): string {
  const c = readCode(t), l = c ? { key: c.key, pass: c.pass } : readLink(t.includes('#') ? t.slice(t.indexOf('#')).trim() : '')
  if (!l) return 'That is not a code from HamDesk. It starts with hamdesk-'
  if (l.pass.length !== 55) return 'That is the code for your own computers. Make one for this phone: Settings, Remote station, On a phone.'
  const at = c ? c.relay : t.match(/\/\/([^/]+)\/phone/)?.[1]
  if (at && at !== location.host) return `That code belongs to another relay. Open https://${at}/phone for it.`
  connect(l); return ''
}
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
export function start() {
  const l = readLink(location.hash), c = l ?? load<S['code']>('hamdesk-code', null)
  // an iPhone keeps nothing for the home screen but the address, so there the code stays in it
  if (l && !ios) history.replaceState(null, '', location.pathname)
  if (!ios) document.head.append(Object.assign(document.createElement('link'), { rel: 'manifest', href: '/phone/app.webmanifest' }))
  if (c) { if (ios && !l) history.replaceState(null, '', `#${c.key}.${c.pass}`); connect(c) }
  window.addEventListener('hashchange', () => { const x = readLink(location.hash); if (x && x.key !== get().code?.key) connect(x) })
  const watch = () => { if (!document.hidden && get().link === 'on') link?.call('watch', [1]).catch(() => {}) }
  setInterval(watch, 4000)
  let lock: { release: () => Promise<void> } | null = null
  const awake = () => { if (!document.hidden) void (navigator as { wakeLock?: { request: (k: string) => Promise<typeof lock> } }).wakeLock?.request('screen').then(x => { lock = x }).catch(() => {}); else lock = null }
  awake()
  document.addEventListener('visibilitychange', () => { awake(); if (document.hidden) { if (get().armed || get().tx) stop(); disarm() } else { link?.wake(); watch() } })
  window.addEventListener('pagehide', () => { if (get().armed || get().tx) stop() })
}

// ---- control of the radio
export const turn = (q: TurnAsk) => { link?.call('turn', [q]).catch(fail) }
const may = () => { const s = get(), o = other(s); if (s.link !== 'on') { toast('Not connected to the station', true); return false } if (o) { toast(`${o.name} has control. ${s.boss ? 'Take' : 'Ask for'} it at the top.`, true); return false } return true }
/** quick: while the dial still turns, so no line about who has control each time */
export function tune(hz: number) { const r = get().radio; if (!r || !link?.up) return; mine(r.vfo === 'B' ? { freqB: hz } : { freqA: hz }); link.tell('freq', 1, r.vfo, hz) }
export const canTune = () => may()
export function mode(m: string, hz?: number | null) { const r = get().radio; if (!r || !may()) return; mine({ mode: m, ...(hz ? (r.vfo === 'B' ? { freqB: hz } : { freqA: hz }) : {}) }); link!.tell('mode', 1, m, ...(hz ? [{ vfo: r.vfo, hz }] : [])) }
export const ask = (name: string, ...a: unknown[]) => { if (may()) link!.tell(name, 1, ...a) }
export function ctl(c: string, v: number) { const p = get().panel; if (!p || !may()) return; put({ panel: { ...p, vals: { ...p.vals, [c]: v } } }); link!.tell('ctl', 1, c, v) }
export const rotor = (rid: string, a: RotorAct) => { if (a.t === 'stop') { link?.tell('rotorAct', rid, a); return } if (may()) link!.call('rotorAct', [rid, a]).catch(fail) }
export async function hear(on: boolean) {
  if (on) try { await openRx() } catch (e) { toast(`No sound on this phone: ${(e as Error).message}`, true); return }
  put({ hear: on }); link?.call('sound', [on]).catch(() => {}); if (!on) restRx()
}

// ---- sending
export const arm = () => { const why = noSend(get()); if (why) { toast(why, true); return } audio(); put({ armed: true }); link?.tell('speed', 1, get().mem.wpm) }
export function disarm() { keyer.clear(); beepOff(); if (get().armed) put({ armed: false }) }
export function stop() { keyer.clear(); beepOff(); link?.tell('stop', 1) }
export const speed = (wpm: number) => { const w = Math.max(5, Math.min(50, wpm)); setMem({ wpm: w }); keyer.wpm = w; if (get().armed) link?.tell('speed', 1, w) }
export function message(t: string) { const s = get(), x = t.trim().toUpperCase(); if (!x || !s.armed) return; quietRx(600000); link!.call<{ ok: boolean; why?: string }>('cw', [1, x, s.mem.wpm], 0).then(r => { if (!r.ok && r.why) toast(r.why, true) }).catch(fail).finally(() => { if (!get().tx) back(get().ms + late + 300) }) }
export const keyer = new Iambic({
  now: () => performance.now(), after: (ms, f) => { const x = setTimeout(f, ms); return () => clearTimeout(x) },
  el: (e, _at, len) => {
    const s = get(), m = s.mem
    beep(len, m.pitch, m.vol)
    if (!s.armed) return
    // a dit that gets there late is worse than none
    if (!link?.up || link.quiet > 1000) { disarm(); link?.tell('stop', 1); toast('The link hangs, so sending stopped', true); return }
    link.tell('paddle', 1, e, m.lead)
    quietRx(len + echoMs({ far: true, buffer: m.lead, ms: s.ms, late, clean: 0 }))
  },
})
keyer.wpm = get().mem.wpm; keyer.b = get().mem.b
