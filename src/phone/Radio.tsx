import { useRef, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, ChevronUp } from 'lucide-react'
import { band, bandOf, parseFreq } from '../core/bands.ts'
import { modeSpot } from '../core/autoband.ts'
import { seekStep, show, type Ctl, type CtlGroup } from '../core/control.ts'
import { ask, canTune, ctl, freqOf, get, mode, setMem, toast, tune, useS } from './store.ts'
import { D, Glass, fq } from './Glass.tsx'

const BANDS = ['160m', '80m', '60m', '40m', '30m', '20m', '17m', '15m', '12m', '10m', '6m'], MODES = ['CW', 'LSB', 'USB', 'AM', 'FM'], STEPS: [number, string][] = [[10, '10 Hz'], [100, '100 Hz'], [500, '500 Hz'], [1000, '1 kHz'], [5000, '5 kHz']]
const kind = (m: string) => (/^CW/.test(m) ? 'CW' : 'PH')

export function Freq() {
  const r = useS(s => s.radio), f = freqOf(r), [ed, setEd] = useState<string | null>(null), [a, c] = fq(f)
  const go = () => { const n = ed && parseFreq(ed.replace(',', '.'), f); setEd(null); if (n) { if (canTune()) tune(n) } else if (ed) toast('Type it in kHz, like 14025.5', true) }
  if (!r?.connected) return <p className="fq none" role="status">{r ? r.error || 'The radio is off' : 'Waiting for the radio'}</p>
  return ed === null ? <button className="fq" aria-label={`${(f / 1000).toFixed(2)} kHz, tap to type`} onClick={() => setEd('')}><D v={a} /><small><D v={c} /></small></button>
    : <form className="fq" onSubmit={e => { e.preventDefault(); go() }}><input autoFocus inputMode="decimal" enterKeyHint="go" aria-label="Frequency in kHz" placeholder="kHz" value={ed} onChange={e => setEd(e.target.value)} onBlur={go} /></form>
}
function setBand(id: string) {
  const s = get(), r = s.radio, b = band(id)
  if (!r || !b || !canTune()) return
  const f = freqOf(r), was = bandOf(f), k = kind(r.mode), spots = was ? { ...s.mem.spots, [`${was} ${k}`]: f } : s.mem.spots
  setMem({ spots })
  if (was === id) return
  const to = spots[`${id} ${k}`] ?? (k === 'CW' ? Math.round((b.lo + Math.min(25000, (b.cw - b.lo) / 2)) / 500) * 500 : Math.round((b.dg + (b.hi - b.dg) / 3) / 1000) * 1000)
  // sideband changes over at 10 MHz, 60 m is the odd one
  const m = k === 'PH' && /^[UL]SB$/.test(r.mode) ? (to < 1e7 && id !== '60m' ? 'LSB' : 'USB') : r.mode
  if (m !== r.mode) mode(m, to); else tune(to)
}
function seek(dir: 1 | -1) {
  const s = get(), r = s.radio!, f = freqOf(r), b = band(bandOf(f))
  if (s.seek) { ask('seekStop'); return }
  const [lo, hi] = !b ? [Math.max(30000, f - 1e5), f + 1e5] : f < b.cw ? [b.lo, b.cw] : f < b.dg ? [b.cw, b.dg] : [b.dg, b.hi]
  ask('seek', { dir, lo, hi, step: seekStep(r.mode), dwell: 60, over: 9, stay: 0, sweep: false, fast: true, skip: [] })
}

