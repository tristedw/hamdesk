import dgram from 'node:dgram'
import net from 'node:net'
import http from 'node:http'
import { EventEmitter } from 'node:events'
import type { PortCfg } from '../core/settings.ts'
import { decodeWsjt, type WsMsg } from '../core/wsjt.ts'
import type { Rig } from './rigs.ts'
import { Link } from './link.ts'

const out = dgram.createSocket('udp4')
out.on('error', () => {})
out.bind(0, () => out.setBroadcast(true))
out.unref()
/** "host:port host:port" */
export function udpSend(targets: string, data: string | Uint8Array) {
  for (const t of targets.split(/[\s,]+/).filter(Boolean)) { const i = t.lastIndexOf(':'); const p = +t.slice(i + 1); if (i > 0 && p > 0 && p < 65536) out.send(data, p, t.slice(0, i), () => {}) }
}

/** SO2R boxes that speak OTRSP, MK2R in OTRSP mode too. */
export class Otrsp {
  l: Link
  private last = ''
  /** mk: speak the MK2R commands from its manual instead */
  constructor(p: PortCfg, private mk = false) { this.l = new Link({ serial: p }) }
  cmd(s: string) { this.l.write(s + '\r') }
  aux(nr: number, n: number) { this.cmd(`${this.mk ? 'AS' : 'AUX'}${nr}${n}`) }
  focus(tx: number, rx: number, stereo: boolean) { const k = this.mk ? `FT${tx}|FR${stereo ? 'S' : rx}` : `TX${tx}|RX${rx}${stereo ? 'S' : ''}`; if (k === this.last) return; this.last = k; for (const c of k.split('|')) this.cmd(c) }
  close() { this.l.close() }
}

export class WsjtPort extends EventEmitter<{ msg: [WsMsg] }> {
  private s: dgram.Socket
  private from?: dgram.RemoteInfo
  constructor(port: number, group: string) {
    super()
    this.s = dgram.createSocket({ type: 'udp4', reuseAddr: true })
    this.s.on('error', () => {})
    this.s.on('message', (d, r) => { const m = decodeWsjt(d); if (m) { this.from = r; this.emit('msg', m) } })
    this.s.bind(port, () => { if (/^2(2[4-9]|3\d)\./.test(group)) try { this.s.addMembership(group) } catch { /* no multicast here */ } })
  }
  send(b: Uint8Array) { if (this.from) this.s.send(b, this.from.port, this.from.address) }
  close() { this.s.close(); this.removeAllListeners() }
}

