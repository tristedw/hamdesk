import { useState } from 'react'
import { fail, setCfg, toast, useS } from './store.ts'
import { Chk, Fld } from './bits.tsx'
import { Part } from './part.tsx'
import { Num, Txt, useDevs, type Set2 } from './settings.tsx'
import { rpc } from './rpc.ts'
import { Pals } from './pals.tsx'
import { Phones } from './phones.tsx'
import { listens, names, turn } from './crew.tsx'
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
  const own = f.host !== '127.0.0.1'
  const more = <details className="fs-more"><summary>I have my own tunnel or VPN</summary><div className="form"><Fld l="Address" hint={`Used when the station has no relay. Port ${f.port}, 127.0.0.1 is this computer`}><Txt v={f.host} set={v => set(x => { x.far.host = v || '127.0.0.1' })} /></Fld></div></details>
  if (!f.on) return <>
    <p>Use the radio, rotor and sound of a HamDesk on another computer. Logging, noise cancelling and decoding run here.</p>
    <ol className="fs-steps">
      <li>On the radio computer, open this page and pick <b>Radio is here</b>. Turn it on, set the relay and copy the code.</li>
      <li>Paste the code here and connect. After that both find each other on their own.</li>
    </ol>
    <div className="form"><Fld l="Station code" w2 hint={bad || (f.key && !code ? 'Leave it empty to use the last one' : undefined)}><input value={code} spellCheck={false} autoComplete="off" onChange={e => { setCode(e.target.value); setBad('') }} onKeyDown={e => { if (e.key === 'Enter') go() }} /></Fld></div>
    <div className="row"><button className="b main" onClick={go}>Connect to the station</button></div>
    <p className="dim">Your own radio, sound and rotor settings are kept and come back when you disconnect.</p>{more}</>
  return <>
    <h3 className="row"><span className={'lamp' + (st.s === 'on' ? ' on' : ' bad')} role="status"><i />{st.s === 'on' ? `Connected${st.call ? ` to ${st.call}` : ''}${st.by === 'relay' ? ' through the relay' : ''}${st.ms !== undefined ? `, ${st.ms} ms there and back` : ''}` : st.why ?? 'Connecting'}</span></h3>
    {st.s === 'on' && st.crowd && (listens(st.crowd) ? <p>{st.crowd.list.find(x => x.id === st.crowd!.op)?.name} is operating and you listen in. The bar at the top of the window asks for control.</p> : st.crowd.op === st.crowd.me && <div className="row wrap"><span>You have control.</span><button className="b" onClick={() => turn({ do: 'free' })}>Just listen in</button></div>)}
    {st.s === 'on' && !st.send && <p>You can listen and tune. {st.owner === false ? 'The owner of the station decides who may transmit.' : 'To transmit, allow it on the station: Remote station, Radio is here.'}</p>}
    {st.s !== 'on' && !st.busy && <p className="dim">{f.relay || own ? 'HamDesk has to be running on the radio computer.' : 'The code you used has no relay in it. Set one on the radio computer, then copy the code again.'}</p>}
    <div className="row wrap">{st.busy && <button className="b main" onClick={() => { rpc.farTake().catch(fail) }}>Take over from {st.busy}</button>}<button className="b" onClick={() => set(dropFar)}>Disconnect and use my own radio</button></div>
    <h3>Talking</h3>
    <div className="form"><Fld l="Microphone" hint={snd || undefined}><Pick v={f.mic} l={d.in} none="Default" set={v => set(x => { x.far.mic = v })} /></Fld><Fld l="Mic volume"><input type="range" min={0.1} max={4} step={0.1} value={f.gain} onChange={e => { const v = +e.target.value; set(x => { x.far.gain = v }) }} /></Fld><Fld l="Level"><Lvl /></Fld></div>
    <Chk l="Keep the mic open, so its meter runs and the first word is not cut off" v={f.ready} set={v => set(x => { x.far.ready = v })} />
    <Chk l="Even out my voice, so quiet words reach the radio too" v={f.even} set={v => set(x => { x.far.even = v })} />
    <h3>Link</h3>
    <div className="form"><Fld l="Paddle delay, ms" hint="Raise it if your CW breaks up"><Num v={f.buffer} set={v => set(x => { x.far.buffer = Math.min(1000, Math.max(50, v)) })} /></Fld></div>
    {gaps > 0 && <p className="dim">{gaps} holes in the sound so far.</p>}
    {more}</>
}

/** The pass is never shown again, only the address. */
function RelaySet({ s, set }: { s: Settings; set: Set2 }) {
  const h = s.host, st = useS(x => x.host.relay), [bad, setBad] = useState(false)
  const put = (v: string) => { const r = readRelay(v); if (v === h.relay) return; setBad(!!v.trim() && !r); if (r || !v.trim()) set(x => { x.host.relay = r?.at ?? ''; x.host.pass = r?.pass ?? '' }) }
  return <Fld l="Relay" w2 hint={bad ? 'Paste the whole line that the relay setup printed' : !h.relay ? 'Paste the line of your relay here. The readme on GitHub shows how to make one' : st?.s === 'on' ? 'Connected. The other computer finds its way here by itself' : st?.why ?? 'Connecting'}><Txt v={h.relay} ph="Address and pass" set={put} /></Fld>
}

