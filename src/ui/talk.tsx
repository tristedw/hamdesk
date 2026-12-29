import { useEffect, useRef, useState } from 'react'
import { fail, radioNr, useS } from './store.ts'
import { rpc } from './rpc.ts'

/** Sends for as long as it is held, by mouse, touch, Space or Enter. */
export function Talk({ i }: { i: number }) {
  const nr = radioNr(i), [on, setOn] = useState(false), live = useS(s => s.tx.nr === nr && s.tx.text === 'Talking'), was = useRef(false)
  const go = (d: boolean) => { if (was.current === d) return; was.current = d; setOn(d); rpc.holdTalk(d, nr).catch(fail) }
  useEffect(() => { const off = () => go(false); window.addEventListener('blur', off); return () => { window.removeEventListener('blur', off); off() } }, [])
  const key = (e: React.KeyboardEvent, d: boolean) => { if (e.key !== ' ' && e.key !== 'Enter') return; e.preventDefault(); e.stopPropagation(); go(d) }
  return <button className={'b sm rc-tx' + (on || live ? ' live' : '')} aria-pressed={on || live} title="Sends while you hold it. Pick a key for this in Settings, Radio." onContextMenu={e => e.preventDefault()}
    onPointerDown={e => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); go(true) }} onPointerUp={() => go(false)} onPointerCancel={() => go(false)} onLostPointerCapture={() => go(false)} onBlur={() => go(false)}
    onKeyDown={e => key(e, true)} onKeyUp={e => key(e, false)}>{on || live ? 'Talking' : 'Hold to talk'}</button>
}
