import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, Square } from 'lucide-react'
import { dlg, fail, freq, modeAt, radio, radioNr, setCfg, toast, two, useS, vfoOf } from '../store.ts'
import { MEM_MODE, MENU450, PMS, TONES, csvMem, memCsv, menuRaw, menuVal, peaks, sUnits, show, type Ctl, type CtlGroup, type MemCh, type MenuItem } from '../../core/control.ts'
import { D, Seg, Void, pick, save, spotIn, useSize, useView } from '../bits.tsx'
import { qsy, autoMode, setMode, spotOk, typeCall } from '../logic.ts'
import { SEEK, pass, seek, seekRange, seekStop, type SeekCfg } from '../seek.ts'
import { rpc } from '../rpc.ts'
import { Talk } from '../talk.tsx'
import { PowerKey } from '../power.tsx'

type Tab = 'knobs' | 'mem' | 'menu'
export default function Control() {
  const i = useS(s => s.act), nr = useS(s => radioNr(s.act, s)), p = useS(s => s.panels[nr - 1]), kind = useS(s => s.set.rigs[nr - 1].kind), r = useS(s => radio(s.act, s)), both = useS(s => two(s)), [tab, setTab] = useState<Tab>('knobs'), [ref, { w, h }] = useSize<HTMLDivElement>()
  useEffect(() => { const f = () => { rpc.watch(nr).catch(() => {}) }; f(); const t = setInterval(f, 4000); return () => clearInterval(t) }, [nr])
  if (kind === 'none') return <div className="p"><Void act="Set up a radio" run={() => dlg('settings', 'radio')}>Connect a radio and all its knobs show up here.</Void></div>
  const t = (tab === 'mem' && !p?.mem) || (tab === 'menu' && !p?.menu) ? 'knobs' : tab
  // the page buttons sit in the empty corner next to the frequency when the panel is short
  const tuck = r.connected && !both && h < 600 && w >= 900 && w < 1280
  return <div className={'p rc' + (tuck ? ' tuck' : '') + (t === 'knobs' ? ' knobs' : '')}>
    {(p?.mem || both) && <div className="bar">{both && <b>{r.name || `Radio ${nr}`}</b>}{p?.mem && <Seg label="Show" v={t} o={[['knobs', 'Controls'], ['mem', 'Memories'], ['menu', 'Radio menu']]} set={setTab} />}<span className="grow" />{!r.connected && <PowerKey nr={nr} />}</div>}
    {!r.connected && <p className="rc-off" role="status">{r.power === 'waking' ? 'Turning the radio on.' : r.error || (r.power === 'off' ? 'The radio is off.' : 'The radio is not answering.')} {!r.power && <button className="plain k-qso" onClick={() => dlg('settings', 'radio')}>Check the port</button>}</p>}
    <div className={'scroll pad' + (h < 560 ? ' low' : '') + (w >= 1280 ? ' wide' : '')} ref={ref}>{t === 'knobs' ? <Knobs i={i} nr={nr} spec={p?.spec ?? []} w={w} h={h} /> : t === 'mem' ? <Memories key={nr} i={i} nr={nr} /> : <Menus key={nr} nr={nr} />}</div>
  </div>
}
function Sure({ text, yes, run, end }: { text: string; yes: string; run: () => void; end: () => void }) { return <span className="row" role="alertdialog" aria-label={text}><span>{text}</span><button className="b sm main" autoFocus onClick={() => { end(); run() }}>{yes}</button><button className="b sm" onClick={end}>Cancel</button></span> }

