import type { Cty, CtyHit } from './cty.ts'
import type { ModeGroup, Station } from './types.ts'
import { gridToLL, distance, isGrid } from './geo.ts'
import { wpx } from './call.ts'
import { STATES, PROVS, normState } from './sections.ts'

export type FieldType = 'nr' | 'cqz' | 'ituz' | 'state' | 'sect' | 'name' | 'grid' | 'num' | 'any' | 'power' | 'prec' | 'ck' | 'cls'
export interface Field {
  k: string
  label: string
  t: FieldType
  w?: number
  opt?: boolean
  list?: string[]
  /** extra patterns that pass even if not on the list */
  also?: RegExp
}

export interface Side { call: string; e: CtyHit | null; w: CtyHit | null; p: string; pw: string; cont: string; cqz: number; ituz: number }
export interface Ctx {
  me: Side
  th: Side
  st: Station
  band: string
  mode: ModeGroup
  rawMode: string
  x: Record<string, string>
  exS: string
  myQth: string
  ts: number
  km: () => number | null
  opt: Record<string, string | number | boolean>
}

export type Per = 'all' | 'band' | 'mode' | 'bm'
export interface MultDef {
  name: string
  per: Per
  key: (c: Ctx) => string | null
  /** weight on a band, WAE style */
  weight?: (band: string) => number
  /** counts this many times before it is used up, for the first three per call area kind */
  first?: number
  /** full list when it is a closed set */
  list?: string[]
  show?: 'cty' | 'zone' | 'grid' | 'sect' | 'pfx' | 'other'
  /** display only, not part of the score */
  free?: boolean
}

export interface Totals { qsos: number; points: number; mults: number; bonus: number; qtc: number; power: string; byMult: number[] }

export interface ContestDef {
  id: string
  name: string
  kind: 'general' | 'hf' | 'qp' | 'vhf' | 'digi' | 'udc'
  cab: string
  adif: string
  modes: ModeGroup[]
  bands: string[]
  dupe: Per | 'none'
  fields: Field[] | ((me: Side) => Field[])
  noRst?: boolean
  /** serial numbers run per band */
  nrPerBand?: boolean
  points: (c: Ctx) => number
  mults: MultDef[]
  final?: (t: Totals, c: { st: Station; opt: Record<string, string | number | boolean> }) => number
  /** can we work them at all */
  ok?: (c: Ctx) => boolean
  sent: (st: Station, me: Side) => string
  /** part of the dupe key besides call, like a grid for rovers */
  dupeX?: (c: Ctx) => string
  sessions?: { minutes: number }
  dupeGap?: number
  /** the same station counts again after this many minutes */
  dupeMins?: number
  qtc?: boolean
  digi?: string
  hours?: number
  offTime?: number
  rules?: string
  /** good: rules known well. check: from memory, confirm with the sponsor. basic: logs fine, score is only a guide */
  trust: 'good' | 'check' | 'basic'
  wae?: boolean
  /** extra points for working a call, one time or on each band and mode */
  bonusOnce?: Record<string, number>
  bonusEach?: Record<string, number>
  bonusMode?: Record<string, number>
  /** points shown in the log can be fractional km etc */
  hint?: string
  ops?: string[]
}

export function side(call: string, cty: Cty, wae = false): Side {
  const e = cty.lookup(call), w = wae ? cty.lookup(call, true) : e
  return { call, e, w, p: e?.p ?? '', pw: w?.p ?? '', cont: e?.cont ?? '', cqz: e?.cqz ?? 0, ituz: e?.ituz ?? 0 }
}

export const fieldsFor = (d: ContestDef, me: Side) => (typeof d.fields === 'function' ? d.fields(me) : d.fields)

// field helpers
export const F = {
  nr: { k: 'nr', label: 'Nr', t: 'nr', w: 5 } as Field,
  cqz: { k: 'zone', label: 'CQ zone', t: 'cqz', w: 3 } as Field,
  ituz: { k: 'zone', label: 'ITU zone', t: 'ituz', w: 4 } as Field,
  name: { k: 'name', label: 'Name', t: 'name', w: 8 } as Field,
  grid: { k: 'grid', label: 'Grid', t: 'grid', w: 6 } as Field,
  sect: (label: string, list?: string[], also?: RegExp, k = 'sect'): Field => ({ k, label, t: 'sect', w: 5, list, also }),
  any: (k: string, label: string, w = 6, opt = false): Field => ({ k, label, t: 'any', w, opt }),
}

