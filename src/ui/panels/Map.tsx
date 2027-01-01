import { useMemo, type ReactNode } from 'react'
import { geoAzimuthalEquidistant, geoCircle, geoEquirectangular, geoGraticule10, geoPath } from 'd3-geo'
import { feature } from 'topojson-client'
import type { Topology, GeometryCollection } from 'topojson-specification'
import world from 'world-atlas/countries-110m.json'
import { cty, get, histMap, useS } from '../store.ts'
import { gridToLL, llToGrid, subsolar } from '../../core/geo.ts'
import { jump, spotKind, spotOk, whereIs } from '../logic.ts'
import Aprs from './Aprs.tsx'
import { Seg, menu, tick, useSize, useView, khz } from '../bits.tsx'

const topo = world as unknown as Topology<{ countries: GeometryCollection }>, land = feature(topo, topo.objects.countries)
type V = 'flat' | 'beam' | 'grids'
export default function MapPanel() {
  const [v, setV] = useView<V | 'aprs'>('map.v', 'flat'), top = <Seg v={v} o={[['flat', 'World and daylight'], ['beam', 'Beam headings'], ['grids', 'Grids'], ['aprs', 'APRS']]} set={setV} />
  return v === 'aprs' ? <Aprs top={top} /> : <World v={v} top={top} />
}
function World({ v, top }: { v: V; top: ReactNode }) {
  const st = useS(s => s.set.station), spots = useS(s => s.spots), rev = useS(s => s.rev), eng = useS(s => s.eng), t = useS(s => Math.floor(s.tick / 30)), rot = useS(s => s.rotor), call = useS(s => s.en[s.act].call), act = useS(s => s.act)
  const [ref, { w, h }] = useSize<HTMLDivElement>(), [hide, setHide] = useView<string[]>('map.hide', []), has = (x: string) => !hide.includes(x)
  const ctx = (e: React.MouseEvent) => menu(e, ([['night', 'Night'], ['sun', 'Sun'], ['lines', 'Equator and tropics'], ['worked', 'Worked stations'], ['spots', 'Spots']] as const).map(([k, l]) => ({ l: tick(has(k), l), run: () => setHide(has(k) ? [...hide, k] : hide.filter(x => x !== k)) })))
  const me = gridToLL(st.grid) ?? (e => (e ? ([e.lat, e.lon] as [number, number]) : [40, -95] as [number, number]))(cty.c.lookup(st.call))
  const proj = useMemo(() => (v === 'beam' ? geoAzimuthalEquidistant().rotate([-me[1], -me[0]]).fitExtent([[10, 10], [w - 10, h - 10]], { type: 'Sphere' }).clipAngle(179.9) : v === 'grids' ? geoEquirectangular().rotate([-Math.max(-165, Math.min(165, me[1])), 0]).scale(Math.max(w, h) * 1.25).center([0, me[0]]).translate([w / 2, h / 2]) : geoEquirectangular().fitSize([w, h], { type: 'Sphere' })), [v, w, h, me[0], me[1]])
  const path = geoPath(proj), sun = subsolar(Date.now()), night = geoCircle().center([sun[1] > 0 ? sun[1] - 180 : sun[1] + 180, -sun[0]]).radius(90)()
  const pts = useMemo(() => {
    const s = get(), now = Date.now(), pos = (c: string, g?: string): [number, number] | null => { const l = g ? gridToLL(g) : null; if (l) return l; const e = cty.c.lookup(c); return e ? [e.lat, e.lon] : null }
    const wk = new Map<string, [number, number]>()
    for (const q of eng?.qsos ?? []) { const p = pos(q.call, q.x.grid || histMap.get(q.call)?.Loc1); if (p) wk.set(p.join(), p) }
    return { wk: [...wk.values()], sp: [...spots.values()].filter(p => !p.busy && spotOk(p, s, now)).map(p => ({ p, k: spotKind(p, s), at: pos(p.call, histMap.get(p.call)?.Loc1) })).filter(x => x.at && x.k !== 'dupe' && x.k !== 'no') }
  }, [eng, rev, spots])
  const grids = useMemo(() => { if (v !== 'grids') return []; const o: { g: string; got: boolean; a: [number, number] }[] = [], got = new Set((eng?.qsos ?? []).map(q => (q.x.grid ?? '').slice(0, 4).toUpperCase())); for (let la = Math.floor(me[0]) - 12; la <= me[0] + 12; la++) for (let lo = Math.floor(me[1] / 2) * 2 - 34; lo <= me[1] + 34; lo += 2) { if (la < -89 || la > 88) continue; const L = ((lo + 540) % 360) - 180, g = llToGrid(la + 0.5, L + 1, 4); o.push({ g, got: got.has(g), a: [la, lo] }) } return o }, [v, eng, rev, me[0], me[1]])
  const to = call.length > 2 ? whereIs(call).e : null, C = { mult: '#e0503f', dbl: '#3fae69', qso: '#4d86dc' } as Record<string, string>
  return <div className="p"><div className="bar">{top}<span className="grow" /><span className="dim">{pts.sp.length} spotted</span></div>
    <div className="scroll" ref={ref} style={{ overflow: 'hidden' }}>{w > 0 && <svg width={w} height={h} onContextMenu={ctx} style={{ background: 'var(--well)' }}>
      {v === 'beam' && <path d={path({ type: 'Sphere' }) ?? ''} fill="var(--panel)" stroke="var(--line)" />}
      <path d={path(geoGraticule10()) ?? ''} fill="none" stroke="var(--line)" strokeWidth={0.5} /><path d={path(land) ?? ''} fill="#7f9a8c" stroke="var(--well)" strokeWidth={0.5} />
      {v !== 'grids' && has('lines') && [-23.44, 0, 23.44].map(a => <path key={a} d={path({ type: 'LineString', coordinates: Array.from({ length: 73 }, (_, k) => [-180 + k * 5, a]) }) ?? ''} fill="none" stroke="var(--lamp)" strokeWidth={0.7} strokeDasharray={a ? '4 4' : undefined} opacity={0.7} />)}
      {v !== 'grids' && has('night') && <path d={path(night) ?? ''} fill="#0a1a2a" opacity={0.38} />}
      {grids.map(g => { const c = [[g.a[1], g.a[0]], [g.a[1] + 2, g.a[0] + 1]].map(p => proj(p as [number, number])); if (!c[0] || !c[1]) return null; const x = c[0][0], y = c[1][1], W = c[1][0] - x, H = c[0][1] - y; return <g key={g.g + x}><rect x={x} y={y} width={W} height={H} fill={g.got ? '#2b7a4b' : 'transparent'} opacity={0.85} stroke="var(--dim)" strokeWidth={0.4} />{W > 30 && <text x={x + W / 2} y={y + H / 2 + 4} textAnchor="middle" fontSize={10} fill={g.got ? '#fff' : 'var(--text)'}>{g.g}</text>}</g> })}
      {v === 'beam' && [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map(a => { const r = Math.min(w, h) / 2 - 10, x = w / 2 + Math.sin((a * Math.PI) / 180) * r, y = h / 2 - Math.cos((a * Math.PI) / 180) * r; return <g key={a}><line x1={w / 2} y1={h / 2} x2={x} y2={y} stroke="var(--dim)" opacity={0.35} /><text x={w / 2 + Math.sin((a * Math.PI) / 180) * (r - 12)} y={h / 2 - Math.cos((a * Math.PI) / 180) * (r - 12) + 4} fontSize={11} textAnchor="middle" fill="var(--text)">{a}</text></g> })}
      {v === 'beam' && Object.entries(rot).map(([id, az]) => { const r = Math.min(w, h) / 2 - 10; return <line key={id} x1={w / 2} y1={h / 2} x2={w / 2 + Math.sin((az * Math.PI) / 180) * r} y2={h / 2 - Math.cos((az * Math.PI) / 180) * r} stroke="#cf2f20" strokeWidth={3} /> })}
      {to && <path d={path({ type: 'LineString', coordinates: [[me[1], me[0]], [to.lon, to.lat]] }) ?? ''} fill="none" stroke="#cf2f20" strokeWidth={2} />}
      {v !== 'grids' && has('sun') && (c => c && <circle cx={c[0]} cy={c[1]} r={7} fill="var(--lamp)" stroke="#2a2416"><title>The sun is overhead here</title></circle>)(proj([sun[1], sun[0]]))}
      {v !== 'grids' && has('worked') && pts.wk.map((p, i) => { const c = proj([p[1], p[0]]); return c && <circle key={i} cx={c[0]} cy={c[1]} r={2.6} fill="#f3e3b3" stroke="#2a2416" strokeWidth={0.6} /> })}
      {has('spots') && pts.sp.map(({ p, k, at }) => { const c = proj([at![1], at![0]]); return c && <g key={p.id} style={{ cursor: 'pointer' }} onClick={() => jump(act, p)}><title>{`${p.call} ${khz(p.freq)}`}</title>{k === 'qso' ? <circle cx={c[0]} cy={c[1]} r={3.6} fill={C[k]} stroke="#fff" strokeWidth={0.8} /> : <rect x={c[0] - 4} y={c[1] - 4} width={8} height={8} fill={C[k]} stroke="#fff" strokeWidth={0.8} transform={k === 'dbl' ? `rotate(45 ${c[0]} ${c[1]})` : undefined} />}</g> })}
      {(c => c && <path d={`M${c[0] - 7} ${c[1]}h14M${c[0]} ${c[1] - 7}v14`} stroke="#cf2f20" strokeWidth={2.4} />)(proj([me[1], me[0]]))}
    </svg>}</div></div>
}