// ---- controls
const HEAD: [CtlGroup, string][] = [['rx', 'Receive'], ['filter', 'Filter'], ['tx', 'Transmit'], ['cw', 'CW'], ['fm', 'FM'], ['dial', 'Radio']]
function Knobs({ i, nr, spec, w, h }: { i: number; nr: number; spec: Ctl[]; w: number; h: number }) {
  const [at, setAt] = useView<CtlGroup>('rc.group', 'rx'), l = HEAD.map(([g, n]) => ({ g, n, c: spec.filter(x => x.g === g && !UP.has(x.id)) })).filter(x => x.c.length || x.g === 'tx'), g1 = l.find(x => x.g === at) ?? l[0]
  const box = ({ g, n, c }: typeof g1) => <Group key={g} nr={nr} title={n} list={c} first={g === 'tx' ? <Send i={i} nr={nr} /> : null} />
  // with room for it show every group, otherwise one at a time
  const wide = w >= 1280, seek = <SeekBar i={i} nr={nr} />
  return <><div className="rc-top"><Needle nr={nr} /><Vfo i={i} nr={nr} spec={spec} />{wide && seek}</div>{!wide && seek}
    {h > (!wide ? 700 : l.length > 4 ? 480 : 355) || l.length < 2 ? <div className="rc-cols">{l.map(box)}</div> : <><div className="tabs" role="group" aria-label="Controls">{l.map(x => <button key={x.g} className={x === g1 ? 'on' : ''} aria-pressed={x === g1} onClick={() => setAt(x.g)}>{x.n}</button>)}</div><div className="rc-one">{box(g1)}</div></>}</>
}
/** these sit next to the frequency instead */
const UP = new Set(['copy', 'ab', 'vm', 'bandup', 'banddn', 'lock'])
const Group = memo(function Group({ nr, title, list, first }: { nr: number; title: string; list: Ctl[]; first?: ReactNode }) {
  const keys = list.filter(c => c.k === 'sw' || c.k === 'do' || c.k === 'lamp'), rows = list.filter(c => c.k === 'lvl' || c.k === 'pick')
  return <section className="rc-g" aria-label={title}><h3>{title}</h3>{(first || keys.length > 0) && <div className="rc-keys">{first}{keys.map(c => <Key key={c.id} nr={nr} c={c} />)}</div>}{rows.map(c => (c.k === 'lvl' ? <Level key={c.id} nr={nr} c={c} /> : <Pick key={c.id} nr={nr} c={c} />))}</section>
})
const useVal = (nr: number, id?: string) => useS(s => (id ? s.panels[nr - 1]?.vals[id] : undefined))
const setTo = (nr: number, id: string, v: number) => { rpc.ctl(nr, id, v).catch(fail) }
const press = (nr: number, c: Ctl) => { rpc.ctlDo(nr, c.id).then(x => { if (!x.ok) toast(x.why ?? 'The radio did not take that', 'warn') }).catch(fail) }
function Key({ nr, c }: { nr: number; c: Ctl }) {
  const v = useVal(nr, c.id)
  if (c.k === 'lamp') return <span className={'lamp' + (v ? ' bad' : '')}><i />{c.l}</span>
  if (c.k === 'do') return <button className={'b sm' + (c.tx ? ' rc-tx' : '')} title={[c.hint, c.tx && 'This transmits'].filter(Boolean).join('. ') || undefined} onClick={() => press(nr, c)}>{c.l}</button>
  return <button className={'b sm' + (v ? ' on' : '')} aria-pressed={!!v} disabled={v === undefined} title={c.hint} onClick={() => setTo(nr, c.id, v ? 0 : 1)}>{c.l}</button>
}
function Level({ nr, c }: { nr: number; c: Ctl }) {
  const v = useVal(nr, c.id), of = useVal(nr, c.of), [mine, setMine] = useState<number | null>(null), t = useRef<{ next?: number; on?: ReturnType<typeof setTimeout>; off?: ReturnType<typeof setTimeout> }>({})
  // a slider makes many small moves, the radio gets a few of them and always the last
  const move = (x: number) => { const q = t.current; setMine(x); q.next = x; clearTimeout(q.off); q.off = setTimeout(() => setMine(null), 1200); if (!q.on) { setTo(nr, c.id, x); q.next = undefined; q.on = setTimeout(function again() { q.on = undefined; if (q.next !== undefined) { setTo(nr, c.id, q.next); q.next = undefined; q.on = setTimeout(again, 80) } }, 80) } }
  const now = mine ?? v
  return <label className={'rc-row' + (c.of && !of ? ' idle' : '')} title={c.hint}><span>{c.l}</span><input type="range" min={c.min} max={c.max} step={c.step} value={now ?? c.min} disabled={v === undefined} onChange={e => move(+e.target.value)} onWheel={e => { if (now !== undefined && document.activeElement === e.currentTarget) move(Math.max(c.min!, Math.min(c.max!, now + (e.deltaY < 0 ? 1 : -1) * (c.step ?? 1)))) }} /><output>{now === undefined ? '' : show(c, now)}</output></label>
}
function Pick({ nr, c }: { nr: number; c: Ctl }) {
  const v = useVal(nr, c.id)
  return <div className="rc-row pick" title={c.hint}><span>{c.l}{c.hint === 'dB' || c.hint === 'Hz' ? `, ${c.hint}` : ''}</span>{c.opts!.length > 6 ? <select aria-label={c.l} value={v ?? ''} disabled={v === undefined} onChange={e => setTo(nr, c.id, +e.target.value)}>{c.opts!.map(([k, l]) => <option key={k} value={k}>{l} {c.unit}</option>)}</select> : <div className="seg" role="group" aria-label={c.l}>{c.opts!.map(([k, l]) => <button key={k} className={k === v ? 'on' : ''} aria-pressed={k === v} disabled={v === undefined} onClick={() => setTo(nr, c.id, k)}>{l}</button>)}</div>}</div>
}
function Send({ i, nr }: { i: number; nr: number }) {
  const on = useS(s => radio(i, s).ptt || s.tx.nr === nr)
  return <button className={'b sm rc-tx' + (on ? ' live' : '')} aria-pressed={on} title="Hold the radio in transmit" onClick={() => { rpc.ptt(nr, !on, modeAt(i)).then(x => { if (!x.ok) toast(x.why ?? '', 'warn') }).catch(fail) }}>{on ? 'Stop sending' : 'Transmit'}</button>
}

