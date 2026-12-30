import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { allContests, bandAt, cty, defOf, dlg, fail, freq, get, grpAt, modeAt, put, radioNr, setCfg, setEn, toast, useS } from './store.ts'
import * as L from './logic.ts'
import { Box, Chk, Fld, Seg, Void, copy, khz, n0, pick, save, utc } from './bits.tsx'
import { actions, keysOf, pretty } from './actions.ts'
import { SCREENS, panels } from './layout.ts'
import { PICS } from './side.tsx'
import { b64, rpc } from './rpc.ts'
import { side, fieldsFor, type ContestDef } from '../core/contest.ts'
import type { LogInfo, ModeGroup, Qso, Qtc, Sked } from '../core/types.ts'
import { blankLog } from '../core/exports.ts'
import { DEFAULTS, parseMc, writeMc, type MsgSet } from '../core/messages.ts'
import { BANDS, bandOf, group, modeFor, parseFreq } from '../core/bands.ts'
import { isCall } from '../core/call.ts'
import { Cw, Radio, SettingsBox, Station, findSettings } from './settings.tsx'
import { times } from '../core/stats.ts'
import { goSked } from './panels/more.tsx'
import * as au from './audio.ts'

export function Dialogs() {
  const d = useS(s => s.dlg)
  return <><SkedWatch /><Drop />{d && <One key={d.k + JSON.stringify(d.a ?? '')} k={d.k} a={d.a} />}</>
}
function One({ k, a }: { k: string; a?: unknown }) {
  switch (k) {
    case 'palette': return <Palette />
    case 'settings': return <SettingsBox a={a as string} />
    case 'setup': return <Setup />
    case 'newlog': return <NewLog edit={a === 'edit'} />
    case 'logs': return <Logs />
    case 'export': return <Export />
    case 'import': return <Import />
    case 'edit': return <Edit id={a as string} />
    case 'power': return <PowerOff nr={a as number} />
    case 'delete': return <Delete id={a as string} />
    case 'note': return <Note id={a as string | undefined} />
    case 'messages': return <Messages g={a as ModeGroup | undefined} />
    case 'qtc': return <QtcBox />
    case 'goals': return <Goals />
    case 'sked': return <SkedBox a={a as { call: string; band: string; mode: string } | undefined} />
    case 'pass': return <Pass />
    case 'shortcuts': return <Shortcuts />
    case 'wipelog': return <Wipe />
    case 'dellog': return <DelLog id={a as string} />
    case 'operator': return <Ask title="Who is operating?" l="Operator call" v={L.opName()} btn="Change operator" up go={v => { setCfg(s => { s.op = v === s.station.call ? '' : v }); toast(`Operator is ${v}`) }} />
    case 'rover': return <Ask title="Where are you now?" l="Your grid or county" hint="Put a slash between counties to work from a county line. Leave it empty when you are home." v={get().info?.countyLine?.join('/') || get().info?.rover || ''} btn="Change location" up empty go={v => { const p = v.split('/').filter(Boolean); rpc.updateLog({ rover: p[0] ?? '', countyLine: p.length > 1 ? p : [] }).catch(fail) }} />
    case 'delmany': return <Box title={`Delete ${(a as string[]).length} contacts?`} foot={<button className="b bad" onClick={() => { const now = Date.now(), n = (a as string[]).map(id => get().eng!.byId.get(id)!).filter(Boolean); rpc.putQsos(n.map(q => ({ ...q, deleted: true, upd: Math.max(now, q.upd + 1) }))).then(() => { dlg(null); toast(`Deleted ${n.length}`, 'info', { label: 'Undo', run: () => { rpc.putQsos(n.map(q => ({ ...q, deleted: undefined, upd: Date.now() + 10 }))).catch(fail) } }) }).catch(fail) }}>Delete them</button>}><main><p>You get an Undo button right after.</p></main></Box>
    case 'find': return <Find />
    case 'shift': return <Shift />
    case 'gaps': return <Gaps />
    case 'bulk': return <Bulk a={a as { ids: string[]; what: string }} />
    case 'history': return <SpotLog a={a as { call: string; mine?: boolean }} />
    case 'expected': return <Expected />
    case 'findcall': return <Ask title="Find a call on the bandmap" l="Call" v="" btn="Go there" up go={v => { const p = [...get().spots.values()].filter(x => x.call.includes(v)).sort((x, y) => y.ts - x.ts)[0]; if (p) L.jump(get().act, p); else toast(`${v} is not spotted`) }} />
    case 'repeat': return <Ask title="Time between CQs" l="Seconds" v={String(get().set.cw.cqRepeat)} btn="Set time" go={v => { const n = parseFloat(v); if (n >= 0) setCfg(s => { s.cw.cqRepeat = n }) }} />
    case 'split': return <Ask title="Split" l="Send on, kHz" hint="A full frequency, just the last digits, or +5. Leave it empty to turn split off." v="" btn="Set split" empty go={v => { const i = get().act, f = v ? parseFreq(v, freq(i)) : null; if (v && !f) return toast('That is not on this band', 'warn'); rpc.split(radioNr(i), !!f, f ?? undefined).catch(fail) }} />
    case 'spot': return <Ask title="Spot this station" l="Comment" v={get().set.spotComment} btn="Spot" empty go={v => L.spotIt(get().act, v)} />
    case 'savelayout': return <ScreenBox />
    case 'screen': return <ScreenBox was={a as string} />
  }
  return null
}

function Ask({ title, l, v, btn, go, hint, up, empty }: { title: string; l: string; v: string; btn: string; go: (v: string) => void; hint?: string; up?: boolean; empty?: boolean }) {
  const [t, setT] = useState(v), r = useRef<HTMLInputElement>(null)
  useEffect(() => { r.current?.select() }, [])
  const ok = () => { if (!t.trim() && !empty) return; dlg(null); go(t.trim()) }
  return <Box title={title} foot={<button className="b main" onClick={ok}>{btn}</button>}><main><Fld l={l} hint={hint}><input ref={r} data-first value={t} onChange={e => setT(up ? e.target.value.toUpperCase() : e.target.value)} onKeyDown={e => { if (e.key === 'Enter') ok() }} /></Fld></main></Box>
}

