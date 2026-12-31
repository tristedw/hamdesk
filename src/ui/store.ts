import type { StartTimes } from '../core/start.ts'
import type { UpdateState } from '../core/update.ts'
import type { FarState, HostState, PaddleState } from '../core/station.ts'
import { create } from 'zustand'
import { connect, on, rpc } from './rpc.ts'
import type { Boot, Events } from '../core/api.ts'
import type { LogInfo, ModeGroup, Qso, RadioState, Sked } from '../core/types.ts'
import { shownMode } from '../core/types.ts'
import type { Settings } from '../core/settings.ts'
import type { StoredSpot, NodeState } from '../server/cluster.ts'
import type { PeerInfo } from '../server/net.ts'
import type { Wwv } from '../core/spots.ts'
import type { RotorLine, RotorState } from '../core/rotor.ts'
import type { WsMsg, RawDecode } from '../core/wsjt.ts'
import type { Meter, PanelState, SeekState } from '../core/control.ts'
import { LogEngine } from '../core/engine.ts'
import { Cty } from '../core/cty.ts'
import { CallIndex, parseScp } from '../core/call.ts'
import { contestById, CONTESTS } from '../core/contests.ts'
import { parseUdc } from '../core/udc.ts'
import { defaults } from '../core/settings.ts'
import { DEFAULTS } from '../core/messages.ts'
import { bandOf, group, modeFor, planMode } from '../core/bands.ts'
import type { ContestDef } from '../core/contest.ts'

export interface Entry {
  call: string; x: Record<string, string>; rstS: string; rstR: string; nr: number; nrBand: string; claimed: boolean
  run: boolean; focus: string; exchSent: boolean; mySent: boolean; sentCall: string; note: string; stack: string[]; f0: number; cqFreq: Record<string, number>; man: string[]
}
export const blank = (run = true): Entry => ({ call: '', x: {}, rstS: '', rstR: '', nr: 0, nrBand: '', claimed: false, run, focus: 'call', exchSent: false, mySent: false, sentCall: '', note: '', stack: [], f0: 0, cqFreq: {}, man: [] })
export interface Toast { id: number; level: 'info' | 'warn' | 'error'; text: string; act?: { label: string; run: () => void } }
export interface Decode extends RawDecode { id: string; nr: number; at: number; key: string }
export interface WsState { id: string; nr: number; freq: number; mode: string; dxCall: string; txEnabled: boolean; tx: boolean; at: number; txDf: number; rxDf: number }

export interface S {
  ready: boolean; up: boolean; version: string; platform: string; me: string; dir: string
  set: Settings; logs: LogInfo[]; counts: Record<string, number>; info: LogInfo | null; eng: LogEngine | null; rev: number
  spots: Map<string, StoredSpot>; spotRev: number; radios: RadioState[]; peers: PeerInfo[]; skeds: Sked[]; nodes: NodeState[]
  hist: { src: string; n: number }[]; udcs: Boot['udcs']; scp: number; ctyVer: string; worked: number; wwv: Wwv | null
  lines: { id: string; name: string; text: string; n: number }[]; talk: { from: string; text: string; ts: number }[]
  en: [Entry, Entry]; act: 0 | 1; wpm: [number, number]; tx: { nr: number; text: string }; sending: { i: number; key: number } | null
  cqRepeat: boolean; dueling: boolean; stereo: boolean; hold: boolean
  toasts: Toast[]; dlg: { k: string; a?: unknown } | null; decodes: Decode[]; ws: Record<string, WsState>
  digi: [string, string]; digiUp: boolean; lastScore: Events['score'] | null; rotor: Record<string, number>; rotors: Record<string, RotorState>; rotorLog: Record<string, RotorLine[]>; tick: number; recording: string; pass: { freq: number }; lastQso: Qso | null; tuneOn: boolean
  /** the contact being changed right in the entry line */
  qe: { id: string; i: number } | null; hush: Record<number, boolean>
  panels: PanelState[]; meter: Record<number, Meter>; seek: Record<number, SeekView>
  start: StartTimes | null; update: UpdateState; host: HostState; far: FarState; paddle: PaddleState; padText: string
}
/** pts: what the meter said at each frequency. pass: places not to stop at. */
export interface SeekView extends Omit<SeekState, 'pts'> { pts: Map<number, number>; pass: number[]; hits: number[] }

