import fs from 'node:fs'
import path from 'node:path'
import { fromHamdb, fromHamqth, fromQrz, homeCall, inHamdb, tag, type Card, type Look, type Site, type SiteStates } from '../core/callbook.ts'

/** Lets the desktop shell lock the logins with the Windows account. */
export interface Seal { lock: (s: string) => string; open: (s: string) => string }
type Login = { user: string; pass: string }
const DAY = 86400000, NAME: Record<Site, string> = { qrz: 'QRZ', hamqth: 'HamQTH' }
/** The site said no, and there is no point asking it again right away. */
class Stop extends Error { constructor(text: string, public ms: number) { super(text) } }

/** Name and town behind a call. Asks QRZ, then HamQTH, then HamDB, and keeps what it finds. */
export class Callbook {
  /** swapped out by the tests */
  ask = async (url: string) => {
    const r = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'HamDesk' } })
    if (!r.ok) throw new Error(`answered ${r.status}`)
    return r.text()
  }
  private logins: Partial<Record<Site, Login>> = {}
  private key: Partial<Record<Site, string>> = {}
  private rest: Partial<Record<Site, number>> = {}
  private say: SiteStates = { qrz: { user: '', s: 'off', text: '' }, hamqth: { user: '', s: 'off', text: '' } }
  private busy = new Map<string, Promise<Look>>()
  private gone = new Map<string, number>()
  private file: string
  /** goes up when a login changes, so late answers for the old one are dropped */
  private gen = 0

  constructor(dir: string, private version: string, private old: { get: (call: string) => { at: number; c: Card } | undefined; put: (at: number, c: Card) => void; clear: () => void }, private seal?: Seal) {
    this.file = path.join(dir, 'logins.json')
    try {
      const f = JSON.parse(fs.readFileSync(this.file, 'utf8')) as { sealed?: string; open?: Partial<Record<Site, Login>> }
      this.logins = f.sealed && seal ? JSON.parse(seal.open(f.sealed)) : f.open ?? {}
    } catch { /* none saved */ }
    for (const k of ['qrz', 'hamqth'] as const) if (this.logins[k]) this.say[k] = { user: this.logins[k]!.user, s: 'idle', text: '' }
  }

  /** Never has the passwords in it. */
  states(): SiteStates { return structuredClone(this.say) }

  /** Saves a login and tries it. An empty name takes it out. */
  async login(k: Site, user: string, pass: string) {
    user = user.trim()
    if (user && !pass) throw new Error('Type the password too')
    if (user) this.logins[k] = { user, pass }; else delete this.logins[k]
    this.save()
    this.gen++; delete this.key[k]; delete this.rest[k]; this.gone.clear(); this.busy.clear(); this.old.clear()
    this.say[k] = { user, s: user ? 'idle' : 'off', text: '' }
    if (user) await this.open(k).catch(e => this.failed(k, e))
    return this.states()
  }
  private save() {
    const s = JSON.stringify(this.logins), tmp = this.file + '.new'
    fs.writeFileSync(tmp, JSON.stringify(this.seal ? { sealed: this.seal.lock(s) } : { open: this.logins }), { mode: 0o600 })
    fs.renameSync(tmp, this.file)
  }

  look(text: string): Promise<Look> {
    const call = homeCall(text)
    if (!call) return Promise.resolve({ s: 'none' })
    const had = this.old.get(call)
    if (had && Date.now() - had.at < 30 * DAY) return Promise.resolve({ s: 'ok', c: had.c })
    if (Date.now() - (this.gone.get(call) ?? 0) < 600000) return Promise.resolve({ s: 'none' })
    const now = this.busy.get(call)
    if (now) return now
    const p = this.find(call, had?.c).finally(() => { if (this.busy.get(call) === p) this.busy.delete(call) })
    this.busy.set(call, p)
    return p
  }

  private async find(call: string, had?: Card): Promise<Look> {
    const gen = this.gen
    let c: Card | null = null, asked = 0, failed = 0
    for (const k of ['qrz', 'hamqth'] as const) {
      if (c || !this.logins[k]) continue
      if (Date.now() < (this.rest[k] ?? 0)) { failed++; continue }
      asked++
      try { c = await this.site(k, call) } catch (e) { failed++; if (gen === this.gen) this.failed(k, e) }
    }
    // a free QRZ account leaves out the grid
    if ((!c || !c.grid) && inHamdb(call)) {
      asked++
      try {
        const d = fromHamdb(await this.ask(`https://api.hamdb.org/v1/${encodeURIComponent(call)}/json/hamdesk`))
        if (d?.call === call) c = c ? { ...c, grid: d.grid } : d
      } catch { if (!c) failed++ }
    }
    if (c) {
      // keep it for a day only when a better place could not answer
      if (gen === this.gen) this.old.put(Date.now() - (failed ? 29 * DAY : 0), { ...c, call })
      return { s: 'ok', c: { ...c, call } }
    }
    if (had) return { s: 'ok', c: had }
    if (failed) return { s: 'fail' }
    if (!asked) return { s: 'login' }
    if (gen === this.gen) { if (this.gone.size > 5000) this.gone.clear(); this.gone.set(call, Date.now()) }
    return { s: 'none' }
  }

  private failed(k: Site, e: unknown) {
    if (e instanceof Stop) { this.rest[k] = Date.now() + e.ms; this.say[k] = { ...this.say[k], s: 'bad', text: e.message } }
    // the error of a web request could hold the address, and that has the password in it
    else this.say[k] = { ...this.say[k], s: 'bad', text: `Could not reach ${NAME[k]}` }
  }

  private async open(k: Site) {
    const l = this.logins[k]!, u = encodeURIComponent(l.user), p = encodeURIComponent(l.pass), gen = this.gen
    const x = await this.ask(k === 'qrz' ? `https://xmldata.qrz.com/xml/current/?username=${u}&password=${p}&agent=HamDesk${this.version}` : `https://www.hamqth.com/xml.php?u=${u}&p=${p}`)
    const key = tag(x, k === 'qrz' ? 'Key' : 'session_id')
    if (!key) throw this.refused(k, tag(x, 'Error'), true)
    if (gen !== this.gen) return key
    this.key[k] = key
    this.say[k] = { user: l.user, s: 'ok', text: k === 'qrz' && /non/i.test(tag(x, 'SubExp')) ? 'Signed in with a free account. QRZ gives it name, town and country, for about 100 calls a day.' : 'Signed in' }
    return key
  }
  private refused(k: Site, why: string, login = false) {
    if (/refused/i.test(why)) return new Stop(`${NAME[k]} is refusing this login for a day`, DAY)
    // asking over and over with a wrong password gets an account locked
    if (login && /password|user ?name|login/i.test(why)) return new Stop(`${NAME[k]} did not accept the name or password`, 365 * DAY)
    return new Stop(why ? `${NAME[k]} says: ${why}` : `${NAME[k]} gave no answer we can read`, 600000)
  }

  private async site(k: Site, call: string, again = true): Promise<Card | null> {
    const key = this.key[k] ?? (await this.open(k)), c = encodeURIComponent(call), s = encodeURIComponent(key)
    const x = await this.ask(k === 'qrz' ? `https://xmldata.qrz.com/xml/current/?s=${s}&callsign=${c}` : `https://www.hamqth.com/xml.php?id=${s}&callsign=${c}&prg=HamDesk`)
    const r = k === 'qrz' ? fromQrz(x) : fromHamqth(x), why = tag(x, 'Error')
    if (r) { if (this.say[k].s !== 'ok') this.say[k] = { ...this.say[k], s: 'ok', text: 'Signed in' }; return r }
    if (/not found/i.test(why)) return null
    // QRZ leaves the key out when a session is over, and asks for the password
    if (again && (k === 'qrz' ? !tag(x, 'Key') : /session|expired/i.test(why))) { delete this.key[k]; return this.site(k, call, false) }
    throw this.refused(k, why)
  }
}
