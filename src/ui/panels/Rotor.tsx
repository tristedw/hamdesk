import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { geoAzimuthalEquidistant, geoCircle, geoGraticule10, geoPath } from 'd3-geo'
import { feature, mesh } from 'topojson-client'
import type { Topology, GeometryCollection } from 'topojson-specification'
import world from 'world-atlas/countries-110m.json'
import { bandAt, cty, dlg, fail, histMap, setCfg, toast, useS } from '../store.ts'
import { Chk, D, Seg, Void, menu, useSize, useView } from '../bits.tsx'
import { rpc } from '../rpc.ts'
import * as L from '../logic.ts'
import { bearing, distance, gridToLL, isGrid, llToGrid, subsolar } from '../../core/geo.ts'
import { CAL_STEPS, MEM_KEYS, canJog, callArea, compass, isOwn, modelOf, pad3, wrap, type RotorAct, type RotorMem, type RotorState } from '../../core/rotor.ts'
import type { RotorCfg } from '../../core/settings.ts'
import '../rotor.css'

type LL = [number, number]
const xy = (deg: number, r: number) => { const a = ((deg - 90) * Math.PI) / 180; return [+(Math.cos(a) * r).toFixed(1), +(Math.sin(a) * r).toFixed(1)] as const }
const arc = (from: number, to: number, r: number) => { const [x1, y1] = xy(from, r), [x2, y2] = xy(to, r); return `M${x1},${y1}A${r},${r} 0 ${wrap(to - from) > 180 ? 1 : 0} 1 ${x2},${y2}` }
const NONE: RotorState = { id: '', online: false, az: -1, st: 'idle', tgt: -1, msg: '', fault: false }
const km = (n: number) => `${Math.round(n).toLocaleString('en-US')} km`
const act = (id: string, a: RotorAct) => rpc.rotorAct(id, a).catch(fail)
const home = (grid: string, call: string): LL | null => gridToLL(grid) ?? (e => (e ? ([e.lat, e.lon] as LL) : null))(call ? cty.c.lookup(call) : null)

export function RotorPanel() {
  const cfg = useS(s => s.set.rotors), all = useS(s => s.rotors), bands = useS(s => bandAt(s.act, s)), [id, setId] = useView('rotor.id', ''), [tab, setTab] = useState<'turn' | 'setup'>('turn')
  const list = cfg.filter(c => c.kind !== 'none'), c = list.find(x => x.id === id) ?? list.find(x => x.bands.includes(bands)) ?? list[0]
  if (!c) return <div className="p"><Void act="Add a rotor" run={() => dlg('settings', 'rotors')}>Turn your antennas from here, or with Alt J on any call. There is a practice rotor if you want a look first.</Void></div>
  const s = all[c.id] ?? { ...NONE, id: c.id }, run = s.st !== 'idle'
  const esc = (e: React.KeyboardEvent) => { if (e.key === 'Escape') act(c.id, { t: 'stop' }) }
  return <div className="p rt" data-own-keys tabIndex={-1} onKeyDown={esc}>
    <div className="bar">
      {list.length > 1 ? list.map(x => { const r = all[x.id]; return <button key={x.id} className={'b sm' + (x.id === c.id ? ' on' : '')} aria-pressed={x.id === c.id} onClick={() => setId(x.id)}>{x.name} {r?.online && r.az >= 0 ? pad3(r.az) : 'offline'}</button> }) : <b className="rt-name">{c.name}</b>}
      <span className={'lamp' + (s.online ? ' on' : ' bad')}><i />{s.online ? 'Connected' : 'Offline'}</span>
      {s.online && <span className={'rt-st' + (s.fault ? ' warn' : run ? ' run' : '')}>{s.fault ? `Fault: ${s.msg}` : s.st === 'wait' ? 'Waiting to reverse' : s.ph ? 'Calibrating' : s.st === 'cw' ? 'Turning CW' : s.st === 'ccw' ? 'Turning CCW' : 'Stopped'}</span>}
      <span className="grow" />{s.online && <button className="b sm quick" onClick={() => act(c.id, { t: 'stop' })}>Stop</button>}<Seg v={tab} o={[['turn', 'Turn'], ['setup', 'Set up']]} set={setTab} label="Rotor pages" />
    </div>
    {!s.online && <div className="rt-note"><span>{s.msg.replace(/^Error: /, '') || 'Looking for the controller'}</span><button className="b sm" onClick={() => dlg('settings', 'rotors')}>Check the connection</button></div>}
    {s.online && s.cal === false && !s.ph && <div className="rt-note"><span>Not calibrated yet, so it will not turn to a heading.</span><button className="b sm" onClick={() => setTab('setup')}>Calibrate</button></div>}
    <div className="scroll">
      {tab === 'turn' ? <Turn c={c} s={s} others={list.filter(x => x.id !== c.id).map(x => all[x.id]).filter(x => x?.online && x.az >= 0)} /> : <Setup c={c} s={s} />}
    </div>
  </div>
}

