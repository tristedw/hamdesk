import { isCall } from './call.ts'

export type Site = 'qrz' | 'hamqth'
export interface Card { call: string; name: string; town: string; state: string; country: string; grid: string; src: 'QRZ' | 'HamQTH' | 'HamDB' }
/** login: nobody we can ask without a login knows this part of the world */
export type Look = { s: 'ok'; c: Card } | { s: 'none' | 'login' | 'fail' }
export interface SiteState { user: string; s: 'off' | 'idle' | 'ok' | 'bad'; text: string }
export type SiteStates = Record<Site, SiteState>

/** The call without the portable parts, that is how callbooks list it. */
export function homeCall(call: string) {
  const l = call.toUpperCase().split('/').filter(p => isCall(p))
  return l.reduce((a, b) => (b.length > a.length ? b : a), '')
}
export const qrzPage = (call: string) => `https://www.qrz.com/db/${encodeURIComponent(homeCall(call) || call)}`

/** HamDB lists the US, Canada and Germany. */
export const inHamdb = (call: string) => /^(A[A-L]|[KNW]|V[A-GOXY]|C[F-KYZ]|X[J-O]|D[A-R])/.test(call)

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const chr = (n: number, was: string) => (n > 0 && n < 0x110000 ? String.fromCodePoint(n) : was)
const plain = (s: string) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (m, h, d, n) => (h ? chr(parseInt(h, 16), m) : d ? chr(+d, m) : ENT[n] ?? m)).trim()
/** The text of one tag, empty when it is not there. */
export const tag = (xml: string, name: string) => plain(xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([^<]*)</${name}>`, 'i'))?.[1] ?? '')

/** Licence lists are often all capitals. A club has no first name and stays as it is, ARRL should not become Arrl. */
const nice = (s: string) => (s !== s.toUpperCase() || s.length < 3 ? s : s.toLowerCase().replace(/(^|[\s\-'.(/])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()))
const card = (src: Card['src'], call: string, name: string[], town: string, state: string, country: string, grid: string): Card => ({ src, call: call.toUpperCase(), name: name[0] ? nice(name.filter(Boolean).join(' ')) : name.filter(Boolean).join(' '), town: nice(town), state, country: nice(country), grid: /^[A-R]{2}\d{2}/i.test(grid) ? grid.slice(0, 2).toUpperCase() + grid.slice(2, 6).toLowerCase() : '' })

export function fromQrz(xml: string): Card | null {
  const b = xml.match(/<Callsign>[\s\S]*?<\/Callsign>/i)?.[0]
  if (!b) return null
  const t = (n: string) => tag(b, n)
  return card('QRZ', t('call'), t('name_fmt') ? [t('name_fmt')] : [t('fname'), t('name')], t('addr2'), t('state'), t('country') || t('land'), t('grid'))
}
export function fromHamqth(xml: string): Card | null {
  const b = xml.match(/<search>[\s\S]*?<\/search>/i)?.[0]
  if (!b) return null
  const t = (n: string) => tag(b, n)
  return card('HamQTH', t('callsign'), [t('adr_name') || t('nick')], t('adr_city') || t('qth'), t('us_state'), t('country') || t('adr_country'), t('grid'))
}
export function fromHamdb(json: string): Card | null {
  const c = (JSON.parse(json) as { hamdb?: { callsign?: Record<string, string> } }).hamdb?.callsign
  if (!c?.call || c.call === 'NOT_FOUND') return null
  const t = (n: string) => (c[n] && c[n] !== 'NOT_FOUND' ? String(c[n]).trim() : '')
  return card('HamDB', t('call'), [t('fname'), t('mi'), t('name'), t('suffix')], t('addr2'), t('state'), t('country'), t('grid'))
}
