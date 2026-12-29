import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import type { WebSocket } from 'ws'
import { checkSet } from '../core/noise/model.ts'
import { Plain, TOGETHER } from '../core/noise/plain.ts'
import { helper } from './helper.ts'

let open = 0
/** Old processors: the model runs in the Windows helper, much faster than it can in the page. Samples come in and go out over the socket, an empty message means start over. */
export function noiseSocket(w: WebSocket, dir: string, kind: string) {
  const other = process.env.HAMDESK_NOISE
  if ((process.platform !== 'win32' && !other) || open >= 4 || (kind !== 'ssb' && kind !== 'cw')) return w.close()
  open++; w.on('close', () => { open-- })
  try {
    const info = checkSet(JSON.parse(fs.readFileSync(path.join(dir, 'model.json'), 'utf8'))).models[kind]
    if (!info) return w.close()
    const m = new Plain(fs.readFileSync(path.join(dir, info.file)), info, TOGETHER).image()
    if (!m) return w.close()
    const p = other ? spawn(other) : spawn(helper(), ['noise'], { windowsHide: true }), block = m.hop * 4, want: number[] = []
    let got: Buffer[] = [], have = 0
    const end = () => { w.close(); p.kill() }
    p.on('error', end); p.on('exit', end); p.stdin.on('error', end); w.on('close', end); p.stderr.resume()
    p.stdin.write(Buffer.from(Int32Array.of(0x314e4448, m.mem.length, m.steps, m.x, m.hop, m.y, m.clear.length, ...m.clear.flat()).buffer)); p.stdin.write(Buffer.from(m.mem))
    p.stdout.on('data', (b: Buffer) => {
      got.push(b); have += b.length
      while (want.length && have >= want[0]) { const all = got.length > 1 ? Buffer.concat(got) : got[0], n = want.shift()!; w.send(all.subarray(0, n)); got = [all.subarray(n)]; have -= n }
    })
    w.on('message', (d: Buffer) => {
      const n = d.length / block
      if (!n) return p.stdin.write(Buffer.from(Int32Array.of(-1).buffer))
      if (!Number.isInteger(n) || n * m.hop > 4800 * 8) return end()
      want.push(d.length); p.stdin.write(Buffer.concat([Buffer.from(Int32Array.of(n).buffer), d]))
    })
    w.send('ready')
  } catch { w.close() }
}
