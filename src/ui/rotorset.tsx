import { ROTORS, modelOf, onPort } from '../core/rotor.ts'
import type { Settings } from '../core/settings.ts'
import { useS } from './store.ts'
import { Chk, Fld } from './bits.tsx'
import { ALLB, Num, Port, Tog, Txt, usePorts, type Set2 } from './settings.tsx'

/** The rotors half of Settings, Rotors and antennas. */
export function RotorList({ s, set }: { s: Settings; set: Set2 }) {
  const [ports, load] = usePorts(), live = useS(x => x.rotors), names = s.rotors.map(r => r.name.trim().toLowerCase())
  const pick = (i: number, name: string) => { const m = ROTORS.find(x => x.name === name); if (m) set(x => { const r = x.rotors[i]; r.kind = m.kind; r.model = m.name; r.net = false; if (m.baud) r.port.baud = m.baud; if (m.tcp) r.tcpPort = m.tcp }) }
  return <><h3>Rotors</h3>
    {!s.rotors.length && <p className="dim">None yet. Add one, then pick what controls it. The practice rotor needs no hardware.</p>}
    {s.rotors.map((r, i) => { const m = modelOf(r), st = live[r.id], wire = onPort(r.kind), net = r.kind === 'ownweb' || r.kind === 'rotctld' || r.kind === 'pst'
      return <section key={r.id} className="col" style={{ gap: 11 }}><h3 className="row">{r.name}{r.kind !== 'none' && <span className={'lamp' + (st?.online ? ' on' : ' bad')} style={{ fontWeight: 400 }}><i />{st?.online ? (st.az >= 0 ? `Connected, at ${Math.round(st.az) % 360}` : 'Connected') : st?.msg || 'Not answering yet'}</span>}</h3>
        <div className="form"><Fld l="Name" hint={names.indexOf(names[i]) !== i ? 'Two rotors have this name' : undefined}><Txt v={r.name} set={v => set(x => { x.rotors[i].name = v || r.name })} /></Fld>
          <Fld l="Controller" w2 hint={m?.hint}><select value={m?.name ?? ''} onChange={e => pick(i, e.target.value)}>{!m && <option value="">Pick one</option>}{ROTORS.map(x => <option key={x.name}>{x.name}</option>)}</select></Fld>
          {wire && !r.net && <Port v={r.port} ports={ports} set={p => set(x => { Object.assign(x.rotors[i].port, p) })} />}
          {(net || (wire && r.net)) && <><Fld l="Address"><Txt v={r.host} set={v => set(x => { x.rotors[i].host = v })} /></Fld><Fld l="Port"><Num v={r.tcpPort} set={v => set(x => { x.rotors[i].tcpPort = v })} /></Fld></>}
          <Fld l="Antenna offset, degrees" hint="Leave 0 if they line up"><Num v={r.offset} set={v => set(x => { x.rotors[i].offset = v })} /></Fld></div>
        {wire && <Chk l="It is on a serial to network box" v={!!r.net} set={v => set(x => { x.rotors[i].net = v })} />}
        <Fld l="Bands it turns"><Tog o={ALLB} v={r.bands} set={v => set(x => { x.rotors[i].bands = v })} /></Fld>
        <button className="b sm bad" style={{ alignSelf: 'start' }} onClick={() => set(x => { x.rotors.splice(i, 1); for (const a of x.antennas) if (a.rotor === r.id) a.rotor = '' })}>Remove {r.name}</button></section> })}
    <div className="row"><button className="b" onClick={() => set(x => { const m = ROTORS[0]; x.rotors.push({ id: 'r' + Date.now(), name: x.rotors.length ? `Rotor ${x.rotors.length + 1}` : 'Rotor', kind: m.kind, model: m.name, bands: [], host: '127.0.0.1', tcpPort: 0, port: { path: '', baud: m.baud! }, offset: 0 }) })}>Add a rotor</button><button className="b" onClick={load}>Look for ports again</button></div>
    <h3>Other programs</h3><Chk l="Let other programs turn my rotors" v={s.rotorShare.on} set={v => set(x => { x.rotorShare.on = v })} />
    {s.rotorShare.on && <div className="form"><Fld l="Listen on port" hint="Usually 12040"><Num v={s.rotorShare.port} set={v => set(x => { x.rotorShare.port = v })} /></Fld><Fld l="Send the heading to" hint="Most listen on 13010"><Txt v={s.rotorShare.send} set={v => set(x => { x.rotorShare.send = v })} /></Fld></div>}</>
}
