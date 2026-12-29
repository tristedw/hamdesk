// Puts a new version in place of the old one. Runs on its own, from the new version's
// program file, once the old one has closed. Windows will not let a running app do this to itself.
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'

export interface Job { pid: number; version: string; /** folder that holds the app */ dir: string; /** new item, and the name it gets in dir */ items: [string, string][]; run: string[]; open: boolean; work: string }

const nap = (ms: number) => new Promise(r => setTimeout(r, ms))
export const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM' } }
/** Virus scanners and slow closing windows hold files for a moment, so try for a while. */
async function move(a: string, b: string, tries: number) {
  for (let i = 0; ; i++) try { fs.renameSync(a, b); return } catch (e) { if (i >= tries || !['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e; await nap(250) }
}
const wipe = (p: string) => { try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch { /* next time */ } }

export async function swap(dir: string, items: [string, string][], tries = 60) {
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
  wipe(fresh); wipe(old)
}

export async function runJob(file: string) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8')) as Job, at = (n: string) => path.join(j.work, n)
  let error = ''
  for (let i = 0; alive(j.pid) && i < 240; i++) await nap(250)
  if (alive(j.pid)) error = 'HamDesk was still open'
  else try { await swap(j.dir, j.items) } catch (e) { error = (e as Error).message }
  fs.writeFileSync(at('result.json'), JSON.stringify({ version: j.version, error }))
  const open = j.open || fs.existsSync(at('open'))
  for (const f of ['open', 'busy', 'job.json']) wipe(at(f))
  if (!open) return
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  spawn(j.run[0], j.run.slice(1), { detached: true, stdio: 'ignore', cwd: j.dir, env }).unref()
}
