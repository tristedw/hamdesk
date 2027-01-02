import dgram from 'node:dgram'
import { createRequire } from 'node:module'
import { performance } from 'node:perf_hooks'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { Worker } from 'node:worker_threads'
import type { KeyerCfg } from '../core/settings.ts'
import type { Rig } from './rigs.ts'
import { helper } from './helper.ts'
import { Link, holdExit } from './link.ts'

import { MORSE, units, cwMs } from '../core/morse.ts'
export { MORSE, units, cwMs }

/** Times of every key and ptt change for a text. */
export function morsePlan(t: string, c: KeyerCfg, wpm: number) {
  const u = 1200 / wpm, w = (c.weight - 50) / 50, p = c.pttLine !== 'none' && c.pttLine !== c.line ? c.pttLine : null, one = (l: 'DTR' | 'RTS', on: boolean): Lines => (l === 'DTR' ? { dtr: on } : { rts: on })
  const list: [number, Lines][] = []
  let at = p ? c.lead : 0
  if (p) list.push([0, one(p, true)])
  for (const ch of t.toUpperCase()) {
    if (ch === ' ') { at += 4 * u; continue }
    for (const e of MORSE[ch] ?? '') {
      const n = e === '-' ? 3 : 1
      list.push([at, one(c.line, true)], [at + n * u + w * u + c.comp, one(c.line, false)])
      at += (n + 1) * u
    }
    at += 2 * u
  }
  if (p) list.push([at + c.tail, one(p, false)])
  return { list, end: at }
}

export abstract class Keyer {
  wpm = 28
  onSpeed?: (w: number) => void
  onBreak?: () => void
  constructor(public cfg: KeyerCfg) {}
  /** resolves true when it has been sent, false when it was stopped */
  abstract send(t: string): Promise<boolean>
  abstract stop(): void
  speed(w: number) { this.wpm = w }
  tune(_on: boolean) {}
  get ok() { return true }
  close() {}
}

/** For keyers that do not report when they finish. */
abstract class Timed extends Keyer {
  private end = 0
  private wait: { t: NodeJS.Timeout; f: (b: boolean) => void }[] = []
  protected abstract out(t: string): void
  protected abstract halt(): void
  send(t: string) {
    this.out(t)
    const now = Date.now()
    this.end = Math.max(now, this.end + (this.end > now ? (7 * 1200) / this.wpm : 0)) + cwMs(t, this.wpm)
    return new Promise<boolean>(f => { const w = { f, t: setTimeout(() => { this.wait = this.wait.filter(x => x !== w); f(true) }, this.end - now) }; this.wait.push(w) })
  }
  stop() { this.halt(); this.end = 0; for (const w of this.wait) { clearTimeout(w.t); w.f(false) } this.wait = [] }
}

export class RigKeyer extends Timed {
  constructor(c: KeyerCfg, private rig: () => Rig | null) { super(c) }
  protected out(t: string) { this.rig()?.cw(t) }
  protected halt() { this.rig()?.cwStop() }
  speed(w: number) { super.speed(w); this.rig()?.cwSpeed(w) }
}

export class CwDaemon extends Timed {
  private s = dgram.createSocket('udp4')
  constructor(c: KeyerCfg) { super(c); this.s.on('error', () => {}) }
  private tx(b: string) { this.s.send(Buffer.from(b, 'latin1'), this.cfg.tcpPort, this.cfg.host) }
  protected out(t: string) { this.tx(t) }
  protected halt() { this.tx('\x1b4') }
  speed(w: number) { super.speed(w); this.tx('\x1b2' + w) }
  tune(on: boolean) { this.tx('\x1bc' + (on ? 10 : 0)) }
  close() { this.s.close() }
}

