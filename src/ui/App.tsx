import { Component, lazy, Suspense, useEffect, useRef, useState, type FunctionComponent, type ReactNode } from 'react'
import { DockviewReact, type IDockviewPanelProps, type IDockviewPanelHeaderProps } from 'dockview-react'
import { Settings as Cog, ExternalLink, Search, X } from 'lucide-react'
import { dlg, drop, get, useS } from './store.ts'
import { onKey, onTalk, talkOff, pretty, actions, keysOf } from './actions.ts'
import { panels } from './layout.ts'
import { Dials } from './dial.tsx'
import { Side } from './side.tsx'
import { dress } from './look.ts'
import { listenIn } from './say.ts'
import { D, Menu, menu, n0, utc } from './bits.tsx'
import { pad3 } from '../core/rotor.ts'
import { rates } from '../core/stats.ts'
import { STATS } from './stats.ts'
import { focus } from './logic.ts'
import { qsoRec } from './audio.ts'
import Entry from './panels/Entry.tsx'
import Log from './panels/Log.tsx'
import Bandmap from './panels/Bandmap.tsx'
import Control from './panels/Control.tsx'
import Noise from './panels/Noise.tsx'
import { Prop } from './panels/Prop.tsx'
import * as P from './panels/info.tsx'
import { CwRead } from './panels/CwRead.tsx'
import * as Q from './panels/more.tsx'
import { Dialogs } from './dialogs.tsx'
import { PowerKey } from './power.tsx'
import { Crew, listens, names } from './crew.tsx'
import { Guest } from './farset.tsx'
import { Sounds } from './sounds.tsx'
import { onArrow, onPaddle, paddleOff } from './actions.ts'
import { UpdateLamp, UpdateSoon, useUpdateNews } from './update.tsx'
const MapPanel = lazy(() => import('./panels/Map.tsx'))
const RotorPanel = lazy(() => import('./panels/Rotor.tsx').then(m => ({ default: m.RotorPanel })))

const views: Record<string, () => ReactNode> = {
  entry: () => <Entry i={0} />, entry2: () => <Entry i={1} />, bandmap: () => <Bandmap i={0} />, bandmap2: () => <Bandmap i={1} />, log: () => <Log />, control: () => <Control />, check: () => <P.Check />, needed: () => <P.Needed />, mults: () => <P.Mults />, move: () => <P.Move />, map: () => <Suspense fallback={null}><MapPanel /></Suspense>, rate: () => <P.Rate />, score: () => <P.Score />, stats: () => <P.Stats />, dupes: () => <P.Dupes />,
  prop: () => <Prop />, cluster: () => <Q.Cluster />, team: () => <Q.Team />, skeds: () => <Q.Skeds />, spectrum: () => <Q.Spectrum />, cwread: () => <CwRead />, noise: () => <Noise />, keyboard: () => <Q.Keys />, digi: () => <Q.Digi />, wsjt: () => <Q.Wsjt />, rotor: () => <Suspense fallback={null}><RotorPanel /></Suspense>,
}
class Guard extends Component<{ children: ReactNode; name: string }, { e: Error | null }> {
  state = { e: null as Error | null }
  static getDerivedStateFromError(e: Error) { return { e } }
  render() { return this.state.e ? <div className="p"><div className="void"><p>This panel stopped: {this.state.e.message}</p><button className="b main" onClick={() => this.setState({ e: null })}>Open it again</button></div></div> : this.props.children }
}
const seen = new WeakSet<Window>()
const keys = (w: Window | null) => { if (w && !seen.has(w)) { seen.add(w); w.addEventListener('keydown', onPaddle, true); w.addEventListener('keyup', onPaddle, true); w.addEventListener('blur', paddleOff); w.addEventListener('keydown', onArrow, true); w.addEventListener('keyup', onArrow, true); w.addEventListener('keydown', onTalk, true); w.addEventListener('keydown', onKey, true); w.addEventListener('keyup', onTalk, true); w.addEventListener('blur', talkOff) } }
/** Popped out windows need the shortcuts and the theme too. */
function Host({ id }: { id: string }) {
  const r = useRef<HTMLDivElement>(null)
  useEffect(() => { const t = setInterval(() => { const d = r.current?.ownerDocument; if (!d) return; keys(d.defaultView); if (d !== document) dress(d, get().set.look, false) }, 400); return () => clearInterval(t) }, [])
  return <div ref={r} style={{ height: '100%' }}><Guard name={id}>{views[id]?.() ?? null}</Guard></div>
}
const comps: Record<string, FunctionComponent<IDockviewPanelProps>> = Object.fromEntries(Object.keys(views).map(id => [id, () => <Host id={id} />]))
const Tab = (p: IDockviewPanelHeaderProps) => <div className="tab" onContextMenu={e => menu(e, [{ l: 'Open in its own window', run: () => panels.popout(p.api.id) }, { l: 'Close', run: () => p.api.close() }])}>{p.api.title}<button aria-label={`Open ${p.api.title} in its own window`} title="Open in its own window" onPointerDown={e => e.stopPropagation()} onClick={() => panels.popout(p.api.id)}><ExternalLink size={12} /></button><button aria-label={`Close ${p.api.title}`} title="Close" onPointerDown={e => e.stopPropagation()} onClick={() => p.api.close()}><X size={13} /></button></div>

