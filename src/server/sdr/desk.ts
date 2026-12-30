import { NET_PORT, NOSDR, USB_KINDS, Lines, centerFor, fftFor, noneWhy, sdrPrograms, sdrWhy, usbSdrs, windowFor, type Look, type SdrCfg, type SdrFound, type SdrKind, type SdrLine, type SdrState, type SdrView } from '../../core/sdr.ts'
import type { Info, Source } from './base.ts'
import { RtlTcp, SdrConnect, Spy, knocks } from './net.ts'
import { UsbSdr, listKind, running, usbIds } from './usb.ts'

export interface DeskTo {
  cfg: () => SdrCfg
  dial: (nr: number) => number
  /** is the radio sending, or was it a moment ago */
  busy: (nr: number) => boolean
  line: (l: SdrLine) => void
  state: (s: SdrState) => void
}
/** Runs the software radio while somebody looks at it, and lets go of it after that. */
export class SdrDesk {
  s: SdrState = NOSDR
  private src: Source | null = null
  private kind?: SdrKind
  private info?: Info
  private view: SdrView = { nr: 1, span: 0, gain: -1, fps: 10 }
  private seen = 0
  private win?: { lo: number; hi: number }
  private hz = 0
  /** where the samples in hand really came from */
  private at = 0
  private len = 0
  private lines = new Lines()
  private turn = 0
  private again?: NodeJS.Timeout
  private fails = 0
  private quiet = 0
  private wide = 0
  private tick: NodeJS.Timeout
  /** tests make this shorter */
  constructor(private to: DeskTo, private o = { idle: 15000, retry: 4000 }) { this.tick = setInterval(() => this.step(), 100) }

  private tell(p: Partial<SdrState>) { const s = { ...this.s, ...p }; if (JSON.stringify(s) === JSON.stringify(this.s)) return; this.s = s; this.to.state(s) }
  /** Asked every few seconds by an open panel. */
  watch(v: SdrView): SdrState {
    const n = (x: unknown, a: number, b: number, d: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(b, Math.max(a, x)) : d)
    const was = this.view
    this.view = { nr: v?.nr === 2 ? 2 : 1, span: v?.span ? n(v.span, 5000, 1e7, 0) : 0, gain: n(v?.gain, -1, 100, -1), fps: n(v?.fps, 1, 20, 10) }
    this.seen = Date.now()
    if (was.nr !== this.view.nr || was.span !== this.view.span) { this.win = undefined; this.aim() }
    if (was.gain !== this.view.gain) this.src?.gain(this.view.gain)
    if (was.fps !== this.view.fps) this.rate(true)
    if (this.s.s === 'off') { this.fails = 0; void this.start() }
    return this.s
  }
  /** Settings changed, or someone plugged something in. */
  restart() { this.stop(); if (Date.now() - this.seen < this.o.idle) { this.fails = 0; void this.start() } }
  /** What is there right now. Lets go of the SDR for a moment, a busy one does not show up. */
  async find(): Promise<{ found: SdrFound[]; why: string }> {
    this.stop()
    const me = this.turn
    await this.going
    const r = await this.look()
    if (me === this.turn) { this.tell({ found: r.found }); this.restart() }
    return { found: r.found, why: r.found.length ? '' : noneWhy(r.x) }
  }
  private stop(s: SdrState = { ...NOSDR, found: this.s.found, antennas: this.s.antennas }) {
    this.turn++; clearTimeout(this.again); this.again = undefined
    const x = this.src
    this.src = null; this.info = undefined; this.win = undefined; this.at = 0; this.lines.reset()
    if (x) { x.removeAllListeners(); x.on('bad', () => {}); x.close(); if (x instanceof UsbSdr) this.going = x.done }
    if (JSON.stringify(s) !== JSON.stringify(this.s)) { this.s = s; this.to.state(s) }
  }
  private going: Promise<void> = Promise.resolve()

