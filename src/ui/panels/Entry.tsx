import { useRef, useEffect, useMemo } from 'react'
import { Minus, Plus, Repeat, X } from 'lucide-react'
import { bandAt, cty, freq, get, grpAt, histMap, modeAt, put, radio, radioNr, setCfg, two, useS, dlg } from '../store.ts'
import * as L from '../logic.ts'
import { panels } from '../layout.ts'
import { CallCard } from '../callcard.tsx'
import { Joins } from './more.tsx'
import { isCall } from '../../core/call.ts'
import { checkField } from '../../core/contest.ts'
import { bearing, distance, gridToLL, isGrid, sunTimes } from '../../core/geo.ts'
import { D, Seg, hz, menu, utc } from '../bits.tsx'
import { scpIx } from '../store.ts'

const inputs = new Map<string, HTMLInputElement>()
L.foc.f = (i, k) => requestAnimationFrame(() => { const el = inputs.get(i + k); if (el && !get().dlg) { el.ownerDocument.defaultView?.focus(); el.focus(); if (k !== 'call') el.select(); else el.setSelectionRange(el.value.length, el.value.length) } })
L.foc.now = i => { const el = inputs.get(i + 'call'); if (el) { el.ownerDocument.defaultView?.focus(); el.focus(); el.setSelectionRange(el.value.length, el.value.length) } }
L.foc.sel = (i, a, z) => { setTimeout(() => { const el = inputs.get(i + 'call'); el?.focus(); el?.setSelectionRange(a, z) }, 30) }
L.foc.at = i => { const el = inputs.get(i + 'call'); return [el?.selectionStart ?? 0, el?.selectionEnd ?? 0] }

