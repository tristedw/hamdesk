import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { create } from 'zustand'
import { Ambulance, Bike, Bus, CarFront, CloudSun, Droplets, Footprints, Helicopter, House, LocateFixed, MapPin, Minus, Plane, Plus, RadioTower, Sailboat, Satellite, Ship, Tent, TrainFront, Truck, Waypoints, Wifi, Wind, type LucideIcon } from 'lucide-react'
import { dlg, fail, freq, modeAt, setCfg, useS } from '../store.ts'
import { D, Void, ago, hz, menu, spotIn, tick, useSize, useView } from '../bits.tsx'
import { on, rpc } from '../rpc.ts'
import { NOAPRS, follows, groupOf, readings, symOf, type AprsState, type AprsStn, type Kind } from '../../core/aprs.ts'
import { TILE, ZMAX, ZMIN, cover, fromPx, pxPerKm, toPx, zoomFor } from '../../core/tiles.ts'
import { bearing, distance, llToGrid } from '../../core/geo.ts'
import { sUnits } from '../../core/control.ts'
import { pad3 } from '../../core/rotor.ts'
import '../aprs.css'

type LL = [number, number]
const useAprs = create<{ s: AprsState; m: Map<string, AprsStn> }>(() => ({ s: NOAPRS, m: new Map() }))
const load = () => rpc.aprs().then(r => useAprs.setState({ s: r.s, m: new Map(r.list.map(x => [x.name, x])) })).catch(fail)
on('aprsState', s => useAprs.setState(s.s === 'off' ? { s, m: new Map() } : { s }))
on('aprs', v => useAprs.setState(o => { const m = new Map(o.m); for (const d of v.del) m.delete(d); for (const a of v.add) m.set(a.name, a); return { m } }))

const ICON: Record<Kind, LucideIcon> = { car: CarFront, truck: Truck, bus: Bus, bike: Bike, walk: Footprints, boat: Ship, sail: Sailboat, plane: Plane, heli: Helicopter, balloon: Wind, train: TrainFront, sat: Satellite, home: House, wx: CloudSun, digi: Waypoints, gate: Wifi, tent: Tent, help: Ambulance, tower: RadioTower, water: Droplets, dot: MapPin }
const SHOW = [['move', 'On the move'], ['fixed', 'Fixed stations'], ['wx', 'Weather'], ['net', 'Digipeaters and gateways'], ['trail', 'Trails'], ['names', 'Names'], ['rings', 'Distance rings'], ['beam', 'Antenna heading']] as const
/** The station itself, in the place of a name. */
const ME = '@'
// where the map was left, a swap of screens takes the panel away
let left: { c: LL | null; z: number; pick: string } = { c: null, z: 0, pick: ME }

const far = (km: number, mi: boolean) => { const v = mi ? km / 1.609344 : km; return `${v < 10 ? v.toFixed(1) : Math.round(v).toLocaleString('en-US')} ${mi ? 'mi' : 'km'}` }
const fast = (v: number, mi: boolean) => `${Math.round(mi ? v / 1.609344 : v)} ${mi ? 'mph' : 'km/h'}`
const high = (m: number, mi: boolean) => `${Math.round(mi ? m / 0.3048 : m).toLocaleString('en-US')} ${mi ? 'ft' : 'm'}`
const warm = (c: number, mi: boolean) => (mi ? `${Math.round(c * 1.8 + 32)} °F` : `${c.toFixed(1)} °C`)
const wet = (mm: number, mi: boolean) => (mi ? `${(mm / 25.4).toFixed(2)} in` : `${mm.toFixed(1)} mm`)
const heard = (at: number, now: number) => (now - at < 60000 ? 'just now' : `${ago(at, now)} ago`)

