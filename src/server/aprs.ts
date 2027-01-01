import fs from 'node:fs'
import net from 'node:net'
import { AprsBook, aprsFilter, follows, isFollow, parseAprs, type AprsCfg, type AprsState, type AprsStn } from '../core/aprs.ts'
import { distance } from '../core/geo.ts'

export interface AprsTo {
  state: (s: AprsState) => void
  add: (l: AprsStn[], del: string[]) => void
}
export interface AprsWant { c: AprsCfg; login: string; /** calls of the station, and our own */ calls: string[]; at: [number, number] | null; from?: AprsState['from']; /** why there is nothing to connect for */ why?: string; version: string }

const DAY = 86400000
/** Listens to an APRS server. It logs in as a listener and has nothing in it that could send a packet. */
export class AprsDesk {
  s: AprsState = { s: 'off' }
  book: AprsBook
  private w?: AprsWant
  private sock?: net.Socket
  private buf = ''
  private re?: NodeJS.Timeout
  private tries = 0
  private heard = 0
  private said = ''
  private add = new Set<string>()
  private del = new Set<string>()
  private ticks: NodeJS.Timeout[] = []
  private saved = 0
  constructor(private file: string, private to: AprsTo, private o = { quiet: 90000, flush: 1000 }) { this.book = new AprsBook(this.load()) }

  private load(): AprsStn[] { try { const l = JSON.parse(fs.readFileSync(this.file, 'utf8')) as AprsStn[]; return Array.isArray(l) ? l.filter(s => s && typeof s.name === 'string' && Array.isArray(s.trail)) : [] } catch { return [] } }
  private save() {
    if (this.saved === this.seen) return
    this.saved = this.seen
    try { fs.writeFileSync(this.file + '.new', JSON.stringify([...this.book.m.values()])); fs.renameSync(this.file + '.new', this.file) } catch { /* only a head start for next time */ }
  }
  private seen = 0
  private tell(s: AprsState) { const x = { ...s, at: this.middle() ?? undefined, from: this.middle() ? (this.beacon() ? 'beacon' as const : this.w?.from) : undefined }; if (JSON.stringify(x) === JSON.stringify(this.s)) return; this.s = x; this.to.state(x) }
  private beacon() { const c = this.w?.c.call, s = c ? this.book.m.get(c) : undefined; return s?.lat !== undefined ? [s.lat, s.lon!] as [number, number] : null }
  /** The station is where its own beacon says, when it has one. */
  private middle() { return this.beacon() ?? this.w?.at ?? null }
  private calls() { const w = this.w!; return [...w.calls.map(c => c + '*'), ...(w.c.call ? [w.c.call] : []), ...w.c.follow].filter(isFollow) }
  private filter() { return aprsFilter(this.middle(), this.w!.c.range, this.calls()) }

  /** Takes new settings. Only connects again when it has to. */
  set(w: AprsWant) {
    const o = this.w
    this.w = w
    if (!w.c.on || w.why) { this.shut(); this.tell(w.c.on ? { s: 'no', why: w.why } : { s: 'off' }); return }
    if (!this.ticks.length) this.ticks = [setInterval(() => this.flush(), this.o.flush), setInterval(() => this.watch(), 15000), setInterval(() => this.save(), 300000)]
    this.trim(); this.sweep()
    if (this.sock || this.re) {
      if (o && o.c.host === w.c.host && o.c.port === w.c.port && o.login === w.login) { this.aim(); this.tell(this.s); return }
      this.drop()
    }
    this.tries = 0; this.open()
  }
  /** Changes what we hear without hanging up. */
  private aim() { const f = this.filter(); if (f === this.said || this.s.s !== 'on') return; this.said = f; this.sock?.write(`#filter ${f}\r\n`) }