const DIG = [1e7, 1e6, 1e5, 1e4, 1e3, 100, 10]
function Vfo({ i, nr, spec }: { i: number; nr: number; spec: Ctl[] }) {
  const f = useS(s => freq(i, s)), r = useS(s => radio(i, s)), v = useS(s => vfoOf(i, s)), mode = useS(s => modeAt(i, s)), to = useRef({ f: 0, t: 0 })
  const spin = (by: number) => { const b = Date.now() - to.current.t < 700 ? to.current.f : f; const n = Math.max(30000, b + by); to.current = { f: n, t: Date.now() }; qsy(i, n) }
  const s = String(Math.floor(f / 10)).padStart(7, ' '), has = (id: string) => spec.find(c => c.id === id), extra = ['copy', 'ab', 'vm', 'banddn', 'bandup', 'lock'].map(has).filter(c => !!c)
  return <div className="rc-vfo">
    <div className="row"><b className="rc-ab">{v}</b><div className="rc-fq" role="group" aria-label={`${(f / 1000).toFixed(2)} kHz. Scroll over a digit to tune it.`} title="Scroll over a digit to tune it">{[...s].map((c, k) => <span key={k}><span className="rc-dig" onWheel={e => spin((e.deltaY < 0 ? 1 : -1) * DIG[k])} onClick={e => { const b = e.currentTarget.getBoundingClientRect(); spin((e.clientY < b.top + b.height / 2 ? 1 : -1) * DIG[k]) }}><D v={c} /></span>{(k === 1 || k === 4) && c !== ' ' && <D v="." />}</span>)}</div>
      <button className="plain rc-other" title="Swap VFO A and B" onClick={() => { rpc.swapVfo(nr).catch(fail) }}><b>{v === 'A' ? 'B' : 'A'}</b> <D v={((v === 'A' ? r.freqB : r.freqA) / 1000).toFixed(2)} /></button></div>
    <div className="rc-keys"><AutoKey i={i} />{['LSB', 'USB', 'CW', 'CWR', 'AM', 'FM', 'RTTY'].map(m => <button key={m} className={'b sm' + (mode === m ? ' on' : '')} aria-pressed={mode === m} onClick={() => setMode(i, m)}>{m === 'CWR' ? 'CW-R' : m}</button>)}</div>
    <div className="rc-keys"><button className="b sm" onClick={() => { rpc.vfo(nr, v === 'A' ? 'B' : 'A').catch(fail) }}>A/B</button><button className="b sm" onClick={() => { rpc.swapVfo(nr).catch(fail) }}>Swap</button>{extra.map(c => <Key key={c.id} nr={nr} c={c} />)}<button className={'b sm' + (r.split ? ' on' : '')} aria-pressed={r.split} onClick={() => { rpc.split(nr, !r.split).catch(fail) }}>Split</button>
      <span className="step"><button aria-label="RIT down" onClick={() => { rpc.rit(nr, r.rit - 10, true).catch(fail) }}>-</button><button className={r.ritOn ? 'k-mult' : ''} title="RIT on and off" onClick={() => { rpc.rit(nr, r.rit, !r.ritOn).catch(fail) }}>RIT {r.rit > 0 ? '+' : ''}{r.rit}</button><button aria-label="RIT up" onClick={() => { rpc.rit(nr, r.rit + 10, true).catch(fail) }}>+</button></span>{r.rit !== 0 && <button className="b sm" onClick={() => { rpc.rit(nr, 0, false).catch(fail) }}>Clear RIT</button>}</div>
  </div>
}

