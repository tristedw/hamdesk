import fs from 'node:fs'
import path from 'node:path'

/** The small Windows program next to the app that talks to MMTTY and to printer ports. */
export function helper() {
  const here = typeof __dirname === 'string' ? __dirname : import.meta.dirname
  const l = [path.join(here, 'hdwin.exe').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1'), path.join(here, '../../native/hdwin.exe'), path.join(here, '../native/hdwin.exe')]
  const f = l.find(x => fs.existsSync(x))
  if (!f) throw new Error('hdwin.exe is missing')
  return f
}