  private open() {
    const w = this.w!
    this.re = undefined; this.buf = ''; this.said = ''; this.heard = Date.now()
    this.tell({ s: 'wait', why: this.s.s === 'wait' ? this.s.why : undefined })
    const s = this.sock = net.connect(w.c.port, w.c.host)
    let why = ''
    s.setNoDelay(true)
    s.on('connect', () => { this.said = this.filter(); s.write(`user ${w.login} pass -1 vers HamDesk ${w.version} filter ${this.said}\r\n`) })
    s.on('data', d => {
      this.heard = Date.now(); this.buf += d.toString('latin1')
      const l = this.buf.split('\n')
      this.buf = l.pop() ?? ''
      if (this.buf.length > 4096) this.buf = ''
      for (const x of l) {
        const t = Buffer.from(x.replace(/\r$/, ''), 'latin1').toString('utf8')
        if (!t.startsWith('#')) { this.line(t); continue }
        const m = t.match(/^# logresp \S+ \w+,? *(?:server (\S+))?/i)
        if (m) { this.tries = 0; this.tell({ s: 'on', server: m[1]?.replace(/,$/, '') || w.c.host }) }
        else if (/port full|invalid|not allowed|denied/i.test(t)) why = `The APRS server said: ${t.slice(1).trim().slice(0, 120)}`
      }
    })
    s.on('error', e => { why ||= (e as NodeJS.ErrnoException).code === 'ENOTFOUND' ? `Could not find ${w.c.host}. Check the internet connection.` : `The APRS server does not answer: ${e.message}` })
    s.on('close', () => {
      if (this.sock !== s) return
      this.sock = undefined
      this.tell({ s: 'wait', why: why || 'Lost the APRS server. Connecting again.' })
      this.re = setTimeout(() => this.open(), Math.min(120000, 3000 * 2 ** Math.min(this.tries++, 6)))
    })
  }
  private watch() {
    // servers say something every 20 seconds
    if (this.sock && Date.now() - this.heard > this.o.quiet) this.sock.destroy()
    this.sweep()
  }
  private far(s: AprsStn) { const m = this.middle(); return s.lat !== undefined && (!m || distance(m, [s.lat, s.lon!]) > this.w!.c.range) }
  private kept(s: AprsStn) { return follows(this.calls(), s.name) }
  private line(t: string) {
    const p = parseAprs(t)
    if (!p) return
    this.seen++
    const had = this.book.m.has(p.name), mine = p.name === this.w!.c.call, s = this.book.add(p, Date.now())
    if (!s) { if (p.dead && had) this.gone(p.name); return }
    if (mine && p.lat !== undefined) { this.trim(); this.aim(); this.tell(this.s) }
    if (this.far(s) && !this.kept(s)) { this.book.m.delete(s.name); if (had) this.gone(s.name); return }
    this.add.add(s.name); this.del.delete(s.name)
  }
  private gone(n: string) { this.add.delete(n); this.del.add(n) }
  private trim() { for (const s of [...this.book.m.values()]) if (this.far(s) && !this.kept(s)) { this.book.m.delete(s.name); this.gone(s.name) } }
  private sweep() {
    const now = Date.now(), keep = this.w!.c.keep * 60000
    // the ones someone follows stay a day, they are missed most when they go quiet
    for (const s of [...this.book.m.values()]) if (now - s.at > (this.kept(s) ? Math.max(DAY, keep) : keep)) { this.book.m.delete(s.name); this.gone(s.name) }
    for (const n of this.book.sweep(0)) this.gone(n)
  }
  private flush() {
    if (!this.add.size && !this.del.size) return
    this.to.add([...this.add].flatMap(n => this.book.m.get(n) ?? []), [...this.del])
    this.add.clear(); this.del.clear()
  }
  list() { return { s: this.s, list: this.s.s === 'off' ? [] : [...this.book.m.values()] } }
  private drop() { clearTimeout(this.re); this.re = undefined; const s = this.sock; this.sock = undefined; s?.destroy() }
  private shut() { this.drop(); this.ticks.forEach(clearInterval); this.ticks = []; this.save() }
  close() { this.shut() }
}