/** Name and picture for an own screen, a new one or one that is there. */
function ScreenBox({ was }: { was?: string }) {
  const [t, setT] = useState(was ?? ''), [pic, setPic] = useState(() => (was && get().set.look.own[was]?.icon) || ''), bad = panels.badName(t, was)
  const ok = () => { if (bad) return; const n = t.trim(); dlg(null); if (was) panels.rename(was, n, pic); else { panels.saveAs(n, pic); toast(`Saved ${n}, it is in the side bar`) } }
  return <Box title={was ? 'Name and icon' : 'Save as a new screen'} foot={<button className="b main" disabled={!!bad} onClick={ok}>{was ? 'Save' : 'Save screen'}</button>}><main>
    <Fld l="Name" hint={t.trim() && bad ? bad : was ? undefined : 'Keeps the panels and sizes you have open now'}><input data-first maxLength={24} value={t} onChange={e => setT(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') ok() }} /></Fld>
    <div className="pics" role="group" aria-label="Icon">{PICS.map(([k, l, I]) => <button key={k} className={'b ico' + (pic === k ? ' on' : '')} aria-pressed={pic === k} aria-label={l} title={l} onClick={() => setPic(k)}><I size={18} strokeWidth={1.8} aria-hidden="true" /></button>)}</div>
  </main></Box>
}

// what to offer before anything is typed
const FIRST = ['newlog', 'logs', 'export', 'import', 'settings', 'messages', 'esm', 'repeat', 'edit', 'sked', 'goals', 'keys', 'run', 'cqfreq', 'nextmult']
function Palette() {
  const [q, setQ] = useState(''), [at, setAt] = useState(0), layouts = useS(s => s.set.layouts), ul = useRef<HTMLUListElement>(null)
  const all = useMemo(() => [...actions.filter(a => !/^bm\d/.test(a.id)).map(a => ({ l: a.label, g: a.group, k: keysOf(a)[0], w: a.words ?? '', run: a.run })), ...panels.saved().map(k => ({ l: `Go to my screen ${k}`, g: 'Screens', k: undefined, w: 'layout', run: () => panels.go(k) })),
    ...BANDS.slice(2, 17).map(b => ({ l: `Go to ${b.id}`, g: 'Tune', k: undefined, w: 'band', run: () => L.setBand(get().act, b.id) }))], [layouts])
  const l = useMemo(() => { const w = q.toLowerCase().split(/\s+/).filter(Boolean); if (!w.length) return FIRST.map(x => all.find(a => a.l === actions.find(z => z.id === x)?.label)!).filter(Boolean); return all.filter(a => w.every(x => `${a.l} ${a.g} ${a.w} ${a.k ?? ''}`.toLowerCase().includes(x))).sort((a, b) => +b.l.toLowerCase().startsWith(q.toLowerCase()) - +a.l.toLowerCase().startsWith(q.toLowerCase())).slice(0, 40).concat(findSettings(q, get().set).slice(0, 25).map(h => ({ l: h.label, g: h.in ? `Settings, ${h.in}` : 'Settings', k: undefined, w: '', run: () => dlg('settings', h.part ? `${h.page}/${h.part}` : h.page) }))) }, [q, all])
  const go = (i: number) => { const a = l[i]; if (a) { dlg(null); a.run() } }
  useEffect(() => { ul.current?.children[at]?.scrollIntoView({ block: 'nearest' }) }, [at])
  return <div className="shade" onMouseDown={e => { if (e.target === e.currentTarget) dlg(null) }}><div className="box pal" role="dialog" aria-label="Find anything"><input autoFocus role="combobox" aria-expanded="true" aria-controls="pal" aria-label="Find anything" placeholder="What do you want to do?" value={q} onChange={e => { setQ(e.target.value); setAt(0) }} onKeyDown={e => { if (e.key === 'ArrowDown') { e.preventDefault(); setAt(Math.min(l.length - 1, at + 1)) } if (e.key === 'ArrowUp') { e.preventDefault(); setAt(Math.max(0, at - 1)) } if (e.key === 'Enter') { e.preventDefault(); go(at) } }} />
    <ul id="pal" role="listbox" ref={ul}>{l.map((a, i) => <li key={a.g + a.l + i} role="option" aria-selected={i === at} className={i === at ? 'on' : ''} onMouseMove={() => setAt(i)} onClick={() => go(i)}><span className="grow">{a.l}</span><span className="dim">{a.g}</span>{a.k && <kbd>{pretty(a.k)}</kbd>}</li>)}{!l.length && <li>Nothing matches. Try one word, like cluster or export.</li>}</ul></div></div>
}

function Setup() {
  const s = useS(x => x.set), [p, setP] = useState(0), T = ['Your station', 'Your radio', 'Sending CW', 'How it looks'], ok = isCall(s.station.call)
  const fin = (then?: string) => { setCfg(x => { x.setupDone = true }); dlg(then ?? null) }
  return <Box title={p === 0 && !s.setupDone ? 'Welcome to HamDesk by VE7TXK' : T[p]} cls="wide" close={s.setupDone} foot={<><span className="dim grow" style={{ alignSelf: 'center' }}>Step {p + 1} of 4</span>{p === 0 && !s.setupDone && <button className="b" onClick={() => dlg('settings', 'remote')}>My radio is at another computer</button>}{p > 0 && <button className="b" onClick={() => setP(p - 1)}>Back</button>}{p < 3 ? <button className="b main" disabled={!ok} onClick={() => setP(p + 1)}>{p === 1 && s.rigs[0].kind === 'none' ? 'Go on without a radio' : p === 2 && s.keyers[0].kind === 'none' ? 'Skip CW for now' : 'Continue'}</button> : get().info ? <button className="b main" onClick={() => fin()}>Finish</button> : <button className="b main" onClick={() => fin('newlog')}>Finish and start a log</button>}</>}>
    <main style={{ minHeight: 400 }}>
      {p === 0 && <><p>Put in your call and the zones fill themselves in. {!get().logs.length && <button className="plain k-qso" style={{ fontWeight: 500 }} onClick={() => dlg('import')}>Bringing logs over from another logger?</button>}</p><Station s={s} set={setCfg} /></>}
      {p === 1 && <><p>Pick your radio and the port it is on. The light turns green when it answers.</p><Seg v={s.so} o={[['SO1V', 'One radio'], ['SO2V', 'One radio, both VFOs'], ['SO2R', 'Two radios']]} set={v => setCfg(x => { x.so = v })} /><Radio s={s} set={setCfg} simple /></>}
      {p === 2 && <Cw s={s} set={setCfg} simple />}
      {p === 3 && <><h3>Colors</h3><Seg v={s.look.theme} o={[['auto', 'Same as computer'], ['light', 'Light'], ['dark', 'Dark']]} set={v => setCfg(x => { x.look.theme = v })} /><h3>Start on</h3><div className="choices">{SCREENS.filter(x => ['Simple', 'Contester', 'Radio', 'Two radios', 'Team', 'Digital'].includes(x[0])).map(([n, l, d]) => <button key={n} className={'choice' + (s.view.screen === n ? ' on' : '')} onClick={() => { if (!s.look.screens.includes(n)) setCfg(x => { x.look.screens = [n, ...x.look.screens] }); panels.go(n) }}><b>{l}</b>{d}</button>)}</div><p className="dim">The side bar swaps between screens. Drag any tab to move a panel, and the screen stays that way.</p></>}
    </main></Box>
}

const CATS: [keyof LogInfo['cat'], string, string[]][] = [
  ['operator', 'Operators', ['SINGLE-OP', 'MULTI-OP', 'CHECKLOG']], ['assisted', 'Spotting help', ['NON-ASSISTED', 'ASSISTED']], ['power', 'Power', ['HIGH', 'LOW', 'QRP']], ['band', 'Band', ['ALL', '160M', '80M', '40M', '20M', '15M', '10M', '6M', '2M', '222', '432', 'VHF-3-BAND', 'VHF-FM-ONLY']], ['mode', 'Mode', ['MIXED', 'CW', 'SSB', 'RTTY', 'DIGI', 'FM']],
  ['station', 'Station', ['FIXED', 'MOBILE', 'PORTABLE', 'ROVER', 'ROVER-LIMITED', 'ROVER-UNLIMITED', 'EXPEDITION', 'HQ', 'SCHOOL', 'DISTRIBUTED']], ['transmitter', 'Transmitters', ['ONE', 'TWO', 'LIMITED', 'UNLIMITED', 'SWL']], ['time', 'Hours', ['N/A', '6-HOURS', '8-HOURS', '12-HOURS', '24-HOURS']], ['overlay', 'Overlay', ['N/A', 'CLASSIC', 'ROOKIE', 'TB-WIRES', 'YOUTH', 'NOVICE-TECH', 'YL', 'OVER-50']],
]
const nice = (s: string) => (s === 'N/A' ? 'None' : /^\d|QRP|^CW$|SSB|RTTY|^FM$|HQ|SWL|VHF|YL/.test(s) ? s.replace(/-/g, ' ') : s[0] + s.slice(1).toLowerCase().replace(/-/g, ' '))
const KIND: Record<ContestDef['kind'], string> = { general: 'General logging', hf: 'HF', qp: 'State and province parties', vhf: 'VHF and up', digi: 'Digital', udc: 'Added by you' }
const local = (ts: number) => new Date(ts).toISOString().slice(0, 16)
function NewLog({ edit }: { edit: boolean }) {
  const s = useS(x => x.set), udcs = useS(x => x.udcs), cur = useS(x => x.info), hist = useS(x => x.hist), list = useMemo(allContests, [udcs]), logs = useS(x => x.logs)
  const [q, setQ] = useState(''), [kind, setKind] = useState<ContestDef['kind'] | ''>(''), [id, setId] = useState(edit ? cur!.contest : ''), [more, setMore] = useState(false), def = id ? defOf(id) : null
  const [l, setL] = useState<LogInfo>(() => (edit && cur ? structuredClone(cur) : blankLog({ id: '', contest: '', name: '', cat: { ...blankLog({ id: '', contest: '', name: '' }).cat, ...(s.station.power && +s.station.power <= 5 ? { power: 'QRP' } : +s.station.power > 100 ? { power: 'HIGH' } : {}), assisted: s.clusters.some(c => c.on) ? 'ASSISTED' : 'NON-ASSISTED', operator: s.net.on ? 'MULTI-OP' : 'SINGLE-OP' } })))
  const choose = (d: ContestDef) => { const now = new Date(), st = s.station; setId(d.id); setL(x => ({ ...x, contest: d.id, name: `${d.name} ${now.getUTCFullYear()}`, start: Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), d.kind === 'general' ? now.getUTCHours() : 0), exS: d.sent(st, side(st.call || 'K1A', cty.c, d.wae)), cat: { ...x.cat, mode: d.modes.length === 1 ? { CW: 'CW', PH: 'SSB', DG: d.digi === 'RTTY' ? 'RTTY' : 'DIGI' }[d.modes[0]] : 'MIXED' } })) }
  const recent = [...new Set(logs.map(x => x.contest))].slice(0, 5)
  const found = list.filter(d => (!kind || d.kind === kind) && (!q || q.toLowerCase().split(/\s+/).every(w => `${d.name} ${d.id} ${d.cab}`.toLowerCase().includes(w))))
  const up = (p: Partial<LogInfo>) => setL(x => ({ ...x, ...p })), opt = (k: string, v: string) => setL(x => { const o = { ...x.opts }; if (v === '') delete o[k]; else o[k] = isNaN(+v) ? v : +v; return { ...x, opts: o } })
  if (!def) return <Box title="Which contest?" cls="wide"><main style={{ height: 520, overflow: 'hidden' }}><div className="row wrap"><input data-first className="grow" aria-label="Find a contest" placeholder="Find a contest, like CQ WW CW or Ohio" value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && found[0]) choose(found[0]) }} /><Seg v={kind} o={[['', 'All'], ['general', 'General'], ['hf', 'HF'], ['qp', 'Parties'], ['vhf', 'VHF'], ['digi', 'Digital'], ...(udcs.length ? [['udc', 'Mine'] as const] : [])]} set={setKind} /></div>
    <div className="scroll"><div className="choices" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(270px,1fr))', gap: 4 }}>{!q && !kind && recent.map(r => { const d = list.find(x => x.id === r); return d && <button key={'r' + r} className="choice" style={{ padding: '6px 11px' }} onClick={() => choose(d)}><b style={{ fontWeight: 500 }}>{d.name}</b><span className="dim">You used this before</span></button> })}{found.map(d => <button key={d.id} className="choice" style={{ padding: '6px 11px' }} onClick={() => choose(d)}><b style={{ fontWeight: 500 }}>{d.name}</b><span className="dim">{KIND[d.kind]}{d.trust === 'check' ? ', check the score rules' : d.trust === 'basic' ? ', score is a rough guide' : ''}</span></button>)}</div>{!found.length && <Void act="Load a contest file" run={() => dlg('import')}>Not in the list. If you have a .udc file for it, load that. General DX logging works for anything else.</Void>}</div></main></Box>
  const me = side(s.station.call || 'K1A', cty.c, def.wae), fs = fieldsFor(def, me)
  const go = () => { if (!l.exS.trim() && fs.length) toast('Your sent exchange is empty, so nothing will be sent for it', 'warn'); const p = edit ? rpc.updateLog({ ...l, contest: id }) : rpc.newLog({ contest: id, name: l.name || def.name, start: l.start, cat: l.cat, exS: l.exS, ops: l.ops, soapbox: l.soapbox, opts: l.opts, callHistory: l.callHistory }); Promise.resolve(p).then(() => { dlg(null); setTimeout(() => L.focus(0, 'call'), 100) }).catch(fail) }
  return <Box title={edit ? 'Edit this entry' : def.name} cls="wide" foot={<>{!edit && <button className="b" onClick={() => setId('')}>Pick another contest</button>}<button className="b main" onClick={go}>{edit ? 'Save entry' : 'Start log'}</button></>}><main>
    {edit && <Fld l="Contest"><select value={id} onChange={e => setId(e.target.value)}>{list.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Fld>}
    {def.hint && <p>{def.hint}</p>}{def.trust === 'basic' && <p className="dim">The log and Cabrillo file work. The live score is only a rough guide for this one.</p>}
    <div className="form"><Fld l="What you send, after the signal report" w2 hint="Use # where the serial number goes"><input data-first value={l.exS} onChange={e => up({ exS: e.target.value.toUpperCase() })} /></Fld><Fld l="What you copy" w2><input readOnly value={fs.map(f => f.label).join(', ') || 'Just the signal report'} /></Fld><Fld l="Log name" w2><input value={l.name} onChange={e => up({ name: e.target.value })} /></Fld><Fld l="Contest starts, UTC" w2><input type="datetime-local" value={local(l.start)} onChange={e => { const t = Date.parse(e.target.value + 'Z'); if (t) up({ start: t }) }} /></Fld></div>
    <h3>Category</h3><div className="form">{CATS.slice(0, 5).map(([k, n, o]) => <Fld key={k} l={n}><select value={l.cat[k]} onChange={e => up({ cat: { ...l.cat, [k]: e.target.value } })}>{o.map(x => <option key={x} value={x}>{nice(x)}</option>)}</select></Fld>)}{more && CATS.slice(5).map(([k, n, o]) => <Fld key={k} l={n}><select value={l.cat[k]} onChange={e => up({ cat: { ...l.cat, [k]: e.target.value } })}>{o.map(x => <option key={x} value={x}>{nice(x)}</option>)}</select></Fld>)}</div>
    {!more ? <button className="b" style={{ alignSelf: 'start' }} onClick={() => setMore(true)}>More options</button> : <><div className="form"><Fld l="Operators" w2 hint="Calls with spaces between"><input value={l.ops} onChange={e => up({ ops: e.target.value.toUpperCase() })} /></Fld><Fld l="Call history" w2><select value={l.callHistory ?? ''} onChange={e => up({ callHistory: e.target.value })}><option value="">None</option>{hist.map(h => <option key={h.src}>{h.src}</option>)}</select></Fld><Fld l="Comments for the sponsor" w2><textarea rows={2} value={l.soapbox} onChange={e => up({ soapbox: e.target.value })} /></Fld></div><h3>Change the scoring</h3><p className="dim">Blank keeps the contest rules.</p><div className="form">{[['ptsCW', 'Points per CW contact'], ['ptsPH', 'Points per phone contact'], ['ptsDG', 'Points per digital contact'], ['bonus', 'Bonus points'], ['bonusPts', 'Points for each bonus station'], ['tour', 'Dupes reset every, minutes']].map(([k, n]) => <Fld key={k} l={n}><input inputMode="numeric" value={String(l.opts?.[k] ?? '')} onChange={e => opt(k, e.target.value)} /></Fld>)}<Fld l="Bonus stations" w2><input value={(l.bonus ?? []).join(' ')} onChange={e => up({ bonus: e.target.value.toUpperCase().split(' ') })} /></Fld></div></>}
  </main></Box>
}

