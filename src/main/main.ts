import { app, BrowserWindow, Menu, dialog, screen, session, shell, powerSaveBlocker, safeStorage } from 'electron'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import plainFs from 'original-fs'
import { serve, type Running } from '../server/http.ts'
import { Updater, respell } from '../server/update.ts'
import type { StartTimes } from '../core/start.ts'
import pkg from '../../package.json'

let run: Running | undefined
let win: BrowserWindow | undefined
let up: Updater | undefined
let coming: Promise<Running> | undefined
let auto = true
/** it did not get to a working window */
let failed = false
const born = process.getCreationTime() ?? Date.now()
const since = () => Math.max(0, Math.round(Date.now() - born))
const times: StartTimes = { at: Math.round(born), version: pkg.version, on: Math.round(os.uptime()), code: since() }
const mark = (k: 'win' | 'logs' | 'ready') => { times[k] = since() }
app.setName('HamDesk')
// the folder keeps its first spelling, Linux would start a new one
app.setPath('userData', process.env.HAMDESK_DIR || path.join(app.getPath('appData'), 'Hamdesk'))
// keep audio and timers going while another program has focus
app.commandLine.appendSwitch('disable-background-timer-throttling')
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus() } })
  app.whenReady().then(start).catch(e => { failed = true; dialog.showErrorBox('HamDesk could not start', String(e?.message ?? e)); app.quit() })
}

