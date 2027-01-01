import { RATE, Resample, toFloat } from '../core/voice.ts'

// One sound output for the radio and the sidetone. A phone only opens it after a touch.
let c: AudioContext | null = null, far: Promise<AudioWorkletNode> | null = null, rx: GainNode, re: Resample, side: GainNode, osc: OscillatorNode, hush = 0, t: ReturnType<typeof setTimeout> | undefined
const NEED = 'hamdesk-phone-ms'
/** how much sound waits here, ms */
export let late = 130
export function audio() {
  if (!c) {
    // without this an iPhone stays silent with its ring switch off
    const s = (navigator as { audioSession?: { type: string } }).audioSession
    if (s) s.type = 'playback'
    c = new AudioContext({ latencyHint: 'interactive' })
    rx = new GainNode(c); rx.connect(c.destination); re = new Resample(RATE, c.sampleRate)
    osc = new OscillatorNode(c, { frequency: 600 }); side = new GainNode(c, { gain: 0 }); osc.connect(side).connect(c.destination); osc.start()
  }
  if (c.state !== 'running') void c.resume().catch(() => {})
  return c
}
const worklet = () => (far ??= (async () => {
  const a = audio()
  await a.audioWorklet.addModule('/phone/far.js')
  const n = new AudioWorkletNode(a, 'far', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1], processorOptions: { ms: +(localStorage.getItem(NEED) ?? 0) || 160 } })
  let need = 0
  n.port.onmessage = e => { late = e.data.ms; if (e.data.need !== need) { need = e.data.need; localStorage.setItem(NEED, String(need)) } }
  n.connect(rx)
  return n
})().catch(e => { far = null; throw e }))
export const openRx = async () => { audio(); await worklet() }
export function playRx(d: Int16Array) { if (!c || !far) return; const x = re.push(toFloat(d)); void far.then(n => n.port.postMessage(x, [x.buffer])).catch(() => {}) }
/** No sound is expected for now, so its end is not a hole. */
export const restRx = () => { void far?.then(n => n.port.postMessage('rest')).catch(() => {}) }
/** Our own sending comes back late, so the radio is quiet until then. exact: also when that is sooner than before. */
export function quietRx(ms: number, exact = false) {
  if (!c) return
  const until = performance.now() + ms
  if (until <= hush && !exact) return
  hush = until; rx.gain.setTargetAtTime(0, c.currentTime, 0.008); clearTimeout(t)
  const f = () => { const left = hush - performance.now(); if (left > 5) t = setTimeout(f, left); else rx.gain.setTargetAtTime(1, c!.currentTime, 0.03) }
  t = setTimeout(f, ms)
}
/** One dit or dah in our own ear, right away. */
export function beep(len: number, pitch: number, vol: number) {
  if (!c || vol <= 0) return
  const a = c.currentTime + 0.002, z = a + len / 1000, g = (vol / 100) ** 2 * 0.6
  osc.frequency.setValueAtTime(pitch, a)
  side.gain.cancelScheduledValues(a); side.gain.setValueAtTime(0, a); side.gain.linearRampToValueAtTime(g, a + 0.005); side.gain.setValueAtTime(g, z - 0.005); side.gain.linearRampToValueAtTime(0, z)
}
export const beepOff = () => { if (c) { side.gain.cancelScheduledValues(c.currentTime); side.gain.setTargetAtTime(0, c.currentTime, 0.004) } }
document.addEventListener('visibilitychange', () => { if (!document.hidden && c && c.state !== 'running') void c.resume().catch(() => {}) })
