import type { FskCfg, KeyerCfg } from '../core/settings.ts'
import { keyerCfg } from '../core/settings.ts'
import { baudot } from '../core/modem.ts'
import { LineKeyer, WinKeyer, type Keyer, type Lines } from './keyer.ts'
import { Link } from './link.ts'
import type { Rig } from './rig.ts'

export interface FskOpt { baud: number; reverse: boolean; usos: boolean }

/** True RTTY keying for radios that make the tones themselves. */
export class Fsk {
  private line?: LineKeyer
  private l?: Link
  private id = 0
  constructor(private c: FskCfg, baud: number, private rig: () => Rig | null, private keyer: () => Keyer | null, lib?: string) {
    if (c.kind === 'line') { const k: KeyerCfg = { ...keyerCfg(1), kind: 'line', port: c.port, line: c.line, pttLine: c.ptt }; this.line = new LineKeyer(k, rig, lib) }
    // the port itself makes the bits: 5 data bits, and 2 stop bits where 1.5 is not possible
    if (c.kind === 'txd') this.l = new Link({ serial: { ...c.port, baud: Math.round(baud), data: 5, parity: 'none', stop: process.platform === 'win32' ? 1.5 : 2, dtr: 'off', rts: 'off' } })
    if (c.kind === 'tinyfsk') { this.l = new Link({ serial: { ...c.port, baud: 9600 } }); this.l.on('open', () => setTimeout(() => this.l?.write(baud >= 74 ? '~7' : baud >= 49 ? '~5' : '~4'), 2000)) }
  }
  get ok() { return this.c.kind === 'winkeyer' ? this.keyer() instanceof WinKeyer && this.keyer()!.ok : this.line?.ok ?? this.l?.up ?? false }
  /** Times of every line change, for the DTR and RTS way. */
  static plan(text: string, c: FskCfg, o: FskOpt, lead = 0.05): { list: [number, Lines][]; end: number } {
    const u = 1000 / o.baud, list: [number, Lines][] = [], w = (l: 'DTR' | 'RTS', on: boolean): Lines => (l === 'DTR' ? { dtr: on } : { rts: on })
    let at = lead * 1000, now = o.reverse
    // a space pulls the line on, a mark lets it go
    const put = (mark: boolean) => { const on = mark === o.reverse; if (on !== now) { list.push([at, w(c.line, on)]); now = on } }
    if (c.ptt !== 'none' && c.ptt !== c.line) list.push([0, w(c.ptt, true)])
    if (o.reverse) list.push([0, w(c.line, true)])
    for (const b of baudot(text, o.usos)) { put(false); at += u; for (let i = 0; i < 5; i++) { put(!!(b & (1 << i))); at += u } put(true); at += 1.5 * u }
    at += 20
    if (now) list.push([at, w(c.line, false)])
    if (c.ptt !== 'none' && c.ptt !== c.line) list.push([at, w(c.ptt, false)])
    return { list, end: at }
  }
  async send(text: string, o: FskOpt): Promise<boolean> {
    const me = ++this.id
    if (!this.ok) return false
    if (this.c.kind === 'winkeyer') return (this.keyer() as WinKeyer).rtty(text, { ...o, keyPin: this.c.keyPin })
    if (this.line) { const p = Fsk.plan(text, this.c, o); return this.line.shift(p.list, p.end) }
    const codes = baudot(text, o.usos), wait = async (ms: number) => { const end = Date.now() + ms; while (Date.now() < end) { if (me !== this.id) return false; await new Promise(r => setTimeout(r, 20)) } return me === this.id }
    if (this.c.kind === 'tinyfsk') { this.l!.write('[' + text.toUpperCase().replace(/[[\]~\\]/g, '') + ']'); return wait(codes.length * 7500 / o.baud + 150) }
    const p = this.c.ptt
    if (p !== 'none') { this.l!.line(p, true); await wait(50) }
    this.l!.write(Uint8Array.from(codes))
    const ok = await wait(codes.length * 8000 / o.baud + 60)
    if (p !== 'none') this.l!.line(p, false)
    return ok
  }
  stop() { this.id++; this.line?.stop(); if (this.c.kind === 'tinyfsk') this.l?.write('\\'); if (this.c.kind === 'txd') { this.l?.flush(); if (this.c.ptt !== 'none') this.l?.line(this.c.ptt, false) } }
  close() { this.stop(); this.line?.close(); const l = this.l; if (l) setTimeout(() => l.close(), 50) }
}

export const makeFsk = (c: FskCfg, baud: number, rig: () => Rig | null, k: () => Keyer | null) => (c.kind === 'afsk' ? null : new Fsk(c, baud, rig, k))