function Turn({ c, s, others }: { c: RotorCfg; s: RotorState; others: RotorState[] }) {
  const go = (d: number) => { act(c.id, { t: 'turn', deg: Math.round(wrap(d)) % 360 }) }
  return <div className="rt-grid">
    <Glass c={c} s={s} go={go} />
    <Deck c={c} s={s} go={go} />
    <BeamMap s={s} others={others} go={go} />
  </div>
}

function Glass({ c, s, go }: { c: RotorCfg; s: RotorState; go: (d: number) => void }) {
  const m = s.mem, over = m ? m.range - 360 : 0, on = s.online && s.az >= 0, pct = (r: number) => `${Math.min(100, Math.max(0, (r / m!.range) * 100))}%`, start = m ? wrap(m.start - c.offset) : 0, [ref, sz] = useSize<HTMLElement>(), u = Math.min(1.6, Math.max(1, 320 / Math.max(1, Math.min(sz.h - 20, sz.w * 0.5))))
  const tick = useMemo(() => Array.from({ length: 72 }, (_, i) => { const d = i * 5, big = d % 30 === 0, [x1, y1] = xy(d, 124), [x2, y2] = xy(d, big ? 110 : d % 10 ? 119 : 115); return <line key={d} x1={x1} y1={y1} x2={x2} y2={y2} className={big ? 't1' : 't2'} /> }), [])
  const click = (e: React.MouseEvent<SVGSVGElement>) => { const q = e.currentTarget.getBoundingClientRect(), x = e.clientX - q.left - q.width / 2, y = e.clientY - q.top - q.height / 2; if (Math.hypot(x, y) > Math.min(q.width, q.height) * 0.05) go((Math.atan2(x, -y) * 180) / Math.PI) }
  const key = (e: React.KeyboardEvent) => { const n = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (n && on) { e.preventDefault(); e.stopPropagation(); go(s.az + n * (e.shiftKey ? 10 : 1)) } }
  return <section ref={ref} className={'glass' + (on ? '' : ' off')} aria-label="Heading">
    <svg className="dialr" viewBox="-160 -160 320 320" tabIndex={0} role="slider" aria-label={`${c.name}, click to turn`} aria-valuemin={0} aria-valuemax={359} aria-valuenow={on ? Math.round(s.az) % 360 : undefined} onClick={click} onKeyDown={key}>
      <circle r={126} className="face" />
      {over > 0 && <path d={arc(start, start + over, 126)} className="over"><title>Can be reached two ways</title></path>}
      {tick}
      {Array.from({ length: 12 }, (_, i) => { const d = i * 30, card = d % 90 === 0, [x, y] = xy(d, 145); return <text key={d} x={x} y={y} textAnchor="middle" dominantBaseline="central" className={card ? 'card' : ''} style={{ fontSize: (card ? 17 : 12) * u }}>{card ? 'NESW'[d / 90] : d}</text> })}
      {m && <line y1={-126} y2={-104} className="endstop" transform={`rotate(${start})`}><title>End stop</title></line>}
      {s.tgt >= 0 && <g transform={`rotate(${s.tgt})`} className="aim"><line y1={-20} y2={-103} /><circle cy={-108} r={5} /></g>}
      {on && <g transform={`rotate(${s.az})`}><path d="M0,-108L7,-18L-7,-18Z" className="hand" /><path d="M0,40L5,-18L-5,-18Z" className="tail" /></g>}
      <circle r={9} className="hub" />
    </svg>
    <div className="readout">
      <div className="heading" aria-live="polite">{on ? <D v={pad3(s.az)} /> : '---'}<sup>°</sup></div>
      <div className="way">{!on ? 'No heading yet' : s.st === 'cw' || s.st === 'ccw' ? <span className="run">Turning {s.st === 'cw' ? 'clockwise' : 'counter clockwise'}</span> : <>Pointing <b>{compass(s.az)}</b></>}</div>
      {m && s.raw !== undefined && <div className="travel"><div className="ends"><span>CCW stop</span><span>CW stop</span></div><div className="track">{over > 0 && <i className="two" style={{ width: pct(over) }} />}{over > 0 && <i className="two lo" style={{ width: pct(over) }} />}{s.rawTgt !== undefined && <i className="to" style={{ left: pct(s.rawTgt) }} />}<i className="at" style={{ left: pct(s.raw) }} /></div></div>}
      <dl><div><dt>Target</dt><dd>{s.tgt >= 0 ? `${Math.round(s.tgt) % 360}°` : 'None'}</dd></div>{m && s.raw !== undefined && <div><dt>Travel</dt><dd>{Math.round(s.raw)} of {m.range}°</dd></div>}{s.adc !== undefined && <div><dt>Sensor</dt><dd>{s.adc.toFixed(1)}</dd></div>}<div><dt>Controller</dt><dd>{s.online ? s.msg.replace(/^./, x => x.toUpperCase()) || 'Ready' : 'Offline'}</dd></div></dl>
    </div>
  </section>
}

