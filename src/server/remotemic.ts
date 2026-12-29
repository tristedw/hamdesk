import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { createHash, timingSafeEqual } from 'node:crypto'
import { WebSocketServer, WebSocket } from 'ws'
import type { RadioState } from '../core/types.ts'

export interface MicTo {
  radio: () => RadioState
  /** true while this computer is sending what we play */
  talking: () => boolean
  /** returns why not, or an empty string */
  talk: (on: boolean) => string
  play: (d: Buffer) => void
  stop: () => void
}
const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/
/** The page is made for a tunnel, so it only listens on this computer. */
export class RemoteMic {
  up = false
  private srv: http.Server
  private wss = new WebSocketServer({ noServer: true, maxPayload: 16384 })
  private who: WebSocket | null = null
  private mine = false
  private last = 0
  private tail?: NodeJS.Timeout
  private tick: NodeJS.Timeout
  constructor(readonly port: number, private key: string, ui: string, private to: MicTo, onErr: (e: string) => void, private o = { quiet: 700, tail: 300 }) {
    const file = path.join(path.resolve(ui), 'mic.html')
    this.srv = http.createServer((q, s) => {
      if (!local.test(q.headers.host ?? '')) { s.writeHead(403).end(); return }
      if (q.method !== 'GET') { s.writeHead(405).end(); return }
      if ((q.url ?? '/').split('?')[0] !== '/') { s.writeHead(404).end(); return }
      fs.readFile(file, 'utf8', (e, t) => {
        if (e) { s.writeHead(404).end(); return }
        const own = [...t.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)].map(m => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`).join(' ')
        s.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Encoding': 'gzip', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': `default-src 'none'; script-src ${own || "'none'"} blob:; style-src 'unsafe-inline'; font-src data:; img-src data:; connect-src 'self' ws:; frame-ancestors 'none'` }).end(gzipSync(t))
      })
    })
    this.srv.on('upgrade', (q, sk, head) => {
      const h = q.headers.host ?? ''
      if (!local.test(h) || q.headers.origin !== `http://${h}`) { sk.destroy(); return }
      this.wss.handleUpgrade(q, sk, head, w => this.join(w))
    })
    this.srv.on('error', e => onErr((e as NodeJS.ErrnoException).code === 'EADDRINUSE' ? `Another program uses port ${port}, so the remote mic is off` : `Remote mic: ${e.message}`))
    this.srv.listen(port, '127.0.0.1', () => { this.up = true })
    this.tick = setInterval(() => this.watch(), 100)
  }
  private same(k: unknown) { const a = Buffer.from(String(k ?? '')), b = Buffer.from(this.key); return !!this.key && a.length === b.length && timingSafeEqual(a, b) }
  private join(w: WebSocket) {
    let ok = false, echo = false
    const slow = setTimeout(() => { if (!ok) w.close() }, 5000)
    w.on('error', () => {})
    w.on('close', () => { clearTimeout(slow); if (this.who === w) { this.end(); this.who = null } })
    w.on('message', (d, bin) => {
      if (bin) {
        if (!ok || this.who !== w) return
        if (echo) { if (w.bufferedAmount < 200000) w.send(d); return }
        if (this.mine && !this.tail) { this.last = Date.now(); this.to.play(d as Buffer) }
        return
      }
      let m: { k?: string; key?: string; on?: boolean }
      try { m = JSON.parse(d.toString()) } catch { return }
      if (m?.k === 'hi') {
        if (!this.same(m.key)) { setTimeout(() => { this.say(w, { k: 'no' }); w.close() }, 500); return }
        ok = true
        // the newest page wins
        if (this.who && this.who !== w) { this.end(); this.say(this.who, { k: 'moved' }); this.who.close() }
        this.who = w; this.state()
      } else if (!ok || this.who !== w) return
      else if (m?.k === 'echo') { if (!this.mine) echo = !!m.on }
      else if (m?.k === 'talk') {
        if (!m.on) { if (this.mine && !this.tail) this.tail = setTimeout(() => this.end(), this.o.tail); return }
        echo = false
        if (this.mine && this.tail) { clearTimeout(this.tail); this.tail = undefined; this.last = Date.now(); return }
        if (this.mine) return
        const why = this.to.talk(true)
        if (why) { this.say(w, { k: 'why', why }); return }
        this.mine = true; this.last = Date.now(); this.state()
      }
    })
  }
  /** Stops sending when the sound stops coming, so a dead link never leaves the radio on. */
  private watch() {
    if (!this.mine) return
    if (!this.to.talking()) { this.over(); this.say(this.who, { k: 'why', why: 'Stopped at the station' }) }
    else if (Date.now() - this.last > this.o.quiet && !this.tail) { this.end(); this.say(this.who, { k: 'why', why: 'The sound stopped coming, so the radio stopped sending' }) }
  }
  private over() { clearTimeout(this.tail); this.tail = undefined; this.mine = false; this.to.stop(); this.state() }
  private end() { if (!this.mine) return; if (this.to.talking()) this.to.talk(false); this.over() }
  private say(w: WebSocket | null, m: object) { if (w?.readyState === 1) w.send(JSON.stringify(m)) }
  state() { const r = this.to.radio(); this.say(this.who, { k: 'state', radio: r.name, up: r.connected, freq: r.vfo === 'B' ? r.freqB : r.freqA, mode: r.mode, tx: this.mine }) }
  close() { clearInterval(this.tick); this.end(); for (const w of this.wss.clients) w.terminate(); this.srv.close(); this.srv.closeAllConnections() }
}
