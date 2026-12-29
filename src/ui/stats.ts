import type { LogEngine } from '../core/engine.ts'
import { rates } from '../core/stats.ts'
import { ago, n0 } from './bits.tsx'

/** What can be shown along the top: key, words after it, name in settings, value. */
export const STATS: [string, string, string, (e: LogEngine, now: number) => string][] = [
  ['points', 'points', 'Points', e => n0(e.score_())],
  ['contacts', 'contacts', 'Contacts', e => n0(e.totals().qsos)],
  ['mults', 'mults', 'Mults', e => n0(e.totals().mults)],
  ['hour', 'last hour', 'Contacts in the last hour', (e, t) => n0(rates(e.qsos, t).last60)],
  ['ten', 'an hour, last 10', 'Rate over the last 10', (e, t) => n0(rates(e.qsos, t).last10)],
  ['since', 'since the last', 'Time since the last contact', (e, t) => (e.qsos.length ? ago(e.qsos.at(-1)!.ts, t) : '0 min')],
]
