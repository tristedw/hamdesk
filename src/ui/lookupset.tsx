import { useEffect, useState } from 'react'
import './callcard.css'
import { fail } from './store.ts'
import { Chk, Fld } from './bits.tsx'
import { rpc } from './rpc.ts'
import type { Settings } from '../core/settings.ts'
import type { Site, SiteStates } from '../core/callbook.ts'

const WHAT: [Site, string, string][] = [
  ['qrz', 'QRZ', 'Use your call, not your email. A free account works, a paid one adds the grid and has no daily limit.'],
  ['hamqth', 'HamQTH', 'Free, and covers the world. Asked when QRZ has no answer. Data provided by HamQTH.com, sign up there and keep your own page current.'],
]

export function LookupSet({ s, set }: { s: Settings; set: (f: (x: Settings) => void) => void }) {
  const [st, setSt] = useState<SiteStates | null>(null)
  useEffect(() => { rpc.callbooks().then(setSt).catch(fail) }, [])
  return <><Chk l="Show name, town and country when I type a call" v={s.lookup.on} set={v => set(x => { x.lookup.on = v })} />
    <p>Calls from the US, Canada and Germany work without a login, through HamDB. Add a login for the rest of the world. Each call is looked up once and kept for a month.</p>
    {WHAT.map(([k, l, hint]) => <Login key={k + (st?.[k].user ?? '')} k={k} l={l} hint={hint} st={st} set={setSt} />)}
    <p className="dim">Logins stay on this computer, outside the log file and its backups.</p></>
}

function Login({ k, l, hint, st, set }: { k: Site; l: string; hint: string; st: SiteStates | null; set: (s: SiteStates) => void }) {
  const at = st?.[k], [u, setU] = useState(at?.user ?? ''), [p, setP] = useState(''), [busy, setBusy] = useState(false)
  const go = (user: string, pass: string) => { setBusy(true); rpc.callbookLogin(k, user, pass).then(x => { setP(''); set(x) }).catch(fail).finally(() => setBusy(false)) }
  return <form className="cc-login" onSubmit={e => { e.preventDefault(); if (u.trim() && p) go(u, p) }}><h3>{l}</h3><p className="dim">{hint}</p>
    <div className="form"><Fld l={`${l} user name`}><input value={u} autoComplete="off" spellCheck={false} onChange={e => setU(e.target.value)} /></Fld><Fld l={`${l} password`}><input type="password" value={p} autoComplete="off" placeholder={at?.user ? 'Saved' : ''} onChange={e => setP(e.target.value)} /></Fld></div>
    <div className="row wrap"><button type="submit" className="b" disabled={busy || !u.trim() || !p}>{busy ? 'Signing in' : 'Sign in'}</button>{at?.user && <button type="button" className="b" disabled={busy} onClick={() => go('', '')}>Remove login</button>}{at?.user && <span className={at.s === 'bad' ? 'k-mult' : 'dim'} role="status">{at.text || 'Saved, not used yet'}</span>}</div>
  </form>
}