export default function Entry({ i }: { i: number }) {
  const e = useS(s => s.en[i]), act = useS(s => s.act === i || !two(s)), eng = useS(s => s.eng), rev = useS(s => s.rev), set = useS(s => s.set), band = useS(s => bandAt(i, s)), mode = useS(s => modeAt(i, s)), g = useS(s => grpAt(i, s)), f = useS(s => freq(i, s))
  const sending = useS(s => s.sending), flags = useS(s => s.cqRepeat), duel = useS(s => s.dueling), nr = useS(s => radioNr(i, s)), wpm = useS(s => s.wpm[radioNr(i, s) - 1]), tx = useS(s => s.tx.nr === radioNr(i, s)), rname = useS(s => radio(i, s).name), info = useS(s => s.info), rec = useS(s => s.recording), spots = useS(s => s.spotRev)
  useEffect(() => { L.focus(get().act) }, [])
  const chk = useMemo(() => L.checkNow(i), [e.call, e.x, band, mode, rev])
  const near = useMemo(() => (e.call ? null : L.nearSpot(i)), [e.call, f, band, spots])
  const kind = !e.call || !chk ? '' : chk.dupe ? 'dupe' : !chk.ok ? 'no' : chk.newMults.length > 1 ? 'dbl' : chk.newMults.length ? 'mult' : 'qso'
  const nx = set.esm.on ? L.nextEsm(i) : null, m = L.msgsFor(i), fs = L.fields()
  const root = useRef<HTMLDivElement>(null), shape = fs.map(x => x.k).join() + set.look.density + set.look.scale + set.look.fkeys + set.look.big + set.look.bold + set.lookup.on
  useEffect(() => {
    const fit = () => { const el = root.current; if (el && el.scrollHeight > el.clientHeight + 2) panels.grow(i ? 'entry2' : 'entry', el.scrollHeight + 31) }
    const t = setTimeout(fit, 60); window.addEventListener('fit-entry', fit)
    return () => { clearTimeout(t); window.removeEventListener('fit-entry', fit) }
  }, [shape, !eng])
  if (!eng) return <div className="p"><div className="void"><h2>Start a log</h2><p>Pick a contest, check your exchange, and you are ready to work people.</p><button className="b main" onClick={() => dlg('newlog')}>Start a log</button><button className="b" onClick={() => dlg('import')}>Bring one in from another logger</button><Joins /></div></div>
  const box = (k: string) => ({ ref: (el: HTMLInputElement | null) => { if (el) inputs.set(i + k, el); else inputs.delete(i + k) }, onFocus: () => { if (get().act !== i || get().en[i].focus !== k) { put({ act: i as 0 | 1 }); put(s => { const en = [...s.en] as typeof s.en; en[i] = { ...en[i], focus: k }; return { en } }) } }, autoComplete: 'off', spellCheck: false, autoCorrect: 'off' })
  return <div ref={root} className={'p entry' + (act ? '' : ' off')} data-entry={i}>
    <div className="row wrap" style={{ rowGap: 5 }}>
      <Seg v={e.run ? 'run' : 'sp'} o={[['run', 'Run'], ['sp', 'S&P']]} set={v => { L.setRun(i, v === 'run'); L.focus(i) }} label="Operating mode" />
      <button className={'b sm' + (set.esm.on ? ' on' : '')} title="Enter sends the next message (Ctrl M)" onClick={() => { setCfg(s => { s.esm.on = !s.esm.on }); L.focus(i) }}>Enter sends</button>
      <button className={'b sm' + (flags || duel ? ' on' : '')} title="Repeat CQ (Alt R)" onClick={() => { const on = !get().cqRepeat; put({ cqRepeat: on, dueling: false }); if (on && !get().sending) L.fkey(i, 1); L.focus(i) }}><Repeat size={13} />{duel ? 'Dueling CQ' : `CQ every ${set.cw.cqRepeat} s`}</button>
      {g === 'CW' && <span className="step"><button aria-label="Slower" onClick={() => L.setWpm(nr, wpm - set.cw.step)}><Minus size={13} /></button><b><D v={wpm} /> wpm</b><button aria-label="Faster" onClick={() => L.setWpm(nr, wpm + set.cw.step)}><Plus size={13} /></button></span>}
      {rec && <span className="lamp tx"><i />Recording {rec}</span>}
      <span className="grow" />
      {two() && <span className={'lamp' + (tx ? ' tx' : '')}><i />{set.so === 'SO2R' ? rname || `Radio ${nr}` : i ? 'VFO B' : 'VFO A'} {hz(f)}</span>}
      {info?.rover && <button className="chip" onClick={() => dlg('rover')}>In {info.countyLine?.length ? info.countyLine.join('/') : info.rover}</button>}
      <button className="plain dim" title="Change operator (Ctrl O)" onClick={() => dlg('operator')}>Op {L.opName()}</button>
    </div>
    <div className="line">
      <label className="fld"><span>Call{near ? `, ${near.call} is here` : ''}</span><input className={'big call k-' + kind} {...box('call')} placeholder={near?.call ?? ''} value={e.call} onChange={x => { const v = x.target.value, at = x.target.selectionStart; L.typeCall(i, v); requestAnimationFrame(() => { const el = inputs.get(i + 'call'); if (el && at !== null && at < v.length) el.setSelectionRange(at, at) }) }} aria-label="Call" /></label>
      {!eng.def.noRst && <><label className="fld"><span>Sent</span><input className="big rst" {...box('#s')} value={e.rstS} placeholder={L.RSTS[g]} onChange={x => L.typeField(i, '#s', x.target.value)} /></label><label className="fld"><span>Rcvd</span><input className="big rst" {...box('#r')} value={e.rstR} placeholder={L.RSTS[g]} onChange={x => L.typeField(i, '#r', x.target.value)} /></label></>}
      {fs.map(q => { const v = e.x[q.k] ?? '', bad = v && checkField(q, L.clean(q, v)); return <label className="fld" key={q.k}><span title={q.list ? q.list.join(' ') : undefined}>{q.label}{q.opt ? ' (optional)' : ''}</span><input className={'big' + (v && !e.man.includes(q.k) ? ' auto' : '') + (bad ? ' bad' : '')} title={bad || undefined} style={{ width: Math.max(68, (q.w ?? 6) * 21 + 22) }} {...box(q.k)} value={v} onChange={x => L.typeField(i, q.k, x.target.value)} /></label> })}
      <div className="row" style={{ height: 46 }}><button className="b main" onClick={() => { L.log(i); L.focus(i) }}>Log</button><button className="b" title="Clear (Ctrl W)" onClick={() => L.wipe(i)}>Clear</button></div>
    </div>
    <Say i={i} kind={kind} />
    <CallCard i={i} />
    {set.look.fkeys !== 'off' && <div className={'fkeys' + (set.look.fkeys === 'six' ? ' six' : '')}>{m.slice(0, set.look.fkeys === 'six' ? 6 : 12).map((k, n) => <button key={n} className={'fk' + (nx?.keys.includes(n + 1) ? ' next' : '') + (sending?.i === i && sending.key === n + 1 ? ' down' : '') + (k.text ? '' : ' empty')} title={k.text || 'Empty'} onClick={() => { L.fkey(i, n + 1); L.focus(i) }} onContextMenu={ev => menu(ev, [{ l: 'Edit messages', run: () => dlg('messages', g) }])}><small>F{n + 1}</small><span>{k.label || 'Empty'}</span></button>)}</div>}
    {e.stack.length > 0 && <div className="row wrap"><span className="dim">Waiting</span>{e.stack.map((c, k) => <span key={c} className="row" style={{ gap: 2 }}><button className="chip" onClick={() => L.popStack(i, k)}>{c}</button><button className="plain" aria-label={`Drop ${c}`} onClick={() => put(s => { const en = [...s.en] as typeof s.en; en[i] = { ...en[i], stack: en[i].stack.filter(x => x !== c) }; return { en } })}><X size={12} /></button></span>)}<span className="dim">Alt G takes the first</span></div>}
  </div>
}

