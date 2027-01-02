import { Iambic } from '../core/iambic.ts'
import { MORSE } from '../core/morse.ts'
import type { El } from '../core/station.ts'

const READ = new Map<string, string>()
for (const [c, m] of Object.entries(MORSE)) if (!READ.has(m)) READ.set(m, c)
/** The window says twice a second or more that a key is still down. Without that it is let go. */
const SILENT = 900
/** Nobody holds a key this long, something is lying on it. */
const LONG = 15_000
export interface ArrowsTo {
  /** why it can not key right now, asked when it starts from rest */
  no: () => string
  /** an element starts. false: it can not go out, stop here */
  el: (e: El) => boolean
  key: (down: boolean, at: number, wpm: number) => void
  text: (c: string) => void
}
/** Two keys of the keyboard as a paddle. It runs here and not in the window, so a busy window does not bend the timing. */
export class Arrows {
  private down = new Set<'dit' | 'dah'>()
  private heard = 0
  private moved = 0
  private watch: ReturnType<typeof setInterval> | undefined
  private ups = new Set<ReturnType<typeof setTimeout>>()
  private end: ReturnType<typeof setTimeout> | undefined
  private code = ''
  private k = new Iambic({
    now: () => performance.now(), after: (ms, f) => { const t = setTimeout(f, ms); return () => clearTimeout(t) },
    el: (e, at, len) => {
      if (!this.to.el(e)) { queueMicrotask(() => this.clear()); return }
      const t = Date.now() + at - performance.now(), dit = 1200 / e.wpm
      this.to.key(true, t, e.wpm)
      const up = setTimeout(() => { this.ups.delete(up); this.to.key(false, t + len, e.wpm) }, t + len - Date.now())
      this.ups.add(up)
      clearTimeout(this.end); this.code += e.dah ? '-' : '.'
      this.end = setTimeout(() => {
        this.to.text(READ.get(this.code) ?? '*'); this.code = ''
        this.end = setTimeout(() => this.to.text(' '), dit * 3)
      }, len + dit * 2.2)
    },
  })
  constructor(private to: ArrowsTo) {}
  set(wpm: number, b: boolean) { this.k.wpm = Math.min(50, Math.max(5, wpm || 20)); this.k.b = b }
  press(k: 'dit' | 'dah') {
    if (!this.k.on) { const no = this.to.no(); if (no) throw new Error(no) }
    this.down.add(k); this.heard = this.moved = Date.now(); this.k.press(k)
    this.watch ??= setInterval(() => { const n = Date.now(); if (!this.down.size) { clearInterval(this.watch); this.watch = undefined } else if (n - this.heard > SILENT || n - this.moved > LONG) this.clear() }, 200)
  }
  release(k: 'dit' | 'dah') { this.down.delete(k); this.heard = this.moved = Date.now(); this.k.release(k) }
  still() { this.heard = Date.now() }
  /** Both keys up. The dit or dah under way still ends by itself. */
  clear() { this.down.clear(); clearInterval(this.watch); this.watch = undefined; this.k.clear() }
  close() { this.clear(); clearTimeout(this.end); if (this.ups.size) this.to.key(false, Date.now(), this.k.wpm); this.ups.forEach(clearTimeout); this.ups.clear() }
}
