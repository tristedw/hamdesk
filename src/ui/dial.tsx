import { slimAt } from './layout.ts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { bandAt, dlg, fail, freq, get, grpAt, modeAt, radio, radioNr, setCfg, two, txFreq, useS, vfoOf } from './store.ts'
import { band as info, parseFreq } from '../core/bands.ts'
import { ASK, LOOK, askNode, turnTo, web, focus, jump, qsy, setBand, autoMode, setMode, spotKind, spotOk, type SpotKind } from './logic.ts'
import { D, khz, menu, spotIn, useSize } from './bits.tsx'
import { rpc } from './rpc.ts'
import { Knob } from './knob.tsx'
import { Talk } from './talk.tsx'
import type { StoredSpot } from '../server/cluster.ts'

const INK: Record<SpotKind, string> = { qso: 'var(--p-qso)', mult: 'var(--p-mult)', dbl: 'var(--p-dbl)', dupe: 'var(--p-dupe)', no: 'var(--p-dupe)', busy: 'var(--p-dupe)' }
const RANK: Record<SpotKind, number> = { dbl: 0, mult: 1, qso: 2, busy: 3, dupe: 4, no: 5 }

/** Slim when the window is short or the screen shows the frequency itself, unless they picked one. */
function useSlim() { const d = useS(s => s.set.look.dial), z = useS(s => s.set.look.scale), at = useS(s => s.set.view.screen as string | undefined), own = useS(s => s.set.look.own), [h, setH] = useState(window.innerHeight); useEffect(() => { const f = () => setH(window.innerHeight); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f) }, []); return d === 'slim' || (d === 'auto' && (h / z < 740 || slimAt(at, own))) }
export function Dials() {
  const both = useS(s => two(s)), act = useS(s => s.act), slim = useSlim()
  return <div className={'dials' + (both ? ' two' : '') + (slim ? ' slim' : '')}>{(both ? [0, 1] : [0]).map(i => <Dial key={i} i={i} act={act === i} />)}</div>
}

