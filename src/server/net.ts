import net from 'node:net'
import dgram from 'node:dgram'
import os from 'node:os'
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { LogInfo, Qso, Qtc, Sked, Spot } from '../core/types.ts'

export interface PeerInfo { id: string; name: string; host: string; up: boolean; log: string; logName: string; call: string; op: string; freq: number; freq2: number; mode: string; run: boolean; role: string; passFreq: number; tx: boolean; txBand: string; txMode: string; msg: string; offset: number; qsos: number; ver: string }
export type NetMsg =
  | { t: 'state'; s: Partial<PeerInfo> } | { t: 'have'; log: string; ids: Record<string, number>; qtcs: Record<string, number> } | { t: 'want'; log: string; ids: string[]; qtcs: string[] }
  | { t: 'qso'; q: Qso } | { t: 'qtc'; q: Qtc } | { t: 'sked'; s: Sked } | { t: 'log'; l: LogInfo } | { t: 'logs?' } | { t: 'logs'; l: LogInfo[] }
  | { t: 'talk'; text: string; to?: string } | { t: 'pass'; freq: number; mode: string; call: string; x: Record<string, string>; to: string } | { t: 'stack'; call: string; to: string } | { t: 'nr'; band: string; n: number }
  | { t: 'spot'; s: Spot } | { t: 'cluster'; cmd: string } | { t: 'time'; a: number; b?: number } | { t: 'help' } | { t: 'nr0' }

interface Conn { s: net.Socket; id: string; name: string; ok: boolean; mine: string; out: boolean; host: string }

/** Station to station link. Every computer talks to every other one, logs merge by newest edit. */
export class Net extends EventEmitter<{ msg: [string, NetMsg]; peers: []; up: [string]; log: [string] }> {
  readonly id: string
  peers = new Map<string, PeerInfo>()
  private conns = new Map<string, Conn>()
  private srv?: net.Server
  private udp?: dgram.Socket
  private t?: NodeJS.Timeout
  private dialing = new Set<string>()
  blocked = new Set<string>()
  constructor(private o: { id: string; name: string; key: string; port: number; peers: string; ver: string }) { super(); this.id = o.id; this.start() }

