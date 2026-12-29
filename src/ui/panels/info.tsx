import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { rpc } from '../rpc.ts'
import { bandAt, cty, defOf, fail, radioNr, two, dlg, freq, get, histMap, logIx, modeAt, scpIx, useS, toast } from '../store.ts'
import * as L from '../logic.ts'
import { actions } from '../actions.ts'
import { D, Fld, Seg, Void, tick, useView, ago, copy, dur, khz, menu, n0, save, utc } from '../bits.tsx'
import { bestRates, multValue, pivot, PIVOT, rates, runs, times } from '../../core/stats.ts'
import { CallIndex } from '../../core/call.ts'
import { SECTION_GROUPS } from '../../core/sections.ts'
import { side } from '../../core/contest.ts'
import { group } from '../../core/bands.ts'
import { bearing, gridToLL, sunTimes } from '../../core/geo.ts'
import { spotMenu } from '../dial.tsx'
import { scoreText } from '../../core/exports.ts'

const NoLog = () => <div className="p"><Void act="Start a log" run={() => dlg('newlog')}>Open a log to see this.</Void></div>
const useLog = () => { const eng = useS(s => s.eng), rev = useS(s => s.rev); return [eng, rev] as const }

let histIx = new CallIndex(), histN = -1
export function Check() {
  const act = useS(s => s.act), call = useS(s => s.en[s.act].call), [eng, rev] = useLog(), band = useS(s => bandAt(s.act, s)), mode = useS(s => modeAt(s.act, s)), spots = useS(s => s.spots), scp = useS(s => s.scp), exch = useS(s => Object.values(s.en[s.act].x).filter(v => v.length > 1 && !/^\d{1,2}$/.test(v)).join(' ')), [hide, setHide] = useView<string[]>('chk.hide', [])
  const l = useMemo(() => {
    if (call.length < 2) return null
    if (histN !== histMap.size) { histN = histMap.size; histIx = new CallIndex(histMap.keys()) }
    const sp = new CallIndex([...spots.values()].filter(p => !p.busy).map(p => p.call))
    const src: [string, CallIndex][] = [['In this log', logIx], ['Spotted', sp], ['Call history', histIx], ['Known contesters', scpIx]]
    const seen = new Set<string>()
    const part = src.map(([n, x]) => [n, x.partial(call, 40).filter(c => !seen.has(c) && seen.add(c))] as const)
    const near = src.flatMap(([, x]) => x.near(call, 20)).filter((c, i, a) => a.indexOf(c) === i && !seen.has(c)).slice(0, 24)
    return { part, near }
  }, [call, rev, spots, scp])
  const Calls = ({ c }: { c: readonly string[] }) => <div className="calls">{c.map(x => <button key={x} className={'k-' + L.spotKind({ call: x, band, mode })} style={x === call ? { fontWeight: 600, background: 'var(--sel)' } : undefined} onClick={() => { L.typeCall(act, x); L.focus(act, 'call') }}>{x}</button>)}</div>
  if (!l) return <div className="p"><Void>{scp ? 'Type two letters or more. Calls that fit show up here, green and red ones are new mults.' : 'There is no call list yet. Get one to check partial calls.'}{!scp && <div style={{ marginTop: 10 }}><button className="b main" onClick={() => actions.find(a => a.id === 'scp')!.run()}>Get the call list</button></div>}</Void></div>
  const past = eng?.byCall.get(call) ?? [], P = ['In this log', 'Spotted', 'Call history', 'Known contesters', 'One letter off', 'Found by exchange']
  const ctx = (e: React.MouseEvent) => menu(e, [...P.map(n => ({ l: tick(!hide.includes(n), n), run: () => setHide(hide.includes(n) ? hide.filter(x => x !== n) : [...hide, n]) })), null, { l: 'Search call history', run: () => dlg('find') }, { l: 'Get the call list', run: () => actions.find(a => a.id === 'scp')!.run() }])
  const rev2 = !hide.includes('Found by exchange') && exch ? L.lookupBy(exch.split(' ')[0]).filter(c => c !== call).slice(0, 24) : []
  return <div className="p"><div className="scroll" onContextMenu={ctx}>
    {past.length > 0 && <div className="sec"><h3>{call} in this log</h3>{past.map(q => <div key={q.id} className="row"><span>{utc(q.ts)}</span><span>{q.band} {q.mode}</span><span className="dim">{Object.values(q.x).join(' ')}</span></div>)}</div>}
    {l.part.filter(p => p[1].length && !hide.includes(p[0])).map(([n, c]) => <div className="sec" key={n}><h3>{n}</h3><Calls c={c} /></div>)}
    {l.near.length > 0 && !hide.includes('One letter off') && <div className="sec"><h3>One letter off</h3><Calls c={l.near} /></div>}
    {rev2.length > 0 && <div className="sec"><h3>Others with {exch.split(' ')[0]}</h3><Calls c={rev2} /></div>}
    {!l.part.some(p => p[1].length) && !l.near.length && <Void>No known call looks like {call}.</Void>}
  </div></div>
}

