import http from 'node:http'
import { EventEmitter } from 'node:events'
import { performance } from 'node:perf_hooks'
import { BOX, BoxReader, SCRIPT_RANGE, Strokes, type BoxKey, type El, type PaddleState, type ScriptSet } from '../core/station.ts'
import { Link, pads } from './link.ts'

/** The keyer's old web page, from before HamDesk had its settings. It reads the same port and takes half of what comes in. */
export const OLD_PAGE = 7373
const old = (port: number, path: string, body?: string) => new Promise<string>(f => {
  const r = http.request({ host: '127.0.0.1', port, path, method: body ? 'POST' : 'GET', timeout: 1500, headers: body ? { 'content-type': 'application/json', 'content-length': body.length } : {} }, a => {
    let t = ''; a.setEncoding('utf8'); a.on('data', d => { if (t.length < 20000) t += d }); a.on('end', () => f(a.statusCode === 200 ? t : '')); a.on('error', () => f(''))
  })
  r.on('error', () => f('')); r.on('timeout', () => r.destroy()); r.end(body)
})
export const oldPageUp = async (port = OLD_PAGE) => { try { const j = JSON.parse(await old(port, '/api/state')); return !!j && typeof j === 'object' && 'keyer' in j && 'bridge' in j } catch { return false } }
/** Takes it out of the login items, which also ends it. False when it was started by hand and still runs. */
export async function oldPageOff(port = OLD_PAGE) {
  await old(port, '/api/login', '{"on":false}')
  for (let i = 0; i < 8; i++) { await new Promise(r => setTimeout(r, 500)); if (!(await oldPageUp(port))) return true }
  return false
}

