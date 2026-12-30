import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { useS } from './store.ts'
import { Chk, Fld } from './bits.tsx'
import { Num, Txt } from './settings.tsx'
import { on, rpc } from './rpc.ts'
import { NET_PORT, NOSDR, SDR_NAMES, USB_KINDS, type SdrCfg, type SdrFound, type SdrKind, type SdrState } from '../core/sdr.ts'
import { IFS, ifOf, type IfOff } from '../core/iftap.ts'
import { toast } from './store.ts'

export const useSdrState = create<SdrState>(() => NOSDR)
on('sdrState', s => useSdrState.setState(s, true))
/** The link to the station broke, or it is from before this. */
const lost = (e: unknown) => useSdrState.setState({ s: 'no', why: (e as Error).message, found: [] }, true)

/** Keeps the software radio going while the panel is open. */
export interface Fine { /** Hz */ bin: number; avg: number; flat: boolean; /** lines a second, 0 is automatic */ fps: number }
export function useSdr(up: boolean, nr: number, span: number, gain: number, { bin, avg, flat, fps }: Fine) {
  const far = useS(s => s.set.far.on), there = useS(s => s.far.s)
  useEffect(() => {
    if (!up) return
    // over the link a line has to ride along with the sound, so ask for fewer
    const f = () => { if (!document.hidden) rpc.sdrWatch({ nr, span, gain, fps: fps || (far ? 6 : 10), bin, avg, flat }).then(s => useSdrState.setState(s, true)).catch(lost) }
    f()
    const t = setInterval(f, 4000)
    return () => clearInterval(t)
  }, [up, nr, span, gain, far, there, bin, avg, flat, fps])
}
export const SPANS: [number, string][] = [[0, 'Whole band'], [10000, '10 kHz'], [25000, '25 kHz'], [50000, '50 kHz'], [100000, '100 kHz'], [200000, '200 kHz'], [500000, '500 kHz'], [1e6, '1 MHz'], [2e6, '2 MHz'], [5e6, '5 MHz']]
export const GAINS: [number, string][] = [[-1, 'Auto gain'], [10, 'Lowest gain'], [30, 'Low gain'], [50, 'Medium gain'], [70, 'High gain'], [100, 'Full gain']]

export const BIN: [number, string][] = [[0, 'Auto'], [250, '250 Hz'], [100, '100 Hz'], [50, '50 Hz'], [20, '20 Hz'], [8, '8 Hz']]
export const AVG: [number, string][] = [[0, 'None'], [0.4, 'Light'], [0.7, 'Medium'], [0.85, 'Heavy']]
export const FPS: [number, string][] = [[0, 'Auto'], [2, '2 a second'], [4, '4 a second'], [6, '6 a second'], [10, '10 a second'], [15, '15 a second']]
const COLORS: Record<string, [string, number[][]]> = {
  sea: ['Sea', [[14, 30, 40], [26, 74, 92], [52, 138, 128], [168, 186, 92], [240, 226, 150], [255, 250, 226]]],
  classic: ['Classic blue', [[0, 0, 32], [0, 24, 120], [0, 120, 200], [60, 210, 170], [250, 230, 60], [240, 60, 30]]],
  fire: ['Fire', [[8, 4, 12], [70, 14, 60], [160, 36, 50], [224, 96, 26], [250, 190, 50], [255, 250, 210]]],
  green: ['Green screen', [[4, 16, 8], [10, 58, 26], [22, 120, 48], [60, 190, 80], [160, 240, 150], [240, 255, 236]]],
  gray: ['Gray', [[10, 10, 10], [60, 60, 60], [112, 112, 112], [164, 164, 164], [212, 212, 212], [255, 255, 255]]],
  red: ['Night red', [[10, 0, 0], [60, 4, 2], [116, 10, 4], [172, 22, 8], [224, 48, 20], [255, 120, 80]]],
}
export const PAINTS = Object.entries(COLORS).map(([k, v]) => [k, v[0]] as [string, string])
const made = new Map<string, string[]>()
/** 64 steps from noise to loud. */
export function paint(k: string): string[] {
  const c = (COLORS[k] ?? COLORS.sea)[1]; let o = made.get(k)
  if (!o) { o = Array.from({ length: 64 }, (_, i) => { const p = (i / 63) * (c.length - 1), a = Math.min(c.length - 2, Math.floor(p)); return `rgb(${c[a].map((v, n) => Math.round(v + (c[a + 1][n] - v) * (p - a))).join()})` }); made.set(k, o) }
  return o
}
const KNOBS: Record<string, { l: string; hint?: string; o?: string[]; chk?: boolean; unit?: string; auto?: boolean }> = {
  lna: { l: 'Front end step', hint: '0 is the most gain. Go up when it says Too strong', auto: true }, red: { l: 'IF turned down', unit: ' dB', hint: '20 is the most gain', auto: true },
  agc: { l: 'Automatic IF gain', o: ['Off', 'Slow', 'Medium', 'Fast'], auto: true }, set: { l: 'It aims for', unit: ' dBFS', hint: 'Usually -30', auto: true },
  notch: { l: 'Broadcast filter, for strong AM and FM stations', chk: true }, dab: { l: 'DAB filter', chk: true },
  att: { l: 'Attenuator step', hint: '0 is the most gain, each step is 6 dB', auto: true }, pre: { l: 'Preamp', chk: true }, hlna: { l: 'First amplifier step', auto: true }, vga: { l: 'Last amplifier step', auto: true }, amp: { l: 'Extra amplifier in front', chk: true },
}
/** What this SDR lets one set. The list comes from the SDR itself. */
function Knobs({ c, set }: { c: SdrCfg; set: (p: Partial<SdrCfg>) => void }) {
  const st = useSdrState(), l = (st.knobs ?? []).filter(k => KNOBS[k.id])
  if (!st.kind || !l.length) return <p className="dim">The gain steps and filters of your SDR show here once it runs. Open the Spectrum panel with SDR as the source.</p>
  const at = (id: string) => c.knobs?.[`${st.kind}.${id}`] ?? -1, put = (id: string, v: number) => set({ knobs: { ...c.knobs, [`${st.kind}.${id}`]: v } }), num = l.filter(k => !KNOBS[k.id].chk)
  return <>
    <div className="form">{num.map(k => { const d = KNOBS[k.id], step = k.id === 'set' ? 6 : 1; return <Fld key={k.id} l={d.l} hint={d.hint}><select value={at(k.id)} onChange={e => put(k.id, +e.target.value)}><option value={-1}>Automatic</option>{Array.from({ length: Math.floor((k.hi - k.lo) / step) + 1 }, (_, i) => k.lo + i * step).map(v => <option key={v} value={v}>{d.o?.[v] ?? `${v}${d.unit ?? ''}`}</option>)}{at(k.id) !== -1 && (at(k.id) - k.lo) % step !== 0 && <option value={at(k.id)}>{at(k.id)}{d.unit}</option>}</select></Fld> })}</div>
    <div className="row wrap">{l.filter(k => KNOBS[k.id].chk).map(k => <Chk key={k.id} l={KNOBS[k.id].l} v={at(k.id) > 0} set={v => put(k.id, v ? 1 : 0)} />)}</div>
    <div className="row wrap">{st.now && <span className="dim grow">Now: {st.now}</span>}<button className="b sm" onClick={() => set({ knobs: Object.fromEntries(Object.keys(c.knobs ?? {}).map(k => [k, -1])) })}>All automatic</button></div></>
}

