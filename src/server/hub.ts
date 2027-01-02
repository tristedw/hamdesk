import type { Updater } from './update.ts'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import zlib from 'node:zlib'
import { randomBytes, randomUUID } from 'node:crypto'
import { spawn, execFile } from 'node:child_process'
import dgram from 'node:dgram'
import { DatabaseSync } from 'node:sqlite'
import type { Boot, Events } from '../core/api.ts'
import type { CallHist, LogInfo, Qso, Qtc, RadioState, Sked, Spot } from '../core/types.ts'
import { shownMode } from '../core/types.ts'
import { DEFAULTS } from '../core/messages.ts'
import { defaults, merge, RIGS, TALK_KEYS, type RigCfg, type Settings } from '../core/settings.ts'
import { Cty, type BigCty } from '../core/cty.ts'
import { LogEngine } from '../core/engine.ts'
import { contestById } from '../core/contests.ts'
import { fieldsFor, side, type ContestDef } from '../core/contest.ts'
import { parseUdc } from '../core/udc.ts'
import { parseSec, LISTS } from '../core/sections.ts'
import { parseHistory, writeHistory } from '../core/history.ts'
import { parseScp } from '../core/call.ts'
import { adif, adifRecord, adifToQso, blankLog, cabrillo, edi, genericText, parseAdif, scoreText } from '../core/exports.ts'
import { Lpt, LptKeyer } from './lpt.ts'
import { Mmtty } from './mmtty.ts'
import { appXml, contactXml, deleteXml, fromContact, radioXml, readXml, scoreXml, spotXml } from '../core/broadcast.ts'
import { bandOf, group, ssbMode } from '../core/bands.ts'
import { partOf } from '../core/autoband.ts'
import { AutoBand } from './autoband.ts'
import { parseSpot, parseWwv, type Wwv } from '../core/spots.ts'
import { wsFreeText, wsHalt, wsHighlight, wsReply, type RawDecode } from '../core/wsjt.ts'
import { HoldKey } from './holdkey.ts'
import { RemoteMic } from './remotemic.ts'
import { Host } from './host.ts'
import { SdrDesk } from './sdr/desk.ts'
import { AprsDesk } from './aprs.ts'
import { Tiles } from './tiles.ts'
import { aprsLogin, readAt } from '../core/aprs.ts'
import { gridToLL } from '../core/geo.ts'
import { flips, ifOf } from '../core/iftap.ts'
import type { SdrCfg, SdrFound, SdrState, SdrView } from '../core/sdr.ts'
import { isOwn, RelayPost, ticket } from './relay.ts'
import { Far, FarKeyer, FarRig, FarRotor } from './far.ts'
import { Paddle, canPaddle } from './paddle.ts'
import { Arrows } from './arrows.ts'
import { PaddleBox, oldPageOff, type BoxOpts } from './paddlebox.ts'
import { RX, fitFar, makeCode, makeLink, type Pal, type PalAsk, type TurnAsk, type PalList, type BoxKey, type El, type FarState, type HostState, type PaddleState, type ScriptSet, type Snap } from '../core/station.ts'
import { Store } from './store.ts'
import { Callbook, type Seal } from './callbook.ts'
import { SunWatch } from './sun.ts'
import type { Sun } from '../core/prop.ts'
import type { StartTimes } from '../core/start.ts'
import type { Site } from '../core/callbook.ts'
import { FlexRig, TciRig, makeRig, type Rig } from './rigs.ts'
import { LineKeyer, makeKeyer, type Keyer } from './keyer.ts'
import { makeFsk, type Fsk } from './fsk.ts'
import { ClusterNode, SpotBook } from './cluster.ts'
import { Net, type NetMsg } from './net.ts'
import { Fldigi, Otrsp, RigServer, WsjtPort, udpSend } from './aux.ts'
import { Link, listPorts, pads } from './link.ts'
import type { Rotor } from './rotor/base.ts'
import { RotorShare, makeRotor } from './rotor/drivers.ts'
import type { RotorAct } from '../core/rotor.ts'
import { Seek } from './seek.ts'
import { findRadio } from './find.ts'
import { MENU450, type MemCh, type PanelState, type SeekOpt } from '../core/control.ts'

/** The antenna for a band, and for a heading when some only cover part of the circle. */
export function pickAnt(l: Settings['antennas'], band: string, deg?: number) {
  const on = l.filter(a => a.bands.includes(band)), inside = (a: Settings['antennas'][0], d: number) => { const w = ((a.to! - a.from! + 360) % 360) || 360; return (d - a.from! + 360) % 360 <= w }
  if (deg === undefined) return on[0]
  const sect = on.filter(a => a.from !== undefined && a.to !== undefined)
  return sect.find(a => inside(a, deg) || (a.both && inside(a, (deg + 180) % 360))) ?? on.find(a => a.from === undefined || a.to === undefined) ?? on[0]
}

export type Emit = <K extends keyof Events>(k: K, v: Events[K]) => void
interface UiState { focus: number; active: number; run: boolean[]; caption: string; stereo: boolean; op: string; /** something in the window that a restart would lose */ busy?: string }

/** marks a contact that came from the other logger, so it does not go back there */
const EXT = 'bridge'
const HOOKING = 'HamDesk is moving the dial to check the SDR, try again in a moment'

const NOBOX: PaddleState = { s: 'off', v: {}, fw: 0, wait: 0, takes: false }
export class Hub {
  store: Store
  book: Callbook
  set: Settings
  cty: Cty
  scp: string[] = []
  cur: LogInfo | null = null
  eng: LogEngine | null = null
  rigs: (Rig | null)[] = [null, null]
  keyers: (Keyer | null)[] = [null, null]
  fsk: (Fsk | null)[] = [null, null]
  nodes = new Map<string, ClusterNode>()
  spots = new SpotBook()
  net: Net | null = null
  rotors = new Map<string, Rotor>()
  private rotorShare: RotorShare | null = null
  otrsp: Otrsp | null = null
  lpt: Lpt | null = null
  mmtty: (Mmtty | null)[] = [null, null]
  wsjt: (WsjtPort | null)[] = [null, null]
  shares: RigServer[] = []
  fldigi: Fldigi | null = null
  private foot?: Link
  private udpIn: dgram.Socket[] = []
  private timers: NodeJS.Timeout[] = []
  private ui: UiState = { focus: 1, active: 1, run: [false, false], caption: '', stereo: false, op: '' }
  private claims = new Set<string>()
  private spAdd = new Map<string, Events['spots']['add'][0]>()
  private spDel = new Set<string>()
  /** every spot heard, oldest first */
  private heard: { call: string; freq: number; mode: string; ts: number; by: string; comment: string }[] = []
  private wwv: Wwv | null = null
  private sun!: SunWatch
  private txNow = [false, false]
  private lastRadio: string[] = ['', '']
  readonly me: string
  /** set by the desktop shell, not there without a window */
  updater?: Updater
  /** last time someone touched the window, and last contact */
  private touched = Date.now()
  private logged = 0
  /** the window says it is up, gives back how long that took */
  started?: () => StartTimes

  emit: Emit
  constructor(public dir: string, private data: string, public version: string, tell: Emit, seal?: Seal) {
    this.emit = (k, v) => { tell(k, v); this.host?.hear(k, v) }
    for (const d of ['', 'wav', 'wav/letters', 'rec', 'backups', 'files']) fs.mkdirSync(path.join(dir, d), { recursive: true })
    this.store = new Store(path.join(dir, 'hamdesk.db'))
    this.book = new Callbook(dir, version, this.store.book, seal)
    this.sun = new SunWatch(this.store.get<Sun>('sun') ?? null, s => this.store.set('sun', s))
    this.set = merge(defaults(DEFAULTS), this.store.get('settings'))
    let me = this.store.get<string>('me')
    if (!me) this.store.set('me', (me = randomUUID()))
    this.me = me
    this.cty = this.loadCty()
    this.scp = this.loadScp()
    const last = this.store.get<string>('cur')
    if (last) this.open(last)
    this.hookSpots()
    this.palVox = this.store.get('palVox') ?? []
    this.aprs = new AprsDesk(path.join(dir, 'aprs.json'), { state: s => this.emit('aprsState', s), add: (add, del) => this.emit('aprs', { add, del }) })
    this.tiles = new Tiles(path.join(dir, 'tiles'), () => this.set.aprs.tileUrl)
    this.applyAll()
    this.timers.push(setInterval(() => this.spots.sweep(this.set.filter.minutes), 20000))
    this.timers.push(setInterval(() => this.radioUdp(true), 10000))
    this.timers.push(setInterval(() => { this.netState(); if (!this.hostState.pal) this.palTidy(false) }, 2000))
    this.timers.push(setInterval(() => this.boxHint(), 10000))
    this.timers.push(setInterval(() => this.scoreTick(), 15000))
    this.timers.push(setInterval(() => this.autoBackup(), 30 * 60000))
  }

  private loadCty() {
    const f = path.join(this.dir, 'cty.dat')
    let c: Cty
    try { c = Cty.fromDat(fs.readFileSync(f, 'latin1')); if (c.ents.size < 300) throw new Error('short') } catch { c = Cty.fromJson(JSON.parse(fs.readFileSync(path.join(this.data, 'bigcty.json'), 'utf8')) as BigCty) }
    for (const [call, p] of Object.entries(this.store.get<Record<string, string>>('ctyAdd') ?? {})) c.addCall(p, call)
    return c
  }
  private loadScp() { try { return parseScp(fs.readFileSync(path.join(this.dir, 'master.scp'), 'latin1')) } catch { return [] } }

  def(id: string): ContestDef {
    if (id.startsWith('UDC_')) { const u = this.store.udcs().find(x => x.id === id); if (u) return parseUdc(u.txt, JSON.parse(u.secs)).def }
    return contestById(id) ?? contestById('DX')!
  }

  boot(): Boot {
    return {
      version: this.version, platform: process.platform, settings: this.set, logs: this.store.logs(), counts: this.store.counts(), cur: this.curData(), spots: [...this.spots.m.values()], radios: this.radios(), peers: this.peers(), skeds: this.store.skeds(), nodes: [...this.nodes.values()].map(n => n.state),
      hist: this.store.histNames(), udcs: this.udcs(), scp: this.scp.length, worked: 0, me: this.me, dir: this.dir, wwv: this.wwv, update: this.updater?.state ?? { s: 'off' }, panels: [1, 2].map(n => this.panel(n)), host: this.hostState, far: this.far?.s ?? { s: 'off' }, paddle: this.box?.s ?? NOBOX, rotors: [...this.rotors.values()].map(r => r.s), rotorLog: Object.fromEntries([...this.rotors].map(([id, r]) => [id, r.lines])),
    }
  }
  private udcs() { return this.store.udcs().map(u => ({ ...u, secs: JSON.parse(u.secs) as string[] })) }
  private peers() { return this.net ? [...this.net.peers.values()] : [] }
  private curData(): Boot['cur'] { return this.cur && { info: this.cur, qsos: this.store.qsos(this.cur.id).filter(q => !q.deleted), qtcs: this.store.qtcs(this.cur.id).filter(q => !q.deleted) } }
  private radios(): RadioState[] { return this.rigs.map((r, i) => r?.s ?? this.idle(i)) }
  private manual: RadioState[] = [1, 2].map(nr => ({ nr, name: 'No radio', connected: false, freqA: nr === 1 ? 14025000 : 21025000, freqB: 14030000, vfo: 'A' as const, split: false, mode: 'CW', ptt: false, rit: 0, ritOn: false, narrow: false }))
  private idle(i: number) { return this.manual[i] }
  private seeks: (Seek | null)[] = [null, null]
  private panel(nr: number): PanelState { const r = this.rigs[nr - 1]; return { nr, spec: r?.spec() ?? [], vals: { ...r?.vals }, mem: !!r?.hasMem, menu: !!r?.hasMenu } }
  private rig(nr: number) { const r = this.rigs[nr - 1]; if (!r) throw new Error('No radio is set up'); return r }
  alert(level: Events['alert']['level'], text: string) { this.emit('alert', { level, text }) }

  // ---- logs
  open(id: string) {
    const l = this.store.log(id)
    if (!l || l.deleted) return false
    this.cur = l
    this.eng = new LogEngine(this.def(l.contest), l, this.set.station, this.cty)
    this.eng.load(this.store.qsos(id), this.store.qtcs(id))
    this.claims.clear()
    this.store.set('cur', id)
    return true
  }
  private reopen() { if (this.cur) this.open(this.cur.id); this.emit('cur', this.curData()) }
  private sendLogs() { this.emit('logs', { logs: this.store.logs(), counts: this.store.counts() }) }

  saveQso(q: Qso, from?: string) {
    const old = this.store.qso(q.id)
    if (old && (old.upd > q.upd || (from && old.upd === q.upd))) return
    this.store.putQso(q)
    if (!old) this.logged = Date.now()
    this.claims.delete(`${this.eng?.def.nrPerBand ? q.band : '*'}|${q.nrS}`)
    if (q.log === this.cur?.id) { this.eng?.put(q); this.emit('qso', q) }
    this.net?.all({ t: 'qso', q }, from)
    if (this.set.bridge.on && this.set.bridge.send && !old && !q.deleted && this.eng && q.log === this.cur?.id && (!from || (from !== EXT && this.set.bridge.all))) udpSend(this.set.bridge.send, `<ADIF_VER:5>3.1.4\r\n<PROGRAMID:7>HamDesk\r\n<EOH>\r\n${adifRecord(q, this.eng, this.eng.station, this.eng.def.adif)}\r\n`)
    const u = this.set.udp
    if (u.on && this.eng && q.log === this.cur?.id && !from) udpSend(u.contact, q.deleted ? deleteXml(q) : contactXml(old ? 'contactreplace' : 'contactinfo', q, this.eng, old))
  }

