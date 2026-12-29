// Pretend paddle keyer: same commands and reports as the real one on its USB port, for every firmware there is.
import { wire } from './wire.ts'

const nap = (ms: number) => new Promise(r => setTimeout(r, ms))
/** What each version knows. 0 only prints letters, 1 has key events but no reports. */
const KNOWS = ['W', 'WS', 'WLGMXBPSQE', 'WLGMXBPKACHSTQE', 'WLGMXBPKACIDONZRHSTQE', 'WLGMXBPKACIDONZYJRHSTQE']
export async function paddleBox(fw = 5) {
  const all: Record<string, number> = { W: 25, L: 30, G: 65, M: 50, X: 0, B: 1, P: 600, K: 1, A: 1, C: 15, I: 1, D: 3, O: 107, N: 1, Z: 1, Y: 1 }
  const v: Record<string, number> = Object.fromEntries(Object.entries(all).filter(([k]) => KNOWS[fw].includes(k)))
  const b = { v, host: false, events: false, saved: {} as Record<string, number>, script: [] as string[], got: [] as string[], quiet: false }
  let buf = ''
  const frame = (t: string) => `\x1e${t}\x1f`, report = () => frame(`V${fw} ${Object.entries(v).map(([k, n]) => k + n).join(' ')}${fw > 4 ? ` J${b.script.join(';').length}` : ''}`)
  const w = await wire(d => {
    const out: string[] = []; buf += d.toString('latin1')
    for (let i; (i = buf.indexOf('\n')) >= 0;) {
      const c = buf.slice(0, i); buf = buf.slice(i + 1)
      if (!c || b.quiet) continue
      b.got.push(c); const k = c[0], n = +c.slice(1)
      if (!KNOWS[fw].includes(k)) continue
      if (k === 'H') b.host = n === 1
      else if (k === 'S') b.events = n === 1
      else if (k === 'J') { b.script.push(c.slice(1)); out.push(frame('J' + b.script.join(';').length)) }
      else if (k === 'E') { b.saved = { ...v }; out.push(report()) } else if (k === 'Q') out.push(report())
      else if (k === 'R') { v.W = 28; out.push(report()) } else if (k in v) v[k] = n
    }
    return out
  })
  return Object.assign(b, {
    path: w.path, close: w.close,
    /** Sends dits and dahs the way a hand on the paddle would. */
    async send(code: string, letter = '') { const dit = 1200 / v.W; for (const c of code) { if (c === ' ') { await nap(dit * 2); continue } if (b.events) w.send([1]); await nap(dit * (c === '-' ? 3 : 1)); if (b.events) w.send([2]); await nap(dit) } if (letter) w.send(letter) },
  })
}