function Pic({ s }: { s: AprsStn }) {
  const I = ICON[symOf(s.sym)[0]]
  return <>{s.by ? <rect x={-10} y={-10} width={20} height={20} rx={4} /> : <circle r={10.5} />}<I x={-7} y={-7} width={14} height={14} strokeWidth={2.2} /></>
}
interface Put { s: AprsStn; x: number; y: number; name: string }
/** Drawn around a fixed corner, so dragging only moves the whole lot. */
const Pins = memo(function Pins({ put, z, hide, pick, old, go }: { put: Put[]; z: number; hide: string[]; pick: string; old: number; go: (n: string) => void }) {
  const tiny = z < 8, [ox, oy] = put.length ? [put[0].x, put[0].y] : [0, 0]
  return <g transform={`translate(${ox} ${oy})`}>
    {!hide.includes('trail') && put.map(({ s, x, y }) => s.trail.length > 1 && <polyline key={s.name} className={'ap-trail' + (s.name === pick ? ' on' : '')} points={trail(s, z, x - ox, y - oy)} />)}
    {put.map(({ s, x, y, name }) => <g key={s.name} className={`ap-pin ${groupOf(s)}${s.name === pick ? ' on' : ''}${old - (s.posAt ?? s.at) > 1800000 ? ' old' : ''}`} transform={`translate(${(x - ox).toFixed(1)} ${(y - oy).toFixed(1)})`} onClick={() => go(s.name)}>
      <title>{`${s.name}, ${symOf(s.sym)[1].toLowerCase()}`}</title>
      {!!s.speed && s.course !== undefined && !tiny && <path className="ap-nose" d="M0-17l5 7h-10z" transform={`rotate(${s.course})`} />}
      {tiny && s.name !== pick ? <circle r={5} /> : <Pic s={s} />}
      {name && <text x={14} y={4}>{name}</text>}
    </g>)}
  </g>
})
/** The marker sits on the last point, so the rest goes relative to that. */
const trail = (s: AprsStn, z: number, x: number, y: number) => { const [lx, ly] = toPx(s.lat!, s.lon!, z); return s.trail.map(t => { const [a, b] = toPx(t[0], t[1], z); return `${(a - lx + x).toFixed(1)},${(b - ly + y).toFixed(1)}` }).join(' ') }
const STEPS = [0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000]

export default function Aprs({ top }: { top: ReactNode }) {
  const up = useS(s => s.up), c = useS(s => s.set.aprs), { s: st, m } = useAprs()
  useEffect(() => { if (up) void load() }, [up])
  const turnOn = () => setCfg(s => { s.aprs.on = true })
  return <div className="p ap">
    {!c.on ? <><div className="bar">{top}</div><Void act="Turn on the APRS map" run={turnOn}><p>See the APRS stations around your station on a street map, live, with their weather and telemetry.</p><p>HamDesk only listens and never sends your position. The APRS server lists your call and your area, rounded to about 10 km, on a page that anyone can read. OpenStreetMap sees which part of the map you look at.</p></Void></>
      : !st.at ? <><div className="bar">{top}</div>{st.s === 'no' ? <Void act="Open settings" run={() => dlg('settings', /call|grid first/i.test(st.why ?? '') ? 'station' : 'aprs')}>{st.why}</Void> : <Void>{st.why ?? 'Connecting to the APRS server'}</Void>}</>
      : <Chart top={top} at={st.at} st={st} m={m} />}
  </div>
}

