import { useEffect, useMemo, useState } from 'react'
import '../prop.css'
import { cty, dlg, useS } from '../store.ts'
import { Void, ago, menu, tick, useView, utc } from '../bits.tsx'
import { rpc } from '../rpc.ts'
import { gridToLL } from '../../core/geo.ts'
import { group } from '../../core/bands.ts'
import { PROP_BANDS, forecast, inPlace, sunNews, verdict, type Call, type Go, type Sun } from '../../core/prop.ts'

const SAY = ['No go', 'Maybe', 'Go'] as const, HOUR = 3600000
/** Turns 24 hours into words, like "15 to 22 UTC". */
function spans(day: Go[], now: number, want: Go) {
  const l: string[] = [], h = (i: number) => String(new Date(now + i * HOUR).getUTCHours()).padStart(2, '0')
  if (day.every(x => x >= want)) return 'all day'
  for (let i = 0; i < 24; i++) if (day[i] >= want && (!i || day[i - 1] < want)) { let e = i; while (e < 24 && day[e] >= want) e++; l.push(`${i ? h(i) : 'now'} to ${h(e)} UTC`) }
  return l.join(', ')
}
const Lamp = ({ go }: { go: Go }) => <span className={'pr-go g' + go}><i />{SAY[go]}</span>
const Strip = ({ day, now, band }: { day: Go[]; now: number; band: string }) => <span className="pr-day" role="img" aria-label={`${band}, good ${spans(day, now, 2) || 'at no time'} in the next 24 hours`}>{day.map((g, i) => <i key={i} className={'g' + g} title={`${utc(Math.floor((now + i * HOUR) / HOUR) * HOUR)} ${SAY[g]}`} />)}</span>