export function App() {
  const ready = useS(s => s.ready), up = useS(s => s.up), look = useS(s => s.set.look), done = useS(s => s.set.setupDone), rec = useS(s => s.set.audio.recordQsos)
  useEffect(() => {
    const m = matchMedia('(prefers-color-scheme: dark)'), f = () => dress(document, look)
    f(); m.addEventListener('change', f); return () => m.removeEventListener('change', f)
  }, [look])
  useEffect(() => keys(window), [])
  useEffect(() => (ready ? listenIn() : undefined), [ready])
  useEffect(() => { const f = () => setTimeout(() => { if (!get().dlg) focus(get().act) }, 120); window.addEventListener('screen', f); return () => window.removeEventListener('screen', f) }, [])
  useEffect(() => { if (ready) qsoRec(rec).catch(() => {}) }, [ready, rec])
  // someone who only uses a station somewhere else has nothing to set up
  useEffect(() => { if (ready && !done && !get().set.far.on && !get().dlg) dlg('setup') }, [ready, done])
  useUpdateNews()
  const away = useS(s => s.set.far.on), guest = useS(s => s.host.guest), [all, setAll] = useState(false)
  useEffect(() => setAll(false), [guest])
  if (!ready) return <div className="void" style={{ paddingTop: '40vh', maxWidth: 'none' }}>{up ? 'Opening your logs' : 'Starting'}</div>
  return <div className={'app side-' + look.side}>
    <Top />{look.side !== 'off' && <Side />}<div className="work">{away && <Crew />}{look.dial !== 'off' && <Dials />}<Sounds />
    {guest && !all ? <Guest show={() => setAll(true)} /> : <div className="dock"><DockviewReact className="dv" components={comps} defaultTabComponent={Tab} onReady={e => panels.bind(e.api)} /></div>}</div>
    <Dialogs /><Menu /><Toasts />
    {!up && <div className="offline" role="alert">Lost touch with the logger. Trying again.</div>}
  </div>
}
function Toasts() { const t = useS(s => s.toasts); return <div className="toasts" aria-live="polite"><UpdateSoon />{t.map(x => <div key={x.id} className={'toast ' + x.level}><span className="sel">{x.text}</span>{x.act && <button onClick={() => { x.act!.run(); drop(x.id) }}>{x.act.label}</button>}<button aria-label="Dismiss" onClick={() => drop(x.id)}><X size={14} /></button></div>)}</div> }