export function Needed() {
  const [eng, rev] = useLog(), spots = useS(s => s.spots), t = useS(s => Math.floor(s.tick / 10)), flt = useS(s => s.set.filter), act = useS(s => s.act), here = useS(s => bandAt(s.act, s))
  const [v, setV] = useView<'mult' | 'all'>('need.v', 'mult'), [bd, setBd] = useState(''), [so, setSo] = useView<'freq' | 'ts' | 'k'>('need.sort', 'k'), [grp, setGrp] = useView<string>('need.mode', ''), [cols, setCols] = useView<string[]>('need.cols', ['new', 'age']), fav = useS(s => s.set.favorites)
  const d = useMemo(() => {
    const s = get(), now = Date.now(), by = new Map<string, { q: number; m: number; n: number }>(), rows = []
    for (const p of spots.values()) { if (p.busy || !L.spotOk(p, s, now)) continue; const k = L.spotKind(p, s); if (k === 'dupe' || k === 'no') continue; const b = by.get(p.band) ?? { q: 0, m: 0, n: 0 }; if (k === 'qso') b.q++; else b.m++; if (now - p.ts < 120000) b.n++; by.set(p.band, b); if (v === 'all' || k !== 'qso') rows.push({ p, k }) }
    return { by, rows }
  }, [spots, rev, t, v, flt])
  const rk = { dbl: 0, mult: 1, qso: 2, dupe: 3, no: 4, busy: 5 }
  const rows = d.rows.filter(r => (!bd || r.p.band === bd) && (!grp || group(r.p.mode) === grp)).sort((a, b) => (so === 'freq' ? a.p.freq - b.p.freq : so === 'ts' ? b.p.ts - a.p.ts : rk[a.k] - rk[b.k] || +(b.p.band === here) - +(a.p.band === here) || b.p.ts - a.p.ts)).slice(0, 200)
  const ids = rows.map(r => r.p.id).join(); useEffect(() => { L.needList(ids ? ids.split(',') : []) }, [ids])
  if (!eng) return <NoLog />
  const C: [string, string, (p: (typeof rows)[0]['p']) => string][] = [['new', 'New', p => eng!.check(p.call, p.band, p.mode, eng!.guess(p.call, histMap.get(p.call))).newMults.map(m => m.value).join(' ')], ['mode', 'Mode', p => p.mode], ['age', 'Age', p => String(Math.floor((Date.now() - p.ts) / 60000))], ['by', 'Spotted by', p => p.by], ['n', 'Heard by', p => String(p.n)], ['cty', 'Country', p => cty.c.lookup(p.call)?.name ?? ''], ['zone', 'Zone', p => String(cty.c.lookup(p.call)?.cqz ?? '')], ['deg', 'Degrees', p => { const a = gridToLL(get().set.station.grid), e = cty.c.lookup(p.call); return a && e ? String(Math.round(bearing(a, [e.lat, e.lon]))) : '' }], ['pts', 'Points', p => String(eng!.check(p.call, p.band, p.mode, eng!.guess(p.call, histMap.get(p.call))).points)], ['note', 'Comment', p => p.comment]]
  const on = C.filter(c => cols.includes(c[0])), num = ['age', 'n', 'zone', 'deg', 'pts']
  const pickCols = (e: React.MouseEvent) => menu(e, C.map(([k, l]) => ({ l: tick(cols.includes(k), l), run: () => setCols(cols.includes(k) ? cols.filter(x => x !== k) : [...cols, k]) })))
  return <div className="p"><div className="bar"><Seg v={v} o={[['mult', 'New mults'], ['all', 'All needed']]} set={setV} />{(eng?.def.modes.length ?? 0) > 1 && <select aria-label="Mode" value={grp} onChange={e => setGrp(e.target.value)}><option value="">Every mode</option><option value="CW">CW</option><option value="PH">Phone</option><option value="DG">Digital</option></select>}<span className="grow" /><div className="calls">{(eng?.def.bands ?? []).filter(b => d.by.has(b)).map(b => <button key={b} style={bd === b ? { background: 'var(--accent)', color: 'var(--on-accent)' } : undefined} title={`${d.by.get(b)!.n} in the last two minutes`} onClick={() => setBd(bd === b ? '' : b)}>{b} <b className={bd === b ? '' : 'k-mult'}>{d.by.get(b)!.m}</b> <span className={bd === b ? '' : 'k-qso'}>{d.by.get(b)!.q}</span></button>)}</div></div>
    {!rows.length ? <Void act="Open the cluster" run={() => actions.find(a => a.id === 'p:cluster')!.run()}>Nothing needed is spotted right now. Spots come from the cluster, skimmers and your own tuning.</Void> :
      <div className="scroll"><table><thead onContextMenu={pickCols} title="Right click to pick columns"><tr><th className="sort" onClick={() => setSo('k')}>Call</th><th className="sort num" onClick={() => setSo('freq')}>kHz</th>{on.map(c => <th key={c[0]} className={num.includes(c[0]) ? 'num' + (c[0] === 'age' ? ' sort' : '') : ''} onClick={c[0] === 'age' ? () => setSo('ts') : undefined}>{c[1]}</th>)}</tr></thead><tbody>{rows.map(({ p, k }) => <tr key={p.id} className="click" title={p.comment} onClick={e => L.jump(e.shiftKey && two() ? 1 - act : act, p)} onAuxClick={e => { if (e.button === 1) { e.preventDefault(); rpc.dropSpots({ ids: [p.id] }).catch(fail) } }} onContextMenu={e => spotMenu(e, act, p)}><td className={'k-' + k}><i className="mark" />{fav.includes(p.call) ? '♥ ' : flt.preferred.some(c => p.by.includes(c)) ? '★ ' : ''}{p.call}</td><td className="num">{khz(p.freq)}</td>{on.map(c => <td key={c[0]} className={num.includes(c[0]) ? 'num dim' : 'cut'} style={{ maxWidth: 150 }}>{c[2](p)}</td>)}</tr>)}</tbody></table></div>}
  </div>
}

