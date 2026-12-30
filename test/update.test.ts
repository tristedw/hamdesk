import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { assetFor, newer, verOf, type UpdateState } from '../src/core/update.ts'
import { unzip } from '../src/server/unzip.ts'
import { alive, back, runJob, swap } from '../src/main/swap.ts'
import { Updater, respell } from '../src/server/update.ts'

const open: (() => unknown)[] = []
afterEach(async () => { for (const f of open.splice(0)) await f() })
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hu-')); open.push(() => fs.rmSync(d, { recursive: true, force: true })); return d }
const put = (f: string, t: string, mode = 0o644) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t, { mode }) }
const zipOf = (d: string, top: string) => { const z = path.join(tmp(), 'a.zip'); execFileSync('zip', ['-qry', z, top], { cwd: d }); return z }

describe('versions', () => {
  it('compares by number', () => {
    expect([newer('0.10.0', '0.9.9'), newer('v1.0', '0.9.9'), newer('0.4.0', '0.4.0'), newer('0.3.9', '0.4.0'), newer('0.5.0-beta', '0.4.0'), newer('nope', '0.1.0')]).toEqual([true, true, false, false, false, false])
    expect(verOf('v0.4.0')).toBe('0.4.0')
  })
  it('picks the file for this computer', () => {
    const r = { tag_name: '', html_url: '', assets: ['windows-x64', 'mac-arm64', 'mac-x64', 'linux-x64'].map(n => ({ name: `HamDesk-0.4.0-${n}.zip`, size: 1, browser_download_url: '' })) }
    expect([assetFor(r, 'win32', 'x64')?.name, assetFor(r, 'darwin', 'arm64')?.name, assetFor(r, 'linux', 'arm64')?.name]).toEqual(['HamDesk-0.4.0-windows-x64.zip', 'HamDesk-0.4.0-mac-arm64.zip', undefined])
  })
})

describe('unzip', () => {
  it('keeps links, run permission and empty files', async () => {
    const d = tmp(), to = tmp()
    put(d + '/A/run', 'x'.repeat(200000), 0o755); put(d + '/A/sub/é.txt', 'hi'); put(d + '/A/empty', ''); fs.symlinkSync('sub/é.txt', d + '/A/ln')
    await unzip(fs, zipOf(d, 'A'), to)
    expect(fs.readFileSync(to + '/A/run', 'utf8').length).toBe(200000)
    expect(fs.statSync(to + '/A/run').mode & 0o111).toBeTruthy()
    expect(fs.readlinkSync(to + '/A/ln')).toBe('sub/é.txt')
    expect(fs.statSync(to + '/A/empty').size).toBe(0)
  })
  it('refuses links and paths that leave the folder', async () => {
    const d = tmp(); fs.mkdirSync(d + '/A'); fs.symlinkSync('../../../etc', d + '/A/ln')
    await expect(unzip(fs, zipOf(d, 'A'), tmp())).rejects.toThrow('bad link')
    const e = tmp(); put(e + '/aa/bb', 'x'); const z = zipOf(e, 'aa/bb'), b = fs.readFileSync(z)
    for (let i = b.indexOf('aa/bb'); i >= 0; i = b.indexOf('aa/bb', i + 1)) b.write('../bb', i)
    fs.writeFileSync(z, b)
    await expect(unzip(fs, z, tmp())).rejects.toThrow('bad path')
  })
  it('notices damage', async () => {
    const d = tmp(); put(d + '/A/t', 'hello hello'); const z = zipOf(d, 'A'), b = fs.readFileSync(z), i = b.indexOf('A/t'); b[i + 34] ^= 0xff; fs.writeFileSync(z, b)
    await expect(unzip(fs, z, tmp())).rejects.toThrow()
  })
})

