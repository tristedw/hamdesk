import http from 'node:http'
import { WebSocketServer, type WebSocket } from 'ws'

/** Does what relay/worker.js does. For the real one: wrangler dev --var OWNER:<sha256 of the pass in the test>, then HAMDESK_RELAY=host:port. */
export async function relay(port: number, pass: string, o: { spy?: (d: Buffer) => Buffer } = {}) {
  const own = `Bearer ${pass}`
  let st: WebSocket | null = null, g: WebSocket | null = null, id = 0, stuck = false
  const srv = http.createServer((_q, s) => { s.writeHead(426).end() }), wss = new WebSocketServer({ noServer: true })
  srv.on('upgrade', (q, sk, head) => {
    const no = (n: number) => sk.end(`HTTP/1.1 ${n} No\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`), as = q.headers['x-hamdesk'], a = q.headers.authorization ?? ''
    if (own !== a) return no(403)
    if (as === 'guest' && !st) return no(404)
    wss.handleUpgrade(q, sk, head, w => {
      w.on('error', () => {})
      if (as === 'station') {
        st?.close(4409); g?.close(4404); st = w; g = null
        w.on('message', (d: Buffer, bin) => { if (stuck) return; if (bin) { if (g && d.readUInt32BE(0) === id) g.send(o.spy ? o.spy(Buffer.from(d.subarray(4))) : d.subarray(4)) } else if (d.toString() === 'p') w.send('q'); else if (d.toString() === `x:${id}`) { g?.close(); g = null } })
        w.on('close', () => { if (st === w) { st = null; g?.close(4404); g = null } })
      } else {
        g?.close(4409); g = w; const n = ++id; st!.send(`o:${n}`)
        w.on('message', d => { if (!stuck && g === w) st?.send(d as Buffer) })
        w.on('close', () => { if (g === w) { g = null; st?.send(`x:${n}`) } })
      }
    })
  })
  await new Promise<void>(f => srv.listen(port, '127.0.0.1', f))
  return { at: `127.0.0.1:${port}`, jam: () => { stuck = true }, cut: () => { for (const c of wss.clients) c.terminate() }, close: () => { for (const c of wss.clients) c.terminate(); srv.closeAllConnections(); return new Promise(f => srv.close(f)) } }
}