/** Lets WSJT-X, fldigi and others share our radio as "Hamlib NET rigctl". */
export class RigServer {
  private s: net.Server
  private pkt = false
  constructor(port: number, private rig: () => Rig | null, private ptt: (on: boolean) => void, onErr: (e: string) => void) {
    this.s = net.createServer(c => { let b = ''; c.on('error', () => {}); c.on('data', d => { b += d; for (let i = b.indexOf('\n'); i >= 0; i = b.indexOf('\n')) { const l = b.slice(0, i).trim(); b = b.slice(i + 1); if (l === 'q' || l === 'Q') return c.end(); if (l) c.write(this.run(l)) } }) })
    this.s.on('error', e => onErr((e as NodeJS.ErrnoException).code === 'EADDRINUSE' ? `Another program uses port ${port}, so sharing the radio is off` : `Radio sharing, port ${port}: ${e.message}`))
    this.s.listen(port, '127.0.0.1')
  }
  private run(l: string): string {
    const r = this.rig(), ok = 'RPRT 0\n', ext = l.startsWith('+')
    const [c, ...a] = l.replace(/^[+;|,]/, '').split(/\s+/)
    if (!r) return 'RPRT -6\n'
    const s = r.s, oth = s.vfo === 'A' ? 'B' : 'A'
    const md = s.mode === 'USB' ? 'PKTUSB' : s.mode === 'LSB' ? 'PKTLSB' : s.mode
    const strip = (m: string) => m.replace('PKT', '')
    void ext
    switch (c) {
      case 'f': case '\\get_freq': return `${Math.round(r.rx)}\n`
      case 'F': case '\\set_freq': r.setFreq(s.vfo, +a.at(-1)!); return ok
      case 'm': case '\\get_mode': return `${md}\n3000\n`
      case 'M': case '\\set_mode': { const w = a.find(x => /^[A-Z]{2,}/.test(x) && !/^VFO/.test(x)) ?? '', m = strip(w), pkt = m !== w; if (m && (m !== s.mode || pkt !== this.pkt)) { this.pkt = pkt; r.setMode(m, pkt) } return ok }
      case 'v': case '\\get_vfo': return `VFO${s.vfo}\n`
      case 'V': case '\\set_vfo': return ok
      case 's': case '\\get_split_vfo': return `${s.split ? 1 : 0}\nVFO${s.split ? oth : s.vfo}\n`
      case 'S': case '\\set_split_vfo': r.setSplit(a.find(x => /^[01]$/.test(x)) === '1'); return ok
      case 'i': case '\\get_split_freq': return `${Math.round(oth === 'B' ? s.freqB : s.freqA)}\n`
      case 'I': case '\\set_split_freq': r.setFreq(oth, +a.at(-1)!); return ok
      case 'x': case '\\get_split_mode': return `${md}\n3000\n`
      case 'X': case '\\set_split_mode': return ok
      case 't': case '\\get_ptt': return `${s.ptt ? 1 : 0}\n`
      case 'T': case '\\set_ptt': this.ptt(a.at(-1) !== '0'); return ok
      case '\\chk_vfo': return 'CHKVFO 0\n'
      case '\\get_powerstat': return '1\n'
      case '\\dump_state': return ['0', '2', '2', '150000.000000 1500000000.000000 0x1ff -1 -1 0x10000003 0x3', '0 0 0 0 0 0 0', '0 0 0 0 0 0 0', '0x1ff 1', '0x1ff 0', '0 0', '0x1e 2400', '0x2 500', '0x1 8000', '0x1 2400', '0x20 15000', '0x20 8000', '0x40 230000', '0 0', '9990', '9990', '10000', '0', '10 ', '10 20 30 ', '0xffffffff', '0xffffffff', '0x7fffffff', '0x7fffffff', '0x7fffffff', '0x7fffffff', ''].join('\n')
    }
    return 'RPRT -11\n'
  }
  close() { this.s.close() }
}

/** fldigi over its xml-rpc port. */
export class Fldigi extends EventEmitter<{ rx: [string]; up: [boolean]; tx: [boolean] }> {
  private t: NodeJS.Timeout
  private up = false
  private busy = false
  sending = false
  constructor(private host: string, private port: number) { super(); this.t = setInterval(() => this.poll(), 200) }
  call(method: string, ...p: (string | number)[]) {
    const e = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
    const body = `<?xml version="1.0"?><methodCall><methodName>${method}</methodName><params>${p.map(x => `<param><value>${typeof x === 'number' ? `<int>${x}</int>` : `<string>${e(x)}</string>`}</value></param>`).join('')}</params></methodCall>`
    return new Promise<string>((ok, no) => {
      const r = http.request({ host: this.host, port: this.port, path: '/RPC2', method: 'POST', headers: { 'Content-Type': 'text/xml', 'Content-Length': Buffer.byteLength(body) }, timeout: 2000 }, s => { let t = ''; s.on('data', d => (t += d)); s.on('end', () => { const b = t.match(/<base64>([^<]*)<\/base64>/); if (b) return ok(Buffer.from(b[1], 'base64').toString('latin1')); const m = t.match(/<value>(?:<\w+>)?([^<]*)/); ok((m?.[1] ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')) }) })
      r.on('error', no); r.on('timeout', () => r.destroy(new Error('timeout'))); r.end(body)
    })
  }
  private async poll() {
    if (this.busy) return
    this.busy = true
    try {
      const s = await this.call('rx.get_data')
      if (!this.up) { this.up = true; this.emit('up', true) }
      if (s) this.emit('rx', s)
      const tx = (await this.call('main.get_trx_state')) !== 'RX'
      if (tx !== this.sending) { this.sending = tx; this.emit('tx', tx) }
    } catch { if (this.up) { this.up = false; this.emit('up', false) } }
    this.busy = false
  }
  async send(text: string) { await this.call('text.clear_tx'); await this.call('text.add_tx', text + '^r'); await this.call('main.tx') }
  stop() { this.call('main.abort').catch(() => {}) }
  close() { clearInterval(this.t); this.removeAllListeners() }
}
