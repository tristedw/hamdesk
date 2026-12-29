import type { RotorMem } from '../../core/rotor.ts'

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
const wrap = (d: number) => ((d % 360) + 360) % 360
type P = { adc: number; raw: number; user: number }
const fresh = () => ({ range: 450, start: 0, leadCw: 10, leadCcw: 10, runoff: 9, stall: 3000, maxrun: 120, dirdly: 1500, margin: 1, db: 10, ovl: 0, avg: 16, tune: 1, filt: 16 })

/**
 * A pretend G-450ADC with the controller firmware in front of it. The pot is bent, reads high while the
 * motor runs and the motor coasts, so calibration and self tuning have something real to fix.
 */
export class SimUno {
  /** where the antenna really is, degrees from the CCW stop */
  pos = 137
  private v = 0
  private now = 0
  private c = fresh()
  private pts: P[] = [{ adc: 40, raw: 0, user: 0 }, { adc: 970, raw: 450, user: 0 }]
  private ring: number[] = []
  private adcF = 0
  private dir = 0
  private lastDir = 0
  private st: 'idle' | 'run' | 'wait' = 'idle'
  private mode = 0
  private want = 0
  private tgt = -1
  private tMotor = 0
  private tStop = -1e6
  private tProg = 0
  private progAdc = 0
  private tWait = 0
  private msg = 'ready'
  private fault = false
  private check: { at: number; tgt: number; dir: number } | null = null
  private err = 0
  private ph = 0
  private calT = 0
  private sweep: number[][] = [[], []]
  private tSweep = 0
  private endAdc = [0, 0]
  private stops = [0, 0]
  private keep: P[] = []
  private was = fresh()
  private coast = [0, 0]
  private drop = [0, 0]
  private b = ''
  private t?: NodeJS.Timeout

  constructor(private out: (s: string) => void, private fast = 1) { this.fill(); if (fast) this.t = setInterval(() => this.tick(20 * fast), 20) }
  close() { clearInterval(this.t) }

  private pot() { const x = this.pos / 450; return 40 + 930 * (x + 0.02 * Math.sin(2 * Math.PI * x)) + (this.dir ? 7 : 0) + (Math.random() - 0.5) }
  private fill() { this.ring = Array(32).fill(this.pot()); this.adcF = this.ring[0] }
  private raw(adc = this.adcF - (this.dir ? this.c.runoff : 0)) {
    const p = this.pts
    if (p.length < 2) return (adc * this.c.range) / 1023
    let i = 1
    while (i < p.length - 1 && adc > p[i].adc) i++
    const a = p[i - 1], z = p[i]
    return z.adc === a.adc ? a.raw : a.raw + ((adc - a.adc) * (z.raw - a.raw)) / (z.adc - a.adc)
  }
  private off() { if (this.dir) { this.tStop = this.now; this.lastDir = this.dir } this.dir = 0 }
  private on(d: number) { this.dir = d; this.st = 'run'; this.tMotor = this.tProg = this.now; this.progAdc = this.adcF }
  private begin(d: number) {
    this.fault = false; this.check = null
    if (this.dir === d) return
    if (this.dir) this.off()
    this.want = d
    if (this.lastDir && this.lastDir !== d && this.now - this.tStop < this.c.dirdly) { this.st = 'wait'; this.tWait = this.tStop + this.c.dirdly } else this.on(d)
  }
  private stopAll() { this.off(); this.st = 'idle'; this.mode = 0; this.tgt = -1 }
  private bad(m: string) { this.stopAll(); this.fault = true; this.msg = m; this.event(m) }
  private event(m: string) { this.out(JSON.stringify({ t: 'e', m }) + '\r\n') }
  private goto(t: number) {
    if (this.pts.length < 2) { this.msg = 'not calibrated'; return }
    t = clamp(t, this.c.margin, this.c.range - this.c.margin)
    const now = this.raw()
    if (Math.abs(t - now) * 10 < this.c.db) { this.msg = 'already there'; return }
    this.mode = 1; this.tgt = t; this.msg = 'turning'; this.begin(t > now ? 1 : -1)
  }
  private lap(h: number) {
    const lo = this.c.margin, hi = this.c.range - lo, a = wrap(h - this.c.start), b = a + 360, ok = (t: number) => t >= lo && t <= hi
    if (ok(a) && ok(b)) return this.c.ovl || Math.abs(a - this.raw()) <= Math.abs(b - this.raw()) ? a : b
    return ok(b) ? b : clamp(a, lo, hi)
  }

