import { useEffect, useMemo, useRef, useState } from 'react'
import { dlg, freq, get, useS, fail, toast } from '../store.ts'
import { ASK, LOOK, askNode, web, saveEdit, fields, qsy, setRun, turnTo } from '../logic.ts'
import { cty, scpIx } from '../store.ts'
import { adifRecord } from '../../core/exports.ts'
import { Void, copy, khz, menu, tick, useSize, useView, utc } from '../bits.tsx'
import type { Qso } from '../../core/types.ts'
import { rpc } from '../rpc.ts'

export default function Log() {
  const eng = useS(s => s.eng), rev = useS(s => s.rev), dense = useS(s => s.set.look.density)
  const [q, setQ] = useState(''), [sort, setSort] = useState<[string, 1 | -1]>(['ts', 1]), [top, setTop] = useState(0), [sc, { w, h }] = useSize<HTMLDivElement>(), find = useRef<HTMLInputElement>(null), stick = useRef(true), [hide, setHide] = useView<string[]>('log.hide', ['stn', 'zone', 'cty', 'radio']), [odd, setOdd] = useView('log.unknown', false), [sel, setSel] = useState<Set<string>>(new Set()), from0 = useRef(''), scp = useS(s => s.scp)
  const rh = dense === 'compact' ? 21 : 24
  useEffect(() => { const f = () => { find.current?.focus(); find.current?.select() }; window.addEventListener('find-log', f); return () => window.removeEventListener('find-log', f) }, [])
  const all = useMemo(() => {
    if (!eng) return []
    const sc2 = eng.scored
    return [
      { k: 'ts', l: 'UTC', w: 92, v: (x: Qso) => `${new Date(x.ts).getUTCDate()}  ${utc(x.ts, true)}` }, { k: 'call', l: 'Call', w: 106, v: (x: Qso) => x.call }, { k: 'freq', l: 'kHz', w: 74, v: (x: Qso) => khz(x.rx) }, { k: 'mode', l: 'Mode', w: 54, v: (x: Qso) => x.mode },
      { k: 'snt', l: 'Sent', w: 92, v: (x: Qso) => (eng.def.noRst ? '' : x.rstS + ' ') + x.exS.replace(/#|\b001\b/, String(x.nrS)) }, ...(eng.def.noRst ? [] : [{ k: 'rst', l: 'Rcvd', w: 48, v: (x: Qso) => x.rstR }]),
      ...fields().map(f => ({ k: 'x:' + f.k, l: f.label, w: Math.max(56, Math.min(150, Math.max(f.label.length * 8 + 16, (f.w ?? 6) * 11 + 12))), v: (x: Qso) => x.x[f.k] ?? '' })),
      { k: 'mult', l: 'New mults', w: 96, v: (x: Qso) => sc2.get(x.id)?.mults.join(' ') ?? '' }, { k: 'pts', l: 'Pts', w: 50, v: (x: Qso) => (sc2.get(x.id)?.dupe ? 'dupe' : String(sc2.get(x.id)?.points ?? 0)) }, { k: 'run', l: 'Run', w: 46, v: (x: Qso) => (x.run ? 'Run' : 'S&P') }, { k: 'op', l: 'Op', w: 70, v: (x: Qso) => x.op }, { k: 'note', l: 'Note', w: 150, v: (x: Qso) => x.note ?? '' },
      { k: 'cty', l: 'Country', w: 130, v: (x: Qso) => cty.c.lookup(x.call)?.name ?? '' }, { k: 'zone', l: 'CQ zone', w: 70, v: (x: Qso) => String(cty.c.lookup(x.call)?.cqz ?? '') }, { k: 'radio', l: 'Radio', w: 56, v: (x: Qso) => String(x.radio) }, { k: 'stn', l: 'Station', w: 90, v: (x: Qso) => x.station },
    ]
  }, [eng, rev]), cols = useMemo(() => {
    const l = all.filter(c => !hide.includes(c.k)), over = () => w > 0 && l.reduce((n, c) => n + c.w, 0) > w
    // when it gets tight, leave out what says nothing: no notes, or one operator for the whole log
    for (const k of ['note', 'op', 'mult'] as const) { const n = l.findIndex(c => c.k === k); if (n >= 0 && eng && over() && (k === 'note' ? !eng.qsos.some(x => x.note) : k === 'op' ? new Set(eng.qsos.map(x => x.op)).size < 2 : !eng.qsos.some(x => eng.scored.get(x.id)?.mults.length))) l.splice(n, 1) }
    return over() ? l.map(c => ({ ...c, w: ({ call: 92, snt: 66, mult: 86 } as Record<string, number>)[c.k] ?? c.w })) : l
  }, [all, hide, w])
  const rows = useMemo(() => {
    if (!eng) return []
    const t = q.trim().toUpperCase(), c = all.find(x => x.k === sort[0])
    let r = t ? eng.qsos.filter(x => x.call.includes(t) || x.note?.toUpperCase().includes(t) || Object.values(x.x).some(v => v.toUpperCase() === t)) : eng.qsos
    if (sort[0] !== 'ts' && c) r = [...r].sort((a, b) => c.v(a).localeCompare(c.v(b), 'en', { numeric: true }) * sort[1])
    else if (sort[1] < 0) r = [...r].reverse()
    return r
  }, [eng, rev, q, sort, all])
  useEffect(() => { const el = sc.current; if (el && stick.current && sort[0] === 'ts' && sort[1] > 0) el.scrollTop = el.scrollHeight }, [rows.length, h])
  if (!eng) return <div className="p"><Void act="Start a log" run={() => dlg('newlog')}>Contacts show up here once a log is open.</Void></div>
  const from = Math.max(0, Math.floor(top / rh) - 5), n = Math.ceil(h / rh) + 12
  const heads = (e: React.MouseEvent) => menu(e, [...all.map(c => ({ l: tick(!hide.includes(c.k), c.l), run: () => setHide(hide.includes(c.k) ? hide.filter(x => x !== c.k) : [...hide, c.k]) })), null, { l: tick(odd, 'Mark calls no list knows'), run: () => setOdd(!odd) }])
  const click = (e: React.MouseEvent, x: Qso) => {
    if (e.shiftKey && from0.current) { const a = rows.findIndex(r => r.id === from0.current), b = rows.indexOf(x); if (a >= 0) return setSel(new Set(rows.slice(Math.min(a, b), Math.max(a, b) + 1).map(r => r.id))) }
    from0.current = x.id
    if (e.ctrlKey || e.metaKey) setSel(s => { const n = new Set(s); if (!n.delete(x.id)) n.add(x.id); return n }); else setSel(new Set([x.id]))
  }
  const many = (e: React.MouseEvent, ids: string[]) => { const l = ids.map(id => eng.byId.get(id)!).filter(Boolean), put = (f: (x: Qso) => Qso) => { const now = Date.now(); rpc.putQsos(l.map(x => ({ ...f(x), upd: Math.max(now, x.upd + 1) }))).catch(fail) }; menu(e, [
    { l: 'Change operator', run: () => dlg('bulk', { ids, what: 'op' }) }, { l: 'Change mode', run: () => dlg('bulk', { ids, what: 'mode' }) }, { l: 'Change frequency', run: () => dlg('bulk', { ids, what: 'freq' }) }, { l: 'Change station name', run: () => dlg('bulk', { ids, what: 'station' }) }, null,
    { l: 'Mark as run', run: () => put(x => ({ ...x, run: true })) }, { l: 'Mark as S&P', run: () => put(x => ({ ...x, run: false })) }, { l: 'Do not count them', run: () => put(x => ({ ...x, xqso: true })) }, { l: 'Count them again', run: () => put(x => ({ ...x, xqso: false })) }, null,
    { l: 'Copy as ADIF', run: () => { copy(l.map(x => adifRecord(x, eng, get().set.station, eng.def.id)).join('\n')); toast(`Copied ${l.length}`) } }, { l: 'Copy as text', run: () => { copy(l.map(x => cols.map(c => c.v(x)).join('\t')).join('\n')); toast(`Copied ${l.length}`) } }, null,
    { l: `Delete ${l.length} contacts`, run: () => dlg('delmany', ids) },
  ]) }
  const ctx = (e: React.MouseEvent, x: Qso) => sel.size > 1 && sel.has(x.id) ? many(e, [...sel]) : menu(e, [
    { l: 'Edit', run: () => dlg('edit', x.id) }, { l: 'Add a note', run: () => dlg('note', x.id) }, { l: x.xqso ? 'Count it again' : 'Do not count it', run: () => { saveEdit({ ...x, xqso: !x.xqso }) } }, null,
    { l: `Tune to ${khz(x.rx)}`, run: () => { const i = get().act; setRun(i, false); qsy(i, x.rx, x.mode) } }, { l: 'Set to the radio frequency', run: () => { saveEdit({ ...x, rx: freq(get().act), tx: freq(get().act) }) } }, { l: `Spot ${x.call}`, run: () => { rpc.spot({ call: x.call, freq: x.rx, mode: x.mode, comment: '', send: true }).then(ok => toast(ok ? 'Spotted' : 'Not connected to a cluster')).catch(fail) } },
    { l: 'Play the recording', run: async () => { if (!(await rpc.hasRec(x.id))) return toast('There is no recording of that contact'); const a = new Audio(`/rec/${x.id}.wav`); a.play() } }, { l: `Find all ${x.call}`, run: () => setQ(x.call) }, null,
    { l: 'Turn the antenna there', run: () => turnTo(get().act, x.call) }, ...ASK.slice(0, 2).map(([l, f]) => ({ l: `Cluster: ${l.toLowerCase()}`, run: () => { askNode(f(x.call)) } })), ...LOOK.slice(0, 2).map(([l, f]) => ({ l: `Open on ${l}`, run: () => { web(f(x.call)) } })), { l: 'Change more', run: () => setTimeout(() => many(e, [x.id]), 0) }, null, { l: 'Delete', run: () => dlg('delete', x.id) },
  ])
  return <div className="p">
    <div className="bar"><input ref={find} aria-label="Find in the log" placeholder="Call, zone or note" value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') setQ('') }} style={{ width: 170 }} />{q && <button className="b sm" onClick={() => setQ('')}>Show all</button>}<span className="dim">{q ? `${rows.length} of ${eng.qsos.length}` : `${eng.qsos.length} contacts`}</span>{sel.size > 1 && <button className="b sm" onClick={e => many(e, [...sel])}>{sel.size} picked</button>}<span className="grow" /><button className="b sm" onClick={heads}>Columns</button><button className="b sm" onClick={() => dlg('export')}>Export</button></div>
    {!eng.qsos.length ? <Void>No contacts yet. Type a call in the entry line and press Enter.</Void> : <div className="scroll" ref={sc} onScroll={e => { const t = e.currentTarget; setTop(t.scrollTop); stick.current = t.scrollTop + t.clientHeight > t.scrollHeight - 60 }}>
      <div className="vt" style={{ height: rows.length * rh + 25 }}>
        <div className="vh" onContextMenu={heads}>{cols.map(c => <span key={c.k} style={{ width: c.w }} onClick={() => setSort(s => [c.k, s[0] === c.k ? (s[1] === 1 ? -1 : 1) : 1])}>{c.l}{sort[0] === c.k && c.k !== 'ts' ? (sort[1] > 0 ? ' ▴' : ' ▾') : ''}</span>)}</div>
        {rows.slice(from, from + n).map((x, k) => { const s = eng.scored.get(x.id), w = eng.warn(x), kd = s?.dupe ? 'k-dupe' : (s?.mults.length ?? 0) > 1 ? 'k-dbl' : s?.mults.length ? 'k-mult' : ''; return <div key={x.id} className={'vr' + ((from + k) % 2 ? ' odd' : '') + (x.xqso ? ' x' : '')} style={{ top: 25 + (from + k) * rh, background: sel.has(x.id) ? 'var(--sel)' : undefined }} onClick={e => click(e, x)} title={w.join('. ')} onDoubleClick={() => dlg('edit', x.id)} onContextMenu={e => ctx(e, x)}>{cols.map(c => <span key={c.k} style={{ width: c.w }} className={(c.k === 'call' || c.k === 'mult' ? kd : '') + (w.length && c.k.startsWith('x:') ? ' w' : '')}>{c.k === 'call' && odd && scp > 0 && !scpIx.has(x.call.replace(/\/.*$/, '')) ? '? ' : ''}{c.v(x)}</span>)}</div> })}
      </div></div>}
  </div>
}
