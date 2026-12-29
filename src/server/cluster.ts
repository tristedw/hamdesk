import net from 'node:net'
import { EventEmitter } from 'node:events'
import type { ClusterCfg } from '../core/settings.ts'
import type { Spot } from '../core/types.ts'
import { callCost } from '../core/call.ts'

export interface NodeState { id: string; name: string; up: boolean; error?: string }

export class ClusterNode extends EventEmitter<{ line: [string]; state: [NodeState] }> {
  private s?: net.Socket
  private buf = ''
  private dead = false
  private re?: NodeJS.Timeout
  private ka?: NodeJS.Timeout
  private logged = false
  private tries = 0
  state: NodeState
  constructor(public c: ClusterCfg, private login: string) { super(); this.state = { id: c.id, name: c.name, up: false }; this.open() }
  private set(up: boolean, error?: string) { this.state = { ...this.state, up, error }; this.emit('state', this.state) }
  private open() {
    if (this.dead) return
    this.logged = false
    const s = net.connect(this.c.port, this.c.host)
    this.s = s
    s.setKeepAlive(true, 60000)
    s.on('connect', () => { this.tries = 0; this.set(true); if (this.c.keepalive > 0) this.ka = setInterval(() => this.send(''), this.c.keepalive * 60000) })
    s.on('data', d => this.data(d as Buffer))
    s.on('error', e => { this.state.error = e.message })
    s.on('close', () => { clearInterval(this.ka); this.set(false, this.state.error); if (!this.dead) this.re = setTimeout(() => this.open(), Math.min(60000, 3000 * 2 ** this.tries++)) })
  }
  private data(d: Buffer) {
    // telnet options: refuse everything
    const out: number[] = []
    for (let i = 0; i < d.length; i++) {
      if (d[i] === 255 && i + 1 < d.length) { const c = d[i + 1]; if (c >= 251 && c <= 254) { this.s?.write(Buffer.from([255, c === 253 || c === 254 ? 252 : 254, d[i + 2] ?? 0])); i += 2 } else i++; continue }
      if (d[i] !== 7 && d[i] !== 0) out.push(d[i])
    }
    this.buf += Buffer.from(out).toString('latin1')
    if (!this.logged && /(login|call\s*sign|call|please enter your call)[^\n]*[:>]\s*$/i.test(this.buf)) {
      this.logged = true
      this.send(this.c.login || this.login)
      const init = this.c.init.split(/[\n;]/).map(x => x.trim()).filter(Boolean)
      init.forEach((x, i) => setTimeout(() => this.send(x), 2000 + i * 700))
      this.emit('line', this.buf.trim()); this.buf = ''
    }
    const L = this.buf.split(/\r\n|\n|\r/)
    this.buf = L.pop() ?? ''
    for (const l of L) if (l.trim()) this.emit('line', l)
  }
  send(t: string) { if (this.state.up) this.s?.write(t + '\r\n') }
  close() { this.dead = true; clearTimeout(this.re); clearInterval(this.ka); this.s?.destroy(); this.removeAllListeners() }
}

export type StoredSpot = Spot & { n: number; bust?: string; skims?: number }

/** All live spots, one per call, band and mode. */
export class SpotBook extends EventEmitter<{ add: [StoredSpot]; del: [string[]] }> {
  m = new Map<string, StoredSpot>()
  add(s: Spot): StoredSpot {
    const old = this.m.get(s.id)
    const moved = old && Math.abs(old.freq - s.freq) > 400
    const by = new Set((old && !moved ? old.by.split(' ') : []).concat(s.by))
    const x: StoredSpot = { ...s, n: by.size, by: [...by].slice(-6).join(' '), src: old?.src === 'self' && s.src !== 'self' && !moved ? 'self' : s.src }
    if (old?.src === 'cluster' && s.src === 'rbn' && !moved) { x.src = 'cluster'; x.comment = old.comment || s.comment; x.qsx = s.qsx ?? old.qsx }
    // a lone spot next to a well spotted similar call is probably a busted copy
    if (s.src !== 'self') for (const o of this.m.values()) {
      if (o.id === s.id || o.band !== s.band || Math.abs(o.freq - s.freq) > 500) continue
      if (callCost(o.call, s.call) > 1) continue
      if (o.n >= 3 && x.n === 1) x.bust = o.call
      else if (x.n >= 3 && o.n === 1 && !o.bust) { o.bust = x.call; this.emit('add', o) }
    }
    this.m.set(s.id, x)
    this.emit('add', x)
    return x
  }
  drop(f: (s: StoredSpot) => boolean) { const ids: string[] = []; for (const [k, s] of this.m) if (f(s)) { this.m.delete(k); ids.push(k) } if (ids.length) this.emit('del', ids); return ids }
  sweep(minutes: number, now = Date.now()) { this.drop(s => now - s.ts > minutes * 60000); if (this.m.size > 8000) { const a = [...this.m.values()].sort((x, y) => x.ts - y.ts).slice(0, this.m.size - 7000); const kill = new Set(a.map(s => s.id)); this.drop(s => kill.has(s.id)) } }
}
