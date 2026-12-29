import { on } from './rpc.ts'
import { get } from './store.ts'
import { out } from './audio.ts'
import { Line, RATE, toFloat } from '../core/voice.ts'

/** Plays voice from another computer into the radio. */
export function micStart() {
  let g: GainNode | null = null, nr = 0
  const line = new Line(), live = new Set<AudioBufferSourceNode>()
  const stop = () => { for (const s of live) try { s.stop() } catch { /* done */ } live.clear(); g?.disconnect(); g = null; nr = 0; line.reset() }
  on('mic', m => {
    const a = get().set.audio, dev = (m.digi ? a.digiOut : a.voiceOut)[m.nr - 1]
    if (!m.d || !dev) return stop()
    const c = out(dev)
    if (!g || nr !== m.nr) { stop(); nr = m.nr; g = c.createGain(); if (a.pan) { const p = c.createStereoPanner(); p.pan.value = nr === 2 ? 1 : -1; g.connect(p).connect(c.destination) } else g.connect(c.destination) }
    g.gain.value = a.level
    const raw = Uint8Array.from(atob(m.d), x => x.charCodeAt(0)), d = toFloat(new Int16Array(raw.buffer, 0, raw.length >> 1))
    if (!d.length) return
    const at = line.next(c.currentTime, d.length / RATE)
    if (at === null) return
    const b = c.createBuffer(1, d.length, RATE), s = c.createBufferSource()
    b.copyToChannel(d as Float32Array<ArrayBuffer>, 0); s.buffer = b; s.connect(g); s.onended = () => live.delete(s); live.add(s); s.start(at)
  })
}