function Logs() {
  const logs = useS(s => s.logs), all = useS(s => s.counts), cur = useS(s => s.info), live = useS(s => s.eng?.qsos.length ?? 0), n = cur ? { ...all, [cur.id]: live } : all
  return <Box title="Your logs" cls="wide" foot={<><button className="b" onClick={() => dlg('import')}>Import</button><button className="b main" onClick={() => dlg('newlog')}>Start a new log</button></>}><main>{!logs.length ? <Void>No logs yet.</Void> : <table><thead><tr><th>Log</th><th>Started</th><th className="num">Contacts</th><th /></tr></thead><tbody>{logs.map(l => <tr key={l.id}><td><b style={{ fontWeight: l.id === cur?.id ? 600 : 400 }}>{l.name}</b>{l.id === cur?.id && <span className="dim"> open now</span>}</td><td>{new Date(l.start).toISOString().slice(0, 10)}</td><td className="num">{n0(n[l.id] ?? 0)}</td><td className="num">{l.id !== cur?.id && <button className="b sm" onClick={() => { rpc.openLog(l.id).then(() => dlg(null)).catch(fail) }}>Open</button>} <button className="b sm" onClick={() => { rpc.copyLog(l.id).then(() => toast('Copied')).catch(fail) }}>Copy</button> <button className="b sm bad" onClick={() => dlg('dellog', l.id)}>Delete</button></td></tr>)}</tbody></table>}</main></Box>
}
function DelLog({ id }: { id: string }) { const l = get().logs.find(x => x.id === id), n = get().info?.id === id ? get().eng?.qsos.length ?? 0 : get().counts[id] ?? 0; return <Box title={`Delete ${l?.name}?`} foot={<><button className="b" onClick={() => dlg('logs')}>Keep it</button><button className="b main" onClick={() => { rpc.deleteLog(id).then(() => dlg('logs')).catch(fail) }}>Delete log</button></>}><main><p>{n ? `It has ${n0(n)} contacts in it.` : 'It is empty.'} Export it first if you still need it.</p></main></Box> }
function Wipe() { const n = get().eng?.qsos.length ?? 0; return <Box title="Empty this log?" foot={<><button className="b" onClick={() => dlg(null)}>Keep it</button><button className="b main" onClick={() => { rpc.wipeLog().then(x => { dlg(null); toast(`${x} contacts removed. A backup was made first.`) }).catch(fail) }}>Empty log</button></>}><main><p>This removes all {n0(n)} contacts from {get().info?.name}. A backup is saved first.</p></main></Box> }