export class WinKeyer extends Keyer {
  private l: Link
  private open = false
  private waits: ((b: boolean) => void)[] = []
  private started = 0
  private queued = 0
  /** text that has not gone to the keyer yet, its buffer holds 128 */
  private text = ''
  private full = false
  private t?: NodeJS.Timeout
  private hi?: NodeJS.Timeout
  version = 0
  constructor(c: KeyerCfg) {
    super(c)
    this.l = new Link(c.port.path.startsWith('tcp:') ? { tcp: { host: c.port.path.slice(4).split(':')[0], port: +c.port.path.split(':').at(-1)! } } : { serial: { ...c.port, baud: 1200, stop: 2, dtr: 'on', rts: 'off' } })
    // some keyers restart when the port opens and miss the first tries
    const hello = (n: number) => { if (this.open || !this.l.up) return; this.w(0x13, 0x13, 0x13); this.w(0x00, 0x02); if (n) this.hi = setTimeout(() => hello(n - 1), 1500) }
    this.l.on('open', () => { clearTimeout(this.hi); this.hi = setTimeout(() => hello(6), 400) })
    this.l.on('close', () => { this.open = false; this.done(false) })
    this.l.on('data', d => { for (const b of d) this.byte(b) })
  }
  get ok() { return this.open }
  private w(...b: number[]) { this.l.write(Uint8Array.from(b)) }
  private setup() {
    const c = this.cfg
    // echo off, contest spacing off, paddle mode, swap
    const mode = ({ iambicB: 0, iambicA: 1, ultimatic: 2, bug: 3 }[c.paddle] << 4) | (c.swap ? 8 : 0) | (c.autospace ? 2 : 0)
    this.w(0x0e, mode)
    this.w(0x05, c.potMin, c.potRange, 0)
    this.w(0x03, Math.round(c.weight))
    this.w(0x04, Math.round(c.lead / 10), Math.round(c.tail / 10))
    this.w(0x01, Math.max(1, Math.round(4000 / c.sidetone / 1) & 0x7f))
    this.w(0x10, c.firstExt); this.w(0x11, c.comp)
    this.w(0x09, (c.out === 2 ? 0x08 : 0x04) | 0x01)
    this.speed(this.wpm)
  }
  private byte(b: number) {
    if (!this.open) { if (b >= 0x09 && b < 0x40) { this.version = b; this.open = true; this.setup() } return }
    if ((b & 0xc0) === 0xc0) {
      const busy = !!(b & 0x04)
      if (b & 0x02) { this.done(false); this.onBreak?.() }
      this.full = !!(b & 0x01)
      if (!busy && !this.text && this.waits.length && Date.now() - this.started > 60) this.done(true)
    } else if ((b & 0xc0) === 0x80 && this.cfg.usePot) { this.wpm = this.cfg.potMin + (b & 0x3f); this.onSpeed?.(this.wpm) }
  }
  private done(v: boolean) { const w = this.waits; this.waits = []; this.queued = 0; this.text = ''; clearTimeout(this.t); this.t = undefined; w.forEach(f => f(v)) }
  send(t: string) {
    if (!this.open) return Promise.resolve(false)
    const s = t.toUpperCase().replace(/[^A-Z0-9/?,.=+<>()\-:'"@| ]/g, '')
    if (!s) return Promise.resolve(true)
    if (!this.waits.length) this.started = Date.now()
    this.text += (this.waits.length ? ' ' : '') + s
    if (!this.t) this.feed(48)
    this.queued += cwMs(s, this.wpm)
    return new Promise<boolean>(f => {
      this.waits.push(f)
      // in case a status byte goes missing
      setTimeout(() => { if (this.waits.includes(f)) { this.waits = this.waits.filter(x => x !== f); f(true) } }, this.queued * 1.6 + 3000)
    })
  }
  private feed(n: number) {
    this.t = undefined
    if (!this.full) { this.l.write(this.text.slice(0, n)); this.text = this.text.slice(n); this.started = Date.now() }
    if (this.text) this.t = setTimeout(() => this.feed(12), 150)
  }
  stop() { this.w(0x0a); this.done(false) }
  /** RTTY by the keyer chip, WK3.1 and newer. Text goes between brackets. */
  rtty(t: string, o: { baud: number; reverse: boolean; usos: boolean; keyPin: boolean }) {
    if (!this.open || this.version < 31) return Promise.resolve(false)
    const sp = o.baud >= 99 ? 3 : o.baud >= 74 ? 2 : o.baud >= 49 ? 1 : 0, s = t.toUpperCase().replace(/[^A-Z0-9/?,.=+()\-:'" !&$#;\r\n]/g, '')
    this.w(0x00, 0x13, 0x80 | (o.keyPin ? 0x20 : 0) | (o.reverse ? 4 : 0) | sp, 0x20 | (o.usos ? 1 : 0))
    this.started = Date.now()
    this.text += `[${s}]`
    if (!this.t) this.feed(48)
    this.queued += (s.length + 6) * 7500 / o.baud
    return new Promise<boolean>(f => { this.waits.push(f); setTimeout(() => { if (this.waits.includes(f)) { this.waits = this.waits.filter(x => x !== f); f(true) } }, this.queued * 1.6 + 2000) }).then(r => { if (!this.waits.length) this.w(0x00, 0x13, 0, 0); return r })
  }
  speed(w: number) { super.speed(w); if (this.open) this.w(0x02, Math.min(99, Math.max(5, Math.round(w)))) }
  tune(on: boolean) { this.w(0x0b, on ? 1 : 0) }
  close() { clearTimeout(this.hi); this.done(false); this.w(0x00, 0x03); setTimeout(() => this.l.close(), 50) }
}

/**
 * Keys DTR or RTS from its own thread, so a busy log does not stretch the dits.
 * The thread gets a list of [time, line, state] and the number of the open port.
 */
const KEY_THREAD = `
const { parentPort, workerData } = require('node:worker_threads'), { performance } = require('node:perf_hooks')
const set = require(workerData).asyncSet
parentPort.on('message', async m => {
  if (m === 'bye') return parentPort.close()
  const flag = new Int32Array(m.flag), t0 = performance.now(), seen = []
  let ok = true, now = m.now, last
  for (const [at, o] of m.list) {
    const left = t0 + at - performance.now()
    if (left > 2) Atomics.wait(flag, 0, 0, left - 1.5)
    if (Atomics.load(flag, 0)) { ok = false; break }
    while (performance.now() - t0 < at);
    seen.push(performance.now() - t0)
    now = { ...now, ...o }
    last = set(m.fd, now).catch(() => {})
  }
  await last
  if (!ok) await set(m.fd, { ...now, ...m.off }).catch(() => {})
  parentPort.postMessage({ id: m.id, ok, seen })
})`
/** On Windows a small program of its own moves the lines, borrowing the open port for one message at a time.
 *  It only runs while there is something to send, and some minutes after because starting it takes a slow computer a while. Having it up when the app starts keeps the window from drawing. */
class Pins {
  private p?: ChildProcessWithoutNullStreams
  private done?: (b: boolean) => void
  private idle?: NodeJS.Timeout
  private nr = 0
  private start() {
    clearTimeout(this.idle)
    if (this.p) return
    const p = this.p = spawn(helper(), ['line', String(process.pid)], { windowsHide: true })
    const gone = () => { if (this.p !== p) return; this.p = undefined; this.end(false) }
    p.stdin.on('error', () => {}); p.on('error', gone); p.on('exit', gone)
    p.stdout.on('data', d => { for (const l of String(d).split(/\r?\n/)) if (l === `D ${this.nr}`) this.end(true); else if (l[0] === 'E') this.end(false) })
  }
  private end(b: boolean) { const f = this.done; this.done = undefined; f?.(b); clearTimeout(this.idle); this.idle = setTimeout(() => { this.close() }, 180000); this.idle.unref() }
  private put(s: string) { this.p?.stdin.write(s + '\n') }
  play(fd: number, list: [number, Lines][], end: number, now: Lines) {
    const n = (o: Lines) => (o.dtr ? 1 : 0) + (o.rts ? 2 : 0), o = [`o ${fd} ${n(now)}`, 'z']
    for (const [at, l] of list) { now = { ...now, ...l }; o.push(`w ${Math.round(at * 1000)} ${n(now)}`) }
    o.push(`w ${Math.round(Math.max(end, list.at(-1)?.[0] ?? 0) * 1000)} ${-++this.nr}`)
    this.start()
    return new Promise<boolean>(f => { this.done = f; this.put(o.join('\n')) }).then(b => { if (b) this.put('u'); return b })
  }
  halt(o: Lines) { if (!this.done) return; this.put(`x ${(o.dtr ? 1 : 0) + (o.rts ? 2 : 0)}\nu`); this.end(false) }
  close() {
    const p = this.p; clearTimeout(this.idle); this.p = undefined
    if (!p) return Promise.resolve()
    p.stdin.end('Q\n')
    return new Promise<void>(f => { const t = setTimeout(() => p.kill(), 500); p.on('exit', () => { clearTimeout(t); f() }) })
  }
}
export type Lines = { dtr?: boolean; rts?: boolean }
export class LineKeyer extends Keyer {
  private l?: Link
  private w?: Worker
  private pins?: Pins
  private id = 0
  private flag = new Int32Array(new SharedArrayBuffer(4))
  private wait = new Map<number, (b: boolean) => void>()
  private tail: Promise<boolean> = Promise.resolve(true)
  /** ms from the start at which each change really happened, for checking */
  seen: number[] = []
  constructor(c: KeyerCfg, private rig: () => Rig | null, lib?: string) {
    super(c)
    if (c.port.path && c.port.path !== rig()?.cfg.port.path) this.l = new Link({ serial: { ...c.port, dtr: 'off', rts: 'off' } })
    if (!lib && process.platform === 'win32') { this.pins = new Pins(); return }
    try {
      const at = lib ?? createRequire(typeof __filename === 'string' ? __filename : import.meta.url).resolve('@serialport/bindings-cpp/dist/load-bindings.js')
      this.w = new Worker(KEY_THREAD, { eval: true, workerData: at })
      this.w.unref()
      this.w.on('message', (m: { id: number; ok: boolean; seen: number[] }) => { this.seen = m.seen; this.wait.get(m.id)?.(m.ok); this.wait.delete(m.id) })
      this.w.on('error', () => { this.w = undefined; for (const f of this.wait.values()) f(false); this.wait.clear() })
    } catch { /* keys from the main thread instead */ }
  }
  private get link() { return this.l ?? this.rig()?.getLink() }
  get ok() { return !!this.link?.up }
  private one(w: 'DTR' | 'RTS', on: boolean): Lines { return w === 'DTR' ? { dtr: on } : { rts: on } }
  private get off(): Lines { return { ...this.one(this.cfg.line, false), ...(this.cfg.pttLine !== 'none' ? this.one(this.cfg.pttLine, false) : {}) } }
  send(t: string) { const me = this.id; const p = this.tail.then(() => this.run(t, me)); this.tail = p.catch(() => false); return p }
  private run(t: string, me: number) { return this.go(morsePlan(t, this.cfg, this.wpm), me) }
  /** Moves the lines on any list of times, FSK uses this too. */
  shift(list: [number, Lines][], end: number) { const me = this.id; const p = this.tail.then(() => this.go({ list, end }, me)); this.tail = p.catch(() => false); return p }
  private async go({ list, end }: { list: [number, Lines][]; end: number }, me: number) {
    const l = this.link
    if (me !== this.id || !l?.up) return false
    const fd = l.fd
    if (this.pins && fd !== null) {
      const ok = await this.pins.play(fd, list, end, l.now)
      if (ok) l.now = list.reduce((s, x) => ({ ...s, ...x[1] }), l.now)
      else l.lines(this.off)
      return ok && me === this.id
    }
    if (this.w && fd !== null) {
      const id = me * 1e6 + this.wait.size + Date.now() % 1e6
      const ok = await new Promise<boolean>(f => { this.wait.set(id, f); this.w!.postMessage({ id, fd, list, now: l.now, off: this.off, flag: this.flag.buffer }) })
      if (ok) l.now = list.reduce((s, x) => ({ ...s, ...x[1] }), l.now)
      else if (!this.w) l.lines(this.off)
      return ok && me === this.id
    }
    const t0 = performance.now()
    for (const [at, o] of list) {
      const d = t0 + at - performance.now()
      if (d > 3) await new Promise(r => setTimeout(r, d - 2))
      if (me !== this.id) return false
      while (performance.now() - t0 < at);
      l.lines(o)
    }
    const d = t0 + end - performance.now()
    if (d > 0) await new Promise(r => setTimeout(r, d))
    return me === this.id
  }
  private put(o: Lines) { this.link?.lines(o) }
  /** Holds the PTT line for voice, the key line stays as it is. False when there is no such line. */
  hold(on: boolean) { const p = this.cfg.pttLine; if (p === 'none' || p === this.cfg.line || !this.ok) return false; this.put(this.one(p, on)); return true }
  stop() { this.id++; this.pins?.halt({ ...this.link?.now, ...this.off }); Atomics.store(this.flag, 0, 1); Atomics.notify(this.flag, 0); this.flag = new Int32Array(new SharedArrayBuffer(4)); this.put(this.off); this.tail = Promise.resolve(true) }
  tune(on: boolean) { this.put(on ? { ...this.off, ...(this.cfg.pttLine !== 'none' ? this.one(this.cfg.pttLine, true) : {}), ...this.one(this.cfg.line, true) } : this.off) }
  close() {
    this.stop()
    // the thread has to finish its last call by itself, ending it halfway crashes
    const w = this.w, gone = w ? new Promise<void>(f => { w.on('exit', () => f()); w.postMessage('bye'); setTimeout(f, 1000) }) : Promise.resolve()
    this.w = undefined
    holdExit(Promise.all([gone, this.pins?.close(), new Promise(f => setTimeout(f, 50))]).then(() => { this.l?.close() }))
  }
}

export function makeKeyer(c: KeyerCfg, rig: () => Rig | null): Keyer | null {
  switch (c.kind) {
    case 'winkeyer': return new WinKeyer(c)
    case 'cat': return new RigKeyer(c, rig)
    case 'line': return new LineKeyer(c, rig)
    case 'cwdaemon': return new CwDaemon(c)
    default: return null
  }
}
