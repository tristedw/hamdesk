import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { helper } from './helper.ts'

/** Runs MMTTY or 2Tone in its own window and passes text both ways. Windows only. */
export class Mmtty extends EventEmitter<{ rx: [string]; up: [boolean]; tx: [boolean]; mark: [number]; bad: [string] }> {
  private p?: ChildProcessWithoutNullStreams
  private buf = ''
  private text = ''
  private t?: NodeJS.Timeout
  private done?: (ok: boolean) => void
  up = false
  sending = false
  constructor(path: string, more = '', run: [string, string[]] | null = null) {
    super()
    try {
      if (!run && process.platform !== 'win32') throw new Error('MMTTY and 2Tone only run on Windows')
      const [f, a] = run ?? [helper(), []]
      const p = this.p = spawn(f, [...a, 'mmtty', path, more], { windowsHide: true })
      p.on('error', e => this.emit('bad', e.message)); p.stdin.on('error', () => {})
      p.on('exit', () => this.gone())
      p.stdout.on('data', d => { this.buf += d; const l = this.buf.split(/\r?\n/); this.buf = l.pop()!; l.forEach(x => this.line(x)) })
    } catch (e) { setTimeout(() => this.emit('bad', (e as Error).message)) }
  }
  private gone() { if (this.up) { this.up = false; this.emit('up', false) } this.finish(false) }
  private finish(ok: boolean) { const f = this.done; this.done = undefined; f?.(ok) }
  private line(l: string) {
    const k = l[0], v = +l.slice(2)
    if (k === 'H') { if (v) { this.up = true; this.emit('up', true) } else this.gone() }
    else if (k === 'E') this.emit('bad', l.slice(2))
    else if (k === 'F') this.emit('mark', v)
    else if (k === 'P') { this.sending = v === 1; this.emit('tx', this.sending); if (!this.sending) this.finish(true) }
    // what it sends comes back too, only pass on what it heard
    else if (k === 'C' && !this.sending) { this.text += String.fromCharCode(v); this.t ??= setTimeout(() => { this.t = undefined; const s = this.text.replace(/\r\n?/g, '\n'); this.text = ''; this.emit('rx', s) }, 60) }
  }
  private put(s: string) { if (this.up) this.p?.stdin.write(s + '\n') }
  /** resolves when it is back in receive */
  send(text: string) {
    if (!this.up) return Promise.resolve(false)
    this.finish(false)
    const s = text.replace(/[\r\n]+/g, ' ').toUpperCase()
    return new Promise<boolean>(f => { this.done = f; this.put('T ' + s); setTimeout(() => { if (this.done === f) this.finish(true) }, 5000 + s.length * 400) })
  }
  stop() { this.put('A'); this.finish(false) }
  close() { this.stop(); this.put('Q'); const p = this.p; setTimeout(() => p?.kill(), 1500); this.removeAllListeners(); this.on('bad', () => {}) }
}
