import net from 'node:net'
import WebSocket from 'ws'
import { Bursts, Source } from './base.ts'

const near = (l: number[], want: number) => l.filter(x => x >= want).sort((a, b) => a - b)[0] ?? Math.max(...l)
const why = (e: Error & { code?: string }) => (e.code === 'ECONNREFUSED' ? 'nothing answers at that address and port' : e.code === 'ENOTFOUND' ? 'that address does not exist' : e.message)

abstract class Tcp extends Source {
  protected k: net.Socket
  protected b = new Bursts(d => { if (!this.dead && this.rate) this.emit('iq', this.hz, this.rate, d) })
  protected rate = 0
  protected hz: number
  private t: NodeJS.Timeout
  protected heard = Date.now()
  constructor(host: string, port: number, hz: number) {
    super(); this.hz = hz
    this.k = net.connect({ host, port }); this.k.setNoDelay(true)
    this.k.on('error', e => this.fail('open', why(e))); this.k.on('close', () => this.fail('lost'))
    this.k.on('data', d => { this.heard = Date.now(); if (!this.dead) this.got(d as Buffer) })
    this.t = setInterval(() => { if (Date.now() - this.heard > 6000) this.fail(this.rate ? 'lost' : 'open', this.rate ? '' : 'no answer. Someone else may be connected to it') }, 1000)
  }
  protected abstract got(d: Buffer): void
  burst(len: number, ms: number) { this.b.len = len; this.b.ms = ms }
  close() { if (this.dead) return; super.close(); clearInterval(this.t); this.k.destroy() }
}

/** rtl_tcp, and the programs that act like it for other SDRs. */
export class RtlTcp extends Tcp {
  private head: Buffer | null = Buffer.alloc(0)
  private odd: Buffer | null = null
  private steps = 29
  private direct = -1
  constructor(host: string, port: number, hz: number, private want: number, private ant: string) { super(host, port, hz) }
  private cmd(c: number, v: number) { const b = Buffer.alloc(5); b[0] = c; b.writeUInt32BE(v >>> 0, 1); if (this.k.writable) this.k.write(b) }
  protected got(d: Buffer) {
    if (this.head) {
      const h = this.head = Buffer.concat([this.head, d])
      if (h.length < 12) return
      if (h.toString('latin1', 0, 4) !== 'RTL0') { this.fail('open', 'that is not rtl_tcp'); return }
      this.steps = Math.max(1, h.readUInt32BE(8)); this.head = null; d = h.subarray(12)
      const r = near([1.024e6, 2.048e6, 2.4e6], Math.min(this.want, 2.4e6))
      this.cmd(2, r); this.rate = r; this.emit('up', { name: 'RTL-SDR over the network', rate: r, usable: r * 0.8, lo: 1e5, hi: 1.766e9, antennas: ['Automatic', 'Tuner', 'Direct sampling I', 'Direct sampling Q'] })
      this.tune(this.hz); this.gain(-1)
    }
    if (this.odd) { d = Buffer.concat([this.odd, d]); this.odd = null }
    if (d.length & 1) { this.odd = Buffer.from(d.subarray(-1)); d = d.subarray(0, -1) }
    this.b.push(d.length >> 1, k => (d[k] - 127.4) / 128)
  }
  tune(hz: number) {
    this.hz = hz
    if (!this.rate) return
    const w = this.ant === 'Tuner' ? 0 : this.ant === 'Direct sampling I' ? 1 : this.ant === 'Direct sampling Q' ? 2 : hz < 24e6 ? 2 : 0
    if (w !== this.direct) { this.direct = w; this.cmd(9, w) }
    this.cmd(1, hz); this.b.moved()
  }
  gain(p: number) { if (!this.rate) return; this.cmd(3, p < 0 ? 0 : 1); if (p >= 0) this.cmd(13, Math.round((p / 100) * (this.steps - 1))); this.b.moved() }
}

/** Airspy's SpyServer. */
export class Spy extends Tcp {
  private q: Buffer = Buffer.alloc(0)
  private top = 0
  private ctl = true
  private pct = -1
  constructor(host: string, port: number, hz: number, private want: number) {
    super(host, port, hz)
    this.k.on('connect', () => { const n = Buffer.from('HamDesk'), b = Buffer.alloc(4); b.writeUInt32LE((2 << 24) | 1700); this.cmd(0, Buffer.concat([b, n])) })
  }
  private cmd(c: number, d: Buffer) { const h = Buffer.alloc(8); h.writeUInt32LE(c, 0); h.writeUInt32LE(d.length, 4); if (this.k.writable) this.k.write(Buffer.concat([h, d])) }
  private put(s: number, v: number) { const b = Buffer.alloc(8); b.writeUInt32LE(s, 0); b.writeUInt32LE(v >>> 0, 4); this.cmd(2, b) }
  protected got(d: Buffer) {
    this.q = this.q.length ? Buffer.concat([this.q, d]) : d
    while (this.q.length >= 20) {
      const n = this.q.readUInt32LE(16)
      if (n > 1 << 20) { this.fail('open', 'that is not a SpyServer'); return }
      if (this.q.length < 20 + n) return
      const t = this.q.readUInt32LE(4) & 0xffff, b = this.q.subarray(20, 20 + n)
      this.q = this.q.subarray(20 + n)
      if (t === 0 && n >= 48) this.info(b)
      else if (t === 1 && n >= 4) this.ctl = b.readUInt32LE(0) === 1
      else if (t === 100) this.b.push(n >> 1, k => (b[k] - 128) / 128)
      else if (t === 101) this.b.push(n >> 2, k => b.readInt16LE(k * 2) / 32768)
      else if (t === 103) this.b.push(n >> 3, k => b.readFloatLE(k * 4))
      if (this.dead) return
    }
  }
  private info(b: Buffer) {
    const u = (k: number) => b.readUInt32LE(k * 4), max = u(2), least = u(10), stages = u(4), force = u(11)
    if (!u(0)) { this.fail('open', 'the server has no SDR'); return }
    // each stage halves the rate
    let s = least; while (s < stages && max / 2 ** (s + 1) >= this.want) s++
    this.top = u(6); this.rate = max / 2 ** s
    this.put(100, force || 2); this.put(102, s); this.put(101, this.hz); this.put(0, 1); this.gain(this.pct); this.put(1, 1)
    this.emit('up', { name: 'SpyServer', rate: this.rate, usable: this.rate * 0.8, lo: u(7), hi: u(8), antennas: [] })
  }
  tune(hz: number) { this.hz = hz; if (this.rate) { this.put(101, hz); this.b.moved() } }
  gain(p: number) { this.pct = p; if (this.rate && this.ctl) { this.put(2, Math.round(((p < 0 ? 60 : p) / 100) * this.top)); this.b.moved() } }
}

