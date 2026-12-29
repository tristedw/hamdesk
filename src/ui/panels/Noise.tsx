import { useEffect, useRef } from 'react'
import { AudioLines, Settings2, Volume2, VolumeX } from 'lucide-react'
import { dlg, useS } from '../store.ts'
import { Seg, useSize } from '../bits.tsx'
import { again, clean, cols, setNoise, toggle, useNoise, watch, WIDE, type Problem } from '../noise.ts'
import { ROWS } from '../../core/noise/chain.ts'
import '../noise.css'

// quiet is the panel's own dark teal, loud is the dial's cream
const STOPS: [number, number, number, number][] = [[0, 14, 37, 43], [0.28, 27, 74, 80], [0.52, 79, 143, 131], [0.76, 233, 180, 76], [1, 255, 243, 209]]
const DAY = Array.from({ length: 256 }, (_, i) => { const v = i / 255, k = Math.max(1, STOPS.findIndex(s => s[0] >= v)), a = STOPS[k - 1], b = STOPS[k], t = (v - a[0]) / (b[0] - a[0]); return [1, 2, 3].map(c => Math.round(a[c] + (b[c] - a[c]) * t)) })

// red only, to keep your eyes used to the dark
const NIGHT = DAY.map((_, i) => [12 + i * 0.95, i * 0.24, i * 0.16].map(Math.round))

const SAY: Record<Problem, [string, string]> = {
  mic: ['HamDesk may not use the sound input. Allow the microphone for it in your computer\'s privacy settings.', 'Try again'],
  nomic: ['The sound input is not there. Plug it in, or pick another one.', 'Pick the input'],
  radio: ['Your sound output is the radio itself, so this would go out on the air. Pick your speakers or headphones.', 'Pick speakers'],
  out: ['The sound output did not open. Pick another one.', 'Pick speakers'],
  lost: ['The sound input went away. It starts again when it is back.', 'Try again'],
  broke: ['The noise canceller stopped.', 'Start it again'],
}

/** Before on top, after below, on one time line. */
function Strips({ live }: { live: boolean }) {
  const cv = useRef<HTMLCanvasElement>(null), marks = useNoise(s => s.whistles)
  useEffect(() => {
    const c = cv.current!.getContext('2d')!, img = c.createImageData(WIDE, ROWS * 2 + 4)
    let want = 0, fresh = WIDE, night: boolean | undefined
    const draw = () => {
      if (cv.current?.ownerDocument.hidden) return
      const d = img.data, dark = document.documentElement.dataset.theme === 'night', LUT = dark ? NIGHT : DAY
      if (dark !== night) { night = dark; fresh = WIDE }
      // what is there moves left, only the new part gets worked out
      const from = Math.max(0, WIDE - fresh), off = WIDE - cols.length
      if (from) d.copyWithin(0, fresh * 4)
      fresh = 0
      for (let x = from; x < WIDE; x++) for (let r = 0; r < ROWS; r++) for (const top of [true, false]) {
        const z = x < off ? undefined : cols[x - off], v = LUT[z ? (top ? z.a : z.b)[ROWS - 1 - r] : 0], p = ((top ? r : r + ROWS + 4) * WIDE + x) * 4
        d[p] = v[0]; d[p + 1] = v[1]; d[p + 2] = v[2]; d[p + 3] = 255
      }
      c.putImageData(img, 0, 0)
    }
    const off = watch(n => { fresh += n; want ||= requestAnimationFrame(() => { want = 0; draw() }) })
    draw(); return () => { off(); cancelAnimationFrame(want) }
  }, [])
  return <><canvas ref={cv} width={WIDE} height={ROWS * 2 + 4} role="img" aria-label="Sound from the radio above, cleaned sound below, 0 to 3 kilohertz" />{live && <><span className="nc-tag">Radio</span><span className="nc-tag low">You hear</span>{marks.map(f => <i key={f} className="nc-mark" style={{ top: `${(1 - f / 3000) * 49}%` }} title={`Whistle at ${f} Hz removed`} />)}</>}</>
}
const Bar = ({ v, l }: { v: number; l: string }) => { const d = Math.max(0, Math.min(1, 1 + (20 * Math.log10(v + 1e-6)) / 60)); return <span className={'nc-bar' + (v > 0.97 ? ' hot' : '')} role="meter" aria-label={l} aria-valuemin={-60} aria-valuemax={0} aria-valuenow={Math.round(d * 60 - 60)} title={v > 0.97 ? `${l}, too loud` : l}><i style={{ transform: `scaleX(${d})` }} /></span> }

