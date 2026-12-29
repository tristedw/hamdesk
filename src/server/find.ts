import { Link } from './link.ts'

/** ID; answers. Three digits are Kenwood style, four are Yaesu. */
const IDS: Record<string, string> = { '0241': 'Yaesu FT-450', '0244': 'Yaesu FT-450D', '0251': 'Yaesu FT-2000', '0252': 'Yaesu FT-2000', '0310': 'Yaesu FT-950', '0362': 'Yaesu FTDX5000', '0460': 'Yaesu FTDX3000', '0583': 'Yaesu FTDX1200', '0570': 'Yaesu FT-991', '0670': 'Yaesu FT-991A', '0650': 'Yaesu FT-891', '0681': 'Yaesu FTDX101', '0682': 'Yaesu FTDX101', '0761': 'Yaesu FTDX10', '0800': 'Yaesu FT-710', '017': 'Elecraft K3', '019': 'Kenwood TS-2000', '020': 'Kenwood TS-480', '021': 'Kenwood TS-590S', '023': 'Kenwood TS-590SG' }

export interface Found { path: string; baud: number; model: string; rts: boolean }
const ask = (path: string, baud: number, rts: boolean) => new Promise<string | null>(ok => {
  const l = new Link({ serial: { path, baud, data: 8, parity: 'none', stop: 2, dtr: 'off', rts: rts ? 'on' : 'off' } })
  let t = '', n = 0
  const end = (v: string | null) => { clearInterval(k); clearTimeout(z); l.close(); setTimeout(() => ok(v), 80) }
  const go = () => { if (n++ < 2) l.write(';ID;') }
  let k: ReturnType<typeof setInterval> | undefined
  const z = setTimeout(() => end(null), 1500)
  l.on('open', () => { clearTimeout(z); go(); k = setInterval(() => { if (n > 1) end(null); else go() }, 350) })
  l.on('close', w => end(/denied|busy|lock/i.test(w) ? '!' : null))
  l.on('data', d => { t += d.toString('latin1'); const m = /ID(\d{3,4});/.exec(t); if (m) end(m[1]) })
})

/** RTS can key a transmitter on some interfaces, so it is only raised on a port the user picked. */
export async function findRadio(paths: string[], picked: boolean): Promise<{ found?: Found; busy: string[] }> {
  const busy: string[] = []
  for (const path of paths) for (const rts of picked ? [false, true] : [false]) for (const baud of [38400, 4800, 9600, 19200, 57600, 115200]) {
    if (busy.includes(path)) continue
    const id = await ask(path, baud, rts)
    if (id === '!') busy.push(path)
    else if (id) return { found: { path, baud, rts, model: IDS[id] ?? '' }, busy }
  }
  return { busy }
}