function AutoKey({ i }: { i: number }) {
  const a = useS(s => radio(i, s).auto), on = useS(s => s.set.auto.on)
  return <button className={'b sm rc-auto' + (on ? (a === 'held' ? ' held' : ' on') : '')} aria-pressed={on} title={!on ? 'Mode and filter follow the part of the band' : a === 'held' ? 'Waiting, you picked this mode. It starts again in the next part of the band, or press now' : 'Mode and filter follow the part of the band. Press to turn it off'} onClick={() => autoMode(i)}>{a === 'held' ? 'Auto waits' : 'Auto'}</button>
}

// ---- meter
const at = (x: number, r: number) => { const a = (-46 + x * 92) * Math.PI / 180; return [120 + Math.sin(a) * r, 142 - Math.cos(a) * r] }
const SX = (db: number) => (db <= 0 ? ((db + 54) / 54) * 0.55 : 0.55 + (db / 60) * 0.45)
const SM: [string, number][] = [['1', -48], ['3', -36], ['5', -24], ['7', -12], ['9', 0], ['+20', 20], ['+40', 40], ['+60', 60]]
const PM: [string, number][] = [['0', 0], ['10', 10], ['25', 25], ['50', 50], ['75', 75], ['100', 100]]
const PX = (w: number) => Math.min(1.03, Math.sqrt(w / 100))
function Needle({ nr }: { nr: number }) {
  const m = useS(s => s.meter[nr]), up = useS(s => !!s.radios[nr - 1]?.connected), tx = m?.s === undefined && m?.po !== undefined, x = !m || !up ? 0 : tx ? PX(m.po ?? 0) : Math.max(0, SX(m.s ?? -54)), arc = (r: number, a: number, b: number) => { const p = at(a, r), q = at(b, r); return `M${p[0]} ${p[1]}A${r} ${r} 0 0 1 ${q[0]} ${q[1]}` }
  const marks = (l: [string, number][], fx: (n: number) => number, r: number, on: boolean, below = false) => <g opacity={on ? 1 : 0.45}>{l.map(([t, n]) => { const a = at(fx(n), r), b = at(fx(n), r + (below ? -6 : 6)), c = at(fx(n), r + (below ? -15 : 15)); return <g key={t}><line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={t[0] === '+' ? '#ab2318' : '#2a2416'} strokeWidth={1.5} /><text x={c[0]} y={c[1] + 3} textAnchor="middle" fontSize={10} fontWeight={500} fill={t[0] === '+' ? '#ab2318' : '#2a2416'}>{t}</text></g> })}</g>
  return <figure className="rc-meter" aria-label={!m || !up ? 'Meter' : tx ? `${Math.round(m.po ?? 0)} watts` : sUnits(m.s ?? -54)}><svg viewBox="0 0 240 112" aria-hidden="true">
    <path d={arc(108, 0, 0.55)} fill="none" stroke="#2a2416" strokeWidth={1.5} /><path d={arc(108, 0.55, 1)} fill="none" stroke="#ab2318" strokeWidth={3} /><path d={arc(100, 0, 1)} fill="none" stroke="#2a2416" />
    {marks(SM, SX, 108, !tx)}{marks(PM, PX, 100, tx, true)}<text x={14} y={105} fontSize={11} fontWeight={500} fill="#2a2416">{!m || !up ? '' : tx ? `${Math.round(m.po ?? 0)} W` : sUnits(m.s ?? -54)}</text>{tx && <text x={226} y={105} fontSize={11} fontWeight={500} textAnchor="end" fill={(m.swr ?? 1) > 2.5 ? '#ab2318' : '#2a2416'}>SWR {(m.swr ?? 1).toFixed(1)}, ALC {Math.round(m.alc ?? 0)}%</text>}
    <g className="rc-needle" style={{ transform: `rotate(${-46 + x * 92}deg)` }}><line x1={120} x2={120} y1={142} y2={32} stroke="#cf2f20" strokeWidth={2} /></g></svg></figure>
}

