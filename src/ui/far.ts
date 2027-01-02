// Sound over the station link. At the station: radio to link. At the other end: link to everything that listens, and voice back.
import { create } from 'zustand'
import { on, onBin, sendBin } from './rpc.ts'
import { get, toast, useS } from './store.ts'
import { BLOCK, Blocks, Even, RATE, Resample, toFloat, toInt } from '../core/voice.ts'
import { RX, STATION, TX } from '../core/station.ts'

/** level is the mic in dB, gaps are holes in the sound from the station */
export const useFarSound = create<{ level: number; mic: boolean; gaps: number; late: number; bad: string }>(() => ({ level: -60, mic: false, gaps: 0, late: 0, bad: '' }))
const block = (kind: number, d: Float32Array) => { const i = toInt(d), b = new Uint8Array(2 + i.byteLength); b[0] = kind; b.set(new Uint8Array(i.buffer), 2); return b }

// ---- hearing the station
const NEED = 'hamdesk-far-ms'
let rx: Promise<{ stream: MediaStream; node: AudioWorkletNode }> | null = null, re = new Resample(RATE, 48000)
function speaker() {
  return (rx ??= (async () => {
    const c = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' })
    await c.audioWorklet.addModule('/far.js')
    const node = new AudioWorkletNode(c, 'far', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1], processorOptions: { ms: +(localStorage.getItem(NEED) ?? 0) || 120 } }), d = c.createMediaStreamDestination()
    let need = 0
    node.port.onmessage = e => { useFarSound.setState({ gaps: e.data.gaps, late: e.data.ms }); if (e.data.need !== need) { need = e.data.need; localStorage.setItem(NEED, String(need)) } }
    node.connect(d)
    if (c.state === 'suspended') await c.resume()
    return { stream: d.stream, node }
  })().catch(e => { rx = null; throw e }))
}
/** A sound input, which can be the station. Each caller gets its own copy, so closing one leaves the rest alone. */
export async function openIn(dev: string, more: MediaTrackConstraints): Promise<MediaStream> {
  if (dev === STATION) return (await speaker()).stream.clone()
  return navigator.mediaDevices.getUserMedia({ audio: { deviceId: dev ? { exact: dev } : undefined, ...more } })
}

// ---- sending to the station
let playing = 0, sink: { c: AudioContext; p: Promise<AudioNode> } | null = null
/** Where voice messages and RTTY tones go instead of a sound card. */
export function toStation(c: AudioContext) {
  if (sink?.c === c) return sink.p
  const out = new Blocks(BLOCK, d => { if (playing) sendBin(block(TX, d)) })
  const p = c.audioWorklet.addModule('/tap.js').then(() => {
    const n = new AudioWorkletNode(c, 'tap'), r = c.sampleRate === RATE ? null : new Resample(c.sampleRate, RATE)
    n.port.onmessage = e => out.push(r ? r.push(e.data) : e.data)
    // the tap makes no sound itself, it only runs when it is connected
    n.connect(c.destination)
    return n as AudioNode
  })
  sink = { c, p }
  return p
}
export const sending = (on: boolean) => { playing += on ? 1 : -1 }