  // ---- hardware
  applyAll() { this.applyFar(); this.applyRigs(); this.applyTalk(); this.applyClusters(); this.applyNet(); this.applyAux(); this.applyRotors(); this.applyPaddle(); this.applyAprs() }

  private live(nr: number) { const r = this.rigs[nr - 1]; if (r && !r.s.connected) throw new Error(r.s.power ? 'The radio is off' : r.s.error || 'The radio is not answering') }
  private putMode(nr: number, mode: string) { const r = this.rigs[nr - 1]; const g = group(mode); const m = mode === 'SSB' ? ssbMode(this.radios()[nr - 1].freqA) : mode; if (r) { const hw = g === 'DG' && m !== 'RTTY' ? this.set.digi.dataMode : m; const send = this.set.digi.engine === 'builtin' && this.set.digi.fsk[nr - 1].kind === 'afsk' && m === 'RTTY' && this.set.ptt[nr - 1] !== 'none' ? 'LSB' : hw; r.s.soft = send !== m ? [m, send] : undefined; r.setMode(send, (g === 'DG' || (g === 'PH' && this.set.rigs[nr - 1].voiceData)) && (send === 'USB' || send === 'LSB')); this.emit('radio', r.s) } else { this.manual[nr - 1].mode = m; this.emit('radio', { ...this.manual[nr - 1] }) } }
  private autos: (AutoBand | null)[] = [null, null]
  private auto(nr: number, r: Rig) {
    return new AutoBand(r, {
      set: () => this.set.auto,
      part: hz => { const d = this.eng?.def; return partOf(hz, this.set.plan, d?.modes, d?.digi ?? (!d || d.kind === 'general' ? undefined : 'RTTY')) },
      busy: () => r.still || r.s.ptt || this.txNow[nr - 1] || this.talking === nr || !!this.host?.guest || this.sdr.hooking || this.farHook || (!!this.far?.up && !this.far.hands),
      mode: m => this.putMode(nr, m), tell: () => this.emit('radio', r.s),
    })
  }

  private applyRigs() {
    this.autos.forEach(a => a?.close())
    this.talkEnd()
    this.seeks.forEach(x => x?.stop()); this.seeks = [null, null]
    this.paddles.forEach(p => p?.stop()); this.paddles = [null, null]; this.fsk.forEach(f => f?.close()); this.keyers.forEach(k => k?.close()); this.rigs.forEach(r => r?.close()); this.foot?.close(); this.foot = undefined
    const s = this.set
    this.rigs = [0, 1].map(i => {
      if (i === 1 && s.so !== 'SO2R') return null
      const c = s.rigs[i], r = c.kind === 'station' ? this.far && this.farRig(i + 1, c, this.far) : makeRig(i + 1, c, RIGS.find(x => x.name === c.model)?.x)
      if (!r) { this.emit('radio', this.idle(i)); return null }
      r.on('state', st => { this.emit('radio', st); this.mic?.state(); this.radioUdp(false) })
      r.on('scope', x => this.emit('scope', { nr: i + 1, ...x }))
      r.on('panel', () => this.emit('panel', this.panel(i + 1)))
      r.on('meter', m => this.emit('meter', { nr: i + 1, ...m }))
      this.emit('radio', r.s)
      return r
    })
    this.autos = this.rigs.map((r, i) => r && this.auto(i + 1, r))
    this.keyers = [0, 1].map(i => {
      if (i === 1 && s.so !== 'SO2R') return null
      const a = s.keyers[0], b = s.keyers[1]
      // one winkeyer can feed both radios
      if (i === 1 && b.kind === 'winkeyer' && a.kind === 'winkeyer' && b.port.path === a.port.path) return this.keyers[0]
      const k = s.keyers[i].kind === 'station' ? this.far && this.farKeyer(i + 1, this.far) : s.keyers[i].kind === 'lpt' ? new LptKeyer(s.keyers[i], () => this.lpt) : makeKeyer(s.keyers[i], () => this.rigs[i])
      if (k) { k.wpm = s.cw.wpm; k.onSpeed = wpm => this.emit('wpm', { nr: i + 1, wpm }); k.onBreak = () => this.emit('tx', { nr: i + 1, on: false, text: '' }) }
      return k
    })
    this.fsk = [0, 1].map(i => (i === 1 && s.so !== 'SO2R') || s.digi.engine !== 'builtin' ? null : makeFsk(s.digi.fsk[i], s.digi.baud, () => this.rigs[i], () => this.keyers[i]))
    this.otrsp?.close()
    this.otrsp = s.otrsp.on && s.otrsp.port.path ? new Otrsp(s.otrsp.port, s.otrsp.mk) : null
    this.lpt?.close(); this.lpt = null
    if (s.lpt.on && s.lpt.port) { const l = new Lpt(s.lpt); l.on('bad', t => this.alert('warn', t)); l.on('foot', down => this.emit('foot', { down })); this.lpt = l }
    this.mmtty.forEach(m => m?.close())
    this.mmtty = [0, 1].map(i => {
      if (s.digi.engine !== 'mmtty' || !s.digi.mmtty[i] || (i === 1 && s.so !== 'SO2R')) return null
      const m = new Mmtty(s.digi.mmtty[i], i ? '-Z' : ''), nr = i + 1
      m.on('up', up => this.emit('digi', { nr, up })); m.on('rx', rx => this.emit('digi', { nr, rx })); m.on('tx', tx => this.emit('digi', { nr, tx })); m.on('bad', t => this.alert('warn', t))
      return m
    })
    if (s.footswitch.action !== 'none') {
      const l = this.rigs[s.footswitch.radio - 1]?.getLink()
      if (l) { l.watch(); l.on('lines', x => this.emit('foot', { down: x.cts || x.dsr })) }
    }
  }
  private applyClusters() {
    for (const n of this.nodes.values()) n.close()
    this.nodes.clear()
    const add = (c: Settings['clusters'][0]) => {
      const n = new ClusterNode(c, this.set.station.call)
      n.on('state', st => this.emit('node', st))
      n.on('line', t => this.clusterLine(c.id, c.name, t))
      this.nodes.set(c.id, n)
    }
    for (const c of this.set.clusters) if (c.on && c.host) { if (!c.login && !this.set.station.call) { this.alert('warn', 'Set your callsign before connecting to a cluster'); continue } add(c) }
    if (this.set.skimmerPort) add({ id: 'skim', name: 'Local skimmer', host: '127.0.0.1', port: this.set.skimmerPort, login: '', init: '', on: true, keepalive: 0 })
  }
  private applyNet() {
    this.net?.close(); this.net = null
    const n = this.set.net
    if (n.on) {
      if (!n.key) { this.alert('warn', 'Set a network password first, all stations need the same one'); this.emit('peers', []); return }
      const net = new Net({ id: this.me, name: n.name || os.hostname(), key: n.key, port: n.port, peers: n.peers, ver: this.version })
      net.on('msg', (from, m) => { try { this.netMsg(from, m) } catch (e) { console.error('net', e) } })
      net.on('peers', () => this.emit('peers', this.peers()))
      net.on('log', t => this.alert('warn', t))
      net.on('up', id => { this.netState(); this.offer(id); net.send(id, { t: 'logs?' }); for (const s of this.store.skeds()) net.send(id, { t: 'sked', s }) })
      this.net = net
    }
    this.emit('peers', this.peers())
  }
  private applyRotors() {
    const s = this.set
    // leave the ones that did not change alone, they may be turning
    for (const [id, r] of this.rotors) if (JSON.stringify(r.c) !== JSON.stringify(s.rotors.find(c => c.id === id))) { r.close(); this.rotors.delete(id) }
    for (const c of s.rotors) {
      const r = this.rotors.has(c.id) ? null : c.far ? this.far && new FarRotor(structuredClone(c), this.far) : makeRotor(structuredClone(c))
      if (!r) continue
      r.on('state', x => this.emit('rotor', x)); r.on('log', line => this.emit('rotorLog', { id: c.id, line })); this.rotors.set(c.id, r)
      // one at a station knows its heading already, and a parked one says nothing new
      if (c.far) this.emit('rotor', r.s)
    }
    this.rotorShare?.close()
    this.rotorShare = s.rotorShare.on ? new RotorShare(s.rotorShare.port, s.rotorShare.send, () => [...this.rotors.values()], e => this.alert('warn', e)) : null
  }
  private rotor(id: string) { const r = this.rotors.get(id); if (!r) throw new Error('That rotor is not set up'); return r }
  private applyAux() {
    const s = this.set
    this.wsjt.forEach(w => w?.close()); this.shares.forEach(x => x.close()); this.shares = []
    this.wsjt = [0, 1].map(i => { if (!s.wsjt.on || (i === 1 && s.so !== 'SO2R')) return null; const w = new WsjtPort(s.wsjt.port[i], s.wsjt.group); w.on('msg', m => { this.emit('ws', { nr: i + 1, m }); if (m.t === 'logged') this.wsLogged(m.adif, i + 1) }); return w })
    if (s.wsjt.rigctl) [0, 1].forEach(i => { if (i === 0 || s.so === 'SO2R') this.shares.push(new RigServer(s.wsjt.rigctlPort[i], () => this.rigs[i], on => this.ptt(i + 1, on, 'FT8'), e => this.alert('warn', e))) })
    this.fldigi?.close(); this.fldigi = null
    if (s.digi.engine === 'fldigi') { const f = new Fldigi(s.digi.fldigiHost, s.digi.fldigiPort); f.on('rx', rx => this.emit('digi', { nr: 1, rx })); f.on('up', up => this.emit('digi', { nr: 1, up })); f.on('tx', tx => this.emit('digi', { nr: 1, tx })); this.fldigi = f }
    this.udpIn.forEach(u => u.close()); this.udpIn = []
    if (s.udpIn) {
      const u = dgram.createSocket({ type: 'udp4', reuseAddr: true })
      u.on('error', () => {})
      u.on('message', d => this.udpMsg(d.toString('utf8')))
      u.bind(13064)
      this.udpIn.push(u)
    }
    if (s.bridge.on) {
      const u = dgram.createSocket({ type: 'udp4', reuseAddr: true })
      u.on('error', e => this.alert('warn', `Could not listen for the other logger on port ${s.bridge.port}: ${e.message}`))
      u.on('message', d => this.extMsg(d.toString('utf8')))
      u.bind(s.bridge.port)
      this.udpIn.push(u)
    }
    if (s.udp.on) udpSend(s.udp.app, appXml(this.eng, this.name))
  }
  /** contacts that the other logger and we both have, its id to ours */
  private extIds = new Map<string, string>()
  private extMsg(t: string) {
    const m = readXml(t), log = this.cur, eng = this.eng
    if (!m || !log || !eng || m.f.app === 'HAMDESK') return
    const near = (call: string, ts: number, band: string) => eng.byCall.get(call)?.find(o => !o.deleted && Math.abs(o.ts - ts) < 60000 && o.band === band)
    const known = (id: string) => this.store.qso(this.extIds.get(id) ?? id)
    if (/^contactdelete$/i.test(m.root)) {
      const w = fromContact(m.f, log.id, []), old = w && (known(w.id) ?? near(w.call, w.ts, w.band))
      if (old && !old.deleted && old.log === log.id) this.saveQso({ ...old, deleted: true, upd: Date.now() }, EXT)
    } else if (/^contact(info|replace)$/i.test(m.root)) {
      const w = fromContact(m.f, log.id, fieldsFor(eng.def, eng.me).map(k => k.k))
      if (!w) return
      let old: Qso | undefined = known(w.id) ?? undefined
      if (old && old.log !== log.id) return
      if (!old) { old = near(w.call, w.ts, w.band); if (old) this.extIds.set(w.id, old.id) }
      // it tells us about a contact that we gave it, nothing to do
      if (old && /info$/i.test(m.root)) return
      this.saveQso({ ...(old ?? {}), ...w, id: old?.id ?? w.id, deleted: false, upd: Date.now() }, EXT)
    }
  }
  get name() { return this.set.net.name || os.hostname() }

  private udpMsg(t: string) {
    const x = readXml(t)
    if (!x) return
    if (/^spectrum$/i.test(x.root)) {
      const lo = +x.f.lowscopefrequency * 1000, hi = +x.f.highscopefrequency * 1000, k = +x.f.scalingfactor || 1
      const data = (x.f.spectrumdata ?? '').split(',').map(v => +v * k)
      if (hi > lo && data.length > 10) this.emit('scope', { nr: 1, lo, hi, data, src: x.f.name || x.f.app })
    } else if (/^radio_setfrequency$/i.test(x.root)) {
      const nr = /right/i.test(x.f.mousebutton ?? '') ? 2 : +x.f.radionr || 1, f = +x.f.frequency
      const hz = f > 1e6 ? f : f * 1000
      if (bandOf(hz)) this.emit('tune', { nr, freq: Math.round(hz) })
    }
  }