export const cty = { c: new Cty() }
export const scpIx = new CallIndex()
export const logIx = new CallIndex()
export const histMap = new Map<string, Record<string, string>>()

export const useS = create<S>(() => ({
  ready: false, up: false, version: '', platform: '', me: '', dir: '', set: defaults(DEFAULTS), logs: [], counts: {}, info: null, eng: null, rev: 0,
  spots: new Map(), spotRev: 0, radios: [], peers: [], skeds: [], nodes: [], hist: [], udcs: [], scp: 0, ctyVer: '', worked: 0, wwv: null, lines: [], talk: [],
  en: [blank(), blank(false)], act: 0, wpm: [28, 28], tx: { nr: 0, text: '' }, sending: null, cqRepeat: false, dueling: false, stereo: false, hold: false,
  toasts: [], dlg: null, decodes: [], ws: {}, digi: ['', ''], digiUp: false, lastScore: null, rotor: {}, rotors: {}, rotorLog: {}, tick: 0, recording: '', pass: { freq: 0 }, lastQso: null, tuneOn: false, qe: null, hush: {}, start: null, update: { s: 'off' }, host: { on: false, up: false, guest: '', since: 0 }, far: { s: 'off' }, paddle: { s: 'off', v: {}, fw: 0, wait: 0, takes: false }, padText: '', panels: [], meter: {}, seek: {},
}))
export const get = useS.getState
export const put = useS.setState

let tid = 1
export function toast(text: string, level: Toast['level'] = 'info', act?: Toast['act']) {
  const old = get().toasts.find(t => t.text === text)
  if (old) return
  if (/Ask for control first/.test(text)) act ??= { label: 'Ask for control', run: () => { rpc.farTurn({ do: 'ask' }).catch(fail) } }
  const id = tid++
  put(s => ({ toasts: [...s.toasts.slice(-3), { id, text, level, act }] }))
  setTimeout(() => drop(id), level === 'error' ? 9000 : act ? 8000 : 4500)
}
export const drop = (id: number) => put(s => ({ toasts: s.toasts.filter(t => t.id !== id) }))
export const fail = (e: unknown) => toast((e as Error).message ?? String(e), 'error')
export const dlg = (k: string | null, a?: unknown) => put({ dlg: k ? { k, a } : null })
export const setEn = (i: number, p: Partial<Entry>) => put(s => { const en = [...s.en] as [Entry, Entry]; en[i] = { ...en[i], ...p }; return { en } })

/** Change settings with a function that edits a copy. */
export function setCfg(f: (s: Settings) => void) {
  const n = structuredClone(get().set)
  f(n); put({ set: n }); saving++
  return rpc.setSettings(n).catch(fail).finally(() => { if (!--saving && held) { const v = held; held = undefined; gotCfg(v) } })
}
// What comes back while saving can be older than what is here. Taking it would undo the newest change, so it waits for the last save.
let saving = 0, held: Settings | undefined
function gotCfg(v: Settings) {
  const o = get().set
  put(s => ({ set: v, rotor: Object.fromEntries(Object.entries(s.rotor).filter(([id]) => v.rotors.some(r => r.id === id))) }))
  if (JSON.stringify(o.station) !== JSON.stringify(v.station)) rebuild()
}

export function defOf(id: string): ContestDef {
  const u = get().udcs.find(x => x.id === id)
  if (u) return parseUdc(u.txt, u.secs).def
  return contestById(id) ?? contestById('DX')!
}
export const allContests = () => [...get().udcs.map(u => parseUdc(u.txt, u.secs).def), ...CONTESTS]

