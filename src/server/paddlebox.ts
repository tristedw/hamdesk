import { EventEmitter } from 'node:events'
import { performance } from 'node:perf_hooks'
import { BOX, BoxReader, SCRIPT_RANGE, Strokes, type BoxKey, type El, type PaddleState, type ScriptSet } from '../core/station.ts'
import { Link } from './link.ts'

/** The remote CW keyer on USB: its settings, its paddle and its light. */
export class PaddleBox extends EventEmitter<{ state: [PaddleState]; key: [boolean]; el: [El]; text: [string] }> {
  s: PaddleState = { s: 'wait', v: {}, fw: 0, wait: 0, takes: false }
  private link: Link
  private ask?: NodeJS.Timeout
  private save?: NodeJS.Timeout
  private keyed = false
  private want = false
  private strokes = new Strokes(e => { if (this.s.takes) this.emit('el', e) })
  private read = new BoxReader({
    report: (v, fw, wait) => { clearInterval(this.ask); const first = this.s.s !== 'on'; this.put({ s: 'on', why: undefined, v, fw, wait }); if (first) this.aim() },
    wait: n => this.put({ wait: n }),
    key: down => { if (this.s.s !== 'on' || down === this.keyed) return; this.keyed = down; this.emit('key', down); this.strokes.key(down, performance.now(), this.s.v.W ?? 28) },
    text: c => this.emit('text', c),
  })
  constructor(path: string) {
    super()
    // it only talks while DTR is up, and goes back to typing by itself when DTR drops
    this.link = new Link({ serial: { path, baud: 115200, dtr: 'on', rts: 'on', hupcl: true } })
    this.link.on('data', d => this.read.feed(d))
    this.link.on('open', () => {
      let n = 0
      const go = () => { this.link.write('H0\nS1\nQ\n'); if (n++ === 4) this.put({ why: 'Nothing on this port answers like the keyer' }) }
      clearInterval(this.ask); this.ask = setInterval(go, 900); go()
    })
    this.link.on('close', w => { clearInterval(this.ask); this.lift(); this.put({ s: 'wait', takes: false, why: /access|denied|busy|lock|temporarily/i.test(w) ? 'Another program has the keyer open. Close its web page and it connects by itself.' : /no such|not found|cannot find|unknown error code/i.test(w) ? 'The keyer is not plugged in' : w === 'closed' ? 'The keyer was unplugged' : w }) })
  }
  private put(p: Partial<PaddleState>) { this.s = { ...this.s, ...p }; this.emit('state', this.s) }
  private lift() { this.strokes.clear(); if (this.keyed) { this.keyed = false; this.emit('key', false) } }
  /** With this on the paddle comes to us and the keyer types nothing. */
  take(on: boolean) { if (on !== this.want) { this.want = on; this.aim() } }
  private aim() { if (this.s.s !== 'on' || this.s.takes === this.want) return; this.strokes.clear(); this.link.write(`H${this.want ? 1 : 0}\n`); this.put({ takes: this.want }) }
  set(k: BoxKey, v: number, keep = true) {
    const r = BOX[k]
    if (!r || !Number.isFinite(v)) throw new Error('The keyer has no such setting')
    if (this.s.s !== 'on') throw new Error('The keyer is not connected')
    const n = Math.min(r[1], Math.max(r[0], Math.round(v)))
    this.link.write(`${k}${n}\n`); this.put({ v: { ...this.s.v, [k]: n } })
    if (!keep) return
    // written to its memory once things settle
    clearTimeout(this.save); this.save = setTimeout(() => this.link.write('E\n'), 800)
  }
  script(k: keyof ScriptSet, v: string | number) {
    if (this.s.s !== 'on') throw new Error('The keyer is not connected')
    if (k === 'mode' ? !['r', 'w', 'l'].includes(String(v)) : !(k in SCRIPT_RANGE) || !Number.isFinite(+v)) throw new Error('The station script has no such setting')
    this.link.write(`J${k}=${k === 'mode' ? v : Math.round(+v)}\n`)
  }
  reset() { if (this.s.s !== 'on') throw new Error('The keyer is not connected'); clearTimeout(this.save); this.link.write('R\n') }
  close() {
    clearInterval(this.ask)
    if (this.save) clearTimeout(this.save)
    this.lift(); this.link.write('H0\nS0\n'); this.link.close(); this.removeAllListeners()
  }
}