export interface BoxOpts { /** boards that could be the keyer */ list?: () => Promise<string[]>; /** ports something else in here uses */ taken?: () => Set<string>; page?: number; every?: number }
/** The remote CW keyer on USB: its settings, its paddle and its light. Without a path it finds the keyer itself. */
export class PaddleBox extends EventEmitter<{ state: [PaddleState]; key: [boolean]; el: [El]; text: [string] }> {
  s: PaddleState = { s: 'wait', v: {}, fw: 0, wait: 0, takes: false }
  private link?: Link
  private ask?: NodeJS.Timeout
  private save?: NodeJS.Timeout
  private look?: NodeJS.Timeout
  private keyed = false
  private want = false
  private dead = false
  private asked = 0
  private turn = 0
  /** boards that did not answer, until they are unplugged */
  private not = new Set<string>()
  private strokes = new Strokes(e => { if (this.s.takes) this.emit('el', e) })
  private read = new BoxReader({
    report: (v, fw, wait) => this.is({ v, fw, wait }),
    wait: n => this.put({ wait: n }),
    key: down => { if (this.first()) this.is({ v: { W: 28 }, fw: 1, wait: 0 }); if (this.s.s !== 'on' || down === this.keyed) return; this.keyed = down; this.emit('key', down); this.strokes.key(down, performance.now(), this.s.v.W ?? 28) },
    text: c => { if (this.first() && /[A-Z0-9?]/.test(c)) this.is({ v: { W: 20 }, fw: 0, wait: 0 }); if (this.s.s === 'on') this.emit('text', c) },
  })
  constructor(private path: string, private o: BoxOpts = {}) { super(); this.find() }
  /** The two oldest firmwares never answer. They show themselves when the paddle is used. */
  private first() { return this.s.s !== 'on' && this.asked > 4 }
  private is(p: Pick<PaddleState, 'v' | 'fw' | 'wait'>) {
    clearInterval(this.ask); const was = this.s.s === 'on'
    this.put({ s: 'on', why: undefined, ...p })
    if (was) return
    // those can't say how fast they are, so tell them
    if (p.fw < 2) this.link?.write(`W${p.v.W}\n`)
    this.aim()
  }
  /** Looks for the keyer, and keeps an eye on the old web page. */
  private async find() {
    clearTimeout(this.look); const me = ++this.turn, stale = () => this.dead || me !== this.turn
    const page = await oldPageUp(this.o.page)
    if (stale()) return
    if (page) { this.drop(); this.put({ s: 'wait', takes: false, old: true, why: 'The old keyer web page is running and has the keyer. Turn it off, HamDesk does all of it now.' }) }
    else {
      if (this.s.old) this.put({ old: undefined, why: undefined })
      // now and then a pulled plug goes unnoticed, so see if the board is still there
      if (this.link && !this.path) {
        const all = await (this.o.list ?? pads)().catch(() => null)
        if (stale()) return
        if (all && this.s.port && !all.includes(this.s.port)) { this.drop(); this.lost('The keyer was unplugged') }
      }
      if (!this.link) {
        let at = this.path
        if (!at) {
          const used = this.o.taken?.(), all = (await (this.o.list ?? pads)().catch(() => [] as string[])).filter(p => !used?.has(p))
          if (stale()) return
          for (const p of this.not) if (!all.includes(p)) this.not.delete(p)
          at = all.find(p => !this.not.has(p)) ?? ''
          if (!at) this.put({ why: all.length ? 'What is plugged in does not answer like the keyer. Unplug it and plug it in again.' : 'Plug in the keyer, HamDesk finds it by itself', port: undefined })
        }
        if (at) this.open(at)
      }
    }
    // asking a closed port on this computer costs next to nothing
    this.look = setTimeout(() => this.find(), this.o.every ?? (this.s.s === 'on' ? 10000 : 3000))
  }
  private open(path: string) {
    // it only talks while DTR is up, and goes back to typing by itself when DTR drops
    const l = this.link = new Link({ serial: { path, baud: 115200, dtr: 'on', rts: 'on', hupcl: true } })
    this.put({ port: path })
    l.on('data', d => this.read.feed(d))
    l.on('open', () => {
      this.asked = 0
      const go = () => {
        l.write('H0\nS1\nQ\n')
        if (this.asked++ !== 4) return
        this.put({ why: 'Nothing answers yet. Press the paddle, the first firmware only shows itself then.' })
        if (!this.path) void this.next(path)
      }
      clearInterval(this.ask); this.ask = setInterval(go, 900); go()
    })
    l.on('close', w => {
      const busy = /access|denied|busy|lock|temporarily/i.test(w)
      this.lost(busy ? 'Another program has the keyer open. Close it and HamDesk connects by itself.' : /no such|not found|cannot find|unknown error code/i.test(w) ? 'The keyer is not plugged in' : w === 'closed' ? 'The keyer was unplugged' : w)
      // it can come back under another name
      if (!this.path) { l.close(); if (this.link === l) this.link = undefined; clearTimeout(this.look); this.look = setTimeout(() => this.find(), Math.min(1000, this.o.every ?? 1000)) }
    })
  }
  /** Moves on when another board could be the keyer. */
  private async next(path: string) {
    const used = this.o.taken?.(), all = await (this.o.list ?? pads)().catch(() => [] as string[])
    if (this.dead || this.s.s === 'on' || this.s.port !== path || !all.some(p => p !== path && !this.not.has(p) && !used?.has(p))) return
    this.not.add(path); this.link?.close(); this.link = undefined; clearInterval(this.ask); this.find()
  }
  private lost(why: string) { clearInterval(this.ask); this.asked = 0; this.lift(); this.put({ s: 'wait', takes: false, why }) }
  private drop() { clearInterval(this.ask); clearTimeout(this.save); this.lift(); this.link?.close(); this.link = undefined }
  private put(p: Partial<PaddleState>) { if (Object.entries(p).every(([k, v]) => this.s[k as keyof PaddleState] === v)) return; this.s = { ...this.s, ...p }; this.emit('state', this.s) }
  private lift() { this.strokes.clear(); if (this.keyed) { this.keyed = false; this.emit('key', false) } }
  /** With this on the paddle comes to us and the keyer types nothing. */
  take(on: boolean) { if (on !== this.want) { this.want = on; this.aim() } }
  private aim() { const to = this.want && this.s.fw > 0; if (this.s.s !== 'on' || this.s.takes === to) return; this.strokes.clear(); this.link?.write(`H${to ? 1 : 0}\n`); this.put({ takes: to }) }
  private need() { if (this.s.s !== 'on') throw new Error('The keyer is not connected') }
  set(k: BoxKey, v: number, keep = true) {
    const r = BOX[k]
    if (!r || !Number.isFinite(v)) throw new Error('The keyer has no such setting')
    this.need()
    if (this.s.v[k] === undefined) throw new Error('This keyer has older firmware without that setting')
    const n = Math.min(r[1], Math.max(r[0], Math.round(v)))
    this.link?.write(`${k}${n}\n`); this.put({ v: { ...this.s.v, [k]: n } })
    if (!keep) return
    // written to its memory once things settle
    clearTimeout(this.save); this.save = setTimeout(() => this.link?.write('E\n'), 800)
  }
  script(k: keyof ScriptSet, v: string | number) {
    this.need()
    if (this.s.fw < 5) throw new Error('This keyer has older firmware without that setting')
    if (k === 'mode' ? !['r', 'w', 'l'].includes(String(v)) : !(k in SCRIPT_RANGE) || !Number.isFinite(+v)) throw new Error('The station script has no such setting')
    this.link?.write(`J${k}=${k === 'mode' ? v : Math.round(+v)}\n`)
  }
  reset() { this.need(); if (this.s.fw < 4) throw new Error('This keyer has older firmware that can not reset itself'); clearTimeout(this.save); this.link?.write('R\n') }
  close() {
    this.dead = true; clearTimeout(this.look)
    this.link?.write('H0\nS0\n'); this.drop(); this.removeAllListeners()
  }
}