function openCur(cur: Boot['cur']) {
  if (!cur) { put(s => ({ info: null, eng: null, rev: s.rev + 1 })); return }
  const eng = new LogEngine(defOf(cur.info.contest), cur.info, get().set.station, cty.c)
  eng.load(cur.qsos, cur.qtcs)
  logIx.load(eng.qsos.map(q => q.call))
  const old = get().info
  put(s => ({ info: cur.info, eng, rev: s.rev + 1, lastQso: eng.qsos.at(-1) ?? null }))
  if (old?.id !== cur.info.id) put(s => ({ qe: null, en: [{ ...blank(s.en[0].run) }, { ...blank(s.en[1].run) }] }))
  if (old?.callHistory !== cur.info.callHistory || !histMap.size) loadHist(cur.info.callHistory)
}
export async function loadHist(src = get().info?.callHistory) { histMap.clear(); if (src) for (const r of await rpc.getHistory(src)) histMap.set(r.call, r.f); put(s => ({ rev: s.rev + 1 })) }

/** Once the screen is drawn, ask how long the start took. */
const painted = () => { if (!get().start) requestAnimationFrame(() => setTimeout(() => { rpc.started().then(start => put({ start })).catch(() => {}) }, 0)) }

/** Rebuild scoring after station, country file or contest changes. */
export function rebuild() { const s = get(); if (s.eng && s.info) { const e = new LogEngine(defOf(s.info.contest), s.info, s.set.station, cty.c); e.load([...s.eng.byId.values()], s.eng.qtcs); put({ eng: e, rev: s.rev + 1 }) } }

export async function loadCty() {
  const [t, a] = await Promise.all([fetch('/d/cty').then(r => r.text()), fetch('/d/ctyadd').then(r => r.json())])
  cty.c = t.startsWith('{') ? Cty.fromJson(JSON.parse(t)) : Cty.fromDat(t)
  for (const [c, p] of Object.entries(a as Record<string, string>)) cty.c.addCall(p, c)
  put({ ctyVer: cty.c.version })
}
const loadScp = async () => { scpIx.load(parseScp(await fetch('/d/scp').then(r => r.text()))) }

/** whole degrees, for the rotors that are answering */
const headings = (l: RotorState[]) => Object.fromEntries(l.filter(r => r.online && r.az >= 0).map(r => [r.id, Math.round(r.az) % 360]))
function boot(b: Boot) {
  put(s => ({ ready: true, version: b.version, platform: b.platform, me: b.me, dir: b.dir, set: b.settings, logs: b.logs, counts: b.counts, spots: new Map(b.spots.map(x => [x.id, x])), spotRev: s.spotRev + 1, radios: b.radios, peers: b.peers, skeds: b.skeds, nodes: b.nodes, hist: b.hist, udcs: b.udcs, scp: b.scp, worked: b.worked, wwv: b.wwv, update: b.update, panels: b.panels, host: b.host, far: b.far, paddle: b.paddle, rotor: headings(b.rotors), rotors: Object.fromEntries(b.rotors.map(r => [r.id, r])), rotorLog: b.rotorLog, wpm: s.ready ? s.wpm : [b.settings.cw.wpm, b.settings.cw.wpm] }))
  openCur(b.cur)
}

export function applyQso(q: Qso) {
  const s = get()
  if (!s.eng || q.log !== s.info?.id) return
  const old = s.eng.byId.get(q.id)
  if (old && old.upd >= q.upd && !q.deleted) return
  s.eng.put(q)
  if (!q.deleted) logIx.add(q.call)
  put(x => ({ rev: x.rev + 1, lastQso: s.eng!.qsos.at(-1) ?? null }))
}

