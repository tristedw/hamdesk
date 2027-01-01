import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AudioLines, Radio as RadioIcon, Compass, Volume2, VolumeX } from 'lucide-react'
import '@fontsource/poppins/latin-400.css'
import '@fontsource/poppins/latin-500.css'
import '@fontsource/poppins/latin-600.css'
import { again, forget, hear, other, paste, setMem, start, stop, turn, useS, type Tab } from './store.ts'
import { Radio } from './Radio.tsx'
import { Cw } from './Cw.tsx'
import { Rotor } from './Rotor.tsx'
import './phone.css'

const TABS: [Tab, string, typeof RadioIcon][] = [['radio', 'Radio', RadioIcon], ['cw', 'CW', AudioLines], ['rotor', 'Rotor', Compass]]

function Door() {
  const [t, setT] = useState(''), [bad, setBad] = useState('')
  return <main className="door">
    <h1>HamDesk</h1>
    <p>This is the radio, in your pocket. It needs a code of its own.</p>
    <ol><li>On the computer open Settings, Remote station, On a phone.</li><li>Add this phone and point its camera at the picture there.</li></ol>
    <form onSubmit={e => { e.preventDefault(); setBad(paste(t)) }}>
      <label>Or paste the code here<textarea rows={3} value={t} spellCheck={false} autoCapitalize="off" autoComplete="off" aria-invalid={!!bad} onChange={e => { setT(e.target.value); setBad('') }} /></label>
      {bad && <p className="bad" role="alert">{bad}</p>}
      <button className="k main">Connect</button>
    </form>
  </main>
}

/** Who has the radio. Only there when somebody else is too. */
function Crew() {
  const c = useS(s => s.crowd), boss = useS(s => s.boss), o = useS(other)
  if (!c) return null
  const mine = c.op === c.me, asks = mine ? c.list.find(x => x.asks && x.id !== c.me) : undefined, asked = c.list.find(x => x.id === c.me)?.asks
  if (mine && c.soon) return <div className="crew now" role="status"><p>Still there? Control goes free in a moment.</p><button className="k sm main" onClick={() => turn({ do: 'stay' })}>Keep control</button></div>
  if (asks) return <div className="crew now" role="status"><p>{asks.name} asks for control</p><button className="k sm main" onClick={() => turn({ do: 'give', id: asks.id })}>Hand over</button><button className="k sm" onClick={() => turn({ do: 'no', id: asks.id })}>Not now</button></div>
  if (mine) return c.list.length > 1 ? <div className="crew" role="status"><p>You have control</p><button className="k sm" onClick={() => turn({ do: 'free' })}>Just listen in</button></div> : null
  return <div className="crew" role="status"><p>{o ? `${o.name} is ${c.tx ? 'sending' : 'operating'}` : 'Nobody is operating'}{asked && o ? '. You asked for control.' : ''}</p>
    {boss || !o ? <button className="k sm main" onClick={() => turn({ do: 'take' })}>Take control</button> : asked ? <button className="k sm" onClick={() => turn({ do: 'cancel' })}>Never mind</button> : <button className="k sm main" onClick={() => turn({ do: 'ask' })}>Ask for control</button>}</div>
}

function App() {
  const code = useS(s => s.code), link = useS(s => s.link), why = useS(s => s.why), call = useS(s => s.call), ms = useS(s => s.ms), on = useS(s => s.hear), tab = useS(s => s.mem.tab), tx = useS(s => s.tx), text = useS(s => s.text), toast = useS(s => s.toast), mine = useS(s => !other(s))
  if (!code) return <Door />
  return <div className={'app at-' + tab}>
    <div className="top"><header><div className={'who ' + link} role="status"><i /><b>{call || 'HamDesk'}</b><span>{link === 'on' ? (ms ? `${ms} ms` : 'Connected') : link === 'no' ? 'Not connected' : 'Connecting'}</span></div>
      <button className={'k sm' + (on ? ' on' : '')} aria-pressed={on} onClick={() => { void hear(!on) }}>{on ? <Volume2 size={18} /> : <VolumeX size={18} />}{on ? 'Listening' : 'Listen'}</button></header>
      {tx && <div className="air" role="status"><p><b>On air</b>{text && text !== 'Paddle' && <span>{text}</span>}</p>{mine && <button onClick={stop}>Stop sending</button>}</div>}</div>
    {link !== 'on' && why && <div className="crew now" role="alert"><p>{why}</p>{link === 'no' && <><button className="k sm main" onClick={again}>Try again</button><button className="k sm" onClick={forget}>Use another code</button></>}</div>}
    {link === 'on' && <Crew />}
    <main className={link === 'on' ? '' : 'away'}>{tab === 'radio' ? <Radio /> : tab === 'cw' ? <Cw /> : <Rotor />}</main>
    <nav aria-label="Pages">{TABS.map(([k, l, I]) => <button key={k} className={k === tab ? 'on' : ''} aria-current={k === tab ? 'page' : undefined} onClick={() => setMem({ tab: k })}><I size={22} strokeWidth={1.8} />{l}</button>)}</nav>
    {toast && <div key={toast.n} className={'toast' + (toast.bad ? ' bad' : '')} role={toast.bad ? 'alert' : 'status'}>{toast.t}</div>}
  </div>
}
start()
createRoot(document.getElementById('root')!).render(<App />)
