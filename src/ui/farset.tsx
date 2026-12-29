import { useState } from 'react'
import { fail, setCfg, toast, useS } from './store.ts'
import { Chk, Fld } from './bits.tsx'
import { Part } from './part.tsx'
import { Num, Txt, useDevs, type Set2 } from './settings.tsx'
import { rpc } from './rpc.ts'
import { useFarSound } from './far.ts'
import { STATION, dropFar, makeCode, readCode, readRelay, useFar } from '../core/station.ts'
import type { Settings } from '../core/settings.ts'
import './farset.css'

const Pick = ({ v, l, none, set }: { v: string; l: MediaDeviceInfo[]; none: string; set: (v: string) => void }) => <select value={v} onChange={e => set(e.target.value)}><option value="">{none}</option>{v && !l.some(x => x.deviceId === v) && <option value={v}>Not plugged in</option>}{l.filter(x => !['default', 'communications', STATION].includes(x.deviceId)).map(x => <option key={x.deviceId} value={x.deviceId}>{x.label || 'Unnamed device'}</option>)}</select>
const Lvl = () => { const v = useFarSound(x => x.level); return <span className="fs-lvl" role="meter" aria-label="Mic level" aria-valuemin={-60} aria-valuemax={0} aria-valuenow={Math.round(Math.min(0, v))}><i style={{ transform: `scaleX(${Math.max(0, Math.min(1, 1 + v / 60))})` }} /></span> }

/** The radio is somewhere else. */
function Home({ s, set }: { s: Settings; set: Set2 }) {
  const f = s.far, st = useS(x => x.far), [code, setCode] = useState(''), [bad, setBad] = useState(''), d = useDevs(), snd = useFarSound(x => x.bad), gaps = useFarSound(x => x.gaps)
  const go = () => {
    const c = code ? readCode(code) : f.key ? { port: f.port, key: f.key, relay: f.relay, pass: f.pass } : null
    if (!c) { setBad(code ? 'That is not a station code. It starts with hamdesk-' : 'Paste the code from the station first'); return }
    setBad(''); setCode(''); set(x => { x.far.port = c.port; x.far.key = c.key; x.far.relay = c.relay; x.far.pass = c.pass; useFar(x) })
  }
  const id = <Fld l="RustDesk ID of the station" hint="HamDesk opens the tunnel by itself with this"><Txt v={f.rustdesk} ph="123 456 789" set={v => set(x => { x.far.rustdesk = v })} /></Fld>
  if (!f.on) return <>
    <p>Use the radio, rotor and sound of a HamDesk on another computer. Logging, noise cancelling and decoding run here.</p>
    <ol className="fs-steps">
      <li>On the radio computer, open this page, pick <b>Radio is here</b>, turn it on and copy the code.</li>
      <li>If the station has no relay, open a tunnel. In RustDesk on this computer, open the menu next to the station and pick TCP tunneling. Add local port {f.port}, remote host localhost, remote port {f.port}. Leave that window open.</li>
      <li>Paste the code here and connect.</li>
    </ol>
    <div className="form"><Fld l="Station code" w2 hint={bad || (f.key && !code ? 'Leave it empty to use the last one' : undefined)}><input value={code} spellCheck={false} autoComplete="off" onChange={e => { setCode(e.target.value); setBad('') }} onKeyDown={e => { if (e.key === 'Enter') go() }} /></Fld>{id}</div>
    <div className="row"><button className="b main" onClick={go}>Connect to the station</button></div>
    <p className="dim">Your own radio, sound and rotor settings are kept and come back when you disconnect.</p></>
  return <>
    <h3 className="row"><span className={'lamp' + (st.s === 'on' ? ' on' : ' bad')} role="status"><i />{st.s === 'on' ? `Connected${st.call ? ` to ${st.call}` : ''}${st.by === 'relay' ? ' through the relay' : st.by === 'tunnel' && (f.relay || f.host !== '127.0.0.1') ? ' through the backup tunnel' : ''}${st.ms !== undefined ? `, ${st.ms} ms there and back` : ''}` : st.why ?? 'Connecting'}</span></h3>
    {st.s === 'on' && !st.send && <p>You can listen and tune. To transmit, allow it on the station: Remote station, Radio is here.</p>}
    {st.s !== 'on' && <p className="dim">{f.relay ? 'HamDesk has to be running on the radio computer. This one keeps trying.' : st.shut ? `Open TCP tunneling to the station in RustDesk, local port ${f.port}, and leave the window open.` : 'A tunnel can take 10 seconds to get through. HamDesk has to be running on the radio computer.'}</p>}
    <div className="row wrap">{st.s !== 'on' && <button className="b" disabled={!f.rustdesk} onClick={() => rpc.openTunnel().catch(fail)}>Open the tunnel</button>}<button className="b" onClick={() => set(dropFar)}>Disconnect and use my own radio</button></div>
    <h3>Talking</h3>
    <div className="form"><Fld l="Microphone" hint={snd || undefined}><Pick v={f.mic} l={d.in} none="Default" set={v => set(x => { x.far.mic = v })} /></Fld><Fld l="Mic volume"><input type="range" min={0.1} max={4} step={0.1} value={f.gain} onChange={e => { const v = +e.target.value; set(x => { x.far.gain = v }) }} /></Fld><Fld l="Level"><Lvl /></Fld></div>
    <Chk l="Keep the mic open, so its meter runs and the first word is not cut off" v={f.ready} set={v => set(x => { x.far.ready = v })} />
    <Chk l="Even out my voice, so quiet words reach the radio too" v={f.even} set={v => set(x => { x.far.even = v })} />
    <h3>Link</h3>
    <div className="form">{id}<Fld l="Paddle delay, ms" hint="Raise it if your CW breaks up"><Num v={f.buffer} set={v => set(x => { x.far.buffer = Math.min(1000, Math.max(50, v)) })} /></Fld><Fld l="Address" hint="127.0.0.1 is the RustDesk tunnel. With another address the tunnel is the backup"><Txt v={f.host} set={v => set(x => { x.far.host = v || '127.0.0.1' })} /></Fld></div>
    <Chk l="Open the RustDesk tunnel by itself, also when it drops" v={f.auto} set={v => set(x => { x.far.auto = v })} />
    {gaps > 0 && <p className="dim">{gaps} holes in the sound so far.</p>}</>
}