const Lamp = ({ on, bad, l, t, go }: { on: boolean; bad?: boolean; l: string; t: string; go: () => void }) => <button className={'lamp' + (bad ? ' bad' : on ? ' on' : '')} title={t} aria-label={l} onClick={go}><i /><span>{l}</span></button>
function Top() {
  const info = useS(s => s.info), eng = useS(s => s.eng), rev = useS(s => s.rev), tick = useS(s => s.tick), radios = useS(s => s.radios), nodes = useS(s => s.nodes), peers = useS(s => s.peers), set = useS(s => s.set), ws = useS(s => s.ws), ls = useS(s => s.lastScore), rot = useS(s => s.rotor), tx = useS(s => s.tx), far = useS(s => s.far), pad = useS(s => s.paddle), host = useS(s => s.host), keyed = useS(s => s.panels).map(p => !!p?.menu)
  const now = Date.now(), r = eng ? rates(eng.qsos, now) : null, t = eng?.totals(), nr = set.so === 'SO2R' ? 2 : 1, k = keysOf(actions.find(a => a.id === 'palette')!)[0]
  return <header className="top">
    <button className="plain contest cut" title="Logs and contest setup" onClick={e => menu({ clientX: e.currentTarget.getBoundingClientRect().left, clientY: 40, preventDefault: () => {} }, [{ l: 'Start a new log', run: () => dlg('newlog') }, { l: 'Open another log', run: () => dlg('logs') }, ...(info ? [{ l: 'Edit this entry', run: () => dlg('newlog', 'edit') }, { l: 'Export', run: () => dlg('export') }] : []), { l: 'Import', run: () => dlg('import') }])}>{info?.name ?? 'No log open'}</button>
    <div className="stats">{eng && t && r && STATS.map(([k, l, , f]) => set.look.top.includes(k) && (k !== 'mults' || t.mults > 0) && <span key={k} className={'stat'}><b>{f(eng, now)}</b> <span className="dim">{l}</span></span>)}</div>
    <div className="lamps">
      <UpdateLamp />
      {tx.nr > 0 && <span className="lamp tx cut" style={{ maxWidth: 190 }}><i />{tx.text}</span>}
      {set.rigs.slice(0, nr).map((c, i) => c.kind !== 'none' && !(radios[i]?.connected && keyed[i]) && <Lamp key={i} on={!!radios[i]?.connected} bad={!radios[i]?.connected} l={nr > 1 ? `Radio ${i + 1}` : 'Radio'} t={radios[i]?.connected ? `${c.name} is connected` : radios[i]?.error || (radios[i]?.power ? 'The radio is off' : 'The radio is not answering')} go={() => dlg('settings', 'radio')} />)}
      {[1, 2].slice(0, nr).map(n => <PowerKey key={n} nr={n} name={nr > 1 ? `radio ${n}` : 'radio'} />)}
      {set.rigs[0].kind === 'none' && <Lamp on={false} l="No radio" t="Set up a radio" go={() => dlg('settings', 'radio')} />}
      {set.rotors.map(c => c.kind !== 'none' && <Lamp key={c.id} on={rot[c.id] !== undefined} bad={rot[c.id] === undefined} l={`${c.name} ${rot[c.id] === undefined ? '' : pad3(rot[c.id])}`} t={rot[c.id] === undefined ? `${c.name} is not answering` : `${c.name} points at ${rot[c.id]}`} go={() => panels.open('rotor')} />)}
      {set.clusters.some(c => c.on) && <Lamp on={nodes.some(n => n.up)} bad={!nodes.some(n => n.up)} l="Cluster" t={nodes.map(n => `${n.name}: ${n.up ? 'connected' : n.error || 'trying'}`).join('\n')} go={() => panels.open('cluster')} />}
      {set.far.on && <Lamp on={far.s === 'on'} bad={far.s !== 'on'} l={far.s === 'on' && listens(far.crowd) ? 'Listening in' : far.s === 'on' && far.ms !== undefined ? `Station ${far.ms} ms` : 'Station'} t={far.s === 'on' ? `Connected to the station${far.ms !== undefined ? `, ${far.ms} ms there and back` : ''}` : far.why ?? 'Connecting to the station'} go={() => dlg('settings', 'remote')} />}
      {set.paddle.arrows.on && <Lamp on l="Arrow keys" t={set.paddle.arrows.practice ? 'Practice, the arrow keys only make the tone' : 'The left and right arrow keys key the radio'} go={() => dlg('settings', 'paddle/Arrow keys')} />}
      {set.paddle.on && <Lamp on={pad.s === 'on'} bad={pad.s !== 'on'} l="Paddle" t={pad.s !== 'on' ? pad.why ?? 'Looking for the keyer' : set.paddle.practice ? 'Practice, the paddle only makes the tone' : pad.takes ? 'The paddle keys the radio' : pad.v.K ? 'The keyer is connected, its paddle types over USB' : 'The keyer is connected, its paddle keys nothing'} go={() => dlg('settings', 'paddle')} />}
      {set.host.on && <Lamp on={!!host.guest || !!host.also?.length} bad={!host.up} l={host.guest ? 'In use from away' : host.also?.length ? `${host.also.length} listening in` : 'Station open'} t={host.guest ? `${host.guest} is using this radio` : host.also?.length ? `${names(host.also)} at the station` : host.why ?? 'Waiting for the other computer'} go={() => dlg('settings', 'remote/Radio is here')} />}
      {set.net.on && <Lamp on={peers.some(p => p.up)} l={`Team ${peers.filter(p => p.up).length}`} t="Other stations" go={() => panels.open('team')} />}
      {set.wsjt.on && <Lamp on={Object.values(ws).some(w => now - w.at < 60000)} l="WSJT-X" t="WSJT-X link" go={() => panels.open('wsjt')} />}
      {set.score.on && <Lamp on={!!ls?.ok} bad={ls ? !ls.ok : false} l="Score post" t={ls?.text ?? 'Nothing posted yet'} go={() => dlg('settings', 'share')} />}
    </div>
    {set.look.side === 'off' && <button className="b plain ico" aria-label="Settings" title="Settings (Ctrl ,)" onClick={() => dlg('settings')}><Cog size={17} /></button>}
    <button className="find" onClick={() => dlg('palette')}><Search size={14} /><span className="opt">Find</span><kbd>{pretty(k ?? '')}</kbd></button>
    <button className="plain clock" title="UTC" onClick={() => dlg('settings', 'look/Screens')}><D v={utc(now, true)} />{set.look.clock === 'both' && <span className="dim" style={{ fontSize: 12, marginLeft: 8 }}>{new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} here</span>}</button>
  </header>
}