export function Mults() {
  const [eng, rev] = useLog(), [ix, setIx] = useState(0), [f, setF] = useState<'all' | 'need' | 'have' | 'exp'>('all'), [ct, setCt] = useState(''), exp = useS(s => s.set.expected[s.info?.contest ?? ''])  , spots = useS(s => s.spots), act = useS(s => s.act), [txt, setTxt] = useState('')
  const D2 = eng?.def.mults[ix] ?? eng?.def.mults[0], i = eng?.def.mults[ix] ? ix : 0
  const m = useMemo(() => {
    if (!eng || !D2) return null
    const slots = D2.per === 'band' ? eng.def.bands : D2.per === 'mode' ? eng.def.modes : D2.per === 'bm' ? eng.def.bands.flatMap(b => eng.def.modes.map(g => b + g)) : ['']
    const got = new Map<string, Set<string>>(), sp = new Map<string, typeof spots extends Map<string, infer X> ? X : never>()
    for (const k of eng.worked[i]) { const c = k.indexOf('|'), v = k.slice(c + 1); if (!got.has(v)) got.set(v, new Set()); got.get(v)!.add(k.slice(0, c)) }
    for (const p of spots.values()) if (!p.busy && L.spotOk(p)) for (const n of eng.check(p.call, p.band, p.mode, eng.guess(p.call, histMap.get(p.call))).newMults) if (n.name === D2.name) sp.set(n.value + '|' + p.band, p)
    let all = D2.list ? [...D2.list] : D2.show === 'cty' ? [...cty.c.ents.values()].filter(e => !e.wae || eng.def.wae).map(e => e.p) : [...got.keys()]
    for (const g of got.keys()) if (!all.includes(g)) all.push(g)
    if (!D2.list) all = all.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    return { slots, got, sp, all }
  }, [eng, rev, i, spots, D2])
  if (!eng) return <NoLog />
  if (!D2 || !m) return <div className="p"><Void>This contest has no multipliers.</Void></div>
  const q = txt.toUpperCase(), name = (v: string) => (D2.show === 'cty' ? cty.c.ents.get(v)?.name ?? '' : '')
  const list = m.all.filter(v => (!ct || cty.c.ents.get(v)?.cont === ct) && (f === 'exp' ? m.got.has(v) || exp?.includes(v) : f === 'all' || (f === 'have') === m.got.has(v)) && (!q || v.startsWith(q) || name(v).toUpperCase().includes(q)))
  const go = (v: string, b?: string) => { const p = b ? m.sp.get(v + '|' + b) : [...m.sp.entries()].find(([k]) => k.startsWith(v + '|'))?.[1]; if (p) L.jump(act, p) }
  const single = m.slots.length === 1 || D2.show === 'grid' && m.slots.length === 1
  return <div className="p"><div className="bar">{eng.def.mults.length > 1 && <Seg v={String(i)} o={eng.def.mults.map((x, k) => [String(k), x.name] as const)} set={v => setIx(+v)} />}<Seg v={f} o={[['all', 'All'], ['need', 'Needed'], ['have', 'Worked'], ['exp', 'Expected']]} set={v => { setF(v); if (v === 'exp' && !exp?.length) dlg('expected') }} />{D2.show === 'cty' && <select aria-label="Continent" value={ct} onChange={e => setCt(e.target.value)}><option value="">All continents</option>{['NA', 'SA', 'EU', 'AF', 'AS', 'OC'].map(c => <option key={c}>{c}</option>)}</select>}{f === 'exp' && <button className="b sm" onClick={() => dlg('expected')}>Edit list</button>}<input aria-label="Find a mult" placeholder="Find" value={txt} onChange={e => setTxt(e.target.value)} style={{ width: 90 }} /><span className="dim">{m.got.size}{D2.list ? ` of ${D2.list.length}` : ''} worked</span><span className="grow" /><button className="b sm" title="Copy the worked list" onClick={() => { copy([...m.got.keys()].join(' ')); toast('Copied') }}>Copy</button><button className="b sm" onClick={() => save(`${D2.name.toLowerCase()}.csv`, [[D2.name, 'Name', ...m.slots.map(s => s || 'Worked')], ...list.map(v => [v, name(v), ...m.slots.map(s => (m.got.get(v)?.has(s) ? 'yes' : ''))])].map(r => r.map(x => (/[",]/.test(x) ? `"${x.replaceAll('"', '""')}"` : x)).join(',')).join('\n'))}>Save</button></div>
    <div className="scroll pad">{!list.length ? <Void>{f === 'have' ? 'None worked yet.' : 'Nothing left to show.'}</Void> : single ? (D2.show === 'sect' && D2.list?.includes('EMA') ? <div className="col">{SECTION_GROUPS.map(([g, l]) => <div key={g} className="row"><span className="dim" style={{ width: 70 }}>{g}</span><div className="mgrid grow" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(46px,1fr))' }}>{l.filter(v => list.includes(v)).map(v => <Cell key={v} v={v} got={m.got.has(v)} spot={[...m.sp.keys()].some(k => k.startsWith(v + '|'))} go={() => go(v)} />)}</div></div>)}</div> : <div className="mgrid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(58px,1fr))' }}>{list.map(v => <Cell key={v} v={v} title={name(v)} got={m.got.has(v)} spot={[...m.sp.keys()].some(k => k.startsWith(v + '|'))} go={() => go(v)} />)}</div>)
      : <table><thead><tr><th>{D2.name.replace(/ies$/, 'y').replace(/(x|ss)es$|s$/, '$1')}</th>{m.slots.map(s => <th key={s} style={{ textAlign: 'center' }}>{s}</th>)}</tr></thead><tbody>{list.map(v => <tr key={v}><td className="cut" style={{ maxWidth: 220 }}><b style={{ fontWeight: 500 }}>{v}</b> <span className="dim">{name(v)}</span></td>{m.slots.map(s => { const g = m.got.get(v)?.has(s), p = m.sp.get(v + '|' + s); return <td key={s} style={{ padding: 2, minWidth: 48 }}><div className={'cell' + (g ? ' got' : '') + (p && !g ? ' spot' : '')} title={p && !g ? `${p.call} ${khz(p.freq)}` : undefined} onClick={() => p && !g && go(v, s)}>{g ? 'yes' : p ? p.call : '\u00a0'}</div></td> })}</tr>)}</tbody></table>}</div>
  </div>
}
const Cell = ({ v, got, spot, go, title }: { v: string; got: boolean; spot: boolean; go: () => void; title?: string }) => <div className={'cell' + (got ? ' got' : spot ? ' spot' : '')} title={title} onClick={() => { if (spot && !got) go() }}>{v}</div>

/** Stations worked here that would be new mults on another band. */
export function Move() {
  const [eng, rev] = useLog(), [mins, setMins] = useState(15), t = useS(s => Math.floor(s.tick / 20))
  const rows = useMemo(() => {
    if (!eng) return []
    const from = Date.now() - mins * 60000, out = [], seen = new Set<string>()
    for (let k = eng.qsos.length - 1; k >= 0 && eng.qsos[k].ts > from; k--) { const q = eng.qsos[k]; if (seen.has(q.call)) continue; seen.add(q.call); const b = eng.def.bands.filter(b => b !== q.band).map(b => ({ b, c: eng.check(q.call, b, q.mode, q.x) })).filter(x => !x.c.dupe && x.c.newMults.length); if (b.length) out.push({ q, b }) }
    return out
  }, [eng, rev, mins, t])
  if (!eng) return <NoLog />
  return <div className="p"><div className="bar"><span>Worked in the last</span><select aria-label="Minutes" value={mins} onChange={e => setMins(+e.target.value)}>{[5, 10, 15, 30, 60, 240].map(m => <option key={m} value={m}>{m} minutes</option>)}</select></div>
    {!rows.length ? <Void>Nobody to move yet. After you work someone who is new on other bands they show here, so you can ask them to follow you.</Void> : <div className="scroll"><table><thead><tr><th>Call</th><th>Worked</th><th>New on</th></tr></thead><tbody>{rows.map(({ q, b }) => <tr key={q.id}><td className="k-mult">{q.call}</td><td>{q.band}, {ago(q.ts)} ago</td><td>{b.map(x => <button key={x.b} className={'chip k-' + (x.c.newMults.length > 1 ? 'dbl' : 'mult')} style={{ marginRight: 4 }} title={'New: ' + x.c.newMults.map(m => m.value).join(' ') + '. Click to set a sked.'} onClick={() => dlg('sked', { call: q.call, band: x.b, mode: q.mode })}>{x.b}</button>)}</td></tr>)}</tbody></table></div>}
  </div>
}

const Tile = ({ l, v, s }: { l: string; v: ReactNode; s?: string }) => <div title={s}><div className="big-n">{v}</div><div className="dim">{l}</div></div>
export function Rate() {
  const [eng, rev] = useLog(), t = useS(s => Math.floor(s.tick / 3)), info = useS(s => s.info), st = useS(s => s.set.station), wwv = useS(s => s.wwv), [span, setSpan] = useView('rate.span', 60), [offMin, setOff] = useView('rate.off', 0), [hold, setHold] = useView('rate.hold', 0)
  const now = Date.now()
  const d = useMemo(() => {
    if (!eng || !info) return null
    const q = eng.qsos.filter(x => !eng.scored.get(x.id)?.dupe), bin = 600000, end = Math.floor(now / bin), bars = Array.from({ length: 24 }, () => ({ r: 0, s: 0 }))
    for (let i = q.length - 1; i >= 0; i--) { const k = 23 - (end - Math.floor(q[i].ts / bin)); if (k < 0) break; if (k < 24) bars[k][q[i].run ? 'r' : 's']++ }
    const h = Math.floor(now / 3600000) * 3600000, ch = { all: 0, last: '' }
    const inSpan = q.filter(x => x.ts > now - span * 60000).length; let since = 0; for (let i = eng.qsos.length - 1; i > 0; i--) if (eng.qsos[i].band !== eng.qsos[i - 1].band) { since = eng.qsos[i].ts; break }
    for (const x of eng.qsos) if (x.ts >= h) { if (ch.last && ch.last !== x.band) ch.all++; ch.last = x.band }
    return { r: rates(q, now), t: times(eng.qsos, info.start, now, offMin || (eng.def.offTime ? 60 : 30)), sp: Math.round((inSpan * 60) / span), since, bars, best: bestRates(q), mv: multValue(eng), run: q.filter(x => x.run).length, n: q.length, ch: ch.all }
  }, [eng, rev, t, info, span, offMin])
  if (!eng || !d || !info) return <NoLog />
  const top = Math.max(6, ...d.bars.map(b => b.r + b.s)), hr = Math.floor((now - info.start) / 3600000), goal = info.goals?.[hr], ll = gridToLL(st.grid), sun = ll ? sunTimes(now, ll[0], ll[1]) : null, best = d.best.find(b => b.min === 60)
  return <div className="p"><div className="scroll pad col" style={{ gap: 12 }}>
    <div className="tiles"><Tile l="last 10" v={<D v={d.r.last10} />} s="Contacts per hour over the last 10" /><Tile l="last 100" v={<D v={d.r.last100} />} s="Contacts per hour over the last 100" /><Tile l={`last ${span} minutes`} v={<D v={d.sp} />} s="Contacts per hour over that time" /><Tile l="this clock hour" v={<><D v={d.r.clock} />{goal ? <span className="dim" style={{ fontSize: 14 }}> of {goal}</span> : null}</>} /></div>
    <figure style={{ margin: 0 }}><svg viewBox="0 0 240 62" style={{ width: '100%', height: 96, display: 'block' }} preserveAspectRatio="none" role="img" aria-label="Contacts per 10 minutes over four hours">{goal ? <line x1={0} x2={240} y1={60 - (goal / 6 / top) * 58} y2={60 - (goal / 6 / top) * 58} stroke="var(--lamp)" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" /> : null}{d.bars.map((b, i) => <g key={i}><title>{`${b.r + b.s} contacts, ${utc((Math.floor(now / 600000) - 23 + i) * 600000)}`}</title><rect x={i * 10 + 0.8} width={8.4} y={60 - (b.r / top) * 58} height={(b.r / top) * 58} fill="var(--accent)" /><rect x={i * 10 + 0.8} width={8.4} y={60 - ((b.r + b.s) / top) * 58} height={(b.s / top) * 58} fill="var(--qso)" opacity=".65" /></g>)}<line x1={0} x2={240} y1={61} y2={61} stroke="var(--line)" vectorEffect="non-scaling-stroke" /></svg><figcaption className="row dim" style={{ fontSize: 11.5 }}><span>4 hours ago</span><span className="grow" /><i className="mark" style={{ background: 'var(--accent)', borderRadius: 0, margin: 0 }} />Run<i className="mark" style={{ background: 'var(--qso)', opacity: .65, borderRadius: 0, margin: 0 }} />S&P<span className="grow" /><span>now</span></figcaption></figure>
    <table><tbody>
      <tr><td>Since the last contact</td><td className="num">{dur(d.t.since)}</td></tr><tr><td>On the air</td><td className="num">{dur(d.t.on)}</td></tr><tr><td>Time off{eng.def.offTime ? `, ${eng.def.offTime} h needed` : ''}</td><td className="num">{dur(d.t.off)}</td></tr>
      {eng.def.hours && <tr><td>Contest time left</td><td className="num">{dur(Math.max(0, info.start + eng.def.hours * 3600000 - now))}</td></tr>}
      <tr><td>Band changes this hour</td><td className="num">{d.ch}</td></tr>{d.since > 0 && <tr><td>On this band for</td><td className="num">{hold > 0 && now - d.since < hold * 60000 ? <b className="k-mult">stay {dur(hold * 60000 - (now - d.since))} more</b> : dur(now - d.since)}</td></tr>}{d.mv > 0 && <tr><td>One more mult is worth</td><td className="num">{d.mv.toFixed(1)} contacts</td></tr>}<tr><td>Run</td><td className="num">{d.n ? Math.round((d.run / d.n) * 100) : 0}%</td></tr>
      {best && best.n > 0 && <tr><td>Best hour</td><td className="num">{best.n} from {utc(best.from)}</td></tr>}{sun?.rise && sun.set && <tr><td>Your sunrise and sunset</td><td className="num">{utc(sun.rise)} and {utc(sun.set)}</td></tr>}{wwv && <tr><td>Solar flux, A, K</td><td className="num">{wwv.sfi}, {wwv.a}, {wwv.k}</td></tr>}
    </tbody></table>
    <div className="row wrap"><button className="b sm" onClick={() => dlg('goals')}>Set goals</button><button className="b sm" onClick={() => dlg('gaps')}>Time off</button><select aria-label="Rate over" value={span} onChange={e => setSpan(+e.target.value)}>{[20, 30, 60].map(x => <option key={x} value={x}>Rate over {x} min</option>)}</select><select aria-label="Count as off after" value={offMin} onChange={e => setOff(+e.target.value)}><option value={0}>Off time by the rules</option>{[10, 15, 20, 30, 60].map(x => <option key={x} value={x}>Off after {x} min</option>)}</select><select aria-label="Band change limit" value={hold} onChange={e => setHold(+e.target.value)}><option value={0}>No band limit</option>{[5, 10].map(x => <option key={x} value={x}>{x} min band rule</option>)}</select></div>
  </div></div>
}

export function Score() {
  const [eng] = useLog(), ls = useS(s => s.lastScore)
  if (!eng) return <NoLog />
  const rows = eng.summary(), t = eng.totals(), MG = { CW: 'CW', PH: 'Phone', DG: 'Digital' } as Record<string, string>, many = eng.def.modes.length > 1, mm = eng.def.mults.map((m, i) => ({ m, i })).filter(x => !x.m.free)
  return <div className="p"><div className="scroll"><table><thead><tr><th>Band</th>{many && <th>Mode</th>}<th className="num">Contacts</th><th className="num">Points</th>{mm.map(x => <th key={x.i} className="num">{x.m.name}</th>)}</tr></thead><tbody>{rows.map(r => <tr key={r.band + r.mode}><td>{r.band}</td>{many && <td>{MG[r.mode]}</td>}<td className="num">{n0(r.q)}</td><td className="num">{n0(r.p)}</td>{mm.map(x => <td key={x.i} className="num">{r.m[x.i]}</td>)}</tr>)}</tbody>
    <tfoot><tr><td>Total</td>{many && <td />}<td className="num">{n0(t.qsos)}</td><td className="num">{n0(t.points)}</td>{mm.map(x => <td key={x.i} className="num">{n0(t.byMult[x.i])}</td>)}</tr></tfoot></table>
    <div className="pad col"><div><span className="big-n">{n0(eng.score_())}</span> <span className="dim">claimed score{t.bonus ? `, with ${n0(t.bonus)} bonus` : ''}{t.qtc ? `, with ${t.qtc} QTCs` : ''}</span></div>
      {eng.def.trust !== 'good' && <p className="dim">{eng.def.trust === 'check' ? 'Check the scoring rules for this one against the sponsor before you rely on the number.' : 'Contacts log fine here, but take this score as a rough guide.'}{eng.def.hint ? ' ' + eng.def.hint : ''}</p>}
      {ls && <p className="dim">Score post: {ls.text} at {utc(ls.ts)}</p>}
      <div className="row"><button className="b sm" onClick={() => { copy(scoreText(eng)); toast('Copied') }}>Copy summary</button><button className="b sm" onClick={() => save('score.txt', scoreText(eng))}>Save summary</button><button className="b sm" onClick={() => dlg('export')}>Export</button></div></div></div></div>
}

export function Stats() {
  const [eng, rev] = useLog(), [r, setR] = useState('Hour'), [c, setC] = useState('Band'), [v, setV] = useState<'table' | 'chart' | 'runs'>('table'), [du, setDu] = useState(false)
  const p = useMemo(() => (eng ? pivot(eng, r, c, du) : null), [eng, rev, r, c, du]), rr = useMemo(() => (eng && v === 'runs' ? runs(eng.qsos) : []), [eng, rev, v])
  if (!eng || !p) return <NoLog />
  const keys = Object.keys(PIVOT), PAL = ['#2f7f8c', '#d08a2e', '#8f5aa8', '#3f9a5b', '#c4473a', '#5577c9', '#a08a2a', '#7a8a86'], top = Math.max(1, ...p.rows.map(x => x.tot))
  const txt = (sep: string) => [[r, ...p.cols, 'Total', 'Running total'], ...p.rows.map(x => [x.k, ...x.v, x.tot, x.acc]), ['Total', ...p.total, p.sum, '']].map(x => x.join(sep)).join('\n')
  return <div className="p"><div className="bar"><label className="row">Rows<select value={r} onChange={e => setR(e.target.value)}>{keys.map(k => <option key={k}>{k}</option>)}</select></label><label className="row">Columns<select value={c} onChange={e => setC(e.target.value)}>{keys.map(k => <option key={k}>{k}</option>)}</select></label><Seg v={v} o={[['table', 'Table'], ['chart', 'Chart'], ['runs', 'Runs']]} set={setV} /><label className="chk"><input type="checkbox" checked={du} onChange={e => setDu(e.target.checked)} />Dupes too</label><span className="grow" /><button className="b sm" onClick={() => { copy(txt('\t')); toast('Copied') }}>Copy</button><button className="b sm" onClick={() => save('hamdesk-stats.csv', txt(','))}>Save CSV</button><button className="b sm" onClick={() => { const w = window.open('', '_blank'); if (!w) return; const d = w.document, pre = d.createElement('pre'); pre.style.cssText = 'font:12px Poppins,sans-serif;tab-size:12'; pre.textContent = txt('\t'); d.body.append(pre); w.print() }}>Print</button></div>
    {!p.rows.length ? <Void>Numbers appear after the first contact.</Void> : <div className="scroll">
      {v === 'table' && <table><thead><tr><th>{r}</th>{p.cols.map(x => <th key={x} className="num">{x}</th>)}<th className="num">Total</th><th className="num">So far</th></tr></thead><tbody>{p.rows.map(x => <tr key={x.k}><td>{x.k}</td>{x.v.map((n, k) => <td key={k} className={'num' + (n ? '' : ' dim')}>{n || 0}</td>)}<td className="num"><b style={{ fontWeight: 600 }}>{x.tot}</b></td><td className="num dim">{x.acc}</td></tr>)}</tbody><tfoot><tr><td>Total</td>{p.total.map((n, k) => <td key={k} className="num">{n}</td>)}<td className="num">{p.sum}</td><td /></tr></tfoot></table>}
      {v === 'chart' && <div className="pad"><div className="row wrap" style={{ marginBottom: 8 }}>{p.cols.slice(0, 16).map((x, k) => <span key={x} className="row" style={{ gap: 4 }}><i style={{ width: 11, height: 11, background: PAL[k % 8] }} />{x}</span>)}</div>{p.rows.map(x => <div key={x.k} className="row" style={{ marginBottom: 3 }}><span className="cut num" style={{ width: 96 }}>{x.k}</span><div className="grow" style={{ display: 'flex', height: 17 }}>{x.v.map((n, k) => n > 0 && <div key={k} title={`${p.cols[k]}: ${n}`} style={{ width: `${(n / top) * 100}%`, background: PAL[k % 8], borderRight: '1px solid var(--panel)' }} />)}</div><span style={{ width: 42 }}>{x.tot}</span></div>)}</div>}
      {v === 'runs' && (rr.length ? <table><thead><tr><th>From</th><th>To</th><th>Band</th><th className="num">kHz</th><th className="num">Contacts</th><th className="num">Per hour</th></tr></thead><tbody>{rr.map(x => <tr key={x.from}><td>{utc(x.from)}</td><td>{utc(x.to)}</td><td>{x.band}</td><td className="num">{khz(x.freq)}</td><td className="num">{x.n}</td><td className="num">{x.rate}</td></tr>)}</tbody></table> : <Void>A run shows once you work five or more on one frequency.</Void>)}
    </div>}</div>
}

export function Dupes() {
  const [eng, rev] = useLog(), here = useS(s => bandAt(s.act, s)), [b, setB] = useState(''), act = useS(s => s.act), call = useS(s => s.en[s.act].call)
  const bd = b || here
  const cols = useMemo(() => { const m = new Map<string, string[]>(); if (eng) for (const q of eng.qsos) if (eng.def.dupe === 'all' || eng.def.dupe === 'mode' || q.band === bd) { const a = side(q.call, cty.c), k = a.p === 'K' || a.p === 'VE' ? (q.call.match(/\d/)?.[0] ?? '?') : a.cont || '?'; const l = m.get(k) ?? []; if (!l.includes(q.call)) l.push(q.call); m.set(k, l) } return [...m.entries()].sort((x, y) => x[0].localeCompare(y[0])) }, [eng, rev, bd])
  if (!eng) return <NoLog />
  const perBand = eng.def.dupe === 'band' || eng.def.dupe === 'bm'
  return <div className="p"><div className="bar">{perBand ? <Seg v={bd} o={eng.def.bands.slice(0, 10).map(x => [x, x] as const)} set={setB} /> : <span className="dim">One contact with each station counts, whatever the band.</span>}</div>
    {!cols.length ? <Void>Nobody worked on {bd} yet.</Void> : <div className="scroll pad" style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>{cols.map(([k, l]) => <div key={k}><h3 className="dim">{k} <span style={{ fontWeight: 400 }}>{l.length}</span></h3>{l.sort((a, c) => a.replace(/^.*\d/, '').localeCompare(c.replace(/^.*\d/, ''))).map(c => <div key={c}><button className="plain" style={call && c.includes(call) ? { background: 'var(--sel)', fontWeight: 600 } : undefined} onClick={() => L.typeCall(act, c)}>{c}</button></div>)}</div>)}</div>}</div>
}
void defOf; void freq; void group; void Fld; void menu