/** Runs while it is held. The server stops the rotor by itself if we go quiet. */
function Hold({ id, dir, children }: { id: string; dir: 1 | -1; children: ReactNode }) {
  const [on, setOn] = useState(false), t = useRef<ReturnType<typeof setInterval>>(undefined)
  const up = () => { if (!t.current) return; clearInterval(t.current); t.current = undefined; setOn(false); act(id, { t: 'stop' }) }
  const down = () => { if (t.current) return; const f = () => { rpc.rotorAct(id, { t: 'jog', dir }).catch(e => { clearInterval(t.current); t.current = undefined; setOn(false); fail(e) }) }; t.current = setInterval(f, 500); setOn(true); f() }
  const last = useRef(up); last.current = up
  useEffect(() => { const f = () => last.current(); window.addEventListener('blur', f); return () => { window.removeEventListener('blur', f); f() } }, [])
  return <button className={'b hold' + (on ? ' held' : '')} onPointerDown={e => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); down() }} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up} onContextMenu={e => e.preventDefault()} onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); if (!e.repeat) down() } }} onKeyUp={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); up() } }} onBlur={up}>{children}</button>
}

const ROSE = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
function Deck({ c, s, go }: { c: RotorCfg; s: RotorState; go: (d: number) => void }) {
  const [v, setV] = useState(''), [name, setName] = useState<string | null>(null), pre = useS(x => x.set.aim.presets), i = useS(x => x.act), call = useS(x => x.en[x.act].call), n = /^\d{1,3}$/.test(v) && +v < 360 ? +v : null
  const keep = () => { const t = (name ?? '').trim().slice(0, 10); if (t && n !== null) { setCfg(x => { x.aim.presets.push({ name: t, deg: n }) }); setName(null); setV('') } }
  return <section className="deck" aria-label="Turn">
    <form className="row wrap" onSubmit={e => { e.preventDefault(); if (n === null) return toast('Type a heading from 0 to 359', 'warn'); go(n) }}>
      <input className="deg" aria-label="Heading in degrees" inputMode="numeric" placeholder="Heading" value={v} onChange={e => setV(e.target.value.replace(/\D/g, '').slice(0, 3))} /><button className="b main">Turn</button>
      {name === null ? <button type="button" className="b" disabled={n === null} onClick={() => setName('')}>Save as preset</button> : <><input autoFocus aria-label="Preset name" placeholder="EU, JA" style={{ width: 84 }} value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); keep() } if (e.key === 'Escape') { e.stopPropagation(); setName(null) } }} /><button type="button" className="b" onClick={keep}>Save {v}</button></>}
      <button type="button" className="b" disabled={!call} onClick={() => L.turn(i)}>Turn to {call || 'the call'}</button><button type="button" className="b" disabled={!call} onClick={() => L.turn(i, true)}>Long path</button>
    </form>
    <div className="pre">{ROSE.map((r, k) => <button key={r} className="b" title={`Turn to ${k * 45}`} onClick={() => go(k * 45)}><span>{r}</span><small>{k * 45}°</small></button>)}</div>
    {pre.length > 0 && <div className="pre own">{pre.map((p, k) => <button key={k + p.name} className="b mine" title="Right click to remove" onClick={() => go(p.deg)} onContextMenu={e => menu(e, [{ l: `Remove ${p.name}`, run: () => { setCfg(x => { x.aim.presets.splice(k, 1) }) } }])}><span>{p.name}</span><small>{p.deg}°</small></button>)}</div>}
    {canJog(c.kind) && <div className="row jogs"><Hold id={c.id} dir={-1}>Hold for CCW</Hold><Hold id={c.id} dir={1}>Hold for CW</Hold></div>}
    <button className={'halt' + (s.st !== 'idle' ? ' live' : '')} disabled={!s.online} title="Esc in this panel, Ctrl Alt J anywhere" onClick={() => act(c.id, { t: 'stop' })}>Stop</button>
  </section>
}