  private radioUdp(all: boolean) {
    const u = this.set.udp
    if (!u.on || !u.radio) return
    this.radios().forEach((r, i) => {
      if (i === 1 && this.set.so !== 'SO2R') return
      const ant = this.set.antennas.find(a => a.bands.includes(bandOf(r.vfo === 'A' ? r.freqA : r.freqB)))
      const x = radioXml(r, { station: this.name, call: this.set.station.call, op: this.ui.op || this.set.op, run: !!this.ui.run[i], focus: this.ui.focus, active: this.ui.active, antenna: this.ant[i] ?? ant?.code ?? -1, rotor: ant?.rotor ?? '', stereo: this.ui.stereo, caption: this.ui.caption })
      if (all || x !== this.lastRadio[i]) { this.lastRadio[i] = x; udpSend(u.radio, x) }
    })
  }

  // ---- transmit
  private mark(nr: number, on: boolean, text = '') { if (on) this.seeks[nr - 1]?.stop('Stopped, the radio is sending'); this.txNow[nr - 1] = on; this.emit('tx', { nr, on, text }); this.netState() }
  private gate(nr: number, mode: string): string | null {
    const no = this.far?.no()
    if (no) return no
    if (this.sdr.hooking) return HOOKING
    const r = this.radios()[nr - 1], b = bandOf(r.vfo === 'A' ? r.freqA : r.freqB)
    const p = this.net?.clash(this.set.net.block, b, group(mode))
    if (p) return `${p.name} is sending on ${p.txBand}`
    const o = nr === 1 ? 2 : 1
    if (this.txNow[o - 1]) { if (this.set.so2r.lockout === 'first') return `Radio ${o} is sending`; this.stopTx(o) }
    return null
  }
  async cw(nr: number, text: string): Promise<{ ok: boolean; why?: string }> {
    const why = this.gate(nr, 'CW')
    if (why) return { ok: false, why }
    this.ui.active = nr
    this.side(nr)
    const k = this.keyers[nr - 1]
    if (k && !k.ok) return { ok: false, why: 'The CW port is not open. Another program may have it.' }
    this.mark(nr, true, text)
    let ok = true
    const r = this.rigs[nr - 1]
    if (k) ok = await k.send(text)
    else if (this.set.rigs[nr - 1].kind === 'sim' || !r) { const id = ++this.simId; const { cwMs } = await import('./keyer.ts'); const end = Date.now() + cwMs(text, this.wpm); while (Date.now() < end && id === this.simId) await new Promise(f => setTimeout(f, 25)); ok = id === this.simId }
    else { this.mark(nr, false); return { ok: false, why: 'Pick how CW is sent in Settings, CW' } }
    if (ok || (k && !k.ok)) this.mark(nr, false)
    return { ok }
  }
  private simId = 0
  private wpm = 28
  stopTx(nr?: number) {
    if (this.talking && (!nr || nr === this.talking)) this.talkEnd()
    this.seeks.forEach((s, i) => { if (!nr || nr === i + 1) s?.stop() })
    this.simId++; this.arrows.clear()
    this.paddles.forEach((p, i) => { if (!nr || nr === i + 1) { p?.stop(); this.paddles[i] = null } })
    for (const i of [0, 1]) if (!nr || nr === i + 1) { this.keyers[i]?.stop(); this.fsk[i]?.stop(); if (this.txNow[i]) { this.pttRaw(i + 1, false); this.mark(i + 1, false) } }
    this.fldigi?.stop(); this.mmtty.forEach((m, i) => { if (!nr || nr === i + 1) m?.stop() })
  }
  /** tell the SO2R box and the printer port which radio is in use */
  private side(nr: number) { this.otrsp?.focus(nr, this.ui.focus, this.ui.stereo); this.lpt?.radio(nr, this.ui.stereo); this.lpt?.antenna(this.ant[nr - 1] ?? 0) }
  private pttRaw(nr: number, on: boolean) { const r = this.rigs[nr - 1], p = this.set.ptt[nr - 1]; if (p === 'lpt') { this.lpt?.ptt(on); return } if (p === 'key') { const k = this.keyers[nr - 1]; if (k instanceof LineKeyer) k.hold(on); return } if (!r || p === 'none') return; if (p === 'cat') r.ptt(on); else r.line(p, on) }
  ptt(nr: number, on: boolean, mode: string): { ok: boolean; why?: string } {
    if (on) { const k = this.keyers[nr - 1], why = this.gate(nr, mode) || (this.set.ptt[nr - 1] === 'key' && !(k instanceof LineKeyer && k.hold(false)) ? 'PTT is set to the CW port, but that port is not open or has no PTT line. Check Settings, CW.' : ''); if (why) return { ok: false, why }; this.side(nr); this.ui.active = nr }
    // someone may have turned the knob to plain sideband, then the radio would listen to its own mic
    const r = this.rigs[nr - 1], m = r?.s.mode
    if (on && this.set.rigs[nr - 1].voiceData && group(this.radios()[nr - 1].mode) === 'PH' && (m === 'USB' || m === 'LSB')) r!.setMode(m, true)
    this.pttRaw(nr, on); this.mark(nr, on, on ? mode : '')
    return { ok: true }
  }

  // ---- talk key
  private talking = 0
  private talkTimer?: NodeJS.Timeout
  private hold: HoldKey | null = null
  private applyTalk() {
    this.talkEnd(); this.hold?.close(); this.hold = null
    const t = this.set.talk, k = TALK_KEYS.find(x => x[0] === t.key)
    if (k && t.anywhere && process.platform === 'win32') this.hold = new HoldKey(k[2], down => this.talkKey(down))
  }
  /** The key went down or up. In toggle mode only going down counts. */
  private talkKey(down: boolean) {
    if (this.set.talk.way === 'toggle') { if (down) this.talk(!this.talking); return }
    this.talk(down)
  }
  talk(on: boolean, nr = this.set.so === 'SO2R' ? this.ui.active : 1) {
    if (!on) { this.talkEnd(); return }
    if (this.talking) return
    const r = this.radios()[nr - 1]
    if (!this.rigs[nr - 1] || !r.connected) { this.alert('warn', 'No radio to talk on'); return }
    if (group(r.mode) !== 'PH') { this.alert('warn', 'The talk key works in voice modes'); return }
    this.emit('hush', { nr }); this.stopTx(nr)
    const p = this.ptt(nr, true, 'Talking')
    if (!p.ok) { this.alert('warn', p.why ?? 'Not sent'); return }
    this.talking = nr
    const s = Math.min(600, Math.max(5, this.set.talk.limit))
    this.talkTimer = setTimeout(() => { this.talkEnd(); this.alert('warn', `Stopped sending after ${s} seconds`) }, s * 1000)
  }
  private talkEnd() {
    const nr = this.talking
    if (!nr) return
    clearTimeout(this.talkTimer); this.talking = 0
    this.pttRaw(nr, false); this.mark(nr, false)
    // ask once more if the radio missed it
    const r = this.rigs[nr - 1]
    setTimeout(() => { if (r && r === this.rigs[nr - 1] && r.s.ptt && !this.talking && !this.txNow[nr - 1]) this.pttRaw(nr, false) }, 1000).unref()
  }

  // ---- this radio for another computer
  host: Host | null = null
  private post: RelayPost | null = null
  private hostState: HostState = { on: false, up: false, guest: '', since: 0 }
  private tellHost(p: Partial<HostState>) { this.hostState = { ...this.hostState, ...p }; this.emit('host', this.hostState); this.boxAim() }
  private seenPals: Record<string, number> = {}
  private knocked = 0
  /** Everything about friends goes through here, from this window or from the owner's other computer. */
  private pals(q: PalAsk): PalList {
    const h = this.set.host, save = (pals: Pal[]) => this.api.setSettings({ ...structuredClone(this.set), host: { ...this.set.host, pals } }), one = (id: string) => { const p = h.pals.find(x => x.id === id); if (!p) throw new Error('That friend is not on the list any more'); return p }
    let code: string | undefined, link: string | undefined
    if (q.do === 'add' || q.do === 'phone') {
      const name = String(q.name).trim().slice(0, 40)
      if (!name) throw new Error(q.do === 'phone' ? 'Give the phone a name first' : 'Give them a name or call first')
      if (h.pals.length >= 40) throw new Error('The list is full, 40 is the most')
      save([...h.pals, { id: randomBytes(9).toString('base64url'), name, key: randomBytes(18).toString('base64url'), ...(q.do === 'phone' ? { may: 'send', phone: true } : { may: 'listen' }) }])
    } else if (q.do === 'may') { one(q.id); if (!['off', 'listen', 'send'].includes(q.may)) throw new Error('No such choice'); save(h.pals.map(p => (p.id === q.id ? { ...p, may: q.may } : p))) }
    else if (q.do === 'drop') { one(q.id); save(h.pals.filter(p => p.id !== q.id)) }
    else if (q.do === 'idle') { const m = Math.round(Number(q.min)); if (!(m >= 0 && m <= 240)) throw new Error('No such choice'); this.api.setSettings({ ...structuredClone(this.set), host: { ...h, idle: m } }) }
    else if (q.do === 'code') {
      const p = one(q.id)
      if (!h.relay || !h.pass) throw new Error('Set up the relay first, friends can only get here through it')
      const t = ticket(h.pass, p.id)
      code = makeCode(h.port, p.key, h.relay, t); link = makeLink(h.relay, p.key, t)
    }
    return { list: this.set.host.pals.map(p => ({ id: p.id, name: p.name, may: p.may, phone: !!p.phone, on: this.hostState.pal === p.id, here: this.host?.has(p.id), seen: this.seenPals[p.id] })), relay: !!(h.relay && h.pass), old: !!this.hostState.relay?.old, solo: !!this.hostState.relay?.solo, page: !!this.hostState.relay?.page, idle: h.idle, send: h.send, code, link }
  }
  private snap(pal?: Pal): Snap {
    const n = this.set.so === 'SO2R' ? 2 : 1, s = this.set
    return {
      call: s.station.call, send: s.host.send && (!pal || pal.may === 'send'),
      // the relay's own pass and the owner's details stay with the owner
      ...(pal ? { owner: false, ...(pal.phone ? { boss: true, grid: s.station.grid } : {}) } : { owner: true, me: s.station, pals: s.host.pals.map(p => ({ id: p.id, name: p.name })), relay: this.hostState.relay?.s === 'on' ? { at: s.host.relay, pass: s.host.pass } : undefined }),
      so: s.so, rigs: s.rigs.slice(0, n).map(c => ({ name: c.name, model: c.model, on: c.kind !== 'none' })), radios: this.radios().slice(0, n), panels: Array.from({ length: n }, (_, i) => this.panel(i + 1)), rotors: [...this.rotors.values()].map(r => ({ c: r.c, s: r.s, lines: r.lines })) }
  }
  applyHost() {
    this.seenPals = this.store.get<Record<string, number>>('palSeen') ?? {}
    this.host?.close(); this.host = null; this.post?.close(); this.post = null
    const h = this.set.host
    this.tellHost({ on: h.on, up: false, guest: '', also: undefined, pal: undefined, since: 0, why: undefined, relay: undefined })
    if (!h.on || this.set.far.on) return
    if (!h.key) { this.set = { ...this.set, host: { ...h, key: randomBytes(18).toString('base64url') } }; this.store.set('settings', this.set); this.emit('settings', this.set) }
    const a = this.api, sends = (nr: number, id: string) => { const why = (this.rigs[nr - 1]?.ctl(id)?.tx || id === 'vox') && this.host?.may(); if (why) throw new Error(why); if (this.host?.pal) this.palCtl(nr, id) }
    // a library runs as a program, so nobody gets to load one from their own computer over the link
    const farCfg = (p?: Partial<SdrCfg>) => { if (/^\s*[\\/]{2}/.test(String(p?.dir ?? ''))) throw new Error('Pick a folder on the station computer itself'); return a.sdrCfg(p) }
    // friends change the rest, but not what this computer loads or which address it calls
    const sdrFor = (c: SdrCfg, pal?: Pal): SdrCfg => (pal ? { ...c, dir: '', host: '', port: 0 } : c)
    const palCfg = async (p?: Partial<SdrCfg>) => {
      const pal = this.host?.asker
      if (!pal || !p) return sdrFor(await farCfg(p), pal)
      return sdrFor(await a.sdrCfg(Object.fromEntries(Object.entries(p).filter(([k]) => k in this.set.sdr && !['dir', 'host', 'port'].includes(k)))), pal)
    }
    this.host = new Host(h.port, this.set.host.key, h.pals, {
      version: this.version, snap: p => this.snap(p), own: { pals: (q: PalAsk) => this.pals(q) },
      // whoever was just pushed off wants back in, no need to say so
      knock: p => { if (Date.now() - Math.max(this.knocked, (this.seenPals[p.id] ?? 0) + 240000) < 300000) return; this.knocked = Date.now(); this.host?.note(`${p.name} would like to use the radio. Disconnect from the station to let them on.`) },
      send: () => this.set.host.send, limit: () => Math.min(600, Math.max(5, this.set.talk.limit)),
      no: (nr, how) => {
        if (this.sdr.hooking) return HOOKING
        const r = this.radios()[nr - 1], g = group(r.mode)
        if (!this.rigs[nr - 1] || !r.connected) return 'The radio at the station is not connected'
        if (this.talking || (this.txNow[nr - 1] && !this.host?.sends)) return 'The station is already sending'
        if (how === 'cw' ? g !== 'CW' : g === 'CW') return `The radio is in ${r.mode}. Pick the right mode first`
        if (how === 'ptt' && !this.set.audio[g === 'DG' ? 'digiOut' : 'voiceOut'][nr - 1]) return 'At the station, pick where sound plays to the radio first: Settings, Sound'
        return ''
      },
      ptt: (nr, on) => this.ptt(nr, on, on ? 'Remote' : ''), busy: nr => this.txNow[nr - 1], stop: nr => this.stopTx(nr),
      play: (nr, d) => this.emit('mic', { nr, digi: group(this.radios()[nr - 1].mode) === 'DG', d: d?.toString('base64') }), state: x => {
        const was = this.hostState.pal
        this.tellHost(x)
        if ('guest' in x && (was !== x.pal || !x.guest)) this.palTidy(!!x.pal)
      },
      seen: id => { this.seenPals[id] = Date.now(); this.store.set('palSeen', this.seenPals) }, idle: () => this.set.host.idle, sdr: () => this.sdr.s,
      calls: {
        freq: a.freq, mode: a.mode, split: a.split, vfo: a.vfo, swapVfo: a.swapVfo, rit: a.rit, filter: a.filter, antenna: a.antenna, scopeSet: a.scopeSet, sdrWatch: a.sdrWatch, sdrCfg: palCfg, sdrLook: a.sdrLook, sdrFind: a.sdrFind, sdrHook: a.sdrHook, sdrLine: async (hz: number) => { const pal = this.host?.asker; return sdrFor(await a.sdrLine(hz), pal) }, hush: a.hush, power: a.power, watch: a.watch,
        ctl: (nr: number, id: string, v: number) => { sends(nr, id); return a.ctl(nr, id, v) }, ctlDo: (nr: number, id: string) => { sends(nr, id); return a.ctlDo(nr, id) },
        seek: a.seek, seekStop: a.seekStop, memRead: a.memRead, memWrite: a.memWrite, memRecall: a.memRecall, menuRead: a.menuRead, menuWrite: a.menuWrite, rotorAct: a.rotorAct, speed: a.speed, tuneCw: a.tuneCw,
        cw: (nr: number, t: string, wpm: number) => { if (wpm >= 5 && wpm <= 60) a.speed(nr, wpm); return this.cw(nr, String(t).slice(0, 400)) },
        paddle: (nr: number, e: El, lead: number) => this.paddle(nr, e, lead),
      },
    }, e => this.alert('warn', e))
    if (h.relay && h.pass) { this.tellHost({ relay: { s: 'wait' } }); this.post = new RelayPost(h.relay, h.pass, {
      keyOf: who => (who ? this.set.host.pals.find(p => p.id === who && p.may !== 'off')?.key : this.set.host.key), join: (p, who) => this.host?.join(p, who), knock: who => { const p = this.set.host.pals.find(x => x.id === who); if (p) this.host?.knock(p) },
    }, relay => { this.tellHost({ relay }); if (relay.s === 'on') this.host?.again() }); this.applyPals() }
  }
  /** Radios where a friend turned VOX on. Kept in the file, so a restart does not lose it. */
  private palVox: number[] = []
  private palCtl(nr: number, id: string) {
    if (this.rigs[nr - 1]?.ctl(id)?.g !== 'tx') return
    const why = this.host!.may()
    if (why) throw new Error(why)
    if (id === 'vox' && !this.palVox.includes(nr)) { this.palVox.push(nr); this.store.set('palVox', this.palVox) }
  }
  /** VOX goes off once the friend is gone. Nobody is at the radio, and it could go on sending by itself. */
  private palTidy(next: boolean) {
    // a friend who gets the radio does not get a live VOX with it either
    if (next) this.rigs.forEach((r, i) => { if (r?.vals.vox && !this.palVox.includes(i + 1)) this.palVox.push(i + 1) })
    if (!this.palVox.length) return
    const left = this.palVox.filter(nr => { const r = this.rigs[nr - 1]; if (!r?.s.connected) return true; try { r.setCtl('vox', 0); return false } catch { return true } })
    if (left.length !== this.palVox.length) { this.palVox = left; this.store.set('palVox', left) }
  }
  private applyPals() { this.post?.allow(this.set.host.pals.filter(p => p.may !== 'off').map(p => p.id)) }
  /** Sound blocks from our own window: the radio's sound for a guest, or ours for the station's radio. */
  sound(d: Buffer) { if (d[0] === RX) this.host?.rx(d); else this.far?.tx(d) }
  /** set by the server, sends sound to the window */
  toWindow: (d: Buffer) => void = () => {}

