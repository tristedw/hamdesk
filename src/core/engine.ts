import type { Cty } from './cty.ts'
import type { LogInfo, ModeGroup, Qso, Qtc, Station } from './types.ts'
import { group } from './bands.ts'
import { side, kmBetween, fieldsFor, checkField, type ContestDef, type Ctx, type Per, type Side, type Totals } from './contest.ts'

export interface Scored { points: number; mults: string[]; dupe: boolean; newMult: boolean[] }
export interface CallCheck { dupe: boolean; ok: boolean; points: number; newMults: { name: string; value: string }[]; dupeOf?: Qso }

const slot = (per: Per | 'none', band: string, g: ModeGroup) => (per === 'band' ? band : per === 'mode' ? g : per === 'bm' ? band + g : '')

/** Keeps one contest log scored. Same code runs in the server and in the window. */
export class LogEngine {
  me: Side
  qsos: Qso[] = []
  byId = new Map<string, Qso>()
  byCall = new Map<string, Qso[]>()
  scored = new Map<string, Scored>()
  worked: Set<string>[] = []
  qtcs: Qtc[] = []
  /** first use of dupe key to qso id */
  private dupes = new Map<string, Qso>()
  private sums = new Map<string, { q: number; p: number; m: number[] }>()
  points = 0
  valid = 0

  constructor(public def: ContestDef, public info: LogInfo, public station: Station, public cty: Cty) {
    this.me = side(station.call || 'N0CALL', cty, def.wae)
    if (station.cqz) this.me.cqz = station.cqz
    if (station.ituz) this.me.ituz = station.ituz
    this.reset()
  }

  private reset() {
    this.worked = this.def.mults.map(() => new Set())
    this.scored.clear()
    this.dupes.clear()
    this.sums.clear()
    this.byCall.clear()
    this.points = 0
    this.valid = 0
  }

  load(qsos: Qso[], qtcs: Qtc[] = []) {
    this.byId = new Map(qsos.filter(q => !q.deleted).map(q => [q.id, q]))
    this.qtcs = qtcs.filter(q => !q.deleted)
    this.rescore()
  }