// ---- the mic
let mic: { key: string; close: () => void } | null = null, turn = 0, talk = false, idle: ReturnType<typeof setTimeout> | undefined
const wanted = () => { const s = get(); return JSON.stringify([s.set.far.mic]) }
async function openMic() {
  const key = wanted()
  if (mic?.key === key) return
  closeMic()
  const me = ++turn
  try {
    const more = { echoCancellation: false, noiseSuppression: true, autoGainControl: true }, id = get().set.far.mic
    const s = await openIn(id, more).catch(e => { if (id && e.name === 'OverconstrainedError') return openIn('', more); throw e }), c = new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' })
    const close = () => { s.getTracks().forEach(t => { t.onended = null; t.stop() }); c.close().catch(() => {}) }
    await c.audioWorklet.addModule('/tap.js')
    if (me !== turn) return close()
    const n = new AudioWorkletNode(c, 'tap'), ev = new Even(), b = new Blocks(BLOCK, d => { const x = get().set.far.even ? ev.push(d) : d; if (talk) sendBin(block(TX, x)) })
    let shown = 0
    n.port.onmessage = e => {
      const d = e.data as Float32Array, g = get().set.far.gain
      let top = 0
      for (let i = 0; i < d.length; i++) { d[i] *= g; top = Math.max(top, Math.abs(d[i])) }
      const db = 20 * Math.log10(top + 1e-6), now = performance.now()
      if (now - shown > 90) { shown = now; useFarSound.setState(o => ({ level: Math.max(db, o.level - 5) })) }
      b.push(d)
    }
    c.createMediaStreamSource(s).connect(n); n.connect(c.destination)
    s.getAudioTracks()[0].onended = () => { closeMic(); toast('The mic was unplugged', 'warn') }
    mic = { key, close }; useFarSound.setState({ mic: true, bad: '' })
  } catch (e) {
    const bad = (e as Error).name === 'NotAllowedError' ? 'HamDesk may not use the mic. Allow it in the privacy settings of this computer.' : `The mic did not open: ${(e as Error).message}`
    if (me === turn) useFarSound.setState({ mic: false, bad })
    if (talk) toast(bad, 'error')
  }
}
function closeMic() { turn++; clearTimeout(idle); mic?.close(); mic = null; useFarSound.setState({ mic: false, level: -60 }) }

// ---- the station's end
let cap: { close: () => void } | null = null, capKey = '', capTurn = 0
async function capture(dev: string | null) {
  const key = dev === null ? '' : 'd' + dev
  if (key === capKey) return
  capKey = key; cap?.close(); cap = null
  const me = ++capTurn
  if (dev === null) return
  const again = (why: string) => { if (me !== capTurn) return; cap?.close(); cap = null; toast(`No sound for the other computer: ${why}`, 'warn'); setTimeout(() => { if (me === capTurn) { capKey = ''; sync() } }, 5000) }
  try {
    // the browser changes the rate for us, cheaper than doing it here
    const s = await openIn(dev, { echoCancellation: false, noiseSuppression: false, autoGainControl: false }), c = new AudioContext({ sampleRate: RATE })
    const close = () => { s.getTracks().forEach(t => { t.onended = null; t.stop() }); c.close().catch(() => {}) }
    await c.audioWorklet.addModule('/tap.js')
    if (me !== capTurn) return close()
    const n = new AudioWorkletNode(c, 'tap'), b = new Blocks(BLOCK, d => sendBin(block(RX, d)))
    n.port.onmessage = e => b.push(e.data)
    c.createMediaStreamSource(s).connect(n); n.connect(c.destination)
    cap = { close }; s.getAudioTracks()[0].onended = () => again('the sound input went away')
  } catch (e) { again((e as Error).message) }
}

function sync() {
  const s = get()
  if (!s.ready) return
  capture(s.host.guest || s.host.also?.length ? s.set.host.in || s.set.audio.recIn : null)
  const f = s.set.far, now = f.on && s.tx.nr > 0 && s.tx.text === 'Talking'
  if (now !== talk) { talk = now; clearTimeout(idle); if (!now && !f.ready) idle = setTimeout(closeMic, 20000) }
  // open before you talk too, so the meter shows your level without sending
  if (f.on && (talk || f.ready)) openMic()
  else if (mic && (!f.on || (f.ready && !talk))) closeMic()
}
export function farStart() {
  onBin(d => {
    const b = new Uint8Array(d)
    if (b[0] !== RX || b.length < 4) return
    const x = re.push(toFloat(new Int16Array(d.slice(2))))
    speaker().then(k => k.node.port.postMessage(x, [x.buffer])).catch(() => {})
  })
  on('far', x => {
    if (x.s !== 'on') re = new Resample(RATE, 48000)
    // a station from before 0.7.31 sends us no sound while somebody else sends, that is not a hole
    else if (x.crowd?.tx && x.crowd.op !== x.crowd.me) rx?.then(k => k.node.port.postMessage('rest')).catch(() => {})
  })
  let last = ''
  useS.subscribe((a, b) => {
    if (a.ready === b.ready && a.set === b.set && a.host === b.host && a.far === b.far && a.tx === b.tx) return
    const k = JSON.stringify([a.ready, a.host.guest, !!a.host.also?.length, a.set.host.in, a.set.audio.recIn, a.set.far, a.far.s, a.far.send, a.tx])
    if (k !== last) { last = k; sync() }
  })
  sync()
}
