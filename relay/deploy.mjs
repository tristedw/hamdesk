// Puts the relay on your Cloudflare account under a name nobody can guess, with only your station let in.
// The line it prints goes into HamDesk at the radio. Give the old name to get a new line and shut out the old one.
// To put a newer relay there and keep the line: node deploy.mjs same, then paste the line you have.
import { createHash, randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { createInterface } from 'node:readline/promises'

let name = process.argv[2] ?? `hamdesk-${randomBytes(8).toString('hex')}`, pass = randomBytes(24).toString('base64url')
if (name === 'same') {
  const io = createInterface({ input: process.stdin }); process.stderr.write('Paste the relay line you use now: ')
  const m = (await io.question('')).trim().match(/^([a-z\d-]+)\.[a-z\d-]+\.workers\.dev\/([\w-]{20,80})$/); io.close()
  if (!m) { console.error('That is not a relay line'); process.exit(1) }
  name = m[1]; pass = m[2]
}
if (!/^[a-z\d-]{8,60}$/.test(name)) { console.error('Small letters, digits and dashes only'); process.exit(1) }
const r = spawnSync('npx', ['--yes', 'wrangler', 'deploy', '--name', name, '--var', `OWNER:${createHash('sha256').update(pass).digest('hex')}`], { cwd: path.dirname(process.argv[1]), stdio: ['inherit', 'pipe', 'inherit'], encoding: 'utf8', shell: process.platform === 'win32' })
const at = r.stdout?.match(new RegExp(`${name}\\.[a-z\\d-]+\\.workers\\.dev`))?.[0]
if (r.status !== 0 || !at) { console.error(r.stdout, '\nNot deployed'); process.exit(1) }
console.error(process.argv[2] === 'same' ? `${name} is updated. Your line is still the same, nothing to paste:` : `${name} is up. Paste this in HamDesk at the radio, Settings, Remote station, Radio is here, Relay:`)
console.log(`${at}/${pass}`)