// ---- seek
const STAY: [number, string][] = [[0, 'Stay there'], [3, 'Move on after 3 s'], [6, 'Move on after 6 s'], [10, 'Move on after 10 s'], [20, 'Move on after 20 s']]
function SeekBar({ i, nr }: { i: number; nr: number }) {
  const raw = useS(s => s.set.view.seek as Partial<SeekCfg> | undefined), c = useMemo(() => ({ ...SEEK, ...raw }), [raw]), up = (p: Partial<SeekCfg>) => { setCfg(s => { s.view.seek = { ...c, ...p } }) }, v = useS(s => s.seek[nr]), f = useS(s => freq(i, s)), mode = useS(s => modeAt(i, s)), all = useS(s => s.spots), ok = useS(s => !!s.radios[nr - 1]?.connected), [more, setMore] = useView('seek.more', false)
  const [lo, hi] = v?.on ? [v.lo, v.hi] : seekRange(i, c), on = !!v?.on, [ref, { w, h }] = useSize<HTMLDivElement>(), px = (z: number) => ((z - lo) / (hi - lo)) * w
  const pts = useMemo(() => (v ? [...v.pts].filter(p => p[0] >= lo && p[0] <= hi).sort((a, b) => a[0] - b[0]) : []), [v, lo, hi])
  const found = useMemo(() => { const l = pts.length > 8 ? peaks(pts, c.over, v?.floor) : []; return l.map(p => { const sp = [...all.values()].filter(s => Math.abs(s.freq - p.f) < 700 && !s.busy && spotOk(s)).sort((a, b) => Math.abs(a.freq - p.f) - Math.abs(b.freq - p.f))[0]; return { ...p, call: sp?.call ?? '' } }) }, [pts, c.over, v?.floor, all])
  const y = (d: number) => h - 17 - Math.max(0, Math.min(1, (d + 54) / 96)) * (h - 32), base = h - 17, per = (hi - lo) / 1000 / Math.max(1, w / 74), st = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000].find(x => x >= per) ?? 5000
  const path = useMemo(() => { if (!pts.length || !w) return ''; let d = '', last = -1; const gap = Math.max(...[2500, (hi - lo) / 60]); for (const [z, q] of pts) { d += last < 0 || z - last > gap ? `${last < 0 ? '' : `L${px(last)} ${base}`}M${px(z)} ${base}L${px(z)} ${y(q)}` : `L${px(z)} ${y(q)}`; last = z } return d + `L${px(last)} ${base}` }, [pts, w, h, lo, hi])
  const lim = v && pts.length > 5 ? y(v.floor + c.over) : 0
  let end = -9
  return <section className="rc-seek" aria-label="Seek">
    <div className="rc-keys"><button className="b" disabled={!ok} title="Look for the next signal below" onClick={() => seek(i, -1)}><ArrowLeft size={15} />Seek down</button><button className="b" disabled={!ok} title="Look for the next signal above" onClick={() => seek(i, 1)}>Seek up<ArrowRight size={15} /></button><button className="b" disabled={!ok} title="Go over the range once and mark every signal" onClick={() => seek(i, 1, true)}>Sweep</button>{on ? <button className="b main" onClick={() => seekStop(i)}><Square size={12} fill="currentColor" />Stop</button> : v?.found && Math.abs(v.found - f) < 300 ? <button className="b" title="Do not stop here again" onClick={() => pass(i)}>Pass over this one</button> : null}
      <span className="dim cut" role="status">{on ? (v.found && Math.abs(v.found - f) < 300 ? `Signal on ${(v.found / 1000).toFixed(1)}` : v.sweep ? 'Sweeping' : 'Looking') : v?.why || (v?.found && Math.abs(v.found - f) < 300 ? `Stopped on ${(v.found / 1000).toFixed(1)}` : '')}</span><span className="grow" />
      <select aria-label="Where to look" value={c.where} onChange={e => up({ where: e.target.value as SeekCfg['where'], ...(e.target.value === 'own' ? { lo: Math.round(lo / 1000), hi: Math.round(hi / 1000) } : {}) })}><option value="part">This part of the band</option><option value="band">Whole band</option><option value="own">My own range</option></select>
      <select aria-label="On a signal" value={c.stay} onChange={e => up({ stay: +e.target.value })}>{STAY.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select><button className="b sm" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Less' : 'More'}</button></div>
    {(more || c.where === 'own') && <div className="rc-more">{c.where === 'own' && <><label>From <Khz v={c.lo} set={lo => up({ lo })} /></label><label>to <Khz v={c.hi} set={hi => up({ hi })} /> kHz</label></>}{more && <><label title="Lower finds weaker signals, higher skips more noise">Louder than noise by <input type="range" min={3} max={36} step={1} value={c.over} onChange={e => up({ over: +e.target.value })} /> <output>{c.over} dB</output></label><label>Step <select value={c.step} onChange={e => up({ step: +e.target.value })}><option value={0}>Fits the mode</option>{[50, 100, 200, 500, 1000, 2500, 5000, 10000].map(s => <option key={s} value={s}>{s < 1000 ? `${s} Hz` : `${s / 1000} kHz`}</option>)}</select></label><label>Speed <select value={c.dwell} onChange={e => up({ dwell: +e.target.value })}><option value={30}>Fast</option><option value={60}>Normal</option><option value={150}>Careful</option></select></label><label className="chk"><input type="checkbox" checked={c.worked} onChange={e => up({ worked: e.target.checked })} />Pass over stations I worked</label><label className="chk" title="The meter falls back quicker, so weak signals next to strong ones are not missed"><input type="checkbox" checked={c.fast} onChange={e => up({ fast: e.target.checked })} />Fast AGC meanwhile</label></>}</div>}
    <div className="plate rc-strip" ref={ref} title="Click to tune" onClick={e => { const [x] = spotIn(e, e.currentTarget), z = lo + (x / w) * (hi - lo), p = found.filter(q => Math.abs(px(q.f) - x) < 9).sort((a, b) => Math.abs(px(a.f) - x) - Math.abs(px(b.f) - x))[0]; qsy(i, p ? p.f : Math.round(z / 100) * 100); if (p?.call) typeCall(i, p.call) }}>{w > 0 && <svg aria-hidden="true">
      {Array.from({ length: Math.min(60, Math.floor(hi / 1000 / st) - Math.ceil(lo / 1000 / st) + 1) }, (_, k) => (Math.ceil(lo / 1000 / st) + k) * st).map(k => <g key={k}><line x1={px(k * 1000)} x2={px(k * 1000)} y1={base} y2={base + 4} stroke="#2a2416" /><text x={Math.max(16, Math.min(w - 16, px(k * 1000)))} y={h - 3} fontSize={10.5} textAnchor="middle">{k}</text></g>)}
      <line x1={0} x2={w} y1={base} y2={base} stroke="#2a2416" />{path && <path d={path} fill="#2a6a72" fillOpacity={0.55} stroke="#1f5560" strokeWidth={1} />}{lim > 0 && <line x1={0} x2={w} y1={lim} y2={lim} stroke="#8a5a1a" strokeDasharray="3 4" />}
      {found.map(p => { const x = px(p.f), t = p.call || (p.f / 1000).toFixed(1), free = x - 18 > end; if (free) end = x + t.length * 6 - 8; return <g key={p.f}><path d={`M${x - 4} ${y(p.db) - 8}h8l-4 6z`} fill="#ab2318" />{free && <text x={Math.max(18, Math.min(w - 20, x))} y={Math.max(10, y(p.db) - 11)} fontSize={10.5} fontWeight={500} textAnchor="middle">{t}</text>}</g> })}
      {f >= lo && f <= hi && <rect x={px(f) - 1} y={0} width={2.5} height={base} fill="#cf2f20" />}{!pts.length && <text x={Math.abs(px(f) - w / 2) < 185 && w > 420 ? (px(f) < w / 2 ? Math.min(w - 170, px(f) + 185) : Math.max(170, px(f) - 185)) : w / 2} y={h / 2 - 2} textAnchor="middle" fontSize={12.5}>{ok ? `Sweep draws the band here. ${mode} from ${Math.round(lo / 1000)} to ${Math.round(hi / 1000)}.` : ''}</text>}</svg>}</div>
  </section>
}
function Khz({ v, set }: { v: number; set: (v: number) => void }) { const [t, setT] = useState<string | null>(null); const ok = () => { const n = +(t ?? ''); if (t && n >= 30 && n <= 60000) set(n); setT(null) }; return <input style={{ width: 84 }} inputMode="decimal" value={t ?? v} onChange={e => setT(e.target.value)} onBlur={ok} onKeyDown={e => { if (e.key === 'Enter') ok() }} /> }