export function Prop() {
  const st = useS(s => s.set.station), spots = useS(s => s.spots), min = useS(s => Math.floor(s.tick / 60)), up = useS(s => s.up), ver = useS(s => s.ctyVer), age = useS(s => s.set.filter.minutes)
  const [sun, setSun] = useState<Sun | null>(null), [asked, setAsked] = useState(false), [n, setN] = useState(0)
  const [want, setWant] = useView('prop.to', 'dx'), [sel, setSel] = useView('prop.band', ''), [mine, setMine] = useView<string[] | null>('prop.bands', null), eng = useS(s => s.eng)
  useEffect(() => {
    if (!up) return
    let on = true
    const f = () => { rpc.sun().then(x => { if (on) { setSun(x); setAsked(true) } }, () => { if (on) setAsked(true) }) }
    f(); const t = setInterval(f, 5 * 60000)
    return () => { on = false; clearInterval(t) }
  }, [up, n])
  const home = useMemo(() => (st.call ? cty.c.lookup(st.call) : null), [st.call, ver])
  const exact = gridToLL(st.grid), lat = exact?.[0] ?? home?.lat, lon = exact?.[1] ?? home?.lon, watts = parseFloat(st.power) || 100
  const at = Math.floor(Date.now() / 300000) * 300000
  const cast = useMemo(() => (sun && lat !== undefined && lon !== undefined ? forecast([lat, lon], sun, at, watts) : null), [sun, lat, lon, watts, at])
  const zone = st.cqz || home?.cqz
  // voice and CW that someone in our zone heard lately
  const heard = useMemo(() => {
    const m = new Map<string, Set<string>>(), now = Date.now(), me = home && zone ? { cont: home.cont, cqz: zone } : null
    if (me) for (const p of spots.values()) {
      if (p.busy || p.src === 'self' || now - p.ts > Math.min(30, age) * 60000 || group(p.mode) === 'DG') continue
      if (cty.c.lookup(p.by.replace(/[-#].*$/, ''))?.cqz !== zone) continue
      const x = cty.c.lookup(p.call)
      if (x && inPlace(want, me, x)) { if (!m.has(p.band)) m.set(p.band, new Set()); m.get(p.band)!.add(p.call) }
    }
    return m
  }, [spots, min, want, home, zone, age])
  if (lat === undefined) return <div className="p"><Void act="Set my grid" run={() => dlg('settings', 'station')}>Band conditions need to know where you are. Type your grid square.</Void></div>
  if (!sun || !cast) return <div className="p">{asked ? <Void act="Try again" run={() => setN(n + 1)}>No solar numbers yet. They come from NOAA over the internet.</Void> : <Void>Getting solar numbers from NOAA.</Void>}</div>
  const now = Date.now(), old = now - sun.ts > 3 * HOUR, news = old ? [] : sunNews(sun), places = cast[0].to, to = places.some(x => x.id === want) ? want : 'dx', fit = eng?.def.bands.filter(b => PROP_BANDS.includes(b)) ?? [], show = mine ?? (fit.length ? fit : PROP_BANDS), rows = cast.filter(b => show.includes(b.band))
  const line = (c: Call) => (c.heard >= 3 ? `${c.heard} stations spotted near you` : c.go && !c.open.length ? 'Spotted near you' : c.open.length ? (to === 'dx' ? c.open.join(', ') : '') : c.why === 'low' ? 'Absorbed on the way' : 'Too high right now')
  const pick = (e: React.MouseEvent) => menu(e, [{ l: tick(!mine, 'Same as the contest'), run: () => setMine(null) }, null, ...PROP_BANDS.map(b => ({ l: tick(show.includes(b), b), run: () => setMine(PROP_BANDS.filter(x => (x === b) !== show.includes(x))) }))])
  const Head = ({ one }: { one?: boolean }) => <div className={'pr-row pr-head' + (one ? ' pr-one' : '')} aria-hidden="true"><span /><span /><span className="pr-hours">{[0, 6, 12, 18].map(i => <span key={i}>{i ? String(new Date(now + i * HOUR).getUTCHours()).padStart(2, '0') + (i === 6 && !one ? ' UTC' : '') : 'Now'}</span>)}</span>{!one && <span className="pr-where" />}</div>
  const open = rows.find(b => b.band === sel), oc = open && verdict(open, to, heard.get(sel)?.size ?? 0)
  return <div className="p prop">
    {open && oc ? <div className="bar"><button className="b sm" autoFocus onClick={() => setSel('')}>All bands</button><b>{open.band}</b><span className="grow">{spans(oc.day, now, 2) ? `Good ${spans(oc.day, now, 2)}` : 'No good time in the next 24 hours'}</span></div>
      : <div className="bar"><label className="row pr-to">To<select value={to} onChange={e => setWant(e.target.value)}><option value="dx">Anywhere far</option>{places.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label><span className="grow" /><button className="b sm" onClick={pick}>Bands</button></div>}
    {news.map(x => <p key={x} className="pr-news" role="status">{x}</p>)}
    <div className="scroll">{open ? <><Head one />{open.to.map(x => <div key={x.id} className="pr-row pr-one" title={`Tops out at ${x.c.muf.toFixed(0)} MHz`}><span className="cut">{x.name}</span><Lamp go={x.c.go} /><Strip day={x.day} now={now} band={`${open.band} to ${x.name}`} /></div>)}</> : <><Head />
      {rows.map(b => { const c = verdict(b, to, heard.get(b.band)?.size ?? 0); return <button key={b.band} className="pr-row" title={`${line(c) || SAY[c.go]}. Click for each part of the world.`} onClick={() => setSel(b.band)} onContextMenu={pick}><b>{b.band}</b><Lamp go={c.go} /><Strip day={c.day} now={now} band={b.band} /><span className="pr-where cut">{line(c)}</span></button> })}</>}
      {!rows.length && <Void>Every band is hidden. Press Bands to bring some back.</Void>}
    </div>
    <div className="pr-sun"><span title="Solar flux. Higher opens the top bands.">Flux <b>{Math.round(sun.sfi)}</b></span><span title="Planetary K. 5 and up is a storm.">K <b>{sun.k.toFixed(1)}</b></span>{sun.flare && !old && <span title="Solar X-rays. M and X flares black out the low bands by day.">X-rays <b>{sun.flare}</b></span>}<span className={old ? 'k-mult' : 'dim'}>{sun.from}, {ago(sun.ts, now)} ago</span>{!exact && <button className="plain link" onClick={() => dlg('settings', 'station')}>Set your grid for a better guess</button>}</div>
  </div>
}
