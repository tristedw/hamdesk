import fs from 'node:fs'
import path from 'node:path'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import type { SdrFound, SdrKind } from '../../core/sdr.ts'
import { Source } from './base.ts'

/** The small program that loads the makers' libraries. On its own, so a library that crashes does not take HamDesk down. */
export function reader() {
  if (process.env.HAMDESK_SDR) return process.env.HAMDESK_SDR
  const here = typeof __dirname === 'string' ? __dirname : import.meta.dirname, f = `sdr-${process.platform}-${process.arch}${process.platform === 'win32' ? '.exe' : ''}`
  return [path.join(here, 'sdr', f).replace(/app\.asar([\\/])/, 'app.asar.unpacked$1'), path.join(here, '../../../native/sdr', f), path.join(here, '../native/sdr', f)].find(x => fs.existsSync(x)) ?? ''
}
const ask = (cmd: string, a: string[], ms = 8000) => new Promise<string>(ok => { execFile(cmd, a, { timeout: ms, windowsHide: true, maxBuffer: 8 << 20, killSignal: 'SIGKILL' }, (_e, out) => ok(String(out ?? ''))) })

export async function listKind(kind: SdrKind, dir: string): Promise<{ found: SdrFound[]; err?: { kind: SdrKind; code: string; text: string } }> {
  const p = reader()
  if (!p) return { found: [], err: { kind, code: 'open', text: 'HamDesk has no SDR reader for this kind of computer' } }
  const found: SdrFound[] = []
  let err: { kind: SdrKind; code: string; text: string } | undefined
  for (const l of (await ask(p, ['list', kind, dir], 12000)).split(/\r?\n/)) {
    const [k, a, b, c] = l.split('\t')
    if (k === 'D' && a === kind) found.push({ kind, id: b, name: c })
    if (k === 'E') err = { kind, code: a, text: b?.replace(/^\S+ ?/, '') ?? '' }
  }
  return { found, err }
}
/** Maker and product number of everything on USB. */
export async function usbIds(): Promise<string[]> {
  if (process.platform === 'win32') { const p = reader(); return p ? [...(await ask(p, ['usb'])).matchAll(/VID_([\dA-F]{4})&PID_([\dA-F]{4})/gi)].map(m => `${m[1]}:${m[2]}`.toLowerCase()) : [] }
  if (process.platform === 'darwin') return [...(await ask('/usr/sbin/ioreg', ['-p', 'IOUSB', '-l', '-w', '0'])).matchAll(/"idProduct" = (\d+)[\s\S]*?"idVendor" = (\d+)/g)].map(m => [+m[2], +m[1]].map(x => x.toString(16).padStart(4, '0')).join(':'))
  const d = '/sys/bus/usb/devices', rd = (f: string) => { try { return fs.readFileSync(f, 'utf8').trim() } catch { return '' } }
  try { return fs.readdirSync(d).map(x => `${rd(`${d}/${x}/idVendor`)}:${rd(`${d}/${x}/idProduct`)}`).filter(x => x.length === 9) } catch { return [] }
}
export async function running(): Promise<string[]> {
  if (process.platform === 'win32') return [...(await ask('tasklist', ['/fo', 'csv', '/nh'])).matchAll(/^"([^"]+)"/gm)].map(m => m[1])
  return (await ask('ps', ['-axo', 'comm='])).split('\n').map(x => x.trim()).filter(Boolean)
}

/** Splits what the reader writes: SDR, a letter, the length, the data. */
export class Blocks {
  private q: Buffer[] = []
  private n = 0
  constructor(private out: (k: string, d: Buffer) => void, private bad: () => void) {}
  push(d: Buffer) {
    this.q.push(d); this.n += d.length
    let need = 8
    while (this.n >= need) {
      if (this.q[0].length < need) this.q = [Buffer.concat(this.q)]
      const b = this.q[0]
      if (b.toString('latin1', 0, 3) !== 'SDR') { this.q = []; this.n = 0; this.bad(); return }
      const len = b.readUInt32LE(4)
      if (len > 1 << 23) { this.q = []; this.n = 0; this.bad(); return }
      need = 8 + len
      if (this.n < need) continue
      if (b.length < need) continue
      this.q[0] = b.subarray(need); if (!this.q[0].length) this.q.shift()
      this.n -= need; need = 8
      this.out(String.fromCharCode(b[3]), b.subarray(8, 8 + len))
    }
  }
}

export class UsbSdr extends Source {
  private p: ChildProcess
  constructor(kind: SdrKind, id: string, o: { rate: number; antenna: string; dir: string; hz: number }) {
    super()
    const p = this.p = spawn(reader(), ['run', kind, id || '-', String(o.rate), o.antenna, o.dir], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    const b = new Blocks((k, d) => {
      if (this.dead) return
      if (k === 'Q') { const f = new Float32Array((d.length - 16) >> 2); Buffer.from(f.buffer).set(d.subarray(16)); this.emit('iq', d.readDoubleLE(0), d.readDoubleLE(8), f) }
      else if (k === 'I') { const [name, rate, usable, lo, hi, ants] = d.toString().split('\t'); this.emit('up', { name, rate: +rate, usable: +usable, lo: +lo, hi: +hi, antennas: ants ? ants.split(',') : [] }) }
      else if (k === 'O') { const t = d.toString(); if (t !== 'tune') this.emit('over', t === '1') }
      else if (k === 'S') this.emit('knobs', d.toString().split(',').map(x => x.split(' ')).filter(x => x.length === 3).map(([id, lo, hi]) => ({ id, lo: +lo, hi: +hi })))
      else if (k === 'N') { const [step, red, db] = d.toString().split(' '); this.emit('now', `front end step ${step}, IF turned down ${red} dB, ${db} dB in all`) }
      else if (k === 'E') { const [, code, text] = d.toString().match(/^(\S+) ?\S* ?([\s\S]*)$/) ?? []; this.fail(code ?? 'open', text) }
    }, () => this.fail('open'))
    p.stdout!.on('data', d => b.push(d)); p.stdin!.on('error', () => {})
    p.on('error', e => this.fail('open', e.message)); p.on('close', () => this.fail('lost'))
    this.tune(o.hz)
  }
  private say(s: string) { if (this.p.stdin?.writable) this.p.stdin.write(s + '\n') }
  tune(hz: number) { this.say(`F ${Math.round(hz)}`) }
  readonly cuts = true
  cut(off: number, n: number) { this.say(`Z ${Math.round(off)} ${n}`) }
  knob(id: string, v: number) { if (/^[a-z]{2,8}$/.test(id) && Number.isFinite(v)) this.say(`K ${id} ${Math.round(v)}`) }
  gain(p: number) { this.say(`G ${Math.round(p)}`) }
  burst(len: number, ms: number) { this.say(`B ${len} ${Math.round(ms)}`) }
  close() {
    if (this.dead) return
    super.close()
    // closing it nicely lets go of the radio, so the next program can have it
    this.say('X'); this.p.stdin?.end()
    const t = setTimeout(() => this.p.kill('SIGKILL'), 3000)
    this.p.once('exit', () => clearTimeout(t))
  }
  /** Resolves when the radio is free again. */
  get done(): Promise<void> { return this.p.exitCode !== null || this.p.signalCode !== null || this.p.pid === undefined ? Promise.resolve() : new Promise(ok => { this.p.once('exit', () => ok()) }) }
}