// ---- memories
const kept: Record<number, Map<number, MemCh>> = {}
function Memories({ i, nr }: { i: number; nr: number }) {
  const [m, setM] = useState(kept[nr] ?? new Map<number, MemCh>()), [busy, setBusy] = useState(''), [to, setTo2] = useState(''), [q, setQ] = useState(''), [ask, setAsk] = useState<{ text: string; yes: string; run: () => void } | null>(null), [names, setNames] = useView<Record<string, string>>('mem.names', {}), f = useS(s => freq(i, s)), r = useS(s => radio(i, s)), mode = useS(s => radio(i, s).mode), off = useRef(false)
  useEffect(() => () => { off.current = true }, [])
  useEffect(() => { off.current = false }, [])
  const put = (n: Map<number, MemCh>) => { kept[nr] = n; setM(n) }
  const read = async () => { const n = new Map<number, MemCh>(); try { for (let a = 1; a <= 504 && !off.current; a += 24) { setBusy(`Reading ${a} to ${Math.min(504, a + 23)} of 504`); for (const c of await rpc.memRead(nr, a, Math.min(504, a + 23))) n.set(c.n, c); put(new Map(n)) } } catch (e) { fail(e) } setBusy('') }
  const write = async (l: MemCh[]) => { const n = new Map(kept[nr] ?? m); let bad = 0; try { for (const [k, c] of l.entries()) { setBusy(`Writing ${k + 1} of ${l.length}`); if (await rpc.memWrite(nr, c)) n.set(c.n, c); else bad++ } } catch (e) { fail(e) } put(n); setBusy(''); if (bad) toast(`${bad} channels did not take`, 'warn'); else toast(l.length === 1 ? `Stored in ${l[0].n}` : `${l.length} channels stored`) }
  const store = async () => { const n = +to; if (!(n >= 1 && n <= 504)) return toast('Pick a channel from 1 to 504', 'warn'); const c: MemCh = { n, freq: f, mode: mode in MEM_MODE ? mode : 'USB', rit: r.rit, ritOn: r.ritOn, ct: 0, tone: 0, shift: 0 }; try { const old = m.get(n) ?? (await rpc.memRead(nr, n, n))[0]; if (old) setAsk({ text: `Channel ${n} holds ${(old.freq / 1000).toFixed(1)} ${old.mode}. Replace it?`, yes: 'Replace', run: () => { write([c]) } }); else await write([c]) } catch (e) { fail(e) } }
  const load = async () => { const x = await pick('.csv'); if (!x) return; const g = csvMem(await x.text()); if (!g.mems.length) return toast('No channels in that file', 'warn'); setAsk({ text: `Write ${g.mems.length} channels to the radio? What is in them now is replaced.${g.bad ? ` ${g.bad} lines could not be read.` : ''}`, yes: 'Write', run: () => { setNames({ ...names, ...g.names }); write(g.mems) } }) }
  const l = [...m.values()].sort((a, b) => a.n - b.n).filter(c => !q || `${c.n} ${(c.freq / 1000).toFixed(1)} ${c.mode} ${names[c.n] ?? ''}`.toLowerCase().includes(q.toLowerCase()))
  return <div className="col"><div className="rc-keys"><button className={'b' + (m.size ? '' : ' main')} disabled={!!busy} onClick={read}>{m.size ? 'Read again' : 'Read from the radio'}</button><label className="row">Store {(f / 1000).toFixed(1)} {mode} in <input style={{ width: 84 }} inputMode="numeric" placeholder="1 to 504" value={to} onChange={e => setTo2(e.target.value.replace(/\D/g, ''))} onKeyDown={e => { if (e.key === 'Enter') store() }} /></label><button className="b" disabled={!!busy || !to} onClick={store}>Store</button><span className="grow" />{m.size > 0 && <><input aria-label="Find a channel" placeholder="Find" style={{ width: 110 }} value={q} onChange={e => setQ(e.target.value)} /><button className="b sm" onClick={() => save('memories.csv', memCsv([...m.values()].sort((a, b) => a.n - b.n), names))}>Save to file</button></>}<button className="b sm" disabled={!!busy} onClick={load}>Load from file</button></div>
    {ask && <Sure {...ask} end={() => setAsk(null)} />}{busy && <p className="dim" role="status">{busy}</p>}
    {l.length > 0 ? <table><thead><tr><th className="num">Channel</th><th className="num">kHz</th><th>Mode</th><th>Name</th><th>Tone</th><th>Shift</th><th /></tr></thead><tbody>{l.map(c => <tr key={c.n}><td className="num">{PMS[c.n] ?? c.n}</td><td className="num"><D v={(c.freq / 1000).toFixed(2)} /></td><td>{c.mode}</td><td><input className="rc-name" aria-label={`Name of channel ${c.n}`} defaultValue={names[c.n] ?? ''} key={names[c.n] ?? ''} onBlur={e => { if (e.target.value !== (names[c.n] ?? '')) setNames({ ...names, [c.n]: e.target.value }) }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} /></td><td>{c.ct ? `${TONES[c.tone]} ${c.ct === 1 ? 'squelch' : ''}` : ''}</td><td>{['', 'Plus', 'Minus'][c.shift]}</td><td><button className="b sm" onClick={() => { qsy(i, c.freq); setMode(i, c.mode === 'DATA-U' ? 'USB' : c.mode === 'DATA-L' ? 'LSB' : c.mode === 'FM-N' ? 'FM' : c.mode) }}>Tune</button> <button className="b sm" title="Switch the radio itself to this memory" onClick={() => { rpc.memRecall(nr, c.n).catch(fail) }}>Recall</button></td></tr>)}</tbody></table> : !busy && <p className="dim">{q ? 'No channel matches.' : 'Reading all 504 channels takes up to a minute. Names are kept in HamDesk, the radio does not hand them over.'}</p>}</div>
}

