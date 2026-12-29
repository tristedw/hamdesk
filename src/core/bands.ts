import type { ModeGroup } from './types.ts'

export interface Band { id: string; lo: number; hi: number; label: string; cab: string; warc?: boolean; cw: number; dg: number; n1: string }

// cw = top of the cw segment, dg = top of the data segment (Hz). Above dg is phone.
const B = (id: string, lo: number, hi: number, cw: number, dg: number, cab: string, n1: string, warc = false): Band =>
  ({ id, lo: lo * 1000, hi: hi * 1000, cw: cw * 1000, dg: dg * 1000, label: id, cab, n1, warc })

export const BANDS: Band[] = [
  B('2190m', 135.7, 137.8, 137.8, 137.8, '136', '0.136', true),
  B('630m', 472, 479, 479, 479, '472', '0.472', true),
  B('160m', 1800, 2000, 1840, 1845, '1800', '1.8'),
  B('80m', 3500, 4000, 3570, 3600, '3500', '3.5'),
  B('60m', 5250, 5450, 5354, 5360, '5300', '5', true),
  B('40m', 7000, 7300, 7040, 7060, '7000', '7'),
  B('30m', 10100, 10150, 10130, 10150, '10100', '10', true),
  B('20m', 14000, 14350, 14070, 14100, '14000', '14'),
  B('17m', 18068, 18168, 18095, 18110, '18100', '18', true),
  B('15m', 21000, 21450, 21070, 21150, '21000', '21'),
  B('12m', 24890, 24990, 24915, 24930, '24900', '24', true),
  B('10m', 28000, 29700, 28070, 28200, '28000', '28'),
  B('6m', 50000, 54000, 50100, 50100, '50', '50'),
  B('4m', 70000, 70500, 70100, 70100, '70', '70'),
  B('2m', 144000, 148000, 144110, 144150, '144', '144'),
  B('1.25m', 222000, 225000, 222050, 222080, '222', '222'),
  B('70cm', 420000, 450000, 432100, 432150, '432', '420'),
  B('33cm', 902000, 928000, 902100, 902100, '902', '902'),
  B('23cm', 1240000, 1300000, 1296100, 1296150, '1.2G', '1240'),
  B('13cm', 2300000, 2450000, 2304100, 2304100, '2.3G', '2300'),
  B('9cm', 3300000, 3500000, 3456100, 3456100, '3.4G', '3300'),
  B('5cm', 5650000, 5925000, 5760100, 5760100, '5.7G', '5650'),
  B('3cm', 10000000, 10500000, 10368100, 10368150, '10G', '10000'),
  B('1.25cm', 24000000, 24250000, 24192100, 24192100, '24G', '24000'),
  B('6mm', 47000000, 47200000, 47088100, 47088100, '47G', '47000'),
  B('4mm', 75500000, 81000000, 76032100, 76032100, '75G', '75500'),
  B('2.5mm', 119980000, 123000000, 122250000, 122250000, '122G', '119980'),
  B('2mm', 134000000, 149000000, 134928000, 134928000, '134G', '142000'),
  B('1mm', 241000000, 250000000, 241920000, 241920000, '241G', '241000'),
  B('light', 300000000000, 999000000000, 999000000000, 999000000000, 'LIGHT', '300000000'),
]
const byId = new Map(BANDS.map(b => [b.id, b]))
export const band = (id: string) => byId.get(id)

export const HF = ['160m', '80m', '40m', '20m', '15m', '10m']
export const HF5 = ['80m', '40m', '20m', '15m', '10m']
export const WARC = ['60m', '30m', '17m', '12m']
export const VHF = ['6m', '2m', '1.25m', '70cm', '33cm', '23cm', '13cm', '9cm', '5cm', '3cm', '1.25cm', '6mm', '4mm', '2.5mm', '2mm', '1mm', 'light']

export function bandOf(hz: number): string {
  for (const b of BANDS) if (hz >= b.lo && hz <= b.hi) return b.id
  return ''
}

export function group(mode: string): ModeGroup {
  if (mode === 'CW' || mode === 'CWR') return 'CW'
  if (['USB', 'LSB', 'SSB', 'AM', 'FM', 'PH', 'DV'].includes(mode)) return 'PH'
  return 'DG'
}

export type BandPlan = Record<string, { cw: number; dg: number }>

export function planMode(hz: number, plan: BandPlan = {}): ModeGroup {
  const b = byId.get(bandOf(hz))
  if (!b) return 'CW'
  const p = plan[b.id] ?? b
  // ft8/ft4 windows sit inside the data segment
  return hz < p.cw ? 'CW' : hz < p.dg ? 'DG' : 'PH'
}

export function ssbMode(hz: number) {
  if (hz >= 5_000_000 && hz < 6_000_000) return 'USB'
  return hz < 10_000_000 ? 'LSB' : 'USB'
}

export function modeFor(g: ModeGroup, hz: number, digi = 'RTTY') {
  return g === 'CW' ? 'CW' : g === 'PH' ? ssbMode(hz) : digi
}

/** Where US licence classes change inside a band, in kHz. */
export const US_EDGES: Record<string, number[]> = { '80m': [3525, 3600, 3700, 3800], '40m': [7025, 7125, 7175], '20m': [14025, 14150, 14175, 14225], '15m': [21025, 21200, 21225, 21275], '10m': [28300, 28500], '17m': [18110], '12m': [24930] }
export const fmtKhz = (hz: number, digits = 1) => (hz / 1000).toFixed(digits)

/**
 * Frequency typed in the call box. Takes 14025.1, 025 (from band edge),
 * +5 / -2.5 (shift), 0 (bottom of band). Returns Hz or null.
 */
export function parseFreq(txt: string, cur: number): number | null {
  const s = txt.trim().replace(',', '.')
  if (!/^[+-]?\d+(\.\d+)?$/.test(s)) return null
  const v = parseFloat(s)
  if (/^[+-]/.test(s)) return Math.round(cur + v * 1000)
  if (bandOf(v * 1000)) return Math.round(v * 1000)
  const b = byId.get(bandOf(cur))
  if (!b) return null
  // partial: digits are added to the 100 kHz or MHz segment we are in
  const base = v < 100 ? Math.floor(cur / 100000) * 100000 : Math.floor(cur / 1e6) * 1e6
  for (const c of [base + v * 1000, b.lo + v * 1000]) if (c >= b.lo && c <= b.hi) return Math.round(c)
  return null
}
