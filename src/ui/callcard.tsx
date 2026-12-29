import { useEffect, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import './callcard.css'
import { dlg, useS } from './store.ts'
import * as L from './logic.ts'
import { rpc } from './rpc.ts'
import { isCall } from '../core/call.ts'
import { homeCall, qrzPage, type Look } from '../core/callbook.ts'

/** Who is behind the typed call. Its line is always there, so nothing moves when the answer comes in. */
export function CallCard({ i }: { i: number }) {
  const call = useS(s => s.en[i].call), on = useS(s => s.set.lookup.on), [r, setR] = useState<{ call: string; l: Look | null }>({ call: '', l: null })
  const home = isCall(call) ? homeCall(call) : ''
  useEffect(() => {
    if (!on || !home) return
    let live = true
    const say = (l: Look | null) => { if (live) setR({ call: home, l }) }
    // wait for the typing to stop, half a call is often a call too
    const t = setTimeout(() => { say(null); rpc.lookCall(home).then(say).catch(() => say({ s: 'fail' })) }, 450)
    return () => { live = false; clearTimeout(t) }
  }, [home, on])
  if (!on) return null
  const at = home && r.call === home ? r : null, c = at?.l?.s === 'ok' ? at.l.c : null
  return <div className="callcard" aria-live="polite">{home && <>
    {c ? <><b className="cut">{c.name || 'No name listed'}</b><span className="cut">{[c.town, c.state, c.country].filter(Boolean).join(', ')}</span>{c.grid && <span className="dim">{c.grid}</span>}<span className="dim">from {c.src}</span></>
      : at && <span className="dim cut">{!at.l ? 'Looking up' : at.l.s === 'none' ? 'Not in the callbook' : at.l.s === 'fail' ? 'Callbook did not answer' : 'Names from here need a QRZ or HamQTH login'}</span>}
    {at?.l?.s === 'login' && <button className="b sm" onClick={() => dlg('settings', 'lookup')}>Add login</button>}
    <button className="plain cc-go" title={`Open ${home} on QRZ.com`} onClick={() => { L.web(qrzPage(home)); L.focus(i) }}>QRZ page<ExternalLink size={12} aria-hidden /></button>
  </>}</div>
}