export function Radio() {
  const r = useS(s => s.radio), step = useS(s => s.mem.step), busy = useS(s => s.seek), f = freqOf(r), b = bandOf(f), [more, setMore] = useState(false)
  const by = (d: number) => { if (canTune()) tune(Math.max(30000, freqOf(get().radio) + d * get().mem.step)) }
  return <div className="radio">
    <Glass />
    <Freq />
    <div className="steps"><button className="k" aria-label={busy ? 'Stop seeking' : 'Seek down'} onClick={() => seek(-1)}>{busy ? 'Stop' : <ChevronsLeft />}</button><button className="k" aria-label="Down one step" onClick={() => by(-1)}><ChevronLeft /></button>
      <label className="k pick"><span className="vh">Step</span><select value={step} onChange={e => setMem({ step: +e.target.value })}>{STEPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <button className="k" aria-label="Up one step" onClick={() => by(1)}><ChevronRight /></button><button className="k" aria-label={busy ? 'Stop seeking' : 'Seek up'} onClick={() => seek(1)}>{busy ? 'Stop' : <ChevronsRight />}</button></div>
    <div className="seg" role="group" aria-label="Mode">{[...new Set([...MODES, ...(r ? [r.mode] : [])])].map(m => <button key={m} className={m === r?.mode ? 'on' : ''} aria-pressed={m === r?.mode} onClick={() => mode(m, modeSpot(f, m))}>{m}</button>)}</div>
    <div className="bands" role="group" aria-label="Band">{BANDS.map(x => <button key={x} className={'k' + (x === b ? ' on' : '')} aria-pressed={x === b} aria-label={x} onClick={() => setBand(x)}>{x.slice(0, -1)}</button>)}</div>
    <button className="fold" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Fewer controls' : 'All radio controls'}{more ? <ChevronUp size={18} /> : <ChevronDown size={18} />}</button>
    {more && <Knobs />}
  </div>
}

const HEAD: [CtlGroup, string][] = [['rx', 'Receive'], ['filter', 'Filter'], ['tx', 'Transmit'], ['cw', 'CW'], ['fm', 'FM'], ['dial', 'Radio']]
/** What starts to send by itself has no place in a pocket. */
const fits = (c: Ctl) => !c.tx && c.id !== 'vox'
function Knobs() {
  const p = useS(s => s.panel)
  return <div className="knobs">{HEAD.map(([g, t]) => { const l = (p?.spec ?? []).filter(c => c.g === g && fits(c)), keys = l.filter(c => c.k === 'sw' || c.k === 'do'); return l.length > 0 && <section key={g}><h2>{t}</h2>
    {keys.length > 0 && <div className="keys">{keys.map(c => { const v = p!.vals[c.id]; return c.k === 'do' ? <button key={c.id} className="k sm" onClick={() => ask('ctlDo', c.id)}>{c.l}</button> : <button key={c.id} className={'k sm' + (v ? ' on' : '')} aria-pressed={!!v} disabled={v === undefined} onClick={() => ctl(c.id, v ? 0 : 1)}>{c.l}</button> })}</div>}
    {l.map(c => (c.k === 'lvl' ? <Level key={c.id} c={c} v={p!.vals[c.id]} /> : c.k === 'pick' ? <label key={c.id} className="lvl"><span>{c.l}</span><select value={p!.vals[c.id] ?? ''} onChange={e => ctl(c.id, +e.target.value)}>{c.opts!.map(([v, t2]) => <option key={v} value={v}>{t2}</option>)}</select></label> : null))}</section> })}</div>
}
export function Level({ c, v }: { c: Ctl; v?: number }) {
  const [mine, setMine] = useState<number | null>(null), q = useRef<{ next?: number; on?: ReturnType<typeof setTimeout>; off?: ReturnType<typeof setTimeout> }>({}), now = mine ?? v
  // the radio gets a few of the moves and always the last
  const move = (x: number) => { const t = q.current; setMine(x); t.next = x; clearTimeout(t.off); t.off = setTimeout(() => setMine(null), 1200); if (t.on) return; const f = () => { t.on = undefined; if (t.next !== undefined) { ctl(c.id, t.next); t.next = undefined; t.on = setTimeout(f, 90) } }; f() }
  return <label className="lvl"><span>{c.l}</span><input type="range" min={c.min} max={c.max} step={c.step ?? 1} value={now ?? c.min} disabled={v === undefined} onChange={e => move(+e.target.value)} /><output>{now === undefined ? '' : show(c, now)}</output></label>
}