const setup = () => dlg('settings', 'audio/Noise cancelling')
export default function Noise() {
  const n = useS(s => s.set.noise), v = useNoise(), [ref, { h }] = useSize<HTMLDivElement>(), live = v.state === 'on', hold = (on: boolean) => useNoise.setState({ original: on })
  useEffect(() => () => hold(false), [])
  const what = v.kind === 'cw' ? 'CW' : 'Voice'
  const line = v.state === 'starting' ? 'Starting' : !live ? '' : v.original || !n.filter ? 'Original sound, nothing taken out' : v.leave ? 'The radio is in a data mode, so the sound is left alone' : v.heavy && !v.active ? 'Cleaning is too heavy for this computer, so you hear the plain sound' : v.kind === 'ssb' && v.models && !v.models.ssb ? 'The voice model did not load, so voice is left alone' : !v.active ? 'Getting ready' : `${what}, ${v.by === 'radio' ? 'same as the radio' : v.by === 'you' ? 'picked by you' : 'picked by ear'}${v.whistles.length ? `. Whistle${v.whistles.length > 1 ? 's' : ''} out at ${v.whistles.join(', ')} Hz` : ''}`
  return <div className="p nc">
    <div className="bar"><button className={'b nc-power' + (n.on ? ' on' : '')} aria-pressed={n.on} onClick={toggle}><AudioLines size={16} />{n.on ? 'Listening' : 'Listen'}</button><Seg label="Kind of signal" v={n.mode} o={[['auto', 'Auto'], ['ssb', 'Voice'], ['cw', 'CW']]} set={m => setNoise({ mode: m })} /><span className="grow" />
      <button className={'b' + (n.filter ? ' on' : '')} aria-pressed={n.filter} title="Take the noise out, or hear the radio as it is" onClick={clean}>Clean</button><button className="b ico" aria-label="Noise canceller settings" title="Settings" onClick={() => setup()}><Settings2 size={15} /></button></div>
    <div className={'nc-view' + (h < 90 ? ' small' : '')} ref={ref}><Strips live={live} />
      {!live && <div className="nc-say">{v.state === 'error' ? <><p>{SAY[v.problem!][0]}{v.problem === 'broke' && v.why ? ` ${v.why}` : ''}</p><button className="b main" onClick={() => (/^Pick/.test(SAY[v.problem!][1]) ? setup() : again())}>{SAY[v.problem!][1]}</button></> : <p>{v.state === 'starting' ? 'Opening the sound card' : 'Press Listen to hear the radio. Clean takes the noise out.'}</p>}</div>}</div>
    <div className="nc-knobs">
      <label><span>Strength</span><input type="range" min={0} max={100} step={5} value={Math.round(n.strength * 100)} disabled={!n.filter} onChange={e => setNoise({ strength: +e.target.value / 100 })} /><output>{Math.round(n.strength * 100)}%</output></label><Bar v={live ? v.vin : 0} l="Level from the radio" />
      <label><span>Volume</span><input type="range" min={0} max={100} step={2} value={n.volume} onChange={e => setNoise({ volume: +e.target.value, mute: false })} /><output>{n.volume}%</output></label><Bar v={live && !n.mute ? Math.min(1, v.vout * (n.volume / 50) ** 2) : 0} l="Level you hear" />
    </div>
    <div className="nc-foot"><span className="grow cut" aria-live="polite" title={line}>{line}</span>{live && <span className="dim" title={`Time from the radio to your ears. The filter uses ${Math.round(v.load * 100)}% of one processor core. ${v.gaps} dropouts.`}>{v.delay} ms late</span>}
      <button className={'b sm' + (n.mute ? ' on' : '')} aria-pressed={n.mute} aria-label={n.mute ? 'Unmute' : 'Mute'} title={n.mute ? 'Unmute' : 'Mute'} onClick={() => setNoise({ mute: !n.mute })}>{n.mute ? <VolumeX size={14} /> : <Volume2 size={14} />}</button>
      <button className={'b sm' + (v.original ? ' on' : '')} disabled={!live} title="Hold to hear the radio without cleaning" onPointerDown={() => hold(true)} onPointerUp={() => hold(false)} onPointerLeave={() => hold(false)} onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); hold(true) } }} onKeyUp={() => hold(false)} onBlur={() => hold(false)}>Hold for original</button></div>
  </div>
}
