import '@fontsource/poppins/latin-400.css'
import '@fontsource/poppins/latin-500.css'
import '@fontsource/poppins/latin-600.css'
import './app.css'
import './mic.css'
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import tap from './public/tap.js?raw'
import { BLOCK, Blocks, Line, RATE, Resample, toFloat, toInt } from '../core/voice.ts'

type State = { radio: string; up: boolean; freq: number; mode: string; tx: boolean }
type Said = { t: string; bad?: boolean }
const KEY = 'hamdesk-mic'
const store = { get: (k: string) => { try { return localStorage.getItem(k) ?? '' } catch { return '' } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* private window */ } } }
// the key comes behind the #, so it is never sent as part of the address
const given = location.hash.slice(1)
if (given) { store.set(KEY, given); history.replaceState(null, '', location.pathname) }
const key = given || store.get(KEY)
document.documentElement.dataset.theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'

/** Level in dB on a face like the radio's own meter. */
const LOW = -50, ang = (db: number) => ((Math.max(LOW, Math.min(0, db)) - LOW) / -LOW) * 96 - 48
const at = (a: number, r: number) => [200 + r * Math.sin(a * Math.PI / 180), 205 - r * Math.cos(a * Math.PI / 180)]
const arc = (a: number, b: number, r: number) => { const [x, y] = at(a, r), [u, v] = at(b, r); return `M${x} ${y}A${r} ${r} 0 0 1 ${u} ${v}` }
function Face({ needle }: { needle: React.Ref<SVGLineElement> }) {
  return <div className="plate face"><svg viewBox="0 0 400 168" role="img" aria-label="Mic level">
    <path d={arc(-48, 48, 150)} /><path className="hot" d={arc(ang(-6), 48, 150)} />
    {[-50, -40, -30, -20, -10, -6, 0].map(d => { const [x, y] = at(ang(d), 150), [u, v] = at(ang(d), 159), [p, q] = at(ang(d), 171); return <g key={d}><line x1={x} y1={y} x2={u} y2={v} />{d !== -6 && <text x={p} y={q + 4} fontSize="13" textAnchor="middle">{d}</text>}</g> })}
    <text x="16" y="154" fontSize="13">Mic level, dB</text><line ref={needle} className="ndl" x1="200" y1="205" x2="200" y2="52" transform="rotate(-48 200 205)" /></svg></div>
}

