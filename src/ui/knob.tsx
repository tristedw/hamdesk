import { useEffect, useRef } from 'react'
import { ahead, fail, freq, get, grpAt, hold, radio, radioNr, settle, toast, useS, vfoOf } from './store.ts'
import { menu, tick as mark, useView } from './bits.tsx'
import { Turn } from './turn.ts'
import { rpc } from './rpc.ts'
import './knob.css'

/** Hz per slow pixel, per click, and for one turn of the drawing */
const FEEL = { CW: [3, 20, 2400], DG: [3, 20, 2400], PH: [10, 100, 8000] } as const

/** Drag it or scroll on it, left is down and right is up. */
export function Knob({ i }: { i: number }) {
  const f = useS(s => freq(i, s)), g = useS(s => grpAt(i, s)), el = useRef<HTMLDivElement>(null), [flip, setFlip] = useView('knob.flip', false)
  const turn = useRef<Turn>(null!), raf = useRef(0), x = useRef<number | null>(null), rest = useRef({ v: 0, t: 0 }), sent = useRef(0), shown = useRef(false)
  const back = useRef(flip); back.current = flip
  if (!turn.current) {
    turn.current = new Turn({
      now: () => performance.now(),
      send: hz => { sent.current = hz; rpc.freq(radioNr(i), vfoOf(i), hz).catch(e => { turn.current.drop(); fail(e) }) },
      show: hz => { shown.current = true; ahead(radioNr(i), vfoOf(i) === 'A' ? 'freqA' : 'freqB', hz) },
      // the radio answers with older frequencies for a moment, do not let the numbers jump
      done: () => { shown.current = false; settle(radioNr(i), 700) },
    })
  }
  // a click on a spot or a band key in the middle of it wins
  const run = () => { if (shown.current && !hold[radioNr(i)]) turn.current.drop(); const still = matchMedia('(prefers-reduced-motion: reduce)').matches || 'still' in document.documentElement.dataset; raf.current = turn.current.frame(!still) ? requestAnimationFrame(run) : 0 }
  const start = () => { if (!raf.current) raf.current = requestAnimationFrame(run) }
  /** Says why when the radio can not be tuned now. */
  const free = () => {
    const s = get(), r = radio(i, s), nr = radioNr(i, s)
    if (r.ptt || s.tx.nr === nr) return false
    if (s.set.rigs[nr - 1].kind !== 'none' && !r.connected) { toast(r.power ? 'The radio is off' : r.error || 'The radio is not answering', 'error'); return false }
    return true
  }
  const drag = (px: number) => { if (px && free()) { turn.current.drag(freq(i), px, FEEL[grpAt(i)][0]); start() } }
  const click = (n: number, big = 1) => { if (free()) { const t = get().set.tune, step = grpAt(i) === 'PH' ? t.ssbStep : t.cwStep; turn.current.notch(freq(i), n, step * big); start() } }
  const live = useRef({ drag, click }); live.current = { drag, click }
  useEffect(() => {
    const e = el.current!
    const wheel = (w: WheelEvent) => {
      w.preventDefault(); w.stopPropagation()
      const side = Math.abs(w.deltaX) > Math.abs(w.deltaY), d = (side ? w.deltaX : w.shiftKey && !w.deltaX ? w.deltaY : -w.deltaY) * (back.current ? -1 : 1)
      if (!d) return
      const now = performance.now(), r = rest.current
      if (now - r.t > 250 || Math.sign(d) !== Math.sign(r.v)) r.v = 0
      r.t = now
      // a trackpad sends many small moves, a mouse wheel or a remote desktop sends whole clicks
      if (w.deltaMode === 0 && Math.abs(d) < 50) { r.v = 0; live.current.drag(d * 0.6) }
      else { r.v += w.deltaMode ? d / 3 : d / 100; const n = Math.abs(r.v) >= 0.9 ? Math.sign(r.v) * Math.max(1, Math.round(Math.abs(r.v))) : 0; if (n) { r.v = 0; live.current.click(n) } }
    }
    e.addEventListener('wheel', wheel, { passive: false })
    return () => { e.removeEventListener('wheel', wheel); cancelAnimationFrame(raf.current); raf.current = 0; const nr = radioNr(i), t = turn.current; if (t.live) { const hz = t.end; t.drop(); if (hz !== sent.current) rpc.freq(nr, vfoOf(i), hz).catch(() => {}) } }
  }, [])
  const up = () => { x.current = null; el.current?.classList.remove('held') }
  const full = FEEL[g][2]
  return <div ref={el} className="knob" role="slider" tabIndex={0} aria-label="Tuning knob" aria-valuemin={30} aria-valuemax={999000} aria-valuenow={Math.round(f / 10) / 100} aria-valuetext={`${(f / 1000).toFixed(2)} kHz`} title="Drag left or right, or scroll, to tune. Faster goes further."
    onMouseDown={e => e.preventDefault()}
    onPointerDown={e => { if (e.button) return; x.current = e.clientX; e.currentTarget.setPointerCapture(e.pointerId); e.currentTarget.classList.add('held') }}
    onPointerMove={e => { if (x.current === null) return; if (!e.buttons) return up(); const d = (e.clientX - x.current) / (get().set.look.scale || 1); x.current = e.clientX; drag(d) }}
    onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}
    onKeyDown={e => { const n = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (!n || e.ctrlKey || e.altKey || e.metaKey) return; e.preventDefault(); e.stopPropagation(); click(n, e.shiftKey ? 10 : 1) }}
    onContextMenu={e => menu(e, [{ l: mark(flip, 'Scroll the other way'), run: () => setFlip(!flip) }])}>
    <i style={{ transform: `rotate(${((f % full) / full) * 360}deg)` }} />
  </div>
}
