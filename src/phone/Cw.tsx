import { useEffect, useState } from 'react'
import { Minus, Plus, SlidersHorizontal } from 'lucide-react'
import { modeSpot } from '../core/autoband.ts'
import { arm, disarm, freqOf, keyer, message, mode, noSend, setMem, speed, useS } from './store.ts'
import { audio } from './sound.ts'
import { Glass } from './Glass.tsx'
import { Freq } from './Radio.tsx'

const START = (call: string) => [`CQ CQ DE ${call} ${call} K`, call, 'UR 5NN 5NN', 'TU 73', 'AGN?', 'QRL?']

export function Cw() {
  const armed = useS(s => s.armed), why = useS(noSend), m = useS(s => s.mem), call = useS(s => s.call), r = useS(s => s.radio), sending = useS(s => s.tx), [sheet, setSheet] = useState(false), [t, setT] = useState(''), [edit, setEdit] = useState(false)
  const msgs = m.msgs ?? (call ? START(call) : []), wrong = !!r?.connected && !/^CW/.test(r.mode) && why === `The radio is in ${r.mode}`
  const left = m.swap ? 'dah' : 'dit', right = m.swap ? 'dit' : 'dah'
  // a USB or Bluetooth paddle box that types brackets or Ctrl works too
  useEffect(() => {
    const k = (e: KeyboardEvent) => (e.code === 'BracketLeft' || e.code === 'ControlLeft' ? left : e.code === 'BracketRight' || e.code === 'ControlRight' ? right : null), typing = (e: KeyboardEvent) => /INPUT|TEXTAREA|SELECT/.test((e.target as Element).tagName)
    const d = (e: KeyboardEvent) => { const x = k(e); if (!x || typing(e)) return; e.preventDefault(); if (!e.repeat) { audio(); keyer.press(x) } }, u = (e: KeyboardEvent) => { const x = k(e); if (x) keyer.release(x) }, off = () => keyer.clear()
    window.addEventListener('keydown', d); window.addEventListener('keyup', u); window.addEventListener('blur', off)
    return () => { window.removeEventListener('keydown', d); window.removeEventListener('keyup', u); window.removeEventListener('blur', off); off() }
  }, [left, right])
  const send = (x: string) => { if (!armed) return; message(x) }
  return <div className={'cw' + (armed ? ' armed' : '')}>
    <div className="cw-top"><Glass slim /><Freq /></div>
    <div className="arm"><div><b>{armed ? 'The paddles key the radio' : 'Practice, nothing goes out'}</b>{!armed && why && !wrong && <small>{why}</small>}</div>
      {wrong ? <button className="k main" onClick={() => mode('CW', modeSpot(freqOf(r), 'CW'))}>Switch to CW</button> : armed ? <button className="k" onClick={disarm}>Back to practice</button> : <button className="k go" disabled={!!why} onClick={arm}>Go on air</button>}</div>
    <div className="pads"><Pad k={left} /><Pad k={right} /></div>
    <div className="cw-side">
      <div className="speed"><button className="k" aria-label="Slower" onClick={() => speed(m.wpm - 1)}><Minus /></button><output aria-live="polite"><b>{m.wpm}</b> wpm</output><button className="k" aria-label="Faster" onClick={() => speed(m.wpm + 1)}><Plus /></button><button className={'k' + (sheet ? ' on' : '')} aria-expanded={sheet} aria-label="Keyer settings" onClick={() => setSheet(!sheet)}><SlidersHorizontal size={20} /></button></div>
      {sheet ? <div className="sheet">
        <label className="lvl"><span>Sidetone</span><input type="range" min={0} max={100} value={m.vol} onChange={e => setMem({ vol: +e.target.value })} /><output>{m.vol}%</output></label>
        <label className="lvl"><span>Pitch</span><input type="range" min={300} max={1000} step={10} value={m.pitch} onChange={e => setMem({ pitch: +e.target.value })} /><output>{m.pitch} Hz</output></label>
        <label className="lvl"><span>Link buffer</span><input type="range" min={100} max={800} step={10} value={m.lead} onChange={e => setMem({ lead: +e.target.value })} /><output>{m.lead} ms</output></label>
        <p>Raise the buffer if your CW breaks up on the air. On mobile data it needs more.</p>
        <div className="keys"><button className={'k sm' + (m.swap ? ' on' : '')} aria-pressed={m.swap} onClick={() => setMem({ swap: !m.swap })}>Dah on the left</button><button className={'k sm' + (m.b ? ' on' : '')} aria-pressed={m.b} onClick={() => { keyer.b = !m.b; setMem({ b: !m.b }) }}>Iambic B</button></div>
      </div> : <>
        <div className="msgs">{msgs.map((x, i) => (edit ? <input key={i} aria-label={`Message ${i + 1}`} value={x} autoCapitalize="characters" autoCorrect="off" maxLength={120} onChange={e => setMem({ msgs: msgs.map((y, j) => (j === i ? e.target.value.toUpperCase() : y)) })} /> : <button key={i} className="k" disabled={!armed || sending || !x.trim()} onClick={() => send(x)}>{x || 'Empty'}</button>))}</div>
        <form className="type" onSubmit={e => { e.preventDefault(); if (armed && !sending && t.trim()) { send(t); setT('') } }}><input aria-label="Text to send" placeholder="Type to send" value={t} autoCapitalize="characters" autoCorrect="off" spellCheck={false} enterKeyHint="send" maxLength={200} onChange={e => setT(e.target.value.toUpperCase())} /><button className="k" disabled={!armed || sending || !t.trim()}>Send</button><button type="button" className="k" aria-pressed={edit} onClick={() => setEdit(!edit)}>{edit ? 'Done' : 'Edit'}</button></form>
      </>}
    </div>
  </div>
}
function Pad({ k }: { k: 'dit' | 'dah' }) {
  const [down, setDown] = useState(false), up = () => { setDown(false); keyer.release(k) }
  return <button className={'pad ' + k + (down ? ' down' : '')} aria-label={k === 'dit' ? 'Dit' : 'Dah'}
    onPointerDown={e => { e.preventDefault(); try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* gone already */ } audio(); setDown(true); keyer.press(k); navigator.vibrate?.(8) }} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up} onContextMenu={e => e.preventDefault()}
    onKeyDown={e => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); audio(); setDown(true); keyer.press(k) } }} onKeyUp={up} onBlur={up}><i /><span>{k === 'dit' ? 'Dit' : 'Dah'}</span></button>
}
