import { useEffect, useState } from 'react'
import { fail, toast } from './store.ts'
import { Chk, Fld, pick, save } from './bits.tsx'
import { devices } from './audio.ts'
import { rpc } from './rpc.ts'
import { cleanFile, reload, useNoise } from './noise.ts'
import type { Settings } from '../core/settings.ts'

export function NoiseSet({ s, set }: { s: Settings; set: (f: (s: Settings) => void) => void }) {
  const n = s.noise, [d, setD] = useState<{ in: MediaDeviceInfo[]; out: MediaDeviceInfo[] }>({ in: [], out: [] }), { models: m, job, state, problem } = useNoise()
  useEffect(() => { const f = () => { devices().then(setD).catch(fail) }; f(); navigator.mediaDevices.addEventListener('devicechange', f); return () => navigator.mediaDevices.removeEventListener('devicechange', f) }, [])
  const list = (v: string, l: MediaDeviceInfo[], none: string, f: (v: string) => void) => <select value={v} onChange={e => f(e.target.value)}><option value="">{none}</option>{v && !l.some(x => x.deviceId === v) && <option value={v}>Not plugged in</option>}{l.filter(x => x.deviceId !== 'default' && x.deviceId !== 'communications').map(x => <option key={x.deviceId} value={x.deviceId}>{x.label || 'Unnamed device'}</option>)}</select>
  const rec = d.in.find(x => x.deviceId === s.audio.recIn)?.label
  const go = async () => {
    const f = await pick('audio/*,.wav,.mp3,.flac,.m4a,.ogg,.opus')
    if (f) try { save(f.name.replace(/\.[^.]+$/, '') + ' cleaned.wav', await cleanFile(f)); toast('Saved the cleaned copy') } catch (e) { toast(`Could not clean that file: ${(e as Error).message}`, 'error') }
  }
  return <><div className="form">
    <Fld l="Radio sound comes in on" w2>{list(n.in, d.in, rec ? `Same as voice recording (${rec})` : 'Default input', v => set(x => { x.noise.in = v }))}</Fld>
    <Fld l="Channel"><select value={n.ch} onChange={e => { const v = e.target.value; set(x => { x.noise.ch = v as typeof n.ch }) }}><option value="both">Both</option><option value="left">Left only</option><option value="right">Right only</option></select></Fld>
    <Fld l="Play it on" w2 hint={state === 'error' && problem === 'radio' ? 'This one goes into the radio. Pick your speakers or headphones.' : undefined}>{list(n.out, d.out, 'Default output', v => set(x => { x.noise.out = v }))}</Fld></div>
    <Chk l="Take out steady whistles on voice" v={n.notch} set={v => set(x => { x.noise.notch = v })} />
    <Chk l="Go quiet while I transmit" v={n.muteTx} set={v => set(x => { x.noise.muteTx = v })} />
    <p className="dim">Auto uses the radio's mode when HamDesk controls the radio, and listens for CW or voice when it does not. Data modes are left alone.</p>
    <h3>Clean a recording</h3><div className="row"><button className="b" disabled={!!job} onClick={go}>{job ? `Cleaning ${Math.round(job.done * 100)}%` : 'Pick a recording'}</button><span className="dim">Uses the strength and mode from the panel. The original stays as it is.</span></div>
    <h3>Filters</h3>
    <p>{m ? <>Voice: {m.ssb ? `model ${m.ssb} from ${m.updated.slice(0, 10)}${m.own ? ', from your folder' : ''}${m.early ? ', an early version that is still being trained' : ''}` : 'did not load'}. CW: {m.cw ? `model ${m.cw}${m.cwEarly ? ', an early version too' : ''}` : 'built in filter, no model needed'}.</> : 'Press Listen once to see which filters are in use.'}</p>
    <p className="dim">To try newer models, put their files in a folder named noise inside the HamDesk folder.</p>
    <div className="row wrap"><button className="b sm" onClick={() => { rpc.openFolder() }}>Open the HamDesk folder</button><button className="b sm" onClick={reload}>Load models again</button><button className="b sm" onClick={() => window.open('/d/noise/app/CREDITS.txt')}>Credits and licenses</button></div></>
}
