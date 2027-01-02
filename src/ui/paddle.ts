import { get, useS } from './store.ts'
import { on } from './rpc.ts'
import { out } from './audio.ts'
import { useFarSound } from './far.ts'
import { duck, useNoise } from './noise.ts'
import { echoMs } from '../core/station.ts'

/** Key marks of the last seconds, for the tape. */
export const marks: { a: number; b: number }[] = []
/** Letters the keyer read, with their time, for the tape. */
export const read: { t: number; c: string }[] = []
let o: { node: AudioWorkletNode; w: Worker; c: AudioContext } | null = null, turn = 0
const look = () => { const s = get(), p = s.set.paddle; return { vol: p.tone ? (p.vol / 100) ** 2 * 0.6 : 0, hz: p.pitch || (s.paddle.v.P ?? 600), ...(s.paddle.v.W && { dit: 1200 / s.paddle.v.W }) } }
/** The tone has its own way from the keyer to the sound card, see public/side.js. */
async function tune() {
  const s = get()
  if (s.paddle.s !== 'on' && !s.set.paddle.arrows.on) return shut()
  const c = out(s.set.audio.monitorOut)
  if (o?.c !== c) {
    shut(); const me = turn
    try { await c.audioWorklet.addModule('/side.js') } catch { return }
    if (me !== turn) return
    const node = new AudioWorkletNode(c, 'side', { numberOfInputs: 0 }), w = new Worker('/pad.js'), ch = new MessageChannel()
    node.connect(c.destination); node.port.postMessage({ port: ch.port1 }, [ch.port1]); w.postMessage({ url: `${location.origin.replace(/^http/, 'ws')}/pad`, port: ch.port2 }, [ch.port2])
    o = { node, w, c }
  }
  o!.node.port.postMessage(look())
}
/** A short tone to set the volume by. It never leaves this computer. */
export function beep() { void tune().then(() => o?.node.port.postMessage({ beep: 600 })) }
function shut() { turn++; o?.w.terminate(); o?.node.disconnect(); o = null }

/** Radio sound down from the first dit until the last of it has come back late from the radio. */
let back: ReturnType<typeof setTimeout> | undefined, wpm = 28, padOn = false, txOn = false, until = 0
function quiet(now: boolean, pad: boolean) {
  const s = get(), p = s.set.paddle
  if (pad) padOn = now; else txOn = now
  if (now) { clearTimeout(back); duck(p.quiet === 'no' ? 1 : p.quiet === 'down' ? p.low / 100 : 0) }
  else if (!padOn && !txOn) {
    clearTimeout(back); until = Math.max(until, performance.now() + p.back + echoMs({ far: s.set.far.on, buffer: pad ? s.set.far.buffer : 0, dah: pad ? 3600 / wpm : 0, ms: s.far.ms ?? 0, late: useFarSound.getState().late, clean: useNoise.getState().delay }))
    back = setTimeout(() => duck(1), until - performance.now())
  }
}
/** Sending over the link that should turn the radio down: CW that has its tone here, or our voice. */
export function wants(s: ReturnType<typeof get>) {
  const { nr, text } = s.tx, p = s.set.paddle
  if (!nr || !s.set.far.on || text === 'Paddle') return false
  return text === 'Talking' ? p.voice : p.msgs && s.set.cw.sidetone && !!s.radios[nr - 1]?.mode.startsWith('CW')
}
export function padStart() {
  on('padKey', ({ down, at, wpm: w, out }) => {
    if (w) wpm = w
    const t = performance.now() - Math.max(0, Math.min(500, Date.now() - at)), m = marks.at(-1)
    if (down) { marks.push({ a: t, b: 0 }); while (marks.length > 200) marks.shift() } else if (m && !m.b) m.b = t
    if (o?.c.state === 'suspended') void o.c.resume()
    // in practice nothing goes out, so nothing comes back
    if (padOn || (down && out)) quiet(down, true)
  })
  on('padText', c => { if (c.trim()) read.push({ t: performance.now(), c }); while (read.length > 100) read.shift() })
  useS.subscribe((a, b) => { if (a.tx !== b.tx) { const w = wants(a); if (w !== txOn) quiet(w, false) } else if (a.set.paddle !== b.set.paddle && !padOn && !txOn) { clearTimeout(back); until = 0; duck(1) } })
  // no keyer, no open sound output
  useS.subscribe((a, b) => { if (a.paddle.s !== b.paddle.s && a.paddle.s !== 'on') { const m = marks.at(-1); if (m && !m.b) m.b = performance.now() } if (a.paddle !== b.paddle || a.set !== b.set) void tune() })
  void tune()
}