export function start() {
  on('boot', boot)
  on('settings', v => { if (saving) held = v; else gotCfg(v) })
  on('logs', v => put(v))
  on('cur', openCur)
  on('info', i => { const o = get().info; put({ info: i }); if (o && get().eng) { get().eng!.info = i; rebuild(); if (o.callHistory !== i.callHistory) loadHist(i.callHistory) } })
  on('qso', applyQso)
  on('qtc', t => { get().eng?.putQtc(t); put(s => ({ rev: s.rev + 1 })) })
  on('spots', v => put(s => { const m = new Map(s.spots); for (const d of v.del) m.delete(d); for (const a of v.add) m.set(a.id, a); return { spots: m, spotRev: s.spotRev + 1 } }))
  on('radio', r => { const h = hold[r.nr]; if (h && r.connected) { h.real = r; r = { ...r, [h.k]: h.hz } } else if (h) { clearTimeout(h.t); hold[r.nr] = undefined } setRadio(r) })
  on('line', l => put(s => ({ lines: [...s.lines.slice(-600), { ...l, n: (s.lines.at(-1)?.n ?? 0) + 1 }] })))
  on('node', n => put(s => ({ nodes: [...s.nodes.filter(x => x.id !== n.id), n].filter(x => s.set.clusters.some(c => c.id === x.id && c.on) || x.id === n.id) })))
  on('peers', peers => put({ peers }))
  on('talk', t => { put(s => ({ talk: [...s.talk.slice(-300), t] })); if (!t.mine) hooks.talk(t) })
  on('skeds', skeds => put({ skeds }))
  on('wwv', wwv => put({ wwv }))
  on('panel', p => put(s => { const panels = [...s.panels]; panels[p.nr - 1] = p; return { panels } }))
  on('meter', m => put(s => ({ meter: { ...s.meter, [m.nr]: m } })))
  on('seek', x => put(s => {
    const o = s.seek[x.nr], same = o && o.lo === x.lo && o.hi === x.hi && !(x.fresh && x.sweep), pts = same ? new Map(o.pts) : new Map<number, number>()
    for (const [f, d] of x.pts) pts.set(f, d)
    return { seek: { ...s.seek, [x.nr]: { ...x, pts, pass: o?.pass ?? [], hits: x.found ? [...(same ? o.hits : []).filter(h => Math.abs(h - x.found!) > 200), x.found].slice(-40) : same ? o.hits : [], found: x.found ?? (x.on && !x.pts.length ? undefined : o?.found) } } }
  }))
  on('host', host => put({ host })); on('far', far => put({ far })); on('paddle', paddle => put({ paddle })); on('padText', c => put(s => ({ padText: (s.padText + c).replace(/ +/g, ' ').slice(-60) })))
  on('update', update => put({ update }))
  on('tx', t => put({ tx: { nr: t.on ? t.nr : 0, text: t.text } }))
  on('alert', a => toast(a.text, a.level))
  on('wpm', w => put(s => { const wpm = [...s.wpm] as [number, number]; wpm[w.nr - 1] = w.wpm; return { wpm } }))
  on('hist', hist => { put({ hist }); loadHist() })
  on('udcs', udcs => { put({ udcs }); rebuild() })
  on('data', async d => { if (d.scp !== undefined) { put({ scp: d.scp }); await loadScp() } if (d.cty) { await loadCty(); rebuild() } })
  on('score', lastScore => put({ lastScore }))
  on('rotor', r => put(s => { const az = headings([r]), was = s.rotor[r.id]; return { rotors: { ...s.rotors, [r.id]: r }, ...(was === az[r.id] ? {} : { rotor: { ...Object.fromEntries(Object.entries(s.rotor).filter(([id]) => id !== r.id)), ...az } }) } }))
  on('rotorLog', ({ id, line }) => put(s => ({ rotorLog: { ...s.rotorLog, [id]: [...(s.rotorLog[id] ?? []).slice(-59), line] } })))
  on('ws', ({ nr, m }) => wsjt(nr, m))
  on('digi', d => { if (d.up !== undefined) put({ digiUp: d.up }); if (d.rx) addRx(d.nr - 1, d.rx) })
  on('pass', p => hooks.pass(p)); on('stack', p => hooks.stack(p)); on('foot', p => hooks.foot(p.down)); on('hush', () => hooks.hush()); on('tune', t => hooks.tune(t))
  connect(async up => { put({ up }); if (up) { try { await loadCty(); await loadScp(); boot(await rpc.boot()); painted() } catch (e) { fail(e) } } })
  setInterval(() => put(s => ({ tick: s.tick + 1 })), 1000)
}
export const addRx = (i: number, t: string) => put(s => { const digi = [...s.digi] as [string, string]; digi[i] = (digi[i] + t).slice(-6000); return { digi } })
export const hooks = {
  radio: (_r: RadioState, _o?: RadioState) => {}, talk: (_t: Events['talk']) => {}, pass: (_p: Events['pass']) => {}, stack: (_p: Events['stack']) => {}, foot: (_d: boolean) => {}, hush: () => {}, tune: (_t: Events['tune']) => {},
}

