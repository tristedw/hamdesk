import { Pileup, exText, madeUp, someCall, type Say } from '../core/pileup.ts'
import { keying } from '../core/cwdec.ts'
import { bandOf } from '../core/bands.ts'
import * as au from './audio.ts'
import { cty, get, scpIx, setCfg, toast } from './store.ts'

// Callers only answer on the practice radio, so none of this can reach the air.
let pile: Pileup | null = null, noise: { stop: () => void } | null = null, key = ''
let voices: OscillatorNode[] = [], soon: ReturnType<typeof setTimeout> | undefined

export const ready = (nr: number) => { const s = get(); return s.set.pile.on && s.set.rigs[nr - 1]?.kind === 'sim' && !!s.eng }
export function hush() { clearTimeout(soon); for (const v of voices) { v.onended = null; try { v.stop() } catch { /* done */ } } voices = [] }
export function off() { hush(); noise?.stop(); noise = null; pile = null; key = '' }

function next(nr: number) {
  const s = get(), e = s.eng!, r = s.radios[nr - 1], band = bandOf(r?.freqA ?? 14025000) || '20m', f = typeof e.def.fields === 'function' ? e.def.fields(e.me) : e.def.fields
  for (let n = 0; n < 60; n++) {
    const call = scpIx.calls.length ? scpIx.calls[Math.floor(Math.random() * scpIx.calls.length)] : someCall(), hit = cty.c.lookup(call)
    if (!hit || call === s.set.station.call) continue
    const x = madeUp(f, hit), c = e.check(call, band, 'CW', x)
    if (c.dupe || !c.ok || (!c.points && n < 40)) continue
    return { call, x, ex: exText(x, !e.def.noRst) }
  }
  return null
}
function voice(l: Say[]) {
  const s = get(), c = au.out(s.set.audio.monitorOut), mid = s.set.cw.sidetoneHz
  for (const v of l) {
    const o = c.createOscillator(), g = c.createGain(), top = 0.16 * v.vol
    o.frequency.value = Math.max(150, mid + v.pitch); g.gain.value = 0; o.connect(g).connect(c.destination)
    let t = c.currentTime + 0.05 + v.delay / 1000
    const t0 = t
    for (const k of keying(v.text, v.wpm)) { const e = t + k.on / 1000; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(top, t + 0.004); g.gain.setValueAtTime(top, e - 0.004); g.gain.linearRampToValueAtTime(0, e); t = e + k.off / 1000 }
    o.start(t0); o.stop(t + 0.02); voices.push(o); o.onended = () => { voices = voices.filter(x => x !== o) }
  }
}
function hiss() {
  const s = get(), lv = s.set.pile.noise
  if (noise || !lv) return
  const c = au.out(s.set.audio.monitorOut), b = c.createBuffer(1, c.sampleRate * 4, c.sampleRate), d = b.getChannelData(0)
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
  const n = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain()
  n.buffer = b; n.loop = true; f.type = 'bandpass'; f.frequency.value = s.set.cw.sidetoneHz; f.Q.value = 1.4; g.gain.value = lv / 400
  n.connect(f).connect(g).connect(c.destination); n.start(); noise = { stop: () => n.stop() }
}
/** Our message is out, let them answer. */
export function heard(nr: number, text: string) {
  const s = get(), p = s.set.pile, k = [s.info?.id, p.most, p.slow, p.fast, nr].join()
  if (!pile || k !== key) { key = k; pile = new Pileup({ me: s.set.station.call, most: p.most, slow: p.slow, fast: p.fast, next: () => next(nr) }) }
  hiss(); const l = pile.heard(text)
  soon = setTimeout(() => voice(l), 200)
}
export function logged(nr: number, call: string, x: Record<string, string>) { if (!pile || !ready(nr)) return; const bad = pile.check(call, x); if (bad) toast(bad, 'warn') }
export function toggle() {
  const s = get()
  if (s.set.pile.on) { off(); setCfg(x => { x.pile.on = false }); toast('Practice pileup is off'); return }
  if (s.set.rigs[0].kind !== 'sim') { toast('Pick "Practice radio (no hardware)" in Settings, Radio first', 'warn'); return }
  setCfg(x => { x.pile.on = true }); toast('Send CQ and they will answer. Use a log made for practice.')
}
/** for the tests */
export const state = () => pile
