import net from 'node:net'
import { EventEmitter } from 'node:events'
import type { SerialPort as SP } from 'serialport'
import type { PortCfg } from '../core/settings.ts'

/** A byte pipe to hardware, over a serial port or tcp. Reopens by itself. */
export class Link extends EventEmitter<{ data: [Buffer]; open: []; close: [string]; lines: [{ cts: boolean; dsr: boolean }] }> {
  private sp?: SP
  private so?: net.Socket
  private timer?: NodeJS.Timeout
  private poll?: NodeJS.Timeout
  private dead = false
  up = false
  constructor(public cfg: { serial?: PortCfg; tcp?: { host: string; port: number } }) { super(); this.open() }

  private async open() {
    if (this.dead) return
    try {
      if (this.cfg.tcp) {
        const s = net.connect(this.cfg.tcp.port, this.cfg.tcp.host)
        this.so = s
        s.setNoDelay(true)
        s.on('connect', () => this.isUp())
        s.on('data', d => this.emit('data', d as Buffer))
        s.on('error', e => this.down(e.message))
        s.on('close', () => this.down('closed'))
        return
      }
      const c = this.cfg.serial
      if (!c?.path) return this.down('No port picked')
      const { SerialPort } = await import('serialport')
      if (this.dead) return
      const p = new SerialPort({ path: c.path, baudRate: c.baud, dataBits: c.data ?? 8, parity: c.parity ?? 'none', stopBits: c.stop ?? 1, rtscts: c.rts === 'handshake', hupcl: c.hupcl ?? true, autoOpen: false })
      this.sp = p
      p.on('data', (d: Buffer) => this.emit('data', d))
      p.on('error', e => this.down(e.message))
      p.on('close', () => this.down('closed'))
      p.open(e => {
        if (e) return this.down(e.message)
        p.set({ dtr: c.dtr === 'on', ...(c.rts === 'handshake' ? {} : { rts: c.rts === 'on' }) }, () => this.isUp())
      })
    } catch (e) { this.down((e as Error).message) }
  }
  private isUp() { if (this.up || this.dead) return; this.up = true; this.emit('open') }
  private down(why: string) {
    const was = this.up
    this.up = false
    if (this.dead) return
    if (was || !this.timer) this.emit('close', why)
    this.so?.destroy()
    if (this.sp?.isOpen) this.sp.close(() => {})
    this.so = this.sp = undefined
    if (!this.timer) this.timer = setTimeout(() => { this.timer = undefined; this.open() }, 3000)
  }
  write(d: Uint8Array | string) { if (!this.up) return false; const b = typeof d === 'string' ? Buffer.from(d, 'latin1') : Buffer.from(d); return this.so ? this.so.write(b) : this.sp?.write(b) ?? false }
  line(which: 'DTR' | 'RTS', on: boolean) { if (this.sp?.isOpen) this.sp.set(which === 'DTR' ? { dtr: on } : { rts: on }, () => {}) }
  /** Throws away what has not gone out. */
  flush() { if (this.sp?.isOpen) this.sp.flush(() => {}) }
  /** The open file number, so the keying thread can move the lines itself. */
  get fd() { return this.sp?.isOpen ? (this.sp.port as unknown as { fd?: number } | undefined)?.fd ?? null : null }
  /** Watches CTS and DSR, used for footswitches. */
  watch(ms = 25) {
    let last = ''
    this.poll = setInterval(() => this.sp?.isOpen && this.sp.get((e, s) => { if (e || !s) return; const k = `${s.cts}${s.dsr}`; if (last && k !== last) this.emit('lines', { cts: !!s.cts, dsr: !!s.dsr }); last = k }), ms)
  }
  close() { this.dead = true; this.up = false; clearTimeout(this.timer); clearInterval(this.poll); this.so?.destroy(); if (this.sp?.isOpen) this.sp.close(() => {}); this.removeAllListeners() }
}

export async function listPorts() {
  try { const { SerialPort } = await import('serialport'); return (await SerialPort.list()).map(p => ({ path: p.path, name: [p.manufacturer, (p as { friendlyName?: string }).friendlyName].filter(Boolean).join(' ') })) } catch { return [] }
}