  // ---- a radio at another computer
  far: Far | null = null
  private farRig(nr: number, c: RigCfg, f: Far) { const r = new FarRig(nr, c, f); r.onNo = w => this.farNo(nr, w); return r }
  private farKeyer(nr: number, f: Far) { const k = new FarKeyer(this.set.keyers[nr - 1], nr, f); k.onNo = w => this.farNo(nr, w); return k }
  private farNo(nr: number, why: string) { if (this.txNow[nr - 1]) { this.emit('hush', { nr }); this.stopTx(nr) } if (why) this.alert('warn', why) }
  private meId = randomBytes(6).toString('base64url')
  private applyFar() {
    this.far?.close(); this.far = null
    const c = this.set.far
    if (!c.on || !c.key) { this.emit('far', { s: 'off' }); return }
    const f = this.far = new Far({ relay: c.relay && c.pass ? { at: c.relay, pass: c.pass } : undefined, hosts: c.relay && c.pass && isOwn(c.host || '127.0.0.1') ? [] : [c.host || '127.0.0.1'], port: c.port, key: c.key, me: this.meId, name: this.name, version: this.version, pal: id => (this.store.get<{ id: string; name: string }[]>('pals') ?? []).find(p => p.id === id)?.name ?? '' })
    let was: FarState['s'] = 'wait', had = false
    f.on('state', s => {
      this.emit('far', s); this.boxAim()
      if (was === 'on' && s.s !== 'on') for (const nr of [1, 2]) this.farNo(nr, '')
      // someone else got the radio in the middle of an over
      else if (had && !f.hands) for (const nr of [1, 2]) this.farNo(nr, '')
      was = s.s; had = f.hands
    })
    f.on('snap', x => { if (x.pals) this.store.set('pals', x.pals); const s = structuredClone(this.set); if (fitFar(s, x)) this.api.setSettings(s); this.applyAprs() })
    f.on('halt', (nr, why) => this.farNo(nr, why)); f.on('why', w => this.alert('warn', w)); f.on('say', w => this.alert('info', w))
    f.on('rx', d => this.toWindow(d))
    f.on('ev', (k, v) => {
      if (k === 'seek') this.emit('seek', v as Events['seek'])
      else if (k === 'sdr') this.emit('sdr', v as Events['sdr'])
      else if (k === 'sdrState') { this.farHook = !!(v as SdrState).hook; this.emit('sdrState', v as Events['sdrState']) }
      else if (k === 'tx' && f.hands) { const t = v as Events['tx']; if (!this.txNow[t.nr - 1] && (!t.on || t.text === 'Paddle')) this.emit('tx', t) }
    })
  }

  private atFar<T>(name: string, a: unknown[], ms?: number): Promise<T> { return this.far?.call<T>(name, a, ms) ?? Promise.reject(new Error('Not connected to the station')) }

  // ---- software radio
  /** the station is moving its dial to check on the SDR */
  private farHook = false
  sdr = new SdrDesk({
    cfg: () => this.set.sdr, dial: nr => { const r = this.radios()[nr - 1]; return !r ? 0 : r.vfo === 'B' ? r.freqB : r.freqA },
    busy: nr => this.radios()[nr - 1]?.ptt || this.txNow[nr - 1], line: l => this.emit('sdr', l), state: s => this.emit('sdrState', s), mode: nr => this.radios()[nr - 1]?.mode ?? '', model: nr => this.set.rigs[nr - 1]?.model ?? '',
    move: async (nr, hz) => {
      const r = this.rig(nr), at = () => (r.s.vfo === 'B' ? r.s.freqB : r.s.freqA)
      this.api.freq(nr, r.s.vfo === 'B' ? 'B' : 'A', hz)
      for (let k = 0; k < 30 && Math.abs(at() - hz) > 20; k++) await new Promise(f => setTimeout(f, 100))
      if (Math.abs(at() - hz) > 20) throw new Error('The dial did not move')
      // it can say so before it is there
      await new Promise(f => setTimeout(f, 500))
    },
    save: c => { void this.api.sdrCfg(c) },
  })

  // ---- APRS
  private aprs: AprsDesk
  tiles: Tiles
  /** Each computer asks the APRS server itself, so none of it has to go over the station link. */
  private applyAprs() {
    const c = this.set.aprs, away = this.set.far.on, x = this.far?.snap, typed = readAt(c.at)
    // the grid that counts is the one at the station. A friend does not get to see that.
    const grid = gridToLL((away ? x?.me?.grid : this.set.station.grid) ?? ''), mine = this.set.station.call, login = aprsLogin(mine, this.me)
    const why = !login ? 'Set your call first, in Settings, Call and address' : typed || grid || c.call ? '' : away && !x ? 'Waiting for the station, to know where it is' : away && x?.owner === false ? 'The owner of the station did not share where it is. Type a place for the middle of the map.' : away ? 'The station has no grid yet. Set it there, or type a place for the middle of the map.' : 'Set your grid first, in Settings, Call and address'
    this.aprs.set({ c, login, calls: [...new Set([mine, away ? x?.call ?? '' : ''].map(y => y.toUpperCase().split('/')[0]).filter(y => y.length > 2))], at: typed ?? grid, from: typed ? 'typed' : 'grid', why: why || undefined, version: this.version })
  }

