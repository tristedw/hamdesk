import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFile, spawn } from 'node:child_process'
import type nodeFs from 'node:fs'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { assetFor, newer, verOf, type Release, type UpdateState } from '../core/update.ts'
import { alive, type Job } from '../main/swap.ts'
import { unzip } from './unzip.ts'

export interface UpdateOpts {
  /** plain fs, the one that sees app.asar as a file */
  fs: typeof nodeFs
  version: string; repo: string; work: string; exe: string; args: string[]; platform: string; arch: string; swapper: string
  /** the program that asks github, changed only by the tests */
  api?: string
  auto: () => boolean
  /** may it restart for a new version without being asked */
  self?: () => boolean
  /** why this is a bad moment for that, or empty */
  busy?: () => string
  /** it restarts in a minute */
  warn?: (version: string) => void
  emit: (s: UpdateState) => void; quit: () => void
}
interface Pending { version: string; root: string; tries: number; notes: string; url: string }
const MAX = 1e9
/** how often it looks for a new version, how long the warning stays, how long Not now lasts */
const EVERY = 30 * 60000, SOON = 60000, LATER = 4 * 3600000
const OLD = 'Hamdesk.app'
/** Up to 0.7.8 the Mac app was Hamdesk.app, and updates keep the name they find. Gives the new path when it had to be renamed. */
export function respell(fs: typeof nodeFs, exe: string) {
  const at = path.resolve(exe, '../../..'), dir = path.dirname(at), to = path.join(dir, 'HamDesk.app')
  // the folder knows the real spelling, the path we were started with may not
  try { if (path.basename(at).toLowerCase() !== OLD.toLowerCase() || !fs.readdirSync(dir).includes(OLD)) return ''; fs.renameSync(path.join(dir, OLD), to); return to } catch { return '' }
}

export class Updater {
  state: UpdateState = { s: 'idle' }
  private want = false
  private busy = false
  private pend: Pending | null
  private bad = ''
  private off = 0
  private t: NodeJS.Timeout[] = []
  /** this start was not asked for by anyone, so stay in the background */
  still = false
  constructor(private o: UpdateOpts) {
    o.fs.mkdirSync(o.work, { recursive: true })
    this.pend = this.read<Pending>('ready.json')
    if (this.pend && (!newer(this.pend.version, o.version) || !o.fs.existsSync(this.pend.root))) this.pend = null
    this.bad = this.read<{ version: string }>('bad.json')?.version ?? ''
    if (this.pend && this.pend.version === this.bad) this.pend = null
  }
  private at(n: string) { return path.join(this.o.work, n) }
  private read<T>(n: string) { try { return JSON.parse(this.o.fs.readFileSync(this.at(n), 'utf8')) as T } catch { return null } }
  private write(n: string, v: unknown) { this.o.fs.writeFileSync(this.at(n), JSON.stringify(v)) }
  private rm(n: string) { try { this.o.fs.rmSync(this.at(n), { recursive: true, force: true }) } catch { /* still in use, goes next time */ } }
  private set(s: UpdateState) { this.state = { ...s, at: Date.now(), done: this.state.done }; this.o.emit(this.state) }
  /** Where the app sits. On a Mac that is the .app itself, elsewhere the folder around the program. */
  private get mac() { return this.o.platform === 'darwin' ? path.resolve(this.o.exe, '../../..') : '' }
  /** Same place, but an app still called Hamdesk.app gets the right spelling. */
  private get to() { return path.basename(this.mac) === OLD ? path.join(this.dir, 'HamDesk.app') : this.mac }
  private get dir() { return path.dirname(this.mac || this.o.exe) }

  /** Call before anything opens. True means a new version is going in and the app should close, it comes back by itself. */
  resume() {
    const { fs } = this.o, b = this.read<{ pid: number; ts: number }>('busy')
    if (b && Date.now() - b.ts < 5 * 60000 && alive(b.pid)) { fs.writeFileSync(this.at('open'), ''); return true }
    this.rm('busy'); this.rm('open')
    this.write('up.json', { pid: process.pid })
    const r = this.read<{ version: string; error: string; still?: boolean }>('result.json')
    if (r) {
      this.rm('result.json'); this.still = !!r.still
      if (!r.error && r.version === this.o.version) this.state = { s: 'idle', done: r.version }
    }
    // twice is enough, after that say so instead of trying on every start
    if (!this.pend || this.pend.tries >= 2) return false
    return this.swap(true)
  }
  /** This version runs. The swapper waits to hear that, or it puts the old one back. */
  good() { this.write('up.json', { pid: process.pid, good: true }) }

