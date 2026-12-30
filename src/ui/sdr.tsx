import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { useS } from './store.ts'
import { Chk, Fld } from './bits.tsx'
import { Num, Txt } from './settings.tsx'
import { on, rpc } from './rpc.ts'
import { NET_PORT, NOSDR, SDR_NAMES, USB_KINDS, type SdrCfg, type SdrFound, type SdrKind, type SdrState } from '../core/sdr.ts'

export const useSdrState = create<SdrState>(() => NOSDR)
on('sdrState', s => useSdrState.setState(s, true))
/** The link to the station broke, or it is from before this. */
const lost = (e: unknown) => useSdrState.setState({ s: 'no', why: (e as Error).message, found: [] }, true)

/** Keeps the software radio going while the panel is open. */
export function useSdr(up: boolean, nr: number, span: number, gain: number) {
  const far = useS(s => s.set.far.on), there = useS(s => s.far.s)
  useEffect(() => {
    if (!up) return
    // over the link a line has to ride along with the sound, so ask for fewer
    const f = () => { if (!document.hidden) rpc.sdrWatch({ nr, span, gain, fps: far ? 6 : 10 }).then(s => useSdrState.setState(s, true)).catch(lost) }
    f()
    const t = setInterval(f, 4000)
    return () => clearInterval(t)
  }, [up, nr, span, gain, far, there])
}
export const SPANS: [number, string][] = [[0, 'Whole band'], [10000, '10 kHz'], [25000, '25 kHz'], [50000, '50 kHz'], [100000, '100 kHz'], [200000, '200 kHz'], [500000, '500 kHz'], [1e6, '1 MHz'], [2e6, '2 MHz'], [5e6, '5 MHz']]
export const GAINS: [number, string][] = [[-1, 'Auto gain'], [10, 'Lowest gain'], [30, 'Low gain'], [50, 'Medium gain'], [70, 'High gain'], [100, 'Full gain']]

export function SdrSet() {
  const [c, setC] = useState<SdrCfg>(), [bad, setBad] = useState(''), [found, setFound] = useState<SdrFound[]>(), [say, setSay] = useState(''), [busy, setBusy] = useState(false), st = useSdrState(), far = useS(s => s.set.far.on), up = useS(s => s.far.s)
  useEffect(() => { rpc.sdrCfg().then(x => { setC(x); setBad('') }).catch(e => setBad((e as Error).message)) }, [far, up])
  if (bad) return <p>{bad}</p>
  if (!c) return null
  const set = (p: Partial<SdrCfg>) => { setC({ ...c, ...p }); rpc.sdrCfg(p).then(setC).catch(e => setBad((e as Error).message)) }
  const look = () => { setBusy(true); setSay('Looking'); rpc.sdrFind().then(r => { setFound(r.found); setSay(r.found.length ? `Found ${r.found.map(f => f.name).join(', ')}` : r.why) }).catch(e => setSay((e as Error).message)).finally(() => setBusy(false)) }
  const l = found ?? st.found, net = c.kind !== 'auto' && !USB_KINDS.includes(c.kind), now = c.kind === 'auto' ? 'auto' : l.some(f => f.kind === c.kind && f.id === c.id) ? `${c.kind}|${c.id}` : `${c.kind}|`, ants = st.antennas ?? []
  return <>
    <p>A software radio next to yours draws the band in the Spectrum panel. It follows your radio, and only runs while that panel is open.{far && ' These settings are the ones at the station.'}</p>
    <div className="form">
      <Fld l="SDR" w2><select value={now} onChange={e => { const [kind, ...id] = e.target.value.split('|'); set({ kind: kind as SdrCfg['kind'], id: id.join('|'), port: 0, antenna: '' }) }}>
        <option value="auto">Find it by itself</option>
        {l.filter(f => USB_KINDS.includes(f.kind)).map(f => <option key={f.kind + f.id} value={`${f.kind}|${f.id}`}>{f.name}</option>)}
        <optgroup label="Plugged in">{USB_KINDS.map(k => <option key={k} value={`${k}|`}>{k === 'soapy' ? 'Anything SoapySDR knows' : `Any ${SDR_NAMES[k]}`}</option>)}</optgroup>
        <optgroup label="Through another program or computer">{(Object.keys(NET_PORT) as SdrKind[]).map(k => <option key={k} value={`${k}|`}>{SDR_NAMES[k]}</option>)}</optgroup>
      </select></Fld>
      {net && <><Fld l="Address"><Txt v={c.host} set={v => set({ host: v || '127.0.0.1' })} /></Fld><Fld l="Port"><Num v={c.port || NET_PORT[c.kind as SdrKind]!} set={v => { if (v > 0 && v < 65536) set({ port: Math.round(v) }) }} /></Fld></>}
      {(ants.length > 0 || c.antenna) && <Fld l="Antenna input"><select value={c.antenna} onChange={e => set({ antenna: e.target.value })}><option value="">Usual one</option>{[...new Set([...ants, ...(c.antenna ? [c.antenna] : [])])].map(a => <option key={a}>{a}</option>)}</select></Fld>}
      <Fld l="Take in at most" hint="More makes the computer work harder"><select value={c.wide} onChange={e => set({ wide: +e.target.value })}>{[2, 3, 6, 8, 10].map(m => <option key={m} value={m * 1e6}>{m} MHz</option>)}</select></Fld>
      <Fld l="It listens to"><select value={c.tap} onChange={e => set({ tap: e.target.value as SdrCfg['tap'] })}><option value="antenna">An antenna</option><option value="if">The IF output of my radio</option></select></Fld>
      {c.tap === 'if' ? <Fld l="IF frequency, MHz"><Num v={c.ifHz / 1e6} set={v => set({ ifHz: Math.round(v * 1e6) })} /></Fld> : <Fld l="Converter adds, MHz" hint="0 when there is none. A Ham It Up adds 125"><Num v={c.shift / 1e6} set={v => set({ shift: Math.round(v * 1e6) })} /></Fld>}
      <Fld l="Correction, ppm" hint="When signals show a bit off"><Num v={c.ppm} set={v => set({ ppm: Math.max(-300, Math.min(300, v)) })} /></Fld>
      {!net && <Fld l="Folder with its library" w2 hint="Only when HamDesk can not find it. Any program for your SDR has it in its folder"><Txt v={c.dir} set={v => set({ dir: v })} /></Fld>}
    </div>
    {c.tap === 'if' && <Chk l="Turn the picture around, when signals move the wrong way" v={c.flip} set={v => set({ flip: v })} />}
    <div className="row wrap"><button className="b" disabled={busy} onClick={look}>{busy ? 'Looking' : 'Look for an SDR'}</button><span className="dim grow" aria-live="polite">{busy ? '' : say}</span></div>
    <p className="dim">An SDR on the same antenna as a transmitter needs a switch or splitter made for that, or your own power breaks it. HamDesk can not protect it.</p></>
}
