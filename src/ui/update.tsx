import { useEffect, useRef } from 'react'
import { dlg, fail, get, setCfg, toast, useS } from './store.ts'
import { Chk } from './bits.tsx'
import { rpc } from './rpc.ts'
import type { Settings } from '../core/settings.ts'

const restart = () => { rpc.restartUpdate().catch(fail) }
const open = () => dlg('settings', 'updates')

/** Speaks up when there is something to do, and once after a new version went in. */
export function useUpdateNews() {
  const u = useS(s => s.update), ready = useS(s => s.ready), said = useRef('')
  useEffect(() => {
    if (!ready) return
    if (u.done && !said.current.includes('done')) { said.current += 'done'; toast(`HamDesk is now ${u.done}`) }
    const k = `${u.s} ${u.version}`
    if (said.current.includes(k)) return
    if (u.s === 'ready') toast(get().set.update.auto ? `HamDesk ${u.version} goes in when you close the app` : `HamDesk ${u.version} is ready`, 'info', { label: 'Restart now', run: restart })
    else if (u.s === 'found' || u.s === 'manual') toast(`HamDesk ${u.version} is out`, 'info', { label: 'Take a look', run: open })
    else return
    said.current += k
  }, [u, ready])
}

export function UpdateLamp() {
  const u = useS(s => s.update)
  if (!['found', 'getting', 'ready', 'manual'].includes(u.s)) return null
  return <button className={'lamp' + (u.s === 'ready' ? ' on' : '')} title="See the update" onClick={open}><i />{u.s === 'getting' ? `Getting ${u.version}, ${u.pct}%` : u.s === 'ready' ? `${u.version} ready` : `${u.version} is out`}</button>
}

/** Release notes are written in markdown. Show the words and leave the marks out. */
const plain = (t: string) => t.replace(/\r/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/^#+\s*/gm, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\*\*|__|`/g, '').replace(/^\s*[*-] /gm, '• ').trim()

export function Updates({ s, set }: { s: Settings; set: (f: (s: Settings) => void) => void }) {
  const u = useS(x => x.update), v = useS(x => x.version), check = () => { rpc.checkUpdate().catch(fail) }
  if (u.s === 'off') return <p>You have HamDesk {v} by VE7TXK. This copy cannot update itself.</p>
  const busy = u.s === 'checking' || u.s === 'getting'
  const line = { idle: '', checking: 'Looking for a new version', current: u.text ?? 'This is the newest version', found: `HamDesk ${u.version} is out`, getting: `Getting HamDesk ${u.version}`, ready: `HamDesk ${u.version} is ready. ${s.update.auto ? 'It goes in when you close the app.' : 'It goes in when you restart from here.'}`, manual: `HamDesk ${u.version} is out. ${u.text ?? ''}`, error: `Could not check. ${u.text ?? ''}` }[u.s]
  return <>
    <p>You have HamDesk {v} by VE7TXK.</p>
    <div className="row wrap" role="status"><span>{line}</span>{u.s === 'getting' && <><progress max={100} value={u.pct} aria-label="Download" /><span className="dim">{u.pct}%</span></>}</div>
    <div className="row wrap">
      {u.s === 'ready' ? <button className="b main" onClick={restart}>Restart now</button> : u.s === 'found' ? <button className="b main" onClick={check}>Get {u.version}</button> : u.s === 'manual' ? <a className="b main" href={u.url} target="_blank" rel="noreferrer">Open the download page</a> : <button className="b" disabled={busy} onClick={check}>Check now</button>}
    </div>
    <Chk l="Get and install new versions by itself" v={s.update.auto} set={x => { set(c => { c.update.auto = x }) }} />
    <p className="dim">HamDesk looks for a new version each time it starts. Your logs stay where they are, and a backup is made first.</p>
    {u.notes && <><h3>New in {u.version}</h3><p className="sel notes">{plain(u.notes)}</p></>}
  </>
}
