// Puts the relay on your Cloudflare account under a name nobody can guess, with only your station let in.
// The line it prints goes into HamDesk at the radio. Give the old name to get a new line and shut out the old one.
import { createHash, randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import path from 'node:path'

const name = process.argv[2] ?? `hamdesk-${randomBytes(8).toString('hex')}`, pass = randomBytes(24).toString('base64url')
if (!/^[a-z\d-]{8,60}$/.test(name)) { console.error('Small letters, digits and dashes only'); process.exit(1) }
const r = spawnSync('npx', ['--yes', 'wrangler', 'deploy', '--name', name, '--var', `OWNER:${createHash('sha256').update(pass).digest('hex')}`], { cwd: path.dirname(process.argv[1]), stdio: ['inherit', 'pipe', 'inherit'], encoding: 'utf8', shell: process.platform === 'win32' })
const at = r.stdout?.match(new RegExp(`${name}\\.[a-z\\d-]+\\.workers\\.dev`))?.[0]
if (r.status !== 0 || !at) { console.error(r.stdout, '\nNot deployed'); process.exit(1) }
console.error(`${name} is up. Paste this in HamDesk at the radio, Settings, Remote station, Radio is here, Relay:`)
console.log(`${at}/${pass}`)