  // ---- calibration, the same ten steps as the firmware
  private abort() { Object.assign(this.c, { runoff: this.was.runoff, leadCw: this.was.leadCw, leadCcw: this.was.leadCcw }); this.ph = 0; this.stopAll(); this.msg = 'cal aborted'; this.event(this.msg) }
  private cal() {
    const r = this.pot(), go = (ph: number, m: string, d: number) => { this.ph = ph; this.msg = m; this.begin(d) }
    if (this.ph === 2) { this.stops[0] = r; this.sweep[0] = []; go(3, 'cal: sweeping CW', 1) }
    else if (this.ph === 4) { this.stops[1] = r; this.sweep[1] = []; go(5, 'cal: sweeping CCW', -1) }
    else if (this.ph === 6) {
      this.stops[0] = (this.stops[0] + r) / 2
      this.pts = [{ adc: this.stops[0], raw: 0, user: 0 }, { adc: this.stops[1], raw: this.c.range, user: 0 }]
      this.c.runoff = this.c.leadCw = this.c.leadCcw = 0; this.tgt = this.c.range * 0.55; go(7, 'cal: coast test CW', 1)
    } else {
      const k = this.ph === 8 ? 0 : 1
      this.coast[k] = r
      if (!k) { this.tgt = this.raw(r) - 60; go(9, 'cal: coast test CCW', -1); return }
      const o = Math.round((this.drop[0] - this.endAdc[0] + this.drop[1] - this.endAdc[1]) / 2)
      this.c.leadCw = clamp(Math.round((this.raw(this.coast[0]) - this.raw(this.drop[0] - o)) * 10), -50, 150)
      this.c.leadCcw = clamp(Math.round((this.raw(this.drop[1] - o) - this.raw(this.coast[1])) * 10), -50, 150)
      this.c.runoff = o; this.build(); this.ph = 0; this.mode = 0; this.tgt = -1; this.msg = 'cal done'; this.event(this.msg)
    }
  }
  private build() {
    const span = (s: number[]) => { let n = 0; s.forEach((a, i) => { if (i && Math.abs(a - s[i - 1]) > 0.8) n = i }); return n }
    const at = (s: number[], f: number) => { const a = f * span(s), i = Math.floor(a); return i >= s.length - 1 ? s.at(-1)! : s[i] + (a - i) * (s[i + 1] - s[i]) }
    this.pts = []
    for (let j = 0; j <= 10; j++) {
      const f = j / 10, adc = Math.round(j === 0 ? this.stops[0] : j === 10 ? this.stops[1] : (at(this.sweep[0], f) + at(this.sweep[1], 1 - f)) / 2 - this.c.runoff)
      if (j % 10 && this.keep.some(k => Math.abs(k.adc - adc) < 12)) continue
      this.pts.push({ adc, raw: Math.round(f * this.c.range), user: 0 })
    }
    this.pts.push(...this.keep.filter(k => k.adc > this.stops[0] + 3 && k.adc < this.stops[1] - 3)); this.pts.sort((a, b) => a.adc - b.adc)
  }

  /** ms of rotor time */
  tick(ms: number) { for (; ms > 0; ms -= 20) this.step() }
  private step() {
    this.now += 20
    // 6 degrees a second, and about a third of a second to stop
    this.v += (this.dir * 6 - this.v) * 0.06
    this.pos = clamp(this.pos + this.v * 0.02, 0, 450)
    this.ring = [this.pot(), ...this.ring.slice(0, 31)]
    this.adcF = this.ring.slice(0, this.c.filt).reduce((a, b) => a + b, 0) / this.c.filt
    const t = this.now
    if (this.check && this.st === 'idle' && !this.ph && t - this.check.at > 1500) {
      const e = this.raw() - this.check.tgt, d = this.check.dir, over = e * d
      this.err = e; this.check = null
      if (this.c.tune && Math.abs(over) >= 0.3 && Math.abs(over) <= 15) { const k = d > 0 ? 'leadCw' : 'leadCcw'; this.c[k] = clamp(this.c[k] + Math.round(over * 5), -50, 150) }
    }
    if (this.st === 'wait' && t >= this.tWait) this.on(this.want)
    if (this.st !== 'run') { if (this.ph && this.st === 'idle' && t - this.calT > 1500) this.cal(); return }
    if (t - this.tMotor > this.c.maxrun * 1000) { if (this.ph) this.abort(); this.bad('run too long'); return }
    if (Math.abs(this.adcF - this.progAdc) >= 3) { this.progAdc = this.adcF; this.tProg = t }
    const stuck = t - this.tMotor > 1500 && t - this.tProg > this.c.stall
    const rest = () => { this.off(); this.st = 'idle'; this.calT = t; this.ph++; this.msg = 'cal: settling' }
    if (this.ph === 1 || this.ph === 3 || this.ph === 5) {
      const s = this.sweep[this.ph === 3 ? 0 : 1]
      if (this.ph > 1 && (!s.length || t - this.tSweep >= 600)) { this.tSweep = t; s.push(this.adcF) }
      if (stuck) rest()
      return
    }
    if (stuck) { if (this.ph) this.abort(); this.bad('stalled'); return }
    const raw = this.raw(), d = this.dir
    if (!this.ph && this.pts.length > 1 && (d > 0 ? raw >= this.c.range - this.c.margin : raw <= this.c.margin)) { this.stopAll(); this.msg = 'at soft limit'; return }
    if (this.tgt < 0 || (d > 0 ? this.tgt - raw : raw - this.tgt) * 10 > (d > 0 ? this.c.leadCw : this.c.leadCcw)) return
    if (this.ph) { const k = d > 0 ? 0 : 1; this.drop[k] = this.pot(); rest(); this.endAdc[k] = this.pot(); return }
    this.check = { at: t, tgt: this.tgt, dir: d }; this.stopAll(); this.msg = 'on target'
  }

