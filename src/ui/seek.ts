import { bandAt, fail, freq, get, modeAt, radioNr, put, toast } from './store.ts'
import { band } from '../core/bands.ts'
import { seekStep, type SeekOpt } from '../core/control.ts'
import { spotKind } from './logic.ts'
import { rpc } from './rpc.ts'

export interface SeekCfg { where: 'part' | 'band' | 'own'; lo: number; hi: number; over: number; stay: number; step: number; worked: boolean; dwell: number; fast: boolean }
export const SEEK: SeekCfg = { where: 'part', lo: 14000, hi: 14070, over: 9, stay: 0, step: 0, worked: false, dwell: 60, fast: true }
export const seekCfg = (s = get()) => ({ ...SEEK, ...(s.set.view.seek as Partial<SeekCfg> | undefined) })

/** Edges to look between. The part of the band is the CW, data or phone piece we are in. */
export function seekRange(i: number, c = seekCfg(), s = get()): [number, number] {
  if (c.where === 'own') return [c.lo * 1000, c.hi * 1000]
  const f = freq(i, s), id = bandAt(i, s), b = band(id)!
  if (f < b.lo || f > b.hi) return [Math.max(30000, f - 100000), f + 100000]
  const p = s.set.plan[id] ?? b, e = c.where === 'band' ? [b.lo, b.hi] : f < p.cw ? [b.lo, p.cw] : f < p.dg ? [p.cw, p.dg] : [p.dg, b.hi]
  return e[1] > e[0] ? [e[0], e[1]] : [b.lo, b.hi]
}
export function seek(i: number, dir: 1 | -1, sweep = false) {
  const s = get(), c = seekCfg(s), nr = radioNr(i, s), [lo, hi] = seekRange(i, c, s), mode = modeAt(i, s), done = s.seek[nr]?.pass ?? []
  const skip = [...done, ...(c.worked ? [...s.spots.values()].filter(p => p.freq >= lo && p.freq <= hi && spotKind(p, s) === 'dupe').map(p => p.freq) : [])]
  const o: SeekOpt = { dir, lo, hi, step: c.step || seekStep(mode), dwell: sweep ? Math.min(c.dwell, 35) : c.dwell, over: c.over, stay: sweep ? 0 : c.stay, sweep, fast: c.fast, skip: sweep ? [] : skip }
  rpc.seek(nr, o).catch(fail)
}
export const seekStop = (i: number) => { rpc.seekStop(radioNr(i)).catch(fail) }
/** Never stop here again until the list is cleared. */
export function pass(i: number) { const nr = radioNr(i), f = freq(i); put(s => { const o = s.seek[nr]; return o ? { seek: { ...s.seek, [nr]: { ...o, pass: [...o.pass, f] } } } : {} }); toast(`Passing over ${(f / 1000).toFixed(1)} from now on`); seek(i, 1) }