  /** Everything that is there, and what is wrong with the rest. */
  async look(): Promise<{ found: SdrFound[]; x: Look }> {
    const c = this.to.cfg(), [ids, ps, ...l] = await Promise.all([usbIds(), running(), ...USB_KINDS.map(k => listKind(k, c.dir))])
    const own = new Set(l.flatMap(r => r.found).filter(f => f.kind !== 'soapy').map(f => f.kind))
    // SoapySDR lists the same ones again under its own names
    const found = l.flatMap(r => r.found).filter(f => f.kind !== 'soapy' || ![...own].some(k => f.id.includes(`driver=${k}`)))
    if (await knocks('127.0.0.1', NET_PORT.sdrconnect!)) found.push({ kind: 'sdrconnect', id: '', name: 'SDRplay through SDRconnect' })
    return { found, x: { usb: usbSdrs(ids), errs: l.flatMap(r => (r.err ? [r.err] : [])), programs: sdrPrograms(ps), platform: process.platform } }
  }
  private async start() {
    const me = ++this.turn, c = this.to.cfg()
    clearTimeout(this.again); this.again = undefined
    this.tell({ s: 'look', why: undefined, over: undefined })
    await this.going
    if (me !== this.turn) return
    let kind = c.kind, id = c.id, look: Look | undefined
    const usb = kind === 'auto' || USB_KINDS.includes(kind as SdrKind)
    if (usb) {
      const r = await this.look()
      if (me !== this.turn) return
      look = r.x; this.tell({ found: r.found })
      const f = kind === 'auto' ? r.found[0] : r.found.find(f => f.kind === kind && (!id || f.id === id)) ?? r.found.find(f => f.kind === kind)
      if (!f) { const e = look.errs.find(e => e.kind === kind); this.no(kind === 'auto' ? noneWhy(look) : sdrWhy(kind, e?.code ?? 'none', e?.text ?? '', look)); return }
      kind = f.kind; id = f.id
    }
    const k = kind as SdrKind, host = c.kind === 'auto' ? '127.0.0.1' : c.host || '127.0.0.1', port = (c.kind === 'auto' ? 0 : c.port) || NET_PORT[k]!
    this.kind = k; this.wide = this.want()
    this.hz = this.goal(Math.max(this.wide * 0.75, 1.5e6)) || 14.1e6
    const s = this.src = k === 'sdrconnect' ? new SdrConnect(host, port) : k === 'rtltcp' ? new RtlTcp(host, port, this.hz, this.wide, c.antenna) : k === 'spyserver' ? new Spy(host, port, this.hz, this.wide) : new UsbSdr(k, id, { rate: this.wide, antenna: c.antenna, dir: c.dir, hz: this.hz })
    s.on('up', i => { this.info = i; if (s instanceof SdrConnect) this.at = s.hz; this.fails = 0; this.win = undefined; this.tell({ s: 'on', name: i.name, why: undefined, most: i.usable, antennas: i.antennas }); s.gain(this.view.gain); this.aim() })
    s.on('over', v => this.tell({ over: v }))
    s.on('iq', (hz, rate, d) => this.iq(hz, rate, d))
    s.on('bad', async (code, text) => {
      if (this.src !== s) return
      const x = look ?? { programs: sdrPrograms(await running()), platform: process.platform }
      if (this.src !== s) return
      const net = !USB_KINDS.includes(k)
      this.no(net && code === 'open' ? `No SDR at ${host} port ${port}: ${text}.` : sdrWhy(k, code, text, x))
    })
  }
  private no(why: string) { this.stop({ s: 'no', why, found: this.s.found, antennas: this.s.antennas }); this.again = setTimeout(() => { if (Date.now() - this.seen < this.o.idle) void this.start() }, Math.min(60000, this.o.retry * 2 ** this.fails++)) }

