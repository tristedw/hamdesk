import { b64, rpc } from './rpc.ts'
import { get } from './store.ts'
import { keying } from '../core/cwdec.ts'

type Ctx = AudioContext & { setSinkId?: (id: string) => Promise<void> }
const outs = new Map<string, Ctx>()
export function out(dev: string): Ctx {
  let c = outs.get(dev)
  if (!c) { c = new AudioContext({ latencyHint: 'interactive' }) as Ctx; if (dev) c.setSinkId?.(dev).catch(() => {}); outs.set(dev, c) }
  if (c.state === 'suspended') c.resume()
  return c
}
export async function devices() {
  let d = await navigator.mediaDevices.enumerateDevices()
  if (d.length && d.every(x => !x.label)) { try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach(t => t.stop()); d = await navigator.mediaDevices.enumerateDevices() } catch { /* no input, names stay blank */ } }
  return { in: d.filter(x => x.kind === 'audioinput'), out: d.filter(x => x.kind === 'audiooutput') }
}

const wavs = new Map<string, AudioBuffer>()
export const forget = (f?: string) => (f ? wavs.delete(f) : wavs.clear())
export async function wav(name: string): Promise<AudioBuffer | null> {
  const hit = wavs.get(name)
  if (hit) return hit
  const r = await fetch('/wav/' + name.split('/').map(encodeURIComponent).join('/')).catch(() => null)
  if (!r?.ok) return null
  try { const b = await out('').decodeAudioData(await r.arrayBuffer()); wavs.set(name, b); return b } catch { return null }
}

const live = new Set<{ stop: () => void }>()
export function stopAudio() { for (const l of [...live]) l.stop() }

/** Plays buffers back to back. Resolves true if it got to the end. */
export function play(i: number, bufs: AudioBuffer[], kind: 'voice' | 'digi'): Promise<boolean> {
  if (!bufs.length) return Promise.resolve(true)
  const a = get().set.audio, c = out(kind === 'voice' ? a.voiceOut[i] : a.digiOut[i])
  const g = c.createGain(); g.gain.value = a.level
  if (a.pan && kind === 'voice') { const p = c.createStereoPanner(); p.pan.value = i ? 1 : -1; g.connect(p).connect(c.destination) } else g.connect(c.destination)
  let t = c.currentTime + 0.02
  const src = bufs.map(b => { const s = c.createBufferSource(); s.buffer = b; s.connect(g); s.start(t); t += b.duration; return s })
  return new Promise(ok => {
    const me = { stop: () => { live.delete(me); src.forEach(s => { s.onended = null; try { s.stop() } catch { /* not started */ } }); ok(false) } }
    live.add(me)
    src.at(-1)!.onended = () => { live.delete(me); ok(true) }
  })
}
export function buffer(d: Float32Array, sr: number) { const b = out('').createBuffer(1, d.length, sr); b.copyToChannel(d as Float32Array<ArrayBuffer>, 0); return b }
export const outRate = (i: number) => out(get().set.audio.digiOut[i]).sampleRate

/** CW tone in the headphones, for sidetone and short announcements. */
export function tone(text: string, wpm: number, hz: number, vol = 0.25) {
  const c = out(get().set.audio.monitorOut), o = c.createOscillator(), g = c.createGain()
  o.frequency.value = hz; g.gain.value = 0; o.connect(g).connect(c.destination)
  let t = c.currentTime + 0.01
  for (const k of keying(text, wpm)) { const e = t + k.on / 1000; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.004); g.gain.setValueAtTime(vol, e - 0.004); g.gain.linearRampToValueAtTime(0, e); t = e + k.off / 1000 }
  o.start(); o.stop(t + 0.02)
  const me = { stop: () => { live.delete(me); try { o.stop() } catch { /* done */ } } }
  live.add(me); o.onended = () => live.delete(me)
}