/** Lets HamDesk find out how the SDR hangs on the radio. */
export const hook = () => rpc.sdrHook().then(r => { toast(r.say, r.ok ? undefined : 'warn'); return r.say }).catch(e => { toast((e as Error).message, 'error'); return (e as Error).message })
/** Asked once, before anyone said how the SDR is hooked up. */
export function SdrAsk({ more }: { more: () => void }) {
  const st = useSdrState(), pick = (tap: SdrCfg['tap']) => rpc.sdrCfg({ tap }).then(() => { if (tap === 'if') more() }).catch(e => toast((e as Error).message, 'error'))
  if (st.hook) return <div className="sp-ask" role="status"><span>Moving the dial a little to see how the SDR is connected. Do not send now.</span></div>
  if (!st.ask || st.s !== 'on') return null
  return <div className="sp-ask"><span>What is the SDR connected to?</span><button className="b sm" onClick={() => pick('antenna')}>An antenna</button><button className="b sm" onClick={() => pick('if')}>IF output of my radio</button><button className="b sm main" title="Moves the dial by 3 kHz and back" onClick={() => { void hook() }}>Find out</button></div>
}
const OFFS: [keyof IfOff, string][] = [['U', 'USB'], ['L', 'LSB'], ['C', 'CW'], ['O', 'other modes']]

