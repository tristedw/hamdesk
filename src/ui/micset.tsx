import { fail, toast } from './store.ts'
import { Chk, Fld } from './bits.tsx'
import type { Settings } from '../core/settings.ts'

export function MicSet({ s, set }: { s: Settings; set: (f: (x: Settings) => void) => void }) {
  const m = s.remoteMic, link = `http://localhost:${m.port}/#${m.key}`, ready = m.on && !!m.key
  return <>
    <Chk l="Talk with the mic of the computer I am sitting at" v={m.on} set={v => set(x => { x.remoteMic.on = v })} />
    {ready && <>
      <p>With HamDesk on both computers you don't need this, use Remote station. Otherwise make a tunnel from port {m.port} there to port {m.port} here and open this link there in Chrome or Edge.</p>
      <div className="form"><Fld l="Link" w2 hint="Whoever has it can talk on your radio through the tunnel"><input readOnly value={link} onFocus={e => e.target.select()} /></Fld>
        <Fld l="Port"><input type="number" min={1024} max={65535} defaultValue={m.port} key={m.port} onBlur={e => { const v = +e.target.value; if (v >= 1024 && v <= 65535 && v !== m.port) set(x => { x.remoteMic.port = v }) }} /></Fld></div>
      <div className="row wrap"><button className="b" onClick={() => { navigator.clipboard.writeText(link).then(() => toast('Link copied')).catch(fail) }}>Copy link</button><button className="b" onClick={() => set(x => { x.remoteMic.key = '' })}>Make a new link</button></div>
      {!s.audio.voiceOut[0] && <p className="k-mult">Pick where voice plays to the radio in Sound, Voice messages. Nothing is sent until then.</p>}</>}
  </>
}