  /** Looks for new versions from now on, and restarts for them in a quiet moment. */
  watch(ms = { every: EVERY, soon: SOON, tick: 2000 }) {
    void this.check()
    this.t = [setInterval(() => { void this.check() }, ms.every), setInterval(() => this.calm(ms.soon), ms.tick)]
  }
  private calm(ms: number) {
    const { state: s, o } = this
    if (s.s !== 'ready' || this.want || !o.auto() || !o.self?.()) { if (s.soon || s.wait) this.set({ ...s, soon: undefined, wait: undefined }); return }
    const wait = Date.now() < this.off ? 'You said not now' : o.busy?.() ?? ''
    if (wait) { if (s.soon || s.wait !== wait) this.set({ ...s, soon: undefined, wait }) }
    else if (!s.soon) { this.set({ ...s, soon: Date.now() + ms, wait: undefined }); o.warn?.(s.version ?? '') }
    else if (Date.now() >= s.soon) { this.still = true; this.restart() }
  }
  /** The other button. */
  later() { this.off = Date.now() + LATER; if (this.state.soon) this.set({ ...this.state, soon: undefined, wait: 'You said not now' }) }

  /** Runs after start, now and then after that, and from the button in settings. */
  async check(ask = false) {
    if (this.busy) return
    this.busy = true
    // one that is ready stays ready, also when github can't be reached
    const was = this.state.s === 'ready' ? this.state : null
    try {
      this.tidy()
      if (!was) this.set({ s: 'checking' })
      const base = this.o.api ?? 'https://api.github.com'
      const r = await fetch(`${base}/repos/${this.o.repo}/releases/latest`, { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'HamDesk', Accept: 'application/vnd.github+json' } })
      if (r.status === 404) return this.set({ s: 'current', text: 'No releases out yet' })
      if (!r.ok) throw new Error(r.status === 403 || r.status === 429 ? 'GitHub is busy, try again in an hour' : `GitHub answered ${r.status}`)
      const rel = await r.json() as Release, version = verOf(rel.tag_name)
      if (was?.version === version) return
      if (!newer(version, this.o.version)) return this.set({ s: 'current' })
      const info = { version, notes: (rel.body ?? '').slice(0, 20000), url: rel.html_url }
      if (version === this.bad) return this.set({ s: 'manual', ...info, text: `It did not start on this computer, so HamDesk went back to ${this.o.version}. The next one goes in as usual.` })
      if (this.pend?.version === version) return this.set(this.pend.tries >= 2 ? { s: 'manual', ...info, text: 'It would not go in by itself.' } : { s: 'ready', ...info })
      if (!this.canWrite()) return this.set({ s: 'manual', ...info, text: this.dir.includes('/AppTranslocation/') || this.dir.startsWith('/Volumes/') ? 'Move HamDesk to your Applications folder and it can update itself.' : 'HamDesk may not change files in the folder it is in.' })
      if (!this.o.auto() && !ask) return this.set({ s: 'found', ...info })
      await this.get(rel, info)
    } catch (e) {
      if (was && this.pend) { if (this.state.s !== 'ready') this.set(was); return }
      const m = (e as Error).name === 'TimeoutError' ? 'GitHub did not answer' : (e as Error).message
      this.set({ s: 'error', text: m === 'fetch failed' ? 'No internet, or GitHub cannot be reached' : m })
    } finally { this.busy = false }
  }

  private canWrite() { const { fs } = this.o, p = path.join(this.dir, '.hamdesk-new'); try { fs.rmSync(p, { recursive: true, force: true }); fs.mkdirSync(p); fs.rmdirSync(p); return true } catch { return false } }

  private async get(rel: Release, info: { version: string; notes: string; url: string }) {
    const { fs, api } = this.o, a = assetFor(rel, this.o.platform, this.o.arch)
    if (!a) return this.set({ s: 'manual', ...info, text: 'This release has no file for this computer yet.' })
    const u = new URL(a.browser_download_url), sha = a.digest?.match(/^sha256:([0-9a-f]{64})$/i)?.[1].toLowerCase()
    if (api ? u.origin !== new URL(api).origin : u.origin !== 'https://github.com') throw new Error('The download is not on GitHub')
    if (!sha) return this.set({ s: 'manual', ...info, text: 'GitHub gave no checksum for the file, so it was left alone.' })
    if (a.size > MAX) throw new Error('The download is far too big')
    this.rm('ready.json'); this.pend = null; this.rm('new'); this.rm('get.zip')
    this.set({ s: 'getting', ...info, pct: 0 })
    const r = await fetch(u, { headers: { 'User-Agent': 'HamDesk' } })
    if (!r.ok || !r.body) throw new Error(`GitHub answered ${r.status}`)
    const h = createHash('sha256')
    let n = 0, pct = 0
    const quiet = new AbortController()
    let t = setTimeout(() => quiet.abort(), 60000)
    try {
      await pipeline(Readable.fromWeb(r.body as never), new Transform({ transform: (c: Buffer, _e, cb) => {
        clearTimeout(t); t = setTimeout(() => quiet.abort(), 60000)
        h.update(c); n += c.length
        const p = Math.min(99, Math.floor(n / a.size * 100))
        if (p !== pct) { pct = p; this.set({ s: 'getting', ...info, pct }) }
        cb(n > a.size ? new Error('The download is bigger than it should be') : null, c)
      } }), fs.createWriteStream(this.at('get.zip')), { signal: quiet.signal })
    } catch (e) { this.rm('get.zip'); throw quiet.signal.aborted ? new Error('The download stopped') : e } finally { clearTimeout(t) }
    if (n !== a.size || h.digest('hex') !== sha) { this.rm('get.zip'); throw new Error('The download came through damaged, it will be fetched again next time') }
    await unzip(fs, this.at('get.zip'), this.at('new'))
    this.rm('get.zip')
    const top = fs.readdirSync(this.at('new'))
    const root = top.length === 1 ? path.join(this.at('new'), top[0]) : this.at('new')
    if (!fs.existsSync(this.exeIn(root))) throw new Error('The download has no HamDesk in it')
    if (this.mac) {
      // not signed with an Apple account, so give it a local signature or an Apple chip will not start it
      const app = path.join(root, 'HamDesk.app'), run = promisify(execFile)
      await run('/usr/bin/xattr', ['-cr', app]); await run('/usr/bin/codesign', ['--force', '--deep', '-s', '-', app])
    }
    this.pend = { ...info, root, tries: 0 }
    this.write('ready.json', this.pend)
    this.set({ s: 'ready', ...info })
  }
  private exeIn(root: string) { return this.mac ? path.join(root, 'HamDesk.app/Contents/MacOS/HamDesk') : path.join(root, this.o.platform === 'win32' ? 'HamDesk.exe' : 'hamdesk') }

  /** Leftovers from the last update. */
  private tidy() {
    if (this.pend) return
    // the swapper still runs from there
    const w = this.read<{ pid: number; ts: number }>('watch')
    if (w && Date.now() - w.ts < 10 * 60000 && alive(w.pid)) return
    for (const n of ['watch', 'ready.json', 'new', 'get.zip', 'swap.cjs']) this.rm(n)
    const { fs } = this.o, old = path.join(this.dir, '.hamdesk-old')
    // keep it when something in there is missing here
    try { if (fs.readdirSync(old).every(n => fs.existsSync(path.join(this.dir, n)))) fs.rmSync(old, { recursive: true, force: true }) } catch { /* mostly not there */ }
  }

  /** The button. Closes the app and opens the new version. */
  restart() { if (this.state.s !== 'ready') throw new Error('No update is ready'); this.want = true; this.t.forEach(clearInterval); this.o.quit() }

  /** Last thing before the app is gone. */
  closing() {
    if (!this.pend) return
    if (!this.want && !this.o.auto()) { this.rm('ready.json'); return }
    if (this.state.s === 'ready') this.swap(this.want)
  }

  private swap(open: boolean) {
    const { fs } = this.o, p = this.pend!, root = p.root
    try {
      let items: [string, string][]
      if (this.mac) items = [[path.join(root, 'HamDesk.app'), path.basename(this.to)]]
      else {
        // chrome-sandbox may have been given root rights by hand, a new copy would lose them
        const keep = (n: string) => { try { return n === 'chrome-sandbox' && !!(fs.statSync(path.join(this.dir, n)).mode & 0o4000) } catch { return false } }
        items = fs.readdirSync(root).filter(n => !keep(n)).map(n => [path.join(root, n), n])
      }
      this.pend = { ...p, tries: p.tries + 1 }
      this.write('ready.json', this.pend)
      const job: Job = { pid: process.pid, version: p.version, dir: this.dir, items, open, work: this.o.work, still: this.still, run: this.mac ? ['/usr/bin/open', ...(this.still ? ['-g'] : []), '-n', this.to] : [this.o.exe, ...this.o.args] }
      this.write('job.json', job)
      fs.writeFileSync(this.at('swap.cjs'), this.o.swapper)
      const c = spawn(this.exeIn(root), [this.at('swap.cjs'), this.at('job.json')], { detached: true, stdio: 'ignore', cwd: this.o.work, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
      c.on('error', () => {})
      c.unref()
      if (!c.pid) return false
      this.write('busy', { pid: c.pid, ts: Date.now() })
      return true
    } catch { return false }
  }
}
