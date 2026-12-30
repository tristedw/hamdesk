import { build } from 'esbuild'
import fs from 'node:fs'
const common = { bundle: true, platform: 'node', target: 'node22', format: 'cjs', external: ['electron', 'original-fs', 'serialport', 'bufferutil', 'utf-8-validate'], logLevel: 'warning', logOverride: { 'empty-import-meta': 'silent' }, loader: { '.json': 'json' } }
await build({ ...common, entryPoints: ['src/main/main.ts'], outfile: 'dist/main.cjs' })
await build({ ...common, entryPoints: ['src/main/swapper.ts'], outfile: 'dist/swap.cjs' })
await build({ ...common, entryPoints: ['src/main/server.ts'], outfile: 'dist/server.cjs' })
fs.mkdirSync('dist/data', { recursive: true })
fs.copyFileSync('data/bigcty.json', 'dist/data/bigcty.json')
fs.cpSync('data/noise', 'dist/data/noise', { recursive: true })
fs.copyFileSync('native/hdwin.exe', 'dist/hdwin.exe')
fs.cpSync('native/sdr', 'dist/sdr', { recursive: true })
for (const f of fs.readdirSync('dist/sdr')) fs.chmodSync(`dist/sdr/${f}`, 0o755)
fs.copyFileSync('assets/icon.png', 'dist/icon.png')