// ---- the radio's own menu
const menus: Record<number, Record<number, string>> = {}
function Menus({ nr }: { nr: number }) {
  const [v, setV] = useState(menus[nr] ?? {}), [busy, setBusy] = useState(false), [q, setQ] = useState(''), [ask, setAsk] = useState<{ text: string; yes: string; run: () => void } | null>(null), off = useRef(false)
  const keep = (x: Record<number, string>) => { menus[nr] = x; if (!off.current) setV(x) }
  const read = async () => { setBusy(true); const o: Record<number, string> = {}; try { for (let k = 0; k < MENU450.length && !off.current; k += 8) { Object.assign(o, await rpc.menuRead(nr, MENU450.slice(k, k + 8).map(m => m.n))); keep({ ...o }) } } catch (e) { fail(e) } setBusy(false) }
  useEffect(() => { off.current = false; if (!menus[nr]) read(); return () => { off.current = true } }, [])
  const set = async (m: MenuItem, raw: string) => { try { const got = await rpc.menuWrite(nr, m.n, raw); if (got !== null) keep({ ...menus[nr], [m.n]: got }); if (got !== raw) toast(`${m.l} did not change`, 'warn') } catch (e) { fail(e) } }
  const load = async () => { const f = await pick('.json'); if (!f) return; let j: Record<string, string>; try { j = (JSON.parse(await f.text()) as { menu: Record<string, string> }).menu ?? {} } catch { return toast('That is not a saved radio menu', 'warn') } const l = MENU450.filter(m => !m.ro && j[m.n] && v[m.n] && j[m.n] !== v[m.n] && j[m.n].length === v[m.n].length); if (!l.length) return toast('Nothing in that file is different'); setAsk({ text: `Change ${l.length} menu items on the radio?`, yes: 'Change', run: async () => { for (const m of l) await set(m, j[m.n]); toast(`${l.length} items sent`) } }) }
  const l = MENU450.filter(m => v[m.n] !== undefined && (!q || `${m.l} ${m.g} ${m.n}`.toLowerCase().includes(q.toLowerCase()))), g = [...new Set(l.map(m => m.g))]
  return <div className="col"><div className="rc-keys"><input aria-label="Find a menu item" placeholder="Find a menu item" value={q} onChange={e => setQ(e.target.value)} /><button className="b sm" disabled={busy} onClick={read}>{busy ? 'Reading' : 'Read again'}</button><span className="grow" /><button className="b sm" disabled={busy} onClick={() => save('radio-menu.json', JSON.stringify({ menu: v }, null, 1))}>Save to file</button><button className="b sm" disabled={busy} onClick={load}>Load from file</button></div>{ask && <Sure {...ask} end={() => setAsk(null)} />}
    <div className="rc-cols">{g.map(x => <section key={x} className="rc-g" aria-label={x}><h3>{x}</h3>{l.filter(m => m.g === x).map(m => <Item key={m.n} m={m} raw={v[m.n]} set={r => set(m, r)} />)}</section>)}</div>{!l.length && !busy && <p className="dim">{q ? 'Nothing matches.' : 'The radio gave no menu items. Check that it is on, then read again.'}</p>}</div>
}
function Item({ m, raw, set }: { m: MenuItem; raw: string; set: (raw: string) => void }) {
  const [t, setT] = useState<string | null>(null), n = +menuVal(raw), k = m.mul ?? 1, dp = k < 1 ? 1 : 0
  const ok = () => { if (t === null) return; const x = Math.round(+t / k); setT(null); if (t.trim() && !Number.isNaN(x) && x !== n) set(menuRaw(Math.max(m.min!, Math.min(m.max!, x)), raw)) }
  return <label className="rc-row rc-item" title={m.ro ?? `Menu ${m.n}`}><span>{m.l}</span>{m.opts ? <select value={String(n)} disabled={!!m.ro} onChange={e => set(menuRaw(+e.target.value, raw))}>{!m.opts.some(o => o[0] === String(n)) && <option value={String(n)}>{raw}</option>}{m.opts.map(([a, b]) => <option key={a} value={a}>{b}</option>)}</select> : <span className="row"><input inputMode="numeric" value={t ?? (n * k).toFixed(dp)} onChange={e => setT(e.target.value)} onBlur={ok} onKeyDown={e => { if (e.key === 'Enter') ok(); if (e.key === 'Escape') setT(null) }} /><span className="dim">{n === 0 && m.zero ? m.zero : m.unit}</span></span>}</label>
}