async function start() {
  const user = app.getPath('userData'), dir = path.join(user, 'data')
  if (app.isPackaged) {
    const to = process.platform === 'darwin' && !fs.existsSync(path.join(user, 'updates', 'busy')) && respell(plainFs, process.execPath)
    if (to) {
      // our own files just moved, so start again from the new place
      spawn('/bin/sh', ['-c', 'while /bin/kill -0 "$1" 2>/dev/null; do sleep 0.1; done; exec /usr/bin/open -n "$2"', 'sh', String(process.pid), to], { detached: true, stdio: 'ignore' }).unref()
      app.exit(); return
    }
    up = new Updater({
      fs: plainFs, version: pkg.version, repo: pkg.repository.replace('github:', ''), work: path.join(user, 'updates'), exe: process.execPath, args: process.argv.slice(1), platform: process.platform, arch: process.arch,
      swapper: fs.readFileSync(path.join(__dirname, 'swap.cjs'), 'utf8'), api: testApi(), auto: () => run?.hub.set.update.auto ?? auto, self: () => !!run?.hub.set.update.restart, busy: () => run?.hub.noRestart() ?? 'Starting', warn: v => run?.hub.soonRestart(v), emit: s => run?.hub.emit('update', s), quit: () => app.quit(),
    })
    if (up.resume()) { app.exit(); return }
  }
  // empty until the server is up, nothing is ours before that
  let origin = ''
  const mine = (u: string) => { try { return !!origin && new URL(u).origin === origin } catch { return false } }
  app.on('web-contents-created', (_e, c) => {
    c.setWindowOpenHandler(({ url }) => {
      if (mine(url)) return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, backgroundColor: '#17282c' } }
      if (/^https?:/.test(url)) shell.openExternal(url)
      return { action: 'deny' }
    })
    c.on('will-navigate', (e, url) => { if (!mine(url)) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url) } })
    c.on('before-input-event', (_e, i) => { if (i.type === 'keyDown' && i.key.toLowerCase() === 'i' && i.control && i.shift) c.toggleDevTools() })
  })
  session.defaultSession.setPermissionRequestHandler((w, p, cb) => cb(mine(w.getURL()) && ['media', 'speaker-selection', 'fullscreen', 'clipboard-sanitized-write', 'window-management'].includes(p)))
  session.defaultSession.setPermissionCheckHandler((_w, _p, o) => mine(o))
  // the window comes first, opening the logs and ports can take a while on a slow computer
  const f = path.join(user, 'window.json')
  let b: Partial<Electron.Rectangle> & { max?: boolean } = {}
  try { b = JSON.parse(fs.readFileSync(f, 'utf8')) } catch { /* first run */ }
  const seen = b.x !== undefined && screen.getAllDisplays().some(d => b.x! >= d.bounds.x - 50 && b.x! < d.bounds.x + d.bounds.width - 100 && b.y! >= d.bounds.y - 50 && b.y! < d.bounds.y + d.bounds.height - 100)
  win = new BrowserWindow({ width: b.width ?? 1440, height: b.height ?? 900, ...(seen ? { x: b.x, y: b.y } : {}), minWidth: 720, minHeight: 480, title: 'HamDesk by VE7TXK', show: !up?.still, ...(process.platform === 'linux' ? { icon: path.join(__dirname, 'icon.png') } : {}), backgroundColor: '#17282c', autoHideMenuBar: true, webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false } })
  if (up?.still) win.showInactive()
  if (b.max) win.maximize()
  let shut = false
  win.on('close', () => { shut = true; if (win) fs.writeFileSync(f, JSON.stringify({ ...win.getNormalBounds(), max: win.isMaximized() })) })
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'togglefullscreen' }, { role: 'toggleDevTools' }] }]) : null)
  await shown(win)
  if (shut) return
  mark('win')
  // same port every time, sound device ids change with the address
  const at = path.join(user, 'port.json')
  let last = 0
  try { last = +JSON.parse(fs.readFileSync(at, 'utf8')).port || 0 } catch { /* first run */ }
  coming = serve({ dir, ui: path.join(__dirname, 'ui'), data: path.join(__dirname, 'data'), version: pkg.version, port: last, any: true, seal: seal() })
  run = await coming
  mark('logs')
  if (run.port !== last) try { fs.writeFileSync(at, JSON.stringify({ port: run.port })) } catch { /* picked again next time */ }
  run.hub.updater = up
  run.hub.started = () => { if (!times.ready) { mark('ready'); keep(path.join(user, 'start.json')) } return times }
  origin = `http://127.0.0.1:${run.port}`
  powerSaveBlocker.start('prevent-app-suspension')
  // closed again while it was starting
  if (shut) return
  try { await win.loadURL(run.url) } catch (e) { if (shut) return; throw e }
  setTimeout(() => { up?.watch() }, 4000)
  if (up) void proven(up, win)
}
/** Tells the swapper that this version works, once the window shows something and stays there for a while. */
async function proven(u: Updater, w: BrowserWindow) {
  for (let n = 0; n < 5 && !w.isDestroyed();) {
    await new Promise(f => setTimeout(f, 2000))
    n = await w.webContents.executeJavaScript('!!document.querySelector(".app .top")').catch(() => false) ? n + 1 : 0
  }
  if (!w.isDestroyed()) u.good()
}
/** Gives the window a moment to get on screen before the main thread is busy. */
const shown = (w: BrowserWindow) => new Promise<void>(f => { if (w.isVisible()) setTimeout(f, 30); else { w.once('show', () => setTimeout(f, 30)); setTimeout(f, 500) } })
/** The last 30 starts, newest first. */
function keep(f: string) {
  let l: StartTimes[] = []
  try { const x = JSON.parse(fs.readFileSync(f, 'utf8')); if (Array.isArray(x)) l = x } catch { /* first one */ }
  try { fs.writeFileSync(f, JSON.stringify([times, ...l].slice(0, 30), null, 1)) } catch { /* only for looking things up */ }
}
/** Windows locks saved logins with the account. Elsewhere that could stop the logger with a password window, there the file is readable by its owner only. */
function seal() { return process.platform === 'win32' && safeStorage.isEncryptionAvailable() ? { lock: (s: string) => safeStorage.encryptString(s).toString('base64'), open: (s: string) => safeStorage.decryptString(Buffer.from(s, 'base64')) } : undefined }
/** Lets a test hand out a pretend release. Only this computer can be named. */
function testApi() { const u = process.env.HAMDESK_UPDATE_API; return u && /^http:\/\/127\.0\.0\.1:\d+$/.test(u) ? u : undefined }

app.on('window-all-closed', () => app.quit())
app.on('will-quit', e => {
  if (!run) {
    // closing early is not a fault of this version
    if (!failed) up?.good()
    // closed during the start. The ports may be open already and need to close properly
    if (coming) { e.preventDefault(); const c = coming; coming = undefined; c.then(r => r.close()).catch(() => {}).finally(() => app.exit()) }
    return
  }
  e.preventDefault()
  const r = run
  auto = r.hub.set.update.auto
  if (!failed) up?.good()
  // nobody may be there to help when something won't close
  setTimeout(() => { up?.closing(); app.exit() }, 20000)
  run = coming = undefined
  Promise.resolve(up?.state.s === 'ready' ? r.hub.api.backup() : '').then(() => r.close()).catch(() => {}).finally(() => { up?.closing(); app.exit() })
})