/** The radio is on this computer. */
function Away({ s, set }: { s: Settings; set: Set2 }) {
  const h = s.host, st = useS(x => x.host), d = useDevs(), code = makeCode(h.port, h.key, h.relay, h.pass), copy = () => navigator.clipboard.writeText(code).then(() => toast('Code copied')).catch(fail)
  if (s.far.on) return <p>This computer is using a station somewhere else. Disconnect from it first.</p>
  return <>
    <p>Lets HamDesk on another computer use this radio, rotor and sound. The other one does the heavy work.</p>
    <Chk l="Let another computer use this radio" v={h.on} set={v => set(x => { x.host.on = v })} />
    {h.on && <>
      <span className={'lamp' + (st.why ? ' bad' : st.guest || st.also?.length ? ' on' : '')} role="status"><i />{st.why ?? (st.guest ? `${st.guest} is operating${st.also?.length ? `, ${names(st.also)} listening in` : ''}` : st.also?.length ? `${names(st.also)} listening in` : 'Waiting for the other computer')}</span>
      <Chk l="It may transmit" v={h.send} set={v => set(x => { x.host.send = v })} />
      <p className="dim">Sending stops within a second when the link drops, and after {s.talk.limit} seconds in any case.</p>
      <div className="form"><Fld l="Station code" w2 hint="For your own computers only, it works like a password. Friends get their own code on the tab Who can use it."><input readOnly value={h.key ? code : ''} onFocus={e => e.target.select()} /></Fld>
        <Fld l="Radio sound comes in on"><Pick v={h.in} l={d.in} none="Same as recording" set={v => set(x => { x.host.in = v })} /></Fld>
        <RelaySet s={s} set={set} />
        <Fld l="Port"><Num v={h.port} set={v => { if (v > 1023 && v < 65536) set(x => { x.host.port = Math.round(v) }) }} /></Fld></div>
      <div className="row wrap"><button className="b" onClick={copy}>Copy the code</button><button className="b" onClick={() => set(x => { x.host.key = '' })}>Make a new code</button></div>
      {h.send && !s.audio.voiceOut[0] && <p className="k-mult">Pick where voice plays to the radio in Sound, Voice messages. No voice goes out until then.</p>}
      <p className="dim">{h.relay ? 'Both computers dial out to the relay and encrypt what they send. No port is open here.' : 'Only programs on this computer can reach the port, so the other computer needs a relay to get here. Nothing is open to the internet.'}</p></>}</>
}
export function FarSet({ s, set }: { s: Settings; set: Set2 }) { return <><Part t="Radio is somewhere else"><Home s={s} set={set} /></Part><Part t="Radio is here"><Away s={s} set={set} /></Part><Part t="Who can use it"><Pals s={s} /></Part><Part t="On a phone"><Phones s={s} /></Part></> }

/** On the radio computer while someone else is using it. Nothing here moves, so a slow computer can rest. */
export function Guest({ show }: { show: () => void }) {
  const h = useS(s => s.host), pal = h.pal, tx = useS(s => s.tx.nr > 0), r = useS(s => s.radios[0]), rot = useS(s => Object.values(s.rotors)[0])
  const row = (l: string, v: string) => <div><dt>{l}</dt><dd>{v}</dd></div>
  return <main className="guest"><h2>{h.guest} is using this station</h2>
    <p className={'gs-tx' + (tx ? ' live' : '')} role="status">{tx ? 'Transmitting' : 'Receiving'}</p>
    <dl>{row('Radio', r?.connected ? `${r.name}, ${r.mode}` : r?.error ?? 'Not connected')}{rot && row('Rotor', rot.online ? `${Math.round(rot.az)} degrees` : 'Not answering')}{!!h.also?.length && row('Listening', names(h.also))}{row('Since', new Date(h.since).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}</dl>
    <div className="row wrap">{tx && <button className="b bad" onClick={() => { rpc.stop() }}>Stop sending</button>}<button className="b" onClick={show}>Show the whole window</button>{pal && <button className="b" onClick={() => { rpc.pals({ do: 'may', id: pal, may: 'off' }).then(() => toast(`${h.guest} has no access now. Settings, Remote station, Who can use it turns it back on.`)).catch(fail) }}>End their access</button>}<button className="b" onClick={() => { setCfg(x => { x.host.on = false }); toast('Turned off. Settings, Remote station turns it back on.') }}>{pal || h.also?.length ? 'Turn the station off' : 'Disconnect it'}</button></div>
    <p className="dim">Panels and the noise canceller rest here while the other computer does the work.</p></main>
}