function Dial({ i, act }: { i: number; act: boolean }) {
  const f = useS(s => freq(i, s)), b = useS(s => bandAt(i, s)), mode = useS(s => modeAt(i, s)), r = useS(s => radio(i, s)), tx = useS(s => txFreq(i, s)), cq = useS(s => (s.en[i].cqFreq[b])), auto = useS(s => s.set.auto.on), onAir = useS(s => s.tx.nr === radioNr(i, s))
  const g = useS(s => grpAt(i, s)), [ed, setEd] = useState<string | null>(null), [span, setSpan] = useState(0)
  const [ref, { w, h }] = useSize<HTMLDivElement>()
  const bi = info(b)!, full = Math.min(bi.hi - bi.lo, 600000)
  // start on the part of the band this mode uses, the wheel zooms out to all of it
  const seg = g === 'CW' ? bi.dg - bi.lo : g === 'DG' ? bi.dg - bi.lo + 20000 : 0, inSeg = seg > 0 && f < bi.lo + seg && seg < full
  const sp = span ? Math.min(span, full) : inSeg ? seg : full
  // whole band when zoomed out, a window that pages with the needle when zoomed in
  const lo = !span && inSeg ? bi.lo : sp >= full ? (full < bi.hi - bi.lo ? bi.lo + Math.floor((f - bi.lo) / full) * full : bi.lo) : Math.max(bi.lo, Math.min(bi.hi - sp, bi.lo + Math.floor((f - bi.lo) / (sp / 2) - 0.5) * (sp / 2)))
  const pad = 26, px = (z: number) => pad + ((z - lo) / sp) * (w - pad * 2), at = (x: number) => lo + ((x - pad) / (w - pad * 2)) * sp
  const commit = () => { const n = ed && parseFreq(ed, f); setEd(null); if (n) qsy(i, n) }
  const drag = useRef(false)
  const tune = (e: React.PointerEvent) => { const z = at(spotIn(e, ref.current!)[0]), st = grpAt(i) === 'PH' ? 500 : 100; qsy(i, Math.max(bi.lo, Math.min(bi.hi, Math.round(z / st) * st))) }
  return <section className={'dial' + (act ? ' act' : '')} aria-label={r.name || `Radio ${i + 1}`} onMouseDown={() => { if (!act) focus(i) }}>
    <div className="read">
      {ed === null ? <button className="fq" title="Type a frequency" onClick={() => setEd('')}>{(() => { const s = (f / 1000).toFixed(2), [a, c] = s.split('.'); const k = a.padStart(4, ' '); return <><D v={k.length > 3 ? k.slice(0, -3).trim() + '.' + k.slice(-3) : a} /><small><D v={'.' + c} /></small></> })()}</button>
        : <input className="fqin" autoFocus aria-label="Frequency in kHz" placeholder="14025.5 or +5" value={ed} onChange={e => setEd(e.target.value)} onBlur={() => setEd(null)} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') commit(); if (e.key === 'Escape') setEd(null) }} />}
      <Knob i={i} />
      <div className="row" style={{ gap: 6 }}>
        <select aria-label="Mode" value={mode} onChange={e => (e.target.value === 'auto' ? autoMode(i) : setMode(i, e.target.value))} style={{ minHeight: 25, padding: '1px 4px', width: 72, flex: 'none' }}>{r.connected && <option value="auto">{!auto ? 'Auto, by band' : r.auto === 'held' ? 'Back to auto' : 'Turn auto off'}</option>}{[...new Set(['CW', 'USB', 'LSB', 'RTTY', 'PSK31', 'FT8', 'FT4', 'AM', 'FM', mode])].map(m => <option key={m}>{m}</option>)}</select>
        <button className={'b sm' + (r.split ? ' on' : '')} title={r.split ? `Sending on ${khz(tx)}` : 'Split'} onClick={() => rpc.split(radioNr(i), !r.split).catch(fail)}>{r.split ? `TX ${khz(tx)}` : 'Split'}</button>
        <Talk i={i} />
        {r.ritOn && r.rit !== 0 && <button className="b sm on" title="Clear RIT" onClick={() => rpc.rit(radioNr(i), 0, false)}>RIT {r.rit}</button>}
        <span className={'lamp' + (onAir ? ' tx' : r.connected ? ' on' : r.error ? ' bad' : '')} title={r.error || r.name}><i />{vfoOf(i)}</span>
      </div>
    </div>
    <div className="plate" ref={ref} onWheel={e => setSpan(Math.max(20000, Math.min(full, sp * (e.deltaY > 0 ? 1.4 : 0.7))))} onPointerDown={e => { if ((e.target as Element).closest('.sp') || e.button) return; drag.current = true; e.currentTarget.setPointerCapture(e.pointerId); tune(e) }} onPointerMove={e => { if (drag.current) tune(e) }} onPointerUp={() => { drag.current = false }}>
      {w > 0 && <svg aria-hidden="true"><Scale lo={lo} sp={sp} px={px} h={h} w={w} b={b} /><Spots i={i} b={b} lo={lo} hi={lo + sp} px={px} w={w} rows={h < 70 ? 1 : 3} />
        {cq !== undefined && cq >= lo && cq <= lo + sp && <g transform={`translate(${px(cq)},0)`}><path d={`M0 ${h - 15}l-6 9h12z`} fill="#fff7dc" /></g>}
        {r.split && tx >= lo && tx <= lo + sp && <line x1={px(tx)} x2={px(tx)} y1={0} y2={h} stroke="#cf2f20" strokeWidth={2} strokeDasharray="4 4" />}
        <g className="needle" style={{ transform: `translateX(${px(f)}px)` }}><rect x={-1.5} y={0} width={3} height={h} fill="#cf2f20" /><rect x={2} y={0} width={3} height={h} fill="#5a4310" opacity=".22" /></g></svg>}
    </div>
    <Bands i={i} b={b} />
  </section>
}
const SEGS = [['CW', 'cw'], ['data', 'dg'], ['phone', 'hi']] as const
function Scale({ lo, sp, px, h, w, b }: { lo: number; sp: number; px: (f: number) => number; h: number; w: number; b: string }) {
  const steps = [1, 2, 5, 10, 25, 50, 100, 250, 500], per = sp / 1000 / Math.max(1, w / 9), min = steps.find(s => s >= per) ?? 500, big = [5, 10, 25, 50, 100, 250, 500, 1000].find(s => s >= min * 4 && (s / (sp / 1000)) * (w - 52) > 54) ?? 1000
  const thin = h < 70, y = h - (thin ? 18 : 34), t: React.ReactNode[] = []
  for (let k = Math.ceil(lo / 1000 / min) * min; k <= (lo + sp) / 1000; k += min) { const x = px(k * 1000), m = k % big === 0; t.push(<line key={k} x1={x} x2={x} y1={y} y2={y - (m ? 13 : k % (min * 5) === 0 ? 9 : 6)} stroke="#2a2416" strokeWidth={m ? 1.8 : 1} />); if (m) t.push(<text key={'t' + k} x={x} y={y + 13} fontSize={12} fontWeight={500} textAnchor="middle">{k}</text>) }
  const bi = info(b)!
  let from = bi.lo
  return <g>{SEGS.map(([l, k]) => { const to = bi[k], a = Math.max(px(from), 0), z = Math.min(px(to), w); from = to; return z - a > 30 ? <g key={l}><rect x={a + 1} y={thin ? h - 3 : h - 14} width={z - a - 2} height={thin ? 3 : 14} fill={l === 'CW' ? '#2a6a72' : l === 'data' ? '#8a5a9c' : '#b0702a'} />{!thin && <text x={a + 7} y={h - 3.5} fontSize={10} fontWeight={500} style={{ fill: '#fff7dc' }}>{l}</text>}</g> : null })}<line x1={0} x2={w} y1={y} y2={y} stroke="#2a2416" strokeWidth={1.4} />{t}</g>
}
function Spots({ i, b, lo, hi, px, w, rows }: { i: number; b: string; lo: number; hi: number; px: (f: number) => number; w: number; rows: number }) {
  const m = useS(s => s.spots), rev = useS(s => s.rev), set = useS(s => s.set.filter), t = useS(s => Math.floor(s.tick / 15)), call = useS(s => s.en[i].call)
  const l = useMemo(() => {
    const s = get(), now = Date.now(), ends = [-9, -9, -9].map(() => [] as [number, number][])
    return [...m.values()].filter(p => p.band === b && p.freq >= lo && p.freq <= hi && spotOk(p, s, now)).map(p => ({ p, k: spotKind(p, s) })).sort((x, y) => RANK[x.k] - RANK[y.k] || y.p.ts - x.p.ts).slice(0, 260).map(({ p, k }) => {
      const x = px(p.freq), tw = p.call.length * 7 + 7, a = Math.max(1, Math.min(w - tw - 1, x - 5))
      let row = -1
      if (k !== 'no') for (let r = 0; r < rows; r++) if (ends[r].every(([c, d]) => a > d + 2 || a + tw < c - 2) && ends.slice(0, r).every(e => e.every(([c, d]) => x < c - 1 || x > d + 1))) { ends[r].push([a, a + tw]); row = r; break }
      return { p, k, x, a, tw, row }
    })
  }, [m, rev, set, t, b, lo, hi, w, rows])
  const top = rows - 1, foot = rows > 1 ? 64 : 27
  return <g>{l.map(({ p, k, x, a, tw, row }) => <g key={p.id} className="sp" onPointerDown={e => e.stopPropagation()} onClick={() => jump(i, p)} onContextMenu={e => spotMenu(e, i, p)}><title>{`${p.call} ${khz(p.freq)} ${p.comment}`}</title>
    <line x1={x} x2={x} y1={row < 0 ? foot - (rows > 1 ? 18 : 11) : 14 + (top - row) * 15} y2={foot} stroke={INK[k]} strokeWidth={row < 0 ? 1.5 : 1} />
    {row >= 0 && <><rect x={a} y={1 + (top - row) * 15} width={tw} height={14} rx={2} fill={p.call === call ? '#fffbe9' : 'transparent'} /><text x={a + 3.5} y={12 + (top - row) * 15} fontSize={11} fontWeight={k === 'mult' || k === 'dbl' ? 600 : 500} style={{ fill: INK[k] }} textDecoration={k === 'dupe' ? 'line-through' : undefined}>{p.call}</text></>}</g>)}</g>
}
export function spotMenu(e: React.MouseEvent, i: number, p: StoredSpot) {
  e.stopPropagation()
  const s2 = get().set
  menu(e, [
    { l: `Go to ${p.call}`, run: () => jump(i, p) }, ...(two() ? [{ l: 'Go there on the other radio', run: () => { focus(1 - i); jump(1 - i, p) } }] : []), { l: 'Go there without split', run: () => jump(i, p, false) }, null,
    { l: 'Turn the antenna there', run: () => turnTo(i, p.call) }, { l: 'Spots of this call', run: () => dlg('history', { call: p.call }) }, ...ASK.slice(0, 2).map(([l, f]) => ({ l: `Cluster: ${l.toLowerCase()}`, run: () => { askNode(f(p.call)) } })), { l: 'Open on QRZ.com', run: () => { web(LOOK[0][1](p.call)) } }, null,
    { l: s2.favorites.includes(p.call) ? 'Not a special call' : 'Mark as a special call', run: () => { setCfg(s => { s.favorites = s.favorites.includes(p.call) ? s.favorites.filter(c => c !== p.call) : [...s.favorites, p.call] }) } }, ...(p.by && p.src !== 'self' ? [{ l: `Trust spots by ${p.by.split(' ').at(-1)}`, run: () => { setCfg(s => { s.filter.preferred.push(p.by.split(' ').at(-1)!.replace(/[-#].*$/, '')) }) } }] : []),
    { l: 'Remove', run: () => { rpc.dropSpots({ ids: [p.id] }) } }, { l: 'Remove all on this band', run: () => { rpc.dropSpots({ band: p.band }) } }, { l: 'Remove all but mine', run: () => { rpc.dropSpots({ band: p.band, keepSelf: true }) } },
    { l: 'Never show this call', run: () => { setCfg(s => { s.filter.blackCalls.push(p.call) }) } }, ...(p.by ? [{ l: `Ignore spots by ${p.by}`, run: () => { setCfg(s => { s.filter.blackSpotters.push(p.by) }) } }] : []),
  ])
}
function Bands({ i, b }: { i: number; b: string }) {
  const eng = useS(s => s.eng), m = useS(s => s.spots), rev = useS(s => s.rev), t = useS(s => Math.floor(s.tick / 10)), set = useS(s => s.set.filter)
  const bs = (eng?.def.bands ?? ['160m', '80m', '40m', '20m', '15m', '10m']).filter(x => info(x))
  const n = useMemo(() => { const s = get(), now = Date.now(), c: Record<string, number> = {}; if (eng) for (const p of m.values()) if (spotOk(p, s, now)) { const k = spotKind(p, s); if (k === 'mult' || k === 'dbl') c[p.band] = (c[p.band] ?? 0) + 1 } return c }, [m, rev, t, set, eng])
  const big = bs.length > 12 ? bs.slice(0, 12) : bs
  return <div className="bands">{big.map(x => <button key={x} className={'b' + (x === b ? ' on' : '')} title={n[x] ? `${n[x]} new mults spotted on ${x}` : x} onClick={() => setBand(i, x)}>{x.replace(/m$/, '')}{n[x] > 0 && <sup>{n[x]}</sup>}</button>)}</div>
}
