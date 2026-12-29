import { create } from 'zustand'
import { CwDecoder } from '../core/cw/decoder.ts'
import { Skimmer } from '../core/cw/skimmer.ts'
import { get, toast, useS } from './store.ts'
import * as au from './audio.ts'

export interface Chr { c: string; sure: number }
export interface Other { id: number; tone: number; wpm: number; text: string }
interface Cw { on: boolean; text: Chr[]; now: string; tone: number | null; wpm: number; learning: boolean; hold: number | null; others: Other[]; silent: boolean }
const none = { now: '', tone: null, wpm: 0, learning: true, others: [], silent: false }
// lives outside the panel, so it keeps reading while another layout is up
export const useCw = create<Cw>(() => ({ on: false, text: [], hold: null, ...none }))

const KEEP = 3000, QUIET = 1e-5
let tap: au.Tap | null = null, dec: CwDecoder | null = null, skim: Skimmer | null = null, run = 0
let iv: ReturnType<typeof setInterval> | undefined, got: Chr[] = [], now = '', loud = 0, lanes = new Map<number, Other>(), want = false
export const an = () => tap

export function cwOthers(on: boolean) { want = on; if (!on) { skim = null; lanes.clear() } else if (dec && tap && !skim) skim = new Skimmer(tap.sr) }

function feed(b: Float32Array) {
  if (!dec) return
  for (const x of b) if (x > QUIET || x < -QUIET) { loud = Date.now(); break }
  dec.process(b)
  if (!skim) return
  skim.process(b, dec)
  const seen = new Set<number>()
  for (const l of skim.take()) { seen.add(l.id); lanes.set(l.id, { id: l.id, tone: l.tone, wpm: l.wpm, text: ((lanes.get(l.id)?.text ?? '') + l.text).slice(-60) }) }
  for (const k of lanes.keys()) if (!seen.has(k)) lanes.delete(k)
}

export function cwStop() { run++; clearInterval(iv); tap?.close(); tap = null; dec = null; skim = null; lanes.clear(); got = []; now = ''; useCw.setState({ ...none, on: false }) }

export function cwStart() {
  cwStop()
  const me = run, a = get().set.audio
  useCw.setState({ on: true })
  au.tap(a.cwIn === 'off' ? '' : a.cwIn, 12000, a.cwChannel === 'left' ? 1 : a.cwChannel === 'right' ? 2 : 0, b => { if (me === run) feed(b) }).then(t => {
    if (me !== run) return t.close()
    tap = t; loud = Date.now()
    dec = new CwDecoder(t.sr, { onText: (s, sure) => { for (const c of s.startsWith('<') ? [s] : s) got.push({ c, sure }) }, onPending: w => { now = w } })
    dec.setTone(useCw.getState().hold)
    if (want) skim = new Skimmer(t.sr)
    iv = setInterval(() => {
      if (!dec) return
      const s = dec.stats, add = got
      got = []
      useCw.setState(o => ({ text: add.length ? [...o.text, ...add].slice(-KEEP) : o.text, now, tone: s.tone, wpm: Math.round(s.wpm), learning: s.acquiring, others: [...lanes.values()].filter(l => l.text.trim()).sort((x, y) => x.tone - y.tone), silent: Date.now() - loud > 3000 }))
    }, 100)
  }).catch(e => { if (me !== run) return; cwStop(); toast(`Could not listen: ${(e as Error).message}`, 'error') })
}
// someone else is using this station, so leave the processor to them
useS.subscribe((s, o) => { if (s.host.guest && !o.host.guest && useCw.getState().on) cwStop() })
// a different input picked while listening
useS.subscribe((s, o) => { const a = s.set?.audio, b = o.set?.audio; if (useCw.getState().on && a && b && (a.cwIn !== b.cwIn || a.cwChannel !== b.cwChannel)) cwStart() })

/** Stay on one pitch, or null to follow the strongest station. Lands on the nearest signal, so a rough click is fine. */
export function cwHold(hz: number | null) {
  if (hz !== null) { const at = hz, p = (dec?.peaks ?? []).filter(x => Math.abs(x.hz - at) < 60).sort((x, y) => Math.abs(x.hz - at) - Math.abs(y.hz - at))[0]; if (p) hz = p.hz }
  now = ''; got.push({ c: ' ', sure: 1 })
  dec?.setTone(hz)
  useCw.setState({ hold: hz, now: '' })
}
export const cwPeaks = () => dec?.peaks ?? []
export const cwClear = () => useCw.setState({ text: [] })
export const cwText = () => useCw.getState().text.map(x => x.c).join('')
