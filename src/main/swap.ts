// Puts a new version in place of the old one. Runs on its own, from the new version's
// program file, once the old one has closed. Windows will not let a running app do this to itself.
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'

export interface Job { pid: number; version: string; /** folder that holds the app */ dir: string; /** new item, and the name it gets in dir */ items: [string, string][]; run: string[]; open: boolean; work: string; /** it goes in by itself, so don't jump in front of anyone */ still?: boolean }
/** Written by the new version while it starts. */
export interface Up { pid: number; good?: boolean }

const nap = (ms: number) => new Promise(r => setTimeout(r, ms))
export const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM' } }
/** Virus scanners and slow closing windows hold files for a moment, so try for a while. */
async function move(a: string, b: string, tries: number) {
  for (let i = 0; ; i++) try { fs.renameSync(a, b); return } catch (e) { if (i >= tries || !['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e; await nap(250) }
}
const wipe = (p: string) => { try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch { /* next time */ } }

/** With keep the old version stays next to it, for back(). */
export async function swap(dir: string, items: [string, string][], tries = 60, keep = false) {
  const fresh = path.join(dir, '.hamdesk-new'), old = path.join(dir, '.hamdesk-old')
  // a power cut in the middle of the last one can leave pieces here
  if (fs.existsSync(old)) for (const n of fs.readdirSync(old)) if (!fs.existsSync(path.join(dir, n))) fs.renameSync(path.join(old, n), path.join(dir, n))
  wipe(old); wipe(fresh)
  const done: [string, boolean][] = []
  try {
    fs.mkdirSync(fresh); fs.mkdirSync(old)
    // the slow part first, the app is still whole until the renames below
    for (const [from, name] of items) fs.cpSync(from, path.join(fresh, name), { recursive: true, verbatimSymlinks: true })
    for (const [, name] of items) {
      const to = path.join(dir, name), had = fs.existsSync(to)
      if (had) await move(to, path.join(old, name), tries)
      done.push([name, had])
      await move(path.join(fresh, name), to, tries)
    }
  } catch (e) {
    for (const [name, had] of done.reverse()) { const to = path.join(dir, name); wipe(to); if (had) await move(path.join(old, name), to, tries) }
    wipe(fresh); wipe(old)
    throw e
  }
  wipe(fresh); if (!keep) wipe(old)
}
/** Puts the version from before back, after a swap with keep. */
export async function back(dir: string, names: string[], tries = 60) {
  const bad = path.join(dir, '.hamdesk-new'), old = path.join(dir, '.hamdesk-old')
  if (!fs.existsSync(old)) throw new Error('The version from before is gone')
  wipe(bad); fs.mkdirSync(bad)
  for (const n of names) {
    const to = path.join(dir, n)
    if (fs.existsSync(to)) await move(to, path.join(bad, n), tries)
    if (fs.existsSync(path.join(old, n))) await move(path.join(old, n), to, tries)
  }
  wipe(bad); wipe(old)
}

/** Waits until the new version says it is up. False when it closed or hung before that. */
async function works(file: string, pid: number | undefined, ms: number) {
  let gone = 0
  for (const end = Date.now() + ms; Date.now() < end; await nap(250)) {
    let u: Up | null = null
    try { u = JSON.parse(fs.readFileSync(file, 'utf8')) as Up } catch { /* not that far yet */ }
    if (u?.good) return true
    const p = u?.pid ?? pid
    gone = p && !alive(p) ? gone + 1 : 0
    // it writes the good news right before it closes, so look a few more times
    if (gone > 8) return false
  }
  return false
}
async function end(pid: number) {
  for (const s of ['SIGTERM', 'SIGKILL'] as const) { try { process.kill(pid, s) } catch { return } for (let i = 0; alive(pid) && i < 20; i++) await nap(250) }
}

export async function runJob(file: string, ms = 300000) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8')) as Job, at = (n: string) => path.join(j.work, n)
  let error = ''
  for (let i = 0; alive(j.pid) && i < 240; i++) await nap(250)
  if (alive(j.pid)) error = 'HamDesk was still open'
  else try { await swap(j.dir, j.items, 60, true) } catch (e) { error = (e as Error).message }
  fs.writeFileSync(at('result.json'), JSON.stringify({ version: j.version, error, still: j.still }))
  const open = j.open || fs.existsSync(at('open'))
  wipe(at('up.json'))
  if (open && !error) fs.writeFileSync(at('watch'), JSON.stringify({ pid: process.pid, ts: Date.now() }))
  for (const f of ['open', 'busy', 'job.json']) wipe(at(f))
  const old = path.join(j.dir, '.hamdesk-old')
  if (!open) { if (!error) wipe(old); return }
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const go = () => { const c = spawn(j.run[0], j.run.slice(1), { detached: true, stdio: 'ignore', cwd: j.dir, env }); c.on('error', () => {}); c.unref(); return j.run[0] === '/usr/bin/open' ? undefined : c.pid }
  const pid = go()
  if (error) return
  if (await works(at('up.json'), pid, ms)) wipe(old)
  else {
    // it does not run here, so the one from before comes back and this one is not tried again
    let run = pid
    try { run = (JSON.parse(fs.readFileSync(at('up.json'), 'utf8')) as Up).pid } catch { /* never got that far */ }
    if (run) await end(run)
    fs.writeFileSync(at('bad.json'), JSON.stringify({ version: j.version }))
    wipe(at('ready.json'))
    try { await back(j.dir, j.items.map(x => x[1])) } catch { /* what is there has to do */ }
    fs.writeFileSync(at('result.json'), JSON.stringify({ version: j.version, error: 'It did not start', still: j.still }))
    wipe(at('watch')); go()
    return
  }
  wipe(at('watch'))
}
