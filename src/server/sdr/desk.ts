import { NET_PORT, NOSDR, USB_KINDS, Lines, centerFor, halves, plan, PART, noneWhy, sdrPrograms, sdrWhy, usbSdrs, windowFor, windowIf, type Look, type SdrCfg, type SdrFound, type SdrKind, type SdrLine, type SdrState, type SdrView } from '../../core/sdr.ts'
import { IFS, MOVES, bumps, ifOf, offKey, slide, verdict, type Slide } from '../../core/iftap.ts'
import type { Info, Source } from './base.ts'
import { RtlTcp, SdrConnect, Spy, knocks } from './net.ts'
import { UsbSdr, listKind, running, usbIds } from './usb.ts'

const nap = (ms: number) => new Promise(r => setTimeout(r, ms))
export interface DeskTo {
  cfg: () => SdrCfg
  dial: (nr: number) => number
  /** is the radio sending, or was it a moment ago */
  busy: (nr: number) => boolean
  line: (l: SdrLine) => void
  mode: (nr: number) => string
  model: (nr: number) => string
  /** turns the dial of the radio, resolves when it is there */
  move: (nr: number, hz: number) => Promise<void>
  save: (c: Partial<SdrCfg>) => void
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
    this.view = { nr: v?.nr === 2 ? 2 : 1, span: v?.span ? n(v.span, 5000, 1e7, 0) : 0, gain: n(v?.gain, -1, 100, -1), fps: n(v?.fps, 1, 20, 10), bin: v?.bin ? n(v.bin, 1, 2000, 0) : 0, avg: n(v?.avg, 0, 0.95, 0), flat: v?.flat === true }
    this.seen = Date.now()
    if (was.nr !== this.view.nr || was.span !== this.view.span) { this.win = undefined; this.aim() }
    if (was.gain !== this.view.gain) this.src?.gain(this.view.gain)
    if (was.fps !== this.view.fps || was.bin !== this.view.bin) this.rate(true)
    if (this.s.s === 'off') { this.fails = 0; void this.start() }
    return this.s
  }
  /** Settings changed, or someone plugged something in. */
  restart() { this.stop(); if (Date.now() - this.seen < this.o.idle) { this.fails = 0; void this.start() } }
  /** Settings changed. Knobs turn while it runs, anything else starts over. */
  changed(was: SdrCfg, now: SdrCfg) {
    const o = { ...was, knobs: 0 }, n = { ...now, knobs: 0 }
    if (JSON.stringify(o) !== JSON.stringify(n) || !this.src || !this.kind) { this.restart(); return }
    for (const x of this.s.knobs ?? []) { const k = `${this.kind}.${x.id}`; if (was.knobs[k] !== now.knobs[k]) this.src.knob(x.id, now.knobs[k] ?? -1) }
  }
  /** What is there right now. Lets go of the SDR for a moment, a busy one does not show up. */
  async find(): Promise<{ found: SdrFound[]; why: string }> {
    this.stop()
    const me = this.turn
    await this.going
    const r = await this.look()
    if (me === this.turn) { this.tell({ found: r.found }); this.restart() }
    return { found: r.found, why: r.found.length ? '' : noneWhy(r.x) }
  }
  private stop(s: SdrState = { ...NOSDR, found: this.s.found, antennas: this.s.antennas, kind: this.s.kind, knobs: this.s.knobs }) {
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
    s.on('up', i => { this.info = i; if (s instanceof SdrConnect) this.at = s.hz; this.fails = 0; this.win = undefined; this.tell({ s: 'on', name: i.name, why: undefined, most: i.usable, antennas: i.antennas, kind: k, tap: this.to.cfg().tap === 'if' || undefined, ask: !this.to.cfg().known || undefined }); this.last = ''; this.part = { off: 0, n: 0 }; s.gain(this.view.gain); this.aim() })
    s.on('knobs', l => { this.tell({ knobs: l }); for (const x of l) { const v = this.to.cfg().knobs[`${k}.${x.id}`]; if (v !== undefined) s.knob(x.id, v) } })
    s.on('now', t => this.tell({ now: t }))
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
    const w = this.win = this.look1(dial, usable)
    // on the IF the radio does the tuning, the SDR stays where it is
    const x = c.tap === 'if' ? c.ifHz + usable * ASIDE : centerFor(w, usable) + c.shift
    return Math.round(x / (1 + c.ppm / 1e6))
  }
  private look1(dial: number, usable: number) { return this.to.cfg().tap === 'if' ? windowIf(dial, this.view.span, usable * (0.5 - ASIDE), this.win) : windowFor(dial, this.view.span, usable, this.win) }
  private aim() {
    const i = this.info
    if (!i || !this.src || this.catch) return
    if (this.want() > i.rate * 1.02 && this.want() > this.wide * 1.02) { this.restart(); return }
    let hz = this.goal(i.usable)
    if (!hz) return
    if (hz < i.lo || hz > i.hi) { if (this.to.cfg().tap === 'if') { this.no(`This SDR can not tune to ${this.to.cfg().ifHz / 1e6} MHz, so it can not listen to that IF. Check the number in the SDR settings.`); return } const w = this.win!, c = this.to.cfg(), m = Math.round(((w.lo + w.hi) / 2 + c.shift) / (1 + c.ppm / 1e6)); hz = Math.min(i.hi, Math.max(i.lo, m)) }
    if (this.kind === 'sdrconnect' && this.at) { const [a, b] = this.span(this.at), e = i.usable / 2; if (Math.min(a, b) >= -e && Math.max(a, b) <= e) { this.rate(); return } }
    if (hz !== this.hz || this.kind === 'sdrconnect') { this.hz = hz; this.src.tune(hz) }
    this.rate()
  }
  /** The window as Hz from the middle of what the SDR takes in. */
  private span(at: number): [number, number] {
    const c = this.to.cfg(), w = this.win!, real = at * (1 + c.ppm / 1e6)
    if (c.tap !== 'if') return [w.lo + c.shift - real, w.hi + c.shift - real]
    const dial = this.to.dial(this.view.nr), way = c.flip ? -1 : 1, mid = c.ifHz + c.off[offKey(this.to.mode(this.view.nr))] - real
    return [mid + (w.lo - dial) * way, mid + (w.hi - dial) * way]
  }
  private last = ''
  private part = { off: 0, n: 0 }
  private rate(force = false) {
    const i = this.info, w = this.win
    if (!i || !w || !this.src || this.hooking) return
    const [a, z] = this.span(this.kind === 'sdrconnect' ? this.at || this.hz : this.hz), lo = Math.min(a, z), hi = Math.max(a, z)
    let r = i.rate
    if (this.src.cuts) {
      const m = halves(i.rate, hi - lo), h = (i.rate / 2 ** this.part.n) * PART * 0.5
      if (m !== this.part.n || (m && (lo < this.part.off - h - 1 || hi > this.part.off + h + 1))) { this.part = { off: m ? (lo + hi) / 2 : 0, n: m }; this.src.cut(this.part.off, m) }
      r /= 2 ** m
    }
    const p = plan(r, hi - lo, this.view.fps, this.view.bin), n = p.len * p.n, ms = Math.round(1000 / this.view.fps), k = `${this.turn} ${n} ${ms} ${p.len}`
    this.len = p.len
    if (force || k !== this.last) { this.last = k; this.src.burst(n, ms) }
  }
  private iq(hz: number, rate: number, d: Float32Array) {
    this.at = hz
    if (this.catch) { this.catch(hz, rate, d); return }
    const w = this.win
    if (!w || !this.info || this.quiet > Date.now()) return
    // the radio tells its new frequency a bit after the band slid along
    if (this.to.cfg().tap === 'if') { const f = this.to.dial(this.view.nr); if (f !== this.was) { this.was = f; if (Date.now() - this.drew < 500) { this.quiet = Date.now() + 200 + 900 / this.view.fps; return } } }
    this.drew = Date.now()
    const [a, b] = this.span(hz), o = this.lines.push(d, rate, Math.min(this.len || 8192, 2 ** Math.floor(Math.log2(d.length / 2))), a, b, { avg: this.view.avg, flat: this.view.flat, mid: !this.part.n })
    if (o) this.to.line({ nr: this.view.nr, lo: Math.round(w.lo), hi: Math.round(w.hi), d: Buffer.from(o).toString('base64') })
  }
  private step() {
    if (this.s.s === 'off') return
    if (this.hooking) return
    if (Date.now() - this.seen > this.o.idle) { this.stop(); return }
    if (this.to.busy(this.view.nr)) this.quiet = Date.now() + 100 + 900 / this.view.fps
    const i = this.info
    if (!i) return
    const dial = this.to.dial(this.view.nr)
    if (!dial) return
    const w = this.look1(dial, i.usable)
    if (!this.win || w.lo !== this.win.lo || w.hi !== this.win.hi) this.aim()
    // on an IF the dial moves the band, not the window
    else if (this.to.cfg().tap === 'if') this.rate()
  }

  private was = 0
  private drew = 0
  // ---- how is it hooked up
  hooking = false
  private catch?: (hz: number, rate: number, d: Float32Array) => void
  /** Samples from around a frequency. */
  private grab(f: number): Promise<Float32Array | null> {
    const i = this.info!, s = this.src!, hz = Math.round(f + (i.usable > 6e5 ? 2e5 : 0)), l: Float32Array[] = []
    if (hz < i.lo || hz > i.hi) return Promise.resolve(null)
    return new Promise(ok => {
      const end = (v: Float32Array | null) => { clearTimeout(t); this.catch = () => {}; ok(v) }, t = setTimeout(() => end(null), 3000), from = Date.now()
      // some SDRs still send a little from before
      this.catch = (at, rate, d) => { if (Math.abs(at - hz) > 2000 || Date.now() - from < 120) return; l.push(d); if (l.length >= 5) end(bumps(l, rate, f - at)) }
      s.tune(hz)
    })
  }
  /** Moves the dial a little and looks which way the signals go, on every IF it could be. */
  async hook(): Promise<{ ok: boolean; say: string }> {
    if (this.hooking) throw new Error('Already looking')
    const nr = this.view.nr, dial = this.to.dial(nr)
    if (!dial) throw new Error('Connect the radio first, its dial has to move for this')
    if (this.to.busy(nr)) throw new Error('The radio is sending')
    this.seen = Date.now()
    if (this.s.s === 'off' || this.s.s === 'no') { this.fails = 0; void this.start() }
    for (let k = 0; k < 150 && (this.s.s === 'look' || this.s.s === 'off'); k++) await nap(100)
    if (this.s.s !== 'on' || !this.src || !this.info) return { ok: false, say: this.s.why ?? 'The SDR did not start.' }
    const src = this.src, c = this.to.cfg(), own = ifOf(this.to.model(nr))
    const first = [...new Set([own, c.ifHz].filter(Boolean))], rest = IFS.map(x => x[1]).filter(f => !first.includes(f))
    let put = dial, best: { f: number; s: Slide; v: 'flip' | 'plain' } | undefined, band = false
    const good = () => { if (this.src !== src) throw new Error('The SDR went away while looking'); if (this.to.busy(nr)) throw new Error('The radio started sending, so this stopped'); if (Math.abs(this.to.dial(nr) - put) > 20) throw new Error('Someone turned the dial, so this stopped. Try again') }
    this.hooking = true; this.catch = () => {}; this.tell({ hook: true })
    try {
      src.cut(0, 0); this.part = { off: 0, n: 0 }; src.burst(LONGEST, 60)
      for (const l of [[dial, ...first], rest]) {
        const got = new Map<number, Float32Array[]>()
        for (const m of MOVES) {
          good(); put = dial + m; await this.to.move(nr, put)
          for (const f of l) { good(); const b = await this.grab(f); if (b) got.set(f, [...(got.get(f) ?? []), b]) }
        }
        for (const [f, p] of got) {
          if (p.length < MOVES.length) continue
          const s = slide(p), v = verdict(s)
          if (f === dial) band = v === 'still'
          else if ((v === 'flip' || v === 'plain') && (!best || s[v] > best.s[best.v] + 0.03)) best = { f, s, v }
        }
        if (best || band) break
      }
    } finally {
      // back to where it was, but not when a person has it now
      if (put !== dial && Math.abs(this.to.dial(nr) - put) <= 20 && !this.to.busy(nr)) await this.to.move(nr, dial).catch(() => {})
      this.hooking = false; this.catch = undefined; this.last = ''; this.hz = 0; this.tell({ hook: undefined })
      if (this.src === src) this.aim()
    }
    if (best) {
      const same = best.f === c.ifHz
      this.to.save({ tap: 'if', ifHz: best.f, flip: best.v === 'flip', ...(same ? {} : { off: { U: 0, L: 0, C: 0, O: 0 } }) })
      return { ok: true, say: `It hangs on the IF of the radio, at ${best.f / 1e6} MHz${best.v === 'flip' ? ', turned around' : ''}. If signals sit a little off, right click the one you hear and pick "I hear this one".` }
    }
    if (band) { this.to.save({ tap: 'antenna' }); return { ok: true, say: 'It hears the band itself, so it is on an antenna.' } }
    return { ok: false, say: 'Could not tell. This needs a band with a few strong signals, so try again on a busy one. If it never works, the SDR may get no signal.' }
  }
  /** The signal shown at hz is the one the radio is on. */
  lineUp(hz: number): Partial<SdrCfg> {
    const c = this.to.cfg(), nr = this.view.nr, k = offKey(this.to.mode(nr)), dial = this.to.dial(nr)
    if (c.tap !== 'if') throw new Error('This is only for an SDR on the IF of the radio')
    if (!dial || !Number.isFinite(hz)) throw new Error('The radio is not connected')
    const v = Math.round(c.off[k] + (hz - dial) * (c.flip ? -1 : 1))
    if (Math.abs(v) > 50000) throw new Error('That is too far off. Check the IF frequency in the SDR settings')
    // the other sideband sits on the other side
    const o = k === 'U' ? 'L' : 'U'
    return { off: { ...c.off, [k]: v, ...((k === 'U' || k === 'L') && !c.off[o] ? { [o]: -v } : {}) } }
  }
  close() { clearInterval(this.tick); this.stop() }
  /** The SDR is let go. */
  get done() { return this.going }
}
const LONGEST = 65536
/** On an IF the dial sits this much off the middle of the SDR, there is a false signal in the middle. */
const ASIDE = 0.08