function Chart({ top, at, st, m }: { top: ReactNode; at: LL; st: AprsState; m: Map<string, AprsStn> }) {
  const cfg = useS(s => s.set.aprs), call = useS(s => (s.set.far.on && s.far.call) || s.set.station.call), min = useS(s => Math.floor(s.tick / 30)), rot = useS(s => s.rotor), beam = useS(s => s.set.aim.beam)
  const [ref, { w, h }] = useSize<HTMLDivElement>(), [hide, setHide] = useView<string[]>('aprs.hide', []), has = (x: string) => !hide.includes(x)
  const [see, setSee] = useState(left), [q, setQ] = useState(''), [list, setList] = useState(false), [bad, setBad] = useState(0), drag = useRef<{ x: number; y: number; c: LL } | null>(null), roll = useRef(0)
  const narrow = w > 0 && w < 560, now = useMemo(() => Date.now(), [min, m]), mi = cfg.miles
  const z = see.z || (w ? zoomFor(at[0], cfg.range * 0.55, w, h) : 9), mid = see.c ?? at
  const move = (p: Partial<typeof left>) => setSee(o => (left = { ...o, ...p }))
  useEffect(() => { if (!bad) return; const t = setTimeout(() => setBad(b => b + 1), 30000); return () => clearTimeout(t) }, [bad])

  const [cx, cy] = toPx(mid[0], mid[1], z), x0 = cx - w / 2, y0 = cy - h / 2
  /** Zoom with the place under the pointer staying where it is. */
  const zoom = (d: number, px = w / 2, py = h / 2) => {
    const n = Math.max(ZMIN, Math.min(ZMAX, z + d))
    if (n === z) return
    if (!see.c && px === w / 2) { move({ z: n }); return }
    const g = fromPx(x0 + px, y0 + py, z), [a, b] = toPx(g[0], g[1], n)
    move({ z: n, c: fromPx(a - px + w / 2, b - py + h / 2, n) })
  }
  const pan = (dx: number, dy: number, from = mid) => { const [a, b] = toPx(from[0], from[1], z), n = TILE * 2 ** z; move({ c: fromPx(a + dx, Math.max(0, Math.min(n, b + dy)), z) }) }
  // react listens to the wheel in a way that can not stop the page from scrolling
  const wheel = useRef<(e: WheelEvent) => void>(() => {})
  wheel.current = e => { e.preventDefault(); roll.current += e.deltaMode ? e.deltaY * 30 : e.deltaY; if (Math.abs(roll.current) < 60) return; const d = roll.current < 0 ? 1 : -1; roll.current = 0; const [x, y] = spotIn(e, ref.current!); zoom(d, x, y) }
  useEffect(() => { const el = ref.current, f = (e: WheelEvent) => { if (!(e.target as Element).closest('.ap-side')) wheel.current(e) }; el?.addEventListener('wheel', f, { passive: false }); return () => el?.removeEventListener('wheel', f) }, [])

  const all = useMemo(() => [...m.values()].filter(s => s.name !== cfg.call), [m, cfg.call])
  // a corner that only jumps now and then
  const bx = Math.floor(x0 / 1024) * 1024, by = Math.floor(y0 / 1024) * 1024
  const put = useMemo(() => {
    const l: Put[] = []
    for (const s of all) {
      if (s.lat === undefined || hide.includes(groupOf(s))) continue
      const [x, y] = toPx(s.lat, s.lon!, z)
      if (x < bx - 1200 || x > bx + w + 2300 || y < by - 1200 || y > by + h + 2300) continue
      l.push({ s, x: x - bx, y: y - by, name: '' })
    }
    // newest on top, the picked one above all
    l.sort((a, b) => +(a.s.name === see.pick) - +(b.s.name === see.pick) || a.s.at - b.s.at)
    if (!hide.includes('names')) {
      const [mx, my] = toPx(at[0], at[1], z), took = [[mx - bx - 14, my - by - 14, mx - bx + 14, my - by + 14]], R = z < 8 ? 6 : 11, pins = l.map(p => [p.x - R, p.y - R, p.x + R, p.y + R])
      for (let i = l.length - 1; i >= 0; i--) {
        const p = l[i], b = [p.x + 12, p.y - 8, p.x + 18 + p.s.name.length * 7.6, p.y + 8], hit = (o: number[]) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]
        if (p.s.name !== see.pick && (took.some(hit) || pins.some((o, k) => k !== i && hit(o)))) continue
        p.name = p.s.name; took.push(b)
      }
    }
    return l
  }, [all, hide, z, bx, by, w, h, see.pick, at[0], at[1]])
  const go = useMemo(() => (n: string) => { move({ pick: n }); setList(false) }, [])
  const jump = (s: AprsStn) => { left = { ...left, pick: s.name, ...(s.lat !== undefined ? { c: [s.lat, s.lon!] as LL, z: Math.max(z, 10) } : {}) }; setSee(left); setList(false); setQ('') }

  const [sx, sy] = toPx(at[0], at[1], z).map((v, i) => v - (i ? y0 : x0)), k = pxPerKm(at[0], z) * (mi ? 1.609344 : 1), step = STEPS.find(s => s * k >= 74) ?? 2000, reach = (cfg.range / (mi ? 1.609344 : 1)) * k
  const rings = Array.from({ length: 12 }, (_, i) => (i + 1) * step).filter(d => d * k < reach - 20), az = Object.values(rot)[0], beamR = Math.min(reach, Math.max(90, Math.min(w, h) * 0.42))
  const one = see.pick === ME ? null : m.get(see.pick), find = q.trim().toUpperCase()
  const rows = useMemo(() => (!list && !find ? [] : all.filter(s => !find || s.name.includes(find)).map(s => ({ s, d: s.lat === undefined ? Infinity : distance(at, [s.lat, s.lon!]) })).sort((a, b) => a.d - b.d)), [list, find, all, at[0], at[1]])
  const ctx = (e: React.MouseEvent) => menu(e, [...SHOW.map(([id, l]) => ({ l: tick(has(id), l), run: () => setHide(has(id) ? [...hide, id] : hide.filter(x => x !== id)) })), null, { l: 'APRS settings', run: () => dlg('settings', 'aprs') }])
  const keys = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return
    const d = ({ ArrowLeft: [-90, 0], ArrowRight: [90, 0], ArrowUp: [0, -90], ArrowDown: [0, 90] } as Record<string, [number, number]>)[e.key]
    if (!d) return
    e.preventDefault(); pan(...d)
  }
  return <>
    <div className="bar">{top}<input type="search" aria-label="Find a station" placeholder="Find a station" value={q} spellCheck={false} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && rows[0]) jump(rows[0].s) }} style={{ width: 130 }} />
      <button className={'b sm' + (list ? ' on' : '')} aria-pressed={list} onClick={() => { setList(!list); setQ('') }}>List</button><button className="b sm" onClick={ctx}>Show</button><span className="grow" />
      <span className={'lamp cut' + (st.s === 'on' ? ' on' : ' bad')} role="status" title={st.s === 'on' ? `Connected to ${st.server}` : undefined}><i /><span className="cut">{st.s === 'on' ? `${all.length} ${all.length === 1 ? 'station' : 'stations'}` : st.why ?? 'Connecting'}</span></span></div>
    <div className={'ap-map' + (narrow ? ' narrow' : '')} ref={ref} data-own-keys tabIndex={0} role="group" aria-label="APRS map. Arrow keys move it, the list has every station." onKeyDown={keys} onContextMenu={e => { if (!(e.target as Element).closest('.ap-side')) ctx(e) }}
      onPointerDown={e => { if (e.button || (e.target as Element).closest('button,a,.ap-side,.ap-pin')) return; const [x, y] = spotIn(e, e.currentTarget); drag.current = { x, y, c: mid }; e.currentTarget.setPointerCapture(e.pointerId) }}
      onPointerMove={e => { const d = drag.current; if (!d) return; const [x, y] = spotIn(e, e.currentTarget); if (see.c || Math.hypot(x - d.x, y - d.y) > 3) pan(d.x - x, d.y - y, d.c) }}
      onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}>
      {cfg.tiles && w > 0 && <div className="ap-tiles" aria-hidden="true">{cover(mid[0], mid[1], z, w, h).map(t => <img key={`${t.k}-${bad}`} alt="" draggable={false} src={`/d/tile/${z}/${t.x}/${t.y}`} style={{ left: Math.round(t.left), top: Math.round(t.top) }} onLoad={e => { e.currentTarget.style.opacity = '1' }} onError={() => { if (!bad) setBad(1) }} />)}</div>}
      {w > 0 && <svg width={w} height={h}>
        {has('rings') && <g className="ap-rings">{rings.map(d => <g key={d}><circle cx={sx} cy={sy} r={d * k} /><text x={sx} y={sy + d * k - 4}>{d} {mi ? 'mi' : 'km'}</text></g>)}<circle className="edge" cx={sx} cy={sy} r={reach} /></g>}
        {has('beam') && az !== undefined && <g className="ap-beam" transform={`translate(${sx} ${sy}) rotate(${az})`}><path d={`M0 0L${Math.sin((-beam / 360) * Math.PI) * beamR} ${-Math.cos((beam / 360) * Math.PI) * beamR}A${beamR} ${beamR} 0 0 1 ${Math.sin((beam / 360) * Math.PI) * beamR} ${-Math.cos((beam / 360) * Math.PI) * beamR}Z`} /><line y2={-beamR} /></g>}
        <g transform={`translate(${bx - x0} ${by - y0})`}><Pins put={put} z={z} hide={hide} pick={see.pick} old={now} go={go} /></g>
        <g className={'ap-me' + (see.pick === ME ? ' on' : '')} transform={`translate(${sx} ${sy})`} onPointerDown={e => e.stopPropagation()} onClick={() => go(ME)}><title>{`${call}, the station`}</title><circle r={13} /><path d="M-7 0H7M0-7V7" /></g>
      </svg>}
      <div className="ap-zoom"><button className="b ico" aria-label="Zoom in" title="Zoom in" disabled={z >= ZMAX} onClick={() => zoom(1)}><Plus size={16} /></button><button className="b ico" aria-label="Zoom out" title="Zoom out" disabled={z <= ZMIN} onClick={() => zoom(-1)}><Minus size={16} /></button><button className="b ico" aria-label="Back to the station" title="Back to the station" onClick={() => move({ c: null, z: 0, pick: ME })}><LocateFixed size={16} /></button></div>
      {cfg.tiles && <span className="ap-credit">{bad > 0 && 'The street map does not load right now. '}© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a></span>}
      {list || find ? <aside className="ap-side ap-list" aria-label="Stations"><table><thead><tr><th>Station</th><th className="num">Away</th><th className="num">Heard</th></tr></thead><tbody>{rows.slice(0, 300).map(({ s, d }) => <tr key={s.name} className="click" onClick={() => jump(s)}><td><button className="plain" title={symOf(s.sym)[1]}>{s.name}</button></td><td className="num">{d === Infinity ? '' : far(d, mi)}</td><td className="num dim">{ago(s.at, now)}</td></tr>)}</tbody></table>{!rows.length && <p className="dim pad">{find ? `Nothing heard from ${find}` : 'Nothing heard yet. Most stations send every 10 to 30 minutes.'}</p>}</aside>
        : see.pick === ME ? <Mine call={call} at={at} st={st} b={cfg.call ? m.get(cfg.call) : undefined} now={now} mi={mi} shut={() => move({ pick: '' })} />
        : one && <Card s={one} at={at} now={now} mi={mi} shut={() => move({ pick: '' })} />}
    </div></>
}

