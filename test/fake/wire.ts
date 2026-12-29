// A pair of linked serial ports from socat. One end for the app, one for the pretend gear.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SerialPort } from 'serialport'

export const canWire = process.platform !== 'win32' && spawnSync('socat', ['-V']).status === 0
const kids = new Set<ReturnType<typeof spawn>>()
process.on('exit', () => { for (const p of kids) p.kill() })
export const until = async (f: () => unknown, ms = 4000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return true; await new Promise(r => setTimeout(r, 15)) } return !!f() }

export async function wire(feed: (d: Buffer) => (number[] | string)[], o: { byteMs?: number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'hd-')), app = join(dir, 'app'), gear = join(dir, 'gear')
  const p = spawn('socat', [`pty,raw,echo=0,link=${app}`, `pty,raw,echo=0,link=${gear}`], { stdio: 'ignore' })
  kids.add(p)
  await until(() => existsSync(app) && existsSync(gear))
  const port = new SerialPort({ path: gear, baudRate: 38400, autoOpen: false })
  await new Promise<void>((ok, no) => port.open(e => (e ? no(e) : ok())))
  let at = 0
  const send = (r: number[] | string) => { const b = Buffer.from(r as string, 'latin1'), ms = b.length * (o.byteMs ?? 0); at = Math.max(at, Date.now()) + ms; setTimeout(() => port.isOpen && port.write(b), at - Date.now()) }
  port.on('data', (d: Buffer) => { for (const r of feed(d)) send(r) })
  return { path: app, send, close: async () => { await new Promise<void>(f => port.isOpen ? port.close(() => f()) : f()); p.kill() } }
}