let dk = 0
function wsjt(nr: number, m: WsMsg) {
  if (m.t === 'status') { put(s => ({ ws: { ...s.ws, [m.id]: { id: m.id, nr, freq: m.freq, mode: m.mode, dxCall: m.dxCall, txEnabled: m.txEnabled, tx: m.tx, at: Date.now(), txDf: m.txDf, rxDf: m.rxDf } } })) }
  else if (m.t === 'decode' && m.raw) { const d: Decode = { ...m.raw, id: m.id, nr, at: Date.now(), key: String(dk++) }; put(s => ({ decodes: [...s.decodes.slice(-400), d] })) }
  else if (m.t === 'clear') put(s => ({ decodes: s.decodes.filter(d => d.id !== m.id) }))
  else if (m.t === 'close') put(s => { const ws = { ...s.ws }; delete ws[m.id]; return { ws } })
}

// ---- where each entry line is listening
export const two = (s = get()) => s.set.so !== 'SO1V'
export const radioNr = (i: number, s = get()) => (s.set.so === 'SO2R' ? i + 1 : 1)
const none: RadioState = { nr: 1, name: '', connected: false, freqA: 14025000, freqB: 14025000, vfo: 'A', split: false, mode: 'CW', ptt: false, rit: 0, ritOn: false, narrow: false }
function setRadio(r: RadioState) { const o = get().radios[r.nr - 1]; put(s => { const radios = [...s.radios]; radios[r.nr - 1] = r; return { radios } }); hooks.radio(r, o) }
/** While someone turns the knob the screen is ahead of the radio, so what the radio says waits here. */
interface Hold { k: 'freqA' | 'freqB'; hz: number; real?: RadioState; t?: ReturnType<typeof setTimeout> }
export const hold: Record<number, Hold | undefined> = {}
export function ahead(nr: number, k: Hold['k'], hz: number) {
  const h = (hold[nr] ??= { k, hz }), r = get().radios[nr - 1]
  h.k = k; h.hz = hz; clearTimeout(h.t); h.t = undefined
  if (r && r[k] !== hz) setRadio({ ...r, [k]: hz })
}
/** Back to showing what the radio says, now or a bit later. */
export function settle(nr: number, ms = 0) {
  const h = hold[nr]
  if (!h) return
  clearTimeout(h.t)
  if (ms) { h.t = setTimeout(() => settle(nr), ms); return }
  hold[nr] = undefined
  if (h.real) setRadio(h.real)
}
export const radio = (i: number, s = get()) => s.radios[radioNr(i, s) - 1] ?? none
export const vfoOf = (i: number, s = get()): 'A' | 'B' => (s.set.so === 'SO2V' ? (i ? 'B' : 'A') : radio(i, s).vfo)
export const freq = (i: number, s = get()) => { const r = radio(i, s); return vfoOf(i, s) === 'A' ? r.freqA : r.freqB }
export const txFreq = (i: number, s = get()) => { const r = radio(i, s); return r.split ? (vfoOf(i, s) === 'A' ? r.freqB : r.freqA) : freq(i, s) }
export const bandAt = (i: number, s = get()) => bandOf(freq(i, s)) || '20m'
export const modeAt = (i: number, s = get()): string => {
  const m = shownMode(radio(i, s)), f = freq(i, s), def = s.eng?.def
  if (s.set.tune.modeFrom === 'always') return s.set.tune.always
  if (s.set.tune.modeFrom === 'plan') return modeFor(planMode(f, s.set.plan), f)
  if (s.set.tune.modeFrom === 'contest' && def?.modes.length === 1) return modeFor(def.modes[0], f, def.digi)
  return m || modeFor(planMode(f, s.set.plan), f)
}
export const grpAt = (i: number, s = get()): ModeGroup => group(modeAt(i, s))