  /** Most Hz to take in. A wide view needs a faster SDR, a narrow one leaves the computer alone. */
  private want() { const c = this.to.cfg(), s = this.view.span; return Math.min(Math.max(c.wide, 1e6), s > 1.5e6 ? s * 1.3 : 2e6) }
  /** Works out the window and where the SDR has to be. 0 when the radio's frequency is not known. */
  private goal(usable: number): number {
    const c = this.to.cfg(), dial = this.to.dial(this.view.nr)
    if (!dial) return 0
    const w = this.win = windowFor(dial, this.view.span || (c.tap === 'if' ? usable : 0), usable, this.win, c.tap !== 'if')
    // on the IF the radio does the tuning, the SDR stays where it is
    const x = c.tap === 'if' ? centerFor({ lo: c.ifHz - (w.hi - w.lo) / 2, hi: c.ifHz + (w.hi - w.lo) / 2 }, usable) : centerFor(w, usable) + c.shift
    return Math.round(x / (1 + c.ppm / 1e6))
  }
  private aim() {
    const i = this.info
    if (!i || !this.src) return
    if (this.want() > i.rate * 1.02 && this.want() > this.wide * 1.02) { this.restart(); return }
    let hz = this.goal(i.usable)
    if (!hz) return
    if (hz < i.lo || hz > i.hi) { const w = this.win!, c = this.to.cfg(), m = Math.round(((w.lo + w.hi) / 2 + c.shift) / (1 + c.ppm / 1e6)); hz = Math.min(i.hi, Math.max(i.lo, m)) }
    if (this.kind === 'sdrconnect' && this.at) { const [a, b] = this.span(this.at), e = i.usable / 2; if (Math.min(a, b) >= -e && Math.max(a, b) <= e) { this.rate(); return } }
    if (hz !== this.hz || this.kind === 'sdrconnect') { this.hz = hz; this.src.tune(hz) }
    this.rate()
  }
  /** The window as Hz from the middle of what the SDR takes in. */
  private span(at: number): [number, number] {
    const c = this.to.cfg(), w = this.win!, real = at * (1 + c.ppm / 1e6)
    if (c.tap !== 'if') return [w.lo + c.shift - real, w.hi + c.shift - real]
    const h = (w.hi - w.lo) / 2
    return c.flip ? [c.ifHz + h - real, c.ifHz - h - real] : [c.ifHz - h - real, c.ifHz + h - real]
  }
  private last = ''
  private rate(force = false) {
    const i = this.info, w = this.win
    if (!i || !w || !this.src) return
    this.len = fftFor(i.rate, w.hi - w.lo)
    // short ones are noisy, so take a few together
    const n = this.len * Math.max(1, Math.min(6, Math.floor(LONGEST / this.len))), ms = Math.round(1000 / this.view.fps), k = `${this.turn} ${n} ${ms}`
    if (force || k !== this.last) { this.last = k; this.src.burst(n, ms) }
  }
  private iq(hz: number, rate: number, d: Float32Array) {
    this.at = hz
    const w = this.win
    if (!w || !this.info || this.quiet > Date.now()) return
    const [a, b] = this.span(hz), o = this.lines.push(d, rate, Math.min(this.len || 8192, 2 ** Math.floor(Math.log2(d.length / 2))), a, b)
    if (o) this.to.line({ nr: this.view.nr, lo: Math.round(w.lo), hi: Math.round(w.hi), d: Buffer.from(o).toString('base64') })
  }
  private step() {
    if (this.s.s === 'off') return
    if (Date.now() - this.seen > this.o.idle) { this.stop(); return }
    if (this.to.busy(this.view.nr)) this.quiet = Date.now() + 250
    const c = this.to.cfg(), i = this.info
    if (!i) return
    const dial = this.to.dial(this.view.nr)
    if (!dial) return
    const w = windowFor(dial, this.view.span || (c.tap === 'if' ? i.usable : 0), i.usable, this.win, c.tap !== 'if')
    if (!this.win || w.lo !== this.win.lo || w.hi !== this.win.hi) this.aim()
  }
  close() { clearInterval(this.tick); this.stop() }
  /** The SDR is let go. */
  get done() { return this.going }
}
const LONGEST = 65536
