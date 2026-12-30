import { band, bandOf, planMode, ssbMode, type BandPlan } from './bands.ts'
import type { ModeGroup } from './types.ts'

export type FilterPick = '' | 'narrow' | 'normal' | 'wide'
export interface AutoSet { on: boolean; cw: FilterPick; ph: FilterPick; dg: FilterPick }
export interface Part { key: string; mode: string; g: ModeGroup }

/** Dial settings where FT8 and FT4 live, kHz. FT4 first, two of them sit inside the FT8 window next door. */
const FT4 = [3575, 7047.5, 10140, 14080, 18104, 21140, 24919, 28180, 50318]
const FT8 = [1840, 3573, 5357, 7074, 10136, 14074, 18100, 21074, 24915, 28074, 50313, 50323, 144174]
const near = (hz: number, l: number[]) => l.some(k => hz >= k * 1000 - 100 && hz < k * 1000 + 2900)
/** FM parts, kHz. The rest of phone is sideband. */
const FM: [number, number][] = [[29510, 29700], [52000, 54000], [144300, 148000], [222150, 225000], [420000, 432000], [433000, 450000], [902200, 928000], [1240000, 1296000], [1297000, 1300000]]

/**
 * The mode that goes with a frequency, or null outside the ham bands.
 * `only` is what the open contest allows, so a CW contest stays CW above the usual CW part.
 */
export function partOf(hz: number, plan: BandPlan = {}, only?: ModeGroup[], digi?: string): Part | null {
  const b = bandOf(hz)
  if (!b) return null
  const ok = (g: ModeGroup) => !only?.length || only.includes(g), is = (g: ModeGroup, mode: string): Part => ({ key: `${b}:${mode}`, mode, g })
  if (ok('DG') && !(digi && only?.length === 1)) { if (near(hz, FT4)) return is('DG', 'FT4'); if (near(hz, FT8)) return is('DG', 'FT8') }
  // 60 m is channels on USB, with a small CW piece at the bottom of the shared part
  let g: ModeGroup = b === '60m' && !plan[b] ? (hz >= 5351500 && hz < 5354000 ? 'CW' : 'PH') : planMode(hz, plan)
  if (!ok(g)) g = g === 'DG' && ok('CW') ? 'CW' : only!.includes('PH') ? 'PH' : only![0]
  if (g === 'PH') return is(g, FM.some(([lo, hi]) => hz >= lo * 1000 && hz <= hi * 1000) ? 'FM' : ssbMode(hz))
  return is(g, g === 'CW' ? 'CW' : digi || 'PSK31')
}

/**
 * Where to go when a mode is picked by hand: the spot in that mode's part of this band, or null to stay put.
 * `last` is where that mode was used before on this band.
 */
export function modeSpot(hz: number, mode: string, last?: number, plan: BandPlan = {}, only?: ModeGroup[], digi?: string): number | null {
  const b = band(bandOf(hz)), want = mode === 'CWR' ? 'CW' : mode
  if (!b || !['CW', 'USB', 'LSB'].includes(want)) return null
  const fits = (f: number) => bandOf(f) === b.id && partOf(f, plan, only, digi)?.mode === want
  if (fits(hz)) return null
  const { cw, dg } = plan[b.id] ?? b, vhf = b.lo >= 50_000_000
  if (want !== 'CW' && b.hi - dg < 3000) return null
  const l = want === 'CW'
    ? [b.id === '60m' ? 5352500 : vhf ? cw - 50000 : cw - b.lo > 35000 ? b.lo + 25000 : 0, (b.lo + cw) / 2]
    : [b.id === '60m' ? 5360000 : vhf ? dg + 50000 : 0, dg + (b.hi - dg) / 3, dg + 5000]
  const f = [last ?? 0, ...l.map(x => Math.round(x / 500) * 500)].find(fits)
  return f ?? null
}