  rescore() {
    this.qsos = [...this.byId.values()].sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1))
    this.reset()
    for (const q of this.qsos) this.score(q)
  }

  put(q: Qso) {
    const old = this.byId.get(q.id)
    if (old && old.upd > q.upd) return
    const last = this.qsos.at(-1)
    if (q.deleted) {
      if (!this.byId.delete(q.id)) return
      this.rescore()
    } else if (!old && (!last || last.ts <= q.ts)) {
      this.byId.set(q.id, q)
      this.qsos = [...this.qsos, q]
      this.score(q)
    } else {
      this.byId.set(q.id, q)
      this.rescore()
    }
  }

  putQtc(t: Qtc) {
    this.qtcs = this.qtcs.filter(x => x.id !== t.id)
    if (!t.deleted) this.qtcs.push(t)
  }

  ctx(call: string, band: string, rawMode: string, x: Record<string, string>, exS = '', ts = 0, myQth = ''): Ctx {
    const th = side(call, this.cty, this.def.wae)
    const st = this.station
    return {
      me: this.me, th, st, band, mode: group(rawMode), rawMode, x, exS, ts, myQth, opt: this.info.opts ?? {},
      km: () => (x.grid ? kmBetween(/^[A-R]{2}\d{2}/i.test(myQth) ? myQth : st.grid, x.grid) : null),
    }
  }

  private dupeKey(c: Ctx) {
    if (this.def.dupe === 'none') return ''
    let sess = ''
    if (this.def.sessions && c.ts) sess = String(Math.floor(c.ts / (this.def.sessions.minutes * 60000)))
    const tour = this.info.opts?.tour
    if (typeof tour === 'number' && tour > 0 && c.ts) sess = String(Math.floor((c.ts - this.info.start) / (tour * 60000)))
    return [c.th.call, slot(this.def.dupe, c.band, c.mode), this.def.dupeX?.(c) ?? '', /\/R$/.test(this.station.call) || this.info.rover ? c.myQth : '', sess].join('|')
  }

  pointsFor(c: Ctx) {
    const o = c.opt
    const over = c.mode === 'PH' ? o.ptsPH : c.mode === 'CW' ? o.ptsCW : o.ptsDG
    if (over !== undefined && over !== '') return Number(over)
    return this.def.points(c)
  }

  /** the key to store when this mult still counts */
  private open(i: number, k: string) {
    const w = this.worked[i], n = this.def.mults[i].first ?? 1
    for (let j = 1; j <= n; j++) { const t = j > 1 ? `${k}#${j}` : k; if (!w.has(t)) return t }
    return ''
  }

  private isDupe(key: string, ts: number) {
    const prev = key ? this.dupes.get(key) : undefined
    if (!prev) return undefined
    if (this.def.dupeMins && Math.abs(ts - prev.ts) >= this.def.dupeMins * 60000) return undefined
    const gap = this.def.dupeGap
    if (gap) {
      const i = this.qsos.indexOf(prev)
      if (this.qsos.length - i > gap + 1) return undefined
    }
    return prev
  }

  private score(q: Qso) {
    const list = this.byCall.get(q.call)
    if (list) list.push(q)
    else this.byCall.set(q.call, [q])
    if (q.xqso) {
      this.scored.set(q.id, { points: 0, mults: [], dupe: false, newMult: [] })
      return
    }
    const c = this.ctx(q.call, q.band, q.mode, q.x, q.exS, q.ts, q.myQth)
    const key = this.dupeKey(c)
    const dupe = !!this.isDupe(key, q.ts)
    if (key && !(dupe && this.def.dupeMins)) this.dupes.set(key, q)
    if (dupe) {
      this.scored.set(q.id, { points: 0, mults: [], dupe: true, newMult: [] })
      return
    }
    const pts = this.pointsFor(c)
    const bonus = this.info.bonus?.includes(q.call) ? Number(this.info.opts?.bonusPts ?? 0) : 0
    const newMult: boolean[] = []
    const mults: string[] = []
    this.def.mults.forEach((m, i) => {
      const v = this.def.ok && !this.def.ok(c) ? null : m.key(c)
      let isNew = false
      if (v) {
        const k = slot(m.per, c.band, c.mode) + '|' + v
        const free = this.open(i, k)
        if (free) { this.worked[i].add(free); isNew = true; mults.push(v) }
      }
      newMult.push(isNew)
    })
    this.points += pts + bonus
    this.valid++
    const sk = q.band + '|' + group(q.mode)
    let s = this.sums.get(sk)
    if (!s) this.sums.set(sk, (s = { q: 0, p: 0, m: this.def.mults.map(() => 0) }))
    s.q++
    s.p += pts + bonus
    newMult.forEach((n, i) => { if (n) s!.m[i]++ })
    this.scored.set(q.id, { points: pts + bonus, mults, dupe: false, newMult })
  }

  /** What would this contact give right now? */
  check(call: string, band: string, mode: string, x: Record<string, string> = {}): CallCheck {
    const c = this.ctx(call, band, mode, x, this.info.exS, Date.now(), this.info.rover ?? '')
    const key = this.dupeKey(c)
    const prev = this.isDupe(key, Date.now())
    const ok = this.def.ok ? this.def.ok(c) : true
    const allowed = this.def.bands.includes(band) && this.def.modes.includes(group(mode))
    const newMults: CallCheck['newMults'] = []
    if (!prev && ok) this.def.mults.forEach((m, i) => {
      if (m.free) return
      const v = m.key(c)
      if (v && this.open(i, slot(m.per, c.band, c.mode) + '|' + v)) newMults.push({ name: m.name, value: v })
    })
    return { dupe: !!prev, dupeOf: prev, ok: ok && allowed, points: prev || !ok ? 0 : this.pointsFor(c), newMults }
  }

  /** Best guess at their exchange from country data, earlier contacts and call history. */
  guess(call: string, hist?: Record<string, string>): Record<string, string> {
    const out: Record<string, string> = {}
    const past = this.byCall.get(call)?.at(-1)
    const th = side(call, this.cty, this.def.wae)
    for (const f of fieldsFor(this.def, this.me)) {
      if (f.t === 'nr') continue
      let v = ''
      if (past?.x[f.k] && !/^\d+$/.test(f.label.includes('nr') ? past.x[f.k] : 'x')) v = past.x[f.k]
      if (!v && hist) {
        const keys: Record<string, string[]> = { zone: f.t === 'cqz' ? ['CqZone'] : ['ITUZone'], sect: ['Sect', 'State', 'Exch1'], state: ['State', 'Sect'], name: ['Name'], grid: ['Loc1'], ck: ['CK'], power: ['Power'], qth: ['Exch1', 'State', 'Sect'], nr: ['Exch1', 'Misc'], prec: ['Prec'], age: ['Exch1', 'Misc'] }
        for (const k of keys[f.k] ?? ['Exch1', 'Misc']) if (hist[k]) { v = hist[k]; break }
        if (v && f.list && checkField(f, v)) v = ''
      }
      if (!v && f.t === 'cqz' && th.cqz) v = String(th.cqz)
      if (!v && f.t === 'ituz' && th.ituz) v = String(th.ituz)
      if (v) out[f.k] = v
    }
    return out
  }

  sent(serial: number) { return this.info.exS.replace(/#|\b001\b/, String(serial).padStart(3, '0')) }

  nextSerial(band: string) {
    let n = 0
    for (const q of this.qsos) if (!this.def.nrPerBand || q.band === band) n = Math.max(n, q.nrS)
    return n + 1
  }

  totals(): Totals {
    const byMult = this.def.mults.map((m, i) => {
      if (m.free) return 0
      if (!m.weight) return this.worked[i].size
      let n = 0
      for (const k of this.worked[i]) n += m.weight(k.split('|')[0].replace(/(CW|PH|DG)$/, ''))
      return n
    })
    let extra = 0
    for (const [c, n] of Object.entries(this.def.bonusOnce ?? {})) if (this.byCall.get(c)?.some(q => !q.xqso)) extra += n
    for (const [c, n] of Object.entries(this.def.bonusEach ?? {})) extra += n * (this.byCall.get(c)?.filter(q => !q.xqso && !this.scored.get(q.id)?.dupe).length ?? 0)
    for (const [c, n] of Object.entries(this.def.bonusMode ?? {})) extra += n * new Set(this.byCall.get(c)?.filter(q => !q.xqso).map(q => group(q.mode))).size
    return {
      qsos: this.valid, points: this.points, byMult, mults: byMult.reduce((a, b) => a + b, 0),
      bonus: Number(this.info.opts?.bonus ?? 0) + extra, qtc: this.qtcs.reduce((a, t) => a + t.items.length, 0), power: this.info.cat.power,
    }
  }

  score_(): number {
    const t = this.totals()
    if (this.def.final) return Math.round(this.def.final(t, { st: this.station, opt: this.info.opts ?? {} }))
    const live = this.def.mults.some(m => !m.free)
    return (live ? t.points * t.mults : t.points) + t.bonus
  }

  summary() {
    const rows = [...this.sums.entries()].map(([k, v]) => { const [band, mode] = k.split('|'); return { band, mode, ...v } })
    const order = this.def.bands
    return rows.sort((a, b) => order.indexOf(a.band) - order.indexOf(b.band) || a.mode.localeCompare(b.mode))
  }

  /** Warnings the log view paints on a row. */
  warn(q: Qso): string[] {
    const w: string[] = []
    const th = side(q.call, this.cty, this.def.wae)
    if (q.x.zone && /^\d+$/.test(q.x.zone) && fieldsFor(this.def, this.me).some(f => f.t === 'cqz') && th.cqz && +q.x.zone !== th.cqz) w.push(`Zone ${q.x.zone}, country file says ${th.cqz}`)
    const others = this.byCall.get(q.call) ?? []
    for (const f of fieldsFor(this.def, this.me)) {
      if (f.t === 'nr') continue
      const o = others.find(p => p.id !== q.id && p.x[f.k] && q.x[f.k] && !/^\d+$/.test(p.x[f.k] + q.x[f.k]) && p.x[f.k] !== q.x[f.k])
      if (o) w.push(`${f.label} was ${o.x[f.k]} on ${o.band}`)
    }
    return w
  }
}