type Kind = 'cabrillo' | 'adif' | 'score' | 'text' | 'textband' | 'edi' | 'history' | 'adifall'
function Export() {
  const s = useS(x => x.set.station), eng = useS(x => x.eng), [k, setK] = useState<Kind>('cabrillo'), [b, setB] = useState(eng?.qsos.at(-1)?.band ?? '2m'), [o, setO] = useState<{ name: string; text: string } | null>(null), [fr, setFr] = useState(''), [st, setSt] = useState(''), [op, setOp] = useState('')
  const t0 = fr ? Date.parse(fr + 'Z') : 0
  useEffect(() => { rpc.exportText(k, b, k === 'adif' ? { from: t0 || undefined, station: st || undefined, op: op || undefined } : {}).then(setO).catch(fail) }, [k, b, t0, st, op])
  if (!eng) return <Box title="Export"><main><Void act="Open a log" run={() => dlg('logs')}>Open a log first.</Void></main></Box>
  const miss = [!s.call && 'call', !s.name && 'name', !s.email && 'email', !s.address && 'address', !eng.info.exS && 'sent exchange'].filter(Boolean), bs = [...new Set(eng.qsos.map(q => q.band))]
  return <Box title="Export" cls="wide" foot={<><button className="b" onClick={() => { if (o) { copy(o.text); toast('Copied') } }}>Copy</button><button className="b main" disabled={!o} onClick={() => { if (o) { save(o.name, o.text); dlg(null); toast(`Saved ${o.name}`) } }}>Save {o?.name}</button></>}><main>
    <Seg v={k} o={[['cabrillo', 'Cabrillo'], ['adif', 'ADIF'], ['edi', 'EDI'], ['score', 'Summary'], ['text', 'Text'], ['textband', 'Text by band'], ['history', 'Call history'], ['adifall', 'ADIF, all logs']]} set={setK} />
    {k === 'cabrillo' && <p className="dim">This is the file contest sponsors ask for.</p>}{k === 'cabrillo' && miss.length > 0 && <p className="row"><span>Missing: {miss.join(', ')}.</span><button className="b sm" onClick={() => dlg('settings', 'station')}>Fill in</button></p>}{k === 'edi' && <Fld l="Band"><select value={b} onChange={e => setB(e.target.value)}>{bs.map(x => <option key={x}>{x}</option>)}</select></Fld>}
    {k === 'adif' && <div className="form"><Fld l="Only from, UTC"><input type="datetime-local" value={fr} onChange={e => setFr(e.target.value)} /></Fld><Fld l="Only station"><select value={st} onChange={e => setSt(e.target.value)}><option value="">All</option>{[...new Set(eng.qsos.map(q => q.station))].filter(Boolean).map(x => <option key={x}>{x}</option>)}</select></Fld><Fld l="Only operator"><select value={op} onChange={e => setOp(e.target.value)}><option value="">All</option>{[...new Set(eng.qsos.map(q => q.op))].filter(Boolean).map(x => <option key={x}>{x}</option>)}</select></Fld></div>}
    <textarea readOnly className="sel" rows={17} style={{ fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 12, whiteSpace: 'pre' }} value={o ? o.text.slice(0, 60000) : ''} aria-label="Preview" /></main></Box>
}