function Mic() {
  const [link, setLink] = useState<'wait' | 'on' | 'no' | 'moved'>('wait'), [st, setSt] = useState<State | null>(null), [said, setSaid] = useState<Said>({ t: '' })
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]), [dev, setDev] = useState(store.get('hamdesk-mic-in')), [open, setOpen] = useState(false), [gain, setGain] = useState(+store.get('hamdesk-mic-gain') || 1)
  const [held, setHeld] = useState(false), [echo, setEcho] = useState(false)
  const ws = useRef<WebSocket | null>(null), needle = useRef<SVGLineElement>(null), box = useRef<{ close: () => void; ctx: AudioContext } | null>(null)
  const now = useRef({ held: false, echo: false, gain: 1, db: LOW }), line = useRef(new Line(0.1)), blocks = useRef<Blocks | null>(null)
  now.current.gain = gain
  const say = (m: object) => { if (ws.current?.readyState === 1) ws.current.send(JSON.stringify(m)) }

  useEffect(() => {
    if (!key) return
    let dead = false, again: ReturnType<typeof setTimeout>
    const go = () => {
      const w = ws.current = new WebSocket(`ws://${location.host}`)
      w.binaryType = 'arraybuffer'
      let end = false
      w.onopen = () => w.send(JSON.stringify({ k: 'hi', key }))
      w.onmessage = e => {
        if (typeof e.data !== 'string') { hear(new Int16Array(e.data)); return }
        const m = JSON.parse(e.data)
        if (m.k === 'state') { setLink('on'); setSt(m); if (m.tx) setSaid({ t: '' }) }
        else if (m.k === 'why') { setSaid({ t: m.why, bad: true }); release() }
        else if (m.k === 'no' || m.k === 'moved') { end = true; setLink(m.k) }
      }
      w.onclose = () => { release(); setEcho(false); now.current.echo = false; setSt(null); if (!end && !dead) { setLink('wait'); again = setTimeout(go, 2000) } }
    }
    go()
    return () => { dead = true; clearTimeout(again); ws.current?.close() }
  }, [])

  const hear = (d: Int16Array) => {
    const c = box.current?.ctx
    if (!c || !now.current.echo) return
    const t = line.current.next(c.currentTime, d.length / RATE)
    if (t === null) return
    const b = c.createBuffer(1, d.length, RATE), s = c.createBufferSource()
    b.copyToChannel(toFloat(d) as Float32Array<ArrayBuffer>, 0); s.buffer = b; s.connect(c.destination); s.start(t)
  }

  const start = async (id = dev) => {
    box.current?.close(); box.current = null
    try {
      const get = (exact: boolean) => navigator.mediaDevices.getUserMedia({ audio: { deviceId: exact && id ? { exact: id } : undefined, echoCancellation: false, noiseSuppression: true, autoGainControl: true } })
      const s = await get(true).catch(e => { if (id && e.name === 'OverconstrainedError') return get(false); throw e })
      const c = new AudioContext({ latencyHint: 'interactive' })
      const u = URL.createObjectURL(new Blob([tap], { type: 'text/javascript' }))
      await c.audioWorklet.addModule(u).finally(() => URL.revokeObjectURL(u))
      const n = new AudioWorkletNode(c, 'tap'), re = new Resample(c.sampleRate, RATE)
      const b = blocks.current = new Blocks(BLOCK, d => { const w = ws.current; if ((now.current.held || now.current.echo) && w?.readyState === 1 && w.bufferedAmount < 64000) w.send(toInt(d)) })
      n.port.onmessage = e => {
        const d = re.push(e.data as Float32Array); let top = 0
        for (let i = 0; i < d.length; i++) { d[i] *= now.current.gain; top = Math.max(top, Math.abs(d[i])) }
        now.current.db = Math.max(20 * Math.log10(top + 1e-6), now.current.db - 0.9)
        b.push(d)
      }
      c.createMediaStreamSource(s).connect(n); n.connect(c.destination)
      box.current = { ctx: c, close: () => { s.getTracks().forEach(t => t.stop()); c.close() } }
      s.getTracks()[0].onended = () => { release(); setOpen(false); setSaid({ t: 'The mic was unplugged', bad: true }) }
      setMics((await navigator.mediaDevices.enumerateDevices()).filter(x => x.kind === 'audioinput')); setOpen(true); setSaid({ t: '' })
    } catch (e) { setOpen(false); setSaid({ t: (e as Error).name === 'NotAllowedError' ? 'The browser blocked the mic. Allow it next to the address, then try again.' : `The mic did not open: ${(e as Error).message}`, bad: true }) }
  }
  useEffect(() => () => box.current?.close(), [])
  useEffect(() => { let f = 0; const draw = () => { needle.current?.setAttribute('transform', `rotate(${ang(box.current ? now.current.db : LOW)} 200 205)`); f = requestAnimationFrame(draw) }; draw(); return () => cancelAnimationFrame(f) }, [])

  const can = link === 'on' && open
  const press = () => { if (!can || now.current.held) return; now.current.echo = false; setEcho(false); setSaid({ t: '' }); blocks.current?.clear(); now.current.held = true; setHeld(true); say({ k: 'talk', on: true }) }
  const release = () => { if (!now.current.held) return; now.current.held = false; setHeld(false); say({ k: 'talk', on: false }) }
  const act = useRef({ press, release }); act.current = { press, release }
  useEffect(() => {
    const typing = (e: KeyboardEvent) => e.target instanceof HTMLElement && /^(SELECT|INPUT|BUTTON)$/.test(e.target.tagName) && !e.target.classList.contains('key')
    const d = (e: KeyboardEvent) => { if (e.code !== 'Space' || typing(e)) return; e.preventDefault(); if (!e.repeat) act.current.press() }
    const u = (e: KeyboardEvent) => { if (e.code === 'Space') { if (now.current.held) e.preventDefault(); act.current.release() } }
    const off = () => act.current.release()
    addEventListener('keydown', d); addEventListener('keyup', u); addEventListener('blur', off); document.addEventListener('visibilitychange', off)
    return () => { removeEventListener('keydown', d); removeEventListener('keyup', u); removeEventListener('blur', off); document.removeEventListener('visibilitychange', off) }
  }, [])
  const check = () => { const v = !echo; line.current.reset(); blocks.current?.clear(); now.current.echo = v; setEcho(v); say({ k: 'echo', on: v }) }

  const why = !key ? 'Open the link from HamDesk on the radio computer: Settings, Radio, Remote mic.' : link === 'no' ? 'This link is out of date. Copy a new one from HamDesk: Settings, Radio, Remote mic.' : link === 'moved' ? 'The mic is open in another window now. Reload this one to use it here.' : link === 'wait' ? 'Looking for the station. This can take 10 seconds. The RustDesk tunnel must be open.' : ''
  const k = st ? Math.floor(st.freq / 1000) : 0, live = held && !!st?.tx
  return <main className="mic">
    <header><h2>Mic to the station</h2><span className={'lamp' + (link === 'on' ? (st?.up ? ' on' : ' bad') : '')}><i />{link !== 'on' ? 'Not connected' : st?.up ? st.radio : 'Radio not connected'}</span></header>
    {st && <div className="fq">{Math.floor(k / 1000)}.{String(k % 1000).padStart(3, '0')}.{String(Math.floor((st.freq % 1000) / 10)).padStart(2, '0')}<small>{st.mode}</small></div>}
    <Face needle={needle} />
    {open ? <button className={'key' + (live ? ' live' : '')} disabled={!can} aria-pressed={held} onContextMenu={e => e.preventDefault()} onPointerDown={e => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); press() }} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}>{live ? 'On the air' : 'Hold to talk'}<small>{live ? 'Let go to listen' : 'or hold Space'}</small></button>
      : <button className="key" disabled={link !== 'on'} onClick={() => start()}>Turn on the mic<small>Nothing is sent until you hold to talk</small></button>}
    <p className={'say' + (said.bad || link === 'no' ? ' bad' : '')} role="status">{why || said.t || (echo ? 'You hear yourself by way of the station. The radio is not sending.' : '')}</p>
    {open && <div className="set"><label>Microphone<select value={dev} onChange={e => { const v = e.target.value; setDev(v); store.set('hamdesk-mic-in', v); start(v) }}><option value="">Default</option>{mics.filter(m => m.deviceId && m.deviceId !== 'default').map(m => <option key={m.deviceId} value={m.deviceId}>{m.label}</option>)}</select></label>
      <label>Mic volume<input type="range" min={0.1} max={4} step={0.1} value={gain} onChange={e => { setGain(+e.target.value); store.set('hamdesk-mic-gain', e.target.value) }} /></label>
      <button className={'b' + (echo ? ' on' : '')} disabled={!can || held} aria-pressed={echo} onClick={check}>{echo ? 'Stop the check' : 'Check my sound'}</button></div>}
  </main>
}
createRoot(document.getElementById('root')!).render(<Mic />)
