import { NOAA, readFlare, readK, readSfi, type Sun } from '../core/prop.ts'
import type { Wwv } from '../core/spots.ts'

const FRESH = 15 * 60000, AGAIN = 2 * 60000
/** Solar numbers from NOAA. Only asked while a window shows them, and nothing about the station goes out. */
export class SunWatch {
  /** swapped out by the tests */
  ask = async (url: string) => {
    const r = await fetch(url, { signal: AbortSignal.timeout(10000), headers: { 'User-Agent': 'HamDesk' } })
    if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`)
    return r.text()
  }
  private tried = -Infinity
  private busy?: Promise<void>
  constructor(private kept: Sun | null, private keep: (s: Sun) => void) {}

  async get(wwv: Wwv | null, now = Date.now()): Promise<Sun | null> {
    if (now - (this.kept?.ts ?? -Infinity) >= FRESH && now - this.tried >= AGAIN) { this.tried = now; this.busy = this.load(now).finally(() => { this.busy = undefined }) }
    await this.busy
    const s = this.kept
    // the cluster knows too, when NOAA is out of reach
    if (wwv && now - (s?.ts ?? 0) > 3 * 3600000 && wwv.ts > (s?.ts ?? 0)) return { sfi: wwv.sfi, k: wwv.k, flare: '', ts: wwv.ts, from: 'cluster' }
    return s
  }
  private async load(now: number) {
    const [a, b, c] = await Promise.allSettled([this.ask(NOAA.sfi).then(readSfi), this.ask(NOAA.k).then(readK), this.ask(NOAA.flare).then(readFlare)])
    const v = <T>(r: PromiseSettledResult<T | null>) => (r.status === 'fulfilled' ? r.value : null)
    const sfi = v(a), k = v(b)
    if (sfi === null || k === null) return
    // a flare is over in hours, so an old one is never carried along
    this.kept = { sfi, k, flare: v(c) ?? '', ts: now, from: 'NOAA' }
    this.keep(this.kept)
  }
}
