// Makes the zips people download. Usage: node package.mjs [win32-x64 linux-x64 ...]
import { packager } from '@electron/packager'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const ALL = ['win32-x64', 'darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64']
const want = process.argv.slice(2).length ? process.argv.slice(2) : ALL
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
const NAME = { win32: 'windows', darwin: 'mac', linux: 'linux' }

// the bundle has everything in it but serialport, which loads a native file
const stage = 'out/stage'
fs.rmSync(stage, { recursive: true, force: true })
fs.mkdirSync(stage + '/node_modules', { recursive: true })
fs.cpSync('dist', stage + '/dist', { recursive: true })
fs.rmSync(stage + '/dist/server.cjs')
const dep = n => {
  const to = `${stage}/node_modules/${n}`
  if (fs.existsSync(to)) return
  fs.cpSync(`node_modules/${n}`, to, { recursive: true, filter: f => !/bindings-cpp[\\/]src$|[\\/](test|docs|build)$|\.(d\.ts|map|md)$/.test(f) })
  for (const d of Object.keys(JSON.parse(fs.readFileSync(to + '/package.json', 'utf8')).dependencies ?? {})) dep(d)
}
dep('serialport')
// fails here when a file it needs was left out
execFileSync(process.execPath, ['-e', "require('serialport')"], { cwd: stage, stdio: 'inherit' })
fs.writeFileSync(stage + '/package.json', JSON.stringify({ name: pkg.name, productName: pkg.productName, version: pkg.version, description: pkg.description, main: pkg.main }))

for (const t of want) {
  const [platform, arch] = t.split('-')
  const [dir] = await packager({
    dir: stage, out: 'out', overwrite: true, platform, arch, name: 'HamDesk', executableName: platform === 'linux' ? 'hamdesk' : 'HamDesk',
    electronVersion: JSON.parse(fs.readFileSync('node_modules/electron/package.json', 'utf8')).version, prune: false, derefSymlinks: true, icon: platform === 'linux' ? undefined : 'assets/icon',
    asar: { unpack: '**/{*.{node,exe},sdr-*}' }, appBundleId: 'app.hamdesk.logger', appCategoryType: 'public.app-category.utilities',
    ignore: f => { if (/hdwin\.exe$/.test(f)) return platform !== 'win32'; if (/sdr-\w+-\w+(\.exe)?$/.test(f)) return !f.includes(`sdr-${platform}-${arch}`); const m = f.match(/prebuilds\/([a-z0-9]+)-([a-z0-9+]+)/); return !!m && (m[1] !== platform || !m[2].split('+').includes(arch)) },
    extendInfo: { NSMicrophoneUsageDescription: 'Reads CW and RTTY, records voice messages, and sends your voice to a remote station.', NSLocalNetworkUsageDescription: 'Links the computers and radios at your station.' },
    win32metadata: { FileDescription: 'HamDesk by VE7TXK', ProductName: 'HamDesk by VE7TXK' },
  })
  if (platform === 'linux') fs.copyFileSync('assets/icon.png', path.join(dir, 'hamdesk.png'))
  const zip = path.resolve(`out/HamDesk-${pkg.version}-${NAME[platform]}-${arch}.zip`)
  fs.rmSync(zip, { force: true })
  execFileSync('zip', ['-qry', zip, path.basename(dir)], { cwd: 'out' })
  console.log(path.basename(zip), Math.round(fs.statSync(zip).size / 1e6) + ' MB')
}
