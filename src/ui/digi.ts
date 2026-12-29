// Built in RTTY and PSK, or hand the text to fldigi or MMTTY.
import { rpc } from './rpc.ts'
import { addRx, get, modeAt, put, radioNr, toast } from './store.ts'
import { PskRx, RttyRx, pskMod, rttyMod } from '../core/modem.ts'
import * as au from './audio.ts'

interface Rx { tap: au.Tap; rx: RttyRx | PskRx; kind: string }
export const rx: (Rx | null)[] = [null, null]
export const pskF = [1000, 1000]
const cfg = () => { const d = get().set.digi; return { mark: d.mark, shift: d.shift, baud: d.baud, reverse: d.reverse, usos: d.usos, squelch: d.squelch } }
export const digiKind = (i: number) => { const m = modeAt(i); return m === 'PSK31' ? 'PSK31' : m === 'PSK63' ? 'PSK63' : 'RTTY' }
const make = (kind: string, i: number, sr: number) => (kind === 'RTTY' ? new RttyRx(cfg(), sr) : new PskRx(pskF[i], sr, kind === 'PSK63' ? 62.5 : 31.25, get().set.digi.squelch, get().set.digi.afc))

export async function digiStart(i: number) {
  digiStop(i)
  const kind = digiKind(i)
  const t = await au.tap(get().set.audio.digiIn[i], 12000, 0, b => { const r = rx[i]; if (r) { const s = r.rx.feed(b); if (s) addRx(i, s); if (r.rx instanceof PskRx) pskF[i] = r.rx.f } })
  rx[i] = { tap: t, rx: make(kind, i, t.sr), kind }
  put(s => ({ tick: s.tick }))
}
export function digiStop(i: number) { rx[i]?.tap.close(); rx[i] = null }
export function digiRetune(i: number, f?: number) { if (f) pskF[i] = f; const r = rx[i]; if (r) { r.kind = digiKind(i); r.rx = make(r.kind, i, r.tap.sr) } }

export async function digiSend(i: number, text: string): Promise<boolean> {
  const t = text.replace(/^\s+/, '\n'), nr = radioNr(i)
  if (!t.trim()) return true
  if (get().set.digi.engine === 'fldigi') { const ok = await rpc.fldigi(t); if (!ok) toast('fldigi did not answer. Start it, or switch to the built in modem in Settings, Digital.', 'warn'); else addRx(i, `\n> ${t.trim()}\n`); return ok }
  const kind = digiKind(i), lv = 0.8
  if (get().set.digi.engine === 'mmtty') { addRx(i, `\n> ${t.trim()}\n`); const r = await rpc.mmtty(nr, t + ' '); if (!r.ok && r.why) toast(r.why, 'warn'); return r.ok }
  if (kind === 'RTTY' && get().set.digi.fsk[nr - 1]?.kind !== 'afsk') {
    addRx(i, `\n> ${t.trim()}\n`)
    try { const r = await rpc.fskSend(nr, t + ' '); if (!r.ok && r.why) toast(r.why, 'warn'); return r.ok } catch (e) { toast((e as Error).message, 'warn'); return false }
  }
  const sr = au.outRate(i)
  const a = kind === 'RTTY' ? rttyMod(t + ' ', cfg(), sr, lv) : pskMod(t, pskF[i], sr, kind === 'PSK63' ? 62.5 : 31.25, lv)
  const p = await rpc.ptt(nr, true, modeAt(i))
  if (!p.ok) { if (p.why) toast(p.why, 'warn'); return false }
  addRx(i, `\n> ${t.trim()}\n`)
  await new Promise(r => setTimeout(r, 50))
  const ok = await au.play(i, [au.buffer(a, sr)], 'digi')
  await rpc.ptt(nr, false, '').catch(() => {})
  return ok
}