describe('swap', () => {
  const set = () => { const a = tmp(), n = tmp(); put(a + '/app', 'old'); put(a + '/lib/x', 'old'); put(a + '/mine.txt', 'mine'); put(n + '/app', 'new'); put(n + '/lib/y', 'new'); put(n + '/extra', 'new'); return { a, items: ['app', 'lib', 'extra'].map(k => [path.join(n, k), k] as [string, string]) } }
  it('puts the new files in and leaves other files alone', async () => {
    const { a, items } = set(); await swap(a, items)
    expect(fs.readdirSync(a).sort()).toEqual(['app', 'extra', 'lib', 'mine.txt'])
    expect([fs.readFileSync(a + '/app', 'utf8'), fs.readdirSync(a + '/lib')]).toEqual(['new', ['y']])
  })
  it('puts everything back when a step fails', async () => {
    const { a, items } = set(), real = fs.renameSync
    fs.renameSync = ((x: string, y: string) => { if (y === path.join(a, 'extra')) throw Object.assign(new Error('held'), { code: 'EBUSY' }); real(x, y) }) as never
    open.push(() => { fs.renameSync = real })
    await expect(swap(a, items, 1)).rejects.toThrow('held')
    expect(fs.readdirSync(a).sort()).toEqual(['app', 'lib', 'mine.txt'])
    expect([fs.readFileSync(a + '/app', 'utf8'), fs.readdirSync(a + '/lib')]).toEqual(['old', ['x']])
  })
  it('recovers from a power cut half way', async () => {
    const { a, items } = set(); fs.mkdirSync(a + '/.hamdesk-old'); fs.renameSync(a + '/lib', a + '/.hamdesk-old/lib')
    await expect(swap(a, [['/nowhere', 'app']], 1)).rejects.toThrow()
    expect(fs.readFileSync(a + '/lib/x', 'utf8')).toBe('old')
    await swap(a, items); expect(fs.existsSync(a + '/.hamdesk-old')).toBe(false)
  })
})

describe('a new version that does not run', () => {
  const nap = (ms: number) => new Promise(r => setTimeout(r, ms))
  /** An app that is a shell script. It leaves its name in a file when it starts. */
  const set = (fresh: string) => {
    const dir = tmp(), n = tmp(), work = tmp(), run = (t: string) => `#!/bin/sh\necho ${t} >> ${work}/log\n`
    put(dir + '/app', run('old'), 0o755); put(dir + '/lib/x', 'old'); put(dir + '/mine.txt', 'mine')
    put(n + '/app', run('new') + fresh.replaceAll('WORK', work), 0o755); put(n + '/lib/y', 'new'); put(n + '/extra', 'new'); put(work + '/ready.json', '{}')
    put(work + '/job.json', JSON.stringify({ pid: 999999999, version: '0.5.0', dir, items: ['app', 'lib', 'extra'].map(k => [path.join(n, k), k]), run: [dir + '/app'], open: true, work }))
    return { dir, work, log: () => fs.readFileSync(work + '/log', 'utf8').trim().split('\n'), files: () => fs.readdirSync(dir).sort() }
  }
  it('stays when it says that it is up', async () => {
    const s = set(`echo '{"pid":'$$',"good":true}' > WORK/up.json; exit 0`); await runJob(s.work + '/job.json', 5000); await nap(100)
    expect([s.log(), s.files(), fs.existsSync(s.work + '/bad.json'), fs.existsSync(s.work + '/watch')]).toEqual([['new'], ['app', 'extra', 'lib', 'mine.txt'], false, false])
  })
  it('makes room for the one from before when it closes at once', async () => {
    const s = set('exit 1'); await runJob(s.work + '/job.json', 20000); await nap(200)
    expect([s.log(), s.files(), fs.readdirSync(s.dir + '/lib')]).toEqual([['new', 'old'], ['app', 'lib', 'mine.txt'], ['x']])
    expect([JSON.parse(fs.readFileSync(s.work + '/bad.json', 'utf8')), fs.existsSync(s.work + '/ready.json'), fs.existsSync(s.work + '/watch')]).toEqual([{ version: '0.5.0' }, false, false])
  }, 15000)
  it('is ended when it hangs', async () => {
    const s = set(`echo '{"pid":'$$'}' > WORK/up.json; exec sleep 60`); await runJob(s.work + '/job.json', 1500); await nap(200)
    expect([s.log(), s.files()]).toEqual([['new', 'old'], ['app', 'lib', 'mine.txt']])
    expect(alive(JSON.parse(fs.readFileSync(s.work + '/up.json', 'utf8')).pid)).toBe(false)
  }, 15000)
  it('needs the old one to go back', async () => { const d = tmp(); put(d + '/app', 'new'); await expect(back(d, ['app'])).rejects.toThrow('gone'); expect(fs.readFileSync(d + '/app', 'utf8')).toBe('new') })
})