const Row = ({ l, children }: { l: string; children: ReactNode }) => <div><dt>{l}</dt><dd>{children}</dd></div>
const Shut = ({ run }: { run: () => void }) => <button className="b plain sm" onClick={run}>Close</button>
function Line({ v }: { v: number[] }) {
  const lo = Math.min(...v), hi = Math.max(...v)
  if (v.length < 3 || lo === hi) return <i />
  return <svg className="ap-line" viewBox="0 0 60 16" aria-hidden="true"><polyline points={v.map((x, i) => `${((i / (v.length - 1)) * 58 + 1).toFixed(1)},${(14.5 - ((x - lo) / (hi - lo)) * 13).toFixed(1)}`).join(' ')} /></svg>
}
function Tlm({ s, now }: { s: AprsStn; now: number }) {
  const r = readings(s)
  if (!s.tlm) return null
  return <section><h3>{r.title ?? 'Telemetry'} <small>{heard(s.tlm.at, now)}</small></h3><div className="ap-tlm">{r.v.map((x, i) => <div key={i}><span className="cut" title={x.name}>{x.name}</span><Line v={x.old} /><b>{x.text}</b></div>)}</div>{r.bits.length > 0 && <div className="ap-bits">{r.bits.map((b, i) => <span key={i} className={'lamp' + (b.on ? ' on' : '')}><i />{b.name}{b.label && b.on ? ` ${b.label}` : ''}</span>)}</div>}</section>
}
function Weather({ s, mi, now }: { s: AprsStn; mi: boolean; now: number }) {
  const w = s.wx
  if (!w) return null
  return <section><h3>Weather <small>{heard(w.at, now)}</small></h3><dl>
    {w.temp !== undefined && <Row l="Temperature">{warm(w.temp, mi)}</Row>}{w.wind !== undefined && <Row l="Wind">{fast(w.wind, mi)}{w.dir !== undefined && w.wind > 0 ? ` from ${pad3(w.dir)}°` : ''}</Row>}{!!w.gust && <Row l="Gusts">{fast(w.gust, mi)}</Row>}{w.hum !== undefined && <Row l="Humidity">{w.hum}%</Row>}{w.baro !== undefined && <Row l="Pressure">{w.baro.toFixed(1)} hPa</Row>}{w.rain24 !== undefined && <Row l="Rain, 24 hours">{wet(w.rain24, mi)}</Row>}
  </dl></section>
}
function Card({ s, at, now, mi, shut }: { s: AprsStn; at: LL; now: number; mi: boolean; shut: () => void }) {
  const fol = useS(x => x.set.aprs.follow), kept = follows(fol, s.name), pos: LL | null = s.lat === undefined ? null : [s.lat, s.lon!]
  return <aside className="ap-side" aria-label={s.name}><header><h2 className="sel">{s.name}</h2><Shut run={shut} /></header>
    <p className="dim">{symOf(s.sym)[1]}{s.by ? `, put there by ${s.by}` : ''}</p>
    <dl>{pos && <Row l="From the station">{far(distance(at, pos), mi)} at {pad3(Math.round(bearing(at, pos)) % 360)}°</Row>}<Row l="Heard">{heard(s.at, now)}</Row>{!!s.speed && <Row l="Moving">{fast(s.speed, mi)}{s.course !== undefined ? ` to ${pad3(s.course)}°` : ''}</Row>}{s.alt !== undefined && <Row l="Altitude">{high(s.alt, mi)}</Row>}{pos && <Row l="Grid"><span className="sel">{llToGrid(pos[0], pos[1])}</span></Row>}</dl>
    {(s.text || s.status) && <p className="ap-says sel">{s.text}{s.text && s.status && <br />}{s.status}</p>}
    <Weather s={s} mi={mi} now={now} /><Tlm s={s} now={now} />
    <footer><button className="b" title="Keeps it on the map for a day, no matter how far away, and gets all of its telemetry" onClick={() => setCfg(x => { x.aprs.follow = kept ? x.aprs.follow.filter(f => !follows([f], s.name)) : [...x.aprs.follow, s.name] })}>{kept ? 'Stop following' : 'Follow'}</button><a className="link" href={`https://aprs.fi/info/a/${encodeURIComponent(s.name)}`} target="_blank" rel="noreferrer">Look it up on aprs.fi</a></footer>
  </aside>
}
/** What HamDesk knows about the station right now, and what its beacon adds. */
function Mine({ call, at, st, b, now, mi, shut }: { call: string; at: LL; st: AprsState; b?: AprsStn; now: number; mi: boolean; shut: () => void }) {
  const hzNow = useS(s => freq(0, s)), mode = useS(s => modeAt(0, s)), r = useS(s => s.radios[0]), m = useS(s => s.meter[1]), far1 = useS(s => s.far), away = useS(s => s.set.far.on), rotors = useS(s => s.set.rotors), rot = useS(s => s.rotor), tx = useS(s => s.tx.nr === 1), sends = tx || !!r?.ptt
  return <aside className="ap-side" aria-label="The station"><header><h2 className="sel">{call || 'Your station'}</h2><Shut run={shut} /></header>
    {r?.connected ? <div className={'ap-plate' + (sends ? ' tx' : '')}><b><D v={hz(hzNow)} /></b><span>{mode}</span><em>{sends ? (m?.po !== undefined ? `Sending, ${Math.round(m.po)} W` : 'Sending') : m?.s !== undefined ? sUnits(m.s) : 'Receiving'}</em></div> : <p className="dim">{r?.power ? 'The radio is off' : away && far1.s !== 'on' ? 'Not connected to the station' : 'No radio is connected'}</p>}
    <dl>{rotors.map(c => rot[c.id] !== undefined && <Row key={c.id} l={c.name}>{pad3(rot[c.id])}°</Row>)}{sends && m?.swr !== undefined && <Row l="SWR">{m.swr.toFixed(1)}</Row>}{away && far1.s === 'on' && far1.ms !== undefined && <Row l="Link">{far1.ms} ms there and back</Row>}
      <Row l="Grid"><span className="sel">{llToGrid(at[0], at[1])}</span></Row><Row l="Position from">{st.from === 'beacon' ? `${b?.name ?? 'its beacon'}, ${heard(b?.posAt ?? now, now)}` : st.from === 'typed' ? 'Settings' : 'the grid square'}</Row>{b && !!b.speed && <Row l="Moving">{fast(b.speed, mi)}</Row>}{b?.alt !== undefined && <Row l="Altitude">{high(b.alt, mi)}</Row>}</dl>
    {b ? <>{(b.text || b.status) && <p className="ap-says sel">{b.text || b.status}</p>}<Weather s={b} mi={mi} now={now} /><Tlm s={b} now={now} /></> : <footer><button className="b" onClick={() => dlg('settings', 'aprs/Station beacon')}>Add its APRS beacon</button></footer>}
  </aside>
}