export function SdrSet() {
  const [c, setC] = useState<SdrCfg>(), [bad, setBad] = useState(''), [found, setFound] = useState<SdrFound[]>(), [say, setSay] = useState(''), [say2, setSay2] = useState(''), [busy, setBusy] = useState(false), st = useSdrState(), far = useS(s => s.set.far.on), up = useS(s => s.far.s), pal = useS(s => s.set.far.on && s.far.owner === false), model = useS(s => s.set.rigs[0].model)
  useEffect(() => { rpc.sdrCfg().then(x => { setC(x); setBad('') }).catch(e => setBad((e as Error).message)) }, [far, up])
  if (bad) return <p>{bad}</p>
  if (!c) return null
  const set = (p: Partial<SdrCfg>) => { setC({ ...c, ...p }); rpc.sdrCfg(p).then(setC).catch(e => setBad((e as Error).message)) }
  const look = () => { setBusy(true); setSay('Looking'); rpc.sdrFind().then(r => { setFound(r.found); setSay(r.found.length ? `Found ${r.found.map(f => f.name).join(', ')}` : r.why) }).catch(e => setSay((e as Error).message)).finally(() => setBusy(false)) }
  const l = found ?? st.found, net = c.kind !== 'auto' && !USB_KINDS.includes(c.kind), now = c.kind === 'auto' ? 'auto' : l.some(f => f.kind === c.kind && f.id === c.id) ? `${c.kind}|${c.id}` : `${c.kind}|`, ants = st.antennas ?? [], mine = ifOf(model), pre = IFS.find(x => x[1] === c?.ifHz)
  return <>
    <p>A software radio next to yours draws the band in the Spectrum panel. It follows your radio, and only runs while that panel is open.{far && ' These settings are the ones at the station.'}{pal && ' What you change stays that way.'}</p>
    <div className="form">
      <Fld l="SDR" w2><select value={now} onChange={e => { const [kind, ...id] = e.target.value.split('|'); set({ kind: kind as SdrCfg['kind'], id: id.join('|'), port: 0, antenna: '' }) }}>
        <option value="auto">Find it by itself</option>
        {l.filter(f => USB_KINDS.includes(f.kind)).map(f => <option key={f.kind + f.id} value={`${f.kind}|${f.id}`}>{f.name}</option>)}
        <optgroup label="Plugged in">{USB_KINDS.map(k => <option key={k} value={`${k}|`}>{k === 'soapy' ? 'Anything SoapySDR knows' : `Any ${SDR_NAMES[k]}`}</option>)}</optgroup>
        <optgroup label="Through another program or computer">{(Object.keys(NET_PORT) as SdrKind[]).map(k => <option key={k} value={`${k}|`}>{SDR_NAMES[k]}</option>)}</optgroup>
      </select></Fld>
      {net && !pal && <><Fld l="Address"><Txt v={c.host} set={v => set({ host: v || '127.0.0.1' })} /></Fld><Fld l="Port"><Num v={c.port || NET_PORT[c.kind as SdrKind]!} set={v => { if (v > 0 && v < 65536) set({ port: Math.round(v) }) }} /></Fld></>}
      {(ants.length > 0 || c.antenna) && <Fld l="Antenna input"><select value={c.antenna} onChange={e => set({ antenna: e.target.value })}><option value="">Usual one</option>{[...new Set([...ants, ...(c.antenna ? [c.antenna] : [])])].map(a => <option key={a}>{a}</option>)}</select></Fld>}
      <Fld l="Take in at most" hint="More makes the computer work harder"><select value={c.wide} onChange={e => set({ wide: +e.target.value })}>{[2, 3, 6, 8, 10].map(m => <option key={m} value={m * 1e6}>{m} MHz</option>)}</select></Fld>
      <Fld l="It is connected to" w2><select value={c.tap} onChange={e => set({ tap: e.target.value as SdrCfg['tap'] })}><option value="antenna">An antenna</option><option value="if">The IF output of my radio</option></select></Fld>
      {c.tap === 'if' ? <><Fld l="IF of" w2><select value={pre ? pre[1] : 0} onChange={e => { if (+e.target.value) set({ ifHz: +e.target.value }) }}><option value={0}>Another radio, own number</option>{IFS.map(([n, f]) => <option key={n} value={f}>{n}{f === mine ? ' (yours)' : ''}</option>)}</select></Fld><Fld l="IF frequency, MHz"><Num v={c.ifHz / 1e6} set={v => { if (v > 0) set({ ifHz: Math.round(v * 1e6) }) }} /></Fld></> : <Fld l="Converter adds, MHz" hint="0 when there is none. A Ham It Up adds 125"><Num v={c.shift / 1e6} set={v => set({ shift: Math.round(v * 1e6) })} /></Fld>}
      <Fld l="Correction, ppm" hint="When signals show a bit off"><Num v={c.ppm} set={v => set({ ppm: Math.max(-300, Math.min(300, v)) })} /></Fld>
      {!net && !pal && <Fld l="Folder with its library" w2 hint="Only when HamDesk can not find it. Any program for your SDR has it in its folder"><Txt v={c.dir} set={v => set({ dir: v })} /></Fld>}
    </div>
    {c.tap === 'if' && <><Chk l="Turn the picture around, when signals move the wrong way" v={c.flip} set={v => set({ flip: v })} />
      <div className="form">{OFFS.map(([k, l]) => <Fld key={k} l={`Shift in ${l}, Hz`}><Num v={c.off[k]} set={v => set({ off: { ...c.off, [k]: Math.max(-50000, Math.min(50000, Math.round(v))) } })} /></Fld>)}</div>
      <p className="dim">To set the shift, tune in a station, right click its signal in the Spectrum panel and pick "I hear this one".</p></>}
    <div className="row wrap"><button className="b" disabled={busy} onClick={() => { setSay2(''); look() }}>{busy ? 'Looking' : 'Look for an SDR'}</button><button className="b" disabled={busy || st.hook} onClick={() => { setBusy(true); setSay2('Looking. The dial moves by 3 kHz and back, this can take half a minute'); hook().then(setSay2).then(() => rpc.sdrCfg().then(setC)).catch(() => {}).finally(() => setBusy(false)) }}>Find out how it is connected</button><span className="dim grow" aria-live="polite">{say2 || (busy ? '' : say)}</span></div>
    <h3>Gain and filters</h3>
    <Knobs c={c} set={set} />
    <p className="dim">An SDR on the same antenna as a transmitter needs a switch or splitter made for that, or your own power breaks it. HamDesk can not protect it.</p></>
}
