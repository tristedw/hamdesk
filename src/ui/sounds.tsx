import { useEffect, useRef, useState } from 'react'
import { Mic, MicOff, Volume2, VolumeX } from 'lucide-react'
import { dlg, useS } from './store.ts'
import { setNoise, useNoise } from './noise.ts'
import { useFarSound } from './far.ts'
import { rpc } from './rpc.ts'
import './sounds.css'

const at = (db: number) => Math.max(0, Math.min(1, 1 + db / 50))
/** What your level means, from the loudest bit of the last seconds. */
const word = (db: number) => (db > -2 ? 'Too loud' : db > -22 ? 'Good level' : db > -38 ? 'Quiet, move closer' : 'No voice')

function MicMeter() {
  const v = useFarSound(s => s.level), open = useFarSound(s => s.mic), bad = useFarSound(s => s.bad), top = useRef({ db: -60, t: 0 }), now = performance.now()
  if (v >= top.current.db || now - top.current.t > 2000) top.current = { db: v, t: now }
  const p = top.current.db
  if (!open) return <button className="snd-off" onClick={() => dlg('settings', 'remote')}><MicOff size={15} />{bad ? 'Mic did not open' : 'Mic is off'}</button>
  return <div className="snd-mic"><Mic size={15} aria-hidden="true" /><span className="snd-bar" role="meter" aria-label="Your mic" aria-valuemin={-50} aria-valuemax={0} aria-valuenow={Math.round(Math.max(-50, Math.min(0, v)))} title="Your mic. Talk so it stays in the green."><i className="z" /><i className="lv" style={{ clipPath: `inset(0 ${100 - at(v) * 100}% 0 0)` }} /><i className="pk" style={{ left: `${at(p) * 100}%` }} /></span><span className="snd-say">{word(p)}</span></div>
}

/** Power and ALC from the radio, while it sends. */
function Out({ nr }: { nr: number }) {
  const m = useS(s => s.meter[nr]), full = useS(s => s.panels[nr - 1]?.vals.pwr) || 100, talks = useS(s => s.tx.text === 'Talking'), [t0] = useState(() => performance.now()), best = useRef(0), loud = useRef(0), v = useFarSound(s => s.level)
  useEffect(() => { const f = () => { rpc.watch(nr).catch(() => {}) }; f(); const t = setInterval(f, 4000); return () => clearInterval(t) }, [nr])
  const po = m?.s === undefined ? m?.po : undefined
  if (po !== undefined) best.current = Math.max(best.current, po)
  if (v > -25) loud.current++
  const dry = talks && po !== undefined && best.current < Math.min(1, full * 0.1) && loud.current > 15 && performance.now() - t0 > 2500
  return <div className="snd-out" role="status">{po === undefined ? <span className="dim">Waiting for the radio's meter</span> : <>
    <span>Power</span><span className="snd-bar"><i className="pw" style={{ transform: `scaleX(${Math.min(1, po / full)})` }} /></span><output>{Math.round(po)} W</output><span>ALC</span><span className="snd-bar thin"><i className="pw" style={{ transform: `scaleX(${Math.min(1, (m?.alc ?? 0) / 100)})` }} /></span></>}
    {dry && <b>The radio makes no power from your voice</b>}</div>
}

/** With the radio at another computer: hear it, and see your own voice. */
export function Sounds() {
  const on = useS(s => s.set.far.on), up = useS(s => s.far.s === 'on'), n = useS(s => s.set.noise), st = useNoise(s => s.state), tx = useS(s => s.tx.nr)
  if (!on) return null
  const hear = n.on && !n.mute
  return <section className="snd" aria-label="Sound">
    <button className={'b sm' + (hear ? ' on' : '')} aria-pressed={hear} title={hear ? 'Mute the radio' : 'Hear the radio'} onClick={() => setNoise(hear ? { mute: true } : { on: true, mute: false })}>{hear ? <Volume2 size={14} /> : <VolumeX size={14} />}{hear ? 'Radio sound' : 'Radio is muted'}</button>
    <input type="range" min={0} max={100} step={2} value={n.volume} aria-label="Radio volume" title="Radio volume" onChange={e => setNoise({ on: true, volume: +e.target.value, mute: false })} />
    <button className={'b sm' + (n.filter ? ' on' : '')} aria-pressed={n.filter} title="Take the noise out. Off plays the radio as it is." onClick={() => setNoise({ filter: !n.filter })}>Clean</button>
    {up && hear && st === 'error' && <button className="snd-off" onClick={() => dlg('settings', 'audio/Noise cancelling')}>No sound output, pick one</button>}
    <span className="snd-gap" /><MicMeter />{tx > 0 && <Out key={tx} nr={tx} />}
  </section>
}
