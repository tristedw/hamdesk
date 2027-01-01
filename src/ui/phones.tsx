import { useCallback, useEffect, useMemo, useState } from 'react'
import qr from 'qrcode-generator'
import { fail, toast, useS } from './store.ts'
import { ago, Fld, Seg, useTick } from './bits.tsx'
import { rpc } from './rpc.ts'
import type { PalAsk, PalList } from '../core/station.ts'
import type { Settings } from '../core/settings.ts'

/** Dark on white whatever the theme, or cameras don't read it. */
function Qr({ text }: { text: string }) {
  const [n, d] = useMemo(() => { const q = qr(0, 'M'); q.addData(text); q.make(); const n = q.getModuleCount(); let d = ''; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`; return [n + 8, d] as const }, [text])
  return <svg className="ph-qr" viewBox={`0 0 ${n} ${n}`} shapeRendering="crispEdges" role="img" aria-label="Picture for the phone's camera"><rect width={n} height={n} fill="#fff" /><path d={d} fill="#000" /></svg>
}

/** The owner's own phones. Each has a code of its own, so a lost one can be cut off alone. */
export function Phones({ s }: { s: Settings }) {
  const far = useS(x => x.far), host = useS(x => x.host), [l, setL] = useState<PalList | null>(null), [name, setName] = useState(''), [open, setOpen] = useState<{ id: string; link: string } | null>(null), [sure, setSure] = useState(''), [bad, setBad] = useState('')
  const away = s.far.on, up = away ? far.s === 'on' && far.owner !== false : s.host.on, crew = far.crowd && `${far.crowd.op} ${far.crowd.list.map(x => x.id).join()}`
  useTick(30)
  const ask = useCallback((q: PalAsk) => rpc.pals(q).then(x => { setL(x); setBad(''); return x }), [])
  useEffect(() => { if (up) ask({ do: 'list' }).catch((e: Error) => setBad(e.message)); else setL(null) }, [up, ask, host.pal, host.also, host.relay?.page, crew, s.host.pals, s.host.send, s.host.relay])
  if (away && far.owner === false) return <p>You are using someone else's station. To use it from your phone, open your relay address from their code and paste the code there.</p>
  if (!up) return <p>{away ? 'Connect to your station first, then you can add a phone.' : 'Use this station from your phone: tune, listen, send CW and turn the rotor. Turn the station on first, on the Radio is here tab.'}</p>
  if (!l) return <p role="status">{bad || 'Getting the list'}</p>
  if (l.page === undefined) return <p className="k-mult">Update HamDesk at the radio first, it is from before the phone page.</p>
  if (!l.relay) return <p className="k-mult">Set up the relay first, on the Radio is here tab at the radio. The phone gets here through it.</p>
  const show = (id: string) => ask({ do: 'code', id }).then(x => { setOpen({ id, link: x.link! }) }).catch(fail), list = l.list.filter(p => p.phone)
  const add = () => { const n = name.trim(), had = new Set(list.map(p => p.id)); if (n) ask({ do: 'phone', name: n }).then(x => { setName(''); const p = x.list.find(p => p.phone && !had.has(p.id)); if (p && l.page) return show(p.id) }).catch(fail) }
  return <>
    <p>Tune, listen, send CW and turn the rotor from your phone. It is a web page on your own relay, there is no app to install.</p>
    {!l.page && <p className="k-mult">Your relay does not have the phone page yet. Update it once: run <b>node deploy.mjs same</b> in the relay folder and paste your relay line. The line and all codes stay the same.</p>}
    {list.length > 0 && <ul className="pl">{list.map(p => <li key={p.id}>
      <span className="pl-n"><b>{p.name}</b><small className={p.on || p.here ? 'pl-on' : ''}>{p.on ? 'Operating' : p.here ? 'Listening in' : p.may === 'off' ? 'No access' : p.seen ? (Date.now() - p.seen < 60000 ? 'Here a moment ago' : `Last here ${ago(p.seen)} ago`) : 'Never been here'}</small></span>
      <Seg label={`What ${p.name} may do`} v={p.may} o={[['off', 'Off'], ['listen', 'Listen and tune'], ['send', 'Transmit too']]} set={may => { ask({ do: 'may', id: p.id, may }).catch(fail) }} />
      <span className="row"><button className="b" aria-expanded={open?.id === p.id} disabled={p.may === 'off' || !l.page} onClick={() => { if (open?.id === p.id) setOpen(null); else void show(p.id) }}>{open?.id === p.id ? 'Hide the QR code' : 'Show the QR code'}</button>
        {sure === p.id ? <><button className="b bad" onClick={() => { setSure(''); setOpen(null); ask({ do: 'drop', id: p.id }).catch(fail) }}>Remove {p.name}</button><button className="b" onClick={() => setSure('')}>Keep</button></> : <button className="b" aria-label={`Remove ${p.name}`} onClick={() => setSure(p.id)}>Remove</button>}</span>
      {open?.id === p.id && <div className="ph-open"><Qr text={open.link} /><div><ol className="fs-steps"><li>Point the phone's camera at it and open the link.</li><li>In the browser menu pick <b>Add to Home Screen</b>, then it opens like an app.</li></ol><p className="dim">It works like a password for your station, so don't post a picture of it. Lost the phone? Remove it here and it is out at once.</p><button className="b" onClick={() => { navigator.clipboard.writeText(open.link).then(() => toast('Link copied')).catch(fail) }}>Copy the link</button></div></div>}</li>)}</ul>}
    <form className="form" onSubmit={e => { e.preventDefault(); add() }}><Fld l="Name of the phone"><input value={name} maxLength={40} placeholder="My phone" onChange={e => setName(e.target.value)} /></Fld><button className="b main" disabled={!name.trim()}>Add a phone</button></form>
    {!l.send && list.some(p => p.may === 'send') && <p className="k-mult">No phone can transmit until It may transmit is ticked at the radio.</p>}</>
}
