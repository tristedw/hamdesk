import { useEffect, useMemo, useRef, useState } from 'react'
import { band, bandOf } from '../core/bands.ts'
import { sUnits } from '../core/control.ts'
import { Turn } from '../ui/turn.ts'
import { canTune, freqOf, tune, useS } from './store.ts'

export function D({ v }: { v: string }) { return <>{[...v].map((c, i) => <span key={i} className={/\d/.test(c) ? 'd' : 'dp'}>{c}</span>)}</> }
/** 14.025.00 */
export const fq = (hz: number) => { const s = (hz / 1000).toFixed(2).padStart(7, '0'), [a, c] = s.split('.'); return [`${+a.slice(0, -3)}.${a.slice(-3)}`, `.${c}`] as const }

export function useWide<T extends HTMLElement>() {
  const ref = useRef<T>(null), [w, setW] = useState(0)
  useEffect(() => { const el = ref.current; if (!el) return; const f = () => setW(el.clientWidth); f(); const o = new ResizeObserver(f); o.observe(el); return () => o.disconnect() }, [])
  return [ref, w] as const
}
const at = (x: number, r: number) => { const a = (-46 + x * 92) * Math.PI / 180; return [120 + Math.sin(a) * r, 142 - Math.cos(a) * r] as const }
const arc = (r: number, a: number, b: number) => { const p = at(a, r), q = at(b, r); return `M${p[0]} ${p[1]}A${r} ${r} 0 0 1 ${q[0]} ${q[1]}` }
const SX = (db: number) => (db <= 0 ? ((db + 54) / 54) * 0.55 : 0.55 + (db / 60) * 0.45), PX = (w: number) => Math.min(1.03, Math.sqrt(w / 100))
const SM: [string, number][] = [['1', -48], ['3', -36], ['5', -24], ['7', -12], ['9', 0], ['+20', 20], ['+40', 40], ['+60', 60]], PM: [string, number][] = [['10', 10], ['25', 25], ['50', 50], ['100', 100]]
const marks = (l: [string, number][], fx: (n: number) => number, r: number, on: boolean, low = false) => <g opacity={on ? 1 : 0.4}>{l.map(([t, n]) => { const x = fx(n), a = at(x, r), b = at(x, r + (low ? -6 : 6)), c = at(x, r + (low ? -14 : 14)), k = t[0] === '+' ? '#ab2318' : '#2a2416'; return <g key={t}><line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={k} strokeWidth={1.4} /><text x={c[0]} y={c[1] + 3} textAnchor="middle" fontSize={9.5} fontWeight={500} fill={k}>{t}</text></g> })}</g>
function Meter() {
  const m = useS(s => s.meter), up = useS(s => !!s.radio?.connected), tx = m?.s === undefined && m?.po !== undefined, x = !m || !up ? 0 : tx ? PX(m.po ?? 0) : Math.max(0, SX(m.s ?? -54)), say = !m || !up ? '' : tx ? `${Math.round(m.po ?? 0)} W` : sUnits(m.s ?? -54)
  return <svg className="meter" viewBox="0 8 240 92" role="img" aria-label={say ? `Meter, ${say}` : 'Meter'}>
    <path d={arc(108, 0, 0.55)} fill="none" stroke="#2a2416" strokeWidth={1.5} /><path d={arc(108, 0.55, 1)} fill="none" stroke="#ab2318" strokeWidth={3} /><path d={arc(100, 0, 1)} fill="none" stroke="#2a2416" />
    {marks(SM, SX, 108, !tx)}{marks(PM, PX, 100, tx, true)}<text x={4} y={96} fontSize={11} fontWeight={600} fill="#2a2416">{say}</text>{tx && m?.swr !== undefined && <text x={236} y={96} fontSize={11} fontWeight={600} textAnchor="end" fill={m.swr > 2.5 ? '#ab2318' : '#2a2416'}>SWR {m.swr.toFixed(1)}</text>}
    <g className="needle" style={{ transform: `rotate(${-46 + x * 92}deg)` }}><line x1={120} x2={120} y1={142} y2={34} stroke="#cf2f20" strokeWidth={2} /></g></svg>
}

