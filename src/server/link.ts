import net from 'node:net'
import { execFile } from 'node:child_process'
import { EventEmitter } from 'node:events'
import type { SerialPort as SP } from 'serialport'
import type { PortCfg } from '../core/settings.ts'

const going = new Set<Promise<unknown>>()
/** Resolves once every port has really closed. Leaving while the driver is still busy crashes Windows builds. */
export const portsClosed = (ms = 2500) => Promise.race([(async () => { while (going.size) await Promise.all(going) })(), new Promise<void>(f => setTimeout(f, ms))])
export const holdExit = (p: Promise<unknown>) => { const q = p.catch(() => {}).finally(() => going.delete(q)); going.add(q) }

/** A byte pipe to hardware, over a serial port or tcp. Reopens by itself. */
export class Link extends EventEmitter<{ data: [Buffer]; open: []; close: [string]; lines: [{ cts: boolean; dsr: boolean }] }> {
  private sp?: SP
  private so?: net.Socket
  private timer?: NodeJS.Timeout
  private poll?: NodeJS.Timeout
  private dead = false
  up = false
  /** how DTR and RTS stand */
  now = { dtr: false, rts: false }
  private busy = false
  private again = false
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
      // on Windows hupcl raises DTR while opening, which would key a radio wired to it
      const p = new SerialPort({ path: c.path, baudRate: c.baud, dataBits: c.data ?? 8, parity: c.parity ?? 'none', stopBits: c.stop ?? 1, rtscts: c.rts === 'handshake', hupcl: c.hupcl ?? c.dtr === 'on', autoOpen: false })
      this.sp = p; this.busy = this.again = false
      p.on('data', (d: Buffer) => this.emit('data', d))
      p.on('error', e => this.down(e.message))
      p.on('close', () => this.down('closed'))
      p.open(e => {
        if (e) return this.down(e.message)
        this.now = { dtr: c.dtr === 'on', rts: c.rts !== 'off' }
        p.set(this.now, () => this.isUp())
      })
    } catch (e) { this.down((e as Error).message) }
  }
  private isUp() { if (this.up || this.dead) return; this.up = true; this.emit('open') }
  private down(why: string) {
    const was = this.up
    this.up = false; clearTimeout(this.wait); this.wait = undefined
    if (this.dead) return
    if (was || !this.timer) this.emit('close', why)
    this.so?.destroy()
    if (this.sp?.isOpen) this.sp.close(() => {})
    this.so = this.sp = undefined
    if (!this.timer) this.timer = setTimeout(() => { this.timer = undefined; this.open() }, 3000)
  }
  write(d: Uint8Array | string) { if (!this.up) return false; const b = typeof d === 'string' ? Buffer.from(d, 'latin1') : Buffer.from(d); return this.so ? this.so.write(b) : this.sp ? this.send(b) : false }
  /** Closes the port and opens it again a bit later. */
  redo() { if (this.up) this.down('The port got stuck, opening it again') }
  private wait?: NodeJS.Timeout
  /** A virtual port whose other end was not open yet can hang on the first write for good. Opening it again helps. */
  private send(b: Buffer) {
    const p = this.sp!
    this.wait ??= setTimeout(() => { this.wait = undefined; if (this.sp === p) this.redo() }, 4000)
    return p.write(b, () => { if (this.sp === p && !p.writableLength) { clearTimeout(this.wait); this.wait = undefined } })
  }
  line(which: 'DTR' | 'RTS', on: boolean) { this.lines(which === 'DTR' ? { dtr: on } : { rts: on }) }
  /** Moves the lines given and leaves the other one alone. The driver sets both on every call. */
  lines(o: { dtr?: boolean; rts?: boolean }) { this.now = { ...this.now, ...o }; this.again = true; this.push() }
  private push() {
    if (this.busy || !this.again || !this.sp?.isOpen) return
    this.busy = true; this.again = false
    this.sp.set(this.now, () => { this.busy = false; this.push() })
  }
  /** Throws away what has not gone out. */
  flush() { if (this.sp?.isOpen) this.sp.flush(() => {}) }
  /** The open file number, so the keying thread can move the lines itself. */
  get fd() { return this.sp?.isOpen ? (this.sp.port as unknown as { fd?: number } | undefined)?.fd ?? null : null }
  /** Watches CTS and DSR, used for footswitches. */
  watch(ms = 25) {
    let last = ''
    this.poll = setInterval(() => this.sp?.isOpen && this.sp.get((e, s) => { if (e || !s) return; const k = `${s.cts}${s.dsr}`; if (last && k !== last) this.emit('lines', { cts: !!s.cts, dsr: !!s.dsr }); last = k }), ms)
  }
  close() {
    this.dead = true; this.up = false; clearTimeout(this.timer); clearInterval(this.poll); clearTimeout(this.wait); this.so?.destroy()
    const p = this.sp
    if (p?.isOpen) holdExit(new Promise<void>(f => { let one = false; const end = () => { if (one) return; one = true; p.close(() => f()) }; setTimeout(end, 400); p.drain(end) }))
    this.removeAllListeners()
  }
}

/** Reads the port names out of `reg query` on Windows. */
export const regPorts = (t: string) => [...t.matchAll(/^\s*(\S.*?)\s+REG_SZ\s+(COM\d+)\s*$/gm)].map(m => ({ path: m[2], name: /com0com|vsp|virtual/i.test(m[1]) ? 'virtual port' : '' }))
/** Virtual ports are not in the normal Windows list, but they are in the registry. */
const allNames = () => new Promise<{ path: string; name: string }[]>(ok => { if (process.platform !== 'win32') return ok([]); execFile('reg', ['query', 'HKLM\\HARDWARE\\DEVICEMAP\\SERIALCOMM'], { windowsHide: true, timeout: 4000 }, (e, t) => ok(e ? [] : regPorts(t))) })

/** Pro Micro and Leonardo boards, what the paddle keyer runs on. */
export const isPad = (v = '', p = '') => /^(2341|2a03):[08]03[67]$|^1b4f:(92|f1)0[0-9a-f]$/i.test(`${v}:${p}`)

/** Ports of those boards that are plugged in. */
export const pads = async () => (await (await import('serialport')).SerialPort.list()).filter(p => isPad(p.vendorId, p.productId)).map(p => p.path)

export async function listPorts(): Promise<{ path: string; name: string; pad?: boolean }[]> {
  const [l, more] = await Promise.all([
    import('serialport').then(({ SerialPort }) => SerialPort.list()).then(l => l.map(p => ({ path: p.path, name: [p.manufacturer, (p as { friendlyName?: string }).friendlyName].filter(Boolean).join(' '), ...(isPad(p.vendorId, p.productId) ? { pad: true } : {}) })), () => []),
    allNames(),
  ])
  const n = (p: string) => +(/\d+$/.exec(p)?.[0] ?? 0)
  const all = [...l, ...more.filter(m => !l.some(p => p.path === m.path))]
  return process.platform === 'win32' ? all.sort((a, b) => n(a.path) - n(b.path)) : all
}
