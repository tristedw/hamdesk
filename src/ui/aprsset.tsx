import { useS } from './store.ts'
import { Chk, Fld, Seg } from './bits.tsx'
import { Part } from './part.tsx'
import { Num, Txt, type Set2 } from './settings.tsx'
import { TILES, isFollow, readAt } from '../core/aprs.ts'
import type { Settings } from '../core/settings.ts'

const calls = (t: string) => [...new Set(t.toUpperCase().split(/[\s,;]+/).filter(Boolean))]
export function AprsSet({ s, set }: { s: Settings; set: Set2 }) {
  const a = s.aprs, away = useS(x => x.set.far.on), odd = a.follow.filter(x => !isFollow(x)), badAt = !!a.at && !readAt(a.at), badUrl = !/^https:\/\/.+\{z\}.+\{x\}.+\{y\}|^https:\/\/.+\{z\}.+\{y\}.+\{x\}/.test(a.tileUrl)
  return <>
    <Part t="Map" bare><Chk l="Show APRS stations around my station" v={a.on} set={v => set(x => { x.aprs.on = v })} />
      <p className="dim">They are in the Map panel, under APRS. HamDesk only listens, it never sends your position. The server lists your call and your area, rounded to about 10 km, on a page that anyone can read.</p>
      <div className="form"><Fld l="Distances in"><Seg v={a.miles ? 'mi' : 'km'} o={[['km', 'km and °C'], ['mi', 'Miles and °F']]} set={v => set(x => { x.aprs.miles = v === 'mi' })} /></Fld>
        <Fld l="Stations within, km"><Num v={a.range} set={v => set(x => { x.aprs.range = Math.round(Math.min(1000, Math.max(5, v))) })} /></Fld>
        <Fld l="Take them off after, minutes"><Num v={a.keep} set={v => set(x => { x.aprs.keep = Math.round(Math.min(1440, Math.max(10, v))) })} /></Fld></div>
      <div className="form"><Fld l="Calls to follow" w2 hint={odd.length ? `${odd.join(', ')} does not look like a call` : 'Stays on the map for a day, however far away. K1ABC* is every station of K1ABC'}><Txt v={a.follow.join(' ')} up set={v => set(x => { x.aprs.follow = calls(v).slice(0, 25) })} /></Fld></div></Part>
    <Part t="Station beacon"><p>Does the station send its own APRS position, from a tracker or a weather station there? Put in that call and its position and telemetry show up as the station's own.</p>
      <div className="form"><Fld l="Its APRS call" hint="With the ending, like K1ABC-10"><Txt v={a.call} up set={v => set(x => { x.aprs.call = v.replace(/[^A-Z0-9-]/g, '').slice(0, 9) })} /></Fld>
        <Fld l="Place of the station" w2 hint={badAt ? 'Looks like 41.7146, -72.7271' : `Blank for the grid square${away ? ' of the station' : ''}, that is good to a few km. Stays on this computer`}><Txt v={a.at} ph="Latitude, longitude" set={v => set(x => { x.aprs.at = v })} /></Fld></div></Part>
    <Part t="Servers"><div className="form"><Fld l="APRS server"><Txt v={a.host} set={v => set(x => { x.aprs.host = v || 'rotate.aprs2.net' })} /></Fld><Fld l="Port"><Num v={a.port} set={v => set(x => { x.aprs.port = Math.round(Math.min(65535, Math.max(1, v))) })} /></Fld></div>
      <Chk l="Street map behind the stations" v={a.tiles} set={v => set(x => { x.aprs.tiles = v })} />
      {a.tiles && <div className="form"><Fld l="Street map from" w2 hint={badUrl ? 'Needs https and {z}, {x} and {y} in it' : 'Made by OpenStreetMap contributors. It sees which part of the map you look at'}><Txt v={a.tileUrl} set={v => set(x => { x.aprs.tileUrl = v || TILES })} /></Fld></div>}</Part>
  </>
}
