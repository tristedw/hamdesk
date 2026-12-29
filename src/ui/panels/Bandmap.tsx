import { useEffect, useMemo, useRef, useState } from 'react'
import { Minus, Plus } from 'lucide-react'
import { bandAt, cty, dlg, fail, freq, get, radio, radioNr, two, useS } from '../store.ts'
import { focus, jump, qsy, sendText, spotKind, spotOk, tol } from '../logic.ts'
import { band as info, planMode } from '../../core/bands.ts'
import { ago, khz, menu, tick as mark, useSize, useView } from '../bits.tsx'
import { rpc } from '../rpc.ts'
import { US_EDGES } from '../../core/bands.ts'
import { bearing, gridToLL } from '../../core/geo.ts'
import { backToCq, stepBand } from '../logic.ts'
import { spotMenu } from '../dial.tsx'

const H = 17
export default function Bandmap({ i }: { i: number }) {
  const f = useS(s => freq(i, s)), b = useS(s => bandAt(i, s)), m = useS(s => s.spots), rev = useS(s => s.rev), flt = useS(s => s.set.filter), t = useS(s => Math.floor(s.tick / 10)), cq = useS(s => s.en[i].cqFreq[b]), btn = useS(s => s.set.bandmapButtons), r = useS(s => radio(i, s)), plan = useS(s => s.set.plan), st = useS(s => s.set.station), fav = useS(s => s.set.favorites), peers = useS(s => s.peers)
  const [lock, setLock] = useState(false), [flip, setFlip] = useView('bm.flip', false), [wheel, setWheel] = useView('bm.wheel', true), [fs, setFs] = useView('bm.size', 13), [names, setNames] = useView('bm.names', false), home = useRef(f)
  const [z, setZ] = useState(1.6), [off, setOff] = useState(0), [ref, { h, w }] = useSize<HTMLDivElement>(), last = useRef(f)
  // px per 100 Hz is z/10; the dial frequency stays in the middle unless you scroll away
  if (!lock) home.current = f
  const pk = z * 10, mid = home.current + off, d = flip ? -1 : 1, me = cty.c.lookup(st.call)?.p, at0 = gridToLL(st.grid)
  const nr = radioNr(i), all = (p: Parameters<typeof rpc.dropSpots>[0]) => () => { rpc.dropSpots(p).catch(fail) }
  useEffect(() => { if (Math.abs(last.current - f) > 200 && !lock) setOff(0); last.current = f }, [f])
  const bi = info(b)!, y = (x: number) => h / 2 + (d * (x - mid) / 1000) * pk, lo = mid - (h / 2 / pk) * 1000, hi = mid + (h / 2 / pk) * 1000
  const l = useMemo(() => {
    const s = get(), now = Date.now()
    const a = [...m.values()].filter(p => p.band === b && p.freq > lo - 2000 && p.freq < hi + 2000 && spotOk(p, s, now)).sort((x, c) => d * (x.freq - c.freq)).map(p => ({ p, k: spotKind(p, s), y: y(p.freq) - H / 2, t: y(p.freq) }))
    // push labels apart, then centre each cluster on its spots
    const gr: { a: typeof a; y: number }[] = []
    for (const o of a) { gr.push({ a: [o], y: o.y }); while (gr.length > 1) { const c = gr.at(-1)!, p = gr.at(-2)!; if (p.y + p.a.length * H <= c.y) break; p.a.push(...c.a); p.y = p.a.reduce((q, v, n) => q + v.y - n * H, 0) / p.a.length; gr.pop() } }
    for (const g of gr) g.a.forEach((o, n) => { o.y = g.y + n * H })
    return a
  }, [m, rev, flt, t, b, mid, z, h, flip])
  const stp = [1, 2, 5, 10, 25, 50, 100].find(s => s * pk > 38) ?? 100, tick: number[] = []
  for (let k = Math.ceil(Math.max(lo, bi.lo) / 1000 / stp) * stp; k <= Math.min(hi, bi.hi) / 1000; k += stp) tick.push(k)
  const zoom = (k: number) => setZ(x => Math.max(0.15, Math.min(20, x * k)))
  const ctx = (e: React.MouseEvent) => menu(e, [
    { l: 'Zoom in', run: () => zoom(1.5) }, { l: 'Zoom out', run: () => zoom(1 / 1.5) }, { l: 'Bottom of the band', run: () => qsy(i, bi.lo) }, { l: 'Top of the band', run: () => qsy(i, bi.hi - 1000) }, { l: 'Find a call', run: () => dlg('findcall') }, null,
    { l: 'Remove spots on this band', run: all({ band: b }) }, { l: 'Same, but keep mine', run: all({ band: b, keepSelf: true }) }, { l: 'Remove all spots', run: all({ all: true }) }, { l: 'Same, but keep mine', run: all({ all: true, keepSelf: true }) }, { l: 'Spots you sent', run: () => dlg('history', { call: st.call, mine: true }) }, null,
    { l: mark(flip, 'Lowest frequency at the bottom'), run: () => setFlip(!flip) }, { l: mark(wheel, 'Mouse wheel moves the map'), run: () => setWheel(!wheel) }, { l: mark(names, 'Show where the team is'), run: () => setNames(!names) }, { l: 'Bigger text', run: () => setFs(Math.min(18, fs + 1)) }, { l: 'Smaller text', run: () => setFs(Math.max(10, fs - 1)) }, null,
    { l: 'Band plan', run: () => dlg('settings', 'plan') }, { l: 'Spot filters', run: () => dlg('settings', 'spots') }, { l: 'Radio settings', run: () => dlg('settings', 'radio') }, { l: 'Reconnect the radio', run: () => { rpc.restartRadios() } },
  ])
  return <div className="p">
    <div className="bar"><b style={{ fontWeight: 600 }}>{b}</b><span className="dim grow cut">{l.length} spots</span><button className="b sm ico" aria-label="Zoom out" onClick={() => setZ(x => Math.max(0.15, x / 1.5))}><Minus size={13} /></button><button className="b sm ico" aria-label="Zoom in" onClick={() => setZ(x => Math.min(20, x * 1.5))}><Plus size={13} /></button><button className={'b sm' + (lock ? ' on' : '')} title="Hold the map still while you tune" onClick={() => { setLock(!lock); setOff(0) }}>Lock</button></div>
    <div className="row wrap" style={{ gap: 4, padding: '0 6px 4px' }}>{cq !== undefined && <button className="chip" title="Back to my CQ frequency" onClick={() => backToCq(i)}>CQ {khz(cq)}</button>}<button className="chip" title="Wide or narrow filter" onClick={() => { rpc.filter(nr, !r.narrow).catch(fail) }}>{r.narrow ? 'Narrow' : 'Wide'}</button>{r.split && <button className="chip k-mult" title="Turn split off" onClick={() => { rpc.split(nr, false).catch(fail) }}>Split {khz(r.vfo === 'A' ? r.freqB : r.freqA)}</button>}{(r.rit !== 0 || r.ritOn) && <button className="chip" title="Clear RIT" onClick={() => { rpc.rit(nr, 0, false).catch(fail) }}>RIT {r.rit > 0 ? '+' : ''}{r.rit}</button>}</div>
    <div className="bm" ref={ref} style={{ fontSize: fs }} onContextMenu={ctx} onWheel={e => { if (!wheel) return; if (e.ctrlKey || (e.target as Element).closest('.lab')) setZ(x => Math.max(0.15, Math.min(20, x * (e.deltaY > 0 ? 0.8 : 1.25)))); else setOff(o => Math.max(bi.lo - f, Math.min(bi.hi - f, o + d * (e.deltaY / pk) * 500))) }} onClick={e => { if ((e.target as Element).closest('.lab')) return; const rct = ref.current!.getBoundingClientRect(), to = Math.round((mid + (d * (e.clientY - rct.top - h / 2) / pk) * 1000) / 100) * 100; qsy(i, to); if (!e.shiftKey) focus(i) }}>
      <svg aria-hidden="true">
        {tick.map(k => <g key={k}><line x1={48} x2={58} y1={y(k * 1000)} y2={y(k * 1000)} stroke="var(--dim)" />{<text x={44} y={y(k * 1000) + 4} textAnchor="end">{k}</text>}<rect x={58} y={y(k * 1000) - (flip ? stp * pk : 0)} width={4} height={stp * pk} fill={({ CW: '#2a7a84', DG: '#9a69ad', PH: '#bb7c35' })[planMode(k * 1000 + 1, plan)]} /></g>)}
        {(me === 'K' || me === 'KL' || me === 'KH6') && (US_EDGES[b] ?? []).map(k => <line key={'u' + k} x1={54} x2={68} y1={y(k * 1000)} y2={y(k * 1000)} stroke="#cf2f20" strokeWidth={2} />)}
        {l.map(o => <path key={o.p.id} d={`M62 ${o.t}L70 ${o.t}L77 ${o.y + H / 2}`} fill="none" stroke="var(--dim)" opacity=".6" />)}
        {cq !== undefined && <g transform={`translate(0,${y(cq)})`}><rect x={46} y={-1.5} width={24} height={3} fill="var(--lamp)" /></g>}
        <path d={`M40 ${y(f) - 6}L50 ${y(f)}L40 ${y(f) + 6}z`} fill="#cf2f20" /><line x1={48} x2={w} y1={y(f)} y2={y(f)} stroke="#cf2f20" opacity={0.45} /></svg>
      {l.map(o => <button key={o.p.id} className={`lab k-${o.k}` + (Math.abs(o.p.freq - f) <= Math.min(tol(i), 250) ? ' here' : '')} style={{ top: o.y, textDecoration: o.k === 'dupe' ? 'line-through' : undefined }} title={`${khz(o.p.freq)} ${o.p.mode}, ${o.p.by} ${ago(o.p.ts)} ago. ${o.p.comment}`} onClick={e => { if (e.shiftKey && two()) { jump(1 - i, o.p) } else jump(i, o.p) }} onAuxClick={e => { if (e.button === 1) { e.preventDefault(); rpc.dropSpots({ ids: [o.p.id] }) } }} onContextMenu={e => spotMenu(e, i, o.p)}><i className="mark" />{fav.includes(o.p.call) && '♥ '}{o.p.call}{o.p.src === 'self' && <small>mine</small>}{o.p.qsx && <small>up {((o.p.qsx - o.p.freq) / 1000).toFixed(0)}</small>}{at0 && (e => e && e.p !== 'K' && e.p !== 'VE' && e.p !== me ? <small>{Math.round(bearing(at0, [e.lat, e.lon]))}°</small> : null)(cty.c.lookup(o.p.call))}{o.p.bust && <small>maybe {o.p.bust}</small>}<small>{Date.now() - o.p.ts < 180000 ? 'new' : Math.floor((Date.now() - o.p.ts) / 60000)}</small></button>)}
      {names && peers.map(p => p.freq > lo && p.freq < hi ? <span key={p.id} className="dim" style={{ position: 'absolute', right: 4, top: y(p.freq) - 8, fontSize: 11 }}>{p.name}</span> : null)}
    </div>
    <div className="bar">{off !== 0 && <button className="b sm main" onClick={() => setOff(0)}>Back to dial</button>}{btn.filter(x => x.label).map((x, k) => <button key={k} className="b sm" title={x.text} onClick={() => { sendText(i, x.text); focus(i) }}>{x.label}</button>)}</div>
  </div>
}
