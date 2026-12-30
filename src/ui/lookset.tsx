import { useEffect, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import type { Look as LookCfg, Settings } from '../core/settings.ts'
import { Seg, css } from './bits.tsx'
import { dlg, toast, setCfg, useS } from './store.ts'
import { SETUPS, wear, wearing } from './look.ts'
import { SCREENS, panels, screenName } from './layout.ts'
import { STATS } from './stats.ts'
import { speak, voices } from './say.ts'

type P = { s: Settings; set: (f: (s: Settings) => void) => void }
/** Name on the left, choice on the right. */
const Pref = ({ l, hint, children }: { l: string; hint?: string; children: ReactNode }) => <div className="pref"><span>{l}</span>{children}{hint && <small>{hint}</small>}</div>
const On = ({ l, hint, v, set, off }: { l: string; hint?: string; off?: boolean; v: boolean; set: (v: boolean) => void }) => <label className="pref"><span>{l}</span><input type="checkbox" role="switch" className="sw" checked={v} disabled={off} onChange={e => set(e.target.checked)} />{hint && <small>{hint}</small>}</label>

const Size = ({ s, set }: P) => <Pref l="Text and button size"><span className="row"><input type="range" aria-label="Text and button size" min={0.8} max={1.8} step={0.05} defaultValue={s.look.scale} key={s.look.scale} onPointerUp={e => { const v = +e.currentTarget.value; set(x => { x.look.scale = v }) }} onKeyUp={e => { const v = +e.currentTarget.value; if (v !== s.look.scale) set(x => { x.look.scale = v }) }} /><output>{Math.round(s.look.scale * 100)}%</output></span></Pref>
const Contrast = ({ s, set }: P) => <Pref l="Contrast"><Seg label="Contrast" v={s.look.contrast} o={[['normal', 'Normal'], ['high', 'High']]} set={v => set(x => { x.look.contrast = v })} /></Pref>

const COLORS: [string, string][] = [['qso', 'Contact'], ['mult', 'New mult'], ['dbl', 'Two new mults'], ['dupe', 'Dupe']]
const ACCENTS: [string, string][] = [['', 'Usual'], ['#23456e', 'Navy'], ['#7a2e2a', 'Oxide red'], ['#4a5a24', 'Olive'], ['#5b3a6b', 'Plum'], ['#2f3638', 'Graphite']]
export function Look({ s, set }: P) {
  const l = s.look, on = wearing(l), up = <K extends keyof LookCfg>(k: K) => (v: LookCfg[K]) => set(x => { x.look[k] = v })
  const put = (n: string) => { const was = structuredClone(l), w = SETUPS.find(x => x.name === n)!; set(x => wear(x, w.look)); toast(`Looks set for ${n.toLowerCase()}`, 'info', { label: 'Undo', run: () => setCfg(x => { x.look = was }) }) }
  return <>
    <div className="setups" role="group" aria-label="Set it up for">{SETUPS.map(x => <button key={x.name} className={'setup' + (on === x.name ? ' on' : '')} aria-pressed={on === x.name} onClick={() => put(x.name)}><i aria-hidden="true" style={{ background: x.sw[0] }}><b style={{ background: x.sw[1] }} /><b style={{ background: x.sw[2] }} /></i><span><b>{x.name}</b>{x.text}</span></button>)}</div>
    <div className="prefs">
      <Pref l="Colors"><Seg label="Colors" v={l.theme} o={[['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark'], ['night', 'Red']]} set={up('theme')} /></Pref>
      <Contrast s={s} set={set} />
      <Size s={s} set={set} />
      <Pref l="Row height"><Seg label="Row height" v={l.density} o={[['compact', 'Tight'], ['cozy', 'Normal'], ['roomy', 'Roomy']]} set={up('density')} /></Pref>
      <Pref l="Main color"><span className="row" role="group" aria-label="Main color">{ACCENTS.map(([c, n]) => <button key={n} className={'dot' + (l.accent === c ? ' on' : '')} aria-pressed={l.accent === c} aria-label={n} title={n} style={{ background: c || (l.theme === 'dark' ? '#f0c25a' : '#1f5560') }} onClick={() => up('accent')(c)} />)}<input type="color" aria-label="Your own main color" title="Your own" value={l.accent || css('--accent')} onChange={e => up('accent')(e.target.value)} /></span></Pref>
      <Pref l="Spot colors"><span className="row">{COLORS.map(([k, n]) => <input key={k} type="color" aria-label={n} title={n} value={l.colors[k] || css('--' + k)} onChange={e => { const v = e.target.value; set(x => { x.look.colors = { ...x.look.colors, [k]: v } }) }} />)}{Object.values(l.colors).some(Boolean) && <button className="b sm" onClick={() => set(x => { x.look.colors = {} })}>Usual</button>}</span></Pref>
      <On l="No shading or gradients" hint="Less for a remote desktop to send" v={l.plain} set={up('plain')} />
      <On l="Bold text" v={l.bold} set={up('bold')} />
    </div></>
}

export function Screens({ s, set }: P) {
  const l = s.look, all = [...SCREENS.map(x => x[0]), ...panels.saved()], order = [...l.screens, ...all.filter(x => !l.screens.includes(x))], mine = panels.saved()
  const put = (n: string, on: boolean) => set(x => { x.look.screens = on ? [...x.look.screens, n] : x.look.screens.filter(y => y !== n) })
  const move = (n: string, by: number) => set(x => { const a = [...x.look.screens], i = a.indexOf(n), j = i + by; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; x.look.screens = a })
  return <div className="two">
    <div><h3>Buttons in the side bar</h3><div className="keylist">{order.map((n, k) => { const on = l.screens.includes(n); return <div key={n} className="row"><label className="chk grow"><input type="checkbox" checked={on} onChange={e => put(n, e.target.checked)} />{screenName(n)}</label>{on && <><button className="b sm ico" aria-label={`Move ${screenName(n)} up`} disabled={!k} onClick={() => move(n, -1)}><ArrowUp size={13} /></button><button className="b sm ico" aria-label={`Move ${screenName(n)} down`} disabled={k === l.screens.length - 1} onClick={() => move(n, 1)}><ArrowDown size={13} /></button></>}{mine.includes(n) && <button className="b sm" onClick={() => dlg('screen', n)}>Name and icon</button>}{mine.includes(n) && <button className="b sm bad" onClick={() => panels.remove(n)}>Delete</button>}</div> })}</div>
      <div className="row wrap" style={{ marginTop: 10 }}><button className="b" onClick={() => dlg('savelayout')}>Save as a new screen</button><button className="b" onClick={() => { dlg(null); panels.go((s.view.screen as string) ?? 'Contester', true) }}>Put this screen back</button></div></div>
    <div className="prefs one">
      <Pref l="Side bar"><Seg label="Side bar" v={l.side} o={[['left', 'Left'], ['right', 'Right'], ['off', 'Hidden']]} set={v => set(x => { x.look.side = v })} /></Pref>
      <Pref l="Tuning dial"><Seg label="Tuning dial" v={l.dial} o={[['auto', 'Auto'], ['full', 'Full'], ['slim', 'Slim'], ['off', 'Hidden']]} set={v => set(x => { x.look.dial = v })} /></Pref>
      <Pref l="Message keys"><Seg label="Message keys" v={l.fkeys} o={[['all', 'All 12'], ['six', 'First 6'], ['off', 'Hidden']]} set={v => set(x => { x.look.fkeys = v })} /></Pref>
      <Pref l="Clock"><Seg label="Clock" v={l.clock} o={[['utc', 'UTC'], ['both', 'UTC and local']]} set={v => set(x => { x.look.clock = v })} /></Pref>
      <h3>Along the top</h3>
      <div className="chks">{STATS.map(([k, , n]) => <label key={k} className="chk"><input type="checkbox" checked={l.top.includes(k)} onChange={e => { const v = e.target.checked; set(x => { x.look.top = v ? [...x.look.top, k] : x.look.top.filter(y => y !== k) }) }} />{n}</label>)}</div>
    </div></div>
}

export function Ease({ s, set }: P) {
  const l = s.look, a = s.access, [vs, setVs] = useState(voices), up = <K extends keyof Settings['access']>(k: K) => (v: Settings['access'][K]) => set(x => { x.access[k] = v }), here = useS(x => x.platform)
  useEffect(() => { const f = () => setVs(voices()); f(); window.speechSynthesis?.addEventListener('voiceschanged', f); return () => window.speechSynthesis?.removeEventListener('voiceschanged', f) }, [])
  return <div className="two">
    <div className="prefs one"><h3>Seeing</h3>
      <Size s={s} set={set} /><Contrast s={s} set={set} />
      <On l="Bold text" v={l.bold} set={v => set(x => { x.look.bold = v })} />
      <Pref l="Spot colors for" hint="Spots also differ by shape"><select aria-label="Spot colors for" value={l.vision} onChange={e => { const v = e.target.value as LookCfg['vision']; set(x => { x.look.vision = v; x.look.colors = {} }) }}><option value="usual">Usual color vision</option><option value="redgreen">Red and green look alike</option><option value="blueyellow">Blue and yellow look alike</option></select></Pref>
      <On l="Flash the edge for a dupe or new mult" v={a.flash} set={up('flash')} />
      <h3>Hands</h3>
      <On l="Bigger buttons and boxes" v={l.big} set={v => set(x => { x.look.big = v })} />
      <On l="No motion" v={l.still} set={v => set(x => { x.look.still = v })} />
      <p className="dim">Nearly everything has a key. <button className="plain link" onClick={() => dlg('settings', 'keys')}>Change shortcuts</button></p>
    </div>
    <div className="prefs one"><h3>Hearing the screen</h3>
      <On l="Speak what happens" hint={`Comes out of the default speaker${here === 'win32' ? '. If that is your radio, change it in Windows first' : ''}`} v={a.speak} set={up('speak')} />
      <On l="Dupes and new mults" v={a.check} off={!a.speak} set={up('check')} />
      <On l="Calls I log" v={a.logged} off={!a.speak} set={up('logged')} />
      <On l="Frequency after tuning" v={a.freq} off={!a.speak} set={up('freq')} />
      <On l="Notices and errors" v={a.notes} off={!a.speak} set={up('notes')} />
      <On l="Spell calls in phonetics" v={a.phonetic} off={!a.speak} set={up('phonetic')} />
      <Pref l="Voice"><select aria-label="Voice" value={a.voice} onChange={e => up('voice')(e.target.value)}><option value="">Computer default</option>{vs.map(v => <option key={v.voiceURI} value={v.voiceURI}>{v.name}</option>)}</select></Pref>
      <Pref l="Speaking speed"><input type="range" aria-label="Speaking speed" min={0.6} max={2.5} step={0.1} value={a.rate} onChange={e => up('rate')(+e.target.value)} /></Pref>
      <Pref l="Volume"><input type="range" aria-label="Volume" min={0.1} max={1} step={0.1} value={a.vol} onChange={e => up('vol')(+e.target.value)} /></Pref>
      <div className="row"><button className="b" onClick={() => speak('14 0 25, new zone 14', true)}>Try the voice</button><span className="dim">Ctrl Alt W says where you are</span></div>
    </div></div>
}