  // ---- paddle
  private box: PaddleBox | null = null
  private boxUp = false
  private boxSaid = 0
  private boxGone = false
  /** tests put their own ports here */
  boxOpts: BoxOpts = {}
  /** Tells once that a board like the keyer was plugged in. Opening it unasked could key a radio on somebody else's board. */
  private async boxHint() {
    if (this.set.paddle.on || this.store.get('padTold')) return
    const used = this.portsUsed(), l = await (this.boxOpts.list ?? pads)().catch(() => [])
    if (this.set.paddle.on || !l.some(p => !used.has(p))) return
    this.store.set('padTold', true); this.alert('info', 'A board like the remote CW keyer is plugged in. Turn it on in Settings, Remote CW keyer.')
  }
  private portsUsed() { return new Set([...JSON.stringify({ ...this.set, paddle: 0 }).matchAll(/"path":("(?:[^"\\]|\\.)*")/g)].map(m => JSON.parse(m[1]) as string).filter(Boolean)) }
  private applyPaddle() {
    this.box?.close(); this.box = null; this.boxUp = false
    const c = this.set.paddle
    this.emit('paddle', NOBOX)
    this.boxGone = false
    if (!c.on) return
    const b = this.box = new PaddleBox(c.path, { taken: () => this.portsUsed(), ...this.boxOpts })
    b.on('state', s => { const was = this.boxUp; this.boxUp = s.s === 'on'; this.emit('paddle', s)
      if (this.boxUp && !was) { this.boxAim(); this.boxSpeed(); if (this.boxGone) this.alert('info', 'The CW keyer is connected again'); this.boxGone = false }
      if (was && !this.boxUp) { this.boxGone = true; this.alert('warn', s.why ?? 'The CW keyer was unplugged') }
    })
    b.on('key', d => this.emit('padKey', { down: d, at: Date.now(), wpm: b.s.v.W, out: !!b.s.takes && !this.set.paddle.practice })); b.on('text', t => this.emit('padText', t))
    b.on('el', e => { try { this.padEl(this.ui.active, e) } catch (x) { this.padSay(x) } })
  }
  private padSay(x: unknown) { if (Date.now() - this.boxSaid > 4000) { this.boxSaid = Date.now(); this.alert('warn', (x as Error).message) } }
  /** the arrow keys as a paddle */
  private arrows = new Arrows({
    no: () => this.arrowNo(),
    el: e => {
      if (this.set.paddle.arrows.practice) return true
      const no = this.arrowNo()
      try { if (no) throw new Error(no); this.paddle(this.ui.active, e, this.lead()); return true } catch (x) { this.padSay(x); return false }
    },
    key: (down, at, wpm) => this.emit('padKey', { down, at, wpm, out: !this.set.paddle.arrows.practice }),
    text: c => this.emit('padText', c),
  })
  private arrowSet() { const a = this.set.paddle.arrows; if (!a.on) this.arrows.clear(); this.arrows.set(a.sync ? this.wpm : a.wpm, a.b) }
  private arrowNo() {
    if (this.set.paddle.arrows.practice) return ''
    const nr = this.ui.active, m = this.radios()[nr - 1]?.mode ?? ''
    if (this.host?.guest) return 'Somebody operates this radio from another computer'
    if (this.set.far.on) { const why = !this.far?.up ? 'The station is not connected' : this.far.no() || (this.far.s.send ? '' : 'The station does not let you transmit'); if (why) return why }
    else if (!canPaddle(this.keyers[nr - 1])) return 'The paddle needs CW set to a DTR or RTS line, in Settings, CW'
    return group(m) === 'CW' ? '' : 'Put the radio in CW first'
  }
  /** The paddle is only ours while it can reach a radio. Otherwise the keyer types, so keying through a remote desktop still works. */
  private boxAim() { this.box?.take(this.set.paddle.practice || this.set.paddle.use && !this.host?.guest && (this.set.far.on ? !!this.far?.up && !!this.far.s.send && !this.far.no() : canPaddle(this.keyers[0]))) }
  private boxSpeed() { if (this.set.paddle.sync && this.box?.s.s === 'on' && this.wpm >= 5 && this.wpm <= 50 && this.box.s.v.W !== this.wpm) this.box.set('W', this.wpm, false) }
  private padEl(nr: number, e: El) { if (!this.set.paddle.practice && !this.host?.guest) this.paddle(nr, e, this.lead()) }
  private lead() { return this.set.far.on ? this.set.far.buffer : 40 }
  private paddles: (Paddle | null)[] = [null, null]
  private paddle(nr: number, e: El, lead: number) {
    const k = this.keyers[nr - 1]
    if (k instanceof FarKeyer) { k.paddle(e, lead); return }
    if (group(this.radios()[nr - 1].mode) !== 'CW') return
    if (!k?.ok || !canPaddle(k)) throw new Error('The paddle needs CW set to a DTR or RTS line, in Settings, CW')
    let p = this.paddles[nr - 1]
    if (!p) {
      const why = this.txNow[nr - 1] ? 'The radio is already sending' : this.gate(nr, 'CW')
      if (why) throw new Error(why)
      this.side(nr); this.ui.active = nr
      const me: Paddle = p = this.paddles[nr - 1] = new Paddle(k, Math.min(1000, Math.max(20, lead || 100)), { on: () => {}, off: () => { if (this.paddles[nr - 1] === me) { this.paddles[nr - 1] = null; this.mark(nr, false) } } })
      this.mark(nr, true, 'Paddle')
    }
    p.put(e)
  }

  // ---- voice from another computer
  mic: RemoteMic | null = null
  ui0 = ''
  applyMic() {
    this.mic?.close(); this.mic = null
    const m = this.set.remoteMic
    if (!m.on || !this.ui0) return
    if (!m.key) { this.set = { ...this.set, remoteMic: { ...m, key: randomBytes(18).toString('base64url') } }; this.store.set('settings', this.set); this.emit('settings', this.set) }
    const nr = () => (this.set.so === 'SO2R' ? this.ui.active : 1)
    let on = 0
    this.mic = new RemoteMic(m.port, this.set.remoteMic.key, this.ui0, {
      radio: () => this.radios()[nr() - 1], talking: () => !!on && this.talking === on,
      talk: v => {
        if (!v) { this.talkEnd(); on = 0; return '' }
        const n = nr(), r = this.radios()[n - 1]
        if (!this.set.audio.voiceOut[n - 1]) return 'Pick where voice plays to the radio first, in Settings, Sound, Voice messages'
        if (!this.rigs[n - 1] || !r.connected) return 'The radio is not connected'
        if (group(r.mode) !== 'PH') return `The radio is in ${r.mode}. Switch it to voice first`
        if (this.talking || this.txNow[n - 1]) return 'The station is already sending'
        this.talk(true, n)
        if (this.talking !== n) return 'The station did not let it send'
        on = n
        return ''
      },
      play: d => this.emit('mic', { nr: on, d: d.toString('base64') }), stop: () => this.emit('mic', { nr: on || 1 }),
    }, e => this.alert('warn', e))
  }

  // ---- spots
  private hookSpots() {
    this.spots.on('add', s => { this.spAdd.set(s.id, s); this.spDel.delete(s.id) })
    this.spots.on('del', ids => ids.forEach(i => { this.spDel.add(i); this.spAdd.delete(i) }))
    this.timers.push(setInterval(() => {
      if (!this.spAdd.size && !this.spDel.size) return
      this.emit('spots', { add: [...this.spAdd.values()], del: [...this.spDel] })
      if (this.set.udp.on && this.set.udp.spots) for (const s of this.spAdd.values()) { const c = this.eng?.check(s.call, s.band, s.mode); udpSend(this.set.udp.spots, spotXml(s, 'add', !c ? 'new qso' : c.dupe ? 'dupe' : c.newMults.length > 1 ? 'double mult' : c.newMults.length ? 'single mult' : 'new qso', this.name)) }
      this.spAdd.clear(); this.spDel.clear()
    }, 400))
  }
  addSpot(s: Spot, share = true) {
    const f = this.set.filter
    if (f.blackCalls.includes(s.call) || f.blackSpotters.includes(s.by.replace(/-.*$/, ''))) return
    if (f.randomize && s.src === 'cluster' && group(s.mode) === 'CW') s = { ...s, freq: s.freq + Math.round((Math.random() - 0.5) * 200) }
    const x = this.spots.add(s)
    if (!s.busy) { this.heard.push({ call: s.call, freq: s.freq, mode: s.mode, ts: s.ts, by: s.by, comment: s.comment }); if (this.heard.length > 60000) this.heard.splice(0, 10000) }
    const r = this.rigs[0]
    if ((r instanceof FlexRig || r instanceof TciRig) && x.n === 1) r.spot(x.call, x.freq, this.eng?.check(x.call, x.band, x.mode).newMults.length ? '#E0453A' : '#2F7FD8')
    if (share && this.net && this.set.net.shareSpots) this.net.all({ t: 'spot', s })
  }
  private clusterLine(id: string, name: string, text: string) {
    this.emit('line', { id, name, text })
    const s = parseSpot(text, Date.now(), this.set.plan)
    if (s) {
      const f = this.set.filter, by = this.cty.lookup(s.by.replace(/[-#].*$/, ''))
      if (f.spotterCont.length && by && !f.spotterCont.includes(by.cont)) return
      if (f.spotterPrefix.length && !f.spotterPrefix.some(p => s.by.startsWith(p) || by?.p === p)) return
      this.addSpot(s)
      return
    }
    const w = parseWwv(text, Date.now())
    if (w) { this.wwv = w; this.emit('wwv', w) }
  }

  // ---- WSJT-X
  private wsLogged(a: string, nr: number) {
    const r = parseAdif(a)[0]
    if (!r || !this.cur || !this.eng) return
    const f = fieldsFor(this.eng.def, this.eng.me).map(x => x.k)
    const q = adifToQso({ ...r, SRX_STRING: r.SRX_STRING ?? '' }, this.cur.id, f, randomUUID)
    if (!q) return
    if (r.SRX_STRING) { const t = r.SRX_STRING.trim().split(/\s+/); f.forEach((k, i) => { if (!q.x[k] && t[i]) q.x[k] = t[i] }) }
    // same contact already sent by a second copy of the message
    if (this.eng.byCall.get(q.call)?.some(o => Math.abs(o.ts - q.ts) < 30000 && o.band === q.band)) return
    this.saveQso({ ...q, exS: q.exS || this.eng.sent(q.nrS || 1), op: this.set.op || this.set.station.call, radio: nr, station: this.name, upd: Date.now() })
  }

  // ---- network
  private netState() {
    if (!this.net) return
    const [a, b] = this.radios(), tx = this.txNow[0] ? a : this.txNow[1] ? b : null
    const f = (r: RadioState) => (r.vfo === 'A' ? r.freqA : r.freqB)
    this.net.all({ t: 'state', s: { name: this.name, log: this.cur?.id ?? '', logName: this.cur?.name ?? '', call: this.set.station.call, op: this.ui.op || this.set.op, freq: f(a), freq2: this.set.so === 'SO2R' ? f(b) : 0, mode: shownMode(a), run: !!this.ui.run[0], role: this.set.net.role, passFreq: this.pass, tx: !!tx, txBand: tx ? bandOf(f(tx)) : '', txMode: tx ? group(tx.mode) : '', qsos: this.eng?.valid ?? 0, ver: this.version } })
  }
  private pass = 0
  private ant: (number | undefined)[] = [undefined, undefined]
  private offer(id: string) {
    if (!this.cur) return
    this.net?.send(id, { t: 'log', l: this.cur })
    this.net?.send(id, { t: 'have', log: this.cur.id, ids: Object.fromEntries(this.store.qsos(this.cur.id).map(q => [q.id, q.upd])), qtcs: Object.fromEntries(this.store.qtcs(this.cur.id).map(q => [q.id, q.upd])) })
  }
  private netMsg(from: string, m: NetMsg) {
    const n = this.net!, name = n.peers.get(from)?.name ?? ''
    switch (m.t) {
      case 'have': {
        if (!this.store.log(m.log)) return
        const mine = this.store.qsos(m.log), mq = this.store.qtcs(m.log), have = new Map(mine.map(q => [q.id, q.upd])), hq = new Map(mq.map(q => [q.id, q.upd]))
        const want = Object.entries(m.ids).filter(([i, u]) => (have.get(i) ?? -1) < u).map(([i]) => i), wq = Object.entries(m.qtcs).filter(([i, u]) => (hq.get(i) ?? -1) < u).map(([i]) => i)
        if (want.length || wq.length) n.send(from, { t: 'want', log: m.log, ids: want, qtcs: wq })
        for (const q of mine) if ((m.ids[q.id] ?? -1) < q.upd) n.send(from, { t: 'qso', q })
        for (const q of mq) if ((m.qtcs[q.id] ?? -1) < q.upd) n.send(from, { t: 'qtc', q })
        return
      }
      case 'want': { const w = new Set(m.ids), wq = new Set(m.qtcs); for (const q of this.store.qsos(m.log)) if (w.has(q.id)) n.send(from, { t: 'qso', q }); for (const q of this.store.qtcs(m.log)) if (wq.has(q.id)) n.send(from, { t: 'qtc', q }); return }
      case 'qso': if (this.store.log(m.q.log)) this.saveQso(m.q, from); return
      case 'qtc': if (this.store.log(m.q.log)) this.saveQtc(m.q, from); return
      case 'log': { const o = this.store.log(m.l.id); if (o && o.upd < m.l.upd) { this.store.putLog(m.l); if (this.cur?.id === m.l.id) this.reopen(); this.sendLogs() } if (!o) this.offers.set(from, [m.l, ...(this.offers.get(from) ?? []).filter(x => x.id !== m.l.id)]); return }
      case 'logs?': n.send(from, { t: 'logs', l: this.store.logs().slice(0, 12) }); return
      case 'logs': this.offers.set(from, m.l); return
      case 'sked': { const o = this.store.skeds().find(s => s.id === m.s.id); if (!o || o.upd < m.s.upd) { this.store.putSked(m.s); this.emit('skeds', this.store.skeds()) } return }
      case 'talk': this.emit('talk', { from: name, text: String(m.text).slice(0, 500), ts: Date.now() }); return
      case 'pass': this.emit('pass', { from: name, freq: m.freq, mode: m.mode, call: m.call, x: m.x }); return
      case 'stack': this.emit('stack', { from: name, call: m.call }); return
      case 'nr': if (m.n > 0) this.claims.add(`${m.band}|${m.n}`); else this.claims.delete(`${m.band}|${-m.n}`); return
      case 'nr0': this.claims.clear(); return
      case 'spot': this.addSpot({ ...m.s, src: m.s.src === 'self' ? 'net' : m.s.src }, false); return
      case 'cluster': this.clusterSend(m.cmd); return
      case 'help': this.alert('warn', `${name} needs help at the radio`); return
    }
  }
  private offers = new Map<string, LogInfo[]>()
  private saveQtc(q: Qtc, from?: string) { this.store.putQtc(q); if (q.log === this.cur?.id) { this.eng?.putQtc(q); this.emit('qtc', q) } this.net?.all({ t: 'qtc', q }, from) }
  private clusterSend(cmd: string, id?: string) { const up = [...this.nodes.values()].filter(n => n.state.up && n.c.id !== 'skim' && (!id || n.c.id === id)); const n = id ? up[0] : up.find(x => !/reversebeacon/.test(x.c.host)) ?? up[0]; if (!n) return false; n.send(cmd); this.emit('line', { id: n.c.id, name: 'me', text: '> ' + cmd }); return true }

  // ---- score, backup
  private lastScore = 0
  private lastSent = ''
  private scoreTick(force = false) {
    const s = this.set.score, e = this.eng
    if (!e || (!s.on && !force)) return
    if (!force && Date.now() - this.lastScore < s.minutes * 60000) return
    if (e.def.kind === 'general') return
    const x = scoreXml(e, this.version), key = `${e.valid}|${e.score_()}`
    this.lastScore = Date.now()
    if (this.set.udp.on && this.set.udp.score) udpSend(this.set.udp.score, x)
    if (key === this.lastSent && !force) return
    for (const u of s.urls.split(/\s+/).filter(Boolean)) {
      if (!/^https?:\/\//.test(u)) continue
      fetch(u, { method: 'POST', body: x, headers: { 'Content-Type': 'text/xml', ...(s.pass ? { Authorization: 'Basic ' + Buffer.from(`${s.user || this.set.station.call}:${s.pass}`).toString('base64') } : {}) }, signal: AbortSignal.timeout(20000) })
        .then(r => { if (r.ok) this.lastSent = key; this.emit('score', { ok: r.ok, text: r.ok ? 'Score posted' : `${new URL(u).host} answered ${r.status}`, ts: Date.now() }) })
        .catch(er => this.emit('score', { ok: false, text: `Could not reach ${new URL(u).host}: ${(er as Error).message}`, ts: Date.now() }))
    }
  }
  private lastBackup = ''
  private autoBackup() {
    const k = `${this.cur?.id}|${this.eng?.qsos.length}`
    if (k === this.lastBackup) return
    this.lastBackup = k
    this.backup()
  }
  backup() {
    const dir = this.set.backupDir || path.join(this.dir, 'backups'), f = path.join(dir, `hamdesk-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.db`)
    try {
      fs.mkdirSync(dir, { recursive: true })
      if (fs.existsSync(f)) return f
      this.store.backup(f)
      const old = fs.readdirSync(dir).filter(x => /^hamdesk-\d{4}-.*\.db$/.test(x)).sort()
      while (old.length > 20) fs.unlinkSync(path.join(dir, old.shift()!))
      return f
    } catch (e) { this.alert('error', 'Backup failed: ' + (e as Error).message); return '' }
  }

  private async grab(url: string) { const r = await fetch(url, { signal: AbortSignal.timeout(60000), headers: { 'User-Agent': 'HamDesk' } }); if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`); return Buffer.from(await r.arrayBuffer()) }

  /** Everything the window may ask for. */
  api = {
    boot: () => this.boot(),
    ui: (s: Partial<UiState>) => { Object.assign(this.ui, s); this.side(this.ui.active); this.radioUdp(false) },
    setSettings: (s: Settings) => {
      const o = this.set, d = (...k: (keyof Settings)[]) => k.some(x => JSON.stringify(o[x]) !== JSON.stringify(s[x]))
      const rig = d('rigs', 'keyers', 'ptt', 'so', 'otrsp', 'lpt', 'footswitch') || JSON.stringify([o.digi.fsk, o.digi.baud, o.digi.engine, o.digi.mmtty]) !== JSON.stringify([s.digi.fsk, s.digi.baud, s.digi.engine, s.digi.mmtty]), cl = d('clusters', 'skimmerPort') || o.station.call !== s.station.call, nt = d('net'), rot = d('rotors', 'rotorShare'), far = JSON.stringify([o.far.on, o.far.host, o.far.port, o.far.key, o.far.relay, o.far.pass]) !== JSON.stringify([s.far.on, s.far.host, s.far.port, s.far.key, s.far.relay, s.far.pass]), host = far || JSON.stringify([o.host.on, o.host.port, o.host.key, o.host.relay, o.host.pass]) !== JSON.stringify([s.host.on, s.host.port, s.host.key, s.host.relay, s.host.pass]), aux = d('wsjt', 'digi', 'udpIn', 'bridge', 'udp', 'so'), st = d('station')
      const role = nt && JSON.stringify({ ...o.net, role: 0, block: 0, shareSpots: 0 }) === JSON.stringify({ ...s.net, role: 0, block: 0, shareSpots: 0 })
      this.set = merge(defaults(DEFAULTS), s)
      this.store.set('settings', this.set)
      this.emit('settings', this.set)
      if (far) { for (const [id, x] of this.rotors) if (x.c.far) { x.close(); this.rotors.delete(id) } this.applyFar() }
      if (rig || far) this.applyRigs()
      if (far) this.sdr.restart(); else if (d('sdr')) this.sdr.changed(o.sdr, this.set.sdr)
      if (d('talk')) this.applyTalk()
      if (d('remoteMic')) this.applyMic()
      if (host) this.applyHost()
      else if (JSON.stringify(o.host.pals) !== JSON.stringify(s.host.pals)) { this.host?.friends(this.set.host.pals); this.applyPals() }
      if (cl) this.applyClusters()
      if (nt && !role) this.applyNet()
      if (aux) this.applyAux()
      if (rot || far) this.applyRotors()
      if (far || d('aprs') || o.station.call !== s.station.call || o.station.grid !== s.station.grid) this.applyAprs()
      if (o.paddle.on !== s.paddle.on || o.paddle.path !== s.paddle.path) this.applyPaddle()
      else if (rig || far || d('paddle')) { this.boxAim(); this.boxSpeed() }
      if (d('paddle')) this.arrowSet()
      if (!host && (d('rigs', 'rotors', 'so') || o.host.send !== s.host.send || o.station.call !== s.station.call)) this.host?.again()
      if (st && this.cur) { this.open(this.cur.id) }
    },
    ports: () => listPorts(),
    aprs: () => this.aprs.list(),
    /** friends of the station, ours or the one we are connected to */
    pals: (q: PalAsk): Promise<PalList> => (this.set.far.on ? this.far?.call<PalList>('pals', [q]) ?? Promise.reject(new Error('Not connected to the station')) : Promise.resolve().then(() => this.pals(q))),
    farTake: () => this.far?.takeOver(),
    farTurn: (q: TurnAsk): Promise<void> => this.atFar<void>('turn', [q]),

    newLog: (l: { contest: string; name: string; start: number; cat: LogInfo['cat']; exS: string; ops: string; soapbox: string; opts?: LogInfo['opts']; callHistory?: string }) => {
      const x = blankLog({ ...l, id: randomUUID(), upd: Date.now(), created: Date.now() })
      this.store.putLog(x); this.open(x.id); this.emit('cur', this.curData()); this.sendLogs(); this.net?.all({ t: 'log', l: x })
      return x.id
    },
    openLog: (id: string) => { const ok = this.open(id); this.emit('cur', this.curData()); if (ok && this.net) for (const p of this.net.peers.keys()) this.offer(p); return ok },
    updateLog: (p: Partial<LogInfo>) => { if (!this.cur) return; const l = { ...this.cur, ...p, id: this.cur.id, upd: Date.now() }; this.store.putLog(l); this.open(l.id); if (p.contest) this.emit('cur', this.curData()); else this.emit('info', l); this.sendLogs(); this.net?.all({ t: 'log', l }) },
    deleteLog: (id: string) => { const l = this.store.log(id); if (!l) return; this.store.putLog({ ...l, deleted: true, upd: Date.now() }); if (this.cur?.id === id) { this.cur = null; this.eng = null; this.store.set('cur', ''); this.emit('cur', null) } this.sendLogs() },
    wipeLog: () => { if (!this.cur) return 0; this.backup(); const n = this.eng?.qsos.length ?? 0; this.store.wipe(this.cur.id); this.reopen(); this.sendLogs(); return n },
    copyLog: (id: string) => { const l = this.store.log(id); if (!l) return ''; const nid = randomUUID(); this.store.tx(() => { this.store.putLog({ ...l, id: nid, name: l.name + ' copy', created: Date.now(), upd: Date.now() }); for (const q of this.store.qsos(id)) if (!q.deleted) this.store.putQso({ ...q, id: randomUUID(), log: nid }, false); for (const q of this.store.qtcs(id)) this.store.putQtc({ ...q, id: randomUUID(), log: nid }) }); this.sendLogs(); return nid },

    putQso: (q: Qso) => this.saveQso({ ...q, station: q.station || this.name }),
    putQsos: (a: Qso[]) => { for (const q of a) this.saveQso(q) },
    putQtc: (q: Qtc) => this.saveQtc(q),
    before: (call: string) => this.store.before(call).slice(0, 60),
    lookup: (q: Qso) => { if (this.set.udp.on && this.set.udp.lookup && this.eng) udpSend(this.set.udp.lookup, contactXml('lookupinfo', q, this.eng)) },
    claimNr: (band: string) => {
      if (!this.eng) return 1
      const b = this.eng.def.nrPerBand ? band : '*'
      let n = this.eng.nextSerial(band)
      while (this.claims.has(`${b}|${n}`)) n++
      this.claims.add(`${b}|${n}`); this.net?.all({ t: 'nr', band: b, n })
      return n
    },
    freeNr: (band: string, n: number) => { const b = this.eng?.def.nrPerBand ? band : '*'; this.claims.delete(`${b}|${n}`); this.net?.all({ t: 'nr', band: b, n: -n }) },
    resetNr: () => { this.claims.clear() },

    freq: (nr: number, vfo: 'A' | 'B', hz: number) => { this.seeks[nr - 1]?.leave(); if (!(hz > 0)) return; this.live(nr); const r = this.rigs[nr - 1]; if (r) r.setFreq(vfo, Math.round(hz)); else { const m = this.manual[nr - 1]; if (vfo === 'A') m.freqA = hz; else m.freqB = hz; this.emit('radio', { ...m }) } },
    /** With `go` it also moves there. Mode first, some radios shift the dial when it changes. */
    mode: (nr: number, mode: string, go?: { vfo: 'A' | 'B'; hz: number }) => { if (go) this.live(nr); this.seeks[nr - 1]?.stop(); this.putMode(nr, mode); if (go) this.api.freq(nr, go.vfo, go.hz); const r = this.rigs[nr - 1]; if (r) this.autos[nr - 1]?.hand(shownMode(r.s)) },
    /** Back to the mode of the band part, after one was picked by hand. */
    autoMode: (nr: number) => { this.autos[nr - 1]?.resume() },
    split: (nr: number, on: boolean, txHz?: number) => { const r = this.rigs[nr - 1], s = r?.s ?? this.manual[nr - 1]; const o = s.vfo === 'A' ? 'B' : 'A'; if (txHz) this.api.freq(nr, o, txHz); if (r) r.setSplit(on); else { this.manual[nr - 1].split = on; this.emit('radio', { ...this.manual[nr - 1] }) } },
    vfo: (nr: number, v: 'A' | 'B') => { const r = this.rigs[nr - 1]; if (r) r.setVfo(v); else { this.manual[nr - 1].vfo = v; this.emit('radio', { ...this.manual[nr - 1] }) } },
    swapVfo: (nr: number) => { const r = this.rigs[nr - 1]; if (r) r.swap(); else { const m = this.manual[nr - 1]; [m.freqA, m.freqB] = [m.freqB, m.freqA]; this.emit('radio', { ...m }) } },
    rit: (nr: number, hz: number, on: boolean) => this.rigs[nr - 1]?.setRit(hz, on),
    filter: (nr: number, narrow: boolean) => this.rigs[nr - 1]?.setFilter(narrow),
    antenna: (nr: number, n: number) => { this.ant[nr - 1] = n; this.rigs[nr - 1]?.setAnt(n); this.otrsp?.aux(nr, n); if (nr === this.ui.active) this.lpt?.antenna(n); this.radioUdp(false) },
    cat: (nr: number, kind: 'hex' | 'asc', text: string) => { const r = this.rigs[nr - 1]; if (!r) return; if (kind === 'hex') r.raw(Uint8Array.from(text.trim().split(/[\s,]+/).map(h => parseInt(h, 16)).filter(n => n >= 0 && n < 256))); else r.raw(text.replace(/<([0-9A-F]{2})>/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))) },
    restartRadios: () => this.applyRigs(),

    /** Asked every few seconds by an open radio control panel. */
    watch: (nr: number) => { this.rigs[nr - 1]?.watch() },
    /** The same for the software radio's waterfall. It runs at the station while we use one. */
    sdrWatch: (v: SdrView): SdrState | Promise<SdrState> => (this.set.far.on ? this.atFar<SdrState>('sdrWatch', [v]) : this.sdr.watch(v)),
    /** Reads the settings of the software radio, and changes them when there is something to change. */
    sdrCfg: (p?: Partial<SdrCfg>): SdrCfg | Promise<SdrCfg> => {
      if (this.set.far.on) return this.atFar<SdrCfg>('sdrCfg', p ? [p] : [])
      if (p) {
        const c = merge(this.set.sdr, p)
        if (p.tap) { c.known = true; if (c.tap === 'if' && !c.ifHz) { c.ifHz = ifOf(this.set.rigs[0].model) || 67899000; c.flip = flips(c.ifHz) } }
        this.api.setSettings({ ...structuredClone(this.set), sdr: c })
      }
      return this.set.sdr
    },
    sdrFind: (): Promise<{ found: SdrFound[]; why: string }> => (this.set.far.on ? this.atFar('sdrFind', []) : this.sdr.find()),
    /** Finds out how the SDR hangs on the radio. Moves the dial by up to 3 kHz and back. */
    sdrHook: (): Promise<{ ok: boolean; say: string }> => (this.set.far.on ? this.atFar('sdrHook', [], 90000) : this.sdr.hook()),
    sdrLine: (hz: number): SdrCfg | Promise<SdrCfg> => (this.set.far.on ? this.atFar<SdrCfg>('sdrLine', [hz]) : this.api.sdrCfg(this.sdr.lineUp(hz))),
    sdrLook: (): void | Promise<void> => (this.set.far.on ? this.atFar<void>('sdrLook', []) : this.sdr.restart()),
    ctl: (nr: number, id: string, v: number) => this.rig(nr).setCtl(id, v),
    ctlDo: (nr: number, id: string): { ok: boolean; why?: string } => {
      const r = this.rig(nr), c = r.ctl(id)
      if (!c) return { ok: false, why: 'This radio does not have that' }
      if (c.tx) { const why = this.gate(nr, r.s.mode); if (why) return { ok: false, why } }
      this.seeks[nr - 1]?.leave()
      return { ok: r.doCtl(id) }
    },
    seek: (nr: number, o: SeekOpt) => {
      const r = this.rig(nr)
      if (r.s.ptt || this.txNow[nr - 1]) throw new Error('The radio is sending')
      if (!r.s.connected) throw new Error('The radio is not answering')
      if (r instanceof FarRig && this.far) return this.far.call<void>('seek', [nr, o])
      if (!(o.hi > o.lo) || !(o.step > 0)) throw new Error('Set a range to look in')
      this.seeks[nr - 1]?.stop()
      const s = new Seek(r, o, x => { if (this.seeks[nr - 1] === s) this.emit('seek', { nr, ...x }) })
      this.seeks[nr - 1] = s
      s.run().catch(e => this.alert('error', 'Seek stopped: ' + (e as Error).message))
    },
    seekStop: (nr: number) => { this.seeks[nr - 1]?.stop(); if (this.rigs[nr - 1] instanceof FarRig) this.far?.tellIt('seekStop', nr) },
    memRead: async (nr: number, a: number, b: number) => { const r = this.rig(nr), out: MemCh[] = []; for (let n = a; n <= b; n++) { if (!r.s.connected) throw new Error('Lost the radio'); const m = await r.readMem(n); if (m) out.push(m) } return out },
    memWrite: (nr: number, m: MemCh) => this.rig(nr).writeMem(m),
    memRecall: (nr: number, n: number) => { this.seeks[nr - 1]?.leave(); this.autos[nr - 1]?.land(); this.rig(nr).recallMem(n) },
    menuRead: async (nr: number, l: number[]) => { const r = this.rig(nr), out: Record<number, string> = {}; for (const n of l) { if (!r.s.connected) throw new Error('Lost the radio'); const v = await r.readMenu(n); if (v !== null) out[n] = v } return out },
    menuWrite: (nr: number, n: number, raw: string) => { const m = MENU450.find(x => x.n === n); if (!m || m.ro || !/^[+-]?\d+$/.test(raw)) throw new Error('That item can only be changed on the radio'); return this.rig(nr).writeMenu(n, raw) },
    power: (nr: number, on: boolean) => {
      const r = this.rig(nr)
      if (!on && (r.s.ptt || this.txNow[nr - 1])) throw new Error('The radio is sending')
      this.seeks[nr - 1]?.leave(); r.power(on)
    },
    /** Looks for the radio by asking for its id at each speed. HamDesk lets go of its own ports first. */
    findRadio: async (nr: number, path: string) => {
      this.rigs[nr - 1]?.close(); this.rigs[nr - 1] = null
      try { return await findRadio(path ? [path] : (await listPorts()).map(p => p.path), !!path) } finally { this.applyRigs() }
    },

    cw: (nr: number, text: string) => this.cw(nr, text),
    stop: () => this.stopTx(),
    // typed codes, not while the same paddle comes in over USB
    paddle: (nr: number, e: El) => { if (!this.box?.s.takes) this.padEl(nr, e) },
    arrow: (k: 'dit' | 'dah', down: boolean) => { if (!down) this.arrows.release(k); else if (this.set.paddle.arrows.on) { this.arrowSet(); this.arrows.press(k) } },
    arrowStill: () => this.arrows.still(),
    arrowOff: () => this.arrows.clear(),
    boxSet: (k: BoxKey, v: number) => { if (!this.box) throw new Error('The keyer is not connected'); this.box.set(k, v) },
    boxScript: (k: keyof ScriptSet, v: string | number) => { if (!this.box) throw new Error('The keyer is not connected'); this.box.script(k, v) },
    boxReset: () => this.box?.reset(),
    boxOldOff: () => oldPageOff(this.boxOpts.page),
    speed: (nr: number, wpm: number) => { this.wpm = wpm; this.keyers[nr - 1]?.speed(wpm); this.boxSpeed() },
    tuneCw: (nr: number, on: boolean) => { if (on && this.sdr.hooking) throw new Error(HOOKING); this.keyers[nr - 1]?.tune(on); this.mark(nr, on, 'tune') },
    // a message that ends must not cut off someone who is talking
    ptt: (nr: number, on: boolean, mode: string) => (this.talking === nr ? { ok: !on, why: 'You are talking' } : this.ptt(nr, on, mode)),
    /** the talk key inside the window, not needed while the helper watches it */
    talkKey: (down: boolean) => { if (!this.hold?.up) this.talkKey(down) },
    holdTalk: (on: boolean, nr?: number) => this.talk(on, nr),
    /** RTTY keyed by hardware instead of tones from the sound card */
    fskSend: async (nr: number, text: string): Promise<{ ok: boolean; why?: string }> => {
      const f = this.fsk[nr - 1], d = this.set.digi
      if (!f?.ok) return { ok: false, why: 'The RTTY keying port is not open. Check it in Settings, Digital.' }
      const p = this.ptt(nr, true, 'RTTY')
      if (!p.ok) return p
      const ok = await f.send(text, { baud: d.baud, reverse: d.reverse, usos: d.usos })
      if (ok) this.ptt(nr, false, '')
      return { ok }
    },
    /** picks the antenna for a band and heading, and switches when it is another one */
    autoAnt: (nr: number, band: string, deg?: number) => { const a = pickAnt(this.set.antennas, band, deg); if (!a) return ''; if (this.ant[nr - 1] !== a.code) this.api.antenna(nr, a.code); return a.name },
    hush: (nr: number, on?: boolean) => { const r = this.rigs[nr - 1]; r?.hush(on); return !!r?.quiet },
    mmtty: async (nr: number, text: string) => { const m = this.mmtty[nr - 1]; if (!m?.up) return { ok: false, why: 'MMTTY is not running. Check the path in Settings, Digital.' }; const p = this.ptt(nr, true, 'RTTY'); if (!p.ok) return p; const ok = await m.send(text); this.ptt(nr, false, ''); return { ok } },
    otrsp: (c: string) => this.otrsp?.cmd(c),
    fldigi: (text: string) => this.fldigi?.send(text).then(() => true, () => false) ?? false,
    keyerOk: () => this.keyers.map(k => !!k?.ok),

    clusterSend: (cmd: string, id?: string) => this.clusterSend(cmd, id) || (this.net ? (this.net.all({ t: 'cluster', cmd }), true) : false),
    spot: (s: { call: string; freq: number; mode: string; comment: string; send: boolean }) => {
      const band = bandOf(s.freq)
      if (!band) return false
      this.addSpot({ id: `${s.call}|${band}|${group(s.mode)}`, call: s.call, freq: s.freq, band, mode: s.mode, ts: Date.now(), by: this.set.station.call, comment: s.comment, src: 'self' })
      return s.send ? this.clusterSend(`DX ${(s.freq / 1000).toFixed(1)} ${s.call} ${s.comment}`.trim()) : true
    },
    scopeSet: (nr: number, o: { fixed?: boolean; span?: number }) => this.rigs[nr - 1]?.scopeSet(o),
    markBusy: (freq: number, mode: string, label = 'In use') => { const band = bandOf(freq); if (band) this.addSpot({ id: `BUSY${Math.round(freq / 100)}|${band}|${group(mode)}`, call: label, freq, band, mode, ts: Date.now(), by: '', comment: '', src: 'self', busy: true }) },
    dropSpots: (f: { ids?: string[]; band?: string; keepSelf?: boolean; all?: boolean }) => this.spots.drop(s => (f.ids ? f.ids.includes(s.id) : (f.all || s.band === f.band) && !(f.keepSelf && s.src === 'self'))),

    spotHistory: (call: string, byMe = false) => this.heard.filter(h => (byMe ? h.by.replace(/[-#].*$/, '') === call : h.call === call)).slice(-200).reverse(),

    turn: (deg: number, band: string, id?: string) => { const a = pickAnt(this.set.antennas, band, deg); const r = (id && this.rotors.get(id)) || (a?.rotor && this.rotors.get(a.rotor)) || [...this.rotors.values()].find(x => x.c.bands.includes(band)) || (this.rotors.size === 1 ? [...this.rotors.values()][0] : undefined); r?.turn(deg, this.radios()[0].freqA); return !!r },
    rotorAct: (id: string, a: RotorAct) => this.rotor(id).act(a),
    /** An address or place name, from OpenStreetMap. Only asked when someone searches. */
    findPlace: async (q: string) => { const j = JSON.parse((await this.grab('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&accept-language=en&q=' + encodeURIComponent(q.slice(0, 120)))).toString()) as { lat: string; lon: string; display_name: string }[]; return j.length ? { lat: +j[0].lat, lon: +j[0].lon, name: j[0].display_name.split(',').map(x => x.trim()).filter(x => x && !/^\d/.test(x)).slice(0, 3).join(', ') } : null },
    /** The licence address of a US call, or null. */
    usCall: async (call: string) => { try { const j = JSON.parse((await this.grab('https://callook.info/' + encodeURIComponent(call) + '/json')).toString()) as { status: string; location?: { latitude: string; longitude: string; gridsquare: string } }, l = j.location; return j.status === 'VALID' && l && Number.isFinite(parseFloat(l.latitude)) ? { lat: +l.latitude, lon: +l.longitude, grid: l.gridsquare } : null } catch { return null } },
    /** Name and town for a typed call. */
    lookCall: (call: string) => this.book.look(call),
    callbooks: () => this.book.states(),
    /** solar numbers for the band conditions, null when there are none yet */
    sun: () => this.sun.get(this.wwv),
    callbookLogin: (k: Site, user: string, pass: string) => { if (k !== 'qrz' && k !== 'hamqth') throw new Error('No such callbook'); return this.book.login(k, user, pass) },
    stopRotor: () => { for (const r of this.rotors.values()) r.stop() },

    wsReply: (nr: number, id: string, d: RawDecode, mods = 0) => this.wsjt[nr - 1]?.send(wsReply(id, d, mods)),
    wsHalt: (nr: number, id: string) => this.wsjt[nr - 1]?.send(wsHalt(id, false)),
    wsText: (nr: number, id: string, t: string, send: boolean) => this.wsjt[nr - 1]?.send(wsFreeText(id, t, send)),
    wsColor: (nr: number, id: string, call: string, bg: string | null, fg: string | null) => this.wsjt[nr - 1]?.send(wsHighlight(id, call, bg, fg)),
    wsLaunch: () => { const p = this.set.wsjt.path; if (!p || !fs.existsSync(p)) return false; spawn(p, [], { detached: true, stdio: 'ignore' }).on('error', e => this.alert('error', e.message)).unref(); return true },

    talk: (text: string, to?: string) => { const m: NetMsg = { t: 'talk', text }; if (to) this.net?.send(to, m); else this.net?.all(m); this.emit('talk', { from: this.name, text, ts: Date.now(), mine: true }) },
    passTo: (to: string, freq: number, mode: string, call: string, x: Record<string, string>) => this.net?.send(to, { t: 'pass', to, freq, mode, call, x }),
    passFreq: (hz: number) => { this.pass = hz; this.netState() },
    stackTo: (to: string, call: string) => this.net?.send(to, { t: 'stack', to, call }),
    netHelp: () => this.net?.all({ t: 'help' }),
    netDrop: (id: string, block: boolean) => this.net?.drop(id, block),
    netResync: () => { if (this.net) for (const p of this.net.peers.keys()) this.offer(p) },
    resetNrAll: () => { this.claims.clear(); this.net?.all({ t: 'nr0' }) },
    netOffers: () => Object.fromEntries([...this.offers.entries()]),
    netJoin: (from: string, id: string) => { const l = this.offers.get(from)?.find(x => x.id === id); if (!l) return false; if (!this.store.log(id)) this.store.putLog(l); this.api.openLog(id); this.sendLogs(); return true },

    putSked: (s: Sked) => { this.store.putSked(s); this.emit('skeds', this.store.skeds()); this.net?.all({ t: 'sked', s }) },
    purgeSkeds: () => { if (this.cur) this.store.purgeSkeds(this.cur.id); this.emit('skeds', this.store.skeds()) },

    exportText: (kind: 'cabrillo' | 'adif' | 'text' | 'textband' | 'score' | 'edi' | 'history' | 'adifall', band?: string, only: { from?: number; to?: number; station?: string; op?: string } = {}): { name: string; text: string } | null => {
      const e = this.eng, c = this.set.station.call.replace(/\//g, '-') || 'log'
      if (!e) return null
      switch (kind) {
        case 'cabrillo': return { name: `${c}-${e.def.cab}.cbr`, text: cabrillo(e, this.version) }
        case 'adif': return { name: `${c}-${e.def.cab}.adi`, text: adif(e.qsos.filter(q => (!only.from || q.ts >= only.from) && (!only.to || q.ts < only.to) && (!only.station || q.station === only.station) && (!only.op || q.op === only.op)), e, this.version) }
        case 'adifall': return { name: `${c}-all.adi`, text: this.store.logs().map(l => { const x = new LogEngine(this.def(l.contest), l, this.set.station, this.cty); x.load(this.store.qsos(l.id)); return adif(x.qsos, x, this.version) }).map((t, i) => (i ? t.replace(/^[\s\S]*?<EOH>\r?\n/, '') : t)).join('') || '' }
        case 'text': return { name: `${c}-${e.def.cab}.txt`, text: genericText(e) }
        case 'textband': return { name: `${c}-${e.def.cab}-by-band.txt`, text: genericText(e, true) }
        case 'score': return { name: `${c}-${e.def.cab}-score.txt`, text: scoreText(e) }
        case 'edi': return { name: `${c}-${band}.edi`, text: edi(e, band ?? '2m') }
        case 'history': return { name: 'call-history.txt', text: writeHistory(this.store.hist(this.cur?.callHistory ?? '')) }
      }
    },
    importAdif: (text: string) => {
      if (!this.cur || !this.eng) return { added: 0, dup: 0, bad: 0 }
      const f = fieldsFor(this.eng.def, this.eng.me).map(x => x.k), seen = new Set(this.eng.qsos.map(q => `${q.call}|${q.band}|${Math.floor(q.ts / 60000)}|${group(q.mode)}`))
      let added = 0, dup = 0, bad = 0
      this.store.tx(() => { for (const r of parseAdif(text)) { const q = adifToQso(r, this.cur!.id, f, randomUUID); if (!q) { bad++; continue } const k = `${q.call}|${q.band}|${Math.floor(q.ts / 60000)}|${group(q.mode)}`; if (seen.has(k)) { dup++; continue } seen.add(k); this.store.putQso(q, false); added++ } })
      this.reopen(); this.sendLogs()
      return { added, dup, bad }
    },
    importDb: (b64: string) => this.importDb(Buffer.from(b64, 'base64')),
    importHistory: (name: string, text: string) => { const h = parseHistory(text); if (!h.rows.length) return { n: 0, contests: [] as string[] }; this.store.putHist(name, h.rows); this.emit('hist', this.store.histNames()); if (this.cur && (!this.cur.callHistory || h.contests.includes(this.cur.contest.replace('QSOP_', '')))) this.api.updateLog({ callHistory: name }); return { n: h.rows.length, contests: h.contests } },
    getHistory: (src: string): CallHist[] => (src ? this.store.hist(src) : []),
    dropHistory: (src: string) => { this.store.dropHist(src); this.emit('hist', this.store.histNames()) },
    historyFromLog: () => {
      if (!this.eng || !this.cur) return 0
      const map: Record<string, string> = { name: 'Name', sect: 'Sect', zone: this.eng.def.id.startsWith('CQWW') ? 'CqZone' : 'ITUZone', grid: 'Loc1', ck: 'CK', qth: 'Exch1', power: 'Power', state: 'State' }
      const src = this.cur.callHistory || 'From my logs', rows = new Map(this.store.hist(src).map(r => [r.call, r]))
      for (const q of this.eng.qsos) { const f = { ...rows.get(q.call)?.f }; for (const [k, v] of Object.entries(q.x)) if (v && !(k === 'nr')) f[map[k] ?? 'Exch1'] = v; rows.set(q.call, { call: q.call, f }) }
      this.store.putHist(src, [...rows.values()]); this.emit('hist', this.store.histNames()); if (!this.cur.callHistory) this.api.updateLog({ callHistory: src })
      return rows.size
    },
    importUdc: (text: string, secText?: string) => {
      let secs = secText ? parseSec(secText).map(s => s.code) : []
      const p = parseUdc(text, secs)
      if (!secs.length && p.secFile) { secs = LISTS[p.secFile.toLowerCase()] ?? this.store.get<Record<string, string[]>>('secs')?.[p.secFile.toLowerCase()] ?? [] }
      this.store.putUdc(p.def.id, text, secs); this.emit('udcs', this.udcs())
      return { id: p.def.id, name: p.def.name, notes: p.notes, needsSec: p.secFile && !secs.length ? p.secFile : '' }
    },
    importSec: (name: string, text: string) => { const s = parseSec(text).map(x => x.code); const all = this.store.get<Record<string, string[]>>('secs') ?? {}; all[name.replace(/\.sec$/i, '').toLowerCase()] = s; this.store.set('secs', all); for (const u of this.store.udcs()) { const p = parseUdc(u.txt); if (p.secFile?.toLowerCase() === name.replace(/\.sec$/i, '').toLowerCase()) this.store.putUdc(u.id, u.txt, s) } this.emit('udcs', this.udcs()); return s },
    dropUdc: (id: string) => { this.store.dropUdc(id); this.emit('udcs', this.udcs()) },

    updateCty: async () => { const b = await this.grab('https://www.country-files.com/bigcty/cty.dat'); const c = Cty.fromDat(b.toString('latin1')); if (c.ents.size < 300) throw new Error('That was not a country file'); fs.writeFileSync(path.join(this.dir, 'cty.dat'), b); this.cty = this.loadCty(); this.reopen(); this.emit('data', { cty: c.version }); return c.version },
    updateScp: async (src: 'scp' | 'clublog' = 'scp') => { const b = src === 'clublog' ? zlib.gunzipSync(await this.grab('https://cdn.clublog.org/clublog.scp.gz')) : await this.grab('https://www.supercheckpartial.com/MASTER.SCP'); const l = parseScp(b.toString('latin1')); if (l.length < 1000) throw new Error('That was not a check file'); fs.writeFileSync(path.join(this.dir, 'master.scp'), b); this.scp = l; this.emit('data', { scp: l.length }); return l.length },
    loadCtyText: (text: string) => { const c = Cty.fromDat(text); if (c.ents.size < 300) throw new Error('That does not look like a country file'); fs.writeFileSync(path.join(this.dir, 'cty.dat'), text, 'latin1'); this.cty = this.loadCty(); this.reopen(); this.emit('data', { cty: c.version || 'your file' }); return c.version },
    loadScpText: (text: string) => { const l = parseScp(text); if (l.length < 10) throw new Error('No calls in that file'); fs.writeFileSync(path.join(this.dir, 'master.scp'), text); this.scp = l; this.emit('data', { scp: l.length }); return l.length },
    addCallToCountry: (call: string, p: string) => { if (!this.cty.ents.has(p)) return false; const m = this.store.get<Record<string, string>>('ctyAdd') ?? {}; m[call.toUpperCase()] = p; this.store.set('ctyAdd', m); this.cty = this.loadCty(); this.reopen(); this.emit('data', { cty: 'edited' }); return true },

    wavs: () => { const out: string[] = []; const walk = (d: string) => { for (const f of fs.readdirSync(path.join(this.dir, 'wav', d), { withFileTypes: true })) { const p = d ? d + '/' + f.name : f.name; if (f.isDirectory()) walk(p); else if (/\.wav$/i.test(f.name)) out.push(p) } }; walk(''); return out },
    textFile: (name: string) => { try { return fs.readFileSync(this.safe('files', name.trim()), 'utf8') } catch { return '' } },
    saveWav: (name: string, b64: string) => { const f = this.safe('wav', name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.from(b64, 'base64')) },
    saveRec: (id: string, b64: string) => fs.writeFileSync(this.safe('rec', id + '.wav'), Buffer.from(b64, 'base64')),
    hasRec: (id: string) => fs.existsSync(this.safe('rec', id + '.wav')),
    tts: (text: string, x = 0.8, y = 0.5, z = 0.5) => new Promise<string>((ok, no) => {
      const a = this.set.audio
      if (!a.piper || !a.piperModel) return no(new Error('Set the Piper program and voice in Settings, Voice'))
      const name = `tts-${Buffer.from(text + x + y + z + a.piperModel).toString('base64url').slice(-60)}.wav`, f = this.safe('wav', 'tts/' + name)
      if (fs.existsSync(f)) return ok('tts/' + name)
      fs.mkdirSync(path.dirname(f), { recursive: true })
      const p = spawn(a.piper, ['--model', a.piperModel, '--output_file', f, '--length_scale', String(x), '--noise_scale', String(y), '--noise_w', String(z)], { stdio: ['pipe', 'ignore', 'ignore'] })
      p.on('error', no); p.on('close', c => (c === 0 ? ok('tts/' + name) : no(new Error('Piper could not make that voice')))); p.stdin.end(text + '\n')
    }),
    postScore: () => this.scoreTick(true),
    backup: () => this.backup(),
    checkUpdate: async () => { await this.updater?.check(true); return this.updater?.state ?? null },
    started: () => this.started?.() ?? null,
    here: () => { this.touched = Date.now() },
    laterUpdate: () => { this.updater?.later() },
    restartUpdate: () => { if (!this.updater) throw new Error('No update is ready'); this.updater.restart() },
    recover: (sinceMs: number) => { let n = 0; const seen = new Set<string>(); for (const j of this.store.journal()) { const q = JSON.parse(j.v) as Qso; if (j.kind !== 'qso' || seen.has(q.id) || q.log !== this.cur?.id || q.ts < sinceMs) continue; seen.add(q.id); if (!q.deleted && !this.store.qso(q.id)) { this.store.putQso(q, false); n++ } } this.reopen(); return n },
    openFolder: (which: '' | 'wav' | 'backups' | 'rec' = '') => { const p = path.join(this.dir, which); execFile(process.platform === 'win32' ? 'explorer' : process.platform === 'darwin' ? 'open' : 'xdg-open', [p], () => {}); return p },
  }

  safe(root: string, name: string) { const base = path.join(this.dir, root), f = path.resolve(base, name); if (f !== base && !f.startsWith(base + path.sep)) throw new Error('Bad file name'); return f }

  /** Reads contests and contacts out of a .s3db file from another logger. */
  private importDb(b: Buffer) {
    const f = path.join(this.dir, 'files', `import-${Date.now()}.s3db`)
    fs.writeFileSync(f, b)
    const res: { name: string; n: number }[] = []
    try {
      const db = new DatabaseSync(f, { readOnly: true })
      const rows = db.prepare('SELECT * FROM DXLOG').all() as Record<string, string | number | null>[]
      let inst: Record<string, string | number | null>[] = []
      try { inst = db.prepare('SELECT * FROM ContestInstance').all() as typeof inst } catch { /* old file */ }
      db.close()
      const low = (r: Record<string, unknown>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.toLowerCase(), v === null || v === undefined ? '' : String(v)])) as Record<string, string>
      const by = new Map<string, Record<string, string>[]>()
      for (const r of rows) { const x = low(r), k = x.contestnr || x.contestname; const l = by.get(k); if (l) l.push(x); else by.set(k, [x]) }
      const ins = inst.map(low)
      for (const [k, list] of by) {
        const i = ins.find(x => x.contestnr === k || x.contestid === k), cn = (i?.contestname || list[0].contestname || 'DX').toUpperCase()
        const def = contestById(cn) ?? contestById(cn.replace(/-/g, '')) ?? contestById('DX')!
        const l = blankLog({ id: randomUUID(), contest: def.id, name: `${def.name} ${list[0].ts.slice(0, 10)}`, start: Date.parse(list[0].ts.replace(' ', 'T') + 'Z') || Date.now(), exS: i?.sentexchange ?? '', ops: i?.operators ?? '' })
        const fk = fieldsFor(def, side(this.set.station.call || 'K1A', this.cty)).map(x => x.k)
        this.store.tx(() => {
          this.store.putLog(l)
          for (const r of list) {
            const kz = parseFloat(r.freq || r.rxfreq || '0'), hz = Math.round(kz * 1000), tx = Math.round(parseFloat(r.qsxfreq || r.txfreq || '0') * 1000) || hz
            const g: Record<string, string> = { nr: r.nr, zone: r.zn, sect: r.sect || r.exchange1, qth: r.exchange1 || r.sect, name: r.name, grid: r.gridsquare, ck: r.ck, prec: r.prec, power: r.power || r.exchange1, comment: r.comment, misc: r.misctext, exch: r.exchange1, age: r.exchange1, cls: r.exchange1, iota: r.exchange1 }
            const x: Record<string, string> = {}
            for (const n of fk) if (g[n] && g[n] !== '0') x[n] = g[n]
            const band = bandOf(hz)
            if (!r.call || !band) continue
            this.store.putQso({ id: randomUUID(), log: l.id, ts: Date.parse(r.ts.replace(' ', 'T') + 'Z'), call: r.call.toUpperCase(), band, mode: r.mode || 'CW', rx: hz, tx, rstS: r.snt, rstR: r.rcv, nrS: +r.sentnr || 0, exS: (i?.sentexchange ?? '').replace(/\b001\b/, r.sentnr), x, op: r.operator, run: r.isrunqso === '1', radio: +r.radionr || 1, station: r.netbiosname, myQth: r.roverlocation || undefined, upd: Date.now() }, false)
          }
        })
        res.push({ name: l.name, n: list.length })
      }
    } finally { fs.rmSync(f, { force: true }) }
    this.sendLogs()
    return res
  }

  /** Why this is a bad moment to restart, or empty. */
  noRestart() {
    const min = 60000, idle = Date.now() - this.touched
    if (this.talking || this.txNow.some(Boolean) || this.radios().some(r => r.ptt)) return 'The radio is sending'
    if (this.host?.busy(30 * min)) return 'Someone is using this station'
    if ([...this.rotors.values()].some(r => r.s.online && r.s.st !== 'idle')) return 'The rotor is turning'
    if (this.seeks.some(s => s?.on) || this.sdr.hooking || this.farHook) return 'HamDesk is moving the dial'
    if (Date.now() - this.logged < 30 * min) return 'You logged a contact in the last half hour'
    if (this.ui.busy && idle < 120 * min) return this.ui.busy
    // someone at a station far away may just be listening
    if (idle < (this.far?.up ? 30 : 10) * min) return 'You used HamDesk a moment ago'
    return ''
  }
  soonRestart(version: string) { this.host?.all(`The station restarts in a minute for HamDesk ${version}. It comes back by itself.`) }
  /** The window is gone, so nobody can let go of the button. */
  left() { if (this.talking && !this.hold?.up) this.talkEnd(); if (this.far) for (const nr of [1, 2]) if (this.txNow[nr - 1]) this.stopTx(nr) }
  close() { this.aprs.close(); this.sdr.close(); this.arrows.close(); this.box?.close(); this.box = null; this.mic?.close(); this.mic = null; this.host?.close(); this.host = null; this.post?.close(); this.post = null; this.paddles.forEach(p => p?.stop()); this.timers.forEach(clearInterval); this.autos.forEach(a => a?.close()); this.stopTx(); this.hold?.close(); this.lpt?.close(); this.mmtty.forEach(m => m?.close()); this.keyers.forEach(k => k?.close()); this.rigs.forEach(r => r?.close()); for (const n of this.nodes.values()) n.close(); this.net?.close(); this.rotorShare?.close(); for (const r of this.rotors.values()) r.close(); this.wsjt.forEach(w => w?.close()); this.shares.forEach(s => s.close()); this.fldigi?.close(); this.udpIn.forEach(u => u.close()); this.otrsp?.close(); this.far?.close(); this.store.close() }
}
export type Api = Hub['api']