const SEGS = [['CW', 'cw', '#2a6a72'], ['data', 'dg', '#8a5a9c'], ['phone', 'hi', '#b0702a']] as const
/** The scale slides under a needle that stands still, like a finger on the dial drum. */
function Drum() {
  const real = useS(s => freqOf(s.radio)), cw = useS(s => /^CW/.test(s.radio?.mode ?? '')), step = useS(s => s.mem.step), ok = useS(s => !!s.radio?.connected), [ref, w] = useWide<HTMLDivElement>(), [mine, setMine] = useState<number | null>(null)
  const from = useRef(0), raf = useRef(0), drag = useRef<{ x: number; id: number } | null>(null)
  from.current = mine ?? real
  const knob = useMemo(() => new Turn({ now: () => performance.now(), send: tune, show: setMine, done: () => setMine(null) }), [])
  const run = () => { cancelAnimationFrame(raf.current); const f = () => { if (knob.frame()) raf.current = requestAnimationFrame(f) }; raf.current = requestAnimationFrame(f) }
  useEffect(() => () => cancelAnimationFrame(raf.current), [])
  const f = mine ?? real, span = cw ? 12000 : 40000, per = span / Math.max(1, w), lo = f - span / 2, px = (hz: number) => (hz - lo) / per, min = cw ? 200 : 1000, big = cw ? 2000 : 5000, H = 74, y = 44
  const t: React.ReactNode[] = []
  for (let k = Math.ceil(lo / min) * min; k <= lo + span; k += min) { const m = k % big === 0; t.push(<line key={k} x1={px(k)} x2={px(k)} y1={y} y2={y - (m ? 17 : k % (big / 2) === 0 ? 11 : 7)} stroke="#2a2416" strokeWidth={m ? 1.8 : 1} />); if (m) t.push(<text key={'t' + k} x={px(k)} y={y - 22} fontSize={13} fontWeight={500} textAnchor="middle" fill="#2a2416">{k / 1000}</text>) }
  const b = band(bandOf(f))
  let edge = b?.lo ?? 0
  const key = (e: React.KeyboardEvent) => { const n = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (n && canTune()) { e.preventDefault(); knob.notch(from.current, n, step); run() } }
  return <div ref={ref} className="drum" tabIndex={0} role="slider" aria-label="Tuning, slide to turn" aria-valuenow={Math.round(f)} aria-valuetext={`${(f / 1000).toFixed(2)} kHz`} onKeyDown={key}
    onPointerDown={e => { if (!ok || drag.current || !canTune()) return; e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, id: e.pointerId } }}
    onPointerMove={e => { const d = drag.current; if (!d || d.id !== e.pointerId) return; const by = d.x - e.clientX; d.x = e.clientX; if (by) { knob.drag(from.current, by, per); run() } }}
    onPointerUp={e => { if (drag.current?.id === e.pointerId) drag.current = null }} onPointerCancel={e => { if (drag.current?.id === e.pointerId) drag.current = null }}>
    {w > 0 && f > 0 && <svg width={w} height={H} aria-hidden="true">
      {b && SEGS.map(([l, k, c]) => { const a = Math.max(-4, px(edge)), z = Math.min(w + 4, px(b[k])); edge = b[k]; return z - a > 2 ? <g key={l}><rect x={a} y={H - 20} width={z - a - 1} height={20} fill={c} />{z - a > 52 && <text x={Math.max(a, 0) + 9} y={H - 6} fontSize={12} fontWeight={500} fill="#fff7dc">{l}</text>}</g> : null })}
      <line x1={0} x2={w} y1={y} y2={y} stroke="#2a2416" strokeWidth={1.4} />{t}
      <rect x={w / 2 + 2} y={0} width={3} height={H} fill="#5a4310" opacity={0.2} /><rect x={w / 2 - 1.25} y={0} width={2.5} height={H} fill="#cf2f20" /></svg>}
  </div>
}
export function Glass({ slim }: { slim?: boolean }) { return <section className={'glass' + (slim ? ' slim' : '')} aria-label="Dial">{!slim && <Meter />}<Drum /></section> }