export async function take(f: File) {
  const n = f.name.toLowerCase(), ok = (t: string) => toast(t), t = () => f.text()
  try {
    if (/\.(s3db|sdb|db)$/.test(n)) { const r = await rpc.importDb(await b64(await f.arrayBuffer())); ok(r.length ? `Brought in ${r.map(x => `${x.name} (${x.n})`).slice(0, 4).join(', ')}${r.length > 4 ? ` and ${r.length - 4} more` : ''}` : 'No contests in that file'); if (r.length) dlg('logs'); return }
    if (/\.(adi|adif)$/.test(n)) { if (!get().info) return toast('Open or start the log it should go into first', 'warn'); const r = await rpc.importAdif(await t()); ok(`${r.added} added, ${r.dup} already there${r.bad ? `, ${r.bad} could not be read` : ''}`); return }
    if (/\.udc$/.test(n)) { const r = await rpc.importUdc(await t()); toast(`${r.name} is in your contest list${r.needsSec ? `. Now load ${r.needsSec}.sec too` : ''}`, r.needsSec ? 'warn' : 'info'); for (const x of r.notes.slice(0, 2)) toast(x, 'warn'); return }
    if (/\.sec$/.test(n)) { await rpc.importSec(f.name, await t()); ok('Section list loaded'); return }
    if (/\.mc$/.test(n)) { const m = parseMc(await t()), g: ModeGroup = /cw/i.test(f.name) ? 'CW' : /ssb|ph|voice/i.test(f.name) ? 'PH' : /rtty|psk|digi/i.test(f.name) ? 'DG' : grpAt(get().act); setCfg(s => { s.messages[g] = m }); ok(`${{ CW: 'CW', PH: 'Phone', DG: 'Digital' }[g]} messages loaded`); dlg('messages', g); return }
    if (/\.wav$/.test(n)) { await rpc.saveWav(`${L.opName()}/${f.name}`, await b64(await f.arrayBuffer())); au.forget(); ok(`${f.name} is ready to use in voice messages`); return }
    const x = await t()
    if (/\.scp$/.test(n)) { ok(`${n0(await rpc.loadScpText(x))} calls loaded`); return }
    if (/cty.*\.dat$/.test(n)) { ok(`Country file ${await rpc.loadCtyText(x)} is in`); return }
    if (/^START-OF-LOG/m.test(x)) return toast('Cabrillo files cannot be read back in. Use the ADIF or the .s3db database.', 'warn')
    const h = await rpc.importHistory(f.name.replace(/\.\w+$/, ''), x)
    toast(h.n ? `${n0(h.n)} calls loaded from ${f.name}` : `${f.name} is not a file HamDesk knows`, h.n ? 'info' : 'warn')
  } catch (e) { toast(`${f.name}: ${(e as Error).message}`, 'error') }
}
const IMP: [string, string, string][] = [['Logger database', '.s3db,.sdb', 'All contests and contacts from ham.s3db'], ['ADIF', '.adi,.adif', 'Goes into the log you have open'], ['Call history', '.txt,.csv', 'Fills exchanges in for you'], ['Contest file', '.udc', 'Adds a contest'], ['Section list', '.sec', 'Goes with a contest file'], ['Message file', '.mc', 'Your function keys'], ['Voice recording', '.wav', 'For voice messages'], ['Country or call list', '.dat,.scp', 'cty.dat or MASTER.SCP']]
function Import() { return <Box title="Import" cls="wide"><main><p>Pick what you have, or drop files anywhere on this window.</p><div className="choices">{IMP.map(([n, a, t]) => <button key={n} className="choice" onClick={async () => { const f = await pick(a); if (f) take(f) }}><b>{n}</b>{t}</button>)}</div><p className="dim">The database is usually called ham.s3db, in Documents, in your old logger's Databases folder.</p></main></Box> }
function Drop() {
  const [on, setOn] = useState(false)
  useEffect(() => { const file = (e: DragEvent) => e.dataTransfer?.types.includes('Files'); let t: ReturnType<typeof setTimeout>; const o = (e: DragEvent) => { if (file(e)) { e.preventDefault(); setOn(true); clearTimeout(t); t = setTimeout(() => setOn(false), 250) } }, d = async (e: DragEvent) => { if (!file(e)) return; e.preventDefault(); setOn(false); for (const f of [...(e.dataTransfer?.files ?? [])]) await take(f) }; window.addEventListener('dragover', o); window.addEventListener('drop', d); return () => { window.removeEventListener('dragover', o); window.removeEventListener('drop', d) } }, [])
  return on ? <div className="shade" style={{ pointerEvents: 'none', zIndex: 400 }}><h2 style={{ color: '#fff' }}>Drop to import</h2></div> : null
}

function Edit({ id }: { id: string }) {
  const eng = useS(s => s.eng), ids = eng?.qsos ?? [], [cid, setCid] = useState(id), q0 = eng?.byId.get(cid), [q, setQ] = useState<Qso | null>(q0 ? structuredClone(q0) : null)
  useEffect(() => { const x = eng?.byId.get(cid); setQ(x ? structuredClone(x) : null) }, [cid])
  if (!q || !eng) return null
  const at = ids.findIndex(x => x.id === cid), up = (p: Partial<Qso>) => setQ({ ...q, ...p }), fs = L.fields(), chg = JSON.stringify(q) !== JSON.stringify(q0)
  const sv = () => { const b = bandOf(q.rx); if (!isCall(q.call)) toast(`${q.call} does not look like a call, saved anyway`, 'warn'); saveIt({ ...q, band: b || q.band }) }, saveIt = (x: Qso) => { L.saveEdit(x) }
  const T = (l: string, v: string, set: (v: string) => void, first = false) => <Fld l={l}><input data-first={first || undefined} value={v} onChange={e => set(e.target.value.toUpperCase())} /></Fld>
  return <Box title={`Contact ${at + 1} of ${ids.length}`} foot={<><button className="b" disabled={at <= 0} onClick={() => { if (chg) sv(); setCid(ids[at - 1].id) }}>Earlier</button><button className="b" disabled={at >= ids.length - 1} onClick={() => { if (chg) sv(); setCid(ids[at + 1].id) }}>Later</button><span className="grow" /><button className="b bad" onClick={() => dlg('delete', cid)}>Delete</button><button className="b main" disabled={!chg} onClick={() => { sv(); dlg(null) }}>Save contact</button></>}>
    <main onKeyDown={e => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') { if (chg) sv(); dlg(null) } }}><div className="form">{T('Call', q.call, v => up({ call: v.trim() }), true)}{fs.map(f => <Fld key={f.k} l={f.label}><input value={q.x[f.k] ?? ''} onChange={e => up({ x: { ...q.x, [f.k]: e.target.value.toUpperCase() } })} /></Fld>)}{!eng.def.noRst && <>{T('Sent report', q.rstS, v => up({ rstS: v }))}{T('Received report', q.rstR, v => up({ rstR: v }))}</>}<Fld l="Sent number"><input value={q.nrS} onChange={e => up({ nrS: +e.target.value.replace(/\D/g, '') || 0 })} /></Fld><KHz l="Frequency, kHz" v={q.rx} set={v => up({ rx: v, ...(q.tx === q.rx ? { tx: v } : {}) })} /><KHz l="Transmit, kHz" v={q.tx} set={v => up({ tx: v })} />{T('Mode', q.mode, v => up({ mode: v }))}<Fld l="Time, UTC" w2><input type="datetime-local" step={1} value={new Date(q.ts).toISOString().slice(0, 19)} onChange={e => { const t = Date.parse(e.target.value + 'Z'); if (t) up({ ts: t }) }} /></Fld>{T('Operator', q.op, v => up({ op: v }))}{T('My location', q.myQth ?? '', v => up({ myQth: v || undefined }))}</div><Fld l="Note"><input value={q.note ?? ''} onChange={e => up({ note: e.target.value || undefined })} /></Fld><div className="chks"><Chk l="I was running" v={q.run} set={v => up({ run: v })} /><Chk l="Do not count this contact" v={!!q.xqso} set={v => up({ xqso: v || undefined })} /></div>{eng.warn(q).map(w => <p key={w} className="k-mult">{w}</p>)}</main></Box>
}
function KHz({ l, v, set }: { l: string; v: number; set: (v: number) => void }) { const [t, setT] = useState(khz(v)); useEffect(() => { if (Math.round(+t * 1000) !== v) setT(khz(v)) }, [v]); return <Fld l={l}><input value={t} onChange={e => { setT(e.target.value); const n = Math.round(parseFloat(e.target.value) * 1000); if (bandOf(n)) set(n) }} /></Fld> }
function PowerOff({ nr }: { nr: number }) { return <Box title="Turn the radio off?" foot={<><button data-first className="b" onClick={() => dlg(null)}>Keep it on</button><button className="b main" onClick={() => { dlg(null); rpc.power(nr, false).catch(fail) }}>Turn radio off</button></>}><main><p>You can turn it back on from here, as long as its power supply stays on.</p></main></Box> }
function Delete({ id }: { id: string }) { const q = get().eng?.byId.get(id); if (!q) return null; const go = () => { L.saveEdit({ ...q, deleted: true }); dlg(null); toast(`Deleted ${q.call}`, 'info', { label: 'Undo', run: () => { L.saveEdit({ ...q, deleted: undefined, upd: Date.now() + 10 }) } }) }; return <Box title={`Delete ${q.call}?`} foot={<><button className="b" onClick={() => dlg(null)}>Keep it</button><button data-first className="b main" onClick={go}>Delete contact</button></>}><main><p>{q.call} on {q.band} {q.mode} at {utc(q.ts)}, {Object.values(q.x).join(' ')}</p></main></Box> }
function Note({ id }: { id?: string }) { const q = id ? get().eng?.byId.get(id) : null, i = get().act; return <Ask title={q ? `Note on ${q.call}` : 'Note on this contact'} l="Note" v={q ? q.note ?? '' : get().en[i].note} btn="Save note" empty go={v => { if (q) L.saveEdit({ ...q, note: v || undefined }); else setEn(i, { note: v }) }} /> }

const MACROS: [string, string][] = [['*', 'My call'], ['!', 'His call'], ['#', 'Serial number'], ['{EXCH}', 'My exchange'], ['{CALL}', 'His call'], ['{NAME}', 'His name'], ['{PREVNR}', 'Last number sent'], ['{LASTCALL}', 'Last call logged'], ['{FREQ}', 'My frequency'], ['{OTHERFREQ}', 'Other radio frequency'], ['{GRID}', 'My grid'], ['{GRIDBEARING}', 'Heading to him'], ['{TIME2}', 'Time'], ['{VARYMSG1}', 'Random word, list 1'], ['{LOG}', 'Log it'], ['{WIPE}', 'Clear the line'], ['{RUN}', 'Go to Run'], ['{S&P}', 'Go to S&P'], ['{CLEARRIT}', 'Clear RIT'], ['{STACKANOTHER}', 'Stack this call'], ['{LOGTHENPOP}', 'Log, take next stacked'], ['{SPOTME}', 'Spot myself'], ['{TURNROTOR}', 'Turn the rotor'], ['{F2}', 'Another key'], ['{END}', 'Do the rest after sending'], ['{TX}', 'Start sending, digital'], ['{RX}', 'Stop sending, digital'], ['{CAT1ASC ...}', 'Command to radio 1'], ['{OPERATOR}', 'Operator, for voice folders']]
function Messages({ g }: { g?: ModeGroup }) {
  const s = useS(x => x.set), i = useS(x => x.act), [m, setM] = useState<ModeGroup>(g ?? grpAt(i)), [set, setSet] = useState<'run' | 'sp'>(get().en[i].run ? 'run' : 'sp'), op = L.opName(), own = s.perOpMessages
  const [d, setD] = useState<MsgSet>(() => structuredClone(L.msgSet(m))), rec = useS(x => x.recording), foc = useRef<HTMLInputElement | null>(null), dirty = JSON.stringify(d) !== JSON.stringify(L.msgSet(m))
  const keep = (x = d, mode = m) => setCfg(c => { if (own) { c.opMessages[op] = { ...(c.opMessages[op] ?? structuredClone(c.messages)), [mode]: x } } else c.messages[mode] = x })
  const sw = (v: ModeGroup) => { if (dirty) keep(); setM(v); setD(structuredClone(L.msgSet(v))) }
  const edit = (n: number, k: 'label' | 'text', v: string) => setD(x => { const y = structuredClone(x); y[set][n][k] = v; return y })
  const ins = (t: string) => { const el = foc.current; if (!el) return toast('Click in a message first'); const n = +el.dataset.n!, a = el.selectionStart ?? 0, z = el.selectionEnd ?? a, v = d[set][n].text; edit(n, 'text', v.slice(0, a) + t + v.slice(z)); requestAnimationFrame(() => { el.focus(); el.setSelectionRange(a + t.length, a + t.length) }) }
  const wavName = (t: string) => t.match(/[^\s,]+\.wav/i)?.[0].replace(/\{OPERATOR\}/gi, op).replace(/\{WAVDIR\}/gi, s.audio.wavDir || op)
  const record = async (n: number) => { try { if (rec) { const t = await au.recStop(); put({ recording: '' }); toast(`Saved, ${t.toFixed(1)} seconds`) } else { await au.recStart(wavName(d[set][n].text)!); put({ recording: `F${n + 1}` }) } } catch (e) { put({ recording: '' }); fail(e) } }
  const play = async (n: number) => { const f = wavName(d[set][n].text)!, b = (await au.wav(f)) ?? (await au.wav(f.replace(/^[^/]+\//, 'default/'))); if (!b) return toast('Nothing recorded there yet'); const a = new Audio('/wav/' + f.split('/').map(encodeURIComponent).join('/')); a.play().catch(fail) }
  return <Box title={own ? `Messages for ${op}` : 'Messages'} cls="wide" foot={<><button className="b" onClick={async () => { const f = await pick('.mc,.txt'); if (f) setD(parseMc(await f.text())) }}>Load .mc file</button><button className="b" onClick={() => save(`${m}.mc`, writeMc(d))}>Save .mc file</button><button className="b" onClick={() => setD(structuredClone(DEFAULTS[m]))}>Use the usual ones</button><span className="grow" /><button className="b main" onClick={() => { keep(); dlg(null); toast('Messages saved') }}>Save messages</button></>}><main>
    <div className="row wrap"><Seg v={m} o={[['CW', 'CW'], ['PH', 'Phone'], ['DG', 'Digital']]} set={sw} /><Seg v={set} o={[['run', 'Run'], ['sp', 'S&P']]} set={setSet} /><span className="grow" /><button className="b sm" onClick={() => setD(x => ({ ...x, [set === 'run' ? 'sp' : 'run']: structuredClone(x[set]) }))}>Copy these to {set === 'run' ? 'S&P' : 'Run'}</button></div>
    <div style={{ display: 'grid', gridTemplateColumns: m === 'PH' ? '34px 120px 1fr auto' : '34px 120px 1fr', gap: '5px 8px', alignItems: 'center' }}>{d[set].map((x, n) => <Fragment key={n}><span className="dim">F{n + 1}</span><input aria-label={`F${n + 1} name`} value={x.label} onChange={e => edit(n, 'label', e.target.value)} /><input aria-label={`F${n + 1} message`} data-n={n} value={x.text} onFocus={e => { foc.current = e.currentTarget }} onChange={e => edit(n, 'text', e.target.value)} />{m === 'PH' && <span className="row" style={{ gap: 4 }}>{wavName(x.text) ? <><button className={'b sm' + (rec === `F${n + 1}` ? ' on' : '')} onClick={() => record(n)}>{rec === `F${n + 1}` ? 'Stop' : 'Record'}</button><button className="b sm" onClick={() => play(n)}>Play</button></> : null}</span>}</Fragment>)}</div>
    <div><h3 style={{ marginBottom: 6 }}>Add to a message</h3><div className="row wrap" style={{ gap: 5 }}>{MACROS.map(([c, t]) => <button key={c} className="b sm" title={c} onMouseDown={e => e.preventDefault()} onClick={() => ins(c)}>{t}</button>)}</div></div></main></Box>
}

/** WAE style traffic: old contacts passed on, ten at most per station. */
function QtcBox() {
  const eng = useS(s => s.eng), i = useS(s => s.act), last = eng?.qsos.at(-1), [dir, setDir] = useState<'S' | 'R'>(() => (eng && eng.me.cont === 'EU' ? 'R' : 'S')), [call, setCall] = useState(get().en[i].call || last?.call || ''), [n, setN] = useState(10)
  const [rows, setRows] = useState(() => Array.from({ length: 10 }, () => ({ time: '', call: '', nr: '' }))), [ser, setSer] = useState('')
  const done = eng?.qtcs.filter(t => t.call === call).reduce((a, t) => a + t.items.length, 0) ?? 0, left = Math.max(0, 10 - done), nx = (eng?.qtcs.filter(t => t.dir === 'S').length ?? 0) + 1
  const ready = useMemo(() => { if (!eng) return []; const used = new Set(eng.qtcs.filter(t => t.dir === 'S').flatMap(t => t.items.map(x => x.time + x.call))); return eng.qsos.filter(q => q.call !== call && !q.xqso && !eng.scored.get(q.id)?.dupe).map(q => ({ time: utc(q.ts).replace(':', ''), call: q.call, nr: q.x.nr || '0' })).filter(x => !used.has(x.time + x.call)) }, [eng, call])
  if (!eng) return null
  const items = dir === 'S' ? ready.slice(0, Math.min(n, left)) : rows.filter(r => r.call), series = dir === 'S' ? `${nx}/${items.length}` : ser || `${(eng.qtcs.filter(t => t.dir === 'R').length ?? 0) + 1}/${items.length}`
  const sv = () => { const t: Qtc = { id: crypto.randomUUID(), log: get().info!.id, ts: Date.now(), dir, call, band: bandAt(i), mode: modeAt(i), freq: freq(i), series, items, op: L.opName(), upd: Date.now() }; rpc.putQtc(t).then(() => { toast(`${items.length} QTCs logged with ${call}`); dlg(null) }).catch(fail) }
  const line = (x: { time: string; call: string; nr: string }) => (grpAt(i) === 'DG' ? `${x.time}-${x.call}-${x.nr}` : `${x.time} ${x.call} ${x.nr}`)
  return <Box title="QTC traffic" cls="wide" foot={<><span className="dim grow" style={{ alignSelf: 'center' }}>{call ? `${done} of 10 used with ${call}` : ''}</span><button className="b main" disabled={!isCall(call) || !items.length} onClick={sv}>Log {items.length} QTCs</button></>}><main>
    <div className="row wrap"><Seg v={dir} o={[['S', 'Send'], ['R', 'Receive']]} set={setDir} /><Fld l="Station"><input data-first value={call} onChange={e => setCall(e.target.value.toUpperCase().trim())} /></Fld>{dir === 'S' ? <Fld l="How many"><select value={n} onChange={e => setN(+e.target.value)}>{[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(x => <option key={x}>{x}</option>)}</select></Fld> : <Fld l="Series"><input value={ser} placeholder="12/10" onChange={e => setSer(e.target.value)} /></Fld>}</div>
    {!eng.def.qtc && <p className="k-mult">This contest does not use QTCs. They will be saved but not scored.</p>}
    {dir === 'S' ? (items.length ? <><div className="row wrap"><button className="b" onClick={() => L.sendRaw(i, 'QRV')}>Ask if ready</button><button className="b" onClick={() => L.sendRaw(i, `QTC ${series}`)}>Send {series}</button><button className="b" onClick={() => L.sendRaw(i, items.map(line).join(grpAt(i) === 'DG' ? '\r\n' : ' = '))}>Send all</button><button className="b" onClick={() => L.stop()}>Stop</button></div><table><tbody>{items.map((x, k) => <tr key={k}><td>{k + 1}</td><td>{x.time}</td><td>{x.call}</td><td>{x.nr}</td><td className="num"><button className="b sm" onClick={() => L.sendRaw(i, line(x))}>Send</button></td></tr>)}</tbody></table></> : <Void>{left ? 'Nothing left to send. Each contact goes out once, and never back to the same station.' : `${call} already has all ten.`}</Void>)
      : <div style={{ display: 'grid', gridTemplateColumns: '30px 90px 160px 90px auto', gap: 5, alignItems: 'center' }}>{rows.map((r, k) => <Fragment key={k}><span className="dim">{k + 1}</span>{(['time', 'call', 'nr'] as const).map(f => <input key={f} aria-label={`${f} ${k + 1}`} placeholder={k ? '' : { time: '1234', call: 'K1ABC', nr: '14' }[f]} value={r[f]} onChange={e => { const v = e.target.value.toUpperCase().trim(); setRows(o => o.map((y, z) => (z === k ? { ...y, [f]: v } : y))) }} />)}<button className="b sm" onClick={() => L.sendRaw(i, `NR ${k + 1}?`)}>Ask again</button></Fragment>)}</div>}</main></Box>
}

function Goals() {
  const info = useS(s => s.info), eng = useS(s => s.eng), logs = useS(s => s.logs), h = eng?.def.hours ?? 24, [g, setG] = useState<number[]>(() => Array.from({ length: h }, (_, i) => info?.goals?.[i] ?? 0)), [all, setAll] = useState('')
  if (!info || !eng) return null
  const old = logs.filter(l => l.contest === info.contest && l.id !== info.id), day = Math.floor(info.start / 3600000)
  return <Box title="Hourly goals" cls="wide" foot={<><span className="dim grow" style={{ alignSelf: 'center' }}>{n0(g.reduce((a, b) => a + b, 0))} contacts in all</span><button className="b main" onClick={() => { rpc.updateLog({ goals: g }).then(() => dlg(null)).catch(fail) }}>Save goals</button></>}><main><div className="row wrap"><input aria-label="Total" placeholder="Total to aim for" value={all} onChange={e => setAll(e.target.value.replace(/\D/g, ''))} style={{ width: 140 }} /><button className="b" disabled={!all} onClick={() => setG(Array.from({ length: h }, () => Math.round(+all / h)))}>Spread evenly</button><button className="b" onClick={async () => { const f = await pick('.txt,.csv'); if (f) { const n = (await f.text()).split(/\r?\n/).map(x => x.split(/[,;\t]/).at(-1)!.trim()).filter(x => /^\d+$/.test(x)).map(Number); setG(Array.from({ length: h }, (_, i) => n[i] ?? 0)) } }}>Load a file</button><button className="b" onClick={() => save('goals.csv', g.map((v, i) => `${i + 1},${v}`).join('\n'))}>Save a file</button>{old.length > 0 && <span className="dim">You have {old.length} earlier {old.length === 1 ? 'log' : 'logs'} in this contest to compare with.</span>}</div><div className="mgrid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(92px,1fr))', gap: 8 }}>{g.map((v, i) => <Fld key={i} l={`${String((day + i) % 24).padStart(2, '0')} UTC`}><input value={v || ''} onChange={e => { const n = +e.target.value.replace(/\D/g, ''); setG(o => o.map((x, k) => (k === i ? n : x))) }} /></Fld>)}</div></main></Box>
}

function SkedBox({ a }: { a?: { call: string; band: string; mode: string } }) {
  const i = get().act, b = BANDS.find(x => x.id === a?.band), g = group(a?.mode ?? modeAt(i)), f0 = b ? (get().en[i].cqFreq[b.id] ?? (g === 'CW' ? b.lo + 25000 : b.dg + 50000)) : freq(i)
  const [c, setC] = useState(a?.call ?? get().en[i].call), [f, setF] = useState(khz(f0)), [m, setM] = useState('10'), [t, setT] = useState(''), [n, setN] = useState('')
  const go = () => { const hz = Math.round(parseFloat(f) * 1000), at = t ? (() => { const d = new Date(), x = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), +t.slice(0, 2), +t.slice(3, 5)); return x < Date.now() - 60000 ? x + 86400000 : x })() : Date.now() + (+m || 0) * 60000; if (!c || !bandOf(hz)) return toast('Needs a call and a frequency', 'warn'); const s: Sked = { id: crypto.randomUUID(), log: get().info?.id ?? '', ts: at, call: c, freq: hz, mode: bandOf(hz) === bandAt(i) ? modeAt(i) : modeFor(g, hz), comment: n, upd: Date.now() }; rpc.putSked(s).then(() => { dlg(null); toast(`Sked with ${c} at ${utc(at)}`) }).catch(fail) }
  return <Box title="Add a sked" foot={<button className="b main" onClick={go}>Add sked</button>}><main><div className="form"><Fld l="Call"><input data-first value={c} onChange={e => setC(e.target.value.toUpperCase())} /></Fld><Fld l="Frequency, kHz"><input value={f} onChange={e => setF(e.target.value)} /></Fld><Fld l="In how many minutes"><input value={m} disabled={!!t} onChange={e => setM(e.target.value)} /></Fld><Fld l="Or at, UTC"><input type="time" value={t} onChange={e => setT(e.target.value)} /></Fld></div><Fld l="Note"><input value={n} onChange={e => setN(e.target.value)} /></Fld></main></Box>
}
function SkedWatch() {
  const sk = useS(s => s.skeds), t = useS(s => Math.floor(s.tick / 5)), log = useS(s => s.info?.id), said = useRef(new Map<string, number>()), i = useS(s => s.act)
  useEffect(() => { const now = Date.now(); for (const s of sk) { if (s.done || s.log !== log || s.ts - now > 60000 || s.ts < now - 1800000 || (said.current.get(s.id) ?? 0) > now) continue; said.current.set(s.id, now + 120000); toast(`Sked with ${s.call} on ${khz(s.freq)} at ${utc(s.ts)}`, 'warn', { label: 'Go there', run: () => { goSked(i, s); rpc.putSked({ ...s, done: true, upd: Date.now() }) } }) } }, [t, sk, log])
  return null
}
function Pass() {
  const p = useS(s => s.peers), i = get().act, c = get().en[i].call
  return <Box title={c ? `Pass ${c} to` : 'Pass this frequency to'}><main>{!p.length ? <Void act="Link computers" run={() => dlg('settings', 'team')}>No other stations are linked.</Void> : <div className="choices">{p.map(x => <button key={x.id} className="choice" onClick={() => { rpc.passTo(x.id, freq(i), modeAt(i), c, get().en[i].x).then(() => { toast(`Passed to ${x.name}`); dlg(null) }).catch(fail) }}><b>{x.name}</b>{x.freq ? khz(x.freq) : ''} {x.run ? 'Run' : 'S&P'}</button>)}</div>}</main></Box>
}
/** Calls whose history or earlier contacts hold a piece of text. */
function Find() {
  const [t, setT] = useState(''), i = get().act
  const l = useMemo(() => (t.length < 2 ? [] : [...new Set([...L.lookupBy(t), ...(get().eng?.qsos ?? []).filter(q => q.call.includes(t) || Object.values(q.x).some(v => v.includes(t))).map(q => q.call)])].slice(0, 120)), [t])
  return <Box title="Search call history"><main><Fld l="Name, grid, section or part of a call"><input data-first value={t} onChange={e => setT(e.target.value.toUpperCase())} /></Fld><div className="calls" style={{ maxHeight: 320, overflow: 'auto' }}>{l.map(c => <button key={c} onClick={() => { dlg(null); L.typeCall(i, c); setTimeout(() => L.focus(i, 'call'), 50) }}>{c}</button>)}</div>{t.length > 1 && !l.length && <p className="dim">Nothing found for {t}.</p>}</main></Box>
}
function Shift() {
  const [m, setM] = useState('0'), [s, setS] = useState('0'), ms = ((+m || 0) * 60 + (+s || 0)) * 1000, l = get().eng?.qsos ?? []
  const go = () => { const now = Date.now(); rpc.putQsos(l.map(q => ({ ...q, ts: q.ts + ms, upd: Math.max(now, q.upd + 1) }))).then(() => { dlg(null); toast(`Moved ${l.length} contacts`) }).catch(fail) }
  return <Box title="Change the time of the whole log" foot={<button className="b main" disabled={!ms || !l.length} onClick={go}>Move all contacts</button>}><main><p>For when the computer clock was wrong. Use a minus sign to move back.</p><div className="form"><Fld l="Minutes"><input data-first value={m} onChange={e => setM(e.target.value.replace(/[^\d-]/g, ''))} /></Fld><Fld l="Seconds"><input value={s} onChange={e => setS(e.target.value.replace(/[^\d-]/g, ''))} /></Fld></div>{l[0] && <p className="dim">The first contact goes from {utc(l[0].ts, true)} to {utc(l[0].ts + ms, true)}.</p>}</main></Box>
}
function Gaps() {
  const eng = get().eng, info = get().info, [min, setMin] = useState(eng?.def.offTime ? 60 : 30)
  if (!eng || !info) return null
  const g = times(eng.qsos, info.start, eng.qsos.at(-1)?.ts ?? info.start, min).gaps, n = eng.qsos.filter(q => q.note), d = (x: number) => { const m = Math.round(x / 60000); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}` }
  return <Box title="Time off and notes" cls="wide"><main><label className="row">Count a break of at least<select value={min} onChange={e => setMin(+e.target.value)}>{[10, 15, 30, 60, 120].map(x => <option key={x} value={x}>{x} minutes</option>)}</select></label>{g.length ? <table><thead><tr><th>From</th><th>To</th><th className="num">Off</th></tr></thead><tbody>{g.map(x => <tr key={x.from}><td>{new Date(x.from).toISOString().slice(5, 16).replace('T', ' ')}</td><td>{new Date(x.to).toISOString().slice(5, 16).replace('T', ' ')}</td><td className="num">{d(x.to - x.from)}</td></tr>)}</tbody><tfoot><tr><td>Total</td><td /><td className="num">{d(g.reduce((a, x) => a + x.to - x.from, 0))}</td></tr></tfoot></table> : <p className="dim">No breaks that long.</p>}<h3>Contacts with a note</h3>{n.length ? <table><tbody>{n.map(q => <tr key={q.id} className="click" onClick={() => dlg('edit', q.id)}><td>{utc(q.ts)}</td><td>{q.call}</td><td>{q.band}</td><td>{q.note}</td></tr>)}</tbody></table> : <p className="dim">None yet. Ctrl N adds one.</p>}</main></Box>
}
/** One change for many contacts. */
const BULK: Record<string, [string, string]> = { op: ['Change operator', 'Operator call'], mode: ['Change mode', 'Mode'], station: ['Change station name', 'Station'], freq: ['Change frequency', 'kHz'] }
function Bulk({ a }: { a: { ids: string[]; what: string } }) {
  const [t, l] = BULK[a.what], q0 = get().eng?.byId.get(a.ids[0])
  return <Ask title={`${t} on ${a.ids.length} ${a.ids.length === 1 ? 'contact' : 'contacts'}`} l={l} v={q0 ? (a.what === 'op' ? q0.op : a.what === 'mode' ? q0.mode : a.what === 'station' ? q0.station : khz(q0.rx)) : ''} btn={t} up={a.what !== 'station'} go={v => {
    const f = Math.round(parseFloat(v) * 1000), now = Date.now()
    if (a.what === 'freq' && !bandOf(f)) return toast('That is not on a ham band', 'warn')
    const ch = a.what === 'freq' ? { rx: f, tx: f, band: bandOf(f) } : a.what === 'op' ? { op: v } : a.what === 'mode' ? { mode: v } : { station: v }
    rpc.putQsos(a.ids.map(id => get().eng!.byId.get(id)!).filter(Boolean).map(q => ({ ...q, ...ch, upd: Math.max(now, q.upd + 1) }))).then(() => toast('Changed')).catch(fail)
  }} />
}
function SpotLog({ a }: { a: { call: string; mine?: boolean } }) {
  const [l, setL] = useState<Awaited<ReturnType<typeof rpc.spotHistory>>>([])
  useEffect(() => { rpc.spotHistory(a.call, a.mine).then(setL).catch(fail) }, [])
  return <Box title={a.mine ? 'Spots you sent' : `Spots of ${a.call}`} cls="wide"><main>{l.length ? <table><thead><tr><th>UTC</th><th className="num">kHz</th><th>Call</th><th>By</th><th>Comment</th></tr></thead><tbody>{l.map((x, k) => <tr key={k}><td>{utc(x.ts)}</td><td className="num">{khz(x.freq)}</td><td>{x.call}</td><td>{x.by}</td><td>{x.comment}</td></tr>)}</tbody></table> : <p className="dim">None since HamDesk was started.</p>}</main></Box>
}
function Expected() {
  const id = get().info?.contest ?? '', [t, setT] = useState((get().set.expected[id] ?? []).join(' ')), save2 = () => { setCfg(s => { s.expected[id] = t.toUpperCase().split(/[\s,]+/).filter(Boolean) }); dlg(null) }
  return <Box title="Mults you expect" foot={<button className="b main" onClick={save2}>Save list</button>}><main><p>The Multipliers panel can show only these and the ones you have worked. Prefixes, zones or sections, with spaces between.</p><textarea data-first rows={8} value={t} onChange={e => setT(e.target.value)} /><div className="row"><button className="b" onClick={() => { const s = get(), m = s.eng?.def.mults[0]; if (s.eng && m) setT([...new Set([...s.eng.worked[0]].map(k => k.slice(k.indexOf('|') + 1)))].join(' ')) }}>Fill from this log</button><button className="b" onClick={async () => { const f = await pick('.txt,.csv'); if (f) setT((await f.text()).split(/\r?\n/).map(x => x.split(/[,;\t ]/)[0]).filter(Boolean).join(' ')) }}>Load a text file</button></div></main></Box>
}

function Shortcuts() { const gs = [...new Set(actions.map(a => a.group))].filter(g => g !== 'Voice'); return <Box title="Keyboard shortcuts" cls="wide" foot={<button className="b main" onClick={() => dlg('settings', 'keys')}>Change them</button>}><main><p>In the call box you can also type a frequency, a mode like SSB or RTTY, +5 to move up 5 kHz, or WIPELOG, OPON, ROVERQTH.</p><div style={{ columns: '280px 3', columnGap: 26 }}>{gs.map(g => <section key={g} style={{ breakInside: 'avoid-column', marginBottom: 14 }}><h3>{g}</h3>{actions.filter(a => a.group === g && keysOf(a).length && !/^[sc]f\d+$/.test(a.id)).map(a => <div key={a.id} className="row" style={{ breakInside: 'avoid', padding: '1px 0' }}><span className="grow">{a.label}</span><kbd>{pretty(keysOf(a)[0])}</kbd></div>)}</section>)}</div></main></Box> }