function Say({ i, kind }: { i: number; kind: string }) {
  const e = useS(s => s.en[i]), eng = useS(s => s.eng)!, rev = useS(s => s.rev), st = useS(s => s.set.station), lg = useS(s => s.set.log), qe = useS(s => s.qe), scp = useS(s => s.scp), band = useS(s => bandAt(i, s)), last = useS(s => s.lastQso), clock = useS(s => Math.floor(s.tick / 60)), over = useS(s => (s.set.esm.on ? '' : ''))
  const c = L.checkNow(i)
  if (qe?.i === i) return <div className="say"><span className="tag qso">Editing {eng.byId.get(qe.id)?.call ?? 'a contact'}</span><span className="dim">Enter saves, Escape leaves it as it was. Ctrl Q and Ctrl A step through the log.</span></div>
  if (!e.call) {
    const nr = e.nr || eng.nextSerial(band)
    return <div className="say dim"><span>You send <b style={{ color: 'var(--text)' }}>{eng.sent(nr) || 'nothing yet'}</b></span>{last && <span className="cut">Last: {last.call} {Object.values(last.x).join(' ')} at {utc(last.ts)}</span>}{!st.call && <button className="b sm" onClick={() => dlg('setup')}>Add your call</button>}</div>
  }
  const en = cty.c.lookup(e.call), h = histMap.get(e.call), gr = e.x.grid || h?.Loc1 || '', a = gridToLL(st.grid), b = isGrid(gr) ? gridToLL(gr) : en ? ([en.lat, en.lon] as [number, number]) : null, sun = b ? sunTimes(Date.now(), b[0], b[1]) : null
  const past = eng.byCall.get(e.call) ?? []
  return <div className="say">
    {c && kind && kind !== 'no' && <span className={'tag ' + kind}>{c.dupe ? `Dupe, worked ${utc(c.dupeOf!.ts)}` : c.newMults.length ? 'New ' + c.newMults.map(m => `${m.name.toLowerCase().replace(/ies$/, 'y').replace(/(x|ss)es$|s$/, '$1')} ${m.value}`).join(' and ') : `${c.points} ${c.points === 1 ? 'point' : 'points'}`}</span>}
    {kind === 'no' && <span className="tag dupe">Does not count here</span>}
    {lg.skipNonMults && kind === 'qso' && <span className="tag dupe">Not a mult</span>}
    {lg.markUnknown && scp > 0 && isCall(e.call) && !scpIx.has(e.call) && !h && !past.length && <span className="tag" title="No call list or log has it. Check the call.">? Not a known call</span>}
    {en && <span className="cut">{en.name}, {en.cont}, zone {eng.def.fields && L.fields().some(f => f.t === 'ituz') ? en.ituz : en.cqz}</span>}
    {a && b && <span className="dim">{Math.round(bearing(a, b))} degrees, {Math.round(distance(a, b)).toLocaleString('en-US')} km</span>}
    {sun?.rise && sun.set && <span className="dim">sun {utc(sun.rise)} to {utc(sun.set)}</span>}
    {past.length > 0 && !c?.dupe && <span className="dim">worked on {[...new Set(past.map(q => q.band))].join(', ')}</span>}
    {(h?.Name || h?.UserText) && <span className="cut">{[h.Name, h.UserText].filter(Boolean).join(', ')}</span>}
    {e.note && <span className="dim cut">Note: {e.note}</span>}
  </div>
}
