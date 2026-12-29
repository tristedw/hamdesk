import { get, useS } from './store.ts'
import { on } from './rpc.ts'
import { out } from './audio.ts'

/** Key marks of the last seconds, for the tape. */
export const marks: { a: number; b: number }[] = []
/** Letters the keyer read, with their time, for the tape. */
export const read: { t: number; c: string }[] = []
let o: { osc: OscillatorNode; g: GainNode; c: AudioContext } | null = null

function tone(down: boolean) {
  const s = get(), p = s.set.paddle
  if (down && p.tone && p.vol > 0) {
    const c = out(s.set.audio.monitorOut)
    if (o?.c !== c) { shut(); const osc = c.createOscillator(), g = c.createGain(); g.gain.value = 0; osc.connect(g).connect(c.destination); osc.start(); o = { osc, g, c } }
    o.osc.frequency.setValueAtTime(p.pitch || (s.paddle.v.P ?? 600), c.currentTime)
    o.g.gain.cancelScheduledValues(c.currentTime); o.g.gain.setTargetAtTime((p.vol / 100) ** 2 * 0.6, c.currentTime, 0.002)
  } else if (o) { o.g.gain.cancelScheduledValues(o.c.currentTime); o.g.gain.setTargetAtTime(0, o.c.currentTime, 0.002) }
}
/** A short tone to set the volume by. It never leaves this computer. */
export function beep() { tone(true); setTimeout(() => tone(false), 600) }
function shut() { try { o?.osc.stop() } catch { /* not started */ } o?.g.disconnect(); o = null }

export function padStart() {
  on('padKey', down => {
    const t = performance.now(), m = marks.at(-1)
    if (down) { marks.push({ a: t, b: 0 }); while (marks.length > 200) marks.shift() } else if (m && !m.b) m.b = t
    tone(down)
  })
  on('padText', c => { if (c.trim()) read.push({ t: performance.now(), c }); while (read.length > 100) read.shift() })
  // no keyer, no open sound output
  useS.subscribe((a, b) => { if (a.paddle.s !== b.paddle.s && a.paddle.s !== 'on') { const m = marks.at(-1); if (m && !m.b) m.b = performance.now(); shut() } })
}