describe('the name of the Mac app', () => {
  it('is spelled right after an update from an older one, once', () => {
    const d = tmp(), exe = d + '/Hamdesk.app/Contents/MacOS/HamDesk'; put(exe, 'x')
    expect(respell(fs, exe)).toBe(d + '/HamDesk.app'); expect(fs.readdirSync(d)).toEqual(['HamDesk.app'])
    expect(respell(fs, exe)).toBe(''); expect(respell(fs, d + '/HamDesk.app/Contents/MacOS/HamDesk')).toBe('')
  })
  it('stays when you picked your own', () => { const d = tmp(), exe = d + '/Radio.app/Contents/MacOS/HamDesk'; put(exe, 'x'); expect(respell(fs, exe)).toBe(''); expect(fs.readdirSync(d)).toEqual(['Radio.app']) })
})

describe('checking github', () => {
  const setup = async (o: { tag?: string; digest?: string | null; auto?: boolean; status?: number; cut?: boolean; host?: string; bad?: string; self?: () => boolean; busy?: () => string } = {}) => {
    const d = tmp(); put(d + '/HamDesk-linux-x64/hamdesk', '#!/bin/sh\n', 0o755); const zip = fs.readFileSync(zipOf(d, 'HamDesk-linux-x64'))
    let base = '', hits = 0
    const srv = http.createServer((q, s) => {
      if (q.url === '/repos/me/app/releases/latest') { s.writeHead(o.status ?? 200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ tag_name: o.tag ?? 'v0.5.0', html_url: 'https://github.com/me/app', body: 'Notes', assets: [{ name: 'HamDesk-0.5.0-linux-x64.zip', size: zip.length, digest: o.digest === undefined ? 'sha256:' + createHash('sha256').update(zip).digest('hex') : o.digest, browser_download_url: (o.host ?? base) + '/zip' }] })); return }
      hits++; s.end(o.cut ? zip.subarray(0, 20) : zip)
    })
    await new Promise<void>(r => srv.listen(0, '127.0.0.1', r)); open.push(() => srv.close())
    base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`
    const app = tmp(), work = tmp(), seen: UpdateState[] = []; put(app + '/hamdesk', 'old'); if (o.bad) put(work + '/bad.json', JSON.stringify({ version: o.bad }))
    let quits = 0; const warned: string[] = []
    const u = new Updater({ fs, version: '0.4.0', repo: 'me/app', work, exe: app + '/hamdesk', args: [], platform: 'linux', arch: 'x64', swapper: '', api: base, auto: () => o.auto ?? true, emit: s => seen.push(s), quit: () => { quits++ }, self: o.self ?? (() => true), busy: o.busy, warn: v => warned.push(v) })
    open.push(() => { for (const t of (u as unknown as { t: NodeJS.Timeout[] }).t) clearInterval(t) })
    return { u, o, work, seen, warned, hits: () => hits, quits: () => quits }
  }
  it('gets a newer one and has it ready', async () => {
    const { u, work, seen } = await setup(); await u.check()
    expect(u.state).toMatchObject({ s: 'ready', version: '0.5.0', notes: 'Notes' })
    expect(seen.map(s => s.s)).toEqual(expect.arrayContaining(['checking', 'getting', 'ready']))
    expect(fs.existsSync(work + '/new/HamDesk-linux-x64/hamdesk')).toBe(true); expect(fs.existsSync(work + '/get.zip')).toBe(false)
  })
  it('does not download the same one twice', async () => { const { u, hits } = await setup(); await u.check(); await u.check(); expect([u.state.s, hits()]).toEqual(['ready', 1]) })
  it('leaves the same or an older version alone', async () => { for (const tag of ['v0.4.0', 'v0.3.0', 'nightly']) { const { u, hits } = await setup({ tag }); await u.check(); expect([u.state.s, hits()]).toEqual(['current', 0]) } })
  it('only tells you when automatic is off, until you ask', async () => { const { u, hits } = await setup({ auto: false }); await u.check(); expect([u.state.s, hits()]).toEqual(['found', 0]); await u.check(true); expect(u.state.s).toBe('ready') })
  it('drops a file that does not match', async () => { const { u, work } = await setup({ digest: 'sha256:' + '0'.repeat(64) }); await u.check(); expect(u.state.s).toBe('error'); expect(fs.existsSync(work + '/ready.json')).toBe(false) })
  it('drops a cut off file', async () => { const { u } = await setup({ cut: true }); await u.check(); expect(u.state.s).toBe('error') })
  it('will not install without a checksum', async () => { const { u, hits } = await setup({ digest: null }); await u.check(); expect([u.state.s, hits()]).toEqual(['manual', 0]) })
  it('will not download from anywhere else', async () => { const { u, hits } = await setup({ host: 'http://example.com' }); await u.check(); expect([u.state.s, hits()]).toEqual(['error', 0]) })
  const till = async (f: () => boolean) => { for (let i = 0; i < 300 && !f(); i++) await new Promise(r => setTimeout(r, 10)); expect(f()).toBe(true) }
  const quick = { every: 1e6, soon: 150, tick: 10 }
  it('restarts by itself, after a warning', async () => {
    const { u, quits, warned } = await setup(); u.watch(quick); await till(() => !!u.state.soon)
    expect([quits(), warned]).toEqual([0, ['0.5.0']]); await till(() => quits() === 1); expect(u.still).toBe(true)
  })
  it('waits while someone needs it, also when they start during the warning', async () => {
    let why = 'The radio is sending'
    const { u, quits } = await setup({ busy: () => why }); u.watch(quick); await till(() => u.state.wait === why)
    expect(quits()).toBe(0); why = ''; await till(() => !!u.state.soon); why = 'Someone is using this station'; await till(() => !u.state.soon)
    await new Promise(r => setTimeout(r, 250)); expect([quits(), u.state.wait]).toEqual([0, why])
  })
  it('not now means not now', async () => { const { u, quits } = await setup(); u.watch(quick); await till(() => !!u.state.soon); u.later(); await new Promise(r => setTimeout(r, 300)); expect([quits(), u.state.soon, u.state.s]).toEqual([0, undefined, 'ready']) })
  it('never restarts by itself when that is off', async () => { for (const x of [{ self: () => false }, { auto: false }]) { const { u, quits } = await setup(x); u.watch(quick); await till(() => ['ready', 'found'].includes(u.state.s)); await new Promise(r => setTimeout(r, 300)); expect(quits()).toBe(0) } })
  it('leaves one alone that did not start here, and takes the next', async () => {
    const a = await setup({ bad: '0.5.0' }); await a.u.check(true); expect([a.u.state.s, a.hits()]).toEqual(['manual', 0]); expect(a.u.state.text).toContain('went back to 0.4.0')
    const b = await setup({ bad: '0.4.9' }); await b.u.check(); expect(b.u.state.s).toBe('ready')
  })
  it('stays ready when github is away later', async () => { const { u, o } = await setup(); await u.check(); o.status = 500; await u.check(); expect(u.state).toMatchObject({ s: 'ready', version: '0.5.0' }) })
  it('no releases is fine', async () => { const { u } = await setup({ status: 404 }); await u.check(); expect(u.state.s).toBe('current') })
})