// ---- map. Centred on the station, so any straight line out from the middle is a real beam heading.
const topo = world as unknown as Topology<{ countries: GeometryCollection; land: GeometryCollection }>, land = feature(topo, topo.objects.land), edges = mesh(topo, topo.objects.countries, (a, b) => a !== b)
const R = 290, FAR = Math.PI * 6371
interface Pin { ll: LL; name: string; src: string }
function BeamMap({ s, others, go }: { s: RotorState; others: RotorState[]; go: (d: number) => void }) {
  const st = useS(x => x.set.station), beam = useS(x => x.set.aim.beam), min = useS(x => Math.floor(x.tick / 60)), me = home(st.grid, st.call)
  const [z, setZ] = useState({ k: 1, x: 0, y: 0 }), [cur, setCur] = useState<LL | null>(null), [pin, setPin] = useState<Pin | null>(null), [q, setQ] = useState(''), [say, setSay] = useState(''), svg = useRef<SVGSVGElement>(null), [box, bs] = useSize<HTMLDivElement>(), drag = useRef<{ x: number; y: number; zx: number; zy: number; far: boolean } | null>(null), ask = useRef(0)
  const lat = me?.[0] ?? 0, lon = me?.[1] ?? 0
  const m = useMemo(() => { const proj = geoAzimuthalEquidistant().rotate([-lon, -lat]).scale(R / Math.PI).translate([0, 0]).clipAngle(179.9).precision(0.3), p = geoPath(proj); return { proj, p, land: p(land) ?? '', edges: p(edges) ?? '', grat: p(geoGraticule10()) ?? '' } }, [lat, lon])
  const night = useMemo(() => { const [a, b] = subsolar(Date.now()); return m.p(geoCircle().center([b > 0 ? b - 180 : b + 180, -a]).radius(90)()) ?? '' }, [m, min])
  const hold = (k: number, x: number, y: number) => { const lim = 320 * (k - 1); return { k, x: Math.min(lim, Math.max(-lim, x)), y: Math.min(lim, Math.max(-lim, y)) } }
  const at = (e: { clientX: number; clientY: number }) => { const b = svg.current!.getBoundingClientRect(), f = 640 / Math.min(b.width, b.height); return [(e.clientX - b.left - b.width / 2) * f, (e.clientY - b.top - b.height / 2) * f] as const }
  const zoom = (by: number, px = 0, py = 0) => setZ(o => { const k = Math.min(12, Math.max(1, o.k * by)), f = k / o.k; return hold(k, px - (px - o.x) * f, py - (py - o.y) * f) })
  useEffect(() => { const el = svg.current; if (!el) return; const f = (e: WheelEvent) => { e.preventDefault(); const [x, y] = at(e); zoom(Math.exp(-e.deltaY * 0.0016), x, y) }; el.addEventListener('wheel', f, { passive: false }); return () => el.removeEventListener('wheel', f) }, [!me])
  if (!me) return <section className="beam none"><p>Set your grid square and a map of true headings shows up here.</p><button className="b" onClick={() => dlg('settings', 'station')}>Set the grid</button></section>
  const spot = (e: { clientX: number; clientY: number }): LL | null => { const [a, b] = at(e), x = (a - z.x) / z.k, y = (b - z.y) / z.k; if (Math.hypot(x, y) > R) return null; const l = m.proj.invert!([x, y]); return l && Number.isFinite(l[0]) ? [l[1], l[0]] : null }
  const aim = (p: Pin, long = false) => { setPin(p); go(bearing(me, p.ll) + (long ? 180 : 0)) }
  const find = async () => {
    const t = q.trim(), n = ++ask.current
    if (!t) return
    const done = (p: Pin) => { if (n !== ask.current) return; aim(p); setSay(`Turning to ${p.name}, ${p.src}`) }
    const g = gridToLL(t)
    if (g) return done({ ll: g, name: t.toUpperCase(), src: 'middle of the grid' })
    const call = t.toUpperCase()
    if (/^[A-Z0-9/]{3,16}$/.test(call) && /\d/.test(call) && /[A-Z]/.test(call)) {
      if (/\/(MM|AM)$/.test(call)) return setSay(`${call} is at sea or in the air, so it has no fixed spot`)
      const h = histMap.get(call)?.Loc1, e = cty.c.lookup(call)
      if (h && isGrid(h)) return done({ ll: gridToLL(h)!, name: call, src: `grid ${h} from your call history` })
      if (!e) return setSay(`No country matches ${call}`)
      if (/United States|Alaska|Hawaii|Puerto Rico|Guam/.test(e.name) && !call.includes('/')) { setSay(`Looking up ${call}`); const u = await rpc.usCall(call).catch(() => null); if (u) return done({ ll: [u.lat, u.lon], name: call, src: 'from the licence address' }) }
      const a = callArea(call, e.name)
      return done(a ? { ll: [a.lat, a.lon], name: call, src: `middle of ${a.name}, from the call area` } : { ll: [e.lat, e.lon], name: call, src: `middle of ${e.name}` })
    }
    setSay(`Searching for ${t}`)
    try { const p = await rpc.findPlace(t); if (p) done({ ll: [p.lat, p.lon], name: p.name, src: 'from OpenStreetMap' }); else if (n === ask.current) setSay(`Nothing found for ${t}`) } catch { if (n === ask.current) setSay('The place search did not answer. Calls and grids work without internet.') }
  }
  const P = pin && m.proj([pin.ll[1], pin.ll[0]]), pb = pin ? bearing(me, pin.ll) : 0, on = s.online && s.az >= 0, k = z.k, u = Math.min(2, 640 / Math.max(1, Math.min(bs.w, bs.h))) /* letters stay the same size on a small map */, show = cur ?? null, sb = show ? bearing(me, show) : 0
  return <section className="beam" aria-label="Map">
    <div className="mapw" ref={box}><svg ref={svg} viewBox="-320 -320 640 640" tabIndex={0} aria-label="Map centred on your station. Click to turn there, shift click for long path."
      onPointerDown={e => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); const [x, y] = at(e); drag.current = { x, y, zx: z.x, zy: z.y, far: false } }}
      onPointerMove={e => { const d = drag.current; if (d) { const [x, y] = at(e); if (Math.hypot(x - d.x, y - d.y) > 5) d.far = true; if (d.far) setZ(o => hold(o.k, d.zx + x - d.x, d.zy + y - d.y)) } setCur(spot(e)) }}
      onPointerUp={e => { const d = drag.current; drag.current = null; if (!d || d.far) return; const l = spot(e); if (l) { setSay(''); aim({ ll: l, name: llToGrid(l[0], l[1]), src: '' }, e.shiftKey) } }}
      onPointerCancel={() => { drag.current = null }} onPointerLeave={() => setCur(null)}
      onKeyDown={e => { if (e.key === '+' || e.key === '=') zoom(1.6); if (e.key === '-') zoom(1 / 1.6); if (e.key === '0') setZ({ k: 1, x: 0, y: 0 }) }}>
      <defs><clipPath id="rt-clip"><circle r={R} /></clipPath></defs>
      <g transform={`translate(${z.x} ${z.y}) scale(${k})`}>
        <g clipPath="url(#rt-clip)"><circle r={R} className="sea" /><path d={m.grat} className="grat" /><path d={m.land} className="land" /><path d={m.edges} className="edges" /><path d={night} className="night" />
          {[5000, 10000, 15000].map(d => <circle key={d} r={(d / FAR) * R} className="ring" />)}
          {Array.from({ length: 12 }, (_, i) => { const [x, y] = xy(i * 30, R); return <line key={i} x2={x} y2={y} className="spoke" /> })}
          {others.map(o => { const [x, y] = xy(o.az, R); return <line key={o.id} x2={x} y2={y} className="other" /> })}
          {on && <g transform={`rotate(${s.az})`}><path d={`M0,0L${xy(-beam / 2, R + 2).join()}A${R + 2},${R + 2} 0 0 1 ${xy(beam / 2, R + 2).join()}Z`} className="lobe" /><line y2={-R} className="ray" /></g>}
          {s.tgt >= 0 && <line y2={-R} className="want" transform={`rotate(${s.tgt})`} />}
          {P && <><line x2={P[0]} y2={P[1]} className="path" /><line x2={xy(pb + 180, R)[0]} y2={xy(pb + 180, R)[1]} className="path long" /></>}
        </g>
        {[5000, 10000, 15000].map(d => <text key={d} x={4 / k} y={-(d / FAR) * R - 3 / k} fontSize={(10.5 * u) / k} strokeWidth={(3 * u) / k} className="dist">{d / 1000}k km</text>)}
        <circle r={R} className="rim" />
        {Array.from({ length: 12 }, (_, i) => { const d = i * 30, card = d % 90 === 0, [x, y] = xy(d, R + 16); return <text key={d} x={x} y={y} textAnchor="middle" dominantBaseline="central" fontSize={((card ? 14 : 11) * u) / Math.sqrt(k)} className={card ? 'card' : ''}>{card ? 'NESW'[d / 90] : d}</text> })}
        {P && <g transform={`translate(${P[0]} ${P[1]})`} className="pin"><circle r={9 / k} /><circle r={3 / k} className="dot" /></g>}
        <circle r={5 / k} className="qth" />
      </g>
    </svg><div className="zoom"><button className="gb" aria-label="Zoom in" onClick={() => zoom(1.6)}>+</button><button className="gb" aria-label="Zoom out" onClick={() => zoom(1 / 1.6)}>−</button></div>{k > 1 && <button className="gb fit" onClick={() => setZ({ k: 1, x: 0, y: 0 })}>Whole map</button>}</div>
    <div className="mside">
      <form onSubmit={e => { e.preventDefault(); find() }}><label>Point at<input value={q} placeholder="Call, grid or place" autoComplete="off" spellCheck={false} onChange={e => setQ(e.target.value)} /></label><button className="gb hot">Turn</button></form>
      <p className="say" aria-live="polite">{say}</p>
      <div className="fact"><span>{show ? 'Under the cursor' : pin ? 'Pin' : 'Click the map to turn there. Shift click takes the long path.'}</span>
        {show ? <><b><D v={pad3(sb)} />°</b><span>{llToGrid(show[0], show[1])}, {km(distance(me, show))}, long path {pad3(sb + 180)}°</span></> : pin && <><b><D v={pad3(pb)} />°</b><span>{pin.name}, {km(distance(me, pin.ll))}</span></>}</div>
      <div className="row"><button className="gb" disabled={!pin} onClick={() => pin && aim(pin)}>Short path</button><button className="gb" disabled={!pin} onClick={() => pin && aim(pin, true)}>Long path</button></div>
    </div>
  </section>
}

