import { Power } from 'lucide-react'
import { dlg, fail, get, useS } from './store.ts'
import { rpc } from './rpc.ts'

/** Turning off asks first, the radio may be far away. Turning on does not. */
export function power(nr: number) {
  const s = get()
  if (s.radios[nr - 1]?.connected) dlg('power', nr); else rpc.power(nr, true).catch(fail)
}
export function PowerKey({ nr, name = 'radio' }: { nr: number; name?: string }) {
  const r = useS(s => s.radios[nr - 1]), can = useS(s => s.panels[nr - 1]?.menu)
  if (!can || !r) return null
  const up = r.connected, wait = r.power === 'waking'
  return <button className={'b sm pw' + (up ? ' up' : '')} disabled={wait} aria-label={up ? `The ${name} is on` : `Turn the ${name} on`} title={up ? `Turn the ${name} off, asks first` : `Turn the ${name} on`} onClick={() => power(nr)}><Power size={13} />{wait ? <span>Turning on</span> : <span>{up ? 'Radio on' : 'Turn radio on'}</span>}</button>
}