// context tests
export const isWVE = (s: Side) => s.p === 'K' || s.p === 'VE'
export const isUS = (s: Side) => s.p === 'K' || s.p === 'KH6' || s.p === 'KL'
export const same = (c: Ctx) => !!c.me.p && c.me.p === c.th.p
export const sameCont = (c: Ctx) => c.me.cont === c.th.cont
export const LOW = new Set(['160m', '80m', '40m'])
export const low = (c: Ctx) => LOW.has(c.band)

// mult helpers
export const M = {
  dxcc: (per: Per = 'band', name = 'Countries'): MultDef => ({ name, per, show: 'cty', key: c => c.th.p || null }),
  wae: (per: Per = 'band'): MultDef => ({ name: 'Countries', per, show: 'cty', key: c => c.th.pw || c.th.p || null }),
  zone: (per: Per = 'band', max = 40): MultDef => ({
    name: 'Zones', per, show: 'zone', list: Array.from({ length: max }, (_, i) => String(i + 1)),
    key: c => { const z = parseInt(c.x.zone ?? ''); return z >= 1 && z <= max ? String(z) : null },
  }),
  wpx: (per: Per = 'all'): MultDef => ({ name: 'Prefixes', per, show: 'pfx', key: c => wpx(c.th.call) }),
  grid4: (per: Per = 'band'): MultDef => ({ name: 'Grids', per, show: 'grid', key: c => (isGrid(c.x.grid ?? '') ? c.x.grid.slice(0, 4).toUpperCase() : null) }),
  field: (per: Per = 'band'): MultDef => ({ name: 'Fields', per, show: 'grid', key: c => (isGrid(c.x.grid ?? '') ? c.x.grid.slice(0, 2).toUpperCase() : null) }),
  /** a value from a list in one exchange field */
  list: (name: string, list: string[], per: Per = 'band', k = 'sect', when?: (c: Ctx) => boolean): MultDef => {
    const set = new Set(list)
    return { name, per, list, show: 'sect', key: c => { if (when && !when(c)) return null; const v = normIf(c.x[k], set); return v && set.has(v) ? v : null } }
  },
  any: (name: string, k: string, per: Per = 'band', when?: (c: Ctx) => boolean): MultDef =>
    ({ name, per, show: 'other', key: c => (when && !when(c) ? null : c.x[k]?.toUpperCase() || null) }),
  call: (per: Per = 'all'): MultDef => ({ name: 'Calls', per, show: 'other', key: c => c.th.call }),
}
const normIf = (v: string | undefined, set: Set<string>) => {
  if (!v) return ''
  const u = v.toUpperCase()
  return set.has(u) ? u : normState(u)
}

const SP = new Set([...STATES, 'DC', ...PROVS])
export const isStateProv = (s: string | undefined) => !!s && SP.has(normState(s.toUpperCase()))

export function kmBetween(a: string, b: string): number | null {
  const x = gridToLL(a), y = gridToLL(b)
  return x && y ? distance(x, y) : null
}

/** Checks one exchange field. Returns '' when fine, or what is wrong. */
export function checkField(f: Field, v: string): string {
  const s = v.trim().toUpperCase()
  if (!s) return f.opt ? '' : `${f.label} is missing`
  switch (f.t) {
    case 'nr': return /^\d+$/.test(s) ? '' : `${f.label} should be a number`
    case 'num': return /^\d+$/.test(s) ? '' : `${f.label} should be a number`
    case 'cqz': return +s >= 1 && +s <= 40 ? '' : 'CQ zone is 1 to 40'
    case 'ituz': return (+s >= 1 && +s <= 90) || /^[A-Z][A-Z0-9]{0,7}$/.test(s) ? '' : 'ITU zone is 1 to 90, or an HQ name'
    case 'grid': return isGrid(s) ? '' : 'Grid looks like FN31 or FN31PR'
    case 'prec': return /^[QABUMS]$/.test(s) ? '' : 'Precedence is Q, A, B, U, M or S'
    case 'ck': return /^\d{2}$/.test(s) ? '' : 'Check is two digits'
    case 'cls': return /^\d{1,2}[A-Z]$/.test(s) ? '' : 'Class looks like 3A'
    case 'sect': case 'state': {
      if (!f.list?.length) return ''
      if (f.list.includes(s) || f.list.includes(normState(s)) || f.also?.test(s)) return ''
      if (f.k === 'qth' && s.includes('/') && s.split('/').every(p => f.list!.includes(p))) return ''
      return `${s} is not a known ${f.label.toLowerCase()}`
    }
    default: return ''
  }
}