/** The pass is never shown again, only the address. */
function RelaySet({ s, set }: { s: Settings; set: Set2 }) {
  const h = s.host, st = useS(x => x.host.relay), [bad, setBad] = useState(false)
  const put = (v: string) => { const r = readRelay(v); if (v === h.relay) return; setBad(!!v.trim() && !r); if (r || !v.trim()) set(x => { x.host.relay = r?.at ?? ''; x.host.pass = r?.pass ?? '' }) }
  return <Fld l="Relay" w2 hint={bad ? 'Paste the whole line that the relay setup printed' : !h.relay ? 'Paste the line of your own relay here. No tunnel needed then' : st?.s === 'on' ? 'Connected. The other computer finds its way here by itself' : st?.why ?? 'Connecting'}><Txt v={h.relay} ph="Address and pass" set={put} /></Fld>
}

/** The radio is on this computer. */
function Away({ s, set }: { s: Settings; set: Set2 }) {
  const h = s.host, st = useS(x => x.host), d = useDevs(), code = makeCode(h.port, h.key, h.relay, h.pass), copy = () => navigator.clipboard.writeText(code).then(() => toast('Code copied')).catch(fail)
  if (s.far.on) return <p>This computer is using a station somewhere else. Disconnect from it first.</p>
  return <>
    <p>Lets HamDesk on another computer use this radio, rotor and sound. The other one does the heavy work.</p>
    <Chk l="Let another computer use this radio" v={h.on} set={v => set(x => { x.host.on = v })} />
    {h.on && <>
      <span className={'lamp' + (st.why ? ' bad' : st.guest ? ' on' : '')} role="status"><i />{st.why ?? (st.guest ? `${st.guest} is connected` : 'Waiting for the other computer')}</span>
      <Chk l="It may transmit" v={h.send} set={v => set(x => { x.host.send = v })} />
      <p className="dim">Sending stops within a second when the link drops, and after {s.talk.limit} seconds in any case.</p>
      <div className="form"><Fld l="Station code" w2 hint="Works like a password. Whoever has it and can reach this computer can use your radio."><input readOnly value={h.key ? code : ''} onFocus={e => e.target.select()} /></Fld>
        <Fld l="Radio sound comes in on"><Pick v={h.in} l={d.in} none="Same as recording" set={v => set(x => { x.host.in = v })} /></Fld>
        <RelaySet s={s} set={set} />
        <Fld l="Port"><Num v={h.port} set={v => { if (v > 1023 && v < 65536) set(x => { x.host.port = Math.round(v) }) }} /></Fld></div>
      <div className="row wrap"><button className="b" onClick={copy}>Copy the code</button><button className="b" onClick={() => set(x => { x.host.key = '' })}>Make a new code</button></div>
      {h.send && !s.audio.voiceOut[0] && <p className="k-mult">Pick where voice plays to the radio in Sound, Voice messages. No voice goes out until then.</p>}
      <p className="dim">{h.relay ? 'Both computers dial out to the relay and encrypt what they send. No port is open here.' : 'Only programs on this computer can reach the port, so it needs a tunnel or a relay. Nothing is open to the internet.'}</p></>}</>
}
export function FarSet({ s, set }: { s: Settings; set: Set2 }) { return <><Part t="Radio is somewhere else"><Home s={s} set={set} /></Part><Part t="Radio is here"><Away s={s} set={set} /></Part></> }

/** On the radio computer while someone else is using it. Nothing here moves, so a slow computer can rest. */
export function Guest({ show }: { show: () => void }) {
  const h = useS(s => s.host), tx = useS(s => s.tx.nr > 0), r = useS(s => s.radios[0]), rot = useS(s => Object.values(s.rotors)[0])
  const row = (l: string, v: string) => <div><dt>{l}</dt><dd>{v}</dd></div>
  return <main className="guest"><h2>{h.guest} is using this station</h2>
    <p className={'gs-tx' + (tx ? ' live' : '')} role="status">{tx ? 'Transmitting' : 'Receiving'}</p>
    <dl>{row('Radio', r?.connected ? `${r.name}, ${r.mode}` : r?.error ?? 'Not connected')}{rot && row('Rotor', rot.online ? `${Math.round(rot.az)} degrees` : 'Not answering')}{row('Since', new Date(h.since).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}</dl>
    <div className="row wrap">{tx && <button className="b bad" onClick={() => { rpc.stop() }}>Stop sending</button>}<button className="b" onClick={show}>Show the whole window</button><button className="b" onClick={() => { setCfg(x => { x.host.on = false }); toast('Turned off. Settings, Remote station turns it back on.') }}>Disconnect it</button></div>
    <p className="dim">Panels and the noise canceller rest here while the other computer does the work.</p></main>
}