// ---- set up
/** Asks once more before it does something you would not want by accident. */
function Sure({ l, ask, yes, run, cls = '', off }: { l: string; ask: string; yes: string; run: () => void; cls?: string; off?: boolean }) {
  const [q, setQ] = useState(false)
  return q ? <div className="sure" role="alertdialog" aria-label={ask}><span>{ask}</span><button className="b main" autoFocus onClick={() => { setQ(false); run() }}>{yes}</button><button className="b" onClick={() => setQ(false)}>Cancel</button></div> : <button className={'b ' + cls} disabled={off} onClick={() => setQ(true)}>{l}</button>
}
const G: [string, [key: string, label: string, unit: string, hint?: string, pick?: [number, string][]][]][] = [
  ['Travel', [['RANGE', 'Stop to stop', 'degrees', '450 for a G-450ADC, 360 for a G-450A.'], ['START', 'Heading at the CCW stop', 'degrees', '0 if full left points north, 180 for a south stop.'], ['MARGIN', 'Soft limit inside each stop', 'degrees'], ['OVL', 'Overlap', '', 'The striped part can be reached two ways.', [[0, 'Take the shortest way'], [1, 'Stay out of the overlap']]]]],
  ['Motion', [['LEADCW', 'Stop early turning CW', 'degrees'], ['LEADCCW', 'Stop early turning CCW', 'degrees', 'Covers the coast after the motor cuts out. Calibration sets both.'], ['TUNE', 'Self tune after each turn', '', 'Checks where it stopped and nudges the lead for that direction.', [[1, 'On'], [0, 'Off']]], ['DB', 'Ignore turns smaller than', 'degrees'], ['DIRDLY', 'Rest before reversing', 'ms', 'Protects the motor and gears.'], ['MAXRUN', 'Longest single run', 'seconds']]],
  ['Sensor and safety', [['RUNOFF', 'Reading shift while running', 'counts', 'The pot reads high while the motor pulls current. Calibration sets it.'], ['AVG', 'Samples per reading', '', 'Highest and lowest are thrown out.'], ['FILT', 'Rolling average', 'readings', 'Each one is 20 ms. More is steadier, fewer is faster.'], ['STALL', 'Call it stalled after', 'ms', 'No movement for this long stops the motor.']]],
]
function MemBox({ id, k, m, off }: { id: string; k: string; m: RotorMem; off: boolean }) {
  const d = MEM_KEYS[k], v = String(m[d.of]), [t, setT] = useState(v)
  useEffect(() => setT(v), [v])
  const go = () => { const n = parseFloat(t); if (t === v) return; if (!(n >= d.lo && n <= d.hi)) { setT(v); return toast(`Use ${d.lo} to ${d.hi}`, 'warn') } act(id, { t: 'set', key: k, v: n }) }
  return <input id={'rt-' + k} type="number" min={d.lo} max={d.hi} step={d.mul ? 0.1 : 1} disabled={off} value={t} onChange={e => setT(e.target.value)} onBlur={go} onKeyDown={e => { if (e.key === 'Enter') go() }} />
}
function Setup({ c, s }: { c: RotorCfg; s: RotorState }) {
  const st = useS(x => x.set.station), aim = useS(x => x.set.aim), share = useS(x => x.set.rotorShare), log = useS(x => x.rotorLog[c.id]), [adr, setAdr] = useState(''), [say, setSay] = useState(''), [real, setReal] = useState(''), [done, setDone] = useState(false), was = useRef(0), m = s.mem, ph = s.ph ?? 0, off = !s.online || ph > 0, me = home(st.grid, st.call)
  useEffect(() => { if (was.current && !ph && s.msg === 'cal done') setDone(true); if (ph) setDone(false); was.current = ph }, [ph, s.msg])
  const find = async () => { if (!adr.trim()) return; setSay('Searching'); try { const p = await rpc.findPlace(adr.trim()); if (!p) return setSay('Nothing found. Try adding the town or province.'); const g = llToGrid(p.lat, p.lon); setCfg(x => { x.station.grid = g }); setAdr(''); setSay(`Set to ${g}, ${p.name}`) } catch { setSay('The address search did not answer. Type a grid square instead.') } }
  const setGrid = (g: string) => { g = g.trim().toUpperCase(); if (g === st.grid.toUpperCase()) return; if (!isGrid(g)) return setSay('A grid looks like FN31 or FN31PR.'); setCfg(x => { x.station.grid = g }); setSay('Saved') }
  const head = (raw: number) => pad3((m?.start ?? 0) + raw - c.offset)
  return <div className="rset">
    {isOwn(c.kind) && <section className="tool"><h3>Calibration</h3><p className="dim">Runs stop to stop both ways and times the sweep to straighten out the pot, then measures the coast. About five minutes.</p>
      {ph ? <button className="b" onClick={() => act(c.id, { t: 'stop' })}>Abort calibration</button> : <Sure l="Run auto calibration" cls="main" off={off} ask="The rotor will run to both stops and back. Is it clear?" yes="Start" run={() => act(c.id, { t: 'cal' })} />}
      {(ph > 0 || done) && <ol className="steps">{CAL_STEPS.map((t, i) => { const k = done || i + 1 < ph ? 'done' : i + 1 === ph ? 'now' : ''; return <li key={t} className={k} aria-current={k === 'now' ? 'step' : undefined}><span>{i + 1}</span>{t}<em>{k === 'done' ? 'Done' : k ? 'Running' : ''}</em></li> })}</ol>}
      <form className="row wrap" onSubmit={e => { e.preventDefault(); const n = +real; if (!real || !(n >= 0 && n < 360)) return toast('Type the real heading, 0 to 359', 'warn'); if (s.st !== 'idle') return toast('Stop the rotor first', 'warn'); act(c.id, { t: 'learn', deg: n }); setReal('') }}><label className="row">The antenna is really at <input type="number" min={0} max={359} style={{ width: 74 }} value={real} onChange={e => setReal(e.target.value)} /></label><button className="b" disabled={off}>Learn</button></form>
      <p className="dim">Do it stopped, at headings you know for sure. Your points win over the sweep and stay after a new calibration.</p>
      {m && (m.pts.length ? <table><thead><tr><th className="num">Sensor</th><th className="num">Travel</th><th className="num">Heading</th><th>From</th><th /></tr></thead><tbody>{m.pts.map((p, i) => <tr key={i}><td className="num">{p[0]}</td><td className="num">{p[1]}°</td><td className="num">{head(p[1])}°</td><td>{p[1] === 0 ? 'CCW stop' : p[1] === m.range ? 'CW stop' : p[2] ? 'You' : 'Sweep'}</td><td className="num"><button className="b sm bad" disabled={off} onClick={() => act(c.id, { t: 'drop', i })}>Delete</button></td></tr>)}</tbody></table> : <p className="dim">No points yet.</p>)}
      {!!m?.pts.length && <Sure l="Clear all points" cls="bad" off={off} ask="It will not turn to a heading until you calibrate again." yes="Clear them" run={() => act(c.id, { t: 'clear' })} />}
    </section>}
    <section className="tool"><h3>Station</h3><p className="dim">Bearings and the map are worked out from here.</p>
      <p>{me ? <><b>{st.grid || `Middle of ${cty.c.lookup(st.call)?.name}`}</b>, {Math.abs(me[0]).toFixed(2)}{me[0] < 0 ? 'S' : 'N'} {Math.abs(me[1]).toFixed(2)}{me[1] < 0 ? 'W' : 'E'}</> : 'Not set yet'}</p>
      <form className="row" onSubmit={e => { e.preventDefault(); find() }}><input className="grow" aria-label="Station address" placeholder="Address, town or landmark" value={adr} onChange={e => setAdr(e.target.value)} /><button className="b">Find</button></form>
      <label className="row">Grid square <input key={st.grid} defaultValue={st.grid} style={{ width: 100 }} onBlur={e => setGrid(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') setGrid(e.currentTarget.value) }} /></label>
      {say && <p className="dim" aria-live="polite">{say}</p>}
      <label className="row">Beam width on the map <input key={aim.beam} type="number" min={5} max={180} step={5} defaultValue={aim.beam} style={{ width: 74 }} onBlur={e => { const n = +e.target.value; if (n >= 5 && n <= 180 && n !== aim.beam) setCfg(x => { x.aim.beam = n }) }} /> degrees</label>
      <h3>Connection</h3><p>{modelOf(c)?.name}{m ? `, firmware ${m.fw}` : ''}</p><div className="row wrap"><button className="b" onClick={() => dlg('settings', 'rotors')}>Rotor settings</button></div>
      <Chk l="Let other programs turn my rotors" v={share.on} set={v => { setCfg(x => { x.rotorShare.on = v }) }} />{share.on && <p className="dim">Listening on port {share.port}. Close any other rotor program, it wants the same port.</p>}
    </section>
    {m && G.map(([t, l]) => <section key={t} className="tool"><h3>{t}</h3>{l.map(([k, label, unit, hint, pick]) => <div key={k} className="ctl"><label htmlFor={'rt-' + k}>{label}</label><span>{pick ? <select id={'rt-' + k} disabled={off} value={m[MEM_KEYS[k].of]} onChange={e => act(c.id, { t: 'set', key: k, v: +e.target.value })}>{pick.map(([a, b]) => <option key={a} value={a}>{b}</option>)}</select> : <MemBox id={c.id} k={k} m={m} off={off} />}{unit}</span>{hint && <small>{hint}</small>}{k === 'TUNE' && !!s.err && <small>Last stop was {Math.abs(s.err).toFixed(1)} degrees {s.err > 0 ? 'clockwise' : 'counter clockwise'} of target.</small>}</div>)}{t.startsWith('Sensor') && <Sure l="Factory settings" cls="bad" off={off} ask="This wipes the controller's settings and points." yes="Wipe them" run={() => act(c.id, { t: 'defaults' })} />}</section>)}
    <section className="tool wide"><h3>Activity</h3>{log?.length ? <div className="lines sel">{[...log].reverse().map((x, i) => <div key={x.t + '-' + i}><span className="dim">{new Date(x.t).toLocaleTimeString([], { hour12: false })}</span>{x.m}</div>)}</div> : <p className="dim">Nothing yet.</p>}</section>
  </div>
}