export interface Tap { sr: number; an: AnalyserNode; close: () => void }
/** Raw samples from an input. ch 0 both, 1 left, 2 right, 3 left then right in each block. */
export async function tap(dev: string, sr: number, ch: 0 | 1 | 2 | 3, cb: (b: Float32Array) => void): Promise<Tap> {
  const st = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: dev ? { exact: dev } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false, ...(ch === 3 ? { channelCount: 2 } : {}) } })
  const c = new AudioContext(sr ? { sampleRate: sr } : {})
  await c.audioWorklet.addModule('/tap.js')
  const s = c.createMediaStreamSource(st), n = new AudioWorkletNode(c, 'tap', { numberOfOutputs: 1 }), an = c.createAnalyser()
  an.fftSize = 4096; an.smoothingTimeConstant = 0.2
  n.port.onmessage = e => cb(e.data); n.port.postMessage(ch)
  s.connect(n); s.connect(an); n.connect(c.destination)
  return { sr: c.sampleRate, an, close: () => { st.getTracks().forEach(t => t.stop()); c.close() } }
}

export function encodeWav(d: Float32Array, sr: number, bits: 8 | 16 = 16): ArrayBuffer {
  const w = bits / 8, b = new ArrayBuffer(44 + d.length * w), v = new DataView(b), s = (o: number, t: string) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
  s(0, 'RIFF'); v.setUint32(4, 36 + d.length * w, true); s(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true); v.setUint32(28, sr * w, true); v.setUint16(32, w, true); v.setUint16(34, bits, true); s(36, 'data'); v.setUint32(40, d.length * w, true)
  for (let i = 0; i < d.length; i++) { const x = Math.max(-1, Math.min(1, d[i])); if (bits === 16) v.setInt16(44 + i * 2, x * 32767, true); else v.setUint8(44 + i, 128 + Math.round(x * 127)) }
  return b
}

let rec: { t: Tap; d: Float32Array[]; name: string } | null = null
export async function recStart(name: string) { await recStop(false); const d: Float32Array[] = []; rec = { name, d, t: await tap(get().set.audio.recIn, 22050, 0, b => d.push(b)) } }
/** Trims silence at both ends and saves. Returns seconds kept. */
export async function recStop(save = true) {
  const r = rec
  rec = null
  if (!r) return 0
  r.t.close()
  if (!save) return 0
  const n = r.d.reduce((a, b) => a + b.length, 0), all = new Float32Array(n)
  let p = 0
  for (const b of r.d) { all.set(b, p); p += b.length }
  let top = 0
  for (const x of all) top = Math.max(top, Math.abs(x))
  if (top < 0.002) throw new Error('Nothing was heard. Check the microphone in Settings, Audio.')
  const th = top * 0.04
  let a = 0, z = n - 1
  while (a < z && Math.abs(all[a]) < th) a++
  while (z > a && Math.abs(all[z]) < th) z--
  a = Math.max(0, a - 600); z = Math.min(n, z + 1200)
  const cut = all.slice(a, z), g = 0.85 / top
  for (let i = 0; i < cut.length; i++) cut[i] *= g
  await rpc.saveWav(r.name, await b64(encodeWav(cut, r.t.sr)))
  forget(r.name)
  return cut.length / r.t.sr
}

// last half minute of receive audio, saved with each contact when switched on
const RSR = 8000, ring = new Float32Array(RSR * 45)
let rp = 0, qt: Tap | null = null, qdev = ''
export async function qsoRec(on: boolean) {
  const dev = get().set.audio.recIn
  if (on && qt && qdev === dev) return
  qt?.close(); qt = null
  if (on) { qdev = dev; qt = await tap(dev, RSR, 0, b => { for (const x of b) { ring[rp % ring.length] = x; rp++ } }) }
}
export async function saveQsoRec(id: string, secs: number) {
  if (!qt) return
  const n = Math.min(ring.length, rp, Math.round(secs * RSR)), o = new Float32Array(n)
  for (let i = 0; i < n; i++) o[i] = ring[(rp - n + i) % ring.length]
  await rpc.saveRec(id, await b64(encodeWav(o, RSR, 8)))
}
