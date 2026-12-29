import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { helper } from './helper.ts'

/** Watches one key on Windows, also while another program is in front. */
export class HoldKey {
  up = false
  private p?: ChildProcessWithoutNullStreams
  private dead = false
  private t?: NodeJS.Timeout
  constructor(private vk: number, private on: (down: boolean) => void, private run = () => spawn(helper(), ['hold', String(vk)], { windowsHide: true })) { this.start() }
  private start() {
    let p: ChildProcessWithoutNullStreams
    try { p = this.p = this.run() } catch { return }
    let rest = ''
    const gone = () => { if (this.p !== p) return; this.p = undefined; this.up = false; this.on(false); if (!this.dead) this.t = setTimeout(() => this.start(), 3000) }
    p.stdin.on('error', () => {}); p.on('error', gone); p.on('exit', gone)
    p.stdout.on('data', d => { const l = (rest + d).split(/\r?\n/); rest = l.pop()!; for (const x of l) if (x === 'H 1') this.up = true; else if (x === 'K 1' || x === 'K 0') this.on(x === 'K 1') })
  }
  close() { this.dead = true; clearTimeout(this.t); const p = this.p; this.p = undefined; this.up = false; p?.stdin.end('Q\n'); if (p) setTimeout(() => p.kill(), 500).unref() }
}
