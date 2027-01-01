import fs from 'node:fs'
import http from 'node:http'
import { createHash, createHmac } from 'node:crypto'
import { WebSocketServer, type WebSocket } from 'ws'

type Opt = { spy?: (d: Buffer) => Buffer; /** from before friends */ old?: boolean; /** from before listening in */ solo?: boolean; /** another worker.js */ file?: string; /** what it keeps */ store?: Map<string, unknown> }
/** Runs relay/worker.js itself, with stand-ins for what Cloudflare brings. For the real one: wrangler dev --var OWNER:<sha256 of the pass in the test>, then HAMDESK_RELAY=host:port. */
export async function relay(port: number, pass: string, o: Opt = {}) {
  return o.old || o.solo ? before(port, pass, o) : real(port, pass, o)
}
async function real(port: number, pass: string, o: Opt) {
  let stuck = false, came = 0
  class Side {
    readyState = 1; why: [number?, string?] = []; ws?: WebSocket; att: unknown; tags: string[] = []; early: (string | Buffer)[] = []
    serializeAttachment(x: unknown) { this.att = structuredClone(x) }
    deserializeAttachment() { return structuredClone(this.att) }
    send(d: string | ArrayBuffer) { const x = typeof d === 'string' ? d : o.spy && this.tags[0] === 'guest' ? o.spy(Buffer.from(d)) : Buffer.from(d); if (stuck) return; if (this.ws) this.ws.send(x); else this.early.push(x) }
    accept() {}
    close(code?: number, why?: string) { this.readyState = 2; this.why = [code, why]; this.ws?.close(code, why) }
  }
  class Pair { 0 = {}; 1 = new Side(); constructor() { this[0] = { side: this[1] } } }
  class Reply { status: number; headers: Map<string, string>; webSocket?: { side: Side }; constructor(public body: string | null, i: { status: number; headers?: Record<string, string>; webSocket?: { side: Side } }) { this.status = i.status; this.headers = new Map(Object.entries(i.headers ?? {})); this.webSocket = i.webSocket } }
  const code = fs.readFileSync(o.file ?? 'relay/worker.js', 'utf8').replace(/^import .*$/m, '').replace('export default', 'const main =').replace('export class', 'class')
  const { main, Room } = new Function('DurableObject', 'WebSocketPair', 'WebSocketRequestResponsePair', 'Response', 'Request', `${code}\nreturn { main, Room }`)(class { constructor(public ctx: unknown) {} }, Pair, class {}, Reply, class { headers: Headers; constructor(_q: unknown, i: { headers: Headers }) { this.headers = i.headers } })
  const socks = new Set<Side>(), store = o.store ?? new Map<string, unknown>(), room = new Room({
    setWebSocketAutoResponse() {}, getWebSockets: (t?: string) => [...socks].filter(s => !t || s.tags.includes(t)), acceptWebSocket: (s: Side, tags: string[]) => { s.tags = tags; socks.add(s) },
    storage: { get: async (k: string) => structuredClone(store.get(k)), put: async (k: string, v: unknown) => { store.set(k, structuredClone(v)) } },
  }, {})
  // one thing at a time, like the real one
  let line = Promise.resolve<unknown>(0)
  const next = <T>(f: () => T | Promise<T>): Promise<T> => { const p = line.then(f); line = p.catch(e => console.error('worker', e)); return p }
  const env = { OWNER: createHash('sha256').update(pass).digest('hex'), ROOM: { idFromName: () => 0, get: () => ({ fetch: (q: Request) => next(() => room.fetch(q)) }) } }
  const srv = http.createServer((_q, s) => { s.writeHead(426).end() }), wss = new WebSocketServer({ noServer: true, handleProtocols: p => p.values().next().value ?? false })
  srv.on('upgrade', async (q, sk, head) => {
    sk.on('error', () => {})
    const h = new Headers(); for (const [k, v] of Object.entries(q.headers)) if (k !== 'connection' && typeof v === 'string') h.set(k, v)
    const r: Reply = await main.fetch({ headers: h, url: `http://${q.headers.host}${q.url}` } as never, env)
    if (r.status !== 101) { sk.end(`HTTP/1.1 ${r.status} No\r\n${[...r.headers].map(([k, v]) => `${k}: ${v}\r\n`).join('')}Content-Length: 0\r\nConnection: close\r\n\r\n`); return }
    const s = r.webSocket!.side
    wss.handleUpgrade(q, sk, head, w => {
      s.ws = w; w.on('error', () => {}); for (const x of s.early) w.send(x)
      if (s.readyState !== 1) { w.close(...s.why); return }
      w.on('message', (d: Buffer, bin) => { if (stuck) return; if (!bin && d.toString() === 'p') { w.send('q'); return } came++; const x = bin ? new Uint8Array(d).buffer : d.toString(); void next(() => room.webSocketMessage(s, x)) })
      w.on('close', () => { s.readyState = 3; void next(() => room.webSocketClose(s)).then(() => socks.delete(s)) })
    })
  })
  await new Promise<void>(f => srv.listen(port, '127.0.0.1', f))
  return { at: `127.0.0.1:${port}`, /** messages Cloudflare would count */ count: () => came, jam: () => { stuck = true }, cut: () => { for (const c of wss.clients) c.terminate() }, close: () => { for (const c of wss.clients) c.terminate(); srv.closeAllConnections(); return new Promise(f => srv.close(f)) } }
}
/** What the relays from before did. */
async function before(port: number, pass: string, o: Opt) {
  let st: WebSocket | null = null, g: WebSocket | null = null, id = 0, stuck = false, on = '', list: string[] = []
  const owner = createHash('sha256').update(pass).digest('hex')
  const whoIs = (p: string) => (p === pass ? '' : !o.old && p.length === 55 && createHmac('sha256', owner).update(`friend|${p.slice(0, 12)}`).digest('base64url') === p.slice(12) ? p.slice(0, 12) : null)
  const srv = http.createServer((_q, s) => { s.writeHead(426).end() }), wss = new WebSocketServer({ noServer: true })
  srv.on('upgrade', (q, sk, head) => {
    const no = (n: number, h = '') => sk.end(`HTTP/1.1 ${n} No\r\n${h}Content-Length: 0\r\nConnection: close\r\n\r\n`), as = q.headers['x-hamdesk'], who = whoIs((q.headers.authorization ?? '').slice(7))
    if (who === null || (who && (as !== 'guest' || !list.includes(who)))) return no(403)
    if (as === 'guest' && !st) return no(404)
    if (as === 'guest' && g && who && on !== who) { if (!on) st!.send(`w:${who}`); return no(423) }
    if (as === 'guest' && g && !who && on && q.headers['x-take'] === '0') return no(423, `x-who: ${on}\r\n`)
    wss.handleUpgrade(q, sk, head, w => {
      w.on('error', () => {})
      if (as === 'station') {
        st?.close(4409); g?.close(4404); st = w; g = null
        w.on('message', (d: Buffer, bin) => {
          if (stuck) return
          const t = bin ? '' : d.toString()
          if (bin) { if (g && d.readUInt32BE(0) === id) g.send(o.spy ? o.spy(Buffer.from(d.subarray(4))) : d.subarray(4)) }
          else if (t === 'p') w.send('q')
          else if (t.startsWith('g:') && !o.old) { list = t.slice(2).split(',').filter(Boolean); if (g && on && !list.includes(on)) { g.close(4403); g = null; w.send(`x:${id}`) } w.send('g') }
          else if (t === `x:${id}`) { g?.close(); g = null }
        })
        w.on('close', () => { if (st === w) { st = null; g?.close(4404); g = null } })
      } else {
        g?.close(4409); g = w; on = who; const n = ++id; st!.send(who ? `o:${n}:${who}` : `o:${n}`)
        w.on('message', d => { if (!stuck && g === w) st?.send(d as Buffer) })
        w.on('close', () => { if (g === w) { g = null; st?.send(`x:${n}`) } })
      }
    })
  })
  await new Promise<void>(f => srv.listen(port, '127.0.0.1', f))
  return { at: `127.0.0.1:${port}`, count: () => 0, jam: () => { stuck = true }, cut: () => { for (const c of wss.clients) c.terminate() }, close: () => { for (const c of wss.clients) c.terminate(); srv.closeAllConnections(); return new Promise(f => srv.close(f)) } }
}
