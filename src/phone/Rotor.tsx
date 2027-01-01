import { useEffect, useMemo, useRef, useState } from 'react'
import { geoAzimuthalEquidistant, geoPath } from 'd3-geo'
import { feature } from 'topojson-client'
import type { Topology, GeometryCollection } from 'topojson-specification'
import world from 'world-atlas/land-110m.json'
import { canJog, compass, pad3, wrap } from '../core/rotor.ts'
import { gridToLL } from '../core/geo.ts'
import { rotor, setMem, toast, useS } from './store.ts'
import { D } from './Glass.tsx'

const topo = world as unknown as Topology<{ land: GeometryCollection }>, land = feature(topo, topo.objects.land)
const xy = (deg: number, r: number) => { const a = ((deg - 90) * Math.PI) / 180; return [+(Math.cos(a) * r).toFixed(1), +(Math.sin(a) * r).toFixed(1)] as const }
const ROSE = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']

export function Rotor() {
  const all = useS(s => s.rotors), id = useS(s => s.mem.rotor), grid = useS(s => s.grid), on = useS(s => s.link === 'on'), r = all.find(x => x.c.id === id) ?? all[0], s = r?.s, rid = r?.c.id ?? ''
  const [aim, setAim] = useState<number | null>(null), drag = useRef(false), me = useMemo(() => gridToLL(grid), [grid])
  // centred on the station, so a straight line out from the middle is a real heading
  const map = useMemo(() => (me ? geoPath(geoAzimuthalEquidistant().rotate([-me[1], -me[0]]).scale(122 / Math.PI).translate([0, 0]).clipAngle(179.9).precision(0.5))(land) ?? '' : ''), [me])
  useEffect(() => { setAim(null) }, [rid])
  if (!r || !s) return <div className="empty"><h2>No rotor at this station</h2><p>Add one in HamDesk on the radio computer, under Settings, Rotors. It shows up here by itself.</p></div>
  const up = on && s.online && s.az >= 0, run = s.st !== 'idle'
  const go = (d: number) => { rotor(rid, { t: 'turn', deg: Math.round(wrap(d)) % 360 }); setAim(null) }
  const at = (e: React.PointerEvent<SVGSVGElement>) => { const q = e.currentTarget.getBoundingClientRect(), x = e.clientX - q.left - q.width / 2, y = e.clientY - q.top - q.height / 2; if (Math.hypot(x, y) > q.width * 0.06) setAim(Math.round(wrap((Math.atan2(x, -y) * 180) / Math.PI)) % 360) }
  const key = (e: React.KeyboardEvent) => { const n = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (n && up) { e.preventDefault(); setAim(a => wrap(Math.round(a ?? s.az) + n)) } if (e.key === 'Enter' && aim !== null) { e.preventDefault(); go(aim) } }
  return <div className="rotor">
    {all.length > 1 && <div className="seg" role="group" aria-label="Rotor">{all.map(x => <button key={x.c.id} className={x === r ? 'on' : ''} aria-pressed={x === r} onClick={() => setMem({ rotor: x.c.id })}>{x.c.name}</button>)}</div>}
    <svg className={'rose' + (up ? '' : ' off')} viewBox="-160 -160 320 320" tabIndex={0} role="slider" aria-label={`${r.c.name}, slide to aim`} aria-valuemin={0} aria-valuemax={359} aria-valuenow={aim ?? Math.max(0, Math.round(s.az))} onKeyDown={key}
      onPointerDown={e => { if (!up) return; e.currentTarget.setPointerCapture(e.pointerId); drag.current = true; at(e) }} onPointerMove={e => { if (drag.current) at(e) }} onPointerUp={() => { drag.current = false }} onPointerCancel={() => { drag.current = false }}>
      <circle r={126} className="face" /><path d={map} className="land" />
      {Array.from({ length: 72 }, (_, i) => { const d = i * 5, [x1, y1] = xy(d, 126), [x2, y2] = xy(d, d % 30 ? 120 : 113); return <line key={d} x1={x1} y1={y1} x2={x2} y2={y2} className={d % 30 ? 't2' : 't1'} /> })}
      {Array.from({ length: 12 }, (_, i) => { const d = i * 30, c = d % 90 === 0, [x, y] = xy(d, 143); return <text key={d} x={x} y={y} textAnchor="middle" dominantBaseline="central" className={c ? 'card' : ''}>{c ? 'NESW'[d / 90] : d}</text> })}
      {s.tgt >= 0 && <g transform={`rotate(${s.tgt})`} className="tgt"><line y1={-20} y2={-110} /></g>}
      {up && <g transform={`rotate(${s.az})`}><path d="M0,0L-34,-121A126,126 0 0 1 34,-121Z" className="lobe" /><path d="M0,-118L6,-10L-6,-10Z" className="hand" /></g>}
      {aim !== null && <g transform={`rotate(${aim})`} className="aim"><line y1={0} y2={-126} /><circle cy={-126} r={11} /></g>}
      <circle r={6} className="hub" />
    </svg>
    <div className="bearing" role="status"><span className="deg">{up ? <D v={pad3(s.az)} /> : '---'}<sup>°</sup></span><span>{!up ? (s.msg || 'The rotor is not answering') : s.fault ? `Fault: ${s.msg}` : s.st === 'wait' ? 'Waiting to reverse' : run ? `Turning${s.tgt >= 0 ? ` to ${pad3(s.tgt)}°` : s.st === 'cw' ? ' clockwise' : ' counter clockwise'}` : `Pointing ${compass(s.az)}`}</span></div>
    <div className="act"><button className="k main big" disabled={!up || aim === null} onClick={() => aim !== null && go(aim)}>{aim === null ? 'Touch the map to aim' : `Turn to ${pad3(aim)}° ${compass(aim)}`}</button><button className={'halt' + (run ? ' live' : '')} disabled={!on} onClick={() => { setAim(null); rotor(rid, { t: 'stop' }) }}>Stop</button></div>
    <div className="rosek" role="group" aria-label="Aim at">{ROSE.map((x, i) => <button key={x} className={'k' + (aim === i * 45 ? ' on' : '')} disabled={!up} onClick={() => setAim(i * 45)}>{x}</button>)}</div>
    {aim !== null && <button className="fold" onClick={() => setAim(wrap(aim + 180))}>Long path, {pad3(aim + 180)}°</button>}
    {canJog(r.c.kind) && <div className="jogs"><Hold id={rid} dir={-1} off={!up}>Hold for CCW</Hold><Hold id={rid} dir={1} off={!up}>Hold for CW</Hold></div>}
  </div>
}
/** Runs while it is held. The station stops the rotor by itself when this goes quiet. */
function Hold({ id, dir, off, children }: { id: string; dir: 1 | -1; off: boolean; children: string }) {
  const [on, setOn] = useState(false), t = useRef<ReturnType<typeof setInterval>>(undefined)
  const up = () => { if (!t.current) return; clearInterval(t.current); t.current = undefined; setOn(false); rotor(id, { t: 'stop' }) }
  const down = () => { if (t.current || off) return; const f = () => { if (document.hidden) { toast('Stopped'); up() } else rotor(id, { t: 'jog', dir }) }; t.current = setInterval(f, 500); setOn(true); f() }
  const last = useRef(up); last.current = up
  useEffect(() => { const f = () => last.current(); window.addEventListener('blur', f); document.addEventListener('visibilitychange', f); return () => { window.removeEventListener('blur', f); document.removeEventListener('visibilitychange', f); f() } }, [])
  return <button className={'k' + (on ? ' on' : '')} disabled={off} onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); down() }} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up} onContextMenu={e => e.preventDefault()} onKeyDown={e => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); down() } }} onKeyUp={up} onBlur={up}>{children}</button>
}