/** SDRplay's own program with its WebSocket turned on. It keeps the SDR, we look over its shoulder. */
export class SdrConnect extends Source {
  private w: WebSocket
  /** where that program has it */
  hz = 0
  private rate = 0
  private told = 0
  private b = new Bursts(d => { if (!this.dead && this.rate) this.emit('iq', this.hz, this.rate, d) })
  private heard = Date.now()
  private t: NodeJS.Timeout
  private count = 0
  private from = 0
  constructor(host: string, port: number) {
    super()
    const w = this.w = new WebSocket(`ws://${host.includes(':') ? `[${host}]` : host}:${port}`, { handshakeTimeout: 5000, perMessageDeflate: false, maxPayload: 8 << 20 })
    w.on('open', () => { for (const p of ['device_sample_rate', 'device_center_frequency', 'started']) this.say('get_property', p, ''); this.say('iq_stream_enable', '', 'true') })
    w.on('error', e => this.fail('open', why(e))); w.on('close', () => this.fail('lost'))
    w.on('message', (d: Buffer, bin) => { this.heard = Date.now(); if (bin) this.iq(d); else this.news(d.toString()) })
    this.t = setInterval(() => { if (Date.now() - this.heard > 6000 || (!this.rate && Date.now() - this.from > 6000 && this.from)) this.fail(this.rate ? 'lost' : 'open', 'SDRconnect sends no signal. Press its play button') }, 1000)
    this.from = Date.now()
  }
  private say(event_type: string, property: string, value: string) { if (this.w.readyState === 1) this.w.send(JSON.stringify({ event_type, property, value })) }
  private news(t: string) {
    let m: { property?: string; value?: string }
    try { m = JSON.parse(t) } catch { return }
    if (m.property === 'device_sample_rate') { this.told = +String(m.value) || 0; this.count = 0; this.from = Date.now() }
    else if (m.property === 'device_center_frequency') { const f = +String(m.value); if (f > 0 && f !== this.hz) { this.hz = f; this.b.moved(60) } }
    else if (m.property === 'overload') this.emit('over', String(m.value) === 'true')
  }
  private iq(d: Buffer) {
    if (d.length < 6 || d.readUInt16LE(0) !== 2) return
    const n = (d.length - 2) >> 2
    if (!this.rate) {
      // it can send less than the device takes in, so go by what really comes
      if (!this.told || !this.hz) return
      if (!this.count) this.from = Date.now()
      this.count += n
      const s = (Date.now() - this.from) / 1000
      if (s < 1.2) return
      const r = this.count / s; let best = this.told
      for (let k = this.told; k > 20000; k /= 2) if (Math.abs(Math.log(k / r)) < Math.abs(Math.log(best / r))) best = k
      this.rate = best
      this.emit('up', { name: 'SDRplay through SDRconnect', rate: best, usable: best * 0.77, lo: 1000, hi: 2e9, antennas: [] })
    }
    this.b.push(n, k => d.readInt16LE(2 + k * 2) / 32768)
  }
  tune(hz: number) {
    // the middle can be off to a side, moving it moves the picture in that program too, so only when it has to
    if (!this.rate || Math.abs(hz - this.hz) < 1) return
    this.say('set_property', 'device_center_frequency', String(Math.round(hz)))
  }
  /** its own window sets that */
  gain() {}
  burst(len: number, ms: number) { this.b.len = len; this.b.ms = ms }
  close() { if (this.dead) return; this.say('iq_stream_enable', '', 'false'); super.close(); clearInterval(this.t); this.w.close(); setTimeout(() => this.w.terminate(), 500).unref() }
}
/** Is something listening there. */
export const knocks = (host: string, port: number, ms = 700) => new Promise<boolean>(ok => { const s = net.connect({ host, port }), end = (v: boolean) => { s.destroy(); ok(v) }; s.setTimeout(ms, () => end(false)); s.on('connect', () => end(true)); s.on('error', () => end(false)) })