  feed(s: string) { this.b += s.toUpperCase(); for (let i; (i = this.b.search(/[\r\n]/)) >= 0; ) { const l = this.b.slice(0, i); this.b = this.b.slice(i + 1); if (l) this.handle(l) } }
  private f1 = (n: number) => +n.toFixed(1)
  private status() { const r = this.raw(), f = this.f1; this.out(JSON.stringify({ t: 's', az: f(wrap(this.c.start + r)), raw: f(r), adc: f(this.adcF), st: this.st === 'run' ? (this.dir > 0 ? 'cw' : 'ccw') : this.st, mode: this.mode, tgt: f(this.tgt), cal: this.pts.length > 1 ? 1 : 0, ph: this.ph, fault: this.fault ? 1 : 0, err: f(this.err), msg: this.msg, up: Math.floor(this.now / 1000) }) + '\r\n') }
  private conf() { const c = this.c, m: RotorMem & { t: string } = { t: 'c', fw: 'practice', range: c.range, start: c.start, leadcw: c.leadCw / 10, leadccw: c.leadCcw / 10, runoff: c.runoff, stall: c.stall, maxrun: c.maxrun, dirdly: c.dirdly, margin: c.margin, db: c.db / 10, ovl: c.ovl, avg: c.avg, tune: c.tune, filt: c.filt, pts: this.pts.map(p => [Math.round(p.adc), p.raw, p.user]) }; this.out(JSON.stringify(m) + '\r\n') }
  private learn(adc: number, raw: number) { this.pts = this.pts.filter(p => Math.abs(p.adc - adc) > 6); if (this.pts.length >= 16) { this.msg = 'points full'; return } this.pts.push({ adc, raw, user: 1 }); this.pts.sort((a, b) => a.adc - b.adc) }
  private handle(c: string) {
    let m: RegExpMatchArray | null
    if (c === '?') return this.status()
    if (c === '?S') return this.conf()
    if (c === 'S' || c === 'A') { if (this.ph) this.abort(); else { this.stopAll(); this.msg = 'stopped' } this.check = null; return }
    if (c === 'DEF') { this.stopAll(); this.ph = 0; this.c = fresh(); this.pts = []; return this.conf() }
    if (c === 'PC') { this.pts = []; return this.conf() }
    if (this.ph) { this.msg = 'cal running, S to abort'; return }
    if (c === 'CAL') { this.stopAll(); this.was = { ...this.c }; this.keep = this.pts.filter(p => p.user).slice(0, 5); this.mode = 3; this.ph = 1; this.msg = 'cal: finding CCW stop'; this.event('cal started'); return this.begin(-1) }
    if (c === 'R' || c === 'L') { this.mode = 2; this.tgt = -1; this.msg = c === 'R' ? 'running CW' : 'running CCW'; return this.begin(c === 'R' ? 1 : -1) }
    if ((m = c.match(/^M(\d{1,3})$/))) return this.goto(this.lap(+m[1]))
    if ((m = c.match(/^G(\d{1,3})$/))) return this.goto(+m[1])
    if ((m = c.match(/^H(\d{1,3})$/))) { if (this.st !== 'idle') { this.msg = 'stop first'; return } const a = wrap(+m[1] - this.c.start), r = this.raw(), z = a + 360 <= this.c.range && Math.abs(a + 360 - r) < Math.abs(a - r) ? a + 360 : a; this.learn(Math.round(this.adcF), z); this.msg = 'point learned'; return this.conf() }
    if ((m = c.match(/^PD(\d+)$/))) { this.pts.splice(+m[1], 1); return this.conf() }
    if ((m = c.match(/^P(\d+),(\d+)$/))) { if (+m[1] <= 1023 && +m[2] <= this.c.range) this.learn(+m[1], +m[2]); return this.conf() }
    if ((m = c.match(/^X (\w+) (-?\d+)$/))) {
      const k = ({ RANGE: 'range', START: 'start', LEADCW: 'leadCw', LEADCCW: 'leadCcw', RUNOFF: 'runoff', STALL: 'stall', MAXRUN: 'maxrun', DIRDLY: 'dirdly', MARGIN: 'margin', DB: 'db', OVL: 'ovl', AVG: 'avg', TUNE: 'tune', FILT: 'filt' } as Record<string, keyof typeof this.c>)[m[1]]
      if (k) this.c[k] = +m[2]; else this.msg = 'bad setting'
      return this.conf()
    }
    this.msg = 'unknown command'
  }
}