  private start() {
    this.srv = net.createServer(s => this.wire(s, false))
    this.srv.on('error', e => this.emit('log', `Network port ${this.o.port}: ${e.message}`))
    this.srv.listen(this.o.port)
    const u = dgram.createSocket({ type: 'udp4', reuseAddr: true })
    this.udp = u
    u.on('error', () => {})
    u.on('message', (m, r) => { try { const d = JSON.parse(m.toString()); if (d.app === 'hamdesk' && d.id !== this.id && !this.conns.has(d.id) && this.id < d.id) this.dial(r.address, d.port) } catch { /* not ours */ } })
    u.bind(this.o.port, () => u.setBroadcast(true))
    const tick = () => {
      const b = Buffer.from(JSON.stringify({ app: 'hamdesk', id: this.id, name: this.o.name, port: this.o.port }))
      for (const a of broadcasts()) u.send(b, this.o.port, a, () => {})
      for (const p of this.o.peers.split(/[\s,;]+/).filter(Boolean)) { const [h, port] = p.split(':'); if (![...this.conns.values()].some(c => c.host === h && c.ok)) this.dial(h, +port || this.o.port) }
      const now = Date.now()
      for (const id of this.conns.keys()) this.send(id, { t: 'time', a: now })
    }
    setTimeout(tick, 200)
    this.t = setInterval(tick, 5000)
  }
  private dial(host: string, port: number) {
    const k = host + ':' + port
    if (this.dialing.has(k)) return
    this.dialing.add(k)
    const s = net.connect(port, host)
    const done = () => this.dialing.delete(k)
    s.setTimeout(6000, () => { if (![...this.conns.values()].some(c => c.s === s)) s.destroy() })
    s.on('close', done)
    s.on('connect', () => this.wire(s, true, host))
    s.on('error', () => {})
  }
  private mac(nonce: string, id: string) { return createHmac('sha256', this.o.key || 'hamdesk').update(nonce + '|' + id).digest('hex') }
  private wire(s: net.Socket, out: boolean, host = s.remoteAddress?.replace('::ffff:', '') ?? '') {
    const c: Conn = { s, id: '', name: '', ok: false, mine: randomBytes(16).toString('hex'), out, host }
    let buf = ''
    s.setNoDelay(true)
    const raw = (o: unknown) => { if (s.writable) s.write(JSON.stringify(o) + '\n') }
    raw({ hi: this.id, name: this.o.name, nonce: c.mine })
    s.on('error', () => {})
    s.on('data', d => {
      buf += d.toString('utf8')
      if (!c.ok && buf.length > 4096) return s.destroy()
      if (buf.length > 32e6) return s.destroy()
      for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
        const l = buf.slice(0, i); buf = buf.slice(i + 1)
        let m: { hi?: string; name?: string; nonce?: string; mac?: string } & NetMsg
        try { m = JSON.parse(l) } catch { return s.destroy() }
        if (!c.ok) {
          if (m.hi && m.nonce) {
            if (m.hi === this.id || this.blocked.has(m.hi)) return s.destroy()
            c.id = String(m.hi); c.name = String(m.name ?? '').slice(0, 40)
            raw({ mac: this.mac(m.nonce, this.id) })
          } else if (m.mac && c.id) {
            const want = Buffer.from(this.mac(c.mine, c.id)), got = Buffer.from(String(m.mac))
            if (want.length !== got.length || !timingSafeEqual(want, got)) { this.emit('log', `${c.name} has a different network password`); return s.destroy() }
            const dup = this.conns.get(c.id)
            if (dup) return s.destroy()
            c.ok = true
            this.conns.set(c.id, c)
            this.peers.set(c.id, { id: c.id, name: c.name, host: c.host, up: true, log: '', logName: '', call: '', op: '', freq: 0, freq2: 0, mode: '', run: false, role: '', passFreq: 0, tx: false, txBand: '', txMode: '', msg: '', offset: 0, qsos: 0, ver: '' })
            this.emit('up', c.id); this.emit('peers')
          } else return s.destroy()
          continue
        }
        this.recv(c, m)
      }
    })
    s.on('close', () => { if (c.ok && this.conns.get(c.id) === c) { this.conns.delete(c.id); const p = this.peers.get(c.id); if (p) { p.up = false; p.tx = false } this.emit('peers') } })
  }
  private recv(c: Conn, m: NetMsg) {
    const p = this.peers.get(c.id)!
    if (m.t === 'state') { Object.assign(p, m.s, { id: c.id, host: c.host, up: true }); this.emit('peers'); return }
    if (m.t === 'time') { if (m.b === undefined) this.send(c.id, { t: 'time', a: m.a, b: Date.now() }); else { const now = Date.now(); p.offset = Math.round(m.b - (m.a + now) / 2) } return }
    this.emit('msg', c.id, m)
  }
  send(id: string, m: NetMsg) { const c = this.conns.get(id); if (c?.s.writable) c.s.write(JSON.stringify(m) + '\n') }
  all(m: NetMsg, but?: string) { for (const id of this.conns.keys()) if (id !== but) this.send(id, m) }
  drop(id: string, block: boolean) { if (block) this.blocked.add(id); else this.blocked.delete(id); this.conns.get(id)?.s.destroy() }
  /** Is another station sending right now in a way our rule forbids? */
  clash(rule: 'none' | 'band' | 'bandmode' | 'any', band: string, mode: string) {
    if (rule === 'none') return null
    for (const p of this.peers.values()) if (p.up && p.tx && (rule === 'any' || (p.txBand === band && (rule === 'band' || p.txMode === mode)))) return p
    return null
  }
  close() { clearInterval(this.t); this.udp?.close(); this.srv?.close(); for (const c of this.conns.values()) c.s.destroy(); this.removeAllListeners() }
}

function broadcasts() {
  const out = new Set<string>(['255.255.255.255'])
  for (const a of Object.values(os.networkInterfaces()).flat()) if (a && a.family === 'IPv4' && !a.internal) { const ip = a.address.split('.').map(Number), m = a.netmask.split('.').map(Number); out.add(ip.map((x, i) => (x & m[i]) | (~m[i] & 255)).join('.')) }
  return out
}
