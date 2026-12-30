import { useCallback, useEffect, useState } from 'react'
import { fail, toast, useS } from './store.ts'
import { ago, Fld, Seg, useTick } from './bits.tsx'
import { rpc } from './rpc.ts'
import type { PalAsk, PalList } from '../core/station.ts'
import type { Settings } from '../core/settings.ts'

/** Everyone who may use the station. The same page at the radio and on the owner's other computer. */
export function Pals({ s }: { s: Settings }) {
  const far = useS(x => x.far), host = useS(x => x.host), [l, setL] = useState<PalList | null>(null), [name, setName] = useState(''), [sure, setSure] = useState(''), [bad, setBad] = useState('')
  const away = s.far.on, up = away ? far.s === 'on' && far.owner !== false : s.host.on
  useTick(30)
  const ask = useCallback((q: PalAsk) => rpc.pals(q).then(x => { setL(x); setBad(''); return x }), [])
  useEffect(() => { if (up) ask({ do: 'list' }).catch((e: Error) => setBad(/does not know/.test(e.message) ? 'Update HamDesk at the radio to share it with friends.' : e.message)); else setL(null) }, [up, ask, host.pal, host.guest, host.relay?.old, s.host.pals, s.host.send, s.host.relay])
  const copy = (id: string, who: string) => ask({ do: 'code', id }).then(x => navigator.clipboard.writeText(x.code!)).then(() => toast(`Code for ${who} copied. Send it to them privately.`)).catch(fail)
  const add = () => { const n = name.trim(); if (!n) return; ask({ do: 'add', name: n }).then(() => setName('')).catch(fail) }
  if (away && far.owner === false) return <p>You are using someone else's station. Only its owner sees who has access.</p>
  if (!up) return <p>{away ? 'Connect to your station first, then the list shows here.' : 'This is where you let friends use your radio. Turn the station on first, on the Radio is here tab, or connect to it from this computer.'}</p>
  if (!l) return <p role="status">{bad || 'Getting the list'}</p>
  const me = away ? 'You, on this computer' : host.guest && !host.pal ? `You, on ${host.guest}` : 'You'
  const onNow = away || (!!host.guest && !host.pal)
  return <>
    {!l.relay ? <p className="k-mult">Set up the relay first, on the Radio is here tab at the radio. Friends can only get here through it.</p> : l.old && <p className="k-mult">Your relay is from before friends. Update it once: run <b>node deploy.mjs same</b> in the relay folder and paste your relay line.</p>}
    <ul className="pl">
      <li><span className="pl-n"><b>{me}</b><small className={onNow ? 'pl-on' : ''}>{onNow ? 'On now' : 'Owner, can always take over'}</small></span></li>
      {l.list.map(p => <li key={p.id}>
        <span className="pl-n"><b>{p.name}</b><small className={p.on ? 'pl-on' : ''}>{p.on ? 'On now' : p.may === 'off' ? 'No access' : p.seen ? (Date.now() - p.seen < 60000 ? 'Here a moment ago' : `Last here ${ago(p.seen)} ago`) : 'Never been here'}</small></span>
        <Seg label={`What ${p.name} may do`} v={p.may} o={[['off', 'Off'], ['listen', 'Listen and tune'], ['send', 'Transmit too']]} set={may => { ask({ do: 'may', id: p.id, may }).catch(fail) }} />
        <span className="row"><button className="b" disabled={p.may === 'off' || !l.relay} onClick={() => copy(p.id, p.name)}>Copy their code</button>
          {sure === p.id ? <><button className="b bad" onClick={() => { setSure(''); ask({ do: 'drop', id: p.id }).catch(fail) }}>Remove {p.name}</button><button className="b" onClick={() => setSure('')}>Keep</button></> : <button className="b" aria-label={`Remove ${p.name}`} onClick={() => setSure(p.id)}>Remove</button>}</span></li>)}
    </ul>
    <form className="form" onSubmit={e => { e.preventDefault(); add() }}><Fld l="Name or call of a friend"><input value={name} maxLength={40} onChange={e => setName(e.target.value)} /></Fld><button className="b main" disabled={!name.trim()}>Add a friend</button></form>
    <p className="dim">Your friend installs HamDesk, opens Settings, Remote station, Radio is somewhere else, and pastes their code. It holds everything, there is no relay to fill in. One person at a time, and nobody can push you off.</p>
    {l.list.some(p => p.may === 'send') && (l.send ? <p>Friends who transmit do it from your station, so you answer for it. Only allow people who are licensed for it.</p> : <p className="k-mult">Nobody can transmit until It may transmit is ticked at the radio.</p>)}</>
}
