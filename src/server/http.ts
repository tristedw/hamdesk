import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { WebSocketServer, WebSocket } from 'ws'
import type { Seal } from './callbook.ts'
import { Hub, type Api } from './hub.ts'
import { portsClosed } from './link.ts'
import { noiseSocket } from './noise.ts'

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml', '.png': 'image/png', '.wav': 'audio/wav', '.webm': 'audio/webm', '.ico': 'image/x-icon', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8' }

export interface Running { url: string; port: number; hub: Hub; close: () => Promise<void> }

/** Serves the window and its socket. Only this computer can reach it, and only with the token. */
export function serve(o: { dir: string; ui: string; data: string; version: string; port?: number; /** take another port when that one is in use */ any?: boolean; token?: string; seal?: Seal }): Promise<Running> {
  const token = o.token ?? randomBytes(24).toString('base64url')
  const socks = new Set<WebSocket>(), pads = new Set<WebSocket>()
  const hub = new Hub(o.dir, o.data, o.version, (k, v) => { if (k === 'padKey') for (const w of pads) w.send(JSON.stringify(v)); if (!socks.size) return; const s = JSON.stringify([k, v]); for (const w of socks) if (w.readyState === 1 && !((k === 'scope' || k === 'sdr') && w.bufferedAmount > 200000)) w.send(s) }, o.seal)
  hub.ui0 = o.ui; hub.applyMic(); hub.applyHost()
  hub.toWindow = d => { for (const w of socks) if (w.readyState === 1 && w.bufferedAmount < 200000) w.send(d) }
  const same = (a?: string | null) => { if (!a) return false; const x = Buffer.from(a), y = Buffer.from(token); return x.length === y.length && timingSafeEqual(x, y) }
  let port = 0
  const okHost = (r: http.IncomingMessage) => [`127.0.0.1:${port}`, `localhost:${port}`].includes(r.headers.host ?? '')
  const authed = (r: http.IncomingMessage) => same((r.headers.cookie ?? '').match(new RegExp(`hamdesk${port}=([\\w-]+)`))?.[1])

  const srv = http.createServer((q, s) => {
    const u = new URL(q.url ?? '/', 'http://x')
    if (!okHost(q)) { s.writeHead(403).end(); return }
    if (same(u.searchParams.get('t'))) { u.searchParams.delete('t'); s.writeHead(302, { 'Set-Cookie': `hamdesk${port}=${token}; HttpOnly; SameSite=Strict; Path=/`, Location: u.pathname + (u.search || '') }).end(); return }
    if (!authed(q)) { s.writeHead(401, { 'Content-Type': 'text/plain' }).end('Open HamDesk from its own window.'); return }
    if (q.method !== 'GET') { s.writeHead(405).end(); return }
    const file = (f: string, cache = false) => fs.readFile(f, (e, b) => { if (e) s.writeHead(404).end(); else s.writeHead(200, { 'Content-Type': TYPES[path.extname(f).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': cache ? 'max-age=31536000, immutable' : 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self' ws:; worker-src 'self' blob:; frame-ancestors 'none'" }).end(b) })
    let p: string
    try { p = decodeURIComponent(u.pathname) } catch { s.writeHead(400).end(); return }
    try {
      if (p === '/d/cty') { const f = path.join(o.dir, 'cty.dat'); return fs.existsSync(f) ? file(f) : file(path.join(o.data, 'bigcty.json')) }
      if (p === '/d/ctyadd') { s.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(hub.store.get('ctyAdd') ?? {})); return }
      if (p === '/d/scp') { s.writeHead(200, { 'Content-Type': 'text/plain' }).end(hub.scp.join('\n')); return }
      const tl = p.match(/^\/d\/tile\/(\d+)\/(\d+)\/(\d+)$/)
      if (tl) { void hub.tiles.get(+tl[1], +tl[2], +tl[3]).then(b => { if (b) s.writeHead(200, { 'Content-Type': b[0] === 0xff ? 'image/jpeg' : b[0] === 0x52 ? 'image/webp' : 'image/png', 'Cache-Control': 'max-age=3600', 'X-Content-Type-Options': 'nosniff' }).end(b); else s.writeHead(404, { 'Cache-Control': 'no-store' }).end() }, () => s.writeHead(500).end()); return }
      const nf = p.match(/^\/d\/noise\/(app|own)\/(\w[\w.-]*)$/)
      if (nf) return file(path.join(nf[1] === 'own' ? o.dir : o.data, 'noise', nf[2]))
      if (p.startsWith('/wav/')) return file(hub.safe('wav', p.slice(5)))
      if (p.startsWith('/rec/')) return file(hub.safe('rec', p.slice(5)))
    } catch { s.writeHead(400).end(); return }
    const f = path.resolve(o.ui, '.' + (p === '/' || p === '/popout.html' ? p === '/' ? '/index.html' : p : p))
    if (!f.startsWith(path.resolve(o.ui) + path.sep)) { s.writeHead(403).end(); return }
    file(f, p.startsWith('/assets/'))
  })
  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 * 1024 })
  srv.on('upgrade', (q, sk, head) => {
    const org = q.headers.origin
    if (!okHost(q) || !authed(q) || (org && !okHost({ headers: { host: org.replace(/^https?:\/\//, '') } } as http.IncomingMessage))) { sk.destroy(); return }
    wss.handleUpgrade(q, sk, head, w => {
      const nm = q.url?.match(/^\/noise\/(app|own)\/(\w+)$/)
      if (nm) return noiseSocket(w, path.join(nm[1] === 'own' ? o.dir : o.data, 'noise'), nm[2])
      // the sidetone listens on its own, past the window
      if (q.url === '/pad') { pads.add(w); w.on('close', () => pads.delete(w)); return }
      socks.add(w)
      w.on('close', () => { socks.delete(w); hub.left() })
      w.on('message', async (d, bin) => {
        if (bin) { hub.sound(d as Buffer); return }
        let id = 0
        try {
          const [n, name, args] = JSON.parse(d.toString()) as [number, keyof Api, unknown[]]
          id = n
          if (!Object.hasOwn(hub.api, name)) throw new Error('No such call: ' + name)
          const r = await (hub.api[name] as (...a: unknown[]) => unknown)(...args)
          w.send(JSON.stringify(['$', id, r ?? null]))
        } catch (e) { w.send(JSON.stringify(['!', id, (e as Error).message])) }
      })
    })
  })
  return new Promise((ok, no) => {
    let again = !!o.any && !!o.port
    // right after an update the old one can hold the port a bit longer. A new port means new sound device ids, so wait for it
    let goes = 0
    srv.on('error', (e: NodeJS.ErrnoException) => {
      if (again && e.code === 'EADDRINUSE' && goes++ < 10) setTimeout(() => srv.listen(o.port, '127.0.0.1'), 400)
      else if (again) { again = false; srv.listen(0, '127.0.0.1') } else no(e)
    })
    srv.on('listening', () => {
      port = (srv.address() as { port: number }).port
      ok({ url: `http://127.0.0.1:${port}/?t=${token}`, port, hub, close: () => new Promise<void>(f => { hub.close(); for (const w of wss.clients) w.terminate(); srv.close(() => f()); srv.closeAllConnections() }).then(() => portsClosed()) })
    })
    srv.listen(o.port ?? 0, '127.0.0.1')
  })
}
